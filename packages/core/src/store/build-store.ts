import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { BuildDetail, BuildSourceType, BuildSummary } from "@poe2-copilot/contracts";
import { StoreIoError } from "../errors.js";

interface StoredIndex {
  activeBuildId: string | null;
  builds: BuildSummary[];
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
          builds: index.builds,
        };
      }
      throw new StoreIoError("index.json 结构损坏");
    } catch (error) {
      if (isErrno(error, "ENOENT")) return { activeBuildId: null, builds: [] };
      if (error instanceof StoreIoError) throw error;
      throw new StoreIoError(`读取 index.json 失败：${describe(error)}`);
    }
  }

  private async writeJsonAtomic(path: string, value: unknown): Promise<void> {
    const tempPath = `${path}.tmp`;
    try {
      await writeFile(tempPath, JSON.stringify(value, null, 2), "utf8");
      await rename(tempPath, path);
    } catch (error) {
      throw new StoreIoError(`写入 ${path} 失败：${describe(error)}`);
    }
  }

  private nextBuildId(builds: readonly BuildSummary[]): string {
    let max = 0;
    for (const build of builds) {
      const match = /^build_(\d+)$/.exec(build.buildId);
      if (match?.[1] !== undefined) {
        const value = Number.parseInt(match[1], 10);
        if (Number.isFinite(value) && value > max) max = value;
      }
    }
    return `build_${String(max + 1).padStart(3, "0")}`;
  }

  async list(): Promise<BuildSummary[]> {
    const index = await this.readIndex();
    return [...index.builds];
  }

  async getActiveBuildId(): Promise<string | null> {
    const index = await this.readIndex();
    return index.activeBuildId;
  }

  async getDetail(buildId: string): Promise<BuildDetail | null> {
    await this.ensureReady();
    try {
      const raw = await readFile(this.detailPath(buildId), "utf8");
      return JSON.parse(raw) as BuildDetail;
    } catch (error) {
      if (isErrno(error, "ENOENT")) return null;
      throw new StoreIoError(`读取 ${buildId} 详情失败：${describe(error)}`);
    }
  }

  async save(input: SaveBuildInput): Promise<BuildSummary> {
    const index = await this.readIndex();
    const buildId = this.nextBuildId(index.builds);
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
    await this.writeJsonAtomic(this.detailPath(buildId), detail);
    try {
      await writeFile(this.rawXmlPath(buildId), input.rawXml, "utf8");
    } catch (error) {
      throw new StoreIoError(`写入 ${buildId} 原始 XML 失败：${describe(error)}`);
    }
    const nextIndex: StoredIndex = {
      activeBuildId: buildId,
      builds: [...index.builds, summary],
    };
    await this.writeJsonAtomic(this.indexPath(), nextIndex);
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

  async updateDetail(detail: BuildDetail): Promise<void> {
    await this.ensureReady();
    await this.writeJsonAtomic(this.detailPath(detail.buildId), detail);
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function defaultDataDir(): string {
  const fromEnv = process.env.POE2_DATA_DIR;
  return fromEnv !== undefined && fromEnv.trim().length > 0 ? resolve(fromEnv) : DEFAULT_DATA_DIR;
}
