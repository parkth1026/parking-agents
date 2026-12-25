#!/usr/bin/env node
/**
 * Tier-1 ("1 只装不改") SHA fetch, user-level immutable tree cache, strict SHA-256
 * verification, repo lock resolution, and two-commit upgrade diff backend (#263).
 *
 * Pure Node built-in modules (zero external dependencies).
 * Designed so #272 (`pskills add <owner/repo>`) can also reuse its Git bare-cache,
 * ref/commit fetch, and tree extraction primitives directly.
 *
 * Cache layout under `<home>/.parking-agents/cache/tier1` (or explicit `cacheRoot`):
 *   git/<sha256(normalizedUrl)>.git          blobless bare Git repository per URL
 *   trees/<sourceKey>/<commit>/...           atomically extracted immutable skill tree
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, posix, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { userHome } from "./agent-registry.mjs";
import { randomToken } from "./skill-fs-primitives.mjs";
import { DRIFT, artifactHash, scanTree } from "./skill-install-copy.mjs";
import { safePath } from "./skill-install-publication.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const COMMIT_SHA_RE = /^[0-9a-f]{40,64}$/i;
const SAFE_KEY_RE = /^[a-z0-9][a-z0-9._-]*$/i;
const HEX64_RE = /^[0-9a-f]{64}$/i;
const WIN_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

const sha256Hex = (bufOrStr) => createHash("sha256").update(bufOrStr).digest("hex");

const STRIPPED_GIT_ENV_KEYS = [
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_DIR",
  "GIT_GRAFT_FILE",
  "GIT_IMPLICIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_NO_REPLACE_OBJECTS",
  "GIT_OBJECT_DIRECTORY",
  "GIT_PREFIX",
  "GIT_REPLACE_REF_BASE",
  "GIT_SHALLOW_FILE",
  "GIT_WORK_TREE",
];

export function cleanGitEnv(baseEnv = process.env) {
  const env = { ...baseEnv };
  for (const k of STRIPPED_GIT_ENV_KEYS) delete env[k];
  env.GIT_TERMINAL_PROMPT = "0";
  env.GCM_INTERACTIVE = "never";
  return env;
}

export class Tier1SourceError extends Error {
  constructor(message, cause = undefined, status = undefined) {
    const prefixed = message.startsWith(`${DRIFT.SOURCE_UNREACHABLE}:`)
      ? message
      : `${DRIFT.SOURCE_UNREACHABLE}: ${message}`;
    super(prefixed, cause ? { cause } : undefined);
    this.name = "Tier1SourceError";
    this.code = DRIFT.SOURCE_UNREACHABLE;
    if (Number.isInteger(status)) this.status = status;
  }
}

export class Tier1IntegrityError extends Error {
  constructor(message) {
    const prefixed = message.startsWith("SHA-256 mismatch") ? message : `SHA-256 mismatch: ${message}`;
    super(prefixed);
    this.name = "Tier1IntegrityError";
    this.code = "integrity-mismatch";
    this.status = 400;
  }
}

export function resolveTier1CacheRoot({ cacheRoot, home } = {}) {
  if (cacheRoot) return resolve(cacheRoot);
  return join(resolve(home ?? userHome()), ".parking-agents", "cache", "tier1");
}

const GIT_SAFE_CONFIG_ARGS = [
  "-c",
  "core.longpaths=true",
  "-c",
  "protocol.allow=never",
  "-c",
  "protocol.https.allow=always",
  "-c",
  "protocol.http.allow=always",
  "-c",
  "protocol.ssh.allow=always",
  "-c",
  "protocol.git.allow=always",
  "-c",
  "protocol.file.allow=always",
];

export function normalizeGitUrl(url) {
  if (typeof url !== "string") throw new Tier1SourceError("invalid Git repository URL", undefined, 400);
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith("-") || /[\0\r\n]/.test(trimmed)) {
    throw new Tier1SourceError(`invalid Git repository URL: ${String(url)}`, undefined, 400);
  }

  // Reject Git remote helper transports (e.g. ext::, fd::, http::) immediately
  if (/^[A-Za-z0-9+.-]+::/.test(trimmed)) {
    throw new Tier1SourceError(`unsupported Git URL protocol: ${trimmed}`, undefined, 400);
  }

  // Explicit URL scheme allowlist: https://, http://, ssh://, git://, file://
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(trimmed)) {
    if (!/^(?:https?|ssh|git|file):\/\//i.test(trimmed)) {
      throw new Tier1SourceError(`unsupported Git URL protocol: ${trimmed}`, undefined, 400);
    }
    if (!/^file:\/\//i.test(trimmed) && /\s/.test(trimmed)) {
      throw new Tier1SourceError(`invalid Git repository URL: ${trimmed}`, undefined, 400);
    }
    try {
      new URL(trimmed);
    } catch {
      throw new Tier1SourceError(`invalid Git repository URL: ${trimmed}`, undefined, 400);
    }
    return trimmed;
  }

  // SCP-like SSH syntax: strictly git@<host>:<path> (no double colons, no whitespace)
  if (/^git@[A-Za-z0-9._-]+:[^\s:][^\s]*$/.test(trimmed)) {
    return trimmed;
  }

  // Reject any non-Windows-drive scheme (`scheme:...` with 2+ char scheme) or non-git@ SCP syntax
  const isWinDrivePath = /^[A-Za-z]:[\\/]/.test(trimmed);
  if (!isWinDrivePath && (trimmed.includes(":") || /^[^/\\]+@[^/\\]+:/.test(trimmed))) {
    throw new Tier1SourceError(`unsupported Git URL protocol: ${trimmed}`, undefined, 400);
  }

  // Otherwise must be an existing local directory path
  const absLocal = resolve(trimmed);
  let st = null;
  try {
    st = statSync(absLocal);
  } catch {
    st = null;
  }
  if (!st || !st.isDirectory()) {
    throw new Tier1SourceError(`local Git repository directory not found: ${trimmed}`, undefined, 400);
  }
  return trimmed;
}

export function assertSafeRelPath(relPath, label = "relative path") {
  if (
    typeof relPath !== "string" ||
    !relPath ||
    relPath.startsWith("/") ||
    relPath.includes("\\") ||
    relPath.includes(":") ||
    relPath.includes("\0") ||
    !safePath(relPath)
  ) {
    throw Object.assign(new Error(`Unsafe ${label}: ${String(relPath)}`), { status: 400, code: "bad_request" });
  }
  for (const seg of relPath.split("/")) {
    if (!seg || seg === "." || seg === ".." || /[<>"|?*\x00-\x1f]/.test(seg) || WIN_RESERVED_RE.test(seg)) {
      throw Object.assign(new Error(`Unsafe ${label}: ${relPath}`), { status: 400, code: "bad_request" });
    }
  }
  return relPath;
}

function normalizeSubdir(subdir = ".") {
  if (subdir === undefined || subdir === null || subdir === "" || subdir === ".") return ".";
  return assertSafeRelPath(String(subdir).replace(/^\/+|\/+$/g, ""), "subdir");
}

function runGit(cwd, args, options = {}) {
  return execFileSync("git", [...GIT_SAFE_CONFIG_ARGS, "-C", cwd, ...args], {
    env: cleanGitEnv(),
    windowsHide: true,
    maxBuffer: 128 * 1024 * 1024,
    stdio: [options.input !== undefined ? "pipe" : "ignore", "pipe", "pipe"],
    ...options,
  });
}

function formatGitErr(err) {
  const stderr = Buffer.isBuffer(err?.stderr)
    ? err.stderr.toString("utf8").trim()
    : typeof err?.stderr === "string"
      ? err.stderr.trim()
      : "";
  return stderr || err?.message || "git command failed";
}

export function ensureBareRepo(url, { cacheRoot, home } = {}) {
  const normalizedUrl = normalizeGitUrl(url);
  const root = resolveTier1CacheRoot({ cacheRoot, home });
  const gitCacheDir = join(root, "git");
  const bareDir = join(gitCacheDir, `${sha256Hex(normalizedUrl)}.git`);

  if (!existsSync(join(bareDir, "HEAD"))) {
    mkdirSync(gitCacheDir, { recursive: true });
    const stagingBare = join(gitCacheDir, `.init-${randomToken()}.git`);
    mkdirSync(stagingBare, { recursive: true });
    try {
      runGit(stagingBare, ["init", "--bare"], { encoding: "utf8" });
      runGit(stagingBare, ["config", "core.longpaths", "true"], { encoding: "utf8" });
      runGit(stagingBare, ["remote", "add", "origin", normalizedUrl], { encoding: "utf8" });
      try {
        renameSync(stagingBare, bareDir);
      } catch (err) {
        if (!existsSync(join(bareDir, "HEAD"))) throw err;
      }
    } catch (err) {
      throw new Tier1SourceError(`failed to initialize bare Git cache for ${normalizedUrl}: ${formatGitErr(err)}`, err, 502);
    } finally {
      rmSync(stagingBare, { recursive: true, force: true });
    }
  } else {
    try {
      const currentOrigin = runGit(bareDir, ["remote", "get-url", "origin"], { encoding: "utf8" }).trim();
      if (currentOrigin !== normalizedUrl) {
        runGit(bareDir, ["remote", "set-url", "origin", normalizedUrl], { encoding: "utf8" });
      }
    } catch {
      try {
        runGit(bareDir, ["remote", "add", "origin", normalizedUrl], { encoding: "utf8" });
      } catch {
        // Ignore if concurrent caller just added origin
      }
    }
  }
  return { bareDir, normalizedUrl };
}

function hasCommitLocally(bareDir, sha) {
  try {
    execFileSync("git", ["--no-lazy-fetch", ...GIT_SAFE_CONFIG_ARGS, "-C", bareDir, "cat-file", "-e", `${sha}^{commit}`], {
      env: cleanGitEnv(),
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Fetch an exact commit SHA into the user-level blobless bare cache and pin `refs/tier1/<sha>`.
 */
