#!/usr/bin/env node
/**
 * Installs independent skill copies and reports drift against their receipts.
 *
 * Data shapes
 *   ResolvedSkill { name, tier, source, sourceRef, dir, upstreamHash?, rulesHash?,
 *                   manifest?: string[], includeUntracked?: string[], excludeUntracked?: string[],
 *                   delegated?: { manager, entry } }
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
 *
 * Links to a skill directory go through the same lock and recovery. A swap with a link on
 * either side is journaled as Swap (see "link transactions"). The directory holding a shared
 * copy also keeps LINK_INDEX, the links created to it, so a later uninstall still finds them
 * after an environment variable has moved a host directory.
 */

import { publication, safePath } from "./skill-install-publication.mjs";
import { pidAlive, renameWithRetry, sleepSync, writeJsonAtomic } from "./skill-fs-primitives.mjs";
import { createHash, randomBytes } from "node:crypto";
import {
  appendFileSync,
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  readSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { displayHomePath, resolveAllUniqueLocations, userHome } from "./agent-registry.mjs";
import {
  expectedRepoInstallName, fileId, isInside, isReadableRegularFile, isSafeDirEntryName, isValidManagedSkillName,
  normalizePathForCompare, physicalPath, readLinkDestination, realOrNull, resolveStoredLinkTarget, sameEntry, samePhysicalPath, slotId,
} from "./skill-paths.mjs";
import { deriveView } from "./skill-install-state.mjs";
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from "node:path";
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
const SOURCE_RE = /^[a-z0-9][a-z0-9-]*:./i;
const HASH_RE = /^sha256:[a-f0-9]{64}$/;

function validateName(name) {
  if (!isValidManagedSkillName(name)) {
    throw Object.assign(new Error(`invalid install name: ${name}`), { status: 400, code: "bad_request" });
  }
}

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const byUtf8 = (a, b) => Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
const MAX_SKILL_MD_BYTES = 64 * 1024;

function capUtf8(buf, maxBytes = MAX_SKILL_MD_BYTES) {
  if (buf.length <= maxBytes) return { text: buf.toString("utf8"), truncated: false };
  let end = maxBytes;
  while (end > 0 && (buf[end] & 0xc0) === 0x80) end -= 1;
  return { text: buf.subarray(0, end).toString("utf8"), truncated: true };
}

function parseSkillMdMeta(mdText) {
  const clean = String(mdText ?? "").replace(/^\uFEFF/, "");
  const fmMatch = clean.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!fmMatch) return { declaredName: null, description: null };
  const lines = fmMatch[1].split(/\r?\n/);
  const readKey = (key) => {
    const re = new RegExp(`^${key}:\\s*(.*)$`);
    for (let i = 0; i < lines.length; i += 1) {
      const m = lines[i].match(re);
      if (!m) continue;
      const inline = m[1].trim();
      if (inline && !/^[|>][-+]?$/.test(inline)) {
        return inline.replace(/^["']|["']$/g, "").trim() || null;
      }
      const block = [];
      for (let j = i + 1; j < lines.length; j += 1) {
        if (/^[a-zA-Z0-9_-]+:/.test(lines[j])) break;
        const trimmed = lines[j].trim();
        if (trimmed) block.push(trimmed);
      }
      return block.join(" ").replace(/^["']|["']$/g, "").trim() || null;
    }
    return null;
  };
  return { declaredName: readKey("name"), description: readKey("description") };
}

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
        typeof r.source !== "string" || !SOURCE_RE.test(r.source) || typeof r.sourceRef !== "string" || !r.sourceRef ||
        typeof r.installedAt !== "string" || !Number.isFinite(Date.parse(r.installedAt)) ||
        !["upstream", "rules"].every(key => r.hashes?.[key] === null || typeof r.hashes?.[key] === "string") ||
        !Array.isArray(r.files) || !r.files.some(f => f?.path === "SKILL.md")) return null;
    let previous = "";
    for (const f of r.files) {
      if (!safePath(f?.path) || byUtf8(f.path, previous) <= 0 ||
          !Number.isSafeInteger(f.size) || f.size < 0 || !/^[a-f0-9]{64}$/.test(f.sha256)) return null;
      previous = f.path;
    }
    if (r.included !== undefined && (!Array.isArray(r.included) ||
        r.included.some(p => !r.files.some(f => f.path === p)))) return null;
    if (r.excluded !== undefined && (!Array.isArray(r.excluded) ||
        r.excluded.some(p => !safePath(p) || r.files.some(f => f.path === p)))) return null;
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

function matchesUnmanagedDir(dir, expectedArtifact) {
  if (!expectedArtifact || entryKind(dir) !== "dir" || entryKind(join(dir, RECEIPT_FILE)) !== "absent") return false;
  const tree = scanTree(dir, { strict: false });
  return !tree.irregular.length && !tree.busy.length && tree.artifact === expectedArtifact;
}

const receiptHash = receipt => "sha256:" + sha256(JSON.stringify(receipt.files));

/**
 * Only the receipt this transaction moved away may vouch for the files in `dir`: any other valid
 * receipt could list files that exist nowhere else.
 */
function holdsNothingUnique(dir, replacement, root, name, expectedReceiptHash) {
  if (entryKind(dir) !== "dir") return false;
  const tree = scanTree(dir, { strict: false });
  if (tree.irregular.length || tree.busy.length) return false;
  const current = entryKind(replacement) === "dir" ? scanTree(replacement, { strict: false }).files : [];
  const receipt = readReceipt(dir, root, name);
  // Journals of older installers carry no receipt hash, so no receipt found here can be trusted.
  const own = receipt && expectedReceiptHash && receiptHash(receipt) === expectedReceiptHash ? receipt.files : [];
  const known = new Set([...own, ...current].map(f => `${f.path}\0${f.sha256}`));
  return tree.files.every(f => known.has(`${f.path}\0${f.sha256}`));
}

export function changes(before, after, busy = []) {
  const base = new Map(before.map(f => [f.path, f]));
  const added = [], modified = [];
  for (const f of after) {
    const old = base.get(f.path);
    if (!old) added.push(f.path);
    else if (old.sha256 !== f.sha256 || old.size !== f.size) modified.push(f.path);
    base.delete(f.path);
  }
  for (const path of busy) base.delete(path);
  return { added, modified, missing: [...base.keys()] };
}

function sourceManifest(skill, cache) {
  if (!skill) return { error: "source not supplied" };
  if (skill.delegated) {
    const hint = skill.delegated?.entry?.installHint;
    return { error: hint ? `delegated: ${hint}` : "delegated installation", delegated: skill.delegated };
  }
  if (skill.sourceError) return { error: String(skill.sourceError) };
  const key = JSON.stringify([skill.dir, skill.source, skill.sourceRef, skill.rulesHash,
    skill.upstreamHash, skill.manifest, skill.expectedFiles, skill.expectedArtifact,
    skill.includeUntracked, skill.excludeUntracked, skill.previousIncludes, skill.previousExcludes]);
  if (cache?.has(key)) return cache.get(key);
  let result;
  try {
    validateSkill(skill);
    if (entryKind(skill.dir) !== "dir") throw Error("source directory unavailable");
    if (skill.expectedFiles || skill.expectedArtifact) {
      const fullTree = scanTree(skill.dir, { strict: true });
      const actualByPath = new Map(fullTree.files.map((f) => [f.path, f]));
      if (skill.expectedFiles) {
        const expEntries = Object.entries(skill.expectedFiles).map(([p, h]) => [
          p,
          String(h).trim().replace(/^sha256:/i, "").toLowerCase(),
        ]);
        const expMap = new Map(expEntries);
        for (const [expPath, expSha] of expMap.entries()) {
          const act = actualByPath.get(expPath);
          if (!act) throw Error(`SHA-256 mismatch: missing cached file ${expPath}`);
          if (act.sha256 !== expSha) {
            throw Error(`SHA-256 mismatch for ${expPath}: expected ${expSha}, got ${act.sha256}`);
          }
        }
        for (const actPath of actualByPath.keys()) {
          if (!expMap.has(actPath)) throw Error(`SHA-256 mismatch: unexpected cached file ${actPath}`);
        }
      }
      if (skill.expectedArtifact) {
        const expArt = skill.expectedArtifact.startsWith("sha256:")
          ? skill.expectedArtifact.toLowerCase()
          : `sha256:${String(skill.expectedArtifact).toLowerCase()}`;
        if (fullTree.artifact !== expArt) {
          throw Error(`SHA-256 mismatch: expected artifact ${expArt}, got ${fullTree.artifact}`);
        }
      }
    }
    const { paths, digests, ...meta } = publication(skill, cache);
    const tree = paths ? hashFiles(skill.dir, paths, cache) : scanTree(skill.dir);
    result = { ...meta, files: tree.files, artifact: tree.artifact };
    if (!tree.files.some(f => f.path === "SKILL.md")) result.error = "publication missing SKILL.md";
    if (digests && tree.files.some(f => digests.get(f.path) !== f.sha256))
      result.error = "publication differs from upstream lock";
    if (meta.pending.length) result.error = "untracked files need explicit inclusion: " + meta.pending.join(", ");
  } catch (err) {
    result = { error: err.message };
  }
  cache?.set(key, result);
  return result;
}

function hashFiles(dir, paths, cache) {
  const files = paths.sort(byUtf8).map(path => {
    const key = "file:" + join(dir, path);
    if (cache?.has(key)) return cache.get(key);
    const bytes = readFileSync(join(dir, path));
    const file = { path, size: bytes.length, sha256: sha256(bytes) };
    cache?.set(key, file);
    return file;
  });
  return { files, artifact: artifactHash(files) };
}

function previousInstall(root, name, skill) {
  const path = stateDir(root, "log.jsonl");
  if (entryKind(stateDir(root)) !== "dir" || entryKind(path) !== "file") return null;
  for (const line of readFileSync(path, "utf8").trim().split("\n").reverse()) {
    if (!line) continue;
    const row = JSON.parse(line);
    // "link" ends the copy as well: the slot has been a link since.
    if (row.name === name) return !["uninstall", "link"].includes(row.op) && (!skill || skill.source === row.source) ? row : null;
  }
  return null;
}

export function overlapsSource(root, skill) {
  if (!skill.dir || skill.delegated) return false;
  const inside = (base, file) => {
    const rel = relative(base, file);
    return !isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep);
  };
  const source = physicalPath(skill.dir);
  const target = physicalPath(root);
  return inside(source, target) || inside(join(target, skill.name), source);
}

function inferRoot(skill, fallback = repoRoot) {
  if (skill?.repoRoot) return resolve(skill.repoRoot);
  if (skill?.tier !== 1 && skill?.dir && typeof skill.source === "string" && skill.source.startsWith("parking-agents:")) {
    const rel = skill.source.slice("parking-agents:".length);
    if (safePath(rel)) return resolve(skill.dir, ...rel.split("/").map(() => ".."));
  }
  return fallback;
}

function readLifecycleConfig(root = repoRoot) {
  const file = join(resolve(root), "config", "skill-lifecycle.json");
  if (entryKind(file) !== "file") return null;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    return parsed?.schemaVersion === 1 ? parsed : null;
  } catch {
    return null;
  }
}

export function retiredRecord(receiptSource, installedName, root = repoRoot) {
  if (typeof receiptSource !== "string" || !receiptSource.startsWith("parking-agents:skills/")) return null;
  const rel = receiptSource.slice("parking-agents:".length);
  if (!safePath(rel)) return null;
  const cfg = readLifecycleConfig(root);
  const entry = cfg?.retired?.find(r => r?.source === receiptSource && r?.name === installedName);
  if (!entry) return null;
  const resolvedRoot = resolve(root);
  const dir = join(resolvedRoot, ...rel.split("/"));
  if (existsSync(join(dir, "SKILL.md")) && resolveSkillDir(dir, { root: resolvedRoot }).name === installedName) {
    return null;
  }
  if (rel.startsWith("skills/third-party/")) {
    const lockPath = join(resolvedRoot, "config", "upstream-skills.lock.json");
    if (entryKind(lockPath) === "file") {
      try {
        const lock = JSON.parse(readFileSync(lockPath, "utf8"));
        const files = lock?.sources?.[rel.split("/")[2]]?.files;
        if (files && Object.hasOwn(files, rel + "/SKILL.md")) {
          if (!existsSync(join(dir, "SKILL.md"))) return null;
          if (!Object.hasOwn(files, rel + "/.install-name") && basename(dir) === installedName) return null;
        }
      } catch {
        return null;
      }
    }
  }
  return entry;
}

export function isRetiredRepoSource(receiptSource, installedName, root = repoRoot) {
  return Boolean(retiredRecord(receiptSource, installedName, root));
}

// Files a skill writes into its own installed copy while running. The
// publication never lists them; one that does (the path is in the receipt)
// stays managed like any other file.
const isRuntimeCache = (path) => /(^|\/)__pycache__\//.test(path) || path.endsWith(".pyc");

function preservedFilesFor(receiptSource, root = repoRoot) {
  if (typeof receiptSource !== "string") return new Set();
  const list = readLifecycleConfig(root)?.preservedUserFiles?.[receiptSource];
  if (!Array.isArray(list)) return new Set();
  return new Set(list.filter(p => safePath(p)));
}

const isAdoptedLocal = (receipt) =>
  Boolean(receipt?.source?.startsWith("local:") && receipt?.sourceRef === "adopted");
const isExternalManaged = (receipt) =>
  typeof receipt?.source === "string" && receipt.source.startsWith("external:");

// Pass one new Map per read-only refresh across all target locations.
// Mutations never accept that cache.
export function inspect(targetRoot, name, skill = null, cache, { root } = {}) {
  const effectiveRoot = root ?? inferRoot(skill);
  validateName(name);
  const installDir = resolve(targetRoot, name);
  const st = { name, installDir, sourceDir: skill?.dir, source: skill?.source, publication: {}, retired: false,
    kind: "absent", states: [], modified: [], missingFiles: [], unknown: [], preservedUserFiles: [], busy: [], receipt: null,
    sourceArtifact: null, sourceChanged: false, localChanged: false, versionChanged: false };
  try {
    const kind = entryKind(installDir);
    const receipt = kind === "dir" ? readReceipt(installDir) : null;
    const standaloneLocal = !skill && isAdoptedLocal(receipt);
    const standaloneExternal = !skill && isExternalManaged(receipt);
    const standalone = standaloneLocal || standaloneExternal;
    const selected = (receipt?.included?.length || receipt?.excluded?.length) && receipt.source === skill?.source
      ? { ...skill, previousIncludes: receipt.included, previousExcludes: receipt.excluded } : skill;
    const src = standalone
      ? {}
      : skill && overlapsSource(targetRoot, skill)
        ? { error: "source and installation overlap" } : sourceManifest(selected, cache);
    st.publication = src;
    st.sourceArtifact = src.error ? null : (src.artifact ?? null);
    if (standaloneLocal) st.localAdopted = true;
    if (standaloneExternal) st.externalManaged = true;
    if (src.delegated) return { ...st, kind: "delegated", state: "delegated", allowedActions: [] };
    if (kind === "absent") {
      st.states.push(DRIFT.MISSING);
      st.previousInstall = previousInstall(targetRoot, name, skill);
    } else {
      if (!receipt) {
        st.kind = "foreign";
        if (kind === "link") st.link = readlinkSync(installDir);
        st.foreignReason = kind === "link" ? "link/junction" : kind === "dir" ? "no receipt" : kind;
      } else {
        st.kind = "managed";
        st.receipt = receipt;
        compare(st, skill, scanTree(installDir, { strict: false }), effectiveRoot);
      }
    }
    st.retired = !skill && st.receipt?.installer === INSTALLER_ID && isRetiredRepoSource(st.receipt.source, name, effectiveRoot);
  } catch (err) {
    st.kind = "busy";
    st.error = err.message;
    st.busy.push(err.path ? relative(installDir, err.path) : RECEIPT_FILE);
  }
  Object.assign(st, deriveView(st));
  st.preview = "sha256:" + sha256(JSON.stringify([installDir, name, skill?.source, skill?.dir,
    skill?.tier, st.publication, st.kind, st.snapshot, st.link, st.state, st.previousInstall, st.retired, st.preservedUserFiles]));
  return st;
}

function compare(st, skill, actual, root = repoRoot) {
  const { receipt, publication: src } = st;
  const preservedAllow = preservedFilesFor(receipt.source, root);
  const receiptPaths = new Set(receipt.files.map(f => f.path));
  const preservedSet = new Set(
    actual.files
      .filter(f => preservedAllow.has(f.path) && !receiptPaths.has(f.path) && !actual.irregular.includes(f.path) && !actual.busy.includes(f.path))
      .map(f => f.path),
  );
  st.preservedUserFiles = [...preservedSet].sort(byUtf8);
  const managedFiles = actual.files.filter(f => !preservedSet.has(f.path) && (receiptPaths.has(f.path) || !isRuntimeCache(f.path)));
  const managedArtifact = managedFiles.length === actual.files.length ? actual.artifact : artifactHash(managedFiles);
  st.snapshot = snapshot(receipt, actual);
  st.busy = actual.busy;
  st.installedFiles = actual.files;
  st.localChanges = changes(receipt.files, managedFiles, actual.busy);
  st.modified = st.localChanges.modified;
  st.missingFiles = st.localChanges.missing;
  st.unknown = st.localChanges.added.concat(actual.irregular,
    actual.busy.filter(p => !receipt.files.some(f => f.path === p) && !preservedAllow.has(p)));
  if (st.modified.length) st.states.push(DRIFT.LOCALLY_MODIFIED);
  if (st.missingFiles.length) st.states.push(DRIFT.MISSING);
  if (st.unknown.length) st.states.push(DRIFT.UNKNOWN_FILES);
  st.localChanged = st.states.length > 0;
  if (skill && (skill.source !== receipt.source || skill.name !== st.name)) st.sourceMismatch = skill.source;
  if (!skill && (isAdoptedLocal(receipt) || isExternalManaged(receipt))) {
    st.aligned = !st.localChanged && !actual.irregular.length && !actual.busy.length;
    return;
  }
  if (src.error || st.sourceMismatch) {
    st.states.push(DRIFT.SOURCE_UNREACHABLE);
    return;
  }
  st.sourceChanges = changes(receipt.files, src.files);
  st.sourceChanged = src.artifact !== receipt.hashes.artifact;
  st.aligned = !actual.irregular.length && !actual.busy.length && src.artifact === managedArtifact;
  st.versionChanged = skill.tier !== receipt.tier ||
    (skill.tier !== 3 && (src.sourceRef !== receipt.sourceRef || (src.tag ?? null) !== (receipt.tag ?? null))) ||
    src.upstreamHash !== receipt.hashes.upstream || src.rulesHash !== receipt.hashes.rules;
  if (st.sourceChanged || st.versionChanged) st.states.push(DRIFT.SOURCE_UPDATED);
}

/** Local drift that a replacement or removal would destroy irrecoverably. */
const destroysLocalBytes = (st) => st.modified.length > 0 || st.unknown.length > 0;

/** Read-only inspection of a foreign link/directory candidate for adoption (#269). */
export function inspectForeign(targetRoot, name) {
  if (!isSafeDirEntryName(name)) {
    throw Object.assign(new Error(`invalid directory entry name: ${String(name)}`), { status: 400, code: "bad_request" });
  }
  const validManagedName = isValidManagedSkillName(name);
  const invalidManagedReason = validManagedName
    ? null
    : `非法受管技能名 (${name})：仅允许字母、数字、点、下划线与连字符，且不能以点结尾`;
  const root = resolve(targetRoot);
  const installDir = join(root, name);
  const res = {
    name,
    installDir,
    kind: "absent",
    adoptable: false,
    ...(invalidManagedReason ? { adoptReason: invalidManagedReason } : {}),
    reasons: [],
    linkTarget: null,
    resolvedTarget: null,
    declaredName: null,
    description: null,
    skillMdText: null,
    skillMdTruncated: false,
    files: [],
    totalBytes: 0,
    artifact: null,
    busy: [],
    preview: "",
  };
  const finalize = () => {
    if (!validManagedName) {
      res.adoptable = false;
      if (!res.adoptReason) res.adoptReason = invalidManagedReason;
      if (res.kind !== "absent" && !res.reasons.includes(invalidManagedReason)) {
        res.reasons.push(invalidManagedReason);
      }
    }
    res.preview =
      "sha256:" +
      sha256(
        JSON.stringify([
          res.installDir,
          res.name,
          res.kind,
          res.adoptable,
          res.reasons,
          res.linkTarget,
          res.resolvedTarget,
          res.artifact,
        ]),
      );
    return res;
  };

  let ek;
  try {
    ek = entryKind(installDir);
  } catch (err) {
    res.kind = "anomaly";
    res.reasons.push(err.message);
    if (BUSY_CODES.has(err.code)) res.busy.push(name);
    return finalize();
  }

  if (ek === "absent") {
    res.kind = "absent";
    res.reasons.push("entry does not exist");
    return finalize();
  }

  let scanDir = null;
  if (ek === "link") {
    res.linkTarget = readlinkSync(installDir);
    res.resolvedTarget = resolve(resolveStoredLinkTarget(installDir, res.linkTarget));
    let realTarget;
    try {
      realTarget = resolve(realpathSync.native(installDir));
      res.resolvedTarget = realTarget;
    } catch (err) {
      res.kind = "broken-link";
      res.reasons.push(err.code === "ENOENT" ? "dangling link target" : err.message);
      return finalize();
    }
    let targetSt;
    try {
      targetSt = statSync(realTarget);
    } catch (err) {
      res.kind = "broken-link";
      res.reasons.push(err.message);
      return finalize();
    }
    if (!targetSt.isDirectory()) {
      res.kind = "broken-link";
      res.reasons.push("link target is not a directory");
      return finalize();
    }
    if (entryKind(join(realTarget, "SKILL.md")) === "absent") {
      res.kind = "broken-link";
      res.reasons.push("missing SKILL.md");
      return finalize();
    }
    res.kind = "foreign-link";
    const physRoot = physicalPath(root);
    const insideDir = (base, candidate) => {
      const rel = relative(base, candidate);
      return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep));
    };
    if (insideDir(realTarget, physRoot) || insideDir(physRoot, realTarget)) {
      res.reasons.push("link target overlaps target directory");
    }
    scanDir = realTarget;
  } else if (ek === "dir") {
    const receipt = readReceipt(installDir, root, name);
    if (receipt) {
      res.kind = "managed";
      res.reasons.push("already managed by this installer");
      return finalize();
    }
    if (entryKind(join(installDir, RECEIPT_FILE)) !== "absent") {
      res.kind = "anomaly";
      res.reasons.push(`contains invalid ${RECEIPT_FILE}`);
      return finalize();
    }
    if (entryKind(join(installDir, "SKILL.md")) === "absent") {
      res.kind = "anomaly";
      res.reasons.push("missing SKILL.md");
      return finalize();
    }
    res.kind = "foreign-dir";
    scanDir = installDir;
  } else {
    res.kind = "anomaly";
    res.reasons.push("entry is not a directory or link");
    return finalize();
  }

  const tree = scanTree(scanDir, { strict: false });
  res.files = tree.files;
  res.totalBytes = tree.files.reduce((sum, f) => sum + f.size, 0);
  res.artifact = tree.artifact;
  res.busy = [...tree.busy];

  if (!tree.files.some((f) => f.path === "SKILL.md")) {
    res.reasons.push("missing regular SKILL.md");
  } else {
    try {
      const rawMd = readFileSync(join(scanDir, "SKILL.md"));
      const capped = capUtf8(rawMd);
      res.skillMdText = capped.text;
      res.skillMdTruncated = capped.truncated;
      const meta = parseSkillMdMeta(capped.text);
      res.declaredName = meta.declaredName;
      res.description = meta.description;
    } catch (err) {
      if (BUSY_CODES.has(err.code)) {
        if (!res.busy.includes("SKILL.md")) res.busy.push("SKILL.md");
      } else {
        throw err;
      }
    }
  }

  for (const f of tree.files) {
    if (!safePath(f.path)) res.reasons.push(`unsafe file path: ${f.path}`);
  }
  if (tree.irregular.length > 0) {
    res.reasons.push(`contains non-regular entries: ${tree.irregular.join(", ")}`);
  }
  if (res.busy.length > 0) {
    res.reasons.push(`files in use: ${res.busy.join(", ")}`);
  }
  res.adoptable = res.reasons.length === 0;
  return finalize();
}

