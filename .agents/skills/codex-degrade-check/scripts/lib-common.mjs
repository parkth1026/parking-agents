/**
 * 公共层：定位 CODEX_HOME、脱敏读取账号与配置、解析会话记录、调用 codex exec、识别分流事件。
 *
 * 安全不变量：任何输出都不含明文令牌、邮箱、原始 account_id 或完整出口 IP。
 */

import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REROUTE_PATTERN = /model rerouted:\s*(\S+)\s*->\s*(\S+)\s*\(([^)]*)\)/i;
export const CYBER_PATTERN =
  /cyber_policy|CyberPolicy|high-risk cyber|cybersecurity risk|trusted_access_for_cyber|Trusted Access for Cyber/i;
export const FLAG_WARNING_PATTERN =
  /account was flagged|multiple flags for possible|request was routed to|re-routed to reduce cyber/i;

export function shortHash(value) {
  if (!value) return "unknown";
  return createHash("sha256").update(String(value)).digest("hex").slice(0, 8);
}

export function resolveCodexHome(customHome) {
  if (customHome) return path.resolve(customHome);
  if (process.env.CODEX_HOME) return path.resolve(process.env.CODEX_HOME);
  return path.join(os.homedir(), ".codex");
}

/** 本技能自己的持久状态目录（出口历史、哨兵记录、标定结果）。 */
export const DAY_MS = 86400000;

