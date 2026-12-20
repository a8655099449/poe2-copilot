import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

interface ReverseRuleFile {
  cn: string;
  enRegex: string;
  enSample: string;
}

interface CuratedRule {
  /** 中文模板，占位符 $1、$2 … 依次对应英文样本中的数字。 */
  cn: string;
  enSample: string;
}

/** 国服常见行文差异 → PoB2 词缀模板用词。 */
const CN_NORMALIZERS: readonly [RegExp, string][] = [
  [/^羁绊：\s*/g, ""],
  [/增加/g, "提高"],
  [/等同于/g, "相当于"],
  [/^该武器的/g, ""],
  [/^(提高|降低) (\d+(?:\.\d+)?)% (.+)$/g, "$3$1 $2%"],
  [/^(火焰|冰霜|闪电|混沌|所有元素)抗性提高 (\d+(?:\.\d+)?)%$/g, "$2% $1抗性"],
  [/^(火焰|冰霜|闪电|混沌|所有元素)抗性降低 (\d+(?:\.\d+)?)%$/g, "-$2% $1抗性"],
  [
    /^获得相当于\s*(\d+(?:\.\d+)?)%\s*(.+?)的额外(火焰|冰霜|闪电|混沌|物理)伤害$/g,
    "获得相当于$2 $1% 的额外$3伤害",
  ],
  [/生命上限/g, "最大生命"],
  [/魔力上限/g, "最大魔力"],
  [/能量护盾上限/g, "最大能量护盾"],
  [/精魂上限/g, "精魂"],
  [/护甲、闪避和能量护盾/g, "护甲、闪避与能量护盾"],
  [/护甲和能量护盾/g, "护甲与能量护盾"],
  [/闪避和能量护盾/g, "闪避与能量护盾"],
  [/召唤物/g, "召唤生物"],
  [/所有召唤生物技能等级/g, "所有召唤物技能等级"],
  [/具有 (\d+) 个咒符位/g, "拥有 $1 个咒符栏位"],
  [/每次使用消耗的充能次数降低/g, "每次使用消耗充能降低"],
  [/获得的充能提高/g, "充能获取提高"],
  [/(\d+) 点闪避值/g, "$1 闪避值"],
];

/** 已知不影响 PoB2 计算的展示行 / 特殊机制行，转换时直接丢弃。 */
const SKIP_PATTERNS: readonly RegExp[] = [
  /^摧毁该物品上的所有增幅器插槽/,
  /^镶嵌在该物品上的雕像/,
  /^效果期间以 .+ 的护甲防御$/,
  /^你每拥有一个重复的/,
  /^该物品上的增幅器/,
  /^植物技能的效果持续时间提高/,
  /^植物首次进入在场范围时/,
  /^残片收集距离延长/,
  /^被击败的敌人掉落的金币数量提高/,
  /^变形时伤害提高/,
  /^召唤生物的复活速度加快/,
  /^在场的友军获得/,
  /^敌人身上的/,
  /^当你.*时使用$/,
  /^被点燃时自动使用$/,
];

