#!/usr/bin/env node
// verify.mjs — 增量回流的验收门。核对计划里的每个单元都有去向、本轮新增行的「」引句逐字出自归档的渲染文件，
// 再跑本技能的 validate-wiki。看到 verify PASS 才算本轮完成。
// 用法: node verify.mjs --plan <plan.json> [--raw <目录>]... [--skip-validator] [--json <文件>]
//       --raw 传给 validate-wiki 的证据目录（staleness 检查用），可以给多个，每个各跑一次校验；不传就取计划里的 verify_raw
// 退出码: 0 PASS / 1 FAIL / 2 参数或前置不满足
// 本轮开过续页的单元（plan.continuations）另查三样：前一页页头有指针、续页已登记、前一页不超行，再核对前一页的指纹（开完续页后没再动）。
// 没开续页的更新单元另查「只追加」：改前快照里的行都还在；出计划时已满 200 行的旧页没有再加内容。
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_LINES, contentLines, countLines, currentPage, lostOldLines } from "./pages.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const VALIDATOR = join(HERE, "..", "validate-wiki.mjs");
const CONFIG = join(HERE, "..", "..", "config.json");
const LOG_MARK = "incremental-loopback";
const MIN_QUOTE = 4;      // 归一化后短于这个长度的「」不核（「好」「是」一类）
const USAGE = "用法: node verify.mjs --plan <plan.json> [--raw <目录>]... [--skip-validator] [--json <文件>]";

const a = { raw: [] };
for (let i = 2; i < process.argv.length; i++) {
  const k = process.argv[i]; const v = process.argv[i + 1];
  if (k === "--raw" && v && !v.startsWith("--")) { a.raw.push(v); i++; continue; }
  if (["--plan", "--json"].includes(k) && v && !v.startsWith("--")) { a[k.slice(2)] = v; i++; continue; }
  if (k === "--skip-validator") { a.skipValidator = true; continue; }
  console.log(USAGE); process.exit(2);
}
if (!a.plan) { console.log(USAGE); process.exit(2); }

