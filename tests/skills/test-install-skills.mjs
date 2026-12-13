#!/usr/bin/env node
import assert from "node:assert/strict";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  installSkills,
  resolveTargetKeys,
  uninstallSkills,
} from "../../scripts/skill-links.mjs";

const failures = [];
const fail = (msg) => failures.push(msg);
const expect = (cond, msg) => {
  if (!cond) fail(msg);
};
const isLink = (p) => lstatSync(p).isSymbolicLink();

const root = mkdtempSync(join(tmpdir(), "install-skills-test-"));

// --- resolveTargetKeys: selection semantics, no real home dirs touched ------
// The default is environment-dependent (workbuddy/gemini detected or not), so
// only assert its agents+claude base and that optional keys are known.
const defaultKeys = resolveTargetKeys(null);
expect(
  defaultKeys.slice(0, 2).join(",") === "agents,claude",
  `default targets must start with agents,claude (got: ${defaultKeys.join(",")})`
);
expect(
  defaultKeys.every((k) => ["agents", "claude", "workbuddy", "gemini"].includes(k)),
  `default targets contain an unknown key: ${defaultKeys.join(",")}`
);
expect(
  resolveTargetKeys("both").join(",") === "agents,claude",
  "both must stay agents+claude"
);
expect(
  resolveTargetKeys("all").join(",") === "agents,claude,workbuddy,gemini",
  `all must expand to every target (got: ${resolveTargetKeys("all").join(",")})`
);
for (const key of ["agents", "claude", "workbuddy", "gemini"]) {
  expect(
    resolveTargetKeys(key).join(",") === key,
    `explicit target '${key}' must resolve to itself`
  );
}

