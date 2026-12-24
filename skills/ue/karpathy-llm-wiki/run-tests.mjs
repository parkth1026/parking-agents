#!/usr/bin/env node
// run-tests.mjs — karpathy-llm-wiki 回归测试：黑盒跑 scripts/validate-wiki.mjs
// 夹具在运行时生成于 os.tmpdir() 沙箱（不污染技能目录）；SKILL_ENV 指向不存在的
// 文件保证密封——validator 不回退真实机器配置（~/.config 可能指向 NAS raw）。
// 退出码 0 = 全过 / 1 = 有失败。升级技能前先跑本文件做回归。
import { cpSync, existsSync, mkdirSync, writeFileSync, rmSync, mkdtempSync, readFileSync, readdirSync, statSync, symlinkSync } from "node:fs";
import { basename, join, dirname } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, "scripts", "validate-wiki.mjs");
const SKILL_CONFIG = join(HERE, "config.json");
const ROOT = mkdtempSync(join(tmpdir(), "karpathy-wiki-tests-"));
console.log(`sandbox: ${ROOT}`);

// 密封环境：SKILL_ENV 指向不存在文件，切断对真实机器配置的回退
const HERMETIC_ENV = { ...process.env, SKILL_ENV: join(ROOT, "no-such-env.json") };

let pass = 0, fail = 0;
function check(name, cond, detail = "") {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; console.log(`  FAIL  ${name} ${detail}`); }
}
function run(args, { env = {}, cwd } = {}) {
  try {
    const stdout = execFileSync("node", [SCRIPT, ...args], { encoding: "utf8", env: { ...HERMETIC_ENV, ...env }, cwd });
    return { code: 0, stdout };
  } catch (e) {
    return { code: e.status, stdout: e.stdout?.toString() ?? "" };
  }
}

// ============ 场景 1: 好 wiki → PASS, exit 0 ============
{
  const wiki = join(ROOT, "good-wiki");
  mkdirSync(join(wiki, "concepts"), { recursive: true });
  mkdirSync(join(wiki, "entities"), { recursive: true });
  writeFileSync(join(wiki, "SCHEMA.md"), "# Schema\n## Tags\n- architecture\n- model\n");
  writeFileSync(join(wiki, "index.md"), "# Index\n- [[Transformer]] — x\n- [[OpenAI]] — x\n- [[Attention]] — x\n");
  writeFileSync(join(wiki, "log.md"), "# Log\n");
  writeFileSync(join(wiki, "concepts", "Transformer.md"),
    "---\ntitle: Transformer\ntype: concept\ntags: [architecture]\n---\n# Transformer\nSee [[Attention]] and [[OpenAI]].\n");
  writeFileSync(join(wiki, "concepts", "Attention.md"),
    "---\ntitle: Attention\ntype: concept\ntags: [architecture]\n---\n# Attention\nSee [[Transformer]] and [[OpenAI]].\n");
  writeFileSync(join(wiki, "entities", "OpenAI.md"),
    "---\ntitle: OpenAI\ntype: entity\ntags: [model]\n---\n# OpenAI\nSee [[Transformer]] and [[Attention]].\n");
  const r = run(["--wiki", wiki]);
  console.log("\n[1] good wiki");
  check("exit code 0", r.code === 0, `got ${r.code}`);
  check("Status: PASS", r.stdout.includes("Status: PASS"));
  check("no Broken Links issues", !r.stdout.includes("Broken Links ("));
  check("Found 3 wiki pages", r.stdout.includes("Found 3 wiki pages"));
}

// ============ 场景 2: 坏 wiki → 8 维度全报, exit 1 ============
{
  const wiki = join(ROOT, "bad-wiki");
  mkdirSync(join(wiki, "concepts"), { recursive: true });
  writeFileSync(join(wiki, "SCHEMA.md"), "# Schema\n- architecture\n");
  // 无 index.md → index 完整性失败
  writeFileSync(join(wiki, "concepts", "Broken.md"),
    "---\ntitle: Broken\ntype: concept\ntags: [not-a-valid-tag]\n---\n# Broken\nLink to [[Ghost Page]] and self [[Broken]] and [[Broken2]].\n");
  // 缺 frontmatter、只有 0 出链、孤儿
  writeFileSync(join(wiki, "concepts", "Orphan.md"), "# Orphan\nNo links at all.\n");
  const r = run(["--wiki", wiki]);
  console.log("\n[2] bad wiki (8 dimensions)");
  check("exit code 1", r.code === 1, `got ${r.code}`);
  check("reports Broken Links", r.stdout.includes("Broken Links (2)"));
  check("reports Self References", r.stdout.includes("Self References (1)"));
  check("reports Orphan Pages", r.stdout.includes("Orphan Pages"));
  check("reports Missing from Index", r.stdout.includes("Missing from Index"));
  check("reports Frontmatter Issues", r.stdout.includes("Missing frontmatter"));
  check("reports Invalid Tags", r.stdout.includes("not-a-valid-tag"));
  check("reports Under-linked", r.stdout.includes("Under-linked Pages"));
  check("Status: FAIL", r.stdout.includes("Status: FAIL"));
}

// ============ 场景 3: --config 覆盖（maxLines 调小 → 超尺寸）============
{
  const wiki = join(ROOT, "cfg-wiki");
  mkdirSync(join(wiki, "concepts"), { recursive: true });
  writeFileSync(join(wiki, "SCHEMA.md"), "# S\n- architecture\n");
  writeFileSync(join(wiki, "index.md"), "# I\n- [[A]]\n- [[B]]\n");
  const body = Array.from({ length: 12 }, (_, i) => `line ${i}`).join("\n");
  writeFileSync(join(wiki, "concepts", "A.md"),
    `---\ntitle: A\ntype: concept\ntags: [architecture]\n---\n# A\nSee [[B]].\n${body}\n`);
  writeFileSync(join(wiki, "concepts", "B.md"),
    `---\ntitle: B\ntype: concept\ntags: [architecture]\n---\n# B\nSee [[A]].\n`);
  const cfg = join(ROOT, "strict-config.json");
  // maxLines=5 使 A 超限；minScore 拉到 9.9 放大惩罚
  writeFileSync(cfg, JSON.stringify({ page: { maxLines: 5, minOutboundLinks: 1 }, scoring: { minScore: 9.9 } }));
  const rNoCfg = run(["--wiki", wiki]);
  const rCfg = run(["--wiki", wiki, "--config", cfg]);
  console.log("\n[3] --config override");
  check("without config: no oversized pages", !rNoCfg.stdout.includes("Oversized Pages"));
  check("with config maxLines=5: oversized reported", rCfg.stdout.includes("Oversized Pages (2)"));
  check("with config minScore=9.9: FAIL", rCfg.stdout.includes("Status: FAIL"));
  check("threshold echoed as 9.9", rCfg.stdout.includes("Threshold: 9.9"));
}

// ============ 场景 4: BOM 容错 ============
{
  const wiki = join(ROOT, "bom-wiki");
  mkdirSync(join(wiki, "concepts"), { recursive: true });
  writeFileSync(join(wiki, "SCHEMA.md"), "# S\n- architecture\n");
  writeFileSync(join(wiki, "index.md"), "# I\n- [[A]]\n- [[B]]\n");
  const bom = "\uFEFF";
  writeFileSync(join(wiki, "concepts", "A.md"),
    `${bom}---\ntitle: A\ntype: concept\ntags: [architecture]\n---\n# A\nSee [[B]].\n`);
  writeFileSync(join(wiki, "concepts", "B.md"),
    `---\ntitle: B\ntype: concept\ntags: [architecture]\n---\n# B\nSee [[A]].\n`);
  const r = run(["--wiki", wiki]);
  console.log("\n[4] BOM tolerance");
  check("BOM page: no frontmatter false positive", !r.stdout.includes("Frontmatter Issues"));
  check("BOM page: no invalid tag false positive", !r.stdout.includes("Invalid Tags"));
  check("BOM page: PASS", r.stdout.includes("Status: PASS"));
}

// ============ 场景 5: CLI 契约 ============
{
  console.log("\n[5] CLI contract");
  const r1 = run([]);
  check("missing --wiki → exit 2", r1.code === 2, `got ${r1.code}`);
  const r2 = run(["--bogus", "x", "--wiki", join(ROOT, "good-wiki")]);
  check("unknown arg → exit 2", r2.code === 2, `got ${r2.code}`);
  const r3 = run(["--wiki", join(ROOT, "no-such-dir")]);
  check("nonexistent wiki → exit 1", r3.code === 1, `got ${r3.code}`);
  const emptyWiki = join(ROOT, "empty-wiki");
  mkdirSync(emptyWiki, { recursive: true });
  const r4 = run(["--wiki", emptyWiki]);
  check("empty wiki → exit 0, graceful", r4.code === 0 && r4.stdout.includes("Nothing to validate"), `code=${r4.code}`);
}

// ============ 场景 6: SKILL.md 配置分层链路（技能默认 + knowledgeBase 环境层深合并）============
{
  console.log("\n[6] config layering (skill defaults + knowledgeBase env)");
  const mockEnv = join(ROOT, "mock-skill-env.json");
  writeFileSync(mockEnv, JSON.stringify({
    knowledgeBase: {
      wikiDir: join(ROOT, "sandbox", "wiki"),
      rawDir: join(ROOT, "sandbox", "wiki-raw"),
    },
  }));
  const merged = JSON.parse(execFileSync("node", ["-e", `
    const fs = require('fs');
    const skillCfg = JSON.parse(fs.readFileSync(${JSON.stringify(SKILL_CONFIG)},'utf8').replace(/^\\uFEFF/,''));
    const envCfg = JSON.parse(fs.readFileSync(${JSON.stringify(mockEnv)},'utf8').replace(/^\\uFEFF/,''));
    const merged = structuredClone(skillCfg);
    (function deep(dst, src){ for (const k of Object.keys(src)) { if (src[k] && typeof src[k]==='object' && !Array.isArray(src[k])) { dst[k] = dst[k] && typeof dst[k]==='object' ? dst[k] : {}; deep(dst[k], src[k]); } else dst[k] = src[k]; } })(merged, envCfg);
    console.log(JSON.stringify({ wikiDir: merged.knowledgeBase?.wikiDir, rawDir: merged.knowledgeBase?.rawDir, minScore: merged.scoring?.minScore, maxLines: merged.page?.maxLines }));
  `], { encoding: "utf8", env: { ...process.env, SKILL_ENV: mockEnv } }));
  check("knowledgeBase.wikiDir resolves from env layer", merged.wikiDir === join(ROOT, "sandbox", "wiki"), JSON.stringify(merged));
  check("knowledgeBase.rawDir resolves from env layer", merged.rawDir === join(ROOT, "sandbox", "wiki-raw"));
  check("scoring.minScore=9.0 from skill layer", merged.minScore === 9.0);
  check("page.maxLines=200 from skill layer", merged.maxLines === 200);
}

// ============ 场景 7: v5 特性（index 断链暴露 / index 计入链 / 点号标签）============
{
  const wiki = join(ROOT, "idx-wiki");
  mkdirSync(join(wiki, "concepts"), { recursive: true });
  writeFileSync(join(wiki, "SCHEMA.md"), "# S\n## Tags\n- architecture\n- ue5.5\n");
  writeFileSync(join(wiki, "index.md"), "# I\n- [[A]] — x\n- [[B]] — x\n- [[C]] — x\n- [[Ghost]] — x\n");
  writeFileSync(join(wiki, "log.md"), "# Log\n");
  writeFileSync(join(wiki, "concepts", "A.md"),
    "---\ntitle: A\ntype: concept\ntags: [ue5.5]\n---\n# A\nSee [[B]].\n");
  writeFileSync(join(wiki, "concepts", "B.md"),
    "---\ntitle: B\ntype: concept\ntags: [architecture]\n---\n# B\nSee [[A]].\n");
  writeFileSync(join(wiki, "concepts", "C.md"),
    "---\ntitle: C\ntype: concept\ntags: [architecture]\n---\n# C\nSee [[A]] and [[B]].\n");
  const r = run(["--wiki", wiki]);
  console.log("\n[7] v5: index dangling + index counts as inbound + dot tags");
  check("index.md 悬空链被报告", r.stdout.includes("index.md -> [[Ghost]]"));
  check("断链计数含 index（1 条）", r.stdout.includes("Broken Links (1)"));
  check("含点标签 ue5.5 不再误报", !r.stdout.includes("Invalid Tags"));
  check("C 仅被 index 链接 → 不算孤儿（默认 indexCountsAsInbound=true）", !r.stdout.includes("Orphan Pages ("));
  const cfgOff = join(ROOT, "idx-off-config.json");
  writeFileSync(cfgOff, JSON.stringify({ scoring: { indexCountsAsInbound: false } }));
  const rOff = run(["--wiki", wiki, "--config", cfgOff]);
  check("关闭开关后 C 判孤儿", rOff.stdout.includes("Orphan Pages (1)") && rOff.stdout.includes("C"));
}

