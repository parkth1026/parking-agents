#!/usr/bin/env node
// validate-library.mjs — 库结构校验入口（AC-001 Verify [A]）
// 用法：node validate-library.mjs --full --library "exports/ai-vip-tweets"
// 退出码：0 通过 / 4 结构校验失败
import { parseArgs, loadConfig } from "./lib/config.mjs";
import { validateLibrary } from "./lib/validate.mjs";

const args = parseArgs(process.argv.slice(2));
const cfg = loadConfig(args);
const LIB = cfg.library_root;
const handles = (cfg.people || []).map((p) => p.handle);

const result = validateLibrary(LIB, { handles, full: args.full === true || args.full === "--full" });
if (result.ok) {
  console.log(`validate-library: 通过（${args.full ? "--full 深检" : "结构校验"}，${LIB}）`);
  process.exit(0);
}
console.error(`validate-library: 失败（exit 4），${result.errors.length} 项：`);
for (const e of result.errors) console.error("  - " + e);
process.exit(4);
