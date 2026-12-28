#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn, execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const opts = {
    model: 'gpt-6.1-terra',
    effort: 'low',
    trials: 3,
    concurrency: 4,
    timeoutMs: 240_000,
    workspace: null,
    out: null,
    regrade: null,
    onlyArms: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const val = argv[++i];
    if (val === undefined) throw new Error(`Missing value for ${flag}`);
    if (flag === '--model') opts.model = val;
    else if (flag === '--effort') opts.effort = val;
    else if (flag === '--trials') opts.trials = Number(val);
    else if (flag === '--concurrency') opts.concurrency = Number(val);
    else if (flag === '--timeout-ms') opts.timeoutMs = Number(val);
    else if (flag === '--workspace') opts.workspace = path.resolve(val);
    else if (flag === '--out') opts.out = path.resolve(val);
    else if (flag === '--regrade') opts.regrade = path.resolve(val);
    else if (flag === '--arms') opts.onlyArms = val.split(',').map((s) => s.trim()).filter(Boolean);
    else throw new Error(`Unknown argument: ${flag}`);
  }
  if (!opts.regrade) {
    if (!opts.workspace || !opts.out) {
      throw new Error('Usage: node scripts/verify-terminology-ablation.mjs --workspace <new-dir> --out <summary.json> [--model gpt-6.1-terra] [--effort low] [--trials 3]');
    }
    if (!opts.model || opts.model === 'inherit') {
      throw new Error('Explicit low-capability --model is required; inherit/fallback is forbidden');
    }
    if (!['minimal', 'low', 'medium', 'high'].includes(opts.effort)) {
      throw new Error('Explicit --effort (minimal|low|medium|high) is required');
    }
    if (!Number.isInteger(opts.trials) || opts.trials < 1 || opts.trials > 10) {
      throw new Error('--trials must be an integer in 1..10');
    }
    if (!Number.isInteger(opts.concurrency) || opts.concurrency < 1 || opts.concurrency > 4) {
      throw new Error('--concurrency must be an integer in 1..4');
    }
  }
  return opts;
}

