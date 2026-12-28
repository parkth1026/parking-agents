#!/usr/bin/env node
// run-tests.mjs — github-trending-weekly 的离线回归测试（升级/改动后必跑）
// 惯例：check() 计数器 + 黑盒执行（spawnSync 跑脚本再比对输出/产物），退出码 0=全过/1=有失败；
//       fixtures/ 放黄金输入（真实 HTML 快照 + gh api 响应回放），全部离线，不碰网络。
// 断言 ↔ 验收条件（references/design.md AC-1..AC-10）映射见各测试节标题。
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseTrending, ParseError } from "./scripts/lib/parse-html.mjs";
import { validateWeek } from "./scripts/lib/validate.mjs";

const SKILL_DIR = dirname(fileURLToPath(import.meta.url));
const SCRIPTS = join(SKILL_DIR, "scripts");
const FIXTURES = join(SKILL_DIR, "fixtures");
const ROOT_WS = mkdtempSync(join(tmpdir(), "gtw-test-"));

let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log(`  ok  ${name}`); }
  else { fail++; console.log(`FAIL  ${name}`); }
}
function run(script, args) {
  const r = spawnSync(process.execPath, [join(SCRIPTS, script), ...args], { encoding: "utf8", windowsHide: true });
  return { status: r.status, out: r.stdout ?? "", err: r.stderr ?? "" };
}
function mkws(name) {
  const ws = join(ROOT_WS, name);
  mkdirSync(join(ws, "data", "weeks"), { recursive: true });
  mkdirSync(join(ws, "data", "repos"), { recursive: true });
  return ws;
}
function mkRepo(rank, name, starsTotal, starsWeek) {
  return { rank, full_name: name, url: `https://github.com/${name}`, description: `desc of ${name}`,
    language: "Rust", stars_total: starsTotal, stars_week: starsWeek, forks: 1 };
}
function mkWeek(week, repos) {
  return { schema: "trending-week/1", week, captured_at: "2026-08-31T01:00:00.000Z", source: "offline",
    since: "weekly", repos };
}
const writeWeek = (ws, doc) => writeFileSync(join(ws, "data", "weeks", `${doc.week}.json`), JSON.stringify(doc, null, 2));
const readWeek = (ws, week) => JSON.parse(readFileSync(join(ws, "data", "weeks", `${week}.json`), "utf8"));

console.log("== T1/AC-1 fetch-trending 离线解析真实 fixture ==");
const T1 = mkws("t1");
{
  const r = run("fetch-trending.mjs", ["--workspace", T1, "--html", join(FIXTURES, "trending-weekly.html"), "--week", "2026-W36"]);
  check("exit 0", r.status === 0);
  const doc = readWeek(T1, "2026-W36");
  check("20 条记录", doc.repos.length === 20);
  check("第 1 名 tt-a1i/archify 周增 22095 总 41614",
    doc.repos[0].full_name === "tt-a1i/archify" && doc.repos[0].stars_week === 22095 && doc.repos[0].stars_total === 41614);
  check("rank 1..20 连续", JSON.stringify(doc.repos.map((x) => x.rank)) === JSON.stringify(Array.from({ length: 20 }, (_, i) => i + 1)));
  const omarchy = doc.repos.find((x) => x.full_name === "omacom/omarchy");
  check("HTML entity 解码（&amp; → &）", omarchy?.description.includes("Modern & Opinionated"));
  const mcp = doc.repos.find((x) => x.full_name === "punkpeye/awesome-mcp-servers");
  check("无 language 仓库为 null", mcp?.language === null);
}

