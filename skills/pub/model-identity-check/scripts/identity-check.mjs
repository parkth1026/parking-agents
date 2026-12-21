#!/usr/bin/env node
/**
 * model-identity-check：核对“请求的模型”是否就是“实际提供服务的模型”。
 *
 *   list   零额度。列出本机发现的 Codex 账号目录（脱敏）与各自目录里的模型。
 *   plan   零额度。解析目标，打印将要发出的请求计划。缺省子命令。
 *   run    发真实请求，必须加 --confirm-quota；不加时只打印计划并以退出码 3 结束。
 *          按 --steps 执行 capability / fingerprint / cost，汇总为身份判决；报告写盘前统一脱敏。
 *
 * 适配器：
 *   codex   ChatGPT 订阅的 Codex 后端。读 $CODEX_HOME/auth.json；指纹经 `codex exec` 传输。
 *   api     OpenAI Responses / Chat Completions、Anthropic Messages、Gemini 四种 HTTP 接口；只做指纹。
 *
 * 外部工具：统计指纹由 lmfpd（Dubias）提供，经 npx 调用；首次运行需要联网下载。
 */

import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, release, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_ENDPOINT = "https://chatgpt.com/backend-api/codex/responses";
const DEFAULT_LMFPD_VERSION = "latest";
const SAMPLE_TIMEOUT_SECONDS = 120; // lmfpd 对单个样本的超时；每个样本最多重试 1 次
const ROUND_TIMEOUT_MS = (SAMPLE_TIMEOUT_SECONDS * 2 + 60) * 1000;
const TOKEN_RATIO_BAND = 0.75; // 推理词元比落在 [0.75, 1/0.75] 内记为相近，与 codex-degrade-check 同口径
const SUBSTITUTED_MIN_PROBABILITY = 0.99;
const SUBSTITUTED_MIN_SAMPLES = 3;
const APIS = ["responses", "chatcompletion", "message", "gemini"];
const STEPS_BY_ADAPTER = { codex: ["capability", "fingerprint", "cost"], api: ["fingerprint"] };

const SPEC = {
  "codex-home": "string", "control-codex-home": "string", model: "string", effort: "string", "cost-effort": "string",
  rounds: "number", samples: "number", steps: "string", "include-hidden": "bool", "codex-exe": "string",
  "lmfpd-version": "string", npx: "string", endpoint: "string", api: "string", "base-url": "string",
  "api-key-env": "string", "homes-root": "list", out: "string", json: "bool", "confirm-quota": "bool",
};

const HELP = `用法: node identity-check.mjs <list|plan|run> [选项]

通用
  --json                      终端只输出 JSON
  --out <file>                报告路径（默认 artifacts/model-identity-check/<UTC时间>/report.json）
  --confirm-quota             run 必须带它才发请求；不带时只打印计划，退出码 3

codex 适配器（缺省）
  --codex-home <dir>          待测账号目录（默认 $CODEX_HOME 或 ~/.codex）
  --control-codex-home <dir>  对照账号目录；给了才计算推理词元比
  --model <slug|all>          all 表示目录里的全部可见模型；--include-hidden 连隐藏模型一起测
  --codex-exe <path>          原生 codex.exe；缺省在全局 npm 目录里找
  --endpoint <url>            覆盖后端地址（自测用）

api 适配器（只做指纹）
  --api responses|chatcompletion|message|gemini   --base-url <url>   --model <slug>
  --api-key-env <NAME>        存放密钥的环境变量名（默认 API_KEY）；密钥只经环境变量传给 lmfpd

步骤
  --steps capability,fingerprint,cost   缺省：codex 三步全做；api 只有 fingerprint
  --effort low                指纹请求的推理档位
  --rounds 2 --samples 3      指纹轮数与每轮样本数；校准概率至少需要 3 个有效样本
  --cost-effort medium        开销差分请求的推理档位

list
  --homes-root <dir>          额外扫描 <dir>/*/home 与 <dir>/* 下的 auth.json（可重复）
`;

export class UsageError extends Error {}

/* ---------------- 脱敏 ---------------- */

const secrets = new Set();

export function registerSecret(value) {
  if (typeof value === "string" && value.length >= 6) secrets.add(value);
}

export function redactText(value) {
  let text = typeof value === "string" ? value : String(value ?? "");
  for (const secret of secrets) if (text.includes(secret)) text = text.split(secret).join("<redacted>");
  return text
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, "<redacted>")
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "<redacted>");
}

const redactDeep = (value) => JSON.parse(redactText(JSON.stringify(value)));
const safeStringify = (value, space = 2) => redactText(JSON.stringify(value, null, space));
const shortHash = (value) => createHash("sha256").update(String(value)).digest("hex").slice(0, 8);

/* ---------------- 参数 ---------------- */

export function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    let token = argv[i];
    if (!token.startsWith("--")) throw new UsageError(`多余的位置参数：${token}`);
    let value;
    const eq = token.indexOf("=");
    if (eq > 0) { value = token.slice(eq + 1); token = token.slice(0, eq); }
    const key = token.slice(2);
    const type = SPEC[key];
    if (!type) throw new UsageError(`未知选项：--${key}`);
    if (type === "bool") {
      if (value !== undefined) throw new UsageError(`--${key} 不接受值`);
      opts[key] = true;
      continue;
    }
    if (value === undefined) value = argv[++i];
    if (value === undefined || value === "") throw new UsageError(`--${key} 需要一个值`);
    if (type === "number") {
      const number = Number(value);
      if (!Number.isInteger(number) || number < 1) throw new UsageError(`--${key} 需要正整数，收到：${value}`);
      opts[key] = number;
    } else if (type === "list") {
      (opts[key] ??= []).push(value);
    } else {
      opts[key] = value;
    }
  }
  return opts;
}

