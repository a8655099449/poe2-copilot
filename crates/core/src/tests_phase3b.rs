use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex as StdMutex};

use poe2_contracts::{
    AgentActivityHttpInput, AgentActivityKind, AttributeKey, AttributeShortfall, BuildDeleteInput,
    BuildExportDetail, BuildExportInput, BuildImportInput, BuildImportSourceType,
    BuildInspectInput, BuildInspectSection, BuildSaveInput, BuildSaveMode, BuildSelectInput,
    BuildSelectionTarget, BuildSourceType, CharacterStats, ClipboardParseTextInput,
    ClipboardReadLatestInput, CurrencyRates, DangerSeverity, DesktopUpdate, ErrorCode,
    GearProperty, GearRequirement, GearSlot, ItemKind, ItemRarity, ItemRequirements,
    ItemShareInput, ItemShareKind, ItemShareOutput, ItemShareSnapshot, MapTextOrMods, MaxHit,
    ModKind, ParsedItem, ParsedMod, PlanCreateInput, PlanExportHtmlInput, PlanItemStatus,
    PlanSlotChangeInput, PlanUpdateItemStateInput, Realm, Recovery, Resists, RiskLevel,
    RuntimeInfo, SimCalcStatsInput, SimDiagnoseDefenseInput, SimDiffItemInput, SimDiffTreeInput,
    SimMetric, SimPreset, SimStatWeightEntry, SimStatWeightsBaseline, SimStatWeightsInput,
    SocketedRuneKind, SpiritSummary, ToolMetaSource, TradeAuthSource, TradeAuthUpdateInput,
    TradeBuildWeightedQueryInput, TradeItemAffixes, TradeItemLinkInput, TradeItemLinkKind,
    TradeRealm, TradeSearchAndRankInput, WeaponSet,
};
use poe2_pob_bridge::{
    CalcStatsRequest, CalcStatsResult, DiffItemRequest, DiffItemResult, PobEngineError,
    PobEngineStatus, StatWeightsRequest, StatWeightsResult,
};
use poe2_trade::{TradeClient, TradeClientOptions};
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

use crate::*;

fn workspace_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .canonicalize()
        .expect("workspace root")
}

fn fixture_path(rel: &str) -> PathBuf {
    workspace_root().join("fixtures").join(rel)
}

fn read_fixture(rel: &str) -> String {
    std::fs::read_to_string(fixture_path(rel))
        .unwrap_or_else(|err| panic!("failed to read fixture {rel}: {err}"))
}

struct TempDir {
    path: PathBuf,
}

impl TempDir {
    fn new(prefix: &str) -> Self {
        static COUNTER: AtomicU64 = AtomicU64::new(1);
        let id = COUNTER.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!(
            "poe2-core-p3b-{prefix}-{}-{id}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&path);
        std::fs::create_dir_all(&path).expect("create temp test dir");
        Self { path }
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.path);
    }
}

#[derive(Debug, Clone)]
#[allow(dead_code)]
enum RecordedEngineCall {
    CalcStats(CalcStatsRequest),
    DiffItem(DiffItemRequest),
    StatWeights(StatWeightsRequest),
}

struct MockPobEngine {
    calls: StdMutex<Vec<RecordedEngineCall>>,
}

impl MockPobEngine {
    fn new() -> Self {
        Self {
            calls: StdMutex::new(Vec::new()),
        }
    }

    fn recorded_calls(&self) -> Vec<RecordedEngineCall> {
        self.calls.lock().expect("lock calls").clone()
    }

    fn sample_panel(dps: f64, ehp: f64, fire_res: f64, chaos_res: f64) -> CalcStatsResult {
        CalcStatsResult {
            full_dps: Some(dps),
            ehp: Some(ehp),
            max_hit: MaxHit {
                phys: Some(6_500.0),
                fire: Some(12_000.0),
                cold: Some(12_000.0),
                lightning: Some(12_000.0),
                chaos: Some(8_000.0),
            },
            resists: Resists {
                fire: Some(fire_res),
                cold: Some(75.0),
                lightning: Some(75.0),
                chaos: Some(chaos_res),
                max_fire: Some(75.0),
                max_cold: Some(75.0),
                max_lightning: Some(75.0),
                max_chaos: Some(75.0),
                overcap: None,
            },
            spirit: SpiritSummary {
                used: Some(120),
                max: Some(180),
            },
            recovery: Recovery {
                life_per_second: Some(180.0),
                es_per_second: Some(0.0),
                life_leech_per_second: None,
                es_leech_per_second: None,
                life_on_hit: None,
                es_on_hit: None,
                es_recharge_per_second: None,
                es_recharge_delay: None,
            },
            character_stats: Some(CharacterStats {
                strength: Some(120.0),
                dexterity: Some(150.0),
                intelligence: Some(110.0),
                movement_speed: Some(30.0),
                life: Some(3_200.0),
                energy_shield: Some(400.0),
                mana: Some(900.0),
                armour: Some(5_000.0),
                physical_damage_reduction: Some(28.0),
                evasion_rating: Some(4_200.0),
                evasion_chance: Some(35.0),
                block_chance: Some(25.0),
                max_power_charges: Some(3.0),
                max_frenzy_charges: Some(3.0),
                max_endurance_charges: Some(3.0),
            }),
            combat_details: None,
            weapon_set_used: Some(WeaponSet::Set1),
            engine_warnings: None,
        }
    }
}

impl PobEngine for MockPobEngine {
    fn get_status(&self) -> EngineFuture<'_, PobEngineStatus> {
        Box::pin(async {
            PobEngineStatus {
                running: true,
                version: Some("mock-pob2-1.0".to_owned()),
                restarts: 0,
            }
        })
    }

    fn calc_stats<'a>(
        &'a self,
        request: &'a CalcStatsRequest,
    ) -> EngineFuture<'a, Result<CalcStatsResult, PobEngineError>> {
        self.calls
            .lock()
            .expect("lock calls")
            .push(RecordedEngineCall::CalcStats(request.clone()));
        let has_mods = request
            .map_mods
            .as_ref()
            .is_some_and(|mods| !mods.is_empty());
        let has_extra_node = request.build_xml.contains("99999");
        let (dps, ehp, fire) = if has_mods {
            (95_000.0, 7_200.0, 63.0)
        } else if has_extra_node {
            (115_000.0, 10_500.0, 75.0)
        } else {
            (100_000.0, 10_000.0, 75.0)
        };
        Box::pin(async move { Ok(Self::sample_panel(dps, ehp, fire, 35.0)) })
    }

    fn diff_item<'a>(
        &'a self,
        request: &'a DiffItemRequest,
    ) -> EngineFuture<'a, Result<DiffItemResult, PobEngineError>> {
        self.calls
            .lock()
            .expect("lock calls")
            .push(RecordedEngineCall::DiffItem(request.clone()));
        let broken = request.item_text.contains("BrokenReq");
        let dps_after = if request.item_text.contains("MegaRing") {
            130_000.0
        } else {
            110_000.0
        };
        let baseline = Self::sample_panel(100_000.0, 10_000.0, 75.0, 35.0);
        let candidate = Self::sample_panel(dps_after, 11_000.0, 75.0, 45.0);
        Box::pin(async move {
            Ok(DiffItemResult {
                baseline,
                candidate,
                requirement_broken: broken,
                attribute_shortfalls: if broken {
                    vec![AttributeShortfall {
                        attribute: AttributeKey::Strength,
                        required: 140,
                        actual: 100,
                    }]
                } else {
                    Vec::new()
                },
            })
        })
    }

    fn calc_stat_weights<'a>(
        &'a self,
        request: &'a StatWeightsRequest,
    ) -> EngineFuture<'a, Result<StatWeightsResult, PobEngineError>> {
        self.calls
            .lock()
            .expect("lock calls")
            .push(RecordedEngineCall::StatWeights(request.clone()));
        Box::pin(async {
            Ok(StatWeightsResult {
                baseline: SimStatWeightsBaseline {
                    full_dps: Some(100_000.0),
                    ehp: Some(10_000.0),
                },
                weights: vec![
                    SimStatWeightEntry {
                        stat: "生命".to_owned(),
                        unit: "+10 最大生命".to_owned(),
                        gain_pct: 4.5,
                        gain_value: Some(450.0),
                    },
                    SimStatWeightEntry {
                        stat: "火焰抗性".to_owned(),
                        unit: "+10% 火焰抗性".to_owned(),
                        gain_pct: 3.0,
                        gain_value: Some(300.0),
                    },
                    SimStatWeightEntry {
                        stat: "攻击速度".to_owned(),
                        unit: "攻击速度提高 5%".to_owned(),
                        gain_pct: 6.0,
                        gain_value: Some(6_000.0),
                    },
                ],
                engine_warnings: None,
            })
        })
    }

    fn dispose(&self) -> EngineFuture<'_, ()> {
        Box::pin(async {})
    }
}

