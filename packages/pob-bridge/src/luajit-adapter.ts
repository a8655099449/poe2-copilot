import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import type { ErrorCode } from "@poe2-copilot/contracts";
import { ERROR_CATALOG } from "@poe2-copilot/contracts";
import {
  EngineProtocolError,
  EngineRestartedError,
  type EngineRestartReason,
  EngineUnavailableError,
  PobEngineError,
} from "./errors.js";
import {
  PingResultSchema,
  parseDiffItem,
  parsePanel,
  parseStatWeights,
  RpcEnvelopeSchema,
  WarmupResultSchema,
} from "./protocol.js";
import type {
  CalcStatsRequest,
  CalcStatsResult,
  DiffItemRequest,
  DiffItemResult,
  PobEngineAdapter,
  PobEngineStatus,
  StatWeightsRequest,
  StatWeightsResult,
} from "./types.js";

const DEFAULT_REQUEST_TIMEOUT_MS = 6000;
const DEFAULT_STAT_WEIGHTS_TIMEOUT_MS = 15000;
/** PoB Wrapper 冷启动（加载全部 Lua 模块）约 2s，不计入单次计算超时。 */
const WARMUP_TIMEOUT_MS = 20000;
const MAX_BUFFER_CHARS = 4_000_000;
const RESULT_CACHE_SIZE = 64;

/** 缓存成功的计算及相同请求的进行中 Promise，失败后允许重试。 */
class ResultCache<T> {
  private readonly entries = new Map<string, Promise<T>>();

  async get(key: string, compute: () => Promise<T>): Promise<T> {
    let result = this.entries.get(key);
    if (result === undefined) {
      result = compute();
    } else {
      this.entries.delete(key);
    }
    this.entries.set(key, result);
    if (this.entries.size > RESULT_CACHE_SIZE) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    try {
      return structuredClone(await result);
    } catch (error) {
      if (this.entries.get(key) === result) this.entries.delete(key);
      throw error;
    }
  }

  clear(): void {
    this.entries.clear();
  }
}

function buildHash(xml: string): string {
  return createHash("sha256").update(xml).digest("hex");
}

interface PendingRequest {
  settle(result: unknown): void;
  fail(error: unknown): void;
  timer: NodeJS.Timeout;
}

export interface PobProcessOptions {
  command: string;
  bridgeScript: string;
  pobDir?: string | null;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  requestTimeoutMs?: number;
  statWeightsTimeoutMs?: number;
  maxCrashRetries?: number;
}

const KNOWN_ENGINE_CODES: Readonly<Record<string, ErrorCode>> = {
  ENGINE_UNAVAILABLE: "ENGINE_UNAVAILABLE",
  POB_PARSE_FAILED: "POB_PARSE_FAILED",
  BUILD_NOT_FOUND: "BUILD_NOT_FOUND",
  INVALID_INPUT: "INVALID_INPUT",
  UNSUPPORTED_OPERATION: "UNSUPPORTED_OPERATION",
  ENGINE_RESTARTED: "ENGINE_RESTARTED",
};

/**
 * 常驻 LuaJIT + headless_bridge.lua 子进程适配器。
 * - 按行分隔 JSON-RPC；单次 calcStats/diffItem ≤ 3s、statWeights ≤ 15s；
 * - 超时或崩溃立即熔断、清理并返回 ENGINE_RESTARTED，下次请求自动拉起干净实例；
 * - 严禁把引擎 stderr 日志写入 stdout 或 ToolResult，避免污染协议与泄漏本机路径。
 */
export class LuaJitPobProcessAdapter implements PobEngineAdapter {
  private child: ChildProcessWithoutNullStreams | null = null;
  private buffer = "";
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private version: string | null = null;
  private patchVersion: string | null = null;
  private pinged = false;
  private restarts = 0;
  private disposed = false;
  private starting: Promise<void> | null = null;
  private calculationQueue: Promise<unknown> = Promise.resolve();
  private readonly statsCache = new ResultCache<CalcStatsResult>();
  private readonly diffCache = new ResultCache<DiffItemResult>();

  private readonly requestTimeoutMs: number;
  private readonly statWeightsTimeoutMs: number;
  private readonly maxCrashRetries: number;

  constructor(private readonly options: PobProcessOptions) {
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.statWeightsTimeoutMs = options.statWeightsTimeoutMs ?? DEFAULT_STAT_WEIGHTS_TIMEOUT_MS;
    this.maxCrashRetries = options.maxCrashRetries ?? 1;
  }

  async getStatus(): Promise<PobEngineStatus> {
    if (!this.disposed && !this.pinged) {
      // 状态查询本身即一次就绪探活：懒启动子进程并取回真实 PoB 版本。
      try {
        await this.ensureStarted();
      } catch {
        // 引擎不可用不向状态查询抛错，保持 running=false 的诚实结果。
      }
    }
    return {
      running: this.child !== null,
      version: this.version,
      restarts: this.restarts,
      ...(this.patchVersion !== null ? { patchVersion: this.patchVersion } : {}),
    };
  }

