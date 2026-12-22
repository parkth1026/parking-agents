#!/usr/bin/env node
// stub-producer.mjs — 「持续归档源」的最小替身，回归测试与沙箱评测用。它按交接文件（archive-handoff/2）的契约
// 实现下游会调的两条只读命令（统计一段、导出一段），并能像真实生产者收尾那样一次写出渲染文件与交接文件。
// 只认自己的夹具格式，不依赖任何真实归档引擎，不联网。
// 用法: node stub-producer.mjs --archive-dir <目录> --handoff <输出文件> [--cycle <日期>] [--changed <slug>[=n][,…]]
//       node stub-producer.mjs --archive-dir <目录> --export-delta <slug> <起> <止> <输出文件> [head|machine]
//       node stub-producer.mjs --archive-dir <目录> --delta-stats <spec 文件>
//       node stub-producer.mjs --archive-dir <目录> --render <slug>      重写该会话的渲染文件（改过消息库之后用）
// 夹具格式：groups.json = { groups: [{ slug, chat_id, name, kind?, peer_type?, retired? }] }
//           <slug>/messages.json = { messages: [{ id, time: "YYYY-MM-DD HH:MM", sender, sender_type, msg_type, content, deleted? }] }
//           msg_type：text | image | file | media | archive | system | interactive（其余按纯文本渲染）
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const RENDER = "聊天记录-full.md";
const argv = process.argv.slice(2);
const val = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
const has = (k) => argv.includes(k);
if (!val("--archive-dir")) { console.error("需要 --archive-dir <目录>"); process.exit(2); }
const A = resolve(val("--archive-dir"));
const cwd = process.cwd();
const shown = (p) => { const r = relative(cwd, resolve(p)).replace(/\\/g, "/"); return r.startsWith("..") || isAbsolute(r) ? resolve(p).replace(/\\/g, "/") : r; };
const json = (p) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null);
const groups = () => (json(join(A, "groups.json")) ?? { groups: [] }).groups;
const store = (slug) => json(join(A, slug, "messages.json"));
const failList = (name) => { const p = join(A, name); return existsSync(p) ? readFileSync(p, "utf8").split(/\s+/).filter(Boolean) : []; };   // 故障注入：文件里列的 slug 会失败

// 统计口径与真实引擎一致：真人消息＝sender_type 为 user；机器消息＝sender_type 为 app；文本消息＝非 system/recalled；字数＝去掉标签后去首尾空白的长度
const isHuman = (m) => !m.deleted && m.sender_type === "user";
const isMachine = (m) => !m.deleted && m.sender_type === "app";
const isText = (m) => !m.deleted && !["system", "recalled"].includes(m.msg_type);
const charsOf = (m) => [...String(m.content ?? "").replace(/<[^>]+>/g, "").trim()].length;
const LINE = {
  image: (c) => `![${c}](assets/${c}.jpg)`, file: (c) => `📎 [${c}](assets/${c})`,
  media: (c) => `（音视频未下载：${c}）`, archive: (c) => `（文件未下载：${c}）`,
};

