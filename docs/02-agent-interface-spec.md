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
| `sim_*` | 精确伤害/防御模拟、权重、Diff | `sim_diff_item` | `poe2 sim diff-item --json` | `POST /api/v1/sim/diff-item` |
| `trade_*` | 权重检索构造、合规限流查询 | `trade_search` | `poe2 trade search --json` | `POST /api/v1/trade/search` |
| `watcher_*` | 后台实时捡漏雷达管理与告警 | `watcher_create` | `poe2 watcher create --json` | `POST /api/v1/watchers` |

---

## 3. V1 全量开放接口清单

### A. 系统与上下文管理（System）
| MCP Tool | 核心入参 | 返回核心字段 | 典型用途 |
| :--- | :--- | :--- | :--- |
| `system_status` | 无 | `pobEngineReady`, `pobVersion`, `activeBuildId`, `watcherCount`, `tradeRateLimitState` | Agent 开场自检底座是否就绪 |
| `system_doctor` | 无 | `engineReady`, `runtime { luajit, pobDir, bridgeScript }`, `env`, `engine { running, version, restarts }`, `hints[]` | 诊断 Headless PoB2 运行环境，给出修复指引（`scripts/setup-pob2.ps1 -CheckOnly`） |

### B. 角色快照与数据输入（Build & Clipboard）
| MCP Tool | 核心入参 | 返回核心字段 | 典型用途 |
| :--- | :--- | :--- | :--- |
| `build_import` | `{ sourceType: "pob_code" \| "pobb_url" \| "xml_file" \| "raw_xml" \| "wegame_file" \| "wegame_json" \| "wegame_share" \| "poe_ninja_url" \| "poe_ninja_file" \| "poe_ninja_json", payload: string, alias?: string }` | `buildId`, `characterSummary`（职业/升华/等级/主技能/精魂） | 导入 PoB2 构筑、国服 WeGame 快照或国际服 poe.ninja 构筑，获得短 `buildId` |
| `build_list` | 无 | 已加载角色列表与当前激活的 `activeBuildId` | 切换或查看已导入的角色 |
| `build_inspect` | `{ buildId, section?: "summary" \| "gear" \| "skills" \| "defense" \| "spirit" \| "tree", slot?: string }` | 按需返回结构化角色详情（防上下文爆炸） | 查当前装备、抗性、精魂、技能连法 |
| `clipboard_read_latest` | `{ autoParse?: boolean }` | 读取并解析当前 Windows 剪贴板中的装备/异界地图 | 玩家游戏里按 `Ctrl+C` 后直接让 AI 鉴宝 |
| `clipboard_parse_text` | `{ rawText: string }` | `kind: "equipment" \| "waystone" \| "gem" \| "currency"`, 结构化词缀、底材、物等、槽位 | 解析任意文本来源的装备或 T15 地图词缀 |

> **M1.2 实现备注**
> - `clipboard_parse_text` 的 `data.item` 为完整 `ParsedItem`；换界石额外返回 `waystone.tier`（T1~T16）、`monsterLevel`、掉落加成与 `dangerTags[]`（高危词缀静态标签）及 `dangerScore`（标签严重度加权和，仅用于风险排序，不是模拟数值）。
> - `clipboard_read_latest` 默认 `autoParse=true` 仅返回结构化结果；`autoParse=false` 时按 `maxRawChars` 裁剪原文并置 `meta.truncated=true`。
> - `system_status` 的 `pobEngineReady/pobVersion` 取决于 PoB2 运行环境探测结果（`vendor/luajit` + `vendor/pob2` 或对应环境变量），未就绪时在 `hints` 中提示运行 `poe2 system doctor --json`。
> - `build_inspect(section="defense")`：PoB2 构筑由 Headless PoB2 精确计算（`meta.source="pob_engine"`）；引擎未就绪时返回 `ENGINE_UNAVAILABLE`（`retryable=true`），严禁用静态启发式冒充防御面板。WeGame 快照构筑改为返回官方面板静态体检（见下）。
> - `build_import` 的 `sourceType="pobb_url"` 需要联网拉取，仍返回 `UNSUPPORTED_OPERATION`；请改用 `pob_code` / `xml_file` / `raw_xml` / `wegame_file` / `wegame_json` / `wegame_share` / `poe_ninja_url` / `poe_ninja_file` / `poe_ninja_json`。
> - `poe_ninja_url` 解析 `https://poe.ninja/poe2/builds/<league>/character/<account>/<name>` 并两段式提取 `pathOfBuildingExport` 解码入库；若遇 Cloudflare HTTP 403 拦截则直接返回 `UNSUPPORTED_OPERATION` 与降级指引（不做绕过），可改用浏览器复制 PoB 码（`pob_code`）或导出 `.har` / 角色 JSON 走 `poe_ninja_file` / `poe_ninja_json`。