export function status({ targetRoot, hosts, host, skills = [], names = [], cache = new Map(), discover = true }) {
  targetRoot = resolveTarget({ targetRoot, hosts, host });
  const byName = new Map(skills.map((s) => [s.name, s]));
  const all = new Set([...byName.keys(), ...names]);
  if (discover && existsSync(targetRoot)) {
    for (const e of readdirSync(targetRoot, { withFileTypes: true })) {
      if (e.isDirectory() && isValidManagedSkillName(e.name) &&
          existsSync(join(targetRoot, e.name, RECEIPT_FILE))) all.add(e.name);
    }
  }
  return [...all].sort(byUtf8).map((n) => inspect(targetRoot, n, byName.get(n) ?? null, cache));
}

// --- planning ---------------------------------------------------------------------

export function validateSkill(skill) {
  for (const k of ["name", "source", "sourceRef", "dir"]) {
    if (typeof skill?.[k] !== "string" || !skill[k]) throw new Error(`ResolvedSkill.${k} is required`);
  }
  if (![1, 2, 3].includes(skill.tier)) throw new Error("ResolvedSkill.tier must be 1, 2 or 3");
  validateName(skill.name);
  if (/^local:[a-f0-9]{64}\//.test(skill.source) &&
      skill.source !== "local:" + sha256(resolve(skill.dir)) + "/" + basename(skill.dir))
    throw Error("local source directory mismatch");
  if (!SOURCE_RE.test(skill.source)) throw new Error(`source must be namespaced (ns:id): ${skill.source}`);
}

