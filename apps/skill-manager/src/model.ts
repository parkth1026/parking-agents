import type { AgentInfo, RepoSkill, SkillEntry, SkillLocation, Snapshot } from "./types";

export type CellStatus = "none" | "repo" | "foreign" | "duplicate" | "broken";

export interface CellHit {
  location: SkillLocation;
  entry: SkillEntry;
}

export interface Cell {
  status: CellStatus;
  hits: CellHit[];
}

export interface Row {
  name: string;
  repoSkill: RepoSkill | null;
  description: string | null;
  /** repo = 本仓技能；foreign = 只在目标目录里出现的外来条目 */
  origin: "repo" | "foreign";
  hasProblem: boolean;
  cells: Record<string, Cell>;
}

const HEALTHY = new Set(["repo-link", "foreign-link", "skill-dir"]);

export const isHealthy = (entry: SkillEntry) => HEALTHY.has(entry.kind);

/** 一个 Agent 能看到某个名字的哪些条目（按它的技能目录逐个查）。 */
export function cellFor(agent: AgentInfo, name: string, byLocation: Map<string, SkillLocation>): Cell {
  const hits: CellHit[] = [];
  for (const id of agent.skillLocations) {
    const location = byLocation.get(id);
    const entry = location?.entries.find((e) => e.name === name);
    if (location && entry) hits.push({ location, entry });
  }
  const healthy = hits.filter((h) => isHealthy(h.entry));
  let status: CellStatus = "none";
  if (healthy.length > 1) status = "duplicate";
  else if (healthy.length === 1) status = healthy[0]!.entry.kind === "repo-link" ? "repo" : "foreign";
  else if (hits.length > 0) status = "broken";
  return { status, hits };
}

export function buildRows(snapshot: Snapshot, agents: AgentInfo[]): Row[] {
  const byLocation = new Map(snapshot.locations.map((l) => [l.id, l]));
  const relevant = new Set(agents.flatMap((a) => a.skillLocations));
  const repoByName = new Map(snapshot.repo.skills.map((s) => [s.name, s]));
  const names = new Set(snapshot.repo.skills.map((s) => s.name));
  const foreignDescription = new Map<string, string | null>();
  for (const location of snapshot.locations) {
    if (!relevant.has(location.id)) continue;
    for (const entry of location.entries) {
      names.add(entry.name);
      if (entry.description && !foreignDescription.has(entry.name)) foreignDescription.set(entry.name, entry.description);
    }
  }
  return [...names]
    .sort((a, b) => a.localeCompare(b))
    .map((name) => {
      const repoSkill = repoByName.get(name) ?? null;
      const cells = Object.fromEntries(agents.map((a) => [a.id, cellFor(a, name, byLocation)]));
      const hasProblem = Object.values(cells).some((c) => c.status === "broken" || c.status === "duplicate");
      return {
        name,
        repoSkill,
        description: repoSkill?.description ?? foreignDescription.get(name) ?? null,
        origin: repoSkill ? "repo" : "foreign",
        hasProblem,
        cells,
      } satisfies Row;
    });
}

/** 某个技能目录被哪些 Agent 读取——移除共享目录里的条目前要告诉用户影响面。 */
export function readersOf(locationId: string, agents: AgentInfo[]): AgentInfo[] {
  return agents.filter((a) => a.skillLocations.includes(locationId));
}

export function inSet(skill: RepoSkill, excludes: string[]): boolean {
  return !skill.category || !excludes.includes(skill.category);
}

export const KIND_LABEL: Record<SkillEntry["kind"], string> = {
  "repo-link": "本仓链接",
  "foreign-link": "外部链接",
  "dead-link": "坏链接（目标不存在）",
  "bad-link": "无效链接（不指向技能目录）",
  "skill-dir": "真实目录",
  "no-skill-dir": "目录缺 SKILL.md",
  "loose-file": "散落文件",
};

export function formatBytes(n: number | null): string {
  if (n === null) return "—";
  if (n < 1024) return `${n} B`;
  return `${(n / 1024).toFixed(1)} KB`;
}
