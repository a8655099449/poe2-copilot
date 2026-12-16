import type { SimCalcStatsInput, SimCalcStatsOutput } from "@poe2-copilot/contracts";
import { useEffect, useState } from "react";
import { calcBuildStats, errorText } from "./client.js";

export interface BuildSimulation {
  pending: boolean;
  stats: SimCalcStatsOutput | null;
  error: string;
  warnings: string[];
}

const IDLE: BuildSimulation = { pending: false, stats: null, error: "", warnings: [] };
const PENDING: BuildSimulation = { ...IDLE, pending: true };

export function useBuildSimulation(
  input: SimCalcStatsInput | null,
  refresh: number,
  delay = 0,
): BuildSimulation {
  const [finished, setFinished] = useState<{
    input: SimCalcStatsInput;
    refresh: number;
    result: BuildSimulation;
  } | null>(null);

  useEffect(() => {
    if (input === null) return;
    let canceled = false;
    const timer = window.setTimeout(async () => {
      let response = await calcBuildStats(input);
      if (!canceled && !response.ok && response.error?.code === "ENGINE_RESTARTED") {
        response = await calcBuildStats(input);
      }
      if (canceled) return;
      const stats = response.ok ? (response.data ?? null) : null;
      setFinished({
        input,
        refresh,
        result: {
          pending: false,
          stats,
          error: stats ? "" : errorText(response) || "守护服务返回未知错误",
          warnings: stats
            ? [...new Set([...(stats.engineWarnings ?? []), ...(response.hints ?? [])])]
            : [],
        },
      });
    }, delay);
    return () => {
      canceled = true;
      window.clearTimeout(timer);
    };
  }, [input, refresh, delay]);

  if (input === null) return IDLE;
  return finished?.input === input && finished.refresh === refresh ? finished.result : PENDING;
}
