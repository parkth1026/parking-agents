// wiki-core.mjs — karpathy-llm-wiki 零依赖共享解析与相似度内核
// 供 validate-wiki.mjs、plan-fanout.mjs、preserve-guard.mjs、linkify.mjs、rename-page.mjs、find-similar.mjs 共用。
// 仅依赖 Node 内置模块。

import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, extname, join, relative } from "node:path";

// ---- 契约锁定的数值门槛常量（C2 裁决：严禁调宽）----
export const BROKEN_LINK_JACCARD_MIN = 0.45;
export const FANOUT_SIMILAR_JACCARD_MIN = 0.50;
export const NEAR_DUP_JACCARD_MIN = 0.50;
export const DEGENERATE_BLOCK_LEN = 64;

export const EXCLUDED_SCAFFOLD_LOWER = new Set(["schema.md", "index.md", "log.md"]);
export const CANONICAL_DIRS = ["entities", "concepts", "sources", "comparisons", "queries"];
export const BASE_TYPES = ["entity", "concept", "source", "comparison", "query"];
export const ACCEPTED_ISSUE_TYPES = new Set(["staleness", "ambiguous_name", "organic_orphan"]);

export const readUtf8NoBom = (p) => readFileSync(p, "utf8").replace(/^\uFEFF/, "");

export const escapeRegExp = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const maskFill = (m) => "\x00".repeat(m.length);

export function todayYmd(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function addDaysYmd(days, base = new Date()) {
  const d = new Date(base.getTime() + days * 86400 * 1000);
  return todayYmd(d);
}

export function lineCount(content) {
  const lines = content.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines.length;
}

// 目录环安全的 .md 遍历（跳过 raw / node_modules / 隐藏目录）
export function walkWikiMd(dir, _seen) {
  if (!existsSync(dir)) return [];
  const seen = _seen || new Set();
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    let rp;
    try { rp = realpathSync(p); } catch { continue; }
    if (seen.has(rp)) continue;
    seen.add(rp);
    let st;
    try { st = statSync(p); } catch { continue; }
    if (st.isDirectory()) {
      if (name === "raw" || name === "node_modules" || name.startsWith(".")) continue;
      for (const m of walkWikiMd(p, seen)) out.push(m);
    } else if (name.toLowerCase().endsWith(".md")) {
      out.push(p);
    }
  }
  return out;
}

// 遍历证据目录下全部非 tmp/ 非隐藏文件（供 Unresolved Sources 校验使用）
export function walkRawFiles(dir, _seen) {
  if (!existsSync(dir)) return [];
  const seen = _seen || new Set();
  const out = [];
  for (const name of readdirSync(dir)) {
    if (name === "tmp" || name === "node_modules" || name.startsWith(".")) continue;
    const p = join(dir, name);
    let rp;
    try { rp = realpathSync(p); } catch { continue; }
    if (seen.has(rp)) continue;
    seen.add(rp);
    let st;
    try { st = statSync(p); } catch { continue; }
    if (st.isDirectory()) {
      for (const f of walkRawFiles(p, seen)) out.push(f);
    } else if (st.isFile()) {
      out.push(p);
    }
  }
  return out;
}

