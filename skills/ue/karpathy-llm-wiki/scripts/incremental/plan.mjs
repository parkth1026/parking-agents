#!/usr/bin/env node
// plan.mjs — 增量回流第 1 步：列出交接文件里还没编进 wiki 的归档单元，给选中的单元导出增量文件。
// 「已编到第几条」（水位）从 wiki 页读：页尾机器标记优先；没有标记的旧页取页面计数里不超过库存条数的
// 最大值；读不出的列进 needs_attention，不猜。每次看交接文件里的全部单元，所以上一轮顺延或漏编的不会丢。
// 归档的消息库格式只归生产者技能：本脚本只调交接文件声明的两条只读命令（统计一段、导出一段）。
// 用法: node plan.mjs --handoff <交接文件> --wiki <wikiDir> [--out <目录>] [--units a,b] [--include-bots] [--brief]
//                    [--max-units N] [--max-messages N] [--max-chars N] [--max-unit-chars N] [--no-export] [--lock <锁文件>]
//        --units 只看指定单元（写明的 bot 单聊也编），仍受预算约束
//        --brief 屏幕上另印「页面速览」：每个已有页单元的页路径、页头块行号与末行、各标题的行号与节末行号。一次看全，改页前不必逐页 grep
//                   （2026-12-11 复盘加：一轮 20 个单元，找追加点与页路径花了约 28 步）
//        --no-export 只出计划表（审计用），不留快照、不出增量文件
// 退出码: 0 已生成 / 2 参数或前置不满足 / 3 编译锁被占
// 默认输出到 <wiki 上级目录>/.wiki-work/incremental/<日期-时分>/：
//   plan.json、delta/NN-<单元>.md（增量）、before/<单元>.md（改前页面快照，验收门取新增行用）
// 交接文件里的相对路径以当前工作目录为基准，所以要从生成它时的同一目录执行。
// 页面定位走 pages.mjs：单元已有续页（<slug>（续 N））时，水位与追加都落在页序最大的那一页。
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_LINES, countLines, currentPage, pageOutline } from "./pages.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const NEAR_LINES = 180;                    // 页到这个行数就提示「先删标题后的空行，放不下就开续页」；到了 MAX_LINES（pages.mjs）则本轮必须开续页
const NOTICE_GROUP_HUMAN = 30;             // 无页单元真人消息不超过这么多条、且八成字数是机器发的 → 通知群
const NOTICE_GROUP_SHARE = 0.8;

