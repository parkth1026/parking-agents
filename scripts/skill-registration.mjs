/**
 * 技能登记共享库（零外部依赖）。
 *
 * 技能身份由 { name, dir, category } 描述：dir 是相对仓库根的 POSIX 路径，
 * category 是 skills/ 下的顶层目录。catalog 是人工策展配置，manifest 是
 * Git 索引派生的发布清单；本库只做校验与登记，不执行 git add。
 */

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { safePath } from "./skill-install-publication.mjs";
import { declaredName, discoverSkills } from "./skill-links.mjs";

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const byUtf8 = (a, b) => Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
const CLAUDE_STUB_AGENTS_REF_RE = /\.agents\/skills\/([a-z0-9-]+)(?=\/|[\s`"')\]]|$)/g;
const REGISTRATION_CONFIG_PATHS = ["config/catalog.json", "config/skill-manifest.json"];

function runGit(root, args) {
  const env = { ...process.env };
  delete env.GIT_PREFIX;
  return execFileSync("git", ["--no-optional-locks", "--literal-pathspecs", ...args], {
    cwd: root,
    env,
    encoding: "utf8",
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 32 * 1024 * 1024,
  });
}

export function loadCatalog(root = repoRoot, { staged = false } = {}) {
  const rootAbs = resolve(root);
  let raw;
  if (staged) {
    try {
      raw = runGit(rootAbs, ["show", ":config/catalog.json"]);
    } catch {
      throw new Error("暂存区缺少 config/catalog.json");
    }
  } else {
    const file = join(rootAbs, "config", "catalog.json");
    if (!existsSync(file)) throw new Error("缺少 config/catalog.json");
    raw = readFileSync(file, "utf8");
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new Error(`config/catalog.json JSON 解析失败: ${err.message}`);
  }
}

function stagedSkillPaths(root) {
  const out = runGit(root, ["ls-files", "-s", "-z", "--cached", "--", "skills"]);
  const paths = [];
  for (const rec of out.split("\0")) {
    if (!rec) continue;
    const tab = rec.indexOf("\t");
    if (tab === -1) throw new Error(`malformed git ls-files record: ${rec}`);
    const meta = rec.slice(0, tab).trim().split(/\s+/);
    const stage = meta[2];
    const path = rec.slice(tab + 1).replace(/\\/g, "/");
    if (stage !== "0") throw new Error(`unmerged Git index entry in skills: ${path}`);
    paths.push(path);
  }
  return paths;
}

function buildStagedTree(paths) {
  const root = { dirs: new Map(), files: new Set() };
  for (const path of paths) {
    const segments = path.split("/");
    if (segments[0] !== "skills" || segments.length < 2) continue;
    let node = root;
    for (let i = 1; i < segments.length - 1; i++) {
      const segment = segments[i];
      let child = node.dirs.get(segment);
      if (!child) {
        child = { dirs: new Map(), files: new Set() };
        node.dirs.set(segment, child);
      }
      node = child;
    }
    node.files.add(segments[segments.length - 1]);
  }
  return root;
}

/**
 * 从暂存区 Git index 发现技能，语义对齐 skill-links.mjs 的 discoverSkills：
 * 遇到 SKILL.md 停止向下递归、跳过隐藏目录、支持 .install-name 别名，
 * 内容通过 git show :<path> 读取并保留 GIT_INDEX_FILE 等本地 git 环境变量。
 */
export function discoverStagedSkills(root = repoRoot) {
  const rootAbs = resolve(root);
  const tree = buildStagedTree(stagedSkillPaths(rootAbs));
  const cache = new Map();
  const readStaged = (repoRel) => {
    if (!cache.has(repoRel)) {
      let content;
      try {
        content = runGit(rootAbs, ["show", `:${repoRel}`]);
      } catch (err) {
        throw new Error(`无法读取暂存区文件 ${repoRel}: ${err.message}`);
      }
      cache.set(repoRel, content);
    }
    return cache.get(repoRel);
  };
  const skills = [];
  const walk = (node, segments) => {
    const names = [...node.dirs.keys()].sort(byUtf8);
    for (const entryName of names) {
      if (entryName.startsWith(".")) continue;
      const child = node.dirs.get(entryName);
      const nextSegments = [...segments, entryName];
      const dirRepo = ["skills", ...nextSegments].join("/");
      if (child.files.has("SKILL.md")) {
        const aliasPath = `${dirRepo}/.install-name`;
        const skillPath = `${dirRepo}/SKILL.md`;
        let installName = entryName;
        if (child.files.has(".install-name")) {
          installName = readStaged(aliasPath).trim();
          if (!/^[a-z0-9][a-z0-9-]*$/.test(installName)) {
            throw new Error(`Invalid installation identity: ${aliasPath}`);
          }
          if (installName !== entryName) {
            const declared = declaredName(readStaged(skillPath));
            if (declared !== installName) {
              throw new Error(`Installation alias does not match SKILL.md: ${dirRepo}`);
            }
          }
        }
        skills.push({
          name: installName,
          dir: dirRepo,
          category: nextSegments.length > 1 ? nextSegments[0] : null,
        });
      } else {
        walk(child, nextSegments);
      }
    }
  };
  walk(tree, []);
  return skills;
}

/** 从工作区 skills/ 发现技能身份；dir 为相对仓库根的 POSIX 路径。 */
export function discoverDiskSkills(root = repoRoot) {
  const rootAbs = resolve(root);
  const skillsRoot = join(rootAbs, "skills");
  return discoverSkills(skillsRoot).map((skill) => ({
    name: skill.name,
    dir: relative(rootAbs, skill.dir).split(sep).join("/"),
    category: skill.category,
  }));
}

/**
 * 纯函数：校验 catalog 的套装与分类技能引用。返回中文可读问题数组。
 * 数量断言（5 套装 / 6 分类）留在调用方测试，不写死在这里。
 */
export function validateCatalogAssignments(catalog, skills) {
  const problems = [];
  if (!catalog || typeof catalog !== "object" || Array.isArray(catalog)) {
    return ["config/catalog.json 顶层必须是对象"];
  }
  const suites = Array.isArray(catalog.suites) ? catalog.suites : null;
  const categories = Array.isArray(catalog.categories) ? catalog.categories : null;
  if (!suites) problems.push("config/catalog.json 的 suites 必须是数组");
  if (!categories) problems.push("config/catalog.json 的 categories 必须是数组");

  const list = Array.isArray(skills) ? skills : [];
  const allNames = new Set(list.map((s) => s.name));
  const formalNames = new Set(
    list
      .filter((s) => s.category !== "deprecated" && s.category !== "in-progress")
      .map((s) => s.name),
  );
  const assigned = new Map();

  for (const suite of suites ?? []) {
    if (!suite || typeof suite !== "object") {
      problems.push("config/catalog.json 的 suites 包含非法条目");
      continue;
    }
    if (!Array.isArray(suite.skills)) {
      problems.push(`套装 ${suite.id} 的 skills 必须是数组`);
      continue;
    }
    for (const name of suite.skills) {
      if (!allNames.has(name)) {
        problems.push(`套装 ${suite.id} 引用了不存在的技能: ${name}`);
        continue;
      }
      if (assigned.has(name)) {
        problems.push(`技能 ${name} 重复归属: ${assigned.get(name)} vs suite:${suite.id}`);
        continue;
      }
      assigned.set(name, `suite:${suite.id}`);
    }
  }

  for (const cat of categories ?? []) {
    if (!cat || typeof cat !== "object") {
      problems.push("config/catalog.json 的 categories 包含非法条目");
      continue;
    }
    if (!Array.isArray(cat.skills)) {
      problems.push(`分类 ${cat.id} 的 skills 必须是数组`);
      continue;
    }
    for (const name of cat.skills) {
      if (!allNames.has(name)) {
        problems.push(`分类 ${cat.id} 引用了不存在的技能: ${name}`);
        continue;
      }
      if (assigned.has(name)) {
        problems.push(`技能 ${name} 重复归属: ${assigned.get(name)} vs category:${cat.id}`);
        continue;
      }
      assigned.set(name, `category:${cat.id}`);
    }
  }

  for (const name of formalNames) {
    if (!assigned.has(name)) {
      problems.push(`正式技能 ${name} 未归入 config/catalog.json 的任何套装或业务分类`);
    }
  }
  return problems;
}

function tryBuildPromotedSkillMap(rootAbs, staged) {
  const promoted = new Map();
  if (!staged && !existsSync(join(rootAbs, "skills"))) return promoted;
  let list;
  try {
    list = staged ? discoverStagedSkills(rootAbs) : discoverDiskSkills(rootAbs);
  } catch {
    return promoted;
  }
  for (const skill of list) {
    if (!promoted.has(skill.name)) promoted.set(skill.name, skill.dir);
  }
  return promoted;
}

/**
 * 检测悬空的 .claude/skills/<dir>/SKILL.md 引导存根：
 * 当存根引用 .agents/skills/<targetName>/ 但对应 .agents/skills/<targetName>/SKILL.md
 * 不存在（工作区磁盘或 Git 暂存区）时，返回包含修复命令的中文可读问题列表。
 */
export function findDanglingClaudeStubs(root = repoRoot, { staged = false } = {}) {
  const rootAbs = resolve(root);
  const stubs = [];

  if (staged) {
    const out = runGit(rootAbs, ["ls-files", "-z", "--cached", "--", ".claude/skills"]);
    const stubPaths = [];
    for (const raw of out.split("\0")) {
      if (!raw) continue;
      const repoRel = raw.replace(/\\/g, "/");
      const match = /^\.claude\/skills\/([^/]+)\/SKILL\.md$/.exec(repoRel);
      if (!match || match[1].startsWith(".")) continue;
      stubPaths.push(repoRel);
    }
    stubPaths.sort(byUtf8);
    for (const stubPath of stubPaths) {
      const content = runGit(rootAbs, ["show", `:${stubPath}`]);
      stubs.push({ stubPath, content });
    }
  } else {
    const claudeSkillsDir = join(rootAbs, ".claude", "skills");
    if (!existsSync(claudeSkillsDir)) return [];
    const entries = readdirSync(claudeSkillsDir, { withFileTypes: true }).sort((a, b) =>
      byUtf8(a.name, b.name),
    );
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const skillFile = join(claudeSkillsDir, entry.name, "SKILL.md");
      if (!existsSync(skillFile)) continue;
      stubs.push({
        stubPath: `.claude/skills/${entry.name}/SKILL.md`,
        content: readFileSync(skillFile, "utf8"),
      });
    }
  }

  const targetExistsCache = new Map();
  const hasAgentsSkill = (targetName) => {
    if (targetExistsCache.has(targetName)) return targetExistsCache.get(targetName);
    let exists;
    if (staged) {
      const targetRel = `.agents/skills/${targetName}/SKILL.md`;
      const out = runGit(rootAbs, ["ls-files", "-z", "--cached", "--", targetRel]);
      exists = out.split("\0").some(Boolean);
    } else {
      exists = existsSync(join(rootAbs, ".agents", "skills", targetName, "SKILL.md"));
    }
    targetExistsCache.set(targetName, exists);
    return exists;
  };

  let promotedMap = null;
  const findPromotedDir = (targetName) => {
    if (promotedMap === null) {
      promotedMap = tryBuildPromotedSkillMap(rootAbs, staged);
    }
    return promotedMap.get(targetName) ?? null;
  };

  const problems = [];
  for (const { stubPath, content } of stubs) {
    const referencedTargets = new Set();
    for (const match of content.matchAll(CLAUDE_STUB_AGENTS_REF_RE)) {
      referencedTargets.add(match[1]);
    }
    for (const targetName of referencedTargets) {
      if (hasAgentsSkill(targetName)) continue;
      const promotedDir = findPromotedDir(targetName);
      const locationNote = promotedDir
        ? `${targetName} 已迁入 ${promotedDir}`
        : `${targetName} 未在 skills/ 中找到`;
      problems.push(
        `悬空存根 ${stubPath} 引用了不存在的 .agents/skills/${targetName}/（${locationNote}）；请执行: git rm ${stubPath}`,
      );
    }
  }
  return problems;
}

/**
 * 检查登记配置文件（config/catalog.json、config/skill-manifest.json）是否已有未提交改动。
 * 非 Git 仓库或 git 调用失败时返回空数组。
 */
export function findDirtyRegistrationConfigs(root = repoRoot) {
  const rootAbs = resolve(root);
  let out;
  try {
    out = runGit(rootAbs, ["status", "--porcelain", "--", ...REGISTRATION_CONFIG_PATHS]);
  } catch {
    return [];
  }
  const dirty = new Set();
  for (const line of out.split(/\r?\n/)) {
    if (line.length < 4) continue;
    const rawPath = line.slice(3).trim();
    const filePath = (rawPath.includes(" -> ") ? rawPath.split(" -> ").pop() : rawPath).replace(
      /\\/g,
      "/",
    );
    if (filePath) dirty.add(filePath);
  }
  return REGISTRATION_CONFIG_PATHS.filter((p) => dirty.has(p));
}

/**
 * 列出技能目录内 Git 会发布的文件：已跟踪 ∪ 未跟踪且未被忽略。
 * 返回相对技能目录的 POSIX 路径，UTF-8 排序；拒绝符号链接与非法路径。
 * 与 build-skill-manifest.mjs 同源：对技能目录执行 git add 之后，
 * 这里的结果与 Git 索引派生的清单逐项相同；被 .gitignore 忽略的目录（如 node_modules/）不会混入。
 */
function publishableSkillFiles(rootAbs, skillDir) {
  const prefix = `${skillDir}/`;
  const out = runGit(rootAbs, [
    "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", skillDir,
  ]);
  const files = [];
  for (const path of out.split("\0")) {
    if (!path) continue;
    const rel = path.replace(/\\/g, "/").slice(prefix.length);
    if (!safePath(rel)) throw new Error(`技能目录包含非法文件路径: ${rel}`);
    const st = lstatSync(join(rootAbs, ...path.split("/")), { throwIfNoEntry: false });
    if (st?.isSymbolicLink()) throw new Error(`技能目录不允许符号链接: ${rel}`);
    files.push(rel);
  }
  files.sort(byUtf8);
  if (!files.includes("SKILL.md")) {
    throw new Error(`技能目录缺少 SKILL.md: ${skillDir}`);
  }
  return files;
}

function writeJsonFilesAtomically(entries) {
  const temps = [];
  try {
    for (const { file, value } of entries) {
      mkdirSync(dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}-${randomBytes(6).toString("hex")}.tmp`;
      writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
      temps.push({ tmp, file });
    }
    for (const { tmp, file } of temps) renameSync(tmp, file);
  } finally {
    for (const { tmp } of temps) rmSync(tmp, { force: true });
  }
}

