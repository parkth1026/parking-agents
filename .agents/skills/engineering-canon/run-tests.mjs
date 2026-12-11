#!/usr/bin/env node
// 黑盒回归：只经 CLI 观察输出与退出码。HOME 指向临时目录，与本机配置隔离。
// 末尾的 LIVE 段读取本机真实配置，对真实参考层跑一遍卡片门禁；未配置时记 SKIP。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "engineering-canon-"));
const HOME = path.join(TMP, "home");
fs.mkdirSync(HOME);
const ISOLATED_ENV = { ...process.env, HOME, USERPROFILE: HOME, SKILL_ENV: "" };

function run(script, args, env = ISOLATED_ENV) {
  const r = spawnSync(process.execPath, [path.join(ROOT, "scripts", script), ...args], { env, encoding: "utf8" });
  return { code: r.status, out: JSON.parse(r.stdout) };
}
const canon = (...args) => run("canon.mjs", args);
const CARD_FILES = fs.readdirSync(path.join(ROOT, "cards")).filter((f) => f.endsWith(".json"));
const IDEMPOTENCE = JSON.parse(fs.readFileSync(path.join(ROOT, "cards", "idempotence.json"), "utf8"));

// 在独立目录写一张改过字段的卡片，返回目录路径。
function fixtureCards(dirName, file, overrides) {
  const dir = path.join(TMP, dirName);
  fs.mkdirSync(dir, { recursive: true });
  const content = typeof overrides === "string" ? overrides : JSON.stringify({ ...IDEMPOTENCE, ...overrides });
  fs.writeFileSync(path.join(dir, file), content);
  return dir;
}
const validate = (...args) => run("validate-cards.mjs", args);
const msgsOf = (dir) => validate("--cards-dir", dir).out.errors.map((e) => e.msg).join("\n");