export function fetchCommit({ url, commit, cacheRoot, home } = {}) {
  if (typeof commit !== "string" || !COMMIT_SHA_RE.test(commit.trim())) {
    throw new Tier1SourceError(`invalid commit SHA: ${String(commit)}`, undefined, 400);
  }
  const sha = commit.trim().toLowerCase();
  const { bareDir, normalizedUrl } = ensureBareRepo(url, { cacheRoot, home });

  if (!hasCommitLocally(bareDir, sha)) {
    try {
      runGit(bareDir, ["fetch", "--no-tags", "--depth=1", "--filter=blob:none", "origin", sha], {
        encoding: "utf8",
      });
      const resolved = runGit(bareDir, ["rev-parse", "--verify", `${sha}^{commit}`], {
        encoding: "utf8",
      })
        .trim()
        .toLowerCase();
      if (resolved !== sha) {
        throw new Error(`fetched commit ${resolved} did not match requested ${sha}`);
      }
      runGit(bareDir, ["update-ref", `refs/tier1/${sha}`, sha], { encoding: "utf8" });
    } catch (err) {
      throw new Tier1SourceError(`cannot fetch commit ${sha} from ${normalizedUrl}: ${formatGitErr(err)}`, err, 502);
    }
  }
  return { bareDir, commit: sha, normalizedUrl };
}

/**
 * Resolve and fetch a branch/tag/HEAD ref (reusable by #272 `pskills add <owner/repo>`).
 */