function appHeadLine(m) {
  const mt = m.msg_type ?? "";
  const content = String(m.content ?? "");
  const fm = content.match(/<(?:file|folder|video|audio)\b[^>]*\bname="([^"]+)"/);
  if (fm) {
    const line = fm[1].trim();
    return [...line].length > 160 ? `${[...line].slice(0, 159).join("")}…` : line;
  }
  if (["file", "media", "archive"].includes(mt)) {
    const line = content.trim();
    return [...line].length > 160 ? `${[...line].slice(0, 159).join("")}…` : line;
  }
  const im = content.match(/\[Image:\s*(img_v3_[0-9A-Za-z_-]+)\]|!\[Image\]\((img_v3_[0-9A-Za-z_-]+)\)/);
  if (im || mt === "image") {
    const key = im ? (im[1] || im[2]) : content.trim();
    const line = `[Image: ${key}]`;
    return [...line].length > 160 ? `${[...line].slice(0, 159).join("")}…` : line;
  }
  const ctm = content.match(/<card\b[^>]*\btitle="([^"]*)"/);
  const cardTitle = ctm ? ctm[1].trim() : "";
  const cleaned = content
    .replace(/<(?:file|folder|video|audio)\b[^>]*\bname="([^"]+)"[^>]*\/?>/g, "$1")
    .replace(/!\[Image\]\((img_v3_[0-9A-Za-z_-]+)\)/g, "[Image: $1]")
    .replace(/<\/?[A-Za-z_][A-Za-z0-9_-]*(?:\s[^>\n]*)?\/?>/g, "");
  const lines = cleaned.split(/\r?\n/).map((l) => l.trim().replace(/^#+\s*/, "").trim()).filter(Boolean);
  const first = lines[0] ?? "";
  let base = cardTitle && first && !first.includes(cardTitle) ? `${cardTitle} · ${first}` : (first || cardTitle);
  if (!base.includes("http://") && !base.includes("https://")) {
    const um = content.match(/https?:\/\/[^\s<>")\]]+/);
    if (um && [...um[0]].length < 155) {
      const u = um[0];
      if (base) {
        const keep = 160 - [...u].length - 1;
        if ([...base].length > keep) base = `${[...base].slice(0, Math.max(0, keep - 1)).join("")}…`;
        base = base ? `${base} ${u}` : u;
      } else base = u;
    }
  }
  if (!base) base = `（${mt || "app"}）`;
  return [...base].length > 160 ? `${[...base].slice(0, 159).join("")}…` : base;
}

function render(g, msgs, appMode = "full") {
  if (!msgs.length) return `# ${g.name} · 全量记录（空）\n`;
  const p2p = g.kind === "p2p"; const first = msgs[0].time; const last = msgs[msgs.length - 1].time;
  const byDay = new Map();
  for (const m of msgs) { const d = m.time.slice(0, 10); if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(m); }
  return [
    `# ${g.name} · ${p2p ? "私聊" : "群聊"}全量记录（${first} — ${last}）`, "",
    `> - 来源：飞书${p2p ? "私聊" : "群"}「${g.name}」（chat_id \`${g.chat_id}\`）`,
    `> - 范围：${first} — ${last}，共 ${msgs.length} 条；raw 见 \`messages.json\`。`, "",
    ...[...byDay].flatMap(([d, list]) => ["## " + d + "（" + list.length + " 条）", "",
      ...list.flatMap((m) => {
        const body = m.deleted ? "（已撤回）"
          : appMode === "head" && isMachine(m) ? appHeadLine(m)
          : LINE[m.msg_type] ? LINE[m.msg_type](m.content) : m.content;
        return [`**${m.time.slice(11, 16)} · ${m.sender || "系统"}**`, body, ""];
      }), ""]),
  ].join("\n");
}

function stats(spec) {
  const out = [];
  for (const it of spec) {
    if (failList("fail-stats").includes(it.slug)) { out.push({ slug: it.slug, error: "注入的统计故障" }); continue; }
    const s = store(it.slug);
    if (!s) { out.push({ slug: it.slug, error: "会话不存在或没有消息库" }); continue; }
    try {
      const all = s.messages; const start = Math.max(0, Number(it.from ?? 0)); const end = Math.min(all.length, Math.max(start, Number(it.to ?? start)));
      const msgs = all.slice(start, end); const text = msgs.filter(isText);
      const attribs = [];
      for (const m of msgs) {
        if (m.deleted) continue;
        const st = String(m.sender_type ?? "").trim();
        if (st !== "user" && st !== "app") continue;
        const who = String(m.sender ?? "").trim();
        if (!who) throw new Error(`消息 ${m.id ?? "?"} 缺 sender.name`);
        const tm = String(m.time ?? "").match(/(?:T|\s)(\d{2}:\d{2})/);
        if (!tm) throw new Error(`消息 ${m.id ?? "?"} 缺合法 create_time`);
        attribs.push({ t: tm[1], who, kind: st });
      }
      const humanMsgs = msgs.filter(isHuman).length;
      const machineMsgs = msgs.filter(isMachine).length;
      out.push({
        slug: it.slug, from: start, to: end, delta: end - start,
        delta_chars: text.reduce((n, m) => n + charsOf(m), 0),
        app_chars: text.filter((m) => !isHuman(m)).reduce((n, m) => n + charsOf(m), 0),
        human_msgs: humanMsgs,
        machine_msgs: machineMsgs,
        system_msgs: msgs.length - humanMsgs - machineMsgs,
        human_total: all.filter(isHuman).length,
        attribs,
        first_time: msgs[0]?.time ?? null, last_time: msgs[msgs.length - 1]?.time ?? null,
      });
    } catch (e) {
      out.push({ slug: it.slug, error: String(e?.message ?? e).slice(0, 300) });
    }
  }
  return out;
}

if (has("--handoff")) {
  const changed = new Map();
  for (const c of (val("--changed") ?? "").split(",").filter(Boolean)) { const [slug, n] = c.split("="); changed.set(slug.trim(), Number(n) || 1); }
  const sessions = groups().map((g) => {
    const s = store(g.slug); const file = join(A, g.slug, RENDER);
    if (s) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, render(g, s.messages), "utf8"); }
    return { slug: g.slug, name: g.name, kind: g.kind ?? "group", peer_type: g.peer_type ?? "human", retired: Boolean(g.retired),
      total: s ? s.messages.length : null, last_time: s ? s.messages[s.messages.length - 1].time : null, render_file: s ? shown(file) : null,
      changed: changed.has(g.slug) ? { new_messages: changed.get(g.slug), new_assets: 0, error: null } : null };
  });
  const h = { schema: "archive-handoff/2", source: "stub-archive", cycle: val("--cycle") ?? new Date().toISOString().slice(0, 10),
    generated_at: new Date().toISOString(), runs: ["stub-1"], archive_dir: shown(A),
    export_command: [process.execPath, SELF, "--archive-dir", "{archive_dir}", "--export-delta", "{slug}", "{from}", "{to}", "{out}"],
    stats_command: [process.execPath, SELF, "--archive-dir", "{archive_dir}", "--delta-stats", "{spec}"],
    sessions, changed: sessions.filter((s) => s.changed).map((s) => s.slug), failed: [], newly_registered: [],
    retired: sessions.filter((s) => s.retired).map((s) => s.slug), discovery: {} };
  mkdirSync(dirname(resolve(val("--handoff"))), { recursive: true });
  writeFileSync(val("--handoff"), JSON.stringify(h, null, 1) + "\n", "utf8");
  console.log(`交接文件已写：${sessions.length} 个会话，${h.changed.length} 个有新增`);
} else if (has("--export-delta")) {
  const idx = argv.indexOf("--export-delta") + 1;
  const [slug, from, to, out] = argv.slice(idx, idx + 4);
  const maybeMode = argv[idx + 4] && !argv[idx + 4].startsWith("--") ? argv[idx + 4] : null;
  if (maybeMode && !["head", "machine"].includes(maybeMode)) { console.error(`导出失败：不支持的导出模式：${maybeMode}`); process.exit(2); }
  const g = groups().find((x) => x.slug === slug); const s = store(slug);
  if (failList("fail-export").includes(slug)) { console.error(`导出失败：注入的故障：${slug}`); process.exit(1); }
  if (!g || !s || !out) { console.error(`导出失败：会话不存在或没有消息库：${slug}`); process.exit(1); }
  const a = Number(from); const b = Number(to);
  let slice = s.messages.slice(a, b);
  if (maybeMode === "machine") slice = slice.filter(isMachine);
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(resolve(out), render(g, slice, maybeMode ? "head" : "full"), "utf8");
  console.log(`[导出] ${slug} 第 ${a}..${b} 条（实际 ${slice.length} 条）`);
} else if (has("--delta-stats")) {
  console.log(JSON.stringify(stats(JSON.parse(readFileSync(val("--delta-stats"), "utf8")))));
} else if (has("--render")) {
  const slug = val("--render"); const g = groups().find((x) => x.slug === slug); const s = store(slug);
  if (!g || !s) { console.error(`渲染失败：会话不存在或没有消息库：${slug}`); process.exit(1); }
  writeFileSync(join(A, slug, RENDER), render(g, s.messages), "utf8");
} else { console.error("用法见文件头注释：--handoff <文件> | --export-delta <slug> <起> <止> <输出> [head|machine] | --delta-stats <spec> | --render <slug>"); process.exit(2); }
