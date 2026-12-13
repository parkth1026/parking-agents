#!/usr/bin/env node
/**
 * Fixture tests for scripts/skill-install-copy.mjs (copy-install kernel, #260).
 * Everything runs under an os.tmpdir() sandbox with an injected host target
 * table (<tmp>/hostA/skills, <tmp>/hostB/skills); no real host dir is read or
 * written.
 *
 * Run: node --test tests/skills/test-skill-install-copy.mjs
 */

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, beforeEach, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { SKILL_LOCATIONS } from "../../scripts/agent-registry.mjs";
import {
  DRIFT,
  RECEIPT_FILE,
  STATE_DIR,
  artifactHash,
  installSkill,
  planInstall,
  readReceipt,
  recover,
  resolveSkillDir,
  scanTree,
  status,
  uninstallSkill,
} from "../../scripts/skill-install-copy.mjs";

const script = resolve(dirname(fileURLToPath(import.meta.url)), "../../scripts/skill-install-copy.mjs");
const sandbox = mkdtempSync(join(tmpdir(), "skill-install-copy-"));
after(() => rmSync(sandbox, { recursive: true, force: true }));

let n = 0;
let hosts;
let srcRoot;
beforeEach(() => {
  const base = join(sandbox, `case-${++n}`);
  hosts = { hostA: join(base, "hostA", "skills"), hostB: join(base, "hostB", "skills") };
  srcRoot = join(base, "src");
});

function writeTree(root, files) {
  for (const [rel, text] of Object.entries(files)) {
    const p = join(root, ...rel.split("/"));
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, text);
  }
}

function makeSkill(name = "demo", files = {}) {
  const dir = join(srcRoot, name);
  writeTree(dir, { "SKILL.md": `---\nname: ${name}\n---\nv1\n`, "references/a.md": "alpha\n", ...files });
  return resolveSkillDir(dir);
}

const stateOf = (host, skill) => status({ hosts, host, skills: [skill] }).find((r) => r.name === skill.name);
const installedDir = (host, name) => join(hosts[host], name);

function runCli(args, env = {}) {
  return spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: { ...process.env, ...env }, windowsHide: true });
}

test("AC-1 baseline preserves all location ids, including aliases of a shared path", () => {
  const out = join(srcRoot, "baseline.json");
  const env = { PARKING_AGENTS_HOME: srcRoot, XDG_CONFIG_HOME: "" };
  for (const { root } of SKILL_LOCATIONS) {
    for (const key of [...(root?.envVars ?? []), ...(root?.envFileVars ?? [])]) env[key] = "";
  }
  env.CLAUDE_CONFIG_DIR = join(srcRoot, ".agents");
  const shared = join(srcRoot, ".agents", "skills");
  writeTree(shared, { "external/SKILL.md": "untouched" });
  const cli = runCli(["baseline", "--out", out], env);
  assert.equal(cli.status, 0, cli.stderr);
  const data = readFileSync(out, "utf8");
  const rows = JSON.parse(data).locations;
  assert.deepEqual(rows.flatMap(r => r.locationIds).sort(), SKILL_LOCATIONS.map(l => l.id).sort());
  const row = rows.find(r => r.locationIds.includes("shared"));
  assert.ok(row.locationIds.includes("claude"));
  assert.equal(row.realDirs, 1);
  assert.deepEqual(readdirSync(shared), ["external"]);
  assert.equal(data.includes(JSON.stringify(srcRoot).slice(1, -1)), false);
});

