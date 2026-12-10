#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { loadResolvedConfig, requireValidWikiDir, readJsonFile, writeJsonAtomic } from "./lib/config.mjs";
import { CONCEPT_RULES } from "./lib/concept-rules.mjs";
import { loadWikiCatalog, enrichConceptRule } from "./index-wiki.mjs";

const GRADUATION_THRESHOLD = 3;

const NOISE_SUBPATH_RE = /(?:^|[\\/])(?:evals|eval-fixtures|node_modules|\.git)(?:[\\/]|$)|pstack-cli-|headless-probe|-workspace(?:[\\/]|$)/i;
const SUBAGENT_PROMPT_RE = /^Read\s+[^\r\n]*worker\.md\s+before anything else\.|^执行这个任务：\s*\r?\n-\s*技能路径:|^<SYSTEM_MESSAGE>|^\[Message\]\s+timestamp=/i;
const CHOICE_CLICK_RE = /^[A-D][.、\s:：].*(?:\d+\s*%|（推荐）|\(Recommended\))/i;
const TRIVIAL_ACK_Set = new Set(["未反对", "按推荐", "默认采纳", "好的", "继续", "同意", "确认按推荐"]);

function hashId(input) {
  return crypto.createHash("sha256").update(input, "utf8").digest("hex").slice(0, 16);
}

function normalizePathForCompare(p) {
  return path.resolve(p).replace(/\\/g, "/").toLowerCase();
}

function isWorkspaceAllowed(cwd, allowlist) {
  if (!cwd) return !allowlist || allowlist.length === 0;
  if (!allowlist || allowlist.length === 0) {
    return !NOISE_SUBPATH_RE.test(cwd);
  }
  const normCwd = normalizePathForCompare(cwd);
  for (const root of allowlist) {
    const normRoot = normalizePathForCompare(root);
    if (normCwd === normRoot) return true;
    if (normCwd.startsWith(`${normRoot}/`)) {
      const rel = normCwd.slice(normRoot.length + 1);
      return !NOISE_SUBPATH_RE.test(rel);
    }
  }
  return false;
}

function isCleanHumanUtterance(text) {
  if (typeof text !== "string") return false;
  const trimmed = text.trim();
  if (trimmed.length < 10) return false;
  if (TRIVIAL_ACK_Set.has(trimmed)) return false;
  if ( trimmed.startsWith("/") && !trimmed.includes(" ") ) return false;
  if (CHOICE_CLICK_RE.test(trimmed)) return false;
  if (SUBAGENT_PROMPT_RE.test(trimmed)) return false;
  return true;
}

function extractGrillingUtterances(grillingDir) {
  if (!fs.existsSync(grillingDir)) return [];
  const items = [];
  for (const entry of fs.readdirSync(grillingDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const slugDir = path.join(grillingDir, entry.name);
    const manifestPath = path.join(slugDir, "manifest.json");
    if (fs.existsSync(manifestPath)) {
      try {
        const man = readJsonFile(manifestPath);
        if (isCleanHumanUtterance(man.original_request)) {
          items.push({
            source: `grilling:${entry.name}:original_request`,
            timestamp: man.created_at ?? null,
            text: man.original_request.trim(),
          });
        }
      } catch {}
    }
    const roundsPath = path.join(slugDir, "1-interview", "rounds.jsonl");
    if (fs.existsSync(roundsPath)) {
      const lines = fs.readFileSync(roundsPath, "utf8").split(/\r?\n/).filter(Boolean);
      lines.forEach((line, idx) => {
        try {
          const row = JSON.parse(line);
          const candidate = row.user_verbatim ?? row.user ?? null;
          if (isCleanHumanUtterance(candidate)) {
            items.push({
              source: `grilling:${entry.name}:round-${idx + 1}`,
              timestamp: row.ts ?? null,
              text: candidate.trim(),
            });
          }
        } catch {}
      });
    }
  }
  return items;
}

function extractTextFromContent(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === "string" ? part : part?.text ?? part?.input_text ?? ""))
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

