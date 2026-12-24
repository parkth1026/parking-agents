#!/usr/bin/env node
// ai-model-check / identity 回归测试（零网络、零额度）。
// 惯例：check() 计数器 + 异步 execFile 黑盒调用脚本；本地 HTTP 替身模拟 Codex 后端；fixtures/identity/ 是实测报告的脱敏副本。
import { execFile } from "node:child_process";
import http from "node:http";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  CAPABILITY_PROBES,
  UsageError,
  buildBody,
  buildWav,
  classifyCapability,
  judgeCost,
  judgeIdentity,
  lineage,
  parseArgs,
  parseResponse,
  readLmfpdReport,
  resolveTarget,
} from "../scripts/identity/identity-check.mjs";
import { redactText, registerSecret } from "../scripts/shared/lib-common.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI = path.join(ROOT, "scripts", "identity", "identity-check.mjs");
const FAKE_NPX = path.join(ROOT, "fixtures", "identity", "fake-npx.mjs");
const FIX = (name) => readFileSync(path.join(ROOT, "fixtures", "identity", name), "utf8");
const TMP = mkdtempSync(path.join(tmpdir(), "mic-test-"));
const DOWN_ACCOUNT = "acct-down-secret-0002";
const RESTRICTED_ACCOUNT = "acct-restricted-secret-0004";
const SECRET_ACCOUNT = "acct-healthy-secret-0001";
const SECRET_EMAIL = "healthy-secret-person@example.com";

let pass = 0;
let fail = 0;
function check(name, cond, detail) {
  let ok = false;
  try { ok = typeof cond === "function" ? Boolean(cond()) : Boolean(cond); } catch (err) { fail++; console.log(`FAIL  ${name} (${err.message})`); return; }
  if (ok) { pass++; console.log(`  ok  ${name}`); } else { fail++; console.log(`FAIL  ${name}${detail ? `  → ${detail()}` : ""}`); }
}
const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

/* ---------------- 本地替身：Codex 后端 ---------------- */

const seen = [];
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (payload) => `${b64({ alg: "RS256", typ: "JWT" })}.${b64(payload)}.sig`;
const sseCompleted = (model, text, reasoning) => [
  'event: response.created',
  `data: ${JSON.stringify({ type: "response.created", sequence_number: 0, safety_buffering: false, response: { id: "resp_REDACTED", model, status: "in_progress" } })}`,
  "",
  "event: response.completed",
  `data: ${JSON.stringify({ type: "response.completed", response: { id: "resp_REDACTED", model, status: "completed", output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text }] }], usage: { input_tokens: 100, output_tokens: 50, total_tokens: 150, output_tokens_details: { reasoning_tokens: reasoning } } } })}`,
  "",
].join("\n");
const send = (res, status, type, body) => { res.writeHead(status, { "content-type": type }); res.end(body); };

const server = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => { raw += c; });
  req.on("end", () => {
    const body = JSON.parse(raw || "{}");
    const audio = JSON.stringify(body.input || []).includes("input_audio");
    seen.push({ store: body.store, stream: body.stream, model: body.model, effort: body.reasoning?.effort, audio, auth: req.headers.authorization, account: req.headers["chatgpt-account-id"] });
    if (body.store !== false) return send(res, 400, "application/json", JSON.stringify({ detail: "Store must be set to false" }));
    let side = null;
    try { side = JSON.parse(Buffer.from(req.headers.authorization.split(" ")[1].split(".")[1], "base64url").toString("utf8"))["https://api.openai.com/auth"].chatgpt_account_id; } catch { side = null; }
    side = side === SECRET_ACCOUNT ? "healthy" : side === DOWN_ACCOUNT ? "downgraded" : side === RESTRICTED_ACCOUNT ? "restricted" : null;
    if (side === "restricted" && body.model !== "gpt-6-luna") return send(res, 400, "application/json", JSON.stringify({ error: { message: `The '${body.model}' model is not supported when using Codex with a ChatGPT account.`, type: "invalid_request_error", code: "model_not_found" } }));
    if (!side) return send(res, 401, "application/json", JSON.stringify({ error: { message: "Your authentication token has expired", type: "invalid_request_error", code: "token_expired" } }));
    if (audio) {
      if (side === "downgraded") return send(res, 400, "application/json", FIX("json-audio-rejected.json"));
      const short = body.input[0].content[1].audio_url.length < 200;
      return send(res, 200, "text/event-stream", short ? FIX("sse-audio-too-short.txt") : sseCompleted(body.model, "It's a short, high-pitched electronic beep.", 8));
    }
    const prompt = body.input[0].content[0].text;
    if (prompt.startsWith("Reply with exactly")) return send(res, 200, "text/event-stream", FIX("sse-text-ok.txt"));
    send(res, 200, "text/event-stream", sseCompleted(body.model, "A=3,B=5,C=1,D=2,E=4", side === "healthy" ? 30 : 150));
  });
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const ENDPOINT = `http://127.0.0.1:${server.address().port}/backend-api/codex/responses`;

