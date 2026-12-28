#!/usr/bin/env node
/**
 * 技能管理器本地服务：node:http 零依赖，只监听回环地址 127.0.0.1。
 *
 * 安全边界（可观察）：
 *   - 只绑定 127.0.0.1；Host 头必须是 127.0.0.1:<port> 或 localhost:<port>，否则 421。
 *   - 每次启动生成随机会话令牌；所有 /api/* 请求须携带 X-Session-Token。
 */

import { spawn } from "node:child_process";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { dirname, extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { userHome } from "../../../scripts/agent-registry.mjs";
import { STALE_PREVIEW_CODE } from "../../../scripts/skill-confirmation.mjs";
import { pidAlive, writeJsonAtomic } from "../../../scripts/skill-fs-primitives.mjs";
import { isRemovalStateConflictError } from "../../../scripts/skill-removal.mjs";
import { Tier1IntegrityError, Tier1SourceError } from "../../../scripts/skill-tier1-fetch.mjs";
import { readCopyDiff, applyCopyAction } from "./copy-ops.mjs";
import {
  addExternalSourceApi,
  adoptForeignEntry,
  applyAgentSkills,
  applyPresetApi,
  buildSnapshot,
  deletePresetApi,
  exportProfileApi,
  fixDirectoryIssue,
  getExternalSources,
  getPresetsApi,
  importProfileApi,
  inspectForeignEntry,
  installToLocations,
  planAgentSkills,
  previewExternalSourceApi,
  readPrompt,
  readSkillDoc,
  readSkillIcon,
  removeExternalSourceApi,
  removeForeignEntry,
  removeFromLocation,
  restoreHistoryEntry,
  revealInFileManager,
  savePresetApi,
  uninstallRepoFromLocations,
  updateExternalSourcesApi,
  writePrompt,
} from "./api.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const distDir = resolve(here, "..", "dist");

export const DEFAULT_MANAGER_PORT = 18420;

export function runtimeStateFilePath(home = userHome()) {
  return join(home, ".parking-agents", "skill-manager-runtime.json");
}

function fetchLocalHealth(port, timeoutMs = 800) {
  return new Promise((resolvePromise) => {
    const req = httpRequest(
      {
        host: "127.0.0.1",
        port,
        path: "/api/health",
        method: "GET",
        headers: { host: `127.0.0.1:${port}` },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          if (res.statusCode !== 200) {
            resolvePromise(null);
            return;
          }
          try {
            resolvePromise(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          } catch {
            resolvePromise(null);
          }
        });
      },
    );
    req.on("timeout", () => {
      req.destroy();
      resolvePromise(null);
    });
    req.on("error", () => resolvePromise(null));
    req.end();
  });
}

export async function probeLiveManagerInstance(home = userHome()) {
  const stateFile = runtimeStateFilePath(home);
  if (!existsSync(stateFile)) return null;
  let record;
  try {
    record = JSON.parse(readFileSync(stateFile, "utf8"));
  } catch {
    rmSync(stateFile, { force: true });
    return null;
  }
  if (!record || !pidAlive(record.pid) || !Number.isInteger(record.port) || record.port <= 0) {
    rmSync(stateFile, { force: true });
    return null;
  }
  const health = await fetchLocalHealth(record.port);
  if (health?.ok !== true || health.pid !== record.pid) {
    rmSync(stateFile, { force: true });
    return null;
  }
  return record;
}

function parseArgs(argv) {
  const opts = { port: DEFAULT_MANAGER_PORT, fallbackOnBusy: true, open: true, dev: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--port") {
      opts.port = Number(argv[++i]);
      opts.fallbackOnBusy = false;
    } else if (a === "--no-open") opts.open = false;
    else if (a === "--dev") {
      opts.dev = true;
      opts.open = false;
    } else throw new Error(`未知参数: ${a}`);
  }
  if (!Number.isInteger(opts.port) || opts.port < 0 || opts.port > 65535) {
    throw new Error("--port 必须是 0-65535 的整数");
  }
  return opts;
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
};

