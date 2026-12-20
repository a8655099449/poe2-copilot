#!/usr/bin/env node
// 仅用于测试的假 LuaJIT 桥接进程：实现相同的按行 JSON-RPC 协议。
// 行为由 FAKE_BEHAVIOR 环境变量控制（normal/delay/slow/crash/garbage/crash_once）。
import { appendFileSync, existsSync, writeFileSync } from "node:fs";

const behavior = process.env.FAKE_BEHAVIOR ?? "normal";
let crashedOnce = false;

function panel(offset = 0) {
  return {
    fullDps: 1_000_000 + offset,
    ehp: 6000 + offset,
    maxHit: { phys: 3000, fire: 4000, cold: 4000, lightning: 4000, chaos: 1500 },
    resists: {
      fire: 75,
      cold: 75,
      lightning: 75,
      chaos: 10,
      maxFire: 75,
      maxCold: 75,
      maxLightning: 75,
      maxChaos: 0,
    },
    spirit: { used: 60, max: 100 },
    recovery: { lifePerSecond: 150, esPerSecond: null },
    patchVersion: "1.0-pob2-compat.1",
  };
}

function respond(id, ok, payload) {
  const envelope = ok ? { id, ok: true, result: payload } : { id, ok: false, error: payload };
  process.stdout.write(`${JSON.stringify(envelope)}\n`);
}

function dispatch(id, method, params) {
  if (typeof params === "object" && params !== null && params.xml === "ERR:POB_PARSE_FAILED") {
    respond(id, false, { code: "POB_PARSE_FAILED", message: "假引擎无法解析该 XML" });
    return;
  }
  switch (method) {
    case "ping":
      respond(id, true, { version: "fake-pob-0.9.0", patchVersion: "1.0-pob2-compat.1" });
      return;
    case "warmup":
      respond(id, true, {
        ready: true,
        version: "fake-pob-0.9.0",
        patchVersion: "1.0-pob2-compat.1",
      });
      return;
    case "calc_stats": {
      const withMods = Array.isArray(params?.mapMods) && params.mapMods.length > 0;
      const overrideOffset =
        typeof params?.mainSkillOverride === "string" && params.mainSkillOverride.length > 0
          ? 500
          : 0;
      respond(id, true, panel((withMods ? 42 : 0) + overrideOffset));
      return;
    }
    case "diff_item":
      respond(id, true, {
        baseline: panel(),
        candidate: panel(100),
        requirementBroken: true,
        attributeShortfalls: [{ attribute: "strength", required: 100, actual: 80 }],
        patchVersion: "1.0-pob2-compat.1",
      });
      return;
    case "stat_weights":
      respond(id, true, {
        baseline: { fullDps: 1_000_000, ehp: 6000 },
        weights: [{ stat: "生命%", unit: "%", gainPct: 2.5, gainValue: 25_000 }],
      });
      return;
    default:
      respond(id, false, { code: "INVALID_INPUT", message: `未知方法 ${method}` });
  }
}

function handleLine(line) {
  const message = JSON.parse(line);
  if (process.env.FAKE_CALL_LOG) appendFileSync(process.env.FAKE_CALL_LOG, `${message.method}\n`);
  if (behavior === "slow") return;
  if (behavior === "garbage") {
    process.stdout.write("this-is-not-json\n");
    return;
  }
  if (behavior === "crash") process.exit(1);
  if (behavior === "crash_once" && !crashedOnce) {
    const marker = process.env.FAKE_CRASH_MARKER;
    if (marker !== undefined && !existsSync(marker)) {
      crashedOnce = true;
      writeFileSync(marker, "crashed");
      process.exit(1);
    }
  }
  if (behavior === "delay") {
    const delayMs = Number.parseInt(process.env.FAKE_DELAY_MS ?? "300", 10);
    const { id, method, params } = message;
    setTimeout(() => dispatch(id, method, params), delayMs);
    return;
  }
  dispatch(message.id, message.method, message.params);
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let index = buffer.indexOf("\n");
  while (index >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (line.length > 0) handleLine(line);
    index = buffer.indexOf("\n");
  }
});
process.stdin.on("end", () => process.exit(0));
