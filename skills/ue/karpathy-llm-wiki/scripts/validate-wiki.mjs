#!/usr/bin/env node
// validate-wiki.mjs — Wiki 校验 v7.4：8 维度综合检查 + staleness 体检 + 图结构体检 + 别名/溯源/退化/按项过期豁免
//
// 用法:
//   整库校验: node validate-wiki.mjs --wiki <path/to/wiki> [--config <config.json>] [--raw <rawDir>]... [--catalog <catalog.md>] [--accepted-issues <accepted.json>]
//   导出旧债: node validate-wiki.mjs --wiki <path/to/wiki> [--raw <rawDir>]... --export-accepted <accepted.json> [--until YYYY-MM-DD] [--reason "..."]
//   批次子集: node validate-wiki.mjs --wiki <path/to/wiki> (--files <page.md> ... | --report <round.json>) [--planned-targets <targets.txt>] [--config <config.json>]
// 退出码: 0 = PASS，1 = FAIL，2 = 参数或豁免文件格式错误

import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import {
  ACCEPTED_ISSUE_TYPES,
  EXCLUDED_SCAFFOLD_LOWER,
  NEAR_DUP_JACCARD_MIN,
  addDaysYmd,
  buildWikiIndex,
  detectDegenerateContent,
  escapeRegExp,
  jaccardSets,
  lineCount,
  maskFill,
  parseFrontmatter,
  parseSchema,
  readUtf8NoBom,
  splitAnchor,
  stripCodeSpans,
  stripFrontmatter,
  surfaceBigrams,
  todayYmd,
  walkRawFiles,
  walkWikiMd,
} from "./lib/wiki-core.mjs";

