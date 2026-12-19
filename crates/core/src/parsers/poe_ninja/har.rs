use std::collections::{BTreeMap, HashSet};
use std::path::Path;
use std::sync::OnceLock;

use base64::engine::general_purpose::{STANDARD, STANDARD_NO_PAD};
use base64::Engine as _;
use regex::Regex;
use reqwest::Url;
use serde::Deserialize;

use crate::errors::{CoreError, CoreResult};
use crate::parsers::pob2::{decode_pob_code, parse_pob_xml};

use super::leaderboard::{
    identity, parse_board, parse_dictionary, Board, NinjaDictionary,
};

const MAX_BYTES: usize = 64 * 1024 * 1024;
const MAX_POB_EXPORT_LEN: usize = 2 * 1024 * 1024;
const MAX_HAR_ENTRIES: usize = 100_000;

#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct NinjaRecordSkillDps {
    pub name: String,
    pub dps: f64,
}

#[derive(Debug, Clone, PartialEq, Default, Deserialize)]
pub struct NinjaRecordSkill {
    #[serde(default)]
    pub dps: Option<Vec<NinjaRecordSkillDps>>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct NinjaCharacterRecord {
    pub path_of_building_export: String,
    pub name: Option<String>,
    pub account: Option<String>,
    pub league: Option<String>,
    pub skills: Vec<NinjaRecordSkill>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct NinjaDetail {
    pub character_id: String,
    pub version: String,
    pub identity: Option<String>,
    pub record: NinjaCharacterRecord,
    pub main_skill: Option<String>,
    pub class_name: Option<String>,
    pub level: Option<i32>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NinjaSearch {
    pub search_id: String,
    pub version: String,
    pub overview: Option<String>,
    pub class_name: Option<String>,
    pub board: Board,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Archive {
    pub searches: Vec<NinjaSearch>,
    pub characters: Vec<NinjaDetail>,
    pub skipped: u64,
    pub tables: BTreeMap<String, NinjaDictionary>,
}

pub async fn read_ninja_file(file_path: &Path) -> CoreResult<String> {
    let meta = tokio::fs::metadata(file_path).await.map_err(|_| {
        CoreError::store_io("无法读取本地忍者网文件，请检查路径和访问权限")
    })?;
    if !meta.is_file() || meta.len() > MAX_BYTES as u64 {
        return Err(CoreError::invalid_input(
            "请选择不超过 64 MiB 的本地 HAR 或角色 JSON 文件",
        ));
    }
    tokio::fs::read_to_string(file_path).await.map_err(|_| {
        CoreError::store_io("无法读取本地忍者网文件，请检查路径和访问权限")
    })
}

fn parse_json(raw: &str) -> CoreResult<serde_json::Value> {
    if raw.len() > MAX_BYTES {
        return Err(CoreError::invalid_input(
            "本机 HAR 或角色 JSON 上限为 64 MiB",
        ));
    }
    serde_json::from_str(raw.trim())
        .map_err(|_| CoreError::ninja_har_invalid("文件不是有效的 JSON"))
}

fn parse_character_record(val: &serde_json::Value) -> Option<NinjaCharacterRecord> {
    let obj = val.as_object()?;
    let export = obj.get("pathOfBuildingExport")?.as_str()?.trim();
    if export.is_empty() || export.len() > MAX_POB_EXPORT_LEN {
        return None;
    }
    let optional_str = |key: &str| -> Option<Option<String>> {
        match obj.get(key) {
            None | Some(serde_json::Value::Null) => Some(None),
            Some(serde_json::Value::String(s)) => Some(Some(s.clone())),
            _ => None,
        }
    };
    let name = optional_str("name")?;
    let account = optional_str("account")?;
    let league = optional_str("league")?;
    let skills: Vec<NinjaRecordSkill> = obj
        .get("skills")
        .and_then(|s| serde_json::from_value::<Vec<NinjaRecordSkill>>(s.clone()).ok())
        .unwrap_or_default();

    Some(NinjaCharacterRecord {
        path_of_building_export: export.to_owned(),
        name,
        account,
        league,
        skills,
    })
}

fn sanitized_query_field(url: &Url, key: &str) -> Option<String> {
    let value = url
        .query_pairs()
        .find(|(k, _)| k == key)
        .map(|(_, v)| v.into_owned())?;
    let char_count = value.chars().count();
    if !(1..=96).contains(&char_count) {
        return None;
    }
    let valid = value.chars().all(|c| {
        c.is_alphabetic() || c.is_numeric() || matches!(c, ' ' | '_' | '\'' | '-')
    });
    valid.then_some(value)
}

fn decode_har_content_bytes(text: &str, encoding: Option<&str>) -> Option<Vec<u8>> {
    if encoding == Some("base64") {
        let cleaned: String = text.chars().filter(|c| !c.is_ascii_whitespace()).collect();
        STANDARD
            .decode(cleaned.as_bytes())
            .or_else(|_| STANDARD_NO_PAD.decode(cleaned.trim_end_matches('=').as_bytes()))
            .ok()
    } else {
        Some(text.as_bytes().to_vec())
    }
}

pub fn scan_archive(raw: &str) -> CoreResult<Archive> {
    let root = parse_json(raw)?;
    scan_entries(&root, false)
}

fn scan_entries(root: &serde_json::Value, details_only: bool) -> CoreResult<Archive> {
    static SEARCH_RE: OnceLock<Regex> = OnceLock::new();
    static CHAR_RE: OnceLock<Regex> = OnceLock::new();
    static DICT_RE: OnceLock<Regex> = OnceLock::new();

    let search_re = SEARCH_RE.get_or_init(|| {
        Regex::new(r"(?i)^/api/protected/poe2/builds/([a-f0-9]{32,128})/search/?$")
            .expect("search path re")
    });
    let char_re = CHAR_RE.get_or_init(|| {
        Regex::new(r"(?i)^/api/protected/characters/poe2/builds/([a-f0-9]{32,128})/character/?$")
            .expect("char path re")
    });
    let dict_re = DICT_RE.get_or_init(|| {
        Regex::new(r"(?i)^/(?:api/protected/poe2|poe2/api)/builds/dictionary/([a-f0-9]{40})/?$")
            .expect("dict path re")
    });

    let Some(entries) = root
        .as_object()
        .and_then(|o| o.get("log"))
        .and_then(|l| l.as_object())
        .and_then(|l| l.get("entries"))
        .and_then(|e| e.as_array())
    else {
        return Err(CoreError::ninja_har_invalid("缺少 HAR log.entries"));
    };
    if entries.len() > MAX_HAR_ENTRIES {
        return Err(CoreError::ninja_har_invalid("缺少 HAR log.entries"));
    }

    let mut result = Archive {
        searches: Vec::new(),
        characters: Vec::new(),
        skipped: 0,
        tables: BTreeMap::new(),
    };
    let mut seen: HashSet<String> = HashSet::new();

    for entry in entries {
        let Some(entry_obj) = entry.as_object() else {
            continue;
        };
        let Some(req_obj) = entry_obj.get("request").and_then(|v| v.as_object()) else {
            continue;
        };
        let Some(url_str) = req_obj.get("url").and_then(|v| v.as_str()) else {
            continue;
        };
        let method = match req_obj.get("method") {
            None | Some(serde_json::Value::Null) => None,
            Some(serde_json::Value::String(m)) => Some(m.as_str()),
            _ => continue,
        };
        let Some(res_obj) = entry_obj.get("response").and_then(|v| v.as_object()) else {
            continue;
        };
        let status = match res_obj.get("status") {
            None | Some(serde_json::Value::Null) => None,
            Some(v) => match v.as_i64() {
                Some(code) => Some(code),
                None => continue,
            },
        };
        let Some(content_obj) = res_obj.get("content").and_then(|v| v.as_object()) else {
            continue;
        };
        let text = match content_obj.get("text") {
            None | Some(serde_json::Value::Null) => None,
            Some(serde_json::Value::String(s)) => Some(s.as_str()),
            _ => continue,
        };
        let encoding = match content_obj.get("encoding") {
            None | Some(serde_json::Value::Null) => None,
            Some(serde_json::Value::String(s)) => Some(s.as_str()),
            _ => continue,
        };

        let Ok(url) = Url::parse(url_str) else {
            continue;
        };
        let is_poe_ninja_https = url.scheme() == "https"
            && url.port().is_none()
            && matches!(url.host_str(), Some("poe.ninja" | "www.poe.ninja"));
        if !is_poe_ninja_https || method.is_some_and(|m| m != "GET") {
            continue;
        }

        let pathname = url.path();
        let char_ver = char_re
            .captures(pathname)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str().to_owned());
        let board_ver = search_re
            .captures(pathname)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str().to_owned());
        let dict_hash = dict_re
            .captures(pathname)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str().to_owned());

        if char_ver.is_none() && (details_only || (board_ver.is_none() && dict_hash.is_none())) {
            continue;
        }

        let Some(body_text) = text.filter(|s| !s.is_empty()) else {
            result.skipped += 1;
            continue;
        };
        if status.is_some_and(|code| code != 200) {
            result.skipped += 1;
            continue;
        }

        let Some(bytes) = decode_har_content_bytes(body_text, encoding) else {
            result.skipped += 1;
            continue;
        };

        if let Some(hash) = dict_hash {
            match parse_dictionary(&bytes) {
                Ok(dict) => {
                    result.tables.insert(hash, dict);
                }
                Err(_) => result.skipped += 1,
            }
        } else if let Some(board_v) = board_ver {
            match parse_board(&bytes) {
                Ok(board) => {
                    let search_id = format!("search_{}", result.searches.len() + 1);
                    result.searches.push(NinjaSearch {
                        search_id,
                        version: board_v,
                        overview: sanitized_query_field(&url, "overview"),
                        class_name: sanitized_query_field(&url, "class"),
                        board,
                    });
                }
                Err(_) => result.skipped += 1,
            }
        } else if let Some(version) = char_ver {
            let Ok(utf8_str) = std::str::from_utf8(&bytes) else {
                result.skipped += 1;
                continue;
            };
            let Ok(json_val) = parse_json(utf8_str) else {
                result.skipped += 1;
                continue;
            };
            let Some(record) = parse_character_record(&json_val) else {
                result.skipped += 1;
                continue;
            };
            let key = match (
                record.account.as_deref().filter(|s| !s.is_empty()),
                record.name.as_deref().filter(|s| !s.is_empty()),
            ) {
                (Some(acc), Some(nm)) => Some(identity(acc, nm)),
                _ => None,
            };
            let signature = serde_json::to_string(&(
                &version,
                &key,
                &record.path_of_building_export,
            ))
            .unwrap_or_default();
            if seen.contains(&signature) {
                continue;
            }
            let Ok(xml) = decode_pob_code(&record.path_of_building_export) else {
                result.skipped += 1;
                continue;
            };
            let Ok(build) = parse_pob_xml(&xml) else {
                result.skipped += 1;
                continue;
            };
            seen.insert(signature);
            let character_id = format!("character_{}", result.characters.len() + 1);
            result.characters.push(NinjaDetail {
                character_id,
                version,
                identity: key,
                record,
                class_name: build.ascendancy.or(build.class_name),
                level: build.level,
                main_skill: build.main_skill,
            });
        }
    }

    Ok(result)
}

pub fn select_character(
    raw: &str,
    character_id: Option<&str>,
) -> CoreResult<NinjaCharacterRecord> {
    let root = parse_json(raw)?;
    if character_id.is_none() {
        if let Some(direct) = parse_character_record(&root) {
            return Ok(direct);
        }
        // 旧版导出的单条无请求头快照，仅兼容显式导入，不参与榜单匹配。
        if let Some(entries) = root
            .as_object()
            .and_then(|o| o.get("log"))
            .and_then(|l| l.as_object())
            .and_then(|l| l.get("entries"))
            .and_then(|e| e.as_array())
        {
            if entries.len() == 1 {
                let first = &entries[0];
                let has_no_request = first
                    .as_object()
                    .is_some_and(|o| o.get("request").is_none_or(serde_json::Value::is_null));
                if has_no_request {
                    if let Some(inner_text) = first
                        .as_object()
                        .and_then(|o| o.get("response"))
                        .and_then(|r| r.get("content"))
                        .and_then(|c| c.get("text"))
                        .and_then(|t| t.as_str())
                    {
                        if let Ok(inner_json) = parse_json(inner_text) {
                            if let Some(hit) = parse_character_record(&inner_json) {
                                return Ok(hit);
                            }
                        }
                    }
                }
            }
        }
    }

    let archive = scan_entries(&root, true)?;
    if archive.characters.is_empty() {
        return Err(CoreError::ninja_har_invalid(
            "未找到含有效 pathOfBuildingExport 的角色响应",
        ));
    }
    if character_id.is_none() && archive.characters.len() > 1 {
        return Err(CoreError::invalid_input(
            "HAR 包含多个角色，请先调用 ninja_import_har，再指定 characterId",
        ));
    }
    let target_id = character_id.unwrap_or("character_1");
    let selected = archive
        .characters
        .into_iter()
        .find(|c| c.character_id == target_id)
        .ok_or_else(|| {
            CoreError::invalid_input("找不到指定的 characterId，请重新检查同一份 HAR")
        })?;
    Ok(selected.record)
}
