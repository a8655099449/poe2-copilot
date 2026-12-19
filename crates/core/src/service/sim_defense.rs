use std::collections::HashSet;

use poe2_contracts::{
    DangerSeverity, DangerTagCode, DefensePanel, MapTextOrMods, RiskLevel, Vulnerability,
    WaystoneDangerTag, RESIST_CAP,
};

use crate::parsers::cn_clipboard::{
    compute_danger_score, match_danger_tags, parse_cn_clipboard_text,
};

#[derive(Debug, Clone)]
pub struct MapModInfo {
    pub mods: Vec<String>,
    pub danger_tags: Vec<WaystoneDangerTag>,
    pub danger_score: f64,
}

fn format_num(value: f64) -> String {
    if (value - value.round()).abs() < 1e-9 {
        format!("{}", value.round() as i64)
    } else {
        format!("{value}")
    }
}

/// T15 物理一击线参考危险线：`1000 + 500 × (tier - 1)`。仅作静态风险阈值，不是模拟值。
pub fn phys_max_hit_danger_line(target_tier: i32) -> f64 {
    f64::from(1000 + 500 * (target_tier.max(1) - 1))
}

fn from_mod_lines(mods: Vec<String>) -> MapModInfo {
    let danger_tags = match_danger_tags(&mods);
    let danger_score = compute_danger_score(&danger_tags);
    MapModInfo {
        mods,
        danger_tags,
        danger_score,
    }
}

/// 兼容「整个换界石 Ctrl+C 文本」与「裸词缀行数组/多行文本」两种输入。
pub fn parse_map_mod_input(input: Option<&MapTextOrMods>) -> MapModInfo {
    let Some(input) = input else {
        return MapModInfo {
            mods: Vec::new(),
            danger_tags: Vec::new(),
            danger_score: 0.0,
        };
    };

    match input {
        MapTextOrMods::Mods(lines) => {
            let mods = lines
                .iter()
                .map(|l| l.trim().to_owned())
                .filter(|l| !l.is_empty())
                .collect();
            from_mod_lines(mods)
        }
        MapTextOrMods::Text(raw) => {
            let text = raw.trim();
            if text.contains("稀 有 度") || text.contains("稀有度") {
                if let Ok(parsed) = parse_cn_clipboard_text(text) {
                    if let Some(ws) = parsed.waystone {
                        return MapModInfo {
                            mods: ws.mods.into_iter().map(|m| m.text).collect(),
                            danger_tags: ws.danger_tags,
                            danger_score: ws.danger_score,
                        };
                    }
                    return from_mod_lines(
                        parsed.explicit_mods.into_iter().map(|m| m.text).collect(),
                    );
                }
            }
            let mods = text
                .lines()
                .map(|l| l.trim().to_owned())
                .filter(|l| !l.is_empty())
                .collect();
            from_mod_lines(mods)
        }
    }
}

pub struct AnalyzeDefenseParams<'a> {
    pub baseline: &'a DefensePanel,
    pub with_map_mods: Option<&'a DefensePanel>,
    pub danger_tags: &'a [WaystoneDangerTag],
    pub target_tier: i32,
}

#[derive(Debug, Clone)]
pub struct DefenseAnalysis {
    pub risk_level: RiskLevel,
    pub vulnerabilities: Vec<Vulnerability>,
}

const fn severity_rank(severity: DangerSeverity) -> u8 {
    match severity {
        DangerSeverity::Low => 0,
        DangerSeverity::Medium => 1,
        DangerSeverity::High => 2,
        DangerSeverity::Critical => 3,
    }
}

const fn to_risk_level(severity: DangerSeverity) -> RiskLevel {
    match severity {
        DangerSeverity::Low => RiskLevel::Low,
        DangerSeverity::Medium => RiskLevel::Medium,
        DangerSeverity::High => RiskLevel::High,
        DangerSeverity::Critical => RiskLevel::Critical,
    }
}

