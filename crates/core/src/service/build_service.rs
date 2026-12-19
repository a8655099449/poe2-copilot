use std::collections::HashSet;
use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::Arc;

use poe2_contracts::{
    normalize_cn_trade_league, ok_result, BuildDeleteInput, BuildDeleteOutput, BuildDetail,
    BuildExportDetail, BuildExportInput, BuildExportOutput, BuildImportInput, BuildImportOutput,
    BuildImportSourceType, BuildInspectInput, BuildInspectOutput, BuildInspectSection,
    BuildListOutput, BuildSaveInput, BuildSaveMode, BuildSaveOutput, BuildSelectInput,
    BuildSelectOutput, BuildSourceType, BuildSummary, CharacterBundle, CharacterBundleCharacter,
    ErrorCode, GearSlot, ItemRarity, SocketedRune, SpiritSummary, ToolMetaInput, ToolMetaSource,
    ToolResult, CHARACTER_BUNDLE_FORMAT,
};

use crate::errors::{failure_result, CoreError, CoreResult};
use crate::parsers::pob2::{
    decode_pob_code, encode_character_share, has_ring_reflection_mod, parse_character_bundle,
    parse_pob_xml, refresh_pob_gear_display, unpack_character_share, update_build_xml_with,
    BuildXmlPatch, ParsedPobBuild,
};
use crate::parsers::poe_ninja::{
    extract_poe_ninja_character_json, read_ninja_file, PoeNinjaFetchResult,
};
use crate::parsers::wegame::{
    parse_wegame_snapshot, ParsedWeGameBuild, WeGameShareSnapshot,
};
use crate::store::{BuildStore, SaveBuildDetailInput, SaveBuildInput};
use crate::util::iso_timestamp_from_epoch_ms;

use super::official_panel_check::assess_official_panel;
use super::sim_defense::{analyze_defense, AnalyzeDefenseParams};
use super::sim_service::LoadedDefensePanel;
use super::sim_shared::{
    apply_wegame_snapshot_to_detail, is_poe_ninja_source, is_wegame_source, load_build_xml,
};
use super::wegame_pob_xml::wegame_to_pob_xml_with;

const GEAR_LIST_LIMIT: usize = 20;
const SKILL_GROUP_LIMIT: usize = 30;

pub type BoxCoreFuture<'a, T> = Pin<Box<dyn Future<Output = CoreResult<T>> + Send + 'a>>;
pub type FetchShareFn =
    Arc<dyn Fn(String) -> BoxCoreFuture<'static, WeGameShareSnapshot> + Send + Sync>;
pub type FetchNinjaFn =
    Arc<dyn Fn(String) -> BoxCoreFuture<'static, PoeNinjaFetchResult> + Send + Sync>;
pub type LoadDefensePanelFn =
    Arc<dyn Fn(String) -> BoxCoreFuture<'static, LoadedDefensePanel> + Send + Sync>;

enum ImportSourceKind {
    PobXml,
    WegameJson,
}

struct LoadedImportSource {
    kind: ImportSourceKind,
    text: String,
    character_name: Option<String>,
    warnings: Vec<String>,
}

fn map_import_source_type(source_type: BuildImportSourceType) -> Option<BuildSourceType> {
    match source_type {
        BuildImportSourceType::PobCode => Some(BuildSourceType::PobCode),
        BuildImportSourceType::PobbUrl => Some(BuildSourceType::PobbUrl),
        BuildImportSourceType::XmlFile => Some(BuildSourceType::XmlFile),
        BuildImportSourceType::RawXml => Some(BuildSourceType::RawXml),
        BuildImportSourceType::WegameFile => Some(BuildSourceType::WegameFile),
        BuildImportSourceType::WegameJson => Some(BuildSourceType::WegameJson),
        BuildImportSourceType::WegameShare => Some(BuildSourceType::WegameShare),
        BuildImportSourceType::PoeNinjaUrl => Some(BuildSourceType::PoeNinjaUrl),
        BuildImportSourceType::PoeNinjaFile => Some(BuildSourceType::PoeNinjaFile),
        BuildImportSourceType::PoeNinjaJson => Some(BuildSourceType::PoeNinjaJson),
        BuildImportSourceType::CharacterBundle | BuildImportSourceType::CharacterCode => None,
    }
}

fn detail_from_pob(
    parsed: ParsedPobBuild,
    character_name_override: Option<String>,
) -> SaveBuildDetailInput {
    SaveBuildDetailInput {
        character_name: character_name_override.or(parsed.character_name),
        class_name: parsed.class_name,
        ascendancy: parsed.ascendancy,
        level: parsed.level,
        main_skill: parsed.main_skill,
        active_weapon_set: Some(parsed.active_weapon_set),
        backpack: None,
        user_saved: None,
        xml_warnings: None,
        gear: parsed.gear,
        skills: parsed.skills,
        tree: parsed.tree,
        spirit: parsed.spirit,
        config: parsed.config,
        official_panel: parsed.official_panel,
    }
}

fn detail_from_wegame(
    parsed: ParsedWeGameBuild,
    character_name_override: Option<String>,
) -> SaveBuildDetailInput {
    SaveBuildDetailInput {
        character_name: character_name_override.or(parsed.character_name),
        class_name: parsed.class_name,
        ascendancy: parsed.ascendancy,
        level: parsed.level,
        main_skill: parsed.main_skill,
        active_weapon_set: None,
        backpack: None,
        user_saved: None,
        xml_warnings: None,
        gear: parsed.gear,
        skills: parsed.skills,
        tree: parsed.tree,
        spirit: parsed.spirit,
        config: parsed.config,
        official_panel: Some(parsed.official_panel),
    }
}

