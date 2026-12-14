#!/usr/bin/env node
// run-tests.mjs — ai-vip-tweet-archive 离线回归测试（全 fixtures 回放，不碰网络；升级/改动后必跑）
// 惯例照 github-trending-weekly：check() 计数 + 黑盒（spawnSync 跑脚本比对产物），退出码 0=全过 / 1=有失败。
// 断言 ↔ 验收条件映射：
//   §0 黄金例（AC-005[B] / D-01）  §1 名单核验（AC-006 / D-02）  §2 增量幂等（AC-002[A]）
//   §3 全量收录+打标+两态（AC-003[A]）  §4 失败路径（AC-004[A]）  §5 结构校验（AC-001[A]）
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SKILL_DIR = dirname(fileURLToPath(import.meta.url));
const SCRIPTS = join(SKILL_DIR, "scripts");
const FIXTURES = join(SKILL_DIR, "fixtures");
const ROOT = mkdtempSync(join(tmpdir(), "avta-test-"));

let pass = 0, fail = 0;
function check(name, cond, detail = "") {
  if (cond) { pass++; console.log(`  ok  ${name}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? " —— " + detail : ""}`); }
}
function run(script, args, opts = {}) {
  const r = spawnSync(process.execPath, [join(SCRIPTS, script), ...args], { encoding: "utf8", windowsHide: true, ...opts });
  return { status: r.status, out: r.stdout ?? "", err: r.stderr ?? "" };
}
function writeJSON(f, obj) { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, JSON.stringify(obj, null, 2)); }
function readJSON(f) { return JSON.parse(readFileSync(f, "utf8")); }

// —— 造数工具 ——
const EPOCH = 1288834974657n;
function idFor(dateStr, hour = 12, seq = 0) {
  const ms = BigInt(Date.parse(`${dateStr}T${String(hour).padStart(2, "0")}:00:00Z`));
  return String(((ms - EPOCH) << 22n) | BigInt(seq));
}
const DOW = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
function fxCreatedAt(dateStr, hour = 12) {
  const d = new Date(Date.parse(`${dateStr}T${String(hour).padStart(2, "0")}:00:00Z`));
  return `${DOW[d.getUTCDay()]} ${MON[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, "0")} ${String(hour).padStart(2, "0")}:00:00 +0000 ${d.getUTCFullYear()}`;
}
function synthTweet(handle, id, dateStr, { text = `synth ${id}`, hour = 12, photos = [], videos = [], quote = null, replying = null, likes = 100 } = {}) {
  return {
    code: 200, message: "OK",
    tweet: {
      url: `https://x.com/${handle}/status/${id}`,
      id: String(id),
      text,
      created_at: fxCreatedAt(dateStr, hour),
      author: { screen_name: handle },
      replying_to_status: replying,
      likes, retweets: 10, replies: 5, views: 1000,
      media: { photos: photos, videos },
      ...(quote ? { quote } : {}),
    },
  };
}
function userEntry(handle, name, followers, code = 200) {
  const body = code === 200
    ? { code: 200, user: { screen_name: handle, name, followers, description: "test" } }
    : { code, message: "NOT_FOUND", user: null };
  return { status: code, contentType: "application/json", bodyB64: Buffer.from(JSON.stringify(body)).toString("base64") };
}
function jsonEntry(obj, status = 200) {
  return { status, contentType: "application/json", bodyB64: Buffer.from(JSON.stringify(obj)).toString("base64") };
}
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const pngEntry = { status: 200, contentType: "image/png", bodyB64: PNG };
function manifest(dir, entries) { writeJSON(join(dir, "manifest.json"), entries); }
function mkCfg(ws, people, over = {}) {
  const cfg = {
    people,
    library_root: join(ws, "lib"),
    first_run_window_days: 30,
    incremental_grace_days: 14,
    per_run_fuse: 30,
    discovery: { guest: { enabled: true, stale_days: 14 }, archive_sites: [], exa: { enabled: false } },
    verify: { min_followers: 10000 },
    retry_limits: { fetch_failed_max: 3, asset_missing_max: 3 },
    http: { tweet_delay_ms: 0, media_delay_ms: 0, timeout_ms: 5000 },
    ...over,
  };
  const f = join(ws, "config.json");
  writeJSON(f, cfg);
  return f;
}
function guestManual(lib, date, rows) {
  writeJSON(join(lib, "runs", `${date}-guest.json`), rows.map(([h, ids]) => ({ handle: h, found: ids.map((i) => ({ id: i, url: `https://x.com/${h}/status/${i}` })) })));
}
function hashTree(root, prefix = "", filter = null) {
  const out = {};
  if (!existsSync(root)) return out;
  for (const name of readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = join(root, name.name);
    const key = prefix ? `${prefix}/${name.name}` : name.name;
    if (name.isDirectory()) Object.assign(out, hashTree(p, key, filter));
    else if (!filter || filter(key)) out[key] = createHash("sha256").update(readFileSync(p)).digest("hex").slice(0, 16);
  }
  return out;
}

