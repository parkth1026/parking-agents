#!/usr/bin/env node
/**
 * ai-model-check / env：OpenAI (Codex)、Anthropic (Claude Code)、Google (Antigravity / Gemini) 风控环境体检。
 *
 * 默认：读本机配置（零网络）+ 向三家自己的域名各发一个轻量请求看真实出口（零额度，不经第三方）。
 * Codex 另给按账号归属的官方风控证据（E1–E3）与 E5 周额度上涨线索（只读会话记录，零额度）。
 * 需要用户同意才加：--ip（把出口 IP 发给 ipinfo.io / ipapi.is）、--probe --confirm-quota（Codex 分流探针，耗少量额度）。
 */

import path from "node:path";
import { readFileSync } from "node:fs";
import { DAY_MS, maskIp, parseArgs, readJsonl, resolveCodexHome, resolveStateDir, runIfMain } from "../shared/lib-common.mjs";
import { appendJsonl, finishReport, quotaGate } from "./lib-common.mjs";
import { httpsGet, lookupFakeIp, probeExits, readProxyEnv, resolveProxy } from "./lib-net.mjs";
import { inspectBinaries, inspectClaude, inspectGoogle, readDns, readLocale, readSystemProxy } from "./lib-local.mjs";
import { analyzeQuota, assessCodexEvidence, inspectCodex, loadSessions, pickProbeModels, runRerouteProbe, scanLogDatabases } from "./lib-codex.mjs";
import { assessVendor, detectExitSplit, historyEntry, normalizeReputation, VENDORS } from "./lib-risk.mjs";

const SPEC = {
  platforms: "list",
  offline: "bool",
  ip: "bool",
  probe: "bool",
  "confirm-quota": "bool",
  models: "list",
  pooled: "list",
  "billing-country": "string",
  "codex-home": "string",
  account: "string",
  home: "string",
  "state-dir": "string",
  out: "string",
  fixture: "string",
  json: "bool",
  help: "bool",
};

const HELP = `用法: node env-check.mjs [选项]

默认（零额度、不经第三方）：读本机三家配置与系统代理/DNS/时区，并向 chatgpt.com、api.openai.com、
claude.ai、api.anthropic.com 请求 /cdn-cgi/trace（Cloudflare 回显真实出口地区），测 Google 两个端点连通性。

  --platforms a,b           只看部分厂商：openai(codex) / anthropic(claude) / google(antigravity,gemini)
  --offline                 完全不联网，只做本机检查
  --ip                      【需用户同意】把出口 IP 发给 ipinfo.io（设了 IPAPI_KEY 时另发 ipapi.is）查机房与信誉
  --probe                   【需用户同意】Codex 分流探针：每个模型 1 次极短请求（耗少量额度）；
                            不加 --confirm-quota 时只打印计划并以退出码 3 结束
  --models a,b              探针模型（默认：近 14 天最常用的 3 个）
  --pooled none|a,b         哪些厂商的账号放进过共享/转售池（用户自报）
  --billing-country XX      订阅账单国家（ISO 两位代码，用户自报）
  --codex-home <dir>        目标 CODEX_HOME（默认 $CODEX_HOME 或 ~/.codex）
  --account <hash|current>  Codex 官方证据与 E5 额度线索归属的账号（8 位哈希，可取自身份核对 list 的账号标签）；
                            默认当前登录账号。--probe 只能用登录账号发请求，不能与 <hash> 同时使用（可与 current 同用）
  --home <dir>              读取 Claude / Google 配置用的用户目录（默认本机用户目录）
  --state-dir <dir>         出口历史目录（默认 ~/.ai-model-check，环境变量 AI_MODEL_CHECK_STATE）
  --out <file>              报告 JSON 路径（默认 artifacts/ai-model-check/<时间>/env.json）
  --json                    终端只输出 JSON
`;

const ALIAS = { openai: "openai", codex: "openai", anthropic: "anthropic", claude: "anthropic", google: "google", antigravity: "google", gemini: "google", agy: "google" };

function vendorList(list, flag) {
  return list.map((x) => {
    const v = ALIAS[x.toLowerCase()];
    if (!v) throw new Error(`${flag} 不认识 "${x}"，可选 openai / anthropic / google`);
    return v;
  });
}

