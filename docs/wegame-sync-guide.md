# 国服 WeGame 角色快照同步指南（零 Cookie）

本指南说明如何把《流放之路 2》国服 WeGame 角色页的官方数据导出为 `wegame_poe2_profile_snapshot_v1` JSON，并交给 `poe2-copilot` 做构筑解析与官方面板体检。

## 1. 合规与安全边界

- 只读：脚本仅调用角色页自身使用的 `Get*` 只读接口，不触发任何游戏内操作。
- 零 Cookie / 零 Token：脚本**绝不**读取 `document.cookie`、`localStorage` / `sessionStorage` 中的登录凭据，也不发送 `Authorization` 头；仅复用浏览器对当前同源页面的登录态。
- 本地处理：导出的 JSON 只保存在本机，由你手动导入 `poe2-copilot`；仓库与日志不接收任何账号凭证。
- 脱敏：脚本会剔除 `openid`、`account_name`、`role_id`、`last_login_time` 等账号标识字段，快照标记 `sanitized: true`。
- 本工具不内置大模型，也不做任何自动登录 / 自动交易。

## 2. 安装书签

1. 用浏览器登录 `https://www.wegame.com.cn`，进入《流放之路 2》自己的角色详情页。
2. 新建一个书签，名称例如 `PoE2 快照`，地址填入压缩后的 `javascript:` 版本（见下方第 3 节）。
3. 也可以不装书签：在该角色页按 F12 打开 DevTools Console，直接粘贴 `scripts/wegame-bookmarklet.js` 全文回车。

> 脚本依赖同源 `fetch`，必须在 `www.wegame.com.cn` 页面内执行，不要在其他站点或本地 HTML 中运行。

## 3. 生成 javascript: 书签地址

把 `scripts/wegame-bookmarklet.js` 全文压缩为单行并加上 `javascript:` 前缀即可，例如：

```bash
node -e "const s=require('fs').readFileSync('scripts/wegame-bookmarklet.js','utf8');process.stdout.write('javascript:'+encodeURIComponent(s))"
```

将输出整段粘进书签地址栏。注意部分浏览器会剥离 `javascript:` 前缀，需手动补回。

## 4. 接口与快照结构

脚本通过同源 `POST` 两段式调用 WeGame 官方只读接口（前缀 `/api/v1/wegame.pallas.poe2.Profile`，先调 `GetRoleInfo`，再并行拉取其余 6 项，导出前剥离所有账号标识与 `share_code`）：

| 快照字段 | 接口 | 关键内容 |
| --- | --- | --- |
| `roleInfo` | `GetRoleInfo` | 角色名、等级、`class_name`、进度短语 |
| `panelAttr` | `GetPanelAttr` | 生命/护盾/魔力/精魂、护甲/闪避/格挡、四抗、移速、三球上限、三属性 |
| `equipments` | `GetEquipments` | 装备槽、稀有度（含 `RunicRare`/`RunicUnique`）、词缀、符文词缀 |
| `talentTree` | `GetTalentTree` | `hashes` 已分配天赋、`specialisations` |
| `jewels` | `GetJewels` | `jewel_data`（二次序列化 JSON 字符串） |
| `skills` | `GetSkills` | 技能组、辅助宝石链接 |
| `skillsDps` | `GetSkillsDps` | 官方内部技能 DPS（英文内部 id） |

快照顶层结构：

```json
{
  "schema": "wegame_poe2_profile_snapshot_v1",
  "capturedAt": "2026-12-08T00:00:00.000Z",
  "realm": "cn",
  "sanitized": true,
  "roleInfo": { "result": { "error_code": 0 }, "role": {} },
  "panelAttr": { "result": { "error_code": 0 }, "life": "1791" },
  "equipments": { "result": { "error_code": 0 }, "equipments": [] },
  "talentTree": { "result": { "error_code": 0 }, "talent_tree": {} },
  "jewels": { "result": { "error_code": 0 }, "jewel_data": "[...]" },
  "skills": { "result": { "error_code": 0 }, "skills": [] },
  "skillsDps": { "result": { "error_code": 0 }, "skills_dps": [] }
}
```