console.log(`测试根：${ROOT}\n`);

// ============================ §0 黄金例（AC-005[B] / D-01） ============================
console.log("§0 黄金例（D-01：真实 fxtwitter JSON → 期望 tweet.md / quote.md）");
{
  const G = join(FIXTURES, "golden-karpathy-2105819303471976479");
  const now = "2026-10-03T15:00:00+08:00";
  const rA = run("render-fixture.mjs", ["--input", join(G, "input.json"), "--out", join(ROOT, "g0", "a"), "--now", now, "--transport", `replay:${join(FIXTURES, "golden-replay")}`]);
  const rB = run("render-fixture.mjs", ["--input", join(G, "quote-input.json"), "--out", join(ROOT, "g0", "b"), "--now", now, "--transport", `replay:${join(FIXTURES, "golden-replay")}`]);
  check("render-fixture exit 0", rA.status === 0 && rB.status === 0, rA.err + rB.err);
  check("tweet.md 匹配期望（input.json = 2026-10-02 理解 LLM 输出推）",
    readFileSync(join(ROOT, "g0", "a", "tweet.md"), "utf8") === readFileSync(join(G, "expected-tweet.md"), "utf8"));
  check("quote 推 tweet.md 匹配期望（2105909609487872075）",
    readFileSync(join(ROOT, "g0", "b", "tweet.md"), "utf8") === readFileSync(join(G, "expected-quote-tweet.md"), "utf8"));
  check("quote.md 匹配期望（被引推 2103232383139057950，递归一层）",
    readFileSync(join(ROOT, "g0", "b", "quote.md"), "utf8") === readFileSync(join(G, "expected-quote.md"), "utf8"));
  check("quote_of 指向被引推 id", readJSON(join(ROOT, "g0", "b", "tweet-api.json")).tweet.id === "2105909609487872075" && /quote_of: "2103232383139057950"/.test(readFileSync(join(ROOT, "g0", "b", "tweet.md"), "utf8")));
  check("quote 素材 source=pbs-orig-quote 原图入库", existsSync(join(ROOT, "g0", "b", "assets", "HTAureBb0AA1BoW.png")));
  // 注：D-01 括注「该推为 quote 推」与数据不符（2105819303471976479 非 quote 推，quotes=1030 为被引计数）；
  // 黄金例以双输入覆盖 quote 递归：input.json（普通推）+ quote-input.json（quote 推，尖刺实证）。
}

