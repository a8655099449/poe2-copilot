import { z } from "zod";

/**
 * 稳定机器可读错误码。前 6 个与 docs/02-agent-interface-spec.md 第 4 节保持一致；
 * 其余为 M1.1 落地时新增并已回写文档的工程错误码。
 */
export const ERROR_CODES = [
  "NINJA_HAR_INVALID",
  "BUILD_NOT_FOUND",
  "PLAN_NOT_FOUND",
  "POB_PARSE_FAILED",
  "CLIPBOARD_NOT_POE2_ITEM",
  "ENGINE_UNAVAILABLE",
  "TRADE_RATE_LIMITED",
  "COMPLIANCE_BLOCKED",
  "CLIPBOARD_READ_FAILED",
  "INVALID_INPUT",
  "STORE_IO_ERROR",
  "UNSUPPORTED_OPERATION",
  "ENGINE_RESTARTED",
  "INTERNAL_ERROR",
] as const;

export const ErrorCodeSchema = z.enum(ERROR_CODES);

export type ErrorCode = (typeof ERROR_CODES)[number];

export const ErrorCode = {
  NINJA_HAR_INVALID: "NINJA_HAR_INVALID",
  BUILD_NOT_FOUND: "BUILD_NOT_FOUND",
  PLAN_NOT_FOUND: "PLAN_NOT_FOUND",
  POB_PARSE_FAILED: "POB_PARSE_FAILED",
  CLIPBOARD_NOT_POE2_ITEM: "CLIPBOARD_NOT_POE2_ITEM",
  ENGINE_UNAVAILABLE: "ENGINE_UNAVAILABLE",
  TRADE_RATE_LIMITED: "TRADE_RATE_LIMITED",
  COMPLIANCE_BLOCKED: "COMPLIANCE_BLOCKED",
  CLIPBOARD_READ_FAILED: "CLIPBOARD_READ_FAILED",
  INVALID_INPUT: "INVALID_INPUT",
  STORE_IO_ERROR: "STORE_IO_ERROR",
  UNSUPPORTED_OPERATION: "UNSUPPORTED_OPERATION",
  ENGINE_RESTARTED: "ENGINE_RESTARTED",
  INTERNAL_ERROR: "INTERNAL_ERROR",
} as const satisfies Record<ErrorCode, ErrorCode>;

export interface ErrorCodeDefault {
  readonly retryable: boolean;
  readonly description: string;
  readonly suggestedNextAction: string;
}

export const ERROR_CATALOG: Readonly<Record<ErrorCode, ErrorCodeDefault>> = {
  NINJA_HAR_INVALID: {
    retryable: false,
    description: "未找到可解析的忍者网榜单或角色响应",
    suggestedNextAction:
      "请在榜单或角色页面加载完成后重新导出含响应正文的 HAR，再调用 ninja_import_har。",
  },
  BUILD_NOT_FOUND: {
    retryable: false,
    description: "指定的 buildId 不存在",
    suggestedNextAction:
      "调用 build_list 查看可用 ID，或调用 build_import 重新导入 PoB2 分享码 / XML。",
  },
  PLAN_NOT_FOUND: {
    retryable: false,
    description: "指定的 planId 换装方案不存在",
    suggestedNextAction:
      "调用 plan_list 查看可用换装方案，或调用 plan_create 创建新换装方案。",
  },
  POB_PARSE_FAILED: {
    retryable: false,
    description: "PoB2 分享码或 XML 格式异常",
    suggestedNextAction:
      "请确认是否为 PoE 2 版本的 PoB2 分享码或 XML，而非 PoE 1 存档；分享码应为 URL-safe Base64 编码的 zlib 压缩 XML。",
  },
  CLIPBOARD_NOT_POE2_ITEM: {
    retryable: false,
    description: "剪贴板内容不是 PoE 2 物品文本",
    suggestedNextAction:
      "请用户在游戏内鼠标悬停在装备 / 换界石上按 Ctrl+C 后再重试，或改用 clipboard_parse_text 直接传入文本。",
  },
  ENGINE_UNAVAILABLE: {
    retryable: true,
    description: "Headless PoB2 (LuaJIT) 计算引擎未就绪",
    suggestedNextAction:
      "请在客户端「设置 → 离线资源包管理」点击一键下载 PoB2 精确计算引擎包（pack-pob2），或调用 POST /api/v1/assets/install/pack-pob2 触发下载后重试；未下载期间可先使用 build_inspect 的静态装备/技能/天赋数据。",
  },
  TRADE_RATE_LIMITED: {
    retryable: true,
    description: "触发国服市集 API 限流保护（本地主动退避）",
    suggestedNextAction: "等待 retryAfterMs 后重试，并降低并发，严禁绕过官方限流。",
  },
  COMPLIANCE_BLOCKED: {
    retryable: false,
    description: "请求试图执行被 GGG ToS 禁止的操作",
    suggestedNextAction:
      "本工具禁止自动化交易/内存读取等操作，请改为生成市集跳转链接由玩家人工确认。",
  },
  CLIPBOARD_READ_FAILED: {
    retryable: true,
    description: "读取系统剪贴板失败（可能为空、无权限或当前平台不支持）",
    suggestedNextAction:
      "确认当前为 Windows 且剪贴板含文本内容；必要时在游戏中重新 Ctrl+C，或改用 clipboard_parse_text 直接传入文本。",
  },
  INVALID_INPUT: {
    retryable: false,
    description: "工具入参未通过契约校验",
    suggestedNextAction:
      "检查参数名称与类型是否符合 docs/02-agent-interface-spec.md 中的 Zod Schema。",
  },
  STORE_IO_ERROR: {
    retryable: true,
    description: "本地 BuildStore 读写失败",
    suggestedNextAction: "检查 data/builds 目录是否可写、磁盘是否已满，然后重试。",
  },
  UNSUPPORTED_OPERATION: {
    retryable: false,
    description: "当前里程碑尚未支持该操作",
    suggestedNextAction: "改用当前里程碑已开放的能力（system_status / build_* / clipboard_*）。",
  },
  ENGINE_RESTARTED: {
    retryable: true,
    description: "PoB2 引擎子进程异常退出或请求超时，桥接层已清理并重启",
    suggestedNextAction:
      "直接重试当前模拟请求；若反复触发请运行 poe2 system doctor 检查 LuaJIT 与 PoB2 数据目录。",
  },
  INTERNAL_ERROR: {
    retryable: true,
    description: "未预期的内部错误",
    suggestedNextAction: "请重试一次；若持续出现，请记录调用参数并反馈给 poe2-copilot 维护者。",
  },
};
