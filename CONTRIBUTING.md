# 贡献指南（Contributing）

欢迎为 **PoE2 Copilot** 提交 Issue、Bug 修复、词库校准与新能力 PR！在开始编码前，请花 2 分钟阅读以下核心约定。

## 1. 项目红线（不可违背）

1. **LLM-Free Core**：本仓库不内置任何大模型 SDK，也不编写内置聊天机器人；所有能力以确定性工具形态通过 **MCP / CLI (`--json`) / Local HTTP** 开放给外部 AI Agent。
2. **GGG ToS 合规红线**：严禁读取/注入游戏内存、Hook 图形管线、修改游戏客户端文件，严禁实现自动密语、自动交易、一键宏等违规自动化，严禁绕过官方市集限流（Rate Limit）。
3. **隐私与凭证安全**：严禁将 `POESESSID`、OAuth Token、个人 `.har` 抓包文件、个人游戏日志或本机绝对路径提交到仓库。

## 2. 开发环境准备

- **Node.js**：`>= 22.0.0`
- **包管理器**：`pnpm@10.33.3`（仓库根目录已通过 `packageManager` 声明）

```bash
pnpm install --frozen-lockfile
pnpm verify
```

如需开发桌面端（Electron + Vite HMR + Daemon 联调）：

```bash
pnpm dev:desktop
```

更多桌面端与 Headless PoB2 引擎初始化说明见 [Electron 桌面端文档](apps/desktop/README.md) 与 [README](README.md)。

## 3. 架构与工程规范

- 严格遵守单向依赖：`packages/contracts` → `packages/pob-bridge` / `packages/trade` → `packages/core` → `packages/mcp-server` / `packages/cli` / `apps/daemon` → `apps/web` / `apps/desktop`。
- 新增或调整对外工具能力时，请保持 **Contracts → Core → MCP / CLI / HTTP → 单元测试 → 文档** 同步更新。
- 详细工程约束与评审清单见 [AGENTS.md](AGENTS.md) 与 [AI 工程开发细则](docs/03-ai-engineering-guidelines.md)。

## 4. 提交 PR 前自检

提交 Pull Request 前，请确保以下命令在本地全部通过（GitHub CI 会运行相同检查）：

```bash
pnpm build
pnpm typecheck
pnpm lint
pnpm test
```

若修改涉及用户可感知的新增功能、修复或接口变化，请同步在对应待发布版本的 `docs/releases/<version>.md` 中补充简短的中文更新条目。
