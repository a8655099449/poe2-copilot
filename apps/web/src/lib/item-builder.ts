import type { GearSlot, ItemRarity, TreeJewel } from "@poe2-copilot/contracts";
import items from "../data/dict/items.json" with { type: "json" };
import { buildDoll } from "./gear-layout.js";
import { translateBaseType, translateItemName, translateModLine } from "./poe2-cn-dict.js";

export const EQUIPMENT_SLOTS = [
  ["Weapon 1", "武器", /剑|斧|锤|弓|长矛|法杖|战杖|长棍|权杖|弩|匕首|爪|棍/],
  ["Weapon 2", "副手", /盾|法器|箭袋|权杖|剑|斧|锤|法杖|匕首/],
  ["Weapon 1 Swap", "武器 II", /剑|斧|锤|弓|长矛|法杖|战杖|长棍|权杖|弩|匕首|爪|棍/],
  ["Weapon 2 Swap", "副手 II", /盾|法器|箭袋|权杖|剑|斧|锤|法杖|匕首/],
  ["Flask 1", "药剂 1", /药剂/],
  ["Flask 2", "药剂 2", /药剂/],
  ["Charm 1", "咒符 1", /咒符/],
  ["Charm 2", "咒符 2", /咒符/],
  ["Charm 3", "咒符 3", /咒符/],
  ["Helmet", "头盔", /盔|头冠|头饰|头巾|兜帽|王冠|额环/],
  ["Body Armour", "胸甲", /胸甲|战甲|长袍|外衣|背心|皮甲|锁甲|法衣|铠|护甲/],
  ["Gloves", "手套", /手套|护手|掌套|臂铠/],
  ["Boots", "靴子", /靴|鞋|便鞋/],
  ["Belt", "腰带", /腰带|束腰|皮带/],
  ["Amulet", "项链", /项链|护身符|坠饰/],
  ["Ring 1", "戒指 1", /戒指|之戒/],
  ["Ring 2", "戒指 2", /戒指|之戒/],
  ["Ring 3", "戒指 3", /戒指|之戒/],
] as const;

export function isJewelSlot(slot: string): boolean {
  return /^(?:(?:插槽|Jewel)\s+\d+|珠宝插槽\s*\d+)$/i.test(slot.trim());
}

export function basesForSlot(slot: string): string[] {
  if (isJewelSlot(slot)) {
    return [
      items.bases.Ruby,
      items.bases.Emerald,
      items.bases.Sapphire,
      items.bases.Diamond,
      items.bases["Time-Lost Ruby"],
      items.bases["Time-Lost Emerald"],
      items.bases["Time-Lost Sapphire"],
      items.bases["Time-Lost Diamond"],
      items.bases["Timeless Jewel"],
    ];
  }
  const pattern = EQUIPMENT_SLOTS.find(([id]) => id === slot)?.[2];
  return pattern
    ? [...new Set(Object.values(items.bases).filter((base) => pattern.test(base)))].sort((a, b) =>
        a.localeCompare(b, "zh-CN"),
      )
    : [];
}

export const MOD_TEMPLATES = [
  ["生命", "+# 最大生命"],
  ["能量护盾", "+# 最大能量护盾"],
  ["力量", "+# 力量"],
  ["敏捷", "+# 敏捷"],
  ["智慧", "+# 智慧"],
  ["火抗", "+#% 火焰抗性"],
  ["冰抗", "+#% 冰霜抗性"],
  ["电抗", "+#% 闪电抗性"],
  ["混抗", "+#% 混沌抗性"],
  ["攻击速度", "攻击速度提高 #%"],
  ["施法速度", "施法速度提高 #%"],
  ["法术伤害", "法术伤害提高 #%"],
  ["物理伤害", "物理伤害提高 #%"],
  ["暴击率", "暴击率提高 #%"],
  ["暴击伤害", "暴击伤害加成提高 #%"],
] as const;

export interface ItemDraft {
  name: string;
  base: string;
  rarity: ItemRarity;
  level: string;
  quality: string;
  implicit: string;
  explicit: string;
  corrupted: boolean;
}

export function blankItem(slot: string): ItemDraft {
  return {
    name: "模拟装备",
    base: basesForSlot(slot)[0] ?? "",
    rarity: "rare",
    level: "81",
    quality: "",
    implicit: "",
    explicit: "",
    corrupted: false,
  };
}

