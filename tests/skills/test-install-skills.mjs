#!/usr/bin/env node
import { copyBatch } from "../../scripts/skill-install-batch.mjs";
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
import { dirname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { emitKeypressEvents } from "node:readline";
import { PassThrough, Writable } from "node:stream";
import {
  AGENTS,
  SKILL_LOCATIONS,
} from "../../scripts/agent-registry.mjs";
import * as clack from "../../scripts/vendor/clack-prompts.mjs";
import {
  discoverSkills,
  installSkills,
  resolveTargetKeys,
  uninstallSkills,
} from "../../scripts/skill-links.mjs";

function makeIsolatedEnv(homeDir) {
  const env = {
    ...process.env,
    USERPROFILE: homeDir,
    HOME: homeDir,
    PARKING_AGENTS_HOME: homeDir,
    PARKING_AGENTS_BACKUP_DIR: join(homeDir, ".parking-agents", "backups"),
    XDG_CONFIG_HOME: "",
  };
  for (const loc of SKILL_LOCATIONS) {
    for (const k of [...(loc.root?.envVars ?? []), ...(loc.root?.envFileVars ?? [])]) env[k] = "";
  }
  for (const agent of AGENTS) {
    for (const k of [...(agent.configRoot?.envVars ?? []), ...(agent.configRoot?.envFileVars ?? [])]) env[k] = "";
  }
  return env;
}

const failures = [];
const fail = (msg) => failures.push(msg);
const expect = (cond, msg) => {
  if (!cond) fail(msg);
};
const isLink = (p) => lstatSync(p).isSymbolicLink();

// --- vendor bundle contract: every clack.* used by installers must be exported ---
{
  const scriptsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "scripts");
  for (const name of ["install-skills.mjs", "uninstall-skills.mjs"]) {
    const src = readFileSync(join(scriptsDir, name), "utf8");
    for (const match of src.matchAll(/\bclack\.([A-Za-z_$][\w$]*)/g)) {
      const member = match[1];
      expect(member in clack, `${name} uses clack.${member}, missing from scripts/vendor/clack-prompts.mjs`);
    }
  }
  expect(typeof clack.multiselect === "function", "clack.multiselect must be exported");
}