export function resolveStateDir(custom) {
  const base = custom || process.env.CODEX_DEGRADE_CHECK_STATE;
  const dir = base ? path.resolve(base) : path.join(os.homedir(), ".codex-degrade-check");
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function readJsonSafe(filePath, fallback = null) {
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

/**
 * 读取 auth.json 与其中 JWT 的载荷。inspectAuth 与 registerSecretsFrom 共用，
 * 保证“读到的身份字段”与“登记脱敏的字段”来自同一处。
 */
function readAuthFile(codexHome) {
  const raw = readJsonSafe(path.join(codexHome, "auth.json"));
  if (!raw) return null;
  const jwt = raw.tokens?.id_token || raw.tokens?.access_token;
  let payload = null;
  if (typeof jwt === "string" && jwt.split(".").length >= 2) {
    try {
      payload = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8"));
    } catch {
      // 格式异常的 JWT 只是拿不到套餐与账号字段，不影响其余检查
    }
  }
  return { raw, payload, oai: payload?.["https://api.openai.com/auth"] || {} };
}

export function inspectAuth(codexHome) {
  const auth = readAuthFile(codexHome);
  if (!auth) return { exists: existsSync(path.join(codexHome, "auth.json")), accountHash: "unknown", jwtPlanType: null };
  const { raw, oai } = auth;
  const accountId = raw.tokens?.account_id || oai.chatgpt_account_id || "";
  return {
    exists: true,
    authMode: raw.auth_mode || (raw.OPENAI_API_KEY ? "api_key" : "unknown"),
    accountHash: accountId ? shortHash(accountId) : "unknown",
    jwtPlanType: oai.chatgpt_plan_type || null,
  };
}

/** 两个脚本共用的启动上下文。 */
export function loadContext(opts) {
  const codexHome = resolveCodexHome(opts.codexHome);
  registerSecretsFrom(codexHome);
  const auth = inspectAuth(codexHome);
  const config = inspectConfigToml(codexHome);
  const modelsCache = inspectModelsCache(codexHome);
  return {
    codexHome,
    stateDir: resolveStateDir(opts.stateDir),
    auth,
    config,
    modelsCache,
    account: !opts.account || opts.account === "current" ? auth.accountHash : opts.account,
    defaultModel: config.model || modelsCache.models[0]?.slug || null,
  };
}

export function loadSessions(codexHome) {
  return listRolloutFiles(codexHome).map((f) => parseRolloutFile(f.path)).filter(Boolean);
}

/** 极简 TOML 读取：只取顶层 model / effort / provider 与各 provider 的 base_url（去掉凭据与查询串）。 */
export function inspectConfigToml(codexHome) {
  const cfgPath = path.join(codexHome, "config.toml");
  const out = {
    exists: existsSync(cfgPath),
    model: null,
    reasoningEffort: null,
    modelProvider: null,
    providers: {},
  };
  if (!out.exists) return { ...out, effectiveProvider: "openai", activeCustomBaseUrl: null };
  let section = "";
  for (const rawLine of readFileSync(cfgPath, "utf8").split(/\r?\n/)) {
    const line = rawLine.replace(/\s+#.*$/, "").trim();
    if (!line || line.startsWith("#")) continue;
    const sec = line.match(/^\[([^\]]+)\]$/);
    if (sec) {
      section = sec[1].trim();
      continue;
    }
    const kv = line.match(/^([A-Za-z0-9_.-]+)\s*=\s*(.+)$/);
    if (!kv) continue;
    const key = kv[1];
    const val = kv[2].trim().replace(/^["']|["']$/g, "");
    if (!section) {
      if (key === "model") out.model = val;
      else if (key === "model_reasoning_effort") out.reasoningEffort = val;
      else if (key === "model_provider") out.modelProvider = val;
    } else if (section.startsWith("model_providers.")) {
      const name = section.slice("model_providers.".length).replace(/^["']|["']$/g, "");
      out.providers[name] ||= {};
      if (key === "base_url") {
        try {
          const u = new URL(val);
          out.providers[name].baseUrl = redactText(`${u.protocol}//${u.host}`);
        } catch {
          out.providers[name].baseUrl = "<invalid-url>";
        }
      }
    }
  }
  const effectiveProvider = out.modelProvider || "openai";
  return {
    ...out,
    effectiveProvider,
    activeCustomBaseUrl: out.providers[effectiveProvider]?.baseUrl || null,
  };
}

export function inspectModelsCache(codexHome) {
  const parsed = readJsonSafe(path.join(codexHome, "models_cache.json"), {});
  const models = (Array.isArray(parsed.models) ? parsed.models : []).map((m) => ({
    slug: m.slug,
    supportedEfforts: (m.supported_reasoning_levels || []).map((x) => (typeof x === "string" ? x : x.effort)),
  }));
  return { models, bySlug: Object.fromEntries(models.map((m) => [m.slug, m])) };
}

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
      else if (e.name.endsWith(".jsonl")) out.push({ path: full });
    }
  };
  walk(path.join(codexHome, "sessions"));
  walk(path.join(codexHome, "archived_sessions"));
  return out;
}

/**
 * 按块读取，逐行产出 Buffer（不含换行）。会话记录可达数百 MB，整读成字符串会撞上 V8 单串上限。
 * 产出的 Buffer 可能引用内部缓冲区，调用方必须在取下一行前用完。
 */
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
const HEAD_BYTES = 320;
const HEAD_TYPE = /"type":"(\w+)"/;
const HEAD_PAYLOAD_TYPE = /"payload":\{"type":"(\w+)"/;
const HEAD_TS = /"timestamp":"([^"]+)"/;

/**
 * 解析单个会话记录。
 * 返回账号哈希、客户端版本，以及按时间排列的推理步记录、额度快照和风控相关文本命中。
 * 先看行首判断类型，只解码与解析需要的行：工具输出、截图等大行不进入 JSON.parse 与正则。
 */
export function parseRolloutFile(filePath) {
  const meta = { accountHash: "unknown", sessionId: null, cliVersion: null, originator: null, provider: null };
  let model = null;
  let effort = null;
  let prevTotalReasoning = 0;
  const steps = [];
  const quota = [];
  const flagHits = [];
  const suspectedHits = [];
  let firstTs = null;
  let lastTs = null;

  try {
    for (const lineBuf of readLineBuffers(filePath)) {
      if (!lineBuf.length) continue;
      const head = lineBuf.toString("utf8", 0, Math.min(HEAD_BYTES, lineBuf.length));
      const lineTs = Date.parse(head.match(HEAD_TS)?.[1] || "") || null;
      if (lineTs) {
        firstTs = firstTs === null ? lineTs : Math.min(firstTs, lineTs);
        lastTs = lastTs === null ? lineTs : Math.max(lastTs, lineTs);
      }
      const type = head.match(HEAD_TYPE)?.[1];
      const payloadType = head.match(HEAD_PAYLOAD_TYPE)?.[1];
      const isSystemEvent = type === "event_msg" && SYSTEM_EVENT_KINDS.has(payloadType);
      const isUserText = type === "response_item" && head.includes('"role":"user"');
      const wanted =
        type === "session_meta" ||
        type === "turn_context" ||
        (type === "event_msg" && payloadType === "token_count") ||
        isSystemEvent ||
        isUserText;
      if (!wanted) continue;

      const line = lineBuf.toString("utf8");
      // 只有客户端事件（event_msg 的 error / warning 等）算系统证据；
      // 用户角色文本可能是用户粘贴的内容，只记为疑似；助手正文一律忽略。
      const suspicious =
        (isSystemEvent || isUserText) &&
        (REROUTE_PATTERN.test(line) || CYBER_PATTERN.test(line) || FLAG_WARNING_PATTERN.test(line));
      if (isUserText && !suspicious) continue;
      let obj;
      try {
        obj = JSON.parse(line);
      } catch {
        continue;
      }
      if (suspicious) {
        // 先脱敏再截断：截断点落在令牌或邮箱中间时，残片不再匹配脱敏规则。
        const text = redactText(JSON.stringify(obj.payload)).slice(0, 300);
        const ts = obj.timestamp || null;
        if (isSystemEvent) flagHits.push({ ts, kind: payloadType, text });
        else suspectedHits.push({ ts, kind: "user_text", text });
      }
      if (type === "session_meta") {
        const p = obj.payload || {};
        meta.sessionId = p.id || meta.sessionId;
        if (p.creator_account_id) meta.accountHash = shortHash(p.creator_account_id);
        meta.cliVersion = p.cli_version || meta.cliVersion;
        meta.originator = p.originator || meta.originator;
        meta.provider = p.model_provider || meta.provider;
      } else if (type === "turn_context") {
        model = obj.payload?.model || model;
        effort = obj.payload?.effort || effort;
      } else if (payloadType === "token_count") {
        const info = obj.payload.info;
        const rl = obj.payload.rate_limits;
        const last = info?.last_token_usage;
        const weekly = [rl?.primary, rl?.secondary].find((w) => w && w.window_minutes === 10080);
        if (weekly && last) {
          const cached = last.cached_input_tokens || 0;
          quota.push({
            ts: lineTs,
            usedPercent: weekly.used_percent,
            resetsAt: weekly.resets_at,
            windowMinutes: weekly.window_minutes,
            planType: rl.plan_type || null,
            model,
            localTokens: Math.max(0, (last.input_tokens || 0) - cached) + (last.output_tokens || 0),
            cachedTokens: cached,
          });
        }
        const totR = info?.total_token_usage?.reasoning_output_tokens;
        const lastR = last?.reasoning_output_tokens;
        if (typeof totR === "number" && totR > prevTotalReasoning) {
          steps.push({
            ts: lineTs,
            model: model || "unknown",
            effort: effort || "unknown",
            planType: rl?.plan_type || null,
            reasoningTokens: typeof lastR === "number" ? lastR : totR - prevTotalReasoning,
          });
          prevTotalReasoning = totR;
        }
      }
    }
  } catch {
    // 文件在扫描期间被归档移动或被占用：跳过这一个会话，不让整次运行失败
    return null;
  }
  return { filePath, ...meta, firstTs, lastTs, steps, quota, flagHits, suspectedHits };
}

export function findRolloutByThreadId(codexHome, threadId) {
  if (!threadId) return null;
  return listRolloutFiles(codexHome).find((f) => path.basename(f.path).includes(threadId))?.path || null;
}

/** 调用 codex CLI，提示词走 stdin。 */
export function invokeCodex({ args, promptText, cwd, codexHome, timeoutMs }) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const env = { ...process.env, CODEX_HOME: codexHome };
    const child =
      process.platform === "win32"
        ? spawn("cmd.exe", ["/d", "/s", "/c", "codex", ...args], {
            cwd,
            env,
            stdio: ["pipe", "pipe", "pipe"],
            windowsHide: true,
          })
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
      resolve({ code, timedOut, elapsedMs: Date.now() - startedAt, stdout, stderr: errText ?? stderr });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
      // 杀进程树失败时，残留的孙进程仍握着管道，close 永远不来；到点强制收尾。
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

/**
 * 解析 `codex exec --json` 输出。
 * 分流事件在 exec 的 JSON 输出里表现为 item.completed / error，文本为
 * "model rerouted: <from> -> <to> (<reason>)"（openai/codex exec/src/event_processor_with_jsonl_output.rs）。
 */
export function parseExecJsonl(stdout) {
  const r = { threadId: null, usage: null, lastAgentText: "", toolCalls: 0, errors: [], reroutes: [], cyberSignals: [] };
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
        const msg = it.message || "";
        const m = msg.match(REROUTE_PATTERN);
        if (m) r.reroutes.push({ from: m[1], to: m[2], reason: m[3] });
        else r.errors.push(msg);
      } else if (["command_execution", "mcp_tool_call", "web_search"].includes(it.type)) r.toolCalls++;
    }
  }
  for (const msg of r.errors) if (CYBER_PATTERN.test(msg) || FLAG_WARNING_PATTERN.test(msg)) r.cyberSignals.push(redactText(msg).slice(0, 300));
  return r;
}

