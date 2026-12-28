#!/usr/bin/env node
// check-size.mjs — 检查交付的离线 HTML 单文件是否超过默认上限 10,000,000 字节。
// 用法：node scripts/check-size.mjs <交付文件.html>
// 退出码：0 未超限；1 超限；2 用法错误（不是 HTML 文件、文件不存在或为空）。
import { statSync } from "node:fs";
import { parseArgs } from "node:util";

const LIMIT = 10_000_000;

function usage(message) {
  console.error(`error: ${message}`);
  console.error("usage: node scripts/check-size.mjs <交付文件.html>");
  process.exit(2);
}

let positionals;
try {
  ({ positionals } = parseArgs({ args: process.argv.slice(2), allowPositionals: true, strict: true, options: {} }));
} catch (err) {
  usage(err.message);
}
if (positionals.length !== 1) usage("expected one <page.html>");
const [page] = positionals;

let size;
try {
  size = /\.html$/i.test(page) ? statSync(page).size : -1;
} catch {
  size = -1;
}
if (size <= 0) usage(size === 0 ? `Empty file: ${page}` : `Expected an HTML file: ${page}`);

const formatted = size.toLocaleString("en-US");
console.log(`${page}: ${formatted} / ${LIMIT.toLocaleString("en-US")} bytes`);
if (size > LIMIT) {
  console.log(
    `Over budget by ${(size - LIMIT).toLocaleString("en-US")} bytes. Remove redundant views or shorten clips first.`,
  );
  process.exit(1);
}
