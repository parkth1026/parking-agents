import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { resolveLocationInfo, userHome } from "./agent-registry.mjs";
import {
  backfillRecordedLinkPhysicalPath, changes, INSTALLER_ID, RECEIPT_FILE, checkTarget, createDirLink, findDependentLinks, forgetLink, hasJournal,
  holdLock, installLink, installSkill, inspect, materializeLink, overlapsSource, recover, removeLink as unlinkEntry, resolveSkillDir,
  retiredRecord, uninstallSkill,
} from "./skill-install-copy.mjs";
import {
  DEFAULT_INSTALL_MODE, inspectManagedLink, linkMatchesStep, planSkillTopology, slotKey, slotReceipt,
} from "./skill-install-mode.mjs";
import { fileId, samePhysicalPath, slotId } from "./skill-paths.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const nameKey = (n, platform = process.platform) =>
  platform === "win32" || platform === "darwin" ? n.normalize("NFC").toLowerCase() : n.normalize("NFC");

const STALE_PREVIEW = "预览已变化，请刷新后重试";
const STORE_NOT_READY = "共享副本未就绪，未建立联接";
const READS_EDITED_COPY = "当前联接的共享副本有本地修改或已损坏，保留原联接";

export function summarizeTargets(targets) {
  const completed = targets.reduce((n, t) => n + t.created.length + t.repaired.length + t.removed.length, 0);
  const heldBack = targets.reduce((n, t) => n + t.heldBack.length, 0);
  return { completed, heldBack };
}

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

const emptyRows = () => ({ changes: [], heldBack: [], created: [], repaired: [], kept: [], removed: [], skippedConflict: [], skippedSource: [],
  skipped: [], failures: [], previews: {}, restore: [], plans: [], materialized: [], bytesCopied: 0 });

const asResolved = (entry, root) =>
  entry.delegated || entry.sourceError || (typeof entry.source === "string" && Number.isInteger(entry.tier))
    ? entry : resolveSkillDir(entry.dir, { name: entry.name, root });

/**
 * `slot` is the slotId confirmed when the link was checked. A directory retargeted or replaced since
 * then fails, so the slot is never derived again from the path at removal time.
 */
export const verifier = (at, slot) => () =>
  slotId(join(at.targetRoot, at.name)) === slot && Boolean(inspectManagedLink(at)?.owned);

/** Remove a link this installer owns, through the lock of its directory, and drop its record. */
export function removeOwnedLink({ targetRoot, name, link, root = repoRoot, home = userHome(), slot }) {
  const sharedPath = resolveLocationInfo("shared", home).path;
  const row = unlinkEntry({ targetRoot, name, link: link.linkTarget, verify: verifier({ targetRoot, name, repoRoot: root, sharedPath }, slot) });
  if (row.action === "removed" && link.viaShared) forgetLink({ canonicalRoot: sharedPath, linkPath: join(targetRoot, name) });
  return row;
}

/**
 * Run a check-then-remove of `<shared>/<name>` as one step. A live lock on the shared directory
 * throws before any host is touched.
 */
export function withSharedEntry({ name, home = userHome(), dryRun = false }, fn) {
  const sharedPath = resolveLocationInfo("shared", home).path;
  return dryRun || !existsSync(sharedPath) ? fn() : holdLock({ targetRoot: sharedPath, name }, fn);
}

/**
 * Other host entries that read the shared copy of `name`. `released` holds the slots this operation
 * removes itself, which matters for a dry run where they are still on disk.
 */
export function findSharedReaders({ name, home = userHome(), released = new Set() }) {
  const { links, unreachable } = findDependentLinks({ targetRoot: resolveLocationInfo("shared", home).path, name, home });
  const outside = row => !released.has(slotId(row.linkPath));
  return { links: links.filter(outside), unreachable: unreachable.filter(outside) };
}

/** What a confirmation has to pin about those readers: which physical slots, and where each link leads now. */
export const describeReaders = ({ links, unreachable }) =>
  [...links.map(l => `${slotId(l.linkPath)}|${l.linkPath}>${l.linkTarget}`), ...unreachable.map(u => `${slotId(u.linkPath)}|${u.linkPath}?`)];

/** Describe the readers of the shared copy for a preview, and keep their slots in `pins` (name -> Set) for the detach that follows it. */
export function pinReaders(pins, { name, home, released }) {
  const found = findSharedReaders({ name, home, released });
  pins.set(name, new Set(found.links.map(l => l.slot)));
  return describeReaders(found);
}

/**
 * Must run before `<shared>/<name>` disappears: every host still linked to it gets the entity itself.
 * The shared directory stays locked, and all affected directories are checked before the first one is
 * changed. If one fails later on, the result still names those already converted and `blocked` keeps
 * the shared copy, so a retry is safe. Call it and the removal inside one withSharedEntry.
 * `expected` holds the reader slots the caller confirmed; any other slot refuses before the first write.
 */
