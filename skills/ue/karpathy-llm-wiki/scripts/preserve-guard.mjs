#!/usr/bin/env node
// preserve-guard.mjs — 拆页与改写知识保全守卫（表格首非空列、列表项、出链、含数字陈述句四类锚点 + 复读退化拦截）
// 用法:
//   node preserve-guard.mjs snapshot --page <file> --out <before.json> [--wiki <wikiDir>]
//   node preserve-guard.mjs check --before <before.json> --after <p1>[,<p2>...] --mode <split|update> [--allow-drop-reason "..."] [--json]
// 退出码: 0 = PASS，1 = 丢失锚点或检出退化文本，2 = 参数或快照格式错误

import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, relative, resolve } from "node:path";
import {
  CANONICAL_DIRS,
  detectDegenerateContent,
  extractPreserveAnchors,
  readUtf8NoBom,
} from "./lib/wiki-core.mjs";

const USAGE =
  "Usage: node preserve-guard.mjs snapshot --page <file> --out <before.json> | check --before <before.json> --after <p1>[,<p2>...] --mode <split|update> [--allow-drop-reason <reason>] [--json]";

function failUsage(msg) {
  console.error(msg ? `${msg} (${USAGE})` : USAGE);
  process.exit(2);
}

const argv = process.argv.slice(2);
const subcmd = argv[0];
if (subcmd !== "snapshot" && subcmd !== "check") {
  failUsage();
}

function inferSourcePageLabel(pagePath, wikiDir) {
  const abs = resolve(pagePath);
  if (wikiDir && existsSync(wikiDir)) {
    return relative(resolve(wikiDir), abs).replace(/\\/g, "/");
  }
  const parentName = basename(dirname(abs));
  const grandParent = dirname(dirname(abs));
  if (
    CANONICAL_DIRS.includes(parentName.toLowerCase()) ||
    existsSync(resolve(grandParent, "SCHEMA.md")) ||
    existsSync(resolve(grandParent, "index.md"))
  ) {
    return `${parentName}/${basename(abs)}`;
  }
  return basename(abs);
}

if (subcmd === "snapshot") {
  let pagePath = null;
  let outPath = null;
  let wikiDir = null;
  for (let i = 1; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === "--page" && v && !v.startsWith("--")) { pagePath = v; i++; }
    else if (k === "--out" && v && !v.startsWith("--")) { outPath = v; i++; }
    else if (k === "--wiki" && v && !v.startsWith("--")) { wikiDir = v; i++; }
    else failUsage(`Unknown or incomplete flag: ${k}`);
  }
  if (!pagePath || !outPath) failUsage("Missing --page or --out");
  const absPage = resolve(pagePath);
  if (!existsSync(absPage) || !statSync(absPage).isFile()) {
    failUsage(`Source page does not exist: ${pagePath}`);
  }

  const content = readUtf8NoBom(absPage);
  const extracted = extractPreserveAnchors(content);
  const sourceLabel = inferSourcePageLabel(absPage, wikiDir);
  const snapshot = {
    schema: "preserve-snapshot/1",
    created_at: new Date().toISOString(),
    source_page: sourceLabel,
    char_count: [...content].length,
    anchors: {
      table_rows: extracted.table_rows,
      list_items: extracted.list_items,
      outlinks: extracted.outlinks,
      numeric_facts: extracted.numeric_facts,
    },
  };

  const absOut = resolve(outPath);
  mkdirSync(dirname(absOut), { recursive: true });
  writeFileSync(absOut, JSON.stringify(snapshot, null, 2) + "\n", "utf8");
  console.log(
    `[preserve-guard] snapshot saved: ${sourceLabel} (${extracted.table_rows.length} table rows, ${extracted.list_items.length} list items, ${extracted.outlinks.length} outlinks, ${extracted.numeric_facts.length} numeric facts)`,
  );
  process.exit(0);
}

// subcmd === "check"
let beforePath = null;
const rawAfterArgs = [];
let mode = null;
let allowDropReason = null;
let jsonMode = false;

for (let i = 1; i < argv.length; i++) {
  const k = argv[i];
  if (k === "--json") { jsonMode = true; continue; }
  const v = argv[i + 1];
  if (k === "--before" && v && !v.startsWith("--")) { beforePath = v; i++; }
  else if (k === "--after" && v && !v.startsWith("--")) { rawAfterArgs.push(v); i++; }
  else if (k === "--mode" && v && !v.startsWith("--")) { mode = v; i++; }
  else if (k === "--allow-drop-reason" && v && !v.startsWith("--")) { allowDropReason = v; i++; }
  else failUsage(`Unknown or incomplete flag: ${k}`);
}

if (!beforePath || rawAfterArgs.length === 0 || !["split", "update"].includes(mode)) {
  failUsage("Missing required --before, --after, or --mode <split|update>");
}
if (mode === "split" && allowDropReason !== null) {
  failUsage("--allow-drop-reason is only permitted in --mode update (split requires 0 anchor loss)");
}

