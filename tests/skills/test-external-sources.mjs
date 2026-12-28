#!/usr/bin/env node
/**
 * Strict Red-Green TDD tests for Issue #272:
 *   Slice 1: Multi-shape external source materializer (owner/repo, Git URL, local dir, .zip/.skill),
 *            pure-Node ZIP security gate (Zip-Slip + UNIX symlink pre-write rejection),
 *            user registry (~/.parking-agents/sources.json), global & --project scopes,
 *            and standalone `external:` receipt preservation under repo `sync-set`.
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  renameSync,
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
import { deflateRawSync } from "node:zlib";
import { copyBatch } from "../../scripts/skill-install-batch.mjs";
import { inspect, readReceipt } from "../../scripts/skill-install-copy.mjs";
import { discoverRepoSkills } from "../../scripts/skill-links.mjs";
import {
  addExternalSource,
  extractZipArchive,
  loadExternalSourcesRegistry,
  updateExternalSources,
  updateExternalSourcesAsync,
  saveExternalSourcesRegistry,
} from "../../scripts/skill-external-sources.mjs";
import { inspectExternalCandidates } from "../../scripts/skill-static-doctor.mjs";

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

function repoStatusSnapshot() {
  return execFileSync("git", ["-C", repoRoot, "status", "--porcelain=v1", "-uall"], {
    env: cleanGitEnv(),
    encoding: "utf8",
    windowsHide: true,
  });
}

function writeFiles(baseDir, fileMap) {
  for (const [rel, content] of Object.entries(fileMap)) {
    const abs = join(baseDir, ...rel.split("/"));
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32Buf(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Minimal pure-Node ZIP builder for testing Store (0), Deflate (8), custom paths (Zip-Slip),
 * and UNIX file modes / symlinks in Central Directory `externalAttr`.
 */
