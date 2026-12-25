import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import {
  addExternalSource,
  buildExternalResolvedSkill,
  externalLibraryRoot,
  externalSourcesRegistryPath,
  loadExternalSourcesRegistry,
  materializeRegisteredExternalSkill,
  resolveRegisteredExternalSkill,
  updateExternalSources,
  upsertExternalSourcesRegistry,
  withExternalSourcesRegistryLock,
} from "../../scripts/skill-external-sources.mjs";
import { STATE_DIR } from "../../scripts/skill-install-copy.mjs";
import { applyPreset, saveCustomPreset } from "../../scripts/skill-presets.mjs";
import { computeCommitTreeDigests, fetchRef, resolveTier1CacheRoot } from "../../scripts/skill-tier1-fetch.mjs";

test("buildExternalResolvedSkill produces canonical ResolvedSkill shape with optional manifest and subdir", () => {
  const files = { "SKILL.md": "aaa", "scripts/run.mjs": "bbb" };
  const minimal = buildExternalResolvedSkill({
    name: "demo-skill",
    sourceId: "dir-demo-12345678",
    dir: "/tmp/demo-skill",
    sourceRef: "sha256:abc",
    files,
    artifact: "sha256:abc",
  });

  assert.deepEqual(minimal, {
    name: "demo-skill",
    tier: 1,
    source: "external:dir-demo-12345678/demo-skill",
    sourceRef: "sha256:abc",
    upstreamHash: "sha256:abc",
    rulesHash: null,
    dir: "/tmp/demo-skill",
    manifest: ["SKILL.md", "scripts/run.mjs"],
    expectedFiles: files,
    expectedArtifact: "sha256:abc",
  });
  assert.equal("subdir" in minimal, false);

  const withExtras = buildExternalResolvedSkill({
    name: "demo-skill",
    sourceId: "gh-org-repo-deadbeef",
    dir: "/tmp/cache/demo-skill",
    sourceRef: "0123456789abcdef0123456789abcdef01234567",
    files,
    artifact: "sha256:def",
    manifest: ["scripts/run.mjs", "SKILL.md"],
    subdir: "skills/demo-skill",
  });

  assert.deepEqual(withExtras.manifest, ["scripts/run.mjs", "SKILL.md"]);
  assert.equal(withExtras.subdir, "skills/demo-skill");
  assert.equal(withExtras.upstreamHash, withExtras.sourceRef);
  assert.equal(withExtras.rulesHash, null);
});

