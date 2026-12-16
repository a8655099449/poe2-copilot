import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type {
  BuildDeleteOutput,
  BuildDetail,
  BuildSourceType,
  BuildSummary,
} from "@poe2-copilot/contracts";
import { StoreIoError } from "../errors.js";

interface StoredIndex {
  activeBuildId: string | null;
  playerBuildId: string | null;
  builds: BuildSummary[];
  lastBuildNumber?: number;
}

export interface SaveBuildInput {
  alias: string | null;
  sourceType: BuildSourceType;
  importedAt: string;
  detail: Omit<BuildDetail, "buildId" | "alias" | "sourceType" | "importedAt">;
  rawXml: string;
}

export const DEFAULT_DATA_DIR = resolve(process.cwd(), "data", "builds");

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === code
  );
}

/**
 * 基于文件系统的本地 Build 仓储（M1.1 用 JSON 落盘；后续里程碑平滑迁移 SQLite）。
 * 每个 Build 落盘为 `${id}.json`（结构化详情）+ `${id}.xml`（原始存档），index.json 维护列表与激活 ID。
 */
export class BuildStore {
  private readonly dir: string;
  private writes: Promise<unknown> = Promise.resolve();

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.writes.then(operation);
    this.writes = result.catch(() => undefined);
    return result;
  }

  constructor(dataDir: string) {
    this.dir = resolve(dataDir);
  }

  get dataDir(): string {
    return this.dir;
  }

  private indexPath(): string {
    return join(this.dir, "index.json");
  }

  private detailPath(buildId: string): string {
    return join(this.dir, `${buildId}.json`);
  }

  private rawXmlPath(buildId: string): string {
    return join(this.dir, `${buildId}.xml`);
  }

  async ensureReady(): Promise<void> {
    try {
      await mkdir(this.dir, { recursive: true });
    } catch (error) {
      throw new StoreIoError(`无法创建数据目录 ${this.dir}：${describe(error)}`);
    }
  }

  private async readIndex(): Promise<StoredIndex> {
    await this.ensureReady();
    try {
      const raw = await readFile(this.indexPath(), "utf8");
      const parsed: unknown = JSON.parse(raw);
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        "builds" in parsed &&
        Array.isArray((parsed as { builds?: unknown }).builds)
      ) {
        const index = parsed as StoredIndex;
        return {
          activeBuildId: typeof index.activeBuildId === "string" ? index.activeBuildId : null,
          playerBuildId: typeof index.playerBuildId === "string" ? index.playerBuildId : null,
          builds: index.builds,
          ...(typeof index.lastBuildNumber === "number" &&
          Number.isSafeInteger(index.lastBuildNumber)
            ? { lastBuildNumber: index.lastBuildNumber }
            : {}),
        };
      }
      throw new StoreIoError("index.json 结构损坏");
    } catch (error) {
      if (isErrno(error, "ENOENT")) return { activeBuildId: null, playerBuildId: null, builds: [] };
      if (error instanceof StoreIoError) throw error;
      throw new StoreIoError(`读取 index.json 失败：${describe(error)}`);
    }
  }

  private async writeJsonAtomic(path: string, value: unknown): Promise<void> {
    await this.writeTextAtomic(path, JSON.stringify(value, null, 2));
  }

  private async writeTextAtomic(path: string, value: string): Promise<void> {
    const tempPath = `${path}.tmp`;
    try {
      await writeFile(tempPath, value, "utf8");
      await rename(tempPath, path);
    } catch (error) {
      await rm(tempPath, { force: true }).catch(() => undefined);
      throw new StoreIoError(`写入 ${path} 失败：${describe(error)}`);
    }
  }

  private lastBuildNumber(index: StoredIndex): number {
    let max = index.lastBuildNumber ?? 0;
    for (const build of index.builds) {
      const match = /^build_(\d+)$/.exec(build.buildId);
      if (match?.[1] !== undefined) {
        const value = Number.parseInt(match[1], 10);
        if (Number.isFinite(value) && value > max) max = value;
      }
    }
    return max;
  }

  async list(): Promise<BuildSummary[]> {
    return (await this.readIndex()).builds;
  }

  async getRoster(): Promise<StoredIndex> {
    return this.readIndex();
  }

  async selectBuild(
    selection: "activeBuildId" | "playerBuildId",
    buildId: string | null,
  ): Promise<boolean> {
    return this.serialize(async () => {
      const index = await this.readIndex();
      if (buildId !== null && !index.builds.some((build) => build.buildId === buildId))
        return false;
      if (index[selection] !== buildId) {
        await this.writeJsonAtomic(this.indexPath(), { ...index, [selection]: buildId });
      }
      return true;
    });
  }

  async readSnapshot(
    buildId: string,
    includeRaw: boolean,
  ): Promise<{ build: BuildSummary; detail: BuildDetail | null; raw: string | null } | null> {
    return this.serialize(async () => {
      const index = await this.readIndex();
      const build = index.builds.find((entry) => entry.buildId === buildId);
      if (!build) return null;
      if (!includeRaw) return { build, detail: null, raw: null };
      const detail = await this.getDetail(buildId);
      if (detail === null) throw new StoreIoError(`构筑 ${buildId} 的详情文件缺失`);
      const raw = await this.readRawXml(buildId);
      if (raw === null) throw new StoreIoError(`构筑 ${buildId} 的原始文件缺失`);
      return { build, detail, raw };
    });
  }

  async getActiveBuildId(): Promise<string | null> {
    const index = await this.readIndex();
    return index.activeBuildId;
  }

  async readBuildFiles(
    buildId: string,
  ): Promise<{ detail: BuildDetail; raw: string | null } | null> {
    return this.serialize(async () => {
      const detail = await this.getDetail(buildId);
      return detail === null ? null : { detail, raw: await this.readRawXml(buildId) };
    });
  }

  async getDetail(buildId: string): Promise<BuildDetail | null> {
    if (!/^build_\d+$/.test(buildId)) return null;
    if (!(await this.readIndex()).builds.some((build) => build.buildId === buildId)) return null;
    try {
      const raw = await readFile(this.detailPath(buildId), "utf8");
      return JSON.parse(raw) as BuildDetail;
    } catch (error) {
      if (isErrno(error, "ENOENT")) return null;
      throw new StoreIoError(`读取 ${buildId} 详情失败：${describe(error)}`);
    }
  }

  async save(input: SaveBuildInput): Promise<BuildSummary> {
    return this.serialize(() => this.saveNew(input));
  }

  private async saveNew(input: SaveBuildInput): Promise<BuildSummary> {
    const index = await this.readIndex();
    const lastBuildNumber = this.lastBuildNumber(index) + 1;
    const buildId = `build_${String(lastBuildNumber).padStart(3, "0")}`;
    const summary: BuildSummary = {
      buildId,
      alias: input.alias,
      characterName: input.detail.characterName,
      className: input.detail.className,
      ascendancy: input.detail.ascendancy,
      level: input.detail.level,
      mainSkill: input.detail.mainSkill,
      sourceType: input.sourceType,
      importedAt: input.importedAt,
    };
    const detail: BuildDetail = {
      ...input.detail,
      buildId,
      alias: input.alias,
      sourceType: input.sourceType,
      importedAt: input.importedAt,
    };
    try {
      await this.writeJsonAtomic(this.detailPath(buildId), detail);
      await this.writeTextAtomic(this.rawXmlPath(buildId), input.rawXml);
      await this.writeJsonAtomic(this.indexPath(), {
        ...index,
        lastBuildNumber,
        activeBuildId: buildId,
        builds: [...index.builds, summary],
      });
    } catch (error) {
      await Promise.allSettled([
        rm(this.detailPath(buildId), { force: true }),
        rm(this.rawXmlPath(buildId), { force: true }),
      ]);
      throw error;
    }
    return summary;
  }

  async readRawXml(buildId: string): Promise<string | null> {
    try {
      return await readFile(this.rawXmlPath(buildId), "utf8");
    } catch (error) {
      if (isErrno(error, "ENOENT")) return null;
      throw new StoreIoError(`读取 ${buildId} 原始 XML 失败：${describe(error)}`);
    }
  }

  async overwrite(detail: BuildDetail, xml: string): Promise<BuildSummary> {
    return this.serialize(() => this.replace(detail, xml));
  }

  async deleteBuild(
    buildId: string,
  ): Promise<{ deleted: BuildDeleteOutput; filesRemoved: boolean } | null> {
    return this.serialize(async () => {
      const index = await this.readIndex();
      if (!/^build_\d+$/.test(buildId) || !index.builds.some((build) => build.buildId === buildId))
        return null;
      const builds = index.builds.filter((build) => build.buildId !== buildId);
      const playerBuildId = index.playerBuildId === buildId ? null : index.playerBuildId;
      const activeBuildId =
        index.activeBuildId === buildId
          ? (playerBuildId ?? builds.at(-1)?.buildId ?? null)
          : index.activeBuildId;
      await this.writeJsonAtomic(this.indexPath(), {
        builds,
        playerBuildId,
        activeBuildId,
        lastBuildNumber: this.lastBuildNumber(index),
      });
      const cleanup = await Promise.allSettled([
        rm(this.detailPath(buildId), { force: true }),
        rm(this.rawXmlPath(buildId), { force: true }),
      ]);
      return {
        deleted: { buildId, playerBuildId, activeBuildId },
        filesRemoved: cleanup.every((result) => result.status === "fulfilled"),
      };
    });
  }

  private async replace(detail: BuildDetail, xml: string): Promise<BuildSummary> {
    const index = await this.readIndex();
    const existing = index.builds.find((build) => build.buildId === detail.buildId);
    if (!existing) throw new StoreIoError("构筑不在索引中");
    const summary: BuildSummary = {
      ...existing,
      alias: detail.alias,
      level: detail.level,
      mainSkill: detail.mainSkill,
    };
    const previous = await this.getDetail(detail.buildId);
    const previousXml = await this.readRawXml(detail.buildId);
    if (!previous || previousXml === null) throw new StoreIoError("构筑文件缺失");
    try {
      await this.writeTextAtomic(this.rawXmlPath(detail.buildId), xml);
      await this.writeJsonAtomic(this.detailPath(detail.buildId), detail);
      await this.writeJsonAtomic(this.indexPath(), {
        ...index,
        activeBuildId: detail.buildId,
        builds: index.builds.map((build) => (build.buildId === detail.buildId ? summary : build)),
      });
    } catch (error) {
      await this.writeTextAtomic(this.rawXmlPath(detail.buildId), previousXml);
      await this.writeJsonAtomic(this.detailPath(detail.buildId), previous);
      throw error;
    }
    return summary;
  }

  async updateDetail(detail: BuildDetail): Promise<void> {
    await this.serialize(async () => {
      await this.ensureReady();
      const current = await this.getDetail(detail.buildId);
      if (!current || (current.userSaved && !detail.userSaved)) return;
      await this.writeJsonAtomic(this.detailPath(detail.buildId), detail);
    });
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function defaultDataDir(): string {
  const fromEnv = process.env.POE2_DATA_DIR;
  return fromEnv !== undefined && fromEnv.trim().length > 0 ? resolve(fromEnv) : DEFAULT_DATA_DIR;
}
