#!/usr/bin/env node
// render-fixture.mjs — 黄金例渲染入口（D-01 / AC-005 Verify [B]）
// 输入一份真实 fxtwitter 响应 JSON，走与管线完全相同的 writeTweetFiles 路径渲染条目到输出目录。
// 用法：node render-fixture.mjs --input <fxtwitter.json> --out <dir> --now "2026-10-03T15:00:00+08:00" [--transport replay:<dir>]
import { existsSync, readFileSync } from "node:fs";
import { parseArgs } from "./lib/config.mjs";
import { createTransport } from "./lib/transport.mjs";
import { writeTweetFiles } from "./lib/archive.mjs";
import { localISO } from "./lib/util.mjs";
import { renderQuoteMd } from "./lib/render.mjs";
import { canonicalJSON } from "./lib/util.mjs";

const args = parseArgs(process.argv.slice(2));
if (!args.input || !args.out) {
  console.error("用法：--input <fxtwitter.json> --out <dir> [--now ISO] [--transport replay:<dir>]");
  process.exit(2);
}
const raw = JSON.parse(readFileSync(args.input, "utf8"));
const tweet = raw.tweet;
if (!tweet) { console.error("input 无 tweet 字段"); process.exit(2); }
const now = typeof args.now === "string" ? args.now : localISO();
const cfg = { http: { media_delay_ms: 0 } };
const transport = createTransport(typeof args.transport === "string" ? args.transport : "live");
const person = { handle: tweet.author.screen_name, display_name: "" };

await writeTweetFiles({ transport, cfg, now }, person, tweet, raw, args.out, "tweet.md");
console.log(`rendered → ${args.out}`);
