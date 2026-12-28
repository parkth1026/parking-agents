/**
 * 本机环境（零网络）：系统代理、DNS、时区/语言，以及 Anthropic / Google 两家的本地配置。
 * 只读元数据：凭据只登记用于脱敏，报告里只出现“有/没有”和主机名。
 */

import { spawnSync } from "node:child_process";
import dns from "node:dns";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { readJsonSafe, registerSecret, shortHash } from "../shared/lib-common.mjs";
import { urlHost } from "./lib-common.mjs";

/* ------------------------------ 系统代理 ------------------------------ */

/** Windows 注册表 / macOS scutil 的系统代理（浏览器默认走它，终端 CLI 默认不走）。 */
export function readSystemProxy(platform = process.platform, run = spawnSync) {
  if (platform === "win32") {
    const r = run("reg", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"], { encoding: "utf8", windowsHide: true });
    if (r.error || r.status !== 0) return { supported: true, error: "读取注册表失败" };
    return parseWindowsReg(String(r.stdout));
  }
  if (platform === "darwin") {
    const r = run("scutil", ["--proxy"], { encoding: "utf8" });
    if (r.error || r.status !== 0) return { supported: true, error: "scutil --proxy 失败" };
    return parseScutil(String(r.stdout));
  }
  return { supported: false, note: "Linux 桌面代理设置分散（GNOME/KDE 各不同），只看环境变量" };
}

export function parseWindowsReg(text) {
  const val = (name) => text.match(new RegExp(`^\\s*${name}\\s+REG_\\w+\\s+(.*)$`, "mi"))?.[1]?.trim() ?? null;
  const enable = val("ProxyEnable");
  const server = val("ProxyServer");
  const pac = val("AutoConfigURL");
  return {
    supported: true,
    enabled: enable ? parseInt(enable, 16) === 1 || enable === "1" : false,
    server: server ? server.split(";")[0].replace(/^\w+=/, "") : null,
    pac: pac ? urlHost(pac)?.display || "<pac>" : null,
  };
}

export function parseScutil(text) {
  const kv = Object.fromEntries([...text.matchAll(/^\s*(\w+)\s*:\s*(.+)$/gm)].map((m) => [m[1], m[2].trim()]));
  const on = (k) => kv[k] === "1";
  const pick = on("HTTPSEnable") ? ["HTTPSProxy", "HTTPSPort"] : on("SOCKSEnable") ? ["SOCKSProxy", "SOCKSPort"] : on("HTTPEnable") ? ["HTTPProxy", "HTTPPort"] : null;
  return {
    supported: true,
    enabled: Boolean(pick),
    server: pick ? `${kv[pick[0]]}:${kv[pick[1]]}` : null,
    pac: on("ProxyAutoConfigEnable") ? urlHost(kv.ProxyAutoConfigURLString)?.display || "<pac>" : null,
  };
}

/* ------------------------------ DNS 与时区 ------------------------------ */

export function classifyIp(ip) {
  if (/^127\.|^::1$/.test(ip)) return "loopback";
  if (/^198\.(18|19)\./.test(ip)) return "fake-ip";
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|f[cd][0-9a-f]{2}:|fe80:)/i.test(ip)) return "private";
  return "public";
}

export function readDns(servers = dns.getServers()) {
  return servers.map((s) => {
    // 形如 8.8.8.8、1.2.3.4:5353、2001:db8::1、[2001:db8::1]:53
    const ip = s.startsWith("[") ? s.slice(1, s.indexOf("]")) : s.split(":").length === 2 ? s.split(":")[0] : s;
    return { server: ip, kind: classifyIp(ip) };
  });
}

export function readLocale() {
  const o = Intl.DateTimeFormat().resolvedOptions();
  return { timeZone: o.timeZone || null, locale: o.locale || null };
}

/** 常见时区到国家（只覆盖常见地区；查不到时不下结论）。 */
const TZ_COUNTRY = {
  "Asia/Shanghai": "CN", "Asia/Chongqing": "CN", "Asia/Harbin": "CN", "Asia/Urumqi": "CN", "PRC": "CN",
  "Asia/Hong_Kong": "HK", "Asia/Macau": "MO", "Asia/Taipei": "TW", "Asia/Singapore": "SG", "Asia/Tokyo": "JP",
  "Asia/Seoul": "KR", "Asia/Kuala_Lumpur": "MY", "Asia/Bangkok": "TH", "Asia/Jakarta": "ID", "Asia/Manila": "PH",
  "Asia/Ho_Chi_Minh": "VN", "Asia/Kolkata": "IN", "Asia/Calcutta": "IN", "Asia/Dubai": "AE", "Asia/Tehran": "IR",
  "Asia/Pyongyang": "KP", "Asia/Damascus": "SY", "Europe/Moscow": "RU", "Europe/Minsk": "BY", "America/Havana": "CU",
  "Europe/London": "GB", "Europe/Dublin": "IE", "Europe/Paris": "FR", "Europe/Berlin": "DE", "Europe/Amsterdam": "NL",
  "Europe/Madrid": "ES", "Europe/Rome": "IT", "Europe/Zurich": "CH", "Europe/Stockholm": "SE", "Europe/Warsaw": "PL",
  "Europe/Istanbul": "TR", "Europe/Kiev": "UA", "Europe/Kyiv": "UA", "Australia/Sydney": "AU", "Australia/Melbourne": "AU",
  "Pacific/Auckland": "NZ", "America/New_York": "US", "America/Chicago": "US", "America/Denver": "US", "America/Phoenix": "US",
  "America/Los_Angeles": "US", "America/Anchorage": "US", "Pacific/Honolulu": "US", "America/Toronto": "CA", "America/Vancouver": "CA",
  "America/Mexico_City": "MX", "America/Sao_Paulo": "BR", "America/Argentina/Buenos_Aires": "AR",
};
export function tzCountry(tz) {
  return TZ_COUNTRY[tz] || null;
}

