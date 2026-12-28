#!/usr/bin/env node
// run-tests.mjs — parking-mode 的回归测试（升级/改动后必跑）
// 校验运行时文件里的路由与引用标记：路由到的 playbook 存在、skill:<名> 落在本仓自研技能、
// canon:<cardId> 能被共享知识底座查到、运行时不引用第三方技能、worker.md 的禁令齐全。
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { SKILL_DIR, locateCanon } from "./scripts/lib/locate-canon.mjs";

let pass = 0;
let fail = 0;
function check(name, cond, detail = "") {
  if (cond) { pass++; console.log(`  ok  ${name}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? `\n      ${detail}` : ""}`); }
}
const skip = (name, why) => console.log(`  skip ${name}：${why}`);

const read = (rel) => readFileSync(join(SKILL_DIR, rel), "utf8");
const PLAYBOOKS = readdirSync(join(SKILL_DIR, "playbooks")).filter((f) => f.endsWith(".md")).map((f) => `playbooks/${f}`);
const RUNTIME = ["SKILL.md", "worker.md", ...PLAYBOOKS].map((rel) => ({ rel, text: read(rel) }));

// 宽松匹配再严格校验名字：写错格式的标记（大写、空格、下划线）也会被抓到，而不是被静默跳过。
// `skill:<名>` 这类尖括号占位是写法说明，不是引用。
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
function markers(text, kind) {
  return [...text.matchAll(new RegExp(`\`${kind}:\\s*([^\`]*)\``, "g"))].map((m) => m[1]).filter((n) => !/^<[^>]*>$/.test(n));
}
const allMarkers = (kind) => [...new Set(RUNTIME.flatMap((f) => markers(f.text, kind)))];
const malformed = (names) => names.filter((n) => !NAME.test(n));

function section(text, heading) {
  return text.split(/^## /m).find((s) => s.startsWith(heading)) ?? "";
}

function routedPlaybooks(skillText) {
  return [...section(skillText, "路由").matchAll(/\]\((playbooks\/[^)]+\.md)\)/g)].map((m) => m[1]);
}

// 本仓根：向上找含 scripts/skill-links.mjs 的目录；装到别处时为 null，跳过依赖仓库布局的检查。
function findRepoRoot(from) {
  for (let dir = from; dirname(dir) !== dir; dir = dirname(dir)) {
    if (existsSync(join(dir, "scripts", "skill-links.mjs"))) return dir;
  }
  return null;
}

function badSkillRefs(names, index) {
  return names.flatMap((n) => {
    if (index.own.has(n)) return [];
    return [index.thirdParty.has(n) ? `${n}（只在第三方目录）` : `${n}（不存在）`];
  });
}

const missingCards = (refs, ids) => refs.filter((id) => !ids.has(id));

// AC-1 quick-validate PASS
const REPO = findRepoRoot(SKILL_DIR);
const QV = REPO && join(REPO, "skills", "workflow", "parking-skill-creator", "scripts", "quick-validate.mjs");
if (QV && existsSync(QV)) {
  const r = spawnSync(process.execPath, [QV, SKILL_DIR], { encoding: "utf8" });
  check("AC-1 quick-validate PASS", r.status === 0, (r.stdout + r.stderr).trim().split("\n").slice(-5).join("\n      "));
} else {
  skip("AC-1", "找不到 parking-skill-creator 的 quick-validate.mjs");
}

// AC-2 路由表与 playbooks/ 一一对应
const routed = routedPlaybooks(read("SKILL.md"));
check("AC-2 路由表引用的 playbook 都存在", routed.length > 0 && routed.every((p) => existsSync(join(SKILL_DIR, p))), routed.join(", "));
check("AC-2 playbooks/ 下每个文件都被路由表引用", PLAYBOOKS.every((p) => routed.includes(p)),
  PLAYBOOKS.filter((p) => !routed.includes(p)).join(", "));

