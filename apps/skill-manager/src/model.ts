import type {
  AgentInfo,
  CatalogData,
  CatalogSuite,
  IssueFixKind,
  RepoSkill,
  SkillEntry,
  SkillCopy,
  SkillLocation,
  Snapshot,
} from "./types";

export interface LocationReaderInfo {
  agentId: string;
  agentName: string;
  conditional: string | null;
  shadowsShared: boolean;
}

export interface DerivedTarget {
  key: string;
  locationIds: string[];
  primaryLocationId: string;
  path: string;
  display: string;
  viaEnv: string | null;
  shared: boolean;
  demandedBy: string[];
  readers: LocationReaderInfo[];
}

export interface DirectoryIssue {
  id: string;
  kind: IssueFixKind;
  kindLabel: "坏链接" | "重复加载" | "同名冲突";
  tone: "warn" | "info" | "bad";
  skillName: string;
  locationId: string;
  locationDisplay: string;
  locationKey: string;
  fixLabel: string;
  preview?: string;
  detail: string;
}

export interface PerTargetSkillState {
  key: string;
  locationId: string;
  display: string;
  st: "ok" | "broken" | null;
  canUninstall: boolean;
  conflict: boolean;
  foreignEntry: SkillEntry | null;
}

export interface SkillComputedStatus {
  name: string;
  per: PerTargetSkillState[];
  copies: (SkillCopy & { locationId: string; display: string })[];
  ok: number;
  total: number;
  state: "installed" | "partial" | "none";
  broken: boolean;
  conflict: boolean;
  dup: boolean;
  issue: boolean;
  orphan: boolean;
  elsewhere: { key: string; locationId: string; display: string; canUninstall: boolean }[];
  extraForeign: { key: string; locationId: string; display: string; dupOfShared: boolean }[];
  repoReaders: string[];
  foreignReaders: string[];
  issues: DirectoryIssue[];
}

export interface OtherSourceItem {
  key: string;
  name: string;
  locationId: string;
  locationDisplay: string;
  isOrphanRepoLink: boolean;
  isConflict: boolean;
  isDup: boolean;
  kindLabel: string;
}

export interface RetiredSkillItem {
  name: string;
  isOwn: boolean;
  renamedTo: string | null;
  description: string | null;
  copies: (SkillCopy & { locationId: string; display: string })[];
  hasLocalChanges: boolean;
  hasRemovableCopy: boolean;
}

export type TriageCopyCategory =
  | "both-changed"
  | "local-changed"
  | "source-changed"
  | "retired"
  | "other-drift";

export interface TriageCopyItem {
  key: string;
  category: TriageCopyCategory;
  locationId: string;
  locationDisplay: string;
  locationPath: string;
  copy: SkillCopy;
}

export interface TriageForeignEntry {
  key: string;
  locationId: string;
  locationDisplay: string;
  locationPath: string;
  entry: SkillEntry;
}

export interface TriageCounts {
  total: number;
  bothChanged: number;
  localChanged: number;
  sourceChanged: number;
  duplicate: number;
  foreign: number;
  retired: number;
  otherDrift: number;
}

export interface WorkspaceModel {
  targets: DerivedTarget[];
  uniqueLocations: SkillLocation[];
  locById: Map<string, SkillLocation>;
  agentById: Map<string, AgentInfo>;
  skillByName: Map<string, RepoSkill>;
  readersByKey: Map<string, LocationReaderInfo[]>;
  unconditionalReaderIdsByKey: Map<string, string[]>;
  isFreshInstall: boolean;
  issues: DirectoryIssue[];
  duplicateIssues: DirectoryIssue[];
  triageCopies: TriageCopyItem[];
  foreignEntries: TriageForeignEntry[];
  triageCounts: TriageCounts;
  statusByName: Record<string, SkillComputedStatus>;
  otherSources: OtherSourceItem[];
  retiredSkills: RetiredSkillItem[];
}

export type BadgeTone = "ok" | "warn" | "rec" | "info" | "bad" | "muted" | "dashed";

