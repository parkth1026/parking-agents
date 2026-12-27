import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveLocationInfo, userHome } from "./agent-registry.mjs";
import { assertExpectedPreview, pinTargetDirectories, pinnedSlotId } from "./skill-confirmation.mjs";
import {
  backfillRecordedLinkPhysicalPath, changes, INSTALLER_ID, RECEIPT_FILE, createDirLink, forgetLink, hasJournal,
  installLink, installSkill, inspect, overlapsSource, recover, resolveSkillDir, retiredRecord,
} from "./skill-install-copy.mjs";
import {
  DEFAULT_INSTALL_MODE, inspectManagedLink, linkMatchesStep, planSkillTopology, slotKey, slotReceipt,
} from "./skill-install-mode.mjs";
import { pinReaders, removeManagedEntry, verifier } from "./skill-removal.mjs";
import { fileId, normalizePathForCompare, physicalPath, samePhysicalPath, slotId } from "./skill-paths.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const nameKey = (n, platform = process.platform) =>
  platform === "win32" || platform === "darwin" ? n.normalize("NFC").toLowerCase() : n.normalize("NFC");

const STALE_PREVIEW = "预览已变化，请刷新后重试";
const STORE_NOT_READY = "共享副本未就绪，未建立联接";
const READS_EDITED_COPY = "当前联接的共享副本有本地修改或已损坏，保留原联接";

/** List a skill as skipped. Kind "source" means its source is not ready, any other kind that the slot is protected. */
export function skipRow(rows, name, reason, kind = "conflict") {
  rows[kind === "source" ? "skippedSource" : "skippedConflict"].push(name);
  rows.skipped.push({ name, reason, kind });
}

/** One row set as preset and profile reports print it. */
export const projectRowSet = (rows) => ({
  key: rows.key,
  locationIds: rows.locationIds ?? [],
  path: rows.path,
  display: rows.display,
  canonicalStore: rows.canonicalStore,
  implicit: rows.implicit,
  plans: rows.plans,
  materialized: rows.materialized,
  changes: rows.changes,
  heldBack: rows.heldBack,
  created: rows.created,
  repaired: rows.repaired,
  switched: rows.switched,
  kept: rows.kept,
  removed: rows.removed,
  skippedConflict: rows.skippedConflict,
  skippedSource: rows.skippedSource,
  skipped: rows.skipped,
  ok: rows.failures.length === 0,
  error: rows.failures.join(", ") || null,
});

export function recordChanges(result, st, removing, dryRun, confirmed) {
  const preserved = st.preservedUserFiles;
  const collision = preserved.find(path => removing || st.publication.files.some(f =>
    f.path === path || f.path.startsWith(path + "/") || path.startsWith(f.path + "/")));
  if (collision) {
    skipRow(result, st.name, "保留用户文件 " + collision);
    return false;
  }
  const current = (st.installedFiles ?? []).filter(f => !preserved.includes(f.path));
  const { added, modified, missing } = changes(current, removing ? [] : st.publication.files);
  result.changes.push({ name: st.name, added, modified, removed: missing, preserved });
  if (!dryRun && missing.length && !confirmed) {
    result.heldBack.push(st.name);
    result.skipped.push({ name: st.name, reason: "待确认删除清单", kind: "held" });
    return false;
  }
  return true;
}

const emptyRows = () => ({ changes: [], heldBack: [], created: [], repaired: [], switched: [], kept: [], removed: [], skippedConflict: [], skippedSource: [],
  skipped: [], failures: [], previews: {}, restore: [], plans: [], materialized: [], bytesCopied: 0 });

const asResolved = (entry, root) =>
  entry.delegated || entry.sourceError || (typeof entry.source === "string" && Number.isInteger(entry.tier))
    ? entry : resolveSkillDir(entry.dir, { name: entry.name, root });

/** Finish what a killed run left behind, so its journal does not turn this run into a stale preview. */
function settle(paths) {
  for (const targetRoot of new Set(paths)) {
    try {
      if (hasJournal(targetRoot)) recover({ targetRoot });
    } catch {
      // A live lock or an unreadable journal is reported by the first write to this directory.
    }
  }
}

/**
 * One target directory. Without `steps` every selected skill is a plain copy.
 * `ready` (name -> null | { reason, kind }) tells fan-out links whether the shared
 * store holds their entity. `into` accumulates several passes into one row set.
 * `pins` (target -> its identity at first visit) is shared by those passes.
 */
