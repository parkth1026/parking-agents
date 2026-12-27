#!/usr/bin/env node
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AGENTS,
  SKILL_LOCATIONS,
  detectAgent,
  findAgent,
  resolveConfigRoot,
  resolveInstructionPath,
  resolveLocationInfo,
  resolveLocationPath,
} from "../../scripts/agent-registry.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const pskillsPath = join(repoRoot, "scripts", "pskills.mjs");

function makeIsolatedEnv(homeDir, extra = {}) {
  const env = {
    ...process.env,
    USERPROFILE: homeDir,
    HOME: homeDir,
    PARKING_AGENTS_HOME: homeDir,
    PARKING_AGENTS_BACKUP_DIR: join(homeDir, ".parking-agents", "backups"),
    APPDATA: join(homeDir, "AppData", "Roaming"),
    LOCALAPPDATA: join(homeDir, "AppData", "Local"),
    XDG_CONFIG_HOME: "",
  };
  for (const loc of SKILL_LOCATIONS) {
    for (const k of [...(loc.root?.envVars ?? []), ...(loc.root?.envFileVars ?? [])]) env[k] = "";
  }
  for (const agent of AGENTS) {
    for (const k of [...(agent.configRoot?.envVars ?? []), ...(agent.configRoot?.envFileVars ?? [])]) env[k] = "";
  }
  return { ...env, ...extra };
}

function runPskills(args, { env, cwd = repoRoot, timeout = 15000 } = {}) {
  return spawnSync(process.execPath, [pskillsPath, ...args], {
    cwd,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout,
    windowsHide: true,
  });
}

function spawnWithOpenStdin(command, args, { cwd = repoRoot, env = process.env, timeoutMs = 4000 } = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    const stdoutChunks = [];
    const stderrChunks = [];
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.stdin.end();
      } catch {}
      try {
        child.kill();
      } catch {}
    }, timeoutMs);

    child.stdout.on("data", (chunk) => stdoutChunks.push(chunk));
    child.stderr.on("data", (chunk) => stderrChunks.push(chunk));
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      resolvePromise({
        status: code,
        signal,
        timedOut,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
      });
    });
  });
}

test("AC-1: Windows .cmd launchers do not pause or block when invoked with arguments", { skip: process.platform !== "win32" }, async () => {
  const cases = [
    { file: "manage-skills.cmd", args: ["--unknown-flag"], expectedStatus: 2 },
    { file: "install-skills.cmd", args: ["--list"], expectedStatus: 0 },
    { file: "uninstall-skills.cmd", args: ["--unknown-flag"], expectedStatus: 2 },
  ];

  for (const c of cases) {
    const cmdPath = join(repoRoot, c.file);

    // 1. Closed stdin (stdio: ["ignore", "pipe", "pipe"], timeout 10s): must not run `pause` or print key-wait prompt
    const closedRes = spawnSync("cmd.exe", ["/d", "/c", cmdPath, ...c.args], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 10000,
      windowsHide: true,
    });
    assert.equal(closedRes.error, undefined, `${c.file} with closed stdin errored: ${closedRes.error?.message}`);
    assert.equal(closedRes.status, c.expectedStatus, `${c.file} ${c.args.join(" ")} exit code mismatch`);
    const combinedClosed = `${closedRes.stdout ?? ""}\n${closedRes.stderr ?? ""}`;
    assert.doesNotMatch(
      combinedClosed,
      /Press any key to continue|请按任意键继续/i,
      `${c.file} ${c.args.join(" ")} emitted a pause prompt when called with arguments`,
    );

    // 2. Open stdin pipe (simulates interactive terminal without keypress): must exit immediately without hanging on pause
    const openRes = await spawnWithOpenStdin("cmd.exe", ["/d", "/c", cmdPath, ...c.args], { timeoutMs: 4000 });
    assert.equal(
      openRes.timedOut,
      false,
      `${c.file} ${c.args.join(" ")} hung waiting on stdin (unconditional pause)`,
    );
    assert.equal(openRes.status, c.expectedStatus, `${c.file} ${c.args.join(" ")} open-stdin exit code mismatch`);
  }
});

test("AC-1: macOS .command launchers gate all read prompts on zero arguments", () => {
  const launchers = ["install-skills.command", "uninstall-skills.command", "manage-skills.command"];

  for (const name of launchers) {
    const content = readFileSync(join(repoRoot, name), "utf8");
    const lines = content.split(/\r?\n/);

    // Every `read` invocation must live inside an `if ... [ $# -eq 0 ]` block
    let inZeroArgGuard = false;
    let readCount = 0;
    for (let i = 0; i < lines.length; i += 1) {
      const trimmed = lines[i].trim();
      if (/^if\b.*\[\s*\$#\s*-eq\s*0\s*\]/.test(trimmed)) {
        inZeroArgGuard = true;
      } else if (trimmed === "fi") {
        inZeroArgGuard = false;
      } else if (/^read\b/.test(trimmed)) {
        readCount += 1;
        assert.equal(
          inZeroArgGuard,
          true,
          `${name}:${i + 1} has unguarded '${trimmed}' outside '[ $# -eq 0 ]'`,
        );
      }
    }
    assert.ok(readCount >= 2, `${name} should retain zero-arg double-click read guards`);
    assert.match(content, /exit "\$status"\s*$/, `${name} must propagate exit "$status"`);
  }
});

test("#288 POSIX .command launchers run directly and propagate exit codes", { skip: process.platform === "win32" }, async t => {
  const home = mkdtempSync(join(tmpdir(), "pskills launch "));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const options = { cwd: home, env: makeIsolatedEnv(home) };
  for (const [file, arg, status] of [
    ["manage-skills.command", "--unknown-flag", 2],
    ["install-skills.command", "--list", 0],
    ["uninstall-skills.command", "--unknown-flag", 2],
  ]) {
    const script = join(repoRoot, file);
    const closed = spawnSync(script, [arg], {
      ...options, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 10000,
    });
    assert.ifError(closed.error);
    assert.equal(closed.status, status, `${file}: ${closed.stderr}`);
    assert.doesNotMatch(`${closed.stdout}\n${closed.stderr}`, /Press any key to close/i);

    const open = await spawnWithOpenStdin(script, [arg], options);
    assert.equal(open.timedOut, false, `${file} hung on open stdin`);
    assert.equal(open.status, status, `${file}: ${open.stderr}`);
  }
});

test("AC-2: package.json registers bin entries for pskills and parking-skills", () => {
  const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
  assert.equal(pkg.bin?.pskills, "./scripts/pskills.mjs");
  assert.equal(pkg.bin?.["parking-skills"], "./scripts/pskills.mjs");
  assert.equal(existsSync(pskillsPath), true, "scripts/pskills.mjs must exist on disk");
});

test("AC-2: pskills --version, --help, list, install, status, remove, ui, and non-TTY zero-hang safety", async () => {
  const sandboxRoot = mkdtempSync(join(tmpdir(), "pskills-ac2-"));
  const fakeHome = join(sandboxRoot, "home");
  mkdirSync(join(fakeHome, ".codex"), { recursive: true });
  mkdirSync(join(fakeHome, ".claude"), { recursive: true });
  const env = makeIsolatedEnv(fakeHome);

  try {
    // 1. --version / -v and --help / -h
    const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
    const verRes = runPskills(["--version"], { env });
    assert.equal(verRes.status, 0, verRes.stderr);
    assert.ok(verRes.stdout.includes(pkg.version), `expected version ${pkg.version}, got: ${verRes.stdout}`);

    const helpRes = runPskills(["--help"], { env });
    assert.equal(helpRes.status, 0, helpRes.stderr);
    for (const verb of ["install", "remove", "status", "doctor", "list", "ui"]) {
      assert.ok(helpRes.stdout.includes(verb), `--help output missing verb '${verb}'`);
    }

    // 2. list --json (and --set default)
    const listRes = runPskills(["list", "--set", "default", "--json"], { env });
    assert.equal(listRes.status, 0, listRes.stderr);
    const listJson = JSON.parse(listRes.stdout);
    assert.equal(listJson.schemaVersion, 1);
    assert.equal(listJson.set, "default");
    assert.ok(Array.isArray(listJson.skills) && listJson.skills.length > 10);
    assert.ok(listJson.skills.some((s) => s.name === "story-workflow"));
    assert.equal(
      listJson.skills.some((s) => s.category === "deprecated" || s.category === "in-progress"),
      false,
      "default set must exclude deprecated and in-progress skills",
    );

    // 3. install --dry-run --json (zero disk mutation)
    const dryInstall = runPskills(
      ["install", "--agents", "codex,claude", "--skills", "story-workflow", "--dry-run", "--json"],
      { env },
    );
    assert.equal(dryInstall.status, 0, dryInstall.stderr);
    const dryJson = JSON.parse(dryInstall.stdout);
    assert.equal(dryJson.schemaVersion, 1);
    assert.equal(dryJson.ok, true);
    assert.equal(dryJson.dryRun, true);
    assert.equal(dryJson.targets.length, 2, "codex (shared) + claude (own) should derive 2 physical targets");
    for (const t of dryJson.targets) {
      const rel = relative(fakeHome, t.path);
      assert.ok(!isAbsolute(rel) && !rel.startsWith(".."), `target escaped sandbox: ${t.path}`);
    }
    assert.equal(existsSync(join(fakeHome, ".agents", "skills", "story-workflow")), false);
    assert.equal(existsSync(join(fakeHome, ".claude", "skills", "story-workflow")), false);

    // 4. install --agents codex --skills story-workflow --json (real copy install)
    const realInstall = runPskills(
      ["install", "--agents", "codex", "--skills", "story-workflow", "--copy", "--json"],
      { env },
    );
    assert.equal(realInstall.status, 0, realInstall.stderr);
    const installJson = JSON.parse(realInstall.stdout);
    assert.equal(installJson.ok, true);
    assert.equal(installJson.dryRun, false);
    assert.deepEqual(installJson.targets[0].created, ["story-workflow"]);
    assert.equal(existsSync(join(fakeHome, ".agents", "skills", "story-workflow", ".skill-receipt.json")), true);

    // 5. status --json (and filtering by --agents / --skills)
    const statusRes = runPskills(["status", "--agents", "codex", "--skills", "story-workflow", "--json"], { env });
    assert.equal(statusRes.status, 0, statusRes.stderr);
    const statusJson = JSON.parse(statusRes.stdout);
    assert.equal(statusJson.schemaVersion, 1);
    assert.ok(statusJson.agents.some((a) => a.id === "codex" && a.detected === true));
    const sharedLoc = statusJson.locations.find((l) => l.locationIds.includes("shared"));
    assert.ok(sharedLoc, "status should include shared location read/written by codex");
    assert.ok(sharedLoc.copies.some((c) => c.name === "story-workflow" && c.state === "synced"));

    // 6. remove (and alias uninstall) --skills story-workflow --json
    const dryRemove = runPskills(["uninstall", "--skills", "story-workflow", "--dry-run", "--json"], { env });
    assert.equal(dryRemove.status, 0, dryRemove.stderr);
    assert.equal(existsSync(join(fakeHome, ".agents", "skills", "story-workflow", "SKILL.md")), true);

    const realRemove = runPskills(["remove", "--skills", "story-workflow", "--json"], { env });
    assert.equal(realRemove.status, 0, realRemove.stderr);
    const removeJson = JSON.parse(realRemove.stdout);
    assert.equal(removeJson.ok, true);
    assert.deepEqual(removeJson.targets[0].removed, ["story-workflow"]);
    assert.equal(existsSync(join(fakeHome, ".agents", "skills", "story-workflow")), false);

    // 7. ui subcommand argument forwarding (--help exits 0 without blocking)
    const uiHelp = runPskills(["ui", "--help"], { env });
    assert.equal(uiHelp.status, 0, uiHelp.stderr);
    assert.ok(uiHelp.stdout.includes("--port") && uiHelp.stdout.includes("--no-open"));

    // 8. Non-TTY zero-hang safety: open stdin pipe WITHOUT required mutation args fails fast (exit 2, no hang)
    for (const badInvocation of [[], ["install"], ["remove"], ["uninstall"]]) {
      const openRes = await spawnWithOpenStdin(process.execPath, [pskillsPath, ...badInvocation], {
        env,
        timeoutMs: 3000,
      });
      assert.equal(openRes.timedOut, false, `pskills ${badInvocation.join(" ")} hung on open non-TTY stdin`);
      assert.equal(
        openRes.status,
        2,
        `pskills ${badInvocation.join(" ")} should exit 2 without required args, got ${openRes.status}`,
      );
    }
  } finally {
    rmSync(sandboxRoot, { recursive: true, force: true });
  }
});

function writeSyntheticManagedCopy(targetRoot, { name, source, body, tier = 3, sourceRef = "0914170" }) {
  const dir = join(targetRoot, name);
  mkdirSync(dir, { recursive: true });
  const sha = createHash("sha256").update(Buffer.from(body, "utf8")).digest("hex");
  const art = "sha256:" + createHash("sha256").update(`SKILL.md\0${sha}\n`, "utf8").digest("hex");
  writeFileSync(join(dir, "SKILL.md"), body, "utf8");
  writeFileSync(
    join(dir, ".skill-receipt.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        installer: "parking-agents/skill-install-copy",
        name,
        tier,
        source,
        sourceRef,
        target: { root: targetRoot, host: null },
        hashes: { upstream: null, rules: null, artifact: art },
        files: [{ path: "SKILL.md", size: Buffer.byteLength(body, "utf8"), sha256: sha }],
        included: [],
        excluded: [],
        installedAt: new Date().toISOString(),
      },
      null,
      2,
    ) + "\n",
    "utf8",
  );
  return dir;
}

