#!/usr/bin/env node
/**
 * Public release sanitization & copyleft license gate (#275).
 * Zero external dependencies — pure Node built-in modules.
 *
 * Modes:
 *   node scripts/check-public-sanitization.mjs [--scope public|all] [--repo-root <dir>] [--json]
 *   node scripts/check-public-sanitization.mjs --staged [--scope public|all] [--repo-root <dir>] [--json]
 *   node scripts/check-public-sanitization.mjs --paths <f1> <f2> ... [--json]
 *   node scripts/check-public-sanitization.mjs --dir <extractedBundleDir> [--check-license] [--json]
 */

import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const defaultRepoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const toPosix = (p) => p.split(sep).join("/").replace(/\\/g, "/").replace(/^\.\/+/, "");

function normalizePrefix(raw) {
  return String(raw ?? "").trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

export function loadPublicReleaseConfig(root = defaultRepoRoot) {
  const cfgPath = join(root, "config", "public-release.json");
  if (!existsSync(cfgPath)) {
    throw new Error(`Missing public release config: ${cfgPath}`);
  }
  const parsed = JSON.parse(readFileSync(cfgPath, "utf8"));
  if (parsed?.schemaVersion !== 1) {
    throw new Error(`Unsupported schemaVersion in config/public-release.json: ${parsed?.schemaVersion}`);
  }
  return {
    schemaVersion: 1,
    publicBundle: Boolean(parsed.publicBundle),
    privatePaths: (parsed.privatePaths ?? []).map(normalizePrefix).filter(Boolean),
    excludedCopyleftPaths: (parsed.excludedCopyleftPaths ?? []).map(normalizePrefix).filter(Boolean),
    privateSkillNames: [...(parsed.privateSkillNames ?? [])],
  };
}

export function matchesExcludedPath(relPosix, prefixes) {
  const clean = normalizePrefix(relPosix);
  for (const p of prefixes) {
    if (clean === p || clean.startsWith(`${p}/`)) return true;
  }
  return false;
}

const SANITIZATION_RULES = [
  {
    id: "internal-domain",
    re: /\b[a-z0-9.-]*51vr\.local\b|\b51world-ai-copilot\b|(?:https?:\/\/|ssh:\/\/|git@)[a-z0-9.-]+\.(?:internal|corp|intranet|localdomain)\b|\b(?:[a-z0-9-]{2,}\.){2,}(?:internal|corp|intranet)\b|\b(?:git|gitlab|jenkins|harbor|nexus|jira|confluence|ldap|sso|vpn)\.[a-z0-9.-]*\.(?:local|internal|corp|intranet|lan)\b/g,
  },
  {
    id: "internal-domain",
    re: /\b[A-Z0-9.-]*51VR\.LOCAL\b|\b51WORLD-AI-COPILOT\b/gi,
    dedupeWith: "internal-domain",
  },
  {
    id: "private-ip",
    re: /(?<![0-9A-Za-z._-])(?:10\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)|192\.168\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)|172\.(?:1[6-9]|2\d|3[01])\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d))(?![0-9A-Za-z._-])/g,
  },
  {
    id: "personal-path",
    re: /\bUsers(?:[\\/]|\\\\)+parking\b|[A-Za-z]:(?:[\\/]|\\\\)+GIT(?:[\\/]|\\\\)/gi,
  },
  {
    id: "credential-token",
    re: /\bghp_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{30,}\b|\bglpat-[A-Za-z0-9_-]{20,}\b|\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{20,}\b|\bAKIA[0-9A-Z]{16}\b|-----BEGIN (?:[A-Z0-9]+ ){0,4}PRIVATE KEY-----|https?:\/\/[^/\s:@]+:[^/\s@"'`<>]+@/g,
  },
];

