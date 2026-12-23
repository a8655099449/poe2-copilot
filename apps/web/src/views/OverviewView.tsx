import type { BuildSummary, UpgradePlan } from "@poe2-copilot/contracts";
import type { BuildSimulation } from "../api/useBuildSimulation.js";
import { Paperdoll } from "../components/Paperdoll.js";
import { SkillsListPanel } from "../components/SkillsListPanel.js";
import { StatsPanel } from "../components/StatsPanel.js";
import {
  type BuildDraft,
  type PackTarget,
  removeGear,
  removeGem,
  setMainSkill,
} from "../lib/backpack.js";
import { useLanguage } from "../lib/i18n.js";
import type { BuildViewData } from "../types.js";

interface OverviewViewProps {
  build: BuildSummary;
  data: BuildViewData;
  onSelect(target: PackTarget): void;
  simulation: BuildSimulation;
  usingDraft: boolean;
  pobEngineReady: boolean;
  onRefreshSimulation(): void;
  onOpenDamageAnalysis(): void;
  onOpenSurvivalAnalysis(): void;
  draft: BuildDraft;
  onChange: (draft: BuildDraft) => void;
  activePlan?: UpgradePlan | null | undefined;
  onOpenPlanPanel?: (() => void) | undefined;
  onOpenBargainSearch?: ((slot: string) => void) | undefined;
}

export function OverviewView({
  build,
  data,
  onSelect,
  draft,
  onChange,
  simulation,
  usingDraft,
  pobEngineReady,
  onRefreshSimulation,
  onOpenDamageAnalysis,
  onOpenSurvivalAnalysis,
  activePlan,
  onOpenPlanPanel,
  onOpenBargainSearch,
}: OverviewViewProps) {
  const { t } = useLanguage();
  const weaponSet = draft.activeWeaponSet ?? data.activeWeaponSet;
  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <section
        id="equipment-section"
        aria-label={t("角色装备")}
        className="min-w-0 lg:scroll-mt-20"
      >
        <Paperdoll
          gear={draft.gear}
          weaponSet={weaponSet}
          onWeaponSetChange={(activeWeaponSet) => onChange({ ...draft, activeWeaponSet })}
          onSelect={(slot) => onSelect({ kind: "gear", slot })}
          onUnequip={(item) => onChange(removeGear(draft, item))}
          activePlan={activePlan}
          onOpenPlanPanel={onOpenPlanPanel}
          onOpenBargainSearch={onOpenBargainSearch}
        />
      </section>
      <div className="grid min-w-0 gap-3 lg:grid-rows-[minmax(0,1fr)_minmax(0,1fr)] lg:[contain:size]">
        <StatsPanel
          weaponSet={weaponSet}
          sourceType={build.sourceType}
          hints={data.hints}
          official={data.officialPanel}
          defense={simulation.stats ?? (usingDraft ? null : data.defense)}
          spirit={usingDraft ? null : data.spirit}
          characterStats={simulation.stats?.characterStats}
          usingDraft={usingDraft}
          simulation={simulation}
          pobEngineReady={pobEngineReady}
          onRefreshSimulation={onRefreshSimulation}
          onOpenDamageAnalysis={onOpenDamageAnalysis}
          onOpenSurvivalAnalysis={onOpenSurvivalAnalysis}
          activePlan={activePlan}
          onOpenPlanPanel={onOpenPlanPanel}
        />
        <SkillsListPanel
          skills={draft.skills}
          mainSkill={data.summary?.mainSkill ?? build.mainSkill}
          onSelect={onSelect}
          onRemove={(group, gem) => onChange(removeGem(draft, group, gem))}
          onSetMain={(group) => onChange(setMainSkill(draft, group))}
        />
      </div>
    </div>
  );
}
