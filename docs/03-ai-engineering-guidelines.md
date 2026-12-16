# AI 工程开发细则与质量门禁

本文档是 `AGENTS.md` 的详细工程手册，用于保证多个 AI Agent（AGY、Codex 等）在不同会话、不同阶段接力开发本仓库时，代码风格、测试质量、可维护性与安全性始终高度一致。

---

## 1. Monorepo 包职责边界细则

| 目录 | 职责 | 严禁出现的内容 |
| :--- | :--- | :--- |
| `packages/contracts` | Zod Schema、TS 推导类型、`ToolResult<T>` 构造辅助、标准错误码枚举 | 业务逻辑、IO 操作、Node 文件系统依赖（保持前后端同构可用） |
| `packages/pob-bridge` | 管理 Headless PoB2 (LuaJIT) 子进程池、JSON-RPC 协议、超时熔断、状态重置 | 市集逻辑、剪贴板监听、HTTP 路由 |
| `packages/core` | PoB2 分享码/XML 解析、剪贴板物品/地图解析、防御短板诊断、词缀权重编排、SQLite 仓储、合规 RateLimiter | 直接耦合 MCP SDK、Commander CLI、React 组件 |
| `packages/mcp-server` | 注册 MCP Tools / Resources，把入参交给 `core`，格式化 JSON 响应 | 业务判断、数据计算、直接访问 SQLite |
| `packages/cli` | `poe2` 命令行入口；强制支持 `--json`（机器输出）与人类友好表格输出 | 业务判断、绕过 `core` 直接读数据库 |
| `apps/daemon` | 本地 HTTP/WS 服务、后台 Live Watcher 调度、文件/剪贴板监听器、系统通知 | 直接包含复杂解析/算法（必须下沉到 `core`） |
| `apps/web` | 暗黑风战术副屏 React UI（捡漏雷达流、装备 Diff 卡、词缀权重图、任务面板） | 直接访问文件系统或市集官网（必须走 `daemon` API） |

---

## 2. 面向 AI 友好的编码规范

### 2.1 类型安全与边界校验
- 外部输入（PoB2 XML、剪贴板文本、市集 API 响应、LuaJIT 返回 JSON）**一律视为不可信数据**：先校验（`Zod.safeParse`），通过后再进入内部强类型域模型。
- 函数签名必须显式标注返回值类型（尤其是 `packages/core` 导出的 Service），降低 AI 阅读上下文时的类型推断成本。
- 单个源文件建议控制在 **300 行以内**；超过 400 行必须按职责拆分子模块，确保 Agent 单次 `read_file` 就能完整理解模块全貌。

### 2.2 确定性与可测试性（Deterministic First）
- 所有依赖当前时间、随机数、剪贴板、文件系统、外部 HTTP 或 LuaJIT 子进程的模块，必须支持 **依赖注入（Clock / Transport / EngineAdapter）**，保证单元测试 100% 离线、秒级、确定性通过。
- 严禁在单元测试中向真实国服市集域名或官方接口发起网络请求！市集客户端与限流器测试必须使用本地 Mock HTTP Server 或拦截器模拟各种 `X-Rate-Limit-*` 和 `429 Retry-After` 场景。

### 2.3 Golden Fixtures（黄金测试样本规范）
- `fixtures/pob2/`：存放脱敏后的真实 PoE 2 PoB 分享码与 XML，以及对应的“官方 PoB2 GUI 面板基准值 JSON”（DPS、EHP、Max Hit、四抗、精魂）。
  - `pob-bridge` 每次改动必须跑 Golden 回归，验证与官方 PoB2 GUI 数值偏差 `< 1%`。
- `fixtures/clipboard/`：存放覆盖**国服简体中文 PoE 2 客户端**的 `Ctrl+C` 真实样本（暗金装备、稀有黄装、已腐化装备、插有符文/灵魂核心的装备、高危词缀 T15 异界地图 Waystone、技能宝石）。

---

## 3. Headless PoB2 桥接工程规范（`packages/pob-bridge`）

1. **进程隔离与超时熔断**：
   - 每个计算请求必须设置严格超时（单次 `sim_calc` ≤ 3s，单次 `sim_stat_weights` / `sim_batch_rank` ≤ 15s）。
   - 若 LuaJIT 子进程异常崩溃或内存超限，Bridge 必须自动销毁并拉起干净实例，返回可重试错误 `ENGINE_RESTARTED`。
2. **状态洁净（无污染模拟）**：
   - 执行 `sim_diff_item` 或 `sim_batch_rank` 时，严禁污染用户已保存的基准 Build 状态；每次假设性模拟必须在临时副本/事务回滚内完成。