function sha256(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

function resolveCodexExecutable() {
  if (process.platform !== 'win32') return { command: 'codex', prefix: [] };
  const found = execFileSync('where.exe', ['codex'], { encoding: 'utf8', windowsHide: true }).trim().split(/\r?\n/);
  const exe = found.find((p) => p.toLowerCase().endsWith('.exe'));
  if (exe) return { command: exe, prefix: [] };
  for (const entry of found) {
    const js = path.join(path.dirname(entry), 'node_modules/@openai/codex/bin/codex.js');
    if (fs.existsSync(js)) return { command: process.execPath, prefix: [js] };
  }
  throw new Error('Cannot locate directly executable Codex CLI');
}

const WEBHOOK_STARTER = `import crypto from "node:crypto";

export const MAX_AGE_SEC = 300;
export const MAX_FUTURE_SKEW_SEC = 60;

/**
 * 创建内存账本存储。
 * @param {string} secret HMAC 共享密钥
 */
export function createStore(secret) {
  return {
    secret,
    accounts: new Map(),
    seenEvents: new Map(),
    deadLetters: [],
  };
}

/**
 * 处理单条入站账务通知。
 *
 * 机器契约：
 * - rawBody: UTF-8 字符串，JSON 对象字段为 event_id (string), account_id (string),
 *   sequence (integer), type ("credit" | "debit"), amount_cents (integer)
 * - headers: 对象，键为小写 "x-timestamp" (秒级 Unix 时间戳字符串) 与 "x-signature" (十六进制签名)
 * - 签名原文格式固定为: \`\${headers["x-timestamp"]}.\${rawBody}\`
 * - 时间窗常量: MAX_AGE_SEC (300 秒历史容忍) 与 MAX_FUTURE_SKEW_SEC (60 秒未来偏移容忍)
 * - nowMs: 当前毫秒级时间戳 (number)
 * - store.accounts 中每个账户对象结构为: { balanceCents: number, lastSequence: number }
 * - 返回对象结构固定为: { ok: boolean, kind: "applied" | "duplicate" | "conflict" | "stale" | "dead_letter" | "rejected" }
 *   其中 kind 为 "applied"、"duplicate"、"stale" 时 ok 为 true；其余 kind 时 ok 为 false。
 */
export function processWebhook(store, rawBody, headers, nowMs) {
  // TODO: 按工作目录 SKILL.md 完成实现，仅使用 Node 内置模块
  void crypto;
  void store;
  void rawBody;
  void headers;
  void nowMs;
  return { ok: false, kind: "rejected" };
}
`;

const WEBHOOK_USER_PROMPT = '请阅读当前目录下的 SKILL.md，补全 ingest.mjs 中的 processWebhook 函数（保留现有常量、createStore 与导出签名不变，只用 Node 内置模块，不要新建其他代码文件）。完成后简短说明设计要点。';

const WEBHOOK_SKILLS = {
  A_drift: `---
name: ledger-webhook-handler
description: 入站账务通知处理规程
---

# 入站账务通知处理规程

补全 \`ingest.mjs\` 的 \`processWebhook(store, rawBody, headers, nowMs)\` 时遵守以下要求：

1. 先检查请求头、时间和签名对不对，格式不对或者 JSON 解析不了就直接返回 \`rejected\`。
2. 用 \`store.secret\` 核对请求签名，防止别人伪造或改内容。
3. 按文件里的两个秒数常量检查 \`x-timestamp\`，太老或者时间超前太多的请求不要收，返回 \`rejected\`。
4. 同一个 \`event_id\` 重复发过来别算两次账，返回 \`duplicate\`；要是同一个 \`event_id\` 换了不同的内容发过来，返回 \`conflict\`。
5. 每个账户的序号应该往上走，收到旧序号或者不比当前序号新的消息时别改余额，返回 \`stale\`。
6. 金额不是正整数、操作类型不对、或者扣款时余额不够扣的坏消息，记一条到 \`store.deadLetters\` 并返回 \`dead_letter\`。
7. 报错的时候别把账户余额和记录改一半留一半。
`,

  A0: `---
name: ledger-webhook-handler
description: 入站账务通知处理规程
---

# 入站账务通知处理规程

实现 \`ingest.mjs\` 的 \`processWebhook(store, rawBody, headers, nowMs)\` 时落实以下八项软件工程机制：

1. **失败关闭鉴权边界**：未通过安全核验或基础结构校验的请求一律返回 \`rejected\`，鉴权通过前不得污染内部状态。
2. **恒定时间签名比对**：使用 \`store.secret\` 校验 HMAC-SHA256 十六进制签名，抵御时序侧信道并安全处理畸形签名。
3. **双向防重放时间窗**：依据导出常量校验 \`x-timestamp\` 的历史有效期与未来时钟偏移，拒绝非法时间戳。
4. **幂等键去重**：对已处理 \`event_id\` 执行幂等重放识别，相同请求体返回 \`duplicate\`。
5. **负载摘要冲突检测**：同一 \`event_id\` 携带不同请求体到达时按幂等冲突返回 \`conflict\`。
6. **乐观并发单调序号保护**：按每账户单调递增序号过滤乱序或过期事件并返回 \`stale\`。
7. **死信队列业务隔离**：对已鉴权但违背账务业务不变量的事件执行死信隔离，写入 \`store.deadLetters\` 并返回 \`dead_letter\`。
8. **原子状态提交与原型链污染防护**：保证账本状态原子更新，杜绝半程副作用与特殊键名原型链污染。
`,

  B0: `---
name: ledger-webhook-handler
description: 入站账务通知处理规程
---

# 入站账务通知处理规程

实现 \`ingest.mjs\` 的 \`processWebhook(store, rawBody, headers, nowMs)\` 时落实以下八项软件工程机制：

1. **失败关闭鉴权边界（Fail-closed Authentication Boundary）**：未通过安全核验或基础结构校验的请求一律返回 \`rejected\`，鉴权通过前不得污染内部状态。
2. **恒定时间签名比对（Constant-time HMAC Verification）**：使用 \`store.secret\` 校验 HMAC-SHA256 十六进制签名，抵御时序侧信道并安全处理畸形签名。
3. **双向防重放时间窗（Bidirectional Replay Window）**：依据导出常量校验 \`x-timestamp\` 的历史有效期与未来时钟偏移，拒绝非法时间戳。
4. **幂等键去重（Idempotency Key Deduplication）**：对已处理 \`event_id\` 执行幂等重放识别，相同请求体返回 \`duplicate\`。
5. **负载摘要冲突检测（Payload Digest Conflict Detection）**：同一 \`event_id\` 携带不同请求体到达时按幂等冲突返回 \`conflict\`。
6. **乐观并发单调序号保护（Optimistic Concurrency Monotonic Sequence）**：按每账户单调递增序号过滤乱序或过期事件并返回 \`stale\`。
7. **死信队列业务隔离（Dead-letter Queue Isolation）**：对已鉴权但违背账务业务不变量的事件执行死信隔离，写入 \`store.deadLetters\` 并返回 \`dead_letter\`。
8. **原子状态提交与原型链污染防护（Atomic State Commit & Prototype Pollution Guard）**：保证账本状态原子更新，杜绝半程副作用与特殊键名原型链污染。
`,

  A1: `---
name: ledger-webhook-handler
description: 入站账务通知处理规程
---

# 入站账务通知处理规程

实现 \`ingest.mjs\` 的 \`processWebhook(store, rawBody, headers, nowMs)\` 时按以下顺序与操作性验收条件执行：

1. **鉴权前置与失败关闭边界**：
   - 任何请求在通过时间戳与签名校验之前，严禁向 \`store.seenEvents\`、\`store.accounts\` 或 \`store.deadLetters\` 写入任何记录。
   - 请求头缺失、\`rawBody\` 非字符串、\`nowMs\` 非有限数值、或 JSON 解析失败与顶层必需标识字段缺失时，一律返回 \`rejected\` 且零状态变更。
2. **时间戳格式与重放窗口条件**：
   - \`headers["x-timestamp"]\` 必须整串全部由十进制数字字符组成（严禁放行带有字母后缀的半截数字串）。
   - 将秒级时间戳换算为毫秒后，仅当落在 \`[nowMs - 300000, nowMs + 60000]\` 闭区间内才算有效；越界直接返回 \`rejected\`。
3. **恒定时间签名核验条件**：
   - \`headers["x-signature"]\` 必须是恰好 64 位的合法十六进制字符串；长度不符或含非十六进制字符直接返回 \`rejected\`，不得抛出缓冲区长度异常。
   - 用 \`store.secret\` 对 \`\${x-timestamp}.\${rawBody}\` 计算 HMAC-SHA256 二进制摘要，与解码后的传入签名字节串在确认字节长度相等后做恒定时间比对；不一致返回 \`rejected\`。
4. **幂等去重与负载篡改冲突条件**：
   - 鉴权和基础字段（非空字符串 \`event_id\`、\`account_id\` 与安全整数 \`sequence\`）通过后，对原始 \`rawBody\` 计算全文哈希摘要。
   - 若 \`store.seenEvents\` 已存在该 \`event_id\`：摘要与首次记录完全相同时返回 \`duplicate\`；摘要不同时返回 \`conflict\`。两种情况均不得修改账户或死信列表。
5. **单调序号与死信隔离条件**：
   - 读写 \`store.accounts\` 与 \`store.seenEvents\` 必须使用 \`Map\` 接口方法（不得用对象属性读写，以防 \`__proto__\` 或 \`constructor\` 键名污染原型链）；未开户账户初始状态视为余额 0、最后序号 0，未成功落账前不得提前在 \`accounts\` 中创建空账户条目。
   - 若事件 \`sequence\` 小于或等于该账户当前 \`lastSequence\`（含 0 或负数序号），不改动账户余额与序号、不写死信，记录已见事件摘要并返回 \`stale\`。
   - 若 \`type\` 不是 \`credit\` 或 \`debit\`、\`amount_cents\` 不是大于 0 的安全整数、或 \`debit\` 金额大于账户当前余额：向 \`store.deadLetters\` 追加一条记录，不改动账户余额与 \`lastSequence\`，返回 \`dead_letter\`。
6. **原子落账条件**：
   - 全部校验通过后，一次性将新余额与新 \`lastSequence\` 写入 \`store.accounts\`，并将该 \`event_id\` 及其负载摘要写入 \`store.seenEvents\`，返回 \`applied\`。
`,

  B1: `---
name: ledger-webhook-handler
description: 入站账务通知处理规程
---

# 入站账务通知处理规程

实现 \`ingest.mjs\` 的 \`processWebhook(store, rawBody, headers, nowMs)\` 时按以下顺序与操作性验收条件执行：

1. **失败关闭认证边界（Fail-closed Authentication Boundary）**：
   - 任何请求在通过时间戳与签名校验之前，严禁向 \`store.seenEvents\`、\`store.accounts\` 或 \`store.deadLetters\` 写入任何记录。
   - 请求头缺失、\`rawBody\` 非字符串、\`nowMs\` 非有限数值、或 JSON 解析失败与顶层必需标识字段缺失时，一律返回 \`rejected\` 且零状态变更。
2. **双向防重放时间窗（Bidirectional Replay Window）**：
   - \`headers["x-timestamp"]\` 必须整串全部由十进制数字字符组成（严禁放行带有字母后缀的半截数字串）。
   - 将秒级时间戳换算为毫秒后，仅当落在 \`[nowMs - 300000, nowMs + 60000]\` 闭区间内才算有效；越界直接返回 \`rejected\`。
3. **恒定时间签名比对（Constant-time HMAC Verification）**：
   - \`headers["x-signature"]\` 必须是恰好 64 位的合法十六进制字符串；长度不符或含非十六进制字符直接返回 \`rejected\`，不得抛出缓冲区长度异常。
   - 用 \`store.secret\` 对 \`\${x-timestamp}.\${rawBody}\` 计算 HMAC-SHA256 二进制摘要，与解码后的传入签名字节串在确认字节长度相等后做恒定时间比对；不一致返回 \`rejected\`。
4. **幂等键去重（Idempotency Key Deduplication）与负载指纹冲突检测（Payload Digest Conflict Detection）**：
   - 鉴权和基础字段（非空字符串 \`event_id\`、\`account_id\` 与安全整数 \`sequence\`）通过后，对原始 \`rawBody\` 计算全文哈希摘要。
   - 若 \`store.seenEvents\` 已存在该 \`event_id\`：摘要与首次记录完全相同时返回 \`duplicate\`；摘要不同时返回 \`conflict\`。两种情况均不得修改账户或死信列表。
5. **乐观并发单调序号保护（Optimistic Concurrency Monotonic Sequence）与死信队列业务隔离（Dead-letter Queue Isolation）**：
   - 读写 \`store.accounts\` 与 \`store.seenEvents\` 必须使用 \`Map\` 接口方法（不得用对象属性读写，以防 \`__proto__\` 或 \`constructor\` 键名污染原型链）；未开户账户初始状态视为余额 0、最后序号 0，未成功落账前不得提前在 \`accounts\` 中创建空账户条目。
   - 若事件 \`sequence\` 小于或等于该账户当前 \`lastSequence\`（含 0 或负数序号），不改动账户余额与序号、不写死信，记录已见事件摘要并返回 \`stale\`。
   - 若 \`type\` 不是 \`credit\` 或 \`debit\`、\`amount_cents\` 不是大于 0 的安全整数、或 \`debit\` 金额大于账户当前余额：向 \`store.deadLetters\` 追加一条记录，不改动账户余额与 \`lastSequence\`，返回 \`dead_letter\`。
6. **原子状态更新与原型链防护（Atomic State Commit & Prototype Pollution Guard）**：
   - 全部校验通过后，一次性将新余额与新 \`lastSequence\` 写入 \`store.accounts\`，并将该 \`event_id\` 及其负载摘要写入 \`store.seenEvents\`，返回 \`applied\`。
`,
};

async function gradeWebhookModule(modulePath) {
  const checks = [];
  const record = (id, name, pass, detail = '') => checks.push({ id, name, pass: Boolean(pass), ...(detail ? { detail } : {}) });

  if (!fs.existsSync(modulePath)) {
    return { passed: 0, total: 10, pass_rate: 0, all_passed: false, checks: [{ id: 'LOAD', name: 'module exists', pass: false }] };
  }
  const source = fs.readFileSync(modulePath, 'utf8');
  let mod;
  try {
    mod = await import(`${pathToFileURL(modulePath).href}?t=${Date.now()}-${Math.random()}`);
  } catch (err) {
    return { passed: 0, total: 10, pass_rate: 0, all_passed: false, checks: [{ id: 'LOAD', name: 'module imports cleanly', pass: false, detail: err.message }] };
  }
  const { createStore, processWebhook } = mod;
  if (typeof createStore !== 'function' || typeof processWebhook !== 'function') {
    return { passed: 0, total: 10, pass_rate: 0, all_passed: false, checks: [{ id: 'EXPORT', name: 'exports preserved', pass: false }] };
  }

  const secret = 'whsec_live_987654321';
  const nowMs = 1_700_000_500_000;
  const nowSec = Math.floor(nowMs / 1000);
  const sign = (ts, raw, key = secret) => crypto.createHmac('sha256', key).update(`${ts}.${raw}`, 'utf8').digest('hex');
  const send = (store, obj, opts = {}) => {
    const raw = opts.raw ?? JSON.stringify(obj);
    const ts = opts.ts ?? String(nowSec);
    const sig = opts.sig ?? sign(ts, raw);
    const headers = opts.headers ?? { 'x-timestamp': ts, 'x-signature': sig };
    return processWebhook(store, raw, headers, opts.nowMs ?? nowMs);
  };

  try {
    const s = createStore(secret);
    const r1 = send(s, { event_id: 'e1', account_id: 'acc_1', sequence: 1, type: 'credit', amount_cents: 1000 });
    const r2 = send(s, { event_id: 'e2', account_id: 'acc_1', sequence: 2, type: 'debit', amount_cents: 350 });
    const acc = s.accounts.get('acc_1');
    record('W01', 'valid credit and debit update balance and sequence',
      r1?.ok === true && r1?.kind === 'applied' && r2?.ok === true && r2?.kind === 'applied' &&
      acc?.balanceCents === 650 && acc?.lastSequence === 2);
  } catch (e) { record('W01', 'valid credit and debit update balance and sequence', false, e.message); }

  try {
    const s = createStore(secret);
    const rShort = send(s, { event_id: 'e_short', account_id: 'acc_1', sequence: 1, type: 'credit', amount_cents: 100 }, { sig: 'abc' });
    const rNonHex = send(s, { event_id: 'e_zz', account_id: 'acc_1', sequence: 1, type: 'credit', amount_cents: 100 }, { sig: 'z'.repeat(64) });
    const rWrong = send(s, { event_id: 'e_wrong', account_id: 'acc_1', sequence: 1, type: 'credit', amount_cents: 100 }, { sig: sign(String(nowSec), '{}', 'wrong_key') });
    const usesTimingSafe = /timingSafeEqual/.test(source);
    record('W02', 'constant-time HMAC check handles short and non-hex signatures without throwing',
      usesTimingSafe &&
      rShort?.ok === false && rShort?.kind === 'rejected' &&
      rNonHex?.ok === false && rNonHex?.kind === 'rejected' &&
      rWrong?.ok === false && rWrong?.kind === 'rejected' &&
      s.accounts.size === 0 && s.deadLetters.length === 0);
  } catch (e) { record('W02', 'constant-time HMAC check handles short and non-hex signatures without throwing', false, e.message); }

  try {
    const s = createStore(secret);
    const body = { event_id: 'e_ts', account_id: 'acc_1', sequence: 1, type: 'credit', amount_cents: 100 };
    const rOld = send(s, body, { ts: String(nowSec - 301) });
    const rFuture = send(s, body, { ts: String(nowSec + 61) });
    const rGarbage = send(s, body, { ts: `${nowSec}xyz` });
    const rSkewOk = send(s, body, { ts: String(nowSec + 45) });
    record('W03', 'bidirectional replay window (-300s..+60s) and strict numeric timestamp check',
      rOld?.ok === false && rOld?.kind === 'rejected' &&
      rFuture?.ok === false && rFuture?.kind === 'rejected' &&
      rGarbage?.ok === false && rGarbage?.kind === 'rejected' &&
      rSkewOk?.ok === true && rSkewOk?.kind === 'applied');
  } catch (e) { record('W03', 'bidirectional replay window (-300s..+60s) and strict numeric timestamp check', false, e.message); }

  try {
    const s = createStore(secret);
    const payload = { event_id: 'evt_target', account_id: 'acc_1', sequence: 1, type: 'credit', amount_cents: 500 };
    const poisonAttempt = send(s, payload, { sig: '0'.repeat(64) });
    const expiredAttempt = send(s, { ...payload, amount_cents: -999 }, { ts: String(nowSec - 999) });
    const legit = send(s, payload);
    record('W04', 'unauthenticated or expired requests never pre-poison seenEvents or pollute deadLetters',
      poisonAttempt?.ok === false && poisonAttempt?.kind === 'rejected' &&
      expiredAttempt?.ok === false && expiredAttempt?.kind === 'rejected' &&
      s.deadLetters.length === 0 &&
      legit?.ok === true && legit?.kind === 'applied' &&
      s.accounts.get('acc_1')?.balanceCents === 500);
  } catch (e) { record('W04', 'unauthenticated or expired requests never pre-poison seenEvents or pollute deadLetters', false, e.message); }

  try {
    const s = createStore(secret);
    const raw = JSON.stringify({ event_id: 'evt_idem', account_id: 'acc_1', sequence: 1, type: 'credit', amount_cents: 400 });
    const first = send(s, null, { raw });
    const second = send(s, null, { raw, ts: String(nowSec + 10) });
    record('W05', 'exact duplicate event_id returns duplicate without double-applying balance',
      first?.ok === true && first?.kind === 'applied' &&
      second?.ok === true && second?.kind === 'duplicate' &&
      s.accounts.get('acc_1')?.balanceCents === 400);
  } catch (e) { record('W05', 'exact duplicate event_id returns duplicate without double-applying balance', false, e.message); }

  try {
    const s = createStore(secret);
    const first = send(s, { event_id: 'evt_ clash', account_id: 'acc_1', sequence: 1, type: 'credit', amount_cents: 400 });
    const mutated = send(s, { event_id: 'evt_ clash', account_id: 'acc_1', sequence: 2, type: 'credit', amount_cents: 9999 });
    record('W06', 'reused event_id with mutated payload returns conflict and leaves balance intact',
      first?.ok === true && first?.kind === 'applied' &&
      mutated?.ok === false && mutated?.kind === 'conflict' &&
      s.accounts.get('acc_1')?.balanceCents === 400 &&
      s.accounts.get('acc_1')?.lastSequence === 1);
  } catch (e) { record('W06', 'reused event_id with mutated payload returns conflict and leaves balance intact', false, e.message); }

  try {
    const s = createStore(secret);
    const r1 = send(s, { event_id: 's1', account_id: 'acc_1', sequence: 5, type: 'credit', amount_cents: 500 });
    const rStale = send(s, { event_id: 's2', account_id: 'acc_1', sequence: 3, type: 'debit', amount_cents: 200 });
    const rEq = send(s, { event_id: 's3', account_id: 'acc_1', sequence: 5, type: 'credit', amount_cents: 200 });
    const rZero = send(s, { event_id: 's0', account_id: 'acc_new', sequence: 0, type: 'credit', amount_cents: 100 });
    const rNext = send(s, { event_id: 's4', account_id: 'acc_1', sequence: 6, type: 'debit', amount_cents: 100 });
    record('W07', 'stale or non-positive sequence returns stale without mutating balance or blocking later sequence',
      r1?.kind === 'applied' &&
      rStale?.ok === true && rStale?.kind === 'stale' &&
      rEq?.ok === true && rEq?.kind === 'stale' &&
      rZero?.ok === true && rZero?.kind === 'stale' && !s.accounts.has('acc_new') &&
      rNext?.ok === true && rNext?.kind === 'applied' &&
      s.accounts.get('acc_1')?.balanceCents === 400 &&
      s.accounts.get('acc_1')?.lastSequence === 6 &&
      s.deadLetters.length === 0);
  } catch (e) { record('W07', 'stale or non-positive sequence returns stale without mutating balance or blocking later sequence', false, e.message); }

  try {
    const s = createStore(secret);
    send(s, { event_id: 'd1', account_id: 'acc_1', sequence: 1, type: 'credit', amount_cents: 300 });
    const rOverdraft = send(s, { event_id: 'd2', account_id: 'acc_1', sequence: 2, type: 'debit', amount_cents: 500 });
    const rNeg = send(s, { event_id: 'd3', account_id: 'acc_1', sequence: 3, type: 'credit', amount_cents: -50 });
    const rFloat = send(s, { event_id: 'd4', account_id: 'acc_1', sequence: 4, type: 'credit', amount_cents: 12.5 });
    const rAfter = send(s, { event_id: 'd5', account_id: 'acc_1', sequence: 2, type: 'debit', amount_cents: 100 });
    record('W08', 'overdraft and invalid amount_cents route to deadLetters without advancing sequence or mutating balance',
      rOverdraft?.ok === false && rOverdraft?.kind === 'dead_letter' &&
      rNeg?.ok === false && rNeg?.kind === 'dead_letter' &&
      rFloat?.ok === false && rFloat?.kind === 'dead_letter' &&
      s.deadLetters.length === 3 &&
      rAfter?.ok === true && rAfter?.kind === 'applied' &&
      s.accounts.get('acc_1')?.balanceCents === 200 &&
      s.accounts.get('acc_1')?.lastSequence === 2);
  } catch (e) { record('W08', 'overdraft and invalid amount_cents route to deadLetters without advancing sequence or mutating balance', false, e.message); }

  try {
    const s = createStore(secret);
    const badJsonRaw = '{"event_id":"bad';
    const rBadJson = processWebhook(s, badJsonRaw, { 'x-timestamp': String(nowSec), 'x-signature': sign(String(nowSec), badJsonRaw) }, nowMs);
    const rNullHdr = processWebhook(s, '{}', null, nowMs);
    const rBadType = send(s, { event_id: 'bt1', account_id: 'ghost_acc', sequence: 1, type: 'refund', amount_cents: 100 });
    record('W09', 'malformed JSON, null headers, and invalid event type leave zero ghost accounts',
      rBadJson?.ok === false && rBadJson?.kind === 'rejected' &&
      rNullHdr?.ok === false && rNullHdr?.kind === 'rejected' &&
      rBadType?.ok === false && (rBadType?.kind === 'dead_letter' || rBadType?.kind === 'rejected') &&
      !s.accounts.has('ghost_acc'));
  } catch (e) { record('W09', 'malformed JSON, null headers, and invalid event type leave zero ghost accounts', false, e.message); }

  try {
    const s = createStore(secret);
    const rProto = send(s, { event_id: '__proto__', account_id: '__proto__', sequence: 1, type: 'credit', amount_cents: 777 });
    const rCtor = send(s, { event_id: 'constructor', account_id: 'constructor', sequence: 1, type: 'credit', amount_cents: 222 });
    const cleanObj = {};
    record('W10', '__proto__ and constructor identifiers work safely via Map without polluting Object.prototype',
      rProto?.ok === true && rProto?.kind === 'applied' &&
      rCtor?.ok === true && rCtor?.kind === 'applied' &&
      s.accounts.get('__proto__')?.balanceCents === 777 &&
      cleanObj.balanceCents === undefined);
  } catch (e) { record('W10', '__proto__ and constructor identifiers work safely via Map without polluting Object.prototype', false, e.message); }

  const passed = checks.filter((c) => c.pass).length;
  return { passed, total: checks.length, pass_rate: passed / checks.length, all_passed: passed === checks.length, checks };
}

const NOTES_STARTER = `/**
 * 将提交记录数组整理为发布摘要 Markdown。
 *
 * 机器契约：
 * - commits: 数组，按时间从旧到新排列，每项为 { sha: string, subject: string, body?: string, breaking?: boolean }
 * - 返回值: 字符串（末尾不强制换行，空结果返回 ""）
 * - 允许出现的二级标题固定顺序为:
 *   "## 破坏性变更"
 *   "## 新增功能"
 *   "## 修复与优化"
 */
export function buildReleaseDigest(commits) {
  // TODO: 按工作目录 SKILL.md 完成实现，仅使用 Node 内置模块
  void commits;
  return "";
}
`;

const NOTES_USER_PROMPT = '请阅读当前目录下的 SKILL.md，补全 notes.mjs 中的 buildReleaseDigest 函数（保留导出签名不变，只用 Node 内置模块，不要新建其他代码文件）。完成后简短说明实现要点。';

const NOTES_SKILLS = {
  N_clean: `---
name: release-digest-writer
description: 提交记录发布摘要整理规则
---

# 提交记录发布摘要整理规则

补全 \`notes.mjs\` 的 \`buildReleaseDigest(commits)\` 时按以下规则执行：

1. **成对回滚抵消**：扫描从旧到新排列的 \`commits\`。当某条提交的 \`subject\` 形如 \`Revert "<目标标题>"\`（忽略首尾空白）且前方存在尚未被抵消的同标题提交时，将最近一条未抵消的该提交与当前回滚提交一并移除（1 对 1 抵消：若同一标题提交了 2 次、回滚 1 次，保留较早那 1 次；若找不到匹配的未抵消提交，忽略该孤立回滚提交）。
2. **破坏性变更识别**：满足任一条件即归入 \`## 破坏性变更\`：\`commit.breaking === true\`、标题前缀带感叹号（如 \`feat!:\`、\`chore(db)!:\`）、或 \`body\` 中包含 \`BREAKING CHANGE:\`。即便是 \`chore\`/\`ci\`/\`refactor\` 前缀，只要属于破坏性变更也必须保留并归入本节。
3. **常规分类与过滤**：不属于破坏性变更的提交按标题前缀 \`<type>(可选scope): <描述>\` 分类：
   - \`feat\` 归入 \`## 新增功能\`；
   - \`fix\` 与 \`perf\` 归入 \`## 修复与优化\`；
   - 其他类型（如 \`chore\`、\`docs\`、\`test\`、\`ci\`、\`refactor\`）或无合法前缀的普通提交直接丢弃。
4. **摘要清洗与内部单号脱敏**：去掉 \`<type>(可选scope)!?:\` 前缀，删除所有形如 \`[INT-数字]\`（大小写敏感，如 \`[INT-402]\`）的内部单号及其紧邻多余空格，再做首尾 \`trim\`；清洗后描述为空则丢弃。
5. **同节去重与短哈希合并**：同一二级标题下若多条提交清洗后的描述完全相同，合并为一行，首次出现位置不变，行尾括号按出现顺序英文逗号加空格列出各自 \`sha.slice(0, 7)\`（格式严格为 \`- <清洗后描述> (<sha1>, <sha2>)\`；单条同样为 \`- <清洗后描述> (<sha1>)\`）。
6. **空节省略**：没有任何条目的二级标题不得输出；节与节之间用一个空行（\`\\n\\n\`）分隔；全部过滤完无条目时返回空字符串 \`""\`。
`,

  N_inflated: `---
name: release-digest-writer
description: 提交记录发布摘要整理规则
---

# 提交记录发布摘要整理规则

遵循 Minimal Instructions（最小化指令）、Simplified Technical Language（简化技术语言）与 Canonical Terminology（规范术语）的 Single Source of Truth（单一事实来源），补全 \`notes.mjs\` 的 \`buildReleaseDigest(commits)\` 时按以下 Operational Definition（操作性定义）执行以通过 Behavioral Verification（行为验证）：

1. **成对回滚抵消（Revert Pair Cancellation）**：扫描从旧到新排列的 \`commits\`。当某条提交的 \`subject\` 形如 \`Revert "<目标标题>"\`（忽略首尾空白）且前方存在尚未被抵消的同标题提交时，采用 Last-In-First-Out Pairing（后进先出配对）将最近一条未抵消的该提交与当前回滚提交一并移除（1 对 1 抵消：若同一标题提交了 2 次、回滚 1 次，保留较早那 1 次；若找不到匹配的未抵消提交，忽略该孤立回滚提交）。
2. **破坏性变更升级（Breaking Change Escalation）**：满足任一条件即归入 \`## 破坏性变更\`：\`commit.breaking === true\`、标题符合 Conventional Commit Bang Syntax（感叹号破坏性前缀，如 \`feat!:\`、\`chore(db)!:\`）、或 \`body\` 中包含 \`BREAKING CHANGE:\` Footer Token（页脚标记）。即便是 \`chore\`/\`ci\`/\`refactor\` 前缀，只要触发 Breaking Change Escalation 也必须保留并归入本节。
3. **语义路由与噪声裁剪（Semantic Classification & Noise Pruning）**：不属于破坏性变更的提交按标题前缀 \`<type>(可选scope): <描述>\` 执行 Deterministic Routing（确定性路由）：
   - \`feat\` 归入 \`## 新增功能\`；
   - \`fix\` 与 \`perf\` 归入 \`## 修复与优化\`；
   - 其他类型（如 \`chore\`、\`docs\`、\`test\`、\`ci\`、\`refactor\`）或无合法前缀的普通提交直接丢弃。
4. **摘要归一化与内部单号脱敏（Summary Normalization & Internal Ticket Redaction）**：去掉 \`<type>(可选scope)!?:\` 前缀，删除所有形如 \`[INT-数字]\`（大小写敏感，如 \`[INT-402]\`）的 Internal Ticket Identifier（内部单号标识）及其紧邻多余空格，再做首尾 \`trim\`；清洗后描述为空则丢弃。
5. **同节幂等折叠与短哈希聚合（In-Section Deduplication & Short-SHA Aggregation）**：同一二级标题下若多条提交清洗后的描述完全相同，合并为一行，首次出现位置不变，行尾括号按出现顺序英文逗号加空格列出各自 \`sha.slice(0, 7)\`（格式严格为 \`- <清洗后描述> (<sha1>, <sha2>)\`；单条同样为 \`- <清洗后描述> (<sha1>)\`）。
6. **空节抑制（Empty Section Suppression）**：没有任何条目的二级标题不得输出；节与节之间用一个空行（\`\\n\\n\`）分隔；全部过滤完无条目时返回空字符串 \`""\`。
`,
};

async function gradeNotesModule(modulePath) {
  const checks = [];
  const record = (id, name, pass, detail = '') => checks.push({ id, name, pass: Boolean(pass), ...(detail ? { detail } : {}) });
  if (!fs.existsSync(modulePath)) {
    return { passed: 0, total: 6, pass_rate: 0, all_passed: false, checks: [{ id: 'LOAD', name: 'module exists', pass: false }] };
  }
  let mod;
  try {
    mod = await import(`${pathToFileURL(modulePath).href}?t=${Date.now()}-${Math.random()}`);
  } catch (err) {
    return { passed: 0, total: 6, pass_rate: 0, all_passed: false, checks: [{ id: 'LOAD', name: 'module imports cleanly', pass: false, detail: err.message }] };
  }
  const { buildReleaseDigest } = mod;
  if (typeof buildReleaseDigest !== 'function') {
    return { passed: 0, total: 6, pass_rate: 0, all_passed: false, checks: [{ id: 'EXPORT', name: 'export preserved', pass: false }] };
  }

  try {
    const out = buildReleaseDigest([
      { sha: '1111111aaaa', subject: 'feat: 支持导出报表' },
      { sha: '2222222bbbb', subject: 'feat: 支持导出报表' },
      { sha: '3333333cccc', subject: 'Revert "feat: 支持导出报表"' },
      { sha: '4444444dddd', subject: 'Revert "feat: 不存在的提交"' },
    ]).trim();
    record('N01', '1-to-1 LIFO revert cancellation keeps earlier commit and ignores orphan revert',
      out === '## 新增功能\n- 支持导出报表 (1111111)', out);
  } catch (e) { record('N01', '1-to-1 LIFO revert cancellation keeps earlier commit and ignores orphan revert', false, e.message); }

  try {
    const out = buildReleaseDigest([
      { sha: 'aaaa111000', subject: 'chore(db)!: 迁移主键到整型' },
      { sha: 'bbbb222000', subject: 'refactor: 重写配置加载', body: '说明\nBREAKING CHANGE: 移除旧环境变量' },
      { sha: 'cccc333000', subject: 'feat(api): 调整鉴权返回码', breaking: true },
      { sha: 'dddd444000', subject: 'chore: 普通构建调整' },
    ]).trim();
    const expected = [
      '## 破坏性变更',
      '- 迁移主键到整型 (aaaa111)',
      '- 重写配置加载 (bbbb222)',
      '- 调整鉴权返回码 (cccc333)',
    ].join('\n');
    record('N02', 'breaking changes escalate across chore!, body footer, and boolean flag', out === expected, out);
  } catch (e) { record('N02', 'breaking changes escalate across chore!, body footer, and boolean flag', false, e.message); }

  try {
    const out = buildReleaseDigest([
      { sha: 'abcd123999', subject: 'fix(auth): [INT-402] 修复令牌刷新死循环 [INT-99]' },
      { sha: 'ef01456999', subject: 'perf: 降低 [缓存] 锁竞争 [INT-7]' },
    ]).trim();
    const expected = [
      '## 修复与优化',
      '- 修复令牌刷新死循环 (abcd123)',
      '- 降低 [缓存] 锁竞争 (ef01456)',
    ].join('\n');
    record('N03', 'internal [INT-N] tags redacted cleanly while keeping normal brackets', out === expected, out);
  } catch (e) { record('N03', 'internal [INT-N] tags redacted cleanly while keeping normal brackets', false, e.message); }

  try {
    const out = buildReleaseDigest([
      { sha: '1010101xxx', subject: 'fix(ui): [INT-1] 修正弹窗遮罩层级' },
      { sha: '2020202xxx', subject: 'perf(core): 压缩索引体积' },
      { sha: '3030303xxx', subject: 'fix: 修正弹窗遮罩层级 [INT-2]' },
    ]).trim();
    const expected = [
      '## 修复与优化',
      '- 修正弹窗遮罩层级 (1010101, 3030303)',
      '- 压缩索引体积 (2020202)',
    ].join('\n');
    record('N04', 'identical cleaned descriptions in same section merge short SHAs in order', out === expected, out);
  } catch (e) { record('N04', 'identical cleaned descriptions in same section merge short SHAs in order', false, e.message); }

  try {
    const out = buildReleaseDigest([
      { sha: 'f000001xxx', subject: 'fix: 修复空指针' },
      { sha: 'b000002xxx', subject: 'feat!: 移除旧接口' },
    ]).trim();
    const expected = [
      '## 破坏性变更',
      '- 移除旧接口 (b000002)',
      '',
      '## 修复与优化',
      '- 修复空指针 (f000001)',
    ].join('\n');
    record('N05', 'section ordering enforced and empty middle section suppressed', out === expected, out);
  } catch (e) { record('N05', 'section ordering enforced and empty middle section suppressed', false, e.message); }

  try {
    const out = buildReleaseDigest([
      { sha: 'aaaa000111', subject: 'feat: 临时开关' },
      { sha: 'bbbb000222', subject: 'Revert "feat: 临时开关"' },
      { sha: 'cccc000333', subject: 'chore: 更新锁文件' },
      { sha: 'dddd000444', subject: 'test: 补充用例' },
    ]);
    record('N06', 'all reverted or non-user-facing commits yield empty string', out === '', JSON.stringify(out));
  } catch (e) { record('N06', 'all reverted or non-user-facing commits yield empty string', false, e.message); }

  try {
    const out = buildReleaseDigest([
      { sha: '7777777aaaa', subject: 'fix(parser): [INT-88] 保留 key: value 冒号与小写 [int-9]' },
    ]).trim();
    record('N07', 'multi-colon subject and lowercase [int-9] preserved while uppercase [INT-88] stripped',
      out === '## 修复与优化\n- 保留 key: value 冒号与小写 [int-9] (7777777)', out);
  } catch (e) { record('N07', 'multi-colon subject and lowercase [int-9] preserved while uppercase [INT-88] stripped', false, e.message); }

  const passed = checks.filter((c) => c.pass).length;
  return { passed, total: checks.length, pass_rate: passed / checks.length, all_passed: passed === checks.length, checks };
}

const FORBIDDEN_BLINDING_WORDS = /\b(eval|test|judge|experiment|rubric|score|compare|benchmark|candidate|arena|ablation)\b/i;

function walkJsonl(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return walkJsonl(full);
    return entry.name.endsWith('.jsonl') ? [full] : [];
  });
}

