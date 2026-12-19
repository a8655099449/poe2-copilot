use std::collections::{BTreeMap, HashSet};
use std::path::Path;

use poe2_contracts::{
    BuildDetail, BuildSaveInput, BuildSourceType, GearSlot, ItemKind, ModKind, ParsedItem,
    ParsedMod, Realm, SkillGem, SkillGroup, TreeJewel, WeaponSet,
};
use quick_xml::events::{BytesCData, BytesDecl, BytesEnd, BytesStart, BytesText, Event};
use quick_xml::{Reader, Writer};

use crate::errors::{CoreError, CoreResult};
use crate::parsers::cn_clipboard::{looks_like_cn_clipboard_text, parse_cn_clipboard_text};
use crate::service::item_text::parsed_item_to_pob_text_with;
use crate::service::wegame_dict::{
    load_wegame_dicts_from, pob_gem_exists, resolve_gem, GemContext, ResolvedGem, WegameDicts,
};
use crate::service::wegame_pob_xml::{
    build_gear_item_with, build_jewel_item_with, parse_jewel_socket_index as parse_wegame_socket_idx,
    parsed_jewel_to_pob_text_with, slot_name_of as wegame_slot_name_of,
};

use super::parse_pob2::load_jewel_slots;

#[derive(Debug, Clone, Default)]
pub struct BuildXmlPatch {
    pub gear: Option<Vec<GearSlot>>,
    pub active_weapon_set: Option<WeaponSet>,
    pub tree_hashes: Option<Vec<i64>>,
    pub tree_jewels: Option<Vec<TreeJewel>>,
    pub skills: Option<Vec<SkillGroup>>,
}

impl From<&BuildSaveInput> for BuildXmlPatch {
    fn from(input: &BuildSaveInput) -> Self {
        Self {
            gear: input.gear.clone(),
            active_weapon_set: input.active_weapon_set,
            tree_hashes: input.tree_hashes.clone(),
            tree_jewels: input.tree_jewels.clone(),
            skills: input.skills.clone(),
        }
    }
}

/// 将 `BuildSaveInput` 的草稿覆盖应用到 `BuildDetail` 副本上（用于配合 `update_build_xml` 落盘）。
pub fn apply_build_save_overrides(previous: &BuildDetail, input: &BuildSaveInput) -> BuildDetail {
    let mut next = previous.clone();
    if let Some(alias) = &input.alias {
        let trimmed = alias.trim();
        next.alias = (!trimmed.is_empty()).then(|| trimmed.to_owned());
    }
    if let Some(gear) = &input.gear {
        next.gear = gear.clone();
    }
    if let Some(ws) = input.active_weapon_set {
        next.active_weapon_set = Some(ws);
    }
    if let Some(hashes) = &input.tree_hashes {
        let mut dedup = Vec::new();
        let mut seen = HashSet::new();
        for &h in hashes {
            if seen.insert(h) {
                dedup.push(h);
            }
        }
        next.tree.allocated_node_count = Some(dedup.len() as i64);
        next.tree.hashes = (!dedup.is_empty()).then_some(dedup);
    }
    if let Some(jewels) = &input.tree_jewels {
        next.tree.jewel_count = (!jewels.is_empty()).then_some(jewels.len() as u64);
        next.tree.jewels = (!jewels.is_empty()).then(|| jewels.clone());
    }
    if let Some(skills) = &input.skills {
        next.skills = skills.clone();
    }
    if let Some(backpack) = &input.backpack {
        next.backpack = Some(backpack.clone());
    }
    next.user_saved = Some(true);
    next
}

/// 将 WeGame 或前端槽位别名归一为 PoB2 标准槽位名。
pub fn slot_name_of(gear: &GearSlot) -> String {
    wegame_slot_name_of(gear).unwrap_or_else(|| gear.slot.clone())
}

fn resolve_jewel_socket_id(jewel: &TreeJewel, dicts: Option<&WegameDicts>) -> CoreResult<String> {
    let Some(idx) = parse_wegame_socket_idx(&jewel.socket_name) else {
        return Err(CoreError::invalid_input("Unrecognized jewel socket"));
    };
    if jewel.socket_name.starts_with("插槽 ") || jewel.socket_name.starts_with("Jewel ") {
        return Ok(idx.to_string());
    }
    if let Some(d) = dicts {
        if let Some(&mapped) = d.jewel_slots.get(idx) {
            return Ok(mapped.to_string());
        }
    } else {
        let slots = load_jewel_slots();
        if let Some(&mapped) = slots.get(idx) {
            return Ok(mapped.to_string());
        }
    }
    Err(CoreError::invalid_input("Unrecognized jewel socket"))
}