> **M1.5 WeGame 快照备注**
> - `wegame_share`（WeGame 分享链接 `https://www.wegame.com.cn/helper/poe2/#/share/<code>` 或纯 `share_code`）走官方匿名 `Get*` 接口两段式拉取（零 Cookie），组装 `wegame_poe2_profile_snapshot_v1` 后与 `wegame_json` 同路解析；导入前剥离 `openid / role_id / account_name / share_code`。
> - `wegame_file`（本地 `.json` 路径）与 `wegame_json`（原始快照字符串）导入 `wegame_poe2_profile_snapshot_v1`；`roleInfo`、`panelAttr`、`equipments`、`talentTree`、`jewels`、`skills`、`skillsDps` 全部离线解析，`meta.source="static_parser"`。
> - 装备稀有度：`RunicRare → rare`、`RunicUnique → unique`，`frameTypeId` 含 `Runic` 时 `GearSlot.runic=true`，符文词缀单独挂在 `runeMods[]`；`Foil`（闪箔暗金）稀有度归 `unique` 并置 `GearSlot.foil=true`；`GearSlot.slotIndex` 记录 WeGame `item.x`（Flask `0=左药剂 / 1=右药剂 / 2~4=咒符`），`build_inspect(section="gear")` 列表模式即回传 `slotIndex / foil / socketedRunes[]`；`mods[]` 为清洗后的 implicit/explicit/enchant/rune/utility 合并去重文本。
> - 富文本 `[Keyword|中文]` 统一清洗为中文；`jewels.jewel_data` 作为二次序列化 JSON 安全解析，输出 `tree.jewelCount` 与 `tree.jewels[]`（含 `icon` 与 `rarity`：0 普通 / 1 魔法 / 2 稀有 / 3 暗金）；技能宝石保留 `icon`（物品图标）、`gemSkillIcon`（WeGame `gemSkill` 技能图标）、`levelText`（如 `20(最高等级)`）与清洗后的 `descriptions[]`；`skillsDps` 内部英文 id 经白名单关联中文名，未匹配项 `skillName=null`。
> - 官方面板挂载在 `BuildDetail.officialPanel`：生命/护盾/魔力/精魂、护甲/闪避/格挡、四抗、移速、三球上限、三属性与官方技能 DPS；`build_inspect(section="summary"|"defense")` 会回传，`spirit.max` 取自 `panelAttr.spirit`。
> - `build_inspect(section="defense")` 对 WeGame 构筑返回 `officialPanel + vulnerabilities[]`（抗性未达 75%、混沌为负、生命池偏低），`meta.source="local_store"` 且 hints 明确声明「不含一击线 Max Hit」。
> - WeGame 快照不是 PoB2 XML：4 个 `sim_*` 对 WeGame 构筑返回 `UNSUPPORTED_OPERATION`，不得尝试把官方 DPS 冒充 `pob_engine`。
> - 零 Cookie 浏览器导出书签与完整操作步骤见 `docs/wegame-sync-guide.md`。

### C. 确定性模拟与诊断引擎（Simulator — 核心大脑接口）
| MCP Tool | 核心入参 | 返回核心字段 | 典型用途 |
| :--- | :--- | :--- | :--- |
| `sim_calc_stats` | `{ buildId, preset?: "mapping" \| "pinnacle_boss", mapMods?: string[] }` | `fullDps`, `ehp`, `maxHit: { phys, fire, cold, lightning, chaos }`, `resists`, `spiritUsed/Max`, `recovery` | 精确计算当前角色在刷图或 Boss 预设下的真实面板 |
| `sim_diagnose_defense` | `{ buildId, mapTextOrMods?: string \| string[], targetTier?: number（默认 15） }` | `riskLevel`, `vulnerabilities[]`（如混沌抗缺口、物理一击线偏低、异常阈值不足、地图致命词缀冲突）, `baseline`, `withMapMods`, `waystoneDangerTags[]`, `waystoneDangerScore` | **专治“为什么 T15 老猝死”**的结构化诊断证据包 |
| `sim_stat_weights` | `{ buildId, metric?: "dps" \| "ehp" \| "balanced", topN?: number（默认 10） }` | 每条词缀单位增量带来的精确百分比收益（如 `+1 Projectile Skill: +9.4% DPS`, `+10% Attack Speed: +4.1% DPS`） | 告诉 AI 和市集搜索“哪条词缀最值钱” |
| `sim_diff_item` | `{ buildId, slot: string, itemText: string, preset?: "mapping" \| "pinnacle_boss" }` | `dpsDeltaPct`, `ehpDeltaPct`, `maxHitDelta`, `resistDelta`, `attributeShortfalls[]`, `spiritDelta`, `requirementBroken: boolean` | 模拟单件新装备穿到当前槽位的精确红绿对比 |
| `sim_batch_rank` | `{ buildId, slot: string, candidates: Array<{ id, itemText, priceChaosOrDiv? }>, constraints?: { keepResCapped?, maxBudgetDiv? } }` | 按“每花 1D 提升率”或“总提升率”排序的 Top-N 榜单 + 淘汰原因 | 把市集搜回来的 30~50 件装备瞬间全算一遍挑出神装 |

