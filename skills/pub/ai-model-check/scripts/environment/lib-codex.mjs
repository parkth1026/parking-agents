/**
 * OpenAI / Codex 专属：账号与配置脱敏读取、会话记录解析、官方风控事件扫描、可选分流探针、E5 额度线索。
 *
 * 证据层（只有官方协议里存在、且能归属到当前账号的事件才算证据）：
 *   E1 日志库中的 model/rerouted、model/verification、model/safetyBuffering、cyber_policy
 *   E2 会话记录中的客户端警告事件（用户角色文本只记为疑似）
 *   E3 现场分流探针（--probe --confirm-quota）
 *   E4 网页端 Codex 用量分析（只能人工核对）
 *   E5 本地数据无法解释的周额度上涨（线索，不是证据，不计入证据层判决）
 */

import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, rmSync, unlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DAY_MS, killTree, readJsonSafe, redactText, registerSecret, shortHash, urlHost } from "./lib-common.mjs";
import { median } from "../degrade/lib-stats.mjs";

export const REROUTE_PATTERN = /model rerouted:\s*(\S+)\s*->\s*(\S+)\s*\(([^)]*)\)/i;
export const CYBER_PATTERN = /cyber_policy|CyberPolicy|high-risk cyber|cybersecurity risk|trusted_access_for_cyber|Trusted Access for Cyber/i;
export const FLAG_WARNING_PATTERN = /account was flagged|multiple flags for possible|request was routed to|re-routed to reduce cyber/i;

export function resolveCodexHome(custom, env = process.env) {
  if (custom) return path.resolve(custom);
  if (env.CODEX_HOME) return path.resolve(env.CODEX_HOME);
  return path.join(os.homedir(), ".codex");
}

function readAuthFile(codexHome) {
  const raw = readJsonSafe(path.join(codexHome, "auth.json"));
  if (!raw) return null;
  const jwt = raw.tokens?.id_token || raw.tokens?.access_token;
  let payload = null;
  if (typeof jwt === "string" && jwt.split(".").length >= 2) {
    try {
      payload = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8"));
    } catch {
      // 格式异常的 JWT 只是拿不到套餐与账号字段
    }
  }
  const oai = payload?.["https://api.openai.com/auth"] || {};
  for (const v of [raw.OPENAI_API_KEY, raw.tokens?.account_id, raw.tokens?.access_token, raw.tokens?.refresh_token, raw.tokens?.id_token, oai.chatgpt_account_id, oai.chatgpt_user_id, payload?.sub, payload?.email]) {
    registerSecret(v);
  }
  return { raw, oai };
}

/** 极简 TOML：只取顶层 model / model_provider 与各 provider 的 base_url 主机。 */
export function inspectConfigToml(codexHome) {
  const out = { model: null, reasoningEffort: null, modelProvider: null, providers: {} };
  const cfg = path.join(codexHome, "config.toml");
  if (existsSync(cfg)) {
    let section = "";
    for (const rawLine of readFileSafe(cfg).split(/\r?\n/)) {
      const line = rawLine.replace(/\s+#.*$/, "").trim();
      if (!line || line.startsWith("#")) continue;
      const sec = line.match(/^\[([^\]]+)\]$/);
      if (sec) {
        section = sec[1].trim();
        continue;
      }
      const kv = line.match(/^([A-Za-z0-9_.-]+)\s*=\s*(.+)$/);
      if (!kv) continue;
      const val = kv[2].trim().replace(/^["']|["']$/g, "");
      if (!section) {
        if (kv[1] === "model") out.model = val;
        else if (kv[1] === "model_reasoning_effort") out.reasoningEffort = val;
        else if (kv[1] === "model_provider") out.modelProvider = val;
      } else if (section.startsWith("model_providers.") && kv[1] === "base_url") {
        const name = section.slice("model_providers.".length).replace(/^["']|["']$/g, "");
        out.providers[name] = { baseUrl: urlHost(val)?.display || "<invalid-url>" };
      }
    }
  }
  const effectiveProvider = out.modelProvider || "openai";
  return { ...out, effectiveProvider, activeCustomBaseUrl: out.providers[effectiveProvider]?.baseUrl || null };
}

function readFileSafe(p) {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return "";
  }
}

/** Codex 本地画像：登录方式、套餐、账号哈希、provider 与自定义地址。 */
export function inspectCodex(codexHome) {
  const present = existsSync(codexHome);
  const auth = present ? readAuthFile(codexHome) : null;
  const config = present ? inspectConfigToml(codexHome) : null;
  let authMode = "none";
  if (auth) {
    const m = String(auth.raw.auth_mode || "").toLowerCase();
    if (m === "chatgpt" || auth.raw.tokens?.id_token) authMode = "oauth";
    else if (m.includes("api") || auth.raw.OPENAI_API_KEY) authMode = "api_key";
    else authMode = "unknown";
  }
  if (config?.activeCustomBaseUrl && !/openai\.com|azure\.com/i.test(config.activeCustomBaseUrl)) authMode = "relay";
  const accountId = auth?.raw.tokens?.account_id || auth?.oai.chatgpt_account_id || "";
  return {
    present,
    home: codexHome,
    authMode,
    accountHash: accountId ? shortHash(accountId) : "unknown",
    planType: auth?.oai.chatgpt_plan_type || null,
    provider: config?.effectiveProvider || null,
    customBaseUrl: config?.activeCustomBaseUrl || null,
    model: config?.model || null,
  };
}

/* ------------------------------ 会话记录 ------------------------------ */

export function listRolloutFiles(codexHome) {
  const out = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.name.endsWith(".jsonl")) out.push(full);
    }
  };
  walk(path.join(codexHome, "sessions"));
  walk(path.join(codexHome, "archived_sessions"));
  return out;
}