const CONFLICT_ERROR_CODES = new Set(["registry_conflict", "restore_conflict", "presets_conflict"]);

export function classifyServerError(err) {
  const body = {
    error: err?.message || "服务内部错误",
    code: typeof err?.code === "string" && err.code ? err.code : "internal_error",
  };
  if (err?.ok !== undefined) body.ok = err.ok;
  if (err?.blocked !== undefined) body.blocked = err.blocked;
  if (err?.doctor !== undefined) body.doctor = err.doctor;
  if (err?.preview !== undefined) body.preview = err.preview;
  if (err?.source !== undefined) body.source = err.source;
  if (err?.candidates !== undefined) body.candidates = err.candidates;
  if (err?.targets !== undefined) body.targets = err.targets;
  if (err?.currentSha256 !== undefined) body.currentSha256 = err.currentSha256;
  if (err?.backupPath !== undefined) body.backupPath = err.backupPath;
  if (err?.historyEntry !== undefined) body.historyEntry = err.historyEntry;
  if (err?.zeroWrite === true) body.zeroWrite = true;

  if (Number.isInteger(err?.status) && err.status >= 400 && err.status <= 599) {
    return { status: err.status, body };
  }
  if (isRemovalStateConflictError(err) || CONFLICT_ERROR_CODES.has(err?.code)) {
    return { status: 409, body: { ...body, code: err.code } };
  }
  if (err instanceof Tier1IntegrityError || err?.name === "Tier1IntegrityError") {
    return { status: 400, body: { ...body, code: err.code || "integrity-mismatch" } };
  }
  if (err instanceof Tier1SourceError || err?.name === "Tier1SourceError") {
    const isBadInput =
      /invalid Git|unsupported Git URL protocol|local Git repository directory not found|invalid commit SHA|invalid Git ref/i.test(
        String(err?.message ?? ""),
      );
    return {
      status: isBadInput ? 400 : 502,
      body: { ...body, code: err.code || "source-unreachable" },
    };
  }
  return { status: 500, body };
}

function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(text);
}

async function readBody(req, limit = 4 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error("请求体过大"), { status: 413, code: "payload_too_large" });
    chunks.push(chunk);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Object.assign(new Error("请求体不是合法 JSON"), { status: 400, code: "bad_request" });
  }
}

const STATIC_SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "content-security-policy":
    "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'",
};

function matchesTokenDigest(supplied, expectedLength, expectedDigest) {
  if (typeof supplied !== "string" || supplied.length !== expectedLength) return false;
  return timingSafeEqual(createHash("sha256").update(supplied).digest(), expectedDigest);
}

function serveStatic(req, res, token) {
  if (!existsSync(distDir)) {
    res.writeHead(503, { "content-type": "text/plain; charset=utf-8", ...STATIC_SECURITY_HEADERS });
    res.end("前端尚未构建：请运行 node scripts/skill-manager.mjs（会自动安装依赖并构建）。");
    return;
  }
  const url = new URL(req.url, "http://localhost");
  let rel;
  try {
    rel = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400, { "content-type": "text/plain; charset=utf-8", ...STATIC_SECURITY_HEADERS });
    res.end("bad request: malformed url");
    return;
  }
  if (rel === "/" || !extname(rel)) rel = "/index.html";
  const file = normalize(join(distDir, rel));
  if (!file.startsWith(distDir + sep) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8", ...STATIC_SECURITY_HEADERS });
    res.end("not found");
    return;
  }
  let body = readFileSync(file);
  const headers = {
    "content-type": MIME[extname(file)] ?? "application/octet-stream",
    "cache-control": file.endsWith("index.html") ? "no-store" : "public, max-age=31536000, immutable",
    ...STATIC_SECURITY_HEADERS,
  };
  if (file.endsWith("index.html")) {
    body = Buffer.from(
      body
        .toString("utf8")
        .replace("<head>", `<head><meta name="skill-manager-token" content="${token}">`),
    );
  }
  res.writeHead(200, headers);
  res.end(body);
}

