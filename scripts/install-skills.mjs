#!/usr/bin/env node
/**
 * Unified CLI installer entry: link (default) or copy skills from this repo's
 * skills/ tree into user-level skill directories.
 *
 *   node scripts/install-skills.mjs                                          interactive TUI / plain menu
 *   node scripts/install-skills.mjs --agents codex,zcode,claude --skills a,b routed by Agent (deduped)
 *   node scripts/install-skills.mjs --uninstall --skills a,b                 cross-location managed removal
 *   node scripts/install-skills.mjs --target all --set default               legacy target mode (compatible)
 *   node scripts/install-skills.mjs --target agents --set progress --dry-run
 *   node scripts/install-skills.mjs --skills ceo-copilot --dry-run
 *   node scripts/install-skills.mjs --agents codex,claude --skills a --mode copy   shared copy + links
 *   node scripts/install-skills.mjs --list
 *
 * GUI workspace has its own standalone launcher: manage-skills.cmd / manage-skills.command
 * (or `npm run skill-manager`, or `node scripts/install-skills.mjs --ui`).
 */

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import readline from "node:readline/promises";
import * as clack from "./vendor/clack-prompts.mjs";
import {
  SETS,
  TARGET_DIRS,
  discoverRepoSkills,
  discoverSkills,
  repoRoot,
} from "./skill-links.mjs";
import {
  AGENTS,
  deriveDefaultAgentIdsFromDetections,
  deriveWriteTargets,
  detectAgent,
  findAgent,
  normalizeLocationKey,
  recordCliLocator,
  resolveDefaultAgentIds,
  resolveLocationInfo,
  resolveLocationPath,
  userHome,
} from "./agent-registry.mjs";
import { installBatch } from "./skill-install-batch.mjs";
import { DEFAULT_INSTALL_MODE, combineInstallModeFlag } from "./skill-install-mode.mjs";
import { effectiveRepoRoot, executeRoutedSkillPlan, filterSkillsBySet, loadCatalog } from "./skill-routing.mjs";

const TARGETS = {
  agents: () => resolveLocationPath("shared"),
  claude: () => resolveLocationPath("claude"),
  workbuddy: () => resolveLocationPath("workbuddy"),
  gemini: () => resolveLocationPath("antigravity"),
  antigravity: () => resolveLocationPath("antigravity"),
};

const TARGET_KEYS = Object.keys(TARGET_DIRS);

const INSTALL_MODE_CHOICES = [
  { value: "link", label: "link 直链仓库工作目录（仓库改动立即生效 · 默认）" },
  { value: "copy", label: "copy 写 1 份副本到 ~/.agents/skills，其余宿主联接到它" },
];

function resolveLegacyTargetKeys(target) {
  if (target === "all") return Object.keys(TARGET_DIRS);
  if (target === "both") return ["agents", "claude"];
  if (target !== null && target in TARGET_DIRS) return [target];
  const keys = ["agents", "claude"];
  if (existsSync(resolveLocationPath("workbuddy"))) keys.push("workbuddy");
  return keys;
}

function usage() {
  const detected = [];
  if (existsSync(resolveLocationPath("workbuddy"))) detected.push("workbuddy (~/.workbuddy/skills)");
  const detectNote =
    detected.length > 0
      ? `检测到 ${detected.join("、")} —— 默认（不带 --target）会附带安装`
      : "默认仅装 agents + claude（Antigravity / agy 已直读 ~/.agents/skills 统一去重）";
  console.log(`用法: node scripts/install-skills.mjs [选项]

不带参数进入交互式快速安装（先选安装范围，再按检测到的已核实 Agent 自动推导并物理去重写入目录）。
带任意参数进入纯非交互模式（无 TTY 安全直接退出，不阻塞）。
独立图形化管理工作台请双击 manage-skills.cmd / manage-skills.command 或运行 npm run skill-manager。
当前机器：${detectNote}。

  --agents <id,id,...>          按目标 Agent 路由推导并物理去重写入目录（如 codex,zcode,claude）
  --uninstall                   与 --skills 搭配：跨所有已登记目录移除指定本仓技能的副本与联接（不动外来目录）
  --target agents|claude|workbuddy|gemini|both|all|<PATH>
                                按传统 4 目录物理目标安装（兼容既有脚本；all 会写入全部 4 个目录并按需新建；
                                 缺省装 agents + claude + 已存在的 workbuddy；日常推荐用 --agents）
  --set default|progress|all    套档（默认 default；deprecated/in-progress 默认不装；
                                 整档安装会收走套装外的未修改的本仓副本）
  --only <分类>                 只装某个顶层分类（绕过套档排除，外科手术式不做套装外清除）
  --skills a,b,c                只装（或配合 --uninstall 卸载）指定技能
  --mode link|copy              link（默认）= 各宿主目录直接联接到本仓 skills/ 工作目录，仓库改动立即生效；
                                copy = 写 1 份带回执的副本到 ~/.agents/skills，其余宿主目录联接到它（单一目标直接写副本）
  --link, --copy                --mode link / --mode copy 的简写
  --dry-run                     只预览计划，不改动磁盘
  --list                        按分类列出技能与各套档包含关系后退出
  --ui, --manager               直接启动图形化技能管理工作台`);
}