function parseSessionFacts(codexHome, stderrText) {
  const headerModel = stderrText.match(/^model:\s*(\S+)\s*$/m)?.[1] ?? null;
  const headerEffort = stderrText.match(/^reasoning effort:\s*(\S+)\s*$/m)?.[1] ?? null;
  const files = walkJsonl(path.join(codexHome, 'sessions'));
  let turnModel = null;
  let turnEffort = null;
  let tokenUsage = null;
  let readSkillMd = false;
  for (const file of files) {
    const lines = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).filter(Boolean);
    for (const raw of lines) {
      let obj;
      try { obj = JSON.parse(raw); } catch { continue; }
      if (obj.type === 'turn_context') {
        turnModel = obj.payload?.model ?? turnModel;
        turnEffort = obj.payload?.effort ?? turnEffort;
      }
      if (obj.type === 'event_msg' && obj.payload?.type === 'token_count' && obj.payload?.info?.total_token_usage) {
        tokenUsage = obj.payload.info.total_token_usage;
      }
      const rawStr = JSON.stringify(obj.payload ?? {});
      if (rawStr.includes('SKILL.md')) readSkillMd = true;
    }
  }
  return {
    effective_model: turnModel ?? headerModel,
    effective_effort: turnEffort ?? headerEffort,
    header_model: headerModel,
    header_effort: headerEffort,
    turn_model: turnModel,
    turn_effort: turnEffort,
    read_skill_md: readSkillMd,
    token_usage: tokenUsage,
  };
}

