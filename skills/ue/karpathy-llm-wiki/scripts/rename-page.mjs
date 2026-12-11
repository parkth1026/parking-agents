#!/usr/bin/env node
// rename-page.mjs — 原子页面重命名器（旧标题写入 aliases、改写全库正文与 index.md 非代码区入链及锚点入链、保留历史 log.md 行并追加改名记录）
// 用法:
//   node rename-page.mjs --wiki <wikiDir> --from "<Old Title>" --to "<New Title>" [--dry-run]
// 退出码: 0 = 成功，1 = 源页不存在/存在碰撞/非法标题字符，2 = 参数错误

import { appendFileSync, existsSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  buildWikiIndex,
  escapeRegExp,
  readUtf8NoBom,
  rewriteInboundLinks,
  todayYmd,
  updateFrontmatterTitleAndAliases,
} from "./lib/wiki-core.mjs";

const USAGE = 'Usage: node rename-page.mjs --wiki <wikiDir> --from "<Old Title>" --to "<New Title>" [--dry-run]';
const ILLEGAL_TITLE_CHARS = /[:?"*<>|/\\#[\]]/;

let wikiPath = null;
let fromTitle = null;
let toTitle = null;
let dryRun = false;

const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const k = argv[i];
  if (k === "--dry-run") { dryRun = true; continue; }
  const v = argv[i + 1];
  if (k === "--wiki" && v && !v.startsWith("--")) { wikiPath = v; i++; }
  else if (k === "--from" && v && !v.startsWith("--")) { fromTitle = v.trim(); i++; }
  else if (k === "--to" && v && !v.startsWith("--")) { toTitle = v.trim(); i++; }
  else {
    console.error(`Unknown or incomplete argument: ${k}\n${USAGE}`);
    process.exit(2);
  }
}

if (!wikiPath || !fromTitle || !toTitle) {
  console.error(USAGE);
  process.exit(2);
}
if (fromTitle === toTitle) {
  console.error("--from and --to titles are identical; nothing to rename.");
  process.exit(2);
}

const wikiRoot = resolve(wikiPath);
if (!existsSync(wikiRoot) || !statSync(wikiRoot).isDirectory()) {
  console.error(`Wiki directory does not exist: ${wikiPath}`);
  process.exit(1);
}

if (ILLEGAL_TITLE_CHARS.test(toTitle) || toTitle.endsWith(".")) {
  console.error(`Invalid --to title '${toTitle}': contains illegal Windows/Obsidian filename or wikilink delimiter characters`);
  process.exit(1);
}

const wikiIdx = buildWikiIndex(wikiRoot);

// 1. 定位源页面（精确匹配优先，否则要求唯一大小写不敏感匹配）
let matches = wikiIdx.pages.filter((p) => p.stem === fromTitle);
if (matches.length === 0) {
  matches = wikiIdx.pages.filter((p) => p.stem.toLowerCase() === fromTitle.toLowerCase());
}
if (matches.length === 0) {
  console.error(`Source page not found: '${fromTitle}'`);
  process.exit(1);
}
if (matches.length > 1) {
  console.error(`Ambiguous source page '${fromTitle}': ${matches.map((m) => m.relPath).join(", ")}`);
  process.exit(1);
}

const srcPage = matches[0];
const oldExactTitle = srcPage.stem;
const toLower = toTitle.toLowerCase();

// 2. 碰撞检查：新标题不得与任何其他页面的主标题或 aliases 冲突
for (const p of wikiIdx.pages) {
  if (p.filePath === srcPage.filePath) continue;
  if (p.stem.toLowerCase() === toLower) {
    console.error(`Target title '${toTitle}' collides with existing page: ${p.relPath}`);
    process.exit(1);
  }
  for (const a of p.aliases) {
    if (a.toLowerCase() === toLower) {
      console.error(`Target title '${toTitle}' collides with alias '${a}' on page: ${p.relPath}`);
      process.exit(1);
    }
  }
}

const destFilePath = join(dirname(srcPage.filePath), `${toTitle}.md`);
const destRelPath = srcPage.dir ? `${srcPage.dir}/${toTitle}.md` : `${toTitle}.md`;

