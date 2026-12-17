import {
  type NinjaAnalyzeMetaInput,
  type NinjaAnalyzeMetaOutput,
  type NinjaImportHarInput,
  type NinjaImportHarOutput,
  okResult,
  type ToolResult,
} from "@poe2-copilot/contracts";
import { CoreError } from "../errors.js";
import {
  type Archive,
  type NinjaSearch,
  readNinjaFile,
  scanArchive,
} from "../parsers/poe-ninja/har.js";
import { failureResult } from "./result.js";

type Group = NinjaAnalyzeMetaOutput["groups"][string];
type Key = number | string;
const dictKeys = new Map(
  Object.entries({
    skills: "gem",
    allskills: "gem",
    spiritgems: "gem",
    rowSkills: "gem",
    dpsSkills: "gem",
    keypassives: "keypassive",
    rowPassives: "keypassive",
    items: "item",
    traits: "skilltrait",
  }),
);
function range(values: number[]): NinjaImportHarOutput["searches"][number]["level"] {
  const sorted = values.sort((a, b) => a - b);
  const left = sorted[Math.floor((sorted.length - 1) / 2)],
    right = sorted[Math.floor(sorted.length / 2)];
  if (left === undefined || right === undefined) return null;
  return { min: sorted[0] ?? left, max: sorted.at(-1) ?? right, median: (left + right) / 2 };
}
function summary(board: NinjaSearch): NinjaImportHarOutput["searches"][number] {
  const { searchId, matched, rows, columnCount, overview, className } = board;
  const dpsReported = rows.filter((x) => x.dps !== null).length;
  return {
    searchId,
    overview,
    className,
    columnCount,
    matched,
    rows: rows.length,
    dpsReported,
    dpsMissing: rows.length - dpsReported,
    level: range(rows.map((x) => x.level)),
    life: range(rows.map((x) => x.life)),
    energyShield: range(rows.map((x) => x.energyShield)),
  };
}
function hints(archive: Archive): string[] {
  return [
    "离线分析，未保存角色或切换当前构筑。编号仅适用于同一份未改动的 HAR。",
    ...(archive.skipped ? [`部分目标响应缺失或格式无效，已跳过 ${archive.skipped} 条。`] : []),
  ];
}
function overview(
  archive: Archive,
  { offset = 0, limit = 10 }: NinjaImportHarInput,
  elapsed: () => number,
): ToolResult<NinjaImportHarOutput> {
  const { characters, searches, skipped } = archive;
  const searchCount = searches.length,
    characterCount = characters.length;
  if (!searchCount && !characterCount)
    throw new CoreError("NINJA_HAR_INVALID", "未找到有效的 PoE2 榜单或角色详情");
  const data = {
    searchCount,
    characterCount,
    skipped,
    searches: searches.slice(offset, offset + limit).map(summary),
    characters: characters
      .slice(offset, offset + limit)
      .map(({ characterId, className, level, mainSkill, version, identity }) => ({
        characterId,
        className,
        level,
        mainSkill,
        links: searches.flatMap((s) => {
          const i = s.version === version ? s.rows.findIndex((r) => r.identity === identity) : -1;
          return i < 0 ? [] : [{ searchId: s.searchId, row: i + 1 }];
        }),
      })),
  };
  return okResult(
    data,
    {
      source: "static_parser",
      durationMs: elapsed(),
      truncated: offset > 0 || Math.max(searchCount, characterCount) > limit,
      totalCount: searchCount + characterCount,
    },
    hints(archive),
  );
}

