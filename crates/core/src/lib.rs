pub mod clipboard;
pub mod errors;
pub mod parsers;
pub mod service;
pub mod store;
pub mod util;

pub use clipboard::{
    create_default_clipboard_provider, ClipboardFuture, ClipboardProvider, StaticClipboardProvider,
    WindowsClipboardProvider,
};
pub use errors::{build_tool_error, failure_result, CoreError, CoreResult};
pub use parsers::cn_clipboard::{
    compute_danger_score, looks_like_cn_clipboard_text, match_danger_tags, parse_cn_clipboard_text,
};
pub use parsers::pob2::{
    apply_build_save_overrides, decode_pob_code, encode_character_share, encode_pob_code,
    has_ring_reflection_mod, parse_character_bundle, parse_pob_item_text, parse_pob_xml,
    refresh_pob_gear_display, restore_kalandra_ring_mods, slot_name_of, unpack_character_share,
    update_build_xml, update_build_xml_with, BuildXmlPatch, ParsedPobBuild,
};
pub use parsers::poe_ninja::{
    extract_poe_ninja_character_json, extract_poe_ninja_page_state, fetch_poe_ninja_character,
    identity as poe_ninja_identity, parse_board as parse_poe_ninja_board,
    parse_dictionary as parse_poe_ninja_dictionary, parse_poe_ninja_character_url, read_ninja_file,
    scan_archive as scan_poe_ninja_archive, select_character as select_poe_ninja_character,
    Archive as PoeNinjaArchive, Board as PoeNinjaBoard, NinjaCharacterRecord, NinjaDetail,
    NinjaDictionary, NinjaRow, NinjaSearch, NinjaService, PoeNinjaCharacterTarget,
    PoeNinjaExtractResult, PoeNinjaFetchResult, PoeNinjaPageState,
};
pub use parsers::wegame::{
    alias_candidates, clean_flavour_text, clean_mod_text, extract_share_code,
    fetch_wegame_share_snapshot, parse_gear, parse_gear_list, parse_gear_record,
    parse_official_panel, parse_skills, parse_tree, parse_wegame_snapshot, pick_main_skill,
    resolve_skill_cn_name, strip_rich_text, FetchWeGameShareOptions, ParsedSkillsResult,
    ParsedWeGameBuild, SharePostFn, SharePostFuture, WeGameShareSnapshot, WEGAME_PROFILE_API,
    WEGAME_SNAPSHOT_SCHEMA,
};
pub use service::*;
pub use store::{
    clear_daemon_location, create_tar_gz_buffer, daemon_location_path, default_data_dir,
    extract_tar_gz_buffer, read_daemon_location, sanitize_archive_entry_path, sha256_hex,
    write_daemon_location, AssetFetchFuture, AssetFetchResponse, AssetFetcher, AssetManager,
    AssetManagerOptions, BuildFiles, BuildSnapshot, BuildStore, BundledPacksProbe,
    DeletedBuildRecord, ExtractedTarStats, ImportArchiveOptions, ProgressCallback,
    ReqwestAssetFetcher, SaveBuildDetailInput, SaveBuildInput, StoredIndex, TarFileEntry,
    TradeAuthStore,
};

