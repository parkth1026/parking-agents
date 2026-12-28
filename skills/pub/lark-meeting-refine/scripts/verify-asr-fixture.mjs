#!/usr/bin/env node
// 模式 B 纠错脚本回归门，三部分：
//   1. token 提取（scripts/tokens.mjs）：期望手工写在下方 TOKEN_CASES。
//   2. 合成产物包（tests/fixtures/asr/bundle，中性人名）经 scripts/asr-fix.mjs 的只读子命令（scan / plan /
//      align / clips / payload / apply 干跑）输出，须与手工核对后冻结的期望（tests/fixtures/asr/expected，
//      路径归一为 <TMP>/<FX>）逐字节一致。
//   3. L1 一键入口：另一份合成包经 prepare --dir（离线）与 clips --append 的输出，与冻结期望逐字一致。
//   4. 纯函数（scripts/asr-core.mjs，2026-12-09 复盘落地）：B 级证据、跨句拆半、word-replace 消息、失败记账、
//      词表 fail-closed、残留计数、期望态比对、docx 文本节点。期望手写在下方。
//   5. 证据门与跨句预检的退出码、新子命令（ctx / nodes / fill-ts / report）的冻结输出。
//   6. 同音扫描（sweep）在合成包上的分组；域环境 asr.python 里没有 pypinyin / jieba 时打印 SKIP。
// 本脚本只读期望文件，绝不重新生成它们。
// 不覆盖：fetch / prepare --minutes / apply --yes / verify / snapshot（需实网或飞书写权限），改这几条路径后须按
// references/fix-asr.md 用一场真实会议做只读验证并登记到 fixture-verification.md 附录二。
// 用法: node verify-asr-fixture.mjs   （cwd 任意，路径相对本文件解析；不调用 lark-cli）

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { minuteToken, docToken } from './tokens.mjs';
import * as core from './asr-core.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const fx = path.resolve(here, '..', 'tests', 'fixtures', 'asr');
const script = path.join(here, 'asr-fix.mjs');
const FILES = ['candidates.md', 'plan.json', '对照表.md', 'align.md', 'clips.json', 'apply-plan.json', 'summary.new.md', 'todos.update.json', '妙记章节修正文本.md'];
const L1_FILES = [['brief.md', 'prepare-brief.md'], ['clips.json', 'prepare-clips-append.json']];
const NEW_FILES = ['ctx.md', 'nodes.md', 'fill-ts.json', 'report.md'];

for (const f of [script, path.join(here, 'asr-core.mjs'), path.join(here, '..', 'extras', 'asr-python', 'homophone_sweep.py'), path.join(fx, 'bundle', 'manifest.json'), path.join(fx, 'sweep', 'bundle', 'miaoji-transcript.txt'), path.join(fx, 'sweep', 'env.json'), path.join(fx, 'bundle', 'manifest.json'), path.join(fx, 'env.json'), path.join(fx, 'replacements.json'), path.join(fx, 'second.json'), path.join(fx, 'report', 'verify.json'), path.join(fx, 'report', 'apply-log.json'), ...[...FILES, ...L1_FILES.map((x) => x[1]), ...NEW_FILES].map((f) => path.join(fx, 'expected', f))]) {
  if (!fs.existsSync(f)) { console.error(`缺少 ${f}`); process.exit(2); }
}
let failed = false;
const fail = (msg) => { console.error(msg); failed = true; };

