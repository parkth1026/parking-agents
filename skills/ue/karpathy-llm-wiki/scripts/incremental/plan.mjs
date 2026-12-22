#!/usr/bin/env node
// plan.mjs — 增量回流第 1 步：列出交接文件里还没编进 wiki 的归档单元，或按 --replay 生成区间重放计划，并导出增量文件。
// 「已编到第几条」（水位）从 wiki 页读：页尾机器标记优先；没有标记的旧页取页面计数里不超过库存条数的
// 最大值；读不出的列进 needs_attention，不猜。每次看交接文件里的全部单元，所以上一轮顺延或漏编的不会丢。
// 归档的消息库格式只归生产者技能：本脚本只调交接文件声明的两条只读命令（统计一段、导出一段）。
// 用法: node plan.mjs --handoff <交接文件> --wiki <wikiDir> [--out <目录>] [--units a,b] [--include-bots] [--brief]
//                    [--replay "<slug>:<from>-<to>[,machine][;<slug>:<from>-<to>…]"]
//                    [--max-units N] [--max-messages N] [--max-chars N] [--max-unit-chars N] [--no-export] [--lock <锁文件>]
//        --units 只看指定单元（受 bots 部署参数与预算约束；不再绕过 bots 设置，只有 --include-bots 能）
//        --replay 区间重放：补编或补记已过水位的区间，一律选中、不占预算，不与 --units / --include-bots 同用
//        --brief 屏幕上另印「页面速览」：每个已有页单元的页路径、页头块行号与末行、各标题的行号与节末行号
//        --no-export 只出计划表（审计用），不留快照、不出增量文件
// 退出码: 0 已生成 / 2 参数或前置不满足 / 3 编译锁被占
// 默认输出到 <wiki 上级目录>/.wiki-work/incremental/<日期-时分>/：
//   plan.json、delta/NN-<单元>.md（增量）、before/<单元>.md（改前页面快照，盖章与验收门取新增行用）
// 交接文件里的相对路径以当前工作目录为基准，所以要从生成它时的同一目录执行。
// 页面定位走 pages.mjs：单元已有续页（<slug>（续 N））时，水位与追加都落在页序最大的那一页。
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_LINES, countLines, currentPage, pageOutline } from "./pages.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const NEAR_LINES = 180; // page_lines + est_lines >= 180 时提示接近上限；到了 MAX_LINES（200）则本轮必须先开续页

const opts = { "max-units": 20, "max-messages": 1500, "max-chars": 60000, "max-unit-chars": 100000 };
const KEYS = ["handoff", "wiki", "out", "units", "replay", "lock", "max-units", "max-messages", "max-chars", "max-unit-chars"];
const FLAGS = ["--include-bots", "--no-export", "--brief"];
const USAGE = '用法: node plan.mjs --handoff <交接文件> --wiki <wikiDir> [--out <目录>] [--units a,b] [--include-bots] [--brief] '
  + '[--replay "<slug>:<from>-<to>[,machine][;…]"] [--max-units N] [--max-messages N] [--max-chars N] [--max-unit-chars N] [--no-export] [--lock <锁文件>]';
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (FLAGS.includes(a)) { opts[a.slice(2)] = true; continue; }
  const v = process.argv[i + 1];
  if (a.startsWith("--") && v && !v.startsWith("--") && KEYS.includes(a.slice(2))) { opts[a.slice(2)] = v; i++; continue; }
  console.log(USAGE); process.exit(2);
}
if (opts.replay && (opts.units || opts["include-bots"])) {
  console.log("--replay 不能与 --units、--include-bots 同用");
  process.exit(2);
}
const cwd = process.cwd();
const shown = (path) => { const r = relative(cwd, resolve(path)).replace(/\\/g, "/"); return r.startsWith("..") || isAbsolute(r) ? resolve(path).replace(/\\/g, "/") : r; };

