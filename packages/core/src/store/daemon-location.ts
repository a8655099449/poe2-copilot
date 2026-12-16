import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { RuntimeInfoSchema } from "@poe2-copilot/contracts";

export const DEFAULT_DAEMON_URL = "http://127.0.0.1:18888";

export function defaultRuntimeFile(): string {
  return process.env.POE2_RUNTIME_FILE || join(homedir(), ".poe2-copilot", "runtime.json");
}

export async function readDaemonUrl(file = defaultRuntimeFile()): Promise<string | undefined> {
  try {
    const parsed = RuntimeInfoSchema.safeParse(JSON.parse(await readFile(file, "utf8")));
    if (parsed.success && parsed.data.url === `http://127.0.0.1:${parsed.data.port}`)
      return parsed.data.url;
  } catch {
    // Missing or corrupt runtime file. The caller may use the conventional port.
  }
  return undefined;
}
