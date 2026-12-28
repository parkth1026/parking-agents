#!/usr/bin/env node
// rehearse-continuation.mjs — 在目标 wiki 的副本上演练「近满页逐页开续页」。开发工具：改过 scripts/incremental/ 之后跑一次。
// 做法：复制目标 wiki → 给每个近满会话页造一个替身归档（已编的 N 条占位 + 1 条新消息）→ 出计划 → 取锁 →
//       逐页开续页、写一条增量、盖章 → 记 log → 验收 → 再出计划 → 放锁。只写副本：不写真实 wiki，不改技能目录。
// 用法（任意工作目录）:
//   node rehearse-continuation.mjs --repo <仓库根> [--wiki <目录>] [--im-groups <groups.json>] [--min-lines 180]
//       [--raw <目录>]… [--source <名>] [--out <报告文件>] [--work <目录>] [--keep] [--date YYYY-MM-DD]
//     --repo        目标仓库根，默认当前目录；默认读它的 wiki/。
//     --im-groups   IM 归档的在册表（{ groups: [{ slug, … }] }）。默认 <repo>/agent/evidence/im-archive/groups.json；
//                   文件不存在时演练全部近满页。
//     --raw         验收时每个证据目录额外要查的 raw 目录，可重复。
//     --source      把交接文件的 source 改成这个值。目标 SCHEMA 只对特定 source 套用目录页与台账时用。
//     --out         报告（Markdown）写到这个文件；不给就打到标准输出。
//     --work        工作目录。默认系统临时目录下新建一个，跑完即删；--keep 保留。
// 退出码: 0 全过 / 1 有异常 / 2 参数或环境不对
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CONT_RE, continuationName, countLines, currentPage } from "./scripts/incremental/pages.mjs";

const SELF = dirname(fileURLToPath(import.meta.url));
const INC = join(SELF, "scripts", "incremental");
const STUB = join(SELF, "fixtures-incremental", "stub-producer.mjs");
const MARK = "__rehearse_work__";
const FLAGS = new Set(["--repo", "--wiki", "--im-groups", "--min-lines", "--raw", "--source", "--out", "--work", "--keep", "--date"]);
const argv = process.argv.slice(2);
const val = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
const all = (k) => argv.flatMap((a, i) => (a === k && argv[i + 1] !== undefined ? [argv[i + 1]] : []));
const USAGE = "用法: node rehearse-continuation.mjs --repo <仓库根> [--wiki <目录>] [--im-groups <groups.json>] [--min-lines 180] [--raw <目录>]… [--source <名>] [--out <报告文件>] [--work <目录>] [--keep] [--date YYYY-MM-DD]";
const badArg = argv.find((a) => a.startsWith("--") && !FLAGS.has(a));
const REPO = resolve(val("--repo") ?? ".");
const WIKI = resolve(val("--wiki") ?? join(REPO, "wiki"));
const MIN = Number(val("--min-lines")) || 180;
const RAWS = all("--raw").map((p) => resolve(p));
const DATE = val("--date") ?? new Date().toISOString().slice(0, 10);
const out = []; const say = (s = "") => out.push(s);
if (badArg || !existsSync(join(WIKI, "sources"))) { console.log(`${USAGE}\n${badArg ? `不认识的参数：${badArg}` : `找不到 wiki：${WIKI} 下没有 sources/`}`); process.exit(2); }
const report = () => { const text = out.join("\n") + "\n"; if (val("--out")) { mkdirSync(dirname(resolve(val("--out"))), { recursive: true }); writeFileSync(val("--out"), text, "utf8"); console.log(`报告已写：${resolve(val("--out"))}`); } else process.stdout.write(text); };