fn detail_from_bundle_character(character: &CharacterBundleCharacter) -> SaveBuildDetailInput {
    SaveBuildDetailInput {
        character_name: character.character_name.clone(),
        class_name: character.class_name.clone(),
        ascendancy: character.ascendancy.clone(),
        level: character.level,
        main_skill: character.main_skill.clone(),
        active_weapon_set: character.active_weapon_set,
        backpack: character.backpack.clone(),
        user_saved: Some(true),
        xml_warnings: character.xml_warnings.clone(),
        gear: character.gear.clone(),
        skills: character.skills.clone(),
        tree: character.tree.clone(),
        spirit: character.spirit,
        config: character.config.clone(),
        official_panel: character.official_panel.clone(),
    }
}

fn bundle_character_from_detail(
    detail: &BuildDetail,
    xml_warnings: Option<Vec<String>>,
) -> CharacterBundleCharacter {
    CharacterBundleCharacter {
        alias: detail.alias.clone(),
        character_name: detail.character_name.clone(),
        class_name: detail.class_name.clone(),
        ascendancy: detail.ascendancy.clone(),
        level: detail.level,
        main_skill: detail.main_skill.clone(),
        source_type: detail.source_type,
        active_weapon_set: detail.active_weapon_set,
        backpack: detail.backpack.clone(),
        xml_warnings,
        gear: detail.gear.clone(),
        skills: detail.skills.clone(),
        tree: detail.tree.clone(),
        spirit: detail.spirit,
        config: detail.config.clone(),
        official_panel: detail.official_panel.clone(),
    }
}

fn read_character_bundle(payload: &str) -> CoreResult<CharacterBundle> {
    let mut bundle = parse_character_bundle(payload)?;
    let parsed_xml = parse_pob_xml(&bundle.xml)?;
    bundle.character.gear = refresh_pob_gear_display(&bundle.character.gear);
    bundle.character.active_weapon_set = Some(parsed_xml.active_weapon_set);
    Ok(bundle)
}

fn starts_with_ignore_ascii_case(s: &str, prefix: &str) -> bool {
    s.get(..prefix.len())
        .is_some_and(|head| head.eq_ignore_ascii_case(prefix))
}

async fn maybe_refresh_pob_detail(
    store: &BuildStore,
    detail: BuildDetail,
    refresh_skills: bool,
) -> CoreResult<BuildDetail> {
    if is_wegame_source(detail.source_type) {
        if detail.user_saved != Some(true) {
            if let Some(raw) = store.read_raw_xml(&detail.build_id).await? {
                let parsed = parse_wegame_snapshot(&raw)?;
                return Ok(apply_wegame_snapshot_to_detail(&detail, parsed));
            }
            return Ok(detail);
        }
        if detail.active_weapon_set.is_some() {
            return Ok(detail);
        }
    }

    let is_pob_backed = matches!(
        detail.source_type,
        BuildSourceType::PobCode | BuildSourceType::RawXml | BuildSourceType::XmlFile
    ) || is_poe_ninja_source(detail.source_type)
        || (detail.user_saved == Some(true) && is_wegame_source(detail.source_type));
    if !is_pob_backed {
        return Ok(detail);
    }

    let mut display_detail = detail.clone();
    display_detail.gear = refresh_pob_gear_display(&detail.gear);

    let not_user_saved = detail.user_saved != Some(true);
    let needs_quest_refresh = detail.tree.quest_stats.is_none();
    let needs_weapon_set_refresh = detail.active_weapon_set.is_none();
    let needs_weapon_set_tree_refresh = detail.tree.weapon_set1_hashes.is_none()
        && detail.tree.weapon_set2_hashes.is_none()
        && detail.tree.specialisation_count.is_none();
    let needs_tree_refresh = not_user_saved && detail.tree.hashes.is_none();
    let needs_panel_refresh = not_user_saved && detail.official_panel.is_none();
    let needs_skill_refresh =
        refresh_skills && detail.skills.iter().any(|group| group.pob_index.is_none());
    let needs_gear_refresh = not_user_saved
        && detail.gear.iter().any(|g| {
            let Some(ref raw_text) = g.raw_text else {
                return true;
            };
            if g.base_type
                .as_deref()
                .is_some_and(|bt| starts_with_ignore_ascii_case(bt, "Unique ID:"))
            {
                return true;
            }
            if g.mods.as_deref().unwrap_or(&[]).iter().any(|m| {
                starts_with_ignore_ascii_case(m, "LevelReq:") || m.contains("{enchant}")
            }) {
                return true;
            }
            if g.rarity == ItemRarity::Unique && has_ring_reflection_mod(raw_text) {
                let shown = g
                    .mods
                    .as_deref()
                    .or(g.explicit_mods.as_deref())
                    .unwrap_or(&[]);
                if !shown.iter().any(|m| has_ring_reflection_mod(m)) {
                    return true;
                }
            }
            false
        });

    if !needs_quest_refresh
        && !needs_weapon_set_refresh
        && !needs_weapon_set_tree_refresh
        && !needs_tree_refresh
        && !needs_gear_refresh
        && !needs_panel_refresh
        && !needs_skill_refresh
    {
        return Ok(display_detail);
    }

    let Some(raw_xml) = store.read_raw_xml(&detail.build_id).await? else {
        return Ok(display_detail);
    };
    if !raw_xml.contains("<PathOfBuilding") {
        return Ok(display_detail);
    }

    let Ok(parsed) = parse_pob_xml(&raw_xml) else {
        return Ok(display_detail);
    };

    let has_better_tree =
        needs_tree_refresh && parsed.tree.hashes.as_ref().is_some_and(|h| !h.is_empty());
    let has_better_gear = needs_gear_refresh
        && parsed.gear.len() >= detail.gear.len()
        && !parsed.gear.is_empty();
    let has_better_panel = needs_panel_refresh && parsed.official_panel.is_some();
    let has_better_skills = needs_skill_refresh && !parsed.skills.is_empty();
    let has_better_weapon_set_tree = needs_weapon_set_tree_refresh
        && (parsed
            .tree
            .weapon_set1_hashes
            .as_ref()
            .is_some_and(|h| !h.is_empty())
            || parsed
                .tree
                .weapon_set2_hashes
                .as_ref()
                .is_some_and(|h| !h.is_empty()));

    if !needs_quest_refresh
        && !needs_weapon_set_refresh
        && !has_better_weapon_set_tree
        && !has_better_tree
        && !has_better_gear
        && !has_better_panel
        && !has_better_skills
    {
        return Ok(display_detail);
    }

    let next_tree = if has_better_tree {
        parsed.tree
    } else {
        let mut tree = detail.tree.clone();
        if needs_quest_refresh {
            tree.quest_stats = Some(parsed.tree.quest_stats.unwrap_or_default());
        }
        if has_better_weapon_set_tree {
            if let Some(ws1) = parsed.tree.weapon_set1_hashes {
                tree.weapon_set1_hashes = Some(ws1);
            }
            if let Some(ws2) = parsed.tree.weapon_set2_hashes {
                tree.weapon_set2_hashes = Some(ws2);
            }
            if let Some(spec_count) = parsed.tree.specialisation_count {
                tree.specialisation_count = Some(spec_count);
            }
        }
        tree
    };

    let mut updated = display_detail;
    if needs_weapon_set_refresh {
        updated.active_weapon_set = Some(parsed.active_weapon_set);
    }
    if has_better_gear {
        updated.gear = parsed.gear;
    }
    if has_better_skills {
        updated.skills = parsed.skills;
        updated.main_skill = parsed.main_skill;
    }
    updated.tree = next_tree;
    if has_better_panel {
        updated.official_panel = parsed.official_panel;
        updated.spirit = parsed.spirit;
    }
    if not_user_saved {
        store.update_detail(&updated).await?;
    }
    Ok(updated)
}

