#!/usr/bin/env node
/**
 * 把 skills/ 下的新技能登记到 config/catalog.json 与 config/skill-manifest.json。
 *
 * 用法:
 *   node scripts/register-skill.mjs <技能名> --category <分类id> | --suite <套装id> [--root <目录>]
 */

import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { findDirtyRegistrationConfigs, registerSkill, repoRoot } from "./skill-registration.mjs";

function usage() {
  return [
    "用法: node scripts/register-skill.mjs <技能名> --category <分类id> | --suite <套装id> [--root <目录>]",
    "",
    "把 skills/ 下的新技能登记到 config/catalog.json 并补充 config/skill-manifest.json。",
    "",
    "参数:",
    "  --category <分类id>  归入 catalog 的某个业务分类（categories）",
    "  --suite <套装id>     归入 catalog 的某个套装（suites）",
    "  --root <目录>        仓库根目录（默认脚本所在仓库）",
    "  --help, -h           显示本帮助",
    "",
    "说明:",
    "  --category 与 --suite 必须且只能指定一个；脚本不会自动猜测分类。",
    "  脚本只写 config/catalog.json 与 config/skill-manifest.json，不执行 git add。",
  ].join("\n");
}

function parseArgs(argv) {
  let name = null;
  let category;
  let suite;
  let root = repoRoot;
  let help = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
      continue;
    }
    if (arg === "--category" || arg === "--suite" || arg === "--root") {
      const value = argv[i + 1];
      if (value === undefined || value === "" || value.startsWith("--")) {
        return { error: `${arg} 缺少参数值` };
      }
      i++;
      if (arg === "--category") category = value;
      else if (arg === "--suite") suite = value;
      else root = value;
      continue;
    }
    if (arg.startsWith("-")) return { error: `未知参数: ${arg}` };
    if (name !== null) return { error: `多余的参数: ${arg}` };
    name = arg;
  }
  return { name, category, suite, root, help };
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
  if (parsed.name === null || parsed.name.trim() === "") {
    console.error("ERROR: 缺少技能名");
    console.error(usage());
    return 2;
  }
  const hasCategory = parsed.category !== undefined;
  const hasSuite = parsed.suite !== undefined;
  if (hasCategory && hasSuite) {
    console.error("ERROR: --category 与 --suite 只能指定一个");
    console.error(usage());
    return 2;
  }
  if (!hasCategory && !hasSuite) {
    console.error("ERROR: 必须指定 --category 或 --suite");
    console.error(usage());
    return 2;
  }
  try {
    const rootAbs = resolve(parsed.root);
    const dirtyConfigs = findDirtyRegistrationConfigs(rootAbs);
    if (dirtyConfigs.length > 0) {
      console.error(
        `WARN: 登记前检测到未提交的配置改动: ${dirtyConfigs.join(", ")}。请核对 git status，避免将无关改动混入本次提交。`,
      );
    }
    const result = registerSkill({
      root: rootAbs,
      name: parsed.name,
      category: parsed.category,
      suite: parsed.suite,
    });
    const label = result.assignment.type === "category" ? "分类" : "套装";
    const idempotentNote = result.added ? "" : "，已归属同一目标，幂等无变更";
    console.log(
      `已归属到${label}: ${result.assignment.id}（技能 ${result.skill.name} → ${result.skill.dir}${idempotentNote}）`,
    );
    console.log(`manifest 条目文件数: ${result.fileCount}`);
    console.log(`下一步: git add ${result.skill.dir} config/catalog.json config/skill-manifest.json`);
    return 0;
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    return 1;
  }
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
