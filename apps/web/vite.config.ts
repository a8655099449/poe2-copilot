import { readFile, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const webRoot = fileURLToPath(new URL(".", import.meta.url));
const modsJsonPath = resolve(webRoot, "src/data/dict/mods.json");
const cloudMode =
  process.env.DEFAULT_APP_PORT !== undefined ||
  process.env.PORT !== undefined ||
  process.platform !== "win32";
const rawWebPort =
  process.env.DEFAULT_APP_PORT ??
  (process.env.PORT && process.env.PORT !== process.env.NGINX_PORT ? process.env.PORT : undefined);
const webPort = Number(rawWebPort ?? (cloudMode ? 3000 : 5173));
const daemonPort = Number(process.env.POE2_DAEMON_PORT ?? 18_888);
const slimPacks = process.env.VITE_SLIM_PACKS === "1";

/**
 * 将 4.7MB 的 mods.json 从入口 JS bundle 拆出为按需异步拉取的 /locales/mods-cn.json；
 * 在 VITE_SLIM_PACKS=1（Tauri 2~4MB 极简安装包构建）时进一步剥离外置资源包目录（icons/tree/locales）。
 */
function poe2AssetPacksPlugin(): Plugin {
  return {
    name: "poe2-asset-packs",
    configureServer(server) {
      server.middlewares.use("/locales/mods-cn.json", (_req, res, next) => {
        void readFile(modsJsonPath, "utf8")
          .then((body) => {
            res.setHeader("content-type", "application/json; charset=utf-8");
            res.setHeader("cache-control", "no-cache");
            res.end(body);
          })
          .catch(next);
      });
    },
    async generateBundle() {
      if (slimPacks) return;
      const source = await readFile(modsJsonPath, "utf8");
      this.emitFile({
        type: "asset",
        fileName: "locales/mods-cn.json",
        source,
      });
    },
    async closeBundle() {
      if (!slimPacks) return;
      const distRoot = resolve(webRoot, "dist");
      await Promise.all([
        rm(resolve(distRoot, "icons"), { recursive: true, force: true }),
        rm(resolve(distRoot, "tree"), { recursive: true, force: true }),
        rm(resolve(distRoot, "locales"), { recursive: true, force: true }),
      ]);
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), poe2AssetPacksPlugin()],
  resolve: {
    alias: [
      {
        find: "@poe2-copilot/contracts",
        replacement: fileURLToPath(
          new URL("../../packages/contracts/src/index.ts", import.meta.url),
        ),
      },
      {
        find: /^\.\/mods-dict-seed(?:\.js)?$/,
        replacement: resolve(webRoot, "src/lib/mods-dict-seed.browser.ts"),
      },
    ],
  },
  server: {
    host: cloudMode ? "0.0.0.0" : "127.0.0.1",
    port: webPort,
    ...(cloudMode ? { allowedHosts: true } : {}),
    ...(process.env.DISABLE_HMR === "true" ? { hmr: false } : {}),
    proxy: {
      "/api": { target: `http://127.0.0.1:${daemonPort}`, changeOrigin: false },
      "/ws": { target: `ws://127.0.0.1:${daemonPort}`, ws: true },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
