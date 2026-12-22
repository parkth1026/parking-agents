#!/usr/bin/env node
/**
 * 技能登记防呆行为测试：catalog 归属校验、register-skill、check-skill-registration
 * 暂存区门禁，以及 build-skill-manifest 对未跟踪技能目录的 WARN。
 *
 * 全部使用 os.tmpdir() 下的临时 Git 仓库，不触碰当前仓库。
 * Run: node --test tests/skills/test-skill-registration.mjs
 */

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { findUntrackedSkillDirs } from "../../scripts/build-skill-manifest.mjs";
import {
  discoverStagedSkills,
  registerSkill,
  validateCatalogAssignments,
} from "../../scripts/skill-registration.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const registerCli = join(repoRoot, "scripts", "register-skill.mjs");
const checkCli = join(repoRoot, "scripts", "check-skill-registration.mjs");
const manifestScript = join(repoRoot, "scripts", "build-skill-manifest.mjs");

function gitEnv(extra = {}) {
  const env = { ...process.env };
  for (const key of ["GIT_DIR", "GIT_COMMON_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX"]) {
    delete env[key];
  }
  return { ...env, ...extra };
}

function writeTree(root, files) {
  for (const [rel, text] of Object.entries(files)) {
    const p = join(root, ...rel.split("/"));
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, text, "utf8");
  }
}

function readJson(root, rel) {
  return JSON.parse(readFileSync(join(root, ...rel.split("/")), "utf8"));
}

function runGit(root, args, extraEnv = {}) {
  const res = spawnSync("git", args, {
    cwd: root,
    env: gitEnv(extraEnv),
    encoding: "utf8",
    windowsHide: true,
  });
  assert.equal(res.status, 0, res.stderr || res.stdout);
  return res.stdout;
}

function baseCatalog() {
  return {
    schemaVersion: 1,
    suites: [{ id: "core", title: "Core", blurb: "core suite", skills: ["alpha"] }],
    categories: [
      { id: "tools", title: "Tools", blurb: "tools category", skills: ["beta"] },
      { id: "extra", title: "Extra", blurb: "extra category", skills: [] },
    ],
    recommended: { suiteIds: ["core"], singleNames: ["beta"] },
  };
}

function makeRepo(t) {
  const root = mkdtempSync(join(tmpdir(), "skill-registration-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeTree(root, {
    "skills/pub/alpha/SKILL.md": "---\nname: alpha\ndescription: alpha demo\n---\nalpha\n",
    "skills/pub/beta/SKILL.md": "---\nname: beta\ndescription: beta demo\n---\nbeta\n",
    "config/catalog.json": `${JSON.stringify(baseCatalog(), null, 2)}\n`,
    "config/skill-manifest.json": `${JSON.stringify(
      {
        "skills/pub/alpha": ["SKILL.md"],
        "skills/pub/beta": ["SKILL.md"],
      },
      null,
      2,
    )}\n`,
  });
  runGit(root, ["init", "-q"]);
  runGit(root, ["config", "user.email", "test@example.com"]);
  runGit(root, ["config", "user.name", "Test User"]);
  runGit(root, ["config", "core.autocrlf", "false"]);
  runGit(root, ["config", "commit.gpgsign", "false"]);
  runGit(root, ["add", "-A"]);
  runGit(root, ["commit", "-q", "-m", "init"]);
  return root;
}

function runCli(script, args, opts = {}) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: opts.cwd ?? repoRoot,
    env: gitEnv(opts.env),
    encoding: "utf8",
    windowsHide: true,
  });
}

test("validateCatalogAssignments: 报出缺失归属、重复归属与悬空引用，生命周期分类不强制、第三方技能强制", () => {
  const skills = [
    { name: "alpha", dir: "skills/pub/alpha", category: "pub" },
    { name: "beta", dir: "skills/pub/beta", category: "pub" },
    { name: "vendor", dir: "skills/third-party/acme/vendor", category: "third-party" },
    { name: "old", dir: "skills/deprecated/old", category: "deprecated" },
    { name: "wip", dir: "skills/in-progress/wip", category: "in-progress" },
  ];
  const catalog = {
    suites: [{ id: "core", skills: ["alpha", "ghost"] }],
    categories: [{ id: "tools", skills: ["alpha"] }],
  };
  const problems = validateCatalogAssignments(catalog, skills);
  assert.ok(problems.some((p) => p.includes("不存在的技能") && p.includes("ghost")));
  assert.ok(problems.some((p) => p.includes("重复归属") && p.includes("alpha")));
  assert.ok(problems.some((p) => p.includes("未归入") && p.includes("beta")));
  assert.ok(problems.some((p) => p.includes("未归入") && p.includes("vendor")));
  assert.equal(
    problems.some((p) => p.includes("old") || p.includes("wip")),
    false,
  );
});

