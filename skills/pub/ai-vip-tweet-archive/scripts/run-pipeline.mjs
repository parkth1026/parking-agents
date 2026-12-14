#!/usr/bin/env node
// run-pipeline.mjs — 每期一次：发现 → 去重 → 归档（quote 递归/stub/熔断/thread 上溯）→ 校验 → 索引
// 退出码：0 完成（含 0 新） / 3 熔断（fxtwitter 连续 ≥3 条失败，部分成果保留） / 4 结构校验失败 / 2 前置失败（零落盘）
// LLM 不进数据路径：本脚本产出 tag:unrated 条目 + tagwork 清单；打标与中文心理由 agent 走 scripts/tag.mjs 完成。
import { existsSync, mkdirSync, readdirSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs, loadConfig, configGuidance } from "./lib/config.mjs";
import { createTransport } from "./lib/transport.mjs";
import { fetchTweet, fetchUser, verifyPerson, tweetCreatedISO } from "./lib/fx.mjs";
import { discoverPerson, loadGuestManual } from "./lib/discover.mjs";
import { renderTweetMd, renderStubMd, renderQuoteMd, entryDirName, sectionReplace } from "./lib/render.mjs";
import { downloadPhoto } from "./lib/media.mjs";
import { loadState, saveState, upsertRun, addArchived, runDates } from "./lib/state.mjs";
import { rebuildPersonIndex, rebuildREADME } from "./lib/indexrender.mjs";
import { validateLibrary } from "./lib/validate.mjs";
import { writeTweetFiles } from "./lib/archive.mjs";
import { canonicalJSON, localISO, writeIfChanged, sleep, readMd } from "./lib/util.mjs";

const args = parseArgs(process.argv.slice(2));
const cfg = loadConfig(args);

const LIB = cfg.library_root;
const RUN_DATE = typeof args.date === "string" ? args.date : localISO().slice(0, 10);
const NOW = typeof args.now === "string" ? args.now : localISO();
const ONLY = typeof args.only === "string" ? args.only.split(",").map((s) => s.trim().toLowerCase()) : null;
const transport = createTransport(typeof args.transport === "string" ? args.transport : "live", {
  timeoutMs: cfg.http?.timeout_ms || 25000,
});
const ctx = { transport, cfg, now: NOW };
const log = (step, msg) => console.log(`[${step}] ${msg}`);

// ---------- 前置失败（零落盘）：config 缺失 / 名单空 ----------
if (!Array.isArray(cfg.people) || cfg.people.length === 0 || !cfg.people.every((p) => p.handle && p.display_name)) {
  console.error("前置失败：people 名单缺失或不完整。\n" + configGuidance(cfg));
  process.exit(2);
}
let people = cfg.people;
if (ONLY) people = people.filter((p) => ONLY.includes(p.handle.toLowerCase()));
if (people.length === 0) { console.error(`前置失败：--only 过滤后名单为空（${args.only}）`); process.exit(2); }
const HANDLES = people.map((p) => p.handle);

mkdirSync(LIB, { recursive: true });
const runsDir = join(LIB, "runs");
mkdirSync(runsDir, { recursive: true });
const state = loadState(LIB);
const isSameDayRerun = runDates(state).has(RUN_DATE);

// ---------- 小工具 ----------
class CircuitBreak extends Error {}
const snowflakeDate = (id) => { try { return new Date(Number(BigInt(id) >> 22n) + 1288834974657); } catch { return null; } };
const rmrf = (p) => rmSync(p, { recursive: true, force: true });
const daysBetween = (aISO, bDate) => (aISO ? Math.round((bDate.getTime() - new Date(aISO).getTime()) / 86400000) : null);
const runDateObj = new Date(`${RUN_DATE}T12:00:00Z`);
const minusDays = (d) => new Date(runDateObj.getTime() - d * 86400000);

// ---------- 熔断计数：仅网络层失败（network_error / 429 / 5xx）计入；ok 与 404 都证明服务活着 ----------
let fxFailStreak = 0;
function noteFxOutcome(kind) {
  if (kind === "network_error" || kind === "http_error") fxFailStreak++; else fxFailStreak = 0;
  return fxFailStreak >= 3;
}

const summary = {
  date: RUN_DATE, new: 0, skipped: 0, failed: 0, exit: 0,
  no_new: [], not_found_warning: [], verify_failed: [], breakpoint: null, per_person: [],
};
const tagwork = [];
const guestManual = loadGuestManual(runsDir, RUN_DATE);