3. **版本对齐追踪**：
   - `system_status` 与每次模拟的 `meta.engineVersion` 必须暴露当前桥接的 PoB2 数据版本号，方便 AI 判断是否存在赛季版本滞后。

---

## 4. 合规市集与限流器强制规范

1. **集中式限流（Global Rate Limiter）**：
   - 所有对官方市集域名的请求（搜索、拉取详情、WebSocket 重连）必须经过同一个 `TradeRateLimiter` 单例，严禁绕开直接 `fetch()`。
2. **严格遵守动态配额**：
   - 实时解析响应头 `X-Rate-Limit-Account` / `X-Rate-Limit-Ip` 及其 `*-State`，在达到安全阈值（默认 80%）时主动降速排队；遇到 `429` 时严格按 `Retry-After` 静默退避，绝不暴力重试。
3. **只读与人工闭环**：
   - 禁止自动触发 whisper/交易动作；所有告警对象仅提供官方市集卡片链接与格式化装备对比摘要。

---

## 5. AI 提交代码前自查清单（PR / Task Definition of Done）

每次完成一个功能卡片前，执行以下核对：
- [ ] 没有引入任何 LLM SDK 或内置模型调用逻辑？
- [ ] 没有触碰内存读取、自动点击、绕过限流等 GGG 合规红线？
- [ ] 新增接口是否遵循 `contracts -> core -> mcp/cli/daemon` 三口同源？
- [ ] 返回结构是否使用 `ToolResult<T>` 且做好了上下文裁剪（防爆窗）？
- [ ] 是否有脱敏 `fixtures` 与离线单元测试覆盖正常流和异常流？
- [ ] `pnpm typecheck`、`pnpm lint`、`pnpm test` 全部真实运行通过？
- [ ] 相关文档（`docs/02-agent-interface-spec.md`、`skills/poe2-copilot/SKILL.md`）是否已同步更新？
- [ ] 新增或改版的 Web 卡片是否采用第 6 节的暗金纹边框？

---

## 6. Web 卡片视觉规范

- **统一外框**：工作台卡片统一使用暗色纹理底和暖暗金边框。属性面板、技能区、天赋与珠宝、背包和设置均复用这套样式。
- **共用样式**：常规面板使用 `apps/web/src/styles.css` 的 `.poe-card-frame`。它通过 `border-image` 对 `apps/web/public/ui/equip-msg-bg.png` 进行九宫格切片，使四角、边饰和底纹能随卡片尺寸伸展。嵌套卡片可叠加 `.poe-card-frame-compact` 缩窄同款边框。技能插槽行使用同文件的 `.poe-skill-row`，沿用适配横向插槽的 `skill-row-bg.png`。
- **工作台导航**：左侧保留 60px 全高栏并复用暗金纹边框。顶部放应用标识，导航按钮仅显示图标，保留悬停提示和无障碍名称，设置齿轮固定在栏底。
- **布局**：标题和内容放在内框里。卡片高度受限时，内容区独立滚动，边角完整可见。卡片内的按钮、输入框、标签等控件沿用各自的组件样式。
- **角色立绘**：角色卡优先显示与天赋树共用的本地升华立绘。图集中 `Class0` 为基础职业，升华按国服快照顺序从 `Class1` 开始。升华图缺失时使用对应基础职业立绘，未知职业显示应用标识。
- **数据降级**：同一个区域采用统一的卡片结构。技能组的插槽布局由宝石数据驱动，图标优先使用导入数据，再尝试按名称查询现有图标字典；图标不可用时显示名称缩写，悬停或键盘聚焦可查看完整名称和已有信息。技能条的空圆框是布局占位，无法用于判断实际解锁的插槽数量。

## 7. 国服术语与物品浮窗

- 中文界面的游戏术语优先采用国服 WeGame 数据和腾讯集市目录。装备按已核对的名称配对，职业和升华按 WeGame 天赋树识别，天赋沿用国服天赋树。技能和词缀在国服数据缺项时沿用本地已有译文或来源原文。旧译名保留为导入、图标反查和模拟所需的别名。
- 物品简介保留来源提供的换行。导入缺少简介时，浮窗按已核对的物品名查找本地资料。没有对应资料时省略简介区。
- 咒符浮窗依次展示持续时间、充能与基础效果、使用条件、物品词缀、简介及使用方式。当前充能来自记录的快照值。PoB2 只提供基础数值时，在浮窗中标明基础持续时间和基础充能。