struct GearInspection {
    gear: Vec<GearSlot>,
    truncated: bool,
    total_count: u64,
    hints: Vec<String>,
}

fn inspect_gear(detail: &BuildDetail, slot: Option<&str>) -> GearInspection {
    let filtered: Vec<&GearSlot> = match slot {
        None | Some("*") => detail.gear.iter().collect(),
        Some(target) => detail
            .gear
            .iter()
            .filter(|g| g.slot.eq_ignore_ascii_case(target))
            .collect(),
    };
    let total_count = filtered.len();
    let truncated = slot != Some("*") && total_count > GEAR_LIST_LIMIT;
    let take_len = if slot == Some("*") {
        total_count
    } else {
        total_count.min(GEAR_LIST_LIMIT)
    };
    let sliced = &filtered[..take_len];

    let gear: Vec<GearSlot> = if slot.is_some() {
        sliced.iter().map(|g| (*g).clone()).collect()
    } else {
        sliced
            .iter()
            .map(|g| GearSlot {
                slot: g.slot.clone(),
                raw_text: None,
                name: g.name.clone(),
                base_type: g.base_type.clone(),
                rarity: g.rarity,
                item_level: g.item_level,
                corrupted: g.corrupted,
                slot_index: g.slot_index,
                foil: (g.foil == Some(true)).then_some(true),
                mods: None,
                runic: (g.runic == Some(true)).then_some(true),
                rune_mods: None,
                icon: g.icon.clone(),
                properties: None,
                requirements: None,
                implicit_mods: None,
                enchant_mods: None,
                explicit_mods: None,
                flavour_text: None,
                socketed_runes: g.socketed_runes.as_ref().map(|runes| {
                    runes
                        .iter()
                        .map(|r| SocketedRune {
                            kind: None,
                            rarity: None,
                            name: r.name.clone(),
                            icon: r.icon.clone(),
                            mods: Vec::new(),
                        })
                        .collect()
                }),
            })
            .collect()
    };

    let mut hints = Vec::new();
    if truncated {
        hints.push(format!(
            "装备共 {total_count} 件，仅返回前 {GEAR_LIST_LIMIT} 件；用 --slot 展开单槽位完整词缀。"
        ));
    }
    GearInspection {
        gear,
        truncated,
        total_count: total_count as u64,
        hints,
    }
}

pub struct BuildServiceDeps {
    pub store: Arc<BuildStore>,
    pub now: Arc<dyn Fn() -> u64 + Send + Sync>,
    pub has_engine: Arc<dyn Fn() -> bool + Send + Sync>,
    pub load_defense_panel: Option<LoadDefensePanelFn>,
    pub fetch_share: Option<FetchShareFn>,
    pub fetch_ninja: Option<FetchNinjaFn>,
    pub assets_dir: Option<PathBuf>,
}

