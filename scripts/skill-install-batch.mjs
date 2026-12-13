import { lstatSync } from "node:fs";
import { join } from "node:path";
import { installSkill, inspect, resolveSkillDir, uninstallSkill } from "./skill-install-copy.mjs";

export function copyBatch({ target, all, selected, verb, dryRun, cache = new Map(), expected }) {
  const result = { created: [], repaired: [], kept: [], removed: [], skippedConflict: [], skipped: [],
    failures: [], previews: {}, restore: [], bytesCopied: 0 };
  const skip = (name, reason) => {
    result.skippedConflict.push(name);
    result.skipped.push({ name, reason });
  };
  const names = new Set(selected);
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
      const skill = resolveSkillDir(dir, { name });
      const st = inspect(target, name, skill, cache);
      const mode = removing ? "uninstall" : st.kind === "absent" ? "install" : "update";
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
        result.restore.push({ skillName: name, targetDir: dir, artifact: st.receipt.hashes.artifact,
          included: st.receipt.included, excluded: st.receipt.excluded, locationPath: target });
      } else {
        result[mode === "install" ? "created" : "repaired"].push(name);
      }
    } catch (err) {
      result.failures.push(name + ": " + err.message);
    }
  }
  return result;
}
