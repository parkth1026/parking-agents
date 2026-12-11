// pages.mjs — 增量回流三个脚本共用的页面定位规则。
// 一个归档单元的页面可能是会话首页（<slug>.md），也可能是它的续页（<slug>（续 N）.md，N 从 1 起）。
// 续页规则（2026-12-07 用户裁定「续页接新」）：首页满 200 行后，新消息写进续页；旧页只加一句指针，其余不动；
// 水位标记跟最新的一页。本模块只管「这个单元现在写到哪一页」，不含任何读写页面的逻辑。
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

export const MAX_LINES = 200;                       // 含页尾标记行在内的页长上限，与 validate-wiki 的 page.maxLines 一致
export const CONT_RE = /^(.+)（续 (\d+)）$/;       // 续页命名：<slug>（续 N）

// 这个单元的全部页面，按页序排：index 0 是会话首页，N 是第 N 页续页。没有页面返回空数组。
// 每项带 path（绝对路径）、name（页面名）、index、prev（前一页的页面名，首页为 null）。
// 一个会话恰好叫「某名（续 1）」而「某名」也是会话时会被当成续页；会话名不会这样起，不另做防护。
export function pagesOf(wiki, slug) {
  const dir = join(wiki, "sources");
  const list = [];
  if (existsSync(join(dir, `${slug}.md`))) list.push({ index: 0, name: slug });
  if (existsSync(dir)) {
    for (const f of readdirSync(dir)) {
      if (!f.endsWith(".md")) continue;
      const m = f.slice(0, -3).match(CONT_RE);
      if (m && m[1] === slug) list.push({ index: Number(m[2]), name: f.slice(0, -3) });
    }
  }
  list.sort((a, b) => a.index - b.index);
  return list.map((p, i) => ({ ...p, path: join(dir, `${p.name}.md`), prev: i > 0 ? list[i - 1].name : null }));
}

// 当前页：页序最大的那一页。水位、追加、盖章都落在它上面。没有页面返回 null。
export function currentPage(wiki, slug) {
  const all = pagesOf(wiki, slug);
  return all.length ? all[all.length - 1] : null;
}

export const continuationName = (slug, n) => `${slug}（续 ${n}）`;

export const countLines = (text) => text.split("\n").length - (text.endsWith("\n") ? 1 : 0);

// ---- 旧页保留核对（2026-12-07 用户裁定：更新既有页只追加；开续页后旧页只多一句指针） ----
const MARK_ANY = /<!--\s*archive-watermark:.*?-->/g;
const linesOf = (text) => text.replace(/\r\n/g, "\n").split("\n");
const clean = (l) => l.replace(MARK_ANY, "").trimEnd();
const volatile = (l) => !clean(l) || /^updated:/.test(l);   // 空行可删；标记行每轮换新；updated 每轮都变

// 改前快照里除空行、标记、updated 之外的行，必须按原顺序都还在改后的页面里。返回丢了或被改写的行。
export function lostOldLines(beforeText, afterText) {
  const B = linesOf(beforeText).map(clean).filter((l) => !volatile(l));
  const C = linesOf(afterText).map(clean);
  const lost = []; let j = 0;
  for (const l of B) { const k = C.indexOf(l, j); if (k < 0) lost.push(l); else j = k + 1; }
  return lost;
}
// 正文行数：不含空行与标记行。出计划时已满的页，这个数不许再长。
export const contentLines = (text) => linesOf(text).filter((l) => !volatile(l)).length;
// 两份文本除了 updated 行与末尾空行之外是否相同（开续页前核对旧页还是出计划时的样子）。相同返回 0，不同返回第一处不同的行号（从 1 起）。
export function firstDiff(beforeText, afterText) {
  const trim = (t) => { const L = linesOf(t); while (L.length && L[L.length - 1] === "") L.pop(); return L; };
  const B = trim(beforeText); const C = trim(afterText);
  for (let i = 0; i < Math.max(B.length, C.length); i++) {
    const b = B[i] ?? null; const c = C[i] ?? null;
    if (b === c) continue;
    if (b !== null && c !== null && /^updated:/.test(b) && /^updated:/.test(c)) continue;
    return i + 1;
  }
  return 0;
}

// ---- 引句核对（盖章与验收共用。2026-12-11 复盘：前移到盖章，在提交点之前就拒） ----
export const MIN_QUOTE = 4;      // 归一化后短于这个长度的「」不核（「好」「是」一类）
// 归一化：去空白与 markdown 强调符，全角 ASCII 转半角，弯引号转直引号。两端同一口径后再比子串。
export const normQuote = (s) => s.replace(/[\s*`\\]/g, "").replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
  .replace(/[“”]/g, '"').replace(/[‘’]/g, "'");

// 本轮新增行（改后减改前，按行）里的「」，须逐字出现在本单元的渲染文件里；改前页面里已有的引句（压缩时带过来的）也算过。
// renderText 传本单元渲染文件的全文，没有就传空串。返回 { fresh, quotes, miss }：新增行、其中的引句、不在归档里的引句。
export function quoteCheck(beforeText, afterText, renderText) {
  const before = new Set(beforeText.replace(/\r\n/g, "\n").split("\n"));
  const fresh = afterText.replace(/\r\n/g, "\n").split("\n").filter((l) => !before.has(l));
  const src = normQuote(renderText); const srcBefore = normQuote(beforeText);
  const quotes = fresh.flatMap((l) => [...l.matchAll(/「([^「」]+)」/g)].map((x) => x[1])).filter((q) => [...normQuote(q)].length >= MIN_QUOTE);
  const miss = quotes.filter((q) => !src.includes(normQuote(q)) && !srcBefore.includes(normQuote(q)));
  return { fresh, quotes, miss };
}

// ---- 页面速览（plan.mjs --brief 用）。纯文本函数，不读文件 ----
// 页头块＝第一个二级标题之前以 > 起头的行，末行是页头锚点（新的增量行加在它后面）。标题认二级与三级。
// 节末＝到下一个标题之前最后一个非空行；页尾标记行不算内容。行号都从 1 起。
export function pageOutline(text) {
  const L = text.replace(/\r\n/g, "\n").split("\n");
  const firstH2 = L.findIndex((l, k) => k > 0 && /^##\s/.test(l));
  const headEnd = firstH2 < 0 ? L.length : firstH2;
  let anchor = -1; let headStart = -1;
  for (let i = 0; i < headEnd; i++) if (/^>/.test(L[i])) { if (headStart < 0) headStart = i; anchor = i; }
  const headings = [];
  for (let i = 0; i < L.length; i++) if (/^#{2,3}\s/.test(L[i])) headings.push({ line: i + 1, text: L[i].replace(/^#{2,3}\s+/, "") });
  let contentEnd = L.length - 1;
  while (contentEnd >= 0 && (L[contentEnd].trim() === "" || /^<!--\s*archive-watermark:.*-->$/.test(L[contentEnd].trim()))) contentEnd--;
  headings.forEach((h, i) => {
    let e = i + 1 < headings.length ? headings[i + 1].line - 2 : contentEnd;   // 下一个标题的上一行（行号从 1 起，下标从 0 起），或正文末行
    while (e >= h.line && L[e].trim() === "") e--;
    h.sectionEnd = Math.max(h.line, e + 1);
  });
  return { lines: countLines(text), headStart, anchor, anchorText: anchor >= 0 ? L[anchor] : "", headings };
}
