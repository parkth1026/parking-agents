#!/usr/bin/env node
/**
 * Deterministic zero-dependency regression suite for `skills/pub/manage-skills`.
 * Isolates all runs inside temporary `PARKING_AGENTS_HOME` directories and never
 * touches the operator's real `~/.agents/skills`, `~/.claude/skills`, or `~/.parking-agents`.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { AGENTS, SKILL_LOCATIONS } from "../../../scripts/agent-registry.mjs";
import { EVAL_GATE_FILES } from "../../../scripts/run-evals.mjs";
import { validateSkill } from "../../workflow/parking-skill-creator/scripts/quick-validate.mjs";

const skillDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(skillDir, "../../..");
const repoBridgePath = join(skillDir, "scripts", "pskills-bridge.mjs");
const repoPskillsPath = join(repoRoot, "scripts", "pskills.mjs");
const repoInstallSkillsPath = join(repoRoot, "scripts", "install-skills.mjs");

function stripPskillsFromPath(rawPath = process.env.PATH ?? process.env.Path ?? "") {
  const candidates = process.platform === "win32"
    ? ["pskills.exe", "pskills.cmd", "pskills.bat", "pskills"]
    : ["pskills"];
  return String(rawPath)
    .split(delimiter)
    .filter(Boolean)
    .filter((dir) => !candidates.some((bin) => existsSync(join(dir, bin))))
    .join(delimiter);
}

function makeIsolatedEnv(homeDir, extra = {}) {
  const cleanPath = stripPskillsFromPath();
  const env = {
    ...process.env,
    USERPROFILE: homeDir,
    HOME: homeDir,
    PARKING_AGENTS_HOME: homeDir,
    PARKING_AGENTS_BACKUP_DIR: join(homeDir, ".parking-agents", "backups"),
    APPDATA: join(homeDir, "AppData", "Roaming"),
    LOCALAPPDATA: join(homeDir, "AppData", "Local"),
    XDG_CONFIG_HOME: "",
    PSKILLS_CLI_PATH: "",
    PATH: cleanPath,
    Path: cleanPath,
  };
  for (const loc of SKILL_LOCATIONS) {
    for (const k of [...(loc.root?.envVars ?? []), ...(loc.root?.envFileVars ?? [])]) env[k] = "";
  }
  for (const agent of AGENTS) {
    for (const k of [...(agent.configRoot?.envVars ?? []), ...(agent.configRoot?.envFileVars ?? [])]) env[k] = "";
  }
  return { ...env, ...extra };
}

function runNode(scriptPath, args, { env, cwd = repoRoot, timeout = 20000 } = {}) {
  return spawnSync(process.execPath, [scriptPath, ...args], {
    cwd,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout,
    windowsHide: true,
  });
}

async function testBridgeResolutionAndFourWorkflows() {
  const sandbox = mkdtempSync(join(tmpdir(), "manage-skills-slice1-"));
  try {
    // 1. Repo-tree invocation resolves `../../../../scripts/pskills.mjs` with zero locator and no PATH `pskills`
    const repoHome = join(sandbox, "repo-home");
    mkdirSync(join(repoHome, ".codex"), { recursive: true });
    const repoEnv = makeIsolatedEnv(repoHome);

    const repoDoc = runNode(repoBridgePath, ["doctor", "--json"], { env: repoEnv, cwd: repoHome });
    assert.equal(repoDoc.status, 0, `repo bridge doctor failed: ${repoDoc.stderr || repoDoc.stdout}`);
    const repoDocJson = JSON.parse(repoDoc.stdout);
    assert.equal(repoDocJson.schemaVersion, 1);
    assert.equal(repoDocJson.healthy, true);

    // 2. Installed copy WITHOUT locator, WITHOUT PSKILLS_CLI_PATH, WITHOUT PATH `pskills` -> structured error
    const noLocatorHome = join(sandbox, "no-locator-home");
    const unlinkedBridge = join(noLocatorHome, ".agents", "skills", "manage-skills", "scripts", "pskills-bridge.mjs");
    mkdirSync(dirname(unlinkedBridge), { recursive: true });
    copyFileSync(repoBridgePath, unlinkedBridge);

    const emptyPathEnv = makeIsolatedEnv(noLocatorHome, { PATH: "", Path: "" });
    const missingJsonRes = runNode(unlinkedBridge, ["doctor", "--json"], {
      env: emptyPathEnv,
      cwd: noLocatorHome,
    });
    assert.notEqual(missingJsonRes.status, 0, "installed bridge without locator or PATH must exit non-zero");
    const missingPayload = JSON.parse(missingJsonRes.stdout);
    assert.equal(missingPayload.ok, false);
    assert.match(String(missingPayload.error ?? "") + String(missingPayload.hint ?? ""), /install-skills\.(cmd|command)/);

    const missingTextRes = runNode(unlinkedBridge, ["doctor"], {
      env: emptyPathEnv,
      cwd: noLocatorHome,
    });
    assert.notEqual(missingTextRes.status, 0);
    assert.match(missingTextRes.stderr, /install-skills\.(cmd|command)/);

    // 3. Explicit PSKILLS_CLI_PATH (Priority 1) works from installed copy even without locator
    const envOverrideRes = runNode(unlinkedBridge, ["list", "--set", "default", "--json"], {
      env: makeIsolatedEnv(noLocatorHome, { PSKILLS_CLI_PATH: repoPskillsPath, PATH: "", Path: "" }),
      cwd: noLocatorHome,
    });
    assert.equal(envOverrideRes.status, 0, envOverrideRes.stderr || envOverrideRes.stdout);
    assert.equal(JSON.parse(envOverrideRes.stdout).set, "default");

    // 4. PATH `pskills` shim (Priority 4) works when locator is absent
    const fakeBinDir = join(sandbox, "fake-bin");
    mkdirSync(fakeBinDir, { recursive: true });
    if (process.platform === "win32") {
      writeFileSync(
        join(fakeBinDir, "pskills.cmd"),
        `@echo off\r\n"${process.execPath}" "${repoPskillsPath}" %*\r\n`,
        "utf8",
      );
    } else {
      const posixShim = join(fakeBinDir, "pskills");
      writeFileSync(posixShim, `#!/usr/bin/env sh\nexec "${process.execPath}" "${repoPskillsPath}" "$@"\n`, "utf8");
      chmodSync(posixShim, 0o755);
    }
    const pathFallbackRes = runNode(unlinkedBridge, ["--version", "--json"], {
      env: makeIsolatedEnv(noLocatorHome, { PATH: fakeBinDir, Path: fakeBinDir }),
      cwd: noLocatorHome,
    });
    assert.equal(pathFallbackRes.status, 0, pathFallbackRes.stderr || pathFallbackRes.stdout);
    assert.equal(JSON.parse(pathFallbackRes.stdout).name, "parking-skills");

    // 4b. Claude P3-4 regression: .cmd wrapper on Windows MUST reject shell metacharacters (/[&|<>^%\r\n\0]/)
    //     and NEVER pass unescaped user args to cmd.exe via shell:true!
    const winCmdBinDir = join(sandbox, "win-cmd-only-bin");
    mkdirSync(winCmdBinDir, { recursive: true });
    writeFileSync(join(winCmdBinDir, "pskills.cmd"), "@echo off\r\necho OK\r\n", "utf8");
    const canaryFile = join(sandbox, "cmd-injection-canary.txt");
    const { main: bridgeMain } = await import(pathToFileURL(unlinkedBridge).href);
    for (const payload of [
      `foo&echo PWNED>"${canaryFile}"`,
      "foo|calc",
      "foo>out",
      "foo<in",
      "foo^bar",
      "foo%PATH%",
      "foo\nbar",
    ]) {
      const code = bridgeMain(["install", "--skills", payload, "--json"], {
        env: makeIsolatedEnv(noLocatorHome, { PATH: winCmdBinDir, Path: winCmdBinDir }),
        platform: "win32",
      });
      assert.notEqual(code, 0, `bridge must reject Windows cmd metacharacter payload: ${JSON.stringify(payload)}`);
    }
    if (process.platform === "win32") {
      const subRes = runNode(
        unlinkedBridge,
        ["install", "--skills", `foo&echo PWNED>"${canaryFile}"`, "--json"],
        {
          env: makeIsolatedEnv(noLocatorHome, { PATH: winCmdBinDir, Path: winCmdBinDir }),
          cwd: noLocatorHome,
        },
      );
      assert.notEqual(subRes.status, 0);
    }
    assert.equal(existsSync(canaryFile), false, "Windows .cmd metacharacter payload must never execute in cmd.exe");

    // 5. Real copy-install of `manage-skills` via `install-skills.mjs` into isolatedHome writes
    //    `~/.agents/skills/manage-skills/` + `~/.parking-agents/cli-locator.json` (Priority 3)!
    const isolatedHome = join(sandbox, "isolated-home");
    mkdirSync(join(isolatedHome, ".codex"), { recursive: true });
    mkdirSync(join(isolatedHome, ".zcode"), { recursive: true });
    mkdirSync(join(isolatedHome, ".claude"), { recursive: true });
    const isoEnv = makeIsolatedEnv(isolatedHome);
    const bootstrapInstall = runNode(
      repoInstallSkillsPath,
      ["--agents", "codex", "--skills", "manage-skills"],
      { env: isoEnv, cwd: repoRoot },
    );
    assert.equal(bootstrapInstall.status, 0, bootstrapInstall.stderr || bootstrapInstall.stdout);

    const installedBridge = join(isolatedHome, ".agents", "skills", "manage-skills", "scripts", "pskills-bridge.mjs");
    assert.equal(existsSync(installedBridge), true, "manage-skills copy must carry scripts/pskills-bridge.mjs");
    assert.equal(
      existsSync(join(isolatedHome, ".agents", "skills", "manage-skills", ".skill-receipt.json")),
      true,
      "installed manage-skills must carry .skill-receipt.json",
    );

    const locatorFile = join(isolatedHome, ".parking-agents", "cli-locator.json");
    assert.equal(existsSync(locatorFile), true, "install-skills.mjs must record .parking-agents/cli-locator.json");
    const locator = JSON.parse(readFileSync(locatorFile, "utf8"));
    assert.equal(locator.schemaVersion, 1);
    assert.equal(resolve(locator.repoRoot), repoRoot);
    assert.equal(resolve(locator.cliPath), repoPskillsPath);
    assert.ok(typeof locator.updatedAt === "string" && locator.updatedAt.length > 0);

    const whichRes = runNode(installedBridge, ["--resolve-cli", "--json"], { env: isoEnv, cwd: isolatedHome });
    assert.equal(whichRes.status, 0, whichRes.stderr || whichRes.stdout);
    assert.equal(JSON.parse(whichRes.stdout).source, "cli-locator");

    // Execute all 4 core workflows via the installed copy `pskills-bridge.mjs` (with NO `pskills` on PATH):
    // Workflow A: `doctor --json`
    const doc1 = runNode(installedBridge, ["doctor", "--json"], { env: isoEnv, cwd: isolatedHome });
    assert.equal(doc1.status, 0, doc1.stderr || doc1.stdout);
    assert.equal(JSON.parse(doc1.stdout).healthy, true);

    // Workflow B: Routed `install --dry-run --json` + `install --json` (physical deduplication codex+zcode -> shared, claude -> claude)
    const dryInstall = runNode(
      installedBridge,
      ["install", "--agents", "codex,zcode,claude", "--skills", "story-workflow,simplify", "--dry-run", "--json"],
      { env: isoEnv, cwd: isolatedHome },
    );
    assert.equal(dryInstall.status, 0, dryInstall.stderr || dryInstall.stdout);
    const dryInstallJson = JSON.parse(dryInstall.stdout);
    assert.equal(dryInstallJson.dryRun, true);
    assert.equal(dryInstallJson.targets.length, 2, "codex + zcode must deduplicate to shared alongside claude");
    for (const t of dryInstallJson.targets) {
      const rel = relative(isolatedHome, t.path);
      assert.ok(!isAbsolute(rel) && !rel.startsWith(".."), `target escaped sandbox: ${t.path}`);
    }
    assert.equal(existsSync(join(isolatedHome, ".agents", "skills", "story-workflow")), false);
    assert.equal(existsSync(join(isolatedHome, ".claude", "skills", "story-workflow")), false);

    const applyInstall = runNode(
      installedBridge,
      ["install", "--agents", "codex,zcode,claude", "--skills", "story-workflow,simplify", "--json"],
      { env: isoEnv, cwd: isolatedHome },
    );
    assert.equal(applyInstall.status, 0, applyInstall.stderr || applyInstall.stdout);
    const applyInstallJson = JSON.parse(applyInstall.stdout);
    assert.equal(applyInstallJson.ok, true);
    assert.equal(applyInstallJson.dryRun, false);
    assert.equal(
      existsSync(join(isolatedHome, ".agents", "skills", "story-workflow", ".skill-receipt.json")),
      true,
    );
    assert.equal(
      existsSync(join(isolatedHome, ".claude", "skills", "story-workflow", ".skill-receipt.json")),
      true,
    );

    // Workflow C: `adopt --dry-run --json` + `adopt --json` (foreign symlink + unmanaged directory)
    const externalSkillSrc = join(sandbox, "external-skill-src");
    mkdirSync(externalSkillSrc, { recursive: true });
    const extMd = "---\nname: ext-linked-skill\ndescription: External linked skill\n---\n# Ext\n";
    writeFileSync(join(externalSkillSrc, "SKILL.md"), extMd, "utf8");
    symlinkSync(
      externalSkillSrc,
      join(isolatedHome, ".agents", "skills", "ext-linked-skill"),
      process.platform === "win32" ? "junction" : "dir",
    );
    const unmanagedDir = join(isolatedHome, ".claude", "skills", "handcrafted-local");
    mkdirSync(unmanagedDir, { recursive: true });
    writeFileSync(
      join(unmanagedDir, "SKILL.md"),
      "---\nname: handcrafted-local\ndescription: Handcrafted local skill\n---\n# Local\n",
      "utf8",
    );

    const dryAdopt = runNode(
      installedBridge,
      ["adopt", "--skills", "ext-linked-skill,handcrafted-local", "--dry-run", "--json"],
      { env: isoEnv, cwd: isolatedHome },
    );
    assert.equal(dryAdopt.status, 0, dryAdopt.stderr || dryAdopt.stdout);
    const dryAdoptJson = JSON.parse(dryAdopt.stdout);
    assert.equal(dryAdoptJson.ok, true);
    assert.equal(dryAdoptJson.dryRun, true);
    assert.equal(
      existsSync(join(isolatedHome, ".agents", "skills", "ext-linked-skill", ".skill-receipt.json")),
      false,
      "adopt --dry-run must not mutate disk",
    );

    const applyAdopt = runNode(
      installedBridge,
      ["adopt", "--skills", "ext-linked-skill,handcrafted-local", "--json"],
      { env: isoEnv, cwd: isolatedHome },
    );
    assert.equal(applyAdopt.status, 0, applyAdopt.stderr || applyAdopt.stdout);
    assert.equal(JSON.parse(applyAdopt.stdout).ok, true);
    assert.equal(existsSync(join(externalSkillSrc, ".skill-receipt.json")), false, "external link source untouched");
    assert.equal(readFileSync(join(externalSkillSrc, "SKILL.md"), "utf8"), extMd);

    // Post-adopt `doctor --json` via installed bridge is 100% healthy!
    const healthyDoc = runNode(installedBridge, ["doctor", "--json"], { env: isoEnv, cwd: isolatedHome });
    assert.equal(healthyDoc.status, 0, healthyDoc.stderr || healthyDoc.stdout);
    assert.equal(JSON.parse(healthyDoc.stdout).healthy, true);

    // Workflow D: `remove --dry-run --json` + `remove --json` (preserves locally modified & adopted skills)
    writeFileSync(join(isolatedHome, ".agents", "skills", "simplify", "SKILL.md"), "local drift modification\n", "utf8");

    const dryRemove = runNode(
      installedBridge,
      ["remove", "--skills", "story-workflow,simplify", "--dry-run", "--json"],
      { env: isoEnv, cwd: isolatedHome },
    );
    assert.equal(dryRemove.status, 0, dryRemove.stderr || dryRemove.stdout);
    assert.equal(
      existsSync(join(isolatedHome, ".agents", "skills", "story-workflow", "SKILL.md")),
      true,
      "remove --dry-run must not delete managed copy",
    );

    const applyRemove = runNode(
      installedBridge,
      ["remove", "--skills", "story-workflow,simplify", "--json"],
      { env: isoEnv, cwd: isolatedHome },
    );
    assert.equal(applyRemove.status, 0, applyRemove.stderr || applyRemove.stdout);
    const applyRemoveJson = JSON.parse(applyRemove.stdout);
    assert.equal(applyRemoveJson.ok, true);
    assert.equal(existsSync(join(isolatedHome, ".agents", "skills", "story-workflow")), false);
    assert.equal(existsSync(join(isolatedHome, ".claude", "skills", "story-workflow")), false);
    // Locally modified (`local-changed`) copy in shared is protected & skipped, while clean copy in claude was removed!
    assert.equal(existsSync(join(isolatedHome, ".agents", "skills", "simplify", "SKILL.md")), true);
    assert.equal(existsSync(join(isolatedHome, ".claude", "skills", "simplify")), false);
    // Adopted & manage-skills copies remain intact
    assert.equal(existsSync(join(isolatedHome, ".agents", "skills", "ext-linked-skill", "SKILL.md")), true);
    assert.equal(existsSync(join(isolatedHome, ".agents", "skills", "manage-skills", "SKILL.md")), true);

    // Also verify `pskills.mjs` directly refreshes `cli-locator.json` when deleted
    rmSync(locatorFile, { force: true });
    const statusRefresh = runNode(repoPskillsPath, ["status", "--json"], { env: isoEnv, cwd: repoRoot });
    assert.equal(statusRefresh.status, 0, statusRefresh.stderr || statusRefresh.stdout);
    assert.equal(existsSync(locatorFile), true, "pskills.mjs status must refresh .parking-agents/cli-locator.json");
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
}

const DENIED_TOOL_NAMES = [
  "read_file",
  "create_file",
  "replace_string_in_file",
  "multi_replace_string_in_file",
  "run_in_terminal",
  "grep_search",
  "file_search",
  "list_dir",
  "manage_todo_list",
  "runSubagent",
  "vscode_askQuestions",
  "fetch_webpage",
  "get_errors",
  "TodoWrite",
  "TodoRead",
  "MultiEdit",
  "subagent_type",
  "Agent tool",
  "Task tool",
  "Skill tool",
  "AskUserQuestion",
  "WebFetch",
  "WebSearch",
  "read_many_files",
  "run_shell_command",
  "list_directory",
  "google_web_search",
  "activate_skill",
  "invoke_agent",
  "write_todos",
  "spawn_agent",
  "invoke_subagent",
  "apply_patch",
  "todowrite",
  "webfetch",
  "write_to_file",
  "replace_file_content",
];

function collectMarkdown(dir) {
  const out = [];
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, ent.name);
    if (ent.isDirectory()) out.push(...collectMarkdown(p));
    else if (ent.name.endsWith(".md")) out.push(p);
  }
  return out;
}

function testSkillAssetsQualityGatesAndCatalog() {
  // 1. quick-validate frontmatter, trigger mode, broken links, path-gate & bilingual inflation
  const val = validateSkill(skillDir);
  assert.equal(val.valid, true, `quick-validate failed: ${(val.errors ?? []).join("; ")}`);
  assert.equal(val.summary?.name, "manage-skills");
  assert.equal(val.summary?.triggerMode?.mode, "语境触发");
  assert.deepEqual(val.warnings ?? [], [], `unexpected quick-validate warnings: ${(val.warnings ?? []).join("; ")}`);

  // 2. Zero harness-specific tool names across all markdown files
  const mdFiles = collectMarkdown(skillDir);
  assert.ok(mdFiles.length >= 2, "expected SKILL.md and references/design.md");
  for (const mdFile of mdFiles) {
    const body = readFileSync(mdFile, "utf8").replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "");
    for (const tool of DENIED_TOOL_NAMES) {
      const escaped = tool.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`(^|[^\\w-])${escaped}([^\\w-]|$)`);
      assert.equal(re.test(body), false, `${relative(skillDir, mdFile)} must not name tool '${tool}'`);
    }
  }

  // 3. SKILL.md operational two-phase contract & direct filesystem mutation prohibition
  const skillMd = readFileSync(join(skillDir, "SKILL.md"), "utf8");
  for (const requiredToken of [
    "scripts/pskills-bridge.mjs",
    "--json",
    "--dry-run",
    "doctor --json",
    "status --json",
    "list",
    "adopt",
    "~/.agents/skills",
    "local-changed",
    "preservedUserFiles",
    "foreign",
    ".skill-receipt.json",
    "ln -s",
    "mklink",
    "Junction",
    "SymbolicLink",
    "cp -r",
    "rm -rf",
  ]) {
    assert.ok(skillMd.includes(requiredToken), `SKILL.md missing required operational token: ${requiredToken}`);
  }

  // 4. agents/openai.yaml
  const yamlPath = join(skillDir, "agents", "openai.yaml");
  assert.equal(existsSync(yamlPath), true, "missing agents/openai.yaml");
  const yamlText = readFileSync(yamlPath, "utf8");
  assert.match(yamlText, /display_name:\s*"manage-skills"/);
  assert.match(yamlText, /short_description:\s*"[^"]*[\u4e00-\u9fff][^"]*"/);
  assert.match(yamlText, /default_prompt:\s*"[^"]*\$manage-skills[^"]*"/);
  assert.match(yamlText, /allow_implicit_invocation:\s*true/);

  // 5. references/design.md with AC-1..AC-5
  const designPath = join(skillDir, "references", "design.md");
  assert.equal(existsSync(designPath), true, "missing references/design.md");
  const designText = readFileSync(designPath, "utf8");
  assert.match(designText, /触发模式[:：]\s*语境触发/);
  for (const ac of ["AC-1", "AC-2", "AC-3", "AC-4", "AC-5"]) {
    assert.ok(designText.includes(ac), `references/design.md missing ${ac}`);
  }

  // 6. Five-piece evaluation gate files
  for (const file of EVAL_GATE_FILES) {
    assert.equal(existsSync(join(skillDir, file)), true, `missing eval gate file: ${file}`);
  }

  const triggerEvals = JSON.parse(readFileSync(join(skillDir, "trigger-evals.json"), "utf8"));
  assert.equal(triggerEvals.skill, "manage-skills");
  assert.equal(Array.isArray(triggerEvals.queries) && triggerEvals.queries.length, 20);
  const posQueries = triggerEvals.queries.filter((q) => q.should_trigger === true);
  const negQueries = triggerEvals.queries.filter((q) => q.should_trigger === false);
  assert.equal(posQueries.length, 10, "trigger-evals.json should contain 10 positive queries");
  assert.equal(negQueries.length, 10, "trigger-evals.json should contain 10 negative near-miss queries");

  const outputEvals = JSON.parse(readFileSync(join(skillDir, "output-evals.json"), "utf8"));
  assert.equal(outputEvals.skill, "manage-skills");
  assert.equal(Array.isArray(outputEvals.evals) && outputEvals.evals.length, 3);
  for (const ev of outputEvals.evals) {
    assert.ok(typeof ev.name === "string" && ev.name.length > 0);
    assert.ok(typeof ev.prompt === "string" && ev.prompt.length > 20);
    assert.ok(Array.isArray(ev.assertions) && ev.assertions.length >= 3);
    for (const a of ev.assertions) {
      assert.match(String(a.ac), /^AC-[1-5]$/);
    }
  }

  const triggerBench = JSON.parse(readFileSync(join(skillDir, "trigger-benchmark.json"), "utf8"));
  assert.equal(triggerBench.skill, "manage-skills");
  assert.equal(
    (triggerBench.split?.train?.length ?? 0) + (triggerBench.split?.test?.length ?? 0),
    20,
    "trigger-benchmark split must cover all 20 queries",
  );
  assert.ok(Array.isArray(triggerBench.rounds) && triggerBench.rounds.length >= 1);

  const historyJson = JSON.parse(readFileSync(join(skillDir, "history.json"), "utf8"));
  assert.equal(historyJson.skill, "manage-skills");
  assert.ok(Array.isArray(historyJson.runs) && historyJson.runs.length >= 1);

  // 7. Catalog registration (`ops` category + overrides.manage-skills with valid SkillIcons preset)
  const catalog = JSON.parse(readFileSync(join(repoRoot, "config", "catalog.json"), "utf8"));
  const opsCat = catalog.categories.find((c) => c.id === "ops");
  assert.ok(opsCat?.skills.includes("manage-skills"), "config/catalog.json ops category must include manage-skills");
  const override = catalog.overrides?.["manage-skills"];
  assert.ok(override && typeof override.summary === "string" && override.summary.length >= 8, "missing catalog summary");
  const skillIconsTsx = readFileSync(
    join(repoRoot, "apps", "skill-manager", "src", "components", "SkillIcons.tsx"),
    "utf8",
  );
  assert.ok(
    typeof override.icon === "string" &&
      (skillIconsTsx.includes(`${override.icon}:`) || skillIconsTsx.includes(`"${override.icon}":`)),
    `catalog icon '${override?.icon}' must exist in SkillIcons.tsx`,
  );
}

async function main() {
  await testBridgeResolutionAndFourWorkflows();
  testSkillAssetsQualityGatesAndCatalog();
  console.log(
    JSON.stringify(
      {
        ok: true,
        suite: "manage-skills",
        checks: [
          "bridge-resolution-and-four-workflows",
          "skill-assets-quality-gates-and-catalog",
        ],
      },
      null,
      2,
    ),
  );
}

main();
