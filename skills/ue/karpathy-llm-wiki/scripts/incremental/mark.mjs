#!/usr/bin/env node
// mark.mjs — 编完一个单元后盖水位：页尾写机器标记、把 updated 提到当天；不建页的单元记进台账；页满时开续页。
// 水位数字取自计划（普通单元写 total，区间重放单元保持改前水位 compiled），不手填。盖章前对照计划里的改前快照（before/）核对：
//   1. 更新既有页只追加——快照里的旧行必须都还在，改写或删除旧行的拒绝盖章；出计划时已满 200 行的页不许再加内容，必须开续页；
//   2. 本轮新增行里的「」须逐字出自本单元的渲染文件；
//   3. attribution: strict 时，盖章前先跑点名门（与 verify.mjs 共用同一函数），缺点名退出 1、页面不写，按发言人分组列出缺失项；
//   4. 既有页增量只有系统消息时，页头必须有新增的增量注且写出条数；
//   5. 页超 200 行拒绝盖章：可用 --continue 开续页。若旧页与快照只差本轮追加行，--continue 自动用快照恢复旧页再开续页；
//      同一轮内当前续页不超过 200 行时，可再次 --continue 开下一页续页（超过 200 行则拒绝并提示先移出超行内容）。
// 用法: node mark.mjs --plan <plan.json> --slug <slug>[,<slug>…]                    页面已写好 → 盖标记（重放单元只提 updated，水位不变）
//       node mark.mjs --plan <plan.json> --slug <slug> --moc "<一句话描述>"          新页：盖标记并登记到 MOC 与 index
//       node mark.mjs --plan <plan.json> --slug <slug> --continue [--moc "<描述>"]   页满：开续页「<slug>（续 N）」，旧页页头加指针
//       node mark.mjs --plan <plan.json> --slug <slug>[,…] --no-page --reason "<原因>"   裁定不建页
//       node mark.mjs --plan <plan.json> --slug <slug>[,…] --defer --reason "<原因>"     本轮顺延：不盖章，下一轮计划再给出
// 退出码: 0 全部已处理 / 1 有页面未盖章或未开续页（超行数、引句不逐字、缺点名、缺系统增量注或旧行被改）/ 2 参数或前置不满足
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { CONT_RE, MAX_LINES, continuationName, contentLines, countLines, currentPage, firstDiff, lostOldLines, quoteCheck } from "./pages.mjs";
import { checkAttribution, checkSystemHeaderNote, collectFreshBodyLines, needsSystemHeaderNote } from "./attribution.mjs";

const MARK = /<!--\s*archive-watermark:.*?-->/g;

