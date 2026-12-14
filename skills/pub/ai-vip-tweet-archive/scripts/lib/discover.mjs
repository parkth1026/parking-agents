// discover.mjs — 三信源发现：guest（脚本直连 + agent 辅助 WebFetch 落 runs/<date>-guest.json）+ 第三方档案站 + exa 兜底
// 每条候选记 via；guest/档案站当前多为 JS 渲染（no_data），如实记录待轮换——契约残留风险口径。
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expandHome } from "./util.mjs";
import { loadEnvFile } from "./transport.mjs";

// —— 镜像 URL / 文本中的 status id 提取（x.com、twitter.com、nitter.*、twiscan、unrollnow、threadreaderapp）——
const PATTERNS = [
  /(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/status\/(\d{15,})/g,
  /nitter\.[a-z0-9.-]+\/([A-Za-z0-9_]{1,15})\/status\/(\d{15,})/g,
  /twiscan\.com\/[a-z]+(?:\/x)?\/([A-Za-z0-9_]{1,15})\/(\d{15,})/g,
];
const HANDLELESS = [
  /(?:www\.)?unrollnow\.com\/status\/(\d{15,})/g,
  /threadreaderapp\.com\/status\/(\d{15,})/g,
];

export function extractStatusRefs(text) {
  const refs = new Map(); // id → {id, url?, handle?}
  for (const re of PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(String(text)))) {
      if (!refs.has(m[2])) refs.set(m[2], { id: m[2], handle: m[1], url: `https://x.com/${m[1]}/status/${m[2]}` });
    }
  }
  for (const re of HANDLELESS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(String(text)))) {
      if (!refs.has(m[1])) refs.set(m[1], { id: m[1], handle: null, url: `https://x.com/i/status/${m[1]}` });
    }
  }
  return [...refs.values()];
}

// —— guest：agent 辅助（WebFetch 落候选文件，机械提取，无判断）+ 脚本直连尝试 ——
export function loadGuestManual(runsDir, date) {
  const f = join(runsDir, `${date}-guest.json`);
  if (!existsSync(f)) return {};
  try {
    const arr = JSON.parse(readFileSync(f, "utf8"));
    const map = {};
    for (const row of arr || []) if (row?.handle) map[row.handle.toLowerCase()] = row.found || [];
    return map;
  } catch {
    return {};
  }
}

async function guestScriptFetch(transport, handle) {
  try {
    const res = await transport.get(`https://x.com/${handle}`, { headers: { Accept: "text/html" } });
    if (res.status !== 200) return { status: `http_${res.status}`, refs: [] };
    const refs = extractStatusRefs(res.body.toString("utf8"))
      .filter((r) => r.handle && r.handle.toLowerCase() === handle.toLowerCase());
    return { status: refs.length ? "ok" : "no_data", refs };
  } catch (e) {
    return { status: `error:${String(e.message || e).slice(0, 40)}`, refs: [] };
  }
}

// —— 第三方档案站（选型与轮换：自主边界；当前两家个人页均 JS 渲染，保留解析器与状态记录）——
const ARCHIVE_SITES = {
  threadreaderapp: {
    url: (h) => `https://threadreaderapp.com/user/${h}`,
    selfOnly: true,
  },
  unrollnow: {
    url: (h) => `https://unrollnow.com/profile/${h}`,
    selfOnly: true,
  },
};

async function archiveSiteFetch(transport, name, site, handle) {
  try {
    const res = await transport.get(site.url(handle), { headers: { Accept: "text/html" } });
    if (res.status !== 200) return { site: name, status: `http_${res.status}`, refs: [] };
    const all = extractStatusRefs(res.body.toString("utf8"));
    const refs = site.selfOnly ? all.filter((r) => r.handle && r.handle.toLowerCase() === handle.toLowerCase()) : all;
    return { site: name, status: refs.length ? "ok" : "no_data", refs };
  } catch (e) {
    return { site: name, status: `error:${String(e.message || e).slice(0, 40)}`, refs: [] };
  }
}

// —— exa ——
export function exaKey(envFile) {
  if (process.env.EXA_API_KEY) return process.env.EXA_API_KEY;
  const env = loadEnvFile(expandHome(envFile || "~/.dsh/.env"));
  return env.EXA_API_KEY || null;
}