export function parseSteps(raw, adapter) {
  const allowed = STEPS_BY_ADAPTER[adapter];
  const steps = raw ? raw.split(",").map((s) => s.trim()).filter(Boolean) : [...allowed];
  for (const step of steps) if (!allowed.includes(step)) throw new UsageError(`步骤 ${step} 不适用于 ${adapter} 适配器；可用：${allowed.join(",")}`);
  if (!steps.length) throw new UsageError("--steps 不能为空");
  return steps;
}

/* ---------------- Codex 账号目录 ---------------- */

export const resolveCodexHome = (custom) => custom || process.env.CODEX_HOME || path.join(homedir(), ".codex");

export function readJsonSafe(file) {
  if (!existsSync(file)) return null;
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return null; }
}

function decodeJwtPayload(token) {
  try {
    const parts = String(token).split(".");
    if (parts.length !== 3) return null;
    return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch { return null; }
}

function inspectConfigToml(home) {
  const file = path.join(home, "config.toml");
  const out = {};
  if (!existsSync(file)) return out;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = /^\s*(model|model_reasoning_effort)\s*=\s*"?([^"#]+)"?\s*(#.*)?$/.exec(line);
    if (match) out[match[1] === "model" ? "model" : "effort"] = match[2].trim();
  }
  return out;
}

export function loadCodexAccount(home) {
  const auth = readJsonSafe(path.join(home, "auth.json"));
  if (!auth?.tokens) throw new UsageError(`目录里没有可读的 auth.json：${home}`);
  const tokens = auth.tokens;
  const claims = decodeJwtPayload(tokens.access_token) || {};
  const authClaims = claims["https://api.openai.com/auth"] || {};
  const idClaims = decodeJwtPayload(tokens.id_token) || {};
  const accountId = tokens.account_id || authClaims.chatgpt_account_id || "";
  for (const value of [tokens.access_token, tokens.refresh_token, tokens.id_token, accountId, idClaims.email, claims.email, auth.OPENAI_API_KEY]) registerSecret(value);
  for (const org of authClaims.organizations || []) registerSecret(org?.id);

  const cache = readJsonSafe(path.join(home, "models_cache.json"));
  const catalog = (cache?.models || [])
    .filter((m) => typeof m.slug === "string" && m.supported_in_api !== false)
    .map((m) => ({
      slug: m.slug,
      hidden: m.visibility === "hide",
      modalities: Array.isArray(m.input_modalities) ? m.input_modalities : [],
      efforts: (m.supported_reasoning_levels || []).map((level) => level.effort),
    }));
  const config = inspectConfigToml(home);
  return {
    home,
    label: accountId ? shortHash(accountId) : shortHash(home),
    authMode: auth.auth_mode ?? null,
    planType: authClaims.chatgpt_plan_type ?? null,
    tokenExpiry: claims.exp ? new Date(claims.exp * 1000).toISOString() : null,
    tokenExpired: claims.exp ? claims.exp * 1000 < Date.now() : null,
    defaultModel: config.model ?? null,
    defaultEffort: config.effort ?? null,
    clientVersion: cache?.client_version ?? null,
    catalogFetched: cache?.fetched_at ?? null,
    catalog,
    _credentials: { accessToken: tokens.access_token, accountId },
  };
}

const publicAccount = ({ _credentials, ...rest }) => rest;

export function discoverCodexHomes(extraRoots) {
  const homes = new Set();
  const add = (dir) => { if (dir && existsSync(path.join(dir, "auth.json"))) homes.add(path.resolve(dir)); };
  add(resolveCodexHome(null));
  add(path.join(homedir(), ".codex"));
  const roots = [...(process.env.APPDATA ? [path.join(process.env.APPDATA, "orca", "codex-accounts")] : []), ...extraRoots];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const child = path.join(root, entry.name);
      add(path.join(child, "home"));
      add(child);
    }
  }
  return [...homes];
}

function cmdList(opts) {
  const accounts = discoverCodexHomes(opts["homes-root"] || []).map((home) => {
    try { return loadCodexAccount(home); } catch { return null; }
  }).filter(Boolean);
  const rows = accounts.map((a) => ({
    account: a.label, home: a.home, plan: a.planType, authMode: a.authMode, tokenExpiry: a.tokenExpiry, tokenExpired: a.tokenExpired,
    defaultModel: a.defaultModel, models: a.catalog.map((m) => (m.hidden ? `${m.slug}(隐藏)` : m.slug)),
  }));
  if (opts.json) { console.log(safeStringify({ adapter: "codex", accounts: rows })); return 0; }
  for (const row of rows) {
    console.log(`账号 ${row.account}  plan=${row.plan ?? "?"}  token=${row.tokenExpired ? "已过期" : (row.tokenExpiry ?? "未知")}  默认模型=${row.defaultModel ?? "?"}`);
    console.log(`  目录 ${row.home}`);
    console.log(`  模型 ${row.models.join(", ") || "(目录里没有 models_cache.json)"}`);
  }
  if (!rows.length) console.log("没有发现任何 Codex 账号目录。");
  console.log("账号标签是 account_id 的 8 位哈希，只用于区分账号。");
  return 0;
}

