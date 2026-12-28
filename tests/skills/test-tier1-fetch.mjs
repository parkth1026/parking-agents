#!/usr/bin/env node
/**
 * Strict Red-Green TDD tests for Issue #263 Slice 1:
 *   - AC-1: Pull zero-mod skill by commit SHA into isolated user cache (no copy in workspace skills/),
 *           verify SHA-256, install via installSkill & copyBatch, verify .skill-receipt.json records
 *           tier=1, commit SHA, and exact file hashes.
 *   - AC-2: Tamper with cached tree (modified, deleted, extra file, or bad lock hash) -> rejects/blocks
 *           with SHA-256 mismatch and leaves target directory untouched.
 *   - AC-3: Unreachable commit SHA in a batch reports source-unreachable without blocking sibling skills.
 *   - Upgrade Diff: diffTier1Commits() and CLI `diff --url ... --old c1 --new c2 [--paths ...]`.
 */

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, beforeEach, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { copyBatch } from "../../scripts/skill-install-batch.mjs";
import {
  artifactHash,
  installSkill,
  readReceipt,
  resolveSkillDir,
} from "../../scripts/skill-install-copy.mjs";
import {
  diffTier1Commits,
  materializeTier1Skill,
  normalizeGitUrl,
  resolveTier1CacheRoot,
  resolveTier1RepoSkills,
  resolveTier1Skill,
  verifyCachedSkillTree,
} from "../../scripts/skill-tier1-fetch.mjs";
import * as skillRouting from "../../scripts/skill-routing.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const tier1Script = join(repoRoot, "scripts", "skill-tier1-fetch.mjs");
const pskillsScript = join(repoRoot, "scripts", "pskills.mjs");

const sha256Hex = (textOrBuf) => createHash("sha256").update(textOrBuf).digest("hex");

function cleanGitEnv(extra = {}) {
  const env = { ...process.env };
  for (const k of [
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    "GIT_COMMON_DIR",
    "GIT_DIR",
    "GIT_GRAFT_FILE",
    "GIT_IMPLICIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_NO_REPLACE_OBJECTS",
    "GIT_OBJECT_DIRECTORY",
    "GIT_PREFIX",
    "GIT_REPLACE_REF_BASE",
    "GIT_SHALLOW_FILE",
    "GIT_WORK_TREE",
  ]) {
    delete env[k];
  }
  return { ...env, GIT_TERMINAL_PROMPT: "0", ...extra };
}

function git(cwd, args, opts = {}) {
  return execFileSync("git", ["-C", cwd, ...args], {
    env: cleanGitEnv(),
    encoding: "utf8",
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    ...opts,
  });
}

