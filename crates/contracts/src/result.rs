use serde::{Deserialize, Serialize};

use crate::errors::{error_catalog, ErrorCode};

pub const SCHEMA_VERSION: &str = "1.0";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ToolMetaSource {
    PobEngine,
    StaticParser,
    TradeApi,
    LocalStore,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolMeta {
    pub schema_version: String,
    pub source: ToolMetaSource,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub engine_version: Option<String>,
    pub duration_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub truncated: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub total_count: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolError {
    pub code: ErrorCode,
    pub message: String,
    pub retryable: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub retry_after_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub suggested_next_action: Option<String>,
}

impl ToolError {
    pub fn from_catalog(code: ErrorCode, message: impl Into<String>) -> Self {
        let defaults = error_catalog(code);
        Self {
            code,
            message: message.into(),
            retryable: defaults.retryable,
            retry_after_ms: None,
            suggested_next_action: Some(defaults.suggested_next_action.to_owned()),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", bound(deserialize = "T: Deserialize<'de>"))]
pub struct ToolResult<T> {
    pub ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data: Option<T>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<ToolError>,
    pub meta: ToolMeta,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hints: Option<Vec<String>>,
}

#[derive(Debug, Clone)]
pub struct ToolMetaInput {
    pub source: ToolMetaSource,
    pub duration_ms: f64,
    pub engine_version: Option<String>,
    pub truncated: Option<bool>,
    pub total_count: Option<u64>,
}

impl ToolMetaInput {
    pub fn new(source: ToolMetaSource, duration_ms: f64) -> Self {
        Self {
            source,
            duration_ms,
            engine_version: None,
            truncated: None,
            total_count: None,
        }
    }
}

pub fn build_tool_meta(input: ToolMetaInput) -> ToolMeta {
    let clamped = if input.duration_ms.is_finite() && input.duration_ms > 0.0 {
        input.duration_ms.round() as u64
    } else {
        0
    };
    ToolMeta {
        schema_version: SCHEMA_VERSION.to_owned(),
        source: input.source,
        engine_version: input.engine_version,
        duration_ms: clamped,
        truncated: input.truncated,
        total_count: input.total_count,
    }
}

pub fn ok_result<T>(data: T, meta: ToolMetaInput, hints: Option<Vec<String>>) -> ToolResult<T> {
    let normalized_hints = hints.filter(|list| !list.is_empty());
    ToolResult {
        ok: true,
        data: Some(data),
        error: None,
        meta: build_tool_meta(meta),
        hints: normalized_hints,
    }
}

pub fn err_result<T>(error: ToolError, meta: ToolMetaInput) -> ToolResult<T> {
    ToolResult {
        ok: false,
        data: None,
        error: Some(error),
        meta: build_tool_meta(meta),
        hints: None,
    }
}
