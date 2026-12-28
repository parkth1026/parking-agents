export type EntryKind =
  | "repo-link"
  | "foreign-link"
  | "dead-link"
  | "bad-link"
  | "skill-dir"
  | "no-skill-dir"
  | "loose-file";

export type EntryStatus =
  | "managed"
  | "repo-link"
  | "broken-link"
  | "foreign-dir"
  | "foreign-link"
  | "anomaly";

export interface SkillEntry {
  name: string;
  path: string;
  kind: EntryKind;
  status: EntryStatus;
  linkTarget: string | null;
  target: string | null;
  isRepoTarget?: boolean;
  linkState?: "linked-repo" | "linked-canonical" | "broken-managed-link";
  expectedName?: string;
  declared: string | null;
  description: string | null;
  error?: string;
}

export type CopyRef = { locationId: string; name: string; preview: string };
export type FileInfo = { size: number; sha256: string; text?: string };
export type FileDiff = { path: string; base?: FileInfo; source: FileInfo | null; local: FileInfo | null };
export interface SkillCopy {
  name: string;
  state: string;
  linkTarget?: string;
  retired?: boolean;
  isLocalAdopted?: boolean;
  isExternalManaged?: boolean;
  hasActiveSource?: boolean;
  installedSource?: string | null;
  installedArtifact?: string | null;
  renamedTo?: string | null;
  isOwn?: boolean;
  preservedUserFiles?: string[];
  sourceDir?: string;
  installDir: string;
  readers: string[];
  preview: string;
  allowedActions: string[];
  installedAt?: string;
  installedRef?: string;
  sourceRef?: string;
  versionChanged: boolean;
  tag?: string;
  rules?: string;
  installedRules?: string;
  dirty?: string[];
  reason?: string;
  unknown: string[];
  changes: { path: string; local?: string; source?: string }[];
}

export interface SkillLocation {
  copies: SkillCopy[];
  id: string;
  aliases?: string[];
  label: string;
  shortLabel?: string;
  path: string;
  display: string;
  normalizedKey: string;
  viaEnv: string | null;
  shared: boolean;
  cliTarget: string | null;
  exists: boolean;
  entries: SkillEntry[];
  linkIndexCorrupt?: boolean;
  linkIndexError?: string | null;
}

export interface FileEncoding {
  bom: boolean;
  eol: "CRLF" | "LF";
}

export interface InstructionFile {
  id: string;
  label: string;
  role: "primary" | "override" | "append" | "replace" | string;
  note: string | null;
  path: string;
  display: string;
  exists: boolean;
  hasContent?: boolean;
  isLink: boolean;
  realpath: string | null;
  size: number | null;
  mtime: string | null;
  sha256: string | null;
  encoding: FileEncoding;
  error?: string;
}

export interface AgentReadRule {
  locationId: string;
  conditional: string | null;
  shadowsShared: boolean;
}

export type EvidenceLevel = "verified" | "doc" | "local" | "faq" | "upstream";

export interface AgentInfo {
  id: string;
  name: string;
  market: "intl" | "cn";
  detected: boolean;
  detectReason: string;
  signal: string | null;
  defaultSelected: boolean;
  optIn: boolean;
  writeMode: "shared" | "own";
  ownLocationId: string;
  upstreamWrite: "shared" | "own" | "absent";
  decisionNote: string | null;
  evidenceLevel: EvidenceLevel;
  confidence: string;
  evidence: string[];
  skillLocations: string[];
  reads: AgentReadRule[];
  skillNote: string | null;
  promptNote: string | null;
  readsSharedAgentsMd?: boolean;
  instructionFiles: InstructionFile[];
}

export interface SharedPromptGroup {
  id: string;
  name: string;
  readers: string[];
  instructionFiles: InstructionFile[];
}

export interface RepoSkill {
  name: string;
  category: string | null;
  dir: string;
  source: string;
  pack: string;
  suiteId: string | null;
  bizCategoryId: string | null;
  recommended: boolean;
  isOwn: boolean;
  description: string | null;
  displayName: string;
  shortDescription: string;
  summary: string;
  summarySource: "catalog-curated" | "openai.yaml" | "skill.md";
  iconUrl: string | null;
  iconKey: string | null;
  iconSource: "openai.yaml" | "catalog-brand" | "category-fallback";
}

export interface CatalogSuite {
  id: string;
  title: string;
  origin: string;
  upstream?: string;
  blurb: string;
  skills: string[];
}

export interface CatalogCategory {
  id: string;
  title: string;
  blurb: string;
  skills: string[];
}

