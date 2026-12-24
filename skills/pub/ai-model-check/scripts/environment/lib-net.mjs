/**
 * 网络层：零依赖代理传输 + 目标域名真实出口探测。
 *
 * 为什么自己写：Node 22.21 之前没有 NODE_USE_ENV_PROXY，内置 https 模块不读代理环境变量；
 * 只问 ipinfo.io 会被分流规则骗过（规则代理可能对 ipinfo 和 chatgpt.com 走不同出口）。
 * 所以直接请求各家自己的域名：Cloudflare 的 /cdn-cgi/trace 会回显它看到的出口 ip / loc / colo。
 *
 * 支持：直连（可指定 IPv4/IPv6）、http:// 与 https:// 代理（CONNECT 隧道）、socks5:// 与 socks5h://（RFC 1928/1929）。
 */

import dns from "node:dns/promises";
import http from "node:http";
import net from "node:net";
import tls from "node:tls";

/** Cloudflare 回显出口；api.* 是 CLI 推理流量，chatgpt.com / claude.ai 是订阅登录与网页端。 */
export const TRACE_TARGETS = [
  { id: "chatgpt", vendor: "openai", host: "chatgpt.com", use: "Codex 订阅登录与推理（Sign in with ChatGPT）" },
  { id: "openai-api", vendor: "openai", host: "api.openai.com", use: "OpenAI API Key 调用" },
  { id: "claude-ai", vendor: "anthropic", host: "claude.ai", use: "Claude 网页端与 OAuth 登录" },
  { id: "anthropic-api", vendor: "anthropic", host: "api.anthropic.com", use: "Claude Code 推理（OAuth 与 API Key 都走这里）" },
];

/** Google 不走 Cloudflare，没有 trace，只能测连通性。 */
export const GOOGLE_TARGETS = [
  { id: "gemini-api", vendor: "google", host: "generativelanguage.googleapis.com", use: "Gemini API Key 调用" },
  { id: "cloudcode", vendor: "google", host: "cloudcode-pa.googleapis.com", use: "Antigravity / Gemini CLI 登录态推理后端" },
];

/* ------------------------------ 代理变量 ------------------------------ */

const PROXY_KEYS = ["HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY", "NO_PROXY"];

/** 读取代理相关环境变量（小写优先，与 curl 一致）。 */
export function readProxyEnv(env = process.env) {
  const out = {};
  for (const k of PROXY_KEYS) {
    const v = env[k.toLowerCase()] ?? env[k];
    if (v) out[k] = v;
  }
  return out;
}

/** NO_PROXY 匹配：支持 *、域名后缀（.example.com / example.com）和 host:port。不支持 CIDR。 */
export function noProxyMatch(host, port, noProxy) {
  if (!noProxy) return false;
  const h = host.toLowerCase();
  for (const raw of noProxy.split(/[\s,]+/).filter(Boolean)) {
    if (raw === "*") return true;
    let entry = raw.toLowerCase();
    let entryPort = null;
    const m = entry.match(/^(.+):(\d+)$/);
    if (m && !entry.includes("::")) [, entry, entryPort] = m;
    if (entryPort && String(port) !== entryPort) continue;
    entry = entry.replace(/^\*?\./, "");
    if (h === entry || h.endsWith(`.${entry}`)) return true;
  }
  return false;
}

/**
 * 为 https 目标挑选代理：HTTPS_PROXY → ALL_PROXY → HTTP_PROXY。
 * 只设了 HTTP_PROXY 时标记 httpProxyFallback：不同 CLI 对这种情况处理不一致（有的照用，有的直连）。
 */
export function resolveProxy(host, env = process.env, port = 443) {
  const vars = readProxyEnv(env);
  if (noProxyMatch(host, port, vars.NO_PROXY)) return { mode: "direct", reason: "NO_PROXY 命中", vars };
  const pick = vars.HTTPS_PROXY ? ["HTTPS_PROXY", vars.HTTPS_PROXY] : vars.ALL_PROXY ? ["ALL_PROXY", vars.ALL_PROXY] : vars.HTTP_PROXY ? ["HTTP_PROXY", vars.HTTP_PROXY] : null;
  if (!pick) return { mode: "direct", reason: "未设置代理环境变量", vars };
  const proxy = parseProxyUrl(pick[1]);
  if (!proxy) return { mode: "invalid", reason: `${pick[0]} 不是合法代理地址`, vars, fromVar: pick[0] };
  return { mode: "proxy", proxy, fromVar: pick[0], httpProxyFallback: pick[0] === "HTTP_PROXY", vars };
}