describe("hash rule", () => {
  test("receipt excluded, paths sorted by bytes, raw bytes hashed", () => {
    const skill = makeSkill("hashing", { "B.md": "x", "a.md": "y" });
    const before = scanTree(skill.dir);
    assert.deepEqual(before.files.map((f) => f.path), ["B.md", "SKILL.md", "a.md", "references/a.md"]);
    assert.equal(before.artifact, artifactHash([...before.files].reverse()));
    const r = installSkill({ hosts, host: "hostA", skill });
    assert.equal(r.action, "installed");
    const installed = scanTree(installedDir("hostA", "hashing"), { strict: false });
    assert.equal(installed.artifact, before.artifact, "receipt does not enter the artifact hash");
    writeFileSync(join(skill.dir, "a.md"), "y\r\n");
    assert.notEqual(scanTree(skill.dir).artifact, before.artifact, "CRLF vs LF changes the hash");
  });

  test("receipt carries the #259 fields", () => {
    const skill = { ...makeSkill("fields"), tier: 2, upstreamHash: "sha256:up", rulesHash: "sha256:rules" };
    installSkill({ hosts, host: "hostA", skill });
    const r = readReceipt(installedDir("hostA", "fields"));
    assert.equal(r.schemaVersion, 1);
    assert.equal(r.source, skill.source);
    assert.match(r.source, /^local:/);
    assert.equal(r.name, "fields");
    assert.equal(r.target.host, "hostA");
    assert.equal(r.target.root, resolve(hosts.hostA));
    assert.deepEqual(Object.keys(r.hashes), ["upstream", "rules", "artifact"]);
    assert.equal(r.hashes.upstream, "sha256:up");
    assert.equal(r.hashes.rules, "sha256:rules");
    assert.ok(r.files.every((f) => f.path && Number.isInteger(f.size) && /^[0-9a-f]{64}$/.test(f.sha256)));
  });

  test("a changed upstream pin or rule updates the receipt even for identical files", () => {
    const skill = { ...makeSkill(), tier: 2, sourceRef: "v1", rulesHash: "r1" };
    installSkill({ hosts, host: "hostA", skill });
    for (const update of [{ sourceRef: "v2" }, { rulesHash: "r2" }]) {
      Object.assign(skill, update);
      assert.deepEqual(stateOf("hostA", skill).states, [DRIFT.SOURCE_UPDATED]);
      assert.equal(installSkill({ hosts, host: "hostA", skill, mode: "update" }).action, "updated");
      const st = stateOf("hostA", skill);
      assert.deepEqual(st.states, []);
      assert.equal(st.receipt.sourceRef, skill.sourceRef);
      assert.equal(st.receipt.hashes.rules, skill.rulesHash);
    }
  });
});

