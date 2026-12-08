#!/usr/bin/env node
// lock.mjs — wiki 编译互斥锁：取、放、查。锁文件与判据（分钟）取自计划（plan.json 的 lock、lockMinutes）；
// 默认是目标 wiki 上级目录的 .wiki-work/compile.lock、90 分钟，与同一 wiki 的其他编译链路共用这一把锁。
// 用法: node lock.mjs acquire --out <计划目录>     取锁；取到后把本次的锁内容记到 <计划目录>/lock-owner.txt
//       node lock.mjs release --out <计划目录>     放锁；锁内容与记录不一致（已被别的轮次接管）时不放
//       node lock.mjs status --out <计划目录>       查锁；没有计划时用 status --lock <锁文件> [--minutes N]
// 退出码: acquire 0=取到 / 3=被占；release 0=已放或本就没有锁 / 3=锁已易主，没放；status 0=空闲或残留 / 3=被占
import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_MINUTES = 90;
const argv = process.argv.slice(2);
const [cmd, flag, arg] = argv;
const val = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const USAGE = "用法: node lock.mjs acquire|release|status --out <计划目录> | status --lock <锁文件> [--minutes N]";
if (!["acquire", "release", "status"].includes(cmd) || (cmd !== "status" && (flag !== "--out" || !arg))) { console.log(USAGE); process.exit(2); }

// 锁跟着计划里的 wiki 走：编谁的 wiki，就用谁的锁。没有计划时按显式给的锁文件。
let LOCK; let MINUTES = DEFAULT_MINUTES;
const planFile = arg && flag === "--out" ? join(resolve(arg), "plan.json") : null;
if (planFile && existsSync(planFile)) {
  const plan = JSON.parse(readFileSync(planFile, "utf8"));
  LOCK = resolve(plan.cwd ?? process.cwd(), plan.lock); MINUTES = Number(plan.lockMinutes) || DEFAULT_MINUTES;   // 相对路径以出计划时的工作目录为基准
} else {
  if (!val("--lock")) { console.log(`前置不满足：${planFile ?? "<计划目录>"} 里没有计划；查锁请带 --lock <锁文件>`); process.exit(2); }
  LOCK = resolve(val("--lock")); MINUTES = Number(val("--minutes")) || DEFAULT_MINUTES;
}
const LOCK_MS = MINUTES * 60 * 1000;
const age = () => (existsSync(LOCK) ? Date.now() - statSync(LOCK).mtimeMs : null);
const mins = (a) => Math.round(a / 60000);

if (cmd === "acquire") {
  const a = age();
  if (a !== null && a < LOCK_MS) { console.log(`编译锁被占：${LOCK}（${mins(a)} 分钟前创建）。本轮不编译。`); process.exit(3); }
  mkdirSync(dirname(LOCK), { recursive: true });
  const stamp = new Date().toISOString();
  writeFileSync(LOCK, stamp + "\n", "utf8");
  writeFileSync(join(resolve(arg), "lock-owner.txt"), stamp + "\n", "utf8");
  console.log(`[lock] 已取编译锁（${stamp}）`);
  process.exit(0);
}
if (cmd === "release") {
  const a = age();
  if (a === null) { console.log("[lock] 没有编译锁，无需放"); process.exit(0); }
  const ownerFile = join(resolve(arg), "lock-owner.txt");
  const mine = existsSync(ownerFile) ? readFileSync(ownerFile, "utf8").trim() : null;
  const current = readFileSync(LOCK, "utf8").trim();
  if (!mine || current !== mine) { console.log(`[lock] 缺少匹配的持锁凭据（现持有方 ${current}），本轮不放`); process.exit(3); }
  unlinkSync(LOCK);
  console.log(`[lock] 已放编译锁（持有 ${mins(a)} 分钟）`);
  process.exit(0);
}
const a = age();
if (a === null) { console.log("[lock] 空闲"); process.exit(0); }
const busy = a < LOCK_MS;
console.log(`[lock] ${busy ? "被占" : `残留（已超 ${MINUTES} 分钟，可覆盖）`}：${mins(a)} 分钟前创建`);
process.exit(busy ? 3 : 0);