export function fetchRef({ url, ref = "HEAD", cacheRoot, home } = {}) {
  if (typeof ref !== "string" || !ref.trim() || ref.trim().startsWith("-") || /[\0\r\n\s]/.test(ref.trim())) {
    throw new Tier1SourceError(`invalid Git ref: ${String(ref)}`, undefined, 400);
  }
  const cleanRef = ref.trim();
  if (COMMIT_SHA_RE.test(cleanRef)) {
    return fetchCommit({ url, commit: cleanRef, cacheRoot, home });
  }
  const { bareDir, normalizedUrl } = ensureBareRepo(url, { cacheRoot, home });
  try {
    runGit(bareDir, ["fetch", "--no-tags", "--depth=1", "--filter=blob:none", "origin", cleanRef], {
      encoding: "utf8",
    });
    const sha = runGit(bareDir, ["rev-parse", "--verify", "FETCH_HEAD^{commit}"], {
      encoding: "utf8",
    })
      .trim()
      .toLowerCase();
    runGit(bareDir, ["update-ref", `refs/tier1/${sha}`, sha], { encoding: "utf8" });
    return { bareDir, commit: sha, normalizedUrl };
  } catch (err) {
    throw new Tier1SourceError(`cannot fetch ref ${cleanRef} from ${normalizedUrl}: ${formatGitErr(err)}`, err, 502);
  }
}

function normalizeSha256Hex(raw, label = "hash") {
  const clean = String(raw ?? "").trim().replace(/^sha256:/i, "").toLowerCase();
  if (!HEX64_RE.test(clean)) {
    throw new Tier1IntegrityError(`invalid expected ${label}: ${String(raw)}`);
  }
  return clean;
}

/**
 * Verify an extracted skill directory on disk against expected per-file SHA-256 map
 * and/or expected artifact hash (`sha256:...`).
 */
export function verifyCachedSkillTree(
  skillDir,
  { files: expectedFiles = null, artifact: expectedArtifact = null, requireSkillMd = true } = {},
) {
  let lst;
  try {
    lst = lstatSync(skillDir);
  } catch (err) {
    if (err?.code === "ENOENT") {
      throw new Tier1IntegrityError(`SHA-256 mismatch: cached tree directory missing (${skillDir})`);
    }
    throw err;
  }
  if (lst.isSymbolicLink() || !lst.isDirectory()) {
    throw new Tier1IntegrityError(`SHA-256 mismatch: cached tree is not a real directory (${skillDir})`);
  }

  let scanned;
  try {
    scanned = scanTree(skillDir, { strict: true });
  } catch (err) {
    throw new Tier1IntegrityError(`SHA-256 mismatch: ${err.message}`);
  }

  const actualByPath = new Map(scanned.files.map((f) => [f.path, f]));

  if (expectedFiles && typeof expectedFiles === "object") {
    const expectedEntries = Object.entries(expectedFiles).map(([rel, h]) => [
      assertSafeRelPath(rel, "expected file path"),
      normalizeSha256Hex(h, rel),
    ]);
    const expectedMap = new Map(expectedEntries);

    for (const [expPath, expSha] of expectedMap.entries()) {
      const actual = actualByPath.get(expPath);
      if (!actual) {
        throw new Tier1IntegrityError(`SHA-256 mismatch: missing cached file ${expPath}`);
      }
      if (actual.sha256 !== expSha) {
        throw new Tier1IntegrityError(
          `SHA-256 mismatch for ${expPath}: expected ${expSha}, got ${actual.sha256}`,
        );
      }
    }
    for (const actualPath of actualByPath.keys()) {
      if (!expectedMap.has(actualPath)) {
        throw new Tier1IntegrityError(`SHA-256 mismatch: unexpected cached file ${actualPath}`);
      }
    }
  }

  if (expectedArtifact !== null && expectedArtifact !== undefined) {
    const expArt = `sha256:${normalizeSha256Hex(expectedArtifact, "artifact")}`;
    if (scanned.artifact !== expArt) {
      throw new Tier1IntegrityError(
        `SHA-256 mismatch: expected artifact ${expArt}, got ${scanned.artifact}`,
      );
    }
  }

  if (requireSkillMd && !actualByPath.has("SKILL.md")) {
    throw new Tier1IntegrityError("SHA-256 mismatch: extracted tree is missing SKILL.md");
  }

  return scanned;
}

/**
 * Read and resolve files for a commit directly from Git objects (`ls-tree` + `cat-file`) in memory.
 * Computes authoritative per-file SHA-256 digests and `artifactHash` directly from the bare Git commit.
 * Materializes safe in-scope `120000` symlinks and rejects escaping symlinks or `160000` submodules.
 */