export function copyBatch({ target, confirmed = false, all, selected, verb, dryRun, cache = new Map(), expected, root, sweepRetired, platform = process.platform,
  home = userHome(), steps = null, ready = new Map(), released = new Set(), sweepOnly = false, into = null, failedNames = new Set(), createLink = createDirLink,
  pins = new Map() }) {
  const sourceRoot = root ?? repoRoot;
  const sharedPath = resolveLocationInfo("shared", home).path;
  const isShared = samePhysicalPath(target, sharedPath);
  const isRepoEntry = (s) => {
    if (typeof s?.source === "string") return s.source.startsWith("parking-agents:");
    if (typeof s?.dir === "string" && s.dir) return resolveSkillDir(s.dir).source.startsWith("parking-agents:skills/");
    return false;
  };
  const effectiveRoot = root ?? (all.some(isRepoEntry) ? repoRoot : null);
  const result = into ?? emptyRows();
  const skip = (name, reason, kind) => skipRow(result, name, reason, kind);
  const stalePreview = (name, preview) => {
    result.previews[name] = preview;
    if (!expected || expected[name] === preview) return false;
    skip(name, STALE_PREVIEW);
    return true;
  };
  const at = name => ({ targetRoot: target, name, repoRoot: sourceRoot, sharedPath });
  const slotLink = name => inspectManagedLink(at(name));
  /** A fan-out link left as it is counts as kept only once its record can find it again. */
  const keepLink = (name, link) => {
    if (link.viaShared && !dryRun) {
      const backfill = backfillRecordedLinkPhysicalPath({ canonicalRoot: sharedPath, linkPath: join(target, name) });
      if (backfill.status === "failed") return skip(name, `旧联接登记补写物理路径失败，请勿改指目录，恢复原路径或解除占用后重试 · ${backfill.reason}`);
    }
    result.kept.push(name);
  };
  const allowRemoval = confirmed || verb === "uninstall" || !!expected;

  const pin = pins.get(target) ?? {
    id: fileId(target),
    absent: !existsSync(target),
    physical: normalizePathForCompare(physicalPath(target)),
  };
  pin.absent ??= !existsSync(target);
  pin.physical ??= normalizePathForCompare(physicalPath(target));
  pins.set(target, pin);
  /** Creating the target here, not inside a write, records which directory this batch made. */
  const claim = () => {
    if (pin.absent && !pin.id && mkdirSync(target, { recursive: true }) !== undefined) pin.id = fileId(target);
  };
  /**
   * The slot as previews show it. A directory that did not exist at first visit keeps its path form,
   * also after this batch created it; every other directory is pinned by identity.
   */
  const slotAt = name => {
    const path = join(target, name);
    return pin.absent && [null, pin.id].includes(fileId(target)) ? slotId(path, null) : slotId(path);
  };
  /** The slot a write must still find under the lock. */
  const lockSlot = name => pinnedSlotId(join(target, name), pin);

  const seenReaders = new Map();
  const readers = name => isShared ? pinReaders(seenReaders, { name, home, released }) : [];
  const removalPreview = (name, st) => ["uninstall/" + st, slotAt(name), ...readers(name)].join("|");
  /** A link to an edited shared copy is how this host reads those edits; pointing it elsewhere would drop them silently. */
  const readsEditedCopy = (name, link) => {
    if (!link.viaShared) return false;
    const st = inspect(sharedPath, name, null, cache, { root: sourceRoot });
    return st.kind === "busy" || (st.kind === "managed" && (st.localChanged || st.preservedUserFiles.length > 0));
  };
  const applyRemoval = (name, opts = {}) => {
    const res = removeManagedEntry({
      targetRoot: target,
      name,
      root: opts.root ?? sourceRoot,
      home,
      dryRun,
      cache,
      released,
      expectedSlot: lockSlot(name),
      expectedReaders: () => seenReaders.get(name) ?? new Set(),
      checkPreview: ({ kind, link, status }) =>
        !stalePreview(name, removalPreview(name, kind === "link" ? `${link.state}/${link.linkTarget}` : status.preview)),
      checkChanges: (st) => recordChanges(result, st, true, dryRun, allowRemoval),
      ...opts,
    });
    result.materialized.push(...res.materialized);
    if (res.outcome === "removed") {
      result.removed.push(name);
      if (res.restore) result.restore.push(res.restore);
    } else if (
      (res.outcome === "skipped" && res.reason) ||
      (res.outcome === "stale" && !result.skippedConflict.includes(name))
    ) {
      skip(name, res.reason || STALE_PREVIEW);
    }
  };

  const copyOne = (entry, { step = null, fallback = false }) => {
    const { name } = entry;
    const link = slotLink(name);
    const skill = asResolved(entry, sourceRoot);
    // A plain copy install meets a fan-out link to the same source: the host already reads it.
    if (link && !step && link.healthy && link.canonicalSource && link.canonicalSource === skill.source) return keepLink(name, link);
    const replaceLink = Boolean(step && link?.owned);
    const slot = slotAt(name);
    if (replaceLink && readsEditedCopy(name, link)) {
      result.previews[name] = `${step.installMode}|${step.kind}|skip|link/${link.linkTarget}|${slot}`;
      return skip(name, READS_EDITED_COPY);
    }
    const st = inspect(target, name, skill, cache, { root: sourceRoot });
    const mode = st.kind === "absent" ? "install" : st.state === "version-changed" ? "refresh" : "update";
    if (!fallback) {
      const prefix = step ? `${step.installMode}|${step.kind}|` : "";
      if (stalePreview(name, prefix + `${mode}/${st.preview}|${slot}`)) return;
    }
    if (st.state === "synced") {
      result.kept.push(name);
      return;
    }
    if (replaceLink ? st.publication.error : !st.allowedActions.includes(mode)) {
      const isSourceErr = Boolean(st.publication?.error) && (replaceLink || st.kind !== "foreign") && !st.sourceMismatch;
      skip(name, st.publication.error || st.error || st.foreignReason || st.state, isSourceErr ? "source" : "conflict");
      return;
    }
    if (!recordChanges(result, st, false, dryRun, allowRemoval)) return;
    if (!dryRun) {
      claim();
      const opts = { name, targetRoot: target, skill, root: sourceRoot, expectedPreview: st.preview, expectedSlot: lockSlot(name) };
      const row = replaceLink
        ? installSkill({ ...opts, mode: "switch", verifyLink: verifier(at(name), opts.expectedSlot) })
        : installSkill({ ...opts, mode });
      if (["blocked", "deferred"].includes(row.action)) {
        skip(name, row.reasons.join(", "));
        return;
      }
      if (replaceLink && link.viaShared) forgetLink({ canonicalRoot: sharedPath, linkPath: join(target, name) });
      if (!row.receiptOnly)
        result.bytesCopied += st.publication.files.reduce((n, f) => n + f.size, 0);
    }
    result[mode === "install" ? "created" : "repaired"].push(name);
    if (replaceLink) result.switched.push(name);
  };

  const linkOne = (entry, step) => {
    const { name } = entry;
    const path = join(target, name);
    const skill = asResolved(entry, sourceRoot);
    const link = slotLink(name);
    const st = !link && lstatSync(path, { throwIfNoEntry: false }) ? inspect(target, name, skill, cache, { root: sourceRoot }) : null;
    const storeProblem = step.kind === "fanout-link" ? ready.get(name) ?? null : null;
    let held = null;
    let kept = false;
    if (overlapsSource(target, skill)) held = { reason: "source and installation overlap" };
    else if (link && !link.owned) held = { reason: link.reason };
    else if (link && linkMatchesStep(link, step)) {
      kept = link.healthy || !storeProblem;
      if (!kept) held = storeProblem;
    } else if (link && readsEditedCopy(name, link)) held = { reason: READS_EDITED_COPY };
    else if (st && (st.kind !== "managed" || st.localChanged || st.preservedUserFiles.length || st.busy.length || st.error || st.sourceMismatch))
      held = { reason: st.error || st.foreignReason || (st.preservedUserFiles.length && "保留用户文件 " + st.preservedUserFiles.join(", ")) || st.state };
    else held = storeProblem;
    const action = held ? "skip" : kept ? "keep" : link || st ? "replace" : "install";
    // Not link.state: installing the shared copy first turns a broken fan-out link healthy within the same run.
    const entryState = link ? `link/${link.linkTarget}` : st?.preview ?? "absent";
    const slot = slotAt(name);
    const preview = [step.installMode, step.kind, step.destination, action, entryState, slot, ...(action === "replace" ? readers(name) : [])].join("|");
    if (held) {
      result.previews[name] = preview;
      return skip(name, held.reason, held.kind);
    }
    if (stalePreview(name, preview)) return;
    if (kept) return keepLink(name, link);
    if (st?.publication.files && !recordChanges(result, st, false, dryRun, allowRemoval)) return;
    if (!dryRun) {
      claim();
      const expectedSlot = lockSlot(name);
      const current = link ? { kind: "link", link: link.linkTarget, verify: verifier(at(name), expectedSlot) }
        : st ? { kind: "copy", preview: st.preview, skill } : { kind: "absent" };
      const row = installLink({ targetRoot: target, name, destination: step.destination, current, createLink, root: sourceRoot,
        canonicalRoot: step.kind === "fanout-link" ? sharedPath : null, expectedSlot });
      if (row.action === "unsupported") {
        const plan = result.plans.find(p => p.name === name);
        Object.assign(plan, { kind: "copy-fallback", destination: null, effectiveMode: "copy", fallbackReason: `系统拒绝建立联接，改用单目录副本 · ${row.reasons.join(", ")}` });
        return copyOne(entry, { step, fallback: true });
      }
      if (row.action !== "linked") return skip(name, row.reasons.join(", "));
      if (link?.viaShared && step.kind !== "fanout-link") forgetLink({ canonicalRoot: sharedPath, linkPath: path });
    }
    result[action === "install" ? "created" : "repaired"].push(name);
    if (action === "replace" && ((!link && st) || (link && Boolean(link.viaShared) !== (step.kind === "fanout-link")))) {
      result.switched.push(name);
    }
  };

  const names = new Set(selected);
  const allNames = new Set(all.map(s => nameKey(s.name, platform)));
  const collisions = new Set();
  const unique = new Set();
  for (const { name } of all) {
    const key = nameKey(name, platform);
    if (unique.has(key)) collisions.add(key);
    unique.add(key);
  }
  for (const entry of all) {
    const { name } = entry;
    const removing = verb === "uninstall" || !names.has(name);
    if (!names.has(name) && verb !== "sync-set") continue;
    if (sweepOnly && !removing) continue;
    if (collisions.has(nameKey(name, platform))) {
      if (names.has(name)) {
        failedNames.add(name);
        result.failures.push("技能安装名冲突 " + name);
      }
      continue;
    }
    try {
      if (removing && !lstatSync(join(target, name), { throwIfNoEntry: false })) continue;
      const step = removing ? null : steps?.get(name) ?? null;
      if (step) {
        const { kind, destination, effectiveMode, fallbackReason } = step;
        result.plans.push({ name, kind, destination, effectiveMode, fallbackReason });
      }
      if (step?.destination) linkOne(entry, step);
      else if (removing) applyRemoval(name, { skill: () => asResolved(entry, sourceRoot), dir: entry.dir });
      else copyOne(entry, { step });
    } catch (err) {
      failedNames.add(name);
      result.failures.push(name + ": " + err.message);
    }
  }
  if (effectiveRoot && (verb === "sync-set" || verb === "uninstall") && existsSync(target)) {
    const sweep = sweepRetired ?? (verb === "sync-set" || (verb === "uninstall" && all.length > 0 && all.every(s => names.has(s.name))));
    for (const e of readdirSync(target, { withFileTypes: true })) {
      if (allNames.has(nameKey(e.name, platform)) || e.name.startsWith(".") || e.name.startsWith("_")) continue;
      if (lstatSync(join(target, e.name), { throwIfNoEntry: false })?.isSymbolicLink()) {
        try {
          applyRemoval(e.name, {
            root: effectiveRoot,
            expectedSource: (_src, { kind, link }) =>
              kind === "link" &&
              link.owned &&
              (names.has(e.name) ||
                (sweep && (link.state === "broken-managed-link" || Boolean(link.canonicalSource && retiredRecord(link.canonicalSource, e.name, effectiveRoot))))),
          });
        } catch (err) { result.failures.push(e.name + ": " + err.message); }
        continue;
      }
      if (!e.isDirectory()) continue;
      let rec = null;
      let isAdoptedLocal = false;
      let isExternalManaged = false;
      try {
        const receipt = JSON.parse(readFileSync(join(target, e.name, RECEIPT_FILE), "utf8"));
        if (receipt.installer !== INSTALLER_ID) continue;
        isAdoptedLocal = typeof receipt.source === "string" && receipt.source.startsWith("local:") && receipt.sourceRef === "adopted";
        isExternalManaged = typeof receipt.source === "string" && receipt.source.startsWith("external:");
        const isStandalone = isAdoptedLocal || isExternalManaged;
        rec = isStandalone ? null : retiredRecord(receipt.source, e.name, effectiveRoot);
        if (!rec && !(isStandalone && verb === "uninstall" && !sweep && names.has(e.name))) continue;
      } catch { continue; }
      if (!(sweep || names.has(e.name))) continue;
      if (rec && verb === "sync-set" && rec.renamedTo && names.has(rec.renamedTo)) {
        const inPlace = () => existsSync(join(target, rec.renamedTo, RECEIPT_FILE)) || slotLink(rec.renamedTo)?.healthy;
        const replacementMissing = result.skippedConflict.includes(rec.renamedTo) || result.skippedSource.includes(rec.renamedTo) || failedNames.has(rec.renamedTo) ||
          (!dryRun && !inPlace());
        if (replacementMissing) {
          skip(e.name, `替代技能 ${rec.renamedTo} 未就绪，保留旧副本`);
          continue;
        }
      }
      try {
        applyRemoval(e.name, { root: effectiveRoot });
      } catch (err) { result.failures.push(e.name + ": " + err.message); }
    }
  }
  return result;
}

