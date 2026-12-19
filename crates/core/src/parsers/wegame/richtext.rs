use std::sync::OnceLock;

use regex::Regex;
use serde_json::Value;

use super::raw_fields::as_array;

/// 国服富文本 `[Keyword|中文]` → `中文`；无中文段的 `[Keyword]` 保留原文。
pub fn strip_rich_text(text: &str) -> String {
    static RICH_TEXT_RE: OnceLock<Regex> = OnceLock::new();
    static WS_RE: OnceLock<Regex> = OnceLock::new();

    let rich_re = RICH_TEXT_RE
        .get_or_init(|| Regex::new(r"\[[^\[\]|]*\|([^\[\]|]+)\]").expect("valid rich text regex"));
    let ws_re = WS_RE.get_or_init(|| Regex::new(r"\s+").expect("valid whitespace regex"));

    let mut current = text.to_owned();
    loop {
        let next = rich_re.replace_all(&current, "$1");
        if next == current {
            break;
        }
        current = next.into_owned();
    }
    let unescaped = current.replace("\\n", " ");
    ws_re.replace_all(&unescaped, " ").trim().to_owned()
}

/// 词缀条目既可能是纯字符串，也可能是 `{ description }` 对象。
pub fn clean_mod_text(value: &Value) -> Option<String> {
    if let Some(raw) = value.as_str() {
        let cleaned = strip_rich_text(raw);
        return (!cleaned.is_empty()).then_some(cleaned);
    }
    if let Some(obj) = value.as_object() {
        if let Some(desc) = obj.get("description") {
            if desc.is_string() {
                return clean_mod_text(desc);
            }
        }
    }
    None
}

pub fn clean_flavour_text(value: Option<&Value>) -> Option<String> {
    static LINE_SPLIT_RE: OnceLock<Regex> = OnceLock::new();
    let split_re =
        LINE_SPLIT_RE.get_or_init(|| Regex::new(r"\r\n?|\n|\\n").expect("valid line split regex"));

    let mut lines: Vec<String> = Vec::new();
    for entry in as_array(value) {
        if let Some(raw) = entry.as_str() {
            for part in split_re.split(raw) {
                let cleaned = strip_rich_text(part);
                if !cleaned.is_empty() {
                    lines.push(cleaned);
                }
            }
        } else if let Some(text) = clean_mod_text(entry) {
            lines.push(text);
        }
    }
    (!lines.is_empty()).then(|| lines.join("\n"))
}
