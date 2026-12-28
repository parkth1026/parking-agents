#!/usr/bin/env node
// run-tests.mjs — bot-secretary 极简结构、边界契约与防假绿突变回归自测（零外部依赖）
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const ALLOWED_FILES = [
  "SKILL.md",
  "agents/openai.yaml",
  "references/design.md",
  "references/owner-canon.md",
  "run-tests.mjs",
];

const PRIVATE_HOST_TOOLS = [
  "ask_question",
  "AskUserQuestion",
  "::orca-visual",
  "ORCA_CHAT_SCRATCH_DIR",
  "orca-chat-visuals",
  "orca orchestration",
  "lark-cli",
  "lark_im",
  "control-gate.mjs",
  "pretool-guard.mjs",
  "memory-lint.mjs",
];

let passed = 0;
let failed = 0;

function check(name, problems) {
  if (problems.length > 0) {
    failed += 1;
    console.log(`FAIL  ${name}`);
    for (const p of problems) console.log(`      - ${p}`);
  } else {
    passed += 1;
    console.log(`  ok  ${name}`);
  }
}

const unless = (cond, msg) => (cond ? [] : [msg]);
const filled = (v) => typeof v === "string" && v.trim() !== "";
const stripCodeAndComments = (raw) => raw.replace(/```[\s\S]*?```|<!--[\s\S]*?-->/g, "");

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [relative(ROOT, full).replaceAll("\\", "/")];
  });
}