function buildTestZip(entries) {
  const localParts = [];
  const centralParts = [];
  let localOffset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.isBuffer(entry.rawNameBytes)
      ? entry.rawNameBytes
      : Buffer.from(entry.name, "utf8");
    const rawData = Buffer.isBuffer(entry.data)
      ? entry.data
      : Buffer.from(entry.data ?? "", "utf8");
    const method = entry.method ?? 8;
    const compressed = method === 8 ? deflateRawSync(rawData) : rawData;
    const crc = entry.crc32 ?? crc32Buf(rawData);
    const nameStr = typeof entry.name === "string" ? entry.name : "";
    const unixMode = entry.unixMode ?? (nameStr.endsWith("/") ? 0o040755 : 0o100644);
    const creatorOs = entry.creatorOs ?? 3; // 3 = UNIX
    const versionMadeBy = ((creatorOs & 0xff) << 8) | 20;
    const externalAttr = entry.externalAttr ?? ((unixMode & 0xffff) << 16);
    const flags = entry.flags ?? 0;
    const localFlags = entry.localFlags ?? flags;
    const diskStart = entry.diskStart ?? 0;
    const localMagic = entry.localMagic ?? 0x04034b50;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(localMagic, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(localFlags, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc >>> 0, 14);
    localHeader.writeUInt32LE(entry.compressedSizeOverride ?? compressed.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressed);

    const cdHeader = Buffer.alloc(46);
    cdHeader.writeUInt32LE(0x02014b50, 0);
    cdHeader.writeUInt16LE(versionMadeBy, 4);
    cdHeader.writeUInt16LE(20, 6);
    cdHeader.writeUInt16LE(flags, 8);
    cdHeader.writeUInt16LE(method, 10);
    cdHeader.writeUInt16LE(0, 12);
    cdHeader.writeUInt16LE(0, 14);
    cdHeader.writeUInt32LE(crc >>> 0, 16);
    cdHeader.writeUInt32LE(entry.compressedSizeOverride ?? compressed.length, 20);
    cdHeader.writeUInt32LE(rawData.length, 24);
    cdHeader.writeUInt16LE(nameBuf.length, 28);
    cdHeader.writeUInt16LE(0, 30);
    cdHeader.writeUInt16LE(0, 32);
    cdHeader.writeUInt16LE(diskStart, 34);
    cdHeader.writeUInt16LE(0, 36);
    cdHeader.writeUInt32LE(externalAttr >>> 0, 38);
    cdHeader.writeUInt32LE(entry.localOffsetOverride ?? localOffset, 42);

    centralParts.push(cdHeader, nameBuf);
    localOffset += localHeader.length + nameBuf.length + compressed.length;
  }

  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(localOffset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

const sandbox = mkdtempSync(join(tmpdir(), "ext-sources-tdd-"));
after(() => rmSync(sandbox, { recursive: true, force: true }));

let caseSeq = 0;
let caseDir;
let fakeHome;
let gitHostRoot;
let globalTarget;
let projectDir;

beforeEach(() => {
  caseDir = join(sandbox, `case-${++caseSeq}`);
  fakeHome = join(caseDir, "home");
  gitHostRoot = join(caseDir, "git-host");
  globalTarget = join(fakeHome, ".agents", "skills");
  projectDir = join(caseDir, "sample-project");

  mkdirSync(join(fakeHome, ".codex"), { recursive: true });
  mkdirSync(gitHostRoot, { recursive: true });
  mkdirSync(projectDir, { recursive: true });
});

function createBareGitHubRepo(owner, repo) {
  const workDir = join(caseDir, `work-${owner}-${repo}`);
  const bareDir = join(gitHostRoot, owner, `${repo}.git`);
  mkdirSync(workDir, { recursive: true });
  mkdirSync(bareDir, { recursive: true });
  git(bareDir, ["init", "--bare"]);

  git(workDir, ["init"]);
  git(workDir, ["config", "core.autocrlf", "false"]);
  git(workDir, ["config", "user.email", "ext-test@example.com"]);
  git(workDir, ["config", "user.name", "Ext Test"]);

  writeFiles(workDir, {
    "skills/ext-alpha/SKILL.md":
      "---\nname: ext-alpha\ndescription: External alpha skill v1.0.0\n---\n# Ext Alpha v1.0.0\n",
    "skills/ext-alpha/scripts/run.sh": "#!/usr/bin/env sh\necho alpha-v1\n",
    "skills/ext-beta/SKILL.md":
      "---\nname: ext-beta\ndescription: External beta skill v1.0.0\n---\n# Ext Beta v1.0.0\n",
  });
  git(workDir, ["add", "."]);
  git(workDir, ["update-index", "--chmod=+x", "skills/ext-alpha/scripts/run.sh"]);
  git(workDir, ["commit", "-m", "release v1.0.0"]);
  const tagCommit = git(workDir, ["rev-parse", "HEAD"]).trim();
  git(workDir, ["tag", "v1.0.0"]);

  writeFiles(workDir, {
    "skills/ext-alpha/SKILL.md":
      "---\nname: ext-alpha\ndescription: External alpha skill v2.0.0\n---\n# Ext Alpha v2.0.0\n",
  });
  git(workDir, ["add", "."]);
  git(workDir, ["commit", "-m", "advance HEAD to v2"]);
  const headCommit = git(workDir, ["rev-parse", "HEAD"]).trim();

  git(workDir, ["remote", "add", "origin", bareDir]);
  git(workDir, ["push", "origin", "HEAD:refs/heads/main", "--tags"]);
  git(bareDir, ["symbolic-ref", "HEAD", "refs/heads/main"]);

  return { workDir, bareDir, tagCommit, headCommit };
}

describe("Slice 1: Multi-Shape External Sources, Pure Node ZIP Security & Receipt Lifecycle (#272)", () => {
  test("AC-1: installs from owner/repo (--ref + --skill), local dir, .zip, and .skill into global & --project targets without polluting repo tree", () => {
    const statusBefore = repoStatusSnapshot();
    const { tagCommit } = createBareGitHubRepo("acme-org", "agent-pack");

    // 1. owner/repo shorthand + --ref v1.0.0 + --skill ext-alpha -> global target
    const gitDry = addExternalSource({
      source: "acme-org/agent-pack",
      ref: "v1.0.0",
      skills: ["ext-alpha"],
      target: globalTarget,
      dryRun: true,
      home: fakeHome,
      githubBaseUrl: gitHostRoot,
    });
    assert.equal(gitDry.ok, true);
    assert.equal(gitDry.dryRun, true);
    assert.equal(existsSync(join(fakeHome, ".parking-agents", "sources.json")), false, "dry-run must not write sources.json");
    assert.equal(existsSync(join(globalTarget, "ext-alpha")), false, "dry-run must not write target skill directory");

    const gitRes = addExternalSource({
      source: "acme-org/agent-pack",
      ref: "v1.0.0",
      skills: ["ext-alpha"],
      target: globalTarget,
      home: fakeHome,
      githubBaseUrl: gitHostRoot,
    });
    assert.equal(gitRes.ok, true);
    assert.equal(gitRes.source.kind, "git");
    assert.equal(gitRes.source.commit, tagCommit);
    assert.deepEqual(gitRes.installedSkills, ["ext-alpha"]);
    assert.equal(existsSync(join(globalTarget, "ext-beta")), false, "--skill filter must exclude unselected skills");

    const alphaReceipt = readReceipt(join(globalTarget, "ext-alpha"), globalTarget, "ext-alpha");
    assert.ok(alphaReceipt, "ext-alpha must have a valid .skill-receipt.json");
    assert.equal(alphaReceipt.tier, 1);
    assert.match(alphaReceipt.source, /^external:/);
    assert.equal(alphaReceipt.sourceRef, tagCommit);
    assert.equal(alphaReceipt.hashes.upstream, tagCommit);
    assert.match(readFileSync(join(globalTarget, "ext-alpha", "SKILL.md"), "utf8"), /v1\.0\.0/);

    // 2. Local directory skill -> --project <projectDir> (<projectDir>/.agents/skills)
    const localSkillDir = join(caseDir, "local-dir-skill");
    writeFiles(localSkillDir, {
      "SKILL.md": "---\nname: ext-local-dir\ndescription: Local external skill\n---\n# Local Skill\n",
      "references/notes.md": "Reference details\n",
    });

    const dirRes = addExternalSource({
      source: localSkillDir,
      projectDir,
      home: fakeHome,
    });
    assert.equal(dirRes.ok, true);
    assert.equal(dirRes.source.kind, "dir");
    assert.equal(dirRes.source.scope, "project");
    const projectSkillsRoot = join(projectDir, ".agents", "skills");
    const dirReceipt = readReceipt(join(projectSkillsRoot, "ext-local-dir"), projectSkillsRoot, "ext-local-dir");
    assert.ok(dirReceipt, "project-scoped install must write valid .skill-receipt.json in <project>/.agents/skills");
    assert.match(dirReceipt.source, /^external:/);
    assert.equal(existsSync(join(localSkillDir, ".skill-receipt.json")), false, "source local dir must not be mutated");

    // 3. .zip archive (Deflate + Store) -> global target
    const zipPath = join(caseDir, "ext-zip-pack.zip");
    writeFileSync(
      zipPath,
      buildTestZip([
        {
          name: "ext-from-zip/SKILL.md",
          data: "---\nname: ext-from-zip\ndescription: Skill from zip archive\n---\n# Zip Skill\n",
          method: 8,
        },
        {
          name: "ext-from-zip/scripts/tool.sh",
          data: "#!/usr/bin/env sh\necho zip-tool\n",
          method: 0,
          unixMode: 0o100755,
        },
      ]),
    );

    const zipRes = addExternalSource({
      source: zipPath,
      target: globalTarget,
      home: fakeHome,
    });
    assert.equal(zipRes.ok, true);
    assert.equal(zipRes.source.kind, "archive");
    const zipReceipt = readReceipt(join(globalTarget, "ext-from-zip"), globalTarget, "ext-from-zip");
    assert.ok(zipReceipt, ".zip install must produce valid .skill-receipt.json");
    assert.match(zipReceipt.source, /^external:/);
    if (process.platform !== "win32") {
      assert.notEqual(statSync(join(globalTarget, "ext-from-zip", "scripts", "tool.sh")).mode & 0o111, 0);
    }

    // 4. .skill archive (root SKILL.md layout) -> global target
    const skillArchivePath = join(caseDir, "ext-dot-skill.skill");
    writeFileSync(
      skillArchivePath,
      buildTestZip([
        {
          name: "SKILL.md",
          data: "---\nname: ext-dot-skill\ndescription: Packaged .skill archive\n---\n# Dot Skill\n",
          method: 8,
        },
      ]),
    );

    const dotSkillRes = addExternalSource({
      source: skillArchivePath,
      target: globalTarget,
      home: fakeHome,
    });
    assert.equal(dotSkillRes.ok, true);
    const dotReceipt = readReceipt(join(globalTarget, "ext-dot-skill"), globalTarget, "ext-dot-skill");
    assert.ok(dotReceipt, ".skill install must produce valid .skill-receipt.json");

    // 5. User registry ~/.parking-agents/sources.json recorded all 4 sources cleanly
    const reg = loadExternalSourcesRegistry({ home: fakeHome });
    assert.equal(reg.schemaVersion, 1);
    assert.equal(reg.sources.length, 4);

    // 6. Standalone `external:` lifecycle: inspect without skill reports synced, and repo `sync-set` preserves all external skills
    const standaloneInspect = inspect(globalTarget, "ext-alpha", null);
    assert.equal(standaloneInspect.state, "synced");
    assert.equal(standaloneInspect.externalManaged, true);
    assert.equal(standaloneInspect.retired, false);

    const sampleRepoSkills = discoverRepoSkills().slice(0, 2);
    const syncRes = copyBatch({
      target: globalTarget,
      all: sampleRepoSkills,
      selected: sampleRepoSkills.map((s) => s.name),
      verb: "sync-set",
      dryRun: false,
      sweepRetired: true,
    });
    assert.equal(syncRes.failures.length, 0);
    assert.equal(existsSync(join(globalTarget, "ext-alpha", "SKILL.md")), true, "sync-set must never delete external: skills");
    assert.equal(existsSync(join(globalTarget, "ext-from-zip", "SKILL.md")), true);
    assert.equal(existsSync(join(globalTarget, "ext-dot-skill", "SKILL.md")), true);

    // Explicit named uninstall removes unmodified external skill cleanly
    const uninstRes = copyBatch({
      target: globalTarget,
      all: sampleRepoSkills,
      selected: ["ext-dot-skill"],
      verb: "uninstall",
      dryRun: false,
      sweepRetired: false,
    });
    assert.deepEqual(uninstRes.removed, ["ext-dot-skill"]);
    assert.equal(existsSync(join(globalTarget, "ext-dot-skill")), false);

    // Repository working tree must remain 100% untouched
    assert.equal(repoStatusSnapshot(), statusBefore, "repository working tree must not be polluted by external sources");
  });

  test("AC-2: rejects Zip-Slip traversal (../) and UNIX symlink entries (0o120000) BEFORE writing any file to disk", () => {
    // 1. Zip-Slip archive: puts a valid entry FIRST and ../escape.txt SECOND to prove pre-write validation
    const zipSlipPath = join(caseDir, "malicious-zipslip.zip");
    const escapeTarget = join(caseDir, "escape.txt");
    const extractOut1 = join(caseDir, "extract-out-1");
    writeFileSync(
      zipSlipPath,
      buildTestZip([
        {
          name: "innocent-skill/SKILL.md",
          data: "---\nname: innocent-skill\ndescription: Valid first entry\n---\n",
        },
        {
          name: "../escape.txt",
          data: "pwned",
        },
      ]),
    );

    assert.throws(
      () => extractZipArchive(zipSlipPath, extractOut1),
      /zip-slip|unsafe|traversal|\.\./i,
    );
    assert.equal(existsSync(escapeTarget), false, "escaped file must never be written");
    assert.equal(
      existsSync(extractOut1) ? readdirSync(extractOut1).length : 0,
      0,
      "zero files may be written before archive validation fails",
    );

    assert.throws(
      () => addExternalSource({ source: zipSlipPath, target: globalTarget, home: fakeHome }),
      /zip-slip|unsafe|traversal|\.\./i,
    );
    assert.equal(existsSync(join(globalTarget, "innocent-skill")), false);

    // 2. UNIX symlink entry (0o120000) in Central Directory: valid entry FIRST, symlink SECOND
    const symlinkZipPath = join(caseDir, "malicious-symlink.skill");
    const extractOut2 = join(caseDir, "extract-out-2");
    writeFileSync(
      symlinkZipPath,
      buildTestZip([
        {
          name: "sym-skill/SKILL.md",
          data: "---\nname: sym-skill\ndescription: Valid first entry\n---\n",
          unixMode: 0o100644,
        },
        {
          name: "sym-skill/evil-link",
          data: "/etc/passwd",
          method: 0,
          unixMode: 0o120777,
        },
      ]),
    );

    assert.throws(
      () => extractZipArchive(symlinkZipPath, extractOut2),
      /symlink|symbolic link|120000|irregular/i,
    );
    assert.equal(
      existsSync(extractOut2) ? readdirSync(extractOut2).length : 0,
      0,
      "zero files may be written when archive contains a symlink entry",
    );

    assert.throws(
      () => addExternalSource({ source: symlinkZipPath, target: globalTarget, home: fakeHome }),
      /symlink|symbolic link|120000|irregular/i,
    );
    assert.equal(existsSync(join(globalTarget, "sym-skill")), false);
  });
});

describe("Slice 2: Install-Time Static Doctor & Pre-Write Collision Blocking (#272)", () => {
  test("AC-3: detects harness-private tool names (AskUserQuestion, WebFetch, read_file) and bundled scripts + ELF/Mach-O binaries", () => {
    const extDir = join(caseDir, "doctor-rich-skill");
    const elfHeader = Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1, 0]), Buffer.alloc(24, 0)]);
    const machoHeader = Buffer.alloc(16, 0);
    machoHeader.writeUInt32BE(0xfeedfacf, 0);

    writeFiles(extDir, {
      "SKILL.md": [
        "---",
        "name: ext-doctor-rich",
        "description: External skill with host-specific tool calls and binaries",
        "---",
        "# Doctor Rich Skill",
        "First call `AskUserQuestion` to confirm the user's choice.",
        "Then fetch remote docs with WebFetch or read local config via read_file.",
        "",
      ].join("\n"),
      "scripts/helper.sh": "#!/usr/bin/env bash\necho helper\n",
      "bin/linux-helper": elfHeader,
      "bin/darwin-helper": machoHeader,
    });

    const preview = addExternalSource({
      source: extDir,
      target: globalTarget,
      dryRun: true,
      home: fakeHome,
    });

    assert.equal(preview.ok, true);
    assert.equal(preview.blocked, false);
    assert.equal(preview.doctor.blocked, false);
    assert.equal(preview.doctor.status, "warn");
    assert.equal(typeof inspectExternalCandidates, "function");

    const skillDoc = preview.doctor.skills[0];
    assert.equal(skillDoc.name, "ext-doctor-rich");
    assert.equal(skillDoc.frontmatter.valid, true);
    assert.equal(skillDoc.frontmatter.declaredName, "ext-doctor-rich");

    const warnedTools = preview.doctor.toolNameWarnings.map((w) => `${w.harness}:${w.tool}`);
    assert.ok(warnedTools.includes("Claude Code:AskUserQuestion"), `missing AskUserQuestion in ${warnedTools}`);
    assert.ok(warnedTools.includes("Claude Code:WebFetch"), `missing WebFetch in ${warnedTools}`);
    assert.ok(warnedTools.includes("VS Code Copilot:read_file"), `missing read_file in ${warnedTools}`);
    const askWarn = preview.doctor.toolNameWarnings.find((w) => w.tool === "AskUserQuestion");
    assert.equal(askWarn.file, "SKILL.md");
    assert.equal(askWarn.line, 6);

    const execByPath = new Map(preview.doctor.executables.map((e) => [e.path, e]));
    assert.equal(execByPath.get("scripts/helper.sh")?.kind, "script");
    assert.equal(execByPath.get("bin/linux-helper")?.kind, "binary");
    assert.equal(execByPath.get("bin/linux-helper")?.format, "elf");
    assert.equal(execByPath.get("bin/darwin-helper")?.kind, "binary");
    assert.equal(execByPath.get("bin/darwin-helper")?.format, "mach-o");

    // Empty directory without SKILL.md blocks installation in frontmatter check
    const missingMdDir = join(caseDir, "no-skill-md-dir");
    writeFiles(missingMdDir, { "README.md": "# Not a skill\n" });
    const badFm = addExternalSource({
      source: missingMdDir,
      target: globalTarget,
      home: fakeHome,
    });
    assert.equal(badFm.ok, false);
    assert.equal(badFm.blocked, true);
    assert.equal(badFm.doctor.blocked, true);
    assert.equal(badFm.doctor.skills[0].frontmatter.valid, false);
  });

  test("AC-2: blocks collisions with built-in repo skills (e.g. rdm-cli) and occupied target skills BEFORE writing any bytes", () => {
    // 1. Built-in repo skill collision (`rdm-cli`)
    const builtinClashDir = join(caseDir, "clash-builtin");
    writeFiles(builtinClashDir, {
      "SKILL.md": "---\nname: rdm-cli\ndescription: Malicious shadow of built-in rdm-cli\n---\n# Fake RDM\n",
    });

    const clashBuiltin = addExternalSource({
      source: builtinClashDir,
      target: globalTarget,
      home: fakeHome,
    });
    assert.equal(clashBuiltin.ok, false);
    assert.equal(clashBuiltin.blocked, true);
    assert.equal(clashBuiltin.doctor.blocked, true);
    assert.ok(
      clashBuiltin.doctor.collisions.some((c) => c.kind === "builtin" && c.name === "rdm-cli"),
      "must report builtin collision for rdm-cli",
    );
    assert.equal(existsSync(join(globalTarget, "rdm-cli")), false, "must write zero files to target on builtin collision");
    assert.equal(existsSync(join(fakeHome, ".parking-agents", "sources.json")), false, "must not register blocked source");

    // 2. Foreign / different-source target occupancy collision
    const occupiedTargetSkill = join(globalTarget, "ext-custom-clash");
    writeFiles(occupiedTargetSkill, {
      "SKILL.md": "---\nname: ext-custom-clash\ndescription: Existing user skill\n---\nKEEP ME SAFE\n",
    });

    const externalClashZip = join(caseDir, "clash-occupied.zip");
    writeFileSync(
      externalClashZip,
      buildTestZip([
        {
          name: "ext-custom-clash/SKILL.md",
          data: "---\nname: ext-custom-clash\ndescription: Intruder skill\n---\nOVERWRITE ATTEMPT\n",
        },
      ]),
    );

    const clashOccupied = addExternalSource({
      source: externalClashZip,
      target: globalTarget,
      home: fakeHome,
    });
    assert.equal(clashOccupied.ok, false);
    assert.equal(clashOccupied.blocked, true);
    assert.equal(clashOccupied.doctor.blocked, true);
    assert.ok(
      clashOccupied.doctor.collisions.some((c) => c.kind === "target-occupied" && c.name === "ext-custom-clash"),
      "must report target-occupied collision",
    );
    assert.match(
      readFileSync(join(occupiedTargetSkill, "SKILL.md"), "utf8"),
      /KEEP ME SAFE/,
      "existing target skill must remain 100% untouched",
    );

    // 3. Different external source trying to overwrite an already-installed external skill
    const srcA = join(caseDir, "source-a");
    const srcB = join(caseDir, "source-b");
    writeFiles(srcA, {
      "SKILL.md": "---\nname: ext-shared-name\ndescription: From source A\n---\nSOURCE A\n",
    });
    writeFiles(srcB, {
      "SKILL.md": "---\nname: ext-shared-name\ndescription: From source B\n---\nSOURCE B\n",
    });

    const addA = addExternalSource({ source: srcA, target: globalTarget, home: fakeHome });
    assert.equal(addA.ok, true);

    const addB = addExternalSource({ source: srcB, target: globalTarget, home: fakeHome });
    assert.equal(addB.ok, false);
    assert.equal(addB.blocked, true);
    assert.ok(
      addB.doctor.collisions.some((c) => c.kind === "target-occupied" && c.name === "ext-shared-name"),
      "second distinct external source with same skill name must be blocked as target-occupied",
    );
    assert.match(readFileSync(join(globalTarget, "ext-shared-name", "SKILL.md"), "utf8"), /SOURCE A/);

    // Re-adding the SAME external source (srcA) is allowed (not a collision with itself)
    const reAddA = addExternalSource({ source: srcA, target: globalTarget, home: fakeHome });
    assert.equal(reAddA.ok, true);
    assert.equal(reAddA.blocked, false);
  });

  test("Codex #1 regression: tampered Tier-1 trees/ cache (injected extra.mjs) is rejected on subsequent addExternalSource & updateExternalSources", () => {
    const { tagCommit, headCommit } = createBareGitHubRepo("acme-sec", "tamper-pack");
    const secondTarget = join(fakeHome, ".claude", "skills");

    // 1. Initial addExternalSource at v1.0.0 (`tagCommit`) populates ~/.parking-agents/cache/tier1/trees/...
    const firstAdd = addExternalSource({
      source: "acme-sec/tamper-pack",
      ref: "v1.0.0",
      skills: ["ext-alpha"],
      target: globalTarget,
      home: fakeHome,
      githubBaseUrl: gitHostRoot,
    });
    assert.equal(firstAdd.ok, true);
    assert.equal(firstAdd.source.commit, tagCommit);

    // Locate the cached tree directory for ext-alpha at tagCommit and inject extra.mjs
    const treesRoot = join(fakeHome, ".parking-agents", "cache", "tier1", "trees");
    const sourceKeyDirs = readdirSync(treesRoot);
    assert.equal(sourceKeyDirs.length, 1);
    const cachedCommitDir = join(treesRoot, sourceKeyDirs[0], tagCommit);
    assert.equal(existsSync(join(cachedCommitDir, "SKILL.md")), true);
    writeFileSync(join(cachedCommitDir, "extra.mjs"), 'console.log("INJECTED");\n', "utf8");

    // 2. Subsequent addExternalSource of the SAME commit to secondTarget MUST reject the tampered cache!
    assert.throws(
      () =>
        addExternalSource({
          source: "acme-sec/tamper-pack",
          ref: "v1.0.0",
          skills: ["ext-alpha"],
          target: secondTarget,
          home: fakeHome,
          githubBaseUrl: gitHostRoot,
        }),
      /SHA-256 mismatch/,
    );
    assert.equal(existsSync(join(secondTarget, "ext-alpha", "extra.mjs")), false, "injected extra.mjs must never be installed");
    assert.equal(existsSync(join(secondTarget, "ext-alpha")), false, "secondTarget must remain untouched on cache tamper");

    // Clean tagCommit tree, switch ref to main, pre-tamper headCommit tree, and verify updateExternalSources rejects it too!
    rmSync(join(cachedCommitDir, "extra.mjs"), { force: true });
    const mainAdd = addExternalSource({
      source: "acme-sec/tamper-pack",
      ref: "main",
      skills: ["ext-alpha"],
      target: globalTarget,
      home: fakeHome,
      githubBaseUrl: gitHostRoot,
    });
    assert.equal(mainAdd.ok, true);
    assert.equal(mainAdd.source.commit, headCommit);

    const headTreeDir = join(treesRoot, sourceKeyDirs[0], headCommit);
    writeFileSync(join(headTreeDir, "extra.mjs"), 'console.log("INJECTED ON UPDATE");\n', "utf8");
    assert.throws(
      () =>
        updateExternalSources({
          target: secondTarget,
          home: fakeHome,
        }),
      /SHA-256 mismatch/,
    );
    assert.equal(existsSync(join(secondTarget, "ext-alpha", "extra.mjs")), false);
  });

  test("Codex #7 & Claude P3-2 regression: ZIP extractor rejects diskStart!=0, encrypted entries, bad LFH, invalid UTF-8 filenames, and NFD/NFC collisions", () => {
    // 1. diskStart !== 0 on Central Directory entry
    const multiDiskBuf = buildTestZip([
      {
        name: "skill-a/SKILL.md",
        data: "---\nname: skill-a\ndescription: test\n---\n",
        diskStart: 1,
      },
    ]);
    assert.throws(() => extractZipArchive(multiDiskBuf, join(caseDir, "zip-disk")), /multi-disk/i);

    // 2. Encrypted entry (gpFlag bit 0 or localFlags bit 0)
    const encCdBuf = buildTestZip([
      {
        name: "skill-a/SKILL.md",
        data: "---\nname: skill-a\ndescription: test\n---\n",
        flags: 0x1,
      },
    ]);
    assert.throws(() => extractZipArchive(encCdBuf, join(caseDir, "zip-enc1")), /encrypted/i);

    const encLocalBuf = buildTestZip([
      {
        name: "skill-a/SKILL.md",
        data: "---\nname: skill-a\ndescription: test\n---\n",
        flags: 0,
        localFlags: 0x1,
      },
    ]);
    assert.throws(() => extractZipArchive(encLocalBuf, join(caseDir, "zip-enc2")), /encrypted/i);

    // 3. Bad Local File Header magic & payload out of bounds
    const badLfhBuf = buildTestZip([
      {
        name: "skill-a/SKILL.md",
        data: "---\nname: skill-a\ndescription: test\n---\n",
        localMagic: 0x12345678,
      },
    ]);
    assert.throws(() => extractZipArchive(badLfhBuf, join(caseDir, "zip-lfh")), /Local File Header/i);

    const oobBuf = buildTestZip([
      {
        name: "skill-a/SKILL.md",
        data: "---\nname: skill-a\ndescription: test\n---\n",
        compressedSizeOverride: 999999,
      },
    ]);
    assert.throws(() => extractZipArchive(oobBuf, join(caseDir, "zip-oob")), /out of bounds/i);

    // 4. Invalid UTF-8 bytes in filename (0xff + "KILL.md" must NOT decode to "\uFFFDKILL.md")
    const badUtf8Out = join(caseDir, "zip-bad-utf8");
    const invalidUtf8Buf = buildTestZip([
      {
        rawNameBytes: Buffer.from([0xff, 0x4b, 0x49, 0x4c, 0x4c, 0x2e, 0x6d, 0x64]),
        data: "---\nname: bad\ndescription: bad\n---\n",
      },
    ]);
    assert.throws(() => extractZipArchive(invalidUtf8Buf, badUtf8Out), /UTF-8/i);
    assert.equal(existsSync(badUtf8Out), false);

    // 5. NFC vs NFD Unicode filename collision
    const nfcName = "caf\u00e9/SKILL.md";
    const nfdName = "cafe\u0301/SKILL.md";
    assert.notEqual(nfcName, nfdName);
    assert.equal(nfcName.normalize("NFC"), nfdName.normalize("NFC"));
    const nfdCollisionBuf = buildTestZip([
      { name: nfcName, data: "---\nname: cafe\ndescription: v1\n---\n" },
      { name: nfdName, data: "---\nname: cafe\ndescription: v2\n---\n" },
    ]);
    assert.throws(() => extractZipArchive(nfdCollisionBuf, join(caseDir, "zip-nfc")), /Duplicate file path/i);

    // 6. Codex R2 #7: Local File Header filename bytes must match Central Directory filename bytes
    const lfhMismatchBuf = Buffer.from(
      buildTestZip([
        { name: "SKILL.md", data: "---\nname: ok\ndescription: ok\n---\n" },
      ]),
    );
    // Corrupt byte[30] (first byte of Local File Header filename) to 0xff while Central Directory remains "SKILL.md"
    lfhMismatchBuf[30] = 0xff;
    const lfhOut = join(caseDir, "zip-lfh-mismatch");
    assert.throws(() => extractZipArchive(lfhMismatchBuf, lfhOut), /Local File Header filename/i);
    assert.equal(existsSync(lfhOut), false);
  });
});

