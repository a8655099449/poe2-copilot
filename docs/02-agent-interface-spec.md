# 面向 AGY / Codex 的 Agent-First 接口与协议规范

本文档定义 `poe2-copilot` 对外暴露的所有接口契约。任何新增或修改的工具能力，必须严格遵守本规范，确保 **AGY、Codex CLI、外部脚本与本地前端** 获得 100% 一致、低噪声、高可靠的结构化数据。

- **区服默认约定（CN Only）**：当前所有接口默认且唯一实现 **`realm: "cn"`（《流放之路 2》国服）**——装备/地图剪贴板文本、赛季名称、词缀文案、市集查询与直达链接一律以国服简体中文为准；数据结构保留可选 `realm` 字段以便未来平滑扩展。

---

## 1. 核心设计原则（Agent-First）

1. **三口同源（One Core, Three Surfaces）**
   - 所有业务能力必须先在 `packages/core` 实现为纯 TypeScript Service，在 `packages/contracts` 定义唯一 Zod Schema，再薄封装导出为：
     - **MCP Tool**（`packages/mcp-server`）：供 AGY / Codex 通过 MCP 协议原生调用。
     - **CLI 子命令**（`packages/cli`，前缀 `poe2`）：所有命令**必须支持 `--json`**，供 Codex CLI、Shell 脚本或自动化测试零开销调用。
     - **Local HTTP / WS API**（`apps/daemon`）：供本地战术副屏（`apps/web`）与后台实时告警消费。
   - **严禁在 MCP / CLI / HTTP 层写独立业务逻辑**，三层只做入参解析、调用 Core 与结果序列化。

2. **统一响应信封（Deterministic Envelope）**
   所有 MCP Tool（JSON 内容）、CLI `--json` 输出、HTTP API 统一使用同一响应结构：
   ```ts
   export interface ToolResult<T> {
     ok: boolean;
     data?: T;
     error?: {
       code: string;                  // 稳定机器可读错误码，如 "POB_PARSE_FAILED"
       message: string;               // 人类与 AI 可读的清晰错误原因
       retryable: boolean;            // 是否建议重试
       retryAfterMs?: number;         // 限流场景必须明确给出等待毫秒数
       suggestedNextAction?: string;  // 给 AI Agent 的下一步自恢复建议
     };
     meta: {
       schemaVersion: "1.0";
       source: "pob_engine" | "static_parser" | "trade_api" | "local_store";
       engineVersion?: string;        // 如 PoB2 版本号
       durationMs: number;
       truncated?: boolean;           // 若做了上下文裁剪，必须显式标记
       totalCount?: number;           // 裁剪前的总条数
     };
     hints?: string[];                // 关键事实提示（例如 "未勾选 Boss 预设，以下为普通怪 DPS"）
   }
   ```

3. **上下文防爆原则（Context Budget Discipline）**
   - PoE 2 的完整角色 XML 或 100 件市集装备原始 JSON 极其庞大，直接吐给 Agent 会瞬间撑爆上下文窗口。
   - **强制规范**：
     - 列表与大对象接口默认返回**高信息密度摘要（`detail: "summary"`）**，并提供显式参数按需展开（如 `detail: "full"`、`slot: "Weapon 1"`、`limit: 10`）。
     - 所有原始数据（如完整 PoB2 XML、原始市集 JSON）落盘/缓存后分配短 `id`（如 `build_01`、`item_a9f2`），Agent 后续按 `id` 引用，严禁反复在上下文里来回传递几十 KB 原始文本！

4. **确定性与来源透明（No Silent Guessing）**
   - 任何数值结果必须通过 `meta.source` 标明来源：
     - `pob_engine`：由真实 PoB2 LuaJIT 内核算出（权威值）；
     - `static_parser`：纯静态文本解析（如装备词缀拆解、未经过模拟的地图词缀）；
   - **禁止用启发式估算假装成精确模拟值**；如果 PoB2 引擎未就绪，必须返回明确错误码 `ENGINE_UNAVAILABLE`，并在 `suggestedNextAction` 提示如何初始化引擎。

---

## 2. 命名规范（MCP Tool ↔ CLI ↔ HTTP 一一映射）

| 领域前缀 | 职责 | MCP Tool 命名 | CLI 命令命名 | HTTP 路径 |
| :--- | :--- | :--- | :--- | :--- |
| `system_*` | 引擎健康、版本、限流配额 | `system_status` | `poe2 system status --json` | `GET /api/v1/system/status` |
| `build_*` | 角色导入、管理、快照读取 | `build_import` | `poe2 build import --json` | `POST /api/v1/builds/import` |
| `clipboard_*` | 剪贴板装备/地图解析与历史 | `clipboard_parse_item` | `poe2 clipboard parse --json` | `POST /api/v1/clipboard/parse` |
| `item_*` | 单件装备或珠宝分享 | `item_share` | `poe2 item share --json` | `POST /api/v1/items/share` |
| `sim_*` | 精确伤害/防御模拟、权重、换装与点天赋对比 | `sim_diff_item` / `sim_diff_tree` | `poe2 sim diff-item --json` / `poe2 sim diff-tree --json` | `POST /api/v1/sim/diff-item` / `POST /api/v1/sim/diff-tree` |
| `trade_*` | 词缀查表、结构化低价淘漏、权重检索与合规限流查询 | `trade_lookup_stats` / `trade_search_items` / `trade_build_weighted_query` / `trade_search_and_rank` | `poe2 trade lookup-stats --json` / `poe2 trade search --json` / `poe2 trade query --json` / `poe2 trade rank --json` | `POST /api/v1/trade/lookup-stats` / `POST /api/v1/trade/search` / `POST /api/v1/trade/build-weighted-query` / `POST /api/v1/trade/search-and-rank` |
| `plan_*` | 多部位换装方案持久化、勾选进度、应用到角色与 1:1 离线单文件 HTML 导出 | `plan_create` / `plan_list` / `plan_get` / `plan_export_html` | `poe2 plan create\|list\|get\|export-html --json` | `GET/POST /api/v1/plans*` / `POST /api/v1/plans/export-html` |
| `ui_*` | 驱动桌面端工作台切换视图与绿光预览 | `ui_focus_view` / `ui_preview_tree` / `ui_preview_item` / `ui_preview_plan` | — | `POST /api/v1/ui/action`（WS `ui_action`） |
| `watcher_*` | 后台实时捡漏雷达管理与告警 | `watcher_create` | `poe2 watcher create --json` | `POST /api/v1/watchers` |

---

## 3. V1 全量开放接口清单

### A. 系统与上下文管理（System）
| MCP Tool | 核心入参 | 返回核心字段 | 典型用途 |
| :--- | :--- | :--- | :--- |
| `system_status` | 无 | `pobEngineReady`, `pobVersion`, `activeBuildId`, `watcherCount`, `tradeRateLimitState` | Agent 开场自检底座是否就绪 |
| `system_doctor` | 无 | `engineReady`, `runtime { luajit, pobDir, bridgeScript }`, `env`, `engine { running, version, restarts }`, `hints[]` | 诊断 Headless PoB2 运行环境，给出修复指引（`scripts/setup-pob2.ps1 -CheckOnly`） |

