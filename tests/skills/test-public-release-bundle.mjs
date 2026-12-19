#!/usr/bin/env node
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { extractZipArchive } from "../../scripts/skill-external-sources.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const sanitizeScript = join(repoRoot, "scripts", "check-public-sanitization.mjs");

function readZipCentralDirectoryModes(zipPath) {
  const buf = readFileSync(zipPath);
  let eocdOffset = -1;
  const minEocd = Math.max(0, buf.length - 22 - 0xffff);
  for (let pos = buf.length - 22; pos >= minEocd; pos -= 1) {
    if (buf.readUInt32LE(pos) === 0x06054b50) {
      const commentLen = buf.readUInt16LE(pos + 20);
      if (pos + 22 + commentLen === buf.length) {
        eocdOffset = pos;
        break;
      }
    }
  }
  assert.notEqual(eocdOffset, -1, "ZIP EOCD must be valid");
  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  const entries = new Map();
  let cdPos = cdOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    assert.equal(buf.readUInt32LE(cdPos), 0x02014b50);
    const versionMadeBy = buf.readUInt16LE(cdPos + 4);
    const fileNameLen = buf.readUInt16LE(cdPos + 28);
    const extraLen = buf.readUInt16LE(cdPos + 30);
    const commentLen = buf.readUInt16LE(cdPos + 32);
    const externalAttr = buf.readUInt32LE(cdPos + 38) >>> 0;
    const name = buf.subarray(cdPos + 46, cdPos + 46 + fileNameLen).toString("utf8");
    cdPos += 46 + fileNameLen + extraLen + commentLen;
    entries.set(name, {
      creatorOs: (versionMadeBy >> 8) & 0xff,
      unixMode: (externalAttr >>> 16) & 0xffff,
    });
  }
  assert.equal(cdPos, cdOffset + cdSize);
  return entries;
}

function hasNamedSubdir(baseDir, targetName) {
  for (const entry of readdirSync(baseDir, { withFileTypes: true })) {
    if (entry.name === targetName) return true;
    if (entry.isDirectory()) {
      if (hasNamedSubdir(join(baseDir, entry.name), targetName)) return true;
    }
  }
  return false;
}

function httpGet({ port, path, headers = {} }) {
  return new Promise((resolvePromise, reject) => {
    const req = httpRequest(
      {
        host: "127.0.0.1",
        port,
        path,
        method: "GET",
        headers: { host: `127.0.0.1:${port}`, ...headers },
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          resolvePromise({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

function startChildManager(extractedDir, env) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [join(extractedDir, "scripts", "skill-manager.mjs"), "--port", "0", "--no-open"], {
      cwd: extractedDir,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill();
        reject(new Error(`skill-manager.mjs timed out (>5s). stdout=${stdout}\nstderr=${stderr}`));
      }
    }, 5000);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
      const m = stdout.match(/http:\/\/127\.0\.0\.1:(\d+)\//);
      if (m && !settled) {
        settled = true;
        clearTimeout(timer);
        resolvePromise({ child, port: Number(m[1]), getLogs: () => ({ stdout, stderr }) });
      }
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("exit", (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`skill-manager.mjs exited prematurely (${code}). stdout=${stdout}\nstderr=${stderr}`));
      }
    });
  });
}

test("Slice 1: LICENSE (MIT), THIRD_PARTY_NOTICES.md, and config/public-release.json exist and satisfy schema invariants", () => {
  const licensePath = join(repoRoot, "LICENSE");
  assert.equal(existsSync(licensePath), true, "root LICENSE must exist");
  const licenseText = readFileSync(licensePath, "utf8");
  assert.match(licenseText, /MIT License/);
  assert.match(licenseText, /Copyright \(c\) 2026 parking-agents contributors/);

  const noticesPath = join(repoRoot, "THIRD_PARTY_NOTICES.md");
  assert.equal(existsSync(noticesPath), true, "root THIRD_PARTY_NOTICES.md must exist");
  const noticesText = readFileSync(noticesPath, "utf8");
  assert.match(noticesText, /AGPL-3\.0/);
  assert.match(noticesText, /guizang-ppt-skill/);
  assert.match(noticesText, /config\/public-release\.json/);

  const releaseCfgPath = join(repoRoot, "config", "public-release.json");
  assert.equal(existsSync(releaseCfgPath), true, "config/public-release.json must exist");
  const cfg = JSON.parse(readFileSync(releaseCfgPath, "utf8"));
  assert.equal(cfg.schemaVersion, 1);
  assert.equal(Array.isArray(cfg.privatePaths) && cfg.privatePaths.length > 0, true);
  assert.equal(Array.isArray(cfg.excludedCopyleftPaths), true);
  assert.ok(cfg.excludedCopyleftPaths.includes("skills/third-party/guizang-ppt-skill"));
  assert.ok(cfg.excludedCopyleftPaths.includes("third-party/upstream"));
  assert.equal(Array.isArray(cfg.privateSkillNames), true);
  for (const name of [
    "aes-glab",
    "embodied-hot-daily",
    "jenkins-log-auto-learning",
    "jenkins-pair-analyze",
    "ue-error-solver",
    "guizang-ppt-skill",
  ]) {
    assert.ok(cfg.privateSkillNames.includes(name), `privateSkillNames must include ${name}`);
  }
});

