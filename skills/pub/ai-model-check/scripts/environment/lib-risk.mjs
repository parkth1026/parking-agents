/**
 * 风险分层：按厂商 × 登录方式给每个因子定权重，汇总成启发式关注级别。
 *
 * 关注级别表示“被拦截、封禁或标记”的可能性，不是概率，更不是“已被降智”的证据：
 * 公开资料里 IP 问题的已知后果是拒绝访问或封号，没有一手资料表明 IP 会导致静默降智。
 */

import { DAY_MS, maskIp, ipPrefix, shortHash } from "../shared/lib-common.mjs";
import { tzCountry } from "./lib-local.mjs";

export const VENDORS = {
  openai: {
    label: "OpenAI / Codex",
    // 官方支持列表核对日期 2026-12-09；不在两份名单里的地区判“未核实”
    unsupported: ["CN", "HK", "MO", "RU", "BY", "IR", "KP", "SY", "CU"],
    regionUrl: "https://help.openai.com/en/articles/7947663-chatgpt-and-openai-api-supported-countries-and-territories",
  },
  anthropic: {
    label: "Anthropic / Claude Code",
    unsupported: ["CN", "HK", "MO", "RU", "BY", "IR", "KP", "SY", "CU"],
    regionUrl: "https://www.anthropic.com/supported-countries",
  },
  google: {
    label: "Google / Antigravity / Gemini",
    unsupported: ["CN", "HK", "MO", "RU", "BY", "IR", "KP", "SY", "CU"],
    regionUrl: "https://ai.google.dev/gemini-api/docs/available-regions",
  },
};
/** 三家官方列表都包含、已人工抽查的地区（核对日期 2026-12-09）。 */
const SPOT_CHECKED_SUPPORTED = new Set(["US", "CA", "GB", "DE", "FR", "NL", "JP", "KR", "SG", "AU", "TW"]);

export const GRADE = Object.freeze({ OFFICIAL: "官方", CONSENSUS: "社区共识", COMMUNITY: "社区经验", THIRD_PARTY: "第三方数据", OBSERVED: "实测" });

const HOSTING_KEYWORDS = [
  "amazon", "aws", "google", "microsoft", "azure", "cloudflare", "digitalocean", "vultr", "linode", "akamai", "hetzner",
  "ovh", "choopa", "datacamp", "m247", "zenlayer", "alibaba", "aliyun", "tencent", "oracle", "contabo", "hostinger",
  "leaseweb", "cogent", "hurricane electric", "bandwagon", "dmit", "racknerd", "colocrossing", "kirino", "hosting",
  "datacenter", "data center",
];

/** 把 ipinfo / ipapi.is 的原始响应归一化成脱敏后的出口画像。 */
export function normalizeReputation({ ipinfo, ipapi }) {
  const org = String(ipinfo?.org || (typeof ipapi?.asn === "object" ? `AS${ipapi.asn.asn} ${ipapi.asn.org}` : ipapi?.asn) || "");
  const ip = ipinfo?.ip || ipapi?.ip || null;
  const flags =
    ipapi && typeof ipapi.is_datacenter === "boolean"
      ? { datacenter: ipapi.is_datacenter, vpn: ipapi.is_vpn, proxy: ipapi.is_proxy, tor: ipapi.is_tor, abuser: ipapi.is_abuser, mobile: ipapi.is_mobile }
      : null;
  return {
    maskedIp: maskIp(ip),
    country: (ipinfo?.country || ipapi?.location?.country_code || "").toUpperCase() || null,
    asn: (org.match(/^AS\d+/) || [null])[0],
    org,
    hostingKeyword: HOSTING_KEYWORDS.find((k) => org.toLowerCase().includes(k)) || null,
    reputationFlags: flags,
  };
}

/** 各厂商代表性出口：订阅登录走网页域名，API Key 走 api 域名；Claude Code 推理两种登录都走 api.anthropic.com。 */
export function vendorExit(vendor, authMode, exits) {
  if (!exits) return null;
  const byId = Object.fromEntries(exits.targets.map((t) => [t.id, t]));
  if (vendor === "openai") return authMode === "api_key" ? byId["openai-api"] : byId.chatgpt;
  if (vendor === "anthropic") return byId["anthropic-api"];
  return byId.cloudcode;
}