// ============ 场景 8: 高分 + 断链 → 硬门 FAIL 且原因明示（T2 回归） ============
{
  const wiki = join(ROOT, "hardgate-wiki");
  mkdirSync(join(wiki, "concepts"), { recursive: true });
  writeFileSync(join(wiki, "SCHEMA.md"), "# S\n## Tags\n- architecture\n");
  writeFileSync(join(wiki, "index.md"), "# I\n- [[A]] — x\n- [[B]] — x\n- [[C]] — x\n");
  writeFileSync(join(wiki, "log.md"), "# Log\n");
  writeFileSync(join(wiki, "concepts", "A.md"),
    "---\ntitle: A\ntype: concept\ntags: [architecture]\n---\n# A\nSee [[B]] and [[C]] and [[Ghost]].\n");
  writeFileSync(join(wiki, "concepts", "B.md"),
    "---\ntitle: B\ntype: concept\ntags: [architecture]\n---\n# B\nSee [[A]] and [[C]].\n");
  writeFileSync(join(wiki, "concepts", "C.md"),
    "---\ntitle: C\ntype: concept\ntags: [architecture]\n---\n# C\nSee [[A]] and [[B]].\n");
  const r = run(["--wiki", wiki]);
  console.log("\n[8] hard gate: score>=9 + 1 broken link");
  check("exit code 1", r.code === 1, `got ${r.code}`);
  check("FAIL 原因明示硬门", r.stdout.includes("hard gate: broken links must be 0 — found 1"));
  check("总分两位小数展示", /Total: \d+\.\d{2} \/ 10/.test(r.stdout));
  check("总分不再四舍五入虚高到 10", !r.stdout.includes("Total: 10.00 / 10"));
}

// ============ 场景 9: v6 staleness（raw 证据 vs 页面 updated） ============
{
  const wiki = join(ROOT, "stale-wiki");
  const raw = join(ROOT, "stale-wiki-raw");
  mkdirSync(join(wiki, "concepts"), { recursive: true });
  mkdirSync(join(raw, "details"), { recursive: true });
  writeFileSync(join(wiki, "SCHEMA.md"), "# S\n## Tags\n- architecture\n");
  writeFileSync(join(wiki, "index.md"), "# I\n- [[A]] — x\n- [[B]] — x\n- [[C]] — x\n");
  writeFileSync(join(wiki, "log.md"), "# Log\n");
  writeFileSync(join(wiki, "concepts", "A.md"),
    "---\ntitle: A\ntype: concept\ntags: [architecture]\nupdated: 2026-01-01\n---\n# A\nSee [[B]] and [[C]].\n");
  writeFileSync(join(wiki, "concepts", "B.md"),
    "---\ntitle: B\ntype: concept\ntags: [architecture]\nupdated: 2026-08-18\n---\n# B\nSee [[A]] and [[C]].\n");
  // C 有 frontmatter 但缺 updated 字段 —— 无法证明新鲜度
  writeFileSync(join(wiki, "concepts", "C.md"),
    "---\ntitle: C\ntype: concept\ntags: [architecture]\n---\n# C\nSee [[A]] and [[B]].\n");
  // raw 证据：a.md 比 A 新（stale）；recurrence-b.md 比 B 旧（fresh）；recurrence-c.md 存在而 C 缺 updated（stale）
  writeFileSync(join(raw, "details", "a.md"),
    "---\nschema: raw-knowledge/2\nrecorded_at: 2026-06-01\n---\n# a evidence\n");
  writeFileSync(join(raw, "details", "recurrence-b.md"),
    "---\nrecorded_at: 2026-08-01\n---\n# b recurrence\n");
  writeFileSync(join(raw, "details", "recurrence-c.md"),
    "---\nrecorded_at: 2026-08-10\n---\n# c recurrence\n");
  writeFileSync(join(raw, "details", "unmatched.md"),
    "---\nrecorded_at: 2026-08-18\n---\n# no matching page\n");
  const rSkip = run(["--wiki", wiki]);
  console.log("\n[9] v6 staleness");
  check("无 --raw 且 SKILL_ENV 不可用 → staleness 跳过", rSkip.stdout.includes("Skipped — rawDir not found"));
  const r = run(["--wiki", wiki, "--raw", raw]);
  check("默认 report-only：exit 0", r.code === 0, `got ${r.code}`);
  check("stale 页 = 2（A 与 C；B 证据较旧不计）", r.stdout.includes("Stale Pages (2)"));
  check("A 以证据文件+日期列出", r.stdout.includes("A: a.md (2026-06-01) > page updated 2026-01-01"));
  check("recurrence- 前缀匹配 + 缺 updated 字段标注", r.stdout.includes("C: recurrence-c.md (2026-08-10)") && r.stdout.includes("(missing updated field)"));
  check("B 不在 stale 列表", !r.stdout.includes("B: recurrence-b.md"));
  check("report-only 提示开关", r.stdout.includes("report-only"));
  const enforceCfg = join(ROOT, "stale-enforce-config.json");
  writeFileSync(enforceCfg, JSON.stringify({ scoring: { stalenessEnforce: true } }));
  const rEnf = run(["--wiki", wiki, "--raw", raw, "--config", enforceCfg]);
  check("stalenessEnforce=true → exit 1", rEnf.code === 1, `got ${rEnf.code}`);
  check("FAIL 原因明示 staleness", rEnf.stdout.includes("staleness enforced: 2 stale pages"));
}

// ============ 场景 10: v6 type 枚举（SCHEMA `## Page Types` 声明扩展） ============
{
  const wiki = join(ROOT, "type-wiki");
  mkdirSync(join(wiki, "concepts"), { recursive: true });
  writeFileSync(join(wiki, "SCHEMA.md"), "# S\n## Tags\n- architecture\n\n## Page Types\n- jenkins-error\n\n## Page Directories\n- details/\n");
  writeFileSync(join(wiki, "index.md"), "# I\n- [[A]] — x\n- [[B]] — x\n");
  writeFileSync(join(wiki, "log.md"), "# Log\n");
  writeFileSync(join(wiki, "concepts", "A.md"),
    "---\ntitle: A\ntype: jenkins-error\ntags: [architecture]\n---\n# A\nSee [[B]].\n");
  writeFileSync(join(wiki, "concepts", "B.md"),
    "---\ntitle: B\ntype: custom-type\ntags: [architecture]\n---\n# B\nSee [[A]].\n");
  const r = run(["--wiki", wiki]);
  console.log("\n[10] v6 type enum");
  check("SCHEMA 声明的 jenkins-error 合法", !r.stdout.includes("Invalid type 'jenkins-error'"));
  check("未声明的 custom-type 报 Invalid type", r.stdout.includes("Invalid type 'custom-type'"));
  check("提示在 SCHEMA Page Types 声明", r.stdout.includes("declare it in SCHEMA.md"));
  check("计入 Frontmatter Issues", r.stdout.includes("Frontmatter Issues (1)"));
  // Page Types 声明不得混入标签集
  const r2 = run(["--wiki", wiki, "--config", join(ROOT, "no-config.json")]);
  check("声明节条目不算标签（jenkins-error 不在 Invalid Tags）", !r2.stdout.includes("tag 'jenkins-error'"));
}

// ============ 场景 11: v6.1 staleness 证据扫描排除 tmp/（回归：备份副本假 stale） ============
{
  const wiki = join(ROOT, "tmp-wiki");
  const raw = join(ROOT, "tmp-wiki-raw");
  mkdirSync(join(wiki, "concepts"), { recursive: true });
  mkdirSync(join(raw, "details"), { recursive: true });
  mkdirSync(join(raw, "tmp", "wiki-backup"), { recursive: true });
  writeFileSync(join(wiki, "SCHEMA.md"), "# S\n## Tags\n- architecture\n");
  writeFileSync(join(wiki, "index.md"), "# I\n- [[A]] — x\n- [[B]] — x\n");
  writeFileSync(join(wiki, "log.md"), "# Log\n");
  writeFileSync(join(wiki, "concepts", "A.md"),
    "---\ntitle: A\ntype: concept\ntags: [architecture]\nupdated: 2026-08-19\n---\n# A\nSee [[B]].\n");
  writeFileSync(join(wiki, "concepts", "B.md"),
    "---\ntitle: B\ntype: concept\ntags: [architecture]\nupdated: 2026-01-01\n---\n# B\nSee [[A]].\n");
  // 真证据：a.md 与页面同日（不 stale）；b.md 新于页面（真 stale）
  writeFileSync(join(raw, "details", "a.md"),
    "---\nschema: raw-knowledge/2\nrecorded_at: 2026-08-19\n---\n# a evidence\n");
  writeFileSync(join(raw, "details", "b.md"),
    "---\nschema: raw-knowledge/2\nrecorded_at: 2026-06-01\n---\n# b evidence\n");
  // tmp 备份副本：无日期字段 → mtime 回退（运行当日），若不排除将假报 A stale
  writeFileSync(join(raw, "tmp", "wiki-backup", "A.md"), "---\ntitle: A\n---\n# A backup copy\n");
  const r = run(["--wiki", wiki, "--raw", raw]);
  console.log("\n[11] v6.1: tmp/ excluded from evidence scan");
  check("tmp 排除后仅扫描 2 份证据", r.stdout.includes("Scanned 2 raw evidence files"));
  check("tmp 备份副本不产生假 stale", !r.stdout.includes("A: A.md ("));
  check("真证据 b.md 仍如实报告 stale", r.stdout.includes("Stale Pages (1)") && r.stdout.includes("B: b.md (2026-06-01)"));
}

// ============ 场景 12: v6.2 同名歧义检测 + 大小写变体自链（iteration-8 审查修复）============
{
  const wiki = join(ROOT, "amb-wiki");
  mkdirSync(join(wiki, "concepts"), { recursive: true });
  mkdirSync(join(wiki, "sources"), { recursive: true });
  writeFileSync(join(wiki, "SCHEMA.md"), "# S\n## Tags\n- architecture\n");
  writeFileSync(join(wiki, "index.md"), "# I\n- [[Attention]] — x\n- [[Transformer]] — x\n");
  writeFileSync(join(wiki, "log.md"), "# Log\n");
  writeFileSync(join(wiki, "concepts", "Transformer.md"),
    "---\ntitle: Transformer\ntype: concept\ntags: [architecture]\n---\n# Transformer\nSelf-variant [[transformer]], see [[Attention]] and [[Attention]].\n");
  writeFileSync(join(wiki, "concepts", "Attention.md"),
    "---\ntitle: Attention\ntype: concept\ntags: [architecture]\n---\n# Attention\nSee [[Transformer]] and [[Transformer]].\n");
  writeFileSync(join(wiki, "sources", "Attention.md"),
    "---\ntitle: Attention\ntype: source\ntags: [architecture]\n---\n# Attention\nSource page. See [[Transformer]] and [[Transformer]].\n");
  const r = run(["--wiki", wiki]);
  console.log("\n[12] v6.2: ambiguous names + case-variant self link");
  check("大小写变体自链计入 Self References", r.stdout.includes("Self References (1)") && r.stdout.includes("Transformer.md -> [[transformer]]"));
  check("变体自链不计断链分母", !r.stdout.includes("Broken Links ("));
  check("跨目录同名页面进 Ambiguous 节", r.stdout.includes("Ambiguous Page Names (1)") && r.stdout.includes("'attention'"));
  check("歧义条目点名两个文件", /concepts[\\/]Attention\.md, sources[\\/]Attention\.md/.test(r.stdout));
  check("默认 report-only：exit 0 且提示开关", r.code === 0 && r.stdout.includes("ambiguousNamesEnforce=true"), `code=${r.code}`);
  const ambCfg = join(ROOT, "amb-enforce-config.json");
  writeFileSync(ambCfg, JSON.stringify({ scoring: { ambiguousNamesEnforce: true } }));
  const rEnf = run(["--wiki", wiki, "--config", ambCfg]);
  check("ambiguousNamesEnforce=true → exit 1", rEnf.code === 1, `got ${rEnf.code}`);
  check("FAIL 原因明示同名歧义", rEnf.stdout.includes("ambiguous page names enforced: 1"));
}

