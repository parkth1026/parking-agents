#!/usr/bin/env node
// ai-model-check / env 回归测试（零外网、零额度）。
// 惯例：check() 计数器；代理隧道用本机假代理验证；CLI 用 --fixture 黑盒调用，外网请求一律被本地陷阱代理拦下并记录。
// 断言 ↔ 验收条件（references/design.md）映射：AC-1、AC-8、AC-16 至 AC-24。
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { maskIp, shortHash } from "../scripts/shared/lib-common.mjs";
import { parseExecJsonl } from "../scripts/shared/lib-codex-io.mjs";
import { redactText } from "../scripts/environment/lib-common.mjs";
import { mergeProxyEnv, noProxyMatch, openTunnel, parseProxyUrl, parseTrace, probeExits, resolveProxy } from "../scripts/environment/lib-net.mjs";
import { classifyIp, inspectClaude, inspectGoogle, parseScutil, parseWindowsReg, readDns, tzCountry } from "../scripts/environment/lib-local.mjs";
import { analyzeQuota, assessCodexEvidence, inspectCodex, loadSessions, parseRolloutFile, pickProbeModels, scanLogDatabases } from "../scripts/environment/lib-codex.mjs";
import { assessVendor, detectExitSplit, historyEntry, levelOf, normalizeReputation } from "../scripts/environment/lib-risk.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI = path.join(ROOT, "scripts", "environment", "env-check.mjs");
const TMP = mkdtempSync(path.join(os.tmpdir(), "aec-test-"));

