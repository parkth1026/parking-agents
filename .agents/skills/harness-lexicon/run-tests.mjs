#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SKILL_DIR = dirname(fileURLToPath(import.meta.url));
let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
  if (condition) {
    passed++;
    console.log(`  ok  ${name}`);
  } else {
    failed++;
    console.error(`FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function runScript(scriptRel, args = [], extraEnv = {}) {
  const res = spawnSync(process.execPath, [join(SKILL_DIR, scriptRel), ...args], {
    cwd: SKILL_DIR,
    env: { ...process.env, ...extraEnv },
    encoding: "utf8",
    windowsHide: true,
  });
  return {
    code: res.status ?? 1,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

const sandbox = mkdtempSync(join(tmpdir(), "lexicon-unit-"));
try {
  const emptyEnvFile = join(sandbox, "missing-env.json");
  writeFileSync(emptyEnvFile, "{}\n", "utf8");

  console.log("AC-1 词库索引与失败关闭：");
  const noConfigRun = runScript("scripts/index-wiki.mjs", ["--stats"], { SKILL_ENV: emptyEnvFile });
  check("缺 wikiTermsDir 时退出码 1 且打印配置引导",
    noConfigRun.code === 1 && noConfigRun.stderr.includes("配置引导"));

  const fakeWiki = join(sandbox, "wiki-terms");
  mkdirSync(fakeWiki, { recursive: true });
  writeFileSync(join(fakeWiki, "术语索引.md"), [
    "| 术语 · 来源 | 术语 · 来源 |",
    "| --- | --- |",
    "| [Idempotence](Idempotence.md) (幂等性) · [B28](../sources/B28.md) | [Circuit Breaker](Circuit%20Breaker.md) (到期停止机制) · [B04](../sources/B04.md) |",
    "| [Bulkheads](Bulkheads.md) (舱壁隔离) · [B30](../sources/B30.md) | [Choreography and Orchestration](Choreography%20and%20Orchestration.md) (编舞与编排) · [B23](../sources/B23.md) |",
  ].join("\n") + "\n", "utf8");

  writeFileSync(join(fakeWiki, "Idempotence.md"), [
    "---",
    'title: "Idempotence"',
    'sources: ["B28 Designing Data-Intensive Applications"]',
    "---",
    "# Idempotence",
    "**Idempotence (幂等性)**",
    "## 术语定义",
    "操作执行多次与执行一次的效果相同。 [B28 p.500](../../raw#p-500)",
    "## 原则",
    "给输入保留稳定标识，跳过已生效更新。 [B28 p.500](../../raw#p-500)",
    "## 最佳实践",
    "将唯一标识与结果原子存放并在重放时核对。",
    "## 原书例子",
    "Kafka 消费记录 offset 防重算。",
    "## 对照术语",
    "- [[Compensating Update]]",
  ].join("\n") + "\n", "utf8");

  writeFileSync(join(fakeWiki, "Circuit Breaker.md"), [
    "---",
    'title: "Circuit Breaker"',
    'sources: ["B04 Shape Up"]',
    "---",
    "**Circuit Breaker (到期停止机制)**",
    "## 术语定义",
    "固定周期结束未交付的项目默认停损不顺延。 [B04 p.82](../../raw#p-82)",
    "## 最佳实践",
    "设定明确时间盒，超期退回重塑。",
  ].join("\n") + "\n", "utf8");

  writeFileSync(join(fakeWiki, "Bulkheads.md"), [
    "---",
    'title: "Bulkheads"',
    'sources: ["B30 Building Microservices"]',
    "---",
    "**Bulkheads (舱壁隔离)**",
    "## 术语定义",
    "隔离局部连接池防止单一慢下游耗尽全局资源。 [B30 p.311](../../raw#p-311)",
    "## 最佳实践",
    "按每个下游切分独立并发池与超时。",
  ].join("\n") + "\n", "utf8");

  writeFileSync(join(fakeWiki, "Choreography and Orchestration.md"), [
    "---",
    'title: "Choreography and Orchestration"',
    'sources: ["B23 Fundamentals of Software Architecture"]',
    "---",
    "**Choreography and Orchestration (编舞与编排)**",
    "## 术语定义",
    "Orchestration 由独立协调组件管理工作流。 [B23 p.203](../../raw#p-203)",
    "## 最佳实践",
    "多阶段复杂错误恢复提炼局部协调器。",
  ].join("\n") + "\n", "utf8");

  const statsRun = runScript("scripts/index-wiki.mjs", ["--wiki-dir", fakeWiki, "--stats"]);
  const statsJson = JSON.parse(statsRun.stdout);
  check("index-wiki 正确统计词条数与索引链接",
    statsRun.code === 0 && statsJson.totalTerms === 4 && statsJson.indexedLinks === 4);

  const lookupRun = runScript("scripts/index-wiki.mjs", ["--wiki-dir", fakeWiki, "--lookup", "重复发过来别算两次账"]);
  const lookupJson = JSON.parse(lookupRun.stdout);
  check("index-wiki 支持按口语症状反查原书页码与对照词",
    lookupRun.code === 0
    && lookupJson.matchedConceptRules[0]?.conceptId === "Idempotence"
    && lookupJson.matchedConceptRules[0]?.pageCitations.includes("B28 p.500")
    && lookupJson.matchedConceptRules[0]?.contrasts.includes("Compensating Update"));

  console.log("AC-2 输入边界过滤与幂等重扫：");
  const allowedProject = join(sandbox, "allowed-project");
  const outsideProject = join(sandbox, "unrelated-chat");
  const sessionsRoot = join(sandbox, "sessions");
  const grillingRoot = join(allowedProject, "grilling-records");
  const evalSubdir = join(sessionsRoot, "evals");
  mkdirSync(join(grillingRoot, "case-1", "1-interview"), { recursive: true });
  mkdirSync(evalSubdir, { recursive: true });

  writeFileSync(join(grillingRoot, "case-1", "manifest.json"), JSON.stringify({
    created_at: "2026-12-01T10:00:00Z",
    original_request: "我在创建一套一个主脑控制所有其他 worktree 干活的系统",
  }), "utf8");
  writeFileSync(join(grillingRoot, "case-1", "1-interview", "rounds.jsonl"), [
    JSON.stringify({ ts: "2026-12-01T10:05:00Z", user_verbatim: "A. 推荐方案 — 65%（推荐）" }),
    JSON.stringify({ ts: "2026-12-01T10:06:00Z", user: "未反对" }),
  ].join("\n") + "\n", "utf8");

  writeFileSync(join(sessionsRoot, "subagent.jsonl"), [
    JSON.stringify({ type: "session_meta", payload: { cwd: allowedProject, source: { subagent: "review" } } }),
    JSON.stringify({ type: "event_msg", payload: { type: "user_message", message: "同一个请求重复发过来别算两次账" } }),
  ].join("\n") + "\n", "utf8");

  writeFileSync(join(sessionsRoot, "worker-kickoff.jsonl"), [
    JSON.stringify({ type: "session_meta", payload: { cwd: allowedProject } }),
    JSON.stringify({ type: "event_msg", payload: { type: "user_message", message: "Read /abs/poteto-mode/worker.md before anything else.\n同一个请求重复发过来别算两次账" } }),
  ].join("\n") + "\n", "utf8");

  writeFileSync(join(sessionsRoot, "outside.jsonl"), [
    JSON.stringify({ type: "session_meta", payload: { cwd: outsideProject } }),
    JSON.stringify({ type: "event_msg", payload: { type: "user_message", message: "同一个请求重复发过来别算两次账" } }),
  ].join("\n") + "\n", "utf8");

  writeFileSync(join(evalSubdir, "probe.jsonl"), [
    JSON.stringify({ type: "session_meta", payload: { cwd: allowedProject } }),
    JSON.stringify({ type: "event_msg", payload: { type: "user_message", message: "同一个请求重复发过来别算两次账" } }),
  ].join("\n") + "\n", "utf8");

  const stateFile = join(sandbox, "state.json");
  const envConfigPath = join(sandbox, "harness-lexicon.json");
  writeFileSync(envConfigPath, JSON.stringify({
    wikiTermsDir: fakeWiki,
    stateFile,
    workspaceAllowlist: [allowedProject],
    grillingDirs: [grillingRoot],
    transcriptDirs: [sessionsRoot],
  }, null, 2), "utf8");

  const firstScan = runScript("scripts/mine-transcripts.mjs", ["--mode", "wrapup", "--json"], { SKILL_ENV: envConfigPath });
  const firstJson = JSON.parse(firstScan.stdout);
  check("严滤子代理、非白名单、evals 沙箱与单选点击，仅命中真实主会话原话",
    firstScan.code === 0
    && firstJson.status === "CARDS_READY"
    && firstJson.newlyProcessedUtterances === 1
    && firstJson.cards.length === 1
    && firstJson.cards[0].conceptId === "Choreography and Orchestration"
    && firstJson.cards[0].pageCitations.includes("B23 p.203"));

  const secondScan = runScript("scripts/mine-transcripts.mjs", ["--mode", "wrapup"], { SKILL_ENV: envConfigPath });
  check("重复扫描同一语料完全幂等且 wrapup 零新命中时静默无输出",
    secondScan.code === 0 && secondScan.stdout.trim() === "");

  console.log("AC-3 跨书同名消歧与 3 次主动使用自动毕业：");
  const shapeUpSession = join(sessionsRoot, "homonym-shapeup.jsonl");
  writeFileSync(shapeUpSession, [
    JSON.stringify({ type: "session_meta", payload: { cwd: allowedProject } }),
    JSON.stringify({ type: "event_msg", payload: { type: "user_message", message: "这次立项排期定死两周预算，时间到了没做完就直接停别无限拖" } }),
  ].join("\n") + "\n", "utf8");
  const shapeUpRun = runScript("scripts/mine-transcripts.mjs", ["--mode", "wrapup", "--session-file", shapeUpSession, "--json"], { SKILL_ENV: envConfigPath });
  const shapeUpIds = JSON.parse(shapeUpRun.stdout).cards.map((c) => c.conceptId);

  const bulkheadSession = join(sessionsRoot, "homonym-bulkhead.jsonl");
  writeFileSync(bulkheadSession, [
    JSON.stringify({ type: "session_meta", payload: { cwd: allowedProject } }),
    JSON.stringify({ type: "event_msg", payload: { type: "user_message", message: "外部慢接口超时卡死的时候别把整个服务并发池拖死" } }),
  ].join("\n") + "\n", "utf8");
  const bulkheadRun = runScript("scripts/mine-transcripts.mjs", ["--mode", "wrapup", "--session-file", bulkheadSession, "--json"], { SKILL_ENV: envConfigPath });
  const bulkheadIds = JSON.parse(bulkheadRun.stdout).cards.map((c) => c.conceptId);

  check("排期停损与慢调用并发池按上下文互斥分流至 B04 Circuit Breaker 与 B30 Bulkheads",
    shapeUpRun.code === 0 && bulkheadRun.code === 0
    && shapeUpIds.length === 1 && shapeUpIds[0] === "Circuit Breaker (Shape Up)"
    && bulkheadIds.length === 1 && bulkheadIds[0] === "Bulkheads");

  const quizRun = runScript("scripts/mine-transcripts.mjs", ["--mode", "quiz", "--concept", "Idempotence", "--pass", "true"], { SKILL_ENV: envConfigPath });
  const quizJson = JSON.parse(quizRun.stdout);
  check("quiz 模式原子记录答题通过次数",
    quizRun.code === 0 && quizJson.mastery.quiz_passes === 1 && quizJson.mastery.quiz_attempts === 1);

  const gradSession = join(sessionsRoot, "graduate-idem.jsonl");
  writeFileSync(gradSession, [
    JSON.stringify({ type: "session_meta", payload: { cwd: allowedProject } }),
    JSON.stringify({ type: "event_msg", payload: { type: "user_message", message: "第一处：回调写入必须保证幂等，按事件哈希判重" } }),
    JSON.stringify({ type: "event_msg", payload: { type: "user_message", message: "第二处：脚本重跑需满足 Idempotence，不重复追加记录" } }),
    JSON.stringify({ type: "event_msg", payload: { type: "user_message", message: "第三处：扣款接口补齐幂等键冲突校验并返回确定状态" } }),
  ].join("\n") + "\n", "utf8");
  runScript("scripts/mine-transcripts.mjs", ["--mode", "wrapup", "--session-file", gradSession, "--json"], { SKILL_ENV: envConfigPath });

  const postGradSession = join(sessionsRoot, "post-grad.jsonl");
  writeFileSync(postGradSession, [
    JSON.stringify({ type: "session_meta", payload: { cwd: allowedProject } }),
    JSON.stringify({ type: "event_msg", payload: { type: "user_message", message: "注意同一个通知重复发过来别算两次账" } }),
  ].join("\n") + "\n", "utf8");
  const postGradRun = runScript("scripts/mine-transcripts.mjs", ["--mode", "wrapup", "--session-file", postGradSession, "--json"], { SKILL_ENV: envConfigPath });
  const postGradJson = JSON.parse(postGradRun.stdout);
  check("主动准确使用满 3 次后自动毕业，后续再出现同类口语零打扰不出卡",
    postGradRun.code === 0
    && postGradJson.scoreboard.graduated === 1
    && postGradJson.status === "SILENT_NO_HITS"
    && postGradJson.cards.length === 0);

  console.log("AC-4 技能静态契约自检：");
  const skillMd = readFileSync(join(SKILL_DIR, "SKILL.md"), "utf8");
  check("SKILL.md 无未完成 TODO 占位符", !/\[\s*TODO/i.test(skillMd));
} finally {
  rmSync(sandbox, { recursive: true, force: true });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