if (!opts.handoff || !opts.wiki || !existsSync(resolve(opts.handoff))) { console.log(USAGE); process.exit(2); }
const handoffPath = resolve(opts.handoff);
const h = JSON.parse(readFileSync(handoffPath, "utf8"));
if (!Array.isArray(h.sessions) || !Array.isArray(h.export_command) || !Array.isArray(h.stats_command)) {
  console.log(`交接文件缺 sessions、export_command 或 stats_command，需要 archive-handoff/2：${handoffPath}`);
  process.exit(2);
}
const wiki = resolve(opts.wiki);
if (!existsSync(join(wiki, "sources"))) { console.log(`前置不满足：${join(wiki, "sources")} 不存在（--wiki 要指到 wiki 根目录）`); process.exit(2); }

// 目标 wiki 的 SCHEMA.md 可用「## Incremental Loopback」节声明部署参数；没有声明就用默认值。
//   - lock: ../.wiki-work/compile.lock (90 minutes)
//   - source: sync-im-archive | ledger: im-archive-no-page.json | moc: mocs/素材总目.md
//   - verify_raw: agent/research, .wiki-work/staleness-stubs
//   - bots: skip | human-only | machine: count | head | attribution: off | strict
//   - closing: <一句话>
function loopbackSettings(schemaDir, source) {
  const s = { lock: "../.wiki-work/compile.lock", lockMinutes: 90, ledger: `${source}-no-page.json`, moc: null, verifyRaw: [], closing: null,
    bots: "skip", machine: "count", attribution: "off" };
  const p = join(schemaDir, "SCHEMA.md"); if (!existsSync(p)) return s;
  const lines = readFileSync(p, "utf8").split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+Incremental Loopback\s*$/.test(l));
  if (start < 0) return s;
  for (const l of lines.slice(start + 1)) {
    if (/^##\s/.test(l)) break;
    if (!/^\s*-\s/.test(l)) continue;
    const kv = Object.fromEntries([...l.matchAll(/(\w+):\s*([^|]+)/g)].map((m) => [m[1], m[2].trim()]));
    if (kv.lock) { s.lock = kv.lock.replace(/\s*\(\d+\s*minutes\)\s*$/, ""); const m = l.match(/\((\d+)\s*minutes\)/); if (m) s.lockMinutes = Number(m[1]); }
    if (kv.verify_raw) s.verifyRaw = kv.verify_raw.split(",").map((x) => x.trim()).filter(Boolean);
    if (kv.closing) s.closing = kv.closing;
    if (kv.bots === "human-only" || kv.bots === "skip") s.bots = kv.bots;
    if (kv.machine === "head" || kv.machine === "count") s.machine = kv.machine;
    if (kv.attribution === "strict" || kv.attribution === "off") s.attribution = kv.attribution;
    if (kv.source && kv.source === source) { if (kv.ledger) s.ledger = kv.ledger; if (kv.moc) s.moc = kv.moc; }
  }
  return s;
}
const settings = loopbackSettings(wiki, h.source ?? "default");
const lockFile = opts.lock ? resolve(opts.lock) : resolve(wiki, settings.lock);
if (existsSync(lockFile) && Date.now() - statSync(lockFile).mtimeMs < settings.lockMinutes * 60 * 1000) {
  console.log(`编译锁被占：${lockFile}（${Math.round((Date.now() - statSync(lockFile).mtimeMs) / 60000)} 分钟前创建）。另一轮编译在跑，本轮不出计划。`);
  process.exit(3);
}