// ============================ [1/5] discover + 名单核验 ============================
log("1/5 discover", `名单：${HANDLES.join(", ")}`);
const work = [];
for (const person of people) {
  const userRes = await fetchUser(transport, person.handle);
  const verify = verifyPerson(userRes, person.display_name, cfg.verify?.min_followers ?? 10000);
  if (!verify.ok) {
    log("1/5 discover", `@${person.handle} 名单核验未过 → 整期跳过：${verify.reason}`);
    summary.verify_failed.push({ handle: person.handle, reason: verify.reason });
    continue;
  }
  const st = state[person.handle];
  const windowStart = st?.updated_at
    ? minusDays(cfg.incremental_grace_days ?? 14).toISOString()
    : minusDays(cfg.first_run_window_days ?? 30).toISOString();
  const discovery = await discoverPerson(cfg, transport, person, { runsDir, date: RUN_DATE, windowStartISO: windowStart, guestManual });
  const archived = new Set(st?.archived_ids || []);
  work.push({ person, verify, discovery, windowStart, archived });
  const viaSrc = [...new Set(discovery.found.map((c) => c.via))];
  log("1/5 discover", `@${person.handle} 核验过（followers ${verify.followers.toLocaleString()}）；候选 ${discovery.found.length}${viaSrc.length ? `（${viaSrc.join("/")}）` : ""}`);
  await sleep(cfg.http?.tweet_delay_ms ?? 300);
}

// ============================ [2/5] dedup（archived_ids 集合 + 窗口 + 保险丝） ============================
log("2/5 dedup", state.__empty ? "state 不存在：首期回看窗口内全收（单期保险丝 30/人）" : "archived_ids 集合去重，新 id 全收（无常态 cap）");
for (const w of work) {
  const kept = [], skippedIds = [], outOfWindow = [], fused = [];
  const existingIds = new Set();
  const pdir = join(LIB, w.person.handle);
  if (existsSync(pdir)) for (const name of readdirSync(pdir)) {
    const m = name.match(/^\d{4}-\d{2}-\d{2}-(\d{15,})$/);
    if (m) existingIds.add(m[1]);
  }
  for (const c of w.discovery.found) {
    if (w.archived.has(c.id)) { skippedIds.push(c.id); log("2/5 dedup", `skip archived ${c.id}`); continue; }
    if (existingIds.has(c.id)) { skippedIds.push(c.id); log("2/5 dedup", `skip existing-stub ${c.id}（已有条目目录，重试走 stub 通道）`); continue; }
    const ts = snowflakeDate(c.id)?.toISOString();
    if (ts && ts < w.windowStart) { outOfWindow.push({ ...c, created_at: ts }); continue; }
    kept.push({ ...c, created_at_approx: ts });
  }
  kept.sort((a, b) => (BigInt(b.id) > BigInt(a.id) ? 1 : -1));
  const fuse = cfg.per_run_fuse ?? 30;
  const keptFinal = kept.slice(0, fuse);
  fused.push(...kept.slice(fuse).map((c) => ({ id: c.id, via: c.via })));
  if (fused.length) log("2/5 dedup", `@${w.person.handle} 保险丝：kept ${fuse}，${fused.length} 条候选记 runs 下期收`);
  summary.skipped += skippedIds.length;
  w.kept = keptFinal; w.skippedIds = skippedIds; w.outOfWindow = outOfWindow; w.fused = fused;
  const disposition = (c) => w.archived.has(c.id) ? "deduped"
    : outOfWindow.some((o) => o.id === c.id) ? "out_of_window"
    : fused.some((f) => f.id === c.id) ? "fused" : "kept";
  writeIfChanged(join(runsDir, `${RUN_DATE}-${w.person.handle}-candidates.json`), canonicalJSON({
    handle: w.person.handle,
    via: w.discovery.via,
    window_start: w.windowStart,
    found: w.discovery.found.map((c) => ({ ...c, created_at_approx: snowflakeDate(c.id)?.toISOString() ?? null, disposition: disposition(c) })),
  }));
}

// ============================ [3/5] archive ============================
log("3/5 archive", "抓取 + 素材 + quote 递归 + stub");

