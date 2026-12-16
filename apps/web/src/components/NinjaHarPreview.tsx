import type { NinjaAnalyzeMetaOutput, NinjaImportHarOutput } from "@poe2-copilot/contracts";
import { useEffect, useState } from "react";
import { api, errorText } from "../api/client.js";
import { translateClass, translateGem } from "../lib/poe2-cn-dict.js";

const groups = [
  ["damageTypes", "主要伤害类型"],
  ["dpsSkills", "伤害技能"],
  ["combinations", "技能组合"],
  ["skills", "技能"],
  ["keypassives", "核心天赋"],
  ["items", "物品"],
  ["weaponmode", "武器类型"],
] as const;
interface Props {
  payload: string;
  characterId: string;
  onSelect: (value: string) => void;
}
export function NinjaHarPreview({ payload, characterId, onSelect }: Props) {
  const [archive, setArchive] = useState<NinjaImportHarOutput>();
  const [stats, setStats] = useState<NinjaAnalyzeMetaOutput>();
  const [searchId, setSearchId] = useState("");
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState("");
  const [statsError, setStatsError] = useState("");
  useEffect(() => {
    let active = true;
    setError("");
    setArchive(undefined);
    setSearchId("");
    onSelect("");
    void api
      .post<NinjaImportHarOutput>("/api/v1/ninja/import-har", {
        harText: payload,
        offset,
        limit: 20,
      })
      .then((result) => {
        if (!active) return;
        if (!result.data) {
          setError(errorText(result));
          return;
        }
        setArchive(result.data);
        setSearchId(result.data.searches[0]?.searchId ?? "");
        if (result.data.characterCount === 1 && result.data.searchCount <= 1)
          onSelect(result.data.characters[0]?.characterId ?? "");
      });
    return () => {
      active = false;
    };
  }, [payload, offset, onSelect]);
  useEffect(() => {
    let active = true;
    setStats(undefined);
    setStatsError("");
    if (searchId)
      void api
        .post<NinjaAnalyzeMetaOutput>("/api/v1/ninja/analyze-meta", {
          harText: payload,
          searchId,
          topN: 3,
        })
        .then((result) => {
          if (!active) return;
          if (result.data) setStats(result.data);
          else setStatsError(errorText(result));
        });
    return () => {
      active = false;
    };
  }, [payload, searchId]);
  if (!archive)
    return (
      <p role="status" className="text-sm text-gold">
        {error || "正在本机解析榜单和角色…"}
      </p>
    );
  const { searchCount, characterCount, characters, searches, skipped } = archive;
  const search = stats?.search.searchId === searchId ? stats.search : null;
  return (
    <div className="poe-card-frame poe-card-frame-compact space-y-2 p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <strong className="text-gold">
          只读预览 · {searchCount} 张榜单 · {characterCount} 个角色
          {skipped > 0 ? ` · 已跳过 ${skipped} 条无效响应` : ""}
        </strong>
        {Math.max(searchCount, characterCount) > 20 && (
          <div>
            <button
              type="button"
              className="poe-btn"
              disabled={!offset}
              onClick={() => setOffset(offset - 20)}
            >
              上一页
            </button>
            <button
              type="button"
              className="poe-btn"
              disabled={offset + 20 >= Math.max(searchCount, characterCount)}
              onClick={() => setOffset(offset + 20)}
            >
              下一页
            </button>
          </div>
        )}
      </div>
      {searches.length > 0 && (
        <>
          <select
            aria-label="选择榜单"
            className="poe-input"
            value={searchId}
            onChange={(e) => {
              onSelect("");
              setSearchId(e.target.value);
            }}
          >
            {searches.map((s) => (
              <option key={s.searchId} value={s.searchId}>
                {s.searchId} · {translateClass(s.className) || "全部职业"} · {s.overview}
              </option>
            ))}
          </select>
          {search && stats ? (
            <NinjaStatistics stats={stats} />
          ) : (
            <p>{statsError || "正在计算流派统计…"}</p>
          )}
        </>
      )}
      {characters.length > 0 ? (
        <label className="block">
          选择要创建的角色
          <select
            aria-label="选择要创建的角色"
            className="poe-input mt-1"
            value={characterId}
            onChange={(e) => onSelect(e.target.value)}
          >
            <option value="">仅查看统计</option>
            {characters.map((c) => (
              <option key={c.characterId} value={c.characterId}>
                {c.characterId} · {c.level} 级 {translateClass(c.className)} ·{" "}
                {c.mainSkill ? translateGem(c.mainSkill) : "未知技能"}{" "}
                {c.links.map((l) => `${l.searchId} 第 ${l.row} 行`).join("、")}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p>本页没有可创建的角色详情。</p>
      )}
    </div>
  );
}

export function NinjaStatistics({ stats }: { stats: NinjaAnalyzeMetaOutput }) {
  const { search } = stats;
  return (
    <div className="space-y-1.5 tabular-nums">
      <p>
        共匹配 {search.matched.toLocaleString("zh-CN")} 个角色 · 返回 {search.rows} 行 · 有 DPS{" "}
        {search.dpsReported} 行 · 缺失 {search.dpsMissing} 行
      </p>
      <p className="flex flex-wrap gap-x-3">
        <span>本页中位数</span>
        <span>等级 {search.level?.median ?? "—"}</span>
        <span>生命 {search.life?.median ?? "—"}</span>
        <span>能量护盾 {search.energyShield?.median ?? "—"}</span>
      </p>
      {groups.map(([key, label]) => {
        const group = stats.groups[key];
        if (!group?.entries.length) return null;
        return (
          <div
            key={key}
            className="grid grid-cols-[9rem_minmax(0,1fr)] gap-2 break-words border-t border-gold-dim/15 pt-1"
          >
            <span className="text-gold">
              {label} · {group.denominator}
            </span>
            <span>
              {group.entries
                .map(
                  (e) =>
                    (e.name
                      ? (key === "dpsSkills" || key === "skills" ? translateGem(e.name) : e.name) +
                        (e.nameSource === "detail" ? "*" : "")
                      : `#${e.id}`) +
                    " " +
                    (e.percent ?? "—") +
                    "%",
                )
                .join("　")}
            </span>
          </div>
        );
      })}
      <p className="text-slate-400">
        各项显示前三位，标题旁为样本数。伤害占比超过一半计为主要类型。# 为未解析的词典编号，*
        为角色详情推断。多选项有重叠。
      </p>
    </div>
  );
}