const a = {};
const KEYS = ["plan", "slug", "reason", "moc"];
const USAGE = '用法: node mark.mjs --plan <plan.json> --slug <slug>[,<slug>…] [--moc "<描述>" | --continue [--moc "<描述>"] | --no-page --reason "<原因>" | --defer --reason "<原因>"]';
for (let i = 2; i < process.argv.length; i++) {
  const k = process.argv[i].slice(2); const v = process.argv[i + 1];
  if (KEYS.includes(k) && v) { a[k] = v; i++; continue; }
  if (k === "no-page" || k === "defer" || k === "continue") { a[k] = true; continue; }
  console.log(USAGE);
  process.exit(2);
}
const slugs = [...new Set((a.slug ?? "").split(",").map((s) => s.trim()).filter(Boolean))];
if (!a.plan || !slugs.length) { console.log("需要 --plan 与 --slug"); process.exit(2); }
if ((a["no-page"] || a.defer) && !a.reason) { console.log("--no-page 与 --defer 必须带 --reason"); process.exit(2); }
if (a.moc && (slugs.length > 1 || a["no-page"] || a.defer)) { console.log("--moc 只用于一个新页，不能与 --no-page、--defer 同用"); process.exit(2); }
if (a["continue"] && (slugs.length > 1 || a["no-page"] || a.defer)) { console.log("--continue 只用于一个单元，不能与 --no-page、--defer 同用"); process.exit(2); }
if (a.defer && a["no-page"]) { console.log("--defer 与 --no-page 不能同用"); process.exit(2); }
const planFile = resolve(a.plan);
const plan = JSON.parse(readFileSync(planFile, "utf8"));
const missing = slugs.filter((s) => !plan.units.some((u) => u.slug === s));
if (missing.length) {
  console.log(`${missing.join("、")} 不在本轮计划的 units 里（顺延、大单元、需人工定水位的单元不能盖）`);
  process.exit(2);
}
const BASE = plan.cwd ?? process.cwd();
const wiki = resolve(BASE, plan.wiki);
const OUT = resolve(BASE, plan.out);
const LEDGER = plan.ledger ?? "incremental-no-page.json";
const MOC = plan.moc ?? null;
const now = new Date(); const p2 = (n) => String(n).padStart(2, "0");
const today = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`;
const eolOf = (raw) => (raw.includes("\r\n") ? "\r\n" : "\n");
const save = (path, lines, raw) => {
  let text = lines.join("\n"); while (text.endsWith("\n")) text = text.slice(0, -1);
  writeFileSync(path, `${text.replace(/\n/g, eolOf(raw))}\n`.replace(/\n$/, eolOf(raw)), "utf8");
};

if (a.defer) {
  plan.round_deferred = [...(plan.round_deferred ?? []).filter((d) => !slugs.includes(d.slug)), ...slugs.map((slug) => ({ slug, reason: a.reason }))];
  writeFileSync(planFile, JSON.stringify(plan, null, 1) + "\n", "utf8");
  for (const slug of slugs) console.log(`[mark] ${slug}｜本轮顺延：${a.reason}`);
  process.exit(0);
}

if (a["no-page"]) {
  for (const slug of slugs) {
    const unit = plan.units.find((u) => u.slug === slug);
    if (currentPage(wiki, slug)) { console.log(`${slug} 已有页面，不能用 --no-page；直接盖页面即可`); process.exit(2); }
    const ledgerPath = join(wiki, LEDGER);
    const ledger = existsSync(ledgerPath) ? JSON.parse(readFileSync(ledgerPath, "utf8")) : {};
    ledger[slug] = { messages: unit.total, date: today, reason: a.reason };
    writeFileSync(ledgerPath, JSON.stringify(ledger, null, 1) + "\n", "utf8");
    console.log(`[mark] ${slug}｜不建页：已核到第 ${unit.total} 条（${a.reason}）`);
  }
  process.exit(0);
}

function register(pageName, desc, after = null) {
  const link = `[[${pageName}]]`; const done = [];
  if (MOC) {
    const moc = join(wiki, MOC);
    if (existsSync(moc)) {
      let t = readFileSync(moc, "utf8");
      if (!t.includes(link)) {
        const eol = eolOf(t); const L = t.split(eol);
        const at = after ? L.findIndex((l) => l.includes(`[[${after}]]`)) : -1;
        if (at >= 0) { L.splice(at + 1, 0, `- ${link} — ${desc}`); writeFileSync(moc, L.join(eol), "utf8"); }
        else { if (t.length && !t.endsWith("\n")) t += "\n"; writeFileSync(moc, `${t}- ${link} — ${desc}\n`, "utf8"); }
      }
      done.push(MOC);
    }
  }
  const idx = join(wiki, "index.md");
  if (existsSync(idx)) {
    const raw = readFileSync(idx, "utf8");
    if (!raw.includes(link)) {
      const eol = eolOf(raw);
      const L = raw.split(eol);
      let end = L.findIndex((l) => /^##\s/.test(l) && /comparisons|对比/i.test(l));
      if (end < 0) end = L.length;
      let at = -1;
      for (let i = end - 1; i >= 0; i--) if (/^-\s/.test(L[i])) { at = i; break; }
      if (at < 0) { at = end - 1; while (at >= 0 && !L[at].trim()) at--; }
      L.splice(at + 1, 0, `- ${link}`);
      writeFileSync(idx, L.join(eol), "utf8");
    }
    done.push("index.md");
  }
  return done.join("与");
}
const inFamily = (link, slug) => { const t = link.replace(/^\[\[|\]\].*$/g, ""); return t === slug || (t.match(CONT_RE)?.[1] ?? null) === slug; };

if (a["continue"]) {
  const slug = slugs[0]; const unit = plan.units.find((u) => u.slug === slug);
  const cur = currentPage(wiki, slug);
  if (!cur) { console.log(`${slug} 还没有页面，没有可续的页。先建页，或用 --no-page --reason`); process.exit(2); }
  const alreadyCont = (plan.continuations ?? []).some((c) => c.slug === slug && c.to === cur.name);
  const n = cur.index + 1; const next = continuationName(slug, n);
  const nextPath = join(wiki, "sources", `${next}.md`);
  if (existsSync(nextPath)) { console.log(`续页已存在但没有被认作当前页，请检查页面命名：${nextPath}`); process.exit(2); }

  let prevRaw = readFileSync(cur.path, "utf8");
  const snap = join(OUT, "before", `${slug}.md`);
  let restored = false;
  if (alreadyCont) {
    // 同一轮再开下一页续页：当前页本身是本轮新建的续页，要求当前页不超过 200 行且引句逐字
    const curCount = countLines(prevRaw.replace(/\r\n/g, "\n"));
    if (curCount > MAX_LINES) {
      console.log(`[mark] ${slug}｜当前页 ${cur.name} 已 ${curCount} 行，超过 ${MAX_LINES} 行上限，未开续页。先把放不下的行移出当前页，再执行 --continue`);
      process.exit(1);
    }
    const renderText = unit.render_file && existsSync(resolve(unit.render_file)) ? readFileSync(resolve(unit.render_file), "utf8") : "";
    const qc = quoteCheck("", prevRaw, renderText);
    if (qc.miss.length) {
      console.log(`[mark] ${slug}｜当前续页 ${cur.name} 里有 ${qc.miss.length} 条「」不在本单元渲染文件里，未开下一页续页：${qc.miss.slice(0, 4).map((q) => `「${q}」`).join(" ")}`);
      process.exit(1);
    }
  } else if (existsSync(snap)) {
    const snapRaw = readFileSync(snap, "utf8");
    const d = firstDiff(snapRaw, prevRaw);
    if (d) {
      const lost = lostOldLines(snapRaw, prevRaw);
      if (lost.length) {
        console.log(`[mark] ${slug}｜旧页在出计划之后被改过（第 ${d} 行起与改前快照不同，有 ${lost.length} 行旧内容被改写或删除），未开续页。`
          + `按改前快照 ${snap} 恢复旧页后再执行 --continue`);
        process.exit(1);
      }
      // 旧页与快照只差本轮追加行：自动用改前快照恢复旧页再开续页
      prevRaw = snapRaw;
      restored = true;
    }
  }

  const prevLines = prevRaw.replace(/\r\n/g, "\n").split("\n");
  const firstH2 = prevLines.findIndex((l, k) => k > 0 && /^##\s/.test(l));
  const headEnd = firstH2 < 0 ? prevLines.length : firstH2;
  let lastQuote = -1; for (let i = 0; i < headEnd; i++) if (/^>/.test(prevLines[i])) lastQuote = i;
  const pointer = `**本页已满**：后续内容见 [[${next}]]。`;
  if (lastQuote >= 0) prevLines[lastQuote] = `${prevLines[lastQuote].trimEnd()} ${pointer}`;
  else {
    const h1 = prevLines.findIndex((l) => /^#\s/.test(l));
    prevLines.splice(h1 + 1, 0, "", `> ${pointer}`);
  }
  const fmEnd = prevLines[0] === "---" ? prevLines.indexOf("---", 1) : -1;
  if (fmEnd > 0) {
    const i = prevLines.findIndex((l, k) => k > 0 && k < fmEnd && /^updated:/.test(l));
    if (i >= 0) prevLines[i] = `updated: ${today}`; else prevLines.splice(fmEnd, 0, `updated: ${today}`);
  }
  const prevCount = countLines(prevLines.join("\n").replace(/\n+$/, ""));
  if (prevCount > MAX_LINES) {
    console.log(`[mark] ${slug}｜旧页页头没有引用块，加指针后 ${prevCount} 行，超过 ${MAX_LINES} 行上限，未开续页`);
    process.exit(1);
  }

  const tags = (prevRaw.match(/^tags:\s*(.+)$/m) ?? [])[1] ?? "[]";
  const relStart = prevLines.findIndex((l) => /^##\s*(Related|相关页|相关)\s*$/i.test(l));
  let relEnd = prevLines.length;
  if (relStart >= 0) for (let i = relStart + 1; i < prevLines.length; i++) if (/^##\s/.test(prevLines[i])) { relEnd = i; break; }
  const mocPage = MOC ? basename(MOC).replace(/\.md$/, "") : null;
  const targets = (l) => [...l.matchAll(/\[\[([^\]|#]+)/g)].map((m) => m[1].trim());
  const bullets = relStart >= 0 ? prevLines.slice(relStart + 1, relEnd).filter((l) => /^-\s*\[\[/.test(l)) : [];
  const short = bullets.find((l) => l.length <= 120 && !inFamily(l.trim().slice(2), slug) && !(mocPage && targets(l).includes(mocPage)));
  const linked = short ? null : bullets.flatMap(targets).find((t) => t && !inFamily(`[[${t}]]`, slug) && t !== mocPage);
  const carried = short ?? (linked ? `- [[${linked}]] — 关系见前一页的相关页` : mocPage ? `- [[${mocPage}]] — 素材索引` : null);
  const compiled = unit.compiled;
  const render = unit.render_file ? basename(unit.render_file) : "聊天记录-full.md";
  const srcNote = unit.status === "replay"
    ? `- 来源：\`${render}\` 第 ${unit.replay.from + 1}—${unit.replay.to} 条（区间重放，页尾水位保持 ${compiled}）。`
    : `- 来源：\`${render}\` 第 ${compiled + 1} 条起。`;
  const body = [
    "---", `title: ${next}`, `created: ${today}`, `updated: ${today}`, "type: source", `tags: ${tags}`, "sources: []", "---", "",
    `# ${next}`, "",
    `> **内部证据，非对外调研事实**。本页是 [[${cur.name}]] 的续页，承接该页满 ${MAX_LINES} 行之后的消息。`,
    `> 前一页编到第 ${compiled} 条。下文日期省略年份。「」内是逐字原文。`, "",
    "## Evidence Notes", "",
    srcNote, "",
    "## Related", "",
    `- [[${cur.name}]] — 本页的前一页`,
    ...(n > 1 ? [`- [[${slug}]] — 会话首页`] : []),
    ...(carried ? [carried] : []),
    `<!-- archive-watermark:${slug} messages=${compiled} -->`,
  ];
  save(cur.path, prevLines, prevRaw);
  writeFileSync(nextPath, body.join("\n") + "\n", "utf8");
  const desc = a.moc ?? `内部证据·${cur.name} 满 ${MAX_LINES} 行之后的续页 ${n}`;
  const reg = MOC || existsSync(join(wiki, "index.md")) ? `，已登记${register(next, desc, cur.name)}` : "";
  const oldSha = createHash("sha256").update(readFileSync(cur.path)).digest("hex");
  plan.continuations = [...(plan.continuations ?? []), { slug, from: cur.name, to: next, compiled, date: today, old_sha256: oldSha }];
  writeFileSync(planFile, JSON.stringify(plan, null, 1) + "\n", "utf8");
  console.log(`[mark] ${slug}｜已开续页 ${next}：承接第 ${compiled} 条之后，前一页 ${cur.name} 页头已加指针（${prevCount} 行）${restored ? "（已自动从改前快照恢复旧页，原先追加的行请从增量文件写进续页）" : ""}${reg}。`
    + `把增量写进 ${next}.md，再盖章`);
  process.exit(0);
}