async function lookupReputation(ip, env) {
  const get = async (host, p) => {
    const r = await httpsGet(host, p, { route: resolveProxy(host, env), timeoutMs: 8000 });
    if (!r.ok || r.status !== 200) return { error: r.error || `HTTP ${r.status}` };
    try {
      return { json: JSON.parse(r.body) };
    } catch {
      return { error: "响应不是 JSON" };
    }
  };
  const [ipinfo, ipapi] = await Promise.all([
    get("ipinfo.io", `/${encodeURIComponent(ip)}/json`),
    env.IPAPI_KEY ? get("api.ipapi.is", `/?q=${encodeURIComponent(ip)}&key=${encodeURIComponent(env.IPAPI_KEY)}`) : null,
  ]);
  if (ipinfo.error && !ipapi?.json) return { error: `ipinfo.io 查询失败：${ipinfo.error}` };
  return normalizeReputation({ ipinfo: ipinfo.json || null, ipapi: ipapi?.json || null });
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const opts = parseArgs(argv, SPEC);
  if (opts.help) {
    console.log(HELP);
    return 0;
  }
  if (opts._.length) throw new Error(`不接受位置参数：${opts._.join(" ")}。选项要带 --，例如 --offline；用 --help 看全部选项`);
  const vendors = opts.platforms?.length ? [...new Set(vendorList(opts.platforms, "--platforms"))] : Object.keys(VENDORS);
  const pooled = !opts.pooled ? null : opts.pooled.length === 1 && opts.pooled[0] === "none" ? new Set() : new Set(vendorList(opts.pooled, "--pooled"));
  if (opts.billingCountry && !/^[A-Za-z]{2}$/.test(opts.billingCountry)) throw new Error("--billing-country 需要 ISO 两位国家代码");
  const billingCountry = opts.billingCountry?.toUpperCase() || null;
  if (opts.probe && !vendors.includes("openai")) throw new Error("--probe 只适用于 OpenAI / Codex");
  if (opts.account && !/^[0-9a-f]{8}$/.test(opts.account) && opts.account !== "current") throw new Error("--account 需要 8 位账号哈希或 current");
  if (opts.account && !vendors.includes("openai")) throw new Error("--account 只适用于 OpenAI / Codex");
  // 探针经 --codex-home 的登录态发请求，结果只能归属登录账号；指定别的账号时探针结论会被错挂到那个账号上。
  if (opts.probe && opts.account && opts.account !== "current") throw new Error("--probe 只能用当前登录账号发请求，不能与 --account <哈希> 同时使用；要探针别的账号，把 --codex-home 指向它的目录");
  if (opts.offline && (opts.ip || opts.probe)) throw new Error("--offline 不能与 --ip / --probe 同时使用");
  const fixture = opts.fixture ? JSON.parse(readFileSync(opts.fixture, "utf8")) : null;
  const home = opts.home ? path.resolve(opts.home) : undefined;

  // 1. 本机（零网络）。先读配置，凭据登记进脱敏表后再做任何输出。
  const codexHome = resolveCodexHome(opts.codexHome, env);
  const codex = inspectCodex(codexHome);
  const claude = inspectClaude({ home, env });
  const google = inspectGoogle({ home, env });
  const sessions = vendors.includes("openai") ? loadSessions(codexHome) : [];
  // Codex 官方证据与 E5 额度线索归属的账号：默认当前登录账号，--account 可换成会话记录里的别的账号。
  const accountHash = !opts.account || opts.account === "current" ? codex.accountHash : opts.account;
  const accountSource = accountHash === codex.accountHash ? "login" : "flag";
  // 账号 ID 未知时没有“自己的会话”：两个“未知”不代表同一个账号。
  const mine = accountHash === "unknown" ? [] : sessions.filter((s) => s.accountHash === accountHash);
  if (accountSource === "flag" && !mine.length) {
    throw new Error(`这个 codexHome 里没有账号 ${accountHash} 的会话记录。核对 --codex-home，或用身份核对的 list 查看账号标签`);
  }

  // 2. 额度门：放在任何联网动作之前
  let probeModels = null;
  if (opts.probe) {
    probeModels = opts.models?.length ? opts.models : pickProbeModels(sessions, accountHash, codex.model);
    const plan = { command: "env-check --probe", models: probeModels, effort: "low", requests: probeModels.length };
    if (!probeModels.length) throw new Error("找不到可探测的模型，请用 --models 指定");
    if (!quotaGate(opts, plan)) return 3;
  }

  const system = {
    envProxy: Object.fromEntries(Object.entries(readProxyEnv(env)).map(([k, v]) => [k, k === "NO_PROXY" ? v : safeProxyDisplay(v)])),
    sysProxy: fixture?.sysProxy ?? readSystemProxy(),
    dns: fixture?.dns ?? readDns(),
    locale: fixture?.locale ?? readLocale(),
    fakeIp: null,
  };
  const binaries = inspectBinaries(env);

  // 3. 三家官方域名出口（第一方，零额度）
  let exits = null;
  if (!opts.offline) {
    const vendorEnv = { anthropic: claude.proxyEnv, google: google.proxyEnv };
    // fake-ip 只在直连时有意义（判断是否被 TUN 接管）；走代理时不做本机 DNS 查询
    const direct = resolveProxy("chatgpt.com", env).mode === "direct";
    [exits, system.fakeIp] = fixture
      ? [fixture.exits ?? null, fixture.fakeIp ?? null]
      : await Promise.all([probeExits({ env, vendorEnv }), direct ? lookupFakeIp() : null]);
  }

  // 4. 第三方信誉（只有 --ip）
  const reputation = {};
  if (opts.ip && exits) {
    const ips = [...new Set(exits.targets.map((t) => t.trace?.ip).filter(Boolean))];
    for (const ip of ips) {
      reputation[ip] = fixture ? (fixture.reputation?.[ip] ? normalizeReputation(fixture.reputation[ip]) : { error: "夹具里没有该 IP" }) : await lookupReputation(ip, env);
    }
  }

  // 5. Codex 官方证据与 E5 额度线索（都按 accountHash 归属）
  let codexEvidence = null;
  let codexAccounts30d = null;
  let quota = null;
  if (vendors.includes("openai") && codex.present) {
    let probe = { ran: false };
    if (probeModels) {
      const results = [];
      for (const model of probeModels) results.push(await runRerouteProbe({ model, codexHome }));
      probe = { ran: true, at: new Date().toISOString(), results };
    }
    const logs = await scanLogDatabases(codexHome, sessions, accountHash);
    quota = analyzeQuota(sessions, accountHash);
    codexEvidence = {
      accountHash,
      accountSource,
      ...assessCodexEvidence({ logs, sessionHits: mine.flatMap((s) => s.flagHits), suspectedHits: mine.flatMap((s) => s.suspectedHits), probe }),
      probe,
      sessionFlagHits: mine.flatMap((s) => s.flagHits).slice(0, 20),
      logs,
    };
    const orphanHits = sessions.filter((s) => s.accountHash === "unknown").reduce((n, s) => n + s.flagHits.length + s.suspectedHits.length, 0);
    if (orphanHits) codexEvidence.notes.push(`没有账号 ID 的会话里有 ${orphanHits} 条提到风控的记录，无法归属到任何账号，不作为证据`);
    // E5 只是线索：只写进 notes，不进 confirmed，不改判决。
    if (quota.unexplained.length) codexEvidence.notes.push(`E5 线索：${quota.unexplained.length} 个周额度窗口的上涨无法用本机记录解释（不是证据，见 caveats）`);
    const since = Date.now() - 30 * DAY_MS;
    const recent = sessions.filter((s) => s.lastTs >= since);
    const known = new Set(recent.map((s) => s.accountHash).filter((h) => h !== "unknown"));
    // 近期会话全都认不出账号时，数量是未知，不是 0。
    codexAccounts30d = !sessions.length || (recent.length && !known.size) ? null : known.size;
  }

  // 6. 出口历史
  const stateDir = resolveStateDir(opts.stateDir);
  const historyPath = path.join(stateDir, "exit-history.jsonl");
  const entry = historyEntry(exits);
  if (entry) appendJsonl(historyPath, entry);
  const history = readJsonl(historyPath);

  // 7. 风险分层
  const otherRelays = [];
  if (claude.relay?.local) otherRelays.push(`Claude Code 指向本机转发 ${claude.relay.host}`);
  const infos = { openai: codex, anthropic: claude, google };
  const assessments = vendors.map((v) =>
    assessVendor(v, { info: infos[v], exits, system, reputation, history, pooled, billingCountry, codexAccounts30d, wrappers: binaries.wrappers, otherRelays: v === "anthropic" ? [] : otherRelays })
  );

  const report = {
    schema: "ai-model-check/env@1",
    generatedAt: new Date().toISOString(),
    mode: { offline: Boolean(opts.offline), ip: Boolean(opts.ip), probe: Boolean(opts.probe), fixture: Boolean(fixture) },
    local: { codex, claude, google, binaries },
    system,
    exits: exits ? sanitizeExits(exits) : null,
    exitSplit: detectExitSplit(exits),
    reputation: Object.values(reputation),
    vendors: assessments,
    codexEvidence,
    quota,
    meaning:
      "关注级别是启发式的，表示被拦截、封禁或标记的可能性，不是概率，也不是“已被降智”的证据。公开资料里 IP 问题的已知后果是拒绝访问或封号，没有一手资料表明 IP 会导致静默降智；想知道是否变笨要用 scripts/degrade/degrade-check.mjs 做同题对照。",
    browserChecklist: BROWSER_CHECKLIST,
  };
  finishReport(opts, report, renderHuman(report));
  return 0;
}