const C = {
  cyan: (s) => `\x1b[36m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  white: (s) => `\x1b[37m${s}\x1b[0m`,
};

function isValidYmd(str) {
  if (typeof str !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  const [y, m, d] = str.split("-").map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function parseArgs(argv) {
  const args = {
    wiki: null,
    config: null,
    raws: [],
    catalog: null,
    files: [],
    report: null,
    plannedTargets: null,
    acceptedIssues: null,
    exportAccepted: null,
    until: null,
    reason: null,
  };
  const takeVal = (flag, idx) => {
    const v = argv[idx];
    if (!v || v.startsWith("--")) {
      console.error(`缺少 ${flag} 参数值`);
      process.exit(2);
    }
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--wiki") args.wiki = takeVal("--wiki", ++i);
    else if (argv[i] === "--config") args.config = takeVal("--config", ++i);
    else if (argv[i] === "--raw") args.raws.push(takeVal("--raw", ++i));
    else if (argv[i] === "--catalog") args.catalog = takeVal("--catalog", ++i);
    else if (argv[i] === "--files") args.files.push(takeVal("--files", ++i));
    else if (argv[i] === "--report") args.report = takeVal("--report", ++i);
    else if (argv[i] === "--planned-targets") args.plannedTargets = takeVal("--planned-targets", ++i);
    else if (argv[i] === "--accepted-issues") args.acceptedIssues = takeVal("--accepted-issues", ++i);
    else if (argv[i] === "--export-accepted") args.exportAccepted = takeVal("--export-accepted", ++i);
    else if (argv[i] === "--until") args.until = takeVal("--until", ++i);
    else if (argv[i] === "--reason") args.reason = takeVal("--reason", ++i);
    else {
      console.error(`未知参数: ${argv[i]}`);
      process.exit(2);
    }
  }
  if (!args.wiki) {
    console.error("缺少必填参数 --wiki <path/to/wiki>");
    process.exit(2);
  }
  if (args.plannedTargets && args.files.length === 0 && !args.report) {
    console.error("--planned-targets 仅允许配合 --files 或 --report 子集校验模式使用");
    process.exit(2);
  }
  if ((args.until !== null || args.reason !== null) && !args.exportAccepted) {
    console.error("--until 与 --reason 仅配合 --export-accepted 使用");
    process.exit(2);
  }
  if (args.until !== null && !isValidYmd(args.until)) {
    console.error(`--until 必须为合法 YYYY-MM-DD 日期，收到: ${args.until}`);
    process.exit(2);
  }
  return args;
}

const isCJKName = (s) => /^[\u4e00-\u9fff]/.test(s);
const ATX_RE = /^ {0,3}#{1,6}[ \t]+(.+?)[ \t]*(?:#{1,6}[ \t]*)?$/gm;
const SETEXT_RE = /^(.+?)[ \t]*\r?\n[=-]{2,}[ \t]*$/gm;
const headingExists = (rawContent, anchor) => {
  if (!anchor) return true;
  const content = stripCodeSpans(stripFrontmatter(rawContent));
  if (anchor.startsWith("^")) {
    const id = anchor.slice(1);
    if (!id) return true;
    return new RegExp(`(?:^|[ \\t])\\^${escapeRegExp(id)}(?![A-Za-z0-9_-])`, "m").test(content);
  }
  const segs = anchor.toLowerCase().split("#").map((s) => s.trim()).filter(Boolean);
  if (segs.length === 0) return true;
  const found = new Set();
  for (const m of content.matchAll(ATX_RE)) found.add(m[1].trim().toLowerCase());
  for (const m of content.matchAll(SETEXT_RE)) found.add(m[1].trim().toLowerCase());
  return segs.every((s) => found.has(s));
};

function loadAndValidateAcceptedIssues(filePath, mustExist) {
  if (!existsSync(filePath)) {
    if (mustExist) {
      console.error(`豁免清单文件不存在: ${filePath}`);
      process.exit(2);
    }
    return [];
  }
  let doc;
  try {
    doc = JSON.parse(readUtf8NoBom(filePath));
  } catch (err) {
    console.error(`豁免清单 JSON 损坏 (${filePath}): ${err.message}`);
    process.exit(2);
  }
  if (!doc || typeof doc !== "object" || doc.schema !== "wiki-accepted-issues/1" || !Array.isArray(doc.items)) {
    console.error(`豁免清单 schema 无效 (${filePath}): 期望 schema="wiki-accepted-issues/1" 且含 items 数组`);
    process.exit(2);
  }
  for (const [idx, item] of doc.items.entries()) {
    if (!item || typeof item !== "object") {
      console.error(`豁免清单 items[${idx}] 不是对象 (${filePath})`);
      process.exit(2);
    }
    if (!ACCEPTED_ISSUE_TYPES.has(item.type)) {
      console.error(`豁免清单 items[${idx}].type 非法 '${item.type}'（仅允许 staleness / ambiguous_name / organic_orphan）`);
      process.exit(2);
    }
    if (typeof item.page !== "string" || !item.page.trim()) {
      console.error(`豁免清单 items[${idx}] 缺少非空 page 字段`);
      process.exit(2);
    }
    if (typeof item.reason !== "string" || !item.reason.trim()) {
      console.error(`豁免清单 items[${idx}] 缺少非空 reason 字段`);
      process.exit(2);
    }
    if (!isValidYmd(item.until)) {
      console.error(`豁免清单 items[${idx}].until '${item.until}' 非合法 YYYY-MM-DD 日期`);
      process.exit(2);
    }
    if (item.target !== undefined && typeof item.target !== "string") {
      console.error(`豁免清单 items[${idx}].target 必须是字符串`);
      process.exit(2);
    }
  }
  return doc.items;
}

const args = parseArgs(process.argv.slice(2));
const {
  wiki: wikiPath,
  config: configPath,
  raws: cliRawArgs,
  catalog: catalogPath,
  files: cliFiles,
  report: reportPath,
  plannedTargets: plannedTargetsPath,
  acceptedIssues: cliAcceptedIssuesPath,
  exportAccepted: exportAcceptedPath,
  until: exportUntil,
  reason: exportReason,
} = args;

const isSubsetMode = cliFiles.length > 0 || reportPath !== null;

if (catalogPath && !existsSync(catalogPath)) {
  console.error(`Catalog path does not exist: ${catalogPath}`);
  process.exit(2);
}
if (reportPath && !existsSync(reportPath)) {
  console.error(`Report path does not exist: ${reportPath}`);
  process.exit(2);
}
if (plannedTargetsPath && !existsSync(plannedTargetsPath)) {
  console.error(`Planned targets path does not exist: ${plannedTargetsPath}`);
  process.exit(2);
}

console.log(C.cyan("=== Wiki Validation Script v7.4 ==="));
if (!existsSync(wikiPath)) {
  console.error(`Wiki path does not exist: ${wikiPath}`);
  process.exit(1);
}

let maxLines = 200;
let minOutboundLinks = 2;
let minScore = 9.0;
let indexCountsAsInbound = true;
let stalenessEnforce = false;
let ambiguousNamesEnforce = false;
let organicOrphansEnforce = false;
const weights = {
  brokenLinks: 0.25, selfReferences: 0.10, orphanPages: 0.10,
  indexCompleteness: 0.15, frontmatter: 0.15, pageSize: 0.10,
  outboundLinks: 0.10, tagCompliance: 0.05,
};

if (configPath && existsSync(configPath)) {
  const config = JSON.parse(readUtf8NoBom(configPath));
  if (config.page?.maxLines) maxLines = config.page.maxLines;
  if (config.page?.minOutboundLinks) minOutboundLinks = config.page.minOutboundLinks;
  if (config.scoring?.minScore) minScore = config.scoring.minScore;
  if (config.scoring?.weights) Object.assign(weights, config.scoring.weights);
  if (typeof config.scoring?.indexCountsAsInbound === "boolean") indexCountsAsInbound = config.scoring.indexCountsAsInbound;
  if (typeof config.scoring?.stalenessEnforce === "boolean") stalenessEnforce = config.scoring.stalenessEnforce;
  if (typeof config.scoring?.ambiguousNamesEnforce === "boolean") ambiguousNamesEnforce = config.scoring.ambiguousNamesEnforce;
  if (typeof config.scoring?.organicOrphansEnforce === "boolean") organicOrphansEnforce = config.scoring.organicOrphansEnforce;
}

const schema = parseSchema(wikiPath);
const { validTags, validTypes, qualityGates } = schema;

// SCHEMA.md ## Quality Gates 按库覆盖全局默认开关（Q7 裁决）
if (typeof qualityGates.stalenessEnforce === "boolean") stalenessEnforce = qualityGates.stalenessEnforce;
if (typeof qualityGates.ambiguousNamesEnforce === "boolean") ambiguousNamesEnforce = qualityGates.ambiguousNamesEnforce;
if (typeof qualityGates.organicOrphansEnforce === "boolean") organicOrphansEnforce = qualityGates.organicOrphansEnforce;

// 豁免清单路径解析：--accepted-issues > SCHEMA.md accepted_issues > ../.wiki-work/accepted-issues.json
const resolvedAcceptedPath = cliAcceptedIssuesPath
  ? resolve(cliAcceptedIssuesPath)
  : qualityGates.acceptedIssues
    ? resolve(wikiPath, qualityGates.acceptedIssues)
    : resolve(wikiPath, "..", ".wiki-work", "accepted-issues.json");

const acceptedItems = exportAcceptedPath
  ? (cliAcceptedIssuesPath ? loadAndValidateAcceptedIssues(resolvedAcceptedPath, true) : [])
  : loadAndValidateAcceptedIssues(resolvedAcceptedPath, Boolean(cliAcceptedIssuesPath));

const wikiIdx = buildWikiIndex(wikiPath, schema);
const allFiles = wikiIdx.allFiles;
const baseName = (p) => basename(p, extname(p));
const read = readUtf8NoBom;

const reportIssues = [];
const targetFiles = [];
const targetRealpaths = new Set();
const expectedReportTitles = new Map();
const wikiRootResolved = resolve(wikiPath);
const isInsideWiki = (fp) => {
  const rel = relative(wikiRootResolved, resolve(fp));
  return rel !== "" && !rel.startsWith("..") && !rel.includes(`..${sep}`);
};

if (isSubsetMode) {
  const addTarget = (fp, label) => {
    if (!existsSync(fp) || !statSync(fp).isFile()) {
      reportIssues.push(`${label}: 文件不存在 (${fp})`);
      return null;
    }
    if (!fp.toLowerCase().endsWith(".md") || EXCLUDED_SCAFFOLD_LOWER.has(basename(fp).toLowerCase())) {
      reportIssues.push(`${label}: 不是合法的内容页 .md 文件 (${basename(fp)})`);
      return null;
    }
    if (!isInsideWiki(fp)) {
      reportIssues.push(`${label}: 文件不在 wiki 目录内 (${fp})`);
      return null;
    }
    const rp = realpathSync(fp);
    if (!targetRealpaths.has(rp)) {
      targetRealpaths.add(rp);
      targetFiles.push(fp);
    }
    return rp;
  };

  if (reportPath) {
    let rep = null;
    try {
      rep = JSON.parse(read(reportPath));
    } catch (e) {
      reportIssues.push(`报告 JSON 解析失败 (${reportPath}): ${e.message}`);
    }
    if (rep && !Array.isArray(rep.pages)) {
      reportIssues.push(`报告缺少 pages 数组 (${reportPath})`);
    } else if (rep) {
      const seenReportTitles = new Set();
      for (const [idx, pg] of rep.pages.entries()) {
        const loc = `pages[${idx}]`;
        if (!pg || typeof pg !== "object") { reportIssues.push(`${loc}: 条目不是对象`); continue; }
        for (const k of ["path", "title", "type", "desc"]) {
          if (typeof pg[k] !== "string" || !pg[k].trim()) {
            reportIssues.push(`${loc}: 缺少非空字符串字段 '${k}'`);
          }
        }
        if (typeof pg.path !== "string" || !pg.path.trim()) continue;
        const fp = resolve(wikiRootResolved, pg.path);
        const rp = addTarget(fp, loc);
        if (rp && typeof pg.title === "string" && pg.title.trim()) {
          const low = pg.title.trim().toLowerCase();
          if (seenReportTitles.has(low)) reportIssues.push(`${loc}: 报告内重复标题 '${pg.title}'`);
          seenReportTitles.add(low);
          if (baseName(fp) !== pg.title) {
            reportIssues.push(`${loc}: 报告 title '${pg.title}' 与文件名 '${baseName(fp)}' 不一致`);
          }
          expectedReportTitles.set(rp, pg.title);
        }
      }
    }
  }

  for (const rawFile of cliFiles) {
    const candidate = existsSync(rawFile) ? resolve(rawFile) : resolve(wikiRootResolved, rawFile);
    if (!existsSync(candidate)) {
      console.error(`--files 文件不存在: ${rawFile}`);
      process.exit(2);
    }
    if (!isInsideWiki(candidate)) {
      console.error(`--files 文件必须位于 --wiki 目录内: ${rawFile}`);
      process.exit(2);
    }
    addTarget(candidate, `--files ${rawFile}`);
  }
}

const plannedTargetsLower = new Set();
if (plannedTargetsPath) {
  for (const line of read(plannedTargetsPath).split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    plannedTargetsLower.add(t.toLowerCase());
  }
}
if (isSubsetMode) {
  for (const f of targetFiles) plannedTargetsLower.add(baseName(f).toLowerCase());
}

const checkFiles = isSubsetMode ? targetFiles : allFiles;
const totalPages = checkFiles.length;
if (isSubsetMode) {
  console.log(C.cyan(`Subset mode: validating ${totalPages} target page(s) (${allFiles.length} total on disk, ${plannedTargetsLower.size} planned/batch target name(s))`));
} else {
  console.log(C.green(`Found ${totalPages} wiki pages`));
}

if (totalPages === 0 && !isSubsetMode) {
  console.log(C.yellow("No wiki pages found. Nothing to validate."));
  process.exit(0);
}

const indexedPages = [];
const indexPath = join(wikiPath, "index.md");
const indexFiles = [indexPath, ...(catalogPath ? [catalogPath] : [])].filter(existsSync);
for (const file of indexFiles) {
  for (const m of read(file).matchAll(/\[\[([^\]]+)\]\]/g)) indexedPages.push(m[1]);
}

// === 维度 1: 断链 + 别名解析 ===
const brokenLinks = [];
const selfReferences = [];
const aliasLinks = [];
const allPageNames = new Map();
const pageRelPathByStem = new Map();
const inboundCount = new Map();
const organicInboundCount = new Map();
const outboundCount = new Map();

const anchorIssues = [];
const pageContentCache = new Map();
function cachedRead(name) {
  if (!pageContentCache.has(name)) {
    const f = allPageNames.get(name);
    pageContentCache.set(name, f ? read(f) : "");
  }
  return pageContentCache.get(name);
}
function checkAnchor(fromFile, linkText, canonicalPage, anchor) {
  if (headingExists(cachedRead(canonicalPage), anchor)) return;
  anchorIssues.push({ File: fromFile, Link: linkText, Target: canonicalPage });
}

for (const page of wikiIdx.pages) {
  allPageNames.set(page.stem, page.filePath);
  pageRelPathByStem.set(page.stem, page.relPath);
  inboundCount.set(page.stem, 0);
  organicInboundCount.set(page.stem, 0);
  pageContentCache.set(page.stem, page.content);
}

// 同名 basename 或多页共享/撞主标题的别名歧义（B-06）
const ambiguousNames = wikiIdx.ambiguousNames.filter((entry) => {
  if (!isSubsetMode) return true;
  return entry.Files.some((rel) => {
    const abs = join(wikiPath, rel);
    return existsSync(abs) && targetRealpaths.has(realpathSync(abs));
  });
});

let totalLinkSum = 0;

for (const file of checkFiles) {
  const pageObj = wikiIdx.pagesByPath.get(file);
  const content = pageObj ? pageObj.content : read(file);
  const proseContent = stripCodeSpans(stripFrontmatter(content));
  const currentStem = baseName(file);
  const links = [...proseContent.matchAll(/\[\[([^\]]+)\]\]/g)];
  let outbound = 0;

  for (const link of links) {
    const linkText = link[1];
    const { page: pagePart, anchor } = splitAnchor(linkText);

    const isSamePageJump = pagePart === "";
    const res = isSamePageJump ? null : wikiIdx.resolveLinkTarget(pagePart);
    const isExplicitSelf =
      !isSamePageJump &&
      (pagePart.toLowerCase() === currentStem.toLowerCase() ||
        (res && res.kind === "alias" && res.canonical.toLowerCase() === currentStem.toLowerCase()));

    if (isExplicitSelf || isSamePageJump) {
      if (isExplicitSelf) selfReferences.push({ File: basename(file), Link: linkText });
      if (anchor) checkAnchor(basename(file), linkText, currentStem, anchor);
      continue;
    }

    totalLinkSum++;
    outbound++;

    if (res.kind === "title" || res.kind === "alias") {
      const canonical = res.canonical;
      if (inboundCount.has(canonical)) {
        inboundCount.set(canonical, inboundCount.get(canonical) + 1);
        organicInboundCount.set(canonical, organicInboundCount.get(canonical) + 1);
      }
      if (anchor) checkAnchor(basename(file), linkText, canonical, anchor);
      if (res.kind === "alias") {
        aliasLinks.push({ File: basename(file), Link: linkText, Target: canonical });
      }
    } else if (res.kind === "scaffold") {
      if (anchor && !headingExists(read(res.scaffoldFile), anchor)) {
        anchorIssues.push({ File: basename(file), Link: linkText, Target: res.scaffoldLabel });
      }
    } else {
      const foundPlanned =
        res.kind === "missing" &&
        isSubsetMode &&
        !pagePart.includes("|") &&
        plannedTargetsLower.has(pagePart.toLowerCase());
      if (!foundPlanned) {
        const cands = res.kind === "colliding_alias" ? [] : wikiIdx.suggestBrokenLinkCandidates(pagePart);
        brokenLinks.push({
          File: basename(file),
          Link: linkText,
          Candidates: cands,
          CollidingAlias: res.kind === "colliding_alias",
        });
      }
    }
  }
  outboundCount.set(currentStem, outbound);
}

// index.md（及 --catalog）目录链接扫描
for (const indexFile of (isSubsetMode ? [] : indexFiles)) {
  const indexRaw = read(indexFile);
  const indexLabel = indexFile === indexPath ? "index.md" : indexFile;
  for (const match of indexRaw.matchAll(/\[\[([^\]]+)\]\]/g)) {
    const target = match[1];
    const { page: pagePart, anchor } = splitAnchor(target);
    if (pagePart === "") {
      totalLinkSum++;
      if (anchor && !headingExists(indexRaw, anchor)) {
        anchorIssues.push({ File: indexLabel, Link: target, Target: `${indexLabel} (self)` });
      }
      continue;
    }
    const res = wikiIdx.resolveLinkTarget(pagePart);
    totalLinkSum++;
    if (res.kind === "title" || res.kind === "alias") {
      const canonical = res.canonical;
      if (indexCountsAsInbound && inboundCount.has(canonical)) {
        inboundCount.set(canonical, inboundCount.get(canonical) + 1);
      }
      if (anchor) checkAnchor(indexLabel, target, canonical, anchor);
      if (res.kind === "alias") {
        aliasLinks.push({ File: indexLabel, Link: target, Target: canonical });
      }
    } else if (res.kind === "scaffold") {
      if (anchor && !headingExists(read(res.scaffoldFile), anchor)) {
        anchorIssues.push({ File: indexLabel, Link: target, Target: res.scaffoldLabel });
      }
    } else {
      const cands = res.kind === "colliding_alias" ? [] : wikiIdx.suggestBrokenLinkCandidates(pagePart);
      brokenLinks.push({
        File: indexLabel,
        Link: target,
        Candidates: cands,
        CollidingAlias: res.kind === "colliding_alias",
      });
    }
  }
}

// 脚手架文件（log.md / SCHEMA.md）活链接扫描：log.md 命中唯一 aliases 时静默通过（B-05）
for (const scaffoldName of (isSubsetMode ? [] : ["log.md", "SCHEMA.md"])) {
  const scaffoldPath = join(wikiPath, scaffoldName);
  if (!existsSync(scaffoldPath)) continue;
  const prose = stripCodeSpans(read(scaffoldPath));
  for (const m of prose.matchAll(/\[\[([^\]]+)\]\]/g)) {
    const { page: pagePart, anchor } = splitAnchor(m[1]);
    totalLinkSum++;
    if (pagePart === "") {
      if (anchor && !headingExists(prose, anchor)) {
        anchorIssues.push({ File: scaffoldName, Link: m[1], Target: `${scaffoldName} (self)` });
      }
      continue;
    }
    const res = wikiIdx.resolveLinkTarget(pagePart);
    if (res.kind === "title" || res.kind === "alias") {
      if (anchor) checkAnchor(scaffoldName, m[1], res.canonical, anchor);
      if (res.kind === "alias" && scaffoldName !== "log.md") {
        aliasLinks.push({ File: scaffoldName, Link: m[1], Target: res.canonical });
      }
    } else if (res.kind === "scaffold") {
      if (anchor && !headingExists(read(res.scaffoldFile), anchor)) {
        anchorIssues.push({ File: scaffoldName, Link: m[1], Target: res.scaffoldLabel });
      }
    } else {
      const cands = res.kind === "colliding_alias" ? [] : wikiIdx.suggestBrokenLinkCandidates(pagePart);
      brokenLinks.push({
        File: scaffoldName,
        Link: m[1],
        Candidates: cands,
        CollidingAlias: res.kind === "colliding_alias",
      });
    }
  }
}

// === 维度 3: 孤儿页 ===
const orphanPages = [];
if (!isSubsetMode) {
  for (const [page] of allPageNames) {
    if (inboundCount.get(page) === 0) orphanPages.push(page);
  }
}

// === v7: 有机孤儿（除 index.md 外零入链）===
const organicOrphans = [];
if (!isSubsetMode) {
  for (const [page] of allPageNames) {
    if (organicInboundCount.get(page) === 0) organicOrphans.push(page);
  }
}

// === 维度 4: index 完整性 ===
const missingFromIndex = [];
if (!isSubsetMode) {
  const indexedLower = new Set();
  for (const s of indexedPages) {
    const p = splitAnchor(s).page;
    if (!p) continue;
    indexedLower.add(p.toLowerCase());
    const res = wikiIdx.resolveLinkTarget(p);
    if (res.canonical) indexedLower.add(res.canonical.toLowerCase());
  }
  for (const [page] of allPageNames) {
    if (!indexedLower.has(page.toLowerCase())) missingFromIndex.push(page);
  }
}

// === 维度 5: frontmatter 有效性 + B-10 退化内容硬门 ===
const requiredFields = ["title", "type", "tags"];
const frontmatterIssues = [];
const degenerateIssues = [];

for (const file of checkFiles) {
  const pageObj = wikiIdx.pagesByPath.get(file);
  const content = pageObj ? pageObj.content : read(file);
  const fm = pageObj ? pageObj.fm : parseFrontmatter(content);
  const relLabel = pageObj ? pageObj.relPath : relative(wikiPath, file).replace(/\\/g, "/");

  for (const degErr of detectDegenerateContent(content, relLabel)) {
    degenerateIssues.push(degErr);
  }

  if (isSubsetMode) {
    const relDir = dirname(relative(wikiRootResolved, resolve(file)));
    const normDir = relDir === "." ? "" : relDir.replace(/\\/g, "/");
    if (!wikiIdx.validDirSet.has(normDir.toLowerCase())) {
      frontmatterIssues.push({
        File: basename(file),
        Issue: `Unresolvable directory '${normDir}' — place in canonical dir or declare in SCHEMA.md '## Page Directories'`,
      });
    }
  }

  if (fm.status === "missing") {
    frontmatterIssues.push({ File: basename(file), Issue: "Missing frontmatter" });
    continue;
  }
  if (fm.status === "malformed") {
    frontmatterIssues.push({ File: basename(file), Issue: "Malformed frontmatter" });
    continue;
  }

  for (const field of requiredFields) {
    if (!fm.hasKey(field)) {
      frontmatterIssues.push({ File: basename(file), Issue: `Missing field: ${field}` });
    }
  }

  const typeVal = fm.getScalar("type");
  if (typeVal && !validTypes.has(typeVal)) {
    frontmatterIssues.push({
      File: basename(file),
      Issue: `Invalid type '${typeVal}' — use a base type or declare it in SCHEMA.md '## Page Types'`,
    });
  }

  if (isSubsetMode) {
    const parsedTitle = fm.getScalar("title");
    if (parsedTitle !== null) {
      if (parsedTitle !== baseName(file)) {
        frontmatterIssues.push({
          File: basename(file),
          Issue: `Frontmatter title '${parsedTitle}' does not match filename '${baseName(file)}'`,
        });
      }
      const rp = realpathSync(file);
      if (expectedReportTitles.has(rp) && parsedTitle !== expectedReportTitles.get(rp)) {
        frontmatterIssues.push({
          File: basename(file),
          Issue: `Frontmatter title '${parsedTitle}' does not match report title '${expectedReportTitles.get(rp)}'`,
        });
      }
    }
  }
}

// === 维度 6: 页面大小 ===
const oversizedPages = [];
for (const file of checkFiles) {
  const pageObj = wikiIdx.pagesByPath.get(file);
  const lines = lineCount(pageObj ? pageObj.content : read(file));
  if (lines > maxLines) oversizedPages.push({ File: basename(file), Lines: lines, Max: maxLines });
}

// === 维度 7: 出链数量 ===
const underlinkedPages = [];
for (const [page, count] of outboundCount) {
  if (count < minOutboundLinks) underlinkedPages.push({ Page: page, Count: count, Min: minOutboundLinks });
}

// === 维度 8: 标签合规（支持单行数组与多行 YAML - item 列表，B-03）===
const invalidTags = [];
if (validTags.length > 0) {
  const validTagSet = new Set(validTags);
  for (const file of checkFiles) {
    const pageObj = wikiIdx.pagesByPath.get(file);
    const fm = pageObj ? pageObj.fm : parseFrontmatter(read(file));
    if (fm.status === "ok") {
      for (const tag of fm.getList("tags")) {
        if (tag && !validTagSet.has(tag)) {
          invalidTags.push({ File: basename(file), Tag: tag });
        }
      }
    }
  }
}

// === v7: 图结构摘要 ===
const graphEdges = new Set();
let graphDirectedEdges = 0;
for (const page of wikiIdx.pages) {
  const src = page.stem;
  const prose = stripCodeSpans(stripFrontmatter(page.content));
  for (const m of prose.matchAll(/\[\[([^\]]+)\]\]/g)) {
    const { page: pPart } = splitAnchor(m[1]);
    if (!pPart) continue;
    const res = wikiIdx.resolveLinkTarget(pPart);
    if (!res.canonical || res.canonical === src) continue;
    graphDirectedEdges++;
    graphEdges.add(src < res.canonical ? `${src}\x00${res.canonical}` : `${res.canonical}\x00${src}`);
  }
}
const graphDist = { 0: 0, 1: 0, "2-3": 0, "4-10": 0, "11+": 0 };
for (const [page] of allPageNames) {
  const d = organicInboundCount.get(page) || 0;
  graphDist[d === 0 ? 0 : d === 1 ? 1 : d <= 3 ? "2-3" : d <= 10 ? "4-10" : "11+"]++;
}
const graphHubs = [...allPageNames.keys()]
  .map((p) => ({ name: p, d: organicInboundCount.get(p) || 0 }))
  .filter((h) => h.d > 0)
  .sort((a, b) => b.d - a.d)
  .slice(0, 5);
const leafPages = graphDist[0] + graphDist[1];
const leafRatio = totalPages > 0 ? leafPages / totalPages : 0;

// === v7: 未建链提及（advisory）===
const canonicalPageStems = [...new Set(wikiIdx.pages.filter((p) => p.isResolvableDir).map((p) => p.stem))];
const mentionCandidates = canonicalPageStems
  .filter((n) => (isCJKName(n) ? n.length >= 2 : n.length >= 4))
  .sort((a, b) => b.length - a.length);
const unlinkedMentions = { total: 0, pages: 0, top: [] };
{
  const perPage = [];
  for (const page of wikiIdx.pages) {
    const pageName = page.stem;
    const linkedNames = new Set();
    for (const m of page.content.matchAll(/\[\[([^\]]+)\]\]/g)) {
      const { page: pPart } = splitAnchor(m[1]);
      if (!pPart) continue;
      linkedNames.add(pPart.split("|")[0].trim().toLowerCase());
      const res = wikiIdx.resolveLinkTarget(pPart);
      if (res.canonical) linkedNames.add(res.canonical.toLowerCase());
    }
    let prose = stripFrontmatter(page.content);
    prose = stripCodeSpans(prose).replace(/\[\[[^\]]*\]\]/g, maskFill);
    let pageTotal = 0;
    const pageNames = [];
    for (const cand of mentionCandidates) {
      let cnt = 0;
      prose = prose.replace(new RegExp(escapeRegExp(cand), "gi"), (mm) => { cnt++; return maskFill(mm); });
      if (cnt === 0) continue;
      if (cand.toLowerCase() === pageName.toLowerCase()) continue;
      if (linkedNames.has(cand.toLowerCase())) continue;
      pageTotal += cnt;
      pageNames.push(`${cand}×${cnt}`);
    }
    if (pageTotal > 0) perPage.push({ file: basename(page.filePath), total: pageTotal, names: pageNames });
  }
  unlinkedMentions.total = perPage.reduce((s, p) => s + p.total, 0);
  unlinkedMentions.pages = perPage.length;
  unlinkedMentions.top = perPage.sort((a, b) => b.total - a.total).slice(0, 20);
}

// === v7: index.md 行数 + 嵌套 vault 探测 ===
let indexLines = null;
if (existsSync(indexPath)) indexLines = lineCount(read(indexPath));

let nestedVault = null;
let nestedCollisions = [];
{
  let dir = dirname(resolve(wikiPath));
  const limit = dirname(dir);
  for (; dir !== limit; dir = dirname(dir)) {
    if (existsSync(join(dir, ".obsidian"))) { nestedVault = dir; break; }
  }
  if (nestedVault) {
    const ownLower = new Set([...allPageNames.keys()].map((p) => p.toLowerCase()));
    const seen = new Set();
    let scanned = 0;
    for (const f of walkWikiMd(nestedVault)) {
      const rel = relative(wikiPath, f);
      if (rel !== ".." && !rel.startsWith("..")) continue;
      if (EXCLUDED_SCAFFOLD_LOWER.has(basename(f).toLowerCase())) continue;
      if (++scanned > 5000) break;
      const low = basename(f, extname(f)).toLowerCase();
      if (ownLower.has(low) && !seen.has(low)) {
        seen.add(low);
        nestedCollisions.push(low);
      }
    }
    nestedCollisions.sort();
  }
}

// === v6 + B-04: 多 --raw 合并扫描 staleness ===
function inspectDir(p) {
  try {
    const real = realpathSync.native(p);
    const stat = statSync(real, { bigint: true });
    if (!stat.isDirectory()) return { ok: false, reason: "not a directory" };
    return { ok: true, real, dev: stat.dev, ino: stat.ino };
  } catch (err) {
    return { ok: false, reason: err?.code || "error" };
  }
}

function sameDir(a, b) {
  if (a.real === b.real) return true;
  return a.dev !== 0n && a.ino !== 0n && a.dev === b.dev && a.ino === b.ino;
}

function resolveRawDirs(cliRaws, wikiPath) {
  const normalize = (p) => {
    if (!p) return p;
    if (p === "~") return homedir();
    if (p.startsWith("~/") || p.startsWith("~\\")) return join(homedir(), p.slice(2));
    return p;
  };
  const empty = (skipDetail = "") => ({ rawDirs: [], skipDetail });
  const ignored = (reason) => empty(`knowledgeBase.rawDir ignored — ${reason}; pass --raw to scan evidence`);
  if (cliRaws && cliRaws.length > 0) return { rawDirs: cliRaws.map(normalize).filter(Boolean), skipDetail: "" };
  const envPath = normalize(process.env.SKILL_ENV) || join(homedir(), ".config", "parking-agents", "skill-env.json");
  let knowledgeBase;
  try {
    knowledgeBase = JSON.parse(readUtf8NoBom(envPath))?.knowledgeBase;
  } catch (err) {
    if (err?.code === "ENOENT") return empty();
    return empty(`env config is invalid or unreadable (${err?.code || err?.name || "error"}); pass --raw to scan evidence`);
  }
  const { rawDir, wikiDir } = knowledgeBase ?? {};
  const rawDirs = (Array.isArray(rawDir) ? rawDir : [rawDir])
    .filter((d) => typeof d === "string" && d.trim())
    .map(normalize);
  if (rawDirs.length === 0) return empty();
  if (typeof wikiDir !== "string" || !wikiDir.trim()) return ignored("knowledgeBase.wikiDir is not set");
  const configured = inspectDir(normalize(wikiDir));
  if (!configured.ok) return ignored(`knowledgeBase.wikiDir is unavailable (${configured.reason})`);
  const current = inspectDir(wikiPath);
  if (!current.ok) return ignored(`--wiki is unavailable (${current.reason})`);
  if (!sameDir(configured, current)) return ignored("knowledgeBase.wikiDir does not match --wiki");
  return { rawDirs, skipDetail: "" };
}

const stalePages = [];
let rawEvidenceScanned = 0;
const { rawDirs: candidateRawDirs, skipDetail: rawDirSkipDetail } = resolveRawDirs(cliRawArgs, wikiPath);
const existingRawDirs = candidateRawDirs.filter((d) => existsSync(d));

if (existingRawDirs.length > 0) {
  const pageMeta = new Map();
  for (const file of checkFiles) {
    const pObj = wikiIdx.pagesByPath.get(file);
    const fm = pObj ? pObj.fm : parseFrontmatter(read(file));
    const updRaw = fm.status === "ok" ? fm.getScalar("updated") : null;
    const updM = updRaw ? updRaw.match(/^(\d{4}-\d{2}-\d{2})/) : null;
    pageMeta.set(baseName(file).toLowerCase(), {
      name: baseName(file),
      relPath: pObj ? pObj.relPath : relative(wikiPath, file).replace(/\\/g, "/"),
      updated: updM ? updM[1] : null,
    });
  }
  const isTmpPath = (p) => p.split(/[\\/]+/).includes("tmp");
  for (const rd of existingRawDirs) {
    for (const rf of walkWikiMd(rd)) {
      if (isTmpPath(relative(rd, rf))) continue;
      rawEvidenceScanned++;
      const target = basename(rf, extname(rf)).replace(/^recurrence-/, "").toLowerCase();
      if (!pageMeta.has(target)) continue;
      const fmS = parseFrontmatter(read(rf));
      let evDate = null;
      if (fmS.status === "ok") {
        for (const f of ["recorded_at", "ingested", "date"]) {
          const val = fmS.getScalar(f);
          const m = val ? val.match(/^(\d{4}-\d{2}-\d{2})/) : null;
          if (m) { evDate = m[1]; break; }
        }
      }
      if (!evDate) evDate = todayYmd(statSync(rf).mtime);
      const meta = pageMeta.get(target);
      if (!meta.updated || evDate > meta.updated) {
        const prev = stalePages.find((s) => s.Page.toLowerCase() === target);
        const entry = {
          Page: meta.name,
          RelPath: meta.relPath,
          Evidence: basename(rf),
          EvidenceRel: relative(rd, rf).replace(/\\/g, "/"),
          EvidenceDate: evDate,
          PageUpdated: meta.updated || "(missing updated field)",
        };
        if (!prev || entry.EvidenceDate > prev.EvidenceDate) {
          if (prev) Object.assign(prev, entry);
          else stalePages.push(entry);
        }
      }
    }
  }
}

// === B-14: Unresolved Sources（advisory，不扣分、不阻断 PASS）===
const unresolvedSources = [];
const unreferencedSourcePages = [];
{
  const knownSourceKeys = new Set();
  const sourcePageRefByLower = new Map(); // lowerStem -> PageEntry

  for (const p of wikiIdx.pages) {
    knownSourceKeys.add(p.stem.toLowerCase());
    knownSourceKeys.add(`${p.stem.toLowerCase()}.md`);
    knownSourceKeys.add(p.relPath.toLowerCase());
    knownSourceKeys.add(p.relPath.replace(/\.md$/i, "").toLowerCase());
    for (const a of p.aliases) {
      knownSourceKeys.add(a.toLowerCase());
      knownSourceKeys.add(`${a.toLowerCase()}.md`);
    }
    if (p.dir.toLowerCase() === "sources" && !/<!--\s*archive-watermark:/.test(p.content)) {
      sourcePageRefByLower.set(p.stem.toLowerCase(), p);
    }
  }

  for (const rd of existingRawDirs) {
    for (const rf of walkRawFiles(rd)) {
      const base = basename(rf).toLowerCase();
      const stem = basename(rf, extname(rf)).toLowerCase();
      const rel = relative(rd, rf).replace(/\\/g, "/").toLowerCase();
      knownSourceKeys.add(base);
      knownSourceKeys.add(stem);
      knownSourceKeys.add(rel);
      knownSourceKeys.add(rel.replace(/\.[^.]+$/, ""));
    }
  }

  const referencedSourceLowers = new Set();
  for (const p of wikiIdx.pages) {
    if ((organicInboundCount.get(p.stem) || 0) > 0 && sourcePageRefByLower.has(p.stem.toLowerCase())) {
      referencedSourceLowers.add(p.stem.toLowerCase());
    }
  }

  for (const file of checkFiles) {
    const pObj = wikiIdx.pagesByPath.get(file);
    const srcList = pObj ? pObj.sources : parseFrontmatter(read(file)).getList("sources");
    for (const rawSrc of srcList) {
      const s = String(rawSrc ?? "").trim();
      if (!s || /^https?:\/\//i.test(s)) continue;
      const unwrapped = s.replace(/^\[\[|\]\]$/g, "").split("#")[0].split("|")[0].trim();
      if (!unwrapped) continue;
      const normKey = unwrapped.replace(/\\/g, "/").toLowerCase();
      const stemKey = basename(normKey, ".md").toLowerCase();

      if (sourcePageRefByLower.has(stemKey)) referencedSourceLowers.add(stemKey);
      const aliasTarget = wikiIdx.uniqueAliasByLower.get(stemKey);
      if (aliasTarget && sourcePageRefByLower.has(aliasTarget.page.stem.toLowerCase())) {
        referencedSourceLowers.add(aliasTarget.page.stem.toLowerCase());
      }

      if (!knownSourceKeys.has(normKey) && !(normKey.includes("/") && knownSourceKeys.has(basename(normKey)))) {
        unresolvedSources.push({ File: basename(file), Source: s });
      }
    }
  }

  if (!isSubsetMode) {
    for (const [low, sp] of sourcePageRefByLower) {
      if (!referencedSourceLowers.has(low)) {
        unreferencedSourcePages.push(sp.relPath);
      }
    }
    unreferencedSourcePages.sort();
  }
}

// === R4: Near-duplicate Titles（advisory，阈值 0.50）===
const nearDuplicatePairs = [];
if (!isSubsetMode && wikiIdx.pages.length > 1) {
  const contBase = (stem) => stem.replace(/（续\s*\d+）$/, "");
  const pageGrams = wikiIdx.pages.map((p) => ({
    relPath: p.relPath,
    stem: p.stem,
    base: contBase(p.stem),
    gramSets: [p.stem, ...p.aliases].map((s) => surfaceBigrams(s)).filter((g) => g.size > 0),
  }));

  for (let i = 0; i < pageGrams.length; i++) {
    for (let j = i + 1; j < pageGrams.length; j++) {
      const a = pageGrams[i];
      const b = pageGrams[j];
      if (a.base === b.base) continue; // 增量回流续页链不计近似重复
      let best = 0;
      for (const ga of a.gramSets) {
        for (const gb of b.gramSets) {
          const sc = jaccardSets(ga, gb);
          if (sc > best) best = sc;
        }
      }
      if (best >= NEAR_DUP_JACCARD_MIN) {
        nearDuplicatePairs.push({ pageA: a.relPath, pageB: b.relPath, score: best });
      }
    }
  }
  nearDuplicatePairs.sort((a, b) => b.score - a.score || a.pageA.localeCompare(b.pageA));
}

// === B-13 / AC-006: --export-accepted 导出当前存量旧债快照 ===
if (exportAcceptedPath) {
  const untilVal = exportUntil || addDaysYmd(90);
  const reasonVal = (exportReason && exportReason.trim()) || "Exported legacy baseline issues";
  const exportedItems = [];

  for (const s of [...stalePages].sort((a, b) => a.RelPath.localeCompare(b.RelPath))) {
    exportedItems.push({
      type: "staleness",
      page: s.RelPath,
      target: s.EvidenceRel || s.Evidence,
      reason: reasonVal,
      until: untilVal,
    });
  }
  for (const a of ambiguousNames) {
    exportedItems.push({
      type: "ambiguous_name",
      page: a.Name,
      target: a.Files.join(","),
      reason: reasonVal,
      until: untilVal,
    });
  }
  for (const o of [...organicOrphans].sort()) {
    exportedItems.push({
      type: "organic_orphan",
      page: pageRelPathByStem.get(o) || o,
      target: "",
      reason: reasonVal,
      until: untilVal,
    });
  }

  const outFile = resolve(exportAcceptedPath);
  mkdirSync(dirname(outFile), { recursive: true });
  const payload = {
    schema: "wiki-accepted-issues/1",
    updated_at: todayYmd(),
    items: exportedItems,
  };
  writeFileSync(outFile, JSON.stringify(payload, null, 2) + "\n", "utf8");
  console.log(C.green(`Exported ${exportedItems.length} legacy issue(s) to ${outFile} (until ${untilVal})`));
  process.exit(0);
}

// === 按项过期豁免匹配（未到期归入 Accepted Legacy Issues，过期或不在清单内照常拦截）===
const today = todayYmd();
const normSlashLower = (s) => String(s ?? "").replace(/\\/g, "/").trim().toLowerCase();
const activeAccepted = acceptedItems.filter((it) => it.until >= today);
const expiredAccepted = acceptedItems.filter((it) => it.until < today);

function findMatchingExemption(list, type, matchFn) {
  return list.find((it) => it.type === type && matchFn(it)) || null;
}

const acceptedLegacyIssues = [];
const expiredMatchedIssues = [];

const unacceptedStalePages = [];
for (const s of stalePages) {
  const matcher = (it) => {
    const pNorm = normSlashLower(it.page);
    const pageMatch =
      pNorm === normSlashLower(s.RelPath) ||
      basename(pNorm, ".md") === s.Page.toLowerCase();
    if (!pageMatch) return false;
    if (!it.target || !it.target.trim()) return true;
    const tNorm = normSlashLower(it.target);
    return (
      tNorm === normSlashLower(s.EvidenceRel) ||
      basename(tNorm) === s.Evidence.toLowerCase()
    );
  };
  const okHit = findMatchingExemption(activeAccepted, "staleness", matcher);
  if (okHit) {
    acceptedLegacyIssues.push({ type: "staleness", label: `${s.RelPath} (${s.Evidence})`, until: okHit.until, reason: okHit.reason });
  } else {
    const expHit = findMatchingExemption(expiredAccepted, "staleness", matcher);
    if (expHit) expiredMatchedIssues.push({ type: "staleness", label: s.RelPath, until: expHit.until });
    unacceptedStalePages.push(s);
  }
}

const unacceptedAmbiguousNames = [];
for (const a of ambiguousNames) {
  const matcher = (it) => {
    const pNorm = normSlashLower(it.page);
    return (
      pNorm === a.Name.toLowerCase() ||
      a.Files.some((f) => normSlashLower(f) === pNorm)
    );
  };
  const okHit = findMatchingExemption(activeAccepted, "ambiguous_name", matcher);
  if (okHit) {
    acceptedLegacyIssues.push({ type: "ambiguous_name", label: `'${a.Name}' (${a.Files.join(", ")})`, until: okHit.until, reason: okHit.reason });
  } else {
    const expHit = findMatchingExemption(expiredAccepted, "ambiguous_name", matcher);
    if (expHit) expiredMatchedIssues.push({ type: "ambiguous_name", label: a.Name, until: expHit.until });
    unacceptedAmbiguousNames.push(a);
  }
}

const unacceptedOrganicOrphans = [];
for (const o of organicOrphans) {
  const rel = pageRelPathByStem.get(o) || o;
  const matcher = (it) => {
    const pNorm = normSlashLower(it.page);
    return pNorm === normSlashLower(rel) || basename(pNorm, ".md") === o.toLowerCase();
  };
  const okHit = findMatchingExemption(activeAccepted, "organic_orphan", matcher);
  if (okHit) {
    acceptedLegacyIssues.push({ type: "organic_orphan", label: rel, until: okHit.until, reason: okHit.reason });
  } else {
    const expHit = findMatchingExemption(expiredAccepted, "organic_orphan", matcher);
    if (expHit) expiredMatchedIssues.push({ type: "organic_orphan", label: rel, until: expHit.until });
    unacceptedOrganicOrphans.push(o);
  }
}

// === 评分 ===
const dimScores = {};
dimScores.brokenLinks = brokenLinks.length === 0 ? 10 : (totalLinkSum > 0 ? Math.max(0, 10 * (1 - brokenLinks.length / totalLinkSum)) : 10);
dimScores.selfReferences = selfReferences.length === 0 ? 10 : 0;
dimScores.orphanPages = totalPages === 0 ? 10 : Math.max(0, 10 * (1 - orphanPages.length / totalPages));
dimScores.indexCompleteness = totalPages === 0 ? 10 : 10 * ((totalPages - missingFromIndex.length) / totalPages);
const pagesWithFmIssues = new Set(frontmatterIssues.map((i) => i.File)).size;
dimScores.frontmatter = totalPages === 0 ? 10 : 10 * ((totalPages - pagesWithFmIssues) / totalPages);
dimScores.pageSize = totalPages === 0 ? 10 : 10 * ((totalPages - oversizedPages.length) / totalPages);
dimScores.outboundLinks = totalPages === 0 ? 10 : 10 * ((totalPages - underlinkedPages.length) / totalPages);
dimScores.tagCompliance = validTags.length === 0 || invalidTags.length === 0 ? 10 : (() => {
  const pagesWithBadTags = new Set(invalidTags.map((i) => i.File)).size;
  return 10 * ((totalPages - pagesWithBadTags) / totalPages);
})();

let totalScore = 0;
for (const dim of Object.keys(weights)) totalScore += dimScores[dim] * weights[dim];

// === 输出报告 ===
console.log("\n" + C.cyan("=== Dimension Scores ==="));
const dimOrder = ["brokenLinks", "selfReferences", "orphanPages", "indexCompleteness", "frontmatter", "pageSize", "outboundLinks", "tagCompliance"];
const dimLabels = {
  brokenLinks: "Broken Links", selfReferences: "Self References", orphanPages: "Orphan Pages",
  indexCompleteness: "Index Completeness", frontmatter: "Frontmatter", pageSize: "Page Size",
  outboundLinks: "Outbound Links", tagCompliance: "Tag Compliance",
};
for (const dim of dimOrder) {
  const score = Math.round(dimScores[dim] * 10) / 10;
  const w = Math.round(weights[dim] * 100);
  const line = `  ${dimLabels[dim].padEnd(22)} ${String(score).padStart(5)}/10  (weight: ${w}%)`;
  console.log(score >= 9 ? C.green(line) : score >= 7 ? C.yellow(line) : C.red(line));
}

console.log("\n" + C.cyan("=== Issues ==="));
if (reportIssues.length > 0) {
  console.log(C.red(`  Report Issues (${reportIssues.length}):`));
  for (const r of reportIssues) console.log(C.red(`    ${r}`));
}
if (degenerateIssues.length > 0) {
  console.log(C.red(`  Degenerate Content (${degenerateIssues.length}):`));
  for (const d of degenerateIssues) console.log(C.red(`    ${d}`));
}
if (brokenLinks.length > 0) {
  console.log(C.red(`  Broken Links (${brokenLinks.length}):`));
  for (const b of brokenLinks) {
    let hint = "";
    if (b.CollidingAlias) {
      hint = " (ambiguous alias collision — disambiguate aliases)";
    } else if (b.Candidates && b.Candidates.length > 0) {
      hint = ` (did you mean: ${b.Candidates.map((c) => `[[${c.title}]] (${c.score.toFixed(2)})`).join(", ")})`;
    }
    console.log(C.red(`    ${b.File} -> [[${b.Link}]]${hint}`));
  }
}
if (selfReferences.length > 0) {
  console.log(C.red(`  Self References (${selfReferences.length}):`));
  for (const s of selfReferences) console.log(C.red(`    ${s.File} -> [[${s.Link}]]`));
}
if (orphanPages.length > 0) {
  console.log(C.yellow(`  Orphan Pages (${orphanPages.length}):`));
  for (const o of orphanPages) console.log(C.yellow(`    ${o}`));
}
if (missingFromIndex.length > 0) {
  console.log(C.yellow(`  Missing from Index (${missingFromIndex.length}):`));
  for (const m of missingFromIndex) console.log(C.yellow(`    ${m}`));
}
if (frontmatterIssues.length > 0) {
  console.log(C.yellow(`  Frontmatter Issues (${frontmatterIssues.length}):`));
  for (const f of frontmatterIssues) console.log(C.yellow(`    ${f.File}: ${f.Issue}`));
}
if (oversizedPages.length > 0) {
  console.log(C.yellow(`  Oversized Pages (${oversizedPages.length}):`));
  for (const o of oversizedPages) console.log(C.yellow(`    ${o.File}: ${o.Lines} lines (max: ${o.Max})`));
}
if (underlinkedPages.length > 0) {
  console.log(C.yellow(`  Under-linked Pages (${underlinkedPages.length}):`));
  for (const u of underlinkedPages) console.log(C.yellow(`    ${u.Page}: ${u.Count} links (min: ${u.Min})`));
}
if (invalidTags.length > 0) {
  console.log(C.yellow(`  Invalid Tags (${invalidTags.length}):`));
  for (const t of invalidTags) console.log(C.yellow(`    ${t.File}: tag '${t.Tag}' not in SCHEMA.md`));
}

// === v6 + B-04: staleness 报告 ===
console.log("\n" + C.cyan("=== Staleness (raw evidence vs page `updated`) ==="));
if (existingRawDirs.length === 0) {
  let missingHint = " (pass --raw or set knowledgeBase.wikiDir and knowledgeBase.rawDir)";
  if (candidateRawDirs.length > 0) missingHint = `: ${candidateRawDirs.join(", ")}`;
  else if (rawDirSkipDetail) missingHint = ` (${rawDirSkipDetail})`;
  console.log(C.yellow(`  Skipped — rawDir not found${missingHint}`));
} else {
  console.log(`  Scanned ${rawEvidenceScanned} raw evidence files (rawDir: ${existingRawDirs.join(", ")})`);
  if (stalePages.length === 0) {
    console.log(C.green("  No stale pages — wiki knowledge is not older than any raw evidence."));
  } else {
    console.log(C.yellow(`  Stale Pages (${stalePages.length}) — raw evidence newer than page knowledge:`));
    for (const s of [...stalePages].sort((a, b) => b.EvidenceDate.localeCompare(a.EvidenceDate))) {
      console.log(C.yellow(`    ${s.Page}: ${s.Evidence} (${s.EvidenceDate}) > page updated ${s.PageUpdated}`));
    }
    if (!stalenessEnforce) {
      console.log(C.yellow("  (report-only — set scoring.stalenessEnforce=true to hard-gate)"));
    }
  }
}

// === v6.2 + B-06: 同名 basename / 冲突别名歧义报告 ===
console.log("\n" + C.cyan("=== Ambiguous Page Names (duplicate basenames or colliding aliases) ==="));
if (ambiguousNames.length === 0) {
  console.log(C.green("  No ambiguous page names — every [[wikilink]] target resolves to exactly one page."));
} else {
  console.log(C.yellow(`  Ambiguous Page Names (${ambiguousNames.length}) — [[Title]] resolution is ambiguous:`));
  for (const a of ambiguousNames) console.log(C.yellow(`    '${a.Name}' used by: ${a.Files.join(", ")}`));
  if (!ambiguousNamesEnforce) {
    console.log(C.yellow("  (report-only — set scoring.ambiguousNamesEnforce=true to hard-gate)"));
  }
}

// === B-05: 唯一别名链接提示（advisory）===
console.log("\n" + C.cyan("=== Alias Links (advisory) ==="));
if (aliasLinks.length === 0) {
  console.log(C.green("  No alias links in content pages — all links use canonical primary titles."));
} else {
  console.log(C.yellow(`  Alias Links (${aliasLinks.length}) — resolved via frontmatter aliases (consider normalizing to primary title):`));
  for (const al of aliasLinks) {
    console.log(C.yellow(`    ${al.File} -> [[${al.Link}]] (canonical: [[${al.Target}]])`));
  }
}

// === v7.1: 锚点链接存在性（advisory）===
console.log("\n" + C.cyan("=== Anchor Links (advisory) ==="));
if (anchorIssues.length === 0) {
  console.log(C.green("  No broken anchors — every [[Page#heading]] target resolves to a real heading/block in the target page."));
} else {
  console.log(C.yellow(`  Broken Anchors (${anchorIssues.length}) — target page exists but the heading/block-id after '#' was not found:`));
  for (const a of anchorIssues) console.log(C.yellow(`    ${a.File} -> [[${a.Link}]] (target page: ${a.Target})`));
  console.log(C.yellow("  (advisory — not counted as broken links; fix by matching the exact heading text in the target page)"));
}

// === B-14: Unresolved Sources（advisory）===
console.log("\n" + C.cyan("=== Unresolved Sources (advisory) ==="));
if (unresolvedSources.length === 0 && unreferencedSourcePages.length === 0) {
  console.log(C.green("  All frontmatter sources resolve and every sources/ page is referenced."));
} else {
  if (unresolvedSources.length > 0) {
    console.log(C.yellow(`  Dangling Sources (${unresolvedSources.length}) — frontmatter sources: entry not found in wiki or rawDir:`));
    for (const u of unresolvedSources) {
      console.log(C.yellow(`    ${u.File}: ${u.Source}`));
    }
  }
  if (unreferencedSourcePages.length > 0) {
    console.log(C.yellow(`  Unreferenced Source Pages (${unreferencedSourcePages.length}) — zero citations in prose or sources: frontmatter:`));
    for (const sp of unreferencedSourcePages) {
      console.log(C.yellow(`    ${sp}`));
    }
  }
}

// === R4: Near-duplicate Titles（advisory）===
console.log("\n" + C.cyan("=== Near-duplicate Titles (advisory) ==="));
if (nearDuplicatePairs.length === 0) {
  console.log(C.green(`  No near-duplicate page titles above Jaccard ${NEAR_DUP_JACCARD_MIN.toFixed(2)}.`));
} else {
  console.log(C.yellow(`  Near-duplicate Titles (${nearDuplicatePairs.length} pair(s) >= ${NEAR_DUP_JACCARD_MIN.toFixed(2)}, top 20):`));
  for (const pair of nearDuplicatePairs.slice(0, 20)) {
    console.log(C.yellow(`    ${pair.pageA} <-> ${pair.pageB} (score=${pair.score.toFixed(2)})`));
  }
}

// === v7: 有机孤儿报告 ===
console.log("\n" + C.cyan("=== Organic Orphans (zero inbound excluding index.md) ==="));
if (organicOrphans.length === 0) {
  console.log(C.green("  No organic orphans — every page earns at least one inbound link from real content."));
} else {
  console.log(C.yellow(`  Organic Orphans (${organicOrphans.length}) — reachable only via index.md, invisible to the orphan check when indexCountsAsInbound=true:`));
  for (const o of organicOrphans) console.log(C.yellow(`    ${o}`));
  if (!organicOrphansEnforce) {
    console.log(C.yellow("  (report-only — set scoring.organicOrphansEnforce=true to hard-gate)"));
  }
}

// === B-13: Accepted Legacy Issues ===
if (acceptedLegacyIssues.length > 0 || expiredMatchedIssues.length > 0) {
  console.log("\n" + C.cyan("=== Accepted Legacy Issues ==="));
  if (acceptedLegacyIssues.length > 0) {
    console.log(C.green(`  Accepted Legacy Issues (${acceptedLegacyIssues.length}) — unexpired exemptions:`));
    for (const acc of acceptedLegacyIssues) {
      console.log(C.green(`    [${acc.type}] ${acc.label} (until ${acc.until} — ${acc.reason})`));
    }
  }
  if (expiredMatchedIssues.length > 0) {
    console.log(C.red(`  Expired Exemptions (${expiredMatchedIssues.length}) — active again:`));
    for (const exp of expiredMatchedIssues) {
      console.log(C.red(`    [${exp.type}] ${exp.label} (expired ${exp.until})`));
    }
  }
}

// === v7: 图结构摘要 ===
console.log("\n" + C.cyan("=== Graph Structure (content-page edges only, index.md excluded) ==="));
console.log(`  ${totalPages} nodes, ${graphEdges.size} undirected edges (${graphDirectedEdges} directed), avg organic in-degree ${(totalPages > 0 ? graphDirectedEdges / totalPages : 0).toFixed(2)}`);
console.log(`  Organic in-degree distribution: 0: ${graphDist[0]} | 1: ${graphDist[1]} | 2-3: ${graphDist["2-3"]} | 4-10: ${graphDist["4-10"]} | 11+: ${graphDist["11+"]}`);
if (graphHubs.length > 0) {
  console.log(`  Top hubs by organic inbound: ${graphHubs.map((h) => `${h.name}=${h.d}`).join(", ")}`);
}
if (leafRatio > 0.7) {
  console.log(C.yellow(`  Leaf ratio ${(leafRatio * 100).toFixed(1)}% (≤1 organic inbound) — hub-and-spoke topology; surface relationships (rosters, reporting lines, cross-references) as [[wikilinks]] or the graph stays unnavigable`));
} else {
  console.log(C.green(`  Leaf ratio ${(leafRatio * 100).toFixed(1)}% (≤1 organic inbound)`));
}

// === v7: 未建链提及报告（advisory）===
console.log("\n" + C.cyan("=== Unlinked Mentions (advisory) ==="));
if (unlinkedMentions.total === 0) {
  console.log(C.green("  No unlinked mentions — page names appearing in plain text are linked somewhere on the same page."));
} else {
  console.log(C.yellow(`  ${unlinkedMentions.total} page-name mention(s) on ${unlinkedMentions.pages} page(s) appear as plain text with zero links to that page (top 20 by count):`));
  for (const p of unlinkedMentions.top) {
    console.log(C.yellow(`    ${p.file}: ${p.total} — ${p.names.slice(0, 6).join(", ")}${p.names.length > 6 ? ", …" : ""}`));
  }
  console.log(C.yellow("  (advisory — fix by linking names in structured fields (rosters/owners/reporting lines); verbatim-quote corpora may keep some by design)"));
}

// === v7: 脚手架健康 ===
console.log("\n" + C.cyan("=== Scaffolding Health ==="));
if (indexLines === null) {
  console.log(C.yellow("  index.md not found"));
} else if (indexLines > maxLines) {
  console.log(C.yellow(`  index.md: ${indexLines} lines (max: ${maxLines}) — split into hierarchical MOC pages (per-section sub-indexes) linked from a slim index`));
} else {
  console.log(C.green(`  index.md: ${indexLines} lines (max: ${maxLines})`));
}
if (nestedVault) {
  console.log(C.yellow(`  Nested vault: wikiDir sits inside another Obsidian vault (.obsidian found at ${nestedVault})`));
  if (nestedCollisions.length > 0) {
    const sample = nestedCollisions.slice(0, 10).join(", ");
    console.log(C.yellow(`    ${nestedCollisions.length} basename collision(s) with pages in the ancestor vault: ${sample}${nestedCollisions.length > 10 ? ", …" : ""}`));
    console.log(C.yellow("    Bare [[links]] resolve ambiguously when the vault is opened from the parent — relocate the wiki or namespace the colliding pages"));
  } else {
    console.log(C.yellow("    No basename collisions with ancestor vault pages — link resolution is ambiguous only for future name overlaps"));
  }
} else {
  console.log(C.green("  No ancestor .obsidian — wikiDir is not nested inside another vault"));
}

// === 最终得分 ===
console.log("\n" + C.cyan("=== Final Score ==="));
const totalRounded = Math.round(totalScore * 10) / 10;
const stalenessFail = stalenessEnforce && unacceptedStalePages.length > 0;
const ambiguousFail = ambiguousNamesEnforce && unacceptedAmbiguousNames.length > 0;
const organicOrphansFail = !isSubsetMode && organicOrphansEnforce && unacceptedOrganicOrphans.length > 0;
const degenerateFail = degenerateIssues.length > 0;

if (isSubsetMode) {
  const subsetDefects = [];
  if (totalPages === 0 && reportIssues.length === 0) subsetDefects.push("0 target pages");
  if (reportIssues.length > 0) subsetDefects.push(`report issues: ${reportIssues.length}`);
  if (degenerateFail) subsetDefects.push(`degenerate content: ${degenerateIssues.length}`);
  if (brokenLinks.length > 0) subsetDefects.push(`broken links: ${brokenLinks.length}`);
  if (selfReferences.length > 0) subsetDefects.push(`self references: ${selfReferences.length}`);
  if (frontmatterIssues.length > 0) subsetDefects.push(`frontmatter: ${frontmatterIssues.length}`);
  if (oversizedPages.length > 0) subsetDefects.push(`oversized: ${oversizedPages.length}`);
  if (underlinkedPages.length > 0) subsetDefects.push(`under-linked: ${underlinkedPages.length}`);
  if (invalidTags.length > 0) subsetDefects.push(`invalid tags: ${invalidTags.length}`);
  if (unacceptedAmbiguousNames.length > 0) subsetDefects.push(`ambiguous names: ${unacceptedAmbiguousNames.length}`);
  if (stalenessFail) subsetDefects.push(`stale pages: ${unacceptedStalePages.length}`);
  const subsetPass = subsetDefects.length === 0;
  console.log((subsetPass ? C.green : C.red)(`  Batch Target Pages: ${totalPages}`));
  if (subsetPass) {
    console.log(C.green("  Status: PASS (subset zero-defect gate)"));
  } else {
    console.log(C.red(`  Status: FAIL (subset zero-defect gate — ${subsetDefects.join("; ")})`));
  }
  process.exit(subsetPass ? 0 : 1);
}

const pass =
  totalRounded >= minScore &&
  brokenLinks.length === 0 &&
  !degenerateFail &&
  !stalenessFail &&
  !ambiguousFail &&
  !organicOrphansFail;

console.log((totalRounded >= 9 ? C.green : totalRounded >= 7 ? C.yellow : C.red)(`  Total: ${totalScore.toFixed(2)} / 10`));
console.log(C.white(`  Threshold: ${minScore} / 10`));
if (pass) {
  console.log(C.green("  Status: PASS"));
} else if (degenerateFail) {
  console.log(C.red(`  Status: FAIL (hard gate: degenerate looping/repeated content detected in ${degenerateIssues.length} place(s))`));
} else if (organicOrphansFail) {
  console.log(C.red(`  Status: FAIL (organic orphans enforced: ${unacceptedOrganicOrphans.length} page(s) with zero inbound excluding index.md — earn real inbound links or merge them)`));
} else if (stalenessFail) {
  console.log(C.red(`  Status: FAIL (staleness enforced: ${unacceptedStalePages.length} stale pages — knowledge must be recompiled to cover newer raw evidence)`));
} else if (ambiguousFail) {
  console.log(C.red(`  Status: FAIL (ambiguous page names enforced: ${unacceptedAmbiguousNames.length} name(s) shared by multiple pages — rename one to disambiguate)`));
} else if (brokenLinks.length > 0 && totalRounded >= minScore) {
  console.log(C.red(`  Status: FAIL (hard gate: broken links must be 0 — found ${brokenLinks.length})`));
} else {
  console.log(C.red(`  Status: FAIL (score ${totalRounded} < ${minScore}; broken links: ${brokenLinks.length})`));
}

process.exit(pass ? 0 : 1);