pub struct BuildService {
    store: Arc<BuildStore>,
    now: Arc<dyn Fn() -> u64 + Send + Sync>,
    has_engine: Arc<dyn Fn() -> bool + Send + Sync>,
    load_defense_panel: Option<LoadDefensePanelFn>,
    fetch_share: Option<FetchShareFn>,
    fetch_ninja: Option<FetchNinjaFn>,
    assets_dir: Option<PathBuf>,
}

impl BuildService {
    pub fn new(deps: BuildServiceDeps) -> Self {
        Self {
            store: deps.store,
            now: deps.now,
            has_engine: deps.has_engine,
            load_defense_panel: deps.load_defense_panel,
            fetch_share: deps.fetch_share,
            fetch_ninja: deps.fetch_ninja,
            assets_dir: deps.assets_dir,
        }
    }

    fn elapsed(&self, started_at: u64) -> f64 {
        (self.now)().saturating_sub(started_at) as f64
    }

    async fn load_import_source(
        &self,
        source_type: BuildSourceType,
        payload: &str,
        character_id: Option<&str>,
    ) -> CoreResult<LoadedImportSource> {
        match source_type {
            BuildSourceType::PobCode => Ok(LoadedImportSource {
                kind: ImportSourceKind::PobXml,
                text: decode_pob_code(payload)?,
                character_name: None,
                warnings: Vec::new(),
            }),
            BuildSourceType::RawXml => Ok(LoadedImportSource {
                kind: ImportSourceKind::PobXml,
                text: payload.to_owned(),
                character_name: None,
                warnings: Vec::new(),
            }),
            BuildSourceType::XmlFile => {
                let text = tokio::fs::read_to_string(payload).await.map_err(|err| {
                    CoreError::pob_parse(format!("无法读取 PoB2 XML 文件（{payload}）：{err}"))
                })?;
                Ok(LoadedImportSource {
                    kind: ImportSourceKind::PobXml,
                    text,
                    character_name: None,
                    warnings: Vec::new(),
                })
            }
            BuildSourceType::WegameJson => Ok(LoadedImportSource {
                kind: ImportSourceKind::WegameJson,
                text: payload.to_owned(),
                character_name: None,
                warnings: Vec::new(),
            }),
            BuildSourceType::WegameFile => {
                let text = tokio::fs::read_to_string(payload).await.map_err(|err| {
                    CoreError::pob_parse(format!("无法读取 WeGame 快照文件（{payload}）：{err}"))
                })?;
                Ok(LoadedImportSource {
                    kind: ImportSourceKind::WegameJson,
                    text,
                    character_name: None,
                    warnings: Vec::new(),
                })
            }
            BuildSourceType::PobbUrl => Err(CoreError::unsupported(
                "pobb_url 需要联网拉取分享码，暂未开放；请改用 pob_code、xml_file、raw_xml、wegame_file 或 wegame_share",
            )),
            BuildSourceType::WegameShare => {
                let Some(ref fetcher) = self.fetch_share else {
                    return Err(CoreError::unsupported(
                        "当前运行环境未启用 WeGame 分享链接直连；请改用 wegame_file / wegame_json 或安装完整依赖后重试",
                    ));
                };
                let share = fetcher(payload.to_owned()).await?;
                Ok(LoadedImportSource {
                    kind: ImportSourceKind::WegameJson,
                    text: share.text,
                    character_name: None,
                    warnings: share.failures,
                })
            }
            BuildSourceType::PoeNinjaJson | BuildSourceType::PoeNinjaFile => {
                let raw = if source_type == BuildSourceType::PoeNinjaFile {
                    read_ninja_file(std::path::Path::new(payload)).await?
                } else {
                    payload.to_owned()
                };
                let extracted = extract_poe_ninja_character_json(&raw, character_id)?;
                let xml = decode_pob_code(&extracted.pob_code)?;
                Ok(LoadedImportSource {
                    kind: ImportSourceKind::PobXml,
                    text: xml,
                    character_name: extracted.character_name,
                    warnings: Vec::new(),
                })
            }
            BuildSourceType::PoeNinjaUrl => {
                let Some(ref fetcher) = self.fetch_ninja else {
                    return Err(CoreError::unsupported(
                        "当前运行环境未启用 poe.ninja 链接直连；请改用 pob_code、poe_ninja_file 或 poe_ninja_json",
                    ));
                };
                let fetched = fetcher(payload.to_owned()).await?;
                Ok(LoadedImportSource {
                    kind: ImportSourceKind::PobXml,
                    text: fetched.xml,
                    character_name: fetched.character_name,
                    warnings: Vec::new(),
                })
            }
        }
    }

