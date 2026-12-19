use std::collections::HashSet;
use std::sync::OnceLock;

use poe2_contracts::{DangerSeverity, DangerTagCode, WaystoneDangerTag};
use regex::Regex;

struct CompiledDangerRule {
    code: DangerTagCode,
    severity: DangerSeverity,
    label: &'static str,
    exclude_substrings: &'static [&'static str],
    patterns: Vec<Regex>,
}

type WaystoneDangerRuleSpec = (
    DangerTagCode,
    DangerSeverity,
    &'static str,
    &'static [&'static str],
    &'static [&'static str],
);

fn compiled_rules() -> &'static [CompiledDangerRule] {
    static RULES: OnceLock<Vec<CompiledDangerRule>> = OnceLock::new();
    RULES.get_or_init(|| {
        let specs: &[WaystoneDangerRuleSpec] = &[
            (
                DangerTagCode::MinusMaxResist,
                DangerSeverity::Critical,
                "降低玩家最大元素抗性",
                &[],
                &[
                    r"降低\d+%?最大(元素)?抗性",
                    r"-\d+%?最大(元素)?抗性",
                    r"最大(元素)?抗性-\d+%",
                    r"-\d+%[^,，]*最大(元素)?抗性",
                ],
            ),
            (
                DangerTagCode::ExtraChaosDamage,
                DangerSeverity::High,
                "怪物获得额外混沌伤害",
                &[],
                &[r"额外.*混沌伤害"],
            ),
            (
                DangerTagCode::ExtraElementalDamage,
                DangerSeverity::High,
                "怪物获得额外元素伤害",
                &[],
                &[r"额外.*(火焰|冰霜|闪电|元素).*伤害"],
            ),
            (
                DangerTagCode::ElementalPenetration,
                DangerSeverity::High,
                "怪物元素穿透",
                &[],
                &[r"穿透.*(抗性|元素)", r"(火焰|冰霜|闪电)穿透"],
            ),
            (
                DangerTagCode::MonsterCrit,
                DangerSeverity::High,
                "怪物暴击几率提高",
                &[],
                &[r"怪物.*暴击几率.*(提高|增加)"],
            ),
            (
                DangerTagCode::MonsterCritDamage,
                DangerSeverity::High,
                "怪物暴击伤害加成提高",
                &[],
                &[r"怪物.*暴击伤害.*(提高|增加)"],
            ),
            (
                DangerTagCode::NoRegen,
                DangerSeverity::Critical,
                "玩家无法回复生命/魔力/能量护盾",
                &[],
                &[
                    r"无法回复(生命|魔力|能量护盾)",
                    r"不能回复(生命|魔力|能量护盾)",
                ],
            ),
            (
                DangerTagCode::ReducedRecovery,
                DangerSeverity::High,
                "玩家回复速率降低",
                &[],
                &[r"(降低|减少).*(生命|魔力|能量护盾).*(回复|恢复)"],
            ),
            (
                DangerTagCode::PlayerLossDot,
                DangerSeverity::Critical,
                "玩家每秒持续损失生命",
                &[],
                &[r"每秒.*(损失|失去|受到).*(生命|魔力|能量护盾)"],
            ),
            (
                DangerTagCode::ReducedArmour,
                DangerSeverity::Medium,
                "玩家护甲降低",
                &[],
                &[r"(降低|减少).*护甲"],
            ),
            (
                DangerTagCode::ReducedEvasion,
                DangerSeverity::Medium,
                "玩家闪避降低",
                &[],
                &[r"(降低|减少).*闪避"],
            ),
            (
                DangerTagCode::MonsterDamage,
                DangerSeverity::High,
                "怪物伤害提高",
                // 等价于 TS `/怪物(?!.*额外)(?!.*暴击).*(伤害|攻击).*(提高|增加)/`，保持线性正则无回溯
                &["额外", "暴击"],
                &[r"怪物.*(伤害|攻击).*(提高|增加)"],
            ),
            (
                DangerTagCode::MonsterSpeed,
                DangerSeverity::Medium,
                "怪物攻击/移动速度提高",
                &[],
                &[r"怪物.*(移动|攻击|施法)速度.*(提高|增加)"],
            ),
            (
                DangerTagCode::ExtraProjectiles,
                DangerSeverity::High,
                "怪物额外投射物",
                &[],
                &[r"额外.*投射物"],
            ),
            (
                DangerTagCode::AilmentChance,
                DangerSeverity::Medium,
                "怪物异常状态几率提高",
                &[],
                &[r"(点燃|冰冻|感电|中毒|流血).*(几率|概率).*(提高|增加)"],
            ),
        ];

        specs
            .iter()
            .map(|&(code, severity, label, exclude_substrings, raw_patterns)| {
                let patterns = raw_patterns
                    .iter()
                    .map(|pat| Regex::new(pat).expect("valid waystone danger regex"))
                    .collect();
                CompiledDangerRule {
                    code,
                    severity,
                    label,
                    exclude_substrings,
                    patterns,
                }
            })
            .collect()
    })
}

fn severity_score(severity: DangerSeverity) -> f64 {
    match severity {
        DangerSeverity::Critical => 3.0,
        DangerSeverity::High => 2.0,
        DangerSeverity::Medium => 1.0,
        DangerSeverity::Low => 0.5,
    }
}

/// 国服换界石（Waystone）高危词缀静态标签识别（仅文本识别与风险标注，不参与任何数值模拟）。
pub fn match_danger_tags<S: AsRef<str>>(mod_lines: &[S]) -> Vec<WaystoneDangerTag> {
    let mut tags = Vec::new();
    let mut seen = HashSet::new();
    let rules = compiled_rules();

    for raw_line in mod_lines {
        let line = raw_line.as_ref();
        let subject: String = line.chars().filter(|ch| !ch.is_whitespace()).collect();
        for rule in rules {
            if seen.contains(&rule.code) {
                continue;
            }
            if rule.patterns.iter().any(|pattern| {
                if let Some(m) = pattern.find(&subject) {
                    let after_prefix = &subject[m.start()..];
                    !rule
                        .exclude_substrings
                        .iter()
                        .any(|excl| after_prefix.contains(excl))
                } else {
                    false
                }
            }) {
                seen.insert(rule.code);
                tags.push(WaystoneDangerTag {
                    code: rule.code,
                    severity: rule.severity,
                    label: rule.label.to_owned(),
                    matched_text: Some(line.to_owned()),
                });
            }
        }
    }

    tags
}

pub fn compute_danger_score(tags: &[WaystoneDangerTag]) -> f64 {
    let raw: f64 = tags.iter().map(|tag| severity_score(tag.severity)).sum();
    (raw * 10.0).round() / 10.0
}
