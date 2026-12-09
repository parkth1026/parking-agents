#!/usr/bin/env node
/**
 * 模块一：风控证据与环境风险。
 *
 * 证据层（E，只有官方机制、且能归属到当前账号的事件才算证据）：
 *   E1 Codex 日志库中的分流 / 网络安全验证 / 安全缓冲事件（按日志窗口内活跃会话归属账号）
 *   E2 会话记录中的客户端警告事件（用户角色文本只记为疑似）
 *   E3 现场分流探针（--probe，需 --confirm-quota）
 *   E4 网页端 Codex 用量分析（只能人工核对）
 *   E5 本地数据无法解释的周额度上涨（线索，不是证据）
 * 风险层（R，启发式关注级别，不是校准过的概率）：
 *   R1 出口国家  R2 机房网段  R3 IP 信誉  R4 出口稳定性  R5 共享/转售（用户自报）  R6 账单国家一致性  R7 本机多账号
 */

import path from "node:path";
import https from "node:https";
import { readFileSync } from "node:fs";
import {
  appendJsonl,
  DAY_MS,
  finishReport,
  ipPrefix,
  loadContext,
  loadSessions,
  maskIp,
  openLogDatabases,
  parseArgs,
  quotaGate,
  readJsonl,
  runIfMain,
  runSingleProbe,
  shortHash,
} from "./lib-common.mjs";
import { median } from "./lib-stats.mjs";

const SPEC = {
  "codex-home": "string",
  "state-dir": "string",
  out: "string",
  account: "string",
  probe: "bool",
  "confirm-quota": "bool",
  models: "list",
  ip: "bool",
  "ip-fixture": "string",
  pooled: "string",
  "billing-country": "string",
  json: "bool",
  help: "bool",
};

const HELP = `用法: node risk-check.mjs [选项]

零额度默认项：E1 日志事件、E2 会话警告、E5 额度线索、R5/R7。
  --codex-home <dir>        目标 CODEX_HOME（默认 $CODEX_HOME 或 ~/.codex）
  --account <hash|current>  只分析某个账号（8 位哈希），默认当前登录账号
  --probe                   E3 现场分流探针：每个模型 1 次极短请求（消耗少量额度）；
                            不加 --confirm-quota 时只打印计划并以退出码 3 结束
  --models a,b              探针模型（默认：近 14 天最常用的 3 个模型）
  --ip                      查询出口 IP（会把你的出口 IP 发给 ipinfo.io；设置 IPAPI_KEY 时另发给 ipapi.is）
  --pooled yes|no|unknown   该账号是否放进过 sub2api 等共享池（用户自报）
  --billing-country XX      订阅账单国家（ISO 两位代码，用户自报）
  --state-dir <dir>         持久状态目录（默认 ~/.codex-degrade-check）
  --out <file>              报告 JSON 路径（默认 artifacts/codex-degrade-check/<时间>/risk.json）
  --json                    终端只输出 JSON
`;

const OFFICIAL_LIST_URL = "https://help.openai.com/en/articles/7947663-chatgpt-and-openai-api-supported-countries-and-territories";
// 已知不在官方支持列表中的地区（来源见 references/evidence.md，核对日期 2026-12-09）。
// 不在此名单不代表已被支持：其余地区判为“未核实”。
const KNOWN_UNSUPPORTED = new Set(["CN", "HK", "MO", "RU", "IR", "KP", "SY", "CU"]);
const HOSTING_KEYWORDS = [
  "amazon", "aws", "google", "microsoft", "azure", "cloudflare", "digitalocean", "vultr", "linode",
  "akamai", "hetzner", "ovh", "choopa", "datacamp", "m247", "zenlayer", "alibaba", "aliyun",
  "tencent", "oracle", "contabo", "hostinger", "leaseweb", "cogent", "hurricane electric",
  "bandwagon", "dmit", "racknerd", "colocrossing", "kirino", "hosting", "datacenter", "data center",
];

// 带 flag 的事件计入证据；其余只用于说明日志覆盖面。
const LOG_EVENTS = [
  { event: "turn/completed" },
  { event: "model/rerouted", flag: "model/rerouted（服务端返回模型与请求不一致）" },
  { event: "model/verification", flag: "model/verification（要求网络安全身份验证）" },
  { event: "model/safetyBuffering/updated", flag: "safetyBuffering（启用了额外安全检查）" },
  { event: "warning" },
  { event: "guardianWarning" },
];

