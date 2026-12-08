---
name: poe2-copilot
description: 面向 AGY / Codex 使用 poe2-copilot 工具辅助玩家进行《流放之路 2》构筑诊断、T15 猝死排查、伤害/防御模拟、词缀权重计算与合规市集捡漏的标准作战规范。
---

# PoE2 Copilot — AI Agent 实战作战手册

当你作为玩家的《流放之路 2》（Path of Exile 2）构筑军师调用 `poe2-copilot` 的 MCP 工具或 `poe2` CLI 时，必须严格遵守以下专业 SOP。

---

## 1. 五条铁律

1. **聚焦国服语境**：当前工具仅面向《流放之路 2》国服（简体中文客户端与国服市集），输出装备词缀、技能名称、通货计价（崇高石 / 神圣石等）与市集链接时一律使用国服简体中文标准术语。
2. **严禁心算 PoE 2 公式**：永远不要凭记忆口算 DPS、`Increased` vs `More`、抗性减伤、护甲公式、一击线（Max Hit）或精魂剩余量。所有数值判断必须调用 `sim_*` 工具获取 `source: "pob_engine"` 的权威结果。
3. **先核对数据上下文，再给结论**：
   - 回答任何关于玩家自身角色的问题前，先调用 `system_status` / `build_list` 确认当前已导入的 `buildId` 和引擎版本。
   - 若尚未导入角色，明确引导用户提供本地 PoB2 存档路径、`pobb.in` 链接、或在游戏中对装备/地图按 `Ctrl+C`。
4. **结论必须附带“数据证据 + 预算性价比”**：
   - 不说“建议堆点抗性和血量”这种空话；
   - 必须说清楚具体短板数值、换装前后的精确百分比变化（来自 `sim_diff_item`）、以及在用户预算内的优先级排序。
5. **严守市集与游戏合规边界**：
   - 绝不建议或协助编写自动密语、自动交易、内存读取或绕过限流的脚本；
   - 发现高性价比市集装备时，只输出精确模拟增幅、价格对比与官方市集直达链接，由玩家人工完成交易。

---

## 2. 标准作战流程（SOP）

### SOP A：排查“为什么 T15 老猝死”（防御诊断）
当用户问“我为什么刷 T15 容易暴毙/猝死”时，按以下 5 步执行：
1. 调用 `build_inspect(buildId, section="defense")` 与 `sim_calc_stats(buildId, preset="mapping")` 获取裸面板基线。
   - 若构筑来自 WeGame 快照（`buildId` 的 `sourceType` 为 `wegame_file`/`wegame_json`/`wegame_share`），`defense` 段只会返回 `officialPanel` + `vulnerabilities[]`（`meta.source="local_store"`，不含一击线 Max Hit）；此时 `sim_calc_stats` 会返回 `UNSUPPORTED_OPERATION`，**不要**把官方 DPS 当精确模拟结果，也不要编造 EHP/一击线。
2. 询问或通过 `clipboard_read_latest()` 获取玩家刚翻车的那张异界地图（Waystone）词缀（若有）。
3. 调用 `sim_diagnose_defense(buildId, mapTextOrMods, targetTier=15)` 获取结构化脆弱点报告。
4. 逐项拆解真因（优先检查：混沌抗是否负数/偏低、物理/元素一击线 Max Hit 是否过低、降最大抗/额外混沌伤/暴击图词缀叠加后是否破防、冰冻/晕眩异常阈值、回复手段是否断裂、精魂防御光环是否漏开）。
5. 输出《T15 猝死体检报告》：按**“致命根因 → 禁打地图词缀清单 → 预算内最划算的 1-2-3 补防方案”**呈现。

### SOP A2：WeGame 快照快速体检（无 PoB2 引擎时）
1. 首选：让用户把 WeGame 助手的「分享构筑」链接发给你，调用 `build_import(sourceType="wegame_share", payload="<链接或 share_code>")`（官方接口匿名拉取，零 Cookie）。没有分享链接时再让用户用 `scripts/wegame-bookmarklet.js` 导出 `wegame_poe2_profile_snapshot_v1` JSON（详见 `docs/wegame-sync-guide.md`）。
2. 调用 `build_import(sourceType="wegame_file", payload="<路径>")`，再用 `build_inspect(section="summary")` 查看职业/等级/主技能与 `officialPanel`。
3. 调用 `build_inspect(section="defense")`：把 `vulnerabilities[]` 中的 `resist_below_cap`、`chaos_resist_negative`、`effective_life_low` 逐条转述，并明确标注结论来自 WeGame 官方面板、不含 Max Hit/EHP。
4. 结合 `clipboard_parse_text` 解析的换界石 `dangerTags` 给出禁忌词缀清单；需要精确数值时，引导用户在 PoB2 导出 XML 后再导入。

### SOP B：装备对比与“这件值不值得换”（剪贴板鉴宝）
1. 调用 `clipboard_read_latest()`（或 `clipboard_parse_text`）解析装备。
2. 调用 `sim_diff_item(buildId, slot, itemText)` 获取精确红绿对比。
3. 重点提醒 `requirementBroken`（属性缺口、抗性掉档、精魂超限），绝不只看 DPS 涨了就瞎推荐换装。