// ============ 场景 13: eval-graders·merge-grading 对账（缺 manual 警告 / 同名去重 / 正常零警告） ============
{
  const mg = join(HERE, "eval-graders", "merge-grading.mjs");
  const mkIter = (name, withManual, dupName) => {
    const runDir = join(ROOT, name, "eval-x", "with_skill", "run-1");
    mkdirSync(runDir, { recursive: true });
    writeFileSync(join(ROOT, name, "eval-x", "eval_metadata.json"), JSON.stringify({
      prompt: "p",
      assertions: [{ name: "断言A", type: "script" }, { name: "断言B", type: "manual" }],
    }));
    writeFileSync(join(runDir, "grading-objective.json"), JSON.stringify({
      results: [{ name: dupName ? "断言B" : "断言A", passed: true, type: "script" }],
    }));
    if (withManual) writeFileSync(join(runDir, "grading-manual.json"), JSON.stringify({
      results: [{ name: "断言B", passed: true, type: "manual" }], eval_feedback: "",
    }));
    return join(ROOT, name);
  };
  const runMg = (iter) => {
    try {
      const stdout = execFileSync("node", [mg, iter], { encoding: "utf8" });
      return { code: 0, stdout };
    } catch (e) { return { code: e.status, stdout: e.stdout?.toString() ?? "" }; }
  };
  const readGrading = (iter) => JSON.parse(readFileSync(join(iter, "eval-x", "with_skill", "run-1", "grading.json"), "utf8"));

  const iterOk = mkIter("mg-ok", true, false);
  const rOk = runMg(iterOk);
  const gOk = readGrading(iterOk);
  console.log("\n[13] merge-grading 对账");
  check("正常: objective+manual 合并 2 条且零警告", rOk.code === 0 && gOk.results.length === 2 && !rOk.stdout.includes("警告"));

  const iterMiss = mkIter("mg-missing", false, false);
  const rMiss = runMg(iterMiss);
  check("缺 manual: 显式警告防止静默空合并虚高", rMiss.code === 0 && rMiss.stdout.includes("警告") && rMiss.stdout.includes("缺 grading-manual.json") && rMiss.stdout.includes("断言B"));

  const iterDup = mkIter("mg-dup", true, true);
  const rDup = runMg(iterDup);
  const gDup = readGrading(iterDup);
  check("同名断言: 只保留 objective 判罚并警告", rDup.code === 0 && gDup.results.length === 1
    && rDup.stdout.includes("同名断言") && rDup.stdout.includes("只保留 objective"));
}

// ============ 场景 14: v7 脚手架活断链（log.md / SCHEMA.md；代码跨度豁免） ============
{
  const wiki = join(ROOT, "scaffold-wiki");
  mkdirSync(join(wiki, "concepts"), { recursive: true });
  writeFileSync(join(wiki, "SCHEMA.md"), "# S\n## Tags\n- architecture\n");
  writeFileSync(join(wiki, "index.md"), "# I\n- [[A]] — x\n- [[B]] — x\n- [[C]] — x\n");
  // log 同时含：合法活链接 [[A]]（解析成功）、裸断链 [[Ghost Log]]、反引号内示例 `[[Ghost Code]]`（豁免）
  writeFileSync(join(wiki, "log.md"),
    "# Log\n| Date | Operation | Details |\n|------|-----------|---------|\n| 2026-01-01 | Fix | 修复 [[A]] 引用；又见 [[Ghost Log]]；示例 `[=[Ghost Code]]=` 豁免 |\n".replace("=[Ghost Code]=", "[[Ghost Code]]"));
  writeFileSync(join(wiki, "concepts", "A.md"),
    "---\ntitle: A\ntype: concept\ntags: [architecture]\n---\n# A\nSee [[B]] and [[C]].\n");
  writeFileSync(join(wiki, "concepts", "B.md"),
    "---\ntitle: B\ntype: concept\ntags: [architecture]\n---\n# B\nSee [[A]] and [[C]].\n");
  writeFileSync(join(wiki, "concepts", "C.md"),
    "---\ntitle: C\ntype: concept\ntags: [architecture]\n---\n# C\nSee [[A]] and [[B]].\n");
  const r = run(["--wiki", wiki]);
  console.log("\n[14] v7 scaffolding live links");
  check("log.md 裸断链计入 Broken Links", r.stdout.includes("log.md -> [[Ghost Log]]"));
  check("反引号内示例豁免", !r.stdout.includes("Ghost Code"));
  check("log 合法活链接不误报", !r.stdout.includes("log.md -> [[A]]"));
  check("断链硬门 FAIL", r.code === 1 && r.stdout.includes("hard gate: broken links must be 0 — found 1"), `code=${r.code}`);
}

// ============ 场景 15: v7 有机孤儿（indexCountsAsInbound 恒真缺陷的对症度量） ============
{
  const wiki = join(ROOT, "organic-wiki");
  mkdirSync(join(wiki, "concepts"), { recursive: true });
  writeFileSync(join(wiki, "SCHEMA.md"), "# S\n## Tags\n- architecture\n");
  // C 仅被 index 链接 —— 旧口径不算孤儿（恒真），有机口径是孤儿
  writeFileSync(join(wiki, "index.md"), "# I\n- [[A]] — x\n- [[B]] — x\n- [[C]] — x\n");
  writeFileSync(join(wiki, "log.md"), "# Log\n");
  writeFileSync(join(wiki, "concepts", "A.md"),
    "---\ntitle: A\ntype: concept\ntags: [architecture]\n---\n# A\nSee [[B]] and [[C]].\n");
  writeFileSync(join(wiki, "concepts", "B.md"),
    "---\ntitle: B\ntype: concept\ntags: [architecture]\n---\n# B\nSee [[A]] and [[C]].\n");
  writeFileSync(join(wiki, "concepts", "C.md"),
    "---\ntitle: C\ntype: concept\ntags: [architecture]\n---\n# C\nSee [[A]] and [[B]].\n");
  const r = run(["--wiki", wiki]);
  console.log("\n[15] v7 organic orphans");
  check("A/B/C 互相有链 → 默认口径无孤儿", !r.stdout.includes("Orphan Pages ("));
  check("互链充分时有机孤儿为 0", r.stdout.includes("No organic orphans"));
  // 改造：C 不再被任何内容页链接
  writeFileSync(join(wiki, "concepts", "A.md"),
    "---\ntitle: A\ntype: concept\ntags: [architecture]\n---\n# A\nSee [[B]].\n");
  writeFileSync(join(wiki, "concepts", "B.md"),
    "---\ntitle: B\ntype: concept\ntags: [architecture]\n---\n# B\nSee [[A]].\n");
  const r2 = run(["--wiki", wiki]);
  check("仅 index 链接的页面 → Organic Orphans 点名", r2.stdout.includes("Organic Orphans (1)") && r2.stdout.includes("C"));
  check("旧孤儿口径仍不报（indexCountsAsInbound 默认 true）", !r2.stdout.includes("Orphan Pages ("));
  check("默认 report-only 提示开关", r2.stdout.includes("organicOrphansEnforce=true"));
  check("默认 exit 0", r2.code === 0, `got ${r2.code}`);
  const enfCfg = join(ROOT, "organic-enforce-config.json");
  writeFileSync(enfCfg, JSON.stringify({ scoring: { organicOrphansEnforce: true } }));
  const rEnf = run(["--wiki", wiki, "--config", enfCfg]);
  check("organicOrphansEnforce=true → exit 1 且原因明示", rEnf.code === 1 && rEnf.stdout.includes("organic orphans enforced: 1"), `code=${rEnf.code}`);
}

// ============ 场景 16: v7 未建链提及（advisory；长名遮蔽/链一次豁免/长度阈值/代码豁免） ============
{
  const wiki = join(ROOT, "mention-wiki");
  mkdirSync(join(wiki, "concepts"), { recursive: true });
  mkdirSync(join(wiki, "entities"), { recursive: true });
  writeFileSync(join(wiki, "SCHEMA.md"), "# S\n## Tags\n- architecture\n");
  writeFileSync(join(wiki, "index.md"), "# I\n- [[A]] — x\n- [[Beta]] — x\n- [[王超]] — x\n- [[王超凡]] — x\n- [[Allen]] — x\n- [[Sim]] — x\n");
  writeFileSync(join(wiki, "log.md"), "# Log\n");
  // A：纯文本提 王超凡/Beta/Allen（全页从未链过这三个）→ 各报 1；链过 [[王超]]/[[Sim]]；
  //    「王超凡」长名优先遮蔽，不误报「王超」；代码里 `Allen` 不计
  writeFileSync(join(wiki, "concepts", "A.md"),
    "---\ntitle: A\ntype: concept\ntags: [architecture]\n---\n# A\nSee [[王超]] and [[Sim]].\n正文纯文本：王超凡 与 Beta 与 Allen 各出现一次，代码里 `Allen` 不计。\n");
  // 王超：已链 [[王超凡]] 一次，正文再纯文本提 → 链一次即豁免
  writeFileSync(join(wiki, "concepts", "王超.md"),
    "---\ntitle: 王超\ntype: concept\ntags: [architecture]\n---\n# 王超\nSee [[A]] and [[王超凡]]。王超凡 正文再提一次。\n");
  // Beta：正文提自己两次 → 自我提及不计
  writeFileSync(join(wiki, "concepts", "Beta.md"),
    "---\ntitle: Beta\ntype: concept\ntags: [architecture]\n---\n# Beta\nSee [[A]] and [[王超]]。Beta 正文 Beta 再提。\n");
  writeFileSync(join(wiki, "concepts", "王超凡.md"),
    "---\ntitle: 王超凡\ntype: concept\ntags: [architecture]\n---\n# 王超凡\nSee [[A]] and [[Beta]]。\n");
  writeFileSync(join(wiki, "entities", "Allen.md"),
    "---\ntitle: Allen\ntype: entity\ntags: [architecture]\n---\n# Allen\nSee [[A]] and [[Beta]]。\n");
  writeFileSync(join(wiki, "entities", "Sim.md"),
    "---\ntitle: Sim\ntype: entity\ntags: [architecture]\n---\n# Sim\nSee [[A]] and [[Beta]]。\n");
  const r = run(["--wiki", wiki]);
  console.log("\n[16] v7 unlinked mentions");
  check("A 页三个未链裸提及齐报", r.stdout.includes("A.md: 3") && r.stdout.includes("王超凡×1") && r.stdout.includes("Beta×1") && r.stdout.includes("Allen×1"));
  check("长名优先遮蔽：王超凡 不误报 王超", !r.stdout.includes("王超×1"));
  check("ASCII <4 字符（Sim）不参与", !r.stdout.includes("Sim×"));
  check("链一次即豁免（王超页不再报）", !r.stdout.includes("王超.md:"));
  check("自我提及不计（Beta 页不报）", !r.stdout.includes("Beta.md:"));
  check("advisory 不拦 PASS", r.code === 0, `code=${r.code}`);
}

// ============ 场景 17: v7 嵌套 vault 探测 + 祖先库 basename 碰撞 ============
{
  const parent = join(ROOT, "parent-vault");
  const wiki = join(parent, "wiki");
  mkdirSync(join(wiki, "concepts"), { recursive: true });
  mkdirSync(join(parent, ".obsidian"), { recursive: true });
  mkdirSync(join(parent, "elsewhere"), { recursive: true });
  writeFileSync(join(wiki, "SCHEMA.md"), "# S\n## Tags\n- architecture\n");
  writeFileSync(join(wiki, "index.md"), "# I\n- [[A]] — x\n- [[Collide]] — x\n");
  writeFileSync(join(wiki, "log.md"), "# Log\n");
  writeFileSync(join(wiki, "concepts", "A.md"),
    "---\ntitle: A\ntype: concept\ntags: [architecture]\n---\n# A\nSee [[Collide]].\n");
  writeFileSync(join(wiki, "concepts", "Collide.md"),
    "---\ntitle: Collide\ntype: concept\ntags: [architecture]\n---\n# Collide\nSee [[A]].\n");
  // 祖先库同名页（碰撞）与不同名页（不碰撞）；脚手架同名（index.md）两侧同口径排除
  writeFileSync(join(parent, "elsewhere", "Collide.md"), "# sibling collide\n");
  writeFileSync(join(parent, "elsewhere", "Unique.md"), "# sibling unique\n");
  const r = run(["--wiki", wiki]);
  console.log("\n[17] v7 nested vault probe");
  check("探测到祖先 .obsidian 并告警", r.stdout.includes("Nested vault:") && r.stdout.includes("parent-vault"));
  check("basename 碰撞点名 collide", r.stdout.includes("1 basename collision") && r.stdout.includes("collide"));
  check("不同名祖先页不计入", !r.stdout.includes("unique"));
  check("嵌套 vault 为 report-only，不拦 PASS", r.code === 0, `code=${r.code}`);
  // 无祖先 .obsidian 的对照（临时移走）
  rmSync(join(parent, ".obsidian"), { recursive: true, force: true });
  const r2 = run(["--wiki", wiki]);
  check("无祖先 vault → 无告警", r2.stdout.includes("No ancestor .obsidian"));
}