    pub async fn build_import(&self, input: &BuildImportInput) -> ToolResult<BuildImportOutput> {
        let started_at = (self.now)();
        let run = async {
            if input.character_id.as_ref().is_some_and(|s| !s.is_empty())
                && !matches!(
                    input.source_type,
                    BuildImportSourceType::PoeNinjaFile | BuildImportSourceType::PoeNinjaJson
                )
            {
                return Err(CoreError::invalid_input("characterId 仅适用于忍者网 HAR"));
            }

            if matches!(
                input.source_type,
                BuildImportSourceType::CharacterBundle | BuildImportSourceType::CharacterCode
            ) {
                let payload = if input.source_type == BuildImportSourceType::CharacterCode {
                    unpack_character_share(&input.payload)?
                } else {
                    input.payload.clone()
                };
                let bundle = read_character_bundle(&payload)?;
                let gear_count = bundle.character.gear.len() as u64;
                let skill_group_count = bundle.character.skills.len() as u64;
                let alias = input
                    .alias
                    .clone()
                    .or_else(|| bundle.character.alias.clone());
                let build = self
                    .store
                    .save(SaveBuildInput {
                        alias,
                        source_type: bundle.character.source_type,
                        imported_at: iso_timestamp_from_epoch_ms(started_at),
                        detail: detail_from_bundle_character(&bundle.character),
                        raw_xml: bundle.xml,
                    })
                    .await?;
                return Ok((
                    BuildImportOutput {
                        character_summary: build.clone(),
                        build,
                        gear_count,
                        skill_group_count,
                    },
                    ToolMetaSource::LocalStore,
                    None,
                ));
            }

            let source_type = map_import_source_type(input.source_type)
                .ok_or_else(|| CoreError::invalid_input("不支持的导入来源"))?;
            let source = self
                .load_import_source(
                    source_type,
                    &input.payload,
                    input.character_id.as_deref(),
                )
                .await?;

            let (detail_input, gear_count, skill_group_count, is_wegame) = match source.kind {
                ImportSourceKind::WegameJson => {
                    let parsed = parse_wegame_snapshot(&source.text)?;
                    let gc = parsed.gear.len() as u64;
                    let sc = parsed.skills.len() as u64;
                    (
                        detail_from_wegame(parsed, source.character_name),
                        gc,
                        sc,
                        true,
                    )
                }
                ImportSourceKind::PobXml => {
                    let parsed = parse_pob_xml(&source.text)?;
                    let gc = parsed.gear.len() as u64;
                    let sc = parsed.skills.len() as u64;
                    (
                        detail_from_pob(parsed, source.character_name),
                        gc,
                        sc,
                        false,
                    )
                }
            };

            let summary = self
                .store
                .save(SaveBuildInput {
                    alias: input.alias.clone(),
                    source_type,
                    imported_at: iso_timestamp_from_epoch_ms((self.now)()),
                    detail: detail_input,
                    raw_xml: source.text,
                })
                .await?;

            let hints = if is_wegame {
                let mut h = vec![
                    "已导入国服 WeGame 角色快照：build_inspect(section=\"defense\") 可直接使用官方面板（不含一击线 Max Hit）；安装 Headless PoB2 并导入 XML 后可解锁精确模拟。"
                        .to_owned(),
                ];
                if source_type == BuildSourceType::WegameShare {
                    h.push(
                        "数据经 WeGame 分享链接匿名拉取（零 Cookie），导入前已剥离 openid / role_id 等账号标识。"
                            .to_owned(),
                    );
                }
                for failure in source.warnings {
                    h.push(format!("分享接口部分失败（快照仍可用）：{failure}"));
                }
                h
            } else {
                let mut h = vec![
                    "已设为 activeBuild。后续用 build_inspect 按 section 读取详情，避免整包 XML 撑爆上下文。"
                        .to_owned(),
                ];
                if is_poe_ninja_source(source_type) {
                    h.push(
                        "该构筑来自国际服 poe.ninja（通过 pathOfBuildingExport 解码为 PoB2 XML），装备与技能名称当前保持英文原文。"
                            .to_owned(),
                    );
                }
                h
            };

            Ok((
                BuildImportOutput {
                    character_summary: summary.clone(),
                    build: summary,
                    gear_count,
                    skill_group_count,
                },
                ToolMetaSource::StaticParser,
                Some(hints),
            ))
        };

        match run.await {
            Ok((output, source, hints)) => ok_result(
                output,
                ToolMetaInput::new(source, self.elapsed(started_at)),
                hints,
            ),
            Err(err) => failure_result(err, ToolMetaSource::StaticParser, self.elapsed(started_at)),
        }
    }

