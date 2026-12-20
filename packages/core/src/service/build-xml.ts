import { isDeepStrictEqual } from "node:util";
import type {
  BuildDetail,
  BuildSaveInput,
  GearSlot,
  SkillGem,
  TreeJewel,
} from "@poe2-copilot/contracts";
import { XMLBuilder, XMLParser } from "fast-xml-parser";
import { CoreError } from "../errors.js";
import { parseCnClipboardText } from "../parsers/cn-clipboard/parse-clipboard.js";
import { looksLikeCnClipboardText, parsedItemToPobText } from "./item-text.js";
import { loadWegameDicts, resolveGem } from "./wegame-dict.js";
import {
  buildGearItem,
  buildJewelItem,
  isNonOffensiveMainSkill,
  parsedJewelToPobText,
  parseJewelSocketIndex,
  slotNameOf,
} from "./wegame-pob-xml.js";

type Element = Record<string, unknown>;

function children(element: Element, tag: string): Element[] {
  const entries = element[tag];
  if (Array.isArray(entries)) return entries as Element[];
  const created: Element[] = [];
  element[tag] = created;
  return created;
}

function attributes(element: Element): Record<string, string> {
  const value = element[":@"];
  if (value !== undefined) return value as Record<string, string>;
  const created: Record<string, string> = {};
  element[":@"] = created;
  return created;
}

function matching(entries: Element[], tag: string): Element[] {
  return entries.filter((entry) => Object.hasOwn(entry, tag));
}

function ensureElement(entries: Element[], tag: string): Element {
  const existing = entries.find((entry) => Object.hasOwn(entry, tag));
  if (existing) return existing;
  const created = { [tag]: [] };
  entries.push(created);
  return created;
}