function write(rel, text) {
  const p = path.join(TMP, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
  return p;
}

// 夹具参考层：自拟文本，结构与 v2 llm-wiki 一致。
const WIKI = path.join(TMP, "wiki");
const IDEMPOTENCE_BODY = "同一请求被重复投递多次时最终效果与只投递一次完全一致，这是网络重试场景下必须保证的性质";
write("wiki/index.md", "# Wiki Index\n\n## Terms\n- [[Idempotence]] — 重复执行效果不变\n- [[Timeouts]] — 等不到应答就放弃\n");
write("wiki/terms/Idempotence.md", `---\ntags: [term, data]\n---\n\n# Idempotence\n\n## How It Works\n\n- ${IDEMPOTENCE_BODY}（B28 p.500）。\n`);
write("wiki/terms/Timeouts.md", "---\ntags: [term, reliability]\n---\n\n# Timeouts\n\n## How It Works\n\n- 夹具：调用方设定等待上限（B37 p.91）。\n\n## Related\n\n- 无\n");
write("wiki/concepts/MOC 可靠性.md", "---\ntags: [moc, reliability]\n---\n\n# MOC 可靠性\n");

const tests = {
  "AC-1 无参考层时 lookup 命中卡片，参考层标记 UNAVAILABLE": () => {
    const { code, out } = canon("lookup", "--q", "幂等");
    assert.equal(code, 0);
    assert.equal(out.layer, "card");
    assert.deepEqual(out.cards.map((c) => c.cardId), ["idempotence"]);
    assert.equal(out.reference, "UNAVAILABLE");
  },
  "AC-1 无参考层且无卡片时返回 NOT_COVERED，退出码 2": () => {
    const { code, out } = canon("lookup", "--q", "Timeouts");
    assert.equal(code, 2);
    assert.equal(out.status, "NOT_COVERED");
  },
  "AC-2 无卡片的词落到参考层，返回 How It Works 段": () => {
    const { code, out } = canon("lookup", "--q", "Timeouts", "--wiki-dir", WIKI);
    assert.equal(code, 0);
    assert.equal(out.layer, "reference");
    assert.equal(out.wikiPage, "Timeouts");
    assert.match(out.howItWorks, /调用方设定等待上限/);
    assert.doesNotMatch(out.howItWorks, /## Related/);
  },
  "AC-2 参考层也查不到时返回 NOT_COVERED，退出码 2": () => {
    const { code, out } = canon("lookup", "--q", "量子纠缠", "--wiki-dir", WIKI);
    assert.equal(code, 2);
    assert.equal(out.status, "NOT_COVERED");
  },
  "AC-2 卡片命中且有参考层时附带页面路径": () => {
    const { out } = canon("lookup", "--q", "Idempotence", "--wiki-dir", WIKI);
    assert.equal(out.reference[0].wikiPage, "Idempotence");
    assert.ok(fs.existsSync(out.reference[0].path));
  },
  "AC-3 配置文件指向不存在的 wikiDir 时退出码 1 并报 WIKI_UNREACHABLE": () => {
    const cfg = write("cfg/engineering-canon.json", JSON.stringify({ wikiDir: path.join(TMP, "no-such-wiki") }));
    const r = run("canon.mjs", ["lookup", "--q", "幂等"], { ...ISOLATED_ENV, SKILL_ENV: cfg });
    assert.equal(r.code, 1);
    assert.equal(r.out.status, "WIKI_UNREACHABLE");
  },
  "配置层 SKILL_ENV 指向目录时读取其中的 engineering-canon.json": () => {
    write("cfgdir/engineering-canon.json", JSON.stringify({ wikiDir: WIKI }));
    const r = run("canon.mjs", ["lookup", "--q", "Timeouts"], { ...ISOLATED_ENV, SKILL_ENV: path.join(TMP, "cfgdir") });
    assert.equal(r.out.layer, "reference");
  },
  "每张卡都能从事后描述的失败现象命中（#245）": () => {
    const FAILURE_STORIES = {
      "architectural-fitness-function": "分层约定不知不觉又被破坏了，门禁一直是绿的",
      bulkheads: "一个慢接口超时，整个服务的请求都卡住排队",
      "characterization-tests": "重构之后同样的输入，输出结果变了",
      "choreography-and-orchestration": "调度器重启以后子任务的状态全丢了",
      "circuit-breaker--shape-up": "这个需求一拖再拖，排期过了两个月还没做完",
      "cognitive-load": "prompt 太长了，模型把关键约束漏了",
      "decoupling-planning-and-execution": "等人工确认的时候连接超时断开，前面算的全白跑",
      "deep-module": "加一个参数要改七八个文件",
      idempotence: "上传接口超时后客户端自动重试，结果库里多了两条订单",
      "make-illegal-states-unrepresentable": "两个状态字段互相矛盾，页面不知道该显示哪个",
      "preconditions-and-postconditions": "远端连不上，脚本还继续跑完报了成功",
      "the-two-hats": "重构的时候顺手改了业务逻辑，出了问题定位不到是哪步",
      "prove-it-works": "测试全绿，但用户一打开页面就报错",
      "fix-root-causes": "加了个 try catch 就不报错了，过两天同样的问题又出现了",
      "test-behavior-not-implementation": "只是重构没改功能，结果十几个测试全红了",
      "encode-lessons-in-structure": "同样的错又犯了，AGENTS.md 里已经写过三遍",
      "sequence-verifiable-units": "一口气改了三十个文件，测试挂了不知道是哪处改坏的",
    };
    assert.deepEqual(Object.keys(FAILURE_STORIES).sort(), CARD_FILES.map((f) => f.replace(/\.json$/, "")).sort());
    for (const [cardId, story] of Object.entries(FAILURE_STORIES)) {
      assert.ok(canon("match", "--text", story).out.cards.some((c) => c.cardId === cardId), `${cardId} 未命中：${story}`);
    }
    assert.ok(canon("match", "--text", "重试后重复创建数据").out.cards.some((c) => c.cardId === "idempotence"), "#178 原话未命中");
  },
  "原则卡每条口语规则各有一句只靠它命中的样例（#248）": () => {
    // 逐条断言：一句样例若被同卡别的规则兜住，坏掉的那条规则测不出来。
    const PER_RULE = {
      "prove-it-works": ["改完估计修好了", "编译通过了就算完成", "子代理报告已经修好，我还没验证", "CI 全绿，结果线上打不开"],
      "fix-root-causes": ["加了个 try catch 就不报错了", "后来不复现了", "同样的问题又出现了", "直接吞掉了这个异常"],
      "test-behavior-not-implementation": ["只是重构没改功能，测试全红了", "这条用例断言了私有方法", "逻辑写错了，用例还是绿的"],
      "encode-lessons-in-structure": ["又踩了同样的坑", "同样的错又犯了", "强调了好几次，还是漏", "往 AGENTS.md 里再加一条"],
      "sequence-verifiable-units": ["一口气改完，不知道是哪处坏了", "攒到最后一起提交", "改了几十个文件才跑测试"],
    };
    for (const [cardId, samples] of Object.entries(PER_RULE)) {
      const rules = JSON.parse(fs.readFileSync(path.join(ROOT, "cards", `${cardId}.json`), "utf8")).triggers.colloquial;
      assert.equal(samples.length, rules.length, `${cardId} 样例数与规则数不符`);
      rules.forEach((src, i) => assert.match(samples[i], new RegExp(src, "i"), `${cardId} 第 ${i + 1} 条规则未命中：${samples[i]}`));
    }
  },
  "失败描述规则不把日常计数和正常接口约定当成概念": () => {
    const ORDINARY = {
      idempotence: ["最多重试两次", "超时了两次", "重启了两次电脑才好", "版本号每次发布前手工确认", "每次循环计数器加一"],
      "deep-module": ["调用方得自己处理错误码", "调用方需要自己处理 NOT_COVERED"],
      "prove-it-works": ["这个接口应该没问题", "部署脚本理论上可以了", "大概好了吧"],
      "fix-root-causes": ["现在不复现了，已定位到根因并补了回归测试", "把异常信息写进日志"],
      "test-behavior-not-implementation": ["这次重构后测试全部通过", "新增了一个私有方法"],
      "encode-lessons-in-structure": ["这次又出了这个问题", "说了很多次，还是没有回复", "又出了一个新版本"],
      "sequence-verifiable-units": ["一次性把配置写好", "最后提交给评审"],
    };
    for (const [cardId, sentences] of Object.entries(ORDINARY)) {
      for (const s of sentences) {
        assert.ok(!canon("match", "--text", s).out.cards.some((c) => c.cardId === cardId), `${cardId} 误命中：${s}`);
      }
    }
  },
  "scan 逐行定位原词与现象描述，跳过标题行": () => {
    const doc = write("scan/design.md", [
      "# 设计", "",
      "## 幂等与前置条件", "",
      "| AC-1 | 写入接口须幂等 |",
      "| AC-2 | reviewLoops 每次打回递增 |",
    ].join("\n"));
    const { code, out } = canon("scan", "--file", doc);
    assert.equal(code, 0);
    assert.deepEqual(out.cards.map((c) => c.cardId), ["idempotence"], "标题里的概念名不算命中");
    assert.deepEqual(out.cards[0].hits.map((h) => [h.line, h.via]), [[5, "active"], [6, "colloquial"]]);
  },
  "scan 的义项守卫看整段：相邻行的语境词能放行，同一句单独成段则不命中": () => {
    // 「一拖再拖，还没做完」本身不含 Shape Up 卡的任何语境词，只能靠同段相邻行的「立项」放行。
    const doc = write("scan/guard.md", ["这个需求立项很久了。", "一拖再拖，还没做完。", "", "一拖再拖，还没做完。"].join("\n"));
    const shapeUp = canon("scan", "--file", doc).out.cards.find((c) => c.cardId === "circuit-breaker--shape-up");
    assert.deepEqual(shapeUp?.hits.map((h) => h.line), [2]);
  },
  "scan 不受参考层配置错误影响": () => {
    const cfg = write("cfg-bad/engineering-canon.json", JSON.stringify({ wikiDir: path.join(TMP, "no-such-wiki") }));
    const r = run("canon.mjs", ["scan", "--file", write("scan/plain.md", "写入接口须幂等")], { ...ISOLATED_ENV, SKILL_ENV: cfg });
    assert.equal(r.code, 0);
    assert.equal(r.out.cards[0].cardId, "idempotence");
  },
  "scan 文件不存在时退出码 1 并报 USAGE": () => {
    const { code, out } = canon("scan", "--file", path.join(TMP, "no-such.md"));
    assert.equal(code, 1);
    assert.equal(out.status, "USAGE");
  },
  "cards 一次导出全部卡片": () => {
    const { code, out } = canon("cards");
    assert.equal(code, 0);
    assert.equal(out.cards.length, CARD_FILES.length);
    assert.deepEqual(out.cards.find((c) => c.cardId === "idempotence").citations, ["B28 p.500"]);
  },
  "match 按口语触发命中，contextGuard 缺上下文时不命中": () => {
    assert.deepEqual(canon("match", "--text", "超时重发别多创建订单").out.cards.map((c) => c.cardId), ["idempotence"]);
    assert.deepEqual(canon("match", "--text", "这个排期到期没做完就直接停").out.cards.map((c) => c.cardId), ["circuit-breaker--shape-up"]);
    const miss = canon("match", "--text", "到期没做完就直接停");
    assert.equal(miss.code, 0);
    assert.deepEqual(miss.out.cards, []);
  },
  "moc 按领域 tag 返回卡片与 MOC，未知 tag 报 USAGE，无内容报 NOT_COVERED": () => {
    const hit = canon("moc", "--tag", "reliability", "--wiki-dir", WIKI);
    assert.ok(hit.out.cards.some((c) => c.cardId === "bulkheads"));
    assert.deepEqual(hit.out.mocs.map((m) => m.wikiPage), ["MOC 可靠性"]);
    assert.equal(canon("moc", "--tag", "bogus").code, 1);
    assert.equal(canon("moc", "--tag", "security").code, 2);
  },
  "AC-4 全部卡片通过 schema 门禁": () => {
    const { code, out } = validate();
    assert.equal(code, 0, JSON.stringify(out.errors));
    assert.equal(out.checked, CARD_FILES.length);
  },
  "AC-4 粘入原页 31 字时判红，30 字以内放行": () => {
    const at = (n) => fixtureCards(`cards-lcs-${n}`, "idempotence.json", { counterExample: "反例：" + IDEMPOTENCE_BODY.slice(0, n) });
    assert.equal(validate("--cards-dir", at(30), "--wiki-dir", WIKI).code, 0);
    const red = validate("--cards-dir", at(31), "--wiki-dir", WIKI);
    assert.equal(red.code, 1);
    assert.match(red.out.errors[0].msg, /counterExample .*共享超过 30 字/);
  },
  "AC-4 页码锚点不在页内时判红": () => {
    const dir = fixtureCards("cards-anchor", "idempotence.json", { evidence: [{ ...IDEMPOTENCE.evidence[0], pages: "999" }] });
    const red = validate("--cards-dir", dir, "--wiki-dir", WIKI);
    assert.equal(red.code, 1);
    assert.match(red.out.errors[0].msg, /锚点「B28 p\.999」不在页/);
  },
  "schema 门禁拦截非领域 tag、坏正则、坏 quiz 与 cardId 与文件名不符": () => {
    const dir = fixtureCards("cards-schema", "other.json", {
      tags: ["term"], triggers: { ...IDEMPOTENCE.triggers, active: ["("] }, quiz: { prompt: "p", options: "A" },
    });
    const msgs = msgsOf(dir);
    assert.match(msgs, /cardId 必须等于文件名/);
    assert.match(msgs, /非领域 tag：term/);
    assert.match(msgs, /正则无法编译/);
    assert.match(msgs, /quiz 需要/);
  },
  "原则卡按 cardId 可查，kind 缺省为概念卡（#248）": () => {
    const { code, out } = canon("lookup", "--q", "prove-it-works");
    assert.equal(code, 0);
    assert.deepEqual(out.cards.map((c) => [c.cardId, c.kind]), [["prove-it-works", "principle"]]);
    assert.equal(canon("lookup", "--q", "幂等").out.cards[0].kind, "concept", "卡片文件省略 kind 时输出补成 concept");
  },
  "schema 门禁拦截未知 kind、缺 derivedFrom 的原则卡、带 derivedFrom 的概念卡": () => {
    const errsFor = (name, overrides) => msgsOf(fixtureCards(name, "idempotence.json", overrides));
    assert.match(errsFor("cards-kind-bad", { kind: "rule" }), /kind 只能是/);
    assert.match(errsFor("cards-kind-noderive", { kind: "principle" }), /principle 卡需要 derivedFrom/);
    assert.match(errsFor("cards-kind-concept-derive", { derivedFrom: "pstack:principle-x" }), /只有 principle 卡可以写 derivedFrom/);
    assert.equal(validate("--cards-dir", fixtureCards("cards-kind-ok", "idempotence.json", { kind: "principle", derivedFrom: "pstack:principle-x" })).code, 0);
  },
  "坏 JSON 卡片：validate 逐文件报 FAIL，canon 报 CARDS_INVALID": () => {
    const dir = fixtureCards("cards-broken", "idempotence.json", "{ not json");
    const v = validate("--cards-dir", dir);
    assert.equal(v.code, 1);
    assert.match(v.out.errors[0].msg, /JSON 无法解析/);
    const c = canon("lookup", "--q", "幂等", "--cards-dir", dir);
    assert.equal(c.code, 1);
    assert.equal(c.out.status, "CARDS_INVALID");
  },
  "配置文件不是合法 JSON 时报 CONFIG_INVALID，退出码 1": () => {
    const cfg = write("badcfg/engineering-canon.json", "{ oops");
    const r = run("canon.mjs", ["lookup", "--q", "幂等"], { ...ISOLATED_ENV, SKILL_ENV: cfg });
    assert.equal(r.code, 1);
    assert.equal(r.out.status, "CONFIG_INVALID");
  },
  "空白查询与缺值参数报 USAGE，不随便命中一页": () => {
    assert.equal(canon("lookup", "--q", "   ", "--wiki-dir", WIKI).out.status, "USAGE");
    assert.equal(canon("lookup", "--q").code, 1);
    assert.equal(validate("--wiki-dir").out.status, "USAGE");
  },
  "参考层缺 terms/ 目录时正文兜底不崩溃": () => {
    write("wiki-bare/index.md", "# Wiki Index\n");
    const r = canon("lookup", "--q", "Timeouts", "--wiki-dir", path.join(TMP, "wiki-bare"));
    assert.equal(r.code, 2);
    assert.equal(r.out.status, "NOT_COVERED");
  },
  "index 首选项无页面文件时跳到下一个有页面的候选": () => {
    write("wiki-ghost/index.md", "# Wiki Index\n- [[Timeout Ghost]] — 无文件\n- [[Timeouts]] — 有文件\n");
    write("wiki-ghost/terms/Timeouts.md", "# Timeouts\n\n## How It Works\n\n- 有页\n");
    const r = canon("lookup", "--q", "Timeout", "--wiki-dir", path.join(TMP, "wiki-ghost"));
    assert.equal(r.out.wikiPage, "Timeouts");
    assert.equal(r.out.matchedBy, "index-title");
  },
};

let failed = 0;
try {
  for (const [name, fn] of Object.entries(tests)) {
    try { fn(); console.log(`PASS ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n  ${e.message}`); }
  }

  const live = run("validate-cards.mjs", [], process.env);
  if (live.out.wiki === "OK") {
    const ok = live.code === 0;
    if (!ok) failed++;
    console.log(`${ok ? "PASS" : "FAIL"} LIVE 真实参考层卡片门禁（${live.out.checked} 张）${ok ? "" : "\n  " + JSON.stringify(live.out.errors)}`);
  } else {
    console.log(`SKIP LIVE 真实参考层卡片门禁（参考层 ${live.out.status ?? "未配置"}）`);
  }
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} 项失败` : "\n全部通过");
process.exit(failed ? 1 : 0);
