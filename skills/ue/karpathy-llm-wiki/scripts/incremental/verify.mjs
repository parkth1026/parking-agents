#!/usr/bin/env node
// verify.mjs — 增量回流的验收门。核对计划里的每个单元都有去向、本轮新增行的「」引句逐字出自归档的渲染文件，
// 目标 wiki 声明 attribution: strict 时再核正文中 (时间, 发言人) 配对点名计数，再跑本技能的 validate-wiki。看到 verify PASS 才算本轮完成。
// 用法: node verify.mjs --plan <plan.json> [--raw <目录>]... [--skip-validator] [--json <文件>]
//       --raw 传给 validate-wiki 的证据目录（staleness 检查用），可以给多个，每个各跑一次校验；不传就取计划里的 verify_raw
// 退出码: 0 PASS / 1 FAIL / 2 参数或前置不满足
// 重放单元（status: "replay"）核页尾水位等于计划里记下的改前水位（compiled），其余检查与普通单元相同。
// 本轮开过续页的单元（plan.continuations，支持同轮多页续页）逐跳核对：前一页页头有指针、续页已登记、前一页与续页不超行、前一页指纹未再改动。
// 既有页增量只有系统消息时，另核页头必须有新增增量注且写出条数。
// log.md 检查：当天含 incremental-loopback 的行里须出现本轮计划目录名或本轮新批号（#N）。
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_LINES, contentLines, countLines, currentPage, lostOldLines, quoteCheck } from "./pages.mjs";
import { checkAttribution, checkSystemHeaderNote, collectFreshBodyLines, needsSystemHeaderNote } from "./attribution.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const VALIDATOR = join(HERE, "..", "validate-wiki.mjs");
const CONFIG = join(HERE, "..", "..", "config.json");
const LOG_MARK = "incremental-loopback";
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
const BASE = plan.cwd ?? process.cwd();
const wiki = resolve(BASE, plan.wiki); const out = resolve(BASE, plan.out);
const rawDirs = a.raw.length ? a.raw : (plan.verify_raw ?? []);
const checks = []; const failures = [];
const check = (ok, msg) => { console.log(`${ok ? "  ok  " : "FAIL  "}${msg}`); checks.push({ ok, msg }); if (!ok) failures.push(msg); };
const read = (path) => (existsSync(path) ? readFileSync(path, "utf8") : "");
const json = (path) => (existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {});