/**
 * Decide what install/update would do without writing anything.
 * action: install | update | repair | refresh | migrate | switch | unchanged | deferred | blocked
 * mode "switch" replaces a managed link with a copy; the caller vouches for the link.
 */
export function planInstall({ targetRoot, hosts, host, skill, force = false, mode = "install", cache, root }) {
  validateSkill(skill);
  targetRoot = resolveTarget({ targetRoot, hosts, host });
  const st = inspect(targetRoot, skill.name, skill, cache, { root });
  const plan = { name: skill.name, action: "blocked", reasons: [], status: st, artifact: st.sourceArtifact, preview: st.preview };
  const block = reason => ({ ...plan, reasons: [reason] });
  if (mode === "migrate") {
    const resolved = resolveSkillDir(skill.dir);
    if (!st.link || !plan.artifact || relative(resolve(targetRoot, st.link), skill.dir) ||
        relative(realpathSync.native(st.installDir), realpathSync.native(skill.dir)) ||
        resolved.name !== skill.name || resolved.source !== skill.source)
      return block(st.publication.error ?? "link does not match source and install name");
    return { ...plan, action: "migrate" };
  }
  if (mode === "switch") {
    if (!st.link) return block("not a link");
    return plan.artifact ? { ...plan, action: "switch" } : block(st.publication.error);
  }
  if (!["install", "update", "repair", "refresh", "restore"].includes(mode)) return block("unknown mode");
  if (st.kind === "foreign") return block(`name taken by an entry this installer did not create (${st.foreignReason})`);
  if (st.sourceMismatch) return block(`installed from ${st.receipt.source}, not ${skill.source}`);
  if (st.busy.length) {
    plan.action = "deferred";
    plan.reasons.push(`installed copy in use by another process (unreadable: ${st.busy.join(", ")}); old version kept`);
    return plan;
  }
  if (!plan.artifact) {
    const errText = String(st.publication.error ?? "");
    return block(errText.startsWith(`${DRIFT.SOURCE_UNREACHABLE}:`) ? errText : `${DRIFT.SOURCE_UNREACHABLE}: ${errText}`);
  }
  if (st.kind === "absent") {
    if (!st.allowedActions.includes(mode)) return block(st.previousInstall ? "previous installation missing; run restore" : "not installed; run install");
    plan.action = "install";
  } else if (mode === "restore") {
    return block("already installed");
  } else if (mode === "refresh") {
    if (!st.aligned) return block("source and installed files must match");
    plan.action = st.state === "synced" ? "unchanged" : "refresh";
  } else if (st.state === "receipt-pending") {
    return block("matching changes require explicit receipt refresh");
  } else if (st.missingFiles.length && mode !== "repair" && !force) {
    return block(`missing: ${st.missingFiles.join(", ")} (use repair)`);
  } else if (destroysLocalBytes(st) && !force) {
    return block(`locally-modified: ${[...st.modified, ...st.unknown].join(", ")} (use --force; the old copy is kept as a backup)`);
  } else if (mode === "repair" && !force && st.missingFiles.some(path => !st.publication.files.some(f => f.path === path))) {
    return block("missing files unavailable in source");
  } else if (st.localChanged) {
    plan.action = (mode !== "repair" || force) && st.sourceChanged ? "update" : "repair";
  } else if (mode === "repair") {
    return block("no local files to repair");
  } else {
    plan.action = st.sourceChanged ? "update" : st.versionChanged ? "refresh" : "unchanged";
  }
  return plan;
}

/**
 * Host target table injection: callers pass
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

function checkState(root) {
  for (const sub of ["", "journal", "staging", "backup", "trash"]) {
    const path = stateDir(root, sub);
    if (!["absent", "dir"].includes(entryKind(path)))
      throw Object.assign(new Error(`invalid installer state directory: ${path}`), { status: 409, code: "installer_state_invalid" });
  }
  if (!["absent", "file"].includes(entryKind(stateDir(root, "log.jsonl"))))
    throw Object.assign(new Error("invalid installer state log"), { status: 409, code: "installer_state_invalid" });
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
      if (owners.length !== 1 || !pid) throw Object.assign(new Error("unrecognized installer lock"), { status: 409, code: "installer_lock" });
      if (pidAlive(pid)) throw Object.assign(new Error(`another installer process (PID ${pid}) holds ${STATE_DIR}/lock`), { status: 409, code: "installer_lock" });
      unlinkSync(join(lock, owners[0]));
    }
    rmdirSync(lock);
  } else if (kind !== "absent") {
    throw Object.assign(new Error("unrecognized installer lock"), { status: 409, code: "installer_lock" });
  }
  const owner = `${process.pid}-${token()}`;
  const temp = stateDir(root, `lock-${owner}`);
  mkdirSync(temp, { recursive: true });
  try {
    writeFileSync(join(temp, owner), "", { flag: "wx" });
    let err = tryRename(temp, lock);
    if (process.platform === "win32") {
      for (const ms of [20, 40, 80, 160, 320]) {
        if (!err || !BUSY_CODES.has(err.code) || entryKind(lock) !== "absent") break;
        sleepSync(ms);
        if (entryKind(lock) !== "absent") break;
        err = tryRename(temp, lock);
      }
    }
    if (err) throw err;
  } catch (err) {
    rmSync(temp, { recursive: true, force: true });
    if (entryKind(lock) !== "absent") throw Object.assign(new Error("another installer process holds the lock"), { status: 409, code: "installer_lock" });
    throw err;
  }
  return () => {
    unlinkSync(join(lock, owner));
    rmdirSync(lock);
  };
}

const heldLocks = new Set();

function withLock(root, name, fn) {
  const key = normalizePathForCompare(physicalPath(root));
  // A write nested in holdLock joins the lock this process already has; recovery ran when it was taken.
  if (heldLocks.has(key)) return { recovery: { actions: [], pending: [] }, ...fn() };
  const release = acquireLock(root);
  heldLocks.add(key);
  try {
    const recovery = recoverLocked(root);
    if (recovery.pending.length) {
      return { name, recovery, action: "blocked", reasons: [`recovery pending for: ${recovery.pending.join(", ")}`] };
    }
    return { recovery, ...fn() };
  } finally {
    heldLocks.delete(key);
    release();
  }
}

/**
 * Run `fn` while `targetRoot` stays locked. Writes to the same directory inside `fn` join this lock,
 * so a caller can check a shared entry, convert the hosts linked to it and remove it as one step.
 * Lock order everywhere: the shared directory first, then a host directory.
 * Throws when a live process holds the lock or a transaction there cannot be recovered.
 */
export function holdLock({ targetRoot, name }, fn) {
  const held = withLock(targetRoot, name, () => ({ value: fn() }));
  if (held.action === "blocked") throw Object.assign(new Error(held.reasons.join(", ")), { status: 409, code: held.code ?? "recovery_pending" });
  return held.value;
}

function committed(root, tx) {
  const log = stateDir(root, "log.jsonl");
  return existsSync(log) && readFileSync(log, "utf8").split("\n").some(line => line && JSON.parse(line).tx === tx);
}

