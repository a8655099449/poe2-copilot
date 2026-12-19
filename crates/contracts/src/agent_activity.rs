use serde::{Deserialize, Serialize};

pub const AGENT_ACTIVITY_PATH: &str = "/api/v1/agent/activity";
pub const AGENT_ACTIVITY_LIMIT: usize = 50;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AgentActivityKind {
    Plan,
    Progress,
    Tool,
    Result,
    Error,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentActivityReportInput {
    pub task_id: String,
    pub task: String,
    pub kind: AgentActivityKind,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub event_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentActivityHttpInput {
    pub task_id: String,
    pub task: String,
    pub kind: AgentActivityKind,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub event_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client_name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentActivityReceipt {
    pub id: String,
    pub at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentActivityEntry {
    pub id: String,
    pub at: String,
    pub task_id: String,
    pub task: String,
    pub kind: AgentActivityKind,
    pub message: String,
    pub client_name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentActivitySnapshot {
    pub entries: Vec<AgentActivityEntry>,
    pub truncated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentActivityUpdate {
    pub entry: AgentActivityEntry,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub evicted_id: Option<String>,
}