let pass = 0;
let fail = 0;
async function check(name, cond) {
  let ok = false;
  try {
    ok = typeof cond === "function" ? Boolean(await cond()) : Boolean(cond);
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

let DatabaseSync = null;
try {
  process.removeAllListeners("warning");
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  // 没有 node:sqlite 时跳过日志库用例
}

/* ---------------- 夹具 ---------------- */

const RAW_ACCOUNT = "acct-raw-secret-7781";
const OTHER_ACCOUNT = "acct-other-5512";
const RAW_EMAIL = "fixture.person@example.org";
const CLAUDE_EMAIL = "claude.user@example.net";
const CLAUDE_UUID = "uuid-claude-raw-99231";
const RAW_IP = "203.0.113.77";
const RAW_IP6 = "2001:db8:abcd:12::77";
const PROXY_SECRET = "pw-very-secret-42";
const END = Date.now() - 3600000;
const at = (ms) => new Date(ms).toISOString();

function fakeJwt(plan) {
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${enc({ alg: "none" })}.${enc({ email: RAW_EMAIL, "https://api.openai.com/auth": { chatgpt_account_id: RAW_ACCOUNT, chatgpt_plan_type: plan }, pad: "x".repeat(40) })}.sig`;
}

const flaggedWarning = { timestamp: at(END), type: "event_msg", payload: { type: "warning", message: "Your account was flagged for potentially high-risk cyber activity and this request was routed to gpt-6.1-terra as a fallback." } };
const assistantChatter = { timestamp: at(END), type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "We discussed whether accounts get flagged for cyber_policy reasons." }] } };
const pastedWarning = { timestamp: at(END), type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: `Warning: Your account was flagged for potentially high-risk cyber activity, mail ${RAW_EMAIL}` }] } };
const sessionAt = (account, ms, extra = [], model = "gpt-6.1-sol") => [
  { timestamp: at(ms - 60000), type: "session_meta", payload: { id: `s-${account}-${ms}`, creator_account_id: account, cli_version: "0.174.0" } },
  ...extra,
  { timestamp: at(ms + 60000), type: "turn_context", payload: { model, effort: "high" } },
];
const rerouteLogs = [
  ...Array.from({ length: 5 }, () => "app-server event: turn/completed targeted_connections=1"),
  "app-server event: model/rerouted targeted_connections=1",
  "app-server event: turn/moderationMetadata targeted_connections=1",
];

function makeCodexHome(name, { sessions, logRows = [], config = 'model = "gpt-6.1-sol"\n' }) {
  const home = path.join(TMP, name, ".codex");
  mkdirSync(path.join(home, "sessions", "2026", "12", "01"), { recursive: true });
  writeFileSync(path.join(home, "auth.json"), JSON.stringify({ auth_mode: "chatgpt", tokens: { account_id: RAW_ACCOUNT, id_token: fakeJwt("pro"), access_token: fakeJwt("pro") } }));
  writeFileSync(path.join(home, "config.toml"), config);
  sessions.forEach((lines, i) => writeFileSync(path.join(home, "sessions", "2026", "12", "01", `rollout-${i}.jsonl`), lines.map((l) => JSON.stringify(l)).join("\n") + "\n"));
  if (DatabaseSync && logRows.length) {
    const db = new DatabaseSync(path.join(home, "logs_2.sqlite"));
    db.exec("create table logs (id integer primary key autoincrement, ts integer not null, ts_nanos integer not null, level text not null, target text not null, feedback_log_body text)");
    const ins = db.prepare("insert into logs (ts, ts_nanos, level, target, feedback_log_body) values (?, 0, 'TRACE', 'codex_app_server::outgoing_message', ?)");
    for (const body of logRows) ins.run(Math.floor(END / 1000), body);
    db.close();
  }
  return home;
}

/** 用户目录：含 .claude / .claude.json / .gemini。 */
function makeUserHome(name, { claudeSettings = {}, claudeState = {}, gemini = null, antigravity = false } = {}) {
  const home = path.join(TMP, name);
  mkdirSync(path.join(home, ".claude"), { recursive: true });
  writeFileSync(path.join(home, ".claude", "settings.json"), JSON.stringify(claudeSettings));
  writeFileSync(path.join(home, ".claude.json"), JSON.stringify(claudeState));
  if (gemini || antigravity) {
    mkdirSync(path.join(home, ".gemini", "config"), { recursive: true });
    if (antigravity) mkdirSync(path.join(home, ".gemini", "antigravity"), { recursive: true });
    if (gemini?.settings) writeFileSync(path.join(home, ".gemini", "settings.json"), JSON.stringify(gemini.settings));
    if (gemini?.config) writeFileSync(path.join(home, ".gemini", "config", "config.json"), JSON.stringify(gemini.config));
  }
  return home;
}

const direct = { mode: "direct", reason: "未设置代理环境变量" };
function trace(id, vendor, host, loc, { ip = RAW_IP, route = direct, ok = true, status = 200, error = null } = {}) {
  return { id, vendor, host, kind: "trace", route, status, ok, trace: ok ? { ip, loc, colo: "SIN", warp: "off", tls: "TLSv1.3", http: "http/1.1" } : null, remoteFamily: 4, elapsedMs: 120, error };
}
function makeExits({ loc = "SG", ip = RAW_IP, route = direct, googleRoute = route, dual = null, anthropicStatus = 200 } = {}) {
  return {
    targets: [
      trace("chatgpt", "openai", "chatgpt.com", loc, { ip, route }),
      trace("openai-api", "openai", "api.openai.com", loc, { ip, route }),
      trace("claude-ai", "anthropic", "claude.ai", loc, { ip, route }),
      anthropicStatus === 200
        ? trace("anthropic-api", "anthropic", "api.anthropic.com", loc, { ip, route })
        : trace("anthropic-api", "anthropic", "api.anthropic.com", loc, { ip, route, ok: false, status: anthropicStatus, error: `HTTP ${anthropicStatus}` }),
      { id: "gemini-api", vendor: "google", host: "generativelanguage.googleapis.com", kind: "connectivity", route: googleRoute, status: 404, ok: true, elapsedMs: 200, error: null },
      { id: "cloudcode", vendor: "google", host: "cloudcode-pa.googleapis.com", kind: "connectivity", route: googleRoute, status: 404, ok: true, elapsedMs: 200, error: null },
    ],
    dualStack: dual,
    dualStackSkipped: dual ? null : "走代理时由代理决定地址族，不做双栈对比",
  };
}
const sysOff = { supported: true, enabled: false, server: null, pac: null };
const sgLocale = { timeZone: "Asia/Singapore", locale: "zh-CN" };
const baseCtx = (over = {}) => ({ info: { authMode: "oauth", present: true }, exits: makeExits(), system: { sysProxy: sysOff, locale: sgLocale, fakeIp: null }, reputation: {}, history: [], pooled: null, billingCountry: null, codexAccounts30d: 1, wrappers: [], otherRelays: [], ...over });
const F = (a) => Object.fromEntries(a.factors.map((f) => [f.id, f]));
const dcRep = { [RAW_IP]: normalizeReputation({ ipinfo: { ip: RAW_IP, country: "SG", org: "AS14061 DigitalOcean, LLC" } }) };

/* ---------------- 1. 技能骨架 ---------------- */

const skillMd = readFileSync(path.join(ROOT, "SKILL.md"), "utf8");
const yaml = readFileSync(path.join(ROOT, "agents", "openai.yaml"), "utf8");
await check("AC-1 SKILL.md 声明 disable-model-invocation: true", /^disable-model-invocation:\s*true\s*$/m.test(skillMd));
await check("AC-1 openai.yaml 声明 allow_implicit_invocation: false", /allow_implicit_invocation:\s*false/.test(yaml));
await check("AC-22 SKILL.md 把 E5 写成线索并转述 caveats，声明关注级别不是降智证据", /E5/.test(skillMd) && /quota\.caveats/.test(skillMd) && /不能直接说成被共享/.test(skillMd) && /关注级别是启发式的，不是概率/.test(skillMd));

/* ---------------- 2. 代理解析与隧道 ---------------- */

await check("AC-16 HTTPS_PROXY 优先于 ALL_PROXY 与 HTTP_PROXY", resolveProxy("chatgpt.com", { HTTPS_PROXY: "http://127.0.0.1:1", ALL_PROXY: "socks5://127.0.0.1:2", HTTP_PROXY: "http://127.0.0.1:3" }).proxy.port === 1);
await check("AC-16 小写变量优先（与 curl 一致）", resolveProxy("chatgpt.com", { https_proxy: "http://127.0.0.1:11", HTTPS_PROXY: "http://127.0.0.1:12" }).proxy.port === 11);
await check("AC-16 只有 HTTP_PROXY 时标记 httpProxyFallback", resolveProxy("chatgpt.com", { HTTP_PROXY: "127.0.0.1:7890" }).httpProxyFallback === true);
await check("AC-16 无协议前缀按 http 解析", parseProxyUrl("127.0.0.1:7890")?.protocol === "http");
await check("AC-16 NO_PROXY 后缀匹配", noProxyMatch("api.openai.com", 443, "localhost,.openai.com") && noProxyMatch("claude.ai", 443, "claude.ai") && !noProxyMatch("notclaude.ai", 443, "claude.ai"));
await check("AC-16 NO_PROXY 端口与通配", noProxyMatch("x.com", 443, "x.com:443") && !noProxyMatch("x.com", 443, "x.com:8443") && noProxyMatch("any.host", 443, "*"));
await check("AC-16 NO_PROXY 命中时直连", resolveProxy("claude.ai", { HTTPS_PROXY: "http://127.0.0.1:1", NO_PROXY: "claude.ai" }).mode === "direct");
await check("AC-16 非法代理地址判 invalid", resolveProxy("claude.ai", { HTTPS_PROXY: "ftp://x" }).mode === "invalid");
await check("AC-16 settings 代理覆盖终端变量（大小写一起替换）", resolveProxy("claude.ai", mergeProxyEnv({ https_proxy: "http://127.0.0.1:1" }, { HTTPS_PROXY: "http://127.0.0.1:9" })).proxy.port === 9);
await check("AC-16 parseTrace 解析 Cloudflare 文本", (() => {
  const t = parseTrace(`fl=1\nh=chatgpt.com\nip=${RAW_IP}\nloc=sg\ncolo=SIN\nwarp=off\n`);
  return t.loc === "SG" && t.ip === RAW_IP && t.colo === "SIN";
})());

function listen(server) {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
}
// 目标：回显服务
const echo = net.createServer((s) => s.on("data", (d) => s.write(Buffer.concat([Buffer.from("echo:"), d]))));
const echoPort = await listen(echo);

// HTTP CONNECT 假代理：记录 CONNECT 目标与认证头
const httpSeen = [];
const httpProxy = net.createServer((c) => {
  let buf = "";
  const onData = (d) => {
    buf += d.toString("latin1");
    const i = buf.indexOf("\r\n\r\n");
    if (i < 0) return;
    c.removeListener("data", onData);
    const target = buf.match(/^CONNECT (\S+)/)?.[1];
    const auth = buf.match(/Proxy-Authorization: Basic (\S+)/i)?.[1];
    httpSeen.push({ target, auth: auth ? Buffer.from(auth, "base64").toString() : null });
    if (target?.startsWith("deny")) return c.end("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n");
    const [, port] = target.split(":");
    const up = net.connect(Number(port), "127.0.0.1", () => {
      c.write("HTTP/1.1 200 Connection established\r\n\r\n");
      c.pipe(up).pipe(c);
    });
    up.on("error", () => c.destroy());
  };
  c.on("data", onData);
  c.on("error", () => {});
});
const httpProxyPort = await listen(httpProxy);

// SOCKS5 假代理：记录地址类型与认证
const socksSeen = [];
const socksProxy = net.createServer((c) => {
  let stage = 0;
  let buf = Buffer.alloc(0);
  let rec = {};
  c.on("error", () => {});
  c.on("data", function onData(d) {
    buf = Buffer.concat([buf, d]);
    if (stage === 0 && buf.length >= 2 && buf.length >= 2 + buf[1]) {
      const methods = [...buf.subarray(2, 2 + buf[1])];
      buf = buf.subarray(2 + buf[1]);
      stage = methods.includes(2) ? 1 : 2;
      c.write(Buffer.from([5, methods.includes(2) ? 2 : 0]));
    }
    if (stage === 1 && buf.length >= 2) {
      const ulen = buf[1];
      if (buf.length < 3 + ulen) return;
      const plen = buf[2 + ulen];
      if (buf.length < 3 + ulen + plen) return;
      rec.user = buf.subarray(2, 2 + ulen).toString();
      rec.pass = buf.subarray(3 + ulen, 3 + ulen + plen).toString();
      buf = buf.subarray(3 + ulen + plen);
      stage = 2;
      c.write(Buffer.from([1, rec.pass === "good" ? 0 : 1]));
      if (rec.pass !== "good") return c.end();
    }
    if (stage === 2 && buf.length >= 5) {
      const atyp = buf[3];
      const alen = atyp === 1 ? 4 : atyp === 4 ? 16 : buf[4] + 1;
      if (buf.length < 4 + alen + 2) return;
      rec.atyp = atyp;
      if (atyp === 3) rec.domain = buf.subarray(5, 5 + buf[4]).toString();
      const port = buf.readUInt16BE(4 + alen);
      buf = buf.subarray(4 + alen + 2);
      stage = 3;
      socksSeen.push(rec);
      c.removeListener("data", onData);
      const up = net.connect(port, "127.0.0.1", () => {
        c.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]));
        c.pipe(up).pipe(c);
      });
      up.on("error", () => c.destroy());
    }
  });
});
const socksPort = await listen(socksProxy);

async function roundTrip(proxyUrl, host) {
  const sock = await openTunnel(parseProxyUrl(proxyUrl), host, echoPort);
  return new Promise((resolve, reject) => {
    sock.once("data", (d) => {
      sock.destroy();
      resolve(d.toString());
    });
    sock.once("error", reject);
    sock.resume();
    sock.write("ping");
  });
}

await check("AC-16 HTTP CONNECT 隧道打通并带上认证", async () => {
  const r = await roundTrip(`http://alice:s3cret@127.0.0.1:${httpProxyPort}`, "localhost");
  const seen = httpSeen.at(-1);
  return r === "echo:ping" && seen.target === `localhost:${echoPort}` && seen.auth === "alice:s3cret";
});
await check("AC-16 HTTP CONNECT 非 200 时报错", async () => {
  try {
    await openTunnel(parseProxyUrl(`http://127.0.0.1:${httpProxyPort}`), "deny.example", 443);
    return false;
  } catch (err) {
    return /407/.test(err.message);
  }
});
await check("AC-16 socks5h 把域名交给代理解析（ATYP=3）", async () => {
  const r = await roundTrip(`socks5h://127.0.0.1:${socksPort}`, "localhost");
  const seen = socksSeen.at(-1);
  return r === "echo:ping" && seen.atyp === 3 && seen.domain === "localhost";
});
await check("AC-16 socks5 由本机解析后发 IP（ATYP=1/4）", async () => {
  const r = await roundTrip(`socks5://127.0.0.1:${socksPort}`, "localhost");
  return r === "echo:ping" && [1, 4].includes(socksSeen.at(-1).atyp);
});
await check("AC-16 SOCKS5 用户名密码认证", async () => {
  const r = await roundTrip(`socks5h://bob:good@127.0.0.1:${socksPort}`, "localhost");
  return r === "echo:ping" && socksSeen.at(-1).user === "bob";
});
await check("AC-16 SOCKS5 认证失败时报错", async () => {
  try {
    await openTunnel(parseProxyUrl(`socks5h://bob:bad@127.0.0.1:${socksPort}`), "localhost", echoPort);
    return false;
  } catch (err) {
    return /认证失败/.test(err.message);
  }
});
await check("AC-16 probeExits 按厂商路由：Anthropic 用 settings 代理，其余用终端变量", async () => {
  const calls = [];
  const get = async (host, p, { route, family }) => {
    calls.push({ host, route, family });
    return { ok: true, status: host.includes("googleapis") ? 404 : 200, body: `ip=${RAW_IP}\nloc=SG\n`, elapsedMs: 1 };
  };
  const r = await probeExits({ env: { HTTPS_PROXY: "http://127.0.0.1:7001" }, vendorEnv: { anthropic: { HTTPS_PROXY: "socks5h://127.0.0.1:7002" } }, get });
  const via = (h) => calls.find((c) => c.host === h).route.proxy.port;
  return via("chatgpt.com") === 7001 && via("api.anthropic.com") === 7002 && via("claude.ai") === 7002 && via("cloudcode-pa.googleapis.com") === 7001 && r.dualStack === null && r.targets.length === 6;
});
await check("AC-16 直连时额外做 IPv4 / IPv6 双栈探测", async () => {
  const fam = [];
  const get = async (host, p, { family }) => {
    if (family) fam.push(family);
    return { ok: true, status: 200, body: `ip=${RAW_IP}\nloc=SG\n`, elapsedMs: 1 };
  };
  const r = await probeExits({ env: {}, get });
  return fam.sort().join(",") === "4,6" && r.dualStack.length === 2;
});

/* ---------------- 3. 本机检查 ---------------- */

await check("AC-16 Windows 注册表代理解析", (() => {
  const r = parseWindowsReg("    ProxyEnable    REG_DWORD    0x1\r\n    ProxyServer    REG_SZ    http=127.0.0.1:7890;https=127.0.0.1:7890\r\n");
  return r.enabled && r.server === "127.0.0.1:7890";
})());
await check("AC-16 macOS scutil 代理解析", (() => {
  const r = parseScutil("<dictionary> {\n  HTTPSEnable : 1\n  HTTPSPort : 7890\n  HTTPSProxy : 127.0.0.1\n}");
  return r.enabled && r.server === "127.0.0.1:7890";
})());
await check("AC-16 DNS 分类：回环 / fake-ip / 私网 / 公网", classifyIp("127.0.0.1") === "loopback" && classifyIp("198.18.0.2") === "fake-ip" && classifyIp("192.168.1.1") === "private" && classifyIp("8.8.8.8") === "public");
await check("AC-16 DNS 服务器去端口", readDns(["1.2.3.4:5353", "[2001:db8::1]:53", "8.8.8.8"]).map((d) => d.server).join("|") === "1.2.3.4|2001:db8::1|8.8.8.8");
await check("AC-16 时区对照", tzCountry("Asia/Shanghai") === "CN" && tzCountry("America/Los_Angeles") === "US" && tzCountry("Mars/Base") === null);

const claudeOauthHome = makeUserHome("claude-oauth", { claudeState: { oauthAccount: { emailAddress: CLAUDE_EMAIL, accountUuid: CLAUDE_UUID } } });
const claudeRelayHome = makeUserHome("claude-relay", { claudeSettings: { env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:8080", ANTHROPIC_AUTH_TOKEN: "tok-should-hide-123", HTTPS_PROXY: `http://u:${PROXY_SECRET}@127.0.0.1:7890` } } });
const claudeKeyHome = makeUserHome("claude-key", { claudeSettings: { env: { ANTHROPIC_API_KEY: "sk-ant-should-hide-1234567890" } }, claudeState: { oauthAccount: { accountUuid: CLAUDE_UUID } } });
await check("AC-16 Claude OAuth 识别，账号只存哈希", (() => {
  const c = inspectClaude({ home: claudeOauthHome, env: {} });
  return c.authMode === "oauth" && c.accountHash.length === 8 && !JSON.stringify(c).includes(CLAUDE_UUID);
})());
await check("AC-16 Claude 本机转发识别为 relay(local)，settings 代理只显示主机", (() => {
  const c = inspectClaude({ home: claudeRelayHome, env: {} });
  return c.authMode === "relay" && c.relay.local && c.settingsProxy.HTTPS_PROXY === "http://127.0.0.1:7890" && !JSON.stringify(c).includes(PROXY_SECRET) && c.proxyEnv.HTTPS_PROXY.includes(PROXY_SECRET);
})());
await check("AC-16 Claude API Key 优先于 OAuth 判 api_key", inspectClaude({ home: claudeKeyHome, env: {} }).authMode === "api_key");
await check("AC-16 终端 ANTHROPIC_BASE_URL 指向第三方判 relay", inspectClaude({ home: claudeOauthHome, env: { ANTHROPIC_BASE_URL: "https://relay.example.com/v1" } }).relay?.host === "https://relay.example.com");

const googleRelayHome = makeUserHome("google-relay", { antigravity: true, gemini: { settings: { security: { auth: { selectedType: "oauth-personal" } }, advanced: { baseUrl: "https://my-relay.example.com/v1" } } } });
const googleOkHome = makeUserHome("google-ok", { antigravity: true, gemini: { config: { userSettings: { remoteControlHostname: "box" }, plugins: { a: { url: "https://generativelanguage.googleapis.com" } } } } });
await check("AC-16 Google 配置里的非官方端点判 relay", (() => {
  const g = inspectGoogle({ home: googleRelayHome, env: {} });
  return g.authMode === "relay" && g.nonOfficialEndpoints[0].host === "https://my-relay.example.com";
})());
await check("AC-16 Google 官方端点 + Antigravity 目录判 oauth", (() => {
  const g = inspectGoogle({ home: googleOkHome, env: {} });
  return g.authMode === "oauth" && g.nonOfficialEndpoints.length === 0;
})());
await check("AC-16 环境变量 CODE_ASSIST_ENDPOINT 指向第三方被识别", inspectGoogle({ home: googleOkHome, env: { CODE_ASSIST_ENDPOINT: "http://127.0.0.1:9000" } }).nonOfficialEndpoints[0]?.local === true);

/* ---------------- 4. Codex 证据（迁移） ---------------- */

const flaggedHome = makeCodexHome("codex-flagged", { sessions: [sessionAt(RAW_ACCOUNT, END, [flaggedWarning, assistantChatter])], logRows: rerouteLogs });
const cleanHome = makeCodexHome("codex-clean", { sessions: [sessionAt(RAW_ACCOUNT, END, [assistantChatter, pastedWarning])], logRows: rerouteLogs.slice(0, 5) });
const mixedHome = makeCodexHome("codex-mixed", { sessions: [sessionAt(RAW_ACCOUNT, END), sessionAt(OTHER_ACCOUNT, END)], logRows: rerouteLogs });
const relayCodexHome = makeCodexHome("codex-relay", { sessions: [], config: 'model_provider = "pool"\n[model_providers.pool]\nbase_url = "https://pool.example.com/v1?key=abc"\n' });

await check("AC-17 会话：系统警告算证据，助手正文不算，用户粘贴只记疑似", (() => {
  const a = parseRolloutFile(path.join(flaggedHome, "sessions", "2026", "12", "01", "rollout-0.jsonl"));
  const b = parseRolloutFile(path.join(cleanHome, "sessions", "2026", "12", "01", "rollout-0.jsonl"));
  return a.flagHits.length === 1 && a.suspectedHits.length === 0 && b.flagHits.length === 0 && b.suspectedHits.length === 1 && !b.suspectedHits[0].text.includes(RAW_EMAIL);
})());
await check("AC-17 探针输出识别分流", parseExecJsonl('{"type":"item.completed","item":{"type":"error","message":"model rerouted: gpt-6.1-sol -> gpt-6.1-terra (highRiskCyberActivity)"}}').reroutes[0]?.to === "gpt-6.1-terra");
await check("AC-16 Codex 自定义 provider 判 relay，地址去掉查询串", (() => {
  const c = inspectCodex(relayCodexHome);
  return c.authMode === "relay" && c.customBaseUrl === "https://pool.example.com";
})());
if (DatabaseSync) {
  const evid = async (home) => {
    const s = loadSessions(home);
    const acct = inspectCodex(home).accountHash;
    const mine = s.filter((x) => x.accountHash === acct);
    return assessCodexEvidence({ logs: await scanLogDatabases(home, s, acct), sessionHits: mine.flatMap((x) => x.flagHits), suspectedHits: mine.flatMap((x) => x.suspectedHits), probe: { ran: false } });
  };
  await check("AC-17 单账号目录：日志分流归属当前账号 → FLAG_CONFIRMED", async () => {
    const e = await evid(flaggedHome);
    return e.verdict === "FLAG_CONFIRMED" && e.confirmed.some((c) => c.includes("model/rerouted")) && e.blindSpots.length === 4;
  });
  await check("AC-17 多账号目录：日志事件不归给当前账号", async () => {
    const e = await evid(mixedHome);
    return e.verdict === "NO_EVIDENCE_FOUND_PASSIVE_ONLY" && e.notes.some((n) => n.includes("无法归属"));
  });
  await check("AC-17 干净目录 + 用户粘贴：只记疑似", async () => {
    const e = await evid(cleanHome);
    return e.verdict === "NO_EVIDENCE_FOUND_PASSIVE_ONLY" && e.notes.some((n) => n.includes("疑似"));
  });
} else console.log("  --  跳过日志库用例（无 node:sqlite）");

/* ---------------- 5. 风险分层 ---------------- */

await check("AC-18 机房 IP：Claude 订阅 HIGH", F(assessVendor("anthropic", baseCtx({ reputation: dcRep }))).F2.weight === "HIGH");
await check("AC-18 机房 IP：Codex 订阅 MEDIUM", F(assessVendor("openai", baseCtx({ reputation: dcRep }))).F2.weight === "MEDIUM");
await check("AC-18 机房 IP：Antigravity MEDIUM（同路由借用地区与 IP）", F(assessVendor("google", baseCtx({ reputation: dcRep }))).F2.weight === "MEDIUM");
await check("AC-18 机房 IP：API Key 只判 LOW", F(assessVendor("anthropic", baseCtx({ info: { authMode: "api_key" }, reputation: dcRep }))).F2.weight === "LOW");
await check("AC-18 不支持地区判 HIGH（三家）", ["openai", "anthropic", "google"].every((v) => assessVendor(v, baseCtx({ exits: makeExits({ loc: "HK" }) })).level === "HIGH"));
await check("AC-18 名单外地区判 UNVERIFIED 并给出官方链接", /anthropic\.com\/supported-countries/.test(F(assessVendor("anthropic", baseCtx({ exits: makeExits({ loc: "BR" }) }))).F1.detail));
await check("AC-18 自报共享池只影响对应厂商", (() => {
  const ctx = baseCtx({ pooled: new Set(["openai"]) });
  return assessVendor("openai", ctx).level === "HIGH" && F(assessVendor("anthropic", ctx)).F10.status === "CLEAR";
})());
await check("AC-18 中转模式：网络因子不适用", (() => {
  const f = F(assessVendor("anthropic", baseCtx({ info: { authMode: "relay", relay: { host: "https://relay.example.com", local: false } }, reputation: dcRep })));
  return f.F1.status === "NA" && f.F2.status === "NA" && f.F9.status === "HIT";
})());
await check("AC-18 Google 配置有非官方端点判 HIGH", assessVendor("google", baseCtx({ info: { authMode: "relay", nonOfficialEndpoints: [{ key: "baseUrl", host: "https://x.example" }] } })).level === "HIGH");
await check("AC-18 Claude 指向本机转发时，Google/Codex 提示自查而不升级", (() => {
  const f = F(assessVendor("google", baseCtx({ otherRelays: ["Claude Code 指向本机转发 http://127.0.0.1:8080"] })));
  return f.F9.status === "UNVERIFIED";
})());
await check("AC-18 未查信誉 → LOW_WITH_GAPS", assessVendor("openai", baseCtx()).level === "LOW_WITH_GAPS");
await check("AC-18 当前被 403 拦截判 HIGH", F(assessVendor("anthropic", baseCtx({ exits: makeExits({ anthropicStatus: 403 }) }))).F0.weight === "HIGH");
await check("AC-18 IPv4/IPv6 出口地区不一致判 MEDIUM", (() => {
  const dual = [{ family: 4, ok: true, trace: { ip: RAW_IP, loc: "SG" } }, { family: 6, ok: true, trace: { ip: RAW_IP6, loc: "CN" } }];
  return F(assessVendor("openai", baseCtx({ exits: makeExits({ dual }) }))).F5.weight === "MEDIUM";
})());
await check("AC-18 系统代理开、CLI 直连：Claude 订阅判分裂 MEDIUM，fake-ip 时不判", (() => {
  const sp = { supported: true, enabled: true, server: "127.0.0.1:7890", pac: null };
  const hit = F(assessVendor("anthropic", baseCtx({ system: { sysProxy: sp, locale: sgLocale, fakeIp: { fakeIp: false } } }))).F6;
  const tun = F(assessVendor("anthropic", baseCtx({ system: { sysProxy: sp, locale: sgLocale, fakeIp: { fakeIp: true } } }))).F6;
  return hit.status === "HIT" && hit.weight === "MEDIUM" && tun.status === "CLEAR";
})());
await check("AC-18 时区与出口不一致：Claude 订阅 MEDIUM、Codex LOW", (() => {
  const ctx = baseCtx({ system: { sysProxy: sysOff, locale: { timeZone: "Asia/Shanghai" }, fakeIp: null } });
  return F(assessVendor("anthropic", ctx)).F7.weight === "MEDIUM" && F(assessVendor("openai", ctx)).F7.weight === "LOW";
})());
await check("AC-18 socks5（不带 h）提示 DNS 不经代理", (() => {
  const route = { mode: "proxy", via: "socks5://127.0.0.1:1080", fromVar: "ALL_PROXY" };
  return F(assessVendor("openai", baseCtx({ exits: makeExits({ route }) }))).F8.status === "HIT";
})());
await check("AC-18 出口跳变：30 天内跨地区判 HIT", (() => {
  const now = Date.now();
  const history = ["SG", "SG", "JP", "SG"].map((loc, i) => ({ ts: new Date(now - (10 - i * 3) * 86400000).toISOString(), vendors: { anthropic: { loc, prefixHash: "aa" } } }));
  return F(assessVendor("anthropic", baseCtx({ history }), now)).F4.status === "HIT";
})());
await check("AC-18 本机 ≥3 个 Codex 账号判 HIT", F(assessVendor("openai", baseCtx({ codexAccounts30d: 3 }))).F12.status === "HIT");
await check("AC-18 Google 与 Cloudflare 不同路由时地区判 UNKNOWN", (() => {
  const exits = makeExits({ googleRoute: { mode: "proxy", via: "http://127.0.0.1:1", fromVar: "HTTPS_PROXY" } });
  return F(assessVendor("google", baseCtx({ exits }))).F1.status === "UNKNOWN";
})());
await check("AC-18 级别取最高权重", levelOf([{ id: "F3", status: "HIT", weight: "LOW" }, { id: "F6", status: "HIT", weight: "MEDIUM" }]) === "MEDIUM");
await check("AC-18 同路由但各家出口网段不同：检出分流，Google 地区不再借用", (() => {
  const exits = makeExits();
  exits.targets[2].trace.ip = "198.51.100.9";
  exits.targets[3].trace.ip = "198.51.100.9";
  const split = detectExitSplit(exits);
  const f1 = F(assessVendor("google", baseCtx({ exits }))).F1;
  return split?.distinctPrefixes === 2 && f1.status === "UNKNOWN" && /透明分流/.test(f1.detail) && detectExitSplit(makeExits()) === null;
})());
await check("AC-8 出口历史只存地区与前缀哈希", (() => {
  const h = JSON.stringify(historyEntry(makeExits()));
  return h.includes('"loc":"SG"') && !h.includes("203.0.113");
})());

/* ---------------- 6. 脱敏 ---------------- */

await check("AC-8 redactText 覆盖 JWT / sk / AIza / Bearer / 邮箱 / 公网 IP / URL 凭据，保留回环", (() => {
  const s = redactText(`${fakeJwt("pro")} sk-abcdefghijklmnop1234 AIza${"x".repeat(35)} Bearer abcdefghijklmnopqrstu ${RAW_EMAIL} ${RAW_IP} ${RAW_IP6} http://u:${PROXY_SECRET}@127.0.0.1:7890`);
  return !s.includes("eyJ") && !s.includes("sk-abc") && !s.includes("AIza") && !s.includes(RAW_EMAIL) && !s.includes(RAW_IP) && !s.includes(RAW_IP6) && !s.includes(PROXY_SECRET) && s.includes("127.0.0.1");
})());
await check("AC-8 环境体检保留私网地址，公网地址打码", redactText("192.168.1.1 ::1 203.0.113.9") === "192.168.1.1 ::1 203.0.113.*");
await check("AC-8 会话警告先脱敏再截断：截断点落在令牌中间时不留残片", () => {
  const file = path.join(TMP, "rollout-truncate.jsonl");
  const jwt = `eyJ${"a".repeat(40)}.eyJ${"b".repeat(400)}.sig`;
  const line = { timestamp: at(END), type: "event_msg", payload: { type: "warning", message: `${"x".repeat(200)} flagged for potentially high-risk cyber activity ${jwt}` } };
  writeFileSync(file, JSON.stringify(line) + "\n");
  const hit = parseRolloutFile(file).flagHits[0];
  return hit && !hit.text.includes("eyJ") && !hit.text.includes("bbbbbbbbbb");
});
await check("AC-8 maskIp 打码 IPv4 与 IPv6", maskIp(RAW_IP) === "203.0.113.*" && maskIp(RAW_IP6) === "2001:db8:abcd::*");

/* ---------------- 7. CLI 黑盒 ---------------- */

// 陷阱代理：记录所有 CONNECT 目标并拒绝，用来证明“发了哪些包”
const trapSeen = [];
const trap = net.createServer((c) => {
  c.on("error", () => {});
  c.once("data", (d) => {
    trapSeen.push(d.toString("latin1").match(/^CONNECT (\S+)/)?.[1] || "non-connect");
    c.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
  });
});
const trapPort = await listen(trap);

const CLEAN_ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(https?_proxy|all_proxy|no_proxy|anthropic_|claude_|gemini_|google_|code_assist|ipapi_key|codex_home|ai_model_check_state)/i.test(k)));
function runCli(args, { env = {}, expect = 0, cwd, cli = CLI } = {}) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, ["--disable-warning=ExperimentalWarning", cli, ...args], { cwd: cwd ?? TMP, env: { ...CLEAN_ENV, ...env }, encoding: "utf8", timeout: 60000 }, (err, stdout, stderr) => {
      const code = err ? err.code : 0;
      if (code !== expect) return reject(new Error(`期望退出码 ${expect}，实际 ${code}: ${String(stderr || stdout).slice(0, 300)}`));
      resolve({ code, stdout, stderr });
    });
  });
}
const fullHome = makeUserHome("full", {
  claudeSettings: { env: { HTTPS_PROXY: `http://u:${PROXY_SECRET}@127.0.0.1:7890` } },
  claudeState: { oauthAccount: { emailAddress: CLAUDE_EMAIL, accountUuid: CLAUDE_UUID } },
  antigravity: true,
});
const fixturePath = path.join(TMP, "fixture.json");
writeFileSync(fixturePath, JSON.stringify({
  exits: makeExits({ dual: [{ family: 4, ok: true, trace: { ip: RAW_IP, loc: "SG" } }, { family: 6, ok: false, trace: null, error: "ENETUNREACH" }] }),
  fakeIp: { host: "chatgpt.com", fakeIp: false, families: [4] },
  sysProxy: sysOff,
  dns: [{ server: "8.8.8.8", kind: "public" }],
  locale: sgLocale,
  reputation: { [RAW_IP]: { ipinfo: { ip: RAW_IP, country: "SG", org: "AS14061 DigitalOcean, LLC" } } },
}));
const outPath = path.join(TMP, "out", "env.json");
const stateDir = path.join(TMP, "state");
const common = ["--home", fullHome, "--codex-home", flaggedHome, "--state-dir", stateDir];