export interface CatalogDelegatedItem {
  id: string;
  name: string;
  title: string;
  origin: string;
  url: string;
  manager: string;
  probePaths: string[][];
  installHint: string;
  blurb: string;
  state: "delegated";
  detected: boolean;
  detectedDisplay: string | null;
}

export interface SkillPreset {
  id: string;
  title: string;
  blurb: string;
  skills: string[];
  skillCount: number;
  builtin: boolean;
  availableSkills: string[];
  missingSkills: string[];
  createdAt?: string;
  updatedAt?: string;
}

export interface CatalogData {
  suites: CatalogSuite[];
  categories: CatalogCategory[];
  recommended: {
    suiteIds: string[];
    singleNames: string[];
    skills: string[];
  };
  delegated?: CatalogDelegatedItem[];
  presets?: { id: string; title: string; blurb: string; skills: string[] }[];
  overrides: Record<string, { summary?: string; icon?: string }>;
}

export interface HistoryRecord {
  id: string;
  at: string;
  verb: "install" | "uninstall" | "fix" | "prompt-save" | string;
  summary: string;
  restorable: boolean;
  restored?: boolean;
  restoredAt?: string | null;
}

export interface Snapshot {
  scannedAt: string;
  platform: string;
  home: string;
  backupRoot?: string;
  backupDisplay?: string;
  backupRootDisplay?: string;
  repo: { root: string; skills: RepoSkill[] };
  catalog: CatalogData;
  presets?: SkillPreset[];
  sets: Record<string, { excludes: string[] }>;
  locations: SkillLocation[];
  agents: AgentInfo[];
  sharedPrompts?: SharedPromptGroup[];
  defaultAgents: string[];
  externalSources?: ExternalSourceRecord[];
  history: HistoryRecord[];
}

export type PlanVerb = "install" | "uninstall" | "sync-set";

export type InstallMode = "link" | "copy";

export interface TargetTopology {
  canonicalStore?: boolean;
  implicit?: boolean;
  plans?: {
    name: string;
    kind: "repo-link" | "canonical-copy" | "independent-copy" | "fanout-link" | "copy-fallback";
    destination: string | null;
    effectiveMode: InstallMode;
    fallbackReason: string | null;
  }[];
  materialized?: { name: string; path: string; display: string; becomes?: "repo-link" | "independent-copy" }[];
}

export interface FileChange {
  name: string;
  added: string[];
  modified: string[];
  removed: string[];
  preserved: string[];
}

export interface PlanTargetResult extends TargetTopology {
  changes?: FileChange[];
  key: string;
  locationIds: string[];
  path: string;
  display: string;
  viaEnv: string | null;
  shared: boolean;
  outsideSelected?: boolean;
  demandedBy: string[];
  readers: { agentId: string; conditional: string | null; shadowsShared?: boolean }[];
  created: string[];
  repaired: string[];
  kept: string[];
  skippedConflict: string[];
  skippedSource?: string[];
  skipped: { name: string; reason: string; kind?: "source" | "conflict" | "held" }[];
  removed: string[];
  ok: boolean;
  error: string | null;
}

export interface PlanResponse {
  previews: Record<string, Record<string, string>>;
  verb: PlanVerb;
  set?: string | null;
  installMode: InstallMode | null;
  dryRun: boolean;
  skills: string[];
  targets: PlanTargetResult[];
  duplicateRisks: { agentId: string; locationIds: string[] }[];
  cliEquivalent: { exact: boolean; command: string };
  historyEntry?: HistoryRecord | null;
  historyWarning?: string;
}

export type IssueFixKind = "broken-link" | "duplicate-remove" | "conflict-takeover";

export interface FixIssueResponse {
  ok: boolean;
  kind: IssueFixKind;
  locationId: string;
  skillName: string;
  backupPath: string | null;
  linkedTarget: string | null;
  historyEntry: HistoryRecord | null;
  historyWarning?: string;
}

export interface RestoreHistoryResponse {
  ok: boolean;
  restoredHistoryId: string;
  detail: string;
  historyWarning?: string;
}

export interface PromptContent extends Omit<InstructionFile, "id" | "label" | "role" | "note"> {
  content: string;
  backup?: string | null;
  historyEntry?: HistoryRecord | null;
  historyWarning?: string;
}

export interface SkillDocResponse {
  name: string;
  source: string;
  content: string;
}

export interface PlanRequestState {
  batch?: { selected: string[]; hidden: string[] };
  verb: PlanVerb;
  names: string[];
  set?: string;
  label?: string;
}

