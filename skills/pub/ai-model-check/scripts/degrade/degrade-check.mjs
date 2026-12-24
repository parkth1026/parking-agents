#!/usr/bin/env node
/**
 * degrade 模块：账号是否变笨（ai-model-check）。
 *
 *   history    零额度。按账号 × 模型 × 推理档位比较近期与参照期的推理词元分布；只产出“线索”。
 *   calibrate  先校准尺子：同号 high 对 low（阳性对照）+ high 对 high（阴性对照），
 *              分别验收“准确率尺子”和“推理量尺子”。
 *   sentinel   固定题组定期跑，与自己的首次记录做同题配对，积累真实纵向基线。
 *   compare    同题配对对照：--compare-home 双号交替，或 --save / --against 跨网络、跨时间。
 *
 * 能力判决只看准确率；推理词元只是机制线索。
 * 只有匹配（账号、模型、档位）且准确率尺子合格的标定存在时，sentinel / compare 才给正式判决，否则只输出探索数据。
 * 所有现场命令都必须带 --confirm-quota 才会发请求。
 */

import path from "node:path";
import { readdirSync, readFileSync } from "node:fs";
import {
  appendJsonl,
  DAY_MS,
  finishReport,
  parseArgs,
  quotaGate,
  readJsonl,
  readJsonSafe,
  resolveCodexHome,
  runIfMain,
  writeJson,
} from "../shared/lib-common.mjs";
import { readCodexAuth, runSingleProbe } from "../shared/lib-codex-io.mjs";
import { loadContext, loadSessions, requireInt } from "./lib-common.mjs";
import { judgePaired, median, percentile } from "./lib-stats.mjs";
import {
  buildHighCeilingStressProbe,
  buildLongContextCodeProbe,
  buildProceduralAutomatonProbe,
  buildProceduralTactileProbe,
  extractIntegerAnswer,
} from "./lib-puzzles.mjs";

const SPEC = {
  "codex-home": "string",
  "compare-home": "string",
  "state-dir": "string",
  out: "string",
  account: "string",
  model: "string",
  effort: "string",
  "low-effort": "string",
  items: "number",
  seed: "number",
  families: "list",
  "long-context": "bool",
  save: "string",
  against: "string",
  "recent-days": "number",
  "ref-days": "number",
  "min-steps": "number",
  efforts: "list",
  "acc-margin": "number",
  "token-margin": "number",
  "confirm-quota": "bool",
  "respect-user-config": "bool",
  json: "bool",
  help: "bool",
};

const HELP = `用法: node degrade-check.mjs <history|calibrate|sentinel|compare> [选项]

history（零额度）
  --account <hash|current|all>   默认当前账号
  --efforts high,xhigh           参与比较的推理档位
  --recent-days 3 --ref-days 14  近期窗口与参照窗口长度（近期窗口以该组最后一条记录为终点）
  --min-steps 200                每个窗口最少推理步数

calibrate / sentinel / compare（会发真实请求，必须加 --confirm-quota）
  --model <slug>                 默认 config.toml 的 model
  --effort high                  被测档位（calibrate 的高档）
  --low-effort low               calibrate 的阳性对照档位
  --items N                      题目数量，默认 calibrate/sentinel 6、compare 8（calibrate 每题 3 次请求，其余每侧 1 次）
  --families tactile,automaton,stress  题族；--long-context 追加约 55k 词元长代码题（很贵）
  --seed 20261209                题目种子（sentinel 固定用默认种子，保证跨时间同题）
  --compare-home <dir>           compare：参照账号的 CODEX_HOME，A/B 交替发请求
  --save <file> / --against <file>  compare：保存本次结果 / 与保存的结果配对
  --acc-margin 0.15 --token-margin 0.25  非劣效边界与推理量“相近”边界

通用
  --codex-home <dir>  --state-dir <dir>  --out <file>  --json
`;

const FAMILY_BUILDERS = {
  tactile: (seed) => buildProceduralTactileProbe(seed),
  automaton: (seed) => buildProceduralAutomatonProbe(seed),
  stress: (seed) => buildHighCeilingStressProbe(seed),
};
const DEFAULT_FAMILIES = ["tactile", "automaton", "stress"];
const SENTINEL_SEED = 20261209;

