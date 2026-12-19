use poe2_contracts::{DangerSeverity, OfficialPanel, Vulnerability, RESIST_CAP};

#[derive(Debug, Clone)]
pub struct OfficialPanelAssessment {
    pub vulnerabilities: Vec<Vulnerability>,
    pub hints: Vec<String>,
}

fn severity_for_gap(gap: f64) -> DangerSeverity {
    if gap >= 20.0 {
        DangerSeverity::High
    } else if gap >= 10.0 {
        DangerSeverity::Medium
    } else {
        DangerSeverity::Low
    }
}

/// 基于 WeGame 官方面板做轻量静态体检：官方数据没有 Max Hit / EHP，只检查抗性缺口与基础生命池。
/// 结论必须标注 `local_store` 语义，严禁冒充 `pob_engine` 模拟结果。
pub fn assess_official_panel(panel: &OfficialPanel, target_tier: i32) -> OfficialPanelAssessment {
    let mut vulnerabilities = Vec::new();
    let mut missing_elements = Vec::new();
    let resist_cap = f64::from(RESIST_CAP);

    let elements: &[(&str, Option<f64>)] = &[
        ("火焰抗性", panel.fire_resist),
        ("冰霜抗性", panel.cold_resist),
        ("闪电抗性", panel.lightning_resist),
    ];

    for &(label, resist_opt) in elements {
        let Some(resist) = resist_opt else {
            continue;
        };
        if resist >= resist_cap {
            continue;
        }
        let gap = resist_cap - resist;
        missing_elements.push(format!("{label} {resist}%（缺口 {gap}%）"));
        vulnerabilities.push(Vulnerability {
            code: "resist_below_cap".to_owned(),
            severity: severity_for_gap(gap),
            label: format!("{label}未达 {RESIST_CAP}% 上限"),
            detail: format!(
                "官方面板 {label}={resist}%，距离上限还差 {gap} 个百分点；T{target_tier} 异界地图元素伤害会显著放大该缺口。"
            ),
            metric: Some(resist),
            threshold: Some(resist_cap),
        });
    }

    if let Some(chaos) = panel.chaos_resist.filter(|&c| c < 0.0) {
        vulnerabilities.push(Vulnerability {
            code: "chaos_resist_negative".to_owned(),
            severity: DangerSeverity::Medium,
            label: "混沌抗性为负".to_owned(),
            detail: format!(
                "官方面板混沌抗性={chaos}%，混沌伤害将持续放大，需避免额外混沌伤害词缀。"
            ),
            metric: Some(chaos),
            threshold: Some(0.0),
        });
    }

    let pool = panel.life.unwrap_or(0.0) + panel.energy_shield.unwrap_or(0.0);
    let pool_threshold = if target_tier >= 10 { 2500.0 } else { 1800.0 };
    if panel.life.is_some() && pool < pool_threshold {
        vulnerabilities.push(Vulnerability {
            code: "effective_life_low".to_owned(),
            severity: DangerSeverity::Medium,
            label: "生命池偏低".to_owned(),
            detail: format!(
                "官方面板生命+护盾={pool}，低于 T{target_tier} 参考线 {pool_threshold}；官方面板不含 Max Hit，实际一击线需 PoB2 引擎。"
            ),
            metric: Some(pool),
            threshold: Some(pool_threshold),
        });
    }

    let mut hints = vec![
        "本结论来自官方面板（meta.source=local_store），不含一击线 Max Hit 与精确 EHP；安装 Headless PoB2 并导入 XML 后可解锁精确模拟。".to_owned(),
    ];
    if !missing_elements.is_empty() {
        hints.push(format!(
            "抗性缺口：{}；地图请规避「降低最大抗性 / 元素穿透 / 额外元素伤害 / 降低回复」类词缀。",
            missing_elements.join("、")
        ));
    }
    if vulnerabilities.is_empty() {
        hints.push("三元素抗性均已达到 75% 上限，官方面板未见明显静态缺口。".to_owned());
    } else {
        hints.push(
            "以上为静态体检结论，涉及生存上限的判断必须等 PoB2 引擎精确计算后再下结论。"
                .to_owned(),
        );
    }

    OfficialPanelAssessment {
        vulnerabilities,
        hints,
    }
}
