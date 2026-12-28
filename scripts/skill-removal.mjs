import { existsSync, lstatSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveLocationInfo, userHome } from "./agent-registry.mjs";
import {
  archiveSkill,
  checkTarget,
  findDependentLinks,
  forgetLink,
  holdLock,
  inspect,
  installLink,
  materializeLink,
  readReceipt,
  removeLink as unlinkEntry,
  uninstallSkill,
} from "./skill-install-copy.mjs";
import { inspectManagedLink } from "./skill-install-mode.mjs";
import { isSafeDirEntryName, isValidManagedSkillName, samePhysicalPath, slotId } from "./skill-paths.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const STALE_PREVIEW = "预览已变化，请刷新后重试";

const REMOVAL_STATE_CONFLICT_CODES = new Set([
  "installer_lock",
  "recovery_pending",
  "corrupt_link_index",
  "installer_state_invalid",
]);

const conflictError = (message) => Object.assign(new Error(message), { status: 409, code: "conflict" });

const isRemovableEntryName = (name) => isSafeDirEntryName(name) && !name.startsWith(".") && !name.startsWith("_");

export function isRemovalStateConflictError(err) {
  return Boolean(err && REMOVAL_STATE_CONFLICT_CODES.has(err.code));
}

/**
 * `slot` is the slotId confirmed when the link was checked. A directory retargeted or replaced since
 * then fails, so the slot is never derived again from the path at removal time.
 */
export const verifier = (at, slot) => () =>
  slotId(join(at.targetRoot, at.name)) === slot && Boolean(inspectManagedLink(at)?.owned);

export function removeOwnedLink({
  targetRoot,
  name,
  link,
  root = repoRoot,
  home = userHome(),
  sharedPath = resolveLocationInfo("shared", home).path,
  slot,
}) {
  const run = () => {
    const row = unlinkEntry({
      targetRoot,
      name,
      link: link.linkTarget,
      verify: verifier({ targetRoot, name, repoRoot: root, sharedPath }, slot),
    });
    if (row.action === "removed" && link.viaShared) {
      forgetLink({ canonicalRoot: sharedPath, linkPath: join(targetRoot, name) });
    }
    return row;
  };
  return link.viaShared ? withSharedEntry({ name, home, sharedPath }, run) : run();
}

/**
 * Run a check-then-remove of `<shared>/<name>` as one step. A live lock on the shared directory
 * throws before any host is touched.
 */
function withSharedEntry(
  { name, home = userHome(), sharedPath = resolveLocationInfo("shared", home).path, dryRun = false },
  fn,
) {
  return dryRun || !existsSync(sharedPath) ? fn() : holdLock({ targetRoot: sharedPath, name }, fn);
}

/**
 * Other host entries that read the shared copy of `name`. `released` holds the slots this operation
 * removes itself, which matters for a dry run where they are still on disk.
 */
export function findSharedReaders({
  name,
  home = userHome(),
  sharedPath = resolveLocationInfo("shared", home).path,
  released = new Set(),
  locations = null,
  linkIndex = null,
}) {
  const { links, unreachable } = findDependentLinks({
    targetRoot: sharedPath,
    name,
    home,
    locations,
    linkIndex,
  });
  const outside = (row) => !released.has(slotId(row.linkPath));
  return { links: links.filter(outside), unreachable: unreachable.filter(outside) };
}

export const describeReaders = ({ links, unreachable }) => [
  ...links.map((l) => `${slotId(l.linkPath)}|${l.linkPath}>${l.linkTarget}`),
  ...unreachable.map((u) => `${slotId(u.linkPath)}|${u.linkPath}?`),
];

export function pinReaders(pins, { name, home, released }) {
  const found = findSharedReaders({ name, home, released });
  pins.set(name, new Set(found.links.map((l) => l.slot)));
  return describeReaders(found);
}

