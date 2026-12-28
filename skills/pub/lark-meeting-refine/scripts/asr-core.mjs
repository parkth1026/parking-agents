#!/usr/bin/env node
// asr-fix.mjs 的纯函数：不读盘、不联网、不调 lark-cli。回归门 verify-asr-fixture.mjs 第 4 节直接导入本文件。
// 2026-12-09 复盘落地：期望态比对、B 级证据核对、妙记跨句预检、失败记账、词表 fail-closed、docx 文本节点。

// ---------- 归一化 ----------
// 妙记导出件写回后会重新插入汉字与拉丁字母之间的空格，并可能重算个别时间戳（2026-12-09 实测 9 个，≤ 2.4 秒）。
// 比对妙记逐字稿时两侧都去掉空白与时间戳；其余产物只去空白。
export const stripWs = (s) => String(s ?? '').replace(/\s+/g, '');
export const stripTs = (s) => String(s ?? '').replace(/\d{2}:\d{2}:\d{2}(?:\.\d+)?/g, '');
export const normText = (s, { timestamps = false } = {}) => stripWs(timestamps ? stripTs(s) : s);
export const unescapeXml = (s) => s.replace(/&#xA;|&#10;/g, '\n').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
export const stripTags = (s) => unescapeXml(s.replace(/<br\s*\/>/g, '\n').replace(/<[^>]+>/g, ''));
export const docTitle = (r) => unescapeXml(((r?.data?.document?.content || '').match(/<title[^>]*>([\s\S]*?)<\/title>/) || [])[1] || '').replace(/<[^>]+>/g, '').trim();
export const countAll = (s, needle) => (needle ? String(s ?? '').split(needle).length - 1 : 0);

// 首个差异及两侧窗口；完全一致返回 null
export function firstDiff(a, b, pad = 16) {
  if (a === b) return null;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const win = (s) => s.slice(Math.max(0, i - pad), i + pad);
  return { at: i, a: win(a), b: win(b), lenA: a.length, lenB: b.length };
}

// ---------- 妙记跨句模式 ----------
// minutes +word-replace 以句为单位匹配：模式跨过「句末标点 + 空白」就匹配不上，整词返回 Failed
// （2026-12-09：「转化成OI。 s 的全量用户」）。这种模式要拆成两半各写一条。
const CROSS_RE = /[。！？!?；;]\s+\S/;
export function crossSentence(pattern) {
  const m = CROSS_RE.exec(String(pattern ?? ''));
  if (!m) return null;
  const cutAt = m.index + 1; // 句末标点之后
  const right = pattern.slice(cutAt).trim();
  return right ? { left: pattern.slice(0, cutAt), right } : null;
}

// ---------- word-replace 返回消息 ----------
// 形如 "Succeeded: a, b; Failed: c. Do not reprocess words that already succeeded."
// 词本身可含句点（41730.9）与全角逗号（不需要AP，）：先切掉尾句，再按「, 」拆。认不出的格式返回 null。
export function parseWordReplaceMessage(msg) {
  const s = String(msg ?? '').replace(/\s*Do not reprocess.*$/s, '').trim().replace(/[.。]\s*$/, '');
  if (!s) return null;
  const m = s.match(/Succeeded:\s*(.*?)(?:;\s*Failed:\s*(.*))?$/s);
  if (!m) return null;
  const split = (x) => String(x ?? '').split(/,\s*/).map((w) => w.trim()).filter(Boolean);
  const failed = split(m[2]);
  if (failed.length === 1 && /^none$/i.test(failed[0])) failed.length = 0;
  return { succeeded: split(m[1]), failed };
}

// ---------- 域词表 fail-closed ----------
// 词条带证据字段（evidence：字符串，或含 source 的对象）才算已证实；没有证据、或 note 里写了「视语境」「未证实」的，只当候选。
const CONTEXT_NOTE = /视语境|未证实/;
export function glossaryConfirmed(g) {
  if (!g || typeof g !== 'object') return false;
  if (CONTEXT_NOTE.test(String(g.note || ''))) return false;
  const e = g.evidence;
  if (typeof e === 'string') return !!e.trim();
  return !!(e && typeof e === 'object' && String(e.source || '').trim());
}

// ---------- B 级证据 ----------
// B 级条目必须带 evidence：{ type: 'audio', ts } 或 { type: 'ctx', why }。
// audio 型对 recheck 缓存核对：覆盖该时间点的片段里，Whisper 与 Paraformer 都给出了该读法。
// 两路与飞书听成一样（回声）自然过不了，因为核对的是「新读法在不在两路文本里」，不是「两路是否一致」。
export function checkEvidence(item, cache) {
  const grade = String(item.grade || 'A').toUpperCase();
  const ev = item.evidence;
  if (grade !== 'B') return { ok: true };
  if (!ev || typeof ev !== 'object' || !['audio', 'ctx'].includes(ev.type)) {
    return { ok: false, hard: true, reason: 'B 级缺 evidence：写 {"type":"audio","ts":"HH:MM:SS"} 或 {"type":"ctx","why":"…"}' };
  }
  if (ev.type === 'ctx') return String(ev.why || '').trim() ? { ok: true } : { ok: false, hard: true, reason: 'ctx 型证据缺 why' };
  const old = stripWs(item.miaoji || item.old);
  if (!cache || !cache.clips.length) return { ok: false, reason: 'audio 型证据要核对 recheck 缓存，工作目录下没有 recheck-work*/ 下的引擎结果' };
  const clock = parseClockSec(ev.ts || item.ts);
  const hits = cache.clips.filter((c) => (clock != null && clock >= c.start - 1 && clock <= c.end + 1) || (old && stripWs(c.feishu || c.win || '').includes(old)));
  if (!hits.length) return { ok: false, reason: `缓存里没有片段覆盖 ts=${ev.ts || item.ts || '?'}，窗口里也没有「${item.old}」` };
  const want = evKey(item.new);
  if (!want) return { ok: false, reason: '条目没有 new，无从核对' };
  // Whisper 一侧：无提示的变体给出读法，或带提示的变体给出读法且不是回声
  const whisperGives = (c) => givesReading(c.whisperNone, want) || (!isEcho(c.whisperHint, c.hint) && givesReading(c.whisperHint, want));
  for (const c of hits) {
    if (whisperGives(c) && givesReading(c.paraformer, want)) return { ok: true, clip: c.id };
  }
  const c = hits[0];
  const miss = [!whisperGives(c) ? `whisper 未给出「${item.new}」（${c.whisperNone || c.whisperHint || '无文本'}）` : '', !givesReading(c.paraformer, want) ? `paraformer 未给出「${item.new}」（${c.paraformer || '无文本'}）` : ''].filter(Boolean).join('；');
  return { ok: false, reason: `${c.id}：${miss}` };
}
// 引擎文本给出该读法的判定：两侧都去标点、去空白、忽略大小写（2026-12-09 重放：「012」应算给出「0、1、2」）。
// 纯数字的新词接受中文逐位读法（四幺七三零九 = 417309）；纯拉丁的短词要求两侧不是拉丁字母（OS 不算命中 cross）。
export const evKey = (s) => String(s ?? '').normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
const CN_DIGIT = { 幺: '1', 一: '1', 二: '2', 两: '2', 三: '3', 四: '4', 五: '5', 六: '6', 七: '7', 八: '8', 九: '9', 零: '0' };
const digitKey = (s) => s.replace(/[幺一二两三四五六七八九零]{2,}/g, (run) => [...run].map((ch) => CN_DIGIT[ch]).join(''));
export function givesReading(text, want) {
  if (!text || !want) return false;
  const k = evKey(text);
  if (/^[a-z]+$/.test(want)) return new RegExp(`(?<![a-z])${want}(?![a-z])`).test(k);
  if (k.includes(want)) return true;
  return /^\d{3,}$/.test(want) && digitKey(k).includes(want);
}
// 提示词变体只重复了提示词（「会上提到了X。」）或只吐出提示的词：那是回声，不是听出来的读法。
// recheck.py 2026-12-10 起把这类输出记成 null；早先的缓存里还留着（12-10 实测：「会上提到了上量。」被当成读法），所以这里再判一次。
export function isEcho(text, hint = '') {
  const k = evKey(text);
  if (!k) return true;
  if (k.includes('会上提到了')) return true;
  const h = evKey(String(hint).split(/[;；]/)[0] || '');
  return k.length <= h.length + 2;
}
const parseClockSec = (v) => {
  const m = String(v ?? '').trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?$/);
  return m ? (m[1] ? +m[1] * 3600 : 0) + +m[2] * 60 + +m[3] + +(m[4] || 0) / 1000 : null;
};

