use std::cmp::Ordering;
use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::sync::Arc;

use poe2_contracts::{
    ok_result, NinjaAnalyzeMetaInput, NinjaAnalyzeMetaOutput, NinjaAnalyzeSection,
    NinjaCharacterEntry, NinjaCharacterLink, NinjaFrequencyEntry, NinjaFrequencyId, NinjaGroupData,
    NinjaGroupScope, NinjaImportHarInput, NinjaImportHarOutput, NinjaMetaRow, NinjaNameSource,
    NinjaRange, NinjaSearchSummary, ToolMetaInput, ToolMetaSource, ToolResult,
};

use crate::errors::{failure_result, CoreError, CoreResult};
use crate::util::epoch_millis_now;

use super::har::{read_ninja_file, scan_archive, Archive, NinjaDetail, NinjaSearch};

fn dict_kind_for_group(key: &str) -> &str {
    match key {
        "skills" | "allskills" | "spiritgems" | "rowSkills" | "dpsSkills" | "combinations" => {
            "gem"
        }
        "keypassives" | "rowPassives" => "keypassive",
        "items" => "item",
        "traits" => "skilltrait",
        other => other,
    }
}

fn damage_category_cn(key: &str) -> Option<&'static str> {
    match key {
        "physical" => Some("物理"),
        "lightning" => Some("闪电"),
        "cold" => Some("冰霜"),
        "fire" => Some("火焰"),
        "chaos" => Some("混沌"),
        "mixed" => Some("混合"),
        _ => None,
    }
}

fn section_key(section: NinjaAnalyzeSection) -> &'static str {
    match section {
        NinjaAnalyzeSection::Summary => "summary",
        NinjaAnalyzeSection::Rows => "rows",
        NinjaAnalyzeSection::Combinations => "combinations",
        NinjaAnalyzeSection::DpsSkills => "dpsSkills",
        NinjaAnalyzeSection::DamageTypes => "damageTypes",
        NinjaAnalyzeSection::RowSkills => "rowSkills",
        NinjaAnalyzeSection::RowPassives => "rowPassives",
        NinjaAnalyzeSection::Skills => "skills",
        NinjaAnalyzeSection::Keypassives => "keypassives",
        NinjaAnalyzeSection::Items => "items",
        NinjaAnalyzeSection::Weaponmode => "weaponmode",
        NinjaAnalyzeSection::Allskills => "allskills",
        NinjaAnalyzeSection::Spiritgems => "spiritgems",
        NinjaAnalyzeSection::Traits => "traits",
        NinjaAnalyzeSection::Anointed => "anointed",
        NinjaAnalyzeSection::Class => "class",
    }
}

fn compute_range(mut values: Vec<u64>) -> Option<NinjaRange> {
    if values.is_empty() {
        return None;
    }
    values.sort_unstable();
    let left = values[(values.len() - 1) / 2];
    let right = values[values.len() / 2];
    Some(NinjaRange {
        min: values[0],
        median: (left as f64 + right as f64) / 2.0,
        max: *values.last().unwrap_or(&right),
    })
}

fn build_search_summary(search: &NinjaSearch) -> NinjaSearchSummary {
    let rows = &search.board.rows;
    let dps_reported = rows.iter().filter(|r| r.dps.is_some()).count() as u64;
    let row_count = rows.len() as u64;
    NinjaSearchSummary {
        search_id: search.search_id.clone(),
        overview: search.overview.clone(),
        class_name: search.class_name.clone(),
        matched: search.board.matched,
        rows: row_count,
        dps_reported,
        dps_missing: row_count.saturating_sub(dps_reported),
        level: compute_range(rows.iter().map(|r| r.level).collect()),
        life: compute_range(rows.iter().map(|r| r.life).collect()),
        energy_shield: compute_range(rows.iter().map(|r| r.energy_shield).collect()),
        column_count: search.board.column_count,
    }
}

fn base_hints(archive: &Archive) -> Vec<String> {
    let mut list = vec![
        "离线分析，未保存角色或切换当前构筑。编号仅适用于同一份未改动的 HAR。".to_owned(),
    ];
    if archive.skipped > 0 {
        list.push(format!(
            "部分目标响应缺失或格式无效，已跳过 {} 条。",
            archive.skipped
        ));
    }
    list
}