function parseJsonlSessionFile(filePath, allowlist, baseRoot = null) {
  if (!fs.existsSync(filePath)) return [];
  const checkRel = baseRoot ? path.relative(baseRoot, filePath) : path.basename(filePath);
  if (NOISE_SUBPATH_RE.test(checkRel)) return [];
  const rawLines = fs.readFileSync(filePath, "utf8").split(/\r?\n/).filter(Boolean);
  let sessionCwd = null;
  let isSubagentSession = false;
  const pending = [];

  for (let i = 0; i < rawLines.length; i++) {
    let rec;
    try {
      rec = JSON.parse(rawLines[i]);
    } catch {
      continue;
    }
    if (rec.isSidechain === true || rec.parentUuid && rec.agentId) {
      isSubagentSession = true;
      break;
    }
    if (rec.type === "session_meta") {
      sessionCwd = rec.payload?.cwd ?? sessionCwd;
      if (rec.payload?.source && typeof rec.payload.source === "object" && rec.payload.source.subagent) {
        isSubagentSession = true;
        break;
      }
    }
    if (rec.type === "turn_context" && rec.payload?.cwd) {
      sessionCwd = rec.payload.cwd;
    }
    if (rec.cwd && !sessionCwd) {
      sessionCwd = rec.cwd;
    }

    let userText = "";
    if (rec.type === "event_msg" && rec.payload?.type === "user_message") {
      userText = extractTextFromContent(rec.payload.message ?? rec.payload.text ?? "");
    } else if (rec.type === "user" && rec.message?.role === "user") {
      userText = extractTextFromContent(rec.message.content);
    } else if (rec.role === "user" && rec.content) {
      userText = extractTextFromContent(rec.content);
    }

    if (!userText) continue;
    if (SUBAGENT_PROMPT_RE.test(userText.trim())) {
      isSubagentSession = true;
      break;
    }
    if (isCleanHumanUtterance(userText)) {
      pending.push({
        source: `session:${path.basename(filePath)}:${i + 1}`,
        timestamp: rec.timestamp ?? null,
        text: userText.trim(),
      });
    }
  }

  if (isSubagentSession) return [];
  if (!isWorkspaceAllowed(sessionCwd, allowlist)) return [];
  return pending;
}

function walkJsonlFiles(rootDir, currentDir = rootDir) {
  if (!fs.existsSync(currentDir)) return [];
  const found = [];
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const full = path.join(currentDir, entry.name);
    const rel = path.relative(rootDir, full);
    if (NOISE_SUBPATH_RE.test(rel)) continue;
    if (entry.isDirectory()) found.push(...walkJsonlFiles(rootDir, full));
    else if (entry.isFile() && entry.name.endsWith(".jsonl")) found.push(full);
  }
  return found;
}

function loadOrInitState(stateFile) {
  if (fs.existsSync(stateFile)) {
    try {
      const existing = readJsonFile(stateFile);
      if (existing && typeof existing === "object" && existing.concepts) return existing;
    } catch {}
  }
  return {
    schema_version: 1,
    updated_at: null,
    graduation_threshold: GRADUATION_THRESHOLD,
    processed_utterances: {},
    concepts: {},
  };
}

function ensureConceptEntry(state, conceptId) {
  if (!state.concepts[conceptId]) {
    state.concepts[conceptId] = {
      status: "unseen",
      active_uses: 0,
      colloquial_hits: 0,
      quiz_passes: 0,
      quiz_attempts: 0,
      graduated_at: null,
      recent_quotes: [],
    };
  }
  return state.concepts[conceptId];
}

function ingestUtterances(state, utterances) {
  const newlyHitConcepts = new Map();
  let newlyProcessedCount = 0;

  for (const item of utterances) {
    const uid = hashId(`${item.source}::${item.text}`);
    if (state.processed_utterances[uid]) continue;
    state.processed_utterances[uid] = item.timestamp ?? true;
    newlyProcessedCount++;

    for (const rule of CONCEPT_RULES) {
      const entry = ensureConceptEntry(state, rule.conceptId);
      const hasActiveUse = rule.activePatterns.some((re) => re.test(item.text));
      if (hasActiveUse) {
        entry.active_uses += 1;
        if (entry.active_uses >= GRADUATION_THRESHOLD) {
          entry.status = "graduated";
          entry.graduated_at = entry.graduated_at ?? new Date().toISOString();
        } else if (entry.status === "unseen") {
          entry.status = "learning";
        }
        continue;
      }

      if (rule.contextGuard && !rule.contextGuard.test(item.text)) continue;
      const hasColloquialHit = rule.colloquialPatterns.some((re) => re.test(item.text));
      if (hasColloquialHit) {
        entry.colloquial_hits += 1;
        if (entry.status === "unseen") entry.status = "learning";
        const quoteRecord = { source: item.source, timestamp: item.timestamp, quote: item.text.slice(0, 260) };
        entry.recent_quotes = [quoteRecord, ...entry.recent_quotes].slice(0, 5);
        if (entry.status !== "graduated") {
          newlyHitConcepts.set(rule.conceptId, quoteRecord);
        }
      }
    }
  }

  state.updated_at = new Date().toISOString();
  return { newlyProcessedCount, newlyHitConcepts };
}