### B. 角色快照与数据输入（Build & Clipboard）

#### 忍者网 HAR 离线预览与统计

| MCP 工具 | CLI | 本机 HTTP POST |
| --- | --- | --- |
| `ninja_import_har({filePath,offset?,limit?})` | `poe2 ninja import-har --file <har> [--offset 0] [--limit 10] --json` | `/api/v1/ninja/import-har` |
| `ninja_analyze_meta({filePath,searchId,section?,topN?,offset?})` | `poe2 ninja analyze-meta --file <har> --search search_1 [--section skills] [--top 10] [--offset 0] --json` | `/api/v1/ninja/analyze-meta` |

两个接口均为只读静态解析，文件上限 64 MiB，按调用重读。MCP/CLI 仅传本机文件路径。HTTP 还可使用 `harText` 替代 `filePath` 提交本机选定的文件正文。无有效响应时返回 `NINJA_HAR_INVALID`，文件读取失败返回 `STORE_IO_ERROR`，无效编号或分组返回 `INVALID_INPUT`。

- 预览返回 `searches`、`characters`、各自总数及 `skipped`。分页同时作用于两个列表。按有效响应顺序分配 `search_1`、`character_1` 等编号，同版本同角色同分享码去重，角色关联行从 1 开始。仅在原文件未变时复用编号。
- 统计默认 `summary` 每组前 5 项，指定分组默认 10 项，页长 1～50，偏移从 0 开始。`rows` 提供去身份化的榜单行，`stats` 保留网站显示的频率、命中、暴击、投射物等非空数值与单位，`dpsMode` 保留原始分类号。每组给出 `scope/denominator/total/entries`，百分比按角色数计，多选可重叠。`matches` 对应筛选全量（`class/skills/keypassives/items/weaponmode/allskills/spiritgems/traits/anointed`），`rows` 对应返回行（`rowSkills/rowPassives/combinations`，组合为无序技能对），`reportedDps` 只含有 DPS 的行（`dpsSkills/damageTypes`，单系超过 50% 视为主导，否则为混合，缺失分布不分类）。中位数仅针对返回行。
- 同版词典按种类和散列值关联，`dictionary` 表示词典名称，`detail` 为详情推断，`category` 为伤害类别。未匹配时只保留 ID。网站显示值不可代替 PoB2。
- `build_import` 的 `poe_ninja_file/poe_ninja_json` 支持可选 `characterId`，多角色必填。CLI 为 `poe2 build import --poe-ninja-file <har> --character character_2 --json`。该操作会保存并切换当前构筑。角色 URL 兼容 `/zh-tw/poe2/builds/...` 与页面的 `snapshotName`。

#### 角色与剪贴板操作

| MCP Tool | 核心入参 | 返回核心字段 | 典型用途 |
| :--- | :--- | :--- | :--- |
| `build_import` | `{ sourceType: "pob_code" \| "pobb_url" \| "xml_file" \| "raw_xml" \| "wegame_file" \| "wegame_json" \| "wegame_share" \| "poe_ninja_url" \| "poe_ninja_file" \| "poe_ninja_json", payload: string, alias?: string }` | `buildId`, `characterSummary`（职业/升华/等级/主技能/精魂） | 导入 PoB2 构筑、国服 WeGame 快照或国际服 poe.ninja 构筑，获得短 `buildId` |
| `build_list` | 无 | 已加载角色列表、`activeBuildId` 和 `playerBuildId` | 查看当前构筑和已标记的玩家角色 |
| `build_save` | `{buildId, mode: "overwrite" 或 "save_as", alias?, gear?, activeWeaponSet?: 1 或 2, treeHashes?, treeJewels?, skills?, backpack?}` | 保存 JSON、索引及 PoB2 XML | CLI `poe2 build save --file <参数JSON> --json` / REST `POST /api/v1/builds/:buildId/save` |
| `build_export` | `{buildId, detail?: "summary" 或 "full" 或 "share"}` | 默认返回 `build` 摘要，`full` 返回 `bundle`，`share` 返回单行 `shareCode` | CLI `poe2 build export --build <ID> [--full \| --share] --json` / REST `POST /api/v1/builds/export` |
| `build_select` | `{selection: "active" 或 "player", buildId: string 或 null}` | 设置或清除指定角色选择，返回 `selection` 和 `buildId` | CLI `poe2 build select` 或 `poe2 build player`，加 `--build <ID>` 或 `--clear` 和 `--json` / REST `POST /api/v1/builds/select` |
| `build_delete` | `{buildId, confirm: true}` | 玩家明确确认后永久删除本地角色存档，返回删除的 ID 和新的当前构筑、玩家角色 ID | CLI `poe2 build delete --build <ID> --confirm --json` / REST `POST /api/v1/builds/delete` |
| `build_inspect` | `{ buildId, section?: "summary" \| "gear" \| "skills" \| "defense" \| "spirit" \| "tree" \| "backpack", slot?: string }` | 按需返回结构化角色详情（防上下文爆炸） | 查当前装备、抗性、精魂、技能连法 |
| `clipboard_read_latest` | `{ autoParse?: boolean }` | 读取并解析当前 Windows 剪贴板中的装备/异界地图 | 玩家游戏里按 `Ctrl+C` 后直接让 AI 鉴宝 |
| `clipboard_parse_text` | `{ rawText: string }` | `kind: "equipment" \| "waystone" \| "gem" \| "currency"`, 结构化词缀、底材、物等、槽位 | 解析任意文本来源的装备或 T15 地图词缀 |

