#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { loadResolvedConfig, loadCanonCards, readJsonFile, writeJsonAtomic } from "./lib/config.mjs";

const GRADUATION_THRESHOLD = 3;
const STATE_SCHEMA_VERSION = 2;
// 答对提取题后，该概念在这段时间内不再出卡。
const QUIZ_PASS_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
// v1 状态按旧规则 conceptId 记账；除下面这条外，旧键都等于新卡片的 conceptId。
const LEGACY_STATE_KEYS = { "Circuit Breaker (Shape Up)": "circuit-breaker--shape-up" };

const NOISE_SUBPATH_RE = /(?:^|[\\/])(?:evals|eval-fixtures|node_modules|\.git|acp-temp)(?:[\\/]|$)|pstack-cli-|headless-probe|-workspace(?:[\\/]|$)/i;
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

// 全量扫描转录目录：mtime 与 size 都没变的文件直接跳过。
// 游标只在同一组过滤条件下有效：被白名单拒掉的文件也记了游标，条件一变就得全部重读（发言哈希去重保证不重复计数）。
function scanTranscriptDirs(transcriptDirs, allowlist, state) {
  const scope = hashId(JSON.stringify([allowlist, transcriptDirs]));
  const previousCursors = state.cursor_scope === scope ? state.file_cursors : {};
  const utterances = [];
  const cursors = { ...previousCursors };
  let parsedFiles = 0;
  let skippedFiles = 0;
  for (const tDir of transcriptDirs) {
    for (const f of walkJsonlFiles(tDir)) {
      const { mtimeMs, size } = fs.statSync(f);
      cursors[f] = { mtimeMs, size };
      const prev = previousCursors[f];
      if (prev && prev.mtimeMs === mtimeMs && prev.size === size) {
        skippedFiles++;
        continue;
      }
      parsedFiles++;
      utterances.push(...parseJsonlSessionFile(f, allowlist, tDir));
    }
  }
  state.file_cursors = cursors;
  state.cursor_scope = scope;
  return { utterances, parsedFiles, skippedFiles };
}

function freshState() {
  return {
    schema_version: STATE_SCHEMA_VERSION,
    updated_at: null,
    graduation_threshold: GRADUATION_THRESHOLD,
    processed_utterances: {},
    cursor_scope: null,
    file_cursors: {},
    concepts: {},
  };
}

// 对不上任何卡片的旧键直接丢弃，否则会虚增 scoreboard 的 tracked / learning。
function migrateV1(existing, cards) {
  const byConceptId = new Map(cards.map((c) => [c.conceptId, c.cardId]));
  const concepts = {};
  for (const [key, entry] of Object.entries(existing.concepts)) {
    const cardId = LEGACY_STATE_KEYS[key] ?? byConceptId.get(key);
    if (cardId) concepts[cardId] = { ...entry, last_quiz: null };
  }
  return { ...freshState(), processed_utterances: existing.processed_utterances ?? {}, concepts };
}

function loadOrInitState(stateFile, cards) {
  if (!fs.existsSync(stateFile)) return freshState();
  let existing;
  try {
    existing = readJsonFile(stateFile);
  } catch {
    return freshState();
  }
  if (!existing?.concepts) return freshState();
  if (existing.schema_version === STATE_SCHEMA_VERSION) return existing;
  if ((existing.schema_version ?? 1) === 1) return migrateV1(existing, cards);
  throw new Error(`状态文件版本 ${existing.schema_version} 高于本脚本支持的 ${STATE_SCHEMA_VERSION}，请升级 harness-lexicon：${stateFile}`);
}

function ensureConceptEntry(state, cardId) {
  if (!state.concepts[cardId]) {
    state.concepts[cardId] = {
      status: "unseen",
      active_uses: 0,
      colloquial_hits: 0,
      quiz_passes: 0,
      quiz_attempts: 0,
      last_quiz: null,
      graduated_at: null,
      recent_quotes: [],
    };
  }
  return state.concepts[cardId];
}

function compileCard(card) {
  return {
    card,
    active: card.triggers.active.map((src) => new RegExp(src, "i")),
    colloquial: card.triggers.colloquial.map((src) => new RegExp(src, "i")),
    contextGuard: card.triggers.contextGuard ? new RegExp(card.triggers.contextGuard, "i") : null,
  };
}