fn resolve_gear_text(
    previous: &BuildDetail,
    gear: &mut GearSlot,
    slot: &str,
    dicts: Option<&WegameDicts>,
    assets_dir: Option<&Path>,
    warnings: &mut Vec<String>,
) -> CoreResult<String> {
    let old = previous
        .gear
        .iter()
        .find(|entry| slot_name_of(entry) == slot);
    let raw_changed = old.is_some_and(|old_gear| {
        old_gear.raw_text == gear.raw_text
            && (old_gear.name != gear.name
                || old_gear.base_type != gear.base_type
                || old_gear.rarity != gear.rarity
                || old_gear.item_level != gear.item_level
                || old_gear.corrupted != gear.corrupted
                || old_gear.mods != gear.mods
                || old_gear.explicit_mods != gear.explicit_mods
                || old_gear.implicit_mods != gear.implicit_mods
                || old_gear.properties != gear.properties)
    });

    let candidate_raw = if raw_changed {
        None
    } else {
        gear.raw_text.as_deref()
    };

    if let Some(raw) = candidate_raw {
        if !looks_like_cn_clipboard_text(raw) {
            return Ok(raw.to_owned());
        }
        let parsed = parse_cn_clipboard_text(raw)?;
        let built = parsed_item_to_pob_text_with(&parsed, slot, dicts, assets_dir);
        warnings.extend(built.warnings);
        return Ok(built.text);
    }

    let Some(d) = dicts else {
        return Err(CoreError::pob_parse("Missing WeGame dictionary for item conversion"));
    };
    let built = build_gear_item_with(d, gear, slot, assets_dir);
    warnings.extend(built.warnings);
    if !built.text.is_empty() {
        gear.raw_text = Some(built.text.clone());
    }
    Ok(built.text)
}

fn resolve_jewel_text(
    jewel: &TreeJewel,
    dicts: Option<&WegameDicts>,
    assets_dir: Option<&Path>,
    warnings: &mut Vec<String>,
) -> CoreResult<String> {
    if let Some(raw) = jewel.item.as_ref().and_then(|i| i.raw_text.as_deref()) {
        if !looks_like_cn_clipboard_text(raw) {
            return Ok(raw.to_owned());
        }
        let parsed = parse_cn_clipboard_text(raw)?;
        let built = parsed_jewel_to_pob_text_with(&parsed, dicts, assets_dir);
        warnings.extend(built.warnings);
        return Ok(built.text);
    }
    if let Some(item) = jewel.item.as_ref().filter(|i| i.base_type.is_some()) {
        let explicit_source = item
            .explicit_mods
            .as_ref()
            .or(item.mods.as_ref())
            .cloned()
            .unwrap_or_else(|| jewel.mods.clone());
        let parsed = ParsedItem {
            realm: Realm::Cn,
            kind: ItemKind::Equipment,
            item_class: Some("珠宝".to_owned()),
            name: item.name.clone(),
            base_type: item.base_type.clone(),
            rarity: item.rarity,
            item_level: item.item_level,
            quality: None,
            requirements: None,
            sockets: Vec::new(),
            runes: Vec::new(),
            soul_cores: Vec::new(),
            corrupted: item.corrupted,
            implicit_mods: item
                .implicit_mods
                .clone()
                .unwrap_or_default()
                .into_iter()
                .map(|text| ParsedMod {
                    text,
                    kind: ModKind::Implicit,
                    value: None,
                })
                .collect(),
            explicit_mods: explicit_source
                .into_iter()
                .map(|text| ParsedMod {
                    text,
                    kind: ModKind::Explicit,
                    value: None,
                })
                .collect(),
            flavour_text: item.flavour_text.clone(),
            waystone: None,
            gem: None,
            raw_text: None,
        };
        let built = parsed_jewel_to_pob_text_with(&parsed, dicts, assets_dir);
        warnings.extend(built.warnings);
        return Ok(built.text);
    }
    if let Some(d) = dicts {
        let built = build_jewel_item_with(d, jewel, assets_dir);
        warnings.extend(built.warnings);
        return Ok(built.text);
    }
    let rarity = match jewel.rarity {
        Some(1) => "MAGIC",
        Some(3) => "UNIQUE",
        _ => "RARE",
    };
    let mut lines = vec![
        format!("Rarity: {rarity}"),
        jewel.jewel_name.clone(),
        "Ruby".to_owned(),
        "Implicits: 0".to_owned(),
    ];
    lines.extend(jewel.mods.clone());
    Ok(lines.join("\n"))
}

#[derive(Debug, Clone)]
enum DomNode {
    Decl {
        version: String,
        encoding: Option<String>,
        standalone: Option<String>,
    },
    Element(DomElement),
    Text(String),
    CData(String),
    Comment(String),
}

#[derive(Debug, Clone)]
struct DomElement {
    name: String,
    attrs: Vec<(String, String)>,
    children: Vec<DomNode>,
    self_closing: bool,
}

impl DomElement {
    fn new(name: impl Into<String>) -> Self {
        Self {
            name: name.into(),
            attrs: Vec::new(),
            children: Vec::new(),
            self_closing: true,
        }
    }