const sharedTarget = (home) => {
  const info = resolveLocationInfo("shared", home);
  return { key: info.normalizedKey, locationIds: [info.id], path: info.path, display: info.display, viaEnv: info.viaEnv, shared: true, demandedBy: [] };
};

/**
 * Collapse targets that are the same directory on disk (a host dir may itself be a
 * junction), otherwise a fan-out link could be aimed at its own slot.
 */
function distinctTargets(targets, shared) {
  const out = [];
  for (const t of targets) {
    const twin = out.find(o => samePhysicalPath(o.path, t.path));
    if (twin) {
      twin.locationIds = [...new Set([...(twin.locationIds ?? []), ...(t.locationIds ?? [])])];
      twin.demandedBy = [...new Set([...(twin.demandedBy ?? []), ...(t.demandedBy ?? [])])];
    } else {
      out.push(samePhysicalPath(t.path, shared.path) ? { ...t, key: shared.key, path: shared.path } : { ...t });
    }
  }
  return out;
}

const sharedLast = (targets, shared) => [...targets].sort((a, b) => Number(a.key === shared.key) - Number(b.key === shared.key));

function isManagedSlot(targetRoot, name, root, sharedPath) {
  const link = inspectManagedLink({ targetRoot, name, repoRoot: root, sharedPath });
  return link ? link.healthy : Boolean(slotReceipt(targetRoot, name));
}

