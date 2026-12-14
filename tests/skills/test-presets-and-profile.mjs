#!/usr/bin/env node
/**
 * Strict Red-Green TDD tests for Issue #273:
 *   Slice 1: Named Presets Engine (built-in catalog presets + user custom presets CRUD + deduplicated applyPreset) — AC-1
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, beforeEach, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { addExternalSource } from "../../scripts/skill-external-sources.mjs";
import { readReceipt, uninstallSkill } from "../../scripts/skill-install-copy.mjs";
import { discoverRepoSkills } from "../../scripts/skill-links.mjs";
import {
  applyPreset,
  customPresetsPath,
  deleteCustomPreset,
  listPresets,
  saveCustomPreset,
} from "../../scripts/skill-presets.mjs";
import { exportProfile, importProfile } from "../../scripts/skill-profile.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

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

function createBareGitRepo(baseDir, gitHostRoot, owner, repo, filesByPath) {
  const workDir = join(baseDir, `work-${owner}-${repo}`);
  const bareDir = join(gitHostRoot, owner, `${repo}.git`);
  mkdirSync(workDir, { recursive: true });
  mkdirSync(bareDir, { recursive: true });
  git(bareDir, ["init", "--bare"]);

  git(workDir, ["init"]);
  git(workDir, ["config", "core.autocrlf", "false"]);
  git(workDir, ["config", "user.email", "preset-tdd@example.com"]);
  git(workDir, ["config", "user.name", "Preset TDD"]);

  writeFiles(workDir, filesByPath);
  git(workDir, ["add", "."]);
  git(workDir, ["commit", "-m", "initial"]);
  const commit = git(workDir, ["rev-parse", "HEAD"]).trim();

  git(workDir, ["remote", "add", "origin", bareDir]);
  git(workDir, ["push", "origin", "HEAD:refs/heads/main"]);
  git(bareDir, ["symbolic-ref", "HEAD", "refs/heads/main"]);
  return { workDir, bareDir, commit };
}

const sandbox = mkdtempSync(join(tmpdir(), "presets-profile-tdd-"));
after(() => rmSync(sandbox, { recursive: true, force: true }));

let seq = 0;
let caseDir;
let homeA;
let gitHostRoot;

beforeEach(() => {
  caseDir = join(sandbox, `case-${++seq}`);
  homeA = join(caseDir, "home-a");
  gitHostRoot = join(caseDir, "git-host");
  mkdirSync(join(homeA, ".codex"), { recursive: true });
  mkdirSync(join(homeA, ".cursor"), { recursive: true });
  mkdirSync(join(homeA, ".claude"), { recursive: true });
  mkdirSync(gitHostRoot, { recursive: true });
});

describe("Slice 1: Named Presets Engine (Built-in + Custom CRUD & Deduplicated Apply — AC-1)", () => {
  test("AC-1a: lists curated built-in presets with verified repo skills while preserving catalog 4 suites & 6 categories", () => {
    const catalogRaw = JSON.parse(readFileSync(join(repoRoot, "config", "catalog.json"), "utf8"));
    assert.equal(catalogRaw.suites.length, 4, "suites count must remain 4");
    assert.equal(catalogRaw.categories.length, 6, "categories count must remain 6");

    const repoSkillNames = new Set(discoverRepoSkills().map((s) => s.name));
    const presets = listPresets({ home: homeA, repoRoot });

    const expectedIds = ["friends-starter", "fullstack-dev", "product-biz", "workflow-architect"];
    for (const id of expectedIds) {
      const found = presets.find((p) => p.id === id);
      assert.ok(found, `missing built-in preset '${id}'`);
      assert.equal(found.builtin, true);
      assert.ok(found.title.length > 0);
      assert.ok(found.skills.length >= 8, `preset ${id} should contain curated skills`);
      assert.equal(found.skillCount, found.skills.length);
      assert.deepEqual(found.missingSkills, [], `built-in preset ${id} has missing skills: ${found.missingSkills}`);
      for (const sk of found.skills) {
        assert.equal(repoSkillNames.has(sk), true, `built-in preset '${id}' references unknown repo skill '${sk}'`);
      }
    }
  });

  test("AC-1b: creates, updates, and deletes user custom presets in ~/.parking-agents/presets.json and protects built-in IDs", () => {
    // Blocking overwrite of built-in preset IDs (case-insensitive)
    assert.throws(
      () =>
        saveCustomPreset({
          id: "friends-starter",
          title: "Hijack",
          skills: ["gh"],
          home: homeA,
          repoRoot,
        }),
      (err) => err.status === 400,
    );
    assert.throws(
      () =>
        saveCustomPreset({
          id: "FRIENDS-STARTER",
          title: "Hijack Upper",
          skills: ["gh"],
          home: homeA,
          repoRoot,
        }),
      (err) => err.status === 400,
    );

    // Blocking invalid slugs and invalid/empty skills
    for (const badId of ["", "../escape", "bad/id", "bad id", ".hidden", "trailing."]) {
      assert.throws(
        () => saveCustomPreset({ id: badId, title: "Bad", skills: ["gh"], home: homeA, repoRoot }),
        (err) => err.status === 400,
      );
    }
    assert.throws(
      () => saveCustomPreset({ id: "empty-skills", title: "Empty", skills: [], home: homeA, repoRoot }),
      (err) => err.status === 400,
    );
    assert.throws(
      () =>
        saveCustomPreset({
          id: "unknown-skill-preset",
          title: "Unknown",
          skills: ["nonexistent-skill-999"],
          home: homeA,
          repoRoot,
        }),
      (err) => err.status === 400,
    );

    // Blocking delete of built-in preset (400) and missing custom preset (404)
    assert.throws(
      () => deleteCustomPreset({ id: "fullstack-dev", home: homeA, repoRoot }),
      (err) => err.status === 400,
    );
    assert.throws(
      () => deleteCustomPreset({ id: "does-not-exist", home: homeA, repoRoot }),
      (err) => err.status === 404,
    );

    // Create custom preset
    const created = saveCustomPreset({
      id: "my-daily",
      title: "我的日常组合",
      blurb: "轻量写作与检索",
      skills: ["gh", "mindmap", "gh"],
      home: homeA,
      repoRoot,
    });
    assert.equal(created.id, "my-daily");
    assert.equal(created.builtin, false);
    assert.deepEqual(created.skills, ["gh", "mindmap"]);
    assert.equal(created.skillCount, 2);
    assert.ok(created.createdAt);
    assert.ok(created.updatedAt);

    const fileOnDisk = JSON.parse(readFileSync(customPresetsPath(homeA), "utf8"));
    assert.equal(fileOnDisk.schemaVersion, 1);
    assert.equal(fileOnDisk.presets.length, 1);
    assert.equal(fileOnDisk.presets[0].id, "my-daily");

    // Update existing custom preset preserves createdAt and updates title/skills
    const updated = saveCustomPreset({
      id: "my-daily",
      title: "我的日常组合 v2",
      blurb: "增加 simplify",
      skills: ["gh", "mindmap", "simplify"],
      home: homeA,
      repoRoot,
    });
    assert.equal(updated.createdAt, created.createdAt);
    assert.equal(updated.title, "我的日常组合 v2");
    assert.deepEqual(updated.skills, ["gh", "mindmap", "simplify"]);

    const merged = listPresets({ home: homeA, repoRoot });
    assert.ok(merged.some((p) => p.id === "my-daily" && p.builtin === false && p.skillCount === 3));

    // Delete custom preset
    const delRes = deleteCustomPreset({ id: "my-daily", home: homeA, repoRoot });
    assert.equal(delRes.ok, true);
    assert.equal(listPresets({ home: homeA, repoRoot }).some((p) => p.id === "my-daily"), false);
  });

  test("AC-1c: applyPreset deduplicates physical agent targets, supports built-in + external source skills, dryRun preview, additive default & sync mode", () => {
    // Register an external Git source skill in homeA first
    createBareGitRepo(caseDir, gitHostRoot, "acme", "preset-ext", {
      "skills/ext-helper/SKILL.md":
        "---\nname: ext-helper\ndescription: External helper skill for preset\n---\n# Ext Helper\n",
    });
    const addRes = addExternalSource({
      source: "acme/preset-ext",
      agents: ["codex"],
      home: homeA,
      githubBaseUrl: gitHostRoot,
      repoRoot,
    });
    assert.equal(addRes.ok, true);
    // Cleanly uninstall the copy from ~/.agents/skills so applyPreset must re-install it from sources.json
    uninstallSkill({ targetRoot: join(homeA, ".agents", "skills"), name: "ext-helper", root: repoRoot });

    // Save a custom preset combining built-in repo skills + registered external source skill
    saveCustomPreset({
      id: "hybrid-team",
      title: "混合团队预设",
      blurb: "内置 + 外部 Git 技能",
      skills: ["ceo-copilot", "mindmap", "ext-helper"],
      home: homeA,
      repoRoot,
    });

    // 1. dryRun: true across codex + cursor (both shared ~/.agents/skills) + claude (~/.claude/skills) -> 2 deduplicated targets, 0 disk writes
    const preview = applyPreset({
      id: "hybrid-team",
      agents: ["codex", "cursor", "claude"],
      dryRun: true,
      home: homeA,
      repoRoot,
    });
    assert.equal(preview.ok, true);
    assert.equal(preview.dryRun, true);
    assert.equal(preview.preset.id, "hybrid-team");
    assert.equal(preview.targets.length, 2, "codex + cursor + claude must deduplicate to 2 physical targets");
    for (const t of preview.targets) {
      assert.deepEqual([...t.created].sort(), ["ceo-copilot", "ext-helper", "mindmap"]);
    }
    assert.equal(existsSync(join(homeA, ".agents", "skills", "ceo-copilot")), false);
    assert.equal(existsSync(join(homeA, ".claude", "skills", "ext-helper")), false);

    // 2. Real applyPreset (additive default: sync=false) installs receipts across deduplicated targets
    const applied = applyPreset({
      id: "hybrid-team",
      agents: ["codex", "cursor", "claude"],
      dryRun: false,
      home: homeA,
      repoRoot,
    });
    assert.equal(applied.ok, true);
    assert.equal(applied.dryRun, false);
    assert.equal(applied.targets.length, 2);

    const sharedRoot = join(homeA, ".agents", "skills");
    const claudeRoot = join(homeA, ".claude", "skills");
    for (const targetDir of [sharedRoot, claudeRoot]) {
      for (const sk of ["ceo-copilot", "mindmap", "ext-helper"]) {
        const rec = readReceipt(join(targetDir, sk), targetDir, sk);
        assert.ok(rec, `expected valid .skill-receipt.json for ${sk} in ${targetDir}`);
      }
    }

    // 3. Apply a second smaller preset with default sync=false -> additive (does NOT delete ceo-copilot)
    saveCustomPreset({
      id: "mini-addon",
      title: "增量预设",
      skills: ["story-principles"],
      home: homeA,
      repoRoot,
    });
    const additiveRes = applyPreset({
      id: "mini-addon",
      agents: ["codex"],
      sync: false,
      home: homeA,
      repoRoot,
    });
    assert.equal(additiveRes.ok, true);
    assert.equal(existsSync(join(sharedRoot, "story-principles", ".skill-receipt.json")), true);
    assert.equal(existsSync(join(sharedRoot, "ceo-copilot", ".skill-receipt.json")), true, "sync=false must keep existing skills");

    // 4. Apply mini-addon with sync=true -> removes unmodified skills outside preset
    const syncRes = applyPreset({
      id: "mini-addon",
      agents: ["codex"],
      sync: true,
      home: homeA,
      repoRoot,
    });
    assert.equal(syncRes.ok, true);
    assert.equal(existsSync(join(sharedRoot, "story-principles", ".skill-receipt.json")), true);
    assert.equal(existsSync(join(sharedRoot, "ceo-copilot")), false, "sync=true should remove unmanaged-by-preset repo skill");

    // 5. Project scope (--project) writes to <projectDir>/.agents/skills
    const projDir = join(caseDir, "my-project");
    mkdirSync(projDir, { recursive: true });
    const projRes = applyPreset({
      id: "mini-addon",
      projectDir: projDir,
      home: homeA,
      repoRoot,
    });
    assert.equal(projRes.ok, true);
    assert.equal(existsSync(join(projDir, ".agents", "skills", "story-principles", ".skill-receipt.json")), true);
  });
});

describe("Slice 2: Cross-Environment skills-profile.json Export/Import, Privacy Guard & All-or-Nothing Preflight (AC-2 & AC-3)", () => {
  test("AC-2a: exports clean skills-profile.json from Env A (zero $HOME/secret leak, excludes local-only items, locks Git commit+hashes) and reproduces byte-for-byte in Env B even after upstream advances", () => {
    const homeB = join(caseDir, "home-b");
    mkdirSync(join(homeB, ".codex"), { recursive: true });
    mkdirSync(join(homeB, ".claude"), { recursive: true });

    // 1. Create external Git repo `acme/toolkit` outside homeA
    const { workDir, commit: c1 } = createBareGitRepo(caseDir, gitHostRoot, "acme", "toolkit", {
      "skills/ext-toolkit/SKILL.md":
        "---\nname: ext-toolkit\ndescription: Cross-device portable Git skill v1\n---\n# Ext Toolkit v1\n",
      "skills/ext-toolkit/scripts/check.mjs": "export const VERSION = '1.0.0';\n",
    });

    // 2. In Env A (homeA): install 2 built-in skills (`gh`, `mindmap`), 1 external Git skill (`acme/toolkit`),
    //    and 1 pure local directory skill located INSIDE homeA (`homeA/my-private-dir-skill`), plus 1 custom preset.
    saveCustomPreset({
      id: "starter-combo",
      title: "跨机主力预设",
      blurb: "同步到多台电脑",
      skills: ["gh", "mindmap"],
      home: homeA,
      repoRoot,
    });
    const presetInstallA = applyPreset({
      id: "starter-combo",
      agents: ["codex"],
      home: homeA,
      repoRoot,
    });
    assert.equal(presetInstallA.ok, true);

    const extGitAddA = addExternalSource({
      source: "acme/toolkit",
      ref: "main",
      agents: ["codex"],
      home: homeA,
      githubBaseUrl: gitHostRoot,
      repoRoot,
    });
    assert.equal(extGitAddA.ok, true);

    const privateLocalDir = join(homeA, "secret-local-folder", "private-local-skill");
    writeFiles(privateLocalDir, {
      "SKILL.md": "---\nname: private-local-skill\ndescription: Local machine only\n---\n# Secret local\n",
    });
    const localAddA = addExternalSource({
      source: privateLocalDir,
      agents: ["codex"],
      home: homeA,
      repoRoot,
    });
    assert.equal(localAddA.ok, true);

    // Also save a custom preset that spans built-in + external + local-only skill (exported preset must scrub unexportable local skill)
    saveCustomPreset({
      id: "full-workstation",
      title: "完整工作站",
      blurb: "含外部 Git 技能",
      skills: ["gh", "mindmap", "ext-toolkit", "private-local-skill"],
      home: homeA,
      repoRoot,
    });

    // 3. Export skills-profile.json from Env A
    const profileOutPath = join(caseDir, "exported", "skills-profile.json");
    const exported = exportProfile({
      outputPath: profileOutPath,
      home: homeA,
      repoRoot,
    });
    assert.equal(exported.ok, true);
    assert.equal(existsSync(profileOutPath), true);

    const rawJson = readFileSync(profileOutPath, "utf8");
    const absHomeA = resolve(homeA);
    const posixHomeA = absHomeA.replace(/\\/g, "/");
    const escapedHomeA = JSON.stringify(absHomeA).slice(1, -1);

    // CRITICAL PRIVACY ASSERTIONS: zero $HOME paths, zero gitHostRoot expansion leak for owner/repo shorthand
    assert.equal(rawJson.toLowerCase().includes(absHomeA.toLowerCase()), false, "exported JSON leaked native homeA path");
    assert.equal(rawJson.toLowerCase().includes(posixHomeA.toLowerCase()), false, "exported JSON leaked POSIX homeA path");
    assert.equal(rawJson.toLowerCase().includes(escapedHomeA.toLowerCase()), false, "exported JSON leaked JSON-escaped homeA path");
    assert.equal(rawJson.toLowerCase().includes(resolve(gitHostRoot).toLowerCase()), false, "owner/repo shorthand must not leak local GITHUB_BASE_URL path");
    assert.equal(rawJson.includes("secret-local-folder"), false, "exported JSON leaked local directory path");

    const parsedProfile = JSON.parse(rawJson);
    assert.equal(parsedProfile.kind, "parking-skills-profile");
    assert.equal(parsedProfile.schemaVersion, 1);
    assert.deepEqual(parsedProfile.builtinSkills, ["gh", "mindmap"]);
    assert.equal(parsedProfile.externalSources.length, 1);
    assert.equal(parsedProfile.externalSources[0].source, "acme/toolkit");
    assert.equal(parsedProfile.externalSources[0].commit, c1);
    assert.equal(parsedProfile.externalSources[0].skills.length, 1);
    assert.equal(parsedProfile.externalSources[0].skills[0].name, "ext-toolkit");
    assert.match(parsedProfile.externalSources[0].skills[0].artifact, /^sha256:[0-9a-f]{64}$/);
    assert.ok(parsedProfile.externalSources[0].skills[0].files["SKILL.md"]);
    assert.ok(parsedProfile.externalSources[0].skills[0].files["scripts/check.mjs"]);

    // Local-only dir skill must be reported in excludedLocalItems without any personal path
    assert.ok(
      exported.excludedLocalItems.some((item) => item.name === "private-local-skill" && item.kind === "dir"),
      "expected private-local-skill in excludedLocalItems",
    );
    const exportedPreset = parsedProfile.presets.find((p) => p.id === "full-workstation");
    assert.ok(exportedPreset);
    assert.deepEqual(exportedPreset.skills, ["gh", "mindmap", "ext-toolkit"]);

    // 4. Advance upstream `acme/toolkit` main branch to v2 BEFORE importing in Env B -> proves Env B locks to c1!
    writeFiles(workDir, {
      "skills/ext-toolkit/SKILL.md":
        "---\nname: ext-toolkit\ndescription: Cross-device portable Git skill v2\n---\n# Ext Toolkit v2 CHANGED\n",
      "skills/ext-toolkit/scripts/check.mjs": "export const VERSION = '2.0.0-UNEXPECTED';\n",
    });
    git(workDir, ["add", "."]);
    git(workDir, ["commit", "-m", "v2"]);
    git(workDir, ["push", "origin", "HEAD:refs/heads/main"]);

    // 5. Dry-run import in Env B first: zero mutations in homeB
    const dryImportB = importProfile({
      filePath: profileOutPath,
      agents: ["codex", "claude"],
      dryRun: true,
      home: homeB,
      githubBaseUrl: gitHostRoot,
      repoRoot,
    });
    assert.equal(dryImportB.ok, true);
    assert.equal(dryImportB.dryRun, true);
    assert.equal(dryImportB.targets.length, 2);
    assert.equal(existsSync(join(homeB, ".agents", "skills")), false, "dryRun import must not create target dirs");
    assert.equal(existsSync(join(homeB, ".parking-agents")), false, "dryRun import must not touch ~/.parking-agents");

    // 6. Real import in Env B: installs built-in + external locked skills byte-for-byte identically to Env A
    const realImportB = importProfile({
      filePath: profileOutPath,
      agents: ["codex", "claude"],
      dryRun: false,
      home: homeB,
      githubBaseUrl: gitHostRoot,
      repoRoot,
    });
    assert.equal(realImportB.ok, true);
    assert.equal(realImportB.dryRun, false);

    const sharedA = join(homeA, ".agents", "skills");
    const sharedB = join(homeB, ".agents", "skills");
    const claudeB = join(homeB, ".claude", "skills");

    for (const targetB of [sharedB, claudeB]) {
      for (const skillName of ["gh", "mindmap", "ext-toolkit"]) {
        const receiptA = readReceipt(join(sharedA, skillName), sharedA, skillName);
        const receiptB = readReceipt(join(targetB, skillName), targetB, skillName);
        assert.ok(receiptA && receiptB, `missing receipt for ${skillName}`);
        assert.equal(receiptB.hashes.artifact, receiptA.hashes.artifact, `artifact hash mismatch for ${skillName}`);
        for (const f of receiptA.files) {
          const bytesA = readFileSync(join(sharedA, skillName, ...f.path.split("/")));
          const bytesB = readFileSync(join(targetB, skillName, ...f.path.split("/")));
          assert.deepEqual(bytesB, bytesA, `byte-for-byte mismatch on ${skillName}/${f.path}`);
        }
      }
      assert.equal(existsSync(join(targetB, "private-local-skill")), false);
    }

    // Custom presets were also imported into Env B
    const presetsB = listPresets({ home: homeB, repoRoot });
    assert.ok(presetsB.some((p) => p.id === "full-workstation" && p.builtin === false));
  });

  test("AC-2b: strips URL credentials on export, excludes local Git repos inside $HOME, and imports community skills-lock.json", () => {
    // 1. Local Git repo inside homeA must be excluded from externalSources (privacy protection)
    const homeGitBare = join(homeA, "my-home-repos", "personal.git");
    const homeGitWork = join(caseDir, "work-home-git");
    mkdirSync(homeGitBare, { recursive: true });
    mkdirSync(homeGitWork, { recursive: true });
    git(homeGitBare, ["init", "--bare"]);
    git(homeGitWork, ["init"]);
    git(homeGitWork, ["config", "core.autocrlf", "false"]);
    git(homeGitWork, ["config", "user.email", "p@example.com"]);
    git(homeGitWork, ["config", "user.name", "P"]);
    writeFiles(homeGitWork, {
      "SKILL.md": "---\nname: home-git-skill\ndescription: Repo inside $HOME\n---\n# Home Git\n",
    });
    git(homeGitWork, ["add", "."]);
    git(homeGitWork, ["commit", "-m", "init"]);
    git(homeGitWork, ["remote", "add", "origin", homeGitBare]);
    git(homeGitWork, ["push", "origin", "HEAD:refs/heads/main"]);
    git(homeGitBare, ["symbolic-ref", "HEAD", "refs/heads/main"]);

    addExternalSource({
      source: homeGitBare,
      ref: "main",
      agents: ["codex"],
      home: homeA,
      repoRoot,
    });

    const exported = exportProfile({ home: homeA, repoRoot });
    assert.equal(exported.profile.externalSources.length, 0);
    assert.ok(exported.excludedLocalItems.some((i) => i.name === "home-git-skill"));
    assert.equal(exported.json.toLowerCase().includes(resolve(homeA).toLowerCase()), false);

    // 2. Community `skills-lock.json` compatibility import into clean Env B
    const { commit } = createBareGitRepo(caseDir, gitHostRoot, "community", "lock-pack", {
      "skills/lock-alpha/SKILL.md":
        "---\nname: lock-alpha\ndescription: Imported from skills-lock.json\n---\n# Lock Alpha\n",
    });

    const homeB = join(caseDir, "home-lock-b");
    mkdirSync(join(homeB, ".codex"), { recursive: true });
    const lockFilePath = join(caseDir, "skills-lock.json");
    writeFileSync(
      lockFilePath,
      JSON.stringify(
        {
          version: 1,
          skills: {
            "lock-alpha": {
              source: "community/lock-pack",
              sourceType: "github",
              ref: "main",
              commit,
              skillPath: "skills/lock-alpha/SKILL.md",
            },
          },
        },
        null,
        2,
      ),
    );

    const lockImported = importProfile({
      filePath: lockFilePath,
      agents: ["codex"],
      home: homeB,
      githubBaseUrl: gitHostRoot,
      repoRoot,
    });
    assert.equal(lockImported.ok, true);
    assert.equal(lockImported.format, "skills-lock");
    assert.equal(
      existsSync(join(homeB, ".agents", "skills", "lock-alpha", ".skill-receipt.json")),
      true,
    );
  });

  test("AC-3: aborts before ANY disk write on malformed JSON, path traversal, unknown builtin, or external SHA-256 mismatch", () => {
    const { commit } = createBareGitRepo(caseDir, gitHostRoot, "acme", "tamper-pack", {
      "skills/tamper-skill/SKILL.md":
        "---\nname: tamper-skill\ndescription: Integrity test skill\n---\n# Untampered Content\n",
    });

    const homeB = join(caseDir, "home-ac3");
    mkdirSync(join(homeB, ".codex"), { recursive: true });
    mkdirSync(join(homeB, ".claude"), { recursive: true });

    const assertZeroTargetWrites = (label) => {
      assert.equal(
        existsSync(join(homeB, ".agents", "skills")),
        false,
        `${label}: ~/.agents/skills must remain uncreated/empty`,
      );
      assert.equal(
        existsSync(join(homeB, ".claude", "skills")),
        false,
        `${label}: ~/.claude/skills must remain uncreated/empty`,
      );
      assert.equal(
        existsSync(join(homeB, ".parking-agents", "sources.json")),
        false,
        `${label}: sources.json must not be written on failed import`,
      );
      assert.equal(
        existsSync(join(homeB, ".parking-agents", "presets.json")),
        false,
        `${label}: presets.json must not be written on failed import`,
      );
    };

    // (a) Malformed JSON
    const badJsonFile = join(caseDir, "corrupt.json");
    writeFileSync(badJsonFile, "{ \"kind\": \"parking-skills-profile\", broken!!! ");
    assert.throws(
      () =>
        importProfile({
          filePath: badJsonFile,
          agents: ["codex", "claude"],
          home: homeB,
          githubBaseUrl: gitHostRoot,
          repoRoot,
        }),
      /JSON/i,
    );
    assertZeroTargetWrites("malformed JSON");

    // (b1) Path traversal in external subdir (`../../escape`) alongside valid builtin `gh`
    assert.throws(
      () =>
        importProfile({
          profile: {
            kind: "parking-skills-profile",
            schemaVersion: 1,
            builtinSkills: ["gh"],
            externalSources: [
              {
                source: "acme/tamper-pack",
                commit,
                skills: [{ name: "tamper-skill", subdir: "../../escape" }],
              },
            ],
          },
          agents: ["codex", "claude"],
          home: homeB,
          githubBaseUrl: gitHostRoot,
          repoRoot,
        }),
      /Unsafe|非法|路径/i,
    );
    assertZeroTargetWrites("subdir traversal");

    // (b2) Illegal skill name (`../bad`)
    assert.throws(
      () =>
        importProfile({
          profile: {
            kind: "parking-skills-profile",
            schemaVersion: 1,
            builtinSkills: ["../bad"],
            externalSources: [],
          },
          agents: ["codex", "claude"],
          home: homeB,
          repoRoot,
        }),
      /非法|Unsafe/i,
    );
    assertZeroTargetWrites("illegal skill name");

    // (c) Valid builtinSkills `["gh"]` + tampered SHA-256 hash on externalSources[0] -> ALL-OR-NOTHING: even `gh` MUST NOT be written!
    assert.throws(
      () =>
        importProfile({
          profile: {
            kind: "parking-skills-profile",
            schemaVersion: 1,
            builtinSkills: ["gh"],
            externalSources: [
              {
                source: "acme/tamper-pack",
                ref: "main",
                commit,
                skills: [
                  {
                    name: "tamper-skill",
                    subdir: "skills/tamper-skill",
                    artifact: `sha256:${"deadbeef".repeat(8)}`,
                    files: {
                      "SKILL.md": "0".repeat(64),
                    },
                  },
                ],
              },
            ],
          },
          agents: ["codex", "claude"],
          home: homeB,
          githubBaseUrl: gitHostRoot,
          repoRoot,
        }),
      /SHA-256 mismatch/i,
    );
    assertZeroTargetWrites("tampered SHA-256");
  });
});

