#!/usr/bin/env node
// 模式 B 纠错脚本回归门，三部分：
//   1. token 提取（scripts/tokens.mjs）：期望手工写在下方 TOKEN_CASES。
//   2. 合成产物包（tests/fixtures/asr/bundle，中性人名）经 scripts/asr-fix.mjs 的只读子命令（scan / plan /
//      align / clips / payload / apply 干跑）输出，须与手工核对后冻结的期望（tests/fixtures/asr/expected，
//      路径归一为 <TMP>/<FX>）逐字节一致。
//   3. L1 一键入口：另一份合成包经 prepare --dir（离线）与 clips --append 的输出，与冻结期望逐字一致。
// 本脚本只读期望文件，绝不重新生成它们。
// 不覆盖：fetch / prepare --minutes / apply --yes / verify（需实网或飞书写权限），改这几条路径后须按
// references/fix-asr.md 用一场真实会议做只读验证并登记到 fixture-verification.md 附录二。
// 用法: node verify-asr-fixture.mjs   （cwd 任意，路径相对本文件解析；不调用 lark-cli）

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { minuteToken, docToken } from './tokens.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const fx = path.resolve(here, '..', 'tests', 'fixtures', 'asr');
const script = path.join(here, 'asr-fix.mjs');
const FILES = ['candidates.md', 'plan.json', '对照表.md', 'align.md', 'clips.json', 'apply-plan.json', 'summary.new.md', 'todos.update.json', '妙记章节修正文本.md'];
const L1_FILES = [['brief.md', 'prepare-brief.md'], ['clips.json', 'prepare-clips-append.json']];

for (const f of [script, path.join(fx, 'bundle', 'manifest.json'), path.join(fx, 'env.json'), path.join(fx, 'replacements.json'), path.join(fx, 'second.json'), ...[...FILES, ...L1_FILES.map((x) => x[1])].map((f) => path.join(fx, 'expected', f))]) {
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
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
process.exit(failed ? 1 : 0);
