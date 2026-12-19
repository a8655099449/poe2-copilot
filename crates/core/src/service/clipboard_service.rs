use std::sync::Arc;

use poe2_contracts::{
    ok_result, ClipboardParseTextInput, ClipboardParseTextOutput, ClipboardReadLatestInput,
    ClipboardReadLatestOutput, ItemKind, ModKind, ParsedItem, ParsedMod, Realm, ToolMetaInput,
    ToolMetaSource, ToolResult,
};

use crate::clipboard::ClipboardProvider;
use crate::errors::{failure_result, CoreError};
use crate::parsers::cn_clipboard::parse_cn_clipboard_text;
use crate::parsers::pob2::parse_pob_item_text;
use crate::util::epoch_millis_now;

pub type ClockFn = Arc<dyn Fn() -> u64 + Send + Sync>;

fn format_score(score: f64) -> String {
    if (score - score.round()).abs() < 1e-9 {
        format!("{}", score.round() as i64)
    } else {
        format!("{score}")
    }
}

fn is_pob_item_header(raw: &str) -> bool {
    raw.trim_start()
        .get(..7)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("rarity:"))
}

fn parsed_item_from_pob_gear(gear: &poe2_contracts::GearSlot, raw_text: &str) -> ParsedItem {
    let quality = gear
        .properties
        .as_ref()
        .and_then(|props| props.iter().find(|p| p.name == "品质"))
        .and_then(|p| p.values.first())
        .and_then(|v| {
            let digits: String = v
                .chars()
                .skip_while(|c| !c.is_ascii_digit())
                .take_while(|c| c.is_ascii_digit())
                .collect();
            (!digits.is_empty()).then(|| digits.parse::<i32>().ok())?
        })
        .filter(|&q| q > 0);

    let implicit_mods = gear
        .implicit_mods
        .as_deref()
        .unwrap_or(&[])
        .iter()
        .map(|text| ParsedMod {
            text: text.clone(),
            kind: ModKind::Implicit,
            value: None,
        })
        .collect();

    let explicit_source = gear
        .explicit_mods
        .as_deref()
        .or(gear.mods.as_deref())
        .unwrap_or(&[]);
    let explicit_mods = explicit_source
        .iter()
        .map(|text| ParsedMod {
            text: text.clone(),
            kind: ModKind::Explicit,
            value: None,
        })
        .collect();

    ParsedItem {
        realm: Realm::Cn,
        kind: ItemKind::Equipment,
        item_class: None,
        name: gear.name.clone(),
        base_type: gear.base_type.clone(),
        rarity: gear.rarity,
        item_level: gear.item_level,
        quality,
        requirements: None,
        sockets: Vec::new(),
        runes: Vec::new(),
        soul_cores: Vec::new(),
        corrupted: gear.corrupted,
        implicit_mods,
        explicit_mods,
        flavour_text: None,
        waystone: None,
        gem: None,
        raw_text: Some(raw_text.to_owned()),
    }
}

pub struct ClipboardService {
    clipboard: Arc<dyn ClipboardProvider>,
    now: ClockFn,
}

impl ClipboardService {
    pub fn new(clipboard: Arc<dyn ClipboardProvider>, now: ClockFn) -> Self {
        Self { clipboard, now }
    }

    pub fn with_default_clock(clipboard: Arc<dyn ClipboardProvider>) -> Self {
        Self::new(clipboard, Arc::new(epoch_millis_now))
    }

    fn elapsed_ms(&self, started_at: u64) -> f64 {
        (self.now)().saturating_sub(started_at) as f64
    }

    pub async fn clipboard_parse_text(
        &self,
        input: &ClipboardParseTextInput,
    ) -> ToolResult<ClipboardParseTextOutput> {
        let started_at = (self.now)();
        let raw_length = input.raw_text.chars().count() as u64;

        let parsed = if is_pob_item_header(&input.raw_text) {
            let gear = parse_pob_item_text(&input.raw_text, "Item");
            let item = parsed_item_from_pob_gear(&gear, &input.raw_text);
            Ok((item, Some(gear)))
        } else {
            parse_cn_clipboard_text(&input.raw_text).map(|item| (item, None))
        };

        match parsed {
            Ok((item, gear)) => {
                let hints = item.waystone.as_ref().map(|ws| {
                    vec![format!(
                        "换界石恐怖指数 dangerScore={}，共 {} 条高危词缀标签。",
                        format_score(ws.danger_score),
                        ws.danger_tags.len()
                    )]
                });
                ok_result(
                    ClipboardParseTextOutput {
                        item,
                        gear,
                        raw_length,
                    },
                    ToolMetaInput::new(ToolMetaSource::StaticParser, self.elapsed_ms(started_at)),
                    hints,
                )
            }
            Err(err) => failure_result(
                err,
                ToolMetaSource::StaticParser,
                self.elapsed_ms(started_at),
            ),
        }
    }

    pub async fn clipboard_read_latest(
        &self,
        input: &ClipboardReadLatestInput,
    ) -> ToolResult<ClipboardReadLatestOutput> {
        let started_at = (self.now)();
        let raw = match self.clipboard.read_text().await {
            Ok(Some(text)) if !text.trim().is_empty() => text,
            Ok(_) => {
                return failure_result(
                    CoreError::clipboard_read("剪贴板为空或仅含空白字符"),
                    ToolMetaSource::StaticParser,
                    self.elapsed_ms(started_at),
                );
            }
            Err(err) => {
                return failure_result(
                    err,
                    ToolMetaSource::StaticParser,
                    self.elapsed_ms(started_at),
                );
            }
        };

        let raw_chars = raw.chars().count();
        let raw_length = raw_chars as u64;

        if !input.auto_parse {
            let truncated = raw_chars > input.max_raw_chars;
            let sliced: String = if truncated {
                raw.chars().take(input.max_raw_chars).collect()
            } else {
                raw
            };
            let mut meta =
                ToolMetaInput::new(ToolMetaSource::LocalStore, self.elapsed_ms(started_at));
            meta.truncated = Some(truncated);
            let hints = truncated.then(|| {
                vec![format!(
                    "剪贴板共 {raw_length} 字符，已裁剪至 {} 字符。",
                    input.max_raw_chars
                )]
            });
            return ok_result(
                ClipboardReadLatestOutput {
                    parsed: false,
                    raw_length,
                    item: None,
                    raw_text: Some(sliced),
                },
                meta,
                hints,
            );
        }

        match parse_cn_clipboard_text(&raw) {
            Ok(item) => ok_result(
                ClipboardReadLatestOutput {
                    parsed: true,
                    raw_length,
                    item: Some(item),
                    raw_text: None,
                },
                ToolMetaInput::new(ToolMetaSource::StaticParser, self.elapsed_ms(started_at)),
                None,
            ),
            Err(err) => failure_result(
                err,
                ToolMetaSource::StaticParser,
                self.elapsed_ms(started_at),
            ),
        }
    }
}