export function parseProxyUrl(raw) {
  let s = String(raw).trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `http://${s}`;
  let u;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  const protocol = u.protocol.replace(":", "").toLowerCase();
  if (!["http", "https", "socks5", "socks5h", "socks"].includes(protocol)) return null;
  const defaultPort = { http: 80, https: 443, socks5: 1080, socks5h: 1080, socks: 1080 }[protocol];
  return {
    protocol: protocol === "socks" ? "socks5" : protocol,
    host: u.hostname.replace(/^\[|\]$/g, ""),
    port: Number(u.port) || defaultPort,
    username: u.username ? decodeURIComponent(u.username) : null,
    password: u.password ? decodeURIComponent(u.password) : null,
    display: `${protocol}://${u.hostname}:${Number(u.port) || defaultPort}`,
  };
}

/* ------------------------------ 传输层 ------------------------------ */

/** 按字节/分隔符读取 socket 的小工具；握手结束后 detach 交还 socket。 */
function socketReader(sock) {
  let buf = Buffer.alloc(0);
  let err = null;
  const waiters = [];
  const pump = () => {
    while (waiters.length) {
      const w = waiters[0];
      let n = -1;
      if (w.until) {
        const i = buf.indexOf(w.until);
        if (i >= 0) n = i + w.until.length;
      } else if (buf.length >= w.n) n = w.n;
      if (n < 0) {
        if (!err) return;
        waiters.shift().reject(err);
        continue;
      }
      const out = buf.subarray(0, n);
      buf = buf.subarray(n);
      waiters.shift().resolve(out);
    }
  };
  const onData = (d) => {
    buf = Buffer.concat([buf, d]);
    pump();
  };
  const onErr = (e) => {
    err = e;
    pump();
  };
  const onClose = () => onErr(err || new Error("代理关闭了连接"));
  sock.on("data", onData);
  sock.on("error", onErr);
  sock.on("close", onClose);
  return {
    read: (n) => new Promise((resolve, reject) => (waiters.push({ n, resolve, reject }), pump())),
    readUntil: (until) => new Promise((resolve, reject) => (waiters.push({ until: Buffer.from(until), resolve, reject }), pump())),
    detach() {
      sock.removeListener("data", onData);
      sock.removeListener("error", onErr);
      sock.removeListener("close", onClose);
      sock.pause();
    },
  };
}

function connectOnce(factory) {
  return new Promise((resolve, reject) => {
    const sock = factory();
    const ok = () => {
      sock.removeListener("error", reject);
      resolve(sock);
    };
    sock.once(sock instanceof tls.TLSSocket ? "secureConnect" : "connect", ok);
    sock.once("error", reject);
  });
}

async function httpConnectTunnel(proxy, host, port) {
  const sock = await connectOnce(() =>
    proxy.protocol === "https"
      ? tls.connect({ host: proxy.host, port: proxy.port, servername: net.isIP(proxy.host) ? undefined : proxy.host })
      : net.connect({ host: proxy.host, port: proxy.port })
  );
  const r = socketReader(sock);
  const auth = proxy.username ? `Proxy-Authorization: Basic ${Buffer.from(`${proxy.username}:${proxy.password ?? ""}`).toString("base64")}\r\n` : "";
  sock.write(`CONNECT ${host}:${port} HTTP/1.1\r\nHost: ${host}:${port}\r\n${auth}\r\n`);
  const head = (await r.readUntil("\r\n\r\n")).toString("latin1");
  r.detach();
  const status = head.match(/^HTTP\/1\.[01] (\d{3})/)?.[1];
  if (status !== "200") {
    sock.destroy();
    throw new Error(`代理 CONNECT 返回 ${status || "非 HTTP 响应"}`);
  }
  return sock;
}

const SOCKS_REPLY = { 1: "一般性失败", 2: "规则不允许", 3: "网络不可达", 4: "主机不可达", 5: "连接被拒绝", 6: "TTL 过期", 7: "不支持的命令", 8: "不支持的地址类型" };

