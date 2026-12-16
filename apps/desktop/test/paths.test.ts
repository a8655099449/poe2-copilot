import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { desktopPaths } from "../src/paths.js";

it("桌面端打包资源独立于可写用户数据目录", () => {
  const paths = desktopPaths(true, "repo", "resources", "user");
  expect(paths.luajit).toBe(join("resources", "vendor", "luajit", "luajit.exe"));
  expect(paths.pob).toBe(join("resources", "vendor", "pob2"));
  expect(paths.bridgeRoot).toBe(join("resources", "vendor", "bridge"));
  expect(paths.web).toBe(join("resources", "web"));
  expect(paths.windowsIcon).toBe(join("resources", "app.ico"));
  expect(paths.logo).toBe(join("resources", "web", "app-logo.png"));
  expect(paths.data).toBe(join("user", "builds"));
  expect(desktopPaths(false, "repo", "resources", "user").web).toBe(
    join("repo", "apps", "web", "dist"),
  );
  expect(desktopPaths(false, "repo", "resources", "user").bridgeRoot).toBe(
    join("repo", "packages", "pob-bridge"),
  );
  expect(desktopPaths(false, "repo", "resources", "user").windowsIcon).toBe(
    join("repo", "apps", "desktop", "assets", "app.ico"),
  );
});

it("打包配置包含生产资源和两个 Windows 目标", () => {
  const config: unknown = JSON.parse(
    readFileSync(new URL("../electron-builder.json", import.meta.url), "utf8"),
  );
  expect(config).toMatchObject({
    asar: true,
    win: { target: ["nsis", "portable"], icon: "assets/app.ico" },
    nsis: {
      installerIcon: "assets/app.ico",
      uninstallerIcon: "assets/app.ico",
      installerHeader: "assets/installer-header.bmp",
      runAfterFinish: true,
    },
    extraResources: [
      { from: "../../vendor/pob2-slim", to: "vendor/pob2" },
      { from: "../../vendor/luajit", to: "vendor/luajit" },
      { from: "../../packages/pob-bridge/lua", to: "vendor/bridge/lua" },
      { from: "../web/dist", to: "web" },
      { from: "assets/app.ico", to: "app.ico" },
      {
        from: "../../fixtures/pob2/stat_weights_custom_mods.xml",
        to: "smoke/stat_weights_custom_mods.xml",
      },
    ],
  });
});