const MODELS_FULL = [
  { slug: "gpt-6.3-astra", visibility: "list", supported_in_api: true, input_modalities: ["text", "image", "audio"], supported_reasoning_levels: [{ effort: "low" }] },
  { slug: "gpt-6-sol", visibility: "list", supported_in_api: true, input_modalities: ["text", "image"], supported_reasoning_levels: [{ effort: "low" }] },
  { slug: "gpt-6.1-terra", visibility: "hide", supported_in_api: true, input_modalities: ["text", "image"], supported_reasoning_levels: [{ effort: "low" }] },
];
// MODELS_RESTRICTED：高端模型被下线的账号目录（2026-12-21 在真实账号上见到：只剩 luna、terra、reserve 一类）。
const MODELS_RESTRICTED = [MODELS_FULL[1], { slug: "gpt-6-luna", visibility: "list", supported_in_api: true, input_modalities: ["text", "image"], supported_reasoning_levels: [{ effort: "low" }] }];
function makeHome(dir, { accountId, email, plan = "pro", rawToken = null, models = MODELS_FULL }) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const access = rawToken ?? jwt({ email, exp, "https://api.openai.com/auth": { chatgpt_plan_type: plan, chatgpt_account_id: accountId } });
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "auth.json"), JSON.stringify({
    auth_mode: "chatgpt",
    tokens: { id_token: jwt({ email, exp }), access_token: access, refresh_token: "rt-refresh-secret-0001", account_id: accountId },
    last_refresh: new Date().toISOString(),
  }));
  writeFileSync(path.join(dir, "config.toml"), 'model = "gpt-6.3-astra"\nmodel_reasoning_effort = "high"\n');
  writeFileSync(path.join(dir, "models_cache.json"), JSON.stringify({ client_version: "0.179.0", fetched_at: "2026-12-21T16:47:54.900Z", models }));
  return { dir, token: access };
}
const HOMES = path.join(TMP, "homes");
const HEALTHY_HOME = makeHome(path.join(HOMES, "aaaa1111", "home"), { accountId: SECRET_ACCOUNT, email: SECRET_EMAIL });
const DOWN_HOME = makeHome(path.join(HOMES, "bbbb2222", "home"), { accountId: DOWN_ACCOUNT, email: "down-secret-person@example.com" });
const EXPIRED_HOME = makeHome(path.join(TMP, "expired"), { accountId: "acct-expired-secret-0003", email: "expired-secret-person@example.com", rawToken: "tok-expired" });
const RESTRICTED_HOME = makeHome(path.join(TMP, "restricted"), { accountId: RESTRICTED_ACCOUNT, email: "restricted-secret-person@example.com", models: MODELS_RESTRICTED });
const HEALTHY = HEALTHY_HOME.dir;
const DOWN = DOWN_HOME.dir;
const EXPIRED = EXPIRED_HOME.dir;
const RESTRICTED = RESTRICTED_HOME.dir;
const SECRET_TOKEN = HEALTHY_HOME.token;
const DOWN_TOKEN = DOWN_HOME.token;

// 子进程看不到本机真实账号：家目录、APPDATA、CODEX_HOME 都指到临时目录。
// 必须异步执行：本地替身服务器跑在本进程事件循环里，同步等待子进程会让子进程的请求无人应答。
const ISOLATED_ENV = { APPDATA: path.join(TMP, "appdata"), CODEX_HOME: path.join(TMP, "none"), USERPROFILE: TMP, HOME: TMP };
async function run(args, env = {}, cli = CLI) {
  return new Promise((resolve) => {
    execFile(process.execPath, [cli, ...args], { cwd: TMP, encoding: "utf8", env: { ...process.env, ...ISOLATED_ENV, ...env }, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({ code: error ? (error.code ?? 1) : 0, stdout, stderr });
    });
  });
}
async function runJson(args, env) {
  const r = await run(args, env);
  try { return { ...r, json: JSON.parse(r.stdout) }; } catch { throw new Error(`子进程输出不是 JSON（退出码 ${r.code}）：${r.stderr.slice(0, 400)}`); }
}
const FAKE_LOG = path.join(TMP, "fake-npx.log");
const fakeEnv = { FAKE_NPX_LOG: FAKE_LOG, API_KEY: "sk-test-secret-key-123" };
const fakeLog = () => (readFileSync(FAKE_LOG, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)));
const leakFree = (text) => ![SECRET_TOKEN, DOWN_TOKEN, SECRET_ACCOUNT, SECRET_EMAIL, "acct-down-secret-0002", "down-secret-person", "acct-expired-secret-0003", "expired-secret-person", RESTRICTED_ACCOUNT, "restricted-secret-person", "rt-refresh-secret", "sk-test-secret-key-123"].some((s) => text.includes(s));