  async calcStats(request: CalcStatsRequest): Promise<CalcStatsResult> {
    const key = JSON.stringify([
      buildHash(request.buildXml),
      request.preset,
      request.mapMods ?? [],
      request.mainSkillOverride ?? null,
    ]);
    return await this.statsCache.get(key, () =>
      this.enqueue(() =>
        this.requestTyped(
          "calc_stats",
          {
            xml: request.buildXml,
            preset: request.preset,
            ...(request.mapMods !== undefined ? { mapMods: [...request.mapMods] } : {}),
            ...(request.mainSkillOverride !== undefined
              ? { mainSkillOverride: request.mainSkillOverride }
              : {}),
          },
          this.requestTimeoutMs,
          parsePanel,
        ),
      ),
    );
  }

  async diffItem(request: DiffItemRequest): Promise<DiffItemResult> {
    const key = JSON.stringify([
      buildHash(request.buildXml),
      request.preset,
      request.slot,
      request.itemText,
    ]);
    return await this.diffCache.get(key, () =>
      this.enqueue(() =>
        this.requestTyped(
          "diff_item",
          {
            xml: request.buildXml,
            slot: request.slot,
            itemText: request.itemText,
            preset: request.preset,
          },
          this.requestTimeoutMs,
          parseDiffItem,
        ),
      ),
    );
  }

  async calcStatWeights(request: StatWeightsRequest): Promise<StatWeightsResult> {
    return await this.enqueue(() =>
      this.requestTyped(
        "stat_weights",
        { xml: request.buildXml, metric: request.metric },
        this.statWeightsTimeoutMs,
        parseStatWeights,
      ),
    );
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.clearCaches();
    const child = this.child;
    this.child = null;
    this.pinged = false;
    if (child !== null) {
      child.removeAllListeners("exit");
      child.kill();
    }
    this.failAll(new EngineUnavailableError("PoB2 引擎适配器已释放"));
  }

  private async ensureStarted(): Promise<void> {
    if (this.disposed) throw new EngineUnavailableError("PoB2 引擎适配器已释放");
    if (this.pinged) return;
    this.starting ??= this.startEngine();
    const starting = this.starting;
    try {
      await starting;
    } finally {
      if (this.starting === starting) this.starting = null;
    }
  }

  private async startEngine(): Promise<void> {
    const child = this.ensureChild();
    try {
      const ping = await this.requestTyped("ping", {}, this.requestTimeoutMs, (raw) =>
        PingResultSchema.parse(raw),
      );
      this.version = ping.version;
      if (ping.patchVersion !== undefined) this.patchVersion = ping.patchVersion;
      const warmup = await this.requestTyped("warmup", {}, WARMUP_TIMEOUT_MS, (raw) =>
        WarmupResultSchema.parse(raw),
      );
      if (!warmup.ready) throw new EngineUnavailableError("PoB2 引擎预热失败");
      if (warmup.version !== null) this.version = warmup.version;
      if (warmup.patchVersion !== undefined) this.patchVersion = warmup.patchVersion;
      this.pinged = true;
    } catch (error) {
      if (this.child === child) this.killChild("PoB2 引擎预热失败，已清理进程", "timeout");
      throw error;
    }
  }

  private enqueue<T>(compute: () => Promise<T>): Promise<T> {
    const result = this.calculationQueue.then(async () => {
      let attempt = 0;
      while (true) {
        try {
          await this.ensureStarted();
          return await compute();
        } catch (error) {
          if (
            error instanceof EngineRestartedError &&
            error.reason === "crash" &&
            !this.disposed &&
            attempt < this.maxCrashRetries
          ) {
            attempt += 1;
            continue;
          }
          throw error;
        }
      }
    });
    this.calculationQueue = result.catch(() => {});
    return result;
  }

  private clearCaches(): void {
    this.statsCache.clear();
    this.diffCache.clear();
    this.buffer = "";
  }

