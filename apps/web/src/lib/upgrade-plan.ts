import type {
  DefensePanel,
  GearSlot,
  OfficialPanel,
  PlanCreateInput,
  PlanSlotChange,
  PlanSlotChangeInput,
  TradePrice,
  TradeSearchCandidate,
  UpgradePlan,
} from "@poe2-copilot/contracts";

const SLOT_ALIASES: Readonly<Record<string, string>> = {
  weapon: "Weapon 1",
  "weapon 1": "Weapon 1",
  weapon1: "Weapon 1",
  主手: "Weapon 1",
  武器1: "Weapon 1",
  weapon2: "Weapon 1 Swap",
  "weapon 1 swap": "Weapon 1 Swap",
  副武器1: "Weapon 1 Swap",
  offhand: "Weapon 2",
  shield: "Weapon 2",
  "weapon 2": "Weapon 2",
  副手: "Weapon 2",
  武器2: "Weapon 2",
  offhand2: "Weapon 2 Swap",
  "weapon 2 swap": "Weapon 2 Swap",
  副武器2: "Weapon 2 Swap",
  helm: "Helmet",
  helmet: "Helmet",
  头盔: "Helmet",
  头部: "Helmet",
  bodyarmour: "Body Armour",
  "body armour": "Body Armour",
  body: "Body Armour",
  胸甲: "Body Armour",
  衣服: "Body Armour",
  gloves: "Gloves",
  手套: "Gloves",
  boots: "Boots",
  靴子: "Boots",
  鞋子: "Boots",
  belt: "Belt",
  腰带: "Belt",
  amulet: "Amulet",
  项链: "Amulet",
  ring: "Ring 1",
  "ring 1": "Ring 1",
  ring1: "Ring 1",
  左戒: "Ring 1",
  左戒指: "Ring 1",
  戒指1: "Ring 1",
  ring2: "Ring 2",
  "ring 2": "Ring 2",
  右戒: "Ring 2",
  右戒指: "Ring 2",
  戒指2: "Ring 2",
  ring3: "Ring 3",
  "ring 3": "Ring 3",
  "flask 1": "Flask 1",
  左药剂: "Flask 1",
  "flask 2": "Flask 2",
  右药剂: "Flask 2",
  "charm 1": "Charm 1",
  "charm 2": "Charm 2",
  "charm 3": "Charm 3",
};

const SLOT_CN_LABELS: Readonly<Record<string, string>> = {
  "Weapon 1": "主手武器",
  "Weapon 2": "副手 / 盾牌 / 箭袋",
  "Weapon 1 Swap": "武器组 II 主手",
  "Weapon 2 Swap": "武器组 II 副手",
  Helmet: "头盔",
  "Body Armour": "胸甲",
  Gloves: "手套",
  Boots: "靴子",
  Belt: "腰带",
  Amulet: "项链",
  "Ring 1": "左戒指",
  "Ring 2": "右戒指",
  "Ring 3": "戒指 3",
  "Flask 1": "生命药剂",
  "Flask 2": "魔力药剂",
  "Charm 1": "咒符 1",
  "Charm 2": "咒符 2",
  "Charm 3": "咒符 3",
};

export function canonicalEquipmentSlot(rawSlot: string, slotIndex?: number | null): string {
  const trimmed = rawSlot.trim();
  if (trimmed === "Flask") {
    const idx = slotIndex ?? 0;
    return idx < 2 ? `Flask ${idx + 1}` : `Charm ${idx - 1}`;
  }
  const normalized = trimmed.toLowerCase();
  return SLOT_ALIASES[normalized] ?? SLOT_ALIASES[trimmed] ?? trimmed;
}

export function equipmentSlotLabel(slot: string): string {
  const canonical = canonicalEquipmentSlot(slot);
  return SLOT_CN_LABELS[canonical] ?? slot;
}

export interface PlanGearOverlay {
  gear: GearSlot[];
  replacedBySlot: Map<string, PlanSlotChange>;
  pinnedOldChanges: PlanSlotChange[];
}