    pub async fn build_save(&self, input: &BuildSaveInput) -> ToolResult<BuildSaveOutput> {
        let started_at = (self.now)();
        let run = async {
            let stored = self
                .store
                .get_detail(&input.build_id)
                .await?
                .ok_or_else(|| {
                    CoreError::build_not_found(format!("buildId {} 不存在", input.build_id))
                })?;
            let current =
                maybe_refresh_pob_detail(&self.store, stored, input.skills.is_some()).await?;
            let loaded =
                load_build_xml(&self.store, &input.build_id, self.assets_dir.as_deref()).await?;
            let previous_weapon_set = current
                .active_weapon_set
                .or(loaded.detail.active_weapon_set);
            let active_weapon_set = input.active_weapon_set.or(previous_weapon_set);

            let next_main_skill = match &input.skills {
                Some(skills) => {
                    let keeps_current = current.main_skill.as_deref().is_some_and(|cur_main| {
                        skills.iter().any(|group| {
                            group.enabled
                                && (group.main_skill.as_deref() == Some(cur_main)
                                    || group
                                        .gems
                                        .iter()
                                        .any(|gem| gem.enabled && gem.name == cur_main))
                        })
                    });
                    if keeps_current {
                        current.main_skill.clone()
                    } else {
                        skills
                            .iter()
                            .find(|group| group.enabled && group.main_skill.is_some())
                            .and_then(|group| group.main_skill.clone())
                    }
                }
                None => current.main_skill.clone(),
            };

            let mut next_tree = current.tree.clone();
            if let Some(ref hashes) = input.tree_hashes {
                next_tree.hashes = Some(hashes.clone());
                next_tree.allocated_node_count = Some(hashes.len() as i64);
            }
            if let Some(ref jewels) = input.tree_jewels {
                next_tree.jewels = Some(jewels.clone());
                next_tree.jewel_count = Some(jewels.len() as u64);
            }

            let mut detail = BuildDetail {
                build_id: current.build_id.clone(),
                alias: match &input.alias {
                    Some(alias) => Some(alias.clone()),
                    None => current.alias.clone(),
                },
                character_name: current.character_name.clone(),
                class_name: current.class_name.clone(),
                ascendancy: current.ascendancy.clone(),
                level: current.level,
                main_skill: next_main_skill,
                source_type: current.source_type,
                imported_at: current.imported_at.clone(),
                active_weapon_set,
                backpack: Some(
                    input
                        .backpack
                        .clone()
                        .or_else(|| current.backpack.clone())
                        .unwrap_or_default(),
                ),
                user_saved: Some(true),
                xml_warnings: current.xml_warnings.clone(),
                gear: input.gear.clone().unwrap_or_else(|| current.gear.clone()),
                skills: input
                    .skills
                    .clone()
                    .unwrap_or_else(|| current.skills.clone()),
                tree: next_tree,
                spirit: current.spirit,
                config: current.config.clone(),
                official_panel: current.official_panel.clone(),
            };

            let changed_core = current.gear != detail.gear
                || current.skills != detail.skills
                || previous_weapon_set != active_weapon_set
                || current.tree.hashes.as_deref().unwrap_or(&[])
                    != detail.tree.hashes.as_deref().unwrap_or(&[])
                || current.tree.jewels.as_deref().unwrap_or(&[])
                    != detail.tree.jewels.as_deref().unwrap_or(&[]);
            if changed_core {
                detail.official_panel = None;
                detail.spirit = SpiritSummary {
                    used: None,
                    max: None,
                };
            }

            let mut warnings = loaded.engine_warnings;
            let updated_xml = update_build_xml_with(
                &loaded.xml,
                &current,
                &mut detail,
                &BuildXmlPatch::from(input),
                &mut warnings,
                self.assets_dir.as_deref(),
            )?;

            let mut seen = HashSet::new();
            let mut deduped = Vec::new();
            for w in warnings {
                if seen.insert(w.clone()) {
                    deduped.push(w);
                }
            }
            let hints: Vec<String> = deduped.iter().take(5).cloned().collect();
            detail.xml_warnings = Some(deduped);

            let build = match input.mode {
                BuildSaveMode::SaveAs => {
                    self.store
                        .save(SaveBuildInput {
                            alias: detail.alias.clone(),
                            source_type: detail.source_type,
                            imported_at: iso_timestamp_from_epoch_ms((self.now)()),
                            detail: SaveBuildDetailInput::from_build_detail(&detail),
                            raw_xml: updated_xml,
                        })
                        .await?
                }
                BuildSaveMode::Overwrite => self.store.overwrite(detail, &updated_xml).await?,
            };

            Ok((BuildSaveOutput { build }, hints))
        };

        match run.await {
            Ok((output, hints)) => ok_result(
                output,
                ToolMetaInput::new(ToolMetaSource::LocalStore, self.elapsed(started_at)),
                Some(hints),
            ),
            Err(err) => failure_result(err, ToolMetaSource::LocalStore, self.elapsed(started_at)),
        }
    }

    pub async fn build_export(&self, input: &BuildExportInput) -> ToolResult<BuildExportOutput> {
        let started_at = (self.now)();
        let run = async {
            let include_raw = matches!(
                input.detail,
                Some(BuildExportDetail::Full | BuildExportDetail::Share)
            );
            let snapshot = self
                .store
                .read_snapshot(&input.build_id, include_raw)
                .await?
                .ok_or_else(|| {
                    CoreError::build_not_found(format!("buildId {} 不存在", input.build_id))
                })?;

            let (Some(detail), Some(raw)) = (snapshot.detail, snapshot.raw) else {
                return Ok((
                    BuildExportOutput {
                        build: snapshot.build,
                        bundle: None,
                        share_code: None,
                    },
                    true,
                    Some(vec![
                        "传入 detail=full 可导出角色文件，传入 detail=share 可生成角色分享码。"
                            .to_owned(),
                    ]),
                ));
            };

            let from_snapshot =
                is_wegame_source(detail.source_type) && detail.user_saved != Some(true);
            let current = if from_snapshot {
                let parsed = parse_wegame_snapshot(&raw)?;
                apply_wegame_snapshot_to_detail(&detail, parsed)
            } else {
                detail
            };
            let converted = if from_snapshot {
                Some(wegame_to_pob_xml_with(&current, self.assets_dir.as_deref())?)
            } else {
                None
            };

            let xml_warnings = match &converted {
                Some(c) => Some(c.warnings.clone()),
                None => current.xml_warnings.clone(),
            };
            let xml = match converted {
                Some(c) => c.xml,
                None => raw,
            };
            if xml.trim().is_empty() {
                return Err(CoreError::store_io("角色数据格式无法导出"));
            }

            let bundle = CharacterBundle {
                format: CHARACTER_BUNDLE_FORMAT.to_owned(),
                version: 1,
                character: bundle_character_from_detail(&current, xml_warnings),
                xml,
            };

            let output = if input.detail == Some(BuildExportDetail::Share) {
                BuildExportOutput {
                    build: snapshot.build,
                    bundle: None,
                    share_code: Some(encode_character_share(&bundle)?),
                }
            } else {
                BuildExportOutput {
                    build: snapshot.build,
                    bundle: Some(bundle),
                    share_code: None,
                }
            };
            Ok((output, false, None))
        };

        match run.await {
            Ok((output, truncated, hints)) => {
                let mut meta =
                    ToolMetaInput::new(ToolMetaSource::LocalStore, self.elapsed(started_at));
                if truncated {
                    meta.truncated = Some(true);
                }
                ok_result(output, meta, hints)
            }
            Err(err) => failure_result(err, ToolMetaSource::LocalStore, self.elapsed(started_at)),
        }
    }

