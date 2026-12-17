## 变更说明

<!-- 用 1~3 句话说明本次修改解决了什么问题或新增了什么能力 -->

## 关联 Issue

<!-- 如：Closes #123 -->

## 变更类型

- [ ] Bug 修复
- [ ] 新功能 / 工具能力
- [ ] 文档 / 词库 / 构建流水线维护
- [ ] 重构 / 性能优化

## 自检清单

- [ ] 本地已运行 `pnpm build`、`pnpm typecheck`、`pnpm lint`、`pnpm test` 全部通过
- [ ] 未引入 LLM SDK，未包含任何违规游戏自动化或绕过限流逻辑
- [ ] 未提交任何 `POESESSID`、Token、`.env`、个人 `.har` 文件或本机绝对路径
- [ ] 若变更了 MCP / CLI / HTTP 接口，已同步更新 `docs/02-agent-interface-spec.md`、`apps/web/public/docs/mcp-guide.md` 与 `skills/poe2-copilot/SKILL.md`
- [ ] 若涉及用户可感知变更，已补充下一版本更新日志 `docs/releases/<version>.md`
