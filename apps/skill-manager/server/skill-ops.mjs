/**
 * 技能管理器专用的目录扫描与条目移除操作（与 scripts/skill-links.mjs 解耦，
 * 避免改动被 upstream-sync 纳入 converterHash 的核心脚本）。
 */

import {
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
import { dirname, isAbsolute, join, resolve } from "node:path";
import { declaredName, normalizeLinkTarget, repoSources } from "../../../scripts/skill-links.mjs";

const isHostMetadata = (name) => name.startsWith(".") || name.startsWith("_");
const linkTargetAbsolute = (linkPath, current) =>
  isAbsolute(current) ? current : resolve(dirname(linkPath), current);

function timestamp() {
  const t = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "");
  return `${t.slice(0, 8)}-${t.slice(8)}`;
}

/** 读取 SKILL.md frontmatter 中的单行 `description:`。 */
export const declaredDescription = (text) =>
  text.match(/^description:\s*(.+)$/m)?.[1].trim().replace(/^["']|["']$/g, "");

/**
 * 只读扫描单个技能目录并分类所有非宿主簿记条目：
 *   repo-link     链接到本仓 skills/
 *   foreign-link  链接到其他位置的合法技能目录
 *   dead-link     目标不存在的坏链接
 *   bad-link      指向文件或不含 SKILL.md 的目录
 *   skill-dir     含 SKILL.md 的真实目录
 *   no-skill-dir  不含 SKILL.md 的真实目录
 *   loose-file    散落文件
 */
export function scanSkillDir(target, { sources = repoSources } = {}) {
  if (!existsSync(target)) return { exists: false, entries: [] };
  const ownedRoots = sources.map((s) => normalizeLinkTarget(s));
  const readSkillMeta = (dir) => {
    try {
      const text = readFileSync(join(dir, "SKILL.md"), "utf8");
      return { declared: declaredName(text) ?? null, description: declaredDescription(text) ?? null };
    } catch {
      return { declared: null, description: null };
    }
  };
  const entries = [];
  for (const entry of readdirSync(target, { withFileTypes: true })) {
    if (isHostMetadata(entry.name)) continue;
    const entryPath = join(target, entry.name);
    const row = { name: entry.name, path: entryPath, kind: "loose-file", linkTarget: null, declared: null, description: null };
    try {
      const st = lstatSync(entryPath);
      if (st.isSymbolicLink()) {
        row.linkTarget = readlinkSync(entryPath);
        const abs = linkTargetAbsolute(entryPath, row.linkTarget);
        const normalized = normalizeLinkTarget(abs);
        if (!existsSync(abs)) row.kind = "dead-link";
        else if (!statSync(abs).isDirectory() || !existsSync(join(abs, "SKILL.md"))) row.kind = "bad-link";
        else {
          row.kind = ownedRoots.some((r) => normalized.startsWith(r + "\\")) ? "repo-link" : "foreign-link";
          Object.assign(row, readSkillMeta(abs));
        }
      } else if (st.isDirectory()) {
        if (existsSync(join(entryPath, "SKILL.md"))) {
          row.kind = "skill-dir";
          Object.assign(row, readSkillMeta(entryPath));
        } else row.kind = "no-skill-dir";
      }
    } catch (err) {
      row.kind = "bad-link";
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
    if (!name || name !== name.trim() || /[\\/]/.test(name) || name === "." || name === "..") {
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
      if (st.isSymbolicLink()) {
        if (!dryRun) rmSync(entryPath);
        removed.push({ name, action: "unlinked" });
      } else {
        if (!dryRun) {
          backupDir ??= join(dirname(target), `skills-backup-${timestamp()}`);
          mkdirSync(backupDir, { recursive: true });
          let dest = join(backupDir, name);
          for (let i = 2; existsSync(dest); i++) dest = join(backupDir, `${name}-${i}`);
          renameSync(entryPath, dest);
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
