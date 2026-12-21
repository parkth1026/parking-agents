#!/usr/bin/env node
// clean.mjs — 按用户确认过的清单删目录。默认只预览，加 --yes 才删。
// 拒绝：盘根与共享根、UNC 路径、用户主目录及其祖先、当前目录及其祖先、本技能目录及其祖先、符号链接与目录联接、
//       分级为「走工具」或「不动」的路径（含继承）。同一目录的别名写法（8.3 短名、\\?\ 前缀、subst 盘）绕不过。
// 本机规则文件存在但没被采用（不是合法 JSON、字段写错）时整体拒绝：哪些目录「不动」无从判断。
// 有一项被拒就整体不删（退出码 4），改完清单再跑。--json 在预览时也输出 JSON（preview: true）。
// 用法: node clean.mjs <路径...> [--yes] [--json] [--dust <exe>]
// 退出码: 0 完成（或仅预览）/ 2 用法错 / 3 没装 dust / 4 有路径被拒绝或规则文件没被采用，什么都没删 / 5 部分删除失败
import { chmodSync, rmSync, statfsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { classifyPath, newContext } from "./lib/classify.mjs";
import { batchSizes } from "./lib/dust.mjs";
import { resolveDust } from "./lib/dust-bin.mjs";
import { fmtBytes, padEnd, padStart } from "./lib/format.mjs";
import { loadRules } from "./lib/local-rules.mjs";
import { existsSafe, home, isDriveRoot, isUnder, linkInfo, lstatSafe, plainForm, readdirSafe, realpathSafe, samePath, toPosix, IS_WIN } from "./lib/paths.mjs";
import { rulesForPlatform, TIERS } from "./lib/rules.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SKILL_DIR = dirname(dirname(HERE));

const argv = process.argv.slice(2);
const opts = { paths: [], yes: false, json: false, dust: undefined };
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--yes") opts.yes = true;
  else if (argv[i] === "--json") opts.json = true;
  else if (argv[i] === "--dust" && argv[i + 1]) opts.dust = argv[++i];
  else if (argv[i].startsWith("-")) opts.bad = true;
  else opts.paths.push(argv[i]);
}
if (!opts.paths.length || opts.bad) {
  console.error("用法: node clean.mjs <路径...> [--yes] [--json] [--dust <exe>]");
  process.exit(2);
}

const dust = resolveDust(opts.dust);
if (!dust) {
  console.error(`未找到 dust。先运行：node ${join(HERE, "ensure-dust.mjs")}`);
  process.exit(3);
}

const cwd = toPosix(resolve(process.cwd()));
const { rules: merged, warnings: ruleWarnings } = loadRules();
// 规则文件坏掉时，写在本机规则里的「不动」全部失效，路径会变成「未命中规则」；规则集不可信就不删
if (ruleWarnings.length) {
  if (opts.json) console.log(JSON.stringify({ refused: [], planned: [], deleted: [], skippedMissing: [], skippedNested: [], ruleWarnings }));
  else console.error(["本机规则文件没被采用，哪些目录「不动」无从判断，什么都不删。修好规则文件再跑：", ...ruleWarnings.map((w) => `  ${w}`)].join("\n"));
  process.exit(4);
}
const rules = rulesForPlatform(merged);
const ctx = newContext();

