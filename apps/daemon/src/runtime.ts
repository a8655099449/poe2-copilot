import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { type RuntimeInfo, RuntimeInfoSchema } from "@poe2-copilot/contracts";

export async function publishRuntime(file: string, info: RuntimeInfo): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(info, null, 2), { mode: 0o600 });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function clearRuntime(file: string, info: RuntimeInfo): Promise<void> {
  try {
    const current = RuntimeInfoSchema.safeParse(JSON.parse(await readFile(file, "utf8")));
    if (
      current.success &&
      current.data.pid === info.pid &&
      current.data.url === info.url &&
      current.data.updatedAt === info.updatedAt
    )
      await rm(file, { force: true });
  } catch {
    // A stale or replaced discovery file is not ours to remove.
  }
}