export function createApp({ token, getPort }) {
  const expectedDigest = createHash("sha256").update(token).digest();
  return async (req, res) => {
    try {
      const port = getPort();
      const host = (req.headers.host ?? "").toLowerCase();
      if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
        res.writeHead(421, { "content-type": "text/plain; charset=utf-8" });
        res.end("misdirected request");
        return;
      }
      let url;
      try {
        url = new URL(req.url ?? "/", `http://${host}`);
      } catch {
        res.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
        res.end("bad request: malformed url");
        return;
      }
      if (!url.pathname.startsWith("/api/")) return serveStatic(req, res, token);
      if (req.method === "GET" && url.pathname === "/api/health") {
        return sendJson(res, 200, { ok: true, pid: process.pid, port });
      }
      const headerToken = req.headers["x-session-token"];
      if (!matchesTokenDigest(headerToken, token.length, expectedDigest)) {
        return sendJson(res, 401, { error: "缺少或错误的会话令牌", code: "unauthorized" });
      }

      const route = `${req.method} ${url.pathname}`;
      if (route === "GET /api/state") return sendJson(res, 200, buildSnapshot());
      if (route === "GET /api/skill-doc") {
        return sendJson(res, 200, readSkillDoc(url.searchParams.get("name")));
      }
      if (route === "GET /api/skill-icon") {
        const icon = readSkillIcon(url.searchParams.get("name"));
        res.writeHead(200, {
          "content-type": icon.mime,
          "cache-control": "private, max-age=300",
          "x-content-type-options": "nosniff",
        });
        res.end(icon.bytes);
        return;
      }
      if (route === "POST /api/copy/diff") return sendJson(res, 200, readCopyDiff(await readBody(req)));
      if (route === "POST /api/copy/action") return sendJson(res, 200, applyCopyAction(await readBody(req)));
      if (route === "POST /api/skills/plan") return sendJson(res, 200, planAgentSkills(await readBody(req)));
      if (route === "POST /api/skills/apply") {
        const body = await readBody(req);
        if (body.dryRun !== true && !body.previews) return sendJson(res, 409, { error: "请先预览安装计划", code: STALE_PREVIEW_CODE });
        return sendJson(res, 200, applyAgentSkills(body));
      }
      if (route === "POST /api/issues/fix") return sendJson(res, 200, fixDirectoryIssue(await readBody(req)));
      if (route === "GET /api/foreign/inspect") {
        return sendJson(
          res,
          200,
          inspectForeignEntry({
            locationId: url.searchParams.get("locationId"),
            name: url.searchParams.get("name"),
          }),
        );
      }
      if (route === "POST /api/foreign/adopt") return sendJson(res, 200, adoptForeignEntry(await readBody(req)));
      if (route === "POST /api/foreign/remove") return sendJson(res, 200, removeForeignEntry(await readBody(req)));
      if (route === "GET /api/sources") return sendJson(res, 200, getExternalSources());
      if (route === "POST /api/sources/preview") {
        return sendJson(res, 200, previewExternalSourceApi(await readBody(req)));
      }
      if (route === "POST /api/sources/add") {
        return sendJson(res, 200, addExternalSourceApi(await readBody(req)));
      }
      if (route === "POST /api/sources/update") {
        return sendJson(res, 200, await updateExternalSourcesApi(await readBody(req)));
      }
      if (route === "POST /api/sources/remove") {
        return sendJson(res, 200, removeExternalSourceApi(await readBody(req)));
      }
      if (route === "GET /api/presets") return sendJson(res, 200, getPresetsApi());
      if (route === "POST /api/presets/save") return sendJson(res, 200, savePresetApi(await readBody(req)));
      if (route === "POST /api/presets/delete") return sendJson(res, 200, deletePresetApi(await readBody(req)));
      if (route === "POST /api/presets/apply") return sendJson(res, 200, applyPresetApi(await readBody(req)));
      if (route === "POST /api/profile/export") return sendJson(res, 200, exportProfileApi(await readBody(req)));
      if (route === "POST /api/profile/import") return sendJson(res, 200, importProfileApi(await readBody(req)));
      if (route === "POST /api/history/restore") return sendJson(res, 200, restoreHistoryEntry(await readBody(req)));
      if (route === "POST /api/fs/reveal") return sendJson(res, 200, revealInFileManager(await readBody(req)));

      if (route === "POST /api/skills/install") return sendJson(res, 200, installToLocations(await readBody(req)));
      if (route === "POST /api/skills/remove") return sendJson(res, 200, removeFromLocation(await readBody(req)));
      if (route === "POST /api/skills/uninstall-repo") {
        return sendJson(res, 200, uninstallRepoFromLocations(await readBody(req)));
      }
      if (route === "GET /api/prompts") {
        return sendJson(
          res,
          200,
          readPrompt({ agentId: url.searchParams.get("agent"), fileId: url.searchParams.get("file") }),
        );
      }
      if (route === "PUT /api/prompts") return sendJson(res, 200, writePrompt(await readBody(req)));
      return sendJson(res, 404, { error: `未知接口: ${route}`, code: "not_found" });
    } catch (err) {
      if (res.headersSent) {
        res.end();
        return;
      }
      const { status, body } = classifyServerError(err);
      return sendJson(res, status, body);
    }
  };
}

