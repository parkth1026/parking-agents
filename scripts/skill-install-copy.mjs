#!/usr/bin/env node
/**
 * Copy-install kernel (issue #260, map #259): installs a resolved skill
 * directory into a host skills directory as a real copy plus a receipt, and
 * reports drift against that receipt. Extension layer only: it never touches
 * scripts/skill-links.mjs (generatorHash-locked) and switches no real host.
 *
 * Data shapes
 *   ResolvedSkill { name, tier, source, sourceRef, dir, upstreamHash?, rulesHash? }
 *     name       install name (directory name under the target root)
 *     tier       1 install-only | 2 modified upstream | 3 self-developed
 *     source     namespaced source id, e.g. "parking-agents:skills/workflow/tdd"
 *     sourceRef  informational version (commit SHA, tag, "unversioned")
 *     dir        absolute directory to copy from
 *   Plan { action, name, reasons[], status, artifact }   (planInstall)
 *   Receipt (RECEIPT_FILE inside the installed dir), schemaVersion 1:
 *     { schemaVersion, installer, name, tier, source, sourceRef,
 *       target: { root, host }, hashes: { upstream, rules, artifact },
 *       files: [{ path, size, sha256 }], installedAt }
 *
 * Hash rule: regular files only, receipt excluded; relative POSIX paths sorted
 * by UTF-8 bytes; artifact = sha256 over `${path}\0${sha256(bytes)}\n` lines.
 * Raw bytes, no line-ending normalisation. Symlinks inside a source are rejected.
 *
 * Drift states (may coexist): source-updated, locally-modified, missing,
 * unknown-files, source-unreachable.
 *
 * Replacement: lock -> recover -> stage in <root>/.skill-install/staging (same
 * volume) -> verify -> journal -> rename old to backup -> rename staged into
 * place -> append commit log -> drop backup + journal. A rename refused by the
 * OS (EBUSY/EPERM/EACCES, e.g. an Agent holds a file open) keeps the old version
 * and reports "deferred"; no process is killed. A crash between the two renames
 * is repaired by recover() on the next run.
 */

import { createHash, randomBytes } from "node:crypto";
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const RECEIPT_FILE = ".skill-receipt.json";
export const STATE_DIR = ".skill-install";
export const SCHEMA_VERSION = 1;
export const INSTALLER_ID = "parking-agents/skill-install-copy";
export const DRIFT = Object.freeze({
  SOURCE_UPDATED: "source-updated",
  LOCALLY_MODIFIED: "locally-modified",
  MISSING: "missing",
  UNKNOWN_FILES: "unknown-files",
  SOURCE_UNREACHABLE: "source-unreachable",
});
const BUSY_CODES = new Set(["EBUSY", "EPERM", "EACCES"]);
const NAME_RE = /^[a-z0-9][a-z0-9._-]*$/i;
const SOURCE_RE = /^[a-z0-9][a-z0-9-]*:./i;
const HASH_RE = /^sha256:[a-f0-9]{64}$/;

function validateName(name) {
  if (typeof name !== "string" || !NAME_RE.test(name) || name.endsWith(".")) {
    throw new Error(`invalid install name: ${name}`);
  }
}

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const byUtf8 = (a, b) => Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));

// --- hashing -----------------------------------------------------------------

/**
 * Manifest of a directory tree. `strict` (sources) rejects anything that is not
 * a regular file or directory; non-strict (installed copies) reports them.
 */
export function scanTree(root, { strict = true } = {}) {
  const files = [];
  const irregular = [];
  const busy = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      const rel = relative(root, abs).split(sep).join("/");
      const st = lstatSync(abs);
      if (st.isSymbolicLink() || (!st.isDirectory() && !st.isFile())) {
        if (strict) throw new Error(`source contains a non-regular entry: ${rel}`);
        irregular.push(rel);
      } else if (st.isDirectory()) {
        walk(abs);
      } else if (rel === RECEIPT_FILE) {
        if (strict) throw new Error(`source must not contain ${RECEIPT_FILE}`);
      } else {
        let bytes;
        try {
          bytes = readFileSync(abs);
        } catch (err) {
          // Another process holds the file without read sharing (FileShare.None).
          if (strict || !BUSY_CODES.has(err.code)) throw err;
          busy.push(rel);
          continue;
        }
        files.push({ path: rel, size: bytes.length, sha256: sha256(bytes) });
      }
    }
  };
  walk(root);
  files.sort((a, b) => byUtf8(a.path, b.path));
  return { files, irregular, busy, artifact: artifactHash(files) };
}

