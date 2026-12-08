import type { BuildSummary, SkillGem, SkillGroup } from "@poe2-copilot/contracts";
import { useMemo } from "react";
import { formatDps } from "../format.js";
import type { OfficialPanel } from "../types.js";

interface SkillsViewProps {
  build: BuildSummary;
  skills: SkillGroup[];
  official: OfficialPanel | null;
}

function gemTooltip(gem: SkillGem): string {
  const lines = [gem.name];
  if (gem.descriptions !== undefined && gem.descriptions.length > 0) {
    lines.push(...gem.descriptions.slice(0, 6));
  }
  return lines.join("\n");
}

function gemLevel(gem: SkillGem): string {
  if (gem.levelText !== null && gem.levelText !== undefined) return gem.levelText;
  return gem.level !== null ? String(gem.level) : "?";
}

function GemSocket({ gem, main }: { gem: SkillGem; main?: boolean }) {
  const icon = gem.gemSkillIcon ?? gem.icon ?? null;
  return (
    <span
      title={gemTooltip(gem)}
      className={`relative flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border bg-black/60 ${
        main ? "border-gold/70 shadow-[0_0_10px_rgba(200,168,107,0.45)]" : "border-slate-500/50"
      } ${gem.enabled ? "" : "opacity-40"}`}
    >
      {icon !== null ? (
        <img src={icon} alt={gem.name} className="h-full w-full object-contain" loading="lazy" />
      ) : (
        <span className={`text-sm ${main ? "text-gold" : "text-slate-500"}`}>◆</span>
      )}
    </span>
  );
}

function SkillRow({ group }: { group: SkillGroup }) {
  const main = group.gems.find((gem) => !gem.support) ?? group.gems[0];
  if (main === undefined) return null;
  const supports = group.gems.filter((gem) => gem !== main).slice(0, 5);
  const heroIcon = main.gemSkillIcon ?? main.icon ?? null;
  return (
    <div
      className={`wegame-skill-row flex items-center gap-3 rounded border border-gold-dim/35 px-3 py-2.5 shadow-[inset_0_1px_0_rgba(200,168,107,0.14)] ${
        group.enabled ? "" : "opacity-55"
      }`}
    >
      <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-gold/50 bg-black/60">
        {heroIcon !== null ? (
          <img
            src={heroIcon}
            alt={main.name}
            className="h-full w-full object-contain"
            loading="lazy"
          />
        ) : (
          <span className="text-lg text-gold-dim">◆</span>
        )}
      </div>
      <div className="min-w-[130px]">
        <div className="text-[13px] font-medium text-[#e8d9b5]">{main.name}</div>
        <div className="text-[10px] text-slate-500">
          等级 {gemLevel(main)}
          {main.quality !== null && main.quality > 0 ? ` · 品质 ${main.quality}%` : ""}
        </div>
      </div>
      <div className="flex items-center gap-1.5">
        <GemSocket gem={main} main />
        <span className="text-gold-dim">—</span>
        {supports.map((gem, index) => (
          <GemSocket
            // biome-ignore lint/suspicious/noArrayIndexKey: 同名辅助宝石可重复出现
            key={`${gem.name}-${index}`}
            gem={gem}
          />
        ))}
        {supports.length === 0 && <span className="text-[10px] text-slate-600">无辅助宝石</span>}
      </div>
    </div>
  );
}

export function SkillsView({ build, skills, official }: SkillsViewProps) {
  const gemIconByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const group of skills) {
      for (const gem of group.gems) {
        const icon = gem.icon ?? gem.gemSkillIcon;
        if (icon !== null && icon !== undefined && !map.has(gem.name)) map.set(gem.name, icon);
      }
    }
    return map;
  }, [skills]);

  const dpsEntries = useMemo(
    () =>
      [...(official?.skillsDps ?? [])]
        .filter((entry) => entry.dps > 0)
        .sort((a, b) => b.dps - a.dps),
    [official],
  );

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
      <div className="poe-card">
        <div className="poe-card-title justify-between">
          <span>
            技能连法 · {build.characterName ?? build.alias ?? "未命名角色"}
            <span className="ml-2 font-normal text-slate-500">
              主技能 <span className="text-gold">{build.mainSkill ?? "未识别"}</span>
            </span>
          </span>
          <span className="poe-chip">{skills.length} 组</span>
        </div>
        <div className="space-y-2 p-3">
          {skills.length === 0 && (
            <div className="px-1 py-6 text-center text-[11px] text-slate-500">
              未解析到技能组：请导入含技能数据的 WeGame 快照。
            </div>
          )}
          {skills.map((group, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 快照不保证技能组 label 唯一
            <SkillRow key={`${group.label ?? "group"}-${index}`} group={group} />
          ))}
        </div>
        <p className="px-4 pb-3 text-[10px] leading-relaxed text-slate-500">
          主技能槽 + 辅助宝石槽按 WeGame 快照顺序还原；悬停宝石查看名称与面板描述。
        </p>
      </div>

      <div className="wegame-msg-bg self-start px-6 pb-6 pt-5">
        <div className="mb-2 flex items-center justify-between border-b border-gold-dim/30 pb-2 text-xs font-semibold tracking-wider text-gold">
          <span>技能 DPS 估计</span>
          <span className="poe-chip">{official !== null ? "WeGame 官方面板" : "无面板数据"}</span>
        </div>
        <div className="space-y-1.5 pt-1">
          {dpsEntries.length === 0 && (
            <div className="py-6 text-center text-[11px] leading-relaxed text-slate-500">
              {official === null
                ? "该构筑没有官方 DPS 面板：接入 Headless PoB2 后由 sim_* 精确计算，绝不臆造数值。"
                : "官方面板未记录有效 DPS。"}
            </div>
          )}
          {dpsEntries.map((entry, index) => {
            const icon = entry.skillName === null ? undefined : gemIconByName.get(entry.skillName);
            return (
              <div
                key={entry.skillId}
                className="flex items-center gap-2 rounded border border-gold-dim/25 bg-abyss/50 px-2 py-1.5"
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded border border-gold-dim/40 bg-black/50">
                  {icon !== undefined ? (
                    <img
                      src={icon}
                      alt=""
                      className="h-full w-full object-contain"
                      loading="lazy"
                    />
                  ) : (
                    <span className="text-[10px] text-slate-600">◆</span>
                  )}
                </span>
                <span className="min-w-0 flex-1 truncate text-[11px] text-slate-300">
                  {entry.skillName ?? (index === 0 ? "主输出技能（未关联名称）" : "未关联技能")}
                </span>
                <span
                  className={`font-mono text-[11px] ${
                    entry.skillName === null ? "text-slate-500" : "text-gold"
                  }`}
                >
                  {formatDps(entry.dps)}
                </span>
              </div>
            );
          })}
        </div>
        <p className="px-4 pb-3 text-[10px] leading-relaxed text-slate-500">
          DPS 数值直接读取自 WeGame 官方快照（local_store），非本地模拟；改点 / 换装后需重新导入。
        </p>
      </div>
    </div>
  );
}
