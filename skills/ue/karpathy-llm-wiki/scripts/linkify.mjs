#!/usr/bin/env node
// linkify.mjs — 7 规则机械化安全交叉链接器（默认 dry-run 零写入，--write 落盘且保持幂等、不改 updated）
// 用法:
//   node linkify.mjs --wiki <wikiDir> [--write] [--scope <file1,file2>] [--json]
// 退出码: 0 = 完成，1 = wiki 目录不存在，2 = 参数错误

import { appendFileSync, existsSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import {
  buildWikiIndex,
  isSingleHanChar,
  linkifyMarkdownPage,
  prepareLinkifyCandidates,
  readUtf8NoBom,
  todayYmd,
} from "./lib/wiki-core.mjs";

const USAGE = "Usage: node linkify.mjs --wiki <wikiDir> [--write] [--scope <file1,file2>] [--json]";

let wikiPath = null;
let writeMode = false;
let jsonMode = false;
const scopeArgs = [];

const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const k = argv[i];
  if (k === "--write") { writeMode = true; continue; }
  if (k === "--json") { jsonMode = true; continue; }
  const v = argv[i + 1];
  if (k === "--wiki" && v && !v.startsWith("--")) { wikiPath = v; i++; }
  else if (k === "--scope" && v && !v.startsWith("--")) { scopeArgs.push(v); i++; }
  else {
    console.error(`Unknown or incomplete argument: ${k}\n${USAGE}`);
    process.exit(2);
  }
}

if (!wikiPath) {
  console.error(USAGE);
  process.exit(2);
}

const wikiRoot = resolve(wikiPath);
if (!existsSync(wikiRoot) || !statSync(wikiRoot).isDirectory()) {
  console.error(`Wiki directory does not exist: ${wikiPath}`);
  process.exit(1);
}

const wikiIdx = buildWikiIndex(wikiRoot);

// 仅对可解析目录内唯一且无别名碰撞、非单汉字的主标题自动加链
const candidateTitles = [];
for (const [low, entries] of wikiIdx.titleFilesByLower) {
  if (entries.length !== 1) continue;
  if (wikiIdx.collidingAliasLowers.has(low)) continue;
  const title = entries[0].stem;
  if (isSingleHanChar(title)) continue;
  candidateTitles.push(title);
}

const preparedCandidates = prepareLinkifyCandidates(candidateTitles);
let targetPages = wikiIdx.pages;
if (scopeArgs.length > 0) {
  const wantedRel = new Set();
  for (const raw of scopeArgs) {
    const direct = resolve(raw);
    const items = existsSync(direct) ? [raw] : raw.split(",").map((s) => s.trim()).filter(Boolean);
    for (const it of items) {
      const cand = existsSync(resolve(it)) ? resolve(it) : resolve(wikiRoot, it);
      if (!existsSync(cand)) {
        console.error(`--scope target does not exist: ${it}`);
        process.exit(2);
      }
      wantedRel.add(relative(wikiRoot, cand).replace(/\\/g, "/"));
    }
  }
  targetPages = wikiIdx.pages.filter((p) => wantedRel.has(p.relPath));
}

let scannedCount = 0;
let skippedWatermark = 0;
let skippedNoLinkify = 0;
const pageChanges = [];

for (const page of targetPages) {
  if (/<!--\s*no-linkify\s*-->/i.test(page.content)) {
    skippedNoLinkify++;
    continue;
  }
  if (/<!--\s*archive-watermark:/.test(page.content)) {
    skippedWatermark++;
    continue;
  }
  scannedCount++;
  const res = linkifyMarkdownPage(page.content, preparedCandidates, page.stem, wikiIdx.resolveLinkTarget);
  if (res.changed) {
    pageChanges.push({
      path: page.relPath,
      filePath: page.filePath,
      added: res.addedTargets,
      newContent: res.content,
    });
  }
}

const totalLinksAdded = pageChanges.reduce((sum, c) => sum + c.added.length, 0);

if (writeMode && pageChanges.length > 0) {
  for (const ch of pageChanges) {
    writeFileSync(ch.filePath, ch.newContent, "utf8");
  }
  const logPath = join(wikiRoot, "log.md");
  if (existsSync(logPath)) {
    const curLog = readUtf8NoBom(logPath);
    const prefix = curLog.length === 0 || curLog.endsWith("\n") ? "" : "\n";
    appendFileSync(
      logPath,
      `${prefix}| ${todayYmd()} | Linkify | Auto-linked +${totalLinksAdded} wikilink(s) across ${pageChanges.length} page(s) |\n`,
      "utf8",
    );
  }
}

if (jsonMode) {
  console.log(
    JSON.stringify(
      {
        mode: writeMode ? "write" : "dry-run",
        scanned: scannedCount,
        skipped_incremental_watermark: skippedWatermark,
        skipped_no_linkify: skippedNoLinkify,
        total_links_added: totalLinksAdded,
        modified_pages: pageChanges.map((c) => ({ path: c.path, added: c.added })),
      },
      null,
      2,
    ),
  );
  process.exit(0);
}

const modeLabel = writeMode ? "write" : "dry-run";
console.log(
  `[linkify] ${modeLabel}: scanned ${scannedCount} page(s) (skipped ${skippedWatermark} incremental-watermark, ${skippedNoLinkify} no-linkify)`,
);
for (const c of pageChanges) {
  console.log(`  ${c.path}: +${c.added.length} link(s) -> ${c.added.map((t) => `[[${t}]]`).join(", ")}`);
}
if (writeMode) {
  console.log(`[linkify] total: +${totalLinksAdded} link(s) written across ${pageChanges.length} page(s).`);
} else {
  console.log(`[linkify] total: +${totalLinksAdded} link(s) across ${pageChanges.length} page(s). Re-run with --write to apply.`);
}
process.exit(0);