export function overlayPlanOnGear(
  baseGear: readonly GearSlot[],
  plan: UpgradePlan | null,
): PlanGearOverlay {
  const replacedBySlot = new Map<string, PlanSlotChange>();
  if (plan === null || plan.slotChanges.length === 0) {
    return {
      gear: [...baseGear],
      replacedBySlot,
      pinnedOldChanges: [],
    };
  }

  for (const change of plan.slotChanges) {
    replacedBySlot.set(canonicalEquipmentSlot(change.slot), change);
  }

  const matchedSlots = new Set<string>();
  const oldBySlot = new Map<string, GearSlot>();
  const nextGear: GearSlot[] = [];

  for (const item of baseGear) {
    const canonical = canonicalEquipmentSlot(item.slot, item.slotIndex);
    const change = replacedBySlot.get(canonical);
    if (change !== undefined && !matchedSlots.has(canonical)) {
      matchedSlots.add(canonical);
      oldBySlot.set(canonical, item);
      nextGear.push({
        ...change.newItem,
        slot: canonical,
        slotIndex: null,
      });
    } else {
      nextGear.push(item);
    }
  }

  for (const [canonical, change] of replacedBySlot.entries()) {
    if (!matchedSlots.has(canonical)) {
      nextGear.push({
        ...change.newItem,
        slot: canonical,
        slotIndex: null,
      });
    }
  }

  const pinnedOldChanges: PlanSlotChange[] = [];
  for (const change of plan.slotChanges) {
    const canonical = canonicalEquipmentSlot(change.slot);
    const oldItem = change.replacedItem ?? oldBySlot.get(canonical) ?? null;
    if (oldItem !== null) {
      pinnedOldChanges.push({
        ...change,
        slot: canonical,
        replacedItem: oldItem,
      });
    }
  }

  return {
    gear: nextGear,
    replacedBySlot,
    pinnedOldChanges,
  };
}

export interface BargainFilterDraft {
  query: string;
  min?: number;
}

const DEFENCE_AND_JEWELLERY_SLOTS = new Set([
  "Helmet",
  "Body Armour",
  "Gloves",
  "Boots",
  "Belt",
  "Amulet",
  "Ring 1",
  "Ring 2",
  "Ring 3",
]);

export function deriveBargainDefaultFilters(
  slot: string,
  defense: DefensePanel | null,
  official: OfficialPanel | null,
): BargainFilterDraft[] {
  const canonical = canonicalEquipmentSlot(slot);
  const filters: BargainFilterDraft[] = [];

  if (canonical === "Boots") {
    filters.push({ query: "移动速度", min: 25 });
  }

  if (DEFENCE_AND_JEWELLERY_SLOTS.has(canonical)) {
    const life = official?.life ?? 0;
    const es = official?.energyShield ?? 0;
    if (es > life * 1.5 && es > 1200) {
      filters.push({
        query: "最大能量护盾",
        min: canonical === "Body Armour" ? 120 : 50,
      });
    } else {
      filters.push({
        query: "最大生命",
        min: canonical === "Body Armour" ? 90 : 60,
      });
    }

    const fire = defense?.resists.fire ?? official?.fireResist ?? null;
    const cold = defense?.resists.cold ?? official?.coldResist ?? null;
    const lightning = defense?.resists.lightning ?? official?.lightningResist ?? null;
    const chaos = defense?.resists.chaos ?? official?.chaosResist ?? null;

    const fireCap = defense?.resists.maxFire ?? 75;
    const coldCap = defense?.resists.maxCold ?? 75;
    const lightningCap = defense?.resists.maxLightning ?? 75;

    const resistDeficits: Array<{ query: string; deficit: number; min: number }> = [];
    if (fire !== null && fire < fireCap) {
      const deficit = fireCap - fire;
      resistDeficits.push({
        query: "火焰抗性",
        deficit,
        min: Math.min(35, Math.max(15, Math.ceil(deficit / 10) * 5)),
      });
    }
    if (cold !== null && cold < coldCap) {
      const deficit = coldCap - cold;
      resistDeficits.push({
        query: "冰霜抗性",
        deficit,
        min: Math.min(35, Math.max(15, Math.ceil(deficit / 10) * 5)),
      });
    }
    if (lightning !== null && lightning < lightningCap) {
      const deficit = lightningCap - lightning;
      resistDeficits.push({
        query: "闪电抗性",
        deficit,
        min: Math.min(35, Math.max(15, Math.ceil(deficit / 10) * 5)),
      });
    }
    if (chaos !== null && chaos < 35) {
      resistDeficits.push({
        query: "混沌抗性",
        deficit: 35 - chaos,
        min: 13,
      });
    }

    resistDeficits.sort((a, b) => b.deficit - a.deficit);
    for (const item of resistDeficits.slice(0, 2)) {
      filters.push({ query: item.query, min: item.min });
    }
  } else if (canonical.startsWith("Weapon")) {
    filters.push({ query: "攻击速度", min: 10 });
  }

  return filters;
}