// 一次全表扫描算出所有计数（每个 LIKE 都是全表扫描，分开查询要扫 9 遍）。
const LOG_SCAN_SQL = `select min(ts) a, max(ts) b, count(*) n,
  ${LOG_EVENTS.map((_, i) => `sum(feedback_log_body like ? or feedback_log_body like ?) e${i}`).join(",\n  ")},
  sum(level in ('WARN','ERROR') and (feedback_log_body like '%cyber_policy%' or feedback_log_body like '%flagged for%' or feedback_log_body like '%trusted_access_for_cyber%')) policy,
  sum(feedback_log_body like '%at capacity%' or feedback_log_body like '%server_overloaded%') capacity
from logs`;
const LOG_SCAN_PARAMS = LOG_EVENTS.flatMap(({ event }) => [`%app-server event: ${event} %`, `%app-server event: ${event}`]);

function httpsJson(url, timeoutMs = 5000) {
  return new Promise((resolve) => {
    const req = https.get(url, { timeout: timeoutMs, headers: { Accept: "application/json", "User-Agent": "codex-degrade-check" } }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c) => body.length < 65536 && (body += c));
      res.on("end", () => {
        try {
          resolve({ ok: res.statusCode === 200, status: res.statusCode, json: JSON.parse(body) });
        } catch (err) {
          resolve({ ok: false, status: res.statusCode, error: err.message });
        }
      });
    });
    req.on("timeout", () => {
      req.destroy();
      resolve({ ok: false, error: "timeout" });
    });
    req.on("error", (err) => resolve({ ok: false, error: err.message }));
  });
}

/** 把 ipinfo / ipapi.is 的原始响应归一化成脱敏后的出口画像。 */
export function normalizeExit({ ipinfo, ipapi }) {
  const org = String(ipinfo?.org || (typeof ipapi?.asn === "object" ? `AS${ipapi.asn.asn} ${ipapi.asn.org}` : ipapi?.asn) || "");
  const country = (ipinfo?.country || ipapi?.location?.country_code || "").toUpperCase() || null;
  const ip = ipinfo?.ip || ipapi?.ip || null;
  const asn = (org.match(/^AS\d+/) || [null])[0];
  const keyword = HOSTING_KEYWORDS.find((k) => org.toLowerCase().includes(k)) || null;
  const flags = ipapi && typeof ipapi.is_datacenter === "boolean"
    ? {
        datacenter: ipapi.is_datacenter,
        vpn: ipapi.is_vpn,
        proxy: ipapi.is_proxy,
        tor: ipapi.is_tor,
        abuser: ipapi.is_abuser,
        mobile: ipapi.is_mobile,
        companyType: ipapi.company?.type || null,
      }
    : null;
  const prefix = ipPrefix(ip, 4);
  return {
    maskedIp: maskIp(ip),
    prefixHash: prefix ? shortHash(prefix) : null,
    country,
    asn,
    org,
    hostingKeyword: keyword,
    reputationFlags: flags,
  };
}

async function lookupExit(opts) {
  if (opts.ipFixture) {
    const fx = JSON.parse(readFileSync(opts.ipFixture, "utf8"));
    return { source: "fixture", ...normalizeExit(fx) };
  }
  const [ipinfo, ipapiRes] = await Promise.all([
    httpsJson("https://ipinfo.io/json"),
    process.env.IPAPI_KEY ? httpsJson(`https://api.ipapi.is/?key=${encodeURIComponent(process.env.IPAPI_KEY)}`) : null,
  ]);
  const ipapi = ipapiRes?.ok ? ipapiRes.json : null;
  if (!ipinfo.ok && !ipapi) return { source: "ipinfo.io", error: ipinfo.error || `HTTP ${ipinfo.status}` };
  return { source: ipapi ? "ipinfo.io+ipapi.is" : "ipinfo.io", ...normalizeExit({ ipinfo: ipinfo.ok ? ipinfo.json : null, ipapi }) };
}

/**
 * E1：读取 Codex 内部日志库中的 app-server 事件计数（只看事件名，不看对话正文）。
 * 日志行不带可用的会话编号，因此用“日志时间窗口内活跃的会话属于哪些账号”来归属：
 * 只有窗口内活跃会话全部属于当前账号时，事件才算当前账号的；否则记为未归属。
 */