console.log(`[verify] 计划 ${plan.date}：本轮 ${plan.units.length} 个单元`);
const deferred = new Map((plan.round_deferred ?? []).map((d) => [d.slug, d.reason]));
const ledger = json(join(wiki, plan.ledger ?? "incremental-no-page.json"));
const mocText = plan.moc ? read(join(wiki, plan.moc)) : "";
const idxText = read(join(wiki, "index.md"));
for (const u of plan.units) {
  if (deferred.has(u.slug)) {
    check(Boolean(deferred.get(u.slug)?.trim()), `${u.slug}｜本轮顺延：${deferred.get(u.slug) || "没写原因"}`);
    continue;
  }
  const cur = currentPage(wiki, u.slug);
  if (!cur) {
    const e = ledger[u.slug];
    check(Boolean(e) && e.messages >= u.total, `${u.slug}｜不建页记录核到第 ${e?.messages ?? "无"} 条（应不小于 ${u.total}）`);
    continue;
  }
  const text = readFileSync(cur.path, "utf8");
  const marks = [...text.matchAll(/<!--\s*archive-watermark:(.*?)\s+messages=(\d+)\s*-->/g)].map((x) => ({ slug: x[1].trim(), m: Number(x[2]) }));
  const got = marks.length ? marks.map((k) => `${k.slug}:${k.m}`).join("，") : "无标记";
  const expectedWm = u.status === "replay" ? u.compiled : u.total;
  check(marks.length > 0 && marks.every((k) => k.slug === u.slug && k.m === expectedWm),
    `${u.slug}｜页尾水位 = ${expectedWm}${u.status === "replay" ? "（重放保持改前水位）" : ""}（实际：${got}）${cur.index ? `［续页 ${cur.name}］` : ""}`);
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
  const beforeText = read(beforePath).replace(/\r\n/g, "\n");
  const conts = (plan.continuations ?? []).filter((c) => c.slug === u.slug);
  if (conts.length) {
    for (const cont of conts) {
      const prevPath = join(wiki, "sources", `${cont.from}.md`);
      const prevText = read(prevPath);
      const head = prevText.replace(/\r\n/g, "\n").split("\n");
      const end = head.findIndex((l, k) => k > 0 && /^##\s/.test(l));
      check(head.slice(0, end < 0 ? head.length : end).some((l) => /^>/.test(l) && l.includes(`[[${cont.to}]]`)), `${u.slug}｜前一页 ${cont.from} 页头有指向 ${cont.to} 的指针`);
      check(Boolean(prevText) && countLines(prevText) <= MAX_LINES, `${u.slug}｜前一页 ${cont.from} 不超过 ${MAX_LINES} 行`);
      if (plan.moc) check(mocText.includes(`[[${cont.to}]]`), `${u.slug}｜续页已登记到 ${plan.moc}（${cont.to}）`);
      check(idxText.includes(`[[${cont.to}]]`), `${u.slug}｜续页已在 index.md（${cont.to}）`);
      if (cont.old_sha256) check(existsSync(prevPath)
        && createHash("sha256").update(readFileSync(prevPath)).digest("hex") === cont.old_sha256,
        `${u.slug}｜旧页 ${cont.from} 在开续页之后没有再改动`);
    }
  } else if ((u.status === "increment" || u.status === "replay") && existsSync(beforePath)) {
    const lost = lostOldLines(beforeText, text);
    check(lost.length === 0, `${u.slug}｜旧页只追加：改前快照里的行都还在` + (lost.length ? `，${lost.length} 行不在了或被改写：${lost[0].slice(0, 40)}` : ""));
    if (u.page_lines >= MAX_LINES) check(contentLines(text) <= contentLines(beforeText), `${u.slug}｜出计划时已满 ${MAX_LINES} 行的旧页没有再加内容`);
  }

  const afterAll = conts.length
    ? [read(join(wiki, "sources", `${conts[0].from}.md`)), ...conts.map((c) => read(join(wiki, "sources", `${c.to}.md`)))].join("\n")
    : text;
  const qc = quoteCheck(beforeText, afterAll, u.render_file ? read(resolve(u.render_file)) : "");
  check(qc.miss.length === 0, `${u.slug}｜新增 ${qc.fresh.length} 行，引句 ${qc.quotes.length} 条`
    + (qc.miss.length ? `，${qc.miss.length} 条不在归档里：${qc.miss.slice(0, 4).map((q) => `「${q}」`).join(" ")}${qc.miss.length > 4 ? " …" : ""}` : "，全部逐字命中"));

  if (needsSystemHeaderNote(u)) {
    const hr = checkSystemHeaderNote(u, wiki, out, cur.name, text, plan.continuations ?? []);
    check(hr.ok, `${u.slug}｜系统消息增量页头注` + (hr.ok ? "：已写出条数" : `：${hr.reason}`));
  }

  if (plan.attribution === "strict") {
    if (!Array.isArray(u.attribs)) check(false, `${u.slug}｜逐条点名核不了：生产者的统计没有给 attribs 数组`);
    else {
      const peerUnits = plan.units.filter((x) => x.slug === u.slug);
      const effAttribs = peerUnits.length > 1 && peerUnits.every((x) => Array.isArray(x.attribs))
        ? peerUnits.flatMap((x) => x.attribs)
        : u.attribs;
      const freshBody = collectFreshBodyLines(wiki, out, u.slug, cur.name, text, plan.continuations ?? []);
      const ar = checkAttribution(effAttribs, freshBody);
      check(ar.ok, ar.invalid
        ? `${u.slug}｜逐条点名核不了：${ar.reason}`
        : `${u.slug}｜逐条点名：应落正文 ${ar.total} 条` + (ar.ok ? "，时间与发言人全部配对命中" : `，缺 ${ar.missingTotal} 条：${ar.grouped}`));
    }
  }
}

const planDirName = basename(out);
const lastBatch = Number(plan.log_last_batch ?? 0);
const logged = read(join(wiki, "log.md")).split(/\r?\n/).some((l) => {
  const m = l.match(/^\|\s*(\d{4}-\d\d-\d\d)\s*\|/);
  if (!m || m[1] !== plan.date || !l.includes(LOG_MARK)) return false;
  const hasPlanDir = Boolean(planDirName) && l.includes(planDirName);
  const batches = [...l.matchAll(/#(\d+)\b/g)].map((x) => Number(x[1]));
  const hasNewBatch = batches.some((n) => n > lastBatch);
  return hasPlanDir || hasNewBatch;
});
check(logged, `log.md 有本轮记录（当天 ${plan.date} 含 ${LOG_MARK}，且含计划目录名 ${planDirName} 或新批号 #N）`);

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
