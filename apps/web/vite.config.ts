import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const cloudMode = process.env.PORT !== undefined || process.platform !== "win32";
const webPort = Number(process.env.PORT ?? (cloudMode ? 3000 : 5173));
const daemonPort = Number(process.env.POE2_DAEMON_PORT ?? 18_888);

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@poe2-copilot/contracts": fileURLToPath(
        new URL("../../packages/contracts/src/index.ts", import.meta.url),
      ),
    },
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
