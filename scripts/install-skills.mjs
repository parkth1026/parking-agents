#!/usr/bin/env node
/**
 * Unified installer entry: junction skills from this repo's skills/ tree into
 * user-level skill directories.
 *
 *   node scripts/install-skills.mjs                              interactive TUI
 *                                                                 (arrow keys +
 *                                                                 Enter; falls
 *                                                                 back to a plain
 *                                                                 menu when not a
 *                                                                 terminal)
 *   node scripts/install-skills.mjs --target all --set default   non-interactive
 *   node scripts/install-skills.mjs --target agents --set progress --dry-run
 *   node scripts/install-skills.mjs --target workbuddy --only deprecated --dry-run
 *   node scripts/install-skills.mjs --target gemini --dry-run
 *   node scripts/install-skills.mjs --skills cpu-monitor --dry-run
 *   node scripts/install-skills.mjs --list
 *
 * Any argument switches to pure non-interactive mode (CI/agent safe) with
 * defaults set=default and target = agents + claude (+ workbuddy when
 * ~/.workbuddy/skills exists, + gemini when ~/.gemini/config exists). Zero
 * arguments opens an interactive menu (readline). Exit codes: 0 ok, 1 failure,
 * 2 usage error.
 *
 * --only <category> / --skills a,b,c are explicit selections that BYPASS the
 * set exclusion (--only deprecated installs deprecated; --skills can reach
 * skills inside in-progress).
 */

import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import readline from "node:readline/promises";
import * as clack from "./vendor/clack-prompts.mjs";
import {
  SETS,
  TARGET_DIRS,
  discoverRepoSkills,
  geminiDetected,
  installSkills,
  repoRoot,
  repoSources,
  resolveTargetKeys,
  workbuddyDetected,
} from "./skill-links.mjs";

const TARGETS = TARGET_DIRS;

function usage() {
  const detected = [];
  if (workbuddyDetected()) detected.push("workbuddy (~/.workbuddy/skills)");
  if (geminiDetected()) detected.push("gemini (~/.gemini/config)");
  const detectNote = detected.length > 0
    ? `检测到 ${detected.join("、")} —— 默认（不带 --target）会附带安装`
    : "未检测到 workbuddy / gemini —— 默认仅装 agents + claude";
  console.log(`用法: node scripts/install-skills.mjs [选项]

不带参数进入交互安装（真终端为方向键 clack TUI，回车取高亮推荐项；
管道/CI/哑终端自动退回 plain 菜单，每步直接回车即取默认）。带任意参数则
纯非交互。目标解析规则：--target 缺省 = agents + claude +（检测到
~/.workbuddy/skills 时附加 workbuddy、检测到 ~/.gemini/config 时附加 gemini）；
当前机器：${detectNote}。

  --target agents|claude|workbuddy|gemini|both|all
                                安装目标（both=agents+claude 旧语义不变；
                                 all=含 workbuddy、gemini 在内的全部目标）
  --set default|progress|all    套档（默认 default；deprecated/in-progress 默认不装；
                                 整档安装会收走套装外的本仓旧链接）
  --only <分类>                 只装某个分类（绕过套档排除，如 --only deprecated；
                                 外科手术式：只动选中项，不做套装外清除，真跑安全）
  --skills a,b,c                只装指定技能（绕过套档排除，可跨分类；
                                 同上，只动选中项，不做套装外清除）
  --dry-run                     只报告，不改任何东西
  --list                        按分类列出技能与各套档是否包含，然后退出
  --ui                          直接启动图形管理界面（管理全部 Agent 的技能与 System Prompt）`);
}

function launchManagerUi() {
  const result = spawnSync(process.execPath, [join(repoRoot, "scripts", "skill-manager.mjs")], {
    stdio: "inherit",
  });
  return result.status ?? 0;
}

const TARGET_KEYS = Object.keys(TARGETS);
const TARGET_LABELS = {
  agents: "~/.agents/skills",
  claude: "~/.claude/skills",
  workbuddy: "~/.workbuddy/skills",
  gemini: "~/.gemini/config/skills",
};
const keysLabel = (keys) => keys.map((k) => TARGET_LABELS[k]).join(" + ");