console.log("== T2/AC-2 页面结构异常必须拒绝（短榜放行、残缺拦截、--top 夹紧）==");
{
  const html = readFileSync(join(FIXTURES, "trending-weekly.html"), "utf8");
  const ws = mkws("t2");
  // 2026-11 起 GitHub weekly 榜常只有 13–19 行：19 块视为真实短榜，全量收录
  const fewer = html.replace(/<article class="Box-row"[\s\S]*?<\/article>/, "");
  writeFileSync(join(ws, "fewer.html"), fewer);
  const r1 = run("fetch-trending.mjs", ["--workspace", ws, "--html", join(ws, "fewer.html"), "--week", "2026-W36"]);
  check("19 块（GitHub 短榜）→ exit 0 且全量收录", r1.status === 0 && readWeek(ws, "2026-W36").repos.length === 19);

  let removed = 0;
  const broken = html.replace(/<article class="Box-row"[\s\S]*?<\/article>/g, (m) => (removed++ < 12 ? "" : m));
  writeFileSync(join(ws, "broken.html"), broken);
  const r1b = run("fetch-trending.mjs", ["--workspace", ws, "--html", join(ws, "broken.html"), "--week", "2026-W35"]);
  check("8 块 < 下限 10 → exit 1 且 stderr 指明条数与下限", r1b.status === 1 && /8/.test(r1b.err) && /下限\s*10/.test(r1b.err));
  check("条数异常时不写数据文件", !existsSync(join(ws, "data", "weeks", "2026-W35.json")));

  // expectedCount < 10（如 --top 5）：下限夹紧到 min(10, 5) = 5
  const rTop5Ok = run("fetch-trending.mjs", ["--workspace", ws, "--html", join(ws, "broken.html"), "--week", "2026-W34", "--top", "5"]);
  check("--top 5 遇到 8 块 → 下限夹紧为 5，exit 0 且取前 5 条", rTop5Ok.status === 0 && readWeek(ws, "2026-W34").repos.length === 5);
  check("parseTrending(8 块, 5) → 直接调用返回 5 条", parseTrending(broken, 5).length === 5);

  let removed16 = 0;
  const fourBlocks = html.replace(/<article class="Box-row"[\s\S]*?<\/article>/g, (m) => (removed16++ < 16 ? "" : m));
  writeFileSync(join(ws, "four.html"), fourBlocks);
  const rTop5Fail = run("fetch-trending.mjs", ["--workspace", ws, "--html", join(ws, "four.html"), "--week", "2026-W33", "--top", "5"]);
  check("--top 5 遇到 4 块 → exit 1 且 stderr 指明下限 5", rTop5Fail.status === 1 && /4/.test(rTop5Fail.err) && /下限\s*5/.test(rTop5Fail.err));
  check("--top 5 拦截时不写数据文件", !existsSync(join(ws, "data", "weeks", "2026-W33.json")));
  let top5Threw = false;
  try { parseTrending(fourBlocks, 5); }
  catch (e) { top5Threw = e instanceof ParseError && /4/.test(e.message) && /下限\s*5/.test(e.message); }
  check("parseTrending(4 块, 5) → 抛出含下限 5 的 ParseError", top5Threw);

  // 精确定位第一个 stargazers 链接内的数字，避免误伤文章外的同串
  const badNum = html.replace(/(\/tt-a1i\/archify\/stargazers"[^>]*>\s*(?:<svg[\s\S]*?<\/svg>)\s*)41,614/, "$1N/A");
  if (badNum === html) { check("星数变异已生效（测试自身前提）", false); }
  else {
    writeFileSync(join(ws, "badnum.html"), badNum);
    const r2 = run("fetch-trending.mjs", ["--workspace", ws, "--html", join(ws, "badnum.html"), "--week", "2026-W36"]);
    check("总星数非数字 → exit 1", r2.status === 1 && /星数/.test(r2.err));
  }

  const badName = html.replace('href="/tt-a1i/archify"', 'href="/not/a/valid/repo"');
  writeFileSync(join(ws, "badname.html"), badName);
  const r3 = run("fetch-trending.mjs", ["--workspace", ws, "--html", join(ws, "badname.html"), "--week", "2026-W36"]);
  check("repo 全名不合法 → exit 1", r3.status === 1 && /全名不合法/.test(r3.err));
}

console.log("== T3/AC-3 enrich-repos --stub 离线回放 ==");
{
  const r = run("enrich-repos.mjs", ["--workspace", T1, "--week", "2026-W36", "--stub", join(FIXTURES, "stub")]);
  check("exit 0（缺响应容错不失败）", r.status === 0);
  const doc = readWeek(T1, "2026-W36");
  const archify = doc.repos.find((x) => x.full_name === "tt-a1i/archify");
  check("archify 合并 topics/stars_api/readme", archify.api_ok === true && Array.isArray(archify.topics) && archify.topics.length > 0
    && Number.isInteger(archify.stars_api) && archify.readme_excerpt.length > 0 && !!archify.license);
  const gt = doc.repos.find((x) => x.full_name === "google/googletest");
  check("googletest 富化成功", gt.api_ok === true && Number.isInteger(gt.stars_api));
  const miss = doc.repos.find((x) => x.full_name === "anthropics/claude-plugins-community");
  check("stub 无响应 → api_ok:false 且标记原因", miss.api_ok === false && typeof miss.api_error === "string");
  check("miss 仓库不残留 readme", miss.readme_excerpt === "");
  const v = run("validate-week.mjs", ["--workspace", T1, "--week", "2026-W36"]);
  check("enrich 后仍过校验器", v.status === 0);
  check("stub 模式大量 miss 不触发熔断（离线回放语义豁免 exit 3）", r.status === 0);
}

console.log("== T4/AC-4 update-history 分类/环比/幂等 ==");
const T4 = mkws("t4");
{
  writeWeek(T4, mkWeek("2026-W34", [mkRepo(1, "alpha/demo", 100, 30), mkRepo(2, "beta/tool", 50, 20)]));
  writeWeek(T4, mkWeek("2026-W35", [mkRepo(1, "beta/tool", 60, 10), mkRepo(2, "gamma/lib", 30, 8)]));
  writeWeek(T4, mkWeek("2026-W36", [mkRepo(1, "alpha/demo", 150, 50), mkRepo(2, "beta/tool", 80, 20), mkRepo(3, "delta/new", 10, 10)]));
  for (const w of ["2026-W34", "2026-W35", "2026-W36"]) {
    const r = run("update-history.mjs", ["--workspace", T4, "--week", w]);
    check(`update-history ${w} exit 0`, r.status === 0);
  }
  const doc = readWeek(T4, "2026-W36");
  const [a, b, d] = doc.repos;
  check("alpha/demo 上过 W34 未上周榜 → returning，环比 +50",
    a.entry_status === "returning" && a.stars_prev === 100 && a.stars_delta === 50);
  check("beta/tool 上周在榜 → recurring，环比 +20",
    b.entry_status === "recurring" && b.stars_prev === 60 && b.stars_delta === 20);
  check("delta/new 首次入榜 → new 且无环比字段", d.entry_status === "new" && d.stars_prev === undefined && d.stars_delta === undefined);
  const betaHist = JSON.parse(readFileSync(join(T4, "data", "repos", "beta__tool.json"), "utf8"));
  check("beta/tool 历史 3 条快照（W34..W36）", betaHist.snapshots.length === 3 && betaHist.snapshots.map((s) => s.week).join() === "2026-W34,2026-W35,2026-W36");
  const r2 = run("update-history.mjs", ["--workspace", T4, "--week", "2026-W36"]);
  const betaHist2 = JSON.parse(readFileSync(join(T4, "data", "repos", "beta__tool.json"), "utf8"));
  check("重跑幂等：快照不重复", r2.status === 0 && betaHist2.snapshots.length === 3);
}

console.log("== T5/AC-5 validate-week 门禁 ==");
{
  const r = run("validate-week.mjs", ["--workspace", T4, "--full"]);
  check("合法数据 --full 全过", r.status === 0 && r.out.includes("PASS"));

  const bad1 = mkws("t5a");
  const d1 = mkWeek("2026-W36", [mkRepo(1, "no-slash", 10, 5), mkRepo(2, "beta/tool", 60, 20)]);
  writeWeek(bad1, d1);
  const v1 = run("validate-week.mjs", ["--workspace", bad1, "--week", "2026-W36"]);
  check("full_name 非法 → exit 1 指认字段", v1.status === 1 && v1.err.includes("full_name"));

  const bad2 = mkws("t5b");
  const d2 = mkWeek("2026-W36", [mkRepo(1, "alpha/demo", "41614", 5), mkRepo(2, "beta/tool", 60, 20)]);
  writeWeek(bad2, d2);
  const v2 = run("validate-week.mjs", ["--workspace", bad2, "--week", "2026-W36"]);
  check("stars_total 字符串 → exit 1 指认字段", v2.status === 1 && v2.err.includes("stars_total"));

  const bad3 = mkws("t5c");
  copyFileSync(join(T4, "data", "weeks", "2026-W36.json"), join(bad3, "data", "weeks", "2026-W36.json"));
  for (const f of ["alpha__demo.json", "beta__tool.json", "delta__new.json"]) {
    copyFileSync(join(T4, "data", "repos", f), join(bad3, "data", "repos", f));
  }
  const noStatus = readWeek(bad3, "2026-W36");
  noStatus.repos.forEach((x) => delete x.entry_status);
  writeWeek(bad3, noStatus);
  const v3base = run("validate-week.mjs", ["--workspace", bad3, "--week", "2026-W36"]);
  const v3full = run("validate-week.mjs", ["--workspace", bad3, "--week", "2026-W36", "--full"]);
  check("缺 entry_status：基础模式过、--full 拒绝并点名", v3base.status === 0 && v3full.status === 1 && v3full.err.includes("entry_status"));

  // validateWeek 下界与空数组单测 + CLI 联动
  const emptyDoc = mkWeek("2026-W36", []);
  const emptyErrs = validateWeek(emptyDoc);
  check("validateWeek 拒绝空数组 repos: []", emptyErrs.length > 0 && emptyErrs.some((e) => /0/.test(e) && /下限\s*1/.test(e)));

  const badEmpty = mkws("t5d");
  writeWeek(badEmpty, emptyDoc);
  const vEmpty = run("validate-week.mjs", ["--workspace", badEmpty, "--week", "2026-W36"]);
  check("validate-week CLI 拒绝空数组 repos: [] → exit 1", vEmpty.status === 1 && /下限\s*1/.test(vEmpty.err));

  const eightRepos = Array.from({ length: 8 }, (_, i) => mkRepo(i + 1, `org/repo-${i + 1}`, 100 + i, 10 + i));
  const belowMinErrs = validateWeek(mkWeek("2026-W36", eightRepos), { expectedCount: 20, minCount: 10 });
  check("validateWeek 拒绝低于显式 minCount（8 < 10）", belowMinErrs.length > 0 && belowMinErrs.some((e) => /8/.test(e) && /下限\s*10/.test(e)));

  const fiveRepos = eightRepos.slice(0, 5);
  const fourRepos = eightRepos.slice(0, 4);
  check("validateWeek 下限夹紧：expectedCount=5, minCount=10 时 5 条通过", validateWeek(mkWeek("2026-W36", fiveRepos), { expectedCount: 5, minCount: 10 }).length === 0);
  const clampedErrs = validateWeek(mkWeek("2026-W36", fourRepos), { expectedCount: 5, minCount: 10 });
  check("validateWeek 下限夹紧：expectedCount=5, minCount=10 时 4 条拒绝", clampedErrs.length > 0 && clampedErrs.some((e) => /4/.test(e) && /下限\s*5/.test(e)));
  const overMaxErrs = validateWeek(mkWeek("2026-W36", eightRepos), { expectedCount: 5, minCount: 1 });
  check("validateWeek 拒绝超过 expectedCount（8 > 5）", overMaxErrs.length > 0 && overMaxErrs.some((e) => /8/.test(e) && /上限\s*5/.test(e)));
}

console.log("== T6/AC-6,AC-7 build-report 产物 ==");
{
  // 模拟 enrich 产物的超长 readme，让截断断言测真实路径（api-mock 现行口径 2400）
  const t6doc = readWeek(T4, "2026-W36");
  t6doc.repos.forEach((x) => { x.readme_excerpt = "r".repeat(3000); });
  writeWeek(T4, t6doc);
  writeFileSync(join(T4, "data", "weeks", "2026-W36.analysis.md"), "## 本周看点\n\n- **delta/new** 是测试仓库\n");
  const r = run("build-report.mjs", ["--workspace", T4]);
  check("exit 0", r.status === 0);
  const dataJs = readFileSync(join(T4, "report", "data.js"), "utf8");
  const payload = JSON.parse(dataJs.replace(/^window\.TRENDING_DATA = /, "").replace(/;\n$/, ""));
  check("包含全部 3 个历史周", payload.weeks.length === 3 && payload.weeks.map((w) => w.week).join() === "2026-W34,2026-W35,2026-W36");
  check("W36 分析已内联", payload.weeks[2].analysis.includes("delta/new"));
  check("AC-7 无分析周 analysis 为 null 且报告照常生成", payload.weeks[0].analysis === null && payload.weeks[1].analysis === null);
  check("readme 截断上限生效（3000 夹到 2400，api-mock 现行口径）", payload.weeks[2].repos.every((x) => x.readme.length === 2400));
  const html = readFileSync(join(T4, "report", "index.html"), "utf8");
  check("index.html 存在且引用 data.js", html.includes('src="data.js"'));
}

console.log("== T8/AC-9 serve.mjs 本地后端（loopback，离线） ==");
{
  const { spawn } = await import("node:child_process");
  const portfile = join(T4, "port.txt");
  rmSync(portfile, { force: true });
  // stdio ignore：无管道，避免 Windows 上 kill 子进程触发 libuv 退出断言
  const proc = spawn(process.execPath, [join(SCRIPTS, "serve.mjs"), "--workspace", T4, "--port", "0", "--portfile", portfile], { stdio: "ignore" });
  const port = await new Promise((resolve, reject) => {
    const t0 = Date.now();
    (function poll() {
      try {
        const n = Number(readFileSync(portfile, "utf8").trim());
        if (Number.isInteger(n) && n > 0) return resolve(n);
      } catch { /* 未就绪 */ }
      if (Date.now() - t0 > 10000) reject(new Error("服务器 10s 未就绪（portfile 未出现）"));
      else setTimeout(poll, 100);
    })();
  });
  const base = `http://127.0.0.1:${port}`;
  // 用 node:http + agent:false（每请求短连接）：fetch 的 keep-alive 池会让 process.exit 触发 libuv 断言污染退出码
  const { get: httpGet } = await import("node:http");
  const hget = (path) => new Promise((resolve, reject) => {
    const req = httpGet(`${base}${path}`, { agent: false }, (res) => {
      let body = "";
      res.on("data", (c) => { body += c; });
      res.on("end", () => resolve({ status: res.statusCode, text: body }));
    });
    req.on("error", reject);
  });
  try {
    const r1 = await hget("/");
    check("GET / 返回 viewer（引用 data.js）", r1.status === 200 && r1.text.includes('src="data.js"'));
    const r2 = await hget("/data.js");
    const payload = JSON.parse(r2.text.replace(/^window\.TRENDING_DATA = /, "").replace(/;\n$/, ""));
    check("GET /data.js 动态载荷 3 周", r2.status === 200 && payload.weeks.length === 3);
    const r3 = await hget("/api/weeks");
    const weeks = JSON.parse(r3.text);
    check("GET /api/weeks 摘要含 top1 与分析标记", r3.status === 200 && weeks.count === 3
      && weeks.weeks[2].top1 === "alpha/demo" && weeks.weeks[2].has_analysis === true && weeks.weeks[0].has_analysis === false);
    const r4 = await hget("/api/weeks/2026-W36");
    const w36 = JSON.parse(r4.text);
    check("GET /api/weeks/:id 完整快照", r4.status === 200 && w36.repos.length === 3 && w36.week === "2026-W36");
    const r5 = await hget("/api/weeks/2026-W36/analysis");
    check("GET /api/weeks/:id/analysis 返回 markdown", r5.status === 200 && r5.text.includes("delta/new"));
    const r6 = await hget("/api/repos");
    const repos = JSON.parse(r6.text);
    check("GET /api/repos 历史摘要", r6.status === 200 && repos.count === 4
      && repos.repos.some((x) => x.full_name === "beta/tool" && x.weeks_on_chart === 3));
    const r7 = await hget("/api/repos/beta__tool");
    const h7 = JSON.parse(r7.text);
    check("GET /api/repos/:name 单仓库历史", r7.status === 200 && h7.snapshots.length === 3);
    const r8 = await hget("/api/latest");
    const latest = JSON.parse(r8.text);
    check("GET /api/latest 最近一周", r8.status === 200 && latest.week === "2026-W36");
    const r9 = await hget("/api/weeks/1999-W01");
    check("未知周 404 JSON", r9.status === 404);
    const r10 = await hget("/api/nope");
    check("未知路由 404 且列出路由表", r10.status === 404 && JSON.parse(r10.text).routes?.length > 0);
    const r11 = await hget("/api/repos/..%2F..%2Fetc");
    check("路径注入被拒（不匹配即 404）", r11.status === 404);
  } finally {
    proc.kill();
    await new Promise((r) => { proc.once("exit", r); setTimeout(r, 2000); });
  }

  // 回归测试：server.listen 必须使用配置解析后的 host（不得把 args.host=undefined 传给 listen 导致落到 ::）
  const { createConnection } = await import("node:net");
  const canConnect = (h, p) => new Promise((resolve) => {
    const sock = createConnection({ host: h, port: p });
    const done = (ok) => { sock.destroy(); resolve(ok); };
    sock.setTimeout(1500, () => done(false));
    sock.once("connect", () => done(true));
    sock.once("error", () => done(false));
  });
  const startServeBind = async (tag, cfgObj, extraArgs = []) => {
    const cfgPath = join(ROOT_WS, `serve-bind-${tag}.json`);
    const pf = join(ROOT_WS, `serve-bind-${tag}.port`);
    const outPath = join(ROOT_WS, `serve-bind-${tag}.out`);
    writeFileSync(cfgPath, JSON.stringify(cfgObj));
    rmSync(pf, { force: true });
    rmSync(outPath, { force: true });
    // 用文件句柄重定向 stdout（无管道，避免 Windows kill 子进程触发 libuv 退出断言）
    const fd = openSync(outPath, "w");
    const child = spawn(process.execPath, [join(SCRIPTS, "serve.mjs"), "--port", "0", "--portfile", pf, ...extraArgs], {
      stdio: ["ignore", fd, "ignore"],
      windowsHide: true,
      env: { ...process.env, SKILL_ENV: cfgPath },
    });
    closeSync(fd);
    const stop = async () => {
      child.kill();
      await new Promise((r) => {
        if (child.exitCode !== null) return r();
        child.once("exit", r);
        setTimeout(r, 2000);
      });
    };
    let ready;
    try {
      ready = await new Promise((resolve, reject) => {
        const t0 = Date.now();
        (function poll() {
          try {
            const p = Number(readFileSync(pf, "utf8").trim());
            const out = readFileSync(outPath, "utf8");
            const m = /^LISTENING port=(\d+) host=(\S+)/m.exec(out);
            if (Number.isInteger(p) && p > 0 && m && Number(m[1]) === p) return resolve({ port: p, host: m[2], out });
          } catch { /* 未就绪 */ }
          if (Date.now() - t0 > 10000) reject(new Error(`serve-bind-${tag} 10s 未就绪`));
          else setTimeout(poll, 80);
        })();
      });
    } catch (e) {
      await stop();
      throw e;
    }
    return { ...ready, stop };
  };
  const hgetUrl = (url) => new Promise((resolve, reject) => {
    const req = httpGet(url, { agent: false }, (res) => {
      let body = "";
      res.on("data", (c) => { body += c; });
      res.on("end", () => resolve({ status: res.statusCode, text: body }));
    });
    req.on("error", reject);
  });

  // 场景 1：不传 --host 且隔离配置未设 host → 严格绑定 127.0.0.1（而非 :: 或 0.0.0.0）
  const sDefault = await startServeBind("default", { workspace: T4 });
  try {
    check("未传 --host（隔离配置缺省 host）实际绑定地址严格为 127.0.0.1",
      sDefault.host === "127.0.0.1" && sDefault.host !== "::" && sDefault.host !== "0.0.0.0");
    const rDef = await hgetUrl(`http://127.0.0.1:${sDefault.port}/api/weeks`);
    const v6Accepted = await canConnect("::1", sDefault.port);
    check("缺省绑定仅接受 127.0.0.1 请求且拒绝 ::1（非双栈通配 ::）", rDef.status === 200 && !v6Accepted);
  } finally {
    await sDefault.stop();
  }

  // 场景 2：隔离配置显式指定 host: "::1" 且不传 --host → 按配置层绑定 ::1
  const sCfgHost = await startServeBind("cfg-host", { workspace: T4, host: "::1" });
  try {
    check("配置文件指定 host: ::1（不传 --host）实际绑定地址为 ::1", sCfgHost.host === "::1");
    const rV6 = await hgetUrl(`http://[::1]:${sCfgHost.port}/api/weeks`);
    const v4Accepted = await canConnect("127.0.0.1", sCfgHost.port);
    check("配置 host: ::1 仅在 ::1 提供服务且不在 127.0.0.1 监听", rV6.status === 200 && !v4Accepted);
  } finally {
    await sCfgHost.stop();
  }

  // 场景 3：隔离配置指定 host: "::1"，CLI 传 --host 127.0.0.1 → CLI 优先覆盖为 127.0.0.1
  const sCliHost = await startServeBind("cli-override", { workspace: T4, host: "::1" }, ["--host", "127.0.0.1"]);
  try {
    check("CLI --host 127.0.0.1 覆盖配置文件 host: ::1", sCliHost.host === "127.0.0.1");
    const rCli = await hgetUrl(`http://127.0.0.1:${sCliHost.port}/api/weeks`);
    check("CLI 覆盖绑定后 127.0.0.1 可正常响应 /api/weeks", rCli.status === 200);
  } finally {
    await sCliHost.stop();
  }
}

console.log("== T9/AC-10 配置解析链（SKILL_ENV 隔离，不依赖本机真实配置） ==");
{
  const runEnv = (script, argv, env) => {
    const r = spawnSync(process.execPath, [join(SCRIPTS, script), ...argv],
      { encoding: "utf8", windowsHide: true, env: { ...process.env, ...env } });
    return { status: r.status, out: r.stdout ?? "", err: r.stderr ?? "" };
  };
  const T9 = mkws("t9");
  const cfgFile = join(ROOT_WS, "t9-config.json");
  writeFileSync(cfgFile, JSON.stringify({ workspace: T9 }));
  const r1 = runEnv("fetch-trending.mjs",
    ["--html", join(FIXTURES, "trending-weekly.html"), "--week", "2026-W36"], { SKILL_ENV: cfgFile });
  check("SKILL_ENV 指向文件：无 --workspace 时周快照落配置目录",
    r1.status === 0 && existsSync(join(T9, "data", "weeks", "2026-W36.json")));

  const T9b = mkws("t9b");
  const r2 = runEnv("fetch-trending.mjs",
    ["--workspace", T9b, "--html", join(FIXTURES, "trending-weekly.html"), "--week", "2026-W35"],
    { SKILL_ENV: cfgFile });
  check("CLI --workspace 覆盖配置层",
    r2.status === 0 && existsSync(join(T9b, "data", "weeks", "2026-W35.json"))
    && !existsSync(join(T9, "data", "weeks", "2026-W35.json")));

  const noWsCfg = join(ROOT_WS, "t9-nows.json");
  writeFileSync(noWsCfg, JSON.stringify({ port: 9000 }));
  const r3 = runEnv("fetch-trending.mjs",
    ["--html", join(FIXTURES, "trending-weekly.html"), "--week", "2026-W36"], { SKILL_ENV: noWsCfg });
  check("配置缺 workspace → exit 1 且打配置引导，不落回当前目录",
    r3.status === 1 && r3.err.includes("配置引导") && !existsSync(join(SKILL_DIR, "data")));

  const cfgDir = join(ROOT_WS, "t9-dir");
  mkdirSync(cfgDir, { recursive: true });
  writeFileSync(join(cfgDir, "github-trending-weekly.json"), JSON.stringify({ workspace: T9 }));
  const r4 = runEnv("validate-week.mjs", ["--week", "2026-W36"], { SKILL_ENV: cfgDir });
  check("SKILL_ENV 指向目录：读 <目录>/github-trending-weekly.json",
    r4.status === 0 && r4.out.includes("PASS"));
}

console.log("== T10/AC-2 扩展 行数≥20 截断与回填元数据 ==");
{
  const html = readFileSync(join(FIXTURES, "trending-weekly.html"), "utf8");
  const wsA = mkws("t10a");
  const lastBlock = html.match(/<article class="Box-row"[\s\S]*?<\/article>/g).at(-1);
  writeFileSync(join(wsA, "21.html"), html.replace("</body>", lastBlock + "</body>"));
  const r1 = run("fetch-trending.mjs", ["--workspace", wsA, "--html", join(wsA, "21.html"), "--week", "2026-W36"]);
  check("21 块 → 取前 20，exit 0", r1.status === 0 && readWeek(wsA, "2026-W36").repos.length === 20);

  const wsB = mkws("t10b");
  const r2 = run("fetch-trending.mjs", ["--workspace", wsB, "--html", join(FIXTURES, "trending-weekly.html"), "--week", "2026-W31",
    "--source", "wayback", "--captured-at", "2026-08-02T14:11:33Z"]);
  const d2 = readWeek(wsB, "2026-W31");
  check("--source/--captured-at 回填元数据透传", r2.status === 0 && d2.source === "wayback" && d2.captured_at === "2026-08-02T14:11:33Z");

  const wsC = mkws("t10c");
  const r3 = run("fetch-trending.mjs", ["--workspace", wsC, "--html", join(FIXTURES, "trending-weekly.html"), "--week", "2026-W36", "--source", "bogus"]);
  check("--source 非法值 → exit 1", r3.status === 1 && /source/.test(r3.err));
}

await (await import('./scripts/test-redesign.mjs')).runRedesign({ check, run, mkws, fixtures: FIXTURES });

console.log("== T7/AC-8 SKILL.md 声明完整 ==");
check("SKILL.md 存在且声明 name", existsSync(join(SKILL_DIR, "SKILL.md"))
  && readFileSync(join(SKILL_DIR, "SKILL.md"), "utf8").includes("name: github-trending-weekly"));

rmSync(ROOT_WS, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