/** 规则集未覆盖、但 PoB2 ModCache 确实存在的常用国服词缀。 */
const CURATED_RULES: readonly CuratedRule[] = [
  { cn: "水银 继承", enSample: "Legacy of Quicksilver" },
  { cn: "灰岩 继承", enSample: "Legacy of Granite" },
  { cn: "青玉 继承", enSample: "Legacy of Jade" },
  { cn: "20% 的药剂回复量立即生效", enSample: "20% of Flask Recovery applied Instantly" },
  { cn: "+$1% 的护甲同样作用于混沌伤害", enSample: "+15% of Armour also applies to Chaos Damage" },
  { cn: "每个镶嵌的插槽使所有属性 +$1", enSample: "+7 to all Attributes per Socket filled" },
  { cn: "每个镶嵌的插槽使混沌抗性 +$1%", enSample: "+10% to Chaos Resistance per Socket filled" },
  {
    cn: "每个镶嵌的插槽使所有元素抗性 +$1%",
    enSample: "+9% to all Elemental Resistances per Socket filled",
  },
  { cn: "品质上限 +$1%", enSample: "+20% to Maximum Quality" },
  { cn: "后缀效果提高 $1%", enSample: "50% increased effect of Suffix Modifiers" },
  { cn: "前缀效果提高 $1%", enSample: "50% increased effect of Prefix Modifiers" },
  { cn: "+$1% 所有元素抗性", enSample: "+15% to all Elemental Resistances" },
  { cn: "+$1 精魂", enSample: "+15 to Spirit" },
  { cn: "+$1% 冰霜与混沌抗性", enSample: "+15% to Cold and Chaos Resistances" },
  { cn: "偏转值提高 $1%", enSample: "10% increased Deflection Rating" },
  {
    cn: "获得相当于闪避值 $1% 的偏转值",
    enSample: "Gain Deflection Rating equal to 4% of Evasion Rating",
  },
  { cn: "免疫晕眩", enSample: "Cannot be Stunned" },
  { cn: "可以免疫点燃", enSample: "Cannot be Ignited" },
  {
    cn: "召唤生物伤害提高或降低，将同样作用于自身",
    enSample: "Increases and Reductions to Minion Damage also affect you",
  },
  {
    cn: "召唤生物技能的保留效能提高 $1%",
    enSample: "10% increased Reservation Efficiency of Minion Skills",
  },
  {
    cn: "召唤生物的暴击伤害加成提高 $1%",
    enSample: "Minions have 15% increased Critical Damage Bonus",
  },
  { cn: "召唤生物的最大生命提高 $1%", enSample: "Minions have 10% increased maximum Life" },
  {
    cn: "在场的友军的攻击速度提高 $1%",
    enSample: "Allies in your Presence have 15% increased Attack Speed",
  },
  {
    cn: "在场的友军的施法速度提高 $1%",
    enSample: "Allies in your Presence have 12% increased Cast Speed",
  },
  {
    cn: "在场的友军造成的伤害提高 $1%",
    enSample: "Allies in your Presence deal 16% increased Damage",
  },
  {
    cn: "在场的友军附加 $1 - $2 攻击物理伤害",
    enSample: "Allies in your Presence deal 5 to 8 added Attack Physical Damage",
  },
  { cn: "在场范围提高 $1%", enSample: "10% increased Presence Area of Effect" },
  { cn: "奔跑时移动速度提高 $1%", enSample: "10% increased Movement Speed while Sprinting" },
  { cn: "冷却回复速度提高 $1%", enSample: "10% increased Cooldown Recovery Rate" },
  {
    cn: "使用时被熊灵附身，持续 $1 秒",
    enSample: "Possessed by Spirit Of The Bear for 15 seconds on use",
  },
  {
    cn: "装备和技能宝石的属性需求降低 $1%",
    enSample: "Equipment and Skill Gems have 13% reduced Attribute Requirements",
  },
  { cn: "立即回复$1% 回复量", enSample: "22% of Recovery applied Instantly" },
  {
    cn: "召唤生物的攻击和施法速度提高 $1%",
    enSample: "Minions have 3% increased Attack and Cast Speed",
  },
  {
    cn: "召唤生物获得相当于物理伤害 $1% 的额外闪电伤害",
    enSample: "Minions gain 10% of their Physical Damage as Extra Lightning Damage",
  },
  {
    cn: "召唤生物受到物理伤害的 $1% 转化为闪电伤害",
    enSample: "Minions take 10% of Physical Damage as Lightning Damage",
  },
  {
    cn: "使用时被巨熊之灵附身 $1 秒",
    enSample: "Possessed by Spirit Of The Bear for 15 seconds on use",
  },
  { cn: "所有技能品质 +$1%", enSample: "+10% to Quality of all Skills" },
  { cn: "所有驯服的伙伴技能等级 $1", enSample: "+3 to Level of all Tamed Companion Skills" },
  { cn: "配置 $1 个恶劣之珠宝插槽", enSample: "Allocates 2 Sinister Jewel sockets" },
  { cn: "伤害总降 $1%", enSample: "15% less Damage" },
  { cn: "心灵升华", enSample: "Mind Over Matter" },
  { cn: "暴击率 +$1%", enSample: "+6.5% to Critical Hit Chance" },
  { cn: "暴击几率 +$1%", enSample: "+6.5% to Critical Hit Chance" },
  { cn: "暴击几率加成 +$1%", enSample: "+6.5% to Critical Hit Chance" },
  { cn: "+$1% 暴击几率加成", enSample: "+6.5% to Critical Hit Chance" },
  { cn: "暴击伤害加成 +$1%", enSample: "+25% to Critical Damage Bonus" },
  { cn: "+$1% 暴击伤害加成", enSample: "+25% to Critical Damage Bonus" },
  {
    cn: "投射物攻击额外连锁一次",
    enSample: "Projectile Attacks Chain an additional time",
  },
  {
    cn: "投射物攻击额外连锁 1 次",
    enSample: "Projectile Attacks Chain an additional time",
  },
  {
    cn: "投射物攻击可额外连锁一次",
    enSample: "Projectile Attacks Chain an additional time",
  },
  {
    cn: "投射物攻击可额外连锁 1 次",
    enSample: "Projectile Attacks Chain an additional time",
  },
  {
    cn: "获得相当于伤害 $1% 的额外火焰伤害",
    enSample: "Gain 10% of Damage as Extra Fire Damage",
  },
  {
    cn: "获得相当于伤害 $1% 的额外冰霜伤害",
    enSample: "Gain 10% of Damage as Extra Cold Damage",
  },
  {
    cn: "获得相当于伤害 $1% 的额外闪电伤害",
    enSample: "Gain 10% of Damage as Extra Lightning Damage",
  },
  {
    cn: "获得相当于伤害 $1% 的额外混沌伤害",
    enSample: "Gain 10% of Damage as Extra Chaos Damage",
  },
  {
    cn: "获得相当于伤害 $1% 的额外物理伤害",
    enSample: "Gain 10% of Damage as Extra Physical Damage",
  },
];

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function compileCnTemplate(cn: string): RegExp {
  const escaped = escapeRegex(cn);
  const withGroups = escaped.replace(/\\\$(\d)/g, (_, digit: string) => {
    return `(?<g${digit}>[+-]?\\d+(?:\\.\\d+)?)`;
  });
  return new RegExp(`^${withGroups}$`);
}

