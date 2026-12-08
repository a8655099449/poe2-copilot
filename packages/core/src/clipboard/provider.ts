export interface ClipboardProvider {
  /** 用于 system_status 展示的可读名称，如 "powershell"。 */
  readonly name: string;
  /** 当前平台 / 环境是否可使用。 */
  isAvailable(): boolean;
  /** 读取剪贴板纯文本；空剪贴板返回 null，读取失败抛错。 */
  readText(): Promise<string | null>;
}

export class StaticClipboardProvider implements ClipboardProvider {
  readonly name = "static";
  private text: string | null;

  constructor(text: string | null) {
    this.text = text;
  }

  setText(text: string | null): void {
    this.text = text;
  }

  isAvailable(): boolean {
    return true;
  }

  async readText(): Promise<string | null> {
    return this.text;
  }
}
