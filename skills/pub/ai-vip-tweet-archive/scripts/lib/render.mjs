// render.mjs — tweet.md / quote.md 渲染（确定性：同输入同字节）；章节标记供 tag.mjs 与索引重建消费
import { encodeFrontmatter, isoDate } from "./util.mjs";
import { tweetCreatedISO, photoBasename } from "./fx.mjs";

export const NOISE_SUMMARY = "（噪声收录，不打心得）";
export const UNRATED_SUMMARY = "（未评级，待打标）";
export const PENDING_SECTION = "（待打标）";

export function entryDirName(createdISO, id) { return `${isoDate(createdISO)}-${id}`; }

function quoteLines(text) {
  return String(text || "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => (l.trim() === "" ? ">" : "> " + l))
    .join("\n");
}

function engagementOf(t) {
  const num = (x) => (typeof x === "number" ? x : Number.isFinite(Number(x)) ? Number(x) : null);
  const e = { likes: num(t.likes), retweets: num(t.retweets), replies: num(t.replies), views: num(t.views) };
  return Object.values(e).every((v) => v === null) ? null : e;
}

// 主推 tweet.md。assets = [{file, source, state, url?, width?, height?}]（file 相对条目目录）
export function renderTweetMd({ tweet, handle, archivedAt, tag = "unrated", status = "ok", assets = [] }) {
  const createdISO = tweetCreatedISO(tweet);
  const quote = tweet.quote && tweet.quote.id ? tweet.quote : null;
  const fm = {
    tweet_id: String(tweet.id),
    handle,
    tweet_url: tweet.url || `https://x.com/${handle}/status/${tweet.id}`,
    created_at: createdISO,
    archived_at: archivedAt,
    tag,
    status,
    engagement: engagementOf(tweet),
    assets: assets.map(({ file, source, state }) => ({ file, source, state })),
    quote_of: quote ? String(quote.id) : null,
  };
  let body = `\n# @${handle} · ${isoDate(createdISO)}\n\n`;
  body += "## 原文（逐字，来自 fxtwitter `text` 字段，t.co 已剥）\n\n" + quoteLines(tweet.text) + "\n\n";
  if (quote) {
    const qHead = String(quote.text || "").split("\n")[0].slice(0, 60);
    body += `> 注：本推为 quote tweet。被引推文 @${quote.author?.screen_name} ${isoDate(tweetCreatedISO(quote))}「${qHead}」已递归一层归档至 quote.md。\n\n`;
  }
  body += `## 中文心得\n\n${PENDING_SECTION}\n\n`;
  body += renderAssetSection(tweet, assets, archivedAt);
  return encodeFrontmatter(fm) + body;
}

export function renderStubMd({ id, handle, archivedAt, status = "fetch_failed", retries = 1, tweetUrl = null }) {
  const fm = {
    tweet_id: String(id),
    handle,
    tweet_url: tweetUrl || `https://x.com/${handle}/status/${id}`,
    created_at: null,
    archived_at: archivedAt,
    tag: "unrated",
    status,
    fetch_failed_retries: retries,
    engagement: null,
    assets: [],
    quote_of: null,
  };
  return encodeFrontmatter(fm); // stub 仅 frontmatter（行为 #4）
}

// quote.md：frontmatter 同 tweet.md 但 tweet_id/handle 为被引方，archived_via: quote-recursion
export function renderQuoteMd({ quote, archivedAt, tag = "unrated", status = "ok", assets = [] }) {
  const createdISO = tweetCreatedISO(quote);
  const fm = {
    tweet_id: String(quote.id),
    handle: quote.author?.screen_name || "",
    tweet_url: quote.url || `https://x.com/${quote.author?.screen_name}/status/${quote.id}`,
    created_at: createdISO,
    archived_at: archivedAt,
    tag,
    status,
    engagement: engagementOf(quote),
    assets: assets.map(({ file, source, state }) => ({ file, source, state })),
    quote_of: null,
    archived_via: "quote-recursion",
  };
  let body = `\n# @${fm.handle} · ${isoDate(createdISO)}（被引推，递归一层归档）\n\n`;
  body += "## 原文（逐字，来自 fxtwitter `text` 字段）\n\n" + quoteLines(quote.text) + "\n\n";
  body += renderAssetSection(quote, assets, archivedAt, "pbs-orig-quote");
  return encodeFrontmatter(fm) + body;
}

function renderAssetSection(tweet, assets, archivedAt, defaultSource = "pbs-orig") {
  const lines = ["## 素材\n"];
  const photos = assets.filter((a) => a.source === defaultSource || !a.source);
  for (const a of photos) {
    if (a.state === "ok") {
      const dim = a.width && a.height ? `，${a.width}x${a.height}` : "";
      lines.push(`- 图片（原图已入库）: [\`${a.file}\`](${a.file})${dim}`);
    } else {
      lines.push(`- 图片（缺失 missing，下期重试）: \`${a.file}\`（原始 URL 见 tweet-api.json）`);
    }
  }
  const videos = tweet?.media?.videos || [];
  for (const v of videos) {
    lines.push(`- 视频（直链为 CDN 签名 URL 会过期，抓取于 ${isoDate(archivedAt)}）: ${v.url}`);
  }
  if (lines.length === 1 && videos.length === 0 && photos.length === 0) lines.push("（无图片/视频素材）");
  return lines.join("\n") + "\n";
}

// ---- tweet.md 章节工具（tag.mjs / indexrender 用）----

export function sectionReplace(body, header, newContent) {
  const re = new RegExp(`(^|\\n)${escapeRe(header)}\\n\\n[\\s\\S]*?(?=\\n## |$)`);
  if (!re.test(body)) throw new Error(`section not found: ${header}`);
  return body.replace(re, `$1${header}\n\n${newContent}`);
}
function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

// 从 body 抽中文心得首行（= index 一句话 ≤40 字）
export function insightSummaryOf(body) {
  const m = body.match(/## 中文心得\n\n(.*)/);
  return m ? m[1].trim() : null;
}

export { photoBasename };
