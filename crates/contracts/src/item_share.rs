use serde::{Deserialize, Serialize};

use crate::models::GearSlot;
use crate::trade::TradeItemLinkOutput;

pub const ITEM_SHARE_PREFIX: &str = "POE2I1-";
pub const ITEM_SHARE_MAX_CODE_LENGTH: usize = 48_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ItemShareKind {
    Equipment,
    Jewel,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemShareSnapshot {
    pub kind: ItemShareKind,
    pub gear: GearSlot,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemShareInput {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item: Option<ItemShareSnapshot>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub league: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub affix_min_percent: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "lowercase")]
pub enum ItemShareOutput {
    #[serde(rename_all = "camelCase")]
    Encoded { code: String },
    #[serde(rename_all = "camelCase")]
    Decoded {
        item: Box<ItemShareSnapshot>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        market: Option<Box<TradeItemLinkOutput>>,
    },
}
