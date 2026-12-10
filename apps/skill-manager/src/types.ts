// 与 server/api.mjs buildSnapshot() 的返回结构一一对应。

export type EntryKind =
  | "repo-link"
  | "foreign-link"
  | "dead-link"
  | "bad-link"
  | "skill-dir"
  | "no-skill-dir"
  | "loose-file";

export interface SkillEntry {
  name: string;
  path: string;
  kind: EntryKind;
  linkTarget: string | null;
  declared: string | null;
  description: string | null;
  error?: string;
}

export interface SkillLocation {
  id: string;
  label: string;
  path: string;
  shared: boolean;
  cliTarget: string | null;
  exists: boolean;
  entries: SkillEntry[];
}

export interface InstructionFile {
  id: string;
  label: string;
  role: "primary" | "override" | "append" | "replace" | string;
  note: string | null;
  path: string;
  exists: boolean;
  isLink: boolean;
  realpath: string | null;
  size: number | null;
  mtime: string | null;
  sha256: string | null;
  error?: string;
}

export interface AgentInfo {
  id: string;
  name: string;
  detected: boolean;
  detectReason: string;
  skillLocations: string[];
  skillNote: string | null;
  promptNote: string | null;
  confidence: "verified" | "local-only" | "unverified";
  evidence: string[];
  instructionFiles: InstructionFile[];
}

export interface RepoSkill {
  name: string;
  category: string | null;
  dir: string;
  description: string | null;
}

export interface Snapshot {
  scannedAt: string;
  platform: string;
  home: string;
  repo: { root: string; skills: RepoSkill[] };
  sets: Record<string, { excludes: string[] }>;
  locations: SkillLocation[];
  agents: AgentInfo[];
}

export interface InstallResult {
  location: string;
  created: string[];
  kept: string[];
  repointed: string[];
  converted: string[];
  removed: string[];
  outOfSet: string[];
  anomalies: string[];
  foreign: string[];
  failures: string[];
  log: string[];
}

export interface RemoveResult {
  location: string;
  removed: { name: string; action: "unlinked" | "backed-up"; backup?: string }[];
  failures: string[];
}

export interface PromptContent extends Omit<InstructionFile, "id" | "label" | "role" | "note"> {
  content: string;
  backup?: string | null;
}