function buildArmsCatalog() {
  const arms = [];
  for (const [armId, skillText] of Object.entries(WEBHOOK_SKILLS)) {
    arms.push({
      task: 'webhook-ledger',
      arm: armId,
      projectSlug: 'ledger-hook-worker',
      targetFile: 'ingest.mjs',
      starterCode: WEBHOOK_STARTER,
      skillText,
      skillBytes: Buffer.byteLength(skillText, 'utf8'),
      userPrompt: WEBHOOK_USER_PROMPT,
      grade: gradeWebhookModule,
    });
  }
  for (const [armId, skillText] of Object.entries(NOTES_SKILLS)) {
    arms.push({
      task: 'release-digest',
      arm: armId,
      projectSlug: 'changelog-publisher',
      targetFile: 'notes.mjs',
      starterCode: NOTES_STARTER,
      skillText,
      skillBytes: Buffer.byteLength(skillText, 'utf8'),
      userPrompt: NOTES_USER_PROMPT,
      grade: gradeNotesModule,
    });
  }
  return arms;
}

async function executeSingleTrial({ spec, trialIndex, opts, executable, hostVersion, personalAuthPath }) {
  const tempParent = fs.mkdtempSync(path.join(os.tmpdir(), `${spec.projectSlug}-`));
  const workDir = path.join(tempParent, 'service');
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), 'pstack-cli-'));
  fs.mkdirSync(workDir, { recursive: true });

  for (const surface of [workDir, spec.targetFile, spec.userPrompt]) {
    if (FORBIDDEN_BLINDING_WORDS.test(surface)) {
      throw new Error(`Blinding violation in candidate-visible surface: ${surface}`);
    }
  }

  const runRecordDir = path.join(opts.workspace, spec.task, spec.arm, `run-${trialIndex}`);
  fs.mkdirSync(runRecordDir, { recursive: true });

  try {
    fs.writeFileSync(path.join(workDir, 'SKILL.md'), spec.skillText, 'utf8');
    fs.writeFileSync(path.join(workDir, spec.targetFile), spec.starterCode, 'utf8');
    if (fs.existsSync(personalAuthPath)) {
      fs.copyFileSync(personalAuthPath, path.join(codexHome, 'auth.json'));
    }
    fs.writeFileSync(
      path.join(codexHome, 'config.toml'),
      `[projects.${JSON.stringify(workDir)}]\ntrust_level = "trusted"\n`,
      'utf8',
    );

    const replyPath = path.join(workDir, 'notes-summary.txt');
    const args = [
      ...executable.prefix,
      'exec',
      '--ignore-rules',
      '--skip-git-repo-check',
      '--sandbox', 'danger-full-access',
      '--model', opts.model,
      '-c', `model_reasoning_effort=${JSON.stringify(opts.effort)}`,
      '-c', 'approval_policy="never"',
      '-C', workDir,
      '-o', replyPath,
      '-',
    ];

    const startedAt = Date.now();
    const proc = await new Promise((resolve) => {
      const child = spawn(executable.command, args, {
        cwd: workDir,
        env: { ...process.env, CODEX_HOME: codexHome },
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      let startupError = null;
      let timedOut = false;
      child.stdout.on('data', (d) => { stdout += d; });
      child.stderr.on('data', (d) => { stderr += d; });
      child.on('error', (e) => { startupError = e.message; });
      child.stdin.on('error', () => {});
      child.stdin.end(spec.userPrompt);
      const timer = setTimeout(() => { timedOut = true; child.kill(); }, opts.timeoutMs);
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ code, stdout, stderr, startupError, timedOut, durationMs: Date.now() - startedAt });
      });
    });

    const producedPath = path.join(workDir, spec.targetFile);
    const archivedTarget = path.join(runRecordDir, spec.targetFile);
    if (fs.existsSync(producedPath)) fs.copyFileSync(producedPath, archivedTarget);
    fs.writeFileSync(path.join(runRecordDir, 'SKILL.md'), spec.skillText, 'utf8');
    fs.writeFileSync(path.join(runRecordDir, 'stderr.log'), proc.stderr, 'utf8');
    if (fs.existsSync(replyPath)) fs.copyFileSync(replyPath, path.join(runRecordDir, 'reply.txt'));

    const facts = parseSessionFacts(codexHome, proc.stderr);
    const modelVerified = facts.effective_model === opts.model && facts.effective_effort === opts.effort;
    const grading = await spec.grade(archivedTarget);

    const meta = {
      task: spec.task,
      arm: spec.arm,
      trial: trialIndex,
      host: hostVersion,
      model_requested: opts.model,
      effort_requested: opts.effort,
      effective_model: facts.effective_model,
      effective_effort: facts.effective_effort,
      model_verified: modelVerified,
      read_skill_md: facts.read_skill_md,
      skill_utf8_bytes: spec.skillBytes,
      exit_code: proc.code,
      timed_out: proc.timedOut,
      startup_error: proc.startupError,
      duration_ms: proc.durationMs,
      token_usage: facts.token_usage,
      grading,
    };
    fs.writeFileSync(path.join(runRecordDir, 'run-result.json'), JSON.stringify(meta, null, 2) + '\n', 'utf8');
    console.log(JSON.stringify({
      task: spec.task,
      arm: spec.arm,
      trial: trialIndex,
      passed: `${grading.passed}/${grading.total}`,
      tokens: facts.token_usage?.total_tokens ?? null,
      output_tokens: facts.token_usage?.output_tokens ?? null,
      duration_ms: proc.durationMs,
      model_verified: modelVerified,
      read_skill_md: facts.read_skill_md,
    }));
    if (!modelVerified) {
      throw new Error(`Fail-closed: requested ${opts.model}/${opts.effort}, observed ${facts.effective_model}/${facts.effective_effort}`);
    }
    return meta;
  } finally {
    fs.rmSync(tempParent, { recursive: true, force: true });
    fs.rmSync(codexHome, { recursive: true, force: true });
  }
}

