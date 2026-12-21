#!/usr/bin/env node
// analyze.mjs — 量出空间去向，给每项贴分级，汇总同类，探测已知可清位置
// 用法: node analyze.mjs <路径...> [--depth N] [--top N] [--show N] [--min-size <大小>] [--no-probe] [--json] [--dust <exe>]
//   --depth N    只显示到第 N 层（省略 = 不限）
//   --top N      进名单的最大节点数，默认 200；整盘找分散的实例时用 5000
//   --show N     「空间去向」显示几行，默认 25；--json 的 rows 也只含这几行，rowsOmitted 是没含的行数
//   --min-size   「同类汇总」只列不小于它的大小，默认 50M
// 退出码: 0 成功 / 1 dust 跑了但没给出结果 / 2 用法错或路径不存在 / 3 没装 dust
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { classifyRows, groupInstances, newContext, totalsByTier } from "./lib/classify.mjs";
import { batchSizes, scanRows } from "./lib/dust.mjs";
import { resolveDust } from "./lib/dust-bin.mjs";
import { fmtBytes, fmtInt, fmtPct, padEnd, padStart, parseSize } from "./lib/format.mjs";
import { loadRules } from "./lib/local-rules.mjs";
import { existsSafe, expandEnv, isUnder, linkInfo, readdirSafe, samePath, toNative, toPosix } from "./lib/paths.mjs";
import { probeLocations, rulesForPlatform, TIERS } from "./lib/rules.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

function usage() {
  console.error("用法: node analyze.mjs <路径...> [--depth N] [--top N] [--show N] [--min-size <大小>] [--no-probe] [--json] [--dust <exe>]");
  process.exit(2);
}

function parseArgs(argv) {
  const a = { paths: [], depth: undefined, top: 200, show: 25, minSize: 50 * 1024 * 1024, probe: true, json: false, dust: undefined };
  const int = (v) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0) usage();
    return n;
  };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) usage();
      return argv[++i];
    };
    if (t === "--depth") a.depth = int(next());
    else if (t === "--top") a.top = int(next()) || 1;
    else if (t === "--show") a.show = int(next());
    else if (t === "--min-size") {
      const s = parseSize(next());
      if (s === null) usage();
      a.minSize = s;
    } else if (t === "--no-probe") a.probe = false;
    else if (t === "--json") a.json = true;
    else if (t === "--dust") a.dust = next();
    else if (t.startsWith("-")) usage();
    else a.paths.push(t);
  }
  return a;
}

const args = parseArgs(process.argv.slice(2));
if (!args.paths.length) usage();

const dust = resolveDust(args.dust);
if (!dust) {
  console.error(`未找到 dust。先运行：node ${join(HERE, "ensure-dust.mjs")}`);
  process.exit(3);
}

const roots = args.paths.map((p) => resolve(p));
const missing = roots.filter((p) => !existsSync(p));
if (missing.length) {
  console.error(`路径不存在：${missing.join("、")}`);
  process.exit(2);
}

const { rules: merged, localPath, localCount, warnings: ruleWarnings } = loadRules();
const rules = rulesForPlatform(merged);

