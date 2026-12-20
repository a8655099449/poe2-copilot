# `vendor/pob2-patches/` — PoE 2 1.0 可插拔增量数据补丁层

本目录存放 `poe2-copilot` 针对旧版打包 Headless PoB2（如 `v0.25.0`）缺失的 **PoE 2 1.0 武器基底、主动技能与高频暗金/珠宝** 增量 Lua 数据，由 `packages/pob-bridge/lua/headless_bridge.lua` 在 `HeadlessWrapper.lua` 初始化完成后动态加载。

## 1. 架构与零冲突设计原则

1. **严禁直接改动上游 `vendor/pob2/src/`**：所有增量数据独立置于 `vendor/pob2-patches/`，升级上游 `vendor/pob2` 时不会产生任何源码合并冲突。
2. **严格幂等注册（上游优先）**：
   - `bases_1_0.lua`：若 `data.itemBases[id]`、`data.itemBases[base.name]` 或 `data.itemBasesByName[base.name]` 已存在，自动跳过补丁；同时兼容 `v0.25.0`（`data.itemBases[name]` 直查）与 `v0.26+/v0.27+`（`data.itemBases[id]` + `data.itemBasesByName[name]` 双索引）。
   - `skills_1_0.lua`：若 `data.skills[skillId]` 或 `data.gems[gemId]` 已存在，自动跳过补丁；所有 `SkillType.<Tag>` 引用均先做存在性判空，防止新版枚举在旧版 PoB2 中触发 LuaJIT `table index is nil`。
   - `uniques_1_0.lua`：仅在 `data.uniques[category]` 尚未收录同名暗金时追加模板。
3. **故障隔离与自定义目录**：
   - 加载全程使用 `pcall` 包裹；若目录不存在或单文件异常，仅向 `stderr` 输出诊断信息并静默跳过，绝不阻断 Headless PoB2 启动。
   - 默认自动探测 `<repo>/vendor/pob2-patches`（或打包目录同级 `pob2-patches`），也可通过环境变量 `POE2_POB_PATCH_DIR` 指定自定义补丁目录。

## 2. 数据来源、置信度与建模边界

| 文件 | 首批覆盖条目 | 数据来源与置信度 | 建模边界说明 |
| :--- | :--- | :--- | :--- |
| `bases_1_0.lua` | 1.0 全系匕首基底（含 `Midnight Dirk` / `Midnight Dagger` 午夜短剑、`Winged Dagger` 翼形匕首、`Hexed Blade` / `Witchblade` 巫蛊之刃、`Cinquedea` 五指短剑等）及 `Lavish Crown`（奢华王冠）、`Diamond`（宝钻） | 对齐 PathOfBuilding-PoE2 `v0.27.0` (`Data/Bases/dagger.lua`, `helmet.lua`, `jewel.lua`) 官方导出表（高置信度） | 白字物理/元素点伤、基础暴击率、基础攻速、攻击距离、等级与属性需求 100% 精确还原 |
| `skills_1_0.lua` | `Whirling Blades`（回旋之刃 1~40 级成长表）、`Blade of Night`（暗夜之刃 + `Grasp of Darkness`）、`Eclipse`（黑暗之蚀）、`Batwing Brume`（蝙翼迷雾）、`Maligaro's Extraction`（马雷格罗的完美） | 对齐 PathOfBuilding-PoE2 `v0.27.0` (`Data/Skills/act_dex.lua`, `other.lua`, `Data/Gems.lua`) 官方导出表（高置信度） | `CalcOffence.lua` 可精确计算 `Whirling Blades` / `Blade of Night` 的武器均伤、攻速、暴击率、暴伤与直击 DPS；`Spectral Impale` 引爆与 `Eclipse` 潜行爆发增益由 Core 层 `coverage` 诚实标注为暂未建模 |
| `uniques_1_0.lua` | `Belmund's Bane`（贝尔蒙德之厄）、`Heart of the Well`（泉井之心）、`Pale King's Writ` / `Pale Sovereign's Demand`（苍白王谕）、`The Hallowed Monarch`（圣洁君临） | 对齐 PathOfBuilding-PoE2 `v0.27.0` (`Data/Uniques/dagger.lua`, `jewel.lua`, `helmet.lua`, `Special/Generated.lua`)（高置信度） | 本地物理%、暴击率加成、投射物连锁、额外混沌/元素伤、护盾护甲与全抗等常规词条精确生效；5 层穿刺提取、`Batwing Brume` 联动、亲和条件触发与击杀偷稀有怪词缀由 `coverage` 标注为暂未建模 |

## 3. 上游升级后的删减与校验方法

当 `vendor/pob2` 升级到新版本（如 `v0.27.0+`）后：
1. 运行 `pnpm --filter @poe2-copilot/pob-bridge test` 与 `pnpm --filter @poe2-copilot/core test`，确认幂等跳过逻辑无冲突且 `patchVersion` 正常回报。
2. 检查新版 `vendor/pob2/src/Data/` 是否已原生包含本目录条目；已完整覆盖的条目可从对应 `*_1_0.lua` 中直接移除。
