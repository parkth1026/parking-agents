#!/usr/bin/env node
// 转发到 engineering-canon 的 canon.mjs，参数、输出与退出码原样透传。
// 找不到 engineering-canon 时输出 CANON_MISSING，退出码 1。
import { spawnSync } from "node:child_process";
import { locateCanon } from "./lib/locate-canon.mjs";

const canon = locateCanon();
if (!canon) {
  process.stdout.write(JSON.stringify({ status: "CANON_MISSING", message: "未找到 engineering-canon：共享知识库未安装" }) + "\n");
  process.exit(1);
}
const r = spawnSync(process.execPath, [canon, ...process.argv.slice(2)], { stdio: "inherit" });
process.exit(r.status ?? 1);
