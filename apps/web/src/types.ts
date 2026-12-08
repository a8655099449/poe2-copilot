import type {
  BuildInspectOutput,
  BuildListOutput,
  BuildSummary,
  DefensePanel,
  GearSlot,
  SkillGroup,
  SpiritSummary,
  SystemStatusOutput,
  TreeSummary,
  Vulnerability,
} from "@poe2-copilot/contracts";

export type ViewKey = "overview" | "skills" | "talent";

export type OfficialPanel = NonNullable<BuildInspectOutput["officialPanel"]>;

export interface BuildViewData {
  summary: BuildSummary | null;
  officialPanel: OfficialPanel | null;
  defense: DefensePanel | null;
  vulnerabilities: Vulnerability[];
  gear: GearSlot[];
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

export type { BuildListOutput, BuildSummary, SystemStatusOutput };