/**
 * 把 skills/ 下的新技能登记到 catalog 的 category 或 suite，并把 Git 可发布
 * 文件清单合并进 manifest。不猜测分类，不执行 git add，不修改技能内容。
 */
export function registerSkill({ root = repoRoot, name, category, suite } = {}) {
  const rootAbs = resolve(root);
  if (typeof name !== "string" || name.trim() === "") throw new Error("技能名不能为空");
  const skillName = name.trim();
  const hasCategory = category !== undefined && category !== null && category !== "";
  const hasSuite = suite !== undefined && suite !== null && suite !== "";
  if (hasCategory === hasSuite) throw new Error("必须且只能指定 --category 或 --suite 之一");
  if (hasCategory && typeof category !== "string") throw new Error("category 必须是字符串");
  if (hasSuite && typeof suite !== "string") throw new Error("suite 必须是字符串");

  const catalogPath = join(rootAbs, "config", "catalog.json");
  if (!existsSync(catalogPath)) throw new Error("缺少 config/catalog.json");
  let catalog;
  try {
    catalog = JSON.parse(readFileSync(catalogPath, "utf8"));
  } catch (err) {
    throw new Error(`config/catalog.json JSON 解析失败: ${err.message}`);
  }
  if (!catalog || typeof catalog !== "object" || Array.isArray(catalog)) {
    throw new Error("config/catalog.json 顶层必须是对象");
  }

  const manifestPath = join(rootAbs, "config", "skill-manifest.json");
  if (!existsSync(manifestPath)) {
    throw new Error("缺少 config/skill-manifest.json（请先运行 node scripts/build-skill-manifest.mjs --write）");
  }
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch (err) {
    throw new Error(`config/skill-manifest.json JSON 解析失败: ${err.message}`);
  }
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new Error("config/skill-manifest.json 顶层必须是对象");
  }

  const skills = discoverDiskSkills(rootAbs);
  const matches = skills.filter((s) => s.name === skillName);
  if (matches.length === 0) throw new Error(`未在 skills/ 中发现技能: ${skillName}`);
  if (matches.length > 1) {
    throw new Error(`技能名不唯一: ${skillName}（${matches.map((s) => s.dir).join(", ")}）`);
  }
  const skill = matches[0];
  if (!safePath(skill.dir)) throw new Error(`技能目录路径不安全: ${skill.dir}`);

  const type = hasCategory ? "category" : "suite";
  const id = hasCategory ? category : suite;
  const label = hasCategory ? "分类" : "套装";
  const groups = hasCategory ? catalog.categories : catalog.suites;
  if (!Array.isArray(groups)) {
    throw new Error(`config/catalog.json 的 ${hasCategory ? "categories" : "suites"} 必须是数组`);
  }
  const group = groups.find((entry) => entry && entry.id === id);
  if (!group) {
    const ids = groups.map((entry) => entry && entry.id).filter(Boolean).join(", ") || "无";
    throw new Error(`未知${label}: ${id}（可选: ${ids}）`);
  }
  if (!Array.isArray(group.skills)) throw new Error(`${label} ${id} 的 skills 必须是数组`);

  const targetKey = `${type}:${id}`;
  const owners = [];
  if (Array.isArray(catalog.suites)) {
    for (const entry of catalog.suites) {
      if (entry && Array.isArray(entry.skills) && entry.skills.includes(skillName)) {
        owners.push(`suite:${entry.id}`);
      }
    }
  }
  if (Array.isArray(catalog.categories)) {
    for (const entry of catalog.categories) {
      if (entry && Array.isArray(entry.skills) && entry.skills.includes(skillName)) {
        owners.push(`category:${entry.id}`);
      }
    }
  }
  const otherOwner = owners.find((owner) => owner !== targetKey);
  if (otherOwner) {
    throw new Error(`技能 ${skillName} 已归属 ${otherOwner}，不能重复归属 ${targetKey}`);
  }
  if (owners.filter((owner) => owner === targetKey).length > 1) {
    throw new Error(`技能 ${skillName} 在 ${targetKey} 中已重复归属，请先清理 config/catalog.json`);
  }
  const added = owners.length === 0;
  if (added) group.skills.push(skillName);

  const files = publishableSkillFiles(rootAbs, skill.dir);
  const nextManifest = { ...manifest, [skill.dir]: files };
  const sortedManifest = {};
  for (const key of Object.keys(nextManifest).sort(byUtf8)) {
    sortedManifest[key] = nextManifest[key];
  }

  writeJsonFilesAtomically([
    { file: catalogPath, value: catalog },
    { file: manifestPath, value: sortedManifest },
  ]);

  const problems = validateCatalogAssignments(catalog, skills);
  if (problems.length > 0) {
    throw new Error(`config/catalog.json 归属校验未通过:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  }

  return {
    skill: { name: skill.name, dir: skill.dir, category: skill.category },
    assignment: { type, id },
    added,
    fileCount: files.length,
    files,
  };
}
