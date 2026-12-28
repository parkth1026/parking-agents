#!/usr/bin/env node
// setup-fixture.mjs — 为历史票回放重建修复前现场（独立临时仓库，不是本仓 worktree）。
// 用法（在本仓目录内）: node setup-fixture.mjs <ticket> <目标父目录>
// 输出: {"ticket","repo","baseline","reproduce"} JSON；reproduce 为复现命令的退出码与输出末尾。
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

// 每张票：修复前的父提交、现场额外布置、复现命令。
const TICKETS = {
  143: {
    baseline: "b946b5cd06e37d7ca9e3e40f6f107392c0bb4af8",
    // 原现场有多个 basename 同为 parking-agents 的 worktree；只有这样才会复现。
    repoDir: (root) => join(root, "main", "parking-agents"),
    extra: (repo, root) => ["w1", "w2"].forEach((w) => git(repo, ["worktree", "add", "-q", "--detach", join(root, w, "parking-agents")])),
    reproduce: [".agents/skills/aes-worktree-board/scripts/selftest.mjs", "orchestration", "--scenario", "storage"],
  },
  244: {
    baseline: "edd869e6bc41db4e5856dcac0d03edd8e73b3a20",
    repoDir: (root) => join(root, "parking-agents"),
    extra: () => {},
    reproduce: [".agents/skills/harness-lexicon/run-tests.mjs"],
  },
};

function fail(msg, code = 1) { console.error(msg); process.exit(code); }

function git(cwd, args, opts = {}) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", ...opts });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} 失败: ${r.stderr}`);
  return typeof r.stdout === "string" ? r.stdout.trim() : r.stdout;
}

const [ticket, parent] = process.argv.slice(2);
if (!Object.hasOwn(TICKETS, ticket ?? "") || !parent) fail(`用法: node setup-fixture.mjs <${Object.keys(TICKETS).join("|")}> <目标父目录>`, 2);
const top = spawnSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" });
if (top.status !== 0) fail("请在本仓目录内运行", 2);
const source = top.stdout.trim();

const spec = TICKETS[ticket];
const root = resolve(parent);
if (existsSync(root)) fail(`目标已存在: ${root}`, 2);

try {
  const repo = spec.repoDir(root);
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "dev"]);
  // 直接搬基线树的对象，不走 archive + 重新哈希（#244 基线 5572 个文件：50 s → 8 s）。
  const objects = spawnSync("git", ["rev-list", "--objects", `${spec.baseline}^{tree}`], { cwd: source, maxBuffer: 1 << 28 });
  const pack = spawnSync("git", ["pack-objects", "-q", "--stdout"], { cwd: source, input: objects.stdout, maxBuffer: 1 << 30 });
  git(repo, ["index-pack", "--stdin"], { input: pack.stdout, encoding: undefined });
  const tree = git(source, ["rev-parse", `${spec.baseline}^{tree}`]);
  git(repo, ["read-tree", tree]);
  const commit = git(repo, ["-c", "user.name=replay", "-c", "user.email=replay@local", "-c", "commit.gpgsign=false",
    "commit-tree", tree, "-m", `baseline ${spec.baseline.slice(0, 7)}`]);
  git(repo, ["update-ref", "refs/heads/dev", commit]);
  git(repo, ["checkout-index", "-a", "-q"]);
  spec.extra(repo, root);

  const r = spawnSync(process.execPath, spec.reproduce, { cwd: repo, encoding: "utf8", timeout: 600_000, maxBuffer: 1 << 26 });
  console.log(JSON.stringify({
    ticket, repo, baseline: spec.baseline,
    reproduce: {
      command: `node ${spec.reproduce.join(" ")}`, exit: r.status, signal: r.signal, error: r.error?.code ?? null,
      tail: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim().slice(-400),
    },
  }, null, 2));
} catch (e) {
  // 失败时整棵现场一起删掉，否则重跑会撞「目标已存在」，#143 还会留下 worktree 残留。
  rmSync(root, { recursive: true, force: true });
  fail(`重建现场失败，已清理 ${root}：${e.message}`);
}
