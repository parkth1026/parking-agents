#!/usr/bin/env node
/**
 * Eval-gate runner (npm run evals). Resolves skills BY NAME across the whole
 * skills/ tree (skills/<category>/<name>/), plus the flat .agents/skills/
 * incubation side, and reports the five-piece eval-gate completeness plus the
 * latest run-tests.mjs result per skill.
 */

import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { discoverSkills } from "./skill-links.mjs";

export const EVAL_GATE_FILES = [
  "trigger-evals.json",
  "output-evals.json",
  "run-tests.mjs",
  "trigger-benchmark.json",
  "history.json",
];

export const MANUAL_EVAL_GATE_FILES = [
  "output-evals.json",
  "run-tests.mjs",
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
    const required = manualOnly ? MANUAL_EVAL_GATE_FILES : EVAL_GATE_FILES;
    return {
      name: skill.name,
      dir: skill.dir,
      category: skill.category,
      manualOnly,
      required,
      present: required.filter((file) => existsSync(join(skill.dir, file))),
    };
  });

  if (skillName) {
    const selected = all.filter((row) => row.name === skillName);
    if (selected.length === 0) throw new Error(`技能不存在: ${skillName}`);
    return selected;
  }
  return all.filter((row) => row.present.length > 0).sort((a, b) => a.name.localeCompare(b.name));
}

function renderTable(rows, listOnly) {
  console.log("| skill | 评测产物齐全度 | run-tests | verdict |");
  console.log("| --- | --- | --- | --- |");
  for (const row of rows) {
    const complete = `${row.present.length}/${row.required.length}${row.manualOnly ? " (手动专用)" : ""}`;
    const incompleteLabel = row.manualOnly ? "⚠️ 三件套不齐" : "⚠️ 五件套不齐";
    const test = listOnly ? "未执行 (--list)" : row.test;
    const verdict = listOnly
      ? row.present.length < row.required.length
        ? incompleteLabel
        : "待运行"
      : row.code !== null && row.code !== 0
        ? "❌ 未达标"
        : row.present.length < row.required.length
          ? incompleteLabel
          : "✅ 达标";
    console.log(`| ${row.name} | ${complete} | ${test} | ${verdict} |`);
  }
}

export function runEvals({ root = SCRIPT_ROOT, list = false, skillName = null } = {}) {
  const rows = discoverRows(resolve(root), skillName);
  if (list) {
    renderTable(rows, true);
    console.log(`\n评测产物: ${EVAL_GATE_FILES.join(", ")}`);
    return { ok: true, rows };
  }

  for (const row of rows) {
    const testPath = join(row.dir, "run-tests.mjs");
    if (!existsSync(testPath)) {
      row.code = null;
      row.test = "SKIP (缺 run-tests.mjs)";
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
  const passed = rows.filter((row) => row.present.length === row.required.length && row.code === 0).length;
  const failed = rows.filter((row) => row.code !== null && row.code !== 0).length;
  const warned = rows.length - passed - failed;
  console.log(`\n汇总: ${passed} ✅ / ${warned} ⚠️ / ${failed} ❌`);
  for (const row of rows.filter((item) => item.code !== null && item.code !== 0)) {
    console.error(`\n[evals] ${row.name} run-tests 输出:\n${row.output.trim()}`);
  }
  return { ok: rows.every((row) => row.code === 0 && row.present.length === row.required.length), rows };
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