export function artifactHash(files) {
  const h = createHash("sha256");
  for (const f of [...files].sort((a, b) => byUtf8(a.path, b.path))) h.update(`${f.path}\0${f.sha256}\n`, "utf8");
  return `sha256:${h.digest("hex")}`;
}

// --- receipts and status -------------------------------------------------------

export function readReceipt(installDir, targetRoot = dirname(installDir), name = basename(installDir)) {
  const path = join(installDir, RECEIPT_FILE);
  if (entryKind(path) !== "file") return null;
  try {
    const r = JSON.parse(readFileSync(path, "utf8"));
    if (r?.schemaVersion !== SCHEMA_VERSION || r.installer !== INSTALLER_ID ||
        r.name !== name || typeof r.target?.root !== "string" || !isAbsolute(r.target.root) ||
        relative(targetRoot, r.target.root) !== "" || ![1, 2, 3].includes(r.tier) ||
        !SOURCE_RE.test(r.source) || typeof r.sourceRef !== "string" || !r.sourceRef ||
        !Array.isArray(r.files) || !r.files.some(f => f?.path === "SKILL.md")) return null;
    let previous = "";
    for (const f of r.files) {
      if (typeof f?.path !== "string" || byUtf8(f.path, previous) <= 0 ||
          !Number.isSafeInteger(f.size) || f.size < 0 || !/^[a-f0-9]{64}$/.test(f.sha256)) return null;
      previous = f.path;
    }
    if (artifactHash(r.files) !== r.hashes?.artifact) return null;
    return r;
  } catch (err) {
    if (!(err instanceof SyntaxError) && err.code !== "ENOENT") throw err;
    return null;
  }
}

function entryKind(path) {
  try {
    const st = lstatSync(path);
    if (st.isSymbolicLink()) return "link";
    return st.isDirectory() ? "dir" : st.isFile() ? "file" : "other";
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
    return "absent";
  }
}

// Include the receipt and the observed tree, including local drift. A copy
// changed after the initial check cannot be discarded as a clean backup.
function snapshot(receipt, tree) {
  if (!receipt || tree.busy.length) return null;
  return "sha256:" + sha256(JSON.stringify([receipt, tree.artifact, tree.irregular.sort(byUtf8)]));
}

function matches(dir, root, name, expected) {
  if (!expected || entryKind(dir) !== "dir") return false;
  const receipt = readReceipt(dir, root, name);
  return receipt && snapshot(receipt, scanTree(dir, { strict: false })) === expected;
}

/**
 * Status of one install name under targetRoot.
 *   kind: absent | managed | foreign | busy (receipt unreadable)
 *   Clean requires a managed copy with no drift and no unreadable files.
 * `skill` (ResolvedSkill or null) supplies the current source; without it the
 * source counts as unreachable.
 */
export function inspect(targetRoot, name, skill = null) {
  validateName(name);
  const installDir = join(targetRoot, name);
  const kind = entryKind(installDir);
  const out = { name, kind: "absent", states: [], modified: [], missingFiles: [], unknown: [], busy: [], receipt: null, sourceArtifact: null };
  if (kind === "absent") {
    out.states.push(DRIFT.MISSING);
    return out;
  }
  let receipt;
  try {
    receipt = kind === "dir" ? readReceipt(installDir) : null;
  } catch (err) {
    if (!BUSY_CODES.has(err.code)) throw err;
    out.kind = "busy";
    out.busy.push(RECEIPT_FILE);
    return out;
  }
  if (!receipt) {
    out.kind = "foreign";
    out.foreignReason = kind === "link" ? "link/junction" : kind === "dir" ? "no receipt" : kind;
    return out;
  }
  out.kind = "managed";
  out.receipt = receipt;
  const actual = scanTree(installDir, { strict: false });
  out.snapshot = snapshot(receipt, actual);
  out.busy = actual.busy;
  const unreadable = new Set(actual.busy);
  const actualByPath = new Map(actual.files.map((f) => [f.path, f]));
  const expected = new Set();
  for (const f of receipt.files) {
    expected.add(f.path);
    const got = actualByPath.get(f.path);
    if (unreadable.has(f.path)) continue;
    if (!got) out.missingFiles.push(f.path);
    else if (got.sha256 !== f.sha256 || got.size !== f.size) out.modified.push(f.path);
  }
  out.unknown = [...actual.files.map((f) => f.path), ...actual.busy].filter((p) => !expected.has(p)).concat(actual.irregular);
  if (out.modified.length) out.states.push(DRIFT.LOCALLY_MODIFIED);
  if (out.missingFiles.length) out.states.push(DRIFT.MISSING);
  if (out.unknown.length) out.states.push(DRIFT.UNKNOWN_FILES);
  if (skill && skill.source !== receipt.source) out.sourceMismatch = skill.source;
  const src = skill && skill.source === receipt.source ? sourceManifest(skill) : null;
  if (!src) out.states.push(DRIFT.SOURCE_UNREACHABLE);
  else {
    out.sourceArtifact = src.artifact;
    if (src.artifact !== receipt.hashes.artifact || skill.tier !== receipt.tier ||
        (skill.tier !== 3 && skill.sourceRef !== receipt.sourceRef) ||
        (skill.upstreamHash ?? null) !== receipt.hashes.upstream ||
        (skill.rulesHash ?? null) !== receipt.hashes.rules) out.states.push(DRIFT.SOURCE_UPDATED);
  }
  return out;
}

