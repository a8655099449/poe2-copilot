---
name: poe2-copilot
description: 面向 AGY / Codex 使用 poe2-copilot 工具辅助玩家进行《流放之路 2》构筑诊断、T15 猝死排查、伤害/防御模拟、词缀权重计算与合规市集捡漏的标准作战规范。
---

# PoE2 Copilot — AI Agent 实战作战手册

当你作为玩家的《流放之路 2》（Path of Exile 2）构筑军师调用 `poe2-copilot` 的 MCP 工具或 `poe2` CLI 时，必须严格遵守以下专业 SOP。

首次连接桌面版时，先读 MCP 握手指令里的[工具使用指南](../../apps/web/public/docs/mcp-guide.md)，并以当前服务的 `tools/list` 确认参数。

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

### 忍者网 HAR 离线流派研究

1. 只传本机路径给 `ninja_import_har({filePath})`。按 `searchId` 区分赛季、职业与筛选结果，查看 `characters[].links`。不要粘贴原始 HAR、账号或请求头。两个研究工具都不会写入角色库。
2. 用同一文件调用 `ninja_analyze_meta({filePath,searchId})`，按需指定 `section` 和 `topN`、`offset`。先报 `matched`、`rows` 和 `dpsReported`。全量 `skills/items/keypassives/weaponmode`、当页 `rowSkills/rowPassives/combinations`、有 DPS 的 `dpsSkills/damageTypes` 分开解读。缺失 DPS 不计零，技能共现不等于辅助连法。
3. `nameSource=detail` 仅是匹配角色提供的候选名。缺少同版词典时保留 ID，建议重新导出含词典响应的 HAR。禁止跨版本套用编号、把网站数据当作国服总体或精确模拟。
4. 仅当玩家要保存指定角色时，调用 `build_import({sourceType:"poe_ninja_file",payload:filePath,characterId})`。它会保存并切换当前构筑。需要数值结论时再用同一预设运行 PoB2。

### 向客户端上报 AI 活动

处理多步任务时，通过 `agent_activity_report(taskId, task, kind, message, eventId?)` 把摘要发送到客户端左侧「AI 活动」窗口。对同一轮任务复用 `taskId` 和 `task`，开始发 `plan`，关键进展发 `progress`，结束发 `result` 或 `error`。MCP 服务自动记录工具调用，无需重复上报常规工具动作。

只发送玩家可见的简短计划、事实和结果，例如「PoB2 模拟完成，混沌抗性未满」。避免私有推理、凭证、原始工具参数和完整日志。上报失败时继续完成主要任务。有 CLI 时也可用 `poe2 agent activity-report --file <JSON路径> --json`。

