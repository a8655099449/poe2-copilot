#!/usr/bin/env node
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { ReleaseRepositorySchema, ReleaseVersionSchema } from "@poe2-copilot/contracts";
import { z } from "zod";
import { DEFAULT_DAEMON_PORT, startDaemon } from "./server.js";

const USAGE = `poe2-daemon — PoE2 Copilot 本地守护服务（仅绑定 127.0.0.1，绝不暴露公网）

用法：
  poe2-daemon [--port <18888>] [--host <127.0.0.1>] [--web-dist <apps/web/dist>] [--cloud-web]

环境变量：
  POE2_DAEMON_PORT   覆盖默认端口 18888
  POE2_MCP_ENTRY     覆盖 mcp-server 构建产物路径（用于「复制 MCP 配置」）`;

interface CliOptions {
  port: number;
  host: string | undefined;
  webDistDir: string | undefined;
  cloudWeb: boolean;
  help: boolean;
}

function readFlagValue(argv: string[], index: number, flag: string): string {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) {
    throw new Error(`参数 ${flag} 缺少取值`);
  }
  return value;
}

function parseArgs(argv: readonly string[]): CliOptions {
  let port: number | undefined;
  let host: string | undefined;
  let webDistDir: string | undefined;
  let cloudWeb = false;
  let help = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    if (arg === "--help" || arg === "-h") {
      help = true;
      continue;
    }
    if (arg === "--cloud-web") {
      cloudWeb = true;
      continue;
    }
    if (arg === "--port" || arg === "--host" || arg === "--web-dist") {
      const value = readFlagValue([...argv], i, arg);
      i += 1;
      if (arg === "--port") {
        port = Number(value);
      } else if (arg === "--host") {
        host = value;
      } else {
        webDistDir = resolve(value);
      }
      continue;
    }
    if (arg.startsWith("--port=")) {
      port = Number(arg.slice("--port=".length));
      continue;
    }
    if (arg.startsWith("--host=")) {
      host = arg.slice("--host=".length);
      continue;
    }
    if (arg.startsWith("--web-dist=")) {
      webDistDir = resolve(arg.slice("--web-dist=".length));
      continue;
    }
    throw new Error(`未知参数：${arg}`);
  }
  const envPort = process.env.POE2_DAEMON_PORT;
  const resolvedPort = port ?? (envPort !== undefined ? Number(envPort) : DEFAULT_DAEMON_PORT);
  if (!Number.isInteger(resolvedPort) || resolvedPort < 1 || resolvedPort > 65_535) {
    throw new Error(`端口非法：${resolvedPort}（需为 1~65535 的整数）`);
  }
  return { port: resolvedPort, host, webDistDir, cloudWeb, help };
}

const TauriConfigManifestSchema = z.object({
  version: ReleaseVersionSchema,
});

const DesktopManifestSchema = z.object({
  version: ReleaseVersionSchema,
  poe2ReleaseRepository: ReleaseRepositorySchema,
});

const DEFAULT_RELEASE_REPOSITORY = "a8655099449/poe2-copilot";

async function readDesktopUpdateSource() {
  let legacyRepo = DEFAULT_RELEASE_REPOSITORY;
  let legacyVersion: string | undefined;
  try {
    const manifestText = await readFile(
      new URL("../../desktop/package.json", import.meta.url),
      "utf8",
    );
    const manifest: unknown = JSON.parse(manifestText);
    const parsed = DesktopManifestSchema.safeParse(manifest);
    if (parsed.success) {
      legacyRepo = parsed.data.poe2ReleaseRepository;
      legacyVersion = parsed.data.version;
    }
  } catch {
    // Ignore missing legacy Electron manifest.
  }

  try {
    const tauriText = await readFile(
      new URL("../../tauri/src-tauri/tauri.conf.json", import.meta.url),
      "utf8",
    );
    const tauriJson: unknown = JSON.parse(tauriText);
    const parsedTauri = TauriConfigManifestSchema.safeParse(tauriJson);
    if (parsedTauri.success) {
      return { version: parsedTauri.data.version, repository: legacyRepo };
    }
  } catch {
    // Fall back to legacy desktop manifest when Tauri config is absent.
  }

  if (legacyVersion !== undefined) {
    return { version: legacyVersion, repository: legacyRepo };
  }
  return undefined;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
    return;
  }
  if (options.webDistDir !== undefined && !existsSync(options.webDistDir)) {
    throw new Error(`--web-dist 目录不存在：${options.webDistDir}`);
  }
  const desktopUpdate = await readDesktopUpdateSource();
  const daemon = await startDaemon({
    port: options.port,
    ...(options.host !== undefined ? { host: options.host } : {}),
    ...(options.cloudWeb ? { allowProxiedOrigin: true } : {}),
    ...(options.webDistDir !== undefined ? { webDistDir: options.webDistDir } : {}),
    ...(desktopUpdate ? { desktopUpdate } : {}),
  });
  const listenDisplay = options.host?.trim() || "127.0.0.1";
  console.log(
    options.cloudWeb
      ? `PoE2 Copilot Daemon 已启动（云端同源代理模式 · ${listenDisplay}）`
      : "PoE2 Copilot Daemon 已启动（仅本机回环可访问）",
  );
  console.log(`  REST  http://${listenDisplay}:${daemon.port}/api/v1/system/status`);
  console.log(`  WS    ws://${listenDisplay}:${daemon.port}/ws`);
  console.log(
    options.webDistDir === undefined
      ? "  静态  自动探测 apps/web/dist（未构建时仅提供 API）"
      : `  静态  ${options.webDistDir}`,
  );
  console.log("按 Ctrl+C 退出。");
  const shutdown = (): void => {
    void daemon.close().then(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error: unknown) => {
  console.error(`守护服务启动失败：${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
