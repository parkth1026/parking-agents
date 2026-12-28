#!/usr/bin/env node
// Inventory optional evidence and run local tests. Promotion also requires a task review.

import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { discoverSkills } from "./skill-links.mjs";

const OPTIONAL_RECORDS = [
  "trigger-evals.json",
  "trigger-benchmark.json",
  "output-evals.json",
  "history.json",
];

/**
 * 手动专用双开关判定（对齐 docs/agents/skill-release.md）：
 * SKILL.md frontmatter `disable-model-invocation: true` 且
 * agents/openai.yaml `allow_implicit_invocation: false`。
 */
function isManualOnlySkill(skillDir) {
  const skillMdPath = join(skillDir, "SKILL.md");
  const yamlPath = join(skillDir, "agents", "openai.yaml");
  if (!existsSync(skillMdPath) || !existsSync(yamlPath)) return false;
  try {
    const skillMd = readFileSync(skillMdPath, "utf8");
    const fm = skillMd.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "";
    const hasFrontSwitch = /^disable-model-invocation:\s*true\s*$/im.test(fm);
    const yaml = readFileSync(yamlPath, "utf8");
    const hasYamlSwitch = /^\s*allow_implicit_invocation:\s*false\s*$/im.test(yaml);
    return hasFrontSwitch && hasYamlSwitch;
  } catch {
    return false;
  }
}

const SCRIPT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  let root = SCRIPT_ROOT;
  // npm 11 treats `npm run evals --list` and `--skill` as config flags instead
  // of script arguments. Honour both exported config values so the Contract's
  // exact commands work across shells; direct `node ...` flags still work.
  let list = process.env.npm_config_list === "true";
  const npmSkillCfg = process.env.npm_config_skill;
  let skillName = npmSkillCfg && npmSkillCfg !== "true" ? npmSkillCfg : null;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--list") list = true;
    else if (arg === "--root" && argv[index + 1]) root = argv[++index];
    else if (arg === "--skill" && argv[index + 1]) skillName = argv[++index];
    else if (npmSkillCfg === "true" && !skillName && !arg.startsWith("-")) skillName = arg;
    else throw new Error(`未知参数或缺参数值: ${arg}`);
  }
  return { root: resolve(root), list, skillName };
}

function discoverRows(root, skillName) {
  // Incubation side first so a mid-promotion edit wins over the tree copy.
  const sources = [join(root, ".agents", "skills"), join(root, "skills")];
  const byName = new Map();
  for (const source of sources) {
    for (const skill of discoverSkills(source)) {
      if (!byName.has(skill.name)) byName.set(skill.name, skill);
    }
  }
  const all = [...byName.values()].map((skill) => {
    const manualOnly = isManualOnlySkill(skill.dir);
    const hasTest = existsSync(join(skill.dir, "run-tests.mjs"));
    return {
      name: skill.name,
      dir: skill.dir,
      category: skill.category,
      manualOnly,
      hasTest,
      present: OPTIONAL_RECORDS.filter((file) => existsSync(join(skill.dir, file))),
    };
  });

  if (skillName) {
    const selected = all.filter((row) => row.name === skillName);
    if (selected.length === 0) throw new Error(`技能不存在: ${skillName}`);
    return selected;
  }
  return all.filter((row) => row.hasTest || row.present.length > 0).sort((a, b) => a.name.localeCompare(b.name));
}

function renderTable(rows, listOnly) {
  console.log("| skill | 可选记录 | run-tests | 自测结果 |");
  console.log("| --- | --- | --- | --- |");
  for (const row of rows) {
    const name = row.name + (row.manualOnly ? " (手动专用)" : "");
    const test = listOnly ? "未执行 (--list)" : row.test;
    const verdict = !row.hasTest ? "缺 run-tests.mjs"
      : listOnly ? "待运行"
      : row.code === 0 ? "自测通过" : "自测失败";
    console.log(`| ${name} | ${row.present.join(", ") || "—"} | ${test} | ${verdict} |`);
  }
  console.log("晋级时另行核验任务结果与适用的评测证据。");
}

export function runEvals({ root = SCRIPT_ROOT, list = false, skillName = null } = {}) {
  const rows = discoverRows(resolve(root), skillName);
  if (list) {
    renderTable(rows, true);
    return { ok: true, rows };
  }

  for (const row of rows) {
    const testPath = join(row.dir, "run-tests.mjs");
    if (!row.hasTest) {
      row.code = null;
      row.test = "SKIP";
      continue;
    }
    const result = spawnSync(process.execPath, [testPath], {
      cwd: row.dir,
      encoding: "utf8",
    });
    row.code = result.status ?? 1;
    row.test = row.code === 0 ? "PASS" : `FAIL (exit ${row.code})`;
    row.output = `${result.stdout || ""}${result.stderr || ""}`;
  }

  renderTable(rows, false);
  const passed = rows.filter((row) => row.code === 0).length;
  const failed = rows.filter((row) => row.code !== null && row.code !== 0).length;
  const warned = rows.length - passed - failed;
  console.log(`\n汇总: ${passed} ✅ / ${warned} ⚠️ / ${failed} ❌`);
  for (const row of rows.filter((item) => item.code !== null && item.code !== 0)) {
    console.error(`\n[evals] ${row.name} run-tests 输出:\n${row.output.trim()}`);
  }
  return { ok: passed === rows.length, rows };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = runEvals(parseArgs(process.argv.slice(2)));
    process.exitCode = result.ok ? 0 : 1;
  } catch (error) {
    console.error(`[evals] ERROR: ${error.message}`);
    process.exitCode = 1;
  }
}
