#!/usr/bin/env node
// plan-fanout.mjs — 单主多从扇出编译（Fan-out Batch Ingest）规划、归属不相交与防孪生近似查重校验器
// 用法: node scripts/batch/plan-fanout.mjs --plan <plan.json> --out <buildDir> [--wiki <wikiDir>]
// 退出码: 0 = 规划通过并生成 planned-targets.txt 与 rounds/<id>.{json,md}，1 = 存在撞名/跨目录孪生/未放行近似重名/非法文件名，2 = 参数错误

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  FANOUT_SIMILAR_JACCARD_MIN,
  buildWikiIndex,
  jaccardSets,
  normalizeIdentityTitle,
  readUtf8NoBom,
  surfaceBigrams,
} from "../lib/wiki-core.mjs";

function parseArgs(argv) {
  const args = { plan: null, out: null, wiki: null };
  const take = (flag, i) => {
    const v = argv[i];
    if (!v || v.startsWith("--")) { console.error(`缺少 ${flag} 参数值`); process.exit(2); }
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--plan") args.plan = take("--plan", ++i);
    else if (argv[i] === "--out") args.out = take("--out", ++i);
    else if (argv[i] === "--wiki") args.wiki = take("--wiki", ++i);
    else { console.error(`未知参数: ${argv[i]}`); process.exit(2); }
  }
  if (!args.plan || !args.out) {
    console.error("用法: node plan-fanout.mjs --plan <plan.json> --out <buildDir> [--wiki <wikiDir>]");
    process.exit(2);
  }
  return args;
}