export function readTreeAtCommit({
  bareDir,
  commit,
  subdir = ".",
  paths = null,
  exclude = [],
  extraFiles = null,
  normalizeOpenaiYaml = false,
} = {}) {
  const normSubdir = normalizeSubdir(subdir);
  const subPrefix = normSubdir === "." ? "" : `${normSubdir}/`;
  const scopedPaths = Array.isArray(paths) && paths.length > 0
    ? paths.map((p) => assertSafeRelPath(p, "paths entry"))
    : null;
  const excludeSet = new Set((exclude ?? []).map((p) => assertSafeRelPath(p, "exclude entry")));

  const extraMap = new Map();
  if (extraFiles && typeof extraFiles === "object") {
    for (const [destRel, repoRel] of Object.entries(extraFiles)) {
      extraMap.set(assertSafeRelPath(destRel, "extraFiles dest"), assertSafeRelPath(repoRel, "extraFiles source"));
    }
  }

  const treeScopes = [];
  if (scopedPaths) {
    for (const p of scopedPaths) treeScopes.push(subPrefix + p);
  } else if (subPrefix) {
    treeScopes.push(normSubdir);
  }
  for (const repoRel of extraMap.values()) {
    treeScopes.push(repoRel);
  }

  const lsArgs = ["--literal-pathspecs", "ls-tree", "-r", "-z", "--full-tree", commit];
  if (treeScopes.length > 0) lsArgs.push("--", ...new Set(treeScopes));

  let rawLs;
  try {
    rawLs = runGit(bareDir, lsArgs, { encoding: "utf8" });
  } catch (err) {
    throw new Tier1SourceError(`failed to read tree for commit ${commit}: ${formatGitErr(err)}`, err, 502);
  }

  const rawEntries = [];
  for (const row of rawLs.split("\0").filter(Boolean)) {
    const tabIdx = row.indexOf("\t");
    if (tabIdx === -1) continue;
    const [mode, type, oid] = row.slice(0, tabIdx).split(" ");
    const repoPath = row.slice(tabIdx + 1);
    if (mode === "160000" || type === "commit") {
      throw new Error(`Unsupported Git submodule in Tier-1 source: ${repoPath} (160000)`);
    }
    if (type !== "blob" || !["100644", "100755", "120000"].includes(mode)) {
      throw new Error(`Unsupported Git tree entry in Tier-1 source: ${repoPath} (${mode} ${type})`);
    }
    rawEntries.push({ repoPath, mode, oid });
  }

  if (rawEntries.length === 0) {
    throw new Error(`Empty Git tree at commit ${commit} (subdir: ${normSubdir})`);
  }

  // Prefetch missing blobs in one packfile when using a blobless bare cache
  const oidInput = rawEntries.map((e) => `${e.oid}\n`).join("");
  try {
    const checkOut = execFileSync(
      "git",
      ["--no-lazy-fetch", ...GIT_SAFE_CONFIG_ARGS, "-C", bareDir, "cat-file", "--batch-check"],
      {
        env: cleanGitEnv(),
        input: oidInput,
        encoding: "utf8",
        windowsHide: true,
        maxBuffer: 128 * 1024 * 1024,
      },
    );
    if (checkOut.includes(" missing")) {
      const archiveArgs = ["--literal-pathspecs", "archive", "--format=tar", commit];
      if (treeScopes.length > 0) archiveArgs.push("--", ...new Set(treeScopes));
      runGit(bareDir, archiveArgs, { stdio: ["ignore", "ignore", "pipe"] });
    }
  } catch (err) {
    throw new Tier1SourceError(`failed to prefetch blobs for commit ${commit}: ${formatGitErr(err)}`, err, 502);
  }

  let batchBuf;
  try {
    batchBuf = runGit(bareDir, ["cat-file", "--batch"], { input: oidInput });
  } catch (err) {
    throw new Tier1SourceError(`failed to read blobs for commit ${commit}: ${formatGitErr(err)}`, err, 502);
  }

  const blobByRepoPath = new Map();
  let offset = 0;
  for (const entry of rawEntries) {
    const nl = batchBuf.indexOf(10, offset);
    if (nl === -1) throw new Error("Truncated git cat-file --batch header");
    const [oid, type, sizeStr] = batchBuf.subarray(offset, nl).toString("utf8").split(" ");
    const size = Number(sizeStr);
    if (oid !== entry.oid || type !== "blob" || !Number.isSafeInteger(size) || size < 0) {
      throw new Error(`Invalid git cat-file --batch response for ${entry.repoPath}`);
    }
    offset = nl + 1;
    const bytes = Buffer.from(batchBuf.subarray(offset, offset + size));
    offset += size + 1;
    blobByRepoPath.set(entry.repoPath, { bytes, mode: entry.mode });
  }

  const mapDestPath = (rel) =>
    normalizeOpenaiYaml ? rel.replace(/(^|\/)agents\/openai\.yml$/, "$1agents/openai.yaml") : rel;

  // Map selected entries into skill-relative destination paths
  const destEntries = new Map();
  for (const { repoPath, mode } of rawEntries) {
    if (!repoPath.startsWith(subPrefix)) continue;
    const relInSubdir = repoPath.slice(subPrefix.length);
    if (!relInSubdir) continue;
    if (scopedPaths && !scopedPaths.some((s) => relInSubdir === s || relInSubdir.startsWith(`${s}/`))) {
      continue;
    }
    if (excludeSet.has(relInSubdir)) continue;
    const destRel = assertSafeRelPath(mapDestPath(relInSubdir), "extracted file path");
    destEntries.set(destRel, { bytes: blobByRepoPath.get(repoPath).bytes, mode });
  }

  for (const [destRel, repoRel] of extraMap.entries()) {
    if (destEntries.has(destRel)) continue;
    const found = blobByRepoPath.get(repoRel);
    if (!found) throw new Error(`Missing extra file ${repoRel} at commit ${commit}`);
    if (found.mode === "120000") {
      throw new Error(`Extra file ${repoRel} cannot be a symlink (120000)`);
    }
    destEntries.set(destRel, found);
  }

  // Validate and materialize in-scope 120000 symlinks; reject escaping or broken symlinks
  const resolveEntry = (relPath, seen = new Set()) => {
    const item = destEntries.get(relPath);
    if (!item) throw new Error(`Broken upstream symlink target: ${relPath}`);
    if (item.mode !== "120000") return item;
    if (seen.has(relPath)) throw new Error(`Cyclic upstream symlink: ${relPath}`);
    seen.add(relPath);
    const rawTarget = item.bytes.toString("utf8");
    if (
      !rawTarget ||
      rawTarget.startsWith("/") ||
      rawTarget.includes("\\") ||
      rawTarget.includes(":") ||
      rawTarget.includes("\0")
    ) {
      throw new Error(`Unsafe upstream symlink: ${relPath} -> ${rawTarget}`);
    }
    const resolved = posix.normalize(posix.join(posix.dirname(relPath), rawTarget));
    if (!resolved || resolved === "." || resolved === ".." || resolved.startsWith("../")) {
      throw new Error(`Upstream symlink escapes skill scope: ${relPath} -> ${rawTarget}`);
    }
    return resolveEntry(resolved, seen);
  };

  const entries = [];
  const files = {};
  const sortedPaths = [...destEntries.keys()].sort((a, b) =>
    Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8")),
  );
  for (const relPath of sortedPaths) {
    const resolvedItem = resolveEntry(relPath);
    const digest = sha256Hex(resolvedItem.bytes);
    files[relPath] = digest;
    entries.push({
      path: relPath,
      bytes: resolvedItem.bytes,
      mode: resolvedItem.mode,
      size: resolvedItem.bytes.length,
      sha256: digest,
    });
  }

  return {
    entries,
    files,
    artifact: artifactHash(entries),
  };
}