export function buildExaRequest(person, windowStartISO, cfg) {
  const num = cfg.discovery?.exa?.num_results || 25;
  return {
    url: "https://api.exa.ai/search",
    body: {
      query: `x.com/${person.handle} status ${person.display_name || ""}`.trim(),
      numResults: num,
      startPublishedDate: windowStartISO,
    },
  };
}

async function exaSearch(transport, person, windowStartISO, cfg) {
  const key = exaKey(cfg.discovery?.exa?.env_file);
  if (!key) return { status: "no_api_key", refs: [], dates: [] };
  const { url, body } = buildExaRequest(person, windowStartISO, cfg);
  try {
    const res = await transport.postJSON(url, body, { headers: { "x-api-key": key } });
    if (res.status !== 200) return { status: `http_${res.status}`, refs: [], dates: [] };
    const j = JSON.parse(res.body.toString("utf8"));
    const refs = [];
    const dates = [];
    for (const r of j.results || []) {
      dates.push(r.publishedDate || null);
      const blob = `${r.url || ""} ${r.title || ""} ${typeof r.text === "string" ? r.text.slice(0, 2000) : ""}`;
      for (const ref of extractStatusRefs(blob)) {
        // 弱归属：URL 带 handle 或 title/text 含 @handle；最终归属由 fxtwitter 抓取时核验
        const mention = blob.toLowerCase().includes(`@${person.handle.toLowerCase()}`);
        if (!ref.handle || ref.handle.toLowerCase() === person.handle.toLowerCase() || mention) refs.push(ref);
      }
    }
    const uniq = new Map(refs.map((r) => [r.id, r]));
    return { status: "ok", refs: [...uniq.values()], dates: dates.filter(Boolean) };
  } catch (e) {
    return { status: `error:${String(e.message || e).slice(0, 40)}`, refs: [], dates: [] };
  }
}

// —— 主入口：单人发现 ——
export async function discoverPerson(cfg, transport, person, { runsDir, date, windowStartISO, guestManual }) {
  const via = { guest: null, archive_sites: [], exa: null };
  const found = new Map(); // id → {id, via, url}
  const addRefs = (refs, source) => {
    for (const r of refs) if (!found.has(r.id)) found.set(r.id, { id: r.id, via: source, url: r.url });
  };

  // 1) guest
  if (cfg.discovery?.guest?.enabled !== false) {
    const manual = guestManual[person.handle.toLowerCase()] || [];
    const script = await guestScriptFetch(transport, person.handle);
    const manualRefs = manual
      .map((m) => (typeof m === "string" ? { id: m, url: `https://x.com/${person.handle}/status/${m}` } : m))
      .map((m) => ({ id: String(m.id), handle: person.handle, url: m.url }))
      .filter((m) => /^\d{15,}$/.test(m.id));
    addRefs(manualRefs, "guest");
    addRefs(script.refs, "guest");
    via.guest = {
      status: manualRefs.length ? "ok(manual)" : script.status,
      manual: manualRefs.length,
      script: script.refs.length,
    };
  }

  // 2) 档案站
  const sites = cfg.discovery?.archive_sites || [];
  for (const name of sites) {
    const site = ARCHIVE_SITES[name];
    if (!site) continue;
    const r = await archiveSiteFetch(transport, name, site, person.handle);
    via.archive_sites.push({ site: name, status: r.status, count: r.refs.length });
    addRefs(r.refs, `archive-site:${name}`);
  }

  // 3) exa（fallback：guest+档案站零候选才烧检索费；always：每次都查）
  const exaMode = cfg.discovery?.exa?.mode || "fallback";
  const needExa = cfg.discovery?.exa?.enabled !== false && (exaMode === "always" || found.size === 0);
  if (needExa) {
    const r = await exaSearch(transport, person, windowStartISO, cfg);
    via.exa = { status: r.status, count: r.refs.length, latest_published: r.dates.length ? r.dates.sort().slice(-1)[0] : null };
    addRefs(r.refs, "exa");
  }

  return {
    handle: person.handle,
    via,
    found: [...found.values()],
  };
}
