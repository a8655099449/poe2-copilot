use poe2_contracts::{error_catalog, ErrorCode, ToolError};
use thiserror::Error;

#[derive(Debug, Clone, PartialEq, Eq, Error)]
#[error("{message}")]
pub struct PobEngineError {
    pub code: ErrorCode,
    pub message: String,
    pub retryable: bool,
}

impl PobEngineError {
    pub fn new(code: ErrorCode, message: impl Into<String>, retryable: bool) -> Self {
        Self {
            code,
            message: message.into(),
            retryable,
        }
    }

    pub fn engine_restarted(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::EngineRestarted, message, true)
    }

    pub fn engine_unavailable(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::EngineUnavailable, message, true)
    }

    pub fn engine_protocol(detail: impl Into<String>) -> Self {
        Self::new(
            ErrorCode::EngineUnavailable,
            format!("PoB2 引擎返回数据异常：{}", detail.into()),
            true,
        )
    }

    pub fn to_tool_error(&self) -> ToolError {
        let catalog = error_catalog(self.code);
        ToolError {
            code: self.code,
            message: self.message.clone(),
            retryable: self.retryable,
            retry_after_ms: None,
            suggested_next_action: Some(catalog.suggested_next_action.to_owned()),
        }
    }
}