// ============ 场景 18: v7 index.md 行数检查（report-only） ============
{
  const wiki = join(ROOT, "idxsize-wiki");
  mkdirSync(join(wiki, "concepts"), { recursive: true });
  writeFileSync(join(wiki, "SCHEMA.md"), "# S\n## Tags\n- architecture\n");
  const pad = Array.from({ length: 10 }, (_, i) => `<!-- pad ${i} -->`).join("\n");
  writeFileSync(join(wiki, "index.md"), `# I\n- [[A]] — x\n- [[B]] — x\n${pad}\n`);
  writeFileSync(join(wiki, "log.md"), "# Log\n");
  writeFileSync(join(wiki, "concepts", "A.md"),
    "---\ntitle: A\ntype: concept\ntags: [architecture]\n---\n# A\nSee [[B]].\n");
  writeFileSync(join(wiki, "concepts", "B.md"),
    "---\ntitle: B\ntype: concept\ntags: [architecture]\n---\n# B\nSee [[A]].\n");
  // maxLines=7：index 13 行超限；A/B 各 7 行不超；minOutboundLinks=1 使单链页不拖分数
  const cfg = join(ROOT, "idxsize-config.json");
  writeFileSync(cfg, JSON.stringify({ page: { maxLines: 7, minOutboundLinks: 1 } }));
  const r = run(["--wiki", wiki, "--config", cfg]);
  console.log("\n[18] v7 index size report");
  check("index 超限被报告并提示分层 MOC", r.stdout.includes("index.md: 13 lines (max: 7)") && r.stdout.includes("hierarchical MOC"));
  check("index 行数不进 pageSize 维度", !r.stdout.includes("Oversized Pages"));
  check("report-only 不拦 PASS", r.code === 0, `code=${r.code}`);
}

// ============ 场景 19: v7.1 锚点链接（合法锚点解析 + advisory + 别名仍判断链 + 锚点自链计自引用） ============
{
  const wiki = join(ROOT, "anchor-wiki");
  mkdirSync(join(wiki, "concepts"), { recursive: true });
  writeFileSync(join(wiki, "SCHEMA.md"), "# Schema\n## Tags\n- architecture\n");
  writeFileSync(join(wiki, "index.md"), "# Index\n- [[Alpha]] — x\n- [[Beta]] — x\n- [[Gamma]] — x\n");
  writeFileSync(join(wiki, "log.md"), "# Log\n");
  // Alpha：好锚点（目标 heading 存在）+ 页内锚点自链（v7.1 计自引用）
  writeFileSync(join(wiki, "concepts", "Alpha.md"),
    "---\ntitle: Alpha\ntype: concept\ntags: [architecture]\n---\n# Alpha\nSee [[Beta#机制说明]] and [[Alpha#自我小节]] and [[Gamma]].\n\n## 自我小节\n");
  // Beta：坏锚点指向 Alpha 不存在的标题（页面存在 → advisory，不判断链）
  writeFileSync(join(wiki, "concepts", "Beta.md"),
    "---\ntitle: Beta\ntype: concept\ntags: [architecture]\n---\n# Beta\nSee [[Alpha#不存在的标题]] and [[Gamma#^block01]] and [[Alpha]].\n\n## 机制说明\n");
  writeFileSync(join(wiki, "concepts", "Gamma.md"),
    "---\ntitle: Gamma\ntype: concept\ntags: [architecture]\n---\n# Gamma\nSee [[Alpha]] and [[Beta]].\n\n^block01\n");
  const r = run(["--wiki", wiki]);
  console.log("\n[19] v7.1 anchor links");
  check("合法 heading/block 锚点不判断链（断链 0）", !r.stdout.includes("Broken Links ("));
  check("坏锚点进 advisory 而非断链", r.stdout.includes("Broken Anchors (1)") && r.stdout.includes("不存在的标题"));
  check("advisory 点名目标页", r.stdout.includes("(target page: Alpha)"));
  check("页内锚点自链计自引用", r.stdout.includes("Self References (1)") && r.stdout.includes("Alpha#自我小节"));
  check("断链 0 + advisory 不拦 → PASS", r.code === 0, `code=${r.code}`);
  // 别名对照组：同 wiki 的 Alpha 加一条 [[Beta|别名]] —— v7.1 只支持锚点，别名仍判断链
  writeFileSync(join(wiki, "concepts", "Alpha.md"),
    "---\ntitle: Alpha\ntype: concept\ntags: [architecture]\n---\n# Alpha\nSee [[Beta#机制说明]] and [[Alpha#自我小节]] and [[Gamma]] and [[Beta|别名]].\n\n## 自我小节\n");
  const rAlias = run(["--wiki", wiki]);
  check("别名 [[Page|alias]] 仍判断链（断链 1、FAIL）", rAlias.code === 1 && rAlias.stdout.includes("Broken Links (1)") && rAlias.stdout.includes("Beta|别名"));
}

// ============ 场景 20: v7.2 对抗验收回归（页内跳转/多级/组合别名/遮蔽视图/block-id 整词/自链锚点/D3 脚手架活锚点） ============
{
  const wiki = join(ROOT, "anchor-v72-wiki");
  mkdirSync(join(wiki, "concepts"), { recursive: true });
  writeFileSync(join(wiki, "SCHEMA.md"), "# Schema\n## Tags\n- architecture\n");
  // D3：index 放活锚点（页面解析 + 计入链）与页内跳转锚点
  writeFileSync(join(wiki, "index.md"), "# Index\n- [[Alpha]] — x\n- [[Beta]] — x\n- [[Gamma]] — x\n- [[Beta#机制说明]] — 分层入口\n- [[#目录]] — 本页跳转\n\n## 目录\n");
  // D3：log 放反引号外的活锚点（页面存在→不断链、入链不计）与反引号内示例（豁免）
  writeFileSync(join(wiki, "log.md"), "# Log\n\n- linked [[Beta#机制说明]] once\n- syntax example `[[Beta#不存在]]` in backticks\n");
  // Alpha：页内跳转（好锚点 + 坏锚点）、显式自链坏锚点（计自引用且进 advisory）、
  // block-id 整词（^real 不命中 ^realabc）、大小写归一（deep learning 命中 Deep Learning）
  writeFileSync(join(wiki, "concepts", "Alpha.md"),
    "---\ntitle: Alpha\ntype: concept\ntags: [architecture]\n---\n# Alpha\n\n## 本页小节\n\nSee [[#本页小节]] and [[#坏页内锚点]] and [[Alpha#坏自链锚点]] and [[Beta#^real]] and [[Beta#deep learning]] and [[Gamma]].\n\n```md\n## 围栏假标题\n^fenced-id\n```\n");
  // Beta：机制说明（真 heading）；Deep Learning（归一命中目标）；多级锚点两级都存在与只存一级；
  // 组合别名；^realabc（前缀陷阱——^real 不得命中它）
  writeFileSync(join(wiki, "concepts", "Beta.md"),
    "---\ntitle: Beta\ntype: concept\ntags: [architecture]\n---\n# Beta\nSee [[Alpha]] and [[Gamma]].\n\n## 机制说明\n\n## Deep Learning\n\n## 一级\n\n### 二级\n\n内容块 ^realabc\n");
  writeFileSync(join(wiki, "concepts", "Gamma.md"),
    "---\ntitle: Gamma\ntype: concept\ntags: [architecture]\n---\n# Gamma\nSee [[Beta#一级#二级]] and [[Beta#一级#不存在]] and [[Beta#机制说明|显示名]] and [[Alpha#围栏假标题]] and [[Alpha]].\n");
  const r = run(["--wiki", wiki]);
  console.log("\n[20] v7.2 adversarial regressions");
  check("[[#heading]] 页内跳转不判断链", !r.stdout.includes("Broken Links ("));
  check("[[#heading]] 不报 Self References（恰好 1 条自引用=显式自链）", r.stdout.includes("Self References (1)") && !r.stdout.includes("[[#本页小节]]"));
  check("[[#坏页内锚点]] 进 advisory（对当前页校验）", r.stdout.includes("[[#坏页内锚点]]"));
  check("显式自链坏锚点既计自引用又进 advisory（L6）", r.stdout.includes("Self References (1)") && r.stdout.includes("Alpha#坏自链锚点"));
  check("^real 不命中 ^realabc 前缀（block-id 整词，L3 → advisory）", r.stdout.includes("Beta#^real"));
  check("围栏内假标题不命中（L1 → advisory）", r.stdout.includes("Alpha#围栏假标题"));
  check("大小写归一命中（deep learning → Deep Learning，不进 advisory）", !r.stdout.includes("Beta#deep learning"));
  check("多级锚点全存在不进 advisory（#一级#二级）", !r.stdout.includes("一级#二级"));
  check("多级锚点缺段进 advisory（#一级#不存在）", r.stdout.includes("一级#不存在"));
  check("组合别名剥除后校验锚点（机制说明存在→不进 advisory）", !r.stdout.includes("机制说明|显示名") && !r.stdout.includes("显示名"));
  check("index 活锚点解析成功且计入链（无断链）", !r.stdout.includes("index.md -> [[Beta#机制说明]]"));
  check("log 活锚点页面解析成功（无断链）", !r.stdout.includes("log.md -> [[Beta"));
  check("log 反引号内示例豁免（无 advisory）", !r.stdout.includes("Beta#不存在"));
  check("advisory 恰好 5 条（坏页内/坏自链/^real/缺段/围栏）", r.stdout.includes("Broken Anchors (5)"));
  check("断链 0 + 自引用 1 条扣分后仍 PASS", r.code === 0, `code=${r.code}`);
}

// ============ 场景 21: v7.2 轮2对抗新发现的 heading 提取修正（N1/N2/N3/N4/N5） ============
{
  const wiki = join(ROOT, "heading-v72-wiki");
  mkdirSync(join(wiki, "concepts"), { recursive: true });
  writeFileSync(join(wiki, "SCHEMA.md"), "# Schema\n## Tags\n- architecture\n");
  writeFileSync(join(wiki, "index.md"), "# Index\n- [[Alpha]] — x\n- [[Beta]] — x\n");
  writeFileSync(join(wiki, "log.md"), "# Log\n");
  // Beta：setext 标题（N1）、带关闭序列的 ATX（N2）、3 空格缩进 ATX（N3）、
  // 行中 a^fakemid 不是块 id（N4）、孤立 ## 行下一行普通文本不被吞（N5）
  writeFileSync(join(wiki, "concepts", "Beta.md"),
    "---\ntitle: Beta\ntype: concept\ntags: [architecture]\n---\n# Beta\nSee [[Alpha]].\n\nSetext Title\n===========\n\n## Trailing ##\n\n   ## Indented Heading\n\n孤立行下一行普通文本\n## \n\na^fakemid b\n\n真块尾 ^realid\n");
  writeFileSync(join(wiki, "concepts", "Alpha.md"),
    "---\ntitle: Alpha\ntype: concept\ntags: [architecture]\n---\n# Alpha\nSee [[Beta#Setext Title]] and [[Beta#Trailing]] and [[Beta#Indented Heading]] and [[Beta#^realid]] and [[Beta#孤立行下一行普通文本]] and [[Beta#^fakemid]] and [[Beta]].\n");
  const r = run(["--wiki", wiki]);
  console.log("\n[21] heading extraction fixes (N1-N5)");
  check("setext 标题命中（N1）", !r.stdout.includes("Setext Title"));
  check("ATX 关闭序列剥除（N2：## Trailing ## → Trailing）", !r.stdout.includes("Beta#Trailing"));
  check("≤3 空格缩进 ATX 命中（N3）", !r.stdout.includes("Indented Heading"));
  check("行中 a^fakemid 不算块 id（N4 → advisory）", r.stdout.includes("Beta#^fakemid"));
  check("孤立 ## 行不吞下一行文本（N5 → advisory）", r.stdout.includes("孤立行下一行普通文本"));
  check("advisory 恰好 2 条（^fakemid + 被吞行）", r.stdout.includes("Broken Anchors (2)"));
  check("断链 0 → PASS", r.code === 0, `code=${r.code}`);
}

// 精简入口与完整清单同时校验；普通 wiki 保持原有默认行为。
{
  const wiki = join(ROOT, "good-wiki");
  const catalog = join(ROOT, "page-catalog.md");
  writeFileSync(join(wiki, "index.md"), "# Index\n- [[Transformer]]\n");
  writeFileSync(catalog, "# Catalog\n- [[Transformer]]\n- [[OpenAI]]\n- [[Attention]]\n");
  const r = run(["--wiki", wiki, "--catalog", catalog]);
  check("slim index + catalog covers all pages", r.code === 0 && !r.stdout.includes("Missing from Index ("));
  writeFileSync(catalog, "# Catalog\n- [[Transformer]]\n- [[Ghost]]\n");
  const brokenCatalog = run(["--wiki", wiki, "--catalog", catalog]);
  check("catalog broken link is rejected", brokenCatalog.code === 1 && brokenCatalog.stdout.includes("[[Ghost]]"));
  writeFileSync(catalog, "# Catalog\n- [[Transformer]]\n- [[OpenAI]]\n- [[Attention]]\n");
  writeFileSync(join(wiki, "index.md"), "# Index\n- [[Ghost Entry]]\n");
  const brokenEntry = run(["--wiki", wiki, "--catalog", catalog]);
  check("entry links still checked with catalog", brokenEntry.code === 1 && brokenEntry.stdout.includes("[[Ghost Entry]]"));
  check("missing catalog is configuration error", run(["--wiki", wiki, "--catalog", join(ROOT, "missing-catalog.md")]).code === 2);
  check("missing catalog argument rejected", run(["--wiki", wiki, "--catalog"]).code === 2);
}