describe("AC-2 lifecycle in an isolated host table", () => {
  test("install / status / update / uninstall", () => {
    const skill = makeSkill("life");
    assert.equal(installSkill({ hosts, host: "hostA", skill }).action, "installed");
    assert.equal(installSkill({ hosts, host: "hostB", skill }).action, "installed");
    assert.deepEqual(stateOf("hostA", skill).states, []);
    assert.equal(installSkill({ hosts, host: "hostA", skill }).action, "unchanged");

    writeFileSync(join(skill.dir, "SKILL.md"), "---\nname: life\n---\nv2\n");
    assert.deepEqual(stateOf("hostA", skill).states, [DRIFT.SOURCE_UPDATED]);
    const up = installSkill({ hosts, host: "hostA", skill, mode: "update" });
    assert.equal(up.action, "updated");
    assert.match(readFileSync(join(installedDir("hostA", "life"), "SKILL.md"), "utf8"), /v2/);
    assert.deepEqual(stateOf("hostA", skill).states, []);
    assert.deepEqual(stateOf("hostB", skill).states, [DRIFT.SOURCE_UPDATED], "hostB is independent");

    assert.equal(uninstallSkill({ hosts, host: "hostA", name: "life" }).action, "uninstalled");
    assert.equal(existsSync(installedDir("hostA", "life")), false);
    assert.equal(stateOf("hostA", skill).kind, "absent");
    const log = readFileSync(join(hosts.hostA, STATE_DIR, "log.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l).op);
    assert.deepEqual(log, ["install", "update", "uninstall"]);
    for (const d of ["staging", "backup", "trash", "journal"]) {
      const p = join(hosts.hostA, STATE_DIR, d);
      assert.ok(!existsSync(p) || readdirSync(p).length === 0, `${d} is empty after commit`);
    }
  });

  test("CLI round trip with exit codes", () => {
    const skill = makeSkill("cli");
    const t = hosts.hostA;
    assert.equal(runCli(["install", "--target", t, "--skill-dir", skill.dir]).status, 0);
    const st = JSON.parse(runCli(["status", "--target", t, "--skill-dir", skill.dir, "--json"]).stdout);
    assert.equal(st[0].kind, "managed");
    assert.deepEqual(st[0].states, []);
    writeFileSync(join(skill.dir, "SKILL.md"), "cli v2");
    const update = runCli(["update", "--target", t, "--skill-dir", skill.dir, "--json"]);
    assert.equal(update.status, 0, update.stderr);
    assert.equal(JSON.parse(update.stdout).action, "updated");
    assert.equal(readFileSync(join(t, "cli", "SKILL.md"), "utf8"), "cli v2");
    assert.equal(runCli(["uninstall", "--target", t, "--name", "cli"]).status, 0);
    assert.equal(existsSync(join(t, "cli")), false);
  });
});

describe("AC-3 scenarios", () => {
  test("drift states coexist and status never mutates a managed copy", () => {
    const skill = makeSkill();
    installSkill({ hosts, host: "hostA", skill });
    const dir = installedDir("hostA", skill.name);
    writeTree(dir, { "SKILL.md": "edit", "note.txt": "personal" });
    rmSync(join(dir, "references", "a.md"));
    writeFileSync(join(skill.dir, "SKILL.md"), "upstream");
    const common = [DRIFT.LOCALLY_MODIFIED, DRIFT.MISSING, DRIFT.UNKNOWN_FILES];
    assert.deepEqual(stateOf("hostA", skill).states, [...common, DRIFT.SOURCE_UPDATED]);
    rmSync(join(skill.dir, "SKILL.md"));
    assert.deepEqual(stateOf("hostA", skill).states, [...common, DRIFT.SOURCE_UNREACHABLE]);
    assert.equal(installSkill({ hosts, host: "hostA", skill, force: true }).action, "blocked");
    assert.equal(readFileSync(join(dir, "note.txt"), "utf8"), "personal");
    assert.equal(readFileSync(join(dir, "SKILL.md"), "utf8"), "edit");
    assert.equal(existsSync(join(dir, "references", "a.md")), false);
  });

  test("initial install recovers after journal publication without a previous copy", () => {
    const skill = makeSkill();
    const args = ["install", "--target", hosts.hostA, "--skill-dir", skill.dir];
    assert.equal(runCli(args, { SKILL_INSTALL_COPY_CRASH_AT: "after-journal" }).status, 86);
    assert.equal(runCli(args).status, 0);
    assert.deepEqual(stateOf("hostA", skill).states, []);
    assert.equal(readReceipt(installedDir("hostA", skill.name)).source, skill.source);
  });

  test("1 tampered copy: status reports locally-modified and update refuses without --force", () => {
    const skill = makeSkill("tamper");
    installSkill({ hosts, host: "hostA", skill });
    writeFileSync(join(installedDir("hostA", "tamper"), "references", "a.md"), "local edit\n");
    writeFileSync(join(skill.dir, "references", "a.md"), "upstream edit\n");
    assert.deepEqual(stateOf("hostA", skill).states, [DRIFT.LOCALLY_MODIFIED, DRIFT.SOURCE_UPDATED]);
    const r = installSkill({ hosts, host: "hostA", skill, mode: "update" });
    assert.equal(r.action, "blocked");
    assert.match(r.reasons[0], /locally-modified: references\/a\.md/);
    assert.equal(readFileSync(join(installedDir("hostA", "tamper"), "references", "a.md"), "utf8"), "local edit\n");

    const forced = installSkill({ hosts, host: "hostA", skill, mode: "update", force: true });
    assert.equal(forced.action, "updated");
    assert.equal(readFileSync(join(forced.backup, "references", "a.md"), "utf8"), "local edit\n", "--force keeps the local copy as a backup");
    assert.deepEqual(stateOf("hostA", skill).states, []);
  });

  test("1b unknown files also block overwrite; deleted files are repaired", () => {
    const skill = makeSkill("unknown");
    installSkill({ hosts, host: "hostA", skill });
    rmSync(join(installedDir("hostA", "unknown"), "references", "a.md"));
    assert.deepEqual(stateOf("hostA", skill).states, [DRIFT.MISSING]);
    assert.equal(uninstallSkill({ hosts, host: "hostA", name: skill.name }).action, "blocked");
    assert.equal(installSkill({ hosts, host: "hostA", skill }).action, "repaired");
    writeFileSync(join(installedDir("hostA", "unknown"), "notes.txt"), "mine");
    assert.deepEqual(stateOf("hostA", skill).states, [DRIFT.UNKNOWN_FILES]);
    assert.equal(planInstall({ targetRoot: hosts.hostA, skill }).action, "blocked");
  });

  test("a copied receipt from another root or a damaged manifest cannot authorize replacement or removal", () => {
    const skill = makeSkill();
    installSkill({ hosts, host: "hostA", skill });
    const a = installedDir("hostA", skill.name);
    const b = installedDir("hostB", skill.name);
    cpSync(a, b, { recursive: true });
    const receipt = readReceipt(a);
    receipt.hashes.artifact = "sha256:" + "0".repeat(64);
    writeFileSync(join(a, RECEIPT_FILE), JSON.stringify(receipt));
    for (const host of ["hostA", "hostB"]) {
      assert.equal(installSkill({ hosts, host, skill, force: true }).action, "blocked");
      assert.equal(uninstallSkill({ hosts, host, name: skill.name }).action, "blocked");
      assert.ok(existsSync(join(hosts[host], skill.name, "SKILL.md")));
    }
  });

  test("uninstall rejects invalid names before writing any state", () => {
    mkdirSync(hosts.hostA, { recursive: true });
    const bad = runCli(["uninstall", "--target", hosts.hostA, "--name", "../outside"]);
    assert.equal(bad.status, 1);
    assert.deepEqual(readdirSync(hosts.hostA), []);
  });

  test("recovery never follows a linked state directory or removes unrelated files", () => {
    const root = hosts.hostA;
    writeTree(root, { [STATE_DIR + "/staging/other/note.txt"]: "keep" });
    recover({ targetRoot: root });
    assert.equal(readFileSync(join(root, STATE_DIR, "staging/other/note.txt"), "utf8"), "keep");
    mkdirSync(hosts.hostB, { recursive: true });
    symlinkSync(join(root, STATE_DIR), join(hosts.hostB, STATE_DIR), process.platform === "win32" ? "junction" : "dir");
    assert.throws(() => recover({ targetRoot: hosts.hostB }), /state/i);
  });

  test("2 same-name entry not created by this installer is refused", () => {
    const skill = makeSkill("clash");
    writeTree(installedDir("hostA", "clash"), { "SKILL.md": "---\nname: clash\n---\nhand-made\n" });
    const r = installSkill({ hosts, host: "hostA", skill, force: true });
    assert.equal(r.action, "blocked");
    assert.match(r.reasons[0], /did not create \(no receipt\)/);
    assert.match(readFileSync(join(installedDir("hostA", "clash"), "SKILL.md"), "utf8"), /hand-made/);

    const other = makeSkill("linked");
    mkdirSync(hosts.hostB, { recursive: true });
    symlinkSync(other.dir, installedDir("hostB", "linked"), process.platform === "win32" ? "junction" : "dir");
    const r2 = installSkill({ hosts, host: "hostB", skill: other });
    assert.equal(r2.action, "blocked");
    assert.match(r2.reasons[0], /link\/junction/);

    const different = join(srcRoot, "other", "owned");
    writeTree(different, { "SKILL.md": "unrelated" });
    const imposter = resolveSkillDir(different);
    installSkill({ hosts, host: "hostA", skill: makeSkill("owned") });
    const r3 = installSkill({ hosts, host: "hostA", skill: imposter });
    assert.equal(r3.action, "blocked");
    assert.match(r3.reasons[0], /installed from local:/);
    assert.equal(uninstallSkill({ hosts, host: "hostA", name: "clash" }).action, "blocked");
  });

  for (const [point, expected, content] of [
    ["after-journal", "rolled-back", /v1/],
    ["after-backup", "rolled-forward", /v2/],
    ["after-swap", "completed", /v2/],
    ["after-log", "completed", /v2/],
  ]) {
    test(`3 crash at ${point}: next run recovers (${expected})`, () => {
      const skill = makeSkill("crash");
      installSkill({ hosts, host: "hostA", skill });
      writeFileSync(join(skill.dir, "SKILL.md"), "---\nname: crash\n---\nv2\n");
      const child = runCli(["update", "--target", hosts.hostA, "--skill-dir", skill.dir], { SKILL_INSTALL_COPY_CRASH_AT: point });
      assert.equal(child.status, 86, "child died at the crash point");
      assert.ok(existsSync(join(hosts.hostA, STATE_DIR, "lock")), "dead process left its lock");
      assert.ok(existsSync(join(hosts.hostA, STATE_DIR, "journal", "crash.json")), "journal survives the crash");
      if (point === "after-backup") assert.equal(existsSync(installedDir("hostA", "crash")), false, "target gap between the two renames");

      const rec = recover({ hosts, host: "hostA" });
      assert.deepEqual(rec.actions, [{ name: "crash", result: expected }]);
      assert.deepEqual(recover({ hosts, host: "hostA" }), { actions: [], pending: [] });
      assert.match(readFileSync(join(installedDir("hostA", "crash"), "SKILL.md"), "utf8"), content);
      const st = stateOf("hostA", skill);
      assert.deepEqual(st.states.filter((s) => s !== DRIFT.SOURCE_UPDATED), [], "recovered copy matches its receipt");
      for (const d of ["staging", "backup", "journal"]) {
        const p = join(hosts.hostA, STATE_DIR, d);
        assert.ok(!existsSync(p) || readdirSync(p).length === 0, `${d} cleaned`);
      }
      assert.equal(installSkill({ hosts, host: "hostA", skill }).action, point === "after-journal" ? "updated" : "unchanged");
      const rows = readFileSync(join(hosts.hostA, STATE_DIR, "log.jsonl"), "utf8").trim().split("\n");
      assert.deepEqual(rows.map(line => JSON.parse(line).op), ["install", "update"]);
    });
  }

  test("3b recovery also runs implicitly at the start of the next install", () => {
    const skill = makeSkill("implicit");
    installSkill({ hosts, host: "hostA", skill });
    writeFileSync(join(skill.dir, "SKILL.md"), "---\nname: implicit\n---\nv2\n");
    assert.equal(runCli(["update", "--target", hosts.hostA, "--skill-dir", skill.dir], { SKILL_INSTALL_COPY_CRASH_AT: "after-backup" }).status, 86);
    const r = installSkill({ hosts, host: "hostA", skill, mode: "update" });
    assert.deepEqual(r.recovery.actions, [{ name: "implicit", result: "rolled-forward" }]);
    assert.equal(r.action, "unchanged");
  });

  test("forced update recovery never discards a local edit, even if keepBackup was flipped", () => {
    const skill = makeSkill();
    const root = hosts.hostA;
    installSkill({ targetRoot: root, skill });
    writeTree(join(root, skill.name), { "local.txt": "keep this" });
    writeTree(skill.dir, { "SKILL.md": "v2" });
    const args = ["update", "--target", root, "--skill-dir", skill.dir, "--force"];
    assert.equal(runCli(args, { SKILL_INSTALL_COPY_CRASH_AT: "after-swap" }).status, 86);
    const path = join(root, STATE_DIR, "journal", "demo.json");
    const original = readFileSync(path);
    const j = JSON.parse(original);
    const local = join(root, STATE_DIR, "backup", j.backup, "local.txt");
    assert.equal(j.keepBackup, true);
    writeFileSync(path, JSON.stringify({ ...j, keepBackup: false }));
    assert.equal(recover({ targetRoot: root }).pending.length, 1);
    assert.equal(readFileSync(local, "utf8"), "keep this");
    writeFileSync(path, original);
    assert.equal(recover({ targetRoot: root }).actions[0].result, "completed");
    assert.equal(readFileSync(local, "utf8"), "keep this");
    assert.deepEqual(stateOf("hostA", skill).states, []);
  });

  for (const changed of ["staging", "backup", "target", "journal"]) {
    test(`3 recovery stops on changed ${changed} and preserves the old copy`, () => {
      const skill = makeSkill();
      const root = hosts.hostA;
      installSkill({ targetRoot: root, skill });
      writeFileSync(join(skill.dir, "SKILL.md"), "v2");
      const crash = changed === "target" ? "after-swap" : "after-backup";
      const cmd = ["update", "--target", root, "--skill-dir", skill.dir];
      assert.equal(runCli(cmd, { SKILL_INSTALL_COPY_CRASH_AT: crash }).status, 86);
      const journal = join(root, STATE_DIR, "journal", "demo.json");
      const entry = JSON.parse(readFileSync(journal));
      const backup = join(root, STATE_DIR, "backup", entry.backup);
      const staged = join(root, STATE_DIR, "staging", entry.staged);
      if (changed === "journal") {
        writeFileSync(journal, JSON.stringify({ ...entry, staged: "../wrong" }));
      } else {
        const dir = { backup, staging: staged, target: join(root, "demo") }[changed];
        writeFileSync(join(dir, "notes.txt"), "edited after interruption");
      }
      const retry = runCli(cmd);
      assert.equal(retry.status, 1, retry.stdout);
      assert.ok(existsSync(journal));
      assert.match(readFileSync(join(backup, "SKILL.md"), "utf8"), /v1/);
      if (changed !== "target") assert.ok(existsSync(staged));
      assert.equal(recover({ targetRoot: root }).pending.length, 1);
    });
  }

  test("a lock with unknown ownership is never stolen", () => {
    writeTree(hosts.hostA, { [STATE_DIR + "/lock"]: "" });
    assert.throws(() => recover({ hosts, host: "hostA" }), /lock/);
    assert.ok(existsSync(join(hosts.hostA, STATE_DIR, "lock")));
  });

  test("3c a live lock holder blocks a second process", async () => {
    const skill = makeSkill("locked");
    installSkill({ hosts, host: "hostA", skill });
    const holder = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { windowsHide: true });
    try {
      writeTree(hosts.hostA, { [`${STATE_DIR}/lock/${holder.pid}-test-12345678`]: "" });
      assert.throws(() => installSkill({ hosts, host: "hostA", skill }), /another installer process/);
    } finally {
      holder.kill();
      rmSync(join(hosts.hostA, STATE_DIR, "lock"), { recursive: true, force: true });
    }
  });

  test("4 uninstall keeps a modified directory", () => {
    const skill = makeSkill("keep");
    installSkill({ hosts, host: "hostA", skill });
    writeFileSync(join(installedDir("hostA", "keep"), "SKILL.md"), "edited\n");
    const r = uninstallSkill({ hosts, host: "hostA", name: "keep" });
    assert.equal(r.action, "blocked");
    assert.equal(readFileSync(join(installedDir("hostA", "keep"), "SKILL.md"), "utf8"), "edited\n");
    assert.ok(existsSync(join(installedDir("hostA", "keep"), RECEIPT_FILE)));
  });

  for (const point of ["after-journal", "after-trash", "after-log"]) {
    test(`uninstall recovery at ${point} preserves a consistent receipt and log`, () => {
      const skill = makeSkill();
      const root = hosts.hostA;
      installSkill({ targetRoot: root, skill });
      const args = ["uninstall", "--target", root, "--name", skill.name];
      assert.equal(runCli(args, { SKILL_INSTALL_COPY_CRASH_AT: point }).status, 86);
      const expected = point === "after-journal" ? "rolled-back" : "completed";
      const r = recover({ targetRoot: root });
      assert.deepEqual(r, { actions: [{ name: skill.name, result: expected }], pending: [] });
      assert.equal(stateOf("hostA", skill).kind, point === "after-journal" ? "managed" : "absent");
      assert.deepEqual(readdirSync(join(root, STATE_DIR, "trash")), []);
      const log = readFileSync(join(root, STATE_DIR, "log.jsonl"), "utf8").trim().split("\n");
      assert.deepEqual(log.map(line => JSON.parse(line).op), point === "after-journal" ? ["install"] : ["install", "uninstall"]);
    });
  }

  for (const [label, holderCmd] of [
    ["node openSync (default share incl. delete)", (f) => [process.execPath, ["-e", `require('fs').openSync(${JSON.stringify(f)}, 'r+'); console.log('ready'); setInterval(()=>{},1000)`]]],
    ["PowerShell FileShare.None", (f) => ["powershell.exe", ["-NoProfile", "-Command", `$ErrorActionPreference='Stop'; $h=[IO.File]::Open('${f.replaceAll("'", "''")}','Open','ReadWrite','None'); 'ready'; Start-Sleep 20`]]],
  ]) {
    test(`AC-4 occupied target (${label}): update keeps the old version and reports deferred`, { skip: process.platform !== "win32" && "Windows-only file sharing semantics", timeout: 30000 }, async (t) => {
      const skill = makeSkill("occupied");
      installSkill({ hosts, host: "hostA", skill });
      writeFileSync(join(skill.dir, "SKILL.md"), "---\nname: occupied\n---\nv2\n");
      const [cmd, args] = holderCmd(join(installedDir("hostA", "occupied"), "references", "a.md"));
      const holder = spawn(cmd, args, { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
      const update = ["update", "--target", hosts.hostA, "--skill-dir", skill.dir, "--json"];
      const receipt = readReceipt(installedDir("hostA", skill.name));
      try {
        await new Promise((res, rej) => {
          holder.once("error", rej);
          holder.stdout.on("data", (d) => String(d).includes("ready") && res());
          holder.on("exit", (c) => rej(new Error(`holder exited ${c}`)));
        });
        const cli = runCli(update);
        assert.equal(cli.status, 75, cli.stderr + cli.stdout);
        const r = JSON.parse(cli.stdout);
        assert.equal(r.action, "deferred");
        assert.match(r.reasons[0], /old version kept/);
        assert.deepEqual(readReceipt(installedDir("hostA", skill.name)), receipt);
        assert.equal(holder.exitCode, null);
        t.diagnostic(`${label} -> exit ${cli.status}, ${r.action}, ${r.code}, ${r.reasons[0]}`);
        assert.match(readFileSync(join(installedDir("hostA", "occupied"), "SKILL.md"), "utf8"), /v1/);
        assert.equal(uninstallSkill({ hosts, host: "hostA", name: "occupied" }).action, "deferred");
        assert.equal(readFileSync(join(hosts.hostA, STATE_DIR, "log.jsonl"), "utf8").trim().split("\n").length, 1);
        for (const d of ["staging", "backup", "journal"]) {
          const p = join(hosts.hostA, STATE_DIR, d);
          assert.ok(!existsSync(p) || readdirSync(p).length === 0, `${d} left clean`);
        }
      } finally {
        if (holder.pid && holder.exitCode === null && holder.signalCode === null) {
          const exit = new Promise(res => holder.once("exit", res));
          holder.kill();
          await exit;
        }
      }
      const retry = runCli(update);
      assert.equal(retry.status, 0, retry.stderr);
      assert.equal(JSON.parse(retry.stdout).action, "updated");
      assert.match(readFileSync(join(installedDir("hostA", "occupied"), "SKILL.md"), "utf8"), /v2/);
      assert.deepEqual(stateOf("hostA", skill).states, []);
    });
  }

  test("5 source update is reported as source-updated; unreachable source too", () => {
    const skill = makeSkill("fresh");
    installSkill({ hosts, host: "hostA", skill });
    writeTree(skill.dir, { "references/new.md": "new\n" });
    assert.deepEqual(stateOf("hostA", skill).states, [DRIFT.SOURCE_UPDATED]);
    rmSync(skill.dir, { recursive: true });
    assert.deepEqual(stateOf("hostA", skill).states, [DRIFT.SOURCE_UNREACHABLE]);
    assert.deepEqual(status({ hosts, host: "hostA" }).find((r) => r.name === "fresh").states, [DRIFT.SOURCE_UNREACHABLE], "no resolver -> unreachable");
  });
});