/* ---------------- Codex HTTP 传输 ---------------- */

export function buildWav({ seconds = 0, sampleRate = 8000, freq = 440 } = {}) {
  const count = Math.round(seconds * sampleRate);
  const data = Buffer.alloc(count * 2);
  for (let i = 0; i < count; i++) data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * freq * i) / sampleRate) * 8000), i * 2);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0); header.writeUInt32LE(36 + data.length, 4); header.write("WAVE", 8);
  header.write("fmt ", 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24); header.writeUInt32LE(sampleRate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write("data", 36); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

const dataUrl = (buffer) => `data:audio/wav;base64,${buffer.toString("base64")}`;
const userText = (text) => ({ role: "user", content: [{ type: "input_text", text }] });

export const CAPABILITY_PROBES = {
  audio_short: { capability: "audio", text: "Reply with exactly: ok", wav: () => buildWav() },
  audio_tone: { capability: "audio", text: "Listen to the audio. What kind of sound is it? Answer in one short sentence.", wav: () => buildWav({ seconds: 1 }) },
};
const withAudio = (probe) => ({ role: "user", content: [...userText(probe.text).content, { type: "input_audio", audio_url: dataUrl(probe.wav()) }] });

const SCHEDULE_PROMPT = "Five talks A, B, C, D, E must be scheduled in five consecutive slots numbered 1 to 5, one talk per slot. Constraints: (1) A is not in slot 1. (2) B is exactly two slots after A. (3) C is immediately before D. (4) D is not in slot 5. (5) E is before B. Output only the schedule in the form A=?,B=?,C=?,D=?,E=? using slot numbers.";
export const COST_PROBES = [
  { id: "reply_ok", prompt: "Reply with exactly: ok" },
  { id: "schedule_1", prompt: SCHEDULE_PROMPT },
  { id: "schedule_2", prompt: SCHEDULE_PROMPT },
];

export function buildBody(model, effort, content) {
  // 缺 store=false 时后端返回 400 {"detail":"Store must be set to false"}，这是请求体错误，不是模型信号。
  return { model, reasoning: { effort }, input: [content], store: false, stream: true };
}

export function parseResponse(raw) {
  const out = { model: null, status: null, text: "", reasoningTokens: null, outputTokens: null, inputTokens: null, error: null, safetyBuffering: null, events: [] };
  const applyUsage = (usage) => {
    out.inputTokens = usage.input_tokens ?? null;
    out.outputTokens = usage.output_tokens ?? null;
    out.reasoningTokens = usage.output_tokens_details?.reasoning_tokens ?? null;
  };
  const applyOutput = (items) => {
    for (const item of items || []) if (item.type === "message") for (const part of item.content || []) if (part.text) out.text += part.text;
  };
  if (!/^\s*(event|data):/m.test(raw)) {
    try {
      const json = JSON.parse(raw);
      if (json.error) out.error = json.error;
      else if (json.detail) out.error = { message: String(json.detail) };
      out.model = json.model ?? null;
      out.status = json.status ?? null;
      applyUsage(json.usage || {});
      applyOutput(json.output);
      if (!out.error && out.model === null) out.error = { message: raw.slice(0, 200) };
    } catch { out.error = { message: raw.slice(0, 200) }; }
    return out;
  }
  for (const line of raw.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") continue;
    let event;
    try { event = JSON.parse(data); } catch { continue; }
    const type = event.type || "?";
    if (!out.events.includes(type)) out.events.push(type);
    if (event.safety_buffering !== undefined) out.safetyBuffering = event.safety_buffering;
    if (type === "error") { out.error = event.error || { message: data.slice(0, 200) }; continue; }
    const response = event.response;
    if (!response) continue;
    if (response.model) out.model = response.model;
    if (["response.completed", "response.incomplete", "response.failed"].includes(type)) {
      out.status = response.status ?? null;
      applyUsage(response.usage || {});
      applyOutput(response.output);
      if (response.error) out.error = response.error;
    }
  }
  return out;
}

export async function codexRequest({ account, body, endpoint = DEFAULT_ENDPOINT, timeoutMs = 120_000 }) {
  const started = performance.now();
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      authorization: `Bearer ${account._credentials.accessToken}`,
      "chatgpt-account-id": account._credentials.accountId,
      "content-type": "application/json",
      accept: "text/event-stream",
      "openai-beta": "responses=experimental",
      originator: "codex_cli_rs",
      "user-agent": `codex_cli_rs/${account.clientVersion ?? "0.0.0"} (${process.platform} ${osRelease()}; ${process.arch}) unknown`,
      session_id: randomUUID(),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const elapsedMs = Math.round(performance.now() - started);
  const headers = {};
  for (const [key, value] of response.headers) {
    const lower = key.toLowerCase();
    if (lower.startsWith("x-codex-") && !/turn-state|request-id/.test(lower)) headers[lower] = value;
  }
  return { httpStatus: response.status, elapsedMs, headers, ...parseResponse(await response.text()) };
}

// 后端拒绝某个模型时的错误：HTTP 400 model_not_found，或 codex exec 的 “is not supported when using Codex” 文本（指纹样本的错误是字符串）。
export const isModelUnavailable = (error) => (typeof error === "string" ? /is not supported when using Codex/i.test(error) : error?.code === "model_not_found" || /is not supported when using Codex/i.test(error?.message || ""));

export function classifyCapability({ httpStatus, status, error }, declared) {
  const code = error?.code || "";
  const message = error?.message || "";
  if (httpStatus === 200 && (code === "audio_too_short" || (status === "completed" && !error))) return "PRESENT";
  if (httpStatus === 400 && /audio input is not supported by this model/i.test(message)) return "MISSING";
  if (httpStatus === 400 && isModelUnavailable(error)) return "MODEL_UNAVAILABLE";
  if (httpStatus === 400) return declared === null ? "UNKNOWN" : "REQUEST_INVALID";
  if (httpStatus === 401 || httpStatus === 403) return "AUTH_FAILED";
  return "UNKNOWN";
}

/* ---------------- lmfpd 调用 ---------------- */

export function resolveNpx(custom) {
  if (custom) return custom;
  const besideNode = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npx-cli.js");
  if (existsSync(besideNode)) return besideNode;
  return process.platform === "win32" ? null : "npx";
}

export function resolveCodexExe(custom) {
  if (custom) return existsSync(custom) ? custom : null;
  if (process.env.CODEX_EXE) return process.env.CODEX_EXE;
  const roots = [path.join(path.dirname(process.execPath), "node_modules"), path.join(homedir(), "AppData", "Roaming", "npm", "node_modules")];
  for (const root of roots) {
    const scope = path.join(root, "@openai");
    if (!existsSync(scope)) continue;
    const found = [];
    const walk = (dir, depth) => {
      if (depth > 6) return;
      let entries;
      try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) { if (entry.name !== ".bin") walk(full, depth + 1); }
        else if (/^codex\.exe$/i.test(entry.name)) found.push(full);
      }
    };
    for (const pkg of ["codex", "codex-win32-x64"]) if (existsSync(path.join(scope, pkg))) walk(path.join(scope, pkg), 0);
    if (found.length) return found.sort((a, b) => b.length - a.length)[0];
  }
  return null;
}