#[cfg(test)]
mod tests_phase3b;

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::{Arc, Mutex as StdMutex};

    use poe2_contracts::{
        AssetManifest, AssetPackId, AssetPackManifestEntry, AssetPackSource, AssetPackState,
        BackpackItem, BackpackItemKind, BackpackItemSource, BuildDetail, BuildSaveInput,
        BuildSaveMode, BuildSelectionTarget, BuildSourceType, CharacterBundle,
        CharacterBundleCharacter,
        DangerTagCode, ErrorCode, GearProperty, GearSlot, ItemKind, ItemRarity, ModKind,
        NinjaAnalyzeMetaInput, NinjaAnalyzeSection, NinjaFrequencyId, NinjaGroupScope,
        NinjaImportHarInput, NinjaNameSource, Realm, SkillGem, SkillGroup, SpiritSummary,
        ToolMetaSource, TreeJewel, TreeSummary, WeaponSet, CHARACTER_BUNDLE_FORMAT,
    };

    use super::*;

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

    struct TempTestDir {
        path: PathBuf,
    }

    impl TempTestDir {
        fn new(prefix: &str) -> Self {
            static COUNTER: AtomicU64 = AtomicU64::new(1);
            let id = COUNTER.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!(
                "poe2-core-test-{prefix}-{}-{id}",
                std::process::id()
            ));
            let _ = std::fs::remove_dir_all(&path);
            std::fs::create_dir_all(&path).expect("create temp test dir");
            Self { path }
        }
    }

    impl Drop for TempTestDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.path);
        }
    }

    fn sample_save_detail(character_name: &str) -> SaveBuildDetailInput {
        SaveBuildDetailInput {
            character_name: Some(character_name.to_owned()),
            class_name: Some("游侠".to_owned()),
            ascendancy: Some("寻路者".to_owned()),
            level: Some(90),
            main_skill: Some("闪电箭".to_owned()),
            active_weapon_set: Some(WeaponSet::Set1),
            backpack: None,
            user_saved: None,
            xml_warnings: None,
            gear: vec![GearSlot {
                slot: "Weapon 1".to_owned(),
                raw_text: Some(
                    "Rarity: RARE\nDoom Bow\nShort Bow\nImplicits: 0\n+10 to maximum Life"
                        .to_owned(),
                ),
                name: "Doom Bow".to_owned(),
                base_type: Some("Short Bow".to_owned()),
                rarity: ItemRarity::Rare,
                item_level: Some(80),
                corrupted: false,
                slot_index: None,
                foil: None,
                mods: Some(vec!["+10 to maximum Life".to_owned()]),
                runic: None,
                rune_mods: None,
                icon: None,
                properties: None,
                requirements: None,
                implicit_mods: None,
                enchant_mods: None,
                explicit_mods: Some(vec!["+10 to maximum Life".to_owned()]),
                flavour_text: None,
                socketed_runes: None,
            }],
            skills: vec![SkillGroup {
                label: Some("主技能".to_owned()),
                enabled: true,
                main_skill: Some("闪电箭".to_owned()),
                gems: vec![SkillGem {
                    name: "闪电箭".to_owned(),
                    gem_id: None,
                    level: Some(20),
                    quality: Some(20),
                    support: false,
                    enabled: true,
                    corrupted: None,
                    icon: None,
                    gem_skill_icon: None,
                    level_text: None,
                    descriptions: None,
                }],
                is_main: Some(true),
                pob_index: Some(1),
                source: None,
                slot: None,
            }],
            tree: TreeSummary {
                allocated_node_count: Some(2),
                keystone_count: None,
                mastery_effect_count: None,
                hashes: Some(vec![101, 202]),
                weapon_set1_hashes: None,
                weapon_set2_hashes: None,
                jewel_count: None,
                jewels: None,
                skill_overrides: None,
                quest_stats: None,
                specialisation_count: None,
            },
            spirit: SpiritSummary {
                used: None,
                max: None,
            },
            config: BTreeMap::from([("banditChoice".to_owned(), "None".to_owned())]),
            official_panel: None,
        }
    }

    #[test]
    fn core_error_maps_to_standard_tool_result_catalog() {
        let err = CoreError::clipboard_parse("不是 PoE2 物品");
        let res: poe2_contracts::ToolResult<()> =
            failure_result(err, ToolMetaSource::StaticParser, 12.4);
        assert!(!res.ok);
        assert_eq!(res.meta.duration_ms, 12);
        let tool_err = res.error.expect("error payload");
        assert_eq!(tool_err.code, ErrorCode::ClipboardNotPoe2Item);
        assert!(!tool_err.retryable);
        assert!(tool_err.suggested_next_action.is_some());
    }

    #[tokio::test]
    async fn build_store_allocates_short_ids_persists_and_reloads_compatibly() {
        let tmp = TempTestDir::new("build-store");
        let store = BuildStore::new(&tmp.path);

        let first = store
            .save(SaveBuildInput {
                alias: None,
                source_type: BuildSourceType::RawXml,
                imported_at: "2026-12-08T00:00:00.000Z".to_owned(),
                detail: sample_save_detail("测试角色"),
                raw_xml: "<PathOfBuilding />".to_owned(),
            })
            .await
            .expect("save first build");
        assert_eq!(first.build_id, "build_001");
        assert_eq!(
            store.get_active_build_id().await.expect("active id"),
            Some("build_001".to_owned())
        );

        let reloaded = BuildStore::new(&tmp.path);
        let list = reloaded.list().await.expect("list builds");
        assert_eq!(list.len(), 1);
        assert!(reloaded
            .get_detail("build_001")
            .await
            .expect("detail")
            .is_some());
        assert_eq!(
            reloaded.read_raw_xml("build_001").await.expect("raw xml"),
            Some("<PathOfBuilding />".to_owned())
        );

        let second = reloaded
            .save(SaveBuildInput {
                alias: Some("二号".to_owned()),
                source_type: BuildSourceType::PobCode,
                imported_at: "2026-12-08T01:00:00.000Z".to_owned(),
                detail: sample_save_detail("第二角色"),
                raw_xml: "<PathOfBuilding />".to_owned(),
            })
            .await
            .expect("save second build");
        assert_eq!(second.build_id, "build_002");
        assert_eq!(
            reloaded.get_active_build_id().await.expect("active id 2"),
            Some("build_002".to_owned())
        );

        // Player selection & non-reuse of deleted build IDs
        assert!(reloaded
            .select_build(BuildSelectionTarget::Player, Some("build_001"))
            .await
            .expect("select player"));
        assert!(!reloaded
            .select_build(BuildSelectionTarget::Player, Some("build_999"))
            .await
            .expect("missing build returns false"));

        let deleted = reloaded
            .delete_build("build_002")
            .await
            .expect("delete build_002")
            .expect("deleted record");
        assert!(deleted.files_removed);
        assert_eq!(
            deleted.deleted.active_build_id,
            Some("build_001".to_owned())
        );

        let third = reloaded
            .save(SaveBuildInput {
                alias: Some("三号".to_owned()),
                source_type: BuildSourceType::RawXml,
                imported_at: "2026-12-08T02:00:00.000Z".to_owned(),
                detail: sample_save_detail("第三角色"),
                raw_xml: "<PathOfBuilding />".to_owned(),
            })
            .await
            .expect("save third build");
        assert_eq!(third.build_id, "build_003");

        // Overwrite & userSaved guard on update_detail
        let mut d1 = reloaded
            .get_detail("build_001")
            .await
            .expect("read d1")
            .expect("d1 exists");
        d1.alias = Some("手动保存".to_owned());
        d1.user_saved = Some(true);
        reloaded
            .overwrite(d1.clone(), "<PathOfBuilding><Build level=\"95\"/></PathOfBuilding>")
            .await
            .expect("overwrite d1");

        let mut stale_auto_refresh = d1.clone();
        stale_auto_refresh.user_saved = None;
        stale_auto_refresh.level = Some(1);
        reloaded
            .update_detail(&stale_auto_refresh)
            .await
            .expect("guarded update_detail");
        let after_guard = reloaded
            .get_detail("build_001")
            .await
            .expect("read after guard")
            .expect("exists");
        assert_eq!(after_guard.level, Some(90));
    }

    #[tokio::test]
    async fn trade_auth_store_normalizes_persists_and_clears_session_safely() {
        let tmp = TempTestDir::new("trade-auth");
        let store = TradeAuthStore::new(&tmp.path);
        assert_eq!(store.read_cn_session().await, None);

        let valid_sid = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
        store
            .write_cn_session(&format!("POESESSID={valid_sid}; Path=/"))
            .await
            .expect("write session");
        assert_eq!(store.read_cn_session().await.as_deref(), Some(valid_sid));

        let invalid = store
            .write_cn_session("not a valid session")
            .await
            .expect_err("invalid session must fail");
        assert_eq!(invalid.code, ErrorCode::InvalidInput);
        assert!(!invalid.message.contains("not a valid session"));

        store.clear_cn_session().await.expect("clear session");
        assert_eq!(store.read_cn_session().await, None);
    }

    struct MockAssetFetcher {
        manifest_json: Vec<u8>,
        archive: Vec<u8>,
        split_at: usize,
        seen_ranges: Arc<StdMutex<Vec<String>>>,
    }

    impl AssetFetcher for MockAssetFetcher {
        fn fetch<'a>(
            &'a self,
            url: &'a str,
            headers: &'a BTreeMap<String, String>,
        ) -> AssetFetchFuture<'a> {
            Box::pin(async move {
                if url.ends_with("asset-manifest.json") {
                    return Ok(AssetFetchResponse {
                        status: 200,
                        content_length: Some(self.manifest_json.len() as u64),
                        body: self.manifest_json.clone(),
                    });
                }
                if url.starts_with("https://primary.invalid/") {
                    return Err("connect ETIMEDOUT".to_owned());
                }
                let range_hdr = headers
                    .iter()
                    .find(|(k, _)| k.eq_ignore_ascii_case("range"))
                    .map(|(_, v)| v.clone());
                if let Some(ref r) = range_hdr {
                    self.seen_ranges.lock().expect("lock ranges").push(r.clone());
                    if r == &format!("bytes={}-", self.split_at) {
                        let tail = self.archive[self.split_at..].to_vec();
                        return Ok(AssetFetchResponse {
                            status: 206,
                            content_length: Some(tail.len() as u64),
                            body: tail,
                        });
                    }
                }
                Ok(AssetFetchResponse {
                    status: 200,
                    content_length: Some(self.archive.len() as u64),
                    body: self.archive.clone(),
                })
            })
        }
    }

    #[tokio::test]
    async fn tar_archive_and_asset_manager_resume_verify_and_import_offline() {
        let tmp = TempTestDir::new("asset-manager");

        // 1. tar pack/unpack & path traversal rejection
        let archive = create_tar_gz_buffer(&[
            TarFileEntry::new("wegame_tree.json", br#"{"nodes":{}}"#.to_vec()),
            TarFileEntry::new("nested/wegame_sprites.json", b"{}".to_vec()),
        ])
        .expect("create tar.gz");
        let unpacked_dir = tmp.path.join("unpacked");
        let stats = extract_tar_gz_buffer(&archive, &unpacked_dir).expect("extract tar.gz");
        assert_eq!(stats.file_count, 2);
        assert_eq!(
            std::fs::read_to_string(unpacked_dir.join("nested/wegame_sprites.json"))
                .expect("read unpacked"),
            "{}"
        );

        let traversal = create_tar_gz_buffer(&[TarFileEntry::new("../escape.txt", b"pwn".to_vec())])
            .expect_err("traversal must fail");
        assert!(traversal.message.contains("路径穿越"));

        // 2. Primary -> mirror fallback + HTTP Range 206 resume + SHA-256 verification
        let digest = sha256_hex(&archive);
        let manifest = AssetManifest {
            schema_version: "1.0".to_owned(),
            generated_at: "2026-12-18T00:00:00.000Z".to_owned(),
            packs: vec![AssetPackManifestEntry {
                pack_id: AssetPackId::PackTree,
                version: "0.1.16".to_owned(),
                url: "https://primary.invalid/poe2-pack-tree-0.1.16.tar.gz".to_owned(),
                mirror_urls: Some(vec![
                    "https://mirror.local/poe2-pack-tree-0.1.16.tar.gz".to_owned()
                ]),
                size: archive.len() as u64,
                sha256: digest.clone(),
                extract_dir: "tree".to_owned(),
                min_app_version: "0.1.16".to_owned(),
            }],
        };

        let staging_dir = tmp.path.join("assets").join(".staging");
        std::fs::create_dir_all(&staging_dir).expect("create staging");
        let split_at = 40.min(archive.len() / 2);
        std::fs::write(
            staging_dir.join("pack-tree-0.1.16.tar.gz.part"),
            &archive[..split_at],
        )
        .expect("write .part");

        let seen_ranges = Arc::new(StdMutex::new(Vec::new()));
        let seen_states = Arc::new(StdMutex::new(Vec::new()));
        let states_cb = Arc::clone(&seen_states);

        let mut opts = AssetManagerOptions::new(&tmp.path);
        opts.manifest_url = Some(Some("https://mirror.local/asset-manifest.json".to_owned()));
        opts.fetcher = Some(Arc::new(MockAssetFetcher {
            manifest_json: serde_json::to_vec(&manifest).expect("manifest json"),
            archive: archive.clone(),
            split_at,
            seen_ranges: Arc::clone(&seen_ranges),
        }));
        opts.on_progress = Some(Arc::new(move |status| {
            states_cb.lock().expect("lock states").push(status.state);
        }));

        let manager = AssetManager::new(opts).expect("new AssetManager");
        let installed = manager
            .install_pack(AssetPackId::PackTree, None)
            .await
            .expect("install pack-tree");

        assert!(seen_ranges
            .lock()
            .expect("ranges")
            .contains(&format!("bytes={split_at}-")));
        assert_eq!(installed.state, AssetPackState::Installed);
        assert_eq!(installed.source, AssetPackSource::Downloaded);
        assert_eq!(installed.installed_version.as_deref(), Some("0.1.16"));
        assert_eq!(installed.sha256.as_deref(), Some(digest.as_str()));
        assert!(seen_states
            .lock()
            .expect("states")
            .contains(&AssetPackState::Verifying));
        assert_eq!(
            std::fs::read_to_string(tmp.path.join("assets/tree/wegame_tree.json"))
                .expect("read tree"),
            r#"{"nodes":{}}"#
        );

        // 3. SHA-256 mismatch rejection & offline .tar.gz import
        let bad_import = manager
            .import_pack_archive(
                AssetPackId::PackIcons,
                &archive,
                ImportArchiveOptions {
                    expected_sha256: Some("0".repeat(64)),
                    version: Some("0.1.16".to_owned()),
                },
            )
            .await
            .expect_err("bad sha256 must fail");
        assert!(bad_import.message.contains("SHA-256 校验失败"));
        assert_eq!(
            manager.get_pack_status(AssetPackId::PackIcons).await.state,
            AssetPackState::Error
        );

        let dict_archive = create_tar_gz_buffer(&[TarFileEntry::new(
            "locales/mods-cn.json",
            br#"{"cnTradeRules":[],"rules":[]}"#.to_vec(),
        )])
        .expect("dict tar.gz");
        let dict_sha = sha256_hex(&dict_archive);
        let offline = manager
            .import_pack_archive(
                AssetPackId::PackDict,
                &dict_archive,
                ImportArchiveOptions {
                    expected_sha256: Some(dict_sha),
                    version: Some("0.1.16-offline".to_owned()),
                },
            )
            .await
            .expect("offline import");
        assert_eq!(offline.state, AssetPackState::Installed);
        assert_eq!(offline.source, AssetPackSource::Imported);
        assert_eq!(
            offline.installed_version.as_deref(),
            Some("0.1.16-offline")
        );
    }

    #[test]
    fn cn_clipboard_golden_fixtures_match_ts_output() {
        // 01_unique_armor.txt
        let unique = parse_cn_clipboard_text(&read_fixture("clipboard/01_unique_armor.txt"))
            .expect("01_unique_armor");
        assert_eq!(unique.realm, Realm::Cn);
        assert_eq!(unique.kind, ItemKind::Equipment);
        assert_eq!(unique.rarity, ItemRarity::Unique);
        assert_eq!(unique.name, "星界旋律");
        assert_eq!(unique.base_type.as_deref(), Some("专家级 信徒长袍"));
        assert_eq!(unique.item_level, Some(72));
        assert_eq!(unique.quality, Some(20));
        assert!(unique.corrupted);
        assert_eq!(unique.sockets, vec!["S", "S"]);
        let req = unique.requirements.expect("requirements");
        assert_eq!(req.level, Some(65));
        assert_eq!(req.strength, None);
        assert_eq!(req.dexterity, Some(86));
        assert_eq!(req.intelligence, Some(86));
        assert!(unique.implicit_mods.is_empty());
        assert_eq!(unique.explicit_mods.len(), 4);
        assert!(unique
            .explicit_mods
            .iter()
            .any(|m| m.text == "+25% 火焰抗性"));
        assert_eq!(unique.flavour_text, None);
        let with_flavour = parse_cn_clipboard_text(&format!(
            "{}\n--------\n群星在寂静中低语。",
            read_fixture("clipboard/01_unique_armor.txt").trim_end()
        ))
        .expect("unique with flavour");
        assert_eq!(
            with_flavour.flavour_text.as_deref(),
            Some("群星在寂静中低语。")
        );

        // 02_rare_weapon.txt
        let weapon = parse_cn_clipboard_text(&read_fixture("clipboard/02_rare_weapon.txt"))
            .expect("02_rare_weapon");
        assert_eq!(weapon.kind, ItemKind::Equipment);
        assert_eq!(weapon.rarity, ItemRarity::Rare);
        assert_eq!(weapon.item_level, Some(82));
        assert_eq!(
            weapon.requirements.and_then(|r| r.dexterity),
            Some(110)
        );
        assert_eq!(weapon.implicit_mods.len(), 1);
        assert_eq!(weapon.implicit_mods[0].text, "+30 敏捷");
        assert_eq!(weapon.implicit_mods[0].kind, ModKind::Implicit);
        assert_eq!(weapon.explicit_mods.len(), 4);
        assert!(weapon
            .explicit_mods
            .iter()
            .all(|m| m.kind == ModKind::Explicit));

        // 03_runed_corrupted_armor.txt
        let runed =
            parse_cn_clipboard_text(&read_fixture("clipboard/03_runed_corrupted_armor.txt"))
                .expect("03_runed_corrupted_armor");
        assert_eq!(runed.rarity, ItemRarity::Rare);
        assert!(runed.corrupted);
        assert_eq!(runed.runes, vec!["铁壁符文", "熔岩符文"]);
        assert!(runed.soul_cores.is_empty());
        assert_eq!(runed.explicit_mods.len(), 3);

        // 04_waystone_t15.txt
        let waystone_item =
            parse_cn_clipboard_text(&read_fixture("clipboard/04_waystone_t15.txt"))
                .expect("04_waystone_t15");
        assert_eq!(waystone_item.kind, ItemKind::Waystone);
        let ws = waystone_item.waystone.expect("waystone detail");
        assert_eq!(ws.tier, Some(15));
        assert_eq!(ws.tier_label.as_deref(), Some("T15"));
        assert_eq!(ws.monster_level, Some(79));
        assert_eq!(ws.item_quantity, Some(85));
        assert_eq!(ws.item_rarity, Some(40));
        assert_eq!(ws.pack_size, Some(32));
        assert_eq!(ws.monster_effectiveness, Some(20));
        assert_eq!(ws.mods.len(), 8);
        let codes: Vec<DangerTagCode> = ws.danger_tags.iter().map(|t| t.code).collect();
        for expected in [
            DangerTagCode::MinusMaxResist,
            DangerTagCode::ExtraChaosDamage,
            DangerTagCode::ExtraElementalDamage,
            DangerTagCode::MonsterCrit,
            DangerTagCode::MonsterCritDamage,
            DangerTagCode::PlayerLossDot,
            DangerTagCode::NoRegen,
            DangerTagCode::ReducedArmour,
        ] {
            assert!(codes.contains(&expected), "missing tag {expected:?}");
        }
        assert_eq!(ws.danger_tags.len(), 8);
        assert!((ws.danger_score - 18.0).abs() < f64::EPSILON);

        // 05_not_poe2_text.txt
        let non_item = parse_cn_clipboard_text(&read_fixture("clipboard/05_not_poe2_text.txt"))
            .expect_err("05_not_poe2_text must fail");
        assert_eq!(non_item.code, ErrorCode::ClipboardNotPoe2Item);

        // 06_gem.txt
        let gem_item =
            parse_cn_clipboard_text(&read_fixture("clipboard/06_gem.txt")).expect("06_gem");
        assert_eq!(gem_item.kind, ItemKind::Gem);
        assert_eq!(gem_item.rarity, ItemRarity::Gem);
        assert_eq!(gem_item.base_type, None);
        let gem = gem_item.gem.expect("gem detail");
        assert_eq!(gem.level, Some(20));
        assert_eq!(gem.quality, Some(20));
        assert!(gem.tags.iter().any(|t| t == "投射物"));
        assert!(!gem.support);

        // 07_multiline_requirements.txt
        let multi_req = parse_cn_clipboard_text(&read_fixture(
            "clipboard/07_multiline_requirements.txt",
        ))
        .expect("07_multiline_requirements");
        let mr = multi_req.requirements.expect("multi req");
        assert_eq!(mr.level, Some(78));
        assert_eq!(mr.strength, Some(110));
        assert_eq!(mr.dexterity, Some(110));
        assert_eq!(mr.intelligence, None);
        assert_eq!(multi_req.implicit_mods.len(), 1);
        assert_eq!(multi_req.implicit_mods[0].text, "增加 120% 护甲");
        assert_eq!(multi_req.implicit_mods[0].kind, ModKind::Implicit);
        let explicit_pairs: Vec<(&str, ModKind)> = multi_req
            .explicit_mods
            .iter()
            .map(|m| (m.text.as_str(), m.kind))
            .collect();
        assert_eq!(
            explicit_pairs,
            vec![
                ("+45 最大生命", ModKind::Explicit),
                ("+25% 火焰抗性", ModKind::Crafted),
                ("+18% 混沌抗性", ModKind::Fractured),
                ("+12% 冰霜抗性", ModKind::Enchant),
            ]
        );

        // 08_breach_ring.txt
        let breach = parse_cn_clipboard_text(&read_fixture("clipboard/08_breach_ring.txt"))
            .expect("08_breach_ring");
        assert_eq!(breach.kind, ItemKind::Equipment);
        assert_eq!(breach.realm, Realm::Cn);
    }

    #[test]
    fn pob2_golden_fixtures_and_share_codes_match_ts_output() {
        // 1. sample_build.xml + share code roundtrip + WeaponSet1/2 specialization
        let sample_xml = read_fixture("pob2/sample_build.xml");
        let sample = parse_pob_xml(&sample_xml).expect("sample_build.xml");
        assert_eq!(sample.character_name.as_deref(), Some("脱敏测试游侠"));
        assert_eq!(sample.class_name.as_deref(), Some("游侠"));
        assert_eq!(sample.ascendancy.as_deref(), Some("寻路者"));
        assert_eq!(sample.level, Some(92));
        assert_eq!(sample.main_skill.as_deref(), Some("闪电箭"));
        assert_eq!(sample.skills.len(), 2);
        assert_eq!(sample.skills[0].label.as_deref(), Some("清图主技能"));
        assert_eq!(sample.skills[0].gems.len(), 2);
        assert!(sample.skills[0].gems[1].support);
        assert_eq!(sample.gear.len(), 3);
        assert_eq!(sample.tree.allocated_node_count, Some(5));
        assert_eq!(
            sample.spirit,
            SpiritSummary {
                used: None,
                max: None
            }
        );
        assert_eq!(
            sample.config.get("enemyIsBoss").map(String::as_str),
            Some("false")
        );

        let pob_code = encode_pob_code(&sample_xml).expect("encode pob code");
        assert!(!pob_code.contains('+'));
        assert!(!pob_code.contains('/'));
        assert!(!pob_code.contains('='));
        assert_eq!(
            decode_pob_code(&pob_code).expect("decode pob code"),
            sample_xml
        );
        assert_eq!(
            decode_pob_code("这不是base64!!")
                .expect_err("invalid base64")
                .code,
            ErrorCode::PobParseFailed
        );
        assert_eq!(
            decode_pob_code("YWJjYWJj")
                .expect_err("not zlib")
                .code,
            ErrorCode::PobParseFailed
        );

        let ws_xml = sample_xml.replace(
            r#"nodes="101,202,303,404,505" />"#,
            r#"nodes="101,202,303,404,505"><WeaponSet1 nodes="202,303"/><WeaponSet2 nodes="404,505"/></Spec>"#,
        );
        let ws_parsed = parse_pob_xml(&ws_xml).expect("weapon set tree");
        assert_eq!(ws_parsed.tree.weapon_set1_hashes, Some(vec![202, 303]));
        assert_eq!(ws_parsed.tree.weapon_set2_hashes, Some(vec![404, 505]));
        assert_eq!(ws_parsed.tree.specialisation_count, Some(2));

        // 2. Character share code POE2C1- roundtrip with backpack
        let backpack = vec![BackpackItem {
            id: "pack-1".to_owned(),
            kind: BackpackItemKind::Gear,
            slot_hint: None,
            item: sample.gear[0].clone(),
            gem: None,
            raw_text: sample.gear[0].raw_text.clone().unwrap_or_default(),
            source: BackpackItemSource::Craft,
            created_at: "2026-12-09T00:00:00Z".to_owned(),
        }];
        let bundle = CharacterBundle {
            format: CHARACTER_BUNDLE_FORMAT.to_owned(),
            version: 1,
            character: CharacterBundleCharacter {
                alias: Some("分享的游侠".to_owned()),
                character_name: sample.character_name.clone(),
                class_name: sample.class_name.clone(),
                ascendancy: sample.ascendancy.clone(),
                level: sample.level,
                main_skill: sample.main_skill.clone(),
                source_type: BuildSourceType::XmlFile,
                active_weapon_set: Some(sample.active_weapon_set),
                backpack: Some(backpack.clone()),
                xml_warnings: None,
                gear: sample.gear.clone(),
                skills: sample.skills.clone(),
                tree: sample.tree.clone(),
                spirit: sample.spirit,
                config: sample.config.clone(),
                official_panel: sample.official_panel.clone(),
            },
            xml: sample_xml.clone(),
        };
        let char_code = encode_character_share(&bundle).expect("encode character share");
        assert!(char_code.starts_with("POE2C1-"));
        let wrapped = format!(" {}\n{} ", &char_code[..40], &char_code[40..]);
        let unpacked_json = unpack_character_share(&wrapped).expect("unpack character share");
        let restored_bundle =
            parse_character_bundle(&unpacked_json).expect("parse character bundle");
        assert_eq!(restored_bundle.character.backpack, Some(backpack));
        assert_eq!(
            unpack_character_share(&char_code[..char_code.len() - 8])
                .expect_err("truncated share code")
                .code,
            ErrorCode::InvalidInput
        );

        // 3. weapon_sets_and_charm_mods.xml
        let charm_xml = read_fixture("pob2/weapon_sets_and_charm_mods.xml");
        let charm_build = parse_pob_xml(&charm_xml).expect("weapon_sets_and_charm_mods");
        let belt = charm_build
            .gear
            .iter()
            .find(|g| g.slot == "Belt")
            .expect("Belt");
        assert_eq!(
            belt.explicit_mods.as_deref(),
            Some(
                &[
                    "Legacy of Jade".to_owned(),
                    "Legacy of Gold".to_owned(),
                    "Legacy of Gold".to_owned(),
                    "Legacy of Quicksilver".to_owned(),
                    "All Mage's Legacies have 50% increased effect per duplicate Mage's Legacy you have".to_owned(),
                ][..]
            )
        );
        let charm2 = charm_build
            .gear
            .iter()
            .find(|g| g.slot == "Charm 2")
            .expect("Charm 2");
        assert_eq!(
            charm2.implicit_mods.as_deref(),
            Some(&["Used when you kill a Rare or Unique enemy".to_owned()][..])
        );
        assert_eq!(
            charm2.explicit_mods.as_deref(),
            Some(&["Possessed by Spirit Of The Cat for 20 seconds on use".to_owned()][..])
        );
        assert_eq!(
            charm2.properties.as_deref(),
            Some(
                &[
                    GearProperty {
                        name: "基础持续时间".to_owned(),
                        values: vec!["1".to_owned()]
                    },
                    GearProperty {
                        name: "基础充能消耗".to_owned(),
                        values: vec!["80".to_owned()]
                    },
                    GearProperty {
                        name: "基础充能上限".to_owned(),
                        values: vec!["80".to_owned()]
                    },
                    GearProperty {
                        name: "基础效果".to_owned(),
                        values: vec!["15% increased Rarity of Items found".to_owned()]
                    },
                ][..]
            )
        );

        // 4. ninja_skill_groups.xml
        let ninja_skills =
            parse_pob_xml(&read_fixture("pob2/ninja_skill_groups.xml")).expect("ninja_skill_groups");
        assert_eq!(ninja_skills.main_skill.as_deref(), Some("Twister"));
        assert_eq!(
            ninja_skills
                .skills
                .iter()
                .map(|g| g.pob_index)
                .collect::<Vec<_>>(),
            vec![Some(2), Some(3), Some(4), Some(5)]
        );
        let main_groups: Vec<&SkillGroup> = ninja_skills
            .skills
            .iter()
            .filter(|g| g.is_main == Some(true))
            .collect();
        assert_eq!(main_groups.len(), 1);
        assert_eq!(main_groups[0].pob_index, Some(4));
        assert_eq!(main_groups[0].main_skill.as_deref(), Some("Twister"));

        // 5. quest_config_sets.xml
        let quest_build =
            parse_pob_xml(&read_fixture("pob2/quest_config_sets.xml")).expect("quest_config_sets");
        assert_eq!(
            quest_build.config.get("enemyLevel").map(String::as_str),
            Some("82")
        );
        assert_eq!(
            quest_build.tree.quest_stats,
            Some(vec![
                "30% increased Charm Effect Duration".to_owned(),
                "+1 Charm Slot".to_owned(),
                "+30 to Spirit".to_owned(),
                "+30 to Spirit".to_owned(),
            ])
        );
        assert_eq!(quest_build.tree.hashes, Some(vec![1, 2]));

        // 6. real_structure_build.xml
        let real_build = parse_pob_xml(&read_fixture("pob2/real_structure_build.xml"))
            .expect("real_structure_build");
        assert_eq!(real_build.gear.len(), 3);
        assert_eq!(real_build.main_skill.as_deref(), Some("雷霆之杖"));
        assert_eq!(real_build.tree.allocated_node_count, Some(7));

        // 7. kalandras_touch.xml & restore_kalandra_ring_mods
        let kalandra_xml = read_fixture("pob2/kalandras_touch.xml");
        let kalandra = parse_pob_xml(&kalandra_xml).expect("kalandras_touch");
        let ring2 = kalandra
            .gear
            .iter()
            .find(|g| g.slot == "Ring 2")
            .expect("Ring 2");
        assert_eq!(
            ring2.explicit_mods.as_deref(),
            Some(&["Reflects opposite Ring".to_owned()][..])
        );
        let stripped: Vec<GearSlot> = kalandra
            .gear
            .iter()
            .map(|g| {
                let mut copy = g.clone();
                if copy.slot == "Ring 2" {
                    copy.mods = Some(Vec::new());
                    copy.explicit_mods = None;
                }
                copy
            })
            .collect();
        let restored_gear = restore_kalandra_ring_mods(&stripped, &kalandra_xml);
        assert_eq!(
            restored_gear
                .iter()
                .find(|g| g.slot == "Ring 2")
                .and_then(|g| g.explicit_mods.as_deref()),
            Some(&["Reflects opposite Ring".to_owned()][..])
        );

        // 8. combat_panel.xml (<PathOfBuilding2> root), stat_weights_custom_mods.xml & <PlayerStat>
        let combat = parse_pob_xml(&read_fixture("pob2/combat_panel.xml")).expect("combat_panel");
        assert_eq!(combat.class_name.as_deref(), Some("Warrior"));
        assert_eq!(combat.level, Some(50));
        assert_eq!(combat.main_skill.as_deref(), Some("Rolling Slam"));
        assert!(combat.official_panel.is_none());
        let with_stats = parse_pob_xml(
            r#"<PathOfBuilding2>
  <Build className="Warrior" level="85" mainSocketGroup="1">
    <PlayerStat stat="Life" value="3250" />
    <PlayerStat stat="Spirit" value="160" />
    <PlayerStat stat="SpiritUnreserved" value="40" />
    <PlayerStat stat="CombinedDPS" value="128450.6" />
  </Build>
  <Skills activeSkillSet="1">
    <SkillSet id="1">
      <Skill enabled="true" mainActiveSkill="1">
        <Gem nameSpec="Rolling Slam" enabled="true" level="20" quality="20" />
      </Skill>
    </SkillSet>
  </Skills>
</PathOfBuilding2>"#,
        )
        .expect("PathOfBuilding2 with PlayerStat");
        assert_eq!(with_stats.spirit.max, Some(160));
        assert_eq!(with_stats.spirit.used, Some(120));
        let panel = with_stats.official_panel.expect("official_panel");
        assert_eq!(panel.life, Some(3250.0));
        assert_eq!(panel.skills_dps.len(), 1);
        assert_eq!(panel.skills_dps[0].dps, 128451.0);
        let custom_mods_xml = read_fixture("pob2/stat_weights_custom_mods.xml");
        let custom_parsed = parse_pob_xml(&custom_mods_xml).expect("stat_weights_custom_mods");
        assert!(custom_parsed.level.is_some());
    }

    #[test]
    fn update_build_xml_preserves_untouched_mod_ranges_and_custom_nodes_losslessly() {
        let raw_xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
  <!-- keep comment -->
  <Build level="90" className="Witch" mainSocketGroup="1" />
  <Skills activeSkillSet="1">
    <SkillSet id="1">
      <Skill label="Main" enabled="true" mainActiveSkill="1">
        <Gem nameSpec="Spark" level="20" quality="20" enabled="true" />
      </Skill>
    </SkillSet>
  </Skills>
  <Tree activeSpec="1">
    <Spec id="1" nodes="101,202" />
  </Tree>
  <Items activeItemSet="1">
    <Item id="1">
Rarity: UNIQUE
Guiding Palm of the Eye
Shrine Sceptre
Implicits: 1
{rune}6% increased Attack Speed
15% increased Spirit
      <ModRange id="1" range="0.5"/>
    </Item>
    <ItemSet id="1">
      <Slot name="Weapon 1" itemId="1" />
    </ItemSet>
  </Items>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <CustomModifierBlock>+50% to All Resistances</CustomModifierBlock>
    </ConfigSet>
  </Config>
</PathOfBuilding>"#;

        let parsed = parse_pob_xml(raw_xml).expect("parse initial xml");
        let previous = BuildDetail {
            build_id: "build_001".to_owned(),
            alias: None,
            character_name: parsed.character_name,
            class_name: parsed.class_name,
            ascendancy: parsed.ascendancy,
            level: parsed.level,
            main_skill: parsed.main_skill,
            source_type: BuildSourceType::RawXml,
            imported_at: "2026-12-19T00:00:00.000Z".to_owned(),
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
        };

        // Unchanged patch returns byte-identical XML
        let mut noop_detail = previous.clone();
        let mut noop_warnings = Vec::new();
        let noop_xml = update_build_xml(
            raw_xml,
            &previous,
            &mut noop_detail,
            &BuildXmlPatch::default(),
            &mut noop_warnings,
        )
        .expect("noop update");
        assert_eq!(noop_xml, raw_xml);

        // Add Ring 1, switch to WeaponSet 2, update treeHashes & add jewel in socket 32763
        let new_ring = GearSlot {
            slot: "Ring 1".to_owned(),
            raw_text: Some(
                "Rarity: RARE\nNew Ring\nRuby Ring\nImplicits: 0\n+30 to maximum Life".to_owned(),
            ),
            name: "New Ring".to_owned(),
            base_type: Some("Ruby Ring".to_owned()),
            rarity: ItemRarity::Rare,
            item_level: Some(80),
            corrupted: false,
            slot_index: None,
            foil: None,
            mods: Some(vec!["+30 to maximum Life".to_owned()]),
            runic: None,
            rune_mods: None,
            icon: None,
            properties: None,
            requirements: None,
            implicit_mods: None,
            enchant_mods: None,
            explicit_mods: Some(vec!["+30 to maximum Life".to_owned()]),
            flavour_text: None,
            socketed_runes: None,
        };
        let jewel_item = GearSlot {
            slot: "插槽 32763".to_owned(),
            raw_text: Some(
                "Rarity: RARE\nNew Jewel\nRuby\nImplicits: 0\n+10% to Chaos Resistance".to_owned(),
            ),
            name: "New Jewel".to_owned(),
            base_type: Some("Ruby".to_owned()),
            rarity: ItemRarity::Rare,
            item_level: Some(80),
            corrupted: false,
            slot_index: None,
            foil: None,
            mods: Some(vec!["+10% to Chaos Resistance".to_owned()]),
            runic: None,
            rune_mods: None,
            icon: None,
            properties: None,
            requirements: None,
            implicit_mods: None,
            enchant_mods: None,
            explicit_mods: Some(vec!["+10% to Chaos Resistance".to_owned()]),
            flavour_text: None,
            socketed_runes: None,
        };
        let jewel = TreeJewel {
            socket_name: "插槽 32763".to_owned(),
            item: Some(jewel_item),
            jewel_name: "New Jewel".to_owned(),
            mods: vec!["+10% to Chaos Resistance".to_owned()],
            icon: None,
            rarity: Some(2),
        };

        let mut updated_gear = previous.gear.clone();
        updated_gear.push(new_ring);

        let save_input = BuildSaveInput {
            build_id: "build_001".to_owned(),
            mode: BuildSaveMode::Overwrite,
            alias: Some("Edited Witch".to_owned()),
            gear: Some(updated_gear),
            active_weapon_set: Some(WeaponSet::Set2),
            tree_hashes: Some(vec![32763, 101]),
            tree_jewels: Some(vec![jewel]),
            skills: None,
            backpack: None,
        };
        let mut next_detail = apply_build_save_overrides(&previous, &save_input);
        let mut warnings = Vec::new();
        let next_xml = update_build_xml(
            raw_xml,
            &previous,
            &mut next_detail,
            &BuildXmlPatch::from(&save_input),
            &mut warnings,
        )
        .expect("update build xml");

        assert!(next_xml.contains(r#"<ModRange id="1" range="0.5"/>"#));
        assert!(next_xml.contains("<CustomModifierBlock>+50% to All Resistances</CustomModifierBlock>"));
        assert!(next_xml.contains("<!-- keep comment -->"));

        let reparsed = parse_pob_xml(&next_xml).expect("reparse updated xml");
        assert_eq!(reparsed.active_weapon_set, WeaponSet::Set2);
        assert_eq!(reparsed.gear.len(), 2);
        assert!(reparsed.gear.iter().any(|g| g.name == "New Ring"));
        assert_eq!(reparsed.tree.hashes, Some(vec![32763, 101]));
        assert_eq!(
            reparsed
                .tree
                .jewels
                .as_ref()
                .map(|j| j[0].jewel_name.as_str()),
            Some("New Jewel")
        );
    }

    #[tokio::test]
    async fn poe_ninja_har_and_warrior_golden_fixtures_match_ts_output() {
        let leaderboard_path = fixture_path("poe-ninja/leaderboard.json");
        let leaderboard_path_str = leaderboard_path.to_string_lossy().into_owned();
        let har_text = read_fixture("poe-ninja/leaderboard.json");
        let service = NinjaService::with_clock(|| 1_700_000_000_000);

        // 1. ninja_import_har
        let imported = service
            .ninja_import_har(&NinjaImportHarInput {
                file_path: Some(leaderboard_path_str.clone()),
                har_text: None,
                offset: None,
                limit: None,
            })
            .await;
        assert!(imported.ok);
        let data = imported.data.as_ref().expect("import data");
        assert_eq!(data.search_count, 1);
        assert_eq!(data.character_count, 2);
        assert_eq!(data.skipped, 0);
        assert_eq!(data.searches[0].matched, 10);
        assert_eq!(data.searches[0].rows, 2);
        assert_eq!(data.searches[0].dps_reported, 1);
        assert_eq!(data.searches[0].dps_missing, 1);
        assert_eq!(
            data.searches[0].life.as_ref().map(|r| r.median),
            Some(1950.5)
        );
        assert_eq!(
            data.searches[0].energy_shield.as_ref().map(|r| r.median),
            Some(150.0)
        );
        assert_eq!(data.characters[0].character_id, "character_1");
        assert_eq!(data.characters[0].links[0].row, 1);
        assert_eq!(data.characters[1].character_id, "character_2");
        assert_eq!(data.characters[1].links[0].row, 2);

        let serialized_import = serde_json::to_string(&imported).expect("serialize import");
        for forbidden in [
            "FixtureA",
            "ExampleTwo",
            "pathOfBuildingExport",
            "leaderboard.json",
        ] {
            assert!(
                !serialized_import.contains(forbidden),
                "leaked private field {forbidden}"
            );
        }

        let paged = service
            .ninja_import_har(&NinjaImportHarInput {
                file_path: Some(leaderboard_path_str.clone()),
                har_text: None,
                offset: Some(1),
                limit: Some(1),
            })
            .await;
        assert_eq!(paged.meta.truncated, Some(true));
        assert_eq!(
            paged.data.expect("paged").characters[0].character_id,
            "character_2"
        );

        // 2. ninja_analyze_meta scopes, denominators, dictionary names, rows, and privacy
        let analyzed = service
            .ninja_analyze_meta(&NinjaAnalyzeMetaInput {
                file_path: Some(leaderboard_path_str.clone()),
                har_text: None,
                search_id: "search_1".to_owned(),
                section: None,
                top_n: Some(1),
                offset: None,
            })
            .await;
        assert!(analyzed.ok);
        assert_eq!(analyzed.meta.truncated, Some(true));
        let groups = &analyzed.data.as_ref().expect("analyze data").groups;

        let skills_g = groups.get("skills").expect("skills group");
        assert_eq!(skills_g.scope, NinjaGroupScope::Matches);
        assert_eq!(skills_g.denominator, 10);
        assert_eq!(skills_g.entries[0].id, NinjaFrequencyId::Int(1));
        assert_eq!(skills_g.entries[0].name.as_deref(), Some("Earthshatter"));
        assert_eq!(
            skills_g.entries[0].name_source,
            Some(NinjaNameSource::Dictionary)
        );
        assert_eq!(skills_g.entries[0].count, 7);
        assert_eq!(skills_g.entries[0].percent, Some(70.0));

        let combos_g = groups.get("combinations").expect("combinations group");
        assert_eq!(combos_g.scope, NinjaGroupScope::Rows);
        assert_eq!(combos_g.denominator, 2);
        assert_eq!(
            combos_g.entries[0].id,
            NinjaFrequencyId::Text("1+2".to_owned())
        );
        assert_eq!(combos_g.entries[0].count, 1);
        assert_eq!(combos_g.entries[0].percent, Some(50.0));

        let dps_g = groups.get("dpsSkills").expect("dpsSkills group");
        assert_eq!(dps_g.scope, NinjaGroupScope::ReportedDps);
        assert_eq!(dps_g.denominator, 1);
        assert_eq!(dps_g.entries[0].id, NinjaFrequencyId::Int(1));
        assert_eq!(dps_g.entries[0].count, 1);
        assert_eq!(dps_g.entries[0].percent, Some(100.0));

        let dmg_g = groups.get("damageTypes").expect("damageTypes group");
        assert_eq!(dmg_g.entries[0].name.as_deref(), Some("物理"));

        // Mismatched dictionary hash keeps ID without guessing name
        let changed = service
            .ninja_analyze_meta(&NinjaAnalyzeMetaInput {
                file_path: None,
                har_text: Some(har_text.replacen(&"a".repeat(40), &"c".repeat(40), 1)),
                search_id: "search_1".to_owned(),
                section: None,
                top_n: None,
                offset: None,
            })
            .await;
        assert_eq!(
            changed
                .data
                .expect("changed")
                .groups
                .get("skills")
                .expect("skills")
                .entries[0]
                .name,
            None
        );

        let rows_res = service
            .ninja_analyze_meta(&NinjaAnalyzeMetaInput {
                file_path: Some(leaderboard_path_str.clone()),
                har_text: None,
                search_id: "search_1".to_owned(),
                section: Some(NinjaAnalyzeSection::Rows),
                top_n: Some(1),
                offset: Some(1),
            })
            .await;
        let rows_json = serde_json::to_string(&rows_res).expect("rows json");
        assert!(!rows_json.contains("FixtureB"));
        assert!(!rows_json.contains("ExampleTwo"));
        let rows_list = rows_res.data.expect("rows data").rows;
        assert_eq!(rows_list.len(), 1);
        assert_eq!(rows_list[0].row, 2);
        assert_eq!(rows_list[0].dps, None);
        assert_eq!(rows_list[0].dps_skill, None);
        assert_eq!(rows_list[0].skills, vec![1]);
        assert!(rows_list[0].keypassives.is_empty());

        // 3. Domain spoofing, malformed response, unknown search_id, private input non-leakage
        let spoofed = service
            .ninja_import_har(&NinjaImportHarInput {
                file_path: None,
                har_text: Some(har_text.replace("poe.ninja/", "poe.ninja.example/")),
                offset: None,
                limit: None,
            })
            .await;
        assert_eq!(
            spoofed.error.map(|e| e.code),
            Some(ErrorCode::NinjaHarInvalid)
        );

        let text_re = regex::Regex::new(r#""text": "[^"]+""#).expect("text re");
        let malformed_har = text_re.replace(&har_text, r#""text": "////""#).into_owned();
        let malformed = service
            .ninja_import_har(&NinjaImportHarInput {
                file_path: None,
                har_text: Some(malformed_har),
                offset: None,
                limit: None,
            })
            .await;
        let malformed_data = malformed.data.expect("malformed data");
        assert_eq!(malformed_data.search_count, 0);
        assert_eq!(malformed_data.skipped, 1);
        assert_eq!(malformed_data.character_count, 2);

        let unknown_search = service
            .ninja_analyze_meta(&NinjaAnalyzeMetaInput {
                file_path: Some(leaderboard_path_str),
                har_text: None,
                search_id: "search_42".to_owned(),
                section: None,
                top_n: None,
                offset: None,
            })
            .await;
        assert_eq!(
            unknown_search.error.map(|e| e.code),
            Some(ErrorCode::InvalidInput)
        );

        let bad_private = service
            .ninja_import_har(&NinjaImportHarInput {
                file_path: None,
                har_text: Some("bad private-data".to_owned()),
                offset: None,
                limit: None,
            })
            .await;
        let bad_json = serde_json::to_string(&bad_private).expect("bad json");
        assert!(!bad_json.contains("private-data"));

        // 4. sample_warrior_50.json + URL & Astro SSR HTML extraction
        let warrior_raw = read_fixture("poe-ninja/sample_warrior_50.json");
        let extracted =
            extract_poe_ninja_character_json(&warrior_raw, None).expect("warrior json");
        assert_eq!(extracted.account.as_deref(), Some("riozio-6470"));
        assert_eq!(extracted.character_name.as_deref(), Some("레임워리어"));
        assert!(extracted.pob_code.starts_with("eNrt"));

        let warrior_xml = decode_pob_code(&extracted.pob_code).expect("decode warrior pob");
        let warrior_build = parse_pob_xml(&warrior_xml).expect("parse warrior xml");
        assert_eq!(warrior_build.class_name.as_deref(), Some("Warrior"));
        assert_eq!(warrior_build.level, Some(50));
        assert_eq!(
            warrior_build.tree.hashes.as_ref().map(Vec::len),
            Some(79)
        );
        let qs = warrior_build.tree.quest_stats.expect("warrior quest stats");
        assert!(qs.contains(&"25% increased Stun Threshold".to_owned()));
        assert!(qs.contains(&"+1 Charm Slot".to_owned()));
        assert!(!qs.contains(&"+40 to Spirit".to_owned()));

        let ninja_url = "https://poe.ninja/poe2/builds/pl88735/character/riozio-6470/%EB%A0%88%EC%9E%84%EC%9B%8C%EB%A6%AC%EC%96%B4#i=0&search=class%3DWarrior";
        let target = parse_poe_ninja_character_url(ninja_url).expect("parse ninja url");
        assert_eq!(target.league, "pl88735");
        assert_eq!(target.account, "riozio-6470");
        assert_eq!(target.name, "레임워리어");
        assert_eq!(
            target.page_url,
            "https://poe.ninja/poe2/builds/pl88735/character/riozio-6470/%EB%A0%88%EC%9E%84%EC%9B%8C%EB%A6%AC%EC%96%B4"
        );
        assert_eq!(
            parse_poe_ninja_character_url(
                "https://poe.ninja/zh-tw/poe2/builds/demo/character/test/demo"
            )
            .expect("zh-tw url")
            .league,
            "demo"
        );

        let sample_hash = "a5b08d3bff358f162840a40767722bde7f0091d43d0e6fc0e61f0db1eb32b257";
        let html = format!(
            r#"props="{{&quot;version&quot;:[0,&quot;{sample_hash}&quot;],&quot;overview&quot;:[0,&quot;poeasy-eve&quot;]}}""#
        );
        let state = extract_poe_ninja_page_state(&html).expect("extract page state");
        assert_eq!(state.version, sample_hash);
        assert_eq!(state.overview.as_deref(), Some("poeasy-eve"));
    }
}