function digitsOnly(value: string): string {
  return value.replace(/^[+-]/, "");
}

interface CompiledRule {
  cnRegex: RegExp;
  placeholderCount: number;
  enSample: string;
  enRegex: RegExp | null;
}

function compileRule(cn: string, enSample: string, enRegex: string | null): CompiledRule {
  const placeholderCount = (cn.match(/\$\d/g) ?? []).length;
  return {
    cnRegex: compileCnTemplate(cn),
    placeholderCount,
    enSample,
    enRegex: enRegex === null ? null : new RegExp(enRegex, "d"),
  };
}

let compiled: CompiledRule[] | null = null;

function rules(): CompiledRule[] {
  if (compiled !== null) return compiled;
  const file = fileURLToPath(new URL("../../data/dict/pob-mod-rules.json", import.meta.url));
  const generated = JSON.parse(readFileSync(file, "utf8")) as ReverseRuleFile[];
  const list: CompiledRule[] = [];
  for (const rule of CURATED_RULES) {
    list.push(compileRule(rule.cn, rule.enSample, null));
  }
  for (const rule of generated) {
    list.push(compileRule(rule.cn, rule.enSample, rule.enRegex));
  }
  compiled = list;
  return list;
}

function normalizeCn(line: string): string {
  let out = line.trim();
  for (const [pattern, replacement] of CN_NORMALIZERS) out = out.replace(pattern, replacement);
  const resistance = out.match(/^(火焰|冰霜|闪电|混沌|所有元素)抗性\s+([+-]?\d+(?:\.\d+)?)%$/);
  if (resistance !== null) {
    const value = resistance[2] ?? "";
    const signed = value.startsWith("+") || value.startsWith("-") ? value : `+${value}`;
    out = `${signed}% ${resistance[1]}抗性`;
  }
  return out;
}