function runLmfpd(args, { npx, version = DEFAULT_LMFPD_VERSION, env = {}, timeoutMs }) {
  const entry = resolveNpx(npx);
  const options = { encoding: "utf8", timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, windowsHide: true, env: { ...process.env, ...env } };
  if (entry && /\.(m?js|cjs)$/i.test(entry)) return spawnSync(process.execPath, [entry, "-y", `lmfpd@${version}`, ...args], options);
  return spawnSync(entry || "npx", ["-y", `lmfpd@${version}`, ...args], { ...options, shell: process.platform === "win32" });
}

export function readLmfpdReport(json) {
  const analysis = json?.analysis || {};
  const results = [...(analysis.results || [])].sort((a, b) => b.score - a.score);
  const round = json?.rounds?.[0] || {};
  return {
    prediction: analysis.prediction ?? null,
    probability: typeof analysis.probability === "number" ? analysis.probability : null,
    probabilityStatus: analysis.probability_status ?? null,
    usedOutputs: analysis.used_outputs ?? 0,
    rankingScore: analysis.ranking_score ?? null,
    accepted: (analysis.diagnostics || []).map((d) => d.accepted === true),
    top: results.slice(0, 5).map((r) => ({ model: r.model, probability: r.probability ?? null })),
    seconds: round.startedAt && round.finishedAt ? Math.round((round.finishedAt - round.startedAt) / 1000) : null,
    sampleErrors: (round.samples || []).map((s) => s.error || (s.previousAttempts || []).map((p) => p.error).filter(Boolean)[0] || null),
    bankSha: json?.bank?.reference_sha256 ?? null,
    bankModels: json?.bank?.models ?? null,
    created: json?.created_at ?? null,
    transport: json?.request?.transport ?? null,
  };
}

function fingerprintArgs({ adapter, model, effort, samples, outputFile }) {
  const common = ["-m", model, "-e", effort, "-p", String(samples), "-n", "1", "--json", "--output", outputFile, "--no-update-check"];
  // codex exec 从环境变量 CODEX_HOME 读登录；不显式传就会用到 shell 里碰巧指向的账号。
  if (adapter.kind === "codex") return { args: ["--codex-cli-path", adapter.codexExe, ...common], env: { CODEX_HOME: adapter.account.home } };
  return { args: ["-b", adapter.baseUrl, "-a", adapter.api, ...common], env: { API_KEY: adapter.apiKey } };
}

function scoreSingle({ npx, version, output }) {
  const file = path.join(tmpdir(), `model-identity-check-${randomUUID()}.json`);
  writeFileSync(file, JSON.stringify([{ expected_count: output.expected_count, text: output.text }]));
  try {
    const res = runLmfpd(["--input", file, "--json", "--no-update-check"], { npx, version, timeoutMs: 60_000 });
    const best = [...(JSON.parse(res.stdout).analysis?.results || [])].sort((a, b) => b.score - a.score)[0];
    return best ? { model: best.model, score: best.score } : null;
  } catch {
    return null;
  } finally {
    rmSync(file, { force: true });
  }
}

