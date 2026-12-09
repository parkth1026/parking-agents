#!/usr/bin/env node
// lark-meeting-refine 模式 B「转写纠错」的机械部分。语义判断（证据分级、改不改）由 Agent 按
// references/fix-asr.md 执行；本脚本只做可机械化的部分，除 apply 外全部只读。
//
// 用法（node + lark-cli，用户身份已认证；--out 目录须存在或可创建）:
//   node asr-fix.mjs prepare (--minutes <妙记URL|token|纪要docx链接> [--out <dir>] | --dir <dir>) [--audio]
//                            一键准备：留底（默认不下音频）→ 妙记说话人 → brief.md（词表/外文 token/启发式命中）+ clips.json
//   node asr-fix.mjs fetch  --minutes <妙记URL|token> [--out <dir>] [--audio]
//                            [--minutes-doc <docx> --transcript-doc <docx>]   只读：拉全部产物并留底
//   node asr-fix.mjs scan   --dir <dir> [--env <域文件>]                        只读：按词表与启发式列候选
//   node asr-fix.mjs align  --dir <dir> --second <second-opinion.json> [--min 2] 只读：逐字稿 × 第二意见逐段差异
//   node asr-fix.mjs clips  --dir <dir> --at "HH:MM:SS[@术语];HH:MM:SS@术语" [--pre 8] [--post 4] 只读：生成短片段复核清单
//   node asr-fix.mjs plan   --dir <dir> --spec <replacements.json> [--env <域文件>] 只读：校验替换清单并生成写回计划
//   node asr-fix.mjs payload --dir <dir> [--spec <replacements.json>]          只读：预览妙记总结/待办/章节的写回载荷（产物包快照）
//   node asr-fix.mjs apply  --dir <dir> [--spec <replacements.json>] [--ai-edits <ai-edits.json>] [--yes]
//                            写：默认只打印，--yes 才写飞书（词替换 + 总结级纠偏）
//   node asr-fix.mjs verify --dir <dir> [--spec <replacements.json>]            只读：回读各处产物并校验
//   node asr-fix.mjs speakers (--dir <dir> | --minutes <URL|token>)             只读：列出妙记说话人（免疫 MSYS 路径转换）
//                            [--bind "Speaker 1=ou_xxx;Speaker 2=ou_yyy" [--yes]]  写：绑定说话人，默认干跑，--yes 才写飞书
//
// 替换清单 replacements.json：[{"id","old","new","grade":"A|B|C","why"}]，时间戳等说明字段原样带入对照表。
// 总结级纠偏 ai-edits.json：{"summary_file":"x.md","todos":[{"todo_id","content","is_done"}],
//   "doc_edits":[{"id","doc":"minutes-doc|transcript-doc","old","new","allow_multi"}]}（字段均可选；格式见 references/fix-asr.md）。
// 域文件（词表/名册，可选）：--env > $SKILL_ENV（目录→<目录>/lark-meeting-refine.json；文件→该文件）
//   > ~/.config/parking-agents/lark-meeting-refine.json；格式见 references/fix-asr.md。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { minuteToken, docToken } from './tokens.mjs';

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
const HELP = '用法见文件头：prepare | fetch | scan | align | clips | plan | payload | apply | verify | speakers';
if (!['prepare', 'fetch', 'scan', 'align', 'clips', 'plan', 'payload', 'apply', 'verify', 'speakers'].includes(CMD)) { console.error(HELP); process.exit(2); }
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
const applySubs = (s, subs) => subs.reduce((acc, [a, b]) => (a ? acc.split(a).join(b) : acc), s);