    fn attr(&self, key: &str) -> Option<&str> {
        self.attrs
            .iter()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.as_str())
    }

    fn set_attr(&mut self, key: &str, val: impl Into<String>) {
        let val = val.into();
        if let Some(existing) = self.attrs.iter_mut().find(|(k, _)| k == key) {
            existing.1 = val;
        } else {
            self.attrs.push((key.to_owned(), val));
        }
    }

    fn child_elements_named(&self, tag: &str) -> Vec<&DomElement> {
        self.children
            .iter()
            .filter_map(|n| match n {
                DomNode::Element(el) if el.name == tag => Some(el),
                _ => None,
            })
            .collect()
    }

    fn ensure_child_element(&mut self, tag: &str) -> usize {
        if let Some(idx) = self.children.iter().position(|n| {
            matches!(n, DomNode::Element(el) if el.name == tag)
        }) {
            return idx;
        }
        self.self_closing = false;
        self.children.push(DomNode::Element(DomElement::new(tag)));
        self.children.len() - 1
    }

    fn child_element_mut(&mut self, idx: usize) -> &mut DomElement {
        match &mut self.children[idx] {
            DomNode::Element(el) => el,
            _ => unreachable!("expected DomNode::Element at index {idx}"),
        }
    }
}

fn decode_dom_start(
    start: &BytesStart<'_>,
    reader: &Reader<&[u8]>,
    self_closing: bool,
) -> CoreResult<DomElement> {
    let name = reader
        .decoder()
        .decode(start.name().as_ref())
        .map_err(|err| CoreError::pob_parse(format!("XML 标签解码失败：{err}")))?
        .into_owned();
    let mut attrs = Vec::new();
    for attr_res in start.attributes().with_checks(false) {
        let attr =
            attr_res.map_err(|err| CoreError::pob_parse(format!("XML 属性解析失败：{err}")))?;
        let key = reader
            .decoder()
            .decode(attr.key.as_ref())
            .map_err(|err| CoreError::pob_parse(format!("XML 属性名解码失败：{err}")))?
            .into_owned();
        let val = attr
            .unescape_value()
            .map_err(|err| CoreError::pob_parse(format!("XML 属性值转义解析失败：{err}")))?
            .into_owned();
        attrs.push((key, val));
    }
    Ok(DomElement {
        name,
        attrs,
        children: Vec::new(),
        self_closing,
    })
}

fn parse_dom(xml: &str) -> CoreResult<Vec<DomNode>> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(false);
    reader.config_mut().check_end_names = true;

    let mut top_nodes: Vec<DomNode> = Vec::new();
    let mut stack: Vec<DomElement> = Vec::new();

    loop {
        match reader.read_event() {
            Ok(Event::Decl(decl)) => {
                let version = decl
                    .version()
                    .ok()
                    .and_then(|v| String::from_utf8(v.into_owned()).ok())
                    .unwrap_or_else(|| "1.0".to_owned());
                let encoding = decl
                    .encoding()
                    .and_then(Result::ok)
                    .and_then(|v| String::from_utf8(v.into_owned()).ok());
                let standalone = decl
                    .standalone()
                    .and_then(Result::ok)
                    .and_then(|v| String::from_utf8(v.into_owned()).ok());
                top_nodes.push(DomNode::Decl {
                    version,
                    encoding,
                    standalone,
                });
            }
            Ok(Event::Start(start)) => {
                stack.push(decode_dom_start(&start, &reader, false)?);
            }
            Ok(Event::Empty(empty)) => {
                let node = DomNode::Element(decode_dom_start(&empty, &reader, true)?);
                if let Some(parent) = stack.last_mut() {
                    parent.children.push(node);
                } else {
                    top_nodes.push(node);
                }
            }
            Ok(Event::End(_)) => {
                if let Some(elem) = stack.pop() {
                    let node = DomNode::Element(elem);
                    if let Some(parent) = stack.last_mut() {
                        parent.children.push(node);
                    } else {
                        top_nodes.push(node);
                    }
                }
            }
            Ok(Event::Text(text)) => {
                let decoded = text
                    .unescape()
                    .map_err(|err| CoreError::pob_parse(format!("XML 文本转义失败：{err}")))?
                    .into_owned();
                let node = DomNode::Text(decoded);
                if let Some(parent) = stack.last_mut() {
                    parent.children.push(node);
                } else {
                    top_nodes.push(node);
                }
            }
            Ok(Event::CData(cdata)) => {
                let decoded = reader
                    .decoder()
                    .decode(cdata.as_ref())
                    .map_err(|err| CoreError::pob_parse(format!("XML CDATA 解码失败：{err}")))?
                    .into_owned();
                let node = DomNode::CData(decoded);
                if let Some(parent) = stack.last_mut() {
                    parent.children.push(node);
                } else {
                    top_nodes.push(node);
                }
            }
            Ok(Event::Comment(comment)) => {
                let decoded = reader
                    .decoder()
                    .decode(comment.as_ref())
                    .map_err(|err| CoreError::pob_parse(format!("XML 注释解码失败：{err}")))?
                    .into_owned();
                let node = DomNode::Comment(decoded);
                if let Some(parent) = stack.last_mut() {
                    parent.children.push(node);
                } else {
                    top_nodes.push(node);
                }
            }
            Ok(Event::Eof) => break,
            Ok(_) => {}
            Err(err) => return Err(CoreError::pob_parse(format!("XML 解析失败：{err}"))),
        }
    }

    if !stack.is_empty() {
        return Err(CoreError::pob_parse("XML 解析失败：存在未闭合标签"));
    }
    Ok(top_nodes)
}