function updateSkills(
  sections: Element[],
  previous: BuildDetail,
  detail: BuildDetail,
  warnings: string[],
) {
  const skills = ensureElement(sections, "Skills");
  const skillChildren = children(skills, "Skills");
  const sets = matching(skillChildren, "SkillSet");
  const set =
    sets.find((entry) => attributes(entry)["@_id"] === attributes(skills)["@_activeSkillSet"]) ??
    sets[0];
  const groupChildren = set ? children(set, "SkillSet") : skillChildren;
  const sourceGroups = matching(groupChildren, "Skill");
  const originalMain =
    Number(attributes(ensureElement(sections, "Build"))["@_mainSocketGroup"] ?? 1) - 1;
  const converted = previous.sourceType.startsWith("wegame_") && !previous.userSaved;
  const usedGroups = new Set<Element>();
  const dicts = loadWegameDicts();
  const resolve = (gem: SkillGem) =>
    resolveGem(dicts, gem.name, {
      support: gem.support,
      icon: gem.icon,
      gemSkillIcon: gem.gemSkillIcon,
    });
  const gemName = (gem: SkillGem) => resolve(gem)?.name ?? gem.name;
  const namesIn = (entry: Element) => {
    const entries = children(entry, "Skill");
    const nested = entries.find((child) => "Gems" in child);
    return [
      ...matching(entries, "Gem"),
      ...(nested ? matching(children(nested, "Gems"), "Gem") : []),
    ];
  };
  const groups = detail.skills.map((group, index) => {
    const old =
      (group.pobIndex !== undefined
        ? previous.skills.find((entry) => entry.pobIndex === group.pobIndex)
        : undefined) ?? previous.skills[index];
    const oldGem = old?.gems.find((gem) => !gem.support);
    const existing = converted
      ? sourceGroups.find(
          (entry) =>
            !usedGroups.has(entry) &&
            oldGem &&
            attributes(entry)["@_label"] === (old?.label ?? "") &&
            namesIn(entry).some((node) => attributes(node)["@_nameSpec"] === gemName(oldGem)),
        )
      : sourceGroups[(group.pobIndex ?? old?.pobIndex ?? (old ? index + 1 : 0)) - 1];
    if (existing) usedGroups.add(existing);
    if (existing && isDeepStrictEqual(group, old)) return existing;
    const entry = existing ?? { Skill: [] };
    const savedGems = namesIn(entry);
    const previousGems = old?.gems ?? [];
    const used = new Set<Element>();
    const gemNodes = group.gems.map((gem) => {
      const name = gemName(gem);
      const saved = savedGems.find((node) => {
        const nodeName = attributes(node)["@_nameSpec"] ?? attributes(node)["@_name"];
        return (
          !used.has(node) &&
          (nodeName === gem.name || nodeName === name) &&
          previousGems.some((before) => isDeepStrictEqual(before, gem))
        );
      });
      if (saved) {
        used.add(saved);
        return saved;
      }
      if (!gem.gemId && !resolve(gem)) {
        warnings.push(`技能宝石「${gem.name}」未匹配到 PoB2 宝石。`);
      }
      return {
        Gem: [],
        ":@": {
          ...(gem.gemId ? { "@_gemId": gem.gemId } : {}),
          "@_nameSpec": name,
          "@_level": String(gem.level ?? (gem.support ? 1 : 20)),
          "@_quality": String(gem.quality ?? 0),
          "@_enabled": String(gem.enabled),
          ...(gem.support ? { "@_support": "true" } : {}),
          ...(gem.corrupted ? { "@_corrupted": "true" } : {}),
        },
      };
    });
    entry.Skill = [
      ...children(entry, "Skill").filter((node) => !("Gem" in node || "Gems" in node)),
      ...gemNodes,
    ];
    const attrs = attributes(entry);
    const active = group.gems.filter(
      (gem) => gem.enabled && (resolve(gem)?.producesActiveSkill ?? !gem.support),
    );
    const desiredIndex =
      detail.mainSkill === null ? -1 : active.findIndex((gem) => gem.name === detail.mainSkill);
    const named =
      desiredIndex !== -1 ? desiredIndex : active.findIndex((gem) => gem.name === group.mainSkill);
    attrs["@_label"] = group.label ?? "";
    attrs["@_enabled"] = String(group.enabled && active.length > 0);
    attrs["@_mainActiveSkill"] = String(Math.max(1, named + 1));
    attrs["@_mainActiveSkillCalcs"] = attrs["@_mainActiveSkill"];
    return entry;
  });
  const unparsedGroups =
    groups.length === 0
      ? []
      : sourceGroups.filter(
          (entry) =>
            !usedGroups.has(entry) &&
            !namesIn(entry).some((gem) => {
              const attrs = attributes(gem);
              return !!(attrs["@_nameSpec"] ?? attrs["@_name"]);
            }),
        );
  groupChildren.splice(
    0,
    groupChildren.length,
    ...groupChildren.filter((entry) => !("Skill" in entry)),
    ...groups,
    ...unparsedGroups,
  );
  const main = sourceGroups[originalMain];
  const mainIndex = main ? groups.indexOf(main) : -1;
  const usable = (entry: Element) =>
    attributes(entry)["@_enabled"] !== "false" && namesIn(entry).length > 0;
  const usableOffensive = (entry: Element, idx: number) =>
    usable(entry) &&
    !isNonOffensiveMainSkill(detail.skills[idx]?.mainSkill ?? detail.skills[idx]?.label);
  const firstOffensive = groups.findIndex(usableOffensive);
  const marked = detail.skills.findIndex(
    (group) => group.isMain && group.enabled && group.mainSkill,
  );
  const chosen =
    marked !== -1
      ? marked
      : main && mainIndex !== -1 && usableOffensive(main, mainIndex)
        ? mainIndex
        : firstOffensive !== -1
          ? firstOffensive
          : main && mainIndex !== -1 && usable(main)
            ? mainIndex
            : groups.findIndex(usable);
  attributes(ensureElement(sections, "Build"))["@_mainSocketGroup"] = String(
    Math.max(1, chosen + 1),
  );
  const chosenGroup = detail.skills[chosen];
  const keepsEmbeddedMain =
    chosenGroup !== undefined &&
    detail.mainSkill !== null &&
    chosenGroup.gems.some((gem) => gem.enabled && gem.name === detail.mainSkill);
  detail.mainSkill = keepsEmbeddedMain ? detail.mainSkill : (chosenGroup?.mainSkill ?? null);
  detail.skills = detail.skills.map((group, index) => ({
    ...group,
    pobIndex: index + 1,
    isMain: index === chosen,
  }));
}

