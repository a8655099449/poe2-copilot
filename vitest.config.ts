import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const resolvePackage = (relative: string): string =>
  fileURLToPath(new URL(relative, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@poe2-copilot/contracts": resolvePackage("./packages/contracts/src/index.ts"),
      "@poe2-copilot/pob-bridge": resolvePackage("./packages/pob-bridge/src/index.ts"),
      "@poe2-copilot/core": resolvePackage("./packages/core/src/index.ts"),
      "@poe2-copilot/trade": resolvePackage("./packages/trade/src/index.ts"),
    },
  },
  test: {
    include: [
      "packages/*/test/**/*.test.ts",
      "apps/daemon/test/**/*.test.ts",
      "apps/web/test/**/*.test.ts",
      "apps/desktop/test/**/*.test.ts",
    ],
    environment: "node",
    testTimeout: 15_000,
    reporters: ["default"],
  },
});
