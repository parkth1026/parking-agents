#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { loadResolvedConfig, requireValidWikiDir, writeJsonAtomic } from "./lib/config.mjs";
import { CONCEPT_RULES } from "./lib/concept-rules.mjs";

function cleanMarkdownText(raw) {
  return raw
    .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, a, b) => b || a)
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function extractSection(markdown, heading) {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`^##\\s+${escaped}\\s*\\r?\\n([\\s\\S]*?)(?=^##\\s+|\\Z)`, "m");
  const match = markdown.match(re);
  if (!match) return "";
  const body = match[1].split(/^##\s+/m)[0];
  return cleanMarkdownText(body);
}

function extractPageCitations(markdown) {
  const cites = new Set();
  const re = /\[(B\d{2}\s+p\.\d+[^\]]*)\]/g;
  let m;
  while ((m = re.exec(markdown)) !== null) {
    cites.add(m[1].trim());
  }
  return [...cites];
}

function extractContrasts(markdown) {
  const match = markdown.match(/^##\s+对照术语\s*\r?\n([\s\S]*?)(?=^##\s+|$)/m);
  if (!match) return [];
  const names = new Set();
  const wikiLinkRe = /\[\[([^\]|]+)\]\]/g;
  let m;
  while ((m = wikiLinkRe.exec(match[1])) !== null) {
    names.add(m[1].trim());
  }
  return [...names];
}

export function parseTermPage(filePath, indexMeta = null) {
  const raw = fs.readFileSync(filePath, "utf8");
  const fileName = path.basename(filePath);
  const titleMatch = raw.match(/^title:\s*"?([^"\r\n]+)"?\s*$/m);
  const boldZhMatch = raw.match(/\*\*[^*(]+\(([^)]+)\)\*\*/);
  const sourcesLine = raw.match(/^sources:\s*\[([^\]]*)\]/m)?.[1] ?? "";
  const sourceBooks = [...sourcesLine.matchAll(/"(B\d{2}[^"]+)"/g)].map((m) => m[1]);

  return {
    fileName,
    termEn: indexMeta?.termEn ?? titleMatch?.[1]?.trim() ?? fileName.replace(/\.md$/i, ""),
    termZh: indexMeta?.termZh ?? boldZhMatch?.[1]?.trim() ?? "",
    books: indexMeta?.books?.length ? indexMeta.books : sourceBooks,
    pageCitations: extractPageCitations(raw),
    definition: extractSection(raw, "术语定义"),
    principle: extractSection(raw, "原则"),
    practice: extractSection(raw, "最佳实践"),
    exampleSummary: extractSection(raw, "原书例子"),
    contrasts: extractContrasts(raw),
  };
}

export function loadWikiCatalog(wikiTermsDir) {
  const indexPath = path.join(wikiTermsDir, "术语索引.md");
  const indexRaw = fs.readFileSync(indexPath, "utf8");
  const byFile = new Map();

  const cellRe = /\[([^\]]+)\]\(([^)\s]+\.md)\)\s*\(([^)]+)\)\s*·\s*([^|\r\n]+)/g;
  let m;
  while ((m = cellRe.exec(indexRaw)) !== null) {
    const fileName = decodeURIComponent(m[2]);
    const bookIds = [...m[4].matchAll(/\[(B\d{2})\]/g)].map((b) => b[1]);
    byFile.set(fileName, {
      termEn: m[1].trim(),
      termZh: m[3].trim(),
      books: bookIds,
    });
  }

  const entries = new Map();
  for (const entry of fs.readdirSync(wikiTermsDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".md") || entry.name === "术语索引.md") continue;
    const fullPath = path.join(wikiTermsDir, entry.name);
    const parsed = parseTermPage(fullPath, byFile.get(entry.name) ?? null);
    entries.set(entry.name.toLowerCase(), parsed);
  }

  return {
    wikiTermsDir,
    totalTerms: entries.size,
    indexedLinks: byFile.size,
    entries,
  };
}