const sameRoute = (a, b) => a && b && JSON.stringify(a.route) === JSON.stringify(b.route);

/**
 * Google 没有 trace：只有当 Google 与 Cloudflare 目标走同一条路由、且这些目标的出口网段一致时，才借用 Cloudflare 看到的地区（标为推断）。
 * 同路由下各家出口不同，说明网关或 TUN 在做透明分流，Google 走哪个出口无法推断。
 */
function googleInferredLoc(exits) {
  const g = exits?.targets.find((t) => t.id === "cloudcode");
  const refs = (exits?.targets || []).filter((t) => t.kind === "trace" && t.trace?.loc && sameRoute(t, g));
  if (!refs.length) return null;
  const prefixes = new Set(refs.map((t) => ipPrefix(t.trace.ip, 4)));
  if (prefixes.size > 1) return { conflict: true };
  return { loc: refs[0].trace.loc, ip: refs[0].trace.ip, from: refs[0].host };
}

/** 同一路由下不同厂商的出口网段不同：透明分流或规则代理的证据（本身不是风险，但影响解读）。 */
export function detectExitSplit(exits) {
  const traces = (exits?.targets || []).filter((t) => t.kind === "trace" && t.trace?.ip);
  const byVendor = {};
  for (const t of traces) (byVendor[t.vendor] ||= new Set()).add(ipPrefix(t.trace.ip, 4));
  const all = new Set(traces.map((t) => ipPrefix(t.trace.ip, 4)));
  if (all.size <= 1) return null;
  return {
    vendors: Object.fromEntries(Object.entries(byVendor).map(([v, s]) => [v, s.size])),
    distinctPrefixes: all.size,
    note: "不同厂商域名从不同出口网段出去：本机、网关或代理在按域名分流。各家单独看自己的出口，Google 的出口无法借用推断。",
  };
}

const W = { HIGH: 3, MEDIUM: 2, LOW: 1, INFO: 0 };

function weightFor(kind, vendor, authMode) {
  const subscription = authMode === "oauth" || authMode === "none" || authMode === "unknown";
  if (authMode === "relay") return "INFO";
  switch (kind) {
    case "datacenter":
      if (!subscription) return "LOW";
      return vendor === "anthropic" ? "HIGH" : "MEDIUM";
    case "reputation":
    case "stability":
      return subscription ? "MEDIUM" : "LOW";
    case "split":
    case "timezone":
      return vendor === "anthropic" && subscription ? "MEDIUM" : "LOW";
    default:
      return "MEDIUM";
  }
}

/**
 * 评估一家厂商。ctx 字段：
 *   info（该厂商本地画像，含 authMode）、exits、system（sysProxy / locale / fakeIp）、reputation（按原始 IP 索引）、
 *   history（出口历史）、pooled（Set）、billingCountry、codexAccounts30d、otherRelays（其他厂商的本地转发壳线索）、wrappers
 */
