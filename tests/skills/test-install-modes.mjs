#!/usr/bin/env node
/**
 * Install modes (link default, copy = shared receipt + fan-out links).
 * Every test runs against a synthetic repository in a temp directory: in link mode a
 * write through a host path lands in the linked repo, which must never be this one.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { AGENTS, SKILL_LOCATIONS, resolveLocationInfo } from "../../scripts/agent-registry.mjs";
import { addExternalSource, removeExternalSource } from "../../scripts/skill-external-sources.mjs";
import { installBatch, uninstallBatch } from "../../scripts/skill-install-batch.mjs";
import {
  detectInstallMode,
  inspectManagedLink,
  isLiveDevRepoRoot,
  planSkillTopology,
} from "../../scripts/skill-install-mode.mjs";
import { RECEIPT_FILE, STATE_DIR, backfillRecordedLinkPhysicalPath, readReceipt, recover } from "../../scripts/skill-install-copy.mjs";
import { isReadableRegularFile, normalizePathForCompare } from "../../scripts/skill-paths.mjs";
import { applyPreset, saveCustomPreset } from "../../scripts/skill-presets.mjs";
import { exportProfile, importProfile } from "../../scripts/skill-profile.mjs";
import { discoverAvailableRepoSkills, executeRoutedSkillPlan } from "../../scripts/skill-routing.mjs";
import { runDoctor } from "../../scripts/skill-doctor.mjs";

const realRepo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const HOSTS = ["codex", "claude", "workbuddy"];
const linkType = process.platform === "win32" ? "junction" : "dir";
const isLink = (p) => Boolean(lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink());
const real = (p) => realpathSync(p);
const junction = (path, target) => (symlinkSync(target, path, linkType), path);

function isolatedEnv(home, extra = {}) {
  const env = { ...process.env, HOME: home, USERPROFILE: home, PARKING_AGENTS_HOME: home, PARKING_AGENTS_BACKUP_DIR: join(home, ".parking-agents", "backups"),
    APPDATA: join(home, "AppData", "Roaming"), LOCALAPPDATA: join(home, "AppData", "Local"), XDG_CONFIG_HOME: "" };
  for (const root of [...SKILL_LOCATIONS.map(l => l.root), ...AGENTS.map(a => a.configRoot)])
    for (const key of [...(root?.envVars ?? []), ...(root?.envFileVars ?? [])]) env[key] = "";
  return { ...env, ...extra };
}
// In-process calls read the registry's environment overrides too.
const guardHome = mkdtempSync(join(tmpdir(), "modes-guard-"));
Object.assign(process.env, isolatedEnv(guardHome));
process.on("exit", () => rmSync(guardHome, { recursive: true, force: true }));

function gitExec(cwd, ...args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
}

function fixture(t, names = ["alpha", "beta"], { git = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), "install-modes-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home");
  const repoRoot = join(root, "repo");
  mkdirSync(home);
  mkdirSync(join(repoRoot, "config"), { recursive: true });
  if (git) {
    gitExec(repoRoot, "init", "-q");
    gitExec(repoRoot, "config", "user.email", "test@example.com");
    gitExec(repoRoot, "config", "user.name", "Test");
  }
  writeFileSync(join(repoRoot, "config/catalog.json"), "{}");
  const manifest = {};
  let readyToCommit = false;
  const commit = () => {
    if (!git) return;
    gitExec(repoRoot, "add", "-A");
    const status = gitExec(repoRoot, "status", "--porcelain");
    if (status.trim()) gitExec(repoRoot, "commit", "-q", "-m", "fixture");
  };
  const publish = () => {
    writeFileSync(join(repoRoot, "config/skill-manifest.json"), JSON.stringify(manifest));
    if (readyToCommit) commit();
  };
  const addSkill = (name, category = "pub", files = {}) => {
    const rel = `skills/${category}/${name}`;
    const all = { "SKILL.md": `---\nname: ${name}\ndescription: fixture\n---\nv1\n`, "scripts/run.mjs": "export default 1;\n", ...files };
    for (const [file, text] of Object.entries(all)) {
      mkdirSync(dirname(join(repoRoot, rel, file)), { recursive: true });
      writeFileSync(join(repoRoot, rel, file), text);
    }
    manifest[rel] = Object.keys(all);
    publish();
    return join(repoRoot, rel);
  };
  const dirs = Object.fromEntries(names.map(n => [n, addSkill(n)]));
  readyToCommit = true;
  commit();
  const at = Object.fromEntries(["shared", "claude", "workbuddy"].map(id => [id, resolveLocationInfo(id, home).path]));
  const plan = (opts) => executeRoutedSkillPlan({ agents: HOSTS, skills: ["alpha"], home, repoRoot, ...opts });
  const cli = (script, ...args) => {
    const r = spawnSync(process.execPath, [join(realRepo, "scripts", script), ...args], {
      encoding: "utf8", windowsHide: true, env: isolatedEnv(home, { PARKING_AGENTS_REPO_ROOT: repoRoot }),
    });
    return { ...r, json: args.includes("--json") && r.stdout.trim().startsWith("{") ? JSON.parse(r.stdout) : null };
  };
  return { root, home, repoRoot, dirs, at, addSkill, manifest, publish, plan, cli };
}

/** Every entry with its kind, link target or bytes; the locator file is refreshed on purpose and excluded. */
function snapshot(root) {
  const h = createHash("sha256");
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = join(dir, e.name);
      if (e.name === "cli-locator.json") continue;
      const st = lstatSync(p);
      h.update(relative(root, p) + "\0" + st.mtimeMs + "\0");
      if (st.isSymbolicLink()) h.update("link:" + readlinkSync(p));
      else if (st.isDirectory()) walk(p);
      else h.update(readFileSync(p));
    }
  };
  if (existsSync(root)) walk(root);
  return h.digest("hex");
}

const rowOf = (res, path) => res.targets.find(t => t.path === path);
const assertNoDangling = (at) => {
  for (const dir of Object.values(at)) {
    if (!existsSync(dir)) continue;
    for (const e of readdirSync(dir)) if (isLink(join(dir, e))) assert.ok(existsSync(join(dir, e, "SKILL.md")), `dangling ${join(dir, e)}`);
  }
};

// --- planner -----------------------------------------------------------------------

test("planner: mode, tier and target count decide every entry without touching the disk", () => {
  const repoRoot = resolve("/nowhere/repo");
  const shared = { key: "shared", path: resolve("/nowhere/home/.agents/skills") };
  const claude = { key: "claude", path: resolve("/nowhere/home/.claude/skills") };
  const buddy = { key: "buddy", path: resolve("/nowhere/home/.workbuddy/skills") };
  const inTree = { name: "a", dir: join(repoRoot, "skills", "pub", "a") };
  const cached = { name: "x", tier: 1, dir: resolve("/nowhere/home/.parking-agents/cache/x") };
  const describe = (opts) => planSkillTopology({ shared, repoRoot, liveRepo: true, ...opts }).targets
    .map(t => [t.key, t.canonicalStore, t.implicit, [...t.steps.values()].map(s => [s.name, s.kind, s.destination])]);
  const dest = join(shared.path, "a");

  assert.deepEqual(describe({ skills: [inTree], targets: [claude, shared] }),
    [["shared", false, false, [["a", "repo-link", inTree.dir]]], ["claude", false, false, [["a", "repo-link", inTree.dir]]]]);
  assert.deepEqual(describe({ liveRepo: false, skills: [inTree], targets: [claude, shared] }),
    [["shared", true, false, [["a", "canonical-copy", null]]], ["claude", false, false, [["a", "fanout-link", dest]]]]);
  assert.deepEqual(describe({ installMode: "copy", skills: [inTree], targets: [claude, shared] }),
    [["shared", true, false, [["a", "canonical-copy", null]]], ["claude", false, false, [["a", "fanout-link", dest]]]]);
  assert.deepEqual(describe({ installMode: "copy", skills: [inTree], targets: [claude] }), [["claude", false, false, [["a", "canonical-copy", null]]]]);
  assert.deepEqual(describe({ installMode: "copy", skills: [inTree], targets: [claude, buddy] }).map(r => r.slice(0, 3)),
    [["shared", true, true], ["claude", false, false], ["buddy", false, false]]);
  const unsupported = { name: "anti-ai-writing-kit-zh", dir: join(repoRoot, "skills", "pub", "anti-ai-writing-kit-zh") };
  for (const installMode of ["link", "copy"]) {
    assert.deepEqual(describe({ installMode, skills: [unsupported], targets: [claude, shared] }),
      [["shared", false, false, [["anti-ai-writing-kit-zh", "independent-copy", null]]],
        ["claude", false, false, [["anti-ai-writing-kit-zh", "independent-copy", null]]]]);
  }
  const mixed = planSkillTopology({ shared, repoRoot, liveRepo: true, skills: [inTree, cached], targets: [claude, buddy] });
  assert.deepEqual(mixed.skills.map(s => [s.effectiveMode, Boolean(s.fallbackReason)]), [["link", false], ["copy", true]]);
  assert.deepEqual([...mixed.targets[0].steps.keys()], ["x"], "the added store receives only what needs it");
  assert.throws(() => planSkillTopology({ installMode: "hardlink", shared, repoRoot, liveRepo: true, skills: [], targets: [] }), { status: 400 });
});

// --- link mode -----------------------------------------------------------------------

test("link is the default: hosts read the working tree, repeats write nothing, uninstall leaves the source alone", (t) => {
  const { at, dirs, home, plan, cli } = fixture(t);
  const first = cli("pskills.mjs", "install", "--agents", HOSTS.join(","), "--skills", "alpha", "--json");
  assert.equal(first.status, 0, first.stderr + first.stdout);
  assert.equal(first.json.installMode, "link");
  for (const dir of Object.values(at)) {
    assert.ok(isLink(join(dir, "alpha")));
    assert.equal(real(join(dir, "alpha")), real(dirs.alpha));
  }
  writeFileSync(join(dirs.alpha, "SKILL.md"), "---\nname: alpha\n---\nedited live\n");
  writeFileSync(join(dirs.alpha, "brand-new.md"), "untracked files show up too");
  for (const dir of Object.values(at)) {
    assert.match(readFileSync(join(dir, "alpha", "SKILL.md"), "utf8"), /edited live/);
    assert.ok(existsSync(join(dir, "alpha", "brand-new.md")));
  }
  const before = snapshot(home);
  const again = plan();
  assert.deepEqual(again.targets.map(r => [r.kept, r.created, r.repaired, r.bytesCopied]), again.targets.map(() => [["alpha"], [], [], 0]));
  assert.equal(snapshot(home), before);

  const source = snapshot(dirs.alpha);
  const gone = cli("uninstall-skills.mjs", "--target", "all");
  assert.equal(gone.status, 0, gone.stderr);
  for (const dir of Object.values(at)) assert.equal(lstatSync(join(dir, "alpha"), { throwIfNoEntry: false }), undefined);
  assert.equal(snapshot(dirs.alpha), source);
});

test("a moved or renamed repo skill: the stale managed link is repaired or swept, never followed", (t) => {
  const { at, repoRoot, manifest, publish, plan, home } = fixture(t);
  plan({ skills: ["alpha", "beta"] });
  mkdirSync(join(repoRoot, "skills/moved"));
  renameSync(join(repoRoot, "skills/pub/alpha"), join(repoRoot, "skills/moved/alpha"));
  manifest["skills/moved/alpha"] = manifest["skills/pub/alpha"];
  delete manifest["skills/pub/alpha"];
  publish();
  assert.equal(runDoctor({ home, repoRoot }).foreignEntries.filter(f => f.kind === "broken-managed-link").length, 3);
  assert.deepEqual(rowOf(plan(), at.claude).repaired, ["alpha"]);
  assert.equal(real(join(at.claude, "alpha")), real(join(repoRoot, "skills/moved/alpha")));

  rmSync(join(repoRoot, "skills/pub/beta"), { recursive: true });
  const swept = plan({ verb: "sync-set", skills: null, set: "default" });
  for (const row of swept.targets) assert.deepEqual([row.kept, row.removed], [["alpha"], ["beta"]]);
  assert.equal(isLink(join(at.shared, "beta")), false);
});

// --- copy mode ----------------------------------------------------------------------