export function enrichConceptRule(rule, catalog) {
  const page = catalog.entries.get(rule.wikiFile.toLowerCase()) ?? null;
  return {
    conceptId: rule.conceptId,
    wikiFile: rule.wikiFile,
    termEn: page?.termEn ?? rule.conceptId,
    termZh: page?.termZh || rule.fallbackZh,
    books: page?.books?.length ? page.books : [rule.fallbackBook],
    pageCitations: page?.pageCitations ?? [],
    definition: page?.definition ?? "",
    principle: page?.principle ?? "",
    practice: page?.practice ?? "",
    contrasts: page?.contrasts ?? [],
    operationalBoundaryQuestion: rule.operationalBoundaryQuestion,
    dispatchTemplate: rule.dispatchTemplate,
    quiz: rule.quiz,
  };
}

function lookupCatalog(catalog, query) {
  const q = query.trim().toLowerCase();
  const matchedRules = CONCEPT_RULES.filter((rule) => {
    const byName = rule.conceptId.toLowerCase().includes(q) || rule.fallbackZh.toLowerCase().includes(q);
    const byActive = rule.activePatterns.some((re) => re.test(query));
    const guardOk = !rule.contextGuard || rule.contextGuard.test(query);
    const byColloquial = guardOk && rule.colloquialPatterns.some((re) => re.test(query));
    return byName || byActive || byColloquial;
  }).map((r) => enrichConceptRule(r, catalog));

  const matchedPages = [];
  for (const page of catalog.entries.values()) {
    if (
      page.termEn.toLowerCase().includes(q) ||
      page.termZh.toLowerCase().includes(q) ||
      page.definition.toLowerCase().includes(q)
    ) {
      matchedPages.push(page);
    }
    if (matchedPages.length >= 10) break;
  }
  return { query, matchedConceptRules: matchedRules, matchedWikiPages: matchedPages };
}

function parseCliArgs(argv) {
  const opts = { stats: false, lookup: null, output: null, wikiTermsDir: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--stats") opts.stats = true;
    else if (arg === "--wiki-dir") opts.wikiTermsDir = argv[++i];
    else if (arg === "--lookup") opts.lookup = argv[++i];
    else if (arg === "--output") opts.output = argv[++i];
    else if (arg === "--help" || arg === "-h") {
      console.log("用法: node scripts/index-wiki.mjs [--wiki-dir <dir>] [--stats] [--lookup <词或原话>] [--output <json>]");
      process.exit(0);
    } else {
      throw new Error(`未知参数: ${arg}`);
    }
  }
  return opts;
}

let isMain = false;
if (process.argv[1]) {
  try {
    isMain = pathToFileURL(realpathSync(process.argv[1])).href === pathToFileURL(realpathSync(new URL(import.meta.url))).href;
  } catch {
    isMain = false;
  }
}

if (isMain) {
  try {
    const cli = parseCliArgs(process.argv.slice(2));
    const config = loadResolvedConfig({ wikiTermsDir: cli.wikiTermsDir });
    requireValidWikiDir(config);
    const catalog = loadWikiCatalog(config.wikiTermsDir);

    if (cli.lookup) {
      const found = lookupCatalog(catalog, cli.lookup);
      console.log(JSON.stringify(found, null, 2));
      process.exit(0);
    }

    const payload = {
      ok: true,
      wikiTermsDir: catalog.wikiTermsDir,
      totalTerms: catalog.totalTerms,
      indexedLinks: catalog.indexedLinks,
      mappedConceptRules: CONCEPT_RULES.map((r) => enrichConceptRule(r, catalog)),
    };

    if (cli.output) {
      writeJsonAtomic(path.resolve(cli.output), payload);
    }
    if (cli.stats || !cli.output) {
      console.log(JSON.stringify({
        ok: true,
        totalTerms: catalog.totalTerms,
        indexedLinks: catalog.indexedLinks,
        mappedRules: payload.mappedConceptRules.length,
        ...(cli.output ? { output: path.resolve(cli.output) } : {}),
      }, null, 2));
    }
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
