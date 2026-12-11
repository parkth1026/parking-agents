#!/usr/bin/env node
// run-tests-incremental.mjs — 「增量回流（持续归档源）」的回归测试：黑盒跑 scripts/incremental/ 的四个脚本
// （plan → lock → mark → verify）。生产者用替身（fixtures-incremental/stub-producer.mjs）：不依赖任何真实
// 归档引擎，全程在 os.tmpdir() 沙箱里；SKILL_ENV 指向不存在的文件，验收门里的 validate-wiki 不回退真实机器配置。
// 惯例同 run-tests.mjs：check() 计数器 + 黑盒执行。退出码 0 = 全过 / 1 = 有失败。改动增量回流的脚本或规则后必跑。
import { spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const INC = join(HERE, "scripts", "incremental");
const FIX = join(HERE, "fixtures-incremental");
const ROOT = mkdtempSync(join(tmpdir(), "karpathy-incremental-"));
console.log(`sandbox: ${ROOT}`);
const ENV = { ...process.env, SKILL_ENV: join(ROOT, "no-such-env.json") };
// 目标 wiki 的 SCHEMA 里声明部署参数的样子（与 WDP6-product 的 wiki 同形）
const SCHEMA_LOOPBACK = "\n## Incremental Loopback\n\n- lock: ../.wiki-work/compile.lock (90 minutes)\n"
  + "- source: stub-archive | ledger: im-archive-no-page.json | moc: mocs/素材总目.md\n- verify_raw: agent/research, .wiki-work/staleness-stubs\n";
const DELTA_CHARS = ["新增一条", "img_v3_newone", "00000003-说明.pdf", "演示.mp4", "大文件.zip"].reduce((n, s) => n + s.length, 0);   // 测试群第 4—8 条的字数，独立于替身算出

let pass = 0; let fail = 0;
function check(name, cond, detail = "") {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; console.log(`  FAIL  ${name}${detail ? ` —— ${detail}` : ""}`); }
}
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const tail = (r) => (r.stdout + r.stderr).slice(-500);
const editLines = (path, fn) => { const L = readFileSync(path, "utf8").split("\n"); writeFileSync(path, fn(L).join("\n"), "utf8"); };
const addHeaderNote = (path, note) => editLines(path, (L) => { const i = L.findIndex((l) => /^##\s/.test(l)); return [...L.slice(0, i), note, "", ...L.slice(i)]; });
const addSection = (path, heading, bullets) => editLines(path, (L) => { const i = L.findIndex((l) => /^##\s*Related/.test(l)); return [...L.slice(0, i), heading, "", ...bullets, "", ...L.slice(i)]; });
const insertBeforeRelated = (path, line) => editLines(path, (L) => { const i = L.findIndex((l) => /^##\s*Related/.test(l)); return [...L.slice(0, i), line, "", ...L.slice(i)]; });
const push = (archive, slug, msg) => {                // 往消息库末尾加一条（模拟生产者又同步了一轮）
  const p = join(archive, slug, "messages.json"); const s = json(p); s.messages.push(msg); writeFileSync(p, JSON.stringify(s, null, 1) + "\n", "utf8");
};
const pageText = (b, slug) => readFileSync(join(b.wiki, "sources", `${slug}.md`), "utf8");

// ---------- 沙箱 ----------
// 一个沙箱＝一个伪仓库根：wiki/（种子页面）、archive/（替身的消息库）。计划、锁、台账全落在里面。
function bind(dir) {
  const node = (script, argv, cwd = dir) => spawnSync(process.execPath, [join(INC, script), ...argv], { encoding: "utf8", windowsHide: true, cwd, env: ENV });
  const stub = (argv) => spawnSync(process.execPath, [join(FIX, "stub-producer.mjs"), "--archive-dir", "archive", ...argv], { encoding: "utf8", windowsHide: true, cwd: dir, env: ENV });
  return { dir, wiki: join(dir, "wiki"), archive: join(dir, "archive"), handoff: join(dir, "handoff.json"), lockFile: join(dir, ".wiki-work", "compile.lock"),
    produce: (argv = []) => stub(["--handoff", "handoff.json", "--cycle", "2026-12-06", ...argv]),      // 生产者收尾：写渲染文件与交接文件
    stub,
    plan: (out = "plan1", extra = [], cwd = dir) => node("plan.mjs", ["--handoff", "handoff.json", "--wiki", "wiki", ...(out ? ["--out", out] : []), ...extra], cwd),
    planFile: (out = "plan1") => join(dir, out, "plan.json"),
    mark: (planFile, slug, extra = [], cwd = dir) => node("mark.mjs", ["--plan", planFile, "--slug", slug, ...extra], cwd),
    lock: (cmd, out, cwd = dir) => node("lock.mjs", out ? [cmd, "--out", out] : [cmd], cwd),
    verify: (planFile, extra = [], cwd = dir) => node("verify.mjs", ["--plan", planFile, ...extra], cwd) };
}
function box(name, schema = "") {
  const dir = join(ROOT, name); mkdirSync(dir, { recursive: true });
  cpSync(join(FIX, "wiki-seed"), join(dir, "wiki"), { recursive: true });
  cpSync(join(FIX, "archive"), join(dir, "archive"), { recursive: true });
  if (schema) appendFileSync(join(dir, "wiki", "SCHEMA.md"), schema);
  return bind(dir);
}
function clone(fromDir) {                              // 复制一份现成沙箱（出完计划、还没动页面的状态）
  const dir = mkdtempSync(join(ROOT, "clone-")); cpSync(fromDir, dir, { recursive: true });
  const b = bind(dir);
  const pf = b.planFile();                             // 计划里的相对路径改以本沙箱为基准
  const P = json(pf); P.cwd = dir; writeFileSync(pf, JSON.stringify(P, null, 1) + "\n", "utf8");
  return b;
}

// ---------- 模拟一轮编译 ----------
// 两个已有页加增量注与增量节、一个新页并登记、一个会话裁定不建页。opt 用来制造各种失败态。
function registerIndex(b) {
  editLines(join(b.wiki, "index.md"), (L) => L.map((l) => l.startsWith("- [[测试群]]") ? `${l} · [[新项目群_A]]` : l));
}
function compileWiki(b, opt = {}) {
  const plan = json(b.planFile()); const today = plan.date; const page = (slug) => join(b.wiki, "sources", `${slug}.md`);
  addHeaderNote(page("p2p-张三"), `> **增量轮（${today}）**：1 → **2 条**（+1，12-05 09:30：张三 1）。`);
  addHeaderNote(page("测试群"), `> **增量轮（${today}）**：3 → **8 条**（+5，12-05 10:20 — 10:40）。`);
  addSection(page("测试群"), `## ${today} 增量（+5）`, [`- 10:20 甲说「${opt.badQuote ? "这句话归档里没有" : "**新增　一条**"}」，随后发了一张图。`,
    "- 10:25—10:40 四条附件消息：图 1、文档 1、音视频 1、压缩包 1。"]);
  writeFileSync(page("新项目群_A"), [
    "---", "title: 新项目群_A", `created: ${today}`, `updated: ${today}`, "type: source", "tags: [internal-evidence, devtools]", "sources: []", "---", "",
    "# 新项目群_A", "",
    "> **内部证据，非对外调研事实**。编译自 `archive/新项目群_A/`（stub-archive 持续归档单元）。",
    "> 群＝飞书群「新项目群/A」（chat_id `oc_new_group`），全窗 2 条（2026-12-05 11:00 — 11:05；text 2）。发言分布：甲 2。",
    "> 下文日期省略年份。「」内是逐字原文。", "",
    "## Key Facts", "", "- 11:00 甲说「项目启动会」；11:05 说「需求文档见附件」。", "",
    "## Related", "", "- [[测试群]] — 同批归档的群", "- [[素材总目]] — 素材索引", ""].join("\n"), "utf8");
  if (!opt.skipRegister) {
    appendFileSync(join(b.wiki, "mocs", "素材总目.md"), "- [[新项目群_A]] — 内部证据·新项目群首编 2 条\n", "utf8");
    registerIndex(b);
  }
  if (!opt.skipLedger) b.mark(b.planFile(), "测试群-1111aaaa", ["--no-page", "--reason", "只有一条同名群消息，没有业务信息"]);
  if (!opt.skipMarks) for (const slug of ["p2p-张三", "测试群", "新项目群_A"]) b.mark(b.planFile(), slug);
  if (!opt.skipLog) appendFileSync(join(b.wiki, "log.md"), `| ${today} | ingest | incremental-loopback：[[p2p-张三]] +1、[[测试群]] +5、[[新项目群_A]] 新页；测试群-1111aaaa 不建页。 |\n`, "utf8");
}

try {
  // ============ 0. 替身与夹具自洽 ============
  {
    console.log("\n[0] 替身与夹具自洽");
    const b = box("self");
    const r = b.produce();
    const h = json(b.handoff);
    const totals = Object.fromEntries(h.sessions.filter((s) => s.total !== null).map((s) => [s.slug, s.total]));
    const want = { 测试群: 8, "p2p-张三": 2, 静默群: 1, 新项目群_A: 2, "p2p-日历助手": 1, "测试群-1111aaaa": 1, 旧群: 1 };
    check("替身列出每个会话的消息库条数", r.status === 0 && Object.keys(totals).length === Object.keys(want).length && Object.entries(want).every(([k, n]) => totals[k] === n), JSON.stringify(totals));
    check("渲染文件随交接文件一起写出，没消息库的会话没有渲染文件", h.sessions.every((s) => (s.render_file === null) === (s.total === null))
      && existsSync(join(b.dir, "archive", "测试群", "聊天记录-full.md")), JSON.stringify(h.sessions.map((s) => s.render_file)));
    writeFileSync(join(b.dir, "spec.json"), JSON.stringify([{ slug: "测试群", from: 3, to: 8 }, { slug: "测试群", from: 6, to: 99 }, { slug: "空群", from: 0, to: 1 }]), "utf8");
    const st = JSON.parse(b.stub(["--delta-stats", "spec.json"]).stdout);
    check("替身的统计与测试侧独立计算一致，止点自动截断，单项出错只让该项带 error", st[0].delta === 5 && st[0].delta_chars === DELTA_CHARS && st[0].human_msgs === 5
      && JSON.stringify(st[0].user_runs) === "[[3,8]]" && st[1].to === 8 && Boolean(st[2].error), JSON.stringify(st));
    const ex = b.stub(["--export-delta", "测试群", "3", "8", "delta.md"]);
    const dt = readFileSync(join(b.dir, "delta.md"), "utf8");
    check("替身的导出只含切片", ex.status === 0 && dt.includes("新增一条") && !dt.includes("早上好"), dt.slice(0, 200));
    check("导出不存在的会话 → 退出 1", b.stub(["--export-delta", "空群", "0", "1", "x.md"]).status === 1);
  }

  // ============ 1. 契约入口与主流程 ============
  let tpl = null;
  {
    console.log("\n[1] 契约入口与主流程");
    const b = box("base", SCHEMA_LOOPBACK);
    const p0 = b.plan("plan0");
    check("没有交接文件 → 退出 2，不建计划目录", p0.status === 2 && !existsSync(join(b.dir, "plan0")), tail(p0));
    writeFileSync(b.handoff, JSON.stringify({ schema: "archive-handoff/1", units: [] }), "utf8");
    const p1 = b.plan("plan0");
    check("旧版交接文件（没有 sessions 与两条命令）→ 退出 2，指明要 archive-handoff/2", p1.status === 2 && p1.stdout.includes("archive-handoff/2"), tail(p1));
    const pr = b.produce(["--changed", "p2p-张三,测试群=5,新项目群_A=2,测试群-1111aaaa"]);
    const h = json(b.handoff);
    check("替身写出 archive-handoff/2：列全部在册会话，没消息库的条数记 null", pr.status === 0 && h.schema === "archive-handoff/2" && h.sessions.length === 8
      && h.sessions.find((s) => s.slug === "空群").total === null && h.sessions.find((s) => s.slug === "旧群").retired === true, tail(pr));
    const pw = b.plan("plan0", ["--wiki", "nowhere"]);
    check("--wiki 指的目录没有 sources/ → 退出 2", pw.status === 2 && pw.stdout.includes("sources"), tail(pw));
    const missing = b.plan("plan0", ["--units", "不在交接文件里"]);
    check("--units 点了交接文件里没有的单元 → 退出 2", missing.status === 2 && missing.stdout.includes("没有这个单元"), tail(missing));

    const p = b.plan();
    check("出计划退出码 0", p.status === 0, tail(p));
    if (p.status !== 0) throw new Error("出计划失败，后面的场景无从跑起");
    const P = json(b.planFile());
    const slugs = P.units.map((u) => u.slug).join();
    check("先到先编：按第一条未编消息的时间排序", slugs === "p2p-张三,测试群,新项目群_A,测试群-1111aaaa", slugs);
    check("屏幕上列出每个单元的增量文件与下一条命令", p.stdout.includes("增量文件：") && p.stdout.includes("delta/01-p2p-张三.md")
      && p.stdout.includes("mark.mjs") && p.stdout.includes("验收并放锁") && !p.stdout.includes("--raw <证据目录>"), tail(p));
    check("屏幕上每个单元印当前页路径；新页印要新建的路径；SCHEMA 没声明 closing 就不印记 log 那行",
      p.stdout.includes("| 页 sources/p2p-张三.md ") && p.stdout.includes("| 页 sources/测试群.md ") && p.stdout.includes("| 新页 sources/新项目群_A.md")
      && !p.stdout.includes("记 log 行与取批号") && !p.stdout.includes("页面速览"), tail(p));
    const pb = b.plan("plan-brief", ["--no-export", "--brief"]);
    const S = readFileSync(join(b.wiki, "sources", "测试群.md"), "utf8").replace(/\r\n/g, "\n").split("\n");
    const h2 = S.findIndex((l) => /^##\s/.test(l));
    const quotes = S.slice(0, h2).map((l, i) => (/^>/.test(l) ? i + 1 : 0)).filter(Boolean);
    const rel = S.findIndex((l) => /^##\s*Related/.test(l)) + 1; const en = S.findIndex((l) => /^##\s*Evidence Notes/.test(l)) + 1;
    let last = S.length; while (last > 0 && !S[last - 1].trim()) last--;
    check("--brief 印页面速览：页路径、页头块行号与末行、各标题的行号与节末行号；新页只说要新建",
      pb.status === 0 && pb.stdout.includes("== 页面速览 ==") && pb.stdout.includes("2. 测试群｜页 sources/测试群.md｜")
      && pb.stdout.includes(`页头块第 ${quotes[0]}—${quotes.at(-1)} 行；新的增量行加在第 ${quotes.at(-1)} 行之后。末行：> 下文日期省略年份`)
      && pb.stdout.includes(`L${en} Evidence Notes（节末 L${rel - 2}）`) && pb.stdout.includes(`L${rel} Related（节末 L${last}）`)
      && pb.stdout.includes("3. 新项目群_A｜新页：新建 sources/新项目群_A.md") && pb.stdout.includes("4. 测试群-1111aaaa｜新页：新建 sources/测试群-1111aaaa.md")
      && !existsSync(join(b.dir, "plan-brief", "delta")), tail(pb));
    const grp = P.units.find((u) => u.slug === "测试群");
    check("旧页按页头计数定水位：3 → 8", grp?.compiled === 3 && grp.total === 8 && grp.watermark === "header", JSON.stringify(grp));
    check("无页单元是新页首编", P.units.filter((u) => u.status === "new-page").map((u) => u.slug).join() === "新项目群_A,测试群-1111aaaa");
    check("bot 单聊默认不编", P.counts.bots_skipped === 1 && P.bots[0]?.slug === "p2p-日历助手", JSON.stringify(P.bots));
    check("没新消息的单元算已编到最新", P.counts.up_to_date === 1 && P.needs_attention.length === 0, JSON.stringify(P.counts));
    check("退役的与没有消息库的单元不进计划", P.counts.sessions === 6 && P.counts.with_page === 3, JSON.stringify(P.counts));
    check("交接文件只当触发信号：列到的单元都在计划里，无提醒", Boolean(P.handoff?.cycle) && P.warnings.length === 0, JSON.stringify(P.warnings));
    check("统计取自生产者命令：条数、字数、真人段、起止时间", grp?.delta === 5 && grp?.delta_chars === DELTA_CHARS && grp?.app_chars === 0 && grp?.human_msgs === 5
      && JSON.stringify(grp?.user_runs) === "[[3,8]]" && grp?.from === "2026-12-05 10:20" && grp?.to === "2026-12-05 10:40", JSON.stringify(grp));
    const low = P.units.find((u) => u.slug === "测试群-1111aaaa");
    check("首批不到 40 字的无页单元标低信息量", low?.low_info === true && low?.delta_chars === 8 && low?.compiled === 0 && low?.watermark === "none", JSON.stringify(low));
    check("部署参数取自目标 wiki 的 SCHEMA", P.ledger === "im-archive-no-page.json" && P.moc === "mocs/素材总目.md" && P.lockMinutes === 90
      && JSON.stringify(P.verify_raw) === JSON.stringify(["agent/research", ".wiki-work/staleness-stubs"]) && P.lock === ".wiki-work/compile.lock", JSON.stringify([P.ledger, P.moc, P.lock, P.verify_raw]));
    check("计划记下出计划时的工作目录与渲染文件的绝对路径", P.cwd === b.dir && P.out === "plan1" && P.units.every((u) => !u.render_file || isAbsolute(u.render_file)), JSON.stringify([P.cwd, P.out, P.units.map((u) => u.render_file)]));
    const delta = readFileSync(join(b.dir, grp.delta_file), "utf8");
    check("增量文件只含未编的消息", delta.includes("新增一条") && !delta.includes("早上好"), grp.delta_file);
    check("改前快照只给已有页的单元", existsSync(join(b.dir, "plan1", "before", "测试群.md")) && existsSync(join(b.dir, "plan1", "before", "p2p-张三.md"))
      && !existsSync(join(b.dir, "plan1", "before", "新项目群_A.md")));

    tpl = join(ROOT, "tpl"); mkdirSync(tpl); cpSync(b.dir, tpl, { recursive: true });     // 出完计划、还没动页面的状态，后面各场景从这里复制

    // ---- 锁 ----
    b.plan("planB");                                   // 同一沙箱的第二份计划：与 plan1 指向同一把锁
    check("取锁成功，锁落在计划指的位置", b.lock("acquire", join(b.dir, "plan1")).status === 0 && existsSync(b.lockFile));
    const noPlan = spawnSync(process.execPath, [join(INC, "lock.mjs"), "status", "--lock", b.lockFile], { encoding: "utf8", env: ENV });
    check("没有计划时查锁要带 --lock", noPlan.status === 3 && noPlan.stdout.includes("被占"), tail(noPlan));
    const noArg = spawnSync(process.execPath, [join(INC, "lock.mjs"), "status"], { encoding: "utf8", env: ENV });
    check("没有计划也没给 --lock → 退出 2", noArg.status === 2, tail(noArg));
    const busy = b.plan("plan-busy");
    check("持锁时出计划退出 3，不建计划目录", busy.status === 3 && busy.stdout.includes("编译锁被占") && !existsSync(join(b.dir, "plan-busy")), tail(busy));
    check("持锁时重复取锁退出 3", b.lock("acquire", join(b.dir, "planB")).status === 3);
    check("别的计划目录放不了这把锁", b.lock("release", join(b.dir, "planB")).status === 3 && existsSync(b.lockFile));
    const past = new Date(Date.now() - 2 * 3600 * 1000); utimesSync(b.lockFile, past, past);
    const stale = b.lock("status", join(b.dir, "plan1"));
    check("超过 90 分钟的锁算残留，可以覆盖", stale.status === 0 && stale.stdout.includes("残留") && b.lock("acquire", join(b.dir, "plan1")).status === 0, tail(stale));
    writeFileSync(b.lockFile, "2000-01-01T00:00:00.000Z\n", "utf8");
    check("锁被别的轮次接管后不放", b.lock("release", join(b.dir, "plan1")).status === 3 && existsSync(b.lockFile));
    writeFileSync(b.lockFile, readFileSync(join(b.dir, "plan1", "lock-owner.txt"), "utf8"), "utf8");

    // ---- 编译 → 盖章 → 验收 → 放锁 ----
    compileWiki(b);
    const marked = pageText(b, "测试群");
    check("盖完章：页尾是本单元的标记，updated 提到当天", marked.trimEnd().endsWith("<!-- archive-watermark:测试群 messages=8 -->")
      && new RegExp(`^updated: ${P.date}$`, "m").test(marked), marked.slice(-160));
    const ledger = json(join(b.wiki, "im-archive-no-page.json"));
    check("不建页的单元记进 SCHEMA 声明的台账", ledger["测试群-1111aaaa"]?.messages === 1 && ledger["测试群-1111aaaa"]?.reason.includes("没有业务信息"));
    const v = b.verify(b.planFile());
    check("验收通过：水位、登记、log、引句逐字、每个证据目录各跑一次校验", v.status === 0 && v.stdout.includes("verify PASS") && v.stdout.includes("全部逐字命中")
      && v.stdout.includes("证据目录 agent/research") && v.stdout.includes("证据目录 .wiki-work/staleness-stubs") && v.stdout.split("validate-wiki 10.00 / 10 PASS").length === 3, tail(v));
    check("放锁成功", b.lock("release", join(b.dir, "plan1")).status === 0 && !existsSync(b.lockFile));
    check("没有锁时放锁也退出 0", b.lock("release", join(b.dir, "plan1")).status === 0);
    const again = b.plan("plan2");
    const P2 = again.status === 0 ? json(b.planFile("plan2")) : {};
    check("编完再出计划：零待编", again.status === 0 && P2.units?.length === 0 && P2.counts?.up_to_date === 5, tail(again));
    const v0 = b.verify(b.planFile("plan2"));
    check("空计划无需验收", v0.status === 0 && v0.stdout.includes("无需验收"));

    // ---- 交接文件对照 ----
    const setUpdated = (box2, day) => editLines(join(box2.wiki, "sources", "测试群.md"), (L) => L.map((l) => l.startsWith("updated:") ? `updated: ${day}` : l));
    setUpdated(b, "2026-12-01");
    b.produce(["--changed", "测试群=5"]);              // 生产者报了新增，页面其实已在末尾
    b.plan("plan3", ["--units", "测试群"]);
    const P3 = json(b.planFile("plan3"));
    check("交接报了新增、页面计数却在末尾且之后没动过 → 提醒核对", P3.warnings.some((w) => w.includes("测试群 新增 5 条") && w.includes("虚高")), JSON.stringify(P3.warnings));
    setUpdated(b, P.date);
    b.plan("plan4", ["--units", "测试群"]);
    check("交接之后页面动过 → 不提醒", json(b.planFile("plan4")).warnings.length === 0);
  }

  // ============ 2. 水位规则（旧页没有机器标记时）============
  {
    console.log("\n[2] 水位规则");
    const pageOf = (c) => join(c.wiki, "sources", "测试群.md");
    const wm = (edit) => { const c = clone(tpl); edit(c); const r = c.plan("wm", ["--units", "测试群", "--no-export"]);
      return { r, P: r.status === 0 ? json(c.planFile("wm")) : {} }; };
    for (const style of ["共 3 条", "全窗 **3 条**", "，3 条", "单日 3 条", "全量 3 条"]) {
      const { r, P } = wm((c) => editLines(pageOf(c), (L) => L.map((l) => l.replace("全窗 3 条", style))));
      check(`旧页头写法「${style}」读出水位 3`, r.status === 0 && P.units?.[0]?.compiled === 3 && P.needs_attention?.length === 0, tail(r));
    }
    const arrow = wm((c) => { editLines(pageOf(c), (L) => L.map((l) => l.replace("全窗 3 条", "全窗 1 条"))); addHeaderNote(pageOf(c), "> **增量轮**：1 → **3 条**（+2）。"); });
    check("增量注「→ N 条」算水位", arrow.P.units?.[0]?.compiled === 3, tail(arrow.r));
    const arrowEnd = wm((c) => addHeaderNote(pageOf(c), "> **增量轮**：3 → **8 条**（+5）。"));
    check("增量注已到消息库末尾 → 无待编", arrowEnd.r.status === 0 && arrowEnd.P.units?.length === 0 && arrowEnd.P.counts?.up_to_date === 1, tail(arrowEnd.r));
    const cross = wm((c) => addHeaderNote(pageOf(c), "> **人物身份（库内互证）**：甲在 [[静默群]] 发言分布 16 条。"));
    check("页头里的交叉引用计数不算水位", cross.P.units?.[0]?.compiled === 3, JSON.stringify(cross.P.needs_attention));
    const over = wm((c) => editLines(pageOf(c), (L) => L.map((l) => l.replace("全窗 3 条", "全窗 99 条"))));
    check("页面计数大于消息库 → 需人工定水位，不编", over.P.units?.length === 0 && over.P.needs_attention?.[0]?.reason.includes("大于库存 8 条"), tail(over.r));
    const mk = wm((c) => appendFileSync(pageOf(c), "<!-- archive-watermark:测试群 messages=8 -->\n", "utf8"));
    check("机器标记优先于页头计数", mk.P.units?.length === 0 && mk.P.counts?.up_to_date === 1, tail(mk.r));
    const mk6 = wm((c) => appendFileSync(pageOf(c), "<!-- archive-watermark:测试群 messages=6 -->\n", "utf8"));
    check("机器标记 6 → 从第 7 条起编", mk6.P.units?.[0]?.compiled === 6 && mk6.P.units?.[0]?.delta === 2 && mk6.P.units?.[0]?.watermark === "marker", tail(mk6.r));
    const wrong = wm((c) => appendFileSync(pageOf(c), "<!-- archive-watermark:静默群 messages=8 -->\n", "utf8"));
    check("标记的单元名与本页不符 → 需人工定水位", wrong.P.units?.length === 0 && wrong.P.needs_attention?.[0]?.reason.includes("单元名与本页不符"));
    const none = wm((c) => editLines(pageOf(c), (L) => L.map((l) => l.replace("全窗 3 条", "窗口"))));
    check("读不出水位 → 需人工定水位，不猜", none.P.units?.length === 0 && none.P.needs_attention?.[0]?.reason.includes("读不出水位"));
  }

  // ============ 3. 盖章与台账 ============
  {
    console.log("\n[3] 盖章与台账");
    const e = clone(tpl);
    check("页面还没建就盖章 → 退出 2", e.mark(e.planFile(), "新项目群_A").status === 2);
    check("--no-page 必须带原因", e.mark(e.planFile(), "测试群-1111aaaa", ["--no-page"]).status === 2);
    check("已有页面不能用 --no-page", e.mark(e.planFile(), "测试群", ["--no-page", "--reason", "x"]).status === 2);
    check("不在本轮计划里的单元不能盖章", e.mark(e.planFile(), "静默群").status === 2);
    e.mark(e.planFile(), "测试群-1111aaaa", ["--no-page", "--reason", "没有业务信息"]);
    push(e.archive, "测试群-1111aaaa", { id: "om_d2", time: "2026-12-05 13:00", sender: "甲", sender_type: "user", msg_type: "text", content: "第二条消息" });
    e.produce();
    const lp = e.plan("plan-l", ["--units", "测试群-1111aaaa"]);
    const LU = lp.status === 0 ? json(e.planFile("plan-l")).units?.[0] : null;
    check("不建页的单元来了新消息 → 重新进计划，从没核过的那条起", LU?.compiled === 1 && LU.total === 2 && LU?.no_page_before === "没有业务信息", tail(lp));
    e.plan("plan-b1", ["--include-bots", "--units", "p2p-日历助手,静默群"]);
    const B1 = json(e.planFile("plan-b1"));
    check("--include-bots 把 bot 单聊纳入计划", B1.bots.length === 0 && B1.units.some((u) => u.slug === "p2p-日历助手" && u.status === "new-page"), JSON.stringify(B1.bots));
    e.plan("plan-b2", ["--units", "p2p-日历助手"]);
    check("--units 点名的 bot 单聊也编", json(e.planFile("plan-b2")).units[0]?.slug === "p2p-日历助手");
  }

  // ============ 4. 预算 ============
  {
    console.log("\n[4] 预算");
    const budget = (extra) => { const c = clone(tpl); const r = c.plan("pb", extra); return r.status === 0 ? json(c.planFile("pb")) : {}; };
    const b1 = budget(["--max-units", "1"]);
    check("按单元数截断：只编第一个，其余顺延并写明原因", b1.units?.length === 1 && b1.units[0].slug === "p2p-张三"
      && b1.deferred?.length === 3 && b1.deferred.every((d) => d.reason === "超出本轮预算"), JSON.stringify(b1.deferred));
    const b2 = budget(["--max-messages", "1"]);
    check("按消息数截断", b2.units?.length === 1 && b2.deferred?.length === 3, JSON.stringify(b2.counts));
    const b3 = budget(["--max-chars", "1"]);
    check("第一个单元必取，不被字数预算卡死", b3.units?.length === 1 && b3.units[0].slug === "p2p-张三" && b3.deferred?.length === 3, JSON.stringify(b3.counts));
    const b4 = budget(["--max-unit-chars", "1"]);
    check("单单元超限列为大单元，须单独一轮", b4.units?.length === 0 && b4.large?.length === 4 && b4.large.every((d) => d.reason.includes("须单独一轮")));
  }

  // ============ 5. 验收的失败态 ============
  {
    console.log("\n[5] 验收的失败态");
    const fails = (name, opt, after, ...needles) => {
      const c = clone(tpl); compileWiki(c, opt); if (after) after(c);
      const r = c.verify(c.planFile());
      check(name, r.status === 1 && r.stdout.includes("verify FAIL") && needles.every((n) => r.stdout.includes(n)), tail(r));
    };
    fails("没盖章 → 验收不通过", { skipMarks: true }, null, "页尾水位");
    fails("水位数字不对 → 验收不通过", {}, (c) => editLines(join(c.wiki, "sources", "测试群.md"), (L) => L.map((l) => l.replace("messages=8", "messages=5"))), "实际：测试群:5");
    fails("拷页模板带来的他人标记 → 验收不通过", {}, (c) => appendFileSync(join(c.wiki, "sources", "p2p-张三.md"), "<!-- archive-watermark:测试群 messages=8 -->\n", "utf8"), "测试群:8");
    fails("盖章之后才写进页面的编造引句 → 验收不通过", {}, (c) => insertBeforeRelated(join(c.wiki, "sources", "测试群.md"), "- 编造的引句：「这句话归档里没有」。"), "不在归档里", "这句话归档里没有");
    fails("新页没登记 → 验收不通过", { skipRegister: true }, null, "已登记到 mocs/素材总目.md", "已在 index.md");
    fails("没写 log → 验收不通过", { skipLog: true }, null, "log.md 有本轮记录");
    fails("log 里没有本轮的 operation 标记 → 验收不通过", { skipLog: true }, (c) => appendFileSync(join(c.wiki, "log.md"), `| ${json(c.planFile()).date} | ingest | 别的链路的记录。 |\n`, "utf8"), "log.md 有本轮记录");
    fails("不建页却没记台账 → 验收不通过", { skipLedger: true }, null, "不建页记录");
    fails("updated 早于计划日期 → 验收不通过", {}, (c) => editLines(join(c.wiki, "sources", "测试群.md"), (L) => L.map((l) => l.startsWith("updated:") ? "updated: 2026-12-01" : l)), "不早于");
    fails("新页缺 type → 验收不通过", {}, (c) => editLines(join(c.wiki, "sources", "新项目群_A.md"), (L) => L.filter((l) => !l.startsWith("type:"))), "frontmatter 有 type");
    fails("页面有断链 → 校验不过，验收不通过", {}, (c) => appendFileSync(join(c.wiki, "sources", "测试群.md"), "- [[不存在的页]]\n", "utf8"), "validate-wiki", "FAIL");
    const big = clone(tpl); compileWiki(big, { skipMarks: true });
    editLines(join(big.wiki, "sources", "测试群.md"), (L) => { const i = L.findIndex((l) => /^##\s*Related/.test(l)); return [...L.slice(0, i), ...Array(190).fill(""), ...L.slice(i)]; });
    const refused = big.mark(big.planFile(), "测试群");
    check("页面超 200 行拒绝盖章，水位不动", refused.status === 1 && refused.stdout.includes("超过 200 行上限") && !pageText(big, "测试群").includes("archive-watermark:测试群"));
    const rb = big.verify(big.planFile());
    check("超行页面验收不通过", rb.status === 1 && rb.stdout.includes("上限 200"), tail(rb));
    // 改前页面里已有的引句（新行重复旧话）不算编造；改前页面里没有的，照样拦
    const carried = clone(tpl);
    const oldLine = "- 早先的记录：甲提过「归档里没有的旧话」。";
    for (const p of [join(carried.dir, "plan1", "before", "测试群.md"), join(carried.wiki, "sources", "测试群.md")]) {
      editLines(p, (L) => { const i = L.findIndex((l) => /^##\s*Related/.test(l)); return [...L.slice(0, i), oldLine, "", ...L.slice(i)]; });
    }
    compileWiki(carried);
    insertBeforeRelated(join(carried.wiki, "sources", "测试群.md"), "- 旧话重提：「归档里没有的旧话」。");
    const vc = carried.verify(carried.planFile());
    check("改前页面里已有的引句算过（新行重复旧话）", vc.status === 0 && vc.stdout.includes("verify PASS"), tail(vc));
    const forged = clone(tpl); compileWiki(forged);
    insertBeforeRelated(join(forged.wiki, "sources", "测试群.md"), "- 编造的旧话：「归档里没有的旧话」。");
    const vf = forged.verify(forged.planFile());
    check("改前页面里也没有的引句 → 验收不通过", vf.status === 1 && vf.stdout.includes("不在归档里") && vf.stdout.includes("归档里没有的旧话"), tail(vf));

    // ---- 引句门前移到盖章（2026-12-11 复盘：提交点之前就拒，被拒的页面没被改写） ----
    const gate = clone(tpl); compileWiki(gate, { badQuote: true, skipMarks: true });
    const g1 = gate.mark(gate.planFile(), "测试群");
    const gateBefore = pageText(gate, "测试群");
    check("引句不逐字：盖章被拒，页面不落水印", g1.status === 1 && g1.stdout.includes("不在本单元的渲染文件里") && g1.stdout.includes("「这句话归档里没有」")
      && !gateBefore.includes("archive-watermark"), tail(g1));
    editLines(join(gate.wiki, "sources", "测试群.md"), (L) => L.map((l) => l.replace("「这句话归档里没有」", "「**新增　一条**」")));
    const g2 = gate.mark(gate.planFile(), "测试群");
    check("改成逐字引句后重新盖章通过", g2.status === 0 && pageText(gate, "测试群").trimEnd().endsWith("archive-watermark:测试群 messages=8 -->"), tail(g2));
    const cross = clone(tpl); compileWiki(cross, { skipMarks: true });
    insertBeforeRelated(join(cross.wiki, "sources", "测试群.md"), "- 邻群的甲说「项目启动会」。");       // 这句在 新项目群_A 的渲染文件里，逐字正确，但不是本单元的
    const x1 = cross.mark(cross.planFile(), "测试群");
    check("引了别的单元的原话（哪怕逐字正确）：盖章被拒", x1.status === 1 && x1.stdout.includes("「项目启动会」") && !pageText(cross, "测试群").includes("archive-watermark"), tail(x1));
    const joined = clone(tpl); compileWiki(joined, { skipMarks: true });
    insertBeforeRelated(join(joined.wiki, "sources", "p2p-张三.md"), "- 张三连说两句：「在吗 收到」。");   // 两条消息并成一引
    const j1 = joined.mark(joined.planFile(), "p2p-张三");
    check("两条消息并成一个引句：盖章被拒", j1.status === 1 && j1.stdout.includes("「在吗 收到」") && !pageText(joined, "p2p-张三").includes("archive-watermark"), tail(j1));
    const mixq = clone(tpl); compileWiki(mixq, { badQuote: true, skipMarks: true });
    const mq = mixq.mark(mixq.planFile(), "p2p-张三,测试群,新项目群_A");
    check("批量里引句不过的那页不盖，其余照盖，退出 1", mq.status === 1 && pageText(mixq, "p2p-张三").includes("archive-watermark:p2p-张三")
      && pageText(mixq, "新项目群_A").includes("archive-watermark:新项目群_A") && !pageText(mixq, "测试群").includes("archive-watermark"), tail(mq));
  }

  // ============ 6. 批量盖章与新页登记 ============
  {
    console.log("\n[6] 批量盖章与新页登记");
    const g = clone(tpl);
    compileWiki(g, { skipRegister: true, skipMarks: true, skipLedger: true, skipLog: true });
    const mocFile = join(g.wiki, "mocs", "素材总目.md"); const idxFile = join(g.wiki, "index.md");
    const reg1 = g.mark(g.planFile(), "新项目群_A", ["--moc", "内部证据·新项目群首编 2 条"]);
    const moc1 = readFileSync(mocFile, "utf8"); const idx1 = readFileSync(idxFile, "utf8");
    check("新页盖章时登记 MOC", reg1.status === 0 && moc1.endsWith("- [[新项目群_A]] — 内部证据·新项目群首编 2 条\n"), tail(reg1));
    check("新页盖章时登记 index：素材列表后另起一行", /^- \[\[新项目群_A\]\]$/m.test(idx1) && idx1.indexOf("- [[新项目群_A]]") > idx1.indexOf("[[静默群]]"), idx1);
    const reg2 = g.mark(g.planFile(), "新项目群_A", ["--moc", "第二次的描述"]);
    check("重复登记不改文件", reg2.status === 0 && readFileSync(mocFile, "utf8") === moc1 && readFileSync(idxFile, "utf8") === idx1);
    check("--moc 只能带一个单元", g.mark(g.planFile(), "p2p-张三,测试群", ["--moc", "x"]).status === 2);
    check("--moc 不能与 --no-page 同用", g.mark(g.planFile(), "测试群-1111aaaa", ["--no-page", "--reason", "x", "--moc", "y"]).status === 2);
    const batch = g.mark(g.planFile(), " p2p-张三 , 测试群 ");
    check("多个单元一次盖章（逗号两侧空白不影响）", batch.status === 0 && batch.stdout.includes("p2p-张三｜水位 1 → 2") && batch.stdout.includes("测试群｜水位 3 → 8"), tail(batch));
    g.mark(g.planFile(), "测试群-1111aaaa", ["--no-page", "--reason", "只有一条同名群消息，没有业务信息"]);
    appendFileSync(join(g.wiki, "log.md"), `| ${json(g.planFile()).date} | ingest | incremental-loopback：p2p-张三 +1、测试群 +5、新项目群_A 新页；测试群-1111aaaa 不建页。 |\n`, "utf8");
    const vg = g.verify(g.planFile());
    check("批量盖章与脚本登记后验收通过", vg.status === 0, tail(vg));
    const mixed = clone(tpl); compileWiki(mixed, { skipMarks: true });
    const badBatch = mixed.mark(mixed.planFile(), "p2p-张三,静默群");
    check("批量里有一个不在计划里 → 整批不盖，退出 2", badBatch.status === 2 && !pageText(mixed, "p2p-张三").includes("archive-watermark"), tail(badBatch));
    editLines(join(mixed.wiki, "sources", "测试群.md"), (L) => { const i = L.findIndex((l) => /^##\s*Related/.test(l)); return [...L.slice(0, i), ...Array(190).fill(""), ...L.slice(i)]; });
    const mx = mixed.mark(mixed.planFile(), "p2p-张三,测试群,新项目群_A");
    check("批量里超行的那页不盖，其余照盖，退出 1", mx.status === 1 && pageText(mixed, "p2p-张三").includes("archive-watermark:p2p-张三")
      && !pageText(mixed, "测试群").includes("archive-watermark:测试群"), tail(mx));
  }

  // ============ 7. 通知群与纯机器消息 ============
  {
    console.log("\n[7] 通知群与纯机器消息");
    const n = clone(tpl);
    const reg = json(join(n.archive, "groups.json"));
    reg.groups.push({ slug: "CI通知群", chat_id: "oc_ci", name: "CI通知群" }, { slug: "系统群", chat_id: "oc_sys", name: "系统群" });
    writeFileSync(join(n.archive, "groups.json"), JSON.stringify(reg, null, 1) + "\n", "utf8");
    const human = (id, i) => ({ id, time: `2026-12-04 08:${String(i).padStart(2, "0")}`, sender: "周阳", sender_type: "user", msg_type: "text", content: "构建又挂了" });
    const app = (i) => ({ id: `om_ci_${i}`, time: `2026-12-04 ${String(8 + Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}`,
      sender: "CI机器人", sender_type: "app", msg_type: "interactive", content: `<card title="JENKINS-CARD-CONTENT #${i}">${"构建日志".repeat(50)}</card>` });
    const ci = Array.from({ length: 40 }, (_, i) => (i === 5 || i === 30 ? human(`om_ci_u${i}`, i) : app(i)));
    const sys = Array.from({ length: 3 }, (_, i) => ({ id: `om_sys_${i}`, time: `2026-12-03 09:0${i}`, sender: "", sender_type: "", msg_type: "system", content: "甲 invited 乙 to the chat" }));
    for (const [slug, messages] of [["CI通知群", ci], ["系统群", sys]]) {
      mkdirSync(join(n.archive, slug), { recursive: true });
      writeFileSync(join(n.archive, slug, "messages.json"), JSON.stringify({ messages }, null, 1) + "\n", "utf8");
    }
    n.produce();
    const rn = n.plan("plan-n", ["--units", "CI通知群,系统群"]);
    const NP = rn.status === 0 ? json(n.planFile("plan-n")) : {};
    const ciU = NP.units?.find((u) => u.slug === "CI通知群"); const sysU = NP.units?.find((u) => u.slug === "系统群");
    const ciDelta = ciU?.delta_file ? readFileSync(join(n.dir, ciU.delta_file), "utf8") : "";
    check("通知群：增量只导出真人的消息", ciU?.notice_group === true && ciU.human_msgs === 2 && ciU.delta === 40 && ciDelta.includes("构建又挂了")
      && !ciDelta.includes("JENKINS-CARD-CONTENT") && ciDelta.includes("只列真人发的 2 条消息"), `${tail(rn)}\n${ciDelta.slice(0, 300)}`);
    check("通知群的预算只算真人部分", ciU?.load_chars === 10, String(ciU?.load_chars));
    check("没有真人消息的单元标 machine_only", sysU?.machine_only === true && sysU?.low_info === true && sysU?.delta === 3, JSON.stringify(sysU));
    n.mark(n.planFile("plan-n"), "CI通知群", ["--no-page", "--reason", "CI 通知，无业务信息"]);
    push(n.archive, "CI通知群", app(41)); push(n.archive, "CI通知群", app(42));
    n.produce();
    const rn2 = n.plan("plan-n2", ["--units", "CI通知群"]);
    const NU = rn2.status === 0 ? json(n.planFile("plan-n2")).units?.[0] : null;
    check("通知群裁定不建页后只来机器消息：标 machine_only，不再当通知群导", NU?.compiled === 40 && NU?.total === 42 && NU?.machine_only === true
      && NU?.notice_group === false && NU?.no_page_before === "CI 通知，无业务信息", tail(rn2));
  }

  // ============ 8. 换目录执行与输出位置 ============
  {
    console.log("\n[8] 换目录执行与输出位置");
    const c = clone(tpl); compileWiki(c);
    const elsewhere = join(ROOT, "elsewhere"); mkdirSync(elsewhere);
    const m = c.mark(c.planFile(), "p2p-张三,测试群", [], elsewhere);
    check("换目录盖章：仍写到计划里的 wiki", m.status === 0 && pageText(c, "p2p-张三").includes("archive-watermark:p2p-张三 messages=2"), tail(m));
    const v = c.verify(c.planFile(), [], elsewhere);
    check("换目录验收：证据目录按出计划时的工作目录解析", v.status === 0 && v.stdout.includes("verify PASS"), tail(v));
    check("换目录取锁与放锁", c.lock("acquire", join(c.dir, "plan1"), elsewhere).status === 0 && existsSync(c.lockFile)
      && c.lock("release", join(c.dir, "plan1"), elsewhere).status === 0 && !existsSync(c.lockFile));
    const d = clone(tpl);
    const r = d.plan(null);                           // 不给 --out
    const inc = join(d.dir, ".wiki-work", "incremental");
    const made = existsSync(inc) ? readdirSync(inc) : [];
    check("不给 --out：计划落在 <wiki 上级>/.wiki-work/incremental/<日期-时分>/", r.status === 0 && made.length === 1
      && /^\d{4}-\d\d-\d\d-\d{4}$/.test(made[0] ?? "") && existsSync(join(inc, made[0] ?? "", "plan.json")), tail(r));
    const ne = clone(tpl);
    const neR = ne.plan("plan9", ["--no-export"]);
    const NE = neR.status === 0 ? json(ne.planFile("plan9")) : {};
    check("--no-export 只出计划表：不留快照、不出增量文件", neR.status === 0 && NE.units?.length === 4 && !NE.units?.[0]?.delta_file
      && !existsSync(join(ne.dir, "plan9", "delta")) && !existsSync(join(ne.dir, "plan9", "before")), tail(neR));
  }

  // ============ 9. 交接之后归档又变了，或生产者命令出错 ============
  {
    console.log("\n[9] 归档后变与生产者命令出错");
    const c = clone(tpl);
    push(c.archive, "测试群", { id: "om_g9", time: "2026-12-05 10:45", sender: "甲", sender_type: "user", msg_type: "text", content: "又来一条" });
    c.stub(["--render", "测试群"]);                    // 归档又同步了一轮，交接文件没重写
    const r1 = c.plan("plan9"); const U1 = r1.status === 0 ? json(c.planFile("plan9")).units.find((x) => x.slug === "测试群") : null;
    check("交接之后库存又多了：这一轮仍按交接文件的条数编，不报警", r1.status === 0 && U1?.total === 8 && U1?.delta === 5 && !r1.stdout.includes("提醒")
      && !readFileSync(join(c.dir, U1.delta_file), "utf8").includes("又来一条"), tail(r1));
    addHeaderNote(join(c.wiki, "sources", "测试群.md"), `> **增量轮（${json(c.planFile("plan9")).date}）**：3 → **8 条**（+5）。`);
    c.mark(c.planFile("plan9"), "测试群");
    c.produce();                                      // 下一份交接文件报了第 9 条
    const r2 = c.plan("plan10"); const U2 = r2.status === 0 ? json(c.planFile("plan10")).units.find((x) => x.slug === "测试群") : null;
    check("多出来的消息下一轮从水位处接上，不丢", r2.status === 0 && U2?.compiled === 8 && U2?.total === 9 && U2?.delta === 1
      && readFileSync(join(c.dir, U2.delta_file), "utf8").includes("又来一条"), tail(r2));
    const s = clone(tpl);
    const h = json(s.handoff); h.stats_command[1] = join(s.dir, "no-such-stub.mjs"); writeFileSync(s.handoff, JSON.stringify(h), "utf8");
    const sr = s.plan("plan9");
    check("统计命令跑不起来 → 退出 2", sr.status === 2 && sr.stdout.includes("统计命令失败"), tail(sr));
    const k = clone(tpl);
    rmSync(join(k.archive, "新项目群_A", "messages.json"));
    const kr = k.plan("plan9"); const K9 = kr.status === 0 ? json(k.planFile("plan9")) : {};
    check("统计单项出错：该单元进 needs_attention，其余照常编", kr.status === 0 && K9.units?.length === 3 && K9.needs_attention.some((x) => x.slug === "新项目群_A"), tail(kr));
    const f = clone(tpl);
    writeFileSync(join(f.archive, "fail-export"), "测试群", "utf8");
    const fr = f.plan("plan9"); const F9 = fr.status === 0 ? json(f.planFile("plan9")) : {};
    check("增量导出失败：该单元出列并记 needs_attention，其余照常、序号重排", fr.status === 0 && F9.units?.map((u) => u.slug).join() === "p2p-张三,新项目群_A,测试群-1111aaaa"
      && F9.units?.map((u) => u.order).join() === "1,2,3" && F9.needs_attention.some((x) => x.slug === "测试群" && x.reason.includes("导出失败"))
      && !existsSync(join(f.dir, "plan9", "delta", "02-测试群.md")), tail(fr));
  }

  // ============ 10. 部署参数：目标 wiki 的 SCHEMA 声明 ============
  {
    console.log("\n[10] 部署参数：目标 wiki 的 SCHEMA 声明");
    const d = box("schema2", "\n## Incremental Loopback\n\n说明文字不参与解析。\n\n- lock: ../.wiki-work/other.lock (5 minutes)\n"
      + "- source: other-skill | ledger: other.json | moc: mocs/other.md\n- verify_raw: archive\n");
    d.produce(); const r = d.plan(); const P = r.status === 0 ? json(d.planFile()) : {};
    check("SCHEMA 声明的锁：路径与分钟数生效", r.status === 0 && P.lock === ".wiki-work/other.lock" && P.lockMinutes === 5, JSON.stringify([P.lock, P.lockMinutes]));
    check("source 对不上的声明不生效：台账名回默认、MOC 为空", P.ledger === "stub-archive-no-page.json" && P.moc === null, JSON.stringify([P.ledger, P.moc]));
    check("verify_raw 按逗号拆成目录", JSON.stringify(P.verify_raw) === JSON.stringify(["archive"]), JSON.stringify(P.verify_raw));
    const lf = join(d.dir, ".wiki-work", "other.lock");
    check("取锁落在 SCHEMA 声明的路径", d.lock("acquire", join(d.dir, "plan1")).status === 0 && existsSync(lf) && !existsSync(d.lockFile));
    const ten = new Date(Date.now() - 10 * 60000); utimesSync(lf, ten, ten);
    check("锁判据按 SCHEMA 的分钟数：10 分钟超过 5 分钟算残留", d.lock("status", join(d.dir, "plan1")).status === 0 && d.lock("acquire", join(d.dir, "plan1")).status === 0);
    d.lock("release", join(d.dir, "plan1"));
    const lc = d.plan("plan9", ["--lock", "custom.lock"]); const L9 = lc.status === 0 ? json(d.planFile("plan9")) : {};
    check("--lock 指定别的锁文件", L9.lock === "custom.lock", JSON.stringify(L9.lock));
    writeFileSync(join(d.dir, "custom.lock"), new Date().toISOString() + "\n", "utf8");
    check("指定的锁被占时同样退出 3", d.plan("plan10", ["--lock", "custom.lock"]).status === 3);
    compileWiki(d, { skipMarks: true });
    d.mark(d.planFile(), "p2p-张三,测试群"); d.mark(d.planFile(), "新项目群_A");
    const v = d.verify(d.planFile());
    check("验收门按计划里的 verify_raw 各跑一次校验", v.status === 0 && v.stdout.includes("证据目录 archive") && v.stdout.split("validate-wiki").length === 2, tail(v));
    check("台账落在 source 对应的默认名", existsSync(join(d.wiki, "stub-archive-no-page.json")) && !existsSync(join(d.wiki, "other.json")));
    const q = box("schema3", "\n## Incremental Loopback\n\n- source: stub-archive | ledger: im-archive-no-page.json\n"
      + "- closing: 批号与 log 行用 .wiki-work/batch.py（status / log），见「增量编译规程」\n");
    q.produce(); const rq = q.plan();
    check("SCHEMA 声明 closing：屏幕末尾随下一条命令印出收尾工具",
      rq.status === 0 && rq.stdout.includes("记 log 行与取批号：批号与 log 行用 .wiki-work/batch.py（status / log），见「增量编译规程」"), tail(rq));
  }

  // ============ 11. SCHEMA 没有声明：全用默认值 ============
  {
    console.log("\n[11] SCHEMA 没有声明：全用默认值");
    const d = box("plain");
    d.produce(); const r = d.plan(); const P = r.status === 0 ? json(d.planFile()) : {};
    check("默认锁 90 分钟、台账名取 source、不登记 MOC、验收命令要手传证据目录", r.status === 0 && P.lockMinutes === 90 && P.lock === ".wiki-work/compile.lock"
      && P.ledger === "stub-archive-no-page.json" && P.moc === null && P.verify_raw?.length === 0 && r.stdout.includes("--raw <证据目录>"), tail(r));
    compileWiki(d, { skipRegister: true, skipMarks: true });
    const reg = d.mark(d.planFile(), "新项目群_A", ["--moc", "没有 MOC 声明时的描述"]);
    check("没有 MOC 声明：--moc 只登记 index", reg.status === 0 && !readFileSync(join(d.wiki, "mocs", "素材总目.md"), "utf8").includes("新项目群_A")
      && readFileSync(join(d.wiki, "index.md"), "utf8").includes("- [[新项目群_A]]"), tail(reg));
    d.mark(d.planFile(), "p2p-张三,测试群");
    const v0 = d.verify(d.planFile());
    check("不给证据目录：校验照跑，staleness 跳过", v0.status === 0 && v0.stdout.includes("（未给证据目录）") && v0.stdout.includes("verify PASS"), tail(v0));
    const v1 = d.verify(d.planFile(), ["--raw", "archive", "--raw", "archive"]);
    check("--raw 可给多个：每个各跑一次", v1.status === 0 && v1.stdout.split("证据目录 archive").length === 3, tail(v1));
    const vj = d.verify(d.planFile(), ["--json", join(d.dir, "v.json")]);
    check("--json 写出逐项结果", vj.status === 0 && existsSync(join(d.dir, "v.json")) && json(join(d.dir, "v.json")).status === "PASS"
      && json(join(d.dir, "v.json")).checks.every((x) => x.ok), tail(vj));
    const vs = d.verify(d.planFile(), ["--skip-validator"]);
    check("--skip-validator：不跑校验脚本", vs.status === 0 && !vs.stdout.includes("validate-wiki"), tail(vs));
  }

  // ============ 12. 本轮顺延：页满或待裁定时，一个单元不拖垮整轮 ============
  {
    console.log("\n[12] 本轮顺延");
    const c = clone(tpl); compileWiki(c, { skipMarks: true, skipLedger: true });
    c.mark(c.planFile(), "p2p-张三,测试群,新项目群_A");
    check("--defer 必须带原因", c.mark(c.planFile(), "测试群-1111aaaa", ["--defer"]).status === 2);
    check("--defer 不能与 --no-page 同用", c.mark(c.planFile(), "测试群-1111aaaa", ["--defer", "--reason", "x", "--no-page"]).status === 2);
    check("--defer 不能点名计划外的单元", c.mark(c.planFile(), "静默群", ["--defer", "--reason", "x"]).status === 2);
    const dfr = c.mark(c.planFile(), "测试群-1111aaaa", ["--defer", "--reason", "页满，待裁定分页规则"]);
    const v = c.verify(c.planFile());
    check("顺延的单元验收放行，并写明原因与个数", dfr.status === 0 && v.status === 0 && v.stdout.includes("本轮顺延：页满，待裁定分页规则")
      && v.stdout.includes("verify PASS（1 个单元本轮顺延）"), tail(v));
    check("顺延不动页面、不记台账", !existsSync(join(c.wiki, "sources", "测试群-1111aaaa.md")) && !existsSync(join(c.wiki, "im-archive-no-page.json")));
    const nx = c.plan("plan-next"); const NX = nx.status === 0 ? json(c.planFile("plan-next")) : {};
    check("顺延的单元下一轮计划照常给出", NX.units?.map((u) => u.slug).join() === "测试群-1111aaaa", tail(nx));
    const hand = clone(tpl);                         // 手改 plan.json 把单元塞进顺延名单却没写原因 → 不放行
    const hp = hand.planFile(); const HP = json(hp); HP.round_deferred = [{ slug: "测试群", reason: "" }]; writeFileSync(hp, JSON.stringify(HP, null, 1) + "\n", "utf8");
    compileWiki(hand, { skipMarks: true });
    const vh = hand.verify(hp);
    check("顺延名单里没写原因 → 验收不通过", vh.status === 1 && vh.stdout.includes("没写原因"), tail(vh));
  }

  // ============ 13. 续页：页满后新消息写进「<slug>（续 N）」，旧页只加指针 ============
  {
    console.log("\n[13] 续页");
    const lines = (t) => t.split("\n").length - (t.endsWith("\n") ? 1 : 0);
    const makeFull = (path, n) => editLines(path, (L0) => {   // 在 Related 之前塞旧行，把页面凑到正好 n 行（先清掉上次的填充行；末尾不留换行）
      const L = L0.filter((l) => !/^- 旧记录 \d+$/.test(l));
      while (L.length && L[L.length - 1] === "") L.pop();
      const i = L.findIndex((l) => /^##\s*Related/.test(l));
      return [...L.slice(0, i), ...Array(Math.max(0, n - L.length)).fill("").map((_, k) => `- 旧记录 ${k + 1}`), ...L.slice(i)];
    });
    const contPage = (b, n) => join(b.wiki, "sources", `测试群（续 ${n}）.md`);
    const oldPage = (b) => join(b.wiki, "sources", "测试群.md");
    const fresh = (c, out = "plan9") => { c.plan(out); return c.planFile(out); };   // 改过页面之后重新出计划：改前快照才是改后的样子（开续页与盖章都拿快照核对旧页）
    // 把本轮其余单元处理完、续页写上增量并盖章、记 log（给验收门的各条失败态当底）
    const finish = (c, planOut = "plan1") => {
      const Q = json(c.planFile(planOut)); const d = Q.date;
      addHeaderNote(contPage(c, 1), `> **增量轮（${d}）**：3 → **8 条**（+5）。`);
      addSection(contPage(c, 1), `## ${d} 增量（+5）`, ["- 10:20 甲说「**新增　一条**」。"]);
      c.mark(c.planFile(planOut), "p2p-张三"); c.mark(c.planFile(planOut), "测试群");
      c.mark(c.planFile(planOut), "测试群-1111aaaa", ["--no-page", "--reason", "只有一条同名群消息，没有业务信息"]);
      c.mark(c.planFile(planOut), "新项目群_A", ["--no-page", "--reason", "测试里不建页"]);
      appendFileSync(join(c.wiki, "log.md"), `| ${d} | ingest | incremental-loopback：[[测试群（续 1）]] 开续页并 +5；p2p-张三 +1；其余不建页。 |\n`);
    };

    // ---- 主流程：满页 → 开续页 → 增量写进续页 → 盖章 → 验收 → 下一轮 ----
    const b = box("cont", SCHEMA_LOOPBACK);
    makeFull(oldPage(b), 200);                                 // 旧页正好 200 行，没有机器标记（水位按页头计数 = 3），与真实的满页同形
    const before = readFileSync(oldPage(b), "utf8").split("\n");
    b.produce(["--changed", "p2p-张三,测试群=5,新项目群_A=2,测试群-1111aaaa"]);
    const r = b.plan(); const P = r.status === 0 ? json(b.planFile()) : {};
    const U = P.units?.find((u) => u.slug === "测试群");
    check("满页出计划：记下页行数与当前页，标明已满、本轮必须开续页", U?.page_lines === 200 && U?.near_limit === true && U?.full === true && U?.continuation === 0
      && U?.page === "sources/测试群.md" && U?.page_name === "测试群" && r.stdout.includes("已满：开续页，不改旧页") && r.stdout.includes("--continue"), tail(r));
    check("--continue 只用于一个单元", b.mark(b.planFile(), "p2p-张三,测试群", ["--continue"]).status === 2);
    check("--continue 不能与 --defer 同用", b.mark(b.planFile(), "测试群", ["--continue", "--defer", "--reason", "x"]).status === 2);
    check("--continue 不能与 --no-page 同用", b.mark(b.planFile(), "测试群", ["--continue", "--no-page", "--reason", "x"]).status === 2);
    check("--continue 不能点名计划外的单元", b.mark(b.planFile(), "静默群", ["--continue"]).status === 2);
    check("没有页面的单元不能开续页", b.mark(b.planFile(), "新项目群_A", ["--continue"]).status === 2);
    const k = b.mark(b.planFile(), "测试群", ["--continue"]);
    const C1 = existsSync(contPage(b, 1)) ? readFileSync(contPage(b, 1), "utf8") : "";
    const after = readFileSync(oldPage(b), "utf8").split("\n");
    check("开续页：新建「<slug>（续 1）」，水位沿用旧页的", k.status === 0 && k.stdout.includes("已开续页 测试群（续 1）")
      && C1.trimEnd().endsWith("<!-- archive-watermark:测试群 messages=3 -->"), tail(k));
    check("续页的 frontmatter 沿用旧页标签，页头说明是续页", /^title: 测试群（续 1）$/m.test(C1) && new RegExp(`^created: ${P.date}$`, "m").test(C1)
      && new RegExp(`^updated: ${P.date}$`, "m").test(C1) && /^type: source$/m.test(C1) && /^tags: \[internal-evidence, devtools\]$/m.test(C1)
      && /^sources: \[\]$/m.test(C1) && C1.includes("> **内部证据，非对外调研事实**。本页是 [[测试群]] 的续页")
      && C1.includes("> 前一页编到第 3 条。") && C1.includes("- 来源：`聊天记录-full.md` 第 4 条起。"), C1);
    check("续页回链前一页，并带走旧页的一条相关页", C1.includes("- [[测试群]] — 本页的前一页") && C1.includes("- [[p2p-张三]] — 同期私聊"), C1);
    check("旧页：指针并进页头引用块的最后一行，行数不变，其余不动", lines(after.join("\n")) === lines(before.join("\n"))
      && after[12].endsWith("**本页已满**：后续内容见 [[测试群（续 1）]]。")
      && after.every((l, i) => i >= before.length || l === before[i] || i === 12 || l.startsWith("updated:")) && new RegExp(`^updated: ${P.date}$`, "m").test(after.join("\n")), after[12]);
    const moc = readFileSync(join(b.wiki, "mocs", "素材总目.md"), "utf8");
    check("续页登记到 MOC：排在旧页那一行之后，描述写明是哪一页的续页、页序是多少，不照抄旧页的描述",
      moc.includes("- [[测试群]] — 内部证据·测试群首批 3 条\n- [[测试群（续 1）]] — 内部证据·测试群 满 200 行之后的续页 1\n"), moc);
    check("续页登记到 index", readFileSync(join(b.wiki, "index.md"), "utf8").includes("- [[测试群（续 1）]]"));
    const PC = json(b.planFile());
    check("计划记下本轮开的续页", PC.continuations?.length === 1 && PC.continuations[0].from === "测试群" && PC.continuations[0].to === "测试群（续 1）"
      && PC.continuations[0].compiled === 3, JSON.stringify(PC.continuations));
    check("同一轮重复开续页被拒绝", b.mark(b.planFile(), "测试群", ["--continue"]).status === 2);
    finish(b);
    const C1b = readFileSync(contPage(b, 1), "utf8");
    check("盖章落在续页：水位 3 → 8，旧页不再动", C1b.trimEnd().endsWith("<!-- archive-watermark:测试群 messages=8 -->") && readFileSync(oldPage(b), "utf8") === after.join("\n"), C1b.slice(-120));
    const v = b.verify(b.planFile());
    check("验收通过：续页的水位、指针、登记、引句逐字", v.status === 0 && v.stdout.includes("verify PASS") && v.stdout.includes("页头有指向 测试群（续 1） 的指针")
      && v.stdout.includes("续页已登记到 mocs/素材总目.md") && v.stdout.includes("续页已在 index.md") && v.stdout.includes("全部逐字命中"), tail(v));
    const r2 = b.plan("plan-c2");
    check("编完再出计划：零待编（水位在续页上）", r2.status === 0 && json(b.planFile("plan-c2")).units.length === 0, tail(r2));
    push(b.archive, "测试群", { id: "om_c9", time: "2026-12-05 10:45", sender: "甲", sender_type: "user", msg_type: "text", content: "续页上来一条" });
    b.stub(["--render", "测试群"]); b.produce();
    makeFull(contPage(b, 1), 200);                           // 续页也满了：在出计划前就满，改前快照与页面一致
    const r3 = b.plan("plan-c3"); const U3 = r3.status === 0 ? json(b.planFile("plan-c3")).units.find((u) => u.slug === "测试群") : null;
    check("续页成了当前页：下一轮的水位、页面、改前快照都落在续页上", U3?.page === "sources/测试群（续 1）.md" && U3?.page_name === "测试群（续 1）"
      && U3?.continuation === 1 && U3?.compiled === 8 && U3?.delta === 1 && U3?.full === true && existsSync(join(b.dir, "plan-c3", "before", "测试群.md"))
      && readFileSync(join(b.dir, "plan-c3", "before", "测试群.md"), "utf8").includes("本页是 [[测试群]] 的续页"), tail(r3));

    // ---- 续页也满了：开第二页 ----
    const k2 = b.mark(b.planFile("plan-c3"), "测试群", ["--continue"]);
    const C2 = existsSync(contPage(b, 2)) ? readFileSync(contPage(b, 2), "utf8") : "";
    const C1c = readFileSync(contPage(b, 1), "utf8");
    check("续页也满了：开第二页，回链前一页与会话首页，水位沿用", k2.status === 0 && k2.stdout.includes("已开续页 测试群（续 2）")
      && C2.includes("- [[测试群（续 1）]] — 本页的前一页") && C2.includes("- [[测试群]] — 会话首页") && C2.includes("> 前一页编到第 8 条。")
      && C2.trimEnd().endsWith("<!-- archive-watermark:测试群 messages=8 -->"), tail(k2));
    check("前一页（续 1）页头加了指针，行数不变", C1c.split("\n").some((l) => /^>/.test(l) && l.includes("[[测试群（续 2）]]")) && lines(C1c) === 200, String(lines(C1c)));
    check("第二页的目录页描述写明前一页与页序", readFileSync(join(b.wiki, "mocs", "素材总目.md"), "utf8").includes("- [[测试群（续 2）]] — 内部证据·测试群（续 1） 满 200 行之后的续页 2\n"));
    addHeaderNote(contPage(b, 2), `> **增量轮（${json(b.planFile("plan-c3")).date}）**：8 → **9 条**（+1）。`);
    const st2 = b.mark(b.planFile("plan-c3"), "测试群");
    appendFileSync(join(b.wiki, "log.md"), `| ${json(b.planFile("plan-c3")).date} | ingest | incremental-loopback：[[测试群（续 2）]] 开续页并 +1。 |\n`);
    const v2 = b.verify(b.planFile("plan-c3"));
    check("第二页盖章与验收：水位 8 → 9，指针指向第二页", st2.status === 0 && st2.stdout.includes("续页 测试群（续 2）")
      && readFileSync(contPage(b, 2), "utf8").trimEnd().endsWith("<!-- archive-watermark:测试群 messages=9 -->") && v2.status === 0 && v2.stdout.includes("页头有指向 测试群（续 2） 的指针"), tail(v2));

    // ---- 失败态 ----
    const fails = (name, mutate, ...needles) => {
      const c = clone(tpl); makeFull(oldPage(c), 200); const pf = fresh(c);
      c.mark(pf, "测试群", ["--continue"]); finish(c, "plan9"); mutate(c);
      const x = c.verify(pf);
      check(name, x.status === 1 && x.stdout.includes("verify FAIL") && needles.every((n) => x.stdout.includes(n)), tail(x));
    };
    const stripPointer = (c) => editLines(oldPage(c), (L) => L.map((l) => l.replace(" **本页已满**：后续内容见 [[测试群（续 1）]]。", "")));
    fails("旧页页头的指针被删 → 验收不通过", stripPointer, "页头有指向 测试群（续 1） 的指针");
    fails("续页没登记到 MOC → 验收不通过", (c) => editLines(join(c.wiki, "mocs", "素材总目.md"), (L) => L.filter((l) => !l.includes("[[测试群（续 1）]]"))), "续页已登记到 mocs/素材总目.md");
    fails("续页没登记到 index → 验收不通过", (c) => editLines(join(c.wiki, "index.md"), (L) => L.filter((l) => l !== "- [[测试群（续 1）]]")), "续页已在 index.md");
    fails("旧页被加行后超 200 行 → 验收不通过", (c) => appendFileSync(oldPage(c), "- 多出来的一行\n- 又一行\n"), "前一页 测试群 不超过 200 行");
    fails("开完续页后旧页又被改（行数不变） → 验收不通过", (c) => editLines(oldPage(c), (L) => L.map((l) => (l === "- 旧记录 1" ? "- 旧记录 1（后来被改过）" : l))), "旧页 测试群 在开续页之后没有再改动");
    const staleMark = clone(tpl);                            // 旧页上留着一个过时的标记（出计划前就在）：水位只看当前页
    makeFull(oldPage(staleMark), 200);
    editLines(oldPage(staleMark), (L) => { const i = L.findIndex((l) => l === "- 旧记录 1"); L[i] = "<!-- archive-watermark:测试群 messages=5 -->"; return L; });
    const pfs = fresh(staleMark);
    staleMark.mark(pfs, "测试群", ["--continue"]); finish(staleMark, "plan9");
    const vm = staleMark.verify(pfs);
    check("旧页上留着别的标记不影响：水位只看当前页", vm.status === 0 && vm.stdout.includes("verify PASS"), tail(vm));
    const forged = clone(tpl); makeFull(oldPage(forged), 200); const pff = fresh(forged);
    forged.mark(pff, "测试群", ["--continue"]); finish(forged, "plan9");
    addSection(contPage(forged, 1), "## 补记", ["- 续页里编了一句「归档里没有的话」。"]);
    const vf = forged.verify(pff);
    check("续页里的编造引句 → 验收不通过", vf.status === 1 && vf.stdout.includes("不在归档里"), tail(vf));

    // ---- 旧页页头没有引用块 ----
    const d1 = clone(tpl);
    editLines(oldPage(d1), (L) => L.filter((l) => !/^>/.test(l)));
    makeFull(oldPage(d1), 200);                               // 引用块删了，页头计数跟着没了：放一个机器标记，出计划才读得到水位
    editLines(oldPage(d1), (L) => { const i = L.findIndex((l) => l === "- 旧记录 1"); L[i] = "<!-- archive-watermark:测试群 messages=3 -->"; return L; });
    const r1 = d1.mark(fresh(d1), "测试群", ["--continue"]);
    check("旧页页头没有引用块且已满：加指针会超行，不开续页", r1.status === 1 && r1.stdout.includes("未开续页") && !existsSync(contPage(d1, 1)), tail(r1));
    makeFull(oldPage(d1), 198);
    const r2b = d1.mark(fresh(d1, "plan8"), "测试群", ["--continue"]);
    const t2 = readFileSync(oldPage(d1), "utf8").split("\n");
    check("旧页页头没有引用块但还有两行余量：标题后另起一行指针", r2b.status === 0 && t2[9] === "" && t2[10] === "> **本页已满**：后续内容见 [[测试群（续 1）]]。" && t2.length - 1 === 200, t2.slice(7, 12).join(" / "));

    // ---- 换行符保持、--moc 覆盖描述 ----
    const d2 = clone(tpl); makeFull(oldPage(d2), 200);
    writeFileSync(oldPage(d2), readFileSync(oldPage(d2), "utf8").replace(/\n/g, "\r\n") + "\r\n", "utf8");
    const r3b = d2.mark(fresh(d2), "测试群", ["--continue", "--moc", "自定义的续页描述"]);
    const t3 = readFileSync(oldPage(d2), "utf8");
    check("旧页是 CRLF：指针并入后仍是 CRLF，仍 200 行", r3b.status === 0 && lines(t3) === 200 && !/(?<!\r)\n/.test(t3) && t3.includes("后续内容见 [[测试群（续 1）]]"), `${lines(t3)} ${/(?<!\r)\n/.test(t3)}`);
    check("--continue 带 --moc：目录页用给的描述", readFileSync(join(d2.wiki, "mocs", "素材总目.md"), "utf8").includes("- [[测试群（续 1）]] — 自定义的续页描述\n"));
    const noMoc = clone(tpl);                                  // 目标 wiki 没声明 MOC：续页只登记 index
    makeFull(oldPage(noMoc), 200);
    const pfn = fresh(noMoc); const HP = json(pfn); HP.moc = null; writeFileSync(pfn, JSON.stringify(HP, null, 1) + "\n", "utf8");
    const r4 = noMoc.mark(pfn, "测试群", ["--continue"]);
    check("没有 MOC 声明：续页只登记 index，Related 带旧页的相关页", r4.status === 0 && !readFileSync(join(noMoc.wiki, "mocs", "素材总目.md"), "utf8").includes("测试群（续 1）")
      && readFileSync(join(noMoc.wiki, "index.md"), "utf8").includes("- [[测试群（续 1）]]") && readFileSync(contPage(noMoc, 1), "utf8").includes("- [[p2p-张三]] — 同期私聊"), tail(r4));

    // ---- Related 的三种带法；旧页在目录页的描述很长 ----
    const setRelated = (c, list) => editLines(oldPage(c), (L) => {   // 换掉旧页 Related 一节的条目
      const i = L.findIndex((l) => /^##\s*Related/.test(l)); let j = i + 1;
      while (j < L.length && !/^##\s/.test(L[j])) j++;
      return [...L.slice(0, i + 1), "", ...list, "", ...L.slice(j)];
    });
    const relOf = (c) => readFileSync(contPage(c, 1), "utf8").split("## Related\n")[1].split("\n").filter((l) => /^-\s/.test(l));
    const only = clone(tpl); setRelated(only, [`- [[p2p-张三]] — ${"很长的关系说明，".repeat(15)}`, "- [[测试群]] — 本页的上一版"]); makeFull(oldPage(only), 200);
    only.mark(fresh(only), "测试群", ["--continue"]);
    check("旧页的相关页都太长（或属本会话族）：只取第一条的链接目标，关系留给读者去前一页看", JSON.stringify(relOf(only)) === JSON.stringify(["- [[测试群]] — 本页的前一页", "- [[p2p-张三]] — 关系见前一页的相关页"]), relOf(only).join(" / "));
    const bare = clone(tpl); setRelated(bare, ["- [[素材总目]] — 素材索引"]); makeFull(oldPage(bare), 200);
    bare.mark(fresh(bare), "测试群", ["--continue"]);
    check("旧页只剩素材总目这一条相关页：续页链素材总目", JSON.stringify(relOf(bare)) === JSON.stringify(["- [[测试群]] — 本页的前一页", "- [[素材总目]] — 素材索引"]), relOf(bare).join(" / "));
    const none = clone(tpl); makeFull(oldPage(none), 200);
    editLines(oldPage(none), (L) => L.map((l) => (/^##\s*Related/.test(l) ? "## 旧链接" : l)));
    none.mark(fresh(none), "测试群", ["--continue"]);
    check("旧页没有 Related 一节：续页链素材总目", JSON.stringify(relOf(none)) === JSON.stringify(["- [[测试群]] — 本页的前一页", "- [[素材总目]] — 素材索引"]), relOf(none).join(" / "));
    const longd = clone(tpl); makeFull(oldPage(longd), 200);
    editLines(join(longd.wiki, "mocs", "素材总目.md"), (L) => L.map((l) => (l.startsWith("- [[测试群]] — ") ? `- [[测试群]] — ${"很长的一句话描述。".repeat(30)}` : l)));
    longd.mark(fresh(longd), "测试群", ["--continue"]);
    const longdLine = readFileSync(join(longd.wiki, "mocs", "素材总目.md"), "utf8").split("\n").find((l) => l.startsWith("- [[测试群（续 1）]] — "));
    check("旧页在目录页的描述很长：续页那一行不跟着变长", longdLine === "- [[测试群（续 1）]] — 内部证据·测试群 满 200 行之后的续页 1", longdLine);
    // ---- 开续页前旧页被改过：拒绝；恢复成改前快照后可以开 ----
    const touched = clone(tpl); makeFull(oldPage(touched), 200); const pft = fresh(touched);
    editLines(oldPage(touched), (L) => L.map((l, i) => (i === 30 ? `${l}（出计划后改的）` : l)));
    const rt = touched.mark(pft, "测试群", ["--continue"]);
    check("开续页前旧页在出计划后被改过 → 不开续页，指明用改前快照恢复", rt.status === 1 && rt.stdout.includes("旧页在出计划之后被改过") && rt.stdout.includes("改前快照") && !existsSync(contPage(touched, 1)), tail(rt));
    writeFileSync(oldPage(touched), readFileSync(join(touched.dir, "plan9", "before", "测试群.md"), "utf8"), "utf8");
    check("按改前快照恢复旧页后可以开续页", touched.mark(pft, "测试群", ["--continue"]).status === 0 && existsSync(contPage(touched, 1)));
  }

  // ============ 14. 旧页保留的机械把关：更新既有页只追加，满页必须开续页 ============
  {
    console.log("\n[14] 旧页保留的机械把关");
    const oldPage = (c) => join(c.wiki, "sources", "测试群.md");
    const fill = (c, n) => editLines(oldPage(c), (L0) => {   // 在 Related 之前塞旧行，凑到正好 n 行（与场景 13 的 makeFull 同形）
      const L = L0.filter((l) => !/^- 旧记录 \d+/.test(l) && !/^<!-- archive-watermark:/.test(l));
      while (L.length && L[L.length - 1] === "") L.pop();
      const i = L.findIndex((l) => /^##\s*Related/.test(l));
      return [...L.slice(0, i), ...Array(Math.max(0, n - L.length)).fill("").map((_, k) => `- 旧记录 ${k + 1}`), ...L.slice(i)];
    });
    const only = (c) => { c.plan("plan9", ["--units", "测试群"]); return c.planFile("plan9"); };   // 改过页面之后重新出计划，只看测试群：快照才是改后的样子，验收门也只查这一页
    const logLine = (c, pf) => { appendFileSync(join(c.wiki, "log.md"), `| ${json(pf).date} | ingest | incremental-loopback：测试群 +5。 |\n`, "utf8"); };

    // 满页（出计划时 200 行、没有机器标记）：删 2 个空行、加 1 行页头增量注，仍是 200 行 —— 沙箱评测里抓到的做法
    const squeeze = clone(tpl); fill(squeeze, 200); const pf1 = only(squeeze);
    const U1 = json(pf1).units[0];
    const blankAt = readFileSync(oldPage(squeeze), "utf8").split("\n").map((l, i) => (l === "" ? i : -1)).filter((i) => i >= 0).slice(0, 2);
    editLines(oldPage(squeeze), (L) => L.filter((_, i) => !blankAt.includes(i)));
    editLines(oldPage(squeeze), (L) => { const h = L.findIndex((l) => /^##\s/.test(l)); return [...L.slice(0, h), "> **增量轮**：3 → **8 条**（+5）。", ...L.slice(h)]; });
    const s1 = squeeze.mark(pf1, "测试群");
    check("满页删空行后塞进一行：盖章被拒，指明要开续页", U1?.full === true && s1.status === 1 && s1.stdout.includes("已满 200 行，不能往旧页里加内容") && s1.stdout.includes("--continue") && !pageText(squeeze, "测试群").includes("archive-watermark"), tail(s1));
    appendFileSync(oldPage(squeeze), "<!-- archive-watermark:测试群 messages=8 -->\n", "utf8");   // 绕过盖章门直接落盘的样子
    logLine(squeeze, pf1);
    const v1 = squeeze.verify(pf1);
    check("满页被加了内容：验收不通过", v1.status === 1 && v1.stdout.includes("出计划时已满 200 行的旧页没有再加内容"), tail(v1));
    // 满页、已有机器标记、本轮没有要写的内容（纯机器消息）：标记换新，行数不变，可以盖章
    const quiet = clone(tpl); fill(quiet, 199); appendFileSync(oldPage(quiet), "<!-- archive-watermark:测试群 messages=3 -->\n", "utf8"); const pf2 = only(quiet);
    const s2 = quiet.mark(pf2, "测试群");
    check("满页已有标记、本轮不写内容：只换标记，可以盖章", s2.status === 0 && pageText(quiet, "测试群").trimEnd().endsWith("messages=8 -->") && pageText(quiet, "测试群").split("\n").length - 1 === 200, tail(s2));
    logLine(quiet, pf2);
    const vq = quiet.verify(pf2);
    check("满页只换标记：验收通过", vq.status === 0, tail(vq));

    // 没满的页：改写旧行（把相邻两条要点并成一条）→ 盖章被拒，验收不通过
    const merge = clone(tpl); const pf3 = only(merge);
    editLines(oldPage(merge), (L) => { const i = L.findIndex((l, k) => /^- /.test(l) && /^- /.test(L[k + 1])); return [...L.slice(0, i), `${L[i].replace(/。$/, "")}${L[i + 1].slice(1)}`, ...L.slice(i + 2)]; });
    const s3 = merge.mark(pf3, "测试群");
    check("改写旧行（合并要点）：盖章被拒，指明按改前快照恢复", s3.status === 1 && s3.stdout.includes("行旧内容不在了或被改写") && s3.stdout.includes("改前快照") && !pageText(merge, "测试群").includes("archive-watermark"), tail(s3));
    logLine(merge, pf3);
    const v3 = merge.verify(pf3);
    check("旧页有行被改写：验收不通过", v3.status === 1 && v3.stdout.includes("旧页只追加") && v3.stdout.includes("行不在了或被改写"), tail(v3));
    // 删标题后的空行、再追加：旧行都在，放行
    const blanks = clone(tpl);
    editLines(oldPage(blanks), (L) => L.filter((l, i) => !(l === "" && i > 0 && /^#{2,3}\s/.test(L[i - 1]))));
    const pf4 = only(blanks); compileWiki(blanks, { skipMarks: true });
    check("删标题后的空行再追加：可以盖章", blanks.mark(pf4, "测试群").status === 0, pageText(blanks, "测试群").slice(-80));
    logLine(blanks, pf4);
    const vb = blanks.verify(pf4);
    check("删空行不丢旧行：验收通过", vb.status === 0 && vb.stdout.includes("旧页只追加：改前快照里的行都还在"), tail(vb));

    // 190 行的页：接近上限但没满
    const near = clone(tpl); fill(near, 190); const r5 = near.plan("plan9", ["--units", "测试群"]); const U5 = r5.status === 0 ? json(near.planFile("plan9")).units[0] : null;
    check("190 行的页：接近上限但没满，提示放不下再开续页", U5?.page_lines === 190 && U5?.near_limit === true && U5?.full === false && r5.stdout.includes("接近上限：放不下就开续页"), JSON.stringify(U5 ? { l: U5.page_lines, n: U5.near_limit, f: U5.full } : tail(r5)));
  }

  // ============ 15. v7.4 wx 原子排他锁接管与 linkify 增量水位页写隔离 ============
  {
    console.log("\n[15] wx 原子排他锁接管与 linkify 增量水位页写隔离");
    const lockDir = join(ROOT, "wx-lock-box");
    const pA = join(lockDir, "planA");
    const pB = join(lockDir, "planB");
    mkdirSync(pA, { recursive: true });
    mkdirSync(pB, { recursive: true });
    const lf = join(lockDir, ".wiki-work", "compile.lock");
    writeFileSync(join(pA, "plan.json"), JSON.stringify({ lock: lf, lock_minutes: 60, cwd: lockDir }), "utf8");
    writeFileSync(join(pB, "plan.json"), JSON.stringify({ lock: lf, lock_minutes: 60, cwd: lockDir }), "utf8");

    const runLock = (cmd, out) => spawnSync(process.execPath, [join(INC, "lock.mjs"), cmd, "--out", out], { encoding: "utf8", windowsHide: true, env: ENV });
    check("wx 排他建锁：首个进程退出 0，并发第二进程退出 3", runLock("acquire", pA).status === 0 && runLock("acquire", pB).status === 3);

    const expiredAt = new Date(Date.now() - 65 * 60 * 1000);
    utimesSync(lf, expiredAt, expiredAt);
    check("残留过期锁由新进程安全接管（退出 0），旧持有者释放被拒（退出 3）",
      runLock("acquire", pB).status === 0 && runLock("release", pA).status === 3 && runLock("release", pB).status === 0);

    // 验证 linkify --write 严格跳过带 archive-watermark 的增量会话页，不破坏 verify.mjs 只追加门禁
    const iso = clone(tpl);
    compileWiki(iso);
    const beforeSession = pageText(iso, "测试群");
    const rLink = spawnSync(process.execPath, [join(HERE, "scripts", "linkify.mjs"), "--wiki", iso.wiki, "--write"], { encoding: "utf8", windowsHide: true, env: ENV });
    check("linkify --write 自动跳过带 archive-watermark 的增量会话页，字节级不变且 verify PASS",
      rLink.status === 0 && pageText(iso, "测试群") === beforeSession && iso.verify(iso.planFile()).status === 0, tail(rLink));
  }
} finally {
  rmSync(ROOT, { recursive: true, force: true });
}

console.log(`\n=== ${pass} passed, ${fail} failed ===`);
process.exit(fail === 0 ? 0 : 1);