test("upsertExternalSourcesRegistry merges repeated upserts, multi-commit splits, and skips write when all skills are held", (t) => {
  const home = mkdtempSync(join(tmpdir(), "ext-src-upsert-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const regPath = externalSourcesRegistryPath(home);

  // 1. All skills held back -> no write to sources.json
  const noop = upsertExternalSourcesRegistry(
    {
      id: "dir-local-11111111",
      kind: "dir",
      label: "local",
      input: "./local",
      dirPath: "/src/local",
      skills: [{ name: "alpha", subdir: ".", artifact: "sha256:a", files: { "SKILL.md": "a" } }],
      scope: "global",
      targets: [{ key: "k1", path: "/t1", display: "~/t1", locationIds: ["shared"] }],
      held: new Set(["alpha"]),
    },
    { home, now: "2026-01-01T00:00:00.000Z" },
  );
  assert.equal(noop.changed, false);
  assert.equal(existsSync(regPath), false);

  // 2. Initial insert creates sources.json with dirPath, projectDir, addedAt
  const first = upsertExternalSourcesRegistry(
    {
      id: "dir-local-11111111",
      kind: "dir",
      label: "local",
      input: "./local",
      dirPath: "/src/local",
      skills: [
        { name: "alpha", subdir: "alpha", artifact: "sha256:a1", files: { "SKILL.md": "a1" } },
        { name: "beta", subdir: "beta", artifact: "sha256:b1", files: { "SKILL.md": "b1" } },
      ],
      scope: "project",
      projectDir: "/proj/one",
      targets: [{ key: "k1", path: "/t1", display: "~/t1", locationIds: ["shared"] }],
      held: new Set(["beta"]),
    },
    { home, now: "2026-01-01T00:00:00.000Z" },
  );
  assert.equal(first.changed, true);
  assert.equal(existsSync(regPath), true);
  assert.equal(first.registry.sources.length, 1);
  assert.deepEqual(
    first.registry.sources[0].skills.map((s) => s.name),
    ["alpha"],
  );
  assert.equal(first.registry.sources[0].dirPath, "/src/local");
  assert.equal(first.registry.sources[0].projectDir, "/proj/one");
  assert.equal(first.registry.sources[0].addedAt, "2026-01-01T00:00:00.000Z");

  // 3. Repeated upsert merges skills & targets, preserves dirPath, projectDir, and addedAt
  const second = upsertExternalSourcesRegistry(
    {
      id: "dir-local-11111111",
      kind: "dir",
      label: "local",
      input: "./local",
      skills: [{ name: "beta", subdir: "beta", artifact: "sha256:b2", files: { "SKILL.md": "b2" } }],
      scope: "global",
      targets: [{ key: "k2", path: "/t2", display: "~/t2" }],
    },
    { home, now: "2026-02-02T00:00:00.000Z" },
  );
  assert.equal(second.changed, true);
  const rec = loadExternalSourcesRegistry({ home }).sources[0];
  assert.deepEqual(
    rec.skills.map((s) => s.name),
    ["alpha", "beta"],
  );
  assert.deepEqual(
    rec.targets.map((x) => ({ key: x.key, locationIds: x.locationIds })),
    [
      { key: "k1", locationIds: ["shared"] },
      { key: "k2", locationIds: [] },
    ],
  );
  assert.equal(rec.dirPath, "/src/local");
  assert.equal(rec.projectDir, "/proj/one");
  assert.equal(rec.addedAt, "2026-01-01T00:00:00.000Z");
  assert.equal(rec.updatedAt, "2026-02-02T00:00:00.000Z");

  // 4. Multi-commit split entries for the same source id in a single batch merge sequentially
  const c1 = "1111111111111111111111111111111111111111";
  const c2 = "2222222222222222222222222222222222222222";
  const split = upsertExternalSourcesRegistry(
    [
      {
        id: "gh-org-multi-22222222",
        kind: "git",
        label: "org/multi",
        input: "org/multi",
        url: "https://example.com/org/multi.git",
        ref: "main",
        commit: c1,
        skills: [{ name: "s1", subdir: "s1", commit: c1, artifact: "sha256:1", files: { "SKILL.md": "1" } }],
        scope: "global",
        targets: [{ key: "k1", path: "/t1", display: "~/t1", locationIds: ["shared"] }],
      },
      {
        id: "gh-org-multi-22222222",
        kind: "git",
        label: "org/multi",
        input: "org/multi",
        url: "https://example.com/org/multi.git",
        ref: "main",
        commit: c2,
        skills: [{ name: "s2", subdir: "s2", commit: c2, artifact: "sha256:2", files: { "SKILL.md": "2" } }],
        scope: "global",
        targets: [{ key: "k1", path: "/t1", display: "~/t1", locationIds: ["shared"] }],
      },
    ],
    { home, now: "2026-03-03T00:00:00.000Z" },
  );
  assert.equal(split.changed, true);
  const persisted = JSON.parse(readFileSync(regPath, "utf8"));
  const multi = persisted.sources.find((s) => s.id === "gh-org-multi-22222222");
  assert.ok(multi);
  assert.equal(multi.dirPath, null);
  assert.deepEqual(
    multi.skills.map((s) => ({ name: s.name, commit: s.commit })),
    [
      { name: "s1", commit: c1 },
      { name: "s2", commit: c2 },
    ],
  );
});

test("materializeRegisteredExternalSkill and resolveRegisteredExternalSkill handle local snapshot hits and misses", (t) => {
  const home = mkdtempSync(join(tmpdir(), "ext-src-mat-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));

  const record = {
    id: "dir-snap-33333333",
    kind: "dir",
    label: "snap-pack",
    input: "./snap-pack",
    skills: [{ name: "snap-skill", subdir: "." }],
    scope: "global",
    targets: [],
  };
  const sk = record.skills[0];

  upsertExternalSourcesRegistry(record, { home });

  // Snapshot directory does not exist yet
  assert.equal(materializeRegisteredExternalSkill({ record, sk, home }), null);
  assert.equal(resolveRegisteredExternalSkill("snap-skill", null, { home }), null);

  assert.throws(
    () =>
      materializeRegisteredExternalSkill({
        record,
        sk,
        home,
        onMissingSnapshot: ({ record: r, sk: s }) => {
          throw Object.assign(new Error(`missing:${r.id}/${s.name}`), { status: 400, code: "bad_request" });
        },
      }),
    (err) => err.status === 400 && err.code === "bad_request" && err.message === "missing:dir-snap-33333333/snap-skill",
  );

  // Directory exists without SKILL.md -> still treated as missing snapshot
  const snapDir = join(externalLibraryRoot(home), record.id, sk.name);
  mkdirSync(snapDir, { recursive: true });
  writeFileSync(join(snapDir, "README.md"), "# no skill md\n", "utf8");
  assert.equal(materializeRegisteredExternalSkill({ record, sk, home }), null);
  assert.equal(resolveRegisteredExternalSkill("snap-skill", null, { home }), null);

  // Write valid SKILL.md -> both materialize and resolve return canonical ResolvedSkill
  writeFileSync(join(snapDir, "SKILL.md"), "---\nname: snap-skill\ndescription: test\n---\n# Body\n", "utf8");
  const materialized = materializeRegisteredExternalSkill({ record, sk, home });
  assert.ok(materialized);
  assert.equal(materialized.name, "snap-skill");
  assert.equal(materialized.tier, 1);
  assert.equal(materialized.source, "external:dir-snap-33333333/snap-skill");
  assert.equal(materialized.dir, snapDir);
  assert.equal(materialized.sourceRef, materialized.expectedArtifact);
  assert.equal(materialized.upstreamHash, materialized.expectedArtifact);
  assert.equal(materialized.rulesHash, null);
  assert.deepEqual(materialized.manifest, ["README.md", "SKILL.md"]);
  assert.ok(materialized.expectedFiles["SKILL.md"]);

  const resolved = resolveRegisteredExternalSkill("snap-skill", "external:dir-snap-33333333/snap-skill", { home });
  assert.deepEqual(resolved, materialized);

  // Wrong expectedReceiptSource -> null
  assert.equal(resolveRegisteredExternalSkill("snap-skill", "external:other/snap-skill", { home }), null);
});

function initLocalGitSkillRepo(root, skillName = "git-demo", body = "# v1\n") {
  const bareDir = join(root, `${skillName}.git`);
  const workDir = join(root, `${skillName}-work`);
  mkdirSync(bareDir, { recursive: true });
  mkdirSync(workDir, { recursive: true });
  const git = (cwd, args) =>
    execFileSync("git", ["-C", cwd, ...args], {
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      encoding: "utf8",
      windowsHide: true,
    });
  git(bareDir, ["init", "--bare"]);
  git(workDir, ["init"]);
  git(workDir, ["config", "core.autocrlf", "false"]);
  git(workDir, ["config", "user.email", "test@example.com"]);
  git(workDir, ["config", "user.name", "Test"]);
  writeFileSync(
    join(workDir, "SKILL.md"),
    `---\nname: ${skillName}\ndescription: test git skill\n---\n${body}`,
    "utf8",
  );
  git(workDir, ["add", "."]);
  git(workDir, ["commit", "-m", "init"]);
  const commit = git(workDir, ["rev-parse", "HEAD"]).trim();
  git(workDir, ["remote", "add", "origin", bareDir]);
  git(workDir, ["push", "origin", "HEAD:refs/heads/main"]);
  git(bareDir, ["symbolic-ref", "HEAD", "refs/heads/main"]);
  return { bareDir, workDir, commit };
}

test("removeExternalSource and applyPreset({ sync: true }) report skippedConflict when parent dir is replaced after preview", (t) => {
  const linkType = process.platform === "win32" ? "junction" : "dir";
  const sandbox = mkdtempSync(join(tmpdir(), "ext-stale-outcome-"));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));

  const repoRoot = join(sandbox, "repo");
  mkdirSync(join(repoRoot, "skills", "pub", "alpha"), { recursive: true });
  mkdirSync(join(repoRoot, "config"), { recursive: true });
  writeFileSync(join(repoRoot, "skills", "pub", "alpha", "SKILL.md"), "---\nname: alpha\ndescription: alpha\n---\n");
  writeFileSync(join(repoRoot, "config", "catalog.json"), JSON.stringify({ presets: [], delegated: [] }));
  writeFileSync(
    join(repoRoot, "config", "skill-manifest.json"),
    JSON.stringify({ "skills/pub/alpha": ["SKILL.md"] }),
  );

  const extSrc = join(sandbox, "ext-outsider");
  mkdirSync(extSrc, { recursive: true });
  writeFileSync(join(extSrc, "SKILL.md"), "---\nname: outsider\ndescription: outsider\n---\n# outsider\n");

  const runCase = (mode) => {
    const caseRoot = join(sandbox, `case-${mode}`);
    const home = join(caseRoot, "home");
    const agentsA = join(caseRoot, "agents-a");
    const agentsB = join(caseRoot, "agents-b");
    mkdirSync(home, { recursive: true });
    mkdirSync(join(agentsA, "skills"), { recursive: true });
    symlinkSync(agentsA, join(home, ".agents"), linkType);

    const added = addExternalSource({ source: extSrc, agents: ["codex"], home, repoRoot });
    assert.equal(added.ok, true);
    if (mode === "preset") {
      saveCustomPreset({ id: "only-alpha", title: "only-alpha", skills: ["alpha"], home, repoRoot });
      applyPreset({ id: "only-alpha", agents: ["codex"], installMode: "copy", home, repoRoot });
    }
    // Mirror agentsA/skills into agentsB/skills so the swapped parent has an identical-looking copy
    cpSync(join(agentsA, "skills"), join(agentsB, "skills"), { recursive: true });

    const sharedPath = join(home, ".agents", "skills");
    const preload = join(caseRoot, "swap-preload.mjs");
    writeFileSync(
      preload,
      `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const { mkdirSync } = fs;
let swapped = false;
fs.mkdirSync = (p, ...rest) => {
  if (!swapped && String(p).startsWith(${JSON.stringify(join(sharedPath, STATE_DIR, "lock-"))})) {
    swapped = true;
    fs.rmSync(${JSON.stringify(join(home, ".agents"))}, { force: true });
    fs.symlinkSync(${JSON.stringify(agentsB)}, ${JSON.stringify(join(home, ".agents"))}, ${JSON.stringify(linkType)});
  }
  return mkdirSync(p, ...rest);
};
syncBuiltinESMExports();
`,
    );

    const modUrl =
      mode === "remove"
        ? new URL("../../scripts/skill-external-sources.mjs", import.meta.url).href
        : new URL("../../scripts/skill-presets.mjs", import.meta.url).href;
    const code =
      mode === "remove"
        ? `import { removeExternalSource } from ${JSON.stringify(modUrl)};
console.log(JSON.stringify(removeExternalSource(${JSON.stringify({
            sourceId: added.source.id,
            uninstall: true,
            agents: ["codex"],
            home,
            repoRoot,
          })})));`
        : (() => {
            const opts = { id: "only-alpha", agents: ["codex"], sync: true, installMode: "copy", home, repoRoot };
            const preview = applyPreset({ ...opts, dryRun: true }).preview;
            return `import { applyPreset } from ${JSON.stringify(modUrl)};
console.log(JSON.stringify(applyPreset(${JSON.stringify({ ...opts, expectedPreview: preview })})));`;
          })();

    const run = spawnSync(process.execPath, ["--import", pathToFileURL(preload).href, "--input-type=module", "-e", code], {
      encoding: "utf8",
      windowsHide: true,
      env: { ...process.env, PARKING_AGENTS_HOME: home, HOME: home, USERPROFILE: home },
    });
    assert.equal(run.status, 0, `${mode} failed:\n${run.stdout}\n${run.stderr}`);
    const out = JSON.parse(run.stdout);
    assert.ok(out.targets.length > 0, `${mode} must not swallow stale outcome into empty targets`);
    assert.deepEqual(
      out.targets[0].skippedConflict,
      ["outsider"],
      `${mode} must report outsider in skippedConflict when parent dir was replaced`,
    );
    assert.deepEqual(out.targets[0].removed, [], `${mode} must not remove swapped entry`);
  };

  runCase("remove");
  runCase("preset");
});

test("updateExternalSources returns partial_failure + registry_conflict without throwing 409 or clobbering concurrent sources.json edit", (t) => {
  const sandbox = mkdtempSync(join(tmpdir(), "ext-upd-reg-conflict-"));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));

  const home = join(sandbox, "home");
  const srcDir = join(sandbox, "local-src");
  mkdirSync(home, { recursive: true });
  mkdirSync(srcDir, { recursive: true });
  writeFileSync(join(srcDir, "SKILL.md"), "---\nname: racing-skill\ndescription: v1\n---\n# v1\n", "utf8");

  const added = addExternalSource({ source: srcDir, agents: ["codex"], home });
  assert.equal(added.ok, true);

  // Advance local source to v2
  writeFileSync(join(srcDir, "SKILL.md"), "---\nname: racing-skill\ndescription: v2\n---\n# v2 UPDATED\n", "utf8");

  const regPath = externalSourcesRegistryPath(home);
  const sharedLog = join(home, ".agents", "skills", STATE_DIR, "log.jsonl");
  const preload = join(sandbox, "race-registry.mjs");
  writeFileSync(
    preload,
    `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const { appendFileSync } = fs;
let injected = false;
fs.appendFileSync = (p, ...rest) => {
  const res = appendFileSync(p, ...rest);
  if (!injected && String(p) === ${JSON.stringify(sharedLog)}) {
    injected = true;
    const doc = JSON.parse(fs.readFileSync(${JSON.stringify(regPath)}, "utf8"));
    doc.sources.push({
      id: "concurrent-peer-source",
      kind: "dir",
      label: "concurrent-peer",
      input: "./peer",
      skills: [],
      scope: "global",
      targets: [],
    });
    fs.writeFileSync(${JSON.stringify(regPath)}, JSON.stringify(doc, null, 2) + "\\n", "utf8");
  }
  return res;
};
syncBuiltinESMExports();
`,
  );

  const modUrl = new URL("../../scripts/skill-external-sources.mjs", import.meta.url).href;
  const code = `import { updateExternalSources } from ${JSON.stringify(modUrl)};
console.log(JSON.stringify(updateExternalSources(${JSON.stringify({ home })})));`;
  const run = spawnSync(process.execPath, ["--import", pathToFileURL(preload).href, "--input-type=module", "-e", code], {
    encoding: "utf8",
    windowsHide: true,
    env: { ...process.env, PARKING_AGENTS_HOME: home, HOME: home, USERPROFILE: home },
  });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  const report = JSON.parse(run.stdout);
  assert.equal(report.ok, false);
  assert.equal(report.code, "registry_conflict");
  assert.ok(report.registryConflict && report.registryConflict.includes("sources.json"));
  assert.equal(report.error, report.registryConflict);
  assert.equal(report.summary.status, "partial_failure");
  assert.equal(report.summary.completed, 1);

  // Target copy was updated to v2, AND concurrent sources.json edit was NOT clobbered
  assert.match(readFileSync(join(home, ".agents", "skills", "racing-skill", "SKILL.md"), "utf8"), /v2 UPDATED/);
  const regAfter = loadExternalSourcesRegistry({ home });
  assert.ok(
    regAfter.sources.some((s) => s.id === "concurrent-peer-source"),
    "concurrent sources.json edit must be preserved",
  );
});