// ---------- 残留计数（新词包含旧词时不再误报） ----------
// 「俊明 → 谢俊明」改完后文本里仍有「俊明」，但每一个都在「谢俊明」里面，残留为 0。
export function residualCount(text, old, new_) {
  const n = countAll(text, old);
  if (!n) return 0;
  const k = countAll(new_, old);
  return k ? Math.max(0, n - k * countAll(text, new_)) : n;
}

// ---------- 说话人标签 ----------
// speakers --bind 改掉妙记逐字稿段首的展示名（Speaker 2 → 吕书鹏）。期望态要带上这一步，否则 verify 把它报成
// 期望态不一致（2026-12-09 重放）。只改段首的标签（名字后面紧跟时间戳），正文里的同名字符串不动。
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function renameSpeakerLabels(text, map) {
  let s = String(text ?? '');
  for (const [from, to] of Object.entries(map || {})) {
    if (!from || !to || from === to) continue;
    s = s.replace(new RegExp(`^${escapeRe(from)}(?=\\s*\\d{2}:\\d{2}:\\d{2})`, 'gm'), () => to);
  }
  return s;
}
// 留底与实况的标签对照：按段位置比（词级替换不改段数）。飞书的 speaker_id 在绑定后会整体换掉，名单顺序也会变，
// 所以不能按 id 对照。同一段首标签在实况对应两个以上名字的，视为对不上，不改。
const HEAD_LINE = /^(.+?)\s\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?\s*$/;
const labelsOf = (text) => String(text ?? '').split(/\r?\n/).map((l) => { const m = HEAD_LINE.exec(l.trim()); return m ? m[1].trim() : null; }).filter((x) => x !== null);
export function speakerLabelMap(preText, liveText) {
  const a = labelsOf(preText), z = labelsOf(liveText);
  const map = {}, bad = new Set();
  if (!a.length || a.length !== z.length) return { map, conflicts: ['段数不一致，无法按位置对照'], sameCount: false };
  a.forEach((x, i) => { if (x === z[i]) return; if (map[x] && map[x] !== z[i]) bad.add(x); else map[x] = z[i]; });
  for (const x of bad) delete map[x];
  return { map, conflicts: [...bad], sameCount: true };
}