/// 与 JS `String(a).localeCompare(String(b), "en", { numeric: true })` 对齐的自然序比较。
fn natural_cmp(a: &str, b: &str) -> Ordering {
    let mut ca = a.chars().peekable();
    let mut cb = b.chars().peekable();

    loop {
        match (ca.peek().copied(), cb.peek().copied()) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(da), Some(db)) if da.is_ascii_digit() && db.is_ascii_digit() => {
                let mut sa = String::new();
                while let Some(&c) = ca.peek() {
                    if c.is_ascii_digit() {
                        sa.push(c);
                        ca.next();
                    } else {
                        break;
                    }
                }
                let mut sb = String::new();
                while let Some(&c) = cb.peek() {
                    if c.is_ascii_digit() {
                        sb.push(c);
                        cb.next();
                    } else {
                        break;
                    }
                }
                let ta = sa.trim_start_matches('0');
                let tb = sb.trim_start_matches('0');
                let ord = ta
                    .len()
                    .cmp(&tb.len())
                    .then_with(|| ta.cmp(tb))
                    .then_with(|| sa.len().cmp(&sb.len()));
                if ord != Ordering::Equal {
                    return ord;
                }
            }
            (Some(xa), Some(xb)) => {
                ca.next();
                cb.next();
                let ord = xa
                    .to_ascii_lowercase()
                    .cmp(&xb.to_ascii_lowercase())
                    .then_with(|| xa.cmp(&xb));
                if ord != Ordering::Equal {
                    return ord;
                }
            }
        }
    }
}

fn freq_id_to_string(id: &NinjaFrequencyId) -> String {
    match id {
        NinjaFrequencyId::Int(n) => n.to_string(),
        NinjaFrequencyId::Text(s) => s.clone(),
    }
}

fn js_round(v: f64) -> f64 {
    (v + 0.5).floor()
}

pub struct NinjaService {
    now_fn: Arc<dyn Fn() -> u64 + Send + Sync>,
}

impl Default for NinjaService {
    fn default() -> Self {
        Self::new()
    }
}

impl NinjaService {
    pub fn new() -> Self {
        Self {
            now_fn: Arc::new(epoch_millis_now),
        }
    }

    pub fn with_clock<F>(clock: F) -> Self
    where
        F: Fn() -> u64 + Send + Sync + 'static,
    {
        Self {
            now_fn: Arc::new(clock),
        }
    }

    async fn load_raw_archive_text(
        har_text: Option<&str>,
        file_path: Option<&str>,
    ) -> CoreResult<String> {
        if let Some(text) = har_text {
            return Ok(text.to_owned());
        }
        if let Some(path) = file_path {
            return read_ninja_file(Path::new(path)).await;
        }
        Err(CoreError::invalid_input("请提供 filePath 或 harText"))
    }

    pub async fn ninja_import_har(
        &self,
        input: &NinjaImportHarInput,
    ) -> ToolResult<NinjaImportHarOutput> {
        let start = (self.now_fn)();
        let elapsed = || ((self.now_fn)().saturating_sub(start)) as f64;

        let result: CoreResult<ToolResult<NinjaImportHarOutput>> = async {
            let raw = Self::load_raw_archive_text(
                input.har_text.as_deref(),
                input.file_path.as_deref(),
            )
            .await?;
            let archive = scan_archive(&raw)?;
            let search_count = archive.searches.len() as u64;
            let character_count = archive.characters.len() as u64;
            if search_count == 0 && character_count == 0 {
                return Err(CoreError::ninja_har_invalid(
                    "未找到有效的 PoE2 榜单或角色详情",
                ));
            }

            let offset = input.offset.unwrap_or(0) as usize;
            let limit = input.limit.unwrap_or(10) as usize;

            let searches: Vec<NinjaSearchSummary> = archive
                .searches
                .iter()
                .skip(offset)
                .take(limit)
                .map(build_search_summary)
                .collect();

            let characters: Vec<NinjaCharacterEntry> = archive
                .characters
                .iter()
                .skip(offset)
                .take(limit)
                .map(|c| {
                    let mut links = Vec::new();
                    for s in &archive.searches {
                        if s.version == c.version {
                            if let Some(id_str) = c.identity.as_deref() {
                                if let Some(row_idx) =
                                    s.board.rows.iter().position(|r| r.identity == id_str)
                                {
                                    links.push(NinjaCharacterLink {
                                        search_id: s.search_id.clone(),
                                        row: (row_idx + 1) as u64,
                                    });
                                }
                            }
                        }
                    }
                    NinjaCharacterEntry {
                        character_id: c.character_id.clone(),
                        class_name: c.class_name.clone(),
                        level: c.level.and_then(|l| u64::try_from(l).ok()),
                        main_skill: c.main_skill.clone(),
                        links,
                    }
                })
                .collect();

            let data = NinjaImportHarOutput {
                search_count,
                character_count,
                skipped: archive.skipped,
                searches,
                characters,
            };

            let truncated =
                offset > 0 || (search_count.max(character_count) as usize) > limit;
            let mut meta = ToolMetaInput::new(ToolMetaSource::StaticParser, elapsed());
            meta.truncated = Some(truncated);
            meta.total_count = Some(search_count + character_count);

            Ok(ok_result(data, meta, Some(base_hints(&archive))))
        }
        .await;

        match result {
            Ok(ok) => ok,
            Err(err) => failure_result(err, ToolMetaSource::StaticParser, elapsed()),
        }
    }