function launchManagerUi() {
  const result = spawnSync(process.execPath, [join(repoRoot, "scripts", "skill-manager.mjs")], {
    stdio: "inherit",
  });
  return result.status ?? 0;
}

function isCustomPathTarget(val) {
  return isAbsolute(val) || val.includes("/") || val.includes("\\") || val.startsWith(".");
}

function parseArgs(argv) {
  const options = {
    target: null,
    agents: null,
    uninstall: false,
    set: null,
    installMode: null,
    dryRun: false,
    only: null,
    skillNames: null,
    list: false,
    ui: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = () => {
      const v = argv[++index];
      if (v === undefined) throw new Error(`缺少参数值: ${arg}`);
      return v;
    };
    if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--mode") options.installMode = combineInstallModeFlag(options.installMode, value());
    else if (arg === "--link" || arg === "--copy") options.installMode = combineInstallModeFlag(options.installMode, arg.slice(2));
    else if (arg === "--list") options.list = true;
    else if (arg === "--ui" || arg === "--manager") options.ui = true;
    else if (arg === "--uninstall") options.uninstall = true;
    else if (arg === "--target") options.target = value();
    else if (arg === "--agents") {
      options.agents = value()
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean);
      if (options.agents.length === 0) throw new Error("--agents 名单不能为空");
      for (const id of options.agents) {
        if (!findAgent(id)) throw new Error(`未知 Agent '${id}'`);
      }
    } else if (arg === "--set") options.set = value();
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

  if (
    options.target !== null &&
    ![...Object.keys(TARGETS), "both", "all"].includes(options.target) &&
    !isCustomPathTarget(options.target)
  ) {
    throw new Error(`非法 --target '${options.target}'（可选: ${[...TARGET_KEYS, "both", "all"].join(", ")} 或目录路径）`);
  }
  if (options.target !== null && options.agents !== null) {
    throw new Error("--target 与 --agents 不能同时使用");
  }
  if (options.set !== null && !(options.set in SETS)) {
    throw new Error(`非法 --set '${options.set}'（可选: ${Object.keys(SETS).join(", ")}）`);
  }
  if (options.only && options.skillNames) {
    throw new Error("--only 与 --skills 不能同时使用");
  }
  if (options.uninstall && (!options.skillNames || options.skillNames.length === 0)) {
    throw new Error("--uninstall 需要搭配 --skills <a,b,...> 指定要卸载的本仓技能名（整目录卸载请用 scripts/uninstall-skills.mjs）");
  }
  if (options.uninstall && options.installMode !== null) {
    throw new Error("--uninstall 自动识别副本与联接，不接受 --mode / --link / --copy");
  }
  if (options.uninstall && options.target !== null) {
    throw new Error("--uninstall 会跨所有已登记目录清理所选 --skills，不支持同时传 --target（整目录卸载请运行 scripts/uninstall-skills.mjs --target <目标>）");
  }
  return options;
}

function categoryTable(skills) {
  const categories = new Map();
  for (const skill of skills) {
    const key = skill.category ?? "(无分类)";
    categories.set(key, (categories.get(key) ?? 0) + 1);
  }
  const rows = [...categories.entries()].sort(([a], [b]) => a.localeCompare(b));
  const inSet = (set, category) => category !== "(无分类)" && !SETS[set].includes(category);
  return { rows, inSet };
}