async function runFingerprint({ adapter, model, effort, samples, rounds, outDir, npx, version }) {
  const roundSummaries = [];
  for (let index = 1; index <= rounds; index++) {
    const outputFile = path.join(outDir, `lmfpd-${model}-round${index}.json`);
    const { args, env } = fingerprintArgs({ adapter, model, effort, samples, outputFile });
    const res = runLmfpd(args, { npx, version, env, timeoutMs: ROUND_TIMEOUT_MS });
    let summary;
    try { summary = readLmfpdReport(JSON.parse(res.stdout)); } catch { summary = null; }
    if (!summary) {
      roundSummaries.push({ round: index, error: `lmfpd 退出码 ${res.status}：${(res.stderr || res.stdout || "").slice(0, 300)}` });
      continue;
    }
    const outputs = readJsonSafe(outputFile)?.outputs || [];
    summary.round = index;
    summary.perSample = outputs.map((output) => (output?.text ? scoreSingle({ npx, version, output }) : null));
    roundSummaries.push(summary);
  }
  const perSample = roundSummaries.flatMap((r) => r.perSample || []);
  return {
    rounds: roundSummaries.map((r) => ({ ...r, perSample: (r.perSample || []).map((s) => (s ? `${s.model}:${s.score.toFixed(2)}` : null)) })),
    validModels: perSample.filter(Boolean).map((s) => s.model),
    unavailable: roundSummaries.some((r) => (r.sampleErrors || []).some(isModelUnavailable)),
    bankSha: roundSummaries.find((r) => r.bankSha)?.bankSha ?? null,
    bankModels: roundSummaries.find((r) => r.bankModels)?.bankModels ?? null,
  };
}

/* ---------------- 判决 ---------------- */

export const lineage = (slug) => String(slug).toLowerCase().replace(/\d+(\.\d+)*/g, "");

function confidenceTier(minProbability) {
  if (minProbability === null) return "none";
  if (minProbability >= SUBSTITUTED_MIN_PROBABILITY) return "high";
  if (minProbability >= 0.9) return "moderate";
  return "low";
}

/**
 * 身份判决只看指纹。有效样本的第一名必须全体一致；判定“被替换”还要求至少一整轮（≥3 个有效样本）
 * 的校准概率 ≥ 0.99。能力差分只用来给 MATCH 挑矛盾，开销差分只作旁证。
 */
export function judgeIdentity({ requested, fingerprint, capability, cost, unavailable = false }) {
  const reasons = [];
  if (unavailable) {
    return {
      identity: "MODEL_UNAVAILABLE", servedBy: null, suspicion: null, confidence: "none", conflicts: [],
      reasons: ["后端对这个账号拒绝该模型（model_not_found）：请求没有进入路由，无法也没有必要判定身份"],
      signals: { fingerprint: null, capability: capability?.verdict ?? null, cost: cost?.verdict ?? null },
    };
  }
  const valid = fingerprint ? fingerprint.validModels : [];
  const distinct = [...new Set(valid)];
  // 谱系：去掉版本号后的名字。同谱系的版本差异（6.3 对 6.2）指纹区分度低，单样本偶尔翻到同谱系兄弟不算矛盾。
  const cross = distinct.filter((m) => lineage(m) !== lineage(requested));
  const crossSamples = valid.filter((m) => lineage(m) !== lineage(requested)).length;
  const full = (fingerprint?.rounds || []).filter((r) => !r.error && r.usedOutputs >= SUBSTITUTED_MIN_SAMPLES && r.probability !== null);
  const minProbability = full.length ? Math.min(...full.map((r) => r.probability)) : null;
  const roundPredictions = full.map((r) => r.prediction);
  let identity = "INCONCLUSIVE";
  let servedBy = null;
  let suspicion = null;
  if (!fingerprint) reasons.push("没有做指纹步骤，身份无法判定");
  else if (!valid.length) reasons.push("指纹没有有效样本（全部超时或输出无效）");
  else if (roundPredictions.length && roundPredictions.every((p) => p === requested)) {
    identity = "MATCH"; servedBy = requested;
    reasons.push(`每个整轮（≥${SUBSTITUTED_MIN_SAMPLES} 个有效样本）的判定都是请求的模型，校准概率最低 ${minProbability.toFixed(4)}`);
    if (crossSamples) { suspicion = "PARTIAL_SUBSTITUTION_SUSPECTED"; reasons.push(`${crossSamples}/${valid.length} 个样本的第一名是 ${cross.join(", ")}，可能是按请求分流，加 --rounds 复测`); }
  } else if (cross.length && crossSamples === valid.length) {
    // 全部有效样本都指向别的谱系
    if (distinct.length === 1) {
      servedBy = distinct[0];
      if (full.length && minProbability >= SUBSTITUTED_MIN_PROBABILITY) { identity = "SUBSTITUTED"; reasons.push(`${valid.length} 个有效样本的第一名都是 ${servedBy}，整轮校准概率最低 ${minProbability.toFixed(5)}`); }
      else if (valid.length >= 2) { suspicion = "SUBSTITUTED_SUSPECTED"; reasons.push(`${valid.length} 个有效样本都指向 ${servedBy}，但证据不够正式判定；加 --rounds 复测`); }
      else reasons.push(`唯一的有效样本指向 ${servedBy}，单个样本不能下结论；加 --rounds 复测`);
    } else { servedBy = roundPredictions[0] ?? null; reasons.push(`有效样本指向多个别的模型：${distinct.join(", ")}；加 --rounds 复测`); }
  } else if (!cross.length) {
    servedBy = distinct[0];
    if (distinct.length === 1 && servedBy === requested) { identity = "MATCH"; reasons.push(`${valid.length} 个有效样本的第一名都是请求的模型，但没有整轮校准概率`); }
    else reasons.push(`第一名 ${distinct.join(", ")} 与请求的模型同系列，可能只是版本差异；加 --rounds 复测`);
  } else {
    servedBy = roundPredictions[0] ?? null;
    suspicion = "PARTIAL_SUBSTITUTION_SUSPECTED";
    reasons.push(`有效样本分裂：${valid.length - crossSamples} 个指向请求的系列，${crossSamples} 个指向 ${cross.join(", ")}；可能是按请求分流，加 --rounds 复测`);
  }
  const conflicts = [];
  if (identity === "MATCH" && capability?.verdict === "MISSING" && capability.declared === true) {
    conflicts.push("指纹判定一致，但服务方缺少请求模型声明具备的音频输入能力；复测后再下结论");
  }
  return {
    identity, servedBy, suspicion, confidence: confidenceTier(minProbability), reasons, conflicts,
    signals: {
      fingerprint: fingerprint ? { validSamples: valid.length, top: distinct, minProbability } : null,
      capability: capability?.verdict ?? null,
      cost: cost?.verdict ?? null,
    },
  };
}

