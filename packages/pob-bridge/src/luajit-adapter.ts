import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import type { ErrorCode } from "@poe2-copilot/contracts";
import { ERROR_CATALOG } from "@poe2-copilot/contracts";
import {
  EngineProtocolError,
  EngineRestartedError,
  EngineUnavailableError,
  PobEngineError,
} from "./errors.js";
import {
  PingResultSchema,
  parseDiffItem,
  parsePanel,
  parseStatWeights,
  RpcEnvelopeSchema,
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

const DEFAULT_REQUEST_TIMEOUT_MS = 3000;
const DEFAULT_STAT_WEIGHTS_TIMEOUT_MS = 15000;
const MAX_BUFFER_CHARS = 4_000_000;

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
}

const KNOWN_ENGINE_CODES: Readonly<Record<string, ErrorCode>> = {
  ENGINE_UNAVAILABLE: "ENGINE_UNAVAILABLE",
  POB_PARSE_FAILED: "POB_PARSE_FAILED",
  BUILD_NOT_FOUND: "BUILD_NOT_FOUND",
  INVALID_INPUT: "INVALID_INPUT",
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
  private pinged = false;
  private restarts = 0;
  private disposed = false;

  private readonly requestTimeoutMs: number;
  private readonly statWeightsTimeoutMs: number;

  constructor(private readonly options: PobProcessOptions) {
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.statWeightsTimeoutMs = options.statWeightsTimeoutMs ?? DEFAULT_STAT_WEIGHTS_TIMEOUT_MS;
  }

  async getStatus(): Promise<PobEngineStatus> {
    return { running: this.child !== null, version: this.version, restarts: this.restarts };
  }

  async calcStats(request: CalcStatsRequest): Promise<CalcStatsResult> {
    await this.ensureStarted();
    return await this.requestTyped(
      "calc_stats",
      {
        xml: request.buildXml,
        preset: request.preset,
        ...(request.mapMods !== undefined ? { mapMods: [...request.mapMods] } : {}),
      },
      this.requestTimeoutMs,
      parsePanel,
    );
  }

  async diffItem(request: DiffItemRequest): Promise<DiffItemResult> {
    await this.ensureStarted();
    return await this.requestTyped(
      "diff_item",
      {
        xml: request.buildXml,
        slot: request.slot,
        itemText: request.itemText,
        preset: request.preset,
      },
      this.requestTimeoutMs,
      parseDiffItem,
    );
  }

  async calcStatWeights(request: StatWeightsRequest): Promise<StatWeightsResult> {
    await this.ensureStarted();
    return await this.requestTyped(
      "stat_weights",
      { xml: request.buildXml, metric: request.metric },
      this.statWeightsTimeoutMs,
      parseStatWeights,
    );
  }

  async dispose(): Promise<void> {
    this.disposed = true;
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
    this.ensureChild();
    if (this.pinged) return;
    const ping = await this.requestTyped("ping", {}, this.requestTimeoutMs, (raw) =>
      PingResultSchema.parse(raw),
    );
    this.version = ping.version;
    this.pinged = true;
  }

  private ensureChild(): ChildProcessWithoutNullStreams {
    if (this.disposed) throw new EngineUnavailableError("PoB2 引擎适配器已释放");
    if (this.child !== null) return this.child;
    const env: NodeJS.ProcessEnv = { ...process.env, ...this.options.env };
    if (this.options.pobDir !== undefined && this.options.pobDir !== null) {
      env.POE2_POB_DIR = this.options.pobDir;
    }
    const child = spawn(this.options.command, [this.options.bridgeScript], {
      ...(this.options.cwd !== undefined ? { cwd: this.options.cwd } : {}),
      env,
    });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => this.handleStdout(chunk));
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
    const hadPending = this.pending.size > 0;
    this.failAll(
      new EngineRestartedError(
        `PoB2 引擎子进程意外退出（code=${String(code)}, signal=${String(signal)}），已清理待重启`,
      ),
    );
    if (hadPending) this.restarts += 1;
  }

  private killChild(reason: string): void {
    const child = this.child;
    this.child = null;
    this.pinged = false;
    this.version = null;
    this.restarts += 1;
    if (child !== null) {
      child.removeAllListeners("exit");
      child.kill();
    }
    this.failAll(new EngineRestartedError(reason));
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
        this.killChild(`引擎请求 ${method} 超时（${timeoutMs}ms），已熔断清理`);
        reject(new EngineRestartedError(`引擎请求 ${method} 超时（${timeoutMs}ms），已熔断并重启`));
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
        reject(new EngineRestartedError(`写入引擎 stdin 失败：${error.message}`));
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