export function buildProbeSet({ items = 6, seed = SENTINEL_SEED, families = DEFAULT_FAMILIES, longContext = false }) {
  const out = [];
  for (let i = 0; i < items; i++) {
    const fam = families[i % families.length];
    const build = FAMILY_BUILDERS[fam];
    if (!build) throw new Error(`未知题族 ${fam}（可选 ${Object.keys(FAMILY_BUILDERS).join(", ")}）`);
    out.push({ ...build(seed + i * 1009), family: fam });
  }
  if (longContext) out.push({ ...buildLongContextCodeProbe(seed + 7777), family: "longctx" });
  return out;
}

/** 跑一道题。执行出错、空回答、调用了工具的样本判为无效（correct = null），不算答错。 */
async function runItem(probe, { model, effort, codexHome, respectUserConfig }) {
  const r = await runSingleProbe({
    prompt: probe.prompt,
    model,
    effort,
    codexHome,
    timeoutMs: probe.family === "longctx" ? 1200000 : 600000,
    respectUserConfig,
  });
  let invalidReason = null;
  if (!r.ok) invalidReason = `执行出错：${r.error}`;
  else if (r.emptyAnswer) invalidReason = "没有最终回答";
  else if (r.toolCalls > 0) invalidReason = `调用了 ${r.toolCalls} 次工具，不是纯推理`;
  const answer = invalidReason ? null : extractIntegerAnswer(r.lastAgentText);
  return {
    id: probe.id,
    family: probe.family,
    model,
    effort,
    ok: r.ok,
    invalidReason,
    correct: invalidReason ? null : answer === probe.expectedAnswer,
    answer,
    expected: probe.expectedAnswer,
    reasoningTokens: typeof r.reasoningTokens === "number" ? r.reasoningTokens : null,
    outputTokens: r.usage?.output_tokens ?? null,
    elapsedMs: r.elapsedMs,
    toolCalls: r.toolCalls,
    reroutes: r.reroutes,
    cyberSignals: r.cyberSignals,
  };
}

function pairById(resultsA, resultsB) {
  const byId = new Map(resultsB.map((r) => [r.id, r]));
  return resultsA.filter((r) => byId.has(r.id)).map((r) => ({ id: r.id, family: r.family, a: r, b: byId.get(r.id) }));
}

/** 有效样本（correct 非 null）的准确率与推理词元中位数。 */
function summarizeResults(results) {
  const valid = results.filter((r) => r.correct !== null);
  return {
    n: valid.length,
    accuracy: valid.length ? valid.filter((r) => r.correct).length / valid.length : null,
    medianTokens: median(valid.map((r) => r.reasoningTokens).filter((x) => typeof x === "number")),
  };
}

function perFamily(results) {
  const families = [...new Set(results.map((r) => r.family))];
  return Object.fromEntries(
    families.map((f) => [f, summarizeResults(results.filter((r) => r.family === f))]).filter(([, v]) => v.n > 0)
  );
}

function invalidSummary(results) {
  const bad = results.filter((r) => r.correct === null);
  return { total: results.length, invalid: bad.length, reasons: bad.map((r) => `${r.id}: ${r.invalidReason}`) };
}

/** 每个现场子命令结尾都要报告：剔除了哪些无效样本、探针过程中有没有出现分流。 */
function probeIssueLines(results) {
  const L = [];
  const inv = invalidSummary(results);
  if (inv.invalid) L.push(`无效样本 ${inv.invalid} 个（执行出错 / 空回答 / 调用工具），已从判决中剔除：${inv.reasons.join("; ")}`);
  const reroutes = results.flatMap((r) => (r.reroutes || []).map((x) => `${r.id}: ${x.from} -> ${x.to} (${x.reason})`));
  if (reroutes.length) L.push(`！探针过程中出现分流: ${reroutes.join("; ")}`);
  return L;
}

function calibrationFile(stateDir, accountHash, model, effort, low) {
  return path.join(stateDir, "calibration", `${accountHash}-${model}-${effort}-vs-${low}.json`);
}

/** 找与（账号、模型、档位）匹配的最新标定；没有则返回 null。 */
export function loadCalibration(stateDir, accountHash, model, effort) {
  const dir = path.join(stateDir, "calibration");
  const prefix = `${accountHash}-${model}-${effort}-vs-`;
  let files;
  try {
    files = readdirSync(dir).filter((f) => f.startsWith(prefix) && f.endsWith(".json"));
  } catch {
    return null;
  }
  const cals = files
    .map((f) => readJsonSafe(path.join(dir, f)))
    .filter(Boolean)
    .sort((a, b) => String(b.generatedAt).localeCompare(String(a.generatedAt)));
  return cals[0] || null;
}

