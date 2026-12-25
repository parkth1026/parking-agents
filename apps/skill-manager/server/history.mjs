import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { userHome } from "../../../scripts/agent-registry.mjs";
import { withDirLock, writeJsonAtomic } from "../../../scripts/skill-fs-primitives.mjs";

export const backupRoot = () =>
  process.env.PARKING_AGENTS_BACKUP_DIR || join(userHome(), ".parking-agents", "backups");

function historyFilePath(root = backupRoot()) {
  return join(root, "history.json");
}

function withHistoryLock(root, fn, opts = {}) {
  const resolvedRoot = root ?? backupRoot();
  return withDirLock(
    join(resolvedRoot, ".history.lock"),
    {
      timeoutMs: opts.timeoutMs ?? 2000,
      code: opts.code ?? "history_conflict",
      status: 409,
      busyMessage: opts.busyMessage ?? "历史记录锁正被其他操作占用，请稍后重试",
      invalidMessage: "历史记录锁路径异常，请检查 backups/.history.lock",
    },
    fn,
  );
}

export function loadHistoryRecords(root = backupRoot()) {
  const file = historyFilePath(root);
  if (!existsSync(file)) return [];
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function updateHistoryRecords(root, updater) {
  const resolvedRoot = typeof root === "function" ? backupRoot() : (root ?? backupRoot());
  const fn = typeof root === "function" ? root : updater;
  return withHistoryLock(resolvedRoot, () => {
    const records = loadHistoryRecords(resolvedRoot);
    const res = fn(records);
    const next = Array.isArray(res) ? res : records;
    writeJsonAtomic(historyFilePath(resolvedRoot), next);
    return next;
  });
}

function pruneHistoryRecords(records, cap = 200) {
  if (records.length <= cap) return records;
  const head = records.slice(0, cap);
  const tailRestorable = records.slice(cap).filter((r) => r.restorable && !r.restored);
  return [...head, ...tailRestorable];
}

export function publicHistoryView(entry) {
  const { restorePayload: _omit, ...rest } = entry;
  return rest;
}

export function appendHistoryEntry({ verb, summary, restorable = false, restorePayload = null }) {
  const now = new Date();
  const id = `hist_${now.toISOString().slice(0, 10).replace(/-/g, "")}_${randomBytes(4).toString("hex")}`;
  const entry = {
    id,
    at: now.toISOString(),
    verb,
    summary,
    restorable: Boolean(restorable),
    restored: false,
    restoredAt: null,
    restorePayload: restorable ? restorePayload : null,
  };
  updateHistoryRecords(backupRoot(), (records) => {
    records.unshift(entry);
    return pruneHistoryRecords(records, 200);
  });
  return publicHistoryView(entry);
}

export function tryAppendHistoryEntry(input) {
  try {
    return { historyEntry: appendHistoryEntry(input), historyWarning: null };
  } catch (err) {
    return {
      historyEntry: null,
      historyWarning: `变更已写入磁盘，但操作历史记录失败：${err?.message || "未知错误"}`,
    };
  }
}
