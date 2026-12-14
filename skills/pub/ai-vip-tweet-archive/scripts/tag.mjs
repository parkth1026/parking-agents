#!/usr/bin/env node
// tag.mjs — LLM 打标与中文心得的唯一入口（agent 执行；不进管线数据路径）
// 用法：
//   node tag.mjs --library <dir> --file decisions.json      # 批量：[{tweet_id, tag, summary, insight?}]
//   node tag.mjs --library <dir> --id <id> --tag core_insight --summary "…" [--insight "…"]
// 规则：tag 闭集 core_insight|related|noise；summary ≤40 字（index 一句话）；noise 摘要固定文案自动生成；
//       同步主推 tag 至 quote.md；打标后重建该人 index.md 与库 README（确定性）。
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseArgs, loadConfig } from "./lib/config.mjs";
import { sectionReplace, NOISE_SUMMARY, PENDING_SECTION } from "./lib/render.mjs";
import { rebuildPersonIndex, rebuildREADME } from "./lib/indexrender.mjs";
import { loadState, saveState } from "./lib/state.mjs";
import { readMd, writeIfChanged, canonicalJSON, encodeFrontmatter as encode } from "./lib/util.mjs";

const args = parseArgs(process.argv.slice(2));
const cfg = loadConfig(args);
const LIB = cfg.library_root;
const TAGS = new Set(["core_insight", "related", "noise"]);

let decisions = [];
if (args.file) {
  const j = JSON.parse(readFileSync(args.file, "utf8"));
  decisions = Array.isArray(j) ? j : j.decisions || [];
} else if (args.id) {
  decisions = [{ tweet_id: String(args.id), tag: args.tag, summary: args.summary, insight: args.insight }];
} else {
  console.error("用法：--file decisions.json 或 --id <tweet_id> --tag <t> --summary <≤40字> [--insight <长心得>]");
  process.exit(2);
}

const errors = [];
const applied = [];
for (const d of decisions) {
  if (!TAGS.has(d.tag)) { errors.push(`${d.tweet_id}: tag 越闭集 ${d.tag}`); continue; }
  let summary = String(d.summary ?? "").trim();
  if (d.tag === "noise") summary = NOISE_SUMMARY;
  if (!summary) { errors.push(`${d.tweet_id}: summary 为空`); continue; }
  if (summary.length > 40) { errors.push(`${d.tweet_id}: summary ${summary.length} 字 >40`); continue; }
  const insight = String(d.insight ?? "").trim();

  const located = locate(String(d.tweet_id));
  if (!located) { errors.push(`${d.tweet_id}: 库内未找到条目目录`); continue; }
  const { handle, entryDir } = located;
  const tm = join(entryDir, "tweet.md");
  let doc; try { doc = readMd(tm); } catch (e) { errors.push(`${d.tweet_id}: ${e.message}`); continue; }
  if (doc.fm.status === "fetch_failed" || doc.fm.status === "fetch_abandoned") {
    errors.push(`${d.tweet_id}: stub 条目不打标`); continue;
  }
  // 中文心得首行 = index 一句话；其余为长心得
  const content = insight ? `${summary}\n\n${insight}` : summary;
  let body;
  try { body = sectionReplace(doc.body, "## 中文心得", content); }
  catch (e) { errors.push(`${d.tweet_id}: ${e.message}`); continue; }
  const newFm = { ...doc.fm, tag: d.tag };
  const fmText = encode(newFm);
  writeIfChanged(tm, fmText + body);
  // quote.md tag 同步
  const qm = join(entryDir, "quote.md");
  if (existsSync(qm) && doc.fm.quote_of) {
    const q = readMd(qm);
    writeIfChanged(qm, encode({ ...q.fm, tag: d.tag }) + q.body);
  }
  applied.push({ tweet_id: String(d.tweet_id), handle, tag: d.tag });
}

// 重建受影响人的 index + README（确定性）
const handles = [...new Set(applied.map((a) => a.handle))];
for (const h of handles) rebuildPersonIndex(LIB, h);
const state = loadState(LIB);
if (!state.__empty) {
  rebuildREADME(LIB, cfg.people.map((p) => p.handle), state, (state._runs || []).slice(-1)[0] || null);
}
if (errors.length) {
  console.error(`打标 ${applied.length} 条成功，${errors.length} 条失败：\n` + errors.map((e) => "  - " + e).join("\n"));
  process.exit(1);
}
console.log(`ok 打标 ${applied.length} 条：` + applied.map((a) => `${a.handle}/${a.tweet_id}=${a.tag}`).join(", "));

function locate(id) {
  let names = [];
  try { names = readdirSync(LIB); } catch { return null; }
  for (const h of names) {
    if (!/^[A-Za-z0-9_]+$/.test(h)) continue;
    const p = join(LIB, h);
    let entries = [];
    try { entries = readdirSync(p); } catch { continue; }
    for (const name of entries) {
      if (name.endsWith(`-${id}`) && existsSync(join(p, name, "tweet.md"))) return { handle: h, entryDir: join(p, name) };
    }
  }
  return null;
}
