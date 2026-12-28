#!/usr/bin/env node
/**
 * 只读门禁：检查技能 catalog 归属与 config/skill-manifest.json 是否一致。
 *
 * 用法:
 *   node scripts/check-skill-registration.mjs [--staged] [--root <目录>]
 */

import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkSkillManifest } from "./build-skill-manifest.mjs";
import {
  discoverDiskSkills,
  discoverStagedSkills,
  findDanglingClaudeStubs,
  loadCatalog,
  repoRoot,
  validateCatalogAssignments,
} from "./skill-registration.mjs";

function usage() {
  return [
    "用法: node scripts/check-skill-registration.mjs [--staged] [--root <目录>]",
    "",
    "只读检查 config/catalog.json 技能归属、config/skill-manifest.json 一致性与 .claude/skills 悬空存根。",
    "  --staged      从 Git 暂存区读取 catalog、技能、manifest 与 .claude/skills",
    "  --root <目录> 仓库根目录（默认脚本所在仓库）",
    "  --help, -h    显示本帮助",
  ].join("\n");
}

function parseArgs(argv) {
  let staged = false;
  let root = repoRoot;
  let help = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
      continue;
    }
    if (arg === "--staged") {
      staged = true;
      continue;
    }
    if (arg === "--root") {
      const value = argv[i + 1];
      if (value === undefined || value === "" || value.startsWith("--")) {
        return { error: "--root 缺少参数值" };
      }
      i++;
      root = value;
      continue;
    }
    if (arg.startsWith("-")) return { error: `未知参数: ${arg}` };
    return { error: `多余的参数: ${arg}` };
  }
  return { staged, root, help };
}

function findUnassignedFormalSkills(catalog, skills) {
  const assigned = new Set();
  const groups = [
    ...(Array.isArray(catalog?.suites) ? catalog.suites : []),
    ...(Array.isArray(catalog?.categories) ? catalog.categories : []),
  ];
  for (const group of groups) {
    if (group && Array.isArray(group.skills)) {
      for (const name of group.skills) assigned.add(name);
    }
  }
  const result = [];
  const seen = new Set();
  for (const skill of skills) {
    if (skill.category === "deprecated" || skill.category === "in-progress") continue;
    if (assigned.has(skill.name) || seen.has(skill.name)) continue;
    seen.add(skill.name);
    result.push(skill.name);
  }
  return result.sort();
}

function main(argv) {
  const parsed = parseArgs(argv);
  if (parsed.error) {
    console.error(`ERROR: ${parsed.error}`);
    console.error(usage());
    return 2;
  }
  if (parsed.help) {
    console.log(usage());
    return 0;
  }
  const root = resolve(parsed.root);
  const staged = parsed.staged;

  let catalog = null;
  let catalogLoaded = false;
  let skills = [];
  let catalogProblems = [];
  try {
    catalog = loadCatalog(root, { staged });
    catalogLoaded = true;
  } catch (err) {
    catalogProblems = [err.message];
  }
  if (catalogLoaded) {
    try {
      skills = staged ? discoverStagedSkills(root) : discoverDiskSkills(root);
      catalogProblems = validateCatalogAssignments(catalog, skills);
    } catch (err) {
      catalogProblems = [err.message];
    }
  }

  let manifestRes;
  try {
    manifestRes = checkSkillManifest(root, { staged });
  } catch (err) {
    manifestRes = { ok: false, reason: err.message };
  }

  let stubProblems = [];
  try {
    stubProblems = findDanglingClaudeStubs(root, { staged });
  } catch (err) {
    stubProblems = [err.message];
  }

  if (catalogProblems.length === 0 && manifestRes.ok && stubProblems.length === 0) {
    const scope = staged ? "暂存区" : "工作区";
    console.log(
      `技能登记检查通过（${scope}）：catalog 归属完整，manifest 一致（${manifestRes.skillCount} skills, ${manifestRes.fileCount} files），无悬空 .claude 存根。`,
    );
    return 0;
  }

  if (catalogProblems.length > 0) {
    console.error(`ERROR: 技能归属与 catalog 校验失败（${catalogProblems.length} 项）：`);
    for (const problem of catalogProblems) console.error(`  - ${problem}`);
    if (catalogLoaded && catalog && typeof catalog === "object") {
      const categoryIds =
        (Array.isArray(catalog.categories) ? catalog.categories : [])
          .map((entry) => entry && entry.id)
          .filter(Boolean)
          .join(", ") || "无";
      const suiteIds =
        (Array.isArray(catalog.suites) ? catalog.suites : [])
          .map((entry) => entry && entry.id)
          .filter(Boolean)
          .join(", ") || "无";
      console.error(`  实际 category ids: ${categoryIds}`);
      console.error(`  实际 suite ids: ${suiteIds}`);
      const unassigned = findUnassignedFormalSkills(catalog, skills);
      if (unassigned.length > 0) {
        console.error("  修复: 为未归属的正式技能选择分类并登记（脚本不自动猜测分类，也不执行 git add）：");
        for (const skillName of unassigned) {
          console.error(`    node scripts/register-skill.mjs ${skillName} --category <分类id>`);
        }
        console.error("  也可用 --suite <套装id> 归入套装。");
      } else {
        console.error("  修复: 调整 config/catalog.json 中的重复归属或悬空引用后重新暂存。");
      }
    }
  }

  if (!manifestRes.ok) {
    const scope = staged ? "暂存区" : "跟踪";
    console.error(`ERROR: config/skill-manifest.json 与 Git ${scope}清单不一致：${manifestRes.reason}`);
    console.error(
      "修复: 先 git add 技能目录与 config/catalog.json 所需改动，再运行 node scripts/build-skill-manifest.mjs --write，然后 git add config/skill-manifest.json（或运行 node scripts/register-skill.mjs <技能名> --category <分类id> 后暂存）。",
    );
  }

  if (stubProblems.length > 0) {
    console.error(`ERROR: 发现悬空 .claude 引导存根（${stubProblems.length} 项）：`);
    for (const problem of stubProblems) console.error(`  - ${problem}`);
  }
  return 1;
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  process.exit(main(process.argv.slice(2)));
}