function increment(map: Map<Key, number>, key: Key): void {
  map.set(key, (map.get(key) ?? 0) + 1);
}
const category = new Map(
  Object.entries({
    physical: "物理",
    lightning: "闪电",
    cold: "冰霜",
    fire: "火焰",
    chaos: "混沌",
    mixed: "混合",
  }),
);
function analyze(
  archive: Archive,
  input: NinjaAnalyzeMetaInput,
  elapsed: () => number,
): ToolResult<NinjaAnalyzeMetaOutput> {
  const board = archive.searches.find((s) => s.searchId === input.searchId);
  if (!board)
    throw new CoreError("INVALID_INPUT", "此 HAR 中没有该 searchId，请先调用 ninja_import_har");
  const { rows, dictionaries } = board;
  const search = summary(board);
  const { section = "summary", offset = 0, topN = section === "summary" ? 5 : 10 } = input;
  const groups: NinjaAnalyzeMetaOutput["groups"] = {};
  const local = {
    rowSkills: new Map<Key, number>(),
    rowPassives: new Map<Key, number>(),
    combinations: new Map<Key, number>(),
    dpsSkills: new Map<Key, number>(),
    damageTypes: new Map<Key, number>(),
  };
  const inferred = new Map<number, string | null>();
  const details = new Map(
    archive.characters
      .filter((c) => c.version === board.version && c.identity)
      .map((c) => [c.identity, c]),
  );
  const outputRows: NinjaAnalyzeMetaOutput["rows"] = [];
  for (const [index, { identity, ...row }] of rows.entries()) {
    const detail = details.get(identity);
    if (section === "rows" && index >= offset && index < offset + topN)
      outputRows.push({ ...row, row: index + 1, characterId: detail?.characterId ?? null });
    for (const id of row.skills) increment(local.rowSkills, id);
    for (const id of row.keypassives) increment(local.rowPassives, id);
    if (section === "summary" || section === "combinations") {
      const skills = [...row.skills].sort((a, b) => a - b);
      for (const [i, id] of skills.entries())
        for (const other of skills.slice(i + 1)) increment(local.combinations, `${id}+${other}`);
    }
    if (row.dpsSkill !== null) {
      increment(local.dpsSkills, row.dpsSkill);
      // 只有榜单技能、最高伤害技能和 PoB 主技能相互印证时才给出候选名。
      const top = detail?.record.skills
        .flatMap((s) => s.dps ?? [])
        .sort((a, b) => b.dps - a.dps)[0];
      if (
        top &&
        detail?.mainSkill === top.name &&
        row.skills.includes(row.dpsSkill) &&
        detail.level === row.level
      ) {
        const prior = inferred.get(row.dpsSkill);
        inferred.set(row.dpsSkill, prior === undefined || prior === top.name ? top.name : null);
      }
    }
    if (row.damageShare) {
      const primary = Object.entries(row.damageShare).find(([, v]) => v > 50);
      if (Object.values(row.damageShare).some(Boolean))
        increment(local.damageTypes, primary?.[0] ?? "mixed");
    }
  }
  let truncated = offset > 0,
    missing = false;
  const add = (key: string, scope: Group["scope"], counts: ReadonlyMap<Key, number>): void => {
    if (section !== "summary" && key !== section) return;
    if (
      section === "summary" &&
      ![
        "skills",
        "items",
        "keypassives",
        "weaponmode",
        "dpsSkills",
        "damageTypes",
        "combinations",
      ].includes(key)
    )
      return;
    const denominator =
      scope === "matches" ? search.matched : scope === "rows" ? rows.length : search.dpsReported;
    const kind = dictKeys.get(key) ?? (key === "combinations" ? "gem" : key);
    const table = archive.tables.get(dictionaries.get(kind) ?? "");
    const names = table?.kind === kind ? table.names : undefined;
    const total = counts.size;
    if (total > offset + topN) truncated = true;
    const entries = [...counts]
      .sort(
        (a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]), "en", { numeric: true }),
      )
      .slice(offset, offset + topN)
      .map(([id, count]): Group["entries"][number] => {
        const ids = String(id).split("+").map(Number);
        const known = ids.map((n) => names?.[n]);
        const label = key === "damageTypes" ? category.get(String(id)) : null;
        const dictionary = known.every(Boolean) ? known.join(" + ") : null;
        const guess = kind === "gem" && typeof id === "number" ? inferred.get(id) : null;
        if (!label && !dictionary && !guess) missing = true;
        return {
          id,
          count,
          percent: denominator ? Math.round((count * 10000) / denominator) / 100 : null,
          name: label ?? dictionary ?? guess ?? null,
          nameSource: label ? "category" : dictionary ? "dictionary" : guess ? "detail" : null,
        };
      });
    groups[key] = { scope, denominator, total, entries };
  };
  for (const [key, counts] of board.groups) add(key, "matches", counts);
  for (const [key, counts] of Object.entries(local))
    add(key, key === "dpsSkills" || key === "damageTypes" ? "reportedDps" : "rows", counts);
  if (section === "rows") truncated ||= offset + topN < rows.length;
  if (section !== "summary" && section !== "rows" && !groups[section])
    throw new CoreError("INVALID_INPUT", "所选榜单未提供该分组");
  const data = {
    search,
    groups,
    rows: outputRows,
    dictionaryVersions: Object.fromEntries(dictionaries),
  };
  const totalCount =
    section === "rows" ? rows.length : Object.values(groups).reduce((n, g) => n + g.total, 0);
  return okResult(data, { source: "static_parser", durationMs: elapsed(), totalCount, truncated }, [
    ...hints(archive),
    "matches 为筛选全量，rows 为返回行，reportedDps 仅含有 DPS 的行。多选占比可重叠。网站展示值未经 PoB2 复算。",
    ...(missing ? ["缺少同版词典的条目保留 ID，不推测名称。"] : []),
    ...(inferred.size ? ["detail 名称由匹配角色的最高伤害技能和 PoB 主技能推断，仅供核对。"] : []),
  ]);
}

export function createNinjaService(now: () => number, read = readNinjaFile) {
  async function run<T>(
    input: NinjaImportHarInput | NinjaAnalyzeMetaInput,
    fn: (archive: Archive, elapsed: () => number) => ToolResult<T>,
  ): Promise<ToolResult<T>> {
    const start = now(),
      elapsed = () => now() - start;
    try {
      return fn(
        scanArchive("harText" in input ? input.harText : await read(input.filePath)),
        elapsed,
      );
    } catch (e) {
      return failureResult(
        e instanceof CoreError ? e : new CoreError("NINJA_HAR_INVALID", "无法解析忍者网数据"),
        "static_parser",
        elapsed(),
      );
    }
  }
  return {
    ninjaImportHar: (input: NinjaImportHarInput) =>
      run(input, (data, time) => overview(data, input, time)),
    ninjaAnalyzeMeta: (input: NinjaAnalyzeMetaInput) =>
      run(input, (data, time) => analyze(data, input, time)),
  };
}
