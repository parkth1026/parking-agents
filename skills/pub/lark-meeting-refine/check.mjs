#!/usr/bin/env node
// check.mjs — lark-meeting-refine 的一条命令的门：改过技能之后、提交之前跑一次（仓库的 pre-commit 钩子会自动调用）。
// 用法（任意工作目录）: node check.mjs [--fast]
//   1. 语法：根目录与 scripts/ 下每个 .mjs 逐个 node --check；extras/asr-python 下每个 .py 逐个 py_compile。
//   2. 回归门三道：scripts/verify-fixture.mjs（纪要正文转换）、scripts/verify-asr-fixture.mjs（模式 B 纠错脚本）、
//      extras/asr-python/selftest.py（切片比对、缓存规划、报告与回声判定的纯函数）。
//   3. 技能结构：parking-skill-creator 的 quick-validate.mjs。找不到该脚本时跳过并说明。
//   Python 用域文件 asr.python（同音扫描的用例要 pypinyin 与 jieba）；没有域文件时用 PATH 里的 python。
//   --fast：只做第 1 步（几秒），给只改了文档的提交用。
// 退出码: 0 全过 / 1 有失败 / 2 用法错
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const FAST = process.argv.includes("--fast");
if (process.argv.slice(2).some((a) => a !== "--fast")) { console.log("用法: node check.mjs [--fast]"); process.exit(2); }

const walk = (dir, ext, out = []) => {
  if (!existsSync(dir)) return out;
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    if (d.name === "node_modules" || d.name.startsWith(".")) continue;
    const p = join(dir, d.name);
    if (d.isDirectory()) walk(p, ext, out); else if (d.name.endsWith(ext)) out.push(p);
  }
  return out;
};
const python = () => {
  try {
    const p = JSON.parse(readFileSync(join(homedir(), ".config", "parking-agents", "lark-meeting-refine.json"), "utf8"))?.asr?.python;
    if (p && existsSync(p)) return p;
  } catch { /* 域文件不存在或不是合法 JSON：用 PATH 里的 python */ }
  return "python";
};
const run = (cmd, args) => spawnSync(cmd, args, { cwd: ROOT, encoding: "utf8", windowsHide: true });
const lines = (r) => (r.stdout + r.stderr).trim().split("\n").filter(Boolean);
let failed = 0;
const started = Date.now();

// 1. 语法
const mjs = [...readdirSync(ROOT).filter((f) => f.endsWith(".mjs")).map((f) => join(ROOT, f)), ...walk(join(ROOT, "scripts"), ".mjs")];
const py = walk(join(ROOT, "extras", "asr-python"), ".py");
const pyExe = python();
// Python 是可选依赖（extras/asr-python）：本机没有时跳过并说明，不算失败
const pyOk = !spawnSync(pyExe, ["--version"], { encoding: "utf8", windowsHide: true }).error;
const broken = [
  ...mjs.filter((f) => run(process.execPath, ["--check", f]).status !== 0),
  ...(pyOk ? py.filter((f) => run(pyExe, ["-I", "-X", "utf8", "-m", "py_compile", f]).status !== 0) : []),
];
if (broken.length) failed++;
console.log(broken.length ? `FAIL 语法：${broken.map((f) => relative(ROOT, f)).join("、")}` : `ok   语法：${mjs.length} 个 .mjs${pyOk ? `、${py.length} 个 .py` : "（本机没有 python，.py 与 selftest.py 跳过）"} 全部通过`);

// 2. 回归门三道（只显示汇总行；失败时附最后 15 行）
if (!FAST) for (const [name, cmd, args] of [
  ["verify-fixture.mjs", process.execPath, ["scripts/verify-fixture.mjs"]],
  ["verify-asr-fixture.mjs", process.execPath, ["scripts/verify-asr-fixture.mjs"]],
  ["selftest.py", pyOk ? pyExe : null, ["-I", "-X", "utf8", join("extras", "asr-python", "selftest.py")]],
]) {
  if (!cmd) { console.log(`跳过  ${name}  本机没有 python`); continue; }
  const t = Date.now();
  const r = run(cmd, args);
  const out = lines(r);
  const ok = r.status === 0;
  if (!ok) failed++;
  const okN = out.filter((l) => l.startsWith("ok [")).length;
  console.log(`${ok ? "ok  " : "FAIL"}  ${name}  ${((Date.now() - t) / 1000).toFixed(1)}s  ${okN ? `${okN} 项 ok` : out[out.length - 1] ?? "(没有输出)"}`);
  if (!ok) console.log(out.slice(-15).map((l) => "      " + l).join("\n"));
}

// 3. 技能结构
if (!FAST) {
  const qv = [join(ROOT, "..", "..", "workflow", "parking-skill-creator", "scripts", "quick-validate.mjs"), join(homedir(), ".agents", "skills", "parking-skill-creator", "scripts", "quick-validate.mjs")].find(existsSync);
  if (!qv) console.log("跳过 技能结构：找不到 parking-skill-creator 的 quick-validate.mjs（不存在时跳过）");
  else {
    const r = run(process.execPath, [qv, ROOT]);
    const out = lines(r);
    const ok = r.status === 0;
    if (!ok) failed++;
    console.log(`${ok ? "ok  " : "FAIL"}  技能结构 quick-validate  ${out.find((l) => /^PASS|^FAIL/.test(l)) ?? ""}`);
    if (!ok) console.log(out.slice(-10).map((l) => "      " + l).join("\n"));
  }
}

console.log(`=== ${failed ? `有 ${failed} 项没过` : "全部通过"}（${((Date.now() - started) / 1000).toFixed(1)}s${FAST ? "，--fast" : ""}）===`);
process.exit(failed ? 1 : 0);