export function computeCommitTreeDigests(opts = {}) {
  const { entries, files, artifact } = readTreeAtCommit(opts);
  return {
    files,
    artifact,
    manifest: entries.map((e) => e.path),
  };
}

/**
 * Extract files for a commit directly from Git objects (`ls-tree` + `cat-file`) into `destDir`.
 * Preserves `100755` executable mode on POSIX, materializes safe in-scope symlinks, and rejects
 * `120000` symlinks escaping scope or `160000` submodules.
 */
export function extractTreeAtCommit({
  bareDir,
  commit,
  destDir,
  subdir = ".",
  paths = null,
  exclude = [],
  extraFiles = null,
  normalizeOpenaiYaml = false,
} = {}) {
  const { entries, files, artifact } = readTreeAtCommit({
    bareDir,
    commit,
    subdir,
    paths,
    exclude,
    extraFiles,
    normalizeOpenaiYaml,
  });

  mkdirSync(destDir, { recursive: true });
  for (const entry of entries) {
    const outPath = join(destDir, ...entry.path.split("/"));
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, entry.bytes);
    if (process.platform !== "win32" && entry.mode === "100755") {
      chmodSync(outPath, 0o755);
    }
  }

  return { files, artifact };
}

function buildSourceKey({ sourceKey, sourceId, normalizedUrl, subdir, paths, extraFiles }) {
  if (sourceKey) {
    if (!SAFE_KEY_RE.test(sourceKey) || sourceKey.endsWith(".")) {
      throw new Error(`Invalid sourceKey: ${sourceKey}`);
    }
    return sourceKey;
  }
  const scopeDigest = sha256Hex(
    JSON.stringify([normalizedUrl, normalizeSubdir(subdir), paths ?? null, extraFiles ?? null]),
  ).slice(0, 12);
  if (sourceId && SAFE_KEY_RE.test(sourceId) && !sourceId.endsWith(".")) {
    return `${sourceId}-${scopeDigest}`;
  }
  return scopeDigest;
}

function toResolvedTier1Skill({
  name,
  category,
  source,
  sha,
  tag,
  rulesHash,
  dir,
  verified,
  authoritativeFiles,
  authoritativeArtifact,
}) {
  return {
    name,
    ...(category ? { category } : {}),
    tier: 1,
    source,
    sourceRef: sha,
    ...(tag ? { tag } : {}),
    upstreamHash: sha,
    rulesHash,
    dir,
    manifest: verified.files.map((f) => f.path),
    expectedFiles: authoritativeFiles ?? Object.fromEntries(verified.files.map((f) => [f.path, f.sha256])),
    expectedArtifact: authoritativeArtifact ?? verified.artifact,
  };
}

function stageAndVerifyTree({
  bareDir,
  sha,
  targetParent,
  targetTreeDir,
  subdir,
  paths,
  exclude,
  extraFiles,
  normalizeOpenaiYaml,
  expectedFiles,
  expectedArtifact,
  requireSkillMd,
}) {
  mkdirSync(targetParent, { recursive: true });
  const stagingDir = join(targetParent, `.staging-${sha.slice(0, 12)}-${randomToken()}`);
  try {
    const extractedDigests = extractTreeAtCommit({
      bareDir,
      commit: sha,
      destDir: stagingDir,
      subdir,
      paths,
      exclude,
      extraFiles,
      normalizeOpenaiYaml,
    });
    const authoritativeFiles = expectedFiles ?? extractedDigests.files;
    const authoritativeArtifact = expectedArtifact ?? extractedDigests.artifact;
    let verified = verifyCachedSkillTree(stagingDir, {
      files: authoritativeFiles,
      artifact: authoritativeArtifact,
      requireSkillMd,
    });
    try {
      renameSync(stagingDir, targetTreeDir);
    } catch (err) {
      if (!existsSync(targetTreeDir)) throw err;
      verified = verifyCachedSkillTree(targetTreeDir, {
        files: authoritativeFiles,
        artifact: authoritativeArtifact,
        requireSkillMd,
      });
    }
    return { verified, authoritativeFiles, authoritativeArtifact };
  } finally {
    rmSync(stagingDir, { recursive: true, force: true });
  }
}

/**
 * Pull commit SHA into bare cache, extract atomically into `<cacheRoot>/trees/<sourceKey>/<commit>`,
 * verify SHA-256 (both on fresh extraction AND when reusing an existing cached directory),
 * and return a valid Tier-1 `ResolvedSkill` ready for `installSkill` / `copyBatch`.
 */