const URL_CREDENTIALS_REDACT_RE = /(https?:\/\/)[^/\s:@]+:[^/\s@"'`<>]+(@)/gi;
const CREDENTIAL_REDACT_RE =
  /\b(ghp_|github_pat_|glpat-|sk-(?:proj-|ant-|live-|test-)?|AKIA)[A-Za-z0-9_-]{12,}\b|(-----BEGIN (?:[A-Z0-9]+ ){0,4}PRIVATE KEY-----)/g;

function redactSingleCredentialMatch(rawMatch) {
  const s = String(rawMatch ?? "");
  if (/^https?:\/\//i.test(s)) {
    const schemeEnd = s.indexOf("://") + 3;
    return `${s.slice(0, schemeEnd)}[REDACTED_CREDENTIALS]@`;
  }
  if (s.startsWith("-----BEGIN ")) {
    return "[REDACTED_PRIVATE_KEY_HEADER]";
  }
  const prefixMatch = s.match(/^(ghp_|github_pat_|glpat-|sk-(?:proj-|ant-|live-|test-)?|AKIA)/);
  if (prefixMatch) {
    return `${prefixMatch[1]}[REDACTED]`;
  }
  return "[REDACTED]";
}

function redactSecretsInText(input) {
  const step1 = String(input ?? "").replace(URL_CREDENTIALS_REDACT_RE, "$1[REDACTED_CREDENTIALS]$2");
  return step1.replace(CREDENTIAL_REDACT_RE, (_full, tokPrefix, keyHeader) => {
    if (tokPrefix) return `${tokPrefix}[REDACTED]`;
    if (keyHeader) return "[REDACTED_PRIVATE_KEY_HEADER]";
    return "[REDACTED]";
  });
}

// Explicit file-path + exact-value allowlist for verified benign upstream tutorial RFC1918 examples
// and synthetic secret-redaction contract test vectors. Any other file or value triggers a violation.
const ip = (...octets) => octets.join(".");
const tp = (sub) => ["skills", "third-party", sub].join("/");
const up = (sub) => ["third-party", "upstream", sub].join("/");
const VERIFIED_BENIGN_ALLOWLIST = new Map([
  [
    tp("modern-web-guidance/modern-web-guidance/guides/security/local-network-access.md"),
    { "private-ip": new Set([ip(10, 0, 0, 0), ip(172, 16, 0, 0), ip(192, 168, 0, 0), ip(192, 168, 1, 100)]) },
  ],
  [
    up("modern-web-guidance/skills/modern-web-guidance/guides/security/local-network-access.md"),
    { "private-ip": new Set([ip(10, 0, 0, 0), ip(172, 16, 0, 0), ip(192, 168, 0, 0), ip(192, 168, 1, 100)]) },
  ],
  [
    tp("ssh-easy-link/ssh-easy-link/SKILL.md"),
    { "private-ip": new Set([ip(192, 168, 1, 220)]) },
  ],
  [
    tp("ssh-easy-link/ssh-easy-link/docs/real-machine-checklist.md"),
    { "private-ip": new Set([ip(192, 168, 1, 27), ip(192, 168, 1, 220)]) },
  ],
  [
    "skills/workflow/aes-qa/scripts/tests/companion-shots.contract.mjs",
    { "credential-token": new Set([["ghp", "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"].join("_")]) },
  ],
  [
    "skills/pub/ai-model-check/tests/env-tests.mjs",
    {
      "credential-token": new Set([
        ["http://alice", "s3cret@"].join(":"),
        ["http://u", "${PROXY_SECRET}@"].join(":"),
        ["sk", "ant", "should", "hide", "1234567890"].join("-"),
        ["sk", "abcdefghijklmnop1234"].join("-"),
      ]),
      "private-ip": new Set([ip(192, 168, 1, 1)]),
    },
  ],
]);

function isAllowlistedHit(relPosix, ruleId, matchValue) {
  const entry = VERIFIED_BENIGN_ALLOWLIST.get(relPosix);
  if (!entry) return false;
  const set = entry[ruleId];
  return Boolean(set && set.has(matchValue));
}

const COPYLEFT_FILE_RE = /^(?:LICENSE(?:\..+)?|COPYING(?:\..+)?|SKILL\.md|UPSTREAM\.md)$/i;
const COPYLEFT_TEXT_RE = /GNU AFFERO GENERAL PUBLIC LICENSE|\bAGPL(?:-3\.0(?:-only|-or-later)?)?\b/i;

function buildGitEnv({ preserveIndex = false } = {}) {
  const env = { ...process.env };
  delete env.GIT_PREFIX;
  if (!preserveIndex) {
    delete env.GIT_INDEX_FILE;
  }
  return env;
}

function gitTrackedFiles(root) {
  const out = execFileSync("git", ["--no-optional-locks", "ls-files", "-z"], {
    cwd: root,
    env: buildGitEnv({ preserveIndex: false }),
    encoding: "utf8",
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 32 * 1024 * 1024,
  });
  return out
    .split("\0")
    .filter((s) => s.length > 0)
    .map(toPosix);
}

function gitStagedLiveFiles(root) {
  const env = buildGitEnv({ preserveIndex: true });
  const out = execFileSync(
    "git",
    ["--no-optional-locks", "diff", "--cached", "--no-renames", "--name-only", "-z", "--diff-filter=ACMR"],
    {
      cwd: root,
      env,
      encoding: "utf8",
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 32 * 1024 * 1024,
    },
  );
  return out
    .split("\0")
    .filter((s) => s.length > 0)
    .map(toPosix);
}

function gitReadStagedBlob(root, relPosix) {
  const env = buildGitEnv({ preserveIndex: true });
  return execFileSync("git", ["--no-optional-locks", "cat-file", "blob", `:${relPosix}`], {
    cwd: root,
    env,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 32 * 1024 * 1024,
  });
}

function walkDirectoryFiles(baseDir, { skipRelPrefixes = [] } = {}) {
  const results = [];
  const skipDirs = new Set([".git", "node_modules", ".parking-agents", ".upstream-sync"]);
  const normalizedSkips = skipRelPrefixes.map(normalizePrefix).filter(Boolean);
  const walk = (cur) => {
    for (const entry of readdirSync(cur, { withFileTypes: true })) {
      if (skipDirs.has(entry.name)) continue;
      const abs = join(cur, entry.name);
      const lst = lstatSync(abs, { throwIfNoEntry: false });
      if (!lst || lst.isSymbolicLink()) continue;
      const rel = toPosix(relative(baseDir, abs));
      if (normalizedSkips.length > 0 && matchesExcludedPath(rel, normalizedSkips)) continue;
      if (lst.isDirectory()) {
        walk(abs);
      } else if (lst.isFile()) {
        results.push(rel);
      }
    }
  };
  walk(baseDir);
  return results.sort();
}

function collectLineCredentialSpans(lineText, relPosix) {
  const credRule = SANITIZATION_RULES.find((r) => r.id === "credential-token");
  if (!lineText || !credRule) return { spans: [], maskedLine: redactSecretsInText(lineText) };
  const spans = [];
  for (const m of lineText.matchAll(credRule.re)) {
    if (isAllowlistedHit(relPosix, "credential-token", m[0])) continue;
    spans.push({
      start: m.index,
      end: m.index + m[0].length,
      raw: m[0],
      replacement: redactSingleCredentialMatch(m[0]),
    });
  }
  if (spans.length === 0) {
    return { spans, maskedLine: redactSecretsInText(lineText) };
  }
  spans.sort((a, b) => a.start - b.start || b.end - a.end);
  let cursor = 0;
  let built = "";
  for (const sp of spans) {
    if (sp.start < cursor) continue;
    built += lineText.slice(cursor, sp.start) + sp.replacement;
    cursor = sp.end;
  }
  built += lineText.slice(cursor);
  return { spans, maskedLine: redactSecretsInText(built) };
}

function scanBuffer(buf, relPosix, { checkLicense = false, onlyCredentialTokens = false } = {}) {
  if (!Buffer.isBuffer(buf) || buf.includes(0)) return [];

  const text = buf.toString("utf8");
  const lines = text.split(/\r?\n/);
  const hits = [];

  if (checkLicense && !onlyCredentialTokens && relPosix.startsWith("skills/")) {
    const baseName = relPosix.split("/").pop() ?? "";
    if (COPYLEFT_FILE_RE.test(baseName)) {
      for (let i = 0; i < lines.length; i += 1) {
        if (COPYLEFT_TEXT_RE.test(lines[i])) {
          const { maskedLine } = collectLineCredentialSpans(lines[i], relPosix);
          hits.push({
            file: relPosix,
            line: i + 1,
            rule: "copyleft-license",
            snippet: maskedLine.trim().slice(0, 160),
          });
          break;
        }
      }
    }
  }

  for (let i = 0; i < lines.length; i += 1) {
    const lineText = lines[i];
    if (!lineText) continue;
    const { spans: credSpans, maskedLine } = collectLineCredentialSpans(lineText, relPosix);
    const seenSpanOnLine = new Set();
    for (const rule of SANITIZATION_RULES) {
      if (onlyCredentialTokens && rule.id !== "credential-token") continue;
      const matches = lineText.matchAll(rule.re);
      for (const m of matches) {
        if (isAllowlistedHit(relPosix, rule.id, m[0])) continue;
        const mStart = m.index;
        const mEnd = mStart + m[0].length;
        const spanKey = `${rule.id}@${mStart}:${m[0].length}`;
        if (seenSpanOnLine.has(spanKey)) continue;
        seenSpanOnLine.add(spanKey);
        let safeMatch;
        if (rule.id === "credential-token") {
          safeMatch = redactSingleCredentialMatch(m[0]);
        } else if (credSpans.some((cs) => mStart < cs.end && cs.start < mEnd)) {
          safeMatch = "[REDACTED_IN_CREDENTIAL]";
        } else {
          safeMatch = redactSecretsInText(m[0]);
        }
        hits.push({
          file: relPosix,
          line: i + 1,
          rule: rule.id,
          match: safeMatch,
          snippet: maskedLine.trim().slice(0, 160),
        });
      }
    }
  }

  return hits;
}

function scanSingleFile(absPath, relPosix, opts = {}) {
  let buf;
  try {
    buf = readFileSync(absPath);
  } catch {
    return [];
  }
  return scanBuffer(buf, relPosix, opts);
}

export function runSanitizationCheck({
  repoRoot = defaultRepoRoot,
  dir = null,
  paths = null,
  staged = false,
  scope = "public",
  checkLicense = false,
} = {}) {
  if (dir !== null) {
    const absDir = resolve(dir);
    if (!existsSync(absDir)) {
      throw new Error(`Directory not found: ${absDir}`);
    }
    const relFiles = walkDirectoryFiles(absDir);
    const hits = [];
    for (const rel of relFiles) {
      hits.push(
        ...scanSingleFile(join(absDir, ...rel.split("/")), rel, {
          checkLicense,
        }),
      );
    }
    return {
      ok: hits.length === 0,
      mode: "dir",
      scannedFiles: relFiles.length,
      hitCount: hits.length,
      hits,
    };
  }

  const cfg = loadPublicReleaseConfig(repoRoot);
  const excludedPrefixes = [...cfg.privatePaths, ...cfg.excludedCopyleftPaths];

  if (staged) {
    const stagedPaths = gitStagedLiveFiles(repoRoot);
    const hits = [];
    let scannedCount = 0;
    for (const rel of stagedPaths) {
      const isExcludedInPublic = scope === "public" && matchesExcludedPath(rel, excludedPrefixes);
      let buf;
      try {
        buf = gitReadStagedBlob(repoRoot, rel);
      } catch (err) {
        const stageInfo = execFileSync(
          "git",
          ["--no-optional-locks", "ls-files", "--stage", "-z", "--", rel],
          {
            cwd: repoRoot,
            env: buildGitEnv({ preserveIndex: true }),
            encoding: "utf8",
            windowsHide: true,
            stdio: ["ignore", "pipe", "pipe"],
          },
        );
        if (stageInfo.startsWith("160000 ")) continue;
        throw new Error(`Failed to read staged Git index blob for '${rel}': ${err.message}`);
      }
      if (!isExcludedInPublic) scannedCount += 1;
      hits.push(
        ...scanBuffer(buf, rel, {
          checkLicense,
          onlyCredentialTokens: isExcludedInPublic,
        }),
      );
    }
    return {
      ok: hits.length === 0,
      mode: "staged",
      scannedFiles: scannedCount,
      hitCount: hits.length,
      hits,
    };
  }

  let candidateRelPaths;
  let usedFilesystemFallback = false;
  if (Array.isArray(paths)) {
    candidateRelPaths = paths
      .map((p) => {
        const abs = resolve(repoRoot, p);
        return toPosix(relative(repoRoot, abs));
      })
      .filter((rel) => rel && !rel.startsWith("..") && existsSync(join(repoRoot, ...rel.split("/"))));
  } else if (existsSync(join(repoRoot, ".git"))) {
    candidateRelPaths = gitTrackedFiles(repoRoot).map(toPosix);
  } else {
    usedFilesystemFallback = true;
    candidateRelPaths = walkDirectoryFiles(repoRoot, {
      skipRelPrefixes: ["apps/skill-manager/dist", "artifacts", ".parking-agents", ".upstream-sync"],
    });
  }

  const hits = [];
  let scannedCount = 0;
  for (const rel of candidateRelPaths) {
    const isExcludedInPublic = scope === "public" && matchesExcludedPath(rel, excludedPrefixes);
    const abs = join(repoRoot, ...rel.split("/"));
    const lst = lstatSync(abs, { throwIfNoEntry: false });
    if (!lst || !lst.isFile()) continue;
    if (!isExcludedInPublic) scannedCount += 1;
    hits.push(
      ...scanSingleFile(abs, rel, {
        checkLicense,
        onlyCredentialTokens: isExcludedInPublic,
      }),
    );
  }

  return {
    ok: hits.length === 0,
    mode: Array.isArray(paths)
      ? "paths"
      : usedFilesystemFallback
        ? `fs-${scope}`
        : `repo-${scope}`,
    scannedFiles: scannedCount,
    hitCount: hits.length,
    hits,
  };
}

function parseCli(argv) {
  const opts = {
    repoRoot: null,
    scope: "public",
    dir: null,
    paths: null,
    staged: false,
    checkLicense: false,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--help" || a === "-h") {
      opts.help = true;
    } else if (a === "--json") {
      opts.json = true;
    } else if (a === "--staged") {
      opts.staged = true;
    } else if (a === "--check-license") {
      opts.checkLicense = true;
    } else if (a === "--repo-root") {
      const val = argv[++i];
      if (!val) throw new Error("--repo-root requires a directory path");
      opts.repoRoot = val;
    } else if (a === "--scope") {
      const val = argv[++i];
      if (val !== "public" && val !== "all") {
        throw new Error(`Invalid --scope '${val}' (expected 'public' or 'all')`);
      }
      opts.scope = val;
    } else if (a === "--dir") {
      const val = argv[++i];
      if (!val) throw new Error("--dir requires a directory path");
      opts.dir = val;
    } else if (a === "--paths") {
      opts.paths = [];
      while (i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
        opts.paths.push(argv[++i]);
      }
    } else {
      throw new Error(`Unknown flag: ${a}`);
    }
  }
  return opts;
}

