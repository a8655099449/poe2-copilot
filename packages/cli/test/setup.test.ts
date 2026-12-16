import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { setupSkills } from "../src/setup.js";

it("setup --global 同步四个客户端并保留已有 Skill 备份", async () => {
  const root = await mkdtemp(join(tmpdir(), "poe2-setup-"));
  try {
    const source = join(root, "source");
    const dest = join(root, ".agents", "skills", "poe2-copilot");
    await mkdir(source, { recursive: true });
    await mkdir(dest, { recursive: true });
    await writeFile(join(source, "SKILL.md"), "new");
    await writeFile(join(dest, "SKILL.md"), "old");
    const result = await setupSkills(root, source);
    expect(result.installed).toHaveLength(4);
    expect(result.backups).toHaveLength(1);
    expect(await readFile(join(result.backups[0] ?? "", "SKILL.md"), "utf8")).toBe("old");
    expect(await readFile(join(dest, "SKILL.md"), "utf8")).toBe("new");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
