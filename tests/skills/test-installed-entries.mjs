import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveLocationPath } from "../../scripts/agent-registry.mjs";
import { installSkill, planInstall, resolveSkillDir, inspect } from "../../scripts/skill-install-copy.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const sandbox = mkdtempSync(join(tmpdir(), "skill-entries-"));
const sources = ["workflow/story-workflow", "third-party/mattpocock-skills/engineering/wayfinder", "pub/rdm-cli"];

function run(target, absolute, name, script, args, status = 0) {
  const dir = join(target, name);
  assert.equal(lstatSync(dir).isSymbolicLink(), false);
  const result = spawnSync(process.execPath, [join(absolute ? dir : "", "scripts", script), ...args], {
    cwd: absolute ? sandbox : dir, encoding: "utf8", windowsHide: true, timeout: 30000,
  });
  assert.equal(result.status, status, result.stdout + result.stderr);
  return result.stdout || result.stderr;
}

function verify(target, render, receiptRoot = target) {
  for (const rel of sources) {
    const skill = resolveSkillDir(join(repo, "skills", rel));
    assert.equal(inspect(receiptRoot, skill.name, skill).state, "synced", skill.name);
  }
  for (const absolute of [true, false]) {
    const story = ["story-workflow", "resolve-dependency.mjs"];
    const valid = run(target, absolute, ...story, ["wayfinder", target]);
    assert.equal(JSON.parse(valid).entry, realpathSync(join(target, "wayfinder", "SKILL.md")));
    assert.match(run(target, absolute, ...story, ["undeclared", target], 1), /Undeclared skill/);
    assert.match(run(target, absolute, "rdm-cli", "rdm-bridge.mjs", ["--help"]), /Commands:/);
    if (render) {
      const name = "ai-vip-tweet-archive";
      const fixtures = join(target, name, "fixtures");
      const sample = join(fixtures, "golden-karpathy-2105819303471976479");
      const out = join(sandbox, render, absolute ? "abs" : "cwd");
      run(target, absolute, name, "render-fixture.mjs", [
        "--input", join(sample, "input.json"), "--out", out, "--now", "2026-10-03T15:00:00+08:00",
        "--transport", "replay:" + join(fixtures, "golden-replay"),
      ]);
      assert.deepEqual(readFileSync(join(out, "tweet.md")), readFileSync(join(sample, "expected-tweet.md")));
    }
    console.log(render || "sandbox", absolute ? "absolute" : "cwd", "PASS", render ? "4 checks" : "3 checks");
  }
}

try {
  if (process.argv.includes("--verify-hosts")) {
    for (const id of ["shared", "claude", "workbuddy"]) verify(resolveLocationPath(id), id);
  } else {
    const targetRoot = join(sandbox, "skills");
    for (const rel of sources) {
      const skill = resolveSkillDir(join(repo, "skills", rel));
      const plan = planInstall({ targetRoot, skill });
      if (rel === "pub/rdm-cli") skill.excludeUntracked = plan.status.publication.pending?.filter(p => p.startsWith("PROTOTYPE-226/"));
      assert.equal(installSkill({ targetRoot, skill }).action, "installed");
    }
    verify(targetRoot);
    const alias = join(sandbox, "parent link");
    symlinkSync(targetRoot, alias, process.platform === "win32" ? "junction" : "dir");
    verify(alias, null, targetRoot);
  }
} finally {
  rmSync(sandbox, { recursive: true, force: true });
}
