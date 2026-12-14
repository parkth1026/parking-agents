import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { userHome } from "../../../scripts/agent-registry.mjs";

export const backupRoot = () =>
  process.env.PARKING_AGENTS_BACKUP_DIR || join(userHome(), ".parking-agents", "backups");

function historyFilePath() {
  return join(backupRoot(), "history.json");
}

export function atomicReplaceFile(destPath, writeTmp) {
  mkdirSync(dirname(destPath), { recursive: true });
  const tmp = join(dirname(destPath), `.${basename(destPath)}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`);
  try {
    writeTmp(tmp);
    renameSync(tmp, destPath);
  } finally {
    rmSync(tmp, { force: true });
  }
}

export function loadHistoryRecords() {
  const file = historyFilePath();
  if (!existsSync(file)) return [];
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveHistoryRecords(records) {
  atomicReplaceFile(historyFilePath(), (tmp) => {
    writeFileSync(tmp, `${JSON.stringify(records, null, 2)}\n`, "utf8");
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
  const records = loadHistoryRecords();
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
  records.unshift(entry);
  saveHistoryRecords(pruneHistoryRecords(records, 200));
  return publicHistoryView(entry);
}