const ILLEGAL_WIN_CHARS = /[:?"*<>|/\\]/;

const { plan: planPath, out: outDir, wiki: wikiDir } = parseArgs(process.argv.slice(2));
if (!existsSync(planPath)) { console.error(`Plan 文件不存在: ${planPath}`); process.exit(2); }

let plan;
try {
  plan = JSON.parse(readUtf8NoBom(planPath));
} catch (e) {
  console.error(`Plan JSON 解析失败: ${e.message}`);
  process.exit(2);
}

if (!Array.isArray(plan.rounds) || plan.rounds.length === 0) {
  console.error("Plan JSON 必须包含非空 rounds 数组");
  process.exit(2);
}

const errors = [];
const owners = new Map();             // lowerTitle -> { title, ownerRound, relPath }
const ownersByIdentity = new Map();   // normalizeIdentityTitle -> { title, ownerRound, relPath }
const existingTitles = new Map();     // lowerTitle -> { title, relPath }
const existingByIdentity = new Map(); // normalizeIdentityTitle -> Array<{ title, relPath, isAlias }>
const similarityPool = [];            // Array<{ title, relPath, gramSets: Set<string>[] }>

if (wikiDir && existsSync(wikiDir)) {
  const wikiIdx = buildWikiIndex(wikiDir);
  for (const page of wikiIdx.pages) {
    const title = page.stem;
    const low = title.toLowerCase();
    const rel = page.relPath;
    if (existingTitles.has(low)) {
      errors.push(`既有 wiki 内同名碰撞: '${title}' (${existingTitles.get(low).relPath} vs ${rel})`);
    } else {
      existingTitles.set(low, { title, relPath: rel });
    }

    const normTitle = normalizeIdentityTitle(title);
    if (normTitle) {
      if (!existingByIdentity.has(normTitle)) existingByIdentity.set(normTitle, []);
      existingByIdentity.get(normTitle).push({ title, relPath: rel, isAlias: false });
    }
    for (const alias of page.aliases) {
      const normAlias = normalizeIdentityTitle(alias);
      if (normAlias) {
        if (!existingByIdentity.has(normAlias)) existingByIdentity.set(normAlias, []);
        existingByIdentity.get(normAlias).push({ title: `${title} (alias: ${alias})`, relPath: rel, isAlias: true });
      }
    }

    const gramSets = [title, ...page.aliases].map((s) => surfaceBigrams(s)).filter((g) => g.size > 0);
    if (gramSets.length > 0) {
      similarityPool.push({ title, relPath: rel, gramSets });
    }
  }
}

for (const ex of (plan.existing || [])) {
  if (typeof ex === "string" && ex.trim()) {
    const t = ex.trim();
    const low = t.toLowerCase();
    if (!existingTitles.has(low)) {
      existingTitles.set(low, { title: t, relPath: "(plan.existing)" });
      const norm = normalizeIdentityTitle(t);
      if (norm) {
        if (!existingByIdentity.has(norm)) existingByIdentity.set(norm, []);
        existingByIdentity.get(norm).push({ title: t, relPath: "(plan.existing)", isAlias: false });
      }
      const g = surfaceBigrams(t);
      if (g.size > 0) similarityPool.push({ title: t, relPath: "(plan.existing)", gramSets: [g] });
    }
  }
}

const seenRoundIds = new Set();
for (const [rIdx, round] of plan.rounds.entries()) {
  const rid = round?.id;
  if (typeof rid !== "string" || !/^[A-Za-z0-9_-]+$/.test(rid)) {
    errors.push(`rounds[${rIdx}]: 非法或缺失轮次 id '${rid}'`);
    continue;
  }
  if (seenRoundIds.has(rid)) errors.push(`重复的轮次 id: '${rid}'`);
  seenRoundIds.add(rid);

  if (!Array.isArray(round.pages)) {
    errors.push(`轮次 ${rid}: 缺少 pages 数组`);
    continue;
  }
  for (const [pIdx, pg] of round.pages.entries()) {
    const loc = `${rid}.pages[${pIdx}]`;
    const dir = (pg?.dir ?? "").trim().replace(/^[\\/]+|[\\/]+$/g, "");
    const title = (pg?.title ?? "").trim();
    if (!title) { errors.push(`${loc}: 缺少页面 title`); continue; }
    if (ILLEGAL_WIN_CHARS.test(title) || title.endsWith(".")) {
      errors.push(`${loc}: 页面标题含 Windows/Obsidian 非法文件名字符 '${title}'（请预先替换冒号/问号等）`);
      continue;
    }
    if (dir.includes("/") || dir.includes("\\") || dir === "..") {
      errors.push(`${loc}: 目录必须是单层目录名 '${dir}'`);
      continue;
    }
    const relPath = dir ? `${dir}/${title}.md` : `${title}.md`;
    const low = title.toLowerCase();
    const normKey = normalizeIdentityTitle(title);

    // 1. 跨轮/同轮归属不相交（含空格变体归一化冲突）
    if (owners.has(low) || (normKey && ownersByIdentity.has(normKey))) {
      const prev = owners.get(low) || ownersByIdentity.get(normKey);
      errors.push(`归属冲突 (Disjoint-ownership violation): '${title}' 同时分配给 ${prev.ownerRound} (${prev.relPath}) 与 ${rid} (${relPath})`);
      continue;
    }

    // 2. 与既有库归一化同标题冲突（跨目录或空格变体无条件阻断，仅原路径 allowUpdate: true 放行）
    const identityHits = normKey ? (existingByIdentity.get(normKey) || []) : [];
    if (identityHits.length > 0) {
      const isAuthorizedInPlaceUpdate =
        Boolean(pg.allowUpdate) &&
        identityHits.some(
          (h) =>
            !h.isAlias &&
            (h.relPath === "(plan.existing)" || h.relPath.toLowerCase() === relPath.toLowerCase()) &&
            h.title.toLowerCase() === low,
        );
      if (!isAuthorizedInPlaceUpdate) {
        const hitDesc = identityHits.map((h) => `'${h.title}' (${h.relPath})`).join(", ");
        errors.push(
          `与既有页面撞名/跨目录同标题冲突 (Exact identity conflict): '${title}' 在 ${rid} (${relPath}) 拟建，但已存在于 ${hitDesc}（禁止跨目录或空格变体新建孪生页；若系原路径授权增补请指向原路径并设 allowUpdate: true）`,
        );
        continue;
      }
    } else if (existingTitles.has(low) && !pg.allowUpdate) {
      const ex = existingTitles.get(low);
      errors.push(`与既有页面撞名: '${title}' 在 ${rid} (${relPath}) 拟新建，但已存在于 ${ex.relPath}（若系授权增补请设 allowUpdate: true）`);
      continue;
    }

    // 3. 二元组 Jaccard >= 0.50 近似重名检查（未显式声明 allowSimilar: true 时阻断）
    const titleGrams = surfaceBigrams(title);
    if (!pg.allowUpdate && !pg.allowSimilar && titleGrams.size > 0) {
      let bestHit = null;
      for (const cand of similarityPool) {
        for (const cg of cand.gramSets) {
          const sc = jaccardSets(titleGrams, cg);
          if (sc >= FANOUT_SIMILAR_JACCARD_MIN && (!bestHit || sc > bestHit.score)) {
            bestHit = { title: cand.title, relPath: cand.relPath, score: sc };
          }
        }
      }
      if (bestHit) {
        errors.push(
          `近似重名拦截 (Near-duplicate title, Jaccard=${bestHit.score.toFixed(2)} >= ${FANOUT_SIMILAR_JACCARD_MIN.toFixed(2)}): '${title}' (${relPath}) 与 '${bestHit.title}' (${bestHit.relPath}) 高度相似；确认 related != same 后请显式设 allowSimilar: true`,
        );
        continue;
      }
    }

    owners.set(low, { title, ownerRound: rid, relPath });
    if (normKey) ownersByIdentity.set(normKey, { title, ownerRound: rid, relPath });
    if (titleGrams.size > 0) {
      similarityPool.push({ title, relPath, gramSets: [titleGrams] });
    }
  }
}

if (errors.length > 0) {
  console.error(`=== Batch Plan Check FAILED (${errors.length} issue(s)) ===`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

const universeMap = new Map();
for (const [low, v] of existingTitles) universeMap.set(low, v.title);
for (const [low, v] of owners) universeMap.set(low, v.title);
const allTitlesSorted = [...universeMap.values()].sort((a, b) => a.localeCompare(b));

const roundsDir = join(resolve(outDir), "rounds");
mkdirSync(roundsDir, { recursive: true });
const plannedTargetsFile = join(resolve(outDir), "planned-targets.txt");
writeFileSync(plannedTargetsFile, allTitlesSorted.join("\n") + "\n", "utf8");

for (const round of plan.rounds) {
  const rid = round.id;
  const ownLower = new Set(round.pages.map((p) => p.title.trim().toLowerCase()));
  const mustCreate = round.pages.map((p) => {
    const dir = (p.dir ?? "").trim().replace(/^[\\/]+|[\\/]+$/g, "");
    const title = p.title.trim();
    return {
      path: dir ? `${dir}/${title}.md` : `${title}.md`,
      dir,
      title,
      type: p.type || null,
      allowUpdate: Boolean(p.allowUpdate),
      allowSimilar: Boolean(p.allowSimilar),
      meta: p.meta || null,
    };
  });
  const linkOnly = allTitlesSorted.filter((t) => !ownLower.has(t.toLowerCase()));

  const roundJson = {
    round: rid,
    must_create: mustCreate,
    link_only_count: linkOnly.length,
    planned_targets_file: plannedTargetsFile,
    notes: round.notes || [],
  };
  writeFileSync(join(roundsDir, `${rid}.json`), JSON.stringify(roundJson, null, 2) + "\n", "utf8");

  const md = [
    `# ${rid} 编译清单`,
    "",
    `## 本轮必须创建/更新的页面（must_create，共 ${mustCreate.length} 页）`,
    "",
    ...mustCreate.map((p) => {
      const metaStr = p.meta ? ` | 元数据: ${JSON.stringify(p.meta)}` : "";
      const modeStr = p.allowUpdate ? " [授权更新既有页]" : p.allowSimilar ? " [已确认近似独立建页]" : "";
      return `- \`${p.path}\` (title: \`${p.title}\`${p.type ? `, type: \`${p.type}\`` : ""})${modeStr}${metaStr}`;
    }),
    "",
    `## 只允许链接、本轮不建页的目标（link_only，共 ${linkOnly.length} 页）`,
    "",
    `- 完整白名单文件：\`${plannedTargetsFile}\`（本轮之外的计划页与既有页均只链接、不创建）`,
    ...(round.notes?.length ? ["", "## 轮次说明", "", ...round.notes.map((n) => `- ${n}`)] : []),
    "",
  ];
  writeFileSync(join(roundsDir, `${rid}.md`), md.join("\n"), "utf8");
}

console.log(`=== Batch Plan OK: ${plan.rounds.length} round(s), ${owners.size} owned page(s), ${allTitlesSorted.length} total target(s) ===`);
