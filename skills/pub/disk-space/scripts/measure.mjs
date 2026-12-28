#!/usr/bin/env node
// measure.mjs — 对几个路径各出一行可比的数：磁盘占用、文件长度合计、文件数、最新修改、旧字节占比
// 选迁移候选、校验搬运结果都用它。跨盘校验看「文件长度合计」与「文件数」，不看磁盘占用（簇大小不同）。
// 用法: node measure.mjs <路径...> [--cold <天>] [--json] [--dust <exe>]
// 退出码: 0 成功 / 2 用法错或路径不存在 / 3 没装 dust
import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { batchSizes } from "./lib/dust.mjs";
import { resolveDust } from "./lib/dust-bin.mjs";
import { fmtBytes, fmtDate, fmtInt, padEnd, padStart, widthOf } from "./lib/format.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

const argv = process.argv.slice(2);
const opts = { paths: [], cold: null, json: false, dust: undefined };
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--cold" && argv[i + 1]) {
    const n = Number(argv[++i]);
    // 0 也是合法值（早于 1 天前的旧字节），所以用 null 表示没给
    opts.cold = Number.isInteger(n) && n >= 0 ? n : NaN;
  } else if (argv[i] === "--json") opts.json = true;
  else if (argv[i] === "--dust" && argv[i + 1]) opts.dust = argv[++i];
  else if (argv[i].startsWith("-")) opts.cold = NaN;
  else opts.paths.push(argv[i]);
}
if (!opts.paths.length || Number.isNaN(opts.cold)) {
  console.error("用法: node measure.mjs <路径...> [--cold <天>] [--json] [--dust <exe>]");
  process.exit(2);
}

const dust = resolveDust(opts.dust);
if (!dust) {
  console.error(`未找到 dust。先运行：node ${join(HERE, "ensure-dust.mjs")}`);
  process.exit(3);
}
const roots = opts.paths.map((p) => resolve(p));
const missing = roots.filter((p) => !existsSync(p));
if (missing.length) {
  console.error(`路径不存在：${missing.join("、")}`);
  process.exit(2);
}

const usage = batchSizes(dust.bin, roots);
const apparent = batchSizes(dust.bin, roots, { mode: "apparent" });
const count = batchSizes(dust.bin, roots, { mode: "count" });
const mtime = batchSizes(dust.bin, roots, { mode: "mtime" });
const cold = opts.cold !== null ? batchSizes(dust.bin, roots, { mode: "old", days: opts.cold }) : null;
const warnings = [...new Set([...usage.warnings, ...apparent.warnings, ...count.warnings, ...mtime.warnings, ...(cold?.warnings ?? [])])];

const isFile = (p) => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};

const rows = roots.map((p) => {
  const disk = usage.map.get(p);
  const apparentBytes = apparent.map.get(p);
  // dust 的 -f 在「根就是一个文件」时报 0，这里按实际改成 1（0 字节的文件也是文件）
  const counted = count.map.get(p);
  const files = counted === 0 && isFile(p) ? 1 : counted;
  const old = cold?.map.get(p) ?? null;
  return {
    path: p,
    diskBytes: disk,
    apparentBytes,
    files,
    latestMtime: mtime.map.get(p),
    oldBytes: old,
    oldPct: old !== null && apparentBytes ? old / apparentBytes : null,
    latestDate: mtime.map.get(p) ? fmtDate(mtime.map.get(p)) : "—",
  };
});

if (opts.json) {
  console.log(JSON.stringify({ tool: { bin: dust.bin, version: dust.version }, coldDays: opts.cold, warnings, rows }));
  process.exit(0);
}
for (const w of warnings) console.log(`提示：${w}`);
const cols = ["路径", "磁盘占用", "文件长度合计", "文件数", "最新修改", opts.cold !== null ? `旧于 ${opts.cold} 天` : null].filter(Boolean);
const table = rows.map((r) => [r.path, fmtBytes(r.diskBytes), fmtBytes(r.apparentBytes), fmtInt(r.files), r.latestDate, opts.cold !== null ? (r.oldPct === null ? "—" : `${(r.oldPct * 100).toFixed(0)}% (${fmtBytes(r.oldBytes)})`) : null].filter(Boolean));
const widths = cols.map((c, i) => Math.max(widthOf(c), ...table.map((t) => widthOf(t[i]))));
console.log(cols.map((c, i) => padEnd(c, widths[i])).join("  "));
for (const t of table) console.log(t.map((c, i) => (i === 0 ? padEnd(c, widths[i]) : padStart(c, widths[i]))).join("  "));