export function formalGate(cal) {
  if (!cal) return { formal: false, why: "没有匹配（账号、模型、档位）的标定：结果只是探索数据，先跑 calibrate。" };
  if (!cal.accuracyRuler?.usable) return { formal: false, why: `匹配的标定（${cal.generatedAt}）没有证明准确率尺子可用：结果只是探索数据，不能作为能力判决。` };
  return { formal: true, why: `已通过准确率标定（${cal.generatedAt}，${cal.highEffort} 对 ${cal.lowEffort}）。` };
}

/* ------------------------------ history ------------------------------ */

function historyClue(enough, p90Ratio, minSteps) {
  if (!enough) return `样本不足（每段至少 ${minSteps} 步）`;
  if (p90Ratio !== null && p90Ratio <= 0.6) return "推理量明显下降（线索）";
  return "未见明显下降";
}

export function analyzeHistory(sessions, { account, efforts = ["high", "xhigh"], recentDays = 3, refDays = 14, minSteps = 200, now = Date.now() }) {
  const buckets = {};
  for (const s of sessions) {
    if (account !== "all" && s.accountHash !== account) continue;
    for (const st of s.steps) {
      if (!st.ts || !efforts.includes(st.effort)) continue;
      const key = `${s.accountHash}|${st.model}|${st.effort}`;
      (buckets[key] ||= []).push({ ...st, cliVersion: s.cliVersion });
    }
  }
  const groups = [];
  for (const [key, steps] of Object.entries(buckets)) {
    const [accountHash, model, effort] = key.split("|");
    steps.sort((a, b) => a.ts - b.ts);
    const end = steps[steps.length - 1].ts;
    const recentStart = end - recentDays * DAY_MS;
    const refStart = recentStart - refDays * DAY_MS;
    const recent = steps.filter((s) => s.ts > recentStart && s.ts <= end);
    const ref = steps.filter((s) => s.ts > refStart && s.ts <= recentStart);
    const summarize = (arr) => {
      const sorted = arr.map((s) => s.reasoningTokens).sort((a, b) => a - b);
      return {
        steps: arr.length,
        p50: percentile(sorted, 0.5),
        p90: percentile(sorted, 0.9),
        plans: [...new Set(arr.map((s) => s.planType).filter(Boolean))],
        cliVersions: [...new Set(arr.map((s) => s.cliVersion).filter(Boolean))],
      };
    };
    const R = summarize(recent);
    const F = summarize(ref);
    const confounders = [];
    if (R.plans.join() !== F.plans.join()) confounders.push(`套餐不同（参照期 ${F.plans.join("/") || "?"}，近期 ${R.plans.join("/") || "?"}）`);
    if (R.cliVersions.join() !== F.cliVersions.join()) confounders.push(`客户端版本不同（${F.cliVersions.join("/") || "?"} -> ${R.cliVersions.join("/") || "?"}），系统提示词可能已变`);
    confounders.push("两个时间段做的工作内容不同，推理量天然会变");
    const enough = R.steps >= minSteps && F.steps >= minSteps;
    const p90Ratio = enough && F.p90 ? R.p90 / F.p90 : null;
    const staleDays = (now - end) / DAY_MS;
    groups.push({
      accountHash,
      model,
      effort,
      reference: { from: new Date(refStart).toISOString().slice(0, 10), ...F },
      recent: { from: new Date(recentStart).toISOString().slice(0, 10), to: new Date(end).toISOString().slice(0, 10), ...R },
      recentEndsAtLastRecord: true,
      stale: staleDays > 7,
      p50Ratio: enough && F.p50 ? R.p50 / F.p50 : null,
      p90Ratio,
      enoughSamples: enough,
      clue: historyClue(enough, p90Ratio, minSteps),
      confounders,
    });
  }
  groups.sort((a, b) => b.recent.steps - a.recent.steps);
  return {
    groups,
    reading:
      "历史统计只能提供线索：推理词元不等于能力，两个时间段的工作内容、套餐、客户端版本都可能不同；“近期”是该组最后一条记录之前的几天，不一定是今天。要下结论，请用 sentinel 或 compare 做同题配对。",
  };
}

/* ------------------------------ main ------------------------------ */