export function assessVendor(vendor, ctx, now = Date.now()) {
  const meta = VENDORS[vendor];
  const authMode = ctx.info?.authMode || "none";
  const factors = [];
  const add = (id, name, grade, status, weight, detail) => factors.push({ id, name, grade, status, weight: status === "HIT" ? weight : null, detail });

  const exit = vendorExit(vendor, authMode, ctx.exits);
  const inferred = vendor === "google" ? googleInferredLoc(ctx.exits) : null;
  const loc = vendor === "google" ? inferred?.loc || null : exit?.trace?.loc || null;
  const ip = vendor === "google" ? inferred?.ip || null : exit?.trace?.ip || null;
  const locNote = vendor === "google" && inferred ? `（借用同路由 ${inferred.from} 的 Cloudflare 视角，属推断）` : "（Cloudflare 视角）";

  // F0 当前能否连上
  if (!ctx.exits) add("F0", "当前出口能连上官方域名", GRADE.OBSERVED, "UNKNOWN", null, "离线模式，未探测");
  else if (!exit) add("F0", "当前出口能连上官方域名", GRADE.OBSERVED, "UNKNOWN", null, "没有对应探测目标");
  else if (exit.ok) add("F0", "当前出口能连上官方域名", GRADE.OBSERVED, "CLEAR", null, `${exit.host} HTTP ${exit.status}，${exit.elapsedMs}ms`);
  else if (exit.status === 403) add("F0", "当前出口能连上官方域名", GRADE.OBSERVED, "HIT", "HIGH", `${exit.host} 返回 403：当前出口正在被拦截（常见于 Cloudflare 1020 或地区限制）`);
  else add("F0", "当前出口能连上官方域名", GRADE.OBSERVED, "HIT", "MEDIUM", `${exit.host} 连接失败：${exit.error || `HTTP ${exit.status}`}`);

  // F1 地区
  if (authMode === "relay") add("F1", "出口地区在官方支持列表内", GRADE.OFFICIAL, "NA", null, "请求走中转，实际出口在中转服务端，本机出口不代表账号出口");
  else if (!loc) add("F1", "出口地区在官方支持列表内", GRADE.OFFICIAL, "UNKNOWN", null, vendor === "google" ? (inferred?.conflict ? "Google 没有出口回显接口，且同路由下各家出口不同（存在透明分流），无法推断" : "Google 没有出口回显接口，且 Google 流量与 Cloudflare 目标路由不同，无法推断") : "未拿到出口地区");
  else if (meta.unsupported.includes(loc)) add("F1", "出口地区在官方支持列表内", GRADE.OFFICIAL, "HIT", "HIGH", `出口地区 ${loc}${locNote} 不在官方支持列表；官方条款可导致拦截或停用`);
  else if (SPOT_CHECKED_SUPPORTED.has(loc)) add("F1", "出口地区在官方支持列表内", GRADE.OFFICIAL, "CLEAR", null, `出口地区 ${loc}${locNote}，在官方支持列表内（核对日期 2026-12-09）`);
  else add("F1", "出口地区在官方支持列表内", GRADE.OFFICIAL, "UNVERIFIED", null, `出口地区 ${loc}${locNote} 不在内置名单，请对照 ${meta.regionUrl} 核实`);

  // F2 / F3 机房与信誉（需 --ip）
  const rep = ip ? ctx.reputation?.[ip] : null;
  if (authMode === "relay") {
    add("F2", "出口不是机房网段", GRADE.CONSENSUS, "NA", null, "走中转，不适用");
    add("F3", "出口 IP 信誉", GRADE.THIRD_PARTY, "NA", null, "走中转，不适用");
  } else if (!rep || rep.error) {
    add("F2", "出口不是机房网段", GRADE.CONSENSUS, "UNKNOWN", null, rep?.error || "未查询（经用户同意后加 --ip，会把出口 IP 发给 ipinfo.io）");
    add("F3", "出口 IP 信誉", GRADE.THIRD_PARTY, "UNKNOWN", null, "未查询");
  } else {
    const wDc = weightFor("datacenter", vendor, authMode);
    if (rep.reputationFlags) add("F2", "出口不是机房网段", GRADE.THIRD_PARTY, rep.reputationFlags.datacenter ? "HIT" : "CLEAR", wDc, `ipapi.is：${rep.reputationFlags.datacenter ? "机房网段" : "非机房网段"}（${rep.org}）`);
    else if (rep.hostingKeyword) add("F2", "出口不是机房网段", GRADE.CONSENSUS, "HIT", wDc, `${rep.org}（命中关键词 ${rep.hostingKeyword}）：机房/托管网段`);
    else add("F2", "出口不是机房网段", GRADE.CONSENSUS, "UNKNOWN", null, `${rep.org}：未命中机房关键词，但只凭运营商名无法确认；设置 IPAPI_KEY 可拿到机房标记`);
    if (rep.reputationFlags) {
      const bad = ["vpn", "proxy", "tor", "abuser"].filter((k) => rep.reputationFlags[k]);
      add("F3", "出口 IP 信誉", GRADE.THIRD_PARTY, bad.length ? "HIT" : "CLEAR", weightFor("reputation", vendor, authMode), bad.length ? `ipapi.is 标记：${bad.join(", ")}` : "ipapi.is 未标记 VPN/代理/Tor/滥用");
    } else add("F3", "出口 IP 信誉", GRADE.THIRD_PARTY, "UNKNOWN", null, "需要设置 IPAPI_KEY，或人工去 scamalytics.com / ping0.cc 查询");
  }

  // F4 出口稳定（本地历史，只存地区与 /24 前缀哈希）
  const recent = (ctx.history || []).filter((h) => Date.parse(h.ts) >= now - 30 * DAY_MS && h.vendors?.[vendor]?.loc).map((h) => ({ ts: h.ts, ...h.vendors[vendor] }));
  const span = recent.length ? (Date.parse(recent[recent.length - 1].ts) - Date.parse(recent[0].ts)) / DAY_MS : 0;
  if (authMode === "relay") add("F4", "出口稳定（近 30 天）", GRADE.COMMUNITY, "NA", null, "走中转，不适用");
  else if (recent.length < 3 || span < 3) add("F4", "出口稳定（近 30 天）", GRADE.COMMUNITY, "UNKNOWN", null, `历史 ${recent.length} 条、跨 ${span.toFixed(1)} 天；至少 3 条、跨 3 天（每次联网运行自动记一条）`);
  else {
    const locs = new Set(recent.map((r) => r.loc));
    let changes = 0;
    for (let i = 1; i < recent.length; i++) if (recent[i].prefixHash !== recent[i - 1].prefixHash) changes++;
    const hit = locs.size >= 2 || changes >= 3;
    add("F4", "出口稳定（近 30 天）", GRADE.COMMUNITY, hit ? "HIT" : "CLEAR", weightFor("stability", vendor, authMode), `${recent.length} 条跨 ${span.toFixed(1)} 天，地区 ${[...locs].join("/")}，网段切换 ${changes} 次（阈值为启发式）`);
  }

  // F5 双栈
  const ds = ctx.exits?.dualStack;
  if (!ds || exit?.route?.mode !== "direct") add("F5", "IPv4 / IPv6 出口一致", GRADE.COMMUNITY, ctx.exits ? "NA" : "UNKNOWN", null, ctx.exits ? "该厂商走代理，地址族由代理决定" : "离线模式");
  else {
    const v4 = ds.find((d) => d.family === 4);
    const v6 = ds.find((d) => d.family === 6);
    if (v4?.trace && v6?.trace && v4.trace.loc !== v6.trace.loc) add("F5", "IPv4 / IPv6 出口一致", GRADE.COMMUNITY, "HIT", "MEDIUM", `IPv4 出口 ${v4.trace.loc}，IPv6 出口 ${v6.trace.loc}：系统优先 IPv6 时流量会从另一个地区出去`);
    else add("F5", "IPv4 / IPv6 出口一致", GRADE.COMMUNITY, "CLEAR", null, v6?.trace ? `IPv4 / IPv6 都是 ${v4?.trace?.loc}` : "没有可用的 IPv6 出口，不存在双栈分流");
  }

  // F6 浏览器与 CLI 路由分裂（OAuth 登录在浏览器、推理在 CLI）
  const sp = ctx.system?.sysProxy;
  const route = exit?.route;
  if (!sp?.supported || sp.error) add("F6", "浏览器与 CLI 走同一出口", GRADE.COMMUNITY, "UNKNOWN", null, sp?.note || sp?.error || "无法读取系统代理");
  else if (!route) add("F6", "浏览器与 CLI 走同一出口", GRADE.COMMUNITY, "UNKNOWN", null, "未探测 CLI 路由");
  else if ((sp.enabled || sp.pac) && route.mode === "direct") {
    const tun = ctx.system?.fakeIp?.fakeIp;
    add("F6", "浏览器与 CLI 走同一出口", GRADE.COMMUNITY, tun ? "CLEAR" : "HIT", weightFor("split", vendor, authMode),
      tun ? "系统代理开启、终端未设代理变量，但本机解析到 fake-ip（TUN 接管），CLI 与浏览器大概率同出口" : `系统代理已开（${sp.server || sp.pac}），终端没有代理变量：浏览器登录与 CLI 推理可能从两个出口出去。确认是否开了 TUN 模式`);
  } else if (sp.enabled && route.mode === "proxy" && sp.server && !route.via.endsWith(sp.server.replace(/^.*?:\/\//, ""))) {
    add("F6", "浏览器与 CLI 走同一出口", GRADE.COMMUNITY, "HIT", "LOW", `系统代理 ${sp.server} 与 CLI 代理 ${route.via} 不同，确认两者是否同一出口`);
  } else add("F6", "浏览器与 CLI 走同一出口", GRADE.COMMUNITY, "CLEAR", null, sp.enabled ? `系统代理与 CLI 代理一致（${route.via || "直连"}）` : "系统代理未开，浏览器与 CLI 都按本机路由");

  // F7 时区
  const tz = ctx.system?.locale?.timeZone;
  const tzc = tzCountry(tz);
  if (!loc || authMode === "relay") add("F7", "系统时区与出口地区一致", GRADE.COMMUNITY, authMode === "relay" ? "NA" : "UNKNOWN", null, "没有出口地区");
  else if (!tzc) add("F7", "系统时区与出口地区一致", GRADE.COMMUNITY, "UNKNOWN", null, `时区 ${tz} 不在内置对照表`);
  else if (tzc !== loc) add("F7", "系统时区与出口地区一致", GRADE.COMMUNITY, "HIT", weightFor("timezone", vendor, authMode), `时区 ${tz}（${tzc}）与出口 ${loc} 不一致；浏览器会暴露时区，CLI 是否上报未核实`);
  else add("F7", "系统时区与出口地区一致", GRADE.COMMUNITY, "CLEAR", null, `时区 ${tz} 与出口 ${loc} 一致`);

  // F8 DNS：socks5（不带 h）由本机解析域名
  if (route?.mode === "proxy" && /^socks5:/.test(route.via)) add("F8", "域名解析不绕过代理", GRADE.COMMUNITY, "HIT", "LOW", `${route.fromVar} 用的是 socks5://（本机解析域名），DNS 查询不经过代理；改用 socks5h:// 可由代理端解析`);
  else add("F8", "域名解析不绕过代理", GRADE.COMMUNITY, route ? "CLEAR" : "UNKNOWN", null, route ? (route.mode === "proxy" ? "代理端解析域名" : "直连（由本机或 TUN 解析）") : "未探测");

  // F9 非官方端点 / 转发壳
  const info = ctx.info || {};
  if (vendor === "google") {
    if (info.nonOfficialEndpoints?.length) add("F9", "没有把登录态接入第三方转发", GRADE.OFFICIAL, "HIT", "HIGH", `Google 配置里有非官方端点：${info.nonOfficialEndpoints.map((e) => `${e.key}=${e.host}`).join("，")}。Google 明确把第三方转发壳/代理调用 Antigravity 登录态列为封禁理由`);
    else if (ctx.wrappers?.length || ctx.otherRelays?.length) add("F9", "没有把登录态接入第三方转发", GRADE.OFFICIAL, "UNVERIFIED", null, wrapperNote(ctx));
    else add("F9", "没有把登录态接入第三方转发", GRADE.OFFICIAL, "CLEAR", null, "Google 配置与环境变量里没有非官方端点，PATH 上没有已知转发工具");
  } else if (authMode === "relay") {
    const relay = vendor === "anthropic" ? info.relay : { host: info.customBaseUrl, local: /localhost|127\.0\.0\.1/.test(info.customBaseUrl || "") };
    add("F9", "没有把登录态接入第三方转发", GRADE.COMMUNITY, "HIT", "MEDIUM",
      relay?.local
        ? `请求发往本机转发 ${relay.host}：常见于把 Antigravity / ChatGPT 订阅登录态转成 API 的工具，若如此，封禁风险落在被转接的那个订阅账号上`
        : `请求发往第三方中转 ${relay?.host}：本机环境检查对它不适用；若中转是共享账号池，属三家条款明令禁止的转售`);
  } else if (ctx.wrappers?.length || (vendor === "openai" && ctx.otherRelays?.length)) add("F9", "没有把登录态接入第三方转发", GRADE.COMMUNITY, "UNVERIFIED", null, wrapperNote(ctx));
  else add("F9", "没有把登录态接入第三方转发", GRADE.COMMUNITY, "CLEAR", null, "本地配置指向官方端点");

  // F10 共享池（只认用户自报）
  if (!ctx.pooled) add("F10", "没有放进共享/转售池（用户自报）", GRADE.OFFICIAL, "UNKNOWN", null, "未自报（--pooled）");
  else if (ctx.pooled.has(vendor)) add("F10", "没有放进共享/转售池（用户自报）", GRADE.OFFICIAL, "HIT", "HIGH", "用户自报放进过共享池：三家条款都禁止共享或转售账号");
  else add("F10", "没有放进共享/转售池（用户自报）", GRADE.OFFICIAL, "CLEAR", null, "用户自报未共享");

  // F11 账单国家
  if (!ctx.billingCountry) add("F11", "账单国家与出口一致", GRADE.COMMUNITY, "UNKNOWN", null, "未提供 --billing-country");
  else if (!loc) add("F11", "账单国家与出口一致", GRADE.COMMUNITY, "UNKNOWN", null, "没有出口地区");
  else add("F11", "账单国家与出口一致", GRADE.COMMUNITY, ctx.billingCountry === loc ? "CLEAR" : "HIT", "MEDIUM", `账单 ${ctx.billingCountry}，出口 ${loc}`);

  // F12 本机多账号（只有 Codex 会话记录带账号）
  if (vendor === "openai") {
    if (ctx.codexAccounts30d === null || ctx.codexAccounts30d === undefined) add("F12", "本机账号数量正常", GRADE.COMMUNITY, "UNKNOWN", null, "近期没有能识别账号的 Codex 会话记录");
    else add("F12", "本机账号数量正常", GRADE.COMMUNITY, ctx.codexAccounts30d >= 3 ? "HIT" : "CLEAR", "MEDIUM", `近 30 天本机 Codex 出现 ${ctx.codexAccounts30d} 个账号（阈值为启发式）`);
  }

  return {
    vendor,
    label: meta.label,
    inUse: authMode !== "none" || Boolean(info.present),
    authMode,
    exit: exit ? { host: exit.host, loc: exit.trace?.loc || null, maskedIp: maskIp(exit.trace?.ip), route: exit.route, ok: exit.ok, status: exit.status } : null,
    level: levelOf(factors),
    factors,
    unchecked: factors.filter((f) => f.status === "UNKNOWN" || f.status === "UNVERIFIED").map((f) => f.id),
  };
}

function wrapperNote(ctx) {
  const parts = [];
  if (ctx.wrappers?.length) parts.push(`PATH 上有已知订阅转 API 工具：${ctx.wrappers.join(", ")}`);
  if (ctx.otherRelays?.length) parts.push(ctx.otherRelays.join("；"));
  return `${parts.join("；")}。存在不代表正在使用；若它在转接你的订阅登录态，属官方禁止用法，请自查`;
}

export function levelOf(factors) {
  const hits = factors.filter((f) => f.status === "HIT").map((f) => W[f.weight] ?? 0);
  const top = hits.length ? Math.max(...hits) : -1;
  if (top === 3) return "HIGH";
  if (top === 2) return "MEDIUM";
  if (factors.some((f) => ["F1", "F2"].includes(f.id) && (f.status === "UNKNOWN" || f.status === "UNVERIFIED"))) return "LOW_WITH_GAPS";
  return "LOW";
}

/** 出口历史只存地区与 /24（IPv6 /64）前缀哈希，不存 IP。 */
export function historyEntry(exits, now = new Date()) {
  const vendors = {};
  for (const [vendor, id] of [["openai", "chatgpt"], ["anthropic", "anthropic-api"]]) {
    const t = exits?.targets.find((x) => x.id === id);
    if (t?.trace?.loc) vendors[vendor] = { loc: t.trace.loc, prefixHash: t.trace.ip ? shortHash(ipPrefix(t.trace.ip, 4)) : null };
  }
  const g = googleInferredLoc(exits);
  if (g?.loc) vendors.google = { loc: g.loc, prefixHash: g.ip ? shortHash(ipPrefix(g.ip, 4)) : null };
  return Object.keys(vendors).length ? { ts: now.toISOString(), vendors } : null;
}
