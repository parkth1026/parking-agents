import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  STATE_DIR,
  installSkill,
  recover,
  resolveSkillDir,
} from "../../../scripts/skill-install-copy.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const failures = [];

function writeSkill(dir, version) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), `---\nname: crash-demo\n---\n${version}\n`);
}

function listLeftovers(targetRoot, sub) {
  const dir = join(targetRoot, STATE_DIR, sub);
  if (!existsSync(dir)) return [];
  return readdirSync(dir);
}

function assert(condition, label, detail) {
  if (!condition) failures.push(`${label}: ${detail}`);
}

function settledAfterRecover(targetRoot) {
  const journal = listLeftovers(targetRoot, "journal");
  const backup = listLeftovers(targetRoot, "backup");
  const staging = listLeftovers(targetRoot, "staging");
  const trash = listLeftovers(targetRoot, "trash");
  return { journal, backup, staging, trash };
}

function setup(version = "v1") {
  const dir = mkdtempSync(join(tmpdir(), "formal-install-recovery-"));
  const targetRoot = join(dir, "target");
  const srcDir = join(dir, "crash-demo");
  writeSkill(srcDir, version);
  const skill = resolveSkillDir(srcDir, { name: "crash-demo", tier: 3 });
  const installed = installSkill({ targetRoot, skill });
  if (installed.action !== "installed") {
    throw new Error(`fixture install failed: ${installed.action} ${(installed.reasons ?? []).join("; ")}`);
  }
  return { dir, targetRoot, srcDir, skill };
}

function runCrashChild(args, { targetRoot, srcDir, crashAt }) {
  return spawnSync(process.execPath, ["--input-type=module", "-e", args], {
    cwd: root,
    encoding: "utf8",
    env: {
      ...process.env,
      SKILL_INSTALL_COPY_CRASH_AT: crashAt,
      FORMAL_TARGET: targetRoot,
      FORMAL_SRC: srcDir,
    },
  });
}

function crashUpdate(ctx, point) {
  const code = `
    import { installSkill, resolveSkillDir } from "./scripts/skill-install-copy.mjs";
    const skill = resolveSkillDir(process.env.FORMAL_SRC, { name: "crash-demo", tier: 3 });
    const result = installSkill({ targetRoot: process.env.FORMAL_TARGET, skill, mode: "update" });
    console.log(JSON.stringify(result));
  `;
  const r = runCrashChild(code, { ...ctx, crashAt: point });
  assert(r.status === 86, `update@${point}`, `child exited ${r.status}: ${(r.stderr || r.stdout || "").slice(-300)}`);
}

function crashUninstall(ctx, point) {
  const code = `
    import { uninstallSkill } from "./scripts/skill-install-copy.mjs";
    const result = uninstallSkill({ targetRoot: process.env.FORMAL_TARGET, name: "crash-demo" });
    console.log(JSON.stringify(result));
  `;
  const r = runCrashChild(code, { ...ctx, crashAt: point });
  assert(r.status === 86, `uninstall@${point}`, `child exited ${r.status}: ${(r.stderr || r.stdout || "").slice(-300)}`);
}

// --- forward crash matrix on the real implementation --------------------------------

for (const [point, expected] of [
  ["after-journal", "v1"],
  ["after-backup", "v2"],
  ["after-swap", "v2"],
  ["after-log", "v2"],
]) {
  const ctx = setup("v1");
  try {
    writeSkill(ctx.srcDir, "v2");
    crashUpdate(ctx, point);
    const rec = recover({ targetRoot: ctx.targetRoot });
    assert(rec.pending.length === 0, `update@${point}`, `pending after recover: ${JSON.stringify(rec.pending)}`);
    const left = settledAfterRecover(ctx.targetRoot);
    assert(
      left.journal.length === 0 && left.backup.length === 0 && left.staging.length === 0,
      `update@${point}`,
      `leftovers: ${JSON.stringify(left)}`,
    );
    const installedPath = join(ctx.targetRoot, "crash-demo", "SKILL.md");
    if (!existsSync(installedPath)) {
      assert(false, `update@${point}`, `installed copy missing after recover`);
    } else {
      const installed = readFileSync(installedPath, "utf8");
      assert(installed.includes(expected), `update@${point}`, `expected ${expected}, got ${installed.trim()}`);
    }
    const again = recover({ targetRoot: ctx.targetRoot });
    assert(
      again.pending.length === 0 && again.actions.length === 0,
      `update@${point}`,
      `recover not idempotent: ${JSON.stringify(again)}`,
    );
  } finally {
    rmSync(ctx.dir, { recursive: true, force: true });
  }
}