test("copy: one receipt in the shared directory, links elsewhere, repeats write nothing", (t) => {
  const { at, home, repoRoot, cli } = fixture(t);
  const args = ["--agents", HOSTS.join(","), "--skills", "alpha", "--json"];
  const first = cli("pskills.mjs", "install", ...args, "--copy");
  assert.equal(first.status, 0, first.stderr + first.stdout);
  assert.ok(readReceipt(join(at.shared, "alpha"), at.shared, "alpha"));
  assert.equal(isLink(join(at.shared, "alpha")), false);
  for (const dir of [at.claude, at.workbuddy]) {
    assert.ok(isLink(join(dir, "alpha")));
    assert.equal(real(join(dir, "alpha")), real(join(at.shared, "alpha")));
  }
  const before = snapshot(home);
  const again = cli("pskills.mjs", "install", ...args, "--mode", "copy").json;
  assert.ok(again.targets.every(r => r.kept.length === 1 && !r.created.length && !r.repaired.length));
  assert.equal(snapshot(home), before);

  // An updated repo reaches every host by updating the single copy.
  writeFileSync(join(repoRoot, "skills/pub/alpha/SKILL.md"), "---\nname: alpha\n---\nv2\n");
  assert.doesNotMatch(readFileSync(join(at.claude, "alpha/SKILL.md"), "utf8"), /v2/);
  const update = cli("pskills.mjs", "install", ...args, "--copy").json;
  assert.deepEqual(update.targets.map(r => r.repaired), [["alpha"], [], []]);
  assert.match(readFileSync(join(at.claude, "alpha/SKILL.md"), "utf8"), /v2/);
});

test("copy: a single directory gets a plain copy; two private hosts add the shared store openly", (t) => {
  const { at, root, plan, cli } = fixture(t);
  assert.equal(plan({ installMode: "copy", agents: ["claude"] }).targets.length, 1);
  assert.ok(readReceipt(join(at.claude, "alpha"), at.claude, "alpha"));
  assert.equal(existsSync(at.shared), false);

  const project = join(root, "project");
  assert.equal(cli("pskills.mjs", "install", "--project", project, "--skills", "alpha", "--copy", "--json").status, 0);
  const projectSkills = join(project, ".agents", "skills");
  assert.ok(readReceipt(join(projectSkills, "alpha"), projectSkills, "alpha"));

  const preview = plan({ installMode: "copy", agents: ["claude", "workbuddy"], skills: ["beta"], dryRun: true });
  const store = rowOf(preview, at.shared);
  assert.deepEqual([store.canonicalStore, store.implicit, store.created], [true, true, ["beta"]]);
  assert.ok(preview.previews[store.key].beta, "the added directory is part of the confirmed preview");
  assert.equal(existsSync(at.shared), false);
  plan({ installMode: "copy", agents: ["claude", "workbuddy"], skills: ["beta"], previews: preview.previews });
  assert.equal(real(join(at.workbuddy, "beta")), real(join(at.shared, "beta")));
});

test("uninstalling the shared copy hands linked hosts their own copy; uninstalling everywhere leaves nothing", (t) => {
  const { at, plan, cli } = fixture(t);
  plan({ installMode: "copy" });
  const origin = readReceipt(join(at.shared, "alpha"), at.shared, "alpha");
  const dry = cli("pskills.mjs", "remove", "--target", "agents", "--skills", "alpha", "--dry-run", "--json").json;
  assert.deepEqual(dry.targets[0].materialized.map(m => m.path).sort(), [join(at.claude, "alpha"), join(at.workbuddy, "alpha")].sort());
  assert.ok(isLink(join(at.claude, "alpha")));

  const done = cli("pskills.mjs", "remove", "--target", "agents", "--skills", "alpha", "--json");
  assert.equal(done.status, 0, done.stdout);
  assert.equal(existsSync(join(at.shared, "alpha")), false);
  for (const dir of [at.claude, at.workbuddy]) {
    assert.equal(isLink(join(dir, "alpha")), false);
    const receipt = readReceipt(join(dir, "alpha"), dir, "alpha");
    assert.deepEqual([receipt.source, receipt.hashes.artifact], [origin.source, origin.hashes.artifact]);
    assert.equal(readdirSync(dirname(dir)).some(n => n.endsWith("-previous-links")), false, "no leftover link archive");
  }
  assertNoDangling(at);

  plan({ installMode: "copy" });
  assert.ok(isLink(join(at.claude, "alpha")), "a clean materialized copy can go back to a link");
  const all = plan({ verb: "uninstall" });
  assert.ok(all.targets.every(r => r.removed.length === 1 && r.materialized.length === 0));
  for (const dir of Object.values(at)) assert.equal(lstatSync(join(dir, "alpha"), { throwIfNoEntry: false }), undefined);
});

test("removing a private link leaves the shared copy and other hosts alone", (t) => {
  const { at, plan } = fixture(t);
  plan({ installMode: "copy" });
  const sharedCopy = snapshot(join(at.shared, "alpha"));
  const res = plan({ verb: "uninstall", agents: ["claude"], onlyKeys: [resolveLocationInfo("claude", dirname(dirname(at.claude))).normalizedKey] });
  assert.deepEqual(res.targets.map(r => r.path), [at.claude]);
  assert.equal(snapshot(join(at.shared, "alpha")), sharedCopy);
  assert.ok(existsSync(join(at.workbuddy, "alpha", "SKILL.md")));
});

test("a killed hand-over is finished by recovery, not left half linked", (t) => {
  const { at, repoRoot, home, plan } = fixture(t);
  for (const [point, result] of [["after-journal", "rolled-back"], ["after-backup", "rolled-forward"], ["after-swap", "completed"]]) {
    plan({ installMode: "copy", agents: ["codex", "claude"] });
    assert.ok(isLink(join(at.claude, "alpha")));
    const code = `import { uninstallBatch } from ${JSON.stringify(new URL("../../scripts/skill-install-batch.mjs", import.meta.url).href)};
      uninstallBatch({ targets: [{ key: "s", path: ${JSON.stringify(at.shared)} }], root: ${JSON.stringify(repoRoot)}, home: ${JSON.stringify(home)},
        all: [{ name: "alpha", dir: ${JSON.stringify(join(repoRoot, "skills/pub/alpha"))} }], selected: ["alpha"] });`;
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", env: isolatedEnv(home, { SKILL_INSTALL_COPY_CRASH_AT: point }) });
    assert.equal(r.status, 86, r.stderr);
    assert.ok(existsSync(join(at.shared, "alpha", "SKILL.md")), "the shared copy is only removed after the hand-over");
    assert.deepEqual(recover({ targetRoot: at.claude }), { actions: [{ name: "alpha", result }], pending: [] });
    assert.ok(existsSync(join(at.claude, "alpha", "SKILL.md")));
  }
});

test("retrying one host keeps its place in the topology", (t) => {
  const { at, home, plan } = fixture(t);
  const only = (id, opts = {}) => plan({ installMode: "copy", agents: ["codex", "claude"], onlyKeys: [resolveLocationInfo(id, home).normalizedKey], ...opts });
  const early = only("claude");
  assert.deepEqual([early.targets.length, early.targets[0].skippedConflict], [1, ["alpha"]], "no shared copy yet, so no link either");
  only("shared");
  assert.deepEqual(only("claude").targets.map(r => r.created), [["alpha"]]);
  assert.equal(real(join(at.claude, "alpha")), real(join(at.shared, "alpha")));
});

// --- switching and protection -------------------------------------------------------

test("mode switches convert clean entries both ways and only ever remove the link itself", (t) => {
  const { at, dirs, plan } = fixture(t);
  const source = snapshot(dirs.alpha);
  plan();
  const toCopy = plan({ installMode: "copy" });
  assert.ok(toCopy.targets.every(r => r.repaired.includes("alpha")));
  assert.equal(real(join(at.claude, "alpha")), real(join(at.shared, "alpha")));
  assert.equal(snapshot(dirs.alpha), source);
  const toLink = plan({ installMode: "link" });
  assert.ok(toLink.targets.every(r => r.repaired.includes("alpha")));
  for (const dir of Object.values(at)) assert.equal(real(join(dir, "alpha")), real(dirs.alpha));
  assert.equal(snapshot(dirs.alpha), source);
});

test("a clean copy switches to a link even while the source has unpublished files", (t) => {
  const { at, dirs, plan } = fixture(t);
  plan({ installMode: "copy", agents: ["codex"] });
  writeFileSync(join(dirs.alpha, "untracked-draft.md"), "not yet added to git");
  assert.deepEqual(plan({ agents: ["codex"] }).targets[0].repaired, ["alpha"]);
  assert.equal(real(join(at.shared, "alpha")), real(dirs.alpha));
});

test("local edits, foreign directories and foreign links survive both modes and uninstall", (t) => {
  const { at, root, home, repoRoot, addSkill, plan } = fixture(t);
  for (const n of ["dirty", "extra", "handmade", "outside", "sibling", "customized"]) addSkill(n);
  writeFileSync(join(repoRoot, "config/skill-lifecycle.json"),
    JSON.stringify({ schemaVersion: 1, retired: [], preservedUserFiles: { "parking-agents:skills/pub/customized": ["mine.md"] } }));
  plan({ installMode: "copy", agents: ["codex"], skills: ["dirty", "extra", "customized"] });
  writeFileSync(join(at.shared, "dirty/SKILL.md"), "my edit");
  writeFileSync(join(at.shared, "extra/notes.md"), "my notes");
  writeFileSync(join(at.shared, "customized/mine.md"), "my rules");
  mkdirSync(join(at.shared, "handmade"));
  writeFileSync(join(at.shared, "handmade/SKILL.md"), "mine");
  const elsewhere = join(root, "elsewhere");
  mkdirSync(elsewhere);
  writeFileSync(join(elsewhere, "SKILL.md"), "someone else's");
  symlinkSync(elsewhere, join(at.shared, "outside"), linkType);
  // A link into the shared directory whose entry we do not own is foreign as well.
  mkdirSync(join(at.shared, "sibling"));
  writeFileSync(join(at.shared, "sibling/SKILL.md"), "not ours");
  mkdirSync(at.claude, { recursive: true });
  symlinkSync(join(at.shared, "sibling"), join(at.claude, "sibling"), linkType);

  const names = ["dirty", "extra", "handmade", "outside", "sibling", "customized"];
  const protectedEntries = [
    join(at.shared, "dirty"),
    join(at.shared, "extra"),
    join(at.shared, "handmade"),
    join(at.shared, "outside"),
    join(at.shared, "sibling"),
    join(at.shared, "customized"),
    join(at.claude, "sibling"),
    elsewhere,
  ];
  const beforeDigests = Object.fromEntries(protectedEntries.map(p => [p, snapshot(p)]));
  const beforeOutsideTarget = readlinkSync(join(at.shared, "outside"));
  const beforeSiblingTarget = readlinkSync(join(at.claude, "sibling"));
  for (const opts of [{ installMode: "link" }, { installMode: "copy" }, { verb: "uninstall" }]) {
    const row = rowOf(plan({ agents: ["codex", "claude"], skills: names, ...opts }), at.shared);
    const guarded = names.filter(n => opts.installMode !== "copy" || n !== "customized");
    assert.deepEqual(row.skippedConflict.filter(n => n !== "customized" || guarded.includes(n)).sort(), guarded.sort(), JSON.stringify(opts));
    for (const list of [row.created, row.repaired, row.removed]) assert.deepEqual(list, []);
  }
  rmSync(join(at.claude, "customized"), { recursive: true, force: true });
  for (const p of protectedEntries) assert.equal(snapshot(p), beforeDigests[p], `mutated ${p}`);
  assert.equal(lstatSync(join(at.shared, "handmade")).isDirectory(), true);
  assert.equal(readReceipt(join(at.shared, "handmade"), at.shared, "handmade"), null);
  assert.equal(readlinkSync(join(at.shared, "outside")), beforeOutsideTarget);
  assert.equal(readlinkSync(join(at.claude, "sibling")), beforeSiblingTarget);
  assert.equal(readFileSync(join(elsewhere, "SKILL.md"), "utf8"), "someone else's");
});

test("no shared entity, no link: a blocked canonical copy never produces a dangling host", (t) => {
  const { at, plan } = fixture(t);
  mkdirSync(join(at.shared, "alpha"), { recursive: true });
  writeFileSync(join(at.shared, "alpha/SKILL.md"), "foreign");
  const row = rowOf(plan({ installMode: "copy" }), at.claude);
  assert.deepEqual(row.skippedConflict, ["alpha"]);
  assert.match(row.skipped[0].reason, /共享副本未就绪/);
  assert.equal(lstatSync(join(at.claude, "alpha"), { throwIfNoEntry: false }), undefined);
  assert.equal(readFileSync(join(at.shared, "alpha/SKILL.md"), "utf8"), "foreign");
});

