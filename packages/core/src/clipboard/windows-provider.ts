import { execFile } from "node:child_process";
import type { ClipboardProvider } from "./provider.js";

const POWERSHELL_ARGS = [
  "-NoProfile",
  "-NonInteractive",
  "-Command",
  "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Get-Clipboard -Raw",
];

/**
 * Windows 剪贴板读取适配器：子进程调用 PowerShell Get-Clipboard。
 * 只读操作，不注入游戏进程、不监听输入，符合 GGG ToS 红线。
 */
export class WindowsClipboardProvider implements ClipboardProvider {
  readonly name = "powershell";
  private readonly platform: NodeJS.Platform;

  constructor(platform: NodeJS.Platform = process.platform) {
    this.platform = platform;
  }

  isAvailable(): boolean {
    return this.platform === "win32";
  }

  readText(): Promise<string | null> {
    if (!this.isAvailable()) {
      return Promise.reject(new Error("当前平台不支持 Windows 剪贴板读取"));
    }
    return new Promise((resolvePromise, rejectPromise) => {
      execFile(
        "powershell.exe",
        POWERSHELL_ARGS,
        { timeout: 5000, windowsHide: true, maxBuffer: 5 * 1024 * 1024, encoding: "utf8" },
        (error, stdout) => {
          if (error !== null) {
            rejectPromise(new Error(`调用 PowerShell Get-Clipboard 失败：${error.message}`));
            return;
          }
          const text = stdout.replace(/\r\n/g, "\n");
          resolvePromise(text.trim().length === 0 ? null : text);
        },
      );
    });
  }
}