// ---------- 1. token 提取（2026-12-09：docToken 曾对无捕获组正则取 [1]，恒为 undefined） ----------
const TOKEN_CASES = [ // [输入, 期望妙记 token, 期望 docx token]
  ['https://example.feishu.cn/minutes/obcna1b2c3d4e5f6g7h8i9j0', 'obcna1b2c3d4e5f6g7h8i9j0', 'obcna1b2c3d4e5f6g7h8i9j0'],
  ['obcna1b2c3d4e5f6g7h8i9j0', 'obcna1b2c3d4e5f6g7h8i9j0', 'obcna1b2c3d4e5f6g7h8i9j0'],
  ['https://example.feishu.cn/docx/Ab3dE5fGh7jKl9mN0pQrStUvW?dcuId=7000000000000000001', undefined, 'Ab3dE5fGh7jKl9mN0pQrStUvW'],
  ['李小明', undefined, undefined], // 既不是链接也不是 token
];
for (const [v, minute, doc] of TOKEN_CASES) {
  if (minuteToken(v) !== minute || docToken(v) !== doc) fail(`FAIL [tokens]: ${v} → minute ${minuteToken(v)} / doc ${docToken(v)}`);
}
if (!failed) console.log(`ok [tokens]: ${TOKEN_CASES.length} 例`);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'asr-gate-'));
const fxSlashes = fx.replace(/\\/g, '/');
// 路径归一后逐字比对；plan.json 去掉 generated_at
const compare = (dir, f, expectedName) => {
  const actualPath = path.join(dir, f);
  if (!fs.existsSync(actualPath)) { fail(`FAIL [${expectedName}]: 未生成`); return; }
  let actual = fs.readFileSync(actualPath, 'utf8').split(dir).join('<TMP>').split(tmp).join('<TMP>').split(fx).join('<FX>').split(fxSlashes).join('<FX>');
  if (f === 'plan.json') { const o = JSON.parse(actual); delete o.generated_at; actual = `${JSON.stringify(o, null, 1)}\n`; }
  const expected = fs.readFileSync(path.join(fx, 'expected', expectedName), 'utf8');
  if (actual === expected) { console.log(`ok [${expectedName}]: ${actual.length} 字符逐字一致`); return; }
  let i = 0;
  while (i < actual.length && i < expected.length && actual[i] === expected[i]) i++;
  fail(`FAIL [${expectedName}]: 不一致（actual ${actual.length} / expected ${expected.length} 字符，首差异 offset ${i}）`);
  console.error(`  actual:   ${JSON.stringify(actual.slice(Math.max(0, i - 30), i + 30))}`);
  console.error(`  expected: ${JSON.stringify(expected.slice(Math.max(0, i - 30), i + 30))}`);
};
try {
  const run = (a) => execFileSync(process.execPath, [script, ...a], { encoding: 'utf8', cwd: tmp, stdio: ['ignore', 'pipe', 'inherit'] });
  const dir = path.join(tmp, 'bundle');
  fs.cpSync(path.join(fx, 'bundle'), dir, { recursive: true });
  run(['scan', '--dir', dir, '--env', path.join(fx, 'env.json')]);
  run(['plan', '--dir', dir, '--spec', path.join(fx, 'replacements.json')]);
  run(['align', '--dir', dir, '--second', path.join(fx, 'second.json')]);
  run(['clips', '--dir', dir, '--at', '00:00:14@Isaac, USDCraft;00:03:12']);
  run(['payload', '--dir', dir]);
  run(['apply', '--dir', dir]); // 无 --yes：干跑，只打印
  for (const f of FILES) compare(dir, f, f);

  // ---------- 3. L1 一键入口：离线 prepare，再追加一条手工片段（编号须接在自动片段之后） ----------
  const l1 = path.join(tmp, 'l1');
  fs.cpSync(path.join(fx, 'bundle'), l1, { recursive: true });
  run(['prepare', '--dir', l1, '--env', path.join(fx, 'env.json')]);
  run(['clips', '--dir', l1, '--at', '00:00:11', '--append']);
  for (const [f, name] of L1_FILES) compare(l1, f, name);

  // ---------- 4. 纯函数（scripts/asr-core.mjs）：期望手写 ----------
  const eq = (name, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) fail(`FAIL [core: ${name}]: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`); };
  // B 级证据：缺了拒绝；ctx 型写明理由即过；audio 型要两路都给出新读法（回声与单路都不算）
  eq('B 无证据 → 拒绝', core.checkEvidence({ grade: 'B', old: '甲', new: '乙' }, { clips: [] }).hard, true);
  eq('ctx 证据 → 通过', core.checkEvidence({ grade: 'B', old: '甲', new: '乙', evidence: { type: 'ctx', why: '语义唯一' } }, { clips: [] }).ok, true);
  eq('ctx 证据缺 why → 拒绝', core.checkEvidence({ grade: 'B', old: '甲', new: '乙', evidence: { type: 'ctx' } }, { clips: [] }).hard, true);
  const cache = { clips: [
    { id: 'C01', start: 10, end: 20, feishu: '用甲做', whisperNone: '用乙做', whisperHint: null, paraformer: '用乙做' },
    { id: 'C02', start: 30, end: 40, feishu: '用丙做', whisperNone: '用丙做', whisperHint: null, paraformer: '用丙做' },
  ] };
  eq('audio 两路给出 → 通过', core.checkEvidence({ grade: 'B', old: '甲', new: '乙', evidence: { type: 'audio', ts: '00:00:12' } }, cache).ok, true);
  eq('audio 两路回声 → 不通过', core.checkEvidence({ grade: 'B', old: '丙', new: '丁', evidence: { type: 'audio', ts: '00:00:35' } }, cache).ok, false);
  eq('audio 只有一路 → 不通过', core.checkEvidence({ grade: 'B', old: '甲', new: '乙', evidence: { type: 'audio', ts: '00:00:12' } }, { clips: [{ ...cache.clips[0], paraformer: '用甲做' }] }).ok, false);
  eq('audio 没有缓存 → 不通过', core.checkEvidence({ grade: 'B', old: '甲', new: '乙', evidence: { type: 'audio', ts: '00:00:12' } }, { clips: [] }).ok, false);
  // 提示词回声：带提示的变体只重复了提示词，不算 Whisper 给出读法（2026-12-10 真实线索：hint「上量」的输出是「会上提到了上量。」）
  eq('回声判定', [core.isEcho('会上提到了上量。', '上量'), core.isEcho('会议录音。会上提到了上量。', '上量'), core.isEcho('上量', '上量'), core.isEcho('', '上量'), core.isEcho(null, '上量'), core.isEcho('相当于把动捕和编排动作做成技术设施了。', '动捕')], [true, true, true, true, true, false]);
  const echoClip = { ...cache.clips[0], whisperNone: '用甲做', whisperHint: '会上提到了乙。', hint: '乙' };
  eq('audio hint 变体是回声 → 不通过', core.checkEvidence({ grade: 'B', old: '甲', new: '乙', evidence: { type: 'audio', ts: '00:00:12' } }, { clips: [echoClip] }).ok, false);
  eq('audio hint 变体是真转写 → 通过', core.checkEvidence({ grade: 'B', old: '甲', new: '乙', evidence: { type: 'audio', ts: '00:00:12' } }, { clips: [{ ...echoClip, whisperHint: '这个是用乙做的' }] }).ok, true);
  eq('audio 无提示变体给出、hint 变体是回声 → 仍通过', core.checkEvidence({ grade: 'B', old: '甲', new: '乙', evidence: { type: 'audio', ts: '00:00:12' } }, { clips: [{ ...echoClip, whisperNone: '用乙做' }] }).ok, true);
  // 引擎给出读法的归一：去标点与大小写；纯数字接受中文逐位读法；纯拉丁短词要求两侧不是拉丁字母（2026-12-09 重放）
  eq('读法归一', [core.givesReading('快慢系统012吗', core.evKey('0、1、2')), core.givesReading('就是四幺七三零九的', '417309'), core.givesReading('this is cross', 'os'), core.givesReading('这个 map', 'map'), core.givesReading('USC Crab', 'usdcraft'), core.givesReading('用 USD Craft 做', 'usdcraft')], [true, true, false, true, false, true]);
  eq('A 级不要证据', core.checkEvidence({ grade: 'A', old: '甲', new: '乙' }, { clips: [] }).ok, true);
  // 跨句拆半
  eq('跨句拆半', core.crossSentence('转化成甲。 乙的用户'), { left: '转化成甲。', right: '乙的用户' });
  eq('不跨句', core.crossSentence('转化成甲 乙的用户'), null);
  // word-replace 消息：词里可含句点与全角逗号
  eq('消息解析', core.parseWordReplaceMessage('Succeeded: 甲, 41730.9, 不需要AP，; Failed: 乙, 丙. Do not reprocess words that already succeeded.'), { succeeded: ['甲', '41730.9', '不需要AP，'], failed: ['乙', '丙'] });
  eq('空消息', core.parseWordReplaceMessage(''), null);
  eq('Failed none 不算失败', core.parseWordReplaceMessage('Succeeded: 甲; Failed: none.'), { succeeded: ['甲'], failed: [] });
  eq('Failed none 不记账', core.failuresOf({ miaojiWords: { message: 'Succeeded: 甲; Failed: none.' } }).miaoji, []);
  eq('docx 标题解析', core.docTitle({ data: { document: { content: '<title>智能纪要：项目&#39;会 2026年12月21日</title>' } } }), "智能纪要：项目'会 2026年12月21日");
  eq('apply 日志保留说话人绑定', core.mergeApplyLog({ speakers: { pairs: [{ from: 'Speaker 1', to_user_id: 'ou_x' }] } }, { mode: 'live' }).speakers?.pairs?.[0]?.to_user_id, 'ou_x');
  eq('完成态', [core.completionState({ readonlyResidual: 6 }), core.completionState({}), core.completionState({ mismatch: 1 })], [
    { complete: false, failedCount: 0, readonlyResidual: 6, status: 'INCOMPLETE（只读产物（章节/关键词）残留 6 处）' },
    { complete: true, failedCount: 0, readonlyResidual: 0, status: 'COMPLETE' },
    { complete: false, failedCount: 1, readonlyResidual: 0, status: 'INCOMPLETE（校验未过 1 项）' },
  ]);
  // 失败记账：重试没有返回消息按未成功处理；跳过的（跨标签）单列
  const f0 = core.failuresOf({ miaojiWords: { message: 'Succeeded: 甲; Failed: 乙. Do not reprocess words that already succeeded.', retry: { words: [{ source_word: '乙', target_word: '丁' }], message: '' } }, docx: [{ doc: 'transcript-doc', id: 'T1', pattern: '甲', ok: true }, { doc: 'transcript-doc', id: 'T2', pattern: '乙', ok: false }, { doc: 'minutes-doc', id: 'T3', skipped: 'pattern 跨标签，需 block 级编辑' }], aiEdits: { docEdits: [{ id: 'S1', doc: 'minutes-doc', old: 'a', new: 'b', ok: false }] } });
  eq('失败记账', { miaoji: f0.miaoji, docx: f0.docx.map((d) => d.id), ai: f0.ai.map((d) => d.id), unknown: f0.miaojiUnknown }, { miaoji: ['乙'], docx: ['T2'], ai: ['S1'], unknown: true });
  // 词表 fail-closed
  eq('词表判定', [core.glossaryConfirmed({ wrong: 'a', right: 'b', evidence: 'x' }), core.glossaryConfirmed({ wrong: 'a', right: 'b', evidence: { source: 'y' } }), core.glossaryConfirmed({ wrong: 'a', right: 'b' }), core.glossaryConfirmed({ wrong: 'a', right: 'b', evidence: 'x', note: '视语境：可能是真表格' }), core.glossaryConfirmed({ wrong: 'a', right: 'b', evidence: {} })], [true, true, false, false, false]);
  // 残留计数：新词包含旧词、追加式改写都不算残留
  eq('残留计数', [core.residualCount('谢俊明来了', '俊明', '谢俊明'), core.residualCount('俊明和谢俊明来了', '俊明', '谢俊明'), core.residualCount('现有工具复用（未实测）', '现有工具复用', '现有工具复用（未实测）')], [0, 1, 0]);
  // 期望态：留底 + 已成功的操作
  const preTexts = [
    { key: 'miaoji-transcript', text: '00:00:01 甲\n用俊明做。', plain: '00:00:01 甲\n用俊明做。' },
    { key: 'minutes-doc', text: '<p>现有工具复用</p>', plain: '现有工具复用' },
    { key: 'summary', text: '俊明负责', plain: '俊明负责' },
    { key: 'todo', text: '俊明 输出', plain: '俊明 输出', items: [{ todo_id: '1', content: '俊明 输出' }] },
  ];
  const items0 = [
    { id: 'A', old: '俊明', new: '谢俊明', targets: [{ key: 'miaoji-transcript', plain: 1 }, { key: 'summary', plain: 1 }, { key: 'todo', plain: 1 }] },
    { id: 'B', old: '现有工具复用', new: '现有工具复用（未实测）', targets: [{ key: 'minutes-doc', plain: 1 }] },
  ];
  const exp0 = core.expectedState(preTexts, items0, null, () => true);
  // 实况的时间戳被重算、汉字与拉丁之间被重新加空格：归一后仍应一致（docx 传纯文本）
  eq('期望态比对通过', [core.compareState(exp0['miaoji-transcript'], '甲 00:00:02.100\n用谢俊明做。'), core.compareState(exp0.summary, '谢俊明负责'), core.compareState(exp0.todo, { items: [{ todo_id: '1', content: '谢俊明 输出' }] }), core.compareState(exp0['minutes-doc'], '现有工具复用（未实测）')], [null, null, null, null]);
  eq('期望态抓到真残留', core.compareState(exp0.summary, '俊明负责') !== null, true);
  eq('期望态抓到少改', core.compareState(exp0['minutes-doc'], '现有工具复用') !== null, true);
  eq('期望态抓到待办漏改', core.compareState(exp0.todo, { items: [{ todo_id: '1', content: '俊明 输出' }] }) !== null, true);
  // docx 文本节点：行内标签并入、关闭标签后的文字不丢、<br/> 记换行、实体还原
  eq('docx 节点', core.docxNodes('<h1>题</h1><p><cite index="1"/>正文<b>加粗</b>后续&#39;文字<br/>第二行</p><callout><p>块内</p></callout>'), [{ i: 0, tag: 'h1', text: '题' }, { i: 1, tag: 'p', text: "正文加粗后续'文字\n第二行" }, { i: 2, tag: 'p', text: '块内' }]);
  // 说话人标签：只改段首（名字后紧跟时间戳），正文里的同名串与「Speaker 20」不动
  eq('说话人标签改名', core.renameSpeakerLabels('甲 00:00:01.000 \n正文提到 Speaker 2。\nSpeaker 2 00:00:05.000 \n说话\nSpeaker 20 00:00:09.000 \n另一段', { 'Speaker 2': '吕书鹏' }), '甲 00:00:01.000 \n正文提到 Speaker 2。\n吕书鹏 00:00:05.000 \n说话\nSpeaker 20 00:00:09.000 \n另一段');
  // 标签对照按段位置：同一个留底标签在实况对应两个名字的对不上；段数不同直接放弃
  const preT = 'Speaker 2 00:00:01.000 \n甲\nSpeaker 2 00:00:05.000 \n乙\nSpeaker 3 00:00:09.000 \n丙';
  eq('标签对照', [core.speakerLabelMap(preT, '吕书鹏 00:00:01.100 \n甲\n吕书鹏 00:00:05.100 \n乙\n张凯伦 00:00:09.100 \n丙'), core.speakerLabelMap(preT, '吕书鹏 00:00:01.100 \n甲\n张凯伦 00:00:05.100 \n乙\n张凯伦 00:00:09.100 \n丙'), core.speakerLabelMap(preT, '吕书鹏 00:00:01.100 \n甲')], [{ map: { 'Speaker 2': '吕书鹏', 'Speaker 3': '张凯伦' }, conflicts: [], sameCount: true }, { map: { 'Speaker 3': '张凯伦' }, conflicts: ['Speaker 2'], sameCount: true }, { map: {}, conflicts: ['段数不一致，无法按位置对照'], sameCount: false }]);
  if (!failed) console.log('ok [core]: 纯函数用例全过');

  // ---------- 5. 证据门 / 跨句预检的退出码；新子命令的冻结输出 ----------
  const runStatus = (a) => { try { return { status: 0, out: execFileSync(process.execPath, [script, ...a], { encoding: 'utf8', cwd: tmp, stdio: ['ignore', 'pipe', 'pipe'] }) }; } catch (e) { return { status: e.status, out: `${e.stdout || ''}${e.stderr || ''}` }; } };
  const spec0 = JSON.parse(fs.readFileSync(path.join(fx, 'replacements.json'), 'utf8'));
  const writeSpec = (name, items) => { const p = path.join(tmp, name); fs.writeFileSync(p, `${JSON.stringify(items, null, 1)}\n`); return p; };
  const d5 = path.join(tmp, 'b5'); fs.cpSync(path.join(fx, 'bundle'), d5, { recursive: true });
  // B 级缺 evidence：plan 退出码 2，一个字都不写
  let r = runStatus(['plan', '--dir', d5, '--spec', writeSpec('noev.json', spec0.map(({ evidence, ...it }) => it))]);
  if (r.status !== 2 || !r.out.includes('B 级条目证据不全') || !r.out.includes('T03')) fail(`FAIL [plan 缺证据]: status ${r.status}；${r.out.slice(0, 160)}`);
  // 音频型证据在缓存里核对不上（本夹具没有 recheck 缓存）：退出码 1、状态 DOWNGRADED；干跑不发它的词对
  const audio = writeSpec('audio.json', spec0.map((it) => (it.id === 'T04' ? { ...it, evidence: { type: 'audio', ts: '00:03:11' } } : it)));
  r = runStatus(['plan', '--dir', d5, '--spec', audio]);
  if (r.status !== 1 || !r.out.includes('DOWNGRADED') || !r.out.includes('B 级证据未通过')) fail(`FAIL [plan 音频证据未通过]: status ${r.status}；${r.out.slice(0, 200)}`);
  r = runStatus(['apply', '--dir', d5, '--spec', audio]);
  const ap = JSON.parse(fs.readFileSync(path.join(d5, 'apply-plan.json'), 'utf8'));
  if (ap.words.some((w) => w.source_word === 'ADS') || !r.out.includes('不写回 1 条：T04')) fail(`FAIL [apply 干跑排除降级条目]: ${r.out.slice(0, 200)}`);
  // 跨句：plan 提示拆半；干跑不发该词对
  const d6 = path.join(tmp, 'b6'); fs.cpSync(path.join(fx, 'bundle'), d6, { recursive: true });
  fs.appendFileSync(path.join(d6, 'miaoji-transcript.txt'), '\n王小芳 00:03:40.000 \n转化成OI。 s 的全量用户很多。\n');
  const cross = writeSpec('cross.json', [{ id: 'X01', old: '转化成OI。 s 的全量用户', new: '转化成 OS 的全量用户', grade: 'A' }]);
  r = runStatus(['plan', '--dir', d6, '--spec', cross]);
  if (!r.out.includes('妙记跨句') || !r.out.includes('旧「转化成OI。」、旧「s 的全量用户」')) fail(`FAIL [plan 跨句预检]: ${r.out.slice(0, 240)}`);
  r = runStatus(['apply', '--dir', d6, '--spec', cross]);
  if (JSON.parse(fs.readFileSync(path.join(d6, 'apply-plan.json'), 'utf8')).words.length !== 0 || !r.out.includes('妙记跨句，不发词对')) fail(`FAIL [apply 干跑不发跨句词对]: ${r.out.slice(0, 240)}`);
  // 提示词回声（端到端，带 recheck 缓存）：缓存里带提示的变体只重复了提示词「会上提到了Alias。」，不算 Whisper 给出新读法 → 降 C 级；
  // 再放一条两路都给出新读法的片段 → 通过
  const d9 = path.join(tmp, 'b9'); fs.cpSync(path.join(fx, 'bundle'), d9, { recursive: true });
  fs.mkdirSync(path.join(d9, 'recheck-work'), { recursive: true });
  fs.writeFileSync(path.join(d9, 'clips.json'), JSON.stringify([{ id: 'C90', start: 190, end: 196, hint: 'Alias' }, { id: 'C91', start: 189, end: 194, hint: 'Alias' }]));
  const cache9 = (clips) => {
    fs.writeFileSync(path.join(d9, 'recheck-work', 'recheck-whisper.json'), JSON.stringify({ model: 'x', device: 'cpu', compute: 'int8', secs: 1, clips: Object.fromEntries(clips.map(([id, v]) => [id, v])), meta: Object.fromEntries(clips.map(([id]) => [id, { start: id === 'C90' ? 190 : 189, end: id === 'C90' ? 196 : 194, hint: 'Alias' }])) }));
    fs.writeFileSync(path.join(d9, 'recheck-work', 'recheck-paraformer.json'), JSON.stringify(Object.fromEntries(clips.map(([id, v]) => [id, v.para]))));
  };
  cache9([['C90', { none: '人家 ADS 都是要用的', hint: '会上提到了Alias。', para: '人家 ADS 都是要用的' }]]);
  r = runStatus(['plan', '--dir', d9, '--spec', audio]);
  if (r.status !== 1 || !r.out.includes('DOWNGRADED') || !r.out.includes('C90：whisper 未给出「Alias」')) fail(`FAIL [plan 回声不算读法]: status ${r.status}；${r.out.slice(0, 240)}`);
  cache9([['C90', { none: '人家 ADS 都是要用的', hint: '会上提到了Alias。', para: '人家 ADS 都是要用的' }], ['C91', { none: '人家 Alias 都是要用的', hint: null, para: '人家 Alias 都是要用的' }]]);
  r = runStatus(['plan', '--dir', d9, '--spec', audio]);
  if (r.status !== 0 || r.out.includes('DOWNGRADED')) fail(`FAIL [plan 两路给出新读法 → 通过]: status ${r.status}；${r.out.slice(0, 240)}`);
  if (!failed) console.log('ok [gate]: 证据门（含提示词回声）与跨句预检的退出码、干跑排除均符合');
  const d7 = path.join(tmp, 'b7'); fs.cpSync(path.join(fx, 'bundle'), d7, { recursive: true });
  run(['ctx', '--dir', d7, '--find', 'ADS;Isec', '--out', path.join(d7, 'ctx.md')]);
  run(['nodes', '--dir', d7, '--doc', 'transcript-doc', '--out', path.join(d7, 'nodes.md')]);
  run(['fill-ts', '--dir', d7, '--spec', path.join(fx, 'replacements.json'), '--out', path.join(d7, 'fill-ts.json')]);
  for (const f of ['ctx.md', 'nodes.md', 'fill-ts.json']) compare(d7, f, f);
  // report：用冻结的 verify.json / apply-log.json 合成一轮写回后的目录
  const d8 = path.join(tmp, 'b8'); fs.mkdirSync(d8);
  for (const [src, dst] of [[path.join(fx, 'bundle', 'manifest.json'), 'manifest.json'], [path.join(fx, 'report', 'verify.json'), 'verify.json'], [path.join(fx, 'report', 'apply-log.json'), 'apply-log.json']]) fs.copyFileSync(src, path.join(d8, dst));
  r = runStatus(['report', '--dir', d8]);
  if (r.status !== 3) fail(`FAIL [report 不完整退出码]: status ${r.status}；${r.out.slice(0, 200)}`);
  compare(d8, '写回报告.md', 'report.md');

  // ---------- 6. 同音扫描：合成包的分组（需域环境 asr.python 里有 pypinyin + jieba；没有则打印 SKIP） ----------
  const homeEnv = path.join(os.homedir(), '.config', 'parking-agents', 'lark-meeting-refine.json');
  let py = 'python';
  if (fs.existsSync(homeEnv)) { try { py = (JSON.parse(fs.readFileSync(homeEnv, 'utf8')).asr || {}).python || py; } catch { /* 域文件不是合法 JSON 时按默认解释器 */ } }
  let hasDeps = false;
  try { execFileSync(py, ['-I', '-c', 'import pypinyin, jieba'], { stdio: 'ignore' }); hasDeps = true; } catch { /* 没装依赖 */ }
  if (!hasDeps) console.log(`SKIP [sweep]: ${py} 里没有 pypinyin / jieba，同音扫描用例未跑`);
  else {
    const d9 = path.join(tmp, 'b9'); fs.cpSync(path.join(fx, 'sweep', 'bundle'), d9, { recursive: true });
    // jieba 会往 stderr 打加载日志：这里不外传，保持门的输出干净
    const out = execFileSync(process.execPath, [script, 'sweep', '--dir', d9, '--env', path.join(fx, 'sweep', 'env.json'), '--fuzzy'], { encoding: 'utf8', cwd: tmp, stdio: ['ignore', 'pipe', 'pipe'] });
    const section = (name) => { const a = out.indexOf(`## ${name}`); if (a < 0) return ''; const b = out.indexOf('\n## ', a + 1); return out.slice(a, b < 0 ? undefined : b); };
    const row = (s, w) => s.split('\n').find((l) => l.startsWith(`| ${w} |`)) || '';
    const hiS = section('高置信候选'), loS = section('低置信候选');
    // 高置信表：未处理的 后续链 / 假爪，已处理的 巨神（替换清单）/ 云际（词表）
    for (const [w, done, term] of [['后续链', false, '后训练'], ['假爪', false, '夹爪'], ['巨神', true, '具身'], ['云际', true, '云迹']]) {
      const r = row(hiS, w);
      if (!r || !r.includes(term) || r.includes('已处理') !== done) fail(`FAIL [sweep 高置信 ${w}]: ${r || '缺行'}`);
    }
    if (row(hiS, '续链')) fail(`FAIL [sweep]: 长窗命中后，它内部的短窗又报了一次：${row(hiS, '续链')}`);
    // 低置信表：跨词碎片（本体|公司、开始|尝试）
    for (const w of ['体公', '始尝']) { const r = row(loS, w); if (!r.includes('碎片：跨词')) fail(`FAIL [sweep 低置信 ${w}]: ${r || '缺行'}`); }
    if (!out.includes('方向要人判')) fail('FAIL [sweep]: 缺「方向要人判」提示');
    if (!failed) console.log('ok [sweep]: 合成包 6 个候选分组正确（高置信 4、低置信 2，其中已处理 2）');
  }
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
process.exit(failed ? 1 : 0);
