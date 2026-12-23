use serde::{Deserialize, Serialize};

use crate::models::GearSlot;
use crate::sim::{SimCalcStatsOutput, SimPreset};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlanItemStatus {
    #[default]
    Pending,
    PreBought,
    Bought,
}

impl PlanItemStatus {
    pub const fn is_acquired(self) -> bool {
        matches!(self, PlanItemStatus::PreBought | PlanItemStatus::Bought)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanBackupOption {
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub price_label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seller: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trade_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanSlotChange {
    pub slot: String,
    pub new_item: GearSlot,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub replaced_item: Option<GearSlot>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub price_label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seller: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trade_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tier_note: Option<String>,
    #[serde(default)]
    pub status: PlanItemStatus,
    #[serde(default)]
    pub backups: Vec<PlanBackupOption>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpgradePlan {
    pub plan_id: String,
    pub build_id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub budget_label: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub slot_changes: Vec<PlanSlotChange>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tree_nodes_override: Option<Vec<u64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anoint_recommendation: Option<String>,
    #[serde(default)]
    pub notes: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub before_stats: Option<SimCalcStatsOutput>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after_stats: Option<SimCalcStatsOutput>,
}

impl UpgradePlan {
    pub fn to_summary(&self) -> PlanSummary {
        let bought_count = self
            .slot_changes
            .iter()
            .filter(|c| c.status == PlanItemStatus::Bought)
            .count();
        PlanSummary {
            plan_id: self.plan_id.clone(),
            build_id: self.build_id.clone(),
            title: self.title.clone(),
            summary: self.summary.clone(),
            budget_label: self.budget_label.clone(),
            created_at: self.created_at.clone(),
            updated_at: self.updated_at.clone(),
            slot_count: self.slot_changes.len(),
            bought_count,
            dps_before: self.before_stats.as_ref().and_then(|s| s.full_dps),
            dps_after: self.after_stats.as_ref().and_then(|s| s.full_dps),
            ehp_before: self.before_stats.as_ref().and_then(|s| s.ehp),
            ehp_after: self.after_stats.as_ref().and_then(|s| s.ehp),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanSummary {
    pub plan_id: String,
    pub build_id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub budget_label: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub slot_count: usize,
    pub bought_count: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dps_before: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dps_after: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ehp_before: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ehp_after: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanSlotChangeInput {
    pub slot: String,
    pub new_item: GearSlot,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub replaced_item: Option<GearSlot>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub price_label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seller: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trade_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tier_note: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<PlanItemStatus>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub backups: Option<Vec<PlanBackupOption>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanCreateInput {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan_id: Option<String>,
    pub build_id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub budget_label: Option<String>,
    pub slot_changes: Vec<PlanSlotChangeInput>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tree_nodes_override: Option<Vec<u64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anoint_recommendation: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notes: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preset: Option<SimPreset>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanCreateOutput {
    pub plan: UpgradePlan,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanListInput {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub build_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanListOutput {
    pub plans: Vec<PlanSummary>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanGetInput {
    pub plan_id: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanGetOutput {
    pub plan: UpgradePlan,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanUpdateItemStateInput {
    pub plan_id: String,
    pub slot: String,
    pub status: PlanItemStatus,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanUpdateItemStateOutput {
    pub plan: UpgradePlan,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanApplyToBuildInput {
    pub plan_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub only_bought: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanApplyToBuildOutput {
    pub plan_id: String,
    pub build_id: String,
    pub applied_slots: Vec<String>,
    pub moved_to_backpack: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanDeleteInput {
    pub plan_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanDeleteOutput {
    pub plan_id: String,
    pub deleted: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanExportHtmlInput {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub build_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub embed_tree: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanExportHtmlOutput {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan_id: Option<String>,
    pub build_id: String,
    pub title: String,
    pub file_path: String,
    pub file_name: String,
    pub bytes: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preview_url: Option<String>,
}