for (const [point, expectedExists] of [
  ["after-journal", true],
  ["after-trash", false],
  ["after-log", false],
]) {
  const ctx = setup("v1");
  try {
    crashUninstall(ctx, point);
    const rec = recover({ targetRoot: ctx.targetRoot });
    assert(rec.pending.length === 0, `uninstall@${point}`, `pending after recover: ${JSON.stringify(rec.pending)}`);
    const left = settledAfterRecover(ctx.targetRoot);
    assert(
      left.journal.length === 0 && left.backup.length === 0 && left.staging.length === 0 && left.trash.length === 0,
      `uninstall@${point}`,
      `leftovers: ${JSON.stringify(left)}`,
    );
    const exists = existsSync(join(ctx.targetRoot, "crash-demo", "SKILL.md"));
    assert(exists === expectedExists, `uninstall@${point}`, `target exists=${exists}, expected ${expectedExists}`);
  } finally {
    rmSync(ctx.dir, { recursive: true, force: true });
  }
}

// --- interrupted cleanup states: recovery must still settle ------------------------
// A hard kill inside recursive rmSync leaves a partial backup/staging tree while the
// journal is still present. recoverOne must finish the committed/rolled-back result.

{
  const ctx = setup("v1");
  try {
    writeSkill(ctx.srcDir, "v2");
    crashUpdate(ctx, "after-log");
    const backupDir = join(ctx.targetRoot, STATE_DIR, "backup");
    const backupId = readdirSync(backupDir)[0];
    unlinkSync(join(backupDir, backupId, "SKILL.md")); // simulate crash mid rmSync(backup)
    const rec = recover({ targetRoot: ctx.targetRoot });
    assert(
      rec.pending.length === 0 && listLeftovers(ctx.targetRoot, "journal").length === 0,
      "partial-backup-after-commit",
      `recovery stuck on committed transaction: pending=${JSON.stringify(rec.pending)}`,
    );
  } finally {
    rmSync(ctx.dir, { recursive: true, force: true });
  }
}

{
  const ctx = setup("v1");
  try {
    crashUninstall(ctx, "after-log");
    const trashDir = join(ctx.targetRoot, STATE_DIR, "trash");
    const trashId = readdirSync(trashDir)[0];
    unlinkSync(join(trashDir, trashId, "SKILL.md")); // simulate crash mid rmSync(trash)
    const rec = recover({ targetRoot: ctx.targetRoot });
    assert(
      rec.pending.length === 0 &&
        listLeftovers(ctx.targetRoot, "journal").length === 0 &&
        listLeftovers(ctx.targetRoot, "trash").length === 0 &&
        !existsSync(join(ctx.targetRoot, "crash-demo")),
      "partial-trash-after-uninstall-commit",
      `recovery stuck on committed uninstall: pending=${JSON.stringify(rec.pending)}`,
    );
  } finally {
    rmSync(ctx.dir, { recursive: true, force: true });
  }
}

{
  const ctx = setup("v1");
  try {
    writeSkill(ctx.srcDir, "v2");
    crashUpdate(ctx, "after-journal");
    const stagingDir = join(ctx.targetRoot, STATE_DIR, "staging");
    const stagingId = readdirSync(stagingDir)[0];
    unlinkSync(join(stagingDir, stagingId, "SKILL.md")); // simulate crash mid rmSync(staged)
    const rec = recover({ targetRoot: ctx.targetRoot });
    assert(
      rec.pending.length === 0 && listLeftovers(ctx.targetRoot, "journal").length === 0,
      "partial-staging-during-rollback",
      `recovery stuck on rolled-back transaction: pending=${JSON.stringify(rec.pending)}`,
    );
  } finally {
    rmSync(ctx.dir, { recursive: true, force: true });
  }
}

if (failures.length > 0) {
  console.error(`CODE CONFORMANCE FAIL (${failures.length}):`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log("CODE CONFORMANCE PASS");
