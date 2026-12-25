import { createHash } from "node:crypto";
import { existsSync, lstatSync, readlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { readReceipt, scanTree } from "./skill-install-copy.mjs";
import { fileId, normalizePathForCompare, physicalPath, slotId } from "./skill-paths.mjs";

export const STALE_PREVIEW_CODE = "preview_changed";
export const STALE_PREVIEW_MESSAGE = "预览已变化，请重新预览后再确认";

export function stalePreviewError(message = STALE_PREVIEW_MESSAGE, extra = {}) {
  return Object.assign(new Error(message), { status: 409, code: STALE_PREVIEW_CODE, ...extra });
}

export function isStalePreviewError(err) {
  return Boolean(err && err.code === STALE_PREVIEW_CODE);
}

export function computePreviewDigest(payload) {
  return `sha256:${createHash("sha256").update(JSON.stringify(payload)).digest("hex")}`;
}

export function projectDoctorPreview(doctor) {
  return [
    doctor.blocked,
    doctor.status,
    doctor.summary,
    doctor.executables ?? [],
    doctor.toolNameWarnings ?? [],
    (doctor.collisions ?? []).map((c) => [c.kind, c.name, c.target ?? null, c.existingSource ?? null]),
  ];
}

export function computeTargetSlotDigest(targetRoot, skillName) {
  const absRoot = resolve(targetRoot);
  const entryPath = join(absRoot, skillName);
  // The logical path stays the same when a junction above it is retargeted; the physical slot does not.
  const at = [absRoot, skillName, slotId(entryPath)];
  const lst = lstatSync(entryPath, { throwIfNoEntry: false });
  if (!lst) return [...at, "absent"];
  if (lst.isSymbolicLink()) {
    let linkTarget = null;
    try {
      linkTarget = readlinkSync(entryPath);
    } catch {
      linkTarget = "symlink";
    }
    return [...at, "link", linkTarget];
  }
  if (!lst.isDirectory()) return [...at, "file", lst.size];
  const receipt = readReceipt(entryPath, absRoot, skillName);
  const tree = scanTree(entryPath, { strict: false });
  return [...at, "dir", receipt, tree.artifact, tree.irregular, tree.busy];
}

export function pinTargetDirectories(targets) {
  return new Map(
    targets.map((t) => {
      const id = fileId(t.path);
      return [
        t.path,
        {
          id,
          absent: !existsSync(t.path),
          physical: normalizePathForCompare(physicalPath(t.path)),
        },
      ];
    }),
  );
}

export function pinnedSlotId(entryPath, pin) {
  if (!pin) return null;
  return slotId(entryPath, pin.id ?? pin.physical);
}

export function assertExpectedPreview(current, expected, { message = STALE_PREVIEW_MESSAGE, extra = {} } = {}) {
  if (expected === null || expected === undefined) return;
  if (typeof current === "string" || typeof expected === "string") {
    if (current !== expected) throw stalePreviewError(message, extra);
    return;
  }
  const filled = (previews) =>
    Object.fromEntries(
      Object.entries(previews ?? {}).filter(([, rows]) => rows && typeof rows === "object" && Object.keys(rows).length > 0),
    );
  if (!isDeepStrictEqual(filled(current), filled(expected))) {
    throw stalePreviewError(message, extra);
  }
}

export function summarizeTargetRows(targets) {
  const completed = targets.reduce((n, t) => n + t.created.length + t.repaired.length + t.removed.length, 0);
  const heldBack = targets.reduce((n, t) => n + (t.heldBack?.length ?? 0), 0);
  return { completed, heldBack };
}

export function hasFatalSourceSkip(result, { explicitSkills = false } = {}) {
  const sourceSkips = (result.skipped ?? []).filter((s) => s.kind === "source");
  if (sourceSkips.length === 0) return false;
  if (explicitSkills) return true;
  const anyBrokenSource = sourceSkips.some(
    (s) => !String(s.reason ?? "").includes("untracked files need explicit inclusion:"),
  );
  if (anyBrokenSource) return true;
  const progressed =
    (result.created?.length ?? 0) +
    (result.repaired?.length ?? 0) +
    (result.kept?.length ?? 0) +
    (result.skippedConflict?.length ?? 0);
  return progressed === 0;
}

export function judgeMutationOutcome(report) {
  const targets = report.targets ?? (report.command === "update" ? (report.sources ?? []).flatMap((s) => s.targets) : []);
  const details = { planned: [], completed: [], materialized: [], protected: [], failed: [] };
  const changes = report.dryRun ? details.planned : details.completed;
  for (const t of targets) {
    const item = (name) => ({ name, path: join(t.path, name) });
    for (const action of ["created", "repaired", "adopted", "removed"]) {
      for (const name of t[action] ?? []) changes.push({ ...item(name), action });
    }
    for (const { name, path } of t.materialized ?? []) details.materialized.push({ name, path });
    for (const { name, kind, reason } of t.skipped ?? []) {
      if (kind === "conflict" || kind === "held") details.protected.push({ ...item(name), reason });
      if (kind === "source") details.failed.push({ ...item(name), reason });
    }
    for (const row of t.blocked ?? []) details.protected.push({ ...item(row.name), reason: row.reasons.join(", ") });
    if (t.ok === false && t.error && !t.blocked?.length) details.failed.push({ path: t.path, reason: t.error });
  }
  if (report.registryConflict) {
    details.failed.push({ path: "sources.json", reason: report.registryConflict });
  }
  const failed = !report.ok || report.blocked === true;
  const sourceUnregistered = report.command === "source-remove" && !report.dryRun && report.ok && Boolean(report.removedSource);
  const wroteDisk = details.completed.length > 0 || details.materialized.length > 0;
  const protectedOnly = !report.dryRun && !sourceUnregistered && !wroteDisk && details.protected.length > 0;
  const ok = !failed && !protectedOnly;
  let outcome = "complete";
  if (failed) {
    outcome = "failed";
  } else if (report.dryRun) {
    outcome = "preview";
  } else if (protectedOnly) {
    outcome = "protected";
  } else if (details.protected.length || details.failed.length) {
    outcome = "partial";
  }
  const extra = {};
  if (report.registryConflict) {
    extra.code = report.code ?? "registry_conflict";
    extra.error = report.error ?? report.registryConflict;
    extra.hint = "检查来源登记与目标目录后重新预览";
  } else if (details.failed.length) {
    extra.code = "target_failed";
    extra.error = "部分目标操作失败";
    extra.hint = "检查来源和目标目录后重新预览";
  } else if (details.protected.length) {
    extra.code = "target_conflict";
    extra.error = "目标受保护，已跳过";
    extra.hint = "核对受保护路径和本地修改后重新预览";
  }
  return { ...extra, ok, outcome, details };
}