#[test]
fn wegame_golden_fixture_blood_mage_97_matches_ts_output() {
    let parsed = parse_wegame_snapshot(&read_fixture("wegame/sample_blood_mage_97.json"))
        .expect("parse sample_blood_mage_97");

    assert_eq!(parsed.character_name.as_deref(), Some("脱敏血法师97"));
    assert_eq!(parsed.level, Some(97));
    assert_eq!(parsed.class_name.as_deref(), Some("Blood Mage"));
    assert_eq!(
        parsed.spirit,
        SpiritSummary {
            used: None,
            max: Some(285),
        }
    );
    let panel = &parsed.official_panel;
    assert_eq!(panel.life, Some(2747.0));
    assert_eq!(panel.energy_shield, Some(0.0));
    assert_eq!(panel.fire_resist, Some(32.0));
    assert_eq!(panel.lightning_resist, Some(-31.0));
    assert_eq!(
        parsed.config.get("progressPhrase").map(String::as_str),
        Some("异界T16")
    );
    assert_eq!(
        parsed.config.get("league").map(String::as_str),
        Some("永久")
    );

    // Gear: 11 slots, rich text cleaned, rune mods separated
    assert_eq!(parsed.gear.len(), 11);
    let helm = parsed
        .gear
        .iter()
        .find(|s| s.slot == "Helm")
        .expect("Helm");
    assert_eq!(helm.runic, None);
    assert!(helm
        .mods
        .as_deref()
        .unwrap_or(&[])
        .iter()
        .any(|m| m == "能量护盾提高 30%"));
    let helm_runes = helm.rune_mods.as_deref().unwrap_or(&[]);
    assert!(helm_runes
        .iter()
        .any(|m| m == "受到你诅咒的敌人承受的伤害提高 12%"));
    assert!(helm_runes
        .iter()
        .any(|m| m == "羁绊： 诅咒的效果范围提高 40%"));

    let weapon = parsed
        .gear
        .iter()
        .find(|s| s.slot == "Weapon")
        .expect("Weapon");
    assert!(!weapon
        .mods
        .as_deref()
        .unwrap_or(&[])
        .iter()
        .any(|m| m.contains("[Spirit|")));
    assert!(weapon
        .mods
        .as_deref()
        .unwrap_or(&[])
        .iter()
        .any(|m| m == "该装备精魂提高 75%"));

    // Skills: 10 groups, mainSkill="彗星落", skill_alias maps comet & Doedre's Undoing
    assert_eq!(parsed.skills.len(), 10);
    let trigger_group = parsed
        .skills
        .iter()
        .find(|g| g.label.as_deref() == Some("暴击时施放"))
        .expect("暴击时施放");
    assert_eq!(trigger_group.main_skill.as_deref(), Some("暴击时施放"));
    assert_eq!(trigger_group.gems.len(), 6);
    assert!(trigger_group
        .gems
        .iter()
        .find(|g| g.name == "彗星落")
        .expect("彗星落 gem")
        .support);
    assert_eq!(parsed.main_skill.as_deref(), Some("彗星落"));

    let comet = panel
        .skills_dps
        .iter()
        .find(|s| s.skill_id == "comet")
        .expect("comet dps");
    assert_eq!(comet.skill_name.as_deref(), Some("彗星落"));
    assert_eq!(comet.dps, 12_015_798.0);
    let doedre = panel
        .skills_dps
        .iter()
        .find(|s| s.skill_id == "triggered_curse_zone_hazard_explosion")
        .expect("doedre dps");
    assert_eq!(doedre.skill_name.as_deref(), Some("德瑞的毁灭"));

    let remnant_group = parsed
        .skills
        .iter()
        .find(|g| g.label.as_deref() == Some("生命残片"))
        .expect("生命残片");
    let remnant_gem = &remnant_group.gems[0];
    assert!(remnant_gem
        .icon
        .as_deref()
        .unwrap_or("")
        .contains("https://poecdn.game.qq.com/"));
    assert!(remnant_gem
        .gem_skill_icon
        .as_deref()
        .unwrap_or("")
        .contains("https://poecdn.game.qq.com/"));
    assert_eq!(remnant_gem.level_text.as_deref(), Some("20(最高等级)"));
    assert_eq!(remnant_gem.level, Some(20));
    assert!(remnant_gem
        .descriptions
        .as_deref()
        .unwrap_or(&[])
        .iter()
        .any(|l| l.contains("残片持续 8 秒")));
    assert!(!remnant_gem
        .descriptions
        .as_deref()
        .unwrap_or(&[])
        .iter()
        .any(|l| l.contains("[Remnant|")));

    // Tree & secondary jewel_data JSON
    assert_eq!(parsed.tree.allocated_node_count, Some(129));
    assert_eq!(parsed.tree.hashes.as_ref().map(Vec::len), Some(129));
    assert_eq!(parsed.tree.jewel_count, Some(6));
    let jewels = parsed.tree.jewels.as_ref().expect("jewels");
    assert_eq!(jewels.len(), 6);
    assert_eq!(jewels[0].socket_name, "珠宝插槽4");
    assert_eq!(jewels[0].jewel_name, "灾变之息");
    assert!(jewels[0].mods.iter().any(|m| m == "暴击率提高 11%"));
    assert!(!jewels[0].mods.iter().any(|m| m.contains("[Critical|")));
    assert_eq!(jewels[0].rarity, Some(2));
    assert_eq!(parsed.tree.skill_overrides.as_ref().map(Vec::len), Some(50));
    assert_eq!(parsed.tree.quest_stats.as_ref().map(Vec::len), Some(12));
    assert_eq!(parsed.tree.specialisation_count, Some(0));

    // Official panel check
    let assessment = assess_official_panel(panel, 15);
    assert_eq!(assessment.vulnerabilities.len(), 3);
    let light_v = assessment
        .vulnerabilities
        .iter()
        .find(|v| v.label.contains("闪电抗性"))
        .expect("lightning vuln");
    assert_eq!(light_v.severity, DangerSeverity::High);
    assert_eq!(light_v.metric, Some(-31.0));
}