function buildCard(rule, entry, latestQuote, catalog) {
  const enriched = enrichConceptRule(rule, catalog);
  return {
    conceptId: enriched.conceptId,
    termEn: enriched.termEn,
    termZh: enriched.termZh,
    books: enriched.books,
    pageCitations: enriched.pageCitations,
    mastery: {
      status: entry.status,
      progress: `${Math.min(entry.active_uses, GRADUATION_THRESHOLD)}/${GRADUATION_THRESHOLD}`,
      colloquialHits: entry.colloquial_hits,
      quizPasses: entry.quiz_passes,
    },
    observedQuote: latestQuote ?? entry.recent_quotes[0] ?? null,
    bookDefinition: enriched.definition,
    bookPractice: enriched.practice,
    contrasts: enriched.contrasts,
    operationalBoundaryQuestion: enriched.operationalBoundaryQuestion,
    dispatchTemplate: enriched.dispatchTemplate,
    quiz: enriched.quiz,
  };
}

function formatMarkdownReport(result) {
  if (result.status === "SILENT_NO_HITS") return "";
  const lines = [];
  lines.push(`## 50本书实践中学习 · ${result.mode === "wrapup" ? "任务收尾概念复盘" : "个人词库进化摘要"}`);
  lines.push("");
  lines.push(`掌握度总览：已毕业 ${result.scoreboard.graduated} · 练习中 ${result.scoreboard.learning} · 本次新扫发言 ${result.newlyProcessedUtterances}`);
  lines.push("");
  for (const card of result.cards) {
    const cite = card.pageCitations[0] ?? card.books.join(", ");
    lines.push(`### ${card.termEn}（${card.termZh}） · ${cite} · 掌握度 ${card.mastery.progress}`);
    if (card.observedQuote) {
      lines.push(`- 你的历史原话（\`${card.observedQuote.source}\`）：「${card.observedQuote.quote}」`);
    }
    if (card.bookDefinition) {
      lines.push(`- 原书定义：${card.bookDefinition}`);
    }
    lines.push(`- 必问操作性边界：${card.operationalBoundaryQuestion}`);
    lines.push(`- 下次高密度派活句式：${card.dispatchTemplate}`);
    lines.push(`- 10 秒边界提取题：${card.quiz.prompt}`);
    for (const opt of card.quiz.options) {
      lines.push(`  - ${opt.key}. ${opt.text}`);
    }
    lines.push("");
  }
  return lines.join("\n").trim();
}

function computeScoreboard(state) {
  const entries = Object.values(state.concepts);
  return {
    graduated: entries.filter((e) => e.status === "graduated").length,
    learning: entries.filter((e) => e.status === "learning").length,
    tracked: entries.length,
    totalCatalogRules: CONCEPT_RULES.length,
  };
}