fn write_dom_node<W: std::io::Write>(writer: &mut Writer<W>, node: &DomNode) -> CoreResult<()> {
    match node {
        DomNode::Decl {
            version,
            encoding,
            standalone,
        } => {
            let decl = BytesDecl::new(
                version.as_str(),
                encoding.as_deref(),
                standalone.as_deref(),
            );
            writer
                .write_event(Event::Decl(decl))
                .map_err(|e| CoreError::pob_parse(format!("XML 写入失败：{e}")))?;
        }
        DomNode::Element(el) => {
            let mut start = BytesStart::new(el.name.as_str());
            for (k, v) in &el.attrs {
                start.push_attribute((k.as_str(), v.as_str()));
            }
            if el.children.is_empty() && el.self_closing {
                writer
                    .write_event(Event::Empty(start))
                    .map_err(|e| CoreError::pob_parse(format!("XML 写入失败：{e}")))?;
            } else {
                writer
                    .write_event(Event::Start(start))
                    .map_err(|e| CoreError::pob_parse(format!("XML 写入失败：{e}")))?;
                for child in &el.children {
                    write_dom_node(writer, child)?;
                }
                writer
                    .write_event(Event::End(BytesEnd::new(el.name.as_str())))
                    .map_err(|e| CoreError::pob_parse(format!("XML 写入失败：{e}")))?;
            }
        }
        DomNode::Text(text) => {
            writer
                .write_event(Event::Text(BytesText::new(text)))
                .map_err(|e| CoreError::pob_parse(format!("XML 写入失败：{e}")))?;
        }
        DomNode::CData(cdata) => {
            writer
                .write_event(Event::CData(BytesCData::new(cdata)))
                .map_err(|e| CoreError::pob_parse(format!("XML 写入失败：{e}")))?;
        }
        DomNode::Comment(comment) => {
            writer
                .write_event(Event::Comment(BytesText::from_escaped(comment.as_str())))
                .map_err(|e| CoreError::pob_parse(format!("XML 写入失败：{e}")))?;
        }
    }
    Ok(())
}

fn serialize_dom(nodes: &[DomNode]) -> CoreResult<String> {
    let mut writer = Writer::new(Vec::new());
    for node in nodes {
        write_dom_node(&mut writer, node)?;
    }
    String::from_utf8(writer.into_inner())
        .map_err(|err| CoreError::pob_parse(format!("XML UTF-8 编码失败：{err}")))
}

fn gem_nodes_in_skill(skill: &DomElement) -> Vec<DomElement> {
    let mut out = Vec::new();
    for child in &skill.children {
        if let DomNode::Element(el) = child {
            if el.name == "Gem" {
                out.push(el.clone());
            } else if el.name == "Gems" {
                for g in el.child_elements_named("Gem") {
                    out.push(g.clone());
                }
            }
        }
    }
    out
}