const opts = { "max-units": 20, "max-messages": 1500, "max-chars": 60000, "max-unit-chars": 100000 };
const KEYS = ["handoff", "wiki", "out", "units", "lock", "max-units", "max-messages", "max-chars", "max-unit-chars"];
const FLAGS = ["--include-bots", "--no-export", "--brief"];
const USAGE = "用法: node plan.mjs --handoff <交接文件> --wiki <wikiDir> [--out <目录>] [--units a,b] [--include-bots] [--brief] "
  + "[--max-units N] [--max-messages N] [--max-chars N] [--max-unit-chars N] [--no-export] [--lock <锁文件>]";
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (FLAGS.includes(a)) { opts[a.slice(2)] = true; continue; }
  const v = process.argv[i + 1];
  if (a.startsWith("--") && v && !v.startsWith("--") && KEYS.includes(a.slice(2))) { opts[a.slice(2)] = v; i++; continue; }
  console.log(USAGE); process.exit(2);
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
//   - verify_raw: agent/research, .wiki-work/staleness-stubs      验收门传给 validate-wiki 的证据目录（逗号分隔，各跑一次校验），相对 wiki 的上级目录
//   closing: <一句话>      记 log 行与取批号用的收尾工具（给人读的说明，脚本不解析），屏幕末尾随下一条命令印出
function loopbackSettings(schemaDir, source) {
  const s = { lock: "../.wiki-work/compile.lock", lockMinutes: 90, ledger: `${source}-no-page.json`, moc: null, verifyRaw: [], closing: null };
  const p = join(schemaDir, "SCHEMA.md"); if (!existsSync(p)) return s;
  const lines = readFileSync(p, "utf8").split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+Incremental Loopback\s*$/.test(l));
  if (start < 0) return s;
  for (const l of lines.slice(start + 1)) {
    if (/^##\s/.test(l)) break;
    if (!/^\s*-\s/.test(l)) continue;                        // 只认列表行，说明文字跳过
    const kv = Object.fromEntries([...l.matchAll(/(\w+):\s*([^|]+)/g)].map((m) => [m[1], m[2].trim()]));
    if (kv.lock) { s.lock = kv.lock.replace(/\s*\(\d+\s*minutes\)\s*$/, ""); const m = l.match(/\((\d+)\s*minutes\)/); if (m) s.lockMinutes = Number(m[1]); }
    if (kv.verify_raw) s.verifyRaw = kv.verify_raw.split(",").map((x) => x.trim()).filter(Boolean);
    if (kv.closing) s.closing = kv.closing;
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
const run = (tmpl, vars) => {                               // 调交接文件声明的命令，占位符 {slug} {from} {to} {out} {spec} {archive_dir}
  const argv = tmpl.map((t) => t.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)));
  return spawnSync(argv[0], argv.slice(1), { encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
};

// ---------- 页面水位 ----------
// 没有机器标记的旧页只认两种计数：页头块里带锚词的「N 条」（全窗/共/全量…，后面是构成明细），与全文的「→ N 条」（增量注）。
// 页头引用块里的交叉引用（「[[某群]] 发言分布某某 16 条」）没有锚词，不算。候选值里取 ≤ 库存条数的最大值。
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

// ---------- 逐单元看水位 ----------
const ledgerPath = join(wiki, settings.ledger);
const ledger = existsSync(ledgerPath) ? json(ledgerPath) : {};
const sessions = h.sessions.filter((s) => s && !s.retired && Number.isInteger(s.total) && s.total >= 0);
const want = opts.units ? new Set(opts.units.split(",").map((s) => s.trim()).filter(Boolean)) : null;
if (want) for (const s of want) if (!sessions.some((x) => x.slug === s)) { console.log(`交接文件里没有这个单元（或已退役、还没有消息库）：${s}`); process.exit(2); }

const candidates = []; const needsAttention = []; const bots = []; const scanned = new Set();   // scanned：本轮实际看过的单元，交接对照只看这些
let upToDate = 0; let withPage = 0;
for (const g of sessions) {
  if (want && !want.has(g.slug)) continue;
  scanned.add(g.slug);
  const total = g.total;
  const cur = currentPage(wiki, g.slug);               // 首页或页序最大的续页；水位从这一页读
  const base = { slug: g.slug, name: g.name ?? g.slug, kind: g.kind ?? "group", total, page: cur ? `sources/${cur.name}.md` : null,
    page_name: cur?.name ?? null, continuation: cur?.index ?? 0,
    render_file: g.render_file ? resolve(g.render_file) : null };   // 绝对路径：验收门按它核引句，与执行目录无关
  const take = (u) => {
    if (g.peer_type === "bot" && !opts["include-bots"] && !(want && want.has(g.slug))) { bots.push({ slug: g.slug, delta: u.delta, page: u.page }); return; }
    candidates.push(u);
  };
  if (!cur) {
    const seen = ledger[g.slug]?.messages ?? 0;
    if (total <= seen) { upToDate++; continue; }
    take({ ...base, status: "new-page", compiled: seen, delta: total - seen, watermark: seen ? "ledger" : "none", page_lines: 0, near_limit: false,
      no_page_before: seen ? ledger[g.slug].reason ?? "" : null });
    continue;
  }
  withPage++;
  const text = readFileSync(cur.path, "utf8");
  const w = watermarkOf(text, g.slug, total);
  if (w.problem) { needsAttention.push({ slug: g.slug, reason: w.problem }); continue; }
  if (total <= w.m) { upToDate++; continue; }
  const pageLines = countLines(text);
  take({ ...base, status: "increment", compiled: w.m, delta: total - w.m, watermark: w.source, page_lines: pageLines,
    near_limit: pageLines >= NEAR_LINES, full: pageLines >= MAX_LINES });   // full：出计划时当前页已满，本轮必须开续页，不往旧页里加内容
}

// ---------- 信息量：问生产者的统计命令 ----------
// 只有真人发的消息可能带业务信息。统计口径在生产者那边，这里只拿结果做取舍与预算。
const warnings = [];
mkdirSync(out, { recursive: true });
const specFile = join(out, "stats-spec.json");
writeFileSync(specFile, JSON.stringify(candidates.map((u) => ({ slug: u.slug, from: u.compiled, to: u.total }))));
const sr = candidates.length ? run(h.stats_command, { archive_dir: h.archive_dir ?? "", spec: specFile }) : { status: 0, stdout: "[]" };
let stats = null;
try { stats = JSON.parse(sr.stdout.slice(sr.stdout.indexOf("["))); } catch { stats = null; }
if (sr.status !== 0 || !Array.isArray(stats)) {
  console.log(`统计命令失败（交接文件的 stats_command）：\n${(sr.stdout + sr.stderr).slice(-600)}`); process.exit(2);
}
const bySlug = new Map(stats.map((x) => [x.slug, x]));
const kept = [];
for (const u of candidates) {
  const st = bySlug.get(u.slug);
  if (!st || st.error) { needsAttention.push({ slug: u.slug, reason: st?.error ?? "统计命令没有返回这个单元" }); continue; }
  if (st.to !== u.total) { warnings.push(`交接文件之后归档又变了：${u.slug} 库存 ${u.total} → ${st.to}，本轮按现库存编`); u.total = st.to; u.delta = st.delta; }
  u.delta_chars = st.delta_chars; u.app_chars = st.app_chars; u.human_msgs = st.human_msgs; u.user_runs = st.user_runs ?? [];   // 真人消息的连续段 [起, 止)
  u.low_info = u.delta_chars < 40; u.machine_only = u.human_msgs === 0;
  // 无页、真人消息很少、八成以上字数是机器发的（典型：CI 通知群）→ 增量文件只导出真人的那几段，预算也只算这部分
  u.notice_group = !u.page && u.human_msgs > 0 && u.human_msgs <= NOTICE_GROUP_HUMAN && u.app_chars / Math.max(1, u.delta_chars) >= NOTICE_GROUP_SHARE;
  u.load_msgs = u.notice_group ? u.human_msgs : u.delta; u.load_chars = u.notice_group ? u.delta_chars - u.app_chars : u.delta_chars;
  u.from = st.first_time ?? null; u.to = st.last_time ?? null;
  kept.push(u);
}
candidates.length = 0; candidates.push(...kept);

// ---------- 预算：先到先编（按第一条未编消息的时间）。第一个单元必取，防大单元被天天顺延 ----------
candidates.sort((a, b) => String(a.from).localeCompare(String(b.from)) || (a.slug < b.slug ? -1 : 1));
const brief = ({ slug, name, status, page, page_name, continuation, compiled, total, delta, delta_chars, from, to, page_lines, watermark }) =>
  ({ slug, name, status, page, page_name, continuation, compiled, total, delta, delta_chars, from, to, page_lines, watermark });
const large = []; const deferred = [];
let usedUnits = 0; let usedMsgs = 0; let usedChars = 0;
for (const u of candidates) {
  const verdict = u.load_chars > LIMIT.max_unit_chars ? "large"
    : usedUnits === 0 ? "take"
    : usedUnits < LIMIT.max_units && usedMsgs + u.load_msgs <= LIMIT.max_messages && usedChars + u.load_chars <= LIMIT.max_chars ? "take" : "budget";
  if (verdict === "take") { usedUnits++; usedMsgs += u.load_msgs; usedChars += u.load_chars; u.order = usedUnits; }
  else (verdict === "large" ? large : deferred).push({ ...brief(u), load_chars: u.load_chars,
    reason: verdict === "large" ? `单单元超过 ${LIMIT.max_unit_chars} 字，须单独一轮` : "超出本轮预算" });
}
const selected = candidates.filter((u) => u.order);

// ---------- 导出增量，留改前快照 ----------
if (!opts["no-export"]) {
  mkdirSync(join(out, "delta"), { recursive: true });
  mkdirSync(join(out, "before"), { recursive: true });
  for (const u of [...selected]) {
    if (u.page && !existsSync(join(out, "before", `${u.slug}.md`))) cpSync(join(wiki, u.page), join(out, "before", `${u.slug}.md`));   // 只在首次留档：中途重跑计划不覆盖改前状态
    const file = join(out, "delta", `${String(u.order).padStart(2, "0")}-${u.slug}.md`);
    let ok = true;
    if (u.notice_group) {
      const parts = [];
      for (const [a, b] of u.user_runs) { const part = `${file}.${a}-${b}.part`; const r = run(h.export_command, { archive_dir: h.archive_dir ?? "", slug: u.slug, from: a, to: b, out: part });
        if (r.status !== 0) { ok = false; break; } parts.push(readFileSync(part, "utf8")); rmSync(part); }
      if (ok) writeFileSync(file, `> 本单元机器通知占 ${Math.round(100 * u.app_chars / Math.max(1, u.delta_chars))}%。本文件只列真人发的 ${u.human_msgs} 条消息；`
        + `其余 ${u.delta - u.human_msgs} 条机器通知未列出，原文在归档的渲染文件里。\n\n` + parts.join("\n"), "utf8");
    } else ok = run(h.export_command, { archive_dir: h.archive_dir ?? "", slug: u.slug, from: u.compiled, to: u.total, out: file }).status === 0;
    if (!ok) { usedUnits--; usedMsgs -= u.load_msgs; usedChars -= u.load_chars; delete u.order; selected.splice(selected.indexOf(u), 1);
      needsAttention.push({ slug: u.slug, reason: "增量导出失败，见生产者命令输出" }); continue; }
    u.delta_file = shown(file);
  }
  selected.forEach((u, i) => { u.order = i + 1; });   // 中途有单元导出失败被移出，序号重排，屏幕上不留空号
}

// ---------- 对照交接文件：报了新增、页面却已在末尾的，提醒核对页头计数 ----------
let handoff = null;
{
  const pending = new Set(candidates.map((u) => u.slug));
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
    if (h.cycle && String(touched(slug)) >= h.cycle) continue;   // 交接之后页面动过，视为已吸收
    warnings.push(`交接文件报 ${slug} 新增 ${c.new_messages} 条，但页面计数已在库存末尾：核对页头计数是否虚高`);
  }
  handoff = { path: shown(handoffPath), source: h.source ?? null, cycle: h.cycle ?? null, generated_at: h.generated_at ?? null };
}

const plan = {
  schema: "incremental-plan/1", generated_at: now.toISOString(), date: today,
  cwd: process.cwd(),                              // 下面各相对路径的基准：盖章、验收、放锁换目录执行也找得到文件
  wiki: shown(wiki), out: shown(out), lock: shown(lockFile), lockMinutes: settings.lockMinutes,
  ledger: settings.ledger, moc: settings.moc, handoff, limits: LIMIT,
  verify_raw: settings.verifyRaw.map((d) => shown(resolve(dirname(wiki), d))),
  counts: { sessions: sessions.length, with_page: withPage, up_to_date: upToDate, pending: candidates.length,
    selected: selected.length, selected_messages: usedMsgs, selected_chars: usedChars,
    deferred: deferred.length, large: large.length, bots_skipped: bots.length, needs_attention: needsAttention.length },
  units: selected, deferred, large, bots, needs_attention: needsAttention, warnings,
  continuations: [],                             // 本轮开的续页，由 mark.mjs --continue 追加；验收门据此查指针与登记
};
writeFileSync(join(out, "plan.json"), JSON.stringify(plan, null, 1) + "\n", "utf8");

const c = plan.counts;
console.log(`单元 ${c.sessions} | 有页 ${c.with_page} | 已编到最新 ${c.up_to_date} | 待编 ${c.pending} | 本轮编 ${c.selected}（${c.selected_messages} 条、${c.selected_chars} 字）`
  + ` | 预算顺延 ${c.deferred} | 大单元 ${c.large} | bot 单聊未编 ${c.bots_skipped} | 需人工定水位 ${c.needs_attention}`);
for (const u of selected) {
  const scope = u.notice_group ? `增量 ${u.delta} 条，只导真人 ${u.human_msgs} 条` : u.status === "increment" ? `${u.compiled}→${u.total} 条` : `新页 ${u.delta} 条`;
  console.log(`${String(u.order).padStart(2)}. ${u.slug} | ${scope} | ${u.load_chars} 字 | ${u.from ?? "?"} — ${u.to ?? "?"} | 水位:${u.watermark}`
    + ` | ${u.page ? `页 ${u.page} ${u.page_lines} 行` : `新页 sources/${u.slug}.md`}${u.continuation ? `（续页 ${u.continuation}）` : ""}${u.full ? "（已满：开续页，不改旧页）" : u.near_limit ? "（接近上限：放不下就开续页）" : ""}${u.machine_only ? " | 无真人消息" : u.low_info ? " | 低信息量（不到 40 字）" : ""}${u.no_page_before ? ` | 此前不建页：${u.no_page_before}` : ""}`
    + (u.delta_file ? `\n     增量文件：${u.delta_file}` : ""));
}
if (!selected.length) console.log("本轮没有要编的增量。");
if (opts.brief) {                                 // 页面速览：改页要用的行号一次印全。读页面内容仍用 Read 的 offset/limit
  console.log("== 页面速览 ==");
  const cut = (s, n) => ([...s].length > n ? `${[...s].slice(0, n).join("")}…` : s);
  for (const u of selected) {
    const head = `${String(u.order).padStart(2)}. ${u.slug}`;
    if (!u.page) { console.log(`${head}｜新页：新建 sources/${u.slug}.md，增量都写在这一页`); continue; }
    if (u.machine_only) { console.log(`${head}｜页 ${u.page}｜无真人消息：不必读增量，直接盖章`); continue; }
    const o = pageOutline(readFileSync(join(wiki, u.page), "utf8"));
    console.log(`${head}｜页 ${u.page}｜${o.lines} 行${u.full ? "｜已满：先 --continue 开续页，增量写进续页的 Evidence Notes，旧页不改" : u.near_limit ? "｜接近上限：放不下就开续页" : ""}`);
    if (o.anchor >= 0) console.log(`   页头块第 ${o.headStart + 1}—${o.anchor + 1} 行；新的增量行加在第 ${o.anchor + 1} 行之后。末行：${cut(o.anchorText, 70)}`);
    else console.log("   页头没有引用块：新的增量行加在一级标题之后的说明段末尾");
    for (const h of o.headings) console.log(`   L${h.line} ${cut(h.text, 60)}（节末 L${h.sectionEnd}）`);
  }
}
for (const w of warnings) console.log(`提醒：${w}`);
for (const d of needsAttention) console.log(`需人工定水位：${d.slug} —— ${d.reason}`);
for (const x of large) console.log(`大单元（单独一轮编）：${x.slug} —— ${x.delta} 条 ${x.load_chars} 字`);
if (deferred.length) console.log(`顺延到下一轮：${deferred.map((x) => `${x.slug}(+${x.delta})`).join("、")}`);
if (bots.length) console.log(`bot 单聊默认不编 ${bots.length} 个（--include-bots 可纳入，明细见 plan.json 的 bots）`);
const pf = shown(join(out, "plan.json"));
console.log(`计划：${pf}`);
if (selected.length) {                       // 下一步的命令直接给出，省得翻规则文件
  console.log(`开续页（页已满 200 行的单元必做，先开续页再写增量）：node ${shown(join(HERE, "mark.mjs"))} --plan ${pf} --slug <单元> --continue`);
  console.log(`盖章（引句不逐字会被拒，页面不改写）：node ${shown(join(HERE, "mark.mjs"))} --plan ${pf} --slug <单元>[,<单元>…] [--moc "<一句话描述>" | --no-page --reason "<原因>"]`);
  if (settings.closing) console.log(`记 log 行与取批号：${settings.closing}`);
  console.log(`验收并放锁：node ${shown(join(HERE, "verify.mjs"))} --plan ${pf}${plan.verify_raw.length ? "" : " --raw <证据目录> [--raw <证据目录>…]"}`
    + ` && node ${shown(join(HERE, "lock.mjs"))} release --out ${shown(out)}`);
}