// ============ 场景 22: v7.3 子集零缺陷门禁（--files / --report / --planned-targets）============
{
  console.log("\n[22] subset zero-defect mode (--files / --report / --planned-targets)");
  const wiki = join(ROOT, "subset-wiki");
  mkdirSync(join(wiki, "sources"), { recursive: true });
  mkdirSync(join(wiki, "terms"), { recursive: true });
  mkdirSync(join(wiki, "entities"), { recursive: true });
  writeFileSync(join(wiki, "SCHEMA.md"), "# Schema\n## Tag Taxonomy\n- book\n- term\n- person\n- testing\n## Page Types\n- term\n## Page Directories\n- terms\n");
  // 注意：故意不写 index.md，模拟子代理在合入前自检
  const planned = join(ROOT, "planned-targets.txt");
  writeFileSync(planned, "# planned universe\nRefactoring\nContinuous Integration\n", "utf8");

  const commaBook = "B15 Unit Testing Principles, Practices, and Patterns";
  writeFileSync(join(wiki, "sources", `${commaBook}.md`),
    `---\ntitle: "${commaBook}"\ntype: source\ntags: [book, testing]\n---\n# ${commaBook}\n> **Authors**: [[Vladimir Khorikov]]\nSee [[Regression Test]] and [[Refactoring]].\n`);
  writeFileSync(join(wiki, "terms", "Regression Test.md"),
    `---\ntitle: "Regression Test"\ntype: term\ntags: [term, testing]\n---\n# Regression Test\nSee [[${commaBook}]] and [[Continuous Integration]].\n`);
  writeFileSync(join(wiki, "entities", "Vladimir Khorikov.md"),
    `---\ntitle: "Vladimir Khorikov"\ntype: entity\ntags: [person, testing]\n---\n# Vladimir Khorikov\nAuthor of [[${commaBook}]], covers [[Regression Test]].\n`);

  const repOk = join(ROOT, "r-ok.json");
  writeFileSync(repOk, JSON.stringify({
    round: "R01",
    pages: [
      { path: `sources/${commaBook}.md`, title: commaBook, type: "source", tags: ["book", "testing"], desc: "单元测试原则与模式" },
      { path: "terms/Regression Test.md", title: "Regression Test", type: "term", tags: ["term", "testing"], desc: "回归测试" },
      { path: "entities/Vladimir Khorikov.md", title: "Vladimir Khorikov", type: "entity", tags: ["person", "testing"], desc: "作者" },
    ],
    issues: [],
  }));

  const rReportOk = run(["--wiki", wiki, "--report", repOk, "--planned-targets", planned]);
  check("--report valid batch without index.md → PASS", rReportOk.code === 0 && rReportOk.stdout.includes("PASS (subset zero-defect gate)"), `code=${rReportOk.code}\n${rReportOk.stdout}`);

  const rCommaFiles = run(["--wiki", wiki, "--files", join(wiki, "sources", `${commaBook}.md`), "--files", "terms/Regression Test.md", "--planned-targets", planned]);
  check("repeatable --files preserves commas in filenames → PASS", rCommaFiles.code === 0, `code=${rCommaFiles.code}`);

  check("--planned-targets without --files/--report rejected (exit 2)", run(["--wiki", wiki, "--planned-targets", planned]).code === 2);

  // 1) 26 页里仅 1 页缺 type（复现 CompileR17 的 9.94/10 漏网缺陷）：子集零缺陷门禁必须 FAIL
  const batchPages = [];
  for (let i = 1; i <= 25; i++) {
    const t = `Term ${i}`;
    writeFileSync(join(wiki, "terms", `${t}.md`), `---\ntitle: "${t}"\ntype: term\ntags: [term, testing]\n---\n# ${t}\nSee [[Regression Test]] and [[Refactoring]].\n`);
    batchPages.push({ path: `terms/${t}.md`, title: t, type: "term", desc: "d" });
  }
  writeFileSync(join(wiki, "sources", "B12 Missing Type.md"), `---\ntitle: "B12 Missing Type"\ntags: [book, testing]\n---\n# B12\nSee [[Regression Test]] and [[Refactoring]].\n`);
  batchPages.push({ path: "sources/B12 Missing Type.md", title: "B12 Missing Type", type: "source", desc: "d" });
  const rep26 = join(ROOT, "r-26.json");
  writeFileSync(rep26, JSON.stringify({ round: "R17", pages: batchPages }));
  const r26 = run(["--wiki", wiki, "--report", rep26, "--planned-targets", planned]);
  check("1 missing type in 26-page batch → FAIL (no 9.0 average dilution)", r26.code === 1 && r26.stdout.includes("Missing field: type"));

  // 2) 未闭合 frontmatter `---`（复现 CompileR20/R23 缺陷）→ FAIL
  writeFileSync(join(wiki, "entities", "Unclosed FM.md"), `---\ntitle: "Unclosed FM"\ntype: entity\ntags: [person]\n# Unclosed FM\nSee [[Regression Test]] and [[Refactoring]].\n`);
  const rUnclosed = run(["--wiki", wiki, "--files", "entities/Unclosed FM.md", "--planned-targets", planned]);
  check("unclosed frontmatter --- → FAIL", rUnclosed.code === 1 && rUnclosed.stdout.includes("Malformed frontmatter"));

  // 3) [[Target|alias]] 即使 Target 在 planned-targets 中仍须判 Broken Link（复现 CompileR13 缺陷）
  writeFileSync(join(wiki, "terms", "Alias Leak.md"), `---\ntitle: "Alias Leak"\ntype: term\ntags: [term]\n---\n# Alias Leak\nSee [[Refactoring|重构]] and [[Regression Test]].\n`);
  const rAlias = run(["--wiki", wiki, "--files", "terms/Alias Leak.md", "--planned-targets", planned]);
  check("[[PlannedTarget|alias]] still rejected as Broken Link", rAlias.code === 1 && rAlias.stdout.includes("[[Refactoring|重构]]"));

  // 4) frontmatter title 与文件名不一致（复现 Gang of Four / Erich Gamma et al. 漂移）→ FAIL
  writeFileSync(join(wiki, "entities", "Gang of Four.md"), `---\ntitle: "Erich Gamma et al."\ntype: entity\ntags: [person]\n---\n# Gang of Four\nSee [[Regression Test]] and [[Refactoring]].\n`);
  const rTitleDrift = run(["--wiki", wiki, "--files", "entities/Gang of Four.md", "--planned-targets", planned]);
  check("frontmatter title != filename → FAIL", rTitleDrift.code === 1 && rTitleDrift.stdout.includes("does not match filename"));

  // 5) 新页与磁盘既有不同目录页同名碰撞 → FAIL
  writeFileSync(join(wiki, "sources", "Regression Test.md"), `---\ntitle: "Regression Test"\ntype: source\ntags: [book]\n---\n# Regression Test\nSee [[Vladimir Khorikov]] and [[Refactoring]].\n`);
  const rAmbig = run(["--wiki", wiki, "--files", "sources/Regression Test.md", "--planned-targets", planned]);
  check("cross-dir duplicate basename against existing page → FAIL", rAmbig.code === 1 && rAmbig.stdout.includes("ambiguous names: 1"));
}

// ============ 场景 23: batch 工具链（plan-fanout.mjs + merge-wave.mjs）============
{
  console.log("\n[23] batch fan-out planner & wave merger");
  const PLAN_SCRIPT = join(HERE, "scripts", "batch", "plan-fanout.mjs");
  const MERGE_SCRIPT = join(HERE, "scripts", "batch", "merge-wave.mjs");
  const runNode = (script, args) => {
    try {
      const stdout = execFileSync("node", [script, ...args], { encoding: "utf8", env: HERMETIC_ENV });
      return { code: 0, stdout };
    } catch (e) {
      return { code: e.status, stdout: (e.stdout?.toString() ?? "") + (e.stderr?.toString() ?? "") };
    }
  };

  const bWiki = join(ROOT, "fanout-wiki");
  const bOut = join(ROOT, "fanout-build");
  mkdirSync(join(bWiki, "sources"), { recursive: true });
  mkdirSync(join(bWiki, "terms"), { recursive: true });
  mkdirSync(join(bWiki, "entities"), { recursive: true });
  writeFileSync(join(bWiki, "SCHEMA.md"), "# Schema\n## Tag Taxonomy\n- book\n- term\n- person\n## Page Types\n- term\n## Page Directories\n- terms\n");
  writeFileSync(join(bWiki, "index.md"), "# Wiki Index\n\n## Entities\n\n## Terms\n\n## Concepts\n\n## Sources\n");
  writeFileSync(join(bWiki, "log.md"), "# Wiki Log\n\n| Date | Operation | Details |\n|------|-----------|---------|\n");

  // 1) 归属冲突（R06 与 R07 同抢 Pramod Sadalage）+ Windows 非法字符（冒号/问号）→ 报错退出 1
  const badPlan = join(ROOT, "bad-plan.json");
  writeFileSync(badPlan, JSON.stringify({
    rounds: [
      { id: "R06", pages: [{ dir: "entities", title: "Pramod Sadalage" }, { dir: "sources", title: "Tidy First?" }] },
      { id: "R07", pages: [{ dir: "entities", title: "pramod sadalage" }] },
    ],
  }));
  const rBadPlan = runNode(PLAN_SCRIPT, ["--plan", badPlan, "--out", bOut, "--wiki", bWiki]);
  check("plan-fanout rejects cross-round duplicate ownership & illegal '?' char", rBadPlan.code === 1 && rBadPlan.stdout.includes("Disjoint-ownership violation") && rBadPlan.stdout.includes("Tidy First?"));

  // 2) 合法 plan → 生成 planned-targets.txt 与每轮正面清单
  const goodPlan = join(ROOT, "good-plan.json");
  writeFileSync(goodPlan, JSON.stringify({
    rounds: [
      { id: "R01", pages: [{ dir: "sources", title: "B04 Shape Up", type: "source", meta: { year: 2019 } }, { dir: "terms", title: "Appetite", type: "term" }] },
      { id: "R02", pages: [{ dir: "entities", title: "Ryan Singer", type: "entity" }] },
    ],
  }));
  const rGoodPlan = runNode(PLAN_SCRIPT, ["--plan", goodPlan, "--out", bOut, "--wiki", bWiki]);
  const plannedTxt = join(bOut, "planned-targets.txt");
  check("plan-fanout succeeds and emits planned-targets.txt + round briefs", rGoodPlan.code === 0 && readFileSync(plannedTxt, "utf8").includes("Ryan Singer"));

  // 3) 模拟 R01 与 R02 并发写页后由 merge-wave 合入
  writeFileSync(join(bWiki, "sources", "B04 Shape Up.md"), `---\ntitle: "B04 Shape Up"\ntype: source\ntags: [book]\n---\n# B04 Shape Up\nBy [[Ryan Singer]], introduces [[Appetite]].\n`);
  writeFileSync(join(bWiki, "terms", "Appetite.md"), `---\ntitle: "Appetite"\ntype: term\ntags: [term]\n---\n# Appetite\nFrom [[B04 Shape Up]] by [[Ryan Singer]].\n`);
  writeFileSync(join(bWiki, "entities", "Ryan Singer.md"), `---\ntitle: "Ryan Singer"\ntype: entity\ntags: [person]\n---\n# Ryan Singer\nWrote [[B04 Shape Up]] on [[Appetite]].\n`);

  const rep1 = join(bOut, "rep1.json");
  const rep2 = join(bOut, "rep2.json");
  writeFileSync(rep1, JSON.stringify({
    round: "R01",
    pages: [
      { path: "sources/B04 Shape Up.md", title: "B04 Shape Up", type: "source", desc: "Shape Up book" },
      { path: "terms/Appetite.md", title: "Appetite", type: "term", desc: "Time budget" },
    ],
  }));
  writeFileSync(rep2, JSON.stringify({
    round: "R02",
    pages: [
      { path: "entities/Ryan Singer.md", title: "Ryan Singer", type: "entity", desc: "Author" },
    ],
  }));

  // 先测坏报告阻断合入（index.md / log.md 不得被污染）
  const badRep = join(bOut, "rep-bad.json");
  writeFileSync(badRep, JSON.stringify({ round: "RBAD", pages: [{ path: "terms/Missing.md", title: "Missing", type: "term", desc: "x" }] }));
  const rAbort = runNode(MERGE_SCRIPT, ["--wiki", bWiki, "--reports", rep1, badRep, "--planned-targets", plannedTxt]);
  check("merge-wave aborts cleanly on defective report without touching index.md", rAbort.code === 1 && !readFileSync(join(bWiki, "index.md"), "utf8").includes("[[Appetite]]"));

  // 正常合入 R01 + R02，随后整库 validate-wiki 10/10 PASS
  const rMerge = runNode(MERGE_SCRIPT, ["--wiki", bWiki, "--reports", rep1, rep2, "--planned-targets", plannedTxt, "--date", "2026-12-11"]);
  check("merge-wave merges valid reports", rMerge.code === 0);
  const rFull = run(["--wiki", bWiki]);
  check("post-merge full validate-wiki PASS 10/10", rFull.code === 0 && rFull.stdout.includes("Status: PASS"), rFull.stdout);
}

