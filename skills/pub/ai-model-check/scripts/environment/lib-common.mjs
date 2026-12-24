/**
 * 公共层：参数解析、统一脱敏、报告落盘、状态目录、进程树收尾、额度门。
 *
 * 安全不变量：任何输出（终端、报告、状态文件）都不含明文令牌、邮箱、原始账号 ID 或完整出口 IP。
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DAY_MS = 86400000;

export function shortHash(value) {
  if (!value) return "unknown";
  return createHash("sha256").update(String(value)).digest("hex").slice(0, 8);
}

export function readJsonSafe(filePath, fallback = null) {
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

/** 持久状态目录（出口历史），与降智检测共用 ~/.ai-model-check。 */
export function resolveStateDir(custom) {
  const base = custom || process.env.AI_MODEL_CHECK_STATE;
  const dir = base ? path.resolve(base) : path.join(os.homedir(), ".ai-model-check");
  mkdirSync(dir, { recursive: true });
  return dir;
}

/* ------------------------------ IP 工具 ------------------------------ */

function ipv6Groups(ip) {
  const [head, tail] = ip.split("::");
  const h = head ? head.split(":") : [];
  if (tail === undefined) return h;
  const t = tail ? tail.split(":") : [];
  return [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
}

/** IP 前缀：IPv4 取前 3 段，IPv6 先展开压缩写法再取前 v6Groups 组。 */
export function ipPrefix(ip, v6Groups = 3) {
  if (typeof ip !== "string" || !ip) return null;
  return ip.includes(":") ? ipv6Groups(ip).slice(0, v6Groups).join(":") : ip.split(".").slice(0, 3).join(".");
}

export function maskIp(ip) {
  const prefix = ipPrefix(ip);
  if (prefix === null) return null;
  return ip.includes(":") ? `${prefix}::*` : `${prefix}.*`;
}

export function ipFamily(ip) {
  if (typeof ip !== "string" || !ip) return null;
  return ip.includes(":") ? 6 : 4;
}

/* ------------------------------ 脱敏 ------------------------------ */

const REGISTERED_SECRETS = new Set();

/** 登记凭据值（只用于内部替换，绝不回显）。太短的值不登记，避免误伤普通文本。 */
export function registerSecret(value) {
  if (typeof value === "string" && value.length >= 6) REGISTERED_SECRETS.add(value);
}

const IPV4 = /(?<![\d.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![\d.])/g;
const IPV6_FULL = /(?<![\w:.])(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}(?![\w:])/gi;
const IPV6_COMPRESSED = /(?<![\w:.])(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6})?::[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6}(?![\w:*])/gi;
const JWT = /eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]*/g;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
// 回环与私网地址不是出口 IP，保留原样便于判断代理指向本机
const KEEP_V4 = /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.0\.0\.0$)/;

/** 把文本中的令牌、邮箱、完整公网 IP、URL 凭据与已登记的凭据值替换掉。 */
export function redactText(text) {
  let s = String(text);
  for (const v of REGISTERED_SECRETS) s = s.split(v).join("<redacted>");
  s = s.replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@:"']+:[^\s/@"']+@/gi, "$1<cred>@");
  s = s.replace(JWT, "<jwt>");
  s = s.replace(/\bsk-[\w-]{16,}/g, "<api-key>");
  s = s.replace(/\bAIza[\w-]{30,}/g, "<api-key>");
  s = s.replace(/\b(Bearer)\s+[\w.~+/-]{16,}=*/gi, "$1 <token>");
  s = s.replace(EMAIL, "<email>");
  s = s.replace(IPV4, (m, a, b, c, d) => {
    if (![a, b, c, d].every((x) => Number(x) <= 255)) return m;
    return KEEP_V4.test(m) ? m : `${a}.${b}.${c}.*`;
  });
  s = s.replace(IPV6_FULL, (m) => maskIp(m));
  s = s.replace(IPV6_COMPRESSED, (m) => (m === "::1" ? m : maskIp(m)));
  return s;
}

export function safeStringify(data, space = 2) {
  return redactText(JSON.stringify(data, null, space));
}

export function writeJson(filePath, data) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, safeStringify(data), "utf8");
}

export function appendJsonl(filePath, data) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  appendFileSync(filePath, redactText(JSON.stringify(data)) + "\n", "utf8");
}

export function readJsonl(filePath) {
  if (!existsSync(filePath)) return [];
  return readFileSync(filePath, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

export function safeLog(text) {
  console.log(redactText(text));
}

/** 只保留 URL 的协议与主机，去掉凭据、路径与查询串。 */
export function urlHost(raw) {
  try {
    const u = new URL(String(raw));
    return { protocol: u.protocol.replace(":", ""), host: u.hostname.toLowerCase(), port: u.port || null, display: `${u.protocol}//${u.host}` };
  } catch {
    return null;
  }
}

/* ------------------------------ 进程与门 ------------------------------ */

/** 超时收尾：Windows 上经 cmd.exe 启动的 CLI 是孙进程，必须结束整个进程树。 */
export function killTree(child) {
  if (process.platform === "win32" && child.pid) {
    const r = spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
    if (!r.error && r.status === 0) return;
  }
  child.kill("SIGKILL");
}

/** 额度门：未确认时打印计划并返回 false（调用方以退出码 3 结束）。 */
export function quotaGate(opts, plan) {
  if (opts.confirmQuota) return true;
  safeLog(`该命令会发送真实请求并消耗额度，计划如下：\n${JSON.stringify(plan, null, 2)}\n确认后加 --confirm-quota 重新运行。`);
  return false;
}

/** 报告落盘并输出：--json 时终端只打 JSON，否则打人类可读摘要和报告路径。 */
export function finishReport(opts, report, human) {
  const outPath = path.resolve(
    opts.out || path.join("artifacts", "ai-model-check", new Date().toISOString().replace(/[:.]/g, "-"), "env.json")
  );
  writeJson(outPath, report);
  if (opts.json) console.log(safeStringify(report));
  else safeLog(`${human}\n\n报告: ${outPath}`);
  return outPath;
}

/** 作为 CLI 直接运行时执行 main；用 exitCode 而不是 process.exit，避免截断管道里未写完的输出。 */
export function runIfMain(metaUrl, main) {
  if (!process.argv[1] || path.resolve(process.argv[1]) !== fileURLToPath(metaUrl)) return;
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      console.error(`错误: ${redactText(err.message)}`);
      process.exitCode = 1;
    }
  );
}

export function parseArgs(argv, spec) {
  const opts = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) {
      opts._.push(a);
      continue;
    }
    const key = a.slice(2);
    const type = spec[key];
    if (!type) throw new Error(`未知参数 --${key}`);
    const camel = key.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    if (type === "bool") opts[camel] = true;
    else {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) throw new Error(`--${key} 缺少取值`);
      if (type === "list") (opts[camel] ||= []).push(...v.split(",").map((x) => x.trim()).filter(Boolean));
      else opts[camel] = v;
    }
  }
  return opts;
}