### SOP A：排查“为什么 T15 老猝死”（防御诊断）
当用户问“我为什么刷 T15 容易暴毙/猝死”时，按以下 5 步执行：
1. 调用 `build_inspect(buildId, section="defense")` 与 `sim_calc_stats(buildId, preset="mapping")` 获取裸面板基线。
   比较草稿时，可向 `sim_calc_stats` 传入完整的 `nodesOverride`、`gearOverride`、`jewelsOverride` 或 `skillsOverride` 列表，或通过 `mainSkillOverride`（支持中/英文主动技能名，如 `"回旋之刃"`）临时指定计算主技能组。空数组清空对应分组，省略字段时沿用存档值。`weaponSetOverride` 可临时选用武器组 1 或 2，`weaponSetUsed` 表示 PoB2 主技能实际使用的武器组。`characterStats` 返回 PoB2 实时属性。CLI 可通过 `poe2 sim calc --build <buildId> [--main-skill <技能名>] [--draft-file <JSON>] --json` 读取同样的覆盖字段。
   用 `combatDetails.dpsScope` 区分综合 DPS 和主技能 DPS。该对象另含主技能平均击中、命中率、有效暴击率、异常分项、综合 DPS 贡献和魔力续航，以及 `damageBreakdown`（五系伤害占比、直击/持续占比与频率/暴伤/Inc/More/穿透乘区）和 `skillBreakdown`（全部启用及触发技能的真实 DPS 分布，不依赖是否勾选 FullDPS）。同时必须读取 `coverage`（`{ dpsReliable, activeMainSkill, unmodeledSkills, unmodeledItems, unmodeledMods, patchVersion }`）：若 `coverage.dpsReliable === false`，必须向玩家明确说明当前 `fullDps` 仅代表 `activeMainSkill` 的已建模直伤/基础部分，并逐项列出 `unmodeledSkills` 与 `unmodeledItems` 中尚未由 PoB2 建模的 1.0 爆发联动机制（如 `灵体穿刺` 引爆、`贝尔蒙德之厄` 5 层穿刺与 `蝙翼迷雾`、`苍白王谕` 亲和条件、`圣洁君临` 偷词缀），严禁将基础直伤当成总爆发上限或口算补系数。每秒耗蓝由 PoB2 提供，魔力净变化为估算。生存复核可同时看 `resists.overcap` 与 `recovery` 中的偷取、单次击回和护盾充能数据。
   - 若构筑来自 WeGame 快照（`buildId` 的 `sourceType` 为 `wegame_file`/`wegame_json`/`wegame_share`），`defense` 段的 `defense` 字段会走 Headless PoB2（引擎就绪时），同时保留 `officialPanel` 作为交叉证据；若 `meta.source="local_store"` 或 hints 提示回退，说明引擎未就绪，**不要**把官方 DPS 当精确模拟结果，也不要编造 EHP/一击线。
2. 询问或通过 `clipboard_read_latest()` 获取玩家刚翻车的那张异界地图（Waystone）词缀（若有）。
3. 调用 `sim_diagnose_defense(buildId, mapTextOrMods, targetTier=15)` 获取结构化脆弱点报告。
4. 逐项拆解真因（优先检查：混沌抗是否负数/偏低、物理/元素一击线 Max Hit 是否过低、降最大抗/额外混沌伤/暴击图词缀叠加后是否破防、冰冻/晕眩异常阈值、回复手段是否断裂、精魂防御光环是否漏开）。
5. 输出《T15 猝死体检报告》：按**“致命根因 → 禁打地图词缀清单 → 预算内最划算的 1-2-3 补防方案”**呈现。

### SOP A2：WeGame 快照快速体检
1. 首选：让用户把 WeGame 助手的「分享构筑」链接发给你，调用 `build_import(sourceType="wegame_share", payload="<链接或 share_code>")`（官方接口匿名拉取，零 Cookie）。没有分享链接时再让用户用 `scripts/wegame-bookmarklet.js` 导出 `wegame_poe2_profile_snapshot_v1` JSON（详见 `docs/wegame-sync-guide.md`）。
2. 调用 `build_import(sourceType="wegame_file", payload="<路径>")`，再用 `build_inspect(section="summary")` 查看职业/等级/主技能与 `officialPanel`。快照有明确的国服联赛时，摘要同时返回 `cnLeague`，可用于 `trade_item_link` 的 `league`。
3. 引擎就绪时直接调用 `sim_calc_stats`/`sim_diagnose_defense`：WeGame 快照会在 Core 内转成 PoB2 XML 得到真实数值，并把转换告警放进 `hints`；引擎未就绪（`ENGINE_UNAVAILABLE`）时才退回 `build_inspect(section="defense")` 的 `officialPanel + vulnerabilities[]`，明确标注“不含 Max Hit/EHP”。
4. 结合 `clipboard_parse_text` 解析的换界石 `dangerTags` 给出禁忌词缀清单；需要精确数值时，引导用户在 PoB2 导出 XML 后再导入。

