import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { normalizePoeSessionId } from "@poe2-copilot/trade";

interface StoredTradeAuth {
  cn?: string;
}

export interface TradeAuthStore {
  readonly path: string;
  readCnSession(): Promise<string | null>;
  writeCnSession(sessionId: string): Promise<void>;
  clearCnSession(): Promise<void>;
}

function isEnoent(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}

/**
 * 本机私密市集 Cookie 存储（仅保存于用户本地数据目录，严禁上传或写入日志/ToolResult）。
 */
export function createTradeAuthStore(dataDir: string): TradeAuthStore {
  const dir = resolve(dataDir);
  const path = join(dir, "trade-auth.json");
  let queue: Promise<unknown> = Promise.resolve();

  const serialize = <T>(op: () => Promise<T>): Promise<T> => {
    const next = queue.then(op);
    queue = next.catch(() => undefined);
    return next;
  };

  return {
    path,

    readCnSession(): Promise<string | null> {
      return serialize(async () => {
        try {
          const raw = await readFile(path, "utf8");
          const parsed = JSON.parse(raw) as StoredTradeAuth;
          if (typeof parsed.cn !== "string") return null;
          return normalizePoeSessionId(parsed.cn);
        } catch (error) {
          if (isEnoent(error)) return null;
          return null;
        }
      });
    },

    writeCnSession(sessionId: string): Promise<void> {
      return serialize(async () => {
        const normalized = normalizePoeSessionId(sessionId);
        if (normalized === null) {
          throw new Error("无效的 POESESSID 格式");
        }
        await mkdir(dir, { recursive: true });
        const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
        await writeFile(tmp, JSON.stringify({ cn: normalized }, null, 2), {
          encoding: "utf8",
          mode: 0o600,
        });
        await rename(tmp, path);
      });
    },

    clearCnSession(): Promise<void> {
      return serialize(async () => {
        try {
          await rm(path, { force: true });
        } catch (error) {
          if (!isEnoent(error)) throw error;
        }
      });
    },
  };
}