const now = new Date(); const p2 = (n) => String(n).padStart(2, "0");
const today = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`;
const out = resolve(opts.out ?? join(dirname(wiki), ".wiki-work", "incremental", `${today}-${p2(now.getHours())}${p2(now.getMinutes())}`));
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const num = (s) => Number(String(s).replace(/,/g, ""));
const LIMIT = { max_units: Number(opts["max-units"]), max_messages: Number(opts["max-messages"]),
  max_chars: Number(opts["max-chars"]), max_unit_chars: Number(opts["max-unit-chars"]) };
const run = (tmpl, vars, extraArgs = []) => {
  const argv = [...tmpl.map((t) => t.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m))), ...extraArgs];
  return spawnSync(argv[0], argv.slice(1), { encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
};

// 记录出计划时刻 log.md 的最大批号，供 verify.mjs 区分当天既有旧批号与本轮新批号
let logLastBatch = 0;
if (existsSync(join(wiki, "log.md"))) {
  for (const l of readFileSync(join(wiki, "log.md"), "utf8").split(/\r?\n/)) {
    if (!l.startsWith("|")) continue;
    for (const m of l.matchAll(/#(\d+)\b/g)) {
      const n = Number(m[1]);
      if (n > logLastBatch) logLastBatch = n;
    }
  }
}

// ---------- 页面水位 ----------
function watermarkOf(text, slug, total) {
  const marks = [...text.matchAll(/<!--\s*archive-watermark:(.*?)\s+messages=(\d+)\s*-->/g)].map((x) => ({ slug: x[1].trim(), m: Number(x[2]) }));
  if (marks.length) {
    if (marks.some((k) => k.slug !== slug)) return { problem: "页尾标记写的单元名与本页不符（多半是拷页模板带过来的）" };
    return { m: Math.max(...marks.map((k) => k.m)), source: "marker" };
  }
  const lines = text.split("\n");
  const end = lines.findIndex((l) => /^##\s/.test(l));
  const grab = (re, ls) => ls.flatMap((l) => [...l.matchAll(re)].map((x) => num(x[1])));
  const cands = [...grab(/(?:全窗|共|全量|单日|合计|总计|，)\s*\**\s*(\d[\d,]*)\s*条/g, end < 0 ? lines : lines.slice(0, end)),
    ...grab(/→\s*\**\s*(\d[\d,]*)\s*条/g, lines)];
  const fit = cands.filter((v) => v <= total);
  if (fit.length) return { m: Math.max(...fit), source: "header" };
  return { problem: cands.length ? `页面计数 ${Math.max(...cands)} 条大于库存 ${total} 条，序号基准不一致` : "页面读不出水位：没有机器标记，页头与全文都没有计数" };
}

const ledgerPath = join(wiki, settings.ledger);
const ledger = existsSync(ledgerPath) ? json(ledgerPath) : {};
const sessions = h.sessions.filter((s) => s && !s.retired && Number.isInteger(s.total) && s.total >= 0);

const candidates = [];
const needsAttention = [];
const bots = [];
const scanned = new Set();
const warnings = [];
let upToDate = 0;
let withPage = 0;

if (opts.replay) {
  const rawSegs = String(opts.replay).split(";").map((s) => s.trim()).filter(Boolean);
  if (!rawSegs.length) { console.log(USAGE); process.exit(2); }
  const seenSlugs = new Set();
  for (const seg of rawSegs) {
    const m = seg.match(/^([^:]+):(\d+)-(\d+)(?:,(machine))?$/);
    if (!m) { console.log(`--replay 段格式错误（应为 <slug>:<from>-<to>[,machine]）：${seg}`); process.exit(2); }
    const slug = m[1].trim();
    const rFrom = Number(m[2]);
    const rTo = Number(m[3]);
    const machineOnly = m[4] === "machine";
    if (seenSlugs.has(slug)) { console.log(`--replay 同一轮里每个单元只允许一段：${slug}`); process.exit(2); }
    seenSlugs.add(slug);
    const g = sessions.find((x) => x.slug === slug);
    if (!g) { console.log(`交接文件里没有这个单元（或已退役、还没有消息库）：${slug}`); process.exit(2); }
    if (rFrom < 0 || rFrom >= rTo || rTo > g.total) {
      console.log(`--replay 区间越界：${slug} 请求 ${rFrom}-${rTo}，消息库共 ${g.total} 条`);
      process.exit(2);
    }
    const cur = currentPage(wiki, slug);
    if (!cur) { console.log(`--replay 目标单元还没有页面：${slug}`); process.exit(2); }
    withPage++;
    scanned.add(slug);
    const text = readFileSync(cur.path, "utf8");
    const w = watermarkOf(text, slug, g.total);
    if (w.problem) { console.log(`--replay 目标页面读不出水位（${slug}）：${w.problem}`); process.exit(2); }
    const pageLines = countLines(text);
    candidates.push({
      slug: g.slug, name: g.name ?? g.slug, kind: g.kind ?? "group", total: g.total,
      page: `sources/${cur.name}.md`, page_name: cur.name, continuation: cur.index,
      render_file: g.render_file ? resolve(g.render_file) : null,
      status: "replay", replay: { from: rFrom, to: rTo, machine_only: machineOnly },
      compiled: w.m, delta: rTo - rFrom, watermark: w.source,
      page_lines: pageLines, _stats_from: rFrom, _stats_to: rTo,
    });
  }
} else {
  const want = opts.units ? new Set(opts.units.split(",").map((s) => s.trim()).filter(Boolean)) : null;
  if (want) {
    for (const s of want) {
      if (!sessions.some((x) => x.slug === s)) {
        console.log(`交接文件里没有这个单元（或已退役、还没有消息库）：${s}`);
        process.exit(2);
      }
    }
  }
  for (const g of sessions) {
    if (want && !want.has(g.slug)) continue;
    scanned.add(g.slug);
    const total = g.total;
    const cur = currentPage(wiki, g.slug);
    const base = {
      slug: g.slug, name: g.name ?? g.slug, kind: g.kind ?? "group", total,
      page: cur ? `sources/${cur.name}.md` : null,
      page_name: cur?.name ?? null, continuation: cur?.index ?? 0,
      render_file: g.render_file ? resolve(g.render_file) : null,
    };
    const skipBot = g.peer_type === "bot" && settings.bots !== "human-only" && !opts["include-bots"];
    if (!cur) {
      const seen = ledger[g.slug]?.messages ?? 0;
      if (total <= seen) { upToDate++; continue; }
      if (skipBot) { bots.push({ slug: g.slug, delta: total - seen, page: null }); continue; }
      candidates.push({
        ...base, status: "new-page", compiled: 0, delta: total,
        watermark: seen ? "ledger" : "none", page_lines: 0,
        no_page_before: seen ? ledger[g.slug].reason ?? "" : null,
        _seen: seen, _stats_from: 0, _stats_to: total,
      });
      continue;
    }
    withPage++;
    const text = readFileSync(cur.path, "utf8");
    const w = watermarkOf(text, g.slug, total);
    if (w.problem) { needsAttention.push({ slug: g.slug, reason: w.problem }); continue; }
    if (total <= w.m) { upToDate++; continue; }
    if (skipBot) { bots.push({ slug: g.slug, delta: total - w.m, page: base.page }); continue; }
    const pageLines = countLines(text);
    candidates.push({
      ...base, status: "increment", compiled: w.m, delta: total - w.m,
      watermark: w.source, page_lines: pageLines,
      _stats_from: w.m, _stats_to: total,
    });
  }
}

// ---------- 问生产者的统计命令 ----------
mkdirSync(out, { recursive: true });
const specFile = join(out, "stats-spec.json");
writeFileSync(specFile, JSON.stringify(candidates.map((u) => ({ slug: u.slug, from: u._stats_from, to: u._stats_to }))));
const sr = candidates.length ? run(h.stats_command, { archive_dir: h.archive_dir ?? "", spec: specFile }) : { status: 0, stdout: "[]" };
let stats = null;
try { stats = JSON.parse(sr.stdout.slice(sr.stdout.indexOf("["))); } catch { stats = null; }
if (sr.status !== 0 || !Array.isArray(stats)) {
  console.log(`统计命令失败（交接文件的 stats_command）：\n${(sr.stdout + sr.stderr).slice(-600)}`);
  process.exit(2);
}
const compileCandidates = [];
const noPageUnits = [];
for (let idx = 0; idx < candidates.length; idx++) {
  const u = candidates[idx];
  const st = (stats[idx] && stats[idx].slug === u.slug) ? stats[idx] : stats.find((x) => x.slug === u.slug);
  delete u._stats_from; delete u._stats_to;
  const seen = u._seen ?? 0; delete u._seen;
  if (!st || st.error) { needsAttention.push({ slug: u.slug, reason: st?.error ?? "统计命令没有返回这个单元" }); continue; }
  if (u.status !== "replay" && st.to !== u.total) {
    warnings.push(`交接文件之后归档又变了：${u.slug} 库存 ${u.total} → ${st.to}，本轮按现库存编`);
    u.total = st.to; u.delta = u.total - u.compiled;
  }
  u.delta_chars = st.delta_chars;
  u.app_chars = st.app_chars;
  u.human_msgs = st.human_msgs;
  u.machine_msgs = st.machine_msgs ?? 0;
  u.system_msgs = st.system_msgs ?? 0;
  u.human_total = st.human_total ?? 0;
  u.from = st.first_time ?? null;
  u.to = st.last_time ?? null;

  // 没有页的会话：human_total >= 1 才建页，从 0 起编；否则记不建页（台账），不导出。--include-bots 时不受此限。
  if (u.status === "new-page" && u.human_total === 0 && !opts["include-bots"]) {
    u.status = "no-page";
    u.compiled = seen;
    u.delta = u.total - seen;
    u.attribs = [];
    u.est_lines = 0;
    u.near_limit = false;
    u.full = false;
    u.load_msgs = 0;
    u.load_chars = 0;
    noPageUnits.push(u);
    continue;
  }

  const rawAttribs = Array.isArray(st.attribs) ? st.attribs : null;
  if (!rawAttribs) {
    u.attribs = null;
  } else if (u.status === "replay" && u.replay.machine_only) {
    u.attribs = rawAttribs.filter((a) => a.kind === "app");
  } else if (settings.machine === "head") {
    u.attribs = rawAttribs;
  } else {
    u.attribs = rawAttribs.filter((a) => a.kind === "user");
  }
  const bodyMsgs = Array.isArray(u.attribs) ? u.attribs.length : u.human_msgs;
  u.est_lines = bodyMsgs + 1;
  u.near_limit = u.page_lines + u.est_lines >= NEAR_LINES;
  u.full = u.page_lines >= MAX_LINES;
  u.load_msgs = u.status === "replay" ? bodyMsgs : u.delta;
  u.load_chars = u.delta_chars;
  compileCandidates.push(u);
}

// ---------- 预算：重放单元一律选中且不占预算；普通单元按第一条未编消息时间排序，第一个必取 ----------
const brief = ({ slug, name, status, page, page_name, continuation, compiled, total, delta, delta_chars, from, to, page_lines, watermark }) =>
  ({ slug, name, status, page, page_name, continuation, compiled, total, delta, delta_chars, from, to, page_lines, watermark });
const large = []; const deferred = [];
let usedUnits = 0; let usedMsgs = 0; let usedChars = 0;
if (opts.replay) {
  compileCandidates.forEach((u, i) => { u.order = i + 1; usedUnits++; usedMsgs += u.load_msgs; usedChars += u.load_chars; });
} else {
  compileCandidates.sort((a, b) => String(a.from).localeCompare(String(b.from)) || (a.slug < b.slug ? -1 : 1));
  for (const u of compileCandidates) {
    const verdict = u.load_chars > LIMIT.max_unit_chars ? "large"
      : usedUnits === 0 ? "take"
      : usedUnits < LIMIT.max_units && usedMsgs + u.load_msgs <= LIMIT.max_messages && usedChars + u.load_chars <= LIMIT.max_chars ? "take" : "budget";
    if (verdict === "take") { usedUnits++; usedMsgs += u.load_msgs; usedChars += u.load_chars; u.order = usedUnits; }
    else (verdict === "large" ? large : deferred).push({ ...brief(u), load_chars: u.load_chars,
      reason: verdict === "large" ? `单单元超过 ${LIMIT.max_unit_chars} 字，须单独一轮` : "超出本轮预算" });
  }
}
const selectedCompile = compileCandidates.filter((u) => u.order);

// ---------- 导出增量，留改前快照（no-page 单元不导出） ----------
if (!opts["no-export"] && selectedCompile.length) {
  mkdirSync(join(out, "delta"), { recursive: true });
  mkdirSync(join(out, "before"), { recursive: true });
  for (const u of [...selectedCompile]) {
    if (u.page && !existsSync(join(out, "before", `${u.slug}.md`))) {
      cpSync(join(wiki, u.page), join(out, "before", `${u.slug}.md`));
    }
    const file = join(out, "delta", `${String(u.order).padStart(2, "0")}-${u.slug}.md`);
    const expFrom = u.status === "replay" ? u.replay.from : u.compiled;
    const expTo = u.status === "replay" ? u.replay.to : u.total;
    const expMode = u.status === "replay" && u.replay.machine_only ? ["machine"]
      : settings.machine === "head" ? ["head"] : [];
    const r = run(h.export_command, { archive_dir: h.archive_dir ?? "", slug: u.slug, from: expFrom, to: expTo, out: file }, expMode);
    if (r.status !== 0) {
      usedUnits--; usedMsgs -= u.load_msgs; usedChars -= u.load_chars;
      delete u.order; selectedCompile.splice(selectedCompile.indexOf(u), 1);
      needsAttention.push({ slug: u.slug, reason: "增量导出失败，见生产者命令输出" });
      continue;
    }
    u.delta_file = shown(file);
  }
}
noPageUnits.sort((a, b) => (a.slug < b.slug ? -1 : 1));
const selected = [...selectedCompile, ...noPageUnits];
selected.forEach((u, i) => { u.order = i + 1; });

// ---------- 对照交接文件：报了新增、页面却已在末尾的，提醒核对页头计数 ----------
let handoff = null;
if (!opts.replay) {
  const pending = new Set([...compileCandidates, ...noPageUnits].map((u) => u.slug));
  const touched = (slug) => {
    const path = currentPage(wiki, slug)?.path;
    if (!path) return ledger[slug]?.date ?? "";
    const m = readFileSync(path, "utf8").match(/^updated:\s*(\d{4}-\d\d-\d\d)/m);
    return m ? m[1] : "";
  };
  for (const slug of h.changed ?? []) {
    if (!scanned.has(slug) || pending.has(slug) || bots.some((b) => b.slug === slug)) continue;
    const c = sessions.find((s) => s.slug === slug)?.changed;
    if (!c || c.error) continue;
    if (h.cycle && String(touched(slug)) >= h.cycle) continue;
    warnings.push(`交接文件报 ${slug} 新增 ${c.new_messages} 条，但页面计数已在库存末尾：核对页头计数是否虚高`);
  }
}
handoff = { path: shown(handoffPath), source: h.source ?? null, cycle: h.cycle ?? null, generated_at: h.generated_at ?? null };

const plan = {
  schema: "incremental-plan/1", generated_at: now.toISOString(), date: today,
  cwd: process.cwd(),
  wiki: shown(wiki), out: shown(out), lock: shown(lockFile), lockMinutes: settings.lockMinutes,
  ledger: settings.ledger, moc: settings.moc,
  bot_mode: settings.bots, machine: settings.machine, attribution: settings.attribution,
  replay: Boolean(opts.replay), log_last_batch: logLastBatch,
  handoff, limits: LIMIT,
  verify_raw: settings.verifyRaw.map((d) => shown(resolve(dirname(wiki), d))),
  counts: {
    sessions: opts.replay ? selectedCompile.length : sessions.length,
    with_page: withPage, up_to_date: upToDate,
    pending: compileCandidates.length,
    selected: selectedCompile.length, selected_messages: usedMsgs, selected_chars: usedChars,
    no_page: noPageUnits.length,
    deferred: deferred.length, large: large.length, bots_skipped: bots.length, needs_attention: needsAttention.length,
  },
  units: selected, deferred, large, bots, needs_attention: needsAttention, warnings,
  continuations: [],
};
writeFileSync(join(out, "plan.json"), JSON.stringify(plan, null, 1) + "\n", "utf8");

const c = plan.counts;
console.log(`单元 ${c.sessions} | 有页 ${c.with_page} | 已编到最新 ${c.up_to_date} | 待编 ${c.pending} | 本轮编 ${c.selected}（${c.selected_messages} 条、${c.selected_chars} 字）`
  + ` | 只有机器消息不建页 ${c.no_page} | 预算顺延 ${c.deferred} | 大单元 ${c.large} | bot 单聊未编 ${c.bots_skipped} | 需人工定水位 ${c.needs_attention}`);
for (const u of selected) {
  if (u.status === "no-page") {
    console.log(`${String(u.order).padStart(2)}. ${u.slug} | 无页 ${u.compiled}→${u.total} 条（真人 0、机器 ${u.machine_msgs}、系统 ${u.system_msgs}）`
      + ` | ${u.from ?? "?"} — ${u.to ?? "?"} | 只有机器消息：不建页，记台账`);
    continue;
  }
  const scope = u.status === "replay"
    ? `重放 ${u.replay.from}→${u.replay.to} 条${u.replay.machine_only ? "（仅机器）" : ""}（点名 ${Array.isArray(u.attribs) ? u.attribs.length : "?"} 条，当前水位 ${u.compiled}）`
    : u.status === "increment" ? `${u.compiled}→${u.total} 条` : `新页 ${u.delta} 条`;
  console.log(`${String(u.order).padStart(2)}. ${u.slug} | ${scope} | ${u.load_chars} 字 | ${u.from ?? "?"} — ${u.to ?? "?"} | 水位:${u.watermark}`
    + ` | ${u.page ? `页 ${u.page} ${u.page_lines} 行` : `新页 sources/${u.slug}.md`}${u.continuation ? `（续页 ${u.continuation}）` : ""}`
    + ` | 预计 +${u.est_lines} 行（逐条单行）`
    + `${u.full ? "（已满：开续页，不改旧页）" : u.near_limit ? "（接近上限：放不下就开续页）" : ""}`
    + `${u.no_page_before ? ` | 此前不建页：${u.no_page_before}` : ""}`
    + (u.delta_file ? `\n     增量文件：${u.delta_file}` : ""));
}
if (!selected.length) console.log("本轮没有要编的增量。");
if (opts.brief) {
  console.log("== 页面速览 ==");
  const cut = (s, n) => ([...s].length > n ? `${[...s].slice(0, n).join("")}…` : s);
  for (const u of selected) {
    const head = `${String(u.order).padStart(2)}. ${u.slug}`;
    if (u.status === "no-page") { console.log(`${head}｜只有机器消息：不建页，记台账`); continue; }
    if (!u.page) { console.log(`${head}｜新页：新建 sources/${u.slug}.md，增量都写在这一页（预计 +${u.est_lines} 行）`); continue; }
    const o = pageOutline(readFileSync(join(wiki, u.page), "utf8"));
    console.log(`${head}｜页 ${u.page}｜${o.lines} 行｜预计 +${u.est_lines} 行${u.full ? "｜已满：先 --continue 开续页，增量写进续页的 Evidence Notes，旧页不改" : u.near_limit ? "｜接近上限：放不下就开续页" : ""}`);
    if (o.anchor >= 0) console.log(`   页头块第 ${o.headStart + 1}—${o.anchor + 1} 行；新的增量行加在第 ${o.anchor + 1} 行之后。末行：${cut(o.anchorText, 70)}`);
    else console.log("   页头没有引用块：新的增量行加在一级标题之后的说明段末尾");
    for (const hd of o.headings) console.log(`   L${hd.line} ${cut(hd.text, 60)}（节末 L${hd.sectionEnd}）`);
  }
}
for (const w of warnings) console.log(`提醒：${w}`);
for (const d of needsAttention) console.log(`需人工定水位：${d.slug} —— ${d.reason}`);
for (const x of large) console.log(`大单元（单独一轮编）：${x.slug} —— ${x.delta} 条 ${x.load_chars} 字`);
if (deferred.length) console.log(`顺延到下一轮：${deferred.map((x) => `${x.slug}(+${x.delta})`).join("、")}`);
if (bots.length) console.log(`bot 单聊默认不编 ${bots.length} 个（--include-bots 可纳入，明细见 plan.json 的 bots）`);
const pf = shown(join(out, "plan.json"));
console.log(`计划：${pf}`);
if (selected.length) {
  if (selectedCompile.length) {
    console.log(`开续页（页已满 200 行的单元必做，先开续页再写增量）：node ${shown(join(HERE, "mark.mjs"))} --plan ${pf} --slug <单元> --continue`);
  }
  console.log(`盖章（引句不逐字或点名缺失会被拒，页面不改写）：node ${shown(join(HERE, "mark.mjs"))} --plan ${pf} --slug <单元>[,<单元>…] [--moc "<一句话描述>" | --no-page --reason "<原因>"]`);
  if (settings.closing) console.log(`记 log 行与取批号：${settings.closing}`);
  console.log(`验收并放锁：node ${shown(join(HERE, "verify.mjs"))} --plan ${pf}${plan.verify_raw.length ? "" : " --raw <证据目录> [--raw <证据目录>…]"}`
    + ` && node ${shown(join(HERE, "lock.mjs"))} release --out ${shown(out)}`);
}