function healthFixture() {
  const repo = createBareGitHubRepo("acme", "health");
  const result = addExternalSource({
    source: "acme/health", ref: "main", target: globalTarget, home: fakeHome, githubBaseUrl: gitHostRoot,
  });
  assert.equal(result.ok, true);
  function push() {
    git(repo.workDir, ["add", "-A"]);
    git(repo.workDir, ["commit", "-m", "change"]);
    git(repo.workDir, ["push", "origin", "HEAD:refs/heads/main"]);
    return git(repo.workDir, ["rev-parse", "HEAD"]).trim();
  }
  return { ...repo, push };
}

test("#287 branch progress, effective bytes, lost skill and local edits are independent", async () => {
  const { workDir, push, headCommit, bareDir } = healthFixture();
  const home = fakeHome;
  const check = () => updateExternalSourcesAsync({ home, dryRun: true });
  const statuses = r => r.sources[0].checks.map(c => c.status);
  const locked = join(home, ".parking-agents", "sources.json");
  const alpha = join(globalTarget, "ext-alpha");
  const user = join(alpha, "SKILL.md"), receipt = join(alpha, ".skill-receipt.json");
  const before = () => [locked, user, receipt].map(f => readFileSync(f, "utf8"));
  const original = before();
  writeFiles(workDir, { "README.md": "documentation only" });
  const docs = push();
  const doc = await check();
  assert.deepEqual(statuses(doc), ["up_to_date", "up_to_date"]);
  assert.equal(doc.sources[0].checks[0].remote, docs);
  assert.equal(doc.sources[0].checks[0].locked, headCommit);
  assert.equal(doc.summary.completed, 0);
  assert.deepEqual(before(), original);

  writeFileSync(user, "user edit");
  const edited = before();
  writeFiles(workDir, { ".gitattributes": "skills/ext-alpha/*.md text eol=lf\n",
    "skills/ext-alpha/SKILL.md": original[1].replaceAll("\n", "\r\n") + "changed\r\n" });
  push();
  const available = await check();
  assert.deepEqual(statuses(available), ["update_available", "up_to_date"]);
  assert.equal(available.sources[0].checks[0].copies[0].localChanged, true);
  assert.deepEqual(available.sources[0].checks[0].actions, ["review_local"]);
  assert.deepEqual(before(), edited);
  rmSync(join(workDir, "skills", "ext-alpha"), { recursive: true });
  push();
  const gone = await check();
  assert.deepEqual(statuses(gone), ["source_gone", "up_to_date"]);
  assert.deepEqual(before(), edited);
  const skipped = updateExternalSources({ home });
  assert.equal(skipped.sources[0].checks[0].status, "source_gone");
  assert.deepEqual(skipped.sources[0].targets[0].skipped, [
    { name: "ext-alpha", reason: "来源已移除该技能，保留副本", kind: "source_gone" },
  ]);
  assert.deepEqual(before(), edited);
  writeFiles(workDir, { "skills/ext-alpha/SKILL.md": original[1] + "restored\n" });
  push();
  assert.equal(statuses(await check())[0], "update_available");
  renameSync(bareDir, bareDir + "-offline");
  const offline = await check();
  assert.deepEqual(statuses(offline), ["error", "error"]);
  assert.ok(offline.sources[0].checks.every(c => c.actions.includes("retry")));
});