#[test]
fn wegame_golden_fixture_martial_artist_79_matches_ts_output() {
    let parsed = parse_wegame_snapshot(&read_fixture("wegame/sample_martial_artist_79.json"))
        .expect("parse sample_martial_artist_79");

    assert_eq!(
        parsed.character_name.as_deref(),
        Some("脱敏角色_martial_artist_79")
    );
    assert_eq!(parsed.level, Some(79));
    assert_eq!(parsed.gear.len(), 14);
    assert_eq!(
        parsed.gear.iter().filter(|g| g.runic == Some(true)).count(),
        3
    );

    let body = parsed
        .gear
        .iter()
        .find(|s| s.slot == "BodyArmour")
        .expect("BodyArmour");
    assert_eq!(body.rarity, ItemRarity::Rare);
    assert_eq!(body.base_type.as_deref(), Some("符文开拓者护甲"));
    assert!(body
        .properties
        .as_deref()
        .unwrap_or(&[])
        .contains(&GearProperty {
            name: "护甲".to_owned(),
            values: vec!["235".to_owned()],
        }));
    assert!(body
        .requirements
        .as_deref()
        .unwrap_or(&[])
        .contains(&GearRequirement {
            name: "等级".to_owned(),
            value: "59".to_owned(),
        }));
    assert!(body
        .explicit_mods
        .as_deref()
        .unwrap_or(&[])
        .iter()
        .any(|m| m == "+125 生命上限"));

    let weapon = parsed
        .gear
        .iter()
        .find(|s| s.slot == "Weapon")
        .expect("Weapon");
    assert_eq!(weapon.rarity, ItemRarity::Unique);
    assert_eq!(weapon.runic, Some(true));
    let socketed = weapon.socketed_runes.as_ref().expect("socketedRunes");
    assert_eq!(socketed.len(), 2);
    assert_eq!(socketed[0].name, "高级钢铁符文");
    assert!(socketed[0]
        .mods
        .iter()
        .any(|m| m == "战斗武器: 物理伤害提高 18%"));
    assert!(weapon
        .flavour_text
        .as_deref()
        .unwrap_or("")
        .contains("\n绝不可让你的敌人获得片刻的安生。"));

    let charm = parsed
        .gear
        .iter()
        .find(|g| g.name == "落刃时刻")
        .expect("落刃时刻");
    assert_eq!(
        charm
            .flavour_text
            .as_deref()
            .unwrap_or("")
            .split('\n')
            .count(),
        3
    );

    let flasks: Vec<&GearSlot> = parsed.gear.iter().filter(|g| g.slot == "Flask").collect();
    assert_eq!(flasks.len(), 4);
    let mut flask_indices: Vec<Option<i32>> = flasks.iter().map(|f| f.slot_index).collect();
    flask_indices.sort();
    assert_eq!(flask_indices, vec![Some(0), Some(1), Some(3), Some(4)]);

    // Main skill & panel
    assert_eq!(parsed.main_skill.as_deref(), Some("终结掌"));
    let panel = &parsed.official_panel;
    assert_eq!(panel.fire_resist, Some(58.0));
    assert_eq!(panel.lightning_resist, Some(51.0));
    assert_eq!(panel.cold_resist, Some(75.0));
    assert_eq!(panel.chaos_resist, Some(49.0));
    assert_eq!(panel.movement_speed, Some(129.0));
    assert_eq!(
        panel
            .skills_dps
            .iter()
            .find(|s| s.skill_id == "hollow_form")
            .and_then(|s| s.skill_name.as_deref()),
        None
    );

    assert_eq!(parsed.tree.allocated_node_count, Some(107));
    assert_eq!(parsed.tree.hashes.as_ref().map(Vec::len), Some(107));
    assert_eq!(parsed.tree.jewel_count, Some(1));
    assert_eq!(
        parsed.tree.jewels.as_ref().map(|j| j[0].jewel_name.as_str()),
        Some("泉井之心")
    );
    assert_eq!(parsed.tree.skill_overrides.as_ref().map(Vec::len), Some(22));
    assert_eq!(parsed.tree.quest_stats.as_ref().map(Vec::len), Some(11));
    assert_eq!(
        parsed.spirit,
        SpiritSummary {
            used: None,
            max: Some(146),
        }
    );

    // Foil & socketed jewel vs gem classification
    let foil_json: Value = json!({
        "inventoryId": "Helm",
        "frameTypeId": "Foil",
        "baseType": "闪箔头盔",
        "name": "测试闪箔",
        "x": 0
    });
    let foil = parse_gear(&foil_json).expect("foil gear");
    assert_eq!(foil.rarity, ItemRarity::Unique);
    assert_eq!(foil.foil, Some(true));
    assert_eq!(foil.slot_index, Some(0));

    let socket_mix = parse_gear(&json!({
        "inventoryId": "Gloves",
        "baseType": "测试手套",
        "frameTypeId": "Rare",
        "socketedItems": [
            { "typeLine": "魔侍武士", "frameTypeId": "Gem", "frameType": 4 },
            { "typeLine": "卡迪甘的顿悟", "frameTypeId": "Currency", "frameType": 5 },
            { "typeLine": "蓝玉", "frameTypeId": "Rare", "frameType": 2, "explicitMods": ["+10 最大生命"] }
        ]
    }))
    .expect("socket mix");
    let kinds: Vec<Option<SocketedRuneKind>> = socket_mix
        .socketed_runes
        .as_ref()
        .expect("runes")
        .iter()
        .map(|r| r.kind)
        .collect();
    assert_eq!(
        kinds,
        vec![Some(SocketedRuneKind::Augment), Some(SocketedRuneKind::Jewel)]
    );
}

