#!/usr/bin/env node
// run-tests.mjs — technical-showcase 的静态回归（零依赖，不需要 npm ci）
// 覆盖 design.md AC-9 / AC-10；页面级离线与交互测试仍由 `npm test`（scripts/react/test.mjs）负责。
import { existsSync, readFileSync, readdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";

const SKILL_DIR = dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
function check(name, cond, detail = "") {
  if (cond) { pass++; console.log(`  ok  ${name}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? " — " + detail : ""}`); }
}
const read = p => readFileSync(join(SKILL_DIR, p), "utf8");
const mdFiles = ["SKILL.md", ...["references", "principles", "playbooks"].flatMap(d => walk(d)).filter(p => p.endsWith(".md")), "assets/brief-template.md"];
function walk(dir) {
  return readdirSync(join(SKILL_DIR, dir), { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name).replaceAll("\\", "/")]);
}

// 1. 引用路径可达：markdown 链接按所在文件解析；反引号路径按技能根解析
const skillRoots = /^(references|assets|components|templates|scripts|agents|principles|playbooks)\//;
for (const file of mdFiles) {
  const text = read(file);
  const missing = [];
  for (const [, href] of text.matchAll(/\]\(([^)#]+)\)/g)) {
    if (/^https?:/.test(href)) continue;
    if (!existsSync(resolve(SKILL_DIR, dirname(file), href))) missing.push(href);
  }
  for (const [, path] of text.matchAll(/`([^`\s]+)`/g)) {
    if (!skillRoots.test(path) || /[<>〈*]/.test(path)) continue;
    const clean = path.replace(/\/$/, "");
    if (/templates\/(site-review|<)/.test(clean)) continue; // 示例目录名
    if (!existsSync(join(SKILL_DIR, clean))) missing.push(path);
  }
  check(`引用路径可达: ${file}`, missing.length === 0, missing.join(", "));
}

// 2. 规范中的变量名在样式文件中存在（变量只存一份）
const css = read("assets/showcase.css") + read("components/showcase/theme.css");
const tokens = [...read("references/design-system.md").matchAll(/`(--[a-z-]+)`/g)].map(m => m[1]);
check("design-system.md 引用了变量", tokens.length >= 6, String(tokens.length));
const unknown = tokens.filter(t => !css.includes(t + ":"));
check("变量名都在样式文件中定义", unknown.length === 0, unknown.join(", "));

// 3. AC-10：案例专属取值只出现在 references/cases/
const caseValues = ["#203e4e", "#d6e4ea", "#526c79"];
const leaked = mdFiles.filter(f => !f.startsWith("references/cases/"))
  .filter(f => caseValues.some(v => read(f).toLowerCase().includes(v)));
check("案例取值未写进通用规范", leaked.length === 0, leaked.join(", "));

// 4. 讲解稿模板字段完整
const brief = read("assets/brief-template.md");
const sections = ["受众与决策问题", "一句话能力", "叙事结构", "主张与证据", "条件与边界", "名称表", "披露范围", "待用户确认"];
const absent = sections.filter(s => !brief.includes(s));
check("讲解稿模板含 8 个字段", absent.length === 0, absent.join(", "));
check("SKILL.md 硬规则要求讲解稿先确认", read("SKILL.md").includes("讲解稿已经用户确认"));

// 5. 三层索引一致：SKILL.md 的原则索引、playbook 索引与目录一一对应
const skill = read("SKILL.md");
const names = dir => readdirSync(join(SKILL_DIR, dir)).filter(f => f.endsWith(".md")).map(f => f.slice(0, -3)).sort();
const principles = names("principles"), playbooks = names("playbooks");
const indexedPrinciples = [...skill.matchAll(/^- \*\*([a-z-]+)\*\*/gm)].map(m => m[1]).sort();
const indexedPlaybooks = [...skill.matchAll(/\| `([a-z-]+)` \|$/gm)].map(m => m[1]).sort();
check("原则索引与 principles/ 一致", JSON.stringify(indexedPrinciples) === JSON.stringify(principles), `索引 ${indexedPrinciples} / 目录 ${principles}`);
check("playbook 索引与 playbooks/ 一致", JSON.stringify(indexedPlaybooks) === JSON.stringify(playbooks), `索引 ${indexedPlaybooks} / 目录 ${playbooks}`);

// 6. 叶子格式：原则写适用时机；playbook 写职责与回复格式
for (const p of principles) check(`原则写明适用时机: ${p}`, /^适用：/m.test(read(`principles/${p}.md`)));
for (const p of playbooks) {
  const t = read(`playbooks/${p}.md`);
  check(`playbook 含职责与回复格式: ${p}`, t.includes("**你负责：") && t.includes("**回复：**"));
}

// 7. playbook 与 SKILL.md 中按名称引用的原则/playbook 都存在
const known = new Set([...principles, ...playbooks]);
for (const f of ["SKILL.md", ...playbooks.map(p => `playbooks/${p}.md`)]) {
  const unknownRefs = [...read(f).matchAll(/`([a-z]+(?:-[a-z]+)+)`/g)].map(m => m[1]).filter(n => !known.has(n));
  check(`按名称引用可解析: ${f}`, unknownRefs.length === 0, unknownRefs.join(", "));
}

// 8. build-page.mjs：--new 生成、拒绝覆盖、两次更新结果一致；check-size.mjs：上限两侧
const tmp = mkdtempSync(join(tmpdir(), "showcase-test-"));
try {
  const node = (...args) => spawnSync(process.execPath, args, { encoding: "utf8" });
  const hash = file => createHash("sha256").update(readFileSync(file)).digest("hex");
  const page = join(tmp, "demo.html");
  const script = join(SKILL_DIR, "scripts", "build-page.mjs");
  const run = (...args) => node(script, page, ...args);
  check("build-page.mjs --new 生成页面", run("--new", "--title", "Demo").status === 0 && existsSync(page));
  check("build-page.mjs --new 拒绝覆盖", run("--new", "--title", "Demo").status !== 0);
  run("--title", "Demo"); const h1 = hash(page);
  run("--title", "Demo"); const h2 = hash(page);
  check("build-page.mjs 两次更新哈希相同", h1 === h2);
  const html = readFileSync(page, "utf8");
  check("生成页内嵌标志、默认只显示英文和简体中文、无外链",
    html.includes("data:image/svg+xml;base64,") && [...html.matchAll(/data-lang="([^"]+)"/g)].map(m => m[1]).join(",") === "en,zh-CN"
    && !/(src|href)="https?:/.test(html));
  const sizeCheck = () => node(join(SKILL_DIR, "scripts", "check-size.mjs"), page);
  writeFileSync(page, "图".repeat(3_333_333) + "a");
  check("10,000,000 字节通过", sizeCheck().status === 0);
  writeFileSync(page, "b", { flag: "a" });
  check("10,000,001 字节超限", sizeCheck().status === 1);

  // 旧页迁移：保留原语言按钮顺序，繁中按钮补语言标签，标题转义，两次刷新结果一致
  const legacy = join(tmp, "legacy.html");
  const lang = '<div class="lang" role="group"><button type="button" data-lang="zh-HK">繁體中文</button><button type="button" data-lang="en">English</button></div>';
  writeFileSync(legacy, [
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Old & New</title>',
    '<!-- showcase:theme --><!-- /showcase:theme --></head><body>',
    '<!-- showcase:header --><!-- navigation --><nav><a href="#a">A &amp; B</a></nav><!-- /navigation -->' + lang + '<!-- /showcase:header -->',
    '<main><h1>Old & New</h1></main></body></html>',
  ].join("\n"));
  const refresh = () => node(script, legacy, "--title", "Old & New", "--top", "a");
  const first = refresh().status, legacy1 = hash(legacy);
  const out = readFileSync(legacy, "utf8");
  check("旧页刷新保留语言按钮顺序、补语言标签、标题转义、导航原样",
    first === 0 && /data-lang="zh-HK" data-language-label="語言"[\s\S]*data-lang="en"/.test(out)
    && out.includes('<strong>Old &amp; New</strong>') && out.includes('<a href="#a">A &amp; B</a>')
    && out.includes("html:not([lang=zh-HK]) .hk{display:none!important}"));
  refresh();
  check("旧页两次刷新哈希相同", hash(legacy) === legacy1);
} finally { rmSync(tmp, { recursive: true, force: true }); }

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
