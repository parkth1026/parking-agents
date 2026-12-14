#!/usr/bin/env node
/**
 * Public release sanitization & copyleft license gate (#275).
 * Zero external dependencies — pure Node built-in modules.
 *
 * Modes:
 *   node scripts/check-public-sanitization.mjs [--scope public] [--json]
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
];

const COPYLEFT_FILE_RE = /^(?:LICENSE(?:\..+)?|COPYING(?:\..+)?|SKILL\.md|UPSTREAM\.md)$/i;
const COPYLEFT_TEXT_RE = /GNU AFFERO GENERAL PUBLIC LICENSE|\bAGPL(?:-3\.0(?:-only|-or-later)?)?\b/i;

function gitTrackedFiles(root) {
  const env = { ...process.env };
  delete env.GIT_PREFIX;
  const out = execFileSync("git", ["--no-optional-locks", "ls-files", "-z"], {
    cwd: root,
    env,
    encoding: "utf8",
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 32 * 1024 * 1024,
  });
  return out.split("\0").map((s) => s.trim()).filter(Boolean);
}

function walkDirectoryFiles(baseDir) {
  const results = [];
  const skipDirs = new Set([".git", "node_modules"]);
  const walk = (cur) => {
    for (const entry of readdirSync(cur, { withFileTypes: true })) {
      if (skipDirs.has(entry.name)) continue;
      const abs = join(cur, entry.name);
      const lst = lstatSync(abs, { throwIfNoEntry: false });
      if (!lst || lst.isSymbolicLink()) continue;
      if (lst.isDirectory()) {
        walk(abs);
      } else if (lst.isFile()) {
        results.push(toPosix(relative(baseDir, abs)));
      }
    }
  };
  walk(baseDir);
  return results.sort();
}

function scanSingleFile(absPath, relPosix, { isThirdParty = false, checkLicense = false } = {}) {
  let buf;
  try {
    buf = readFileSync(absPath);
  } catch {
    return [];
  }
  if (buf.includes(0)) return [];

  const text = buf.toString("utf8");
  const lines = text.split(/\r?\n/);
  const hits = [];

  if (checkLicense && relPosix.startsWith("skills/")) {
    const baseName = relPosix.split("/").pop() ?? "";
    if (COPYLEFT_FILE_RE.test(baseName)) {
      for (let i = 0; i < lines.length; i += 1) {
        if (COPYLEFT_TEXT_RE.test(lines[i])) {
          hits.push({
            file: relPosix,
            line: i + 1,
            rule: "copyleft-license",
            snippet: lines[i].trim().slice(0, 160),
          });
          break;
        }
      }
    }
  }

  for (let i = 0; i < lines.length; i += 1) {
    const lineText = lines[i];
    if (!lineText) continue;
    const seenSpanOnLine = new Set();
    for (const rule of SANITIZATION_RULES) {
      if (isThirdParty && rule.id === "private-ip") continue;
      const matches = lineText.matchAll(rule.re);
      for (const m of matches) {
        const spanKey = `${rule.id}@${m.index}:${m[0].length}`;
        if (seenSpanOnLine.has(spanKey)) continue;
        seenSpanOnLine.add(spanKey);
        hits.push({
          file: relPosix,
          line: i + 1,
          rule: rule.id,
          match: m[0],
          snippet: lineText.trim().slice(0, 160),
        });
      }
    }
  }

  return hits;
}

export function runSanitizationCheck({
  repoRoot = defaultRepoRoot,
  dir = null,
  paths = null,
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
      const isThirdParty = rel.startsWith("skills/third-party/");
      hits.push(
        ...scanSingleFile(join(absDir, ...rel.split("/")), rel, {
          isThirdParty,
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

  let candidateRelPaths;
  if (Array.isArray(paths)) {
    candidateRelPaths = paths
      .map((p) => {
        const abs = resolve(repoRoot, p);
        return toPosix(relative(repoRoot, abs));
      })
      .filter((rel) => rel && !rel.startsWith("..") && existsSync(join(repoRoot, ...rel.split("/"))));
  } else {
    candidateRelPaths = gitTrackedFiles(repoRoot).map(toPosix);
  }

  const filtered = candidateRelPaths.filter((rel) => {
    if (rel.startsWith("skills/third-party/")) return false;
    if (scope === "public" && matchesExcludedPath(rel, excludedPrefixes)) return false;
    return true;
  });

  const hits = [];
  for (const rel of filtered) {
    const abs = join(repoRoot, ...rel.split("/"));
    const lst = lstatSync(abs, { throwIfNoEntry: false });
    if (!lst || !lst.isFile()) continue;
    hits.push(
      ...scanSingleFile(abs, rel, {
        isThirdParty: false,
        checkLicense,
      }),
    );
  }

  return {
    ok: hits.length === 0,
    mode: Array.isArray(paths) ? "paths" : `repo-${scope}`,
    scannedFiles: filtered.length,
    hitCount: hits.length,
    hits,
  };
}

function parseCli(argv) {
  const opts = {
    scope: "public",
    dir: null,
    paths: null,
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
    } else if (a === "--check-license") {
      opts.checkLicense = true;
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
      "Usage: node scripts/check-public-sanitization.mjs [--scope public] [--paths <f1> <f2> ...] [--dir <bundleDir> [--check-license]] [--json]",
    );
    return 0;
  }

  const report = runSanitizationCheck({
    dir: opts.dir,
    paths: opts.paths,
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
