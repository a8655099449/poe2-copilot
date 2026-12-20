use std::collections::HashSet;

/// WeGame `GetSkillsDps` 返回官方内部英文技能 id，而 `GetSkills` 返回国服中文技能名。
/// 维护「内部 id → 可能的国服名称」白名单；匹配不到的 id 保持 `skill_name = None`，绝不臆造。
pub fn alias_candidates(skill_id: &str) -> &'static [&'static str] {
    match skill_id {
        "comet" => &["彗星落", "彗星"],
        "elemental_weakness" => &["元素要害"],
        "temporal_chains" => &["时空锁链"],
        "vulnerability" => &["脆弱"],
        "soul_offering" => &["灵之奉献"],
        "killing_palm" => &["终结掌", "夺命掌"],
        "whirling_assault" => &["旋风击"],
        "hollow_form" => &["空明形态", "虚空形态"],
        "player_melee_quarterstaff" => &["普通攻击"],
        "triggered_curse_zone_hazard_explosion" => &[
            "德瑞的黑暗设计",
            "德瑞的黑暗谋略",
            "黑暗业报",
            "德瑞的毁灭",
        ],
        "teleport_ball" => &["闪电传送"],
        "ball_lightning" => &["天雷之珠"],
        "galvanic_field" => &["电流场"],
        "frost_wall" => &["冰墙"],
        "arc" => &["电弧"],
        "spark" => &["电球"],
        "whirling_blades" => &["回旋之刃"],
        "blade_of_night" => &["暗夜之刃"],
        "eclipse" => &["黑暗之蚀"],
        "wind_dancer" => &["风舞者"],
        "blasphemy" => &["诅咒光环"],
        "ravenous_swarm" => &["饕餮虫群"],
        "repulsion" => &["斥退"],
        "remnants_of_kalguur" => &["卡古兰残片"],
        "maligaros_perfection" => &["马雷格罗的完美"],
        "player_melee_dagger" => &["普通攻击"],
        _ => &[],
    }
}

pub fn resolve_skill_cn_name(skill_id: &str, known_names: &HashSet<String>) -> Option<String> {
    alias_candidates(skill_id)
        .iter()
        .find(|&&candidate| known_names.contains(candidate))
        .map(|&matched| matched.to_owned())
}