test("check-skill-registration: 汇总 catalog 缺失归属、重复归属、悬空引用并输出修复命令与分类 ids", (t) => {
  const root = makeRepo(t);
  const valid = runCli(checkCli, ["--root", root]);
  assert.equal(valid.status, 0, `${valid.stdout}\n${valid.stderr}`);

  const catalog = readJson(root, "config/catalog.json");
  catalog.suites[0].skills = ["alpha", "ghost"];
  catalog.categories[0].skills = ["alpha"];
  writeTree(root, { "config/catalog.json": `${JSON.stringify(catalog, null, 2)}\n` });

  const res = runCli(checkCli, ["--root", root]);
  assert.equal(res.status, 1);
  const out = `${res.stdout}\n${res.stderr}`;
  assert.match(out, /ghost/);
  assert.match(out, /重复归属/);
  assert.match(out, /beta/);
  assert.match(out, /node scripts\/register-skill\.mjs beta --category <分类id>/);
  assert.match(out, /实际 category ids: tools, extra/);
  assert.match(out, /实际 suite ids: core/);
});

test("registerSkill: 未跟踪新技能写入 catalog 与 manifest，二次运行幂等，未知目标与已归属其他目标报错", (t) => {
  const root = makeRepo(t);
  writeTree(root, {
    "skills/pub/gamma/SKILL.md": "---\nname: gamma\ndescription: gamma demo\n---\ngamma\n",
    "skills/pub/gamma/references/guide.md": "guide\n",
    "skills/pub/gamma/scripts/tool.mjs": "export {};\n",
  });

  const first = registerSkill({ root, name: "gamma", category: "extra" });
  assert.equal(first.assignment.type, "category");
  assert.equal(first.assignment.id, "extra");
  assert.equal(first.added, true);
  assert.equal(first.fileCount, 3);

  const catalog = readJson(root, "config/catalog.json");
  assert.deepEqual(catalog.categories.find((c) => c.id === "extra").skills, ["gamma"]);
  const manifest = readJson(root, "config/skill-manifest.json");
  assert.deepEqual(manifest["skills/pub/gamma"], [
    "SKILL.md",
    "references/guide.md",
    "scripts/tool.mjs",
  ]);
  assert.deepEqual(Object.keys(manifest), [
    "skills/pub/alpha",
    "skills/pub/beta",
    "skills/pub/gamma",
  ]);

  const catalogRaw = readFileSync(join(root, "config", "catalog.json"), "utf8");
  const manifestRaw = readFileSync(join(root, "config", "skill-manifest.json"), "utf8");
  const second = registerSkill({ root, name: "gamma", category: "extra" });
  assert.equal(second.added, false);
  assert.deepEqual(
    readJson(root, "config/catalog.json").categories.find((c) => c.id === "extra").skills,
    ["gamma"],
  );
  assert.equal(readFileSync(join(root, "config", "catalog.json"), "utf8"), catalogRaw);
  assert.equal(readFileSync(join(root, "config", "skill-manifest.json"), "utf8"), manifestRaw);

  assert.throws(
    () => registerSkill({ root, name: "gamma", suite: "core" }),
    /已归属 category:extra，不能重复归属 suite:core/,
  );
  assert.throws(
    () => registerSkill({ root, name: "alpha", category: "tools" }),
    /已归属 suite:core，不能重复归属 category:tools/,
  );
  assert.throws(() => registerSkill({ root, name: "gamma", category: "nope" }), /未知分类: nope/);
  assert.throws(() => registerSkill({ root, name: "gamma", suite: "nope" }), /未知套装: nope/);
  assert.throws(
    () => registerSkill({ root, name: "missing", category: "extra" }),
    /未在 skills\/ 中发现技能: missing/,
  );
  assert.throws(
    () => registerSkill({ root, name: "gamma", category: "extra", suite: "core" }),
    /只能指定 --category 或 --suite 之一/,
  );
});

