import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as current from "../../../scripts/skill-install-copy.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const previous = "5b31ceeb118cd8357c97e6c358681768e3c9d612";
const sandbox = mkdtempSync(join(tmpdir(), "sf-lifecycle-"));
const root = join(sandbox, "source");
const name = "report";
const source = "parking-agents:skills/pub/report";
const dir = join(root, "skills", "pub", name);
const targetRoot = join(sandbox, "first");
const other = join(sandbox, "second");
const backup = join(sandbox, "archive");
const prefs = "settings.json";
const options = { root, manifest: ["SKILL.md", "run.mjs"] };
const config = join(root, "config", "skill-lifecycle.json");
const policy = { schemaVersion: 1, preservedUserFiles: { [source]: [prefs] } };

function publish(version) {
  writeFileSync(join(dir, "SKILL.md"), `---\nname: report\n---\nv${version}\n`);
  writeFileSync(join(dir, "run.mjs"), `import { readFileSync } from "node:fs";
const settings = JSON.parse(readFileSync(new URL("./settings.json", import.meta.url)));
console.log("v${version} " + settings.format);
`);
}

function readCopy(target) {
  const path = join(target, name);
  return Object.fromEntries(readdirSync(path).map(file => [file, readFileSync(join(path, file), "utf8")]));
}

function execute(target) {
  return execFileSync(process.execPath, [join(target, name, "run.mjs")], { encoding: "utf8" }).trim();
}

try {
  for (const file of ["skill-install-copy", "skill-install-publication", "skill-install-state"]) {
    const bytes = execFileSync("git", ["show", previous + ":scripts/" + file + ".mjs"], { cwd: repo });
    writeFileSync(join(sandbox, file + ".mjs"), bytes);
  }
  const old = await import(pathToFileURL(join(sandbox, "skill-install-copy.mjs")));
  mkdirSync(dir, { recursive: true });
  mkdirSync(dirname(config));
  mkdirSync(backup);
  writeFileSync(config, JSON.stringify(policy));
  publish(1);
  const v1 = old.resolveSkillDir(dir, options);
  for (const target of [targetRoot, other]) {
    assert.equal(old.installSkill({ targetRoot: target, skill: v1, root }).action, "installed");
    writeFileSync(join(target, name, prefs), '{"format":"csv"}');
    assert.equal(execute(target), "v1 csv");
  }
  const before = readCopy(targetRoot);
  const unchanged = readCopy(other);
  console.log("v1 csv: both copies");
  publish(2);
  const skill = current.resolveSkillDir(dir, options);
  const request = { root, targetRoot, skill, mode: "update", force: true };
  assert.deepEqual(current.planInstall({ ...request, mode: "repair" }).reasons, ["no local files to repair"]);
  const plan = current.planInstall(request);
  assert.equal(plan.action, "update", plan.reasons.join(", "));
  const update = current.installSkill({ ...request, expectedPreview: plan.preview });
  assert.equal(update.action, "updated", update.reasons.join(", "));
  assert.ok(update.backupSnapshot && update.installedSnapshot);
  assert.equal(execute(targetRoot), "v2 csv");
  assert.deepEqual(readCopy(other), unchanged);
  const oldReader = old.inspect(targetRoot, name, old.resolveSkillDir(dir, options), undefined, { root });
  assert.equal(oldReader.state, "synced");
  assert.equal(oldReader.receipt.hashes.artifact, update.artifact);
  console.log("v2 csv: old reader synced, second copy unchanged");

  const restore = {
    targetRoot, root, name, skill, backupSrc: update.backup,
    allowedBases: [{ baseRoot: targetRoot, parentDir: dirname(update.backup) }],
    expectedBackupSnapshot: update.backupSnapshot, replacedSnapshot: update.installedSnapshot, allowOverwriteManaged: true,
  };
  writeFileSync(join(targetRoot, name, prefs), '{"format":"pdf"}');
  const edited = readCopy(targetRoot);
  assert.equal(current.restoreBackupSkill(restore).action, "blocked");
  assert.deepEqual(readCopy(targetRoot), edited);
  assert.equal(execute(targetRoot), "v2 pdf");
  console.log("stale restore blocked: v2 pdf intact");
  writeFileSync(join(targetRoot, name, prefs), before[prefs]);
  assert.equal(current.restoreBackupSkill(restore).action, "restored");
  assert.deepEqual(readCopy(targetRoot), before);
  assert.equal(execute(targetRoot), "v1 csv");
  publish(1);
  assert.equal(old.inspect(targetRoot, name, v1, undefined, { root }).state, "synced");
  console.log("v1 csv: original receipt, files and settings restored");

  renameSync(dir, join(sandbox, "retired"));
  writeFileSync(config, JSON.stringify({ ...policy, retired: [{ name, source, retiredIn: "1111111" }] }));
  const retired = current.inspect(targetRoot, name, null, undefined, { root });
  assert.equal(retired.retired, true);
  assert.equal(retired.allowedActions.includes("uninstall"), false);
  const archive = current.archiveSkill({
    root, targetRoot, name, expectedPreview: retired.preview, backupDest: join(backup, name),
  });
  assert.equal(archive.action, "archived");
  assert.equal(current.inspect(targetRoot, name, null, undefined, { root }).kind, "absent");
  assert.deepEqual(readCopy(backup), before);
  const undo = {
    root, targetRoot, name, backupSrc: archive.backup, expectedBackupSnapshot: archive.backupSnapshot,
    allowedBases: [{ baseRoot: sandbox, parentDir: backup }],
  };
  assert.equal(current.restoreBackupSkill(undo).action, "restored");
  assert.equal(current.restoreBackupSkill(undo).action, "not-found");
  assert.deepEqual(readCopy(targetRoot), before);
  assert.deepEqual(readCopy(other), unchanged);
  assert.equal(execute(targetRoot), "v1 csv");
  assert.equal(execute(other), "v1 csv");
  console.log("archive restored once: both copies v1 csv");
} finally {
  rmSync(sandbox, { recursive: true, force: true });
}