function parseScalar(raw) {
  const quoted = raw.match(/^(["'])(.*?)\1(?:\s+#.*)?$/);
  if (quoted) return quoted[2];
  const plain = raw.replace(/(^|\s)#.*$/, "").trim();
  if (!plain) return undefined;
  if (plain === "true" || plain === "false") return plain === "true";
  return plain;
}

function parseSimpleYaml(source) {
  const root = {};
  let section = null;
  let sectionIndent = 0;
  for (const line of source.split(/\r?\n/)) {
    const m = line.match(/^( *)([\w-]+):(?:\s+(.*))?$/);
    if (!m) continue;
    const [, indentStr, key, raw = ""] = m;
    const indent = indentStr.length;
    const val = parseScalar(raw.trim());
    if (indent === 0) {
      section = val === undefined ? {} : null;
      sectionIndent = 0;
      root[key] = section ?? val;
    } else if (section) {
      sectionIndent ||= indent;
      if (indent === sectionIndent) section[key] = val;
    }
  }
  return root;
}

function splitSections(md, level = 2) {
  const re = new RegExp(`^${"#".repeat(level)}\\s+(.+)$`, "gm");
  const matches = [...md.matchAll(re)];
  const map = new Map();
  for (let i = 0; i < matches.length; i += 1) {
    const title = matches[i][1].trim();
    const start = matches[i].index + matches[i][0].length;
    const end = i + 1 < matches.length ? matches[i + 1].index : md.length;
    map.set(title, md.slice(start, end).trim());
  }
  return map;
}

function getSection(map, pattern) {
  for (const [title, body] of map.entries()) {
    if (pattern.test(title)) return body;
  }
  return "";
}

function parseTableRows(section) {
  const cells = (line) =>
    line.trim().startsWith("|")
      ? line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim())
      : [];
  const lines = section.split(/\r?\n/).map(cells);
  const tables = [];
  for (let i = 0; i < lines.length - 1; i += 1) {
    const header = lines[i];
    const sep = lines[i + 1];
    if (header.length < 2 || sep.length !== header.length) continue;
    if (!sep.every((c) => /^:?-+:?$/.test(c))) continue;
    const body = [];
    let j = i + 2;
    for (; j < lines.length && lines[j].length > 0; j += 1) {
      if (lines[j].length !== header.length) return [{ malformed: true }];
      body.push(lines[j]);
    }
    tables.push({ header, body });
    i = j - 1;
  }
  return tables;
}

/**
 * 核心契约校验器（供正向校验与防假绿突变反例共用）。
 */
function validateContracts({ skillRaw, canonRaw }) {
  const fmMatch = skillRaw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  const body = fmMatch ? skillRaw.slice(fmMatch[0].length) : skillRaw;
  const clean = stripCodeAndComments(body);
  const h2 = splitSections(clean, 2);
  const problems = [];

  const lineCount = skillRaw.trimEnd().split(/\r?\n/).length;
  if (lineCount > 120) {
    problems.push(`SKILL.md 超出 120 行硬上限: ${lineCount} 行`);
  }

  for (const token of PRIVATE_HOST_TOOLS) {
    if (skillRaw.includes(token)) {
      problems.push(`SKILL.md 禁止出现私有宿主工具或重型脚本标识: ${token}`);
    }
  }

  // 定位与唯一硬禁区
  const posSec = getSection(h2, /定位|硬禁区/);
  if (!/绝不亲自修改仓库代码/.test(posSec) || !/流程脚本/.test(posSec) || !/写交付物|编写交付物/.test(posSec) || !/执行会话/.test(posSec)) {
    problems.push("定位与唯一硬禁区缺少「不改代码/配置/流程脚本/交付物、派执行会话」条款");
  }

  // 职责 1：三层渐进披露 + 分级可视化 + 外部渠道降级
  const d1 = getSection(h2, /职责\s*1/);
  if (!/30\s*秒首屏/.test(d1) || !/≤\s*5\s*条/.test(d1) || !/一手信息源/.test(d1)) {
    problems.push("职责 1 缺少 30 秒首屏、每组 ≤5 条或一手信息源条款");
  }
  if (!/≤\s*3\s*方案且\s*≤\s*5\s*维度[\s\S]*Markdown\s*对比表/.test(d1) || !/内嵌\s*HTML/.test(d1) || !/裸本机绝对路径/.test(d1)) {
    problems.push("职责 1 缺少分级可视化阈值（≤3 方案且 ≤5 维度 Markdown 表 vs 复杂内嵌 HTML）或禁裸本地路径条款");
  }

  // 职责 2：四象限分诊 + 权重/多选口径 + Needs you 面板 + 禁凭空提问 + 禁换壳重推
  const d2 = getSection(h2, /职责\s*2/);
  if (!/默认区/.test(d2) || !/确认区/.test(d2) || !/提问区/.test(d2) || !/不覆盖什么/.test(d2)) {
    problems.push("职责 2 缺少四象限分诊（默认区/确认区/提问区）或「不覆盖什么」边界");
  }
  if (!/主观推荐权重百分比[\s\S]*100%/.test(d2) || !/多选[\s\S]*不标百分比/.test(d2)) {
    problems.push("职责 2 缺少单选主观推荐权重加和 100% 或多选不标百分比条款");
  }
  if (!/Needs you/.test(d2) || !/严禁未调研凭空提问/.test(d2) || !/不能代答/.test(d2) || !/无法判断[\s\S]*禁止换壳重推/.test(d2)) {
    problems.push("职责 2 缺少 Needs you 决策面板、禁凭空提问、沉默/超时不能代答或「无法判断禁止换壳重推」条款");
  }
  if (/在面板与正文齐备/.test(d2)) {
    problems.push("职责 2 残留「在面板与正文齐备」旧措辞，与禁正文列选项和正文极简冲突");
  }
  if (!/正文极简/.test(d2) || !/一句话/.test(d2) || !/条目评论|附件/.test(d2)) {
    problems.push("职责 2 缺少「正文极简（一句话终态）、明细进条目评论/附件」条款");
  }
  if (!/严禁在聊天正文手写纯文本/.test(d2) || !/A\/B\/C/.test(d2)) {
    problems.push("职责 2 缺少「强制走原生 Needs you 卡片、严禁在聊天正文手写纯文本 A/B/C 选项」条款");
  }
  if (!/我下一步打算做什么/.test(d2) || !/严禁把「本轮结束\/不做了」/.test(d2) || !/占位/.test(d2) || !/职责\s*4/.test(d2)) {
    problems.push("职责 2 缺少「卡片只提我下一步打算做什么、禁占位结束项、并与职责 4 实质选项区分」条款");
  }
  if (!/跳过或取消/.test(d2) || !/NO_REPLY/.test(d2) || !/不再追问或补发/.test(d2)) {
    problems.push("职责 2 缺少「跳过或取消卡片即彻底结束并保持静默（NO_REPLY）、不再追问或补发」隐式终局条款");
  }
  if (
    !/仅覆盖部分问题/.test(d2) ||
    !/先派发已定部分/.test(d2) ||
    !/剩余未答问题重发为\s*`?Needs you`?\s*卡片/.test(d2) ||
    !/依赖当前派发结果[\s\S]*等待说明中写明该依赖/.test(d2)
  ) {
    problems.push("职责 2 答复纪律缺少部分答复处理（先派发已定部分、同轮重发剩余 Needs you 卡片、依赖结果写明等待说明）");
  }

  // 职责 3：原生派工 + scratch 隔离 + 等待说明与目标同步 + Default-FAIL + Observed Fact vs Worker Claim + 巡检卡死诊断 + 四态裁决 + 2 轮熔断
  const d3 = getSection(h2, /职责\s*3/);
  if (!/原生派工/.test(d3) || !/<botHome>\/scratch\//.test(d3) || !/只读覆写/.test(d3) || !/到期日/.test(d3)) {
    problems.push("职责 3 缺少原生派工、<botHome>/scratch/ 隔离或只读覆写/到期日冻结预检");
  }
  if (
    !/等待说明固定写明三项/.test(d3) ||
    !/当前步骤与开始时间/.test(d3) ||
    !/预计完成时间/.test(d3) ||
    !/主人此刻是否需要操作/.test(d3)
  ) {
    problems.push("职责 3 缺少等待说明三项要素（当前步骤与开始时间、预计完成时间、主人此刻是否需要操作）");
  }
  if (
    !/拍板改变目标[\s\S]*同一次状态更新[\s\S]*事项描述[\s\S]*Done means/.test(d3) ||
    !/置为完成时首句写清完成了什么、还有什么未完成/.test(d3)
  ) {
    problems.push("职责 3 缺少目标变更同步改写事项描述与 Done means 或置为完成首句条款");
  }
  if (!/Default-FAIL/.test(d3) || !/Observed Fact/.test(d3) || !/Worker Claim/.test(d3)) {
    problems.push("职责 3 缺少 Default-FAIL 或 Observed Fact / Worker Claim 区分");
  }
  if (
    !/巡检核对当前命令、已运行时间与正常基线耗时/.test(d3) ||
    !/超出正常基线即按疑似卡死诊断/.test(d3) ||
    !/`?working`?\s*状态只作执行者宣称处理/.test(d3)
  ) {
    problems.push("职责 3 独立验收缺少巡检基线耗时诊断疑似卡死及 working 状态只作执行者宣称条款");
  }
  if (!/通过/.test(d3) || !/打回/.test(d3) || !/证据不足/.test(d3) || !/待主人判断/.test(d3)) {
    problems.push("职责 3 缺少四态裁决（通过 / 打回 / 证据不足 / 待主人判断）");
  }
  if (!/首次执行\s*\+\s*最多\s*2\s*轮自修/.test(d3)) {
    problems.push("职责 3 缺少「首次执行 + 最多 2 轮自修」熔断上限");
  }

  // 职责 4：呈报前 4 步预审
  const d4 = getSection(h2, /职责\s*4/);
  if (!/一手核实/.test(d4) || !/实测\s*\/\s*原文\s*\/\s*推断\s*\/\s*未知/.test(d4)) {
    problems.push("职责 4 缺少一手核实关键前提与四类可信度标注");
  }
  if (!/工作量/.test(d4) || !/最强反证/.test(d4) || !/翻盘条件/.test(d4) || !/不做/.test(d4) || !/不覆盖/.test(d4)) {
    problems.push("职责 4 缺少剔除工作量伪论点、最强反证与翻盘条件、或不做/先验与不覆盖边界");
  }

  // 持续迭代与单源沉淀
  const d5 = getSection(h2, /持续迭代|单源沉淀/);
  if (!/references\/owner-canon\.md/.test(d5) || !/GEMINI\.md/.test(d5) || !/SOUL\.md/.test(d5) || !/MEMORY\.md/.test(d5)) {
    problems.push("持续迭代与单源沉淀节缺少 owner-canon.md 指针、不复述 GEMINI.md 或 SOUL.md/MEMORY.md 边界");
  }

  // owner-canon.md 6 条核心跨项目真实判据
  const canonClean = stripCodeAndComments(canonRaw);
  const canonChecks = [
    [/workflow-interview/, "owner-canon.md 缺少「秘书绝不碰仓库流程文件（含 workflow-interview）」条目"],
    [/Junction[\s\S]*Hook|Hook[\s\S]*Junction/, "owner-canon.md 缺少「一手核实外部宿主行为边界与链接物理指向」反例"],
    [/工作量不参与决策/, "owner-canon.md 缺少「工作量不参与决策」条目"],
    [/SOUL\.md[\s\S]*MEMORY\.md/, "owner-canon.md 缺少「冻结与高危授权带到期日写入 SOUL.md，不得仅存 MEMORY.md」条目"],
    [/<botHome>\/scratch\//, "owner-canon.md 缺少「临时 spec 与草稿落 <botHome>/scratch/，禁污染 memory/」条目"],
    [/##\s*6\.\s*原生\s*`Needs you`\s*卡片收口与下一步提示/, "owner-canon.md 缺少条目 #6「原生 Needs you 卡片收口与下一步提示」"],
    [/正文极简[\s\S]*严禁在聊天正文手写纯文本[\s\S]*我下一步打算做什么[\s\S]*NO_REPLY/, "owner-canon.md 条目 #6 缺少 4 条原生卡片收口硬约束"],
  ];
  for (const [re, msg] of canonChecks) {
    if (!re.test(canonClean)) problems.push(msg);
  }

  return problems;
}

const files = walk(ROOT).sort();
const text = new Map(files.map((f) => [f, readFileSync(join(ROOT, f), "utf8")]));

// 1. 严格 5 文件极简白名单（无外部脚本/模板膨胀）
const missing = ALLOWED_FILES.filter((f) => !text.get(f)?.trim());
const extras = files.filter((f) => !ALLOWED_FILES.includes(f));
check("目录严格仅含 5 个规定文件且零脚本膨胀", [
  ...missing.map((f) => `缺少或为空: ${f}`),
  ...extras.map((f) => `禁止额外文件或脚本膨胀: ${f}`),
]);
if (missing.length > 0) {
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(1);
}

const skillRaw = text.get("SKILL.md");
const canonRaw = text.get("references/owner-canon.md");
const designRaw = text.get("references/design.md");
const fmMatch = skillRaw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
const meta = parseSimpleYaml(fmMatch?.[1] ?? "");
const desc = filled(meta.description) ? meta.description : "";
const lineCount = skillRaw.trimEnd().split(/\r?\n/).length;

// 2. frontmatter 与 ≤120 行硬上限
check("SKILL.md frontmatter 合规且 ≤120 行", [
  ...unless(Boolean(fmMatch), "缺少合法 YAML frontmatter"),
  ...unless(meta.name === basename(ROOT), `name '${meta.name}' 与目录名不一致`),
  ...unless(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(String(meta.name ?? "")) && String(meta.name ?? "").length <= 64, "name 非合法 kebab-case 或超长"),
  ...unless(desc.length > 0 && desc.length <= 1024 && !/[<>]/.test(desc), `description 异常（长度 ${desc.length} 或含尖括号）`),
  ...unless(String(meta["disable-model-invocation"]) !== "true", "语境触发技能不得启用 disable-model-invocation"),
  ...unless(lineCount <= 120, `SKILL.md 超出 120 行上限: ${lineCount} 行`),
]);

// 3. agents/openai.yaml 契约
const { interface: ui = {}, policy = {} } = parseSimpleYaml(text.get("agents/openai.yaml"));
check("agents/openai.yaml 元数据契约", [
  ...unless(ui.display_name === "bot-secretary", `display_name 不符: ${ui.display_name}`),
  ...unless(filled(ui.short_description), "short_description 为空"),
  ...unless(/(?<![\w$-])\$bot-secretary(?![\w-])/.test(String(ui.default_prompt ?? "")), "default_prompt 未引用 $bot-secretary"),
  ...unless(policy.allow_implicit_invocation === true, "allow_implicit_invocation 须为 true"),
]);

// 4. references/design.md 结构契约
const designClean = stripCodeAndComments(designRaw);
const designH2 = splitSections(designClean, 2);
const acRows = parseTableRows(designH2.get("验收条件") ?? "")[0]?.body ?? [];
const iterRows = parseTableRows(designH2.get("迭代记录") ?? "")[0]?.body ?? [];
const validAc = acRows.filter((r) => /^AC-\d+$/.test(r[0]) && filled(r[1])).length;
const validIter = iterRows.filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r[0]) && filled(r[1])).length;
check("references/design.md 四节与 AC/迭代记录表契约", [
  ...unless(/^触发模式[:：]\s*语境触发\s*$/m.test(designClean), "design.md 未声明「触发模式：语境触发」"),
  ...["意图与触发场景", "设计取舍", "验收条件", "迭代记录"]
    .filter((h) => !designH2.has(h))
    .map((h) => `缺少章节: ${h}`),
  ...unless(validAc >= 5, `验收条件表有效 AC 行不足: ${validAc}`),
  ...unless(validIter >= 1, `迭代记录表为空`),
]);

// 5. 相对链接完整且文档无占位符/本机绝对路径/宿主扫描根路径
const docs = files.filter((f) => f.endsWith(".md"));
const hygiene = [];
const placeholderRe = /\[\s*(?:TODO|TBD|FIXME)\s*[:\]]/i;
const scanRootRe = /(?:\.agents|\.claude|\.codex|\.cursor|\.gemini)[/\\]skills[/\\]|\bskills[/\\](?:pub|workflow|dev|ops|design|research)[/\\]/i;
const localMachineRe = /\bUsers[/\\]+(?!<)[^/\\\s]+[/\\]+|[A-Za-z]:[/\\]+GIT[/\\]+/i;
for (const doc of docs) {
  const raw = text.get(doc);
  const body = stripCodeAndComments(raw);
  for (const m of body.matchAll(/\]\(([^)\s]+)[^)]*\)/g)) {
    const target = m[1].split("#")[0];
    if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target) || /[<>{}$*]/.test(target)) continue;
    const abs = resolve(ROOT, dirname(doc), decodeURIComponent(target));
    if (!existsSync(abs)) hygiene.push(`断链引用: ${doc} -> ${target}`);
  }
  raw.split(/\r?\n/).forEach((line, idx) => {
    if (placeholderRe.test(line)) hygiene.push(`${doc}:${idx + 1} 含占位标记`);
    if (scanRootRe.test(line)) hygiene.push(`${doc}:${idx + 1} 含硬编码宿主扫描根路径`);
    if (localMachineRe.test(line)) hygiene.push(`${doc}:${idx + 1} 含本机绝对路径`);
  });
}
check("相对链接完整且无占位符、本机路径与扫描根路径", hygiene);

