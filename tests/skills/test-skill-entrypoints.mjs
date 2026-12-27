#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { collectSkillScripts, findEntrypointOffenders } from "../../scripts/check-skill-entrypoints.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const checkerScript = join(repoRoot, "scripts", "check-skill-entrypoints.mjs");
const quickValidateScript = join(repoRoot, "skills", "workflow", "parking-skill-creator", "scripts", "quick-validate.mjs");
const linkType = process.platform === "win32" ? "junction" : "dir";

const GOOD_REALPATH_SYNC = [
  'import { realpathSync } from "node:fs";',
  'import { fileURLToPath, pathToFileURL } from "node:url";',
  'if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === pathToFileURL(realpathSync(fileURLToPath(import.meta.url))).href) {',
  '  console.log("ok");',
  "}",
  "",
].join("\n");

const GOOD_HELPER_REALPATH = [
  'const realPath = (p) => p;',
  'if (process.argv[1] && realPath(process.argv[1]) === realPath(import.meta.url)) {',
  '  console.log("ok");',
  "}",
  "",
].join("\n");

const BAD_ENTRYPOINT = [
  'import { resolve } from "node:path";',
  'import { pathToFileURL } from "node:url";',
  'if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {',
  '  console.log("bad");',
  "}",
  "",
].join("\n");

function makeTempDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeFiles(base, files) {
  for (const [rel, content] of Object.entries(files)) {
    const full = join(base, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
}

function runNode(script, args, opts = {}) {
  return spawnSync(process.execPath, [script, ...args], {
    encoding: "utf8",
    windowsHide: true,
    ...opts,
  });
}

test("repo scan passes for realpathSync/realPath and skips deprecated, third-party, fixtures*, node_modules, dist", (t) => {
  const root = makeTempDir(t, "ep-repo-clean-");
  writeFiles(root, {
    "skills/pub/clean/scripts/a.mjs": GOOD_REALPATH_SYNC,
    "skills/pub/clean/scripts/b.js": GOOD_HELPER_REALPATH,
    ".agents/skills/incubating/scripts/c.mjs": GOOD_REALPATH_SYNC,
    "skills/deprecated/old/scripts/bad.mjs": BAD_ENTRYPOINT,
    "skills/third-party/vendor/scripts/bad.mjs": BAD_ENTRYPOINT,
    "skills/pub/clean/fixtures/bad.mjs": BAD_ENTRYPOINT,
    "skills/pub/clean/fixtures-extra/bad.js": BAD_ENTRYPOINT,
    "skills/pub/clean/node_modules/pkg/bad.js": BAD_ENTRYPOINT,
    "skills/pub/clean/dist/bad.mjs": BAD_ENTRYPOINT,
    ".agents/skills/incubating/fixtures/bad.mjs": BAD_ENTRYPOINT,
    ".agents/skills/incubating/node_modules/pkg/bad.js": BAD_ENTRYPOINT,
    ".agents/skills/incubating/dist/bad.mjs": BAD_ENTRYPOINT,
  });

  assert.deepEqual(collectSkillScripts(root), [
    ".agents/skills/incubating/scripts/c.mjs",
    "skills/pub/clean/scripts/a.mjs",
    "skills/pub/clean/scripts/b.js",
  ]);
  assert.deepEqual(findEntrypointOffenders(root), []);

  const res = runNode(checkerScript, ["--root", root]);
  assert.equal(res.status, 0, res.stderr + res.stdout);
  assert.match(res.stdout, /共扫描 3 个脚本，0 处违规/);
});

test("repo scan catches offenders in both skills/ and .agents/skills/ with file and line", (t) => {
  const root = makeTempDir(t, "ep-repo-bad-");
  writeFiles(root, {
    "skills/pub/demo/scripts/bad.mjs": BAD_ENTRYPOINT,
    ".agents/skills/draft/scripts/bad.js": BAD_ENTRYPOINT,
  });

  const offenders = findEntrypointOffenders(root);
  assert.equal(offenders.length, 2);
  assert.deepEqual(
    offenders.map((o) => `${o.file}:${o.line}`),
    [".agents/skills/draft/scripts/bad.js:3", "skills/pub/demo/scripts/bad.mjs:3"],
  );

  const res = runNode(checkerScript, ["--root", root]);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /skills\/pub\/demo\/scripts\/bad\.mjs:3/);
  assert.match(res.stderr, /\.agents\/skills\/draft\/scripts\/bad\.js:3/);
});

test("--paths scans only the requested files and reports pass/fail", (t) => {
  const root = makeTempDir(t, "ep-paths-");
  writeFiles(root, {
    "skills/pub/a/good.mjs": GOOD_REALPATH_SYNC,
    "skills/pub/a/bad.mjs": BAD_ENTRYPOINT,
  });

  const okRes = runNode(checkerScript, ["--root", root, "--paths", "skills/pub/a/good.mjs"]);
  assert.equal(okRes.status, 0, okRes.stderr + okRes.stdout);

  const badRes = runNode(checkerScript, ["--root", root, "--paths", "skills/pub/a/good.mjs", "skills/pub/a/bad.mjs"]);
  assert.equal(badRes.status, 1);
  assert.match(badRes.stderr, /skills\/pub\/a\/bad\.mjs:3/);
  assert.doesNotMatch(badRes.stderr, /good\.mjs/);
});

test("--dir scans a single skill directory and skips fixtures*, node_modules, dist", (t) => {
  const skillDir = makeTempDir(t, "ep-dir-");
  writeFiles(skillDir, {
    "scripts/ok.mjs": GOOD_REALPATH_SYNC,
    "fixtures/bad.mjs": BAD_ENTRYPOINT,
    "node_modules/x/bad.js": BAD_ENTRYPOINT,
    "dist/bad.mjs": BAD_ENTRYPOINT,
  });

  const okRes = runNode(checkerScript, ["--dir", skillDir]);
  assert.equal(okRes.status, 0, okRes.stderr + okRes.stdout);

  writeFiles(skillDir, { "scripts/broken.js": BAD_ENTRYPOINT });
  const badRes = runNode(checkerScript, ["--dir", skillDir]);
  assert.equal(badRes.status, 1);
  assert.match(badRes.stderr, /scripts\/broken\.js:3/);
});

test("CLI exits 2 on invalid arguments", () => {
  for (const args of [
    ["--unknown"],
    ["--paths"],
    ["--dir"],
    ["--paths", "a.mjs", "--dir", "."],
    ["--dir", join(tmpdir(), "definitely-nonexistent-skill-dir-xyz")],
  ]) {
    const res = runNode(checkerScript, args);
    assert.equal(res.status, 2, `expected exit 2 for ${args.join(" ")}, got ${res.status}`);
  }
});

test("check-skill-entrypoints.mjs itself runs when invoked through a directory junction/symlink", (t) => {
  const box = makeTempDir(t, "ep-self-link-");
  const linkScripts = join(box, "linked-scripts");
  symlinkSync(join(repoRoot, "scripts"), linkScripts, linkType);

  const res = runNode(join(linkScripts, "check-skill-entrypoints.mjs"), ["--help"]);
  assert.equal(res.status, 0, res.stderr + res.stdout);
  assert.match(res.stdout, /用法:/);
});

test("quick-validate.mjs enforces entrypoint realpathSync check standalone and skips fixtures*", (t) => {
  const skillDir = makeTempDir(t, "qv-ep-");
  writeFiles(skillDir, {
    "SKILL.md": "---\nname: demo-ep\ndescription: demo-ep / 测试技能\n---\n# demo-ep\n",
    "scripts/ok.mjs": GOOD_REALPATH_SYNC,
    "fixtures/ignored.mjs": BAD_ENTRYPOINT,
  });

  const passRes = runNode(quickValidateScript, [skillDir]);
  assert.equal(passRes.status, 0, passRes.stdout + passRes.stderr);

  writeFiles(skillDir, { "scripts/bad.mjs": BAD_ENTRYPOINT });
  const failRes = runNode(quickValidateScript, [skillDir]);
  assert.equal(failRes.status, 1, failRes.stdout + failRes.stderr);
  assert.match(failRes.stdout, /realpathSync/);
  assert.match(failRes.stdout, /scripts\/bad\.mjs:3/);
});

test("quick-validate.mjs runs repo sanitization gate when skillDir is inside a repo with check-public-sanitization.mjs", (t) => {
  const fakeRepo = makeTempDir(t, "qv-san-repo-");
  mkdirSync(join(fakeRepo, "scripts"), { recursive: true });
  mkdirSync(join(fakeRepo, "config"), { recursive: true });
  copyFileSync(join(repoRoot, "scripts", "check-public-sanitization.mjs"), join(fakeRepo, "scripts", "check-public-sanitization.mjs"));
  writeFileSync(
    join(fakeRepo, "config", "public-release.json"),
    JSON.stringify({ schemaVersion: 1, privatePaths: [], excludedCopyleftPaths: [], privateSkillNames: [] }),
    "utf8",
  );

  const skillDir = join(fakeRepo, "skills", "pub", "san-demo");
  writeFiles(skillDir, {
    "SKILL.md": "---\nname: san-demo\ndescription: san-demo / 脱敏测试技能\n---\n# san-demo\n",
  });

  const cleanRes = runNode(quickValidateScript, [skillDir]);
  assert.equal(cleanRes.status, 0, cleanRes.stdout + cleanRes.stderr);

  const syntheticIp = ["192", "168", "99", "42"].join(".");
  writeFiles(skillDir, {
    "references/note.md": `Internal endpoint: ${syntheticIp}\n`,
  });
  const dirtyRes = runNode(quickValidateScript, [skillDir]);
  assert.equal(dirtyRes.status, 1, dirtyRes.stdout + dirtyRes.stderr);
  assert.match(dirtyRes.stdout, /公开树脱敏违规/);
  assert.match(dirtyRes.stdout, /private-ip/);
});
