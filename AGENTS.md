# AGENTS.md — PoE2 Copilot AI 研发强制规范

本文件面向所有在本仓库工作的 AI Coding Agent（**AGY / Codex / Claude Code 等**）。开始任何设计、编码或重构前，必须完整遵守以下铁律。

---

## 1. 项目核心定位（不可违背）

1. **LLM-Free Core（严禁内置大模型）**：
   - 本项目**绝不**引入 OpenAI / Anthropic / Gemini / Ollama 等任何 LLM SDK，**绝不**编写内置聊天机器人或要求用户填大模型 API Key。
   - 我们的职责是做高确定性底座，把能力通过 **MCP + CLI (`--json`) + Local HTTP/WS** 开放给外部 Agent（AGY / Codex）编排。
2. **GGG ToS 安全合规红线（零容忍）**：
   - **严禁**读取/注入游戏进程内存、Hook 图形管线或修改游戏文件。
   - **严禁**实现任何自动游戏操作（自动发密语、自动点击交易、自动喝药、一键多动作宏）。
   - **严禁**绕过或忽略 GGG 官方市集限流（`X-Rate-Limit-*` / `Retry-After`）；所有市集请求必须强制经过集中式 RateLimiter。
   - 严禁将用户个人凭证（`POESESSID`、OAuth Token、个人日志）打印到控制台、写入 Git 或暴露在工具报错信息中。

3. **区服范围锁定（当前仅支持国服）**：
   - Phase 1 ~ Phase 2 **仅支持《流放之路 2》国服（`realm: "cn"`）**，所有剪贴板解析器、词缀映射表、装备/地图样本、市集查询与直达链接一律以**国服简体中文客户端与国服市集**为准。
   - 禁止在当前阶段为国际服/英文客户端分散精力或堆砌双语分支；仅需在底层数据结构保留 `realm` 字段与 `RealmAdapter` 接口抽象，方便未来按需扩展。

---

## 2. 技术栈与模块依赖铁律

- **唯一主语言**：TypeScript（`strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true`），Node `>= 22`，包管理 `pnpm`。
- **伤害计算引擎**：仅允许通过 `packages/pob-bridge` 桥接 Headless PoB2 (LuaJIT)；**严禁在 TypeScript 中手写一套 PoE 2 伤害/防御公式假装精确模拟**。
- **严格单向依赖（禁止循环依赖与越层调用）**：
  ```text
  packages/contracts  (零业务依赖，仅依赖 zod)
         ▲
  packages/pob-bridge (仅依赖 contracts + Node 内置)
         ▲
  packages/core       (依赖 contracts + pob-bridge + 本地存储/限流客户端)
         ▲
  packages/mcp-server │ packages/cli │ apps/daemon
         ▲
  apps/web            (仅通过 contracts 类型 + HTTP/WS 消费 daemon)
  ```
- **禁止业务逻辑散落**：`mcp-server`、`cli`、`daemon` 都是薄适配层，只负责入参校验、调用 `packages/core` 与返回统一 `ToolResult<T>`。
- **桌面客户端优先（开发态统一桌面端验证）**：Electron 是主要用户入口。`apps/web` 为共享渲染界面，**开发模式下涉及前端页面、交互、窗口、托盘、快捷键、Daemon 联动或外部链接等改动，统一通过 `pnpm dev:desktop` 启动真实 Electron 桌面客户端进行验证与展示**，不要仅用独立浏览器验证。如旧服务占用 `18888` / `5173` 端口，应先停止旧开发进程再启动 `pnpm dev:desktop`（开发窗口隔离使用 `data/desktop-dev`，不与托盘安装版冲突）。
- **Web 卡片外框**：新增或改版的卡片区域统一使用暗金纹边框，复用 `docs/03-ai-engineering-guidelines.md` 第 6 节规定的样式与资产。

---

## 3. 新增任何工具能力的「五步闭环」

每新增或修改一个对外能力，必须按以下顺序一次性完成（禁止只改一层）：

1. **Contracts**：在 `packages/contracts` 新增/更新 Zod Input/Output Schema 与错误码。
2. **Core**：在 `packages/core` 实现确定性 Service，返回标准 `ToolResult<T>`（包含准确的 `meta.source`、`durationMs`、`truncated` 与 `hints`）。
3. **三口同源暴露**：同步暴露到 `packages/mcp-server`、 `packages/cli`（强制支持 `--json`）及（如适用）`apps/daemon` HTTP/WS 路由。
4. **测试与黄金样本**：为 `core` 与契约编写 `Vitest` 单元测试；解析器与模拟器改动必须附带脱敏 `fixtures/` 黄金样本测试。
5. **文档与 Skill 同步**：更新 `docs/02-agent-interface-spec.md` 与 `skills/poe2-copilot/SKILL.md`（若接口签名或用法变化）。

MCP 工具新增、变更或移除时，同步维护发行版随附的 [MCP 使用指南](apps/web/public/docs/mcp-guide.md)。更新工具名称、适用场景、关键参数和影响玩家数据的操作说明。指南由本机客户端通过 `/docs/mcp-guide.md` 提供，复制 AI 接入说明时须包含该地址。