// ---- 代码区与 Frontmatter 遮蔽 ----
export function stripCodeSpans(content) {
  return content
    .replace(/```[\s\S]*?(```|$)/g, maskFill)
    .replace(/~~~[\s\S]*?(~~~|$)/g, maskFill)
    .replace(/`+[^`\n]*`+/g, maskFill);
}

export function stripFrontmatter(content) {
  return content.replace(/^---\s*\r?\n(?:[\s\S]*?\r?\n)?---(?:\r?\n|$)/, "");
}

// 锚点链接拆解：[[Page#H|alias]] -> { page: "Page", anchor: "H" }；无锚点 [[Page|alias]] 不剥 |（保持 N7 规范）
export function splitAnchor(raw) {
  const i = raw.indexOf("#");
  if (i === -1) return { page: raw.trim(), anchor: null };
  let anchor = raw.slice(i + 1);
  const bar = anchor.indexOf("|");
  if (bar !== -1) anchor = anchor.slice(0, bar);
  return { page: raw.slice(0, i).trim(), anchor: anchor.trim() };
}

// ---- Frontmatter 解析（单行数组 + 多行 YAML 块列表）----
export function unquoteYamlScalar(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  if ((s.startsWith('"') && s.endsWith('"') && s.length >= 2) ||
      (s.startsWith("'") && s.endsWith("'") && s.length >= 2)) {
    const q = s[0];
    const inner = s.slice(1, -1);
    return q === '"' ? inner.replace(/\\"/g, '"').replace(/\\\\/g, "\\") : inner.replace(/''/g, "'");
  }
  // 剥除未加引号行尾 YAML 注释（前面须有空白）
  const commentIdx = s.search(/\s+#/);
  return (commentIdx >= 0 ? s.slice(0, commentIdx) : s).trim();
}

export function parseInlineYamlArray(inner) {
  const text = String(inner ?? "").trim();
  if (!text) return [];
  const items = [];
  let cur = "";
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < text.length) {
        cur += ch + text[++i];
        continue;
      }
      if (ch === quote) {
        quote = null;
        cur += ch;
        continue;
      }
      cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === ",") {
      const val = unquoteYamlScalar(cur);
      if (val !== "") items.push(val);
      cur = "";
      continue;
    }
    cur += ch;
  }
  const last = unquoteYamlScalar(cur);
  if (last !== "") items.push(last);
  return items;
}

export function parseFrontmatter(content) {
  const clean = String(content ?? "").replace(/^\uFEFF/, "");
  const keys = new Set();
  const fields = new Map();
  const lists = new Map();

  if (!/^---\s*\r?\n/.test(clean)) {
    return {
      status: "missing",
      raw: "",
      body: clean,
      bodyOffset: 0,
      keys,
      fields,
      lists,
      hasKey: (k) => keys.has(k),
      getScalar: (k) => fields.get(k) ?? null,
      getList: (k) => lists.get(k) ?? [],
    };
  }

  const m = clean.match(/^---[ \t]*\r?\n([\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/);
  if (!m) {
    return {
      status: "malformed",
      raw: "",
      body: "",
      bodyOffset: clean.length,
      keys,
      fields,
      lists,
      hasKey: (k) => keys.has(k),
      getScalar: (k) => fields.get(k) ?? null,
      getList: (k) => lists.get(k) ?? [],
    };
  }

  const raw = (m[1] ?? "").replace(/\r?\n$/, "");
  const bodyOffset = m[0].length;
  const body = clean.slice(bodyOffset);

  let currentListKey = null;
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const km = line.match(/^([A-Za-z0-9_-]+):[ \t]*(.*)$/);
    if (km) {
      const key = km[1];
      const rest = km[2].trim();
      keys.add(key);
      if (rest.startsWith("[") && rest.endsWith("]")) {
        const arr = parseInlineYamlArray(rest.slice(1, -1));
        lists.set(key, arr);
        fields.set(key, rest);
        currentListKey = null;
      } else if (rest === "") {
        lists.set(key, []);
        fields.set(key, "");
        currentListKey = key;
      } else {
        const val = unquoteYamlScalar(rest);
        fields.set(key, val);
        lists.set(key, val ? [val] : []);
        currentListKey = null;
      }
      continue;
    }

    if (currentListKey !== null) {
      const lm = line.match(/^[ \t]*-[ \t]*(.*)$/);
      if (lm) {
        const itemBody = lm[1].trim();
        const kvM = itemBody.match(/^([A-Za-z0-9_-]+):[ \t]*(.*)$/);
        if (kvM && !/^https?$/i.test(kvM[1])) {
          const kName = kvM[1].toLowerCase();
          const vVal = unquoteYamlScalar(kvM[2]);
          const arr = lists.get(currentListKey);
          arr.push(kName === "url" || kName === "file" || kName === "path" ? vVal : `${kvM[1]}: ${vVal}`);
        } else {
          const val = unquoteYamlScalar(itemBody);
          if (val !== "") lists.get(currentListKey).push(val);
        }
        continue;
      }
      const subKv = line.match(/^[ \t]+([A-Za-z0-9_-]+):[ \t]*(.*)$/);
      if (subKv) {
        const subKey = subKv[1].toLowerCase();
        const subVal = unquoteYamlScalar(subKv[2]);
        const arr = lists.get(currentListKey);
        if (arr && arr.length > 0 && subVal && (subKey === "url" || subKey === "file" || subKey === "path")) {
          arr[arr.length - 1] = subVal;
        }
        continue;
      }
      currentListKey = null;
    }
  }

  return {
    status: "ok",
    raw,
    body,
    bodyOffset,
    keys,
    fields,
    lists,
    hasKey: (k) => keys.has(k),
    getScalar: (k) => fields.get(k) ?? null,
    getList: (k) => lists.get(k) ?? [],
  };
}

export function formatYamlScalar(s) {
  const str = String(s);
  if (/[:#[\]{},&*!|>'"%@`]/.test(str) || /^\s|\s$/.test(str)) {
    return `"${str.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }
  return str;
}

// 在不触碰 updated 等其余字段的前提下，原地更新 frontmatter 的 title 与 aliases
export function updateFrontmatterTitleAndAliases(content, newTitle, addAlias) {
  const clean = String(content ?? "").replace(/^\uFEFF/, "");
  const m = clean.match(/^(---[ \t]*\r?\n)([\s\S]*?\r?\n)?(---[ \t]*(?:\r?\n|$))/);
  const eol = clean.includes("\r\n") ? "\r\n" : "\n";
  const parsed = parseFrontmatter(clean);

  const existingAliases = parsed.status === "ok" ? parsed.getList("aliases") : [];
  const mergedAliases = [];
  const seenLower = new Set([newTitle.toLowerCase()]);
  for (const a of [...existingAliases, ...(addAlias ? [addAlias] : [])]) {
    const t = String(a ?? "").trim();
    if (!t) continue;
    const low = t.toLowerCase();
    if (seenLower.has(low)) continue;
    seenLower.add(low);
    mergedAliases.push(t);
  }
  const aliasesLine = `aliases: [${mergedAliases.map((a) => `"${a.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(", ")}]`;
  const titleLine = `title: ${formatYamlScalar(newTitle)}`;

  if (!m) {
    const fmBlock = ["---", titleLine, ...(mergedAliases.length ? [aliasesLine] : []), "---", ""].join(eol);
    return { content: fmBlock + clean, aliases: mergedAliases };
  }

  const rawLines = (m[2] ?? "").replace(/\r?\n$/, "").split(/\r?\n/);
  const outLines = [];
  let titleUpdated = false;
  let aliasesWritten = false;
  let skippingAliasBlock = false;

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    if (skippingAliasBlock) {
      if (/^[ \t]*-[ \t]/.test(line) || line.trim() === "") {
        continue;
      }
      skippingAliasBlock = false;
    }
    if (/^title:[ \t]*/.test(line)) {
      outLines.push(titleLine);
      titleUpdated = true;
      continue;
    }
    if (/^aliases:[ \t]*/.test(line)) {
      const rest = line.replace(/^aliases:[ \t]*/, "").trim();
      if (mergedAliases.length > 0) {
        outLines.push(aliasesLine);
        aliasesWritten = true;
      } else {
        aliasesWritten = true;
      }
      if (rest === "") skippingAliasBlock = true;
      continue;
    }
    outLines.push(line);
  }

  if (!titleUpdated) outLines.unshift(titleLine);
  if (!aliasesWritten && mergedAliases.length > 0) {
    const tIdx = outLines.findIndex((l) => /^title:/.test(l));
    outLines.splice(tIdx >= 0 ? tIdx + 1 : 1, 0, aliasesLine);
  }

  const rebuiltFm = m[1] + outLines.filter((l, idx) => !(outLines.length === 1 && l === "" && idx === 0)).join(eol) + eol + m[3];
  return { content: rebuiltFm + clean.slice(m[0].length), aliases: mergedAliases };
}

// ---- SCHEMA.md 解析（含 ## Page Types / ## Page Directories / ## Quality Gates）----
const SCHEMA_DECL_SECTIONS = new Set([
  "page types",
  "page directories",
  "quality gates",
  "incremental loopback",
]);

export function parseSchema(wikiPath) {
  const validTags = [];
  const validTypes = new Set(BASE_TYPES);
  const declaredDirs = [];
  const qualityGates = {
    stalenessEnforce: undefined,
    ambiguousNamesEnforce: undefined,
    organicOrphansEnforce: undefined,
    acceptedIssues: undefined,
  };

  const schemaPath = join(wikiPath, "SCHEMA.md");
  if (!existsSync(schemaPath)) {
    return { validTags, validTypes, declaredDirs, qualityGates };
  }

  const schemaLines = readUtf8NoBom(schemaPath).split(/\r?\n/);
  let inDeclSection = null;
  for (const line of schemaLines) {
    const h = line.match(/^##\s+(.+?)\s*$/);
    if (h) {
      const sec = h[1].trim().toLowerCase();
      inDeclSection = SCHEMA_DECL_SECTIONS.has(sec) ? sec : null;
      continue;
    }
    if (inDeclSection === "quality gates") {
      const kv = line.match(/^[ \t]*(?:-[ \t]+)?([A-Za-z_][A-Za-z0-9_-]*):[ \t]*(.+?)[ \t]*$/);
      if (kv) {
        const rawKey = kv[1].trim().toLowerCase().replace(/-/g, "_");
        const rawVal = unquoteYamlScalar(kv[2]);
        const parseBool = (v) => (v === "true" ? true : v === "false" ? false : undefined);
        if (rawKey === "staleness_enforce" || rawKey === "stalenessenforce") {
          const b = parseBool(rawVal.toLowerCase());
          if (b !== undefined) qualityGates.stalenessEnforce = b;
        } else if (rawKey === "ambiguous_names_enforce" || rawKey === "ambiguousnamesenforce") {
          const b = parseBool(rawVal.toLowerCase());
          if (b !== undefined) qualityGates.ambiguousNamesEnforce = b;
        } else if (rawKey === "organic_orphans_enforce" || rawKey === "organicorphansenforce") {
          const b = parseBool(rawVal.toLowerCase());
          if (b !== undefined) qualityGates.organicOrphansEnforce = b;
        } else if (rawKey === "accepted_issues" || rawKey === "acceptedissues") {
          if (rawVal) qualityGates.acceptedIssues = rawVal;
        }
      }
      continue;
    }

    const item = line.match(/^[ \t]*-[ \t]+(\S+)/);
    if (!item) continue;
    const token = item[1].trim();
    if (inDeclSection === "page types") {
      if (/^[a-z][a-z0-9-]*$/.test(token)) validTypes.add(token);
    } else if (inDeclSection === "page directories") {
      const dir = token.replace(/[\\/]+$/, "").replace(/^\.?[\\/]/, "");
      if (dir && !dir.includes("/")) declaredDirs.push(dir);
    } else if (inDeclSection === null && /^[a-z][a-z0-9.-]+$/.test(token)) {
      validTags.push(token);
    }
  }

  return { validTags, validTypes, declaredDirs, qualityGates };
}

// ---- 标题归一化与二元组 Jaccard 相似度 ----
// 去空白并转小写，保留书名号等标点（防止「寓言」与「《寓言》」误判为同一实体）
export function normalizeIdentityTitle(title) {
  return String(title ?? "").replace(/[\s\u3000]+/gu, "").toLowerCase();
}

// 断链一级归一化：折叠空白、连字符、下划线与大小写，保留汉字与书名号等标点
export function normalizeSlugForCompare(slug) {
  return String(slug ?? "").trim().toLowerCase().replace(/[\s\u3000\-_]+/gu, "");
}

// 表面二元组（小写字母与数字/汉字序列的 2-gram，单字符降级 1-gram）
export function surfaceBigrams(s) {
  const runes = [...String(s ?? "").toLowerCase()].filter((ch) => /[\p{L}\p{N}]/u.test(ch));
  const out = new Set();
  if (runes.length === 0) return out;
  if (runes.length === 1) {
    out.add(runes[0]);
    return out;
  }
  for (let i = 0; i < runes.length - 1; i++) {
    out.add(runes[i] + runes[i + 1]);
  }
  return out;
}

export function jaccardSets(a, b) {
  if (!a || !b || a.size === 0 || b.size === 0) return 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let inter = 0;
  for (const x of small) {
    if (large.has(x)) inter++;
  }
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

export function bigramJaccard(a, b) {
  return jaccardSets(surfaceBigrams(a), surfaceBigrams(b));
}

// ---- 全库页面与别名索引 ----
export function buildWikiIndex(wikiPath, schemaInfo = null) {
  const schema = schemaInfo || parseSchema(wikiPath);
  const searchDirs = [...CANONICAL_DIRS, ...schema.declaredDirs, ""];
  const validDirSet = new Set(searchDirs.map((d) => d.toLowerCase()));
  const allFiles = walkWikiMd(wikiPath).filter((p) => !EXCLUDED_SCAFFOLD_LOWER.has(basename(p).toLowerCase()));

  const pages = [];
  const pagesByPath = new Map();
  const titleFilesByLower = new Map(); // lowerStem -> PageEntry[] (仅可解析目录内)
  const aliasFilesByLower = new Map(); // lowerAlias -> Array<{ page, alias }> (仅可解析目录内)

  for (const filePath of allFiles) {
    const stem = basename(filePath, extname(filePath));
    const relPath = relative(wikiPath, filePath).replace(/\\/g, "/");
    const relDirRaw = dirname(relative(wikiPath, filePath));
    const normDir = relDirRaw === "." ? "" : relDirRaw.replace(/\\/g, "/");
    const isResolvableDir = validDirSet.has(normDir.toLowerCase());

    const content = readUtf8NoBom(filePath);
    const fm = parseFrontmatter(content);
    const rawAliases = fm.status === "ok" ? fm.getList("aliases") : [];
    const seenAliasLower = new Set([stem.toLowerCase()]);
    const aliases = [];
    for (const a of rawAliases) {
      const t = String(a ?? "").trim();
      if (!t) continue;
      const low = t.toLowerCase();
      if (seenAliasLower.has(low)) continue;
      seenAliasLower.add(low);
      aliases.push(t);
    }

    const updatedRaw = fm.status === "ok" ? fm.getScalar("updated") : null;
    const updatedMatch = updatedRaw ? updatedRaw.match(/^(\d{4}-\d{2}-\d{2})/) : null;

    const entry = {
      filePath,
      relPath,
      dir: normDir,
      stem,
      fmTitle: fm.status === "ok" ? fm.getScalar("title") : null,
      type: fm.status === "ok" ? fm.getScalar("type") : null,
      tags: fm.status === "ok" ? fm.getList("tags") : [],
      aliases,
      sources: fm.status === "ok" ? fm.getList("sources") : [],
      updated: updatedMatch ? updatedMatch[1] : null,
      isResolvableDir,
      fmStatus: fm.status,
      fm,
      content,
    };
    pages.push(entry);
    pagesByPath.set(filePath, entry);

    if (isResolvableDir) {
      const lowStem = stem.toLowerCase();
      if (!titleFilesByLower.has(lowStem)) titleFilesByLower.set(lowStem, []);
      titleFilesByLower.get(lowStem).push(entry);

      for (const alias of aliases) {
        const lowAlias = alias.toLowerCase();
        if (!aliasFilesByLower.has(lowAlias)) aliasFilesByLower.set(lowAlias, []);
        aliasFilesByLower.get(lowAlias).push({ page: entry, alias });
      }
    }
  }

  // 唯一合法别名 vs 冲突别名（B-05 / B-06）
  const uniqueAliasByLower = new Map(); // lowerAlias -> { page, alias }
  const collidingAliasLowers = new Set();
  const ambiguousMap = new Map(); // lowerName -> Set<relPath>

  for (const [low, entries] of titleFilesByLower) {
    if (entries.length > 1) {
      if (!ambiguousMap.has(low)) ambiguousMap.set(low, new Set());
      for (const e of entries) ambiguousMap.get(low).add(e.relPath);
    }
  }

  for (const [lowAlias, hits] of aliasFilesByLower) {
    const titleHits = titleFilesByLower.get(lowAlias) || [];
    const distinctFiles = new Set([
      ...titleHits.map((e) => e.relPath),
      ...hits.map((h) => h.page.relPath),
    ]);
    if (distinctFiles.size > 1) {
      collidingAliasLowers.add(lowAlias);
      if (!ambiguousMap.has(lowAlias)) ambiguousMap.set(lowAlias, new Set());
      for (const f of distinctFiles) ambiguousMap.get(lowAlias).add(f);
    } else if (hits.length === 1 && titleHits.length === 0) {
      uniqueAliasByLower.set(lowAlias, hits[0]);
    }
  }

  const ambiguousNames = [...ambiguousMap.entries()]
    .map(([Name, fileSet]) => ({
      Name,
      Files: [...fileSet].sort(),
      isAliasCollision: collidingAliasLowers.has(Name),
    }))
    .sort((a, b) => a.Name.localeCompare(b.Name));

  const scaffoldByLower = new Map();
  if (existsSync(wikiPath)) {
    for (const scName of ["index.md", "SCHEMA.md", "log.md"]) {
      const sp = join(wikiPath, scName);
      if (existsSync(sp)) {
        scaffoldByLower.set(basename(scName, ".md").toLowerCase(), {
          filePath: sp,
          label: scName,
        });
      }
    }
  }

  // 解析一个剥除 #anchor 后的页面目标名：
  // 1) 主标题文件存在时始终优先解析到实体文件（与 Obsidian 一致；若同时存在他页同名 alias 则在 Ambiguous Page Names 报告）
  // 2) 无主标题文件时，唯一 alias 解析到目标页；多页共享同一 alias 按 colliding_alias 判为断链阻断
  function resolveLinkTarget(pagePart) {
    if (!pagePart || pagePart.includes("|")) return { kind: "missing" };
    const low = pagePart.toLowerCase();
    const titleHits = titleFilesByLower.get(low);
    if (titleHits && titleHits.length > 0) {
      return { kind: "title", page: titleHits[0], canonical: titleHits[0].stem };
    }
    if (collidingAliasLowers.has(low)) {
      return { kind: "colliding_alias" };
    }
    const aliasHit = uniqueAliasByLower.get(low);
    if (aliasHit) {
      return { kind: "alias", page: aliasHit.page, canonical: aliasHit.page.stem, matchedAlias: aliasHit.alias };
    }
    const scHit = scaffoldByLower.get(low);
    if (scHit) {
      return { kind: "scaffold", scaffoldFile: scHit.filePath, scaffoldLabel: scHit.label, canonical: null };
    }
    return { kind: "missing" };
  }

  // 断链 Top-3 模糊候选（一级去连字符/空白归一化相等优先，二级字符二元组 Jaccard >= 0.45）
  const liveCandidateSurfaces = [];
  for (const [low, entries] of titleFilesByLower) {
    if (collidingAliasLowers.has(low)) continue;
    const p = entries[0];
    liveCandidateSurfaces.push({
      canonical: p.stem,
      surface: p.stem,
      normSlug: normalizeSlugForCompare(p.stem),
      grams: surfaceBigrams(p.stem),
    });
  }
  for (const [, hit] of uniqueAliasByLower) {
    liveCandidateSurfaces.push({
      canonical: hit.page.stem,
      surface: hit.alias,
      normSlug: normalizeSlugForCompare(hit.alias),
      grams: surfaceBigrams(hit.alias),
    });
  }

  function suggestBrokenLinkCandidates(rawPagePart, topK = 3, minJaccard = BROKEN_LINK_JACCARD_MIN) {
    const cleanTarget = String(rawPagePart ?? "").split("|")[0].trim();
    if (!cleanTarget) return [];
    const deadNorm = normalizeSlugForCompare(cleanTarget);
    const deadGrams = surfaceBigrams(cleanTarget);
    if (!deadNorm && deadGrams.size === 0) return [];

    const bestByCanonical = new Map(); // canonical -> { title, tier, score }
    for (const cand of liveCandidateSurfaces) {
      let tier = 0;
      let score = 0;
      if (deadNorm && cand.normSlug === deadNorm) {
        tier = 2;
        score = 1.0;
      } else if (deadGrams.size > 0 && cand.grams.size > 0) {
        score = jaccardSets(deadGrams, cand.grams);
        if (score >= minJaccard) tier = 1;
      }
      if (tier === 0) continue;
      const prev = bestByCanonical.get(cand.canonical);
      if (!prev || tier > prev.tier || (tier === prev.tier && score > prev.score)) {
        bestByCanonical.set(cand.canonical, { title: cand.canonical, tier, score });
      }
    }

    return [...bestByCanonical.values()]
      .sort((a, b) => b.tier - a.tier || b.score - a.score || a.title.localeCompare(b.title))
      .slice(0, topK);
  }

  return {
    schema,
    searchDirs,
    validDirSet,
    allFiles,
    pages,
    pagesByPath,
    titleFilesByLower,
    aliasFilesByLower,
    uniqueAliasByLower,
    collidingAliasLowers,
    ambiguousNames,
    resolveLinkTarget,
    suggestBrokenLinkCandidates,
  };
}

// ---- 代码区、标题、链接与 URL 禁区区间计算（供 linkify 与 rename-page 共用）----
export function isSingleHanChar(s) {
  const chars = [...String(s ?? "")];
  return chars.length === 1 && /\p{Script=Han}/u.test(chars[0]);
}

export function isASCIIWordChar(ch) {
  if (!ch) return false;
  const code = ch.charCodeAt(0);
  return (
    code === 95 || // _
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122)   // a-z
  );
}

export function hasASCIIWordEdge(needle) {
  if (!needle) return false;
  const first = needle[0];
  const last = needle[needle.length - 1];
  return {
    start: isASCIIWordChar(first),
    end: isASCIIWordChar(last),
  };
}

export function hasSafeWordBoundary(haystack, pos, end, edges) {
  if (edges.start && pos > 0 && isASCIIWordChar(haystack[pos - 1])) return false;
  if (edges.end && end < haystack.length && isASCIIWordChar(haystack[end])) return false;
  return true;
}

function findClosingBracket(s, openIdx) {
  if (openIdx >= s.length || s[openIdx] !== "[") return -1;
  let depth = 1;
  for (let j = openIdx + 1; j < s.length; j++) {
    const ch = s[j];
    if (ch === "\\" && j + 1 < s.length) { j++; continue; }
    if (ch === "\n") return -1;
    if (ch === "[") depth++;
    else if (ch === "]") {
      depth--;
      if (depth === 0) return j;
    }
  }
  return -1;
}

function matchMarkdownInlineLink(s, openIdx) {
  const closeBracket = findClosingBracket(s, openIdx);
  if (closeBracket < 0 || closeBracket + 1 >= s.length || s[closeBracket + 1] !== "(") return -1;
  let parenDepth = 1;
  for (let k = closeBracket + 2; k < s.length; k++) {
    const ch = s[k];
    if (ch === "\\" && k + 1 < s.length) { k++; continue; }
    if (ch === "\n") return -1;
    if (ch === "(") parenDepth++;
    else if (ch === ")") {
      parenDepth--;
      if (parenDepth === 0) return k + 1;
    }
  }
  return -1;
}

function matchReferenceStyleLink(s, openIdx) {
  const firstEnd = findClosingBracket(s, openIdx);
  if (firstEnd < 0 || firstEnd + 1 >= s.length || s[firstEnd + 1] !== "[") return -1;
  const secondEnd = findClosingBracket(s, firstEnd + 1);
  return secondEnd < 0 ? -1 : secondEnd + 1;
}

function matchAutolink(s, idx) {
  if (s[idx] !== "<") return -1;
  const closeRel = s.indexOf(">", idx + 1);
  if (closeRel < 0) return -1;
  const inner = s.slice(idx + 1, closeRel);
  if (!inner || /[\s]/.test(inner)) return -1;
  if (!inner.includes("://") && !inner.startsWith("mailto:")) return -1;
  return closeRel + 1;
}

// 计算正文（不含 frontmatter）中的禁止改写区间及已存在的 wikilink 页面段列表
export function computeForbiddenSpans(body, options = {}) {
  const { includeHeadings = true, includeLinks = true } = options;
  const spans = [];
  const existingLinks = [];
  const n = body.length;

  // Pass 1: 行级结构（代码围栏、ATX/Setext 标题行、引用链接定义行）
  let lineStart = 0;
  let prevLineNonEmpty = false;
  let prevLineStart = 0;

  while (lineStart < n) {
    const nl = body.indexOf("\n", lineStart);
    const lineEnd = nl < 0 ? n : nl + 1;
    const rawLine = body.slice(lineStart, nl < 0 ? n : nl).replace(/\r$/, "");

    // 代码围栏（允许 ≤3 空格缩进）
    const fenceM = rawLine.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fenceM) {
      const fenceCh = fenceM[1][0];
      const minLen = fenceM[1].length;
      let cursor = lineEnd;
      let fenceCloseEnd = n;
      while (cursor < n) {
        const nextNl = body.indexOf("\n", cursor);
        const nextEnd = nextNl < 0 ? n : nextNl + 1;
        const nextLine = body.slice(cursor, nextNl < 0 ? n : nextNl).replace(/\r$/, "");
        const closeM = nextLine.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
        if (closeM && closeM[1][0] === fenceCh && closeM[1].length >= minLen) {
          fenceCloseEnd = nextEnd;
          break;
        }
        cursor = nextEnd;
      }
      spans.push({ start: lineStart, end: fenceCloseEnd, kind: "fence" });
      lineStart = fenceCloseEnd;
      prevLineNonEmpty = false;
      continue;
    }

    if (includeHeadings && /^ {0,3}#{1,6}[ \t]/.test(rawLine)) {
      spans.push({ start: lineStart, end: lineEnd, kind: "heading" });
      prevLineNonEmpty = false;
      lineStart = lineEnd;
      continue;
    }

    if (includeHeadings && prevLineNonEmpty && /^[=-]{2,}[ \t]*$/.test(rawLine)) {
      spans.push({ start: prevLineStart, end: lineEnd, kind: "heading" });
      prevLineNonEmpty = false;
      lineStart = lineEnd;
      continue;
    }

    if (includeLinks) {
      const indentM = rawLine.match(/^( {0,3})\[/);
      if (indentM) {
        const bracketIdx = lineStart + indentM[1].length;
        const closeIdx = findClosingBracket(body, bracketIdx);
        if (closeIdx >= 0 && closeIdx + 1 < lineEnd && body[closeIdx + 1] === ":") {
          spans.push({ start: lineStart, end: lineEnd, kind: "refdef" });
          prevLineNonEmpty = false;
          lineStart = lineEnd;
          continue;
        }
      }
    }

    prevLineNonEmpty = rawLine.trim().length > 0;
    prevLineStart = lineStart;
    lineStart = lineEnd;
  }

  const isInsideLineSpan = (idx) => spans.some((sp) => idx >= sp.start && idx < sp.end);

  // Pass 2: 内联结构（行内代码、HTML 注释、[[wikilink]]、Markdown 链接/图片、autolink、裸 URL）
  let i = 0;
  while (i < n) {
    const activeLineSpan = spans.find((sp) => i >= sp.start && i < sp.end);
    if (activeLineSpan) {
      i = activeLineSpan.end;
      continue;
    }

    const ch = body[i];
    if (ch === "`") {
      let run = 1;
      while (i + run < n && body[i + run] === "`") run++;
      let j = i + run;
      let closeAt = -1;
      while (j < n) {
        if (body[j] === "\n" && j + 1 < n && (body[j + 1] === "\n" || (body[j + 1] === "\r" && body[j + 2] === "\n"))) {
          break;
        }
        if (isInsideLineSpan(j)) break;
        if (body[j] === "`") {
          let k = j;
          while (k < n && body[k] === "`") k++;
          if (k - j === run) { closeAt = j; break; }
          j = k;
          continue;
        }
        j++;
      }
      if (closeAt >= 0) {
        spans.push({ start: i, end: closeAt + run, kind: "code" });
        i = closeAt + run;
        continue;
      }
      i += run;
      continue;
    }

    if (ch === "<" && body.startsWith("<!--", i)) {
      const endComment = body.indexOf("-->", i + 4);
      const end = endComment < 0 ? n : endComment + 3;
      spans.push({ start: i, end, kind: "comment" });
      i = end;
      continue;
    }

    if (includeLinks) {
      if (ch === "[" && i + 1 < n && body[i + 1] === "[") {
        const closeWiki = body.indexOf("]]", i + 2);
        const nextNl = body.indexOf("\n", i + 2);
        if (closeWiki >= 0 && (nextNl < 0 || closeWiki < nextNl)) {
          const inner = body.slice(i + 2, closeWiki);
          existingLinks.push({ start: i, end: closeWiki + 2, inner });
          spans.push({ start: i, end: closeWiki + 2, kind: "wikilink" });
          i = closeWiki + 2;
          continue;
        }
      }

      if (ch === "[") {
        const mdEnd = matchMarkdownInlineLink(body, i);
        if (mdEnd > 0) { spans.push({ start: i, end: mdEnd, kind: "mdlink" }); i = mdEnd; continue; }
        const refEnd = matchReferenceStyleLink(body, i);
        if (refEnd > 0) { spans.push({ start: i, end: refEnd, kind: "reflink" }); i = refEnd; continue; }
      }

      if (ch === "!" && i + 1 < n && body[i + 1] === "[") {
        const imgEnd = matchMarkdownInlineLink(body, i + 1);
        if (imgEnd > 0) { spans.push({ start: i, end: imgEnd, kind: "image" }); i = imgEnd; continue; }
        const imgRefEnd = matchReferenceStyleLink(body, i + 1);
        if (imgRefEnd > 0) { spans.push({ start: i, end: imgRefEnd, kind: "image" }); i = imgRefEnd; continue; }
      }

      if (ch === "<") {
        const autoEnd = matchAutolink(body, i);
        if (autoEnd > 0) { spans.push({ start: i, end: autoEnd, kind: "autolink" }); i = autoEnd; continue; }
      }

      if ((ch === "h" || ch === "H") && /^https?:\/\/[^\s<>)\]]+/i.test(body.slice(i))) {
        const urlM = body.slice(i).match(/^https?:\/\/[^\s<>)\]]+/i);
        if (urlM) {
          spans.push({ start: i, end: i + urlM[0].length, kind: "url" });
          i += urlM[0].length;
          continue;
        }
      }
    }

    i++;
  }

  spans.sort((a, b) => a.start - b.start || a.end - b.end);
  return { spans, existingLinks };
}