> **M1.2 实现备注**
> - `build_import` 的 `sourceType="character_bundle"` 接收导出结果中 `bundle` 字段的 JSON 字符串。CLI 使用 `poe2 build import --bundle-file <角色文件> --json`。
> - `build_export(detail="share")` 将已保存版本压缩为 `POE2C1-` 开头的角色分享码。可在「新建角色」粘贴，或调用 `build_import(sourceType="character_code")`。CLI 使用 `--share-code <分享码>` 或 `--share-code-file <文本路径>`。
> - `clipboard_parse_text` 的 `data.item` 为完整 `ParsedItem`；换界石额外返回 `waystone.tier`（T1~T16）、`monsterLevel`、掉落加成与 `dangerTags[]`（高危词缀静态标签）及 `dangerScore`（标签严重度加权和，仅用于风险排序，不是模拟数值）。
> - `clipboard_read_latest` 默认 `autoParse=true` 仅返回结构化结果；`autoParse=false` 时按 `maxRawChars` 裁剪原文并置 `meta.truncated=true`。
> - `system_status` 的 `pobEngineReady/pobVersion` 取决于 PoB2 运行环境探测结果（`vendor/luajit` + `vendor/pob2` 或对应环境变量），未就绪时在 `hints` 中提示运行 `poe2 system doctor --json`。
> - `build_inspect(section="defense")`：PoB2 构筑由 Headless PoB2 精确计算（`meta.source="pob_engine"`）；引擎未就绪时返回 `ENGINE_UNAVAILABLE`（`retryable=true`），严禁用静态启发式冒充防御面板。WeGame 快照构筑改为返回官方面板静态体检（见下）。
> - `build_import` 的 `sourceType="pobb_url"` 需要联网拉取，仍返回 `UNSUPPORTED_OPERATION`；请改用 `pob_code` / `xml_file` / `raw_xml` / `wegame_file` / `wegame_json` / `wegame_share` / `poe_ninja_url` / `poe_ninja_file` / `poe_ninja_json`。
> - `poe_ninja_url` 解析 `https://poe.ninja/poe2/builds/<league>/character/<account>/<name>` 并两段式提取 `pathOfBuildingExport` 解码入库；若遇 Cloudflare HTTP 403 拦截则直接返回 `UNSUPPORTED_OPERATION` 与降级指引（不做绕过），可改用浏览器复制 PoB 码（`pob_code`）或导出 `.har` / 角色 JSON 走 `poe_ninja_file` / `poe_ninja_json`。
> - 忍者网链接、JSON 和 HAR 导入会保留角色响应里的名字，链接导入可回退到 URL 中的角色名。手动设置的 `alias` 优先显示。仅有 PoB 分享码时，角色名取 XML 中的 `characterName`（若有）。
> - PoB2 与忍者网技能读取活动技能方案，以原始组号 `pobIndex` 匹配 `mainSocketGroup` 并返回 `isMain`。不同武器组、装备来源及辅助组合仍保留在 `skills` 内。默认最多返回 30 组，`build_inspect(section="skills", slot="*")` 可读取完整列表。
> - `build_inspect(section="tree")` 的 `tree.questStats` 包含 WeGame 记录的永久奖励，或 PoB2 活动配置组中明确启用的固定奖励和已选奖励。未记录、关闭或未选择的奖励不会列出。

> **M1.5 WeGame 快照备注**
> - `wegame_share`（WeGame 分享链接 `https://www.wegame.com.cn/helper/poe2/#/share/<code>` 或纯 `share_code`）走官方匿名 `Get*` 接口两段式拉取（零 Cookie），组装 `wegame_poe2_profile_snapshot_v1` 后与 `wegame_json` 同路解析；导入前剥离 `openid / role_id / account_name / share_code`。
> - `wegame_file`（本地 `.json` 路径）与 `wegame_json`（原始快照字符串）导入 `wegame_poe2_profile_snapshot_v1`；`roleInfo`、`panelAttr`、`equipments`、`talentTree`、`jewels`、`skills`、`skillsDps` 全部离线解析，`meta.source="static_parser"`。
> - 装备稀有度：`RunicRare → rare`、`RunicUnique → unique`，`frameTypeId` 含 `Runic` 时 `GearSlot.runic=true`，符文词缀单独挂在 `runeMods[]`；`Foil`（闪箔暗金）稀有度归 `unique` 并置 `GearSlot.foil=true`；`GearSlot.slotIndex` 记录 WeGame `item.x`（Flask `0=左药剂 / 1=右药剂 / 2~4=咒符`），`build_inspect(section="gear")` 列表模式即回传 `slotIndex / foil / socketedRunes[]`；`mods[]` 为清洗后的 implicit/explicit/enchant/rune/utility 合并去重文本。
> - 富文本 `[Keyword|中文]` 统一清洗为中文；`jewels.jewel_data` 作为二次序列化 JSON 安全解析，输出 `tree.jewelCount` 与 `tree.jewels[]`（含 `icon` 与 `rarity`：0 普通 / 1 魔法 / 2 稀有 / 3 暗金）；技能宝石保留 `icon`（物品图标）、`gemSkillIcon`（WeGame `gemSkill` 技能图标）、`levelText`（如 `20(最高等级)`）与清洗后的 `descriptions[]`；`skillsDps` 内部英文 id 经白名单关联中文名，未匹配项 `skillName=null`。
> - 官方面板挂载在 `BuildDetail.officialPanel`：生命/护盾/魔力/精魂、护甲/闪避/格挡、四抗、移速、三球上限、三属性与官方技能 DPS；`build_inspect(section="summary"|"defense")` 会回传，`spirit.max` 取自 `panelAttr.spirit`。
> - `build_inspect(section="summary")` 在 WeGame 快照中能确认国服联赛时返回 `cnLeague`。联赛未知时省略该字段。
> - `build_inspect(section="defense")` 对 WeGame 构筑返回 `officialPanel + vulnerabilities[]`（抗性未达 75%、混沌为负、生命池偏低），`meta.source="local_store"` 且 hints 明确声明「不含一击线 Max Hit」。
> - WeGame 快照会在 Core 内确定性转换为 PoB2 XML（`wegameToPobXml`），4 个 `sim_*` 可直接对 WeGame 构筑出真实引擎数值；转换告警（未知基底/未翻译词缀等）会进入 `hints`，绝不静默编造。引擎缺失时统一 `ENGINE_UNAVAILABLE`，不得把官方 DPS 冒充 `pob_engine`。
> - 零 Cookie 浏览器导出书签与完整操作步骤见 `docs/wegame-sync-guide.md`。

### C. 确定性模拟与诊断引擎（Simulator — 核心大脑接口）
| MCP Tool | 核心入参 | 返回核心字段 | 典型用途 |
| :--- | :--- | :--- | :--- |
| `sim_calc_stats` | `{ buildId, preset?: "mapping" \| "pinnacle_boss", mapMods?: string[], mainSkillOverride?: string, nodesOverride?: number[], gearOverride?: GearSlot[], jewelsOverride?: TreeJewel[], skillsOverride?: SkillGroup[], weaponSetOverride?: 1 \| 2 }` | `fullDps`, `characterStats?`, `combatDetails?`, `coverage?`, `weaponSetUsed?`, `ehp`, `maxHit`, `resists`, `spirit`, `recovery` | 用 PoB2 计算已保存构筑或临时草稿的面板与 1.0 机制覆盖率 |

`sim_calc_stats` 的天赋、装备、珠宝和技能覆盖字段接收完整列表。省略时沿用存档值，传空数组时清空对应列表。`mainSkillOverride` 支持传入中/英文主动技能名（如 `"回旋之刃"` / `"Whirling Blades"`）临时指定本次计算的主技能组，不修改已保存构筑。草稿字段 `weaponSetOverride` 可临时切换武器组，`weaponSetUsed` 返回 PoB2 主技能实际使用的武器组。若主技能只能使用另一套武器，两者可能不同。`build_inspect(section="summary")` 的 `activeWeaponSet` 来自导入或保存时的构筑配置。CLI 使用 `poe2 sim calc --build <buildId> [--main-skill <技能名>] [--draft-file <JSON>] --json` 读取所需的覆盖字段。模拟在内存中进行，`characterStats` 提供 PoB2 计算的三维、资源、移动速度、防御与充能上限。