### SOP B：装备/天赋优化对比与“这件/这组天赋值不值得点”
1. 装备对比：调用 `clipboard_read_latest()`（或 `clipboard_parse_text`）解析装备后，调用 `sim_diff_item(buildId, slot, itemText)`（国服剪贴板原文即可，Core 自动解析+翻译；也可直接传 `item` 结构化对象）获取精确红绿对比。
2. 天赋加减点对比：调用 `sim_diff_tree({ buildId, addNodes?, removeNodes?, nodes?, preset?, mapMods? })`（先由 `build_inspect(section="tree")` 获取当前节点，再用 `addNodes` / `removeNodes` 增量测试核心大点、珠宝孔或路径收益）；确认可行后把返回的 `finalNodes` 传给 `ui_preview_tree` 在客户端高亮预览。
3. 重点提醒 `requirementBroken`、属性缺口、抗性掉档与精魂超限，绝不只看 DPS 涨了就瞎推荐。

### SOP C：按预算提升构筑 & 市集精准捡漏
1. 调用 `sim_stat_weights(buildId, metric="balanced")` 了解该角色的词缀含金量（本工具内部会再算一次，无需手工传权重）。
2. 明确玩家目标槽位、赛季联赛名（默认国服当前赛季 `瓦尔克拉斯征服者`）与预算上限（单位：神圣石），确认区服（默认国服 `realm="cn"`）。
3. 调用 `trade_build_weighted_query(buildId, slot, league?, maxPriceDiv?, realm?)` 生成官方 Weighted Sum Query 与市集直达链接；把 `weights[]` 展示给玩家看“按哪些词缀搜”。
4. 调用 `trade_search_and_rank(buildId, slot, league?, maxPriceDiv?, limit?=10~30)`：工具会合规限流拉取挂单并逐件送入内置 PoB2 做真实换装模拟，直接输出 `ranked[]`（`score`、`dpsDeltaPct`、`ehpDeltaPct`、抗性/精魂变化、`requirementBroken` 与每件 `webUrl`）。按 `score` 与预算人工挑 Top 3~5 推荐。
5. 若 `degraded=true`（未配置 POESESSID / 限流 / 无结果）：提醒玩家可在桌面端「设置 → 国服市集授权（Cookie / cURL）」粘贴 Chrome `Copy as cURL`（自动提取保存 `POESESSID` + `POETOKEN`）并把 `webUrl` 交给玩家浏览器手工检索；若 `TRADE_RATE_LIMITED` 则按 `retryAfterMs` 退避后再试。
6. 后台实时监控雷达（`watcher_*`）属后续里程碑，当前未开放，不要虚构调用。

### SOP D：多部位换装方案工作台、低价升序淘漏与 1:1 离线 HTML 导出
当玩家说“帮我 300 崇高以内配一套补满抗性、提升伤害的换装方案，并发我网页/在桌面端给我看”时，严格走原生闭环（**严禁手写外部脚本或人工拼接 HTML**）：
1. **词缀查表**：调用 `trade_lookup_stats({ query, slot? })` 查询国服官方 `statId`（注意武器攻速/命中、防具护甲/闪避/护盾与盾牌格挡的 `(区域)` 词缀 vs 首饰全局词缀）。
2. **低价升序淘漏 + PoB2 实测**：按缺口部位逐一调用 `trade_search_items({ league, slot, maxPrice, priceCurrency: "exalted" | "divine", statGroups, sort: "price_asc", simulateWithBuildId: buildId, simulateSlot: slot })`。返回的每件 `candidates[]` 自带 `simDiff`（真实 PoB2 换装增幅）、可直接穿戴的 `gearItem` 以及零额外请求生成的单品直达链接 `directUrl`（`H4sI...`）。
3. **落盘多部位换装方案**：把各槽位优选的 `candidate.gearItem`、`priceLabel`、`seller`、`directUrl`（及 1~2 个备选 `backups`）、推荐涂油 `anointRecommendation` 与注意事项组装进 `plan_create({ buildId, title, summary, budgetLabel, slotChanges, treeNodesOverride?, anointRecommendation?, notes? })`。服务会自动计算并持久化整套换装前后的 PoB2 面板 `beforeStats` / `afterStats`。
4. **桌面端绿光预览 & 一键导出离线 HTML**：
   - 调用 `ui_preview_plan({ buildId, planId, message })`，桌面端即刻亮起新装备绿光边框、退换旧装入包与「换装后 / 换装前」对比开关，玩家可边买边勾选「已购入」并一键写入角色存档；
   - 需要发给玩家独立单文件网页时，调用 `plan_export_html({ planId })`（若仅需导出当前角色裸快照则传 `{ buildId }`），把返回的 `filePath`（默认 `Documents/PoE2-Copilot/exports/*.html`）或 `previewUrl` 告知玩家。

