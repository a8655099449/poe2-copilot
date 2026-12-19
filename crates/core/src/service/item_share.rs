use std::io::{Read, Write};
use std::path::Path;
use std::sync::OnceLock;

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use flate2::Compression;
use poe2_contracts::{
    ok_result, ItemShareInput, ItemShareKind, ItemShareOutput, ItemShareSnapshot, ToolMetaInput,
    ToolMetaSource, ToolResult, TradeItemAffixes, TradeItemLinkInput, TradeItemLinkKind,
    DEFAULT_CN_TRADE_LEAGUE, DEFAULT_TRADE_AFFIX_MIN_PERCENT, ITEM_SHARE_MAX_CODE_LENGTH,
    ITEM_SHARE_PREFIX,
};
use regex::Regex;

use crate::errors::{failure_result, CoreError};

use super::trade_item_link::build_trade_item_link_with;

const MAX_ITEM_BYTES: usize = 32_000;

fn pii_line_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?im)^[\t ]*(?:unique id|item id|note):[^\r\n]*(?:\r?\n|$)")
            .expect("valid item share strip regex")
    })
}

fn is_base64url_payload(payload: &str) -> bool {
    !payload.is_empty()
        && payload
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn portable_item(snapshot: &ItemShareSnapshot) -> ItemShareSnapshot {
    let mut gear = snapshot.gear.clone();
    gear.icon = None;
    if snapshot.kind == ItemShareKind::Jewel {
        gear.slot = "插槽 0".to_owned();
        gear.slot_index = None;
    }
    if let Some(ref raw) = gear.raw_text {
        gear.raw_text = Some(pii_line_re().replace_all(raw, "").into_owned());
    }
    if let Some(ref runes) = gear.socketed_runes {
        gear.socketed_runes = Some(
            runes
                .iter()
                .map(|r| {
                    let mut copy = r.clone();
                    copy.icon = None;
                    copy
                })
                .collect(),
        );
    }
    ItemShareSnapshot {
        kind: snapshot.kind,
        gear,
    }
}

fn decode_item(code: &str) -> Result<ItemShareSnapshot, CoreError> {
    if code.len() > ITEM_SHARE_MAX_CODE_LENGTH || !code.starts_with(ITEM_SHARE_PREFIX) {
        return Err(CoreError::invalid_input("物品代码格式错误或版本不支持。"));
    }
    let payload = &code[ITEM_SHARE_PREFIX.len()..];
    if !is_base64url_payload(payload) {
        return Err(CoreError::invalid_input("物品代码格式错误或版本不支持。"));
    }

    let compressed = URL_SAFE_NO_PAD
        .decode(payload)
        .map_err(|_| CoreError::invalid_input("物品代码已损坏或超出大小限制。"))?;
    let mut decoder = GzDecoder::new(&compressed[..]).take((MAX_ITEM_BYTES + 1) as u64);
    let mut decompressed = Vec::new();
    decoder
        .read_to_end(&mut decompressed)
        .map_err(|_| CoreError::invalid_input("物品代码已损坏或超出大小限制。"))?;
    if decompressed.len() > MAX_ITEM_BYTES {
        return Err(CoreError::invalid_input("物品代码已损坏或超出大小限制。"));
    }

    let parsed: ItemShareSnapshot = serde_json::from_slice(&decompressed)
        .map_err(|_| CoreError::invalid_input("物品代码已损坏或超出大小限制。"))?;
    if parsed.gear.slot.trim().is_empty() || parsed.gear.name.trim().is_empty() {
        return Err(CoreError::invalid_input("物品代码已损坏或超出大小限制。"));
    }
    Ok(portable_item(&parsed))
}

pub fn share_item(input: &ItemShareInput, now: &dyn Fn() -> u64) -> ToolResult<ItemShareOutput> {
    share_item_with(input, now, None)
}

pub fn share_item_with(
    input: &ItemShareInput,
    now: &dyn Fn() -> u64,
    assets_dir: Option<&Path>,
) -> ToolResult<ItemShareOutput> {
    let started_at = now();
    let elapsed = || now().saturating_sub(started_at) as f64;

    let run = || -> Result<(ItemShareOutput, Option<Vec<String>>), CoreError> {
        if input.item.is_none() == input.code.is_none() {
            return Err(CoreError::invalid_input("请提供一件物品或一个物品代码。"));
        }

        if let Some(ref item) = input.item {
            if item.gear.slot.trim().is_empty() || item.gear.name.trim().is_empty() {
                return Err(CoreError::invalid_input("物品缺少有效的槽位或名称。"));
            }
            let sanitized = portable_item(item);
            let json_bytes = serde_json::to_vec(&sanitized)
                .map_err(|err| CoreError::internal(format!("序列化物品分享数据失败：{err}")))?;
            if json_bytes.len() > MAX_ITEM_BYTES {
                return Err(CoreError::invalid_input("物品数据超出分享大小限制。"));
            }
            let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
            encoder
                .write_all(&json_bytes)
                .map_err(|err| CoreError::internal(format!("压缩物品分享码失败：{err}")))?;
            let gz = encoder
                .finish()
                .map_err(|err| CoreError::internal(format!("完成压缩物品分享码失败：{err}")))?;
            let code = format!("{ITEM_SHARE_PREFIX}{}", URL_SAFE_NO_PAD.encode(gz));
            return Ok((ItemShareOutput::Encoded { code }, None));
        }

        let trimmed_code = input.code.as_deref().unwrap_or("").trim();
        let item = decode_item(trimmed_code)?;

        let trade_kind = match item.kind {
            ItemShareKind::Equipment => TradeItemLinkKind::Equipment,
            ItemShareKind::Jewel => TradeItemLinkKind::Jewel,
        };
        let trade_input = TradeItemLinkInput {
            league: input
                .league
                .clone()
                .unwrap_or_else(|| DEFAULT_CN_TRADE_LEAGUE.to_owned()),
            kind: trade_kind,
            name: Some(item.gear.name.clone()),
            base_type: item.gear.base_type.clone(),
            rarity: item.gear.rarity,
            affixes: Some(TradeItemAffixes {
                implicit_mods: item.gear.implicit_mods.clone(),
                explicit_mods: item.gear.explicit_mods.clone(),
                enchant_mods: item.gear.enchant_mods.clone(),
                rune_mods: item.gear.rune_mods.clone(),
                mods: item.gear.mods.clone(),
            }),
            affix_min_percent: input
                .affix_min_percent
                .unwrap_or(DEFAULT_TRADE_AFFIX_MIN_PERCENT),
        };
        let trade_res = build_trade_item_link_with(&trade_input, now, assets_dir);
        let (market, hints) = match trade_res.data {
            Some(m) => (Some(Box::new(m)), trade_res.hints),
            None => (
                None,
                Some(vec![
                    "已解析物品属性，当前物品缺少可用于国服集市的搜索条件。".to_owned(),
                ]),
            ),
        };

        Ok((
            ItemShareOutput::Decoded {
                item: Box::new(item),
                market,
            },
            hints,
        ))
    };

    match run() {
        Ok((output, hints)) => ok_result(
            output,
            ToolMetaInput::new(ToolMetaSource::StaticParser, elapsed()),
            hints,
        ),
        Err(err) => failure_result(err, ToolMetaSource::StaticParser, elapsed()),
    }
}
