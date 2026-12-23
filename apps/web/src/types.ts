import type {
  BackpackItem,
  BuildInspectOutput,
  BuildListOutput,
  BuildSummary,
  SystemStatusOutput as ContractSystemStatusOutput,
  DefensePanel,
  GearSlot,
  SkillGroup,
  SpiritSummary,
  TreeSummary,
  Vulnerability,
  WeaponSet,
} from "@poe2-copilot/contracts";

export type ViewKey = "overview" | "talent";

// 与 Daemon 新契约结构兼容，也能在 contracts 尚未同步时独立编译。
export interface McpClientSession {
  id: string;
  clientName: string;
  clientVersion: string | null;
  connectedAt: string;
  lastSeenAt: string;
}

export type SystemStatusOutput = ContractSystemStatusOutput & {
  mcpClients?: McpClientSession[];
};

export type UiAction =
  | { type: "focus_view"; buildId?: string; view?: ViewKey; message?: string }
  | { type: "preview_tree"; buildId: string; nodes: number[]; summary?: string }
  | {
      type: "preview_item";
      buildId: string;
      slot: string;
      itemText?: string;
      name?: string;
      base?: string;
      rarity?: string;
      mods?: string[];
      message?: string;
    }
  | { type: "preview_plan"; buildId: string; planId: string; message?: string }
  | { type: "notify"; message: string; level?: "info" | "warn" | "success" };

export type SequencedUiAction = UiAction & { seq: number };
export type TreePreview = Extract<SequencedUiAction, { type: "preview_tree" }>;
export type ItemPreview = Extract<SequencedUiAction, { type: "preview_item" }>;
export type PlanPreviewAction = Extract<SequencedUiAction, { type: "preview_plan" }>;

export type OfficialPanel = NonNullable<BuildInspectOutput["officialPanel"]>;

export interface BuildViewData {
  summary: BuildSummary | null;
  activeWeaponSet: WeaponSet;
  cnLeague: string | null;
  progressPhrase: string | null;
  officialPanel: OfficialPanel | null;
  defense: DefensePanel | null;
  vulnerabilities: Vulnerability[];
  gear: GearSlot[];
  backpack: BackpackItem[];
  skills: SkillGroup[];
  tree: TreeSummary | null;
  spirit: SpiritSummary | null;
  hints: string[];
  loading: boolean;
  error: string | null;
}

export interface DaemonEvent {
  type: string;
  at: string;
  payload?: unknown;
}

export type { BuildListOutput, BuildSummary };
