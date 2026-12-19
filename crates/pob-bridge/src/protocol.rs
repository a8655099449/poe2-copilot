use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::errors::PobEngineError;
use crate::types::{CalcStatsResult, DiffItemResult, StatWeightsResult};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PingResult {
    pub version: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WarmupResult {
    pub ready: bool,
    pub version: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RpcErrorPayload {
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub enum RpcId {
    Number(u64),
    Text(String),
}

impl RpcId {
    pub fn as_u64(&self) -> Option<u64> {
        match self {
            RpcId::Number(value) => Some(*value),
            RpcId::Text(text) => text.parse::<u64>().ok(),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct RpcEnvelope {
    pub id: RpcId,
    pub ok: bool,
    #[serde(default)]
    pub result: Option<Value>,
    #[serde(default)]
    pub error: Option<RpcErrorPayload>,
}

#[derive(Debug, Serialize)]
pub struct RpcRequest<'a, T: Serialize> {
    pub id: u64,
    pub method: &'a str,
    pub params: T,
}

pub fn parse_panel(raw: Value) -> Result<CalcStatsResult, PobEngineError> {
    serde_json::from_value(raw).map_err(|err| PobEngineError::engine_protocol(err.to_string()))
}

pub fn parse_diff_item(raw: Value) -> Result<DiffItemResult, PobEngineError> {
    serde_json::from_value(raw).map_err(|err| PobEngineError::engine_protocol(err.to_string()))
}

pub fn parse_stat_weights(raw: Value) -> Result<StatWeightsResult, PobEngineError> {
    serde_json::from_value(raw).map_err(|err| PobEngineError::engine_protocol(err.to_string()))
}
