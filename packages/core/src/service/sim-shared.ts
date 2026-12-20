import type { BuildDetail, DefensePanel, ToolMetaInput } from "@poe2-copilot/contracts";
import {
  type PobEngineAdapter,
  PobEngineError,
  type PobEngineStatus,
} from "@poe2-copilot/pob-bridge";
import { CoreError } from "../errors.js";
import { refreshPobGearDisplay } from "../parsers/pob2/parse-pob2.js";
import { parseWeGameSnapshot } from "../parsers/wegame/parse-wegame.js";
import type { BuildStore } from "../store/build-store.js";
import { wegameToPobXml } from "./wegame-pob-xml.js";

export interface LoadedBuildXml {
  xml: string;
  detail: BuildDetail;
  /** 转换过程中的非阻断提示（词缀未映射、符文未识别等），回传给 Agent。 */
  hints: string[];
  engineWarnings: string[];
}

interface ActiveTreeSpecMatch {
  offset: number;
  tagText: string;
}

function findActiveTreeSpec(xml: string): ActiveTreeSpecMatch {
  const tree = /<Tree\b([^>]*)>([\s\S]*?)<\/Tree>/.exec(xml);
  if (tree === null) throw new CoreError("POB_PARSE_FAILED", "构筑缺少 Tree 天赋数据");
  const active = Number(/\bactiveSpec\s*=\s*["'](\d+)["']/.exec(tree[1] ?? "")?.[1] ?? 1);
  const specs = [...(tree[2] ?? "").matchAll(/<Spec\b(?:[^>"']|"[^"]*"|'[^']*')*>/g)];
  const spec = specs[Math.min(active, specs.length) - 1];
  if (!spec || spec.index === undefined) {
    throw new CoreError("POB_PARSE_FAILED", "构筑缺少活动 Spec 天赋方案");
  }
  return {
    offset: tree.index + tree[0].indexOf(">") + 1 + spec.index,
    tagText: spec[0],
  };
}

/** 读取当前活动天赋方案已分配的节点 ID 列表（保留顺序并去重）。 */
export function extractTreeNodes(xml: string): number[] {
  const { tagText } = findActiveTreeSpec(xml);
  const attr = /\bnodes\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(tagText);
  const raw = attr?.[1] ?? attr?.[2] ?? "";
  const seen = new Set<number>();
  for (const part of raw.split(",")) {
    const num = Number(part.trim());
    if (Number.isSafeInteger(num) && num > 0) {
      seen.add(num);
    }
  }
  return [...seen];
}

/** 仅替换活动天赋方案的节点属性，保留装备原文及其他天赋方案。 */
export function overrideTreeNodes(xml: string, nodes: readonly number[]): string {
  const { offset, tagText } = findActiveTreeSpec(xml);
  const value = `nodes="${[...new Set(nodes)].join(",")}"`;
  const tag = /\bnodes\s*=\s*(?:"[^"]*"|'[^']*')/;
  const replacement = tag.test(tagText)
    ? tagText.replace(tag, value)
    : tagText.replace(/\s*\/?>$/, (end) => ` ${value}${end}`);
  return xml.slice(0, offset) + replacement + xml.slice(offset + tagText.length);
}

export async function loadBuildXml(
  store: BuildStore,
  buildId: string,
  options?: { readonly mainSkillOverride?: string | undefined },
): Promise<LoadedBuildXml> {
  const files = await store.readBuildFiles(buildId);
  if (files === null) {
    throw new CoreError("BUILD_NOT_FOUND", `buildId ${buildId} 不存在`);
  }
  const { detail, raw } = files;
  if (detail.sourceType.startsWith("wegame_") && !detail.userSaved) {
    const current = raw === null ? detail : { ...detail, ...parseWeGameSnapshot(raw) };
    const { xml, warnings, activeWeaponSet } = wegameToPobXml(current, options);
    const preview = warnings.slice(0, 5);
    const rest = warnings.length - preview.length;
    return {
      xml,
      detail: { ...current, activeWeaponSet },
      engineWarnings: warnings,
      hints:
        warnings.length === 0
          ? ["角色快照已在本地完整转换为 PoB2 XML，数值由内置 PoB2 引擎计算。"]
          : [
              `角色快照已本地转换为 PoB2 XML，${warnings.length} 条词缀/物品未能完全还原。`,
              ...preview,
              ...(rest > 0 ? [`其余 ${rest} 条转换提示已省略。`] : []),
            ],
    };
  }
  if (raw === null) {
    throw new CoreError("STORE_IO_ERROR", `buildId ${buildId} 的原始 PoB2 XML 缺失`);
  }
  return {
    xml: raw,
    detail: { ...detail, gear: refreshPobGearDisplay(detail.gear) },
    hints: (detail.xmlWarnings ?? []).slice(0, 5),
    engineWarnings: detail.xmlWarnings ?? [],
  };
}

/** 引擎缺失返回 ENGINE_UNAVAILABLE；桥接层错误统一收口为 CoreError。 */
export async function callEngine<T>(
  engine: PobEngineAdapter | null,
  fn: (engine: PobEngineAdapter) => Promise<T>,
): Promise<T> {
  if (engine === null) {
    throw new CoreError(
      "ENGINE_UNAVAILABLE",
      "Headless PoB2 引擎未就绪：可在客户端「设置 → 离线资源包管理」一键下载 PoB2 引擎包（pack-pob2），或运行 poe2 system doctor --json 查看诊断",
    );
  }
  try {
    return await fn(engine);
  } catch (error) {
    if (error instanceof PobEngineError) throw new CoreError(error.code, error.message);
    throw error;
  }
}

export function toDefensePanel(panel: {
  ehp: number | null;
  maxHit: DefensePanel["maxHit"];
  resists: DefensePanel["resists"];
  spirit: DefensePanel["spirit"];
  recovery: DefensePanel["recovery"];
}): DefensePanel {
  return {
    ehp: panel.ehp,
    maxHit: panel.maxHit,
    resists: panel.resists,
    spirit: panel.spirit,
    recovery: panel.recovery,
  };
}

export function pctDelta(before: number | null, after: number | null): number | null {
  if (before === null || after === null || before === 0) return null;
  return Math.round(((after - before) / before) * 10_000) / 100;
}

export function diffOrNull(before: number | null, after: number | null): number | null {
  if (before === null || after === null) return null;
  return Math.round((after - before) * 100) / 100;
}

export function engineMeta(status: PobEngineStatus | null, durationMs: number): ToolMetaInput {
  return {
    source: "pob_engine",
    durationMs,
    ...(status !== null && status.version !== null ? { engineVersion: status.version } : {}),
  };
}
