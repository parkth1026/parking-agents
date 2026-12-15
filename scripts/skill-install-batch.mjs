import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { changes, INSTALLER_ID, RECEIPT_FILE, installSkill, inspect, resolveSkillDir, retiredRecord, uninstallSkill } from "./skill-install-copy.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const nameKey = (n, platform = process.platform) =>
  platform === "win32" || platform === "darwin" ? n.normalize("NFC").toLowerCase() : n.normalize("NFC");

export function summarizeTargets(targets) {
  const completed = targets.reduce((n, t) => n + t.created.length + t.repaired.length + t.removed.length, 0);
  const heldBack = targets.reduce((n, t) => n + t.heldBack.length, 0);
  return { completed, heldBack };
}

export function recordChanges(result, st, removing, dryRun, confirmed) {
  const preserved = st.preservedUserFiles;
  const collision = preserved.find(path => removing || st.publication.files.some(f =>
    f.path === path || f.path.startsWith(path + "/") || path.startsWith(f.path + "/")));
  if (collision) {
    result.skippedConflict.push(st.name);
    result.skipped.push({ name: st.name, reason: "保留用户文件 " + collision, kind: "conflict" });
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

export function copyBatch({ target, confirmed = false, all, selected, verb, dryRun, cache = new Map(), expected, root, sweepRetired, platform = process.platform }) {
  const sourceRoot = root ?? repoRoot;
  const isRepoEntry = (s) => {
    if (typeof s?.source === "string") return s.source.startsWith("parking-agents:");
    if (typeof s?.dir === "string" && s.dir) return resolveSkillDir(s.dir).source.startsWith("parking-agents:skills/");
    return false;
  };
  const effectiveRoot = root ?? (all.some(isRepoEntry) ? repoRoot : null);
  const result = { changes: [], heldBack: [], created: [], repaired: [], kept: [], removed: [], skippedConflict: [], skippedSource: [], skipped: [],
    failures: [], previews: {}, restore: [], bytesCopied: 0 };
  const skip = (name, reason, kind = "conflict") => {
    result[kind === "source" ? "skippedSource" : "skippedConflict"].push(name);
    result.skipped.push({ name, reason, kind });
  };
  const failedNames = new Set();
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
    const { name, dir } = entry;
    const removing = verb === "uninstall" || !names.has(name);
    if (!names.has(name) && verb !== "sync-set") continue;
    if (collisions.has(nameKey(name, platform))) {
      if (names.has(name)) {
        failedNames.add(name);
        result.failures.push("技能安装名冲突 " + name);
      }
      continue;
    }
    try {
      if (removing && !lstatSync(join(target, name), { throwIfNoEntry: false })) continue;
      const skill = entry.delegated || entry.sourceError || (typeof entry.source === "string" && Number.isInteger(entry.tier))
        ? entry
        : resolveSkillDir(dir, { name, root: sourceRoot });
      const st = inspect(target, name, skill, cache, { root: sourceRoot });
      const mode = removing ? "uninstall" : st.kind === "absent" ? "install" : st.state === "version-changed" ? "refresh" : "update";
      const preview = mode + "/" + st.preview;
      result.previews[name] = preview;
      if (expected && expected[name] !== preview) {
        skip(name, "预览已变化，请刷新后重试");
        continue;
      }
      if (!removing && st.state === "synced") {
        result.kept.push(name);
        continue;
      }
      if (!st.allowedActions.includes(mode)) {
        const isSourceErr = !removing && Boolean(st.publication?.error) && st.kind !== "foreign" && !st.sourceMismatch;
        skip(name, st.publication.error || st.error || st.foreignReason || st.state, isSourceErr ? "source" : "conflict");
        continue;
      }
      if (!recordChanges(result, st, removing, dryRun, confirmed || verb === "uninstall" || !!expected)) continue;
      if (!dryRun) {
        const opts = { name, targetRoot: target, skill, expectedPreview: st.preview, mode, root: sourceRoot };
        const row = removing ? uninstallSkill(opts) : installSkill(opts);
        if (["blocked", "deferred"].includes(row.action)) {
          skip(name, row.reasons.join(", "));
          continue;
        }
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
    } catch (err) {
      failedNames.add(name);
      result.failures.push(name + ": " + err.message);
    }
  }
  if (effectiveRoot && (verb === "sync-set" || verb === "uninstall") && existsSync(target)) {
    const sweep = sweepRetired ?? (verb === "sync-set" || (verb === "uninstall" && all.length > 0 && all.every(s => names.has(s.name))));
    for (const e of readdirSync(target, { withFileTypes: true })) {
      if (!e.isDirectory() || allNames.has(nameKey(e.name, platform)) || e.name.startsWith(".") || e.name.startsWith("_") || lstatSync(join(target, e.name)).isSymbolicLink()) continue;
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
        const replacementMissing = result.skippedConflict.includes(rec.renamedTo) || result.skippedSource.includes(rec.renamedTo) || failedNames.has(rec.renamedTo) ||
          (!dryRun && !existsSync(join(target, rec.renamedTo, RECEIPT_FILE)));
        if (replacementMissing) {
          skip(e.name, `替代技能 ${rec.renamedTo} 未就绪，保留旧副本`);
          continue;
        }
      }
      try {
        const st = inspect(target, e.name, null, cache, { root: effectiveRoot });
        const preview = "uninstall/" + st.preview;
        result.previews[e.name] = preview;
        if (expected && expected[e.name] !== preview) { skip(e.name, "预览已变化，请刷新后重试"); continue; }
        if (!st.allowedActions.includes("uninstall")) { skip(e.name, st.state); continue; }
        if (!recordChanges(result, st, true, dryRun, confirmed || verb === "uninstall" || !!expected)) continue;
        if (!dryRun) {
          const row = uninstallSkill({ name: e.name, targetRoot: target, expectedPreview: st.preview, root: effectiveRoot });
          if (["blocked", "deferred"].includes(row.action)) { skip(e.name, row.reasons.join(", ")); continue; }
        }
        result.removed.push(e.name);
      } catch (err) { result.failures.push(e.name + ": " + err.message); }
    }
  }
  return result;
}