test("when the OS refuses links, the host gets a managed copy and an existing copy is not given up", (t) => {
  const { at, home, repoRoot, dirs } = fixture(t);
  const target = (id) => ({ ...resolveLocationInfo(id, home), key: resolveLocationInfo(id, home).normalizedKey, locationIds: [id] });
  const denied = () => { throw Object.assign(new Error("operation not permitted"), { code: "EPERM" }); };
  const run = (createLink) => installBatch({ installMode: "copy", targets: [target("shared"), target("claude")], all: [{ name: "alpha", dir: dirs.alpha }],
    selected: ["alpha"], root: repoRoot, home, createLink });
  const [, row] = run(denied);
  assert.deepEqual([row.created, row.plans[0].kind, row.plans[0].effectiveMode], [["alpha"], "copy-fallback", "copy"]);
  assert.match(row.plans[0].fallbackReason, /EPERM/);
  assert.ok(readReceipt(join(at.claude, "alpha"), at.claude, "alpha"));
  const beforeCopy = snapshot(join(at.claude, "alpha"));
  assert.deepEqual(run(denied)[1].kept, ["alpha"]);
  assert.deepEqual(readdirSync(at.claude).filter(n => n !== STATE_DIR), ["alpha"]);
  assert.equal(snapshot(join(at.claude, "alpha")), beforeCopy);
  assert.deepEqual(run()[1].repaired, ["alpha"], "links are used again once the OS allows them");
});

test("a host directory that is itself a link to the shared one is the same target", (t) => {
  const { at, plan } = fixture(t);
  mkdirSync(at.shared, { recursive: true });
  mkdirSync(dirname(at.claude), { recursive: true });
  symlinkSync(at.shared, at.claude, linkType);
  for (const installMode of ["copy", "link"]) {
    const res = plan({ installMode, agents: ["codex", "claude"] });
    assert.equal(res.targets.length, 1);
    assert.ok(existsSync(join(at.claude, "alpha", "SKILL.md")));
  }
  plan({ verb: "uninstall" });
  assert.equal(lstatSync(join(at.shared, "alpha"), { throwIfNoEntry: false }), undefined);
});

// --- sources outside the working tree -------------------------------------------------

test("link mode never links into a cache: external skills use the shared copy, and go away without dangling", (t) => {
  const { at, root, home, repoRoot } = fixture(t);
  const source = join(root, "ext", "outsider");
  mkdirSync(source, { recursive: true });
  writeFileSync(join(source, "SKILL.md"), "---\nname: outsider\ndescription: external fixture\n---\n");
  const added = addExternalSource({ source, agents: ["codex"], home, repoRoot });
  assert.equal(added.ok, true);
  saveCustomPreset({ id: "mix", title: "mix", skills: ["alpha", "outsider"], home, repoRoot });
  const scope = { id: "mix", agents: ["codex", "claude"], home, repoRoot };
  const dry = applyPreset({ ...scope, dryRun: true });
  const res = applyPreset({ ...scope, expectedPreview: dry.preview });
  assert.equal(res.ok, true);
  const plans = Object.fromEntries(rowOf(res, at.claude).plans.map(p => [p.name, [p.kind, p.effectiveMode]]));
  assert.deepEqual(plans, { alpha: ["repo-link", "link"], outsider: ["fanout-link", "copy"] });
  assert.ok(readReceipt(join(at.shared, "outsider"), at.shared, "outsider"));
  assert.equal(real(join(at.claude, "outsider")), real(join(at.shared, "outsider")));
  assert.equal(real(join(at.claude, "alpha")), real(join(repoRoot, "skills/pub/alpha")));
  // Installing the same source again is not a collision with our own link.
  assert.equal(addExternalSource({ source, agents: ["codex", "claude"], home, repoRoot }).ok, true);

  const gone = removeExternalSource({ sourceId: added.source.id, uninstall: true, agents: ["codex"], home, repoRoot });
  assert.equal(gone.ok, true);
  assert.equal(existsSync(join(at.shared, "outsider")), false);
  assert.ok(readReceipt(join(at.claude, "outsider"), at.claude, "outsider"), "the host outside the scope keeps a working copy");
  assertNoDangling(at);
});

test("preset sync sweeps external links and copies together; fill-missing leaves existing entries as they are", (t) => {
  const { at, root, home, repoRoot } = fixture(t);
  const source = join(root, "ext", "outsider");
  mkdirSync(source, { recursive: true });
  writeFileSync(join(source, "SKILL.md"), "---\nname: outsider\ndescription: external fixture\n---\n");
  addExternalSource({ source, agents: ["codex"], home, repoRoot });
  const agents = ["codex", "claude"];
  saveCustomPreset({ id: "ext", title: "ext", skills: ["outsider"], home, repoRoot });
  saveCustomPreset({ id: "both", title: "both", skills: ["alpha", "beta"], home, repoRoot });
  applyPreset({ id: "ext", agents, home, repoRoot });
  executeRoutedSkillPlan({ agents: ["codex"], skills: ["alpha"], installMode: "copy", home, repoRoot });

  const fill = applyPreset({ id: "both", agents, fillMissing: true, home, repoRoot });
  assert.deepEqual(rowOf(fill, at.shared).created, ["beta"]);
  assert.ok(readReceipt(join(at.shared, "alpha"), at.shared, "alpha"), "the existing copy was not switched to a link");
  assert.deepEqual(rowOf(fill, at.claude).created, ["alpha", "beta"]);

  const dry = applyPreset({ id: "both", agents, sync: true, dryRun: true, home, repoRoot });
  assert.deepEqual(dry.targets.map(r => [r.removed, r.materialized]), [[["outsider"], []], [["outsider"], []]]);
  applyPreset({ id: "both", agents, sync: true, expectedPreview: dry.preview, home, repoRoot });
  for (const dir of [at.shared, at.claude]) assert.equal(lstatSync(join(dir, "outsider"), { throwIfNoEntry: false }), undefined);
  assertNoDangling(at);
});

test("a profile exported from linked hosts still lists its skills", (t) => {
  const { root, home, repoRoot, plan } = fixture(t);
  plan({ agents: ["claude"], skills: ["alpha"] });
  const { profile } = exportProfile({ home, repoRoot });
  assert.deepEqual(profile.builtinSkills, ["alpha"]);
  const homeB = join(root, "home-b");
  mkdirSync(homeB);
  const imported = importProfile({ profile, agents: ["codex"], home: homeB, repoRoot });
  assert.equal(imported.installMode, "link");
  assert.equal(real(join(resolveLocationInfo("shared", homeB).path, "alpha")), real(join(repoRoot, "skills/pub/alpha")));
});

// --- confirmed previews ----------------------------------------------------------------

test("a changed mode or slot after the preview is refused with zero writes", (t) => {
  const { at, root, home, repoRoot, plan, cli } = fixture(t);
  const refused = (fn) => {
    const before = snapshot(home);
    assert.throws(fn, (err) => err.status === 409);
    assert.equal(snapshot(home), before);
  };
  const link = plan({ dryRun: true });
  refused(() => plan({ installMode: "copy", previews: link.previews }));
  const copy = plan({ installMode: "copy", dryRun: true });
  refused(() => plan({ installMode: "link", previews: copy.previews }));
  mkdirSync(at.claude, { recursive: true });
  symlinkSync(root, join(at.claude, "alpha"), linkType);
  refused(() => plan({ previews: link.previews }));
  refused(() => plan({ installMode: "copy", previews: copy.previews }));
  rmSync(join(at.claude, "alpha"));

  saveCustomPreset({ id: "one", title: "one", skills: ["alpha"], home, repoRoot });
  const preset = { id: "one", agents: ["codex", "claude"], home, repoRoot };
  const { preview } = applyPreset({ ...preset, dryRun: true });
  refused(() => applyPreset({ ...preset, installMode: "copy", expectedPreview: preview }));
  const profile = { kind: "parking-skills-profile", schemaVersion: 1, builtinSkills: ["alpha"], externalSources: [], presets: [] };
  const imp = importProfile({ profile, agents: ["codex", "claude"], home, repoRoot, dryRun: true });
  refused(() => importProfile({ profile, agents: ["codex", "claude"], home, repoRoot, installMode: "copy", expectedPreview: imp.preview }));

  const args = ["install", "--agents", "codex,claude", "--skills", "alpha", "--json"];
  const dry = cli("pskills.mjs", ...args, "--dry-run").json;
  const before = snapshot(home);
  const stale = cli("pskills.mjs", ...args, "--copy", "--expected-preview", dry.preview);
  assert.deepEqual([stale.status, stale.json.code], [1, "preview_changed"]);
  assert.equal(snapshot(home), before);
  assert.equal(cli("pskills.mjs", ...args, "--expected-preview", dry.preview).status, 0);
});

// --- command line, status, doctor --------------------------------------------------------

test("both CLIs accept --mode and its aliases and reject contradictions with exit 2", (t) => {
  const { cli, home } = fixture(t);
  const scope = ["--agents", "codex", "--skills", "alpha", "--dry-run"];
  for (const [script, prefix] of [["pskills.mjs", ["install"]], ["install-skills.mjs", []]]) {
    for (const flags of [["--link"], ["--copy"], ["--mode", "link"], ["--mode", "copy"], ["--copy", "--mode", "copy"]])
      assert.equal(cli(script, ...prefix, ...scope, ...flags).status, 0, `${script} ${flags}`);
    for (const flags of [["--link", "--copy"], ["--mode", "hardlink"], ["--mode", "link", "--copy"], ["--mode"]])
      assert.equal(cli(script, ...prefix, ...scope, ...flags).status, 2, `${script} ${flags}`);
  }
  assert.equal(cli("pskills.mjs", "preset", "list", "--copy").status, 2);
  const protocol = cli("pskills.mjs", "protocol", "--json").json;
  assert.deepEqual([protocol.installModes, protocol.defaultInstallMode], [["link", "copy"], "link"]);
  assert.equal(existsSync(join(home, ".agents")), false);
});

test("status and doctor: managed links are healthy, broken and foreign ones are reported", (t) => {
  const { at, root, cli, plan, home, repoRoot } = fixture(t);
  mkdirSync(join(home, ".claude"), { recursive: true });
  plan({ agents: ["codex", "claude"], skills: ["alpha"] });
  plan({ agents: ["codex", "claude"], skills: ["beta"], installMode: "copy" });
  const status = cli("pskills.mjs", "status", "--json").json;
  const claude = status.locations.find(l => l.path === at.claude);
  assert.deepEqual(claude.copies.map(c => [c.name, c.state]), [["alpha", "linked-repo"], ["beta", "linked-canonical"]]);
  assert.deepEqual([claude.counts.managed, claude.counts.linked, claude.counts.drifted, claude.counts.foreign], [2, 2, 0, 0]);
  assert.equal(status.deployments.length, 4);
  const healthy = cli("pskills.mjs", "doctor", "--json");
  assert.equal(healthy.status, 0, healthy.stdout);
  assert.deepEqual(healthy.json.linkedEntries.map(e => e.state).sort(), ["linked-canonical", "linked-repo", "linked-repo"]);

  rmSync(join(repoRoot, "skills/pub/alpha"), { recursive: true });
  symlinkSync(root, join(at.claude, "stranger"), linkType);
  const sick = cli("pskills.mjs", "doctor", "--json");
  assert.equal(sick.status, 1);
  const kinds = Object.fromEntries(sick.json.foreignEntries.filter(f => f.path.startsWith(at.claude)).map(f => [f.name, [f.kind, f.broken]]));
  assert.deepEqual(kinds, { alpha: ["broken-managed-link", true], stranger: ["broken-link", true] });
  assert.equal(cli("pskills.mjs", "adopt", "--skills", "beta", "--target", "claude", "--dry-run", "--json").json.targets[0].entries[0].kind, "managed");
});

test("uninstallBatch treats a scope that includes every linked host as a full removal in the preview too", (t) => {
  const { at, home, repoRoot, dirs, plan } = fixture(t);
  plan({ installMode: "copy" });
  const rows = uninstallBatch({ targets: Object.entries(at).map(([key, path]) => ({ key, path })), all: [{ name: "alpha", dir: dirs.alpha }],
    selected: ["alpha"], root: repoRoot, home, dryRun: true });
  assert.ok(rows.every(r => r.removed.length === 1 && r.materialized.length === 0));
  assert.ok(existsSync(join(at.shared, "alpha")));
});

