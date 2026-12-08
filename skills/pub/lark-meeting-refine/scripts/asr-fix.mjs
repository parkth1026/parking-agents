#!/usr/bin/env node
// lark-meeting-refine 模式 B「转写纠错」的机械部分。语义判断（证据分级、改不改）由 Agent 按
// references/fix-asr.md 执行；本脚本只做可机械化的部分，除 apply 外全部只读。
//
// 用法（node + lark-cli，用户身份已认证；--out 目录须存在或可创建）:
//   node asr-fix.mjs fetch  --minutes <妙记URL|token> [--out <dir>] [--audio]
//                            [--minutes-doc <docx> --transcript-doc <docx>]   只读：拉全部产物并留底
//   node asr-fix.mjs scan   --dir <dir> [--env <域文件>]                        只读：按词表与启发式列候选
//   node asr-fix.mjs align  --dir <dir> --second <second-opinion.json> [--min 2] 只读：逐字稿 × 第二意见逐段差异
//   node asr-fix.mjs clips  --dir <dir> --at "HH:MM:SS[@术语];HH:MM:SS[@术语]" [--pre 8] [--post 4] 只读：生成短片段复核清单
//   node asr-fix.mjs plan   --dir <dir> --spec <replacements.json> [--env <域文件>] 只读：校验替换清单并生成写回计划
//   node asr-fix.mjs payload --dir <dir> [--spec <replacements.json>]          只读：预览妙记总结/待办/章节的写回载荷（产物包快照）
//   node asr-fix.mjs apply  --dir <dir> [--spec <replacements.json>] [--yes]    写：默认只打印，--yes 才写飞书
//   node asr-fix.mjs verify --dir <dir> [--spec <replacements.json>]            只读：回读各处产物并校验
//   node asr-fix.mjs speakers (--dir <dir> | --minutes <URL|token>)             只读：列出妙记说话人（免疫 MSYS 路径转换）
//                            [--bind "Speaker 1=ou_xxx;Speaker 2=ou_yyy" [--yes]]  写：绑定说话人，默认干跑，--yes 才写飞书
//
// 替换清单 replacements.json：[{"id","old","new","grade":"A|B|C","why"}]，时间戳等说明字段原样带入对照表。
// 域文件（词表/名册，可选）：--env > $SKILL_ENV（目录→<目录>/lark-meeting-refine.json；文件→该文件）
//   > ~/.config/parking-agents/lark-meeting-refine.json；格式见 references/fix-asr.md。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

// ---------- 参数 ----------
const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const m = process.argv[i].match(/^--([\w-]+)(?:=(.*))?$/);
  if (!m) continue;
  const next = process.argv[i + 1];
  args[m[1]] = m[2] !== undefined ? m[2] : (next !== undefined && !next.startsWith('--') ? process.argv[++i] : true);
}
const CMD = process.argv[2];
const AS = typeof args.as === 'string' ? args.as : 'user';
const HELP = '用法见文件头：fetch | scan | align | clips | plan | payload | apply | verify | speakers';
if (!['fetch', 'scan', 'align', 'clips', 'plan', 'payload', 'apply', 'verify', 'speakers'].includes(CMD)) { console.error(HELP); process.exit(2); }
const die = (msg, code = 2) => { console.error(msg); process.exit(code); };
const need = (v, msg) => { if (!v || v === true) die(msg); return v; };