function sourceManifest(skill) {
  try {
    if (!skill?.dir || entryKind(skill.dir) !== "dir" || entryKind(join(skill.dir, "SKILL.md")) !== "file") return null;
    const tree = scanTree(skill.dir);
    return tree.files.some(f => f.path === "SKILL.md") ? tree : null;
  } catch (err) {
    if (err.code === "ENOENT" || BUSY_CODES.has(err.code)) return null;
    throw err;
  }
}

/** Local drift that a replacement or removal would destroy irrecoverably. */
const destroysLocalBytes = (st) => st.modified.length > 0 || st.unknown.length > 0;

export function status({ targetRoot, hosts, host, skills = [], names = [] }) {
  targetRoot = resolveTarget({ targetRoot, hosts, host });
  const byName = new Map(skills.map((s) => [s.name, s]));
  const all = new Set([...byName.keys(), ...names]);
  if (existsSync(targetRoot)) {
    for (const e of readdirSync(targetRoot, { withFileTypes: true })) {
      if (e.isDirectory() && NAME_RE.test(e.name) && !e.name.endsWith(".") &&
          existsSync(join(targetRoot, e.name, RECEIPT_FILE))) all.add(e.name);
    }
  }
  return [...all].sort(byUtf8).map((n) => inspect(targetRoot, n, byName.get(n) ?? null));
}

// --- planning ---------------------------------------------------------------------

export function validateSkill(skill) {
  for (const k of ["name", "source", "sourceRef", "dir"]) {
    if (typeof skill?.[k] !== "string" || !skill[k]) throw new Error(`ResolvedSkill.${k} is required`);
  }
  if (![1, 2, 3].includes(skill.tier)) throw new Error("ResolvedSkill.tier must be 1, 2 or 3");
  validateName(skill.name);
  if (!SOURCE_RE.test(skill.source)) throw new Error(`source must be namespaced (ns:id): ${skill.source}`);
}

/**
 * Decide what install/update would do without writing anything.
 * action: install | update | repair | unchanged | deferred | blocked
 */
export function planInstall({ targetRoot, skill, force = false, mode = "install" }) {
  validateSkill(skill);
  const st = inspect(targetRoot, skill.name, skill);
  const plan = { name: skill.name, action: "blocked", reasons: [], status: st, artifact: null };
  plan.artifact = st.kind === "managed" && !st.sourceMismatch ? st.sourceArtifact : sourceManifest(skill)?.artifact ?? null;
  if (!plan.artifact) {
    plan.reasons.push(`${DRIFT.SOURCE_UNREACHABLE}: source unavailable or has no SKILL.md`);
    return plan;
  }
  if (st.kind === "foreign") {
    plan.reasons.push(`name taken by an entry this installer did not create (${st.foreignReason})`);
    return plan;
  }
  if (st.kind === "absent") {
    if (mode === "update") plan.reasons.push("not installed; run install");
    else plan.action = "install";
    return plan;
  }
  if (st.busy.length) {
    plan.action = "deferred";
    plan.reasons.push(`installed copy in use by another process (unreadable: ${st.busy.join(", ")}); old version kept`);
    return plan;
  }
  if (st.sourceMismatch) {
    plan.reasons.push(`installed from ${st.receipt.source}, not ${skill.source}`);
    return plan;
  }
  if (destroysLocalBytes(st) && !force) {
    plan.reasons.push(`${DRIFT.LOCALLY_MODIFIED}: ${[...st.modified, ...st.unknown].join(", ")} (use --force; the old copy is kept as a backup)`);
    return plan;
  }
  if (st.states.includes(DRIFT.SOURCE_UPDATED)) plan.action = "update";
  else if (st.missingFiles.length || destroysLocalBytes(st)) plan.action = "repair";
  else plan.action = "unchanged";
  return plan;
}