    pub async fn ninja_analyze_meta(
        &self,
        input: &NinjaAnalyzeMetaInput,
    ) -> ToolResult<NinjaAnalyzeMetaOutput> {
        let start = (self.now_fn)();
        let elapsed = || ((self.now_fn)().saturating_sub(start)) as f64;

        let result: CoreResult<ToolResult<NinjaAnalyzeMetaOutput>> = async {
            let raw = Self::load_raw_archive_text(
                input.har_text.as_deref(),
                input.file_path.as_deref(),
            )
            .await?;
            let archive = scan_archive(&raw)?;

            let Some(board_search) = archive
                .searches
                .iter()
                .find(|s| s.search_id == input.search_id)
            else {
                return Err(CoreError::invalid_input(
                    "此 HAR 中没有该 searchId，请先调用 ninja_import_har",
                ));
            };

            let rows = &board_search.board.rows;
            let dictionaries = &board_search.board.dictionaries;
            let search_summary = build_search_summary(board_search);

            let section = input.section.unwrap_or(NinjaAnalyzeSection::Summary);
            let sec_str = section_key(section);
            let offset = input.offset.unwrap_or(0) as usize;
            let top_n = input
                .top_n
                .unwrap_or(if section == NinjaAnalyzeSection::Summary {
                    5
                } else {
                    10
                }) as usize;

            let mut row_skills: HashMap<u64, u64> = HashMap::new();
            let mut row_passives: HashMap<u64, u64> = HashMap::new();
            let mut combinations: HashMap<String, u64> = HashMap::new();
            let mut dps_skills: HashMap<u64, u64> = HashMap::new();
            let mut damage_types: HashMap<String, u64> = HashMap::new();

            let mut inferred: HashMap<u64, Option<String>> = HashMap::new();
            let mut details_by_identity: HashMap<&str, &NinjaDetail> = HashMap::new();
            for c in &archive.characters {
                if c.version == board_search.version {
                    if let Some(id_str) = c.identity.as_deref() {
                        details_by_identity.insert(id_str, c);
                    }
                }
            }

            let mut output_rows: Vec<NinjaMetaRow> = Vec::new();
            for (index, row) in rows.iter().enumerate() {
                let detail = details_by_identity.get(row.identity.as_str()).copied();
                if section == NinjaAnalyzeSection::Rows
                    && index >= offset
                    && index < offset + top_n
                {
                    output_rows.push(NinjaMetaRow {
                        stats: row.stats.clone(),
                        dps_mode: row.dps_mode,
                        row: (index + 1) as u64,
                        character_id: detail.map(|d| d.character_id.clone()),
                        class_id: row.class_id,
                        level: row.level,
                        life: row.life,
                        energy_shield: row.energy_shield,
                        skills: row.skills.clone(),
                        keypassives: row.keypassives.clone(),
                        dps: row.dps.clone(),
                        ehp: row.ehp.clone(),
                        dps_skill: row.dps_skill,
                        damage_share: row.damage_share.clone(),
                    });
                }

                for &id in &row.skills {
                    *row_skills.entry(id).or_insert(0) += 1;
                }
                for &id in &row.keypassives {
                    *row_passives.entry(id).or_insert(0) += 1;
                }

                if matches!(
                    section,
                    NinjaAnalyzeSection::Summary | NinjaAnalyzeSection::Combinations
                ) {
                    let mut sorted_skills = row.skills.clone();
                    sorted_skills.sort_unstable();
                    for i in 0..sorted_skills.len() {
                        for j in (i + 1)..sorted_skills.len() {
                            let pair_key = format!("{}+{}", sorted_skills[i], sorted_skills[j]);
                            *combinations.entry(pair_key).or_insert(0) += 1;
                        }
                    }
                }

                if let Some(dps_skill_id) = row.dps_skill {
                    *dps_skills.entry(dps_skill_id).or_insert(0) += 1;
                    if let Some(det) = detail {
                        let mut skill_dps_entries: Vec<(&str, f64)> = det
                            .record
                            .skills
                            .iter()
                            .flat_map(|s| s.dps.as_deref().unwrap_or(&[]))
                            .map(|d| (d.name.as_str(), d.dps))
                            .collect();
                        skill_dps_entries.sort_by(|a, b| {
                            b.1.partial_cmp(&a.1).unwrap_or(Ordering::Equal)
                        });
                        if let Some(&(top_name, _)) = skill_dps_entries.first() {
                            if det.main_skill.as_deref() == Some(top_name)
                                && row.skills.contains(&dps_skill_id)
                                && det.level.and_then(|l| u64::try_from(l).ok())
                                    == Some(row.level)
                            {
                                match inferred.get(&dps_skill_id) {
                                    None => {
                                        inferred.insert(dps_skill_id, Some(top_name.to_owned()));
                                    }
                                    Some(Some(existing)) if existing == top_name => {}
                                    _ => {
                                        inferred.insert(dps_skill_id, None);
                                    }
                                }
                            }
                        }
                    }
                }

                if let Some(ref share) = row.damage_share {
                    let pairs = [
                        ("physical", share.physical),
                        ("lightning", share.lightning),
                        ("cold", share.cold),
                        ("fire", share.fire),
                        ("chaos", share.chaos),
                    ];
                    if pairs.iter().any(|(_, v)| *v > 0) {
                        let primary = pairs
                            .iter()
                            .find(|(_, v)| *v > 50)
                            .map_or("mixed", |(k, _)| *k);
                        *damage_types.entry(primary.to_owned()).or_insert(0) += 1;
                    }
                }
            }

            let mut truncated = offset > 0;
            let mut missing_dict = false;
            let mut groups: BTreeMap<String, NinjaGroupData> = BTreeMap::new();

            const SUMMARY_GROUP_ALLOWLIST: &[&str] = &[
                "skills",
                "items",
                "keypassives",
                "weaponmode",
                "dpsSkills",
                "damageTypes",
                "combinations",
            ];

            let mut add_group = |key: &str,
                                 scope: NinjaGroupScope,
                                 counts: Vec<(NinjaFrequencyId, u64)>| {
                if section != NinjaAnalyzeSection::Summary && key != sec_str {
                    return;
                }
                if section == NinjaAnalyzeSection::Summary
                    && !SUMMARY_GROUP_ALLOWLIST.contains(&key)
                {
                    return;
                }

                let denominator = match scope {
                    NinjaGroupScope::Matches => search_summary.matched,
                    NinjaGroupScope::Rows => rows.len() as u64,
                    NinjaGroupScope::ReportedDps => search_summary.dps_reported,
                };
                let kind = dict_kind_for_group(key);
                let dict_names = dictionaries
                    .get(kind)
                    .and_then(|hash| archive.tables.get(hash))
                    .filter(|t| t.kind == kind)
                    .map(|t| t.names.as_slice());

                let total = counts.len() as u64;
                if counts.len() > offset + top_n {
                    truncated = true;
                }

                let mut sorted = counts;
                sorted.sort_by(|a, b| {
                    b.1.cmp(&a.1)
                        .then_with(|| natural_cmp(&freq_id_to_string(&a.0), &freq_id_to_string(&b.0)))
                });

                let entries: Vec<NinjaFrequencyEntry> = sorted
                    .into_iter()
                    .skip(offset)
                    .take(top_n)
                    .map(|(id, count)| {
                        let id_str = freq_id_to_string(&id);
                        let label = if key == "damageTypes" {
                            damage_category_cn(&id_str).map(str::to_owned)
                        } else {
                            None
                        };
                        let dictionary = dict_names.and_then(|names_slice| {
                            let mut parts = Vec::new();
                            for token in id_str.split('+') {
                                let idx = token.parse::<usize>().ok()?;
                                let nm = names_slice.get(idx)?.as_str();
                                if nm.is_empty() {
                                    return None;
                                }
                                parts.push(nm);
                            }
                            (!parts.is_empty()).then(|| parts.join(" + "))
                        });
                        let guess = match (&id, kind) {
                            (NinjaFrequencyId::Int(num_id), "gem") => {
                                inferred.get(num_id).and_then(Clone::clone)
                            }
                            _ => None,
                        };

                        let (name, name_source) = if let Some(l) = label {
                            (Some(l), Some(NinjaNameSource::Category))
                        } else if let Some(d) = dictionary {
                            (Some(d), Some(NinjaNameSource::Dictionary))
                        } else if let Some(g) = guess {
                            (Some(g), Some(NinjaNameSource::Detail))
                        } else {
                            missing_dict = true;
                            (None, None)
                        };

                        let percent = if denominator > 0 {
                            Some(js_round((count as f64 * 10000.0) / denominator as f64) / 100.0)
                        } else {
                            None
                        };

                        NinjaFrequencyEntry {
                            id,
                            name,
                            name_source,
                            count,
                            percent,
                        }
                    })
                    .collect();

                groups.insert(
                    key.to_owned(),
                    NinjaGroupData {
                        scope,
                        denominator,
                        total,
                        entries,
                    },
                );
            };

            for (key, freq) in &board_search.board.groups {
                let mapped: Vec<(NinjaFrequencyId, u64)> = freq
                    .iter()
                    .map(|&(id, c)| (NinjaFrequencyId::Int(id), c))
                    .collect();
                add_group(key, NinjaGroupScope::Matches, mapped);
            }

            add_group(
                "rowSkills",
                NinjaGroupScope::Rows,
                row_skills
                    .into_iter()
                    .map(|(k, v)| (NinjaFrequencyId::Int(k), v))
                    .collect(),
            );
            add_group(
                "rowPassives",
                NinjaGroupScope::Rows,
                row_passives
                    .into_iter()
                    .map(|(k, v)| (NinjaFrequencyId::Int(k), v))
                    .collect(),
            );
            add_group(
                "combinations",
                NinjaGroupScope::Rows,
                combinations
                    .into_iter()
                    .map(|(k, v)| (NinjaFrequencyId::Text(k), v))
                    .collect(),
            );
            add_group(
                "dpsSkills",
                NinjaGroupScope::ReportedDps,
                dps_skills
                    .into_iter()
                    .map(|(k, v)| (NinjaFrequencyId::Int(k), v))
                    .collect(),
            );
            add_group(
                "damageTypes",
                NinjaGroupScope::ReportedDps,
                damage_types
                    .into_iter()
                    .map(|(k, v)| (NinjaFrequencyId::Text(k), v))
                    .collect(),
            );

            if section == NinjaAnalyzeSection::Rows && offset + top_n < rows.len() {
                truncated = true;
            }
            if !matches!(
                section,
                NinjaAnalyzeSection::Summary | NinjaAnalyzeSection::Rows
            ) && !groups.contains_key(sec_str)
            {
                return Err(CoreError::invalid_input("所选榜单未提供该分组"));
            }

            let total_count = if section == NinjaAnalyzeSection::Rows {
                rows.len() as u64
            } else {
                groups.values().map(|g| g.total).sum()
            };

            let data = NinjaAnalyzeMetaOutput {
                search: search_summary,
                groups,
                rows: output_rows,
                dictionary_versions: dictionaries.clone(),
            };

            let mut hints = base_hints(&archive);
            hints.push(
                "matches 为筛选全量，rows 为返回行，reportedDps 仅含有 DPS 的行。多选占比可重叠。网站展示值未经 PoB2 复算。"
                    .to_owned(),
            );
            if missing_dict {
                hints.push("缺少同版词典的条目保留 ID，不推测名称。".to_owned());
            }
            if !inferred.is_empty() {
                hints.push(
                    "detail 名称由匹配角色的最高伤害技能和 PoB 主技能推断，仅供核对。".to_owned(),
                );
            }

            let mut meta = ToolMetaInput::new(ToolMetaSource::StaticParser, elapsed());
            meta.truncated = Some(truncated);
            meta.total_count = Some(total_count);

            Ok(ok_result(data, meta, Some(hints)))
        }
        .await;

        match result {
            Ok(ok) => ok,
            Err(err) => failure_result(err, ToolMetaSource::StaticParser, elapsed()),
        }
    }
}