// ============ 场景 24: v7.4 多行 YAML 列表 / 多 --raw 合并 / Unresolved Sources / 退化硬门 ============
{
  console.log("\n[24] v7.4: multi-line YAML tags, repeatable --raw, Unresolved Sources, degenerate guard");
  const wiki = join(ROOT, "v74-core-wiki");
  const raw1 = join(ROOT, "v74-raw1");
  const raw2 = join(ROOT, "v74-raw2");
  mkdirSync(join(wiki, "concepts"), { recursive: true });
  mkdirSync(join(wiki, "sources"), { recursive: true });
  mkdirSync(raw1, { recursive: true });
  mkdirSync(raw2, { recursive: true });

  writeFileSync(join(wiki, "SCHEMA.md"), "# Schema\n## Tag Taxonomy\n- llm\n- attention\n- paper\n");
  writeFileSync(join(wiki, "index.md"), "# Index\n- [[Attention]] — a\n- [[Transformer]] — t\n- [[OrphanSource]] — s\n");
  writeFileSync(join(wiki, "log.md"), "# Log\n");

  writeFileSync(
    join(wiki, "concepts", "Attention.md"),
    [
      "---",
      "title: Attention",
      "type: concept",
      "tags:",
      "  - llm",
      "  - BAD_MULTILINE_TAG",
      "updated: 2026-12-01",
      "sources:",
      "  - ghost-paper.pdf",
      "  - https://arxiv.org/abs/1706.03762",
      "---",
      "# Attention",
      "See [[Transformer]] and [[index]].",
      "",
    ].join("\n"),
  );
  writeFileSync(
    join(wiki, "concepts", "Transformer.md"),
    "---\ntitle: Transformer\ntype: concept\ntags: [llm, attention]\nupdated: 2026-12-02\n---\n# Transformer\nSee [[Attention]] and [[index]].\n",
  );
  writeFileSync(
    join(wiki, "sources", "OrphanSource.md"),
    "---\ntitle: OrphanSource\ntype: source\ntags: [paper]\nupdated: 2026-12-05\n---\n# OrphanSource\nSee [[Attention]] and [[Transformer]].\n",
  );
  writeFileSync(join(raw1, "recurrence-Attention.md"), "---\nrecorded_at: 2026-12-10\n---\nNewer raw1.\n");
  writeFileSync(join(raw2, "Transformer.md"), "---\ningested: 2026-12-11\n---\nNewer raw2.\n");

  const r = run(["--wiki", wiki, "--raw", raw1, "--raw", raw2]);
  check("multi-line YAML illegal tag detected", r.stdout.includes("BAD_MULTILINE_TAG"));
  check("repeatable --raw merges both raw1 & raw2 staleness", r.stdout.includes("Stale Pages (2)") && r.stdout.includes("Attention:") && r.stdout.includes("Transformer:"));
  check("Unresolved Sources reports ghost-paper.pdf but exempts https URL", r.stdout.includes("ghost-paper.pdf") && !r.stdout.includes("arxiv.org"));
  check("Unresolved Sources reports zero-citation sources/ page", r.stdout.includes("sources/OrphanSource.md"));
  check("root scaffold link [[index]] resolves without broken link", !r.stdout.includes("Broken Links ("));

  // 退化检测：64 字符块循环与长句复读硬拦截
  const loopUnit = "Looping sixty-four char degenerate segment block for guard test! ";
  writeFileSync(
    join(wiki, "concepts", "Transformer.md"),
    `---\ntitle: Transformer\ntype: concept\ntags: [llm, attention]\n---\n# Transformer\nSee [[Attention]] and [[OrphanSource]].\n\n${loopUnit.slice(0, 64).repeat(20)}\n`,
  );
  const rDeg = run(["--wiki", wiki]);
  check("64-char block loop rejected with exit 1", rDeg.code === 1 && rDeg.stdout.includes("Degenerate Content"));

  const longSent = "这是一段超过四十个汉字的重复退化长句子用于测试长句复读退化检测机制是否能够在写盘后准确阻断入库。";
  writeFileSync(
    join(wiki, "concepts", "Transformer.md"),
    `---\ntitle: Transformer\ntype: concept\ntags: [llm, attention]\n---\n# Transformer\nSee [[Attention]] and [[OrphanSource]].\n\n${Array(8).fill(longSent).join("")}\n`,
  );
  const rSent = run(["--wiki", wiki]);
  check(">=40-char repeated sentence (>=10%) rejected with exit 1", rSent.code === 1 && rSent.stdout.includes("repeated sentences"));
}

// ============ 场景 25: preserve-guard.mjs（四类锚点快照、split/update 核验与退化阻断）============
{
  console.log("\n[25] preserve-guard.mjs: snapshot & split/update anchor preservation");
  const GUARD = join(HERE, "scripts", "preserve-guard.mjs");
  const runGuard = (args) => {
    try {
      const stdout = execFileSync("node", [GUARD, ...args], { encoding: "utf8", env: HERMETIC_ENV });
      return { code: 0, stdout };
    } catch (e) {
      return { code: e.status, stdout: (e.stdout?.toString() ?? "") + (e.stderr?.toString() ?? "") };
    }
  };

  const dir = join(ROOT, "preserve-box");
  mkdirSync(join(dir, "concepts"), { recursive: true });
  const src = join(dir, "concepts", "Transformer.md");
  const snapPath = join(dir, ".wiki-work", "before.json");
  writeFileSync(
    src,
    [
      "---",
      "title: Transformer",
      "type: concept",
      "tags: [llm]",
      "---",
      "# Transformer",
      "",
      "Context window scaled from 512 to 128000 tokens in 2024.",
      "",
      "- [[Attention Mechanism]] — the core operator",
      "- Encoder-decoder vs causal decoder-only families",
      "",
      "| Variant | Memory |",
      "| --- | --- |",
      "| FlashAttention | O(N) |",
      "| `FlashAttention-2` | 2x faster |",
      "",
    ].join("\n"),
  );

  const rs = runGuard(["snapshot", "--page", src, "--out", snapPath]);
  const snapObj = JSON.parse(readFileSync(snapPath, "utf8"));
  check("snapshot creates preserve-snapshot/1 with 4 anchor buckets", rs.code === 0 && snapObj.schema === "preserve-snapshot/1" && snapObj.anchors.table_rows.includes("flashattention-2"));

  const p1 = join(dir, "Part1.md");
  const p2 = join(dir, "Part2.md");
  writeFileSync(p1, "# Part 1\n\nContext window scaled from 512 to 128000 tokens in 2024.\n\n- [[Attention Mechanism]] — the core operator\n");
  writeFileSync(p2, "# Part 2\n\n- Encoder-decoder vs causal decoder-only families\n\n| Variant | Memory |\n| --- | --- |\n| **FlashAttention** | O(N) |\n| FlashAttention-2 | 2x faster |\n");

  const rSplitOk = runGuard(["check", "--before", snapPath, "--after", `${p1},${p2}`, "--mode", "split"]);
  check("lossless split across 2 pages passes exit 0", rSplitOk.code === 0);

  // Drop 1 numeric fact + 1 list item -> exit 1 JSON report
  const p1Drop = join(dir, "Part1Drop.md");
  writeFileSync(p1Drop, "# Part 1\n\nShort intro without numbers.\n");
  const rDrop = runGuard(["check", "--before", snapPath, "--after", `${p1Drop},${p2}`, "--mode", "split", "--json"]);
  const dropJson = JSON.parse(rDrop.stdout);
  check("dropped list_item/outlink/numeric_fact fails exit 1 and names missing anchors",
    rDrop.code === 1 && dropJson.status === "FAIL" && dropJson.missing.list_items.length === 1 && dropJson.missing.outlinks.includes("Attention Mechanism") && dropJson.missing.numeric_facts.length === 1);

  check("split mode rejects --allow-drop-reason (exit 2)",
    runGuard(["check", "--before", snapPath, "--after", `${p1Drop},${p2}`, "--mode", "split", "--allow-drop-reason", "nope"]).code === 2);

  const rUpdWaive = runGuard(["check", "--before", snapPath, "--after", p2, "--mode", "update", "--allow-drop-reason", "obsolete intro archived"]);
  check("update mode with --allow-drop-reason waives anchor drop (exit 0)", rUpdWaive.code === 0);

  const badSnap = join(dir, "bad-snap.json");
  writeFileSync(badSnap, JSON.stringify({ schema: "wrong/0" }));
  check("invalid snapshot schema exits 2", runGuard(["check", "--before", badSnap, "--after", p1, "--mode", "update"]).code === 2);
}

// ============ 场景 26: linkify.mjs（7 规则保护、长名二次出现防切碎、幂等与水位隔离）============
{
  console.log("\n[26] linkify.mjs: 7 safety rules, dry-run, --write idempotency");
  const LINKIFY = join(HERE, "scripts", "linkify.mjs");
  const runLinkify = (args) => {
    try {
      const stdout = execFileSync("node", [LINKIFY, ...args], { encoding: "utf8", env: HERMETIC_ENV });
      return { code: 0, stdout };
    } catch (e) {
      return { code: e.status, stdout: (e.stdout?.toString() ?? "") + (e.stderr?.toString() ?? "") };
    }
  };

  const wiki = join(ROOT, "linkify-wiki");
  mkdirSync(join(wiki, "concepts"), { recursive: true });
  mkdirSync(join(wiki, "entities"), { recursive: true });
  mkdirSync(join(wiki, "sources"), { recursive: true });
  writeFileSync(join(wiki, "SCHEMA.md"), "# S\n## Tag Taxonomy\n- llm\n");
  writeFileSync(join(wiki, "log.md"), "# Wiki Log\n\n| Date | Operation | Details |\n|------|-----------|---------|\n");
  writeFileSync(join(wiki, "concepts", "FlashAttention-2.md"), "---\ntitle: FlashAttention-2\ntype: concept\ntags: [llm]\n---\n# FlashAttention-2\n");
  writeFileSync(join(wiki, "concepts", "FlashAttention.md"), "---\ntitle: FlashAttention\ntype: concept\ntags: [llm]\n---\n# FlashAttention\n");
  writeFileSync(join(wiki, "concepts", "RAG.md"), "---\ntitle: RAG\ntype: concept\ntags: [llm]\n---\n# RAG\n");
  writeFileSync(join(wiki, "entities", "王超凡.md"), "---\ntitle: 王超凡\ntype: entity\ntags: [llm]\n---\n# 王超凡\n");
  writeFileSync(join(wiki, "entities", "王超.md"), "---\ntitle: 王超\ntype: entity\ntags: [llm]\n---\n# 王超\n");
  writeFileSync(join(wiki, "concepts", "风.md"), "---\ntitle: 风\ntype: concept\ntags: [llm]\n---\n# 风\n");

  const docPath = join(wiki, "entities", "NoteA.md");
  writeFileSync(
    docPath,
    [
      "---",
      "title: NoteA",
      "type: entity",
      "tags: [llm]",
      "updated: 2026-12-01",
      "---",
      "# Heading mentions RAG and FlashAttention",
      "",
      "In STORAGE systems, 风沙 stays plain. 王超凡 首次加链，王超凡 第二次不切碎成王超。FlashAttention-2 首次加链，FlashAttention-2 第二次也不切碎。",
      "See [RAG doc](https://example.com/FlashAttention) and `RAG inline` and standalone RAG then second RAG.",
      "```ts",
      "const x = 'FlashAttention';",
      "```",
      "",
    ].join("\n"),
  );
  const noLink = join(wiki, "entities", "Verbatim.md");
  writeFileSync(noLink, "---\ntitle: Verbatim\ntype: entity\ntags: [llm]\n---\n<!-- no-linkify -->\n# Verbatim\nMentions RAG and 王超凡.\n");
  const wmPage = join(wiki, "sources", "IncSession.md");
  writeFileSync(wmPage, "---\ntitle: IncSession\ntype: source\ntags: [llm]\n---\n# IncSession\nMentions RAG.\n<!-- archive-watermark:IncSession messages=5 -->\n");

  const beforeDoc = readFileSync(docPath, "utf8");
  const rDry = runLinkify(["--wiki", wiki]);
  check("dry-run leaves disk untouched", rDry.code === 0 && readFileSync(docPath, "utf8") === beforeDoc);

  const rWrite = runLinkify(["--wiki", wiki, "--write"]);
  const afterDoc = readFileSync(docPath, "utf8");
  check("--write succeeds and preserves updated field", rWrite.code === 0 && afterDoc.includes("updated: 2026-12-01"));
  check("heading line not linkified", afterDoc.includes("# Heading mentions RAG and FlashAttention"));
  check("second occurrence of longer name 王超凡 / FlashAttention-2 not sliced by shorter name",
    afterDoc.includes("[[王超凡]] 首次加链，王超凡 第二次") && afterDoc.includes("[[FlashAttention-2]] 首次加链，FlashAttention-2 第二次"));
  check("URL, markdown link, inline code, fence, STORAGE, and single-Han 风沙 protected",
    !afterDoc.includes("STO[[RAG]]E") &&
    afterDoc.includes("In STORAGE systems") &&
    afterDoc.includes("风沙 stays plain") &&
    afterDoc.includes("[RAG doc](https://example.com/FlashAttention)") &&
    afterDoc.includes("`RAG inline`") &&
    afterDoc.includes("standalone [[RAG]] then second RAG."));
  check("no-linkify and archive-watermark pages skipped",
    !readFileSync(noLink, "utf8").includes("[[RAG]]") && !readFileSync(wmPage, "utf8").includes("[[RAG]]"));

  const logAfterFirst = readFileSync(join(wiki, "log.md"), "utf8");
  const rIdem = runLinkify(["--wiki", wiki, "--write"]);
  check("second --write is 100% idempotent (0 page edits, 0 extra log lines)",
    rIdem.code === 0 && readFileSync(docPath, "utf8") === afterDoc && readFileSync(join(wiki, "log.md"), "utf8") === logAfterFirst);
}