function listMode(skills) {
  const { rows, inSet } = categoryTable(skills);
  console.log("分类      数量  default  progress  all");
  for (const [category, count] of rows) {
    const mark = (set) => (inSet(set, category) ? "  ✓   " : "  ✗   ");
    console.log(`${category.padEnd(10)}${String(count).padStart(3)}   ${mark("default")}    ${mark("progress")}  ✓`);
  }
  const count = (set) => filterSkillsBySet(skills, set).length;
  console.log(`\n共 ${skills.length} 个技能: default ${count("default")} / progress ${count("progress")} / all ${count("all")}`);
}

function hasFatalSourceSkip(result, { explicitSkills = false } = {}) {
  const sourceSkips = (result.skipped ?? []).filter((s) => s.kind === "source");
  if (sourceSkips.length === 0) return false;
  if (explicitSkills) return true;
  const anyBrokenSource = sourceSkips.some(
    (s) => !String(s.reason ?? "").includes("untracked files need explicit inclusion:"),
  );
  if (anyBrokenSource) return true;
  const progressed =
    (result.created?.length ?? 0) +
    (result.repaired?.length ?? 0) +
    (result.kept?.length ?? 0) +
    (result.skippedConflict?.length ?? 0);
  return progressed === 0;
}

function printFallbacks(target, indent) {
  for (const p of target.plans) if (p.fallbackReason) console.log(`${indent}${p.name} 未按所选模式安装 · ${p.fallbackReason}`);
}

function runLegacyTargetInstall({ target, set, installMode, dryRun, only, skillNames }) {
  const root = effectiveRepoRoot();
  const all = discoverSkills(join(root, "skills"));
  const selected = only
    ? all.filter((s) => s.category === only).map((s) => s.name)
    : skillNames ?? filterSkillsBySet(all, set).map((s) => s.name);
  const known = new Set(all.map((s) => s.name));
  const unknown = selected.filter((name) => !known.has(name));
  if (unknown.length > 0) {
    console.error(`ERROR: 未知技能: ${unknown.join(", ")}`);
    return true;
  }
  if (selected.length === 0) {
    const available = [...new Set(all.map((s) => s.category).filter(Boolean))].sort().join(", ");
    console.error(`ERROR: 未知分类 '${only}'（可选: ${available}）`);
    return true;
  }

  const custom = target !== null && isCustomPathTarget(target) && !(target in TARGETS);
  const locations = custom
    ? [{ label: resolve(target), path: resolve(target) }]
    : resolveLegacyTargetKeys(target === "antigravity" ? "gemini" : target).map((label) => ({ label, path: TARGETS[label]() }));
  const targets = new Map();
  for (const t of locations) {
    const key = normalizeLocationKey(t.path);
    if (!targets.has(key)) targets.set(key, { ...t, key });
  }
  const rowSets = installBatch({
    installMode,
    targets: [...targets.values()],
    all,
    selected,
    verb: only || skillNames ? "install" : "sync-set",
    dryRun,
    root,
  });

  const dirByName = new Map(all.map((s) => [s.name, s.dir]));
  let failed = false;
  for (const t of rowSets) {
    if (rowSets.length > 1) console.log(`\n=== ${t.label ?? "agents"} ===`);
    if (t.implicit) console.log(`${t.display} 不在所选目标内，作为共享副本存放目录写入`);
    console.log(`安装模式 ${installMode}`);
    console.log(`created (${t.created.length}):`);
    for (const name of t.created) console.log(`  ${name}  <-  ${relative(root, dirByName.get(name))}`);
    for (const { name, reason } of t.skipped) console.warn(`跳过 ${name} · ${reason}`);
    printFallbacks(t, "");
    for (const failure of t.failures) console.error(failure);
    console.log(dryRun ? "预览" : "执行", "更新", t.repaired.join(", "), "保留", t.kept.length, "移除", t.removed.join(", "), "复制字节", t.bytesCopied);
    if (t.failures.length > 0 || hasFatalSourceSkip(t, { explicitSkills: Boolean(skillNames?.length) })) failed = true;
  }
  if (!dryRun && !failed) recordCliLocator({ repoRoot: root });
  return failed;
}

