#!/usr/bin/env node
// merge-wave.mjs — 波次单点合入器：先跑 validate-wiki.mjs 子集门禁，全过后再写 log.md 与 index.md
// 用法: node scripts/batch/merge-wave.mjs --wiki <wikiDir> --reports <R01.json> [<R02.json> ...] [--planned-targets <targets.txt>] [--config <config.json>] [--date YYYY-MM-DD]
// 退出码: 0 = 合入成功，1 = 子代理报告校验失败或波次内撞名（未改动 index/log），2 = 参数错误

import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const VALIDATE_SCRIPT = resolve(HERE, "..", "validate-wiki.mjs");

function parseArgs(argv) {
  const args = { wiki: null, reports: [], plannedTargets: null, config: null, date: null };
  const take = (flag, i) => {
    const v = argv[i];
    if (!v || v.startsWith("--")) { console.error(`缺少 ${flag} 参数值`); process.exit(2); }
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--wiki") args.wiki = take("--wiki", ++i);
    else if (argv[i] === "--reports") {
      while (i + 1 < argv.length && !argv[i + 1].startsWith("--")) args.reports.push(argv[++i]);
      if (args.reports.length === 0) { console.error("缺少 --reports 参数值"); process.exit(2); }
    } else if (argv[i] === "--planned-targets") args.plannedTargets = take("--planned-targets", ++i);
    else if (argv[i] === "--config") args.config = take("--config", ++i);
    else if (argv[i] === "--date") args.date = take("--date", ++i);
    else { console.error(`未知参数: ${argv[i]}`); process.exit(2); }
  }
  if (!args.wiki || args.reports.length === 0) {
    console.error("用法: node merge-wave.mjs --wiki <wikiDir> --reports <R01.json> [...] [--planned-targets <targets.txt>] [--config <config.json>]");
    process.exit(2);
  }
  return args;
}

const TYPE_TO_SECTION = {
  entity: "Entities",
  term: "Terms",
  concept: "Concepts",
  source: "Sources",
  comparison: "Comparisons",
  query: "Queries",
};
const sectionForType = (t) => TYPE_TO_SECTION[t] || (t ? t[0].toUpperCase() + t.slice(1) + "s" : "Concepts");

const read = (p) => readFileSync(p, "utf8").replace(/^\uFEFF/, "");
const todayYmd = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const { wiki: wikiPath, reports: reportPaths, plannedTargets, config: configPath, date: cliDate } = parseArgs(process.argv.slice(2));
if (!existsSync(wikiPath)) { console.error(`Wiki 目录不存在: ${wikiPath}`); process.exit(2); }
for (const rp of reportPaths) {
  if (!existsSync(rp)) { console.error(`报告文件不存在: ${rp}`); process.exit(2); }
}

// 1. 门禁前置：逐份报告跑 validate-wiki.mjs --report 子集零缺陷检查 + 波次内跨报告撞名检查
const gateErrors = [];
const parsedReports = [];
const waveTitleOwners = new Map(); // lower -> roundId

for (const rp of reportPaths) {
  const vArgs = [VALIDATE_SCRIPT, "--wiki", wikiPath, "--report", rp];
  if (plannedTargets) vArgs.push("--planned-targets", plannedTargets);
  if (configPath) vArgs.push("--config", configPath);
  const res = spawnSync(process.execPath, vArgs, { encoding: "utf8", windowsHide: true });
  if (res.status !== 0) {
    gateErrors.push(`子集校验未通过 (${rp}):\n${(res.stdout + res.stderr).trim()}`);
    continue;
  }
  const rep = JSON.parse(read(rp));
  const rid = rep.round || rp;
  for (const pg of rep.pages || []) {
    const low = pg.title.trim().toLowerCase();
    if (waveTitleOwners.has(low)) {
      gateErrors.push(`波次内撞名: '${pg.title}' 同时出现在 ${waveTitleOwners.get(low)} 与 ${rid}`);
    } else {
      waveTitleOwners.set(low, rid);
    }
  }
  parsedReports.push({ rid, rep });
}