function spanOverlaps(spans, pos, end) {
  for (const sp of spans) {
    if (pos < sp.end && end > sp.start) return true;
  }
  return false;
}

function shiftSpans(spans, pivot, delta) {
  if (delta === 0) return;
  for (const sp of spans) {
    if (sp.start >= pivot) {
      sp.start += delta;
      sp.end += delta;
    }
  }
}

// 预编译自动加链候选列表（整库运行一次，避免在千页知识库内逐页重复排序与边界计算）
export function prepareLinkifyCandidates(candidateTitles) {
  return [...new Set(candidateTitles)]
    .filter((t) => t && !isSingleHanChar(t))
    .sort((a, b) => [...b].length - [...a].length || a.localeCompare(b))
    .map((title) => ({
      title,
      low: title.toLowerCase(),
      codePointLen: [...title].length,
      edges: hasASCIIWordEdge(title),
    }));
}

// 7 规则机械安全自动加链（输入整篇文件文本，仅修改 frontmatter 之后的 body，保持 updated 不变）
export function linkifyMarkdownPage(fullContent, candidateTitlesOrPrepared, selfTitle, resolveTargetFn = null) {
  const fm = parseFrontmatter(fullContent);
  const hasFm = fm.status === "ok";
  const prefix = hasFm ? fullContent.slice(0, fm.bodyOffset) : "";
  let body = hasFm ? fm.body : fullContent;

  const { spans: forbidden, existingLinks } = computeForbiddenSpans(body, {
    includeHeadings: true,
    includeLinks: true,
  });

  // 记录本页已通过 [[...]] 链接过的规范目标页集合（含经 aliases 或带 #anchor 链接过的目标）
  const usedLower = new Set([selfTitle.toLowerCase()]);
  for (const lk of existingLinks) {
    const { page } = splitAnchor(lk.inner);
    if (!page) continue;
    const rawTarget = page.split("|")[0].trim();
    if (!rawTarget) continue;
    usedLower.add(rawTarget.toLowerCase());
    if (resolveTargetFn) {
      const res = resolveTargetFn(rawTarget);
      if (res.canonical) usedLower.add(res.canonical.toLowerCase());
    }
  }

  const preparedBase =
    candidateTitlesOrPrepared.length > 0 && typeof candidateTitlesOrPrepared[0] === "object"
      ? candidateTitlesOrPrepared
      : prepareLinkifyCandidates(candidateTitlesOrPrepared);

  let allKnown = preparedBase;
  if (selfTitle && !isSingleHanChar(selfTitle) && !preparedBase.some((c) => c.low === selfTitle.toLowerCase())) {
    const selfItem = {
      title: selfTitle,
      low: selfTitle.toLowerCase(),
      codePointLen: [...selfTitle].length,
      edges: hasASCIIWordEdge(selfTitle),
    };
    allKnown = [...preparedBase, selfItem].sort(
      (a, b) => b.codePointLen - a.codePointLen || a.title.localeCompare(b.title),
    );
  }

  const addedTargets = [];

  for (const { title, low, edges } of allKnown) {
    const alreadyLinkedOrSelf = usedLower.has(low);

    let searchFrom = 0;
    let linkedThisTarget = alreadyLinkedOrSelf;

    while (searchFrom <= body.length - title.length) {
      const idx = body.indexOf(title, searchFrom);
      if (idx < 0) break;
      const end = idx + title.length;

      if (spanOverlaps(forbidden, idx, end) || !hasSafeWordBoundary(body, idx, end, edges)) {
        searchFrom = idx + 1;
        continue;
      }

      if (!linkedThisTarget) {
        const replacement = `[[${title}]]`;
        body = body.slice(0, idx) + replacement + body.slice(end);
        const delta = replacement.length - title.length;
        shiftSpans(forbidden, idx, delta);
        forbidden.push({ start: idx, end: idx + replacement.length, kind: "injected" });
        usedLower.add(low);
        addedTargets.push(title);
        linkedThisTarget = true;
        searchFrom = idx + replacement.length;
      } else {
        // 保护长名的后续纯文本出现不被短子串标题切开
        forbidden.push({ start: idx, end, kind: "longer_surface_guard" });
        searchFrom = end;
      }
    }
  }

  return {
    changed: addedTargets.length > 0,
    content: addedTargets.length > 0 ? prefix + body : fullContent,
    addedTargets,
  };
}