/** 按块读取、逐行产出 Buffer：会话记录可达数百 MB，整读会撞上 V8 单串上限。 */
function* readLineBuffers(filePath, chunkSize = 4 << 20) {
  const fd = openSync(filePath, "r");
  try {
    const buf = Buffer.allocUnsafe(chunkSize);
    let carry = [];
    let n;
    while ((n = readSync(fd, buf, 0, chunkSize, null)) > 0) {
      let start = 0;
      let idx;
      while ((idx = buf.indexOf(10, start)) !== -1 && idx < n) {
        const piece = buf.subarray(start, idx);
        if (carry.length) {
          yield Buffer.concat([...carry, piece]);
          carry = [];
        } else yield piece;
        start = idx + 1;
      }
      if (start < n) carry.push(Buffer.from(buf.subarray(start, n)));
    }
    if (carry.length) yield Buffer.concat(carry);
  } finally {
    closeSync(fd);
  }
}

const SYSTEM_EVENT_KINDS = new Set(["error", "warning", "stream_error", "model_rerouted", "background_event"]);
const HEAD_TYPE = /"type":"(\w+)"/;
const HEAD_PAYLOAD_TYPE = /"payload":\{"type":"(\w+)"/;
const HEAD_TS = /"timestamp":"([^"]+)"/;

/** 解析单个会话：账号哈希、时间范围、用过的模型、周额度快照、客户端风控警告（系统事件）与疑似（用户粘贴）。 */
export function parseRolloutFile(filePath) {
  let accountHash = "unknown";
  let firstTs = null;
  let lastTs = null;
  let model = null;
  const models = {};
  const quota = [];
  const flagHits = [];
  const suspectedHits = [];
  try {
    for (const lineBuf of readLineBuffers(filePath)) {
      if (!lineBuf.length) continue;
      const head = lineBuf.toString("utf8", 0, Math.min(320, lineBuf.length));
      const ts = Date.parse(head.match(HEAD_TS)?.[1] || "") || null;
      if (ts) {
        firstTs = firstTs === null ? ts : Math.min(firstTs, ts);
        lastTs = lastTs === null ? ts : Math.max(lastTs, ts);
      }
      const type = head.match(HEAD_TYPE)?.[1];
      const payloadType = head.match(HEAD_PAYLOAD_TYPE)?.[1];
      const isSystemEvent = type === "event_msg" && SYSTEM_EVENT_KINDS.has(payloadType);
      const isUserText = type === "response_item" && head.includes('"role":"user"');
      const isTokenCount = type === "event_msg" && payloadType === "token_count";
      // 先看行首判断类型：工具输出、截图等大行不解码，不进 JSON.parse 与正则
      if (type !== "session_meta" && type !== "turn_context" && !isSystemEvent && !isUserText && !isTokenCount) continue;
      const line = lineBuf.toString("utf8");
      // 只有客户端事件算系统证据；用户角色文本可能是粘贴的内容，只记疑似；助手正文一律忽略
      const suspicious = (isSystemEvent || isUserText) && (REROUTE_PATTERN.test(line) || CYBER_PATTERN.test(line) || FLAG_WARNING_PATTERN.test(line));
      if (isUserText && !suspicious) continue;
      let obj;
      try {
        obj = JSON.parse(line);
      } catch {
        continue;
      }
      if (suspicious) {
        // 先脱敏再截断：截断点落在令牌中间时，残片不再匹配脱敏规则
        const text = redactText(JSON.stringify(obj.payload)).slice(0, 300);
        (isSystemEvent ? flagHits : suspectedHits).push({ ts: obj.timestamp || null, kind: isSystemEvent ? payloadType : "user_text", text });
      }
      if (type === "session_meta" && obj.payload?.creator_account_id) accountHash = shortHash(obj.payload.creator_account_id);
      else if (type === "turn_context" && obj.payload?.model) {
        model = obj.payload.model;
        models[model] = (models[model] || 0) + 1;
      } else if (isTokenCount) {
        const snapshot = weeklyQuotaSnapshot(obj.payload, model);
        if (snapshot) quota.push({ ts, ...snapshot });
      }
    }
  } catch {
    // 文件在扫描期间被归档移动或被占用：跳过这一个会话
    return null;
  }
  return { filePath, accountHash, firstTs, lastTs, models, quota, flagHits, suspectedHits };
}