function replaceAt(sample: string, start: number, end: number, value: string): string {
  const before = start > 0 ? sample[start - 1] : "";
  let replacement = value;
  if (before === "+" || before === "-") {
    replacement = digitsOnly(replacement);
  } else {
    const sampleSlice = sample.slice(start, end);
    if (sampleSlice.startsWith("+") || sampleSlice.startsWith("-")) {
      const sign = sampleSlice[0] ?? "";
      replacement =
        replacement.startsWith("+") || replacement.startsWith("-")
          ? replacement
          : `${sign}${replacement}`;
    }
  }
  return sample.slice(0, start) + replacement + sample.slice(end);
}

function applyWithCaptureRanges(rule: CompiledRule, values: readonly string[]): string | null {
  if (rule.enRegex === null) return null;
  const match = rule.enRegex.exec(rule.enSample);
  const indices = match?.indices;
  if (match === null || indices === undefined) return null;
  const edits: { start: number; end: number; value: string }[] = [];
  for (let index = values.length; index >= 1; index -= 1) {
    const range = indices[index];
    const value = values[index - 1];
    if (range === undefined || value === undefined) continue;
    edits.push({ start: range[0], end: range[1], value });
  }
  let out = rule.enSample;
  for (const edit of edits) {
    out = replaceAt(out, edit.start, edit.end, edit.value);
  }
  return out;
}

function applySequentialTokens(rule: CompiledRule, values: readonly string[]): string | null {
  let cursor = 0;
  let out = "";
  let lastIndex = 0;
  const pattern = /\d+(?:\.\d+)?/g;
  let match: RegExpExecArray | null = pattern.exec(rule.enSample);
  while (match !== null) {
    const value = values[cursor];
    out += rule.enSample.slice(lastIndex, match.index);
    out += value === undefined ? match[0] : digitsOnly(value);
    lastIndex = match.index + match[0].length;
    cursor += 1;
    match = pattern.exec(rule.enSample);
  }
  out += rule.enSample.slice(lastIndex);
  if (cursor !== values.length) return null;
  return out;
}

export interface ModTranslation {
  en: string | null;
  skipped: boolean;
}

/** 单行翻译；无法匹配时 en 为 null（由调用方转成 engineWarnings）。 */
export function translateModLine(line: string): ModTranslation {
  const trimmed = line.trim();
  if (trimmed.length === 0) return { en: null, skipped: true };
  if (SKIP_PATTERNS.some((pattern) => pattern.test(trimmed))) {
    return { en: null, skipped: false };
  }
  if (!/[\u4e00-\u9fff]/.test(trimmed)) return { en: trimmed, skipped: false };
  const cn = normalizeCn(trimmed);
  for (const rule of rules()) {
    const match = rule.cnRegex.exec(cn);
    if (match === null) continue;
    const values: string[] = [];
    for (let index = 1; index <= rule.placeholderCount; index += 1) {
      const value = match.groups?.[`g${index}`];
      if (value === undefined) {
        values.length = 0;
        break;
      }
      values.push(value);
    }
    if (values.length !== rule.placeholderCount) continue;
    const result = applyWithCaptureRanges(rule, values) ?? applySequentialTokens(rule, values);
    if (result !== null) return { en: result, skipped: false };
  }
  return { en: null, skipped: false };
}

export interface TranslatedMods {
  lines: string[];
  warnings: string[];
}

export function translateMods(lines: readonly string[]): TranslatedMods {
  const out: string[] = [];
  const warnings: string[] = [];
  for (const line of lines) {
    const result = translateModLine(line);
    if (result.en !== null) out.push(result.en);
    else if (!result.skipped && /[\u4e00-\u9fff]/.test(line)) warnings.push(line.trim());
  }
  return { lines: out, warnings };
}