/* ------------------------------ PATH ------------------------------ */

export function findOnPath(name, env = process.env, platform = process.platform) {
  const dirs = String(env.PATH || env.Path || "").split(path.delimiter).filter(Boolean);
  const exts = platform === "win32" ? ["", ...String(env.PATHEXT || ".EXE;.CMD;.BAT;.PS1").split(";").map((e) => e.toLowerCase())] : [""];
  for (const d of dirs) for (const e of exts) if (existsSync(path.join(d, name + e))) return path.join(d, name + e);
  return null;
}

/** 把订阅登录态转成 API 的已知工具（存在于 PATH 不代表正在使用，只提示自查）。 */
export const KNOWN_WRAPPERS = ["cli-proxy-api", "cliproxyapi", "antigravity-claude-proxy", "gcli2api", "aiclient2api", "sub2api"];

/* ------------------------------ Anthropic ------------------------------ */

const PROXY_ENV_KEYS = ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy", "NO_PROXY", "no_proxy"];

function isLocalHost(host) {
  return /^(localhost|127\.\d+\.\d+\.\d+|\[?::1\]?|0\.0\.0\.0)$/i.test(host || "");
}

/**
 * Claude Code 本地画像。settings.json 的 env 会注入 Claude Code 进程，
 * 所以这里的代理变量会让 Claude 的流量走和终端不同的出口。
 */