/**
 * Host target table injection: callers (tests, the future #262 switch) pass
 * `{ hostId: absoluteSkillsDir }` instead of the kernel reading real host paths.
 */
export function resolveTarget({ targetRoot, hosts, host }) {
  if (targetRoot) return resolve(targetRoot);
  const dir = hosts?.[host];
  if (!dir) throw new Error(`unknown host target: ${host}`);
  return resolve(dir);
}

// --- state dir, lock, journal ----------------------------------------------------------

const stateDir = (root, ...p) => join(root, STATE_DIR, ...p);
const token = () => `${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`;

function writeJsonAtomic(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${token()}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n");
  renameSync(tmp, path);
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM";
  }
}

function checkState(root) {
  for (const sub of ["", "journal", "staging", "backup", "trash"]) {
    const path = stateDir(root, sub);
    if (!["absent", "dir"].includes(entryKind(path))) throw new Error(`invalid installer state directory: ${path}`);
  }
  if (!["absent", "file"].includes(entryKind(stateDir(root, "log.jsonl")))) throw new Error("invalid installer state log");
}

// Publish the owner and lock together. A stale reader may only unlink the
// unique marker it observed, never a competing installer's replacement.
function acquireLock(root) {
  checkState(root);
  const lock = stateDir(root, "lock");
  const kind = entryKind(lock);
  if (kind === "dir") {
    const owners = readdirSync(lock);
    if (owners.length) {
      const pid = Number(/^(\d+)-[a-z0-9]+-[a-f0-9]{8}$/.exec(owners[0])?.[1]);
      if (owners.length !== 1 || !pid) throw new Error("unrecognized installer lock");
      if (pidAlive(pid)) throw new Error(`another installer process (PID ${pid}) holds ${STATE_DIR}/lock`);
      unlinkSync(join(lock, owners[0]));
    }
    rmdirSync(lock);
  } else if (kind !== "absent") {
    throw new Error("unrecognized installer lock");
  }
  const owner = `${process.pid}-${token()}`;
  const temp = stateDir(root, `lock-${owner}`);
  mkdirSync(temp, { recursive: true });
  try {
    writeFileSync(join(temp, owner), "", { flag: "wx" });
    renameSync(temp, lock);
  } catch (err) {
    rmSync(temp, { recursive: true, force: true });
    if (entryKind(lock) !== "absent") throw new Error("another installer process holds the lock");
    throw err;
  }
  return () => {
    unlinkSync(join(lock, owner));
    rmdirSync(lock);
  };
}

function withLock(root, name, fn) {
  const release = acquireLock(root);
  try {
    const recovery = recoverLocked(root);
    if (recovery.pending.length) {
      return { name, recovery, action: "blocked", reasons: [`recovery pending for: ${recovery.pending.join(", ")}`] };
    }
    return { recovery, ...fn() };
  } finally {
    release();
  }
}

function committed(root, tx) {
  const log = stateDir(root, "log.jsonl");
  return existsSync(log) && readFileSync(log, "utf8").split("\n").some(line => line && JSON.parse(line).tx === tx);
}

function logCommit(root, j, recovered) {
  const tx = j.staged ?? j.backup;
  if (recovered && committed(root, tx)) return;
  const { op, name, source, sourceRef, artifact } = j;
  const record = { at: new Date().toISOString(), tx, op, name, source, sourceRef, artifact, recovered };
  appendFileSync(stateDir(root, "log.jsonl"), JSON.stringify(record) + "\n");
  crashPoint("after-log");
}

function crashPoint(name) {
  // Test-only hook: simulate a hard kill (no finally blocks, lock left behind).
  if (process.env.SKILL_INSTALL_COPY_CRASH_AT === name) process.exit(86);
}

function tryRename(from, to) {
  try {
    renameSync(from, to);
    return null;
  } catch (err) {
    return err;
  }
}

function writeJournal(path, transaction) {
  const checksum = sha256(JSON.stringify(transaction));
  writeJsonAtomic(path, { ...transaction, checksum });
  crashPoint("after-journal");
}