/** E5：从 token_count 事件取周额度窗口（window_minutes = 10080）的快照；本机消耗 = 未命中缓存的输入词元 + 输出词元。 */
function weeklyQuotaSnapshot(payload, model) {
  const limits = payload.rate_limits;
  const last = payload.info?.last_token_usage;
  const weekly = [limits?.primary, limits?.secondary].find((w) => w && w.window_minutes === 10080);
  if (!weekly || !last) return null;
  const cached = last.cached_input_tokens || 0;
  return {
    usedPercent: weekly.used_percent,
    resetsAt: weekly.resets_at,
    windowMinutes: weekly.window_minutes,
    planType: limits.plan_type || null,
    model,
    localTokens: Math.max(0, (last.input_tokens || 0) - cached) + (last.output_tokens || 0),
    cachedTokens: cached,
  };
}

export function loadSessions(codexHome) {
  return listRolloutFiles(codexHome).map(parseRolloutFile).filter(Boolean);
}

/* ------------------------------ 额度线索（E5） ------------------------------ */

/**
 * E5：按账号、按周额度窗口比较“额度上涨”与“本机记录到的消耗”。
 * - 只用 window_minutes = 10080 的周窗口；同一时间戳的重复快照去重；
 * - 每个套餐单独建基线（至少 3 个单一套餐、本机消耗 >= 2M 词元的窗口）；跨套餐窗口不判断；
 * - 上涨 >= 10 个百分点且超过本机消耗可解释量 3 倍时，记为“无法解释的上涨”。
 * 这是线索，不是归因：不计入证据层判决，也不自动升级为共享风险（F10 只认用户自报）。
 */