function refusalReason(abs) {
  const p = plainForm(abs);
  if (isDriveRoot(p)) return "盘根";
  // UNC 写法解析不回盘符路径，规则对不上；本技能只删本地盘上的路径
  if (p.startsWith("//")) return "UNC 路径；本技能只删本地盘上的路径，改用盘符路径";
  if (samePath(p, home()) || isUnder(home(), p)) return "用户主目录或其祖先";
  if (samePath(p, cwd) || isUnder(cwd, p)) return "当前目录或其祖先";
  if (samePath(p, toPosix(SKILL_DIR)) || isUnder(toPosix(SKILL_DIR), p)) return "本技能目录或其祖先";
  // 删链接只删掉链接本身，目标处的数据原样留着；用户要删的通常是数据，所以拒绝并指明目标
  const link = linkInfo(abs);
  if (link) return `符号链接或目录联接 → ${link.target ?? "（目标读不到）"}；要删数据请对目标路径操作`;
  const hit = classifyPath(p, rules, ctx);
  if (hit?.tier === "keep") return `「不动」级（${hit.rule.id}${hit.inherited ? "，继承" : ""}）`;
  if (hit?.tier === "tool") return `「走工具」级（${hit.rule.id}${hit.inherited ? "，继承" : ""}）；手删会坏状态，用工具自己的命令清`;
  return null;
}

const plan = [];
const refused = [];
const missing = [];
const nested = [];
for (const raw of opts.paths) {
  const abs = resolve(raw);
  // 盘根不看存不存在，直接拒：\\?\C:\ 这种写法 lstat 会报 EISDIR，走存在性检查会被当成不存在
  if (isDriveRoot(abs)) {
    refused.push({ path: abs, why: "盘根" });
    continue;
  }
  if (!existsSafe(abs)) {
    missing.push(abs);
    continue;
  }
  // 先按写出来的路径查。链接本身要在这里被拒：按真实路径查会直接看到目标，链接就藏起来了
  const why = refusalReason(abs);
  if (why) {
    refused.push({ path: abs, why });
    continue;
  }
  // 同一目录有多种写法（8.3 短名、\\?\ 前缀、经目录联接进入），规则只认规范名：
  // 按它实际指向的路径再查一遍，删的也是那个路径
  const real = realpathSafe(abs) ?? abs;
  const whyReal = refusalReason(real);
  if (whyReal) {
    refused.push({ path: abs, why: `${whyReal}（实际指向 ${real}）` });
    continue;
  }
  // 清单里已经有它的上级目录：随上级一起删，不重复计
  const cover = plan.find((q) => isUnder(real, q.path));
  if (cover) {
    nested.push({ path: abs, by: cover.path });
    continue;
  }
  const hit = classifyPath(plainForm(abs), rules, ctx) ?? classifyPath(plainForm(real), rules, ctx);
  // 它是清单里某些项的上级：那些项随它一起删
  for (let i = plan.length - 1; i >= 0; i--) {
    if (isUnder(plan[i].path, real)) {
      nested.push({ path: plan[i].given ?? plan[i].path, by: real });
      plan.splice(i, 1);
    }
  }
  plan.push({ path: real, given: samePath(abs, real) ? null : abs, tier: hit?.tier ?? null, rule: hit?.rule?.id ?? null, inherited: hit?.inherited ?? false });
}

const sized = plan.length ? batchSizes(dust.bin, plan.map((p) => p.path)) : { map: new Map(), warnings: [] };
for (const p of plan) p.bytes = sized.map.get(p.path);

const label = (p) => (p.rule ? `${TIERS[p.tier].label} ${p.rule}${p.inherited ? "（继承）" : ""}` : "未命中规则");
const plannedRows = () => plan.map(({ path, given, bytes, tier, rule, inherited }) => ({ path, ...(given ? { given } : {}), bytes, tier, rule, inherited }));
const planBytes = () => plan.reduce((a, p) => a + (p.bytes ?? 0), 0);
if (!opts.json) {
  console.log(`清单 ${plan.length} 项${refused.length ? `，其中 ${refused.length} 项被拒绝` : ""}${missing.length ? `，${missing.length} 项不存在已跳过` : ""}${nested.length ? `，${nested.length} 项已被清单里的上级目录包含` : ""}：`);
  for (const w of sized.warnings) console.log(`提示：${w}`);
  for (const p of plan) console.log(`  ${padStart(fmtBytes(p.bytes), 10)}  ${padEnd(label(p), 30)}  ${p.path}${p.given ? `  （你写的是 ${p.given}）` : ""}`);
  for (const r of refused) console.log(`  ${padStart("拒绝", 10)}  ${padEnd(r.why, 30)}  ${r.path}`);
}