const CURRENCY_LABELS: Readonly<Record<string, string>> = {
  exalted: "崇高石",
  divine: "神圣石",
  chaos: "混沌石",
  mirror: "卡兰德的魔镜",
  alch: "点金石",
  regal: "富豪石",
  vaal: "瓦尔宝珠",
};

export function formatTradePrice(price: TradePrice | null | undefined): string {
  if (!price) return "未标价";
  const label = CURRENCY_LABELS[price.currency] ?? price.currency;
  const amount = Number.isInteger(price.amount)
    ? String(price.amount)
    : price.amount.toFixed(1).replace(/\.0$/, "");
  return `${amount} ${label}`;
}

export function mergeCandidateIntoPlanInput(params: {
  buildId: string;
  buildTitle: string;
  existingPlan: UpgradePlan | null;
  slot: string;
  candidate: TradeSearchCandidate;
  currentGear: readonly GearSlot[];
  budgetLabel?: string;
}): PlanCreateInput {
  const canonicalSlot = canonicalEquipmentSlot(params.slot);
  const previousEquipped =
    params.currentGear.find(
      (item) => canonicalEquipmentSlot(item.slot, item.slotIndex) === canonicalSlot,
    ) ?? null;

  const existingChange =
    params.existingPlan?.slotChanges.find(
      (item) => canonicalEquipmentSlot(item.slot) === canonicalSlot,
    ) ?? null;

  const replacedItem = existingChange?.replacedItem ?? previousEquipped;
  const sellerName =
    params.candidate.seller.characterName?.trim() ||
    params.candidate.seller.accountName?.trim() ||
    null;

  const diffParts: string[] = [];
  if (params.candidate.simDiff?.dpsDeltaPct != null) {
    const val = params.candidate.simDiff.dpsDeltaPct;
    diffParts.push(`DPS ${val >= 0 ? "+" : ""}${val.toFixed(1)}%`);
  }
  if (params.candidate.simDiff?.ehpDeltaPct != null) {
    const val = params.candidate.simDiff.ehpDeltaPct;
    diffParts.push(`EHP ${val >= 0 ? "+" : ""}${val.toFixed(1)}%`);
  }

  const nextSlotChange: PlanSlotChangeInput = {
    slot: canonicalSlot,
    newItem: {
      ...params.candidate.gearItem,
      slot: canonicalSlot,
      slotIndex: null,
    },
    replacedItem,
    priceLabel: formatTradePrice(params.candidate.price),
    ...(sellerName ? { seller: sellerName } : {}),
    tradeUrl: params.candidate.directUrl,
    ...(diffParts.length > 0 ? { tierNote: `淘漏优选 · ${diffParts.join(" / ")}` } : {}),
    status: "pending",
    ...(existingChange && existingChange.backups.length > 0
      ? { backups: existingChange.backups }
      : {}),
  };

  const mergedChanges: PlanSlotChangeInput[] = [];
  let replacedExisting = false;
  for (const change of params.existingPlan?.slotChanges ?? []) {
    if (canonicalEquipmentSlot(change.slot) === canonicalSlot) {
      mergedChanges.push(nextSlotChange);
      replacedExisting = true;
    } else {
      mergedChanges.push({
        slot: canonicalEquipmentSlot(change.slot),
        newItem: change.newItem,
        replacedItem: change.replacedItem ?? null,
        priceLabel: change.priceLabel ?? null,
        seller: change.seller ?? null,
        tradeUrl: change.tradeUrl ?? null,
        tierNote: change.tierNote ?? null,
        status: change.status,
        backups: change.backups,
      });
    }
  }
  if (!replacedExisting) {
    mergedChanges.push(nextSlotChange);
  }

  const summary = params.existingPlan?.summary ?? "由国服市集低价淘漏与 Headless PoB2 实测生成";
  const budget = params.budgetLabel ?? params.existingPlan?.budgetLabel ?? undefined;
  const anoint = params.existingPlan?.anointRecommendation ?? undefined;
  const treeOverride = params.existingPlan?.treeNodesOverride ?? undefined;
  const notes = params.existingPlan?.notes;

  return {
    ...(params.existingPlan ? { planId: params.existingPlan.planId } : {}),
    buildId: params.buildId,
    title: params.existingPlan?.title ?? `${params.buildTitle} · 市集淘漏换装方案`,
    ...(summary ? { summary } : {}),
    ...(budget ? { budgetLabel: budget } : {}),
    slotChanges: mergedChanges,
    ...(treeOverride && treeOverride.length > 0 ? { treeNodesOverride: treeOverride } : {}),
    ...(anoint ? { anointRecommendation: anoint } : {}),
    ...(notes && notes.length > 0 ? { notes } : {}),
  };
}
