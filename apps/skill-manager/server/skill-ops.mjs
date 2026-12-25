/**
 * 技能管理器专用的目录扫描、跨卷安全移动与条目移除操作（与 scripts/skill-links.mjs 解耦，
 * 避免改动被 upstream-sync 纳入 generatorHash 的核心脚本）。
 */

import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { expectedRepoInstallName, isSafeDirEntryName, normalizePathForCompare, realOrNull, resolveStoredLinkTarget } from "../../../scripts/skill-paths.mjs";
import { declaredName, repoSources } from "../../../scripts/skill-links.mjs";
import {
  isHostMetadata,
  isPathUnderRepoSources,
  parseSkillFrontmatterDescription,
} from "../../../scripts/skill-routing.mjs";

export function timestamp() {
  const t = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "");
  return `${t.slice(0, 8)}-${t.slice(8)}`;
}

export function uniqueBackupPath(dir, baseName) {
  mkdirSync(dir, { recursive: true });
  let dest = join(dir, baseName);
  for (let i = 2; existsSync(dest); i += 1) dest = join(dir, `${baseName}-${i}`);
  return dest;
}

/** 跨盘符（Windows C:/D: EXDEV）安全的目录/文件移动原语。 */
export function movePathSafe(src, dest, { skipMkdir = false, beforeDeleteSource = null } = {}) {
  if (!skipMkdir) mkdirSync(dirname(dest), { recursive: true });
  try {
    renameSync(src, dest);
  } catch (err) {
    if (err.code !== "EXDEV") throw err;
    cpSync(src, dest, { recursive: true, force: false, errorOnExist: true, verbatimSymlinks: true });
    if (typeof beforeDeleteSource === "function") beforeDeleteSource();
    rmSync(src, { recursive: true, force: true });
  }
}

/**
 * 只读扫描单个技能目录并分类所有非宿主簿记条目：
 *   kind（兼容既有测试） / status（V5.2 接口契约）：
 *   repo-link     / repo-link     链接到本仓 skills/
 *   foreign-link  / foreign-link  链接到其他位置的合法技能目录
 *   dead-link     / broken-link   目标不存在的坏链接
 *   bad-link      / broken-link   指向文件或不含 SKILL.md 的目录
 *   skill-dir     / foreign-dir   含 SKILL.md 的真实目录
 *   no-skill-dir  / anomaly       不含 SKILL.md 的真实目录
 *   loose-file    / anomaly       散落文件
 */