export function materializeTier1Skill(spec, { cacheRoot, home } = {}) {
  if (!spec || typeof spec !== "object") throw new Error("Tier-1 skill spec is required");
  const {
    name,
    sourceId = name,
    source,
    url,
    commit,
    tag = null,
    subdir = ".",
    paths = null,
    exclude = [],
    extraFiles = null,
    normalizeOpenaiYaml = false,
    files: expectedFiles = null,
    artifact: expectedArtifact = null,
    rulesHash = null,
    allowUnlocked = false,
    requireSkillMd = true,
    sourceKey: explicitSourceKey = null,
  } = spec;

  if (typeof name !== "string" || !SAFE_KEY_RE.test(name) || name.endsWith(".")) {
    throw new Error(`Invalid Tier-1 skill install name: ${String(name)}`);
  }
  if (!allowUnlocked && !expectedFiles && !expectedArtifact) {
    throw new Tier1IntegrityError(`Tier-1 skill '${name}' requires locked file hashes or artifact hash`);
  }

  const normalizedUrl = normalizeGitUrl(url);
  if (typeof commit !== "string" || !COMMIT_SHA_RE.test(commit.trim())) {
    throw new Tier1SourceError(`invalid commit SHA: ${String(commit)}`);
  }
  const sha = commit.trim().toLowerCase();
  const root = resolveTier1CacheRoot({ cacheRoot, home });
  const sourceKey = buildSourceKey({
    sourceKey: explicitSourceKey,
    sourceId,
    normalizedUrl,
    subdir,
    paths,
    extraFiles,
  });
  const sourceParent = join(root, "trees", sourceKey);
  const cachedTreeDir = join(sourceParent, sha);

  let authoritativeFiles = expectedFiles;
  let authoritativeArtifact = expectedArtifact;
  let verified;
  if (existsSync(cachedTreeDir)) {
    if (!authoritativeFiles || authoritativeArtifact === null || authoritativeArtifact === undefined) {
      const { bareDir } = fetchCommit({ url: normalizedUrl, commit: sha, cacheRoot: root });
      const gitDigests = computeCommitTreeDigests({
        bareDir,
        commit: sha,
        subdir,
        paths,
        exclude,
        extraFiles,
        normalizeOpenaiYaml,
      });
      authoritativeFiles = authoritativeFiles ?? gitDigests.files;
      authoritativeArtifact = authoritativeArtifact ?? gitDigests.artifact;
    }
    verified = verifyCachedSkillTree(cachedTreeDir, {
      files: authoritativeFiles,
      artifact: authoritativeArtifact,
      requireSkillMd,
    });
  } else {
    const { bareDir } = fetchCommit({ url: normalizedUrl, commit: sha, cacheRoot: root });
    ({ verified, authoritativeFiles, authoritativeArtifact } = stageAndVerifyTree({
      bareDir,
      sha,
      targetParent: sourceParent,
      targetTreeDir: cachedTreeDir,
      subdir,
      paths,
      exclude,
      extraFiles,
      normalizeOpenaiYaml,
      expectedFiles: authoritativeFiles,
      expectedArtifact: authoritativeArtifact,
      requireSkillMd,
    }));
  }

  return toResolvedTier1Skill({
    name,
    category: spec.category,
    source: source ?? `parking-agents:tier1/${sourceId}/${name}`,
    sha,
    tag,
    rulesHash,
    dir: cachedTreeDir,
    verified,
    authoritativeFiles,
    authoritativeArtifact,
  });
}

/**
 * Resolve a Tier-1 skill strictly from existing local disk cache (`trees/` or local `bareDir` objects),
 * performing ZERO network fetches. Returns `null` if unavailable locally or corrupt.
 */
export function resolveLocalCachedTier1Skill(
  spec,
  { cacheRoot, home, readOnly = false, extractCacheRoot = null } = {},
) {
  try {
    if (!spec || typeof spec !== "object") return null;
    const {
      name,
      sourceId = name,
      source,
      url,
      commit,
      tag = null,
      subdir = ".",
      paths = null,
      exclude = [],
      extraFiles = null,
      normalizeOpenaiYaml = false,
      files: expectedFiles = null,
      artifact: expectedArtifact = null,
      rulesHash = null,
      requireSkillMd = true,
      sourceKey: explicitSourceKey = null,
    } = spec;
    if (typeof name !== "string" || !SAFE_KEY_RE.test(name) || name.endsWith(".")) return null;
    if (typeof url !== "string" || !url.trim()) return null;
    if (typeof commit !== "string" || !COMMIT_SHA_RE.test(commit.trim())) return null;
    const sha = commit.trim().toLowerCase();
    const trimmedUrl = url.trim();
    const root = resolveTier1CacheRoot({ cacheRoot, home });
    const sourceKey = buildSourceKey({
      sourceKey: explicitSourceKey,
      sourceId,
      normalizedUrl: trimmedUrl,
      subdir,
      paths,
      extraFiles,
    });
    const bareDir = join(root, "git", `${sha256Hex(trimmedUrl)}.git`);
    const resolvedSource = source ?? `parking-agents:tier1/${sourceId}/${name}`;
    const finish = (dir, verified, authoritativeFiles, authoritativeArtifact) =>
      toResolvedTier1Skill({
        name,
        category: spec.category,
        source: resolvedSource,
        sha,
        tag,
        rulesHash,
        dir,
        verified,
        authoritativeFiles,
        authoritativeArtifact,
      });

    const verifyExistingTree = (treeDir) => {
      let authoritativeFiles = expectedFiles;
      let authoritativeArtifact = expectedArtifact;
      if (!authoritativeFiles || authoritativeArtifact === null || authoritativeArtifact === undefined) {
        if (!existsSync(join(bareDir, "HEAD")) || !hasCommitLocally(bareDir, sha)) {
          return null;
        }
        const gitDigests = computeCommitTreeDigests({
          bareDir,
          commit: sha,
          subdir,
          paths,
          exclude,
          extraFiles,
          normalizeOpenaiYaml,
        });
        authoritativeFiles = authoritativeFiles ?? gitDigests.files;
        authoritativeArtifact = authoritativeArtifact ?? gitDigests.artifact;
      }

      const verified = verifyCachedSkillTree(treeDir, {
        files: authoritativeFiles,
        artifact: authoritativeArtifact,
        requireSkillMd,
      });
      return finish(treeDir, verified, authoritativeFiles, authoritativeArtifact);
    };

    const cachedTreeDir = join(root, "trees", sourceKey, sha);
    if (existsSync(cachedTreeDir)) {
      return verifyExistingTree(cachedTreeDir);
    }

    if (readOnly && !extractCacheRoot) return null;
    if (!existsSync(join(bareDir, "HEAD")) || !hasCommitLocally(bareDir, sha)) {
      return null;
    }

    const targetRoot = extractCacheRoot ? resolveTier1CacheRoot({ cacheRoot: extractCacheRoot, home }) : root;
    const targetSourceParent = join(targetRoot, "trees", sourceKey);
    const targetTreeDir = join(targetSourceParent, sha);
    if (existsSync(targetTreeDir)) {
      return verifyExistingTree(targetTreeDir);
    }

    const { verified, authoritativeFiles, authoritativeArtifact } = stageAndVerifyTree({
      bareDir,
      sha,
      targetParent: targetSourceParent,
      targetTreeDir,
      subdir,
      paths,
      exclude,
      extraFiles,
      normalizeOpenaiYaml,
      expectedFiles,
      expectedArtifact,
      requireSkillMd,
    });
    return finish(targetTreeDir, verified, authoritativeFiles, authoritativeArtifact);
  } catch {
    return null;
  }
}