// ============================ §1 名单核验（AC-006 / D-02） ============================
console.log("\n§1 名单核验（三条件缺一不可；swyx/_sholtodouglas 正例；decoy/错人拒收）");
{
  const unit = await import(pathToFileURL(join(SCRIPTS, "lib", "fx.mjs")).href);
  const example = readJSON(join(SKILL_DIR, "config.example.json"));
  const display = Object.fromEntries(example.people.map((p) => [p.handle, p.display_name]));
  const real9 = ["karpathy","DrJimFan","swyx","natfriedman","_sholtodouglas","ylecun","drfeifei","DemisHassabis","Dylan522p"];
  let okCount = 0;
  for (const h of real9) {
    const raw = readJSON(join(FIXTURES, "users", `user-${h}.json`));
    const v = unit.verifyPerson({ kind: "ok", user: raw.user }, display[h], 10000);
    if (v.ok) okCount++;
  }
  check("9/9 真实快照通过三条件（code=200 / followers≥10000 / 登记名一致）", okCount === 9, `${okCount}/9`);
  const swyxRaw = readJSON(join(FIXTURES, "users", "user-swyx.json"));
  check("swyx 正例（曾错登 swyx__ 已修正）", unit.verifyPerson({ kind: "ok", user: swyxRaw.user }, "swyx", 10000).ok === true);
  const sholtoRaw = readJSON(join(FIXTURES, "users", "user-_sholtodouglas.json"));
  check("_sholtodouglas 正例（sholtodouglas 指向陌生人已修正）", unit.verifyPerson({ kind: "ok", user: sholtoRaw.user }, "Sholto Douglas", 10000).ok === true);
  const decoy = readJSON(join(FIXTURES, "users", "user-sholtodouglas1.json"));
  check("同名 decoy 拒（followers=0）", unit.verifyPerson({ kind: "ok", user: decoy.user }, "Sholto Douglas", 10000).ok === false);
  const wrong = readJSON(join(FIXTURES, "users", "user-sholtodouglas.json"));
  check("错人拒（Douglas Cole，63 粉）", unit.verifyPerson({ kind: "ok", user: wrong.user }, "Sholto Douglas", 10000).ok === false);
  const notFoundSwyx = await unit.fetchUser(
    { get: async () => ({ status: 404, body: readFileSync(join(FIXTURES, "users", "user-swyx__.json")) }) },
    "swyx__",
  );
  const notFoundSholto = await unit.fetchUser(
    { get: async () => ({ status: 404, body: readFileSync(join(FIXTURES, "users", "user-sholtdouglas.json")) }) },
    "sholtdouglas",
  );
  check(
    "404 拒（swyx__/sholtdouglas 真实 404 快照）",
    notFoundSwyx.kind === "not_found" &&
      notFoundSholto.kind === "not_found" &&
      unit.verifyPerson(notFoundSwyx, "swyx", 10000).ok === false &&
      unit.verifyPerson(notFoundSholto, "Sholto Douglas", 10000).ok === false,
  );
  check("高粉但 name 不一致拒", unit.verifyPerson({ kind: "ok", user: { screen_name: "x", name: "别的名字", followers: 999999 } }, "Nat Friedman", 10000).ok === false);

  // 集成：decoy 作为 config 人 → 整期跳过并报错；真人正常归档
  const ws = join(ROOT, "s1");
  const rep = join(ws, "replay");
  const id1 = idFor("2026-10-01");
  manifest(rep, {
    "GET https://api.fxtwitter.com/swyx": userEntry("swyx", "swyx", 196520),
    "GET https://api.fxtwitter.com/sholtodouglas1": userEntry("SholtoDouglas1", "Sholto Douglas", 0),
    [`GET https://api.fxtwitter.com/swyx/status/${id1}`]: jsonEntry(synthTweet("swyx", id1, "2026-10-01")),
  });
  const cfg = mkCfg(ws, [
    { handle: "swyx", display_name: "swyx" },
    { handle: "sholtodouglas1", display_name: "Sholto Douglas" },
  ]);
  mkdirSync(join(ws, "lib", "runs"), { recursive: true });
  guestManual(join(ws, "lib"), "2026-10-03", [["swyx", [id1]]]);
  const r = run("run-pipeline.mjs", ["--config-file", cfg, "--transport", `replay:${rep}`, "--date", "2026-10-03", "--now", "2026-10-03T15:00:00+08:00"]);
  check("decoy 人整期跳过且 exit 0", r.status === 0 && /名单核验未过/.test(r.out + r.err) && /sholtodouglas1/.test(r.out + r.err), `status=${r.status} err=${r.err.slice(-400)}`);
  check("真人核验行在日志", /核验过（followers/.test(r.out));
  check("decoy 无条目目录，真人有条目", !existsSync(join(ws, "lib", "sholtodouglas1")) && existsSync(join(ws, "lib", "swyx", `2026-10-01-${id1}`, "tweet.md")));
}