function validJournal(j, file) {
  if (j?.schemaVersion !== SCHEMA_VERSION || file !== j.name + ".json" ||
      !["install", "update", "repair", "uninstall"].includes(j.op) ||
      !HASH_RE.test(j.artifact) || typeof j.keepBackup !== "boolean") return false;
  const { checksum, ...transaction } = j;
  if (sha256(JSON.stringify(transaction)) !== checksum) return false;
  validateName(j.name);
  const id = j.staged ?? j.backup;
  if (typeof id !== "string" || !id.startsWith(j.name + "-") ||
      !/^[a-z0-9]+-[a-f0-9]{8}$/.test(id.slice(j.name.length + 1))) return false;
  const removes = j.op === "uninstall";
  const creates = j.op === "install";
  return j.staged === (removes ? null : id) && j.backup === (creates ? null : id) &&
    (creates ? j.before === null : HASH_RE.test(j.before)) &&
    (removes ? j.after === null : HASH_RE.test(j.after)) &&
    !(j.keepBackup && (creates || removes));
}

// Only remove a directory identified by a valid journal and a matching
// snapshot. An unexpected state is left intact for manual reconciliation.
function recoverOne(root, j) {
  const target = join(root, j.name);
  const staged = j.staged && stateDir(root, "staging", j.staged);
  const backup = j.backup && stateDir(root, j.op === "uninstall" ? "trash" : "backup", j.backup);
  const hasTarget = entryKind(target) !== "absent";
  const hasStage = staged && entryKind(staged) !== "absent";
  const hasBackup = backup && entryKind(backup) !== "absent";
  const valid = (dir, expected) => matches(dir, root, j.name, expected);
  if (hasBackup && !valid(backup, j.before)) return null;
  if (hasStage && !valid(staged, j.after)) return null;

  let result = "completed";
  if (j.op === "uninstall") {
    if (hasTarget) return !hasBackup && valid(target, j.before) ? "rolled-back" : null;
    if (!hasBackup && !committed(root, j.backup)) return null;
  } else if (hasStage && hasTarget) {
    if (hasBackup || !valid(target, j.before)) return null;
    rmSync(staged, { recursive: true });
    return "rolled-back";
  } else if (hasStage) {
    if (backup && !hasBackup) return null;
    renameSync(staged, target);
    result = "rolled-forward";
  } else if (hasTarget) {
    if (!valid(target, j.after)) {
      return !hasBackup && valid(target, j.before) ? "rolled-back" : null;
    }
  } else if (hasBackup && !committed(root, j.backup)) {
    renameSync(backup, target);
    return "restored-backup";
  } else {
    return null;
  }
  logCommit(root, j, result);
  if (hasBackup && !j.keepBackup) rmSync(backup, { recursive: true });
  return result;
}

function recoverLocked(root) {
  const actions = [];
  const pending = [];
  const jdir = stateDir(root, "journal");
  if (!existsSync(jdir)) return { actions, pending };
  for (const file of readdirSync(jdir).filter(f => f.endsWith(".json"))) {
    const path = join(jdir, file);
    try {
      if (entryKind(path) !== "file") throw new Error("invalid journal entry");
      const j = JSON.parse(readFileSync(path, "utf8"));
      const result = validJournal(j, file) && recoverOne(root, j);
      if (!result) {
        pending.push(file);
        continue;
      }
      unlinkSync(path);
      actions.push({ name: j.name, result });
    } catch (err) {
      pending.push(`${file} (${err.code ?? err.message})`);
    }
  }
  return { actions, pending };
}

export function recover({ targetRoot, hosts, host }) {
  targetRoot = resolveTarget({ targetRoot, hosts, host });
  if (!existsSync(stateDir(targetRoot))) return { actions: [], pending: [] };
  const release = acquireLock(targetRoot);
  try {
    return recoverLocked(targetRoot);
  } finally {
    release();
  }
}

// --- execution --------------------------------------------------------------------------

function copyTree(from, to, files) {
  for (const f of files) {
    const dest = join(to, ...f.path.split("/"));
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(join(from, ...f.path.split("/")), dest);
  }
}

/**
 * install (mode "install") or update (mode "update") one ResolvedSkill.
 * Result action: installed | updated | repaired | unchanged | deferred | blocked
 */
