import { NinjaGroups, NinjaRowStats } from "@poe2-copilot/contracts";
import { CoreError } from "../../errors.js";

// 只读取本地 HAR 已有的 protobuf 消息。长度、字段和行数均有边界，未知字段按 wire type 跳过。
type Field = number | Buffer;
class Reader {
  private pos = 0;
  constructor(private readonly data: Buffer) {}
  get done(): boolean {
    return this.pos === this.data.length;
  }
  uint(): number {
    let value = 0;
    for (let i = 0; i < 8; i++) {
      const byte = this.data[this.pos++];
      if (byte === undefined) return invalid();
      value += (byte & 127) * 2 ** (7 * i);
      if (byte < 128 && Number.isSafeInteger(value)) return value;
    }
    return invalid();
  }
  take(length: number): Buffer {
    if (length > this.data.length - this.pos) return invalid();
    this.pos += length;
    return this.data.subarray(this.pos - length, this.pos);
  }
}

function invalid(): never {
  throw new CoreError("NINJA_HAR_INVALID", "榜单响应不完整或格式不受支持");
}
class Message {
  private fields = new Map<number, Field[]>();
  constructor(bytes: Buffer) {
    const r = new Reader(bytes);
    for (let n = 0; !r.done; n++) {
      const tag = r.uint(),
        key = Math.floor(tag / 8),
        wire = tag % 8;
      if (!key || n >= 50000) invalid();
      if (wire === 1 || wire === 5) {
        r.take(wire === 1 ? 8 : 4);
        continue;
      }
      const value = wire === 0 ? r.uint() : wire === 2 ? r.take(r.uint()) : invalid();
      const values = this.fields.get(key) ?? [];
      values.push(value);
      this.fields.set(key, values);
    }
  }
  blobs(key: number): Buffer[] {
    return (this.fields.get(key) ?? []).map((v) => (typeof v === "number" ? invalid() : v));
  }
  messages(key: number): Message[] {
    return this.blobs(key).map((b) => new Message(b));
  }
  text(key: number): string {
    return this.blobs(key)[0]?.toString("utf8") ?? "";
  }
  uint(key: number): number {
    const value = this.fields.get(key)?.[0] ?? 0;
    return typeof value === "number" ? value : invalid();
  }
  numbers(key: number, limit = 5000): number[] {
    const out: number[] = [];
    for (const v of this.fields.get(key) ?? []) {
      if (typeof v === "number") out.push(v);
      else {
        const r = new Reader(v);
        while (!r.done) {
          if (out.length >= limit) invalid();
          out.push(r.uint());
        }
      }
      if (out.length > limit) invalid();
    }
    return out;
  }
}

export interface NinjaRow {
  stats: Partial<Record<(typeof NinjaRowStats)[number], string>>;
  dpsMode: number | null;
  identity: string;
  classId: number;
  level: number;
  life: number;
  energyShield: number;
  skills: number[];
  keypassives: number[];
  dpsSkill: number | null;
  dps: string | null;
  ehp: string | null;
  damageShare: {
    physical: number;
    lightning: number;
    cold: number;
    fire: number;
    chaos: number;
  } | null;
}
export type Frequency = Map<number, number>;
export function parseDictionary(bytes: Buffer): { kind: string; names: string[] } {
  const outer = new Message(bytes);
  const table = outer.blobs(2).length ? outer : (outer.messages(1)[0] ?? invalid());
  const kind = table.text(1);
  const names = table.blobs(2).map((value) => value.toString("utf8"));
  if (
    !/^[a-z]{1,24}$/.test(kind) ||
    !names.length ||
    names.some((n) => n.length > 140 || /[\p{Cc}\uFFFD]/u.test(n))
  )
    invalid();
  return { kind, names };
}
export interface Board {
  matched: number;
  columnCount: number;
  rows: NinjaRow[];
  dictionaries: Map<string, string>;
  groups: Map<string, Frequency>;
}
export function identity(account: string, name: string): string {
  return JSON.stringify([account, name]);
}