---

- 收到 `POE2I1-` 开头的物品代码时，用 `item_share(code, league?, affixMinPercent?)` 或 `poe2 item share --code <代码> --league <联赛> --json` 读取属性和国服链接。向 `item_share` 传入 `item: { kind, gear }` 可以生成单件装备或珠宝的代码。桌面端在「背包 → 导入物品代码」导入。
- 查询当前物品可使用 `trade_item_link(kind, name?, baseType?, rarity?, league?, affixes?, affixMinPercent?)`。给玩家返回 `webUrl`，其中基底和增幅器词缀已预填，可手动勾选。单个非负数值的下限默认按原值 80% 向下取整；`affixMinPercent` 接受 0～100 的整数，0 只要求存在已勾选的词缀。桌面端在设置中调整，CLI 使用 `--affix-min-percent`，词缀文件用 `--affixes-file`。联赛缺省「瓦尔克拉斯征服者」，旧配置「标准」按「永久」处理。
- 排查集市搜索时核对联赛和官方目录匹配结果。按基底排查用 `baseWebUrl`。查看 `hints` 可得知匹配了多少词条、哪些条件需要降级。
- 查同类挂单时优先使用 `similarWebUrl`。它按可识别显式词缀的命中数筛选，词缀数值不限。`baseWebUrl` 适合查看同基底或同名暗金的可用挂单，`webUrl` 保留全部已识别词缀和数值条件。

## 3. 错误处理与降级原则

