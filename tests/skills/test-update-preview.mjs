import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import fs, { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { addExternalSource, updateExternalSources } from "../../scripts/skill-external-sources.mjs";
import { runInstallCommand } from "../../scripts/pskills.mjs";
import { applyPreset, saveCustomPreset } from "../../scripts/skill-presets.mjs";
import { importProfile } from "../../scripts/skill-profile.mjs";

function setup(t) {
  const home = mkdtempSync(join(tmpdir(), "preview-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const source = join(home, "input"), projectDir = join(home, "repo");
  const target = join(projectDir, ".agents", "skills");
  const copy = join(target, "demo-preview");
  const put = v => writeFileSync(join(source, "SKILL.md"), "---\nname: demo-preview\ndescription: Preview test\n---\n" + v);
  mkdirSync(projectDir);
  mkdirSync(source);
  put("v1");
  writeFileSync(join(source, "template"), "original");
  const added = addExternalSource({ home, projectDir, source });
  assert.equal(added.ok, true);
  const cli = (...args) => {
    const proc = spawnSync(process.execPath, ["scripts/pskills.mjs", "update", "--json", "--project", projectDir, ...args],
      { encoding: "utf8", env: { ...process.env, PARKING_AGENTS_HOME: home, HOME: home, USERPROFILE: home } });
    assert.ok(proc.stdout, proc.stderr);
    return { ...JSON.parse(proc.stdout), status: proc.status };
  };
  return { home, source, projectDir, copy, target, put, cli, sourceId: added.source.id };
}

function digest(dir) {
  const h = createHash("sha256");
  for (const f of readdirSync(dir, { recursive: true, withFileTypes: true }).filter(f => f.isFile())
    .map(f => join(f.parentPath, f.name)).sort()) h.update(f.slice(dir.length)).update(readFileSync(f));
  return h.digest("hex");
}

test("#285 external preview rejects changes before writing any copy or registry", t => {
  const { home, source, projectDir, copy, put, cli } = setup(t);
  put("v2");
  const before = digest(home);
  const p = cli("--dry-run");
  assert.equal(digest(home), before);
  put("v3");
  rmSync(join(source, "template"));
  mkdirSync(join(source, "template"));
  writeFileSync(join(source, "template", "new"), "new");
  const state = digest(home);
  assert.throws(() => updateExternalSources({ home, projectDir, expectedPreview: "sha256:" + "0".repeat(64) }), { status: 409 });
  assert.match(p.preview, /^sha256:/);
  const refused = cli("--expected-preview", p.preview);
  assert.notEqual(refused.status, 0);
  assert.equal(refused.code, "preview_changed");
  assert.equal(digest(home), state);
  console.log("stale update sha256", state, digest(home));
  const held = cli();
  assert.equal(held.summary.heldBack, 1);
  assert.equal(held.summary.completed, 0);
  assert.deepEqual(held.sources[0].targets[0].heldBack, ["demo-preview"]);
  assert.equal(readFileSync(join(copy, "template"), "utf8"), "original");
  const next = cli("--dry-run");
  const change = next.sources[0].targets[0].changes[0];
  assert.deepEqual(change.removed, ["template"]);
  assert.deepEqual(change.added, ["template/new"]);
  assert.deepEqual(change.modified, ["SKILL.md"]);
  console.log("preview", JSON.stringify(change));
  assert.equal(cli("--expected-preview", next.preview).status, 0);
  assert.equal(readFileSync(join(copy, "template", "new"), "utf8"), "new");
  const applied = digest(copy);
  assert.deepEqual(cli().sources[0].targets[0].kept, ["demo-preview"]);
  assert.equal(digest(copy), applied);
});

test("#287 missing local source is visible in scoped and full checks and recovers", t => {
  const { home, source, sourceId } = setup(t);
  renameSync(source, source + "-old");
  const check = opts => updateExternalSources({ home, dryRun: true, ...opts }).sources[0];
  for (const opts of [{}, { sourceId }]) {
    const row = check(opts);
    assert.ok(row, "missing local source must remain listed");
    assert.equal(row.id, sourceId);
    assert.deepEqual(row.skills, ["demo-preview"]);
    assert.equal(row.checks[0].name, "demo-preview");
    assert.equal(row.checks[0].status, "source_missing");
    assert.deepEqual(row.checks[0].actions, ["retry"]);
  }
  renameSync(source + "-old", source);
  assert.equal(check().checks[0].status, "up_to_date");
});

for (const verb of ["install", "sync", "import"]) {
  test("#285 " + verb + " preflights both global targets and applies only the new preview", t => {
    const home = mkdtempSync(join(tmpdir(), "preview-"));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    const agents = ["codex", "claude"], skills = ["mindmap"], id = "preview-check";
    const repoRoot = join(home, "distribution");
    const context = { home, repoRoot };
    const source = join(repoRoot, "skills/pub/mindmap");
    mkdirSync(source, { recursive: true });
    mkdirSync(join(repoRoot, "config"));
    writeFileSync(join(repoRoot, "config/catalog.json"), "{}");
    const publish = (version, filename) => {
      writeFileSync(join(source, "SKILL.md"), "---\nname: mindmap\ndescription: test\n---\n" + version);
      writeFileSync(join(source, filename), version);
      writeFileSync(join(repoRoot, "config/skill-manifest.json"),
        JSON.stringify({ "skills/pub/mindmap": ["SKILL.md", filename] }));
    };
    publish("v1", "old.txt");
    const profile = { kind: "parking-skills-profile", schemaVersion: 1, builtinSkills: skills, externalSources: [], presets: [] };
    if (verb === "sync") saveCustomPreset({ ...context, id, title: id, skills });
    const run = opts => {
      if (verb === "install") return runInstallCommand({ agents, skills, installMode: "copy", ...opts }, context);
      if (verb === "sync") return applyPreset({ ...context, installMode: "copy", agents, id, sync: true, ...opts });
      return importProfile({ ...context, installMode: "copy", agents, profile, ...opts });
    };
    const plan = run({ dryRun: true });
    assert.equal(plan.targets.length, 2);
    const copies = plan.targets.map(r => join(r.path, "mindmap"));
    mkdirSync(copies[1], { recursive: true });
    writeFileSync(join(copies[1], "mine.txt"), "user");
    const state = digest(home);
    assert.throws(() => run({ expectedPreview: plan.preview }), { status: 409 });
    assert.equal(digest(home), state);
    assert.equal(existsSync(copies[0]), false);
    rmSync(copies[1], { recursive: true });
    const next = run({ dryRun: true });
    assert.equal(run({ expectedPreview: next.preview }).ok, true);
    for (const copy of copies) assert.equal(readFileSync(join(copy, "old.txt"), "utf8"), "v1");
    publish("v2", "new.txt");
    const installed = copies.map(digest);
    const upgrade = run({ dryRun: true });
    assert.deepEqual(copies.map(digest), installed);
    // Only the shared directory holds files; the other host follows it through its link.
    const [store, linked] = upgrade.targets;
    assert.deepEqual(store.changes, [{
      name: "mindmap", added: ["new.txt"], modified: ["SKILL.md"], removed: ["old.txt"], preserved: [],
    }]);
    assert.deepEqual([linked.changes, linked.kept], [[], ["mindmap"]]);
    const held = run({});
    assert.deepEqual(held.summary, { completed: 0, heldBack: 1 });
    assert.deepEqual(held.targets.map(row => row.heldBack), [["mindmap"], []]);
    assert.equal(held.targets[0].skipped.find(s => s.name === "mindmap").reason, "待确认删除清单");
    assert.deepEqual(copies.map(digest), installed);
    // An edit through the linked host lands in the shared copy, and must invalidate the confirmed plan there too.
    writeFileSync(join(copies[1], "old.txt"), "user modification");
    const edited = digest(copies[0]);
    assert.throws(() => run({ expectedPreview: upgrade.preview }), { status: 409 });
    assert.equal(digest(copies[0]), edited);
    assert.equal(readFileSync(join(copies[1], "old.txt"), "utf8"), "user modification");
    writeFileSync(join(copies[1], "old.txt"), "v1");
    const refreshed = run({ dryRun: true });
    assert.deepEqual(run({ expectedPreview: refreshed.preview }).summary, { completed: 1, heldBack: 0 });
    for (const copy of copies) {
      assert.equal(existsSync(join(copy, "old.txt")), false);
      assert.equal(readFileSync(join(copy, "new.txt"), "utf8"), "v2");
    }
    const applied = copies.map(digest);
    assert.deepEqual(run({}).summary, { completed: 0, heldBack: 0 });
    assert.deepEqual(copies.map(digest), applied);
  });
}

test("#285 target choice, nested deletes and local conflicts are independent of file enumeration", t => {
  const { home, projectDir, source, copy, put } = setup(t);
  const global = addExternalSource({ home, source, agents: ["claude"] });
  const second = join(global.targets[0].path, "demo-preview");
  const check = (options = {}) => updateExternalSources({ home, dryRun: true, ...options });
  const run = (expectedPreview, opts = {}) => updateExternalSources({ home, expectedPreview, ...opts });
  mkdirSync(join(source, "sub"));
  writeFileSync(join(source, "sub", "demo"), "v1");
  run(check().preview);
  put("v2");
  rmSync(join(source, "sub"), { recursive: true });
  const plan = check();
  assert.equal(plan.sources[0].targets.length, 2);
  const read = fs.readdirSync;
  const reversed = new Set();
  fs.readdirSync = (dir, ...args) => {
    const entries = read(dir, ...args);
    if (dir !== source && dir !== copy) return entries;
    const names = entries.map(e => e.name ?? e);
    const result = entries.reverse();
    if (names[0] !== (result[0]?.name ?? result[0])) reversed.add(dir);
    return result;
  };
  syncBuiltinESMExports();
  try {
    const shuffled = check();
    assert.deepEqual(reversed, new Set([source, copy]));
    assert.equal(shuffled.preview, plan.preview);
    assert.deepEqual(shuffled.sources, plan.sources);
  } finally {
    fs.readdirSync = read;
    syncBuiltinESMExports();
  }
  assert.throws(() => run(plan.preview, { projectDir }), { status: 409 });
  writeFileSync(join(second, "sub", "demo"), "mine");
  const state = digest(home);
  assert.throws(() => run(plan.preview), { status: 409 });
  assert.equal(digest(home), state);
  const next = check();
  assert.equal(next.sources[0].checks[0].copies.filter(c => c.localChanged).length, 1);
  run(next.preview);
  assert.equal(existsSync(join(copy, "sub", "demo")), false);
  assert.equal(readFileSync(join(second, "sub", "demo"), "utf8"), "mine");
});
