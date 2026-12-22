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
const inventory = ["run-tests.mjs", "output-evals.json", "history.json", "trigger-evals.json", "trigger-benchmark.json"];

const root = mkdtempSync(join(tmpdir(), "run-evals-test-"));
const script = resolve("scripts/run-evals.mjs");
let failures = 0;
const check = (condition, message) => {
  if (condition) return;
  failures++;
  console.error(`  ✗ ${message}`);
};

function makeSkill(segments, { files = inventory, exitCode = 0, manual = false, halfManual = false } = {}) {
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
  makeSkill(["skills", "pub", "manual-ok"], { files: ["run-tests.mjs"], manual: true });
  makeSkill(["skills", "pub", "manual-half"], { files: ["run-tests.mjs"], halfManual: true });

  makeSkill([".agents", "skills", "script-only"], { files: ["run-tests.mjs"] });
  makeSkill(["skills", "workflow", "missing-test"], { files: inventory.slice(1) });

  const listed = execFileSync(process.execPath, [script, "--root", root, "--list"], { encoding: "utf8" });
  check(listed.includes("可选记录") && listed.includes("未执行 (--list)"), "--list 未说明盘点范围");
  check(listed.includes("incubating") && listed.includes("tree-complete"), "--list 未覆盖孵化与发布目录");
  check(listed.includes("grouped"), "--list 未按名字解析 matt-skills 子组技能");
  check(listed.includes("partial") && listed.includes("history.json"), "--list 漏报已有记录");
  check(!listed.includes("no-evals"), "--list 列出了无评测产物技能");
  check(!listed.includes("self-test"), "--list 意外执行了 run-tests");

  const passOnly = execFileSync(
    process.execPath,
    [script, "--root", root, "--skill", "tree-complete"],
    { encoding: "utf8" }
  );
  check(passOnly.includes("PASS") && passOnly.includes("自测通过"), "单技能真跑结果不正确");

  const all = spawnSync(process.execPath, [script, "--root", root], { encoding: "utf8" });
  check(all.status === 1, "存在失败或不完整技能时真跑未返回非零");
  check(all.stdout.includes("tree-fail") && all.stdout.includes("FAIL (exit 7)"), "失败退出码未汇总");
  check(/missing-test .*缺 run-tests.mjs/.test(all.stdout), "只有记录时必须报告缺自测");
  check(/partial .*自测通过/.test(all.stdout), "可选记录不完整不应阻断自测");
  for (const name of ["script-only", "partial", "manual-ok", "manual-half"]) {
    const row = spawnSync(process.execPath, [script, "--root", root, "--skill", name], { encoding: "utf8" });
    check(row.status === 0 && row.stdout.includes("自测通过") && row.stdout.includes("另行核验")
      && !row.stdout.includes("达标"), name + " 应只报告自测结果");
    check(row.stdout.includes("手动专用") === (name === "manual-ok"), name + " 手动专用判定错误");
  }
  for (const name of ["missing-test", "no-evals", "tree-fail"]) {
    const row = spawnSync(process.execPath, [script, "--root", root, "--skill", name], { encoding: "utf8" });
    check(row.status === 1 && !row.stdout.includes("自测通过"), name + " 缺自测或失败必须返回非零");
  }

  const missing = spawnSync(process.execPath, [script, "--root", root, "--skill", "ghost"], { encoding: "utf8" });
  check(missing.status === 1 && missing.stderr.includes("技能不存在"), "未知技能未按名字报错");

  // npm 11 --skill 被吞为 npm_config_skill=true + 位置参数时仍可正常解析
  const npmSkillCompat = spawnSync(process.execPath, [script, "--root", root, "tree-complete"], {
    encoding: "utf8",
    env: { ...process.env, npm_config_skill: "true" },
  });
  check(
    npmSkillCompat.status === 0 && npmSkillCompat.stdout.includes("tree-complete") && npmSkillCompat.stdout.includes("自测通过"),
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