function parseCliArgs(argv) {
  const opts = {
    mode: "wrapup",
    wikiTermsDir: null,
    stateFile: null,
    workspaceAllowlist: null,
    grillingDirs: [],
    transcriptDirs: [],
    sessionFile: null,
    concept: null,
    pass: null,
    maxCards: null,
    json: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--json") opts.json = true;
    else if (flag === "--mode") opts.mode = argv[++i];
    else if (flag === "--wiki-dir") opts.wikiTermsDir = argv[++i];
    else if (flag === "--state-file") opts.stateFile = argv[++i];
    else if (flag === "--workspaces") opts.workspaceAllowlist = argv[++i].split(",").map((s) => s.trim()).filter(Boolean);
    else if (flag === "--grilling-dir") opts.grillingDirs.push(argv[++i]);
    else if (flag === "--transcript-dir") opts.transcriptDirs.push(argv[++i]);
    else if (flag === "--session-file") opts.sessionFile = argv[++i];
    else if (flag === "--concept") opts.concept = argv[++i];
    else if (flag === "--pass") opts.pass = argv[++i] === "true";
    else if (flag === "--max-cards") opts.maxCards = Number(argv[++i]);
    else if (flag === "--help" || flag === "-h") {
      console.log("用法: node scripts/mine-transcripts.mjs --mode <wrapup|digest|status|quiz> [选项]");
      process.exit(0);
    } else {
      throw new Error(`未知参数: ${flag}`);
    }
  }
  if (!["wrapup", "digest", "status", "quiz"].includes(opts.mode)) {
    throw new Error("--mode 仅支持 wrapup、digest、status、quiz");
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
    const config = loadResolvedConfig({
      wikiTermsDir: cli.wikiTermsDir,
      stateFile: cli.stateFile,
      ...(cli.workspaceAllowlist ? { workspaceAllowlist: cli.workspaceAllowlist } : {}),
      ...(cli.grillingDirs.length ? { grillingDirs: cli.grillingDirs } : {}),
      ...(cli.transcriptDirs.length ? { transcriptDirs: cli.transcriptDirs } : {}),
    });

    const state = loadOrInitState(config.stateFile);

    if (cli.mode === "quiz") {
      if (!cli.concept || typeof cli.pass !== "boolean") {
        throw new Error("quiz 模式需提供 --concept <id> 与 --pass <true|false>");
      }
      const rule = CONCEPT_RULES.find((r) => r.conceptId.toLowerCase() === cli.concept.toLowerCase());
      if (!rule) throw new Error(`未知概念标识: ${cli.concept}`);
      const entry = ensureConceptEntry(state, rule.conceptId);
      entry.quiz_attempts += 1;
      if (cli.pass) entry.quiz_passes += 1;
      if (entry.status === "unseen") entry.status = "learning";
      state.updated_at = new Date().toISOString();
      writeJsonAtomic(config.stateFile, state);
      console.log(JSON.stringify({ ok: true, conceptId: rule.conceptId, mastery: entry }, null, 2));
      process.exit(0);
    }

    if (cli.mode === "status") {
      console.log(JSON.stringify({
        ok: true,
        stateFile: config.stateFile,
        scoreboard: computeScoreboard(state),
        concepts: state.concepts,
      }, null, 2));
      process.exit(0);
    }

    requireValidWikiDir(config);
    const catalog = loadWikiCatalog(config.wikiTermsDir);

    const utterances = [];
    if (cli.sessionFile) {
      const resolvedSession = path.resolve(cli.sessionFile);
      utterances.push(...parseJsonlSessionFile(resolvedSession, config.workspaceAllowlist, path.dirname(resolvedSession)));
    } else {
      for (const gDir of config.grillingDirs) {
        utterances.push(...extractGrillingUtterances(gDir));
      }
      for (const tDir of config.transcriptDirs) {
        for (const f of walkJsonlFiles(tDir)) {
          utterances.push(...parseJsonlSessionFile(f, config.workspaceAllowlist, tDir));
        }
      }
    }

    const { newlyProcessedCount, newlyHitConcepts } = ingestUtterances(state, utterances);
    writeJsonAtomic(config.stateFile, state);

    const cap = cli.maxCards ?? (cli.mode === "wrapup" ? 2 : 3);
    let cards = [];

    if (cli.mode === "wrapup") {
      const candidates = CONCEPT_RULES.filter((r) => newlyHitConcepts.has(r.conceptId) && state.concepts[r.conceptId]?.status !== "graduated");
      cards = candidates.slice(0, cap).map((r) => buildCard(r, state.concepts[r.conceptId], newlyHitConcepts.get(r.conceptId), catalog));
    } else {
      const candidates = CONCEPT_RULES
        .filter((r) => {
          const e = state.concepts[r.conceptId];
          return e && e.status === "learning" && e.colloquial_hits > 0;
        })
        .sort((a, b) => (state.concepts[b.conceptId].colloquial_hits - state.concepts[a.conceptId].colloquial_hits));
      cards = candidates.slice(0, cap).map((r) => buildCard(r, state.concepts[r.conceptId], null, catalog));
    }

    const status = cards.length === 0 ? "SILENT_NO_HITS" : "CARDS_READY";
    const result = {
      ok: true,
      mode: cli.mode,
      status,
      newlyProcessedUtterances: newlyProcessedCount,
      scoreboard: computeScoreboard(state),
      cards,
    };

    if (cli.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      const md = formatMarkdownReport(result);
      if (md) console.log(md);
    }
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
