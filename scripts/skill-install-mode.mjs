/**
 * Install modes, topology planning and managed-link classification.
 *
 * Data shapes
 *   InstallMode  "link" | "copy"
 *   Step { name, targetKey, kind, destination, installMode, effectiveMode, fallbackReason }
 *     kind "repo-link"       host dir links straight to <repoRoot>/skills/.../<name>
 *          "canonical-copy"  receipt-backed copy written by skill-install-copy.mjs
 *          "independent-copy" the same, but one per host because the skill cannot run through a link
 *          "fanout-link"     host dir links to <shared>/<name>
 *          "copy-fallback"   reported when the OS refused to create a planned link
 *   ManagedLink { state, owned, healthy, viaShared, linkTarget, target, resolvedTarget, reason, canonicalSource, canonicalReceipt }
 *     state "linked-repo" | "linked-canonical" | "broken-managed-link" | "foreign-link"
 *     owned gates every mutation: only an owned link may be replaced or removed.
 *
 * Links carry no receipt. Ownership is derived from where the link physically leads, so a
 * link and the claim about it can never disagree. Writing links is in skill-install-copy.mjs,
 * next to the lock and the journal.
 */

import { existsSync, lstatSync, readFileSync, readlinkSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { readReceipt } from "./skill-install-copy.mjs";
import {
  expectedRepoInstallName, isInside, isReadableRegularFile, nearestRealAncestor, realOrNull, resolveStoredLinkTarget, sameEntry, samePhysicalPath,
} from "./skill-paths.mjs";

export const INSTALL_MODES = ["link", "copy"];
export const DEFAULT_INSTALL_MODE = "link";

export function assertInstallMode(value) {
  if (INSTALL_MODES.includes(value)) return value;
  throw Object.assign(new Error(`非法安装模式 '${String(value)}'（可选: ${INSTALL_MODES.join(", ")}）`), {
    status: 400, code: "bad_request",
  });
}

/** Fold one CLI flag into the mode chosen so far; `--link --copy` is a contradiction, not a last-wins. */
export function combineInstallModeFlag(current, value) {
  assertInstallMode(value);
  if (current && current !== value) throw new Error(`安装模式冲突: 不能同时指定 ${current} 与 ${value}`);
  return value;
}

// --- managed links ---------------------------------------------------------------

function skillDirProblem(dir) {
  const st = statSync(dir, { throwIfNoEntry: false });
  if (!st) return "dangling-target";
  if (!st.isDirectory()) return "target-not-directory";
  return isReadableRegularFile(join(dir, "SKILL.md")) ? null : "missing-skill-md";
}

/** Receipt of the copy in a slot; null for anything but a real directory, because reading below a loose file throws ENOTDIR. */
export function slotReceipt(targetRoot, name) {
  const dir = join(targetRoot, name);
  return lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() ? readReceipt(dir, targetRoot, name) : null;
}

/**
 * Classify the link at `<root>/<name>`; null when the slot is absent or a real entry.
 *
 * Ownership needs proof of where the link really leads, not of how its text looks:
 *   existing target  physically inside the repo's skills/ and named `name`, or the entry `<shared>/<name>` we manage
 *   dead target      nearest existing ancestor physically inside one of those roots, with no dead link on the way
 * Anything else is foreign and is never replaced or removed.
 */
export function inspectManagedLink({ targetRoot, name, repoRoot, sharedPath }) {
  const linkPath = join(targetRoot, name);
  if (!lstatSync(linkPath, { throwIfNoEntry: false })?.isSymbolicLink()) return null;
  const linkTarget = readlinkSync(linkPath);
  const target = resolveStoredLinkTarget(linkPath, linkTarget);
  const resolvedTarget = realOrNull(target);
  const problem = skillDirProblem(target);
  const link = {
    state: "foreign-link", owned: false, healthy: false, viaShared: false,
    linkTarget, target, resolvedTarget, reason: problem ?? "link/junction", canonicalSource: null, canonicalReceipt: null,
  };
  const broken = (reason, owned = true) => ({ ...link, state: "broken-managed-link", owned, reason });

  const canonical = join(sharedPath, name);
  if (!sameEntry(linkPath, canonical) && sameEntry(target, canonical)) {
    link.viaShared = true;
    if (!realOrNull(sharedPath)) return link;
    if (!lstatSync(canonical, { throwIfNoEntry: false })) return broken("dangling-target");
    const upstream = inspectManagedLink({ targetRoot: sharedPath, name, repoRoot, sharedPath });
    const receipt = upstream ? null : slotReceipt(sharedPath, name);
    link.canonicalReceipt = receipt;
    if (!receipt && !upstream?.owned) return link;
    if (problem || (upstream && !upstream.healthy)) return broken(problem ?? upstream.reason);
    return { ...link, state: "linked-canonical", owned: true, healthy: true, reason: null, canonicalSource: receipt?.source ?? null };
  }

  const skillsRoot = realOrNull(join(repoRoot, "skills"));
  const anchor = resolvedTarget ?? nearestRealAncestor(target);
  if (skillsRoot && anchor && (isInside(anchor, skillsRoot) || (!resolvedTarget && samePhysicalPath(anchor, skillsRoot)))) {
    if (!resolvedTarget) return broken("dangling-target");
    if (expectedRepoInstallName(resolvedTarget) !== name) return broken("mismatched-repo-skill", false);
    if (problem) return broken(problem);
    return { ...link, state: "linked-repo", owned: true, healthy: true, reason: null };
  }
  // A dead link to some other shared entry is worth reporting but was not written for this name.
  if (problem === "dangling-target" && anchor && realOrNull(sharedPath) && samePhysicalPath(anchor, sharedPath)) return broken(problem, false);
  return link;
}

/** Whether an owned link already realises the step, so a repeat install writes nothing. */
export function linkMatchesStep(link, step) {
  if (sameEntry(link.target, step.destination)) return true;
  return step.kind === "repo-link" && !link.viaShared && link.resolvedTarget !== null && samePhysicalPath(link.resolvedTarget, step.destination);
}

// --- topology --------------------------------------------------------------------

/**
 * Skills whose own scripts break when started through a directory link. They are installed as an
 * independent copy in every host directory, in both modes.
 */
export const LINK_UNSUPPORTED_SKILLS = new Map([
  ["anti-ai-writing-kit-zh",
    "第三方入口 scripts/print-customization.mjs 按字符串比对 import.meta.url 与 process.argv[1]，经目录联接调用会静默退出 0"],
]);

/**
 * Whether `skills/` is a checkout that stays where it is. A share bundle or an exported snapshot
 * may be moved or deleted after installing, which would leave every host link dangling.
 */
export function isLiveDevRepoRoot(repoRoot) {
  if (!existsSync(join(repoRoot, ".git"))) return false;
  const release = join(repoRoot, "config", "public-release.json");
  return !existsSync(release) || JSON.parse(readFileSync(release, "utf8")).publicBundle !== true;
}

const isInTreeSkill = (skill, repoRoot) =>
  skill.tier !== 1 && typeof skill.dir === "string" && isInside(skill.dir, join(repoRoot, "skills"));

/** Whether the chosen mode decides how this skill is stored; other skills are copies either way. */
const followsInstallMode = (skill, repoRoot) => !LINK_UNSUPPORTED_SKILLS.has(skill.name) && isInTreeSkill(skill, repoRoot);

/**
 * The one mode every installed skill that follows a mode is stored in, "mixed", or null when none is installed.
 *   skills  repo skills in the shape of discoverSkills; roots  existing host skill directories
 */
export function detectInstallMode({ skills, roots, repoRoot, sharedPath }) {
  const found = new Set();
  for (const skill of skills) {
    if (!followsInstallMode(skill, repoRoot)) continue;
    for (const targetRoot of roots) {
      const link = inspectManagedLink({ targetRoot, name: skill.name, repoRoot, sharedPath });
      if (link) {
        if (link.owned && !link.viaShared) found.add("link");
      } else if (slotReceipt(targetRoot, skill.name)?.source.startsWith("parking-agents:")) found.add("copy");
    }
  }
  return found.size > 1 ? "mixed" : [...found][0] ?? null;
}

export const slotKey = (targetKey, name) => `${targetKey}\0${name}`;

/**
 * Pure planner: which entry each target gets for each skill. It writes nothing.
 *   targets   physically distinct selected locations [{ key, path, ... }]
 *   shared    the ~/.agents/skills location in the same shape
 *   liveRepo  see isLiveDevRepoRoot
 *   filled    Set of slotKey(targetKey, name) that must be left as they are
 * Returned targets put the shared store first, because fan-out links depend on it.
 */
export function planSkillTopology({ installMode = DEFAULT_INSTALL_MODE, skills, targets, shared, repoRoot,
  liveRepo = isLiveDevRepoRoot(repoRoot), filled = new Set() }) {
  assertInstallMode(installMode);
  const rows = new Map(targets.map(t => [t.key, { ...t, canonicalStore: false, implicit: false, steps: new Map() }]));
  const plan = [];
  for (const skill of skills) {
    const unsupported = LINK_UNSUPPORTED_SKILLS.get(skill.name);
    const linked = installMode === "link" && liveRepo && followsInstallMode(skill, repoRoot);
    const effectiveMode = linked ? "link" : "copy";
    const stored = targets.length > 1 ? "改用共享副本加联接" : "改用单目录副本";
    let fallbackReason = null;
    if (unsupported) fallbackReason = `不支持目录联接，每个目录各写一份独立副本 · ${unsupported}`;
    else if (installMode === "link" && !linked) {
      fallbackReason = isInTreeSkill(skill, repoRoot)
        ? `当前仓库是分发包或没有 .git 的导出目录，移动后直链会失效，${stored}`
        : `来源不在仓库 skills/ 工作目录，${stored}`;
    }
    const base = { name: skill.name, installMode, effectiveMode, fallbackReason };
    const steps = [];
    const add = (target, kind, destination) => {
      if (filled.has(slotKey(target.key, skill.name))) return;
      const step = { ...base, targetKey: target.key, kind, destination };
      rows.get(target.key).steps.set(skill.name, step);
      steps.push(step);
    };
    if (unsupported) {
      for (const t of targets) add(t, "independent-copy", null);
    } else if (linked) {
      for (const t of targets) add(t, "repo-link", resolve(skill.dir));
    } else if (targets.length === 1) {
      add(targets[0], "canonical-copy", null);
    } else if (targets.some(t => !filled.has(slotKey(t.key, skill.name)))) {
      if (!rows.has(shared.key)) rows.set(shared.key, { ...shared, implicit: true, steps: new Map() });
      const store = rows.get(shared.key);
      store.canonicalStore = true;
      add(store, "canonical-copy", null);
      for (const t of targets) if (t.key !== shared.key) add(t, "fanout-link", join(shared.path, skill.name));
    }
    plan.push({ ...base, steps });
  }
  const ordered = [...rows.values()].sort((a, b) => Number(b.key === shared.key) - Number(a.key === shared.key));
  return { installMode, skills: plan, targets: ordered };
}