export type RevealTarget =
  | { kind: "location"; locationId: string; skillName?: string }
  | { kind: "repo-skill"; skillName: string }
  | { kind: "prompt"; agentId: string; fileId: string }
  | { kind: "backup-root" };

export interface RevealResponse {
  ok: boolean;
  targetPath: string;
  openedPath: string;
  mode: "select" | "open-dir";
  fallbackParent: boolean;
}

export type ForeignInspectKind =
  | "foreign-link"
  | "foreign-dir"
  | "broken-link"
  | "managed"
  | "absent"
  | "anomaly";

export interface ForeignFileEntry {
  path: string;
  size: number;
  sha256: string;
}

export interface ForeignInspectResponse {
  locationId: string;
  locationDisplay: string;
  name: string;
  installDir: string;
  kind: ForeignInspectKind;
  adoptable: boolean;
  reasons: string[];
  linkTarget: string | null;
  resolvedTarget: string | null;
  declaredName: string | null;
  description: string | null;
  skillMdText: string | null;
  skillMdTruncated: boolean;
  files: ForeignFileEntry[];
  totalBytes: number;
  artifact: string | null;
  preview: string;
}

export interface ForeignAdoptResponse {
  ok: boolean;
  locationId: string;
  locationDisplay: string;
  name: string;
  action: "adopted";
  kind: ForeignInspectKind;
  source: string;
  artifact: string;
  backup: string;
  historyEntry: HistoryRecord | null;
  historyWarning?: string;
}

export interface ForeignRemoveResponse {
  ok: boolean;
  locationId: string;
  name: string;
  action: "unlinked" | "backed-up";
  backup: string | null;
  linkTarget: string | null;
  historyEntry: HistoryRecord | null;
  historyWarning?: string;
}

export interface ExternalDoctorToolWarning {
  skill?: string;
  file: string;
  line: number;
  harness: string;
  tool: string;
}

export interface ExternalDoctorExecutable {
  skill?: string;
  path: string;
  kind: "script" | "binary";
  format: string;
  executableBit: boolean;
}

export interface ExternalDoctorCollision {
  skill?: string;
  kind: "builtin" | "duplicate-in-source" | "target-occupied";
  name: string;
  target?: string;
  targetDisplay?: string;
  existingSource?: string;
  builtInName?: string;
}

export interface ExternalDoctorSkillReport {
  name: string;
  subdir: string;
  blocked: boolean;
  status: "blocked" | "warn" | "ok";
  frontmatter: {
    valid: boolean;
    hasSkillMd: boolean;
    declaredName: string | null;
    description: string | null;
    errors: string[];
    warnings: string[];
  };
  toolNameWarnings: ExternalDoctorToolWarning[];
  executables: ExternalDoctorExecutable[];
  collisions: ExternalDoctorCollision[];
}

export interface ExternalDoctorReport {
  ok: boolean;
  blocked: boolean;
  status: "blocked" | "warn" | "ok";
  summary: {
    status: "blocked" | "warn" | "ok";
    totalCandidates: number;
    blockers: number;
    warnings: number;
    toolNameWarnings: number;
    executables: number;
    collisions: number;
  };
  toolNameWarnings: ExternalDoctorToolWarning[];
  executables: ExternalDoctorExecutable[];
  collisions: ExternalDoctorCollision[];
  skills: ExternalDoctorSkillReport[];
}

export interface ExternalSourceSummary {
  id: string;
  kind: "git" | "dir" | "archive";
  label: string;
  input: string;
  url: string | null;
  ref: string | null;
  commit: string | null;
  scope: "global" | "project";
  projectDir: string | null;
}

export interface ExternalSourceInstallation {
  targetKey: string;
  locationIds: string[];
  display: string;
  path: string;
  skillName: string;
  state: string;
  localChanged: boolean;
  installedRef: string;
}

export interface ExternalSourceRecord {
  id: string;
  kind: "git" | "dir" | "archive";
  label: string;
  input: string;
  url: string | null;
  ref: string | null;
  commit: string | null;
  skills: { name: string; subdir: string; artifact: string }[];
  scope: "global" | "project";
  projectDir: string | null;
  addedAt: string;
  updatedAt: string;
  installations?: ExternalSourceInstallation[];
}

export interface ExternalTargetMutation extends TargetTopology {
  heldBack?: string[];
  changes?: FileChange[];
  key: string;
  locationIds: string[];
  path: string;
  display: string;
  created: string[];
  repaired: string[];
  kept: string[];
  removed: string[];
  skippedConflict: string[];
  skippedSource: string[];
  skipped: { name: string; reason: string; kind?: string }[];
  ok: boolean;
  error: string | null;
}