function safeProxyDisplay(v) {
  try {
    const u = new URL(/:\/\//.test(v) ? v : `http://${v}`);
    return `${u.protocol}//${u.hostname}:${u.port || "(默认)"}`;
  } catch {
    return "<无法解析>";
  }
}

/** 报告里的出口：IP 只留打码形式。 */
function sanitizeExits(exits) {
  const strip = (t) => (t ? { ...t, ip: undefined, maskedIp: maskIp(t.ip) } : t);
  return {
    targets: exits.targets.map((t) => ({ ...t, trace: strip(t.trace) })),
    dualStack: exits.dualStack?.map((d) => ({ ...d, trace: strip(d.trace) })) ?? null,
    dualStackSkipped: exits.dualStackSkipped ?? null,
  };
}

/** E5 周额度窗口（线索）：最近 10 个窗口、套餐变化与误报来源。没有窗口时只说一句，不铺开 caveats。 */
function renderQuota(quota) {
  const L = ["    [E5 周额度窗口，线索]（上涨% / 本机百万词元 / 按同套餐基线应涨%）"];
  if (!quota.windows.length) return [...L, "      本机会话记录里没有周额度快照"];
  for (const w of quota.windows.slice(-10)) {
    const tag = w.crossPlan ? "  （跨套餐，不判断）" : w.unexplainedRise ? "  <- 无法解释的上涨" : "";
    L.push(`      ${w.from.slice(0, 16)}  ${w.planTypes.join("/") || "?"}  ${String(w.risePercent).padStart(3)}% / ${String(w.localMtok).padStart(6)} / ${w.expectedRise ?? "-"}${tag}`);
  }
  if (quota.planTimeline.length) L.push(`      套餐变化: ${quota.planTimeline.map((p) => `${p.since.slice(0, 10)} ${p.planType}`).join(" -> ")}`);
  for (const c of quota.caveats) L.push(`      注: ${c}`);
  return L;
}

export const BROWSER_CHECKLIST = [
  "只在准备用浏览器注册、绑卡或重新 OAuth 登录时需要：",
  "1. 在同一台机器的日常浏览器打开 https://chatgpt.com/cdn-cgi/trace 与 https://claude.ai/cdn-cgi/trace，对比 loc 与本报告的 CLI 出口地区是否一致；不一致说明浏览器与 CLI 走了不同出口。",
  "2. 浏览器时区、语言与出口地区差别过大时，按需在 checkcc.org 一类页面复核 WebRTC 泄漏与浏览器时区（第三方页面，会看到你的 IP）。",
  "3. Codex 用户另需人工登录 ChatGPT 网页端，在 Codex 用量分析里看按模型统计的实际用量（E4）。",
];

function renderHuman(r) {
  const L = ["== AI 风控环境体检 =="];
  L.push("");
  L.push("[网络出口]");
  if (!r.exits) L.push("  离线模式：未探测");
  else {
    for (const t of r.exits.targets) {
      const route = t.route.mode === "proxy" ? `代理 ${t.route.via}（${t.route.fromVar}）` : t.route.mode === "direct" ? `直连${t.route.reason === "NO_PROXY 命中" ? "（NO_PROXY）" : ""}` : t.route.reason;
      const what = t.kind === "trace" ? (t.ok ? `${t.trace?.loc || "?"} colo ${t.trace?.colo || "?"}` : `失败 ${t.error}`) : t.ok ? `可连通 HTTP ${t.status}` : `连不上 ${t.error}`;
      L.push(`  ${t.host.padEnd(34)} ${what.padEnd(22)} ${String(t.elapsedMs).padStart(5)}ms  ${route}`);
    }
    if (r.exits.dualStack) L.push(`  双栈: ${r.exits.dualStack.map((d) => `IPv${d.family} ${d.trace?.loc || (d.ok ? "?" : "不可用")}`).join(" / ")}`);
    else L.push(`  双栈: ${r.exits.dualStackSkipped}`);
    if (r.exitSplit) L.push(`  分流: ${r.exitSplit.distinctPrefixes} 个不同出口网段。${r.exitSplit.note}`);
  }
  const sp = r.system.sysProxy;
  const envKeys = Object.keys(r.system.envProxy);
  L.push(`  系统代理: ${sp?.supported ? (sp.enabled ? `开 ${sp.server}` : "关") + (sp.pac ? ` PAC ${sp.pac}` : "") : "不读取"}  终端代理变量: ${envKeys.length ? envKeys.map((k) => `${k}=${r.system.envProxy[k]}`).join(" ") : "无"}`);
  L.push(`  DNS: ${r.system.dns.map((d) => d.kind).join(", ") || "?"}  fake-ip(TUN): ${r.system.fakeIp ? (r.system.fakeIp.fakeIp ? "是" : "否") : "未检测"}  时区: ${r.system.locale.timeZone}  语言: ${r.system.locale.locale}`);
  if (r.reputation.length) for (const p of r.reputation) L.push(`  信誉: ${p.error || `${p.maskedIp} ${p.country} ${p.org}${p.reputationFlags ? ` 机房=${p.reputationFlags.datacenter}` : ""}`}`);

  for (const v of r.vendors) {
    L.push("");
    const extra = v.vendor === "openai" && r.local.codex.planType ? `  套餐 ${r.local.codex.planType}  账号 ${r.local.codex.accountHash}` : "";
    L.push(`[${v.label}] 登录方式 ${v.authMode}${extra}${v.inUse ? "" : "（本机未发现配置）"}  关注级别: ${v.level}`);
    for (const f of v.factors) {
      if (f.status === "NA") continue;
      L.push(`  ${f.id.padEnd(3)} [${f.status}${f.weight ? `/${f.weight}` : ""}] (${f.grade}) ${f.name}: ${f.detail}`);
    }
    if (v.vendor === "openai" && r.codexEvidence) {
      const e = r.codexEvidence;
      L.push(`  官方证据: ${e.verdict}  账号 ${e.accountHash}${e.accountSource === "flag" ? "（--account 指定，不是当前登录账号）" : ""}`);
      for (const c of e.confirmed) L.push(`    ! ${c}`);
      for (const n of e.notes) L.push(`    - ${n}`);
      for (const c of e.logCoverage) L.push(`    日志覆盖: ${c}`);
      if (e.probe?.ran) for (const p of e.probe.results) L.push(`    探针 ${p.model}: ${p.ok ? "正常" : `失败 ${p.error}`}，分流 ${p.reroutes.length} 次`);
      L.push("    盲区:");
      for (const b of e.blindSpots) L.push(`      · ${b}`);
      if (r.quota) L.push(...renderQuota(r.quota));
    }
    if (v.vendor !== "openai") L.push("  官方证据: 本机没有已知的官方风控事件记录可读，只能评估环境风险");
  }
  L.push("");
  L.push("[浏览器人工核对]");
  for (const c of r.browserChecklist) L.push(`  ${c}`);
  L.push("");
  L.push(`说明: ${r.meaning}`);
  return L.join("\n");
}

runIfMain(import.meta.url, () => {
  // node:sqlite 在 Node 22 会打 ExperimentalWarning，对用户是噪音
  const emit = process.emitWarning;
  process.emitWarning = (w, ...rest) => (String(w?.message ?? w).includes("SQLite") ? undefined : emit.call(process, w, ...rest));
  return main();
});
