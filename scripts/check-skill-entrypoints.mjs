#!/usr/bin/env node
/**
 * 只读门禁：检查技能脚本的 CLI 入口判断是否存在未用 realpathSync 归一的
 * process.argv[1] / import.meta.url 比较（防止经 symlink/junction 启动时静默空转）。
 * 零外部依赖——仅使用 Node 内置模块。
 *
 * 用法:
 *   node scripts/check-skill-entrypoints.mjs [--root <目录>]
 *   node scripts/check-skill-entrypoints.mjs --dir <技能目录>
 *   node scripts/check-skill-entrypoints.mjs --paths <f1> [f2 ...]
 */

import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_ROOTS = ["skills", ".agents/skills"];
const SCRIPT_EXT_RE = /\.m?js$/i;
const SKIP_DIR_RE = /^(?:fixtures.*|node_modules|dist)$/;
const SKIP_SKILLS_SUBTREE_RE = /^skills\/(?:deprecated|third-party)(?:\/|$)/;

const ARGV1_RE = /process\.argv\[1\]/;
const META_URL_RE = /import\.meta\.url/;
const REALPATH_RE = /realpathSync|realPath\(/;

const toPosix = (p) => p.split(sep).join("/").replace(/\\/g, "/").replace(/^\.\/+/, "");

function hasSkippedSegment(relPosix) {
  const parts = relPosix.split("/");
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (SKIP_DIR_RE.test(parts[i])) return true;
  }
  return false;
}

export function collectSkillScripts(root = repoRoot, { roots = DEFAULT_ROOTS } = {}) {
  const baseRoot = resolve(root);
  const results = [];
  for (const relBase of roots) {
    const cleanBase = toPosix(relBase).replace(/^\/+|\/+$/g, "");
    const absBase = join(baseRoot, ...cleanBase.split("/"));
    if (!existsSync(absBase)) continue;
    const walk = (curAbs, curRel) => {
      for (const entry of readdirSync(curAbs, { withFileTypes: true })) {
        const nextRel = `${curRel}/${entry.name}`;
        const nextAbs = join(curAbs, entry.name);
        if (entry.isDirectory()) {
          if (SKIP_SKILLS_SUBTREE_RE.test(nextRel) || SKIP_DIR_RE.test(entry.name)) continue;
          walk(nextAbs, nextRel);
        } else if (entry.isFile() && SCRIPT_EXT_RE.test(entry.name)) {
          results.push(nextRel);
        }
      }
    };
    walk(absBase, cleanBase);
  }
  return results.sort();
}

function collectDirScripts(dirAbs) {
  const results = [];
  const walk = (curAbs, curRel) => {
    for (const entry of readdirSync(curAbs, { withFileTypes: true })) {
      const nextRel = curRel ? `${curRel}/${entry.name}` : entry.name;
      const nextAbs = join(curAbs, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_DIR_RE.test(entry.name)) continue;
        walk(nextAbs, nextRel);
      } else if (entry.isFile() && SCRIPT_EXT_RE.test(entry.name)) {
        results.push({ abs: nextAbs, display: nextRel });
      }
    }
  };
  walk(dirAbs, "");
  return results.sort((a, b) => (a.display < b.display ? -1 : a.display > b.display ? 1 : 0));
}

function scanScriptFile(absPath, displayPath) {
  let text;
  try {
    text = readFileSync(absPath, "utf8");
  } catch {
    return [];
  }
  const offenders = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (ARGV1_RE.test(line) && META_URL_RE.test(line) && !REALPATH_RE.test(line)) {
      offenders.push({
        file: displayPath,
        line: i + 1,
        text: line.trim(),
      });
    }
  }
  return offenders;
}