function fmtJudge(j) {
  const a = j.accuracy;
  const t = j.tokens;
  return [
    `  判决: ${j.verdict}    机制线索: ${j.mechanism ?? "-"}`,
    `  准确率 A ${a.accA === null ? "-" : (a.accA * 100).toFixed(0) + "%"} / B ${a.accB === null ? "-" : (a.accB * 100).toFixed(0) + "%"}（n=${a.n}，差值区间 [${a.ci[0].toFixed(2)}, ${a.ci[1].toFixed(2)}]，McNemar p=${a.mcnemarP.toFixed(3)}）`,
    `  推理词元比 A/B ${t.point === null || t.point === undefined ? "-" : t.point.toFixed(2)}${t.ci ? `（95% 区间 [${t.ci[0].toFixed(2)}, ${t.ci[1].toFixed(2)}]）` : ""}`,
    ...j.reasons.map((r) => `  · ${r}`),
  ].join("\n");
}

// 未过正式判决门时直接改写 verdict（加 EXPLORATORY_ 前缀），让只读 verdict 的下游也无法把探索数据当正式结论。
function withGate(judged, gate) {
  if (!judged) return null;
  return { ...judged, formal: gate.formal, gateReason: gate.why, verdict: gate.formal ? judged.verdict : `EXPLORATORY_${judged.verdict}` };
}