/** Resolve targets and disk facts into the plan installBatch executes. */
export function resolveTopology({ installMode = DEFAULT_INSTALL_MODE, targets, all, selected, root = repoRoot, home = userHome(), fillMissing = false }) {
  const shared = sharedTarget(home);
  const distinct = distinctTargets(targets, shared);
  const names = new Set(selected);
  const filled = new Set();
  if (fillMissing) {
    for (const t of new Map([...distinct, shared].map(t => [t.key, t])).values())
      for (const name of names) if (isManagedSlot(t.path, name, root, shared.path)) filled.add(slotKey(t.key, name));
  }
  const topology = planSkillTopology({ installMode, skills: all.filter(s => names.has(s.name)), targets: distinct, shared, repoRoot: root, filled });
  return { topology, shared, names };
}

/**
 * Whether `<shared>/<name>` can carry a new fan-out link although this run does not write it:
 * a real copy from the same source that still matches its receipt. Null means it can.
 */
function storeProblem({ name, skill, sharedPath, display, root, cache }) {
  const not = why => ({ reason: `${STORE_NOT_READY} · ${why}，请先安装或修复 ${display} 中的 ${name}`, kind: "conflict" });
  const entry = lstatSync(join(sharedPath, name), { throwIfNoEntry: false });
  if (!entry) return not("共享目录中没有该技能");
  if (entry.isSymbolicLink()) return not("共享目录中是联接，不是副本");
  const st = inspect(sharedPath, name, skill, cache, { root });
  if (st.kind !== "managed") return not("共享目录中的条目没有有效回执");
  if (st.sourceMismatch) return not(`共享副本来自 ${st.receipt.source}`);
  if (st.localChanged || st.busy.length || st.error) return not("共享副本有本地修改、缺少文件或正被占用");
  return null;
}