let worst = 0;
for (const slug of slugs) {
  const unit = plan.units.find((u) => u.slug === slug);
  if (unit.status === "no-page") {
    console.log(`${slug} 只有机器消息，不建页；请用 --no-page --reason "<原因>" 记进台账`);
    process.exit(2);
  }
  const cur = currentPage(wiki, slug);
  if (!cur) { console.log(`${slug} 还没有页面：${join(wiki, "sources", `${slug}.md`)}。先建页，或用 --no-page --reason`); process.exit(2); }
  const raw = readFileSync(cur.path, "utf8").replace(/\r\n/g, "\n");
  const snap = join(OUT, "before", `${slug}.md`);
  const conts = (plan.continuations ?? []).filter((c) => c.slug === slug);
  if (!conts.length && existsSync(snap)) {
    const beforeText = readFileSync(snap, "utf8");
    const lost = lostOldLines(beforeText, raw);
    if (lost.length) {
      console.log(`[mark] ${slug}｜改前快照里有 ${lost.length} 行旧内容不在了或被改写，未盖章。更新既有页只追加：不改写、不合并、不删旧行。`
        + `按改前快照 ${snap} 恢复旧页，把增量重新写成追加的行\n     例如不见了的行：${lost[0].slice(0, 60)}`);
      worst = 1; continue;
    }
    if (unit.page_lines >= MAX_LINES && contentLines(raw) > contentLines(beforeText)) {
      console.log(`[mark] ${slug}｜当前页出计划时已满 ${MAX_LINES} 行，不能往旧页里加内容，未盖章。直接用 --continue 开续页，把增量写进续页`);
      worst = 1; continue;
    }
  }
  {
    const beforeText = existsSync(snap) ? readFileSync(snap, "utf8") : "";
    const renderText = unit.render_file && existsSync(resolve(unit.render_file)) ? readFileSync(resolve(unit.render_file), "utf8") : "";
    const afterAll = conts.length
      ? conts.map((c) => (c.to === cur.name ? raw : (existsSync(join(wiki, "sources", `${c.to}.md`)) ? readFileSync(join(wiki, "sources", `${c.to}.md`), "utf8") : ""))).join("\n")
      : raw;
    const qc = quoteCheck(beforeText, afterAll, renderText);
    if (qc.miss.length) {
      console.log(`[mark] ${slug}｜本轮新增行里有 ${qc.miss.length} 条「」不在本单元的渲染文件里，未盖章：`
        + `${qc.miss.slice(0, 4).map((q) => `「${q}」`).join(" ")}${qc.miss.length > 4 ? " …" : ""}\n     `
        + `「」只用于本单元渲染文件里逐字存在的原文：提到别的单元写转述加 [[页名]]，两条消息分成两引。页面没被盖章改写，改完直接重新盖章`);
      worst = 1; continue;
    }
  }
  if (needsSystemHeaderNote(unit)) {
    const hr = checkSystemHeaderNote(unit, wiki, OUT, cur.name, raw, plan.continuations ?? []);
    if (!hr.ok) {
      console.log(`[mark] ${slug}｜${hr.reason}，未盖章`);
      worst = 1; continue;
    }
  }
  if (plan.attribution === "strict") {
    const slugUnits = plan.units.filter((u) => u.slug === slug);
    const mergedAttribs = slugUnits.every((u) => Array.isArray(u.attribs)) ? slugUnits.flatMap((u) => u.attribs) : null;
    const freshBody = collectFreshBodyLines(wiki, OUT, slug, cur.name, raw, plan.continuations ?? []);
    const ar = checkAttribution(mergedAttribs, freshBody);
    if (!ar.ok) {
      console.log(ar.invalid
        ? `[mark] ${slug}｜点名门核不了：${ar.reason}，未盖章`
        : `[mark] ${slug}｜点名门未过（需点名 ${ar.total} 条，正文中缺 ${ar.missingTotal} 条），未盖章：${ar.grouped}`);
      worst = 1; continue;
    }
  }
  const targetWatermark = unit.status === "replay" ? unit.compiled : unit.total;
  let lines = raw.split("\n");
  lines = lines.flatMap((l) => {
    if (/^<!--\s*archive-watermark:.*-->$/.test(l.trim())) return [];
    return [l.replace(MARK, "").trimEnd()];
  });
  while (lines.length && lines[lines.length - 1] === "") lines.pop();
  lines.push(`<!-- archive-watermark:${slug} messages=${targetWatermark} -->`);
  const fmEnd = lines[0] === "---" ? lines.indexOf("---", 1) : -1;
  if (fmEnd > 0) {
    const i = lines.findIndex((l, k) => k > 0 && k < fmEnd && /^updated:/.test(l));
    if (i >= 0) lines[i] = `updated: ${today}`; else lines.splice(fmEnd, 0, `updated: ${today}`);
  }
  const count = lines.length;
  if (count > MAX_LINES) {
    console.log(`[mark] ${slug}｜页 ${count} 行，超过 ${MAX_LINES} 行上限，未盖章。先删标题后的空行；仍放不下就直接用 --continue 开续页，把增量写进续页后再盖章`);
    worst = 1;
    continue;
  }
  writeFileSync(cur.path, lines.join("\n") + "\n", "utf8");
  const reg = a.moc ? `，已登记${register(slug, a.moc)}` : "";
  if (unit.status === "replay") {
    const ranges = plan.units.filter((u) => u.slug === slug && u.replay).map((u) => `${u.replay.from}→${u.replay.to}`).join(", ");
    console.log(`[mark] ${slug}｜区间重放 ${ranges} 已盖章，水位保持 ${targetWatermark}（${cur.index ? `续页 ${cur.name}，` : ""}页 ${count} 行）`);
  } else {
    console.log(`[mark] ${slug}｜水位 ${unit.compiled} → ${unit.total}（${cur.index ? `续页 ${cur.name}，` : ""}页 ${count} 行）${reg}`);
  }
}
process.exit(worst);