// ---------- --minutes 的三种写法 → 妙记 token ----------
// 用户通常粘的是 docx 链接。docx 标题形如「智能纪要：<会议标题> 2026年12月8日」「文字记录：新录音 2026年12月8日」：
// 取日期在本人的妙记里按 ±1 天搜（会议标题可用时再按关键词搜一次），逐条用 note +detail 核对两份 docx 的 token。
const docCache = new Map(); // docx token → docs +fetch --detail full 的结果；解析与留底共用一次拉取
const docTitle = (r) => unescapeXml(((r?.data?.document?.content || '').match(/<title[^>]*>([\s\S]*?)<\/title>/) || [])[1] || '').replace(/<[^>]+>/g, '').trim();
function minuteOwnsDoc(minuteTok, docTok) {
  try {
    const m0 = lark(['minutes', '+detail', '--minute-tokens', minuteTok]).data?.minutes?.[0];
    if (!m0?.note_id) return false;
    const note = lark(['note', '+detail', '--note-id', String(m0.note_id), '--format', 'json']).data?.note;
    return !!note && (note.note_doc_token === docTok || note.verbatim_doc_token === docTok);
  } catch { return false; }
}
function resolveMinute(v) {
  const t = minuteToken(v);
  if (t) return t;
  const d = docToken(v);
  if (!d) die('--minutes 须为妙记链接 / token，或智能纪要、文字记录的 docx 链接');
  try { docCache.set(d, lark(['docs', '+fetch', '--doc', d, '--detail', 'full'])); }
  catch (e) { die(`拉不到 docx ${d}：${String(e.message).slice(0, 200)}`, 1); }
  const title = docTitle(docCache.get(d));
  const m = title.match(/^(?:智能纪要|文字记录)[：:]\s*(.*?)\s*(\d{4})年(\d{1,2})月(\d{1,2})日\s*$/);
  if (!m) die(`无法从 docx 标题解析出会议与日期：「${title}」；请改传妙记链接或 token`, 1);
  const date = new Date(Date.UTC(+m[2], +m[3] - 1, +m[4]));
  const day = (k) => new Date(date.getTime() + k * 864e5).toISOString().slice(0, 10);
  const searches = [['minutes', '+search', '--owner-ids', 'me', '--start', day(-1), '--end', day(1), '--page-size', '30']];
  if (m[1] && m[1] !== '新录音') searches.push(['minutes', '+search', '--query', m[1], '--start', day(-1), '--end', day(1), '--page-size', '30']);
  const seen = new Set();
  for (const argv of searches) {
    for (const it of lark(argv).data?.items || []) {
      if (!it.token || seen.has(it.token)) continue;
      seen.add(it.token);
      if (minuteOwnsDoc(it.token, d)) return it.token;
    }
  }
  die(`按 docx 标题日期 ${day(0)} 没找到关联妙记（已核对 ${seen.size} 条）；请传妙记链接或 token`, 1);
}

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
// 音频下载：以「调用后目录里新增的文件」定位音频，不依赖返回体字段名
function downloadAudio(dir, token) {
  const before = new Set(fs.readdirSync(dir));
  larkIn(dir, ['minutes', '+download', '--minute-tokens', token, '--output-dir', '.']);
  const fresh = fs.readdirSync(dir).filter((f) => !before.has(f) && fs.statSync(path.join(dir, f)).isFile());
  if (!fresh.length) throw new Error('调用后目录无新增文件');
  fs.mkdirSync(path.join(dir, 'audio'), { recursive: true });
  return fresh.map((f) => {
    const dst = path.join(dir, 'audio', f);
    fs.renameSync(path.join(dir, f), dst);
    return { file: path.relative(dir, dst).replace(/\\/g, '/'), bytes: fs.statSync(dst).size };
  });
}
function fetchBundle(dir) {
  const token = resolveMinute(need(args.minutes, '需要 --minutes <妙记URL|token|纪要docx链接>'));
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
    writeJson(path.join(dir, `${key}.json`), docCache.get(tok) || lark(['docs', '+fetch', '--doc', tok, '--detail', 'full']));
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
    try { audio = downloadAudio(dir, token); }
    catch (e) { warnings.push(`音频下载失败：${String(e.message).slice(0, 160)}`); }
  }
  writeJson(path.join(dir, 'manifest.json'), {
    minute_token: token, title: m0.title, note_id: m0.note_id || null,
    docs: { 'minutes-doc': minutesDoc, 'transcript-doc': transcriptDoc },
    revisions: { 'minutes-doc': doc('minutes-doc').revision_id, 'transcript-doc': doc('transcript-doc').revision_id },
    fetched_at: new Date().toISOString(), media, audio, warnings,
  });
  return { token, title: m0.title, minutesDoc, transcriptDoc, audio, media, warnings };
}
function cmdFetch() {
  const token = resolveMinute(need(args.minutes, '需要 --minutes <妙记URL|token|纪要docx链接>'));
  const dir = path.resolve(args.out && args.out !== true ? args.out : path.join('fix-asr', token));
  const { title, minutesDoc, transcriptDoc, audio, media, warnings } = fetchBundle(dir);
  console.log(`留底: ${dir}`);
  console.log(`  妙记 ${token}（${title}）/ 纪要 docx ${minutesDoc} / 文字记录 docx ${transcriptDoc}`);
  console.log(`  媒体 ${media.filter((m) => m.ok).length} 件${media.some((m) => !m.ok) ? `（${media.filter((m) => !m.ok).length} 件失败）` : ''}；音频 ${audio ? audio.map((a) => a.file).join('、') : '未下载'}`);
  for (const w of warnings) console.log(`  ⚠️ ${w}`);
  console.log('下一步：prepare --dir 出 L1 brief；或 scan 列候选。媒体逐张看图（AI 白板与配图会把错字烙进图里）。');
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
const paraAt = (paras, t) => {
  const i = paras.findIndex((p, j) => t >= p.start && (j + 1 >= paras.length || t < paras[j + 1].start));
  return i < 0 ? 0 : i;
};
function clipFor(paras, i, t, pre, post) {
  const p = paras[i];
  const next = paras[i + 1] ? paras[i + 1].start : p.start + 60;
  const start = Math.max(0, Math.max(p.start, t - pre)); // 最多向前 pre 秒，且不出本段
  const end = Math.max(t + 6, Math.min(next + post, t + 40));
  return { start: +start.toFixed(2), end: +end.toFixed(2), feishu: p.text, note: `P${i} ${p.speaker} ${ts(p.start)}` };
}
function cmdClips() {
  const dir = path.resolve(need(args.dir, '需要 --dir <产物包目录>'));
  const paras = parseFeishuTranscript(loadBundle(dir).miaojiText);
  const pre = +(args.pre || 8), post = +(args.post || 4);
  // 条目用「;」分隔（术语提示里可能含逗号）
  const list = String(need(args.at, '需要 --at HH:MM:SS[@术语];HH:MM:SS@术语')).split(';').map((s) => s.trim()).filter(Boolean);
  const clips = list.map((item, k) => {
    const [clock, hint = ''] = item.split('@');
    const t = parseClock(clock);
    const i = paraAt(paras, t);
    const c = clipFor(paras, i, t, pre, post);
    return { id: `C${String(k + 1).padStart(2, '0')}`, start: c.start, end: c.end, feishu: c.feishu, hint, note: c.note };
  });
  const out = path.join(dir, args.out && args.out !== true ? args.out : 'clips.json');
  let all = clips;
  if (args.append && fs.existsSync(out)) {
    // 追加模式：保留 prepare 生成或上次追加的片段，编号接着排
    const old = readJson(out);
    const base = Math.max(0, ...old.map((c) => +(String(c.id || '').replace(/\D/g, '') || 0)));
    clips.forEach((c, k) => { c.id = `C${String(base + k + 1).padStart(2, '0')}`; });
    all = [...old, ...clips];
  }
  writeJson(out, all);
  console.log(`clips ${all.length} 条 → ${out}`);
  for (const c of clips) console.log(`  ${c.id} ${ts(c.start)}–${ts(c.end)} ${c.note}${c.hint ? ` @${c.hint}` : ''}`);
  console.log('下一步：extras/asr-python/recheck.py（命令见 references/asr-second-opinion.md）。');
}

// ---------- prepare：L1 机械初筛（三层漏斗入口；默认不下音频，只读飞书） ----------
// 启发式只认机械可检的信号。命中 ≠ 错，交 L3 切片或读上下文裁定。覆盖不到的单字错要靠全片第二意见（可选）。
// 句尾停在虚词上多半是被截断；「这个/那个」常是完整的宾语（继续说这个），不收
const DANGLING_RE = /(把|被|让|给|但|而且|然后|因为|所以|如果|比如|相当于|只能|应该|一个|就|是|地|得)$/;
const DANGLING_OK_RE = /(觉得|记得|懂得|显得|值得|晓得|就是|但是|还是|可是|只是|总是|便是|算是|倒是|是的)$/;
const STANDALONE_NEG_RE = /^(不可以|不能|不会|不行|不对|不要)$/;
const NEG_RE = /不可以|不能|不会|不要|没法|不行|不可能/;
const AFF_RE = /OK|可以|没问题|没错/;
const cut = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);
const nextNeg = (s, from) => { const k = s.slice(from).search(NEG_RE); return k < 0 ? -1 : from + k; };
const KIND_LABEL = { DANGLING: '半截句', 'NEG-SOLO': '孤立的否定句', 'NEG-AFF': '否定后接肯定', GAP: '段间空档', GLOSS: '视语境词条' };
// 段内第 idx 个字的估计时间：按字数在段落时长里线性折算
const estTime = (paras, i, idx) => {
  const p = paras[i];
  const next = paras[i + 1] ? paras[i + 1].start : p.start + 60;
  return p.start + (Math.min(idx, p.text.length) / Math.max(1, p.text.length)) * Math.max(1, next - p.start);
};
// 返回 [{ i, t, kind, text }]，按时间排序
function heuristicHits(paras) {
  const hits = [];
  paras.forEach((p, i) => {
    const clauses = []; // [起, 止) 按句末标点切
    for (let s = 0, k = 0; k <= p.text.length; k++) if (k === p.text.length || '。？！?!'.includes(p.text[k])) { if (k > s) clauses.push([s, k]); s = k + 1; }
    clauses.forEach(([a, z], ci) => {
      const core = p.text.slice(a, z).replace(/[\s，,、；;：:“”"'‘’（）()]/g, '');
      if (core.length >= 4 && DANGLING_RE.test(core) && !DANGLING_OK_RE.test(core)) hits.push({ i, t: estTime(paras, i, z), kind: 'DANGLING', text: cut(core, 30) });
      // 句中的孤立否定（「…自循环验证。不可以。它可能…」）：前后都是陈述，否定词像是从别处错切进来的
      if (ci > 0 && ci < clauses.length - 1 && STANDALONE_NEG_RE.test(core)) hits.push({ i, t: estTime(paras, i, a), kind: 'NEG-SOLO', text: core });
    });
    // 否定词后 45 字内先出现肯定词：「我不可以…这样 OK 的」
    for (let at = p.text.search(NEG_RE); at >= 0; at = nextNeg(p.text, at + 1)) {
      const word = NEG_RE.exec(p.text.slice(at))[0];
      const after = p.text.slice(at + word.length, at + word.length + 45);
      const aff = after.search(AFF_RE), neg = after.search(NEG_RE);
      if (aff >= 0 && (neg < 0 || aff < neg)) hits.push({ i, t: estTime(paras, i, at), kind: 'NEG-AFF', text: cut(p.text.slice(Math.max(0, at - 8), at + word.length + 14), 36) });
    }
    // 段间空档：下一段开始得比「按最慢语速读完本段」晚 4 秒以上，可能整段漏转
    if (paras[i + 1]) {
      const gap = paras[i + 1].start - p.start, est = p.text.replace(/\s/g, '').length / 3.2;
      if (gap - est > 4) hits.push({ i, t: paras[i + 1].start, kind: 'GAP', text: `空档 ${gap.toFixed(0)} 秒，本段按最慢语速约 ${est.toFixed(0)} 秒` });
    }
  });
  return hits.sort((x, y) => x.t - y.t);
}
// 「视语境」词条只是候选：每词取首次出现处做一片（≥5 处时再加末次），提示词写词表给的候选
function contextualMarks(paras, hits) {
  const marks = [];
  for (const h of hits) {
    if (!/视语境/.test(h.note || '')) continue;
    const occ = [];
    paras.forEach((p, i) => { for (let at = p.text.indexOf(h.wrong); at >= 0; at = p.text.indexOf(h.wrong, at + h.wrong.length)) occ.push({ i, at }); });
    for (const o of (occ.length >= 5 ? [occ[0], occ[occ.length - 1]] : occ.slice(0, 1))) {
      const p = paras[o.i];
      marks.push({ i: o.i, t: estTime(paras, o.i, o.at + h.wrong.length / 2), kind: 'GLOSS', hint: h.right, text: cut(p.text.slice(Math.max(0, o.at - 10), o.at + h.wrong.length + 10), 32) });
    }
  }
  return marks;
}
// 片段窗口内的飞书原文（按字数折算，两端带省略号）：recheck.py 用它判断各路与飞书是否一致
function windowText(paras, start, end) {
  const out = [];
  paras.forEach((p, i) => {
    const next = paras[i + 1] ? paras[i + 1].start : p.start + 60;
    if (next < start || p.start > end) return;
    const at = (t) => Math.min(p.text.length, Math.max(0, Math.round(((t - p.start) / Math.max(1, next - p.start)) * p.text.length)));
    const a = at(start), z = Math.max(a, at(end));
    if (z > a) out.push(`${a > 0 ? '…' : ''}${p.text.slice(a, z)}${z < p.text.length ? '…' : ''}`);
  });
  return out.join(' ');
}
// 命中合并成复核片段：向前 10 秒，向后到下一句开始后 4 秒（封顶 14 秒）；相邻或重叠的合并成一条
function autoClips(paras, marks) {
  const merged = [];
  for (const m of [...marks].sort((x, y) => x.t - y.t)) {
    const p = paras[m.i];
    const next = paras[m.i + 1] ? paras[m.i + 1].start : p.start + 60;
    const start = Math.max(0, Math.max(p.start, m.t - 10));
    const end = Math.max(m.t + 4, Math.min(next + 4, m.t + 14));
    const last = merged[merged.length - 1];
    if (last && start <= last.end + 1) { last.end = Math.max(last.end, end); last.marks.push(m); }
    else merged.push({ start, end, marks: [m] });
  }
  return merged.map((c, k) => {
    const m0 = c.marks[0];
    return {
      id: `C${String(k + 1).padStart(2, '0')}`, start: +c.start.toFixed(2), end: +c.end.toFixed(2),
      win: windowText(paras, c.start, c.end), ctx: c.marks.map((m) => cut(m.text, 30)).join('｜'), feishu: paras[m0.i].text,
      hint: c.marks.map((m) => m.hint).filter(Boolean).filter((x, j, a) => a.indexOf(x) === j).join('；'),
      note: `P${m0.i} ${paras[m0.i].speaker} ${ts(paras[m0.i].start)}`,
      why: c.marks.map((m) => `${m.kind} ${ts(m.t)}`).join('、'),
    };
  });
}
function buildBrief(b, env, speakers) {
  const paras = parseFeishuTranscript(b.miaojiText);
  const r = scanBundle(b, env);
  const hits = heuristicHits(paras);
  const clips = autoClips(paras, [...hits, ...contextualMarks(paras, r.hits)]);
  const contextual = /视语境/;
  const gloss = env.glossary.map((g) => `${g.right || ''} ${g.wrong || ''}`).join(' ').toLowerCase();
  const names = [...env.glossary.map((g) => `${g.right || ''} ${g.wrong || ''}`), ...env.roster.map(String)];
  // 词表两侧已覆盖的外文词不再列（命中节已报）；说话人标签不是术语
  const tokens = r.tokens.filter(([k]) => /[A-Za-z]/.test(k) && !/^speaker$/i.test(k) && !gloss.includes(` ${k.toLowerCase()} `));
  // 称谓词（X哥/X姐/X老师/X老板）：名册与词表都没有的，去 IM 归档查是谁
  const addr = new Map();
  const body = b.miaojiText.replace(/\d{2}:\d{2}:\d{2}(?:\.\d+)?/g, '');
  for (const m of body.matchAll(/([\u4e00-\u9fff]{1,2})(哥|姐|老师|老板)(.?)/g)) {
    if (/[们俩]/.test(m[3])) continue;
    const key = env.roster.some((n) => String(n).includes(m[1])) ? m[1] + m[2] : m[1].slice(-1) + m[2];
    addr.set(key, (addr.get(key) || 0) + 1);
  }
  const addrNew = [...addr].filter(([k]) => !names.some((s) => s.includes(k) || s.includes(k.slice(0, -1))));
  const spk = !speakers ? '未查询（离线模式；要查用 speakers --dir）'
    : speakers.length ? `共 ${speakers.length} 人：` + speakers.map((s) => (/^(speaker|说话人)\s*\d+$/i.test(s.name) ? `${s.name}（待绑定）` : env.roster.length && !env.roster.some((x) => String(x).includes(s.name)) ? `${s.name}（名册外）` : s.name)).join('、')
      : '无';
  const L = ['# L1 机械初筛 brief', '',
    `- 会议：${b.manifest.title}｜录音至 ${ts(paras.length ? paras[paras.length - 1].start : 0)}｜逐字稿 ${paras.length} 段｜留底 rev：文字记录 ${b.manifest.revisions['transcript-doc']} / 智能纪要 ${b.manifest.revisions['minutes-doc']}`,
    `- 产物包：\`${b.dir}\`｜词表 ${env.glossary.length} 条（命中 ${r.hits.length} 组）/ 名册 ${env.roster.length} 人｜派生媒体 ${r.media.length} 件`,
    `- 妙记说话人：${spk}`,
    `- 称谓词：${addr.size ? [...addr].sort((x, y) => y[1] - x[1]).map(([k, n]) => `\`${k}\`×${n}${addrNew.some(([a]) => a === k) ? '（名册/词表无）' : ''}`).join('、') : '无'}`,
    ...(b.manifest.warnings || []).map((w) => `- ⚠️ ${w}`), '',
    `## 词表命中（${r.hits.length} 组；未标「视语境」的是已证实映射，直接进替换清单）`, ''];
  for (const h of r.hits) {
    const example = contextual.test(h.note || '') ? `　例：${(h.where[0].ctx || []).slice(0, 2).map((c) => `「${c}」`).join('')}` : '';
    L.push(`- ${h.wrong} → ${h.right || '?'}${h.note ? `（${h.note}）` : ''}：${h.where.map((w) => `${w.label}×${w.n}`).join('，')}${example}`);
  }
  if (!r.hits.length) L.push('无。');
  L.push('', `## 外文 token（${tokens.length} 个；先对知识库核拼写，生僻词再加切片）`, '', tokens.map(([k, n]) => `\`${k}\`×${n}`).join('、') || '无。');
  // 同一段的多处合并成一行，时间用段首时间（便于在逐字稿里定位）
  const byPara = new Map();
  for (const h of hits) {
    const k = `${h.i}:${h.kind}`;
    if (!byPara.has(k)) byPara.set(k, []);
    byPara.get(k).push(h);
  }
  const groups = [...byPara].map(([, hs]) => hs).sort((x, y) => x[0].t - y[0].t);
  L.push('', `## L1 启发式命中（${groups.length} 组 / ${hits.length} 处；机械信号，需原音或上下文裁定）`, '');
  for (const hs of groups.slice(0, 30)) {
    const h = hs[0];
    L.push(`- ${KIND_LABEL[h.kind]} ${ts(paras[h.i].start)} P${h.i} ${paras[h.i].speaker}「${hs.map((x) => cut(x.text, 30)).join('｜')}」`);
  }
  if (groups.length > 30) L.push(`- …其余 ${groups.length - 30} 组未列出`);
  L.push('', `## 派生媒体（${r.media.length} 件；逐张看图，图内错字只能重建）`, '', r.media.map((m) => `${m.kind}:${m.ok ? m.file : '下载失败'}`).join('、') || '无。');
  const secs = Math.round(clips.reduce((s, c) => s + c.end - c.start, 0));
  L.push('', `## 复核片段`, '', `- clips.json ${clips.length} 条，合计 ${secs} 秒；recheck.py 双路重转。L2 读稿发现的新疑点用 clips --at "HH:MM:SS[@术语];…" --append 追加。`);
  return { lines: L, clips, hits, tokens };
}
function cmdPrepare() {
  const { env } = loadEnv(args.env);
  let dir;
  let speakers = null;
  if (args.minutes && args.minutes !== true) {
    dir = path.resolve(args.out && args.out !== true ? args.out : path.join('fix-asr', minuteToken(args.minutes) || docToken(args.minutes) || 'bundle'));
    const { token } = fetchBundle(dir);
    try { speakers = speakerList(token); writeJson(path.join(dir, 'speakerlist.json'), speakers); }
    catch (e) { console.error(`⚠️ ${String(e.message).slice(0, 160)}`); }
  } else {
    dir = path.resolve(need(args.dir, '需要 --minutes <妙记URL|token> 或 --dir <产物包目录>'));
    const mp = path.join(dir, 'manifest.json');
    const m = readJson(mp);
    if (args.audio && !(m.audio || []).length) { m.audio = downloadAudio(dir, m.minute_token); writeJson(mp, m); }
    const sp = path.join(dir, 'speakerlist.json');
    if (fs.existsSync(sp)) speakers = readJson(sp);
  }
  const { lines, clips } = buildBrief(loadBundle(dir), env, speakers);
  writeJson(path.join(dir, 'clips.json'), clips);
  writeText(path.join(dir, 'brief.md'), `${lines.join('\n')}\n`);
  console.log(lines.join('\n'));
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
function loadSpecOrPlan(dir, optional = false) {
  if (args.spec && args.spec !== true) return loadSpec();
  const p = path.join(dir, 'plan.json');
  if (!fs.existsSync(p)) { if (optional) return { path: null, spec: [] }; die('需要 --spec，或产物包内已有 plan.json'); }
  const spec = readJson(p).specItems || [];
  if (!spec.length && !optional) die('plan.json 内无清单：请传 --spec');
  return { path: p, spec };
}
// 总结级纠偏清单：AI 概括偏差，词替换修不了。summary 是妙记总结全文；todos 按 todo_id 覆盖；doc_edits 逐条行内替换。
function loadAiEdits() {
  const p = path.resolve(need(args['ai-edits'], '需要 --ai-edits <ai-edits.json>'));
  const ae = readJson(p) || {};
  const res = { path: p, summary: null, todos: [], docEdits: [] };
  if (typeof ae.summary === 'string' && ae.summary.trim()) res.summary = ae.summary;
  else if (typeof ae.summary_file === 'string') {
    const sp = path.resolve(path.dirname(p), ae.summary_file);
    if (!fs.existsSync(sp)) die(`ai-edits.summary_file 不存在：${sp}`);
    res.summary = fs.readFileSync(sp, 'utf8');
  }
  (Array.isArray(ae.todos) ? ae.todos : []).forEach((t, k) => {
    if (!t.todo_id || typeof t.content !== 'string' || !t.content.trim()) die(`ai-edits.todos[${k}] 缺 todo_id 或 content`);
    res.todos.push({ operation: t.operation || 'update', todo_id: String(t.todo_id), content: t.content, is_done: !!t.is_done });
  });
  (Array.isArray(ae.doc_edits) ? ae.doc_edits : []).forEach((d, k) => {
    if (typeof d.old !== 'string' || !d.old || typeof d.new !== 'string' || d.old === d.new) die(`ai-edits.doc_edits[${k}] 缺 old/new`);
    if (!['minutes-doc', 'transcript-doc'].includes(d.doc)) die(`ai-edits.doc_edits[${k}].doc 须为 minutes-doc 或 transcript-doc`);
    res.docEdits.push({ id: d.id || `S${String(k + 1).padStart(2, '0')}`, doc: d.doc, old: d.old, new: d.new, allowMulti: !!d.allow_multi });
  });
  if (!res.summary && !res.todos.length && !res.docEdits.length) die('ai-edits 为空：须至少给 summary / summary_file、todos、doc_edits 之一');
  return res;
}
// 写前断言：按执行顺序模拟词替换后，每条 old 至少命中 1 次；默认恰好 1 次（多处同改须显式 allow_multi）
function assertDocEdits(ai, xmlOf, docxOps) {
  const bad = [];
  for (const d of ai.docEdits) {
    let xml = xmlOf(d.doc);
    for (const op of docxOps) if (op.doc === d.doc) xml = xml.split(op.pattern).join(op.content);
    const n = countAll(xml, d.old);
    if (n === 0) bad.push(`${d.id} ${d.doc} 未命中「${cut(d.old, 24)}」`);
    else if (n > 1 && !d.allowMulti) bad.push(`${d.id} ${d.doc} 命中 ${n} 次「${cut(d.old, 24)}」：确认要全改就加 allow_multi`);
    d.hits = n;
  }
  if (bad.length) die(`总结级纠偏 pre-flight 失败（未写飞书）：\n  ${bad.join('\n  ')}`, 1);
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
  const ai = args['ai-edits'] ? loadAiEdits() : null;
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
  if (ai) {
    assertDocEdits(ai, (k) => (k === 'minutes-doc' ? b.minutesXml : b.transcriptXml), docxOps);
    console.log(`总结级纠偏（ai-edits）：妙记总结 ${ai.summary ? `${ai.summary.length} 字，全文覆盖` : '不改'}；待办 ${ai.todos.length} 条；docx 行内 ${ai.docEdits.length} 条（pre-flight ${ai.docEdits.every((d) => d.hits === 1 || d.allowMulti) ? '通过' : '见下'}）`);
    for (const d of ai.docEdits) console.log(`  ${d.id} ${d.doc} ×${d.hits}：${cut(d.old, 28)} → ${cut(d.new, 28)}`);
  }
  if (!live) { console.log('未写飞书。确认后加 --yes。'); writeJson(path.join(dir, 'apply-plan.json'), { words, docxOps, ...(ai ? { aiEdits: { summaryChars: ai.summary ? ai.summary.length : 0, todos: ai.todos, docEdits: ai.docEdits.map(({ hits, ...d }) => d) } } : {}) }); return; }

  // 0) 总结级纠偏 pre-flight：对写时实况断言，任何一条不过就不写（词替换也不写）
  if (ai) {
    if (ai.summary && b.artifacts) {
      const now = lark(['minutes', '+detail', '--minute-tokens', b.manifest.minute_token, '--summary']).data.minutes[0].artifacts;
      if ((now.summary || '') !== (b.artifacts.summary || '')) die('妙记总结自留底后被改动：全文覆盖会冲掉这次修改。请重新留底并据此改写后再写。', 1);
    }
    if (ai.todos.length) {
      const ids = new Set((lark(['minutes', '+detail', '--minute-tokens', b.manifest.minute_token, '--todo']).data.minutes[0].artifacts.todos || []).map((t) => String(t.todo_id)));
      const missing = ai.todos.filter((t) => !ids.has(t.todo_id)).map((t) => t.todo_id);
      if (missing.length) die(`待办 pre-flight 失败：实况里没有这些 todo_id：${missing.join('、')}`, 1);
    }
    if (ai.docEdits.length) {
      const liveXml = Object.fromEntries(['minutes-doc', 'transcript-doc'].filter((k) => ai.docEdits.some((d) => d.doc === k)).map((k) => [k, lark(['docs', '+fetch', '--doc', b.manifest.docs[k], '--detail', 'full']).data.document.content]));
      assertDocEdits(ai, (k) => liveXml[k], docxOps);
    }
  }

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
  // 总结级纠偏给了全文就以它为准（它由词替换后的总结改写而来）；同一待办同理
  const aiTodos = ai?.todos || [];
  const aiTodoIds = new Set(aiTodos.map((t) => t.todo_id));
  const summaryText = ai?.summary || (edits.summaryChanged ? edits.summary : null);
  if (summaryText) {
    writeText(path.join(dir, 'summary.new.md'), summaryText);
    log.summary = larkIn(dir, ['minutes', '+summary', '--minute-token', b.manifest.minute_token, '--summary', '@summary.new.md'])?.data;
  }
  const specTodos = edits.todos.filter((t) => !aiTodoIds.has(t.todo_id));
  if (specTodos.length) {
    writeJson(path.join(dir, 'todos.update.json'), specTodos);
    log.todos = larkIn(dir, ['minutes', '+todo', '--minute-token', b.manifest.minute_token, '--todos', '@todos.update.json'])?.data;
  }
  if (ai && (ai.summary || aiTodos.length || ai.docEdits.length)) {
    log.aiEdits = { file: ai.path, summary: ai.summary ? { chars: ai.summary.length } : null, todos: { items: aiTodos, result: null }, docEdits: [] };
    if (aiTodos.length) {
      writeJson(path.join(dir, 'todos.ai-edits.json'), aiTodos);
      log.aiEdits.todos.result = larkIn(dir, ['minutes', '+todo', '--minute-token', b.manifest.minute_token, '--todos', '@todos.ai-edits.json'])?.data;
    }
  }
  writeChapterText(dir, edits);
  console.log(`妙记总结：${summaryText ? (ai?.summary ? '已按纠偏全文替换' : '已替换') : '无变化'}；待办：更新 ${specTodos.length + aiTodos.length} 条；章节：${edits.chapters.length} 章需手工改；关键词：${edits.keywordsChanged ? '需手工改' : '无变化'}（文本已落盘）`);
  // 3) docx：逐条行内替换（保真：cite、样式 span、br、block id 不动）
  for (const op of docxOps) {
    const tok = b.manifest.docs[op.doc];
    try {
      const r = lark(['docs', '+update', '--doc', tok, '--command', 'str_replace', '--pattern', op.pattern, '--content', op.content]);
      log.docx.push({ ...op, result: r.data?.result, ok: r.ok });
      console.log(`docx ${op.doc} ${op.id}：${r.data?.result || 'ok'}`);
    } catch (e) { log.docx.push({ ...op, ok: false, error: String(e.message).slice(0, 200) }); console.log(`docx ${op.doc} ${op.id}：失败 ${String(e.message).slice(0, 120)}`); }
  }
  // 4) 总结级纠偏的 docx 行内改写（词替换之后，顺序与 pre-flight 的模拟一致）
  for (const d of ai?.docEdits || []) {
    try {
      const r = lark(['docs', '+update', '--doc', b.manifest.docs[d.doc], '--command', 'str_replace', '--pattern', d.old, '--content', d.new]);
      log.aiEdits.docEdits.push({ id: d.id, doc: d.doc, old: d.old, new: d.new, result: r.data?.result, ok: r.ok });
      console.log(`docx ${d.doc} ${d.id}（总结级）：${r.data?.result || 'ok'}`);
    } catch (e) { log.aiEdits.docEdits.push({ id: d.id, doc: d.doc, old: d.old, new: d.new, ok: false, error: String(e.message).slice(0, 200) }); console.log(`docx ${d.doc} ${d.id}（总结级）：失败 ${String(e.message).slice(0, 120)}`); }
  }
  writeJson(path.join(dir, 'apply-log.json'), log);
  console.log(`写回日志：${path.join(dir, 'apply-log.json')}\n下一步：verify。`);
}

// ---------- verify：回读校验（只读） ----------
function cmdVerify() {
  const dir = path.resolve(need(args.dir, '需要 --dir <产物包目录>'));
  const b = loadBundle(dir);
  const { spec } = loadSpecOrPlan(dir, true);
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
  // 总结级纠偏的回读：docx 旧文 0 残留且新文在；待办内容与写入的一致
  const logP = path.join(dir, 'apply-log.json');
  const aiLog = fs.existsSync(logP) ? (readJson(logP).aiEdits || null) : null;
  let aiBad = [];
  const aiReport = [];
  if (aiLog) {
    const plainOf = Object.fromEntries(textsOf(liveBundle).map((t) => [t.key, t.plain]));
    const docs = aiLog.docEdits || [];
    aiBad = docs.filter((d) => d.ok === false || countAll(plainOf[d.doc], d.old) > 0 || !plainOf[d.doc].includes(d.new)).map((d) => `${d.id} ${d.doc}`);
    const items = aiLog.todos?.items || [];
    const liveTodos = after.artifacts.artifacts.todos || [];
    const todoBad = items.filter((it) => (liveTodos.find((t) => String(t.todo_id) === it.todo_id)?.content || '') !== it.content).map((it) => it.todo_id);
    aiReport.push(`- 总结级纠偏（ai-edits）：docx ${docs.length} 条，异常 ${aiBad.length} 处${aiBad.length ? `（${aiBad.join('、')}）` : ''}；待办 ${items.length} 条，不一致 ${todoBad.length} 条${todoBad.length ? `（${todoBad.join('、')}）` : ''}`);
  }
  const report = [
    '# 回读校验', '',
    `- 清单 ${items.length} 条：可写产物残留 ${blocking.length} 处；只读产物（章节/关键词）残留 ${residual.length - blocking.length} 处`,
    ...residual.map((r) => `  - ${READONLY_KEYS.includes(r.key) ? '○' : '✗'} ${r.id}：${r.key}×${r.n}`),
    `- docx 版本：文字记录 ${b.manifest.revisions['transcript-doc']} → ${after.transcriptDoc.revision_id}；智能纪要 ${b.manifest.revisions['minutes-doc']} → ${after.minutesDoc.revision_id}`,
    `- 结构计数差异：${struct.length ? struct.map((s) => `${s.doc} ${s.tag} ${s.before}→${s.after}`).join('；') + '（<b> 增多为加粗 run 拆分，渲染不变）' : '无'}`,
    `- 残留「说话人 N」：${(stripTags(after.transcriptDoc.content).match(/说话人\s?\d+/g) || []).length}`,
    fs.existsSync(summaryFile) ? `- 妙记总结与写回文本逐字一致：${summaryMatch}` : '- 妙记总结：本次未写回，不做一致性比对',
    ...aiReport,
    '- 只读产物的残留需在妙记页面手工改；派生图片（AI 白板、配图）须另看。',
  ];
  writeText(path.join(dir, 'verify.md'), `${report.join('\n')}\n`);
  console.log(report.join('\n'));
  process.exit(blocking.length || !summaryMatch || aiBad.length ? 1 : 0);
}

// ---------- speakers：查询与绑定妙记说话人（免疫 Git Bash MSYS 路径转换） ----------
function speakerList(token) {
  const r = lark(['api', 'GET', `/open-apis/minutes/v1/minutes/${token}/transcript/speakerlist`]);
  if (!r.ok) throw new Error(`查询 speakerlist 失败：${JSON.stringify(r).slice(0, 300)}`);
  return r.data?.speakers || [];
}
function cmdSpeakers() {
  let token = args.minutes && args.minutes !== true ? resolveMinute(args.minutes) : null;
  let dir = null;
  if (!token) {
    dir = path.resolve(need(args.dir, '需要 --dir <产物包目录> 或 --minutes <妙记URL|token>'));
    token = loadBundle(dir).manifest.minute_token;
  }
  if (!token) die('解析不出 minute_token');
  const speakers = (() => { try { return speakerList(token); } catch (e) { die(e.message, 1); } })();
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
  const after = speakerList(token);
  console.log(`\n回读说话人（${after.length}）：${after.map((s) => s.name).join('、')}`);
}

// ---------- 分发 ----------
if (CMD === 'prepare') cmdPrepare();
else if (CMD === 'fetch') cmdFetch();
else if (CMD === 'scan') cmdScan();
else if (CMD === 'align') cmdAlign();
else if (CMD === 'clips') cmdClips();
else if (CMD === 'plan') cmdPlan();
else if (CMD === 'payload') cmdPayload();
else if (CMD === 'apply') cmdApply();
else if (CMD === 'verify') cmdVerify();
else if (CMD === 'speakers') cmdSpeakers();