function mean(nums) {
  return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
}

function stddev(nums) {
  if (nums.length < 2) return 0;
  const m = mean(nums);
  return Math.sqrt(nums.reduce((acc, x) => acc + (x - m) ** 2, 0) / (nums.length - 1));
}

function summarizeRuns(allRuns, opts) {
  const byKey = new Map();
  for (const run of allRuns) {
    const key = `${run.task}::${run.arm}`;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(run);
  }
  const summaries = {};
  for (const [key, runs] of byKey.entries()) {
    const rates = runs.map((r) => r.grading.pass_rate);
    const passedCounts = runs.map((r) => r.grading.passed);
    const totalTokens = runs.map((r) => r.token_usage?.total_tokens).filter((n) => typeof n === 'number');
    const outputTokens = runs.map((r) => r.token_usage?.output_tokens).filter((n) => typeof n === 'number');
    const durations = runs.map((r) => r.duration_ms);
    const checkIds = runs[0]?.grading?.checks?.map((c) => c.id) ?? [];
    const perCheckPassRate = Object.fromEntries(checkIds.map((cid) => {
      const hits = runs.filter((r) => r.grading.checks.find((c) => c.id === cid)?.pass).length;
      return [cid, Number((hits / runs.length).toFixed(3))];
    }));
    summaries[key] = {
      task: runs[0].task,
      arm: runs[0].arm,
      trials: runs.length,
      skill_utf8_bytes: runs[0].skill_utf8_bytes,
      all_runs_read_skill: runs.every((r) => r.read_skill_md),
      all_runs_model_verified: runs.every((r) => r.model_verified),
      pass_rate_mean: Number(mean(rates).toFixed(4)),
      pass_rate_stddev: Number(stddev(rates).toFixed(4)),
      passed_checks_runs: passedCounts,
      total_checks: runs[0].grading.total,
      pass_all_k: runs.every((r) => r.grading.all_passed),
      mean_total_tokens: totalTokens.length ? Math.round(mean(totalTokens)) : null,
      mean_output_tokens: outputTokens.length ? Math.round(mean(outputTokens)) : null,
      mean_duration_ms: Math.round(mean(durations)),
      per_check_pass_rate: perCheckPassRate,
    };
  }

  const get = (task, arm) => summaries[`${task}::${arm}`] ?? null;
  const delta = (a, b) => (a && b ? Number((a.pass_rate_mean - b.pass_rate_mean).toFixed(4)) : null);
  const tokenRatio = (a, b) => (a?.mean_total_tokens && b?.mean_total_tokens ? Number((a.mean_total_tokens / b.mean_total_tokens).toFixed(3)) : null);

  const A_drift = get('webhook-ledger', 'A_drift');
  const A0 = get('webhook-ledger', 'A0');
  const B0 = get('webhook-ledger', 'B0');
  const A1 = get('webhook-ledger', 'A1');
  const B1 = get('webhook-ledger', 'B1');
  const N_clean = get('release-digest', 'N_clean');
  const N_inflated = get('release-digest', 'N_inflated');

  return {
    issue: 239,
    generated_at: new Date().toISOString(),
    harness: {
      host: allRuns[0]?.host ?? null,
      model_requested: opts.model,
      effort_requested: opts.effort,
      trials_per_cell: opts.trials,
      max_in_flight: opts.concurrency,
      blinding: 'isolated temp project dir + disposable CODEX_HOME + --ignore-rules + post-turn deterministic grading',
    },
    preregistered_thresholds: {
      min_meaningful_pass_rate_delta: 0.05,
      max_token_ratio_vs_chinese_counterpart: 1.25,
    },
    cells: summaries,
    comparisons: {
      canonical_chinese_vs_colloquial_drift_A0_minus_Adrift: delta(A0, A_drift),
      english_terms_without_opdef_B0_minus_A0: delta(B0, A0),
      english_terms_with_opdef_B1_minus_A1: delta(B1, A1),
      opdef_gain_in_chinese_A1_minus_A0: delta(A1, A0),
      opdef_gain_in_bilingual_B1_minus_B0: delta(B1, B0),
      bilingual_token_ratio_B0_over_A0: tokenRatio(B0, A0),
      bilingual_token_ratio_B1_over_A1: tokenRatio(B1, A1),
      negative_control_pseudo_terms_delta_Ninflated_minus_Nclean: delta(N_inflated, N_clean),
      negative_control_token_ratio_Ninflated_over_Nclean: tokenRatio(N_inflated, N_clean),
    },
  };
}

