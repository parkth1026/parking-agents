// paths.mjs — 路径规范化、环境占位符展开与长路径访问（规则匹配与各脚本共用）
import { lstatSync, readdirSync, readlinkSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";

export const IS_WIN = process.platform === "win32";

export function toPosix(p) {
  return String(p).replace(/\\/g, "/");
}

/** 本机分隔符：Windows 用反斜杠，其余用斜杠 */
export function toNative(p) {
  return IS_WIN ? String(p).replace(/\//g, "\\") : String(p);
}

/** Windows PowerShell 的绝对路径。按名字启动时系统会先搜当前目录，项目目录里放一个假的 powershell.exe 就会被执行到 */
export function powershellExe() {
  return join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
}

/** 去掉结尾斜杠；盘根 "C:/" 与 "/" 原样保留 */
function stripSlash(p) {
  return p.length > 1 && p.endsWith("/") && !/^[A-Za-z]:\/$/.test(p) ? p.slice(0, -1) : p;
}

/** 匹配用：Windows 不分大小写 */
export function normCase(p) {
  return IS_WIN ? p.toLowerCase() : p;
}

export function home() {
  return toPosix(homedir());
}

const ENV_RE = /%([A-Za-z0-9_]+)%/g;

/** 展开 %VAR% 与开头的 ~，返回 POSIX 分隔符的绝对路径；有变量不存在时返回 null */
export function expandEnv(p, env = process.env) {
  let out = toPosix(p);
  if (/^~(?=\/|$)/.test(out)) out = home() + out.slice(1);
  out = out.replace(ENV_RE, (whole, name) => {
    const v = env[name];
    return v === undefined ? whole : toPosix(v);
  });
  if (/%[A-Za-z0-9_]+%/.test(out)) return null;
  return stripSlash(out);
}

export function basename(p) {
  const s = stripSlash(p);
  const i = s.lastIndexOf("/");
  return i < 0 ? s : s.slice(i + 1);
}

/** 父目录；盘根与 "/" 的父仍是自身，便于循环终止 */
export function parentOf(p) {
  const s = stripSlash(p);
  const i = s.lastIndexOf("/");
  if (i < 0) return null;
  if (i === 2 && /^[A-Za-z]:$/.test(s.slice(0, i))) return s.slice(0, 3);
  if (i === 0) return "/";
  return s.slice(0, i);
}

/** 由近到远的祖先序列 */
export function ancestorsOf(p) {
  const out = [];
  let cur = parentOf(p);
  while (cur) {
    out.push(cur);
    const next = parentOf(cur);
    if (next === cur) break;
    cur = next;
  }
  return out;
}

/** child 位于 parent 之下或与之相等；parent 为空串时恒真。两种分隔符都认 */
export function isUnder(child, parent) {
  if (!parent) return true;
  const c = normCase(stripSlash(toPosix(child)));
  const p = normCase(stripSlash(toPosix(parent)));
  return c === p || c.startsWith(p.endsWith("/") ? p : p + "/");
}

export function samePath(a, b) {
  return normCase(stripSlash(toPosix(a))) === normCase(stripSlash(toPosix(b)));
}

/** 去掉 \\?\ 与 \\?\UNC\ 设备前缀后的普通写法 */
export function plainForm(p) {
  const q = toPosix(p);
  if (/^\/\/\?\/UNC\//i.test(q)) return "//" + q.slice(8);
  return q.replace(/^\/\/\?\/([A-Za-z]:)/, "$1");
}

/** 盘根（C:\、C:/、C:）或共享根（\\server\share），带设备前缀的写法也算 */
export function isDriveRoot(p) {
  const s = plainForm(p);
  return s === "/" || /^[A-Za-z]:\/?$/.test(s) || /^\/\/[^/]+\/[^/]+\/?$/.test(s);
}

const LONG_PREFIX = /^\\\\\?\\/;
function longForm(p) {
  const q = toPosix(p);
  if (!IS_WIN || LONG_PREFIX.test(q) || !/^[A-Za-z]:\//.test(q)) return null;
  return "\\\\?\\" + q.replace(/\//g, "\\");
}

/** Windows 上超过 260 字符的路径要加 \\?\ 前缀才能访问；先按原样试，失败再加前缀 */
export function lstatSafe(p) {
  try {
    return lstatSync(p);
  } catch (e) {
    const lp = longForm(p);
    if (lp === null) throw e;
    return lstatSync(lp);
  }
}

/** 路径实际指向的规范名（展开 8.3 短名、\\?\ 前缀、符号链接与目录联接）；读不到返回 null */
export function realpathSafe(p) {
  try {
    return realpathSync.native(p);
  } catch {
    const lp = longForm(p);
    if (lp === null) return null;
    try {
      return realpathSync.native(lp);
    } catch {
      return null;
    }
  }
}

export function existsSafe(p) {
  try {
    lstatSafe(p);
    return true;
  } catch {
    return false;
  }
}

export function readdirSafe(p) {
  try {
    return readdirSync(p);
  } catch (e) {
    const lp = longForm(p);
    if (lp === null) throw e;
    return readdirSync(lp);
  }
}

/** 路径是符号链接或目录联接时返回 { link: 路径, target: 目标 }，否则 null；目标读不到时 target 为 null */
export function linkInfo(p) {
  let st;
  try {
    st = lstatSafe(p);
  } catch {
    return null;
  }
  if (!st.isSymbolicLink()) return null;
  // 相对目标按链接所在目录换成绝对路径，调用方拿到的都是绝对路径
  const read = (q) => {
    const raw = readlinkSync(q);
    return toNative(plainForm(isAbsolute(raw) ? raw : resolve(dirname(q), raw)));
  };
  let target = null;
  try {
    target = read(p);
  } catch {
    const lp = longForm(p);
    if (lp !== null) {
      try {
        target = read(lp);
      } catch {
        target = null;
      }
    }
  }
  return { link: toNative(toPosix(p)), target };
}