`combatDetails.dpsScope` 区分已配置技能的综合秒伤（`full`）和主技能秒伤（`main_skill`）。主技能秒伤采用 PoB2 的 `CombinedDPS`，按单次伤害显示的技能采用 `TotalDPS`。原 `fullDps` 字段保持既有取值顺序。综合贡献按伤害降序返回前 20 项，`contributionCount` 表示总项数。平均击中、命中率、有效暴击率、点燃、流血、中毒和魔力数据采用当前主技能的计算环境。双持技能可用 `averageHitByWeapon` 查看主副手的平均击中。`combatDetails.damageBreakdown` 拆解主技能的直击/持续 DPS 占比、五系伤害占比（`types`）与核心乘区指标（`scaling`：频率、暴伤倍率、主导伤害类型 `Increased %` 池、`More` 乘积、敌人抗性与穿透及技能标签）；`combatDetails.skillBreakdown` 按 DPS 降序返回全部已启用且有伤害的技能（含触发技能 `triggeredBy` 与召唤物技能，不依赖是否勾选 `FullDPS`），上限 20 项，总数记于 `skillBreakdownCount`。`coverage`（`{ dpsReliable, activeMainSkill, unmodeledSkills, unmodeledItems, unmodeledMods, patchVersion }`）如实汇报当前实际计算主技能、已加载的 `vendor/pob2-patches` 版本及 PoB2 尚未建模的 1.0 复杂爆发联动机制（如 `灵体穿刺` 层数引爆、`贝尔蒙德之厄` 5 层穿刺提取与 `蝙翼迷雾`、`苍白王谕` 亲和条件、`圣洁君临` 偷取稀有怪词缀），存在未建模技能或暗金机制时强制置 `dpsReliable=false`。每秒耗蓝 `mana.sustainedCost` 由 PoB2 提供，净变化为当前计算条件下的估算，遇到百分比耗蓝或缺少已知速率时留空。`resists.overcap` 返回抗性超过实际最大抗性的余量，`recovery` 另含偷取速率、单次击回、护盾充能与延迟。值缺失时为 `null` 或省略。
| `sim_diagnose_defense` | `{ buildId, mapTextOrMods?: string \| string[], targetTier?: number（默认 15） }` | `riskLevel`, `vulnerabilities[]`（如混沌抗缺口、物理一击线偏低、异常阈值不足、地图致命词缀冲突）, `baseline`, `withMapMods`, `waystoneDangerTags[]`, `waystoneDangerScore` | **专治“为什么 T15 老猝死”**的结构化诊断证据包 |
| `sim_stat_weights` | `{ buildId, metric?: "dps" \| "ehp" \| "balanced", topN?: number（默认 10） }` | 每条词缀单位增量带来的精确百分比收益（如 `+1 Projectile Skill: +9.4% DPS`, `+10% Attack Speed: +4.1% DPS`） | 告诉 AI 和市集搜索“哪条词缀最值钱” |
| `sim_diff_item` | `{ buildId, slot: string, itemText?: string, item?: ParsedItem, preset?: "mapping" \| "pinnacle_boss" }`（`itemText` 与 `item` 二选一；`itemText` 若为国服剪贴板原文会自动解析并翻译） | `dpsDeltaPct`, `ehpDeltaPct`, `maxHitDelta`, `resistDelta`, `attributeShortfalls[]`, `spiritDelta`, `requirementBroken: boolean`, `coverage?` | 模拟单件新装备穿到当前槽位的精确红绿对比 |
| `sim_diff_tree` | `{ buildId, nodes?: number[], addNodes?: number[], removeNodes?: number[], preset?: "mapping" \| "pinnacle_boss", mapMods?: string[] }`（至少提供 `nodes`、`addNodes` 或 `removeNodes` 之一） | `baselineNodeCount`, `candidateNodeCount`, `netNodeDelta`, `addedNodes`, `removedNodes`, `finalNodes`, `dpsDeltaPct`, `ehpDeltaPct`, `lifeDelta`, `energyShieldDelta`, `manaDelta`, `spiritDelta`, `maxHitDelta`, `resistDelta`, `baseline`, `candidate` | 在已保存构筑上假设性加减或重设天赋节点并输出 PoB2 面板变化，不修改基准存档 |
| `sim_batch_rank` | `{ buildId, slot: string, candidates: Array<{ id, itemText, priceChaosOrDiv? }>, constraints?: { keepResCapped?, maxBudgetDiv? } }` | 按“每花 1D 提升率”或“总提升率”排序的 Top-N 榜单 + 淘汰原因 | 把市集搜回来的 30~50 件装备瞬间全算一遍挑出神装 |

> **M1.2 实现备注**
> - 5 个 `sim_*` 工具均由 Headless PoB2（LuaJIT 子进程）产出，`meta.source="pob_engine"`，并在 `meta.engineVersion` 回报引擎版本；引擎缺失时统一返回 `ENGINE_UNAVAILABLE`（`retryable=true`）。
> - `headless_bridge.lua` 在加载上游 `HeadlessWrapper.lua` 后会自动以幂等方式按需挂载 `vendor/pob2-patches/`（可通过 `POE2_POB_PATCH_DIR` 覆盖路径，缺目录时静默跳过），补充上游 PoB2 尚未收录的 1.0 基底、技能与暗金可建模词条，并通过 `coverage.patchVersion` 回报补丁版本；若未来上游已收录同名条目则自动以上游为准。
> - 子进程偶发崩溃时，`LuaJitPobProcessAdapter` 会在内部静默清理、拉起干净实例并自动重试 1 次；若重试仍崩溃或遇请求超时（`calc_stats/diff_item` ≤ 3s、`stat_weights` ≤ 15s），立即熔断并返回 `ENGINE_RESTARTED`（`retryable=true`）。
> - `mapMods` / `mapTextOrMods` 属于假设性模拟：引擎在临时副本内计算，绝不写回已保存的 Build XML；`sim_diagnose_defense` 会同时返回静态 `waystoneDangerTags/dangerScore` 与引擎实际面板掉幅两张证据。
> - `sim_batch_rank` 属于 Phase 2 批量能力，当前未开放（返回 `UNSUPPORTED_OPERATION`）。
> - `sim_diff_item` 的国服剪贴板物品由 `parsedItemToPobText` 转成 PoB2 英文物品文本：未识别基底或未翻译词缀会使模拟失败/给出 `hints` 警告与 `coverage` 标注，禁止绕过警告假装精确。