- **当前能力边界（M2+）**：已开放 `system_status`、`system_doctor`、`build_import`（PoB2 分享码/XML + WeGame 快照 `wegame_file`/`wegame_json` + 分享链接 `wegame_share` + 国际服 `poe_ninja_url`/`poe_ninja_file`/`poe_ninja_json`）、`build_list`、`build_inspect`、`build_save`、`build_export`、`build_select`、`build_delete`、`clipboard_parse_text`、`clipboard_read_latest`，5 个 `sim_*`（`sim_calc_stats`、`sim_diagnose_defense`、`sim_stat_weights`、`sim_diff_item`、`sim_diff_tree`），物品分享工具 `item_share`，市集工具 `trade_item_link`、`trade_lookup_stats`、`trade_search_items`、`trade_build_weighted_query`、`trade_search_and_rank`，换装方案与离线 HTML 导出工具 `plan_create`、`plan_list`、`plan_get`、`plan_export_html`，以及桌面视图联动 `ui_focus_view`、`ui_preview_tree`、`ui_preview_item`、`ui_preview_plan`。WeGame 快照可经 Core 转换为 PoB2 XML 参与全部 `sim_*` 与 `plan_*`。`watcher_*` 后台雷达尚未开放。
- 忍者网角色链接、JSON 和 HAR 导入会保留来源角色名；如果只复制了无名的 PoB 分享码，可以填写角色别名。用 `build_inspect(section="tree")` 查看 `tree.questStats`，其中包括活动配置中明确记录的剧情永久奖励，桌面端入口在「天赋星图 → 剧情永久奖励」。
- `build_inspect(section="skills")` 中的 `isMain` 标记 PoB2 主技能组，`pobIndex` 对应导出里的原始组号。客户端置顶主技能并折叠同名配置，Agent 可用 `slot="*"` 读取全部配置。
- 若 `build_import` 返回 `POB_PARSE_FAILED` 且消息包含 WeGame：确认快照 `schema` 为 `wegame_poe2_profile_snapshot_v1`，按 `docs/wegame-sync-guide.md` 重新导出。
- 若 `sim_diff_item` 的 `hints` 提示国服物品基底/词缀未识别：说明该赛季新基底或词缀尚未进入本地映射表，明确告知用户“无法保证精确模拟”，不要静默给出推算值。
- 若工具返回 `ENGINE_UNAVAILABLE`：说明 Headless PoB2 未就绪（缺 LuaJIT / PoB2 数据目录 / 桥接脚本）。让用户运行 `poe2 system doctor --json`（或 `scripts/setup-pob2.ps1 -CheckOnly`）查看缺项；此时**不要**用猜测数值顶替精确模拟，可先输出静态证据（装备词缀、换界石危险词缀标签与 dangerScore）。
- 若工具返回 `ENGINE_RESTARTED`：引擎请求超时或子进程崩溃后已自动熔断重启，直接重试一次即可；连续出现时提示用户查看 `system doctor` 的 `engine.restarts`。
- 若工具返回 `TRADE_RATE_LIMITED`：尊重 `retryAfterMs` 提示并向用户说明正在合规退避，绝不连环强行重试。
- 若 `trade_search_and_rank` 返回 `degraded=true`：说明当前无法读取挂单（未配置「设置 → 国服市集授权」/ 环境变量 `POE2_CN_POESESSID` / 触发限流 / 搜索无结果），引导玩家在设置中填入 `POESESSID` 或使用返回的 `webUrl` 在浏览器人工检索；不要伪造候选、不要改走任何自动化交易路径。
- 若工具返回 `CLIPBOARD_NOT_POE2_ITEM`：提示用户必须在游戏内鼠标悬停装备 / 换界石后按 `Ctrl+C`；也可让用户直接粘贴文本走 `clipboard_parse_text`。
- 若 `meta.truncated === true`：明确告知用户结果已摘要裁剪，并按需用 `slot`、`topN` 或 `limit` 分页展开关键部分。

---

## 4. 本地战术副屏与守护服务（M2A）

- **启动**：`pnpm dev` 同时启动 daemon（127.0.0.1:18888）与 Vite 前端；生产先 `pnpm build`，再 `pnpm --filter @poe2-copilot/daemon start`，浏览器访问 `http://127.0.0.1:18888/`。
- **角色选择**：应用启动后显示角色卡片，侧栏也能返回该页。每张卡片可复制分享码。「新建角色」集中接收角色链接、分享码和本地文件。玩家角色标记和当前构筑分别保存在本地。
- **界面能力**：侧栏提供首页、角色选择、背包、AI 活动和设置。背包按装备、珠宝、技能、通货分类，每页 8×5 格，每件物品占一格。装备和珠宝可右键复制代码、复制交易链接或打开市场搜索，复制成功后菜单自动收起。左键固定物品详情，点击关闭按钮或详情外区域即可收起。DPS 与刷新入口位于属性面板标题旁。
- **天赋沙盒**：普通点预算按等级减一加 24（兼容原构筑已分配点数），升华默认 8 点且锁定原升华，职业/升华起点不计点。推荐路线 `preview_tree` 仅预览，需预算校验通过后才能采用；超限显示原因。镶嵌珠宝前须先在实际草稿点亮对应珠宝孔，未分配孔位不可作为镶嵌或打造模拟目标，但珠宝仍可放入背包。MCP/CLI/HTTP 接口与原存档流程保持不变。
- **HTTP/WS 契约**见 `docs/02-agent-interface-spec.md` 第 6、8 节。所有 REST 返回同一 `ToolResult<T>`，AI 活动通过 `agent_activity_snapshot` 补录，通过 `agent_activity_reported` 实时更新。
- **安全边界**：daemon 仅绑定 127.0.0.1；`clipboard/watch` 为只读轮询（≥800ms），不会读取游戏内存或执行任何游戏内操作；前端不接触文件系统与凭证。天赋星图坐标为 WeGame 国服 0.5 官方节点坐标；「天赋总计属性加成」为已点亮词缀的数值模板累加（非 PoB2 引擎模拟），需向用户说明该口径。
- **排查**：界面显示“守护服务未连接”时，先确认 daemon 已启动、端口未被占用；`GET /api/v1/system/status` 返回 `ok:true` 即服务正常。
- **安装版 MCP**：客户端启动后可直接连接设置中显示的 MCP HTTP 地址（默认 `http://127.0.0.1:18889/mcp`）。尚未建立 Agent 会话时，设置会显示「MCP 服务已启动 · 等待连接」。只支持 stdio 的 Agent 可继续使用「复制 MCP 配置」。

