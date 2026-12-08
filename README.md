# PoE2 Copilot

> **面向 AI Agent（AGY / Codex）的《流放之路 2》国服确定性能力底座 + 本地战术副屏**

本项目**不内置大模型**，当前阶段**聚焦支持《流放之路 2》国服（简体中文客户端、国服市集与数据）**，把最核心的确定性能力封装为高可靠本地引擎，并通过 **MCP Server + CLI (`--json`) + Local HTTP/WS API** 三口同源的方式开放给 **AGY、Codex** 等外部 AI Agent 直接编排与调用。

## 核心定位

- **确定性伤害与生存模拟**：桥接开源 Path of Building 2 (PoB2 / LuaJIT) 内核，拒绝 AI 凭空心算公式。
- **数据采集零风险闭环**：只读本地 PoB2 存档 / 分享码、游戏内 `Ctrl+C` 剪贴板文本、`Client.txt` 日志（后期支持 GGG 官方 OAuth 2.1）。严禁内存读写与违规自动化。
- **构筑体检与词缀权重**：为 AI 提供精准的一击线（Max Hit）、有效血量（EHP）、精魂分配、抗性缺口与全词缀边际收益（Stat Weights）。
- **合规市集雷达与捡漏辅助**：严格遵守 GGG Rate Limit 响应头的实时行情监听 + 装入当前角色自动算提升量 + 桌面提醒 + 人工点击跳转交易。

## 仓库架构

```text
poe2-copilot/
├── AGENTS.md                        # Codex & 通用 AI Agent 根目录强制研发规范
├── CLAUDE.md                        # 统一指向 AI 研发规范
├── .agent/rules/                    # AGY 工作区自动加载规则
├── docs/
│   ├── 01-project-charter.md        # 立项书、架构总纲与里程碑
│   ├── 02-agent-interface-spec.md   # MCP / CLI / HTTP 三口同源接口契约
│   └── 03-ai-engineering-guidelines.md # AI 工程开发细则与质量门禁
├── skills/
│   └── poe2-copilot/SKILL.md        # 面向使用侧 Agent（AGY/Codex）的实战作战手册
├── packages/
│   ├── contracts/                   # 单一事实来源：Zod Schema、错误码、ToolResult 信封
│   ├── core/                        # 核心业务逻辑（解析器、诊断器、市集限流器、SQLite）
│   ├── pob-bridge/                  # Headless PoB2 (LuaJIT) 进程桥接层
│   ├── mcp-server/                  # 标准 MCP Server（stdio / Streamable HTTP）
│   └── cli/                         # Agent-First CLI（所有命令支持 --json）
├── apps/
│   ├── daemon/                      # 本地守护服务（HTTP/WS + 实时市集雷达 + 剪贴板/文件监听）
│   └── web/                         # 本地暗黑风战术副屏（React + Tailwind，V2 可无缝套壳悬浮窗）
└── fixtures/                        # 脱敏真实样本（PoB2 XML、游戏内 Ctrl+C 装备/地图文本）
```

## 快速阅读顺序

1. 先看 [立项书与架构总纲](docs/01-project-charter.md)
2. 查看 [Agent 接口与协议契约](docs/02-agent-interface-spec.md)
3. 参与开发前必读 [AGENTS.md](AGENTS.md) 与 [AI 工程开发规范](docs/03-ai-engineering-guidelines.md)
4. 让 AGY / Codex 使用本工具时加载 [poe2-copilot Skill](skills/poe2-copilot/SKILL.md)

## 本地开发与快速验证（M1.2）

```bash
pnpm install
pnpm build        # 按 contracts → pob-bridge → core → cli / mcp-server 拓扑顺序编译
pnpm typecheck    # tsc 严格类型检查（零 any）
pnpm lint         # Biome 检查
pnpm test         # Vitest 离线单测 + 黄金样本回归（含桥接协议/超时/崩溃重启）
pnpm verify       # build + typecheck + lint + test 一键门禁
```

```bash
# CLI（所有命令支持 --json，stdout 仅输出纯 ToolResult JSON）
node packages/cli/dist/index.js system status --json
node packages/cli/dist/index.js system doctor --json
node packages/cli/dist/index.js build import --file fixtures/pob2/sample_build.xml --json
node packages/cli/dist/index.js clipboard parse --file fixtures/clipboard/04_waystone_t15.txt --json

# sim_* 需要 Headless PoB2 运行环境（LuaJIT + PoB2 数据目录），未就绪时如实返回 ENGINE_UNAVAILABLE
node packages/cli/dist/index.js sim calc --build build_001 --json
node packages/cli/dist/index.js sim diagnose-defense --build build_001 --tier 15 --map-file fixtures/clipboard/04_waystone_t15.txt --json
node packages/cli/dist/index.js sim stat-weights --build build_001 --top 5 --json
node packages/cli/dist/index.js sim diff-item --build build_001 --slot "Weapon 1" --text "<中文物品文本>" --json
```

Headless PoB2 环境诊断/安装指引（非破坏性）：

```bash
powershell -ExecutionPolicy Bypass -File scripts/setup-pob2.ps1 -CheckOnly
```

```json
// MCP Server（stdio）接入示例：AGY / Codex mcp.json
{
  "mcpServers": {
    "poe2-copilot": {
      "command": "node",
      "args": ["D:/projects/poe2-copilot/packages/mcp-server/dist/index.js"]
    }
  }
}
```

> M1.2 已交付：ToolResult 契约、国服剪贴板解析器（含换界石高危词缀标签）、PoB2 XML/分享码解析、本地 BuildStore、`@poe2-copilot/pob-bridge`（常驻 LuaJIT 子进程、按行 JSON-RPC、超时熔断、崩溃重启、运行时探测）、4 个 `sim_*` 精确模拟接口、`system_doctor`、`lua/headless_bridge.lua`、`scripts/setup-pob2.ps1`，CLI 11 个子命令与 11 个同源 MCP Tools。
> 引擎未安装时 `system_status` 返回 `pobEngineReady: false`，`sim_*` 诚实返回 `ENGINE_UNAVAILABLE`（绝不编造数值）。daemon/web 与真实市集网络请求仍属后续阶段。