function parseArgs(argv) {
  const options = { target: null, set: null, dryRun: false, only: null, skillNames: null, list: false, ui: false };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    const value = () => {
      const v = argv[++index];
      if (v === undefined) throw new Error(`缺少参数值: ${arg}`);
      return v;
    };
    if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--list") options.list = true;
    else if (arg === "--ui" || arg === "--manager") options.ui = true;
    else if (arg === "--target") options.target = value();
    else if (arg === "--set") options.set = value();
    else if (arg === "--only") options.only = value();
    else if (arg === "--skills") {
      options.skillNames = value()
        .split(",")
        .map((name) => name.trim())
        .filter(Boolean);
      if (options.skillNames.length === 0) throw new Error("--skills 名单不能为空");
    } else if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else {
      throw new Error(`未知参数: ${arg}`);
    }
  }
  if (options.target !== null && ![...TARGET_KEYS, "both", "all"].includes(options.target)) {
    throw new Error(`非法 --target '${options.target}'（可选: ${[...TARGET_KEYS, "both", "all"].join(", ")}）`);
  }
  if (options.set !== null && !(options.set in SETS)) {
    throw new Error(`非法 --set '${options.set}'（可选: ${Object.keys(SETS).join(", ")}）`);
  }
  if (options.only && options.skillNames) throw new Error("--only 与 --skills 不能同时使用");
  return options;
}

/** Per-category counts plus which named sets include each category. */
function categoryTable(skills) {
  const categories = new Map();
  for (const skill of skills) {
    const key = skill.category ?? "(无分类)";
    categories.set(key, (categories.get(key) ?? 0) + 1);
  }
  const rows = [...categories.entries()].sort(([a], [b]) => a.localeCompare(b));
  const inSet = (set, category) =>
    category !== "(无分类)" && !SETS[set].includes(category);
  return { rows, inSet };
}

function listMode(skills) {
  const { rows, inSet } = categoryTable(skills);
  console.log("分类      数量  default  progress  all");
  for (const [category, count] of rows) {
    const mark = (set) => (inSet(set, category) ? "  ✓   " : "  ✗   ");
    console.log(
      `${category.padEnd(10)}${String(count).padStart(3)}   ${mark("default")}    ${mark("progress")}  ✓`
    );
  }
  const count = (set) =>
    skills.filter((skill) => !skill.category || !SETS[set].includes(skill.category)).length;
  console.log(`\n共 ${skills.length} 个技能: default ${count("default")} / progress ${count("progress")} / all ${count("all")}`);
}

/** `target` is the raw request (string | null), resolved exactly once here. */
function runInstall({ target, set, dryRun, only, skillNames }) {
  const targets = resolveTargetKeys(target);
  let failed = false;
  for (const key of targets) {
    if (targets.length > 1) console.log(`\n=== ${key} ===`);
    const result = installSkills({
      sources: repoSources,
      target: TARGETS[key](),
      labelBase: repoRoot,
      dryRun,
      only,
      skillNames,
      excludeCategories: only || skillNames ? [] : SETS[set],
    });
    if (result.failures.length > 0) failed = true;
  }
  return failed;
}

/** Interactive entry: clack TUI on a real terminal, plain menu otherwise. */
async function interactive() {
  // Piped stdin / CI / dumb terminals (e.g. Git Bash mintty without winpty)
  // cannot drive the arrow-key UI, so they get the plain readline menu with
  // the same Enter-accepts-default semantics.
  return process.stdin.isTTY && process.stdout.isTTY ? interactiveTui() : interactivePlain();
}

