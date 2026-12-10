#!/usr/bin/env node
/**
 * 技能管理器本地服务：node:http 零依赖，只监听回环地址。
 *
 * 安全边界（可观察）：
 *   - 只绑定 127.0.0.1；Host 头必须是 127.0.0.1:<port> 或 localhost:<port>，
 *     否则 421（挡 DNS rebinding）。
 *   - 每次启动生成随机会话令牌；所有 /api/* 请求必须带 X-Session-Token，
 *     否则 401（挡本机其他网页的跨站请求）。令牌只经启动时打印/打开的 URL 下发。
 *   - Prompt 读写只接受登记表里声明过的 (agentId, 文件) 组合，不接受任意路径。
 *   - 技能写操作只作用于登记表里的技能目录；真实目录只会被移到备份，不会被删除。
 *
 * 用法：node apps/skill-manager/server/server.mjs [--port 0] [--no-open] [--dev]
 *   --dev 只起 API（前端由 vite dev 代理过来），令牌取环境变量 SKILL_MANAGER_TOKEN。
 */

import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { buildSnapshot, installToLocations, readPrompt, removeFromLocation, uninstallRepoFromLocations, writePrompt } from "./api.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const distDir = resolve(here, "..", "dist");

function parseArgs(argv) {
  const opts = { port: 0, open: true, dev: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--port") opts.port = Number(argv[++i]);
    else if (a === "--no-open") opts.open = false;
    else if (a === "--dev") {
      opts.dev = true;
      opts.open = false;
    } else throw new Error(`未知参数: ${a}`);
  }
  if (!Number.isInteger(opts.port) || opts.port < 0 || opts.port > 65535) throw new Error("--port 必须是 0-65535 的整数");
  return opts;
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
};

function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(text);
}

async function readBody(req, limit = 4 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error("请求体过大"), { status: 413 });
    chunks.push(chunk);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Object.assign(new Error("请求体不是合法 JSON"), { status: 400 });
  }
}

function serveStatic(req, res, token) {
  if (!existsSync(distDir)) {
    res.writeHead(503, { "content-type": "text/plain; charset=utf-8" });
    res.end("前端尚未构建：请运行 node scripts/skill-manager.mjs（会自动安装依赖并构建）。");
    return;
  }
  const url = new URL(req.url, "http://localhost");
  let rel = decodeURIComponent(url.pathname);
  if (rel === "/" || !extname(rel)) rel = "/index.html";
  const file = normalize(join(distDir, rel));
  if (!file.startsWith(distDir + sep) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("not found");
    return;
  }
  let body = readFileSync(file);
  if (file.endsWith("index.html")) {
    // 令牌注入页面，前端从 meta 读取；不写入任何磁盘文件。
    body = Buffer.from(body.toString("utf8").replace("<head>", `<head><meta name="skill-manager-token" content="${token}">`));
  }
  res.writeHead(200, {
    "content-type": MIME[extname(file)] ?? "application/octet-stream",
    "cache-control": file.endsWith("index.html") ? "no-store" : "public, max-age=31536000, immutable",
    "x-content-type-options": "nosniff",
  });
  res.end(body);
}

export function createApp({ token, getPort }) {
  return async (req, res) => {
    const port = getPort();
    const host = (req.headers.host ?? "").toLowerCase();
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
      res.writeHead(421, { "content-type": "text/plain; charset=utf-8" });
      res.end("misdirected request");
      return;
    }
    const url = new URL(req.url, `http://${host}`);
    if (!url.pathname.startsWith("/api/")) return serveStatic(req, res, token);

    const supplied = req.headers["x-session-token"];
    const ok =
      typeof supplied === "string" &&
      supplied.length === token.length &&
      createHash("sha256").update(supplied).digest("hex") === createHash("sha256").update(token).digest("hex");
    if (!ok) return sendJson(res, 401, { error: "缺少或错误的会话令牌" });

    try {
      const route = `${req.method} ${url.pathname}`;
      if (route === "GET /api/state") return sendJson(res, 200, buildSnapshot());
      if (route === "POST /api/skills/install") return sendJson(res, 200, installToLocations(await readBody(req)));
      if (route === "POST /api/skills/remove") return sendJson(res, 200, removeFromLocation(await readBody(req)));
      if (route === "POST /api/skills/uninstall-repo") return sendJson(res, 200, uninstallRepoFromLocations(await readBody(req)));
      if (route === "GET /api/prompts") {
        return sendJson(res, 200, readPrompt({ agentId: url.searchParams.get("agent"), fileId: url.searchParams.get("file") }));
      }
      if (route === "PUT /api/prompts") return sendJson(res, 200, writePrompt(await readBody(req)));
      return sendJson(res, 404, { error: `未知接口: ${route}` });
    } catch (err) {
      return sendJson(res, err.status ?? 500, { error: err.message, code: err.code });
    }
  };
}

function openBrowser(url) {
  const [cmd, args] =
    process.platform === "win32"
      ? ["cmd", ["/c", "start", "", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  try {
    spawn(cmd, args, { stdio: "ignore", detached: true, windowsHide: true }).unref();
  } catch {
    // 打不开浏览器不致命，URL 已打印。
  }
}

export function startServer({ port = 0, open = true, dev = false } = {}) {
  const token = dev ? process.env.SKILL_MANAGER_TOKEN || "dev-token" : randomBytes(24).toString("base64url");
  let boundPort = port;
  const server = createServer(createApp({ token, getPort: () => boundPort }));
  return new Promise((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      boundPort = server.address().port;
      const url = `http://127.0.0.1:${boundPort}/`;
      if (dev) console.log(`技能管理器 API（dev）: ${url}  令牌=${token}`);
      else {
        console.log(`技能管理器已启动: ${url}`);
        console.log("按 Ctrl+C 退出。");
        if (open) openBrowser(url);
      }
      resolvePromise({ server, port: boundPort, token, url });
    });
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await startServer(parseArgs(process.argv.slice(2)));
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(err.code === "EADDRINUSE" ? 1 : 2);
  }
}