#[test]
fn wegame_to_pob_xml_1_0_classes_quests_doedre_and_external_dict_parity() {
    // 1. Martial artist 79 -> PoB2 XML structure & quests & configBossFaceBroken
    let parsed_monk = parse_wegame_snapshot(&read_fixture("wegame/sample_martial_artist_79.json"))
        .expect("martial artist");
    let mut monk_detail = poe2_contracts::BuildDetail {
        build_id: "build_001".to_owned(),
        alias: None,
        character_name: parsed_monk.character_name,
        class_name: parsed_monk.class_name,
        ascendancy: parsed_monk.ascendancy,
        level: parsed_monk.level,
        main_skill: parsed_monk.main_skill,
        source_type: BuildSourceType::WegameFile,
        imported_at: "2026-12-19T00:00:00.000Z".to_owned(),
        active_weapon_set: None,
        backpack: None,
        user_saved: None,
        xml_warnings: None,
        gear: parsed_monk.gear,
        skills: parsed_monk.skills,
        tree: parsed_monk.tree,
        spirit: parsed_monk.spirit,
        config: parsed_monk.config,
        official_panel: Some(parsed_monk.official_panel),
    };

    let monk_xml = wegame_to_pob_xml(&monk_detail).expect("wegame_to_pob_xml monk");
    assert!(monk_xml.xml.starts_with(r#"<?xml version="1.0" encoding="UTF-8"?>"#));
    assert!(monk_xml.xml.contains("<PathOfBuilding2>"));
    assert!(monk_xml.xml.contains(r#"className="Monk""#));
    assert!(monk_xml.xml.contains(r#"treeVersion="1_0""#));
    assert!(monk_xml
        .xml
        .contains(r#"<Input name="configBossFaceBroken" number="42"/>"#));
    assert!(monk_xml.xml.contains(
        r#"name="questAct 3Venom CryptsVenom Draught" string="30% increased Elemental Ailment Threshold""#
    ));
    assert!(monk_xml.xml.contains(
        r#"name="questAct 4Eye of HinekoraTribal Medicine" string="30% increased Global Armour, Evasion and Energy Shield""#
    ));

    // 2. 1.0 Shadow & Duelist classes/ascendancies + TrapTool ("篮式陷阱" -> "Trap")
    let class_cases: &[(&str, Option<&str>, &str, &str)] = &[
        ("Shadow", None, r#"className="Shadow""#, r#"ascendClassId="0""#),
        (
            "暗影",
            Some("潜行者"),
            r#"ascendancyInternalId="Shadow2""#,
            r#"ascendClassId="2""#,
        ),
        (
            "Shadow",
            Some("Assassin"),
            r#"ascendancyInternalId="Shadow1""#,
            r#"ascendClassId="1""#,
        ),
        ("Duelist", None, r#"className="Duelist""#, r#"ascendClassId="0""#),
        (
            "决斗者",
            Some("武器大师"),
            r#"ascendancyInternalId="Duelist1""#,
            r#"ascendClassId="1""#,
        ),
        (
            "Duelist",
            Some("骑士"),
            r#"ascendancyInternalId="Duelist2""#,
            r#"ascendClassId="2""#,
        ),
    ];
    for &(cls, asc, expected_cls, expected_asc) in class_cases {
        monk_detail.class_name = Some(cls.to_owned());
        monk_detail.ascendancy = asc.map(str::to_owned);
        let res = wegame_to_pob_xml(&monk_detail).expect("1.0 class conversion");
        assert!(res.xml.contains(expected_cls), "missing {expected_cls}");
        assert!(res.xml.contains(expected_asc), "missing {expected_asc}");
    }

    let mut trap_detail = monk_detail.clone();
    trap_detail.class_name = Some("Shadow".to_owned());
    trap_detail.ascendancy = None;
    trap_detail.gear = vec![GearSlot {
        slot: "Weapon 1 Swap".to_owned(),
        raw_text: None,
        name: "篮式陷阱".to_owned(),
        base_type: Some("篮式陷阱".to_owned()),
        rarity: ItemRarity::Normal,
        item_level: Some(1),
        corrupted: false,
        slot_index: None,
        foil: None,
        mods: None,
        runic: None,
        rune_mods: None,
        icon: None,
        properties: None,
        requirements: Some(Vec::new()),
        implicit_mods: Some(Vec::new()),
        enchant_mods: None,
        explicit_mods: Some(Vec::new()),
        flavour_text: None,
        socketed_runes: None,
    }];
    let trap_xml = wegame_to_pob_xml(&trap_detail).expect("TrapTool conversion");
    assert!(!trap_xml.warnings.iter().any(|w| w.contains("篮式陷阱")));
    assert!(trap_xml.xml.contains("Trap"));

    // 3. Doedre's Undoing ("德瑞的毁灭") main skill ordinal & embedded active gem levels
    let mut blood_raw: Value =
        serde_json::from_str(&read_fixture("wegame/sample_blood_mage_97.json"))
            .expect("blood mage json");
    blood_raw["skillsDps"]["skills_dps"][1] = json!({
        "id": "triggered_curse_zone_hazard_explosion",
        "dps": "20000000"
    });
    let parsed_blood =
        parse_wegame_snapshot(&serde_json::to_string(&blood_raw).unwrap()).expect("doedre blood");
    assert_eq!(parsed_blood.main_skill.as_deref(), Some("德瑞的毁灭"));
    let curse_index = parsed_blood
        .skills
        .iter()
        .position(|g| g.label.as_deref() == Some("元素要害"))
        .expect("元素要害 group")
        + 1;
    let blood_detail = poe2_contracts::BuildDetail {
        build_id: "wegame_doedre".to_owned(),
        alias: None,
        character_name: parsed_blood.character_name,
        class_name: parsed_blood.class_name,
        ascendancy: parsed_blood.ascendancy,
        level: parsed_blood.level,
        main_skill: parsed_blood.main_skill,
        source_type: BuildSourceType::WegameFile,
        imported_at: "2026-12-19T00:00:00.000Z".to_owned(),
        active_weapon_set: None,
        backpack: None,
        user_saved: None,
        xml_warnings: None,
        gear: parsed_blood.gear,
        skills: parsed_blood.skills,
        tree: parsed_blood.tree,
        spirit: parsed_blood.spirit,
        config: parsed_blood.config,
        official_panel: Some(parsed_blood.official_panel),
    };
    let doedre_xml = wegame_to_pob_xml(&blood_detail).expect("doedre xml");
    assert!(doedre_xml
        .xml
        .contains(&format!(r#"mainSocketGroup="{curse_index}""#)));
    assert!(doedre_xml
        .xml
        .contains(r#"label="元素要害" mainActiveSkill="2" mainActiveSkillCalcs="2""#));
    assert!(doedre_xml.xml.contains(r#"level="21" nameSpec="Comet""#));
    assert!(doedre_xml
        .xml
        .contains(r#"level="19" nameSpec="Temporal Chains""#));

    // 4. External userData/assets/dict override priority
    let tmp = TempDir::new("ext-dict");
    let ext_dict = tmp.path.join("dict");
    let repo_dict = workspace_root().join("packages/core/data/dict");
    std::fs::create_dir_all(&ext_dict).expect("mkdir dict");
    for file in [
        "classes.json",
        "items.json",
        "gems.json",
        "pob-bases.json",
        "pob-uniques.json",
        "pob-gems.json",
        "wegame-jewel-slots.json",
        "pob-runes.json",
    ] {
        std::fs::copy(repo_dict.join(file), ext_dict.join(file)).expect("copy dict file");
    }
    std::fs::write(
        ext_dict.join("pob-mod-rules.json"),
        r#"[{"cn":"自定义外置词缀 $1","enRegex":"^\\+(\\d+) to Custom External Stat$","enSample":"+10 to Custom External Stat"}]"#.as_bytes(),
    )
    .expect("write custom pob-mod-rules.json");

    let ext_loaded = load_wegame_dicts_from(Some(&tmp.path)).expect("load from external assets");
    assert!(ext_loaded.classes.classes.contains_key("Shadow"));
    let ext_mod = translate_mod_line_with("自定义外置词缀 88", Some(&tmp.path));
    assert_eq!(
        ext_mod.en.as_deref(),
        Some("+88 to Custom External Stat")
    );
}

#[tokio::test]
async fn wegame_share_fetch_two_stage_sanitizes_pii_and_records_partial_failures() {
    let calls = Arc::new(StdMutex::new(Vec::new()));
    let calls_ref = Arc::clone(&calls);
    let post_fn: SharePostFn = Arc::new(move |url, body, _timeout_ms| {
        let endpoint = url.rsplit('/').next().unwrap_or(url).to_owned();
        calls_ref
            .lock()
            .expect("lock")
            .push((endpoint.clone(), body.to_owned()));
        Box::pin(async move {
            let payload = match endpoint.as_str() {
                "GetRoleInfo" => Ok(json!({
                    "result": { "error_code": 0 },
                    "nick_name": "SECRET_NICK",
                    "share_code": "AbCdEf_12345",
                    "role": {
                        "area": 1,
                        "openid": "SECRET_OPENID_12345",
                        "account_name": "SECRET_ACCOUNT",
                        "role_id": "SECRET_ROLE_67890",
                        "last_login_time": 1700000000,
                        "name": "分享血法",
                        "class_name": "Blood Mage",
                        "level": 95,
                        "phrase": "异界T15"
                    }
                })),
                "GetPanelAttr" => Ok(json!({
                    "result": { "error_code": 0 },
                    "panel_attr": {
                        "life": 3100,
                        "fire_resist": 75,
                        "cold_resist": 75,
                        "lightning_resist": 75
                    }
                })),
                "GetEquipments" => Ok(json!({
                    "result": { "error_code": 0 },
                    "equipments": []
                })),
                "GetTalentTree" => Ok(json!({
                    "result": { "error_code": 0 },
                    "talent_tree": {
                        "hashes": [101, 202]
                    }
                })),
                "GetJewels" => Ok(json!({
                    "result": { "error_code": 0 },
                    "jewels": []
                })),
                "GetSkills" => Ok(json!({
                    "result": { "error_code": 0 },
                    "skills": []
                })),
                "GetSkillsDps" => Err("模拟技能 DPS 接口超时".to_owned()),
                other => Err(format!("unexpected endpoint {other}")),
            }?;
            Ok((200, payload.to_string()))
        })
    });

    let opts = FetchWeGameShareOptions {
        post_fn: Some(post_fn),
        timeout_ms: Some(5_000),
        now_ms: Some(1_700_000_000_000),
    };

    let snap = fetch_wegame_share_snapshot(
        "https://www.wegame.com.cn/helper/poe2/?share_code=AbCdEf_12345",
        opts,
    )
    .await
    .expect("fetch wegame share");

    assert_eq!(snap.share_code, "AbCdEf_12345");
    assert_eq!(snap.failures.len(), 1);
    assert!(snap.failures[0].contains("GetSkillsDps"));
    {
        let recorded = calls.lock().expect("lock calls");
        let detail_calls: Vec<_> = recorded
            .iter()
            .filter(|(ep, _)| ep != "GetRoleInfo")
            .collect();
        assert_eq!(detail_calls.len(), 6);
        for (ep, body) in detail_calls {
            let parsed_body: Value = serde_json::from_str(body).expect("valid detail request body");
            assert_eq!(
                parsed_body.get("share_code").and_then(Value::as_str),
                Some("AbCdEf_12345"),
                "{ep} must forward share_code"
            );
        }
    }
    assert!(!snap.text.contains("SECRET_OPENID_12345"));
    assert!(!snap.text.contains("SECRET_ROLE_67890"));
    assert!(!snap.text.contains("SECRET_NICK"));
    assert!(!snap.text.contains("SECRET_ACCOUNT"));
    assert!(!snap.text.contains("AbCdEf_12345"));

    let parsed = parse_wegame_snapshot(&snap.text).expect("parse share snapshot");
    assert_eq!(parsed.character_name.as_deref(), Some("分享血法"));
    assert_eq!(parsed.level, Some(95));
    assert_eq!(parsed.tree.hashes, Some(vec![101, 202]));
}

#[tokio::test]
async fn core_service_build_lifecycle_clipboard_share_update_activity_and_doctor() {
    let tmp = TempDir::new("core-lifecycle");
    let clip = Arc::new(StaticClipboardProvider::new(Some(read_fixture(
        "clipboard/04_waystone_t15.txt",
    ))));

    let opts = CoreServiceOptions {
        data_dir: Some(tmp.path.clone()),
        clipboard: Some(clip.clone()),
        now: Some(Arc::new(|| 1_700_000_000_000)),
        pob_engine: Some(None),
        trade_client: Some(None),
        ..Default::default()
    };
    let service = create_poe2_core_service(opts).expect("create core service");

    // 1. system_status & system_doctor without engine -> honest ENGINE_UNAVAILABLE on sim_*
    let status = service.system_status().await;
    assert!(status.ok);
    let status_data = status.data.expect("status data");
    assert_eq!(status_data.realm, Realm::Cn);
    assert!(!status_data.pob_engine_ready);
    assert_eq!(status_data.clipboard.provider.as_deref(), Some("static"));

    let doctor = service.system_doctor().await;
    assert!(doctor.ok);

    // 2. Import WeGame martial artist -> inspect summary / gear / skills / tree / spirit / defense
    let monk_path = fixture_path("wegame/sample_martial_artist_79.json")
        .to_string_lossy()
        .into_owned();
    let imported = service
        .build_import(&BuildImportInput {
            character_id: None,
            source_type: BuildImportSourceType::WegameFile,
            payload: monk_path,
            alias: Some("武僧T15".to_owned()),
            realm: Some(Realm::Cn),
        })
        .await;
    assert!(imported.ok);
    let imported_data = imported.data.expect("import data");
    assert_eq!(imported_data.build.build_id, "build_001");
    assert_eq!(imported_data.gear_count, 14);
    assert_eq!(imported_data.skill_group_count, 5);

    // Engine absent -> sim_calc_stats honestly returns ENGINE_UNAVAILABLE
    let no_eng_calc = service
        .sim_calc_stats(&SimCalcStatsInput {
            build_id: "build_001".to_owned(),
            preset: SimPreset::Mapping,
            map_mods: None,
            nodes_override: None,
            gear_override: None,
            jewels_override: None,
            skills_override: None,
            weapon_set_override: None,
        })
        .await;
    assert!(!no_eng_calc.ok);
    assert_eq!(
        no_eng_calc.error.expect("err").code,
        ErrorCode::EngineUnavailable
    );

    // build_inspect(defense) without engine uses officialPanel static assessment (source=local_store)
    let def_inspect = service
        .build_inspect(&BuildInspectInput {
            build_id: "build_001".to_owned(),
            section: BuildInspectSection::Defense,
            slot: None,
        })
        .await;
    assert!(def_inspect.ok);
    assert_eq!(def_inspect.meta.source, ToolMetaSource::LocalStore);
    let def_data = def_inspect.data.expect("defense data");
    assert!(def_data.defense.is_none());
    assert_eq!(
        def_data
            .official_panel
            .as_ref()
            .and_then(|p| p.lightning_resist),
        Some(51.0)
    );
    assert!(def_data
        .vulnerabilities
        .as_ref()
        .unwrap()
        .iter()
        .any(|v| v.code == "resist_below_cap"));

    // build_inspect(gear): summary strips mods, slot="weapon" expands full mods
    let gear_summary = service
        .build_inspect(&BuildInspectInput {
            build_id: "build_001".to_owned(),
            section: BuildInspectSection::Gear,
            slot: None,
        })
        .await
        .data
        .expect("gear summary");
    assert!(gear_summary.gear.as_ref().unwrap()[0].mods.is_none());

    let gear_weapon = service
        .build_inspect(&BuildInspectInput {
            build_id: "build_001".to_owned(),
            section: BuildInspectSection::Gear,
            slot: Some("weapon".to_owned()),
        })
        .await
        .data
        .expect("gear weapon");
    let w = &gear_weapon.gear.as_ref().unwrap()[0];
    assert_eq!(w.runic, Some(true));
    assert!(w
        .rune_mods
        .as_deref()
        .unwrap_or(&[])
        .iter()
        .any(|m| m == "物理伤害提高 36%"));

    // 3. build_export(summary / share) -> re-import character_code POE2C1- -> build_save -> select -> delete
    let exp_summary = service
        .build_export(&BuildExportInput {
            build_id: "build_001".to_owned(),
            detail: Some(BuildExportDetail::Summary),
        })
        .await;
    assert_eq!(exp_summary.meta.truncated, Some(true));

    let exp_share = service
        .build_export(&BuildExportInput {
            build_id: "build_001".to_owned(),
            detail: Some(BuildExportDetail::Share),
        })
        .await;
    assert!(exp_share.ok);
    let share_code = exp_share
        .data
        .expect("share export")
        .share_code
        .expect("POE2C1- code");
    assert!(share_code.starts_with("POE2C1-"));

    let reimported = service
        .build_import(&BuildImportInput {
            character_id: None,
            source_type: BuildImportSourceType::CharacterCode,
            payload: share_code,
            alias: Some("分享导入角色".to_owned()),
            realm: Some(Realm::Cn),
        })
        .await;
    assert!(reimported.ok);
    assert_eq!(reimported.data.unwrap().build.build_id, "build_002");

    let saved = service
        .build_save(&BuildSaveInput {
            build_id: "build_002".to_owned(),
            mode: BuildSaveMode::SaveAs,
            alias: Some("另存副本".to_owned()),
            gear: None,
            active_weapon_set: Some(WeaponSet::Set2),
            tree_hashes: Some(vec![101, 202, 303]),
            tree_jewels: None,
            skills: None,
            backpack: None,
        })
        .await;
    assert!(saved.ok);
    assert_eq!(saved.data.unwrap().build.build_id, "build_003");

    assert!(
        service
            .build_select(&BuildSelectInput {
                selection: BuildSelectionTarget::Player,
                build_id: Some("build_001".to_owned()),
            })
            .await
            .ok
    );

    let unconfirmed_del = service
        .build_delete(&BuildDeleteInput {
            build_id: "build_003".to_owned(),
            confirm: false,
        })
        .await;
    assert!(!unconfirmed_del.ok);
    assert_eq!(unconfirmed_del.error.unwrap().code, ErrorCode::InvalidInput);

    let confirmed_del = service
        .build_delete(&BuildDeleteInput {
            build_id: "build_003".to_owned(),
            confirm: true,
        })
        .await;
    assert!(confirmed_del.ok);
    assert_eq!(service.build_list().await.data.unwrap().total_count, 2);

    // 4. Clipboard read & parse
    let latest_clip = service
        .clipboard_read_latest(&ClipboardReadLatestInput {
            auto_parse: true,
            max_raw_chars: 4000,
        })
        .await;
    assert!(latest_clip.ok);
    assert_eq!(
        latest_clip.data.unwrap().item.unwrap().kind,
        ItemKind::Waystone
    );

    let pob_parsed = service
        .clipboard_parse_text(&ClipboardParseTextInput {
            raw_text: "Rarity: RARE\nDoom Ring\nGold Ring\nImplicits: 0\n+50 to maximum Life"
                .to_owned(),
            realm: Some(Realm::Cn),
        })
        .await;
    assert!(pob_parsed.ok);
    assert!(pob_parsed.data.unwrap().gear.is_some());

    // 5. Item share POE2I1- roundtrip & CN market link
    let encoded_item = service
        .item_share(&ItemShareInput {
            item: Some(ItemShareSnapshot {
                kind: ItemShareKind::Equipment,
                gear: GearSlot {
                    slot: "Ring 1".to_owned(),
                    raw_text: Some(
                        "Rarity: RARE\nUnique ID: secret-123\nNote: ~b/o 5 divine\n石之誓约\n金光戒指"
                            .to_owned(),
                    ),
                    name: "石之誓约".to_owned(),
                    base_type: Some("金光戒指".to_owned()),
                    rarity: ItemRarity::Rare,
                    item_level: Some(81),
                    corrupted: false,
                    slot_index: None,
                    foil: None,
                    mods: None,
                    runic: None,
                    rune_mods: None,
                    icon: Some("https://poecdn.game.qq.com/secret.png".to_owned()),
                    properties: None,
                    requirements: None,
                    implicit_mods: None,
                    enchant_mods: None,
                    explicit_mods: Some(vec![
                        "+95 最大生命".to_owned(),
                        "+25% 火焰抗性".to_owned(),
                    ]),
                    flavour_text: None,
                    socketed_runes: None,
                },
            }),
            code: None,
            league: None,
            affix_min_percent: None,
        })
        .await;
    assert!(encoded_item.ok);
    let ItemShareOutput::Encoded { code: item_code } = encoded_item.data.unwrap() else {
        panic!("expected encoded item share");
    };
    assert!(item_code.starts_with("POE2I1-"));

    let decoded_item = service
        .item_share(&ItemShareInput {
            item: None,
            code: Some(item_code),
            league: Some("标准".to_owned()),
            affix_min_percent: Some(80),
        })
        .await;
    assert!(decoded_item.ok);
    let ItemShareOutput::Decoded { item, market } = decoded_item.data.unwrap() else {
        panic!("expected decoded item share");
    };
    assert!(item.gear.icon.is_none());
    let raw_after = item.gear.raw_text.unwrap();
    assert!(!raw_after.contains("secret-123"));
    assert!(!raw_after.contains("~b/o"));
    let market = market.expect("market link attached");
    assert_eq!(market.league, "永久");
    assert!(market.web_url.starts_with("https://poe.game.qq.com/trade2/search/poe2/"));
    assert!(market.similar_web_url.is_some());

    // 6. AgentActivityService ring buffer + idempotency & DaemonLocation
    let reported = Arc::new(StdMutex::new(Vec::new()));
    let rep_cb = Arc::clone(&reported);
    let activity = AgentActivityService::new(Arc::new(move |u| {
        rep_cb.lock().unwrap().push(u);
    }));
    let r1 = activity.report(&AgentActivityHttpInput {
        event_id: Some("evt-1".to_owned()),
        task_id: "task-1".to_owned(),
        task: "分析配装".to_owned(),
        kind: AgentActivityKind::Progress,
        message: "正在检查抗性".to_owned(),
        client_name: Some("Codex".to_owned()),
    });
    assert!(r1.ok);
    let r1_dup = activity.report(&AgentActivityHttpInput {
        event_id: Some("evt-1".to_owned()),
        task_id: "task-1".to_owned(),
        task: "分析配装".to_owned(),
        kind: AgentActivityKind::Progress,
        message: "正在检查抗性".to_owned(),
        client_name: Some("Codex".to_owned()),
    });
    assert!(r1_dup.ok);
    assert_eq!(reported.lock().unwrap().len(), 1);
    let r1_conflict = activity.report(&AgentActivityHttpInput {
        event_id: Some("evt-1".to_owned()),
        task_id: "task-2".to_owned(),
        task: "篡改任务".to_owned(),
        kind: AgentActivityKind::Result,
        message: "不同内容".to_owned(),
        client_name: Some("Codex".to_owned()),
    });
    assert!(!r1_conflict.ok);

    write_daemon_location(
        &tmp.path,
        &RuntimeInfo {
            url: "http://127.0.0.1:18888".to_owned(),
            port: 18888,
            pid: 9999,
            data_dir: tmp.path.to_string_lossy().into_owned(),
            mcp_command: None,
            mcp_http_url: Some("http://127.0.0.1:18889/mcp".to_owned()),
            updated_at: "2026-12-19T00:00:00.000Z".to_owned(),
        },
    )
    .await
    .expect("write daemon location");
    assert_eq!(
        read_daemon_location(&tmp.path)
            .await
            .expect("read daemon location")
            .port,
        18888
    );
    clear_daemon_location(&tmp.path, Some(9999)).await;
    assert!(read_daemon_location(&tmp.path).await.is_none());

    // 7. UpdateService SHA-256 verification
    struct MockUpdateFetcher(String);
    impl UpdateFetcher for MockUpdateFetcher {
        fn fetch_latest<'a>(&'a self, _url: &'a str) -> UpdateFetchFuture<'a> {
            let body = self.0.clone();
            Box::pin(async move {
                Ok(UpdateHttpResponse {
                    status: 200,
                    body,
                })
            })
        }
    }
    let sha_a = "a".repeat(64);
    let sha_b = "b".repeat(64);
    let release_json = json!({
        "tag_name": "v0.1.20",
        "body": "## 更新说明\n- 新增 Rust 核心",
        "draft": false,
        "prerelease": false,
        "assets": [
            {
                "name": "PoE2-Copilot-Setup-0.1.20-x64.exe",
                "state": "uploaded",
                "size": 45000000,
                "digest": format!("sha256:{sha_a}")
            },
            {
                "name": "PoE2-Copilot-Update-0.1.20-x64.zip",
                "state": "uploaded",
                "size": 12000000,
                "digest": format!("sha256:{sha_b}")
            }
        ]
    });
    let mut upd_opts = UpdateServiceOptions::new("0.1.15", DEFAULT_RELEASE_REPOSITORY);
    upd_opts.fetcher = Some(Arc::new(MockUpdateFetcher(release_json.to_string())));
    upd_opts.now = Some(Arc::new(|| 1_700_000_000_000));
    let updater = UpdateService::new(upd_opts).expect("new UpdateService");
    let upd_res = updater.check(false).await;
    assert!(upd_res.ok);
    match upd_res.data.expect("update data") {
        DesktopUpdate::Available {
            latest_version,
            installer,
            bundle,
            ..
        } => {
            assert_eq!(latest_version, "0.1.20");
            assert_eq!(installer.expect("installer").sha256, sha_a);
            assert_eq!(bundle.expect("bundle").sha256, sha_b);
        }
        other => panic!("expected Available, got {other:?}"),
    }

    service.dispose().await;
}

#[tokio::test]
async fn core_service_sim_and_trade_orchestration_with_mock_engine_and_trade_server() {
    let tmp = TempDir::new("sim-trade");
    let mock_engine = Arc::new(MockPobEngine::new());

    // Spawn local mock official trade2 server
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind mock trade");
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        while let Ok((mut sock, _)) = listener.accept().await {
            tokio::spawn(async move {
                let mut buf = vec![0u8; 8192];
                let Ok(n) = sock.read(&mut buf).await else {
                    return;
                };
                if n == 0 {
                    return;
                }
                let req_str = String::from_utf8_lossy(&buf[..n]);
                let first_line = req_str.lines().next().unwrap_or("");
                let body = if first_line.contains("POST /search/") {
                    json!({
                        "id": "q_cn_001",
                        "complexity": 12,
                        "result": ["item_cheap_strong", "item_over_budget"],
                        "total": 2
                    })
                    .to_string()
                } else {
                    json!({
                        "result": [
                            {
                                "id": "item_cheap_strong",
                                "listing": {
                                    "price": { "amount": 100.0, "currency": "exalted" },
                                    "account": { "name": "sellerA", "online": { "status": "online" } }
                                },
                                "item": {
                                    "name": "MegaRing",
                                    "baseType": "金光戒指",
                                    "rarity": "Rare",
                                    "ilvl": 82,
                                    "explicitMods": ["+90 最大生命", "+25% 火焰抗性"]
                                }
                            },
                            {
                                "id": "item_over_budget",
                                "listing": {
                                    "price": { "amount": 10.0, "currency": "divine" },
                                    "account": { "name": "sellerB", "online": null }
                                },
                                "item": {
                                    "name": "ExpensiveRing",
                                    "baseType": "金光戒指",
                                    "rarity": "Rare",
                                    "ilvl": 82,
                                    "explicitMods": ["+50 最大生命"]
                                }
                            }
                        ]
                    })
                    .to_string()
                };
                let resp = format!(
                    "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\nx-rate-limit-policy: trade-search-request-limit\r\nx-rate-limit-rules: Ip\r\nx-rate-limit-ip: 8:10:60\r\nx-rate-limit-ip-state: 1:10:0\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = sock.write_all(resp.as_bytes()).await;
                let _ = sock.shutdown().await;
            });
        }
    });

    let trade_client = Arc::new(TradeClient::new(TradeClientOptions {
        realm: TradeRealm::Cn,
        poe_session_id: Some("a1b2c3d4e5f60718293a4b5c6d7e8f90".to_owned()),
        base_url: Some(format!("http://127.0.0.1:{port}")),
        limiter: None,
    }));

    let opts = CoreServiceOptions {
        data_dir: Some(tmp.path.clone()),
        clipboard: Some(Arc::new(StaticClipboardProvider::new(None))),
        now: Some(Arc::new(|| 1_700_000_000_000)),
        pob_engine: Some(Some(mock_engine.clone() as Arc<dyn PobEngine>)),
        trade_client: Some(Some(trade_client)),
        ..Default::default()
    };
    let service = create_poe2_core_service(opts).expect("create service with engine");

    // Import WeGame Martial Artist 79
    let imported = service
        .build_import(&BuildImportInput {
            character_id: None,
            source_type: BuildImportSourceType::WegameFile,
            payload: fixture_path("wegame/sample_martial_artist_79.json")
                .to_string_lossy()
                .into_owned(),
            alias: Some("武僧".to_owned()),
            realm: Some(Realm::Cn),
        })
        .await;
    let build_id = imported.data.unwrap().build.build_id;

    // 1. sim_calc_stats & sim_diagnose_defense (with T15 waystone text) & sim_stat_weights & sim_diff_tree
    let calc = service
        .sim_calc_stats(&SimCalcStatsInput {
            build_id: build_id.clone(),
            preset: SimPreset::Mapping,
            map_mods: Some(vec!["-12% maximum Player Resistances".to_owned()]),
            nodes_override: None,
            gear_override: None,
            jewels_override: None,
            skills_override: None,
            weapon_set_override: None,
        })
        .await;
    assert!(calc.ok);
    assert_eq!(calc.meta.source, ToolMetaSource::PobEngine);
    assert_eq!(calc.data.unwrap().full_dps, Some(95_000.0));

    let diag = service
        .sim_diagnose_defense(&SimDiagnoseDefenseInput {
            build_id: build_id.clone(),
            map_text_or_mods: Some(MapTextOrMods::Text(read_fixture(
                "clipboard/04_waystone_t15.txt",
            ))),
            target_tier: 15,
        })
        .await;
    assert!(diag.ok);
    let diag_data = diag.data.unwrap();
    assert_eq!(diag_data.risk_level, RiskLevel::Critical);
    assert_eq!(diag_data.waystone_danger_score, 18.0);
    assert!(diag_data.with_map_mods.is_some());

    let weights = service
        .sim_stat_weights(&SimStatWeightsInput {
            build_id: build_id.clone(),
            metric: SimMetric::Balanced,
            top_n: 2,
        })
        .await;
    assert!(weights.ok);
    assert_eq!(weights.meta.truncated, Some(true));
    assert_eq!(weights.data.unwrap().weights.len(), 2);

    let tree_diff = service
        .sim_diff_tree(&SimDiffTreeInput {
            build_id: build_id.clone(),
            preset: SimPreset::Mapping,
            nodes: None,
            add_nodes: Some(vec![99999]),
            remove_nodes: None,
            map_mods: None,
        })
        .await;
    assert!(tree_diff.ok);
    let td = tree_diff.data.unwrap();
    assert_eq!(td.net_node_delta, 1);
    assert_eq!(td.dps_delta_pct, Some(15.0));

    // 2. sim_diff_item translates CN candidate jewel & equipment into PoB2 EN text
    let jewel_clip = "物品类别: 珠宝\n稀有度: 稀有\n测试珠宝\n红宝石\n--------\n物品等级: 81\n--------\n+10% 混沌抗性";
    let jewel_diff = service
        .sim_diff_item(&SimDiffItemInput {
            build_id: build_id.clone(),
            slot: "插槽 32763".to_owned(),
            item_text: Some(jewel_clip.to_owned()),
            item: None,
            preset: SimPreset::Mapping,
        })
        .await;
    assert!(jewel_diff.ok);

    let cn_ring = ParsedItem {
        realm: Realm::Cn,
        kind: ItemKind::Equipment,
        item_class: Some("戒指".to_owned()),
        name: "石之誓约".to_owned(),
        base_type: Some("金光戒指".to_owned()),
        rarity: ItemRarity::Rare,
        item_level: Some(81),
        quality: None,
        requirements: Some(ItemRequirements {
            level: Some(59),
            strength: None,
            dexterity: None,
            intelligence: None,
        }),
        sockets: Vec::new(),
        runes: Vec::new(),
        soul_cores: Vec::new(),
        corrupted: false,
        implicit_mods: vec![ParsedMod {
            text: "物品稀有度提高 12%".to_owned(),
            kind: ModKind::Implicit,
            value: None,
        }],
        explicit_mods: vec![
            ParsedMod {
                text: "+95 最大生命".to_owned(),
                kind: ModKind::Explicit,
                value: None,
            },
            ParsedMod {
                text: "增加 20% 火焰抗性".to_owned(),
                kind: ModKind::Explicit,
                value: None,
            },
        ],
        flavour_text: None,
        waystone: None,
        gem: None,
        raw_text: None,
    };
    let ring_diff = service
        .sim_diff_item(&SimDiffItemInput {
            build_id: build_id.clone(),
            slot: "Ring 1".to_owned(),
            item_text: None,
            item: Some(cn_ring),
            preset: SimPreset::Mapping,
        })
        .await;
    assert!(ring_diff.ok);

    let calls = mock_engine.recorded_calls();
    let diff_calls: Vec<&DiffItemRequest> = calls
        .iter()
        .filter_map(|c| match c {
            RecordedEngineCall::DiffItem(r) => Some(r),
            _ => None,
        })
        .collect();
    assert_eq!(diff_calls[0].slot, "Jewel 32763");
    assert!(diff_calls[0].item_text.contains("Ruby"));
    assert!(diff_calls[0].item_text.contains("+10% to Chaos Resistance"));
    assert!(diff_calls[1].item_text.contains("Gold Ring"));
    assert!(diff_calls[1].item_text.contains("+20% to Fire Resistance"));

    // 3. trade_build_weighted_query & trade_search_and_rank (cross-currency divine budget + PoB2 ranking)
    let wq = service
        .trade_build_weighted_query(&TradeBuildWeightedQueryInput {
            build_id: build_id.clone(),
            slot: "Ring 1".to_owned(),
            league: "瓦尔克拉斯征服者".to_owned(),
            realm: TradeRealm::Cn,
            max_price_div: Some(2.0),
            top_n: 5,
            stat_id_overrides: None,
        })
        .await;
    assert!(wq.ok);
    let wq_data = wq.data.unwrap();
    assert!(!wq_data.degraded);
    assert_eq!(wq_data.search_id.as_deref(), Some("q_cn_001"));

    let ranked = service
        .trade_search_and_rank(&TradeSearchAndRankInput {
            currency_rates: Some(CurrencyRates {
                exalted_per_divine: Some(100.0),
                chaos_per_divine: None,
            }),
            build_id: build_id.clone(),
            slot: "Ring 1".to_owned(),
            league: "瓦尔克拉斯征服者".to_owned(),
            realm: TradeRealm::Cn,
            max_price_div: Some(2.0),
            limit: 10,
            preset: SimPreset::Mapping,
            top_n: 5,
            stat_id_overrides: None,
        })
        .await;
    assert!(ranked.ok);
    let ranked_data = ranked.data.unwrap();
    assert_eq!(ranked_data.fetched_count, 2);
    // item_over_budget (10 div > 2 div) is filtered out; item_cheap_strong (100 ex = 1 div) is ranked #1
    assert_eq!(ranked_data.ranked.len(), 1);
    assert_eq!(ranked_data.ranked[0].id, "item_cheap_strong");
    assert_eq!(ranked_data.ranked[0].price_div, Some(1.0));
    assert_eq!(ranked_data.ranked[0].dps_delta_pct, Some(30.0));
    assert!(ranked_data.ranked[0].score.unwrap() > 0.0);

    // 4. trade_auth_status / set / clear never leak raw POESESSID or POETOKEN (supports cURL!)
    let secret_sid = "f0e1d2c3b4a5968778695a4b3c2d1e0f";
    let secret_tok = "tok_secret_9876543210abcdef";
    let set_res = service
        .trade_auth_set(&TradeAuthUpdateInput {
            poe_session_id: None,
            cookie_input: Some(format!(
                "curl 'https://poe.game.qq.com/api/trade2/search/poe2/%E6%B0%B8%E4%B9%85' -H 'Cookie: POESESSID={secret_sid}; POETOKEN={secret_tok}; _ga=GA1.2.999'"
            )),
        })
        .await;
    assert!(set_res.ok);
    let set_json = serde_json::to_string(&set_res).unwrap();
    assert!(!set_json.contains(secret_sid));
    assert!(!set_json.contains(secret_tok));
    let auth_data = set_res.data.unwrap();
    assert!(auth_data.configured);
    assert_eq!(auth_data.source, TradeAuthSource::Saved);
    assert_eq!(auth_data.masked_hint.as_deref(), Some("f0****1e0f"));
    assert_eq!(auth_data.has_token, Some(true));

    // 4b. UpgradePlan CRUD + offline HTML export never leaks secrets
    let created_plan = service
        .plan_create(&PlanCreateInput {
            plan_id: None,
            build_id: build_id.clone(),
            title: "百崇高抗性补齐方案".to_owned(),
            summary: Some("补齐火抗与最大生命".to_owned()),
            budget_label: Some("100 崇高石".to_owned()),
            slot_changes: vec![PlanSlotChangeInput {
                slot: "Ring 1".to_owned(),
                new_item: GearSlot {
                    slot: "Ring 1".to_owned(),
                    raw_text: None,
                    name: "炎心指环".to_owned(),
                    base_type: Some("红玉戒指".to_owned()),
                    rarity: ItemRarity::Rare,
                    item_level: Some(80),
                    corrupted: false,
                    slot_index: None,
                    foil: None,
                    mods: None,
                    runic: None,
                    rune_mods: None,
                    icon: None,
                    properties: None,
                    requirements: None,
                    implicit_mods: Some(vec!["+28% 火焰抗性".to_owned()]),
                    enchant_mods: None,
                    explicit_mods: Some(vec![
                        "+112 最大生命".to_owned(),
                        "+35% 闪电抗性".to_owned(),
                    ]),
                    flavour_text: None,
                    socketed_runes: None,
                },
                replaced_item: None,
                price_label: Some("80 崇高石".to_owned()),
                seller: Some("ExileSeller#1234".to_owned()),
                trade_url: Some("https://poe.game.qq.com/trade2/search/poe2/%E6%B0%B8%E4%B9%85".to_owned()),
                tier_note: Some("T1 生命 + 高电抗".to_owned()),
                status: Some(PlanItemStatus::Pending),
                backups: None,
            }],
            tree_nodes_override: None,
            anoint_recommendation: Some("雷霆之击".to_owned()),
            notes: Some(vec!["优先买戒指补满电抗".to_owned()]),
            preset: Some(SimPreset::Mapping),
        })
        .await;
    assert!(created_plan.ok);
    let plan_obj = created_plan.data.unwrap().plan;
    assert!(plan_obj.before_stats.is_some());
    assert!(plan_obj.after_stats.is_some());

    let html_export_path = tmp.path.join("test-plan-export.html");
    let exported_html = service
        .plan_export_html(&PlanExportHtmlInput {
            plan_id: Some(plan_obj.plan_id.clone()),
            build_id: None,
            output_path: Some(html_export_path.to_string_lossy().into_owned()),
            embed_tree: Some(true),
        })
        .await;
    assert!(exported_html.ok);
    let html_content = tokio::fs::read_to_string(&html_export_path).await.unwrap();
    assert!(html_content.contains("百崇高抗性补齐方案"));
    assert!(!html_content.contains(secret_sid));
    assert!(!html_content.contains(secret_tok));
    assert!(!html_content.contains("POESESSID"));

    let updated_state = service
        .plan_update_item_state(&PlanUpdateItemStateInput {
            plan_id: plan_obj.plan_id.clone(),
            slot: "Ring 1".to_owned(),
            status: PlanItemStatus::Bought,
        })
        .await;
    assert!(updated_state.ok);
    assert_eq!(
        updated_state.data.unwrap().plan.slot_changes[0].status,
        PlanItemStatus::Bought
    );

    let cleared = service.trade_auth_clear().await;
    assert!(cleared.ok);
    assert!(!cleared.data.unwrap().configured);

    // 5. trade_item_link builds CN base / listing / similar URLs
    let link = service
        .trade_item_link(&TradeItemLinkInput {
            league: "瓦尔克拉斯征服者".to_owned(),
            kind: TradeItemLinkKind::Equipment,
            name: Some("石之誓约".to_owned()),
            base_type: Some("金光戒指".to_owned()),
            rarity: ItemRarity::Rare,
            affixes: Some(TradeItemAffixes {
                implicit_mods: None,
                explicit_mods: Some(vec!["+100 最大生命".to_owned()]),
                enchant_mods: None,
                rune_mods: None,
                mods: None,
            }),
            affix_min_percent: 80,
        })
        .await;
    assert!(link.ok);
    let link_data = link.data.unwrap();
    assert!(link_data.listing_web_url.is_some());
    assert!(link_data.similar_web_url.is_some());
    assert!(link_data.base_web_url.is_some());

    // 6. trade_item_link resolves (区域) local vs global, flat damage ranges, duplicates, and negated reduced mods
    let dagger_link = service
        .trade_item_link(&TradeItemLinkInput {
            league: "瓦尔克拉斯征服者".to_owned(),
            kind: TradeItemLinkKind::Equipment,
            name: None,
            base_type: Some("五指短剑".to_owned()),
            rarity: ItemRarity::Rare,
            affixes: Some(TradeItemAffixes {
                implicit_mods: None,
                explicit_mods: Some(vec![
                    "攻击速度提高 15%".to_owned(),
                    "+112 命中值".to_owned(),
                    "附加 19 - 41 物理伤害".to_owned(),
                    "暴击率提高 20%".to_owned(),
                ]),
                enchant_mods: None,
                rune_mods: None,
                mods: None,
            }),
            affix_min_percent: 80,
        })
        .await;
    assert!(dagger_link.ok);
    let dagger_json = serde_json::to_value(&dagger_link.data.unwrap().query.stats).unwrap();
    assert_eq!(dagger_json[0]["filters"][0]["id"], "explicit.stat_210067635");
    assert_eq!(dagger_json[0]["filters"][0]["value"]["min"], 12.0);
    assert_eq!(dagger_json[0]["filters"][1]["id"], "explicit.stat_691932474");
    assert_eq!(dagger_json[0]["filters"][1]["value"]["min"], 89.0);
    assert_eq!(dagger_json[0]["filters"][2]["id"], "explicit.stat_1940865751");
    assert_eq!(dagger_json[0]["filters"][2]["value"]["min"], 24.0);
    assert_eq!(dagger_json[0]["filters"][3]["id"], "explicit.stat_587431675");
    assert_eq!(dagger_json[0]["filters"][3]["value"]["min"], 16.0);

    let armour_link = service
        .trade_item_link(&TradeItemLinkInput {
            league: "瓦尔克拉斯征服者".to_owned(),
            kind: TradeItemLinkKind::Equipment,
            name: None,
            base_type: Some("疾行者背心".to_owned()),
            rarity: ItemRarity::Rare,
            affixes: Some(TradeItemAffixes {
                implicit_mods: None,
                explicit_mods: Some(vec![
                    "+137 点闪避值".to_owned(),
                    "闪避值提高 32%".to_owned(),
                    "+52 精魂".to_owned(),
                    "属性需求降低 20%".to_owned(),
                ]),
                enchant_mods: None,
                rune_mods: None,
                mods: None,
            }),
            affix_min_percent: 80,
        })
        .await;
    assert!(armour_link.ok);
    let armour_json = serde_json::to_value(&armour_link.data.unwrap().query.stats).unwrap();
    assert_eq!(armour_json[0]["filters"][0]["id"], "explicit.stat_53045048");
    assert_eq!(armour_json[0]["filters"][1]["id"], "explicit.stat_124859000");
    assert_eq!(armour_json[0]["filters"][2]["id"], "explicit.stat_3981240776");
    assert_eq!(armour_json[0]["filters"][3]["id"], "explicit.stat_3639275092");
    assert_eq!(armour_json[0]["filters"][3]["value"]["max"], -16.0);

    let _ = BTreeMap::<String, String>::new();
    let _ = HashMap::<String, String>::new();
    service.dispose().await;
}