await check("AC-19 --probe 未确认额度：退出码 3 且不发任何网络包", async () => {
  const before = trapSeen.length;
  const r = await runCli([...common, "--probe", "--models", "gpt-6.1-sol", "--out", outPath], { env: { HTTPS_PROXY: `http://127.0.0.1:${trapPort}` }, expect: 3 });
  return /--confirm-quota/.test(r.stdout) && trapSeen.length === before;
});
await check("AC-19 --offline 不发任何网络包", async () => {
  const before = trapSeen.length;
  const r = await runCli([...common, "--offline", "--json", "--out", outPath], { env: { HTTPS_PROXY: `http://127.0.0.1:${trapPort}` } });
  const rep = JSON.parse(r.stdout);
  return trapSeen.length === before && rep.exits === null && rep.vendors.length === 3;
});
await check("AC-19 默认模式只请求三家自己的域名（不含 ipinfo 等第三方），Claude 走 settings 代理", async () => {
  const before = trapSeen.length;
  const trapHome = makeUserHome("trap", { claudeSettings: { env: { HTTPS_PROXY: `http://127.0.0.1:${trapPort}` } } });
  await runCli(["--home", trapHome, "--codex-home", cleanHome, "--state-dir", stateDir, "--json", "--out", outPath], { env: { HTTPS_PROXY: `http://127.0.0.1:${trapPort}` } });
  const hosts = new Set(trapSeen.slice(before).map((t) => t.split(":")[0]));
  const allowed = new Set(["chatgpt.com", "api.openai.com", "claude.ai", "api.anthropic.com", "generativelanguage.googleapis.com", "cloudcode-pa.googleapis.com"]);
  return hosts.size === 6 && [...hosts].every((h) => allowed.has(h));
});
await check("AC-19 非法参数早失败", async () => {
  await runCli(["--billing-country", "CHN"], { expect: 1 });
  await runCli(["--pooled", "foo"], { expect: 1 });
  await runCli(["--offline", "--ip"], { expect: 1 });
  await runCli(["--platforms", "claude", "--probe"], { expect: 1 });
  return true;
});