// 6. 核心 4 职责、唯一硬禁区、零私有宿主工具名与 owner-canon 契约
const baseDocs = { skillRaw, canonRaw };
check("核心 4 职责、唯一硬禁区、零私有工具名与 owner-canon 单源契约", validateContracts(baseDocs));

// 7. 防假绿突变反例自检（13 组破坏必须真实报错）
const mutations = [
  {
    name: "删弱不改代码硬禁区",
    patch: { ...baseDocs, skillRaw: baseDocs.skillRaw.replaceAll("绝不亲自修改仓库代码", "必要时可直接修改代码") },
  },
  {
    name: "删除轻量分级可视化阈值",
    patch: { ...baseDocs, skillRaw: baseDocs.skillRaw.replace(/≤3 方案且 ≤5 维度[^\n]+/, "全部用纯文本") },
  },
  {
    name: "删除「无法判断禁止换壳重推」条款",
    patch: { ...baseDocs, skillRaw: baseDocs.skillRaw.replace("禁止换壳重推", "可换种说法继续追问") },
  },
  {
    name: "删除 Default-FAIL 与 Observed Fact/Worker Claim 区分",
    patch: { ...baseDocs, skillRaw: baseDocs.skillRaw.replace("Observed Fact", "Summary").replace("Worker Claim", "Report") },
  },
  {
    name: "删除呈报前剔除工作量伪论点与最强反证",
    patch: { ...baseDocs, skillRaw: baseDocs.skillRaw.replace(/最强反证/g, "补充说明").replace(/翻盘条件/g, "注意事项") },
  },
  {
    name: "注入私有宿主工具名",
    patch: { ...baseDocs, skillRaw: `${baseDocs.skillRaw}\n调用 ask_question 提问。` },
  },
  {
    name: "删弱原生卡片收口禁正文手写纯文本选项与禁占位结束项",
    patch: {
      ...baseDocs,
      skillRaw: baseDocs.skillRaw
        .replaceAll("严禁在聊天正文手写纯文本", "可在聊天正文手写纯文本")
        .replaceAll("严禁把「本轮结束/不做了」", "可以把「本轮结束/不做了」"),
    },
  },
  {
    name: "删弱跳过或取消卡片后保持静默（NO_REPLY）条款",
    patch: {
      ...baseDocs,
      skillRaw: baseDocs.skillRaw
        .replaceAll("NO_REPLY", "继续礼貌询问")
        .replaceAll("不再追问或补发", "可再次补发确认"),
    },
  },
  {
    name: "删除 Owner Canon #6 原生卡片收口判据",
    patch: {
      ...baseDocs,
      canonRaw: baseDocs.canonRaw.replace(/##\s*6\.[\s\S]*$/, ""),
    },
  },
  {
    name: "删弱职责 2 部分答复先派已定并同轮重发剩余卡片条款（A1）",
    patch: {
      ...baseDocs,
      skillRaw: baseDocs.skillRaw.replace(
        "先派发已定部分，并在同一轮将剩余未答问题重发为 `Needs you` 卡片",
        "等待全部问题回复后再统一派发",
      ),
    },
  },
  {
    name: "删弱职责 3 等待说明固定三项要素条款（A2）",
    patch: {
      ...baseDocs,
      skillRaw: baseDocs.skillRaw.replace(
        "当前步骤与开始时间、预计完成时间、主人此刻是否需要操作",
        "简述当前进展即可",
      ),
    },
  },
  {
    name: "删弱职责 3 目标变更同步改写事项描述与 Done means 及完成首句条款（A3）",
    patch: {
      ...baseDocs,
      skillRaw: baseDocs.skillRaw
        .replace("同步改写事项描述与 `Done means`", "保留原描述后续再补")
        .replace("置为完成时首句写清完成了什么、还有什么未完成", "置为完成时简要回复已完成"),
    },
  },
  {
    name: "删弱职责 3 巡检基线耗时卡死诊断与 working 状态视为宣称条款（A4）",
    patch: {
      ...baseDocs,
      skillRaw: baseDocs.skillRaw
        .replace("超出正常基线即按疑似卡死诊断", "只要进程还在就继续等待")
        .replace("`working` 状态只作执行者宣称处理", "`working` 状态即视为正常运行"),
    },
  },
];
const mutationErrors = [];
for (const m of mutations) {
  if (validateContracts(m.patch).length === 0) {
    mutationErrors.push(`突变反例未被拦截（假绿风险）: ${m.name}`);
  }
}
check(`防假绿突变反例自检（${mutations.length} 组核心条款破坏均真实拦截）`, mutationErrors);

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