### D. 市集查询与合规捡漏（Trade — M2 已开放）
| MCP Tool | 核心入参 | 返回核心字段 | 典型用途 |
| :--- | :--- | :--- | :--- |
| `item_share` | `{ item: { kind, gear: GearSlot } }` 或 `{ code, league?, affixMinPercent? }` | `{ action: "encoded", code }` 或 `{ action: "decoded", item, market? }` | 生成或读取单件装备、珠宝的分享码 |
| `trade_item_link` | `{ kind?: "equipment" \| "jewel", name?, baseType?, rarity?, league?, affixes?, affixMinPercent? }`，联赛默认「瓦尔克拉斯征服者」 | `realm="cn"`、`league`、`query`、`webUrl`、可选 `listingWebUrl`、`similarWebUrl` 和 `baseWebUrl` | 生成国服装备或珠宝的一口价搜索链接 |
| `trade_lookup_stats` | `{ query: string, group?: string, slot?: string, limit?: number（默认 15） }` | `entries[]`（`statId`、`group`、`text`、`isLocal`、`recommendedGroupType`）、`totalMatched`、`source` | 毫秒级查询国服市集官方词缀 ID，自动识别武器/防具/盾牌 `(区域)` 与全局词缀 |
| `trade_search_items` | `{ league?, realm?="cn", slot?, category?, name?, baseType?, rarity?, minIlvl?, maxLevel?, corrupted?, minSockets?, maxPrice?, priceCurrency?="exalted"\|"divine"\|"chaos"\|"exalted_equivalent", statGroups?: Array<{ type: "and"\|"count"\|"weight"\|"not", min?, minWeight?, filters: Array<{ statId?, query?, group?, min?, max?, weight? }> }>, sort?="price_asc"\|"price_desc"\|"weight_desc", limit?=10, simulateWithBuildId?, simulateSlot?, preset?="mapping"\|"pinnacle_boss", buildDirectLinks?=true, verifyDirectLinks?=false }` | `candidates[]`（价格、卖家、完整词缀、零额外请求生成的 `H4sI...` 单品直达链接 `directUrl`、可直接穿戴的 `gearItem`、可选 PoB2 对比 `simDiff`）、`resolvedStats[]`、`webUrl`、`degraded`、`rateLimit` | 结构化低价升序淘漏（一口价 `status.option="securable"`）+ Headless PoB2 批量试穿 + 单品直达码 |
| `trade_build_weighted_query` | `{ buildId, slot: string, league?: string（默认「瓦尔克拉斯征服者」）, realm?: "cn" \| "intl"（默认 cn）, maxPriceDiv?: number, topN?: number（1~12，默认 6）, statIdOverrides?: Record<string, string> }` | `query`（官方 Weighted Sum Query，强制 `status.option="securable"`）、`weights[]`（已核实的 `statId` 与每单位权重）、`searchId`、`complexity`、`total`、`webUrl`、`degraded` | 把 `sim_stat_weights` 一键换算成官方市集加权检索条件与直达链接 |
| `trade_search_and_rank` | 同上，另加 `limit?: number`（1~30，默认 10）、`preset?: "mapping" \| "pinnacle_boss"` | `ranked[]`（`id`/`name`/`baseType`/`price`/`sellerOnline`/`dpsDeltaPct`/`ehpDeltaPct`/`spiritDelta`/`resistDeltaFire`/`resistDeltaChaos`/`requirementBroken`/`score`/`engineWarnings`/`webUrl`）、`fetchedCount`、`total`、`rateLimit`、`degraded` | 合规拉取 10~30 件挂单，逐件送入内置 PoB2 做真实换装模拟，输出捡漏排名卡片 |
| `watcher_*` | — | — | 后台实时雷达属后续里程碑，当前未开放（`UNSUPPORTED_OPERATION`） |

### E. 换装方案工作台与 1:1 离线 HTML 导出（UpgradePlan & HTML Exporter）
| MCP Tool | 核心入参 | 返回核心字段 | 典型用途 |
| :--- | :--- | :--- | :--- |
| `plan_create` | `{ planId?, buildId, title, summary?, budgetLabel?, slotChanges: Array<{ slot, newItem, replacedItem?, priceLabel?, seller?, tradeUrl?, tierNote?, status?, backups? }>, treeNodesOverride?, anointRecommendation?, notes?, preset? }` | `{ plan: UpgradePlan }`（含 PoB2 自动计算的 `beforeStats` 与 `afterStats`） | 创建或更新多部位换装方案（落盘 `<dataDir>/plans/<planId>.json`） |
| `plan_list` | `{ buildId? }` | `{ plans: PlanSummary[] }`（含 `slotCount`、`boughtCount`、`dpsBefore/After`、`ehpBefore/After`） | 列出指定角色或全部角色的换装方案摘要 |
| `plan_get` | `{ planId }` | `{ plan: UpgradePlan }` | 读取单份换装方案完整内容与购物清单状态 |
| `plan_export_html` | `{ planId?, buildId?, outputPath?, embedTree?=true }`（`planId` 与 `buildId` 至少传一；仅传 `buildId` 时导出当前角色裸快照工作台） | `{ planId, buildId, title, filePath, fileName, bytes, previewUrl }` | 1 秒导出零外部脚本依赖的 1:1 暗金风单文件 `.html`（严格转义 `</script>` 并校验绝不泄露 `POESESSID`/`POETOKEN`） |
| `ui_preview_plan` | `{ buildId, planId, message? }` | `{ delivered: true, action }` | 通过 WebSocket `ui_action` 驱动桌面端切换到目标角色并开启绿光换装预览 |

> **M2 实现备注**
> - `trade_item_link` 优先按暗金名称搜索，其余物品按基底和已知稀有度过滤。珠宝缺少可识别名称和基底时返回珠宝分类筛选，并在 `hints` 提示。查询条件在本机编码到网页链接，浏览器打开后使用用户当前的官方市集会话。CLI 使用 `poe2 trade item-link --base 裂隙戒指 --rarity rare --league 瓦尔克拉斯征服者 --json`。旧配置中的「标准」按「永久」处理。
> - 基底与暗金按国服官方目录快照匹配，已核验的英文名称、旧译名均可作为别名。暗金名称和基底只有在官方目录中成对出现才会一起提交。目录未确认组合时可按已知暗金名称搜索，并在 `hints` 说明；无法识别的装备会返回错误。构建期更新目录的方法见 [第三方数据](third-party-notices.md)。
> - `affixes` 可提供 `explicitMods`、`implicitMods`、`enchantMods` 和 `runeMods` 字符串数组。旧物品仅有 `mods` 时按显式词缀匹配。可唯一识别的词缀加入同一个 AND 分组。单一非负数值作为最低值，其他可识别词缀仅匹配词缀本身。未匹配的条数见 `hints`。CLI 可通过 `--affixes-file` 传入同结构的 JSON。
> - `webUrl`、`query` 和兼容字段 `listingWebUrl` 带入已识别词缀，基底与增幅器词缀默认关闭，可在集市手动勾选。单个非负数值的下限按 `floor(原数值 × affixMinPercent / 100)` 计算。`affixMinPercent` 接受 0～100 的整数，默认 80；设为 0 时，已启用的词缀只校验存在，数值下限留空。桌面端在「设置 → 词缀数值下限」调整，CLI 的 `trade item-link` 和 `item share` 通过 `--affix-min-percent` 设置。珠宝缺少基底时使用珠宝类别。接口保留 `similarWebUrl`（最多要求命中两条显式词缀，数值不限）和 `baseWebUrl`（仅基本条件，用于排查基底问题）。物品分享码解码的 `hints` 包含词缀匹配数量。
> - `item_share` 在本机生成 `POE2I1-` 开头的单件快照，保留基底、物等、词缀、装备属性及可用的模拟原文。解码返回同一份属性快照，能识别国服搜索条件时附上 `market`，联赛由调用方选择，默认「瓦尔克拉斯征服者」。CLI 可通过 `poe2 item share --file item.json --json` 编码 `{ kind, gear }`，通过 `poe2 item share --code <代码> --league <联赛> --json` 解码。编码会清理原物品编号、备注、原珠宝孔和图片链接。
> - 所有市集请求必须经过 `TradeRateLimiter`：严格解析 `X-Rate-Limit-Policy / X-Rate-Limit-Rules / X-Rate-Limit-Ip / X-Rate-Limit-Ip-State`，429 时按 `Retry-After` 全局退避并返回 `TRADE_RATE_LIMITED`（含 `retryAfterMs`）；严禁并发绕过官方限流。当前限流快照会随 `trade_search_and_rank.rateLimit` 与 `system_status.tradeRateLimitState` 回传。
> - 国服 `POST https://poe.game.qq.com/api/trade2/...` 需要通过客户端「设置 → 国服市集授权」或本机 `POE2_CN_POESESSID` 配置会话 Cookie（`GET/POST/DELETE /api/v1/trade/auth` 仅在本机管理且只返回脱敏状态，绝不回显明文、绝不写入 Git 或 ToolResult）；国际服 `www.pathofexile.com` 支持匿名。未授权（401/403）、限流或网络失败时 `degraded=true`，仍返回查询条件与 `webUrl` 网页直达（L0 降级），绝不自动密语 / 点击 / 买货。
> - 检索查询统一 `sort: { price: "asc" }` 并强制 `status.option="securable"`（一口价）；挂单物品由 `tradeListingToPobText` 转为 PoB2 英文物品文本后逐件走 `diffItem`，未识别基底/词缀会在 `engineWarnings` 与 `hints` 中暴露，禁止静默失真。
> - `score = dpsDeltaPct + 0.5 × ehpDeltaPct`（仅当 `requirementBroken=false` 且双增量为数值时给出，否则 `null` 并排后）。