pub fn analyze_defense(params: AnalyzeDefenseParams<'_>) -> DefenseAnalysis {
    let AnalyzeDefenseParams {
        baseline,
        with_map_mods,
        danger_tags,
        target_tier,
    } = params;

    let mut vulnerabilities = Vec::new();
    let mut seen = HashSet::new();
    let mut push = |entry: Vulnerability| {
        if seen.insert(entry.code.clone()) {
            vulnerabilities.push(entry);
        }
    };

    let resist_cap = f64::from(RESIST_CAP);
    for (code_key, label_cn, val_opt) in [
        ("fire", "火焰", baseline.resists.fire),
        ("cold", "冰霜", baseline.resists.cold),
        ("lightning", "闪电", baseline.resists.lightning),
    ] {
        if let Some(value) = val_opt.filter(|&v| v < resist_cap) {
            push(Vulnerability {
                code: format!("uncapped_{code_key}_resist"),
                severity: if value < 0.0 {
                    DangerSeverity::Critical
                } else {
                    DangerSeverity::High
                },
                label: format!("{label_cn}抗性未达 {RESIST_CAP}% 上限"),
                detail: format!(
                    "当前 {label_cn}抗性 {}%，距 {RESIST_CAP}% 还差 {} 点。",
                    format_num(value),
                    format_num(resist_cap - value)
                ),
                metric: Some(value),
                threshold: Some(resist_cap),
            });
        }
    }

    if let Some(chaos) = baseline.resists.chaos {
        if chaos < 0.0 {
            push(Vulnerability {
                code: "negative_chaos_resist".to_owned(),
                severity: DangerSeverity::Critical,
                label: "混沌抗性为负数".to_owned(),
                detail: format!(
                    "当前混沌抗性 {}%，额外混沌伤害词缀会直接放大为致命一击。",
                    format_num(chaos)
                ),
                metric: Some(chaos),
                threshold: Some(0.0),
            });
        } else if chaos < 30.0 {
            push(Vulnerability {
                code: "low_chaos_resist".to_owned(),
                severity: DangerSeverity::High,
                label: "混沌抗性偏低".to_owned(),
                detail: format!(
                    "当前混沌抗性 {}%，低于 30% 安全线，遇到额外混沌伤害词缀极易猝死。",
                    format_num(chaos)
                ),
                metric: Some(chaos),
                threshold: Some(30.0),
            });
        }
    }

    let danger_line = phys_max_hit_danger_line(target_tier);
    if let Some(phys_max_hit) = baseline.max_hit.phys.filter(|&p| p < danger_line) {
        push(Vulnerability {
            code: "low_phys_max_hit".to_owned(),
            severity: if phys_max_hit < danger_line * 0.6 {
                DangerSeverity::Critical
            } else {
                DangerSeverity::High
            },
            label: format!("物理一击线低于 T{target_tier} 危险线"),
            detail: format!(
                "当前物理最大承受伤害 {}，T{target_tier} 参考危险线 {}。",
                phys_max_hit.round() as i64,
                danger_line.round() as i64
            ),
            metric: Some(phys_max_hit),
            threshold: Some(danger_line),
        });
    }

    if let (Some(modded), Some(base_ehp)) = (with_map_mods, baseline.ehp) {
        if let Some(modded_ehp) = modded.ehp {
            let drop_pct = if base_ehp > 0.0 {
                ((base_ehp - modded_ehp) / base_ehp) * 100.0
            } else {
                0.0
            };
            if drop_pct >= 25.0 {
                push(Vulnerability {
                    code: "map_mods_ehp_drop".to_owned(),
                    severity: if drop_pct >= 40.0 {
                        DangerSeverity::Critical
                    } else {
                        DangerSeverity::High
                    },
                    label: "叠加地图词缀后有效血量大幅下跌".to_owned(),
                    detail: format!(
                        "有效血量由 {} 降至 {}（-{drop_pct:.1}%）。",
                        base_ehp.round() as i64,
                        modded_ehp.round() as i64
                    ),
                    metric: Some(modded_ehp),
                    threshold: Some(base_ehp * 0.75),
                });
            }
            if let (Some(base_phys), Some(modded_phys)) =
                (baseline.max_hit.phys, modded.max_hit.phys)
            {
                if base_phys - modded_phys > 0.0 && modded_phys < danger_line {
                    push(Vulnerability {
                        code: "map_mods_phys_max_hit_below_line".to_owned(),
                        severity: DangerSeverity::Critical,
                        label: "地图词缀叠加后物理一击线跌破危险线".to_owned(),
                        detail: format!(
                            "叠加词缀后物理一击线 {}，低于 T{target_tier} 危险线 {}。",
                            modded_phys.round() as i64,
                            danger_line.round() as i64
                        ),
                        metric: Some(modded_phys),
                        threshold: Some(danger_line),
                    });
                }
            }
        }
    }

    let no_regen = danger_tags.iter().any(|t| {
        matches!(
            t.code,
            DangerTagCode::NoRegen | DangerTagCode::ReducedRecovery
        )
    });
    let life_recovery = baseline.recovery.life_per_second.unwrap_or(0.0);
    let es_recovery = baseline.recovery.es_per_second.unwrap_or(0.0);
    if no_regen && life_recovery <= 0.0 && es_recovery <= 0.0 {
        push(Vulnerability {
            code: "no_recovery_with_no_regen".to_owned(),
            severity: DangerSeverity::Critical,
            label: "地图禁止/削弱回复且角色没有回复来源".to_owned(),
            detail: "换界石词缀削弱回复，同时面板生命/护盾每秒回复均为 0，持续消耗下无法自愈。"
                .to_owned(),
            metric: Some(life_recovery.max(es_recovery)),
            threshold: Some(0.0),
        });
    }

    for tag in danger_tags {
        if tag.severity != DangerSeverity::Critical {
            continue;
        }
        let code_str = serde_json::to_value(tag.code)
            .ok()
            .and_then(|v| v.as_str().map(str::to_owned))
            .unwrap_or_else(|| "critical".to_owned());
        push(Vulnerability {
            code: format!("lethal_map_mod_{code_str}"),
            severity: DangerSeverity::Critical,
            label: format!("致命地图词缀：{}", tag.label),
            detail: format!(
                "换界石词缀「{}」与当前防御体系直接冲突，属于禁打词缀。",
                tag.matched_text.as_deref().unwrap_or(&tag.label)
            ),
            metric: None,
            threshold: None,
        });
    }

    let worst = vulnerabilities
        .iter()
        .fold(DangerSeverity::Low, |acc, entry| {
            if severity_rank(entry.severity) > severity_rank(acc) {
                entry.severity
            } else {
                acc
            }
        });

    DefenseAnalysis {
        risk_level: to_risk_level(worst),
        vulnerabilities,
    }
}