try {
  // --- fixtures ---------------------------------------------------------------
  // Three isolated single-root source trees, each standing for one stage.
  const mkTree = (name) => {
    const treeRoot = join(root, name);
    mkdirSync(treeRoot, { recursive: true });
    return treeRoot;
  };
  const mkSkill = (treeRoot, category, name, group) => {
    const dir = group ? join(treeRoot, category, group, name) : join(treeRoot, category, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), `---\nname: ${name}\n---\n`);
    return dir;
  };

  // Stage A tree: per-name decisions + health pass.
  const src = mkTree("src-a");
  const wfDevDir = mkSkill(src, "workflow", "wf-dev");
  mkSkill(src, "workflow", "wf-stale");
  const wfNewDir = mkSkill(src, "workflow", "wf-new");
  mkSkill(src, "engineering", "eng-pub");
  // Stage B-D tree: lifecycle categories for set semantics and bypasses.
  const src2 = mkTree("src-b");
  mkSkill(src2, "workflow", "wf2");
  mkSkill(src2, "deprecated", "dep2");
  mkSkill(src2, "in-progress", "prog2");
  // Stage E tree: cross-category name clash.
  const src3 = mkTree("src-c");
  mkSkill(src3, "cat-a", "shared");
  mkSkill(src3, "cat-b", "shared");

  // --- stage A: create / keep / repoint / convert + health pass ---------------
  const target = join(root, "target");
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, "_bm_skillid_migration.json"), "{}"); // WorkBuddy marker
  writeFileSync(join(target, ".disable_to_model.json"), "{}"); // WorkBuddy marker
  mkdirSync(join(target, ".trash")); // Claude Code's trash dir
  symlinkSync(wfDevDir, join(target, "wf-dev"), "junction"); // already correct
  symlinkSync(join(src, "workflow", "gone"), join(target, "wf-stale"), "junction"); // wrong target
  mkdirSync(join(target, "eng-pub")); // real copy to convert
  writeFileSync(join(target, "eng-pub", "SKILL.md"), "stale copy");
  mkdirSync(join(target, "foreign")); // not ours, must not be touched
  writeFileSync(join(target, "foreign", "keep.txt"), "keep");
  symlinkSync(join(root, "nowhere"), join(target, "dead-link"), "junction"); // foreign dead link
  writeFileSync(join(target, "loose.txt"), "x"); // anomaly: loose file
  mkdirSync(join(target, "empty-skill")); // anomaly: dir without SKILL.md

  const result = installSkills({ sources: [src], target, labelBase: root });

  assert.deepEqual(result.failures, []);
  assert.deepEqual(result.created, ["wf-new"]);
  assert.deepEqual(result.skippedConflict.sort(), ["eng-pub", "wf-dev", "wf-stale"]);
  const file = join(target, "wf-new", "SKILL.md");
  assert.equal(isLink(join(target, "wf-new")), false);
  assert.equal(existsSync(join(target, "wf-new", ".skill-receipt.json")), true);
  assert.ok(result.bytesCopied > 0);
  const repeat = installSkills({ sources: [src], target });
  assert.equal(repeat.bytesCopied, 0);
  assert.deepEqual(repeat.kept, ["wf-new"]);
  writeFileSync(join(wfNewDir, "SKILL.md"), "new source");
  assert.notEqual(readFileSync(file, "utf8"), "new source");
  assert.deepEqual(installSkills({ sources: [src], target }).repaired, ["wf-new"]);
  assert.equal(readFileSync(file, "utf8"), "new source");
  writeFileSync(file, "local");
  assert.deepEqual(uninstallSkills({ sources: [src], target }).removed, []);
  assert.equal(readFileSync(file, "utf8"), "local");
  for (const name of ["wf-dev", "wf-stale", "dead-link"]) assert.ok(isLink(join(target, name)));
  assert.equal(readFileSync(join(target, "eng-pub", "SKILL.md"), "utf8"), "stale copy");
  for (const name of ["_bm_skillid_migration.json", ".disable_to_model.json", ".trash", "foreign/keep.txt", "loose.txt", "empty-skill"])
    assert.ok(existsSync(join(target, name)), name);

  const opts = { sources: [src2], target: join(root, "sets"), excludeCategories: ["deprecated", "in-progress"] };
  assert.deepEqual(installSkills({ ...opts, dryRun: true }).created, ["wf2"]);
  assert.equal(existsSync(opts.target), false);
  assert.deepEqual(installSkills(opts).created, ["wf2"]);
  assert.deepEqual(installSkills({ ...opts, only: "deprecated" }).created, ["dep2"]);
  assert.deepEqual(installSkills({ ...opts, skillNames: ["prog2"] }).created, ["prog2"]);
  assert.equal(installSkills({ ...opts, only: "bad" }).failures.length, 1);
  assert.equal(installSkills({ ...opts, skillNames: ["bad"] }).failures.length, 1);
  assert.deepEqual(installSkills({ ...opts, dryRun: true }).removed.sort(), ["dep2", "prog2"]);
  writeFileSync(join(opts.target, "dep2", "notes"), "local");
  assert.deepEqual(installSkills(opts).removed, ["prog2"]);
  assert.deepEqual(uninstallSkills({ ...opts, dryRun: true }).removed, ["wf2"]);
  assert.deepEqual(uninstallSkills(opts).removed, ["wf2"]);
  assert.equal(readFileSync(join(opts.target, "dep2", "notes"), "utf8"), "local");
  const clash = { sources: [src3], target: join(root, "clash") };
  assert.equal(installSkills(clash).failures.length, 1);
  assert.equal(existsSync(clash.target), false);
  assert.deepEqual(installSkills({ ...clash, only: "cat-a" }).created, ["shared"]);
  assert.equal(installSkills(clash).failures.length, 1);
  assert.equal(isLink(join(clash.target, "shared")), false);

  // --- stage G: interactive CLI hand-off + gemini detection regression ------------
  // ea57581 handed runInstall()/runUninstall() an already-resolved keys array,
  // which resolveTargetKeys() wrapped again -> "TARGETS[key] is not a function"
  // on every interactive run. Drive both plain menus (piped stdin = defaults)
  // against a fake home and require a clean exit.
  const fakeHome = join(root, "fake-home");
  mkdirSync(fakeHome, { recursive: true });
  const scriptsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "scripts");
  const childEnv = { ...process.env, USERPROFILE: fakeHome, HOME: fakeHome, PARKING_AGENTS_HOME: fakeHome, CODEX_HOME: "", CLAUDE_CONFIG_DIR: "", XDG_CONFIG_HOME: "" };
  const installRun = spawnSync(process.execPath, [join(scriptsDir, "install-skills.mjs")], {
    input: "\n\n\n", // plain menu: default targets / default set / confirm
    encoding: "utf8",
    env: childEnv,
  });
  expect(
    installRun.status === 0,
    `interactive install exited ${installRun.status}: ${(installRun.stderr || installRun.stdout || "").slice(-400)}`
  );
  const agentsFake = join(fakeHome, ".agents", "skills");
  const geminiFake = join(fakeHome, ".gemini", "config", "skills");
  expect(
    existsSync(agentsFake) && readdirSync(agentsFake).length > 0,
    "interactive install created no copies in the fake home"
  );
  expect(
    !existsSync(geminiFake),
    "gemini target should not be created when ~/.gemini/config does not exist"
  );
  const uninstallRun = spawnSync(process.execPath, [join(scriptsDir, "uninstall-skills.mjs")], {
    input: "\n\n", // plain menu: default targets / confirm
    encoding: "utf8",
    env: childEnv,
  });
  expect(
    uninstallRun.status === 0,
    `interactive uninstall exited ${uninstallRun.status}: ${(uninstallRun.stderr || uninstallRun.stdout || "").slice(-400)}`
  );

  // dry-run on a non-existent target dir must not create it on disk.
  const dryGeminiRun = spawnSync(
    process.execPath,
    [join(scriptsDir, "install-skills.mjs"), "--target", "gemini", "--dry-run"],
    { encoding: "utf8", env: childEnv }
  );
  expect(
    dryGeminiRun.status === 0,
    `--target gemini --dry-run exited ${dryGeminiRun.status}: ${(dryGeminiRun.stderr || dryGeminiRun.stdout || "").slice(-400)}`
  );
  expect(!existsSync(geminiFake), "--target gemini --dry-run created ~/.gemini/config/skills on disk");

  // Once ~/.gemini/config exists, default interactive install deduplicates Antigravity into
  // ~/.agents/skills (no duplicate write into ~/.gemini/config/skills), while explicit
  // --target gemini still populates ~/.gemini/config/skills and default uninstall cleans both.
  mkdirSync(join(fakeHome, ".gemini", "config"), { recursive: true });
  const installWithGemini = spawnSync(process.execPath, [join(scriptsDir, "install-skills.mjs")], {
    input: "\n\n\n",
    encoding: "utf8",
    env: childEnv,
  });
  expect(
    installWithGemini.status === 0,
    `interactive install (with ~/.gemini/config) exited ${installWithGemini.status}: ${(installWithGemini.stderr || installWithGemini.stdout || "").slice(-400)}`
  );
  expect(
    existsSync(agentsFake) && readdirSync(agentsFake).length > 0,
    "default install did not populate ~/.agents/skills when ~/.gemini/config exists"
  );
  expect(
    !existsSync(geminiFake),
    "default install should not double-write ~/.gemini/config/skills now that Antigravity reads ~/.agents/skills"
  );
  const explicitGeminiInstall = spawnSync(
    process.execPath,
    [join(scriptsDir, "install-skills.mjs"), "--target", "gemini"],
    { encoding: "utf8", env: childEnv }
  );
  expect(
    explicitGeminiInstall.status === 0 && existsSync(geminiFake) && readdirSync(geminiFake).length > 0,
    `explicit --target gemini did not populate ~/.gemini/config/skills`
  );
  const sampleGeminiSkill = existsSync(geminiFake) ? readdirSync(geminiFake).find(n => !n.startsWith(".")) : null;
  expect(
    Boolean(sampleGeminiSkill) && existsSync(join(geminiFake, sampleGeminiSkill, "SKILL.md")),
    `installed gemini skill '${sampleGeminiSkill}' does not resolve to SKILL.md`
  );
  const uninstallWithGemini = spawnSync(process.execPath, [join(scriptsDir, "uninstall-skills.mjs")], {
    input: "\n\n",
    encoding: "utf8",
    env: childEnv,
  });
  expect(
    uninstallWithGemini.status === 0,
    `interactive uninstall (with ~/.gemini/config) exited ${uninstallWithGemini.status}: ${(uninstallWithGemini.stderr || uninstallWithGemini.stdout || "").slice(-400)}`
  );
  expect(
    readdirSync(geminiFake).filter(n => n !== ".skill-install").length === 0,
    `default uninstall left links in ~/.gemini/config/skills: ${readdirSync(geminiFake).join(", ")}`
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}

// The evals entry keeps its own fixture segment in the npm-test chain.
for (const child of ["test-run-evals.mjs"]) {
  try {
    execFileSync(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), child)], {
      stdio: "inherit",
    });
  } catch {
    fail(`${child} failed`);
  }
}

// --- Report ------------------------------------------------------------------------

if (failures.length > 0) {
  console.error(`FAIL — ${failures.length} problem(s):\n`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}

console.log("PASS — skill-links: copy/keep/update/protect, set exclusion, out-of-set sweep, bypass selections, clash, uninstall all verified");