// --- skill scripts started through a junction -------------------------------------------

/** Walks the tree instead of asking Git, so the check also holds inside an exported bundle. */
function skillScripts(dir = "skills") {
  return readdirSync(join(realRepo, dir), { withFileTypes: true }).flatMap(e => {
    const rel = `${dir}/${e.name}`;
    if (e.isFile()) return /\.m?js$/.test(e.name) ? [rel] : [];
    if (!e.isDirectory() || /^skills\/(deprecated|third-party)$/.test(rel) || /^(node_modules|dist)$/.test(e.name)) return [];
    return skillScripts(rel);
  });
}

test("no in-house skill script compares argv[1] with import.meta.url unless both are real paths", () => {
  const scripts = skillScripts();
  assert.ok(scripts.length > 50, `only ${scripts.length} scripts found`);
  const offenders = scripts.filter(f => {
    const text = readFileSync(join(realRepo, f), "utf8");
    return text.split("\n").some(line => /process\.argv\[1\]/.test(line) && /import\.meta\.url/.test(line) && !/realpathSync|realPath\(/.test(line));
  });
  assert.deepEqual(offenders, []);
});

test("fixed entrypoints behave the same through a junction as from the real path", (t) => {
  const root = mkdtempSync(join(tmpdir(), "entry-junction-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  // Run against copies: some entrypoints write next to themselves.
  const cases = [
    ["skills/product/capability-radar", "scripts/build-radar.mjs", []],
    ["skills/product/capability-radar", "scripts/extract_sources.mjs", []],
    ["skills/product/ceo-copilot", "scripts/validate-portability.mjs", []],
    ["skills/pub/baiduwangpan", "scripts/setup.mjs", ["--help"]],
    ["skills/pub/fix-codex-project", "scripts/prepare.mjs", ["--unknown-flag"]],
    ["skills/pub/fix-codex-project", "scripts/run-once.mjs", []],
    ["skills/ue/jenkins-log-auto-learning", "scripts/validate-raw.mjs", ["--help"]],
    ["skills/workflow/aes-standardize-repo", "assets/run/scripts/run/lib/tmp-root.mjs", ["--print"]],
    ["skills/workflow/aes-worktree-board", "scripts/build-portrait.mjs", []],
    ["skills/workflow/aes-worktree-board", "scripts/master.mjs", ["--unknown-flag"]],
  ];
  // The public bundle ships without the private skills.
  const present = cases.filter(([skill]) => existsSync(join(realRepo, skill)));
  assert.ok(present.length > 0);
  for (const [skill, script, args] of present) {
    const copy = join(root, "source", skill);
    const link = join(root, "host", skill.split("/").pop());
    if (!isLink(link)) {
      cpSync(join(realRepo, skill), copy, { recursive: true, filter: (p) => !/[\\/](node_modules|dist|__pycache__)$/.test(p) });
      mkdirSync(dirname(link), { recursive: true });
      symlinkSync(copy, link, linkType);
    }
    const run = (base) => {
      const r = spawnSync(process.execPath, [join(base, script), ...args], { cwd: root, encoding: "utf8", timeout: 30000, windowsHide: true, env: isolatedEnv(root) });
      return { status: r.status, spoke: Boolean((r.stdout + r.stderr).trim()) };
    };
    const direct = run(copy);
    assert.ok(direct.spoke, `${script} says nothing even when run directly`);
    assert.deepEqual(run(link), direct, `${script} through a junction`);
  }
});

test("a link through a repo junction to an external tree is foreign and never mutated", (t) => {
  const { at, root, repoRoot, plan } = fixture(t);
  const ext = join(root, "outside-tree", "alpha");
  mkdirSync(ext, { recursive: true });
  writeFileSync(join(ext, "SKILL.md"), "external content");
  symlinkSync(join(root, "outside-tree"), join(repoRoot, "skills", "mount"), linkType);
  mkdirSync(at.claude, { recursive: true });
  const mounted = join(repoRoot, "skills", "mount", "alpha");
  symlinkSync(mounted, join(at.claude, "alpha"), linkType);

  const info = inspectManagedLink({ targetRoot: at.claude, name: "alpha", repoRoot, sharedPath: at.shared });
  assert.equal(info.owned, false);
  assert.equal(info.state, "foreign-link");

  const rawBefore = readlinkSync(join(at.claude, "alpha"));
  for (const opts of [{ installMode: "link" }, { installMode: "copy" }, { verb: "uninstall" }]) {
    const res = plan({ agents: ["claude"], skills: ["alpha"], ...opts });
    assert.deepEqual(rowOf(res, at.claude).skippedConflict, ["alpha"], JSON.stringify(opts));
    assert.equal(readlinkSync(join(at.claude, "alpha")), rawBefore);
    assert.equal(readFileSync(join(ext, "SKILL.md"), "utf8"), "external content");
  }
  // Even after the external target vanishes, a dead link through an external mount stays foreign.
  rmSync(ext, { recursive: true, force: true });
  const dead = inspectManagedLink({ targetRoot: at.claude, name: "alpha", repoRoot, sharedPath: at.shared });
  assert.equal(dead.owned, false);
});

test("a loose file named like a skill counts as no install and is protected", (t) => {
  const { at, home, repoRoot } = fixture(t);
  for (const dir of [at.shared, at.claude, at.workbuddy]) mkdirSync(dir, { recursive: true });
  for (const dir of [at.shared, at.claude]) writeFileSync(join(dir, "alpha"), "loose");
  const all = discoverAvailableRepoSkills({ repoRoot, home });
  assert.equal(detectInstallMode({ skills: all, roots: [at.shared, at.claude], repoRoot, sharedPath: at.shared }), null);

  const [row] = installBatch({ targets: [{ key: "claude", path: at.claude }], all, selected: ["alpha"], root: repoRoot, home, fillMissing: true });
  assert.deepEqual(row.skippedConflict, ["alpha"]);
  assert.equal(readFileSync(join(at.claude, "alpha"), "utf8"), "loose");

  junction(join(at.workbuddy, "alpha"), join(at.shared, "alpha"));
  assert.equal(inspectManagedLink({ targetRoot: at.workbuddy, name: "alpha", repoRoot, sharedPath: at.shared }).owned, false);
});

test("stale uninstall preview aborts before removing any link", (t) => {
  const { at, plan } = fixture(t);
  plan({ installMode: "copy" });
  const dry = plan({ verb: "uninstall", dryRun: true });
  writeFileSync(join(at.shared, "alpha", "SKILL.md"), "edited after preview");
  assert.throws(
    () => plan({ verb: "uninstall", previews: dry.previews }),
    (err) => err.status === 409 && err.code === "preview_changed",
  );
  assert.ok(isLink(join(at.claude, "alpha")), "claude link stays intact");
  assert.ok(isLink(join(at.workbuddy, "alpha")), "workbuddy link stays intact");
  assert.equal(readFileSync(join(at.shared, "alpha", "SKILL.md"), "utf8"), "edited after preview");
});

test("preset sync preview pins out-of-scope readers and refuses stale digests", (t) => {
  const { at, home, repoRoot, plan } = fixture(t);
  plan({ installMode: "copy", agents: ["codex"], skills: ["alpha"] });
  saveCustomPreset({ id: "only-beta", title: "only-beta", skills: ["beta"], home, repoRoot });
  const scope = { id: "only-beta", agents: ["codex"], sync: true, installMode: "copy", home, repoRoot };
  const first = applyPreset({ ...scope, dryRun: true });
  // A new out-of-scope reader appears on disk before apply.
  mkdirSync(at.claude, { recursive: true });
  symlinkSync(join(at.shared, "alpha"), join(at.claude, "alpha"), linkType);
  const second = applyPreset({ ...scope, dryRun: true });
  assert.notEqual(second.preview, first.preview);
  assert.equal(second.targets.find(r => r.path === at.shared).materialized.length, 1);
  assert.throws(
    () => applyPreset({ ...scope, expectedPreview: first.preview }),
    (err) => err.status === 409,
  );
  assert.ok(existsSync(join(at.shared, "alpha", "SKILL.md")));
  assert.ok(isLink(join(at.claude, "alpha")));
});

test("copy<->link switch crashes at every point settle cleanly via recover with no orphan .link", (t) => {
  const { at, home, repoRoot, plan } = fixture(t);
  for (const point of ["after-journal", "after-backup", "after-swap"]) {
    // copy -> link on shared while claude links to shared
    plan({ installMode: "copy", agents: ["codex", "claude"] });
    const toLinkCode = `import { executeRoutedSkillPlan } from ${JSON.stringify(new URL("../../scripts/skill-routing.mjs", import.meta.url).href)};
      executeRoutedSkillPlan({ verb: "install", installMode: "link", agents: ["codex"], skills: ["alpha"], home: ${JSON.stringify(home)}, repoRoot: ${JSON.stringify(repoRoot)} });`;
    const r1 = spawnSync(process.execPath, ["--input-type=module", "-e", toLinkCode], {
      encoding: "utf8", env: isolatedEnv(home, { SKILL_INSTALL_COPY_CRASH_AT: point }),
    });
    assert.equal(r1.status, 86, `copy->link ${point}: ${r1.stderr}`);
    const rec1 = recover({ targetRoot: at.shared });
    assert.deepEqual(rec1.pending, []);
    assert.equal(readdirSync(at.shared).some(n => n.endsWith(".link")), false);
    assert.ok(existsSync(join(at.shared, "alpha", "SKILL.md")), `shared readable after copy->link ${point}`);
    assert.ok(existsSync(join(at.claude, "alpha", "SKILL.md")), `claude readable after copy->link ${point}`);

    // link -> copy on shared
    plan({ installMode: "link", agents: ["codex"] });
    const toCopyCode = `import { executeRoutedSkillPlan } from ${JSON.stringify(new URL("../../scripts/skill-routing.mjs", import.meta.url).href)};
      executeRoutedSkillPlan({ verb: "install", installMode: "copy", agents: ["codex"], skills: ["alpha"], home: ${JSON.stringify(home)}, repoRoot: ${JSON.stringify(repoRoot)} });`;
    const r2 = spawnSync(process.execPath, ["--input-type=module", "-e", toCopyCode], {
      encoding: "utf8", env: isolatedEnv(home, { SKILL_INSTALL_COPY_CRASH_AT: point }),
    });
    assert.equal(r2.status, 86, `link->copy ${point}: ${r2.stderr}`);
    const rec2 = recover({ targetRoot: at.shared });
    assert.deepEqual(rec2.pending, []);
    assert.ok(existsSync(join(at.shared, "alpha", "SKILL.md")), `shared readable after link->copy ${point}`);
  }
});

test("direct skill-install-copy.mjs uninstall blocks while dependent links exist", (t) => {
  const { at, dirs, plan, cli } = fixture(t);
  plan({ installMode: "copy" });
  const r = cli("skill-install-copy.mjs", "uninstall", "--target", at.shared, "--skill-dir", dirs.alpha, "--name", "alpha", "--json");
  assert.notEqual(r.status, 0);
  assert.equal(r.json.action, "blocked");
  assert.equal(r.json.code, "shared_dependents");
  assert.equal(r.json.dependents.length, 2);
  assert.ok(existsSync(join(at.claude, "alpha", "SKILL.md")));
  assert.ok(existsSync(join(at.workbuddy, "alpha", "SKILL.md")));
});

test("onlyKeys partial retry requires a healthy canonical copy, rejecting repo-link or missing SKILL.md", (t) => {
  const { at, home, plan } = fixture(t);
  const claudeKey = resolveLocationInfo("claude", home).normalizedKey;
  // Shared holds a repo-link, not a copy.
  plan({ installMode: "link", agents: ["codex"] });
  const r1 = plan({ installMode: "copy", agents: ["codex", "claude"], onlyKeys: [claudeKey] });
  assert.deepEqual(r1.targets[0].skippedConflict, ["alpha"]);
  assert.equal(lstatSync(join(at.claude, "alpha"), { throwIfNoEntry: false }), undefined);

  // Shared holds a copy whose SKILL.md was deleted while receipt remains.
  const copyRes = plan({ installMode: "copy", agents: ["codex"] });
  assert.ok(existsSync(join(at.shared, "alpha", "SKILL.md")), JSON.stringify(copyRes.targets));
  rmSync(join(at.shared, "alpha", "SKILL.md"));
  const r2 = plan({ installMode: "copy", agents: ["codex", "claude"], onlyKeys: [claudeKey] });
  assert.deepEqual(r2.targets[0].skippedConflict, ["alpha"]);
  assert.equal(lstatSync(join(at.claude, "alpha"), { throwIfNoEntry: false }), undefined);
});

test("switching copy->link protects edited shared copy AND its linked readers together", (t) => {
  const { at, plan } = fixture(t);
  plan({ installMode: "copy" });
  writeFileSync(join(at.shared, "alpha", "SKILL.md"), "user local edit");
  const res = plan({ installMode: "link" });
  for (const dir of Object.values(at)) {
    assert.deepEqual(rowOf(res, dir).skippedConflict, ["alpha"]);
    assert.equal(readFileSync(join(dir, "alpha", "SKILL.md"), "utf8"), "user local edit");
  }
  assert.equal(real(join(at.claude, "alpha")), real(join(at.shared, "alpha")));
});

test("physical alias deduplicates promotion, live lock blocks link removal, and recovery cleans promotion backup", (t) => {
  const { at, plan } = fixture(t);
  mkdirSync(dirname(at.workbuddy), { recursive: true });
  mkdirSync(at.claude, { recursive: true });
  symlinkSync(at.claude, at.workbuddy, linkType);
  plan({ installMode: "copy" });
  const sharedKey = resolveLocationInfo("shared", dirname(dirname(at.shared))).normalizedKey;
  const dry = plan({ verb: "uninstall", onlyKeys: [sharedKey], dryRun: true });
  assert.equal(rowOf(dry, at.shared).materialized.length, 1, "aliased claude/workbuddy promoted once");
  const applied = plan({ verb: "uninstall", onlyKeys: [sharedKey], previews: dry.previews });
  assert.equal(rowOf(applied, at.shared).removed.includes("alpha"), true);
  assert.equal(isLink(join(at.claude, "alpha")), false);
  assert.ok(readReceipt(join(at.claude, "alpha"), at.claude, "alpha"));

  // A live lock on target blocks link removal.
  plan({ installMode: "link", agents: ["claude"] });
  const lockDir = join(at.claude, STATE_DIR, "lock");
  mkdirSync(lockDir, { recursive: true });
  // The marker name is what acquireLock reads; any other file name is an unrecognized lock.
  writeFileSync(join(lockDir, `${process.pid}-test-12345678`), "");
  try {
    const blocked = plan({ verb: "uninstall", agents: ["claude"], onlyKeys: [resolveLocationInfo("claude", dirname(dirname(at.claude))).normalizedKey] });
    const claudeRow = rowOf(blocked, at.claude);
    assert.equal(claudeRow.ok, false);
    assert.match(claudeRow.error, new RegExp(`PID ${process.pid}`));
    assert.equal(claudeRow.removed.length, 0);
    assert.ok(isLink(join(at.claude, "alpha")));
  } finally {
    rmSync(lockDir, { recursive: true, force: true });
  }
});

test("anti-ai-writing-kit-zh installs as independent copies in both modes and runs --plan from every host", (t) => {
  // onlyNames narrows which third-party entries get resolved; in-tree skills are all listed, so pick by name.
  const kit = discoverAvailableRepoSkills({ repoRoot: realRepo, onlyNames: ["anti-ai-writing-kit-zh"] })
    .find(s => s.name === "anti-ai-writing-kit-zh");
  assert.ok(kit, "anti-ai-writing-kit-zh not discovered");
  assert.ok(existsSync(join(kit.dir, "scripts/print-customization.mjs")), "print-customization.mjs missing");
  const home = mkdtempSync(join(tmpdir(), "f7-kit-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const at = Object.fromEntries(["shared", "claude", "workbuddy"].map(id => [id, resolveLocationInfo(id, home).path]));
  for (const installMode of ["link", "copy"]) {
    const res = executeRoutedSkillPlan({
      verb: "install", installMode, agents: HOSTS, skills: ["anti-ai-writing-kit-zh"], home, repoRoot: realRepo,
    });
    for (const dir of Object.values(at)) {
      const row = rowOf(res, dir);
      assert.equal(row.plans[0].kind, "independent-copy", `${installMode} ${dir}`);
      assert.match(row.plans[0].fallbackReason, /print-customization\.mjs/);
      assert.equal(isLink(join(dir, "anti-ai-writing-kit-zh")), false);
      assert.ok(readReceipt(join(dir, "anti-ai-writing-kit-zh"), dir, "anti-ai-writing-kit-zh"));
      const run = spawnSync(
        process.execPath,
        [join(dir, "anti-ai-writing-kit-zh", "scripts", "print-customization.mjs"), "--plan"],
        { encoding: "utf8", windowsHide: true, env: isolatedEnv(home) },
      );
      assert.equal(run.status, 0, run.stderr);
      assert.ok(run.stdout.trim().length > 0, `empty stdout in ${installMode} at ${dir}`);
    }
  }
});

test("non-git snapshot and publicBundle fall back to managed copy so removing source never breaks hosts", (t) => {
  const { at, repoRoot, plan } = fixture(t, ["alpha"], { git: false });
  assert.equal(isLiveDevRepoRoot(repoRoot), false);
  const res = plan({ installMode: "link", agents: ["codex", "claude"], skills: ["alpha"] });
  assert.equal(rowOf(res, at.shared).plans[0].kind, "canonical-copy");
  assert.equal(rowOf(res, at.claude).plans[0].kind, "fanout-link");
  assert.match(rowOf(res, at.shared).plans[0].fallbackReason, /分发包|没有 \.git/);
  rmSync(repoRoot, { recursive: true, force: true });
  assert.ok(existsSync(join(at.shared, "alpha", "SKILL.md")));
  assert.ok(existsSync(join(at.claude, "alpha", "SKILL.md")));

  // Repo with .git AND publicBundle: true is also a distribution bundle.
  const b = fixture(t, ["alpha"], { git: true });
  writeFileSync(join(b.repoRoot, "config/public-release.json"), JSON.stringify({ publicBundle: true }));
  assert.equal(isLiveDevRepoRoot(b.repoRoot), false);
});

test("profiles and presets persist installMode=copy and honor explicit overrides and legacy defaults", (t) => {
  const { at, root, home, repoRoot, plan } = fixture(t);
  plan({ installMode: "copy", agents: ["codex", "claude"], skills: ["alpha"] });
  const { profile } = exportProfile({ home, repoRoot });
  assert.equal(profile.installMode, "copy");

  const homeCopy = join(root, "home-copy");
  mkdirSync(homeCopy);
  const impCopy = importProfile({ profile, agents: ["codex", "claude"], home: homeCopy, repoRoot });
  assert.equal(impCopy.installMode, "copy");
  assert.equal(isLink(join(resolveLocationInfo("shared", homeCopy).path, "alpha")), false);

  // Explicit override wins over saved installMode.
  const homeOverride = join(root, "home-override");
  mkdirSync(homeOverride);
  const impLink = importProfile({ profile, agents: ["codex", "claude"], installMode: "link", home: homeOverride, repoRoot });
  assert.equal(impLink.installMode, "link");
  assert.ok(isLink(join(resolveLocationInfo("shared", homeOverride).path, "alpha")));

  // Legacy profile without installMode defaults to link.
  const legacy = { ...profile };
  delete legacy.installMode;
  const homeLegacy = join(root, "home-legacy");
  mkdirSync(homeLegacy);
  assert.equal(importProfile({ profile: legacy, agents: ["codex"], home: homeLegacy, repoRoot }).installMode, "link");

  // Presets persist installMode too.
  saveCustomPreset({ id: "pinned-copy", title: "pinned-copy", skills: ["alpha"], installMode: "copy", home, repoRoot });
  const homePreset = join(root, "home-preset");
  mkdirSync(homePreset);
  saveCustomPreset({ id: "pinned-copy", title: "pinned-copy", skills: ["alpha"], installMode: "copy", home: homePreset, repoRoot });
  const applied = applyPreset({ id: "pinned-copy", agents: ["codex", "claude"], home: homePreset, repoRoot });
  assert.equal(applied.installMode, "copy");
  assert.equal(isLink(join(resolveLocationInfo("shared", homePreset).path, "alpha")), false);
  assert.ok(isLink(join(resolveLocationInfo("claude", homePreset).path, "alpha")));
  assert.ok(existsSync(join(at.shared, "alpha", "SKILL.md")));
});

test("changing CLAUDE_CONFIG_DIR still finds recorded fan-out links on uninstall and doctor", (t) => {
  const { at, root, home, repoRoot, plan } = fixture(t);
  plan({ installMode: "copy", agents: ["codex", "claude"], skills: ["alpha"] });
  const oldClaudeLink = join(at.claude, "alpha");
  assert.ok(isLink(oldClaudeLink));

  const movedConfig = join(root, "moved-claude-config");
  mkdirSync(movedConfig, { recursive: true });
  const prevEnv = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = movedConfig;
  try {
    const doc = runDoctor({ home, repoRoot });
    assert.ok(doc.linkedEntries.some(e => real(e.path) === real(oldClaudeLink) || e.path === oldClaudeLink));
    const sharedKey = resolveLocationInfo("shared", home).normalizedKey;
    const removed = plan({ verb: "uninstall", onlyKeys: [sharedKey] });
    assert.equal(rowOf(removed, at.shared).removed.includes("alpha"), true);
    assert.equal(rowOf(removed, at.shared).materialized.length, 1);
    assert.equal(isLink(oldClaudeLink), false);
    assert.ok(existsSync(join(oldClaudeLink, "SKILL.md")));
    assert.ok(readReceipt(oldClaudeLink, at.claude, "alpha"));
  } finally {
    process.env.CLAUDE_CONFIG_DIR = prevEnv;
  }
});

test("normalizePathForCompare preserves Windows drive-root slash", () => {
  assert.equal(normalizePathForCompare("D:\\", "win32"), "d:/");
  assert.equal(normalizePathForCompare("D:\\FOO\\Bar\\", "win32"), "d:/foo/bar");
});

/** .claude is a junction to `A`; the returned function retargets it to `B`, which links the same shared entry. */
function retargetableClaude(t) {
  const fx = fixture(t, ["alpha"]);
  const [A, B] = ["claude-a", "claude-b"].map(n => join(fx.root, n));
  mkdirSync(A);
  const claudeDir = dirname(fx.at.claude);
  symlinkSync(A, claudeDir, linkType);
  fx.plan({ installMode: "copy", agents: ["codex", "claude"] });
  const retarget = () => {
    mkdirSync(join(B, "skills"), { recursive: true });
    symlinkSync(join(fx.at.shared, "alpha"), join(B, "skills", "alpha"), linkType);
    rmSync(claudeDir, { recursive: false, force: true });
    symlinkSync(B, claudeDir, linkType);
  };
  return { ...fx, A, B, retarget };
}

for (const id of ["claude", "shared"]) {
  test(`a preview for ${id} is refused after .claude moves to another physical directory`, (t) => {
    const { at, home, A, B, retarget, plan } = retargetableClaude(t);
    const scope = { verb: "uninstall", agents: ["codex", "claude"], onlyKeys: [resolveLocationInfo(id, home).normalizedKey] };
    const dry = plan({ ...scope, dryRun: true });
    retarget();
    assert.notDeepEqual(plan({ ...scope, dryRun: true }).previews, dry.previews);
    const before = [A, B, at.shared].map(snapshot);
    assert.throws(() => plan({ ...scope, previews: dry.previews }), (err) => err.status === 409 && err.code === "preview_changed");
    assert.deepEqual([A, B, at.shared].map(snapshot), before);
  });
}

test("the link recorded in the old physical directory is not orphaned after .claude moves", (t) => {
  const { at, home, A, B, retarget, plan } = retargetableClaude(t);
  retarget();
  const res = plan({ verb: "uninstall", agents: ["codex", "claude"], onlyKeys: [resolveLocationInfo("shared", home).normalizedKey] });
  assert.deepEqual(rowOf(res, at.shared).removed, ["alpha"]);
  for (const dir of [A, B]) {
    const entry = join(dir, "skills", "alpha");
    assert.equal(isLink(entry), false, entry);
    assert.ok(existsSync(join(entry, "SKILL.md")), `orphaned ${entry}`);
  }
});

function crashPlan(home, repoRoot, point, opts) {
  const code = `import { executeRoutedSkillPlan } from ${JSON.stringify(new URL("../../scripts/skill-routing.mjs", import.meta.url).href)};
    executeRoutedSkillPlan(${JSON.stringify({ verb: "install", skills: ["alpha"], home, repoRoot, ...opts })});`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], {
    encoding: "utf8", windowsHide: true, env: isolatedEnv(home, { SKILL_INSTALL_COPY_CRASH_AT: point }),
  });
  assert.equal(r.status, 86, `${point} ${opts.verb ?? "install"}: ${r.stdout}${r.stderr}`);
}

const skillText = dir => readFileSync(join(dir, "alpha", "SKILL.md"), "utf8");

/** Uninstall or update crashed after logging, then the held copy was swapped for an older receipted one. */
function swappedBackup(t, verb) {
  const fx = fixture(t, ["alpha"]);
  const { at, root, dirs, home, repoRoot, addSkill, plan } = fx;
  addSkill("alpha", "pub", { "local.txt": "UNIQUE" });
  plan({ installMode: "copy", agents: ["codex"] });
  const older = join(root, "older");
  cpSync(join(at.shared, "alpha"), older, { recursive: true });
  rmSync(join(dirs.alpha, "local.txt"));
  // Reinstall from scratch: an upgrade that drops a file is held until confirmed.
  plan({ verb: "uninstall", agents: ["codex"] });
  addSkill("alpha", "pub", { "SKILL.md": "---\nname: alpha\ndescription: fixture\n---\nv2\n" });
  plan({ installMode: "copy", agents: ["codex"] });
  assert.ok(!existsSync(join(at.shared, "alpha", "local.txt")), verb);
  if (verb === "install") addSkill("alpha", "pub", { "SKILL.md": "---\nname: alpha\ndescription: fixture\n---\nv3\n" });
  crashPlan(home, repoRoot, "after-log", { verb, installMode: "copy", agents: ["codex"] });
  const state = join(at.shared, STATE_DIR);
  const [held] = ["backup", "trash"].flatMap(dir => existsSync(join(state, dir)) ? readdirSync(join(state, dir)).map(tx => join(state, dir, tx)) : []);
  rmSync(held, { recursive: true, force: true });
  renameSync(older, held);
  return { ...fx, held };
}

const fileSymlinksAllowed = (() => {
  const dir = mkdtempSync(join(tmpdir(), "modes-symlink-"));
  try {
    writeFileSync(join(dir, "target"), "");
    symlinkSync(join(dir, "target"), join(dir, "link"), "file");
    return true;
  } catch (err) {
    if (err.code !== "EPERM") throw err;
    return false;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
})();
const needsFileSymlinks = { skip: !fileSymlinksAllowed && "this account cannot create file symlinks" };

function linkSkillMdOutside(root, skillDir) {
  const outside = join(root, "FOREIGN.md");
  writeFileSync(outside, "FOREIGN");
  rmSync(join(skillDir, "SKILL.md"));
  symlinkSync(outside, join(skillDir, "SKILL.md"), "file");
}

test("recovery rejects a link source whose SKILL.md became a file symlink", needsFileSymlinks, (t) => {
  for (const point of ["after-backup", "after-swap", "after-log"]) {
    const { at, root, dirs, home, repoRoot, plan } = fixture(t, ["alpha"]);
    plan({ installMode: "copy" });
    const original = skillText(at.shared);
    crashPlan(home, repoRoot, point, { installMode: "link", agents: ["codex"] });
    linkSkillMdOutside(root, dirs.alpha);
    assert.deepEqual(recover({ targetRoot: at.shared }), { actions: [{ name: "alpha", result: "restored-backup" }], pending: [] }, point);
    assert.equal(isLink(join(at.shared, "alpha")), false, point);
    for (const dir of [at.shared, at.claude, at.workbuddy]) assert.equal(skillText(dir), original, `${point} ${dir}`);
  }
});

test("recovery rejects a shared copy whose SKILL.md became a file symlink", needsFileSymlinks, (t) => {
  for (const point of ["after-backup", "after-swap", "after-log"]) {
    const { at, root, dirs } = interruptedSwitchToShared(t, point);
    linkSkillMdOutside(root, join(at.shared, "alpha"));
    assert.deepEqual(recover({ targetRoot: at.claude }), { actions: [{ name: "alpha", result: "restored-backup" }], pending: [] }, point);
    assert.equal(real(join(at.claude, "alpha")), real(dirs.alpha), point);
  }
});

test("a rollback never relinks an old entry whose SKILL.md is a file symlink", needsFileSymlinks, (t) => {
  const toShared = interruptedSwitchToShared(t);
  rmSync(join(toShared.at.shared, "alpha"), { recursive: true, force: true });
  linkSkillMdOutside(toShared.root, toShared.dirs.alpha);

  const toRepo = fixture(t, ["alpha"]);
  toRepo.plan({ installMode: "copy", agents: ["codex", "claude"] });
  crashPlan(toRepo.home, toRepo.repoRoot, "after-backup",
    { installMode: "link", agents: ["codex", "claude"], onlyKeys: [resolveLocationInfo("claude", toRepo.home).normalizedKey] });
  renameSync(toRepo.dirs.alpha, `${toRepo.dirs.alpha}.moved`);
  linkSkillMdOutside(toRepo.root, join(toRepo.at.shared, "alpha"));

  for (const { at } of [toShared, toRepo]) {
    assert.deepEqual(recover({ targetRoot: at.claude }), { actions: [], pending: ["alpha.json"] });
    assert.equal(lstatSync(join(at.claude, "alpha"), { throwIfNoEntry: false }), undefined);
    assert.equal(readdirSync(join(at.claude, STATE_DIR, "backup")).length, 1);
  }
});

test("recovery rejects a link source whose SKILL.md is held with an exclusive lock",
  { skip: process.platform !== "win32" && "FileShare.None is a Windows lock" }, async (t) => {
    const { at, dirs, home, repoRoot, plan } = fixture(t, ["alpha"]);
    plan({ installMode: "copy" });
    const original = skillText(at.shared);
    crashPlan(home, repoRoot, "after-backup", { installMode: "link", agents: ["codex"] });
    const skillMd = join(dirs.alpha, "SKILL.md");
    const holder = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
      `$f = [System.IO.File]::Open('${skillMd.replaceAll("'", "''")}', 'Open', 'ReadWrite', 'None');`
      + " [Console]::Out.WriteLine('locked'); [Console]::In.ReadLine() | Out-Null; $f.Close()"],
    { windowsHide: true, env: isolatedEnv(home) });
    const exited = once(holder, "exit");
    try {
      await Promise.race([once(holder.stdout, "data"), exited.then(([code]) => assert.fail(`lock holder exited ${code}`))]);
      assert.equal(isReadableRegularFile(skillMd), false);
      assert.deepEqual(recover({ targetRoot: at.shared }), { actions: [{ name: "alpha", result: "restored-backup" }], pending: [] });
      assert.equal(isLink(join(at.shared, "alpha")), false);
      for (const dir of [at.shared, at.claude, at.workbuddy]) assert.equal(skillText(dir), original, dir);
    } finally {
      holder.stdin.end();
      await exited;
    }
    assert.equal(isReadableRegularFile(skillMd), true);
  });

for (const [label, breakSource] of [
  ["moved away", ({ dirs }) => renameSync(dirs.alpha, `${dirs.alpha}.moved`)],
  ["replaced by a junction that leaves the repository", ({ dirs, root }) => {
    const outside = join(root, "outside", "alpha");
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, "SKILL.md"), "FOREIGN");
    renameSync(dirs.alpha, `${dirs.alpha}.moved`);
    symlinkSync(outside, dirs.alpha, linkType);
  }],
  ["left in place while the whole skills directory became a junction to another tree", ({ repoRoot, root }) => {
    const outside = join(root, "outside");
    mkdirSync(join(outside, "pub", "alpha"), { recursive: true });
    writeFileSync(join(outside, "pub", "alpha", "SKILL.md"), "FOREIGN");
    renameSync(join(repoRoot, "skills"), join(repoRoot, "skills.moved"));
    symlinkSync(outside, join(repoRoot, "skills"), linkType);
  }],
  ["left with a directory in place of SKILL.md", ({ dirs }) => {
    rmSync(join(dirs.alpha, "SKILL.md"));
    mkdirSync(join(dirs.alpha, "SKILL.md"));
  }],
]) {
  test(`recovery restores the old copy when the link source was ${label}`, (t) => {
    for (const point of ["after-backup", "after-swap", "after-log"]) {
      const fx = fixture(t, ["alpha"]);
      const { at, home, repoRoot, plan } = fx;
      plan({ installMode: "copy" });
      const original = skillText(at.shared);
      crashPlan(home, repoRoot, point, { installMode: "link", agents: ["codex"] });
      breakSource(fx);
      assert.deepEqual(recover({ targetRoot: at.shared }), { actions: [{ name: "alpha", result: "restored-backup" }], pending: [] }, point);
      assert.equal(isLink(join(at.shared, "alpha")), false, point);
      assert.ok(readReceipt(join(at.shared, "alpha"), at.shared, "alpha"), point);
      for (const dir of [at.shared, at.claude, at.workbuddy]) assert.equal(skillText(dir), original, `${point} ${dir}`);
    }
  });
}