try {
  /* ---------------- 纯函数 ---------------- */

  const sseText = parseResponse(FIX("sse-text-ok.txt"));
  check("SSE 文本回答：模型、状态、正文、推理词元、safety_buffering", () => sseText.model === "gpt-6.3-astra" && sseText.status === "completed" && sseText.text === "ok" && sseText.reasoningTokens === 0 && sseText.safetyBuffering === false && sseText.error === null);
  const sseShort = parseResponse(FIX("sse-audio-too-short.txt"));
  check("SSE audio_too_short：HTTP 200 流内错误码", () => sseShort.error?.code === "audio_too_short" && sseShort.text === "");
  const jsonRejected = parseResponse(FIX("json-audio-rejected.json"));
  check("JSON 拒绝音频：错误码与原文", () => jsonRejected.error?.code === "invalid_value" && /Audio input is not supported by this model\./.test(jsonRejected.error.message));
  const storeErr = parseResponse('{"detail":"Store must be set to false"}');
  check("JSON detail 转成 error.message", () => storeErr.error?.message === "Store must be set to false" && storeErr.model === null);
  const garbage = parseResponse("<html>502 Bad Gateway</html>");
  check("非 JSON 非 SSE 的响应体截断进 error.message", () => /^<html>502/.test(garbage.error?.message ?? "") && garbage.error.message.length <= 200);

  const wav = buildWav();
  const tone = buildWav({ seconds: 1 });
  check("WAV：44 字节空音频与 1 秒纯音的头部", () => wav.length === 44 && wav.toString("latin1", 0, 4) === "RIFF" && wav.toString("latin1", 8, 12) === "WAVE" && wav.toString("latin1", 12, 16) === "fmt " && wav.readUInt32LE(40) === 0 && tone.length === 44 + 16000 && tone.readUInt32LE(40) === 16000);
  const body = buildBody("gpt-6.3-astra", "low", { role: "user", content: [...[{ type: "input_text", text: "ok" }], { type: "input_audio", audio_url: "data:audio/wav;base64,AAAA" }] });
  check("请求体：store=false、stream=true、input_audio 用 audio_url 字段", () => body.store === false && body.stream === true && body.model === "gpt-6.3-astra" && body.reasoning.effort === "low" && body.input[0].content[1].audio_url.startsWith("data:audio/wav;base64,"));
  check("两个能力探针：44 字节与 1 秒纯音", () => Object.values(CAPABILITY_PROBES).length === 2 && CAPABILITY_PROBES.audio_short.wav().length === 44 && CAPABILITY_PROBES.audio_tone.wav().length > 1000);

  check("能力分类：200 + audio_too_short → PRESENT", () => classifyCapability({ httpStatus: 200, status: null, error: { code: "audio_too_short", message: "The audio input is too short." } }, true) === "PRESENT");
  check("能力分类：200 完成 → PRESENT", () => classifyCapability({ httpStatus: 200, status: "completed", error: null }, true) === "PRESENT");
  check("能力分类：400 不支持音频 → MISSING", () => classifyCapability({ httpStatus: 400, status: null, error: jsonRejected.error }, true) === "MISSING");
  check("能力分类：400 请求体错误 → REQUEST_INVALID（声明支持时）", () => classifyCapability({ httpStatus: 400, status: null, error: { code: "missing_required_parameter", message: "Missing required parameter" } }, true) === "REQUEST_INVALID");
  check("能力分类：目录未知时 400 → UNKNOWN", () => classifyCapability({ httpStatus: 400, status: null, error: { code: "missing_required_parameter", message: "x" } }, null) === "UNKNOWN");
  check("能力分类：401 → AUTH_FAILED", () => classifyCapability({ httpStatus: 401, status: null, error: { code: "token_expired", message: "x" } }, true) === "AUTH_FAILED");
  const notSupported = { code: "model_not_found", message: "The 'gpt-6.3-astra' model is not supported when using Codex with a ChatGPT account." };
  check("能力分类：400 model_not_found → MODEL_UNAVAILABLE（与目录声明无关）", () => classifyCapability({ httpStatus: 400, status: null, error: notSupported }, true) === "MODEL_UNAVAILABLE" && classifyCapability({ httpStatus: 400, status: null, error: { code: null, message: notSupported.message } }, null) === "MODEL_UNAVAILABLE");

  const healthy = readLmfpdReport(JSON.parse(FIX("lmfpd-healthy-astra.json")));
  check("读 lmfpd 报告：判定、概率、有效样本、参照库", () => healthy.prediction === "gpt-6.3-astra" && near(healthy.probability, 0.9925563, 1e-5) && healthy.usedOutputs === 3 && healthy.accepted.length === 3 && healthy.top[0].model === "gpt-6.3-astra" && typeof healthy.bankSha === "string" && healthy.bankModels === 84 && healthy.seconds === 47);
  const partial = readLmfpdReport(JSON.parse(FIX("lmfpd-partial-terra.json")));
  check("读 lmfpd 报告：无效样本的错误原因", () => partial.usedOutputs === 1 && partial.probability === null && partial.sampleErrors.filter((e) => /Timed out|Too few/.test(e || "")).length === 3);

  const fp = (name) => {
    const r = readLmfpdReport(JSON.parse(FIX(name)));
    const outputs = JSON.parse(FIX(name)).outputs;
    return { rounds: [{ ...r, perSample: outputs.map((o) => (o?.text ? `${r.top[0].model}:1.00` : null)) }], validModels: outputs.filter((o) => o?.text).map(() => r.top[0].model) };
  };
  const v1 = judgeIdentity({ requested: "gpt-6.3-astra", fingerprint: fp("lmfpd-healthy-astra.json") });
  check("判决：健康 astra → MATCH / high", () => v1.identity === "MATCH" && v1.servedBy === "gpt-6.3-astra" && v1.confidence === "high" && v1.conflicts.length === 0);
  const v2 = judgeIdentity({ requested: "gpt-6.3-astra", fingerprint: fp("lmfpd-lowconf-astra.json") });
  check("判决：概率 0.8968 的 astra → MATCH / low（第一名仍是请求的模型）", () => v2.identity === "MATCH" && v2.confidence === "low");
  const synthetic = (probability) => ({ rounds: [{ usedOutputs: 3, probability }], validModels: ["gpt-6.3-astra", "gpt-6.3-astra", "gpt-6.3-astra"] });
  check("判决：置信分级 0.95 → moderate，0.995 → high", () => judgeIdentity({ requested: "gpt-6.3-astra", fingerprint: synthetic(0.95) }).confidence === "moderate" && judgeIdentity({ requested: "gpt-6.3-astra", fingerprint: synthetic(0.995) }).confidence === "high");
  const v3 = judgeIdentity({ requested: "gpt-6-sol", fingerprint: fp("lmfpd-substituted-sol.json"), capability: { verdict: "MISSING", declared: false }, cost: { verdict: "TOKENS_HIGHER" } });
  check("判决：请求 sol 实为 luna → SUBSTITUTED（实际服务 gpt-5.6-luna）", () => v3.identity === "SUBSTITUTED" && v3.servedBy === "gpt-5.6-luna" && v3.confidence === "high" && v3.signals.cost === "TOKENS_HIGHER");
  const v4 = judgeIdentity({ requested: "gpt-6.1-terra", fingerprint: fp("lmfpd-partial-terra.json") });
  check("判决：只有 1 个有效样本 → INCONCLUSIVE", () => v4.identity === "INCONCLUSIVE" && v4.confidence === "none" && /单个样本/.test(v4.reasons.join()));
  const v5 = judgeIdentity({ requested: "gpt-6.2-astra", fingerprint: fp("lmfpd-lowconf-astra.json") });
  check("判决：第一名与请求同系列 → INCONCLUSIVE 并提示复测", () => v5.identity === "INCONCLUSIVE" && /同系列/.test(v5.reasons.join()));
  const twoValid = { rounds: [{ usedOutputs: 2, probability: null }], validModels: ["gpt-5.6-luna", "gpt-5.6-luna", null].filter(Boolean) };
  const v6 = judgeIdentity({ requested: "gpt-6.3-astra", fingerprint: twoValid });
  check("判决：2 个有效样本都指向另一谱系 → INCONCLUSIVE 且记疑似被替换", () => v6.identity === "INCONCLUSIVE" && v6.suspicion === "SUBSTITUTED_SUSPECTED" && /证据不够/.test(v6.reasons.join()));
  check("判决：只有 1 个有效样本时不记疑似", () => v4.suspicion === null);
  check("判决：样本指向同系列时不记疑似", () => judgeIdentity({ requested: "gpt-6.2-astra", fingerprint: { rounds: [], validModels: ["gpt-6.3-astra", "gpt-6.3-astra"] } }).suspicion === null);
  const mixed = { rounds: [], validModels: ["gpt-5.6-luna", "gpt-5.6-luna", "gpt-6.3-astra"] };
  const vm = judgeIdentity({ requested: "gpt-6.3-astra", fingerprint: mixed });
  check("判决：样本分裂（请求的模型与别的谱系都有）→ INCONCLUSIVE + 疑似部分分流", () => vm.identity === "INCONCLUSIVE" && vm.suspicion === "PARTIAL_SUBSTITUTION_SUSPECTED" && /分裂/.test(vm.reasons.join()));
  const flip = { rounds: [{ usedOutputs: 3, probability: 0.9466, prediction: "gpt-6.3-astra" }], validModels: ["gpt-6.3-astra", "gpt-6.3-astra", "gpt-6.2-astra"] };
  const vf = judgeIdentity({ requested: "gpt-6.3-astra", fingerprint: flip });
  check("判决：单样本翻到同系列兄弟、整轮仍是请求的模型 → MATCH / moderate，不记疑似", () => vf.identity === "MATCH" && vf.confidence === "moderate" && vf.suspicion === null);
  const partialFp = { rounds: [{ usedOutputs: 3, probability: 0.986, prediction: "gpt-6.2-sol" }, { usedOutputs: 3, probability: 0.943, prediction: "gpt-6.2-sol" }], validModels: ["gpt-6.2-sol", "gpt-6.2-sol", "gpt-6-astra", "gpt-6.2-sol", "gpt-6.2-sol", "gpt-6.2-sol"] };
  const vp = judgeIdentity({ requested: "gpt-6.2-sol", fingerprint: partialFp });
  check("判决：整轮都是请求的模型、少数样本翻到别的谱系 → MATCH + 疑似部分分流", () => vp.identity === "MATCH" && vp.suspicion === "PARTIAL_SUBSTITUTION_SUSPECTED" && /1\/6/.test(vp.reasons.join()));
  const lunaRounds = (...probabilities) => ({ rounds: probabilities.map((probability) => ({ usedOutputs: 3, probability, prediction: "gpt-5.6-luna" })), validModels: Array(3 * probabilities.length).fill("gpt-5.6-luna") });
  const vOne = judgeIdentity({ requested: "gpt-6.3-astra", fingerprint: lunaRounds(0.999, 0.95) });
  check("AC-4 判决：两轮 0.999 / 0.95 都指向 luna → SUBSTITUTED（至少一整轮 ≥ 0.99），置信按最低值为 moderate", () => vOne.identity === "SUBSTITUTED" && vOne.servedBy === "gpt-5.6-luna" && vOne.confidence === "moderate" && /最高 0\.99900、最低 0\.95000/.test(vOne.reasons.join()));
  const vNone = judgeIdentity({ requested: "gpt-6.3-astra", fingerprint: lunaRounds(0.98, 0.95) });
  check("AC-4 判决：两轮都低于 0.99 → INCONCLUSIVE + 疑似被替换", () => vNone.identity === "INCONCLUSIVE" && vNone.suspicion === "SUBSTITUTED_SUSPECTED");
  check("判决：全部样本指向多个别的模型 → INCONCLUSIVE", () => judgeIdentity({ requested: "gpt-6.3-astra", fingerprint: { rounds: [], validModels: ["gpt-5.6-luna", "gpt-6-sol"] } }).identity === "INCONCLUSIVE");
  check("判决：没有指纹步骤 → INCONCLUSIVE", () => judgeIdentity({ requested: "gpt-6.3-astra" }).identity === "INCONCLUSIVE");
  const vu = judgeIdentity({ requested: "gpt-6.3-astra", unavailable: true, fingerprint: fp("lmfpd-healthy-astra.json") });
  check("判决：后端拒绝该模型 → MODEL_UNAVAILABLE，优先于其他信号", () => vu.identity === "MODEL_UNAVAILABLE" && vu.confidence === "none" && vu.signals.fingerprint === null && /model_not_found/.test(vu.reasons.join()));
  const conflict = judgeIdentity({ requested: "gpt-6.3-astra", fingerprint: fp("lmfpd-healthy-astra.json"), capability: { verdict: "MISSING", declared: true } });
  check("判决：MATCH 但能力缺失且模型声明支持 → 记冲突", () => conflict.identity === "MATCH" && conflict.conflicts.length === 1);
  check("判决：能力未声明时 MISSING 不记冲突", () => judgeIdentity({ requested: "gpt-6.3-astra", fingerprint: fp("lmfpd-healthy-astra.json"), capability: { verdict: "MISSING", declared: null } }).conflicts.length === 0);

  check("开销判决：150 对 30 → TOKENS_HIGHER，比值 5", () => judgeCost({ target: [{ reasoningTokens: 0 }, { reasoningTokens: 150 }, { reasoningTokens: 150 }], control: [{ reasoningTokens: 0 }, { reasoningTokens: 30 }, { reasoningTokens: 30 }] }).verdict === "TOKENS_HIGHER" && near(judgeCost({ target: [{ reasoningTokens: 150 }], control: [{ reasoningTokens: 30 }] }).ratio, 5));
  check("开销判决：相近与偏低", () => judgeCost({ target: [{ reasoningTokens: 30 }], control: [{ reasoningTokens: 34 }] }).verdict === "TOKENS_SIMILAR" && judgeCost({ target: [{ reasoningTokens: 30 }], control: [{ reasoningTokens: 150 }] }).verdict === "TOKENS_LOWER");
  check("开销判决：没有对照或词元全缺 → NO_CONTROL", () => judgeCost({ target: [{ reasoningTokens: 30 }], control: null }).verdict === "NO_CONTROL" && judgeCost({ target: [{ reasoningTokens: null }], control: [{ reasoningTokens: 30 }] }).verdict === "NO_CONTROL");

  check("谱系：去掉版本号后比较", () => lineage("gpt-6.3-astra") === lineage("gpt-6-astra") && lineage("gpt-6.3-astra") !== lineage("gpt-5.6-luna") && lineage("claude-opus-4-6") === lineage("claude-opus-5-2"));
  registerSecret(SECRET_TOKEN); registerSecret(SECRET_EMAIL);
  check("脱敏：已登记的密钥、邮箱、JWT、公网 IP 都被替换", () => redactText(`token=${SECRET_TOKEN} mail=${SECRET_EMAIL} jwt=${jwt({ a: 1 })} ip=203.0.113.9`) === "token=<redacted> mail=<redacted> jwt=<jwt> ip=203.0.113.*");
  // 含凭据的样本拼接生成：源码里不出现完整的凭据形状，公开发布的脱敏扫描才不会误报。
  const urlWithCred = ["http://bob", "pwsecret123@localhost:7890"].join(":");
  check("AC-8 脱敏：sk-、Bearer、IPv4、回环地址、URL 凭据都被替换；包名加版本号保持原样", () => redactText(`${["sk", "ant", "a".repeat(24)].join("-")} Bearer ${"t".repeat(20)} 203.0.113.9 127.0.0.1 ${urlWithCred} lmfpd@1.2.3`) === "<api-key> Bearer <token> 203.0.113.* 127.0.0.* http://<cred>@localhost:7890 lmfpd@1.2.3");
  check("AC-8 脱敏：一个凭据是另一个的前缀时不留尾巴", () => { registerSecret("prefix-key"); registerSecret("prefix-key-longer"); return redactText("k=prefix-key-longer") === "k=<redacted>"; });
  check("AC-8 api 适配器的密钥在解析目标时登记", () => {
    process.env.MIC_TEST_KEY = "opaque.gateway.key.0001";
    resolveTarget({ api: "responses", "base-url": "http://127.0.0.1:1/v1", model: "m", "api-key-env": "MIC_TEST_KEY" });
    delete process.env.MIC_TEST_KEY;
    return redactText("echo opaque.gateway.key.0001") === "echo <redacted>";
  });
  check("参数：--key=value、列表、布尔", () => { const o = parseArgs(["--model=gpt-6-sol", "--homes-root", "a", "--homes-root", "b", "--json", "--rounds", "3"]); return o.model === "gpt-6-sol" && o["homes-root"].join() === "a,b" && o.json === true && o.rounds === 3; });
  check("参数：非法值早失败", () => { for (const argv of [["--rounds", "0"], ["--nope", "1"], ["extra"], ["--json=1"]]) { try { parseArgs(argv); return false; } catch (err) { if (!(err instanceof UsageError)) return false; } } return true; });

  /* ---------------- 黑盒：list / plan / 额度门 ---------------- */

  const list = await runJson(["list", "--homes-root", HOMES, "--json"]);
  check("list：发现两个账号，标签是 8 位哈希，输出不含密钥", () => list.code === 0 && list.json.accounts.length === 2 && list.json.accounts.every((a) => /^[0-9a-f]{8}$/.test(a.account)) && leakFree(list.stdout) && list.json.accounts.every((a) => a.models.includes("gpt-6.1-terra(隐藏)")));

  const mailRoot = path.join(TMP, "dir-person@example.com");
  makeHome(path.join(mailRoot, "cccc3333"), { accountId: SECRET_ACCOUNT, email: SECRET_EMAIL });
  const listHuman = await run(["list", "--homes-root", mailRoot]);
  check("AC-8 list：人类可读输出里的目录同样脱敏", () => listHuman.code === 0 && /cccc3333/.test(listHuman.stdout) && !listHuman.stdout.includes("dir-person") && leakFree(listHuman.stdout));

  // 安装目录是链接到源的 junction / symlink 时，入口判断必须认得出自己，不能静默退出 0。
  cpSync(path.join(ROOT, "scripts"), path.join(TMP, "copy", "scripts"), { recursive: true });
  symlinkSync(path.join(TMP, "copy"), path.join(TMP, "linked"), "junction");
  const linked = await runJson(["list", "--homes-root", HOMES, "--json"], {}, path.join(TMP, "linked", "scripts", "identity", "identity-check.mjs"));
  check("经 junction 调用正常执行", () => linked.code === 0 && linked.json.accounts.length === 2);

  const plan = await runJson(["plan", "--codex-home", HEALTHY, "--model", "gpt-6.3-astra", "--json"]);
  check("plan：零额度，请求数按步骤算出", () => plan.code === 0 && plan.json.mode === "plan" && plan.json.plan.steps.join() === "capability,fingerprint,cost" && plan.json.plan.requests.perModel.fingerprint === 6 && plan.json.plan.requests.capabilityTotal === 2 && plan.json.plan.requests.perModel.cost === 3 && plan.json.plan.requests.perModelMaxFingerprint === 12 && leakFree(plan.stdout));
  const planAll = await runJson(["plan", "--codex-home", HEALTHY, "--model", "all", "--json"]);
  check("plan：--model all 默认只取可见模型", () => planAll.json.plan.target.models.join() === "gpt-6.3-astra,gpt-6-sol" && planAll.json.plan.requests.capabilityTotal === 2);
  const planHidden = await runJson(["plan", "--codex-home", HEALTHY, "--model", "all", "--include-hidden", "--json"]);
  check("plan：--include-hidden 带上隐藏模型", () => planHidden.json.plan.target.models.length === 3);

  seen.length = 0;
  const gated = await run(["run", "--codex-home", HEALTHY, "--model", "gpt-6.3-astra", "--endpoint", ENDPOINT, "--steps", "capability,cost"]);
  check("run 不带 --confirm-quota：退出码 3，零请求", () => gated.code === 3 && seen.length === 0 && /没有发出任何请求/.test(gated.stderr));
  const badStep = await run(["run", "--api", "responses", "--base-url", "http://127.0.0.1:1/v1", "--model", "m", "--steps", "cost", "--confirm-quota"]);
  check("api 适配器拒绝 cost 步骤：退出码 1", () => badStep.code === 1 && /不适用于/.test(badStep.stderr));

  /* ---------------- 黑盒：能力差分 + 开销差分（本地替身） ---------------- */

  const common = ["run", "--codex-home", HEALTHY, "--model", "gpt-6.3-astra", "--endpoint", ENDPOINT, "--steps", "capability,cost", "--confirm-quota", "--json"];
  seen.length = 0;
  const r1 = await runJson([...common, "--control-codex-home", DOWN]);
  const m1 = r1.json.results[0];
  check("健康目标：能力 PRESENT，两次探针", () => r1.code === 0 && m1.capability.verdict === "PRESENT" && m1.capability.probes.length === 2 && m1.capability.probes.every((p) => p.verdict === "PRESENT" && p.httpStatus === 200) && /beep/.test(m1.capability.probes[1].text));
  check("健康目标：开销差分词元比 0.2 → TOKENS_LOWER", () => m1.cost.verdict === "TOKENS_LOWER" && near(m1.cost.ratio, 0.2) && m1.cost.targetTokens.join() === "0,30,30" && m1.cost.controlTokens.join() === "0,150,150");
  check("健康目标：没有指纹步骤时身份 INCONCLUSIVE", () => m1.verdict.identity === "INCONCLUSIVE" && /没有做指纹步骤/.test(m1.verdict.reasons.join()));
  check("替身看到的请求：目标 5 次 + 对照 3 次，全部 store=false、带认证与账号头", () => seen.length === 8 && seen.every((s) => s.store === false && s.stream === true && s.auth?.startsWith("Bearer ") && typeof s.account === "string") && seen.filter((s) => s.audio).length === 2 && seen.every((s) => s.model === "gpt-6.3-astra"));
  check("报告与终端不含任何密钥", () => leakFree(r1.stdout));

  seen.length = 0;
  const r2 = await runJson(["run", "--codex-home", DOWN, "--model", "gpt-6.3-astra", "--endpoint", ENDPOINT, "--steps", "capability,cost", "--confirm-quota", "--json", "--control-codex-home", HEALTHY]);
  const m2 = r2.json.results[0];
  check("被替换目标：能力 MISSING，开销 TOKENS_HIGHER", () => r2.code === 0 && m2.capability.verdict === "MISSING" && m2.capability.probes.every((p) => p.verdict === "MISSING" && p.httpStatus === 400) && m2.cost.verdict === "TOKENS_HIGHER" && near(m2.cost.ratio, 5) && m2.verdict.conflicts.length === 0);
  const r3 = await runJson(["run", "--codex-home", DOWN, "--model", "gpt-6-sol", "--endpoint", ENDPOINT, "--steps", "capability,cost", "--confirm-quota", "--json"]);
  const m3 = r3.json.results[0];
  check("模型声明不支持音频：能力 NOT_APPLICABLE，不发音频请求，开销无对照", () => r3.code === 0 && m3.capability.verdict === "NOT_APPLICABLE" && m3.capability.probes.length === 0 && m3.cost.verdict === "NO_CONTROL", () => `${r3.code} ${r3.stderr.slice(0, 300)} ${JSON.stringify(m3.capability)} ${m3.cost?.verdict}`);
  const r4 = await runJson(["run", "--codex-home", EXPIRED, "--model", "gpt-6.3-astra", "--endpoint", ENDPOINT, "--steps", "capability", "--confirm-quota", "--json"]);
  check("token 失效：能力 AUTH_FAILED", () => r4.code === 0 && r4.json.results[0].capability.verdict === "AUTH_FAILED" && r4.json.results[0].capability.probes.every((p) => p.verdict === "AUTH_FAILED"), () => `${r4.code} ${r4.stderr.slice(0, 300)} ${JSON.stringify(r4.json?.results?.[0]?.capability)}`);
  const u0 = await run(["plan", "--codex-home", RESTRICTED, "--model", "gpt-6.3-astra"]);
  check("plan：目录里没有的模型给出提示", () => u0.code === 0 && /账号目录里没有这些模型：gpt-6.3-astra/.test(u0.stdout) && /目录拉取于 2026-12-21T16:47:54/.test(u0.stdout), () => u0.stdout.slice(0, 300));
  const u1 = await runJson(["run", "--codex-home", RESTRICTED, "--model", "gpt-6.3-astra", "--endpoint", ENDPOINT, "--steps", "capability,cost", "--confirm-quota", "--json"]);
  const mu = u1.json.results[0];
  check("模型被下线：400 model_not_found → 判决 MODEL_UNAVAILABLE，能力与开销同样标记", () => u1.code === 0 && mu.verdict.identity === "MODEL_UNAVAILABLE" && mu.capability.verdict === "MODEL_UNAVAILABLE" && mu.capability.probes.every((p) => p.httpStatus === 400 && p.verdict === "MODEL_UNAVAILABLE") && mu.cost.verdict === "NO_CONTROL" && mu.cost.target.every((p) => p.error?.code === "model_not_found") && leakFree(u1.stdout), () => `${u1.code} ${JSON.stringify(mu?.verdict)} ${JSON.stringify(mu?.capability?.verdict)}`);
  const outFile = path.join(TMP, "out", "report.json");
  const r5 = await run(["run", "--codex-home", HEALTHY, "--model", "gpt-6.3-astra", "--endpoint", ENDPOINT, "--steps", "cost", "--confirm-quota", "--out", outFile]);
  check("人类可读输出 + --out 落盘", () => r5.code === 0 && /判决 INCONCLUSIVE/.test(r5.stdout) && /报告已写入/.test(r5.stdout) && JSON.parse(readFileSync(outFile, "utf8")).schema === "ai-model-check/identity@1" && leakFree(r5.stdout) && leakFree(readFileSync(outFile, "utf8")), () => `${r5.code} ${r5.stderr.slice(0, 300)} ${r5.stdout.slice(0, 300)}`);
  const mailOut = path.join(TMP, "out-person@example.com", "report.json");
  const r5c = await run(["run", "--codex-home", HEALTHY, "--model", "gpt-6.3-astra", "--endpoint", ENDPOINT, "--steps", "cost", "--confirm-quota", "--out", mailOut]);
  check("AC-8 终端里的报告路径与中间目录同样脱敏，文件仍写到原路径", () => r5c.code === 0 && existsSync(mailOut) && /报告已写入/.test(r5c.stdout) && !r5c.stdout.includes("out-person"));
  const r5b = await run(["run", "--codex-home", HEALTHY, "--model", "gpt-6.3-astra", "--endpoint", ENDPOINT, "--steps", "cost", "--confirm-quota"]);
  check("不带 --out 时写到 artifacts/ai-model-check/<时间>/identity.json", () => {
    const dir = path.join(TMP, "artifacts", "ai-model-check");
    const stamp = r5b.stdout.match(/ai-model-check[\\/]+(\w+)[\\/]+identity\.json/)?.[1];
    return r5b.code === 0 && Boolean(stamp) && readdirSync(dir).includes(stamp) && existsSync(path.join(dir, stamp, "identity.json")) && leakFree(r5b.stdout);
  }, () => `${r5b.code} ${r5b.stderr.slice(0, 300)} ${r5b.stdout.slice(0, 300)}`);

  /* ---------------- 黑盒：指纹（替身 npx） ---------------- */

  rmSync(FAKE_LOG, { force: true });
  const fpCommon = ["run", "--steps", "fingerprint", "--npx", FAKE_NPX, "--codex-exe", CLI, "--endpoint", ENDPOINT, "--confirm-quota", "--json"];
  const f1 = await runJson([...fpCommon, "--codex-home", HEALTHY, "--model", "gpt-6.3-astra"], fakeEnv);
  const fm1 = f1.json.results[0];
  check("指纹：健康 astra 两轮 6/6 → MATCH / high", () => f1.code === 0 && fm1.verdict.identity === "MATCH" && fm1.verdict.confidence === "high" && fm1.verdict.signals.fingerprint.validSamples === 6 && fm1.fingerprint.rounds.length === 2 && fm1.fingerprint.rounds.every((r) => r.usedOutputs === 3 && r.perSample.length === 3 && r.perSample.every((s) => s?.startsWith("gpt-6.3-astra:"))));
  const log1 = fakeLog();
  check("指纹：lmfpd 收到 codex.exe 路径、模型、档位、样本数；单样本评分各 1 次", () => log1.filter((l) => l.args.includes("--codex-cli-path")).length === 2 && log1.filter((l) => l.args.includes("--input")).length === 6 && log1[0].args.includes("-e") && log1[0].args[log1[0].args.indexOf("-e") + 1] === "low" && log1[0].args[log1[0].args.indexOf("--codex-cli-path") + 1] === CLI && log1[0].args[1] === "lmfpd@latest" && leakFree(JSON.stringify(log1)));
  check("指纹：codex exec 的 CODEX_HOME 指向待测账号目录，不是 shell 里的", () => log1.filter((l) => l.args.includes("--codex-cli-path")).every((l) => l.codexHome && path.resolve(l.codexHome).toLowerCase() === path.resolve(HEALTHY).toLowerCase()));

  const f2 = await runJson([...fpCommon, "--rounds", "1", "--codex-home", DOWN, "--model", "gpt-6-sol"], fakeEnv);
  check("指纹：请求 sol 实为 luna → SUBSTITUTED（gpt-5.6-luna）", () => f2.code === 0 && f2.json.results[0].verdict.identity === "SUBSTITUTED" && f2.json.results[0].verdict.servedBy === "gpt-5.6-luna" && f2.json.results[0].fingerprint.rounds[0].perSample.every((s) => s?.startsWith("gpt-5.6-luna:")));
  const f3 = await runJson([...fpCommon, "--rounds", "1", "--codex-home", DOWN, "--model", "gpt-6.1-terra"], fakeEnv);
  check("指纹：2 个样本超时只剩 1 个 → INCONCLUSIVE / none", () => f3.code === 0 && f3.json.results[0].verdict.identity === "INCONCLUSIVE" && f3.json.results[0].verdict.confidence === "none" && f3.json.results[0].verdict.signals.fingerprint.validSamples === 1 && f3.json.results[0].fingerprint.rounds[0].perSample.filter((s) => s === null).length === 2);
  const fpBoth = ["--rounds", "1", "--codex-home", DOWN, "--model", "gpt-6.3-astra", "--steps", "capability,fingerprint"];
  const f4 = await runJson([...fpCommon, ...fpBoth], { ...fakeEnv, FAKE_NPX_SIDE: "downgraded" });
  check("指纹 + 能力：被替换账号上两路信号一致（luna、MISSING），无冲突", () => f4.code === 0 && f4.json.results[0].verdict.identity === "SUBSTITUTED" && f4.json.results[0].capability.verdict === "MISSING" && f4.json.results[0].verdict.conflicts.length === 0, () => `${f4.code} ${f4.stderr.slice(0, 300)} ${JSON.stringify(f4.json?.results?.[0]?.verdict)} ${JSON.stringify(f4.json?.results?.[0]?.capability?.verdict)}`);
  const f6 = await runJson([...fpCommon, ...fpBoth], fakeEnv);
  check("指纹 + 能力：指纹 MATCH 但能力 MISSING → 判决仍为 MATCH 并记冲突", () => f6.code === 0 && f6.json.results[0].verdict.identity === "MATCH" && f6.json.results[0].capability.verdict === "MISSING" && f6.json.results[0].verdict.conflicts.length === 1);
  const f5 = await runJson([...fpCommon, "--rounds", "1", "--codex-home", DOWN, "--model", "all"], fakeEnv);
  check("指纹：--model all 逐个模型给判决", () => f5.code === 0 && f5.json.results.map((r) => `${r.model}=${r.verdict.identity}`).join() === "gpt-6.3-astra=MATCH,gpt-6-sol=SUBSTITUTED");
  const uOut = path.join(TMP, "o", "restricted.json");
  const u2 = await runJson([...fpCommon, "--rounds", "1", "--codex-home", RESTRICTED, "--model", "gpt-6.3-astra", "--out", uOut], { ...fakeEnv, FAKE_NPX_SIDE: "restricted" });
  check("模型被下线：指纹样本全部被拒 → MODEL_UNAVAILABLE，不再报成超时", () => u2.code === 0 && u2.json.results[0].verdict.identity === "MODEL_UNAVAILABLE" && u2.json.results[0].verdict.signals.fingerprint === null && leakFree(u2.stdout), () => `${u2.code} ${JSON.stringify(u2.json?.results?.[0]?.verdict)}`);
  check("中间文件进 <报告名>.work 子目录，不散落在 --out 目录", () => existsSync(path.join(TMP, "o", "restricted.work", "lmfpd-gpt-6.3-astra-round1.json")) && !readdirSync(path.join(TMP, "o")).some((n) => n.startsWith("lmfpd-")));

  /* ---------------- 黑盒：api 适配器 ---------------- */

  rmSync(FAKE_LOG, { force: true });
  const a1 = await runJson(["run", "--api", "responses", "--base-url", "http://127.0.0.1:1/v1", "--model", "gpt-6.3-astra", "--npx", FAKE_NPX, "--confirm-quota", "--json"], fakeEnv);
  const alog = fakeLog();
  check("api 适配器：只做指纹，判决 MATCH", () => a1.code === 0 && a1.json.plan.steps.join() === "fingerprint" && a1.json.results[0].verdict.identity === "MATCH" && a1.json.plan.lmfpd.transport === "http-api");
  check("api 适配器：密钥只经环境变量，参数里带 base-url 与接口类型", () => alog[0].hasApiKeyEnv === true && !alog.some((l) => JSON.stringify(l.args).includes("sk-test-secret-key-123")) && alog[0].args.includes("-b") && alog[0].args[alog[0].args.indexOf("-b") + 1] === "http://127.0.0.1:1/v1" && alog[0].args[alog[0].args.indexOf("-a") + 1] === "responses" && !alog[0].args.includes("--codex-cli-path") && leakFree(a1.stdout));
  const echoKey = "opaque.gateway.key.0002";
  const echoOut = path.join(TMP, "echo", "report.json");
  const a3 = await run(["run", "--api", "responses", "--base-url", "http://127.0.0.1:1/v1", "--model", "gpt-6.3-astra", "--rounds", "1", "--npx", FAKE_NPX, "--confirm-quota", "--json", "--out", echoOut], { ...fakeEnv, API_KEY: echoKey, FAKE_NPX_SIDE: "echo-key" });
  check("AC-8 lmfpd 在 stderr 与中间文件里回显密钥：报告、终端、中间文件都不含密钥", () => {
    const error = JSON.parse(a3.stdout).results[0].fingerprint.rounds[0].error;
    const work = readFileSync(path.join(TMP, "echo", "report.work", "lmfpd-gpt-6.3-astra-round1.json"), "utf8");
    return a3.code === 0 && /key=<redacted>/.test(error) && [a3.stdout, a3.stderr, readFileSync(echoOut, "utf8"), work].every((t) => !t.includes(echoKey)) && work.includes("<redacted>");
  }, () => `${a3.code} ${a3.stderr.slice(0, 300)}`);
  const a2 = await run(["run", "--api", "responses", "--model", "m", "--confirm-quota"]);
  check("api 适配器：缺 --base-url 早失败", () => a2.code === 1 && /--base-url/.test(a2.stderr));
} finally {
  server.close();
  rmSync(TMP, { recursive: true, force: true });
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