function ingestUtterances(state, utterances, rules) {
  const newlyHitConcepts = new Map();
  let newlyProcessedCount = 0;

  for (const item of utterances) {
    const uid = hashId(`${item.source}::${item.text}`);
    if (state.processed_utterances[uid]) continue;
    state.processed_utterances[uid] = item.timestamp ?? true;
    newlyProcessedCount++;

    for (const rule of rules) {
      const { cardId } = rule.card;
      const hasActiveUse = rule.active.some((re) => re.test(item.text));
      if (hasActiveUse) {
        const entry = ensureConceptEntry(state, cardId);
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
      const hasColloquialHit = rule.colloquial.some((re) => re.test(item.text));
      if (hasColloquialHit) {
        const entry = ensureConceptEntry(state, cardId);
        entry.colloquial_hits += 1;
        if (entry.status === "unseen") entry.status = "learning";
        const quoteRecord = { source: item.source, timestamp: item.timestamp, quote: item.text.slice(0, 260) };
        entry.recent_quotes = [quoteRecord, ...entry.recent_quotes].slice(0, 5);
        if (entry.status !== "graduated") {
          newlyHitConcepts.set(cardId, quoteRecord);
        }
      }
    }
  }

  state.updated_at = new Date().toISOString();
  return { newlyProcessedCount, newlyHitConcepts };
}

// 出卡排序：最近答错的优先复现；最近答对的在冷却期内不出卡；其余按口语命中次数。
function rankCandidates(cards, state, now) {
  const quizRank = (e) => (e.last_quiz && !e.last_quiz.pass ? 0 : 1);
  return cards
    .filter((c) => {
      const lq = state.concepts[c.cardId].last_quiz;
      return !(lq?.pass && now - Date.parse(lq.at) < QUIZ_PASS_COOLDOWN_MS);
    })
    .sort((a, b) => {
      const ea = state.concepts[a.cardId];
      const eb = state.concepts[b.cardId];
      return quizRank(ea) - quizRank(eb) || eb.colloquial_hits - ea.colloquial_hits;
    });
}

function buildCard(card, entry, latestQuote) {
  return {
    cardId: card.cardId,
    termEn: card.conceptId,
    termZh: card.zh,
    sense: card.sense ?? null,
    pageCitations: card.citations,
    mastery: {
      status: entry.status,
      progress: `${Math.min(entry.active_uses, GRADUATION_THRESHOLD)}/${GRADUATION_THRESHOLD}`,
      colloquialHits: entry.colloquial_hits,
      quizPasses: entry.quiz_passes,
      lastQuiz: entry.last_quiz,
    },
    observedQuote: latestQuote ?? entry.recent_quotes[0] ?? null,
    operationalBoundaryQuestion: card.boundaryQuestion,
    dispatchTemplate: card.actionConstraint,
    counterExample: card.counterExample,
    quiz: card.quiz ?? null,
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
    const sense = card.sense ? ` · ${card.sense}` : "";
    lines.push(`### ${card.termEn}（${card.termZh}${sense}） · ${card.pageCitations.join("、")} · 掌握度 ${card.mastery.progress}`);
    if (card.observedQuote) {
      lines.push(`- 你的历史原话（\`${card.observedQuote.source}\`）：「${card.observedQuote.quote}」`);
    }
    lines.push(`- 必问操作性边界：${card.operationalBoundaryQuestion}`);
    lines.push(`- 下次高密度派活句式：${card.dispatchTemplate}`);
    lines.push(`- 不适用边界：${card.counterExample}`);
    if (card.quiz) {
      lines.push(`- 10 秒边界提取题：${card.quiz.prompt}`);
      for (const opt of card.quiz.options) {
        lines.push(`  - ${opt.key}. ${opt.text}`);
      }
    }
    lines.push("");
  }
  return lines.join("\n").trim();
}

function computeScoreboard(state, cards) {
  const entries = Object.values(state.concepts);
  return {
    graduated: entries.filter((e) => e.status === "graduated").length,
    learning: entries.filter((e) => e.status === "learning").length,
    tracked: entries.length,
    totalCards: cards.length,
  };
}

function parseCliArgs(argv) {
  const opts = {
    mode: "wrapup",
    canonScript: null,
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
    else if (flag === "--canon-script") opts.canonScript = argv[++i];
    else if (flag === "--state-file") opts.stateFile = argv[++i];
    else if (flag === "--workspaces") opts.workspaceAllowlist = argv[++i].split(",").map((s) => s.trim()).filter(Boolean);
    else if (flag === "--grilling-dir") opts.grillingDirs.push(argv[++i]);
    else if (flag === "--transcript-dir") opts.transcriptDirs.push(argv[++i]);
    else if (flag === "--session-file") opts.sessionFile = argv[++i];
    else if (flag === "--concept") opts.concept = argv[++i];
    else if (flag === "--pass") {
      const v = argv[++i];
      if (v !== "true" && v !== "false") throw new Error("--pass 只接受 true 或 false");
      opts.pass = v === "true";
    } else if (flag === "--max-cards") {
      opts.maxCards = Number(argv[++i]);
      if (!Number.isInteger(opts.maxCards) || opts.maxCards < 1) throw new Error("--max-cards 必须是正整数");
    }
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
      ...(cli.canonScript ? { canonScript: cli.canonScript } : {}),
      stateFile: cli.stateFile,
      ...(cli.workspaceAllowlist ? { workspaceAllowlist: cli.workspaceAllowlist } : {}),
      ...(cli.grillingDirs.length ? { grillingDirs: cli.grillingDirs } : {}),
      ...(cli.transcriptDirs.length ? { transcriptDirs: cli.transcriptDirs } : {}),
    });

    const cards = loadCanonCards(config);
    const byId = new Map(cards.map((c) => [c.cardId, c]));
    const state = loadOrInitState(config.stateFile, cards);

    if (cli.mode === "quiz") {
      if (!cli.concept || typeof cli.pass !== "boolean") {
        throw new Error("quiz 模式需提供 --concept <cardId> 与 --pass <true|false>");
      }
      const card = byId.get(cli.concept);
      if (!card) throw new Error(`未知卡片标识: ${cli.concept}（用卡片的 cardId）`);
      const entry = ensureConceptEntry(state, card.cardId);
      entry.quiz_attempts += 1;
      if (cli.pass) entry.quiz_passes += 1;
      entry.last_quiz = { pass: cli.pass, at: new Date().toISOString() };
      if (entry.status === "unseen") entry.status = "learning";
      state.updated_at = new Date().toISOString();
      writeJsonAtomic(config.stateFile, state);
      console.log(JSON.stringify({ ok: true, cardId: card.cardId, mastery: entry }, null, 2));
      process.exit(0);
    }

    if (cli.mode === "status") {
      console.log(JSON.stringify({
        ok: true,
        stateFile: config.stateFile,
        scoreboard: computeScoreboard(state, cards),
        concepts: state.concepts,
      }, null, 2));
      process.exit(0);
    }

    const utterances = [];
    let parsedFiles = 0;
    let skippedFiles = 0;
    if (cli.sessionFile) {
      const resolvedSession = path.resolve(cli.sessionFile);
      utterances.push(...parseJsonlSessionFile(resolvedSession, config.workspaceAllowlist, path.dirname(resolvedSession)));
      parsedFiles = 1;
    } else {
      for (const gDir of config.grillingDirs) {
        utterances.push(...extractGrillingUtterances(gDir));
      }
      const scan = scanTranscriptDirs(config.transcriptDirs, config.workspaceAllowlist, state);
      utterances.push(...scan.utterances);
      ({ parsedFiles, skippedFiles } = scan);
    }

    const { newlyProcessedCount, newlyHitConcepts } = ingestUtterances(state, utterances, cards.map(compileCard));
    writeJsonAtomic(config.stateFile, state);

    const cap = cli.maxCards ?? (cli.mode === "wrapup" ? 2 : 3);
    const now = Date.now();
    let shownCards = [];

    if (cli.mode === "wrapup") {
      const candidates = cards.filter((c) => newlyHitConcepts.has(c.cardId) && state.concepts[c.cardId]?.status !== "graduated");
      shownCards = rankCandidates(candidates, state, now).slice(0, cap)
        .map((c) => buildCard(c, state.concepts[c.cardId], newlyHitConcepts.get(c.cardId)));
    } else {
      const candidates = cards.filter((c) => {
        const e = state.concepts[c.cardId];
        return e && e.status === "learning" && e.colloquial_hits > 0;
      });
      shownCards = rankCandidates(candidates, state, now).slice(0, cap)
        .map((c) => buildCard(c, state.concepts[c.cardId], null));
    }

    const status = shownCards.length === 0 ? "SILENT_NO_HITS" : "CARDS_READY";
    const result = {
      ok: true,
      mode: cli.mode,
      status,
      newlyProcessedUtterances: newlyProcessedCount,
      files: { parsed: parsedFiles, skippedUnchanged: skippedFiles },
      scoreboard: computeScoreboard(state, cards),
      cards: shownCards,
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