export interface ExternalSourcePreviewResponse {
  ok: boolean;
  blocked: boolean;
  dryRun: boolean;
  preview: string;
  source: ExternalSourceSummary;
  candidates: { name: string; subdir: string }[];
  doctor: ExternalDoctorReport;
  targets: ExternalTargetMutation[];
}

export interface ExternalSourceAddResponse extends ExternalSourcePreviewResponse {
  installedSkills: string[];
  historyEntry?: HistoryRecord | null;
  historyWarning?: string;
}

export interface ExternalSourceUpdateResponse {
  preview: string;
  summary: { status: "empty" | "partial_failure" | "held" | "complete"; counts: Record<string, number>; completed: number; heldBack: number };
  ok: boolean;
  code?: string;
  error?: string;
  registryConflict?: string;
  dryRun: boolean;
  sources: {
    id: string;
    label: string;
    kind: string;
    ref: string;
    oldCommit: string | null;
    newCommit: string | null;
    advanced: boolean;
    checks: {
      name: string;
      status: "up_to_date" | "update_available" | "source_missing" | "source_gone" | "error" | "unknown" | "unsupported";
      locked: string | null;
      remote: string | null;
      actions: ("retry" | "update" | "review_local")[];
      copies: { key: string; localChanged: boolean; state: string }[];
    }[];
    changedFiles: string[];
    skills: string[];
    targets: ExternalTargetMutation[];
  }[];
  historyEntry?: HistoryRecord | null;
  historyWarning?: string;
}

export interface ExternalSourceRemoveResponse {
  ok: boolean;
  code?: string;
  error?: string;
  registryConflict?: string;
  command?: "source-remove";
  dryRun: boolean;
  preview?: string;
  uninstall: boolean;
  removedSource: {
    id: string;
    label: string;
    kind: string;
    skills: string[];
  };
  targets: ExternalTargetMutation[];
  historyEntry?: HistoryRecord | null;
  historyWarning?: string;
}

export interface PresetSaveResponse {
  ok: boolean;
  preset: SkillPreset;
  presets: SkillPreset[];
  historyEntry?: HistoryRecord | null;
  historyWarning?: string;
}

export interface PresetDeleteResponse {
  ok: boolean;
  deletedId: string;
  presets: SkillPreset[];
  historyEntry?: HistoryRecord | null;
  historyWarning?: string;
}

export type InstallationResponse = PresetApplyResponse | ProfileImportResponse;

export interface PresetApplyResponse {
  summary: { completed: number; heldBack: number };
  ok: boolean;
  installMode: InstallMode;
  dryRun: boolean;
  sync: boolean;
  preview?: string;
  preset: {
    id: string;
    title: string;
    builtin: boolean;
    skills: string[];
  };
  scope: "global" | "project";
  agents: string[] | null;
  projectDir: string | null;
  skills: string[];
  targets: ExternalTargetMutation[];
  historyEntry?: HistoryRecord | null;
  historyWarning?: string;
}

export interface ExcludedLocalItem {
  name: string;
  count?: number;
  kind: string;
  reason: string;
}

export interface SkillsProfileDocument {
  kind: "parking-skills-profile";
  schemaVersion: 1;
  exportedAt: string;
  builtinSkills: string[];
  externalSources: {
    source: string;
    ref: string;
    commit: string;
    skills: {
      name: string;
      subdir: string;
      artifact: string;
      files: Record<string, string>;
    }[];
  }[];
  presets: {
    id: string;
    title: string;
    blurb: string;
    skills: string[];
  }[];
  excludedLocalItems?: ExcludedLocalItem[];
}

export interface ProfileExportResponse {
  ok: boolean;
  profile: SkillsProfileDocument;
  json: string;
  excludedLocalItems: ExcludedLocalItem[];
}

export interface ProfileImportResponse {
  summary?: { completed: number; heldBack: number };
  ok: boolean;
  blocked: boolean;
  installMode: InstallMode;
  dryRun: boolean;
  preview?: string;
  format: "parking-skills-profile" | "skills-lock";
  builtinSkills: string[];
  skippedBuiltins?: { name: string; reason: string }[];
  externalSources: {
    id: string;
    source: string;
    label: string;
    ref: string;
    commit: string;
    skills: { name: string; subdir: string; artifact: string }[];
  }[];
  installedSkills?: string[];
  presetsToImport?: { id: string; title: string; blurb: string; skills: string[] }[];
  presetsImported?: SkillPreset[];
  doctor: ExternalDoctorReport;
  targets: ExternalTargetMutation[];
  historyEntry?: HistoryRecord | null;
  historyWarning?: string;
}