    pub async fn build_select(&self, input: &BuildSelectInput) -> ToolResult<BuildSelectOutput> {
        let started_at = (self.now)();
        match self
            .store
            .select_build(input.selection, input.build_id.as_deref())
            .await
        {
            Ok(true) => ok_result(
                input.clone(),
                ToolMetaInput::new(ToolMetaSource::LocalStore, self.elapsed(started_at)),
                None,
            ),
            Ok(false) => failure_result(
                CoreError::build_not_found(format!(
                    "buildId {} 不存在",
                    input.build_id.as_deref().unwrap_or("")
                )),
                ToolMetaSource::LocalStore,
                self.elapsed(started_at),
            ),
            Err(err) => failure_result(err, ToolMetaSource::LocalStore, self.elapsed(started_at)),
        }
    }

    pub async fn build_list(&self) -> ToolResult<BuildListOutput> {
        let started_at = (self.now)();
        match self.store.get_roster().await {
            Ok(roster) => ok_result(
                BuildListOutput {
                    active_build_id: roster.active_build_id,
                    player_build_id: roster.player_build_id,
                    total_count: roster.builds.len() as u64,
                    builds: roster.builds,
                },
                ToolMetaInput::new(ToolMetaSource::LocalStore, self.elapsed(started_at)),
                None,
            ),
            Err(err) => failure_result(err, ToolMetaSource::LocalStore, self.elapsed(started_at)),
        }
    }

    pub async fn build_delete(&self, input: &BuildDeleteInput) -> ToolResult<BuildDeleteOutput> {
        let started_at = (self.now)();
        if !input.confirm {
            return failure_result(
                CoreError::invalid_input("请确认删除角色"),
                ToolMetaSource::LocalStore,
                self.elapsed(started_at),
            );
        }
        match self.store.delete_build(&input.build_id).await {
            Ok(Some(record)) => {
                let hints = if record.files_removed {
                    None
                } else {
                    Some(vec![
                        "角色已从列表移除，磁盘上的存档文件可能仍保留。".to_owned()
                    ])
                };
                ok_result(
                    record.deleted,
                    ToolMetaInput::new(ToolMetaSource::LocalStore, self.elapsed(started_at)),
                    hints,
                )
            }
            Ok(None) => failure_result(
                CoreError::build_not_found(format!("buildId {} 不存在", input.build_id)),
                ToolMetaSource::LocalStore,
                self.elapsed(started_at),
            ),
            Err(err) => failure_result(err, ToolMetaSource::LocalStore, self.elapsed(started_at)),
        }
    }