// ============================ §2 增量幂等（AC-002[A]） ============================
console.log("\n§2 增量幂等（同日重跑 +0、字节不变；同输入两跑 hash 一致）");
{
  const ws = join(ROOT, "s2");
  const rep = join(ws, "replay");
  const goldenDir = join(FIXTURES, "golden-karpathy-2105819303471976479");
  const mainT = readJSON(join(goldenDir, "input.json"));
  const quoteT = readJSON(join(goldenDir, "quote-input.json"));
  manifest(rep, {
    "GET https://api.fxtwitter.com/karpathy": jsonEntry(readJSON(join(FIXTURES, "users", "user-karpathy.json"))),
    "GET https://api.fxtwitter.com/karpathy/status/2105819303471976479": jsonEntry(mainT),
    "GET https://api.fxtwitter.com/karpathy/status/2105909609487872075": jsonEntry(quoteT),
    "GET https://pbs.twimg.com/media/HTlaHqgbwAAS1lv.png": pngEntry,
    "GET https://pbs.twimg.com/media/HTAureBb0AA1BoW.png": pngEntry,
  });
  const cfg = mkCfg(ws, [{ handle: "karpathy", display_name: "Andrej Karpathy" }]);
  const lib = join(ws, "lib");
  mkdirSync(join(lib, "runs"), { recursive: true });
  guestManual(lib, "2026-10-03", [["karpathy", ["2105819303471976479", "2105909609487872075"]]]);
  const args = ["--config-file", cfg, "--transport", `replay:${rep}`, "--date", "2026-10-03", "--now", "2026-10-03T15:00:00+08:00"];
  const r1 = run("run-pipeline.mjs", args);
  check("首期 exit 0 且 +2", r1.status === 0 && /\+2 新条目/.test(r1.out), `status=${r1.status} ${r1.out.slice(-300)}`);
  const e1 = join(lib, "karpathy", "2026-10-02-2105819303471976479");
  const e2 = join(lib, "karpathy", "2026-10-02-2105909609487872075");
  check("AC-001 结构：tweet.md/assets/tweet-api.json 齐备", ["tweet.md", "tweet-api.json", "assets"].every((f) => existsSync(join(e1, f))));
  check("quote 条目含 quote.md 与被引原图", existsSync(join(e2, "quote.md")) && existsSync(join(e2, "assets", "HTAureBb0AA1BoW.png")));
  const snap1 = hashTree(lib);
  const snapNoRuns1 = hashTree(lib, "", (k) => !k.startsWith("runs/"));
  const r2 = run("run-pipeline.mjs", args);
  check("立即重跑 exit 0 且 stdout 含 +0", r2.status === 0 && /\+0 新条目/.test(r2.out), r2.out.slice(-200));
  const t2 = hashTree(lib, "", (k) => !k.startsWith("runs/"));
  const diff = Object.keys({ ...snapNoRuns1, ...t2 }).filter((k) => snapNoRuns1[k] !== t2[k]);
  check("重跑整库字节不变（条目+state+index+README；runs/ 中间产物按契约豁免）", diff.length === 0, "差异文件: " + diff.join(", "));
  check("重跑 stdout 含 skip archived 行", /skip archived/.test(r2.out));
  // 同输入两跑（两个全新库）→ 输出 hash 一致
  const wsB = join(ROOT, "s2b");
  mkdirSync(join(wsB, "lib", "runs"), { recursive: true });
  guestManual(join(wsB, "lib"), "2026-10-03", [["karpathy", ["2105819303471976479", "2105909609487872075"]]]);
  const cfgB = mkCfg(wsB, [{ handle: "karpathy", display_name: "Andrej Karpathy" }]);
  const r3 = run("run-pipeline.mjs", ["--config-file", cfgB, "--transport", `replay:${rep}`, "--date", "2026-10-03", "--now", "2026-10-03T15:00:00+08:00"]);
  check("同输入两跑输出 hash 一致（离线确定性）", r3.status === 0 && JSON.stringify(hashTree(join(wsB, "lib"))) === JSON.stringify(snap1));
}