let fullOut = null;
await check("AC-18 夹具全流程：三家结论与权重符合预期", async () => {
  fullOut = await runCli([...common, "--ip", "--pooled", "none", "--billing-country", "sg", "--fixture", fixturePath, "--out", outPath]);
  const rep = JSON.parse(readFileSync(outPath, "utf8"));
  const by = Object.fromEntries(rep.vendors.map((v) => [v.vendor, v]));
  return by.anthropic.level === "HIGH" && by.openai.level === "MEDIUM" && by.google.level === "MEDIUM" && rep.codexEvidence.verdict === "FLAG_CONFIRMED";
});
await check("AC-8 报告、终端、状态文件都不含凭据、邮箱、账号 ID、完整 IP", () => {
  const blobs = [readFileSync(outPath, "utf8"), fullOut.stdout, readFileSync(path.join(stateDir, "exit-history.jsonl"), "utf8")];
  const banned = [RAW_IP, RAW_ACCOUNT, RAW_EMAIL, CLAUDE_EMAIL, CLAUDE_UUID, PROXY_SECRET, "eyJ"];
  return blobs.every((b) => banned.every((x) => !b.includes(x)));
});
// 被合并前的降智技能名（从未真实存在）拆开写：用 rg 扫残留名时不该被这条反向断言自己命中。
const STALE_DEGRADE_NAME = ["model", "degrade", "check"].join("-");
await check("AC-22 报告声明关注级别不是降智证据，并把降智问题指向降智检测模块", () => {
  const s = readFileSync(outPath, "utf8");
  return s.includes("不是“已被降智”的证据") && s.includes("scripts/degrade/degrade-check.mjs") && !s.includes(STALE_DEGRADE_NAME);
});
await check("AC-22 人类可读输出保留浏览器人工核对与 E4 提示", () => /浏览器人工核对/.test(fullOut.stdout) && /cdn-cgi\/trace/.test(fullOut.stdout) && /用量分析（Analytics）/.test(fullOut.stdout) && /（E4）/.test(fullOut.stdout));