  private ensureChild(): ChildProcessWithoutNullStreams {
    if (this.disposed) throw new EngineUnavailableError("PoB2 引擎适配器已释放");
    if (this.child !== null) return this.child;
    const env: NodeJS.ProcessEnv = { ...process.env, ...this.options.env };
    if (this.options.pobDir !== undefined && this.options.pobDir !== null) {
      env.POE2_POB_DIR = resolve(this.options.pobDir);
    }
    delete env.POE2_CN_POESESSID;
    delete env.POB2_POESESSID;
    delete env.POE2_TW_POESESSID;
    const child = spawn(this.options.command, [this.options.bridgeScript], {
      ...(this.options.cwd !== undefined ? { cwd: this.options.cwd } : {}),
      env,
    });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (this.child === child) this.handleStdout(chunk);
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", () => {
      // 引擎诊断日志统一丢弃，避免打印用户本机路径或污染协议。
    });
    child.on("error", (error: Error) => this.handleSpawnError(child, error));
    child.on("exit", (code, signal) => this.handleExit(child, code, signal));
    this.child = child;
    return child;
  }

  private handleSpawnError(child: ChildProcessWithoutNullStreams, error: Error): void {
    if (this.child !== child) return;
    this.child = null;
    this.pinged = false;
    this.version = null;
    this.patchVersion = null;
    this.clearCaches();
    this.failAll(new EngineUnavailableError(`无法启动 PoB2 引擎进程：${error.message}`));
  }

  private handleExit(
    child: ChildProcessWithoutNullStreams,
    code: number | null,
    signal: NodeJS.Signals | null,
  ): void {
    if (this.child !== child) return;
    this.child = null;
    this.pinged = false;
    this.version = null;
    this.patchVersion = null;
    this.clearCaches();
    const hadPending = this.pending.size > 0;
    this.failAll(
      new EngineRestartedError(
        `PoB2 引擎子进程意外退出（code=${String(code)}, signal=${String(signal)}），已清理待重启`,
        "crash",
      ),
    );
    if (hadPending) this.restarts += 1;
  }

  private killChild(reason: string, restartReason: EngineRestartReason = "timeout"): void {
    const child = this.child;
    this.child = null;
    this.pinged = false;
    this.clearCaches();
    this.version = null;
    this.patchVersion = null;
    this.restarts += 1;
    if (child !== null) {
      child.removeAllListeners("exit");
      child.kill();
    }
    this.failAll(new EngineRestartedError(reason, restartReason));
  }

  private failAll(error: unknown): void {
    const entries = [...this.pending.values()];
    this.pending.clear();
    for (const entry of entries) entry.fail(error);
  }

  private handleStdout(chunk: string): void {
    this.buffer += chunk;
    if (this.buffer.length > MAX_BUFFER_CHARS) {
      this.buffer = "";
      this.failAll(new EngineProtocolError("stdout 缓冲超过上限，疑似引擎输出异常"));
      return;
    }
    let index = this.buffer.indexOf("\n");
    while (index >= 0) {
      const line = this.buffer.slice(0, index);
      this.buffer = this.buffer.slice(index + 1);
      this.handleLine(line);
      index = this.buffer.indexOf("\n");
    }
  }

  private handleLine(line: string): void {
    const trimmed = line.trim();
    if (trimmed.length === 0) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      this.failAll(new EngineProtocolError("引擎返回了非 JSON 行"));
      return;
    }
    const envelope = RpcEnvelopeSchema.safeParse(parsed);
    if (!envelope.success) {
      this.failAll(new EngineProtocolError("引擎 JSON-RPC 信封结构非法"));
      return;
    }
    const id = Number(envelope.data.id);
    const pending = this.pending.get(id);
    if (pending === undefined) return;
    this.pending.delete(id);
    if (envelope.data.ok && envelope.data.result !== undefined) {
      pending.settle(envelope.data.result);
      return;
    }
    if (!envelope.data.ok && envelope.data.error !== undefined) {
      const code = KNOWN_ENGINE_CODES[envelope.data.error.code] ?? "ENGINE_UNAVAILABLE";
      pending.fail(
        new PobEngineError(
          code,
          `引擎错误（${envelope.data.error.code}）：${envelope.data.error.message}`,
          ERROR_CATALOG[code].retryable,
        ),
      );
      return;
    }
    pending.fail(new EngineProtocolError("引擎响应缺少 result 或 error 字段"));
  }

  private async requestRaw(method: string, params: unknown, timeoutMs: number): Promise<unknown> {
    const child = this.ensureChild();
    const id = this.nextId;
    this.nextId += 1;
    return await new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        this.killChild(`引擎请求 ${method} 超时（${timeoutMs}ms），已熔断清理`, "timeout");
        reject(
          new EngineRestartedError(
            `引擎请求 ${method} 超时（${timeoutMs}ms），已熔断并重启`,
            "timeout",
          ),
        );
      }, timeoutMs);
      timer.unref();
      this.pending.set(id, {
        settle: (result) => {
          clearTimeout(timer);
          resolve(result);
        },
        fail: (error) => {
          clearTimeout(timer);
          reject(error);
        },
        timer,
      });
      const payload = `${JSON.stringify({ id, method, params })}\n`;
      child.stdin.write(payload, (error: Error | null | undefined) => {
        if (error === null || error === undefined) return;
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        clearTimeout(timer);
        reject(new EngineRestartedError(`写入引擎 stdin 失败：${error.message}`, "crash"));
      });
    });
  }

  private async requestTyped<T>(
    method: string,
    params: unknown,
    timeoutMs: number,
    parse: (raw: unknown) => T,
  ): Promise<T> {
    const raw = await this.requestRaw(method, params, timeoutMs);
    try {
      return parse(raw);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new EngineProtocolError(message.slice(0, 500));
    }
  }
}