test("addExternalSource with stale expectedPreview performs zero writes to ~/.parking-agents/cache", (t) => {
  const sandbox = mkdtempSync(join(tmpdir(), "ext-stale-cache-"));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const home = join(sandbox, "home");
  mkdirSync(home, { recursive: true });
  const { bareDir } = initLocalGitSkillRepo(sandbox, "git-stale-skill");

  assert.throws(
    () =>
      addExternalSource({
        source: bareDir,
        ref: "main",
        agents: ["codex"],
        dryRun: false,
        expectedPreview: "sha256:0000000000000000000000000000000000000000000000000000000000000000",
        home,
      }),
    (err) => err.status === 409 && err.code === "preview_changed",
  );
  assert.equal(
    existsSync(resolveTier1CacheRoot({ home })),
    false,
    "stale preview must leave ~/.parking-agents/cache completely untouched",
  );
});

test("materializeRegisteredExternalSkill with dryRun: true never writes into real cache trees/", (t) => {
  const sandbox = mkdtempSync(join(tmpdir(), "ext-dry-cache-"));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const home = join(sandbox, "home");
  const tempCacheRoot = join(sandbox, "temp-cache");
  mkdirSync(home, { recursive: true });
  const { bareDir, commit } = initLocalGitSkillRepo(sandbox, "git-dry-skill");

  // Populate ONLY realCacheRoot/git/ (leaving realCacheRoot/trees/ absent)
  const fetched = fetchRef({ url: bareDir, ref: "main", home });
  const digests = computeCommitTreeDigests({ bareDir: fetched.bareDir, commit, subdir: "." });
  const realTreesDir = join(resolveTier1CacheRoot({ home }), "trees");
  assert.equal(existsSync(realTreesDir), false, "precondition: real trees/ does not exist");

  const record = {
    id: "git-dry-11111111",
    kind: "git",
    label: "git-dry-skill",
    input: bareDir,
    url: fetched.normalizedUrl,
    ref: "main",
    commit,
    skills: [{ name: "git-dry-skill", subdir: ".", commit, artifact: digests.artifact, files: digests.files }],
  };
  const resolved = materializeRegisteredExternalSkill({
    record,
    sk: record.skills[0],
    home,
    dryRun: true,
    tempCacheRoot,
  });
  assert.ok(resolved);
  assert.equal(resolved.name, "git-dry-skill");
  assert.ok(existsSync(join(resolved.dir, "SKILL.md")));
  assert.equal(
    existsSync(realTreesDir),
    false,
    "dryRun must not write trees/ into real user cache",
  );
});

