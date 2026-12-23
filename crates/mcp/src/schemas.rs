use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const TOOL_NAMES: [&str; 33] = [
    "system_status",
    "system_doctor",
    "ninja_import_har",
    "ninja_analyze_meta",
    "build_import",
    "build_save",
    "build_export",
    "build_select",
    "build_delete",
    "build_list",
    "build_inspect",
    "clipboard_parse_text",
    "clipboard_read_latest",
    "sim_calc_stats",
    "sim_diagnose_defense",
    "sim_stat_weights",
    "sim_diff_item",
    "sim_diff_tree",
    "item_share",
    "trade_item_link",
    "trade_build_weighted_query",
    "trade_search_and_rank",
    "trade_lookup_stats",
    "trade_search_items",
    "plan_create",
    "plan_list",
    "plan_get",
    "plan_export_html",
    "ui_focus_view",
    "ui_preview_tree",
    "ui_preview_item",
    "ui_preview_plan",
    "agent_activity_report",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpToolSpec {
    pub name: String,
    pub title: String,
    pub description: String,
    pub input_schema: Value,
}

fn spec(name: &str, title: &str, description: &str, input_schema: Value) -> McpToolSpec {
    McpToolSpec {
        name: name.to_owned(),
        title: title.to_owned(),
        description: description.to_owned(),
        input_schema,
    }
}

pub fn build_mcp_tool_specs() -> Vec<McpToolSpec> {
    vec![
        spec(
            "system_status",
            "系统状态自检",
            "检查 PoE2 Copilot 底座状态：PoB2 引擎是否就绪、当前 activeBuild、剪贴板通道可用性与数据目录。Agent 开场必调。",
            json!({
                "type": "object",
                "properties": {
                    "realm": { "type": "string", "enum": ["cn"], "default": "cn" }
                }
            }),
        ),
        spec(
            "system_doctor",
            "引擎环境诊断",
            "诊断 Headless PoB2 运行环境：luajit 路径、PoB2 数据目录、桥接脚本是否存在，以及子进程运行状态与重启次数；给出修复建议（如运行 scripts/setup-pob2.ps1）。",
            json!({
                "type": "object",
                "properties": {}
            }),
        ),
        spec(
            "ninja_import_har",
            "读取忍者网 HAR",
            "只读本机 HAR，返回脱敏榜单、角色编号和关联行。filePath 为本地文件路径，offset、limit 分页。不会创建或选中角色。",
            json!({
                "type": "object",
                "properties": {
                    "filePath": { "type": "string", "minLength": 1, "maxLength": 4096 },
                    "offset": { "type": "integer", "minimum": 0 },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 50 }
                },
                "required": ["filePath"],
                "additionalProperties": false
            }),
        ),
        spec(
            "ninja_analyze_meta",
            "统计忍者网流派",
            "使用同一 filePath 和 searchId 离线统计。默认返回摘要，section 可查 rows、skills、keypassives、items、weaponmode、combinations、damageTypes 等，按 topN 和 offset 翻页。请区分全量、返回行和 DPS 有效行。",
            json!({
                "type": "object",
                "properties": {
                    "filePath": { "type": "string", "minLength": 1, "maxLength": 4096 },
                    "searchId": { "type": "string", "pattern": "^search_[1-9]\\d*$" },
                    "section": {
                        "type": "string",
                        "enum": [
                            "summary", "rows", "combinations", "dpsSkills", "damageTypes",
                            "rowSkills", "rowPassives", "skills", "keypassives", "items",
                            "weaponmode", "allskills", "spiritgems", "traits", "anointed", "class"
                        ]
                    },
                    "topN": { "type": "integer", "minimum": 1, "maximum": 50 },
                    "offset": { "type": "integer", "minimum": 0 }
                },
                "required": ["filePath", "searchId"],
                "additionalProperties": false
            }),
        ),
        spec(
            "build_import",
            "导入角色构筑",
            "导入构筑：PoB2 分享码（pob_code）、本地 XML 路径（xml_file）、原始 XML（raw_xml）、国服 WeGame 角色数据（wegame_share / wegame_file / wegame_json）、poe.ninja 角色数据（poe_ninja_url / poe_ninja_file / poe_ninja_json）、角色文件 JSON（character_bundle）或 PoE2 Copilot 角色分享码（character_code）。多角色 HAR 请传 ninja_import_har 返回的 characterId。保存并选中构筑，返回 build.buildId。",
            json!({
                "type": "object",
                "properties": {
                    "characterId": { "type": "string", "pattern": "^character_[1-9]\\d*$" },
                    "sourceType": {
                        "type": "string",
                        "enum": [
                            "pob_code", "pobb_url", "xml_file", "raw_xml",
                            "wegame_file", "wegame_json", "wegame_share",
                            "poe_ninja_url", "poe_ninja_file", "poe_ninja_json",
                            "character_bundle", "character_code"
                        ]
                    },
                    "payload": { "type": "string", "minLength": 1 },
                    "alias": { "type": "string", "minLength": 1 },
                    "realm": { "type": "string", "enum": ["cn"], "default": "cn" }
                },
                "required": ["sourceType", "payload"]
            }),
        ),
        spec(
            "build_save",
            "保存构筑",
            "覆盖保存或另存构筑，更新装备、天赋、珠宝及背包。activeWeaponSet 保存当前武器组（1 或 2）。",
            json!({
                "type": "object",
                "properties": {
                    "buildId": { "type": "string", "minLength": 1 },
                    "mode": { "type": "string", "enum": ["overwrite", "save_as"] },
                    "alias": { "type": ["string", "null"], "minLength": 1 },
                    "gear": { "type": "array", "items": { "type": "object" } },
                    "activeWeaponSet": { "type": "integer", "enum": [1, 2] },
                    "treeHashes": { "type": "array", "items": { "type": "integer" } },
                    "treeJewels": { "type": "array", "items": { "type": "object" } },
                    "skills": { "type": "array", "items": { "type": "object" } },
                    "backpack": { "type": "array", "items": { "type": "object" } }
                },
                "required": ["buildId", "mode"]
            }),
        ),
        spec(
            "build_export",
            "导出角色",
            "默认返回已保存的角色摘要。detail=full 返回完整角色文件，detail=share 返回可通过 character_code 重新导入的单行分享码。",
            json!({
                "type": "object",
                "properties": {
                    "buildId": { "type": "string", "minLength": 1 },
                    "detail": { "type": "string", "enum": ["summary", "full", "share"] }
                },
                "required": ["buildId"]
            }),
        ),
        spec(
            "build_select",
            "选择角色或标记玩家角色",
            "用 selection=active 切换当前构筑，或用 selection=player 指定唯一的玩家角色。传 buildId=null 清除该选择。",
            json!({
                "type": "object",
                "properties": {
                    "selection": { "type": "string", "enum": ["active", "player"] },
                    "buildId": { "type": ["string", "null"], "minLength": 1 }
                },
                "required": ["selection", "buildId"]
            }),
        ),
        spec(
            "build_delete",
            "删除角色",
            "永久删除指定的本地角色存档。必须先获得玩家对该角色的明确确认，再传 confirm=true。",
            json!({
                "type": "object",
                "properties": {
                    "buildId": { "type": "string", "pattern": "^build_\\d+$" },
                    "confirm": { "type": "boolean", "const": true }
                },
                "required": ["buildId", "confirm"]
            }),
        ),
        spec(
            "build_list",
            "列出已导入构筑",
            "列出本地构筑摘要、当前 activeBuildId 与玩家角色 playerBuildId。",
            json!({
                "type": "object",
                "properties": {}
            }),
        ),
        spec(
            "build_inspect",
            "分段读取构筑详情",
            "按 section 读取构筑详情。gear 可按 slot 读单槽位；skills 标记 PoB2 主技能组 isMain，并保留同名配置。gear 或 skills 传 slot=\"*\" 可读取完整列表。defense 在引擎就绪时返回 PoB2 防御计算，并在 WeGame 快照可用时附带官方面板。",
            json!({
                "type": "object",
                "properties": {
                    "buildId": { "type": "string", "minLength": 1 },
                    "section": {
                        "type": "string",
                        "enum": ["summary", "gear", "skills", "defense", "spirit", "tree", "backpack"],
                        "default": "summary"
                    },
                    "slot": { "type": "string", "minLength": 1 }
                },
                "required": ["buildId"]
            }),
        ),
        spec(
            "clipboard_parse_text",
            "解析国服物品文本",
            "解析国服 PoE 2 Ctrl+C 物品/换界石/宝石纯文本，返回结构化词缀；换界石额外返回高危词缀静态标签与 dangerScore。",
            json!({
                "type": "object",
                "properties": {
                    "rawText": { "type": "string", "minLength": 1 },
                    "realm": { "type": "string", "enum": ["cn"], "default": "cn" }
                },
                "required": ["rawText"]
            }),
        ),
        spec(
            "clipboard_read_latest",
            "读取并解析剪贴板",
            "读取 Windows 剪贴板最新文本并解析为结构化物品；autoParse=false 时仅返回裁剪后的原始文本。",
            json!({
                "type": "object",
                "properties": {
                    "autoParse": { "type": "boolean", "default": true },
                    "maxRawChars": { "type": "integer", "minimum": 100, "maximum": 20000, "default": 4000 }
                }
            }),
        ),
        spec(
            "sim_calc_stats",
            "精确计算 DPS/EHP/一击线",
            "调用 Headless PoB2 计算 DPS、角色属性、EHP、一击线、抗性、精魂和回复。combatDetails 细分主技能击中、有效暴击、异常伤害、综合 DPS 贡献、魔力续航，以及 damageBreakdown（五系伤害占比、直击/持续占比与频率/暴伤/Inc/More/穿透等乘区）与 skillBreakdown（全部启用技能及触发技能的真实 DPS 分布）。nodesOverride、gearOverride、jewelsOverride、skillsOverride 可用完整列表覆盖草稿数据，weaponSetOverride 可临时切换武器组（1 或 2）。weaponSetUsed 返回主技能实际使用的武器组。mapMods 可附加换界石词缀。",
            json!({
                "type": "object",
                "properties": {
                    "buildId": { "type": "string", "minLength": 1 },
                    "preset": { "type": "string", "enum": ["mapping", "pinnacle_boss"], "default": "mapping" },
                    "mapMods": { "type": "array", "maxItems": 50, "items": { "type": "string", "minLength": 1 } },
                    "nodesOverride": { "type": "array", "items": { "type": "integer", "minimum": 1 } },
                    "gearOverride": { "type": "array", "items": { "type": "object" } },
                    "jewelsOverride": { "type": "array", "items": { "type": "object" } },
                    "skillsOverride": { "type": "array", "items": { "type": "object" } },
                    "weaponSetOverride": { "type": "integer", "enum": [1, 2] }
                },
                "required": ["buildId"]
            }),
        ),
        spec(
            "sim_diagnose_defense",
            "防御风险评估",
            "结合 PoB2 精确面板与国服换界石高危词缀静态标签，按目标层数（默认 T15）输出风险等级、防御漏洞列表（抗性未满、一击线不足、地图词缀压制等）与词缀危险度。",
            json!({
                "type": "object",
                "properties": {
                    "buildId": { "type": "string", "minLength": 1 },
                    "mapTextOrMods": {
                        "oneOf": [
                            { "type": "string", "minLength": 1 },
                            { "type": "array", "minItems": 1, "items": { "type": "string", "minLength": 1 } }
                        ]
                    },
                    "targetTier": { "type": "integer", "minimum": 1, "maximum": 16, "default": 15 }
                },
                "required": ["buildId"]
            }),
        ),
        spec(
            "sim_stat_weights",
            "属性权重排序",
            "基于 PoB2 逐属性扰动计算核心属性（主属性/生命%/暴击等）对 metric（dps/ehp/balanced）的收益权重，返回 Top N 排序，用于指导装备词缀取舍。",
            json!({
                "type": "object",
                "properties": {
                    "buildId": { "type": "string", "minLength": 1 },
                    "metric": { "type": "string", "enum": ["dps", "ehp", "balanced"], "default": "balanced" },
                    "topN": { "type": "integer", "minimum": 1, "maximum": 50, "default": 10 }
                },
                "required": ["buildId"]
            }),
        ),
        spec(
            "sim_diff_item",
            "替换装备收益对比",
            "将候选物品文本套用到指定槽位做假设性模拟，返回 DPS/EHP/一击线/抗性/精神值增量，并检查属性需求是否被破坏；不污染当前基线构筑。",
            json!({
                "type": "object",
                "properties": {
                    "buildId": { "type": "string", "minLength": 1 },
                    "slot": { "type": "string", "minLength": 1 },
                    "itemText": { "type": "string", "minLength": 1 },
                    "item": { "type": "object" },
                    "preset": { "type": "string", "enum": ["mapping", "pinnacle_boss"], "default": "mapping" }
                },
                "required": ["buildId", "slot"]
            }),
        ),
        spec(
            "sim_diff_tree",
            "模拟点天赋收益对比",
            "基于已有构筑的当前天赋树，传入 addNodes / removeNodes 增量调整节点（或传 nodes 完整节点集合），通过 Headless PoB2 计算点前与点后的 DPS、EHP、一击线、血量/护盾/魔力/精魂、抗性与属性变化；不会修改已保存构筑，结果包含 finalNodes 供 ui_preview_tree 或 build_save 继续使用。",
            json!({
                "type": "object",
                "properties": {
                    "buildId": { "type": "string", "minLength": 1 },
                    "nodes": { "type": "array", "maxItems": 600, "items": { "type": "integer", "minimum": 1 } },
                    "addNodes": { "type": "array", "maxItems": 200, "items": { "type": "integer", "minimum": 1 } },
                    "removeNodes": { "type": "array", "maxItems": 200, "items": { "type": "integer", "minimum": 1 } },
                    "preset": { "type": "string", "enum": ["mapping", "pinnacle_boss"], "default": "mapping" },
                    "mapMods": { "type": "array", "maxItems": 50, "items": { "type": "string", "minLength": 1 } }
                },
                "required": ["buildId"]
            }),
        ),
        spec(
            "item_share",
            "生成或解析物品分享码",
            "传入 item 生成分享码，或传入 code 读取装备、珠宝属性及国服集市链接。可用 league 指定国服联赛。",
            json!({
                "type": "object",
                "properties": {
                    "item": { "type": "object" },
                    "code": { "type": "string", "minLength": 1, "maxLength": 48000 },
                    "league": { "type": "string", "minLength": 1, "maxLength": 80 },
                    "affixMinPercent": { "type": "integer", "minimum": 0, "maximum": 100 }
                }
            }),
        ),
        spec(
            "trade_item_link",
            "生成国服装备或珠宝集市链接",
            "生成国服一口价搜索链接，预填已识别词缀，基底和增幅器默认关闭。affixMinPercent 默认 80，取值 0–100；0 只要求存在已勾选的词缀。",
            json!({
                "type": "object",
                "properties": {
                    "league": { "type": "string", "default": "瓦尔克拉斯征服者", "minLength": 1, "maxLength": 80 },
                    "kind": { "type": "string", "enum": ["equipment", "jewel"], "default": "equipment" },
                    "name": { "type": "string", "maxLength": 160 },
                    "baseType": { "type": ["string", "null"], "maxLength": 160 },
                    "rarity": { "type": "string", "enum": ["normal", "magic", "rare", "unique", "gem", "currency", "unknown"], "default": "unknown" },
                    "affixes": { "type": "object" },
                    "affixMinPercent": { "type": "integer", "minimum": 0, "maximum": 100, "default": 80 }
                }
            }),
        ),
        spec(
            "trade_build_weighted_query",
            "生成市集加权查询",
            "把 PoB2 属性权重换算为官方市集 Weighted Sum Query（强制 status=securable 一口价），可选价格上限；返回查询条件、已核实 statId 权重与可直接打开的市集链接。未授权/限流时降级为 L0 网页链接，绝不绕过限流。",
            json!({
                "type": "object",
                "properties": {
                    "buildId": { "type": "string", "minLength": 1 },
                    "slot": { "type": "string", "minLength": 1 },
                    "league": { "type": "string", "default": "瓦尔克拉斯征服者" },
                    "realm": { "type": "string", "enum": ["cn", "intl", "tw"], "default": "cn" },
                    "maxPriceDiv": { "type": "number", "exclusiveMinimum": 0 },
                    "topN": { "type": "integer", "minimum": 1, "maximum": 12, "default": 6 },
                    "statIdOverrides": { "type": "object", "additionalProperties": { "type": "string" } }
                },
                "required": ["buildId", "slot"]
            }),
        ),
        spec(
            "trade_search_and_rank",
            "市集挂单捡漏排名",
            "限流合规检索官方市集挂单（默认 10 条），逐件送入内置 PoB2 做假设换装模拟，按 DPS/EHP 收益与属性/抗性约束排序，返回捡漏候选卡片与市集直达链接；只读公开数据，永不自动密语或买货。",
            json!({
                "type": "object",
                "properties": {
                    "currencyRates": {
                        "type": "object",
                        "properties": {
                            "exaltedPerDivine": { "type": "number", "exclusiveMinimum": 0 },
                            "chaosPerDivine": { "type": "number", "exclusiveMinimum": 0 }
                        }
                    },
                    "buildId": { "type": "string", "minLength": 1 },
                    "slot": { "type": "string", "minLength": 1 },
                    "league": { "type": "string", "default": "瓦尔克拉斯征服者" },
                    "realm": { "type": "string", "enum": ["cn", "intl", "tw"], "default": "cn" },
                    "maxPriceDiv": { "type": "number", "exclusiveMinimum": 0 },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 30, "default": 10 },
                    "preset": { "type": "string", "enum": ["mapping", "pinnacle_boss"], "default": "mapping" },
                    "topN": { "type": "integer", "minimum": 1, "maximum": 12, "default": 6 },
                    "statIdOverrides": { "type": "object", "additionalProperties": { "type": "string" } }
                },
                "required": ["buildId", "slot"]
            }),
        ),
        spec(
            "trade_lookup_stats",
            "查询国服市集词缀 ID",
            "按中文关键词（如“冰抗”、“精魂”、“移动速度”、“武器元素伤”）毫秒级查询国服 PoE2 官方市集 statId，区分局部/全局词缀并推荐分组类型。",
            json!({
                "type": "object",
                "properties": {
                    "query": { "type": "string", "minLength": 1, "maxLength": 120 },
                    "group": { "type": "string", "enum": ["explicit", "implicit", "enchant", "rune", "fractured", "desecrated", "pseudo"] },
                    "slot": { "type": "string", "minLength": 1 },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 50, "default": 15 }
                },
                "required": ["query"]
            }),
        ),
        spec(
            "trade_search_items",
            "结构化国服市集低价淘漏与模拟",
            "按槽位/基底/价格上限与多组词缀（支持 statId 或直接传中文 query 自动映射）检索国服市集一口价挂单，默认按价格升序（price_asc）淘漏；可指定 simulateWithBuildId 逐件过 Headless PoB2 试穿对比，并零额外请求生成 H4sI 单品唯一检索直达链接。只读检索，绝不自动交易。",
            json!({
                "type": "object",
                "properties": {
                    "league": { "type": "string", "default": "瓦尔克拉斯征服者", "minLength": 1, "maxLength": 80 },
                    "realm": { "type": "string", "enum": ["cn", "intl", "tw"], "default": "cn" },
                    "slot": { "type": "string", "minLength": 1 },
                    "category": { "type": "string", "minLength": 1 },
                    "name": { "type": "string", "maxLength": 160 },
                    "baseType": { "type": "string", "maxLength": 160 },
                    "rarity": { "type": "string", "enum": ["normal", "magic", "rare", "unique", "nonunique"] },
                    "minIlvl": { "type": "integer", "minimum": 1, "maximum": 100 },
                    "maxLevel": { "type": "integer", "minimum": 1, "maximum": 100 },
                    "corrupted": { "type": "boolean" },
                    "minSockets": { "type": "integer", "minimum": 1, "maximum": 6 },
                    "maxPrice": { "type": "number", "exclusiveMinimum": 0 },
                    "priceCurrency": { "type": "string", "enum": ["exalted", "chaos", "divine", "exalted_equivalent"], "default": "exalted" },
                    "statGroups": {
                        "type": "array",
                        "maxItems": 8,
                        "items": {
                            "type": "object",
                            "properties": {
                                "type": { "type": "string", "enum": ["and", "count", "weight", "not"], "default": "and" },
                                "min": { "type": "integer", "minimum": 1 },
                                "minWeight": { "type": "number" },
                                "filters": {
                                    "type": "array",
                                    "items": {
                                        "type": "object",
                                        "properties": {
                                            "statId": { "type": "string" },
                                            "query": { "type": "string" },
                                            "group": { "type": "string" },
                                            "min": { "type": "number" },
                                            "max": { "type": "number" },
                                            "weight": { "type": "number" },
                                            "disabled": { "type": "boolean" }
                                        }
                                    }
                                }
                            }
                        }
                    },
                    "sort": { "type": "string", "enum": ["price_asc", "price_desc", "weight_desc"], "default": "price_asc" },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 20, "default": 10 },
                    "simulateWithBuildId": { "type": "string", "minLength": 1 },
                    "simulateSlot": { "type": "string", "minLength": 1 },
                    "preset": { "type": "string", "enum": ["mapping", "pinnacle_boss"], "default": "mapping" },
                    "buildDirectLinks": { "type": "boolean", "default": true },
                    "verifyDirectLinks": { "type": "boolean", "default": false }
                }
            }),
        ),
        spec(
            "plan_create",
            "创建或更新换装方案",
            "将多槽位候选装备、市集直达链接、备选挂单、涂油与天赋调整保存为持久化换装方案（UpgradePlan），自动记录退换旧装并通过 Headless PoB2 实测换装前后整套面板（beforeStats / afterStats）。",
            json!({
                "type": "object",
                "properties": {
                    "planId": { "type": "string", "pattern": "^plan_[a-zA-Z0-9_-]{1,64}$" },
                    "buildId": { "type": "string", "minLength": 1 },
                    "title": { "type": "string", "minLength": 1, "maxLength": 120 },
                    "summary": { "type": "string", "maxLength": 1000 },
                    "budgetLabel": { "type": "string", "maxLength": 120 },
                    "slotChanges": {
                        "type": "array",
                        "minItems": 1,
                        "maxItems": 20,
                        "items": { "type": "object" }
                    },
                    "treeNodesOverride": { "type": "array", "items": { "type": "integer", "minimum": 1 } },
                    "anointRecommendation": { "type": "string", "maxLength": 240 },
                    "notes": { "type": "array", "maxItems": 30, "items": { "type": "string" } },
                    "preset": { "type": "string", "enum": ["mapping", "pinnacle_boss"], "default": "mapping" }
                },
                "required": ["buildId", "title", "slotChanges"]
            }),
        ),
        spec(
            "plan_list",
            "列出换装方案",
            "列出本地已保存的换装方案摘要（含槽位数、已购进度及换装前后 DPS/EHP），可按 buildId 过滤。",
            json!({
                "type": "object",
                "properties": {
                    "buildId": { "type": "string", "minLength": 1 }
                }
            }),
        ),
        spec(
            "plan_get",
            "读取换装方案详情",
            "按 planId 读取完整换装方案（含各槽位新旧装备词缀、市集直达链接、备选列表、购物状态与 PoB2 前后完整面板）。",
            json!({
                "type": "object",
                "properties": {
                    "planId": { "type": "string", "pattern": "^plan_[a-zA-Z0-9_-]{1,64}$" }
                },
                "required": ["planId"]
            }),
        ),
        spec(
            "plan_export_html",
            "导出 1:1 离线换装工作台 HTML",
            "将指定换装方案（传 planId）或角色当前快照（仅传 buildId）渲染为完全独立、零外部依赖的暗金风单文件 .html 工作台（含绿光纸娃娃、新旧装备对照、背包退换旧装、换装后/换装前切换与市集购物清单）。",
            json!({
                "type": "object",
                "properties": {
                    "planId": { "type": "string", "pattern": "^plan_[a-zA-Z0-9_-]{1,64}$" },
                    "buildId": { "type": "string", "minLength": 1 },
                    "outputPath": { "type": "string", "minLength": 1, "maxLength": 4096 },
                    "embedTree": { "type": "boolean", "default": true }
                }
            }),
        ),
        spec(
            "ui_focus_view",
            "切换客户端视图",
            "打开指定构筑的概览或天赋视图，可携带提示消息。",
            json!({
                "type": "object",
                "properties": {
                    "buildId": { "type": "string", "minLength": 1 },
                    "view": { "type": "string", "enum": ["overview", "talent"] },
                    "message": { "type": "string" }
                }
            }),
        ),
        spec(
            "ui_preview_tree",
            "预览天赋方案",
            "在桌面客户端沙盒预览指定天赋节点，不修改已保存构筑。",
            json!({
                "type": "object",
                "properties": {
                    "buildId": { "type": "string", "minLength": 1 },
                    "nodes": { "type": "array", "items": { "type": "integer", "minimum": 0 } },
                    "summary": { "type": "string" }
                },
                "required": ["buildId", "nodes"]
            }),
        ),
        spec(
            "ui_preview_item",
            "预览候选装备",
            "在桌面客户端预览候选装备及模拟收益，不修改已保存构筑。",
            json!({
                "type": "object",
                "properties": {
                    "buildId": { "type": "string", "minLength": 1 },
                    "slot": { "type": "string", "minLength": 1 },
                    "itemText": { "type": "string" },
                    "name": { "type": "string" },
                    "base": { "type": "string" },
                    "rarity": { "type": "string" },
                    "mods": { "type": "array", "items": { "type": "string" } },
                    "message": { "type": "string" }
                },
                "required": ["buildId", "slot"]
            }),
        ),
        spec(
            "ui_preview_plan",
            "在客户端预览换装方案",
            "通知打开的客户端直接切入指定换装方案的绿光预览工作台（纸娃娃高亮新装、旧装入背包、面板切换换装后/前对比与购物清单），不修改已保存角色存档。",
            json!({
                "type": "object",
                "properties": {
                    "buildId": { "type": "string", "minLength": 1 },
                    "planId": { "type": "string", "pattern": "^plan_[a-zA-Z0-9_-]{1,64}$" },
                    "message": { "type": "string" }
                },
                "required": ["buildId", "planId"]
            }),
        ),
        spec(
            "agent_activity_report",
            "上报 AI 活动",
            "将玩家可见的分析摘要实时推送到客户端「AI 活动」。开始时发送 plan，关键进展发送 progress，最后发送 result 或 error。同一任务复用 taskId 和 task。MCP 服务自动记录工具调用，无需重复上报常规工具动作。只发送简短摘要，避免私有推理、凭证和原始日志。",
            json!({
                "type": "object",
                "properties": {
                    "taskId": {
                        "type": "string",
                        "pattern": "^[a-zA-Z0-9_-]{1,64}$",
                        "description": "同一任务的稳定标识"
                    },
                    "task": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 80,
                        "description": "面向玩家的任务名称"
                    },
                    "kind": {
                        "type": "string",
                        "enum": ["plan", "progress", "tool", "result", "error"]
                    },
                    "message": {
                        "type": "string",
                        "minLength": 1,
                        "maxLength": 600,
                        "description": "面向玩家的简短摘要，不含凭证或原始日志"
                    },
                    "eventId": {
                        "type": "string",
                        "format": "uuid",
                        "description": "可选，重试同一条记录时复用"
                    }
                },
                "required": ["taskId", "task", "kind", "message"],
                "additionalProperties": false
            }),
        ),
    ]
}