/**
 * Resolve a Tier-1 skill spec into a `ResolvedSkill`.
 * When `allowUnreachable: true`, `Tier1SourceError` (unreachable URL/commit) is captured on
 * `ResolvedSkill.sourceError` instead of throwing, allowing batch installers (`copyBatch`) to
 * record `source-unreachable` for this skill while continuing to install healthy sibling skills.
 */
export function resolveTier1Skill(spec, { cacheRoot, home, allowUnreachable = false } = {}) {
  try {
    return materializeTier1Skill(spec, { cacheRoot, home });
  } catch (err) {
    if (!allowUnreachable || !(err instanceof Tier1SourceError)) throw err;
    const name = spec?.name ?? "unknown";
    const sourceId = spec?.sourceId ?? name;
    const sha = typeof spec?.commit === "string" && spec.commit.trim() ? spec.commit.trim().toLowerCase() : "unreachable";
    const root = resolveTier1CacheRoot({ cacheRoot, home });
    const placeholderDir = join(root, "trees", `_unreachable-${sourceId}`, sha);
    return {
      name,
      ...(spec?.category ? { category: spec.category } : {}),
      tier: 1,
      source: spec?.source ?? `parking-agents:tier1/${sourceId}/${name}`,
      sourceRef: sha,
      upstreamHash: sha,
      rulesHash: spec?.rulesHash ?? null,
      dir: placeholderDir,
      sourceError: err.message,
    };
  }
}

/**
 * Enumerate Tier-1 skill specs declared in a repository workspace without performing network fetches:
 *   1. Explicit `config/tier1-sources.json` (if present);
 *   2. Zero-modification sources in `config/upstream-skills.json` + `config/upstream-skills.lock.json`
 *      whose in-tree `skills/third-party/<id>/...` copy is absent/deleted from the workspace.
 */
export function discoverTier1RepoSpecs({ root = repoRoot, repoRoot: aliasRepoRoot } = {}) {
  const wsRoot = resolve(aliasRepoRoot ?? root);
  const specs = [];

  // 1. Optional config/tier1-sources.json
  const tier1CfgPath = join(wsRoot, "config", "tier1-sources.json");
  if (existsSync(tier1CfgPath)) {
    const raw = JSON.parse(readFileSync(tier1CfgPath, "utf8"));
    if (raw?.schemaVersion === 1 && raw.sources && typeof raw.sources === "object") {
      for (const [sourceId, src] of Object.entries(raw.sources)) {
        const skillsObj = src?.skills ?? {};
        for (const [skillName, sk] of Object.entries(skillsObj)) {
          specs.push({
            name: skillName,
            category: sk.category ?? src.category ?? "third-party",
            sourceId,
            source: sk.source ?? `parking-agents:tier1/${sourceId}/${skillName}`,
            url: src.url,
            commit: sk.commit ?? src.commit,
            tag: sk.tag ?? src.tag ?? null,
            subdir: sk.subdir ?? src.subdir ?? ".",
            paths: sk.paths ?? src.paths ?? null,
            exclude: sk.exclude ?? src.exclude ?? [],
            extraFiles: sk.extraFiles ?? null,
            files: sk.files ?? null,
            artifact: sk.artifact ?? null,
          });
        }
      }
    }
  }

  // 2. Zero-mod sources in config/upstream-skills.json + config/upstream-skills.lock.json
  //    whose in-tree copy under skills/third-party/<sourceId> is absent on disk.
  const upstreamCfgPath = join(wsRoot, "config", "upstream-skills.json");
  const upstreamLockPath = join(wsRoot, "config", "upstream-skills.lock.json");
  if (existsSync(upstreamCfgPath) && existsSync(upstreamLockPath)) {
    const cfg = JSON.parse(readFileSync(upstreamCfgPath, "utf8"));
    const lock = JSON.parse(readFileSync(upstreamLockPath, "utf8"));
    for (const [sourceId, srcCfg] of Object.entries(cfg?.sources ?? {})) {
      const lockRec = lock?.sources?.[sourceId];
      if (!lockRec?.commit || !lockRec?.files) continue;
      // Tier-1 ("只装不改") excludes sources that patch content or rewrite install identities
      if (srcCfg.textPatches?.length || (srcCfg.installNames && Object.keys(srcCfg.installNames).length > 0)) {
        continue;
      }
      const targetPrefix = `${srcCfg.target ?? `skills/third-party/${sourceId}`}/`;
      const skillMdKeys = Object.keys(lockRec.files).filter(
        (p) => p.startsWith(targetPrefix) && p.endsWith("/SKILL.md"),
      );
      for (const skillMdKey of skillMdKeys) {
        const relSkillDir = skillMdKey.slice(0, -"/SKILL.md".length);
        const inTreeDir = join(wsRoot, ...relSkillDir.split("/"));
        if (existsSync(join(inTreeDir, "SKILL.md"))) continue;

        const skillName = basename(relSkillDir);
        const relUnderTarget = relSkillDir.slice(targetPrefix.length);
        const expectedFiles = {};
        for (const [filePath, fileSha] of Object.entries(lockRec.files)) {
          if (filePath.startsWith(`${relSkillDir}/`)) {
            expectedFiles[filePath.slice(relSkillDir.length + 1)] = fileSha;
          }
        }

        const baseSubdir = normalizeSubdir(srcCfg.subdir ?? ".");
        const skillsRoot = srcCfg.skillsRoot ?? "skills";
        const skillSubdir =
          skillsRoot === "."
            ? baseSubdir
            : posix.join(baseSubdir === "." ? "" : baseSubdir, skillsRoot, relUnderTarget);

        let scopedPaths = null;
        const extraFiles = {};
        if (skillsRoot === ".") {
          scopedPaths = srcCfg.paths ?? null;
        } else {
          for (const lic of ["LICENSE", "LICENSE.md", "LICENSE.txt"]) {
            if (Object.hasOwn(expectedFiles, lic)) {
              const rootLic = baseSubdir === "." ? lic : `${baseSubdir}/${lic}`;
              if (!srcCfg.paths || srcCfg.paths.includes(lic)) {
                extraFiles[lic] = rootLic;
              }
            }
          }
        }

        const rulesHash =
          lockRec.adapterVersion !== undefined && lockRec.generatorHash && lockRec.configHash
            ? sha256Hex(JSON.stringify([lockRec.adapterVersion, lockRec.generatorHash, lockRec.configHash]))
            : null;

        specs.push({
          name: skillName,
          category: "third-party",
          sourceId,
          source: `parking-agents:${relSkillDir}`,
          url: lockRec.source ?? srcCfg.url,
          commit: lockRec.commit,
          tag: lockRec.tag ?? null,
          subdir: skillSubdir,
          paths: scopedPaths,
          exclude: srcCfg.exclude ?? [],
          extraFiles: Object.keys(extraFiles).length > 0 ? extraFiles : null,
          normalizeOpenaiYaml: true,
          files: expectedFiles,
          rulesHash,
        });
      }
    }
  }

  return specs;
}