async function interactiveTui() {
  const skills = discoverRepoSkills();
  const setCount = (set) =>
    skills.filter((skill) => !skill.category || !SETS[set].includes(skill.category)).length;

  clack.intro("parking-agents 技能安装器");
  const defaultKeys = resolveTargetKeys(null);
  const target = await clack.select({
    message: "安装目标",
    initialValue: "default",
    options: [
      { value: "default", label: `默认（推荐）`, hint: keysLabel(defaultKeys) },
      { value: "agents", label: "只装 ~/.agents/skills" },
      { value: "claude", label: "只装 ~/.claude/skills" },
      ...(workbuddyDetected()
        ? [{ value: "workbuddy", label: "只装 ~/.workbuddy/skills" }]
        : []),
      ...(geminiDetected()
        ? [{ value: "gemini", label: "只装 ~/.gemini/config/skills" }]
        : []),
      { value: "both", label: "agents + claude", hint: "不含可选宿主" },
      { value: "all", label: "全部目标", hint: keysLabel(TARGET_KEYS) },
      { value: "ui", label: "打开图形管理界面（Web UI）", hint: "可视化管理全部 Agent 的技能与 System Prompt" },
    ],
  });
  if (clack.isCancel(target)) return cancelled();
  if (target === "ui") {
    clack.outro("正在启动图形管理界面…");
    return launchManagerUi();
  }
  const targetRequest = target === "default" ? null : target;
  const targetKeys = resolveTargetKeys(targetRequest);

  const set = await clack.select({
    message: "套档",
    initialValue: "default",
    options: [
      { value: "default", label: "默认（推荐）", hint: `${setCount("default")} 个，排除 deprecated + in-progress` },
      { value: "progress", label: "含 in-progress", hint: `${setCount("progress")} 个，排除 deprecated` },
      { value: "all", label: "全部", hint: `${setCount("all")} 个` },
    ],
  });
  if (clack.isCancel(set)) return cancelled();

  clack.note(`将把 ${setCount(set)} 个技能（${set} 档）junction 到 ${keysLabel(targetKeys)}。`, "安装计划");
  const confirmed = await clack.confirm({ message: "确认执行?", initialValue: true });
  if (clack.isCancel(confirmed) || !confirmed) return cancelled("已取消，未做任何改动。");

  const failed = runInstall({ target: targetRequest, set, dryRun: false, only: null, skillNames: null });
  if (!failed) {
    const openUi = await clack.confirm({
      message: "安装完成。要顺便打开图形管理界面管理其他 Agent 或 System Prompt 吗？",
      initialValue: false,
    });
    if (!clack.isCancel(openUi) && openUi) {
      clack.outro("正在启动图形管理界面…");
      return launchManagerUi();
    }
  }
  clack.outro(failed ? "安装结束：有失败项，见上方日志" : "安装完成 ✓");
  return failed ? 1 : 0;
}

function cancelled(message = "已取消") {
  clack.cancel(message);
  return 0;
}

