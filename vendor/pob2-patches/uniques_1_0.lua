--[[
  uniques_1_0.lua — PoE 2 1.0 高频暗金与珠宝模板补丁（幂等注册）。
  数据来源：对齐上游 PathOfBuilding-PoE2 v0.27.0 Data/Uniques/{dagger,jewel,helmet}.lua 与 Special/Generated.lua（高置信度）。
  说明：实际角色导入/换装模拟时，new("Item"):Item(text) 以物品文本行解析词缀；
  此处同步补齐 data.uniques 模板以支持暗金模板查找与基底校验，未建模的复杂触发机制由 Core 层 coverage 诚实上报。
]]

return {
  dagger = {
    {
      name = "Belmund's Bane",
      raw = [[
Belmund's Bane
Winged Dagger
League: Conquerors of Wraeclast
Implicits: 2
Grants Skill: Level (1-20) Batwing Brume
Projectile Attacks Chain an additional time
(200-300)% increased Physical Damage
+(5-7.5)% to Critical Hit Chance
Hits with this Weapon Impale 5 times
Extracting Impales causes you to recover 1% of Extracted damage as life over 4 seconds
Targets you have Extracted Impale from cannot ever recover life
]],
    },
  },
  jewel = {
    {
      name = "Heart of the Well",
      raw = [[
Heart of the Well
Diamond
League: Rise of the Abyssal
Limited to: 1
Gain (6-14)% of Damage as Extra Chaos Damage
Gain (6-14)% of Damage as Extra Lightning Damage
(8-16)% increased Critical Hit Chance
(10-20)% increased Critical Damage Bonus
]],
    },
    {
      name = "Pale King's Writ",
      raw = [[
Pale King's Writ
Diamond
League: Conquerors of Wraeclast
Limited to: 1
(10-20)% increased Global Defences
+(5-10)% to all Elemental Resistances
]],
    },
    {
      name = "Pale Sovereign's Demand",
      raw = [[
Pale Sovereign's Demand
Diamond
League: Conquerors of Wraeclast
Limited to: 1
(10-20)% increased Global Defences
+(5-10)% to all Elemental Resistances
]],
    },
  },
  helmet = {
    {
      name = "The Hallowed Monarch",
      raw = [[
The Hallowed Monarch
Lavish Crown
League: Conquerors of Wraeclast
Implicits: 1
Grants Skill: Level (1-20) Holyflame Link
(150-200)% increased Armour and Energy Shield
+(10-15) to all Attributes
+(10-15)% to all Elemental Resistances
50% increased Light Radius
On Killing a Rare monster, a random Linked Minion gains its Modifiers for 60 seconds
]],
    },
  },
}