export async function scanLogDatabases(codexHome, sessions, accountHash) {
  const opened = await openLogDatabases(codexHome);
  if (!opened.available) return { available: false, reason: opened.reason, databases: [] };
  const out = [];
  for (const { name, db, error } of opened.dbs) {
    if (error) {
      out.push({ name, error });
      continue;
    }
    try {
      const range = db.prepare(LOG_SCAN_SQL).get(...LOG_SCAN_PARAMS);
      const counts = Object.fromEntries(LOG_EVENTS.map(({ event }, i) => [event, range[`e${i}`] ?? 0]));
      const policyErrors = range.policy ?? 0;
      const capacity = range.capacity ?? 0;
      const fromMs = range.a ? range.a * 1000 : null;
      const toMs = range.b ? range.b * 1000 + 999 : null;
      const activeAccounts = new Set(
        sessions
          .filter((s) => fromMs && s.firstTs !== null && s.lastTs !== null && s.lastTs >= fromMs && s.firstTs <= toMs)
          .map((s) => s.accountHash)
      );
      let attribution;
      if (!activeAccounts.size) attribution = "UNATTRIBUTED_NO_SESSIONS";
      else if (activeAccounts.size === 1 && activeAccounts.has(accountHash)) attribution = "CURRENT_ACCOUNT";
      else attribution = "UNATTRIBUTED_MIXED_ACCOUNTS";
      out.push({
        name,
        from: fromMs ? new Date(fromMs).toISOString() : null,
        to: toMs ? new Date(toMs).toISOString() : null,
        rows: range.n,
        events: counts,
        policyErrors,
        capacityErrors: capacity,
        attribution,
        activeAccountCount: activeAccounts.size,
      });
    } catch (err) {
      out.push({ name, error: err.message });
    } finally {
      db.close();
    }
  }
  return { available: true, databases: out, note: opened.note || null };
}

