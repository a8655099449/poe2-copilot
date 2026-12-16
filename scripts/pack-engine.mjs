import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const vendor = join(root, "vendor");
const source = join(vendor, "pob2");
const target = join(vendor, "pob2-slim");
const luaDir = join(vendor, "luajit");
const run = (command, args, cwd = root) => {
  const result = spawnSync(command, args, { cwd, stdio: "inherit" });
  if (result.status !== 0)
    throw new Error(`${command} failed: ${result.status ?? result.error?.message}`);
};
if (process.argv.includes("--bootstrap")) {
  mkdirSync(vendor, { recursive: true });
  if (!existsSync(source))
    run("git", [
      "clone",
      "--depth",
      "1",
      "https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2.git",
      source,
    ]);
  if (!existsSync(join(luaDir, "luajit.exe"))) {
    const luaSource = join(vendor, "luajit-source");
    if (!existsSync(luaSource))
      run("git", [
        "clone",
        "--depth",
        "1",
        "--branch",
        "v2.1",
        "https://github.com/LuaJIT/LuaJIT.git",
        luaSource,
      ]);
    run("cmd.exe", ["/d", "/c", "msvcbuild.bat"], join(luaSource, "src"));
    mkdirSync(luaDir, { recursive: true });
    for (const file of ["luajit.exe", "lua51.dll"])
      cpSync(join(luaSource, "src", file), join(luaDir, file));
    cpSync(join(luaSource, "COPYRIGHT"), join(luaDir, "COPYRIGHT"));
  }
}
for (const path of [
  join(source, "src", "HeadlessWrapper.lua"),
  join(luaDir, "luajit.exe"),
  join(luaDir, "lua51.dll"),
]) {
  if (!existsSync(path))
    throw new Error(
      `Missing ${path}. Run --bootstrap from a VS Developer Command Prompt or supply the local runtime.`,
    );
}
let bytes = 0;
function copyFile(from, to) {
  mkdirSync(dirname(to), { recursive: true });
  cpSync(from, to);
  bytes += statSync(from).size;
}
function copyTree(from, to) {
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const a = join(from, entry.name);
    const b = join(to, entry.name);
    if (entry.isDirectory()) copyTree(a, b);
    else if ([".lua", ".json", ".txt"].includes(extname(entry.name))) copyFile(a, b);
  }
}
for (const name of ["Modules", "Data", "Classes", "TreeData"])
  copyTree(join(source, "src", name), join(target, "src", name));
if (existsSync(join(source, "runtime", "lua")))
  copyTree(join(source, "runtime", "lua"), join(target, "runtime", "lua"));
for (const name of [
  "HeadlessWrapper.lua",
  "Launch.lua",
  "_SimpleGraphic.def.lua",
  "GameVersions.lua",
])
  copyFile(join(source, "src", name), join(target, "src", name));
for (const name of ["manifest.xml", "LICENSE.md", "manifest.cfg"])
  if (existsSync(join(source, name))) copyFile(join(source, name), join(target, name));
console.log(
  `Slim engine: ${(bytes / 1024 / 1024).toFixed(2)} MiB uncompressed; Electron installer compresses these data files.`,
);
if (process.argv.includes("--zip"))
  run("tar", ["-a", "-c", "-f", join(vendor, "pob2-slim.zip"), "-C", target, "."]);