test("registerSkill: Git 忽略的文件不写入 manifest，暂存技能目录后工作区与暂存区门禁都通过", (t) => {
  const root = makeRepo(t);
  writeTree(root, {
    "skills/pub/gamma/SKILL.md": "---\nname: gamma\ndescription: gamma demo\n---\ngamma\n",
    "skills/pub/gamma/.gitignore": "node_modules/\ndist/\n",
    "skills/pub/gamma/references/guide.md": "guide\n",
    "skills/pub/gamma/node_modules/vendor/index.js": "module.exports = {};\n",
    "skills/pub/gamma/dist/page.html": "<!doctype html>\n",
  });

  const res = registerSkill({ root, name: "gamma", category: "extra" });
  assert.deepEqual(res.files, [".gitignore", "SKILL.md", "references/guide.md"]);
  assert.equal(res.fileCount, 3);
  assert.deepEqual(readJson(root, "config/skill-manifest.json")["skills/pub/gamma"], res.files);

  runGit(root, ["add", "skills/pub/gamma", "config/catalog.json", "config/skill-manifest.json"]);
  const staged = runCli(checkCli, ["--staged", "--root", root]);
  assert.equal(staged.status, 0, `${staged.stdout}\n${staged.stderr}`);
  const work = runCli(checkCli, ["--root", root]);
  assert.equal(work.status, 0, `${work.stdout}\n${work.stderr}`);
});

test("register-skill CLI: --suite 可用、打印下一步暂存命令、参数错误退出 2", (t) => {
  const root = makeRepo(t);
  writeTree(root, { "skills/pub/delta/SKILL.md": "---\nname: delta\n---\ndelta\n" });

  const res = runCli(registerCli, ["delta", "--suite", "core", "--root", root]);
  assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
  assert.match(res.stdout, /已归属到套装: core/);
  assert.match(res.stdout, /manifest 条目文件数: 1/);
  assert.match(
    res.stdout,
    /git add skills\/pub\/delta config\/catalog\.json config\/skill-manifest\.json/,
  );
  assert.deepEqual(readJson(root, "config/catalog.json").suites[0].skills, ["alpha", "delta"]);
  assert.deepEqual(readJson(root, "config/skill-manifest.json")["skills/pub/delta"], ["SKILL.md"]);

  const help = runCli(registerCli, ["--help"]);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--category/);
  assert.match(help.stdout, /--suite/);

  assert.equal(runCli(registerCli, ["delta", "--root", root]).status, 2);
  assert.equal(
    runCli(registerCli, ["delta", "--category", "extra", "--suite", "core", "--root", root]).status,
    2,
  );
});

test("check-skill-registration --staged: 暂存新技能未登记失败，登记并暂存三处后通过，manifest 过期/缺少失败，尊重 GIT_INDEX_FILE", (t) => {
  const root = makeRepo(t);
  writeTree(root, {
    "skills/pub/epsilon/SKILL.md": "---\nname: epsilon\n---\nepsilon\n",
    "skills/pub/epsilon/notes.md": "notes\n",
  });
  runGit(root, ["add", "skills/pub/epsilon"]);

  const before = runCli(checkCli, ["--staged", "--root", root]);
  assert.equal(before.status, 1);
  const beforeOut = `${before.stdout}\n${before.stderr}`;
  assert.match(beforeOut, /epsilon/);
  assert.match(beforeOut, /node scripts\/register-skill\.mjs epsilon --category <分类id>/);
  assert.match(beforeOut, /实际 category ids: tools, extra/);
  assert.match(beforeOut, /build-skill-manifest\.mjs --write/);

  registerSkill({ root, name: "epsilon", category: "extra" });
  runGit(root, ["add", "skills/pub/epsilon", "config/catalog.json", "config/skill-manifest.json"]);
  const pass = runCli(checkCli, ["--staged", "--root", root]);
  assert.equal(pass.status, 0, `${pass.stdout}\n${pass.stderr}`);

  writeTree(root, { "skills/pub/epsilon/more.md": "more\n" });
  runGit(root, ["add", "skills/pub/epsilon/more.md"]);
  const stale = runCli(checkCli, ["--staged", "--root", root]);
  assert.equal(stale.status, 1);
  const staleOut = `${stale.stdout}\n${stale.stderr}`;
  assert.match(staleOut, /config\/skill-manifest\.json/);
  assert.match(staleOut, /build-skill-manifest\.mjs --write/);
  assert.match(staleOut, /git add config\/skill-manifest\.json/);

  runGit(root, ["rm", "--cached", "-q", "config/skill-manifest.json"]);
  const missing = runCli(checkCli, ["--staged", "--root", root]);
  assert.equal(missing.status, 1);
  const missingOut = `${missing.stdout}\n${missing.stderr}`;
  assert.match(missingOut, /暂存区缺少 config\/skill-manifest\.json/);
  assert.match(missingOut, /build-skill-manifest\.mjs --write/);

  // 临时 GIT_INDEX_FILE 指向干净的 HEAD 索引，应通过而不是读取主索引
  const altIndex = join(root, "alt.index");
  runGit(root, ["read-tree", "HEAD"], { GIT_INDEX_FILE: altIndex });
  const alt = runCli(checkCli, ["--staged", "--root", root], {
    env: { GIT_INDEX_FILE: altIndex },
  });
  assert.equal(alt.status, 0, `${alt.stdout}\n${alt.stderr}`);
});