function preflightSharedDetach({
  name,
  home,
  root,
  sharedPath,
  dryRun = false,
  released = new Set(),
  expected = null,
  requireManagedLink = false,
}) {
  const { links, unreachable } = findSharedReaders({ name, home, sharedPath, released });
  const blockedMsg = (row, reason) => `${row.display} 仍联接此共享副本，未能转为独立安装 · ${reason}`;
  if (unreachable.length) {
    const [row] = unreachable;
    return {
      links,
      healthyOwnedStore: null,
      blocked: blockedMsg(row, row.pending ? row.reason : `目录当前不可读 (${row.reason})`),
    };
  }
  const moved = expected && links.find((row) => !expected.has(row.slot));
  if (moved) {
    return { links, healthyOwnedStore: null, blocked: blockedMsg(moved, "确认后联接位置已变化，请重新预览") };
  }

  const store = inspectManagedLink({ targetRoot: sharedPath, name, repoRoot: root, sharedPath });
  const healthyOwnedStore = store?.owned && store.healthy && store.resolvedTarget ? store : null;
  if (links.length && (requireManagedLink || store) && !healthyOwnedStore) {
    const blocked = requireManagedLink
      ? `${links[0].display} 仍联接此共享条目，且共享条目不是有效的受管联接，拒绝删除`
      : blockedMsg(links[0], store.reason ?? "共享条目不是有效的受管联接");
    return { links, healthyOwnedStore: null, blocked };
  }
  if (!dryRun) {
    for (const row of links) {
      const ready = checkTarget({ targetRoot: row.targetRoot, name });
      if (ready.action !== "ready") {
        return { links, healthyOwnedStore, blocked: blockedMsg(row, ready.reasons.join(", ")) };
      }
    }
  }
  return { links, healthyOwnedStore, blocked: null };
}

/**
 * Must run before `<shared>/<name>` disappears: every host still linked to it gets the entity itself.
 * The shared directory stays locked, and all affected directories are checked before the first one is
 * changed. If one fails later on, the result still names those already converted and `blocked` keeps
 * the shared copy, so a retry is safe. Call it and the removal inside one withSharedEntry.
 * `expected` holds the reader slots the caller confirmed; any other slot refuses before the first write.
 */
export function detachFanoutLinks({
  name,
  home = userHome(),
  sharedPath = resolveLocationInfo("shared", home).path,
  root = repoRoot,
  dryRun = false,
  released = new Set(),
  expected = null,
}) {
  return withSharedEntry({ name, home, sharedPath, dryRun }, () => {
    const materialized = [];
    const { links, healthyOwnedStore, blocked } = preflightSharedDetach({
      name,
      home,
      root,
      sharedPath,
      dryRun,
      released,
      expected,
    });
    if (blocked) return { materialized, blocked };

    for (const row of links) {
      const { linkPath, targetRoot, linkTarget, display, slot } = row;
      if (!dryRun) {
        const verify = verifier({ targetRoot, name, repoRoot: root, sharedPath }, slot);
        let done;
        try {
          done = healthyOwnedStore
            ? installLink({
                targetRoot,
                name,
                destination: healthyOwnedStore.resolvedTarget,
                current: { kind: "link", link: linkTarget, verify },
                root,
                expectedSlot: slot,
              })
            : materializeLink({
                targetRoot,
                name,
                link: linkTarget,
                fromRoot: sharedPath,
                verify,
                root,
              });
        } catch (err) {
          return { materialized, blocked: `${display} 仍联接此共享副本，未能转为独立安装 · ${err.message}` };
        }
        if (!["linked", "materialized"].includes(done.action)) {
          return {
            materialized,
            blocked: `${display} 仍联接此共享副本，未能转为独立安装 · ${done.reasons.join(", ")}`,
          };
        }
        forgetLink({ canonicalRoot: sharedPath, linkPath });
      }
      materialized.push({
        name,
        path: linkPath,
        display,
        linkTarget,
        becomes: healthyOwnedStore ? "repo-link" : "independent-copy",
      });
    }
    return { materialized, blocked: null };
  });
}

/**
 * Remove one managed entry (link or receipt-backed copy) under the right lock order.
 *
 * Returns:
 *   { outcome: "removed" | "skipped" | "stale" | "unmatched" | "absent",
 *     kind: "link" | "copy" | "absent",
 *     materialized: Array,
 *     reason?: string,
 *     restore?: object,
 *     result?: object }
 */