test("sources.json lock coordinates finishUpdates against peer upserts/live lock and serializes concurrent upserts", async (t) => {
  const sandbox = mkdtempSync(join(tmpdir(), "ext-lock-coord-"));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const modUrl = new URL("../../scripts/skill-external-sources.mjs", import.meta.url).href;

  // Part A: concurrent multi-process upsertExternalSourcesRegistry calls + stale dead-PID lock recovery
  const homeConcurrent = join(sandbox, "home-concurrent");
  const lockDir = join(dirname(externalSourcesRegistryPath(homeConcurrent)), ".sources.lock");
  mkdirSync(lockDir, { recursive: true });
  writeFileSync(join(lockDir, "99999999-stale"), JSON.stringify({ pid: 99999999 }), "utf8");

  const workerIds = ["peer-a", "peer-b", "peer-c", "peer-d"];
  await Promise.all(
    workerIds.map(
      (id) =>
        new Promise((resolvePromise, rejectPromise) => {
          const code = `import { upsertExternalSourcesRegistry } from ${JSON.stringify(modUrl)};
upsertExternalSourcesRegistry({
  id: ${JSON.stringify(id)},
  kind: "dir",
  label: ${JSON.stringify(id)},
  input: ${JSON.stringify("./" + id)},
  skills: [{ name: ${JSON.stringify("skill-" + id)}, subdir: ".", artifact: "sha256:1", files: { "SKILL.md": "1" } }],
  scope: "global",
  targets: [],
}, { home: ${JSON.stringify(homeConcurrent)} });`;
          const child = spawn(process.execPath, ["--input-type=module", "-e", code], {
            windowsHide: true,
            env: { ...process.env, PARKING_AGENTS_HOME: homeConcurrent, HOME: homeConcurrent, USERPROFILE: homeConcurrent },
            stdio: ["ignore", "pipe", "pipe"],
          });
          let stderr = "";
          child.stderr.on("data", (chunk) => {
            stderr += chunk.toString("utf8");
          });
          child.on("error", rejectPromise);
          child.on("close", (exitCode) => {
            if (exitCode !== 0) rejectPromise(new Error(`${id} failed (${exitCode}): ${stderr}`));
            else resolvePromise();
          });
        }),
    ),
  );
  const concurrentReg = loadExternalSourcesRegistry({ home: homeConcurrent });
  assert.deepEqual(
    concurrentReg.sources.map((s) => s.id).sort(),
    [...workerIds].sort(),
    "concurrent upsertExternalSourcesRegistry calls must serialize without losing any entry",
  );
  assert.equal(existsSync(lockDir), false, ".sources.lock must be cleaned up after release");

  // Re-entrancy check within the same process
  let innerRan = false;
  withExternalSourcesRegistryLock({ home: homeConcurrent }, () => {
    withExternalSourcesRegistryLock({ home: homeConcurrent }, () => {
      innerRan = true;
    });
  });
  assert.equal(innerRan, true);

  // Part B: peer holds a live .sources.lock when finishUpdates attempts to commit sources.json
  const homeLiveLock = join(sandbox, "home-live-lock");
  const srcDir = join(sandbox, "local-src");
  mkdirSync(homeLiveLock, { recursive: true });
  mkdirSync(srcDir, { recursive: true });
  writeFileSync(join(srcDir, "SKILL.md"), "---\nname: lock-race-skill\ndescription: v1\n---\n# v1\n", "utf8");

  const added = addExternalSource({ source: srcDir, agents: ["codex"], home: homeLiveLock });
  assert.equal(added.ok, true);
  const v1Artifact = loadExternalSourcesRegistry({ home: homeLiveLock }).sources[0].skills[0].artifact;

  writeFileSync(join(srcDir, "SKILL.md"), "---\nname: lock-race-skill\ndescription: v2\n---\n# v2 LIVE LOCK\n", "utf8");

  const regDirLive = dirname(externalSourcesRegistryPath(homeLiveLock));
  const liveLockDir = join(regDirLive, ".sources.lock");
  const sharedLog = join(homeLiveLock, ".agents", "skills", STATE_DIR, "log.jsonl");
  const preload = join(sandbox, "live-lock-preload.mjs");
  writeFileSync(
    preload,
    `import fs from "node:fs";
import path from "node:path";
import { syncBuiltinESMExports } from "node:module";
import { upsertExternalSourcesRegistry } from ${JSON.stringify(modUrl)};
const { appendFileSync } = fs;
let injected = false;
fs.appendFileSync = (p, ...rest) => {
  const res = appendFileSync(p, ...rest);
  if (!injected && String(p) === ${JSON.stringify(sharedLog)}) {
    injected = true;
    upsertExternalSourcesRegistry({
      id: "peer-under-lock",
      kind: "dir",
      label: "peer-under-lock",
      input: "./peer-under-lock",
      skills: [{ name: "peer-skill", subdir: ".", artifact: "sha256:peer", files: { "SKILL.md": "peer" } }],
      scope: "global",
      targets: [],
    }, { home: ${JSON.stringify(homeLiveLock)} });
    fs.mkdirSync(${JSON.stringify(liveLockDir)}, { recursive: true });
    fs.writeFileSync(
      path.join(${JSON.stringify(liveLockDir)}, process.pid + "-peer-live"),
      JSON.stringify({ pid: process.pid }),
      "utf8",
    );
  }
  return res;
};
syncBuiltinESMExports();
`,
  );

  const run = spawnSync(
    process.execPath,
    [
      "--import",
      pathToFileURL(preload).href,
      "--input-type=module",
      "-e",
      `import { updateExternalSources } from ${JSON.stringify(modUrl)};
console.log(JSON.stringify(updateExternalSources(${JSON.stringify({ home: homeLiveLock })})));`,
    ],
    {
      encoding: "utf8",
      windowsHide: true,
      env: { ...process.env, PARKING_AGENTS_HOME: homeLiveLock, HOME: homeLiveLock, USERPROFILE: homeLiveLock },
    },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  const report = JSON.parse(run.stdout);
  assert.equal(report.ok, false);
  assert.equal(report.code, "registry_conflict");
  assert.equal(report.summary.status, "partial_failure");
  assert.equal(report.summary.completed, 1);

  assert.match(readFileSync(join(homeLiveLock, ".agents", "skills", "lock-race-skill", "SKILL.md"), "utf8"), /v2 LIVE LOCK/);
  const regAfter = loadExternalSourcesRegistry({ home: homeLiveLock });
  assert.ok(
    regAfter.sources.some((s) => s.id === "peer-under-lock"),
    "peer source written via upsertExternalSourcesRegistry must never be clobbered",
  );
  assert.equal(
    regAfter.sources.find((s) => s.id === added.source.id)?.skills[0]?.artifact,
    v1Artifact,
    "sources.json must remain untouched when registry lock is held",
  );
});

test("updateExternalSources checks registry before materializing Git cache and writes zero v2 trees on 409", (t) => {
  const sandbox = mkdtempSync(join(tmpdir(), "ext-pre-mat-race-"));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const home = join(sandbox, "home");
  mkdirSync(home, { recursive: true });

  const { bareDir, workDir, commit: v1Commit } = initLocalGitSkillRepo(sandbox, "git-pre-mat", "# v1\n");
  const added = addExternalSource({ source: bareDir, ref: "main", agents: ["codex"], home });
  assert.equal(added.ok, true);

  // Advance remote repo to v2
  const git = (cwd, args) =>
    execFileSync("git", ["-C", cwd, ...args], {
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      encoding: "utf8",
      windowsHide: true,
    });
  writeFileSync(
    join(workDir, "SKILL.md"),
    "---\nname: git-pre-mat\ndescription: test git skill\n---\n# v2\n",
    "utf8",
  );
  git(workDir, ["add", "."]);
  git(workDir, ["commit", "-m", "v2"]);
  const v2Commit = git(workDir, ["rev-parse", "HEAD"]).trim();
  git(workDir, ["push", "origin", "HEAD:refs/heads/main"]);
  assert.notEqual(v2Commit, v1Commit);

  const realTreesDir = join(resolveTier1CacheRoot({ home }), "trees");
  const collectCommitDirs = (dir) => {
    if (!existsSync(dir)) return [];
    const found = [];
    for (const sourceKeyEntry of readdirSync(dir, { withFileTypes: true })) {
      if (!sourceKeyEntry.isDirectory()) continue;
      for (const shaEntry of readdirSync(join(dir, sourceKeyEntry.name), { withFileTypes: true })) {
        found.push(shaEntry.name);
      }
    }
    return found;
  };
  assert.equal(collectCommitDirs(realTreesDir).includes(v2Commit), false, "precondition: v2 not cached yet");

  let mutated = false;
  assert.throws(
    () =>
      updateExternalSources({
        home,
        doctorInspector: () => {
          if (!mutated) {
            mutated = true;
            upsertExternalSourcesRegistry(
              {
                id: "peer-during-doctor",
                kind: "dir",
                label: "peer-during-doctor",
                input: "./peer-during-doctor",
                skills: [{ name: "peer-doc", subdir: ".", artifact: "sha256:doc", files: { "SKILL.md": "doc" } }],
                scope: "global",
                targets: [],
              },
              { home },
            );
          }
          return { ok: true, blocked: false, status: "ok", summary: { status: "ok", blockers: 0, warnings: 0 }, skills: [] };
        },
      }),
    (err) => err.status === 409 && err.code === "preview_changed",
  );

  assert.equal(
    collectCommitDirs(realTreesDir).includes(v2Commit),
    false,
    "409 preview_changed during doctorInspector must write zero v2 entries into real cache trees/",
  );
  assert.match(readFileSync(join(home, ".agents", "skills", "git-pre-mat", "SKILL.md"), "utf8"), /# v1/);
});

test("materializeRegisteredExternalSkill offline dryRun: true + allowFetch: false extracts from local bare repo without touching real trees/", (t) => {
  const sandbox = mkdtempSync(join(tmpdir(), "ext-offline-dry-"));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const home = join(sandbox, "home");
  const tempCacheRoot = join(sandbox, "temp-cache");
  mkdirSync(home, { recursive: true });
  const { bareDir, commit } = initLocalGitSkillRepo(sandbox, "git-offline-dry", "# offline v1\n");

  // Populate ONLY realCacheRoot/git/ and remove the origin bareDir to prove 100% offline execution
  const fetched = fetchRef({ url: bareDir, ref: "main", home });
  const digests = computeCommitTreeDigests({ bareDir: fetched.bareDir, commit, subdir: "." });
  rmSync(bareDir, { recursive: true, force: true });

  const realTreesDir = join(resolveTier1CacheRoot({ home }), "trees");
  assert.equal(existsSync(realTreesDir), false, "precondition: real trees/ is absent");

  const record = {
    id: "git-offline-dry-11111111",
    kind: "git",
    label: "git-offline-dry",
    input: bareDir,
    url: fetched.normalizedUrl,
    ref: "main",
    commit,
    skills: [{ name: "git-offline-dry", subdir: ".", commit, artifact: digests.artifact, files: digests.files }],
  };

  const resolvedOffline = materializeRegisteredExternalSkill({
    record,
    sk: record.skills[0],
    home,
    dryRun: true,
    allowFetch: false,
    tempCacheRoot,
  });
  assert.ok(resolvedOffline, "offline dryRun with allowFetch: false must succeed from local bare cache");
  assert.equal(resolvedOffline.name, "git-offline-dry");
  assert.ok(resolvedOffline.dir.startsWith(tempCacheRoot), "extracted tree must live in tempCacheRoot");
  assert.match(readFileSync(join(resolvedOffline.dir, "SKILL.md"), "utf8"), /# offline v1/);
  assert.equal(existsSync(realTreesDir), false, "real cache trees/ must remain completely absent");

  // Also verify allowFetch: true + dryRun: true uses local bare cache into tempCacheRoot without hitting deleted origin
  const tempCacheRoot2 = join(sandbox, "temp-cache-2");
  const resolvedAllowFetchDry = materializeRegisteredExternalSkill({
    record,
    sk: record.skills[0],
    home,
    dryRun: true,
    allowFetch: true,
    tempCacheRoot: tempCacheRoot2,
  });
  assert.ok(resolvedAllowFetchDry, "dryRun with allowFetch: true must also reuse local bare cache offline");
  assert.ok(resolvedAllowFetchDry.dir.startsWith(tempCacheRoot2));
  assert.equal(existsSync(realTreesDir), false, "real cache trees/ must still remain completely absent");
});

test("updateExternalSources without expectedPreview rejects target SKILL.md mutation during doctorInspector with 409 and zero v2 cache writes", (t) => {
  const sandbox = mkdtempSync(join(tmpdir(), "ext-target-doctor-race-"));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const home = join(sandbox, "home");
  mkdirSync(home, { recursive: true });

  const { bareDir, workDir, commit: v1Commit } = initLocalGitSkillRepo(sandbox, "git-target-race", "# v1\n");
  const added = addExternalSource({ source: bareDir, ref: "main", agents: ["codex"], home });
  assert.equal(added.ok, true);

  const git = (cwd, args) =>
    execFileSync("git", ["-C", cwd, ...args], {
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      encoding: "utf8",
      windowsHide: true,
    });
  writeFileSync(
    join(workDir, "SKILL.md"),
    "---\nname: git-target-race\ndescription: test git skill\n---\n# v2\n",
    "utf8",
  );
  git(workDir, ["add", "."]);
  git(workDir, ["commit", "-m", "v2"]);
  const v2Commit = git(workDir, ["rev-parse", "HEAD"]).trim();
  git(workDir, ["push", "origin", "HEAD:refs/heads/main"]);
  assert.notEqual(v2Commit, v1Commit);

  const realTreesDir = join(resolveTier1CacheRoot({ home }), "trees");
  const collectCommitDirs = (dir) => {
    if (!existsSync(dir)) return [];
    const found = [];
    for (const sourceKeyEntry of readdirSync(dir, { withFileTypes: true })) {
      if (!sourceKeyEntry.isDirectory()) continue;
      for (const shaEntry of readdirSync(join(dir, sourceKeyEntry.name), { withFileTypes: true })) {
        found.push(shaEntry.name);
      }
    }
    return found;
  };
  assert.equal(collectCommitDirs(realTreesDir).includes(v2Commit), false, "precondition: v2 not cached yet");

  const targetSkillMd = join(home, ".agents", "skills", "git-target-race", "SKILL.md");
  let mutated = false;
  assert.throws(
    () =>
      updateExternalSources({
        home,
        doctorInspector: () => {
          if (!mutated) {
            mutated = true;
            writeFileSync(
              targetSkillMd,
              "---\nname: git-target-race\ndescription: test git skill\n---\n# local edit during doctor\n",
              "utf8",
            );
          }
          return { ok: true, blocked: false, status: "ok", summary: { status: "ok", blockers: 0, warnings: 0 }, skills: [] };
        },
      }),
    (err) => err.status === 409 && err.code === "preview_changed",
  );

  assert.equal(
    collectCommitDirs(realTreesDir).includes(v2Commit),
    false,
    "409 preview_changed on target mutation during doctorInspector must write zero v2 entries into cache/trees/",
  );
  assert.match(readFileSync(targetSkillMd, "utf8"), /# local edit during doctor/);
});

test("removeExternalSource returns registry_conflict without wiping newer same-ID registration or library snapshot", (t) => {
  const sandbox = mkdtempSync(join(tmpdir(), "ext-remove-reg-conflict-"));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const home = join(sandbox, "home");
  const srcDir = join(sandbox, "local-src");
  mkdirSync(home, { recursive: true });
  mkdirSync(srcDir, { recursive: true });
  writeFileSync(join(srcDir, "SKILL.md"), "---\nname: rem-race-skill\ndescription: v1\n---\n# v1\n", "utf8");

  const added = addExternalSource({ source: srcDir, agents: ["codex"], home });
  assert.equal(added.ok, true);
  const sourceId = added.source.id;
  const libDir = join(externalLibraryRoot(home), sourceId);
  assert.equal(existsSync(libDir), true, "precondition: local source library snapshot exists");

  const modUrl = new URL("../../scripts/skill-external-sources.mjs", import.meta.url).href;
  const sharedLog = join(home, ".agents", "skills", STATE_DIR, "log.jsonl");
  const preload = join(sandbox, "remove-race-preload.mjs");
  writeFileSync(
    preload,
    `import fs from "node:fs";
import path from "node:path";
import { syncBuiltinESMExports } from "node:module";
import { upsertExternalSourcesRegistry } from ${JSON.stringify(modUrl)};
const { appendFileSync } = fs;
let injected = false;
fs.appendFileSync = (p, ...rest) => {
  const res = appendFileSync(p, ...rest);
  if (!injected && String(p) === ${JSON.stringify(sharedLog)}) {
    injected = true;
    upsertExternalSourcesRegistry({
      id: ${JSON.stringify(sourceId)},
      kind: "dir",
      label: ${JSON.stringify(added.source.label)},
      input: ${JSON.stringify(srcDir)},
      skills: [{ name: "newer-skill", subdir: "newer-skill", artifact: "sha256:newer", files: { "SKILL.md": "newer" } }],
      scope: "global",
      targets: [],
    }, { home: ${JSON.stringify(home)} });
    fs.mkdirSync(path.join(${JSON.stringify(libDir)}, "newer-skill"), { recursive: true });
    fs.writeFileSync(path.join(${JSON.stringify(libDir)}, "newer-skill", "SKILL.md"), "# newer\\n", "utf8");
  }
  return res;
};
syncBuiltinESMExports();
`,
  );

  const code = `import { removeExternalSource } from ${JSON.stringify(modUrl)};
console.log(JSON.stringify(removeExternalSource(${JSON.stringify({
    sourceId,
    uninstall: true,
    agents: ["codex"],
    home,
  })})));`;
  const run = spawnSync(process.execPath, ["--import", pathToFileURL(preload).href, "--input-type=module", "-e", code], {
    encoding: "utf8",
    windowsHide: true,
    env: { ...process.env, PARKING_AGENTS_HOME: home, HOME: home, USERPROFILE: home },
  });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  const report = JSON.parse(run.stdout);
  assert.equal(report.ok, false);
  assert.equal(report.code, "registry_conflict");
  assert.equal(report.registryConflict, "来源登记在移除期间发生变化，已保留最新登记，请刷新后核对");
  assert.equal(report.error, report.registryConflict);

  const regAfter = loadExternalSourcesRegistry({ home });
  const recAfter = regAfter.sources.find((s) => s.id === sourceId);
  assert.ok(recAfter, "newer same-ID registration must not be wiped from sources.json");
  assert.ok(
    recAfter.skills.some((s) => s.name === "newer-skill"),
    "newer skill merged via concurrent upsert must remain in sources.json",
  );
  assert.equal(existsSync(join(libDir, "newer-skill", "SKILL.md")), true, "library snapshot must not be deleted on conflict");
});

test("removeExternalSource deletes library snapshot under .sources.lock so immediate same-ID v2 addExternalSource keeps snapshot and registration", (t) => {
  const sandbox = mkdtempSync(join(tmpdir(), "ext-remove-lock-order-"));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const home = join(sandbox, "home");
  const srcDir = join(sandbox, "local-src");
  mkdirSync(home, { recursive: true });
  mkdirSync(srcDir, { recursive: true });
  writeFileSync(join(srcDir, "SKILL.md"), "---\nname: lock-order-skill\ndescription: v1\n---\n# v1\n", "utf8");

  const v1 = addExternalSource({ source: srcDir, agents: ["codex"], home });
  assert.equal(v1.ok, true);
  const sourceId = v1.source.id;
  const libSkillMd = join(externalLibraryRoot(home), sourceId, "lock-order-skill", "SKILL.md");
  assert.match(readFileSync(libSkillMd, "utf8"), /# v1/);

  writeFileSync(join(srcDir, "SKILL.md"), "---\nname: lock-order-skill\ndescription: v2\n---\n# v2\n", "utf8");

  const modUrl = new URL("../../scripts/skill-external-sources.mjs", import.meta.url).href;
  const lockDir = join(home, ".parking-agents", ".sources.lock");
  const preload = join(sandbox, "lock-release-preload.mjs");
  writeFileSync(
    preload,
    `import fs from "node:fs";
import path from "node:path";
import { syncBuiltinESMExports } from "node:module";
import { addExternalSource } from ${JSON.stringify(modUrl)};
const { rmdirSync } = fs;
const targetLock = path.resolve(${JSON.stringify(lockDir)});
let triggered = false;
fs.rmdirSync = (p, ...rest) => {
  const res = rmdirSync(p, ...rest);
  if (!triggered && path.resolve(String(p)) === targetLock) {
    triggered = true;
    const v2 = addExternalSource({
      source: ${JSON.stringify(srcDir)},
      agents: ["codex"],
      home: ${JSON.stringify(home)},
    });
    if (!v2.ok) throw new Error("concurrent v2 addExternalSource failed: " + JSON.stringify(v2));
  }
  return res;
};
syncBuiltinESMExports();
`,
  );

  const code = `import { removeExternalSource } from ${JSON.stringify(modUrl)};
console.log(JSON.stringify(removeExternalSource(${JSON.stringify({
    sourceId,
    uninstall: false,
    home,
  })})));`;
  const run = spawnSync(process.execPath, ["--import", pathToFileURL(preload).href, "--input-type=module", "-e", code], {
    encoding: "utf8",
    windowsHide: true,
    env: { ...process.env, PARKING_AGENTS_HOME: home, HOME: home, USERPROFILE: home },
  });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  const report = JSON.parse(run.stdout);
  assert.equal(report.ok, true);

  const regAfter = loadExternalSourcesRegistry({ home });
  const recAfter = regAfter.sources.find((s) => s.id === sourceId);
  assert.ok(recAfter, "v2 same-ID registration added right after .sources.lock release must remain in sources.json");
  assert.equal(existsSync(libSkillMd), true, "v2 library snapshot must NOT be deleted after .sources.lock release");
  assert.match(readFileSync(libSkillMd, "utf8"), /# v2/, "v2 library snapshot content must remain intact");
});

test("addExternalSource publishes local snapshot and sources.json under one .sources.lock against concurrent removeExternalSource", (t) => {
  const sandbox = mkdtempSync(join(tmpdir(), "ext-add-remove-reverse-race-"));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const home = join(sandbox, "home");
  const srcDir = join(sandbox, "local-src");
  mkdirSync(home, { recursive: true });
  mkdirSync(srcDir, { recursive: true });
  writeFileSync(join(srcDir, "SKILL.md"), "---\nname: reverse-race-skill\ndescription: v1\n---\n# v1\n", "utf8");

  const v1 = addExternalSource({ source: srcDir, agents: ["codex"], home });
  assert.equal(v1.ok, true);
  const sourceId = v1.source.id;
  const libSkillMd = join(externalLibraryRoot(home), sourceId, "reverse-race-skill", "SKILL.md");
  assert.match(readFileSync(libSkillMd, "utf8"), /# v1/);

  writeFileSync(join(srcDir, "SKILL.md"), "---\nname: reverse-race-skill\ndescription: v2\n---\n# v2\n", "utf8");

  const modUrl = new URL("../../scripts/skill-external-sources.mjs", import.meta.url).href;
  const sharedLog = join(home, ".agents", "skills", STATE_DIR, "log.jsonl");
  const preload = join(sandbox, "add-reverse-race-preload.mjs");
  const removeCode = `import { removeExternalSource } from ${JSON.stringify(modUrl)};
console.log(JSON.stringify(removeExternalSource(${JSON.stringify({
    sourceId,
    uninstall: false,
    home,
  })})));`;
  writeFileSync(
    preload,
    `import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const { appendFileSync } = fs;
let triggered = false;
fs.appendFileSync = (p, ...rest) => {
  const res = appendFileSync(p, ...rest);
  if (!triggered && String(p) === ${JSON.stringify(sharedLog)}) {
    triggered = true;
    const rem = spawnSync(process.execPath, ["--input-type=module", "-e", ${JSON.stringify(removeCode)}], {
      encoding: "utf8",
      windowsHide: true,
      env: process.env,
    });
    if (rem.status !== 0) {
      throw new Error("concurrent removeExternalSource failed: " + rem.stdout + "\\n" + rem.stderr);
    }
    const parsed = JSON.parse(rem.stdout);
    if (!parsed.ok) {
      throw new Error("concurrent removeExternalSource returned !ok: " + rem.stdout);
    }
  }
  return res;
};
syncBuiltinESMExports();
`,
  );

  const addCode = `import { addExternalSource } from ${JSON.stringify(modUrl)};
console.log(JSON.stringify(addExternalSource(${JSON.stringify({
    source: srcDir,
    agents: ["codex"],
    home,
  })})));`;
  const run = spawnSync(process.execPath, ["--import", pathToFileURL(preload).href, "--input-type=module", "-e", addCode], {
    encoding: "utf8",
    windowsHide: true,
    env: { ...process.env, PARKING_AGENTS_HOME: home, HOME: home, USERPROFILE: home },
  });
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  const report = JSON.parse(run.stdout);
  assert.equal(report.ok, true);

  const regAfter = loadExternalSourcesRegistry({ home });
  const registered = regAfter.sources.some((s) => s.id === sourceId);
  const snapshot = existsSync(libSkillMd);
  assert.equal(registered, snapshot, "registration and library snapshot must never diverge");
  assert.equal(registered, true, "v2 addExternalSource completing after pre-lock remove must leave source registered");
  assert.equal(snapshot, true, "v2 library snapshot must exist on disk after add completes");
  assert.match(readFileSync(libSkillMd, "utf8"), /# v2/, "library snapshot must hold v2 content");
});