export function gearForSlot(gear: GearSlot[], slot: string): GearSlot | undefined {
  const direct = gear.find((item) => item.slot === slot);
  if (direct) return direct;
  const doll = buildDoll(gear, 1);
  const cells = {
    "Weapon 1": "weapon",
    "Weapon 2": "offhand",
    Helmet: "helm",
    "Body Armour": "body",
    Gloves: "gloves",
    Boots: "boots",
    Belt: "belt",
    Amulet: "amulet",
    "Ring 1": "ring1",
    "Ring 2": "ring2",
  } as const;
  const cell = cells[slot as keyof typeof cells];
  return cell ? doll.get(cell)?.item : undefined;
}

export function draftFromGear(gear: GearSlot): ItemDraft {
  return {
    name: translateItemName(gear.name, gear.rarity),
    base: translateBaseType(gear.baseType) ?? "",
    rarity: gear.rarity,
    level: gear.itemLevel?.toString() ?? "",
    quality: gear.properties?.find((p) => p.name === "品质")?.values[0]?.match(/\d+/)?.[0] ?? "",
    implicit: (gear.implicitMods ?? []).map(translateModLine).join("\n"),
    explicit: [...(gear.enchantMods ?? []), ...(gear.explicitMods ?? gear.mods ?? [])]
      .map(translateModLine)
      .join("\n"),
    corrupted: gear.corrupted,
  };
}

export function draftFromJewel(jewel: TreeJewel): ItemDraft {
  if (jewel.item?.baseType) return draftFromGear(jewel.item);
  const icon = jewel.icon ?? "";
  const base = /Sapphire/i.test(icon)
    ? items.bases.Sapphire
    : /Emerald/i.test(icon)
      ? items.bases.Emerald
      : /Ruby/i.test(icon)
        ? items.bases.Ruby
        : /Diamond/i.test(icon)
          ? items.bases.Diamond
          : jewel.rarity === 3
            ? items.bases.Diamond
            : items.bases.Emerald;
  return {
    ...blankItem("插槽 0"),
    name: translateItemName(jewel.jewelName, jewel.rarity === 3 ? "unique" : undefined),
    base,
    rarity:
      jewel.rarity === 3
        ? "unique"
        : jewel.rarity === 1
          ? "magic"
          : jewel.rarity === 0
            ? "normal"
            : "rare",
    explicit: jewel.mods.map(translateModLine).join("\n"),
    level: "",
  };
}

const RARITY_CN: Record<string, string> = {
  normal: "普通",
  magic: "魔法",
  rare: "稀有",
  unique: "传奇",
};

function lines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** 生成国服剪贴板文本，数值及词缀由服务端翻译并交给 PoB2。 */
export function buildItemText(
  slot: string,
  draft: ItemDraft,
  picked: ReadonlyMap<string, string>,
): string {
  const name = draft.name.trim();
  const base = translateBaseType(draft.base.trim()) ?? "";
  if (!base || /[\r\n]/.test(base) || !name || /[\r\n]/.test(name))
    throw new Error("请输入有效的装备名称与基底。");
  const className = isJewelSlot(slot)
    ? "珠宝"
    : EQUIPMENT_SLOTS.find(([id]) => id === slot)?.[1].replace(/ \d$/, "");
  if (!className) throw new Error("请选择模拟槽位。");
  const extra: string[] = [];
  for (const [label, template] of MOD_TEMPLATES) {
    const value = picked.get(label);
    if (value === undefined) continue;
    if (!value.trim() || !Number.isFinite(Number(value)) || Number(value) < 0)
      throw new Error(`请为「${label}」填写有效数值。`);
    extra.push(template.replace("#", String(Number(value))));
  }
  const rarity = RARITY_CN[draft.rarity];
  if (!rarity) throw new Error("请选择有效稀有度。");
  const header = [`物品类别: ${className}`, `稀有度: ${rarity}`, name, base];
  const details: string[] = [];
  for (const [label, value] of [
    ["物品等级", draft.level],
    ["品质", draft.quality],
  ] as const) {
    if (!value.trim()) continue;
    if (!/^\d+$/.test(value.trim())) throw new Error(`${label}必须为非负整数。`);
    details.push(`${label}: ${value.trim()}${label === "品质" ? "%" : ""}`);
  }
  return [
    header,
    details,
    lines(draft.implicit).map((line) => `${line} (固定)`),
    [...lines(draft.explicit), ...extra],
    draft.corrupted ? ["已腐化"] : [],
  ]
    .filter((group) => group.length > 0)
    .map((group) => group.join("\n"))
    .join("\n--------\n");
}
