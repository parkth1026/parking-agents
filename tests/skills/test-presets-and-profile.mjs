#!/usr/bin/env node
/**
 * Strict Red-Green TDD tests for Issue #273:
 *   Slice 1: Named Presets Engine (built-in catalog presets + user custom presets CRUD + deduplicated applyPreset) — AC-1
 */

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, beforeEach, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  addExternalSource,
  loadExternalSourcesRegistry,
  saveExternalSourcesRegistry,
  updateExternalSources,
} from "../../scripts/skill-external-sources.mjs";
import { readReceipt, uninstallSkill } from "../../scripts/skill-install-copy.mjs";
import { discoverRepoSkills } from "../../scripts/skill-links.mjs";
import {
  applyPreset,
  customPresetsPath,
  deleteCustomPreset,
  findPresetById,
  listPresets,
  loadCustomPresetsStore,
  saveCustomPreset,
  saveCustomPresetsBatch,
} from "../../scripts/skill-presets.mjs";
import {
  assertSerializedProfilePrivacy,
  exportProfile,
  importProfile,
} from "../../scripts/skill-profile.mjs";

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
  test("AC-1a: lists curated built-in presets with verified repo skills while preserving catalog 5 suites & 6 categories", () => {
    const catalogRaw = JSON.parse(readFileSync(join(repoRoot, "config", "catalog.json"), "utf8"));
    assert.equal(catalogRaw.suites.length, 5, "suites count must remain 5");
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
      installMode: "copy",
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
      installMode: "copy",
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
        const rec = readReceipt(join(sharedRoot, sk), sharedRoot, sk);
        assert.ok(rec, `expected valid .skill-receipt.json for ${sk} in ${sharedRoot}`);
        assert.equal(realpathSync(join(targetDir, sk)), realpathSync(join(sharedRoot, sk)));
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
      installMode: "copy",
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
    const syncScope = { installMode: "copy", id: "mini-addon", agents: ["codex"], sync: true, home: homeA, repoRoot };
    const syncPreview = applyPreset({ ...syncScope, dryRun: true });
    assert.ok(syncPreview.targets[0].changes.some(c => c.name === "ceo-copilot" && c.removed.includes("SKILL.md")));
    const syncRes = applyPreset({
      installMode: "copy",
      expectedPreview: syncPreview.preview,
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
      installMode: "copy",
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
      installMode: "copy",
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
      installMode: "copy",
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
      installMode: "copy",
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
        const receiptB = readReceipt(join(sharedB, skillName), sharedB, skillName);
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
      installMode: "copy",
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
          installMode: "copy",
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
          installMode: "copy",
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
          installMode: "copy",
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
          installMode: "copy",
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

  test("Codex #2 regression: exportProfile excludes query/fragment Git URLs without leaking URL or CANARY token, and assertSerializedProfilePrivacy + importProfile block credential tokens", () => {
    const { bareDir } = createBareGitRepo(caseDir, gitHostRoot, "acme", "query-pack", {
      "skills/ext-query-skill/SKILL.md":
        "---\nname: ext-query-skill\ndescription: Skill from query URL\n---\n# Query Skill\n",
    });

    // Install valid builtin `gh` + external Git skill, then simulate a registered Git URL carrying ?access_token=CANARY
    applyPreset({ installMode: "copy", id: "fullstack-dev", agents: ["codex"], home: homeA, repoRoot });
    const addRes = addExternalSource({
      source: bareDir,
      ref: "main",
      agents: ["codex"],
      home: fakeHomeOr(homeA),
      repoRoot,
    });
    assert.equal(addRes.ok, true);

    const reg = loadExternalSourcesRegistry({ home: homeA });
    reg.sources[0].input = "https://git.example.com/acme/query-pack.git?access_token=CANARY_SECRET_TOKEN#frag_canary";
    reg.sources[0].url = "https://git.example.com/acme/query-pack.git?access_token=CANARY_SECRET_TOKEN#frag_canary";
    saveExternalSourcesRegistry(reg, { home: homeA });

    const exported = exportProfile({ home: homeA, repoRoot });
    assert.equal(exported.ok, true);
    assert.equal(exported.profile.externalSources.length, 0, "query/fragment Git URL must be excluded from externalSources");
    assert.equal(exported.json.includes("CANARY_SECRET_TOKEN"), false, "exported JSON must never leak query access_token");
    assert.equal(exported.json.includes("frag_canary"), false, "exported JSON must never leak URL fragment");
    assert.equal(exported.json.includes("git.example.com"), false, "excludedLocalItems must not include the excluded URL");

    const excludedHit = exported.excludedLocalItems.find((i) => i.name === "ext-query-skill");
    assert.ok(excludedHit, "ext-query-skill must be recorded in excludedLocalItems");
    assert.equal(excludedHit.kind, "git");
    assert.equal("url" in excludedHit, false);
    assert.equal("source" in excludedHit, false);

    // assertSerializedProfilePrivacy directly blocks ?, #, ://user@, and credential tokens anywhere in JSON
    for (const badPayload of [
      JSON.stringify({ externalSources: [{ source: "https://example.com/a/b.git?foo=1" }] }),
      JSON.stringify({ externalSources: [{ source: "https://example.com/a/b.git#main" }] }),
      JSON.stringify({ externalSources: [{ source: "ssh://git@example.com/a/b.git" }] }),
      JSON.stringify({ note: "access_token=SECRET" }),
      JSON.stringify({ note: ["ghp", "1234567890abcdefghij1234567890abcdef"].join("_") }),
      JSON.stringify({ note: ["github_pat", "1234567890abcdefghij1234567890"].join("_") }),
      JSON.stringify({ note: ["glpat", "1234567890abcdefghij"].join("-") }),
    ]) {
      assert.throws(() => assertSerializedProfilePrivacy(badPayload, homeA), /隐私安全门/);
    }

    // importProfile rejects query/fragment or credential-bearing URLs
    const homeB = join(caseDir, "home-codex2-b");
    mkdirSync(join(homeB, ".codex"), { recursive: true });
    assert.throws(
      () =>
        importProfile({
          installMode: "copy",
          profile: {
            kind: "parking-skills-profile",
            schemaVersion: 1,
            builtinSkills: ["gh"],
            externalSources: [
              {
                source: "https://example.com/acme/query-pack.git?access_token=CANARY",
                ref: "main",
                commit: "a".repeat(40),
                skills: [{ name: "ext-query-skill", subdir: ".", artifact: `sha256:${"b".repeat(64)}` }],
              },
            ],
          },
          agents: ["codex"],
          home: homeB,
          repoRoot,
        }),
      /凭据|查询参数|不安全|非法/,
    );
  });

  test("Codex #3 regression: partial skill update on multi-skill external Git source exports per-skill commits and imports cleanly byte-for-byte", () => {
    const { workDir, commit: c1 } = createBareGitRepo(caseDir, gitHostRoot, "acme", "multi-pack", {
      "skills/multi-a/SKILL.md": "---\nname: multi-a\ndescription: Multi A v1\n---\n# Multi A v1\n",
      "skills/multi-b/SKILL.md": "---\nname: multi-b\ndescription: Multi B v1\n---\n# Multi B v1\n",
    });

    // Install both multi-a and multi-b at c1 in homeA
    const addRes = addExternalSource({
      source: "acme/multi-pack",
      ref: "main",
      agents: ["codex"],
      home: homeA,
      githubBaseUrl: gitHostRoot,
      repoRoot,
    });
    assert.equal(addRes.ok, true);

    // Advance remote to c2 modifying BOTH multi-a and multi-b
    writeFiles(workDir, {
      "skills/multi-a/SKILL.md": "---\nname: multi-a\ndescription: Multi A v2\n---\n# Multi A v2\n",
      "skills/multi-b/SKILL.md": "---\nname: multi-b\ndescription: Multi B v2\n---\n# Multi B v2\n",
    });
    git(workDir, ["add", "."]);
    git(workDir, ["commit", "-m", "v2"]);
    const c2 = git(workDir, ["rev-parse", "HEAD"]).trim();
    git(workDir, ["push", "origin", "HEAD:refs/heads/main"]);

    // Partial update: ONLY update multi-a (`pskills update --skills multi-a`)
    const updRes = updateExternalSources({
      skills: ["multi-a"],
      home: homeA,
      repoRoot,
    });
    assert.equal(updRes.ok, true);

    // Export both multi-a (at c2) and multi-b (still at c1)
    const exported = exportProfile({
      skills: ["multi-a", "multi-b"],
      home: homeA,
      repoRoot,
    });
    assert.equal(exported.ok, true);
    assert.equal(exported.profile.externalSources.length, 2, "must split multi-a (c2) and multi-b (c1) into per-commit groups");
    const groupA = exported.profile.externalSources.find((g) => g.skills.some((s) => s.name === "multi-a"));
    const groupB = exported.profile.externalSources.find((g) => g.skills.some((s) => s.name === "multi-b"));
    assert.equal(groupA?.commit, c2);
    assert.equal(groupB?.commit, c1);

    // Import into clean homeB -> must install multi-a at c2 and multi-b at c1 with zero SHA-256 mismatch!
    const homeB = join(caseDir, "home-codex3-b");
    mkdirSync(join(homeB, ".codex"), { recursive: true });
    const imported = importProfile({
      installMode: "copy",
      profile: exported.profile,
      agents: ["codex"],
      home: homeB,
      githubBaseUrl: gitHostRoot,
      repoRoot,
    });
    assert.equal(imported.ok, true);
    const sharedB = join(homeB, ".agents", "skills");
    assert.match(readFileSync(join(sharedB, "multi-a", "SKILL.md"), "utf8"), /Multi A v2/);
    assert.match(readFileSync(join(sharedB, "multi-b", "SKILL.md"), "utf8"), /Multi B v1/);
    assert.equal(readReceipt(join(sharedB, "multi-a"), sharedB, "multi-a")?.sourceRef, c2);
    assert.equal(readReceipt(join(sharedB, "multi-b"), sharedB, "multi-b")?.sourceRef, c1);
  });

  test("Claude P2-1 regression: exportProfile redacts privateSkillNames, importProfile gracefully skips unknown builtins unless strict:true, and friends-starter uses slides", () => {
    // 1. friends-starter preset is 100% self-contained in public share bundle (uses `slides`, no privateSkillNames, blurb has 图表幻灯片)
    const publicRelease = JSON.parse(readFileSync(join(repoRoot, "config", "public-release.json"), "utf8"));
    const privateSet = new Set(publicRelease.privateSkillNames);
    const catalog = JSON.parse(readFileSync(join(repoRoot, "config", "catalog.json"), "utf8"));
    const friendsStarter = catalog.presets.find((p) => p.id === "friends-starter");
    assert.ok(friendsStarter);
    assert.ok(friendsStarter.skills.includes("slides"), "friends-starter must include slides");
    assert.equal(friendsStarter.skills.includes("guizang-ppt-skill"), false, "friends-starter must not include AGPL guizang-ppt-skill");
    assert.match(friendsStarter.blurb, /图表幻灯片/);
    for (const sk of friendsStarter.skills) {
      assert.equal(privateSet.has(sk), false, `friends-starter must not reference private/excluded skill '${sk}'`);
    }

    // 2. exportProfile filters privateSkillNames (`aes-glab`, `guizang-ppt-skill`) without leaking their names in exported JSON
    saveCustomPreset({
      id: "mixed-private",
      title: "含私有技能组合",
      skills: ["gh", "aes-glab", "guizang-ppt-skill"],
      home: homeA,
      repoRoot,
    });
    applyPreset({ installMode: "copy", id: "mixed-private", agents: ["codex"], home: homeA, repoRoot });

    const exported = exportProfile({ home: homeA, repoRoot });
    assert.equal(exported.ok, true);
    assert.deepEqual(exported.profile.builtinSkills, ["gh"]);
    assert.equal(exported.json.includes("aes-glab"), false, "exported JSON must NEVER expose private skill name aes-glab");
    assert.equal(exported.json.includes("guizang-ppt-skill"), false, "exported JSON must NEVER expose excluded skill name");
    const redactedItem = exported.excludedLocalItems.find((i) => i.kind === "private-policy");
    assert.ok(redactedItem, "excludedLocalItems must contain aggregate private-policy item");
    assert.equal(redactedItem.name, "(private-skill)");
    assert.equal(redactedItem.count, 2);

    // 3. importProfile (default strict=false) skips unknown builtinSkills when at least 1 valid skill exists
    const homeB = join(caseDir, "home-p2-1-b");
    mkdirSync(join(homeB, ".codex"), { recursive: true });
    const mixedImportDoc = {
      kind: "parking-skills-profile",
      schemaVersion: 1,
      builtinSkills: ["gh", "sender-only-builtin"],
      externalSources: [],
      presets: [{ id: "friend-pack", title: "Friend Pack", skills: ["gh", "sender-only-builtin"] }],
    };

    const dryRes = importProfile({
      installMode: "copy",
      profile: mixedImportDoc,
      agents: ["codex"],
      dryRun: true,
      home: homeB,
      repoRoot,
    });
    assert.equal(dryRes.ok, true);
    assert.deepEqual(dryRes.builtinSkills, ["gh"]);
    assert.deepEqual(dryRes.skippedBuiltins, [
      { name: "sender-only-builtin", reason: "当前环境未收录此内置技能，已安全跳过" },
    ]);

    const realRes = importProfile({
      installMode: "copy",
      profile: mixedImportDoc,
      agents: ["codex"],
      dryRun: false,
      home: homeB,
      repoRoot,
    });
    assert.equal(realRes.ok, true);
    assert.deepEqual(realRes.skippedBuiltins, [
      { name: "sender-only-builtin", reason: "当前环境未收录此内置技能，已安全跳过" },
    ]);
    assert.equal(existsSync(join(homeB, ".agents", "skills", "gh", ".skill-receipt.json")), true);

    // strict: true still rejects unknown builtinSkills with 400 and zero writes
    const homeStrict = join(caseDir, "home-p2-1-strict");
    mkdirSync(join(homeStrict, ".codex"), { recursive: true });
    assert.throws(
      () =>
        importProfile({
          installMode: "copy",
          profile: mixedImportDoc,
          agents: ["codex"],
          strict: true,
          home: homeStrict,
          repoRoot,
        }),
      /未知内置技能/,
    );
    assert.equal(existsSync(join(homeStrict, ".agents", "skills")), false);

    // If 0 valid skills remain after skipping unknown builtins, importProfile still aborts with 400
    assert.throws(
      () =>
        importProfile({
          installMode: "copy",
          profile: {
            kind: "parking-skills-profile",
            schemaVersion: 1,
            builtinSkills: ["sender-only-builtin"],
            externalSources: [],
          },
          agents: ["codex"],
          home: homeStrict,
          repoRoot,
        }),
      /未收录|未知/,
    );
  });

  test("Codex R2 #2, #3, #4: blocks sk-/sk-proj- tokens in ref, backfills legacy sk.commit on partial update, and binds import preview to existing custom presets", () => {
    // 1. Legacy 0c2a6f9f sources.json entry (without per-skill sk.commit) updated partially -> export + import succeeds
    const { bareDir, workDir, commit: c1 } = createBareGitRepo(caseDir, gitHostRoot, "acme", "legacy-dual", {
      "skills/leg-a/SKILL.md": "---\nname: leg-a\ndescription: v1\n---\n# A v1\n",
      "skills/leg-b/SKILL.md": "---\nname: leg-b\ndescription: v1\n---\n# B v1\n",
    });

    addExternalSource({
      source: "acme/legacy-dual",
      ref: "main",
      agents: ["codex"],
      home: homeA,
      githubBaseUrl: gitHostRoot,
      repoRoot,
    });

    // Simulate legacy 0c2a6f9f format: strip per-skill `commit` fields from sources.json
    const legacyReg = loadExternalSourcesRegistry({ home: homeA });
    for (const src of legacyReg.sources) {
      src.skills = src.skills.map(({ commit: _dropCommit, ...rest }) => rest);
    }
    saveExternalSourcesRegistry(legacyReg, { home: homeA });

    // Advance upstream to c2 for BOTH leg-a and leg-b, then update ONLY leg-a
    writeFiles(workDir, {
      "skills/leg-a/SKILL.md": "---\nname: leg-a\ndescription: v2\n---\n# A v2\n",
      "skills/leg-b/SKILL.md": "---\nname: leg-b\ndescription: v2\n---\n# B v2\n",
    });
    git(workDir, ["add", "."]);
    git(workDir, ["commit", "-m", "v2"]);
    git(workDir, ["push", "origin", "HEAD:refs/heads/main"]);
    const c2 = git(bareDir, ["rev-parse", "refs/heads/main"]);
    assert.notEqual(c1, c2);

    updateExternalSources({
      sourceId: legacyReg.sources[0].id,
      skills: ["leg-a"],
      home: homeA,
      repoRoot,
    });

    const exportedLegacy = exportProfile({
      skills: ["leg-a", "leg-b"],
      includeCustomPresets: false,
      home: homeA,
      repoRoot,
    });
    assert.equal(exportedLegacy.profile.externalSources.length, 2, "must split leg-a (c2) and leg-b (c1)");

    const homeCleanImport = join(caseDir, "home-legacy-import");
    mkdirSync(join(homeCleanImport, ".codex"), { recursive: true });
    const importedLegacy = importProfile({
      installMode: "copy",
      profile: exportedLegacy.profile,
      agents: ["codex"],
      home: homeCleanImport,
      githubBaseUrl: gitHostRoot,
      repoRoot,
    });
    assert.equal(importedLegacy.ok, true);

    // 2. Codex R2 #2: Secret token (`sk-` + 48 'A's or `sk-proj-` + 48 'A's) stuffed into `ref` must NEVER export
    const secretRef = `sk-${"A".repeat(48)}`;
    const taintedReg = loadExternalSourcesRegistry({ home: homeA });
    taintedReg.sources[0].ref = secretRef;
    saveExternalSourcesRegistry(taintedReg, { home: homeA });
    const exportedTainted = exportProfile({
      skills: ["gh", "leg-a"],
      includeCustomPresets: false,
      home: homeA,
      repoRoot,
    });
    assert.equal(exportedTainted.json.includes(secretRef), false, "exported JSON must never contain sk- token");
    assert.throws(
      () => assertSerializedProfilePrivacy(JSON.stringify({ ref: `sk-proj-${"B".repeat(48)}` }), homeA),
      /隐私安全门|令牌/,
    );

    // 3. Codex R2 #4: Modifying an existing custom preset after dryRun preview invalidates expectedPreview (409)
    const homePresetRace = join(caseDir, "home-preset-race");
    mkdirSync(join(homePresetRace, ".codex"), { recursive: true });
    saveCustomPreset({
      id: "team-race",
      title: "Initial Title",
      blurb: "v1",
      skills: ["gh"],
      home: homePresetRace,
      repoRoot,
    });

    const raceProfile = {
      kind: "parking-skills-profile",
      schemaVersion: 1,
      builtinSkills: ["mindmap"],
      externalSources: [],
      presets: [
        {
          id: "team-race",
          title: "Imported Title",
          blurb: "imported",
          skills: ["mindmap"],
        },
      ],
    };
    const previewRes = importProfile({
      installMode: "copy",
      profile: raceProfile,
      agents: ["codex"],
      dryRun: true,
      home: homePresetRace,
      repoRoot,
    });
    assert.ok(previewRes.preview);

    // Concurrent edit to existing custom preset `team-race`
    saveCustomPreset({
      id: "team-race",
      title: "User Concurrent Title",
      blurb: "v2",
      skills: ["gh"],
      home: homePresetRace,
      repoRoot,
    });

    assert.throws(
      () =>
        importProfile({
          installMode: "copy",
          profile: raceProfile,
          agents: ["codex"],
          dryRun: false,
          expectedPreview: previewRes.preview,
          home: homePresetRace,
          repoRoot,
        }),
      (err) => err?.status === 409 && /预览已变化/.test(err.message),
    );
    const preservedPreset = listPresets({ home: homePresetRace, repoRoot }).find((p) => p.id === "team-race");
    assert.equal(preservedPreset?.title, "User Concurrent Title");
    assert.equal(existsSync(join(homePresetRace, ".agents", "skills", "mindmap")), false);

    // 4. Codex R3 #2: PKCS#8 ENCRYPTED PRIVATE KEY header blocked in assertSerializedProfilePrivacy
    assert.throws(
      () =>
        assertSerializedProfilePrivacy(
          JSON.stringify({ note: ["-----BEGIN ENCRYPTED ", "PRIVATE KEY-----"].join("") }),
          homeA,
        ),
      /隐私安全门|令牌/,
    );

    // 5. Codex R3 #3: Pre-existing mixed state (record.commit already at c2, leg-a at c2, leg-b still at c1 WITHOUT sk.commit)
    // followed by another partial update of leg-a MUST NOT stamp c2 onto leg-b; it must recover leg-b's c1 from its installed receipt!
    const mixedReg = loadExternalSourcesRegistry({ home: homeA });
    mixedReg.sources[0].ref = "main";
    mixedReg.sources[0].commit = c2;
    mixedReg.sources[0].skills = mixedReg.sources[0].skills.map((sk) =>
      sk.name === "leg-b" ? (({ commit: _omit, ...rest }) => rest)(sk) : sk,
    );
    saveExternalSourcesRegistry(mixedReg, { home: homeA });

    updateExternalSources({
      sourceId: mixedReg.sources[0].id,
      skills: ["leg-a"],
      home: homeA,
      repoRoot,
    });

    const exportedAfterMixed = exportProfile({
      skills: ["leg-a", "leg-b"],
      includeCustomPresets: false,
      home: homeA,
      repoRoot,
    });
    assert.equal(
      exportedAfterMixed.profile.externalSources.length,
      2,
      "pre-existing mixed legacy record must recover leg-b=c1 from receipt instead of mis-stamping c2",
    );
    const homeMixedImport = join(caseDir, "home-mixed-import");
    mkdirSync(join(homeMixedImport, ".codex"), { recursive: true });
    const importedAfterMixed = importProfile({
      installMode: "copy",
      profile: exportedAfterMixed.profile,
      agents: ["codex"],
      home: homeMixedImport,
      githubBaseUrl: gitHostRoot,
      repoRoot,
    });
    assert.equal(importedAfterMixed.ok, true);

    // 6. Codex R4 #2: Even when leg-b was ALREADY mis-stamped with commit=c2 while its files/receipt are c1,
    // applyPreset(dryRun: true) on a preset containing ONLY leg-b AND partial update of leg-a must heal leg-b to c1!
    const misStampedReg = loadExternalSourcesRegistry({ home: homeA });
    misStampedReg.sources[0].commit = c2;
    misStampedReg.sources[0].skills = misStampedReg.sources[0].skills.map((sk) =>
      sk.name === "leg-b" ? { ...sk, commit: c2 } : sk,
    );
    saveExternalSourcesRegistry(misStampedReg, { home: homeA });

    saveCustomPreset({
      id: "only-leg-b",
      title: "Only B",
      blurb: "preset with legacy B",
      skills: ["leg-b"],
      home: homeA,
      repoRoot,
    });
    const presetDryBeforeUpdate = applyPreset({
      installMode: "copy",
      id: "only-leg-b",
      agents: ["codex"],
      dryRun: true,
      home: homeA,
      repoRoot,
    });
    assert.equal(presetDryBeforeUpdate.ok, true);

    updateExternalSources({
      sourceId: misStampedReg.sources[0].id,
      skills: ["leg-a"],
      home: homeA,
      repoRoot,
    });
    const healedReg = loadExternalSourcesRegistry({ home: homeA });
    const healedB = healedReg.sources[0].skills.find((sk) => sk.name === "leg-b");
    assert.equal(healedB?.commit, c1, "updateExternalSources must heal and persist leg-b.commit back to c1");

    const presetDryAfterUpdate = applyPreset({
      installMode: "copy",
      id: "only-leg-b",
      agents: ["codex"],
      dryRun: true,
      home: homeA,
      repoRoot,
    });
    assert.equal(presetDryAfterUpdate.ok, true);

    // 7. Codex R5 #1: Re-corrupt leg-b.commit=c2 AND completely delete ~/.parking-agents/cache/tier1 (cold cache!)
    // -> applyPreset(dryRun: true) must NOT treat missing bareDir as "verified c2"; it must select & verify receipt c1!
    const coldReg = loadExternalSourcesRegistry({ home: homeA });
    coldReg.sources[0].commit = c2;
    coldReg.sources[0].skills = coldReg.sources[0].skills.map((sk) =>
      sk.name === "leg-b" ? { ...sk, commit: c2 } : sk,
    );
    saveExternalSourcesRegistry(coldReg, { home: homeA });
    rmSync(join(homeA, ".parking-agents", "cache", "tier1"), { recursive: true, force: true });

    const presetDryColdCache = applyPreset({
      installMode: "copy",
      id: "only-leg-b",
      agents: ["codex"],
      dryRun: true,
      home: homeA,
      repoRoot,
    });
    assert.equal(presetDryColdCache.ok, true);
  });

  test("presets.json serializes concurrent saves under .presets.lock and validates saveCustomPresetsBatch atomically", async () => {
    const home = join(sandbox, "home-presets-lock");
    mkdirSync(home, { recursive: true });
    const modUrl = new URL("../../scripts/skill-presets.mjs", import.meta.url).href;
    const workerIds = ["conc-a", "conc-b", "conc-c", "conc-d"];

    await Promise.all(
      workerIds.map(
        (id) =>
          new Promise((resolvePromise, rejectPromise) => {
            const code = `import { saveCustomPreset } from ${JSON.stringify(modUrl)};
saveCustomPreset({
  id: ${JSON.stringify(id)},
  title: ${JSON.stringify("Preset " + id)},
  skills: ["gh"],
  home: ${JSON.stringify(home)},
  repoRoot: ${JSON.stringify(repoRoot)},
});`;
            const child = spawn(process.execPath, ["--input-type=module", "-e", code], {
              windowsHide: true,
              env: { ...process.env, PARKING_AGENTS_HOME: home, HOME: home, USERPROFILE: home },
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

    const storeAfter = loadCustomPresetsStore({ home });
    assert.deepEqual(
      storeAfter.presets.map((p) => p.id).sort(),
      [...workerIds].sort(),
      "concurrent saveCustomPreset calls must serialize without losing entries",
    );
    assert.equal(
      existsSync(join(dirname(customPresetsPath(home)), ".presets.lock")),
      false,
      ".presets.lock must be cleaned up after release",
    );

    // Batch save: invalid item #2 must abort atomically without writing item #1
    assert.throws(
      () =>
        saveCustomPresetsBatch(
          [
            { id: "batch-good", title: "Good", skills: ["gh"] },
            { id: "batch-bad", title: "Bad", skills: ["definitely-nonexistent-skill-xyz"] },
          ],
          { home, repoRoot },
        ),
      (err) => err.status === 400,
    );
    assert.equal(
      loadCustomPresetsStore({ home }).presets.some((p) => p.id === "batch-good"),
      false,
      "failed batch must not write partial presets",
    );

    // Valid batch saves all items in one atomic locked write
    const batchSaved = saveCustomPresetsBatch(
      [
        { id: "batch-one", title: "Batch 1", skills: ["gh"] },
        { id: "batch-two", title: "Batch 2", skills: ["mindmap"] },
      ],
      { home, repoRoot },
    );
    assert.equal(batchSaved.length, 2);
    const finalIds = loadCustomPresetsStore({ home }).presets.map((p) => p.id);
    assert.ok(finalIds.includes("batch-one") && finalIds.includes("batch-two"));
  });

  test("findPresetById resolves built-in and custom presets directly without scanning host directories", () => {
    const home = join(sandbox, "home-find-preset-direct");
    mkdirSync(home, { recursive: true });
    saveCustomPreset({
      id: "direct-custom",
      title: "Direct Custom",
      blurb: "fast lookup",
      skills: ["gh", "mindmap"],
      installMode: "copy",
      home,
      repoRoot,
    });

    const builtIn = findPresetById("friends-starter", { home, repoRoot });
    assert.ok(builtIn);
    assert.equal(builtIn.builtin, true);
    assert.equal(builtIn.skillCount, builtIn.skills.length);

    const custom = findPresetById("direct-custom", { home, repoRoot });
    assert.ok(custom);
    assert.equal(custom.builtin, false);
    assert.equal(custom.title, "Direct Custom");
    assert.equal(custom.installMode, "copy");
    assert.deepEqual(custom.skills, ["gh", "mindmap"]);

    assert.equal(findPresetById("nonexistent-preset-id", { home, repoRoot }), null);
    assert.equal(findPresetById("", { home, repoRoot }), null);

    const exported = exportProfile({ presetIds: ["direct-custom"], home, repoRoot });
    assert.deepEqual(exported.profile.builtinSkills, ["gh", "mindmap"]);
  });
});

function fakeHomeOr(h) {
  return h;
}