export function detachFanoutLinks({ name, home = userHome(), root = repoRoot, dryRun = false, released = new Set(), expected = null }) {
  return withSharedEntry({ name, home, dryRun }, () => {
    const sharedPath = resolveLocationInfo("shared", home).path;
    const { links, unreachable } = findSharedReaders({ name, home, released });
    const materialized = [];
    const stop = (row, reason) => ({ materialized, blocked: `${row.display} 仍联接此共享副本，未能转为独立安装 · ${reason}` });
    if (unreachable.length) {
      const [row] = unreachable;
      return stop(row, row.pending ? row.reason : `目录当前不可读 (${row.reason})`);
    }
    const moved = expected && links.find(row => !expected.has(row.slot));
    if (moved) return stop(moved, "确认后联接位置已变化，请重新预览");
    const store = inspectManagedLink({ targetRoot: sharedPath, name, repoRoot: root, sharedPath });
    if (!dryRun) {
      for (const row of links) {
        const ready = checkTarget({ targetRoot: row.targetRoot, name });
        if (ready.action !== "ready") return stop(row, ready.reasons.join(", "));
      }
    }
    for (const row of links) {
      const { linkPath, targetRoot, linkTarget, display, slot } = row;
      if (!dryRun) {
        const verify = verifier({ targetRoot, name, repoRoot: root, sharedPath }, slot);
        let done;
        try {
          done = store
            ? installLink({ targetRoot, name, destination: store.resolvedTarget, current: { kind: "link", link: linkTarget, verify }, root, expectedSlot: slot })
            : materializeLink({ targetRoot, name, link: linkTarget, fromRoot: sharedPath, verify, root });
        } catch (err) {
          return stop(row, err.message);
        }
        if (!["linked", "materialized"].includes(done.action)) return stop(row, done.reasons.join(", "));
        forgetLink({ canonicalRoot: sharedPath, linkPath });
      }
      materialized.push({ name, path: linkPath, display, linkTarget, becomes: store ? "repo-link" : "independent-copy" });
    }
    return { materialized, blocked: null };
  });
}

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

