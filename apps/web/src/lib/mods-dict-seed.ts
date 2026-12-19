import modsData from "../data/dict/mods.json" with { type: "json" };

export interface ModsDictPayload {
  readonly cnTradeRules: ReadonlyArray<readonly [string, string]>;
  readonly rules: ReadonlyArray<readonly [string, string]>;
}

/**
 * Node / Vitest 环境同步提供完整词缀规则种子，保证所有离线单测零异步改动；
 * 浏览器构建由 Vite alias 切换到 mods-dict-seed.browser.ts，按需异步拉取 /locales/mods-cn.json。
 */
export const initialModsDict: ModsDictPayload | null = modsData as unknown as ModsDictPayload;
