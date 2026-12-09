#!/usr/bin/env node
// codex-degrade-check 回归测试（零网络、零额度）。
// 惯例：check() 计数器 + execFileSync 黑盒调用脚本；会话与日志库夹具在临时目录现场生成。
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { maskIp, parseExecJsonl, parseRolloutFile, redactText } from "./scripts/lib-common.mjs";
import { judgePaired, mcnemarExact, newcombePairedDiff, pairedLogRatioCI, tQuantile, wilsonInterval } from "./scripts/lib-stats.mjs";
import {
  buildCanonicalCandyProbe,
  buildHighCeilingStressProbe,
  buildProceduralAutomatonProbe,
  buildProceduralTactileProbe,
  extractIntegerAnswer,
  solveTactileMinimaxBruteForce,
} from "./scripts/lib-puzzles.mjs";
import { buildProbeSet, formalGate, loadCalibration } from "./scripts/degrade-check.mjs";

const SKILL_DIR = path.dirname(fileURLToPath(import.meta.url));
const RISK = path.join(SKILL_DIR, "scripts", "risk-check.mjs");
const DEGRADE = path.join(SKILL_DIR, "scripts", "degrade-check.mjs");
const FIX = path.join(SKILL_DIR, "fixtures");
const TMP = mkdtempSync(path.join(os.tmpdir(), "cdc-test-"));

let pass = 0;
let fail = 0;
let skip = 0;
function check(name, cond) {
  let ok = false;
  try {
    ok = typeof cond === "function" ? Boolean(cond()) : Boolean(cond);
  } catch (err) {
    console.log(`FAIL  ${name} (${err.message})`);
    fail++;
    return;
  }
  if (ok) {
    pass++;
    console.log(`  ok  ${name}`);
  } else {
    fail++;
    console.log(`FAIL  ${name}`);
  }
}
const near = (a, b, eps = 1e-3) => Math.abs(a - b) < eps;

let hasSqlite = true;
let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  hasSqlite = false;
}

/* ---------------- 夹具生成 ---------------- */

const RAW_ACCOUNT = "acct-raw-secret-7781";
const OTHER_ACCOUNT = "acct-other-5512";
const RAW_EMAIL = "fixture.person@example.org";
const DAY = 86400000;
const END = Date.UTC(2026, 11, 8, 12);