export function inspectClaude({ home = os.homedir(), env = process.env } = {}) {
  const dir = env.CLAUDE_CONFIG_DIR ? path.resolve(env.CLAUDE_CONFIG_DIR) : path.join(home, ".claude");
  const statePath = env.CLAUDE_CONFIG_DIR ? path.join(dir, ".claude.json") : path.join(home, ".claude.json");
  const present = existsSync(dir) || existsSync(statePath);
  const settings = readJsonSafe(path.join(dir, "settings.json"), {}) || {};
  const senv = settings.env && typeof settings.env === "object" ? settings.env : {};
  const state = readJsonSafe(statePath, {}) || {};
  const oauth = state.oauthAccount || null;
  for (const v of [oauth?.emailAddress, oauth?.accountUuid, oauth?.organizationUuid, senv.ANTHROPIC_API_KEY, senv.ANTHROPIC_AUTH_TOKEN, env.ANTHROPIC_API_KEY, env.ANTHROPIC_AUTH_TOKEN]) registerSecret(v);

  const pick = (k) => (senv[k] ? { value: senv[k], source: "settings.json env" } : env[k] ? { value: env[k], source: "终端环境变量" } : null);
  const base = pick("ANTHROPIC_BASE_URL");
  const baseHost = base ? urlHost(base.value) : null;
  const flags = {
    apiKey: Boolean(pick("ANTHROPIC_API_KEY")),
    authToken: Boolean(pick("ANTHROPIC_AUTH_TOKEN")),
    apiKeyHelper: Boolean(settings.apiKeyHelper),
    bedrock: /^(1|true)$/i.test(pick("CLAUDE_CODE_USE_BEDROCK")?.value || ""),
    vertex: /^(1|true)$/i.test(pick("CLAUDE_CODE_USE_VERTEX")?.value || ""),
    oauth: Boolean(oauth),
  };
  const settingsProxyEnv = Object.fromEntries(PROXY_ENV_KEYS.filter((k) => senv[k]).map((k) => [k, senv[k]]));

  let authMode = "none";
  let relay = null;
  if (flags.bedrock || flags.vertex) authMode = "cloud";
  else if (baseHost && !/(^|\.)anthropic\.com$/.test(baseHost.host)) {
    authMode = "relay";
    relay = { host: baseHost.display, local: isLocalHost(baseHost.host), source: base.source };
  } else if (flags.apiKey || flags.authToken || flags.apiKeyHelper) authMode = "api_key";
  else if (flags.oauth) authMode = "oauth";

  const result = {
    present,
    configDir: dir,
    authMode,
    accountHash: oauth?.accountUuid ? shortHash(oauth.accountUuid) : "unknown",
    flags,
    relay,
    baseUrl: baseHost?.display || null,
    settingsProxy: Object.keys(settingsProxyEnv).length
      ? Object.fromEntries(Object.entries(settingsProxyEnv).map(([k, v]) => [k, /no_proxy/i.test(k) ? v : urlHost(/:\/\//.test(v) ? v : `http://${v}`)?.display || "<proxy>"]))
      : null,
  };
  // 原始代理值可能带凭据：只供探测使用，不进报告
  Object.defineProperty(result, "proxyEnv", { value: settingsProxyEnv, enumerable: false });
  return result;
}

/* ------------------------------ Google ------------------------------ */

const GOOGLE_ENDPOINT_ENV = ["GOOGLE_GEMINI_BASE_URL", "CODE_ASSIST_ENDPOINT", "GOOGLE_VERTEX_BASE_URL", "GEMINI_API_BASE_URL"];

function isGoogleHost(host) {
  return /(^|\.)(googleapis\.com|google\.com|googleusercontent\.com)$/.test(host || "");
}

/** 在配置 JSON 里找“看起来是服务端点”的 URL（键名含 url/endpoint/base/host，值为 http(s) 地址；代理键单独收集）。 */
export function scanEndpoints(obj, file, out = { endpoints: [], proxies: [] }, keyPath = "") {
  if (!obj || typeof obj !== "object") return out;
  for (const [k, v] of Object.entries(obj)) {
    const kp = keyPath ? `${keyPath}.${k}` : k;
    if (typeof v === "string" && /^https?:\/\//i.test(v)) {
      const h = urlHost(v);
      if (!h) continue;
      if (/proxy/i.test(k)) out.proxies.push({ file, key: kp, host: h.display });
      else if (/url|endpoint|base|host|server/i.test(k)) out.endpoints.push({ file, key: kp, host: h.display, official: isGoogleHost(h.host), local: isLocalHost(h.host) });
    } else if (v && typeof v === "object") scanEndpoints(v, file, out, kp);
  }
  return out;
}

export function inspectGoogle({ home = os.homedir(), env = process.env } = {}) {
  const dir = path.join(home, ".gemini");
  const antigravity = existsSync(path.join(dir, "antigravity")) || existsSync(path.join(dir, "antigravity-cli"));
  const files = [path.join(dir, "settings.json"), path.join(dir, "config", "config.json")];
  const scan = { endpoints: [], proxies: [] };
  let geminiAuthType = null;
  let rawProxy = null;
  for (const f of files) {
    const j = readJsonSafe(f);
    if (!j) continue;
    if (f.endsWith("settings.json")) geminiAuthType = j.security?.auth?.selectedType || j.selectedAuthType || null;
    if (typeof j.proxy === "string") {
      rawProxy ||= j.proxy;
      scan.proxies.push({ file: path.basename(f), key: "proxy", host: urlHost(j.proxy)?.display || "<proxy>" });
    }
    scanEndpoints(j, path.basename(f), scan);
  }
  for (const k of GOOGLE_ENDPOINT_ENV) {
    const h = env[k] ? urlHost(env[k]) : null;
    if (h) scan.endpoints.push({ file: "终端环境变量", key: k, host: h.display, official: isGoogleHost(h.host), local: isLocalHost(h.host) });
  }
  for (const v of [env.GEMINI_API_KEY, env.GOOGLE_API_KEY]) registerSecret(v);
  const flags = {
    antigravity,
    apiKey: Boolean(env.GEMINI_API_KEY || env.GOOGLE_API_KEY),
    vertex: /^(1|true)$/i.test(env.GOOGLE_GENAI_USE_VERTEXAI || ""),
    geminiAuthType,
  };
  const nonOfficial = scan.endpoints.filter((e) => !e.official);
  let authMode = "none";
  if (nonOfficial.length) authMode = "relay";
  else if (antigravity || /oauth|login/i.test(geminiAuthType || "")) authMode = "oauth";
  else if (flags.vertex || /vertex/i.test(geminiAuthType || "")) authMode = "cloud";
  else if (flags.apiKey || /api-key/i.test(geminiAuthType || "")) authMode = "api_key";
  const result = {
    present: existsSync(dir),
    authMode,
    flags,
    endpoints: scan.endpoints,
    nonOfficialEndpoints: nonOfficial,
    configProxies: scan.proxies,
  };
  Object.defineProperty(result, "proxyEnv", { value: rawProxy ? { HTTPS_PROXY: rawProxy } : {}, enumerable: false });
  return result;
}

/** 三家 CLI 是否在 PATH 上，以及已知转 API 工具。 */
export function inspectBinaries(env = process.env, platform = process.platform) {
  const cli = Object.fromEntries(["codex", "claude", "agy", "gemini"].map((n) => [n, Boolean(findOnPath(n, env, platform))]));
  const wrappers = KNOWN_WRAPPERS.filter((n) => findOnPath(n, env, platform));
  return { cli, wrappers };
}