function resolveSkillsSelectionForRouted({ only, skillNames, set }) {
  if (skillNames) return { verb: "install", skills: skillNames, set };
  if (only) {
    const all = discoverRepoSkills();
    const matched = all.filter((s) => s.category === only).map((s) => s.name);
    if (matched.length === 0) {
      const avail = [...new Set(all.map((s) => s.category).filter(Boolean))].sort().join(", ");
      throw new Error(`未知分类 '${only}'（可选: ${avail}）`);
    }
    return { verb: "install", skills: matched, set };
  }
  return { verb: "sync-set", skills: null, set: set ?? "default" };
}

function runRoutedCli({ agents, explicitAgents = false, set, installMode, dryRun, only, skillNames, uninstall }) {
  if (uninstall) {
    const scopedAgents = agents ?? resolveDefaultAgentIds();
    const onlyKeys = explicitAgents ? deriveWriteTargets(scopedAgents).map((t) => t.key) : null;
    const res = executeRoutedSkillPlan({
      verb: "uninstall",
      agents: scopedAgents,
      skills: skillNames,
      onlyKeys,
      dryRun,
    });
    const prefix = dryRun ? "[DRY-RUN] " : "";
    if (res.targets.length === 0) {
      console.log(`${prefix}未在任何已登记目录发现所选技能的受管安装（外来与手工安装目录未改动）。`);
      return false;
    }
    let failed = false;
    for (const t of res.targets) {
      for (const row of t.skipped) console.warn(row.name, row.reason);
      if (!t.ok) {
        failed = true;
        console.error(`✗ ${t.display}: ${t.error}`);
      } else {
        console.log(`${prefix}已从 ${t.display} 移除 ${t.removed.length} 项受管安装：${t.removed.join(", ")}`);
      }
      for (const m of t.materialized) console.log(`${prefix}  ${m.display}/${m.name} 原联接到此共享副本，${dryRun ? "将" : "已"}转为独立安装`);
    }
    console.log("（外来与手工安装目录未改动）");
    return failed;
  }

  const sel = resolveSkillsSelectionForRouted({ only, skillNames, set });
  const res = executeRoutedSkillPlan({
    verb: sel.verb,
    agents,
    skills: sel.skills,
    set: sel.set,
    installMode,
    dryRun,
  });

  const prefix = dryRun ? "[DRY-RUN] " : "";
  console.log(`${prefix}目标 Agent: ${agents.join(", ")} → 推导物理目录 ${res.targets.length} 处（安装模式 ${installMode}）：`);
  let failed = false;
  for (const t of res.targets) {
    if (!t.ok) {
      failed = true;
      console.error(`  ✗ ${t.display} 失败: ${t.error}`);
      continue;
    }
    const parts = [];
    if (t.implicit) parts.push("共享副本存放目录");
    if (t.created.length) parts.push(`+${t.created.length} ${dryRun ? "将新建" : "新建"}`);
    if (t.repaired.length) parts.push(`${t.repaired.length} 更新`);
    if (t.kept.length) parts.push(`${t.kept.length} 已存在保持`);
    if (t.removed.length) parts.push(`-${t.removed.length} 套档外移除`);
    for (const change of t.changes) {
      if (change.removed.length) parts.push(change.name + " 将删除 " + change.removed.join(", "));
    }
    if (t.skippedConflict.length) parts.push(`${t.skippedConflict.length} 受保护项跳过 (${t.skippedConflict.join(", ")})`);
    if (t.skippedSource?.length) parts.push(`${t.skippedSource.length} 源目录未就绪跳过 (${t.skippedSource.join(", ")})`);
    if (hasFatalSourceSkip(t, { explicitSkills: Boolean(skillNames?.length) })) failed = true;
    for (const row of t.skipped) console.warn(row.name, row.reason);
    console.log(`  ${t.display.padEnd(28)} ${parts.join("，") || "无变更"}`);
    printFallbacks(t, "    ");
  }
  return failed;
}

function cancelled(message = "已取消") {
  clack.cancel(message);
  return 0;
}

async function interactive() {
  return process.stdin.isTTY && process.stdout.isTTY ? interactiveTui() : interactivePlain();
}