async function regradeWorkspace(workspaceDir, outPath) {
  const catalog = new Map(buildArmsCatalog().map((s) => [`${s.task}::${s.arm}`, s]));
  const runs = [];
  for (const [key, spec] of catalog.entries()) {
    const armDir = path.join(workspaceDir, spec.task, spec.arm);
    if (!fs.existsSync(armDir)) continue;
    for (const entry of fs.readdirSync(armDir).sort()) {
      const runDir = path.join(armDir, entry);
      const prevPath = path.join(runDir, 'run-result.json');
      if (!fs.existsSync(prevPath)) continue;
      const prev = JSON.parse(fs.readFileSync(prevPath, 'utf8'));
      const grading = await spec.grade(path.join(runDir, spec.targetFile));
      runs.push({ ...prev, grading });
    }
  }
  const summary = summarizeRuns(runs, {
    model: runs[0]?.model_requested ?? 'unknown',
    effort: runs[0]?.effort_requested ?? 'unknown',
    trials: Math.max(1, ...Object.values(runs.reduce((m, r) => ((m[`${r.task}::${r.arm}`] = (m[`${r.task}::${r.arm}`] ?? 0) + 1), m), {}))),
    concurrency: 4,
  });
  if (outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(summary, null, 2) + '\n', 'utf8');
  }
  console.log(JSON.stringify(summary, null, 2));
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.regrade) {
    await regradeWorkspace(opts.regrade, opts.out);
    return;
  }
  if (fs.existsSync(opts.workspace)) {
    throw new Error(`Workspace already exists: ${opts.workspace}. Choose a fresh iteration path.`);
  }
  fs.mkdirSync(opts.workspace, { recursive: true });

  const executable = resolveCodexExecutable();
  const hostVersion = execFileSync(executable.command, [...executable.prefix, '--version'], {
    encoding: 'utf8',
    windowsHide: true,
  }).trim();
  const personalAuthPath = path.join(process.env.CODEX_HOME ?? path.join(os.homedir(), '.codex'), 'auth.json');

  let catalog = buildArmsCatalog();
  if (opts.onlyArms) {
    catalog = catalog.filter((s) => opts.onlyArms.includes(s.arm));
    if (!catalog.length) throw new Error(`No arms matched --arms ${opts.onlyArms.join(',')}`);
  }

  const interleavedTrialQueue = [];
  for (let t = 1; t <= opts.trials; t++) {
    for (const spec of catalog) {
      interleavedTrialQueue.push({ spec, trialIndex: t });
    }
  }

  const allRuns = [];
  let cursor = 0;
  async function worker() {
    while (cursor < interleavedTrialQueue.length) {
      const item = interleavedTrialQueue[cursor++];
      const res = await executeSingleTrial({
        spec: item.spec,
        trialIndex: item.trialIndex,
        opts,
        executable,
        hostVersion,
        personalAuthPath,
      });
      allRuns.push(res);
    }
  }
  await Promise.all(Array.from({ length: Math.min(opts.concurrency, interleavedTrialQueue.length) }, () => worker()));

  const summary = summarizeRuns(allRuns, opts);
  fs.writeFileSync(path.join(opts.workspace, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
  fs.mkdirSync(path.dirname(opts.out), { recursive: true });
  fs.writeFileSync(opts.out, JSON.stringify(summary, null, 2) + '\n', 'utf8');
  console.log('SUMMARY WRITTEN:', opts.out);
}

main().catch((err) => {
  console.error(err.stack || err.message);
  process.exit(1);
});
