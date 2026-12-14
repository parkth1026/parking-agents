#!/usr/bin/env node

// 标准技能根部回归入口；黑盒用例放 scripts/ 下，逐个以子进程跑并汇总退出码。
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
// macOS 的临时目录常经由 /var 符号链接。让夹具使用物理路径，保留产品对符号链接的检查。
const env = { ...process.env, TMPDIR: realpathSync(tmpdir()) };
const suites = [
  'asking.test.mjs', 'session.test.mjs', 'contract-revision.test.mjs',
  'validate-goal-contract.test.mjs', 'export-dossier.test.mjs', 'delivery.test.mjs',
  'delivery-review-regression.test.mjs', 'grilling-ignore.test.mjs',
];
let failed = 0;
for (const suite of suites) {
  const res = spawnSync(process.execPath, [join(HERE, 'scripts', suite)], { stdio: 'inherit', env });
  if (res.status !== 0) failed = 1;
}
process.exit(failed);