async function socks5Tunnel(proxy, host, port) {
  const sock = await connectOnce(() => net.connect({ host: proxy.host, port: proxy.port }));
  const r = socketReader(sock);
  try {
    const methods = proxy.username ? [0x00, 0x02] : [0x00];
    sock.write(Buffer.from([0x05, methods.length, ...methods]));
    const [ver, method] = await r.read(2);
    if (ver !== 0x05) throw new Error("不是 SOCKS5 代理");
    if (method === 0x02) {
      const u = Buffer.from(proxy.username || "");
      const p = Buffer.from(proxy.password || "");
      sock.write(Buffer.concat([Buffer.from([0x01, u.length]), u, Buffer.from([p.length]), p]));
      const [, st] = await r.read(2);
      if (st !== 0x00) throw new Error("SOCKS5 用户名/密码认证失败");
    } else if (method !== 0x00) throw new Error("SOCKS5 代理不接受可用的认证方式");

    let addr;
    if (proxy.protocol === "socks5h") {
      const d = Buffer.from(host);
      addr = Buffer.concat([Buffer.from([0x03, d.length]), d]);
    } else {
      // socks5://（不带 h）由本机解析域名：DNS 查询不经过代理，这正是要报告的泄漏风险
      const { address, family } = await dns.lookup(host);
      addr = family === 6
        ? Buffer.concat([Buffer.from([0x04]), Buffer.from(ipv6Bytes(address))])
        : Buffer.from([0x01, ...address.split(".").map(Number)]);
    }
    sock.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00]), addr, Buffer.from([port >> 8, port & 0xff])]));
    const [, rep, , atyp] = await r.read(4);
    if (rep !== 0x00) throw new Error(`SOCKS5 连接失败：${SOCKS_REPLY[rep] || rep}`);
    const len = atyp === 0x01 ? 4 : atyp === 0x04 ? 16 : (await r.read(1))[0];
    await r.read(len + 2);
    r.detach();
    return sock;
  } catch (err) {
    sock.destroy();
    throw err;
  }
}

function ipv6Bytes(ip) {
  const [head, tail] = ip.split("::");
  const h = head ? head.split(":") : [];
  const t = tail !== undefined && tail ? tail.split(":") : [];
  const groups = tail === undefined ? h : [...h, ...Array(8 - h.length - t.length).fill("0"), ...t];
  return groups.flatMap((g) => {
    const v = parseInt(g || "0", 16);
    return [v >> 8, v & 0xff];
  });
}

/** 经代理建立到 host:port 的原始 TCP 隧道（测试用本地假代理验证这一层）。 */
export function openTunnel(proxy, host, port) {
  return proxy.protocol.startsWith("socks") ? socks5Tunnel(proxy, host, port) : httpConnectTunnel(proxy, host, port);
}

/** 建立到目标的 TLS 连接：直连（可选地址族）或经代理隧道。 */
async function openTls(host, port, route, family) {
  if (route.mode === "proxy") {
    const raw = await openTunnel(route.proxy, host, port);
    return connectOnce(() => tls.connect({ socket: raw, servername: host, ALPNProtocols: ["http/1.1"] }));
  }
  return connectOnce(() => tls.connect({ host, port, servername: host, family: family || undefined, ALPNProtocols: ["http/1.1"] }));
}

/**
 * 发一个 HTTPS GET。route 来自 resolveProxy；family 只对直连生效（4 / 6 / 不指定）。
 * 返回 { ok, status, body, elapsedMs, remoteFamily, error }，不抛异常。
 */
export async function httpsGet(host, path = "/", { route = { mode: "direct" }, family = null, timeoutMs = 8000 } = {}) {
  const started = Date.now();
  let sock = null;
  const work = (async () => {
    sock = await openTls(host, 443, route, family);
    const remoteFamily = route.mode === "proxy" ? null : sock.remoteFamily === "IPv6" ? 6 : sock.remoteFamily === "IPv4" ? 4 : null;
    return await new Promise((resolve, reject) => {
      const req = http.request(
        { host, path, method: "GET", headers: { Host: host, "User-Agent": "ai-model-check", Accept: "*/*", Connection: "close" }, createConnection: () => sock },
        (res) => {
          let body = "";
          res.setEncoding("utf8");
          res.on("data", (c) => body.length < 65536 && (body += c));
          res.on("end", () => resolve({ ok: true, status: res.statusCode, body, remoteFamily }));
          res.on("error", reject);
        }
      );
      req.on("error", reject);
      req.end();
    });
  })();
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, error: `超时 ${Math.round(timeoutMs / 1000)}s` }), timeoutMs);
  });
  let result;
  try {
    result = await Promise.race([work, timeout]);
  } catch (err) {
    result = { ok: false, error: err.code ? `${err.code}: ${err.message}` : err.message };
  } finally {
    clearTimeout(timer);
    sock?.destroy();
  }
  work.catch(() => {});
  return { ...result, elapsedMs: Date.now() - started };
}