export function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseCli(argv);
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    return 2;
  }
  if (opts.help) {
    console.log(
      "Usage: node scripts/check-public-sanitization.mjs [--scope public|all] [--staged] [--repo-root <dir>] [--paths <f1> <f2> ...] [--dir <bundleDir> [--check-license]] [--json]",
    );
    return 0;
  }

  const effectiveRoot = opts.repoRoot
    ? resolve(opts.repoRoot)
    : opts.staged || existsSync(join(process.cwd(), "config", "public-release.json"))
      ? resolve(process.cwd())
      : defaultRepoRoot;

  const report = runSanitizationCheck({
    repoRoot: effectiveRoot,
    dir: opts.dir,
    paths: opts.paths,
    staged: opts.staged,
    scope: opts.scope,
    checkLicense: opts.checkLicense,
  });

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else if (report.ok) {
    console.log(`Sanitization check OK (${report.mode}): ${report.scannedFiles} files scanned, 0 hits.`);
  } else {
    console.error(`Sanitization check FAILED (${report.mode}): ${report.hitCount} hit(s) across ${report.scannedFiles} files:`);
    for (const h of report.hits) {
      console.error(`  ${h.file}:${h.line} [${h.rule}] ${h.snippet}`);
    }
  }
  return report.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exit(main(process.argv.slice(2)));
}