// ---------- lark-cli 封装 ----------
// Windows 上 lark-cli 是 .cmd shim：经 shell 传中文/特殊字符易被转义，且 .cmd 不能无 shell 直接 spawn。
// 优先解析全局 npm 包入口用 node 直调（参数数组原样传递）；找不到则回退 PATH 上的 lark-cli。
let cliEntry;
function resolveCli() {
  if (cliEntry !== undefined) return cliEntry;
  cliEntry = null;
  try {
    const root = execFileSync('npm root -g', { encoding: 'utf8', shell: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const entry = path.join(root, '@larksuite', 'cli', 'scripts', 'run.js');
    if (fs.existsSync(entry)) cliEntry = entry;
  } catch { /* 回退 PATH */ }
  return cliEntry;
}
function lark(argv, { cwd = process.cwd() } = {}) {
  const entry = resolveCli();
  const full = [...argv, '--as', AS];
  const opts = { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] };
  let raw = '';
  try {
    raw = entry ? execFileSync(process.execPath, [entry, ...full], opts) : execFileSync('lark-cli', full, opts);
  } catch (e) {
    raw = `${e.stdout || ''}${e.stderr || ''}`;
    const start = raw.indexOf('{');
    if (start >= 0) {
      try { return JSON.parse(raw.slice(start)); } catch { /* 非 JSON，落到抛错 */ }
    }
    throw new Error(`lark-cli 失败(${e.code || e.status || '?'}): ${argv.join(' ')}\n${raw.slice(0, 400)}`);
  }
  const start = raw.indexOf('{');
  if (start < 0) throw new Error(`lark-cli 输出无 JSON: ${argv.join(' ')}\n${raw.slice(0, 300)}`);
  return JSON.parse(raw.slice(start));
}
// 只接受 cwd 内路径的参数（--output / --output-dir / @file）：一律在目标目录内执行并传相对路径。
function larkIn(dir, argv) { return lark(argv, { cwd: dir }); }

// ---------- 通用工具 ----------
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const writeText = (p, s) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s, 'utf8'); };
const writeJson = (p, o) => writeText(p, `${JSON.stringify(o, null, 1)}\n`);
const unescapeXml = (s) => s.replace(/&#xA;|&#10;/g, '\n').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const stripTags = (s) => unescapeXml(s.replace(/<br\s*\/>/g, '\n').replace(/<[^>]+>/g, ''));
const countAll = (s, needle) => needle ? s.split(needle).length - 1 : 0;
const contextOf = (s, at, len, pad = 14) => s.slice(Math.max(0, at - pad), at + len + pad).replace(/\s+/g, ' ');
const contextsOf = (s, needle, max = 3) => {
  const out = []; let i = -1;
  while (out.length < max && (i = s.indexOf(needle, i + 1)) >= 0) out.push(contextOf(s, i, needle.length));
  return out;
};
const minuteToken = (v) => (String(v).match(/\/minutes\/([a-z0-9]{24})/) || String(v).match(/\b([a-z0-9]{24})\b/) || [])[1];
const docToken = (v) => (String(v).match(/[A-Za-z0-9]{20,}/) || [])[1];
const applySubs = (s, subs) => subs.reduce((acc, [a, b]) => (a ? acc.split(a).join(b) : acc), s);

function loadEnv(explicit) {
  const candidates = [];
  if (explicit && explicit !== true) candidates.push(path.resolve(explicit));
  else if (process.env.SKILL_ENV) {
    candidates.push(fs.statSync(process.env.SKILL_ENV).isDirectory() ? path.join(process.env.SKILL_ENV, 'lark-meeting-refine.json') : process.env.SKILL_ENV);
  }
  candidates.push(path.join(os.homedir(), '.config', 'parking-agents', 'lark-meeting-refine.json'));
  const file = candidates.find((p) => fs.existsSync(p));
  const env = file ? readJson(file) : {};
  env.glossary = Array.isArray(env.glossary) ? env.glossary : [];
  env.roster = Array.isArray(env.roster) ? env.roster : [];
  return { file, env };
}

// ---------- 产物包读写 ----------
// 妙记导出的 transcript.txt 开头有几行页眉（时间、时长、Keywords），页眉里的关键词是另一份只读产物，单独计。
function splitTranscript(raw) {
  const m = raw.match(/^(.+?)\s(\d{2}):(\d{2}):(\d{2})(?:\.(\d{3}))?\s*$/m);
  const cut = m ? m.index : 0;
  const header = raw.slice(0, cut);
  const kw = (header.match(/^Keywords:\s*(.*)$/m) || [])[1] || '';
  return { body: raw.slice(cut), keywords: kw.split(/[、,，]/).map((s) => s.trim()).filter(Boolean) };
}
function loadBundle(dir) {
  const manifest = readJson(path.join(dir, 'manifest.json'));
  const artifacts = fs.existsSync(path.join(dir, 'miaoji-artifacts.json')) ? readJson(path.join(dir, 'miaoji-artifacts.json')).data.minutes[0].artifacts : null;
  const raw = fs.existsSync(path.join(dir, 'miaoji-transcript.txt')) ? fs.readFileSync(path.join(dir, 'miaoji-transcript.txt'), 'utf8') : '';
  const { body, keywords } = splitTranscript(raw);
  return {
    dir, manifest, artifacts, keywords,
    miaojiText: body,
    transcriptXml: fs.existsSync(path.join(dir, 'transcript-doc.json')) ? readJson(path.join(dir, 'transcript-doc.json')).data.document.content : '',
    minutesXml: fs.existsSync(path.join(dir, 'minutes-doc.json')) ? readJson(path.join(dir, 'minutes-doc.json')).data.document.content : '',
  };
}
// 同一处错字会出现在多处产物：这里统一列出各处文本，替换计划与回读校验都按它逐处核对。
function textsOf(b) {
  const todos = (b.artifacts?.todos || []).map((x) => x.content || '').join('\n');
  const chapters = (b.artifacts?.chapters || []).map((c) => `${c.title || ''}\n${c.summary_content || ''}`).join('\n');
  const kw = [...(b.keywords || []), ...((b.artifacts?.keywords || []).map((k) => (typeof k === 'string' ? k : k.keyword || '')))].join('\n');
  return [
    { key: 'miaoji-transcript', label: '妙记逐字稿', text: b.miaojiText, plain: b.miaojiText },
    { key: 'summary', label: '妙记总结', text: b.artifacts?.summary || '', plain: b.artifacts?.summary || '' },
    { key: 'todo', label: '妙记待办', text: todos, plain: todos },
    { key: 'chapter', label: '妙记章节（只读）', text: chapters, plain: chapters },
    { key: 'keyword', label: '妙记关键词（只读）', text: kw, plain: kw },
    { key: 'transcript-doc', label: '文字记录 docx', text: b.transcriptXml, plain: stripTags(b.transcriptXml) },
    { key: 'minutes-doc', label: '智能纪要 docx', text: b.minutesXml, plain: stripTags(b.minutesXml) },
  ];
}
const TEXT_KEYS = ['miaoji-transcript', 'summary', 'todo', 'chapter', 'keyword', 'transcript-doc', 'minutes-doc'];
const READONLY_KEYS = ['chapter', 'keyword'];

// ---------- fetch：取数并留底（只读） ----------
function mediaDownload(dir, kind, token) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lmr-media-'));
  try {
    const base = kind === 'whiteboard' ? `whiteboard-${token}` : token;
    larkIn(tmp, ['docs', '+media-download', ...(kind === 'whiteboard' ? ['--type', 'whiteboard'] : []), '--token', token, '--output', base]);
    const produced = fs.readdirSync(tmp).map((f) => path.join(tmp, f));
    if (!produced.length) throw new Error('下载后临时目录为空');
    const buf = fs.readFileSync(produced[0]);
    // 按魔数定扩展名：白板缩略图常以 JPEG 返回却按 .png 命名
    const magic = buf.subarray(0, 4).toString('hex');
    const ext = magic.startsWith('ffd8ff') ? '.jpg' : magic === '89504e47' ? '.png' : path.extname(produced[0]) || '.bin';
    const dst = path.join(dir, `${base}${ext}`);
    fs.writeFileSync(dst, buf);
    return { kind, token, file: path.basename(dst), bytes: buf.length };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
function cmdFetch() {
  const token = minuteToken(need(args.minutes, '需要 --minutes <妙记URL|token>'));
  const dir = path.resolve(args.out && args.out !== true ? args.out : path.join('fix-asr', token));
  fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(path.join(dir, 'manifest.json'))) die(`${dir} 已有产物包（留底不可变）；换 --out 或先移走旧包`, 1);
  const media = [];
  const warnings = [];
  let minutesDoc = args['minutes-doc'] && args['minutes-doc'] !== true ? docToken(args['minutes-doc']) : null;
  let transcriptDoc = args['transcript-doc'] && args['transcript-doc'] !== true ? docToken(args['transcript-doc']) : null;

  const base = lark(['minutes', '+detail', '--minute-tokens', token]);
  const m0 = base.data.minutes[0];
  if (!minutesDoc || !transcriptDoc) {
    if (!m0.note_id) die('妙记未关联智能纪要：请显式传 --minutes-doc 与 --transcript-doc', 1);
    const note = lark(['note', '+detail', '--note-id', String(m0.note_id), '--format', 'json']);
    minutesDoc = minutesDoc || note.data.note.note_doc_token;
    transcriptDoc = transcriptDoc || note.data.note.verbatim_doc_token;
  }
  if (!minutesDoc || !transcriptDoc) die('解析不出两份 docx token', 1);

  for (const [key, tok] of [['minutes-doc', minutesDoc], ['transcript-doc', transcriptDoc]]) {
    writeJson(path.join(dir, `${key}.json`), lark(['docs', '+fetch', '--doc', tok, '--detail', 'full']));
    writeText(path.join(dir, `${key}.md`), lark(['docs', '+fetch', '--doc', tok, '--doc-format', 'markdown']).data.document.content);
  }
  writeJson(path.join(dir, 'miaoji-artifacts.json'), lark(['minutes', '+detail', '--minute-tokens', token, '--summary', '--todo', '--chapter', '--keyword']));

  larkIn(dir, ['minutes', '+detail', '--minute-tokens', token, '--transcript', '--output-dir', '.']);
  const tdir = fs.readdirSync(dir).find((f) => f.startsWith('artifact-'));
  if (!tdir) die('未找到妙记逐字稿产物目录', 1);
  fs.renameSync(path.join(dir, tdir, 'transcript.txt'), path.join(dir, 'miaoji-transcript.txt'));
  fs.rmSync(path.join(dir, tdir), { recursive: true, force: true });

  const doc = (key) => readJson(path.join(dir, `${key}.json`)).data.document;
  const b = { manifest: { media: [] }, transcriptXml: doc('transcript-doc').content, minutesXml: doc('minutes-doc').content };
  fs.mkdirSync(path.join(dir, 'media'), { recursive: true });
  const seen = new Set();
  for (const xml of [b.minutesXml, b.transcriptXml]) {
    const items = [
      ...[...xml.matchAll(/<img\s[^>]*\bsrc="([^"]+)"/g)].map((m) => ({ kind: 'img', token: m[1] })),
      ...[...xml.matchAll(/<whiteboard\s[^>]*\btoken="([^"]+)"/g)].map((m) => ({ kind: 'whiteboard', token: m[1] })),
    ];
    for (const it of items) {
      if (seen.has(it.token)) continue; // 幂等
      seen.add(it.token);
      try { media.push({ ...mediaDownload(path.join(dir, 'media'), it.kind, it.token), ok: true }); } catch (e) { media.push({ ...it, ok: false }); warnings.push(`${it.kind} ${it.token} 下载失败：${String(e.message).slice(0, 120)}`); }
    }
  }
  let audio = null;
  if (args.audio) {
    try {
      // 以「调用后目录里新增的文件」定位音频，不依赖返回体字段名
      const before = new Set(fs.readdirSync(dir));
      larkIn(dir, ['minutes', '+download', '--minute-tokens', token, '--output-dir', '.']);
      const fresh = fs.readdirSync(dir).filter((f) => !before.has(f) && fs.statSync(path.join(dir, f)).isFile());
      if (!fresh.length) throw new Error('调用后目录无新增文件');
      fs.mkdirSync(path.join(dir, 'audio'), { recursive: true });
      audio = fresh.map((f) => {
        const dst = path.join(dir, 'audio', f);
        fs.renameSync(path.join(dir, f), dst);
        return { file: path.relative(dir, dst).replace(/\\/g, '/'), bytes: fs.statSync(dst).size };
      });
    } catch (e) { warnings.push(`音频下载失败：${String(e.message).slice(0, 160)}`); }
  }
  writeJson(path.join(dir, 'manifest.json'), {
    minute_token: token, title: m0.title, note_id: m0.note_id || null,
    docs: { 'minutes-doc': minutesDoc, 'transcript-doc': transcriptDoc },
    revisions: { 'minutes-doc': doc('minutes-doc').revision_id, 'transcript-doc': doc('transcript-doc').revision_id },
    fetched_at: new Date().toISOString(), media, audio, warnings,
  });
  console.log(`留底: ${dir}`);
  console.log(`  妙记 ${token}（${m0.title}）/ 纪要 docx ${minutesDoc} / 文字记录 docx ${transcriptDoc}`);
  console.log(`  媒体 ${media.filter((m) => m.ok).length} 件${media.some((m) => !m.ok) ? `（${media.filter((m) => !m.ok).length} 件失败）` : ''}；音频 ${audio ? audio.map((a) => a.file).join('、') : '未下载'}`);
  for (const w of warnings) console.log(`  ⚠️ ${w}`);
  console.log('下一步：scan 列候选；媒体逐张看图（AI 白板与配图会把错字烙进图里）。');
}

// ---------- scan：按词表与启发式列候选（只读） ----------
function scanBundle(b, env) {
  const texts = textsOf(b);
  const hits = [];
  for (const g of env.glossary) {
    if (!g.wrong) continue;
    const where = texts.map((t) => ({ key: t.key, label: t.label, n: countAll(t.plain, g.wrong), ctx: contextsOf(t.plain, g.wrong, 2) })).filter((x) => x.n > 0);
    if (where.length) hits.push({ wrong: g.wrong, right: g.right || '', note: g.note || '', where });
  }
  const src = texts.find((t) => t.key === 'miaoji-transcript').plain.replace(/\d{2}:\d{2}:\d{2}(?:\.\d+)?/g, '');
  const tokens = new Map();
  for (const m of src.matchAll(/[A-Za-z][A-Za-z0-9.\-]*(?:\s[A-Za-z][A-Za-z0-9.\-]*)?|\d+(?:[.:]\d+)*%?/g)) {
    const k = m[0].trim();
    tokens.set(k, (tokens.get(k) || 0) + 1);
  }
  const speakers = new Map();
  for (const t of texts) for (const m of t.plain.matchAll(/说话人\s?(\d+)/g)) speakers.set(m[0].replace(/\s/, ' '), (speakers.get(m[0].replace(/\s/, ' ')) || 0) + 1);
  return { hits, tokens: [...tokens].sort((a, b) => b[1] - a[1]), speakers: [...speakers], roster: env.roster, media: b.manifest.media || [] };
}
function cmdScan() {
  const dir = path.resolve(need(args.dir, '需要 --dir <产物包目录>'));
  const { file, env } = loadEnv(args.env);
  const r = scanBundle(loadBundle(dir), env);
  const lines = [`# 候选扫描`, '', `- 产物包：\`${dir}\``, `- 词表：${file ? file : '未找到域文件（只有启发式，无词表命中）'}（${env.glossary.length} 条词 / ${env.roster.length} 人名册）`, ''];
  lines.push(`## 词表命中（${r.hits.length} 组）`, '');
  if (!r.hits.length) lines.push('无。');
  for (const h of r.hits) {
    lines.push(`- **${h.wrong} → ${h.right || '?'}**${h.note ? `（${h.note}）` : ''}`);
    for (const w of h.where) lines.push(`  - ${w.label} ×${w.n}：${w.ctx.map((c) => `「${c}」`).join(' ')}`);
  }
  lines.push('', `## 逐字稿外文/数字 token（${r.tokens.length} 个，需逐个确认拼写）`, '', r.tokens.map(([k, n]) => `\`${k}\`×${n}`).join('、') || '无。');
  lines.push('', `## 说话人标签`, '', r.speakers.length ? r.speakers.map(([k, n]) => `${k} ×${n}`).join('、') + (r.roster.length ? `；名册：${r.roster.join('、')}` : '；无名册') : '无「说话人 N」残留。');
  lines.push('', `## 派生媒体（逐张看图，图内错字无法用文本替换修复）`, '', r.media.length ? r.media.map((m) => `- ${m.kind} \`${m.token}\` → ${m.ok ? `media/${m.file}` : '下载失败'}`).join('\n') : '无。');
  writeText(path.join(dir, 'candidates.md'), `${lines.join('\n')}\n`);
  console.log(lines.join('\n'));
}

// ---------- align：逐字稿 × 第二意见（只读） ----------
// 第二意见 JSON：{ offset, segments:[{ start, end, text, words:[{ w, s, e, p }] }] }
const HEAD_RE = /^(.+?)\s(\d{2}):(\d{2}):(\d{2})(?:\.(\d{3}))?\s*$/;
function parseFeishuTranscript(text) {
  const lines = text.split('\n'); const paras = []; let i = 0;
  while (i < lines.length) {
    const m = HEAD_RE.exec(lines[i].trim());
    if (m) {
      paras.push({ speaker: m[1], start: +m[2] * 3600 + +m[3] * 60 + +m[4] + +(m[5] || 0) / 1000, text: (lines[i + 1] || '').trim() });
      i += 2;
    } else i++;
  }
  return paras;
}
const PUNCT_RE = /[\s，。、？！,.?!;；:：“”"'‘’（）()《》〈〉【】[\]—\-…·~～/|\\<>]/;
function normMap(s) {
  let out = ''; const idx = [];
  for (let i = 0; i < s.length; i++) { const ch = s[i]; if (PUNCT_RE.test(ch)) continue; out += ch.toLowerCase(); idx.push(i); }
  return { out, idx };
}
const ts = (x) => { const s = Math.floor(x); return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
function diffSpans(a, b) {
  // 字符级差异（Myers 简化：LCS 动态规划，段落文本 ≤ 数百字符）
  const n = a.length, m = b.length;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const ops = []; let i = 0, j = 0, ra = 0, rb = 0;
  const flush = () => { if (ra < i || rb < j) ops.push({ a: a.slice(ra, i), b: b.slice(rb, j), ai: ra, bi: rb }); ra = i; rb = j; };
  while (i < n && j < m) { if (a[i] === b[j]) { flush(); i++; j++; ra = i; rb = j; } else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++; }
  flush();
  return ops;
}
// 含外文/数字的差异扩成整词（最小字符编辑会把 isec→isaac 拆成 is|e|c→aa，不便阅读）
const LATIN = /[a-z0-9]/;
function expandTokens(s, A, B) {
  if (!LATIN.test(s.a) && !LATIN.test(s.b)) return s;
  let ai = s.ai, ae = s.ai + s.a.length, bi = s.bi, be = s.bi + s.b.length;
  while (ai > 0 && LATIN.test(A.out[ai - 1])) ai--;
  while (ae < A.out.length && LATIN.test(A.out[ae])) ae++;
  while (bi > 0 && LATIN.test(B.out[bi - 1])) bi--;
  while (be < B.out.length && LATIN.test(B.out[be])) be++;
  return { ...s, ai, bi, a: A.out.slice(ai, ae), b: B.out.slice(bi, be) };
}
// 段落 × 第二意见：按词级时间戳开窗。第二意见的分句最长 30 秒，不按飞书段落切，整句粒度对不齐；
// 词很短，窗口边界误差只有 1–2 秒。贴着段落首尾的差异多是边界溢出，标 edge，不进内容候选。
function alignBundle(b, second, minLen) {
  const paras = parseFeishuTranscript(b.miaojiText);
  const off = +second.offset || 0;
  // 词级键兼容两种写法：{w,s,e,p}（extras/asr-python 输出）与 {word,start,end,probability}；无词级时退到分句
  const segs = (second.segments || []).map((s) => ({
    text: s.text || '', start: +(s.start ?? s.s ?? 0) + off,
    words: (s.words || []).map((w) => ({ w: w.w ?? w.word ?? '', s: +(w.start ?? w.s ?? 0) + off })),
  }));
  const hasWords = segs.some((s) => s.words.length);
  const tokens = hasWords ? segs.flatMap((s) => s.words) : segs.map((s) => ({ w: s.text, s: s.start }));
  const PAD = 1.5;
  return paras.map((p, i) => {
    const a = p.start - PAD, z = (paras[i + 1] ? paras[i + 1].start : Infinity) - PAD;
    const ww = tokens.filter((w) => w.s >= a && w.s < z);
    const raw = ww.map((w) => w.w).join('');
    const timeAt = [];
    ww.forEach((w) => { for (let k = 0; k < w.w.length; k++) timeAt.push(w.s); });
    const A = normMap(p.text), B = normMap(raw);
    const spans = diffSpans(A.out, B.out).map((s) => expandTokens(s, A, B)).filter((s) => s.a.length >= minLen || s.b.length >= minLen).map((s) => ({
      at: timeAt[Math.min(s.ai, Math.max(0, timeAt.length - 1))] ?? p.start, a: s.a, b: s.b,
      edge: s.a.length === 0 ? (s.ai === 0 || s.ai === A.out.length) : (s.b.length === 0 && (s.ai === 0 || s.ai + s.a.length === A.out.length)),
      ctx: A.out.slice(Math.max(0, s.ai - 6), s.ai), ctxAfter: A.out.slice(s.ai + s.a.length, s.ai + s.a.length + 6),
    }));
    return { i, speaker: p.speaker, start: p.start, feishu: p.text, second: raw, spans, n: ww.length, secondStart: ww[0]?.s, secondEnd: ww[ww.length - 1]?.s };
  });
}
// 内容差异候选：非边界，且任一侧含外文/数字，或单侧 ≥ 4 字。语气词、分句差异不进这一节。
const isContent = (s) => !s.edge && (/[A-Za-z0-9]/.test(s.a + s.b) || s.a.length >= 4 || s.b.length >= 4);
function cmdAlign() {
  const dir = path.resolve(need(args.dir, '需要 --dir <产物包目录>'));
  const secondPath = path.resolve(need(args.second, '需要 --second <second-opinion.json>'));
  const minLen = +(args.min || 2);
  const rows = alignBundle(loadBundle(dir), readJson(secondPath), minLen);
  const content = rows.flatMap((r) => r.spans.filter(isContent).map((s) => ({ ...s, i: r.i, speaker: r.speaker })));
  const lines = [`# 逐字稿 × 第二意见`, '', `- 第二意见：\`${secondPath}\`；段落数 ${rows.length}；有差异段落 ${rows.filter((r) => r.spans.length).length}；无第二意见词的段落 ${rows.filter((r) => !r.n).length}；最小差异长度 ${minLen}`, '',
    `## 内容差异候选（${content.length} 处：非边界，且任一侧含外文/数字或单侧 ≥ 4 字）`, '',
    '全量差异多为语气词与分句差异，只读这一节；可疑处再做短片段复核（references/asr-second-opinion.md）。', ''];
  if (!content.length) lines.push('无。');
  for (const s of content) lines.push(`- ${ts(s.at)} P${s.i} ${s.speaker}：飞书〔${s.ctx}｜${s.a}｜${s.ctxAfter}〕→ 第二意见〔${s.b}〕`);
  lines.push('', '## 逐段全量差异（标「边界」的是窗口首尾溢出）', '');
  rows.forEach((r) => {
    lines.push(`## P${r.i} ${r.speaker} ${ts(r.start)}　第二意见 ${r.n ? `${ts(r.secondStart)}–${ts(r.secondEnd)}（${r.n} 词）` : '无对应词'}`);
    lines.push(`- 飞书：${r.feishu}`);
    if (r.spans.length) {
      lines.push(`- 第二意见：${r.second}`);
      for (const s of r.spans) lines.push(`  - ${ts(s.at)}${s.edge ? '［边界］' : ''} 飞书〔${s.a}〕→ 第二意见〔${s.b}〕　上下文：${s.ctx}｜…｜${s.ctxAfter}`);
    }
  });
  writeText(path.join(dir, 'align.md'), `${lines.join('\n')}\n`);
  console.log(`align: ${rows.length} 段，有差异 ${rows.filter((r) => r.spans.length).length} 段，内容差异候选 ${content.length} 处 → ${path.join(dir, 'align.md')}`);
}

// ---------- clips：按时间点生成短片段清单（只读；供 extras/asr-python/recheck.py 用） ----------
function parseClock(v) {
  const m = String(v).trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?$/);
  if (!m) die(`时间格式须为 HH:MM:SS 或 MM:SS：${v}`);
  return (m[1] ? +m[1] * 3600 : 0) + +m[2] * 60 + +m[3] + +(m[4] || 0) / 1000;
}
function cmdClips() {
  const dir = path.resolve(need(args.dir, '需要 --dir <产物包目录>'));
  const paras = parseFeishuTranscript(loadBundle(dir).miaojiText);
  const pre = +(args.pre || 8), post = +(args.post || 4);
  // 条目用「;」分隔（术语提示里可能含逗号）
  const list = String(need(args.at, '需要 --at HH:MM:SS[@术语];HH:MM:SS[@术语]')).split(';').map((s) => s.trim()).filter(Boolean);
  const clips = list.map((item, k) => {
    const [clock, hint = ''] = item.split('@');
    const t = parseClock(clock);
    let i = paras.findIndex((p, j) => t >= p.start && (j + 1 >= paras.length || t < paras[j + 1].start));
    if (i < 0) i = 0;
    const p = paras[i];
    const next = paras[i + 1] ? paras[i + 1].start : p.start + 60;
    const start = Math.max(0, Math.max(p.start, t - pre)); // 最多向前 pre 秒，且不出本段
    const end = Math.max(t + 6, Math.min(next + post, t + 40));
    return { id: `C${String(k + 1).padStart(2, '0')}`, start: +start.toFixed(2), end: +end.toFixed(2), feishu: p.text, hint, note: `P${i} ${p.speaker} ${ts(p.start)}` };
  });
  const out = path.join(dir, args.out && args.out !== true ? args.out : 'clips.json');
  writeJson(out, clips);
  console.log(`clips ${clips.length} 条 → ${out}`);
  for (const c of clips) console.log(`  ${c.id} ${ts(c.start)}–${ts(c.end)} ${c.note}${c.hint ? ` @${c.hint}` : ''}`);
  console.log('下一步：extras/asr-python/recheck.py（命令见 references/asr-second-opinion.md）。');
}

// ---------- plan：校验替换清单并生成写回计划（只读） ----------
function loadSpec() {
  const p = path.resolve(need(args.spec, '需要 --spec <replacements.json>'));
  const spec = readJson(p);
  if (!Array.isArray(spec) || !spec.length) die('替换清单须为非空数组');
  spec.forEach((it, k) => {
    if (typeof it.old !== 'string' || typeof it.new !== 'string' || !it.old) die(`第 ${k + 1} 条缺少 old/new`);
    if (it.old === it.new) die(`第 ${k + 1} 条 old 与 new 相同`);
  });
  return { path: p, spec };
}
function planBundle(b, spec) {
  const texts = textsOf(b);
  const items = spec.map((it) => {
    // 默认在各处产物都找；targets:[key…] 可限定只改某几处
    const allow = Array.isArray(it.targets) ? it.targets : null;
    const targets = texts.filter((t) => !allow || allow.includes(t.key)).map((t) => ({ key: t.key, label: t.label, raw: countAll(t.text, it.old), plain: countAll(t.plain, it.old), ctx: contextsOf(t.plain, it.old, 2) })).filter((x) => x.plain > 0 || x.raw > 0);
    targets.forEach((x) => { if (x.key.endsWith('-doc') && x.raw < x.plain) x.split = true; }); // 模式跨标签：行内替换够不着
    const writable = targets.filter((x) => !READONLY_KEYS.includes(x.key));
    const status = !targets.length ? 'STALE' : !writable.length ? 'READONLY' : writable.some((x) => !x.split) ? 'OK' : 'SPLIT';
    return { ...it, targets, status };
  });
  const chain = [];
  for (const a of items) for (const c of items) {
    if (a === c) continue;
    if (a.new.includes(c.old)) chain.push(`${c.id} 的 old 出现在 ${a.id} 的 new 里：${a.id} 须排在 ${c.id} 之后`);
  }
  // 长模式先改：短词是长模式的一部分时，先改短词会让长模式失配
  const overlap = [];
  for (const a of items) for (const c of items) if (a !== c && a.old.length > c.old.length && a.old.includes(c.old)) overlap.push(`${c.id}「${c.old}」是 ${a.id} 的 old 的一部分`);
  return { items, chain, overlap };
}
// 写回顺序：长模式先于它包含的短模式；某条的 new 含另一条的 old 时，另一条先改（否则刚写入的新词会被再替换一次）。
// 拓扑排序，长度降序做平局规则；出现环时退回长度序。
function before(x, y) {
  if (x === y || x.old === y.old) return false;
  return x.old.includes(y.old) || y.new.includes(x.old);
}
function orderItems(items) {
  const remaining = [...items].sort((a, b) => b.old.length - a.old.length);
  const out = [];
  while (remaining.length) {
    const k = remaining.findIndex((y) => !remaining.some((x) => before(x, y)));
    if (k < 0) { out.push(...remaining); break; }
    out.push(remaining.splice(k, 1)[0]);
  }
  return out;
}
const tableOf = (items) => items.map((it) => `${it.id}\t${it.status}\t${it.targets.map((t) => `${t.key}×${t.raw}${t.split ? '(跨标签)' : ''}`).join(' ') || '-'}\t${it.old} → ${it.new}`).join('\n');
function cmdPlan() {
  const dir = path.resolve(need(args.dir, '需要 --dir <产物包目录>'));
  const { path: specPath, spec } = loadSpec();
  const bundle = loadBundle(dir);
  const { items, chain, overlap } = planBundle(bundle, spec);
  const n = (key) => items.filter((it) => it.targets.some((t) => t.key === key && t.raw > 0)).length;
  const plan = {
    generated_at: new Date().toISOString(), spec: path.relative(dir, specPath).replace(/\\/g, '/'), specItems: spec,
    counts: Object.fromEntries(TEXT_KEYS.map((k) => [k, n(k)])),
    stale: items.filter((it) => it.status === 'STALE').map((it) => it.id), split: items.filter((it) => it.status === 'SPLIT').map((it) => it.id), readonly: items.filter((it) => it.status === 'READONLY').map((it) => it.id), chain, overlap,
  };
  writeJson(path.join(dir, 'plan.json'), plan);
  const lines = ['# 修正对照表（待 Agent 补时间戳与上下文）', '', '| # | 等级 | 原转写 | 修正 | 出现处 | 依据 |', '| --- | --- | --- | --- | --- | --- |'];
  for (const it of items) lines.push(`| ${it.id} | ${it.grade || ''} | ${it.old} | ${it.new} | ${it.targets.map((t) => `${t.label}×${t.plain}`).join('，') || '（无，未采用）'} | ${[it.ts, it.why].filter(Boolean).join('：')} |`);
  lines.push('', chain.length ? `## 顺序约束\n\n${chain.map((c) => `- ${c}`).join('\n')}` : '');
  writeText(path.join(dir, '对照表.md'), `${lines.join('\n')}\n`);
  console.log(tableOf(items));
  console.log(`\n出现处计数：${Object.entries(plan.counts).map(([k, v]) => `${k}=${v}`).join(' ')}`);
  console.log(`条目 ${items.length}：OK ${items.filter((i) => i.status === 'OK').length} / STALE ${plan.stale.length}${plan.stale.length ? `（${plan.stale.join(',')}）` : ''} / SPLIT ${plan.split.length}${plan.split.length ? `（${plan.split.join(',')}，需 block 级编辑）` : ''} / 仅只读产物 ${plan.readonly.length}${plan.readonly.length ? `（${plan.readonly.join(',')}）` : ''}`);
  // 双端不对称（ASYM）告警：未限定 targets 的条目若仅命中妙记逐字稿或仅命中文字记录 docx，提示排查中英/中数空格差异（不动 plan.json 结构）
  const plainTr = stripTags(bundle.transcriptXml);
  const asym = [];
  for (let idx = 0; idx < items.length; idx++) {
    if (Array.isArray(spec[idx].targets) && spec[idx].targets.length) continue;
    const it = items[idx];
    const mHit = it.targets.some((t) => t.key === 'miaoji-transcript' && t.plain > 0);
    const dHit = it.targets.some((t) => t.key === 'transcript-doc' && t.plain > 0);
    if (mHit === dHit) continue;
    const alt = noSpaceVariant(it.old);
    const altHit = !dHit ? countAll(plainTr, alt) : countAll(bundle.miaojiText, alt);
    const tip = alt !== it.old && altHit > 0 ? `（去空格变体「${alt}」在缺失端命中 ×${altHit}，建议缩短 old 或配 miaoji 字段）` : '（请核查两端文本差异）';
    asym.push(`${it.id}「${it.old}」仅命中 ${mHit ? 'miaoji-transcript' : 'transcript-doc'}${tip}`);
  }
  if (asym.length) console.log(`⚠️ 双端不对称（ASYM，${asym.length} 条）：\n  ${asym.join('\n  ')}`);
  if (chain.length || overlap.length) console.log(`顺序约束：\n  ${[...chain, ...overlap].join('\n  ')}`);
  console.log(`\n计划: ${path.join(dir, 'plan.json')}；对照表骨架: ${path.join(dir, '对照表.md')}`);
  console.log('下一步：Agent 定稿清单（证据分级、时间戳、待确认项）→ apply --yes → verify。');
}

// ---------- apply：写回（--yes 才执行） ----------
const noSpaceVariant = (s) => s.replace(/([\u4e00-\u9fff])\s+(?=[A-Za-z0-9])|(?<=[A-Za-z0-9])\s+(?=[\u4e00-\u9fff])/g, '$1');
function buildAiEdits(artifacts, spec) {
  const subs = spec.map((it) => [it.old, it.new]);
  const summary = applySubs(artifacts.summary || '', subs);
  const todos = (artifacts.todos || []).filter((t) => applySubs(t.content || '', subs) !== (t.content || '')).map((t) => ({ operation: 'update', todo_id: String(t.todo_id), content: applySubs(t.content || '', subs), is_done: !!t.is_done }));
  const chapters = (artifacts.chapters || []).map((c) => ({ ...c, title: applySubs(c.title || '', subs), summary_content: applySubs(c.summary_content || '', subs) })).filter((c, i) => c.title !== (artifacts.chapters[i].title || '') || c.summary_content !== (artifacts.chapters[i].summary_content || ''));
  const kw = (artifacts.keywords || []).map((k) => (typeof k === 'string' ? k : k.keyword || ''));
  const keywords = kw.map((k) => applySubs(k, subs));
  return { summaryChanged: summary !== (artifacts.summary || ''), summary, todos, chapters, keywords, keywordsChanged: keywords.some((k, i) => k !== kw[i]) };
}
function writeChapterText(dir, edits) {
  if (!edits.chapters.length && !edits.keywordsChanged) return;
  const lines = ['# 妙记章节/关键词修正文本（接口只读，需在页面手工粘贴）', ''];
  edits.chapters.forEach((c) => lines.push(`## ${c.title}`, '', `- 概述：${c.summary_content}`, ''));
  if (edits.keywordsChanged) lines.push('## 关键词', '', edits.keywords.join('、'), '');
  writeText(path.join(dir, '妙记章节修正文本.md'), `${lines.join('\n')}\n`);
}
// 清单来源：--spec 优先；否则用产物包内 plan.json 冻结的清单
function loadSpecOrPlan(dir) {
  if (args.spec && args.spec !== true) return loadSpec();
  const p = path.join(dir, 'plan.json');
  if (!fs.existsSync(p)) die('需要 --spec，或产物包内已有 plan.json');
  const spec = readJson(p).specItems || [];
  if (!spec.length) die('plan.json 内无清单：请传 --spec');
  return { path: p, spec };
}
function cmdPayload() {
  const dir = path.resolve(need(args.dir, '需要 --dir <产物包目录>'));
  const b = loadBundle(dir);
  if (!b.artifacts) die('产物包无妙记 AI 产物（miaoji-artifacts.json）');
  const { spec } = loadSpecOrPlan(dir);
  const edits = buildAiEdits(b.artifacts, spec);
  if (edits.summaryChanged) writeText(path.join(dir, 'summary.new.md'), edits.summary);
  if (edits.todos.length) writeJson(path.join(dir, 'todos.update.json'), edits.todos);
  writeChapterText(dir, edits);
  console.log(`妙记总结：${edits.summaryChanged ? `${(b.artifacts.summary || '').length} → ${edits.summary.length} 字` : '无变化'}；待办：更新 ${edits.todos.length} 条；章节：${edits.chapters.length} 章需手工改；关键词：${edits.keywordsChanged ? '需手工改' : '无变化'}`);
  console.log('载荷按产物包快照预览；apply --yes 时按写时实况重算。');
}
function cmdApply() {
  const dir = path.resolve(need(args.dir, '需要 --dir <产物包目录>'));
  const b = loadBundle(dir);
  const { spec } = loadSpecOrPlan(dir);
  const live = args.yes === true;
  const log = { mode: live ? 'live' : 'dry-run', at: new Date().toISOString(), miaojiWords: null, summary: null, todos: null, docx: [] };
  const { items } = planBundle(b, spec);
  const active = orderItems(items.filter((it) => it.status === 'OK' || it.status === 'SPLIT'));
  const docxOps = [];
  for (const it of active) for (const t of it.targets) {
    if (!t.key.endsWith('-doc') || t.raw === 0) continue;
    if (t.split) { log.docx.push({ doc: t.key, id: it.id, skipped: 'pattern 跨标签，需 block 级编辑' }); continue; }
    docxOps.push({ doc: t.key, id: it.id, pattern: it.old, content: it.new, expect: t.raw });
  }
  // 妙记逐字稿词对：默认用 old；miaoji 字段可给逐字稿专用的词（内部文本的空格与导出件不同）
  const words = active.filter((it) => it.targets.some((t) => t.key === 'miaoji-transcript' && t.plain > 0)).map((it) => ({ source_word: it.miaoji || it.old, target_word: it.new }));
  console.log(`[${log.mode}] 妙记逐字稿词对 ${words.length}；docx 行内替换 ${docxOps.length}（跳过 ${log.docx.length}）；妙记总结/待办按写时实况重算。`);
  if (!live) { console.log('未写飞书。确认后加 --yes。'); writeJson(path.join(dir, 'apply-plan.json'), { words, docxOps }); return; }

  // 1) 妙记逐字稿：批量词替换；失败词去空格重试（导出文本数字两侧有空格，内部存储没有）
  if (words.length) {
    const res = lark(['minutes', '+word-replace', '--minute-token', b.manifest.minute_token, '--replace-words', JSON.stringify(words)]);
    const msg = res?.data?.message || '';
    const failed = (msg.match(/Failed:\s*(.+?)(?:\.|$)/) || [])[1];
    const retry = words.filter((w) => failed && failed.includes(w.source_word)).map((w) => ({ source_word: noSpaceVariant(w.source_word), target_word: noSpaceVariant(w.target_word) })).filter((w) => w.source_word !== w.target_word);
    let retryMsg = '';
    if (retry.length) retryMsg = lark(['minutes', '+word-replace', '--minute-token', b.manifest.minute_token, '--replace-words', JSON.stringify(retry)])?.data?.message || '';
    log.miaojiWords = { message: msg, retry: retry.length ? { words: retry, message: retryMsg } : null };
    console.log(`妙记逐字稿：${msg}${retryMsg ? `\n  去空格重试：${retryMsg}` : ''}`);
  }
  // 2) 妙记总结 / 待办：读实况 → 替换 → 写回（章节只读，仅落修正文本）
  const arts = lark(['minutes', '+detail', '--minute-tokens', b.manifest.minute_token, '--summary', '--todo', '--chapter', '--keyword']).data.minutes[0].artifacts;
  const edits = buildAiEdits(arts, spec);
  if (edits.summaryChanged) {
    writeText(path.join(dir, 'summary.new.md'), edits.summary);
    log.summary = larkIn(dir, ['minutes', '+summary', '--minute-token', b.manifest.minute_token, '--summary', '@summary.new.md'])?.data;
  }
  if (edits.todos.length) {
    writeJson(path.join(dir, 'todos.update.json'), edits.todos);
    log.todos = larkIn(dir, ['minutes', '+todo', '--minute-token', b.manifest.minute_token, '--todos', '@todos.update.json'])?.data;
  }
  writeChapterText(dir, edits);
  console.log(`妙记总结：${edits.summaryChanged ? '已替换' : '无变化'}；待办：更新 ${edits.todos.length} 条；章节：${edits.chapters.length} 章需手工改；关键词：${edits.keywordsChanged ? '需手工改' : '无变化'}（文本已落盘）`);
  // 3) docx：逐条行内替换（保真：cite、样式 span、br、block id 不动）
  for (const op of docxOps) {
    const tok = b.manifest.docs[op.doc];
    try {
      const r = lark(['docs', '+update', '--doc', tok, '--command', 'str_replace', '--pattern', op.pattern, '--content', op.content]);
      log.docx.push({ ...op, result: r.data?.result, ok: r.ok });
      console.log(`docx ${op.doc} ${op.id}：${r.data?.result || 'ok'}`);
    } catch (e) { log.docx.push({ ...op, ok: false, error: String(e.message).slice(0, 200) }); console.log(`docx ${op.doc} ${op.id}：失败 ${String(e.message).slice(0, 120)}`); }
  }
  writeJson(path.join(dir, 'apply-log.json'), log);
  console.log(`写回日志：${path.join(dir, 'apply-log.json')}\n下一步：verify。`);
}

// ---------- verify：回读校验（只读） ----------
function cmdVerify() {
  const dir = path.resolve(need(args.dir, '需要 --dir <产物包目录>'));
  const b = loadBundle(dir);
  const { spec } = loadSpecOrPlan(dir);
  const after = {
    miaojiText: (() => { const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lmr-v-')); try { larkIn(tmp, ['minutes', '+detail', '--minute-tokens', b.manifest.minute_token, '--transcript', '--output-dir', '.']); return fs.readFileSync(path.join(tmp, fs.readdirSync(tmp).find((f) => f.startsWith('artifact-')), 'transcript.txt'), 'utf8'); } finally { fs.rmSync(tmp, { recursive: true, force: true }); } })(),
    artifacts: lark(['minutes', '+detail', '--minute-tokens', b.manifest.minute_token, '--summary', '--todo', '--chapter', '--keyword']).data.minutes[0],
    transcriptDoc: lark(['docs', '+fetch', '--doc', b.manifest.docs['transcript-doc'], '--detail', 'full']).data.document,
    minutesDoc: lark(['docs', '+fetch', '--doc', b.manifest.docs['minutes-doc'], '--detail', 'full']).data.document,
  };
  writeJson(path.join(dir, 'after-miaoji-artifacts.json'), { data: { minutes: [after.artifacts] } });
  writeJson(path.join(dir, 'after-transcript-doc.json'), { data: { document: after.transcriptDoc } });
  writeJson(path.join(dir, 'after-minutes-doc.json'), { data: { document: after.minutesDoc } });
  const liveT = splitTranscript(after.miaojiText);
  const liveBundle = { ...b, miaojiText: liveT.body, keywords: liveT.keywords, artifacts: after.artifacts.artifacts, transcriptXml: after.transcriptDoc.content, minutesXml: after.minutesDoc.content };
  const { items } = planBundle(liveBundle, spec);
  const residual = items.flatMap((it) => it.targets.filter((t) => t.plain > 0).map((t) => ({ id: it.id, key: t.key, n: t.plain })));
  const blocking = residual.filter((r) => !READONLY_KEYS.includes(r.key));
  const tags = ['<cite ', '<span ', '<br/>', '<p id=', '<li id=', '<checkbox ', '<img ', '<whiteboard ', '<h1 ', '<a href=', '<blockquote ', '<grid '];
  const struct = [['transcript-doc', b.transcriptXml, after.transcriptDoc.content], ['minutes-doc', b.minutesXml, after.minutesDoc.content]].flatMap(([k, x, y]) => tags.map((t) => ({ doc: k, tag: t, before: countAll(x, t), after: countAll(y, t) })).filter((s) => s.before !== s.after));
  const summaryFile = path.join(dir, 'summary.new.md');
  const summaryMatch = !fs.existsSync(summaryFile) || fs.readFileSync(summaryFile, 'utf8') === (after.artifacts.artifacts.summary || '');
  const report = [
    '# 回读校验', '',
    `- 清单 ${items.length} 条：可写产物残留 ${blocking.length} 处；只读产物（章节/关键词）残留 ${residual.length - blocking.length} 处`,
    ...residual.map((r) => `  - ${READONLY_KEYS.includes(r.key) ? '○' : '✗'} ${r.id}：${r.key}×${r.n}`),
    `- docx 版本：文字记录 ${b.manifest.revisions['transcript-doc']} → ${after.transcriptDoc.revision_id}；智能纪要 ${b.manifest.revisions['minutes-doc']} → ${after.minutesDoc.revision_id}`,
    `- 结构计数差异：${struct.length ? struct.map((s) => `${s.doc} ${s.tag} ${s.before}→${s.after}`).join('；') + '（<b> 增多为加粗 run 拆分，渲染不变）' : '无'}`,
    `- 残留「说话人 N」：${(stripTags(after.transcriptDoc.content).match(/说话人\s?\d+/g) || []).length}`,
    fs.existsSync(summaryFile) ? `- 妙记总结与写回文本逐字一致：${summaryMatch}` : '- 妙记总结：本次未写回，不做一致性比对',
    '- 只读产物的残留需在妙记页面手工改；派生图片（AI 白板、配图）须另看。',
  ];
  writeText(path.join(dir, 'verify.md'), `${report.join('\n')}\n`);
  console.log(report.join('\n'));
  process.exit(blocking.length || !summaryMatch ? 1 : 0);
}

// ---------- speakers：查询与绑定妙记说话人（免疫 Git Bash MSYS 路径转换） ----------
function cmdSpeakers() {
  let token = args.minutes && args.minutes !== true ? minuteToken(args.minutes) : null;
  let dir = null;
  if (!token) {
    dir = path.resolve(need(args.dir, '需要 --dir <产物包目录> 或 --minutes <妙记URL|token>'));
    token = loadBundle(dir).manifest.minute_token;
  }
  if (!token) die('解析不出 minute_token');
  const fetchList = () => {
    const r = lark(['api', 'GET', `/open-apis/minutes/v1/minutes/${token}/transcript/speakerlist`]);
    if (!r.ok) die(`查询 speakerlist 失败：${JSON.stringify(r).slice(0, 300)}`, 1);
    return r.data?.speakers || [];
  };
  const speakers = fetchList();
  console.log(`妙记 ${token} 说话人（${speakers.length}）：`);
  for (const s of speakers) console.log(`  - ${s.name}\t${s.speaker_id}`);
  if (!args.bind || args.bind === true) return;

  const pairs = String(args.bind).split(';').map((s) => s.trim()).filter(Boolean).map((entry) => {
    const eq = entry.indexOf('=');
    if (eq < 1) die(`--bind 格式须为 "展示名=ou_xxx;..."：${entry}`);
    const name = entry.slice(0, eq).trim();
    const uid = entry.slice(eq + 1).trim();
    if (!/^ou_[A-Za-z0-9]+$/.test(uid)) die(`目标用户必须是 ou_ 开头的 open_id：${entry}`);
    const matched = speakers.filter((s) => s.name === name);
    if (!matched.length) die(`speakerlist 中未找到展示名「${name}」`);
    if (matched.length > 1) die(`speakerlist 中「${name}」存在 ${matched.length} 条同名记录，请人工核对后再单条绑定`);
    return { name, speaker_id: matched[0].speaker_id, to_user_id: uid };
  });
  const live = args.yes === true;
  console.log(`\n[${live ? 'live' : 'dry-run'}] 绑定计划（${pairs.length} 条）：`);
  for (const p of pairs) console.log(`  ${p.name} (${p.speaker_id.slice(0, 12)}…) → ${p.to_user_id}`);
  if (!live) { console.log('未写飞书。确认后加 --yes。'); return; }
  for (const p of pairs) {
    const r = lark(['minutes', '+speaker-replace', '--minute-token', token, '--from-speaker-id', p.speaker_id, '--to-user-id', p.to_user_id]);
    if (!r.ok) die(`speaker-replace 失败（${p.name}）：${JSON.stringify(r).slice(0, 300)}`, 1);
    console.log(`  ✓ ${p.name} → ${p.to_user_id}`);
  }
  const after = fetchList();
  console.log(`\n回读说话人（${after.length}）：${after.map((s) => s.name).join('、')}`);
}

// ---------- 分发 ----------
if (CMD === 'fetch') cmdFetch();
else if (CMD === 'scan') cmdScan();
else if (CMD === 'align') cmdAlign();
else if (CMD === 'clips') cmdClips();
else if (CMD === 'plan') cmdPlan();
else if (CMD === 'payload') cmdPayload();
else if (CMD === 'apply') cmdApply();
else if (CMD === 'verify') cmdVerify();
else if (CMD === 'speakers') cmdSpeakers();