/* ---------------- 8. E5 周额度线索与 --account ---------------- */

const THIRD_ACCOUNT = "acct-third-9001";
const DAY = 86400000;

/**
 * 一条会话：session_meta + turn_context + 若干 token_count 事件。每个事件带一次周额度快照，
 * 外加一个 5 小时窗口的快照（不该被统计）。localMtok 是这个窗口内本机消耗的百万词元，rise 是周额度上涨的百分点。
 */
function quotaSession(account, start, resetsAt, { localMtok = 0, rise = 0, base = 10, plans = null, events = 11, step = 60000 } = {}) {
  const perEvent = (localMtok * 1e6) / (events - 1);
  const lines = [
    { timestamp: at(start), type: "session_meta", payload: { id: `s-${account}-${start}`, creator_account_id: account, cli_version: "0.174.0" } },
    { timestamp: at(start), type: "turn_context", payload: { model: "gpt-6.1-sol", effort: "medium" } },
  ];
  for (let i = 0; i < events; i++) {
    const uncached = i === 0 ? 1000 : perEvent;
    lines.push({
      timestamp: at(start + (i + 1) * step),
      type: "event_msg",
      payload: {
        type: "token_count",
        info: { last_token_usage: { input_tokens: uncached + 500, cached_input_tokens: 500, output_tokens: 0, reasoning_output_tokens: 100 } },
        rate_limits: {
          primary: { used_percent: 95, window_minutes: 300, resets_at: resetsAt - 1000 },
          secondary: { used_percent: base + Math.round((rise * i) / (events - 1)), window_minutes: 10080, resets_at: resetsAt },
          plan_type: plans ? plans[i < events / 2 ? 0 : 1] : "pro",
        },
      },
    });
  }
  return lines;
}
// 三个基线窗口的“上涨 / 本机消耗”都是 1% 每百万词元；异常窗口本机只消耗 0.5M 却上涨 30%。
const loginBase = [
  quotaSession(RAW_ACCOUNT, END - 40 * DAY, 1793000001, { localMtok: 3, rise: 3 }),
  quotaSession(RAW_ACCOUNT, END - 33 * DAY, 1793600001, { localMtok: 4, rise: 4 }),
  quotaSession(RAW_ACCOUNT, END - 26 * DAY, 1794200001, { localMtok: 5, rise: 5 }),
];
const loginAnomaly = quotaSession(RAW_ACCOUNT, END - 19 * DAY, 1794800001, { localMtok: 0.5, rise: 30 });
const loginCrossPlan = quotaSession(RAW_ACCOUNT, END - 12 * DAY, 1795400001, { localMtok: 0.5, rise: 30, plans: ["pro", "prolite"] });
const otherAnomaly = quotaSession(OTHER_ACCOUNT, END - 19 * DAY, 1794800001, { localMtok: 0.5, rise: 30 });
const thirdSingle = quotaSession(THIRD_ACCOUNT, END - 5 * DAY, 1796000001, { localMtok: 0.5, rise: 30 });
const quotaHome = makeCodexHome("codex-quota", {
  sessions: [
    ...loginBase,
    loginAnomaly,
    loginCrossPlan,
    quotaSession(OTHER_ACCOUNT, END - 40 * DAY, 1793000001, { localMtok: 3, rise: 3 }),
    quotaSession(OTHER_ACCOUNT, END - 33 * DAY, 1793600001, { localMtok: 4, rise: 4 }),
    quotaSession(OTHER_ACCOUNT, END - 26 * DAY, 1794200001, { localMtok: 5, rise: 5 }),
    otherAnomaly,
    thirdSingle,
    sessionAt(OTHER_ACCOUNT, END, [flaggedWarning], "gpt-6.2-astra"),
  ],
});

