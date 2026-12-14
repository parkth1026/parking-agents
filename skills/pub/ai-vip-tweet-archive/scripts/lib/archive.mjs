// archive.mjs — 单条推文落盘（tweet.md / tweet-N.md / quote(.N).md / assets / tweet-api.json）
// 管线与黄金例渲染（render-fixture）共用，保证同一渲染路径。
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { renderTweetMd, renderQuoteMd } from "./render.mjs";
import { downloadPhoto } from "./media.mjs";
import { canonicalJSON, sleep } from "./util.mjs";

export async function writeTweetFiles({ transport, cfg, now }, person, tweet, raw, targetDir, fileName) {
  mkdirSync(join(targetDir, "assets"), { recursive: true });
  const assets = [];
  let status = "ok";
  const dl = async (url, source) => {
    const r = await downloadPhoto(transport, url, targetDir);
    const slot = { file: r.file, source, state: r.ok ? "ok" : "missing", width: null, height: null };
    assets.push(slot);
    if (!r.ok) status = "degraded";
    await sleep(cfg?.http?.media_delay_ms ?? 0);
    return r;
  };
  for (const ph of tweet.media?.photos || []) {
    await dl(ph.url, "pbs-orig");
    const last = assets[assets.length - 1];
    last.width = ph.width ?? null; last.height = ph.height ?? null;
  }
  // quote 递归一层：被引推文本+媒体入库（source=pbs-orig-quote）；quote 套 quote 不再往下
  let quote = null;
  if (tweet.quote && tweet.quote.id) {
    quote = tweet.quote;
    for (const ph of quote.media?.photos || []) {
      await dl(ph.url, "pbs-orig-quote");
      const last = assets[assets.length - 1];
      last.width = ph.width ?? null; last.height = ph.height ?? null;
    }
  }
  if (fileName === "tweet.md") writeFileSync(join(targetDir, "tweet-api.json"), canonicalJSON(raw));
  writeFileSync(join(targetDir, fileName), renderTweetMd({ tweet, handle: person.handle, archivedAt: now, status, assets }));
  if (quote) {
    const qName = fileName === "tweet.md" ? "quote.md" : `quote-${fileName.match(/\d+/)?.[0]}.md`;
    writeFileSync(join(targetDir, qName), renderQuoteMd({
      quote, archivedAt: now, tag: "unrated", status,
      assets: assets.filter((a) => a.source === "pbs-orig-quote"),
    }));
  }
  return { status, assets };
}
