// format.mjs — 字节、百分比、表格对齐（中文按两列宽）与 --min-size 解析
const UNITS = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}\u{ff010}-\u{ffe60}]/u;

export function fmtBytes(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  let i = 0;
  let x = Number(n);
  while (x >= 1024 && i < UNITS.length - 1) {
    x /= 1024;
    i++;
  }
  return i === 0 ? `${x} B` : `${x.toFixed(x >= 100 ? 0 : x >= 10 ? 1 : 2)} ${UNITS[i]}`;
}

export function fmtInt(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return Number(n).toLocaleString("en-US");
}

export function fmtPct(x, digits = 1) {
  return `${(x * 100).toFixed(digits)}%`;
}

export function fmtDate(epochSeconds) {
  const d = new Date(epochSeconds * 1000);
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function widthOf(s) {
  let w = 0;
  for (const ch of s) w += WIDE.test(ch) ? 2 : 1;
  return w;
}

export function padEnd(s, width) {
  const w = widthOf(s);
  return w >= width ? s : s + " ".repeat(width - w);
}

export function padStart(s, width) {
  const w = widthOf(s);
  return w >= width ? s : " ".repeat(width - w) + s;
}

const MULT = { "": 1, b: 1, k: 1024, kb: 1024, kib: 1024, m: 1024 ** 2, mb: 1024 ** 2, mib: 1024 ** 2, g: 1024 ** 3, gb: 1024 ** 3, gib: 1024 ** 3, t: 1024 ** 4, tb: 1024 ** 4, tib: 1024 ** 4 };

/** "50M" / "1.5GiB" / "1000000" → 字节；不合法返回 null */
export function parseSize(s) {
  const m = /^\s*([0-9]*\.?[0-9]+)\s*([A-Za-z]*)\s*$/.exec(String(s));
  if (!m) return null;
  const mult = MULT[m[2].toLowerCase()];
  return mult === undefined ? null : Math.floor(Number(m[1]) * mult);
}