// thread 上溯：replying_to_status 沿链找链头；链上出现他人/已归档/抓取失败即止
async function resolveThread(person, tweet, raws) {
  const chain = [tweet];
  const seen = new Set([String(tweet.id)]);
  let cur = tweet;
  for (let hop = 0; hop < 20; hop++) {
    const parent = cur.replying_to_status ?? cur.replying_to?.id ?? null;
    if (!parent) break;
    const pid = String(parent);
    if (seen.has(pid)) break;
    seen.add(pid);
    if ((state[person.handle]?.archived_ids || []).includes(pid)) break; // 链头已在库：候选为既有 thread 后续
    const r = await fetchTweet(transport, person.handle, pid);
    if (noteFxOutcome(r.kind)) throw new CircuitBreak(`thread 上溯 ${pid}（fxtwitter 连续 ${fxFailStreak} 条失败）`);
    if (r.kind !== "ok") break;
    if (String(r.tweet.author?.screen_name || "").toLowerCase() !== person.handle.toLowerCase()) break; // 回复他人：按普通条目
    raws.push(r.raw);
    chain.unshift(r.tweet);
    cur = r.tweet;
  }
  return chain;
}

function writeStub(person, id, url, retries, raw, kind = "not_found") {
  const iso = snowflakeDate(id)?.toISOString() ?? `${RUN_DATE}T00:00:00.000Z`;
  const dir = join(LIB, person.handle, entryDirName(iso, id));
  mkdirSync(join(dir, "assets"), { recursive: true });
  writeFileSync(join(dir, "tweet-api.json"), canonicalJSON(raw ?? { code: 0, message: `fetch_error: ${kind}`, tweet: null, fetched_at: NOW }));
  writeFileSync(join(dir, "tweet.md"), renderStubMd({ id, handle: person.handle, archivedAt: NOW, retries, tweetUrl: url }));
  return dir;
}