export function updateBuildXml(
  xml: string,
  previous: BuildDetail,
  detail: BuildDetail,
  input: Pick<BuildSaveInput, "gear" | "treeHashes" | "treeJewels" | "skills" | "activeWeaponSet">,
  warnings: string[] = [],
): string {
  const gearChanged = input.gear !== undefined && !isDeepStrictEqual(previous.gear, detail.gear);
  const treeChanged =
    input.treeHashes !== undefined &&
    !isDeepStrictEqual(previous.tree.hashes ?? [], input.treeHashes);
  const jewelsChanged =
    input.treeJewels !== undefined &&
    !isDeepStrictEqual(previous.tree.jewels ?? [], detail.tree.jewels ?? []);
  const skillsChanged =
    input.skills !== undefined && !isDeepStrictEqual(previous.skills, detail.skills);
  const weaponSetChanged =
    input.activeWeaponSet !== undefined && input.activeWeaponSet !== previous.activeWeaponSet;
  if (!gearChanged && !treeChanged && !jewelsChanged && !skillsChanged && !weaponSetChanged)
    return xml;

  // PoB2 items mix their raw text with child elements such as ModRange. Keep their text order
  // and whitespace so editing one slot cannot alter the other items' meaning.
  const options = { preserveOrder: true, ignoreAttributes: false, suppressEmptyNode: true };
  const doc = new XMLParser({ ...options, parseTagValue: false, trimValues: false }).parse(
    xml,
  ) as Element[];
  const root = doc.find((entry) => "PathOfBuilding2" in entry || "PathOfBuilding" in entry);
  if (!root) throw new CoreError("POB_PARSE_FAILED", "Missing PoB2 XML root");
  const sections = children(root, "PathOfBuilding2" in root ? "PathOfBuilding2" : "PathOfBuilding");
  if (skillsChanged) updateSkills(sections, previous, detail, warnings);
  const items = ensureElement(sections, "Items");
  const itemChildren = children(items, "Items");
  const itemSets = matching(itemChildren, "ItemSet");
  const activeId = attributes(items)["@_activeItemSet"];
  const activeItemSet =
    itemSets.find((entry) => Number(attributes(entry)["@_id"]) === Number(activeId ?? 1)) ??
    itemSets[0];
  if (weaponSetChanged) {
    const useSecondWeaponSet = String(input.activeWeaponSet === 2);
    attributes(items)["@_useSecondWeaponSet"] = useSecondWeaponSet;
    if (activeItemSet) attributes(activeItemSet)["@_useSecondWeaponSet"] = useSecondWeaponSet;
  }
  let nextId =
    Math.max(
      0,
      ...matching(itemChildren, "Item").map((item) => Number(attributes(item)["@_id"]) || 0),
      ...itemSets.flatMap((set) =>
        matching(children(set, "ItemSet"), "Item").map(
          (item) => Number(attributes(item)["@_id"]) || 0,
        ),
      ),
    ) + 1;
  const addItem = (raw: string): string => {
    if (!raw.trim())
      throw new CoreError("POB_PARSE_FAILED", "Item text could not be converted to PoB2");
    const id = String(nextId++);
    itemChildren.unshift({ Item: [{ "#text": raw }], ":@": { "@_id": id } });
    return id;
  };
  const dicts = loadWegameDicts();
  const gearText = (gear: GearSlot, slot: string): string => {
    const old = previous.gear.find((entry) => (slotNameOf(entry) ?? entry.slot) === slot);
    const rawChanged =
      old &&
      old.rawText === gear.rawText &&
      (old.name !== gear.name ||
        old.baseType !== gear.baseType ||
        old.rarity !== gear.rarity ||
        old.itemLevel !== gear.itemLevel ||
        old.corrupted !== gear.corrupted ||
        !isDeepStrictEqual(old.mods, gear.mods) ||
        !isDeepStrictEqual(old.explicitMods, gear.explicitMods) ||
        !isDeepStrictEqual(old.implicitMods, gear.implicitMods) ||
        !isDeepStrictEqual(old.enchantMods, gear.enchantMods) ||
        !isDeepStrictEqual(old.runeMods, gear.runeMods) ||
        !isDeepStrictEqual(old.socketedRunes, gear.socketedRunes) ||
        !isDeepStrictEqual(old.properties, gear.properties));
    const raw = rawChanged ? undefined : gear.rawText;
    if (raw && !looksLikeCnClipboardText(raw)) return raw;
    const built = raw
      ? parsedItemToPobText(parseCnClipboardText(raw), slot)
      : buildGearItem(dicts, gear, slot);
    if (built) warnings.push(...built.warnings);
    if (!raw && built?.text) gear.rawText = built.text;
    return built?.text ?? "";
  };
  const jewelText = (jewel: TreeJewel): string => {
    const raw = jewel.item?.rawText;
    if (raw && !looksLikeCnClipboardText(raw)) return raw;
    const built = raw
      ? parsedJewelToPobText(parseCnClipboardText(raw))
      : buildJewelItem(dicts, jewel);
    if (built) warnings.push(...built.warnings);
    return built?.text ?? "";
  };
  if (gearChanged) {
    const itemSetChildren = activeItemSet ? children(activeItemSet, "ItemSet") : itemChildren;
    const slots = matching(itemSetChildren, "Slot");
    const old = new Map(previous.gear.map((gear) => [slotNameOf(gear) ?? gear.slot, gear]));
    const current = new Map(detail.gear.map((gear) => [slotNameOf(gear) ?? gear.slot, gear]));
    for (const [slot, gear] of current) {
      if (isDeepStrictEqual(old.get(slot), gear)) continue;
      let entry = slots.find((candidate) => attributes(candidate)["@_name"] === slot);
      if (!entry) {
        entry = { Slot: [], ":@": { "@_name": slot } };
        itemSetChildren.push(entry);
      }
      const attrs = attributes(entry);
      attrs["@_itemId"] = addItem(gearText(gear, slot));
      if (/^(Flask|Charm) /.test(slot) && attrs["@_active"] === undefined)
        attrs["@_active"] = "true";
    }
    for (const slot of old.keys()) {
      if (current.has(slot)) continue;
      const entry = slots.find((candidate) => attributes(candidate)["@_name"] === slot);
      if (entry) attributes(entry)["@_itemId"] = "0";
    }
  }
  if (!treeChanged && !jewelsChanged) return new XMLBuilder(options).build(doc);
  const tree = ensureElement(sections, "Tree");
  const treeChildren = children(tree, "Tree");
  const specs = matching(treeChildren, "Spec");
  const index = Number(attributes(tree)["@_activeSpec"] ?? 1);
  const spec = specs[Math.min(index, specs.length) - 1] ?? ensureElement(treeChildren, "Spec");
  if (treeChanged) attributes(spec)["@_nodes"] = [...new Set(input.treeHashes)].join(",");
  if (jewelsChanged) {
    const socketId = (jewel: TreeJewel): string => {
      const index = parseJewelSocketIndex(jewel.socketName);
      const id =
        jewel.socketName.startsWith("插槽 ") || jewel.socketName.startsWith("Jewel ")
          ? index
          : index === null
            ? null
            : dicts.jewelSlots[index];
      if (id == null) throw new CoreError("INVALID_INPUT", "Unrecognized jewel socket");
      return String(id);
    };
    const sockets = ensureElement(children(spec, "Spec"), "Sockets");
    const socketChildren = children(sockets, "Sockets");
    const entries = matching(socketChildren, "Socket");
    const old = new Map((previous.tree.jewels ?? []).map((jewel) => [socketId(jewel), jewel]));
    const current = new Map((detail.tree.jewels ?? []).map((jewel) => [socketId(jewel), jewel]));
    for (const [id, jewel] of current) {
      if (isDeepStrictEqual(old.get(id), jewel)) continue;
      let entry = entries.find((candidate) => attributes(candidate)["@_nodeId"] === id);
      if (!entry) {
        entry = { Socket: [], ":@": { "@_nodeId": id } };
        socketChildren.push(entry);
      }
      attributes(entry)["@_itemId"] = addItem(jewelText(jewel));
    }
    for (const entry of entries) {
      const id = attributes(entry)["@_nodeId"] ?? "";
      if (old.has(id) && !current.has(id)) socketChildren.splice(socketChildren.indexOf(entry), 1);
    }
  }
  return new XMLBuilder(options).build(doc);
}