// --- multiselect behavior under fake TTY: initial values, toggle, confirm ---
{
  const input = new PassThrough();
  input.isTTY = true;
  input.setRawMode = () => {};
  let rendered = "";
  const output = new Writable({
    write(chunk, _enc, cb) {
      rendered += String(chunk);
      cb();
    },
  });
  output.columns = 80;
  output.rows = 24;
  emitKeypressEvents(input);
  const waitRender = async (prevLen) => {
    for (let i = 0; i < 200 && rendered.length === prevLen; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    return rendered.length;
  };
  try {
    const promptPromise = clack.multiselect({
      message: "选择目标",
      input,
      output,
      options: [
        { value: "a", label: "A" },
        { value: "b", label: "B" },
        { value: "c", label: "C" },
      ],
      initialValues: ["a"],
    });
    let len = await waitRender(0);
    input.write("\x1b[B"); // down to b
    len = await waitRender(len);
    input.write(" "); // toggle b
    len = await waitRender(len);
    input.write("\r"); // confirm
    const picked = await promptPromise;
    expect(
      Array.isArray(picked) && picked.join(",") === "a,b",
      `multiselect should keep initial a and toggle b (got: ${JSON.stringify(picked)})`,
    );
  } finally {
    input.destroy();
  }
}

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
  const pending = installSkills(opts);
  assert.deepEqual(pending.heldBack, ["prog2"]);
  assert.deepEqual(pending.removed, []);
  assert.ok(existsSync(join(opts.target, "prog2", "SKILL.md")));
  assert.deepEqual(copyBatch({ target: opts.target, all: discoverSkills(src2), selected: ["wf2"], verb: "sync-set", expected: pending.previews }).removed, ["prog2"]);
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
  const childEnv = makeIsolatedEnv(fakeHome);

  // Assert every resolved registered location in childEnv is strictly inside root (P0 regression guard)
  const sandboxProbe = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      "import { resolveAllUniqueLocations } from './scripts/agent-registry.mjs'; console.log(JSON.stringify(resolveAllUniqueLocations().map(l => l.path)));",
    ],
    { cwd: join(scriptsDir, ".."), encoding: "utf8", env: childEnv },
  );
  assert.equal(sandboxProbe.status, 0, sandboxProbe.stderr);
  for (const resolvedPath of JSON.parse(sandboxProbe.stdout)) {
    const rel = relative(fakeHome, resolvedPath);
    assert.ok(!isAbsolute(rel) && !rel.startsWith(".."), `escaped sandbox path: ${resolvedPath}`);
  }
  const installRun = spawnSync(process.execPath, [join(scriptsDir, "install-skills.mjs")], {
    input: "\n\n\n\n", // plain menu: default set / default targets / default mode / confirm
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
    "interactive install created no skills in the fake home"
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
    input: "\n\n\n\n",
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

  // --- stage H: 19-host uninstall symmetry, CLAUDE_CONFIG_DIR, empty stdin EOF, manager CLI & .cmd ---
  const customClaudeDir = join(fakeHome, "custom-claude");
  const customEnv = { ...childEnv, CLAUDE_CONFIG_DIR: customClaudeDir };
  const multiAgentInstall = spawnSync(
    process.execPath,
    [join(scriptsDir, "install-skills.mjs"), "--agents", "trae,codebuddy,claude", "--skills", "simplify"],
    { encoding: "utf8", env: customEnv }
  );
  expect(multiAgentInstall.status === 0, `--agents trae,codebuddy,claude exited ${multiAgentInstall.status}`);
  expect(existsSync(join(fakeHome, ".trae", "skills", "simplify", "SKILL.md")), "trae install missing");
  expect(existsSync(join(fakeHome, ".codebuddy", "skills", "simplify", "SKILL.md")), "codebuddy install missing");
  expect(existsSync(join(customClaudeDir, "skills", "simplify", "SKILL.md")), "custom CLAUDE_CONFIG_DIR install missing");

  const multiUninstall = spawnSync(
    process.execPath,
    [join(scriptsDir, "uninstall-skills.mjs"), "--target", "all"],
    { encoding: "utf8", env: customEnv }
  );
  expect(multiUninstall.status === 0, `uninstall-skills --target all exited ${multiUninstall.status}`);
  expect(!existsSync(join(fakeHome, ".trae", "skills", "simplify")), "uninstall --target all left trae copy behind");
  expect(!existsSync(join(fakeHome, ".codebuddy", "skills", "simplify")), "uninstall --target all left codebuddy copy behind");
  expect(!existsSync(join(customClaudeDir, "skills", "simplify")), "uninstall --target all left CLAUDE_CONFIG_DIR copy behind");

  const emptyStdinUninstall = spawnSync(
    process.execPath,
    [join(scriptsDir, "uninstall-skills.mjs")],
    { input: "", encoding: "utf8", env: customEnv, timeout: 5000 }
  );
  expect(
    emptyStdinUninstall.status === 0 && !emptyStdinUninstall.stderr.includes("unsettled top-level await"),
    `empty stdin uninstall exited ${emptyStdinUninstall.status}: ${emptyStdinUninstall.stderr}`
  );

  const cleanAllHome = join(root, "clean-all-home");
  mkdirSync(cleanAllHome, { recursive: true });
  const targetAllPreview = spawnSync(
    process.execPath,
    [join(scriptsDir, "install-skills.mjs"), "--target", "all", "--skills", "simplify", "--dry-run"],
    { encoding: "utf8", env: makeIsolatedEnv(cleanAllHome) }
  );
  expect(
    targetAllPreview.status === 0 &&
      ["agents", "claude", "workbuddy", "gemini"].every((k) => targetAllPreview.stdout.includes(`=== ${k} ===`)),
    `--target all --dry-run did not cover all 4 legacy targets: ${targetAllPreview.stdout}`
  );

  // Invalid confirmation input ("0\ncancel\n") must NOT execute uninstall, and --target <id>/<PATH> + retired sweep work
  const confirmGuardHome = join(root, "confirm-guard-home");
  const confirmGuardEnv = makeIsolatedEnv(confirmGuardHome);
  const seedInstall = spawnSync(
    process.execPath,
    [join(scriptsDir, "install-skills.mjs"), "--agents", "codebuddy", "--skills", "simplify"],
    { encoding: "utf8", env: confirmGuardEnv },
  );
  expect(seedInstall.status === 0, `seed codebuddy install failed: ${seedInstall.status}`);
  const cbSimplify = join(confirmGuardHome, ".codebuddy", "skills", "simplify", "SKILL.md");
  expect(existsSync(cbSimplify), "codebuddy simplify should exist before confirm guard test");

  const cancelAttempt = spawnSync(
    process.execPath,
    [join(scriptsDir, "uninstall-skills.mjs")],
    { input: "0\ncancel\n", encoding: "utf8", env: confirmGuardEnv },
  );
  expect(cancelAttempt.status === 0, `cancel stdin uninstall exited ${cancelAttempt.status}`);
  expect(existsSync(cbSimplify), "'0\\ncancel\\n' must not execute uninstall");

  // Explicit --target <registered-location-id> uninstalls only that location
  const byIdUninstall = spawnSync(
    process.execPath,
    [join(scriptsDir, "uninstall-skills.mjs"), "--target", "codebuddy"],
    { encoding: "utf8", env: confirmGuardEnv },
  );
  expect(byIdUninstall.status === 0 && !existsSync(cbSimplify), "--target codebuddy failed to remove copy");

  // Explicit --target <PATH> install & uninstall + retired uu-cli sweep
  const customTargetPath = join(root, "custom-target-dir");
  const customInstall = spawnSync(
    process.execPath,
    [join(scriptsDir, "install-skills.mjs"), "--target", customTargetPath, "--skills", "simplify"],
    { encoding: "utf8", env: confirmGuardEnv },
  );
  expect(
    customInstall.status === 0 && existsSync(join(customTargetPath, "simplify", "SKILL.md")),
    "--target <PATH> install failed",
  );
  // Plant an unmodified retired uu-cli copy in customTargetPath and verify uninstall sweeps it
  const retiredUuDir = join(customTargetPath, "uu-cli");
  mkdirSync(retiredUuDir, { recursive: true });
  const uuBody = "---\nname: uu-cli\n---\n";
  const uuSha = createHash("sha256").update(Buffer.from(uuBody)).digest("hex");
  const uuArt = "sha256:" + createHash("sha256").update(`SKILL.md\0${uuSha}\n`).digest("hex");
  writeFileSync(join(retiredUuDir, "SKILL.md"), uuBody);
  writeFileSync(
    join(retiredUuDir, ".skill-receipt.json"),
    JSON.stringify({
      schemaVersion: 1,
      installer: "parking-agents/skill-install-copy",
      name: "uu-cli",
      tier: 3,
      source: "parking-agents:skills/pub/uu-cli",
      sourceRef: "0914170",
      target: { root: customTargetPath, host: null },
      hashes: { upstream: null, rules: null, artifact: uuArt },
      files: [{ path: "SKILL.md", size: Buffer.byteLength(uuBody), sha256: uuSha }],
      included: [],
      excluded: [],
      installedAt: new Date().toISOString(),
    }),
  );
  const customUninstall = spawnSync(
    process.execPath,
    [join(scriptsDir, "uninstall-skills.mjs"), "--target", customTargetPath],
    { encoding: "utf8", env: confirmGuardEnv },
  );
  expect(
    customUninstall.status === 0 &&
      !existsSync(join(customTargetPath, "simplify")) &&
      !existsSync(retiredUuDir),
    "--target <PATH> uninstall failed to remove active or retired copy",
  );

  // Isolated non-Git broken distribution without config/skill-manifest.json exits non-zero across --only / --set / --agents
  const brokenDist = join(root, "broken-dist");
  mkdirSync(join(brokenDist, "scripts"), { recursive: true });
  mkdirSync(join(brokenDist, "config"), { recursive: true });
  mkdirSync(join(brokenDist, "skills", "pub", "demo"), { recursive: true });
  writeFileSync(join(brokenDist, "skills", "pub", "demo", "SKILL.md"), "---\nname: demo\ndescription: demo\n---\n");
  writeFileSync(
    join(brokenDist, "config", "catalog.json"),
    JSON.stringify({
      suites: [],
      categories: [{ id: "ops", title: "Ops", blurb: "ops", skills: ["demo"] }],
      recommended: { suiteIds: [], singleNames: ["demo"] },
      overrides: {},
    }),
  );
  for (const f of readdirSync(scriptsDir)) {
    const srcFile = join(scriptsDir, f);
    if (lstatSync(srcFile).isFile()) {
      writeFileSync(join(brokenDist, "scripts", f), readFileSync(srcFile));
    }
  }
  mkdirSync(join(brokenDist, "scripts", "vendor"), { recursive: true });
  for (const f of readdirSync(join(scriptsDir, "vendor"))) {
    writeFileSync(join(brokenDist, "scripts", "vendor", f), readFileSync(join(scriptsDir, "vendor", f)));
  }
  const brokenTarget = join(root, "broken-target");
  for (const cliArgs of [
    ["--target", brokenTarget, "--only", "pub"],
    ["--target", brokenTarget, "--set", "default"],
    ["--target", brokenTarget, "--skills", "demo"],
    ["--agents", "codex", "--only", "pub"],
    ["--agents", "codex", "--set", "default"],
  ]) {
    const runBroken = spawnSync(
      process.execPath,
      [join(brokenDist, "scripts", "install-skills.mjs"), ...cliArgs, "--copy"],
      { encoding: "utf8", env: confirmGuardEnv },
    );
    expect(
      runBroken.status !== 0,
      `broken distribution with ${cliArgs.join(" ")} should exit non-zero, got ${runBroken.status}`,
    );
  }

  const managerHelp = spawnSync(process.execPath, [join(scriptsDir, "skill-manager.mjs"), "--help"], { encoding: "utf8" });
  expect(managerHelp.status === 0 && managerHelp.stdout.includes("--port"), `skill-manager.mjs --help failed: ${managerHelp.status}`);
  const managerBadPort = spawnSync(process.execPath, [join(scriptsDir, "skill-manager.mjs"), "--port"], { encoding: "utf8" });
  expect(managerBadPort.status === 2, `skill-manager.mjs --port (missing value) should exit 2, got ${managerBadPort.status}`);

  if (process.platform === "win32") {
    const cmdPath = join(scriptsDir, "..", "install-skills.cmd");
    const callerCmd = join(root, "caller-check.cmd");
    writeFileSync(
      callerCmd,
      "@echo off\r\nset status=KEEP_PARENT_STATUS\r\ncall \"%~1\" --list\r\nif errorlevel 1 exit /b 1\r\necho PARENT_STATUS=%status%\r\n",
      "utf8",
    );
    const cmdList = spawnSync("cmd.exe", ["/c", callerCmd, cmdPath], {
      encoding: "utf8",
      timeout: 10000,
    });
    expect(
      cmdList.status === 0 &&
        cmdList.stdout.includes("default") &&
        cmdList.stdout.includes("PARENT_STATUS=KEEP_PARENT_STATUS"),
      `install-skills.cmd --list failed or leaked %status%: ${cmdList.status} ${cmdList.stderr || cmdList.stdout}`,
    );
  }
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