async function interactivePlain() {
  const skills = discoverRepoSkills();
  const { rows, inSet } = categoryTable(skills);
  const setCount = (set) =>
    skills.filter((skill) => !skill.category || !SETS[set].includes(skill.category)).length;

  console.log("parking-agents 技能安装器\n");
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  // Queue every line, even ones arriving before a prompt is shown (piped
  // stdin delivers all lines at once; rl.question would drop them).
  const lineQueue = [];
  let lineWaiter = null;
  rl.on("line", (line) => {
    if (lineWaiter) {
      const waiter = lineWaiter;
      lineWaiter = null;
      waiter(line);
    } else {
      lineQueue.push(line);
    }
  });
  const nextLine = () =>
    lineQueue.length > 0
      ? Promise.resolve(lineQueue.shift())
      : new Promise((res) => {
          lineWaiter = res;
        });
  const ask = async (prompt, valid, fallback) => {
    for (;;) {
      process.stdout.write(prompt);
      const answer = (await nextLine()).trim();
      if (answer === "" && fallback !== undefined) return fallback;
      if (valid.includes(answer)) return answer;
      const hint = fallback !== undefined ? `，或直接回车用默认 ${fallback}` : "";
      console.log(`无效选择: ${answer || "(空)"}，请输入 ${valid.join(" / ")}${hint}`);
    }
  };

  try {
    const defaultKeys = resolveTargetKeys(null);
    const wbLine = workbuddyDetected()
      ? "  [4] 只装 ~/.workbuddy/skills"
      : "  [4] 只装 ~/.workbuddy/skills（未检测到，不推荐）";
    const gmLine = geminiDetected()
      ? "  [5] 只装 ~/.gemini/config/skills"
      : "  [5] 只装 ~/.gemini/config/skills（未检测到，不推荐）";
    const missingOptional = [
      ...(!workbuddyDetected() ? ["workbuddy"] : []),
      ...(!geminiDetected() ? ["gemini"] : []),
    ];
    const allHint = missingOptional.length > 0 ? `（含未检测到的 ${missingOptional.join(" / ")}）` : "";
    console.log("一路直接回车 = 默认安装（" + keysLabel(defaultKeys) + " + default 档）。\n");
    console.log("① 安装目标:");
    console.log("  [1] ~/.agents/skills");
    console.log("  [2] ~/.claude/skills");
    console.log("  [3] agents + claude（不含 workbuddy / gemini）");
    console.log(wbLine);
    console.log(gmLine);
    console.log("  [6] 全部目标" + allHint);
    console.log("  [g] 打开图形管理界面（管理全部 Agent 的技能与 System Prompt）");
    console.log("  [0] 默认 = " + keysLabel(defaultKeys) + "（回车）");
    const targetAnswer = await ask("选择 [0-6/g]（回车=0）: ", ["0", "1", "2", "3", "4", "5", "6", "g", "G"], "0");
    if (targetAnswer.toLowerCase() === "g") {
      rl.close();
      return launchManagerUi();
    }

    console.log("\n② 套档:");
    console.log(`  [1] 默认       (${setCount("default")} 个，排除 deprecated + in-progress)（默认）`);
    console.log(`  [2] 含 in-progress (${setCount("progress")} 个，排除 deprecated)`);
    console.log(`  [3] 全部       (${setCount("all")} 个)`);
    const setAnswer = await ask("选择 [1-3]（回车=1）: ", ["1", "2", "3"], "1");

    const target =
      targetAnswer === "0" ? null
        : { "1": "agents", "2": "claude", "3": "both", "4": "workbuddy", "5": "gemini", "6": "all" }[targetAnswer];
    const set = { "1": "default", "2": "progress", "3": "all" }[setAnswer];
    const targetKeys = resolveTargetKeys(target);

    console.log(`\n即将把 ${setCount(set)} 个技能（${set} 档）junction 到 ${keysLabel(targetKeys)}。`);
    process.stdout.write("确认执行? [Y/n]: ");
    const confirm = (await nextLine()).trim().toLowerCase();
    if (confirm === "n" || confirm === "no") {
      console.log("已取消，未做任何改动。");
      return 0;
    }
    console.log();
    return runInstall({ target, set, dryRun: false, only: null, skillNames: null }) ? 1 : 0;
  } finally {
    rl.close();
  }
}

const hasArgs = process.argv.length > 2;

if (!hasArgs) {
  try {
    process.exit(await interactive());
  } catch (error) {
    console.error(`ERROR: ${error.message}`);
    process.exit(1);
  }
}

try {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    usage();
    process.exit(0);
  }
  if (options.list) {
    listMode(discoverRepoSkills());
    process.exit(0);
  }
  if (options.ui) {
    process.exit(launchManagerUi());
  }
  const target = options.target ?? null; // null = default: agents+claude+(workbuddy/gemini if detected)
  const set = options.set ?? "default";
  if (set !== "default" && (options.only || options.skillNames)) {
    console.warn("warning: --only / --skills 为显式选择，忽略 --set 套档排除（只动选中项，不做套装外清除）");
  }
  const failed = runInstall({
    target,
    set,
    dryRun: options.dryRun,
    only: options.only,
    skillNames: options.skillNames,
  });
  process.exit(failed ? 1 : 0);
} catch (error) {
  console.error(`ERROR: ${error.message}`);
  usage();
  process.exit(2);
}
