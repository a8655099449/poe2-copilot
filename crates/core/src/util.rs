use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

use regex::Regex;

/// 去除 PoE 剪贴板中常见的全角/多余空白，便于匹配。
pub fn compact(line: &str) -> String {
    line.chars().filter(|ch| !ch.is_whitespace()).collect()
}

/// 从 `"等级 65, 敏捷 86"` 这类片段中抽取标签后的第一个整数。
pub fn first_int_after(text: &str, labels: &[&str]) -> Option<i32> {
    for label in labels {
        let mut cursor = text;
        while let Some(idx) = cursor.find(label) {
            let after = &cursor[idx + label.len()..];
            let trimmed = after.trim_start();
            let after_colon = trimmed
                .strip_prefix(':')
                .or_else(|| trimmed.strip_prefix('：'))
                .map_or(trimmed, str::trim_start);
            let digits_end = after_colon
                .find(|ch: char| !ch.is_ascii_digit())
                .unwrap_or(after_colon.len());
            if digits_end > 0 {
                if let Ok(val) = after_colon[..digits_end].parse::<i32>() {
                    return Some(val);
                }
            }
            cursor = after;
        }
    }
    None
}

/// 抽取行内第一个（可带负号）的整数。
pub fn extract_signed_int(text: &str) -> Option<i32> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r"(-?\d+)").expect("valid signed int regex"));
    re.captures(text)?.get(1)?.as_str().parse::<i32>().ok()
}

/// 抽取行内第一个无符号整数。
pub fn extract_unsigned_int(text: &str) -> Option<i32> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r"(\d+)").expect("valid unsigned int regex"));
    re.captures(text)?.get(1)?.as_str().parse::<i32>().ok()
}

/// 统一换行符并 trim 每行首尾空白。
pub fn split_lines(text: &str) -> Vec<String> {
    text.replace("\r\n", "\n")
        .replace('\r', "\n")
        .split('\n')
        .map(|line| line.trim().to_owned())
        .collect()
}

/// 是否具备“词缀样貌”：含数字或典型词缀中文动词。
pub fn looks_like_mod_line(line: &str) -> bool {
    if line.is_empty() {
        return false;
    }
    if line.bytes().any(|b| b.is_ascii_digit()) {
        return true;
    }
    const VERBS: &[&str] = &[
        "增加", "减少", "提高", "降低", "获得", "附加", "免疫", "无法", "转为", "转化为", "每秒",
        "更多", "更少",
    ];
    VERBS.iter().any(|verb| line.contains(verb))
}

/// 当前纪元毫秒数。
pub fn epoch_millis_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// 零外部依赖的 UTC ISO-8601 时间戳格式化（`YYYY-MM-DDTHH:MM:SS.mmmZ`），避免引入重型时间库。
pub fn iso_timestamp_from_epoch_ms(epoch_ms: u64) -> String {
    let millis = epoch_ms % 1000;
    let total_secs = (epoch_ms / 1000) as i64;
    let days = total_secs.div_euclid(86_400);
    let secs_of_day = total_secs.rem_euclid(86_400);
    let hour = secs_of_day / 3600;
    let minute = (secs_of_day % 3600) / 60;
    let second = secs_of_day % 60;

    // Howard Hinnant civil_from_days algorithm
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64; // [0, 146096]
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365; // [0, 399]
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100); // [0, 365]
    let mp = (5 * doy + 2) / 153; // [0, 11]
    let d = doy - (153 * mp + 2) / 5 + 1; // [1, 31]
    let m = if mp < 10 { mp + 3 } else { mp - 9 }; // [1, 12]
    let year = if m <= 2 { y + 1 } else { y };

    format!("{year:04}-{m:02}-{d:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z")
}
