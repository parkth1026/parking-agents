#!/usr/bin/env node
// drives.mjs — 列出每块盘的容量与已用率，标出满的盘
// 用法: node drives.mjs [--json] [--warn <百分比>] [--critical <百分比>]
// 退出码: 0 成功 / 1 取不到卷列表 / 2 用法错
import { listVolumes, statusOf, usedOf } from "./lib/volumes.mjs";
import { fmtBytes, padEnd, padStart, widthOf } from "./lib/format.mjs";

const argv = process.argv.slice(2);
const opts = { json: false, warn: 80, critical: 90 };
for (let i = 0; i < argv.length; i++) {
  const pct = (v) => {
    const n = Number(v);
    if (!(n >= 0 && n <= 100)) {
      console.error(`百分比要在 0–100 之间：${v}`);
      process.exit(2);
    }
    return n;
  };
  if (argv[i] === "--json") opts.json = true;
  else if (argv[i] === "--warn" && argv[i + 1]) opts.warn = pct(argv[++i]);
  else if (argv[i] === "--critical" && argv[i + 1]) opts.critical = pct(argv[++i]);
  else {
    console.error("用法: node drives.mjs [--json] [--warn <百分比>] [--critical <百分比>]");
    process.exit(2);
  }
}

let volumes;
try {
  volumes = listVolumes();
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
const STATUS = { critical: "告急", warn: "偏满", ok: "正常" };
const rows = volumes
  .map((v) => {
    const used = usedOf(v);
    const usedPct = (used / v.sizeBytes) * 100;
    return { ...v, usedBytes: used, usedPct, status: statusOf(v, opts) };
  })
  .sort((a, b) => b.usedPct - a.usedPct);

if (opts.json) {
  console.log(JSON.stringify(rows));
  process.exit(0);
}

const header = ["盘符", "类型", "文件系统", "卷标", "总容量", "已用", "剩余", "已用%", "状态"];
const body = rows.map((r) => [r.id, r.type, r.fs, r.label, fmtBytes(r.sizeBytes), fmtBytes(r.usedBytes), fmtBytes(r.freeBytes), `${r.usedPct.toFixed(1)}%`, STATUS[r.status]]);
const widths = header.map((h, i) => Math.max(widthOf(h), ...body.map((c) => widthOf(c[i]))));
const line = (cells) => cells.map((c, i) => (i < 4 ? padEnd(c, widths[i]) : padStart(c, widths[i]))).join("  ");
console.log(line(header));
for (const r of body) console.log(line(r));
const hot = rows.filter((r) => r.status !== "ok");
console.log(
  hot.length
    ? `\n偏满（已用 ≥ ${opts.warn}%）或告急（≥ ${opts.critical}%）：${hot.map((r) => r.id).join("、")}。下一步对这些盘跑 analyze.mjs。`
    : `\n没有盘的已用率达到 ${opts.warn}%。`,
);