test("AC-3: pskills doctor [--json] & exported runDoctor detect all 4 anomaly categories and respect shadowsShared", async () => {
  const sandboxRoot = mkdtempSync(join(tmpdir(), "pskills-ac3-"));
  const cleanHome = join(sandboxRoot, "clean-home");
  const dirtyHome = join(sandboxRoot, "dirty-home");
  mkdirSync(join(cleanHome, ".codex"), { recursive: true });
  mkdirSync(join(cleanHome, ".claude"), { recursive: true });

  try {
    // Part A: Healthy sandbox -> exit 0, healthy: true, 0 anomalies (Claude + Codex standard install is NOT a duplicate)
    const cleanEnv = makeIsolatedEnv(cleanHome);
    const seedClean = runPskills(["install", "--agents", "codex,claude", "--skills", "story-workflow", "--copy", "--json"], {
      env: cleanEnv,
    });
    assert.equal(seedClean.status, 0, seedClean.stderr);
    // Also place same skill in Antigravity private dir (~/.gemini/config/skills) — shadowsShared=true must NOT flag duplicate!
    mkdirSync(join(cleanHome, ".gemini", "config"), { recursive: true });
    const seedAgy = runPskills(["install", "--target", "gemini", "--skills", "story-workflow", "--copy", "--json"], {
      env: cleanEnv,
    });
    assert.equal(seedAgy.status, 0, seedAgy.stderr);

    const cleanDoc = runPskills(["doctor", "--json"], { env: cleanEnv });
    assert.equal(cleanDoc.status, 0, `healthy doctor should exit 0, got ${cleanDoc.status}: ${cleanDoc.stderr}`);
    const cleanReport = JSON.parse(cleanDoc.stdout);
    assert.equal(cleanReport.schemaVersion, 1);
    assert.equal(cleanReport.healthy, true);
    assert.deepEqual(cleanReport.duplicateReads, []);
    assert.deepEqual(cleanReport.foreignEntries, []);
    assert.deepEqual(cleanReport.driftedCopies, []);
    assert.deepEqual(cleanReport.retiredCopies, []);

    // Part B: Dirty sandbox with all 4 anomaly categories
    mkdirSync(join(dirtyHome, ".codex"), { recursive: true });
    mkdirSync(join(dirtyHome, ".claude"), { recursive: true });
    mkdirSync(join(dirtyHome, ".cursor"), { recursive: true }); // Cursor + Claude triggers route-risk AND on-disk duplicate
    const dirtyEnv = makeIsolatedEnv(dirtyHome);

    const sharedSkills = join(dirtyHome, ".agents", "skills");
    const claudeSkills = join(dirtyHome, ".claude", "skills");
    const codexSkills = join(dirtyHome, ".codex", "skills");

    // Seed real managed installs first (all self-developed skills so CLI tests stay decoupled from third-party locks)
    assert.equal(
      runPskills(
        [
          "install",
          "--agents",
          "codex,claude",
          "--skills",
          "story-workflow,ceo-copilot,lixiang-product-grill,b2b-product-review,mindmap",
          "--copy",
          "--json",
        ],
        { env: dirtyEnv },
      ).status,
      0,
    );
    // Also install story-workflow into ~/.codex/skills so Codex has an on-disk duplicate across codex + shared
    assert.equal(
      runPskills(["install", "--target", "codex", "--skills", "story-workflow", "--copy", "--json"], { env: dirtyEnv }).status,
      0,
    );

    // Category 2: foreignEntries — unmanaged dir (no receipt), valid link, broken/dangling link
    const linkType = process.platform === "win32" ? "junction" : "dir";
    const unmanagedDir = join(sharedSkills, "handcrafted-foreign");
    mkdirSync(unmanagedDir, { recursive: true });
    writeFileSync(join(unmanagedDir, "SKILL.md"), "---\nname: handcrafted-foreign\n---\n", "utf8");

    const externalTarget = join(sandboxRoot, "external-valid-skill");
    mkdirSync(externalTarget, { recursive: true });
    writeFileSync(join(externalTarget, "SKILL.md"), "---\nname: linked-valid\n---\n", "utf8");
    symlinkSync(externalTarget, join(sharedSkills, "linked-valid"), linkType);
    symlinkSync(join(sandboxRoot, "missing-link-target"), join(sharedSkills, "linked-broken"), linkType);

    // Category 3: driftedCopies — local-changed, source-changed, both-changed, install-missing, source-mismatch, unavailable
    // (a) local-changed: edit ceo-copilot in sharedSkills
    writeFileSync(join(sharedSkills, "ceo-copilot", "SKILL.md"), "local drift edit\n", "utf8");
    // (b) source-changed: plant lixiang-product-grill in codexSkills with an outdated receipt hash matching local bytes
    const realGrillReceipt = JSON.parse(
      readFileSync(join(sharedSkills, "lixiang-product-grill", ".skill-receipt.json"), "utf8"),
    );
    writeSyntheticManagedCopy(codexSkills, {
      name: "lixiang-product-grill",
      source: realGrillReceipt.source,
      tier: realGrillReceipt.tier,
      body: "---\nname: lixiang-product-grill\n---\noutdated clean copy\n",
    });
    // (c) both-changed: plant b2b-product-review in codexSkills with outdated receipt AND modify local bytes afterwards
    const realB2bReceipt = JSON.parse(
      readFileSync(join(sharedSkills, "b2b-product-review", ".skill-receipt.json"), "utf8"),
    );
    const b2bDir = writeSyntheticManagedCopy(codexSkills, {
      name: "b2b-product-review",
      source: realB2bReceipt.source,
      tier: realB2bReceipt.tier,
      body: "---\nname: b2b-product-review\n---\nold base\n",
    });
    writeFileSync(join(b2bDir, "SKILL.md"), "---\nname: b2b-product-review\n---\nlocal edit on old base\n", "utf8");
    // (d) install-missing: an independent copy in claudeSkills vanishes after its managed install was logged.
    // A single target holds its own copy; the routed install above only left a link here.
    assert.equal(runPskills(["install", "--target", "claude", "--skills", "mindmap", "--copy", "--json"], { env: dirtyEnv }).status, 0);
    assert.equal(lstatSync(join(claudeSkills, "mindmap")).isSymbolicLink(), false);
    rmSync(join(claudeSkills, "mindmap"), { recursive: true, force: true });
    // (e) source-mismatch: plant mindmap in codexSkills with wrong receipt source
    writeSyntheticManagedCopy(codexSkills, {
      name: "mindmap",
      source: "parking-agents:skills/other/wrong-mindmap",
      body: "---\nname: mindmap\n---\n",
    });
    // (f) unavailable: plant unlisted non-retired skill with receipt pointing to non-existent repo skill
    writeSyntheticManagedCopy(codexSkills, {
      name: "ghost-unlisted-skill",
      source: "parking-agents:skills/pub/ghost-unlisted-skill",
      body: "---\nname: ghost-unlisted-skill\n---\n",
    });

    // Category 4: retiredCopies — clean retired (`uu-cli`) and locally-modified retired (`windows-ssh-link`)
    writeSyntheticManagedCopy(sharedSkills, {
      name: "uu-cli",
      source: "parking-agents:skills/pub/uu-cli",
      body: "---\nname: uu-cli\n---\n",
    });
    const retiredSshDir = writeSyntheticManagedCopy(sharedSkills, {
      name: "windows-ssh-link",
      source: "parking-agents:skills/pub/windows-ssh-link",
      body: "---\nname: windows-ssh-link\n---\n",
    });
    writeFileSync(
      join(retiredSshDir, "SKILL.md"),
      "---\nname: windows-ssh-link\n---\nmy local notes on retired windows-ssh-link\n",
      "utf8",
    );

    // Run `pskills doctor --json`
    const docRes = runPskills(["doctor", "--json"], { env: dirtyEnv });
    assert.equal(docRes.status, 1, `anomalous doctor should exit 1, got ${docRes.status}: ${docRes.stderr}`);
    const report = JSON.parse(docRes.stdout);
    assert.equal(report.schemaVersion, 1);
    assert.equal(report.healthy, false);

    // Assert 1: duplicateReads (both route-risk and on-disk)
    assert.ok(
      report.duplicateReads.some(
        (d) =>
          d.kind === "route-risk" &&
          d.agentId === "cursor" &&
          d.locationIds.includes("shared") &&
          d.locationIds.includes("claude"),
      ),
      "expected route-risk for cursor reading shared + claude",
    );
    assert.ok(
      report.duplicateReads.some(
        (d) =>
          d.kind === "on-disk" &&
          d.agentId === "codex" &&
          d.skillName === "story-workflow" &&
          d.locationIds.includes("codex") &&
          d.locationIds.includes("shared"),
      ),
      "expected on-disk duplicate for codex on story-workflow",
    );
    assert.ok(
      report.duplicateReads.some(
        (d) =>
          d.kind === "on-disk" &&
          d.agentId === "cursor" &&
          d.skillName === "story-workflow" &&
          d.locationIds.includes("shared") &&
          d.locationIds.includes("claude"),
      ),
      "expected on-disk duplicate for cursor across shared + claude",
    );

    // Assert 2: foreignEntries (no-receipt dir, valid link, broken link)
    const foreignByName = Object.fromEntries(report.foreignEntries.map((f) => [f.name, f]));
    assert.equal(foreignByName["handcrafted-foreign"]?.entryType, "dir");
    assert.equal(foreignByName["handcrafted-foreign"]?.broken, false);
    assert.equal(foreignByName["linked-valid"]?.entryType, "link");
    assert.equal(foreignByName["linked-valid"]?.broken, false);
    assert.equal(foreignByName["linked-broken"]?.entryType, "link");
    assert.equal(foreignByName["linked-broken"]?.broken, true);

    // Assert 3: driftedCopies (all 6 states)
    const driftedStates = new Set(report.driftedCopies.map((c) => `${c.locationId}:${c.name}:${c.state}`));
    assert.ok(driftedStates.has("shared:ceo-copilot:local-changed"), [...driftedStates].join(", "));
    assert.ok(driftedStates.has("codex:lixiang-product-grill:source-changed"), [...driftedStates].join(", "));
    assert.ok(driftedStates.has("codex:b2b-product-review:both-changed"), [...driftedStates].join(", "));
    assert.ok(driftedStates.has("claude:mindmap:install-missing"), [...driftedStates].join(", "));
    assert.ok(driftedStates.has("codex:mindmap:source-mismatch"), [...driftedStates].join(", "));
    assert.ok(driftedStates.has("codex:ghost-unlisted-skill:unavailable"), [...driftedStates].join(", "));

    // Assert 4: retiredCopies (clean retired & locally-changed retired)
    const retiredByName = Object.fromEntries(report.retiredCopies.map((r) => [r.name, r]));
    assert.equal(retiredByName["uu-cli"]?.state, "retired");
    assert.equal(retiredByName["uu-cli"]?.clean, true);
    assert.equal(retiredByName["windows-ssh-link"]?.state, "local-changed");
    assert.equal(retiredByName["windows-ssh-link"]?.localChanged, true);

    // Human-readable output check + exported callable function check
    const humanDoc = runPskills(["doctor"], { env: dirtyEnv });
    assert.equal(humanDoc.status, 1);
    assert.ok(humanDoc.stdout.includes("story-workflow") && humanDoc.stdout.includes("linked-broken"));

    const mod = await import("../../scripts/pskills.mjs");
    assert.equal(typeof mod.runDoctor, "function", "scripts/pskills.mjs must export runDoctor()");
    const directReport = mod.runDoctor({ home: dirtyHome, env: dirtyEnv });
    assert.equal(directReport.healthy, false);
    assert.equal(directReport.retiredCopies.length, 2);
  } finally {
    rmSync(sandboxRoot, { recursive: true, force: true });
  }
});