export function judgeCost({ target, control }) {
  const tokens = (probes) => (probes || []).filter((p) => p.reasoningTokens !== null && p.reasoningTokens !== undefined).map((p) => p.reasoningTokens);
  const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const targetTokens = tokens(target);
  const controlTokens = tokens(control);
  const ratio = targetTokens.length && controlTokens.length ? mean(targetTokens) / mean(controlTokens) : null;
  const base = { ratio, targetTokens, controlTokens };
  if (ratio === null) return { verdict: "NO_CONTROL", ...base };
  if (ratio > 1 / TOKEN_RATIO_BAND) return { verdict: "TOKENS_HIGHER", ...base };
  if (ratio < TOKEN_RATIO_BAND) return { verdict: "TOKENS_LOWER", ...base };
  return { verdict: "TOKENS_SIMILAR", ...base };
}

/* ---------------- 目标、计划、执行 ---------------- */

const safeHost = (url) => { try { return new URL(url).host; } catch { return "<invalid-url>"; } };
const osRelease = () => (process.platform === "win32" ? `${release().split(".").slice(0, 3).join(".")}` : release());

export function resolveTarget(opts) {
  if (opts.api || opts["base-url"] || opts["api-key-env"]) {
    if (!opts.api || !opts["base-url"]) throw new UsageError("api 适配器需要同时给出 --api 与 --base-url");
    if (!APIS.includes(opts.api)) throw new UsageError(`--api 只接受：${APIS.join(", ")}`);
    if (!opts.model) throw new UsageError("api 适配器需要 --model <slug>");
    const keyEnv = opts["api-key-env"] || "API_KEY";
    return { kind: "api", api: opts.api, baseUrl: opts["base-url"], keyEnv, apiKey: process.env[keyEnv] || "", models: [opts.model], label: `${opts.api} ${safeHost(opts["base-url"])}` };
  }
  const account = loadCodexAccount(resolveCodexHome(opts["codex-home"]));
  const requested = opts.model || account.defaultModel;
  if (!requested) throw new UsageError("无法确定待测模型；用 --model 指定");
  const models = requested === "all"
    ? account.catalog.filter((m) => opts["include-hidden"] || !m.hidden).map((m) => m.slug)
    : [requested];
  if (!models.length) throw new UsageError("目录里的 models_cache.json 没有可用模型；用 --model 指定");
  return { kind: "codex", account, models, label: `codex 账号 ${account.label}`, codexExe: resolveCodexExe(opts["codex-exe"]), endpoint: opts.endpoint || DEFAULT_ENDPOINT };
}

// 目录没有声明（null）时两个探针都发：第一个通过后，第二个给出可解读的回答。
const capabilityProbeCount = (declared) => (declared === false ? 0 : Object.keys(CAPABILITY_PROBES).length);

function buildPlan({ target, control, steps, rounds, samples, effort, costEffort, version }) {
  const audioDeclared = (model) => target.kind === "codex" ? target.account.catalog.find((m) => m.slug === model)?.modalities.includes("audio") ?? null : null;
  const perModel = Object.fromEntries(steps.map((step) => [step, step === "fingerprint" ? rounds * samples : step === "cost" ? COST_PROBES.length : 0]));
  const capabilityTotal = steps.includes("capability") ? target.models.reduce((sum, model) => sum + capabilityProbeCount(audioDeclared(model)), 0) : 0;
  const sides = control ? 2 : 1;
  return {
    adapter: target.kind,
    target: target.kind === "codex"
      ? { account: publicAccount(target.account), models: target.models, codexExe: target.codexExe }
      : { api: target.api, host: safeHost(target.baseUrl), hasKey: Boolean(target.apiKey), models: target.models },
    control: control ? publicAccount(control) : null,
    steps, rounds, samples, effort, costEffort,
    lmfpd: { version, transport: target.kind === "codex" ? "codex-exec" : "http-api" },
    requests: { perModel, capabilityTotal, perModelMaxFingerprint: rounds * samples * 2, sides, models: target.models.length, note: "能力差分只对声明支持音频输入的模型发；指纹每个样本最多重试 1 次；给了对照账号时，对照账号按同样的请求数再跑一遍。" },
  };
}

