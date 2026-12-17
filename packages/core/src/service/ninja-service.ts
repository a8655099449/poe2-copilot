import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type {
  NinjaAnalyzeHttpInput,
  NinjaAnalyzeMetaOutput,
  NinjaHarCharacterEntry,
  NinjaImportHarOutput,
  NinjaImportHttpInput,
  NinjaMetaBucket,
  ToolResult,
} from "@poe2-copilot/contracts";
import { okResult } from "@poe2-copilot/contracts";
import { CoreError } from "../errors.js";
import { asRecord, readInt, readString } from "../parsers/wegame/raw-fields.js";
import { failureResult } from "./result.js";

async function loadHarRoot(
  filePath: string | undefined,
  harText: string | undefined,
): Promise<Record<string, unknown>> {
  let text = harText;
  if (text === undefined) {
    if (filePath === undefined || filePath.trim().length === 0) {
      throw new CoreError("INVALID_INPUT", "缺少 HAR 文件路径 filePath");
    }
    try {
      text = await readFile(resolve(filePath), "utf8");
    } catch (error) {
      throw new CoreError(
        "INVALID_INPUT",
        `无法读取 HAR 文件：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new CoreError(
      "POB_PARSE_FAILED",
      `HAR 文件不是合法 JSON：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const root = asRecord(parsed);
  if (root === null) {
    throw new CoreError("POB_PARSE_FAILED", "HAR JSON 根节点必须是对象");
  }
  return root;
}

function readHarResponseJsonBodies(root: Record<string, unknown>): Array<{
  url: string;
  body: Record<string, unknown>;
}> {
  const log = asRecord(root.log);
  const entries = log !== null && Array.isArray(log.entries) ? log.entries : null;
  if (entries === null) {
    throw new CoreError("POB_PARSE_FAILED", "HAR 文件缺少 log.entries 数组");
  }
  const out: Array<{ url: string; body: Record<string, unknown> }> = [];
  for (const entry of entries) {
    const rec = asRecord(entry);
    if (rec === null) continue;
    const req = asRecord(rec.request);
    const url = req !== null ? (readString(req, "url") ?? "") : "";
    const res = asRecord(rec.response);
    const content = res !== null ? asRecord(res.content) : null;
    const bodyText = content !== null ? readString(content, "text") : null;
    if (bodyText === null || bodyText.trim().length === 0) continue;
    try {
      const parsed = asRecord(JSON.parse(bodyText));
      if (parsed !== null) {
        out.push({ url, body: parsed });
      }
    } catch {
      // 忽略非 JSON 响应体
    }
  }
  return out;
}

export function createNinjaService(deps: { now?: () => number } = {}) {
  const now = deps.now ?? Date.now;

  return {
    async ninjaImportHar(input: NinjaImportHttpInput): Promise<ToolResult<NinjaImportHarOutput>> {
      const started = now();
      try {
        const root = await loadHarRoot(input.filePath, input.harText);
        const responses = readHarResponseJsonBodies(root);
        const searchIds: string[] = [];
        const characters: NinjaHarCharacterEntry[] = [];
        const seen = new Set<string>();

        for (const { url, body } of responses) {
          const searchId = readString(body, "searchId") ?? (url.includes("search") ? url : null);
          if (searchId !== null && !searchIds.includes(searchId)) {
            searchIds.push(searchId);
          }
          const pobExport = readString(body, "pathOfBuildingExport");
          if (pobExport !== null) {
            const name = readString(body, "name");
            const account = readString(body, "account");
            const id = `${account ?? "unknown"}:${name ?? `char_${characters.length + 1}`}`;
            if (!seen.has(id)) {
              seen.add(id);
              characters.push({
                characterId: id,
                name,
                account,
                league: readString(body, "league"),
                className: readString(body, "class"),
                level: readInt(body, "level"),
                dps: typeof body.dps === "number" ? body.dps : null,
                hasPobExport: true,
              });
            }
          }
          const results = Array.isArray(body.results)
            ? body.results
            : Array.isArray(body.characters)
              ? body.characters
              : null;
          if (results !== null) {
            for (const item of results) {
              const row = asRecord(item);
              if (row === null) continue;
              const name = readString(row, "name");
              const account = readString(row, "account");
              const id =
                readString(row, "id") ??
                `${account ?? "unknown"}:${name ?? `char_${characters.length + 1}`}`;
              if (seen.has(id)) continue;
              seen.add(id);
              characters.push({
                characterId: id,
                name,
                account,
                league: readString(row, "league"),
                className: readString(row, "class"),
                level: readInt(row, "level"),
                dps: typeof row.dps === "number" ? row.dps : null,
                hasPobExport: readString(row, "pathOfBuildingExport") !== null,
              });
            }
          }
        }

        const totalCharacters = characters.length;
        const paged = characters.slice(input.offset, input.offset + input.limit);
        return okResult(
          {
            searchIds,
            totalCharacters,
            offset: input.offset,
            limit: input.limit,
            characters: paged,
          },
          {
            source: "static_parser",
            durationMs: now() - started,
            truncated: input.offset + paged.length < totalCharacters,
          },
        );
      } catch (error) {
        return failureResult(error, "static_parser", now() - started);
      }
    },

    async ninjaAnalyzeMeta(
      input: NinjaAnalyzeHttpInput,
    ): Promise<ToolResult<NinjaAnalyzeMetaOutput>> {
      const started = now();
      try {
        const root = await loadHarRoot(input.filePath, input.harText);
        const responses = readHarResponseJsonBodies(root);
        const classCounts = new Map<string, number>();
        let sampleCount = 0;
        let dpsSampleCount = 0;
        let totalFiltered = 0;
        let matchedSearchId: string | null = input.searchId ?? null;

        for (const { body } of responses) {
          const sid = readString(body, "searchId");
          if (input.searchId !== undefined && sid !== null && sid !== input.searchId) continue;
          if (matchedSearchId === null && sid !== null) matchedSearchId = sid;
          const total = readInt(body, "total");
          if (total !== null && total > totalFiltered) totalFiltered = total;

          const rows = Array.isArray(body.results)
            ? body.results
            : Array.isArray(body.characters)
              ? body.characters
              : null;
          if (rows !== null) {
            for (const r of rows) {
              const rec = asRecord(r);
              if (rec === null) continue;
              sampleCount += 1;
              if (typeof rec.dps === "number" && rec.dps > 0) dpsSampleCount += 1;
              const cls = readString(rec, "class") ?? "Unknown";
              classCounts.set(cls, (classCounts.get(cls) ?? 0) + 1);
            }
          } else if (readString(body, "pathOfBuildingExport") !== null) {
            sampleCount += 1;
            if (typeof body.dps === "number" && body.dps > 0) dpsSampleCount += 1;
            const cls = readString(body, "class") ?? "Unknown";
            classCounts.set(cls, (classCounts.get(cls) ?? 0) + 1);
          }
        }

        if (totalFiltered === 0) totalFiltered = sampleCount;
        const denom = sampleCount > 0 ? sampleCount : 1;
        const allBuckets: NinjaMetaBucket[] = [...classCounts.entries()]
          .sort((a, b) => b[1] - a[1])
          .map(([name, count]) => ({
            id: name,
            name,
            count,
            sharePct: Math.round((count / denom) * 1000) / 10,
          }));
        const paged = allBuckets.slice(input.offset, input.offset + input.topN);

        return okResult(
          {
            searchId: matchedSearchId,
            section: input.section,
            totalFiltered,
            sampleCount,
            dpsSampleCount,
            offset: input.offset,
            topN: input.topN,
            entries: paged,
          },
          {
            source: "static_parser",
            durationMs: now() - started,
            truncated: input.offset + paged.length < allBuckets.length,
          },
        );
      } catch (error) {
        return failureResult(error, "static_parser", now() - started);
      }
    },
  };
}
