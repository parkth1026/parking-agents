import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  displayHomePath,
  findSkillLocation,
  normalizeLocationKey,
  resolveAllUniqueLocations,
  resolveLocationPath,
  resolveLocationReaders,
  userHome,
} from "../../../scripts/agent-registry.mjs";
import { stalePreviewError } from "../../../scripts/skill-confirmation.mjs";
import { discoverAvailableRepoSkills, effectiveRepoRoot, toResolvedRepoSkill } from "../../../scripts/skill-routing.mjs";
import {
  archiveManagedEntry,
  describeReaders,
  findSharedReaders,
  removeManagedEntry,
} from "../../../scripts/skill-removal.mjs";
import { inspectManagedLink } from "../../../scripts/skill-install-mode.mjs";
import {
  fileId,
  isValidManagedSkillName,
  normalizePathForCompare,
  physicalPath,
  samePhysicalPath,
  slotId,
} from "../../../scripts/skill-paths.mjs";
import {
  loadExternalSourcesRegistry,
  materializeRegisteredExternalSkill,
  resolveRegisteredExternalSkill,
} from "../../../scripts/skill-external-sources.mjs";
import {
  RECEIPT_FILE,
  STATE_DIR,
  inspect,
  installSkill,
  readReceipt,
  recordedLinks,
  relocateBackupDir,
  retiredRecord,
} from "../../../scripts/skill-install-copy.mjs";
import { regular } from "../../../scripts/skill-install-publication.mjs";
import { backupRoot, tryAppendHistoryEntry } from "./history.mjs";
import { timestamp, uniqueBackupPath } from "./skill-ops.mjs";

const conflict = (message) => Object.assign(new Error(message), { status: 409, code: "conflict" });

const ACTION_LABELS = {
  update: "更新副本",
  refresh: "刷新回执",
  repair: "修复缺失文件",
  restore: "恢复安装目录",
  replace: "备份并替换",
  uninstall: "卸载退役副本",
  archive: "备份并移除退役副本",
};

function changedFiles(st) {
  const files = new Map();
  for (const [side, changes] of [["source", st.sourceChanges], ["local", st.localChanges]]) {
    for (const [kind, paths] of Object.entries(changes ?? {})) {
      for (const path of paths) {
        if (!files.has(path)) files.set(path, { path });
        files.get(path)[side] = kind;
      }
    }
  }
  return [...files.values()];
}

/** How a listed row names one entry: its state and the physical slot it was read from. */
export const copySlotPreview = (targetRoot, name, preview, slot = slotId(join(targetRoot, name))) => `${preview}|${slot}`;

/** What the user confirms for a copy: its own state and physical slot, and for a shared copy also every host that reads it through a link. */
function copyPreview(
  targetRoot,
  st,
  readers = undefined,
  { isShared, sharedPath, slot, uniqueLocations, sharedLinkIndex, linkIndexCorrupt } = {},
) {
  const own = [copySlotPreview(targetRoot, st.name, st.preview, slot)];
  const resolvedSharedPath = sharedPath ?? resolveLocationPath("shared");
  const onShared = isShared ?? samePhysicalPath(targetRoot, resolvedSharedPath);
  if (onShared) {
    if (linkIndexCorrupt) {
      own.push("corrupt_link_index");
    } else {
      own.push(
        ...describeReaders(
          readers ??
            findSharedReaders({
              name: st.name,
              sharedPath: resolvedSharedPath,
              locations: uniqueLocations,
              linkIndex: sharedLinkIndex,
            }),
        ),
      );
    }
  }
  return own.join("|");
}