export function installSkill({ targetRoot, hosts, skill, force = false, mode = "install", host = null }) {
  validateSkill(skill);
  targetRoot = resolveTarget({ targetRoot, hosts, host });
  mkdirSync(targetRoot, { recursive: true });
  return withLock(targetRoot, skill.name, () => {
    const plan = planInstall({ targetRoot, skill, force, mode });
    if (plan.action === "blocked") return { name: skill.name, action: "blocked", reasons: plan.reasons };
    if (plan.action === "deferred") return { name: skill.name, action: "deferred", reasons: plan.reasons, code: "EBUSY" };
    if (plan.action === "unchanged") return { name: skill.name, action: "unchanged", reasons: [], artifact: plan.artifact };

    const id = `${skill.name}-${token()}`;
    const staged = stateDir(targetRoot, "staging", id);
    const target = join(targetRoot, skill.name);
    const src = scanTree(skill.dir, { strict: true });
    mkdirSync(staged, { recursive: true });
    copyTree(skill.dir, staged, src.files);
    const after = scanTree(skill.dir, { strict: true });
    const stagedScan = scanTree(staged, { strict: false });
    if (src.artifact !== plan.artifact || after.artifact !== src.artifact ||
        stagedScan.artifact !== src.artifact || stagedScan.irregular.length || stagedScan.busy.length) {
      rmSync(staged, { recursive: true, force: true });
      return { name: skill.name, action: "blocked", reasons: ["staged copy failed verification (source changed during copy?)"] };
    }
    const receipt = {
      schemaVersion: SCHEMA_VERSION,
      installer: INSTALLER_ID,
      name: skill.name,
      tier: skill.tier,
      source: skill.source,
      sourceRef: skill.sourceRef,
      target: { root: resolve(targetRoot), host },
      hashes: { upstream: skill.upstreamHash ?? null, rules: skill.rulesHash ?? null, artifact: src.artifact },
      files: src.files,
      installedAt: new Date().toISOString(),
    };
    writeFileSync(join(staged, RECEIPT_FILE), JSON.stringify(receipt, null, 2) + "\n");

    const hadPrevious = plan.status.kind === "managed";
    const keepBackup = hadPrevious && destroysLocalBytes(plan.status);
    const backupId = hadPrevious ? id : null;
    const journal = stateDir(targetRoot, "journal", `${skill.name}.json`);
    const transaction = {
      schemaVersion: SCHEMA_VERSION, op: plan.action, name: skill.name, staged: id, backup: backupId, keepBackup,
      source: skill.source, sourceRef: skill.sourceRef, artifact: src.artifact,
      before: plan.status.snapshot ?? null, after: snapshot(receipt, stagedScan),
    };
    writeJournal(journal, transaction);

    const backup = backupId ? stateDir(targetRoot, "backup", backupId) : null;
    if (backup) {
      mkdirSync(dirname(backup), { recursive: true });
      const err = tryRename(target, backup);
      if (err) {
        rmSync(staged, { recursive: true, force: true });
        rmSync(journal, { force: true });
        if (BUSY_CODES.has(err.code)) return { name: skill.name, action: "deferred", reasons: [`old version kept: ${err.code} renaming the installed dir (in use by another process?)`], code: err.code };
        throw err;
      }
      crashPoint("after-backup");
      if (!matches(backup, targetRoot, skill.name, transaction.before)) {
        renameSync(backup, target);
        rmSync(staged, { recursive: true });
        unlinkSync(journal);
        return { name: skill.name, action: "blocked", reasons: ["installed copy changed during staging"] };
      }
    }
    const err = tryRename(staged, target);
    if (err) {
      const back = backup ? tryRename(backup, target) : null;
      if (back) return { name: skill.name, action: "blocked", reasons: [`swap failed (${err.code}) and rollback failed (${back.code}); journal kept for recover`] };
      rmSync(staged, { recursive: true, force: true });
      rmSync(journal, { force: true });
      if (BUSY_CODES.has(err.code)) return { name: skill.name, action: "deferred", reasons: [`old version kept: ${err.code} moving the new version into place`], code: err.code };
      throw err;
    }
    crashPoint("after-swap");
    logCommit(targetRoot, transaction);
    if (backup && !keepBackup) rmSync(backup, { recursive: true, force: true });
    rmSync(journal, { force: true });
    const result = { name: skill.name, action: { install: "installed", update: "updated", repair: "repaired" }[plan.action], reasons: [], artifact: src.artifact };
    if (keepBackup) result.backup = backup;
    return result;
  });
}

