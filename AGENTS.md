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

---

## 3. 新增任何工具能力的「五步闭环」

每新增或修改一个对外能力，必须按以下顺序一次性完成（禁止只改一层）：

1. **Contracts**：在 `packages/contracts` 新增/更新 Zod Input/Output Schema 与错误码。
2. **Core**：在 `packages/core` 实现确定性 Service，返回标准 `ToolResult<T>`（包含准确的 `meta.source`、`durationMs`、`truncated` 与 `hints`）。
3. **三口同源暴露**：同步暴露到 `packages/mcp-server`、 `packages/cli`（强制支持 `--json`）及（如适用）`apps/daemon` HTTP/WS 路由。
4. **测试与黄金样本**：为 `core` 与契约编写 `Vitest` 单元测试；解析器与模拟器改动必须附带脱敏 `fixtures/` 黄金样本测试。
5. **文档与 Skill 同步**：更新 `docs/02-agent-interface-spec.md` 与 `skills/poe2-copilot/SKILL.md`（若接口签名或用法变化）。

---

## 4. 代码质量与自验证门禁

每次提交或声称任务完成前，**必须实际运行并全部通过**（禁止口头声称通过）：

```bash
pnpm typecheck   # 零 TypeScript 报错
pnpm lint        # 零 Lint 告警/报错
pnpm test        # 全部单元测试与黄金样本测试通过
```

额外代码纪律：
- 禁止使用 `any`（万不得已解析未知外部 JSON 时必须用 `unknown` + `Zod.safeParse`）。
- 所有返回给 Agent 的大列表/大文本工具必须默认裁剪为 `summary` 模式，并支持按 `id` / `section` 展开，防止撑爆 Agent 上下文。
- 所有可预期失败不得抛出裸异常堆栈，必须映射为 `docs/02-agent-interface-spec.md` 定义的标准 `ToolResult` 错误码并给出 `suggestedNextAction`。

---

## 5. 必读参考文档

- 立项总纲与里程碑：`docs/01-project-charter.md`
- MCP / CLI / HTTP 接口契约：`docs/02-agent-interface-spec.md`
- AI 工程开发细则与审查清单：`docs/03-ai-engineering-guidelines.md`
- 工具使用侧 Agent 作战手册：`skills/poe2-copilot/SKILL.md`