test("an unfinished host switch to the shared copy blocks its removal and never ends dangling", (t) => {
  const { at, dirs, home, repoRoot, plan } = fixture(t, ["alpha"]);
  const claudeKey = resolveLocationInfo("claude", home).normalizedKey;
  plan({ installMode: "copy", agents: ["codex"] });
  mkdirSync(at.claude, { recursive: true });
  symlinkSync(dirs.alpha, join(at.claude, "alpha"), linkType);
  crashPlan(home, repoRoot, "after-backup", { installMode: "copy", agents: ["codex", "claude"], onlyKeys: [claudeKey] });
  assert.equal(lstatSync(join(at.claude, "alpha"), { throwIfNoEntry: false }), undefined);

  const res = plan({ verb: "uninstall", agents: ["codex"], onlyKeys: [resolveLocationInfo("shared", home).normalizedKey] });
  assert.deepEqual(rowOf(res, at.shared).removed, []);
  assert.match(rowOf(res, at.shared).skipped[0].reason, /未完成的联接切换事务/);
  assert.ok(existsSync(join(at.shared, "alpha", "SKILL.md")));

  // The shared copy disappears anyway: the host goes back to its old link.
  rmSync(join(at.shared, "alpha"), { recursive: true, force: true });
  assert.deepEqual(recover({ targetRoot: at.claude }), { actions: [{ name: "alpha", result: "restored-backup" }], pending: [] });
  assert.equal(real(join(at.claude, "alpha")), real(dirs.alpha));
});