/** What a confirmed preview must pin: mode, every planned entry and its destination. */
export const describeTopology = ({ installMode, targets }) =>
  [installMode, targets.map(t => [t.key, [...t.steps.values()].map(s => [s.name, s.kind, s.destination])])];

/**
 * Install or sync a selection across several targets in one topology.
 * `expected` maps target key -> previews from the confirmed dry run.
 * `onlyKeys` limits which targets are written; the plan still covers the whole selection, so
 * retrying one failed host keeps its role instead of turning it into a single-target copy.
 * Returns one row set per target, including a shared store the plan had to add.
 */
export function installBatch({ installMode = DEFAULT_INSTALL_MODE, targets, all, selected, verb = "install", dryRun = false, cache = new Map(),
  root = repoRoot, home = userHome(), expected, onlyKeys = null, confirmed = false, fillMissing = false, platform, createLink, pins = new Map(),
  topology: preResolvedTopology = null }) {
  const { topology, shared, names } = preResolvedTopology
    ? { topology: preResolvedTopology, shared: sharedTarget(home), names: new Set(selected) }
    : resolveTopology({ installMode, targets, all, selected, root, home, fillMissing });
  for (const [path, pin] of pinTargetDirectories(topology.targets)) {
    if (!pins.has(path)) pins.set(path, pin);
  }
  const ready = new Map();
  const released = new Set();
  const common = { all, dryRun, cache, root, home, confirmed, platform, createLink, released, ready, pins };
  const rowsByKey = new Map();
  const context = (t) => ({ ...common, target: t.path, expected: expected ? expected[t.key] ?? {} : undefined });
  const active = topology.targets.filter(t => !onlyKeys || onlyKeys.has(t.key));
  const store = topology.targets.find(t => t.key === shared.key);
  if (!dryRun && !expected && !confirmed) settle([shared.path, ...active.map(t => t.path)]);
  for (const name of new Set(active.flatMap(t => [...t.steps.values()].filter(s => s.kind === "fanout-link").map(s => s.name)))) {
    if (active.includes(store) && store.steps.has(name)) continue;
    const skill = asResolved(all.find(s => s.name === name), root);
    const problem = storeProblem({ name, skill, sharedPath: shared.path, display: shared.display, root, cache });
    if (problem) ready.set(name, problem);
  }
  for (const t of active) {
    const failedNames = new Set();
    const rows = copyBatch({ ...context(t), selected: [...t.steps.keys()], steps: t.steps, verb: "install", failedNames });
    rowsByKey.set(t.key, { rows, failedNames });
    if (t.key !== shared.key) continue;
    for (const { name, kind } of t.steps.values()) {
      if (kind !== "canonical-copy" || [rows.created, rows.repaired, rows.kept].some(list => list.includes(name))) continue;
      const why = rows.skipped.find(s => s.name === name);
      ready.set(name, { reason: `${STORE_NOT_READY}${why ? ` · ${why.reason}` : ""}`, kind: why?.kind === "source" ? "source" : "conflict" });
    }
  }
  if (verb === "sync-set") {
    for (const t of sharedLast(active.filter(t => !t.implicit), shared)) {
      const { rows, failedNames } = rowsByKey.get(t.key);
      copyBatch({ ...context(t), selected: [...names], verb, sweepOnly: true, sweepRetired: true, into: rows, failedNames });
    }
  }
  return active
    .filter(t => t.steps.size || verb === "sync-set" || !fillMissing)
    .map(({ steps: _steps, ...t }) => ({ ...t, installMode, ...rowsByKey.get(t.key).rows }));
}

