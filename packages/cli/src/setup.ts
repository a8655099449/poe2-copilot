import { cp, mkdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export async function setupSkills(
  home = homedir(),
  source = fileURLToPath(new URL("../../../skills/poe2-copilot", import.meta.url)),
) {
  await stat(join(source, "SKILL.md"));
  const installed: string[] = [];
  const backups: string[] = [];
  for (const client of [".agents", ".claude", ".codex", ".gemini"]) {
    const dir = join(home, client, "skills");
    const destination = join(dir, "poe2-copilot");
    await mkdir(dir, { recursive: true });
    const existing = await stat(destination).catch(() => null);
    if (existing) {
      const backup = `${destination}.${Date.now()}.bak`;
      await cp(destination, backup, { recursive: true, force: false, errorOnExist: true });
      backups.push(backup);
    }
    await cp(source, destination, { recursive: true });
    installed.push(destination);
  }
  return { installed, backups };
}