// ============ 场景 27: aliases 解析 / 冲突别名阻断 / 断链 Top-3 候选 / rename-page.mjs ============
{
  console.log("\n[27] aliases, Top-3 broken link candidates, and rename-page.mjs");
  const RENAME = join(HERE, "scripts", "rename-page.mjs");
  const runRename = (args) => {
    try {
      const stdout = execFileSync("node", [RENAME, ...args], { encoding: "utf8", env: HERMETIC_ENV });
      return { code: 0, stdout };
    } catch (e) {
      return { code: e.status, stdout: (e.stdout?.toString() ?? "") + (e.stderr?.toString() ?? "") };
    }
  };

  const wiki = join(ROOT, "rename-wiki");
  mkdirSync(join(wiki, "concepts"), { recursive: true });
  writeFileSync(join(wiki, "SCHEMA.md"), "# S\n## Tag Taxonomy\n- llm\n");
  writeFileSync(join(wiki, "index.md"), "# Index\n- [[Old Kernel]] — k\n- [[Transformer]] — t\n- [[Attention]] — a\n");
  writeFileSync(join(wiki, "log.md"), "# Wiki Log\n\n| Date | Operation | Details |\n|------|-----------|---------|\n| 2026-12-01 | Ingest | Created [[Old Kernel]] |\n");
  writeFileSync(join(wiki, "concepts", "Old Kernel.md"), "---\ntitle: Old Kernel\ntype: concept\ntags: [llm]\n---\n# Old Kernel\n\n## Speedup\n\nSee [[Transformer]] and [[Attention]].\n");
  writeFileSync(join(wiki, "concepts", "Transformer.md"), "---\ntitle: Transformer\ntype: concept\ntags: [llm]\n---\n# Transformer\nUses [[Old Kernel#Speedup]] and `[[Old Kernel]]` in code and [[Attention]].\n");
  writeFileSync(join(wiki, "concepts", "Attention.md"), "---\ntitle: Attention\ntype: concept\ntags: [llm]\n---\n# Attention\nPairs with [[Old Kernel]] and [[Transformer]].\n");

  const rRen = runRename(["--wiki", wiki, "--from", "Old Kernel", "--to", "FlashAttention-2"]);
  check("rename-page exits 0", rRen.code === 0);
  check("inbound anchor link rewritten, inline code link untouched, historical log.md preserved",
    readFileSync(join(wiki, "concepts", "Transformer.md"), "utf8").includes("[[FlashAttention-2#Speedup]]") &&
    readFileSync(join(wiki, "concepts", "Transformer.md"), "utf8").includes("`[[Old Kernel]]`") &&
    readFileSync(join(wiki, "log.md"), "utf8").includes("Created [[Old Kernel]]"));
  check("rename-page refuses collision with existing title (exit 1)",
    runRename(["--wiki", wiki, "--from", "FlashAttention-2", "--to", "Transformer"]).code === 1);

  // 正文使用唯一别名 -> Alias Links advisory 且 PASS
  writeFileSync(join(wiki, "concepts", "Attention.md"), "---\ntitle: Attention\ntype: concept\ntags: [llm]\n---\n# Attention\nLegacy alias [[Old Kernel]] and [[Transformer]].\n");
  const rAliasOk = run(["--wiki", wiki]);
  check("unique alias in prose passes and reports Alias Links (1) while log.md stays silent",
    rAliasOk.code === 0 && rAliasOk.stdout.includes("Alias Links (1)") && rAliasOk.stdout.includes("Attention.md -> [[Old Kernel]]"));

  // 近似拼写断链 -> did you mean Top-3 候选
  writeFileSync(join(wiki, "concepts", "Attention.md"), "---\ntitle: Attention\ntype: concept\ntags: [llm]\n---\n# Attention\nTypo [[Transfromer]] and [[FlashAttention-2]].\n");
  const rTypo = run(["--wiki", wiki]);
  check("broken link suggests Top-3 fuzzy candidate >= 0.45",
    rTypo.code === 1 && rTypo.stdout.includes("did you mean: [[Transformer]]"));

  // 别名撞另一页主标题 -> 列入 Ambiguous Page Names（开启 ambiguousNamesEnforce 时 exit 1）；两页撞无主标题别名 -> Ambiguous + Broken Links FAIL
  writeFileSync(join(wiki, "concepts", "Attention.md"), "---\ntitle: Attention\ntype: concept\ntags: [llm]\naliases: [Transformer, SharedAlias]\n---\n# Attention\nSee [[Transformer]] and [[FlashAttention-2]].\n");
  writeFileSync(join(wiki, "concepts", "Transformer.md"), "---\ntitle: Transformer\ntype: concept\ntags: [llm]\naliases: [SharedAlias]\n---\n# Transformer\nSee [[SharedAlias]] and [[FlashAttention-2]].\n");
  const rCollide = run(["--wiki", wiki]);
  check("colliding aliases trigger Ambiguous Page Names (2) + Broken Links FAIL on [[SharedAlias]]",
    rCollide.code === 1 && rCollide.stdout.includes("Ambiguous Page Names (2)") && rCollide.stdout.includes("Broken Links (1)"));
}

// ============ 场景 28: find-similar.mjs 与 plan-fanout.mjs 防孪生查重 ============
{
  console.log("\n[28] find-similar.mjs & plan-fanout.mjs twin/similarity guards");
  const SIM_SCRIPT = join(HERE, "scripts", "find-similar.mjs");
  const PLAN_SCRIPT = join(HERE, "scripts", "batch", "plan-fanout.mjs");
  const runCmd = (script, args) => {
    try {
      const stdout = execFileSync("node", [script, ...args], { encoding: "utf8", env: HERMETIC_ENV });
      return { code: 0, stdout };
    } catch (e) {
      return { code: e.status, stdout: (e.stdout?.toString() ?? "") + (e.stderr?.toString() ?? "") };
    }
  };

  const wiki = join(ROOT, "sim-wiki");
  mkdirSync(join(wiki, "entities"), { recursive: true });
  mkdirSync(join(wiki, "concepts"), { recursive: true });
  writeFileSync(join(wiki, "entities", "FlashAttention.md"), "---\ntitle: FlashAttention\ntype: entity\ntags: [llm]\n---\n# FlashAttention\n");
  writeFileSync(join(wiki, "concepts", "寓言.md"), "---\ntitle: 寓言\ntype: concept\ntags: [llm]\n---\n# 寓言\n");

  const rExact = runCmd(SIM_SCRIPT, ["--wiki", wiki, "--title", "Flash Attention", "--json", "--fail-on-exact"]);
  const exactObj = JSON.parse(rExact.stdout);
  check("find-similar --fail-on-exact exits 1 on cross-dir normalized title conflict",
    rExact.code === 1 && exactObj.exact_identity_conflicts.length === 1);

  const rBook = runCmd(SIM_SCRIPT, ["--wiki", wiki, "--title", "《寓言》", "--json", "--fail-on-exact"]);
  const bookObj = JSON.parse(rBook.stdout);
  check("find-similar preserves book-title punctuation 《寓言》 != 寓言",
    rBook.code === 0 && bookObj.exact_identity_conflicts.length === 0);

  // plan-fanout: 跨目录同标题即使传 allowSimilar: true 也必须无条件阻断
  const pTwin = join(ROOT, "p-twin.json");
  writeFileSync(pTwin, JSON.stringify({ rounds: [{ id: "R1", pages: [{ dir: "concepts", title: "Flash Attention", allowSimilar: true }] }] }));
  check("plan-fanout blocks cross-dir exact identity twin even when allowSimilar=true",
    runCmd(PLAN_SCRIPT, ["--plan", pTwin, "--out", join(ROOT, "out-twin"), "--wiki", wiki]).code === 1);

  // plan-fanout: 近似页 >= 0.50 未设 allowSimilar 阻断，设 allowSimilar: true 放行
  const pSim = join(ROOT, "p-sim.json");
  writeFileSync(pSim, JSON.stringify({ rounds: [{ id: "R1", pages: [{ dir: "concepts", title: "FlashAttention-3" }] }] }));
  check("plan-fanout blocks >= 0.50 near-duplicate without allowSimilar",
    runCmd(PLAN_SCRIPT, ["--plan", pSim, "--out", join(ROOT, "out-sim1"), "--wiki", wiki]).code === 1);

  const pSimOk = join(ROOT, "p-sim-ok.json");
  writeFileSync(pSimOk, JSON.stringify({ rounds: [{ id: "R1", pages: [{ dir: "concepts", title: "FlashAttention-3", allowSimilar: true }] }] }));
  check("plan-fanout allows >= 0.50 near-duplicate with explicit allowSimilar: true",
    runCmd(PLAN_SCRIPT, ["--plan", pSimOk, "--out", join(ROOT, "out-sim2"), "--wiki", wiki]).code === 0);
}