    pub async fn build_inspect(&self, input: &BuildInspectInput) -> ToolResult<BuildInspectOutput> {
        let started_at = (self.now)();
        let stored = match self.store.get_detail(&input.build_id).await {
            Ok(Some(d)) => d,
            Ok(None) => {
                return failure_result(
                    CoreError::build_not_found(format!("buildId {} 不存在", input.build_id)),
                    ToolMetaSource::LocalStore,
                    self.elapsed(started_at),
                );
            }
            Err(err) => {
                return failure_result(err, ToolMetaSource::LocalStore, self.elapsed(started_at));
            }
        };

        let refresh_skills = matches!(
            input.section,
            BuildInspectSection::Skills | BuildInspectSection::Summary
        );
        let detail = match maybe_refresh_pob_detail(&self.store, stored, refresh_skills).await {
            Ok(d) => d,
            Err(err) => {
                return failure_result(err, ToolMetaSource::LocalStore, self.elapsed(started_at));
            }
        };

        let make_base = || BuildInspectOutput {
            build_id: input.build_id.clone(),
            section: input.section,
            summary: None,
            active_weapon_set: None,
            cn_league: None,
            progress_phrase: None,
            gear: None,
            backpack: None,
            skills: None,
            tree: None,
            spirit: None,
            defense: None,
            official_panel: None,
            vulnerabilities: None,
        };

        match input.section {
            BuildInspectSection::Summary => {
                let mut active_weapon_set = detail.active_weapon_set;
                if active_weapon_set.is_none()
                    && is_wegame_source(detail.source_type)
                    && detail.user_saved != Some(true)
                {
                    if let Ok(converted) =
                        wegame_to_pob_xml_with(&detail, self.assets_dir.as_deref())
                    {
                        active_weapon_set = Some(converted.active_weapon_set);
                    }
                }
                let cn_league = if is_wegame_source(detail.source_type) {
                    detail
                        .config
                        .get("league")
                        .and_then(|raw| normalize_cn_trade_league(raw).ok())
                } else {
                    None
                };
                let progress_phrase = detail
                    .config
                    .get("progressPhrase")
                    .map(|s| s.trim().to_owned())
                    .filter(|s| !s.is_empty());

                let mut out = make_base();
                out.summary = Some(BuildSummary {
                    build_id: detail.build_id,
                    alias: detail.alias,
                    character_name: detail.character_name,
                    class_name: detail.class_name,
                    ascendancy: detail.ascendancy,
                    level: detail.level,
                    main_skill: detail.main_skill,
                    source_type: detail.source_type,
                    imported_at: detail.imported_at,
                });
                out.active_weapon_set = active_weapon_set;
                out.cn_league = cn_league;
                out.progress_phrase = progress_phrase;
                out.official_panel = detail.official_panel;

                ok_result(
                    out,
                    ToolMetaInput::new(ToolMetaSource::LocalStore, self.elapsed(started_at)),
                    None,
                )
            }
            BuildInspectSection::Gear => {
                let inspection = inspect_gear(&detail, input.slot.as_deref());
                let mut out = make_base();
                out.gear = Some(inspection.gear);
                let mut meta =
                    ToolMetaInput::new(ToolMetaSource::LocalStore, self.elapsed(started_at));
                meta.truncated = Some(inspection.truncated);
                meta.total_count = Some(inspection.total_count);
                ok_result(out, meta, Some(inspection.hints))
            }
            BuildInspectSection::Skills => {
                let total_len = detail.skills.len();
                let truncated = input.slot.as_deref() != Some("*") && total_len > SKILL_GROUP_LIMIT;
                let skills = if truncated {
                    detail.skills[..SKILL_GROUP_LIMIT].to_vec()
                } else {
                    detail.skills
                };
                let mut out = make_base();
                out.skills = Some(skills);
                let mut meta =
                    ToolMetaInput::new(ToolMetaSource::LocalStore, self.elapsed(started_at));
                meta.truncated = Some(truncated);
                meta.total_count = Some(total_len as u64);
                ok_result(out, meta, None)
            }
            BuildInspectSection::Backpack => {
                let mut out = make_base();
                out.backpack = Some(detail.backpack.unwrap_or_default());
                ok_result(
                    out,
                    ToolMetaInput::new(ToolMetaSource::LocalStore, self.elapsed(started_at)),
                    None,
                )
            }
            BuildInspectSection::Tree => {
                let mut out = make_base();
                out.tree = Some(detail.tree);
                ok_result(
                    out,
                    ToolMetaInput::new(ToolMetaSource::LocalStore, self.elapsed(started_at)),
                    None,
                )
            }
            BuildInspectSection::Spirit => {
                let mut out = make_base();
                out.spirit = Some(detail.spirit);
                let hint = if detail.official_panel.is_some() {
                    "精魂上限取自角色快照官方面板；当前已消耗精魂官方快照未提供。"
                } else {
                    "PoB2 XML 精魂 used/max 的精确解析依赖 PoB2 引擎，静态解析暂返回 null。"
                };
                ok_result(
                    out,
                    ToolMetaInput::new(ToolMetaSource::LocalStore, self.elapsed(started_at)),
                    Some(vec![hint.to_owned()]),
                )
            }
            BuildInspectSection::Defense => {
                let engine_present = (self.has_engine)();
                if engine_present {
                    if let Some(ref loader) = self.load_defense_panel {
                        match loader(input.build_id.clone()).await {
                            Ok(loaded) => {
                                let analysis = analyze_defense(AnalyzeDefenseParams {
                                    baseline: &loaded.defense,
                                    with_map_mods: None,
                                    danger_tags: &[],
                                    target_tier: 15,
                                });
                                let mut out = make_base();
                                out.defense = Some(loaded.defense);
                                out.vulnerabilities = Some(analysis.vulnerabilities);
                                out.official_panel = detail.official_panel;
                                return ok_result(
                                    out,
                                    ToolMetaInput::new(
                                        ToolMetaSource::PobEngine,
                                        self.elapsed(started_at),
                                    ),
                                    Some(loaded.hints),
                                );
                            }
                            Err(err) => {
                                if detail.official_panel.is_none() {
                                    return failure_result(
                                        err,
                                        ToolMetaSource::LocalStore,
                                        self.elapsed(started_at),
                                    );
                                }
                            }
                        }
                    }
                }

                if let Some(panel) = detail.official_panel {
                    let assessment = assess_official_panel(&panel, 15);
                    let mut hints = assessment.hints;
                    hints.push(
                        "PoB2 防御面板未就绪，当前为导入静态面板，不含 EHP/一击线。".to_owned(),
                    );
                    let mut meta =
                        ToolMetaInput::new(ToolMetaSource::LocalStore, self.elapsed(started_at));
                    if !assessment.vulnerabilities.is_empty() {
                        meta.total_count = Some(assessment.vulnerabilities.len() as u64);
                    }
                    let mut out = make_base();
                    out.official_panel = Some(panel);
                    out.vulnerabilities = Some(assessment.vulnerabilities);
                    return ok_result(out, meta, Some(hints));
                }

                let msg = if !engine_present || self.load_defense_panel.is_none() {
                    "防御面板（抗性/护甲/一击线）必须由 Headless PoB2 精确计算，当前引擎未就绪"
                } else {
                    "PoB2 防御面板不可用"
                };
                failure_result(
                    CoreError::new(ErrorCode::EngineUnavailable, msg),
                    ToolMetaSource::LocalStore,
                    self.elapsed(started_at),
                )
            }
        }
    }
}