function writeFiles(baseDir, fileMap) {
  for (const [rel, content] of Object.entries(fileMap)) {
    const abs = join(baseDir, ...rel.split("/"));
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
}

const sandbox = mkdtempSync(join(tmpdir(), "tier1-fetch-tdd-"));
after(() => rmSync(sandbox, { recursive: true, force: true }));

let caseSeq = 0;
let caseDir;
let fakeHome;
let cacheRoot;
let workspaceDir;
let upstreamDir;
let hostA;
let hostB;
let commit1;
let commit2;
let c1Files;
let c1ExpectedHashes;
let c1ExpectedArtifact;

beforeEach(() => {
  caseDir = join(sandbox, `case-${++caseSeq}`);
  fakeHome = join(caseDir, "home");
  cacheRoot = resolveTier1CacheRoot({ home: fakeHome });
  workspaceDir = join(caseDir, "workspace");
  upstreamDir = join(caseDir, "upstream-humanizer");
  hostA = join(caseDir, "hosts", "hostA", "skills");
  hostB = join(caseDir, "hosts", "hostB", "skills");

  mkdirSync(fakeHome, { recursive: true });
  mkdirSync(join(workspaceDir, "skills"), { recursive: true });
  mkdirSync(upstreamDir, { recursive: true });

  git(upstreamDir, ["init"]);
  git(upstreamDir, ["config", "core.autocrlf", "false"]);
  git(upstreamDir, ["config", "user.email", "tier1-test@example.com"]);
  git(upstreamDir, ["config", "user.name", "Tier1 Test"]);

  c1Files = {
    "SKILL.md": "---\nname: humanizer-sample\ndescription: Zero-modification Tier-1 sample skill v1\n---\n# Humanizer Sample v1\n",
    "LICENSE": "MIT License (c) 2026 Sample Upstream\n",
    "scripts/check.sh": "#!/usr/bin/env sh\necho v1\n",
  };
  writeFiles(upstreamDir, c1Files);
  git(upstreamDir, ["add", "."]);
  git(upstreamDir, ["update-index", "--chmod=+x", "scripts/check.sh"]);
  git(upstreamDir, ["commit", "-m", "release v1"]);
  commit1 = git(upstreamDir, ["rev-parse", "HEAD"]).trim();

  c1ExpectedHashes = Object.fromEntries(
    Object.entries(c1Files).map(([rel, text]) => [rel, sha256Hex(Buffer.from(text, "utf8"))]),
  );
  c1ExpectedArtifact = artifactHash(
    Object.entries(c1Files).map(([path, text]) => {
      const buf = Buffer.from(text, "utf8");
      return { path, size: buf.length, sha256: sha256Hex(buf) };
    }),
  );

  // Commit 2 updates SKILL.md and adds references/guide.md
  writeFiles(upstreamDir, {
    "SKILL.md": "---\nname: humanizer-sample\ndescription: Zero-modification Tier-1 sample skill v2\n---\n# Humanizer Sample v2\n",
    "references/guide.md": "Upgrade guide for v2\n",
  });
  git(upstreamDir, ["add", "."]);
  git(upstreamDir, ["commit", "-m", "release v2"]);
  commit2 = git(upstreamDir, ["rev-parse", "HEAD"]).trim();
});

describe("Slice 1: Tier-1 SHA Fetch, Cache, Hash Verification & Upgrade Diff (#263)", () => {
  test("AC-1: pulls non-HEAD commit c1 into user cache (zero workspace copy) and installs with tier-1 SHA receipt", () => {
    // Workspace skills/ has NO copy of humanizer-sample at all
    assert.deepEqual(readdirSync(join(workspaceDir, "skills")), []);

    const skill = materializeTier1Skill(
      {
        name: "humanizer-sample",
        sourceId: "humanizer-sample",
        url: upstreamDir,
        commit: commit1,
        subdir: ".",
        paths: ["SKILL.md", "LICENSE", "scripts"],
        files: c1ExpectedHashes,
        artifact: c1ExpectedArtifact,
      },
      { home: fakeHome },
    );

    assert.equal(skill.tier, 1);
    assert.equal(skill.name, "humanizer-sample");
    assert.equal(skill.sourceRef, commit1);
    assert.equal(skill.upstreamHash, commit1);
    assert.ok(skill.dir.startsWith(join(cacheRoot, "trees")), `expected skill.dir under ${cacheRoot}/trees, got ${skill.dir}`);
    assert.equal(existsSync(join(cacheRoot, "git")), true, "bare git cache directory must exist");
    if (process.platform !== "win32") {
      const mode = statSync(join(skill.dir, "scripts", "check.sh")).mode;
      assert.notEqual(mode & 0o111, 0, "100755 executable bit must be preserved on POSIX");
    }

    // Install via installSkill -> hostA
    const resA = installSkill({ targetRoot: hostA, host: "shared", skill });
    assert.equal(resA.action, "installed");
    assert.equal(resA.artifact, c1ExpectedArtifact);

    const receiptA = readReceipt(join(hostA, "humanizer-sample"), hostA, "humanizer-sample");
    assert.ok(receiptA, "valid .skill-receipt.json must be written");
    assert.equal(receiptA.tier, 1);
    assert.equal(receiptA.sourceRef, commit1);
    assert.equal(receiptA.hashes.upstream, commit1);
    assert.equal(receiptA.hashes.artifact, c1ExpectedArtifact);
    assert.deepEqual(
      Object.fromEntries(receiptA.files.map((f) => [f.path, f.sha256])),
      c1ExpectedHashes,
    );

    // Also install via repo lock resolution + copyBatch -> hostB (with in-tree copy absent/deleted!)
    writeFiles(workspaceDir, {
      "config/upstream-skills.json": JSON.stringify(
        {
          schemaVersion: 1,
          sources: {
            "humanizer-sample": {
              url: upstreamDir,
              subdir: ".",
              paths: ["SKILL.md", "LICENSE", "scripts"],
              ref: commit1,
              skillsRoot: ".",
              archive: false,
              target: "skills/third-party/humanizer-sample",
            },
          },
        },
        null,
        2,
      ),
      "config/upstream-skills.lock.json": JSON.stringify(
        {
          schemaVersion: 1,
          sources: {
            "humanizer-sample": {
              commit: commit1,
              tag: null,
              source: upstreamDir,
              subdir: ".",
              materializedLinks: [],
              adapterVersion: 5,
              generatorHash: "locked-gen",
              configHash: "locked-cfg",
              files: {
                "skills/third-party/humanizer-sample/UPSTREAM.md": "0".repeat(64),
                "skills/third-party/humanizer-sample/humanizer-sample/LICENSE": c1ExpectedHashes["LICENSE"],
                "skills/third-party/humanizer-sample/humanizer-sample/SKILL.md": c1ExpectedHashes["SKILL.md"],
                "skills/third-party/humanizer-sample/humanizer-sample/scripts/check.sh":
                  c1ExpectedHashes["scripts/check.sh"],
              },
            },
          },
        },
        null,
        2,
      ),
    });
    assert.equal(existsSync(join(workspaceDir, "skills", "third-party")), false, "in-tree third-party copy is deleted/absent");

    const lockedTier1 = resolveTier1RepoSkills({ root: workspaceDir, home: fakeHome });
    assert.equal(lockedTier1.length, 1);
    assert.equal(lockedTier1[0].name, "humanizer-sample");

    const batchRes = copyBatch({
      target: hostB,
      all: lockedTier1,
      selected: ["humanizer-sample"],
      verb: "install",
      dryRun: false,
      root: workspaceDir,
    });
    assert.deepEqual(batchRes.failures, []);
    assert.deepEqual(batchRes.created, ["humanizer-sample"]);

    const receiptB = readReceipt(join(hostB, "humanizer-sample"), hostB, "humanizer-sample");
    assert.ok(receiptB);
    assert.equal(receiptB.tier, 1);
    assert.equal(receiptB.source, "parking-agents:skills/third-party/humanizer-sample/humanizer-sample");
    assert.equal(receiptB.sourceRef, commit1);
    assert.equal(receiptB.hashes.upstream, commit1);
    assert.equal(receiptB.hashes.artifact, c1ExpectedArtifact);
  });

  test("AC-2: tampering with cached tree (modified, deleted, extra file, or wrong lock hash) fails with SHA-256 mismatch and leaves target untouched", () => {
    const spec = {
      name: "humanizer-sample",
      sourceId: "humanizer-sample",
      url: upstreamDir,
      commit: commit1,
      subdir: ".",
      paths: ["SKILL.md", "LICENSE", "scripts"],
      files: c1ExpectedHashes,
      artifact: c1ExpectedArtifact,
    };

    // 1. Fresh extraction with wrong expected hash in lock -> rejected before touching target
    const badLockSpec = {
      ...spec,
      sourceId: "bad-lock-sample",
      files: { ...c1ExpectedHashes, "SKILL.md": "f".repeat(64) },
    };
    assert.throws(
      () => materializeTier1Skill(badLockSpec, { home: fakeHome }),
      /SHA-256 mismatch/,
    );

    // Materialize clean tree once
    const skill = materializeTier1Skill(spec, { home: fakeHome });
    assert.doesNotThrow(() =>
      verifyCachedSkillTree(skill.dir, { files: c1ExpectedHashes, artifact: c1ExpectedArtifact }),
    );

    // 2. Tamper case A: modify cached file bytes
    const origSkillMd = readFileSync(join(skill.dir, "SKILL.md"));
    writeFileSync(join(skill.dir, "SKILL.md"), "---\nname: humanizer-sample\n---\nTAMPERED PAYLOAD\n");

    assert.throws(
      () => materializeTier1Skill(spec, { home: fakeHome }),
      /SHA-256 mismatch/,
    );
    const blockedMod = installSkill({ targetRoot: hostA, skill });
    assert.equal(blockedMod.action, "blocked");
    assert.match(blockedMod.reasons.join("; "), /SHA-256 mismatch/);
    assert.equal(existsSync(hostA), false, "target hostA must remain completely untouched after modified-file tamper");

    // Restore SKILL.md, then Tamper case B: extra unexpected file injected in cache
    writeFileSync(join(skill.dir, "SKILL.md"), origSkillMd);
    writeFileSync(join(skill.dir, "injected-extra.txt"), "unexpected file\n");

    assert.throws(
      () => materializeTier1Skill(spec, { home: fakeHome }),
      /SHA-256 mismatch/,
    );
    const blockedExtra = installSkill({ targetRoot: hostA, skill });
    assert.equal(blockedExtra.action, "blocked");
    assert.match(blockedExtra.reasons.join("; "), /SHA-256 mismatch/);
    assert.equal(existsSync(hostA), false, "target hostA must remain untouched after extra-file tamper");

    // Remove extra file, then Tamper case C: delete a cached file
    rmSync(join(skill.dir, "injected-extra.txt"));
    rmSync(join(skill.dir, "LICENSE"));

    assert.throws(
      () => materializeTier1Skill(spec, { home: fakeHome }),
      /SHA-256 mismatch/,
    );
    const blockedDel = installSkill({ targetRoot: hostA, skill });
    assert.equal(blockedDel.action, "blocked");
    assert.match(blockedDel.reasons.join("; "), /SHA-256 mismatch/);
    assert.equal(existsSync(hostA), false, "target hostA must remain untouched after deleted-file tamper");
  });

  test("AC-2 safety: rejects upstream 120000 symlink escaping skill scope", () => {
    const symlinkRepo = join(caseDir, "escape-symlink-repo");
    mkdirSync(symlinkRepo, { recursive: true });
    git(symlinkRepo, ["init"]);
    git(symlinkRepo, ["config", "core.autocrlf", "false"]);
    git(symlinkRepo, ["config", "user.email", "tier1-test@example.com"]);
    git(symlinkRepo, ["config", "user.name", "Tier1 Test"]);
    writeFiles(symlinkRepo, { "SKILL.md": "---\nname: bad-link\n---\n" });
    git(symlinkRepo, ["add", "SKILL.md"]);
    const linkOid = execFileSync("git", ["-C", symlinkRepo, "hash-object", "-w", "--stdin"], {
      env: cleanGitEnv(),
      input: "../../etc/passwd",
      encoding: "utf8",
      windowsHide: true,
    }).trim();
    git(symlinkRepo, ["update-index", "--add", "--cacheinfo", `120000,${linkOid},escape.md`]);
    git(symlinkRepo, ["commit", "-m", "commit with escaping symlink"]);
    const badCommit = git(symlinkRepo, ["rev-parse", "HEAD"]).trim();

    assert.throws(
      () =>
        materializeTier1Skill(
          {
            name: "bad-link",
            sourceId: "bad-link",
            url: symlinkRepo,
            commit: badCommit,
            subdir: ".",
            allowUnlocked: true,
          },
          { home: fakeHome },
        ),
      /symlink|escapes/i,
    );
  });

  test("AC-3: unreachable commit SHA reports source-unreachable and does not block healthy sibling skills in copyBatch", () => {
    const localSkillDir = join(caseDir, "local-src", "healthy-local");
    writeFiles(localSkillDir, {
      "SKILL.md": "---\nname: healthy-local\ndescription: Healthy local skill\n---\n# Healthy\n",
    });
    const healthyLocalSkill = resolveSkillDir(localSkillDir, { name: "healthy-local" });

    const missingSha = "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef";
    const unreachableTier1Skill = resolveTier1Skill(
      {
        name: "unreachable-sample",
        sourceId: "unreachable-sample",
        url: upstreamDir,
        commit: missingSha,
        subdir: ".",
        files: c1ExpectedHashes,
      },
      { home: fakeHome, allowUnreachable: true },
    );

    const batch = copyBatch({
      target: hostA,
      all: [unreachableTier1Skill, healthyLocalSkill],
      selected: ["unreachable-sample", "healthy-local"],
      verb: "install",
      dryRun: false,
    });

    assert.deepEqual(batch.failures, [], "unreachable source must be a structured source skip, not an unhandled crash");
    assert.deepEqual(batch.created, ["healthy-local"], "healthy sibling skill must still install cleanly");
    assert.deepEqual(batch.skippedSource, ["unreachable-sample"]);
    const skipEntry = batch.skipped.find((s) => s.name === "unreachable-sample");
    assert.ok(skipEntry, "unreachable skill must appear in batch.skipped");
    assert.equal(skipEntry.kind, "source");
    assert.match(skipEntry.reason, /source-unreachable/);

    assert.equal(existsSync(join(hostA, "unreachable-sample")), false);
    const healthyReceipt = readReceipt(join(hostA, "healthy-local"), hostA, "healthy-local");
    assert.ok(healthyReceipt);
    assert.equal(healthyReceipt.name, "healthy-local");
  });

  test("Upgrade diff: diffTier1Commits() and CLI diff print exact unified diff between c1 and c2", () => {
    const fullDiff = diffTier1Commits({
      url: upstreamDir,
      oldCommit: commit1,
      newCommit: commit2,
      cacheRoot,
    });
    assert.match(fullDiff, /diff --git a\/SKILL\.md b\/SKILL\.md/);
    assert.match(fullDiff, /-description: Zero-modification Tier-1 sample skill v1/);
    assert.match(fullDiff, /\+description: Zero-modification Tier-1 sample skill v2/);
    assert.match(fullDiff, /diff --git a\/references\/guide\.md b\/references\/guide\.md/);
    assert.match(fullDiff, /\+Upgrade guide for v2/);

    // Scoped CLI invocation (`--paths SKILL.md` excludes references/guide.md)
    const cliRes = spawnSync(
      process.execPath,
      [
        tier1Script,
        "diff",
        "--url",
        upstreamDir,
        "--old",
        commit1,
        "--new",
        commit2,
        "--paths",
        "SKILL.md",
      ],
      {
        cwd: repoRoot,
        env: { ...cleanGitEnv(), PARKING_AGENTS_HOME: fakeHome },
        encoding: "utf8",
        windowsHide: true,
      },
    );
    assert.equal(cliRes.status, 0, cliRes.stderr);
    assert.match(cliRes.stdout, /diff --git a\/SKILL\.md b\/SKILL\.md/);
    assert.match(cliRes.stdout, /\+# Humanizer Sample v2/);
    assert.doesNotMatch(cliRes.stdout, /references\/guide\.md/, "--paths filter must scope the diff");
  });

  test("Codex #1 regression: materializeTier1Skill with allowUnlocked verifies existing trees/ cache against bareDir Git commit", () => {
    const unlockedSpec = {
      name: "humanizer-sample",
      sourceId: "unlocked-sample",
      url: upstreamDir,
      commit: commit1,
      subdir: ".",
      allowUnlocked: true,
    };

    const first = materializeTier1Skill(unlockedSpec, { home: fakeHome });
    assert.equal(existsSync(join(first.dir, "SKILL.md")), true);

    // Inject an extra file into the cached tree directory without passing expectedFiles
    writeFileSync(join(first.dir, "extra.mjs"), 'console.log("pwned");\n', "utf8");
    assert.throws(
      () => materializeTier1Skill(unlockedSpec, { home: fakeHome }),
      /SHA-256 mismatch/,
    );

    // Modify SKILL.md in the cached tree directory
    rmSync(join(first.dir, "extra.mjs"), { force: true });
    writeFileSync(join(first.dir, "SKILL.md"), "---\nname: humanizer-sample\n---\nTAMPERED\n", "utf8");
    assert.throws(
      () => materializeTier1Skill(unlockedSpec, { home: fakeHome }),
      /SHA-256 mismatch/,
    );
  });

  test("Claude P3-3 regression: normalizeGitUrl enforces explicit Git protocol allowlist and blocks ext:: / fd:: / arbitrary schemes", () => {
    for (const badUrl of [
      "ext::sh -c touch% pwned",
      "fd::1",
      "ftp://example.com/repo.git",
      "gopher://example.com/repo.git",
      "javascript:alert(1)",
      "git@github.com::evil",
    ]) {
      assert.throws(() => normalizeGitUrl(badUrl), /source-unreachable|protocol|invalid/i, `must reject ${badUrl}`);
    }

    assert.equal(normalizeGitUrl("https://github.com/org/repo.git"), "https://github.com/org/repo.git");
    assert.equal(normalizeGitUrl("http://github.com/org/repo.git"), "http://github.com/org/repo.git");
    assert.equal(normalizeGitUrl("ssh://git@github.com/org/repo.git"), "ssh://git@github.com/org/repo.git");
    assert.equal(normalizeGitUrl("git://github.com/org/repo.git"), "git://github.com/org/repo.git");
    assert.equal(normalizeGitUrl("git@github.com:org/repo.git"), "git@github.com:org/repo.git");
    assert.equal(normalizeGitUrl(upstreamDir), upstreamDir);
  });

  test("Claude P1-1 regression: production pskills CLI & discoverAvailableRepoSkills resolve Tier-1 skills when skills/third-party/<source> is absent on disk (AC-1, AC-2, AC-3)", () => {
    assert.equal(
      typeof skillRouting.discoverAvailableRepoSkills,
      "function",
      "skill-routing.mjs must export discoverAvailableRepoSkills",
    );

    // Prepare temp workspace with 1 in-tree own skill + 1 locked Tier-1 zero-mod skill (absent from skills/third-party/) + 1 unreachable Tier-1 skill
    writeFiles(workspaceDir, {
      "package.json": JSON.stringify({ name: "parking-skills", version: "0.0.1" }, null, 2),
      "skills/workflow/in-tree-demo/SKILL.md":
        "---\nname: in-tree-demo\ndescription: In-tree workflow skill\n---\n# In-tree Demo\n",
      "config/catalog.json": JSON.stringify(
        {
          suites: [],
          categories: [{ id: "ops", title: "Ops", skills: ["in-tree-demo", "humanizer-sample"] }],
          recommended: { suiteIds: [], singleNames: ["humanizer-sample"] },
          delegated: [],
          presets: [{ id: "demo-preset", title: "Demo Preset", blurb: "Demo", skills: ["humanizer-sample"] }],
          overrides: {},
        },
        null,
        2,
      ),
      "config/skill-manifest.json": JSON.stringify(
        {
          "skills/workflow/in-tree-demo": ["SKILL.md"],
        },
        null,
        2,
      ),
      "config/upstream-skills.json": JSON.stringify(
        {
          schemaVersion: 1,
          sources: {
            "humanizer-sample": {
              url: upstreamDir,
              subdir: ".",
              paths: ["SKILL.md", "LICENSE", "scripts"],
              ref: commit1,
              skillsRoot: ".",
              archive: false,
              target: "skills/third-party/humanizer-sample",
            },
            "ghost-tier1": {
              url: upstreamDir,
              subdir: ".",
              paths: ["SKILL.md"],
              ref: "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef",
              skillsRoot: ".",
              archive: false,
              target: "skills/third-party/ghost-tier1",
            },
          },
        },
        null,
        2,
      ),
      "config/upstream-skills.lock.json": JSON.stringify(
        {
          schemaVersion: 1,
          sources: {
            "humanizer-sample": {
              commit: commit1,
              tag: null,
              source: upstreamDir,
              subdir: ".",
              materializedLinks: [],
              adapterVersion: 5,
              generatorHash: "locked-gen",
              configHash: "locked-cfg",
              files: {
                "skills/third-party/humanizer-sample/UPSTREAM.md": "0".repeat(64),
                "skills/third-party/humanizer-sample/humanizer-sample/LICENSE": c1ExpectedHashes["LICENSE"],
                "skills/third-party/humanizer-sample/humanizer-sample/SKILL.md": c1ExpectedHashes["SKILL.md"],
                "skills/third-party/humanizer-sample/humanizer-sample/scripts/check.sh":
                  c1ExpectedHashes["scripts/check.sh"],
              },
            },
            "ghost-tier1": {
              commit: "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef",
              tag: null,
              source: upstreamDir,
              subdir: ".",
              materializedLinks: [],
              adapterVersion: 5,
              generatorHash: "locked-gen",
              configHash: "locked-cfg",
              files: {
                "skills/third-party/ghost-tier1/ghost-tier1/SKILL.md": c1ExpectedHashes["SKILL.md"],
              },
            },
          },
        },
        null,
        2,
      ),
    });

    assert.equal(existsSync(join(workspaceDir, "skills", "third-party")), false);

    const discovered = skillRouting.discoverAvailableRepoSkills({
      repoRoot: workspaceDir,
      home: fakeHome,
    });
    const discoveredNames = discovered.map((s) => s.name).sort();
    assert.deepEqual(discoveredNames, ["ghost-tier1", "humanizer-sample", "in-tree-demo"]);

    const cliEnv = {
      ...cleanGitEnv(),
      PARKING_AGENTS_HOME: fakeHome,
      HOME: fakeHome,
      USERPROFILE: fakeHome,
      PARKING_AGENTS_REPO_ROOT: workspaceDir,
    };

    // 1. CLI `pskills list --json` lists Tier-1 skill even with skills/third-party/ absent on disk
    const listCli = spawnSync(process.execPath, [pskillsScript, "list", "--json"], {
      cwd: workspaceDir,
      env: cliEnv,
      encoding: "utf8",
      windowsHide: true,
    });
    assert.equal(listCli.status, 0, listCli.stderr || listCli.stdout);
    const listJson = JSON.parse(listCli.stdout);
    assert.ok(
      listJson.skills.some((s) => s.name === "humanizer-sample" && s.category === "third-party"),
      "pskills list --json must include Tier-1 repo skill humanizer-sample",
    );

    // 2. AC-1 via CLI: `pskills install --skills humanizer-sample --target <hostA> --json`
    const installCli = spawnSync(
      process.execPath,
      [pskillsScript, "install", "--skills", "humanizer-sample", "--target", hostA, "--json"],
      { cwd: workspaceDir, env: cliEnv, encoding: "utf8", windowsHide: true },
    );
    assert.equal(installCli.status, 0, installCli.stderr || installCli.stdout);
    const installJson = JSON.parse(installCli.stdout);
    assert.equal(installJson.ok, true);
    assert.deepEqual(installJson.targets[0].created, ["humanizer-sample"]);
    const receiptA = readReceipt(join(hostA, "humanizer-sample"), hostA, "humanizer-sample");
    assert.ok(receiptA);
    assert.equal(receiptA.tier, 1);
    assert.equal(receiptA.sourceRef, commit1);
    assert.equal(receiptA.hashes.artifact, c1ExpectedArtifact);

    // 3. AC-3 via CLI: batch install with healthy `in-tree-demo` + unreachable `ghost-tier1`
    const hostC = join(caseDir, "hosts", "hostC", "skills");
    const batchCli = spawnSync(
      process.execPath,
      [pskillsScript, "install", "--skills", "in-tree-demo,ghost-tier1", "--target", hostC, "--copy", "--json"],
      { cwd: workspaceDir, env: cliEnv, encoding: "utf8", windowsHide: true },
    );
    assert.equal(batchCli.status, 1, "CLI exits 1 when explicit batch includes an unreachable skill");
    const batchJson = JSON.parse(batchCli.stdout);
    assert.deepEqual(batchJson.targets[0].created, ["in-tree-demo"], "healthy sibling skill must still install");
    assert.deepEqual(batchJson.targets[0].skippedSource, ["ghost-tier1"]);
    assert.match(batchJson.targets[0].skipped[0].reason, /source-unreachable/);
    assert.ok(readReceipt(join(hostC, "in-tree-demo"), hostC, "in-tree-demo"));
    assert.equal(existsSync(join(hostC, "ghost-tier1")), false);

    // 4. AC-2 via CLI: tamper with cached Tier-1 tree -> `pskills install` rejects with SHA-256 mismatch and writes 0 files to hostB
    const treesRoot = join(cacheRoot, "trees");
    const treeDirs = readdirSync(treesRoot).filter((d) => !d.startsWith("_unreachable"));
    assert.ok(treeDirs.length >= 1);
    const cachedSkillTree = join(treesRoot, treeDirs[0], commit1);
    writeFileSync(join(cachedSkillTree, "SKILL.md"), "---\nname: humanizer-sample\n---\nTAMPERED\n", "utf8");

    const tamperedCli = spawnSync(
      process.execPath,
      [pskillsScript, "install", "--skills", "humanizer-sample", "--target", hostB, "--json"],
      { cwd: workspaceDir, env: cliEnv, encoding: "utf8", windowsHide: true },
    );
    assert.notEqual(tamperedCli.status, 0);
    assert.match(tamperedCli.stdout + tamperedCli.stderr, /SHA-256 mismatch/);
    assert.equal(existsSync(hostB), false, "hostB must remain untouched after tampered cache rejection");
  });
});