async function interactiveTui() {
  const skills = discoverRepoSkills();
  const catalog = loadCatalog();
  const formalCount = filterSkillsBySet(skills, "default").length;
  const devCount = skills.filter((s) => s.category === "in-progress").length;
  const depCount = skills.filter((s) => s.category === "deprecated").length;
  const recSkills = catalog.recommended.skills;

  clack.intro(`Parking Skills · 本仓 ${skills.length} 个技能（${formalCount} 正式 / ${devCount} 开发中 / ${depCount} 已废弃）`);

  const scope = await clack.select({
    message: "安装范围",
    initialValue: "formal",
    options: [
      { value: "formal", label: `正式全集（${formalCount} 个正式技能 · 默认）` },
      { value: "recommended", label: `精选推荐组合（${recSkills.length} 个核心套装与高频单技能）` },
      { value: "suites", label: `按套装选择（${catalog.suites.map((s) => s.title).join(" / ")}）` },
    ],
  });
  if (clack.isCancel(scope)) return cancelled();

  let selectedSkills = null;
  let verb = "sync-set";
  if (scope === "recommended") {
    verb = "install";
    selectedSkills = recSkills;
  } else if (scope === "suites") {
    const pickedSuiteIds = await clack.multiselect({
      message: "选择要安装的核心套装（空格切换，回车确认）",
      initialValues: catalog.recommended.suiteIds,
      options: catalog.suites.map((s) => ({
        value: s.id,
        label: `${s.title}（${s.skills.length} 个技能）`,
        hint: s.origin,
      })),
    });
    if (clack.isCancel(pickedSuiteIds)) return cancelled();
    verb = "install";
    const pickedSuiteSet = new Set(pickedSuiteIds);
    selectedSkills = catalog.suites.filter((s) => pickedSuiteSet.has(s.id)).flatMap((s) => s.skills);
    if (selectedSkills.length === 0) {
      clack.cancel("未选择任何套装，未执行改动。");
      return 0;
    }
  }

  const detectedAgentSet = new Set(AGENTS.filter((a) => detectAgent(a).detected).map((a) => a.id));
  const defaultAgents = deriveDefaultAgentIdsFromDetections(detectedAgentSet);
  const defaultAgentSet = new Set(defaultAgents);
  const candidateAgents = AGENTS.filter((a) => detectedAgentSet.has(a.id) || defaultAgentSet.has(a.id));
  const pickedAgents = await clack.multiselect({
    message: "目标 Agent（按本机探测预选，空格切换，回车确认）",
    initialValues: defaultAgents,
    options: candidateAgents.map((a) => {
      const dest = a.writeMode === "shared" ? "~/.agents/skills（共享）" : resolveLocationInfo(a.ownLocationId).display;
      const hint = a.optIn ? "上游登记·未实机，默认不勾" : a.decisionNote ? "共享·本机实证去重" : undefined;
      return {
        value: a.id,
        label: `${a.name.padEnd(20)} → ${dest}`,
        hint,
      };
    }),
  });
  if (clack.isCancel(pickedAgents)) return cancelled();
  if (pickedAgents.length === 0) {
    clack.cancel("未选择任何目标 Agent，未执行改动。");
    return 0;
  }
  const installMode = await clack.select({
    message: "安装模式",
    initialValue: DEFAULT_INSTALL_MODE,
    options: INSTALL_MODE_CHOICES,
  });
  if (clack.isCancel(installMode)) return cancelled();
  const preview = executeRoutedSkillPlan({
    verb,
    agents: pickedAgents,
    skills: selectedSkills,
    set: "default",
    installMode,
    dryRun: true,
  });

  const planLines = preview.targets.map((t) => {
    const parts = [];
    if (t.created.length) parts.push(`+${t.created.length} 新建`);
    if (t.repaired.length) parts.push(`${t.repaired.length} 更新`);
    if (t.kept.length) parts.push(`${t.kept.length} 已存在跳过`);
    if (t.removed.length) parts.push(`-${t.removed.length} 套档外移除`);
    for (const change of t.changes) {
      if (change.removed.length) parts.push(change.name + " 将删除 " + change.removed.join(", "));
    }
    if (t.skippedConflict.length) parts.push(`${t.skippedConflict.length} 受保护项跳过（${t.skippedConflict.join(", ")}）`);
    if (t.skippedSource?.length) parts.push(`${t.skippedSource.length} 源目录未就绪跳过（${t.skippedSource.join(", ")}）`);
    return `  ${t.display.padEnd(28)} ${parts.join("，") || "无变更"}`;
  });
  clack.note(planLines.join("\n"), `写入计划（物理路径去重后共 ${preview.targets.length} 处）`);

  const confirmed = await clack.confirm({ message: "确认执行？", initialValue: true });
  if (clack.isCancel(confirmed) || !confirmed) return cancelled("已取消，未做任何改动。");

  const t0 = Date.now();
  const applied = executeRoutedSkillPlan({
    previews: preview.previews,
    verb,
    agents: pickedAgents,
    skills: selectedSkills,
    set: "default",
    installMode,
    dryRun: false,
  });
  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  const failedTargets = applied.targets.filter((t) => !t.ok);
  const skippedTotal = applied.targets.reduce((acc, t) => acc + t.skippedConflict.length, 0);
  const skippedSrcTotal = applied.targets.reduce((acc, t) => acc + (t.skippedSource?.length ?? 0), 0);

  if (failedTargets.length > 0) {
    for (const ft of failedTargets) console.error(`✗ ${ft.display}: ${ft.error}`);
    clack.outro("安装结束：部分位置写入失败，见上方日志");
    return 1;
  }

  console.log(
    `✔ 已完成 ${applied.targets.length} 个物理位置的安装（耗时 ${elapsed}s${skippedTotal ? `，跳过 ${skippedTotal} 项受保护的安装` : ""}${skippedSrcTotal ? `，跳过 ${skippedSrcTotal} 项未就绪源目录` : ""}）`,
  );

  const openUi = await clack.confirm({
    message: "是否打开图形化技能管理工作台查看详情或处理冲突？",
    initialValue: false,
  });
  if (!clack.isCancel(openUi) && openUi) {
    clack.outro("正在启动图形管理界面…");
    return launchManagerUi();
  }
  clack.outro("安装完成 ✓");
  return 0;
}