const plan = JSON.parse(readFileSync(resolve(a.plan), "utf8"));
if (!plan.units.length) { console.log("[verify] 计划里没有要编的单元，无需验收。"); process.exit(0); }
const BASE = plan.cwd ?? process.cwd();          // 计划里的相对路径以出计划时的工作目录为基准
const wiki = resolve(BASE, plan.wiki); const out = resolve(BASE, plan.out);
const rawDirs = a.raw.length ? a.raw : (plan.verify_raw ?? []);   // 没手传就取计划里的（目标 wiki 的 SCHEMA 声明）
const checks = []; const failures = [];
const check = (ok, msg) => { console.log(`${ok ? "  ok  " : "FAIL  "}${msg}`); checks.push({ ok, msg }); if (!ok) failures.push(msg); };
const read = (path) => (existsSync(path) ? readFileSync(path, "utf8") : "");
const json = (path) => (existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {});
// 归一化：去空白与 markdown 强调符，全角 ASCII 转半角，弯引号转直引号。两端同一口径后再比子串。
const norm = (s) => s.replace(/[\s*`\\]/g, "").replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
  .replace(/[“”]/g, '"').replace(/[‘’]/g, "'");

console.log(`[verify] 计划 ${plan.date}：本轮 ${plan.units.length} 个单元`);
const deferred = new Map((plan.round_deferred ?? []).map((d) => [d.slug, d.reason]));
const ledger = json(join(wiki, plan.ledger ?? "incremental-no-page.json"));
const mocText = plan.moc ? read(join(wiki, plan.moc)) : "";
const idxText = read(join(wiki, "index.md"));
for (const u of plan.units) {
  if (deferred.has(u.slug)) {                        // 本轮顺延的单元只查有没有记原因；没盖章，下一轮计划会再给出
    check(Boolean(deferred.get(u.slug)?.trim()), `${u.slug}｜本轮顺延：${deferred.get(u.slug) || "没写原因"}`);
    continue;
  }
  const cur = currentPage(wiki, u.slug);               // 首页或页序最大的续页：水位、行数、updated 都查这一页
  if (!cur) {
    const e = ledger[u.slug];
    check(Boolean(e) && e.messages >= u.total, `${u.slug}｜不建页记录核到第 ${e?.messages ?? "无"} 条（应不小于 ${u.total}）`);
    continue;
  }
  const text = readFileSync(cur.path, "utf8");
  const marks = [...text.matchAll(/<!--\s*archive-watermark:(.*?)\s+messages=(\d+)\s*-->/g)].map((x) => ({ slug: x[1].trim(), m: Number(x[2]) }));
  const got = marks.length ? marks.map((k) => `${k.slug}:${k.m}`).join("，") : "无标记";
  check(marks.length > 0 && marks.every((k) => k.slug === u.slug && k.m === u.total), `${u.slug}｜页尾水位 = ${u.total}（实际：${got}）${cur.index ? `［续页 ${cur.name}］` : ""}`);
  const lines = countLines(text);
  check(lines <= MAX_LINES, `${u.slug}｜页 ${lines} 行，上限 ${MAX_LINES}`);
  const upd = text.match(/^updated:\s*(\d{4}-\d\d-\d\d)/m)?.[1] ?? "";
  check(upd >= plan.date, `${u.slug}｜updated=${upd || "缺"}，不早于 ${plan.date}`);
  check(/^type:\s*\S+/m.test(text), `${u.slug}｜frontmatter 有 type`);
  if (u.status === "new-page") {
    if (plan.moc) check(mocText.includes(`[[${u.slug}]]`), `${u.slug}｜已登记到 ${plan.moc}`);
    check(idxText.includes(`[[${u.slug}]]`), `${u.slug}｜已在 index.md`);
  }
  const beforePath = join(out, "before", `${u.slug}.md`);
  const beforeText = read(beforePath).replace(/\r\n/g, "\n");   // 改前快照：出计划时的当前页
  const cont = (plan.continuations ?? []).find((c) => c.slug === u.slug);
  if (cont) {                                         // 本轮开了续页：前一页页头有指针，续页已登记，前一页不超行、之后没再动
    const prevText = read(join(wiki, "sources", `${cont.from}.md`));
    const head = prevText.replace(/\r\n/g, "\n").split("\n");
    const end = head.findIndex((l, k) => k > 0 && /^##\s/.test(l));
    check(head.slice(0, end < 0 ? head.length : end).some((l) => /^>/.test(l) && l.includes(`[[${cur.name}]]`)), `${u.slug}｜前一页 ${cont.from} 页头有指向 ${cur.name} 的指针`);
    check(Boolean(prevText) && countLines(prevText) <= MAX_LINES, `${u.slug}｜前一页 ${cont.from} 不超过 ${MAX_LINES} 行`);
    if (plan.moc) check(mocText.includes(`[[${cur.name}]]`), `${u.slug}｜续页已登记到 ${plan.moc}`);
    check(idxText.includes(`[[${cur.name}]]`), `${u.slug}｜续页已在 index.md`);
    if (cont.old_sha256) check(existsSync(join(wiki, "sources", `${cont.from}.md`))
      && createHash("sha256").update(readFileSync(join(wiki, "sources", `${cont.from}.md`))).digest("hex") === cont.old_sha256,
      `${u.slug}｜旧页 ${cont.from} 在开续页之后没有再改动`);
  } else if (u.status === "increment" && existsSync(beforePath)) {   // 没开续页：更新既有页只追加
    const lost = lostOldLines(beforeText, text);
    check(lost.length === 0, `${u.slug}｜旧页只追加：改前快照里的行都还在` + (lost.length ? `，${lost.length} 行不在了或被改写：${lost[0].slice(0, 40)}` : ""));
    if (u.page_lines >= MAX_LINES) check(contentLines(text) <= contentLines(beforeText), `${u.slug}｜出计划时已满 ${MAX_LINES} 行的旧页没有再加内容`);
  }
  // 引句：改后减改前 = 本轮新增行。「」须逐字出现在本单元归档的渲染文件里；改前页面里已有的引句（压缩时带过来的）也算过。
  const before = new Set(beforeText.split("\n"));
  const fresh = text.replace(/\r\n/g, "\n").split("\n").filter((l) => !before.has(l));
  const src = norm(u.render_file ? read(resolve(u.render_file)) : "");
  const srcBefore = norm(beforeText);
  const quotes = fresh.flatMap((l) => [...l.matchAll(/「([^「」]+)」/g)].map((x) => x[1])).filter((q) => [...norm(q)].length >= MIN_QUOTE);
  const miss = quotes.filter((q) => !src.includes(norm(q)) && !srcBefore.includes(norm(q)));
  check(miss.length === 0, `${u.slug}｜新增 ${fresh.length} 行，引句 ${quotes.length} 条`
    + (miss.length ? `，${miss.length} 条不在归档里：${miss.slice(0, 4).map((q) => `「${q}」`).join(" ")}${miss.length > 4 ? " …" : ""}` : "，全部逐字命中"));
}

const logged = read(join(wiki, "log.md")).split("\n").some((l) => {
  const m = l.match(/^\| (\d{4}-\d\d-\d\d) \|/); return m && m[1] >= plan.date && l.includes(LOG_MARK);
});
check(logged, `log.md 有本轮记录（含 ${LOG_MARK}，日期不早于 ${plan.date}）`);

// validate-wiki 一次只收一个 --raw（多传时只有最后一个生效），所以每个证据目录各跑一次，全部通过才算过。
if (!a.skipValidator) {
  if (!existsSync(VALIDATOR)) check(false, `找不到 validate-wiki.mjs：${VALIDATOR}`);
  else for (const argv of (rawDirs.length ? rawDirs.map((d) => ["--raw", d]) : [[]])) {
    if (argv.length && !existsSync(resolve(BASE, argv[1])) && !existsSync(resolve(argv[1]))) console.log(`  提示：证据目录不存在，这次运行的 staleness 检查会跳过：${argv[1]}`);
    const r = spawnSync(process.execPath, [VALIDATOR, "--wiki", wiki, "--config", CONFIG, ...argv],
      { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, windowsHide: true, cwd: BASE, env: { ...process.env, SKILL_ENV: process.env.SKILL_ENV ?? join(out, "no-such-env.json") } });
    const o = (r.stdout + r.stderr).replace(/\u001b\[[0-9;]*m/g, "");
    const score = o.match(/Total:\s*([\d.]+)\s*\/\s*([\d.]+)/);
    const pass = /Status:\s*PASS/.test(o);
    const ok = r.status === 0 && Boolean(score) && Number(score[1]) === Number(score[2]) && pass;
    check(ok, `validate-wiki ${score ? `${score[1]} / ${score[2]}` : "无总分"} ${pass ? "PASS" : "FAIL"}${argv.length ? `（证据目录 ${argv[1]}）` : "（未给证据目录）"}`);
    if (!ok) console.log(o.split("\n").filter(Boolean).slice(-30).join("\n"));
  }
}

const status = failures.length ? "FAIL" : "PASS";
console.log(`verify ${status}${failures.length ? `（${failures.length} 项未过）` : ""}${!failures.length && deferred.size ? `（${deferred.size} 个单元本轮顺延）` : ""}`);
if (a.json) writeFileSync(resolve(a.json), JSON.stringify({ status, plan: a.plan, checks, failures }, null, 1) + "\n", "utf8");
process.exit(failures.length ? 1 : 0);