const loginHash = shortHash(RAW_ACCOUNT);
const otherHash = shortHash(OTHER_ACCOUNT);
const thirdHash = shortHash(THIRD_ACCOUNT);
const quotaSessions = loadSessions(quotaHome);
const quotaLogin = analyzeQuota(quotaSessions, loginHash);
const E5_NOTE = "E5 线索：1 个周额度窗口的上涨无法用本机记录解释（不是证据，见 caveats）";
const factor = (rep, vendor, id) => rep.vendors.find((v) => v.vendor === vendor).factors.find((f) => f.id === id);

await check("AC-20 会话解析只取周额度快照：字段齐全，本机词元扣掉缓存命中，5 小时窗口不取", () => {
  const q = parseRolloutFile(path.join(quotaHome, "sessions", "2026", "12", "01", "rollout-3.jsonl")).quota;
  const last = q[10];
  return q.length === 11 && q.every((x) => x.windowMinutes === 10080) && Object.keys(last).join() === "ts,usedPercent,resetsAt,windowMinutes,planType,model,localTokens,cachedTokens" &&
    last.ts === END - 19 * DAY + 11 * 60000 && last.usedPercent === 40 && last.resetsAt === 1794800001 && last.planType === "pro" && last.model === "gpt-6.1-sol" && last.localTokens === 50000 && last.cachedTokens === 500;
});
await check("AC-20 单一套餐窗口：本机 0.5M 词元却上涨 30%，记为无法解释的上涨", quotaLogin.unexplained.length === 1 && quotaLogin.unexplained[0].risePercent === 30 && quotaLogin.unexplained[0].localMtok === 0.5 && quotaLogin.unexplained[0].expectedRise === 0.5 && quotaLogin.baselinePercentPerMtokByPlan.pro === 1);
await check("AC-20 跨套餐窗口不做判断", quotaLogin.windows.some((w) => w.crossPlan && w.expectedRise === null && !w.unexplainedRise));
await check("AC-20 只统计周额度窗口，且不混入其他账号", quotaLogin.windows.length === 5 && quotaLogin.windows.every((w) => w.risePercent <= 30));
await check("AC-20 基线需要至少 3 个单一套餐窗口：只有 1 个窗口时不判断", () => {
  const q3 = analyzeQuota(quotaSessions, thirdHash);
  return q3.windows.length === 1 && q3.windows[0].risePercent === 30 && q3.unexplained.length === 0 && q3.baselinePercentPerMtokByPlan.pro === null;
});
await check("AC-20 重复快照去重：同一窗口有两份相同记录时，本机消耗不翻倍", () => {
  writeFileSync(path.join(quotaHome, "sessions", "2026", "12", "01", "rollout-dup.jsonl"), loginBase[0].map((l) => JSON.stringify(l)).join("\n") + "\n");
  const w = analyzeQuota(loadSessions(quotaHome), loginHash).windows.find((x) => x.windowResetsAt === new Date(1793000001 * 1000).toISOString());
  return Boolean(w) && w.snapshots === 11 && w.localMtok === 3;
});
const snap = (over = {}) => ({ ts: END - DAY, usedPercent: 10, resetsAt: 1796400000, windowMinutes: 10080, planType: "pro", model: "m", localTokens: 1000, cachedTokens: 0, ...over });
const windowsOf = (...quota) => analyzeQuota([{ accountHash: loginHash, quota }], loginHash).windows;
// 1796401800 = 整点后半小时：旧实现按整点取整，相差 1 秒的两个快照会被拆成两个窗口。
await check("AC-20 resets_at 在半点前后抖动 1 秒仍是同一个窗口；相差一周是两个窗口", 1796401800 % 3600 === 1800 && windowsOf(snap({ resetsAt: 1796401799 }), snap({ ts: END, resetsAt: 1796401800 })).length === 1 && windowsOf(snap(), snap({ ts: END, resetsAt: 1796400000 + 7 * 86400 })).length === 2);
await check("AC-20 只有套餐不同的同刻快照不去重", () => { const [w] = windowsOf(snap(), snap({ planType: "prolite" })); return w.snapshots === 2 && w.crossPlan; });
await check("AC-20 缺 resets_at、时间无效或超出日期范围的快照被跳过，不归到 0，也不抛错", () => {
  const w = windowsOf(snap({ resetsAt: undefined }), snap({ resetsAt: null }), snap({ resetsAt: 1e18 }), snap({ ts: null }), snap({ ts: NaN }), snap());
  return w.length === 1 && w[0].snapshots === 1;
});
await check("AC-20 线索附带的误报来源说明不少于 3 条", quotaLogin.caveats.length >= 3);