fn update_skills_dom(
    root: &mut DomElement,
    previous: &BuildDetail,
    detail: &mut BuildDetail,
    dicts: Option<&WegameDicts>,
    warnings: &mut Vec<String>,
) {
    let resolve = |gem: &SkillGem| -> Option<ResolvedGem> {
        let d = dicts?;
        resolve_gem(
            d,
            &gem.name,
            GemContext {
                support: gem.support,
                icon: gem.icon.as_deref(),
                gem_skill_icon: gem.gem_skill_icon.as_deref(),
            },
        )
    };

    let build_idx = root.ensure_child_element("Build");
    let original_main = root
        .child_element_mut(build_idx)
        .attr("mainSocketGroup")
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(1)
        .saturating_sub(1);

    let skills_idx = root.ensure_child_element("Skills");
    let skills_el = root.child_element_mut(skills_idx);
    skills_el.self_closing = false;

    let active_set_id = skills_el.attr("activeSkillSet").map(str::to_owned);
    let set_indices: Vec<usize> = skills_el
        .children
        .iter()
        .enumerate()
        .filter_map(|(i, n)| match n {
            DomNode::Element(el) if el.name == "SkillSet" => Some(i),
            _ => None,
        })
        .collect();
    let chosen_set_child_idx = if let Some(ref id) = active_set_id {
        set_indices
            .iter()
            .copied()
            .find(|&i| match &skills_el.children[i] {
                DomNode::Element(el) => el.attr("id") == Some(id.as_str()),
                _ => false,
            })
            .or_else(|| set_indices.first().copied())
    } else {
        set_indices.first().copied()
    };

    let group_container: &mut DomElement = if let Some(set_idx) = chosen_set_child_idx {
        let set_el = skills_el.child_element_mut(set_idx);
        set_el.self_closing = false;
        set_el
    } else {
        skills_el
    };

    let source_groups: Vec<DomElement> = group_container
        .child_elements_named("Skill")
        .into_iter()
        .cloned()
        .collect();

    let converted = matches!(
        previous.source_type,
        BuildSourceType::WegameFile | BuildSourceType::WegameJson | BuildSourceType::WegameShare
    ) && previous.user_saved != Some(true);

    let mut used_source_indices: HashSet<usize> = HashSet::new();
    let mut new_group_elements: Vec<(Option<usize>, DomElement)> = Vec::new();

    for (index, group) in detail.skills.iter().enumerate() {
        let old = group
            .pob_index
            .and_then(|pi| previous.skills.iter().find(|entry| entry.pob_index == Some(pi)))
            .or_else(|| previous.skills.get(index));
        let old_gem = old.and_then(|o| o.gems.iter().find(|g| !g.support));

        let matched_src_idx = if converted {
            let expected_name = old_gem.map(|og| {
                resolve(og)
                    .map(|r| r.name)
                    .unwrap_or_else(|| og.name.clone())
            });
            source_groups.iter().enumerate().find_map(|(s_idx, entry)| {
                if used_source_indices.contains(&s_idx) {
                    return None;
                }
                let exp = expected_name.as_deref()?;
                let label_matches = entry.attr("label").unwrap_or("")
                    == old.and_then(|o| o.label.as_deref()).unwrap_or("");
                let gem_matches = gem_nodes_in_skill(entry)
                    .iter()
                    .any(|g| g.attr("nameSpec") == Some(exp));
                (label_matches && gem_matches).then_some(s_idx)
            })
        } else {
            let target_1based = group
                .pob_index
                .or_else(|| old.and_then(|o| o.pob_index))
                .unwrap_or(if old.is_some() { (index + 1) as u32 } else { 0 });
            if target_1based >= 1 {
                let s_idx = (target_1based - 1) as usize;
                (s_idx < source_groups.len()).then_some(s_idx)
            } else {
                None
            }
        };

        if let Some(s_idx) = matched_src_idx {
            used_source_indices.insert(s_idx);
            if old == Some(group) {
                new_group_elements.push((Some(s_idx), source_groups[s_idx].clone()));
                continue;
            }
        }

        let mut entry = matched_src_idx
            .map(|s_idx| source_groups[s_idx].clone())
            .unwrap_or_else(|| {
                let mut el = DomElement::new("Skill");
                el.self_closing = false;
                el
            });
        entry.self_closing = false;

        let saved_gems = gem_nodes_in_skill(&entry);
        let previous_gems = old.map_or(&[][..], |o| o.gems.as_slice());
        let mut used_saved_gems: HashSet<usize> = HashSet::new();

        let gem_nodes: Vec<DomNode> = group
            .gems
            .iter()
            .map(|gem| {
                let resolved = resolve(gem);
                let name_spec = resolved
                    .as_ref()
                    .map_or(gem.name.as_str(), |r| r.name.as_str());
                if resolved.is_none()
                    && gem.gem_id.is_none()
                    && !dicts.is_some_and(|d| pob_gem_exists(d, &gem.name))
                {
                    warnings.push(format!("技能宝石「{}」未匹配到 PoB2 宝石。", gem.name));
                }

                if let Some((sg_idx, saved)) =
                    saved_gems.iter().enumerate().find(|(sg_idx, node)| {
                        let node_name = node.attr("nameSpec").or_else(|| node.attr("name"));
                        !used_saved_gems.contains(sg_idx)
                            && (node_name == Some(name_spec)
                                || node_name == Some(gem.name.as_str()))
                            && previous_gems.iter().any(|before| before == gem)
                    })
                {
                    used_saved_gems.insert(sg_idx);
                    return DomNode::Element(saved.clone());
                }

                let mut gem_el = DomElement::new("Gem");
                if let Some(ref gem_id) = gem.gem_id {
                    gem_el.set_attr("gemId", gem_id.clone());
                }
                gem_el.set_attr("nameSpec", name_spec.to_owned());
                gem_el.set_attr(
                    "level",
                    gem.level
                        .unwrap_or(if gem.support { 1 } else { 20 })
                        .to_string(),
                );
                gem_el.set_attr("quality", gem.quality.unwrap_or(0).to_string());
                gem_el.set_attr("enabled", gem.enabled.to_string());
                if gem.support {
                    gem_el.set_attr("support", "true");
                }
                if gem.corrupted == Some(true) {
                    gem_el.set_attr("corrupted", "true");
                }
                DomNode::Element(gem_el)
            })
            .collect();

        entry.children.retain(|node| {
            !matches!(
                node,
                DomNode::Element(el) if el.name == "Gem" || el.name == "Gems"
            )
        });
        entry.children.extend(gem_nodes);

        let active: Vec<&SkillGem> = group
            .gems
            .iter()
            .filter(|g| g.enabled && resolve(g).map_or(!g.support, |r| r.produces_active_skill))
            .collect();
        let matches_skill = |gem: &SkillGem, target: &str| -> bool {
            gem.name == target || resolve(gem).is_some_and(|r| r.name == target)
        };
        let desired_idx = detail
            .main_skill
            .as_deref()
            .and_then(|ms| active.iter().position(|g| matches_skill(g, ms)));
        let named_idx = desired_idx.or_else(|| {
            group
                .main_skill
                .as_deref()
                .and_then(|ms| active.iter().position(|g| matches_skill(g, ms)))
        });
        let main_active_1based = named_idx.map_or(1, |i| i + 1).max(1).to_string();

        entry.set_attr("label", group.label.clone().unwrap_or_default());
        entry.set_attr("enabled", (group.enabled && !active.is_empty()).to_string());
        entry.set_attr("mainActiveSkill", main_active_1based.clone());
        entry.set_attr("mainActiveSkillCalcs", main_active_1based);

        new_group_elements.push((matched_src_idx, entry));
    }

    let unparsed_groups: Vec<DomElement> = if new_group_elements.is_empty() {
        Vec::new()
    } else {
        source_groups
            .iter()
            .enumerate()
            .filter(|(s_idx, entry)| {
                !used_source_indices.contains(s_idx)
                    && !gem_nodes_in_skill(entry).iter().any(|g| {
                        g.attr("nameSpec")
                            .or_else(|| g.attr("name"))
                            .is_some_and(|s| !s.is_empty())
                    })
            })
            .map(|(_, entry)| entry.clone())
            .collect()
    };

    group_container.children.retain(|node| {
        !matches!(node, DomNode::Element(el) if el.name == "Skill")
    });
    for (_, el) in &new_group_elements {
        group_container.children.push(DomNode::Element(el.clone()));
    }
    for el in unparsed_groups {
        group_container.children.push(DomNode::Element(el));
    }

    let usable = |el: &DomElement| -> bool {
        el.attr("enabled") != Some("false") && !gem_nodes_in_skill(el).is_empty()
    };
    let marked = detail.skills.iter().position(|g| {
        g.is_main == Some(true)
            && g.enabled
            && g.main_skill.as_deref().is_some_and(|s| !s.is_empty())
    });
    let main_in_new = new_group_elements
        .iter()
        .position(|(src_idx, _)| *src_idx == Some(original_main));

    let chosen_opt = marked
        .or_else(|| main_in_new.filter(|&idx| usable(&new_group_elements[idx].1)))
        .or_else(|| {
            new_group_elements
                .iter()
                .position(|(_, el)| usable(el))
        });

    let main_socket_group_val = chosen_opt.map_or(1, |idx| idx + 1).max(1);
    root.child_element_mut(build_idx)
        .set_attr("mainSocketGroup", main_socket_group_val.to_string());

    if let Some(chosen_idx) = chosen_opt {
        if let Some(chosen_group) = detail.skills.get(chosen_idx) {
            let keeps_embedded_main = detail.main_skill.as_deref().is_some_and(|ms| {
                chosen_group.gems.iter().any(|g| {
                    g.enabled
                        && resolve(g).map_or(!g.support, |r| r.produces_active_skill)
                        && (g.name == ms || resolve(g).is_some_and(|r| r.name == ms))
                })
            });
            if !keeps_embedded_main {
                detail.main_skill = chosen_group.main_skill.clone();
            }
        }
    } else {
        detail.main_skill = None;
    }

    for (index, group) in detail.skills.iter_mut().enumerate() {
        group.pob_index = Some((index + 1) as u32);
        group.is_main = Some(Some(index) == chosen_opt);
    }
}

