// validate.mjs — 库结构校验（AC-001）：闭集、目录完备性、stub/quote/thread 不变式、零 HTML、索引可重建一致性
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readMd } from "./util.mjs";
import { scanPerson, renderPersonIndex, renderREADME } from "./indexrender.mjs";

const TAGS = new Set(["core_insight", "related", "noise", "unrated"]);
const STATUSES = new Set(["ok", "degraded", "fetch_failed", "fetch_abandoned"]);
const SOURCES = new Set(["pbs-orig", "pbs-orig-quote"]);
const ASSET_STATES = new Set(["ok", "missing"]);

export function validateLibrary(libRoot, { handles = null, full = true, state = null, entriesOnly = false } = {}) {
  const errors = [];
  const warn = [];
  if (!existsSync(libRoot)) return { ok: false, errors: [`库根不存在: ${libRoot}`], warn };

  // 零 HTML（裁决 D）
  walk(libRoot, (f) => {
    if (/\.html?$/i.test(f)) errors.push(`零 HTML 违规: ${f}`);
  });

  // state.json（entriesOnly：管线 [4/5] 步在 state 落盘前跑，允许暂缺，由终验兜底）
  let st = state;
  if (!entriesOnly) {
    const sf = join(libRoot, "state.json");
    if (!existsSync(sf)) errors.push("缺 state.json");
    else {
      try { st = JSON.parse(readFileSync(sf, "utf8")); } catch (e) { errors.push(`state.json 解析失败: ${e.message}`); st = null; }
      if (st && !Array.isArray(st._runs)) errors.push("state.json 缺 _runs 数组");
    }
  }

  // 人目录：handles 参数 ∪ 实际存在条目目录的一级子目录
  const dirPeople = readdirSync(libRoot).filter((d) => {
    const p = join(libRoot, d);
    if (!/^[A-Za-z0-9_]+$/.test(d) || !existsSync(p)) return false;
    try { return readdirSync(p).some((f) => /^\d{4}-\d{2}-\d{2}-\d{15,}$/.test(f) || f === "index.md"); } catch { return false; }
  });
  // handles 传参但目录不存在（如核验未过被跳过的人）→ 不参与校验
  const actualPeople = [...new Set([...(handles ?? []).filter((h) => existsSync(join(libRoot, h))), ...dirPeople])];

  for (const handle of actualPeople) {
    const pdir = join(libRoot, handle);
    if (!entriesOnly && !existsSync(join(pdir, "index.md"))) errors.push(`@${handle}: 缺 index.md`);
    for (const name of readdirSync(pdir)) {
      if (!/^\d{4}-\d{2}-\d{2}-\d{15,}$/.test(name)) continue;
      const edir = join(pdir, name);
      const rel = `${handle}/${name}`;
      // tweet.md 必在
      const tweetMd = join(edir, "tweet.md");
      if (!existsSync(tweetMd)) { errors.push(`${rel}: 缺 tweet.md`); continue; }
      if (!existsSync(join(edir, "tweet-api.json"))) errors.push(`${rel}: 缺 tweet-api.json`);
      if (!existsSync(join(edir, "assets")) && !existsSync(join(edir, "assets", ".keep"))) {
        // assets 目录必须存在（空条目也建）
        errors.push(`${rel}: 缺 assets/ 目录`);
      }
      // tweet.md 与 tweet-N.md 全量 frontmatter 校验
      const mdFiles = ["tweet.md", ...readdirSync(edir).filter((f) => /^tweet-\d+\.md$/.test(f))];
      let mainFm = null;
      for (const mf of mdFiles) {
        const path = join(edir, mf);
        let fm;
        try { fm = readMd(path).fm; } catch (e) { errors.push(`${rel}/${mf}: frontmatter 解析失败 ${e.message}`); continue; }
        if (fm.tweet_id === undefined || fm.handle === undefined) errors.push(`${rel}/${mf}: 前置字段不齐`);
        if (!TAGS.has(fm.tag)) errors.push(`${rel}/${mf}: tag 越闭集 ${fm.tag}`);
        if (!STATUSES.has(fm.status)) errors.push(`${rel}/${mf}: status 越闭集 ${fm.status}`);
        if (fm.status === "fetch_failed" || fm.status === "fetch_abandoned") {
          if (typeof fm.fetch_failed_retries !== "number") errors.push(`${rel}/${mf}: stub 缺 fetch_failed_retries`);
          if (fm.engagement !== null) errors.push(`${rel}/${mf}: stub engagement 必须 null`);
          if (!Array.isArray(fm.assets) || fm.assets.length !== 0) errors.push(`${rel}/${mf}: stub assets 必须空数组`);
        } else if (typeof fm.fetch_failed_retries === "number") {
          errors.push(`${rel}/${mf}: 正常条目不应有 fetch_failed_retries`);
        }
        if (!Array.isArray(fm.assets)) errors.push(`${rel}/${mf}: assets 必须数组`);
        else for (const a of fm.assets) {
          if (!SOURCES.has(a.source)) errors.push(`${rel}/${mf}: asset source 越闭集 ${a.source}`);
          if (!ASSET_STATES.has(a.state)) errors.push(`${rel}/${mf}: asset state 越闭集 ${a.state}`);
          if (a.state === "ok" && !existsSync(join(edir, a.file))) errors.push(`${rel}/${mf}: asset 标 ok 但文件缺失 ${a.file}`);
        }
        if (mf === "tweet.md") mainFm = fm;
      }
      // quote.md
      if (mainFm && mainFm.quote_of) {
        const q = join(edir, "quote.md");
        if (!existsSync(q)) errors.push(`${rel}: quote_of=${mainFm.quote_of} 但缺 quote.md`);
        else {
          let qfm;
          try { qfm = readMd(q).fm; } catch (e) { errors.push(`${rel}/quote.md: frontmatter 解析失败 ${e.message}`); }
          if (qfm) {
            if (String(qfm.tweet_id) !== String(mainFm.quote_of)) errors.push(`${rel}: quote.md tweet_id 与主推 quote_of 不一致`);
            if (qfm.archived_via !== "quote-recursion") errors.push(`${rel}: quote.md 缺 archived_via: quote-recursion`);
            for (const a of qfm.assets || []) if (a.source !== "pbs-orig-quote") errors.push(`${rel}/quote.md: quote asset source 必须 pbs-orig-quote`);
            if (!TAGS.has(qfm.tag)) errors.push(`${rel}/quote.md: tag 越闭集 ${qfm.tag}`);
          }
        }
      }
      // 目录名与 tweet_id 一致
      if (mainFm && !name.endsWith(`-${mainFm.tweet_id}`) && mainFm.tweet_id !== undefined) {
        errors.push(`${rel}: 目录名 id 与 tweet.md tweet_id(${mainFm.tweet_id}) 不一致`);
      }
    }
  }

  if (full && !entriesOnly) {
    // 索引可重建一致（字节级）——幂等不变形的强校验
    for (const handle of actualPeople) {
      if (!existsSync(join(libRoot, handle, "index.md"))) continue; // 缺失已在上方报错
      const entries = scanPerson(libRoot, handle);
      const expected = renderPersonIndex(handle, entries);
      const onDisk = readFileSync(join(libRoot, handle, "index.md"), "utf8");
      if (expected !== onDisk) errors.push(`@${handle}: index.md 与确定性重建不一致（需重跑 index 步）`);
    }
    if (existsSync(join(libRoot, "README.md")) && st) {
      const lastRun = (st._runs || []).slice(-1)[0] || null;
      const expected = renderREADME(handles?.length ? handles : actualPeople, libRoot, st, lastRun);
      const onDisk = readFileSync(join(libRoot, "README.md"), "utf8");
      if (expected !== onDisk) errors.push("README.md 与确定性重建不一致（需重跑 index 步）");
    }
    // state 一致性：条目目录的主推 id 应在对应人的 archived_ids
    if (st && !entriesOnly) {
      for (const handle of actualPeople) {
        const ids = st[handle]?.archived_ids || [];
        for (const name of readdirSync(join(libRoot, handle))) {
          if (!/^\d{4}-\d{2}-\d{2}-\d{15,}$/.test(name)) continue;
          const id = name.split("-").slice(3).join("-");
          const m = readMd(join(libRoot, handle, name, "tweet.md")).fm;
          if (m.status !== "fetch_failed" && m.status !== "fetch_abandoned" && !ids.includes(String(m.tweet_id))) {
            errors.push(`${handle}/${name}: 正常条目 tweet_id 不在该人 archived_ids`);
          }
        }
      }
    }
  }
  return { ok: errors.length === 0, errors, warn };
}

function walk(dir, fn) {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    let st;
    try { st = readdirSync(p); } catch { fn(p); continue; } // 不是目录 → 文件
    walk(p, fn);
  }
}
