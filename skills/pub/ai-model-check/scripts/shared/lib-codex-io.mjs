/** Codex 本地数据与 CLI 的读写层：auth.json、会话记录、`codex exec` 调用与输出解析。 */

import { spawn } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readdirSync, readSync, rmSync, unlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { killTree, readJsonSafe, redactExcerpt, registerSecret } from "./lib-common.mjs";

export const REROUTE_PATTERN = /model rerouted:\s*(\S+)\s*->\s*(\S+)\s*\(([^)]*)\)/i;
export const CYBER_PATTERN = /cyber_policy|CyberPolicy|high-risk cyber|cybersecurity risk|trusted_access_for_cyber|Trusted Access for Cyber/i;
export const FLAG_WARNING_PATTERN = /account was flagged|multiple flags for possible|request was routed to|re-routed to reduce cyber/i;

/* ------------------------------ 登录信息 ------------------------------ */

function decodeJwtPayload(token) {
  try {
    return JSON.parse(Buffer.from(String(token).split(".")[1], "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

/** 读取 auth.json，并把其中的凭据与身份字段登记进脱敏表。格式异常的 JWT 只是拿不到套餐与账号字段。 */
export function readCodexAuth(codexHome) {
  const raw = readJsonSafe(path.join(codexHome, "auth.json"));
  if (!raw) return null;
  const tokens = raw.tokens || {};
  const idClaims = decodeJwtPayload(tokens.id_token);
  const accessClaims = decodeJwtPayload(tokens.access_token);
  for (const v of [raw.OPENAI_API_KEY, tokens.account_id, tokens.access_token, tokens.refresh_token, tokens.id_token]) registerSecret(v);
  for (const claims of [idClaims, accessClaims]) {
    const oai = claims?.["https://api.openai.com/auth"];
    for (const v of [claims?.sub, claims?.email, oai?.chatgpt_account_id, oai?.chatgpt_user_id, ...(oai?.organizations || []).map((o) => o?.id)]) registerSecret(v);
  }
  return { raw, idClaims, accessClaims };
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

/**
 * 按块读取，逐行产出 Buffer（不含换行）。会话记录可达数百 MB，整读成字符串会撞上 V8 单串上限。
 * 每块用新缓冲区：产出的行可以留到取下一行之后再用，不会被后续读取覆盖。
 */
export function* readLineBuffers(filePath, chunkSize = 4 << 20) {
  const fd = openSync(filePath, "r");
  try {
    let carry = [];
    for (;;) {
      const buf = Buffer.allocUnsafe(chunkSize);
      const n = readSync(fd, buf, 0, chunkSize, null);
      if (!n) break;
      const chunk = buf.subarray(0, n);
      let start = 0;
      let idx;
      while ((idx = chunk.indexOf(10, start)) !== -1) {
        const piece = chunk.subarray(start, idx);
        yield carry.length ? Buffer.concat([...carry, piece]) : piece;
        carry = [];
        start = idx + 1;
      }
      if (start < n) carry.push(chunk.subarray(start));
    }
    if (carry.length) yield Buffer.concat(carry);
  } finally {
    closeSync(fd);
  }
}

const HEAD_BYTES = 320;
const HEAD_TYPE = /"type":"(\w+)"/;
const HEAD_PAYLOAD_TYPE = /"payload":\{"type":"(\w+)"/;
const HEAD_TS = /"timestamp":"([^"]+)"/;

/** 只解码行首来判断类型：工具输出、截图等大行由调用方跳过，不进 JSON.parse 与正则。 */
export function readLineHead(lineBuf) {
  const head = lineBuf.toString("utf8", 0, Math.min(HEAD_BYTES, lineBuf.length));
  return {
    head,
    ts: Date.parse(head.match(HEAD_TS)?.[1] || "") || null,
    type: head.match(HEAD_TYPE)?.[1],
    payloadType: head.match(HEAD_PAYLOAD_TYPE)?.[1],
  };
}

/* ------------------------------ codex exec ------------------------------ */

/** 调用 codex CLI，提示词走 stdin。 */
export function invokeCodex({ args, promptText, cwd, codexHome, timeoutMs }) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const options = { cwd, env: { ...process.env, CODEX_HOME: codexHome }, stdio: ["pipe", "pipe", "pipe"], windowsHide: true };
    const child = process.platform === "win32" ? spawn("cmd.exe", ["/d", "/s", "/c", "codex", ...args], options) : spawn("codex", args, options);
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
export function parseExecJsonl(stdout, redactOpts) {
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
  for (const msg of r.errors) if (CYBER_PATTERN.test(msg) || FLAG_WARNING_PATTERN.test(msg)) r.cyberSignals.push(redactExcerpt(msg, 300, redactOpts));
  return r;
}

/** 让探针尽量不受用户本地配置、规则、工具与记忆影响，并固定走官方通道。 */
function isolatedExecArgs({ model, effort, workDir, respectUserConfig }) {
  const args = ["exec", "--json", "--ephemeral", "-s", "read-only", "--skip-git-repo-check"];
  if (!respectUserConfig) args.push("--ignore-user-config", "--ignore-rules");
  for (const f of ["shell_tool", "unified_exec", "apps", "browser_use", "computer_use", "memories"]) args.push("--disable", f);
  args.push("-c", "model_provider=openai", "-c", "web_search=disabled");
  args.push("-m", model, "-c", `model_reasoning_effort=${effort}`, "-C", workDir, "-");
  return args;
}

/** 跑一次单轮探针，返回脱敏结果；临时目录与会话记录在结束时清理。 */
export async function runSingleProbe({ prompt, model, effort, codexHome, timeoutMs = 600000, respectUserConfig = false, redactOpts }) {
  const workDir = mkdtempSync(path.join(os.tmpdir(), "ai-model-check-probe-"));
  try {
    const res = await invokeCodex({
      args: isolatedExecArgs({ model, effort, workDir, respectUserConfig }),
      promptText: prompt,
      cwd: workDir,
      codexHome,
      timeoutMs,
    });
    const parsed = parseExecJsonl(res.stdout, redactOpts);
    const rollout = parsed.threadId && listRolloutFiles(codexHome).find((f) => path.basename(f).includes(parsed.threadId));
    if (rollout) {
      try {
        unlinkSync(rollout);
      } catch {
        // 会话记录可能已被 --ephemeral 跳过
      }
    }
    let error = null;
    if (res.timedOut) error = `超时 ${Math.round(timeoutMs / 1000)}s`;
    else if (res.code !== 0 || !parsed.usage) error = redactExcerpt(parsed.errors.join("; ") || res.stderr.trim() || `退出码 ${res.code}`, 300, redactOpts);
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