function logCommit(root, j, recovered) {
  const tx = j.txId ?? j.staged ?? j.backup;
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

function trySwapStaged(staged, target) {
  try {
    renameWithRetry(staged, target, { delaysMs: [20, 40, 80, 160, 320] });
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
  if (j?.schemaVersion !== SCHEMA_VERSION || file !== j.name + ".json") return false;
  const { checksum, ...transaction } = j;
  if (sha256(JSON.stringify(transaction)) !== checksum) return false;
  validateName(j.name);
  const id = j.txId ?? j.staged ?? j.backup;
  if (typeof id !== "string" || !id.startsWith(j.name + "-") ||
      !/^[a-z0-9]+-[a-f0-9]{8}$/.test(id.slice(j.name.length + 1))) return false;
  if (SWAP_OPS.includes(j.op)) return validSwap(j);
  if (!["install", "update", "repair", "uninstall", "migrate", "adopt"].includes(j.op) ||
      !HASH_RE.test(j.artifact) || typeof j.keepBackup !== "boolean" ||
      (j.beforeReceiptHash !== undefined && !HASH_RE.test(j.beforeReceiptHash))) return false;
  if (j.op === "migrate") return j.staged === id && j.backup === id && j.keepBackup &&
    typeof j.link === "string" && j.link.length > 0 && HASH_RE.test(j.after);
  if (j.op === "adopt") {
    if (j.staged !== id || j.backup !== id || !j.keepBackup || !HASH_RE.test(j.after)) return false;
    if (j.link !== undefined) return typeof j.link === "string" && j.link.length > 0 && j.before === null;
    return HASH_RE.test(j.before);
  }
  const removes = j.op === "uninstall";
  const creates = j.op === "install";
  return j.staged === (removes ? null : id) && j.backup === (creates ? null : id) &&
    (creates ? j.before === null : HASH_RE.test(j.before)) &&
    (removes ? j.after === null : HASH_RE.test(j.after)) &&
    !(j.keepBackup && (creates || removes));
}

export function linkBackup(root, id) {
  if (basename(id) !== id || !/^[a-z0-9._-]+-[a-z0-9]+-[a-f0-9]{8}$/i.test(id)) throw Error("invalid link backup id");
  const dir = join(dirname(root), "." + basename(root) + "-previous-links");
  if (!["absent", "dir"].includes(entryKind(dir))) throw Error("invalid link archive");
  return join(dir, id);
}

const sameLink = (path, link) => entryKind(path) === "link" && readlinkSync(path) === link;

export function retireLink({ targetRoot, name, link }) {
  validateName(name);
  return withLock(targetRoot, name, () => {
    const path = join(targetRoot, name);
    const backup = linkBackup(targetRoot, name + "-" + token());
    if (!sameLink(path, link) || existsSync(path)) return stale(name);
    mkdirSync(dirname(backup), { recursive: true });
    const err = tryRename(path, backup);
    if (err) return { name, action: "deferred", reasons: [err.message] };
    if (!sameLink(backup, link)) {
      if (entryKind(path) === "absent") renameSync(backup, path);
      return stale(name);
    }
    logCommit(targetRoot, { name, op: "retire", backup, source: link });
    return { name, action: "retired", backup };
  });
}

function recoverOne(root, j, trustedRoot) {
  if (SWAP_OPS.includes(j.op)) return recoverSwap(root, j, trustedRoot);
  const target = join(root, j.name);
  const staged = j.staged && stateDir(root, "staging", j.staged);
  const isLinkOp = j.op === "migrate" || (j.op === "adopt" && Boolean(j.link));
  const isAdoptDir = j.op === "adopt" && !j.link;
  const backup = isLinkOp ? linkBackup(root, j.backup) : j.backup && stateDir(root, j.op === "uninstall" ? "trash" : "backup", j.backup);
  const hasTarget = entryKind(target) !== "absent";
  const hasStage = staged && entryKind(staged) !== "absent";
  const hasBackup = backup && entryKind(backup) !== "absent";
  const valid = (dir, expected) => {
    if (expected === j.before) {
      if (isLinkOp) return sameLink(dir, j.link);
      if (isAdoptDir) return matchesUnmanagedDir(dir, j.before);
    }
    return matches(dir, root, j.name, expected);
  };
  if (isLinkOp && !hasBackup && hasTarget && !sameLink(target, j.link)) return null;
  const tx = j.staged ?? j.backup;
  const alreadyCommitted = Boolean(tx && committed(root, tx));
  // A committed cleanup may have stopped half way. What is left can go only if each file is
  // recorded in its receipt or exists unchanged in the new entry; anything else is user data.
  const disposable = dir => valid(dir, j.before) || (!isLinkOp && holdsNothingUnique(dir, target, root, j.name, j.beforeReceiptHash));

  let result = "completed";
  if (j.op === "uninstall") {
    if (hasTarget) return !hasBackup && valid(target, j.before) ? "rolled-back" : null;
    if (alreadyCommitted) {
      if (hasBackup && !disposable(backup)) return null;
      if (hasBackup) rmSync(backup, { recursive: true, force: true });
      return "completed";
    }
    if (!hasBackup || !valid(backup, j.before)) return null;
    logCommit(root, j, "completed");
    rmSync(backup, { recursive: true, force: true });
    return "completed";
  } else if (hasStage && hasTarget) {
    if (hasBackup || alreadyCommitted || !valid(target, j.before)) return null;
    rmSync(staged, { recursive: true, force: true });
    return "rolled-back";
  } else if (hasStage) {
    if (alreadyCommitted || !valid(staged, j.after) || (backup && (!hasBackup || !valid(backup, j.before)))) return null;
    renameSync(staged, target);
    result = "rolled-forward";
    logCommit(root, j, result);
    if (hasBackup && !j.keepBackup) rmSync(backup, { recursive: true, force: true });
    return result;
  } else if (hasTarget) {
    if (!valid(target, j.after)) {
      return !alreadyCommitted && !hasBackup && valid(target, j.before) ? "rolled-back" : null;
    }
    if (j.keepBackup) {
      if (backup && (!hasBackup || !valid(backup, j.before))) return null;
    } else if (hasBackup && !(alreadyCommitted ? disposable(backup) : valid(backup, j.before))) {
      return null;
    }
    logCommit(root, j, result);
    if (hasBackup && !j.keepBackup) rmSync(backup, { recursive: true, force: true });
    return result;
  } else if (hasBackup && !alreadyCommitted) {
    if (!valid(backup, j.before)) return null;
    renameSync(backup, target);
    return "restored-backup";
  } else {
    return null;
  }
}

function recoverLocked(root, trustedRoot) {
  const actions = [];
  const pending = [];
  const jdir = stateDir(root, "journal");
  if (!existsSync(jdir)) return { actions, pending };
  for (const file of readdirSync(jdir).filter(f => f.endsWith(".json"))) {
    const path = join(jdir, file);
    try {
      if (entryKind(path) !== "file") throw new Error("invalid journal entry");
      const j = JSON.parse(readFileSync(path, "utf8"));
      const result = validJournal(j, file) && recoverOne(root, j, trustedRoot);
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

/** Whether an interrupted transaction waits here. Reads only, so a repeat install stays free of writes. */
export function hasJournal(targetRoot) {
  const dir = stateDir(targetRoot, "journal");
  return entryKind(dir) === "dir" && readdirSync(dir).some(f => f.endsWith(".json"));
}

export function recover({ targetRoot, hosts, host, root }) {
  targetRoot = resolveTarget({ targetRoot, hosts, host });
  if (!existsSync(stateDir(targetRoot))) return { actions: [], pending: [] };
  const release = acquireLock(targetRoot);
  try {
    return recoverLocked(targetRoot, root);
  } finally {
    release();
  }
}

// --- link transactions -------------------------------------------------------------------
//
// Swap journal, for a slot where the old entry, the new entry or both are links:
//   { schemaVersion, op, name, txId, oldKind: "link" | "copy", newKind: "link" | "copy",
//     link        raw target of the old link
//     linkTarget  directory the new link leads to
//     linkKind, oldLinkKind    scope of the new / old link: "repo" (a skill inside the repo) |
//                              "shared" (<canonicalRoot>/<name>)
//     allowedRoot, allowedRootId      (old...) the repo skills/ directory and its `dev:ino`; a "repo"
//                                     link, or a linked shared entry, must stay inside it
//     canonicalRoot, canonicalRootId  (old...) the shared directory of a "shared" link and its `dev:ino`
//     before, after     snapshot of the old / new copy
//     stagedLinkPath    where the new link waits, relative to STATE_DIR
//     backupPath        where the old entry waits, relative to STATE_DIR
//     source, sourceRef, artifact }
// op "link" puts a link in place, "switch" replaces a link with a copy from the source, and
// "materialize" replaces a link to a shared copy with that copy. The backup belongs to this
// transaction only and is removed by txId; the permanent archive of "migrate" is not involved.
// Recovery puts a link in place, the new one or the old one, only while its destination is still one
// the installer may link to. When neither side qualifies, every piece of evidence stays.

const SWAP_OPS = ["link", "switch", "materialize"];

const pointsTo = (path, destination) =>
  entryKind(path) === "link" && normalizePathForCompare(readLinkDestination(path)) === normalizePathForCompare(destination);

const isAbsolutePath = path => typeof path === "string" && isAbsolute(path);
const isRootId = id => id === null || (typeof id === "string" && /^\d+:\d+$/.test(id));

function linkScope(canonicalRoot, root) {
  const allowedRoot = resolve(root, "skills");
  return {
    linkKind: canonicalRoot ? "shared" : "repo",
    allowedRoot, allowedRootId: fileId(allowedRoot),
    canonicalRoot: canonicalRoot ? resolve(canonicalRoot) : null,
    canonicalRootId: canonicalRoot ? fileId(canonicalRoot) : null,
  };
}

/** The journal fields that let recovery judge the old link at `linkPath` before putting it back. */
function oldLinkFields(linkPath, link, root) {
  const destination = resolve(resolveStoredLinkTarget(linkPath, link));
  const scope = linkScope(isInside(destination, resolve(root, "skills")) ? null : dirname(destination), root);
  return {
    oldLinkKind: scope.linkKind, oldAllowedRoot: scope.allowedRoot, oldAllowedRootId: scope.allowedRootId,
    oldCanonicalRoot: scope.canonicalRoot, oldCanonicalRootId: scope.canonicalRootId,
  };
}

const newScope = j => ({
  kind: j.linkKind, destination: j.linkTarget, allowedRoot: j.allowedRoot, allowedRootId: j.allowedRootId,
  canonicalRoot: j.canonicalRoot, canonicalRootId: j.canonicalRootId,
});

const oldScope = (j, linkPath) => ({
  kind: j.oldLinkKind, destination: linkPath && resolve(resolveStoredLinkTarget(linkPath, j.link)),
  allowedRoot: j.oldAllowedRoot, allowedRootId: j.oldAllowedRootId,
  canonicalRoot: j.oldCanonicalRoot, canonicalRootId: j.oldCanonicalRootId,
});

function validLinkScope({ kind, allowedRoot, allowedRootId, canonicalRoot, canonicalRootId }) {
  if (!isAbsolutePath(allowedRoot) || !isRootId(allowedRootId)) return false;
  if (kind === "repo") return canonicalRoot === null && canonicalRootId === null;
  return kind === "shared" && isAbsolutePath(canonicalRoot) && isRootId(canonicalRootId);
}

function validSwap(j) {
  const toLink = j.op === "link";
  const validNewLink = () => isAbsolutePath(j.linkTarget) && validLinkScope(newScope(j)) &&
    (j.linkKind === "repo" || normalizePathForCompare(j.linkTarget) === normalizePathForCompare(join(j.canonicalRoot, j.name)));
  return ["link", "copy"].includes(j.oldKind) && j.newKind === (toLink ? "link" : "copy") && (toLink || j.oldKind === "link") &&
    (j.oldKind === "link"
      ? typeof j.link === "string" && j.link.length > 0 && j.before === null && validLinkScope(oldScope(j))
      : HASH_RE.test(j.before)) &&
    (toLink ? validNewLink() && j.after === null : j.linkTarget === null && HASH_RE.test(j.after) && HASH_RE.test(j.artifact)) &&
    j.stagedLinkPath === (toLink ? "staging/" + j.txId : null) && j.backupPath === "backup/" + j.txId;
}

/**
 * The checks inspectManagedLink applies to a healthy managed link, against the boundary the journal
 * recorded. The boundary itself must be the same directory: a junction put where it was moves it.
 * `trustedRoot` is the repository the caller vouches for, when it has one.
 */
function isAuthorizedLinkDestination({ kind, destination, allowedRoot, allowedRootId, canonicalRoot, canonicalRootId }, name, trustedRoot) {
  const inRepo = path => {
    const real = realOrNull(path);
    const allowed = realOrNull(allowedRoot);
    return Boolean(real && allowed) && fileId(allowed) === allowedRootId &&
      (!trustedRoot || samePhysicalPath(allowedRoot, join(trustedRoot, "skills"))) &&
      isReadableRegularFile(join(real, "SKILL.md")) && expectedRepoInstallName(real) === name && isInside(real, allowed);
  };
  if (kind === "repo") return inRepo(destination);
  const entry = join(canonicalRoot, name);
  if (normalizePathForCompare(destination) !== normalizePathForCompare(entry) || fileId(canonicalRoot) !== canonicalRootId) return false;
  if (entryKind(entry) === "link") return inRepo(entry);
  return entryKind(entry) === "dir" && isReadableRegularFile(join(entry, "SKILL.md")) && Boolean(readReceipt(entry, canonicalRoot, name));
}

function swapView(root, j) {
  const target = join(root, j.name);
  const staged = stateDir(root, "staging", j.txId);
  const backup = stateDir(root, "backup", j.txId);
  return {
    target, staged, backup,
    isOld: path => j.oldKind === "link" ? sameLink(path, j.link) : matches(path, root, j.name, j.before),
    isNew: path => j.newKind === "link" ? pointsTo(path, j.linkTarget) : matches(path, root, j.name, j.after),
  };
}

/** Never descends through a link. */
function dropEntry(path) {
  if (entryKind(path) === "link") unlinkSync(path);
  else rmSync(path, { recursive: true, force: true });
}

const journalPath = (root, name) => stateDir(root, "journal", `${name}.json`);

/**
 * Second half of a swap: the journal is written and the new entry is staged.
 * Returns null once the new entry is in place, otherwise a result that says why the old one was kept.
 */
function commitSwap(root, j) {
  const { target, staged, backup, isOld } = swapView(root, j);
  const { name } = j;
  const abandon = () => {
    dropEntry(staged);
    rmSync(journalPath(root, name), { force: true });
  };
  mkdirSync(dirname(backup), { recursive: true });
  const moved = tryRename(target, backup);
  if (moved) {
    abandon();
    if (BUSY_CODES.has(moved.code)) return { name, action: "deferred", reasons: [`kept: ${moved.code} moving the old entry away`], code: moved.code };
    throw moved;
  }
  // Replacing an entry removes and backs up the old one in a single rename.
  crashPoint("after-trash");
  crashPoint("after-backup");
  const err = !isOld(backup) ? { code: "ESTALE" } : entryKind(target) !== "absent" ? { code: "EEXIST" } : trySwapStaged(staged, target);
  if (err) {
    const back = entryKind(target) === "absent" ? tryRename(backup, target) : { code: "EEXIST" };
    if (back) return { name, action: "blocked", reasons: [`swap failed (${err.code}) and rollback failed (${back.code}); journal kept for recover`] };
    abandon();
    if (err.code === "ESTALE") return stale(name);
    if (BUSY_CODES.has(err.code)) return { name, action: "deferred", reasons: [`kept: ${err.code} moving the new entry into place`], code: err.code };
    throw err;
  }
  crashPoint("after-swap");
  logCommit(root, j);
  dropEntry(backup);
  rmSync(journalPath(root, name), { force: true });
  return null;
}

function recoverSwap(root, j, trustedRoot) {
  const { target, staged, backup, isOld, isNew } = swapView(root, j);
  const [hasTarget, hasStage, hasBackup] = [target, staged, backup].map(path => entryKind(path) !== "absent");
  const untouched = hasTarget && !hasBackup && isOld(target);
  // Putting the old link back writes a link too, so its destination is checked like the new one.
  const restorable = () => j.oldKind !== "link" || isAuthorizedLinkDestination(oldScope(j, target), j.name, trustedRoot);
  if (j.newKind === "link" && !untouched && !isAuthorizedLinkDestination(newScope(j), j.name, trustedRoot)) {
    // The destination moved, left the allowed root or lost its copy since the crash: go back, never forward.
    if (!hasBackup || !isOld(backup) || !restorable()) return null;
    if (hasTarget) {
      if (!pointsTo(target, j.linkTarget)) return null;
      dropEntry(target);
    }
    renameSync(backup, target);
    if (hasStage) dropEntry(staged);
    return "restored-backup";
  }
  if (hasTarget && !hasStage && isNew(target)) {
    if (hasBackup && !isOld(backup)) return null;
    logCommit(root, j, "completed");
    if (hasBackup) dropEntry(backup);
    return "completed";
  }
  if (hasTarget) {
    if (hasBackup || !isOld(target)) return null;
    if (hasStage) dropEntry(staged);
    return "rolled-back";
  }
  if (!hasBackup || !isOld(backup)) return null;
  if (hasStage && isNew(staged)) {
    renameSync(staged, target);
    logCommit(root, j, "rolled-forward");
    dropEntry(backup);
    return "rolled-forward";
  }
  if (!restorable()) return null;
  renameSync(backup, target);
  if (hasStage) dropEntry(staged);
  return "restored-backup";
}

export function createDirLink(destination, linkPath) {
  symlinkSync(resolve(destination), linkPath, process.platform === "win32" ? "junction" : "dir");
}

/**
 * Put a link to `destination` at `<targetRoot>/<name>`.
 *   current        what the caller saw there: { kind: "absent" }, { kind: "link", link, verify } or
 *                  { kind: "copy", preview, skill }. It is checked again under the lock; `verify`
 *                  repeats the ownership check of the old link.
 *   canonicalRoot  set when `destination` is a shared copy: that directory stays locked meanwhile,
 *                  so the copy cannot disappear, and records the link.
 * Result action: linked | unsupported | blocked | deferred. Only "linked" changes the slot.
 */
export function installLink({ targetRoot, name, destination, current, canonicalRoot = null, createLink = createDirLink, root = repoRoot, expectedSlot = null }) {
  validateName(name);
  const target = join(targetRoot, name);
  const place = () => withLock(targetRoot, name, () => {
    if (!isReadableRegularFile(join(destination, "SKILL.md"))) return { name, action: "blocked", reasons: [`联接目标未就绪: ${destination}`] };
    if (expectedSlot && slotId(target) !== expectedSlot) return stale(name);
    let old = null;
    if (current.kind === "absent") {
      if (entryKind(target) !== "absent") return stale(name);
    } else if (current.kind === "link") {
      if (!sameLink(target, current.link) || !current.verify()) return stale(name);
      old = { oldKind: "link", link: current.link, ...oldLinkFields(target, current.link, root), before: null, source: null, sourceRef: null, artifact: null };
    } else {
      const st = inspect(targetRoot, name, current.skill, undefined, { root });
      if (st.preview !== current.preview) return stale(name);
      if (st.kind !== "managed" || st.localChanged || st.preservedUserFiles.length || st.busy.length)
        return { name, action: "blocked", reasons: [st.state] };
      old = { oldKind: "copy", link: null, before: st.snapshot, source: st.receipt.source, sourceRef: st.receipt.sourceRef, artifact: st.receipt.hashes.artifact };
    }
    const attempt = (path) => {
      try {
        createLink(destination, path);
        return null;
      } catch (err) {
        return err.code === "EEXIST" ? stale(name) : { name, action: "unsupported", reasons: [`${err.code ?? err.name}: ${err.message}`] };
      }
    };
    if (!old) return attempt(target) ?? { name, action: "linked", reasons: [] };
    const txId = `${name}-${token()}`;
    const transaction = {
      schemaVersion: SCHEMA_VERSION, op: "link", name, txId, ...old, newKind: "link", linkTarget: resolve(destination), after: null,
      ...linkScope(canonicalRoot, root),
      stagedLinkPath: "staging/" + txId, backupPath: "backup/" + txId,
    };
    // Journal first: a link staged without one would never be cleaned up.
    writeJournal(journalPath(targetRoot, name), transaction);
    mkdirSync(stateDir(targetRoot, "staging"), { recursive: true });
    const failed = attempt(stateDir(targetRoot, "staging", txId));
    if (failed) {
      rmSync(journalPath(targetRoot, name), { force: true });
      return failed;
    }
    return commitSwap(targetRoot, transaction) ?? { name, action: "linked", reasons: [] };
  });
  mkdirSync(targetRoot, { recursive: true });
  if (!canonicalRoot) return place();
  return withLock(canonicalRoot, name, () => {
    // The physical path keeps the link findable after a junction above linkPath is retargeted.
    const entry = {
      linkPath: resolve(target), physicalLinkPath: join(physicalPath(targetRoot), name),
      skillName: name, targetPath: join(resolve(canonicalRoot), name),
    };
    // Recorded before the link exists: a stale record is harmless, an unrecorded link is not.
    const known = updateLinkIndex(canonicalRoot, links => [...links.filter(l => !sameRecord(l, entry)), entry]);
    const result = place();
    if (result.action !== "linked" && !known.some(l => sameRecord(l, entry))) updateLinkIndex(canonicalRoot, () => known);
    return result;
  });
}

/** Remove a link entry, never its target. `verify` repeats the ownership check under the lock. */
export function removeLink({ targetRoot, name, link, verify }) {
  validateName(name);
  return withLock(targetRoot, name, () => {
    const target = join(targetRoot, name);
    if (!sameLink(target, link) || !verify()) return stale(name);
    unlinkSync(target);
    return { name, action: "removed", reasons: [] };
  });
}

/** Whether `targetRoot` can take a write now: not locked by a live process, nothing left that recovery cannot settle. */
export function checkTarget({ targetRoot, name }) {
  try {
    return withLock(targetRoot, name, () => ({ name, action: "ready", reasons: [] }));
  } catch (err) {
    return { name, action: "blocked", reasons: [err.message] };
  }
}

// --- links that depend on a copy -----------------------------------------------------------

const LINK_INDEX = "canonical-links.json";

function readLinkIndex(root) {
  const path = stateDir(root, LINK_INDEX);
  if (entryKind(path) === "absent") return [];
  let links = null;
  try {
    const doc = JSON.parse(readFileSync(path, "utf8"));
    if (doc?.schemaVersion === SCHEMA_VERSION) links = doc.links;
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
  }
  if (!Array.isArray(links) || !links.every(l => isAbsolutePath(l?.linkPath) && l.skillName === basename(l.linkPath) &&
      typeof l.targetPath === "string" &&
      (l.physicalLinkPath === undefined || (isAbsolutePath(l.physicalLinkPath) && basename(l.physicalLinkPath) === l.skillName))))
    throw Object.assign(new Error(`联接登记文件损坏，无法确认哪些宿主仍在使用共享副本: ${path}`), { status: 409, code: "corrupt_link_index" });
  return links;
}

/** One record per physical slot: retargeting a junction above linkPath must not overwrite the older record. */
const recordSlot = l => slotId(l.physicalLinkPath ?? l.linkPath);
const sameRecord = (a, b) => a.skillName === b.skillName && recordSlot(a) === recordSlot(b);

/** Caller holds the lock of `root`. Returns the records as they were. */
function updateLinkIndex(root, change) {
  const before = readLinkIndex(root);
  const after = change(before);
  if (JSON.stringify(after) !== JSON.stringify(before))
    writeJsonAtomic(stateDir(root, LINK_INDEX), { schemaVersion: SCHEMA_VERSION, links: after });
  return before;
}

export const recordedLinks = (canonicalRoot) => readLinkIndex(resolve(canonicalRoot));

/** Drop the record of a link that is gone. Readers check every record on disk, so a missed cleanup changes nothing. */
export function forgetLink({ canonicalRoot, linkPath }) {
  const gone = { linkPath, skillName: basename(linkPath) };
  try {
    if (!readLinkIndex(canonicalRoot).some(l => sameRecord(l, gone))) return;
    withLock(canonicalRoot, gone.skillName, () => {
      updateLinkIndex(canonicalRoot, links => links.filter(l => !sameRecord(l, gone)));
      return {};
    });
  } catch {
  }
}

/**
 * Records written before `physicalLinkPath` existed gain it when a write meets the healthy link again.
 * Result status: noop | updated | failed (with `reason`). A failed record must not pass as kept:
 * once a junction above the link is retargeted, its old location can no longer be derived.
 */
export function backfillRecordedLinkPhysicalPath({ canonicalRoot, linkPath }) {
  const name = basename(linkPath);
  const root = resolve(canonicalRoot);
  try {
    const slot = slotId(linkPath);
    const physicalDir = physicalPath(dirname(linkPath));
    const legacy = l => l.skillName === name && l.physicalLinkPath === undefined;
    const covers = l => l.skillName === name && l.physicalLinkPath !== undefined && slotId(l.physicalLinkPath) === slot;
    // Without the lock, where an older record leads can change between two reads, so it proves nothing here.
    // Only a complete record of this slot, or no older record at all, settles the question.
    const before = readLinkIndex(root);
    if (!before.some(legacy) || before.some(covers)) return { status: "noop" };
    const lacking = l => legacy(l) && recordSlot(l) === slot;
    const done = withLock(root, name, () => {
      const blocked = reason => ({ action: "blocked", reasons: [reason] });
      if (slotId(linkPath) !== slot || physicalPath(dirname(linkPath)) !== physicalDir ||
          entryKind(linkPath) !== "link" || !sameEntry(readLinkDestination(linkPath), join(root, name)))
        return blocked("补写旧联接登记时目录已变化或不可达，请恢复原路径后重试");
      const unmatched = "锁内未找到匹配原物理槽位的旧联接登记，请恢复原路径并重试";
      const links = readLinkIndex(root);
      if (!links.some(lacking)) return links.some(covers) ? { action: "noop" } : blocked(unmatched);
      updateLinkIndex(root, all => all.map(l => lacking(l) ? { ...l, physicalLinkPath: join(physicalDir, name) } : l));
      return readLinkIndex(root).some(covers) ? { action: "updated" } : blocked(unmatched);
    });
    if (["noop", "updated"].includes(done.action)) return { status: done.action };
    return { status: "failed", reason: done.reasons.join(", ") };
  } catch (err) {
    return { status: "failed", reason: err.message };
  }
}

/**
 * Why the directories above `path` cannot be read now, or null. A plain missing directory means the
 * slot is absent; a junction whose target is gone means nobody can tell.
 */
function ancestorProblem(path) {
  const chain = [];
  for (let dir = dirname(resolve(path)); dirname(dir) !== dir; dir = dirname(dir)) chain.unshift(dir);
  for (const dir of chain) {
    let st;
    try {
      st = lstatSync(dir);
    } catch (err) {
      return err.code === "ENOENT" ? null : err.code;
    }
    if (st.isSymbolicLink()) {
      try {
        statSync(dir);
      } catch (err) {
        return err.code;
      }
    } else if (!st.isDirectory()) return null;
  }
  return null;
}

/**
 * Whether an unfinished transaction at `linkPath` can still leave or put back a link to `entry`.
 * A filled slot counts too: recovery may yet return it to the old link.
 */
function pendingLinkTo(linkPath, name, entry) {
  const hostRoot = dirname(linkPath);
  const file = journalPath(hostRoot, name);
  if (entryKind(file) === "absent") return false;
  const j = JSON.parse(readFileSync(file, "utf8"));
  if (!validJournal(j, `${name}.json`) || !SWAP_OPS.includes(j.op)) return false;
  return (j.newKind === "link" && j.linkKind === "shared" && sameEntry(j.linkTarget, entry)) ||
    (j.oldKind === "link" && sameEntry(resolveStoredLinkTarget(linkPath, j.link), entry));
}

const PENDING_LINK = "存在未完成的联接切换事务，先对该目录运行 recover";

/**
 * Links that lead to the entry `<targetRoot>/<name>`, from every registered host directory and from
 * the records. One row per physical slot, in a fixed order.
 * `unreachable` lists slots that cannot be read now, so nobody can say whether they still depend on it.
 */
export function findDependentLinks({ targetRoot, name, home = userHome(), locations = null, linkIndex = null }) {
  const entry = join(resolve(targetRoot), name);
  const uniqueLocations = locations ?? resolveAllUniqueLocations(home);
  const recordedList = linkIndex ?? readLinkIndex(targetRoot);
  const candidates = [
    ...uniqueLocations.map(loc => ({ linkPath: join(loc.path, name), display: loc.display, recorded: false })),
    // A record names both the logical path and where it physically was, which differ after a retarget.
    ...recordedList.filter(l => l.skillName === name)
      .flatMap(l => [l.linkPath, l.physicalLinkPath].filter(Boolean))
      .map(linkPath => ({ linkPath, display: displayHomePath(dirname(linkPath), home), recorded: true })),
  ];
  const seen = new Set();
  const links = [], unreachable = [];
  for (const { linkPath, display, recorded } of candidates) {
    const id = slotId(linkPath);
    if (seen.has(id)) continue;
    seen.add(id);
    const row = { linkPath, targetRoot: dirname(linkPath), display, slot: id };
    try {
      if (recorded && !existsSync(parse(linkPath).root)) {
        unreachable.push({ ...row, reason: "所在磁盘不可用" });
        continue;
      }
      const problem = ancestorProblem(linkPath);
      if (problem) {
        unreachable.push({ ...row, reason: `上级联接不可达 (${problem})` });
        continue;
      }
      const kind = entryKind(linkPath);
      if (pendingLinkTo(linkPath, name, entry))
        unreachable.push({ ...row, reason: PENDING_LINK, pending: true });
      else if (kind === "link" && !sameEntry(linkPath, entry) && sameEntry(readLinkDestination(linkPath), entry))
        links.push({ ...row, linkTarget: readlinkSync(linkPath) });
    } catch (err) {
      if (err.code !== "ENOTDIR") unreachable.push({ ...row, reason: err.code ?? err.message });
    }
  }
  const order = row => normalizePathForCompare(physicalPath(row.targetRoot));
  const sorted = rows => rows.sort((a, b) => byUtf8(order(a), order(b)));
  return { links: sorted(links), unreachable: sorted(unreachable) };
}

/** Checked under the lock right before a copy leaves its slot, whoever asked for it. */
function keptForDependents(targetRoot, name, home) {
  const { links, unreachable } = findDependentLinks({ targetRoot, name, home });
  const dependents = [...links, ...unreachable].map(row => row.linkPath);
  if (!dependents.length) return null;
  return {
    name, action: "blocked", code: "shared_dependents", dependents,
    reasons: [`仍有联接使用此副本，未删除: ${dependents.join(", ")}（用 pskills remove 可先把它们转为独立副本）`],
  };
}

// --- execution --------------------------------------------------------------------------

const stale = name => ({ name, action: "blocked", reasons: ["preview changed; inspect again"] });

function isPosixExecutable(srcPath) {
  try {
    const st = statSync(srcPath);
    if ((st.mode & 0o111) !== 0) return true;
    if (st.size < 2) return false;
    const fd = openSync(srcPath, "r");
    try {
      const len = Math.min(4, st.size);
      const head = Buffer.alloc(4);
      readSync(fd, head, 0, len, 0);
      if (head[0] === 0x23 && head[1] === 0x21) return true;
      if (len < 4) return false;
      if (head[0] === 0x7f && head[1] === 0x45 && head[2] === 0x4c && head[3] === 0x46) return true;
      const m = head.readUInt32BE(0);
      if (m === 0xfeedface || m === 0xcefaedfe || m === 0xfeedfacf || m === 0xcffaedfe || m === 0xcafebabe) return true;
    } finally {
      closeSync(fd);
    }
  } catch {
  }
  return false;
}

function copyTree(from, to, files) {
  for (const f of files) {
    const src = join(from, ...f.path.split("/"));
    const dest = join(to, ...f.path.split("/"));
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(src, dest);
    if (process.platform !== "win32" && isPosixExecutable(src)) chmodSync(dest, 0o755);
  }
}

/**
 * install (mode "install") or update (mode "update") one ResolvedSkill.
 * mode "switch" turns a managed link into a copy; `verifyLink` repeats the ownership check under the lock.
 * Result action: installed | updated | repaired | switched | unchanged | deferred | blocked
 */
export function installSkill({ targetRoot, hosts, skill, force = false, mode = "install", host = null, expectedPreview, verifyLink, root, expectedSlot = null }) {
  validateSkill(skill);
  targetRoot = resolveTarget({ targetRoot, hosts, host });
  if (skill.delegated || overlapsSource(targetRoot, skill)) {
    return { name: skill.name, action: "blocked", reasons: ["delegated installation or overlapping source"] };
  }
  if (!existsSync(targetRoot)) {
    const pre = planInstall({ targetRoot, skill, force, mode, root });
    if (pre.action === "blocked") return { name: skill.name, action: "blocked", reasons: pre.reasons };
  }
  mkdirSync(targetRoot, { recursive: true });
  return withLock(targetRoot, skill.name, () => {
    if (mode === "migrate" && !expectedPreview) return stale(skill.name);
    if (mode === "switch" && !verifyLink()) return stale(skill.name);
    if (expectedSlot && slotId(join(targetRoot, skill.name)) !== expectedSlot) return stale(skill.name);
    const plan = planInstall({ targetRoot, skill, force, mode, root });
    if (expectedPreview !== undefined && plan.preview !== expectedPreview) return stale(skill.name);
    if (plan.action === "blocked") return { name: skill.name, action: "blocked", reasons: plan.reasons };
    if (plan.action === "deferred") return { name: skill.name, action: "deferred", reasons: plan.reasons, code: "EBUSY" };
    if (plan.action === "unchanged") return { name: skill.name, action: "unchanged", reasons: [], artifact: plan.artifact };

    const src = plan.status.publication;
    const receipt = {
      schemaVersion: SCHEMA_VERSION,
      installer: INSTALLER_ID,
      name: skill.name,
      tier: skill.tier,
      source: skill.source,
      sourceRef: src.sourceRef,
      target: { root: resolve(targetRoot), host },
      ...(src.tag ? { tag: src.tag } : {}),
      hashes: { upstream: src.upstreamHash, rules: src.rulesHash, artifact: src.artifact },
      files: src.files,
      included: src.included ?? [],
      excluded: src.excluded ?? [],
      installedAt: new Date().toISOString(),
    };
    if (plan.action === "refresh") {
      const prior = plan.status.receipt;
      receipt.installedAt = prior.installedAt;
      receipt.target = prior.target;
      receipt.refreshedAt = new Date().toISOString();
      const tmp = stateDir(targetRoot, "receipt-" + token());
      try {
        writeFileSync(tmp, JSON.stringify(receipt, null, 2) + "\n", { flag: "wx" });
        if (inspect(targetRoot, skill.name, skill, undefined, { root }).preview !== plan.preview) return stale(skill.name);
        renameSync(tmp, join(plan.status.installDir, RECEIPT_FILE));
      } catch (err) {
        if (!BUSY_CODES.has(err.code)) throw err;
        return { name: skill.name, action: "deferred", reasons: ["receipt in use; old version kept"], code: err.code };
      } finally {
        rmSync(tmp, { force: true });
      }
      logCommit(targetRoot, { op: "refresh", name: skill.name, source: skill.source, sourceRef: src.sourceRef,
        artifact: src.artifact, staged: skill.name + "-" + token() });
      return { name: skill.name, action: "updated", receiptOnly: true, artifact: src.artifact, reasons: [] };
    }

    const id = `${skill.name}-${token()}`;
    const staged = stateDir(targetRoot, "staging", id);
    const target = join(targetRoot, skill.name);
    mkdirSync(staged, { recursive: true });
    let stagedScan;
    const carryPaths = plan.status.preservedUserFiles?.length
      ? plan.status.preservedUserFiles.filter(p => !src.files.some(f => f.path === p))
      : [];
    const carrySet = new Set(carryPaths);
    try {
      copyTree(skill.dir, staged, src.files);
      for (const p of carryPaths) {
        const srcUser = join(target, ...p.split("/"));
        if (entryKind(srcUser) !== "file") {
          rmSync(staged, { recursive: true, force: true });
          return stale(skill.name);
        }
        const destUser = join(staged, ...p.split("/"));
        mkdirSync(dirname(destUser), { recursive: true });
        copyFileSync(srcUser, destUser);
      }
      stagedScan = scanTree(staged, { strict: false });
      const stagedManagedArtifact = carrySet.size
        ? artifactHash(stagedScan.files.filter(f => !carrySet.has(f.path)))
        : stagedScan.artifact;
      if (inspect(targetRoot, skill.name, skill, undefined, { root }).preview !== plan.preview ||
          stagedManagedArtifact !== src.artifact || stagedScan.irregular.length || stagedScan.busy.length) {
        rmSync(staged, { recursive: true, force: true });
        return stale(skill.name);
      }
      writeFileSync(join(staged, RECEIPT_FILE), JSON.stringify(receipt, null, 2) + "\n");
    } catch (err) {
      rmSync(staged, { recursive: true, force: true });
      if (BUSY_CODES.has(err.code)) return { name: skill.name, action: "deferred", reasons: ["in use; old version kept"], code: err.code };
      if (err.code === "ENOENT") return stale(skill.name);
      throw err;
    }

    if (plan.action === "switch") {
      const transaction = {
        schemaVersion: SCHEMA_VERSION, op: "switch", name: skill.name, txId: id, oldKind: "link", newKind: "copy",
        link: plan.status.link, ...oldLinkFields(target, plan.status.link, root ?? repoRoot), linkTarget: null, before: null, after: snapshot(receipt, stagedScan),
        stagedLinkPath: null, backupPath: "backup/" + id, source: skill.source, sourceRef: src.sourceRef, artifact: src.artifact,
      };
      writeJournal(journalPath(targetRoot, skill.name), transaction);
      return commitSwap(targetRoot, transaction) ??
        { name: skill.name, action: "switched", reasons: [], artifact: src.artifact, installedSnapshot: transaction.after };
    }

    const migrating = plan.action === "migrate";
    const hadPrevious = migrating || plan.status.kind === "managed";
    const keepBackup =
      migrating ||
      (hadPrevious &&
        (destroysLocalBytes(plan.status) ||
          (force && (plan.status.localChanged || Boolean(plan.status.preservedUserFiles?.length)))));
    const backupId = hadPrevious ? id : null;
    const journal = stateDir(targetRoot, "journal", `${skill.name}.json`);
    const transaction = {
      schemaVersion: SCHEMA_VERSION, op: plan.action, name: skill.name, staged: id, backup: backupId, keepBackup,
      source: skill.source, sourceRef: src.sourceRef, artifact: src.artifact,
      ...(migrating ? { link: plan.status.link } : {}),
      before: plan.status.snapshot ?? null, after: snapshot(receipt, stagedScan),
      ...(plan.status.kind === "managed" ? { beforeReceiptHash: receiptHash(plan.status.receipt) } : {}),
    };
    writeJournal(journal, transaction);

    const backup = migrating ? linkBackup(targetRoot, id) : backupId ? stateDir(targetRoot, "backup", backupId) : null;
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
      if (migrating ? !sameLink(backup, transaction.link) : !matches(backup, targetRoot, skill.name, transaction.before)) {
        renameSync(backup, target);
        rmSync(staged, { recursive: true });
        unlinkSync(journal);
        return { name: skill.name, action: "blocked", reasons: ["installed copy changed during staging"] };
      }
    }
    const err = trySwapStaged(staged, target);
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
    const result = {
      name: skill.name,
      action: { migrate: "migrated", install: "installed", update: "updated", repair: "repaired" }[plan.action],
      reasons: [],
      artifact: src.artifact,
      installedSnapshot: transaction.after,
    };
    if (keepBackup) {
      result.backup = backup;
      result.backupSnapshot = transaction.before;
    }
    return result;
  });
}

/**
 * Adopt a foreign symlink/junction or unmanaged skill directory into an
 * independent managed copy with a `local:` receipt (#269).
 * External symlink targets are never mutated byte-for-byte.
 */
export function adoptSkill({ targetRoot, hosts, host = null, name, expectedPreview }) {
  validateName(name);
  targetRoot = resolveTarget({ targetRoot, hosts, host });
  if (!existsSync(targetRoot)) {
    return expectedPreview !== undefined ? stale(name) : { name, action: "blocked", reasons: ["entry does not exist"] };
  }
  return withLock(targetRoot, name, () => {
    const foreign = inspectForeign(targetRoot, name);
    if (expectedPreview !== undefined && foreign.preview !== expectedPreview) return stale(name);
    if (!foreign.adoptable) {
      if (foreign.busy.length) {
        return { name, action: "deferred", reasons: foreign.reasons, code: "EBUSY" };
      }
      return { name, action: "blocked", reasons: foreign.reasons.length ? foreign.reasons : [`cannot adopt ${foreign.kind}`] };
    }

    const isLink = foreign.kind === "foreign-link";
    const target = join(targetRoot, name);
    const physicalSourceDir = isLink ? resolve(realpathSync.native(target)) : resolve(targetRoot, name);
    const source = isLink
      ? `local:${sha256(physicalSourceDir)}/${basename(physicalSourceDir)}`
      : `local:${sha256(physicalSourceDir)}/${name}`;
    const copyFromDir = isLink ? physicalSourceDir : target;

    const receipt = {
      schemaVersion: SCHEMA_VERSION,
      installer: INSTALLER_ID,
      name,
      tier: 3,
      source,
      sourceRef: "adopted",
      target: { root: resolve(targetRoot), host },
      hashes: { upstream: null, rules: null, artifact: foreign.artifact },
      files: foreign.files,
      included: [],
      excluded: [],
      installedAt: new Date().toISOString(),
    };

    const id = `${name}-${token()}`;
    const staged = stateDir(targetRoot, "staging", id);
    mkdirSync(staged, { recursive: true });
    let stagedScan;
    try {
      copyTree(copyFromDir, staged, foreign.files);
      stagedScan = scanTree(staged, { strict: false });
      const recheck = inspectForeign(targetRoot, name);
      if (
        recheck.preview !== foreign.preview ||
        stagedScan.artifact !== foreign.artifact ||
        stagedScan.irregular.length ||
        stagedScan.busy.length
      ) {
        rmSync(staged, { recursive: true, force: true });
        return stale(name);
      }
      writeFileSync(join(staged, RECEIPT_FILE), JSON.stringify(receipt, null, 2) + "\n");
    } catch (err) {
      rmSync(staged, { recursive: true, force: true });
      if (BUSY_CODES.has(err.code)) return { name, action: "deferred", reasons: ["in use; entry kept"], code: err.code };
      if (err.code === "ENOENT") return stale(name);
      throw err;
    }

    const journal = stateDir(targetRoot, "journal", `${name}.json`);
    const transaction = {
      schemaVersion: SCHEMA_VERSION,
      op: "adopt",
      name,
      staged: id,
      backup: id,
      keepBackup: true,
      source,
      sourceRef: "adopted",
      artifact: foreign.artifact,
      ...(isLink ? { link: foreign.linkTarget } : {}),
      before: isLink ? null : foreign.artifact,
      after: snapshot(receipt, stagedScan),
    };
    writeJournal(journal, transaction);

    const backup = isLink ? linkBackup(targetRoot, id) : stateDir(targetRoot, "backup", id);
    mkdirSync(dirname(backup), { recursive: true });
    const err = tryRename(target, backup);
    if (err) {
      rmSync(staged, { recursive: true, force: true });
      rmSync(journal, { force: true });
      if (BUSY_CODES.has(err.code)) {
        return { name, action: "deferred", reasons: [`entry kept: ${err.code} renaming original entry`], code: err.code };
      }
      throw err;
    }
    crashPoint("after-backup");
    if (isLink ? !sameLink(backup, transaction.link) : !matchesUnmanagedDir(backup, transaction.before)) {
      renameSync(backup, target);
      rmSync(staged, { recursive: true });
      unlinkSync(journal);
      return { name, action: "blocked", reasons: ["entry changed during staging"] };
    }

    const swapErr = trySwapStaged(staged, target);
    if (swapErr) {
      const back = tryRename(backup, target);
      if (back) {
        return {
          name,
          action: "blocked",
          reasons: [`swap failed (${swapErr.code}) and rollback failed (${back.code}); journal kept for recover`],
        };
      }
      rmSync(staged, { recursive: true, force: true });
      rmSync(journal, { force: true });
      if (BUSY_CODES.has(swapErr.code)) {
        return { name, action: "deferred", reasons: [`entry kept: ${swapErr.code} moving adopted copy into place`], code: swapErr.code };
      }
      throw swapErr;
    }
    crashPoint("after-swap");
    logCommit(targetRoot, transaction);
    rmSync(journal, { force: true });
    return {
      name,
      action: "adopted",
      kind: foreign.kind,
      source,
      reasons: [],
      artifact: foreign.artifact,
      installedSnapshot: transaction.after,
      backup,
      ...(isLink
        ? { linkTarget: foreign.linkTarget, resolvedTarget: foreign.resolvedTarget }
        : { backupArtifact: transaction.before }),
    };
  });
}

/**
 * Turn a fan-out link into an independent copy of the entity it points to
 * (`<fromRoot>/<name>`), keeping that copy's provenance. Runs before the entity
 * is removed, so no host is left with a dangling link.
 */
export function materializeLink({ targetRoot, name, link, fromRoot, verify, root = repoRoot }) {
  validateName(name);
  return withLock(targetRoot, name, () => {
    const from = join(fromRoot, name);
    const origin = readReceipt(from, fromRoot, name);
    if (!origin || !sameLink(join(targetRoot, name), link) || !verify()) return stale(name);
    const receipt = { ...origin, target: { root: resolve(targetRoot), host: null }, installedAt: new Date().toISOString() };
    const txId = `${name}-${token()}`;
    const staged = stateDir(targetRoot, "staging", txId);
    const discard = () => rmSync(staged, { recursive: true, force: true });
    mkdirSync(staged, { recursive: true });
    let scan;
    try {
      copyTree(from, staged, origin.files);
      scan = scanTree(staged, { strict: false });
      if (scan.artifact !== origin.hashes.artifact || scan.irregular.length || scan.busy.length) {
        discard();
        return stale(name);
      }
      writeFileSync(join(staged, RECEIPT_FILE), JSON.stringify(receipt, null, 2) + "\n");
    } catch (err) {
      discard();
      if (BUSY_CODES.has(err.code)) return { name, action: "deferred", reasons: ["in use; link kept"], code: err.code };
      if (err.code === "ENOENT") return stale(name);
      throw err;
    }
    const transaction = {
      schemaVersion: SCHEMA_VERSION, op: "materialize", name, txId, oldKind: "link", newKind: "copy",
      link, ...oldLinkFields(join(targetRoot, name), link, root), linkTarget: null, before: null, after: snapshot(receipt, scan),
      stagedLinkPath: null, backupPath: "backup/" + txId, source: origin.source, sourceRef: origin.sourceRef, artifact: origin.hashes.artifact,
    };
    writeJournal(journalPath(targetRoot, name), transaction);
    return commitSwap(targetRoot, transaction) ?? { name, action: "materialized", artifact: origin.hashes.artifact, reasons: [] };
  });
}

export function relocateBackupDir({ backupSrc, backupDest, targetRoot, name, expectedSnapshot }) {
  const src = resolve(backupSrc);
  const dest = resolve(backupDest);
  const root = resolve(targetRoot);
  if (!expectedSnapshot || !matches(src, root, name, expectedSnapshot)) {
    return { path: src, relocated: false };
  }
  try {
    mkdirSync(dirname(dest), { recursive: true });
    const err = tryRename(src, dest);
    if (!err) {
      return matches(dest, root, name, expectedSnapshot)
        ? { path: dest, relocated: true }
        : { path: dest, relocated: false };
    }
    if (err.code !== "EXDEV") return { path: src, relocated: false };
    const tree = scanTree(src, { strict: false });
    if (tree.irregular.length || tree.busy.length) return { path: src, relocated: false };
    mkdirSync(dest, { recursive: true });
    try {
      copyTree(src, dest, tree.files);
      copyFileSync(join(src, RECEIPT_FILE), join(dest, RECEIPT_FILE));
      if (!matches(dest, root, name, expectedSnapshot)) {
        rmSync(dest, { recursive: true, force: true });
        return { path: src, relocated: false };
      }
    } catch {
      rmSync(dest, { recursive: true, force: true });
      return { path: src, relocated: false };
    }
    rmSync(src, { recursive: true, force: true });
    return { path: dest, relocated: true };
  } catch {
    return { path: src, relocated: false };
  }
}

function verifyBackupLineage(backupSrc, allowedBases = []) {
  if (typeof backupSrc !== "string" || !backupSrc) {
    return { ok: false, notFound: false, reason: "缺少备份目录路径" };
  }
  const absSrc = resolve(backupSrc);
  const srcParent = dirname(absSrc);
  const matchedBase = allowedBases.find((b) => b?.baseRoot && b?.parentDir && resolve(b.parentDir) === srcParent);
  if (!matchedBase) {
    return { ok: false, notFound: false, reason: "请先核对原安装位置和备份目录" };
  }
  const baseRoot = resolve(matchedBase.baseRoot);
  const parentDir = resolve(matchedBase.parentDir);
  const relToParent = relative(baseRoot, parentDir);
  if (isAbsolute(relToParent) || relToParent === ".." || relToParent.startsWith(".." + sep)) {
    return { ok: false, notFound: false, reason: "备份目录配置越界" };
  }
  let cur = baseRoot;
  const rootKind = entryKind(cur);
  if (rootKind === "absent") return { ok: false, notFound: true, reason: `备份目录已不存在: ${backupSrc}` };
  if (rootKind !== "dir") return { ok: false, notFound: false, reason: "备份根目录不是真实目录或包含符号链接" };
  const segments = relToParent ? relToParent.split(sep).filter(Boolean) : [];
  for (const seg of segments) {
    cur = join(cur, seg);
    const kind = entryKind(cur);
    if (kind === "absent") return { ok: false, notFound: true, reason: `备份目录已不存在: ${backupSrc}` };
    if (kind !== "dir") return { ok: false, notFound: false, reason: "备份路径祖先包含符号链接或非真实目录" };
  }
  const srcKind = entryKind(absSrc);
  if (srcKind === "absent") return { ok: false, notFound: true, reason: `备份目录已不存在: ${backupSrc}` };
  if (srcKind !== "dir") return { ok: false, notFound: false, reason: "备份条目不是真实受管目录（拒绝普通文件或符号链接）" };
  return { ok: true, absSrc };
}

/** Archive a retired, local-adopted, or external managed copy with local changes or preserved customization files. */
export function archiveSkill({ targetRoot, hosts, host, name, skill = null, backupDest = null, expectedPreview, root = repoRoot, home = userHome() }) {
  validateName(name);
  targetRoot = resolveTarget({ targetRoot, hosts, host });
  if (!existsSync(targetRoot)) return expectedPreview === undefined ? { name, action: "absent", reasons: [] } : stale(name);
  return withLock(targetRoot, name, () => {
    const st = inspect(targetRoot, name, skill, undefined, { root });
    if (expectedPreview !== undefined && st.preview !== expectedPreview) return stale(name);
    const isExt = Boolean(st.externalManaged || isExternalManaged(st.receipt));
    if (st.kind !== "managed" || (!st.retired && !st.localAdopted && !isExt)) {
      return { name, action: "blocked", reasons: ["仅已退役、本地接管或外部源受管副本可执行备份归档"] };
    }
    if (!st.localChanged && !st.preservedUserFiles?.length) {
      return { name, action: "blocked", reasons: ["无本地修改的退役副本请直接执行卸载"] };
    }
    if (st.busy.length || !st.snapshot) {
      return { name, action: "deferred", reasons: [`in use by another process (unreadable: ${st.busy.join(", ")})`], code: "EBUSY" };
    }
    const target = join(targetRoot, name);
    const tree = scanTree(target, { strict: false });
    if (tree.irregular.length || tree.busy.length) {
      return { name, action: "blocked", reasons: ["退役副本包含符号链接或被占用文件，拒绝自动归档"] };
    }
    const kept = keptForDependents(targetRoot, name, home);
    if (kept) return kept;
    const id = `${name}-${token()}`;
    const localBackup = stateDir(targetRoot, "backup", id);
    mkdirSync(dirname(localBackup), { recursive: true });
    const err = tryRename(target, localBackup);
    if (err) {
      if (BUSY_CODES.has(err.code)) {
        return { name, action: "deferred", reasons: [`kept: ${err.code} renaming the installed dir`], code: err.code };
      }
      throw err;
    }
    if (!matches(localBackup, targetRoot, name, st.snapshot)) {
      renameSync(localBackup, target);
      return { name, action: "blocked", reasons: ["installed copy changed before archive"] };
    }
    logCommit(targetRoot, {
      op: "uninstall",
      name,
      source: st.receipt.source,
      sourceRef: st.receipt.sourceRef,
      artifact: st.receipt.hashes.artifact,
      backup: id,
    });
    const finalBackup = backupDest
      ? relocateBackupDir({
          backupSrc: localBackup,
          backupDest,
          targetRoot,
          name,
          expectedSnapshot: st.snapshot,
        }).path
      : localBackup;
    return { name, action: "archived", backup: finalBackup, backupSnapshot: st.snapshot, reasons: [] };
  });
}

/** Atomically validate, stage, journal, and swap a backed-up managed skill directory back into targetRoot. */
export function restoreBackupSkill({
  targetRoot,
  hosts,
  host,
  name,
  backupSrc,
  allowedBases = [],
  expectedBackupSnapshot = null,
  allowOverwriteManaged = false,
  replacedSnapshot = null,
  replacedArtifact = null,
  skill = null,
  root = repoRoot,
}) {
  validateName(name);
  targetRoot = resolveTarget({ targetRoot, hosts, host });
  const precheck = verifyBackupLineage(backupSrc, allowedBases);
  if (!precheck.ok) {
    return { name, action: precheck.notFound ? "not-found" : "blocked", reasons: [precheck.reason] };
  }
  mkdirSync(targetRoot, { recursive: true });
  return withLock(targetRoot, name, () => {
    const lineage = verifyBackupLineage(backupSrc, allowedBases);
    if (!lineage.ok) {
      return { name, action: lineage.notFound ? "not-found" : "blocked", reasons: [lineage.reason] };
    }
    const backupReceipt = readReceipt(lineage.absSrc, targetRoot, name);
    if (!backupReceipt) {
      return { name, action: "blocked", reasons: ["备份目录缺少有效的受管回执或原安装位置不匹配"] };
    }
    const backupTree = scanTree(lineage.absSrc, { strict: false });
    if (backupTree.irregular.length || backupTree.busy.length) {
      return { name, action: "blocked", reasons: ["备份目录包含符号链接或正被其他进程占用"] };
    }
    const actualBackupSnapshot = snapshot(backupReceipt, backupTree);
    if (!actualBackupSnapshot || (expectedBackupSnapshot && actualBackupSnapshot !== expectedBackupSnapshot)) {
      return { name, action: "blocked", reasons: ["备份目录内容已被修改，与记录快照不一致"] };
    }

    const cur = inspect(targetRoot, name, skill, undefined, { root });
    const target = join(targetRoot, name);
    const curKind = entryKind(target);
    if (curKind !== "absent") {
      if (!allowOverwriteManaged) {
        return { name, action: "blocked", reasons: ["请先核对原安装位置和备份目录（原位置已存在同名条目）"] };
      }
      const matchesReplaced = replacedSnapshot
        ? cur.snapshot === replacedSnapshot
        : Boolean(replacedArtifact && cur.receipt?.hashes?.artifact === replacedArtifact);
      if (cur.kind !== "managed" || cur.localChanged || cur.busy.length > 0 || !matchesReplaced) {
        return {
          name,
          action: "blocked",
          reasons: ["当前安装副本在替换后又发生了新变化，为防覆盖最新内容已中止自动恢复，请对照备份目录手动合并。"],
        };
      }
    }

    const id = `${name}-${token()}`;
    const staged = stateDir(targetRoot, "staging", id);
    mkdirSync(staged, { recursive: true });
    try {
      copyTree(lineage.absSrc, staged, backupTree.files);
      copyFileSync(join(lineage.absSrc, RECEIPT_FILE), join(staged, RECEIPT_FILE));
      if (
        !matches(staged, targetRoot, name, actualBackupSnapshot) ||
        inspect(targetRoot, name, skill, undefined, { root }).preview !== cur.preview
      ) {
        rmSync(staged, { recursive: true, force: true });
        return { name, action: "blocked", reasons: ["恢复暂存核验未通过或目录发生并发变化，请重试"] };
      }
    } catch (err) {
      rmSync(staged, { recursive: true, force: true });
      if (BUSY_CODES.has(err.code)) {
        return { name, action: "deferred", reasons: [`备份或暂存目录正被占用 (${err.code})`], code: err.code };
      }
      throw err;
    }

    const hadPrevious = curKind !== "absent";
    const op = hadPrevious ? "repair" : "install";
    const priorBackup = hadPrevious ? stateDir(targetRoot, "backup", id) : null;
    const journal = stateDir(targetRoot, "journal", `${name}.json`);
    const transaction = {
      schemaVersion: SCHEMA_VERSION,
      op,
      name,
      staged: id,
      backup: hadPrevious ? id : null,
      keepBackup: false,
      source: backupReceipt.source,
      sourceRef: backupReceipt.sourceRef,
      artifact: backupReceipt.hashes.artifact,
      before: hadPrevious ? cur.snapshot : null,
      after: actualBackupSnapshot,
      ...(hadPrevious ? { beforeReceiptHash: receiptHash(cur.receipt) } : {}),
    };
    writeJournal(journal, transaction);

    if (priorBackup) {
      mkdirSync(dirname(priorBackup), { recursive: true });
      const err = tryRename(target, priorBackup);
      if (err) {
        rmSync(staged, { recursive: true, force: true });
        rmSync(journal, { force: true });
        if (BUSY_CODES.has(err.code)) {
          return { name, action: "deferred", reasons: [`当前安装目录被占用 (${err.code})，保留原副本`], code: err.code };
        }
        throw err;
      }
      if (!matches(priorBackup, targetRoot, name, transaction.before)) {
        renameSync(priorBackup, target);
        rmSync(staged, { recursive: true, force: true });
        unlinkSync(journal);
        return { name, action: "blocked", reasons: ["当前安装副本在恢复交换前发生变化，已回滚"] };
      }
    }

    const swapErr = trySwapStaged(staged, target);
    if (swapErr) {
      const back = priorBackup ? tryRename(priorBackup, target) : null;
      if (back) {
        return {
          name,
          action: "blocked",
          reasons: [`恢复交换失败 (${swapErr.code}) 且回滚失败 (${back.code})；已保留事务日志供自动恢复`],
        };
      }
      rmSync(staged, { recursive: true, force: true });
      rmSync(journal, { force: true });
      if (BUSY_CODES.has(swapErr.code)) {
        return { name, action: "deferred", reasons: [`目标目录被占用 (${swapErr.code})，已保留原副本`], code: swapErr.code };
      }
      throw swapErr;
    }

    logCommit(targetRoot, transaction);
    if (priorBackup) rmSync(priorBackup, { recursive: true, force: true });
    rmSync(journal, { force: true });
    try {
      rmSync(lineage.absSrc, { recursive: true, force: true });
    } catch {
      // Consumed backup deletion is best-effort after commit succeeds.
    }
    return { name, action: "restored", artifact: backupReceipt.hashes.artifact, reasons: [] };
  });
}

/**
 * Remove a managed install. Refuses foreign entries, local modifications and a copy that links
 * still lead to (code "shared_dependents", paths in `dependents`). There is no override: turn
 * those links into copies first, then nothing depends on it any more.
 */
export function uninstallSkill({ targetRoot, hosts, host, name, skill = null, expectedPreview, root = repoRoot, home = userHome(), expectedSlot = null }) {
  validateName(name);
  targetRoot = resolveTarget({ targetRoot, hosts, host });
  if (skill && (skill.delegated || overlapsSource(targetRoot, skill)))
    return { name, action: "blocked", reasons: ["delegated installation or overlapping source"] };
  if (!existsSync(targetRoot)) return expectedPreview === undefined ? { name, action: "absent", reasons: [] } : stale(name);
  return withLock(targetRoot, name, () => {
    if (expectedSlot && slotId(join(targetRoot, name)) !== expectedSlot) return stale(name);
    const st = inspect(targetRoot, name, skill, undefined, { root });
    if (expectedPreview !== undefined && st.preview !== expectedPreview) return stale(name);
    if (!skill && st.receipt?.source.startsWith("parking-agents:") && !st.retired)
      return { name, action: "blocked", reasons: ["repository source required for uninstall"] };
    if (skill && (skill.name !== name || st.sourceMismatch || st.publication.error)) return { name, action: "blocked", reasons: ["source mismatch or unavailable"] };
    if (st.kind === "absent") return { name, action: "absent", reasons: [] };
    if (st.kind === "foreign") return { name, action: "blocked", reasons: [`not installed by this installer (${st.foreignReason})`] };
    if (st.busy.length) return { name, action: "deferred", reasons: [`in use by another process (unreadable: ${st.busy.join(", ")})`], code: "EBUSY" };
    if (st.missingFiles.length) return { name, action: "blocked", reasons: [`${DRIFT.MISSING}: ${st.missingFiles.join(", ")}`] };
    if (st.preservedUserFiles?.length) return { name, action: "blocked", reasons: [`contains user customization files: ${st.preservedUserFiles.join(", ")}`] };
    if (destroysLocalBytes(st)) return { name, action: "blocked", reasons: [`${DRIFT.LOCALLY_MODIFIED}: ${[...st.modified, ...st.unknown].join(", ")}`] };
    const kept = keptForDependents(targetRoot, name, home);
    if (kept) return kept;
    const id = `${name}-${token()}`;
    const trash = stateDir(targetRoot, "trash", id);
    mkdirSync(dirname(trash), { recursive: true });
    const journal = stateDir(targetRoot, "journal", `${name}.json`);
    const transaction = {
      schemaVersion: SCHEMA_VERSION, op: "uninstall", name, staged: null, backup: id, keepBackup: false,
      source: st.receipt.source, sourceRef: st.receipt.sourceRef, artifact: st.receipt.hashes.artifact,
      before: st.snapshot, after: null, beforeReceiptHash: receiptHash(st.receipt),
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

/** ResolvedSkill for a directory; repo dirs get the "parking-agents:" namespace. */
export function resolveSkillDir(dir, { tier, name, root = repoRoot, manifest, includeUntracked, excludeUntracked } = {}) {
  const abs = resolve(dir);
  const rel = relative(root, abs);
  const inRepo = rel.startsWith("skills" + sep);
  const alias = join(abs, ".install-name");
  return {
    name: name ?? (existsSync(alias) ? readFileSync(alias, "utf8").trim() : abs.split(sep).pop()),
    tier: tier ?? (inRepo && rel.split(sep)[1] === "third-party" ? 2 : 3),
    manifest, includeUntracked, excludeUntracked,
    source: inRepo ? `parking-agents:${rel.split(sep).join("/")}` : `local:${sha256(abs)}/${basename(abs)}`,
    sourceRef: "unversioned",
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
  const { resolveLocationReaders } = await import("./agent-registry.mjs");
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
    else if (a === "--expected-preview") opts.expectedPreview = next();
    else if (a === "--exclude-untracked") (opts.excludeUntracked ??= []).push(next());
    else if (a === "--include-untracked") (opts.includeUntracked ??= []).push(next());
    else if (a === "--force") opts.force = true;
    else if (a === "--json") opts.json = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  return opts;
}

const USAGE = `usage:
  node scripts/skill-install-copy.mjs install|update|refresh|repair|restore --target <dir> --skill-dir <dir> [--tier 1|2|3] [--host id] [--force] [--expected-preview <hash>] [--include-untracked <path>]... [--exclude-untracked <path>]... [--json]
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
  const cliRoot = process.env.PARKING_AGENTS_REPO_ROOT ? resolve(process.env.PARKING_AGENTS_REPO_ROOT) : repoRoot;
  let skills = o.skillDirs.map((d) => resolveSkillDir(d, { tier: o.tier, root: cliRoot }));
  for (const skill of skills) Object.assign(skill, { includeUntracked: o.includeUntracked, excludeUntracked: o.excludeUntracked });
  if (o.cmd === "baseline") {
    const rows = await scanBaseline();
    const out = resolve(o.out ?? join(repoRoot, ".upstream-sync", "skill-install-baseline.json"));
    writeJsonAtomic(out, { schemaVersion: 1, scannedAt: new Date().toISOString(), locations: rows });
    for (const r of rows) console.log(`${r.id.padEnd(14)} ${r.exists ? `links=${r.links} repoLinks=${r.repoLinks} danglingRepoLinks=${r.danglingRepoLinks} realDirs=${r.realDirs} receiptDirs=${r.receiptDirs} files=${r.files} hostMetadata=${r.hostMetadata}` : "absent"}`);
    console.log(`baseline written (${rows.length} locations)`);
    return 0;
  }
  if (!o.target) throw new Error("--target is required");
  if (["install", "update", "refresh", "repair", "restore"].includes(o.cmd)) {
    if (skills.length !== 1) throw new Error("exactly one --skill-dir is required");
    return report(installSkill({ targetRoot: o.target, skill: skills[0], force: o.force, expectedPreview: o.expectedPreview, mode: o.cmd, host: o.host ?? null, root: cliRoot }));
  }
  if (!skills.length && ["status", "uninstall"].includes(o.cmd)) {
    const { discoverRepoSkills, discoverSkills } = await import("./skill-links.mjs");
    const discovered = cliRoot === repoRoot ? discoverRepoSkills() : discoverSkills(join(cliRoot, "skills"));
    skills = discovered.filter(s => o.names.length ? o.names.includes(s.name) :
      entryKind(join(o.target, s.name)) === "dir").map(s => resolveSkillDir(s.dir, { name: s.name, root: cliRoot }));
  }
  if (o.cmd === "status") {
    const rows = status({ targetRoot: o.target, skills, names: o.names, discover: !o.skillDirs.length && !o.names.length, root: cliRoot });
    print(rows, rows.map(r => {
      const flags = [r.state, ...r.states];
      if (r.publication.error) flags.push(r.publication.error);
      if (r.busy.length) flags.push(`busy: ${r.busy.length} unreadable`);
      if (r.foreignReason) flags.push(r.foreignReason);
      return `${r.name}: ${r.kind} [${flags.join(", ") || "clean"}]`;
    }).join("\n") || "no managed skills");
    return 0;
  }
  if (o.cmd === "uninstall") {
    if (o.names.length !== 1) throw new Error("exactly one --name is required");
    return report(uninstallSkill({ targetRoot: o.target, name: o.names[0], skill: skills[0], expectedPreview: o.expectedPreview, root: cliRoot }));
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
