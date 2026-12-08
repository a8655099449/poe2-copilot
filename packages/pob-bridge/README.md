# @poe2-copilot/pob-bridge

Headless PoB2（LuaJIT 子进程）桥接层，唯一职责是把 `packages/core` 的"精确模拟"请求翻译成 PoB2 计算并返回结构化面板。

**一切数值必须来自 PoB2 引擎本身**；本包不含任何手写伤害/防御公式，引擎缺失时诚实返回 `ENGINE_UNAVAILABLE`。

## 结构

| 文件                      | 说明                                                                           |
| ------------------------- | ------------------------------------------------------------------------------ |
| `src/detect.ts`           | 只读探测 `POE2_LUAJIT_PATH` / `POE2_POB_DIR` / `vendor/luajit` / `vendor/pob2` |
| `src/factory.ts`          | 生产工厂：三者齐备才创建真实适配器，否则返回 `null`                            |
| `src/luajit-adapter.ts`   | 常驻子进程适配器：按行 JSON-RPC、超时熔断、崩溃重启                            |
| `src/protocol.ts`         | 对引擎输出的 Zod 严格校验（引擎属于不可信外部进程）                            |
| `lua/headless_bridge.lua` | 运行在 LuaJIT 内的桥接脚本，加载 `PathOfBuilding-PoE2/src/HeadlessWrapper.lua` |

## 协议

每行一个 JSON 对象（stdin 请求 / stdout 响应）：

```text
{"id":1,"method":"ping","params":{}}
{"id":1,"ok":true,"result":{"version":"..."}}

{"id":2,"method":"calc_stats","params":{"xml":"<PathOfBuilding ...>","preset":"mapping"}}
{"id":2,"ok":true,"result":{"fullDps":123456,"ehp":8123,"maxHit":{...},"resists":{...},"spirit":{...},"recovery":{...}}}
```

方法：`ping`、`calc_stats`、`diff_item`、`stat_weights`。

超时约定（适配器侧强制，超时即杀进程并返回 `ENGINE_RESTARTED`）：

- `calc_stats` / `diff_item`：≤ 3000ms
- `stat_weights`：≤ 15000ms

子进程崩溃、stdout 非 JSON、缓冲超限都会熔断清理；下一次请求自动拉起干净实例，并累计 `restarts`。每次请求都从 XML 文本重新加载构筑，**假设性模拟绝不会写回已保存的 Build 文件**。

## 环境准备

1. 获取 LuaJIT（Windows 使用 `luajit.exe`），任选其一：
   - 放置到 `vendor/luajit/luajit.exe`；
   - 或设置环境变量 `POE2_LUAJIT_PATH` 指向可执行文件。
2. 获取 PoB2 数据目录（含 `src/HeadlessWrapper.lua`），任选其一：
   - `git clone https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2 vendor/pob2`；
   - 或设置 `POE2_POB_DIR` 指向本机已安装的 Path of Building PoE2 目录。
3. 运行诊断：

```bash
powershell -ExecutionPolicy Bypass -File scripts/setup-pob2.ps1 -CheckOnly
node packages/cli/dist/index.js system doctor --json
```

`system doctor` 的 `engineReady=false` 时，`sim_*` 会如实返回 `ENGINE_UNAVAILABLE` 与修复建议，**不会编造数值**。

## 验证步骤（引擎到位后）

```bash
# 1. 环境自检
node packages/cli/dist/index.js system doctor --json

# 2. 导入示例构筑
node packages/cli/dist/index.js build import --file fixtures/pob2/sample_build.xml --json

# 3. 精确面板（应为 source=pob_engine，且 meta.engineVersion 非空）
node packages/cli/dist/index.js sim calc --build build_001 --json

# 4. 防御评估（叠加 T15 换界石词缀）
node packages/cli/dist/index.js sim diagnose-defense --build build_001 --tier 15 --map-file fixtures/clipboard/04_waystone_t15.txt --json

# 5. 属性权重 / 换装对比
node packages/cli/dist/index.js sim stat-weights --build build_001 --top 5 --json
node packages/cli/dist/index.js sim diff-item --build build_001 --slot "Weapon 1" --text "<中文物品文本>" --json
```

验收标准：

- `sim calc` 的 `fullDps/ehp/resists` 与 PoB2 界面同配置下一致（±显示舍入）；
- 引擎进程被 kill 后再次调用能自动重启（`system doctor` 的 `engine.restarts` 增加），业务不崩溃；
- 移除 `vendor/pob2` 后立刻退回 `ENGINE_UNAVAILABLE`，无任何"兜底公式"。

## 已知边界（诚实声明）

- `headless_bridge.lua` 依赖 PoB2 版本暴露的 `LoadBuildFromXML`、`calcsTab:BuildOutput`、`itemsTab:AddItem`、`newItem` 等 API；不同 PoB2 版本若缺少这些 API，桥接会返回 `UNSUPPORTED_OPERATION` / `ENGINE_UNAVAILABLE` 而不是伪造数据。
- `stat_weights` 通过 PoB 标准英文词缀行逐条扰动（每次重建构筑），每条约一次完整计算，`--top` 过大时应关注 15s 超时。
- 字段提取对 PoB2 输出键名做了多候选探测（如 `FullDPS`/`TotalDPS`），缺失字段如实返回 `null`。
- 本仓库离线环境无法执行 LuaJIT 验证；协议层已经用 Node 假桥接进程（`test/fixtures/fake-bridge.mjs`）覆盖超时、熔断、崩溃重启与结构校验，真实数值一致性需要在具备 PoB2 的机器上按上文验收。

## 测试

```bash
pnpm test   # 含 test/adapter.test.ts（子进程协议/超时/崩溃重启）与 test/detect.test.ts
```

`test/mock-adapter.ts` 仅供测试注入 `core`；生产工厂永远不会返回 Mock。
