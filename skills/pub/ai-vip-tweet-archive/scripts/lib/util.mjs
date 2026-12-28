// util.mjs — 通用：路径解析、日期、幂等写、确定性 JSON、frontmatter 编解码
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { homedir } from "node:os";

export function expandHome(p) {
  if (!p) return p;
  if (p === "~") return homedir();
  if (p.startsWith("~/") || p.startsWith("~\\")) return join(homedir(), p.slice(2));
  return p;
}

// 从 cwd 向上找 .git，得到 repo 根；找不到回退 cwd
export function repoRoot(start = process.cwd()) {
  let dir = resolve(start);
  while (true) {
    if (existsSync(join(dir, ".git"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return resolve(start);
    dir = parent;
  }
}

export const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
// "Fri Oct 02 00:37:00 +0000 2026" → "2026-10-02T00:37:00Z"
export function fxDateToISO(s) {
  if (!s) return null;
  const m = String(s).match(/^\w{3}\s+(\w{3})\s+(\d{1,2})\s+(\d{2}):(\d{2}):(\d{2})\s+([+-]\d{4})\s+(\d{4})$/);
  if (!m) return null;
  const [, mon, d, hh, mm, ss, tz, y] = m;
  const mo = String(MONTHS.indexOf(mon) + 1).padStart(2, "0");
  const day = String(d).padStart(2, "0");
  const off = tz === "+0000" ? "Z" : tz.slice(0, 3) + ":" + tz.slice(3);
  return `${y}-${mo}-${day}T${hh}:${mm}:${ss}${off}`;
}
export function isoDate(iso) { return (iso || "").slice(0, 10); }

// 本地时区 ISO（带偏移），供 archived_at
export function localISO(date = new Date()) {
  const tzo = -date.getTimezoneOffset();
  const sign = tzo >= 0 ? "+" : "-";
  const pad = (n) => String(Math.abs(n)).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${sign}${pad(Math.floor(Math.abs(tzo) / 60))}:${pad(Math.abs(tzo) % 60)}`;
}

export function canonicalJSON(obj) {
  return JSON.stringify(obj, null, 2) + "\n";
}

// 幂等写：内容相同则不动文件（mtime 保住），返回是否写入
export function writeIfChanged(file, content) {
  if (existsSync(file) && readFileSync(file, "utf8") === content) return false;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, "utf8");
  return true;
}

export function readJSON(file, fallback = undefined) {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return fallback; }
}

export function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

// ---- frontmatter（本技能方言：扁平 key + inline flow map/list，不追求通用 YAML）----

export function fmString(v) {
  // tweet_id 强制加引号（api-mock 口径：字符串）；含特殊字符的值加引号
  if (v === null || v === undefined) return "null";
  if (typeof v === "number") return String(v);
  const s = String(v);
  if (/^[\w./:@+-]+$/.test(s) && !/^\d+$/.test(s)) return s; // 安全裸标量（纯数字除外）
  return JSON.stringify(s);
}
export function fmInlineMap(obj) {
  const parts = Object.entries(obj).map(([k, v]) => `${k}: ${typeof v === "number" ? v : fmString(v)}`);
  return `{ ${parts.join(", ")} }`;
}

export function encodeFrontmatter(fm) {
  let out = "---\n";
  for (const [k, v] of Object.entries(fm)) {
    if (Array.isArray(v)) {
      if (v.length === 0) out += `${k}: []\n`;
      else { out += `${k}:\n`; for (const item of v) out += `  - ${fmInlineMap(item)}\n`; }
    } else if (v !== null && typeof v === "object") {
      out += `${k}: ${fmInlineMap(v)}\n`;
    } else if (typeof v === "number") {
      out += `${k}: ${v}\n`;
    } else {
      out += `${k}: ${fmString(v)}\n`;
    }
  }
  return out + "---\n";
}

// 返回 {fm, bodyStart}；解析失败抛错（validate 捕获）
export function decodeFrontmatter(text) {
  if (!text.startsWith("---\n")) throw new Error("frontmatter missing opening ---");
  const end = text.indexOf("\n---\n", 4);
  if (end < 0) throw new Error("frontmatter missing closing ---");
  const lines = text.slice(4, end + 1).split("\n").filter((l) => l.trim() !== "");
  const fm = {};
  let i = 0;
  while (i < lines.length) {
    const m = lines[i].match(/^([A-Za-z_][\w]*):(?:\s+(.*))?$/);
    if (!m) throw new Error(`frontmatter bad line: ${lines[i]}`);
    const key = m[1], rest = m[2] === undefined ? "" : m[2].trim();
    if (rest === "") {
      // 数组块
      const arr = [];
      i++;
      while (i < lines.length && /^\s+-\s/.test(lines[i])) {
        const itemSrc = lines[i].replace(/^\s+-\s+/, "");
        arr.push(parseInlineMap(itemSrc, lines[i]));
        i++;
      }
      fm[key] = arr;
    } else if (rest === "[]") {
      fm[key] = []; i++;
    } else if (rest.startsWith("{")) {
      fm[key] = parseInlineMap(rest, lines[i]); i++;
    } else {
      fm[key] = parseScalar(rest); i++;
    }
  }
  return { fm, bodyStart: end + 5 };
}

export function parseScalar(s) {
  if (s === "null") return null;
  if (/^-?\d+$/.test(s)) return Number(s);
  if (/^-?\d+\.\d+$/.test(s)) return Number(s);
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    try { return JSON.parse(s); } catch { return s.slice(1, -1); }
  }
  return s;
}
function parseInlineMap(s, line) {
  const t = s.trim();
  if (!t.startsWith("{") || !t.endsWith("}")) throw new Error(`frontmatter expected inline map: ${line}`);
  const inner = t.slice(1, -1).trim();
  if (inner === "") return {};
  const obj = {};
  // 逗号分割需考虑引号内的逗号
  const parts = [];
  let cur = "", q = null;
  for (const ch of inner) {
    if (q) { cur += ch; if (ch === q) q = null; }
    else if (ch === '"' || ch === "'") { q = ch; cur += ch; }
    else if (ch === ",") { parts.push(cur); cur = ""; }
    else cur += ch;
  }
  parts.push(cur);
  for (const p of parts) {
    const mm = p.trim().match(/^([A-Za-z_][\w]*):\s*(.*)$/);
    if (!mm) throw new Error(`frontmatter inline map bad pair: ${p}`);
    obj[mm[1]] = parseScalar(mm[2].trim());
  }
  return obj;
}

// 读 tweet.md → { fm, body }
export function readMd(file) {
  const text = readFileSync(file, "utf8");
  const { fm, bodyStart } = decodeFrontmatter(text);
  return { fm, body: text.slice(bodyStart) };
}