export async function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv, SPEC);
  const cmd = opts._[0];
  if (opts.help || !cmd) {
    console.log(HELP);
    return 0;
  }
  requireInt("items", opts.items, 1, 200);
  requireInt("min-steps", opts.minSteps, 1, 1e7);
  for (const k of ["recentDays", "refDays"]) if (opts[k] !== undefined && !(opts[k] > 0)) throw new Error(`--${k === "recentDays" ? "recent-days" : "ref-days"} 必须大于 0`);
  for (const k of ["accMargin", "tokenMargin"]) if (opts[k] !== undefined && !(opts[k] > 0 && opts[k] < 1)) throw new Error("边界参数必须在 (0, 1) 之间");

  const { codexHome, stateDir, accountHash, planType, account, defaultModel } = loadContext(opts);
  const model = opts.model || defaultModel;
  const effort = opts.effort || "high";
  const margins = { accMargin: opts.accMargin, tokenMargin: opts.tokenMargin };
  const run = { model, codexHome, respectUserConfig: Boolean(opts.respectUserConfig) };

  if (cmd === "history") {
    const h = analyzeHistory(loadSessions(codexHome), {
      account,
      efforts: opts.efforts,
      recentDays: opts.recentDays,
      refDays: opts.refDays,
      minSteps: opts.minSteps,
    });
    const L = [`== degrade / history（零额度，只产出线索）账号 ${account} ==`];
    for (const g of h.groups.slice(0, 12)) {
      L.push(`${g.model} | ${g.effort} | 账号 ${g.accountHash}${g.stale ? "  （最后一条记录已超过 7 天）" : ""}`);
      L.push(`  参照 ${g.reference.from}起 ${g.reference.steps} 步 P50 ${g.reference.p50 ?? "-"} P90 ${g.reference.p90 ?? "-"}  ->  近期 ${g.recent.from}..${g.recent.to} ${g.recent.steps} 步 P50 ${g.recent.p50 ?? "-"} P90 ${g.recent.p90 ?? "-"}`);
      L.push(`  ${g.clue}${g.p90Ratio !== null ? `（P90 比 ${g.p90Ratio.toFixed(2)}）` : ""}；混杂: ${g.confounders.join("；")}`);
    }
    L.push("", h.reading);
    finishReport(opts, { schema: "ai-model-check/history@4", generatedAt: new Date().toISOString(), account, ...h }, L.join("\n"), "history");
    return 0;
  }

  if (!model) throw new Error("无法确定模型，请用 --model 指定");

  if (cmd === "calibrate") {
    const families = opts.families || DEFAULT_FAMILIES;
    const seed = opts.seed ?? SENTINEL_SEED;
    const items = opts.items ?? 6;
    const probes = buildProbeSet({ items, seed, families, longContext: opts.longContext });
    const low = opts.lowEffort || "low";
    if (!quotaGate(opts, { command: "calibrate", model, high: effort, low, items: probes.map((p) => p.id), requests: probes.length * 3 })) return 3;
    const arms = { h1: [], lo: [], h2: [] };
    for (let i = 0; i < probes.length; i++) {
      const order = i % 2 === 0 ? ["h1", "lo", "h2"] : ["lo", "h2", "h1"];
      for (const o of order) arms[o].push(await runItem(probes[i], { ...run, effort: o === "lo" ? low : effort }));
    }
    const { h1: high1, lo: lowR, h2: high2 } = arms;
    const positive = judgePaired(pairById(lowR, high1), margins);
    const negative = judgePaired(pairById(high2, high1), margins);
    const ruler = (detects) => {
      const positiveDetected = detects(positive);
      const negativeFalseAlarm = detects(negative);
      return { usable: positiveDetected && !negativeFalseAlarm, positiveDetected, negativeFalseAlarm };
    };
    const accuracyRuler = ruler((j) => j.verdict === "DEGRADED");
    const tokenRuler = ruler((j) => j.mechanism === "TOKENS_LOWER");
    const famHigh = perFamily(high1.concat(high2));
    const famLow = perFamily(lowR);
    const discriminating = Object.keys(famHigh).filter(
      (f) => famLow[f] && famHigh[f].accuracy - famLow[f].accuracy >= 0.3
    );
    const calibration = {
      schema: "ai-model-check/calibration@4",
      generatedAt: new Date().toISOString(),
      accountHash,
      model,
      highEffort: effort,
      lowEffort: low,
      probeConfig: { items, seed, families, longContext: Boolean(opts.longContext) },
      items: probes.map((p) => ({ id: p.id, family: p.family })),
      perFamily: { high: famHigh, low: famLow },
      accuracyDiscriminatingFamilies: discriminating,
      accuracyRuler,
      tokenRuler,
      positiveControl: positive,
      negativeControl: negative,
      invalid: { high1: invalidSummary(high1), low: invalidSummary(lowR), high2: invalidSummary(high2) },
      limitations: [
        "单次阴性对照没有报警，不能证明误报率低；要估计误报率需要多个独立种子重复。",
        "用这批数据挑出的题族，不能再用同一批数据证明它们有效；需要留出新种子验证。",
        "标定只证明能分开“降一档”；比降一档更轻的降级可能测不出来。",
      ],
      raw: { high1, low: lowR, high2 },
    };
    writeJson(calibrationFile(stateDir, accountHash, model, effort, low), calibration);
    const L = [
      `== degrade / calibrate  ${model}  ${effort} 对 ${low}  （${probes.length} 题）==`,
      `阳性对照（${low} 当待测侧，${effort} 当参照侧）—— 应该检出:`,
      fmtJudge(positive),
      `阴性对照（${effort} 对 ${effort}）—— 不应该检出:`,
      fmtJudge(negative),
      `准确率尺子: ${accuracyRuler.usable ? "合格" : "不合格"}（阳性${accuracyRuler.positiveDetected ? "检出" : "未检出"}，阴性${accuracyRuler.negativeFalseAlarm ? "误报" : "未误报"}）`,
      `推理量尺子: ${tokenRuler.usable ? "合格" : "不合格"}（阳性${tokenRuler.positiveDetected ? "检出" : "未检出"}，阴性${tokenRuler.negativeFalseAlarm ? "误报" : "未误报"}）`,
      `准确率有区分力的题族: ${discriminating.join(", ") || "无"}`,
      accuracyRuler.usable
        ? "结论: 准确率尺子在当前样本量下能分开“降一档”，sentinel / compare 可以给出正式能力判决（限于这些题型、这个模型与档位）。"
        : "结论: 准确率尺子不合格。sentinel / compare 仍可运行，但只输出探索数据，不给正式能力判决；可加大 --items 或换题族后重新标定。",
      ...calibration.limitations.map((x) => `注: ${x}`),
    ];
    L.push(...probeIssueLines(high1.concat(lowR, high2)));
    finishReport(opts, calibration, L.join("\n"), "calibrate");
    return 0;
  }

  if (cmd === "sentinel") {
    const cal = loadCalibration(stateDir, accountHash, model, effort);
    const gate = formalGate(cal);
    const families = opts.families || (cal?.accuracyDiscriminatingFamilies?.length ? cal.accuracyDiscriminatingFamilies : DEFAULT_FAMILIES);
    const probes = buildProbeSet({ items: opts.items ?? 6, seed: SENTINEL_SEED, families, longContext: opts.longContext });
    if (!quotaGate(opts, { command: "sentinel", model, effort, families, items: probes.map((p) => p.id), requests: probes.length, formal: gate.formal })) return 3;
    const results = [];
    for (const p of probes) results.push(await runItem(p, { ...run, effort }));
    const logPath = path.join(stateDir, "sentinel", `${accountHash}.jsonl`);
    const familyKey = families.join(",");
    const prior = readJsonl(logPath).filter((x) => x.model === model && x.effort === effort && (x.families || DEFAULT_FAMILIES).join(",") === familyKey);
    const record = { runId: new Date().toISOString(), accountHash, planType, model, effort, families, results };
    appendJsonl(logPath, record);
    const baseline = prior[0] || null;
    const vsBaseline = baseline ? withGate(judgePaired(pairById(results, baseline.results), margins), gate) : null;
    const trend = [...prior, record].map((r) => ({ runId: r.runId, planType: r.planType, ...summarizeResults(r.results) }));
    const L = [`== degrade / sentinel  ${model} ${effort}  题族 ${families.join(",")} ==`, gate.why];
    for (const t of trend) L.push(`  ${t.runId.slice(0, 16)} ${t.planType || "?"}  准确率 ${t.accuracy === null ? "-" : (t.accuracy * 100).toFixed(0) + "%"}  推理中位数 ${t.medianTokens ?? "-"}  n=${t.n}`);
    if (vsBaseline) {
      L.push(`对比基线 ${baseline.runId.slice(0, 16)}:`, fmtJudge(vsBaseline));
      L.push("注: 每次运行都是一次新检验，长期反复运行时偶发的误报会累积；出现 DEGRADED 时，先用 compare 换新种子复测确认。");
    } else {
      L.push("这是第一次记录，已存为基线。之后定期运行（或怀疑变笨时运行），会与基线同题配对。");
    }
    L.push(...probeIssueLines(results));
    finishReport(opts, { schema: "ai-model-check/sentinel@4", record, trend, vsBaseline, gate }, L.join("\n"), "sentinel");
    return 0;
  }

  if (cmd === "compare") {
    const probes = buildProbeSet({ items: opts.items ?? 8, seed: opts.seed ?? SENTINEL_SEED, families: opts.families || DEFAULT_FAMILIES, longContext: opts.longContext });
    const saved = opts.against ? JSON.parse(readFileSync(opts.against, "utf8")) : null;
    if (saved && (saved.model !== model || saved.effort !== effort)) {
      throw new Error(`保存的结果是 ${saved.model}/${saved.effort}，与本次 ${model}/${effort} 不一致，不能配对`);
    }
    const bHome = opts.compareHome ? resolveCodexHome(opts.compareHome) : null;
    if (bHome) readCodexAuth(bHome); // 登记参照账号的凭据，供脱敏使用
    const gate = formalGate(loadCalibration(stateDir, accountHash, model, effort));
    const requests = probes.length * (bHome ? 2 : 1);
    if (!quotaGate(opts, { command: "compare", model, effort, items: probes.map((p) => p.id), requests, referenceHome: Boolean(bHome), against: opts.against || null, formal: gate.formal })) return 3;
    const A = [];
    const B = [];
    const sides = [{ out: A, home: codexHome }];
    if (bHome) sides.push({ out: B, home: bHome });
    for (let i = 0; i < probes.length; i++) {
      // 奇数题先跑参照侧，对冲时段波动。
      for (const side of i % 2 === 1 ? [...sides].reverse() : sides) {
        side.out.push(await runItem(probes[i], { ...run, effort, codexHome: side.home }));
      }
    }
    if (opts.save) writeJson(path.resolve(opts.save), { schema: "ai-model-check/saved-run@4", savedAt: new Date().toISOString(), accountHash, model, effort, results: A });
    const reference = bHome ? B : saved?.results || null;
    const judged = reference ? withGate(judgePaired(pairById(A, reference), margins), gate) : null;
    const L = [`== degrade / compare  ${model} ${effort}  ${bHome ? "双号交替" : saved ? `对照保存结果 ${saved.savedAt}` : "仅采集"} ==`, gate.why];
    if (judged) L.push("A = 本号/本次，B = 参照:", fmtJudge(judged));
    else L.push(`已采集 ${A.length} 题${opts.save ? `并保存到 ${opts.save}` : ""}；用 --against 与之配对。`);
    if (judged && bHome) L.push("注意：A 与 B 有差异只说明两个账号得到的服务不同；归因到“风控标记”还需要排除套餐、实验分组、地区等差异。");
    L.push(...probeIssueLines(A.concat(B)));
    finishReport(opts, { schema: "ai-model-check/compare@4", generatedAt: new Date().toISOString(), model, effort, gate, judged, A, B: bHome ? B : null, against: opts.against || null }, L.join("\n"), "compare");
    return 0;
  }

  throw new Error(`未知子命令 ${cmd}`);
}

runIfMain(import.meta.url, main);