export const copyLabels: Record<string, string> = {
  "both-changed": "两边都有改动", "local-changed": "本地有改动", "source-mismatch": "来源不符",
  unavailable: "无法核对", "install-missing": "安装目录缺失", "source-changed": "仓库有变化",
  "receipt-pending": "回执待更新", "version-changed": "版本记录变化", retired: "已退役", foreign: "未接管", synced: "已同步",
};

export function getSkillIssueTag(
  status: SkillComputedStatus | undefined,
  compact = false,
): [string, BadgeTone] | null {
  if (!status) return null;
  const drift = Object.keys(copyLabels).find(k => k !== "synced" && status.copies.some(c => c.state === k));
  if (drift && drift !== "foreign") return [copyLabels[drift] ?? drift, drift === "source-changed" ? "info" : "warn"];
  if (status.broken) return ["坏链接", "warn"];
  if (status.conflict) return [compact ? "冲突" : "同名冲突", "bad"];
  if (drift) return [copyLabels[drift] ?? drift, "muted"];
  if (status.dup) return [compact ? "重复" : "重复加载", "info"];
  return null;
}

export function formatAgentNames(agentIds: string[], agentById: Map<string, AgentInfo>): string {
  return agentIds.map((id) => agentById.get(id)?.name ?? id).join("、");
}

export function isFormalSkill(skill: RepoSkill | undefined): boolean {
  return Boolean(skill && skill.category !== "deprecated" && skill.category !== "in-progress");
}

export function selectionVisibility(selected: Set<string>, rows: string[]) {
  const scope = new Set(rows);
  const visible: string[] = [];
  const hidden: string[] = [];
  for (const name of selected) (scope.has(name) ? visible : hidden).push(name);
  return { visible, hidden };
}

export function presetProgress(skills: string[], model: WorkspaceModel) {
  const names = [...new Set(skills)];
  if (!names.length) return "空预设";
  const count = model.targets.length;
  if (!count) return "未选择目标";
  const copies = names.map(name => model.statusByName[name]?.ok ?? 0);
  const complete = copies.filter(n => n === count).length;
  const installed = copies.reduce((sum, n) => sum + n, 0);
  const state = !installed ? "未部署" : complete === names.length ? "已装齐" : "部分部署";
  return `${state} · 技能装齐 ${complete}/${names.length} · 部署目标完成 ${installed}/${names.length * count}`;
}

export function isSkillInstallable(status: SkillComputedStatus | undefined): boolean {
  return status?.state !== "installed" || status.copies.some(c => c.state === "source-changed");
}

export function isSkillRemovable(status: SkillComputedStatus | undefined): boolean {
  if (!status) return false;
  const presentCopies = status.copies.filter((c) => c.state !== "install-missing" && c.state !== "absent");
  if (presentCopies.length > 0) {
    return presentCopies.some((c) => c.allowedActions.includes("uninstall"));
  }
  return status.state !== "none" || status.elsewhere.length > 0;
}

export function toggleAgentId(prev: string[], id: string): string[] {
  return prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
}

export function formatAgentWriteDest(agent: AgentInfo, locById: Map<string, SkillLocation>): string {
  const writeLoc = locById.get(agent.writeMode === "shared" ? "shared" : agent.ownLocationId);
  return agent.writeMode === "shared"
    ? `${writeLoc?.display ?? "~/.agents/skills"}（共享）`
    : (writeLoc?.display ?? agent.ownLocationId);
}

export function resolveSkillScope(catalog: CatalogData, skill: RepoSkill): string {
  if (skill.suiteId) {
    const suite = catalog.suites.find((s) => s.id === skill.suiteId);
    if (suite) return suite.title;
  }
  if (skill.bizCategoryId) {
    const cat = catalog.categories.find((c) => c.id === skill.bizCategoryId);
    if (cat) return cat.title;
  }
  return skill.category === "in-progress" ? "开发中" : "已废弃";
}

