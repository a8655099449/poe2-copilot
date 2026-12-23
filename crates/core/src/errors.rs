use poe2_contracts::{
    err_result, ErrorCode, ToolError, ToolMetaInput, ToolMetaSource, ToolResult,
};
use thiserror::Error;

/// `poe2-core` 内部可预期失败：统一映射为 `ToolResult::error`，绝不裸抛堆栈给适配层。
#[derive(Debug, Clone, PartialEq, Eq, Error)]
#[error("{message}")]
pub struct CoreError {
    pub code: ErrorCode,
    pub message: String,
}

pub type CoreResult<T> = Result<T, CoreError>;

impl CoreError {
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    pub fn invalid_input(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::InvalidInput, message)
    }

    pub fn build_not_found(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::BuildNotFound, message)
    }

    pub fn plan_not_found(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::PlanNotFound, message)
    }

    pub fn clipboard_parse(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::ClipboardNotPoe2Item, message)
    }

    pub fn clipboard_read(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::ClipboardReadFailed, message)
    }

    pub fn pob_parse(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::PobParseFailed, message)
    }

    pub fn store_io(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::StoreIoError, message)
    }

    pub fn ninja_har_invalid(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::NinjaHarInvalid, message)
    }

    pub fn unsupported_operation(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::UnsupportedOperation, message)
    }

    pub fn unsupported(message: impl Into<String>) -> Self {
        Self::unsupported_operation(message)
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::InternalError, message)
    }

    pub fn into_tool_error(self) -> ToolError {
        build_tool_error(self.code, self.message)
    }
}

pub fn build_tool_error(code: ErrorCode, message: impl Into<String>) -> ToolError {
    ToolError::from_catalog(code, message)
}

/// 将可预期的 `CoreError` 映射为标准 `ToolResult<T>` 错误信封。
pub fn failure_result<T>(
    error: CoreError,
    source: ToolMetaSource,
    duration_ms: f64,
) -> ToolResult<T> {
    err_result(
        error.into_tool_error(),
        ToolMetaInput::new(source, duration_ms),
    )
}
