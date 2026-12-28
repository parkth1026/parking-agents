#!/usr/bin/env node
// 卡片门禁（#243 契约第 5 节第 1-3 条；第 4 条 path-gate 由 quick-validate 负责）。
// 退出码：0 PASS，1 FAIL / WIKI_UNREACHABLE / CONFIG_INVALID / USAGE。
import fs from "node:fs";
import path from "node:path";
import { DOMAIN_TAGS, citation, emit, findPage, loadCards, parseCli, resolveWiki, toRegex } from "./lib/core.mjs";

const USAGE = "用法: node scripts/validate-cards.mjs [--cards-dir <dir>] [--wiki-dir <dir>]";
// 卡片任一文本字段与对应 wiki 页正文的最长公共子串不得超过此长度。
const MAX_SHARED_CHARS = 30;
const RUN = MAX_SHARED_CHARS + 1;
const SLUG = "[a-z0-9]+(?:-+[a-z0-9]+)*";
const KINDS = ["concept", "principle"];
const REQUIRED_TEXT = ["cardId", "conceptId", "zh", "actionConstraint", "boundaryQuestion", "counterExample"];

const isText = (v) => typeof v === "string" && v.trim() !== "";

function regexErrors(label, sources) {
  return sources.flatMap((src) => {
    try { toRegex(src); return []; } catch (e) { return [`${label} 正则无法编译：${src}（${e.message}）`]; }
  });
}

function quizErrors(quiz) {
  if (quiz === undefined) return [];
  const opts = quiz?.options;
  const ok = isText(quiz?.prompt) && Array.isArray(opts) && opts.length >= 2
    && opts.every((o) => isText(o?.text)) && opts.filter((o) => o.correct === true).length === 1;
  return ok ? [] : ["quiz 需要 prompt、至少 2 个带 text 的选项且恰好 1 个正确项"];
}

function schemaErrors(file, card) {
  const errs = REQUIRED_TEXT.filter((k) => !isText(card[k])).map((k) => `缺少必填文本字段 ${k}`);
  if (card.cardId !== path.basename(file, ".json")) errs.push(`cardId 必须等于文件名（${file}）`);
  if (!new RegExp(`^${SLUG}$`).test(card.cardId ?? "")) errs.push("cardId 只能用小写字母、数字和连字符");
  if (card.sense !== undefined && !isText(card.sense)) errs.push("sense 必须是非空字符串");
  if (card.kind !== undefined && !KINDS.includes(card.kind)) errs.push(`kind 只能是 ${KINDS.join(" 或 ")}`);
  // 原则卡必须记下蒸馏自哪条上游原则，便于上游改动时人工比对；概念卡没有上游原则，写了就是放错类型。
  if (card.kind === "principle" && !new RegExp(`^${SLUG}:${SLUG}$`).test(card.derivedFrom ?? "")) {
    errs.push("principle 卡需要 derivedFrom，格式 <来源>:<原则名>，如 pstack:principle-prove-it-works");
  }
  if (card.kind !== "principle" && card.derivedFrom !== undefined) errs.push("只有 principle 卡可以写 derivedFrom");
  if (!Array.isArray(card.tags) || !card.tags.length) errs.push("tags 至少 1 个");
  else errs.push(...card.tags.filter((t) => !DOMAIN_TAGS.includes(t)).map((t) => `tags 含非领域 tag：${t}`));
  const t = card.triggers ?? {};
  if (!Array.isArray(t.colloquial) || !t.colloquial.length) errs.push("triggers.colloquial 至少 1 条");
  if (!Array.isArray(t.active) || !t.active.length) errs.push("triggers.active 至少 1 条");
  errs.push(...regexErrors("triggers.colloquial", t.colloquial ?? []), ...regexErrors("triggers.active", t.active ?? []));
  if (t.contextGuard !== undefined) errs.push(...regexErrors("triggers.contextGuard", [t.contextGuard]));
  if (!Array.isArray(card.evidence) || !card.evidence.length) errs.push("evidence 至少 1 条");
  for (const e of card.evidence ?? []) {
    if (!/^[BE]\d{2,3}$/.test(e?.source ?? "") || !isText(e.pages) || !isText(e.wikiPage)) errs.push(`evidence 条目不完整：${JSON.stringify(e)}`);
  }
  errs.push(...quizErrors(card.quiz));
  return errs;
}

function proseFields(card) {
  const fields = { actionConstraint: card.actionConstraint, boundaryQuestion: card.boundaryQuestion, counterExample: card.counterExample };
  if (card.quiz) {
    fields["quiz.prompt"] = card.quiz.prompt;
    card.quiz.options.forEach((o, i) => { fields[`quiz.options[${i}]`] = o.text; });
  }
  // 规范术语原词不算搬运：比对前把 conceptId 换成页面里不会出现的分隔符。
  return Object.entries(fields).map(([k, v]) => [k, v.replaceAll(card.conceptId, "\u0000")]);
}

// 每页只读一次，并预先切好全部 RUN 字长的片段，卡片增多时搬运检查仍是线性的。
function pageReader(wikiDir) {
  const cache = new Map();
  return (name) => {
    if (cache.has(name)) return cache.get(name);
    const pagePath = findPage(wikiDir, name);
    let page = null;
    if (pagePath) {
      const text = fs.readFileSync(pagePath, "utf8");
      const runs = new Set();
      for (let i = 0; i + RUN <= text.length; i++) runs.add(text.slice(i, i + RUN));
      page = { text, runs };
    }
    cache.set(name, page);
    return page;
  };
}

function firstSharedRun(text, runs) {
  for (let i = 0; i + RUN <= text.length; i++) {
    const run = text.slice(i, i + RUN);
    if (runs.has(run)) return run;
  }
  return null;
}

function wikiErrors(card, readPage) {
  const errs = [];
  const prose = proseFields(card);
  for (const e of card.evidence) {
    const page = readPage(e.wikiPage);
    if (!page) { errs.push(`evidence.wikiPage 在参考层不存在：${e.wikiPage}`); continue; }
    const anchor = citation(e);
    if (!page.text.includes(anchor)) errs.push(`锚点「${anchor}」不在页 ${e.wikiPage} 中`);
    for (const [field, text] of prose) {
      const run = firstSharedRun(text, page.runs);
      if (run) errs.push(`${field} 与页 ${e.wikiPage} 共享超过 ${MAX_SHARED_CHARS} 字的原文：「${run}」`);
    }
  }
  return errs;
}

function validateCards(entries, wiki) {
  const readPage = wiki.status === "OK" ? pageReader(wiki.dir) : null;
  const errors = [];
  const seen = new Set();
  for (const { file, card, error } of entries) {
    if (error) { errors.push({ file, msg: `JSON 无法解析：${error}` }); continue; }
    const errs = schemaErrors(file, card);
    if (seen.has(card.cardId)) errs.push("cardId 重复");
    seen.add(card.cardId);
    if (readPage && !errs.length) errs.push(...wikiErrors(card, readPage));
    errors.push(...errs.map((msg) => ({ file, msg })));
  }
  return errors;
}

const { values: opts } = parseCli(process.argv.slice(2), { "cards-dir": { type: "string" }, "wiki-dir": { type: "string" } }, USAGE);
const wiki = resolveWiki(opts["wiki-dir"]);
if (wiki.status === "WIKI_UNREACHABLE" || wiki.status === "CONFIG_INVALID") emit(wiki, 1);
const entries = loadCards(opts["cards-dir"]);
const errors = validateCards(entries, wiki);
emit({ status: errors.length ? "FAIL" : "PASS", wiki: wiki.status, checked: entries.length, errors }, errors.length ? 1 : 0);