/** Remove a managed install. Refuses foreign entries and local modifications. */
export function uninstallSkill({ targetRoot, hosts, host, name }) {
  validateName(name);
  targetRoot = resolveTarget({ targetRoot, hosts, host });
  if (!existsSync(targetRoot)) return { name, action: "absent", reasons: [] };
  return withLock(targetRoot, name, () => {
    const st = inspect(targetRoot, name, null);
    if (st.kind === "absent") return { name, action: "absent", reasons: [] };
    if (st.kind === "foreign") return { name, action: "blocked", reasons: [`not installed by this installer (${st.foreignReason})`] };
    if (st.busy.length) return { name, action: "deferred", reasons: [`in use by another process (unreadable: ${st.busy.join(", ")})`], code: "EBUSY" };
    if (st.missingFiles.length) return { name, action: "blocked", reasons: [`${DRIFT.MISSING}: ${st.missingFiles.join(", ")}`] };
    if (destroysLocalBytes(st)) return { name, action: "blocked", reasons: [`${DRIFT.LOCALLY_MODIFIED}: ${[...st.modified, ...st.unknown].join(", ")}`] };
    const id = `${name}-${token()}`;
    const trash = stateDir(targetRoot, "trash", id);
    mkdirSync(dirname(trash), { recursive: true });
    const journal = stateDir(targetRoot, "journal", `${name}.json`);
    const transaction = {
      schemaVersion: SCHEMA_VERSION, op: "uninstall", name, staged: null, backup: id, keepBackup: false,
      source: st.receipt.source, sourceRef: st.receipt.sourceRef, artifact: st.receipt.hashes.artifact,
      before: st.snapshot, after: null,
    };
    writeJournal(journal, transaction);
    const err = tryRename(join(targetRoot, name), trash);
    if (err) {
      unlinkSync(journal);
      if (BUSY_CODES.has(err.code)) return { name, action: "deferred", reasons: [`kept: ${err.code} renaming the installed dir`], code: err.code };
      throw err;
    }
    crashPoint("after-trash");
    if (!matches(trash, targetRoot, name, transaction.before)) {
      renameSync(trash, join(targetRoot, name));
      unlinkSync(journal);
      return { name, action: "blocked", reasons: ["installed copy changed before removal"] };
    }
    logCommit(targetRoot, transaction);
    rmSync(trash, { recursive: true, force: true });
    unlinkSync(journal);
    return { name, action: "uninstalled", reasons: [] };
  });
}

// --- resolving repo skills ----------------------------------------------------------------

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function gitHead(cwd) {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "unversioned";
  }
}

/** ResolvedSkill for a directory; repo dirs get the "parking-agents:" namespace. */
export function resolveSkillDir(dir, { tier = 3, name } = {}) {
  const abs = resolve(dir);
  const rel = relative(repoRoot, abs);
  const inRepo = rel && !rel.startsWith("..") && !isAbsolute(rel);
  const alias = join(abs, ".install-name");
  return {
    name: name ?? (existsSync(alias) ? readFileSync(alias, "utf8").trim() : abs.split(sep).pop()),
    tier,
    source: inRepo ? `parking-agents:${rel.split(sep).join("/")}` : `local:${sha256(abs)}/${basename(abs)}`,
    sourceRef: inRepo ? gitHead(repoRoot) : "unversioned",
    dir: abs,
  };
}

// --- AC-1 baseline (read-only) ------------------------------------------------------------

function describeLink(path) {
  let target;
  let dangling = false;
  try {
    target = realpathSync(path);
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
    dangling = true;
    target = resolve(dirname(path), readlinkSync(path));
  }
  const rel = relative(join(repoRoot, "skills"), target);
  const repo = Boolean(rel && rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel));
  return { dangling, repo, category: repo ? rel.split(sep)[0] : null };
}

/** Read-only census of every registered host skills directory. */
export async function scanBaseline() {
  const { resolveAllUniqueLocations, resolveLocationReaders } = await import("./agent-registry.mjs");
  return resolveAllUniqueLocations().map((loc) => {
    const row = {
      id: loc.locationIds.join("+"), locationIds: loc.locationIds, readers: resolveLocationReaders(loc.key),
      exists: existsSync(loc.path), links: 0, repoLinks: 0, danglingRepoLinks: 0,
      realDirs: 0, receiptDirs: 0, files: 0, hostMetadata: 0, entries: []
    };
    if (!row.exists) return row;
    for (const e of readdirSync(loc.path)) {
      const path = join(loc.path, e);
      const kind = entryKind(path);
      const entry = { name: e, kind };
      if (e.startsWith(".") || e.startsWith("_")) row.hostMetadata++;
      else if (kind === "link") {
        row.links++;
        Object.assign(entry, describeLink(path));
        if (entry.repo && entry.dangling) row.danglingRepoLinks++;
        else if (entry.repo) row.repoLinks++;
      } else if (kind === "dir") readReceipt(path) ? row.receiptDirs++ : row.realDirs++;
      else row.files++;
      row.entries.push(entry);
    }
    return row;
  });
}