/** A managed link in the shape of a copy row. A healthy one is always in step with its target, so it has no drift to resolve. */
function linkedCopyRow(entry, link, { source, targetRoot, readers, slot }) {
  const receipt = link.canonicalReceipt;
  const installedSource = receipt?.source ?? source?.source ?? null;
  return {
    name: entry.name,
    state: link.state,
    linkTarget: link.target,
    retired: false,
    isLocalAdopted: false,
    isExternalManaged: Boolean(installedSource?.startsWith("external:")),
    hasActiveSource: link.healthy,
    installedSource,
    installedArtifact: receipt?.hashes.artifact ?? null,
    renamedTo: null,
    isOwn: Boolean(installedSource) && !/^(external:|parking-agents:(skills\/third-party|tier1)\/)/.test(installedSource),
    preservedUserFiles: [],
    sourceDir: link.resolvedTarget ?? undefined,
    installDir: join(targetRoot, entry.name),
    preview: copySlotPreview(targetRoot, entry.name, `${link.state}/${link.linkTarget}`, slot),
    allowedActions: ["uninstall"],
    readers,
    versionChanged: false,
    installedAt: receipt?.installedAt,
    installedRef: receipt?.sourceRef,
    reason: link.reason,
    changes: [],
    unknown: [],
  };
}

export function indexExternalSourcesByTag(extRegistry) {
  const map = new Map();
  for (const record of extRegistry?.sources ?? []) {
    for (const sk of record.skills ?? []) {
      if (!sk?.name) continue;
      const tag = `external:${record.id}/${sk.name}`;
      if (!map.has(tag)) map.set(tag, { record, sk });
    }
  }
  return map;
}

