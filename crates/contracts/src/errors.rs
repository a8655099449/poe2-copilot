use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ErrorCode {
    NinjaHarInvalid,
    BuildNotFound,
    PlanNotFound,
    PobParseFailed,
    ClipboardNotPoe2Item,
    EngineUnavailable,
    TradeRateLimited,
    ComplianceBlocked,
    ClipboardReadFailed,
    InvalidInput,
    StoreIoError,
    UnsupportedOperation,
    EngineRestarted,
    InternalError,
}

impl ErrorCode {
    pub const ALL: [ErrorCode; 14] = [
        ErrorCode::NinjaHarInvalid,
        ErrorCode::BuildNotFound,
        ErrorCode::PlanNotFound,
        ErrorCode::PobParseFailed,
        ErrorCode::ClipboardNotPoe2Item,
        ErrorCode::EngineUnavailable,
        ErrorCode::TradeRateLimited,
        ErrorCode::ComplianceBlocked,
        ErrorCode::ClipboardReadFailed,
        ErrorCode::InvalidInput,
        ErrorCode::StoreIoError,
        ErrorCode::UnsupportedOperation,
        ErrorCode::EngineRestarted,
        ErrorCode::InternalError,
    ];

    pub const fn as_str(self) -> &'static str {
        match self {
            ErrorCode::NinjaHarInvalid => "NINJA_HAR_INVALID",
            ErrorCode::BuildNotFound => "BUILD_NOT_FOUND",
            ErrorCode::PlanNotFound => "PLAN_NOT_FOUND",
            ErrorCode::PobParseFailed => "POB_PARSE_FAILED",
            ErrorCode::ClipboardNotPoe2Item => "CLIPBOARD_NOT_POE2_ITEM",
            ErrorCode::EngineUnavailable => "ENGINE_UNAVAILABLE",
            ErrorCode::TradeRateLimited => "TRADE_RATE_LIMITED",
            ErrorCode::ComplianceBlocked => "COMPLIANCE_BLOCKED",
            ErrorCode::ClipboardReadFailed => "CLIPBOARD_READ_FAILED",
            ErrorCode::InvalidInput => "INVALID_INPUT",
            ErrorCode::StoreIoError => "STORE_IO_ERROR",
            ErrorCode::UnsupportedOperation => "UNSUPPORTED_OPERATION",
            ErrorCode::EngineRestarted => "ENGINE_RESTARTED",
            ErrorCode::InternalError => "INTERNAL_ERROR",
        }
    }

    pub fn from_wire_code(code: &str) -> Option<Self> {
        match code {
            "NINJA_HAR_INVALID" => Some(ErrorCode::NinjaHarInvalid),
            "BUILD_NOT_FOUND" => Some(ErrorCode::BuildNotFound),
            "PLAN_NOT_FOUND" => Some(ErrorCode::PlanNotFound),
            "POB_PARSE_FAILED" => Some(ErrorCode::PobParseFailed),
            "CLIPBOARD_NOT_POE2_ITEM" => Some(ErrorCode::ClipboardNotPoe2Item),
            "ENGINE_UNAVAILABLE" => Some(ErrorCode::EngineUnavailable),
            "TRADE_RATE_LIMITED" => Some(ErrorCode::TradeRateLimited),
            "COMPLIANCE_BLOCKED" => Some(ErrorCode::ComplianceBlocked),
            "CLIPBOARD_READ_FAILED" => Some(ErrorCode::ClipboardReadFailed),
            "INVALID_INPUT" => Some(ErrorCode::InvalidInput),
            "STORE_IO_ERROR" => Some(ErrorCode::StoreIoError),
            "UNSUPPORTED_OPERATION" => Some(ErrorCode::UnsupportedOperation),
            "ENGINE_RESTARTED" => Some(ErrorCode::EngineRestarted),
            "INTERNAL_ERROR" => Some(ErrorCode::InternalError),
            _ => None,
        }
    }

    pub const fn catalog(self) -> ErrorCodeDefault {
        error_catalog(self)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ErrorCodeDefault {
    pub retryable: bool,
    pub description: &'static str,
    pub suggested_next_action: &'static str,
}

pub const fn error_catalog(code: ErrorCode) -> ErrorCodeDefault {
    match code {
        ErrorCode::NinjaHarInvalid => ErrorCodeDefault {
            retryable: false,
            description: "未找到可解析的忍者网榜单或角色响应",
            suggested_next_action:
                "请在榜单或角色页面加载完成后重新导出含响应正文的 HAR，再调用 ninja_import_har。",
        },
        ErrorCode::BuildNotFound => ErrorCodeDefault {
            retryable: false,
            description: "指定的 buildId 不存在",
            suggested_next_action:
                "调用 build_list 查看可用 ID，或调用 build_import 重新导入 PoB2 分享码 / XML。",
        },
        ErrorCode::PlanNotFound => ErrorCodeDefault {
            retryable: false,
            description: "指定的 planId 换装方案不存在",
            suggested_next_action:
                "调用 plan_list 查看可用换装方案，或调用 plan_create 创建新换装方案。",
        },
        ErrorCode::PobParseFailed => ErrorCodeDefault {
            retryable: false,
            description: "PoB2 分享码或 XML 格式异常",
            suggested_next_action:
                "请确认是否为 PoE 2 版本的 PoB2 分享码或 XML，而非 PoE 1 存档；分享码应为 URL-safe Base64 编码的 zlib 压缩 XML。",
        },
        ErrorCode::ClipboardNotPoe2Item => ErrorCodeDefault {
            retryable: false,
            description: "剪贴板内容不是 PoE 2 物品文本",
            suggested_next_action:
                "请用户在游戏内鼠标悬停在装备 / 换界石上按 Ctrl+C 后再重试，或改用 clipboard_parse_text 直接传入文本。",
        },
        ErrorCode::EngineUnavailable => ErrorCodeDefault {
            retryable: true,
            description: "Headless PoB2 (LuaJIT) 计算引擎未就绪",
            suggested_next_action:
                "请在客户端「设置 → 离线资源包管理」点击一键下载 PoB2 精确计算引擎包（pack-pob2），或调用 POST /api/v1/assets/install/pack-pob2 触发下载后重试；未下载期间可先使用 build_inspect 的静态装备/技能/天赋数据。",
        },
        ErrorCode::TradeRateLimited => ErrorCodeDefault {
            retryable: true,
            description: "触发国服市集 API 限流保护（本地主动退避）",
            suggested_next_action: "等待 retryAfterMs 后重试，并降低并发，严禁绕过官方限流。",
        },
        ErrorCode::ComplianceBlocked => ErrorCodeDefault {
            retryable: false,
            description: "请求试图执行被 GGG ToS 禁止的操作",
            suggested_next_action:
                "本工具禁止自动化交易/内存读取等操作，请改为生成市集跳转链接由玩家人工确认。",
        },
        ErrorCode::ClipboardReadFailed => ErrorCodeDefault {
            retryable: true,
            description: "读取系统剪贴板失败（可能为空、无权限或当前平台不支持）",
            suggested_next_action:
                "确认当前为 Windows 且剪贴板含文本内容；必要时在游戏中重新 Ctrl+C，或改用 clipboard_parse_text 直接传入文本。",
        },
        ErrorCode::InvalidInput => ErrorCodeDefault {
            retryable: false,
            description: "工具入参未通过契约校验",
            suggested_next_action:
                "检查参数名称与类型是否符合 docs/02-agent-interface-spec.md 中的 Zod Schema。",
        },
        ErrorCode::StoreIoError => ErrorCodeDefault {
            retryable: true,
            description: "本地 BuildStore 读写失败",
            suggested_next_action: "检查 data/builds 目录是否可写、磁盘是否已满，然后重试。",
        },
        ErrorCode::UnsupportedOperation => ErrorCodeDefault {
            retryable: false,
            description: "当前里程碑尚未支持该操作",
            suggested_next_action:
                "改用当前里程碑已开放的能力（system_status / build_* / clipboard_*）。",
        },
        ErrorCode::EngineRestarted => ErrorCodeDefault {
            retryable: true,
            description: "PoB2 引擎子进程异常退出或请求超时，桥接层已清理并重启",
            suggested_next_action:
                "直接重试当前模拟请求；若反复触发请运行 poe2 system doctor 检查 LuaJIT 与 PoB2 数据目录。",
        },
        ErrorCode::InternalError => ErrorCodeDefault {
            retryable: true,
            description: "未预期的内部错误",
            suggested_next_action:
                "请重试一次；若持续出现，请记录调用参数并反馈给 poe2-copilot 维护者。",
        },
    }
}