// --- CLI ------------------------------------------------------------------------------------

function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  const opts = { cmd, skillDirs: [], names: [] };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    const next = () => {
      if (!rest[++i] || rest[i].startsWith("--")) throw new Error(`${a} requires a value`);
      return rest[i];
    };
    if (a === "--target") opts.target = next();
    else if (a === "--skill-dir") opts.skillDirs.push(next());
    else if (a === "--name") opts.names.push(next());
    else if (a === "--tier") opts.tier = Number(next());
    else if (a === "--host") opts.host = next();
    else if (a === "--out") opts.out = next();
    else if (a === "--force") opts.force = true;
    else if (a === "--json") opts.json = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  return opts;
}

const USAGE = `usage:
  node scripts/skill-install-copy.mjs install|update --target <dir> --skill-dir <dir> [--tier 1|2|3] [--host id] [--force] [--json]
  node scripts/skill-install-copy.mjs status    --target <dir> [--skill-dir <dir>]... [--name <name>] [--json]
  node scripts/skill-install-copy.mjs uninstall --target <dir> --name <name> [--json]
  node scripts/skill-install-copy.mjs recover   --target <dir> [--json]
  node scripts/skill-install-copy.mjs baseline  [--out <file>]   (read-only scan of every registered host dir)
exit codes: 0 ok, 1 blocked/error, 75 deferred (target in use; old version kept)`;

async function main(argv) {
  const o = parseArgs(argv);
  const print = (v, text) => console.log(o.json ? JSON.stringify(v, null, 2) : text);
  const report = (r) => {
    print(r, `${r.name}: ${r.action}${r.reasons?.length ? ` — ${r.reasons.join("; ")}` : ""}`);
    return r.action === "deferred" ? 75 : r.action === "blocked" ? 1 : 0;
  };
  const skills = o.skillDirs.map((d) => resolveSkillDir(d, { tier: o.tier ?? 3 }));
  if (o.cmd === "baseline") {
    const rows = await scanBaseline();
    const out = resolve(o.out ?? join(repoRoot, ".upstream-sync", "skill-install-baseline.json"));
    writeJsonAtomic(out, { schemaVersion: 1, scannedAt: new Date().toISOString(), locations: rows });
    for (const r of rows) console.log(`${r.id.padEnd(14)} ${r.exists ? `links=${r.links} repoLinks=${r.repoLinks} danglingRepoLinks=${r.danglingRepoLinks} realDirs=${r.realDirs} receiptDirs=${r.receiptDirs} files=${r.files} hostMetadata=${r.hostMetadata}` : "absent"}`);
    console.log(`baseline written (${rows.length} locations)`);
    return 0;
  }
  if (!o.target) throw new Error("--target is required");
  if (o.cmd === "install" || o.cmd === "update") {
    if (skills.length !== 1) throw new Error("exactly one --skill-dir is required");
    return report(installSkill({ targetRoot: o.target, skill: skills[0], force: o.force, mode: o.cmd, host: o.host ?? null }));
  }
  if (o.cmd === "status") {
    const rows = status({ targetRoot: o.target, skills, names: o.names });
    print(rows, rows.map(r => {
      const flags = [...r.states];
      if (r.busy.length) flags.push(`busy: ${r.busy.length} unreadable`);
      if (r.foreignReason) flags.push(r.foreignReason);
      return `${r.name}: ${r.kind} [${flags.join(", ") || "clean"}]`;
    }).join("\n") || "no managed skills");
    return 0;
  }
  if (o.cmd === "uninstall") {
    if (o.names.length !== 1) throw new Error("exactly one --name is required");
    return report(uninstallSkill({ targetRoot: o.target, name: o.names[0] }));
  }
  if (o.cmd === "recover") {
    const r = recover({ targetRoot: o.target });
    print(r, `recovered ${r.actions.length}, pending ${r.pending.length}${r.actions.map((a) => `\n  ${a.name}: ${a.result}`).join("")}`);
    return r.pending.length ? 75 : 0;
  }
  console.error(USAGE);
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (err) => {
      console.error(`ERROR: ${err.message}`);
      process.exit(1);
    },
  );
}