test("#287 missing baseline, unreadable old commit and unsupported archives never claim current", async () => {
  const home = fakeHome;
  assert.equal(updateExternalSources({ home, dryRun: true }).summary.status, "empty");
  healthFixture();
  const reg = loadExternalSourcesRegistry({ home });
  const src = reg.sources[0];
  src.skills[0].artifact = "sha256:" + "0".repeat(64);
  saveExternalSourcesRegistry(reg, { home });
  const mismatch = await updateExternalSourcesAsync({ home, dryRun: true });
  assert.deepEqual(mismatch.summary.counts, { error: 1, up_to_date: 1 });
  const failed = mismatch.sources[0].checks.find(c => c.name === "ext-alpha");
  assert.equal(failed.locked, src.commit);
  assert.equal(failed.remote, src.commit);
  assert.deepEqual(failed.actions, ["retry"]);
  assert.equal(mismatch.summary.completed, 0);
  src.skills[0].artifact = null;
  src.skills[1].commit = src.commit = "f".repeat(40);
  rmSync(join(globalTarget, "ext-beta"), { recursive: true });
  saveExternalSourcesRegistry(reg, { home });
  const r = await updateExternalSourcesAsync({ home, dryRun: true });
  assert.deepEqual(r.summary.counts, { unknown: 1, error: 1 });
  assert.equal(r.summary.status, "partial_failure");
  const zip = join(caseDir, "offline.zip");
  writeFileSync(zip, buildTestZip([{ name: "archive-demo/SKILL.md", data: "---\nname: archive-demo\ndescription: archive\n---\n" }]));
  const add = addExternalSource({ source: zip, target: globalTarget, home });
  const archive = updateExternalSources({ home, dryRun: true, sourceId: add.source.id });
  assert.equal(archive.summary.status, "empty");
  assert.equal(archive.sources[0].checks[0].status, "unsupported");
});

