#!/usr/bin/env node
// run-tests.mjs — doc-phrasing 回归测试（升级/改动后必跑）
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SKILL_DIR = dirname(fileURLToPath(import.meta.url));
const LINT_SCRIPT = join(SKILL_DIR, "scripts", "lint-doc.mjs");
const FIXTURES = join(SKILL_DIR, "fixtures");

let pass = 0;
let fail = 0;
function check(name, cond, detail = "") {
  if (cond) {
    pass++;
    console.log(`  ok  ${name}`);
  } else {
    fail++;
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function runLint(args) {
  try {
    const stdout = execFileSync(process.execPath, [LINT_SCRIPT, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { code: 0, stdout, stderr: "" };
  } catch (err) {
    return {
      code: typeof err.status === "number" ? err.status : 1,
      stdout: err.stdout ? String(err.stdout) : "",
      stderr: err.stderr ? String(err.stderr) : "",
    };
  }
}

// 1. 技能结构契约（AC-1 / AC-7 / 2026-12-28 极简薄层约束）
const skillMd = readFileSync(join(SKILL_DIR, "SKILL.md"), "utf8");
const habitsPath = join(SKILL_DIR, "my-writing-habits.md");
const samplesPath = join(SKILL_DIR, "references", "voice-samples.md");
const designMd = readFileSync(join(SKILL_DIR, "references", "design.md"), "utf8");
const casesMd = readFileSync(join(SKILL_DIR, "references", "before-after-cases.md"), "utf8");
const openaiYaml = readFileSync(join(SKILL_DIR, "agents", "openai.yaml"), "utf8");

const countLines = (text) => text.replace(/\r?\n$/, "").split(/\r?\n/).length;

check("SKILL.md 含合法 name 与 description 且无待办占位",
  /^---\r?\nname: doc-phrasing\r?\ndescription: /m.test(skillMd) && !skillMd.includes("[TODO"));
check("SKILL.md 行数 ≤ 50", countLines(skillMd) <= 50, `actual=${countLines(skillMd)}`);
check("my-writing-habits.md 存在、行数 ≤ 60 且含三栏（不动/硬偏好/踩坑必避）",
  existsSync(habitsPath) && (() => {
    const h = readFileSync(habitsPath, "utf8");
    return countLines(h) <= 60 && h.includes("## 不动") && h.includes("## 硬偏好") && h.includes("## 踩坑必避");
  })(),
  existsSync(habitsPath) ? `lines=${countLines(readFileSync(habitsPath, "utf8"))}` : "missing");
check("references/voice-samples.md 存在、含三体裁样文且标明严禁搬运旧事实",
  existsSync(samplesPath) && (() => {
    const s = readFileSync(samplesPath, "utf8");
    return s.includes("严禁搬运") && s.includes('genre="weekly-top1-3"') && s.includes('genre="weekly-top4-5"') && s.includes('genre="formal-report"');
  })());
check("SKILL.md 引用资源全部存在",
  existsSync(LINT_SCRIPT)
  && existsSync(habitsPath)
  && existsSync(samplesPath)
  && existsSync(join(SKILL_DIR, "references", "before-after-cases.md"))
  && existsSync(join(SKILL_DIR, "references", "design.md")));
check("无孤儿占位 README.md", !existsSync(join(SKILL_DIR, "references", "README.md")));
check("design.md 四节齐全且声明语境触发",
  designMd.includes("## 意图与触发场景")
  && designMd.includes("## 设计取舍")
  && designMd.includes("## 验收条件")
  && designMd.includes("## 迭代记录")
  && designMd.includes("触发模式：语境触发"));
check("before-after-cases.md 覆盖 5 类改写标尺",
  casesMd.includes("## 1.") && casesMd.includes("## 5."));
check("openai.yaml 声明 display_name 与 $doc-phrasing",
  openaiYaml.includes('display_name: "doc-phrasing"')
  && openaiYaml.includes("$doc-phrasing"));

// 2. AC-2: 干净文档通过 + JSON 契约 + 真实耗时不误报 + 代码块 TODO 不误报
const cleanRes = runLint([
  join(FIXTURES, "pass-clean.md"),
  "--max-body-h2", "3",
  "--max-body-han", "500",
  "--forbid", "Apeego,一口价",
  "--forbid-body", "$650",
  "--require", "29.5 分钟,81 分",
  "--json",
]);
check("AC-2 干净文档返回退出码 0", cleanRes.code === 0, cleanRes.stderr || cleanRes.stdout);
let cleanJson = null;
try {
  cleanJson = JSON.parse(cleanRes.stdout);
} catch {
  cleanJson = null;
}
check("AC-2 JSON 输出符合 schemaVersion=1 且统计准确",
  Boolean(cleanJson)
  && cleanJson.ok === true
  && cleanJson.schemaVersion === 1
  && cleanJson.stats.bodyH2 === 3
  && cleanJson.stats.allH2 === 4
  && cleanJson.stats.hasAppendix === true
  && cleanJson.blocking.length === 0
  && cleanJson.warnings.length === 0,
  cleanRes.stdout);

// 3. AC-3: 脚手架 / 占位符 / 口播时长 / Part 标题 / emoji / 含逗号精确禁词全拦截
const badRes = runLint([
  join(FIXTURES, "fail-scaffold.md"),
  "--forbid", "Apeego",
  "--forbid-exact", "531,000",
  "--json",
]);
check("AC-3 含脚手架文档返回退出码 1", badRes.code === 1);
const badJson = JSON.parse(badRes.stdout);
const badRules = new Set(badJson.blocking.map((x) => x.rule));
const badMatches = badJson.blocking.map((x) => x.match);
check("AC-3 命中 placeholder / presenter-cue / author-scaffold / part-heading / emoji / forbid",
  badRules.has("placeholder")
  && badRules.has("presenter-cue")
  && badRules.has("author-scaffold")
  && badRules.has("part-heading")
  && badRules.has("emoji")
  && badRules.has("forbid"),
  JSON.stringify([...badRules]));
check("AC-3 --forbid-exact 精确拦截含逗号金额 531,000",
  badMatches.includes("531,000") && badMatches.includes("Apeego"),
  JSON.stringify(badMatches));
check("AC-3 不再输出主观文风黑名单告警（仅保留确定性阻断门禁）",
  badJson.warnings.length === 0,
  JSON.stringify(badJson.warnings));

// 4. AC-4: 章节上限、字数上限、必含词缺失、--forbid-body 作用域与退出码 2 参数校验
const limitRes = runLint([
  join(FIXTURES, "pass-clean.md"),
  "--max-body-h2", "2",
  "--max-body-han", "10",
  "--require", "不存在的必含词",
  "--forbid-body", "医院楼",
  "--json",
]);
check("AC-4 超限与缺必含词返回退出码 1", limitRes.code === 1);
const limitRules = new Set(JSON.parse(limitRes.stdout).blocking.map((x) => x.rule));
check("AC-4 全部触发 max-body-h2 / max-body-han / require / forbid-body",
  limitRules.has("max-body-h2")
  && limitRules.has("max-body-han")
  && limitRules.has("require")
  && limitRules.has("forbid-body"),
  JSON.stringify([...limitRules]));

const missingFileRes = runLint([join(FIXTURES, "does-not-exist.md")]);
check("AC-4 文件不存在返回退出码 2", missingFileRes.code === 2);

const badArgRes = runLint(["--unknown-flag"]);
check("AC-4 非法参数返回退出码 2", badArgRes.code === 2);

const helpRes = runLint(["--help"]);
check("AC-4 --help 返回退出码 0", helpRes.code === 0 && helpRes.stdout.includes("用法:"));

// 5. AC-5: 无脚手架文档不再被主观官话/过渡列黑名单误拦，--fail-on-warn 兼容保留
const warnDefault = runLint([join(FIXTURES, "warn-only.md"), "--json"]);
const warnStrict = runLint([join(FIXTURES, "warn-only.md"), "--fail-on-warn", "--json"]);
check("AC-5 无脚手架文档退出码 0 且不产生主观文风告警",
  warnDefault.code === 0 && JSON.parse(warnDefault.stdout).warnings.length === 0);
check("AC-5 兼容保留 --fail-on-warn 参数且无误阻断", warnStrict.code === 0);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