export function removeManagedEntry({
  targetRoot,
  name,
  skill = null,
  dir = null,
  root = repoRoot,
  home = userHome(),
  dryRun = false,
  cache = undefined,
  released = new Set(),
  expectedSlot = null,
  expectedSource = null,
  expectedReaders = null,
  checkPreview = null,
  checkChanges = null,
}) {
  const sharedPath = resolveLocationInfo("shared", home).path;
  const isShared = samePhysicalPath(targetRoot, sharedPath);

  const run = () => {
    const entryPath = join(targetRoot, name);
    const lst = lstatSync(entryPath, { throwIfNoEntry: false });
    if (!lst) return { outcome: "absent", kind: "absent", materialized: [] };

    const matchesSource = (src, info) => {
      if (expectedSource == null) return true;
      return typeof expectedSource === "function" ? Boolean(expectedSource(src, info)) : src === expectedSource;
    };

    const link = lst.isSymbolicLink()
      ? inspectManagedLink({ targetRoot, name, repoRoot: root, sharedPath })
      : null;
    const kind = link ? "link" : "copy";
    let resolvedSkill = null;
    let st = null;

    if (link) {
      if (!matchesSource(link.canonicalSource, { kind, link })) {
        return { outcome: "unmatched", kind, materialized: [] };
      }
    } else {
      if (expectedSource != null) {
        if (!lst.isDirectory()) return { outcome: "unmatched", kind, materialized: [] };
        const receipt = readReceipt(entryPath, targetRoot, name);
        if (!matchesSource(receipt?.source ?? null, { kind, receipt })) {
          return { outcome: "unmatched", kind, materialized: [] };
        }
      }
      resolvedSkill = typeof skill === "function" ? skill() : skill;
      st = inspect(targetRoot, name, resolvedSkill, cache, { root });
    }

    if (checkPreview && !checkPreview({ kind, link, status: st })) {
      return { outcome: "stale", kind, materialized: [], reason: STALE_PREVIEW };
    }

    if (link) {
      if (!link.owned) return { outcome: "skipped", kind, materialized: [], reason: link.reason };
    } else {
      if (!st.allowedActions.includes("uninstall")) {
        const reason = resolvedSkill
          ? st.publication.error || st.error || st.foreignReason || st.state
          : st.error || st.foreignReason || st.state;
        return { outcome: "skipped", kind, materialized: [], reason };
      }
      if (checkChanges && !checkChanges(st)) {
        return { outcome: "skipped", kind, materialized: [] };
      }
    }

    if (!dryRun && expectedSlot && slotId(entryPath) !== expectedSlot) {
      return { outcome: "stale", kind, materialized: [], reason: STALE_PREVIEW };
    }

    const materialized = [];
    if (isShared && (!link || link.healthy)) {
      const detached = detachFanoutLinks({
        name,
        home,
        sharedPath,
        root,
        dryRun,
        released,
        expected: typeof expectedReaders === "function" ? expectedReaders() : expectedReaders,
      });
      materialized.push(...detached.materialized);
      if (detached.blocked) {
        return { outcome: "skipped", kind, materialized, reason: detached.blocked };
      }
    }

    let result = null;
    if (!dryRun) {
      if (link) {
        result = removeOwnedLink({
          targetRoot,
          name,
          link,
          root,
          home,
          sharedPath,
          slot: expectedSlot ?? slotId(entryPath),
        });
        if (result.action !== "removed") {
          return { outcome: "skipped", kind, materialized, reason: result.reasons.join(", "), result };
        }
      } else {
        result = uninstallSkill({
          name,
          targetRoot,
          skill: resolvedSkill,
          root,
          home,
          expectedPreview: st.preview,
          expectedSlot,
        });
        if (result.action !== "uninstalled" && result.action !== "absent") {
          return {
            outcome: "skipped",
            kind,
            materialized,
            reason: result.reasons?.join(", ") || result.action,
            result,
          };
        }
      }
    }

    released.add(slotId(entryPath));
    const restore = !dir
      ? null
      : link
        ? link.healthy
          ? { skillName: name, targetDir: dir, linkTarget: link.linkTarget, linkState: link.state, locationPath: targetRoot }
          : null
        : st.receipt
          ? {
              skillName: name,
              targetDir: dir,
              artifact: st.receipt.hashes.artifact,
              included: st.receipt.included,
              excluded: st.receipt.excluded,
              locationPath: targetRoot,
            }
          : null;
    return {
      outcome: "removed",
      kind,
      materialized,
      ...(restore ? { restore } : {}),
      ...(result ? { result } : {}),
    };
  };

  return isShared ? withSharedEntry({ name, home, sharedPath, dryRun }, run) : run();
}

