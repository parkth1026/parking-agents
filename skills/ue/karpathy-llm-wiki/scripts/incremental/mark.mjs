#!/usr/bin/env node
// mark.mjs — 编完一个单元后盖水位：页尾写机器标记、把 updated 提到当天；不建页的单元记进台账；页满时开续页。
// 水位数字取自计划（plan.json 的 total），不手填。盖章前对照计划里的改前快照（before/）核对旧页：
//   更新既有页只追加——快照里的行必须都还在，改写或删除旧行的拒绝盖章；出计划时已满 200 行的页不许再加内容，必须开续页；
//   页超 200 行拒绝盖章：先删标题后的空行；仍放不下就用 --continue 开续页。开续页前旧页须与快照一致（updated 除外）。
//   本轮新增行里的「」不逐字出自本单元的渲染文件，拒绝盖章（2026-12-11 复盘：引句门从验收前移到提交点，被拒的页面没被改写，不必重新 Read）。
// 盖章是提交点：没盖章的单元，下一轮计划会按原水位重新给出增量，不会丢。
// 用法: node mark.mjs --plan <plan.json> --slug <slug>[,<slug>…]                    页面已写好 → 盖标记（落在当前页，已有续页时落在续页）
//       node mark.mjs --plan <plan.json> --slug <slug> --moc "<一句话描述>"          新页：盖标记并登记到 MOC 与 index
//       node mark.mjs --plan <plan.json> --slug <slug> --continue [--moc "<描述>"]   页满：开续页「<slug>（续 N）」，旧页页头加指针；增量写进续页后再盖章
//       node mark.mjs --plan <plan.json> --slug <slug>[,…] --no-page --reason "<原因>"   裁定不建页
//       node mark.mjs --plan <plan.json> --slug <slug>[,…] --defer --reason "<原因>"    本轮顺延：不盖章，下一轮计划会再给出
// 退出码: 0 全部已处理 / 1 有页面未盖章（超行数，或引句不逐字；其余单元照常处理）/ 2 参数或前置不满足
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CONT_RE, MAX_LINES, continuationName, contentLines, countLines, currentPage, firstDiff, lostOldLines, quoteCheck } from "./pages.mjs";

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
const BASE = plan.cwd ?? process.cwd();          // 计划里的相对路径以出计划时的工作目录为基准
const wiki = resolve(BASE, plan.wiki);
const OUT = resolve(BASE, plan.out);              // 计划目录：改前快照在 before/ 下
const LEDGER = plan.ledger ?? "incremental-no-page.json";
const MOC = plan.moc ?? null;                 // 相对 wiki 的路径；目标 wiki 的 SCHEMA 没声明时不登记 MOC，只登记 index
const now = new Date(); const p2 = (n) => String(n).padStart(2, "0");
const today = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`;
const eolOf = (raw) => (raw.includes("\r\n") ? "\r\n" : "\n");
const save = (path, lines, raw) => {                // 行数组写回文件：保持原换行符，末尾只留一个换行（不留多余空行，免得满页多出一行）
  let text = lines.join("\n"); while (text.endsWith("\n")) text = text.slice(0, -1);
  writeFileSync(path, `${text.replace(/\n/g, eolOf(raw))}\n`.replace(/\n$/, eolOf(raw)), "utf8");
};

if (a.defer) {                                       // 本轮顺延：只记原因，不动页面。验收门放行这一单元；下一轮计划按原水位再给出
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

// 页面登记：MOC（有则加一行，能找到前一页那一行时就排在它后面）；index.md 在最后一个列表行之后另起一行。已登记则不动。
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
  // 开续页（2026-12-07 用户裁定「续页接新」）：旧页满 200 行、删空行后仍放不下时用。
  // 旧页只在页头引用块的最后一行并进一句指针，不新增行，其余不动。新页带上旧页的水位，之后盖章照常落在当前页（即续页）。
  const slug = slugs[0]; const unit = plan.units.find((u) => u.slug === slug);
  const cur = currentPage(wiki, slug);
  if (!cur) { console.log(`${slug} 还没有页面，没有可续的页。先建页，或用 --no-page --reason`); process.exit(2); }
  if ((plan.continuations ?? []).some((c) => c.slug === slug && c.to === cur.name)) {
    console.log(`${slug}｜本轮已开过续页 ${cur.name}，把增量写进它再盖章，不要重复开续页`);
    process.exit(2);
  }
  const n = cur.index + 1; const next = continuationName(slug, n);
  const nextPath = join(wiki, "sources", `${next}.md`);
  if (existsSync(nextPath)) { console.log(`续页已存在但没有被认作当前页，请检查页面命名：${nextPath}`); process.exit(2); }

  const prevRaw = readFileSync(cur.path, "utf8");
  const snap = join(OUT, "before", `${slug}.md`);          // 改前快照：出计划时的当前页
  if (existsSync(snap)) {
    const d = firstDiff(readFileSync(snap, "utf8"), prevRaw);
    if (d) {
      console.log(`[mark] ${slug}｜旧页在出计划之后被改过（第 ${d} 行起与改前快照不同），未开续页。开续页要求旧页是出计划时的样子：`
        + `用改前快照 ${snap} 覆盖当前页，再执行 --continue；已经写进旧页的内容改写进续页`);
      process.exit(1);
    }
  }
  const prevLines = prevRaw.replace(/\r\n/g, "\n").split("\n");
  const firstH2 = prevLines.findIndex((l, k) => k > 0 && /^##\s/.test(l));
  const headEnd = firstH2 < 0 ? prevLines.length : firstH2;
  let lastQuote = -1; for (let i = 0; i < headEnd; i++) if (/^>/.test(prevLines[i])) lastQuote = i;
  const pointer = `**本页已满**：后续内容见 [[${next}]]。`;
  if (lastQuote >= 0) prevLines[lastQuote] = `${prevLines[lastQuote].trimEnd()} ${pointer}`;
  else {                                              // 页头没有引用块：在一级标题后另起一行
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
  // 新页：沿用旧页的标签；Related 回链前一页，再带一条旧页的相关页。旧页的相关页都太长时只取链接目标，关系留给读者去前一页看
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
  const body = [
    "---", `title: ${next}`, `created: ${today}`, `updated: ${today}`, "type: source", `tags: ${tags}`, "sources: []", "---", "",
    `# ${next}`, "",
    `> **内部证据，非对外调研事实**。本页是 [[${cur.name}]] 的续页，承接该页满 ${MAX_LINES} 行之后的消息。`,
    `> 前一页编到第 ${compiled} 条。下文日期省略年份。「」内是逐字原文。`, "",
    "## Evidence Notes", "",
    `- 来源：\`${render}\` 第 ${compiled + 1} 条起。`, "",
    "## Related", "",
    `- [[${cur.name}]] — 本页的前一页`,
    ...(n > 1 ? [`- [[${slug}]] — 会话首页`] : []),
    ...(carried ? [carried] : []),
    `<!-- archive-watermark:${slug} messages=${compiled} -->`,
  ];
  save(cur.path, prevLines, prevRaw);
  writeFileSync(nextPath, body.join("\n") + "\n", "utf8");
  const desc = a.moc ?? `内部证据·${cur.name} 满 ${MAX_LINES} 行之后的续页 ${n}`;   // 不照抄旧页的描述：会话页的描述常有一两百字，目录页只留一句
  const reg = MOC || existsSync(join(wiki, "index.md")) ? `，已登记${register(next, desc, cur.name)}` : "";
  const oldSha = createHash("sha256").update(readFileSync(cur.path)).digest("hex");   // 开完续页时旧页的指纹：验收门据此查旧页之后没再动
  plan.continuations = [...(plan.continuations ?? []), { slug, from: cur.name, to: next, compiled, date: today, old_sha256: oldSha }];
  writeFileSync(planFile, JSON.stringify(plan, null, 1) + "\n", "utf8");
  console.log(`[mark] ${slug}｜已开续页 ${next}：承接第 ${compiled} 条之后，前一页 ${cur.name} 页头已加指针（${prevCount} 行）${reg}。`
    + `把增量写进 ${next}.md，再盖章`);
  process.exit(0);
}

