import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { INSTALLER_ID, RECEIPT_FILE, installSkill, inspect, isRetiredRepoSource, resolveSkillDir, uninstallSkill } from "./skill-install-copy.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function copyBatch({ target, all, selected, verb, dryRun, cache = new Map(), expected, root }) {
  const sourceRoot = root ?? repoRoot;
  const effectiveRoot = root ?? (all.some(s => resolveSkillDir(s.dir).source.startsWith("parking-agents:skills/")) ? repoRoot : null);
  const result = { created: [], repaired: [], kept: [], removed: [], skippedConflict: [], skipped: [],
    failures: [], previews: {}, restore: [], bytesCopied: 0 };
  const skip = (name, reason) => {
    result.skippedConflict.push(name);
    result.skipped.push({ name, reason });
  };
  const names = new Set(selected);
  const allNames = new Set(all.map(s => s.name.normalize("NFC").toLowerCase()));
  const collisions = new Set();
  const unique = new Set();
  for (const { name } of all) {
    const key = name.normalize("NFC").toLowerCase();
    if (unique.has(key)) collisions.add(key);
    unique.add(key);
  }
  for (const { name, dir } of all) {
    const removing = verb === "uninstall" || !names.has(name);
    if (!names.has(name) && verb !== "sync-set") continue;
    if (collisions.has(name.normalize("NFC").toLowerCase())) {
      if (names.has(name)) result.failures.push("技能安装名冲突 " + name);
      continue;
    }
    try {
      if (removing && !lstatSync(join(target, name), { throwIfNoEntry: false })) continue;
      const skill = resolveSkillDir(dir, { name, root: sourceRoot });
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
        skip(name, st.publication.error || st.error || st.foreignReason || st.state);
        continue;
      }
      if (!dryRun) {
        const opts = { name, targetRoot: target, skill, expectedPreview: st.preview, mode };
        const row = removing ? uninstallSkill({ ...opts, root: sourceRoot }) : installSkill(opts);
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
      result.failures.push(name + ": " + err.message);
    }
  }
  if (effectiveRoot && (verb === "sync-set" || verb === "uninstall") && existsSync(target)) {
    const uninstallAll = verb === "uninstall" && all.length > 0 && all.every(s => names.has(s.name));
    for (const e of readdirSync(target, { withFileTypes: true })) {
      if (!e.isDirectory() || allNames.has(e.name.normalize("NFC").toLowerCase()) || e.name.startsWith(".") || e.name.startsWith("_") || lstatSync(join(target, e.name)).isSymbolicLink()) continue;
      try {
        const receipt = JSON.parse(readFileSync(join(target, e.name, RECEIPT_FILE), "utf8"));
        if (receipt.installer !== INSTALLER_ID || !isRetiredRepoSource(receipt.source, e.name, effectiveRoot)) continue;
      } catch { continue; }
      if (!(verb === "sync-set" || uninstallAll || names.has(e.name))) continue;
      try {
        const st = inspect(target, e.name, null, cache, { root: effectiveRoot });
        const preview = "uninstall/" + st.preview;
        result.previews[e.name] = preview;
        if (expected && expected[e.name] !== preview) { skip(e.name, "预览已变化，请刷新后重试"); continue; }
        if (!st.allowedActions.includes("uninstall")) { skip(e.name, st.state); continue; }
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
