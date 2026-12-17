# PoE2 Copilot MCP 使用指南

适用于《流放之路 2》国服的角色构筑查询、PoB2 模拟和市集辅助。工具操作的是 PoE2 Copilot 已导入的构筑。

## 连接与验证

1. 启动 PoE2 Copilot。在「设置 → 系统与接入」复制与你的 AI 客户端匹配的 MCP 配置。
2. WorkBuddy 通过自定义连接器启用 Streamable HTTP 配置。使用 stdio 的客户端可导入 stdio 配置。
3. 接入后用 MCP 的 `tools/list` 读取当前版本的工具名称和参数。调用 `system_status({})` 检查服务和引擎，再调用 `build_list({})` 读取 `totalCount` 和 `activeBuildId`。
4. 查询具体构筑时传入真实的 `buildId`。从 `build_inspect({ "buildId": "<buildId>", "section": "summary" })` 开始，再按需展开装备、技能、天赋或防御。

若工具不可用，说明卡在连接、工具发现还是调用，并保留实际错误。验证 MCP 接入时，应通过客户端的原生 MCP 工具完成。

## 工具速查

| 工具                         | 用途与关键参数                                                                                                                                                                                                          |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `system_status`              | 检查 PoB2 就绪状态、当前构筑与运行环境，传入 `{}`。                                                                                                                                                                     |
| `system_doctor`              | 检查 PoB2 桥接环境，获取修复建议，传入 `{}`。                                                                                                                                                                           |
| `build_list`                 | 传入 `{}`，列出已导入构筑、当前构筑 `activeBuildId` 和玩家角色 `playerBuildId`。                                                                                                                                        |
| `build_inspect`              | 按 `buildId` 和 `section` 查看片段。技能保留各套配置，`isMain` 标记 PoB2 主技能组，`slot: "*"` 展开全部技能。                                                                                                           |
| `ninja_import_har`           | 用本机 `filePath` 离线预览忍者网 HAR。返回榜单和角色编号，支持 `offset`、`limit`，不保存或选中角色。                                                                                                                    |
| `ninja_analyze_meta`         | 用同一 `filePath` 与 `searchId` 读取流派统计，按 `section`、`topN`、`offset` 展开。区分筛选全量、当页样本及有 DPS 的行，未知名称保留 ID。                                                                               |
| `build_import`               | 以 `sourceType` 与 `payload` 导入角色，保存并选中所导入的构筑。多角色 HAR 使用 `poe_ninja_file` 和预览返回的 `characterId` 指定一个角色。                                                                               |
| `build_save`                 | 按 `buildId` 保存修改，`save_as` 另存，`overwrite` 覆盖存档，`activeWeaponSet` 保存当前武器组。                                                                                                                         |
| `build_export`               | 按 `buildId` 导出摘要，传 `detail: "full"` 取得完整角色文件。用 `build_import` 的 `character_bundle` 来源重新导入。                                                                                                     |
| `build_select`               | 按 `buildId` 切换当前构筑（`selection: "active"`）或标记玩家角色（`"player"`）。传 `buildId: null` 清除相应选择。                                                                                                       |
| `build_delete`               | 玩家明确确认后，用 `buildId` 和 `confirm: true` 永久删除该本地角色存档。                                                                                                                                                |
| `clipboard_parse_text`       | 用 `rawText` 解析玩家提供的国服装备或地图文本。                                                                                                                                                                         |
| `clipboard_read_latest`      | 读取本机当前剪贴板，仅在玩家要求读取时使用。                                                                                                                                                                            |
| `sim_calc_stats`             | 按 `buildId` 计算面板。`combatDetails` 包含 DPS 口径、击中、异常伤害、魔力续航、`damageBreakdown`（伤害类型占比与乘区拆解）及 `skillBreakdown`（全部启用/触发技能 DPS 分布）。可用 `weaponSetOverride` 临时切换武器组。 |
| `sim_diagnose_defense`       | 用 `buildId`、可选的 `mapTextOrMods` 和 `targetTier` 诊断生存短板。                                                                                                                                                     |
| `sim_stat_weights`           | 用 `buildId` 和 `metric` 测量词缀对构筑的边际收益。                                                                                                                                                                     |
| `sim_diff_item`              | 按 `buildId`、`slot` 与候选物品模拟换装，对比当前装备。                                                                                                                                                                 |
| `sim_diff_tree`              | 按 `buildId` 与 `addNodes`、`removeNodes` 或 `nodes` 模拟点天赋加减变化，返回 DPS/EHP/血量/护盾/抗性/精魂增量与 `finalNodes`（不修改基准存档）。                                                                        |
| `item_share`                 | 用 `item` 生成装备或珠宝的分享码。                                                                                                                                                                                      |
| `trade_item_link`            | 按装备、珠宝与联赛信息生成国服官方市集链接。                                                                                                                                                                            |
| `trade_build_weighted_query` | 用 `buildId`、`slot` 和 `league` 生成加权搜索链接。                                                                                                                                                                     |
| `trade_search_and_rank`      | 按构筑、槽位和联赛查找国服候选，模拟排序，可指定预算 `maxPriceDiv`。                                                                                                                                                    |
| `ui_focus_view`              | 按 `buildId` 或 `view` 切换桌面工作区。                                                                                                                                                                                 |
| `ui_preview_tree`            | 用 `buildId` 和 `nodes` 在窗口临时预览天赋。                                                                                                                                                                            |
| `ui_preview_item`            | 用 `buildId` 和 `slot` 在窗口临时预览候选装备。                                                                                                                                                                         |
| `agent_activity_report`      | 用 `taskId`、`task`、`kind` 与 `message` 向桌面端上报玩家可见的摘要。                                                                                                                                                   |

## 调用约定

- 用 `build_export({"buildId":"<buildId>","detail":"share"})` 生成 `POE2C1-` 角色分享码。可在「新建角色」中粘贴，或调用 `build_import({"sourceType":"character_code","payload":"<分享码>"})`。
- 用 PoB2 模拟结果给出数值结论。引擎或数据不足时，说明缺少什么，再按返回的 `error.code`、`suggestedNextAction` 或 `hints` 处理。
- 多步任务可通过 `agent_activity_report` 上报计划、进展和结果，同一任务复用 `taskId`。服务会自动记录已执行的 MCP 调用。摘要只包含玩家可见的信息。
- 预览与模拟可用来对比方案。涉及导入、覆盖存档或读取剪贴板时按玩家的具体请求执行。市集操作由玩家在官方页面自行完成。
