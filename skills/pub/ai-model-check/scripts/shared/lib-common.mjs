/**
 * 三个模块共用的公共层：脱敏、参数解析、状态目录、报告落盘、额度门、进程收尾、CLI 入口。
 *
 * 安全不变量：任何输出（终端、报告、状态文件）都不含明文令牌、邮箱、原始账号 ID 或完整出口 IP。
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DAY_MS = 86400000;

export function shortHash(value) {
  if (!value) return "unknown";
  return createHash("sha256").update(String(value)).digest("hex").slice(0, 8);
}

/* ------------------------------ 脱敏 ------------------------------ */

const REGISTERED_SECRETS = new Set();

/** 登记凭据值（只用于内部替换，绝不回显）。太短的值不登记，避免误伤普通文本。 */
export function registerSecret(value) {
  if (typeof value === "string" && value.length >= 6) REGISTERED_SECRETS.add(value);
}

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

const LOCAL_IP = /^(?:(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)[\d.]+|0\.0\.0\.0|::1)$/;

/** preserveLocal：回环与私网地址不是出口 IP，环境体检保留原样，便于判断代理是否指向本机。 */
export function maskIp(ip, { preserveLocal = false } = {}) {
  const prefix = ipPrefix(ip);
  if (prefix === null) return null;
  if (preserveLocal && LOCAL_IP.test(ip)) return ip;
  return ip.includes(":") ? `${prefix}::*` : `${prefix}.*`;
}

const URL_CREDENTIALS = /(\b[a-z][a-z0-9+.-]{0,30}:\/\/)[^\s/"]*@/gi;
const JWT = /eyJ[\w-]{10,}(?:\.[\w-]+)*/g;
const API_KEY = /\bsk-[\w-]{16,}|\bAIza[\w-]{30,}/g;
const BEARER = /\b(Bearer)\s+[\w.~+/-]{16,}=*/gi;
// 顶级域以字母开头：包名加版本号（name@1.2.3）不是邮箱。
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z][\w-]*/gi;
const IPV4 = /(?<![\d.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![\d.])/g;
const IPV6_FULL = /(?<![\w:.])(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}(?![\w:])/gi;
const IPV6_COMPRESSED = /(?<![\w:.])(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6})?::[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6}(?![\w:*])/gi;

/** 替换文本中的已登记凭据、URL 凭据、令牌、邮箱与完整 IP；版本号、时间戳、模块路径保持原样。 */
export function redactText(value, { preserveLocal = false } = {}) {
  let s = String(value ?? "");
  // 长的先换：一个凭据是另一个的前缀时，先换短的会留下长凭据的尾巴。
  for (const secret of [...REGISTERED_SECRETS].sort((a, b) => b.length - a.length)) s = s.split(secret).join("<redacted>");
  const mask = (ip) => maskIp(ip, { preserveLocal });
  return s
    .replace(URL_CREDENTIALS, "$1<cred>@")
    .replace(JWT, "<jwt>")
    .replace(API_KEY, "<api-key>")
    .replace(BEARER, "$1 <token>")
    .replace(EMAIL, "<email>")
    .replace(IPV4, (m, ...octets) => (octets.slice(0, 4).every((x) => Number(x) <= 255) ? mask(m) : m))
    .replace(IPV6_FULL, mask)
    .replace(IPV6_COMPRESSED, mask);
}

/** 先脱敏再截断：截断点落在令牌中间时，残片不再匹配脱敏规则。 */
export function redactExcerpt(text, max = 300, opts) {
  return redactText(text, opts).slice(0, max);
}

/** 逐个字符串脱敏，不在 JSON 文本上替换：凭据是纯数字时，整体替换会破坏 JSON 里的数值。 */
export function redactDeep(value, opts) {
  if (typeof value === "string") return redactText(value, opts);
  if (typeof value?.toJSON === "function") return redactDeep(value.toJSON(), opts);
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, opts));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [redactText(k, opts), redactDeep(v, opts)]));
  return value;
}

export function safeStringify(value, space = 2, opts) {
  return JSON.stringify(redactDeep(value, opts), null, space);
}

export function safeLog(text, opts) {
  console.log(redactText(text, opts));
}

/* ------------------------------ 路径与文件 ------------------------------ */

export function resolveCodexHome(custom, env = process.env) {
  return path.resolve(custom || env.CODEX_HOME || path.join(os.homedir(), ".codex"));
}

/** 持久状态目录（标定结果、哨兵记录、出口历史）。 */
export function resolveStateDir(custom) {
  const dir = path.resolve(custom || process.env.AI_MODEL_CHECK_STATE || path.join(os.homedir(), ".ai-model-check"));
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function readJsonSafe(filePath, fallback = null) {
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

export function writeJson(filePath, data, opts) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, safeStringify(data, 2, opts), "utf8");
}

export function appendJsonl(filePath, data, opts) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  appendFileSync(filePath, safeStringify(data, 0, opts) + "\n", "utf8");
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

/* ------------------------------ CLI ------------------------------ */

/** spec 的取值：bool / string / number / list（逗号分隔，可重复）。位置参数收进 opts._，由调用方决定是否接受。 */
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
    if (type === "bool") {
      opts[camel] = true;
      continue;
    }
    const v = argv[++i];
    if (v === undefined || v.startsWith("--")) throw new Error(`--${key} 缺少取值`);
    if (type === "list") (opts[camel] ||= []).push(...v.split(",").map((x) => x.trim()).filter(Boolean));
    else if (type === "number") {
      const num = Number(v);
      if (!Number.isFinite(num)) throw new Error(`--${key} 需要数字，收到 "${v}"`);
      opts[camel] = num;
    } else opts[camel] = v;
  }
  return opts;
}

/** 额度门：未确认时打印计划并返回 false（调用方以退出码 3 结束）。 */
export function quotaGate(opts, plan, redactOpts) {
  if (opts.confirmQuota) return true;
  console.log(`该命令会发送真实请求并消耗额度，计划如下：\n${safeStringify(plan, 2, redactOpts)}\n确认后加 --confirm-quota 重新运行。`);
  return false;
}

/** 报告落盘并输出：--json 时终端只打 JSON，否则打人类可读摘要和报告路径。 */
export function finishReport(opts, report, human, name, redactOpts) {
  const outPath = path.resolve(
    opts.out || path.join("artifacts", "ai-model-check", new Date().toISOString().replace(/[:.]/g, "-"), `${name}.json`)
  );
  writeJson(outPath, report, redactOpts);
  if (opts.json) console.log(safeStringify(report, 2, redactOpts));
  else safeLog(`${human}\n\n报告: ${outPath}`, redactOpts);
}

/** 超时收尾：Windows 上经 cmd.exe 启动的 codex 是孙进程，必须结束整个进程树。 */
export function killTree(child) {
  if (process.platform === "win32" && child.pid) {
    const r = spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
    if (!r.error && r.status === 0) return;
  }
  child.kill("SIGKILL");
}

function canonicalPath(p) {
  try {
    return realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
}

/** 两边都取真实路径再比：技能经 junction 或 symlink 安装时，argv[1] 是链接路径，import.meta.url 是真实路径。 */
export function isMainModule(metaUrl) {
  return Boolean(process.argv[1]) && canonicalPath(process.argv[1]) === canonicalPath(fileURLToPath(metaUrl));
}

/** 作为 CLI 直接运行时执行 main。用 exitCode 不用 process.exit：强退会截断管道输出，Windows 上还会触发 libuv 断言。 */
export function runIfMain(metaUrl, main) {
  if (!isMainModule(metaUrl)) return;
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