test("AC-4: dual-platform (Windows + macOS/POSIX) path resolution, env overrides, and injectable detectAgent signals", () => {
  const sandbox = mkdtempSync(join(tmpdir(), "pskills-ac4-"));
  try {
    // 1. Virtual macOS / POSIX path resolution ($HOME, $XDG_CONFIG_HOME, env overrides) works identically on any OS
    const macHome = "/Users/alice";
    const macXdgEnv = {
      HOME: macHome,
      XDG_CONFIG_HOME: "/Users/alice/Library/Application Support/xdg",
      CLAUDE_CONFIG_DIR: "~/custom-claude",
      OPENCODE_CONFIG_DIR: "",
      OPENCODE_CONFIG: "",
    };
    assert.equal(
      resolveLocationPath("opencode", macHome, { platform: "darwin", env: macXdgEnv }),
      "/Users/alice/Library/Application Support/xdg/opencode/skills",
    );
    assert.equal(
      resolveLocationPath("claude", macHome, { platform: "darwin", env: macXdgEnv }),
      "/Users/alice/custom-claude/skills",
    );
    const opencodeAgent = findAgent("opencode");
    assert.equal(
      resolveInstructionPath(opencodeAgent, opencodeAgent.instructionFiles[0], macHome, {
        platform: "darwin",
        env: macXdgEnv,
      }),
      "/Users/alice/Library/Application Support/xdg/opencode/AGENTS.md",
    );

    // 2. Virtual Windows path resolution (%USERPROFILE%, drive letters, tilde backslash, envFileVars) works on any OS
    const winHome = "D:\\Users\\Alice";
    const winEnv = {
      USERPROFILE: winHome,
      CODEX_HOME: "E:\\CodexWorkspace",
      OPENCODE_CONFIG: "D:\\Users\\Alice\\opencode-custom\\opencode.json",
    };
    assert.equal(
      resolveLocationPath("codex", undefined, { platform: "win32", env: winEnv }),
      "E:\\CodexWorkspace\\skills",
    );
    assert.equal(
      resolveLocationPath("opencode", winHome, { platform: "win32", env: winEnv }),
      "D:\\Users\\Alice\\opencode-custom\\skills",
    );
    assert.equal(
      resolveConfigRoot(findAgent("claude").configRoot, winHome, {
        platform: "win32",
        env: { CLAUDE_CONFIG_DIR: "~\\.claude-alt" },
      }).dir,
      "D:\\Users\\Alice\\.claude-alt",
    );

    // 3. Calibrated Agent entries: Antigravity (.gemini/antigravity & antigravity-cli) and Windsurf (~/.codeium/windsurf/skills)
    const windsurf = findAgent("windsurf");
    assert.ok(windsurf, "windsurf should be registered in AGENTS (from skills@1.10.1 research)");
    assert.equal(windsurf.optIn, true);
    assert.equal(
      resolveLocationInfo("windsurf", macHome, { platform: "darwin", env: { HOME: macHome } }).path,
      "/Users/alice/.codeium/windsurf/skills",
    );

    const agyHome = join(sandbox, "agy-home");
    mkdirSync(join(agyHome, ".gemini", "antigravity-cli"), { recursive: true });
    const agyDet = detectAgent(findAgent("antigravity"), agyHome, {
      platform: "darwin",
      env: { HOME: agyHome },
      appDirs: [],
    });
    assert.equal(agyDet.detected, true, "Antigravity should detect ~/.gemini/antigravity-cli");
    assert.equal(agyDet.signal, "~/.gemini/antigravity-cli");

    // 4. macOS .app detection via injectable { platform: 'darwin', appDirs } (/Applications and ~/Applications)
    const emptyMacHome = join(sandbox, "mac-home");
    const sysApps = join(sandbox, "SystemApplications");
    const userApps = join(emptyMacHome, "Applications");
    mkdirSync(sysApps, { recursive: true });
    mkdirSync(userApps, { recursive: true });
    mkdirSync(join(sysApps, "Cursor.app"), { recursive: true });
    mkdirSync(join(sysApps, "Trae.app"), { recursive: true });
    mkdirSync(join(userApps, "Trae CN.app"), { recursive: true });
    mkdirSync(join(userApps, "ZCode.app"), { recursive: true });
    mkdirSync(join(sysApps, "Windsurf.app"), { recursive: true });

    const macDetectOpts = {
      platform: "darwin",
      env: { HOME: emptyMacHome },
      appDirs: [sysApps, userApps],
    };
    assert.equal(detectAgent(findAgent("cursor"), emptyMacHome, macDetectOpts).detected, true);
    assert.equal(detectAgent(findAgent("trae"), emptyMacHome, macDetectOpts).detected, true);
    assert.equal(detectAgent(findAgent("trae-cn"), emptyMacHome, macDetectOpts).detected, true);
    assert.equal(detectAgent(findAgent("trae-cn"), emptyMacHome, macDetectOpts).signal, "~/Applications/Trae CN.app");
    assert.equal(detectAgent(findAgent("zcode"), emptyMacHome, macDetectOpts).detected, true);
    assert.equal(detectAgent(findAgent("windsurf"), emptyMacHome, macDetectOpts).detected, true);
    // On win32 platform, darwin .app directories must NOT trigger detection
    assert.equal(
      detectAgent(findAgent("cursor"), emptyMacHome, {
        platform: "win32",
        env: {
          USERPROFILE: emptyMacHome,
          APPDATA: join(sandbox, "empty-roaming"),
          LOCALAPPDATA: join(sandbox, "empty-local"),
        },
        appDirs: [sysApps, userApps],
      }).detected,
      false,
    );

    // 5. Windows %APPDATA% / %LOCALAPPDATA% detection via injectable { platform: 'win32', env }
    const emptyWinHome = join(sandbox, "win-home");
    const roaming = join(sandbox, "win-roaming");
    const local = join(sandbox, "win-local");
    mkdirSync(emptyWinHome, { recursive: true });
    mkdirSync(join(roaming, "Cursor"), { recursive: true });
    mkdirSync(join(roaming, "Trae CN"), { recursive: true });
    mkdirSync(join(local, "claude-cli-nodejs"), { recursive: true });

    const winDetectOpts = {
      platform: "win32",
      env: {
        USERPROFILE: emptyWinHome,
        APPDATA: roaming,
        LOCALAPPDATA: local,
      },
    };
    const cursorWinDet = detectAgent(findAgent("cursor"), emptyWinHome, winDetectOpts);
    assert.equal(cursorWinDet.detected, true);
    assert.equal(cursorWinDet.viaEnv, "APPDATA");

    const traeCnWinDet = detectAgent(findAgent("trae-cn"), emptyWinHome, winDetectOpts);
    assert.equal(traeCnWinDet.detected, true);

    const claudeWinDet = detectAgent(findAgent("claude"), emptyWinHome, winDetectOpts);
    assert.equal(claudeWinDet.detected, true);
    assert.equal(claudeWinDet.viaEnv, "LOCALAPPDATA");

    // 6. $XDG_CONFIG_HOME detection for OpenCode only fires when <XDG_CONFIG_HOME>/opencode exists
    const xdgRoot = join(sandbox, "xdg-config");
    mkdirSync(xdgRoot, { recursive: true });
    const xdgOpts = {
      platform: "darwin",
      env: { HOME: emptyMacHome, XDG_CONFIG_HOME: xdgRoot },
      appDirs: [],
    };
    assert.equal(
      detectAgent(opencodeAgent, emptyMacHome, xdgOpts).detected,
      false,
      "bare $XDG_CONFIG_HOME without opencode subdir must not false-positive",
    );
    mkdirSync(join(xdgRoot, "opencode"), { recursive: true });
    const opencodeXdgDet = detectAgent(opencodeAgent, emptyMacHome, xdgOpts);
    assert.equal(opencodeXdgDet.detected, true);
    assert.equal(opencodeXdgDet.viaEnv, "XDG_CONFIG_HOME");
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test("Issue #269: pskills adopt supports --dry-run preview and lossless adoption of foreign link & foreign dir", () => {
  const sandboxRoot = mkdtempSync(join(tmpdir(), "pskills-adopt-269-"));
  const fakeHome = join(sandboxRoot, "home");
  const extStore = join(sandboxRoot, "external-store", "ext-skill");
  mkdirSync(join(fakeHome, ".codex"), { recursive: true });
  mkdirSync(join(fakeHome, ".claude"), { recursive: true });
  const sharedSkills = join(fakeHome, ".agents", "skills");
  const claudeSkills = join(fakeHome, ".claude", "skills");
  mkdirSync(sharedSkills, { recursive: true });
  mkdirSync(claudeSkills, { recursive: true });
  mkdirSync(extStore, { recursive: true });

  const extMd = "---\nname: ext-skill\ndescription: External symlinked skill\n---\n# Ext Skill\n";
  writeFileSync(join(extStore, "SKILL.md"), extMd, "utf8");
  writeFileSync(join(extStore, "tool.mjs"), "export const ok = true;\n", "utf8");
  symlinkSync(extStore, join(sharedSkills, "ext-skill"), process.platform === "win32" ? "junction" : "dir");

  const dirSkillPath = join(claudeSkills, "local-dir-skill");
  mkdirSync(dirSkillPath, { recursive: true });
  writeFileSync(
    join(dirSkillPath, "SKILL.md"),
    "---\nname: local-dir-skill\ndescription: Unmanaged directory skill\n---\nBody\n",
    "utf8",
  );

  const env = makeIsolatedEnv(fakeHome);

  try {
    // Before adopt: doctor reports 2 foreign entries
    const beforeDoc = runPskills(["doctor", "--json"], { env });
    assert.equal(beforeDoc.status, 1);
    const beforeDocJson = JSON.parse(beforeDoc.stdout);
    assert.equal(beforeDocJson.foreignEntries.length, 2);

    // 1. Dry-run preview: zero disk mutation, returns structured inspectForeign metadata
    const dryRes = runPskills(["adopt", "--skills", "ext-skill", "--dry-run", "--json"], { env });
    assert.equal(dryRes.status, 0, dryRes.stderr);
    const dryJson = JSON.parse(dryRes.stdout);
    assert.equal(dryJson.schemaVersion, 1);
    assert.equal(dryJson.ok, true);
    assert.equal(dryJson.command, "adopt");
    assert.equal(dryJson.dryRun, true);
    assert.equal(dryJson.targets.length, 1);
    assert.deepEqual(dryJson.targets[0].adopted, ["ext-skill"]);
    assert.equal(dryJson.targets[0].entries[0].kind, "foreign-link");
    assert.equal(dryJson.targets[0].entries[0].declaredName, "ext-skill");
    assert.equal(dryJson.targets[0].entries[0].description, "External symlinked skill");
    assert.equal(existsSync(join(sharedSkills, "ext-skill", ".skill-receipt.json")), false, "dry-run must not mutate disk");

    // 2. Actual adopt of both foreign-link and foreign-dir
    const adoptRes = runPskills(["adopt", "--skills", "ext-skill,local-dir-skill", "--json"], { env });
    assert.equal(adoptRes.status, 0, adoptRes.stderr);
    const adoptJson = JSON.parse(adoptRes.stdout);
    assert.equal(adoptJson.ok, true);
    assert.equal(adoptJson.dryRun, false);
    assert.equal(adoptJson.targets.length, 2);

    // External symlink target remains 100% untouched (no receipt written into external store)
    assert.equal(existsSync(join(extStore, ".skill-receipt.json")), false);
    assert.equal(readFileSync(join(extStore, "SKILL.md"), "utf8"), extMd);
    // Adopted targets now carry valid local: receipts
    const extReceipt = JSON.parse(readFileSync(join(sharedSkills, "ext-skill", ".skill-receipt.json"), "utf8"));
    assert.match(extReceipt.source, /^local:[a-f0-9]{64}\/ext-skill$/);
    assert.equal(extReceipt.sourceRef, "adopted");

    // 3. Post-adopt doctor reports 0 foreign entries and healthy: true
    const afterDoc = runPskills(["doctor", "--json"], { env });
    assert.equal(afterDoc.status, 0, `expected healthy doctor after adopt, got: ${afterDoc.stdout}\n${afterDoc.stderr}`);
    const afterDocJson = JSON.parse(afterDoc.stdout);
    assert.equal(afterDocJson.healthy, true);
    assert.deepEqual(afterDocJson.foreignEntries, []);
    assert.deepEqual(afterDocJson.driftedCopies, []);
    assert.equal(afterDocJson.summary.syncedCopies, 2);
  } finally {
    rmSync(sandboxRoot, { recursive: true, force: true });
  }
});

test("Issue #263 AC-4: pskills list & status surface delegated pstack-orca and pskills install never writes delegated directories", () => {
  const sandboxRoot = mkdtempSync(join(tmpdir(), "pskills-delegated-263-"));
  const fakeHome = join(sandboxRoot, "home");
  const customTarget = join(sandboxRoot, "custom-target");
  mkdirSync(join(fakeHome, ".codex"), { recursive: true });
  mkdirSync(join(fakeHome, ".claude"), { recursive: true });
  const env = makeIsolatedEnv(fakeHome);

  try {
    // 1. Before pstack-orca exists on host: list & status report state="delegated", detected=false
    const listBefore = runPskills(["list", "--json"], { env });
    assert.equal(listBefore.status, 0, listBefore.stderr);
    const listBeforeJson = JSON.parse(listBefore.stdout);
    assert.ok(Array.isArray(listBeforeJson.delegated), "pskills list --json must include delegated array");
    const pstackListBefore = listBeforeJson.delegated.find((d) => d.name === "pstack-orca");
    assert.ok(pstackListBefore, "pstack-orca must appear in pskills list --json delegated");
    assert.equal(pstackListBefore.state, "delegated");
    assert.equal(pstackListBefore.detected, false);
    assert.equal(pstackListBefore.url, "https://github.com/parkth1026/pstack-orca");
    assert.match(pstackListBefore.installHint, /pstack-orca/);

    const statusBefore = runPskills(["status", "--json"], { env });
    assert.equal(statusBefore.status, 0, statusBefore.stderr);
    const statusBeforeJson = JSON.parse(statusBefore.stdout);
    assert.ok(Array.isArray(statusBeforeJson.delegated), "pskills status --json must include delegated array");
    const pstackStatusBefore = statusBeforeJson.delegated.find((d) => d.name === "pstack-orca");
    assert.ok(pstackStatusBefore, "pstack-orca must appear in pskills status --json delegated");
    assert.equal(pstackStatusBefore.state, "delegated");
    assert.equal(pstackStatusBefore.detected, false);

    // 2. Simulate pstack-orca installed under ~/.parkth1026-pstack-orca/releases -> detected=true
    const pstackReleases = join(fakeHome, ".parkth1026-pstack-orca", "releases");
    mkdirSync(pstackReleases, { recursive: true });

    const statusAfter = runPskills(["status", "--skills", "pstack-orca", "--json"], { env });
    assert.equal(statusAfter.status, 0, statusAfter.stderr);
    const statusAfterJson = JSON.parse(statusAfter.stdout);
    const pstackStatusAfter = statusAfterJson.delegated.find((d) => d.name === "pstack-orca");
    assert.ok(pstackStatusAfter);
    assert.equal(pstackStatusAfter.detected, true);
    assert.equal(pstackStatusAfter.detectedDisplay, "~/.parkth1026-pstack-orca/releases");

    // 3. pskills install --skills pstack-orca refuses to write any directory (routed & --target)
    const instRouted = runPskills(["install", "--agents", "codex,claude", "--skills", "pstack-orca", "--json"], { env });
    assert.notEqual(instRouted.status, 0, "installing a delegated skill explicitly must fail/block");
    const instRoutedJson = JSON.parse(instRouted.stdout);
    assert.equal(instRoutedJson.ok, false);
    assert.equal(existsSync(join(fakeHome, ".agents", "skills", "pstack-orca")), false);
    assert.equal(existsSync(join(fakeHome, ".claude", "skills", "pstack-orca")), false);

    const instTarget = runPskills(["install", "--target", customTarget, "--skills", "pstack-orca", "--json"], { env });
    assert.notEqual(instTarget.status, 0);
    assert.equal(existsSync(join(customTarget, "pstack-orca")), false);

    // 4. pskills install --set all never includes or writes pstack-orca
    const setAllDry = runPskills(["install", "--agents", "codex", "--set", "all", "--dry-run", "--json"], { env });
    assert.equal(setAllDry.status, 0, setAllDry.stderr);
    const setAllJson = JSON.parse(setAllDry.stdout);
    assert.equal(setAllJson.skills.includes("pstack-orca"), false);
    assert.equal(setAllJson.targets[0].created.includes("pstack-orca"), false);
  } finally {
    rmSync(sandboxRoot, { recursive: true, force: true });
  }
});

test("Issue #272 AC-3 & AC-4: pskills add (--dry-run doctor), update (commit advance + local edit protection), and source list/remove", () => {
  const sandboxRoot = mkdtempSync(join(tmpdir(), "pskills-ext-272-"));
  const fakeHome = join(sandboxRoot, "home");
  const gitHostRoot = join(sandboxRoot, "git-host");
  const workDir = join(sandboxRoot, "work-repo");
  const bareDir = join(gitHostRoot, "acme", "ext-cli-pack.git");
  mkdirSync(join(fakeHome, ".codex"), { recursive: true });
  mkdirSync(join(fakeHome, ".claude"), { recursive: true });
  mkdirSync(workDir, { recursive: true });
  mkdirSync(bareDir, { recursive: true });

  const cleanGit = (cwd, args) =>
    execFileSync("git", ["-C", cwd, ...args], {
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      encoding: "utf8",
      windowsHide: true,
    });

  cleanGit(bareDir, ["init", "--bare"]);
  cleanGit(workDir, ["init"]);
  cleanGit(workDir, ["config", "core.autocrlf", "false"]);
  cleanGit(workDir, ["config", "user.email", "cli272@example.com"]);
  cleanGit(workDir, ["config", "user.name", "CLI 272"]);

  mkdirSync(join(workDir, "skills", "ext-cli-tool", "scripts"), { recursive: true });
  writeFileSync(
    join(workDir, "skills", "ext-cli-tool", "SKILL.md"),
    [
      "---",
      "name: ext-cli-tool",
      "description: External CLI skill v1",
      "---",
      "# External CLI Tool v1",
      "Prompt user via AskUserQuestion and inspect files with read_file.",
      "",
    ].join("\n"),
  );
  writeFileSync(join(workDir, "skills", "ext-cli-tool", "scripts", "helper.sh"), "#!/usr/bin/env sh\necho v1\n");
  cleanGit(workDir, ["add", "."]);
  cleanGit(workDir, ["commit", "-m", "v1"]);
  const c1 = cleanGit(workDir, ["rev-parse", "HEAD"]).trim();
  cleanGit(workDir, ["remote", "add", "origin", bareDir]);
  cleanGit(workDir, ["push", "origin", "HEAD:refs/heads/main"]);
  cleanGit(bareDir, ["symbolic-ref", "HEAD", "refs/heads/main"]);

  const env = makeIsolatedEnv(fakeHome, { PARKING_AGENTS_GITHUB_BASE_URL: gitHostRoot });
  const hostA = join(fakeHome, ".agents", "skills");
  const hostB = join(fakeHome, ".claude", "skills");

  try {
    // 1. pskills add --dry-run --json returns structured doctor (AC-3) without writing to disk
    const dryAdd = runPskills(
      ["add", "acme/ext-cli-pack", "--ref", "main", "--skill", "ext-cli-tool", "--agents", "codex,claude", "--dry-run", "--json"],
      { env },
    );
    assert.equal(dryAdd.status, 0, `${dryAdd.stdout}\n${dryAdd.stderr}`);
    const dryJson = JSON.parse(dryAdd.stdout);
    assert.equal(dryJson.ok, true);
    assert.equal(dryJson.dryRun, true);
    assert.equal(dryJson.source.commit, c1);
    assert.equal(dryJson.doctor.blocked, false);
    assert.ok(dryJson.doctor.toolNameWarnings.some((w) => w.tool === "AskUserQuestion"));
    assert.ok(dryJson.doctor.toolNameWarnings.some((w) => w.tool === "read_file"));
    assert.ok(dryJson.doctor.executables.some((e) => e.path === "scripts/helper.sh" && e.kind === "script"));
    assert.equal(existsSync(join(hostA, "ext-cli-tool")), false);
    assert.equal(existsSync(join(fakeHome, ".parking-agents", "sources.json")), false);

    // 2. Real pskills add installs c1 into both hostA and hostB
    const realAdd = runPskills(
      ["add", "acme/ext-cli-pack", "--ref", "main", "--skill", "ext-cli-tool", "--agents", "codex,claude", "--json"],
      { env },
    );
    assert.equal(realAdd.status, 0, `${realAdd.stdout}\n${realAdd.stderr}`);
    const addJson = JSON.parse(realAdd.stdout);
    assert.equal(addJson.ok, true);
    const sourceId = addJson.source.id;
    assert.ok(sourceId);
    assert.equal(existsSync(join(hostA, "ext-cli-tool", "SKILL.md")), true);
    assert.equal(existsSync(join(hostB, "ext-cli-tool", "SKILL.md")), true);

    // 3. pskills source list --json & pskills status --json surface externalSources
    const srcList = runPskills(["source", "list", "--json"], { env });
    assert.equal(srcList.status, 0, srcList.stderr);
    const srcListJson = JSON.parse(srcList.stdout);
    assert.equal(srcListJson.sources.length, 1);
    assert.equal(srcListJson.sources[0].id, sourceId);
    assert.equal(srcListJson.sources[0].commit, c1);

    const stRes = runPskills(["status", "--json"], { env });
    assert.equal(stRes.status, 0);
    const stJson = JSON.parse(stRes.stdout);
    assert.equal(Array.isArray(stJson.externalSources), true);
    assert.equal(stJson.externalSources.length, 1);

    // 4. Advance upstream main to c2; modify hostB locally; run pskills update --json (AC-4)
    writeFileSync(
      join(hostB, "ext-cli-tool", "SKILL.md"),
      readFileSync(join(hostB, "ext-cli-tool", "SKILL.md"), "utf8") + "\nLOCAL USER CUSTOMIZATION\n",
    );

    writeFileSync(
      join(workDir, "skills", "ext-cli-tool", "SKILL.md"),
      "---\nname: ext-cli-tool\ndescription: External CLI skill v2\n---\n# External CLI Tool v2 UPGRADED\n",
    );
    cleanGit(workDir, ["add", "."]);
    cleanGit(workDir, ["commit", "-m", "v2"]);
    const c2 = cleanGit(workDir, ["rev-parse", "HEAD"]).trim();
    cleanGit(workDir, ["push", "origin", "HEAD:refs/heads/main"]);

    const updRes = runPskills(["update", "--json"], { env });
    assert.equal(updRes.status, 0, `${updRes.stdout}\n${updRes.stderr}`);
    const updJson = JSON.parse(updRes.stdout);
    assert.equal(updJson.ok, true);
    assert.equal(updJson.sources.length, 1);
    assert.equal(updJson.sources[0].oldCommit, c1);
    assert.equal(updJson.sources[0].newCommit, c2);
    assert.equal(updJson.sources[0].advanced, true);

    const targetARes = updJson.sources[0].targets.find((t) => resolve(t.path) === resolve(hostA));
    const targetBRes = updJson.sources[0].targets.find((t) => resolve(t.path) === resolve(hostB));
    assert.ok(targetARes, "hostA must be in update targets");
    assert.ok(targetBRes, "hostB must be in update targets");
    assert.deepEqual(targetARes.repaired, ["ext-cli-tool"]);
    assert.deepEqual(targetBRes.skippedConflict, ["ext-cli-tool"]);

    assert.match(readFileSync(join(hostA, "ext-cli-tool", "SKILL.md"), "utf8"), /v2 UPGRADED/);
    assert.match(readFileSync(join(hostB, "ext-cli-tool", "SKILL.md"), "utf8"), /LOCAL USER CUSTOMIZATION/);

    // 5. pskills source remove <id> --uninstall --json removes unmodified hostA copy, protects modified hostB copy, and unregisters source
    const rmSrc = runPskills(["source", "remove", sourceId, "--uninstall", "--json"], { env });
    assert.equal(rmSrc.status, 0, `${rmSrc.stdout}\n${rmSrc.stderr}`);
    const rmJson = JSON.parse(rmSrc.stdout);
    assert.equal(rmJson.ok, true);
    assert.equal(existsSync(join(hostA, "ext-cli-tool")), false, "unmodified copy in hostA must be uninstalled");
    assert.equal(existsSync(join(hostB, "ext-cli-tool", "SKILL.md")), true, "modified copy in hostB must remain protected");

    const afterList = JSON.parse(runPskills(["source", "list", "--json"], { env }).stdout);
    assert.equal(afterList.sources.length, 0);
  } finally {
    rmSync(sandboxRoot, { recursive: true, force: true });
  }
});

test("Issue #273: pskills preset list/save/apply/delete, install --preset, export & import (with preflight zero-write guard)", () => {
  const sandboxRoot = mkdtempSync(join(tmpdir(), "pskills-presets-273-"));
  const homeA = join(sandboxRoot, "home-a");
  const homeB = join(sandboxRoot, "home-b");
  const gitHostRoot = join(sandboxRoot, "git-host");
  const workDir = join(sandboxRoot, "work-repo");
  const bareDir = join(gitHostRoot, "acme", "cli-profile-pack.git");

  mkdirSync(join(homeA, ".codex"), { recursive: true });
  mkdirSync(join(homeA, ".claude"), { recursive: true });
  mkdirSync(join(homeB, ".codex"), { recursive: true });
  mkdirSync(join(homeB, ".claude"), { recursive: true });
  mkdirSync(workDir, { recursive: true });
  mkdirSync(bareDir, { recursive: true });

  const cleanGit = (cwd, args) =>
    execFileSync("git", ["-C", cwd, ...args], {
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      encoding: "utf8",
      windowsHide: true,
    });

  cleanGit(bareDir, ["init", "--bare"]);
  cleanGit(workDir, ["init"]);
  cleanGit(workDir, ["config", "core.autocrlf", "false"]);
  cleanGit(workDir, ["config", "user.email", "cli273@example.com"]);
  cleanGit(workDir, ["config", "user.name", "CLI 273"]);

  mkdirSync(join(workDir, "skills", "ext-shared-tool"), { recursive: true });
  writeFileSync(
    join(workDir, "skills", "ext-shared-tool", "SKILL.md"),
    "---\nname: ext-shared-tool\ndescription: Portable CLI profile external skill\n---\n# Portable Tool\n",
  );
  cleanGit(workDir, ["add", "."]);
  cleanGit(workDir, ["commit", "-m", "v1"]);
  const c1 = cleanGit(workDir, ["rev-parse", "HEAD"]).trim();
  cleanGit(workDir, ["remote", "add", "origin", bareDir]);
  cleanGit(workDir, ["push", "origin", "HEAD:refs/heads/main"]);
  cleanGit(bareDir, ["symbolic-ref", "HEAD", "refs/heads/main"]);

  const envA = makeIsolatedEnv(homeA, { PARKING_AGENTS_GITHUB_BASE_URL: gitHostRoot });
  const envB = makeIsolatedEnv(homeB, { PARKING_AGENTS_GITHUB_BASE_URL: gitHostRoot });

  try {
    // 1. pskills preset list --json
    const listRes = runPskills(["preset", "list", "--json"], { env: envA });
    assert.equal(listRes.status, 0, `${listRes.stdout}\n${listRes.stderr}`);
    const listJson = JSON.parse(listRes.stdout);
    assert.equal(listJson.ok, true);
    assert.ok(listJson.presets.some((p) => p.id === "friends-starter" && p.builtin === true));
    assert.ok(listJson.presets.some((p) => p.id === "fullstack-dev" && p.builtin === true));

    // 2. pskills preset save + apply (--dry-run & real) + install --preset
    const saveRes = runPskills(
      [
        "preset",
        "save",
        "team-starter",
        "--title",
        "团队精选",
        "--skills",
        "gh,mindmap",
        "--blurb",
        "日常协作",
        "--json",
      ],
      { env: envA },
    );
    assert.equal(saveRes.status, 0, `${saveRes.stdout}\n${saveRes.stderr}`);
    const saveJson = JSON.parse(saveRes.stdout);
    assert.equal(saveJson.preset.id, "team-starter");
    assert.equal(saveJson.preset.builtin, false);

    const dryApply = runPskills(
      ["preset", "apply", "team-starter", "--agents", "codex,claude", "--dry-run", "--json"],
      { env: envA },
    );
    assert.equal(dryApply.status, 0, `${dryApply.stdout}\n${dryApply.stderr}`);
    assert.equal(existsSync(join(homeA, ".agents", "skills", "gh")), false);

    const applyCodex = runPskills(
      ["preset", "apply", "team-starter", "--agents", "codex", "--mode", "copy", "--json"],
      { env: envA },
    );
    assert.equal(applyCodex.status, 0, `${applyCodex.stdout}\n${applyCodex.stderr}`);
    assert.equal(existsSync(join(homeA, ".agents", "skills", "gh", ".skill-receipt.json")), true);
    assert.equal(existsSync(join(homeA, ".agents", "skills", "mindmap", ".skill-receipt.json")), true);

    const installViaFlag = runPskills(
      ["install", "--preset", "team-starter", "--agents", "claude", "--mode", "copy", "--json"],
      { env: envA },
    );
    assert.equal(installViaFlag.status, 0, `${installViaFlag.stdout}\n${installViaFlag.stderr}`);
    assert.equal(existsSync(join(homeA, ".claude", "skills", "gh", ".skill-receipt.json")), true);

    // 3. Add external Git skill in Env A, then export profile
    const addExt = runPskills(
      ["add", "acme/cli-profile-pack", "--ref", "main", "--agents", "codex", "--json"],
      { env: envA },
    );
    assert.equal(addExt.status, 0, `${addExt.stdout}\n${addExt.stderr}`);

    const profilePath = join(sandboxRoot, "shared-profile.json");
    const expRes = runPskills(["export", "--out", profilePath, "--json"], { env: envA });
    assert.equal(expRes.status, 0, `${expRes.stdout}\n${expRes.stderr}`);
    const expJson = JSON.parse(expRes.stdout);
    assert.equal(expJson.ok, true);
    const rawFile = readFileSync(profilePath, "utf8");
    assert.equal(rawFile.toLowerCase().includes(resolve(homeA).toLowerCase()), false);
    const parsedFile = JSON.parse(rawFile);
    assert.deepEqual(parsedFile.builtinSkills, ["gh", "mindmap"]);
    assert.equal(parsedFile.externalSources[0].source, "acme/cli-profile-pack");
    assert.equal(parsedFile.externalSources[0].commit, c1);

    // Alias `pskills profile export --preset team-starter --json`
    const aliasExp = runPskills(["profile", "export", "--preset", "team-starter", "--json"], { env: envA });
    assert.equal(aliasExp.status, 0, `${aliasExp.stdout}\n${aliasExp.stderr}`);
    assert.deepEqual(JSON.parse(aliasExp.stdout).profile.builtinSkills, ["gh", "mindmap"]);

    // 4. Env B: tampered SHA-256 profile fails with exit code != 0 and ZERO target writes
    const tamperedPath = join(sandboxRoot, "tampered-profile.json");
    const tamperedDoc = JSON.parse(rawFile);
    tamperedDoc.externalSources[0].skills[0].artifact = `sha256:${"f".repeat(64)}`;
    writeFileSync(tamperedPath, JSON.stringify(tamperedDoc, null, 2));

    const badImp = runPskills(["import", tamperedPath, "--agents", "codex,claude", "--json"], { env: envB });
    assert.notEqual(badImp.status, 0, "tampered profile import must exit non-zero");
    assert.match(`${badImp.stdout}\n${badImp.stderr}`, /SHA-256 mismatch/i);
    assert.equal(existsSync(join(homeB, ".agents", "skills", "gh")), false, "preflight failure must not write builtin skills");

    // 5. Env B: dry-run then real import (`pskills profile import` + `pskills import`)
    const dryImp = runPskills(["profile", "import", profilePath, "--agents", "codex,claude", "--dry-run", "--json"], {
      env: envB,
    });
    assert.equal(dryImp.status, 0, `${dryImp.stdout}\n${dryImp.stderr}`);
    assert.equal(existsSync(join(homeB, ".agents", "skills", "gh")), false);

    const realImp = runPskills(["import", profilePath, "--agents", "codex,claude", "--mode", "copy", "--json"], { env: envB });
    assert.equal(realImp.status, 0, `${realImp.stdout}\n${realImp.stderr}`);
    for (const sk of ["gh", "mindmap", "ext-shared-tool"]) {
      assert.equal(existsSync(join(homeB, ".agents", "skills", sk, ".skill-receipt.json")), true);
      assert.equal(realpathSync(join(homeB, ".claude", "skills", sk)), realpathSync(join(homeB, ".agents", "skills", sk)));
    }

    // 6. pskills preset delete blocks built-in and deletes custom
    const delBuiltin = runPskills(["preset", "delete", "friends-starter", "--json"], { env: envA });
    assert.notEqual(delBuiltin.status, 0);

    const delCustom = runPskills(["preset", "delete", "team-starter", "--json"], { env: envA });
    assert.equal(delCustom.status, 0, `${delCustom.stdout}\n${delCustom.stderr}`);
  } finally {
    rmSync(sandboxRoot, { recursive: true, force: true });
  }
});

for (const kind of ["directory", "file"]) {
  test(`#288 linked ${kind} entry returns protocol JSON`, t => {
    const home = mkdtempSync(join(tmpdir(), "pskills link "));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    const link = join(home, "pskills");
    if (kind === "directory") {
      symlinkSync(dirname(pskillsPath), link, process.platform === "win32" ? "junction" : "dir");
    } else {
      try {
        symlinkSync(pskillsPath, link, "file");
      } catch (err) {
        if (process.platform === "win32" && err.code === "EPERM") return t.skip("File symlink permission required");
        throw err;
      }
    }
    const entry = kind === "directory" ? join(link, "pskills.mjs") : link;
    const r = spawnSync(process.execPath, [entry, "protocol", "--json"], {
      cwd: home, env: makeIsolatedEnv(home), encoding: "utf8", timeout: 15000, windowsHide: true,
    });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.trim(), "exit 0 with empty protocol stdout");
    const protocol = JSON.parse(r.stdout);
    assert.equal(protocol.tool, "pskills");
    assert.equal(protocol.protocolVersion, 1);
  });
}

test("#288 importing pskills from stdin does not run the CLI", t => {
  const home = mkdtempSync(join(tmpdir(), "pskills-import-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const url = new URL("../../scripts/pskills.mjs", import.meta.url);
  const r = spawnSync(process.execPath, ["--input-type=module", "-", "protocol", "--json"], {
    input: `import ${JSON.stringify(url.href)};`,
    cwd: home, env: makeIsolatedEnv(home), encoding: "utf8", timeout: 15000, windowsHide: true,
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "");
});

test("#288 protocol is read-only and copy deployments expose their receipts in the requested scope", t => {
  const home = mkdtempSync(join(tmpdir(), "pskills-contract-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const env = makeIsolatedEnv(home);
  const run = (...args) => {
    const r = runPskills([...args, "--json"], { env });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    return JSON.parse(r.stdout);
  };
  const project = join(home, "project");
  mkdirSync(project);
  const protocol = run("protocol");
  assert.equal(protocol.tool, "pskills");
  assert.equal(protocol.protocolVersion, 1);
  assert.match(protocol.implementationDigest, /^sha256:[a-f0-9]{64}$/);
  assert.ok(protocol.capabilities.includes("install"));
  assert.equal(protocol.version, JSON.parse(readFileSync(join(repoRoot, "package.json"))).version);
  assert.ok(!existsSync(join(home, ".parking-agents")));
  const skills = ["--skills", "mindmap"];
  assert.ok(run("list").skills.some(s => s.name === "mindmap"));
  assert.deepEqual(run("preset", "save", "contract-set", "--title", "Testing", ...skills).preset.skills, ["mindmap"]);
  assert.deepEqual(run("status", ...skills).deployments, []);
  assert.deepEqual([protocol.installModes, protocol.defaultInstallMode], [["link", "copy"], "link"]);
  const scope = ["--project", project];
  const plan = run("install", ...skills, ...scope, "--copy", "--dry-run");
  run("install", ...skills, ...scope, "--copy", "--expected-preview", plan.preview);
  assert.deepEqual(run("status", ...skills).deployments, []);
  const deployed = run("status", ...skills, ...scope).deployments;
  assert.equal(deployed.length, 1);
  const path = join(project, ".agents", "skills", "mindmap");
  assert.equal(deployed[0].path, path);
  assert.equal(deployed[0].receiptPath, join(path, ".skill-receipt.json"));
  assert.equal(JSON.parse(readFileSync(deployed[0].receiptPath)).name, "mindmap");
  const shared = run("install", ...skills, "--agents", "codex,zcode", "--copy");
  assert.equal(shared.targets.length, 1);
  assert.deepEqual(shared.targets[0].created, ["mindmap"]);
  assert.deepEqual([...shared.targets[0].demandedBy].sort(), ["codex", "zcode"]);
  const state = join(home, ".parking-agents");
  const files = [join(state, "cli-locator.json"), join(state, "sources.json"),
    deployed[0].receiptPath, join(path, "SKILL.md"), join(shared.targets[0].path, "mindmap", ".skill-receipt.json")];
  writeFileSync(files[1], '{"schemaVersion":1,"sources":[]}');
  const digest = () => files.reduce((h, f) => h.update(readFileSync(f)), createHash("sha256")).digest("hex");
  const before = digest();
  assert.deepEqual(run("protocol"), protocol);
  assert.equal(digest(), before);
  console.log("protocol", JSON.stringify(protocol), "sha256", before, digest());
});

test("install --preset keeps the preset's saved installMode, the same as preset apply", t => {
  const home = mkdtempSync(join(tmpdir(), "pskills-preset-mode-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const env = makeIsolatedEnv(home);
  const run = (...args) => {
    const r = runPskills([...args, "--json"], { env });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    return JSON.parse(r.stdout);
  };
  run("preset", "save", "snap", "--title", "snap", "--skills", "mindmap", "--copy");
  const modes = () => [["install", "--preset", "snap"], ["preset", "apply", "snap"]]
    .flatMap(command => [[], ["--link"]].map(flags => run(...command, ...flags, "--agents", "codex,claude", "--dry-run").installMode));
  assert.deepEqual(modes(), ["copy", "link", "copy", "link"]);

  const file = join(home, ".parking-agents", "presets.json");
  const saved = JSON.parse(readFileSync(file, "utf8"));
  for (const preset of Array.isArray(saved.presets) ? saved.presets : Object.values(saved.presets)) delete preset.installMode;
  writeFileSync(file, JSON.stringify(saved));
  assert.deepEqual(modes(), ["link", "link", "link", "link"]);
});

test("#288 mixed deployments retain protected paths and explain stale previews", t => {
  const home = mkdtempSync(join(tmpdir(), "pskills-mixed-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const env = makeIsolatedEnv(home);
  const args = ["install", "--agents", "codex,claude", "--skills", "mindmap", "--json"];
  const preview = JSON.parse(runPskills([...args, "--dry-run"], { env }).stdout);
  assert.equal(preview.details.planned.length, 2);
  assert.deepEqual(preview.details.completed, []);
  const blocked = join(home, ".claude", "skills", "mindmap");
  mkdirSync(blocked, { recursive: true });
  writeFileSync(join(blocked, "SKILL.md"), "untouched");
  const stale = runPskills([...args, "--expected-preview", preview.preview], { env });
  assert.notEqual(stale.status, 0);
  assert.equal(JSON.parse(stale.stdout).code, "preview_changed");
  assert.ok(JSON.parse(stale.stdout).hint);
  const applied = runPskills(args, { env });
  const result = JSON.parse(applied.stdout);
  assert.equal(applied.status, 0);
  assert.equal(result.ok, true);
  assert.equal(result.outcome, "partial");
  assert.equal(result.code, "target_conflict");
  const onlyBlocked = runPskills(args.map(a => a === "codex,claude" ? "claude" : a), { env });
  const rejected = JSON.parse(onlyBlocked.stdout);
  assert.equal(onlyBlocked.status, 1);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.outcome, "protected");
  assert.equal(rejected.code, "target_conflict");
  assert.deepEqual(rejected.details.completed, []);
  assert.equal(rejected.details.protected[0].path, blocked);
  assert.equal(result.details.protected[0].path, blocked);
  assert.ok(result.details.protected[0].reason);
  assert.equal(result.details.completed.length, 1);
  assert.deepEqual(result.details.failed, []);
  assert.equal(readFileSync(join(blocked, "SKILL.md"), "utf8"), "untouched");
});

test("#288 a missing publication file is a failure alongside a completed and a protected copy", t => {
  const home = mkdtempSync(join(tmpdir(), "pskills-results-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const root = join(home, "repo");
  const manifest = {};
  for (const name of ["ready", "unpublished"]) {
    const relativePath = "skills/pub/" + name;
    const dir = join(root, relativePath);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), "---\nname: " + name + "\ndescription: fixture\n---\n");
    manifest[relativePath] = name === "ready" ? ["SKILL.md"] : ["SKILL.md", "missing.txt"];
  }
  mkdirSync(join(root, "config"));
  writeFileSync(join(root, "config/catalog.json"), "{}");
  writeFileSync(join(root, "config/skill-manifest.json"), JSON.stringify(manifest));
  const foreign = join(home, ".claude", "skills", "ready");
  mkdirSync(foreign, { recursive: true });
  writeFileSync(join(foreign, "SKILL.md"), "keep");
  const env = makeIsolatedEnv(home, { PARKING_AGENTS_REPO_ROOT: root });
  const r = runPskills(["install", "--agents", "codex,claude", "--skills", "ready,unpublished", "--copy", "--json"], { env });
  assert.notEqual(r.status, 0);
  const { details, ok } = JSON.parse(r.stdout);
  assert.equal(ok, false);
  assert.deepEqual(details.completed.map(row => row.name), ["ready"]);
  assert.deepEqual(details.protected.map(row => row.path), [foreign]);
  assert.deepEqual(details.failed.map(row => row.name), ["unpublished", "unpublished"]);
  assert.ok(details.failed.every(row => row.reason && isAbsolute(row.path)));
  assert.equal(readFileSync(join(foreign, "SKILL.md"), "utf8"), "keep");
  assert.ok(existsSync(join(home, ".agents/skills/ready/.skill-receipt.json")));
});

test("invalid --target / scope combinations exit with code 2 consistently across add, update, preset apply, import, and source remove", (t) => {
  const home = mkdtempSync(join(tmpdir(), "pskills-bad-scope-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const env = makeIsolatedEnv(home);
  const dummySrc = join(home, "local-src");
  mkdirSync(dummySrc, { recursive: true });
  writeFileSync(join(dummySrc, "SKILL.md"), "---\nname: dummy\ndescription: dummy\n---\n");
  const dummyProfile = join(home, "profile.json");
  writeFileSync(dummyProfile, JSON.stringify({ kind: "parking-skills-profile", schemaVersion: 1, builtinSkills: [], externalSources: [], presets: [] }));

  for (const args of [
    ["install", "--skills", "mindmap", "--target", "bogus"],
    ["add", dummySrc, "--target", "bogus"],
    ["add", dummySrc, "--agents", "codex", "--target", "claude"],
    ["update", "--target", "bogus"],
    ["preset", "apply", "friends-starter", "--target", "bogus"],
    ["import", dummyProfile, "--target", "bogus"],
    ["source", "remove", "nonexistent-id", "--target", "bogus"],
  ]) {
    const res = runPskills([...args, "--json"], { env });
    assert.equal(res.status, 2, `expected exit 2 for ${args.join(" ")}, got ${res.status}: ${res.stdout}\n${res.stderr}`);
    const body = JSON.parse(res.stdout);
    assert.equal(body.ok, false);
    assert.equal(body.code, "invalid_arguments");
  }
});

test("recordCliLocator honors PARKING_AGENTS_REPO_ROOT across doctor, adopt, add, and update", (t) => {
  const root = mkdtempSync(join(tmpdir(), "pskills-locator-env-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home");
  const fakeRepo = join(root, "custom-repo");
  const extSrc = join(root, "ext-loc-src");
  mkdirSync(join(fakeRepo, "scripts"), { recursive: true });
  mkdirSync(join(fakeRepo, "config"), { recursive: true });
  mkdirSync(join(fakeRepo, "skills", "pub", "demo-skill"), { recursive: true });
  mkdirSync(extSrc, { recursive: true });

  writeFileSync(join(fakeRepo, "scripts", "pskills.mjs"), "// stub locator target\n");
  writeFileSync(join(fakeRepo, "config", "catalog.json"), "{}");
  writeFileSync(join(fakeRepo, "skills", "pub", "demo-skill", "SKILL.md"), "---\nname: demo-skill\ndescription: demo\n---\n");
  writeFileSync(join(extSrc, "SKILL.md"), "---\nname: loc-ext-skill\ndescription: external skill\n---\n");

  const env = makeIsolatedEnv(home, { PARKING_AGENTS_REPO_ROOT: fakeRepo });
  const locatorPath = join(home, ".parking-agents", "cli-locator.json");
  const assertLocatorMatchesFakeRepo = (label) => {
    assert.equal(existsSync(locatorPath), true, `${label} must write cli-locator.json`);
    const doc = JSON.parse(readFileSync(locatorPath, "utf8"));
    assert.equal(doc.repoRoot, fakeRepo, `${label} must record PARKING_AGENTS_REPO_ROOT`);
    assert.equal(doc.cliPath, join(fakeRepo, "scripts", "pskills.mjs"));
  };

  // 1. doctor (clean home -> exits 0 and writes locator)
  const docRes = runPskills(["doctor", "--json"], { env });
  assert.equal(docRes.status, 0, docRes.stdout + docRes.stderr);
  assertLocatorMatchesFakeRepo("doctor");
  rmSync(locatorPath, { force: true });

  // 2. adopt
  mkdirSync(join(home, ".agents", "skills", "adopt-me"), { recursive: true });
  writeFileSync(join(home, ".agents", "skills", "adopt-me", "SKILL.md"), "---\nname: adopt-me\ndescription: adoptable\n---\n");
  const adoptRes = runPskills(["adopt", "--skills", "adopt-me", "--target", "shared", "--json"], { env });
  assert.equal(adoptRes.status, 0, adoptRes.stdout + adoptRes.stderr);
  assertLocatorMatchesFakeRepo("adopt");
  rmSync(locatorPath, { force: true });

  // 3. add
  const addPrev = runPskills(["add", extSrc, "--agents", "codex", "--dry-run", "--json"], { env });
  assert.equal(addPrev.status, 0, addPrev.stdout + addPrev.stderr);
  const addPreview = JSON.parse(addPrev.stdout).preview;
  const addRes = runPskills(["add", extSrc, "--agents", "codex", "--expected-preview", addPreview, "--json"], { env });
  assert.equal(addRes.status, 0, addRes.stdout + addRes.stderr);
  assertLocatorMatchesFakeRepo("add");
  rmSync(locatorPath, { force: true });

  // 4. update
  const updRes = runPskills(["update", "--json"], { env });
  assert.equal(updRes.status, 0, updRes.stdout + updRes.stderr);
  assertLocatorMatchesFakeRepo("update");
});

test("pskills status --summary --json returns compact inventory and rejects --summary on other subcommands", (t) => {
  const sandboxRoot = mkdtempSync(join(tmpdir(), "pskills-status-summary-"));
  t.after(() => rmSync(sandboxRoot, { recursive: true, force: true }));
  const fakeHome = join(sandboxRoot, "home");
  const extSrc = join(sandboxRoot, "ext-summary-src");
  mkdirSync(join(fakeHome, ".codex"), { recursive: true });
  mkdirSync(join(fakeHome, ".claude"), { recursive: true });
  mkdirSync(extSrc, { recursive: true });
  writeFileSync(join(extSrc, "SKILL.md"), "---\nname: ext-summary-skill\ndescription: External skill for summary\n---\n# Summary\n");
  const env = makeIsolatedEnv(fakeHome);

  assert.equal(
    runPskills(["install", "--agents", "codex", "--skills", "story-workflow", "--mode", "copy", "--json"], { env }).status,
    0,
  );
  const addPrev = runPskills(["add", extSrc, "--agents", "codex", "--dry-run", "--json"], { env });
  assert.equal(addPrev.status, 0, addPrev.stdout + addPrev.stderr);
  const addRes = runPskills(
    ["add", extSrc, "--agents", "codex", "--expected-preview", JSON.parse(addPrev.stdout).preview, "--json"],
    { env },
  );
  assert.equal(addRes.status, 0, addRes.stdout + addRes.stderr);

  const summaryRes = runPskills(["status", "--summary", "--json"], { env });
  assert.equal(summaryRes.status, 0, summaryRes.stdout + summaryRes.stderr);
  const summaryJson = JSON.parse(summaryRes.stdout);
  assert.equal(summaryJson.schemaVersion, 1);
  assert.equal(summaryJson.summaryMode, true);
  assert.equal(Object.hasOwn(summaryJson, "deployments"), false, "--summary must omit deployments");
  assert.equal(summaryJson.summary.managedCopies, 2);

  const codexAgent = summaryJson.agents.find((a) => a.id === "codex");
  assert.ok(codexAgent && codexAgent.detected === true);
  assert.deepEqual(Object.keys(codexAgent).sort(), ["detected", "id", "name", "targetDisplay", "writeLocationId", "writeMode"]);

  const sharedLoc = summaryJson.locations.find((l) => l.id === "shared");
  assert.ok(sharedLoc, "locations[].id must identify shared location");
  assert.equal(sharedLoc.exists, true);
  assert.equal(sharedLoc.counts.managed, 2);
  assert.equal(Object.hasOwn(sharedLoc, "copies"), false, "--summary must omit locations[].copies");
  assert.equal(Object.hasOwn(sharedLoc, "foreign"), false, "--summary must omit locations[].foreign");

  const absentLoc = summaryJson.locations.find((l) => !l.exists);
  assert.ok(absentLoc && typeof absentLoc.id === "string", "absent locations must also expose locations[].id");
  assert.equal(Object.hasOwn(absentLoc, "copies"), false);
  assert.equal(Object.hasOwn(absentLoc, "foreign"), false);

  assert.ok(summaryJson.delegated.length > 0);
  assert.deepEqual(Object.keys(summaryJson.delegated[0]).sort(), ["detected", "detectedDisplay", "id", "name"]);

  assert.equal(summaryJson.externalSources.length, 1);
  assert.deepEqual(summaryJson.externalSources[0].skills, ["ext-summary-skill"]);
  assert.equal(summaryJson.externalSources[0].installationCount, 1);
  assert.equal(Object.hasOwn(summaryJson.externalSources[0], "installations"), false);

  const fullRes = runPskills(["status", "--json"], { env });
  assert.equal(fullRes.status, 0, fullRes.stdout + fullRes.stderr);
  const fullJson = JSON.parse(fullRes.stdout);
  assert.equal(Object.hasOwn(fullJson, "summaryMode"), false);
  assert.ok(Array.isArray(fullJson.deployments) && fullJson.deployments.length === 2);
  const fullShared = fullJson.locations.find((l) => l.id === "shared");
  assert.ok(fullShared && Array.isArray(fullShared.copies) && Array.isArray(fullShared.foreign));

  const humanSummary = runPskills(["status", "--summary"], { env });
  assert.equal(humanSummary.status, 0, humanSummary.stderr);
  assert.doesNotMatch(humanSummary.stdout, /undefined/);

  const badFlag = runPskills(["list", "--summary", "--json"], { env });
  assert.equal(badFlag.status, 2, `list --summary should exit 2, got ${badFlag.status}`);
  const badBody = JSON.parse(badFlag.stdout);
  assert.equal(badBody.ok, false);
  assert.equal(badBody.code, "invalid_arguments");
});

test("pskills install populates targets[].switched on mode switches while preserving targets[].repaired", (t) => {
  const sandboxRoot = mkdtempSync(join(tmpdir(), "pskills-switched-"));
  t.after(() => rmSync(sandboxRoot, { recursive: true, force: true }));
  const fakeHome = join(sandboxRoot, "home");
  mkdirSync(join(fakeHome, ".codex"), { recursive: true });
  mkdirSync(join(fakeHome, ".claude"), { recursive: true });
  const env = makeIsolatedEnv(fakeHome);

  const copyInstall = runPskills(
    ["install", "--agents", "codex,claude", "--skills", "story-workflow", "--mode", "copy", "--json"],
    { env },
  );
  assert.equal(copyInstall.status, 0, copyInstall.stdout + copyInstall.stderr);
  const copyJson = JSON.parse(copyInstall.stdout);
  assert.equal(copyJson.targets.length, 2);
  for (const row of copyJson.targets) {
    assert.deepEqual(row.created, ["story-workflow"]);
    assert.deepEqual(row.repaired, []);
    assert.deepEqual(row.switched, []);
  }

  const dryToLink = runPskills(
    ["install", "--agents", "codex,claude", "--skills", "story-workflow", "--mode", "link", "--dry-run", "--json"],
    { env },
  );
  assert.equal(dryToLink.status, 0, dryToLink.stdout + dryToLink.stderr);
  const dryToLinkJson = JSON.parse(dryToLink.stdout);
  assert.equal(dryToLinkJson.targets.length, 2);
  for (const row of dryToLinkJson.targets) {
    assert.deepEqual(row.repaired, ["story-workflow"]);
    assert.deepEqual(row.switched, ["story-workflow"]);
  }

  const applyToLink = runPskills(
    ["install", "--agents", "codex,claude", "--skills", "story-workflow", "--mode", "link", "--json"],
    { env },
  );
  assert.equal(applyToLink.status, 0, applyToLink.stdout + applyToLink.stderr);
  for (const row of JSON.parse(applyToLink.stdout).targets) {
    assert.deepEqual(row.repaired, ["story-workflow"]);
    assert.deepEqual(row.switched, ["story-workflow"]);
  }

  const repeatLink = runPskills(
    ["install", "--agents", "codex,claude", "--skills", "story-workflow", "--mode", "link", "--dry-run", "--json"],
    { env },
  );
  assert.equal(repeatLink.status, 0, repeatLink.stdout + repeatLink.stderr);
  for (const row of JSON.parse(repeatLink.stdout).targets) {
    assert.deepEqual(row.kept, ["story-workflow"]);
    assert.deepEqual(row.repaired, []);
    assert.deepEqual(row.switched, []);
  }

  const dryToCopy = runPskills(
    ["install", "--agents", "codex,claude", "--skills", "story-workflow", "--mode", "copy", "--dry-run", "--json"],
    { env },
  );
  assert.equal(dryToCopy.status, 0, dryToCopy.stdout + dryToCopy.stderr);
  for (const row of JSON.parse(dryToCopy.stdout).targets) {
    assert.deepEqual(row.repaired, ["story-workflow"]);
    assert.deepEqual(row.switched, ["story-workflow"]);
  }
});