个别接口失败时脚本会照常导出已获取的部分，并在弹窗中列出缺失项（`roleInfo` 缺失时仍可凭 `equipments` 识别角色）。

## 5. 分享链接一键导入（推荐，无需书签）

WeGame PoE2 助手提供「分享构筑」功能，分享页链接形如
`https://www.wegame.com.cn/helper/poe2/#/share/<share_code>`。该链路对应的官方
`Get*` 接口**无需 Cookie 即可匿名拉取**，`poe2-copilot` 直接复用同一套解析器：

```bash
# 分享链接（或纯 share_code）一键导入
node packages/cli/dist/index.js build import --wegame-share "https://www.wegame.com.cn/helper/poe2/#/share/7LGhvQT3AbCd" --json

# Web 界面：导入弹窗第一栏 / 空状态首屏输入框粘贴链接即可
# MCP：build_import { sourceType: "wegame_share", payload: "<分享链接或 share_code>" }
```

实现要点：

- 先 `GetRoleInfo` 拿到 `area/openid/role_id`，再 `Promise.allSettled` 并行拉取
  `GetPanelAttr / GetEquipments / GetTalentTree / GetJewels / GetSkills / GetSkillsDps`；
  个别接口失败时照常组装可用部分并在 `hints` 中列出失败项。
- 组装为 `wegame_poe2_profile_snapshot_v1` 后走与 `wegame_json` 完全相同的解析路径，
  `meta.source="static_parser"`。
- 导入前自动剥离 `openid / role_id / account_name / share_code` 等账号标识，不写入磁盘。
- 分享链路只做只读拉取，不涉及登录、不读取 Cookie、不触发任何游戏内操作。

## 6. 导入与体检

```bash
# 导入本地快照（最常用）
node packages/cli/dist/index.js build import --wegame-file fixtures/wegame/sample_martial_artist_79.json --json

# 直接传原始 JSON 字符串
node packages/cli/dist/index.js build import --wegame-json "<快照 JSON>" --json

# 官方面板体检：抗性缺口 / 生命池 / 禁忌地图词缀提示
node packages/cli/dist/index.js build inspect --build build_001 --section defense --json
```

MCP 侧等价调用：`build_import` 的 `sourceType` 传 `wegame_file` / `wegame_json` / `wegame_share`，`payload` 传路径、原始 JSON 或分享链接。

## 7. 能力边界（必须如实告知 Agent）

- WeGame 官方面板**不含**一击线 Max Hit、精确 EHP、回复与词缀权重；引擎未就绪时 `build_inspect(section="defense")` 对 WeGame 构筑返回 `meta.source: "local_store"` 的静态体检结论，绝不冒充 `pob_engine`。
- WeGame 快照会在 Core 内确定性转换为 PoB2 XML（`wegameToPobXml`），引擎就绪后 4 个 `sim_*` 可直接对 WeGame 构筑给出真实引擎数值；未识别的基底/符文/词缀会作为 `hints` 明示，不静默编造。引擎缺失时统一返回 `ENGINE_UNAVAILABLE`。
- 辅助宝石链接按 `skills[].socketedItems` 还原；`skillsDps` 的内部英文 id 通过白名单关联国服中文名，未匹配项保持 `skillName: null`，不做臆造。

## 8. 故障排查

| 现象 | 处理 |
| --- | --- |
| 分享链接导入报「分享链接可能已失效」 | 分享码过期或非公开；让角色重新生成分享链接后重试 |
| 弹窗提示全部接口失败 | 确认已登录且处于角色详情页；用 DevTools Network 核对 `Get*` 实际路径后修改 `ENDPOINTS` |
| 导入报 `schema 不符` | 快照被手工改写或来自旧脚本；用书签重新导出 |
| 导入报 `不是合法 JSON` | 确认保存的是脚本下载的 `.json`，而非 HTML 页面另存 |
| `defense` 段仍有抗性缺口 | 官方数据即如此；提升抗性或规避对应地图词缀，需要精确数值时改用 PoB2 引擎 |