// AC-3 skill:<名> 落在本仓自研技能
const skillRefs = allMarkers("skill");
check("AC-3 skill: 标记格式合法", skillRefs.length > 0 && !malformed(skillRefs).length, malformed(skillRefs).join("、"));
if (REPO) {
  const { discoverSkills } = await import(pathToFileURL(join(REPO, "scripts", "skill-links.mjs")).href);
  const found = [join(REPO, "skills"), join(REPO, ".agents", "skills")].flatMap((root) => discoverSkills(root));
  const index = {
    own: new Set(found.filter((s) => s.category !== "third-party").map((s) => s.name)),
    thirdParty: new Set(found.filter((s) => s.category === "third-party").map((s) => s.name)),
  };
  const bad = badSkillRefs(skillRefs, index);
  check(`AC-3 ${skillRefs.length} 个 skill: 引用都落在本仓自研技能`, !bad.length, bad.join("、"));
  // 检查器自身：第三方技能名与不存在的名字必须被报出来，否则上一条恒绿。
  const thirdOnly = [...index.thirdParty].find((n) => !index.own.has(n));
  const ownOne = [...index.own][0];
  if (thirdOnly && ownOne) {
    const probe = badSkillRefs([thirdOnly, "no-such-skill-xyz", ownOne], index);
    check(`AC-3 检查器能报出第三方（${thirdOnly}）与不存在的技能名`,
      probe.length === 2 && probe[0].includes("第三方") && probe[1].includes("不存在"), probe.join("、"));
  } else {
    skip("AC-3 检查器自检", "本仓没有只在第三方目录的技能");
  }
} else {
  skip("AC-3", "不在本仓布局内，无法解析技能目录");
}

// AC-4 canon:<cardId> 都能查到
const cardRefs = allMarkers("canon");
check("AC-4 canon: 标记格式合法", cardRefs.length > 0 && !malformed(cardRefs).length, malformed(cardRefs).join("、"));
const canon = locateCanon();
if (canon) {
  const r = spawnSync(process.execPath, [canon, "cards"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  let ids = null;
  try { ids = new Set(JSON.parse(r.stdout).cards.map((c) => c.cardId)); } catch { /* 下面报 FAIL */ }
  if (!ids) {
    check("AC-4 canon.mjs cards 可读", false, `exit=${r.status} ${(r.stderr || r.stdout).trim().slice(0, 300)}`);
  } else {
    const missing = missingCards(cardRefs, ids);
    check(`AC-4 ${cardRefs.length} 个 canon: 引用都能在 canon.mjs cards 中找到`, !missing.length, missing.join("、"));
    const probe = missingCards(["no-such-card-xyz", [...ids][0]], ids);
    check("AC-4 检查器只报出不存在的 cardId", probe.length === 1 && probe[0] === "no-such-card-xyz", probe.join("、"));
  }
} else {
  check("AC-4 能找到 engineering-canon", false, "同级目录与仓库布局里都没有 engineering-canon/scripts/canon.mjs");
}

// AC-5 运行时不引用第三方技能
const THIRD_PARTY_WORDS = /pstack|poteto|principle-[a-z]/i;
const leaks = RUNTIME.filter((f) => THIRD_PARTY_WORDS.test(f.text)).map((f) => f.rel);
check("AC-5 运行时文件不引用 pstack / poteto / principle- 叶子", !leaks.length, leaks.join(", "));

// AC-6 worker.md 禁令
const worker = read("worker.md");
const BANS = [
  ["提交", /不提交/], ["推送", /不推送/], ["issue", /不创建、关闭或评论 issue/],
  ["第三方目录", /不修改第三方上游技能目录/], ["worktree", /不新建或切换 worktree/], ["嵌套子代理", /不再派子代理/],
];
const missingBans = BANS.filter(([, re]) => !re.test(worker)).map(([name]) => name);
check(`AC-6 worker.md 写明 ${BANS.length} 条禁令`, !missingBans.length, missingBans.join("、"));

// AC-8 完成报告与 worker 报告格式分开「需要用户决定」与「建议的后续」（#253）
const REPORT_RULES = [
  ["需要决定栏", /需要(?:主会话或)?用户决定/],
  ["四类取舍判据", /改公共接口.*改默认行为.*改数据格式.*删除既有能力/],
  ["阻塞判据", /真正阻塞后续工作/],
  ["建议的后续栏", /建议的后续/],
  ["非阻塞判据", /另开工单[\s\S]*不影响本次交付/],
];
function missingReportRules(sec) {
  return REPORT_RULES.filter(([, re]) => !re.test(sec)).map(([name]) => name);
}
const skillReportMiss = missingReportRules(section(read("SKILL.md"), "完成报告"));
const workerReportMiss = missingReportRules(section(worker, "报告格式"));
check("AC-8 SKILL.md 完成报告分开「需要用户决定」与「建议的后续」并写明判据", !skillReportMiss.length, skillReportMiss.join("、"));
check("AC-8 worker.md 报告格式分开「需要主会话或用户决定」与「建议的后续」并写明判据", !workerReportMiss.length, workerReportMiss.join("、"));
check("AC-8 检查器能拦住缺少「建议的后续」的旧报告节", missingReportRules("需要用户决定的事。").includes("建议的后续栏"));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