/** Refuse a confirmation that no longer describes the disk, before anything is written. */
export function assertSamePreviews(current, expected) {
  const filled = previews => Object.fromEntries(Object.entries(previews ?? {}).filter(([, rows]) => Object.keys(rows).length));
  if (!isDeepStrictEqual(filled(current), filled(expected)))
    throw Object.assign(new Error("预览已变化，请重新预览"), { status: 409, code: "preview_changed" });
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

  const pin = pins.get(target) ?? { id: fileId(target) };
  pin.absent ??= pin.id === null;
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
  const lockSlot = name => slotId(join(target, name), pin.id);

  const seenReaders = new Map();
  /** Removing the shared entity: hosts linked to it come first. */
  const detach = (name) => {
    if (!isShared) return true;
    const { materialized, blocked } = detachFanoutLinks({ name, home, root: sourceRoot, dryRun, released, expected: seenReaders.get(name) ?? new Set() });
    result.materialized.push(...materialized);
    if (blocked) skip(name, blocked);
    return !blocked;
  };
  const readers = name => isShared ? pinReaders(seenReaders, { name, home, released }) : [];
  const removalPreview = (name, st) => ["uninstall/" + st, slotAt(name), ...readers(name)].join("|");
  const removingShared = (name, fn) => isShared ? withSharedEntry({ name, home, dryRun }, fn) : fn();
  /** A link to an edited shared copy is how this host reads those edits; pointing it elsewhere would drop them silently. */
  const readsEditedCopy = (name, link) => {
    if (!link.viaShared) return false;
    const st = inspect(sharedPath, name, null, cache, { root: sourceRoot });
    return st.kind === "busy" || (st.kind === "managed" && (st.localChanged || st.preservedUserFiles.length > 0));
  };
  const removeLink = (name, link, dir) => {
    const slot = lockSlot(name);
    if (stalePreview(name, removalPreview(name, `${link.state}/${link.linkTarget}`))) return;
    if (!link.owned) return skip(name, link.reason);
    if (link.healthy && !detach(name)) return;
    if (!dryRun) {
      const row = removeOwnedLink({ targetRoot: target, name, link, root: sourceRoot, home, slot });
      if (row.action !== "removed") return skip(name, row.reasons.join(", "));
    }
    released.add(slotId(join(target, name)));
    result.removed.push(name);
    if (dir && link.healthy) result.restore.push({ skillName: name, targetDir: dir, linkTarget: link.linkTarget, linkState: link.state, locationPath: target });
  };

  const copyOne = (entry, { removing, step = null, fallback = false }) => {
    const { name, dir } = entry;
    const link = slotLink(name);
    if (removing && link) return removeLink(name, link, dir);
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
    const mode = removing ? "uninstall" : st.kind === "absent" ? "install" : st.state === "version-changed" ? "refresh" : "update";
    if (!fallback) {
      const prefix = step ? `${step.installMode}|${step.kind}|` : "";
      if (stalePreview(name, prefix + (removing ? removalPreview(name, st.preview) : `${mode}/${st.preview}|${slot}`))) return;
    }
    if (!removing && st.state === "synced") {
      result.kept.push(name);
      return;
    }
    if (replaceLink ? st.publication.error : !st.allowedActions.includes(mode)) {
      const isSourceErr = !removing && Boolean(st.publication?.error) && (replaceLink || st.kind !== "foreign") && !st.sourceMismatch;
      skip(name, st.publication.error || st.error || st.foreignReason || st.state, isSourceErr ? "source" : "conflict");
      return;
    }
    if (!recordChanges(result, st, removing, dryRun, allowRemoval)) return;
    if (removing && !detach(name)) return;
    if (!dryRun) {
      claim();
      const opts = { name, targetRoot: target, skill, root: sourceRoot, expectedPreview: st.preview, expectedSlot: lockSlot(name) };
      const row = replaceLink ? installSkill({ ...opts, mode: "switch", verifyLink: verifier(at(name), opts.expectedSlot) })
        : removing ? uninstallSkill({ ...opts, home })
          : installSkill({ ...opts, mode });
      if (["blocked", "deferred"].includes(row.action)) {
        skip(name, row.reasons.join(", "));
        return;
      }
      if (replaceLink && link.viaShared) forgetLink({ canonicalRoot: sharedPath, linkPath: join(target, name) });
      if (!removing && !row.receiptOnly)
        result.bytesCopied += st.publication.files.reduce((n, f) => n + f.size, 0);
    }
    if (removing) {
      result.removed.push(name);
      if (dir) result.restore.push({ skillName: name, targetDir: dir, artifact: st.receipt.hashes.artifact,
        included: st.receipt.included, excluded: st.receipt.excluded, locationPath: target });
    } else {
      result[mode === "install" ? "created" : "repaired"].push(name);
    }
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
        return copyOne(entry, { removing: false, step, fallback: true });
      }
      if (row.action !== "linked") return skip(name, row.reasons.join(", "));
      if (link?.viaShared && step.kind !== "fanout-link") forgetLink({ canonicalRoot: sharedPath, linkPath: path });
    }
    result[action === "install" ? "created" : "repaired"].push(name);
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
      else if (removing) removingShared(name, () => copyOne(entry, { removing, step }));
      else copyOne(entry, { removing, step });
    } catch (err) {
      failedNames.add(name);
      result.failures.push(name + ": " + err.message);
    }
  }
  if (effectiveRoot && (verb === "sync-set" || verb === "uninstall") && existsSync(target)) {
    const sweep = sweepRetired ?? (verb === "sync-set" || (verb === "uninstall" && all.length > 0 && all.every(s => names.has(s.name))));
    const removeRetired = (name) => {
      const st = inspect(target, name, null, cache, { root: effectiveRoot });
      if (stalePreview(name, removalPreview(name, st.preview))) return;
      if (!st.allowedActions.includes("uninstall")) return skip(name, st.state);
      if (!recordChanges(result, st, true, dryRun, allowRemoval)) return;
      if (!detach(name)) return;
      if (!dryRun) {
        const row = uninstallSkill({ name, targetRoot: target, expectedPreview: st.preview, root: effectiveRoot, home, expectedSlot: lockSlot(name) });
        if (["blocked", "deferred"].includes(row.action)) return skip(name, row.reasons.join(", "));
      }
      result.removed.push(name);
    };
    for (const e of readdirSync(target, { withFileTypes: true })) {
      if (allNames.has(nameKey(e.name, platform)) || e.name.startsWith(".") || e.name.startsWith("_")) continue;
      if (lstatSync(join(target, e.name), { throwIfNoEntry: false })?.isSymbolicLink()) {
        try {
          removingShared(e.name, () => {
            const link = slotLink(e.name);
            // Unnamed links go only when nothing current backs them: the repo entry is gone or its shared copy is retired.
            const obsolete = link.state === "broken-managed-link" || (link.canonicalSource && retiredRecord(link.canonicalSource, e.name, effectiveRoot));
            if (link.owned && (names.has(e.name) || (sweep && obsolete))) removeLink(e.name, link, null);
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
        removingShared(e.name, () => removeRetired(e.name));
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
  root = repoRoot, home = userHome(), expected, onlyKeys = null, confirmed = false, fillMissing = false, platform, createLink, pins = new Map() }) {
  const { topology, shared, names } = resolveTopology({ installMode, targets, all, selected, root, home, fillMissing });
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
  const { targets, all, selected, dryRun = false, cache = new Map(), root = repoRoot, home = userHome(), expected, sweepRetired, platform } = options;
  if (!dryRun) {
    if (expected) {
      const current = uninstallBatch({ ...options, dryRun: true, cache: new Map(), expected: undefined });
      assertSamePreviews(Object.fromEntries(current.map(t => [t.key, t.previews])), expected);
    } else settle(targets.map(t => t.path));
  }
  const shared = sharedTarget(home);
  const distinct = distinctTargets(targets, shared);
  const released = new Set();
  const rowsByKey = new Map();
  for (const t of sharedLast(distinct, shared)) {
    rowsByKey.set(t.key, copyBatch({ target: t.path, all, selected, verb: "uninstall", dryRun, cache, root, home, released, sweepRetired, platform,
      expected: expected ? expected[t.key] ?? {} : undefined }));
  }
  return distinct.map(t => ({ ...t, ...rowsByKey.get(t.key) }));
}
