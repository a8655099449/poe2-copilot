import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import type { DaemonOptions } from "@poe2-copilot/daemon/server";

type CoreOptions = NonNullable<DaemonOptions["coreOptions"]>;
type RuntimeOptions = { packageRoot: string };

interface BridgeModule {
  createPobEngineFromRuntime(options: RuntimeOptions): NonNullable<CoreOptions["pobEngine"]> | null;
  detectPobRuntime(options: RuntimeOptions): ReturnType<NonNullable<CoreOptions["detectRuntime"]>>;
}

/** LuaJIT is a native child process: it cannot read the virtual app.asar filesystem. */
export function packagedEngineOptions(bridge: BridgeModule, packageRoot: string): CoreOptions {
  const options = { packageRoot };
  return {
    pobEngine: bridge.createPobEngineFromRuntime(options),
    detectRuntime: () => bridge.detectPobRuntime(options),
  };
}

export async function loadPackagedEngineOptions(packageRoot: string): Promise<CoreOptions> {
  // Resolve the bridge already used by the daemon's core, without adding a second dependency.
  const desktopRequire = createRequire(import.meta.url);
  const daemonRequire = createRequire(desktopRequire.resolve("@poe2-copilot/daemon/server"));
  const coreRequire = createRequire(daemonRequire.resolve("@poe2-copilot/core"));
  const bridgeUrl = pathToFileURL(coreRequire.resolve("@poe2-copilot/pob-bridge")).href;
  const bridge = (await import(bridgeUrl)) as BridgeModule;
  return packagedEngineOptions(bridge, packageRoot);
}