export function scanCopies(targetRoot, entries, skills, cache, context = null) {
  const byName = new Map(entries.map((e) => [e.name, e]));
  const history = existsSync(join(targetRoot, STATE_DIR, "log.jsonl"));
  const copies = [];
  const home = context?.home ?? userHome();
  const repoRoot = context?.repoRoot ?? effectiveRepoRoot();
  const locKey = normalizeLocationKey(targetRoot);
  const readerRows = context?.readersByKey
    ? (context.readersByKey.get(locKey) ?? [])
    : resolveLocationReaders(locKey, home);
  const readers = readerRows.map((r) => r.agentName);
  const sources = new Map(skills.map((s) => [s.name, toResolvedRepoSkill(s)]));
  const sharedPath = context?.sharedPath ?? resolveLocationPath("shared", home);
  const sharedId = context && "sharedId" in context ? context.sharedId : fileId(sharedPath);
  const targetId = fileId(targetRoot);
  const targetSlotParentId = targetId ?? normalizePathForCompare(physicalPath(targetRoot));
  const isShared = targetId && sharedId ? targetId === sharedId : samePhysicalPath(targetRoot, sharedPath);
  const uniqueLocations = isShared ? (context?.uniqueLocations ?? resolveAllUniqueLocations(home)) : null;

  let sharedLinkIndex = null;
  let linkIndexCorrupt = false;
  if (isShared) {
    if (context && "sharedLinkIndex" in context) {
      sharedLinkIndex = context.sharedLinkIndex;
      linkIndexCorrupt = Boolean(context.linkIndexCorrupt);
      if (linkIndexCorrupt) context.onLinkIndexCorrupt?.(context.linkIndexError);
    } else {
      try {
        sharedLinkIndex = recordedLinks(sharedPath);
      } catch (err) {
        if (err?.code === "corrupt_link_index") {
          linkIndexCorrupt = true;
          sharedLinkIndex = [];
          context?.onLinkIndexCorrupt?.(err.message);
        } else {
          throw err;
        }
      }
    }
  }

  let extBySourceTag = context?.extBySourceTag ?? null;
  const resolveExternal = (name, sourceTag) => {
    if (!extBySourceTag) {
      extBySourceTag = indexExternalSourcesByTag(context?.extRegistry ?? loadExternalSourcesRegistry({ home }));
    }
    const hit = extBySourceTag.get(sourceTag);
    if (!hit || hit.sk.name !== name) return null;
    try {
      return materializeRegisteredExternalSkill({ record: hit.record, sk: hit.sk, home, allowFetch: false });
    } catch {
      return null;
    }
  };

  for (const e of entries) {
    if (!e.linkTarget) continue;
    const link = inspectManagedLink({ targetRoot, name: e.name, repoRoot, sharedPath });
    if (!link?.owned) continue;
    e.linkState = link.state;
    if (link.healthy) e.status = "managed";
    const slot = slotId(join(targetRoot, e.name), targetSlotParentId);
    copies.push(linkedCopyRow(e, link, { source: sources.get(e.name), targetRoot, readers, slot }));
    sources.delete(e.name);
  }
  for (const e of entries) {
    if (
      !sources.has(e.name) &&
      isValidManagedSkillName(e.name) &&
      !e.linkTarget &&
      existsSync(join(e.path, RECEIPT_FILE))
    ) {
      const rec = readReceipt(e.path, targetRoot, e.name);
      const extSkill = rec?.source?.startsWith("external:")
        ? resolveExternal(e.name, rec.source)
        : null;
      sources.set(e.name, extSkill);
    }
  }
  for (const [name, skill] of sources) {
    const entry = byName.get(name);
    if (!entry && !history) continue;
    const st = inspect(targetRoot, name, skill, cache);
    if (st.kind === "absent" && !st.previousInstall) continue;
    if (entry && st.kind === "managed") entry.status = "managed";
    const slot = slotId(join(targetRoot, name), targetSlotParentId);
    const preview = copyPreview(targetRoot, st, undefined, {
      isShared,
      sharedPath,
      slot,
      uniqueLocations,
      sharedLinkIndex,
      linkIndexCorrupt,
    });
    const { state, sourceDir, installDir, allowedActions, receipt, publication, versionChanged, retired } = st;
    const retRec = retired && receipt?.source ? retiredRecord(receipt.source, name) : null;
    const isLocalAdopted = Boolean(
      receipt?.source?.startsWith("local:") && receipt?.sourceRef === "adopted",
    );
    const isExternalManaged = Boolean(receipt?.source?.startsWith("external:"));
    const isOwn = receipt?.source
      ? receipt.tier !== 1 &&
        !receipt.source.startsWith("parking-agents:skills/third-party/") &&
        !receipt.source.startsWith("parking-agents:tier1/") &&
        !isLocalAdopted &&
        !isExternalManaged
      : true;
    copies.push({
      name,
      state,
      retired: Boolean(retired),
      isLocalAdopted,
      isExternalManaged,
      hasActiveSource: Boolean(skill && !publication?.error),
      installedSource: receipt?.source ?? null,
      installedArtifact: receipt?.hashes?.artifact ?? null,
      renamedTo: retRec?.renamedTo ?? null,
      isOwn,
      preservedUserFiles: st.preservedUserFiles ?? [],
      sourceDir,
      installDir,
      preview,
      allowedActions,
      readers,
      versionChanged,
      installedAt: receipt?.installedAt ?? st.previousInstall?.at,
      installedRef: receipt?.sourceRef,
      sourceRef: publication.sourceRef,
      tag: publication.tag,
      rules: publication.rulesHash,
      installedRules: receipt?.hashes.rules,
      dirty: publication.dirty,
      pending: publication.pending,
      reason:
        st.error ||
        st.foreignReason ||
        publication.error ||
        (st.sourceMismatch && receipt?.source) ||
        (st.busy.length ? `占用中 ${st.busy.join(", ")}` : null) ||
        null,
      changes: changedFiles(st),
      unknown: st.unknown.filter((p) => !st.localChanges?.added.includes(p)),
    });
  }
  return copies;
}