// ---------- 期望态 ----------
// 留底文本 + 已成功的操作 = 写完后各处应有的文本。isApplied(id, key) 回答「这条词级操作在该产物上算不算数」。
// ai = { summary, todos:[{todo_id,content}], docEdits:[{id,doc,old,new,allowMulti,ok}] } | null。
export function expectedState(texts, items, ai, isApplied = () => true) {
  const out = {};
  const subsFor = (key) => items
    .filter((it) => (it.targets || []).some((t) => t.key === key && t.plain > 0) && isApplied(it.id, key))
    .map((it) => [key === 'miaoji-transcript' ? (it.miaoji || it.old) : it.old, it.new]);
  const subAll = (s, subs) => subs.reduce((acc, [a, b]) => (a ? acc.split(a).join(b) : acc), s);
  for (const t of texts) {
    const subs = subsFor(t.key);
    if (t.key.endsWith('-doc')) {
      let xml = subAll(t.text, subs); // 与 docs +update str_replace 一致：在 XML 上全局替换
      for (const d of (ai?.docEdits || [])) if (d.doc === t.key && d.ok !== false) xml = d.allowMulti ? xml.split(d.old).join(d.new) : xml.replace(d.old, () => d.new);
      out[t.key] = { kind: 'docx', text: stripTags(xml) };
    } else if (t.key === 'miaoji-transcript') out[t.key] = { kind: 'miaoji', text: subAll(t.text, subs) };
    else if (t.key === 'summary') out[t.key] = { kind: 'exact', text: ai?.summary != null ? ai.summary : subAll(t.text, subs) };
    else if (t.key === 'todo') {
      const override = new Map((ai?.todos || []).map((x) => [String(x.todo_id), x.content]));
      out[t.key] = { kind: 'todo', items: (t.items || []).map((x) => ({ todo_id: String(x.todo_id), content: override.has(String(x.todo_id)) ? override.get(String(x.todo_id)) : subAll(x.content, subs) })) };
    } else out[t.key] = { kind: 'exact', text: subAll(t.text, subs) };
  }
  return out;
}

// 比对一处产物：返回 null（一致）或差异说明
export function compareState(exp, live) {
  if (exp.kind === 'miaoji') {
    const a = normText(live, { timestamps: true }), b = normText(exp.text, { timestamps: true });
    const d = firstDiff(a, b);
    return d ? `期望态不一致（归一后 期望 ${d.lenB} / 实况 ${d.lenA} 字符；实况「${d.a}」期望「${d.b}」）` : null;
  }
  if (exp.kind === 'docx') {
    const a = stripWs(live), b = stripWs(exp.text);
    const d = firstDiff(a, b);
    return d ? `期望态不一致（去空白后 期望 ${d.lenB} / 实况 ${d.lenA} 字符；实况「${d.a}」期望「${d.b}」）` : null;
  }
  if (exp.kind === 'todo') {
    const liveMap = new Map((live.items || []).map((x) => [String(x.todo_id), x.content]));
    const bad = exp.items.filter((x) => String(liveMap.get(x.todo_id) ?? '').trim() !== String(x.content).trim()).map((x) => x.todo_id);
    const extra = (live.items || []).filter((x) => !exp.items.some((e) => e.todo_id === String(x.todo_id))).map((x) => String(x.todo_id));
    return bad.length || extra.length ? `待办不一致 ${bad.length} 条${bad.length ? `（${bad.join('、')}）` : ''}${extra.length ? `；实况多出 ${extra.join('、')}` : ''}` : null;
  }
  return String(live).trim() === String(exp.text).trim() ? null : '期望态不一致（全文比对）';
}