export function scanSkillDir(target, { sources = repoSources, metaCache = null } = {}) {
  if (!existsSync(target)) return { exists: false, entries: [] };

  const inspectSkillDir = (dir) => {
    const key = metaCache ? normalizePathForCompare(dir) : null;
    if (key && metaCache.has(key)) return metaCache.get(key);
    try {
      const text = readFileSync(join(dir, "SKILL.md"), "utf8");
      const meta = {
        hasSkillMd: true,
        declared: declaredName(text) ?? null,
        description: parseSkillFrontmatterDescription(text) ?? null,
      };
      if (key) metaCache.set(key, meta);
      return meta;
    } catch {
      const miss = { hasSkillMd: false, declared: null, description: null };
      if (key) metaCache.set(key, miss);
      return miss;
    }
  };

  let realSources = null;
  const getRealSources = () => (realSources ??= sources.map((s) => realOrNull(s) ?? s));

  const entries = [];
  for (const entry of readdirSync(target, { withFileTypes: true })) {
    if (isHostMetadata(entry.name)) continue;
    const entryPath = join(target, entry.name);
    const row = {
      name: entry.name,
      path: entryPath,
      kind: "loose-file",
      status: "anomaly",
      linkTarget: null,
      target: null,
      declared: null,
      description: null,
    };
    try {
      const st = lstatSync(entryPath);
      if (st.isSymbolicLink()) {
        row.linkTarget = readlinkSync(entryPath);
        const abs = resolveStoredLinkTarget(entryPath, row.linkTarget);
        row.target = abs;
        // A junction below skills/ may lead out of the repository, so an existing target is judged by its real path.
        const real = realOrNull(abs);
        const isRepo = isPathUnderRepoSources(abs, sources) && (!real || isPathUnderRepoSources(real, getRealSources()));
        row.isRepoTarget = isRepo;
        const targetStat = statSync(abs, { throwIfNoEntry: false });
        if (!targetStat) {
          row.kind = "dead-link";
          row.status = "broken-link";
        } else if (!targetStat.isDirectory()) {
          row.kind = "bad-link";
          row.status = "broken-link";
        } else {
          const meta = inspectSkillDir(abs);
          if (!meta.hasSkillMd) {
            row.kind = "bad-link";
            row.status = "broken-link";
          } else if (isRepo && (meta.expectedName ?? expectedRepoInstallName(abs)) !== entry.name) {
            const expectedName = meta.expectedName ?? expectedRepoInstallName(abs);
            row.kind = "bad-link";
            row.status = "broken-link";
            row.expectedName = expectedName;
            row.declared = meta.declared;
            row.description = meta.description;
            row.error = `链接指向本仓另一技能 ${expectedName}（与当前入口名 ${entry.name} 不一致）`;
          } else {
            row.kind = isRepo ? "repo-link" : "foreign-link";
            row.status = isRepo ? "repo-link" : "foreign-link";
            row.declared = meta.declared;
            row.description = meta.description;
          }
        }
      } else if (st.isDirectory()) {
        const meta = inspectSkillDir(entryPath);
        if (meta.hasSkillMd) {
          row.kind = "skill-dir";
          row.status = "foreign-dir";
          row.declared = meta.declared;
          row.description = meta.description;
        } else {
          row.kind = "no-skill-dir";
          row.status = "anomaly";
        }
      }
    } catch (err) {
      row.kind = "bad-link";
      row.status = "broken-link";
      row.error = err.message;
    }
    entries.push(row);
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  return { exists: true, entries };
}

/**
 * 按名移除指定技能目录里的条目（本仓或外来）：
 *   - 链接只删链接本身，不碰源目录；
 *   - 真实目录/文件不删除，移到同级 skills-backup-<ts>/ 以便恢复；
 *   - 宿主簿记条目（. / _ 开头）与路径穿越一律拒绝。
 */
export function removeSkillEntries({ target, names, dryRun = false }) {
  const removed = [];
  const failures = [];
  let backupDir = null;
  for (const name of names) {
    if (!isSafeDirEntryName(name)) {
      failures.push(`${name}: 非法条目名`);
      continue;
    }
    if (isHostMetadata(name)) {
      failures.push(`${name}: 宿主自身的簿记条目，不允许移除`);
      continue;
    }
    const entryPath = join(target, name);
    try {
      const st = lstatSync(entryPath);
      if (st.isDirectory() && lstatSync(join(entryPath, ".skill-receipt.json"), { throwIfNoEntry: false })) {
        failures.push(`${name} 需要通过受管卸载核对回执`);
        continue;
      }
      if (st.isSymbolicLink()) {
        if (!dryRun) rmSync(entryPath);
        removed.push({ name, action: "unlinked" });
      } else {
        if (!dryRun) {
          backupDir ??= join(dirname(target), `skills-backup-${timestamp()}`);
          const dest = uniqueBackupPath(backupDir, name);
          movePathSafe(entryPath, dest);
          removed.push({ name, action: "backed-up", backup: dest });
        } else {
          removed.push({ name, action: "backed-up", backup: join(dirname(target), "skills-backup-<ts>", name) });
        }
      }
    } catch (err) {
      failures.push(`${name}: ${err.code === "ENOENT" ? "条目不存在" : err.message}`);
    }
  }
  return { removed, failures };
}
