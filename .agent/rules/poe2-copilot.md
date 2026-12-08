# AGY 工作区规则 — PoE2 Copilot

当工作区位于 `poe2-copilot` 时，始终强制遵守 `AGENTS.md` 中的全部规范，重点强化以下 5 条：

1. **严禁内置大模型**：不引入任何 LLM SDK，所有能力优先以 MCP Tool + `--json` CLI + HTTP API 暴露给外部 Agent。
2. **严守 GGG 合规边界**：只读本地 PoB2 文件、游戏 `Ctrl+C` 剪贴板、`Client.txt` 及合规限流市集 API；绝不写内存读取、自动交易点击或绕过限流的逻辑。
3. **单一事实源**：所有接口入参、出参、错误码统一定义在 `packages/contracts`（Zod），严禁在 `mcp-server` / `cli` / `daemon` 各自手写重复类型。
4. **拒绝模拟造假**：PoE 2 数值模拟必须经由 `packages/pob-bridge` 的确定性内核或明确标注 `source: "static_parser"`，绝不用近似估算冒充精确模拟结果。
5. **门禁验证闭环**：任何代码修改在交付前必须真实运行 `pnpm typecheck`、`pnpm lint`、`pnpm test` 验证通过。
6. **区服范围锁定国服**：当前阶段仅面向《流放之路 2》国服（简体中文客户端、国服市集与国服词缀数据），不开发国际服双语适配，仅在数据模型预留 `realm` 扩展位。