test("discoverStagedSkills: 支持 .install-name、遇 SKILL.md 停止递归、跳过隐藏目录并读取暂存区内容", (t) => {
  const root = makeRepo(t);
  writeTree(root, {
    "skills/pub/alpha/nested/SKILL.md": "nested\n",
    "skills/pub/alias-dir/.install-name": "aliased\n",
    "skills/pub/alias-dir/SKILL.md": "---\nname: aliased\n---\naliased\n",
    "skills/pub/.hidden/ghost/SKILL.md": "---\nname: ghost\n---\nghost\n",
  });
  runGit(root, ["add", "skills"]);
  runGit(root, ["commit", "-q", "-m", "add alias and fixtures"]);

  let skills = discoverStagedSkills(root);
  assert.deepEqual(
    skills.map((s) => s.name).sort(),
    ["aliased", "alpha", "beta"],
  );
  const aliased = skills.find((s) => s.name === "aliased");
  assert.equal(aliased.dir, "skills/pub/alias-dir");
  assert.equal(aliased.category, "pub");

  // 工作区修改 .install-name 但未暂存时，仍解析暂存区内容
  writeTree(root, { "skills/pub/alias-dir/.install-name": "broken\n" });
  skills = discoverStagedSkills(root);
  assert.ok(skills.some((s) => s.name === "aliased"));

  // 暂存别名与 SKILL.md declared name 不一致时报错
  writeTree(root, {
    "skills/pub/bad-alias/.install-name": "expected-name\n",
    "skills/pub/bad-alias/SKILL.md": "---\nname: other\n---\nother\n",
  });
  runGit(root, ["add", "skills/pub/bad-alias"]);
  assert.throws(() => discoverStagedSkills(root), /Installation alias does not match SKILL\.md/);
});

test("build-skill-manifest --write: 对未跟踪技能目录输出 WARN，findUntrackedSkillDirs 排除 third-party 与隐藏目录", (t) => {
  const root = makeRepo(t);
  writeTree(root, {
    "skills/pub/untracked-new/SKILL.md": "---\nname: untracked-new\n---\nnew\n",
    "skills/third-party/acme/vendor/SKILL.md": "---\nname: vendor\n---\nvendor\n",
    "skills/pub/.hidden/ghost/SKILL.md": "---\nname: ghost\n---\nghost\n",
  });

  const untracked = findUntrackedSkillDirs(root, readJson(root, "config/skill-manifest.json"));
  assert.deepEqual(untracked, ["skills/pub/untracked-new"]);

  const moduleUrl = pathToFileURL(manifestScript).href;
  const res = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { writeSkillManifest } from ${JSON.stringify(moduleUrl)}; writeSkillManifest(${JSON.stringify(root)});`,
    ],
    {
      cwd: root,
      env: gitEnv(),
      encoding: "utf8",
      windowsHide: true,
    },
  );
  assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
  assert.match(res.stderr, /WARN/);
  assert.match(res.stderr, /skills\/pub\/untracked-new/);
  assert.match(res.stderr, /register-skill|git add/);

  const written = readJson(root, "config/skill-manifest.json");
  assert.equal(Object.hasOwn(written, "skills/pub/untracked-new"), false);
  assert.deepEqual(Object.keys(written), ["skills/pub/alpha", "skills/pub/beta"]);
});