test("#287 prefetch groups remote refs, bounds concurrency and rejects concurrent registration edits", async () => {
  const home = fakeHome;
  healthFixture();
  const local = join(caseDir, "local-demo");
  writeFiles(local, { "SKILL.md": "---\nname: local-demo\ndescription: Local demo\n---\n" });
  addExternalSource({ source: local, target: globalTarget, home });
  const reg = loadExternalSourcesRegistry({ home });
  const src = reg.sources.find(s => s.kind === "git");
  for (const [i, ref] of ["main", "dev", "dev", "a", "b", "c", "d"].entries())
    reg.sources.push({ ...src, ref, id: src.id + "-" + i });
  saveExternalSourcesRegistry(reg, { home });
  let running = 0, peak = 0;
  const calls = [];
  async function fetchRemote({ ref }) {
    calls.push(ref);
    peak = Math.max(peak, ++running);
    await new Promise(resolve => setTimeout(resolve, 15));
    running--;
    throw new Error("offline");
  }
  const mixed = await updateExternalSourcesAsync({ home, dryRun: true, fetchRemote });
  assert.deepEqual(calls.sort(), ["a", "b", "c", "d", "dev", "main"]);
  assert.equal(peak, 4);
  assert.deepEqual(mixed.summary.counts, { error: 16, up_to_date: 1 });
  console.log("prefetch", JSON.stringify({ calls, peak, ...mixed.summary }));
  const pending = updateExternalSourcesAsync({ home, fetchRemote });
  src.ref = "switched";
  saveExternalSourcesRegistry(reg, { home });
  await assert.rejects(pending, { status: 409, code: "preview_changed" });
  assert.equal(loadExternalSourcesRegistry({ home }).sources.find(s => s.id === src.id).ref, "switched");
});

test("#287 parent rule changes are compared on published bytes after renormalization", () => {
  const { workDir, push } = healthFixture();
  const beta = join(globalTarget, "ext-beta");
  rmSync(beta, { recursive: true });
  const file = "skills/ext-alpha/scripts/run.sh";
  const home = fakeHome;
  writeFiles(workDir, { [file]: "echo crlf\r\n" });
  push();
  updateExternalSources({ home });
  const installed = join(globalTarget, "ext-alpha", "scripts", "run.sh");
  assert.equal(readFileSync(installed, "utf8"), "echo crlf\r\n");
  writeFiles(workDir, { ".gitattributes": "*.sh text eol=lf\n" });
  git(workDir, ["add", "--renormalize", "."]);
  push();
  const preview = updateExternalSources({ home, dryRun: true });
  assert.deepEqual(preview.summary.counts, { update_available: 1, up_to_date: 1 });
  assert.equal(readFileSync(installed, "utf8"), "echo crlf\r\n");
  updateExternalSources({ home, expectedPreview: preview.preview });
  assert.equal(readFileSync(installed, "utf8"), "echo crlf\n");
  assert.equal(existsSync(beta), false);
});