// stub 重试（每新日期一次）+ missing 素材重试（累计 3 期后停试）
async function retryPersonFailures(person) {
  const handle = person.handle;
  const pdir = join(LIB, handle);
  if (!existsSync(pdir)) return;
  const retryLog = { stub: [], assets: [] };
  for (const name of readdirSync(pdir)) {
    if (!/^\d{4}-\d{2}-\d{2}-\d{15,}$/.test(name)) continue;
    const edir = join(pdir, name);
    const tm = join(edir, "tweet.md");
    if (!existsSync(tm)) continue;
    let fm; try { fm = readMd(tm).fm; } catch { continue; }
    if (fm.status === "fetch_failed") {
      if (fm.archived_at === NOW) continue; // 本期刚落的 stub：下期才重试
      const r = await fetchTweet(transport, handle, String(fm.tweet_id));
      if (noteFxOutcome(r.kind)) throw new CircuitBreak(`stub 重试 ${fm.tweet_id}（fxtwitter 连续 ${fxFailStreak} 条失败）`);
      const retries = (fm.fetch_failed_retries ?? 0) + 1;
      const max = cfg.retry_limits?.fetch_failed_max ?? 3;
      if (r.kind === "ok" && String(r.tweet.author?.screen_name || "").toLowerCase() === handle.toLowerCase()) {
        const iso = tweetCreatedISO(r.tweet) ?? snowflakeDate(String(r.tweet.id)).toISOString();
        const newDir = join(LIB, handle, entryDirName(iso, String(r.tweet.id)));
        await writeTweetFiles(ctx, person, r.tweet, r.raw, newDir, "tweet.md");
        if (newDir !== edir) rmrf(edir);
        addArchived(state, handle, [String(r.tweet.id)], NOW);
        log("3/5 archive", `@${handle} stub 补全为正常条目 ${fm.tweet_id}`);
      } else if (retries >= max) {
        writeFileSync(tm, renderStubMd({ id: String(fm.tweet_id), handle, archivedAt: NOW, status: "fetch_abandoned", retries, tweetUrl: fm.tweet_url }));
        log("3/5 archive", `@${handle} stub 终态 fetch_abandoned ${fm.tweet_id}（retries ${retries}/${max}）`);
      } else {
        writeFileSync(tm, renderStubMd({ id: String(fm.tweet_id), handle, archivedAt: NOW, retries, tweetUrl: fm.tweet_url }));
        log("3/5 archive", `@${handle} stub 重试仍失败 ${fm.tweet_id}（retries ${retries}/${max}）`);
      }
      retryLog.stub.push(String(fm.tweet_id));
    } else if (fm.status === "degraded" && Array.isArray(fm.assets) && fm.assets.some((a) => a.state === "missing")) {
      if (fm.archived_at === NOW) continue; // 本期刚落盘：下期才重试
      if (countAssetRetryDates(runsDir, String(fm.tweet_id), RUN_DATE) >= (cfg.retry_limits?.asset_missing_max ?? 3)) continue; // 停试：missing 冻结
      let raw; try { raw = JSON.parse(readFileSync(join(edir, "tweet-api.json"), "utf8")); } catch { continue; }
      const t = raw?.tweet;
      if (!t) continue;
      const assets = [];
      let status = "ok";
      const baseOf = (url) => `assets/${String(url).split("/media/")[1]?.split("?")[0]}`;
      const redl = async (url, source) => {
        const existing = fm.assets.find((a) => a.file === baseOf(url) && a.state === "ok");
        if (existing) { assets.push({ file: existing.file, source, state: "ok" }); return; }
        const r = await downloadPhoto(transport, url, edir);
        assets.push({ file: r.file, source, state: r.ok ? "ok" : "missing" });
        if (!r.ok) status = "degraded";
      };
      for (const ph of t.media?.photos || []) await redl(ph.url, "pbs-orig");
      for (const ph of t.quote?.media?.photos || []) await redl(ph.url, "pbs-orig-quote");
      // 全量重渲染（素材段随 asset state 更新），已打标的中文心得按节保留
      const prevBody = readMd(tm).body;
      const fresh = renderTweetMd({
        tweet: t, handle, archivedAt: fm.archived_at, tag: fm.tag, status,
        assets: assets.map(({ file, source, state }) => ({ file, source, state })),
      });
      const cut = fresh.indexOf("---\n\n# @");
      let fmText = fresh.slice(0, cut + 4);
      let bodyText = fresh.slice(cut + 5);
      const kept = prevBody.match(/## 中文心得\n\n([\s\S]*?)(?=\n## |$)/);
      if (kept && fm.tag !== "unrated") bodyText = sectionReplace(bodyText, "## 中文心得", kept[1].trim());
      writeFileSync(tm, fmText + bodyText);
      const qm = join(edir, "quote.md");
      if (existsSync(qm) && t.quote?.id) {
        const qPrev = readMd(qm);
        writeFileSync(qm, renderQuoteMd({
          quote: t.quote, archivedAt: fm.archived_at, tag: fm.tag, status,
          assets: assets.filter((a) => a.source === "pbs-orig-quote").map(({ file, source, state }) => ({ file, source, state })),
        }));
      }
      if (status === "ok") log("3/5 archive", `@${handle} missing 素材全部补齐 ${fm.tweet_id}`);
      retryLog.assets.push(String(fm.tweet_id));
    }
  }
  if (retryLog.stub.length || retryLog.assets.length) {
    const f = join(runsDir, `${RUN_DATE}-retries.json`);
    const prior = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : { date: RUN_DATE, stub: [], assets: [] };
    writeFileSync(f, canonicalJSON({ date: RUN_DATE, stub: [...new Set([...prior.stub, ...retryLog.stub])], assets: [...new Set([...prior.assets, ...retryLog.assets])] }));
  }
}
function countAssetRetryDates(id, today) {
  let n = 0;
  for (const f of readdirSync(runsDir)) {
    const m = f.match(/^(\d{4}-\d{2}-\d{2})-retries\.json$/);
    if (!m || m[1] >= today) continue;
    try { const j = JSON.parse(readFileSync(join(runsDir, f), "utf8")); if ((j.assets || []).includes(id)) n++; } catch {}
  }
  return n;
}


let brokeAt = null;
const completedPersons = new Set();
try {
  for (const w of work) {
    const person = w.person;
    const newIds = [];
    let newEntryDirs = 0;
    for (const c of w.kept) {
      const r = await fetchTweet(transport, person.handle, c.id);
      if (noteFxOutcome(r.kind)) throw new CircuitBreak(`@${person.handle} ${c.id}（fxtwitter 连续 ${fxFailStreak} 条失败）`);
      if (r.kind !== "ok") {
        writeStub(person, c.id, c.url, 1, r.raw ?? null, r.kind === "not_found" ? "not_found" : `http_${r.status ?? r.kind}`);
        summary.failed++;
        log("3/5 archive", `@${person.handle} ${c.id} ${r.kind}${r.status ? " " + r.status : ""} → stub（fetch_failed_retries 1）`);
        await sleep(cfg.http?.tweet_delay_ms ?? 300);
        continue;
      }
      const t = r.tweet;
      if (String(t.author?.screen_name || "").toLowerCase() !== person.handle.toLowerCase()) {
        log("3/5 archive", `skip not-author ${c.id}（实际作者 @${t.author?.screen_name}，via ${c.via}）`);
        continue;
      }
      if (String(t.text || "").trim() === "" && t.reposted_by) {
        log("3/5 archive", `skip pure-retweet ${c.id}`);
        continue;
      }
      const raws = [r.raw];
      const chain = await resolveThread(person, t, raws);
      const head = chain[0];
      const headISO = tweetCreatedISO(head) ?? snowflakeDate(String(head.id)).toISOString();
      const dir = join(LIB, person.handle, entryDirName(headISO, String(head.id)));
      if (!existsSync(dir)) {
        for (let i = 0; i < chain.length; i++) {
          const member = chain[i];
          const raw = raws.find((x) => String(x.tweet?.id) === String(member.id)) ?? raws[0];
          await writeTweetFiles(ctx, person, member, raw, dir, i === 0 ? "tweet.md" : `tweet-${i + 1}.md`);
        }
        newEntryDirs++;
        log("3/5 archive", `@${person.handle} +${chain.length > 1 ? `thread(${chain.length})` : "1"} ${entryDirName(headISO, String(head.id))}`);
      } else {
        // 同日候选组内链重叠，或既有 thread 的新成员：追加 tweet-N.md（目录内已有 id 不重复追加）
        const existingIds = new Set();
        for (const f of readdirSync(dir)) {
          if (/^tweet(-\d+)?\.md$/.test(f)) { try { existingIds.add(String(readMd(join(dir, f)).fm.tweet_id)); } catch {} }
        }
        let n = 2;
        while (existsSync(join(dir, `tweet-${n}.md`))) n++;
        let appended = 0;
        for (const member of chain) {
          if (existingIds.has(String(member.id)) || newIds.includes(String(member.id)) || (state[person.handle]?.archived_ids || []).includes(String(member.id))) continue;
          const raw = raws.find((x) => String(x.tweet?.id) === String(member.id)) ?? raws[0];
          await writeTweetFiles(ctx, person, member, raw, dir, `tweet-${n}.md`);
          existingIds.add(String(member.id));
          n++; appended++;
        }
        if (appended) log("3/5 archive", `@${person.handle} thread 增补 +${appended} → ${entryDirName(headISO, String(head.id))}`);
      }
      for (const m of chain) newIds.push(String(m.id));
      await sleep(cfg.http?.tweet_delay_ms ?? 300);
    }
    // stub/missing 重试（每新日期一次；同日重跑不动 → 幂等）
    if (!isSameDayRerun) await retryPersonFailures(person);
    completedPersons.add(person.handle);
    if (newIds.length) addArchived(state, person.handle, newIds, NOW);
    summary.new += newEntryDirs;
    summary.per_person.push({
      handle: person.handle, new_entries: newEntryDirs, new_ids: newIds.length,
      skipped: w.skippedIds.length, out_of_window: w.outOfWindow.length, fused: w.fused.length,
    });
  }
} catch (e) {
  if (!(e instanceof CircuitBreak)) throw e;
  summary.exit = 3;
  summary.breakpoint = `熔断：${e.message}；已归档保留，索引已重建并注明断点——不要带 exit 3 续跑，等待后重跑全流程（幂等兜底）`;
  log("3/5 archive", `熔断 exit 3：${e.message}`);
}

// ============================ 两态判定（0-new：no_new vs not_found_warning） ============================
const staleDays = cfg.discovery?.guest?.stale_days ?? 14;
for (const w of work) {
  const handle = w.person.handle;
  if (!completedPersons.has(handle)) continue; // 熔断中断的人：覆盖未知，不断言两态
  const hadNew = w.kept.some((c) => (state[handle]?.archived_ids || []).includes(c.id));
  if (hadNew) continue;
  const candFile = join(runsDir, `${RUN_DATE}-${handle}-candidates.json`);
  let found = []; try { found = JSON.parse(readFileSync(candFile, "utf8")).found || []; } catch {}
  const latestOf = (prefix) => {
    let best = null;
    for (const c of found) {
      if (!String(c.via || "").startsWith(prefix)) continue;
      const d = c.created_at_approx;
      if (d && (!best || d > best)) best = d;
    }
    return best;
  };
  const guestLatest = latestOf("guest");
  const archiveLatest = latestOf("archive-site");
  const exaLatest = w.discovery?.via?.exa?.latest_published || null;
  const lagOf = (iso) => (iso ? daysBetween(iso.slice(0, 10), runDateObj) : null);
  const lags = [lagOf(guestLatest), lagOf(archiveLatest), lagOf(exaLatest)];
  const withData = [guestLatest, archiveLatest, exaLatest].filter(Boolean).length;
  const anyStale = lags.some((l) => l !== null && l > staleDays);
  if (anyStale && withData >= 1) {
    summary.not_found_warning.push(handle);
    log("判定", `@${handle} not_found_warning：guest 最新可见 ${guestLatest?.slice(0, 10) ?? "无"}（落后 ${lagOf(guestLatest) ?? "?"} 天 > ${staleDays}）；archive ${archiveLatest?.slice(0, 10) ?? "无"}；exa ${exaLatest?.slice(0, 10) ?? "无"}——没发现≠没发`);
  } else if (withData === 0) {
    summary.not_found_warning.push(handle);
    log("判定", `@${handle} not_found_warning：全部信源无数据`);
  } else {
    summary.no_new.push(handle);
  }
}

// ============================ [4/5] validate（结构校验，不带索引一致性——索引尚未重建） ============================
log("4/5 validate", "结构校验");
const v1 = validateLibrary(LIB, { handles: HANDLES, full: false, entriesOnly: true });
if (!v1.ok) {
  console.error("校验失败（不写坏数据，exit 4）：\n" + v1.errors.map((e) => "  - " + e).join("\n"));
  summary.exit = 4;
  finish(4);
}

// ============================ [5/5] index ============================
const verifiedHandles = work.map((w) => w.person.handle);
log("5/5 index", `重建 index.md + README.md（${verifiedHandles.length}/${HANDLES.length} 人核验过）`);
for (const h of verifiedHandles) {
  mkdirSync(join(LIB, h), { recursive: true });
  rebuildPersonIndex(LIB, h);
}
for (const h of HANDLES) {
  if (!existsSync(join(LIB, h))) continue; // 核验未过被跳过的人无目录
  for (const name of readdirSync(join(LIB, h))) {
    if (!/^\d{4}-\d{2}-\d{2}-\d{15,}$/.test(name)) continue;
    try {
      const fm = readMd(join(LIB, h, name, "tweet.md")).fm;
      if (fm.tag === "unrated" && (fm.status === "ok" || fm.status === "degraded")) {
        tagwork.push({ handle: h, tweet_id: String(fm.tweet_id), dir: `${h}/${name}` });
      }
    } catch {}
  }
}
writeIfChanged(join(runsDir, `${RUN_DATE}-tagwork.json`), canonicalJSON({ date: RUN_DATE, unrated: tagwork }));

// state：内容变了才写（幂等 byte-stable）；_runs 同日 upsert；同日重跑且零变化则完全不写
const runRecord = {
  date: RUN_DATE, new: summary.new, skipped: summary.skipped, failed: summary.failed,
  exit: summary.exit || 0,
  no_new: summary.no_new, not_found_warning: summary.not_found_warning,
  verify_failed: summary.verify_failed, breakpoint: summary.breakpoint,
};
if (!isSameDayRerun || summary.new > 0 || summary.failed > 0 || summary.verify_failed.length > 0) {
  upsertRun(state, runRecord);
}
saveState(LIB, state, cfg.people.map((p) => p.handle));
rebuildREADME(LIB, cfg.people.map((p) => p.handle), state, (state._runs || []).slice(-1)[0] || null);

// 终验：含索引一致性 + state 一致性
const v2 = validateLibrary(LIB, { handles: HANDLES, full: true, state: state.__empty ? { _runs: state._runs || [] } : state });
if (!v2.ok) {
  console.error("终验失败（exit 4）：\n" + v2.errors.map((e) => "  - " + e).join("\n"));
  finish(4);
}
finish(summary.exit || 0);

function finish(code) {
  const tags = tagwork.length ? `；unrated ${tagwork.length} 条待打标（runs/${RUN_DATE}-tagwork.json → scripts/tag.mjs）` : "";
  console.log(`\nexit ${code} · 本期 +${summary.new} 新条目 · skip ${summary.skipped} · 失败 ${summary.failed}${tags}`);
  if (summary.no_new.length) console.log(`  no_new（判定没发）: ${summary.no_new.join(", ")}`);
  if (summary.not_found_warning.length) console.log(`  not_found_warning（判定没发现，需人工补捞）: ${summary.not_found_warning.join(", ")}`);
  if (summary.verify_failed.length) console.log(`  名单核验未过: ${summary.verify_failed.map((v3) => `@${v3.handle}（${v3.reason}）`).join("；")}`);
  if (summary.breakpoint) console.log(`  ${summary.breakpoint}`);
  process.exit(code);
}
