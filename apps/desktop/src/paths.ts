import { join } from "node:path";

export function desktopPaths(packaged: boolean, root: string, resources: string, userData: string) {
  const base = packaged ? resources : root;
  const web = packaged ? join(resources, "web") : join(root, "apps", "web", "dist");
  return {
    luajit: join(base, "vendor", "luajit", "luajit.exe"),
    pob: join(base, "vendor", "pob2"),
    bridgeRoot: packaged
      ? join(resources, "vendor", "bridge")
      : join(root, "packages", "pob-bridge"),
    web,
    logo: join(packaged ? web : join(root, "apps", "web", "public"), "app-logo.png"),
    windowsIcon: join(packaged ? resources : join(root, "apps", "desktop", "assets"), "app.ico"),
    data: join(userData, "builds"),
  };
}
