# PoE2 Copilot

[![CI](https://github.com/a8655099449/poe2-copilot/actions/workflows/ci.yml/badge.svg)](https://github.com/a8655099449/poe2-copilot/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/a8655099449/poe2-copilot-releases?label=Windows%20%E5%AE%89%E8%A3%85%E5%8C%85)](https://github.com/a8655099449/poe2-copilot-releases/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-C8A86B.svg)](LICENSE)

> **面向 AI Agent（AGY / Codex / Claude Code / WorkBuddy）的《流放之路 2》国服确定性能力底座 + 本地战术副屏**

- **Windows 安装包下载**：前往 [PoE2 Copilot Releases](https://github.com/a8655099449/poe2-copilot-releases/releases/latest) 下载最新版安装包。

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
      "args": ["<path-to-repo>/packages/mcp-server/dist/index.js"]
    }
  }
}
```

> M1.2 已交付：ToolResult 契约、国服剪贴板解析器（含换界石高危词缀标签）、PoB2 XML/分享码解析、本地 BuildStore、`@poe2-copilot/pob-bridge`（常驻 LuaJIT 子进程、按行 JSON-RPC、超时熔断、崩溃重启、运行时探测）、4 个 `sim_*` 精确模拟接口、`system_doctor`、`lua/headless_bridge.lua`、`scripts/setup-pob2.ps1`，CLI 11 个子命令与 11 个同源 MCP Tools。
> 引擎未安装时 `system_status` 返回 `pobEngineReady: false`，`sim_*` 诚实返回 `ENGINE_UNAVAILABLE`（绝不编造数值）。daemon/web 与市集只读功能的当前用法见下方增量章节。

## PoB2、三服市集及 Electron（2026-12）

### 本机引擎初始化与瘦身

Windows 已有 LuaJIT/PoB2 时直接运行：

```powershell
node scripts/pack-engine.mjs --zip
pnpm build
node packages/cli/dist/index.js system doctor --json
```

首次安装使用 Visual Studio Developer Command Prompt（需 C++ 工具链、Git、网络）：

```powershell
node scripts/pack-engine.mjs --bootstrap --zip
```

脚本仅在缺少目录时拉取上游 PoB2/LuaJIT，缺少 LuaJIT 时从官方 LuaJIT 源码编译 Windows exe/dll；已有 vendor 不覆盖。保留无头计算必需 Lua、数据、树和许可证，剔除 GUI 纹理等，产出 `vendor/pob2-slim` 与约 7 MB 的压缩包 `vendor/pob2-slim.zip`（解压数据约 46 MiB，不能直接以压缩大小计算内存占用）。首次运行可用 `POE2_POB_DIR` 指向精简目录验证，不修改原始 vendor。词库来源及更新方式见 [third-party-notices](docs/third-party-notices.md)。

### 只读市集配置

默认国服；`realm=cn|intl|tw` 对应国服、国际服、台服市集。联赛名按所选区服准确输入；永久联赛默认显示“标准”/“Standard”/“標準”，不硬编码过期赛季。可选环境变量：`POE2_CN_POESESSID`、`POB2_POESESSID`、`POE2_TW_POESESSID`，不传 Lua、不进日志或浏览器。无有效 Cookie 时返回带 `?q=` JSON 的 L0 官方搜索链接；匿名 Weighted Sum 的基础复杂度已超过 45，故不发送超预算请求，认证请求上限 160。所有查询强制一口价 securable、遵守官方限流。台服繁中挂单若没有可靠简中/英文映射会显式跳过。

汇率按本机明确输入的“每 1 神圣石兑换多少崇高/混沌石”折算；未知汇率不臆造：

```powershell
node packages/cli/dist/index.js trade rank --build build_020 --slot "Ring 1" --league "奥杜尔秘符" --realm cn --max-price 5 --exalted-per-divine <实际汇率> --chaos-per-divine <实际汇率> --json
```

也可设置 `POE2_EXALTED_PER_DIVINE` / `POE2_CHAOS_PER_DIVINE`。输出 `priceDiv`、每神圣石收益评分与抗性策略权重；手工交易。

### Agent Skill 与桌面端

```powershell
pnpm build
node packages/cli/dist/index.js setup --global --json
pnpm --filter @poe2-copilot/desktop start
pnpm pack:desktop
```

setup 将 Skill 同步到 ~/.agents、~/.claude、~/.codex、~/.gemini 下的 skills/poe2-copilot，原有目录先做时间戳备份。Electron 单实例支持 Alt+D 呼出或隐藏，用户角色保存在 Electron userData/builds 中，PoB 用户设置保存在 userData/pob 中。

安装包位于 `apps/desktop/release/installers/`。桌面端启动时开放本机 MCP HTTP，默认地址为 `http://127.0.0.1:18889/mcp`。可在设置中查看实际地址、复制 stdio 配置或检查更新。构建和发布流程见 [Electron 桌面端文档](apps/desktop/README.md)。

打包脚本会以独立临时数据运行打包程序自检，覆盖 Web、MCP 握手、PoB2 黄金构筑和 AI 活动上报。本地代码与守护服务还可通过以下命令验证。

```powershell
pnpm verify
node scripts/verify-daemon.mjs
```

注意：WeGame 快照不保留全部战斗配置，官方当前技能估计与 PoB2 FullDPS 不是同一口径。转换及引擎不支持的词条均显式暴露，不能承诺任意版本的无损还原。

## 开源协议、致谢与贡献

- **开源协议**：本项目基于 [MIT License](LICENSE) 开源。
- **第三方声明**：内置词典、PoB2 引擎与游戏图标素材的来源及归属见 [third-party-notices.md](docs/third-party-notices.md)；所有游戏素材与数值版权归属 Grinding Gear Games。
- **参与贡献**：提交 Issue / PR 前请阅读 [CONTRIBUTING.md](CONTRIBUTING.md) 与 [SECURITY.md](SECURITY.md)。
