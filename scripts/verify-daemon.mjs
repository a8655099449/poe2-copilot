import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { startDaemon } from "../apps/daemon/dist/server.js";

const daemon = await startDaemon({ port: 0, webDistDir: null, coreOptions: { tradeClient: null } });
const report = [];
async function post(path, body) {
  console.error("Checking", body.buildId, path, body.metric ?? "");
  const response = await fetch(daemon.url + "/api/v1/" + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  assert.equal(
    result.ok,
    true,
    `${path}: ${result.error?.code ?? ""} ${result.error?.message ?? ""}`,
  );
  return result.data;
}
try {
  const itemText = await readFile(
    new URL("../fixtures/clipboard/08_breach_ring.txt", import.meta.url),
    "utf8",
  );
  for (const buildId of ["build_020", "build_018"]) {
    const calc = await post("sim/calc-stats", { buildId });
    assert.ok(calc.fullDps > 0 && calc.ehp > 0);
    assert.equal(Object.values(calc.maxHit).filter(Number.isFinite).length, 5);
    const weights = {};
    for (const metric of ["dps", "ehp", "balanced"]) {
      const data = await post("sim/stat-weights", { buildId, metric, topN: 50 });
      assert.ok(
        data.weights.some((w) => w.gainPct > 0),
        `${buildId} ${metric}: all weights zero`,
      );
      assert.ok(data.weights.every((w, i) => i === 0 || data.weights[i - 1].gainPct >= w.gainPct));
      for (const stat of ["攻击速度", "施法速度", "暴击几率", "元素伤害", "火焰抗性"])
        assert.ok(data.weights.some((w) => w.stat === stat));
      weights[metric] = {
        count: data.totalCount,
        nonzero: data.weights.filter((w) => w.gainPct !== 0).length,
        top: data.weights.slice(0, 3),
      };
    }
    const diff = await post("sim/diff-item", { buildId, slot: "Ring 1", itemText });
    assert.ok(Number.isFinite(diff.dpsDeltaPct) && Number.isFinite(diff.ehpDeltaPct));
    const query = await post("trade/build-weighted-query", {
      buildId,
      slot: "Ring 1",
      realm: "cn",
      league: "奥杜尔秘符",
      maxPriceDiv: 5,
    });
    assert.equal(query.degraded, true);
    assert.equal(query.query.status.option, "securable");
    assert.deepEqual(JSON.parse(new URL(query.webUrl).searchParams.get("q")).query, query.query);
    assert.ok(query.weights.length > 0);
    const again = await post("sim/calc-stats", { buildId });
    assert.equal(again.fullDps, calc.fullDps, "stat-weights/diff-item polluted baseline");
    assert.equal(again.ehp, calc.ehp);
    report.push({
      buildId,
      dps: calc.fullDps,
      ehp: calc.ehp,
      resists: calc.resists,
      maxHit: calc.maxHit,
      warningCount: calc.engineWarnings?.length ?? 0,
      weights,
      diff: { dps: diff.dpsDeltaPct, ehp: diff.ehpDeltaPct },
      trade: {
        degraded: query.degraded,
        q: true,
        count: query.weights.length,
        status: query.query.status.option,
      },
    });
  }
  console.log(JSON.stringify(report, null, 2));
} finally {
  await daemon.close();
}
