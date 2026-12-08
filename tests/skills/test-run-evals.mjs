#!/usr/bin/env node
/**
 * Fixture test for scripts/run-evals.mjs.
 *
 * Covers the incubation side (.agents/skills/<name>, flat) AND the release
 * tree (skills/<category>/<name>) — evals resolve skills by name across both.
 *
 * Run: node tests/skills/test-run-evals.mjs
 */

import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { EVAL_GATE_FILES, MANUAL_EVAL_GATE_FILES } from "../../scripts/run-evals.mjs";

const root = mkdtempSync(join(tmpdir(), "run-evals-test-"));
const script = resolve("scripts/run-evals.mjs");
let failures = 0;
const check = (condition, message) => {
  if (condition) return;
  failures++;
  console.error(`  ✗ ${message}`);
};

function makeSkill(segments, { files = EVAL_GATE_FILES, exitCode = 0, manual = false, halfManual = false } = {}) {
  const dir = join(root, ...segments);
  const name = segments.at(-1);
  mkdirSync(dir, { recursive: true });
  const frontSwitch = manual || halfManual ? "disable-model-invocation: true\n" : "";
  writeFileSync(join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: fixture\n${frontSwitch}---\n`);
  if (manual) {
    mkdirSync(join(dir, "agents"), { recursive: true });
    writeFileSync(join(dir, "agents", "openai.yaml"), `policy:\n  allow_implicit_invocation: false\n`);
  }
  for (const file of files) {
    if (file === "run-tests.mjs") {
      writeFileSync(join(dir, file), `console.log("${name} self-test"); process.exit(${exitCode});\n`);
    } else {
      writeFileSync(join(dir, file), "{}\n");
    }
  }
}

try {
  makeSkill([".agents", "skills", "incubating"]);
  makeSkill(["skills", "workflow", "tree-complete"]);
  makeSkill(["skills", "matt-skills", "engineering", "grouped"]);
  makeSkill(["skills", "deprecated", "tree-fail"], { exitCode: 7 });
  makeSkill(["skills", "in-progress", "partial"], { files: ["run-tests.mjs", "history.json"] });
  makeSkill(["skills", "ue", "no-evals"], { files: [] });
  makeSkill(["skills", "pub", "manual-ok"], { files: MANUAL_EVAL_GATE_FILES, manual: true });
  makeSkill(["skills", "pub", "manual-half"], { files: MANUAL_EVAL_GATE_FILES, halfManual: true });

  const listed = execFileSync(process.execPath, [script, "--root", root, "--list"], { encoding: "utf8" });
  check(listed.includes("评测产物齐全度"), "--list 缺齐全度列");
  check(listed.includes("incubating") && listed.includes("5/5"), "--list 未列孵化侧完整技能");
  check(listed.includes("tree-complete") && listed.includes("5/5"), "--list 未列树侧完整技能");
  check(listed.includes("grouped"), "--list 未按名字解析 matt-skills 子组技能");
  check(listed.includes("partial") && listed.includes("2/5"), "--list 未列部分技能");
  check(!listed.includes("no-evals"), "--list 列出了无评测产物技能");
  check(!listed.includes("self-test"), "--list 意外执行了 run-tests");

  const passOnly = execFileSync(
    process.execPath,
    [script, "--root", root, "--skill", "tree-complete"],
    { encoding: "utf8" }
  );
  check(passOnly.includes("PASS") && passOnly.includes("✅ 达标"), "单技能真跑结果不正确");

  const all = spawnSync(process.execPath, [script, "--root", root], { encoding: "utf8" });
  check(all.status === 1, "存在失败或不完整技能时真跑未返回非零");
  check(all.stdout.includes("tree-fail") && all.stdout.includes("FAIL (exit 7)"), "失败退出码未汇总");
  check(all.stdout.includes("partial") && all.stdout.includes("⚠️ 五件套不齐"), "不完整技能未标警告");

  const missing = spawnSync(process.execPath, [script, "--root", root, "--skill", "ghost"], { encoding: "utf8" });
  check(missing.status === 1 && missing.stderr.includes("技能不存在"), "未知技能未按名字报错");

  // 手动专用双开关豁免：3/3 即达标且退出码 0；单开关不豁免
  const manualOk = spawnSync(process.execPath, [script, "--root", root, "--skill", "manual-ok"], { encoding: "utf8" });
  check(
    manualOk.status === 0 && manualOk.stdout.includes("3/3 (手动专用)") && manualOk.stdout.includes("✅ 达标"),
    "手动专用双开关技能 3/3 未判达标"
  );
  const manualHalf = spawnSync(process.execPath, [script, "--root", root, "--skill", "manual-half"], { encoding: "utf8" });
  check(
    manualHalf.status === 1 && manualHalf.stdout.includes("3/5") && manualHalf.stdout.includes("⚠️ 五件套不齐"),
    "单开关技能被错误豁免"
  );

  // npm 11 --skill 被吞为 npm_config_skill=true + 位置参数时仍可正常解析
  const npmSkillCompat = spawnSync(process.execPath, [script, "--root", root, "tree-complete"], {
    encoding: "utf8",
    env: { ...process.env, npm_config_skill: "true" },
  });
  check(
    npmSkillCompat.status === 0 && npmSkillCompat.stdout.includes("tree-complete") && npmSkillCompat.stdout.includes("✅ 达标"),
    "npm_config_skill=true 兼容路径未正确解析技能名"
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}

if (failures > 0) {
  console.error(`FAIL — run-evals ${failures} problem(s)`);
  process.exit(1);
}
console.log("PASS — run-evals: by-name tree resolution, --list zero-cost, real run summary verified");
