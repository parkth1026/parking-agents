#!/usr/bin/env node
// 黑盒回归：只经 CLI 观察输出与退出码。知识来自同级 engineering-canon 的真实卡片。
// HOME 指向临时目录，避免读到本机真实配置与状态。
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

const sandbox = mkdtempSync(join(tmpdir(), "lexicon-unit-"));
const home = join(sandbox, "home");
mkdirSync(home);

function runScript(scriptRel, args = [], extraEnv = {}) {
  const res = spawnSync(process.execPath, [join(SKILL_DIR, scriptRel), ...args], {
    cwd: SKILL_DIR,
    env: { ...process.env, HOME: home, USERPROFILE: home, SKILL_ENV: "", ...extraEnv },
    encoding: "utf8",
    windowsHide: true,
  });
  return { code: res.status ?? 1, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
}

const mine = (args, env) => runScript("scripts/mine-transcripts.mjs", args, env);
const json = (run) => JSON.parse(run.stdout);

function session(file, cwd, ...messages) {
  writeFileSync(file, [
    JSON.stringify({ type: "session_meta", payload: { cwd } }),
    ...messages.map((m) => JSON.stringify({ type: "event_msg", payload: { type: "user_message", message: m } })),
  ].join("\n") + "\n", "utf8");
  return file;
}

try {
  console.log("AC-1 知识来源改为 engineering-canon：");
  const badCfg = join(sandbox, "bad-canon.json");
  writeFileSync(badCfg, JSON.stringify({ canonScript: join(sandbox, "no-such", "canon.mjs") }), "utf8");
  const noCanon = mine(["--mode", "status"], { SKILL_ENV: badCfg });
  check("找不到 canon.mjs 时退出码 1 并给出安装指引",
    noCanon.code === 1 && noCanon.stderr.includes("engineering-canon") && noCanon.stderr.includes("canonScript"));

  const statusRun = mine(["--mode", "status", "--state-file", join(sandbox, "empty-state.json")]);
  check("默认从同级 engineering-canon 载入全部卡片",
    statusRun.code === 0 && json(statusRun).scoreboard.totalCards >= 12, statusRun.stderr);

  console.log("AC-2/AC-3 输入边界过滤、acp-temp 噪声与幂等重扫：");
  const allowedProject = join(sandbox, "allowed-project");
  const outsideProject = join(sandbox, "unrelated-chat");
  const sessionsRoot = join(sandbox, "sessions");
  const grillingRoot = join(allowedProject, "grilling-records");
  mkdirSync(join(grillingRoot, "case-1", "1-interview"), { recursive: true });
  mkdirSync(join(sessionsRoot, "evals"), { recursive: true });
  mkdirSync(join(sessionsRoot, "acp-temp", "run-1"), { recursive: true });

  writeFileSync(join(grillingRoot, "case-1", "manifest.json"), JSON.stringify({
    created_at: "2026-12-01T10:00:00Z",
    original_request: "我在创建一套一个主脑控制所有其他 worktree 干活的系统",
  }), "utf8");
  writeFileSync(join(grillingRoot, "case-1", "1-interview", "rounds.jsonl"), [
    JSON.stringify({ ts: "2026-12-01T10:05:00Z", user_verbatim: "A. 推荐方案 — 65%（推荐）" }),
    JSON.stringify({ ts: "2026-12-01T10:06:00Z", user: "未反对" }),
  ].join("\n") + "\n", "utf8");

  const idemQuote = "同一个请求重复发过来别算两次账";
  writeFileSync(join(sessionsRoot, "subagent.jsonl"), [
    JSON.stringify({ type: "session_meta", payload: { cwd: allowedProject, source: { subagent: "review" } } }),
    JSON.stringify({ type: "event_msg", payload: { type: "user_message", message: idemQuote } }),
  ].join("\n") + "\n", "utf8");
  session(join(sessionsRoot, "worker-kickoff.jsonl"), allowedProject, `Read /abs/poteto-mode/worker.md before anything else.\n${idemQuote}`);
  session(join(sessionsRoot, "outside.jsonl"), outsideProject, idemQuote);
  session(join(sessionsRoot, "evals", "probe.jsonl"), allowedProject, idemQuote);
  session(join(sessionsRoot, "acp-temp", "run-1", "probe.jsonl"), allowedProject, idemQuote);
  const liveSession = session(join(sessionsRoot, "live.jsonl"), allowedProject, "随便聊聊今天的进度安排还有什么");

  const stateFile = join(sandbox, "state.json");
  const envConfigPath = join(sandbox, "harness-lexicon.json");
  writeFileSync(envConfigPath, JSON.stringify({
    stateFile,
    workspaceAllowlist: [allowedProject],
    grillingDirs: [grillingRoot],
    transcriptDirs: [sessionsRoot],
  }, null, 2), "utf8");
  const env = { SKILL_ENV: envConfigPath };

  const firstScan = mine(["--mode", "wrapup", "--json"], env);
  const firstJson = json(firstScan);
  check("严滤子代理、非白名单、evals 与 acp-temp 沙箱及单选点击，仅命中真实主会话原话",
    firstScan.code === 0
    && firstJson.status === "CARDS_READY"
    && firstJson.newlyProcessedUtterances === 2
    && firstJson.cards.length === 1
    && firstJson.cards[0].cardId === "choreography-and-orchestration"
    && firstJson.cards[0].pageCitations.includes("B23 p.203")
    && firstJson.cards[0].counterExample.length > 0,
    firstScan.stdout + firstScan.stderr);
  check("首次全量扫描解析全部非噪声文件（evals 与 acp-temp 目录不进入遍历）",
    firstJson.files.parsed === 4 && firstJson.files.skippedUnchanged === 0, JSON.stringify(firstJson.files));

  const secondScan = mine(["--mode", "wrapup", "--json"], env);
  const secondJson = json(secondScan);
  check("未变更的历史 .jsonl 二次运行全部跳过，结果幂等且静默",
    secondScan.code === 0 && secondJson.files.parsed === 0 && secondJson.files.skippedUnchanged === 4
    && secondJson.newlyProcessedUtterances === 0 && secondJson.status === "SILENT_NO_HITS",
    JSON.stringify(secondJson.files));

  appendFileSync(liveSession, JSON.stringify({ type: "event_msg", payload: { type: "user_message", message: "超时重试别多创建一笔订单出来" } }) + "\n");
  const appendJson = json(mine(["--mode", "wrapup", "--json"], env));
  check("文件追加内容后只重解析该文件，新发言照常出卡",
    appendJson.files.parsed === 1 && appendJson.newlyProcessedUtterances === 1
    && appendJson.cards.map((c) => c.cardId).join() === "idempotence", JSON.stringify(appendJson));

  const widened = json(mine(["--mode", "wrapup", "--json", "--workspaces", `${allowedProject},${outsideProject}`], env));
  check("白名单变化后游标失效、全部重读，先前被拒的会话这次被收进来",
    widened.files.parsed === 4 && widened.files.skippedUnchanged === 0 && widened.newlyProcessedUtterances === 1,
    JSON.stringify(widened));
  const tracked = json(mine(["--mode", "status"], env)).concepts;
  check("只有命中过的卡片才进状态账本",
    Object.keys(tracked).sort().join() === "choreography-and-orchestration,idempotence", Object.keys(tracked).join());

  console.log("AC-1 跨书同名消歧：");
  const shapeUpRun = mine(["--mode", "wrapup", "--json", "--session-file",
    session(join(sandbox, "homonym-shapeup.jsonl"), allowedProject, "这次立项排期定死两周预算，时间到了没做完就直接停别无限拖")], env);
  const bulkheadRun = mine(["--mode", "wrapup", "--json", "--session-file",
    session(join(sandbox, "homonym-bulkhead.jsonl"), allowedProject, "外部慢接口超时卡死的时候别把整个服务并发池拖死")], env);
  const shapeUpIds = json(shapeUpRun).cards.map((c) => c.cardId);
  const bulkheadIds = json(bulkheadRun).cards.map((c) => c.cardId);
  check("排期停损与慢调用并发池按上下文分流至 B04 Circuit Breaker 与 B30 Bulkheads",
    shapeUpIds.join() === "circuit-breaker--shape-up" && bulkheadIds.join() === "bulkheads"
    && json(shapeUpRun).cards[0].termEn === "Circuit Breaker" && json(shapeUpRun).cards[0].sense === "Shape Up 到期停止");

  console.log("AC-3 quiz 对错改变出卡优先级：");
  const digestIds = () => json(mine(["--mode", "digest", "--json"], env)).cards.map((c) => c.cardId);
  const before = digestIds();
  mine(["--mode", "quiz", "--concept", "circuit-breaker--shape-up", "--pass", "false"], env);
  const afterFail = digestIds();
  const passRun = mine(["--mode", "quiz", "--concept", "circuit-breaker--shape-up", "--pass", "true"], env);
  const afterPass = digestIds();
  check("答错的概念排到 digest 第一位",
    before[0] !== "circuit-breaker--shape-up" && afterFail[0] === "circuit-breaker--shape-up", `${before} → ${afterFail}`);
  check("答对后进入冷却，digest 不再出这张卡；quiz 记账含最近一次结果",
    !afterPass.includes("circuit-breaker--shape-up")
    && json(passRun).mastery.quiz_attempts === 2 && json(passRun).mastery.last_quiz.pass === true, `${afterPass}`);
  check("quiz 用未知标识或非 true/false 的 --pass 时失败退出",
    mine(["--mode", "quiz", "--concept", "Circuit Breaker (Shape Up)", "--pass", "true"], env).code === 1
    && mine(["--mode", "quiz", "--concept", "idempotence", "--pass", "yes"], env).code === 1);

  console.log("毕业不变量：");
  mine(["--mode", "wrapup", "--json", "--session-file", session(join(sandbox, "graduate-idem.jsonl"), allowedProject,
    "第一处：回调写入必须保证幂等，按事件哈希判重",
    "第二处：脚本重跑需满足 Idempotence，不重复追加记录",
    "第三处：扣款接口补齐幂等键冲突校验并返回确定状态")], env);
  const postGrad = json(mine(["--mode", "wrapup", "--json", "--session-file",
    session(join(sandbox, "post-grad.jsonl"), allowedProject, "注意同一个通知重复发过来别算两次账")], env));
  check("主动准确使用满 3 次后自动毕业，后续同类口语零打扰不出卡",
    postGrad.scoreboard.graduated === 1 && postGrad.status === "SILENT_NO_HITS");

  console.log("v1 状态迁移：");
  const v1State = join(sandbox, "v1-state.json");
  writeFileSync(v1State, JSON.stringify({
    schema_version: 1,
    processed_utterances: { abc: true },
    concepts: {
      "Circuit Breaker (Shape Up)": { status: "learning", active_uses: 1, colloquial_hits: 2, quiz_passes: 0, quiz_attempts: 0, graduated_at: null, recent_quotes: [] },
      Idempotence: { status: "graduated", active_uses: 3, colloquial_hits: 1, quiz_passes: 1, quiz_attempts: 1, graduated_at: "2026-12-10T00:00:00Z", recent_quotes: [] },
      "Retired Concept": { status: "learning", active_uses: 0, colloquial_hits: 1, quiz_passes: 0, quiz_attempts: 0, graduated_at: null, recent_quotes: [] },
    },
  }), "utf8");
  const migrated = json(mine(["--mode", "status", "--state-file", v1State]));
  check("v1 旧键按 cardId 改名、掌握度原样保留，对不上卡片的旧键丢弃",
    Object.keys(migrated.concepts).sort().join() === "circuit-breaker--shape-up,idempotence"
    && migrated.concepts["circuit-breaker--shape-up"].colloquial_hits === 2
    && migrated.concepts.idempotence.status === "graduated", JSON.stringify(Object.keys(migrated.concepts)));

  const futureState = join(sandbox, "v9-state.json");
  writeFileSync(futureState, JSON.stringify({ schema_version: 9, concepts: {} }), "utf8");
  const future = mine(["--mode", "status", "--state-file", futureState]);
  check("更高版本的状态文件直接报错，不当 v1 迁移", future.code === 1 && future.stderr.includes("版本 9"));

  console.log("静态契约：");
  const skillMd = readFileSync(join(SKILL_DIR, "SKILL.md"), "utf8");
  check("SKILL.md 无未完成 TODO 占位符，且不再引用已删除的 index-wiki.mjs",
    !/\[\s*TODO/i.test(skillMd) && !skillMd.includes("index-wiki"));
} finally {
  rmSync(sandbox, { recursive: true, force: true });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