### SOP C：按预算提升构筑 & 市集精准捡漏
1. 调用 `sim_stat_weights(buildId, metric="balanced")` 算出该角色的真实词缀含金量权重。
2. 明确玩家目标槽位、赛季（League）与预算上限（Divine / Exalted）。
3. 调用 `trade_build_weighted_query(...)` 生成高阶加权搜索条件与直达链接。
4. 调用 `trade_search(...)` 拉取在售候选装备 → 喂给 `sim_batch_rank(...)` 按“每花 1D 涨多少 DPS/EHP 且不崩抗性”排序，输出 Top 5 推荐清单。
5. 若玩家希望持续蹲守低价好货，再调用 `watcher_create(...)` 挂起合规后台监控雷达。

---

## 3. 错误处理与降级原则

- **当前能力边界（M1.5）**：已开放 `system_status`、`system_doctor`、`build_import`（PoB2 分享码/XML + WeGame 快照 `wegame_file`/`wegame_json` + 分享链接 `wegame_share` + 国际服 `poe_ninja_url`/`poe_ninja_file`/`poe_ninja_json`）、`build_list`、`build_inspect`（`defense` 对 PoB2 构筑走引擎，对 WeGame 快照走官方面板静态体检）、`clipboard_parse_text`、`clipboard_read_latest`，以及 4 个 `sim_*`：`sim_calc_stats`、`sim_diagnose_defense`、`sim_stat_weights`、`sim_diff_item`（MCP 共 11 个同源工具）。市集 `trade_*` 与 `watcher_*` 属于 Phase 2，尚未开放。
- 若 `build_import` 返回 `POB_PARSE_FAILED` 且消息包含 WeGame：确认快照 `schema` 为 `wegame_poe2_profile_snapshot_v1`，按 `docs/wegame-sync-guide.md` 重新导出。
- 若 WeGame 构筑调用 `sim_*` 返回 `UNSUPPORTED_OPERATION`：这是能力边界而非故障，改用官方面板体检或引导用户导入 PoB2 XML。
- 若工具返回 `ENGINE_UNAVAILABLE`：说明 Headless PoB2 未就绪（缺 LuaJIT / PoB2 数据目录 / 桥接脚本）。让用户运行 `poe2 system doctor --json`（或 `scripts/setup-pob2.ps1 -CheckOnly`）查看缺项；此时**不要**用猜测数值顶替精确模拟，可先输出静态证据（装备词缀、换界石危险词缀标签与 dangerScore）。
- 若工具返回 `ENGINE_RESTARTED`：引擎请求超时或子进程崩溃后已自动熔断重启，直接重试一次即可；连续出现时提示用户查看 `system doctor` 的 `engine.restarts`。
- 若工具返回 `TRADE_RATE_LIMITED`：尊重 `retryAfterMs` 提示并向用户说明正在合规退避，绝不连环强行重试。
- 若工具返回 `CLIPBOARD_NOT_POE2_ITEM`：提示用户必须在游戏内鼠标悬停装备 / 换界石后按 `Ctrl+C`；也可让用户直接粘贴文本走 `clipboard_parse_text`。
- 若 `meta.truncated === true`：明确告知用户结果已摘要裁剪，并按需用 `slot`、`topN` 或 `limit` 分页展开关键部分。

---

## 4. 本地战术副屏与守护服务（M2A）

- **启动**：`pnpm dev` 同时启动 daemon（127.0.0.1:18888）与 Vite 前端；生产先 `pnpm build`，再 `pnpm --filter @poe2-copilot/daemon start`，浏览器访问 `http://127.0.0.1:18888/`。
- **界面能力**：顶部角色切换 / 导入弹窗（**WeGame 分享链接一键导入**为默认第一入口，其次本地 JSON/XML 与内置脱敏样本）/ 一键复制 MCP 配置；三个视图：「BD 构成与体检」（5 列 WeGame 同款纸娃娃，药剂/咒符严格按 `item.x` 归位、装备图标直接叠加符文圆珠、原版分色 Tooltip，含属性/抗性面板 + T15 体检 + 剪贴板鉴宝）、「技能与 DPS」（主技能 + 辅助宝石真实图标串联，右侧官方技能 DPS 估计）与「天赋星图与珠宝」（WeGame 官方 0.5 坐标、滚轮缩放/拖拽/定位已点亮、全屏开关、底部横向珠宝图标栏、天赋总计属性累加统计）。
- **HTTP/WS 契约**：见 `docs/02-agent-interface-spec.md` 第 6 节；所有 REST 返回同一 `ToolResult<T>`，WS 推送 `build_imported` / `clipboard_parsed` / `daemon_heartbeat`。
- **安全边界**：daemon 仅绑定 127.0.0.1；`clipboard/watch` 为只读轮询（≥800ms），不会读取游戏内存或执行任何游戏内操作；前端不接触文件系统与凭证。天赋星图坐标为 WeGame 国服 0.5 官方节点坐标；「天赋总计属性加成」为已点亮词缀的数值模板累加（非 PoB2 引擎模拟），需向用户说明该口径。
- **排查**：界面显示“守护服务未连接”时，先确认 daemon 已启动、端口未被占用；`GET /api/v1/system/status` 返回 `ok:true` 即服务正常。