function current(
  { locationId, name, preview },
  { allowRetired = false, allowLocalAdopted = false, allowExternalManaged = false } = {},
) {
  const home = userHome();
  const location = findSkillLocation(locationId);
  if (!location) throw conflict("来源或目录未登记");
  const targetRoot = resolveLocationPath(location);
  const repo = discoverAvailableRepoSkills({ home, onlyNames: [name] }).find((s) => s.name === name);
  const existingReceipt = !repo ? readReceipt(join(targetRoot, name), targetRoot, name) : null;
  const extSkill =
    !repo && allowExternalManaged && existingReceipt?.source?.startsWith("external:")
      ? resolveRegisteredExternalSkill(name, existingReceipt.source, { home })
      : null;
  if (!repo && !extSkill && !allowRetired && !allowLocalAdopted && !allowExternalManaged) {
    throw conflict("来源或目录未登记");
  }
  const skill = repo ? toResolvedRepoSkill(repo) : extSkill;
  // Taken before the preview check, so writes can require the directory and readers that were confirmed.
  const targetId = fileId(targetRoot);
  const readers = samePhysicalPath(targetRoot, resolveLocationPath("shared")) ? findSharedReaders({ name }) : null;
  const slot = existsSync(targetRoot)
    ? slotId(join(targetRoot, name), targetId ?? normalizePathForCompare(physicalPath(targetRoot)))
    : null;
  const st = inspect(targetRoot, name, skill);
  if (!preview || copyPreview(targetRoot, st, readers ?? undefined) !== preview) {
    throw stalePreviewError("预览已变化，请刷新后重试");
  }
  const isExternalCopy = Boolean(st.externalManaged || st.receipt?.source?.startsWith("external:"));
  if (
    !repo &&
    !(allowRetired && st.retired) &&
    !(allowLocalAdopted && st.localAdopted) &&
    !(allowExternalManaged && isExternalCopy)
  ) {
    throw conflict("来源或目录未登记");
  }
  return { location, targetRoot, skill, st, isExternalCopy, slot, readers };
}

export function readCopyDiff(input) {
  const { st } = current(input, { allowRetired: true, allowLocalAdopted: true, allowExternalManaged: true });
  const path = input.path;
  if (st.kind !== "managed" || st.sourceMismatch || !changedFiles(st).some((f) => f.path === path)) {
    throw conflict("仅可查看已核对的变更文件");
  }
  function side(root, files) {
    if (!root) return null;
    const file = files?.find((f) => f.path === path);
    if (!file) return null;
    if (file.size > 256 * 1024) return file;
    if (lstatSync(root).isSymbolicLink() || !regular(root, path, false)) throw conflict("路径已变化");
    const bytes = readFileSync(join(root, path));
    if (createHash("sha256").update(bytes).digest("hex") !== file.sha256) throw conflict("文件已变化");
    if (bytes.includes(0)) return file;
    try {
      return { ...file, text: new TextDecoder("utf8", { fatal: true }).decode(bytes) };
    } catch {
      return file;
    }
  }
  return {
    path,
    base: st.receipt.files.find((f) => f.path === path),
    source: side(st.sourceDir, st.publication.files),
    local: side(st.installDir, st.installedFiles),
  };
}

