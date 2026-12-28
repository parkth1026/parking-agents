#!/usr/bin/env node
/**
 * Builds or verifies config/skill-manifest.json for non-Git distributions
 * (GitHub Release ZIP / tarballs / machines without git on PATH).
 *
 * Maps each tracked non-third-party skill directory ("skills/<cat>/<name>")
 * to its UTF-8-sorted array of publishable relative file paths. Third-party
 * skills are governed separately by config/upstream-skills.lock.json.
 *
 * Usage:
 *   node scripts/build-skill-manifest.mjs [--write]
 *   node scripts/build-skill-manifest.mjs --check [--staged]
 */

import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { regular, safePath } from "./skill-install-publication.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const byUtf8 = (a, b) => Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));

function buildGitEnv({ staged = false, env: baseEnv = process.env } = {}) {
  const env = { ...baseEnv };
  delete env.GIT_PREFIX;
  if (!staged) {
    for (const key of ["GIT_DIR", "GIT_COMMON_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) {
      delete env[key];
    }
  }
  return env;
}

function runGit(root, args, opts = {}) {
  return execFileSync("git", ["--no-optional-locks", "--literal-pathspecs", ...args], {
    cwd: root,
    env: buildGitEnv(opts),
    encoding: "utf8",
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 32 * 1024 * 1024,
  });
}

function gitIndexedSkillEntries(root, opts = {}) {
  const out = runGit(root, ["ls-files", "-s", "-z", "--cached", "--", "skills"], opts);
  const rows = [];
  for (const rec of out.split("\0")) {
    if (!rec) continue;
    const tab = rec.indexOf("\t");
    if (tab === -1) throw new Error(`malformed git ls-files record: ${rec}`);
    const meta = rec.slice(0, tab).trim().split(/\s+/);
    const mode = meta[0];
    const stage = meta[2];
    const path = rec.slice(tab + 1);
    if (stage !== "0") {
      throw new Error(`unmerged Git index entry in skills: ${path}`);
    }
    rows.push({ mode, path });
  }
  return rows;
}

export function computeSkillManifest(root = repoRoot, { staged = false, env } = {}) {
  const entries = gitIndexedSkillEntries(root, { staged, env }).filter(
    (e) => !e.path.startsWith("skills/third-party/"),
  );
  for (const e of entries) {
    if (e.mode === "120000") {
      throw new Error(`tracked symlink not allowed in skill publication: ${e.path}`);
    }
    if (e.mode === "160000") {
      throw new Error(`submodule gitlink not allowed in skill publication: ${e.path}`);
    }
  }
  const tracked = entries.map((e) => e.path);
  const candidateRoots = tracked
    .filter((p) => p.endsWith("/SKILL.md"))
    .map((p) => p.slice(0, -"/SKILL.md".length))
    .filter((dir) => dir.split("/").every((seg) => seg && !seg.startsWith(".")))
    .sort(byUtf8);

  const skillRoots = [];
  for (const dir of candidateRoots) {
    if (skillRoots.some((parent) => dir.startsWith(parent + "/"))) continue;
    skillRoots.push(dir);
  }

  const manifest = {};
  for (const relDir of skillRoots) {
    if (!safePath(relDir)) throw new Error(`unsafe skill directory path: ${relDir}`);
    const prefix = relDir + "/";
    const files = tracked
      .filter((p) => p.startsWith(prefix))
      .map((p) => p.slice(prefix.length))
      .sort(byUtf8);
    for (const relFile of files) {
      if (!safePath(relFile)) {
        throw new Error(`unsafe tracked file in ${relDir}: ${relFile}`);
      }
      if (!staged) {
        const diskPath = join(root, ...relDir.split("/"), ...relFile.split("/"));
        const st = lstatSync(diskPath, { throwIfNoEntry: false });
        if (st && st.isSymbolicLink()) {
          throw new Error(`tracked symlink not allowed in skill publication: ${relDir}/${relFile}`);
        }
      }
    }
    if (!files.includes("SKILL.md")) {
      throw new Error(`skill manifest entry missing SKILL.md: ${relDir}`);
    }
    manifest[relDir] = files;
  }
  return manifest;
}

/**
 * 扫描工作区 skills/ 下未跟踪且不在 manifest 中的技能目录。
 * 排除 skills/third-party/ 与隐藏目录，遇到 SKILL.md 停止向下递归。
 */
export function findUntrackedSkillDirs(root = repoRoot, manifest = {}) {
  const skillsRoot = join(root, "skills");
  if (!existsSync(skillsRoot)) return [];
  const untracked = new Set(
    runGit(root, ["ls-files", "--others", "--exclude-standard", "-z", "--", "skills"])
      .split("\0")
      .filter(Boolean)
      .map((p) => p.replace(/\\/g, "/")),
  );
  const manifestKeys = manifest && typeof manifest === "object" ? manifest : {};
  const found = [];
  const walk = (absDir, relSegments) => {
    const entries = readdirSync(absDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      if (relSegments.length === 0 && entry.name === "third-party") continue;
      const nextSegments = [...relSegments, entry.name];
      const repoRel = ["skills", ...nextSegments].join("/");
      const abs = join(absDir, entry.name);
      if (existsSync(join(abs, "SKILL.md"))) {
        if (untracked.has(`${repoRel}/SKILL.md`) && !Object.hasOwn(manifestKeys, repoRel)) {
          found.push(repoRel);
        }
      } else {
        walk(abs, nextSegments);
      }
    }
  };
  walk(skillsRoot, []);
  return found.sort(byUtf8);
}

export function writeSkillManifest(root = repoRoot) {
  if (!existsSync(join(root, ".git"))) {
    throw new Error("当前目录不含 .git，无法从 Git 索引重建 config/skill-manifest.json");
  }
  const manifest = computeSkillManifest(root);
  const dest = join(root, "config", "skill-manifest.json");
  mkdirSync(dirname(dest), { recursive: true });
  const tmp = `${dest}.${process.pid}-${randomBytes(4).toString("hex")}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    renameSync(tmp, dest);
  } finally {
    rmSync(tmp, { force: true });
  }
  const untrackedDirs = findUntrackedSkillDirs(root, manifest);
  if (untrackedDirs.length > 0) {
    console.error("WARN: 发现未跟踪且未写入 config/skill-manifest.json 的技能目录（manifest 从 Git 索引派生，未跟踪文件会被漏掉）：");
    console.error("WARN: 先 git add 技能目录，或运行 node scripts/register-skill.mjs <技能名> --category <分类id> 登记后再重建 manifest。");
    for (const dir of untrackedDirs) console.error(`WARN:   ${dir}`);
  }
  return manifest;
}

function checkDistributionManifestOnDisk(root, actual) {
  if (!actual || typeof actual !== "object" || Array.isArray(actual)) {
    return { ok: false, reason: "config/skill-manifest.json 顶层必须是对象" };
  }
  const keys = Object.keys(actual);
  let prevKey = "";
  let fileCount = 0;
  for (const relDir of keys) {
    if (!relDir.startsWith("skills/") || relDir.startsWith("skills/third-party/") || !safePath(relDir)) {
      return { ok: false, reason: `非法技能目录键: ${relDir}` };
    }
    if (prevKey && byUtf8(relDir, prevKey) <= 0) {
      return { ok: false, reason: `技能目录键未按 UTF-8 排序: ${relDir}` };
    }
    prevKey = relDir;
    const files = actual[relDir];
    if (!Array.isArray(files) || !files.includes("SKILL.md")) {
      return { ok: false, reason: `${relDir} 文件清单无效或缺少 SKILL.md` };
    }
    let prevFile = "";
    const absSkillDir = join(root, ...relDir.split("/"));
    for (const relFile of files) {
      if (!safePath(relFile) || (prevFile && byUtf8(relFile, prevFile) <= 0)) {
        return { ok: false, reason: `${relDir} 包含非法或未排序路径: ${relFile}` };
      }
      prevFile = relFile;
      try {
        regular(absSkillDir, relFile, false);
      } catch (err) {
        return { ok: false, reason: `${relDir}/${relFile}: ${err.message}` };
      }
      fileCount += 1;
    }
  }
  return { ok: true, skillCount: keys.length, fileCount, mode: "distribution" };
}

export function checkSkillManifest(root = repoRoot, { staged = false, env } = {}) {
  let actualRaw;
  if (staged) {
    try {
      actualRaw = runGit(root, ["show", ":config/skill-manifest.json"], { staged: true, env }).replace(/\r\n/g, "\n");
    } catch {
      return {
        ok: false,
        reason: "暂存区缺少 config/skill-manifest.json（请运行 node scripts/build-skill-manifest.mjs --write 并 git add config/skill-manifest.json）",
      };
    }
  } else {
    const dest = join(root, "config", "skill-manifest.json");
    if (!existsSync(dest)) {
      return { ok: false, reason: "缺少 config/skill-manifest.json" };
    }
    actualRaw = readFileSync(dest, "utf8").replace(/\r\n/g, "\n");
  }

  let actual;
  try {
    actual = JSON.parse(actualRaw);
  } catch (err) {
    return { ok: false, reason: `config/skill-manifest.json JSON 解析失败: ${err.message}` };
  }

  if (!staged && !existsSync(join(root, ".git"))) {
    return checkDistributionManifestOnDisk(root, actual);
  }

  let expected;
  try {
    expected = computeSkillManifest(root, { staged, env });
  } catch (err) {
    return { ok: false, reason: err.message };
  }
  const expectedJson = `${JSON.stringify(expected, null, 2)}\n`;
  if (actualRaw === expectedJson) {
    const skillCount = Object.keys(expected).length;
    const fileCount = Object.values(expected).reduce((acc, list) => acc + list.length, 0);
    return { ok: true, skillCount, fileCount, mode: staged ? "staged" : "git" };
  }

  const expKeys = new Set(Object.keys(expected));
  const actKeys = new Set(Object.keys(actual ?? {}));
  const missing = [...expKeys].filter((k) => !actKeys.has(k));
  const extra = [...actKeys].filter((k) => !expKeys.has(k));
  const changed = [...expKeys].filter(
    (k) => actKeys.has(k) && JSON.stringify(expected[k]) !== JSON.stringify(actual[k]),
  );
  const parts = [];
  if (missing.length) parts.push(`缺少技能 (${missing.length}): ${missing.join(", ")}`);
  if (extra.length) parts.push(`多余技能 (${extra.length}): ${extra.join(", ")}`);
  if (changed.length) parts.push(`文件列表变化 (${changed.length}): ${changed.join(", ")}`);
  if (parts.length === 0) parts.push("键顺序或格式未规范化");
  return { ok: false, reason: parts.join("；") };
}

function main(argv) {
  const checkOnly = argv.includes("--check");
  const staged = argv.includes("--staged");
  const help = argv.includes("--help") || argv.includes("-h");
  const unknown = argv.filter((a) => !["--check", "--staged", "--write", "--help", "-h"].includes(a));
  if (unknown.length > 0) {
    console.error(`ERROR: 未知参数 ${unknown.join(" ")}（可用: --write | --check [--staged]）`);
    return 2;
  }
  if (staged && !checkOnly) {
    console.error("ERROR: --staged 仅可与 --check 搭配使用");
    return 2;
  }
  if (help) {
    console.log("用法: node scripts/build-skill-manifest.mjs [--write | --check [--staged]]");
    return 0;
  }
  if (checkOnly) {
    const res = checkSkillManifest(repoRoot, { staged });
    if (!res.ok) {
      console.error(`ERROR: config/skill-manifest.json 与 Git ${staged ? "暂存区" : "跟踪"}清单不一致：${res.reason}`);
      console.error("请运行: node scripts/build-skill-manifest.mjs --write && git add config/skill-manifest.json");
      return 1;
    }
    console.log(`Skill manifest OK (${res.mode}): ${res.skillCount} skills, ${res.fileCount} files.`);
    return 0;
  }
  const manifest = writeSkillManifest();
  const skillCount = Object.keys(manifest).length;
  const fileCount = Object.values(manifest).reduce((acc, list) => acc + list.length, 0);
  console.log(`Skill manifest written: ${skillCount} skills, ${fileCount} files.`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exit(main(process.argv.slice(2)));
}