const t0 = Date.now();
let scan;
try {
  scan = scanRows(dust.bin, roots, { depth: args.depth, top: args.top });
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
const seconds = (Date.now() - t0) / 1000;

const ctx = newContext();
const tagged = classifyRows(scan.rows, rules, ctx);
const groups = groupInstances(tagged);

// 已知位置：落在本次扫描的某个根之下、且不是链接的不再量（根的大小已经含着它，重量一遍是白花时间）。
// 符号链接与目录联接在扫描上级时不会展开，所以照样单独量，并记下它指向哪里。
const rootKeys = roots.map((r) => toPosix(r));
// 盘符：Windows 上取路径开头的盘符（大写），其他平台是空串
const driveOf = (p) => (/^[A-Za-z]:/.exec(toPosix(p))?.[0] ?? "").toUpperCase();
const rootDrives = new Set(roots.map(driveOf));
const probes = [];
const probeWarnings = [];
const probesSkippedOffDrive = [];
if (args.probe) {
  const all = probeLocations(rules)
    .map((l) => ({ ...l, abs: expandEnv(l.path), link: null }))
    .filter((l) => l.abs);
  // 只量所扫的盘上的位置：扫 D:\projects 时，C:\WINDOWS 下的缓存与这次无关，量了还会把别的盘的占用算进合计
  const sameDrive = (p) => {
    const d = driveOf(p);
    return !d || rootDrives.has("") || rootDrives.has(d);
  };
  probesSkippedOffDrive.push(...all.filter((l) => !sameDrive(l.abs)).map((l) => toNative(l.abs)));
  const locs = all
    .filter((l) => sameDrive(l.abs) && existsSafe(l.abs))
    .map((l) => ({ ...l, link: linkInfo(l.abs) }));
  const sized = batchSizes(
    dust.bin,
    locs.filter((l) => l.link || !rootKeys.some((r) => isUnder(l.abs, r))).map((l) => l.abs),
  );
  probeWarnings.push(...sized.warnings);
  for (const l of locs) {
    if (!l.link && rootKeys.some((r) => isUnder(l.abs, r))) continue;
    const bytes = sized.map.get(l.abs);
    probes.push({ path: l.abs, bytes, unreadable: bytes === null, rule: l.rule.id, tier: l.rule.tier, what: l.rule.what, inherited: false, link: l.link ? l.link.target : null });
  }
}

// 符号链接与目录联接：dust 扫描时只算链接本身，它们指向的数据在扫描里看不到，所以单独列出来。
// 两处都查：各根的直接子项（不在 dust 名单里也查得到），以及扫描树里任意深度的节点（按盘符扫描时，迁走的目录在第好几层）。
// 只列指向扫描根之外的：那才是搬迁；指向根内部的只是系统或应用自己的入口。
const links = [];
const noteLink = (p) => {
  const info = linkInfo(p);
  if (info && !links.some((l) => samePath(l.link, info.link)) && !(info.target && roots.some((r) => isUnder(info.target, r)))) links.push(info);
};
for (const root of roots) {
  try {
    for (const e of readdirSafe(root)) noteLink(join(root, e));
  } catch {
    continue;
  }
}
for (const r of scan.rows) noteLink(toNative(r.path));

// 「不动」级是容器或本体，不进合计：否则 AppData 这样的容器会把里面所有可清项都压掉
const groupRows = groups.filter((g) => g.tier !== "keep").flatMap((g) => g.items.map((it) => ({ path: it.path, bytes: it.bytes, tier: g.tier })));
// 链接形式的探测项，目标已经以别的行计过（同一份数据的两个入口）时不再计
const targetCounted = (p) =>
  probes.some((o) => o !== p && !o.unreadable && samePath(o.path, p.link)) || groupRows.some((r) => samePath(r.path, p.link));
// 链接指向另一块盘时，它的占用不在本次扫描的盘上，不进合计，单独报
const offDrive = (p) => Boolean(p.link && driveOf(p.link) && rootDrives.size && !rootDrives.has(driveOf(p.link)));
const probeRows = probes.filter((p) => !p.unreadable && !offDrive(p) && !(p.link && targetCounted(p))).map((p) => ({ path: p.path, bytes: p.bytes, tier: p.tier }));
const counted = [...groupRows, ...probeRows];
const offDriveProbes = probes.filter(offDrive);
const { totals } = totalsByTier(counted);
const warnings = [...new Set([...scan.warnings, ...probeWarnings, ...ruleWarnings])];
// 报告里的路径用本机分隔符，Agent 可以原样贴进命令
const nativeRow = (r) => ({ ...r, path: toNative(r.path) });
// 「不动」级里继承来的只是容器内部，不列；直接命中的（AppData 这种）照列
const listed = tagged.filter((r) => r.tier !== "keep" || !r.inherited).sort((a, b) => b.bytes - a.bytes);
const report = {
  tool: { bin: dust.bin, version: dust.version },
  roots,
  seconds,
  totalBytes: scan.totalBytes,
  rowsScanned: tagged.length,
  warnings,
  localRules: { path: localPath, count: localCount },
  rows: listed.slice(0, args.show).map(nativeRow),
  rowsOmitted: Math.max(0, listed.length - args.show),
  groups: groups.map((g) => ({ id: g.rule.id, tier: g.tier, what: g.rule.what, bytes: g.bytes, count: g.items.length, note: g.rule.note, clean: g.rule.clean, items: g.items.map((it) => ({ ...it, path: toNative(it.path) })) })),
  probes: probes.map(nativeRow),
  probesSkippedOffDrive,
  links,
  offDriveProbes: offDriveProbes.map(nativeRow),
  totals,
};

if (args.json) {
  console.log(JSON.stringify(report));
  process.exit(0);
}

const W = (s, n, pad) => pad(String(s), n);
console.log(`扫描 ${roots.length} 个路径，用时 ${seconds.toFixed(1)} s（dust ${dust.version}）：${roots.join("  ")}`);
console.log(`合计 ${fmtBytes(scan.totalBytes)}（磁盘占用），${fmtInt(tagged.length)} 行进入名单。`);
for (const w of warnings) console.log(`提示：${w}`);

console.log(`\n一、空间去向（前 ${report.rows.length} 项，按大小；「不动」只列直接命中的，继承的不列）`);
console.log("  深度        大小    占比  分级        路径");
for (const r of report.rows) {
  const tag = r.rule ? (r.inherited ? `${TIERS[r.tier].label}←${r.rule.id}` : `${TIERS[r.tier].label} ${r.rule.id}`) : "—";
  console.log(`${W(r.depth, 6, padStart)}  ${W(fmtBytes(r.bytes), 10, padStart)}  ${W(fmtPct(scan.totalBytes ? r.bytes / scan.totalBytes : 0), 6, padStart)}  ${tag}  ${r.path}`);
}

// 「不动」级只是容器或本体，列出来没有可操作性；它们的大小还与别的项重叠
const shownGroups = report.groups.filter((g) => g.tier !== "keep" && g.bytes >= args.minSize);
console.log(`\n二、同类汇总（同一规则的全部实例，≥ ${fmtBytes(args.minSize)}；不含「不动」）`);
if (!shownGroups.length) console.log("  没有命中规则的目录。按 cleanup-knowledge.md 的判断顺序给上面的项定级。");
const gid = Math.max(22, ...shownGroups.map((g) => g.id.length));
for (const g of shownGroups) {
  console.log(`  ${W(fmtBytes(g.bytes), 10, padStart)}  ${W(fmtInt(g.count), 5, padStart)} 个  ${TIERS[g.tier].label}  ${W(g.id, gid, padEnd)}  ${g.what}`);
}
for (const g of shownGroups) {
  console.log(`    ${g.id}：${g.note}${g.clean ? ` 清理方式：${typeof g.clean === "string" ? g.clean : g.clean[process.platform === "win32" ? "win32" : "posix"]}` : ""}`);
}

console.log("\n三、已知位置探测（扫描树里没有的）");
const readable = report.probes.filter((p) => !p.unreadable && p.bytes >= args.minSize);
const pid = Math.max(22, ...readable.map((p) => p.rule.length));
for (const p of readable) {
  console.log(`  ${W(fmtBytes(p.bytes), 10, padStart)}  ${TIERS[p.tier].label}  ${W(p.rule, pid, padEnd)}  ${p.path}${p.link ? `  链接 → ${p.link}（空间在目标所在的盘）` : ""}`);
}
const unreadable = report.probes.filter((p) => p.unreadable);
if (unreadable.length) console.log(`  量不到（无权限）：${unreadable.map((p) => p.path).join("、")}`);
if (report.probesSkippedOffDrive.length) console.log(`  另有 ${report.probesSkippedOffDrive.length} 个已知位置不在所扫的盘上，没有量：${report.probesSkippedOffDrive.join("、")}`);

if (links.length) {
  console.log(`\n四、目录联接与符号链接（指向扫描根之外的；数据在目标处，不在本目录）`);
  for (const l of links) console.log(`  ${l.link}  →  ${l.target ?? "（目标读不到）"}`);
}
if (offDriveProbes.length) {
  const bytes = offDriveProbes.reduce((a, p) => a + p.bytes, 0);
  console.log(`\n经链接放在别的盘的（不计入合计）：${fmtBytes(bytes)}`);
  for (const p of report.offDriveProbes) console.log(`  ${W(fmtBytes(p.bytes), 10, padStart)}  ${TIERS[p.tier].label} ${p.rule}  ${p.path} → ${p.link}`);
}

console.log(`\n合计：可再生 ${fmtBytes(totals.safe)} · 走工具 ${fmtBytes(totals.tool)} · 需确认 ${fmtBytes(totals.ask)}（三项互不包含；「不动」不计）`);
console.log(`本机规则：${localPath ? `${localPath}（${report.localRules.count} 条）` : "无"}`);