/** 让探针尽量不受用户本地配置、规则、工具与记忆影响，并固定走官方通道。 */
export function isolatedExecArgs({ model, effort, workDir, respectUserConfig = false }) {
  const args = ["exec", "--json", "--ephemeral", "-s", "read-only", "--skip-git-repo-check"];
  if (!respectUserConfig) args.push("--ignore-user-config", "--ignore-rules");
  for (const f of ["shell_tool", "unified_exec", "apps", "browser_use", "computer_use", "memories"]) {
    args.push("--disable", f);
  }
  args.push("-c", "model_provider=openai", "-c", "web_search=disabled");
  args.push("-m", model, "-c", `model_reasoning_effort=${effort}`, "-C", workDir, "-");
  return args;
}

function probeError(res, parsed, timeoutMs) {
  if (res.timedOut) return `超时 ${Math.round(timeoutMs / 1000)}s`;
  if (res.code === 0 && parsed.usage) return null;
  return redactText(parsed.errors.join("; ") || res.stderr.trim() || `退出码 ${res.code}`).slice(0, 300);
}

/** 跑一次单轮探针，返回脱敏结果；临时目录与会话记录在结束时清理。 */
export async function runSingleProbe({ prompt, model, effort, codexHome, timeoutMs = 600000, respectUserConfig = false }) {
  const workDir = mkdtempSync(path.join(os.tmpdir(), "codex-probe-"));
  try {
    const res = await invokeCodex({
      args: isolatedExecArgs({ model, effort, workDir, respectUserConfig }),
      promptText: prompt,
      cwd: workDir,
      codexHome,
      timeoutMs,
    });
    const parsed = parseExecJsonl(res.stdout);
    const rollout = findRolloutByThreadId(codexHome, parsed.threadId);
    if (rollout) {
      try {
        unlinkSync(rollout);
      } catch {
        // 会话记录可能已被 --ephemeral 跳过
      }
    }
    const error = probeError(res, parsed, timeoutMs);
    return {
      ok: !error,
      error,
      emptyAnswer: !parsed.lastAgentText.trim(),
      elapsedMs: res.elapsedMs,
      usage: parsed.usage,
      reasoningTokens: parsed.usage?.reasoning_output_tokens ?? null,
      lastAgentText: parsed.lastAgentText,
      toolCalls: parsed.toolCalls,
      reroutes: parsed.reroutes,
      cyberSignals: parsed.cyberSignals,
    };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

/** 可选读取 Codex 内部日志库（node:sqlite 需要 Node >= 22.5）。 */
export async function openLogDatabases(codexHome) {
  let DatabaseSync;
  try {
    ({ DatabaseSync } = await import("node:sqlite"));
  } catch {
    return { available: false, reason: "当前 Node 版本没有 node:sqlite（需要 Node >= 22.5）", dbs: [] };
  }
  const dbs = [];
  if (!existsSync(codexHome)) return { available: true, dbs, note: "CODEX_HOME 不存在" };
  for (const name of readdirSync(codexHome).filter((n) => /^logs_\d+\.sqlite$/.test(n))) {
    try {
      dbs.push({ name, db: new DatabaseSync(path.join(codexHome, name), { readOnly: true }) });
    } catch (err) {
      dbs.push({ name, error: err.message });
    }
  }
  return { available: true, dbs };
}

function ipv6Groups(ip) {
  const [head, tail] = ip.split("::");
  const h = head ? head.split(":") : [];
  if (tail === undefined) return h;
  const t = tail ? tail.split(":") : [];
  return [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
}

/** IP 前缀：IPv4 取前 3 段，IPv6 先展开压缩写法再取前 v6Groups 组。maskIp 与出口前缀哈希共用。 */
export function ipPrefix(ip, v6Groups = 3) {
  if (typeof ip !== "string" || !ip) return null;
  return ip.includes(":") ? ipv6Groups(ip).slice(0, v6Groups).join(":") : ip.split(".").slice(0, 3).join(".");
}

export function maskIp(ip) {
  const prefix = ipPrefix(ip);
  if (prefix === null) return null;
  return ip.includes(":") ? `${prefix}::*` : `${prefix}.*`;
}

/* ------------------------------ 脱敏 ------------------------------ */

const REGISTERED_SECRETS = new Set();

/** 读取 CODEX_HOME 里的凭据值，只用于内部比对与替换，绝不回显。 */
export function registerSecretsFrom(codexHome) {
  const auth = readAuthFile(codexHome);
  if (!auth) return;
  const { raw, payload, oai } = auth;
  const vals = [
    raw.OPENAI_API_KEY,
    raw.tokens?.account_id,
    raw.tokens?.access_token,
    raw.tokens?.refresh_token,
    raw.tokens?.id_token,
    oai.chatgpt_account_id,
    oai.chatgpt_user_id,
    payload?.sub,
    payload?.email,
  ];
  for (const v of vals) if (typeof v === "string" && v.length >= 6) REGISTERED_SECRETS.add(v);
}

const IPV4 = /(?<![\d.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![\d.])/g;
const IPV6_FULL = /(?<![\w:.])(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}(?![\w:])/gi;
const IPV6_COMPRESSED = /(?<![\w:.])(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6})?::[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6}(?![\w:*])/gi;
const JWT = /eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]*/g;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;

/** 把文本中的令牌、邮箱、完整 IP 与已登记的凭据值替换掉。 */
export function redactText(text) {
  let s = String(text);
  for (const v of REGISTERED_SECRETS) s = s.split(v).join("<redacted>");
  s = s.replace(JWT, "<jwt>");
  s = s.replace(/\bsk-[\w-]{16,}/g, "<api-key>");
  s = s.replace(/\b(Bearer)\s+[\w.~+/-]{16,}=*/gi, "$1 <token>");
  s = s.replace(EMAIL, "<email>");
  s = s.replace(IPV4, (m, a, b, c, d) => ([a, b, c, d].every((x) => Number(x) <= 255) ? `${a}.${b}.${c}.*` : m));
  s = s.replace(IPV6_FULL, (m) => maskIp(m));
  s = s.replace(IPV6_COMPRESSED, (m) => maskIp(m));
  return s;
}

export function safeStringify(data, space = 2) {
  return redactText(JSON.stringify(data, null, space));
}

export function writeJson(filePath, data) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, safeStringify(data), "utf8");
}