/** 解析 Cloudflare /cdn-cgi/trace 的 key=value 文本。 */
export function parseTrace(body) {
  const kv = {};
  for (const line of String(body || "").split(/\r?\n/)) {
    const i = line.indexOf("=");
    if (i > 0) kv[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  if (!kv.ip && !kv.loc) return null;
  return { ip: kv.ip || null, loc: (kv.loc || "").toUpperCase() || null, colo: kv.colo || null, warp: kv.warp || null, tls: kv.tls || null, http: kv.http || null };
}

/**
 * 跑全部出口探测。
 * - 每个 Cloudflare 目标按各自的代理路由请求一次 trace；
 * - 直连时额外对 chatgpt.com 分别强制 IPv4 / IPv6 探一次，用于发现双栈出口不一致；
 * - Google 目标只测连通性与 HTTP 状态。
 * 返回值里保留原始 ip（供 --ip 查询与比对），调用方负责在输出前脱敏。
 */
export async function probeExits({ env = process.env, vendorEnv = {}, timeoutMs = 8000, get = httpsGet } = {}) {
  const envFor = (vendor) => mergeProxyEnv(env, vendorEnv[vendor]);
  const tasks = [];
  for (const t of TRACE_TARGETS) {
    const route = resolveProxy(t.host, envFor(t.vendor));
    tasks.push(
      (route.mode === "invalid" ? Promise.resolve({ ok: false, error: route.reason, elapsedMs: 0 }) : get(t.host, "/cdn-cgi/trace", { route, timeoutMs })).then((r) => ({
        ...t,
        kind: "trace",
        route: describeRoute(route),
        status: r.status ?? null,
        ok: Boolean(r.ok && r.status === 200),
        trace: r.ok ? parseTrace(r.body) : null,
        remoteFamily: r.remoteFamily ?? null,
        elapsedMs: r.elapsedMs,
        error: r.error || (r.ok && r.status !== 200 ? `HTTP ${r.status}` : null),
      }))
    );
  }
  for (const t of GOOGLE_TARGETS) {
    const route = resolveProxy(t.host, envFor(t.vendor));
    tasks.push(
      (route.mode === "invalid" ? Promise.resolve({ ok: false, error: route.reason, elapsedMs: 0 }) : get(t.host, "/", { route, timeoutMs })).then((r) => ({
        ...t,
        kind: "connectivity",
        route: describeRoute(route),
        status: r.status ?? null,
        // 不带 key 访问根路径正常返回 404；拿到任何 HTTP 响应都说明链路通
        ok: Boolean(r.ok),
        elapsedMs: r.elapsedMs,
        error: r.error || null,
      }))
    );
  }
  const dual = [];
  const chatRoute = resolveProxy("chatgpt.com", envFor("openai"));
  if (chatRoute.mode === "direct") {
    for (const family of [4, 6]) {
      dual.push(
        get("chatgpt.com", "/cdn-cgi/trace", { route: chatRoute, family, timeoutMs: Math.min(timeoutMs, 6000) }).then((r) => ({
          family,
          ok: Boolean(r.ok && r.status === 200),
          trace: r.ok ? parseTrace(r.body) : null,
          error: r.error || null,
        }))
      );
    }
  }
  const [targets, dualStack] = await Promise.all([Promise.all(tasks), Promise.all(dual)]);
  return { targets, dualStack: dualStack.length ? dualStack : null, dualStackSkipped: dualStack.length ? null : "走代理时由代理决定地址族，不做双栈对比" };
}

/** 用某个工具自己的代理配置覆盖终端变量；同名变量的大小写两种写法一起替换。 */
export function mergeProxyEnv(env, override) {
  if (!override || !Object.keys(override).length) return env;
  const out = { ...env };
  for (const [k, v] of Object.entries(override)) {
    delete out[k.toLowerCase()];
    delete out[k.toUpperCase()];
    out[k] = v;
  }
  return out;
}

export function describeRoute(route) {
  if (route.mode === "proxy") return { mode: "proxy", via: route.proxy.display, fromVar: route.fromVar, httpProxyFallback: route.httpProxyFallback };
  return { mode: route.mode, reason: route.reason };
}

/** 本机解析目标域名：命中 198.18.0.0/15 说明是 Clash/Mihomo 一类的 fake-ip（TUN 接管）。 */
export async function lookupFakeIp(host = "chatgpt.com", lookup = dns.lookup) {
  try {
    const addrs = await lookup(host, { all: true });
    const fake = addrs.some((a) => a.family === 4 && /^198\.(18|19)\./.test(a.address));
    return { host, fakeIp: fake, families: [...new Set(addrs.map((a) => a.family))] };
  } catch (err) {
    return { host, error: err.code || err.message };
  }
}