/**
 * Archive a managed copy with local changes. Always rejects fan-out readers (never forks local edits)
 * both pre-lock with display names and under lock.
 */
export function archiveManagedEntry({
  targetRoot,
  name,
  skill = null,
  expectedPreview,
  expectedSlot = null,
  confirmedReaders = null,
  backupDest = null,
  root = repoRoot,
  home = userHome(),
}) {
  const sharedPath = resolveLocationInfo("shared", home).path;
  const isShared = samePhysicalPath(targetRoot, sharedPath);

  const rejectReaders = (readers) => {
    const linked = readers ? [...readers.links, ...readers.unreachable] : [];
    if (linked.length) {
      throw conflictError(`${linked.map((l) => l.display).join("、")} 仍联接此共享副本，请先移除这些联接`);
    }
  };

  if (confirmedReaders) rejectReaders(confirmedReaders);

  const run = () => {
    if (expectedSlot && slotId(join(targetRoot, name)) !== expectedSlot) {
      throw conflictError(STALE_PREVIEW);
    }
    if (isShared) {
      rejectReaders(findSharedReaders({ name, home, sharedPath }));
    }
    const resolvedBackupDest = typeof backupDest === "function" ? backupDest() : backupDest;
    const archived = archiveSkill({
      targetRoot,
      skill,
      name,
      backupDest: resolvedBackupDest,
      expectedPreview,
      root,
      home,
    });
    if (archived.action !== "archived") {
      throw conflictError(archived.reasons?.join(", ") || STALE_PREVIEW);
    }
    return archived;
  };

  try {
    return isShared ? withSharedEntry({ name, home, sharedPath }, run) : run();
  } catch (err) {
    if (isRemovalStateConflictError(err)) throw conflictError(err.message);
    throw err;
  }
}

export function removeLocationEntries({
  targetRoot,
  names,
  dryRun = false,
  root = repoRoot,
  home = userHome(),
  removeUnmanaged,
}) {
  const sharedPath = resolveLocationInfo("shared", home).path;
  const isShared = samePhysicalPath(targetRoot, sharedPath);

  try {
    if (isShared) {
      const lockName = names.find(isValidManagedSkillName) ?? "shared";
      return withSharedEntry({ name: lockName, home, sharedPath, dryRun }, () => {
        const toDetach = [];
        for (const name of names) {
          if (!isRemovableEntryName(name)) continue;
          if (!lstatSync(join(targetRoot, name), { throwIfNoEntry: false })?.isSymbolicLink()) continue;
          const pre = preflightSharedDetach({ name, home, root, sharedPath, dryRun, requireManagedLink: true });
          if (pre.blocked) throw conflictError(pre.blocked);
          if (pre.links.length > 0) toDetach.push(name);
        }
        if (!dryRun) {
          for (const name of toDetach) {
            const { blocked } = detachFanoutLinks({ name, home, sharedPath, root, dryRun });
            if (blocked) throw conflictError(blocked);
          }
        }
        return removeUnmanaged({ target: targetRoot, names, dryRun });
      });
    }

    const removed = [];
    const failures = [];
    const remaining = [];
    for (const name of names) {
      if (!isRemovableEntryName(name) || !isValidManagedSkillName(name)) {
        remaining.push(name);
        continue;
      }
      const link = inspectManagedLink({ targetRoot, name, repoRoot: root, sharedPath });
      if (link?.owned) {
        if (dryRun) {
          removed.push({ name, action: "unlinked" });
        } else {
          const slot = slotId(join(targetRoot, name));
          const row = removeOwnedLink({ targetRoot, name, link, root, home, sharedPath, slot });
          if (row.action === "removed") removed.push({ name, action: "unlinked" });
          else failures.push(`${name}: ${row.reasons.join(", ")}`);
        }
      } else {
        remaining.push(name);
      }
    }
    if (remaining.length > 0) {
      const rest = removeUnmanaged({ target: targetRoot, names: remaining, dryRun });
      removed.push(...rest.removed);
      failures.push(...rest.failures);
    }
    return { removed, failures };
  } catch (err) {
    if (isRemovalStateConflictError(err)) throw conflictError(err.message);
    throw err;
  }
}