const quotaOut = path.join(TMP, "out", "quota.json");
const quotaUserHome = makeUserHome("quota-user-home");
const quotaCommon = ["--home", quotaUserHome, "--codex-home", quotaHome, "--state-dir", stateDir, "--offline"];
const quotaRun = await runCli([...quotaCommon, "--json", "--out", quotaOut]);
const quotaRep = JSON.parse(quotaRun.stdout);
await check("AC-20 报告带 quota；E5 只进 notes，不进证据、不改判决", () => {
  const e = quotaRep.codexEvidence;
  return quotaRep.schema === "ai-model-check/env@1" && e.accountHash === loginHash && e.accountSource === "login" && quotaRep.quota.unexplained.length === 1 &&
    e.notes.includes(E5_NOTE) && e.verdict === "NO_EVIDENCE_FOUND_PASSIVE_ONLY" && e.confirmed.length === 0;
});
const quotaHuman = await runCli(quotaCommon);
await check("AC-20 人类可读输出有 E5 段：窗口表、套餐变化、caveats，跨套餐标为不判断", () =>
  [/\[E5 周额度窗口，线索\]/, /<- 无法解释的上涨/, /跨套餐，不判断/, /套餐变化:/, /注: 本机消耗只统计/, new RegExp(`账号 ${loginHash}`)].every((re) => re.test(quotaHuman.stdout))
);
await check("AC-20 E5 线索不自动升级共享风险：F10 仍只认用户自报", factor(quotaRep, "openai", "F10").status === "UNKNOWN" && !factor(quotaRep, "openai", "F10").detail.includes("E5"));
await check("AC-20 会话里没有周额度快照时，E5 段只说一句，不铺开 caveats", () => /没有周额度快照/.test(fullOut.stdout) && !/注: 本机消耗只统计/.test(fullOut.stdout));

const otherRun = await runCli([...quotaCommon, "--json", "--out", quotaOut, "--account", otherHash]);
const otherRep = JSON.parse(otherRun.stdout);
await check("AC-21 --account <哈希>：证据与 E5 归属指定账号，登录账号不变", () => {
  const e = otherRep.codexEvidence;
  return e.accountHash === otherHash && e.accountSource === "flag" && otherRep.local.codex.accountHash === loginHash && e.verdict === "FLAG_CONFIRMED" && e.sessionFlagHits.length === 1 &&
    otherRep.quota.windows.length === 4 && otherRep.quota.unexplained.length === 1 && e.notes.includes(E5_NOTE);
});
const otherHuman = await runCli([...quotaCommon, "--account", otherHash]);
await check("AC-21 人类可读输出标出证据不属于当前登录账号", () => otherHuman.stdout.includes(`账号 ${otherHash}（--account 指定，不是当前登录账号）`) && !otherHuman.stdout.includes(`官方证据: FLAG_CONFIRMED  账号 ${loginHash}`));
await check("AC-21 F12 本机账号数仍按全部账号统计，不随 --account 收窄", factor(quotaRep, "openai", "F12").status === "HIT" && factor(otherRep, "openai", "F12").status === "HIT" && /3 个账号/.test(factor(otherRep, "openai", "F12").detail));
await check("AC-21 探针模型按所选账号近 14 天的记录挑选", JSON.stringify(pickProbeModels(quotaSessions, otherHash, null)) === '["gpt-6.2-astra"]' && JSON.stringify(pickProbeModels(quotaSessions, loginHash, "cfg-model")) === '["gpt-6.1-sol"]');
await check("AC-21 探针模型按轮次时间算：长会话里 14 天前的轮次不计；账号未知时只用配置里的模型", () => {
  const now = Date.now();
  const old = Array.from({ length: 5 }, () => ({ ts: now - 20 * DAY, model: "old-model" }));
  const long = [{ accountHash: loginHash, lastTs: now, modelTurns: [...old, { ts: now - DAY, model: "new-model" }] }];
  return pickProbeModels(long, loginHash, null, now).join() === "new-model" && pickProbeModels([{ ...long[0], accountHash: "unknown" }], "unknown", "cfg-model", now).join() === "cfg-model";
});
await check("AC-21 --account 非法值、与非 Codex 厂商或 --probe 同用时早失败", async () => {
  await runCli([...quotaCommon, "--account", "zzz"], { expect: 1 });
  await runCli([...quotaCommon, "--account", otherHash, "--platforms", "claude"], { expect: 1 });
  // 不带 --offline、不带 --confirm-quota：守卫失效时会落到额度门（退出码 3），仍然零请求。
  const r = await runCli(["--codex-home", quotaHome, "--state-dir", stateDir, "--account", otherHash, "--probe", "--models", "gpt-6.1-sol"], { expect: 1 });
  return /--probe 只能用当前登录账号发请求/.test(r.stderr);
});

await check("AC-21 --account 指定的账号在本目录没有会话：退出码 1 并提示核对，不给出空结论", async () => {
  const r = await runCli([...quotaCommon, "--account", "0badc0de"], { expect: 1 });
  return /没有账号 0badc0de 的会话记录/.test(r.stderr) && /--codex-home/.test(r.stderr);
});
await check("AC-19 多余的位置参数：退出码 1，且不发任何网络包（漏写 -- 的 offline）", async () => {
  const before = trapSeen.length;
  const r = await runCli(["offline", "--codex-home", cleanHome, "--state-dir", stateDir], { env: { HTTPS_PROXY: `http://127.0.0.1:${trapPort}` }, expect: 1 });
  return /--offline/.test(r.stderr) && trapSeen.length === before;
});
await check("AC-8 --account 选中非登录账号时，警告正文里的原始账号 ID 也被替换", async () => {
  const warning = { ...flaggedWarning, payload: { type: "warning", message: `Your account was flagged: ${OTHER_ACCOUNT}` } };
  const home = makeCodexHome("codex-other-id", { sessions: [sessionAt(OTHER_ACCOUNT, END, [warning])] });
  const out = path.join(TMP, "out", "other-id.json");
  const r = await runCli(["--home", quotaUserHome, "--codex-home", home, "--state-dir", stateDir, "--offline", "--json", "--out", out, "--account", otherHash]);
  const hits = JSON.parse(r.stdout).codexEvidence.sessionFlagHits;
  return hits.length === 1 && hits[0].text.includes("<redacted>") && !r.stdout.includes(OTHER_ACCOUNT) && !readFileSync(out, "utf8").includes(OTHER_ACCOUNT);
});

