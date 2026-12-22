// attribution.mjs — 增量回流点名门与系统消息页头增量注核对（mark.mjs 与 verify.mjs 共用）。
// 规则：
//   1. 只认正文：第一个 `## ` 标题之后、非 `>` 起头的行才算；没有 `## ` 标题就一条也不算。
//   2. 点名写法：时间（H:MM 或 HH:MM，半角或全角冒号，合法钟点 00:00—23:59）后跟 0 到 3 个分隔字符
//      （不含数字、字母、汉字），再紧跟发言人名字。匹配前去掉 `*` 与反引号、全角冒号转半角。
//      同一位置有多个名字能匹配时取最长的（如 `15:23 朴桐虎的飞书 CLI` 只算 CLI，不算朴桐虎）。
//   3. 按对计数：(时间, 发言人) 在 attribs 里出现几次，本轮新增正文行里就必须出现几处（同一行可并排多处）。
//   4. 本轮新增行：未开续页取「当前页正文减改前快照正文」；开了续页取本轮全部新建续页的正文行加上旧页新增正文行。
//   5. attribs 不是数组或含非法条目：一律报 FAIL，不静默放行。
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const NON_SEP = /[\p{L}\p{N}]/u;

export const cleanAttribText = (s) => String(s ?? "").replace(/[*`]/g, "").replace(/：/g, ":");

export function normalizeTime(raw) {
  const s = cleanAttribText(raw).trim();
  const m = s.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${m[2]}`;
}

function splitWithoutFrontmatter(text) {
  const L = String(text ?? "").replace(/\r\n/g, "\n").split("\n");
  let start = 0;
  if (L[0] === "---") {
    const fmEnd = L.indexOf("---", 1);
    if (fmEnd > 0) start = fmEnd + 1;
  }
  return { L, start };
}

export function bodyLinesOf(text) {
  const { L, start } = splitWithoutFrontmatter(text);
  const firstH2 = L.findIndex((l, i) => i >= start && /^##\s/.test(l));
  if (firstH2 < 0) return [];
  return L.slice(firstH2 + 1).filter((l) => !/^\s*>/.test(l));
}

export function headerQuoteLinesOf(text) {
  const { L, start } = splitWithoutFrontmatter(text);
  const firstH2 = L.findIndex((l, i) => i >= start && /^##\s/.test(l));
  const end = firstH2 < 0 ? L.length : firstH2;
  return L.slice(start, end).filter((l) => /^>/.test(l));
}

export function diffMultiset(beforeLines, afterLines) {
  const counts = new Map();
  for (const l of beforeLines) counts.set(l, (counts.get(l) ?? 0) + 1);
  const fresh = [];
  for (const l of afterLines) {
    const n = counts.get(l) ?? 0;
    if (n > 0) counts.set(l, n - 1);
    else fresh.push(l);
  }
  return fresh;
}

// 取某一单元在本轮的新增正文行（兼容未开续页、单页续页、同轮多页续页）。
export function collectFreshBodyLines(wiki, out, slug, currentPageName, currentText, continuations = []) {
  const snapPath = join(out, "before", `${slug}.md`);
  const beforeText = existsSync(snapPath) ? readFileSync(snapPath, "utf8") : "";
  const conts = (continuations ?? []).filter((c) => c.slug === slug);
  if (!conts.length) return diffMultiset(bodyLinesOf(beforeText), bodyLinesOf(currentText));

  const oldName = conts[0].from;
  const oldPath = join(wiki, "sources", `${oldName}.md`);
  const oldText = oldName === currentPageName ? currentText : (existsSync(oldPath) ? readFileSync(oldPath, "utf8") : "");
  const fresh = [...diffMultiset(bodyLinesOf(beforeText), bodyLinesOf(oldText))];
  const seenPages = new Set();
  for (const c of conts) {
    if (!c.to || seenPages.has(c.to)) continue;
    seenPages.add(c.to);
    const p = join(wiki, "sources", `${c.to}.md`);
    const t = c.to === currentPageName ? currentText : (existsSync(p) ? readFileSync(p, "utf8") : "");
    fresh.push(...bodyLinesOf(t));
  }
  return fresh;
}

export function checkAttribution(attribs, freshBodyLines) {
  if (!Array.isArray(attribs)) {
    return {
      ok: false, invalid: true, total: 0, missingTotal: 0, missingBySpeaker: [],
      grouped: "", reason: "生产者的统计没有给 attribs 数组",
    };
  }
  const expected = new Map();
  const speakerOrder = [];
  const speakerNormMap = new Map(); // normWho -> who
  for (const item of attribs) {
    if (!item || typeof item !== "object") {
      return {
        ok: false, invalid: true, total: attribs.length, missingTotal: attribs.length,
        missingBySpeaker: [], grouped: "", reason: "attribs 含非法条目",
      };
    }
    const t = normalizeTime(item.t);
    const who = typeof item.who === "string" ? item.who.trim() : "";
    const normWho = cleanAttribText(who).trim();
    if (!t || !who || !normWho) {
      return {
        ok: false, invalid: true, total: attribs.length, missingTotal: attribs.length,
        missingBySpeaker: [], grouped: "", reason: "attribs 含非法时间或空发言人",
      };
    }
    if (!speakerOrder.includes(who)) speakerOrder.push(who);
    if (!speakerNormMap.has(normWho)) speakerNormMap.set(normWho, who);
    const key = `${t}\0${who}`;
    const cur = expected.get(key) ?? { t, who, count: 0 };
    cur.count++;
    expected.set(key, cur);
  }
  if (attribs.length === 0) {
    return { ok: true, invalid: false, total: 0, missingTotal: 0, missingBySpeaker: [], grouped: "" };
  }

  const sortedSpeakers = [...speakerNormMap.entries()]
    .map(([normWho, who]) => ({ normWho, who, len: [...normWho].length }))
    .sort((a, b) => b.len - a.len || (a.normWho < b.normWho ? -1 : 1));

  const actual = new Map();
  for (const rawLine of freshBodyLines) {
    const s = cleanAttribText(rawLine);
    const re = /(?<![0-9])(?<![0-9]:)(\d{1,2}):(\d{2})(?![0-9])(?!:[0-9])/g;
    let m;
    while ((m = re.exec(s)) !== null) {
      const h = Number(m[1]);
      const min = Number(m[2]);
      if (h > 23 || min > 59) continue;
      const normT = `${String(h).padStart(2, "0")}:${m[2]}`;
      const afterTime = m.index + m[0].length;
      const sepEnds = [afterTime];
      let cur = afterTime;
      for (let k = 0; k < 3 && cur < s.length; k++) {
        const cp = s.codePointAt(cur);
        const ch = String.fromCodePoint(cp);
        if (NON_SEP.test(ch)) break;
        cur += ch.length;
        sepEnds.push(cur);
      }
      let matched = null;
      let matchedEnd = -1;
      for (const sp of sortedSpeakers) {
        for (const pos of sepEnds) {
          if (s.startsWith(sp.normWho, pos)) {
            matched = sp;
            matchedEnd = pos + sp.normWho.length;
            break;
          }
        }
        if (matched) break;
      }
      if (matched) {
        const key = `${normT}\0${matched.who}`;
        actual.set(key, (actual.get(key) ?? 0) + 1);
        re.lastIndex = matchedEnd;
      }
    }
  }

  const bySpeaker = new Map();
  let missingTotal = 0;
  for (const [key, exp] of expected.entries()) {
    const got = actual.get(key) ?? 0;
    const short = Math.max(0, exp.count - got);
    if (short > 0) {
      missingTotal += short;
      const g = bySpeaker.get(exp.who) ?? { who: exp.who, count: 0, times: [] };
      g.count += short;
      g.times.push(short > 1 ? `${exp.t}×${short}` : exp.t);
      bySpeaker.set(exp.who, g);
    }
  }
  const missingBySpeaker = speakerOrder.filter((w) => bySpeaker.has(w)).map((w) => bySpeaker.get(w));
  const grouped = missingBySpeaker.map((g) => `${g.who} 缺 ${g.count} 条（${g.times.join("、")}）`).join("；");
  return {
    ok: missingTotal === 0,
    invalid: false,
    total: attribs.length,
    missingTotal,
    missingBySpeaker,
    grouped,
  };
}

// 既有页增量只有系统消息（human_msgs == 0 且 machine_msgs == 0）时，页头引用块必须有本轮新增的增量注且写出条数。
export function needsSystemHeaderNote(unit) {
  return unit?.status === "increment" && (unit?.delta ?? 0) > 0
    && (unit?.human_msgs ?? 0) === 0 && (unit?.machine_msgs ?? 0) === 0;
}

export function checkSystemHeaderNote(unit, wiki, out, currentPageName, currentText, continuations = []) {
  const snapPath = join(out, "before", `${unit.slug}.md`);
  const beforeText = existsSync(snapPath) ? readFileSync(snapPath, "utf8") : "";
  const conts = (continuations ?? []).filter((c) => c.slug === unit.slug);
  let freshQuotes = [];
  if (!conts.length) {
    freshQuotes = diffMultiset(headerQuoteLinesOf(beforeText), headerQuoteLinesOf(currentText));
  } else {
    freshQuotes = headerQuoteLinesOf(currentText).filter((l) =>
      !l.includes("的续页，承接该页满") && !/^>\s*前一页编到第\s*\d+\s*条/.test(l));
  }
  if (!freshQuotes.length) {
    return { ok: false, reason: "既有页只有系统消息的增量，页头必须有增量注" };
  }
  const validNums = new Set([unit.delta, unit.system_msgs, unit.total].filter((n) => Number.isInteger(n) && n > 0));
  const mentioned = freshQuotes.flatMap((l) => [
    ...[...l.matchAll(/\+\s*\**\s*(\d[\d,]*)/g)].map((m) => Number(m[1].replace(/,/g, ""))),
    ...[...l.matchAll(/(\d[\d,]*)\s*\**\s*条/g)].map((m) => Number(m[1].replace(/,/g, ""))),
  ]);
  if (!mentioned.some((n) => validNums.has(n))) {
    return { ok: false, reason: `页头增量注未写出条数（应写出 +${unit.delta} 或 ${unit.system_msgs ?? unit.delta} 条）` };
  }
  return { ok: true, reason: "" };
}