// 非代码区反向链接原子改写（供 rename-page.mjs 更新正文与 index.md 的 [[Old]] / [[Old#anchor]]）
export function rewriteInboundLinks(fullContent, oldTitle, newTitle, { skipFrontmatter = true } = {}) {
  let prefix = "";
  let body = fullContent;
  if (skipFrontmatter) {
    const fm = parseFrontmatter(fullContent);
    if (fm.status === "ok") {
      prefix = fullContent.slice(0, fm.bodyOffset);
      body = fm.body;
    }
  }

  // 仅遮蔽代码围栏、行内代码与 HTML 注释，允许改写标题或正文中的 [[Old]] 链接
  const { spans: codeSpans } = computeForbiddenSpans(body, {
    includeHeadings: false,
    includeLinks: false,
  });

  const oldLower = oldTitle.toLowerCase();
  let count = 0;
  let out = "";
  let lastIdx = 0;

  for (const m of body.matchAll(/\[\[([^\]]+)\]\]/g)) {
    const start = m.index;
    const end = start + m[0].length;
    if (spanOverlaps(codeSpans, start, end)) continue;

    const inner = m[1];
    const hashIdx = inner.indexOf("#");
    const rawPage = (hashIdx === -1 ? inner : inner.slice(0, hashIdx)).trim();
    if (rawPage.includes("|")) continue; // 无锚点管道别名保持不动
    if (rawPage.toLowerCase() !== oldLower) continue;

    const suffix = hashIdx === -1 ? "" : inner.slice(hashIdx);
    const replacement = `[[${newTitle}${suffix}]]`;
    if (replacement === m[0]) continue;

    out += body.slice(lastIdx, start) + replacement;
    lastIdx = end;
    count++;
  }

  if (count === 0) return { changed: false, count: 0, content: fullContent };
  out += body.slice(lastIdx);
  return { changed: true, count, content: prefix + out };
}

