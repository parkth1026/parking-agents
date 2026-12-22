#!/usr/bin/env node
/**
 * Fixture tests for scripts/skill-install-copy.mjs (copy-install kernel, #260).
 * Everything runs under an os.tmpdir() sandbox with an injected host target
 * table (<tmp>/hostA/skills, <tmp>/hostB/skills); no real host dir is read or
 * written.
 *
 * Run: node --test tests/skills/test-skill-install-copy.mjs
 */

import fs from "node:fs";
import { createHash } from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { statSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, beforeEach, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { SKILL_LOCATIONS } from "../../scripts/agent-registry.mjs";
import { copyBatch } from "../../scripts/skill-install-batch.mjs";
import {
  DRIFT,
  RECEIPT_FILE,
  STATE_DIR,
  archiveSkill,
  adoptSkill,
  artifactHash,
  installSkill,
  inspect,
  inspectForeign,
  planInstall,
  readReceipt,
  recover,
  resolveSkillDir,
  restoreBackupSkill,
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
    assert.equal(installSkill({ targetRoot: t, skill: makeSkill("another") }).action, "installed");
    const st = JSON.parse(runCli(["status", "--target", t, "--skill-dir", skill.dir, "--json"]).stdout);
    assert.deepEqual(st.map(r => r.name), ["cli"]);
    assert.deepEqual(JSON.parse(runCli(["status", "--target", t, "--name", "cli", "--json"]).stdout).map(r => r.name), ["cli"]);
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
    for (const mode of ["install", "update"]) {
      assert.equal(installSkill({ hosts, host: "hostA", skill, mode }).action, "blocked");
      assert.equal(existsSync(join(hosts.hostA, skill.name, "references/a.md")), false);
    }
    assert.equal(installSkill({ hosts, host: "hostA", skill, mode: "repair" }).action, "repaired");
    assert.equal(readFileSync(join(hosts.hostA, skill.name, "references/a.md"), "utf8"), "alpha\n");
    writeFileSync(join(installedDir("hostA", "unknown"), "notes.txt"), "mine");
    assert.deepEqual(stateOf("hostA", skill).states, [DRIFT.UNKNOWN_FILES]);
    assert.equal(planInstall({ targetRoot: hosts.hostA, skill }).action, "blocked");
  });

  test("1c bytecode caches written by a running skill do not block updates; a shipped .pyc stays managed", () => {
    const skill = makeSkill("pycache", { "scripts/run.py": "print(1)\n", "vendor/legacy.pyc": "shipped\n" });
    for (const host of ["hostA", "hostB"]) {
      installSkill({ hosts, host, skill });
      writeTree(installedDir(host, "pycache"), { "scripts/__pycache__/run.cpython-314.pyc": "cache", "scripts/old.pyc": "cache" });
    }
    assert.deepEqual(stateOf("hostA", skill).localChanges, { added: [], modified: [], missing: [] });
    assert.equal(stateOf("hostA", skill).state, "synced");

    writeTree(skill.dir, { "scripts/run.py": "print(2)\n" });
    assert.equal(installSkill({ hosts, host: "hostA", skill, mode: "update" }).action, "updated");
    assert.equal(readFileSync(join(installedDir("hostA", "pycache"), "scripts/run.py"), "utf8"), "print(2)\n");

    // The copy already holds the newer source (synced by hand); only the receipt is stale.
    writeTree(installedDir("hostB", "pycache"), { "scripts/run.py": "print(2)\n" });
    assert.equal(stateOf("hostB", skill).state, "receipt-pending");
    assert.equal(planInstall({ targetRoot: hosts.hostB, skill }).action, "blocked");
    const plan = planInstall({ targetRoot: hosts.hostB, skill, mode: "refresh" });
    assert.equal(plan.action, "refresh");
    assert.equal(installSkill({ targetRoot: hosts.hostB, skill, mode: "refresh", expectedPreview: plan.preview }).receiptOnly, true);
    assert.equal(stateOf("hostB", skill).state, "synced");

    writeFileSync(join(installedDir("hostB", "pycache"), "vendor/legacy.pyc"), "edited");
    assert.deepEqual(stateOf("hostB", skill).modified, ["vendor/legacy.pyc"]);
    assert.equal(installSkill({ targetRoot: hosts.hostB, skill, mode: "update" }).action, "blocked");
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

describe("copy scope and preview (#262)", () => {
  function evidence(dir) {
    return scanTree(dir, { strict: false }).files.map(({ path }) => {
      const file = join(dir, path);
      const { ino, mtimeNs } = statSync(file, { bigint: true });
      return { path, ino, mtimeNs, bytes: readFileSync(file) };
    });
  }

  test("manual reconciliation refreshes only the receipt, with independent host states", () => {
    const skill = makeSkill("align", { "run.mjs": "v1" });
    const opts = { targetRoot: hosts.hostA, skill };
    for (const targetRoot of Object.values(hosts)) installSkill({ targetRoot, skill });
    const dir = installedDir("hostA", skill.name);
    const receipt = readFileSync(join(dir, RECEIPT_FILE));
    writeTree(dir, { "run.mjs": "local", "build/mine.tmp": "private" });
    let st = stateOf("hostA", skill);
    assert.equal(st.state, "local-changed");
    assert.deepEqual(st.localChanges.added, ["build/mine.tmp"]);
    assert.equal(st.installDir, dir);
    assert.equal(st.sourceDir, skill.dir);
    writeTree(skill.dir, { "run.mjs": "other" });
    st = stateOf("hostA", skill);
    assert.equal(st.state, "both-changed");
    assert.deepEqual(st.sourceChanges.modified, ["run.mjs"]);
    assert.equal(stateOf("hostB", skill).state, "source-changed");
    assert.equal(installSkill({ ...opts, mode: "refresh" }).action, "blocked");
    writeTree(skill.dir, { "run.mjs": "local", "build/mine.tmp": "private" });
    const plan = planInstall({ ...opts, mode: "refresh" });
    assert.equal(plan.status.state, "receipt-pending");
    assert.equal(plan.action, "refresh");
    assert.equal(installSkill({ ...opts, mode: "update" }).action, "blocked");
    assert.deepEqual(readFileSync(join(dir, RECEIPT_FILE)), receipt);
    const before = evidence(dir);
    const result = installSkill({ ...opts, mode: "refresh", expectedPreview: plan.preview });
    assert.equal(result.receiptOnly, true);
    assert.deepEqual(evidence(dir), before);
    assert.notDeepEqual(readFileSync(join(dir, RECEIPT_FILE)), receipt);
    assert.equal(stateOf("hostA", skill).state, "synced");
    assert.equal(stateOf("hostB", skill).state, "source-changed");
  });

  test("stale source, installed files, receipt and identity all invalidate previews", () => {
    const skill = makeSkill();
    const opts = { skill, targetRoot: hosts.hostA };
    installSkill(opts);
    const dir = installedDir("hostA", skill.name);
    writeTree(skill.dir, { "run.mjs": "v2" });
    for (const change of [
      () => writeTree(skill.dir, { "run.mjs": "v3" }),
      () => writeTree(dir, { "local.txt": "keep" }),
      () => writeTree(dir, { [RECEIPT_FILE]: JSON.stringify({ ...readReceipt(dir), sourceRef: "changed" }) }),
      () => { skill.rulesHash = "new"; },
    ]) {
      const expectedPreview = planInstall({ ...opts, force: true }).preview;
      change();
      const result = installSkill({ ...opts, force: true, expectedPreview });
      assert.equal(result.action, "blocked");
      assert.match(result.reasons[0], /preview/);
      assert.equal(uninstallSkill({ ...opts, name: skill.name, expectedPreview }).action, "blocked");
      assert.equal(existsSync(join(dir, "run.mjs")), false);
    }
    writeTree(skill.dir, { "local.txt": "keep" });
    writeTree(dir, { "run.mjs": "v3" });
    const expectedPreview = stateOf("hostA", skill).preview;
    writeTree(skill.dir, { "another": "other" });
    assert.equal(installSkill({ ...opts, mode: "refresh", expectedPreview }).action, "blocked");
    assert.equal(stateOf("hostA", skill).state, "both-changed");
  });

  test("absent history needs evidence, delegated and mismatched sources cannot write", () => {
    const skill = makeSkill();
    const opts = { skill, targetRoot: hosts.hostA };
    assert.equal(stateOf("hostA", skill).previousInstall, null);
    installSkill(opts);
    const imposter = { ...skill, source: "local:different" };
    assert.equal(stateOf("hostA", imposter).state, "source-mismatch");
    assert.equal(uninstallSkill({ ...opts, name: skill.name, skill: imposter }).action, "blocked");
    rmSync(installedDir("hostA", skill.name), { recursive: true });
    const st = stateOf("hostA", skill);
    assert.equal(st.state, "install-missing");
    assert.equal(st.previousInstall.op, "install");
    assert.deepEqual(st.allowedActions, ["restore"]);
    for (const force of [true, false]) assert.equal(installSkill({ ...opts, force }).action, "blocked");
    assert.equal(installSkill({ ...opts, mode: "restore", expectedPreview: st.preview }).action, "installed");
    assert.equal(uninstallSkill({ ...opts, name: skill.name }).action, "uninstalled");
    assert.equal(stateOf("hostA", skill).state, "absent");
    skill.delegated = { manager: "external", entry: "command" };
    assert.equal(stateOf("hostA", skill).state, "delegated");
    assert.equal(installSkill(opts).action, "blocked");
  });

  test("Git publishes tracked working bytes, admits selected new files and skips ignored files", () => {
    const dir = join(srcRoot, "skills/tools/sample");
    writeTree(dir, { "SKILL.md": "test", "bin/ssh-link.exe": "binary", "run.mjs": "base" });
    writeTree(srcRoot, { ".gitignore": "build/\n*.bak\n" });
    const git = (...args) => {
      const env = { ...process.env, HOME: sandbox, USERPROFILE: sandbox, GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: join(sandbox, "empty-config"), GIT_CEILING_DIRECTORIES: sandbox };
      for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR"]) delete env[key];
      const r = spawnSync("git", ["-c", "user.name=fixture", "-c", "user.email=test@example.invalid",
        "-c", "core.hooksPath=" + join(sandbox, "hooks"), ...args], { cwd: srcRoot, env, encoding: "utf8", windowsHide: true });
      assert.equal(r.status, 0, r.stderr);
    };
    git("init", "-q");
    git("add", ".");
    git("commit", "-qm", "fixture");
    const skill = resolveSkillDir(dir, { root: srcRoot });
    const opts = { targetRoot: hosts.hostA, skill };
    writeTree(dir, { "build/tmp.bin": "ignore", "old.bak": "ignore", "new.mjs": "dep", "run.mjs": "working" });
    const plan = planInstall(opts);
    assert.deepEqual(plan.status.publication.untracked, ["new.mjs"]);
    assert.deepEqual(plan.status.publication.dirty, ["run.mjs"]);
    assert.equal(installSkill(opts).action, "blocked");
    skill.includeUntracked = ["new.mjs"];
    writeTree(dir, { "prototype.mjs": "discard" });
    skill.excludeUntracked = ["prototype.mjs"];
    assert.equal(installSkill(opts).action, "installed");
    const dest = installedDir("hostA", skill.name);
    assert.deepEqual(readReceipt(dest).files.map(f => f.path), ["SKILL.md", "bin/ssh-link.exe", "new.mjs", "run.mjs"]);
    assert.equal(readFileSync(join(dest, "run.mjs"), "utf8"), "working");
    delete skill.includeUntracked;
    delete skill.excludeUntracked;
    assert.deepEqual(readReceipt(dest).excluded, ["prototype.mjs"]);
    assert.equal(stateOf("hostA", skill).state, "synced");
    writeTree(dir, { "another.mjs": "new unapproved" });
    assert.deepEqual(stateOf("hostA", skill).publication.pending, ["another.mjs"]);
    assert.equal(installSkill({ ...opts, mode: "update" }).action, "blocked");
    rmSync(join(dir, "another.mjs"));
    writeTree(srcRoot, { "unrelated": "other" });
    git("add", "unrelated");
    git("commit", "-qm", "unrelated");
    const st = stateOf("hostA", skill);
    assert.equal(st.state, "synced");
    assert.notEqual(st.publication.sourceRef, st.receipt.sourceRef);
    writeTree(dest, { "build/tmp.bin": "protect" });
    assert.equal(installSkill(opts).action, "blocked");
    assert.deepEqual(stateOf("hostA", skill).unknown, ["build/tmp.bin"]);
  });

  test("non-Git distribution fails closed without a complete, safe file list", () => {
    const dir = join(srcRoot, "skills/tools/dist");
    writeTree(dir, { "SKILL.md": "pkg", "build/cache": "ignored" });
    const skill = resolveSkillDir(dir, { root: srcRoot });
    const opts = { targetRoot: hosts.hostA, skill };
    assert.equal(installSkill(opts).action, "blocked");
    const manifest = paths => writeTree(srcRoot, { "config/skill-manifest.json": JSON.stringify({ "skills/tools/dist": paths }) });
    manifest(["SKILL.md"]);
    assert.equal(installSkill(opts).action, "installed");
    assert.equal(readReceipt(installedDir("hostA", "dist")).files.length, 1);
    for (const path of ["missing", "../outside", "SKILL.md", "C:/bad"]) {
      manifest(["SKILL.md", path]);
      assert.equal(installSkill({ ...opts, force: true }).action, "blocked");
      assert.equal(stateOf("hostA", skill).state, "unavailable");
    }
  });

  test("locked third-party files compare actual bytes independently of rules and commit", () => {
    const rel = "skills/third-party/vendor/demo";
    const dir = join(srcRoot, rel);
    writeTree(dir, { "SKILL.md": "one", "extra": "unmanaged" });
    const lock = (commit, configHash, tag = null) => writeTree(srcRoot, { "config/upstream-skills.lock.json": JSON.stringify({
      sources: { vendor: { commit, configHash, tag, generatorHash: "generator", files: {
        [rel + "/SKILL.md"]: createHash("sha256").update(readFileSync(join(dir, "SKILL.md"))).digest("hex")
      } } },
    }) });
    lock("c1", "r1");
    const skill = resolveSkillDir(dir, { root: srcRoot });
    const opts = { targetRoot: hosts.hostA, skill };
    assert.equal(installSkill(opts).action, "installed");
    const dest = installedDir("hostA", skill.name);
    assert.equal(existsSync(join(dest, "extra")), false);
    const before = evidence(dest);
    for (const pair of [["c2", "r1"], ["c2", "r2"], ["c2", "r2", "v2"], ["c2", "r2", null]]) {
      lock(...pair);
      const st = stateOf("hostA", skill);
      assert.equal(st.state, "version-changed");
      assert.equal(st.sourceChanged, false);
      assert.equal(installSkill({ ...opts, mode: "update" }).receiptOnly, true);
      assert.equal(readReceipt(dest).tag ?? null, pair[2] ?? null);
      assert.equal(stateOf("hostA", skill).state, "synced");
      assert.deepEqual(evidence(dest), before);
    }
    assert.equal(JSON.parse(readFileSync(join(hosts.hostA, STATE_DIR, "log.jsonl"), "utf8").trim().split("\n").at(-1)).op, "refresh");
    writeTree(dir, { "SKILL.md": "two" });
    assert.equal(installSkill(opts).action, "blocked");
    assert.match(stateOf("hostA", skill).publication.error, /lock/);
    lock("c2", "r2");
    const st = stateOf("hostA", skill);
    assert.equal(st.state, "source-changed");
    assert.equal(st.versionChanged, false);
    assert.equal(installSkill(opts).action, "updated");
    assert.equal(readFileSync(join(dest, "SKILL.md"), "utf8"), "two");
  });
});

test("batch refreshes locked versions and removes only safe retired repo receipts", () => {
  const targetRoot = hosts.hostA;
  const lockedRel = "skills/third-party/vendor/locked";
  const lockedDir = join(srcRoot, lockedRel);
  writeTree(lockedDir, { "SKILL.md": "locked skill\n" });
  const lockedHash = () => createHash("sha256").update(readFileSync(join(lockedDir, "SKILL.md"))).digest("hex");
  const writeLock = () => writeTree(srcRoot, { "config/upstream-skills.lock.json": JSON.stringify({
    sources: { vendor: { commit: "c2", configHash: "r2", tag: null, generatorHash: "g", files: {
      [lockedRel + "/SKILL.md"]: lockedHash(),
    } } },
  }) });
  writeLock();
  const locked = resolveSkillDir(lockedDir, { root: srcRoot });
  assert.equal(installSkill({ targetRoot, skill: locked }).action, "installed");
  writeTree(srcRoot, { "config/upstream-skills.lock.json": JSON.stringify({
    sources: { vendor: { commit: "c3", configHash: "r3", tag: null, generatorHash: "g", files: {
      [lockedRel + "/SKILL.md"]: lockedHash(),
    } } },
  }) });
  const refreshed = copyBatch({ target: targetRoot, all: [locked], selected: [locked.name], verb: "sync-set", root: srcRoot });
  assert.deepEqual(refreshed.repaired, [locked.name]);
  assert.equal(refreshed.bytesCopied, 0);
  assert.equal(inspect(targetRoot, locked.name, locked, undefined, { root: srcRoot }).state, "synced");

  const unslopDir = join(srcRoot, "skills/third-party/vendor/unslop");
  const tddDir = join(srcRoot, "skills/third-party/vendor/tdd");
  const keepDir = join(srcRoot, "skills/third-party/vendor/keep");
  writeTree(unslopDir, { "SKILL.md": "---\nname: unslop\n---\noriginal\n" });
  writeTree(tddDir, { "SKILL.md": "---\nname: tdd\n---\noriginal\n" });
  writeTree(keepDir, { "SKILL.md": "---\nname: keep\n---\nlive\n" });
  const lockedFiles = {};
  for (const [dir, paths] of [[unslopDir, ["SKILL.md"]], [tddDir, ["SKILL.md"]], [keepDir, ["SKILL.md"]]]) {
    for (const path of paths) {
      const rel = `${dir.slice(srcRoot.length + 1).replaceAll("\\", "/")}/${path}`;
      lockedFiles[rel] = createHash("sha256").update(readFileSync(join(dir, path))).digest("hex");
    }
  }
  writeTree(srcRoot, { "config/upstream-skills.lock.json": JSON.stringify({
    sources: { vendor: { commit: "c1", configHash: "r1", tag: null, generatorHash: "g", files: lockedFiles } },
  }) });
  const unslop = resolveSkillDir(unslopDir, { root: srcRoot });
  const tdd = resolveSkillDir(tddDir, { root: srcRoot });
  const keep = resolveSkillDir(keepDir, { root: srcRoot });
  for (const skill of [unslop, tdd, keep]) {
    const row = installSkill({ targetRoot, skill });
    assert.equal(row.action, "installed", `${skill.name}: ${row.reasons?.join(", ")}`);
  }
  assert.equal(uninstallSkill({ targetRoot, name: "keep", root: srcRoot }).action, "blocked");
  rmSync(unslopDir, { recursive: true, force: true });
  writeTree(tddDir, { ".install-name": "matt-tdd\n", "SKILL.md": "---\nname: matt-tdd\n---\nrenamed\n" });
  for (const path of [".install-name", "SKILL.md"]) {
    const rel = `skills/third-party/vendor/tdd/${path}`;
    lockedFiles[rel] = createHash("sha256").update(readFileSync(join(tddDir, path))).digest("hex");
  }
  delete lockedFiles["skills/third-party/vendor/unslop/SKILL.md"];
  writeTree(srcRoot, {
    "config/upstream-skills.lock.json": JSON.stringify({
      sources: { vendor: { commit: "c2", configHash: "r2", tag: null, generatorHash: "g", files: lockedFiles } },
    }),
    "config/skill-lifecycle.json": JSON.stringify({
      schemaVersion: 1,
      retired: [
        { name: "unslop", source: "parking-agents:skills/third-party/vendor/unslop" },
        { name: "tdd", source: "parking-agents:skills/third-party/vendor/tdd", renamedTo: "matt-tdd" },
      ],
    }),
  });
  const retiredSet = [keep];
  for (const name of ["unslop", "tdd"]) {
    const state = inspect(targetRoot, name, null, undefined, { root: srcRoot });
    assert.equal(state.state, "retired");
    assert.deepEqual(state.allowedActions, ["uninstall"]);
  }
  const unslopCopy = join(targetRoot, "unslop");
  writeFileSync(join(unslopCopy, "SKILL.md"), "local edit\n");
  const tddCopy = join(targetRoot, "tdd");
  rmSync(join(tddCopy, "SKILL.md"));
  assert.equal(inspect(targetRoot, "unslop", null, undefined, { root: srcRoot }).state, "local-changed");
  const protectedBatch = copyBatch({ target: targetRoot, all: retiredSet, selected: ["keep"], verb: "sync-set", root: srcRoot });
  assert.ok(protectedBatch.skippedConflict.includes("unslop"));
  assert.equal(readFileSync(join(unslopCopy, "SKILL.md"), "utf8"), "local edit\n");
  assert.equal(inspect(targetRoot, "tdd", null, undefined, { root: srcRoot }).state, "local-changed");
  const deletedBatch = copyBatch({ target: targetRoot, all: retiredSet, selected: ["keep"], verb: "sync-set", root: srcRoot });
  assert.ok(deletedBatch.skippedConflict.includes("tdd"));
  assert.equal(existsSync(join(tddCopy, "SKILL.md")), false);
  writeFileSync(join(tddCopy, "SKILL.md"), "---\nname: tdd\n---\noriginal\n");
  writeFileSync(join(unslopCopy, "SKILL.md"), "---\nname: unslop\n---\noriginal\n");
  const foreignDir = join(targetRoot, "foreign");
  writeTree(foreignDir, { "SKILL.md": "foreign\n" });

  // Named uninstall with sweepRetired: false must NOT sweep unselected retired skills even when all active skills are selected
  const dryNamed = copyBatch({ target: targetRoot, all: [keep], selected: ["keep"], verb: "uninstall", sweepRetired: false, dryRun: true, root: srcRoot });
  assert.deepEqual(dryNamed.removed, ["keep"]);
  assert.equal(existsSync(unslopCopy), true);

  // Stale preview on retired skill skips removal without modifying disk
  const staleBatch = copyBatch({ target: targetRoot, all: [keep], selected: ["unslop"], verb: "uninstall", expected: { unslop: "uninstall/sha256:0" }, root: srcRoot });
  assert.ok(staleBatch.skippedConflict.includes("unslop"));
  assert.equal(existsSync(unslopCopy), true);

  const explicit = copyBatch({ target: targetRoot, all: [keep], selected: ["unslop"], verb: "uninstall", root: srcRoot });
  assert.ok(explicit.removed.includes("unslop"));
  assert.equal(existsSync(unslopCopy), false);

  // Replacement conflict guard: if matt-tdd is blocked by a foreign dir, keep old tdd intact
  const mattTdd = resolveSkillDir(tddDir, { root: srcRoot });
  const mattForeign = join(targetRoot, "matt-tdd");
  writeTree(mattForeign, { "SKILL.md": "foreign collision\n" });
  const blockedRename = copyBatch({ target: targetRoot, all: [keep, mattTdd], selected: ["keep", "matt-tdd"], verb: "sync-set", root: srcRoot });
  assert.ok(blockedRename.skippedConflict.includes("matt-tdd"));
  assert.ok(blockedRename.skippedConflict.includes("tdd"));
  assert.equal(existsSync(tddCopy), true);
  rmSync(mattForeign, { recursive: true, force: true });

  const sync = { target: targetRoot, all: [keep, mattTdd], selected: ["keep", "matt-tdd"], verb: "sync-set", root: srcRoot };
  assert.deepEqual(copyBatch(sync).heldBack, ["tdd"]);
  assert.equal(existsSync(tddCopy), true);
  const preview = copyBatch({ ...sync, dryRun: true });
  const batch = copyBatch({ ...sync, expected: preview.previews });
  assert.deepEqual(batch.removed, ["tdd"]);
  assert.equal(existsSync(join(targetRoot, "matt-tdd")), true);
  assert.equal(existsSync(join(targetRoot, "keep")), true);
  assert.equal(readFileSync(join(foreignDir, "SKILL.md"), "utf8"), "foreign\n");
});

test("retirement allowlist prevents cross-clone deletion, missing locked file deletion, and respects busy/symlink guards", async () => {
  const { deriveView } = await import("../../scripts/skill-install-state.mjs");
  // P3-1: busy takes precedence over retired
  assert.deepEqual(deriveView({
    kind: "managed", retired: true, localChanged: false, busy: ["SKILL.md"],
    modified: [], unknown: [], missingFiles: [], publication: {},
  }), { state: "unavailable", allowedActions: [] });

  const targetRoot = hosts.hostB;
  const cloneA = join(srcRoot, "cloneA");
  const cloneB = join(srcRoot, "cloneB");
  writeTree(join(cloneA, "skills/pub/base"), { "SKILL.md": "---\nname: base\n---\nbase\n" });
  writeTree(join(cloneB, "skills/pub/base"), { "SKILL.md": "---\nname: base\n---\nbase\n" });
  writeTree(join(cloneB, "skills/pub/newx"), { "SKILL.md": "---\nname: newx\n---\nnewx\n" });
  writeTree(cloneA, { "config/skill-lifecycle.json": JSON.stringify({ schemaVersion: 1, retired: [] }) });

  const baseA = resolveSkillDir(join(cloneA, "skills/pub/base"), { root: cloneA, manifest: ["SKILL.md"] });
  const newxB = resolveSkillDir(join(cloneB, "skills/pub/newx"), { root: cloneB, manifest: ["SKILL.md"] });
  assert.equal(installSkill({ targetRoot, skill: baseA, root: cloneA }).action, "installed");
  assert.equal(installSkill({ targetRoot, skill: newxB, root: cloneB }).action, "installed");

  // Clone A does not know about newx and has not retired it -> must NEVER delete newx
  const stFromA = inspect(targetRoot, "newx", null, undefined, { root: cloneA });
  assert.equal(stFromA.retired, false);
  assert.equal(stFromA.state, "unavailable");
  const syncA = copyBatch({ target: targetRoot, all: [baseA], selected: ["base"], verb: "sync-set", root: cloneA });
  assert.deepEqual(syncA.removed, []);
  assert.equal(existsSync(join(targetRoot, "newx", "SKILL.md")), true);

  // Missing working-tree SKILL.md while still present in upstream-skills.lock.json -> unavailable, NOT retired
  const lockedRel = "skills/third-party/v/still-locked";
  const lockedDir = join(cloneA, lockedRel);
  writeTree(lockedDir, { "SKILL.md": "---\nname: still-locked\n---\nv1\n" });
  const digest = createHash("sha256").update(readFileSync(join(lockedDir, "SKILL.md"))).digest("hex");
  writeTree(cloneA, {
    "config/upstream-skills.lock.json": JSON.stringify({
      sources: { v: { commit: "c1", configHash: "r1", tag: null, generatorHash: "g", files: { [lockedRel + "/SKILL.md"]: digest } } },
    }),
    "config/skill-lifecycle.json": JSON.stringify({
      schemaVersion: 1,
      retired: [{ name: "still-locked", source: "parking-agents:" + lockedRel }],
    }),
  });
  const stillLocked = resolveSkillDir(lockedDir, { root: cloneA });
  assert.equal(installSkill({ targetRoot, skill: stillLocked, root: cloneA }).action, "installed");
  rmSync(join(lockedDir, "SKILL.md"));
  const missingWorking = inspect(targetRoot, "still-locked", null, undefined, { root: cloneA });
  assert.equal(missingWorking.retired, false);
  assert.equal(missingWorking.state, "unavailable");

  // Symlink / junction under a retired skill name is never removed by copyBatch
  writeTree(cloneA, {
    "config/skill-lifecycle.json": JSON.stringify({
      schemaVersion: 1,
      retired: [{ name: "linked-retired", source: "parking-agents:skills/pub/linked-retired" }],
    }),
  });
  const extTarget = join(srcRoot, "ext-retired-link");
  writeTree(extTarget, { "SKILL.md": "external\n" });
  symlinkSync(extTarget, join(targetRoot, "linked-retired"), process.platform === "win32" ? "junction" : "dir");
  const sweepLink = copyBatch({ target: targetRoot, all: [baseA], selected: ["base"], verb: "sync-set", root: cloneA });
  assert.equal(sweepLink.removed.includes("linked-retired"), false);
  assert.equal(existsSync(join(extTarget, "SKILL.md")), true);
});

test("preservedUserFiles keeps user customization synced, carries it across updates, and blocks silent uninstall", () => {
  const targetRoot = join(srcRoot, "hostC");
  const repo = join(srcRoot, "customRepo");
  const rel = "skills/third-party/kit/kit";
  const dir = join(repo, rel);
  const writeKit = (body, commit) => {
    writeTree(dir, { "SKILL.md": `---\nname: kit\n---\n${body}\n` });
    const h = createHash("sha256").update(readFileSync(join(dir, "SKILL.md"))).digest("hex");
    writeTree(repo, {
      "config/upstream-skills.lock.json": JSON.stringify({
        sources: { kit: { commit, configHash: "r1", tag: null, generatorHash: "g", files: { [rel + "/SKILL.md"]: h } } },
      }),
      "config/skill-lifecycle.json": JSON.stringify({
        schemaVersion: 1,
        retired: [],
        preservedUserFiles: { ["parking-agents:" + rel]: ["skill-customized.md"] },
      }),
    });
  };
  writeKit("v1", "c1");
  const skill = resolveSkillDir(dir, { root: repo });
  assert.equal(installSkill({ targetRoot, skill, root: repo }).action, "installed");

  const customPath = join(targetRoot, "kit", "skill-customized.md");
  writeFileSync(customPath, "# My custom rules\n", "utf8");
  const stSynced = inspect(targetRoot, "kit", skill, undefined, { root: repo });
  assert.equal(stSynced.state, "synced");
  assert.deepEqual(stSynced.preservedUserFiles, ["skill-customized.md"]);
  assert.deepEqual(stSynced.allowedActions, []);
  assert.equal(uninstallSkill({ targetRoot, name: "kit", skill, root: repo }).action, "blocked");

  // Upstream update carries skill-customized.md forward untouched
  writeKit("v2", "c2");
  const stUpdated = inspect(targetRoot, "kit", skill, undefined, { root: repo });
  assert.equal(stUpdated.state, "source-changed");
  assert.deepEqual(stUpdated.allowedActions, ["update"]);
  const preview = copyBatch({ target: targetRoot, all: [skill], selected: ["kit"], verb: "install", dryRun: true, root: repo });
  assert.deepEqual(preview.changes[0].preserved, ["skill-customized.md"]);
  assert.deepEqual(preview.changes[0].removed, []);
  const upd = installSkill({ targetRoot, skill, mode: "update", root: repo });
  assert.equal(upd.action, "updated");
  assert.match(readFileSync(join(targetRoot, "kit", "SKILL.md"), "utf8"), /v2/);
  assert.equal(readFileSync(customPath, "utf8"), "# My custom rules\n");
  assert.equal(inspect(targetRoot, "kit", skill, undefined, { root: repo }).state, "synced");
});

test("one source read per file across targets per refresh, writes recheck independently", t => {
  const skill = makeSkill("shared", { "run.mjs": "abc" });
  for (const targetRoot of Object.values(hosts)) installSkill({ targetRoot, skill });
  const expected = scanTree(skill.dir).files;
  const reads = [];
  const read = fs.readFileSync;
  const spy = t.mock.method(fs, "readFileSync", (file, ...args) => {
    const bytes = read(file, ...args);
    if (String(file).startsWith(skill.dir)) reads.push([file, bytes.length]);
    return bytes;
  });
  syncBuiltinESMExports();
  try {
    const cache = new Map();
    const opts = { targetRoot: hosts.hostA, skill, cache };
    for (const targetRoot of Object.values(hosts)) status({ targetRoot, skills: [skill], cache });
    const plan = planInstall(opts);
    assert.deepEqual(reads.sort(), expected.map(f => [join(skill.dir, f.path), f.size]).sort());
    writeTree(skill.dir, { "run.mjs": "new" });
    assert.equal(installSkill({ ...opts, expectedPreview: plan.preview }).action, "blocked");
    assert.equal(readFileSync(join(hosts.hostA, skill.name, "run.mjs"), "utf8"), "abc");
  } finally {
    spy.mock.restore();
    syncBuiltinESMExports();
  }
});

test("a target nested in the source never creates installer state", () => {
  const skill = makeSkill();
  const targetRoot = join(skill.dir, "nested");
  assert.equal(planInstall({ targetRoot, skill }).action, "blocked");
  assert.equal(installSkill({ targetRoot, skill }).action, "blocked");
  assert.equal(existsSync(targetRoot), false);
});

test("co-deleted file in local copy and upstream v2 can be force-replaced with backup (no deadlock)", () => {
  const fakeRepo = join(srcRoot, "deadlock-repo");
  const dir = join(fakeRepo, "skills", "pub", "alpha");
  const targetRoot = hosts.hostA;
  writeTree(dir, { "SKILL.md": "---\nname: alpha\n---\nv1\n", "legacy.md": "old\n" });
  const v1 = resolveSkillDir(dir, { root: fakeRepo, manifest: ["SKILL.md", "legacy.md"] });
  assert.equal(installSkill({ targetRoot, skill: v1, root: fakeRepo }).action, "installed");

  rmSync(join(targetRoot, "alpha", "legacy.md"));
  rmSync(join(dir, "legacy.md"));
  writeTree(dir, { "SKILL.md": "---\nname: alpha\n---\nv2\n" });
  const v2 = resolveSkillDir(dir, { root: fakeRepo, manifest: ["SKILL.md"] });

  // Non-forced update/repair still refuse silent replacement
  assert.equal(installSkill({ targetRoot, skill: v2, mode: "update", root: fakeRepo }).action, "blocked");
  assert.equal(installSkill({ targetRoot, skill: v2, mode: "repair", root: fakeRepo }).action, "blocked");

  // Forced repair/update (Web UI 'replace' / CLI --force) breaks out cleanly and keeps backup
  const replaced = installSkill({ targetRoot, skill: v2, mode: "repair", force: true, root: fakeRepo });
  assert.equal(replaced.action, "updated");
  assert.ok(replaced.backup && existsSync(join(replaced.backup, "SKILL.md")));
  assert.match(readFileSync(join(replaced.backup, "SKILL.md"), "utf8"), /v1/);
  assert.match(readFileSync(join(targetRoot, "alpha", "SKILL.md"), "utf8"), /v2/);
  assert.equal(inspect(targetRoot, "alpha", v2, undefined, { root: fakeRepo }).state, "synced");
});

test("distribution skill-manifest works in isolated fixtures (staged index, partial GIT_INDEX_FILE, symlink mode 120000, non-Git tarball) and caches missing git", async () => {
  const { checkSkillManifest, computeSkillManifest, writeSkillManifest } = await import(
    "../../scripts/build-skill-manifest.mjs"
  );
  const { publication } = await import("../../scripts/skill-install-publication.mjs");

  const gitFixture = join(srcRoot, "manifest-repo");
  writeTree(gitFixture, {
    "skills/pub/alpha/SKILL.md": "---\nname: alpha\n---\nalpha\n",
    "skills/pub/alpha/nested/SKILL.md": "nested fixture doc\n",
    "skills/pub/beta/SKILL.md": "---\nname: beta\n---\nbeta\n",
  });
  const gitCleanEnv = { ...process.env };
  for (const k of ["GIT_DIR", "GIT_COMMON_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX"]) delete gitCleanEnv[k];
  const runGit = (args, extraEnv = {}) => {
    const r = spawnSync("git", args, {
      cwd: gitFixture,
      env: { ...gitCleanEnv, ...extraEnv },
      encoding: "utf8",
      windowsHide: true,
    });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    return r.stdout;
  };
  runGit(["init", "-q"]);
  runGit(["config", "user.email", "test@example.com"]);
  runGit(["config", "user.name", "Test"]);
  runGit(["add", "skills"]);
  runGit(["commit", "-q", "-m", "init"]);

  // Nested SKILL.md stays inside parent skill alpha rather than creating a second nested skill root
  const written = writeSkillManifest(gitFixture);
  assert.deepEqual(written, {
    "skills/pub/alpha": ["SKILL.md", "nested/SKILL.md"],
    "skills/pub/beta": ["SKILL.md"],
  });
  assert.equal(checkSkillManifest(gitFixture).ok, true);

  // Staged check MUST fail when config/skill-manifest.json is untracked (not git added)
  const untrackedStaged = checkSkillManifest(gitFixture, { staged: true, env: gitCleanEnv });
  assert.equal(untrackedStaged.ok, false);
  assert.match(untrackedStaged.reason, /暂存区缺少 config\/skill-manifest\.json/);

  runGit(["add", "config/skill-manifest.json"]);
  assert.equal(checkSkillManifest(gitFixture, { staged: true, env: gitCleanEnv }).ok, true);
  runGit(["commit", "-q", "-m", "add manifest"]);

  // Working-tree deleted file that is still tracked in Git index remains in computed manifest
  rmSync(join(gitFixture, "skills", "pub", "alpha", "nested", "SKILL.md"));
  assert.deepEqual(computeSkillManifest(gitFixture, { staged: true, env: gitCleanEnv })["skills/pub/alpha"], [
    "SKILL.md",
    "nested/SKILL.md",
  ]);
  writeTree(gitFixture, { "skills/pub/alpha/nested/SKILL.md": "nested fixture doc\n" });

  // Partial commit temporary GIT_INDEX_FILE: staging new skill + manifest in main index, but committing only manifest in temp index must fail
  writeTree(gitFixture, { "skills/pub/gamma/SKILL.md": "---\nname: gamma\n---\n" });
  runGit(["add", "skills/pub/gamma/SKILL.md"]);
  writeSkillManifest(gitFixture);
  runGit(["add", "config/skill-manifest.json"]);
  assert.equal(checkSkillManifest(gitFixture, { staged: true, env: gitCleanEnv }).ok, true);

  const partialIndex = join(srcRoot, "partial.index");
  runGit(["read-tree", "HEAD"], { GIT_INDEX_FILE: partialIndex });
  runGit(["add", "config/skill-manifest.json"], { GIT_INDEX_FILE: partialIndex });
  const partialRes = checkSkillManifest(gitFixture, {
    staged: true,
    env: { ...gitCleanEnv, GIT_INDEX_FILE: partialIndex },
  });
  assert.equal(partialRes.ok, false);
  assert.match(partialRes.reason, /多余技能.*skills\/pub\/gamma/);

  // Tracked symlink (Git mode 120000) in index is rejected directly from index mode even if deleted on disk
  const symlinkIndex = join(srcRoot, "symlink.index");
  runGit(["read-tree", "HEAD"], { GIT_INDEX_FILE: symlinkIndex });
  const blobHash = runGit(["hash-object", "-w", "--stdin"], {}).trim() ||
    spawnSync("git", ["hash-object", "-w", join(gitFixture, "skills/pub/beta/SKILL.md")], {
      cwd: gitFixture,
      env: gitCleanEnv,
      encoding: "utf8",
    }).stdout.trim();
  runGit(
    ["update-index", "--add", "--cacheinfo", `120000,${blobHash},skills/pub/beta/evil-link.md`],
    { GIT_INDEX_FILE: symlinkIndex },
  );
  assert.throws(
    () => computeSkillManifest(gitFixture, { staged: true, env: { ...gitCleanEnv, GIT_INDEX_FILE: symlinkIndex } }),
    /tracked symlink not allowed/,
  );

  // 1. Non-Git tarball directory works for both checkSkillManifest (distribution disk mode) and installSkill
  const zipRoot = join(srcRoot, "zip-dist");
  cpSync(join(gitFixture, "skills"), join(zipRoot, "skills"), { recursive: true });
  cpSync(join(gitFixture, "config", "skill-manifest.json"), join(zipRoot, "config", "skill-manifest.json"));
  const distCheck = checkSkillManifest(zipRoot);
  assert.equal(distCheck.ok, true);
  assert.equal(distCheck.mode, "distribution");

  const zipSkill = resolveSkillDir(join(zipRoot, "skills", "pub", "alpha"), { root: zipRoot });
  assert.equal(installSkill({ targetRoot: hosts.hostA, skill: zipSkill, root: zipRoot }).action, "installed");
  assert.equal(inspect(hosts.hostA, "alpha", zipSkill, undefined, { root: zipRoot }).state, "synced");

  // 2. Repo with .git on disk but no git binary on PATH caches ENOENT in cache and sets fallback="manifest"
  const savedPath = process.env.PATH;
  const savedPathWin = process.env.Path;
  try {
    process.env.PATH = "";
    process.env.Path = "";
    const sharedCache = new Map();
    const gitAlpha = resolveSkillDir(join(gitFixture, "skills", "pub", "alpha"), { root: gitFixture });
    const gitBeta = resolveSkillDir(join(gitFixture, "skills", "pub", "beta"), { root: gitFixture });
    const pubA = publication(gitAlpha, sharedCache);
    const pubB = publication(gitBeta, sharedCache);
    assert.equal(pubA.fallback, "manifest");
    assert.equal(pubB.fallback, "manifest");
    assert.equal(sharedCache.get("git:" + gitFixture), null);
  } finally {
    if (savedPath === undefined) delete process.env.PATH;
    else process.env.PATH = savedPath;
    if (savedPathWin === undefined) delete process.env.Path;
    else process.env.Path = savedPathWin;
  }

  // 3. copyBatch separates source error (skippedSource) from target foreign conflict (skippedConflict)
  const brokenDir = join(zipRoot, "skills", "pub", "unlisted");
  writeTree(brokenDir, { "SKILL.md": "---\nname: unlisted\n---\n" });
  writeTree(join(hosts.hostA, "foreign-one"), { "SKILL.md": "foreign\n" });
  const unlisted = { name: "unlisted", dir: brokenDir };
  const conflictSkill = { name: "foreign-one", dir: join(zipRoot, "skills", "pub", "beta") };
  const batch = copyBatch({
    target: hosts.hostA,
    all: [unlisted, conflictSkill],
    selected: ["unlisted", "foreign-one"],
    verb: "install",
    root: zipRoot,
  });
  assert.deepEqual(batch.skippedSource, ["unlisted"]);
  assert.deepEqual(batch.skippedConflict, ["foreign-one"]);
});

test("force replacement carries preservedUserFiles while keeping backup, and archive/restore enforce snapshot, symlink safety, and log.jsonl consistency", () => {
  const repo = join(srcRoot, "lifecycle-repo");
  const kitDir = join(repo, "skills", "pub", "kit");
  writeTree(repo, {
    "config/skill-lifecycle.json": JSON.stringify({
      schemaVersion: 1,
      retired: [{ name: "old-kit", source: "parking-agents:skills/pub/old-kit", retiredIn: "1111111" }],
      preservedUserFiles: {
        "parking-agents:skills/pub/kit": ["skill-customized.md"],
        "parking-agents:skills/pub/old-kit": ["user-prefs.md"],
      },
    }),
    "skills/pub/kit/SKILL.md": "---\nname: kit\n---\nv1\n",
  });
  const targetRoot = hosts.hostA;
  const v1 = resolveSkillDir(kitDir, { root: repo, manifest: ["SKILL.md"] });
  assert.equal(installSkill({ targetRoot, skill: v1, root: repo }).action, "installed");

  // User adds preserved customization file AND modifies SKILL.md
  writeFileSync(join(targetRoot, "kit", "skill-customized.md"), "my custom rules\n");
  writeFileSync(join(targetRoot, "kit", "SKILL.md"), "---\nname: kit\n---\nlocally modified\n");
  writeFileSync(join(kitDir, "SKILL.md"), "---\nname: kit\n---\nv2\n");
  const v2 = resolveSkillDir(kitDir, { root: repo, manifest: ["SKILL.md"] });

  const replaced = installSkill({ targetRoot, skill: v2, mode: "repair", force: true, root: repo });
  assert.equal(replaced.action, "updated");
  // Preserved customization file MUST survive in active copy AND exist in backup
  assert.equal(readFileSync(join(targetRoot, "kit", "skill-customized.md"), "utf8"), "my custom rules\n");
  assert.equal(readFileSync(join(targetRoot, "kit", "SKILL.md"), "utf8"), "---\nname: kit\n---\nv2\n");
  assert.equal(readFileSync(join(replaced.backup, "skill-customized.md"), "utf8"), "my custom rules\n");
  assert.match(readFileSync(join(replaced.backup, "SKILL.md"), "utf8"), /locally modified/);
  assert.equal(inspect(targetRoot, "kit", v2, undefined, { root: repo }).state, "synced");

  // Restore validation: tamper backup -> blocked without touching active copy
  const backupBase = join(srcRoot, "external-backups", "skills", "hostA");
  const movedBackup = join(backupBase, "kit-backup");
  mkdirSync(backupBase, { recursive: true });
  cpSync(replaced.backup, movedBackup, { recursive: true });
  const allowedBases = [{ baseRoot: join(srcRoot, "external-backups"), parentDir: backupBase }];

  // Case A: regular file masquerading as backup dir -> blocked, target intact
  const fileBackup = join(backupBase, "file-backup");
  writeFileSync(fileBackup, "not a directory");
  const blockedFile = restoreBackupSkill({
    targetRoot,
    name: "kit",
    backupSrc: fileBackup,
    allowedBases,
    expectedBackupSnapshot: replaced.backupSnapshot,
    allowOverwriteManaged: true,
    replacedSnapshot: replaced.installedSnapshot,
    skill: v2,
    root: repo,
  });
  assert.equal(blockedFile.action, "blocked");
  assert.equal(readFileSync(join(targetRoot, "kit", "SKILL.md"), "utf8"), "---\nname: kit\n---\nv2\n");

  // Case B: symlink masquerading as backup dir -> blocked, target intact
  const linkBackupPath = join(backupBase, "link-backup");
  symlinkSync(movedBackup, linkBackupPath, process.platform === "win32" ? "junction" : "dir");
  const blockedLink = restoreBackupSkill({
    targetRoot,
    name: "kit",
    backupSrc: linkBackupPath,
    allowedBases,
    expectedBackupSnapshot: replaced.backupSnapshot,
    allowOverwriteManaged: true,
    replacedSnapshot: replaced.installedSnapshot,
    skill: v2,
    root: repo,
  });
  assert.equal(blockedLink.action, "blocked");

  // Case C: tampered file inside backup -> blocked, target intact
  writeFileSync(join(movedBackup, "SKILL.md"), "tampered!\n");
  const blockedTamper = restoreBackupSkill({
    targetRoot,
    name: "kit",
    backupSrc: movedBackup,
    allowedBases,
    expectedBackupSnapshot: replaced.backupSnapshot,
    allowOverwriteManaged: true,
    replacedSnapshot: replaced.installedSnapshot,
    skill: v2,
    root: repo,
  });
  assert.equal(blockedTamper.action, "blocked");
  assert.equal(readFileSync(join(targetRoot, "kit", "SKILL.md"), "utf8"), "---\nname: kit\n---\nv2\n");

  // Case D: untampered backup restores cleanly AND writes commit to log.jsonl so subsequent loss yields install-missing
  rmSync(movedBackup, { recursive: true, force: true });
  cpSync(replaced.backup, movedBackup, { recursive: true });
  const restoredOk = restoreBackupSkill({
    targetRoot,
    name: "kit",
    backupSrc: movedBackup,
    allowedBases,
    expectedBackupSnapshot: replaced.backupSnapshot,
    allowOverwriteManaged: true,
    replacedSnapshot: replaced.installedSnapshot,
    skill: v2,
    root: repo,
  });
  assert.equal(restoredOk.action, "restored");
  assert.match(readFileSync(join(targetRoot, "kit", "SKILL.md"), "utf8"), /locally modified/);
  assert.equal(existsSync(movedBackup), false);

  // Removing the restored directory manually MUST report install-missing (not absent)
  rmSync(join(targetRoot, "kit"), { recursive: true, force: true });
  assert.equal(inspect(targetRoot, "kit", v2, undefined, { root: repo }).state, "install-missing");

  // Retired copy with ONLY preservedUserFiles (state="retired", uninstall blocked) can be archived cleanly and leaves state="absent"
  const oldKitSource = join(repo, "skills", "pub", "old-kit");
  writeTree(oldKitSource, { "SKILL.md": "---\nname: old-kit\n---\nretired v1\n" });
  const oldKitSkill = resolveSkillDir(oldKitSource, { root: repo, manifest: ["SKILL.md"] });
  assert.equal(installSkill({ targetRoot, skill: oldKitSkill, root: repo }).action, "installed");
  writeFileSync(join(targetRoot, "old-kit", "user-prefs.md"), "keep me\n");
  rmSync(oldKitSource, { recursive: true, force: true });

  const oldSt = inspect(targetRoot, "old-kit", null, undefined, { root: repo });
  assert.equal(oldSt.retired, true);
  assert.deepEqual(oldSt.preservedUserFiles, ["user-prefs.md"]);
  assert.equal(oldSt.allowedActions.includes("uninstall"), false);

  const archiveDest = join(backupBase, "archived-old-kit");
  const arch = archiveSkill({
    targetRoot,
    name: "old-kit",
    backupDest: archiveDest,
    expectedPreview: oldSt.preview,
    root: repo,
  });
  assert.equal(arch.action, "archived");
  assert.equal(arch.backup, archiveDest);
  const afterArchive = inspect(targetRoot, "old-kit", null, undefined, { root: repo });
  assert.equal(afterArchive.kind, "absent");
  assert.equal(afterArchive.previousInstall, null);
  // If a skill with the same name later returns to the repo, its state is "absent" rather than "install-missing"
  writeTree(oldKitSource, { "SKILL.md": "---\nname: old-kit\n---\nreborn\n" });
  assert.equal(inspect(targetRoot, "old-kit", oldKitSkill, undefined, { root: repo }).state, "absent");
  rmSync(oldKitSource, { recursive: true, force: true });

  const restoredRetired = restoreBackupSkill({
    targetRoot,
    name: "old-kit",
    backupSrc: archiveDest,
    allowedBases,
    expectedBackupSnapshot: arch.backupSnapshot,
    root: repo,
  });
  assert.equal(restoredRetired.action, "restored");
  assert.equal(readFileSync(join(targetRoot, "old-kit", "user-prefs.md"), "utf8"), "keep me\n");
});

describe("link migration", () => {
  test("migration verification requires the original link backup even after a resumed swap", () => {
    const home = join(srcRoot, "home");
    const env = { ...process.env, PARKING_AGENTS_HOME: home, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: "" };
    for (const { root } of SKILL_LOCATIONS) {
      for (const key of [...(root?.envVars ?? []), ...(root?.envFileVars ?? [])]) env[key] = "";
    }
    const target = join(home, ".agents", "skills");
    mkdirSync(target, { recursive: true });
    const source = resolve(dirname(script), "../skills/pub/clone-to-worktree");
    symlinkSync(source, join(target, "clone-to-worktree"), process.platform === "win32" ? "junction" : "dir");
    const file = join(srcRoot, "plan.json");
    function run(cmd, expected = 0, extra = {}) {
      const result = spawnSync(process.execPath, [join(dirname(script), "migrate-skill-links.mjs"), cmd, file], {
        env: { ...env, ...extra }, encoding: "utf8", windowsHide: true,
      });
      assert.equal(result.status, expected, result.stdout + result.stderr);
      return result.stdout;
    }
    run("plan");
    assert.equal(JSON.parse(readFileSync(file)).rows.length, 1);
    run("apply", 86, { SKILL_INSTALL_COPY_CRASH_AT: "after-swap" });
    run("apply");
    const backupDir = join(dirname(target), ".skills-previous-links");
    const backup = join(backupDir, readdirSync(backupDir)[0]);
    assert.equal(fs.realpathSync(backup), fs.realpathSync(source));
    assert.equal(JSON.parse(run("verify")).verified, 1);
    fs.renameSync(backup, backup + ".moved");
    assert.equal(JSON.parse(run("verify", 1)).verified, 0);
    fs.renameSync(backup + ".moved", backup);
    run("apply");
    const records = readFileSync(file + ".jsonl", "utf8").trim().split("\n");
    assert.equal(records.length, 1);
    assert.equal(JSON.parse(records[0]).backup, backup);
  });

  const mode = "migrate";
  function fixture() {
    const skill = makeSkill("verified");
    const targetRoot = hosts.hostA;
    mkdirSync(targetRoot, { recursive: true });
    const dir = join(targetRoot, skill.name);
    symlinkSync(skill.dir, dir, process.platform === "win32" ? "junction" : "dir");
    const plan = planInstall({ targetRoot, skill, mode });
    assert.equal(plan.action, "migrate");
    return { dir, opts: { targetRoot, skill, mode, expectedPreview: plan.preview } };
  }

  test("stale link, foreign target, changed source, and occupied entry stay intact", t => {
    const { dir, opts } = fixture();
    const src = join(opts.skill.dir, "SKILL.md");
    const original = readFileSync(src);
    writeFileSync(src, "changed");
    assert.equal(installSkill(opts).action, "blocked");
    writeFileSync(src, original);
    const rename = fs.renameSync;
    const spy = t.mock.method(fs, "renameSync", (from, to) => {
      if (from === dir) throw Object.assign(Error("locked"), { code: "EBUSY" });
      return rename(from, to);
    });
    syncBuiltinESMExports();
    try {
      assert.equal(installSkill(opts).action, "deferred");
      assert.ok(fs.lstatSync(dir).isSymbolicLink());
    } finally {
      spy.mock.restore();
      syncBuiltinESMExports();
    }
    fs.unlinkSync(dir);
    const foreign = makeSkill("unrelated");
    symlinkSync(foreign.dir, dir, process.platform === "win32" ? "junction" : "dir");
    assert.equal(planInstall(opts).action, "blocked");
    assert.equal(installSkill(opts).action, "blocked");
    assert.equal(fs.realpathSync(dir), fs.realpathSync(foreign.dir));
    assert.deepEqual(readFileSync(src), original);
  });

  for (const crash of ["after-journal", "after-backup", "after-swap", "after-log"]) {
    test("restart after " + crash, () => {
      const { dir, opts } = fixture();
      const proc = spawnSync(process.execPath, ["--input-type=module", "-e",
        'import {installSkill} from "./scripts/skill-install-copy.mjs";installSkill(' + JSON.stringify(opts) + ')'],
        { cwd: resolve(dirname(script), ".."), encoding: "utf8", windowsHide: true,
          env: { ...process.env, SKILL_INSTALL_COPY_CRASH_AT: crash } });
      assert.equal(proc.status, 86, proc.stderr);
      assert.deepEqual(recover(opts).pending, []);
      if (crash === "after-journal") {
        assert.equal(fs.lstatSync(dir).isSymbolicLink(), true);
        const res = installSkill(opts);
        assert.equal(res.action, "migrated");
        assert.ok(fs.lstatSync(res.backup).isSymbolicLink());
      }
      assert.equal(fs.lstatSync(dir).isDirectory(), true);
      assert.equal(stateOf("hostA", opts.skill).state, "synced");
      assert.equal(installSkill(opts).action, "blocked");
      writeFileSync(join(opts.skill.dir, "SKILL.md"), "after");
      assert.equal(stateOf("hostA", opts.skill).state, "source-changed");
      assert.notEqual(readFileSync(join(dir, "SKILL.md"), "utf8"), "after");
    });
  }
});

describe("Issue #269: inspectForeign & adoptSkill", () => {
  test("(a) adopts external symlink/junction into managed copy without touching external source bytes", () => {
    const targetRoot = hosts.hostA;
    mkdirSync(targetRoot, { recursive: true });
    const extDir = join(srcRoot, "external-tool-store", "ext-link-skill");
    const skillMd = "---\nname: ext-link-skill\ndescription: External linked skill\n---\n# Ext Link\n";
    writeTree(extDir, {
      "SKILL.md": skillMd,
      "scripts/helper.mjs": "export const x = 42;\n",
    });
    const beforeExtScan = scanTree(extDir);
    const linkPath = join(targetRoot, "ext-link-skill");
    symlinkSync(extDir, linkPath, process.platform === "win32" ? "junction" : "dir");

    const info = inspectForeign(targetRoot, "ext-link-skill");
    assert.equal(info.kind, "foreign-link");
    assert.equal(info.adoptable, true);
    assert.deepEqual(info.reasons, []);
    assert.equal(info.declaredName, "ext-link-skill");
    assert.equal(info.description, "External linked skill");
    assert.equal(info.skillMdText, skillMd);
    assert.ok(info.linkTarget);
    assert.equal(fs.realpathSync.native(info.resolvedTarget), fs.realpathSync.native(extDir));
    assert.equal(info.files.length, 2);
    assert.equal(
      info.totalBytes,
      Buffer.byteLength(skillMd) + Buffer.byteLength("export const x = 42;\n"),
    );
    assert.match(info.preview, /^sha256:[a-f0-9]{64}$/);

    const adopted = adoptSkill({
      targetRoot,
      name: "ext-link-skill",
      expectedPreview: info.preview,
    });
    assert.equal(adopted.action, "adopted");
    assert.equal(fs.lstatSync(linkPath).isSymbolicLink(), false);
    assert.equal(fs.lstatSync(linkPath).isDirectory(), true);

    const receipt = readReceipt(linkPath, targetRoot, "ext-link-skill");
    assert.ok(receipt, "adopted copy must have a valid receipt");
    assert.equal(receipt.tier, 3);
    assert.equal(receipt.sourceRef, "adopted");
    const physExt = fs.realpathSync.native(extDir);
    const expectedSource =
      "local:" +
      createHash("sha256").update(physExt).digest("hex") +
      "/ext-link-skill";
    assert.equal(receipt.source, expectedSource);

    // Link itself was moved to .skills-previous-links
    assert.ok(adopted.backup.includes(".skills-previous-links"));
    assert.equal(fs.lstatSync(adopted.backup).isSymbolicLink(), true);

    // External source directory is 100% untouched byte-for-byte (no .skill-receipt.json leaked)
    assert.equal(existsSync(join(extDir, RECEIPT_FILE)), false);
    assert.deepEqual(scanTree(extDir), beforeExtScan);

    // Transaction log records op: "adopt"
    const logRows = readFileSync(join(targetRoot, STATE_DIR, "log.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    assert.equal(logRows.at(-1).op, "adopt");
    assert.equal(logRows.at(-1).name, "ext-link-skill");
  });

  test("(b) adopts unmanaged foreign-dir with preserved backup in .skill-install/backup", () => {
    const targetRoot = hosts.hostA;
    const rawDir = join(targetRoot, "handcrafted-skill");
    const body = "---\nname: handcrafted-skill\ndescription: Handcrafted local skill\n---\nHello world\n";
    writeTree(rawDir, {
      "SKILL.md": body,
      "references/guide.md": "step 1\n",
    });

    const info = inspectForeign(targetRoot, "handcrafted-skill");
    assert.equal(info.kind, "foreign-dir");
    assert.equal(info.adoptable, true);
    assert.deepEqual(info.reasons, []);
    assert.equal(info.declaredName, "handcrafted-skill");
    assert.equal(info.description, "Handcrafted local skill");
    assert.equal(info.linkTarget, null);
    assert.equal(info.resolvedTarget, null);
    assert.equal(info.files.length, 2);

    const adopted = adoptSkill({
      targetRoot,
      name: "handcrafted-skill",
      expectedPreview: info.preview,
    });
    assert.equal(adopted.action, "adopted");
    const receipt = readReceipt(rawDir, targetRoot, "handcrafted-skill");
    assert.ok(receipt);
    assert.equal(receipt.tier, 3);
    assert.equal(receipt.sourceRef, "adopted");
    const expectedSource =
      "local:" +
      createHash("sha256").update(resolve(targetRoot, "handcrafted-skill")).digest("hex") +
      "/handcrafted-skill";
    assert.equal(receipt.source, expectedSource);

    // Original pre-adopt directory preserved in backup without receipt
    assert.ok(adopted.backup && existsSync(join(adopted.backup, "SKILL.md")));
    assert.equal(existsSync(join(adopted.backup, RECEIPT_FILE)), false);
    assert.equal(readFileSync(join(adopted.backup, "references", "guide.md"), "utf8"), "step 1\n");
  });

  test("(c) rejects missing SKILL.md, dangling link, nested symlink, and stale expectedPreview; caps huge SKILL.md safely", () => {
    const targetRoot = hosts.hostA;
    mkdirSync(targetRoot, { recursive: true });

    // Missing SKILL.md
    writeTree(join(targetRoot, "no-md"), { "README.md": "not a skill\n" });
    const noMd = inspectForeign(targetRoot, "no-md");
    assert.equal(noMd.adoptable, false);
    assert.ok(noMd.reasons.some((r) => /SKILL\.md/i.test(r)));
    assert.equal(adoptSkill({ targetRoot, name: "no-md" }).action, "blocked");

    // Dangling link
    symlinkSync(
      join(srcRoot, "nonexistent-target"),
      join(targetRoot, "dead-link"),
      process.platform === "win32" ? "junction" : "dir",
    );
    const dead = inspectForeign(targetRoot, "dead-link");
    assert.equal(dead.kind, "broken-link");
    assert.equal(dead.adoptable, false);
    assert.equal(adoptSkill({ targetRoot, name: "dead-link" }).action, "blocked");

    // Nested symlink inside foreign skill directory
    const nestedDir = join(targetRoot, "nested-link-skill");
    const someTarget = join(srcRoot, "some-target");
    writeTree(someTarget, { "secret.txt": "nope" });
    writeTree(nestedDir, { "SKILL.md": "---\nname: nested-link-skill\n---\n" });
    symlinkSync(someTarget, join(nestedDir, "sublink"), process.platform === "win32" ? "junction" : "dir");
    const nestedInfo = inspectForeign(targetRoot, "nested-link-skill");
    assert.equal(nestedInfo.adoptable, false);
    assert.ok(nestedInfo.reasons.length > 0);
    assert.equal(adoptSkill({ targetRoot, name: "nested-link-skill" }).action, "blocked");

    // Stale expectedPreview & >64KiB SKILL.md preview cap
    const bigSkillDir = join(targetRoot, "big-skill");
    const hugeMd = "---\nname: big-skill\ndescription: Large markdown\n---\n" + "知".repeat(30000);
    writeTree(bigSkillDir, { "SKILL.md": hugeMd });
    const bigInfo = inspectForeign(targetRoot, "big-skill");
    assert.equal(bigInfo.adoptable, true);
    assert.ok(Buffer.byteLength(bigInfo.skillMdText, "utf8") <= 64 * 1024);
    assert.equal(bigInfo.skillMdText.includes("\uFFFD"), false, "UTF-8 truncation must not split multibyte char");

    writeFileSync(join(bigSkillDir, "extra.md"), "concurrent edit\n");
    const staleRes = adoptSkill({ targetRoot, name: "big-skill", expectedPreview: bigInfo.preview });
    assert.equal(staleRes.action, "blocked");
    assert.match(staleRes.reasons[0], /preview changed; inspect again/);
    assert.equal(existsSync(join(bigSkillDir, RECEIPT_FILE)), false);
  });

  test("(d) post-adopt local: copy reports synced via inspect(..., null), local-changed on edit, and survives sync-set", () => {
    const targetRoot = hosts.hostA;
    const repo = join(srcRoot, "fake-repo");
    const repoSkillDir = join(repo, "skills", "pub", "official-skill");
    writeTree(repoSkillDir, { "SKILL.md": "---\nname: official-skill\n---\nofficial\n" });
    writeTree(repo, {
      "config/skill-manifest.json": JSON.stringify({ "skills/pub/official-skill": ["SKILL.md"] }),
      "config/skill-lifecycle.json": JSON.stringify({ schemaVersion: 1, retired: [] }),
    });
    const official = resolveSkillDir(repoSkillDir, { root: repo });
    assert.equal(installSkill({ targetRoot, skill: official, root: repo }).action, "installed");

    // Adopt a foreign skill in the same targetRoot
    const foreignDir = join(targetRoot, "my-adopted");
    writeTree(foreignDir, { "SKILL.md": "---\nname: my-adopted\n---\nadopted v1\n" });
    const pre = inspectForeign(targetRoot, "my-adopted");
    assert.equal(adoptSkill({ targetRoot, name: "my-adopted", expectedPreview: pre.preview }).action, "adopted");

    // inspect(..., null) treats standalone local: copy as synced (NOT unavailable)
    const stClean = inspect(targetRoot, "my-adopted", null, undefined, { root: repo });
    assert.equal(stClean.kind, "managed");
    assert.equal(stClean.state, "synced");
    assert.deepEqual(stClean.states, []);
    assert.ok(stClean.allowedActions.includes("uninstall"));

    // status({ targetRoot }) without passing `my-adopted` in skills also discovers it as synced
    const allRows = status({ targetRoot, skills: [official] });
    const adoptedRow = allRows.find((r) => r.name === "my-adopted");
    assert.ok(adoptedRow);
    assert.equal(adoptedRow.state, "synced");

    // copyBatch({ verb: "sync-set" }) NEVER sweeps adopted local: copies
    const batch = copyBatch({
      target: targetRoot,
      all: [official],
      selected: ["official-skill"],
      verb: "sync-set",
      root: repo,
    });
    assert.deepEqual(batch.removed, []);
    assert.equal(existsSync(join(targetRoot, "my-adopted", "SKILL.md")), true);

    // Local edit transitions inspect(..., null) to local-changed and blocks unforced uninstall
    writeFileSync(join(targetRoot, "my-adopted", "SKILL.md"), "---\nname: my-adopted\n---\nlocal edit\n");
    const stEdited = inspect(targetRoot, "my-adopted", null, undefined, { root: repo });
    assert.equal(stEdited.state, "local-changed");
    assert.equal(uninstallSkill({ targetRoot, name: "my-adopted", root: repo }).action, "blocked");

    // Restoring original bytes returns to synced and allows clean uninstall
    writeFileSync(join(targetRoot, "my-adopted", "SKILL.md"), "---\nname: my-adopted\n---\nadopted v1\n");
    const stRestored = inspect(targetRoot, "my-adopted", null, undefined, { root: repo });
    assert.equal(stRestored.state, "synced");
    assert.equal(
      uninstallSkill({ targetRoot, name: "my-adopted", expectedPreview: stRestored.preview, root: repo }).action,
      "uninstalled",
    );
  });

  test("(e) crash recovery rolls forward cleanly for both foreign-link and foreign-dir adoption", () => {
    const targetRoot = hosts.hostA;
    mkdirSync(targetRoot, { recursive: true });

    // 1. foreign-dir crash at after-backup -> recover rolls forward
    const fDir = join(targetRoot, "crash-dir");
    writeTree(fDir, { "SKILL.md": "---\nname: crash-dir\n---\nv1\n" });
    const procDir = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { adoptSkill } from "./scripts/skill-install-copy.mjs"; adoptSkill(${JSON.stringify({ targetRoot, name: "crash-dir" })});`,
      ],
      {
        cwd: resolve(dirname(script), ".."),
        encoding: "utf8",
        windowsHide: true,
        env: { ...process.env, SKILL_INSTALL_COPY_CRASH_AT: "after-backup" },
      },
    );
    assert.equal(procDir.status, 86, procDir.stderr);
    const recDir = recover({ targetRoot });
    assert.deepEqual(recDir.pending, []);
    assert.deepEqual(recDir.actions, [{ name: "crash-dir", result: "rolled-forward" }]);
    assert.equal(inspect(targetRoot, "crash-dir", null).state, "synced");

    // 2. foreign-link crash at after-backup -> recover rolls forward while keeping link backup & leaving ext source untouched
    const extSrc = join(srcRoot, "crash-ext-src");
    writeTree(extSrc, { "SKILL.md": "---\nname: crash-link\n---\next\n" });
    symlinkSync(extSrc, join(targetRoot, "crash-link"), process.platform === "win32" ? "junction" : "dir");
    const procLink = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { adoptSkill } from "./scripts/skill-install-copy.mjs"; adoptSkill(${JSON.stringify({ targetRoot, name: "crash-link" })});`,
      ],
      {
        cwd: resolve(dirname(script), ".."),
        encoding: "utf8",
        windowsHide: true,
        env: { ...process.env, SKILL_INSTALL_COPY_CRASH_AT: "after-backup" },
      },
    );
    assert.equal(procLink.status, 86, procLink.stderr);
    const recLink = recover({ targetRoot });
    assert.deepEqual(recLink.pending, []);
    assert.deepEqual(recLink.actions, [{ name: "crash-link", result: "rolled-forward" }]);
    assert.equal(inspect(targetRoot, "crash-link", null).state, "synced");
    assert.equal(existsSync(join(extSrc, RECEIPT_FILE)), false);
  });
});

describe("lock acquisition backoff and interrupted cleanup recovery", () => {
  test("rapid back-to-back lock/install/uninstall cycles and active live-PID contention rejection", t => {
    const targetRoot = hosts.hostA;
    const skills = Array.from({ length: 6 }, (_, idx) => makeSkill(`rapid-${idx}`));
    for (let round = 0; round < 3; round += 1) {
      for (const skill of skills) {
        assert.equal(installSkill({ targetRoot, skill }).action, "installed");
      }
      for (const skill of skills) {
        assert.equal(uninstallSkill({ targetRoot, name: skill.name, skill }).action, "uninstalled");
      }
    }

    if (process.platform === "win32") {
      const skill = makeSkill("eperm-lock");
      const origRename = fs.renameSync;
      let transientFails = 0;
      const spy = t.mock.method(fs, "renameSync", (from, to) => {
        if (String(to).endsWith(`${STATE_DIR}\\lock`) || String(to).endsWith(`${STATE_DIR}/lock`)) {
          if (transientFails < 2) {
            transientFails += 1;
            throw Object.assign(new Error("EPERM: transient lock rename"), { code: "EPERM" });
          }
        }
        return origRename(from, to);
      });
      syncBuiltinESMExports();
      try {
        assert.equal(installSkill({ targetRoot, skill }).action, "installed");
        assert.equal(transientFails, 2);
      } finally {
        spy.mock.restore();
        syncBuiltinESMExports();
      }
      assert.equal(uninstallSkill({ targetRoot, name: skill.name, skill }).action, "uninstalled");
    }

    const holder = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { windowsHide: true });
    try {
      const contender = makeSkill("contended");
      writeTree(targetRoot, { [`${STATE_DIR}/lock/${holder.pid}-live-abcdef12`]: "" });
      assert.throws(() => installSkill({ targetRoot, skill: contender }), /another installer process/);
    } finally {
      holder.kill();
      rmSync(join(targetRoot, STATE_DIR, "lock"), { recursive: true, force: true });
    }
  });

  test("interrupted cleanup settles partial backup, trash, and staging, while corrupted preserved or uncommitted backup stays pending", () => {
    // 1) partial backup after committed update (keepBackup: false) settles cleanly
    {
      const root = join(srcRoot, "partial-case-1");
      const skill = makeSkill("p-update");
      assert.equal(installSkill({ targetRoot: root, skill }).action, "installed");
      writeFileSync(join(skill.dir, "SKILL.md"), "---\nname: p-update\n---\nv2\n");
      assert.equal(
        runCli(["update", "--target", root, "--skill-dir", skill.dir], { SKILL_INSTALL_COPY_CRASH_AT: "after-log" }).status,
        86,
      );
      const backupDir = join(root, STATE_DIR, "backup");
      const backupId = readdirSync(backupDir)[0];
      rmSync(join(backupDir, backupId, "SKILL.md"));
      const rec = recover({ targetRoot: root });
      assert.deepEqual(rec, { actions: [{ name: "p-update", result: "completed" }], pending: [] });
      assert.deepEqual(readdirSync(backupDir), []);
      assert.deepEqual(readdirSync(join(root, STATE_DIR, "journal")), []);
      assert.match(readFileSync(join(root, "p-update", "SKILL.md"), "utf8"), /v2/);
    }

    // 2) partial trash after committed uninstall settles cleanly
    {
      const root = join(srcRoot, "partial-case-2");
      const skill = makeSkill("p-uninstall");
      assert.equal(installSkill({ targetRoot: root, skill }).action, "installed");
      assert.equal(
        runCli(["uninstall", "--target", root, "--name", skill.name, "--skill-dir", skill.dir], {
          SKILL_INSTALL_COPY_CRASH_AT: "after-log",
        }).status,
        86,
      );
      const trashDir = join(root, STATE_DIR, "trash");
      const trashId = readdirSync(trashDir)[0];
      rmSync(join(trashDir, trashId, "SKILL.md"));
      const rec = recover({ targetRoot: root });
      assert.deepEqual(rec, { actions: [{ name: "p-uninstall", result: "completed" }], pending: [] });
      assert.deepEqual(readdirSync(trashDir), []);
      assert.deepEqual(readdirSync(join(root, STATE_DIR, "journal")), []);
      assert.equal(existsSync(join(root, "p-uninstall")), false);
    }

    // 3) partial staging during pre-backup rollback settles cleanly
    {
      const root = join(srcRoot, "partial-case-3");
      const skill = makeSkill("p-stage");
      assert.equal(installSkill({ targetRoot: root, skill }).action, "installed");
      writeFileSync(join(skill.dir, "SKILL.md"), "---\nname: p-stage\n---\nv2\n");
      assert.equal(
        runCli(["update", "--target", root, "--skill-dir", skill.dir], { SKILL_INSTALL_COPY_CRASH_AT: "after-journal" }).status,
        86,
      );
      const stagingDir = join(root, STATE_DIR, "staging");
      const stagingId = readdirSync(stagingDir)[0];
      rmSync(join(stagingDir, stagingId, "SKILL.md"));
      const rec = recover({ targetRoot: root });
      assert.deepEqual(rec, { actions: [{ name: "p-stage", result: "rolled-back" }], pending: [] });
      assert.deepEqual(readdirSync(stagingDir), []);
      assert.deepEqual(readdirSync(join(root, STATE_DIR, "journal")), []);
      assert.match(readFileSync(join(root, "p-stage", "SKILL.md"), "utf8"), /v1/);
    }

    // 4a) corrupted backup when keepBackup: true STILL returns pending (even after logCommit)
    {
      const root = join(srcRoot, "partial-case-4a");
      const skill = makeSkill("p-keep");
      assert.equal(installSkill({ targetRoot: root, skill }).action, "installed");
      writeFileSync(join(root, "p-keep", "local.txt"), "user data\n");
      writeFileSync(join(skill.dir, "SKILL.md"), "---\nname: p-keep\n---\nv2\n");
      assert.equal(
        runCli(["update", "--target", root, "--skill-dir", skill.dir, "--force"], {
          SKILL_INSTALL_COPY_CRASH_AT: "after-log",
        }).status,
        86,
      );
      const backupDir = join(root, STATE_DIR, "backup");
      const backupId = readdirSync(backupDir)[0];
      writeFileSync(join(backupDir, backupId, "tampered.txt"), "corrupted\n");
      const rec = recover({ targetRoot: root });
      assert.deepEqual(rec.pending, ["p-keep.json"]);
      assert.equal(existsSync(join(root, STATE_DIR, "journal", "p-keep.json")), true);
      assert.equal(readFileSync(join(backupDir, backupId, "local.txt"), "utf8"), "user data\n");
    }

    // 4b) corrupted backup when !committed and target is missing STILL returns pending
    {
      const root = join(srcRoot, "partial-case-4b");
      const skill = makeSkill("p-uncommitted");
      assert.equal(installSkill({ targetRoot: root, skill }).action, "installed");
      writeFileSync(join(skill.dir, "SKILL.md"), "---\nname: p-uncommitted\n---\nv2\n");
      assert.equal(
        runCli(["update", "--target", root, "--skill-dir", skill.dir], { SKILL_INSTALL_COPY_CRASH_AT: "after-backup" }).status,
        86,
      );
      rmSync(join(root, STATE_DIR, "staging"), { recursive: true, force: true });
      const backupDir = join(root, STATE_DIR, "backup");
      const backupId = readdirSync(backupDir)[0];
      rmSync(join(backupDir, backupId, "references", "a.md"));
      const rec = recover({ targetRoot: root });
      assert.deepEqual(rec.pending, ["p-uncommitted.json"]);
      assert.equal(existsSync(join(root, STATE_DIR, "journal", "p-uncommitted.json")), true);
      assert.equal(existsSync(join(root, "p-uncommitted")), false);
    }
  });
});