---

## 4. 标准化错误码约定

| 错误码 | 含义 | `retryable` | `suggestedNextAction` 示例 |
| :--- | :--- | :---: | :--- |
| `BUILD_NOT_FOUND` | 指定的 `buildId` 不存在 | `false` | 调用 `build_list` 查看可用 ID，或调用 `build_import` 重新导入 |
| `PLAN_NOT_FOUND` | 指定的 `planId` 换装方案不存在 | `false` | 调用 `plan_list` 查看可用方案 ID，或调用 `plan_create` 创建新方案 |
| `POB_PARSE_FAILED` | PoB2 分享码或 XML 格式异常 | `false` | 请确认是否为 PoE 2 版本 PoB 分享码，而非 PoE 1 |
| `CLIPBOARD_NOT_POE2_ITEM` | 剪贴板内容不是 PoE 2 物品/地图文本 | `false` | 提示用户在游戏内鼠标悬停装备后按 `Ctrl+C` |
| `ENGINE_UNAVAILABLE` | Headless PoB2 (LuaJIT) 进程未就绪或引擎输出异常 | `true` | 运行 `poe2 system doctor` 检查 LuaJIT 与 PoB2 数据目录 |
| `ENGINE_RESTARTED` | 引擎请求超时或子进程崩溃，已熔断清理并准备重启 | `true` | 直接重试一次；`system doctor` 可查看 `engine.restarts` 累计次数 |
| `TRADE_RATE_LIMITED` | 触发 GGG API 限流保护（本地主动退避） | `true` | 等待 `retryAfterMs` 后重试，或缩小查询并发 |
| `COMPLIANCE_BLOCKED` | 请求试图执行被禁止的操作（如绕过限流或自动化交易） | `false` | 本工具严禁自动化交易操作，请改为生成跳转链接由用户人工确认 |
| `CLIPBOARD_READ_FAILED` | 读取系统剪贴板失败（空剪贴板、无权限或平台不支持） | `true` | 确认当前为 Windows 且剪贴板含文本；必要时重新 Ctrl+C，或改用 `clipboard_parse_text` |
| `INVALID_INPUT` | 工具入参未通过 Zod 契约校验 | `false` | 检查参数名称与类型是否符合本规范的 Input Schema |
| `STORE_IO_ERROR` | 本地 BuildStore 读写失败 | `true` | 检查 `data/builds` 目录权限与磁盘空间后重试 |
| `UNSUPPORTED_OPERATION` | 当前里程碑尚未支持该操作（如 `pobb_url` 导入、`sim_batch_rank`） | `false` | 改用当前里程碑已开放的能力 |
| `INTERNAL_ERROR` | 未预期的内部错误 | `true` | 重试一次；持续出现则记录调用参数并反馈维护者 |

---

## 5. 双端集成配置规范（开箱即用）

### AGY / Codex MCP 接入方式
完成 `packages/mcp-server` 后，项目提供一条零配置启动命令：
```json
{
  "mcpServers": {
    "poe2-copilot": {
      "command": "node",
      "args": ["<path-to-repo>/packages/mcp-server/dist/index.js"]
    }
  }
}
```
同时 `packages/cli` 注册全局/本地命令 `poe2`，Codex CLI 可在终端中直接执行 `poe2 sim diagnose-defense --build <id> --json` 获取结构化结果。

---

## 6. 本地守护服务（`apps/daemon`）HTTP / WS 契约（M2A）

`apps/daemon` 是 `packages/core` 的薄 HTTP/WS 适配层：不实现业务逻辑，全部复用同一 `Poe2CoreService`，返回与 MCP / CLI 完全一致的 `ToolResult<T>` 信封（非法入参映射为 `INVALID_INPUT`，不返回裸堆栈）。

### 6.1 启动与安全边界
- `pnpm dev:daemon`（开发热重载）或 `pnpm --filter @poe2-copilot/daemon start`（生产），默认监听 `127.0.0.1:18888`。
- `--port <n>` 或环境变量 `POE2_DAEMON_PORT` 覆盖端口；**仅绑定本机回环地址，绝不监听 0.0.0.0 / 公网**。
- 存在 `apps/web/dist` 时，非 `/api/*` 与 `/ws` 请求自动托管副屏静态资源（含 SPA fallback）；未构建时仅提供 API。
- 剪贴板监听为**只读轮询**（间隔 ≥ 800ms），绝不注入游戏进程、不模拟任何游戏操作；默认关闭。

### 6.2 REST 路由（全部返回 `ToolResult<T>`）