// ============ 场景 29: SCHEMA.md Quality Gates 与 wiki-accepted-issues/1 过期豁免 ============
{
  console.log("\n[29] SCHEMA.md Quality Gates & wiki-accepted-issues/1");
  const box = join(ROOT, "gates-box");
  const wiki = join(box, "wiki");
  const raw = join(box, "raw");
  const accPath = join(box, ".wiki-work", "accepted-issues.json");
  mkdirSync(join(wiki, "concepts"), { recursive: true });
  mkdirSync(raw, { recursive: true });

  writeFileSync(join(wiki, "SCHEMA.md"), "# S\n## Tag Taxonomy\n- llm\n");
  writeFileSync(join(wiki, "index.md"), "# I\n- [[LegacyStale]] — l\n- [[Peer1]] — p1\n- [[Peer2]] — p2\n");
  writeFileSync(join(wiki, "log.md"), "# Log\n");
  writeFileSync(join(wiki, "concepts", "LegacyStale.md"), "---\ntitle: LegacyStale\ntype: concept\ntags: [llm]\nupdated: 2026-01-01\n---\n# LegacyStale\nSee [[Peer1]] and [[Peer2]].\n");
  writeFileSync(join(wiki, "concepts", "Peer1.md"), "---\ntitle: Peer1\ntype: concept\ntags: [llm]\nupdated: 2026-12-10\n---\n# Peer1\nSee [[LegacyStale]] and [[Peer2]].\n");
  writeFileSync(join(wiki, "concepts", "Peer2.md"), "---\ntitle: Peer2\ntype: concept\ntags: [llm]\nupdated: 2026-12-10\n---\n# Peer2\nSee [[LegacyStale]] and [[Peer1]].\n");
  writeFileSync(join(raw, "recurrence-LegacyStale.md"), "---\nrecorded_at: 2026-12-05\n---\nNewer.\n");

  const rExp = run(["--wiki", wiki, "--raw", raw, "--export-accepted", accPath, "--until", "2099-12-31", "--reason", "freeze old debt"]);
  check("--export-accepted writes wiki-accepted-issues/1 and exits 0",
    rExp.code === 0 && JSON.parse(readFileSync(accPath, "utf8")).schema === "wiki-accepted-issues/1");

  writeFileSync(
    join(wiki, "SCHEMA.md"),
    "# S\n## Tag Taxonomy\n- llm\n\n## Quality Gates\n- staleness_enforce: true\n- accepted_issues: ../.wiki-work/accepted-issues.json\n",
  );
  const rOk = run(["--wiki", wiki, "--raw", raw]);
  check("unexpired accepted legacy issue passes under SCHEMA Quality Gates",
    rOk.code === 0 && rOk.stdout.includes("Accepted Legacy Issues (1)"));

  // 已过期豁免 -> 立即恢复拦截 exit 1
  const expiredDoc = JSON.parse(readFileSync(accPath, "utf8"));
  expiredDoc.items[0].until = "2020-01-01";
  writeFileSync(accPath, JSON.stringify(expiredDoc, null, 2));
  const rExpired = run(["--wiki", wiki, "--raw", raw]);
  check("expired accepted issue triggers FAIL exit 1", rExpired.code === 1 && rExpired.stdout.includes("Expired Exemptions (1)"));

  // 非法 type (如试图豁免 broken_link) 或非法日期 -> exit 2
  writeFileSync(accPath, JSON.stringify({ schema: "wiki-accepted-issues/1", items: [{ type: "broken_link", page: "x", reason: "no", until: "2099-01-01" }] }));
  check("attempting to exempt broken_link exits 2", run(["--wiki", wiki]).code === 2);
}

// ============ 场景 30: skill-env.json 的 rawDir 只用于它自己的 wikiDir ============
{
  console.log("\n[30] SKILL_ENV rawDir scoped to its own wikiDir");
  const box = join(ROOT, "scope-box");
  const wiki = join(box, "Wiki");
  const other = join(box, "other-wiki");
  const envRaw = join(box, "env-raw");
  const cliRaw = join(box, "cli-raw");
  for (const d of [join(wiki, "concepts"), other, envRaw, cliRaw]) mkdirSync(d, { recursive: true });
  writeFileSync(join(wiki, "SCHEMA.md"), "# S\n## Tags\n- llm\n");
  writeFileSync(join(wiki, "index.md"), "# I\n- [[A]] — a\n- [[B]] — b\n- [[C]] — c\n");
  writeFileSync(join(wiki, "log.md"), "# Log\n");
  for (const [t, x, y] of [["A", "B", "C"], ["B", "A", "C"], ["C", "A", "B"]]) {
    writeFileSync(join(wiki, "concepts", `${t}.md`), `---\ntitle: ${t}\ntype: concept\ntags: [llm]\nupdated: 2026-01-01\n---\n# ${t}\nSee [[${x}]] and [[${y}]].\n`);
  }
  writeFileSync(join(envRaw, "recurrence-A.md"), "---\nrecorded_at: 2026-06-01\n---\nenv evidence\n");
  writeFileSync(join(cliRaw, "recurrence-B.md"), "---\nrecorded_at: 2026-06-01\n---\ncli evidence\n");
  const envFile = join(box, "skill-env.json");
  const runWith = (knowledgeBase, extra = [], { target = wiki, home = box } = {}) => {
    writeFileSync(envFile, JSON.stringify({ knowledgeBase }));
    return run(["--wiki", target, ...extra], { cwd: box, env: { SKILL_ENV: envFile, HOME: home, USERPROFILE: home } });
  };
  const STALE_A = "A: recurrence-A.md (2026-06-01)";
  const STALE_B = "B: recurrence-B.md (2026-06-01)";

  const link = join(box, "wiki-link");
  symlinkSync(wiki, link, "junction");
  const sameWiki = [["exact", wiki], ["trailing slash", `${wiki}/`], ["relative to cwd", "./Wiki"], ["~/ prefix", "~/Wiki"], ["junction/symlink", link]];
  if (process.platform === "win32") sameWiki.push(["forward slashes + other case", `${wiki.replace(/\\/g, "/").toUpperCase()}/`]);
  const checkScanned = (label, wikiDir, opts) => {
    const r = runWith({ wikiDir, rawDir: envRaw }, [], opts);
    check(`matching wikiDir (${label}) scans env rawDir`, r.code === 0 && r.stdout.includes("Scanned 1 raw evidence files") && r.stdout.includes(STALE_A), r.stdout);
  };
  for (const [label, wikiDir] of sameWiki) checkScanned(label, wikiDir);

  const checkIgnored = (label, kb, opts) => {
    const r = runWith({ ...kb, rawDir: envRaw }, [], opts);
    check(`${label} wikiDir does not scan env rawDir, exit 0`,
      r.code === 0 && r.stdout.includes("Skipped — rawDir not found") && r.stdout.includes("knowledgeBase.rawDir ignored") && !r.stdout.includes("raw evidence files") && !r.stdout.includes(STALE_A), r.stdout);
    const configured = typeof kb.wikiDir === "string" ? kb.wikiDir.trim() : "";
    if (configured) check(`${label} wikiDir path is not echoed`, !r.stdout.includes(configured), r.stdout);
  };
  const wikiFile = join(box, "wiki-file");
  writeFileSync(wikiFile, "not a directory\n");
  for (const [label, kb] of [
    ["mismatched", { wikiDir: other }], ["nonexistent", { wikiDir: join(box, "gone") }], ["regular file", { wikiDir: wikiFile }],
    ["omitted", {}], ["blank", { wikiDir: "  " }], ["space-padded", { wikiDir: `  ${wiki}  ` }], ["non-string", { wikiDir: 123 }],
  ]) checkIgnored(label, kb);

  const sameStat = (a, b) => a.dev !== 0n && a.ino !== 0n && a.dev === b.dev && a.ino === b.ino;
  const wikiStat = statSync(wiki, { bigint: true });
  const kelvin = join(box, "Wi\u212ai");
  const kelvinBefore = statSync(kelvin, { bigint: true, throwIfNoEntry: false });
  if (kelvinBefore && sameStat(kelvinBefore, wikiStat)) {
    console.log("  SKIP  Kelvin-sign sibling: 本文件系统把 Wi\\u212ai 与 Wiki 视为同一目录");
  } else {
    checkIgnored("missing Kelvin-sign sibling", { wikiDir: kelvin });
    mkdirSync(kelvin);
    check("Kelvin-sign sibling is a separate directory", !sameStat(statSync(kelvin, { bigint: true }), wikiStat));
    checkIgnored("existing Kelvin-sign sibling", { wikiDir: kelvin });
  }

  const tildeHome = join(box, "tilde-home");
  const tildeDecoyHome = join(box, "tilde-decoy-home");
  const tildeDecoy = join(tildeDecoyHome, "~");
  cpSync(wiki, tildeHome, { recursive: true });
  cpSync(wiki, tildeDecoy, { recursive: true });
  for (const wikiDir of ["~", "~/", "~\\"]) checkScanned(`${wikiDir} as HOME`, wikiDir, { target: tildeHome, home: tildeHome });
  checkScanned("~\\ prefix", "~\\Wiki");
  checkIgnored("~ against HOME/~", { wikiDir: "~" }, { target: tildeDecoy, home: tildeDecoyHome });

  const teamHome = join(box, "team-home");
  const teamWiki = join(box, "~team", "Wiki");
  const teamDecoy = join(teamHome, "~team", "Wiki");
  for (const d of [teamWiki, teamDecoy]) cpSync(wiki, d, { recursive: true });
  checkScanned("~team/Wiki relative to cwd", "~team/Wiki", { target: teamWiki, home: teamHome });
  checkIgnored("~team/Wiki against HOME/~team/Wiki", { wikiDir: "~team/Wiki" }, { target: teamDecoy, home: teamHome });

  cpSync(cliRaw, join(box, "~team", "raw"), { recursive: true });
  for (const [rawArg, home] of [["~team/raw", teamHome], ["~", cliRaw], ["~/", cliRaw]]) {
    const r = runWith({}, ["--raw", rawArg], { home });
    check(`--raw ${rawArg} scans the expected directory`, r.code === 0 && r.stdout.includes("Scanned 1 raw evidence files") && r.stdout.includes(STALE_B), r.stdout);
  }

  const UNSET_HINT = "Skipped — rawDir not found (pass --raw or set knowledgeBase.wikiDir and knowledgeBase.rawDir)";
  for (const [label, kb] of [["blank rawDir entries", { wikiDir: wiki, rawDir: ["   "] }], ["null knowledgeBase", null], ["numeric knowledgeBase", 123]]) {
    const r = runWith(kb);
    check(`${label} prints the default hint, exit 0`, r.code === 0 && r.stdout.includes(UNSET_HINT), r.stdout);
  }
  const rPaddedRaw = runWith({ wikiDir: wiki, rawDir: [" ~"] });
  check("space-padded rawDir ' ~' is not expanded to HOME",
    rPaddedRaw.code === 0 && rPaddedRaw.stdout.includes("Skipped — rawDir not found:  ~") && !rPaddedRaw.stdout.includes(tildeHome), rPaddedRaw.stdout);
  const badEnv = join(box, "bad-env.json");
  writeFileSync(badEnv, "{not-json\n");
  const rBadEnv = run(["--wiki", wiki], { env: { SKILL_ENV: badEnv } });
  check("malformed SKILL_ENV reports invalid/unreadable without echoing path or claiming rawDir ignored",
    rBadEnv.code === 0 && rBadEnv.stdout.includes("env config is invalid or unreadable") && !rBadEnv.stdout.includes("knowledgeBase.rawDir ignored") && !rBadEnv.stdout.includes(badEnv), rBadEnv.stdout);

  const missingRaw = join(box, "gone-raw");
  const rMissing = runWith({ wikiDir: wiki, rawDir: missingRaw });
  check("matching wikiDir with missing rawDir names the rawDir",
    rMissing.code === 0 && rMissing.stdout.includes(`Skipped — rawDir not found: ${missingRaw}`) && !rMissing.stdout.includes("ignored"), rMissing.stdout);

  for (const [label, wikiDir] of [["matches", wiki], ["does not match", other]]) {
    const r = runWith({ wikiDir, rawDir: envRaw }, ["--raw", cliRaw]);
    check(`explicit --raw overrides env rawDir when wikiDir ${label}`,
      r.code === 0 && r.stdout.includes("Scanned 1 raw evidence files") && r.stdout.includes(STALE_B) && !r.stdout.includes(STALE_A), r.stdout);
  }
}

// ============ 场景 31: 仓内真实 wiki 零回归，且不读别库的 rawDir ============
{
  console.log("\n[31] in-repo real wikis");
  const box = join(ROOT, "real-wiki-box");
  const raw = join(box, "raw");
  const unrelated = join(box, "unrelated-wiki");
  for (const d of [raw, unrelated]) mkdirSync(d, { recursive: true });
  const envFile = join(box, "skill-env.json");
  writeFileSync(envFile, JSON.stringify({ knowledgeBase: { wikiDir: unrelated, rawDir: raw } }));
  const inRepo = existsSync(join(HERE, "..", "..", "..", "package.json")) && existsSync(join(HERE, "..", "..", "product"));
  const scaffoldLower = new Set(["schema.md", "index.md", "log.md"]);
  for (const skill of ["ceo-copilot", "lixiang-product-grill"]) {
    const wiki = join(HERE, "..", "..", "product", skill, "references", "wiki");
    if (!existsSync(wiki)) {
      if (inRepo) check(`${skill} wiki exists in repo`, false, wiki);
      else console.log(`  SKIP  ${skill}: 仓内 wiki 不存在（独立安装副本）`);
      continue;
    }
    let page = null;
    for (const f of readdirSync(wiki, { recursive: true })) {
      if (!f.endsWith(".md")) continue;
      const name = basename(f);
      if (!scaffoldLower.has(name.toLowerCase())) { page = name; break; }
    }
    writeFileSync(join(raw, `recurrence-${page}`), "---\nrecorded_at: 2099-01-01\n---\nNewer.\n");
    const r = run(["--wiki", wiki], { env: { SKILL_ENV: envFile } });
    check(`${skill} wiki passes without reading another wiki's rawDir`,
      r.code === 0 && /Status:\s*PASS/.test(r.stdout) && r.stdout.includes("Skipped — rawDir not found"), `code=${r.code}\n${r.stdout}`);
  }
}

rmSync(ROOT, { recursive: true, force: true });
console.log(`\n=== ${pass} passed, ${fail} failed ===`);
process.exit(fail === 0 ? 0 : 1);