for (const moveConfig of [false, true]) {
  test(`an unreachable parent junction keeps the shared copy (CLAUDE_CONFIG_DIR ${moveConfig ? "changed" : "unchanged"})`, (t) => {
    const { at, root, home, repoRoot, plan } = fixture(t, ["alpha"]);
    const mounted = join(root, "mounted");
    mkdirSync(mounted);
    symlinkSync(mounted, dirname(at.claude), linkType);
    plan({ installMode: "copy", agents: ["codex", "claude"] });
    const prevEnv = process.env.CLAUDE_CONFIG_DIR;
    if (moveConfig) {
      mkdirSync(join(root, "moved-config"));
      process.env.CLAUDE_CONFIG_DIR = join(root, "moved-config");
    }
    renameSync(mounted, `${mounted}.off`);
    try {
      const doc = runDoctor({ home, repoRoot });
      assert.ok(doc.foreignEntries.some(e => e.kind === "unreachable-link" && e.path === join(at.claude, "alpha")),
        JSON.stringify(doc.foreignEntries));
      const res = plan({ verb: "uninstall", agents: ["codex"], onlyKeys: [resolveLocationInfo("shared", home).normalizedKey] });
      assert.deepEqual(rowOf(res, at.shared).removed, []);
      assert.ok(existsSync(join(at.shared, "alpha", "SKILL.md")));
    } finally {
      process.env.CLAUDE_CONFIG_DIR = prevEnv ?? "";
      renameSync(`${mounted}.off`, mounted);
    }
    assert.ok(existsSync(join(at.claude, "alpha", "SKILL.md")));
  });
}