export function summarizeSuiteStatus(
  suite: CatalogSuite,
  statusByName: Record<string, SkillComputedStatus>,
) {
  const total = suite.skills.length;
  let installedCount = 0;
  let partialCount = 0;
  let issueCount = 0;
  const uninstalled: string[] = [];
  const removable: string[] = [];

  for (const name of suite.skills) {
    const st = statusByName[name];
    if (st?.state === "installed") installedCount += 1;
    else {
      uninstalled.push(name);
      if (st?.state === "partial") partialCount += 1;
    }
    if (st?.issue) issueCount += 1;
    if (isSkillRemovable(st)) removable.push(name);
  }

  return {
    total,
    installedCount,
    partialCount,
    issueCount,
    uninstalled,
    removable,
    pct: total > 0 ? Math.round((installedCount / total) * 100) : 0,
  };
}

export function computeWorkspaceModel(snapshot: Snapshot, selectedAgentIds: string[]): WorkspaceModel {
  const agentById = new Map(snapshot.agents.map((a) => [a.id, a]));
  const skillByName = new Map(snapshot.repo.skills.map((s) => [s.name, s]));
  const locById = new Map<string, SkillLocation>();
  for (const loc of snapshot.locations) {
    locById.set(loc.id, loc);
    for (const alias of loc.aliases ?? []) locById.set(alias, loc);
  }

  const uniqueLocByKey = new Map<string, SkillLocation>();
  for (const loc of snapshot.locations) {
    if (!uniqueLocByKey.has(loc.normalizedKey)) {
      uniqueLocByKey.set(loc.normalizedKey, loc);
    }
  }
  const uniqueLocations = [...uniqueLocByKey.values()];

  const readersByKey = new Map<string, LocationReaderInfo[]>();
  const seenReaderByKey = new Map<string, Set<string>>();
  for (const agent of snapshot.agents) {
    for (const r of agent.reads) {
      const rLoc = locById.get(r.locationId);
      if (!rLoc) continue;
      const normKey = rLoc.normalizedKey;
      let seen = seenReaderByKey.get(normKey);
      if (!seen) {
        seen = new Set();
        seenReaderByKey.set(normKey, seen);
      }
      const dedupKey = `${agent.id}:${r.conditional ?? ""}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      const list = readersByKey.get(normKey) ?? [];
      list.push({
        agentId: agent.id,
        agentName: agent.name,
        conditional: r.conditional,
        shadowsShared: r.shadowsShared,
      });
      readersByKey.set(normKey, list);
    }
  }

  const unconditionalReaderIdsByKey = new Map<string, string[]>();
  for (const [key, list] of readersByKey) {
    unconditionalReaderIdsByKey.set(
      key,
      list.filter((r) => !r.conditional).map((r) => r.agentId),
    );
  }

  const entryMapByKey = new Map<string, Map<string, SkillEntry>>();
  for (const loc of uniqueLocations) {
    entryMapByKey.set(loc.normalizedKey, new Map(loc.entries.map((e) => [e.name, e])));
  }

  const targetByKey = new Map<string, DerivedTarget>();
  for (const agentId of selectedAgentIds) {
    const agent = agentById.get(agentId);
    if (!agent) continue;
    const locId = agent.writeMode === "shared" ? "shared" : agent.ownLocationId;
    const loc = locById.get(locId);
    if (!loc) continue;
    let entry = targetByKey.get(loc.normalizedKey);
    if (!entry) {
      entry = {
        key: loc.normalizedKey,
        locationIds: [loc.id],
        primaryLocationId: loc.id,
        path: loc.path,
        display: loc.display,
        viaEnv: loc.viaEnv,
        shared: loc.shared,
        demandedBy: [],
        readers: readersByKey.get(loc.normalizedKey) ?? [],
      };
      targetByKey.set(loc.normalizedKey, entry);
    } else {
      if (!entry.locationIds.includes(loc.id)) entry.locationIds.push(loc.id);
      if (loc.shared) entry.shared = true;
      if (!entry.viaEnv && loc.viaEnv) entry.viaEnv = loc.viaEnv;
    }
    if (!entry.demandedBy.includes(agent.id)) entry.demandedBy.push(agent.id);
  }
  const targets = [...targetByKey.values()];
  const targetKeySet = new Set(targets.map((t) => t.key));

  const isFreshInstall = !uniqueLocations.some((loc) =>
    loc.entries.some((e) => e.status === "managed"),
  );

  const sharedLoc = locById.get("shared");
  const sharedValidNames = new Set(
    (sharedLoc?.entries ?? [])
      .filter((e) => e.status === "managed" || e.status === "foreign-dir" || e.status === "foreign-link")
      .map((e) => e.name),
  );
  const sharedWriterPrivateKeys = new Map<string, string[]>();
  for (const agent of snapshot.agents) {
    if (agent.writeMode !== "shared") continue;
    const ownLoc = locById.get(agent.ownLocationId);
    if (!ownLoc || (sharedLoc && ownLoc.normalizedKey === sharedLoc.normalizedKey)) continue;
    const list = sharedWriterPrivateKeys.get(ownLoc.normalizedKey) ?? [];
    list.push(agent.name);
    sharedWriterPrivateKeys.set(ownLoc.normalizedKey, list);
  }

  const issues: DirectoryIssue[] = [];
  const issuesBySkill = new Map<string, DirectoryIssue[]>();
  const otherSources: OtherSourceItem[] = [];

  const pushIssue = (issue: DirectoryIssue) => {
    issues.push(issue);
    const list = issuesBySkill.get(issue.skillName) ?? [];
    list.push(issue);
    issuesBySkill.set(issue.skillName, list);
  };

  for (const loc of uniqueLocations) {
    const privHostNames = sharedWriterPrivateKeys.get(loc.normalizedKey);
    for (const entry of loc.entries) {
      const inRepo = skillByName.has(entry.name);
      const isValidSkill =
        entry.status === "managed" || entry.status === "foreign-dir" || entry.status === "foreign-link";

      if (entry.status === "broken-link") {
        pushIssue({
          id: `broken:${loc.id}:${entry.name}`,
          kind: "broken-link",
          kindLabel: "坏链接",
          tone: "warn",
          skillName: entry.name,
          locationId: loc.id,
          locationDisplay: loc.display,
          locationKey: loc.normalizedKey,
          fixLabel: "保留原入口",
          detail: "链接目标失效或与名称不符，请核对实际路径。",
        });
        if (!inRepo && entry.isRepoTarget) {
          otherSources.push({
            key: `orphan:${loc.id}:${entry.name}`,
            name: entry.name,
            locationId: loc.id,
            locationDisplay: loc.display,
            isOrphanRepoLink: true,
            isConflict: false,
            isDup: false,
            kindLabel: "指向本仓的历史失效链接（仓库已删除）",
          });
        }
        continue;
      }

      const isDupOfShared = Boolean(privHostNames && isValidSkill && sharedValidNames.has(entry.name));
      if (isDupOfShared) {
        const sharedCopy = sharedLoc?.copies.find((c) => c.name === entry.name && c.state === "synced");
        const ownCopy = loc.copies.find((c) => c.name === entry.name && c.state === "synced");
        const canSafeRemoveDup = Boolean(
          sharedCopy &&
            ownCopy &&
            (inRepo ||
              (sharedCopy.installedSource &&
                sharedCopy.installedSource === ownCopy.installedSource &&
                sharedCopy.installedArtifact &&
                sharedCopy.installedArtifact === ownCopy.installedArtifact)),
        );
        pushIssue({
          id: `dup:${loc.id}:${entry.name}`,
          kind: "duplicate-remove",
          kindLabel: "重复加载",
          tone: "info",
          skillName: entry.name,
          locationId: loc.id,
          locationDisplay: loc.display,
          locationKey: loc.normalizedKey,
          preview: canSafeRemoveDup ? ownCopy?.preview : undefined,
          fixLabel: "移除重复副本",
          detail: `${privHostNames!.join("、")} 同时读取私有目录与共享目录，会重复加载两份同名技能。`,
        });
      }

      const isForeign = entry.status === "foreign-dir" || entry.status === "foreign-link";
      if (isForeign && inRepo && !isDupOfShared) {
        pushIssue({
          id: `conflict:${loc.id}:${entry.name}`,
          kind: "conflict-takeover",
          kindLabel: "同名冲突",
          tone: "bad",
          skillName: entry.name,
          locationId: loc.id,
          locationDisplay: loc.display,
          locationKey: loc.normalizedKey,
          fixLabel: "保留原目录",
          detail: `${entry.status === "foreign-dir" ? "外来手工目录" : "外来外部链接"}，本仓安装在此位置自动跳过不覆盖。`,
        });
      }

      if (isForeign) {
        otherSources.push({
          key: `foreign:${loc.id}:${entry.name}`,
          name: entry.name,
          locationId: loc.id,
          locationDisplay: loc.display,
          isOrphanRepoLink: false,
          isConflict: inRepo,
          isDup: isDupOfShared,
          kindLabel: entry.status === "foreign-dir" ? "外来真实目录" : "外来外部链接",
        });
      }
    }
  }

  const allNames = new Set<string>([
    ...snapshot.repo.skills.map((s) => s.name),
    ...issues.map((i) => i.skillName),
    ...uniqueLocations.flatMap((loc) => loc.copies.map((c) => c.name)),
  ]);
  const statusByName: Record<string, SkillComputedStatus> = {};
  const retiredSkills: RetiredSkillItem[] = [];

  for (const name of allNames) {
    const copies = uniqueLocations.flatMap((loc) =>
      loc.copies
        .filter((c) => c.name === name)
        .map((c) => ({ ...c, locationId: loc.id, display: loc.display, normalizedKey: loc.normalizedKey })),
    );
    const copyByKey = new Map(copies.map((c) => [c.normalizedKey, c]));

    const per: PerTargetSkillState[] = targets.map((t) => {
      const entry = entryMapByKey.get(t.key)?.get(name) ?? null;
      const st = entry?.status === "managed" ? "ok" : entry?.status === "broken-link" ? "broken" : null;
      const copy = copyByKey.get(t.key);
      const canUninstall = st === "ok" && (copy ? copy.allowedActions.includes("uninstall") : true);
      const conflict = entry?.status === "foreign-dir" || entry?.status === "foreign-link";
      return {
        key: t.key,
        locationId: t.primaryLocationId,
        display: t.display,
        st,
        canUninstall,
        conflict,
        foreignEntry: conflict ? entry : null,
      };
    });

    const ok = per.filter((p) => p.st === "ok").length;
    const total = targets.length;
    const state: SkillComputedStatus["state"] =
      total > 0 && ok === total ? "installed" : ok > 0 ? "partial" : "none";

    const skillIssues = issuesBySkill.get(name) ?? [];
    const broken = skillIssues.some((i) => i.kind === "broken-link");
    const conflict = skillIssues.some((i) => i.kind === "conflict-takeover");
    const dup = skillIssues.some((i) => i.kind === "duplicate-remove");

    const elsewhere: SkillComputedStatus["elsewhere"] = [];
    const extraForeign: SkillComputedStatus["extraForeign"] = [];
    const repoReaderIds = new Set<string>();
    const foreignReaderIds = new Set<string>();

    for (const loc of uniqueLocations) {
      const entry = entryMapByKey.get(loc.normalizedKey)?.get(name);
      if (!entry) continue;
      const unconditionalReaders = unconditionalReaderIdsByKey.get(loc.normalizedKey) ?? [];

      if (entry.status === "managed") {
        for (const id of unconditionalReaders) repoReaderIds.add(id);
        if (!targetKeySet.has(loc.normalizedKey)) {
          const copy = copyByKey.get(loc.normalizedKey);
          elsewhere.push({
            key: loc.normalizedKey,
            locationId: loc.id,
            display: loc.display,
            canUninstall: copy ? copy.allowedActions.includes("uninstall") : true,
          });
        }
      } else if (entry.status === "foreign-dir" || entry.status === "foreign-link") {
        for (const id of unconditionalReaders) foreignReaderIds.add(id);
        if (!targetKeySet.has(loc.normalizedKey)) {
          extraForeign.push({
            key: loc.normalizedKey,
            locationId: loc.id,
            display: loc.display,
            dupOfShared: Boolean(sharedWriterPrivateKeys.has(loc.normalizedKey) && sharedValidNames.has(name)),
          });
        }
      }
    }

    const cleanCopies = copies.map(({ normalizedKey: _omitKey, ...rest }) => rest);
    statusByName[name] = {
      copies: cleanCopies,
      name,
      per,
      ok,
      total,
      state,
      broken,
      conflict,
      dup,
      issue: broken || conflict || dup || cleanCopies.some((c) => c.state !== "synced"),
      orphan: !skillByName.has(name),
      elsewhere,
      extraForeign,
      repoReaders: [...repoReaderIds],
      foreignReaders: [...foreignReaderIds],
      issues: skillIssues,
    };

    if (!skillByName.has(name) && cleanCopies.some((c) => c.retired)) {
      const retiredCopies = cleanCopies.filter((c) => c.retired);
      const renamedTo = retiredCopies.find((c) => c.renamedTo)?.renamedTo ?? null;
      let description: string | null = null;
      for (const loc of uniqueLocations) {
        const entry = entryMapByKey.get(loc.normalizedKey)?.get(name);
        if (entry?.description) {
          description = entry.description;
          break;
        }
      }
      retiredSkills.push({
        name,
        isOwn: retiredCopies.every((c) => c.isOwn !== false),
        renamedTo,
        description,
        copies: retiredCopies,
        hasLocalChanges: retiredCopies.some(
          (c) => c.state === "local-changed" || (c.preservedUserFiles?.length ?? 0) > 0,
        ),
        hasRemovableCopy: retiredCopies.some((c) => c.allowedActions.includes("uninstall")),
      });
    }
  }

  retiredSkills.sort((a, b) => a.name.localeCompare(b.name));

  const triageCopies: TriageCopyItem[] = [];
  const foreignEntries: TriageForeignEntry[] = [];
  let bothChanged = 0;
  let localChanged = 0;
  let sourceChanged = 0;
  let retired = 0;
  let otherDrift = 0;

  for (const loc of uniqueLocations) {
    for (const copy of loc.copies) {
      let category: TriageCopyCategory | null = null;
      if (copy.retired) {
        category = "retired";
        retired += 1;
      } else if (copy.state === "both-changed") {
        category = "both-changed";
        bothChanged += 1;
      } else if (copy.state === "local-changed") {
        category = "local-changed";
        localChanged += 1;
      } else if (
        copy.state === "source-changed" ||
        copy.state === "version-changed" ||
        copy.state === "receipt-pending"
      ) {
        category = "source-changed";
        sourceChanged += 1;
      } else if (copy.state === "source-mismatch" || copy.state === "unavailable") {
        category = "other-drift";
        otherDrift += 1;
      }
      if (category) {
        triageCopies.push({
          key: `${loc.id}:${copy.name}`,
          category,
          locationId: loc.id,
          locationDisplay: loc.display,
          locationPath: loc.path,
          copy,
        });
      }
    }

    if (loc.exists) {
      for (const e of loc.entries) {
        if (
          e.status === "foreign-link" ||
          e.status === "foreign-dir" ||
          e.status === "broken-link" ||
          e.status === "repo-link" ||
          e.status === "anomaly"
        ) {
          foreignEntries.push({
            key: `${loc.id}:${e.name}`,
            locationId: loc.id,
            locationDisplay: loc.display,
            locationPath: loc.path,
            entry: e,
          });
        }
      }
    }
  }

  const duplicateIssues = issues.filter((i) => i.kind === "duplicate-remove");
  const triageCounts: TriageCounts = {
    bothChanged,
    localChanged,
    sourceChanged,
    duplicate: duplicateIssues.length,
    foreign: foreignEntries.length,
    retired,
    otherDrift,
    total:
      bothChanged +
      localChanged +
      sourceChanged +
      duplicateIssues.length +
      foreignEntries.length +
      retired +
      otherDrift,
  };

  return {
    targets,
    uniqueLocations,
    locById,
    agentById,
    skillByName,
    readersByKey,
    unconditionalReaderIdsByKey,
    isFreshInstall,
    issues,
    duplicateIssues,
    triageCopies,
    foreignEntries,
    triageCounts,
    statusByName,
    otherSources,
    retiredSkills,
  };
}
