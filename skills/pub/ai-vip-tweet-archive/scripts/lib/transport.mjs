// transport.mjs — HTTP 层：live（真 fetch）/ replay（fixtures 回放）/ record（live + 落盘回放件）
// 离线测试与黄金例都走 replay；管线只通过本层发请求，不直接 fetch。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

export function createTransport(spec, { timeoutMs = 25000 } = {}) {
  // spec: "live" | "replay:<dir>" | "record:<dir>"（dir 可含 Windows 盘符冒号）
  const specS = spec || "live";
  const ci = specS.indexOf(":");
  const mode = ci < 0 ? specS : specS.slice(0, ci);
  const dir = ci < 0 ? null : specS.slice(ci + 1);
  const manifest = mode === "replay" ? loadManifest(dir) : null;

  const api = {
    mode,
    stats: { requests: 0, byKind: {} },
    async get(url, opts = {}) { return request("GET", url, opts, null, {}); },
    async postJSON(url, obj, opts = {}) {
      return request("POST", url, opts, JSON.stringify(obj), { "Content-Type": "application/json" });
    },
  };
  return api;

  async function request(method, url, opts, body, extraHeaders = {}) {
    api.stats.requests++;
    const host = safeHost(url);
    api.stats.byKind[host] = (api.stats.byKind[host] || 0) + 1;
    if (mode === "replay") {
      const key = requestKey(method, url, body);
      const hit = manifest[key];
      if (!hit) throw new Error(`replay miss: ${key}`);
      return { status: hit.status, contentType: hit.contentType, body: Buffer.from(hit.bodyB64, "base64") };
    }
    const res = await raw(url, { method, headers: { ...extraHeaders, ...(opts.headers || {}) }, body });
    if (mode === "record") {
      const key = requestKey(method, url, body);
      const file = join(dir, "manifest.json");
      const m = loadManifest(dir);
      m[key] = { status: res.status, contentType: res.contentType, bodyB64: res.body.toString("base64") };
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(m, null, 2), "utf8");
    }
    return res;
  }

  async function raw(url, { method = "GET", headers = {}, body = null }) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(new Error(`timeout ${url}`)), timeoutMs);
    try {
      const r = await fetch(url, {
        method, redirect: "follow",
        headers: { "User-Agent": UA, ...headers }, body, signal: ctl.signal,
      });
      const buf = Buffer.from(await r.arrayBuffer());
      return { status: r.status, contentType: r.headers.get("content-type") || "", body: buf };
    } finally { clearTimeout(timer); }
  }
}

export function requestKey(method, url, body) {
  const u = new URL(url);
  const b = body ? `#${crypto.hash("sha1", String(body)).slice(0, 12)}` : "";
  return `${method} ${u.origin}${u.pathname}${b}`;
}

function safeHost(url) { try { return new URL(url).host; } catch { return "?"; } }

function loadManifest(dir) {
  if (!dir) throw new Error("transport: replay/record 需要目录");
  const f = join(normPath(dir), "manifest.json");
  if (!existsSync(f)) return {};
  return JSON.parse(readFileSync(f, "utf8"));
}

// git-bash 会把绝对路径转成 /c/... 形式传给 node；归一回 Windows 盘符
export function normPath(p) {
  const m = String(p).match(/^\/([a-z])\/(.*)$/i);
  return m ? `${m[1].toUpperCase()}:/${m[2]}` : p;
}

// 读 ~/.dsh/.env 风格 env 文件（EXA key 等）
export function loadEnvFile(path) {
  const out = {};
  try {
    for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
      const m = line.match(/^([A-Za-z_][\w]*)=(.*)$/);
      if (m) out[m[1]] = m[2].replace(/^"|"$/g, "");
    }
  } catch { /* 文件不存在则空 */ }
  return out;
}
