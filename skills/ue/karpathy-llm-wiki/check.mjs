#!/usr/bin/env node
// check.mjs — karpathy-llm-wiki 的一条命令的门：改过技能之后、提交之前跑一次。
// 用法（任意工作目录）: node check.mjs [--fast]
//   1. 语法：根目录与 scripts/ 下每个 .mjs 逐个 node --check。
//   2. 测试：run-tests.mjs（主套件）与 run-tests-incremental.mjs（增量回流回归）。
//   3. 技能结构：parking-skill-creator 的 quick-validate.mjs。找不到该脚本时跳过并说明。
//   --fast：只做第 1 步（几秒），给只改了文档的提交用。
// 退出码: 0 全过 / 1 有失败 / 2 用法错
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2).filter((a) => a !== "--fast");
if (argv.length) { console.log("用法: node check.mjs [--fast]"); process.exit(2); }
const FAST = process.argv.includes("--fast");

const walk = (dir, out = []) => {
  if (!existsSync(dir)) return out;
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    if (d.name === "node_modules" || d.name.startsWith(".")) continue;
    const p = join(dir, d.name);
    if (d.isDirectory()) walk(p, out); else if (d.name.endsWith(".mjs")) out.push(p);
  }
  return out;
};
let failed = 0;
const started = Date.now();

// 1. 语法
const files = [...readdirSync(ROOT).filter((f) => f.endsWith(".mjs")).map((f) => join(ROOT, f)), ...walk(join(ROOT, "scripts"))];
const broken = files.filter((f) => spawnSync(process.execPath, ["--check", f], { encoding: "utf8", windowsHide: true }).status !== 0);
if (broken.length) failed++;
console.log(broken.length ? `FAIL 语法：${broken.map((f) => relative(ROOT, f)).join("、")}` : `ok   语法：${files.length} 个 .mjs 全部通过`);

// 2. 测试（每个套件只显示它的汇总行）
if (!FAST) for (const suite of ["run-tests.mjs", "run-tests-incremental.mjs"]) {
  const t = Date.now();
  const r = spawnSync(process.execPath, [suite], { cwd: ROOT, encoding: "utf8", windowsHide: true });
  const out = (r.stdout + r.stderr).trim().split("\n").filter(Boolean);
  const ok = r.status === 0;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${suite}  ${((Date.now() - t) / 1000).toFixed(1)}s  ${out.findLast((l) => /\d+ passed/.test(l)) ?? out[out.length - 1] ?? "(没有输出)"}`);
  if (!ok) console.log(out.slice(-15).map((l) => "      " + l).join("\n"));
}

// 3. 技能结构
if (!FAST) {
  const qv = [resolve(ROOT, "..", "..", "workflow", "parking-skill-creator", "scripts", "quick-validate.mjs"), join(homedir(), ".agents", "skills", "parking-skill-creator", "scripts", "quick-validate.mjs")].find(existsSync);
  if (!qv) console.log("跳过 技能结构：找不到 parking-skill-creator 的 quick-validate.mjs（不存在时跳过）");
  else {
    const r = spawnSync(process.execPath, [qv, ROOT], { cwd: ROOT, encoding: "utf8", windowsHide: true });
    const out = (r.stdout + r.stderr).trim().split("\n").filter(Boolean);
    const ok = r.status === 0;
    if (!ok) failed++;
    console.log(`${ok ? "ok  " : "FAIL"}  技能结构 quick-validate  ${out[out.length - 1] ?? ""}`);
    if (!ok) console.log(out.slice(-10).map((l) => "      " + l).join("\n"));
  }
}

console.log(`=== ${failed ? `有 ${failed} 项没过` : "全部通过"}（${((Date.now() - started) / 1000).toFixed(1)}s${FAST ? "，--fast" : ""}）===`);
process.exit(failed ? 1 : 0);