if (gateErrors.length > 0) {
  console.error(`=== Wave Merge ABORTED (${gateErrors.length} error(s); log.md & index.md untouched) ===`);
  for (const e of gateErrors) console.error(e);
  process.exit(1);
}

// 2. 先追加 log.md（遵循并发协议：log 写入先于 index 合并）
const stamp = cliDate || todayYmd();
const logPath = join(wikiPath, "log.md");
if (!existsSync(logPath)) {
  writeFileSync(logPath, "# Wiki Log\n\n| Date | Operation | Details |\n|------|-----------|---------|\n", "utf8");
}
const logRows = [];
for (const { rid, rep } of parsedReports) {
  const counts = {};
  const sources = [];
  for (const pg of rep.pages || []) {
    counts[pg.type] = (counts[pg.type] || 0) + 1;
    if (pg.type === "source") sources.push(pg.title);
  }
  const stat = Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)).map(([t, n]) => `${t} ${n}`).join("、") || "0 页";
  const issues = Array.isArray(rep.issues) ? rep.issues : [];
  const issueNote = issues.length > 0 ? `；Issues ${issues.length} 条` : "";
  const sanitizeCell = (s) => String(s).replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
  logRows.push(`| ${stamp} | Ingest (${sanitizeCell(rid)}) | ${sanitizeCell(sources.join("、") || "batch")}：${stat}${issueNote} |`);
}
const curLog = read(logPath);
const prefix = curLog.endsWith("\n") || curLog.length === 0 ? "" : "\n";
appendFileSync(logPath, prefix + logRows.join("\n") + "\n", "utf8");

// 3. 从磁盘重读 index.md 并合并新条目（按页面名大小写去重）
const indexPath = join(wikiPath, "index.md");
if (!existsSync(indexPath)) {
  writeFileSync(indexPath, "# Wiki Index\n\n## Entities\n\n## Concepts\n\n## Sources\n\n## Comparisons\n\n## Queries\n", "utf8");
}
const indexContent = read(indexPath);
const existingIndexedLower = new Set();
for (const m of indexContent.matchAll(/\[\[([^\]]+)\]\]/g)) {
  existingIndexedLower.add(m[1].split("#")[0].trim().toLowerCase());
}

const additionsBySection = new Map();
let addedCount = 0;
for (const { rep } of parsedReports) {
  for (const pg of rep.pages || []) {
    const low = pg.title.trim().toLowerCase();
    if (existingIndexedLower.has(low)) continue;
    existingIndexedLower.add(low);
    const sec = sectionForType(pg.type);
    if (!additionsBySection.has(sec)) additionsBySection.set(sec, []);
    const cleanDesc = pg.desc.trim().replace(/\r?\n/g, " ");
    additionsBySection.get(sec).push(`- [[${pg.title}]] — ${cleanDesc}`);
    addedCount++;
  }
}

const outLines = indexContent.split(/\r?\n/);
if (outLines.length > 0 && outLines[outLines.length - 1] === "") outLines.pop();

for (const [sec, linesToAdd] of additionsBySection) {
  let headerIdx = outLines.findIndex((l) => l.trim().toLowerCase() === `## ${sec.toLowerCase()}`);
  if (headerIdx === -1) {
    if (outLines.length > 0 && outLines[outLines.length - 1].trim() !== "") outLines.push("");
    outLines.push(`## ${sec}`, "");
    headerIdx = outLines.length - 2;
  }
  let insertAt = headerIdx + 1;
  while (insertAt < outLines.length && !outLines[insertAt].startsWith("## ")) insertAt++;
  while (insertAt > headerIdx + 1 && outLines[insertAt - 1].trim() === "") insertAt--;
  outLines.splice(insertAt, 0, ...linesToAdd);
}

writeFileSync(indexPath, outLines.join("\n") + "\n", "utf8");
console.log(`=== Wave Merged: ${parsedReports.length} report(s), ${addedCount} new index entry(ies) ===`);
