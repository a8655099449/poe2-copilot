# Codex 执行摘要：PoB2 精度、市集与 Electron

## 验收结论（2026-12-09）

- **全量自动化通过**：`pnpm verify` 退出码 0；build / typecheck（含桌面端）/ biome / vitest 全绿，28 个测试文件、177 项测试通过；Biome 157 文件无告警/报错。
- **真实守护进程通过**：`node scripts/verify-daemon.mjs` 退出码 0，使用真实本地 LuaJIT + PoB2 0.24.0、回环 HTTP；市集网络禁用测试 L0，不访问国服/国际服/台服官网。每个构筑均跑过 calc-stats、3 种 stat-weights、裂隙戒指 diff、加权查询及重复 calc-stats 一致性检查。
- **打包主程序冒烟通过**：Electron 39.8.10，真实打包 exe 启动内嵌 daemon、返回 Web HTTP 200、导入脱敏黄金 XML 并调用真实 PoB2，退出码 0。
- **精度边界未关闭**：WeGame 快照不能保证无损还原；build_018 四抗仍未与官方快照完全一致，不能将与不同口径的 DPS 差异伪装成已修复。见下表及残余问题。

## 一至四章实施结果

| 章节 | 实施 | 结论 |
|---|---|---|
| 一 | 修复 ConfigTab 分组词缀扰动、保持原自定义词缀；28 项探针，normalized balanced；修复重复请求时 LuaJIT 状态污染；WeGame 暗金实装值、复合抗性、裂隙戒指、雕像、灵体/伙伴、任务奖励、腐化宝石状态、武器自带技能、装备珠宝；UI 面板来源、EHP/五系一击线、权重、提示、手动解析文案 | 权重/UI/基础映射完成；WeGame 数值对齐部分完成 |
| 二 | L0 query 参数、上游核验 stat ID、槽位分类、securable、三服独立 Cookie、本地汇率与预算/单位神圣收益、认证/游客复杂度与服务端限流 | 已实现，测试走本地 Mock；无 Cookie 不发自动市场请求 |
| 三 | pack-engine/bootstrap，约 6.69 MiB ZIP；PobTools-zh 双向词库、engineWarnings、抗性余量偏好、setup --global 备份 | 已实现；名称覆盖与词缀翻译以实际引擎版本为限 |
| 四 | Electron 单实例/内嵌 daemon/托盘/Alt+D/安全 BrowserWindow/用户数据隔离、NSIS + portable 构建 | 打包主程序冒烟通过，安装产物见下方 |

## 五章：真机接口数据

| 构筑 | FullDPS | EHP | 火/冰/电/混沌抗性 | dps/ehp/balanced 非零权重数（各 28 条） | 裂隙戒指换装 DPS/EHP | L0 |
|---|---:|---:|---|---|---|---|
| build_020 | 305,662.70 | 58,048.66 | 75/75/75/22 | 8/6/14 | -4.52% / +3.31% | 带 ?q=，securable |
| build_018 | 711,596.84 | 67,165.35 | 24/17/18/75 | 5/9/14 | -6.07% / +4.71% | 带 ?q=，securable |

真实权重例：build_020 攻速 +6.75%、攻击技能等级 +4.24%；build_018 召唤生物技能等级 +12.02%、召唤生物攻施速 +5.45%、召唤生物暴击几率 +1.89%。两套构筑重复计算基准完全一致。

### 未完全关闭的精度问题

- build_018 的原始 WeGame `panelAttr` 确实是 75/75/75/75，`skillsDps` 390112 对应 `player_melee_2hmace`（双手锤普通攻击）。PoB2 FullDPS 是可还原且启用技能组的总输出，不能直接与官方单技能估计比较；快照不记录所有技能启用与战斗设定。我未注入补偿抗性或倍率来凑出官方面板。
- 本地引擎 0.24.0 仍不支持/无法充分还原海纳百川、部分遗产装/雕像与珠宝机制等；build_018 本次有 17 条结构化 engineWarnings（含比较口径和配置缺失说明），UI 和 Agent 均可见。需要同版本完整 PoB2 XML、明确技能启用/武器组及其他战斗状态才能继续做精确同条件对比。
- PobTools-zh 合并后，本地引擎基底名 1756/1756、暗金名 441/441 有简中显示，技能名 959/961；反向规则 31,640 条、正向规则 33,210 条。实际赛季词缀与新机制不会凭空补齐，不能宣称 100% 无损汉化。
- 三服实际挂单数据未进行联网验收（按任务要求 Mock），台服繁中不能可靠映射时跳过；汇率缺失时不使用虚构固定值。

## 交付与复现

```powershell
pnpm verify
node scripts/verify-daemon.mjs
node scripts/pack-engine.mjs --zip
pnpm build:desktop
node packages/cli/dist/index.js setup --global --json
```

最终打包目录：`apps/desktop/release/final-verified/`。初次 electron-builder Windows 临时目录原子重命名遇 EPERM/EBUSY，改用已下载的官方 Electron zip 独立解压目录作为 electronDist 后成功。README 记录复现方式。该包未签名；未在本机执行 NSIS 安装以免改变用户环境。

vendor、玩家 data/builds、release 等仍由 .gitignore 忽略。仅同步可追踪的静态字典、脱敏 fixtures、源码、锁文件和文档，未提交 Git，未实际覆盖用户全局 Skill。

### 最终打包产物（实际成功，electron-builder 退出码 0）

| 文件（相对最终打包目录） | 大小 | SHA-256 |
|---|---:|---|
| PoE2 Copilot Setup 0.1.0.exe | 115.90 MiB | 9C16A455614AB48785AB19A78F86C99B4AB516E3FD11966A61EFE59B9249E9C0 |
| PoE2 Copilot 0.1.0.exe | 104.73 MiB | 5D7A1AD3D29F88930A9B2550AA11F4109584815EB8976DF83372C6A46929FEDF |

最终版本的 win-unpacked 主程序及 portable exe 均实际执行 `--smoke-report` 成功（退出码 0，packaged=true，PoB2 0.24.0，Web 200，黄金 XML DPS=17.768839，EHP=590.732237）。没有执行系统安装或改动游戏客户端。