// 3. 更新被改名页自身的 frontmatter (title + aliases) 与首行一级标题（若与旧标题逐字一致）
const { content: fmUpdatedContent, aliases: updatedAliases } = updateFrontmatterTitleAndAliases(
  srcPage.content,
  toTitle,
  oldExactTitle.toLowerCase() === toLower ? null : oldExactTitle,
);

const h1Re = new RegExp(`^(#[ \\t]+)${escapeRegExp(oldExactTitle)}([ \\t]*)$`, "m");
const renamedSelfContent = fmUpdatedContent.replace(h1Re, `$1${toTitle}$2`);

// 4. 收集全库正文与 index.md 的入链改写计划（不触碰 log.md 既有历史记录）
const fileRewrites = [];
let totalRewrittenLinks = 0;
let contentFilesTouched = 0;
let indexTouched = false;

for (const p of wikiIdx.pages) {
  const baseText = p.filePath === srcPage.filePath ? renamedSelfContent : p.content;
  const rw = rewriteInboundLinks(baseText, oldExactTitle, toTitle, { skipFrontmatter: true });
  if (p.filePath === srcPage.filePath) {
    if (rw.changed) {
      totalRewrittenLinks += rw.count;
      contentFilesTouched++;
    }
    fileRewrites.push({ filePath: p.filePath, isSourceSelf: true, newContent: rw.content });
  } else if (rw.changed) {
    totalRewrittenLinks += rw.count;
    contentFilesTouched++;
    fileRewrites.push({ filePath: p.filePath, isSourceSelf: false, newContent: rw.content });
  }
}

const indexPath = join(wikiRoot, "index.md");
if (existsSync(indexPath)) {
  const idxRaw = readUtf8NoBom(indexPath);
  const rwIdx = rewriteInboundLinks(idxRaw, oldExactTitle, toTitle, { skipFrontmatter: false });
  if (rwIdx.changed) {
    totalRewrittenLinks += rwIdx.count;
    indexTouched = true;
    fileRewrites.push({ filePath: indexPath, isSourceSelf: false, newContent: rwIdx.content });
  }
}

const totalFilesRewritten = contentFilesTouched + (indexTouched ? 1 : 0);

if (!dryRun) {
  // 先写回目标页内容并原子改名文件（兼容 Windows 大小写原位改名）
  const selfEdit = fileRewrites.find((r) => r.isSourceSelf);
  writeFileSync(srcPage.filePath, selfEdit.newContent, "utf8");
  if (srcPage.filePath !== destFilePath) {
    if (oldExactTitle.toLowerCase() === toLower) {
      const tmpPath = `${srcPage.filePath}.renaming-${process.pid}`;
      renameSync(srcPage.filePath, tmpPath);
      renameSync(tmpPath, destFilePath);
    } else {
      renameSync(srcPage.filePath, destFilePath);
    }
  }

  for (const rw of fileRewrites) {
    if (rw.isSourceSelf) continue;
    writeFileSync(rw.filePath, rw.newContent, "utf8");
  }

  const logPath = join(wikiRoot, "log.md");
  const logRow = `| ${todayYmd()} | Rename | Renamed [[${oldExactTitle}]] -> [[${toTitle}]] |`;
  if (existsSync(logPath)) {
    const curLog = readUtf8NoBom(logPath);
    const prefix = curLog.length === 0 || curLog.endsWith("\n") ? "" : "\n";
    appendFileSync(logPath, `${prefix}${logRow}\n`, "utf8");
  } else {
    writeFileSync(logPath, `# Wiki Log\n\n| Date | Operation | Details |\n|------|-----------|---------|\n${logRow}\n`, "utf8");
  }
}

const modePrefix = dryRun ? "[rename-page] (dry-run) " : "[rename-page] ";
console.log(`${modePrefix}${srcPage.relPath} -> ${destRelPath}`);
console.log(`  aliases updated: ${JSON.stringify(updatedAliases)}`);
console.log(
  `  rewrote inbound links: ${totalRewrittenLinks} occurrence(s) across ${totalFilesRewritten} file(s) (${indexTouched ? "index.md + " : ""}${contentFilesTouched} content page(s); log.md untouched)`,
);
if (!dryRun) console.log("  appended log.md entry");
process.exit(0);