| 方法 | 路径 | 入参（Zod，全部来自 `packages/contracts`） |
| :--- | :--- | :--- |
| GET | `/api/v1/system/status` | 无 |
| GET | `/api/v1/system/doctor` | 无 |
| GET | `/api/v1/system/mcp-config` | 无（返回可复制的 `mcpServers` JSON 片段，指向本机 `mcp-server/dist/index.js`） |
| GET | `/api/v1/system/update` | 无（安装版 UI 专用，返回 `DesktopUpdate`；`?refresh=1` 强制刷新） |
| GET | `/api/v1/system/update/state` | 无（安装版 UI 专用，返回 `DesktopUpdateRuntimeState`：`{ canSelfUpdate, installer, skippedVersions }`） |
| POST | `/api/v1/system/update/skip` | `DesktopUpdateVersionInput`：`{ version }`（本机回环 Origin 保护，跳过该版本的自动弹窗） |
| POST | `/api/v1/system/update/download` | `DesktopUpdateVersionInput`：`{ version }`（本机回环 Origin 保护，后台下载、校验 SHA-256 并自动完成后台原位安装） |
| POST | `/api/v1/system/update/cancel` | `{}`（本机回环 Origin 保护，取消进行中的后台下载并重置为 `idle`） |
| POST | `/api/v1/system/update/install` | `DesktopUpdateVersionInput`：`{ version }`（本机回环 Origin 保护，就绪后退出旧进程并拉起新版本客户端） |
| GET | `/api/v1/builds` | 无 |
| POST | `/api/v1/builds/import` | `BuildImportInput`（含角色文件 `character_bundle`，完整来源见第 3 节） |
| POST | `/api/v1/builds/export` | `BuildExportInput`，`full` 返回角色文件，`share` 返回角色分享码 |
| POST | `/api/v1/builds/select` | `BuildSelectInput`，选择当前构筑或保存玩家角色标记 |
| POST | `/api/v1/builds/delete` | `BuildDeleteInput`，确认后删除角色 |
| GET | `/api/v1/builds/:buildId/inspect` | query `section`（默认 `summary`）、可选 `slot` |
| POST | `/api/v1/clipboard/parse` | `ClipboardParseTextInput` |
| POST | `/api/v1/clipboard/read` | `ClipboardReadLatestInput` |
| POST | `/api/v1/clipboard/watch` | `ClipboardWatchInput`：`{enabled, intervalMs>=800}`（UI 专用，非 Agent 工具） |
| GET | `/api/v1/clipboard/watch` | 无（返回当前监听状态） |
| POST | `/api/v1/sim/calc-stats` | `SimCalcStatsInput` |
| POST | `/api/v1/sim/diagnose-defense` | `SimDiagnoseDefenseInput` |
| POST | `/api/v1/sim/stat-weights` | `SimStatWeightsInput` |
| POST | `/api/v1/sim/diff-item` | `SimDiffItemInput` |
| POST | `/api/v1/agent/activity` | `AgentActivityHttpInputSchema`（见第 8 节） |
| POST | `/api/v1/trade/item-link` | `TradeItemLinkInput` |
| GET / POST / DELETE | `/api/v1/trade/auth` | `TradeAuthUpdateInput`（支持 `cookieInput` 粘贴 Chrome `Copy as cURL`、完整 `Cookie` 或 `poeSessionId`；本地白名单仅保存 `POESESSID` + `POETOKEN`，返回 `hasToken` 与脱敏 `maskedHint`） |
| POST | `/api/v1/trade/lookup-stats` | `TradeLookupStatsInput` |
| POST | `/api/v1/trade/search` | `TradeSearchItemsInput` |
| GET | `/api/v1/plans` | query 可选 `buildId` |
| POST | `/api/v1/plans` | `PlanCreateInput` |
| GET / DELETE | `/api/v1/plans/:planId` | 路径 `planId` |
| PATCH | `/api/v1/plans/:planId/items/:slot` | `{ status: "pending" \| "pre_bought" \| "bought" }` |
| POST | `/api/v1/plans/:planId/apply` | `{ onlyBought?: boolean }`（将方案新装写入角色存档并把退换旧装移入背包） |
| POST | `/api/v1/plans/export-html` | `PlanExportHtmlInput` |
| GET | `/api/v1/plans/exports/:fileName` | 仅限默认导出目录内的 `.html` 文件（带严格沙盒 CSP，支持 `?download=1` 附件下载） |
| POST | `/api/v1/ui/action` | `UiAction`（支持 `focus_view` / `preview_tree` / `preview_item` / `preview_plan` / `notify`） |
| POST | `/api/v1/items/share` | `ItemShareInput` |

未知 `/api/*` 路由返回 HTTP 404 + `INVALID_INPUT` 信封；请求体非法 JSON 返回 HTTP 400 + `INVALID_INPUT`。

### 6.3 WebSocket `GET /ws`

服务端推送统一事件结构 `{ "type": ..., "at": ISO-8601, "payload": ... }`：

| 事件 | 触发时机 | payload |
| :--- | :--- | :--- |
| `build_imported` | 任意来源（REST / 剪贴板）成功导入构筑 | `{ build: BuildSummary }` |
| `build_deleted` | 成功删除角色 | `{ buildId, activeBuildId, playerBuildId }` |
| `clipboard_parsed` | `clipboard/parse`、`clipboard/read` 或只读监听成功解析 | `{ item: ParsedItem, rawLength: number }` |
| `daemon_heartbeat` | 建立连接立即发送一次，之后默认每 30 秒 | `{ uptimeMs: number }` |
| `agent_activity_snapshot` | 建立连接时补录最近的 AI 活动，按接收顺序排列 | `{ entries: AgentActivityEntry[], truncated: boolean }` |
| `agent_activity_reported` | 守护服务接收一条新的 AI 活动时实时推送 | `{ entry: AgentActivityEntry, evictedId?: string }` |
| `desktop_update_state` | 桌面端后台下载、校验、原位安装与就绪状态变更时实时推送 | `{ installer: DesktopInstallerState }` |

前端仅通过 HTTP/WS 消费 daemon（`apps/web` 禁止直接访问文件系统或写解析逻辑）。

## 7. 2026-12 PoB2 精度、市场与桌面端增量契约

- `sim_calc_stats`、`sim_stat_weights`、`sim_diff_item`：可选 `engineWarnings: string[]` 为转换失败或 PoB2 不支持的词缀/机制。DPS 与防御仍来自 PoB2；有告警时不得将结果标为完全还原。stat_weights 对原自定义分组追加单条扰动并恢复，按 gainPct 降序；balanced 为 DPS/EHP 各自相对变化的等权均值（gainValue=null，避免混合单位）。攻速、施法、增伤、暴击、技能等级、点伤、防御与抗性等共 28 条探针。
- `build_inspect(section=defense)`：引擎可用时返回真实防御与风险项，同时保留导入官方面板作证据；不可用时明确静态降级。未编辑的 WeGame 原始快照仍只读重解析。调用 build_save 后以保存的结构化详情及同步 PoB2 XML 为准。WS clipboard_parsed payload 增加可选 origin=`manual|read|watch`。
- `trade_build_weighted_query` / `trade_search_and_rank`：realm 含 cn、intl、tw。query.status 仅 securable；按可确认 slot 添加 category。stat ID 来源为 PoB2 上游 TradeSiteStats.lua，保留 statIdOverrides。weights[].gainPct 为实测增益、weightPerUnit 为查询权重；可选 strategyBonusPct 为抗性余量策略偏好而非模拟值。无 queryId 时 webUrl 必含 `?q=encodeURIComponent(JSON.stringify({query}))`。匿名复杂度预算 45、认证 160；超出预算不发送请求。401/403、429、无配置优雅降级，遵守 Retry-After，不重试绕过。
- rank 可选 `currencyRates={exaltedPerDivine?,chaosPerDivine?}`（本机汇率缺失可由环境变量补充）。ranked[].priceDiv 为神圣石折算（未知=null），score 为 `(DPS变化百分比+0.5×EHP变化百分比)/priceDiv`；不满足需求、掉抗至危险线或无可靠价格不参与有效评分。用户设预算且无可靠价格则跳过。启用跨通货折算时在服务器查询类别+权重，本地按预算过滤。
- CLI 本地管理命令 `poe2 setup --global [--json]`：备份原 Skill 再同步主流客户端目录。不提供远程写入接口。CLI rank 增加 `--exalted-per-divine`、`--chaos-per-divine`。
- Electron 只绑定回环、使用同一 daemon，不开启 Node renderer 集成或任何游戏操作；用户数据与打包资源隔离。