function renderPlan(plan) {
  const lines = [`适配器 ${plan.adapter}`, `目标 ${plan.target.account ? `codex 账号 ${plan.target.account.label}（plan=${plan.target.account.planType ?? "?"}）` : `${plan.target.api} ${plan.target.host}（密钥${plan.target.hasKey ? "已" : "未"}设置）`}`];
  lines.push(`待测模型 ${plan.target.models.length} 个：${plan.target.models.join(", ")}`);
  const missing = plan.target.account ? plan.target.models.filter((m) => !plan.target.account.catalog.some((c) => c.slug === m)) : [];
  if (missing.length) lines.push(`注意：账号目录里没有这些模型：${missing.join(", ")}（目录拉取于 ${plan.target.account.catalogFetched ?? "未知时间"}）。后端多半会直接拒绝，不会进入路由。`);
  lines.push(`对照 ${plan.control ? `codex 账号 ${plan.control.label}` : "无"}`);
  const detail = plan.steps.map((step) => step === "fingerprint" ? `指纹 ${plan.rounds} 轮 × ${plan.samples} 样本（effort=${plan.effort}）` : step === "cost" ? `开销差分 ${plan.requests.perModel.cost} 次（effort=${plan.costEffort}）` : `能力差分 ${plan.requests.capabilityTotal} 次（只测声明支持音频输入的模型）`).join("；");
  lines.push(`步骤 ${plan.steps.join(" → ")}；${detail}`);
  lines.push(`每个模型的请求数：指纹 ${plan.requests.perModel.fingerprint ?? 0}（最多 ${plan.requests.perModelMaxFingerprint}），开销差分 ${plan.requests.perModel.cost ?? 0}；共 ${plan.requests.sides} 侧、${plan.requests.models} 个模型`);
  lines.push(`外部工具 lmfpd@${plan.lmfpd.version}（${plan.lmfpd.transport}）${plan.target.codexExe ? `，codex.exe=${plan.target.codexExe}` : plan.adapter === "codex" ? "，未找到 codex.exe：指纹步骤需要 --codex-exe" : ""}`);
  return lines.join("\n");
}

async function measureModel({ target, control, model, steps, rounds, samples, effort, costEffort, outDir, npx, version }) {
  const result = { model };
  if (steps.includes("capability")) {
    const declared = target.account.catalog.find((m) => m.slug === model)?.modalities.includes("audio") ?? null;
    const probes = [];
    if (declared !== false) {
      for (const [id, probe] of Object.entries(CAPABILITY_PROBES)) {
        const response = await codexRequest({ account: target.account, endpoint: target.endpoint, body: buildBody(model, effort, withAudio(probe)) });
        probes.push({ id, httpStatus: response.httpStatus, elapsedMs: response.elapsedMs, echoedModel: response.model, text: response.text.slice(0, 200), error: response.error ? { code: response.error.code ?? null, message: response.error.message } : null, verdict: classifyCapability(response, declared) });
      }
    }
    const verdicts = probes.map((p) => p.verdict);
    const aggregate = verdicts.includes("MODEL_UNAVAILABLE") ? "MODEL_UNAVAILABLE"
      : verdicts.includes("MISSING") ? "MISSING"
      : verdicts.includes("AUTH_FAILED") ? "AUTH_FAILED"
        : verdicts.length && verdicts.every((v) => v === "PRESENT") ? "PRESENT"
          : verdicts.length && verdicts.every((v) => v === "REQUEST_INVALID") ? "REQUEST_INVALID" : "UNKNOWN";
    result.capability = { declared, verdict: declared === false ? "NOT_APPLICABLE" : aggregate, probes };
  }
  if (steps.includes("cost")) {
    const side = async (account) => {
      const probes = [];
      for (const probe of COST_PROBES) {
        let response;
        try { response = await codexRequest({ account, endpoint: target.endpoint, body: buildBody(model, costEffort, userText(probe.prompt)) }); }
        catch (error) { response = { httpStatus: 0, elapsedMs: null, reasoningTokens: null, error: { message: String(error.message) } }; }
        probes.push({ id: probe.id, httpStatus: response.httpStatus, elapsedMs: response.elapsedMs, reasoningTokens: response.reasoningTokens, text: (response.text || "").slice(0, 80), error: response.error ? { code: response.error.code ?? null, message: response.error.message } : null });
      }
      return probes;
    };
    const targetProbes = await side(target.account);
    const controlProbes = control ? await side(control) : null;
    result.cost = { ...judgeCost({ target: targetProbes, control: controlProbes }), target: targetProbes, control: controlProbes };
  }
  if (steps.includes("fingerprint")) {
    result.fingerprint = await runFingerprint({ adapter: target, model, effort, samples, rounds, outDir, npx, version });
  }
  result.unavailable = Boolean(result.fingerprint?.unavailable)
    || (result.capability?.probes || []).some((p) => p.verdict === "MODEL_UNAVAILABLE")
    || (result.cost?.target || []).some((p) => isModelUnavailable(p.error));
  result.verdict = judgeIdentity({ requested: model, fingerprint: result.fingerprint, capability: result.capability, cost: result.cost, unavailable: result.unavailable });
  return result;
}

