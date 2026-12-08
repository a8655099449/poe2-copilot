import type { ClipboardParseTextOutput, ToolResult } from "@poe2-copilot/contracts";
import type { ClipboardProvider } from "@poe2-copilot/core";

export interface ClipboardWatcherDeps {
  clipboard: ClipboardProvider;
  parse: (text: string) => Promise<ToolResult<ClipboardParseTextOutput>>;
  onParsed: (output: ClipboardParseTextOutput) => void;
}

export interface ClipboardWatchStatus {
  watching: boolean;
  intervalMs: number | null;
}

/**
 * 只读轮询系统剪贴板：仅在文本变化且解析成功时回调。
 * 绝不注入游戏进程、不模拟任何游戏操作。
 */
export class ClipboardWatcher {
  private timer: NodeJS.Timeout | null = null;
  private watching = false;
  private intervalMs: number | null = null;
  private lastText: string | null = null;
  private busy = false;

  constructor(private readonly deps: ClipboardWatcherDeps) {}

  start(intervalMs: number): void {
    this.stop();
    this.watching = true;
    this.intervalMs = intervalMs;
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
    this.timer.unref();
    void this.tick();
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.watching = false;
    this.intervalMs = null;
    this.lastText = null;
  }

  status(): ClipboardWatchStatus {
    return { watching: this.watching, intervalMs: this.intervalMs };
  }

  async tick(): Promise<void> {
    if (this.busy || !this.watching) return;
    this.busy = true;
    try {
      const text = await this.deps.clipboard.readText();
      if (text === null) {
        this.lastText = null;
        return;
      }
      if (text === this.lastText) return;
      this.lastText = text;
      const result = await this.deps.parse(text);
      if (result.ok && result.data !== undefined) this.deps.onParsed(result.data);
    } catch {
      // 剪贴板读取偶发失败（被其他进程占用等）不应中断监听。
    } finally {
      this.busy = false;
    }
  }
}