## 5. PoB2 精度与市集策略补充

- 先检查 `coverage`、`engineWarnings[]` 与 `hints`：`coverage.dpsReliable === false` 或有未支持机制时应明确“当前可还原部分（`coverage.activeMainSkill`）”的真实模拟值，并如实展示 `unmodeledSkills` / `unmodeledItems` / `unmodeledMods`，绝不能承诺与 WeGame 单技能官方面板相同或私自补乘系数。腐化宝石不代表禁用；快照缺少启用/武器组/战斗条件时会标明假设。PoB2 EHP 与 Max Hit 可在体检上看到；双面板差值必须保留来源。
- stat-weights 按实际相对增益排序；balanced 是 DPS、EHP 各 50% 相对变化，而不是把两个不同量纲数值直接相加。默认 topN 裁剪。
- 市集 L0 的 webUrl 带查询条件。realm=cn|intl|tw；认证须本机设置区服各自 Cookie，绝不把凭证复制到 Agent、引擎或输出。游客复杂度 45、认证 160，Weighted Sum 游客无法在预算内时直接给 L0 链接。强制 securable、遵守 Retry-After，不自动交易。
- 权重的 strategyBonusPct 是抗性余量查询策略（非实测增益）；rank 按 priceDiv 统一预算和单位神圣收益，未知兑换率不猜测、不作为有效评分。可传实际 currencyRates 或本地环境。缺少台服词库映射的物品不伪造模拟。
- 初次设置 Skill：`poe2 setup --global --json`（仅本地目录，已有 Skill 自动备份）。桌面端内嵌 daemon 可用 Alt+D 与托盘只读监听；仍可用此前 MCP/CLI/HTTP 协议。

- 方案保存使用 `build_save(buildId, mode, alias?, gear?, activeWeaponSet?, treeHashes?, treeJewels?, skills?, backpack?)`。CLI 使用 `poe2 build save --file <参数JSON> --json`。背包通过 `build_inspect(section="backpack")` 读取，`kind` 支持 `gear`、`jewel`、`gem` 和 `currency`。点击角色空槽可直接进入对应背包分类，DPS 显示在属性面板。
- 玩家明确确认删除指定存档后，调用 `build_delete({buildId, confirm: true})`。CLI 使用 `poe2 build delete --build <ID> --confirm --json`。删除会移除本地存档，并按需重置当前构筑和玩家角色标记。
- 角色文件：`build_export` 默认返回摘要，显式传 `detail="full"` 取得 `bundle`。可将该字段序列化成 JSON，交给 `build_import(sourceType="character_bundle")`。使用 `build_select(selection="active")` 切换当前构筑，或在玩家指定时用 `selection="player"` 标记玩家角色。`build_list` 会返回这两个选择。
- 角色分享码使用 `build_export(detail="share")` 生成，返回单行 `shareCode`。玩家可以直接粘贴到「新建角色」，也可调用 `build_import(sourceType="character_code")`。