export function parseBoard(bytes: Buffer): Board {
  const data = new Message(bytes).messages(1)[0] ?? invalid();
  const matched = data.uint(1);
  const groups = new Map<string, Frequency>();
  for (const group of data.messages(2)) {
    const key = group.text(1);
    if (!NinjaGroups.some((k) => k === key)) continue;
    const items: Frequency = new Map();
    for (const hit of group.messages(3)) {
      const count = hit.uint(2);
      if (count > matched) invalid();
      if (count) items.set(hit.uint(1), count);
    }
    groups.set(key, items);
  }
  const dictionaries = new Map<string, string>();
  for (const pair of data.messages(6)) {
    const key = pair.text(1),
      hash = pair.text(2);
    if (/^[a-z]{1,24}$/.test(key) && /^[a-f0-9]{40}$/.test(hash)) dictionaries.set(key, hash);
  }
  const cols = new Map(data.messages(12).map((c) => [c.text(1), c]));
  if (!cols.size && groups.size) return { matched, groups, dictionaries, rows: [], columnCount: 0 };
  const size = cols.get("name")?.uint(13) ?? invalid();
  if (size > 5000 || size > matched || (!size && matched)) invalid();
  function check<T>(key: string, values: T[]): T[] {
    if (cols.get(key)?.uint(13) !== size || values.length !== size) invalid();
    return values;
  }
  const numeric = (key: string) => check(key, cols.get(key)?.numbers(6) ?? []);
  const strings = (key: string) =>
    check(
      key,
      cols
        .get(key)
        ?.blobs(7)
        .map((v) => v.toString().trim()) ?? [],
    );
  const lists = (key: string) =>
    check(
      key,
      cols
        .get(key)
        ?.messages(9)
        .map((v) => [...new Set(v.numbers(1, 100))]) ?? [],
    );
  const accounts = strings("account"),
    names = strings("name"),
    classes = numeric("class");
  const levels = numeric("level"),
    life = numeric("life"),
    es = numeric("energyshield");
  const skills = lists("skills"),
    passives = lists("keypassives");
  // 防止异常输入在生成技能对时产生过多组合。
  if (skills.reduce((sum, ids) => sum + (ids.length * (ids.length - 1)) / 2, 0) > 200000) invalid();
  const dps = cols.has("dps.total") ? strings("dps.total") : [];
  const ehp = cols.has("ehp__str") ? strings("ehp__str") : [];
  const main = cols.has("dps.skill") ? numeric("dps.skill") : [];
  const mode = cols.has("dps.mode") ? numeric("dps.mode") : [];
  const extra = NinjaRowStats.flatMap((key) =>
    cols.has(`${key}.total`) ? [{ key, values: strings(`${key}.total`) }] : [],
  );
  const types = ["physical", "lightning", "cold", "fire", "chaos"] as const;
  const shares = types.map((t) => (cols.has(`dps.${t}`) ? numeric(`dps.${t}`) : []));
  const display = (value: string | undefined) =>
    value && /^\d+(?:\.\d+)?[kmb]?$/i.test(value) ? value : null;
  const rows = names.map((name, i): NinjaRow => {
    const account = accounts[i];
    if (!account || !name) invalid();
    const value = display(dps[i]);
    const [physical, lightning, cold, fire, chaos] = shares.map((a) => a[i]);
    const stats: NinjaRow["stats"] = {};
    for (const { key, values } of extra) {
      const displayValue = values[i];
      if (displayValue && /^\d{1,12}(?:\.\d{1,6})?[%ms]?$/.test(displayValue))
        stats[key] = displayValue;
    }
    return {
      identity: identity(account, name),
      classId: classes[i] ?? invalid(),
      level: levels[i] ?? invalid(),
      life: life[i] ?? invalid(),
      energyShield: es[i] ?? invalid(),
      skills: skills[i] ?? invalid(),
      keypassives: passives[i] ?? invalid(),
      dps: value,
      ehp: display(ehp[i]),
      dpsSkill: value ? (main[i] ?? null) : null,
      stats,
      dpsMode: value ? (mode[i] ?? null) : null,
      damageShare:
        value &&
        physical !== undefined &&
        lightning !== undefined &&
        cold !== undefined &&
        fire !== undefined &&
        chaos !== undefined &&
        physical + lightning + cold + fire + chaos === 100
          ? { physical, lightning, cold, fire, chaos }
          : null,
    };
  });
  return { matched, groups, rows, dictionaries, columnCount: cols.size };
}
