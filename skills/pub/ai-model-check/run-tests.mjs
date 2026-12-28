#!/usr/bin/env node
// ai-model-check 回归测试入口：依次跑三个模块的测试并汇总；任何一套失败则退出码 1。零网络、零额度。
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const FILES = ["tests/identity-tests.mjs", "tests/degrade-tests.mjs", "tests/env-tests.mjs"];

const results = FILES.map((file) => {
  const r = spawnSync(process.execPath, [file], { cwd: ROOT, stdio: "inherit" });
  return { file, code: r.status ?? 1 };
});

console.log("\n== 汇总 ==");
for (const r of results) console.log(`${r.code === 0 ? "PASS" : `FAIL (exit ${r.code})`}  ${join(ROOT, r.file)}`);
const failed = results.filter((r) => r.code !== 0).length;
console.log(`${results.length - failed}/${results.length} suites passed`);
process.exitCode = failed ? 1 : 0;
