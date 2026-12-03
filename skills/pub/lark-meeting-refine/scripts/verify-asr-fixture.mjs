#!/usr/bin/env node
// 模式 B 纠错脚本回归门：合成产物包（tests/fixtures/asr/bundle，中性人名）经 scripts/asr-fix.mjs 的
// 只读子命令（scan / plan / align / clips / payload / apply 干跑）输出，须与手工核对后冻结的期望
// （tests/fixtures/asr/expected，路径归一为 <TMP>/<FX>）逐字节一致。本脚本只读期望文件，绝不重新生成它们。
// 不覆盖：fetch / apply --yes / verify（需飞书写权限与实网），改这三条路径后须按 references/fix-asr.md
// 用一场真实会议做只读验证并登记到 fixture-verification.md 附录二。
// 用法: node verify-asr-fixture.mjs   （cwd 任意，路径相对本文件解析；不调用 lark-cli）

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const fx = path.resolve(here, '..', 'tests', 'fixtures', 'asr');
const script = path.join(here, 'asr-fix.mjs');
const FILES = ['candidates.md', 'plan.json', '对照表.md', 'align.md', 'clips.json', 'apply-plan.json', 'summary.new.md', 'todos.update.json', '妙记章节修正文本.md'];

for (const f of [script, path.join(fx, 'bundle', 'manifest.json'), path.join(fx, 'env.json'), path.join(fx, 'replacements.json'), path.join(fx, 'second.json'), ...FILES.map((f) => path.join(fx, 'expected', f))]) {
  if (!fs.existsSync(f)) { console.error(`缺少 ${f}`); process.exit(2); }
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'asr-gate-'));
let failed = false;
try {
  const dir = path.join(tmp, 'bundle');
  fs.cpSync(path.join(fx, 'bundle'), dir, { recursive: true });
  const run = (a) => execFileSync(process.execPath, [script, ...a], { encoding: 'utf8', cwd: tmp, stdio: ['ignore', 'pipe', 'inherit'] });
  run(['scan', '--dir', dir, '--env', path.join(fx, 'env.json')]);
  run(['plan', '--dir', dir, '--spec', path.join(fx, 'replacements.json')]);
  run(['align', '--dir', dir, '--second', path.join(fx, 'second.json')]);
  run(['clips', '--dir', dir, '--at', '00:00:14@Isaac, USDCraft;00:03:12']);
  run(['payload', '--dir', dir]);
  run(['apply', '--dir', dir]); // 无 --yes：干跑，只打印
  const fxSlashes = fx.replace(/\\/g, '/');
  for (const f of FILES) {
    const actualPath = path.join(dir, f);
    if (!fs.existsSync(actualPath)) { console.error(`FAIL [${f}]: 未生成`); failed = true; continue; }
    let actual = fs.readFileSync(actualPath, 'utf8').split(dir).join('<TMP>').split(tmp).join('<TMP>').split(fx).join('<FX>').split(fxSlashes).join('<FX>');
    if (f === 'plan.json') { const o = JSON.parse(actual); delete o.generated_at; actual = `${JSON.stringify(o, null, 1)}\n`; }
    const expected = fs.readFileSync(path.join(fx, 'expected', f), 'utf8');
    if (actual === expected) { console.log(`ok [${f}]: ${actual.length} 字符逐字一致`); continue; }
    failed = true;
    let i = 0;
    while (i < actual.length && i < expected.length && actual[i] === expected[i]) i++;
    console.error(`FAIL [${f}]: 不一致（actual ${actual.length} / expected ${expected.length} 字符，首差异 offset ${i}）`);
    console.error(`  actual:   ${JSON.stringify(actual.slice(Math.max(0, i - 30), i + 30))}`);
    console.error(`  expected: ${JSON.stringify(expected.slice(Math.max(0, i - 30), i + 30))}`);
  }
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
process.exit(failed ? 1 : 0);
