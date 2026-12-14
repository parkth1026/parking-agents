// fx.mjs — fxtwitter 客户端：单推 / user 端点；404 只看 code + tweet 非空（尖刺实测无 error 字段）
import { fxDateToISO } from "./util.mjs";

export const FX_BASE = "https://api.fxtwitter.com";

// → {kind:"ok", tweet} | {kind:"not_found"} | {kind:"http_error", status} | {kind:"network_error", error}
export async function fetchTweet(transport, handle, id) {
  let res;
  try {
    res = await transport.get(`${FX_BASE}/${handle}/status/${id}`, { headers: { Accept: "application/json" } });
  } catch (e) {
    return { kind: "network_error", error: String(e.message || e) };
  }
  if (res.status === 429 || res.status >= 500) return { kind: "http_error", status: res.status };
  let body = null;
  try { body = JSON.parse(res.body.toString("utf8")); } catch { /* 非 JSON */ }
  if (body && typeof body === "object" && body.tweet && (body.code === undefined || body.code === 200)) {
    return { kind: "ok", tweet: body.tweet, raw: body };
  }
  if (body && (body.code === 404 || res.status === 404)) return { kind: "not_found", raw: body };
  if (res.status !== 200) return { kind: "http_error", status: res.status };
  return { kind: "not_found", raw: body }; // 200 但无 tweet：按业务失败（已删/不可见）
}

// → {kind:"ok", user} | {kind:"not_found"} | {kind:"http_error",status} | {kind:"network_error",error}
export async function fetchUser(transport, handle) {
  let res;
  try {
    res = await transport.get(`${FX_BASE}/${handle}`, { headers: { Accept: "application/json" } });
  } catch (e) {
    return { kind: "network_error", error: String(e.message || e) };
  }
  if (res.status === 429 || res.status >= 500) return { kind: "http_error", status: res.status };
  let body = null;
  try { body = JSON.parse(res.body.toString("utf8")); } catch { /* 非 JSON */ }
  if (body?.user && (body.code === undefined || body.code === 200)) return { kind: "ok", user: body.user, raw: body };
  if (res.status === 404 || body?.code === 404) return { kind: "not_found", raw: body };
  if (res.status !== 200) return { kind: "http_error", status: res.status };
  return { kind: "not_found", raw: body };
}

// 名单核验三条件（缺一不可）：code=200 且 followers ≥ minFollowers 且 name 与登记名一致（大小写不敏感）
export function verifyPerson(userResult, displayName, minFollowers) {
  if (userResult.kind !== "ok") {
    return { ok: false, reason: `user 端点不可用（${userResult.kind}${userResult.status ? " " + userResult.status : ""}）` };
  }
  const u = userResult.user;
  if (typeof u.followers !== "number" || u.followers < minFollowers) {
    return { ok: false, reason: `followers=${u.followers} < ${minFollowers}（decoy/错人嫌疑）` };
  }
  const actual = String(u.name || "").trim().toLowerCase();
  const expect = String(displayName || "").trim().toLowerCase();
  if (!expect || actual !== expect) {
    return { ok: false, reason: `name 不一致：端点 "${u.name}" vs 登记 "${displayName}"` };
  }
  return { ok: true, followers: u.followers, name: u.name };
}

export function tweetCreatedISO(tweet) { return fxDateToISO(tweet?.created_at); }
export function isPureRetweet(tweet) {
  // 纯转推：无评论文本（text 空/仅链接）且带 reposted_by；fxtwitter 对纯 RT 一般不出独立 status，防御双保险
  if (!tweet) return false;
  const text = String(tweet.text || "").trim();
  return text === "" && !!tweet.reposted_by;
}
export function photoBasename(url) {
  const m = String(url).match(/\/media\/([^/?]+)/);
  return m ? m[1] : null;
}