function renderReport(report) {
  const lines = [`model-identity-check  ${report.generatedAt}`];
  for (const r of report.results) {
    const v = r.verdict;
    const fp = v.signals.fingerprint;
    const prob = fp ? (v.confidence === "none" ? "不给概率" : `${((fp.minProbability ?? 0) * 100).toFixed(2)}%`) : "未做";
    lines.push(`${r.model}  指纹第一名 ${v.servedBy ?? "-"}  有效样本 ${fp?.validSamples ?? 0}  校准概率 ${prob}`);
    lines.push(`  判决 ${v.identity}${v.servedBy && v.identity === "SUBSTITUTED" ? `（实际服务 ${v.servedBy}）` : ""}  置信 ${v.confidence}  ${v.reasons.join("；")}`);
    lines.push(`  能力差分 ${r.capability?.verdict ?? "未做"}  开销差分 ${r.cost?.verdict ?? "未做"}${r.cost?.ratio ? `（词元比 ${r.cost.ratio.toFixed(2)}）` : ""}  冲突 ${v.conflicts.length ? v.conflicts.join("；") : "无"}`);
    if (r.capability?.probes?.some((p) => p.verdict === "AUTH_FAILED")) lines.push("  认证失败：在这个账号目录下重新登录后再复测；刷新令牌已被吊销时 codex 自己也刷不动");
    if (v.identity === "MODEL_UNAVAILABLE") lines.push("  模型不可用：用 list 看这个账号目录里现在还有哪些模型；这是账号权限变化，不是静默换模");
    if (r.capability?.verdict === "REQUEST_INVALID") lines.push("  请求体被拒：这是请求格式问题，不是模型信号；核对后端接口后复测");
    if (v.suspicion === "SUBSTITUTED_SUSPECTED") lines.push("  疑似被替换（证据不足）：加 --rounds 复测到至少 3 个有效样本后再正式判定");
    else if (v.suspicion === "PARTIAL_SUBSTITUTION_SUSPECTED") lines.push("  疑似部分请求被分流：加 --rounds 复测，并对照开销差分");
    else if (v.identity === "INCONCLUSIVE" && r.fingerprint) lines.push("  判决不确定：加 --rounds 复测；仍不确定时只能报告为未判定");
  }
  if (!report.results.length) lines.push("没有可报告的结果。");
  return lines.join("\n");
}

async function cmdPlanRun(cmd, opts) {
  const target = resolveTarget(opts);
  const control = opts["control-codex-home"] ? loadCodexAccount(opts["control-codex-home"]) : null;
  const steps = parseSteps(opts.steps, target.kind);
  const rounds = opts.rounds ?? 2;
  const samples = opts.samples ?? 3;
  const effort = opts.effort || "low";
  const costEffort = opts["cost-effort"] || "medium";
  const version = opts["lmfpd-version"] || DEFAULT_LMFPD_VERSION;
  const plan = buildPlan({ target, control, steps, rounds, samples, effort, costEffort, version });
  if (cmd === "plan" || !opts["confirm-quota"]) {
    console.log(opts.json ? safeStringify({ mode: "plan", plan }) : renderPlan(plan));
    if (cmd === "run") console.error("\n未加 --confirm-quota：只打印计划，没有发出任何请求。");
    return cmd === "run" ? 3 : 0;
  }
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const outDir = opts.out ? path.dirname(path.resolve(opts.out)) : path.join("artifacts", "model-identity-check", stamp);
  mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, opts.out ? path.basename(opts.out) : "report.json");
  // 中间文件按报告名单独放一个子目录：两个账号并行跑、写进同一个 --out 目录时不会互相覆盖。
  const workDir = path.join(outDir, `${path.basename(outFile, ".json")}.work`);
  mkdirSync(workDir, { recursive: true });
  const results = [];
  for (const model of target.models) results.push(await measureModel({ target, control, model, steps, rounds, samples, effort, costEffort, outDir: workDir, npx: opts.npx, version }));
  const report = redactDeep({ schema: "model-identity-check/v1", generatedAt: new Date().toISOString(), plan, results });
  writeFileSync(outFile, safeStringify(report));
  console.log(opts.json ? safeStringify(report) : `${renderReport(report)}\n\n报告已写入 ${outFile}（中间文件在 ${workDir}）`);
  return 0;
}

async function main(argv) {
  const [cmd = "plan", ...rest] = argv;
  if (cmd === "help" || cmd === "--help" || rest.includes("--help")) { console.log(HELP); return 0; }
  const opts = parseArgs(rest);
  if (cmd === "list") return cmdList(opts);
  if (cmd === "plan" || cmd === "run") return cmdPlanRun(cmd, opts);
  throw new UsageError(`未知子命令：${cmd}`);
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : null;
const ownPath = fileURLToPath(import.meta.url);
const samePath = invokedPath && (process.platform === "win32" ? invokedPath.toLowerCase() === ownPath.toLowerCase() : invokedPath === ownPath);
if (samePath) {
  // 用 exitCode 而不是 process.exit()：Windows 上带着未关闭的网络句柄强退会触发 libuv 断言崩溃。
  main(process.argv.slice(2)).then(
    (code) => { process.exitCode = code; },
    (error) => { console.error(redactText(`${error.constructor.name}: ${error.message}`)); process.exitCode = 1; },
  );
}