export function openBrowser(url) {
  const [cmd, args] =
    process.platform === "win32"
      ? ["cmd", ["/c", "start", "", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  try {
    spawn(cmd, args, { stdio: "ignore", detached: true, windowsHide: true }).unref();
  } catch {
  }
}

function writeRuntimeRecord(record) {
  const stateFile = runtimeStateFilePath();
  writeJsonAtomic(stateFile, record);
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try {
      if (!existsSync(stateFile)) return;
      const cur = JSON.parse(readFileSync(stateFile, "utf8"));
      if (cur?.pid === record.pid && cur?.port === record.port) {
        rmSync(stateFile, { force: true });
      }
    } catch {
    }
  };
  return cleanup;
}

export function startServer({
  port = 0,
  fallbackOnBusy = false,
  open = true,
  dev = false,
  trackRuntime = false,
} = {}) {
  const token = dev ? process.env.SKILL_MANAGER_TOKEN || "dev-token" : randomBytes(24).toString("base64url");
  let boundPort = port;
  const app = createApp({ token, getPort: () => boundPort });

  const listenOn = (candidatePort, allowFallback) =>
    new Promise((resolvePromise, reject) => {
      const server = createServer(app);
      server.once("error", (err) => {
        if (allowFallback && candidatePort > 0 && (err.code === "EADDRINUSE" || err.code === "EACCES")) {
          resolvePromise(listenOn(0, false));
          return;
        }
        reject(err);
      });
      server.listen(candidatePort, "127.0.0.1", () => {
        boundPort = server.address().port;
        const url = `http://127.0.0.1:${boundPort}/`;
        if (trackRuntime && !dev) {
          const cleanupRuntime = writeRuntimeRecord({
            pid: process.pid,
            port: boundPort,
            url,
            startedAt: new Date().toISOString(),
          });
          server.once("close", cleanupRuntime);
          process.once("exit", cleanupRuntime);
        }
        if (dev) console.log(`技能管理器 API（dev）: ${url}  令牌=${token}`);
        else {
          console.log(`技能管理器已启动: ${url}`);
          console.log("按 Ctrl+C 退出。");
          if (open) openBrowser(url);
        }
        resolvePromise({ server, port: boundPort, token, url });
      });
    });

  return listenOn(port, fallbackOnBusy);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const cliOpts = parseArgs(process.argv.slice(2));
    await startServer({ ...cliOpts, trackRuntime: !cliOpts.dev });
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(err.code === "EADDRINUSE" ? 1 : 2);
  }
}
