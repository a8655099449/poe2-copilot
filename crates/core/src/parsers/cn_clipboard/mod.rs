mod parse_clipboard;
mod waystone_danger;

pub use parse_clipboard::{looks_like_cn_clipboard_text, parse_cn_clipboard_text};
pub use waystone_danger::{compute_danger_score, match_danger_tags};
