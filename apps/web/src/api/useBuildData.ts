import type { BuildInspectOutput } from "@poe2-copilot/contracts";
import { useCallback, useEffect, useState } from "react";
import type { BuildViewData } from "../types.js";
import { api, errorText, inspectPath } from "./client.js";

const EMPTY: BuildViewData = {
  summary: null,
  activeWeaponSet: 1,
  cnLeague: null,
  progressPhrase: null,
  officialPanel: null,
  defense: null,
  vulnerabilities: [],
  gear: [],
  backpack: [],
  skills: [],
  tree: null,
  spirit: null,
  hints: [],
  loading: false,
  error: null,
};

export interface BuildDataState {
  data: BuildViewData;
  reload: () => void;
}

export function useBuildData(buildId: string | null): BuildDataState {
  const [data, setData] = useState<BuildViewData>(EMPTY);
  const [token, setToken] = useState(0);
  const reload = useCallback(() => setToken((value) => value + 1), []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: token 仅用于手动强制刷新
  useEffect(() => {
    if (buildId === null) {
      setData(EMPTY);
      return;
    }
    let alive = true;
    setData((previous) => ({
      ...EMPTY,
      loading: true,
      ...(previous.summary !== null && previous.summary.buildId === buildId
        ? {
            summary: previous.summary,
            activeWeaponSet: previous.activeWeaponSet,
            cnLeague: previous.cnLeague,
            progressPhrase: previous.progressPhrase,
            officialPanel: previous.officialPanel,
          }
        : {}),
    }));

    const load = async (): Promise<void> => {
      const [summaryR, defenseR, gearR, skillsR, treeR, spiritR, backpackR] = await Promise.all([
        api.get<BuildInspectOutput>(inspectPath(buildId, "summary")),
        api.get<BuildInspectOutput>(inspectPath(buildId, "defense")),
        api.get<BuildInspectOutput>(inspectPath(buildId, "gear", "*")),
        api.get<BuildInspectOutput>(inspectPath(buildId, "skills", "*")),
        api.get<BuildInspectOutput>(inspectPath(buildId, "tree")),
        api.get<BuildInspectOutput>(inspectPath(buildId, "spirit")),
        api.get<BuildInspectOutput>(inspectPath(buildId, "backpack")),
      ]);
      if (!alive) return;
      const hints = [
        ...(summaryR.hints ?? []),
        ...(defenseR.hints ?? []),
        ...(skillsR.hints ?? []),
        ...(treeR.hints ?? []),
        ...(spiritR.hints ?? []),
      ];
      if (!defenseR.ok && defenseR.error !== undefined) hints.push(defenseR.error.message);
      setData({
        summary: summaryR.data?.summary ?? null,
        activeWeaponSet: summaryR.data?.activeWeaponSet ?? 1,
        cnLeague: summaryR.data?.cnLeague ?? null,
        progressPhrase: summaryR.data?.progressPhrase ?? null,
        officialPanel: summaryR.data?.officialPanel ?? null,
        defense: defenseR.ok ? (defenseR.data?.defense ?? null) : null,
        vulnerabilities: defenseR.data?.vulnerabilities ?? [],
        gear: gearR.data?.gear ?? [],
        backpack: backpackR.data?.backpack ?? [],
        skills: skillsR.data?.skills ?? [],
        tree: treeR.data?.tree ?? null,
        spirit: spiritR.data?.spirit ?? null,
        hints: [...new Set(hints)],
        loading: false,
        error: summaryR.ok ? null : errorText(summaryR),
      });
    };
    void load();
    return () => {
      alive = false;
    };
  }, [buildId, token]);

  return {
    data:
      data.summary !== null && data.summary.buildId !== buildId
        ? { ...EMPTY, loading: true }
        : data,
    reload,
  };
}