async function interactivePlain() {
  const skills = discoverRepoSkills();
  const catalog = loadCatalog();
  const setCount = (set) => filterSkillsBySet(skills, set).length;
  const defaultAgents = resolveDefaultAgentIds();
  const defaultTargets = deriveWriteTargets(defaultAgents);

  console.log(`Parking Skills · 本仓 ${skills.length} 个技能\n`);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const lineQueue = [];
  let lineWaiter = null;
  let rlClosed = false;
  rl.on("line", (line) => {
    if (lineWaiter) {
      const waiter = lineWaiter;
      lineWaiter = null;
      waiter(line);
    } else {
      lineQueue.push(line);
    }
  });
  rl.on("close", () => {
    rlClosed = true;
    if (lineWaiter) {
      const waiter = lineWaiter;
      lineWaiter = null;
      waiter(null);
    }
  });
  const nextLine = () => {
    if (lineQueue.length > 0) return Promise.resolve(lineQueue.shift());
    if (rlClosed) return Promise.resolve(null);
    return new Promise((res) => {
      lineWaiter = res;
    });
  };
  const ask = async (prompt, valid, fallback) => {
    for (;;) {
      process.stdout.write(prompt);
      const raw = await nextLine();
      if (raw === null) return null;
      const answer = raw.trim();
      if (answer === "" && fallback !== undefined) return fallback;
      if (valid.includes(answer)) return answer;
      const hint = fallback !== undefined ? `，或直接回车用默认 ${fallback}` : "";
      console.log(`无效选择: ${answer || "(空)"}，请输入 ${valid.join(" / ")}${hint}`);
    }
  };

  try {
    console.log("① 安装范围:");
    console.log(`  [1] 正式全集       (${setCount("default")} 个，排除 deprecated + in-progress)（默认）`);
    console.log(`  [2] 精选推荐组合   (${catalog.recommended.skills.length} 个核心套装与高频单技能)`);
    console.log(`  [3] 含 in-progress (${setCount("progress")} 个，排除 deprecated)`);
    console.log(`  [4] 全部           (${setCount("all")} 个)`);
    const scopeAnswer = await ask("选择 [1-4]（回车=1）: ", ["1", "2", "3", "4"], "1");
    if (scopeAnswer === null) {
      console.log("\n检测到非交互空输入，已安全退出（无任何磁盘改动）。");
      return 0;
    }

    console.log("\n② 目标 Agent 推导范围:");
    console.log(`  [0] 按本机探测自动推导 = ${defaultTargets.map((t) => t.display).join(" + ")}（默认）`);
    console.log("  [1] 只装共享 ~/.agents/skills");
    console.log("  [2] 只装 ~/.claude/skills");
    console.log("  [3] 共享 + Claude（不含其他专属目录）");
    const agentAnswer = await ask("选择 [0-3]（回车=0）: ", ["0", "1", "2", "3"], "0");
    if (agentAnswer === null) {
      console.log("\n输入流结束，已安全退出（无任何磁盘改动）。");
      return 0;
    }

    const AGENT_CHOICES = {
      "0": defaultAgents,
      "1": ["codex"],
      "2": ["claude"],
      "3": ["codex", "claude"],
    };
    const chosenAgents = AGENT_CHOICES[agentAnswer] ?? defaultAgents;

    console.log("\n③ 安装模式:");
    INSTALL_MODE_CHOICES.forEach((c, i) => console.log(`  [${i + 1}] ${c.label}`));
    const modeAnswer = await ask("选择 [1-2]（回车=1）: ", ["1", "2"], "1");
    if (modeAnswer === null) {
      console.log("\n输入流结束，已安全退出（无任何磁盘改动）。");
      return 0;
    }
    const installMode = INSTALL_MODE_CHOICES[Number(modeAnswer) - 1].value;

    const resolvedTargets = deriveWriteTargets(chosenAgents);
    const isRecommended = scopeAnswer === "2";
    const chosenSet = scopeAnswer === "3" ? "progress" : scopeAnswer === "4" ? "all" : "default";
    const countLabel = isRecommended ? catalog.recommended.skills.length : setCount(chosenSet);

    console.log(`\n即将以 ${installMode} 模式把 ${countLabel} 个技能安装到 ${resolvedTargets.map((t) => t.display).join(" + ")}。`);
    let confirmed = null;
    for (;;) {
      process.stdout.write("确认执行? [Y/n]: ");
      const rawConfirm = await nextLine();
      if (rawConfirm === null) {
        console.log("\n输入流结束，未做任何改动。");
        return 0;
      }
      const confirm = rawConfirm.trim().toLowerCase();
      if (confirm === "" || confirm === "y" || confirm === "yes") {
        confirmed = true;
        break;
      }
      if (confirm === "n" || confirm === "no") {
        confirmed = false;
        break;
      }
      console.log(`无效输入: ${rawConfirm.trim()}，请输入 y / yes 或 n / no（直接回车默认确认 Y）`);
    }
    if (!confirmed) {
      console.log("已取消，未做任何改动。");
      return 0;
    }
    console.log();
    const res = executeRoutedSkillPlan({
      verb: isRecommended ? "install" : "sync-set",
      agents: chosenAgents,
      skills: isRecommended ? catalog.recommended.skills : null,
      set: chosenSet,
      installMode,
      dryRun: false,
    });
    const failed = res.targets.some((t) => !t.ok || hasFatalSourceSkip(t));
    for (const t of res.targets) {
      if (!t.ok) console.error(`✗ ${t.display}: ${t.error}`);
      else {
        const extra = [
          ...(t.repaired.length ? [`${t.repaired.length} 更新`] : []),
          `${t.kept.length} 保持`,
          ...(t.skippedConflict.length ? [`${t.skippedConflict.length} 受保护跳过`] : []),
          ...(t.skippedSource?.length ? [`${t.skippedSource.length} 源未就绪跳过`] : []),
        ].join(", ");
        console.log(`✔ ${t.display}: +${t.created.length} 新建, ${extra}`);
      }
    }
    return failed ? 1 : 0;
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
  const set = options.set ?? "default";
  const installMode = options.installMode ?? DEFAULT_INSTALL_MODE;
  if (set !== "default" && (options.only || options.skillNames)) {
    console.warn("warning: --only / --skills 为显式选择，忽略 --set 套档排除（只动选中项，不做套装外清除）");
  }
  if (options.uninstall || options.agents !== null) {
    const failed = runRoutedCli({
      agents: options.agents ?? resolveDefaultAgentIds(),
      explicitAgents: options.agents !== null,
      set,
      installMode,
      dryRun: options.dryRun,
      only: options.only,
      skillNames: options.skillNames,
      uninstall: options.uninstall,
    });
    process.exit(failed ? 1 : 0);
  }
  const target = options.target ?? null;
  const failed = runLegacyTargetInstall({
    target,
    set,
    installMode,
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
