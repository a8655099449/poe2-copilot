--[[
  bases_1_0.lua — PoE 2 1.0 增量装备基底补丁（幂等注册）。
  数据来源：对齐上游 PathOfBuilding-PoE2 v0.27.0 Data/Bases/{dagger,helmet,jewel}.lua 官方导出表（高置信度）。
]]

local dagger_tags = {
  dagger = true,
  default = true,
  one_hand_weapon = true,
  onehand = true,
  weapon = true,
}

local function tags_with(extra)
  local out = {}
  for k, v in pairs(dagger_tags) do out[k] = v end
  if extra then
    for k, v in pairs(extra) do out[k] = v end
  end
  return out
end

return {
  {
    id = "Metadata/Items/Weapons/OneHandWeapons/Daggers/EtherealBlade1",
    base = {
      name = "Ethereal Blade",
      type = "Dagger",
      quality = 20,
      socketLimit = 3,
      tags = tags_with({ not_for_sale = true }),
      implicitModTypes = {},
      weapon = { PhysicalMin = 5, PhysicalMax = 10, CritChanceBase = 6, AttackRateBase = 1.5, Range = 14 },
      req = {},
    },
  },
  {
    id = "Metadata/Items/Weapons/OneHandWeapons/Daggers/FourDagger1",
    base = {
      name = "Glass Shank",
      type = "Dagger",
      quality = 20,
      socketLimit = 3,
      tags = tags_with({ ezomyte_basetype = true }),
      implicitModTypes = {},
      weapon = { PhysicalMin = 4, PhysicalMax = 7, CritChanceBase = 15, AttackRateBase = 1.85, Range = 14 },
      req = {},
    },
  },
  {
    id = "Metadata/Items/Weapons/OneHandWeapons/Daggers/FourDagger2",
    base = {
      name = "Crone Knife",
      type = "Dagger",
      quality = 20,
      socketLimit = 3,
      tags = tags_with({ ezomyte_basetype = true }),
      implicitModTypes = {},
      weapon = { PhysicalMin = 4, PhysicalMax = 9, ColdMin = 1, ColdMax = 3, CritChanceBase = 17, AttackRateBase = 1.8, Range = 14 },
      req = { level = 5, dex = 9, int = 8 },
    },
  },
  {
    id = "Metadata/Items/Weapons/OneHandWeapons/Daggers/FourDagger3",
    base = {
      name = "Simple Dagger",
      type = "Dagger",
      quality = 20,
      socketLimit = 3,
      tags = tags_with({ ezomyte_basetype = true }),
      implicitModTypes = {},
      weapon = { PhysicalMin = 6, PhysicalMax = 14, CritChanceBase = 15, AttackRateBase = 1.9, Range = 14 },
      req = { level = 10, dex = 15, int = 11 },
    },
  },
  {
    id = "Metadata/Items/Weapons/OneHandWeapons/Daggers/FourDagger4",
    base = {
      name = "Skinning Knife",
      type = "Dagger",
      quality = 20,
      socketLimit = 3,
      tags = tags_with({ maraketh_basetype = true }),
      implicit = "Gain (8-12) Life per enemy killed",
      implicitModTypes = { { "resource", "life" } },
      weapon = { PhysicalMin = 8, PhysicalMax = 21, CritChanceBase = 14, AttackRateBase = 1.7, Range = 14 },
      req = { level = 16, dex = 21, int = 16 },
    },
  },
  {
    id = "Metadata/Items/Weapons/OneHandWeapons/Daggers/FourDagger5",
    base = {
      name = "Moon Dagger",
      type = "Dagger",
      quality = 20,
      socketLimit = 3,
      tags = tags_with({ maraketh_basetype = true }),
      implicit = "Ambushing Strikes are Lunaris Boosted",
      implicitModTypes = { {} },
      weapon = { PhysicalMin = 9, PhysicalMax = 20, CritChanceBase = 15, AttackRateBase = 1.8, Range = 14 },
      req = { level = 20, dex = 25, int = 19 },
    },
  },
  {
    id = "Metadata/Items/Weapons/OneHandWeapons/Daggers/FourDagger6",
    base = {
      name = "Engraved Knife",
      type = "Dagger",
      quality = 20,
      socketLimit = 3,
      tags = tags_with({ maraketh_basetype = true }),
      implicit = "Damage of Ambushing Hits with this weapon is Lucky",
      implicitModTypes = { {} },
      weapon = { PhysicalMin = 8, PhysicalMax = 33, CritChanceBase = 15, AttackRateBase = 1.6, Range = 14 },
      req = { level = 27, dex = 33, int = 24 },
    },
  },
  {
    id = "Metadata/Items/Weapons/OneHandWeapons/Daggers/FourDagger7",
    base = {
      name = "Obsidian Dagger",
      type = "Dagger",
      quality = 20,
      socketLimit = 3,
      tags = tags_with({ vaal_basetype = true }),
      implicit = "Ambushing Hits with this weapon inflict Bleeding",
      implicitModTypes = { {} },
      weapon = { PhysicalMin = 10, PhysicalMax = 29, CritChanceBase = 16, AttackRateBase = 1.8, Range = 14 },
      req = { level = 33, dex = 39, int = 29 },
    },
  },
  {
    id = "Metadata/Items/Weapons/OneHandWeapons/Daggers/FourDagger8",
    base = {
      name = "Bloodletting Dagger",
      type = "Dagger",
      quality = 20,
      socketLimit = 3,
      tags = tags_with({ vaal_basetype = true }),
      implicit = "Ambushing Hits with this Weapon inflict Corrupted Blood on\nHit equal to (21-37)% of Damage dealt",
      implicitModTypes = { {}, {} },
      weapon = { PhysicalMin = 13, PhysicalMax = 34, CritChanceBase = 15, AttackRateBase = 1.7, Range = 14 },
      req = { level = 39, dex = 46, int = 33 },
    },
  },
  {
    id = "Metadata/Items/Weapons/OneHandWeapons/Daggers/FourDagger9",
    base = {
      name = "Mail Breaker",
      type = "Dagger",
      quality = 20,
      socketLimit = 3,
      tags = tags_with({ karui_basetype = true }),
      implicit = "Ambushing Hits with this weapon Break (400-500) Armour",
      implicitModTypes = { {} },
      weapon = { PhysicalMin = 17, PhysicalMax = 35, CritChanceBase = 15, AttackRateBase = 1.8, Range = 14 },
      req = { level = 45, dex = 52, int = 37 },
    },
  },
  {
    id = "Metadata/Items/Weapons/OneHandWeapons/Daggers/FourDagger10",
    base = {
      name = "Phantom Kris",
      type = "Dagger",
      quality = 20,
      socketLimit = 3,
      tags = tags_with({ karui_basetype = true }),
      implicit = "+(5-7) to Maximum Darkness",
      implicitModTypes = { {} },
      weapon = { PhysicalMin = 14, PhysicalMax = 43, CritChanceBase = 15, AttackRateBase = 1.75, Range = 14 },
      req = { level = 49, dex = 57, int = 40 },
    },
  },
  {
    id = "Metadata/Items/Weapons/OneHandWeapons/Daggers/FourDagger11",
    base = {
      name = "Parrying Dagger",
      type = "Dagger",
      quality = 20,
      socketLimit = 3,
      tags = tags_with({ oriath_basetype = true }),
      implicit = "Grants Skill: Parry",
      implicitModTypes = {},
      weapon = { PhysicalMin = 14, PhysicalMax = 49, CritChanceBase = 15, AttackRateBase = 1.8, Range = 14 },
      req = { level = 54, dex = 62, int = 44 },
    },
  },
  {
    id = "Metadata/Items/Weapons/OneHandWeapons/Daggers/FourDagger12",
    base = {
      name = "Charged Dirk",
      type = "Dagger",
      quality = 20,
      socketLimit = 3,
      tags = tags_with({ oriath_basetype = true }),
      implicit = "Impales inflicted with this Weapon are Electrified",
      implicitModTypes = { {} },
      weapon = { PhysicalMin = 9, PhysicalMax = 49, LightningMin = 3, LightningMax = 21, CritChanceBase = 15, AttackRateBase = 1.7, Range = 14 },
      req = { level = 58, dex = 66, int = 47 },
    },
  },
  -- 五指短剑 (Cinquedea)
  {
    id = "Metadata/Items/Weapons/OneHandWeapons/Daggers/FourDagger13",
    base = {
      name = "Cinquedea",
      type = "Dagger",
      quality = 20,
      socketLimit = 3,
      tags = tags_with({ thebeast_basetype = true }),
      implicit = "Extracts an additional Impale on Hit",
      implicitModTypes = { {} },
      weapon = { PhysicalMin = 15, PhysicalMax = 45, CritChanceBase = 15, AttackRateBase = 1.75, Range = 14 },
      req = { level = 61, dex = 69, int = 49 },
    },
  },
  -- 巫蛊之刃 (Hexed Blade / 别名 Witchblade)
  {
    id = "Metadata/Items/Weapons/OneHandWeapons/Daggers/FourDagger2Endgame",
    aliases = { "Witchblade" },
    base = {
      name = "Hexed Blade",
      type = "Dagger",
      quality = 20,
      socketLimit = 3,
      tags = tags_with({ ezomyte_basetype = true }),
      implicitModTypes = {},
      weapon = { PhysicalMin = 20, PhysicalMax = 42, ColdMin = 6, ColdMax = 14, CritChanceBase = 17.5, AttackRateBase = 1.8, Range = 14 },
      req = { level = 67, dex = 78, int = 57 },
    },
  },
  {
    id = "Metadata/Items/Weapons/OneHandWeapons/Daggers/FourDagger3Endgame",
    base = {
      name = "Honed Dagger",
      type = "Dagger",
      quality = 20,
      socketLimit = 3,
      tags = tags_with({ ezomyte_basetype = true }),
      implicitModTypes = {},
      weapon = { PhysicalMin = 22, PhysicalMax = 51, CritChanceBase = 15, AttackRateBase = 1.9, Range = 14 },
      req = { level = 72, dex = 88, int = 67 },
    },
  },
  {
    id = "Metadata/Items/Weapons/OneHandWeapons/Daggers/FourDagger5Endgame",
    base = {
      name = "Crescent Dagger",
      type = "Dagger",
      quality = 20,
      socketLimit = 3,
      tags = tags_with({ maraketh_basetype = true }),
      implicit = "Ambushing Strikes are Lunaris Boosted",
      implicitModTypes = { {} },
      weapon = { PhysicalMin = 22, PhysicalMax = 50, CritChanceBase = 15, AttackRateBase = 1.8, Range = 14 },
      req = { level = 79, dex = 102, int = 82 },
    },
  },
  {
    id = "Metadata/Items/Weapons/OneHandWeapons/Daggers/FourDagger6Endgame",
    base = {
      name = "Ornate Knife",
      type = "Dagger",
      quality = 20,
      socketLimit = 3,
      tags = tags_with({ maraketh_basetype = true }),
      implicit = "Damage of Ambushing Hits with this weapon is Lucky",
      implicitModTypes = { {} },
      weapon = { PhysicalMin = 17, PhysicalMax = 68, CritChanceBase = 15, AttackRateBase = 1.6, Range = 14 },
      req = { level = 77, dex = 98, int = 78 },
    },
  },
  -- 午夜短剑 (Midnight Dirk / 别名 Midnight Dagger)
  {
    id = "Metadata/Items/Weapons/OneHandWeapons/Daggers/FourDagger7Endgame",
    aliases = { "Midnight Dagger" },
    base = {
      name = "Midnight Dirk",
      type = "Dagger",
      quality = 20,
      socketLimit = 3,
      tags = tags_with({ vaal_basetype = true }),
      implicit = "Ambushing Hits with this weapon inflict Bleeding",
      implicitModTypes = { {} },
      weapon = { PhysicalMin = 16, PhysicalMax = 49, CritChanceBase = 17, AttackRateBase = 1.8, Range = 14 },
      req = { level = 74, dex = 92, int = 72 },
    },
  },
  {
    id = "Metadata/Items/Weapons/OneHandWeapons/Daggers/FourDagger8Endgame",
    base = {
      name = "Ritual Dagger",
      type = "Dagger",
      quality = 20,
      socketLimit = 3,
      tags = tags_with({ vaal_basetype = true }),
      implicit = "Ambushing Hits with this Weapon inflict Corrupted Blood on\nHit equal to (21-37)% of Damage dealt",
      implicitModTypes = { {}, {} },
      weapon = { PhysicalMin = 20, PhysicalMax = 53, CritChanceBase = 16, AttackRateBase = 1.7, Range = 14 },
      req = { level = 78, dex = 100, int = 80 },
    },
  },
  {
    id = "Metadata/Items/Weapons/OneHandWeapons/Daggers/FourDagger9Endgame",
    base = {
      name = "Plate Piercer",
      type = "Dagger",
      quality = 20,
      socketLimit = 3,
      tags = tags_with({ karui_basetype = true }),
      implicit = "Ambushing Hits with this weapon Break (1500-2000) Armour",
      implicitModTypes = { {} },
      weapon = { PhysicalMin = 24, PhysicalMax = 50, CritChanceBase = 15, AttackRateBase = 1.8, Range = 14 },
      req = { level = 75, dex = 94, int = 74 },
    },
  },
  {
    id = "Metadata/Items/Weapons/OneHandWeapons/Daggers/FourDagger10Endgame",
    base = {
      name = "Spectral Kris",
      type = "Dagger",
      quality = 20,
      socketLimit = 3,
      tags = tags_with({ karui_basetype = true }),
      implicit = "+(5-7) to Maximum Darkness",
      implicitModTypes = { {} },
      weapon = { PhysicalMin = 18, PhysicalMax = 55, CritChanceBase = 15, AttackRateBase = 1.75, Range = 14 },
      req = { level = 76, dex = 96, int = 76 },
    },
  },
  {
    id = "Metadata/Items/Weapons/OneHandWeapons/Daggers/FourDagger12Endgame",
    base = {
      name = "Storm Dagger",
      type = "Dagger",
      quality = 20,
      socketLimit = 3,
      tags = tags_with({ oriath_basetype = true }),
      implicit = "Impales inflicted with this Weapon are Electrified",
      implicitModTypes = { {} },
      weapon = { PhysicalMin = 10, PhysicalMax = 60, LightningMin = 4, LightningMax = 25, CritChanceBase = 15, AttackRateBase = 1.7, Range = 14 },
      req = { level = 77, dex = 98, int = 78 },
    },
  },
  -- 翼形匕首 (Winged Dagger — Belmund's Bane 专属基底)
  {
    id = "Metadata/Items/Weapons/OneHandWeapons/Daggers/FourDaggerUnique1",
    base = {
      name = "Winged Dagger",
      type = "Dagger",
      quality = 20,
      hidden = true,
      socketLimit = 3,
      tags = tags_with(nil),
      implicit = "Projectile Attacks Chain an additional time",
      implicitModTypes = { {} },
      weapon = { PhysicalMin = 23, PhysicalMax = 69, CritChanceBase = 15, AttackRateBase = 1.4, Range = 14 },
      req = { level = 61, dex = 69, int = 49 },
    },
  },
  -- 奢华王冠 (Lavish Crown — 圣洁君临 The Hallowed Monarch 基底)
  {
    id = "Metadata/Items/Armours/Helmets/FourHelmetStrInt7",
    base = {
      name = "Lavish Crown",
      type = "Helmet",
      subType = "Armour/Energy Shield",
      quality = 20,
      socketLimit = 3,
      tags = { armour = true, default = true, helmet = true, oriath_basetype = true, str_int_armour = true },
      implicitModTypes = {},
      armour = { Armour = 151, EnergyShield = 43 },
      req = { level = 54, str = 42, int = 42 },
    },
  },
  -- 宝钻 (Diamond — 泉井之心 Heart of the Well / 苍白王谕 Pale King's Writ 基底)
  {
    id = "Metadata/Items/Jewels/JewelPrismatic",
    base = {
      name = "Diamond",
      type = "Jewel",
      tags = { default = true, dexjewel = true, intjewel = true, jewel = true, not_for_sale = true, strjewel = true },
      implicitModTypes = {},
      req = {},
    },
  },
}