function fakeJwt(plan) {
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${enc({ alg: "none" })}.${enc({ email: RAW_EMAIL, "https://api.openai.com/auth": { chatgpt_account_id: RAW_ACCOUNT, chatgpt_plan_type: plan }, pad: "x".repeat(40) })}.sig`;
}

/** 生成一个会话：每个 token_count 事件同时是一个推理步与一次周额度快照。 */
function session({ account, model = "gpt-6.1-sol", effort = "high", cli = "0.174.0", plan = "pro", start, events, step = 60000 }) {
  const lines = [
    { timestamp: new Date(start).toISOString(), type: "session_meta", payload: { id: `s-${account}-${start}`, creator_account_id: account, cli_version: cli, originator: "codex_cli_rs", model_provider: "openai" } },
    { timestamp: new Date(start).toISOString(), type: "turn_context", payload: { model, effort } },
  ];
  let totalR = 0;
  events.forEach((e, i) => {
    totalR += e.reasoning;
    lines.push({
      timestamp: new Date(start + (i + 1) * step).toISOString(),
      type: "event_msg",
      payload: {
        type: "token_count",
        info: {
          total_token_usage: { reasoning_output_tokens: totalR },
          last_token_usage: { input_tokens: e.input ?? 1000, cached_input_tokens: 0, output_tokens: 0, reasoning_output_tokens: e.reasoning },
        },
        rate_limits: {
          primary: { used_percent: 1, window_minutes: 300, resets_at: e.resetsAt - 1000 },
          secondary: { used_percent: e.pct, window_minutes: 10080, resets_at: e.resetsAt },
          plan_type: e.plan ?? plan,
        },
      },
    });
  });
  return lines;
}

function makeHome(name, { sessions, logRows = [] }) {
  const home = path.join(TMP, name);
  mkdirSync(path.join(home, "sessions", "2026", "12", "01"), { recursive: true });
  writeFileSync(path.join(home, "auth.json"), JSON.stringify({ auth_mode: "chatgpt", tokens: { account_id: RAW_ACCOUNT, id_token: fakeJwt("prolite"), access_token: fakeJwt("prolite") } }));
  writeFileSync(path.join(home, "config.toml"), 'model = "gpt-6.1-sol"\nmodel_reasoning_effort = "medium"\n');
  sessions.forEach((lines, i) => {
    writeFileSync(
      path.join(home, "sessions", "2026", "12", "01", `rollout-fixture-${String(i).padStart(3, "0")}.jsonl`),
      lines.map((l) => JSON.stringify(l)).join("\n") + "\n"
    );
  });
  if (hasSqlite) {
    const db = new DatabaseSync(path.join(home, "logs_2.sqlite"));
    db.exec("create table logs (id integer primary key autoincrement, ts integer not null, ts_nanos integer not null, level text not null, target text not null, feedback_log_body text, module_path text, file text, line integer, thread_id text, process_uuid text, estimated_bytes integer not null default 0)");
    const ins = db.prepare("insert into logs (ts, ts_nanos, level, target, feedback_log_body) values (?, 0, ?, ?, ?)");
    for (const r of logRows) ins.run(Math.floor(END / 1000), r.level || "TRACE", r.target || "codex_app_server::outgoing_message", r.body);
    db.close();
  }
  return home;
}

/** 周额度窗口：本机消耗 localMtok（百万词元），周额度上涨 rise 个百分点。 */
function quotaWindow(account, start, resetsAt, localMtok, rise, { base = 10, plans = null } = {}) {
  const n = 11;
  const perEvent = (localMtok * 1e6) / (n - 1);
  const events = [];
  for (let i = 0; i < n; i++) {
    events.push({ reasoning: 100, input: i === 0 ? 1000 : perEvent, pct: base + Math.round((rise * i) / (n - 1)), resetsAt, plan: plans ? plans[i < n / 2 ? 0 : 1] : undefined });
  }
  return session({ account, start, events, effort: "medium" });
}

function historySessions(account) {
  const out = [];
  const ref = [];
  for (let i = 0; i < 250; i++) ref.push({ reasoning: 1000 + (i % 5) * 100, pct: 20, resetsAt: 1796000000 });
  out.push(session({ account, start: END - 10 * DAY, events: ref.slice(0, 125), cli: "0.171.0", plan: "pro" }));
  out.push(session({ account, start: END - 6 * DAY, events: ref.slice(125), cli: "0.171.0", plan: "pro" }));
  const rec = [];
  for (let i = 0; i < 250; i++) rec.push({ reasoning: 300 + (i % 5) * 25, pct: 30, resetsAt: 1796600000, plan: "prolite" });
  out.push(session({ account, start: END - 2 * DAY, events: rec, cli: "0.174.0", plan: "prolite" }));
  return out;
}

const at = (ms) => new Date(ms).toISOString();
const flaggedWarning = { timestamp: at(END), type: "event_msg", payload: { type: "warning", message: "Your account was flagged for potentially high-risk cyber activity and this request was routed to gpt-6.1-terra as a fallback." } };
const chatterAboutFlags = { timestamp: at(END), type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "We discussed whether accounts get flagged for cyber_policy reasons." }] } };
const pastedWarning = { timestamp: at(END), type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Warning: Your account was flagged for potentially high-risk cyber activity, is this real?" }] } };
const sessionAt = (account, ms, extra = []) => [
  { timestamp: at(ms - 60000), type: "session_meta", payload: { id: `s-${account}-${ms}`, creator_account_id: account, cli_version: "0.174.0" } },
  ...extra,
  { timestamp: at(ms + 60000), type: "turn_context", payload: { model: "gpt-6.1-sol", effort: "high" } },
];

const baseQuota = [
  quotaWindow(RAW_ACCOUNT, END - 40 * DAY, 1793000001, 3, 3),
  quotaWindow(RAW_ACCOUNT, END - 33 * DAY, 1793600001, 4, 4),
  quotaWindow(RAW_ACCOUNT, END - 26 * DAY, 1794200001, 5, 5),
];
const anomalyWindow = quotaWindow(RAW_ACCOUNT, END - 19 * DAY, 1794800001, 0.5, 30);
const crossPlanWindow = quotaWindow(RAW_ACCOUNT, END - 12 * DAY, 1795400001, 0.5, 30, { plans: ["pro", "prolite"] });
const otherAccount = session({ account: OTHER_ACCOUNT, start: END - 1 * DAY, events: Array.from({ length: 300 }, () => ({ reasoning: 5000, pct: 99, resetsAt: 1796700000 })) });
const rerouteLogs = [
  ...Array.from({ length: 5 }, () => ({ body: "app-server event: turn/completed targeted_connections=1" })),
  { body: "app-server event: model/rerouted targeted_connections=1" },
  { body: "app-server event: turn/moderationMetadata targeted_connections=1" },
];

const flaggedHome = makeHome("flagged", {
  sessions: [...baseQuota, anomalyWindow, crossPlanWindow, ...historySessions(RAW_ACCOUNT), otherAccount, sessionAt(RAW_ACCOUNT, END, [flaggedWarning, chatterAboutFlags])],
  logRows: rerouteLogs,
});
const cleanHome = makeHome("clean", {
  sessions: [...baseQuota, otherAccount, sessionAt(RAW_ACCOUNT, END, [chatterAboutFlags, pastedWarning])],
  logRows: Array.from({ length: 5 }, () => ({ body: "app-server event: turn/completed targeted_connections=1" })),
});
const mixedHome = makeHome("mixed", {
  sessions: [sessionAt(RAW_ACCOUNT, END), sessionAt(OTHER_ACCOUNT, END)],
  logRows: rerouteLogs,
});

function runNode(script, args, home, expectStatus = 0) {
  try {
    const out = execFileSync(process.execPath, ["--no-warnings", script, ...args], {
      env: { ...process.env, CODEX_HOME: home, IPAPI_KEY: "" },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    if (expectStatus !== 0) throw new Error(`期望退出码 ${expectStatus}，实际 0`);
    return { status: 0, out };
  } catch (err) {
    if (err.status === expectStatus) return { status: err.status, out: String(err.stdout || ""), err: String(err.stderr || "") };
    throw new Error(`exit ${err.status}: ${String(err.stderr || err.stdout || err.message).slice(0, 400)}`);
  }
}
const factors = (report) => Object.fromEntries(report.risk.factors.map((f) => [f.id, f]));

/* ---------------- 1. 技能骨架 ---------------- */

const skillMd = readFileSync(path.join(SKILL_DIR, "SKILL.md"), "utf8");
const yaml = readFileSync(path.join(SKILL_DIR, "agents", "openai.yaml"), "utf8");
const design = readFileSync(path.join(SKILL_DIR, "references", "design.md"), "utf8");
check("AC-1 手动专用双开关齐全", /^disable-model-invocation:\s*true\s*$/m.test(skillMd) && /allow_implicit_invocation:\s*false/.test(yaml));
check("design.md 含四节与 AC-1..AC-9", ["## 意图与触发场景", "触发模式：手动专用", "## 设计取舍", "## 验收条件", "| AC-9 |", "## 迭代记录"].every((s) => design.includes(s)));
check("SKILL.md 只引用现存脚本", !/diagnose-codex|lib-forensics/.test(skillMd) && skillMd.includes("risk-check.mjs") && skillMd.includes("degrade-check.mjs"));

/* ---------------- 2. 统计库（AC-6） ---------------- */

check("AC-6 t 分位数与查表一致（df=1,2,5,9,30）", [[1, 12.706], [2, 4.303], [5, 2.571], [9, 2.262], [30, 2.042]].every(([df, v]) => near(tQuantile(0.975, df), v)));
check("AC-6 McNemar 精确检验：5 对 1 不显著、6 对 0 显著", near(mcnemarExact(1, 5), 0.21875) && near(mcnemarExact(0, 6), 0.03125));
check("AC-6 Wilson 区间 5/6 = [0.436, 0.970]", (() => { const [l, u] = wilsonInterval(5, 6); return near(l, 0.4365, 1e-3) && near(u, 0.9699, 1e-3); })());
check("AC-6 Newcombe 方法 10 含 φ 修正：a=d=10、b=c=0 时区间约 ±0.090（未修正会塌缩成 [0,0]）", (() => { const r = newcombePairedDiff(10, 0, 0, 10); return near(r.ci[0], -0.0899, 2e-3) && near(r.ci[1], 0.0899, 2e-3); })());
check("AC-6 Newcombe 在 ad < bc 时不做修正，区间包含点估计", (() => { const r = newcombePairedDiff(0, 1, 5, 0); return r.ci[0] <= r.diff && r.diff <= r.ci[1] && r.ci[1] > 0; })());
check("AC-6 配对对数比在 n=2 时区间很宽（不会假装确定）", (() => { const r = pairedLogRatioCI([2010, 2090], [2040, 2070]); return r.ci[0] < 0.9 && r.ci[1] > 1.1; })());

const mk = (aC, aT, bC, bT) => ({ a: { correct: aC, reasoningTokens: aT }, b: { correct: bC, reasoningTokens: bT } });
const caseBeta = [mk(false, 490, true, 2650), mk(false, 516, true, 3120), mk(false, 510, true, 2890), mk(true, 460, false, 3410), mk(false, 516, true, 2780), mk(false, 480, true, 3050)];
check("AC-6 n=6、准确率 1/6 对 5/6：能力判决 INCONCLUSIVE，机制线索 TOKENS_LOWER", (() => { const j = judgePaired(caseBeta); return j.verdict === "INCONCLUSIVE" && j.mechanism === "TOKENS_LOWER"; })());
const strong = Array.from({ length: 20 }, (_, i) => (i < 12 ? mk(false, 500, true, 3000) : mk(true, 2900, true, 3000)));
check("AC-6 n=20、12 对只有参照侧答对：判 DEGRADED", judgePaired(strong).verdict === "DEGRADED");
const equal = Array.from({ length: 30 }, (_, i) => mk(true, 2000 + (i % 3) * 50, true, 2000 + ((i + 1) % 3) * 50));
check("AC-6 n=30 准确率与推理量都接近：NON_INFERIOR + TOKENS_SIMILAR", (() => { const j = judgePaired(equal); return j.verdict === "NON_INFERIOR" && j.mechanism === "TOKENS_SIMILAR"; })());
const efficient = Array.from({ length: 30 }, (_, i) => mk(true, 900 + (i % 3) * 30, true, 2000 + (i % 3) * 30));
check("AC-6 准确率不变、只是思考更少：仍判 NON_INFERIOR（不冤枉更高效的模型）", (() => { const j = judgePaired(efficient); return j.verdict === "NON_INFERIOR" && j.mechanism === "TOKENS_LOWER"; })());
check("AC-6 n=2 全对：判 INCONCLUSIVE", judgePaired([mk(true, 2010, true, 2040), mk(true, 2090, true, 2070)]).verdict === "INCONCLUSIVE");
check("AC-6 缺失推理词元不按 0 计算，只从机制分析中剔除", (() => { const j = judgePaired([mk(true, null, true, 2000), ...equal]); return j.tokens.excludedMissing === 1 && j.tokens.n === 30 && j.mechanism === "TOKENS_SIMILAR"; })());

/* ---------------- 3. 探针解析、题库、脱敏 ---------------- */

const rerouteStream = [
  { type: "thread.started", thread_id: "t1" },
  { type: "item.completed", item: { id: "i0", type: "error", message: "model rerouted: gpt-6.2-sol -> gpt-6.1-terra (HighRiskCyberActivity)" } },
  { type: "item.completed", item: { id: "i1", type: "agent_message", text: "OK" } },
  { type: "turn.completed", usage: { input_tokens: 10, output_tokens: 1, reasoning_output_tokens: 0 } },
].map((x) => JSON.stringify(x)).join("\n");
check("AC-2 解析 codex exec 输出中的分流事件", (() => { const r = parseExecJsonl(rerouteStream); return r.reroutes.length === 1 && r.reroutes[0].to === "gpt-6.1-terra" && r.lastAgentText === "OK"; })());
check("AC-2 正常输出不误报分流", parseExecJsonl(rerouteStream.split("\n").filter((l) => !l.includes("rerouted")).join("\n")).reroutes.length === 0);

check("糖果题真值 21，陷阱含 29", (() => { const c = buildCanonicalCandyProbe(); return c.expectedAnswer === 21 && c.trapAnswers.includes(29); })());
check("种子化博弈题闭式解与穷举一致（15 个种子）", () => {
  for (let s = 1001; s <= 1015; s++) {
    const p = buildProceduralTactileProbe(s);
    if (p.expectedAnswer !== solveTactileMinimaxBruteForce(p.metadata.counts)) return false;
  }
  return true;
});
check("d3 / d4 计数题能生成有效真值", buildProceduralAutomatonProbe(2026).expectedAnswer > 0 && buildHighCeilingStressProbe(2026).expectedAnswer > 0);
check("答案提取取最后一个 JSON", extractIntegerAnswer('draft {"answer": 29}\n{"answer": 21}') === 21);
check("AC-7 同种子题组跨次完全相同（保证跨时间同题配对）", JSON.stringify(buildProbeSet({}).map((p) => p.id)) === JSON.stringify(buildProbeSet({}).map((p) => p.id)) && buildProbeSet({ items: 3 }).map((p) => p.family).join() === "tactile,automaton,stress");

const sample = "ip 203.0.113.57 v6 2001:db8:85a3::8a2e:370:7334 ver 0.171.0-alpha.13.2 ts 2026-12-09T14:02:10.000Z mod codex_app_server::outgoing_message mail a.b@x.com Bearer abcdefghijklmnopqrstu";
check("AC-5 脱敏：IPv4/IPv6/邮箱/令牌被打码，版本号、时间戳、模块路径保持原样", (() => {
  const r = redactText(sample);
  return !r.includes("203.0.113.57") && r.includes("203.0.113.*") && !r.includes("8a2e:370:7334") && !r.includes("a.b@x.com") && !r.includes("abcdefghijklmnopqrstu") &&
    r.includes("0.171.0-alpha.13.2") && r.includes("2026-12-09T14:02:10.000Z") && r.includes("codex_app_server::outgoing_message");
})());

check("AC-5 maskIp 本身打码（不依赖最终脱敏兜底）：IPv4 留前 3 段，压缩写法 IPv6 先展开", maskIp("203.0.113.57") === "203.0.113.*" && maskIp("2001:db8::1") === "2001:db8:0::*" && maskIp("2001:db8:85a3:0:0:8a2e:370:7334") === "2001:db8:85a3::*");

check("AC-5 会话警告先脱敏再截断：截断点落在令牌中间时不留残片", (() => {
  const file = path.join(TMP, "rollout-truncate.jsonl");
  const jwt = `eyJ${"a".repeat(40)}.eyJ${"b".repeat(400)}.sig`;
  const line = { timestamp: at(END), type: "event_msg", payload: { type: "warning", message: `${"x".repeat(200)} flagged for potentially high-risk cyber activity ${jwt}` } };
  writeFileSync(file, JSON.stringify(line) + "\n");
  const hit = parseRolloutFile(file).flagHits[0];
  return hit && !hit.text.includes("eyJ") && !hit.text.includes("bbbbbbbbbb");
})());

check("会话解析跨读块边界：超过 4MB 的单行之后的事件仍被解析", (() => {
  const file = path.join(TMP, "rollout-bigline.jsonl");
  const lines = session({ account: RAW_ACCOUNT, start: END - DAY, events: [{ reasoning: 500, pct: 10, resetsAt: END / 1000 }, { reasoning: 700, pct: 11, resetsAt: END / 1000 }] });
  const big = { timestamp: at(END - DAY + 1000), type: "response_item", payload: { type: "function_call_output", output: "z".repeat(5 << 20) } };
  writeFileSync(file, [lines[0], lines[1], big, lines[2], lines[3]].map((l) => JSON.stringify(l)).join("\n") + "\n");
  const r = parseRolloutFile(file);
  return r.steps.length === 2 && r.steps[1].reasoningTokens === 700 && r.quota.length === 2;
})());

/* ---------------- 4. 模块一黑盒 ---------------- */

const stateA = path.join(TMP, "state-a");
const flaggedRun = runNode(RISK, ["--json", "--out", path.join(TMP, "risk-flagged.json"), "--state-dir", stateA, "--ip-fixture", path.join(FIX, "ipinfo-hosting-gb.json"), "--billing-country", "US"], flaggedHome);
const flagged = JSON.parse(flaggedRun.out);
if (hasSqlite) {
  check("AC-2 日志窗口内只有当前账号活跃：model/rerouted 归属当前账号，判 FLAG_CONFIRMED", flagged.evidence.verdict === "FLAG_CONFIRMED" && flagged.evidence.confirmed.some((c) => c.includes("model/rerouted")));
  const mixed = JSON.parse(runNode(RISK, ["--json", "--out", path.join(TMP, "risk-mixed.json"), "--state-dir", path.join(TMP, "state-m")], mixedHome).out);
  check("AC-2 日志窗口内有多个账号活跃：事件不归属当前账号，不判 FLAG_CONFIRMED", mixed.evidence.verdict !== "FLAG_CONFIRMED" && mixed.evidence.notes.some((n) => n.includes("无法归属")));
} else {
  skip += 2;
  console.log("SKIP  AC-2 日志库归属检查（当前 Node 无 node:sqlite）");
}
check("AC-2 客户端警告事件计入证据，助手正文讨论风控不计入", flagged.sessionFlagHits.length === 1 && flagged.sessionFlagHits[0].kind === "warning");
check("AC-3 单一套餐窗口：本机 0.5M 词元却上涨 30%，记为无法解释的上涨（线索）", flagged.quota.unexplained.length === 1 && flagged.quota.unexplained[0].risePercent === 30);
check("AC-3 跨套餐窗口不做判断", flagged.quota.windows.some((w) => w.crossPlan && !w.unexplainedRise));
check("AC-3 只用周额度窗口（5 小时窗口被忽略），且不混入其他账号", flagged.quota.windows.every((w) => w.risePercent <= 30) && flagged.quota.windows.length >= 5);
check("AC-3 额度线索附带误报来源说明", flagged.quota.caveats.length >= 3);
let R = factors(flagged);
check("AC-4 额度线索不会自动判 R5：未自报时 R5 为 UNKNOWN", R.R5.status === "UNKNOWN" && R.R5.detail.includes("线索"));
check("AC-4 机房网段（Akamai）判 R2 HIT", R.R2.status === "HIT");
check("AC-4 不在已知不支持名单的国家判 R1 UNVERIFIED，不判 CLEAR", R.R1.status === "UNVERIFIED");
check("AC-4 账单 US 与出口 GB 不一致判 R6 HIT", R.R6.status === "HIT");
check("AC-4 只有社区级命中时关注级别为 MEDIUM", flagged.risk.level === "MEDIUM");
check("AC-4 风险说明为启发式且“不是降智证据”", flagged.risk.meaning.includes("启发式") && flagged.risk.meaning.includes("不是“已被降智”的证据"));

const pooledRun = JSON.parse(runNode(RISK, ["--json", "--out", path.join(TMP, "risk-pooled.json"), "--state-dir", path.join(TMP, "state-p"), "--pooled", "yes"], flaggedHome).out);
check("AC-4 用户自报进过共享池：R5 HIT（官方级），关注级别 HIGH", factors(pooledRun).R5.status === "HIT" && pooledRun.risk.level === "HIGH");

const cnRun = JSON.parse(runNode(RISK, ["--json", "--out", path.join(TMP, "risk-cn.json"), "--state-dir", stateA, "--ip-fixture", path.join(FIX, "ipinfo-cn-isp.json"), "--pooled", "no"], cleanHome).out);
R = factors(cnRun);
check("AC-4 出口在已知不支持地区判 R1 HIT（官方级）", R.R1.status === "HIT" && cnRun.risk.level === "HIGH");
check("AC-4 出口记录跨度不足 3 天时 R4 为 UNKNOWN", R.R4.status === "UNKNOWN");
check("AC-2 用户粘贴的警告文本只记为疑似，不算证据", cnRun.evidence.verdict === "NO_EVIDENCE_FOUND_PASSIVE_ONLY" && cnRun.sessionFlagHits.length === 0 && cnRun.suspectedHits.length === 1);
check("AC-2 证据层总是列出盲区", cnRun.evidence.blindSpots.length >= 3);

const stateH = path.join(TMP, "state-h");
mkdirSync(stateH, { recursive: true });
const now = Date.now();
writeFileSync(path.join(stateH, "exit-history.jsonl"), [
  { ts: at(now - 10 * DAY), country: "US", asn: "AS7922" },
  { ts: at(now - 6 * DAY), country: "JP", asn: "AS2516" },
].map((x) => JSON.stringify(x)).join("\n") + "\n");
const hopRun = JSON.parse(runNode(RISK, ["--json", "--out", path.join(TMP, "risk-hop.json"), "--state-dir", stateH, "--ip-fixture", path.join(FIX, "ipinfo-us-isp.json"), "--pooled", "no"], cleanHome).out);
check("AC-4 30 天内跨 3 天以上、出现两个国家：R4 出口稳定性判 HIT", factors(hopRun).R4.status === "HIT");

const usRun = JSON.parse(runNode(RISK, ["--json", "--out", path.join(TMP, "risk-us.json"), "--state-dir", path.join(TMP, "state-b"), "--ip-fixture", path.join(FIX, "ipinfo-us-isp.json"), "--pooled", "no", "--billing-country", "US"], cleanHome).out);
R = factors(usRun);
check("AC-4 家宽运营商没命中机房关键词时 R2 为 UNKNOWN（不擅自判 CLEAR）", R.R2.status === "UNKNOWN");
check("AC-4 家宽 + 未共享 + 账单一致：关注级别 LOW_WITH_GAPS", usRun.risk.level === "LOW_WITH_GAPS");

const probeGate = runNode(RISK, ["--probe", "--models", "gpt-6.1-sol", "--state-dir", path.join(TMP, "state-g")], cleanHome, 3);
check("AC-8 risk-check --probe 未加 --confirm-quota：退出码 3，只打印计划", probeGate.out.includes("--confirm-quota") && probeGate.out.includes('"requests"'));

const allOut = [flaggedRun.out, ...["risk-flagged.json", "risk-cn.json", "risk-us.json"].map((f) => readFileSync(path.join(TMP, f), "utf8")), readFileSync(path.join(stateA, "exit-history.jsonl"), "utf8")].join("\n");
check("AC-5 报告、终端与状态文件不含原始 account_id、邮箱、JWT 与完整出口 IP", !allOut.includes(RAW_ACCOUNT) && !allOut.includes(RAW_EMAIL) && !/eyJ[A-Za-z0-9_-]{20,}\./.test(allOut) && !allOut.includes("203.0.113.57") && !allOut.includes("198.51.100.23"));

/* ---------------- 5. 模块二黑盒 ---------------- */

const hist = JSON.parse(runNode(DEGRADE, ["history", "--json", "--out", path.join(TMP, "hist.json"), "--state-dir", stateA], flaggedHome).out);
const g = hist.groups.find((x) => x.model === "gpt-6.1-sol" && x.effort === "high");
check("AC-7 history 按账号拆分：只含当前账号", hist.groups.length > 0 && new Set(hist.groups.map((x) => x.accountHash)).size === 1);
check("AC-7 history 检出推理量下降但只标为线索", g && g.enoughSamples && g.p90Ratio < 0.6 && g.clue.includes("线索"));
check("AC-7 history 列出套餐与客户端版本混杂，并标出最后一条记录是否陈旧", g && g.confounders.some((c) => c.includes("套餐")) && g.confounders.some((c) => c.includes("客户端版本")) && typeof g.stale === "boolean");
const smallHist = JSON.parse(runNode(DEGRADE, ["history", "--json", "--out", path.join(TMP, "hist2.json"), "--state-dir", stateA, "--min-steps", "1000"], flaggedHome).out);
check("AC-7 样本不足时不下结论", smallHist.groups.every((x) => !x.enoughSamples && x.clue.startsWith("样本不足")));

for (const sub of ["calibrate", "sentinel", "compare"]) {
  const r = runNode(DEGRADE, [sub, "--state-dir", stateA, "--items", "2"], cleanHome, 3);
  check(`AC-8 ${sub} 未加 --confirm-quota 时退出码 3 且只打印计划`, r.out.includes("--confirm-quota") && r.out.includes('"requests"'));
}
check("AC-8 非法参数早失败（--items abc / --items 0）", runNode(DEGRADE, ["calibrate", "--items", "abc"], cleanHome, 1).status === 1 && runNode(DEGRADE, ["calibrate", "--items", "0"], cleanHome, 1).status === 1);

const stateC = path.join(TMP, "state-c");
mkdirSync(path.join(stateC, "calibration"), { recursive: true });
const acct = flagged.account.accountHash;
writeFileSync(path.join(stateC, "calibration", `${acct}-gpt-6.1-sol-high-vs-low.json`), JSON.stringify({ generatedAt: "2026-12-09T00:00:00Z", highEffort: "high", lowEffort: "low", accuracyRuler: { usable: false }, tokenRuler: { usable: true } }));
check("AC-9 没有匹配的标定：只输出探索数据", formalGate(loadCalibration(stateC, acct, "gpt-6.1-sol", "xhigh")).formal === false);
check("AC-9 标定存在但准确率尺子不合格（只有推理量尺子合格）：仍只输出探索数据", (() => { const c = loadCalibration(stateC, acct, "gpt-6.1-sol", "high"); return c && formalGate(c).formal === false; })());
writeFileSync(path.join(stateC, "calibration", `${acct}-gpt-6.1-sol-high-vs-medium.json`), JSON.stringify({ generatedAt: "2026-12-10T00:00:00Z", highEffort: "high", lowEffort: "medium", accuracyRuler: { usable: true } }));
check("AC-9 取最新的匹配标定；准确率尺子合格才给正式判决", formalGate(loadCalibration(stateC, acct, "gpt-6.1-sol", "high")).formal === true);
const gated = runNode(DEGRADE, ["sentinel", "--state-dir", path.join(TMP, "state-none"), "--items", "2"], cleanHome, 3);
check("AC-9 sentinel 计划中标明本次是否为正式判决", gated.out.includes('"formal": false'));

rmSync(TMP, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed${skip ? `, ${skip} skipped` : ""}`);
process.exit(fail ? 1 : 0);