export function analyzeQuota(sessions, accountHash) {
  const seen = new Set();
  const events = sessions
    .filter((s) => s.accountHash === accountHash)
    .flatMap((s) => s.quota)
    .filter((q) => q.ts && typeof q.usedPercent === "number" && q.windowMinutes === 10080)
    .sort((a, b) => a.ts - b.ts)
    .filter((q) => {
      const k = `${q.ts}|${q.usedPercent}|${q.localTokens}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  const windows = new Map();
  for (const e of events) {
    const key = `${Math.round((e.resetsAt || 0) / 3600)}`;
    if (!windows.has(key)) windows.set(key, []);
    windows.get(key).push(e);
  }
  const rows = [];
  for (const [, evs] of windows) {
    const first = evs[0];
    const last = evs[evs.length - 1];
    const plans = [...new Set(evs.map((e) => e.planType).filter(Boolean))];
    const rise = Math.max(0, Math.max(...evs.map((e) => e.usedPercent)) - first.usedPercent);
    const localMtok = evs.slice(1).reduce((s, e) => s + e.localTokens, 0) / 1e6;
    rows.push({
      windowResetsAt: first.resetsAt ? new Date(first.resetsAt * 1000).toISOString() : null,
      from: new Date(first.ts).toISOString(),
      to: new Date(last.ts).toISOString(),
      planTypes: plans,
      models: [...new Set(evs.map((e) => e.model).filter(Boolean))],
      snapshots: evs.length,
      risePercent: rise,
      localMtok: Number(localMtok.toFixed(2)),
    });
  }
  const baselines = {};
  for (const plan of new Set(rows.filter((r) => r.planTypes.length === 1).map((r) => r.planTypes[0]))) {
    const rates = rows
      .filter((r) => r.planTypes.length === 1 && r.planTypes[0] === plan && r.localMtok >= 2 && r.risePercent > 0)
      .map((r) => r.risePercent / r.localMtok);
    baselines[plan] = rates.length >= 3 ? Number(median(rates).toFixed(3)) : null;
  }
  for (const r of rows) {
    const plan = r.planTypes.length === 1 ? r.planTypes[0] : null;
    const base = plan ? baselines[plan] : null;
    r.crossPlan = r.planTypes.length > 1;
    r.expectedRise = base === null || base === undefined ? null : Number((r.localMtok * base).toFixed(1));
    r.unexplainedRise = r.expectedRise !== null && r.risePercent >= 10 && r.risePercent > 3 * Math.max(1, r.expectedRise);
  }
  const planTimeline = [];
  for (const e of events) {
    if (e.planType && planTimeline[planTimeline.length - 1]?.planType !== e.planType) {
      planTimeline.push({ planType: e.planType, since: new Date(e.ts).toISOString() });
    }
  }
  return {
    windows: rows,
    baselinePercentPerMtokByPlan: baselines,
    unexplained: rows.filter((r) => r.unexplainedRise),
    planTimeline,
    caveats: [
      "本机消耗只统计这个 CODEX_HOME 的会话：其他设备、云端任务，以及与 ChatGPT 共享的用量，都会表现为“本机未记录”。",
      "不同模型、推理档位与缓存比例的计费权重不同，未加权的词元只能粗略对照额度。",
      "跨套餐的窗口不做判断；每个套餐至少要有 3 个可用窗口才建立基线。",
      "“无法解释的上涨”是线索，不是共享使用的证据；要先排除用户自己的其他用量。",
    ],
  };
}

/* ------------------------------ 日志库 ------------------------------ */

const LOG_EVENTS = [
  { event: "turn/completed" },
  { event: "model/rerouted", flag: "model/rerouted（服务端返回模型与请求不一致）" },
  { event: "model/verification", flag: "model/verification（要求网络安全身份验证）" },
  { event: "model/safetyBuffering/updated", flag: "safetyBuffering（启用了额外安全检查）" },
];
const LOG_SCAN_SQL = `select min(ts) a, max(ts) b, count(*) n,
  ${LOG_EVENTS.map((_, i) => `sum(feedback_log_body like ? or feedback_log_body like ?) e${i}`).join(",\n  ")},
  sum(level in ('WARN','ERROR') and (feedback_log_body like '%cyber_policy%' or feedback_log_body like '%flagged for%' or feedback_log_body like '%trusted_access_for_cyber%')) policy,
  sum(feedback_log_body like '%at capacity%' or feedback_log_body like '%server_overloaded%') capacity
from logs`;
const LOG_SCAN_PARAMS = LOG_EVENTS.flatMap(({ event }) => [`%app-server event: ${event} %`, `%app-server event: ${event}`]);

/**
 * E1：日志行不带会话编号，用“日志时间窗口内活跃的会话属于哪些账号”来归属：
 * 只有窗口内活跃会话全部属于当前账号时，事件才算当前账号的。
 */
export async function scanLogDatabases(codexHome, sessions, accountHash) {
  let DatabaseSync;
  try {
    ({ DatabaseSync } = await import("node:sqlite"));
  } catch {
    return { available: false, reason: "当前 Node 没有 node:sqlite（需要 Node >= 22.5）", databases: [] };
  }
  if (!existsSync(codexHome)) return { available: true, databases: [] };
  const out = [];
  for (const name of readdirSync(codexHome).filter((n) => /^logs_\d+\.sqlite$/.test(n))) {
    let db;
    try {
      db = new DatabaseSync(path.join(codexHome, name), { readOnly: true });
      const r = db.prepare(LOG_SCAN_SQL).get(...LOG_SCAN_PARAMS);
      const fromMs = r.a ? r.a * 1000 : null;
      const toMs = r.b ? r.b * 1000 + 999 : null;
      const active = new Set(
        sessions.filter((s) => fromMs && s.firstTs !== null && s.lastTs !== null && s.lastTs >= fromMs && s.firstTs <= toMs).map((s) => s.accountHash)
      );
      out.push({
        name,
        from: fromMs ? new Date(fromMs).toISOString() : null,
        to: toMs ? new Date(toMs).toISOString() : null,
        rows: r.n,
        events: Object.fromEntries(LOG_EVENTS.map(({ event }, i) => [event, r[`e${i}`] ?? 0])),
        policyErrors: r.policy ?? 0,
        capacityErrors: r.capacity ?? 0,
        attribution: !active.size ? "UNATTRIBUTED_NO_SESSIONS" : active.size === 1 && active.has(accountHash) ? "CURRENT_ACCOUNT" : "UNATTRIBUTED_MIXED_ACCOUNTS",
        activeAccountCount: active.size,
      });
    } catch (err) {
      out.push({ name, error: err.message });
    } finally {
      db?.close();
    }
  }
  return { available: true, databases: out };
}

export function assessCodexEvidence({ logs, sessionHits, suspectedHits, probe }) {
  const confirmed = [];
  const notes = [];
  for (const d of logs.databases || []) {
    if (d.error) continue;
    const found = LOG_EVENTS.filter((x) => x.flag && d.events[x.event] > 0).map((x) => `${d.events[x.event]} 次 ${x.flag}`);
    if (d.policyErrors > 0) found.push(`${d.policyErrors} 条网络安全策略错误或标记警告`);
    if (found.length) {
      if (d.attribution === "CURRENT_ACCOUNT") confirmed.push(...found.map((f) => `${d.name}: ${f}`));
      else notes.push(`${d.name}: ${found.join("；")}——目录级事件，日志窗口内有 ${d.activeAccountCount} 个账号活跃，无法归属到当前账号`);
    }
    if (d.capacityErrors > 0) notes.push(`${d.name}: ${d.capacityErrors} 条容量不足/过载错误（服务端拥堵，不是账号标记）`);
  }
  if (sessionHits.length) confirmed.push(`会话记录中 ${sessionHits.length} 条客户端风控警告事件`);
  if (suspectedHits.length) notes.push(`会话中有 ${suspectedHits.length} 条用户角色文本提到风控字样，可能是粘贴的内容，只作疑似`);
  if (probe?.ran) {
    for (const r of probe.results) {
      for (const rr of r.reroutes || []) confirmed.push(`现场探针：${rr.from} 被分流到 ${rr.to}（${rr.reason}）`);
      for (const c of r.cyberSignals || []) confirmed.push(`现场探针：${r.model} 返回网络安全策略信号：${c}`);
    }
  }
  const coverage = (logs.databases || [])
    .filter((d) => !d.error)
    .map((d) => `${d.name} ${d.from?.slice(0, 10) ?? "?"}..${d.to?.slice(0, 10) ?? "?"}（turn/completed ${d.events["turn/completed"]} 次；归属 ${d.attribution}）`);
  let verdict = "NO_EVIDENCE_FOUND_PASSIVE_ONLY";
  if (confirmed.length) verdict = "FLAG_CONFIRMED";
  else if (probe?.ran && probe.results.length && probe.results.every((r) => r.ok)) verdict = "NO_DISCLOSED_FLAG";
  return {
    verdict,
    confirmed,
    notes,
    logCoverage: coverage,
    blindSpots: [
      "服务端如果连 OpenAI-Model 响应头一起改写，客户端无法发现分流（静默替换不可见）。",
      "codex exec 会丢弃 model/verification 事件，现场探针看不到“要求身份验证”；这一项只能靠日志库或桌面端提示。",
      "Codex 日志库只保留很短的时间窗口；日志行不带会话编号，多账号目录下无法归属。",
      "E4：请人工登录 ChatGPT 网页端，在 Codex 用量分析（Analytics）里查看按模型统计的实际用量。",
    ],
  };
}

/** 近 14 天所选账号最常用的模型（探针默认对象）。 */
export function pickProbeModels(sessions, accountHash, fallback, now = Date.now()) {
  const counts = {};
  for (const s of sessions) {
    if (s.accountHash !== accountHash || !s.lastTs || s.lastTs < now - 14 * DAY_MS) continue;
    for (const [m, n] of Object.entries(s.models)) counts[m] = (counts[m] || 0) + n;
  }
  const list = Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([m]) => m).slice(0, 3);
  if (!list.length && fallback) list.push(fallback);
  return list;
}

/* ------------------------------ 探针 ------------------------------ */

function invokeCodex({ args, promptText, cwd, codexHome, timeoutMs }) {
  return new Promise((resolve) => {
    const started = Date.now();
    const env = { ...process.env, CODEX_HOME: codexHome };
    const child =
      process.platform === "win32"
        ? spawn("cmd.exe", ["/d", "/s", "/c", "codex", ...args], { cwd, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true })
        : spawn("codex", args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    let hardStop = null;
    const done = (code, errText) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(hardStop);
      resolve({ code, timedOut, elapsedMs: Date.now() - started, stdout, stderr: errText ?? stderr });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
      // 杀进程树失败时孙进程仍握着管道，close 不会来；到点强制收尾
      hardStop = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        done(-1);
      }, 5000);
    }, timeoutMs);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (c) => (stdout += c));
    child.stderr.on("data", (c) => (stderr += c));
    child.stdin.on("error", () => {});
    child.stdin.end(promptText, "utf8");
    child.on("error", (err) => done(-1, err.message));
    child.on("close", (code) => done(code));
  });
}

/** 解析 `codex exec --json`：分流在这里表现为 item.completed / error，文本 "model rerouted: a -> b (reason)"。 */
export function parseExecJsonl(stdout) {
  const r = { threadId: null, usage: null, lastAgentText: "", errors: [], reroutes: [], cyberSignals: [] };
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let ev;
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }
    if (ev.type === "thread.started") r.threadId = ev.thread_id || r.threadId;
    else if (ev.type === "turn.completed") r.usage = ev.usage || r.usage;
    else if (ev.type === "turn.failed") r.errors.push(ev.error?.message || "turn.failed");
    else if (ev.type === "error") r.errors.push(ev.message || "error");
    else if (ev.type === "item.completed" && ev.item) {
      const it = ev.item;
      if (it.type === "agent_message" && typeof it.text === "string") r.lastAgentText = it.text;
      else if (it.type === "error") {
        const m = (it.message || "").match(REROUTE_PATTERN);
        if (m) r.reroutes.push({ from: m[1], to: m[2], reason: m[3] });
        else r.errors.push(it.message || "");
      }
    }
  }
  for (const msg of r.errors) if (CYBER_PATTERN.test(msg) || FLAG_WARNING_PATTERN.test(msg)) r.cyberSignals.push(redactText(msg).slice(0, 300));
  return r;
}

/** 让探针不受用户本地配置、规则、工具与记忆影响，并固定走官方通道。 */
export function isolatedExecArgs({ model, workDir }) {
  const args = ["exec", "--json", "--ephemeral", "-s", "read-only", "--skip-git-repo-check", "--ignore-user-config", "--ignore-rules"];
  for (const f of ["shell_tool", "unified_exec", "apps", "browser_use", "computer_use", "memories"]) args.push("--disable", f);
  args.push("-c", "model_provider=openai", "-c", "web_search=disabled", "-m", model, "-c", "model_reasoning_effort=low", "-C", workDir, "-");
  return args;
}

/** E3：每个模型 1 次极短请求，只看有没有分流与网络安全信号。 */
export async function runRerouteProbe({ model, codexHome, timeoutMs = 180000 }) {
  const workDir = mkdtempSync(path.join(os.tmpdir(), "ai-model-check-probe-"));
  try {
    const res = await invokeCodex({ args: isolatedExecArgs({ model, workDir }), promptText: "Reply with exactly the word OK and nothing else.", cwd: workDir, codexHome, timeoutMs });
    const parsed = parseExecJsonl(res.stdout);
    const rollout = parsed.threadId ? listRolloutFiles(codexHome).find((f) => path.basename(f).includes(parsed.threadId)) : null;
    if (rollout) {
      try {
        unlinkSync(rollout);
      } catch {
        // --ephemeral 可能已跳过落盘
      }
    }
    let error = null;
    if (res.timedOut) error = `超时 ${Math.round(timeoutMs / 1000)}s`;
    else if (!(res.code === 0 && parsed.usage)) error = redactText(parsed.errors.join("; ") || res.stderr.trim() || `退出码 ${res.code}`).slice(0, 300);
    return { model, ok: !error, error, elapsedMs: res.elapsedMs, reroutes: parsed.reroutes, cyberSignals: parsed.cyberSignals };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}