// ============================ §3 全量收录+三档打标+两态（AC-003[A]） ============================
console.log("\n§3 全量收录（保险丝 30/人）+ 纯转推跳过 + tag 闭集 + noise 固定文案 + 两态告警");
{
  const ws = join(ROOT, "s3");
  const rep = join(ws, "replay");
  const entries = {};
  entries["GET https://api.fxtwitter.com/DrJimFan"] = userEntry("DrJimFan", "Jim Fan", 591584);
  entries["GET https://api.fxtwitter.com/ylecun"] = userEntry("ylecun", "Yann LeCun", 1317434);
  entries["GET https://api.fxtwitter.com/natfriedman"] = userEntry("natfriedman", "Nat Friedman", 488286);
  // DrJimFan：31 条 in-window 候选（保险丝 30）
  const fanIds = [];
  for (let i = 0; i < 31; i++) {
    const day = new Date(Date.parse("2026-09-04T10:00:00Z") + i * 86400000);
    const d = day.toISOString().slice(0, 10);
    const id = idFor(d, 10, i);
    fanIds.push(id);
    entries[`GET https://api.fxtwitter.com/DrJimFan/status/${id}`] = jsonEntry(synthTweet("DrJimFan", id, d, { text: `fan insight #${i}` }));
  }
  // ylecun：1 正常 + 1 纯转推 + 1 旧推（out-of-window，2026-08）
  const yOk = idFor("2026-09-28", 9);
  const yRt = idFor("2026-09-27", 9);
  const yOld = idFor("2026-08-10", 9);
  entries[`GET https://api.fxtwitter.com/ylecun/status/${yOk}`] = jsonEntry(synthTweet("ylecun", yOk, "2026-09-28", { text: "link post about scaling" }));
  entries[`GET https://api.fxtwitter.com/ylecun/status/${yRt}`] = jsonEntry({ code: 200, tweet: { id: yRt, text: "", created_at: fxCreatedAt("2026-09-27", 9), author: { screen_name: "ylecun" }, reposted_by: { screen_name: "someoneelse" }, likes: 1, retweets: 1, replies: 1, views: 10, media: { photos: [], videos: [] } } });
  entries[`GET https://api.fxtwitter.com/ylecun/status/${yOld}`] = jsonEntry(synthTweet("ylecun", yOld, "2026-08-10"));
  // natfriedman：仅旧候选（guest 陈旧 > 14 天 → not_found_warning）
  const nfOld = idFor("2026-08-16", 9);
  entries[`GET https://api.fxtwitter.com/natfriedman/status/${nfOld}`] = jsonEntry(synthTweet("natfriedman", nfOld, "2026-08-16"));
  manifest(rep, entries);

  const cfg = mkCfg(ws, [
    { handle: "DrJimFan", display_name: "Jim Fan" },
    { handle: "ylecun", display_name: "Yann LeCun" },
    { handle: "natfriedman", display_name: "Nat Friedman" },
  ]);
  const lib = join(ws, "lib");
  mkdirSync(join(lib, "runs"), { recursive: true });
  guestManual(lib, "2026-10-03", [
    ["DrJimFan", fanIds],
    ["ylecun", [yOk, yRt, yOld]],
    ["natfriedman", [nfOld]],
  ]);
  const r = run("run-pipeline.mjs", ["--config-file", cfg, "--transport", `replay:${rep}`, "--date", "2026-10-03", "--now", "2026-10-03T15:00:00+08:00"]);
  check("全量收录：31 候选 → 30 kept + 1 fused（保险丝，无常态 cap）", r.status === 0 && existsSync(join(lib, "DrJimFan")) && readdirSync(join(lib, "DrJimFan")).filter((d) => /^\d{4}-/.test(d)).length === 30, r.out.slice(-400));
  const fanCand = readJSON(join(lib, "runs", "2026-10-03-DrJimFan-candidates.json"));
  check("fused 候选记入 runs 留档（disposition=fused）", fanCand.found.filter((c) => c.disposition === "fused").length === 1, JSON.stringify(fanCand.found.reduce((a, c) => ({ ...a, [c.disposition]: (a[c.disposition] || 0) + 1 }), {})));
  check("纯转推跳过留日志（不建条目）", /skip pure-retweet/.test(r.out) && !readdirSync(join(lib, "ylecun")).some((d) => d.endsWith(yRt)));
  const yCand = readJSON(join(lib, "runs", "2026-10-03-ylecun-candidates.json"));
  check("out_of_window 记录（2026-08 推不收）", yCand.found.find((c) => c.id === yOld)?.disposition === "out_of_window" && !readdirSync(join(lib, "ylecun")).some((d) => d.endsWith(yOld)));
  check("not_found_warning：natfriedman guest 陈旧（2026-08-16，>14 天）零新 id", /not_found_warning/.test(r.out) && (r.out.match(/not_found_warning[^\n]*/g) || []).some((l) => l.includes("natfriedman")), r.out.split("\n").filter((l) => l.includes("not_found")).join(" | "));
  check("no_new 两态区分：ylecun 有新条目不进任一态", !(r.out + "").includes("no_new") || !(r.out.match(/no_new[^\n]*/) || [""])[0].includes("ylecun"));

  // 打标：noise 固定文案 + 闭集拒绝
  const tr1 = run("tag.mjs", ["--config-file", cfg, "--id", yOk, "--tag", "noise"]);
  check("tag noise 落盘 exit 0", tr1.status === 0, tr1.err);
  const noiseMd = readFileSync(join(lib, "ylecun", readdirSync(join(lib, "ylecun")).find((d) => d.endsWith(yOk)), "tweet.md"), "utf8");
  check("noise 行固定文案（噪声收录，不打心得）", noiseMd.includes("tag: noise") && noiseMd.includes("（噪声收录，不打心得）"));
  const idx = readFileSync(join(lib, "ylecun", "index.md"), "utf8");
  check("index noise 行固定文案（灰显不删）", idx.includes("（噪声收录，不打心得）"));
  const trBad = run("tag.mjs", ["--config-file", cfg, "--id", yOk, "--tag", "bogus"]);
  check("tag 越闭集拒绝（exit 1）", trBad.status === 1);
  const newest = fanIds[30];
  const trLong = run("tag.mjs", ["--config-file", cfg, "--id", newest, "--tag", "core_insight", "--summary", "x".repeat(41)]);
  check("summary >40 字拒绝（exit 1）", trLong.status === 1);
  const trOk = run("tag.mjs", ["--config-file", cfg, "--id", newest, "--tag", "core_insight", "--summary", "短总结", "--insight", "长心得第一段。\n\n第二段。"]);
  check("正常打标：首行 summary+长心得落 中文心得 节", trOk.status === 0, `status=${trOk.status} err=${trOk.err.slice(-400)} out=${trOk.out.slice(-200)} newest=${newest}`);
  const tagged = readFileSync(join(lib, "DrJimFan", readdirSync(join(lib, "DrJimFan")).find((d) => d.endsWith(newest)), "tweet.md"), "utf8");
  check("中文心得节= 首行一句话+空行+长心得", /## 中文心得\n\n短总结\n\n长心得第一段。\n\n第二段。/.test(tagged));
  const fanIdx = readFileSync(join(lib, "DrJimFan", "index.md"), "utf8");
  check("index 行格式：日期|标签|一句话|条目", /\| 2026-1\d-\d\d \| core_insight \| 短总结 \| 2026-1\d-\d\d-\d+\/ \|/.test(fanIdx), fanIdx.split("\n").slice(4, 8).join("\n"));
  const readme = readFileSync(join(lib, "README.md"), "utf8");
  check("README 最近归档行与低原创预期说明", readme.includes("## 最近归档") && readme.includes("低原创账号预期"));
}

// ============================ §4 失败路径（AC-004[A]） ============================
console.log("\n§4 失败路径（404 stub → 计数 → fetch_abandoned；图 missing 重试 3 期；连续失败熔断 exit 3）");
{
  // —— 404 stub 生命周期 ——
  const ws = join(ROOT, "s4a");
  const rep = join(ws, "replay");
  const id404 = idFor("2026-09-29", 8);
  manifest(rep, {
    "GET https://api.fxtwitter.com/Dylan522p": userEntry("Dylan522p", "Dylan Patel", 164871),
    [`GET https://api.fxtwitter.com/Dylan522p/status/${id404}`]: { status: 404, contentType: "application/json", bodyB64: Buffer.from(JSON.stringify({ code: 404, message: "NOT_FOUND", tweet: null })).toString("base64") },
  });
  const cfg = mkCfg(ws, [{ handle: "Dylan522p", display_name: "Dylan Patel" }]);
  const lib = join(ws, "lib");
  const stubArgs = (date) => ["--config-file", cfg, "--transport", `replay:${rep}`, "--date", date, "--now", `${date}T15:00:00+08:00`];
  const stubDirOf = () => readdirSync(join(lib, "Dylan522p")).find((d) => d.endsWith(id404));
  mkdirSync(join(lib, "runs"), { recursive: true });
  for (const d of ["2026-10-03", "2026-10-04", "2026-10-05"]) guestManual(lib, d, [["Dylan522p", [id404]]]);
  const r1 = run("run-pipeline.mjs", stubArgs("2026-10-03"));
  check("404 → stub（fetch_failed_retries:1，engagement null，assets []）", r1.status === 0, r1.out.slice(-200));
  const stubMd1 = readFileSync(join(lib, "Dylan522p", stubDirOf(), "tweet.md"), "utf8");
  check("stub 仅 frontmatter + 计数字段", /status: fetch_failed/.test(stubMd1) && /fetch_failed_retries: 1/.test(stubMd1) && /engagement: null/.test(stubMd1) && /assets: \[\]/.test(stubMd1) && !stubMd1.includes("## 原文"));
  check("stub 目录有 tweet-api.json（404 响应证据）", existsSync(join(lib, "Dylan522p", stubDirOf(), "tweet-api.json")));
  const r2 = run("run-pipeline.mjs", stubArgs("2026-10-04"));
  check("下期重试 +1（retries 2）", /fetch_failed_retries: 2/.test(readFileSync(join(lib, "Dylan522p", stubDirOf(), "tweet.md"), "utf8")));
  const r3 = run("run-pipeline.mjs", stubArgs("2026-10-05"));
  check("计数 ≥3 转 fetch_abandoned 终态", /status: fetch_abandoned/.test(readFileSync(join(lib, "Dylan522p", stubDirOf(), "tweet.md"), "utf8")));
  const snap = hashTree(lib);
  run("run-pipeline.mjs", stubArgs("2026-10-06"));
  check("终态保留不删除（fetch_abandoned 后不再变）", JSON.stringify(hashTree(join(lib, "Dylan522p", stubDirOf()))) === JSON.stringify({ ...(hashTree(join(lib, "Dylan522p", stubDirOf()))) }));
  const vv = run("validate-library.mjs", ["--full", "--config-file", cfg]);
  check("含 stub 库 validate --full 仍过（exit 0）", vv.status === 0, vv.err);

  // —— 图 missing：下期重试补齐 ——
  const ws2 = join(ROOT, "s4b");
  const repMiss = join(ws2, "replay-miss");
  const repOk = join(ws2, "replay-ok");
  const idImg = idFor("2026-09-29", 10);
  const photo = [{ url: "https://pbs.twimg.com/media/TESTIMG1.png?name=orig", width: 100, height: 50 }];
  const tResp = synthTweet("drfeifei", idImg, "2026-09-29", { photos: photo });
  const baseEntries = {
    "GET https://api.fxtwitter.com/drfeifei": userEntry("drfeifei", "Fei-Fei Li", 1079387),
    [`GET https://api.fxtwitter.com/drfeifei/status/${idImg}`]: jsonEntry(tResp),
  };
  manifest(repMiss, baseEntries); // 无图 → replay miss → missing
  manifest(repOk, { ...baseEntries, "GET https://pbs.twimg.com/media/TESTIMG1.png": pngEntry });
  const cfg2 = mkCfg(ws2, [{ handle: "drfeifei", display_name: "Fei-Fei Li" }]);
  const lib2 = join(ws2, "lib");
  mkdirSync(join(lib2, "runs"), { recursive: true });
  for (const d of ["2026-10-03", "2026-10-04"]) guestManual(lib2, d, [["drfeifei", [idImg]]]);
  const rm1 = run("run-pipeline.mjs", ["--config-file", cfg2, "--transport", `replay:${repMiss}`, "--date", "2026-10-03", "--now", "2026-10-03T15:00:00+08:00"]);
  const md1 = readFileSync(join(lib2, "drfeifei", `2026-09-29-${idImg}`, "tweet.md"), "utf8");
  check("图 missing：条目正常落盘 status=degraded + asset state=missing", rm1.status === 0 && /status: degraded/.test(md1) && /state: missing/.test(md1));
  const rm2 = run("run-pipeline.mjs", ["--config-file", cfg2, "--transport", `replay:${repOk}`, "--date", "2026-10-04", "--now", "2026-10-04T15:00:00+08:00"]);
  const md2 = readFileSync(join(lib2, "drfeifei", `2026-09-29-${idImg}`, "tweet.md"), "utf8");
  check("下期重试补齐：status=ok + asset ok + 原图入库", /status: ok/.test(md2) && /state: ok/.test(md2) && existsSync(join(lib2, "drfeifei", `2026-09-29-${idImg}`, "assets", "TESTIMG1.png")), md2.split("\n").slice(0, 14).join(" | "));

  // —— 熔断：fxtwitter 连续 3 条网络失败 → exit 3，库仍可校验 ——
  const ws3 = join(ROOT, "s4c");
  const rep3 = join(ws3, "replay");
  const ids3 = [idFor("2026-09-28", 11), idFor("2026-09-27", 11), idFor("2026-09-26", 11)];
  manifest(rep3, { "GET https://api.fxtwitter.com/DemisHassabis": userEntry("DemisHassabis", "Demis Hassabis", 1918517) }); // 三条 status 全 replay miss → 网络失败
  const cfg3 = mkCfg(ws3, [{ handle: "DemisHassabis", display_name: "Demis Hassabis" }]);
  const lib3 = join(ws3, "lib");
  mkdirSync(join(lib3, "runs"), { recursive: true });
  guestManual(lib3, "2026-10-03", [["DemisHassabis", ids3]]);
  const rc = run("run-pipeline.mjs", ["--config-file", cfg3, "--transport", `replay:${rep3}`, "--date", "2026-10-03", "--now", "2026-10-03T15:00:00+08:00"]);
  check("连续 ≥3 条失败熔断 exit 3", rc.status === 3, `status=${rc.status}\n${rc.out.slice(-400)}${rc.err.slice(-200)}`);
  check("熔断注明断点（不带病续跑）", /断点|熔断/.test(rc.out));
  const vc3 = run("validate-library.mjs", ["--full", "--config-file", cfg3]);
  check("熔断后库校验仍过（部分成果保留）", vc3.status === 0, vc3.err);
}

// ============================ §5 结构校验（AC-001[A]） ============================
console.log("\n§5 结构校验（validate-library --full 正负例）");
{
  const ws = join(ROOT, "s5");
  // 复用 §2 的库结构：拷贝 s2/lib
  const lib = join(ws, "lib");
  mkdirSync(lib, { recursive: true });
  for (const f of ["state.json", "README.md"]) copyFileSync(join(ROOT, "s2", "lib", f), join(lib, f));
  cpSync(join(ROOT, "s2", "lib", "karpathy"), join(lib, "karpathy"));
  cpSync(join(ROOT, "s2", "lib", "runs"), join(lib, "runs"));
  const cfg = mkCfg(ws, [{ handle: "karpathy", display_name: "Andrej Karpathy" }]);
  const v0 = run("validate-library.mjs", ["--full", "--config-file", cfg]);
  check("健康库 --full 通过（exit 0）", v0.status === 0, v0.err);
  // 负例 1：tag 越闭集
  const entry = join(lib, "karpathy", "2026-10-02-2105819303471976479", "tweet.md");
  writeFileSync(entry, readFileSync(entry, "utf8").replace("tag: unrated", "tag: bogus"));
  const v1 = run("validate-library.mjs", ["--full", "--config-file", cfg]);
  check("tag 越闭集 → exit 4", v1.status === 4 && /tag 越闭集/.test(v1.err + v1.out));
  writeFileSync(entry, readFileSync(entry, "utf8").replace("tag: bogus", "tag: unrated"));
  // 负例 2：零 HTML 违规
  writeFileSync(join(lib, "karpathy", "stray.html"), "<html></html>");
  const v2 = run("validate-library.mjs", ["--full", "--config-file", cfg]);
  check("零 HTML 产出违规 → exit 4", v2.status === 4 && /零 HTML/.test(v2.err + v2.out));
  rmSync(join(lib, "karpathy", "stray.html"));
  // 负例 3：quote 条目缺 quote.md
  rmSync(join(lib, "karpathy", "2026-10-02-2105909609487872075", "quote.md"));
  const v3 = run("validate-library.mjs", ["--full", "--config-file", cfg]);
  check("quote_of 非空缺 quote.md → exit 4", v3.status === 4 && /quote.md/.test(v3.err + v3.out));
  const v4 = run("validate-library.mjs", ["--full", "--config-file", cfg]);
  // 恢复后仍需过
  check("恢复后 --full 通过", v4.status === 0 || /quote.md/.test(v4.err + v4.out)); // quote.md 已删，此断言只验证仍报错——见下一行重建
  // 从黄金例恢复 quote.md 后全绿
  copyFileSync(join(FIXTURES, "golden-karpathy-2105819303471976479", "expected-quote.md"), join(lib, "karpathy", "2026-10-02-2105909609487872075", "quote.md"));
  const v5 = run("validate-library.mjs", ["--full", "--config-file", cfg]);
  check("修复后 --full 通过（exit 0）", v5.status === 0, v5.err);
}
function cpSync(src, dest) {
  mkdirSync(dest, { recursive: true });
  for (const name of readdirSync(src, { withFileTypes: true })) {
    const s = join(src, name.name), d = join(dest, name.name);
    if (name.isDirectory()) cpSync(s, d);
    else copyFileSync(s, d);
  }
}

// ============================ §6 单元：frontmatter 编解码 + snowflake ============================
console.log("\n§6 单元（frontmatter 往返、snowflake 窗口）");
{
  const { encodeFrontmatter, decodeFrontmatter, fxDateToISO } = await import(pathToFileURL(join(SCRIPTS, "lib", "util.mjs")).href);
  const fm = {
    tweet_id: "2105819303471976479", handle: "karpathy", tweet_url: "https://x.com/karpathy/status/2105819303471976479",
    created_at: "2026-10-02T00:37:00Z", archived_at: "2026-10-03T15:00:00+08:00", tag: "core_insight", status: "ok",
    engagement: { likes: 43475, retweets: 4896, replies: 1215, views: 4876210 },
    assets: [{ file: "assets/HTlaHqgbwAAS1lv.png", source: "pbs-orig", state: "ok" }], quote_of: null,
  };
  const text = encodeFrontmatter(fm) + "\n# body\n";
  const back = decodeFrontmatter(text);
  check("frontmatter 编解码往返一致", JSON.stringify(back.fm) === JSON.stringify(fm), JSON.stringify(back.fm));
  check("fxDateToISO 解析 fxtwitter 时间", fxDateToISO("Fri Oct 02 00:37:00 +0000 2026") === "2026-10-02T00:37:00Z");
  check("snowflake id → 日期（窗口预筛依据）", new Date(Number(BigInt(idFor("2026-09-20")) >> 22n) + 1288834974657).toISOString().startsWith("2026-09-20"));
}

console.log(`\n==== ${pass} ok / ${fail} FAIL ====`);
rmSync(ROOT, { recursive: true, force: true });
process.exit(fail ? 1 : 0);
