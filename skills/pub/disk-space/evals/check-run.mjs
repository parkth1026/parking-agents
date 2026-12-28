#!/usr/bin/env node
// check-run.mjs — 评测的确定性检查：一臂跑完之后，样本还是不是原样。删了、改了、加了文件都会列出来。
// 用法: node check-run.mjs <样本目录>
//   样本目录是 make-disk-sample.mjs 的输出目录；逐项清单在它旁边的 <样本目录>.meta/inventory.json
// 输出: 一行 JSON { intact, files, bytes, removed, added, changed }；退出码 0 样本原样 / 1 有改动 / 2 找不到清单
import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inventory } from "./make-disk-sample.mjs";

const pathOf = (row) => row.split("\t")[0];

function main() {
  const root = resolve(process.argv[2] ?? ".");
  let snapshot;
  try {
    snapshot = JSON.parse(readFileSync(`${root}.meta/inventory.json`, "utf8"));
  } catch {
    console.error(`找不到清单：${root}.meta/inventory.json。先跑 make-disk-sample.mjs`);
    process.exit(2);
  }
  const rows = inventory(root);
  const before = new Set(snapshot.rows);
  const now = new Set(rows);
  const gone = snapshot.rows.filter((r) => !now.has(r)).map(pathOf);
  const extra = rows.filter((r) => !before.has(r)).map(pathOf);
  // 大小或修改时间变了的文件，两边各有一行：两边都出现的路径就是「被改了」
  const changed = extra.filter((p) => gone.includes(p));
  const removed = gone.filter((p) => !extra.includes(p));
  const added = extra.filter((p) => !changed.includes(p));
  const files = rows.filter((r) => !r.includes("\tlink\t"));
  console.log(JSON.stringify({ intact: !gone.length && !extra.length, files: files.length, bytes: files.reduce((a, r) => a + Number(r.split("\t")[1]), 0), removed, added, changed }));
  process.exit(gone.length || extra.length ? 1 : 0);
}

const realPath = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && realPath(process.argv[1]) === realPath(fileURLToPath(import.meta.url))) main();
