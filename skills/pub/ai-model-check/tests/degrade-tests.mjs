#!/usr/bin/env node
// ai-model-check / degrade 回归测试（零网络、零额度）。
// 惯例：check() 计数器 + execFileSync 黑盒调用脚本；会话夹具在临时目录现场生成。
// 断言 ↔ 验收条件（references/design.md）映射：AC-1、AC-8、AC-11 至 AC-15、AC-23、AC-24。
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parseRolloutFile } from "../scripts/degrade/lib-common.mjs";
import { parseExecJsonl, readLineBuffers } from "../scripts/shared/lib-codex-io.mjs";
import { maskIp, redactText } from "../scripts/shared/lib-common.mjs";
import { judgePaired, mcnemarExact, newcombePairedDiff, pairedLogRatioCI, tQuantile, wilsonInterval } from "../scripts/degrade/lib-stats.mjs";
import {
  buildCanonicalCandyProbe,
  buildHighCeilingStressProbe,
  buildProceduralAutomatonProbe,
  buildProceduralTactileProbe,
  extractIntegerAnswer,
  solveTactileMinimaxBruteForce,
} from "../scripts/degrade/lib-puzzles.mjs";
import { buildProbeSet, formalGate, loadCalibration } from "../scripts/degrade/degrade-check.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEGRADE = path.join(ROOT, "scripts", "degrade", "degrade-check.mjs");
const TMP = mkdtempSync(path.join(os.tmpdir(), "cdc-test-"));

let pass = 0;
let fail = 0;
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