/**
 * Discover and resolve Tier-1 skills declared in a repository workspace.
 */
export function resolveTier1RepoSkills({
  root = repoRoot,
  repoRoot: aliasRepoRoot,
  cacheRoot,
  home,
  allowUnreachable = true,
  onlyNames = null,
} = {}) {
  const wsRoot = resolve(aliasRepoRoot ?? root);
  const filterSet = onlyNames ? new Set(onlyNames) : null;
  const specs = discoverTier1RepoSpecs({ root: wsRoot });
  const results = [];
  for (const spec of specs) {
    if (filterSet && !filterSet.has(spec.name)) continue;
    results.push(resolveTier1Skill(spec, { cacheRoot, home, allowUnreachable }));
  }
  return results;
}

/**
 * Fetch two commit SHAs into the user-level bare cache and return `git diff <oldCommit>..<newCommit>`.
 */
export function diffTier1Commits({
  url,
  oldCommit,
  newCommit,
  paths = null,
  subdir = ".",
  cacheRoot,
  home,
} = {}) {
  const first = fetchCommit({ url, commit: oldCommit, cacheRoot, home });
  const second = fetchCommit({ url, commit: newCommit, cacheRoot, home });

  const normSubdir = normalizeSubdir(subdir);
  const prefix = normSubdir === "." ? "" : `${normSubdir}/`;
  const pathList = Array.isArray(paths) && paths.length > 0
    ? paths.map((p) => prefix + assertSafeRelPath(p, "diff path"))
    : normSubdir !== "."
      ? [normSubdir]
      : [];

  const diffArgs = ["--literal-pathspecs", "diff", `${first.commit}..${second.commit}`];
  if (pathList.length > 0) diffArgs.push("--", ...pathList);

  try {
    return runGit(first.bareDir, diffArgs, { encoding: "utf8" });
  } catch (err) {
    throw new Tier1SourceError(
      `failed to diff ${first.commit}..${second.commit}: ${formatGitErr(err)}`,
      err,
    );
  }
}

const CLI_USAGE = `Usage:
  node scripts/skill-tier1-fetch.mjs diff --url <url> --old <sha1> --new <sha2> [--paths p1,p2] [--subdir <dir>] [--cache-root <dir>]`;

export function main(argv = process.argv.slice(2)) {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === "--help" || cmd === "-h" || cmd === "help") {
    console.log(CLI_USAGE);
    return 0;
  }
  if (cmd !== "diff") {
    console.error(`ERROR: unknown subcommand '${cmd}'\n${CLI_USAGE}`);
    return 2;
  }

  const opts = { url: null, oldCommit: null, newCommit: null, paths: null, subdir: ".", cacheRoot: undefined };
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    const next = () => {
      const val = rest[++i];
      if (!val || val.startsWith("--")) throw new Error(`${arg} requires a value`);
      return val;
    };
    if (arg === "--url") opts.url = next();
    else if (arg === "--old") opts.oldCommit = next();
    else if (arg === "--new") opts.newCommit = next();
    else if (arg === "--paths") {
      opts.paths = next()
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (arg === "--subdir") opts.subdir = next();
    else if (arg === "--cache-root") opts.cacheRoot = next();
    else if (arg === "--help" || arg === "-h") {
      console.log(CLI_USAGE);
      return 0;
    } else {
      throw new Error(`Unknown flag: ${arg}`);
    }
  }

  if (!opts.url || !opts.oldCommit || !opts.newCommit) {
    console.error(`ERROR: diff requires --url, --old, and --new\n${CLI_USAGE}`);
    return 2;
  }

  const out = diffTier1Commits(opts);
  process.stdout.write(out);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exitCode = 1;
  }
}