const absBefore = resolve(beforePath);
if (!existsSync(absBefore) || !statSync(absBefore).isFile()) {
  failUsage(`Snapshot file does not exist: ${beforePath}`);
}

let snap;
try {
  snap = JSON.parse(readUtf8NoBom(absBefore));
} catch (err) {
  failUsage(`Invalid snapshot JSON: ${err.message}`);
}
if (
  !snap ||
  snap.schema !== "preserve-snapshot/1" ||
  !snap.anchors ||
  !Array.isArray(snap.anchors.table_rows) ||
  !Array.isArray(snap.anchors.list_items) ||
  !Array.isArray(snap.anchors.outlinks) ||
  !Array.isArray(snap.anchors.numeric_facts)
) {
  failUsage("Unsupported or malformed snapshot schema (expected preserve-snapshot/1)");
}

const afterFiles = [];
for (const raw of rawAfterArgs) {
  const direct = resolve(raw);
  if (existsSync(direct) && statSync(direct).isFile()) {
    afterFiles.push(direct);
    continue;
  }
  const parts = raw.split(",").map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) failUsage("Empty --after file list");
  for (const p of parts) {
    const abs = resolve(p);
    if (!existsSync(abs) || !statSync(abs).isFile()) {
      failUsage(`Target --after file does not exist: ${p}`);
    }
    afterFiles.push(abs);
  }
}

const unionTableRows = new Set();
const unionListItems = new Set();
const unionOutlinksLower = new Set();
const unionNumericFacts = new Set();
const fullNormalizedChunks = [];
const qualityErrors = [];

for (const fp of afterFiles) {
  const content = readUtf8NoBom(fp);
  const label = inferSourcePageLabel(fp, null);
  for (const err of detectDegenerateContent(content, label)) {
    qualityErrors.push(err);
  }
  const ext = extractPreserveAnchors(content);
  for (const r of ext.table_rows) unionTableRows.add(r);
  for (const l of ext.list_items) unionListItems.add(l);
  for (const o of ext.outlinks) unionOutlinksLower.add(o.toLowerCase());
  for (const n of ext.numeric_facts) unionNumericFacts.add(n);
  if (ext.normalizedFullText) fullNormalizedChunks.push(ext.normalizedFullText);
}

const combinedNormalizedBody = fullNormalizedChunks.join("\n");

const missing = {
  table_rows: snap.anchors.table_rows.filter((r) => !unionTableRows.has(r)),
  list_items: snap.anchors.list_items.filter((l) => !unionListItems.has(l)),
  outlinks: snap.anchors.outlinks.filter((o) => !unionOutlinksLower.has(o.toLowerCase())),
  numeric_facts: snap.anchors.numeric_facts.filter(
    (n) => !unionNumericFacts.has(n) && !combinedNormalizedBody.includes(n),
  ),
};

const totalAnchors =
  snap.anchors.table_rows.length +
  snap.anchors.list_items.length +
  snap.anchors.outlinks.length +
  snap.anchors.numeric_facts.length;
const missingCount =
  missing.table_rows.length +
  missing.list_items.length +
  missing.outlinks.length +
  missing.numeric_facts.length;

const dropWaived = mode === "update" && Boolean(allowDropReason && allowDropReason.trim());
const failed = (!dropWaived && missingCount > 0) || qualityErrors.length > 0;

if (jsonMode) {
  const result = {
    status: failed ? "FAIL" : "PASS",
    mode,
    ...(dropWaived && missingCount > 0 ? { allow_drop_reason: allowDropReason.trim() } : {}),
    missing,
    quality_errors: qualityErrors,
  };
  console.log(JSON.stringify(result, null, 2));
  process.exit(failed ? 1 : 0);
}

if (failed) {
  console.log(
    `FAIL [preserve-guard] mode=${mode} missing ${missingCount} anchor(s)${qualityErrors.length ? `, ${qualityErrors.length} quality error(s)` : ""}:`,
  );
  for (const r of missing.table_rows) console.log(`  - [table_row] ${r}`);
  for (const l of missing.list_items) console.log(`  - [list_item] ${l}`);
  for (const o of missing.outlinks) console.log(`  - [outlink] ${o}`);
  for (const n of missing.numeric_facts) console.log(`  - [numeric_fact] ${n}`);
  for (const q of qualityErrors) console.log(`  - [quality_error] ${q}`);
  process.exit(1);
}

const preservedCount = totalAnchors - missingCount;
const waiveNote = dropWaived && missingCount > 0 ? ` (${missingCount} waived: ${allowDropReason.trim()})` : "";
console.log(
  `ok   [preserve-guard] mode=${mode} ${preservedCount}/${totalAnchors} anchors preserved${waiveNote}, 0 quality errors`,
);
process.exit(0);