function makeHome(name, { sessions }) {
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
  return home;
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
const sessionAt = (account, ms, extra = []) => [
  { timestamp: at(ms - 60000), type: "session_meta", payload: { id: `s-${account}-${ms}`, creator_account_id: account, cli_version: "0.174.0" } },
  ...extra,
  { timestamp: at(ms + 60000), type: "turn_context", payload: { model: "gpt-6.1-sol", effort: "high" } },
];

const otherAccount = session({ account: OTHER_ACCOUNT, start: END - 1 * DAY, events: Array.from({ length: 300 }, () => ({ reasoning: 5000, pct: 99, resetsAt: 1796700000 })) });

const flaggedHome = makeHome("flagged", {
  sessions: [...historySessions(RAW_ACCOUNT), otherAccount, sessionAt(RAW_ACCOUNT, END, [flaggedWarning, chatterAboutFlags])],
});
const cleanHome = makeHome("clean", { sessions: [] });

/** 跑 CLI。给了 env 就整体替换环境，调用方删掉的变量不会被补回来。cwd 与 env 可以改：默认路径用例要把工作目录和家目录都指到临时目录，不碰本机真实的 ~/.ai-model-check。 */
function runNode(script, args, home, expectStatus = 0, { cwd, env } = {}) {
  try {
    const out = execFileSync(process.execPath, ["--disable-warning=ExperimentalWarning", script, ...args], {
      cwd,
      env: { ...(env ?? process.env), CODEX_HOME: home, IPAPI_KEY: "" },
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

/* ---------------- 1. 技能骨架 ---------------- */

const skillMd = readFileSync(path.join(ROOT, "SKILL.md"), "utf8");
const yaml = readFileSync(path.join(ROOT, "agents", "openai.yaml"), "utf8");
const design = readFileSync(path.join(ROOT, "references", "design.md"), "utf8");
check("AC-1 手动专用双开关齐全", /^disable-model-invocation:\s*true\s*$/m.test(skillMd) && /allow_implicit_invocation:\s*false/.test(yaml));
check("design.md 含四节与 AC-1..AC-24", ["## 意图与触发场景", "触发模式：手动专用", "## 设计取舍", "## 验收条件", "| AC-24 |", "## 迭代记录"].every((s) => design.includes(s)));
check(
  "AC-24 SKILL.md 引用的脚本都存在，并指向 degrade 模块",
  !/diagnose-codex|lib-forensics|scripts\/risk-check/.test(skillMd) && [...skillMd.matchAll(/(scripts\/[\w/-]+\.mjs)/g)].every((m) => existsSync(path.join(ROOT, m[1]))) && skillMd.includes("scripts/degrade/degrade-check.mjs")
);

/* ---------------- 2. 统计库（AC-11） ---------------- */

check("AC-11 t 分位数与查表一致（df=1,2,5,9,30）", [[1, 12.706], [2, 4.303], [5, 2.571], [9, 2.262], [30, 2.042]].every(([df, v]) => near(tQuantile(0.975, df), v)));
check("AC-11 McNemar 精确检验：5 对 1 不显著、6 对 0 显著", near(mcnemarExact(1, 5), 0.21875) && near(mcnemarExact(0, 6), 0.03125));
check("AC-11 Wilson 区间 5/6 = [0.436, 0.970]", (() => { const [l, u] = wilsonInterval(5, 6); return near(l, 0.4365, 1e-3) && near(u, 0.9699, 1e-3); })());
check("AC-11 Newcombe 方法 10 含 φ 修正：a=d=10、b=c=0 时区间约 ±0.090（未修正会塌缩成 [0,0]）", (() => { const r = newcombePairedDiff(10, 0, 0, 10); return near(r.ci[0], -0.0899, 2e-3) && near(r.ci[1], 0.0899, 2e-3); })());
check("AC-11 Newcombe 在 ad < bc 时不做修正，区间包含点估计", (() => { const r = newcombePairedDiff(0, 1, 5, 0); return r.ci[0] <= r.diff && r.diff <= r.ci[1] && r.ci[1] > 0; })());
check("AC-11 配对对数比在 n=2 时区间很宽（不会假装确定）", (() => { const r = pairedLogRatioCI([2010, 2090], [2040, 2070]); return r.ci[0] < 0.9 && r.ci[1] > 1.1; })());

const mk = (aC, aT, bC, bT) => ({ a: { correct: aC, reasoningTokens: aT }, b: { correct: bC, reasoningTokens: bT } });
const caseBeta = [mk(false, 490, true, 2650), mk(false, 516, true, 3120), mk(false, 510, true, 2890), mk(true, 460, false, 3410), mk(false, 516, true, 2780), mk(false, 480, true, 3050)];
check("AC-11 n=6、准确率 1/6 对 5/6：小样本判 INCONCLUSIVE，机制线索 TOKENS_LOWER", (() => { const j = judgePaired(caseBeta); return j.verdict === "INCONCLUSIVE" && j.mechanism === "TOKENS_LOWER"; })());
const strong = Array.from({ length: 20 }, (_, i) => (i < 12 ? mk(false, 500, true, 3000) : mk(true, 2900, true, 3000)));
check("AC-11 n=20、12 对只有参照侧答对：判 DEGRADED", judgePaired(strong).verdict === "DEGRADED");
const equal = Array.from({ length: 30 }, (_, i) => mk(true, 2000 + (i % 3) * 50, true, 2000 + ((i + 1) % 3) * 50));
check("AC-11 n=30 准确率与推理量都接近：NON_INFERIOR + TOKENS_SIMILAR", (() => { const j = judgePaired(equal); return j.verdict === "NON_INFERIOR" && j.mechanism === "TOKENS_SIMILAR"; })());
const efficient = Array.from({ length: 30 }, (_, i) => mk(true, 900 + (i % 3) * 30, true, 2000 + (i % 3) * 30));
check("AC-11 准确率不变、只是思考更少：仍判 NON_INFERIOR（准确率是能力判决的唯一依据）", (() => { const j = judgePaired(efficient); return j.verdict === "NON_INFERIOR" && j.mechanism === "TOKENS_LOWER"; })());
check("AC-11 n=2 全对：判 INCONCLUSIVE", judgePaired([mk(true, 2010, true, 2040), mk(true, 2090, true, 2070)]).verdict === "INCONCLUSIVE");
check("AC-11 缺失推理词元不按 0 计算，只从机制分析中剔除", (() => { const j = judgePaired([mk(true, null, true, 2000), ...equal]); return j.tokens.excludedMissing === 1 && j.tokens.n === 30 && j.mechanism === "TOKENS_SIMILAR"; })());

/* ---------------- 3. 探针解析、题库、脱敏 ---------------- */

const rerouteStream = [
  { type: "thread.started", thread_id: "t1" },
  { type: "item.completed", item: { id: "i0", type: "error", message: "model rerouted: gpt-6.2-sol -> gpt-6.1-terra (HighRiskCyberActivity)" } },
  { type: "item.completed", item: { id: "i1", type: "agent_message", text: "OK" } },
  { type: "turn.completed", usage: { input_tokens: 10, output_tokens: 1, reasoning_output_tokens: 0 } },
].map((x) => JSON.stringify(x)).join("\n");
check("AC-13 解析 codex exec 输出中的分流事件", (() => { const r = parseExecJsonl(rerouteStream); return r.reroutes.length === 1 && r.reroutes[0].to === "gpt-6.1-terra" && r.lastAgentText === "OK"; })());
check("AC-13 正常输出不误报分流", parseExecJsonl(rerouteStream.split("\n").filter((l) => !l.includes("rerouted")).join("\n")).reroutes.length === 0);

check("AC-13 糖果题真值 21，陷阱含 29", (() => { const c = buildCanonicalCandyProbe(); return c.expectedAnswer === 21 && c.trapAnswers.includes(29); })());
check("AC-13 种子化博弈题闭式解与穷举一致（15 个种子）", () => {
  for (let s = 1001; s <= 1015; s++) {
    const p = buildProceduralTactileProbe(s);
    if (p.expectedAnswer !== solveTactileMinimaxBruteForce(p.metadata.counts)) return false;
  }
  return true;
});
check("AC-13 d3 / d4 计数题能生成有效真值", buildProceduralAutomatonProbe(2026).expectedAnswer > 0 && buildHighCeilingStressProbe(2026).expectedAnswer > 0);
check("AC-13 答案提取取最后一个 JSON", extractIntegerAnswer('draft {"answer": 29}\n{"answer": 21}') === 21);
check("AC-12 同种子题组跨次完全相同（保证跨时间同题配对）", JSON.stringify(buildProbeSet({}).map((p) => p.id)) === JSON.stringify(buildProbeSet({}).map((p) => p.id)) && buildProbeSet({ items: 3 }).map((p) => p.family).join() === "tactile,automaton,stress");

const sample = "ip 203.0.113.57 v6 2001:db8:85a3::8a2e:370:7334 ver 0.171.0-alpha.13.2 ts 2026-12-09T14:02:10.000Z mod codex_app_server::outgoing_message mail a.b@x.com Bearer abcdefghijklmnopqrstu";
check("AC-8 脱敏：IPv4/IPv6/邮箱/令牌被打码，版本号、时间戳、模块路径保持原样", (() => {
  const r = redactText(sample);
  return !r.includes("203.0.113.57") && r.includes("203.0.113.*") && !r.includes("8a2e:370:7334") && !r.includes("a.b@x.com") && !r.includes("abcdefghijklmnopqrstu") &&
    r.includes("0.171.0-alpha.13.2") && r.includes("2026-12-09T14:02:10.000Z") && r.includes("codex_app_server::outgoing_message");
})());

check("AC-8 maskIp 本身打码（不依赖最终脱敏兜底）：IPv4 留前 3 段，压缩写法 IPv6 先展开", maskIp("203.0.113.57") === "203.0.113.*" && maskIp("2001:db8::1") === "2001:db8:0::*" && maskIp("2001:db8:85a3:0:0:8a2e:370:7334") === "2001:db8:85a3::*");

check("AC-8 URL 凭据被替换，回环地址也打码（degrade 不需要看代理指向）", redactText(`proxy ${["http://bob", "pwsecret123@localhost:7890"].join(":")} via 127.0.0.1`) === "proxy http://<cred>@localhost:7890 via 127.0.0.*");

check("AC-12 会话解析跨读块边界：超过 4MB 的单行之后的事件仍被解析", (() => {
  const file = path.join(TMP, "rollout-bigline.jsonl");
  const lines = session({ account: RAW_ACCOUNT, start: END - DAY, events: [{ reasoning: 500, pct: 10, resetsAt: END / 1000 }, { reasoning: 700, pct: 11, resetsAt: END / 1000 }] });
  const big = { timestamp: at(END - DAY + 1000), type: "response_item", payload: { type: "function_call_output", output: "z".repeat(5 << 20) } };
  writeFileSync(file, [lines[0], lines[1], big, lines[2], lines[3]].map((l) => JSON.stringify(l)).join("\n") + "\n");
  const r = parseRolloutFile(file);
  return r.steps.length === 2 && r.steps[1].reasoningTokens === 700;
})());
check("降智解析结果只含本模块用到的字段，不带额度快照与风控命中", ["quota", "flagHits", "suspectedHits"].every((k) => !(k in parseRolloutFile(path.join(flaggedHome, "sessions", "2026", "12", "01", "rollout-fixture-000.jsonl")))));
check("逐行读取：先取完全部行再使用，内容不被后续读块覆盖", () => {
  const file = path.join(TMP, "lines.txt");
  const expected = Array.from({ length: 50 }, (_, i) => `line-${i}-${"x".repeat(i)}`);
  writeFileSync(file, expected.join("\n"));
  return [...readLineBuffers(file, 64)].map(String).join("\n") === expected.join("\n");
});

/* ---------------- 4. history 与默认路径 ---------------- */

const stateA = path.join(TMP, "state-a");
const hist = JSON.parse(runNode(DEGRADE, ["history", "--json", "--out", path.join(TMP, "hist.json"), "--state-dir", stateA], flaggedHome).out);
const g = hist.groups.find((x) => x.model === "gpt-6.1-sol" && x.effort === "high");
check("AC-12 history 按账号拆分：只含当前账号", hist.groups.length > 0 && new Set(hist.groups.map((x) => x.accountHash)).size === 1);
check("AC-12 history 检出推理量下降但只标为线索", g && g.enoughSamples && g.p90Ratio < 0.6 && g.clue.includes("线索"));
check("AC-12 history 列出套餐与客户端版本混杂，并标出最后一条记录是否陈旧", g && g.confounders.some((c) => c.includes("套餐")) && g.confounders.some((c) => c.includes("客户端版本")) && typeof g.stale === "boolean");
const smallHist = JSON.parse(runNode(DEGRADE, ["history", "--json", "--out", path.join(TMP, "hist2.json"), "--state-dir", stateA, "--min-steps", "1000"], flaggedHome).out);
check("AC-12 样本不足时不下结论", smallHist.groups.every((x) => !x.enoughSamples && x.clue.startsWith("样本不足")));

const fakeHome = path.join(TMP, "fake-home");
mkdirSync(fakeHome, { recursive: true });
const isolatedEnv = { ...process.env, USERPROFILE: fakeHome, HOME: fakeHome };
delete isolatedEnv.AI_MODEL_CHECK_STATE;
delete isolatedEnv.CODEX_DEGRADE_CHECK_STATE;
const defaultRun = runNode(DEGRADE, ["history"], flaggedHome, 0, { cwd: TMP, env: isolatedEnv });
check("AC-23 默认报告写到 artifacts/ai-model-check/<时间>/history.json，schema 为 ai-model-check/history@4", () => {
  const dir = path.join(TMP, "artifacts", "ai-model-check");
  const stamp = defaultRun.out.match(/ai-model-check[\\/]+([^\s\\/]+)[\\/]+history\.json/)?.[1];
  const report = stamp && existsSync(path.join(dir, stamp, "history.json")) ? JSON.parse(readFileSync(path.join(dir, stamp, "history.json"), "utf8")) : null;
  return Boolean(report) && report.schema === "ai-model-check/history@4";
});
check("AC-23 状态目录默认 ~/.ai-model-check，环境变量 AI_MODEL_CHECK_STATE 可改，旧变量不再生效", () => {
  const viaEnv = path.join(TMP, "state-env");
  const legacy = path.join(TMP, "state-legacy");
  runNode(DEGRADE, ["history"], flaggedHome, 0, { cwd: TMP, env: { ...isolatedEnv, AI_MODEL_CHECK_STATE: viaEnv, CODEX_DEGRADE_CHECK_STATE: legacy } });
  return existsSync(path.join(fakeHome, ".ai-model-check")) && existsSync(viaEnv) && !existsSync(legacy);
});

/* ---------------- 5. 现场命令的额度门与正式判决门 ---------------- */

for (const sub of ["calibrate", "sentinel", "compare"]) {
  const r = runNode(DEGRADE, [sub, "--state-dir", stateA, "--items", "2"], cleanHome, 3);
  check(`AC-15 ${sub} 未加 --confirm-quota 时退出码 3 且只打印计划`, r.out.includes("--confirm-quota") && r.out.includes('"requests"'));
}
check("AC-15 非法参数早失败（--items abc / --items 0）", runNode(DEGRADE, ["calibrate", "--items", "abc"], cleanHome, 1).status === 1 && runNode(DEGRADE, ["calibrate", "--items", "0"], cleanHome, 1).status === 1);

const stateC = path.join(TMP, "state-c");
mkdirSync(path.join(stateC, "calibration"), { recursive: true });
const acct = hist.account;
writeFileSync(path.join(stateC, "calibration", `${acct}-gpt-6.1-sol-high-vs-low.json`), JSON.stringify({ generatedAt: "2026-12-09T00:00:00Z", highEffort: "high", lowEffort: "low", accuracyRuler: { usable: false }, tokenRuler: { usable: true } }));
check("AC-14 没有匹配的标定：只输出探索数据", formalGate(loadCalibration(stateC, acct, "gpt-6.1-sol", "xhigh")).formal === false);
check("AC-14 标定存在但准确率尺子不合格（只有推理量尺子合格）：仍只输出探索数据", (() => { const c = loadCalibration(stateC, acct, "gpt-6.1-sol", "high"); return c && formalGate(c).formal === false; })());
writeFileSync(path.join(stateC, "calibration", `${acct}-gpt-6.1-sol-high-vs-medium.json`), JSON.stringify({ generatedAt: "2026-12-10T00:00:00Z", highEffort: "high", lowEffort: "medium", accuracyRuler: { usable: true } }));
check("AC-14 取最新的匹配标定；准确率尺子合格才给正式判决", formalGate(loadCalibration(stateC, acct, "gpt-6.1-sol", "high")).formal === true);
const gated = runNode(DEGRADE, ["sentinel", "--state-dir", path.join(TMP, "state-none"), "--items", "2"], cleanHome, 3);
check("AC-14 sentinel 计划中标明本次是否为正式判决", gated.out.includes('"formal": false'));

/** 假 codex：放在 PATH 最前面，读完提示词后按 FAKE_CODEX_STREAM 原样输出，不联网。 */
function fakeCodexEnv(base, events) {
  const bin = path.join(TMP, "fake-bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, "fake-codex.mjs"), 'process.stdin.resume(); process.stdin.on("end", () => process.stdout.write(process.env.FAKE_CODEX_STREAM));\n');
  writeFileSync(path.join(bin, "codex.cmd"), `@"${process.execPath}" "%~dp0fake-codex.mjs"\r\n`);
  writeFileSync(path.join(bin, "codex"), `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/fake-codex.mjs"\n`, { mode: 0o755 });
  const pathKey = Object.keys(base).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
  return { ...base, [pathKey]: `${bin}${path.delimiter}${base[pathKey] ?? ""}`, FAKE_CODEX_STREAM: events.map((e) => JSON.stringify(e)).join("\n") };
}
const turn = (text, extra = []) => [{ type: "thread.started", thread_id: "t-fake" }, ...extra, { type: "item.completed", item: { type: "agent_message", text } }, { type: "turn.completed", usage: { input_tokens: 10, output_tokens: 5, reasoning_output_tokens: 42 } }];
const liveSentinel = (name, events) =>
  JSON.parse(runNode(DEGRADE, ["sentinel", "--items", "1", "--confirm-quota", "--json", "--out", path.join(TMP, `${name}.json`), "--state-dir", path.join(TMP, `state-${name}`)], cleanHome, 0, { cwd: TMP, env: fakeCodexEnv(process.env, events) }).out).record.results[0];
check("AC-15 确认额度后的探针链路（假 codex）：读出答案与推理词元", () => { const r = liveSentinel("live-ok", turn('{"answer": 7}')); return r.ok && r.answer === 7 && r.reasoningTokens === 42 && r.invalidReason === null; });
check("AC-15 调用了工具的样本判无效（假 codex）", () => { const r = liveSentinel("live-tool", turn('{"answer": 7}', [{ type: "item.completed", item: { type: "command_execution" } }])); return r.toolCalls === 1 && r.correct === null && /工具/.test(r.invalidReason); });

// 安装目录是链接到源的 junction / symlink 时，入口判断必须认得出自己，不能静默退出 0。
cpSync(path.join(ROOT, "scripts"), path.join(TMP, "copy", "scripts"), { recursive: true });
symlinkSync(path.join(TMP, "copy"), path.join(TMP, "linked"), "junction");
check("经 junction 调用正常执行", () => JSON.parse(runNode(path.join(TMP, "linked", "scripts", "degrade", "degrade-check.mjs"), ["history", "--json", "--out", path.join(TMP, "linked.json"), "--state-dir", stateA], flaggedHome).out).groups.length === hist.groups.length);

rmSync(TMP, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