/**
 * Uninstall across targets: private links go first, so the shared entity is only detached from hosts outside the scope.
 * With `expected` the whole batch is previewed again first, readers outside the scope included, and any
 * difference refuses all of it (409) before the first write.
 */
export function uninstallBatch(options) {
  const { targets, all, selected, dryRun = false, cache = new Map(), root = repoRoot, home = userHome(), expected, sweepRetired, platform,
    pins = new Map() } = options;
  const shared = sharedTarget(home);
  const distinct = distinctTargets(targets, shared);
  for (const [path, pin] of pinTargetDirectories(distinct)) {
    if (!pins.has(path)) pins.set(path, pin);
  }
  if (!dryRun) {
    if (expected) {
      const current = uninstallBatch({ ...options, dryRun: true, cache: new Map(), expected: undefined, pins });
      assertExpectedPreview(Object.fromEntries(current.map(t => [t.key, t.previews])), expected);
    } else settle(distinct.map(t => t.path));
  }
  const released = new Set();
  const rowsByKey = new Map();
  for (const t of sharedLast(distinct, shared)) {
    rowsByKey.set(t.key, copyBatch({ target: t.path, all, selected, verb: "uninstall", dryRun, cache, root, home, released, sweepRetired, platform,
      pins, expected: expected ? expected[t.key] ?? {} : undefined }));
  }
  return distinct.map(t => ({ ...t, ...rowsByKey.get(t.key) }));
}