if (refused.length) {
  if (opts.json) console.log(JSON.stringify({ refused, planned: plannedRows(), deleted: [], skippedMissing: missing, skippedNested: nested, estimatedBytes: planBytes() }));
  else console.error("有路径被拒绝，什么都没删。把它们从清单去掉，或确认无误后用资源管理器自行处理。");
  process.exit(4);
}
if (!opts.yes) {
  if (opts.json) console.log(JSON.stringify({ preview: true, planned: plannedRows(), deleted: [], skippedMissing: missing, skippedNested: nested, estimatedBytes: planBytes() }));
  else console.log("预览：未删除。确认清单无误后加 --yes 重跑。");
  process.exit(0);
}

function freeBytes(p) {
  if (typeof statfsSync !== "function") return null;
  try {
    const s = statfsSync(dirname(p));
    return s.bsize * s.bfree;
  } catch {
    return null;
  }
}

// Windows 上只读属性会让删除报 EPERM；先去掉只读位再删一次
function clearReadOnly(p) {
  const walk = (d) => {
    let st;
    try {
      st = lstatSafe(d);
    } catch {
      return;
    }
    if (st.isDirectory()) {
      let entries = [];
      try {
        entries = readdirSafe(d);
      } catch {
        return;
      }
      for (const e of entries) walk(join(d, e));
    } else {
      try {
        chmodSync(d, 0o666);
      } catch {
        /* 占用中的文件改不了属性，交给删除阶段报错 */
      }
    }
  };
  walk(p);
}

function removeTree(p) {
  try {
    rmSync(p, { recursive: true, force: true, maxRetries: 2 });
    return null;
  } catch (e) {
    if (!IS_WIN || !["EPERM", "EACCES", "EBUSY", "ENOTEMPTY"].includes(e.code)) return e;
    try {
      clearReadOnly(p);
      rmSync(p, { recursive: true, force: true, maxRetries: 2 });
      return null;
    } catch (e2) {
      return e2;
    }
  }
}

// 剩余空间在整批前后各量一次：逐项量会被别的进程的读写噪声淹没
const freeBefore = plan.length ? freeBytes(plan[0].path) : null;
const deleted = [];
const failed = [];
for (const p of plan) {
  const err = removeTree(p.path);
  if (err) failed.push({ ...p, error: err.message });
  else deleted.push(p);
  if (!opts.json) console.log(`  ${err ? "失败" : "已删"}  ${padStart(fmtBytes(p.bytes), 10)}  ${p.path}${err ? `  ← ${err.message}` : ""}`);
}
const freeAfter = plan.length ? freeBytes(dirname(plan[0].path)) : null;
const freedBytes = freeBefore !== null && freeAfter !== null ? freeAfter - freeBefore : null;
const estimatedBytes = planBytes();

const result = {
  deleted: deleted.map(({ path, given, bytes, tier, rule }) => ({ path, ...(given ? { given } : {}), bytes, tier, rule })),
  failed: failed.map(({ path, error }) => ({ path, error })),
  skippedMissing: missing,
  skippedNested: nested,
  estimatedBytes,
  freedBytes,
};
if (opts.json) console.log(JSON.stringify(result));
else {
  console.log(`完成：删 ${deleted.length} 项${failed.length ? `，${failed.length} 项失败` : ""}。估算 ${fmtBytes(estimatedBytes)}，实测腾出 ${freedBytes === null ? "量不到" : fmtBytes(freedBytes)}。`);
  if (freedBytes !== null && estimatedBytes > 0 && freedBytes < estimatedBytes * 0.9) {
    console.log("实测比估算少 10% 以上：按 cleanup-knowledge.md「为什么删了却没腾出空间」排查。");
  }
}
process.exit(failed.length ? 5 : 0);
