#!/usr/bin/env node
// engineering-canon 唯一对外接口。输出一律 stdout JSON。
// 退出码：0 命中（match 未命中也是 0），2 NOT_COVERED，1 WIKI_UNREACHABLE / CONFIG_INVALID / CARDS_INVALID / USAGE。
import fs from "node:fs";
import path from "node:path";
import {
  DOMAIN_TAGS, UNAVAILABLE, citation, emit, findPage, frontmatterTags, howItWorks, listMarkdown, loadCards, parseCli, resolveWiki, toRegex,
} from "./lib/core.mjs";

const USAGE = "用法: node scripts/canon.mjs <cards | match --text <原话> | scan --file <文档>... | lookup --q <词或原话> | moc --tag <领域tag>> [--wiki-dir <dir>] [--cards-dir <dir>]";
const MAX_REFERENCE_HITS = 6;

// 按 wiki index.md 的 Query protocol 排序：完全同名 > 标题包含 > 描述包含。
const INDEX_RANKS = [
  { matchedBy: "index-exact", test: (e, q) => e.lowerName === q },
  { matchedBy: "index-title", test: (e, q) => e.lowerName.includes(q) },
  { matchedBy: "index-description", test: (e, q) => e.lowerDesc.includes(q) },
];

function cardMatchesText(card, text) {
  const { colloquial, contextGuard } = card.triggers;
  if (contextGuard && !toRegex(contextGuard).test(text)) return false;
  return colloquial.some((src) => toRegex(src).test(text));
}

function paragraphs(lines) {
  const out = [];
  let start = -1;
  lines.forEach((line, i) => {
    if (line.trim() && start < 0) start = i;
    if (!line.trim() && start >= 0) { out.push([start, i]); start = -1; }
  });
  if (start >= 0) out.push([start, lines.length]);
  return out;
}

function compileTriggers(card) {
  const { active, colloquial, contextGuard } = card.triggers;
  return { cardId: card.cardId, guard: contextGuard && toRegex(contextGuard), active: active.map(toRegex), colloquial: colloquial.map(toRegex) };
}

function lineVia(m, line) {
  if (m.active.some((re) => re.test(line))) return "active";
  if (m.colloquial.some((re) => re.test(line))) return "colloquial";
  return null;
}