test("a live lock on the shared directory stops the uninstall before any host is touched", (t) => {
  const { at, home, plan } = fixture(t, ["alpha"]);
  plan({ installMode: "copy" });
  const lockDir = join(at.shared, STATE_DIR, "lock");
  mkdirSync(lockDir, { recursive: true });
  writeFileSync(join(lockDir, `${process.pid}-abc-12345678`), "");
  const index = join(at.shared, STATE_DIR, "canonical-links.json");
  const state = () => [readFileSync(index, "utf8"), skillText(at.shared),
    ...[at.claude, at.workbuddy].map(dir => readlinkSync(join(dir, "alpha")))];
  const before = state();
  const res = plan({ verb: "uninstall", onlyKeys: [resolveLocationInfo("shared", home).normalizedKey] });
  const row = rowOf(res, at.shared);
  assert.equal(row.ok, false);
  assert.match(JSON.stringify(row), new RegExp(`PID ${process.pid}`));
  assert.deepEqual([row.removed, row.materialized], [[], []]);
  assert.deepEqual(state(), before);
});

test("a committed swap keeps a backup that changed after the crash", (t) => {
  for (const tamper of [true, false]) {
    const { at, home, repoRoot, plan } = fixture(t, ["alpha"]);
    plan({ installMode: "copy", agents: ["codex"] });
    crashPlan(home, repoRoot, "after-log", { installMode: "link", agents: ["codex"] });
    const backups = join(at.shared, STATE_DIR, "backup");
    const [tx] = readdirSync(backups);
    const local = join(backups, tx, "local.txt");
    if (tamper) writeFileSync(local, "EDIT AFTER CRASH");
    const rec = recover({ targetRoot: at.shared });
    if (tamper) {
      assert.deepEqual(rec.pending, ["alpha.json"]);
      assert.equal(readFileSync(local, "utf8"), "EDIT AFTER CRASH");
    } else {
      assert.deepEqual(rec.pending, []);
      assert.deepEqual(readdirSync(backups), []);
    }
  }
});

test("a confirmation is refused once another directory takes the same path", (t) => {
  for (const id of ["claude", "shared"]) {
    const { at, home, A, plan } = retargetableClaude(t);
    const scope = { verb: "uninstall", agents: ["codex", "claude"], onlyKeys: [resolveLocationInfo(id, home).normalizedKey] };
    const dry = plan({ ...scope, dryRun: true });
    renameSync(join(A, "skills"), join(A, "saved"));
    mkdirSync(join(A, "skills"));
    symlinkSync(join(at.shared, "alpha"), join(A, "skills", "alpha"), linkType);
    const before = [A, at.shared].map(snapshot);
    assert.throws(() => plan({ ...scope, previews: dry.previews }), (err) => err.status === 409 && err.code === "preview_changed", id);
    assert.deepEqual([A, at.shared].map(snapshot), before, id);
  }
});

test("directories created by the batch itself keep the confirmation of a first install", (t) => {
  for (const installMode of ["copy", "link"]) {
    const { plan } = fixture(t);
    const scope = { installMode, skills: ["alpha", "beta"] };
    const dry = plan({ ...scope, dryRun: true });
    const res = plan({ ...scope, previews: dry.previews });
    for (const row of res.targets) assert.deepEqual([row.created, row.skipped], [["alpha", "beta"], []], `${installMode} ${row.path}`);
  }
});