构筑工作台使用 `build_inspect(section="gear", slot="*")` 获取完整装备，`section="backpack"` 获取独立背包。覆盖保存保留 ID，另存分配新 ID 并激活新构筑。保存后的模拟读取同步 XML。
背包使用 `BackpackItem.kind` 区分 `gear`（装备）、`jewel`（珠宝）、`gem`（技能）和 `currency`（通货）。技能与通货可从剪贴板鉴宝收入背包，沿用 `build_save` 和 `build_inspect(section="backpack")`。

### 7.1 Web 工作台天赋沙盒

- Web 草稿以原构筑等级和原始 `tree.hashes` 初始化预算：普通点总数为等级上限（等级减一加 24）与原始普通节点数的较大值，升华为 8 与原始升华节点数的较大值；职业/升华起点不计点，双武器专精不重复追加预算。
- 手动寻路与 `preview_tree` 推荐的「采用推荐路线」均校验预算和原构筑已选升华。推荐仅作临时预览，需用户采用后才进入当前草稿；不可采用时界面显示具体原因。已分配珠宝孔才可作为背包镶嵌或打造模拟的目标。
- 左侧导航栏提供背包。点击装备槽、已分配珠宝孔或技能槽进入相应背包分类，禁用不适用的物品。已穿戴装备、珠宝和技能宝石可右键卸下并移入当前角色背包。
- 外部新物品可从背包导入或自定义。属性面板中的 DPS、角色属性和天赋页构筑对比共用同一次 PoB2 草稿计算结果。
- 装备、珠宝和背包内的装备、珠宝可右键复制代码、复制交易链接或打开市场搜索，复制成功后菜单关闭。通过「背包 → 导入物品代码」还原到当前角色。集市联赛优先使用手动设置，留空时使用角色的 `cnLeague`，未知时使用「瓦尔克拉斯征服者」。
- 左键可固定装备、珠宝、技能和背包物品详情，点击详情内的关闭按钮、详情外区域或按 Escape 关闭。

## 8. AI 活动上报

| MCP | CLI | Local HTTP |
| :--- | :--- | :--- |
| `agent_activity_report` | `poe2 agent activity-report --file <JSON路径> --json` | `POST /api/v1/agent/activity`（`application/json`） |

已接入桌面端的 HTTP 和 stdio MCP 会自动记录已开始执行的工具调用，包含工具名、客户端名、完成状态和耗时。执行超过约 1 秒时先记录「正在执行」，结束时再记录结果。失败只记录错误码。自动记录不读取或上报工具参数、返回数据和私有推理。

外部 Agent 在任务开始、重要进展和结束时主动发送玩家可见的摘要。`agent_activity_report` 本身只产生其上报的记录。示例入参可直接保存为 CLI 的 JSON 文件。

```json
{
  "taskId": "t15-defense-202",
  "task": "T15 防御诊断",
  "kind": "plan",
  "message": "先检查角色抗性和最大承伤，再对照换界石词缀。"
}
```

- `taskId` 使用 1–64 个 ASCII 字母、数字、下划线或连字符。为每个任务生成新 ID，后续记录复用 ID 和任务名。任务名最多 80 字，消息最多 600 字。
- `kind` 支持 `plan`（分析计划）、`progress`（分析进度）、`tool`（工具动作）、`result`（任务结果）和 `error`（任务失败）。只发送玩家可见的摘要，避免私有推理、凭证、原始工具参数或完整日志。
- 回执为 `ToolResult<{ id: string, at: string }>`，时间由守护服务记录。可传 UUID 格式的 `eventId`。原记录仍在内存时，重试相同内容返回原回执，内容冲突返回 `INVALID_INPUT`。
- MCP 使用握手中的客户端名称。CLI/HTTP 可额外提供 `clientName`（最多 80 字），默认分别为 `CLI` 和「本地接口」。
- 客户端左侧「AI 活动」实时接收记录，并支持按任务筛选。守护服务仅在内存保留最近 50 条，窗口重连时补录，服务重启后重新开始收集。

## 9. 安装版 MCP 与公开发行

- [MCP 使用指南](../apps/web/public/docs/mcp-guide.md)随客户端打包，以纯文本从本机 `/docs/mcp-guide.md` 提供。接入说明和 MCP 握手指令会提供指南地址。
- 安装版启动后，`/mcp` 按 MCP Streamable HTTP 处理 `POST`、`GET` 和 `DELETE`，工具和返回信封与 stdio 共用。默认 `http://127.0.0.1:18889/mcp`，实际地址在 `system_status.data.mcpHttpUrl` 和本机 `runtime.json` 中。会话从 MCP 握手识别客户端名称，退出桌面端时关闭连接。
- `/api/v1/system/mcp-config` 保留桌面 exe 的 `--mcp` stdio 入口。Web 开发守护服务继续使用现有开发地址。
- 安装版启动时通过 `/api/v1/system/update` 查询自建资源站（`https://poe2-assets.kkjss.top/latest.json`，失败自动回退 GitHub Releases）的正式最新版，状态为 `unpublished`、`current` 或 `available`。手动检查可传 `?refresh=1` 刷新本地缓存；运行期间每 5 分钟后台刷新一次。发现新版本且未在 `skippedVersions` 中时自动弹出更新提示，玩家可选择「立即下载」或「跳过此版本」/「稍后」（跳过记录持久化在 `<userData>/skipped-updates/<version>`，仅抑制自动弹窗，仍可在「设置 → 应用更新」手动下载）。可更新时返回安装包链接、更新说明、可选 `installer`（NSIS 安装包字节数与 SHA-256）以及优先匹配的 Tauri 后台更新包 `bundle`（`PoE2-Copilot-Update-<ver>-x64.tar.gz`，兼容历史 `.zip`，含下载链接、字节数与 SHA-256）。Tauri v2 与内嵌守护服务通过本机回环 Origin 保护的 `/api/v1/system/update/{state,skip,download,cancel,install}` 与 WebSocket `desktop_update_state` 事件驱动全流程（同时兼容历史 Electron `window.poe2Updates`）：点击「立即下载」后流式下载、校验字节数与 SHA-256、校验 Windows Authenticode 签名策略（未签名客户端允许更新到校验通过的未签名正式版；已签名客户端要求受信任的同发布者签名与可信时间戳），并在 `preparing` 阶段直接在后台把新版 `web/` 与 `poe2-copilot-desktop.exe` 原子替换到位（运行中旧 `.exe` 重命名为 `.exe.old`，下次启动自动清理；若目标发行版不含 `.tar.gz` 或目录受权限限制则自动回退为暂存 `Setup.exe`），完成后进入 `ready`；玩家点击「更新并重启」即关闭旧进程并无缝启动已安装好的新版客户端。