let worst = 0;
for (const slug of slugs) {
  const unit = plan.units.find((u) => u.slug === slug);
  const cur = currentPage(wiki, slug);
  if (!cur) { console.log(`${slug} 还没有页面：${join(wiki, "sources", `${slug}.md`)}。先建页，或用 --no-page --reason`); process.exit(2); }
  const raw = readFileSync(cur.path, "utf8").replace(/\r\n/g, "\n");
  const snap = join(OUT, "before", `${slug}.md`);          // 改前快照：出计划时的当前页
  if (!(plan.continuations ?? []).some((c) => c.slug === slug) && existsSync(snap)) {   // 本轮开过续页的单元，当前页是新建的续页，不与旧页的快照比
    const beforeText = readFileSync(snap, "utf8");
    const lost = lostOldLines(beforeText, raw);
    if (lost.length) {
      console.log(`[mark] ${slug}｜改前快照里有 ${lost.length} 行旧内容不在了或被改写，未盖章。更新既有页只追加：不改写、不合并、不删旧行。`
        + `按改前快照 ${snap} 恢复旧页，把增量重新写成追加的行\n     例如不见了的行：${lost[0].slice(0, 60)}`);
      worst = 1; continue;
    }
    if (unit.page_lines >= MAX_LINES && contentLines(raw) > contentLines(beforeText)) {
      console.log(`[mark] ${slug}｜当前页出计划时已满 ${MAX_LINES} 行，不能往旧页里加内容，未盖章。按改前快照 ${snap} 恢复旧页，`
        + `再用 --continue 开续页，把增量写进续页`);
      worst = 1; continue;
    }
  }
  {                                                 // 引句门：本轮新增行里的「」须逐字出自本单元的渲染文件（核对办法与验收门同一个函数）
    const qc = quoteCheck(existsSync(snap) ? readFileSync(snap, "utf8") : "", raw, unit.render_file ? readFileSync(resolve(unit.render_file), "utf8") : "");
    if (qc.miss.length) {
      console.log(`[mark] ${slug}｜本轮新增行里有 ${qc.miss.length} 条「」不在本单元的渲染文件里，未盖章：`
        + `${qc.miss.slice(0, 4).map((q) => `「${q}」`).join(" ")}${qc.miss.length > 4 ? " …" : ""}\n     `
        + `「」只用于本单元渲染文件里逐字存在的原文：提到别的单元写转述加 [[页名]]，两条消息分成两引。页面没被盖章改写，改完直接重新盖章`);
      worst = 1; continue;
    }
  }
  let lines = raw.split("\n");
  lines = lines.flatMap((l) => {                       // 去掉旧标记（拷页模板带来的也一并清掉）
    if (/^<!--\s*archive-watermark:.*-->$/.test(l.trim())) return [];
    return [l.replace(MARK, "").trimEnd()];
  });
  while (lines.length && lines[lines.length - 1] === "") lines.pop();
  lines.push(`<!-- archive-watermark:${slug} messages=${unit.total} -->`);
  const fmEnd = lines[0] === "---" ? lines.indexOf("---", 1) : -1;
  if (fmEnd > 0) {
    const i = lines.findIndex((l, k) => k > 0 && k < fmEnd && /^updated:/.test(l));
    if (i >= 0) lines[i] = `updated: ${today}`; else lines.splice(fmEnd, 0, `updated: ${today}`);
  }
  const count = lines.length;
  if (count > MAX_LINES) {
    console.log(`[mark] ${slug}｜页 ${count} 行，超过 ${MAX_LINES} 行上限，未盖章。先删标题后的空行；仍放不下就用 --continue 开续页，把增量写进续页后再盖章`);
    worst = 1;
    continue;
  }
  writeFileSync(cur.path, lines.join("\n") + "\n", "utf8");
  const reg = a.moc ? `，已登记${register(slug, a.moc)}` : "";
  console.log(`[mark] ${slug}｜水位 ${unit.compiled} → ${unit.total}（${cur.index ? `续页 ${cur.name}，` : ""}页 ${count} 行）${reg}`);
}
process.exit(worst);