// ---------- apply 日志里的失败 ----------
export function mergeApplyLog(prev, next) {
  const out = { ...(prev || {}), ...(next || {}) };
  if (prev?.speakers && !next?.speakers) out.speakers = prev.speakers;
  return out;
}

// 完成态：只有可写产物逐字一致（无失败未补）且无只读章节/关键词残留，才叫飞书改完。
export function completionState({ mismatch = 0, bad = 0, aiBad = 0, pendingTodo = 0, summaryMatch = true, readonlyResidual = 0 } = {}) {
  const failedCount = mismatch + bad + aiBad + pendingTodo + (summaryMatch ? 0 : 1);
  const parts = [];
  if (readonlyResidual) parts.push(`只读产物（章节/关键词）残留 ${readonlyResidual} 处`);
  if (failedCount) parts.push(`校验未过 ${failedCount} 项`);
  return { complete: !failedCount && !readonlyResidual, failedCount, readonlyResidual, status: !failedCount && !readonlyResidual ? 'COMPLETE' : `INCOMPLETE（${parts.join('；')}）` };
}

export function failuresOf(log) {
  const out = { miaoji: [], miaojiUnknown: false, docx: [], ai: [] };
  if (!log) return out;
  const w = log.miaojiWords;
  if (w) {
    const a = parseWordReplaceMessage(w.message);
    const b = w.retry ? parseWordReplaceMessage(w.retry.message) : null;
    if (w.retry && !w.retry.message) out.miaojiUnknown = true; // 去空格重试没有返回消息：按未成功处理
    const ok = new Set([...(a?.succeeded || []), ...(b?.succeeded || [])]);
    for (const f of [...(a?.failed || []), ...(b?.failed || [])]) if (!ok.has(f)) out.miaoji.push(f);
    if (!a && !w.message) out.miaojiUnknown = true;
  }
  for (const d of log.docx || []) if (d.ok === false) out.docx.push(d);
  for (const d of log.aiEdits?.docEdits || []) if (d.ok === false) out.ai.push(d);
  return out;
}

// ---------- docx 文本节点 ----------
// 按块级元素切出纯文本（行内标签 span / cite / b 的文字并入所在块，<br/> 记为换行）。
// 给 ai-edits.json 的 old 取「docx 里的原文」用；块内文字与 stripTags 的结果一致。
const BLOCK_TAG = /^(p|h[1-6]|li|blockquote|quote|callout|code|title|grid|table|todo|checkbox)$/;
export function docxNodes(xml) {
  const nodes = [];
  let cur = null;
  const re = /<([^>]+)>/g;
  let last = 0;
  let m;
  const addText = (s) => { if (cur && s) cur.text += unescapeXml(s); };
  while ((m = re.exec(xml))) {
    addText(xml.slice(last, m.index));
    last = m.index + m[0].length;
    const tok = m[1];
    const close = tok.startsWith('/');
    const name = (close ? tok.slice(1) : tok).trim().split(/[\s/]/)[0].toLowerCase();
    if (name === 'br') { if (cur) cur.text += '\n'; continue; }
    if (close) { if (cur && cur.tag === name) { nodes.push(cur); cur = null; } continue; }
    if (BLOCK_TAG.test(name)) { if (cur) nodes.push(cur); cur = { tag: name, text: '' }; }
  }
  addText(xml.slice(last));
  if (cur) nodes.push(cur);
  return nodes.filter((n) => n.text.trim()).map((n, i) => ({ i, tag: n.tag, text: n.text.trim() }));
}

// ---------- 定位 ----------
// 每次出现的段落号与位置；pad 字窗口
export function locateAll(paras, needle) {
  const out = [];
  if (!needle) return out;
  paras.forEach((p, i) => { for (let at = p.text.indexOf(needle); at >= 0; at = p.text.indexOf(needle, at + needle.length)) out.push({ i, at }); });
  return out;
}
export const windowOf = (s, at, len, pad) => s.slice(Math.max(0, at - pad), at + len + pad).replace(/\s+/g, ' ');
export const parseIds = (v) => String(v ?? '').split(/[,，;；\s]+/).map((x) => x.trim()).filter(Boolean);