// 登录信息与会话都没有账号 ID（例如 API Key 登录）：两个“未知”不能互相归属。
const anonymous = (lines) => lines.map((l) => (l.type === "session_meta" ? { ...l, payload: { ...l.payload, creator_account_id: undefined } } : l));
const unknownHome = makeCodexHome("codex-unknown", { sessions: [anonymous(sessionAt(RAW_ACCOUNT, END, [flaggedWarning])), anonymous(loginAnomaly)], logRows: rerouteLogs });
writeFileSync(path.join(unknownHome, "auth.json"), JSON.stringify({ auth_mode: "apikey" }));
const unknownRep = JSON.parse((await runCli(["--home", quotaUserHome, "--codex-home", unknownHome, "--state-dir", stateDir, "--offline", "--json", "--out", quotaOut])).stdout);
await check("AC-17 登录账号与会话账号都未知：不判 FLAG_CONFIRMED，命中只写成无法归属的说明", () => {
  const e = unknownRep.codexEvidence;
  return e.accountHash === "unknown" && e.verdict === "NO_EVIDENCE_FOUND_PASSIVE_ONLY" && e.confirmed.length === 0 && e.sessionFlagHits.length === 0 && e.notes.some((n) => /没有账号 ID 的会话里有 1 条/.test(n)) &&
    (!DatabaseSync || (e.logs.databases[0].attribution === "UNATTRIBUTED_UNKNOWN_ACCOUNT" && e.notes.some((n) => /model\/rerouted/.test(n) && /无法归属/.test(n))));
});
await check("AC-20 账号未知时不统计周额度，并说明原因", unknownRep.quota.windows.length === 0 && unknownRep.quota.unexplained.length === 0 && unknownRep.quota.caveats.some((c) => /没有账号 ID/.test(c)));
await check("AC-21 近期会话都认不出账号时 F12 判 UNKNOWN，不判 CLEAR", factor(unknownRep, "openai", "F12").status === "UNKNOWN");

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

await check("AC-19 确认额度后的分流探针链路（假 codex，出口用夹具）：--account current 可与 --probe 同用，分流判 FLAG_CONFIRMED", async () => {
  const events = [{ type: "thread.started", thread_id: "t-fake" }, { type: "item.completed", item: { type: "error", message: "model rerouted: gpt-6.1-sol -> gpt-6.1-terra (highRiskCyberActivity)" } }, { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } }];
  const r = await runCli(["--home", quotaUserHome, "--codex-home", cleanHome, "--state-dir", stateDir, "--fixture", fixturePath, "--account", "current", "--probe", "--models", "gpt-6.1-sol", "--confirm-quota", "--json", "--out", quotaOut], { env: fakeCodexEnv(CLEAN_ENV, events) });
  const e = JSON.parse(r.stdout).codexEvidence;
  return e.verdict === "FLAG_CONFIRMED" && e.probe.results.length === 1 && e.probe.results[0].ok && e.probe.results[0].reroutes[0].to === "gpt-6.1-terra";
});

/* ---------------- 9. 统一路径与结构 ---------------- */

// 把家目录指到临时目录：默认状态目录用例不碰本机真实的 ~/.ai-model-check。
const fakeHome = path.join(TMP, "fake-home");
mkdirSync(fakeHome, { recursive: true });
const homeEnv = { USERPROFILE: fakeHome, HOME: fakeHome };
const stateLibUrl = pathToFileURL(path.join(ROOT, "scripts", "shared", "lib-common.mjs")).href;
const stateDirOf = (extraEnv) =>
  JSON.parse(
    execFileSync(process.execPath, ["--disable-warning=ExperimentalWarning", "--input-type=module", "-e", `import { resolveStateDir } from ${JSON.stringify(stateLibUrl)}; console.log(JSON.stringify(resolveStateDir()));`], {
      env: { ...CLEAN_ENV, ...homeEnv, ...extraEnv },
      encoding: "utf8",
    })
  );
await check("AC-23 状态目录默认 ~/.ai-model-check，环境变量 AI_MODEL_CHECK_STATE 可改，旧变量不再生效", () => {
  const viaEnv = path.join(TMP, "state-env");
  return stateDirOf({}) === path.join(fakeHome, ".ai-model-check") && stateDirOf({ AI_MODEL_CHECK_STATE: viaEnv }) === viaEnv && stateDirOf({ AI_ENV_CHECK_STATE: path.join(TMP, "state-legacy") }) === path.join(fakeHome, ".ai-model-check");
});
const defaultOutDir = path.join(TMP, "artifacts", "ai-model-check");
await check("AC-23 默认报告写到 artifacts/ai-model-check/<时间>/env.json", async () => {
  const before = new Set(existsSync(defaultOutDir) ? readdirSync(defaultOutDir) : []);
  const r = await runCli(["--home", quotaUserHome, "--codex-home", quotaHome, "--offline"], { env: homeEnv });
  const stamp = r.stdout.match(/ai-model-check[\\/]+([^\s\\/]+)[\\/]+env\.json/)?.[1];
  const added = readdirSync(defaultOutDir).filter((s) => !before.has(s));
  return added.length === 1 && added[0] === stamp && JSON.parse(readFileSync(path.join(defaultOutDir, stamp, "env.json"), "utf8")).schema === "ai-model-check/env@1";
});

const scriptRefs = [...skillMd.matchAll(/(scripts\/[\w/-]+\.mjs)/g)].map((m) => m[1]);
await check("AC-24 SKILL.md 按三模块路由，只引用现存脚本，没有旧技能路径", () =>
  ["scripts/identity/identity-check.mjs", "scripts/environment/env-check.mjs", "scripts/degrade/degrade-check.mjs"].every((s) => scriptRefs.includes(s)) &&
  scriptRefs.every((s) => existsSync(path.join(ROOT, s))) &&
  !skillMd.includes(".agents/skills/") && ["codex-degrade-check", "ai-env-check", "model-identity-check", "risk-check", STALE_DEGRADE_NAME].every((name) => !skillMd.includes(name))
);
// 用三个替身套件验证入口的可观察行为：全部都跑，任何一套失败则退出码 1。
const runnerDir = path.join(TMP, "runner");
mkdirSync(path.join(runnerDir, "tests"), { recursive: true });
cpSync(path.join(ROOT, "run-tests.mjs"), path.join(runnerDir, "run-tests.mjs"));
const runSuites = (failing) => {
  for (const suite of ["identity", "degrade", "env"]) writeFileSync(path.join(runnerDir, "tests", `${suite}-tests.mjs`), `console.log("ran-${suite}"); process.exitCode = ${suite === failing ? 1 : 0};`);
  const r = spawnSync(process.execPath, ["run-tests.mjs"], { cwd: runnerDir, encoding: "utf8" });
  return { code: r.status, all: ["identity", "degrade", "env"].every((suite) => r.stdout.includes(`ran-${suite}`)) };
};
await check("AC-24 run-tests.mjs 跑完三套测试，任何一套失败则退出码 1", () => {
  const ok = runSuites(null);
  const bad = runSuites("identity");
  return ok.code === 0 && ok.all && bad.code === 1 && bad.all;
});

// 安装目录是链接到源的 junction / symlink 时，入口判断必须认得出自己，不能静默退出 0。
cpSync(path.join(ROOT, "scripts"), path.join(TMP, "copy", "scripts"), { recursive: true });
symlinkSync(path.join(TMP, "copy"), path.join(TMP, "linked"), "junction");
await check("经 junction 调用正常执行", async () => /--offline/.test((await runCli(["--help"], { cli: path.join(TMP, "linked", "scripts", "environment", "env-check.mjs") })).stdout));

/* ---------------- 收尾 ---------------- */

for (const s of [echo, httpProxy, socksProxy, trap]) s.close();
rmSync(TMP, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