function resolveTargets(rootOrPaths, { paths = null, root = repoRoot, dir = null, roots = null } = {}) {
  const effectiveRoot = typeof rootOrPaths === "string" ? resolve(rootOrPaths) : resolve(root);
  const explicitPaths = Array.isArray(rootOrPaths)
    ? rootOrPaths
    : Array.isArray(paths)
      ? paths
      : null;

  if (explicitPaths !== null) {
    const targets = [];
    for (const raw of explicitPaths) {
      const abs = isAbsolute(raw) ? resolve(raw) : resolve(effectiveRoot, raw);
      const st = lstatSync(abs, { throwIfNoEntry: false });
      if (!st || !st.isFile() || !SCRIPT_EXT_RE.test(abs)) continue;
      const rel = toPosix(relative(effectiveRoot, abs));
      const insideRoot = rel && !rel.startsWith("..") && !isAbsolute(rel);
      if (insideRoot) {
        if (SKIP_SKILLS_SUBTREE_RE.test(rel) || hasSkippedSegment(rel)) continue;
        targets.push({ abs, display: rel });
      } else {
        targets.push({ abs, display: toPosix(abs) });
      }
    }
    return { mode: "paths", targets };
  }

  if (dir !== null) {
    const absDir = isAbsolute(dir) ? resolve(dir) : resolve(effectiveRoot, dir);
    const st = lstatSync(absDir, { throwIfNoEntry: false });
    if (!st || !st.isDirectory()) {
      throw new Error(`目录不存在或不是目录: ${absDir}`);
    }
    return { mode: "dir", targets: collectDirScripts(absDir) };
  }

  const relFiles = collectSkillScripts(effectiveRoot, { roots: roots ?? DEFAULT_ROOTS });
  return {
    mode: "repo",
    targets: relFiles.map((rel) => ({ abs: join(effectiveRoot, ...rel.split("/")), display: rel })),
  };
}

export function findEntrypointOffenders(
  rootOrPaths,
  { paths = null, root = repoRoot, dir = null, roots = null } = {},
) {
  const { targets } = resolveTargets(rootOrPaths, { paths, root, dir, roots });
  const offenders = [];
  for (const t of targets) {
    offenders.push(...scanScriptFile(t.abs, t.display));
  }
  return offenders;
}

function usage() {
  return [
    "用法:",
    "  node scripts/check-skill-entrypoints.mjs [--root <目录>]",
    "  node scripts/check-skill-entrypoints.mjs --dir <技能目录>",
    "  node scripts/check-skill-entrypoints.mjs --paths <f1> [f2 ...]",
    "  node scripts/check-skill-entrypoints.mjs --help",
  ].join("\n");
}

function parseCli(argv) {
  const opts = {
    root: null,
    dir: null,
    paths: null,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--help" || a === "-h") {
      opts.help = true;
    } else if (a === "--root") {
      const val = argv[++i];
      if (!val || val.startsWith("--")) throw new Error("--root 缺少目录参数");
      opts.root = val;
    } else if (a === "--dir") {
      const val = argv[++i];
      if (!val || val.startsWith("--")) throw new Error("--dir 缺少目录参数");
      opts.dir = val;
    } else if (a === "--paths") {
      opts.paths = [];
      while (i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
        opts.paths.push(argv[++i]);
      }
      if (opts.paths.length === 0) throw new Error("--paths 至少需要一个文件路径");
    } else if (a.startsWith("-")) {
      throw new Error(`未知参数: ${a}`);
    } else {
      throw new Error(`多余的位置参数: ${a}`);
    }
  }
  if (opts.paths !== null && opts.dir !== null) {
    throw new Error("--paths 与 --dir 不能同时使用");
  }
  return opts;
}

export function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseCli(argv);
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    console.error(usage());
    return 2;
  }
  if (opts.help) {
    console.log(usage());
    return 0;
  }

  const effectiveRoot = opts.root ? resolve(opts.root) : repoRoot;
  const dirArg = opts.dir !== null ? resolve(opts.dir) : null;
  let resolved;
  try {
    resolved = resolveTargets(effectiveRoot, {
      paths: opts.paths,
      root: effectiveRoot,
      dir: dirArg,
    });
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    return 2;
  }

  const offenders = [];
  for (const t of resolved.targets) {
    offenders.push(...scanScriptFile(t.abs, t.display));
  }

  if (offenders.length === 0) {
    console.log(
      `技能脚本入口检查通过（${resolved.mode}）：共扫描 ${resolved.targets.length} 个脚本，0 处违规。`,
    );
    return 0;
  }

  console.error(
    `技能脚本入口检查失败（${resolved.mode}）：发现 ${offenders.length} 处未用 realpathSync 归一的入口比较：`,
  );
  for (const hit of offenders) {
    console.error(`  ${hit.file}:${hit.line}  ${hit.text}`);
  }
  console.error(
    "修复建议：同时使用 process.argv[1] 与 import.meta.url 时，两侧均先经 realpathSync 归一化再比较。",
  );
  return 1;
}

let isMain = false;
if (process.argv[1]) {
  try {
    isMain =
      pathToFileURL(realpathSync(process.argv[1])).href ===
      pathToFileURL(realpathSync(fileURLToPath(import.meta.url))).href;
  } catch {
    isMain = false;
  }
}
if (isMain) {
  process.exit(main(process.argv.slice(2)));
}