export function applyCopyAction(input) {
  const action = input.action;
  const allowStandalone = action === "uninstall" || action === "archive";
  const { location, targetRoot, skill, st, isExternalCopy, slot, readers: confirmedReaders } = current(input, {
    allowRetired: allowStandalone,
    allowLocalAdopted: allowStandalone,
    allowExternalManaged: true,
  });
  const locDisplay = displayHomePath(targetRoot);

  if (action === "uninstall") {
    if ((!st.retired && !st.localAdopted && !isExternalCopy) || !st.allowedActions.includes("uninstall")) {
      throw conflict("当前状态不允许此操作");
    }
    const removed = removeManagedEntry({
      targetRoot,
      name: st.name,
      skill,
      root: effectiveRepoRoot(),
      home: userHome(),
      expectedSlot: slot,
      expectedReaders: confirmedReaders ? new Set(confirmedReaders.links.map((l) => l.slot)) : null,
      checkPreview: ({ kind, status }) => kind === "copy" && status.preview === st.preview,
    });
    if (removed.outcome === "stale") {
      throw stalePreviewError(removed.reason || "预览已变化，请刷新后重试");
    }
    if (removed.outcome !== "removed") {
      throw conflict(removed.reason || "预览已变化，请刷新后重试");
    }
    const kindTag = isExternalCopy ? "外部源" : st.localAdopted ? "本地接管" : "已退役";
    const { historyEntry, historyWarning } = tryAppendHistoryEntry({
      verb: "uninstall",
      summary: `卸载${kindTag}技能 ${st.name} · ${locDisplay}`,
      restorable: false,
    });
    return { ...removed.result, historyEntry, ...(historyWarning ? { historyWarning } : {}) };
  }

  if (action === "archive") {
    if (
      (!st.retired && !st.localAdopted && !isExternalCopy) ||
      (!st.localChanged && !st.preservedUserFiles?.length) ||
      st.busy.length > 0 ||
      input.confirm !== st.name
    ) {
      throw conflict("当前状态不允许此操作");
    }
    // The archive keeps local edits, which the linked hosts read too; copying them around would fork the edits.
    const archived = archiveManagedEntry({
      targetRoot,
      name: st.name,
      skill,
      expectedPreview: st.preview,
      expectedSlot: slot,
      confirmedReaders,
      backupDest: () => {
        try {
          return uniqueBackupPath(join(backupRoot(), "skills", location.id), `${timestamp()}-${st.name}`);
        } catch {
          return null;
        }
      },
      root: effectiveRepoRoot(),
      home: userHome(),
    });
    const copyKindLabel = isExternalCopy ? "外部源副本" : st.localAdopted ? "本地接管副本" : "已退役副本";
    const archiveVerb = isExternalCopy ? "archive-external" : st.localAdopted ? "archive-adopted" : "archive-retired";
    const { historyEntry, historyWarning } = tryAppendHistoryEntry({
      verb: archiveVerb,
      summary: `备份并移除${copyKindLabel} ${st.name} · ${locDisplay}（已备份至 ${displayHomePath(archived.backup)}）`,
      restorable: true,
      restorePayload: {
        type: "restore-backup-dir",
        skillName: st.name,
        locationId: location.id,
        locationPath: targetRoot,
        backupPath: archived.backup,
        backupSnapshot: archived.backupSnapshot,
      },
    });
    return {
      name: st.name,
      action: "archived",
      backup: archived.backup,
      historyEntry,
      ...(historyWarning ? { historyWarning } : {}),
    };
  }

  const force = action === "replace";
  const mode = force ? "repair" : action;
  if (
    force
      ? !skill || input.confirm !== skill.name || !["local-changed", "both-changed"].includes(st.state)
      : !skill || !["repair", "refresh", "restore", "update"].includes(mode) || !st.allowedActions.includes(mode)
  ) {
    throw conflict("当前状态不允许此操作");
  }
  const result = installSkill({ targetRoot, skill, mode, force, expectedPreview: st.preview, expectedSlot: slot });
  if (["blocked", "deferred"].includes(result.action)) {
    if (result.reasons?.includes("preview changed; inspect again")) {
      throw stalePreviewError("预览已变化，请刷新后重试");
    }
    throw conflict(result.reasons.join(", "));
  }

  let userBackup = result.backup ?? null;
  if (userBackup && existsSync(userBackup)) {
    try {
      const dest = uniqueBackupPath(join(backupRoot(), "skills", location.id), `${timestamp()}-${skill.name}`);
      userBackup = relocateBackupDir({
        backupSrc: userBackup,
        backupDest: dest,
        targetRoot,
        name: skill.name,
        expectedSnapshot: result.backupSnapshot,
      }).path;
    } catch {
      // Keep userBackup in <targetRoot>/.skill-install/backup/<id> so restorable history is never lost.
    }
  }

  const label = ACTION_LABELS[action] ?? action;
  const { historyEntry, historyWarning } = tryAppendHistoryEntry({
    verb: force ? "copy-replace" : "copy-sync",
    summary: userBackup
      ? `${label} ${skill.name} · ${locDisplay}（原副本已备份至 ${displayHomePath(userBackup)}）`
      : `${label} ${skill.name} · ${locDisplay}`,
    restorable: Boolean(force && userBackup),
    restorePayload:
      force && userBackup
        ? {
            type: "restore-replaced-dir",
            skillName: skill.name,
            locationId: location.id,
            locationPath: targetRoot,
            backupPath: userBackup,
            backupSnapshot: result.backupSnapshot ?? null,
            replacedArtifact: result.artifact,
            replacedSnapshot: result.installedSnapshot ?? null,
          }
        : null,
  });

  return {
    ...result,
    ...(userBackup ? { backup: userBackup } : {}),
    historyEntry,
    ...(historyWarning ? { historyWarning } : {}),
  };
}