export function appendJsonl(filePath, data) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  appendFileSync(filePath, redactText(JSON.stringify(data)) + "\n", "utf8");
}

export function safeLog(text) {
  console.log(redactText(text));
}

export function readJsonl(filePath) {
  if (!existsSync(filePath)) return [];
  return readFileSync(filePath, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

/** 超时收尾：Windows 上经 cmd.exe 启动的 codex 是孙进程，必须结束整个进程树。 */
export function killTree(child) {
  if (process.platform === "win32" && child.pid) {
    const r = spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
    if (!r.error && r.status === 0) return;
  }
  child.kill("SIGKILL");
}

/** 现场命令的额度门：未确认时打印计划并返回 false（调用方以退出码 3 结束）。 */
export function quotaGate(opts, plan) {
  if (opts.confirmQuota) return true;
  safeLog(`该命令会发送真实请求并消耗额度，计划如下：\n${JSON.stringify(plan, null, 2)}\n确认后加 --confirm-quota 重新运行。`);
  return false;
}

/** 报告落盘并输出：--json 时终端只打 JSON，否则打人类可读摘要和报告路径。 */
export function finishReport(opts, report, human, name) {
  const outPath = path.resolve(
    opts.out || path.join("artifacts", "codex-degrade-check", new Date().toISOString().replace(/[:.]/g, "-"), `${name}.json`)
  );
  writeJson(outPath, report);
  if (opts.json) console.log(safeStringify(report));
  else safeLog(`${human}\n\n报告: ${outPath}`);
}

/** 作为 CLI 直接运行时执行 main；用 exitCode 而不是 process.exit，避免截断管道里未写完的输出。 */
export function runIfMain(metaUrl, main) {
  if (!process.argv[1] || path.resolve(process.argv[1]) !== fileURLToPath(metaUrl)) return;
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      console.error(`错误: ${redactText(err.message)}`);
      process.exitCode = 1;
    }
  );
}

export function parseArgs(argv, spec) {
  const opts = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) {
      opts._.push(a);
      continue;
    }
    const key = a.slice(2);
    const type = spec[key];
    if (!type) throw new Error(`未知参数 --${key}`);
    const camel = key.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    if (type === "bool") opts[camel] = true;
    else {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) throw new Error(`--${key} 缺少取值`);
      if (type === "list") (opts[camel] ||= []).push(...v.split(",").map((x) => x.trim()).filter(Boolean));
      else if (type === "number") {
        const num = Number(v);
        if (!Number.isFinite(num)) throw new Error(`--${key} 需要数字，收到 "${v}"`);
        opts[camel] = num;
      } else opts[camel] = v;
    }
  }
  return opts;
}

export function requireInt(name, value, min, max) {
  if (value === undefined) return;
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`--${name} 必须是 ${min}~${max} 之间的整数`);
  }
}