// 工作目录：不许落在真实 wiki 或技能目录里；指定已有目录时，只接受空目录或本工具上次建的目录
const inside = (p, d) => { const r = relative(d, p); return r === "" || (!r.startsWith("..") && !/^[A-Za-z]:/.test(r)); };
let WORK = val("--work") ? resolve(val("--work")) : mkdtempSync(join(tmpdir(), "karpathy-rehearse-"));
if (inside(WORK, WIKI) || inside(WORK, SELF) || WORK === REPO) { console.log(`--work 不能是仓库根、真实 wiki 或技能目录：${WORK}`); process.exit(2); }
if (val("--work") && existsSync(WORK)) {
  const entries = readdirSync(WORK);
  if (entries.length && !(entries.length === 1 && entries[0] === MARK)) { console.log(`--work 目录不是空的，也不是本工具建的：${WORK}`); process.exit(2); }
  rmSync(WORK, { recursive: true, force: true });
}
mkdirSync(WORK, { recursive: true }); writeFileSync(join(WORK, MARK), "", "utf8");

const run = (args, cwd = WORK) => spawnSync(process.execPath, args, { cwd, encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, SKILL_ENV: join(WORK, "no-such-env.json") } });
const tailOf = (r, n = 300) => ((r.stdout ?? "") + (r.stderr ?? "")).replace(/\u001b\[[0-9;]*m/g, "").trim().slice(-n);
const snap = (dir) => Object.fromEntries(readdirSync(dir).sort().map((f) => { const s = statSync(join(dir, f)); return [f, `${s.size}:${s.mtimeMs}`]; }));
const sameSnap = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const REAL_SOURCES = join(WIKI, "sources");
const num = (s) => Number(String(s).replace(/,/g, ""));
// 页头计数：与 plan.mjs 同一口径的近似（机器水位标记优先，没有就读页头里的「N 条」）
const headerCount = (t) => {
  const lines = t.split("\n"); const end = lines.findIndex((l) => /^##\s/.test(l));
  const grab = (re, ls) => ls.flatMap((l) => [...l.matchAll(re)].map((x) => num(x[1])));
  const cands = [...grab(/(?:全窗|共|全量|单日|合计|总计|，)\s*\**\s*(\d[\d,]*)\s*条/g, end < 0 ? lines : lines.slice(0, end)), ...grab(/→\s*\**\s*(\d[\d,]*)\s*条/g, lines)];
  return cands.length ? Math.max(...cands) : null;
};

let bad = 0;
try {
  const before0 = snap(REAL_SOURCES);
  // ---- 1. 近满会话页 ----
  const groupsFile = resolve(val("--im-groups") ?? join(REPO, "agent", "evidence", "im-archive", "groups.json"));
  const IM = existsSync(groupsFile) ? new Set((JSON.parse(readFileSync(groupsFile, "utf8")).groups ?? []).map((g) => g.slug)) : null;
  // 按会话的「当前页」判断近满：当前页可能是首页，也可能是已开出的续页（续页满了再开下一页）
  const slugs = IM ?? new Set(readdirSync(REAL_SOURCES).filter((n) => n.endsWith(".md") && !CONT_RE.test(n.slice(0, -3))).map((n) => n.slice(0, -3)));
  const pages = [];
  for (const slug of slugs) {
    const cur = currentPage(WIKI, slug);
    if (!cur) continue;
    const raw = readFileSync(cur.path, "utf8"); const t = raw.replace(/\r\n/g, "\n"); const n = countLines(t);
    if (n < MIN) continue;
    const marks = [...t.matchAll(/<!--\s*archive-watermark:(.*?)\s+messages=(\d+)\s*-->/g)].map((m) => ({ slug: m[1].trim(), n: Number(m[2]) }));
    const L = t.split("\n"); const h2 = L.findIndex((l, i) => i > 0 && /^##\s/.test(l));
    let lq = -1; for (let i = 0; i < h2; i++) if (/^>/.test(L[i])) lq = i;
    pages.push({ slug, lines: n, page: cur.name, next: continuationName(slug, cur.index + 1), mark: marks.length ? marks[marks.length - 1] : null, head: headerCount(t), crlf: raw.includes("\r\n"), lastQuoteLen: lq >= 0 ? [...L[lq]].length : 0 });
  }
  const managed = pages.filter((p) => (p.mark ? p.mark.slug === p.slug : p.head !== null));
  say(`# 近满会话页逐页开续页演练（wiki 副本，${DATE}）`);
  say(`来源：${WIKI.replace(/\\/g, "/")}；在册表：${IM ? groupsFile.replace(/\\/g, "/") : "（没有，按全部会话页）"}`);
  say(`当前页 ≥${MIN} 行的会话 ${pages.length} 个：带机器水位标记的 ${pages.filter((p) => p.mark).length} 个，只有页头计数的 ${pages.filter((p) => !p.mark && p.head !== null).length} 个，两种都没有的 ${pages.filter((p) => !p.mark && p.head === null).length} 个。`);
  for (const p of pages.filter((p) => !p.mark && p.head === null)) say(`- 读不出水位（出计划时会进需人工定水位）：[[${p.slug}]] ${p.lines} 行`);
  say(`本轮逐个试开：${managed.length} 个（每个模拟来 1 条新消息）。`);
  for (const p of managed.filter((x) => x.page !== x.slug)) say(`- 当前页已是续页的：[[${p.slug}]] 的当前页 [[${p.page}]]，本次开 [[${p.next}]]`);
  if (!managed.length) throw Object.assign(new Error("没有可演练的页"), { none: true });

  // ---- 2. 副本与替身归档 ----
  cpSync(WIKI, join(WORK, "wiki"), { recursive: true });
  const groups = [];
  for (const p of managed) {
    const done = p.mark ? p.mark.n : p.head;
    const dir = join(WORK, "archive", p.slug); mkdirSync(dir, { recursive: true });
    const msgs = [];
    for (let i = 0; i < done; i++) msgs.push({ id: `om_h${i}`, time: `2026-08-${String(1 + (i % 28)).padStart(2, "0")} ${String(i % 24).padStart(2, "0")}:00`, sender: "历史", sender_type: "user", msg_type: "text", content: `历史消息 ${i}` });
    msgs.push({ id: "om_new_1", time: `${DATE} 08:10`, sender: "演练", sender_type: "user", msg_type: "text", content: "近满页演练：这是满页之后的第一条消息。" });
    writeFileSync(join(dir, "messages.json"), JSON.stringify({ messages: msgs }, null, 1) + "\n", "utf8");
    groups.push({ slug: p.slug, chat_id: `oc_${done}`, name: p.slug, kind: p.slug.startsWith("p2p-") ? "p2p" : "group", peer_type: "human" });
  }
  writeFileSync(join(WORK, "archive", "groups.json"), JSON.stringify({ groups }, null, 1) + "\n", "utf8");
  const h = run([STUB, "--archive-dir", "archive", "--handoff", "handoff.json", "--cycle", DATE, "--changed", managed.map((p) => `${p.slug}=1`).join(",")]);
  if (h.status !== 0) throw new Error(`替身写交接文件失败：${tailOf(h, 200)}`);
  if (val("--source")) {
    const hp = join(WORK, "handoff.json"); const H = JSON.parse(readFileSync(hp, "utf8")); H.source = val("--source");
    writeFileSync(hp, JSON.stringify(H, null, 1) + "\n", "utf8");
  }

  // ---- 3. 出计划、取锁 ----
  const p = run([join(INC, "plan.mjs"), "--handoff", "handoff.json", "--wiki", "wiki", "--out", "plan1"]);
  const planFile = join(WORK, "plan1", "plan.json");
  const P = p.status === 0 && existsSync(planFile) ? JSON.parse(readFileSync(planFile, "utf8")) : null;
  say(`- 出计划：exit=${p.status}；单元 ${P?.units.length ?? "—"}；预算顺延 ${P?.deferred?.length ?? "—"}；需人工定水位 ${P?.needs_attention?.length ?? "—"}`);
  if (!P) { say("```" + "\n" + tailOf(p, 1200) + "\n```"); bad++; throw new Error("出计划失败"); }
  for (const x of P.needs_attention ?? []) say(`    需人工定水位：${JSON.stringify(x).slice(0, 160)}`);
  const planned = new Set((P.units ?? []).map((u) => u.slug));
  for (const pg of managed.filter((x) => !planned.has(x.slug))) {
    const where = Object.entries(P).filter(([, v]) => Array.isArray(v) && v.some((x) => x && x.slug === pg.slug)).map(([k]) => k);
    say(`- 计划里没有这个会话（本轮不演练）：[[${pg.slug}]]${where.length ? `（出现在计划的 ${where.join("、")}）` : ""}`);
  }
  const locked = run([join(INC, "lock.mjs"), "acquire", "--out", "plan1"]);
  say(`- 取锁：exit=${locked.status}`);
  if (locked.status !== 0) throw new Error(`取锁失败：${tailOf(locked, 200)}`);

  // ---- 4. 逐页开续页、写增量、盖章 ----
  say("");
  say("| 会话页 | 行数 | 水位（来源） | 页头引用块末行（字符） | 开续页 | 旧页改动 | 续页 Related | 目录页那一行 |");
  say("| --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const u of P.units) {
    const pg = managed.find((x) => x.slug === u.slug); const oldPath = join(WORK, "wiki", "sources", `${pg.page}.md`);
    const beforeRaw = readFileSync(oldPath, "utf8"); const before = beforeRaw.replace(/\r\n/g, "\n").split("\n");
    const c = run([join(INC, "mark.mjs"), "--plan", planFile, "--slug", u.slug, "--continue"]);
    const next = pg.next; const contPath = join(WORK, "wiki", "sources", `${next}.md`);
    const wm = `${u.compiled}（${u.watermark === "marker" ? "标记" : "页头"}）`;
    if (c.status !== 0 || !existsSync(contPath)) { bad++; say(`| [[${u.slug}]] | ${pg.lines} | ${wm} | ${pg.lastQuoteLen || "无"} | **exit=${c.status}** ${tailOf(c, 120)} | — | — | — |`); continue; }
    const afterRaw = readFileSync(oldPath, "utf8"); const after = afterRaw.replace(/\r\n/g, "\n").split("\n");
    const changed = after.map((l, i) => (l === before[i] ? -1 : i)).filter((i) => i >= 0);
    const pointerAt = after.map((l, i) => (l.includes(`[[${next}]]`) ? i : -1)).filter((i) => i >= 0);
    const cont = readFileSync(contPath, "utf8");
    const rel = cont.split("## Related\n")[1]?.split("\n").filter((l) => /^-\s/.test(l)) ?? [];
    const mocPath = join(WORK, "wiki", "mocs", "素材总目.md");
    const mocLine = existsSync(mocPath) ? readFileSync(mocPath, "utf8").split(/\r?\n/).find((l) => l.includes(`[[${next}]]`)) ?? "未登记" : "（没有目录页）";
    const okLines = countLines(afterRaw) === countLines(beforeRaw) && pointerAt.length === 1 && /^>/.test(after[pointerAt[0]])
      && changed.every((i) => i === pointerAt[0] || /^updated:/.test(after[i]))
      && (!pg.crlf || !/(?<!\r)\n/.test(afterRaw)) && afterRaw.endsWith(pg.crlf ? "\r\n" : "\n");
    if (!okLines) bad++;
    say(`| [[${u.slug}]] | ${pg.lines} | ${wm} | ${pg.lastQuoteLen || "无"} | ${okLines ? "过" : "**异常**"} | ${changed.length} 行（第 ${changed.map((i) => i + 1).join("、")} 行），仍 ${countLines(afterRaw)} 行 | ${rel.length} 条：${rel.map((l) => l.replace(/ — .*$/, "")).join(" ")} | ${[...mocLine.replace(/^- \[\[[^\]]+\]\] — /, "")].length} 字 |`);
    if (!okLines) say(`    - 异常明细：changed=${JSON.stringify(changed)} pointerAt=${JSON.stringify(pointerAt)} lines ${countLines(beforeRaw)}→${countLines(afterRaw)} crlf=${pg.crlf}`);
    let L = cont.split("\n"); const q = L.map((l, i) => (/^>/.test(l) ? i : -1)).filter((i) => i >= 0);
    L.splice(q[q.length - 1] + 1, 0, `> **${DATE} 增量轮**：${u.compiled} → **${u.total} 条**（+1）。`);
    const r = L.findIndex((l) => /^##\s*Related/.test(l));
    L.splice(r, 0, `## ${DATE} 增量（+1）`, "", "- 08:10 发来一条演练消息，说明这是满页之后的第一条。", "");
    writeFileSync(contPath, L.join("\n"), "utf8");
    const s = run([join(INC, "mark.mjs"), "--plan", planFile, "--slug", u.slug]);
    if (s.status !== 0) { bad++; say(`    - 盖章失败：${tailOf(s, 160)}`); }
  }
  say("");
  say(`逐页结果：${P.units.length} 页里异常 ${bad} 处。`);

  // ---- 5. 记 log、验收、放锁、再出计划 ----
  const logPath = join(WORK, "wiki", "log.md"); const logRaw = readFileSync(logPath, "utf8"); const eol = logRaw.includes("\r\n") ? "\r\n" : "\n";
  writeFileSync(logPath, `${logRaw}${logRaw.endsWith("\n") ? "" : eol}| ${P.date ?? DATE} | ingest | incremental-loopback（plan1）：近满页演练，${P.units.length} 个会话页各开下一页续页并 +1。 |${eol}`, "utf8");
  const v = run([join(INC, "verify.mjs"), "--plan", planFile, ...RAWS.flatMap((d) => ["--raw", d])]);
  const vl = (v.stdout ?? "").split("\n");
  say("");
  say("## 验收");
  say(`exit=${v.status}；ok ${vl.filter((l) => /^\s+ok/.test(l)).length} 项，FAIL ${vl.filter((l) => /^\s*FAIL/.test(l)).length} 项`);
  for (const l of vl.filter((l) => /^\s*FAIL/.test(l) || /validate-wiki|verify (PASS|FAIL)/.test(l))) say(`- ${l.trim()}`);
  if (v.status !== 0) { bad++; say("```" + "\n" + (v.stdout + v.stderr).split("\n").slice(-40).join("\n") + "\n```"); }
  const rel = run([join(INC, "lock.mjs"), "release", "--out", "plan1"]);
  say(`- 放锁：exit=${rel.status}`);
  if (rel.status !== 0) bad++;
  const p2 = run([join(INC, "plan.mjs"), "--handoff", "handoff.json", "--wiki", "wiki", "--out", "plan2", "--no-export"]);
  const P2 = p2.status === 0 && existsSync(join(WORK, "plan2", "plan.json")) ? JSON.parse(readFileSync(join(WORK, "plan2", "plan.json"), "utf8")) : null;
  say(`- 再出计划：exit=${p2.status}；待编 ${P2?.units.length ?? "—"}`);
  const untouched = sameSnap(before0, snap(REAL_SOURCES));
  say(`- 真实 wiki 的 sources 没被改动：${untouched ? "是" : "否（有文件变了！）"}`);
  if (!untouched) bad++;
} catch (e) {
  if (!e?.none) { bad++; say(`- 中止：${e?.message ?? e}`); }
} finally {
  report();
  if (val("--keep")) console.log(`工作目录保留：${WORK}`); else rmSync(WORK, { recursive: true, force: true });
}
process.exit(bad ? 1 : 0);
