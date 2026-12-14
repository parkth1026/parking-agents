// indexrender.mjs — 每人 index.md 与库根 README.md 的确定性重建（同输入同字节；rerun 只动 mtime 不动内容）
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readMd, writeIfChanged, canonicalJSON } from "./util.mjs";
import { insightSummaryOf, NOISE_SUMMARY, UNRATED_SUMMARY } from "./render.mjs";

const TAG_LABEL = { core_insight: "core_insight", related: "related", noise: "noise", unrated: "unrated" };

// 扫描某人的全部条目（含 thread 成员归并到主推）
export function scanPerson(libRoot, handle) {
  const dir = join(libRoot, handle);
  if (!existsSync(dir)) return [];
  const entries = [];
  for (const name of readdirSync(dir)) {
    if (!/^\d{4}-\d{2}-\d{2}-\d{15,}$/.test(name)) continue;
    const entryDir = join(dir, name);
    const tweetMd = join(entryDir, "tweet.md");
    if (!existsSync(tweetMd)) continue;
    try {
      const { fm, body } = readMd(tweetMd);
      entries.push({
        dir: name,
        handle,
        fm,
        summary: insightSummaryOf(body),
        isStub: fm.status === "fetch_failed" || fm.status === "fetch_abandoned",
      });
    } catch { /* validator 会报坏 frontmatter；索引跳过 */ }
  }
  entries.sort((a, b) => (BigInt(b.fm.tweet_id) > BigInt(a.fm.tweet_id) ? 1 : -1));
  return entries;
}

export function renderPersonIndex(handle, entries) {
  const live = entries.filter((e) => !e.isStub);
  const stub = entries.filter((e) => e.isStub);
  let out = `# @${handle} 推文归档索引\n\n`;
  out += `条目 ${entries.length}（正常 ${live.length}，stub ${stub.length}）。标签闭集 core_insight / related / noise / unrated；stub 行灰显表尾；noise 行固定文案。\n\n`;
  out += `| 日期 | 标签 | 一句话心得 | 条目 |\n| --- | --- | --- | --- |\n`;
  for (const e of live) {
    const date = e.fm.created_at ? e.fm.created_at.slice(0, 10) : "未知日期";
    const tag = TAG_LABEL[e.fm.tag] || "unrated";
    const summary = e.fm.tag === "noise" ? NOISE_SUMMARY : e.fm.tag === "unrated" || !e.summary ? UNRATED_SUMMARY : e.summary;
    out += `| ${date} | ${tag} | ${summary} | ${e.dir}/ |\n`;
  }
  for (const e of stub) {
    const date = e.dir.slice(0, 10);
    const state = e.fm.status === "fetch_abandoned" ? "已放弃（终态保留）" : `重试 ${e.fm.fetch_failed_retries ?? 1}/3`;
    out += `| *${date}* | *${e.fm.tag}* | *（抓取失败 stub，${state}）* | *${e.dir}/* |\n`;
  }
  out += `\n`;
  return out;
}

export function rebuildPersonIndex(libRoot, handle) {
  const entries = scanPerson(libRoot, handle);
  return writeIfChanged(join(libRoot, handle, "index.md"), renderPersonIndex(handle, entries));
}

export function renderREADME(handles, libRoot, state, lastRun, cfgTitle = "硅谷 AI 大佬推文心得库") {
  const all = [];
  for (const h of handles) for (const e of scanPerson(libRoot, h)) if (!e.isStub) all.push(e);
  all.sort((a, b) => (BigInt(b.fm.tweet_id) > BigInt(a.fm.tweet_id) ? 1 : -1));
  const top = all.slice(0, 30);

  let out = `# ${cfgTitle}\n\n`;
  out += `名单（config 可编辑）：${handles.map((h) => `[@${h}](${h}/index.md)`).join(" · ")}\n\n`;
  out += `## 最近归档\n\n| 日期 | 人 | 标签 | 一句话 |\n| --- | --- | --- | --- |\n`;
  for (const e of top) {
    const date = e.fm.created_at ? e.fm.created_at.slice(0, 10) : "未知日期";
    const summary = e.fm.tag === "noise" ? NOISE_SUMMARY : e.fm.tag === "unrated" || !e.summary ? UNRATED_SUMMARY : e.summary;
    out += `| ${date} | ${e.handle} | ${e.fm.tag} | ${summary} |\n`;
  }
  out += `\n`;
  if (lastRun) {
    out += `## 上期运行摘要（${lastRun.date}）\n\n`;
    out += `- 新条目 ${lastRun.new} · 跳过 ${lastRun.skipped} · 失败 ${lastRun.failed} · exit ${lastRun.exit}\n`;
    if (lastRun.no_new?.length) out += `- no_new（判定没发）: ${lastRun.no_new.join(", ")}\n`;
    if (lastRun.not_found_warning?.length) out += `- **not_found_warning（判定没发现，需人工补捞）**: ${lastRun.not_found_warning.join(", ")}\n`;
    if (lastRun.verify_failed?.length) out += `- **名单核验未过（整期跳过）**: ${lastRun.verify_failed.map((v) => `${v.handle}（${v.reason}）`).join("；")}\n`;
    if (lastRun.breakpoint) out += `- 断点：${lastRun.breakpoint}\n`;
    out += `\n`;
  }
  out += `## 运行方式\n\n`;
  out += `技能调用：说「跑一期大佬推文归档 / 更新 ai-vip-tweets」；或 \`node <skill>/scripts/run-pipeline.mjs --library <本目录>\`。同日重跑幂等（+0、字节不变）。退出码 0 成功 / 3 熔断 / 4 校验失败 / 其他 前置失败。\n\n`;
  out += `## 低原创账号预期\n\n`;
  out += `ylecun 自述不发原创推（置顶：只转发/点赞/链接），纯转推按行为 #8 跳过，常态归档量趋近 0——「每期 0 new」对这类人是预期而非故障；natfriedman 同类风险。视频推只存直链与文字（CDN 签名 URL 会过期）。\n\n`;
  out += `## 断档与补捞\n\n`;
  out += `not_found_warning = 信源覆盖缺口（没发现≠没发）：guest 页陈旧度与各信源零新 id 时亮起，长期亮起需人工抽查补捞。发现式信源为精选级本质，契约残留风险已声明。\n\n`;
  return out;
}

export function rebuildREADME(libRoot, handles, state, lastRun) {
  return writeIfChanged(join(libRoot, "README.md"), renderREADME(handles, libRoot, state, lastRun));
}
