import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { TradeQuery } from "@poe2-copilot/contracts";
import { afterEach, describe, expect, it } from "vitest";
import {
  maskPoeSessionId,
  normalizePoeSessionId,
  TradeClient,
  TradeRateLimitedError,
  TradeUnauthorizedError,
} from "../src/index.js";

const QUERY: TradeQuery = {
  status: { option: "securable" },
  stats: [
    {
      type: "weight",
      filters: [{ id: "pseudo.pseudo_total_life", value: { weight: 1.5 }, disabled: false }],
    },
  ],
};

interface RecordedRequest {
  method: string;
  url: string;
  headers: IncomingMessage["headers"];
  body: string;
}

let server: Server | null = null;

async function startServer(
  handler: (request: RecordedRequest, response: import("node:http").ServerResponse) => void,
): Promise<{ baseUrl: string; requests: RecordedRequest[] }> {
  const requests: RecordedRequest[] = [];
  server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      const recorded = {
        method: request.method ?? "GET",
        url: request.url ?? "/",
        headers: request.headers,
        body,
      };
      requests.push(recorded);
      handler(recorded, response);
    });
  });
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  return { baseUrl: `http://127.0.0.1:${address.port}`, requests };
}

afterEach(async () => {
  if (server !== null) {
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    server = null;
  }
});

describe("TradeClient（本地 Mock HTTP Server，离线）", () => {
  it("搜索成功时提交 securable 加权查询并返回 queryId", async () => {
    const { baseUrl, requests } = await startServer((_request, response) => {
      response.writeHead(200, {
        "content-type": "application/json",
        "x-rate-limit-policy": "trade-search-request-limit",
        "x-rate-limit-rules": "Ip",
        "x-rate-limit-ip": "5:10:60",
        "x-rate-limit-ip-state": "1:10:0",
      });
      response.end(JSON.stringify({ id: "abc123", complexity: 7, result: ["i1", "i2"], total: 2 }));
    });
    const client = new TradeClient({ realm: "intl", baseUrl, poeSessionId: "mock-session" });
    const result = await client.search("Standard", QUERY);
    expect(result.searchId).toBe("abc123");
    expect(result.ids).toEqual(["i1", "i2"]);
    expect(result.complexity).toBe(7);
    expect(requests[0]?.method).toBe("POST");
    expect(requests[0]?.url).toBe("/search/poe2/Standard");
    const body = JSON.parse(requests[0]?.body ?? "{}") as {
      query: TradeQuery;
      sort: { price: string };
    };
    expect(body.query.status.option).toBe("securable");
    expect(body.sort.price).toBe("asc");
    expect(client.rateLimitState()?.rules[0]?.maxHits).toBe(5);
  });

  it("游客超复杂度请求留在 L0，未向 Mock 服务发送请求", async () => {
    const { baseUrl, requests } = await startServer((_request, response) => response.end("{}"));
    const client = new TradeClient({ realm: "intl", baseUrl });
    await expect(client.search("Standard", QUERY)).rejects.toThrow("超出 45");
    expect(requests).toHaveLength(0);
    expect(
      JSON.parse(new URL(client.webUrl("Standard", null, QUERY)).searchParams.get("q") ?? "{}"),
    ).toEqual({ query: QUERY });
  });

  it("配置 POESESSID 时只放在 Cookie 头，且不出现在错误信息", async () => {
    const { baseUrl, requests } = await startServer((_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ id: "q1", result: [], complexity: 1, total: 0 }));
    });
    const client = new TradeClient({ realm: "cn", baseUrl, poeSessionId: "secret-session" });
    await client.search("标准", QUERY);
    expect(requests[0]?.headers.cookie).toBe("POESESSID=secret-session");
  });

  it("401 抛出 TradeUnauthorizedError 供上层降级 L0", async () => {
    const { baseUrl } = await startServer((_request, response) => {
      response.writeHead(401, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: { code: 8, message: "Unauthorized" } }));
    });
    const client = new TradeClient({ realm: "cn", baseUrl, poeSessionId: "secret-session" });
    const error = await client.search("标准", QUERY).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TradeUnauthorizedError);
    expect(String(error)).not.toContain("secret-session");
  });

  it("429 抛 TradeRateLimitedError 且后续请求被本地限流拦截", async () => {
    const { baseUrl, requests } = await startServer((_request, response) => {
      response.writeHead(429, { "retry-after": "7", "content-type": "application/json" });
      response.end("{}");
    });
    const client = new TradeClient({ realm: "intl", baseUrl, poeSessionId: "mock-session" });
    const error = await client.search("Standard", QUERY).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TradeRateLimitedError);
    expect((error as TradeRateLimitedError).retryAfterMs).toBe(7000);

    const second = await client.search("Standard", QUERY).catch((caught: unknown) => caught);
    expect(second).toBeInstanceOf(TradeRateLimitedError);
    expect(requests).toHaveLength(1); // 第二次请求根本未发出
  });

  it("fetch 按 10 件分片并拼接挂单", async () => {
    const { baseUrl, requests } = await startServer((request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      if (request.url?.startsWith("/fetch/")) {
        response.end(
          JSON.stringify({
            result: [
              {
                id: "item-1",
                listing: {
                  price: { amount: 2, currency: "divine" },
                  account: { name: "seller", online: { status: "online" } },
                },
                item: { name: "Ring", typeLine: "Gold Ring", rarity: "Rare" },
              },
            ],
          }),
        );
        return;
      }
      response.end(JSON.stringify({ id: "q1", result: [], total: 0 }));
    });
    const client = new TradeClient({ realm: "intl", baseUrl, poeSessionId: "mock-session" });
    const ids = Array.from({ length: 12 }, (_, index) => `id-${index}`);
    const listings = await client.fetchListings(ids, "q1");
    expect(listings).toHaveLength(2);
    expect(listings[0]?.price).toEqual({ amount: 2, currency: "divine" });
    expect(listings[0]?.sellerOnline).toBe(true);
    const fetchRequests = requests.filter((entry) => entry.url.startsWith("/fetch/"));
    expect(fetchRequests).toHaveLength(2);
    expect(fetchRequests[0]?.url.split("?")[1]).toBe("query=q1&realm=poe2");
  });

  it("normalizePoeSessionId 与 maskPoeSessionId 兼容裸值与整段 Cookie，绝不回显全文", () => {
    expect(normalizePoeSessionId(" abc123def456 ")).toBe("abc123def456");
    expect(normalizePoeSessionId("foo=1; POESESSID=my_secret_9876; bar=2")).toBe("my_secret_9876");
    expect(normalizePoeSessionId("bad value with space")).toBeNull();
    expect(maskPoeSessionId("abc123def456")).toBe("ab****f456");
    expect(maskPoeSessionId("short")).toBe("****");
  });
});