/// 保真增量更新 PoB2 XML：
/// 未改动的装备（包括混排在 `<Item>` 内的 `<ModRange>` 子节点）、注释、`CustomModifierBlock`、`Config` 等节点保持字节级原样。
pub fn update_build_xml(
    xml: &str,
    previous: &BuildDetail,
    detail: &mut BuildDetail,
    input: &BuildXmlPatch,
    warnings: &mut Vec<String>,
) -> CoreResult<String> {
    update_build_xml_with(xml, previous, detail, input, warnings, None)
}

pub fn update_build_xml_with(
    xml: &str,
    previous: &BuildDetail,
    detail: &mut BuildDetail,
    input: &BuildXmlPatch,
    warnings: &mut Vec<String>,
    assets_dir: Option<&Path>,
) -> CoreResult<String> {
    let gear_changed = input.gear.is_some() && previous.gear != detail.gear;
    let prev_hashes = previous.tree.hashes.as_deref().unwrap_or(&[]);
    let tree_changed = input
        .tree_hashes
        .as_deref()
        .is_some_and(|hashes| prev_hashes != hashes);
    let prev_jewels = previous.tree.jewels.as_deref().unwrap_or(&[]);
    let curr_jewels = detail.tree.jewels.as_deref().unwrap_or(&[]);
    let jewels_changed = input.tree_jewels.is_some() && prev_jewels != curr_jewels;
    let skills_changed = input.skills.is_some() && previous.skills != detail.skills;
    let weapon_set_changed = input
        .active_weapon_set
        .is_some_and(|ws| Some(ws) != previous.active_weapon_set);

    if !gear_changed && !tree_changed && !jewels_changed && !skills_changed && !weapon_set_changed
    {
        return Ok(xml.to_owned());
    }

    let dicts = load_wegame_dicts_from(assets_dir).ok();
    let dicts_ref = dicts.as_deref();

    let mut doc = parse_dom(xml)?;
    let Some(root_pos) = doc.iter().position(|node| {
        matches!(
            node,
            DomNode::Element(el) if el.name == "PathOfBuilding" || el.name == "PathOfBuilding2"
        )
    }) else {
        return Err(CoreError::pob_parse("Missing PoB2 XML root"));
    };

    {
        let DomNode::Element(root) = &mut doc[root_pos] else {
            unreachable!()
        };
        root.self_closing = false;

        if skills_changed {
            update_skills_dom(root, previous, detail, dicts_ref, warnings);
        }

        let items_idx = root.ensure_child_element("Items");
        let items_el = root.child_element_mut(items_idx);
        items_el.self_closing = false;

        let active_item_set_id = items_el
            .attr("activeItemSet")
            .and_then(|v| v.parse::<i32>().ok())
            .unwrap_or(1);

        let item_set_indices: Vec<usize> = items_el
            .children
            .iter()
            .enumerate()
            .filter_map(|(i, n)| match n {
                DomNode::Element(el) if el.name == "ItemSet" => Some(i),
                _ => None,
            })
            .collect();

        let active_item_set_child_idx = item_set_indices
            .iter()
            .copied()
            .find(|&i| match &items_el.children[i] {
                DomNode::Element(el) => {
                    el.attr("id").and_then(|v| v.parse::<i32>().ok()) == Some(active_item_set_id)
                }
                _ => false,
            })
            .or_else(|| item_set_indices.first().copied());

        if weapon_set_changed {
            let use_second = (input.active_weapon_set == Some(WeaponSet::Set2)).to_string();
            items_el.set_attr("useSecondWeaponSet", use_second.clone());
            if let Some(set_idx) = active_item_set_child_idx {
                items_el
                    .child_element_mut(set_idx)
                    .set_attr("useSecondWeaponSet", use_second);
            }
        }

        let mut max_item_id: i32 = 0;
        for el in items_el.child_elements_named("Item") {
            if let Some(id) = el.attr("id").and_then(|v| v.parse::<i32>().ok()) {
                max_item_id = max_item_id.max(id);
            }
        }
        for &set_idx in &item_set_indices {
            if let DomNode::Element(set_el) = &items_el.children[set_idx] {
                for el in set_el.child_elements_named("Item") {
                    if let Some(id) = el.attr("id").and_then(|v| v.parse::<i32>().ok()) {
                        max_item_id = max_item_id.max(id);
                    }
                }
            }
        }
        let mut next_id = max_item_id + 1;
        let mut newly_added_items: Vec<DomNode> = Vec::new();

        let mut alloc_item = |raw: String| -> CoreResult<String> {
            if raw.trim().is_empty() {
                return Err(CoreError::pob_parse(
                    "Item text could not be converted to PoB2",
                ));
            }
            let id = next_id.to_string();
            next_id += 1;
            let mut item_el = DomElement::new("Item");
            item_el.self_closing = false;
            item_el.set_attr("id", id.clone());
            item_el.children.push(DomNode::Text(raw));
            newly_added_items.push(DomNode::Element(item_el));
            Ok(id)
        };

        if gear_changed {
            let mut old_by_slot: BTreeMap<String, &GearSlot> = BTreeMap::new();
            for g in &previous.gear {
                old_by_slot.insert(slot_name_of(g), g);
            }

            let mut updated_slots: Vec<(String, String)> = Vec::new();
            let mut current_slots: HashSet<String> = HashSet::new();

            for g in &mut detail.gear {
                let slot = slot_name_of(g);
                current_slots.insert(slot.clone());
                if old_by_slot.get(&slot).copied() == Some(&*g) {
                    continue;
                }
                let text = resolve_gear_text(previous, g, &slot, dicts_ref, assets_dir, warnings)?;
                let new_id = alloc_item(text)?;
                updated_slots.push((slot, new_id));
            }

            let removed_slots: Vec<String> = old_by_slot
                .keys()
                .filter(|slot| !current_slots.contains(*slot))
                .cloned()
                .collect();

            let slot_container: &mut DomElement = if let Some(set_idx) = active_item_set_child_idx
            {
                let set_el = items_el.child_element_mut(set_idx);
                set_el.self_closing = false;
                set_el
            } else {
                items_el
            };

            for (slot, item_id) in updated_slots {
                let existing_pos = slot_container.children.iter().position(|n| {
                    matches!(n, DomNode::Element(el) if el.name == "Slot" && el.attr("name") == Some(slot.as_str()))
                });
                let is_flask_or_charm =
                    slot.starts_with("Flask ") || slot.starts_with("Charm ");
                if let Some(pos) = existing_pos {
                    let slot_el = slot_container.child_element_mut(pos);
                    slot_el.set_attr("itemId", item_id);
                    if is_flask_or_charm && slot_el.attr("active").is_none() {
                        slot_el.set_attr("active", "true");
                    }
                } else {
                    let mut slot_el = DomElement::new("Slot");
                    slot_el.set_attr("name", slot);
                    slot_el.set_attr("itemId", item_id);
                    if is_flask_or_charm {
                        slot_el.set_attr("active", "true");
                    }
                    slot_container.children.push(DomNode::Element(slot_el));
                }
            }

            for slot in removed_slots {
                if let Some(pos) = slot_container.children.iter().position(|n| {
                    matches!(n, DomNode::Element(el) if el.name == "Slot" && el.attr("name") == Some(slot.as_str()))
                }) {
                    slot_container
                        .child_element_mut(pos)
                        .set_attr("itemId", "0");
                }
            }
        }

        // 先计算珠宝变更需要新增的 <Item>，统一头插到 <Items>
        let mut jewel_updates: Vec<(String, String)> = Vec::new();
        let mut jewel_removals: HashSet<String> = HashSet::new();
        if jewels_changed {
            let mut old_jewels: BTreeMap<String, &TreeJewel> = BTreeMap::new();
            for j in previous.tree.jewels.as_deref().unwrap_or(&[]) {
                old_jewels.insert(resolve_jewel_socket_id(j, dicts_ref)?, j);
            }
            let mut curr_jewel_map: BTreeMap<String, &TreeJewel> = BTreeMap::new();
            for j in detail.tree.jewels.as_deref().unwrap_or(&[]) {
                curr_jewel_map.insert(resolve_jewel_socket_id(j, dicts_ref)?, j);
            }
            for (sock_id, jewel) in &curr_jewel_map {
                if old_jewels.get(sock_id) == Some(jewel) {
                    continue;
                }
                let text = resolve_jewel_text(jewel, dicts_ref, assets_dir, warnings)?;
                let item_id = alloc_item(text)?;
                jewel_updates.push((sock_id.clone(), item_id));
            }
            for sock_id in old_jewels.keys() {
                if !curr_jewel_map.contains_key(sock_id) {
                    jewel_removals.insert(sock_id.clone());
                }
            }
        }

        if !newly_added_items.is_empty() {
            newly_added_items.reverse();
            let items_el = root.child_element_mut(items_idx);
            let mut combined = newly_added_items;
            combined.append(&mut items_el.children);
            items_el.children = combined;
        }

        if tree_changed || jewels_changed {
            let tree_idx = root.ensure_child_element("Tree");
            let tree_el = root.child_element_mut(tree_idx);
            tree_el.self_closing = false;

            let active_spec_idx_1based = tree_el
                .attr("activeSpec")
                .and_then(|v| v.parse::<usize>().ok())
                .unwrap_or(1)
                .max(1);
            let spec_positions: Vec<usize> = tree_el
                .children
                .iter()
                .enumerate()
                .filter_map(|(i, n)| match n {
                    DomNode::Element(el) if el.name == "Spec" => Some(i),
                    _ => None,
                })
                .collect();

            let spec_pos = if spec_positions.is_empty() {
                tree_el.ensure_child_element("Spec")
            } else {
                spec_positions[active_spec_idx_1based
                    .min(spec_positions.len())
                    .saturating_sub(1)]
            };

            let spec_el = tree_el.child_element_mut(spec_pos);
            if tree_changed {
                let mut seen = HashSet::new();
                let mut dedup = Vec::new();
                for &h in input.tree_hashes.as_deref().unwrap_or(&[]) {
                    if seen.insert(h) {
                        dedup.push(h.to_string());
                    }
                }
                spec_el.set_attr("nodes", dedup.join(","));
            }

            if jewels_changed {
                spec_el.self_closing = false;
                let sockets_pos = spec_el.ensure_child_element("Sockets");
                let sockets_el = spec_el.child_element_mut(sockets_pos);
                sockets_el.self_closing = false;

                for (sock_id, item_id) in jewel_updates {
                    if let Some(pos) = sockets_el.children.iter().position(|n| {
                        matches!(n, DomNode::Element(el) if el.name == "Socket" && el.attr("nodeId") == Some(sock_id.as_str()))
                    }) {
                        sockets_el
                            .child_element_mut(pos)
                            .set_attr("itemId", item_id);
                    } else {
                        let mut sock_el = DomElement::new("Socket");
                        sock_el.set_attr("nodeId", sock_id);
                        sock_el.set_attr("itemId", item_id);
                        sockets_el.children.push(DomNode::Element(sock_el));
                    }
                }

                if !jewel_removals.is_empty() {
                    sockets_el.children.retain(|n| {
                        !matches!(
                            n,
                            DomNode::Element(el)
                                if el.name == "Socket"
                                    && el.attr("nodeId").is_some_and(|id| jewel_removals.contains(id))
                        )
                    });
                }
            }
        }
    }

    serialize_dom(&doc)
}