// 设计文档既可能写出规范原词，也可能只描述失败现象。逐行匹配以便定位到具体 AC 行；
// 义项守卫（contextGuard）看整段，因为分辨义项的上下文常在相邻行。
// 跳过 Markdown 标题：「## 前置条件」这类小节名只是结构，不是在讨论该概念。
function scanDocument(file, matchers) {
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
  const hits = [];
  for (const [from, to] of paragraphs(lines)) {
    const para = lines.slice(from, to).join("\n");
    const eligible = matchers.filter((m) => !m.guard || m.guard.test(para));
    for (let i = from; i < to; i++) {
      if (/^\s*#{1,6}\s/.test(lines[i])) continue;
      for (const m of eligible) {
        const via = lineVia(m, lines[i]);
        if (via) hits.push({ cardId: m.cardId, file, line: i + 1, via });
      }
    }
  }
  return hits;
}

function cardMatchesQuery(card, q) {
  return [card.cardId, card.conceptId.toLowerCase(), card.zh].includes(q.toLowerCase())
    || card.triggers.active.some((src) => toRegex(src).test(q));
}

function cardReferences(cards, wiki) {
  if (wiki.status !== "OK") return UNAVAILABLE;
  const pages = [...new Set(cards.flatMap((c) => c.evidence.map((e) => e.wikiPage)))];
  return pages.map((wikiPage) => ({ wikiPage, path: findPage(wiki.dir, wikiPage) }));
}

function searchWiki(wikiDir, q) {
  const lower = q.toLowerCase();
  const entries = [...fs.readFileSync(path.join(wikiDir, "index.md"), "utf8").matchAll(/^- \[\[(.+?)\]\] — (.*)$/gm)]
    .map(([, name, desc]) => ({ name, lowerName: name.toLowerCase(), lowerDesc: desc.toLowerCase() }));
  const hits = [];
  const seen = new Set();
  for (const { matchedBy, test } of INDEX_RANKS) {
    for (const e of entries) {
      if (hits.length === MAX_REFERENCE_HITS) break;
      if (seen.has(e.name) || !test(e, lower)) continue;
      seen.add(e.name);
      const pagePath = findPage(wikiDir, e.name);
      if (pagePath) hits.push({ name: e.name, path: pagePath, matchedBy });
    }
  }
  if (!hits.length) {
    const termsDir = path.join(wikiDir, "terms");
    for (const f of listMarkdown(termsDir)) {
      if (hits.length === MAX_REFERENCE_HITS) break;
      const pagePath = path.join(termsDir, f);
      if (fs.readFileSync(pagePath, "utf8").toLowerCase().includes(lower)) {
        hits.push({ name: path.basename(f, ".md"), path: pagePath, matchedBy: "term-body" });
      }
    }
  }
  const [top, ...rest] = hits;
  if (!top) return null;
  return {
    wikiPage: top.name,
    path: top.path,
    matchedBy: top.matchedBy,
    howItWorks: howItWorks(fs.readFileSync(top.path, "utf8")),
    alternatives: rest.map((h) => h.name),
  };
}

const { values: opts, positionals } = parseCli(process.argv.slice(2), {
  text: { type: "string" }, q: { type: "string" }, tag: { type: "string" }, file: { type: "string", multiple: true },
  "wiki-dir": { type: "string" }, "cards-dir": { type: "string" },
}, USAGE);
const cmd = positionals[0];

const entries = loadCards(opts["cards-dir"]);
const broken = entries.filter((e) => e.error);
if (broken.length) emit({ status: "CARDS_INVALID", errors: broken, message: "先运行 validate-cards.mjs 修复卡片" }, 1);
// 卡片文件可省略 kind，输出统一补齐，下游只需认 concept / principle 两个值。
const cards = entries.map((e) => ({ ...e.card, kind: e.card.kind ?? "concept", citations: e.card.evidence.map(citation) }));

if (cmd === "cards") emit({ status: "OK", cards }, 0);

if (cmd === "match" && opts.text?.trim()) {
  emit({ status: "OK", cards: cards.filter((c) => cardMatchesText(c, opts.text)) }, 0);
}

if (cmd === "scan" && opts.file?.length) {
  const missing = opts.file.filter((f) => !fs.statSync(f, { throwIfNoEntry: false })?.isFile());
  if (missing.length) emit({ status: "USAGE", message: `文件不存在：${missing.join("、")}` }, 1);
  const matchers = cards.map(compileTriggers);
  const byCard = new Map();
  for (const h of opts.file.flatMap((f) => scanDocument(f, matchers))) byCard.set(h.cardId, [...(byCard.get(h.cardId) ?? []), h]);
  emit({ status: "OK", cards: cards.filter((c) => byCard.has(c.cardId)).map((c) => ({ ...c, hits: byCard.get(c.cardId) })) }, 0);
}

// 只有 lookup / moc 用到参考层；卡片层命令不受 wiki 配置影响。配置写错时这里必须失败，不能静默退回卡片层。
const wiki = resolveWiki(opts["wiki-dir"]);
if (wiki.status === "WIKI_UNREACHABLE") {
  emit({ status: "WIKI_UNREACHABLE", wikiDir: wiki.dir, via: wiki.via, message: "wikiDir 下找不到 index.md，请修正配置或删除 wikiDir 以只用卡片层" }, 1);
}
if (wiki.status === "CONFIG_INVALID") emit(wiki, 1);

const query = opts.q?.trim();
if (cmd === "lookup" && query) {
  const hits = cards.filter((c) => cardMatchesQuery(c, query));
  if (hits.length) emit({ status: "HIT", layer: "card", cards: hits, reference: cardReferences(hits, wiki) }, 0);
  if (wiki.status !== "OK") emit({ status: "NOT_COVERED", query, reference: UNAVAILABLE }, 2);
  const found = searchWiki(wiki.dir, query);
  if (found) emit({ status: "HIT", layer: "reference", ...found }, 0);
  emit({ status: "NOT_COVERED", query }, 2);
}

if (cmd === "moc" && opts.tag) {
  if (!DOMAIN_TAGS.includes(opts.tag)) emit({ status: "USAGE", message: `未知领域 tag：${opts.tag}`, domainTags: DOMAIN_TAGS }, 1);
  const tagged = cards.filter((c) => c.tags.includes(opts.tag));
  let mocs = UNAVAILABLE;
  if (wiki.status === "OK") {
    const conceptsDir = path.join(wiki.dir, "concepts");
    mocs = listMarkdown(conceptsDir)
      .filter((f) => frontmatterTags(fs.readFileSync(path.join(conceptsDir, f), "utf8")).includes(opts.tag))
      .map((f) => ({ wikiPage: path.basename(f, ".md"), path: path.join(conceptsDir, f) }));
  }
  if (!tagged.length && !(mocs !== UNAVAILABLE && mocs.length)) emit({ status: "NOT_COVERED", tag: opts.tag, mocs }, 2);
  emit({ status: "HIT", tag: opts.tag, cards: tagged, mocs }, 0);
}

emit({ status: "USAGE", message: USAGE }, 1);