> **M1.2 实现备注**
> - 4 个 `sim_*` 工具均由 Headless PoB2（LuaJIT 子进程）产出，`meta.source="pob_engine"`，并在 `meta.engineVersion` 回报引擎版本；引擎缺失时统一返回 `ENGINE_UNAVAILABLE`（`retryable=true`）。
> - 子进程超时（`calc_stats/diff_item` ≤ 3s、`stat_weights` ≤ 15s）或崩溃后自动熔断清理并重启，调用方收到 `ENGINE_RESTARTED`（`retryable=true`），重试即可。
> - `mapMods` / `mapTextOrMods` 属于假设性模拟：引擎在临时副本内计算，绝不写回已保存的 Build XML；`sim_diagnose_defense` 会同时返回静态 `waystoneDangerTags/dangerScore` 与引擎实际面板掉幅两张证据。
> - `sim_batch_rank` 属于 Phase 2 批量能力，当前未开放（返回 `UNSUPPORTED_OPERATION`）。

### D. 市集查询与合规捡漏雷达（Trade & Watcher — Phase 2）
| MCP Tool | 核心入参 | 返回核心字段 | 典型用途 |
| :--- | :--- | :--- | :--- |
| `trade_build_weighted_query` | `{ buildId, slot, league, maxPriceDiv?, minScore?, extraMustHaveMods? }` | 官方市集标准 JSON Query + **可点击的网页市集直达 URL** + 使用的词缀权重明细 | 根据 `sim_stat_weights` 一键生成高阶加权搜索链接 |
| `trade_search` | `{ league, query, limit?: number }` | 合规限流拉取的候选装备列表（含 `itemId`、标价、卖家在线状态、解析后词缀、直达链接） | 拉取在售装备直接喂给 `sim_batch_rank` |
| `watcher_create` | `{ name, buildId, slot, league, query, alertRule: { minDpsGainPct?, minEhpGainPct?, maxPriceDiv, requireNoBrokenCaps? } }` | `watcherId`, 限流预算状态 | 挂起后台合规实时捡漏雷达 |
| `watcher_list` / `watcher_pause` / `watcher_delete` | `{ watcherId? }` | 监控任务列表与状态 | 让 AI 随时启停或调整监控策略 |
| `watcher_get_alerts` | `{ watcherId?, since?, limit?: number }` | 命中的高性价比装备告警列表（含精确模拟增幅与直达链接） | AI 复盘刚刚扫到了哪些捡漏好货 |

---

## 4. 标准化错误码约定

| 错误码 | 含义 | `retryable` | `suggestedNextAction` 示例 |
| :--- | :--- | :---: | :--- |
| `BUILD_NOT_FOUND` | 指定的 `buildId` 不存在 | `false` | 调用 `build_list` 查看可用 ID，或调用 `build_import` 重新导入 |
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
      "args": ["D:/projects/poe2-copilot/packages/mcp-server/dist/index.js"]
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
| GET | `/api/v1/builds` | 无 |
| POST | `/api/v1/builds/import` | `BuildImportInput`（`pob_code` / `xml_file` / `raw_xml` / `wegame_json` / `wegame_file` / `wegame_share`） |
| GET | `/api/v1/builds/:buildId/inspect` | query `section`（默认 `summary`）、可选 `slot` |
| POST | `/api/v1/clipboard/parse` | `ClipboardParseTextInput` |
| POST | `/api/v1/clipboard/read` | `ClipboardReadLatestInput` |
| POST | `/api/v1/clipboard/watch` | `ClipboardWatchInput`：`{enabled, intervalMs>=800}`（UI 专用，非 Agent 工具） |
| GET | `/api/v1/clipboard/watch` | 无（返回当前监听状态） |
| POST | `/api/v1/sim/calc-stats` | `SimCalcStatsInput` |
| POST | `/api/v1/sim/diagnose-defense` | `SimDiagnoseDefenseInput` |
| POST | `/api/v1/sim/stat-weights` | `SimStatWeightsInput` |
| POST | `/api/v1/sim/diff-item` | `SimDiffItemInput` |

未知 `/api/*` 路由返回 HTTP 404 + `INVALID_INPUT` 信封；请求体非法 JSON 返回 HTTP 400 + `INVALID_INPUT`。

### 6.3 WebSocket `GET /ws`

服务端推送统一事件结构 `{ "type": ..., "at": ISO-8601, "payload": ... }`：

| 事件 | 触发时机 | payload |
| :--- | :--- | :--- |
| `build_imported` | 任意来源（REST / 剪贴板）成功导入构筑 | `{ build: BuildSummary }` |
| `clipboard_parsed` | `clipboard/parse`、`clipboard/read` 或只读监听成功解析 | `{ item: ParsedItem, rawLength: number }` |
| `daemon_heartbeat` | 建立连接立即发送一次，之后默认每 30 秒 | `{ uptimeMs: number }` |

前端仅通过 HTTP/WS 消费 daemon（`apps/web` 禁止直接访问文件系统或写解析逻辑）。