// ---- preserve-guard 四类锚点提取与复读退化检测 ----
export function normalizePreserveText(text) {
  return String(text ?? "")
    .replace(/\u3000/g, " ")
    .replace(/[*_`]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function splitGfmTableRow(line) {
  const trimmed = line.trim();
  const cells = [];
  let cur = "";
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === "\\" && i + 1 < trimmed.length && trimmed[i + 1] === "|") {
      cur += "|";
      i++;
      continue;
    }
    if (trimmed[i] === "|") {
      cells.push(cur);
      cur = "";
      continue;
    }
    cur += trimmed[i];
  }
  cells.push(cur);
  if (trimmed.startsWith("|")) cells.shift();
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) cells.pop();
  return cells;
}

function isGfmDelimiterRow(line, expectedWidth) {
  const trimmed = line.trim();
  if (!trimmed.includes("|") || !trimmed.includes("-")) return false;
  const cells = splitGfmTableRow(trimmed);
  if (cells.length === 0 || (expectedWidth > 0 && cells.length !== expectedWidth)) return false;
  return cells.every((c) => /^:?-{3,}:?$/.test(c.trim()));
}

export function extractPreserveAnchors(fullContent) {
  const body = stripFrontmatter(String(fullContent ?? "").replace(/^\uFEFF/, ""));
  const lines = body.split(/\r?\n/);

  const tableRows = [];
  const tableRowSet = new Set();
  const listItems = [];
  const listItemSet = new Set();
  const outlinks = [];
  const outlinkLowerSet = new Set();
  const numericFacts = [];
  const numericFactSet = new Set();

  let inFence = false;
  let fenceChar = "";
  let fenceMinLen = 0;

  // 标记哪些行属于表格（表头/分隔行/数据行），避免混入普通段落
  const tableLineIndices = new Set();

  // Pass 1: 代码围栏外识别 GFM 表格并提取每行首个非空单元格
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const fm = raw.match(/^ {0,3}(`{3,}|~{3,})/);
    if (!inFence && fm) {
      inFence = true;
      fenceChar = fm[1][0];
      fenceMinLen = fm[1].length;
      continue;
    }
    if (inFence) {
      const cm = raw.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
      if (cm && cm[1][0] === fenceChar && cm[1].length >= fenceMinLen) inFence = false;
      continue;
    }

    if (i + 1 < lines.length && raw.includes("|") && lines[i + 1].includes("|")) {
      const headerCells = splitGfmTableRow(raw);
      if (headerCells.length >= 1 && isGfmDelimiterRow(lines[i + 1], headerCells.length)) {
        tableLineIndices.add(i);
        tableLineIndices.add(i + 1);
        let r = i + 2;
        while (r < lines.length) {
          const rowLine = lines[r];
          if (!rowLine.trim() || !rowLine.includes("|") || /^ {0,3}(`{3,}|~{3,})/.test(rowLine)) break;
          tableLineIndices.add(r);
          const cells = splitGfmTableRow(rowLine);
          for (const c of cells) {
            const id = normalizePreserveText(c);
            if (id !== "") {
              if (!tableRowSet.has(id)) {
                tableRowSet.add(id);
                tableRows.push(id);
              }
              break;
            }
          }
          r++;
        }
        i = r - 1;
      }
    }
  }

  // Pass 2: 列表项、出链、含数字陈述句
  inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const fm = raw.match(/^ {0,3}(`{3,}|~{3,})/);
    if (!inFence && fm) {
      inFence = true;
      fenceChar = fm[1][0];
      fenceMinLen = fm[1].length;
      continue;
    }
    if (inFence) {
      const cm = raw.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
      if (cm && cm[1][0] === fenceChar && cm[1].length >= fenceMinLen) inFence = false;
      continue;
    }

    // 出链提取（排除行内代码跨度）
    const noInlineCode = raw.replace(/`+[^`]*`+/g, maskFill);
    for (const m of noInlineCode.matchAll(/\[\[([^\]]+)\]\]/g)) {
      const { page } = splitAnchor(m[1]);
      if (!page || page.includes("|")) continue;
      const low = page.toLowerCase();
      if (!outlinkLowerSet.has(low)) {
        outlinkLowerSet.add(low);
        outlinks.push(page);
      }
    }

    if (tableLineIndices.has(i)) continue;
    const trimmed = raw.trim();
    if (!trimmed || /^ {0,3}#{1,6}[ \t]/.test(raw) || /^[=-]{2,}[ \t]*$/.test(trimmed)) continue;
    if (/^<!--.*-->$/.test(trimmed)) continue;

    const listM = raw.match(/^[ \t]*(?:[-*+]|\d+\.)[ \t]+(.+)$/);
    if (listM) {
      const normItem = normalizePreserveText(listM[1]);
      if (normItem && !listItemSet.has(normItem)) {
        listItemSet.add(normItem);
        listItems.push(normItem);
      }
      continue;
    }

    // 普通段落陈述句中的数字事实锚点（不切开小数点/版本号如 3.14 或 ue5.5）
    const cleanLine = trimmed.replace(/^>[ \t]*/, "");
    const sentences = cleanLine.split(/(?<=[。！？!?])|\.(?=\s|$)/u);
    for (const s of sentences) {
      if (!/\d/.test(s)) continue;
      const normSent = normalizePreserveText(s).replace(/[.。!！?？;；]+$/u, "").trim();
      if (normSent && !numericFactSet.has(normSent)) {
        numericFactSet.add(normSent);
        numericFacts.push(normSent);
      }
    }
  }

  return {
    table_rows: tableRows,
    list_items: listItems,
    outlinks,
    numeric_facts: numericFacts,
    normalizedFullText: normalizePreserveText(stripCodeSpans(body)),
  };
}

// B-10 复读退化检测（移植自 WeKnora validateWikiRewrite，锁定块长 64）
export function detectDegenerateContent(fullContent, pageLabel = "page") {
  const body = stripFrontmatter(String(fullContent ?? "").replace(/^\uFEFF/, ""));
  const totalRunes = [...body].length;
  const errors = [];

  let inFence = false;
  let fenceChar = "";
  let fenceMinLen = 0;

  const seenSentences = new Map();
  let repeatedSentences = 0;

  const checkParagraphLoop = (text) => {
    const runes = [...text];
    if (runes.length < 1024) return null;
    const blocks = new Map();
    let duplicateChars = 0;
    for (let i = 0; i + DEGENERATE_BLOCK_LEN <= runes.length; i += DEGENERATE_BLOCK_LEN) {
      const block = runes.slice(i, i + DEGENERATE_BLOCK_LEN).join("");
      const c = (blocks.get(block) || 0) + 1;
      blocks.set(block, c);
      if (c > 2) duplicateChars += DEGENERATE_BLOCK_LEN;
    }
    if (duplicateChars >= 512 && duplicateChars * 2 > runes.length) {
      return `${pageLabel}: looping text within a paragraph (${duplicateChars} duplicate chars in ${runes.length}-char paragraph)`;
    }
    return null;
  };

  let paraBuf = [];
  const flushPara = () => {
    if (paraBuf.length > 1) {
      const joined = paraBuf.join(" ");
      const err = checkParagraphLoop(joined);
      if (err && !errors.some((e) => e.includes("looping text within a paragraph"))) {
        errors.push(err);
      }
    }
    paraBuf = [];
  };

  for (const rawLine of body.split(/\r?\n/)) {
    const fm = rawLine.match(/^ {0,3}(`{3,}|~{3,})/);
    if (!inFence && fm) {
      flushPara();
      inFence = true;
      fenceChar = fm[1][0];
      fenceMinLen = fm[1].length;
      continue;
    }
    if (inFence) {
      const cm = rawLine.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
      if (cm && cm[1][0] === fenceChar && cm[1].length >= fenceMinLen) inFence = false;
      continue;
    }

    const line = rawLine.trim();
    if (!line || line.startsWith("|") || line.startsWith("#")) {
      flushPara();
      continue;
    }

    const lineLoopErr = checkParagraphLoop(line);
    if (lineLoopErr) {
      errors.push(lineLoopErr);
      paraBuf = [];
    } else if (!/^(?:[-*+]|\d+\.)[ \t]/.test(line)) {
      paraBuf.push(line);
    } else {
      flushPara();
    }

    // >=40 字符长句重复 >2 次且占比 >=10%（排除结构化键值清单行与句末括号内的结构化来源标注）
    if (!/^(?:[-*+]|\d+\.)[ \t]+[^:：\n]{1,20}[:：]/.test(line)) {
      const strippedCitations = line.replace(
        /[（(](?:[^）)]*\[\[[^\]]+\]\][^）)]*|(?:来源|依据|出处|Source|Ref)[:：][^）)]*)[）)]/gi,
        "",
      );
      const sentences = strippedCitations.split(/[。！？]|[.!?]+(?=\s|$)/u);
      for (const rawSent of sentences) {
        const sent = rawSent.trim();
        const n = [...sent].length;
        if (n >= 40) {
          const cnt = (seenSentences.get(sent) || 0) + 1;
          seenSentences.set(sent, cnt);
          if (cnt > 2) repeatedSentences += n;
        }
      }
    }
  }
  flushPara();

  if (repeatedSentences >= 200 && repeatedSentences * 10 >= totalRunes) {
    errors.push(`${pageLabel}: repeated sentences (${repeatedSentences} of ${totalRunes} characters)`);
  }

  return errors;
}