/** Run `code` in a child where `.claude` moves from A to B as the first lock inside it is being taken. */
function runRetargetedAtLock(fx, code) {
  const { at, home, root, B } = fx;
  const claudeDir = dirname(at.claude);
  const preload = join(root, "retarget.mjs");
  writeFileSync(preload, `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const { mkdirSync } = fs;
let moved = false;
fs.mkdirSync = (path, ...rest) => {
  if (!moved && String(path).startsWith(${JSON.stringify(join(at.claude, STATE_DIR, "lock-"))})) {
    moved = true;
    fs.rmSync(${JSON.stringify(claudeDir)}, { force: true });
    fs.symlinkSync(${JSON.stringify(B)}, ${JSON.stringify(claudeDir)}, ${JSON.stringify(linkType)});
  }
  return mkdirSync(path, ...rest);
};
syncBuiltinESMExports();
`);
  const r = spawnSync(process.execPath, ["--import", pathToFileURL(preload).href, "--input-type=module", "-e", code], {
    encoding: "utf8", windowsHide: true, env: isolatedEnv(home),
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(real(claudeDir), real(B), "the retarget never happened");
  return JSON.parse(r.stdout);
}

for (const [label, moduleName, fn] of [
  ["external source removal", "skill-external-sources.mjs", "removeExternalSource"],
  ["preset sync", "skill-presets.mjs", "applyPreset"],
]) {
  test(`${label} keeps a link that a retarget put under its path before the lock`, (t) => {
    const fx = fixture(t, ["alpha"]);
    const { at, root, home, repoRoot } = fx;
    const [A, B] = ["claude-a", "claude-b"].map(n => join(root, n));
    mkdirSync(A);
    symlinkSync(A, dirname(at.claude), linkType);
    const source = join(root, "ext", "outsider");
    mkdirSync(source, { recursive: true });
    writeFileSync(join(source, "SKILL.md"), "---\nname: outsider\ndescription: external fixture\n---\n");
    const added = addExternalSource({ source, agents: ["codex"], home, repoRoot });
    saveCustomPreset({ id: "mix", title: "mix", skills: ["alpha", "outsider"], home, repoRoot });
    saveCustomPreset({ id: "only-alpha", title: "only-alpha", skills: ["alpha"], home, repoRoot });
    applyPreset({ id: "mix", agents: ["codex", "claude"], home, repoRoot });
    assert.ok(isLink(join(A, "skills", "outsider")), "claude should link the shared copy");
    mkdirSync(join(B, "skills"), { recursive: true });
    symlinkSync(join(at.shared, "outsider"), join(B, "skills", "outsider"), linkType);

    let options = { sourceId: added.source.id, uninstall: true, agents: ["claude"], home, repoRoot };
    if (fn === "applyPreset") {
      const sync = { id: "only-alpha", agents: ["codex", "claude"], sync: true, home, repoRoot };
      options = { ...sync, expectedPreview: applyPreset({ ...sync, dryRun: true }).preview };
    }
    const module = JSON.stringify(new URL(`../../scripts/${moduleName}`, import.meta.url).href);
    runRetargetedAtLock({ ...fx, B }, `import { ${fn} } from ${module};
console.log(JSON.stringify(${fn}(${JSON.stringify(options)})));`);

    for (const dir of [A, B]) assert.ok(isLink(join(dir, "skills", "outsider")), `removed the link in ${dir}`);
    assert.ok(readReceipt(join(at.shared, "outsider"), at.shared, "outsider"));
  });
}

test("an older link record without its physical path gets one back on the next copy", (t) => {
  const { at, home, A, B, retarget, plan } = retargetableClaude(t);
  const index = join(at.shared, STATE_DIR, "canonical-links.json");
  const records = () => JSON.parse(readFileSync(index, "utf8"));
  const old = records();
  for (const link of old.links) delete link.physicalLinkPath;
  writeFileSync(index, JSON.stringify(old));
  plan({ installMode: "copy", agents: ["codex", "claude"] });
  assert.ok(records().links.every(l => l.physicalLinkPath), JSON.stringify(records()));
  retarget();
  plan({ verb: "uninstall", agents: ["codex", "claude"], onlyKeys: [resolveLocationInfo("shared", home).normalizedKey] });
  for (const dir of [A, B]) {
    const entry = join(dir, "skills", "alpha");
    assert.equal(isLink(entry), false, entry);
    assert.ok(existsSync(join(entry, "SKILL.md")), `orphaned ${entry}`);
  }
});

test("a failed backfill of an older link record is reported instead of kept", (t) => {
  const { at, plan } = retargetableClaude(t);
  const index = join(at.shared, STATE_DIR, "canonical-links.json");
  const records = () => JSON.parse(readFileSync(index, "utf8"));
  const old = records();
  for (const link of old.links) delete link.physicalLinkPath;
  writeFileSync(index, JSON.stringify(old));
  const lockDir = join(at.shared, STATE_DIR, "lock");
  mkdirSync(lockDir, { recursive: true });
  writeFileSync(join(lockDir, `${process.pid}-abc-12345678`), "");

  const blocked = rowOf(plan({ installMode: "copy", agents: ["codex", "claude"] }), at.claude);
  assert.deepEqual(blocked.kept, []);
  assert.equal(blocked.skipped[0].name, "alpha");
  assert.match(blocked.skipped[0].reason, new RegExp(`补写物理路径失败.*PID ${process.pid}`));
  assert.ok(records().links.every(l => !l.physicalLinkPath));

  rmSync(lockDir, { recursive: true });
  const retried = rowOf(plan({ installMode: "copy", agents: ["codex", "claude"] }), at.claude);
  assert.deepEqual([retried.kept, retried.skipped], [["alpha"], []]);
  assert.ok(records().links.every(l => l.physicalLinkPath));
});

/** A retargetable claude whose only link record predates `physicalLinkPath`. */
function legacyRecord(t) {
  const fx = retargetableClaude(t);
  const index = join(fx.at.shared, STATE_DIR, "canonical-links.json");
  const doc = JSON.parse(readFileSync(index, "utf8"));
  for (const link of doc.links) delete link.physicalLinkPath;
  writeFileSync(index, JSON.stringify(doc));
  const records = () => JSON.parse(readFileSync(index, "utf8")).links;
  return { ...fx, index, doc, records, linkPath: join(fx.at.claude, "alpha") };
}

/**
 * Run the backfill, directly or through a copy install, in a child where `interfere` runs once the
 * backfill has derived its slot: as it takes the shared lock, or as it first reads the records.
 * `restore` runs right after that lock is released. Both build their statements from the fixture.
 */
function backfillRace(fx, { through, when = "lock", interfere, restore = () => "", claudeHome }) {
  const { at, home, root, repoRoot, index } = fx;
  const claudeSkills = claudeHome ? join(claudeHome, "skills") : at.claude;
  const linkPath = join(claudeSkills, "alpha");
  const state = join(at.shared, STATE_DIR);
  const preload = join(root, `race-${through}.mjs`);
  writeFileSync(preload, `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const { mkdirSync, readFileSync, rmdirSync, renameSync, rmSync, symlinkSync, writeFileSync } = fs;
let hit = false;
const race = (matches) => {
  if (hit || !matches || !new Error().stack.includes("backfillRecordedLinkPhysicalPath")) return;
  hit = true;
  ${interfere(fx)}
};
fs.mkdirSync = (path, ...rest) => {
  race(${when === "lock"} && String(path).startsWith(${JSON.stringify(join(state, "lock-"))}));
  return mkdirSync(path, ...rest);
};
fs.readFileSync = (path, ...rest) => {
  race(${when === "read"} && String(path) === ${JSON.stringify(index)});
  return readFileSync(path, ...rest);
};
fs.rmdirSync = (path, ...rest) => {
  rmdirSync(path, ...rest);
  if (hit && String(path) === ${JSON.stringify(join(state, "lock"))}) { ${restore(fx)} }
};
process.on("exit", () => { if (!hit) process.exitCode = 3; });
syncBuiltinESMExports();
`);
  const moduleUrl = name => JSON.stringify(new URL(`../../scripts/${name}`, import.meta.url).href);
  const code = through === "direct"
    ? `import { backfillRecordedLinkPhysicalPath } from ${moduleUrl("skill-install-copy.mjs")};
console.log(JSON.stringify(backfillRecordedLinkPhysicalPath(${JSON.stringify({ canonicalRoot: at.shared, linkPath })})));`
    : `import { executeRoutedSkillPlan } from ${moduleUrl("skill-routing.mjs")};
console.log(JSON.stringify(executeRoutedSkillPlan(${JSON.stringify({ verb: "install", installMode: "copy", agents: ["codex", "claude"], skills: ["alpha"], home, repoRoot })})));`;
  const r = spawnSync(process.execPath, ["--import", pathToFileURL(preload).href, "--input-type=module", "-e", code], {
    encoding: "utf8", windowsHide: true, env: isolatedEnv(home, claudeHome ? { CLAUDE_CONFIG_DIR: claudeHome } : {}),
  });
  assert.equal(r.status, 0, `the race never happened or the child failed: ${r.stderr}`);
  const out = JSON.parse(r.stdout);
  return through === "direct" ? out : rowOf(out, claudeSkills);
}

function assertBackfillRefused(t, race, reason) {
  const direct = backfillRace(legacyRecord(t), { ...race, through: "direct" });
  assert.equal(direct.status, "failed", JSON.stringify(direct));
  assert.match(direct.reason, reason);
  const batchFx = legacyRecord(t);
  const row = backfillRace(batchFx, { ...race, through: "batch" });
  assert.deepEqual([row.kept, row.skipped.map(s => s.name)], [[], ["alpha"]]);
  assert.match(row.skipped[0].reason, reason);
  return batchFx;
}

for (const when of ["lock", "read"]) {
  test(`a backfill whose host directory is renamed away at its ${when} fails and succeeds once restored`, (t) => {
    const paths = ({ at }) => [dirname(at.claude), `${dirname(at.claude)}.saved`].map(p => JSON.stringify(p));
    const fx = assertBackfillRefused(t, {
      when,
      interfere: f => `renameSync(${paths(f)[0]}, ${paths(f)[1]});`,
      restore: f => `renameSync(${paths(f)[1]}, ${paths(f)[0]});`,
    }, /目录已变化或不可达/);
    assert.equal(real(dirname(fx.at.claude)), real(fx.A), "the directory was not restored");
    assert.ok(fx.records().every(l => !l.physicalLinkPath));

    const retried = rowOf(fx.plan({ installMode: "copy", agents: ["codex", "claude"] }), fx.at.claude);
    assert.deepEqual([retried.kept, retried.skipped], [["alpha"], []]);
    assert.deepEqual(fx.records().map(l => l.physicalLinkPath), [join(real(fx.A), "skills", "alpha")]);
  });
}

// The install reaches A by another spelling or another junction than the recorded `.claude`.
for (const [label, spell, moved, decoy = false] of [
  ["another letter case, `.claude` renamed", ({ home }) => join(home, ".CLAUDE"), ({ at }) => dirname(at.claude)],
  ["a second junction, `.claude` renamed", ({ home, A }) => junction(join(home, "claude-alias"), A), ({ at }) => dirname(at.claude)],
  ["a second junction, the shared directory behind both renamed", ({ home, A }) => junction(join(home, "claude-alias"), A), ({ A }) => A],
  ["a second junction, `.claude` replaced by a directory with an empty `skills`", ({ home, A }) => junction(join(home, "claude-alias"), A), ({ at }) => dirname(at.claude), true],
]) {
  test(`a backfill through ${label} while the records are read fails, then backfills`, (t) => {
    const fx = legacyRecord(t);
    const claudeHome = spell(fx);
    if (!existsSync(claudeHome)) return t.skip("case-sensitive volume");
    const { at, home, A, B, retarget, plan } = fx;
    assert.equal(real(claudeHome), real(A));
    const paths = f => [moved(f), `${moved(f)}.saved`].map(p => JSON.stringify(p));
    const race = {
      when: "read", claudeHome,
      interfere: f => `renameSync(${paths(f)[0]}, ${paths(f)[1]});${decoy ? ` mkdirSync(${JSON.stringify(join(moved(f), "skills"))}, { recursive: true });` : ""}`,
      restore: f => `${decoy ? `rmSync(${paths(f)[0]}, { recursive: true }); ` : ""}renameSync(${paths(f)[1]}, ${paths(f)[0]});`,
    };
    const direct = backfillRace(fx, { ...race, through: "direct" });
    assert.equal(direct.status, "failed", JSON.stringify(direct));
    const row = backfillRace(fx, { ...race, through: "batch" });
    assert.deepEqual([row.kept, row.skipped.map(s => s.name)], [[], ["alpha"]]);
    assert.equal(real(dirname(at.claude)), real(A), "the directory was not restored");
    assert.ok(fx.records().every(l => !l.physicalLinkPath), JSON.stringify(fx.records()));

    process.env.CLAUDE_CONFIG_DIR = claudeHome;
    let retried;
    try {
      retried = rowOf(plan({ installMode: "copy", agents: ["codex", "claude"] }), join(claudeHome, "skills"));
    } finally {
      process.env.CLAUDE_CONFIG_DIR = "";
    }
    assert.deepEqual([retried.kept, retried.skipped], [["alpha"], []]);
    assert.deepEqual(fx.records().map(l => l.physicalLinkPath), [join(real(A), "skills", "alpha")]);

    retarget();
    plan({ verb: "uninstall", agents: ["codex", "claude"], onlyKeys: [resolveLocationInfo("shared", home).normalizedKey] });
    for (const dir of [A, B]) {
      const entry = join(dir, "skills", "alpha");
      assert.equal(isLink(entry), false, entry);
      assert.match(readFileSync(join(entry, "SKILL.md"), "utf8"), /v1/, `orphaned ${entry}`);
    }
  });
}

test("a backfill whose host directory is retargeted at its lock never records the new directory", (t) => {
  const fx = assertBackfillRefused(t, {
    interfere: ({ at, B }) => {
      const [claudeDir, skills, entry, shared, target] =
        [dirname(at.claude), join(B, "skills"), join(B, "skills", "alpha"), join(at.shared, "alpha"), B].map(p => JSON.stringify(p));
      const type = JSON.stringify(linkType);
      return `mkdirSync(${skills}, { recursive: true }); symlinkSync(${shared}, ${entry}, ${type});
  rmSync(${claudeDir}, { force: true }); symlinkSync(${target}, ${claudeDir}, ${type});`;
    },
  }, /目录已变化或不可达/);
  assert.equal(real(dirname(fx.at.claude)), real(fx.B), "the retarget never happened");
  assert.ok(fx.records().every(l => !l.physicalLinkPath), JSON.stringify(fx.records()));
});

test("a backfill that finds no matching record under the lock is not reported as updated", (t) => {
  assertBackfillRefused(t, {
    interfere: ({ index, doc }) => `writeFileSync(${JSON.stringify(index)}, ${JSON.stringify(JSON.stringify({ ...doc, links: [] }))});`,
  }, /未找到匹配原物理槽位/);
});

test("a record another process backfilled first is a noop without another write", (t) => {
  for (const through of ["direct", "batch"]) {
    const fx = legacyRecord(t);
    const links = fx.doc.links.map(l => ({ ...l, physicalLinkPath: join(real(fx.A), "skills", "alpha") }));
    // Formatting the installer never produces, so any rewrite shows.
    const written = `${JSON.stringify({ ...fx.doc, links })}\n\n`;
    const result = backfillRace(fx, { through, interfere: () => `writeFileSync(${JSON.stringify(fx.index)}, ${JSON.stringify(written)});` });
    if (through === "direct") assert.deepEqual(result, { status: "noop" });
    else assert.deepEqual([result.kept, result.skipped], [["alpha"], []]);
    assert.equal(readFileSync(fx.index, "utf8"), written);
  }
});

test("an uncontested backfill writes once and lets a later uninstall reach both directories", (t) => {
  const fx = legacyRecord(t);
  const { at, home, A, B, retarget, plan } = fx;
  const request = { canonicalRoot: at.shared, linkPath: fx.linkPath };
  assert.deepEqual(backfillRecordedLinkPhysicalPath(request), { status: "updated" });
  assert.deepEqual(fx.records().map(l => l.physicalLinkPath), [join(real(A), "skills", "alpha")]);
  assert.deepEqual(backfillRecordedLinkPhysicalPath(request), { status: "noop" });
  retarget();
  plan({ verb: "uninstall", agents: ["codex", "claude"], onlyKeys: [resolveLocationInfo("shared", home).normalizedKey] });
  for (const dir of [A, B]) {
    const entry = join(dir, "skills", "alpha");
    assert.equal(isLink(entry), false, entry);
    assert.ok(existsSync(join(entry, "SKILL.md")), `orphaned ${entry}`);
  }
});

test("an older record of a deleted host directory does not fail a healthy host", (t) => {
  const fx = legacyRecord(t);
  const gone = { ...fx.doc.links[0], linkPath: join(fx.root, "gone", "skills", "alpha") };
  writeFileSync(fx.index, JSON.stringify({ ...fx.doc, links: [...fx.doc.links, gone] }));
  const request = { canonicalRoot: fx.at.shared, linkPath: fx.linkPath };
  assert.deepEqual(backfillRecordedLinkPhysicalPath(request), { status: "updated" });
  assert.deepEqual(backfillRecordedLinkPhysicalPath(request), { status: "noop" });
});

/** claude links the repository, then a crash interrupts its switch to the shared copy. */
function interruptedSwitchToShared(t, point = "after-backup") {
  const fx = fixture(t, ["alpha"]);
  const { at, dirs, home, repoRoot, plan } = fx;
  plan({ installMode: "copy", agents: ["codex"] });
  mkdirSync(at.claude, { recursive: true });
  symlinkSync(dirs.alpha, join(at.claude, "alpha"), linkType);
  crashPlan(home, repoRoot, point,
    { installMode: "copy", agents: ["codex", "claude"], onlyKeys: [resolveLocationInfo("claude", home).normalizedKey] });
  return fx;
}

test("recovery never restores an old link that lost its source or now leaves the repository", (t) => {
  for (const foreign of [false, true]) {
    const { at, root, dirs } = interruptedSwitchToShared(t);
    rmSync(join(at.shared, "alpha"), { recursive: true, force: true });
    renameSync(dirs.alpha, `${dirs.alpha}.moved`);
    if (foreign) {
      const outside = join(root, "outside", "alpha");
      mkdirSync(outside, { recursive: true });
      writeFileSync(join(outside, "SKILL.md"), "FOREIGN");
      symlinkSync(outside, dirs.alpha, linkType);
    }
    assert.deepEqual(recover({ targetRoot: at.claude }), { actions: [], pending: ["alpha.json"] });
    assert.equal(lstatSync(join(at.claude, "alpha"), { throwIfNoEntry: false }), undefined);
    assert.ok(existsSync(join(at.claude, STATE_DIR, "journal", "alpha.json")));
    assert.equal(readdirSync(join(at.claude, STATE_DIR, "backup")).length, 1);
  }
});

test("a shared SKILL.md that became a directory sends the host back to its old link", (t) => {
  const { at, dirs } = interruptedSwitchToShared(t);
  rmSync(join(at.shared, "alpha", "SKILL.md"));
  mkdirSync(join(at.shared, "alpha", "SKILL.md"));
  assert.deepEqual(recover({ targetRoot: at.claude }), { actions: [{ name: "alpha", result: "restored-backup" }], pending: [] });
  assert.equal(real(join(at.claude, "alpha")), real(dirs.alpha));
});

test("a pending switch away from the shared copy protects it even though the slot is filled", (t) => {
  for (const point of ["after-swap", "after-log"]) {
    const { at, home, repoRoot, plan } = fixture(t, ["alpha"]);
    plan({ installMode: "copy", agents: ["codex", "claude"] });
    crashPlan(home, repoRoot, point,
      { installMode: "link", agents: ["codex", "claude"], onlyKeys: [resolveLocationInfo("claude", home).normalizedKey] });
    assert.ok(isLink(join(at.claude, "alpha")), point);
    const res = plan({ verb: "uninstall", agents: ["codex"], onlyKeys: [resolveLocationInfo("shared", home).normalizedKey] });
    assert.deepEqual(rowOf(res, at.shared).removed, [], point);
    assert.match(rowOf(res, at.shared).skipped[0].reason, /未完成的联接切换事务/, point);
    assert.ok(readReceipt(join(at.shared, "alpha"), at.shared, "alpha"), point);
  }
});

test("a backup swapped for another receipted copy keeps its own files", (t) => {
  for (const verb of ["install", "uninstall"]) {
    const { at, home, repoRoot, held } = swappedBackup(t, verb);
    assert.deepEqual(recover({ targetRoot: at.shared }).pending, ["alpha.json"], verb);
    assert.equal(readFileSync(join(held, "local.txt"), "utf8"), "UNIQUE", verb);
  }
});

test("an older journal without a receipt hash never trusts the receipt inside a swapped backup", (t) => {
  for (const verb of ["install", "uninstall"]) {
    const { at, held } = swappedBackup(t, verb);
    const journal = join(at.shared, STATE_DIR, "journal", "alpha.json");
    const { checksum, beforeReceiptHash, ...legacy } = JSON.parse(readFileSync(journal, "utf8"));
    assert.ok(beforeReceiptHash, verb);
    writeFileSync(journal, JSON.stringify({ ...legacy, checksum: createHash("sha256").update(JSON.stringify(legacy)).digest("hex") }));
    assert.deepEqual(recover({ targetRoot: at.shared }).pending, ["alpha.json"], verb);
    assert.equal(readFileSync(join(held, "local.txt"), "utf8"), "UNIQUE", verb);
  }
});
