#!/usr/bin/env node
// find-similar.mjs — 建页前相似页预筛器（保留书名号标点的跨目录同标题冲突检测 + 二元组 Jaccard Top-5 候选）
// 用法:
//   node find-similar.mjs --wiki <wikiDir> --title "<Title>" [--aliases "a,b"] [--top 5] [--json] [--fail-on-exact]
// 退出码: 0 = 预筛完成（加 --fail-on-exact 且存在精确归一化同标题冲突时返回 1），2 = 参数错误

import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import {
  buildWikiIndex,
  jaccardSets,
  normalizeIdentityTitle,
  parseInlineYamlArray,
  surfaceBigrams,
} from "./lib/wiki-core.mjs";

const USAGE =
  'Usage: node find-similar.mjs --wiki <wikiDir> --title "<Title>" [--aliases "a,b"] [--top 5] [--json] [--fail-on-exact]';

let wikiPath = null;
let queryTitle = null;
const rawAliases = [];
let topK = 5;
let jsonMode = false;
let failOnExact = false;

const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const k = argv[i];
  if (k === "--json") { jsonMode = true; continue; }
  if (k === "--fail-on-exact") { failOnExact = true; continue; }
  const v = argv[i + 1];
  if (k === "--wiki" && v && !v.startsWith("--")) { wikiPath = v; i++; }
  else if (k === "--title" && v && !v.startsWith("--")) { queryTitle = v.trim(); i++; }
  else if (k === "--aliases" && v !== undefined && !v.startsWith("--")) { rawAliases.push(v); i++; }
  else if (k === "--top" && v && !v.startsWith("--")) {
    topK = Number(v);
    if (!Number.isInteger(topK) || topK < 1) {
      console.error(`Invalid --top value: ${v}`);
      process.exit(2);
    }
    i++;
  } else {
    console.error(`Unknown or incomplete argument: ${k}\n${USAGE}`);
    process.exit(2);
  }
}

if (!wikiPath || !queryTitle) {
  console.error(USAGE);
  process.exit(2);
}

const wikiRoot = resolve(wikiPath);
if (!existsSync(wikiRoot) || !statSync(wikiRoot).isDirectory()) {
  console.error(`Wiki directory does not exist: ${wikiPath}`);
  process.exit(1);
}

const queryAliases = [];
const seenAliasLower = new Set([queryTitle.toLowerCase()]);
for (const raw of rawAliases) {
  const parts = raw.trim().startsWith("[") && raw.trim().endsWith("]")
    ? parseInlineYamlArray(raw.trim().slice(1, -1))
    : raw.split(",");
  for (const p of parts) {
    const t = p.trim();
    if (!t) continue;
    if (seenAliasLower.has(t.toLowerCase())) continue;
    seenAliasLower.add(t.toLowerCase());
    queryAliases.push(t);
  }
}

const normalizedKey = normalizeIdentityTitle(queryTitle);
const querySurfaces = [queryTitle, ...queryAliases].map((s) => ({
  surface: s,
  normKey: normalizeIdentityTitle(s),
  grams: surfaceBigrams(s),
}));

const wikiIdx = buildWikiIndex(wikiRoot);
const exactIdentityConflicts = [];
const scoredCandidates = [];

for (const page of wikiIdx.pages) {
  const pageNorm = normalizeIdentityTitle(page.stem);
  let isExact = false;

  if (normalizedKey && pageNorm === normalizedKey) {
    exactIdentityConflicts.push({
      path: page.relPath,
      title: page.stem,
      type: page.type || "unknown",
      match_on: "normalized_title",
    });
    isExact = true;
  } else if (normalizedKey) {
    const matchedAlias = page.aliases.find((a) => normalizeIdentityTitle(a) === normalizedKey);
    if (matchedAlias) {
      exactIdentityConflicts.push({
        path: page.relPath,
        title: page.stem,
        type: page.type || "unknown",
        match_on: "normalized_alias",
      });
      isExact = true;
    }
  }

  const pageSurfaces = [page.stem, ...page.aliases];
  let bestScore = 0;
  let bestSurface = page.stem;

  for (const ps of pageSurfaces) {
    const psNorm = normalizeIdentityTitle(ps);
    const psGrams = surfaceBigrams(ps);
    for (const qs of querySurfaces) {
      let sc = 0;
      if (qs.normKey && qs.normKey === psNorm) {
        sc = 1.0;
      } else if (qs.grams.size > 0 && psGrams.size > 0) {
        sc = jaccardSets(qs.grams, psGrams);
      }
      if (sc > bestScore) {
        bestScore = sc;
        bestSurface = ps;
      }
    }
  }

  if (bestScore > 0 || isExact) {
    const finalScore = isExact ? 1.0 : Math.round(bestScore * 100) / 100;
    if (finalScore > 0) {
      scoredCandidates.push({
        path: page.relPath,
        title: page.stem,
        type: page.type || "unknown",
        score: finalScore,
        rawScore: isExact ? 1.0 : bestScore,
        matched_surface: bestSurface,
        isExact,
      });
    }
  }
}

scoredCandidates.sort(
  (a, b) => Number(b.isExact) - Number(a.isExact) || b.rawScore - a.rawScore || a.path.localeCompare(b.path),
);

const candidates = scoredCandidates.slice(0, topK).map(({ path, title, type, score, matched_surface }) => ({
  path,
  title,
  type,
  score,
  matched_surface,
}));

const payload = {
  query: { title: queryTitle, aliases: queryAliases },
  normalized_key: normalizedKey,
  exact_identity_conflicts: exactIdentityConflicts,
  candidates,
};

if (jsonMode) {
  console.log(JSON.stringify(payload, null, 2));
  process.exit(failOnExact && exactIdentityConflicts.length > 0 ? 1 : 0);
}

const aliasNote = queryAliases.length > 0 ? ` (aliases: ${queryAliases.join(", ")})` : "";
console.log(`[find-similar] query="${queryTitle}"${aliasNote}`);
for (const conflict of exactIdentityConflicts) {
  console.log(
    `  EXACT IDENTITY CONFLICT: ${conflict.path} (type=${conflict.type}, match=${conflict.match_on}) -> 禁止跨目录另建孪生页，请直接更新该页`,
  );
}
if (candidates.length === 0) {
  console.log("  No similar existing pages found.");
} else {
  candidates.forEach((c, idx) => {
    const hint = c.score < 1.0 ? " — related != same: 若非同一事物（不同版本/竞品/上下位概念）请独立建页" : "";
    console.log(
      `  ${idx + 1}. ${c.path.padEnd(34)} score=${c.score.toFixed(2)}  [${c.type}]${hint}`,
    );
  });
}

process.exit(failOnExact && exactIdentityConflicts.length > 0 ? 1 : 0);