test("Slice 1: check-public-sanitization.mjs passes with 0 hits on public release scope and catches synthetic leaks + AGPL", () => {
  assert.equal(existsSync(sanitizeScript), true, "scripts/check-public-sanitization.mjs must exist");

  const repoRes = spawnSync(process.execPath, [sanitizeScript, "--json"], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  assert.equal(repoRes.status, 0, `public scope sanitization failed:\n${repoRes.stdout}\n${repoRes.stderr}`);
  const repoReport = JSON.parse(repoRes.stdout);
  assert.equal(repoReport.ok, true);
  assert.equal(repoReport.hitCount, 0);
  assert.deepEqual(repoReport.hits, []);

  const tmp = mkdtempSync(join(tmpdir(), "sanitize-gate-"));
  try {
    mkdirSync(join(tmp, "skills", "demo-leak"), { recursive: true });
    mkdirSync(join(tmp, "skills", "copyleft-demo"), { recursive: true });
    const leakDomain = ["git", "51vr", "local"].join(".");
    const leakInternal = ["https://ci", "acme", "internal"].join(".");
    const leakIp10 = ["10", "12", "34", "56"].join(".");
    const leakIp192 = ["192", "168", "1", "50"].join(".");
    const leakUserPath = ["C:", "Users", "parking", "foo"].join("\\");
    const leakRepoPath = ["G:", "GIT", "AI_WorkFlow", "demo"].join("/");

    writeFileSync(
      join(tmp, "skills", "demo-leak", "SKILL.md"),
      [
        "---",
        "name: demo-leak",
        "description: synthetic canary",
        "---",
        `Host A: ${leakDomain} and ${leakInternal}`,
        `Private IPs: ${leakIp10} and ${leakIp192}`,
        `Machine path: ${leakUserPath} and ${leakRepoPath}`,
        "Allowed RFC 5737 / RFC 2606 / SVG coords: 192.0.2.40, 198.51.100.157, 203.0.113.10, gitlab.example.com, 10.669.606.225, C:\\Users\\<user>\\app",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      join(tmp, "skills", "copyleft-demo", "LICENSE"),
      "GNU AFFERO GENERAL PUBLIC LICENSE\nVersion 3, 19 November 2007\n",
      "utf8",
    );

    const leakRes = spawnSync(process.execPath, [sanitizeScript, "--dir", tmp, "--check-license", "--json"], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    assert.equal(leakRes.status, 1, "synthetic leaks must exit with code 1");
    const leakReport = JSON.parse(leakRes.stdout);
    assert.equal(leakReport.ok, false);
    assert.ok(leakReport.hitCount >= 5, `expected >= 5 hits, got ${leakReport.hitCount}`);
    const rules = new Set(leakReport.hits.map((h) => h.rule));
    assert.equal(rules.has("internal-domain"), true);
    assert.equal(rules.has("private-ip"), true);
    assert.equal(rules.has("personal-path"), true);
    assert.equal(rules.has("copyleft-license"), true);
    assert.equal(
      leakReport.hits.some((h) => h.snippet.includes("192.0.2.40") || h.snippet.includes("10.669.606.225")),
      false,
      "RFC 5737 doc IPs and SVG non-IP decimals must not trigger false positives",
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

function assertGuideLinks(root, entries) {
  const paths = [...entries.keys()];
  const missing = [];
  for (const file of paths) {
    if (!/^(?:README|AGENTS|GLOSSARY|docs\/README|docs\/adr\/(?:README|0005-[^/]+)|docs\/software-factory\/[^/]+)\.md$/.test(file)) continue;
    const markdown = readFileSync(join(root, file), "utf8");
    for (const [, href] of markdown.matchAll(/\]\(([^\s)]+)\)/g)) {
      if (/^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(href)) continue;
      const target = posix.join(posix.dirname(file), decodeURIComponent(href.split(/[?#]/)[0]));
      if (entries.has(target) || (target.endsWith("/") && paths.some(p => p.startsWith(target)))) continue;
      missing.push(`${file} -> ${href}`);
    }
  }
  assert.deepEqual(missing, [], "Broken local links in the packaged guide or its entry points");
}

test("Slice 2 (AC-2 & AC-3): Share bundle carries 0o755 .command bits, 0 leaks/AGPL/node_modules, starts Web UI <1s without npm, and mounts private vault cleanly", async () => {
  const work = mkdtempSync(join(tmpdir(), "public-share-bundle-275-"));
  const zipPath = join(work, "parking-skills-share.zip");
  const extractedDir = join(work, "extracted");
  const fakeHome = join(work, "home");
  const privateVaultDir = join(work, "private-vault");
  mkdirSync(join(fakeHome, ".codex"), { recursive: true });
  mkdirSync(join(privateVaultDir, "aes-glab"), { recursive: true });

  let managerProc = null;
  try {
    // 1. Pack friend share bundle via `pskills pack --out <zipPath> --json`
    const packRes = spawnSync(
      process.execPath,
      [join(repoRoot, "scripts", "pskills.mjs"), "pack", "--out", zipPath, "--json"],
      { cwd: repoRoot, encoding: "utf8" },
    );
    assert.equal(packRes.status, 0, `pskills pack failed:\n${packRes.stdout}\n${packRes.stderr}`);
    const packReport = JSON.parse(packRes.stdout);
    assert.equal(packReport.ok, true);
    assert.equal(existsSync(zipPath), true);
    assert.ok(statSync(zipPath).size > 1024);

    // 2. Inspect ZIP Central Directory UNIX mode bits
    const cdModes = readZipCentralDirectoryModes(zipPath);
    for (const launcher of ["manage-skills.command", "install-skills.command", "uninstall-skills.command", "scripts/pskills.mjs"]) {
      const info = cdModes.get(launcher);
      assert.ok(info, `${launcher} must be in share bundle`);
      assert.equal(info.creatorOs, 3, `${launcher} versionMadeBy creatorOs must be UNIX (3)`);
      assert.equal(info.unixMode & 0o777, 0o755, `${launcher} must carry 0o755 mode bits`);
    }
    assert.equal(cdModes.get("LICENSE")?.unixMode & 0o777, 0o644);
    assert.equal(cdModes.has("apps/skill-manager/dist/index.html"), true);
    assert.equal(cdModes.has("apps/skill-manager/dist/.build-stamp"), true);

    // 3. Extract into clean directory and verify 0 node_modules, 0 .git, 0 AGPL, 0 private paths, valid manifest & catalog
    extractZipArchive(zipPath, extractedDir);
    assertGuideLinks(extractedDir, cdModes);
    assert.equal(hasNamedSubdir(extractedDir, "node_modules"), false, "bundle must contain 0 node_modules");
    assert.equal(hasNamedSubdir(extractedDir, ".git"), false, "bundle must contain 0 .git directories");
    assert.equal(existsSync(join(extractedDir, ".aes-workflow")), false);
    assert.equal(existsSync(join(extractedDir, ".claude", "skills")), false);
    assert.equal(existsSync(join(extractedDir, "skills", "pub", "aes-glab")), false);
    assert.equal(existsSync(join(extractedDir, "skills", "third-party", "guizang-ppt-skill")), false);
    assert.equal(existsSync(join(extractedDir, "third-party", "upstream")), false);

    const bundleSanitize = spawnSync(
      process.execPath,
      [sanitizeScript, "--dir", extractedDir, "--check-license", "--json"],
      { cwd: repoRoot, encoding: "utf8" },
    );
    assert.equal(
      bundleSanitize.status,
      0,
      `extracted bundle failed sanitization/license check:\n${bundleSanitize.stdout}\n${bundleSanitize.stderr}`,
    );
    assert.equal(JSON.parse(bundleSanitize.stdout).hitCount, 0);

    const manifestCheck = spawnSync(
      process.execPath,
      [join(extractedDir, "scripts", "build-skill-manifest.mjs"), "--check"],
      { cwd: extractedDir, encoding: "utf8" },
    );
    assert.equal(manifestCheck.status, 0, `${manifestCheck.stdout}\n${manifestCheck.stderr}`);

    const bundleCatalogText = readFileSync(join(extractedDir, "config", "catalog.json"), "utf8");
    for (const privateName of [
      "aes-glab",
      "embodied-hot-daily",
      "jenkins-log-auto-learning",
      "jenkins-pair-analyze",
      "ue-error-solver",
      "guizang-ppt-skill",
    ]) {
      assert.equal(
        bundleCatalogText.includes(`"${privateName}"`),
        false,
        `bundle catalog.json must prune private/copyleft skill ${privateName}`,
      );
    }

    // 4. Simulate ZIP mtime skew on frontend source (+10s) and launch Web UI WITHOUT npm on PATH
    const appTsx = join(extractedDir, "apps", "skill-manager", "src", "App.tsx");
    const skewedTime = new Date(Date.now() + 10_000);
    utimesSync(appTsx, skewedTime, skewedTime);

    const isolatedEnv = {
      ...process.env,
      PATH: dirname(process.execPath),
      Path: dirname(process.execPath),
      PARKING_AGENTS_HOME: fakeHome,
      PARKING_AGENTS_BACKUP_DIR: join(fakeHome, "backups"),
      CODEX_HOME: join(fakeHome, ".codex"),
      CLAUDE_CONFIG_DIR: join(fakeHome, ".claude"),
    };

    managerProc = await startChildManager(extractedDir, isolatedEnv);
    assert.equal(
      existsSync(join(extractedDir, "apps", "skill-manager", "node_modules")),
      false,
      "prebuilt share bundle must NOT run npm install or create node_modules",
    );

    const indexRes = await httpGet({ port: managerProc.port, path: "/" });
    assert.equal(indexRes.status, 200);
    const tokMatch = indexRes.body.match(/<meta name="skill-manager-token" content="([^"]+)">/);
    assert.ok(tokMatch, "served HTML must inject session token");
    const token = tokMatch[1];

    const stateBefore = JSON.parse(
      (await httpGet({ port: managerProc.port, path: "/api/state", headers: { "x-session-token": token } })).body,
    );
    assert.equal(stateBefore.repo.skills.some((s) => s.name === "aes-glab"), false);
    assert.equal(stateBefore.repo.skills.some((s) => s.name === "guizang-ppt-skill"), false);
    assert.equal(stateBefore.repo.skills.some((s) => s.name === "rdm-cli"), true);

    // 5. AC-2: Mount author private skill vault (`aes-glab`) into clean public workspace via `pskills add`
    writeFileSync(
      join(privateVaultDir, "aes-glab", "SKILL.md"),
      "---\nname: aes-glab\ndescription: Private vault GitLab skill v1\n---\n# Private GitLab v1\n",
      "utf8",
    );

    const addRes = spawnSync(
      process.execPath,
      [join(extractedDir, "scripts", "pskills.mjs"), "add", privateVaultDir, "--agents", "codex", "--json"],
      { cwd: extractedDir, env: isolatedEnv, encoding: "utf8" },
    );
    assert.equal(addRes.status, 0, `pskills add private vault failed:\n${addRes.stdout}\n${addRes.stderr}`);
    const addJson = JSON.parse(addRes.stdout);
    assert.equal(addJson.ok, true);
    assert.ok(addJson.installedSkills.includes("aes-glab"));

    const installedGlabDir = join(fakeHome, ".agents", "skills", "aes-glab");
    const receiptPath = join(installedGlabDir, ".skill-receipt.json");
    assert.equal(existsSync(receiptPath), true, "mounted private skill must be installed with .skill-receipt.json");
    const receipt = JSON.parse(readFileSync(receiptPath, "utf8"));
    assert.match(receipt.source, /^external:/);

    const statusRes = spawnSync(
      process.execPath,
      [join(extractedDir, "scripts", "pskills.mjs"), "status", "--json"],
      { cwd: extractedDir, env: isolatedEnv, encoding: "utf8" },
    );
    assert.equal(statusRes.status, 0, statusRes.stderr);
    const statusJson = JSON.parse(statusRes.stdout);
    assert.ok(statusJson.externalSources.some((s) => s.skills.some((sk) => sk.name === "aes-glab")));
    const sharedLoc = statusJson.locations.find((l) => l.locationIds.includes("shared"));
    assert.ok(sharedLoc?.copies.some((c) => c.name === "aes-glab" && c.state === "synced"));

    const stateAfterMount = JSON.parse(
      (await httpGet({ port: managerProc.port, path: "/api/state", headers: { "x-session-token": token } })).body,
    );
    assert.ok(
      stateAfterMount.externalSources.some((s) =>
        s.installations?.some((inst) => inst.skillName === "aes-glab" && inst.state === "synced"),
      ),
      "Web UI /api/state must surface mounted private vault skill as synced",
    );

    // 6. Modify private skill in vault and verify `pskills update` updates installed copy cleanly
    writeFileSync(
      join(privateVaultDir, "aes-glab", "SKILL.md"),
      "---\nname: aes-glab\ndescription: Private vault GitLab skill v2\n---\n# Private GitLab v2 UPDATED\n",
      "utf8",
    );
    const updRes = spawnSync(
      process.execPath,
      [join(extractedDir, "scripts", "pskills.mjs"), "update", "--json"],
      { cwd: extractedDir, env: isolatedEnv, encoding: "utf8" },
    );
    assert.equal(updRes.status, 0, `pskills update private vault failed:\n${updRes.stdout}\n${updRes.stderr}`);
    const updJson = JSON.parse(updRes.stdout);
    assert.equal(updJson.ok, true);
    assert.match(readFileSync(join(installedGlabDir, "SKILL.md"), "utf8"), /v2 UPDATED/);
  } finally {
    if (managerProc?.child && !managerProc.child.killed) {
      managerProc.child.kill();
      await new Promise((r) => managerProc.child.once("exit", r));
    }
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("Slice 2: package.json, .version-bump.json, README.md quickstart, .githooks/pre-commit, and .github/workflows/ci.yml contracts", () => {
  const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
  assert.equal(
    pkg.description,
    "Cross-platform AI coding agent skill workstation & curated skill library: transactional receipt-backed copy installer, multi-source manager (pskills CLI & local Web workbench), presets, and shareable profiles.",
  );
  assert.deepEqual(pkg.keywords, [
    "ai-agents",
    "skills",
    "skill-manager",
    "claude-code",
    "codex",
    "cursor",
    "pi-package",
    "cross-platform",
  ]);
  assert.match(pkg.scripts["test:skill-manager"], /skill-manager\.mjs --build-only/);
  assert.equal(pkg.scripts["check:sanitization"], "node scripts/check-public-sanitization.mjs");
  assert.equal(pkg.scripts["build:share-bundle"], "node scripts/build-share-bundle.mjs");
  assert.match(pkg.scripts.test, /check:sanitization/);

  const vb = JSON.parse(readFileSync(join(repoRoot, ".version-bump.json"), "utf8"));
  assert.ok(vb.audit.exclude.includes("apps/skill-manager/dist"));

  const readme = readFileSync(join(repoRoot, "README.md"), "utf8");
  assert.match(readme, /30 秒快速上手 \/ 30-Second Quickstart/);
  assert.match(readme, /friends-starter/);
  assert.match(readme, /## 跨平台是怎么做到的/);
  assert.match(readme, /## Skills（`skills\/` 单树）/);

  const preCommit = readFileSync(join(repoRoot, ".githooks", "pre-commit"), "utf8");
  assert.match(preCommit, /check-public-sanitization\.mjs/);

  const ciPath = join(repoRoot, ".github", "workflows", "ci.yml");
  assert.equal(existsSync(ciPath), true, ".github/workflows/ci.yml must exist");
  const ciText = readFileSync(ciPath, "utf8");
  assert.match(ciText, /windows-latest/);
  assert.match(ciText, /macos-latest/);
  assert.match(ciText, /node-version:\s*["']?22["']?/);
  assert.match(ciText, /test-public-release-bundle\.mjs/);
});

test("Codex #5 regression: check-public-sanitization.mjs --staged scans Git index blobs (preserving GIT_INDEX_FILE) even when working tree is clean", () => {
  const preCommit = readFileSync(join(repoRoot, ".githooks", "pre-commit"), "utf8");
  assert.match(preCommit, /check-public-sanitization\.mjs\s+--staged/);
  for (const line of preCommit.split(/\r?\n/)) {
    if (line.includes("check-public-sanitization.mjs")) {
      assert.equal(
        line.includes("unset"),
        false,
        "pre-commit must preserve GIT_INDEX_FILE when running check-public-sanitization.mjs --staged",
      );
    }
  }

  const tmpRepo = mkdtempSync(join(tmpdir(), "sanitize-staged-codex5-"));
  try {
    const git = (args, extraEnv = {}) =>
      spawnSync("git", args, {
        cwd: tmpRepo,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...extraEnv },
        encoding: "utf8",
        windowsHide: true,
      });
    assert.equal(git(["init"]).status, 0);
    assert.equal(git(["config", "core.autocrlf", "false"]).status, 0);
    assert.equal(git(["config", "user.email", "codex5@example.com"]).status, 0);
    assert.equal(git(["config", "user.name", "Codex 5"]).status, 0);

    mkdirSync(join(tmpRepo, "config"), { recursive: true });
    writeFileSync(
      join(tmpRepo, "config", "public-release.json"),
      readFileSync(join(repoRoot, "config", "public-release.json"), "utf8"),
    );
    mkdirSync(join(tmpRepo, "skills", "pub", "demo"), { recursive: true });
    const skillMd = join(tmpRepo, "skills", "pub", "demo", "SKILL.md");
    writeFileSync(skillMd, "---\nname: demo\ndescription: clean\n---\n# Clean base\n");
    assert.equal(git(["add", "."]).status, 0);
    assert.equal(git(["commit", "-m", "base"]).status, 0);

    // Stage an internal URL, then overwrite working-tree file with clean text WITHOUT staging!
    const internalUrl = ["https://project", "internal"].join(".");
    writeFileSync(skillMd, `---\nname: demo\ndescription: leak\n---\nLeak: ${internalUrl}\n`);
    assert.equal(git(["add", "skills/pub/demo/SKILL.md"]).status, 0);
    writeFileSync(skillMd, "---\nname: demo\ndescription: clean\n---\n# Working tree looks clean!\n");

    const stagedRes = spawnSync(process.execPath, [sanitizeScript, "--staged", "--json"], {
      cwd: tmpRepo,
      encoding: "utf8",
    });
    assert.equal(stagedRes.status, 1, `expected --staged exit 1:\n${stagedRes.stdout}\n${stagedRes.stderr}`);
    const stagedReport = JSON.parse(stagedRes.stdout);
    assert.equal(stagedReport.ok, false);
    assert.equal(stagedReport.mode, "staged");
    assert.ok(stagedReport.hits.some((h) => h.rule === "internal-domain" && h.file === "skills/pub/demo/SKILL.md"));

    // Reset default index clean, then stage leak ONLY in a custom GIT_INDEX_FILE
    assert.equal(git(["reset", "HEAD"]).status, 0);
    const altIndex = join(tmpRepo, ".git", "alt-index");
    writeFileSync(altIndex, readFileSync(join(tmpRepo, ".git", "index")));
    writeFileSync(skillMd, `---\nname: demo\n---\nAlt index leak: ${internalUrl}\n`);
    assert.equal(git(["add", "skills/pub/demo/SKILL.md"], { GIT_INDEX_FILE: altIndex }).status, 0);
    writeFileSync(skillMd, "---\nname: demo\n---\n# Working tree clean again\n");

    const altRes = spawnSync(process.execPath, [sanitizeScript, "--staged", "--json"], {
      cwd: tmpRepo,
      env: { ...process.env, GIT_INDEX_FILE: altIndex },
      encoding: "utf8",
    });
    assert.equal(altRes.status, 1, "custom GIT_INDEX_FILE staged blob must be scanned");
    assert.equal(JSON.parse(altRes.stdout).ok, false);
  } finally {
    rmSync(tmpRepo, { recursive: true, force: true });
  }
});

test("Codex #6 + Claude P2-2 + Codex #8 regression: .git-less sanitization fallback, credential/token scanning across skills/third-party, and no mtime .build-stamp backfill", () => {
  // 1. Codex #8: scripts/skill-manager.mjs must not backfill .build-stamp via mtime comparison
  const managerSrc = readFileSync(join(repoRoot, "scripts", "skill-manager.mjs"), "utf8");
  assert.equal(
    managerSrc.includes("sourcesAt <= builtAt"),
    false,
    "skill-manager.mjs must only write .build-stamp immediately after npm run build",
  );

  // 2. Credential/token scanning across skills/third-party + .git-less repo fallback
  const noGitRepo = mkdtempSync(join(tmpdir(), "sanitize-nogit-p2-2-"));
  try {
    mkdirSync(join(noGitRepo, "config"), { recursive: true });
    writeFileSync(
      join(noGitRepo, "config", "public-release.json"),
      readFileSync(join(repoRoot, "config", "public-release.json"), "utf8"),
    );
    mkdirSync(join(noGitRepo, "skills", "pub", "clean-demo"), { recursive: true });
    writeFileSync(
      join(noGitRepo, "skills", "pub", "clean-demo", "SKILL.md"),
      "---\nname: clean-demo\ndescription: clean\n---\n# Clean\n",
    );

    // Without .git, running check-public-sanitization.mjs in noGitRepo must walk filesystem and pass
    const cleanNoGit = spawnSync(process.execPath, [sanitizeScript, "--repo-root", noGitRepo, "--json"], {
      cwd: noGitRepo,
      encoding: "utf8",
    });
    assert.equal(cleanNoGit.status, 0, `${cleanNoGit.stdout}\n${cleanNoGit.stderr}`);
    assert.equal(JSON.parse(cleanNoGit.stdout).ok, true);

    // Inject tokens & unapproved private IP inside skills/third-party/leaky-pack/SKILL.md
    const tpDir = join(noGitRepo, "skills", "third-party", "leaky-pack");
    mkdirSync(tpDir, { recursive: true });
    const tokGhp = ["ghp", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"].join("_");
    const tokPat = ["github_pat", "11AABBCC0123456789abcdefghij0123456789"].join("_");
    const tokGl = ["glpat", "AbCdEfGhIjKlMnOpQrStUv12"].join("-");
    const tokSk = ["sk", "1234567890abcdefghijklmnopqrstuvwxyzABCD"].join("-");
    const tokAws = ["AKIA", "IOSFODNN7EXAMPLE"].join("");
    const tokKey = ["-----BEGIN OPENSSH ", "PRIVATE KEY-----"].join("");
    const tokBasic = ["https://deploy", "s3cr3tPass@github.com/org/repo.git"].join(":");
    const badIp = ["10", "88", "77", "66"].join(".");
    writeFileSync(
      join(tpDir, "SKILL.md"),
      [
        "---",
        "name: leaky-pack",
        "description: third party leak test",
        "---",
        tokGhp,
        tokPat,
        tokGl,
        tokSk,
        tokAws,
        tokKey,
        tokBasic,
        `LAN host: ${badIp}`,
      ].join("\n"),
    );

    for (const extraArgs of [
      ["--repo-root", noGitRepo, "--scope", "all", "--json"],
      ["--repo-root", noGitRepo, "--scope", "public", "--json"],
      ["--dir", noGitRepo, "--json"],
    ]) {
      const res = spawnSync(process.execPath, [sanitizeScript, ...extraArgs], {
        cwd: noGitRepo,
        encoding: "utf8",
      });
      assert.equal(res.status, 1, `expected exit 1 for ${extraArgs.join(" ")}:\n${res.stdout}`);
      const rep = JSON.parse(res.stdout);
      assert.equal(rep.ok, false);
      assert.ok(rep.hitCount >= 8, `expected >= 8 hits in skills/third-party, got ${rep.hitCount}`);
    }
  } finally {
    rmSync(noGitRepo, { recursive: true, force: true });
  }
});

function packFrom(cwd, out, envRoot) {
  const env = { ...process.env, npm_config_offline: "true" };
  if (envRoot) env.PARKING_AGENTS_REPO_ROOT = envRoot;
  else delete env.PARKING_AGENTS_REPO_ROOT;
  const args = ["scripts/pskills.mjs", "pack", "--out", out, "--json"];
  const result = spawnSync(process.execPath, args, { cwd, env, encoding: "utf8", windowsHide: true });
  assert.ifError(result.error);
  assert.ok(result.stdout.trim(), result.stderr);
  return { status: result.status, report: JSON.parse(result.stdout) };
}

function fileHash(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function unpackForComparison(zip, dest) {
  const entries = extractZipArchive(zip, dest);
  return new Map(entries.map(({ path }) => [path, fileHash(join(dest, path))]));
}

test("#275 pack reads only HEAD and freshly built assets, and both exports pass npm test", async (t) => {
  const work = mkdtempSync(join(tmpdir(), "slice4-e2e-npm-test-"));
  const tmpRepo = join(work, "git-checkout");
  const archiveExportDir = join(work, "git-archive-export");
  const bundleZip = join(work, "share.zip");
  const bundleExtractedDir = join(work, "bundle-extracted");
  const fakeHomeBundle = join(work, "fake-home-bundle");
  const fakeHomeArchive = join(work, "fake-home-archive");

  try {
    mkdirSync(tmpRepo, { recursive: true });
    mkdirSync(archiveExportDir, { recursive: true });
    mkdirSync(fakeHomeBundle, { recursive: true });
    mkdirSync(fakeHomeArchive, { recursive: true });

    // Populate tmpRepo from tracked files in repoRoot (using HEAD bytes for dirty AGENTS.md / .agents/skills/parking-mode)
    const lsOut = spawnSync("git", ["--no-optional-locks", "ls-files", "-s", "-z"], {
      cwd: repoRoot,
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
    });
    assert.equal(lsOut.status, 0);
    const execRelPaths = [];
    for (const rec of lsOut.stdout.split("\0")) {
      if (!rec) continue;
      const tab = rec.indexOf("\t");
      if (tab === -1) continue;
      const mode = rec.slice(0, tab).trim().split(/\s+/)[0];
      if (mode === "120000" || mode === "160000") continue;
      const rel = rec.slice(tab + 1);
      if (mode === "100755") execRelPaths.push(rel);
      const dest = join(tmpRepo, ...rel.split("/"));
      mkdirSync(dirname(dest), { recursive: true });
      if (rel === "AGENTS.md" || rel.startsWith(".agents/skills/parking-mode/")) {
        const headBlob = spawnSync("git", ["--no-optional-locks", "cat-file", "blob", `HEAD:${rel}`], {
          cwd: repoRoot,
          maxBuffer: 16 * 1024 * 1024,
        });
        writeFileSync(dest, headBlob.stdout);
      } else {
        const srcPath = join(repoRoot, ...rel.split("/"));
        if (existsSync(srcPath) && statSync(srcPath).isFile()) {
          writeFileSync(dest, readFileSync(srcPath));
        }
      }
    }

    const git = (args) =>
      spawnSync("git", args, {
        cwd: tmpRepo,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
        encoding: "utf8",
        windowsHide: true,
      });
    assert.equal(git(["init"]).status, 0);
    assert.equal(git(["config", "core.autocrlf", "false"]).status, 0);
    assert.equal(git(["config", "user.email", "slice4@example.com"]).status, 0);
    assert.equal(git(["config", "user.name", "Slice 4"]).status, 0);
    assert.equal(git(["add", "."]).status, 0);
    if (execRelPaths.length > 0) {
      assert.equal(git(["update-index", "--chmod=+x", "--", ...execRelPaths]).status, 0);
    }
    assert.equal(git(["commit", "-m", "clean HEAD snapshot"]).status, 0);

    const exported = git(["checkout-index", "--all", `--prefix=${archiveExportDir.replaceAll("\\", "/")}/`]);
    assert.equal(exported.status, 0, exported.stderr);
    assert.equal(existsSync(join(archiveExportDir, ".git")), false);

    const app = "apps/skill-manager";
    const dist = `${app}/dist`;
    const modules = join(tmpRepo, app, "node_modules");
    const localModules = join(repoRoot, app, "node_modules");
    const lock = join(localModules, ".package-lock.json");
    const lockBefore = fileHash(lock);
    const pack = (dest) => {
      const { status, report } = packFrom(tmpRepo, bundleZip);
      assert.equal(status, 0, report.error);
      assert.equal(report.ok, true);
      return unpackForComparison(bundleZip, dest);
    };
    const rejectPack = (cwd, reason, envRoot) => {
      const prior = fileHash(bundleZip);
      const { status, report } = packFrom(cwd, bundleZip, envRoot);
      assert.equal(status, 1, `pack must reject ${cwd} (${reason})`);
      assert.equal(report.ok, false);
      assert.match(report.error, reason);
      assert.equal(fileHash(bundleZip), prior, "Failed pack replaced an existing ZIP");
    };

    symlinkSync(localModules, modules, process.platform === "win32" ? "junction" : "dir");
    try {
      const clean = pack(bundleExtractedDir);
      assert.equal(clean.get("AGENTS.md"), fileHash(join(archiveExportDir, "AGENTS.md")));
      cpSync(join(bundleExtractedDir, dist), join(archiveExportDir, dist), { recursive: true });
      cpSync(join(bundleExtractedDir, dist), join(tmpRepo, dist), { recursive: true });
      const index = join(tmpRepo, dist, "index.html");
      const extra = join(tmpRepo, dist, "local-build-note.txt");
      const config = join(tmpRepo, app, "vite.config.ts");
      appendFileSync(join(tmpRepo, "AGENTS.md"), "\nUNCOMMITTED_DIRTY_CANARY\n");
      appendFileSync(index, "\n<!-- local edit -->\n");
      writeFileSync(extra, "untracked");
      const dirtyIndex = fileHash(index);
      await t.test("unchanged source stamp cannot admit a local file or modified HTML", () => {
        const dirty = pack(join(work, "dirty"));
        assert.equal(dirty.has(`${dist}/local-build-note.txt`), false, "Local dist file entered the ZIP");
        assert.equal(dirty.get(`${dist}/index.html`), clean.get(`${dist}/index.html`));
        assert.deepEqual(dirty, clean);
        assert.equal(fileHash(index), dirtyIndex);
        assert.equal(readFileSync(extra, "utf8"), "untracked");
      });
      await t.test("uncommitted Vite config is never executed and clean bytes are reproducible", () => {
        appendFileSync(config, '\nthrow new Error("local config ran");\n');
        assert.deepEqual(pack(join(work, "dirty-source")), clean);
        assert.equal(fileHash(index), dirtyIndex);
        unlinkSync(extra);
        cpSync(join(bundleExtractedDir, dist, "index.html"), index);
        cpSync(join(archiveExportDir, app, "vite.config.ts"), config);
        cpSync(join(archiveExportDir, "AGENTS.md"), join(tmpRepo, "AGENTS.md"));
        assert.deepEqual(pack(join(work, "restored")), clean);
        assert.equal(fileHash(lock), lockBefore);
      });
    } finally {
      unlinkSync(modules);
    }

    await t.test("pack rejects missing or inconsistent dependencies without installing", () => {
      const hint = /npm --prefix apps\/skill-manager ci/;
      rejectPack(tmpRepo, hint);
      assert.equal(existsSync(modules), false);
      mkdirSync(modules);
      rejectPack(tmpRepo, hint);
      for (const field of ["version", "integrity"]) {
        const installed = JSON.parse(readFileSync(lock, "utf8"));
        installed.packages["node_modules/vite"][field] = "changed";
        writeFileSync(join(modules, ".package-lock.json"), JSON.stringify(installed));
        rejectPack(tmpRepo, /node_modules\/vite.*npm --prefix apps\/skill-manager ci/);
      }
    });

    await t.test("pack rejects exports, including inside another repository and before the first commit", () => {
      rejectPack(archiveExportDir, /Git/i);
      const draft = join(archiveExportDir, "private-draft.txt");
      const evidence = join(archiveExportDir, ".audit", "local-evidence.txt");
      mkdirSync(dirname(evidence), { recursive: true });
      writeFileSync(draft, "local draft");
      writeFileSync(evidence, "local evidence");
      rejectPack(archiveExportDir, /Git/i);
      unlinkSync(draft);
      unlinkSync(evidence);
      rejectPack(archiveExportDir, /Git/i);
      const nested = join(tmpRepo, "unpacked");
      cpSync(archiveExportDir, nested, { recursive: true });
      rejectPack(nested, /Git/i, repoRoot);
      assert.equal(git(["init", nested]).status, 0);
      rejectPack(nested, /Git|HEAD/i);
    });

    const runNpmTestAsync = (cwd, homeDir) =>
      new Promise((resolvePromise, reject) => {
        const env = {
          ...process.env,
          PARKING_AGENTS_HOME: homeDir,
          PARKING_AGENTS_BACKUP_DIR: join(homeDir, "backups"),
          USERPROFILE: homeDir,
          HOME: homeDir,
        };
        delete env.NODE_TEST_CONTEXT;
        const cmd = process.platform === "win32" ? process.env.ComSpec || "cmd.exe" : "npm";
        const args = process.platform === "win32" ? ["/d", "/s", "/c", "npm test"] : ["test"];
        const child = spawn(cmd, args, {
          cwd,
          env,
          stdio: ["ignore", "pipe", "pipe"],
          shell: false,
          windowsHide: true,
        });
        const outChunks = [];
        const errChunks = [];
        child.stdout.on("data", (c) => outChunks.push(c));
        child.stderr.on("data", (c) => errChunks.push(c));
        child.on("error", reject);
        child.on("close", (status) => {
          resolvePromise({
            status,
            stdout: Buffer.concat(outChunks).toString("utf8"),
            stderr: Buffer.concat(errChunks).toString("utf8"),
          });
        });
      });

    await t.test("npm test inside both the extracted bundle and the Git-less export", async () => {
      const [bundle, archive] = await Promise.all([
        runNpmTestAsync(bundleExtractedDir, fakeHomeBundle),
        runNpmTestAsync(archiveExportDir, fakeHomeArchive),
      ]);
      assert.equal(bundle.status, 0, `npm test failed inside extracted bundle:\n${bundle.stdout}\n${bundle.stderr}`);
      assert.equal(archive.status, 0, `npm test failed inside Git-less export:\n${archive.stdout}\n${archive.stderr}`);
    });
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("Codex R2 #5, #8, new-risk: catches staged leading-space filenames, catches sk-proj- tokens in skills/third-party, and redacts matched secrets in output", () => {
  const tmpGit = mkdtempSync(join(tmpdir(), "sanitize-r2-"));
  try {
    spawnSync("git", ["init"], { cwd: tmpGit, stdio: "ignore" });
    spawnSync("git", ["config", "user.email", "t@example.com"], { cwd: tmpGit, stdio: "ignore" });
    spawnSync("git", ["config", "user.name", "T"], { cwd: tmpGit, stdio: "ignore" });
    mkdirSync(join(tmpGit, "config"), { recursive: true });
    writeFileSync(
      join(tmpGit, "config", "public-release.json"),
      readFileSync(join(repoRoot, "config", "public-release.json"), "utf8"),
    );

    // 1. Filename with leading space " note.txt" containing ghp_ token staged in index
    const rawGhp = `ghp_${"A".repeat(36)}`;
    writeFileSync(join(tmpGit, " note.txt"), `token: ${rawGhp}\n`, "utf8");
    spawnSync("git", ["add", "--", " note.txt"], { cwd: tmpGit, stdio: "ignore" });
    // Overwrite working-tree file with clean content so ONLY staged index holds the secret
    writeFileSync(join(tmpGit, " note.txt"), "clean working tree\n", "utf8");

    const stagedRes = spawnSync(process.execPath, [sanitizeScript, "--staged", "--json"], {
      cwd: tmpGit,
      encoding: "utf8",
    });
    assert.equal(stagedRes.status, 1, `expected exit 1 on staged leading-space file:\n${stagedRes.stdout}`);
    assert.equal(stagedRes.stdout.includes(rawGhp), false, "JSON output must NEVER echo raw secret");
    const stagedHuman = spawnSync(process.execPath, [sanitizeScript, "--staged"], {
      cwd: tmpGit,
      encoding: "utf8",
    });
    assert.equal(stagedHuman.status, 1);
    assert.equal(stagedHuman.stderr.includes(rawGhp), false, "stderr output must NEVER echo raw secret");
    assert.equal(stagedHuman.stdout.includes(rawGhp), false, "stdout output must NEVER echo raw secret");

    // 2. sk-proj- + 90 chars inside skills/third-party/sub/SKILL.md caught in both --scope all and --dir
    const rawSkProj = `sk-proj-${"A".repeat(90)}`;
    mkdirSync(join(tmpGit, "skills", "third-party", "sub"), { recursive: true });
    writeFileSync(join(tmpGit, "skills", "third-party", "sub", "SKILL.md"), `key=${rawSkProj}\n`, "utf8");
    spawnSync("git", ["add", "--", "skills/third-party/sub/SKILL.md"], { cwd: tmpGit, stdio: "ignore" });

    for (const args of [
      ["--repo-root", tmpGit, "--scope", "all", "--json"],
      ["--dir", tmpGit, "--json"],
    ]) {
      const r = spawnSync(process.execPath, [sanitizeScript, ...args], {
        cwd: tmpGit,
        encoding: "utf8",
      });
      assert.equal(r.status, 1, `expected exit 1 for ${args.join(" ")}:\n${r.stdout}`);
      assert.equal(r.stdout.includes(rawSkProj), false, "JSON output must redact sk-proj- secret");
      const parsed = JSON.parse(r.stdout);
      assert.ok(parsed.hits.some((h) => h.file === "skills/third-party/sub/SKILL.md" && h.rule === "credential-token"));
    }

    // 3. Codex R3 #2 & #8: ENCRYPTED PRIVATE KEY detection + full URL userinfo secret masking + copyleft-license snippet masking
    const urlUserSecret = `sk-proj-${"B".repeat(48)}`;
    const encKeyHeader = ["-----BEGIN ENCRYPTED ", "PRIVATE KEY-----"].join("");
    writeFileSync(
      join(tmpGit, "skills", "third-party", "sub", "SKILL.md"),
      [
        "---",
        "name: sub",
        "description: test",
        "---",
        `AGPL-3.0 ${urlUserSecret}`,
        [`https://${urlUserSecret}`, "x@example.org/repo.git"].join(":"),
        encKeyHeader,
      ].join("\n"),
      "utf8",
    );
    const r3Json = spawnSync(process.execPath, [sanitizeScript, "--dir", tmpGit, "--check-license", "--json"], {
      cwd: tmpGit,
      encoding: "utf8",
    });
    assert.equal(r3Json.status, 1);
    assert.equal(r3Json.stdout.includes(urlUserSecret), false, "URL username secret & copyleft snippet must be redacted");
    assert.equal(r3Json.stdout.includes(encKeyHeader), false, "ENCRYPTED PRIVATE KEY header must be redacted");
    const r3Human = spawnSync(process.execPath, [sanitizeScript, "--dir", tmpGit, "--check-license"], {
      cwd: tmpGit,
      encoding: "utf8",
    });
    assert.equal(r3Human.status, 1);
    assert.equal(r3Human.stderr.includes(urlUserSecret), false, "human stderr must redact secret even on copyleft-license line");

    // 4. Codex R4 #3: Basic-auth URL with single quote or special chars in username slot
    const quotedUserPw = "TESTPASSWORD_CANARY_99";
    writeFileSync(
      join(tmpGit, "skills", "third-party", "sub", "SKILL.md"),
      `---\nname: sub\ndescription: test\n---\n${["https://o'brien", `${quotedUserPw}@example.org`].join(":")}\n`,
      "utf8",
    );
    const r4Json = spawnSync(process.execPath, [sanitizeScript, "--dir", tmpGit, "--json"], {
      cwd: tmpGit,
      encoding: "utf8",
    });
    assert.equal(r4Json.status, 1);
    assert.equal(r4Json.stdout.includes(quotedUserPw), false, "JSON match & snippet must redact password even when username has single quote");
    const r4Human = spawnSync(process.execPath, [sanitizeScript, "--dir", tmpGit], {
      cwd: tmpGit,
      encoding: "utf8",
    });
    assert.equal(r4Human.status, 1);
    assert.equal(r4Human.stderr.includes(quotedUserPw), false, "stderr must redact password even when username has single quote");

    // 5. Codex R5 #2: Password matching overlapping rules (internal-domain or private-ip inside URL password slot)
    // must NEVER leak in internal-domain.match or private-ip.match in --json output!
    const domainAsPw = ["git", "example", "internal"].join(".");
    const ipAsPw = ["10", "88", "99", "123"].join(".");
    writeFileSync(
      join(tmpGit, "skills", "third-party", "sub", "SKILL.md"),
      [
        "---",
        "name: sub",
        "description: test",
        "---",
        ["https://o'brien", `${domainAsPw}@example.org`].join(":"),
        ["https://o'brien", `${ipAsPw}@example.org`].join(":"),
      ].join("\n"),
      "utf8",
    );
    const r5Json = spawnSync(process.execPath, [sanitizeScript, "--dir", tmpGit, "--json"], {
      cwd: tmpGit,
      encoding: "utf8",
    });
    assert.equal(r5Json.status, 1);
    assert.equal(r5Json.stdout.includes(domainAsPw), false, "overlapping internal-domain.match must NOT leak URL password");
    assert.equal(r5Json.stdout.includes(ipAsPw), false, "overlapping private-ip.match must NOT leak URL password");
  } finally {
    rmSync(tmpGit, { recursive: true, force: true });
  }
});