---

## 4. 代码质量与自验证门禁

每次提交或声称任务完成前，**必须实际运行并全部通过**（禁止口头声称通过）：

```bash
pnpm typecheck   # 零 TypeScript 报错
pnpm lint        # 零 Lint 告警/报错
pnpm test        # 全部单元测试与黄金样本测试通过
```

额外代码与交付纪律：
- **开发模式桌面端联调**：凡涉及可感知行为或界面改动，交付前需保持或拉起 `pnpm dev:desktop` 桌面端运行环境（确认 Vite HMR、Daemon 与 Electron 窗口正常就绪）。
- **每次修改必附验证指引**：每次修改完成并回复用户时，必须专门列出「本次新增/改动内容如何验证」（明确入口按钮/界面位置、具体操作步骤与预期现象/数值变化），方便用户直接在桌面端按步骤验收。
- 禁止使用 `any`（万不得已解析未知外部 JSON 时必须用 `unknown` + `Zod.safeParse`）。
- 所有返回给 Agent 的大列表/大文本工具必须默认裁剪为 `summary` 模式，并支持按 `id` / `section` 展开，防止撑爆 Agent 上下文。
- 所有可预期失败不得抛出裸异常堆栈，必须映射为 `docs/02-agent-interface-spec.md` 定义的标准 `ToolResult` 错误码并给出 `suggestedNextAction`。

---

## 5. 必读参考文档

- 立项总纲与里程碑：`docs/01-project-charter.md`
- MCP / CLI / HTTP 接口契约：`docs/02-agent-interface-spec.md`
- AI 工程开发细则与审查清单：`docs/03-ai-engineering-guidelines.md`
- 工具使用侧 Agent 作战手册：`skills/poe2-copilot/SKILL.md`

---

## 6. Windows 打包与 GitHub 发版规范

1. **版本与产物一致。** 发包前更新 `apps/desktop/package.json` 中的版本，将第 7 节累计的 `docs/releases/<版本>.md` 整理为正式更新说明。源码标签（如有）、GitHub Release 标签 `v<版本>` 和安装包名 `PoE2-Copilot-Setup-<版本>-x64.exe` 必须对应同一版本。
2. **通过质量门禁与安装包自检。** 上传前运行第 4 节的全部检查。打包脚本必须实际启动打包后的桌面程序，验证 Web 入口、随应用启动的 MCP HTTP 服务、PoB2 模拟和 AI 活动上报。
3. **面向大众上线前，正式版默认使用未签名安装包。** 校验安装包为 `NotSigned`，对最终文件计算 SHA-256，并在更新说明标注「未签名安装包」。正式草稿保持 `prerelease: false`，公开后进入客户端正式更新源。已签名客户端校验后续安装包的 Authenticode 签名、发布者和可信时间戳。
4. **统一由工作流或脚本上传 GitHub 草稿。** 使用 `.github/workflows/release.yml`，或在 Windows 本机运行 `pnpm release:draft`。只有明确要求预览版时才使用 `unsigned_preview` 或 `pnpm release:draft -UnsignedPreview`。将安装包、同版后台更新 ZIP、更新说明及 `.exe.sha256` 上传到桌面包清单 `poe2ReleaseRepository` 指定的公开发行仓库（默认即当前开源仓库 `a8655099449/poe2-copilot`），逐一核对 GitHub 返回的文件大小和摘要。
5. **审核与公开由用户完成。** 校验通过后，从 GitHub Actions 的 Summary 或命令输出取得草稿链接并交给用户。自动化默认停在草稿，由用户在 GitHub 手动点击 **Publish release**。已发布的同版本附件不得覆盖。
6. **记录可追溯信息。** 草稿更新说明须包含最终安装包的完整 SHA-256 和实际构建的源码提交。本机打包包含未提交改动时须注明。公开后核对发版状态与预期一致，再将发布时间、文件名、SHA-256、源码提交和发行链接写入 `docs/releases/history.md`。

本机打包及工作流入口见 [桌面打包说明](apps/desktop/README.md)。

## 7. AI 修改后累计下一版本更新日志

1. **交付前必做。** 每次完成一项修改，在回复用户前把本次实际完成的修改点记入下一版本更新文档。功能、修复、体验、接口、兼容性和维护规范变更均应记录。
2. **按桌面版本选文件。** 从 `apps/desktop/package.json` 读取当前版本，默认将补丁号加一。当前版本为 `0.1.9` 时，更新 `docs/releases/0.1.10.md`。用户明确指定待发布版本时，使用指定版本的文件。
3. **首次创建，后续追加。** 文件尚未创建时，用 `## PoE2 Copilot v<版本>` 作为标题。同一目标版本的多次修改汇总到这份文件。相同事项的后续完善更新原条目，保留其他条目。
4. **使用简短的中文条目。** 每项用一句话说明改了什么，以及玩家或维护者能看到什么变化。仅记录已完成的内容，优先保留与升级、兼容性或操作变化有关的信息。
5. **发版时统一整理。** 日常记录只编辑待发布文档。桌面版本、发布标签、安装包校验和 `docs/releases/history.md` 按第 6 节的发版流程维护。