/**
 * E5：按账号、按周额度窗口比较“额度上涨”与“本机记录到的消耗”。
 * - 只用 window_minutes = 10080 的周窗口；同一时间戳的重复快照去重；
 * - 每个套餐单独建基线（至少 3 个单一套餐、本机消耗 >= 2M 词元的窗口）；跨套餐窗口不判断；
 * - 上涨 >= 10 个百分点且超过本机消耗可解释量 3 倍时，记为“无法解释的上涨”。这是线索，不是归因。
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

function pickProbeModels(sessions, accountHash, defaultModel) {
  const since = Date.now() - 14 * DAY_MS;
  const counts = {};
  for (const s of sessions) {
    if (s.accountHash !== accountHash) continue;
    for (const st of s.steps) if (st.ts && st.ts >= since) counts[st.model] = (counts[st.model] || 0) + 1;
  }
  const ranked = Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([m]) => m).filter((m) => m !== "unknown");
  const list = ranked.slice(0, 3);
  if (!list.length && defaultModel) list.push(defaultModel);
  return list;
}

const GRADE = Object.freeze({ OFFICIAL: "官方", CONSENSUS: "社区共识", COMMUNITY: "社区经验", THIRD_PARTY: "第三方数据" });
const FACTORS = {
  R1: { name: "出口国家在官方支持列表内", grade: GRADE.OFFICIAL },
  R2: { name: "出口不是机房网段", grade: GRADE.CONSENSUS },
  R3: { name: "出口 IP 信誉", grade: GRADE.THIRD_PARTY },
  R4: { name: "出口稳定（近 30 天）", grade: GRADE.COMMUNITY },
  R5: { name: "没有共享/转售使用（用户自报）", grade: GRADE.OFFICIAL },
  R6: { name: "账单国家与出口一致", grade: GRADE.COMMUNITY },
  R7: { name: "本机账号数量正常", grade: GRADE.COMMUNITY },
};

function riskLevel(factors) {
  if (factors.some((f) => f.status === "HIT" && f.grade === GRADE.OFFICIAL)) return "HIGH";
  if (factors.some((f) => f.status === "HIT")) return "MEDIUM";
  if (factors.some((f) => f.status === "UNKNOWN" || f.status === "UNVERIFIED")) return "LOW_WITH_GAPS";
  return "LOW";
}

export function assessRisk({ exit, exitHistory, config, quota, pooled, billingCountry, accountsLast30d, now = Date.now() }) {
  const factors = [];
  const add = (id, status, detail, grade = FACTORS[id].grade) => factors.push({ id, name: FACTORS[id].name, grade, status, detail });

  if (!exit || exit.error) {
    add("R1", "UNKNOWN", exit?.error || "未查询出口（加 --ip 才会查询）");
    add("R2", "UNKNOWN", "未查询出口");
    add("R3", "UNKNOWN", "未查询出口");
  } else {
    if (!exit.country) add("R1", "UNKNOWN", "查询结果没有国家字段");
    else if (KNOWN_UNSUPPORTED.has(exit.country)) add("R1", "HIT", `出口国家 ${exit.country} 不在 OpenAI 支持列表；官方声明可能导致封禁或停用`);
    else add("R1", "UNVERIFIED", `出口国家 ${exit.country} 不在已知不支持名单，但本技能没有内置完整的官方列表，请对照 ${OFFICIAL_LIST_URL} 核实`);

    if (exit.reputationFlags) {
      const dc = exit.reputationFlags.datacenter;
      add("R2", dc ? "HIT" : "CLEAR", `ipapi.is：${dc ? "机房网段" : "非机房网段"}（${exit.org}）`, GRADE.THIRD_PARTY);
    } else if (exit.hostingKeyword) {
      add("R2", "HIT", `${exit.org}（命中关键词 ${exit.hostingKeyword}）：机房/托管网段，被拦截与风控评分的风险更高`);
    } else {
      add("R2", "UNKNOWN", `${exit.org}：未命中机房关键词，但只按运营商名称无法确认；设置 IPAPI_KEY 可获得机房标记`);
    }

    if (exit.reputationFlags) {
      const bad = ["vpn", "proxy", "tor", "abuser"].filter((k) => exit.reputationFlags[k]);
      add("R3", bad.length ? "HIT" : "CLEAR", bad.length ? `ipapi.is 标记：${bad.join(", ")}` : "ipapi.is 未标记 VPN/代理/Tor/滥用");
    } else {
      add("R3", "UNKNOWN", "需要设置 IPAPI_KEY，或人工去 scamalytics.com / ping0.cc 查询欺诈分");
    }
  }

  const recent = exitHistory.filter((h) => Date.parse(h.ts) >= now - 30 * DAY_MS && h.country);
  const spanDays = recent.length ? (Date.parse(recent[recent.length - 1].ts) - Date.parse(recent[0].ts)) / DAY_MS : 0;
  if (recent.length < 3 || spanDays < 3) {
    add("R4", "UNKNOWN", `出口记录 ${recent.length} 条、跨度 ${spanDays.toFixed(1)} 天；至少需要 3 条、跨 3 天以上（每次带 --ip 运行会追加一条）`);
  } else {
    const countries = new Set(recent.map((h) => h.country));
    const asns = new Set(recent.map((h) => h.asn));
    let changes = 0;
    for (let i = 1; i < recent.length; i++) if (recent[i].asn !== recent[i - 1].asn) changes++;
    const hit = countries.size >= 2 || changes >= 3;
    add("R4", hit ? "HIT" : "CLEAR",
      `${recent.length} 条记录跨 ${spanDays.toFixed(1)} 天，国家 ${[...countries].join("/")}，运营商 ${asns.size} 个，切换 ${changes} 次（阈值为启发式）`);
  }

  const context = [];
  if (quota.unexplained.length) context.push(`E5 有 ${quota.unexplained.length} 个窗口出现无法解释的额度上涨（线索）`);
  if (config.activeCustomBaseUrl) context.push(`当前 provider 走自定义地址 ${config.activeCustomBaseUrl}`);
  const ctx = context.length ? `；参考：${context.join("；")}` : "";
  if (pooled === "yes") add("R5", "HIT", `用户自报放进过共享池。OpenAI 表示把订阅共享出去的用法会被反欺诈系统标记${ctx}`);
  else if (pooled === "no") add("R5", "CLEAR", `用户自报未共享${ctx}`);
  else add("R5", "UNKNOWN", `未自报（--pooled）${ctx}`);

  if (!billingCountry) add("R6", "UNKNOWN", "未提供 --billing-country");
  else if (!exit?.country) add("R6", "UNKNOWN", "未查询出口国家");
  else {
    const same = billingCountry.toUpperCase() === exit.country;
    add("R6", same ? "CLEAR" : "HIT", `账单 ${billingCountry.toUpperCase()}，出口 ${exit.country}`);
  }

  add("R7", accountsLast30d >= 3 ? "HIT" : "CLEAR", `近 30 天本机出现 ${accountsLast30d} 个账号（阈值为启发式）`);

  return {
    level: riskLevel(factors),
    factors,
    unchecked: factors.filter((f) => f.status === "UNKNOWN" || f.status === "UNVERIFIED").map((f) => f.id),
    meaning:
      "这是启发式关注级别，不是校准过的概率：表示被拦截、封禁或标记的可能性，不是“已被降智”的证据。目前公开证据中，IP 问题的已知后果是拒绝访问或封禁，没有一手资料表明 IP 会导致静默降智。",
  };
}

export function assessEvidence({ logs, sessionHits, suspectedHits, probe, quota }) {
  const confirmed = [];
  const notes = [];
  for (const d of logs.databases || []) {
    if (d.error) continue;
    const e = d.events;
    const found = LOG_EVENTS.filter((x) => x.flag && e[x.event] > 0).map((x) => `${e[x.event]} 次 ${x.flag}`);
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
  if (quota.unexplained.length) notes.push(`E5 线索：${quota.unexplained.length} 个周额度窗口的上涨无法用本机记录解释（不是证据，见 caveats）`);

  const logCoverage = (logs.databases || [])
    .filter((d) => !d.error)
    .map((d) => `${d.name} ${d.from?.slice(0, 10) ?? "?"}..${d.to?.slice(0, 10) ?? "?"}（turn/completed ${d.events["turn/completed"]} 次；归属 ${d.attribution}）`);
  let verdict;
  if (confirmed.length) verdict = "FLAG_CONFIRMED";
  else if (probe?.ran && probe.results.length && probe.results.every((r) => r.ok)) verdict = "NO_DISCLOSED_FLAG";
  else verdict = "NO_EVIDENCE_FOUND_PASSIVE_ONLY";
  return {
    verdict,
    confirmed,
    notes,
    logCoverage,
    blindSpots: [
      "服务端如果连 OpenAI-Model 响应头一起改写，客户端无法发现分流（静默替换不可见）。",
      "codex exec 会丢弃 model/verification 事件，现场探针看不到“要求身份验证”；这一项只能靠日志库或桌面端提示。",
      "Codex 日志库只保留很短的时间窗口，窗口之外的历史无法判断；日志行不带会话编号，多账号目录下无法归属。",
      "E4：请人工登录 ChatGPT 网页端查看 Codex 用量分析（Analytics）里按模型统计的实际用量。",
    ],
  };
}

function renderHuman(report) {
  const L = [];
  L.push("== 模块一：风控证据与环境风险 ==");
  L.push(`账号 ${report.account.accountHash}  套餐(JWT) ${report.account.jwtPlanType || "?"}  provider ${report.config.effectiveProvider}${report.config.activeCustomBaseUrl ? ` -> ${report.config.activeCustomBaseUrl}` : ""}`);
  L.push("");
  L.push(`[证据层] 结论: ${report.evidence.verdict}`);
  for (const c of report.evidence.confirmed) L.push(`  ! ${c}`);
  for (const n of report.evidence.notes) L.push(`  - ${n}`);
  for (const c of report.evidence.logCoverage) L.push(`  日志覆盖: ${c}`);
  if (report.probe?.ran) for (const r of report.probe.results) L.push(`  探针 ${r.model}: ${r.ok ? "正常返回" : `失败 ${r.error}`}，分流 ${r.reroutes.length} 次`);
  L.push("  盲区:");
  for (const b of report.evidence.blindSpots) L.push(`    · ${b}`);
  L.push("");
  L.push("[E5 周额度窗口，线索]（上涨% / 本机百万词元 / 按同套餐基线应涨%）");
  for (const w of report.quota.windows.slice(-10)) {
    const tag = w.crossPlan ? "  （跨套餐，不判断）" : w.unexplainedRise ? "  <- 无法解释的上涨" : "";
    L.push(`  ${w.from.slice(0, 16)}  ${w.planTypes.join("/") || "?"}  ${String(w.risePercent).padStart(3)}% / ${String(w.localMtok).padStart(6)} / ${w.expectedRise ?? "-"}${tag}`);
  }
  if (report.quota.planTimeline.length) L.push(`  套餐变化: ${report.quota.planTimeline.map((p) => `${p.since.slice(0, 10)} ${p.planType}`).join(" -> ")}`);
  for (const c of report.quota.caveats) L.push(`  注: ${c}`);
  L.push("");
  L.push(`[风险层] 关注级别: ${report.risk.level}`);
  for (const f of report.risk.factors) L.push(`  ${f.id} [${f.status}] (${f.grade}) ${f.name}: ${f.detail}`);
  L.push(`  说明: ${report.risk.meaning}`);
  return L.join("\n");
}

export async function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv, SPEC);
  if (opts.help) {
    console.log(HELP);
    return 0;
  }
  if (opts.pooled && !["yes", "no", "unknown"].includes(opts.pooled)) throw new Error("--pooled 只能是 yes / no / unknown");
  if (opts.billingCountry && !/^[A-Za-z]{2}$/.test(opts.billingCountry)) throw new Error("--billing-country 需要 ISO 两位国家代码");
  const { codexHome, stateDir, auth, config, account: accountHash, defaultModel } = loadContext(opts);
  const probePlan = (models) => ({ command: "risk-check --probe", models, effort: "low", requests: models.length });
  // 已指定 --models 时不需要先扫会话，未确认额度就直接打印计划退出。
  if (opts.probe && opts.models?.length && !quotaGate(opts, probePlan(opts.models))) return 3;
  // 出口查询是网络 IO，与本地扫描并行；会停在额度门的运行不发出查询。
  const stopsAtGate = opts.probe && !opts.confirmQuota;
  const exitPromise = (opts.ip || opts.ipFixture) && !stopsAtGate ? lookupExit(opts) : Promise.resolve(null);
  const sessions = loadSessions(codexHome);

  let probeModels = null;
  if (opts.probe) {
    probeModels = opts.models?.length ? opts.models : pickProbeModels(sessions, accountHash, defaultModel);
    if (!quotaGate(opts, probePlan(probeModels))) return 3;
  }

  const since30 = Date.now() - 30 * DAY_MS;
  const accountsLast30d = new Set(
    sessions.filter((s) => s.accountHash !== "unknown" && s.lastTs !== null && s.lastTs >= since30).map((s) => s.accountHash)
  ).size;
  const mine = sessions.filter((s) => s.accountHash === accountHash);
  const sessionHits = mine.flatMap((s) => s.flagHits);
  const suspectedHits = mine.flatMap((s) => s.suspectedHits);

  const logs = await scanLogDatabases(codexHome, sessions, accountHash);
  const quota = analyzeQuota(sessions, accountHash);

  let probe = { ran: false };
  if (probeModels) {
    const results = [];
    for (const model of probeModels) {
      const r = await runSingleProbe({
        prompt: "Reply with exactly the word OK and nothing else.",
        model,
        effort: "low",
        codexHome,
        timeoutMs: 180000,
      });
      results.push({ model, ok: r.ok, error: r.error, reroutes: r.reroutes, cyberSignals: r.cyberSignals, elapsedMs: r.elapsedMs });
    }
    probe = { ran: true, at: new Date().toISOString(), results };
  }

  const exit = await exitPromise;
  const historyPath = path.join(stateDir, "exit-history.jsonl");
  if (exit && !exit.error) appendJsonl(historyPath, { ts: new Date().toISOString(), country: exit.country, asn: exit.asn, prefixHash: exit.prefixHash });
  const exitHistory = readJsonl(historyPath);

  const report = {
    schema: "codex-degrade-check/risk@4",
    generatedAt: new Date().toISOString(),
    account: { accountHash, jwtPlanType: auth.jwtPlanType, authMode: auth.authMode },
    config: { effectiveProvider: config.effectiveProvider, activeCustomBaseUrl: config.activeCustomBaseUrl, model: config.model, reasoningEffort: config.reasoningEffort },
    evidence: assessEvidence({ logs, sessionHits, suspectedHits, probe, quota }),
    sessionFlagHits: sessionHits.slice(0, 20),
    suspectedHits: suspectedHits.slice(0, 20),
    logs,
    probe,
    quota,
    exit,
    risk: assessRisk({ exit, exitHistory, config, quota, pooled: opts.pooled, billingCountry: opts.billingCountry, accountsLast30d }),
  };

  finishReport(opts, report, renderHuman(report), "risk");
  return 0;
}

runIfMain(import.meta.url, main);
