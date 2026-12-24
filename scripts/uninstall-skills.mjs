#!/usr/bin/env node
import { existsSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import readline from "node:readline/promises";
import * as clack from "./vendor/clack-prompts.mjs";
import { uninstallBatch } from "./skill-install-batch.mjs";
import { discoverSkills } from "./skill-links.mjs";
import { effectiveRepoRoot } from "./skill-routing.mjs";
import {
  SKILL_LOCATIONS,
  displayHomePath,
  findSkillLocation,
  normalizeLocationKey,
  resolveAllUniqueLocations,
  resolveLocationInfo,
  userHome,
} from "./agent-registry.mjs";

const LEGACY_ALIASES = {
  agents: "shared",
  gemini: "antigravity",
};

const LOCATION_COUNT = SKILL_LOCATIONS.length;
const VALID_LOCATION_KEYS = [
  "agents",
  "claude",
  "workbuddy",
  "gemini",
  ...SKILL_LOCATIONS.map((l) => l.id).filter((id) => !["claude", "workbuddy"].includes(id)),
];

function isCustomPathTarget(val) {
  return isAbsolute(val) || val.includes("/") || val.includes("\\") || val.startsWith(".");
}

function resolveUninstallTargets(requested, home = userHome()) {
  if (requested !== null && requested !== undefined && requested !== "both" && requested !== "all") {
    const mapped = LEGACY_ALIASES[requested] ?? requested;
    const loc = findSkillLocation(mapped);
    if (loc) {
      const info = resolveLocationInfo(loc, home);
      return [{ key: info.normalizedKey, label: requested, display: info.display, path: info.path }];
    }
    if (isCustomPathTarget(requested)) {
      const abs = resolve(requested);
      return [{ key: normalizeLocationKey(abs), label: abs, display: displayHomePath(abs, home), path: abs }];
    }
    throw new Error(`非法 --target '${requested}'`);
  }

  if (requested === "both") {
    const seen = new Set();
    const out = [];
    for (const [label, id] of [["agents", "shared"], ["claude", "claude"]]) {
      const info = resolveLocationInfo(id, home);
      if (seen.has(info.normalizedKey)) continue;
      seen.add(info.normalizedKey);
      out.push({ key: info.normalizedKey, label, display: info.display, path: info.path });
    }
    return out;
  }

  // Default (null) and "all": cover shared + claude + every existing registered host directory
  const baseKeys = new Set([
    resolveLocationInfo("shared", home).normalizedKey,
    resolveLocationInfo("claude", home).normalizedKey,
  ]);
  const allUnique = resolveAllUniqueLocations(home);
  return allUnique
    .filter((loc) => baseKeys.has(loc.key) || existsSync(loc.path))
    .map((loc) => ({
      key: loc.key,
      label: loc.locationIds[0] === "shared" ? "agents" : loc.locationIds[0] === "antigravity" ? "gemini" : loc.locationIds[0],
      display: loc.display,
      path: loc.path,
    }));
}

const targetsLabel = (targets) => targets.map((t) => t.display).join(" + ");

function usage() {
  const defaultTargets = resolveUninstallTargets(null);
  console.log(`用法: node scripts/uninstall-skills.mjs [选项]

不带参数进入交互卸载（真终端为方向键 clack TUI，管道/CI/哑终端自动退回纯文本菜单）；
带任意参数则纯非交互（无 TTY 安全直接退出，不阻塞）。
只移除回执有效且未发生本地修改的本仓受管副本，以及指向本仓或共享副本的受管联接（只删联接本身）；外来技能与含本地改动的目录保持原样。
当前机器默认扫描范围：${targetsLabel(defaultTargets)}。

  --target agents|claude|workbuddy|gemini|both|all|<宿主目录ID>|<PATH>
                                卸载目标（both=共享+Claude；all=本机全部已存在的登记目录，共登记 ${LOCATION_COUNT} 个位置；
                                 也可指定 trae / codebuddy / codex 等登记 ID 或自定义目录路径）
  --dry-run                     只预览将移除的本仓副本与联接，不改动磁盘`);
}

function parseArgs(argv) {
  const options = { target: null, dryRun: false, help: false };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    const value = () => {
      const v = argv[++index];
      if (v === undefined) throw new Error(`缺少参数值: ${arg}`);
      return v;
    };
    if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--target") options.target = value();
    else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new Error(`未知参数: ${arg}`);
  }
  if (options.target !== null) {
    const mapped = LEGACY_ALIASES[options.target] ?? options.target;
    if (
      options.target !== "both" &&
      options.target !== "all" &&
      !findSkillLocation(mapped) &&
      !isCustomPathTarget(options.target)
    ) {
      throw new Error(`非法 --target '${options.target}'（可选: ${[...VALID_LOCATION_KEYS, "both", "all"].join(", ")} 或目录路径）`);
    }
  }
  return options;
}

function runUninstall({ target, dryRun }) {
  const targets = resolveUninstallTargets(target);
  const root = effectiveRepoRoot();
  const all = discoverSkills(join(root, "skills"));
  let failed = false;
  for (const t of uninstallBatch({ targets, all, selected: all.map((s) => s.name), dryRun, root })) {
    if (targets.length > 1) console.log(`\n=== ${t.label} (${t.display}) ===`);
    for (const { name, reason } of t.skipped) console.warn(`跳过 ${name} · ${reason}`);
    for (const failure of t.failures) console.error(failure);
    for (const m of t.materialized) console.log(`${m.display}/${m.name} 原联接到此共享副本，${dryRun ? "将" : "已"}转为独立安装`);
    console.log(dryRun ? "预览" : "执行", "保留", t.kept.length, "移除", t.removed.join(", "));
    if (t.failures.length > 0) failed = true;
  }
  return failed;
}

async function interactive() {
  return process.stdin.isTTY && process.stdout.isTTY ? interactiveTui() : interactivePlain();
}

async function interactiveTui() {
  clack.intro("parking-agents 技能卸载器");
  clack.log.info("只删回执有效且未修改的本仓副本，lark-* 等外来项与含本地改动的副本不动。");
  const defaultTargets = resolveUninstallTargets(null);
  const wbInfo = resolveLocationInfo("workbuddy");
  const agyInfo = resolveLocationInfo("antigravity");
  const target = await clack.select({
    message: "卸载目标",
    initialValue: "default",
    options: [
      {
        value: "default",
        label: `默认（推荐 · 本机全部已存在的登记目录，共登记 ${LOCATION_COUNT} 个位置）`,
        hint: targetsLabel(defaultTargets),
      },
      { value: "agents", label: `只卸共享目录 (${resolveLocationInfo("shared").display})` },
      { value: "claude", label: `只卸 Claude (${resolveLocationInfo("claude").display})` },
      ...(existsSync(wbInfo.path) ? [{ value: "workbuddy", label: `只卸 WorkBuddy (${wbInfo.display})` }] : []),
      ...(existsSync(agyInfo.path) ? [{ value: "gemini", label: `只卸 Antigravity (${agyInfo.display})` }] : []),
      { value: "both", label: "仅共享 + Claude", hint: "不含其他专属宿主目录" },
    ],
  });
  if (clack.isCancel(target)) {
    clack.cancel("已取消");
    return 0;
  }
  const targetRequest = target === "default" ? null : target;
  const resolved = resolveUninstallTargets(targetRequest);
  clack.note(`将清理 ${targetsLabel(resolved)} 里所有回执有效且未修改的本仓副本（外来项不动）。`, "卸载计划");
  const confirmed = await clack.confirm({ message: "确认执行?", initialValue: true });
  if (clack.isCancel(confirmed) || !confirmed) {
    clack.cancel("已取消，未做任何改动。");
    return 0;
  }
  const failed = runUninstall({ target: targetRequest, dryRun: false });
  clack.outro(failed ? "卸载结束：有失败项，见上方日志" : "卸载完成 ✓");
  return failed ? 1 : 0;
}

async function interactivePlain() {
  console.log("parking-agents 技能卸载器（只删回执有效且未修改的本仓副本，外来项不动）\n");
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
    const defaultTargets = resolveUninstallTargets(null);
    const wbInfo = resolveLocationInfo("workbuddy");
    const agyInfo = resolveLocationInfo("antigravity");
    console.log("卸载目标:");
    console.log(`  [1] ${resolveLocationInfo("shared").display}`);
    console.log(`  [2] ${resolveLocationInfo("claude").display}`);
    console.log("  [3] 共享 + Claude（不含其他专属目录）");
    console.log(`  [4] 只卸 ${wbInfo.display}${existsSync(wbInfo.path) ? "" : "（未检测到）"}`);
    console.log(`  [5] 只卸 ${agyInfo.display}${existsSync(agyInfo.path) ? "" : "（未检测到）"}`);
    console.log(`  [6] 全部已存在的登记目录（共登记 ${LOCATION_COUNT} 个位置，等价于 [0]）`);
    console.log(`  [0] 默认 = ${targetsLabel(defaultTargets)}（回车）`);
    const answer = await ask("选择 [0-6]（回车=0）: ", ["0", "1", "2", "3", "4", "5", "6"], "0");
    if (answer === null) {
      console.log("\n检测到非交互空输入，已安全退出（无任何磁盘改动）。");
      return 0;
    }
    const target =
      answer === "0"
        ? null
        : { "1": "agents", "2": "claude", "3": "both", "4": "workbuddy", "5": "gemini", "6": "all" }[answer];
    const resolved = resolveUninstallTargets(target);
    console.log(`\n即将清理 ${targetsLabel(resolved)} 里所有回执有效且未修改的本仓副本（外来项不动）。`);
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
    return runUninstall({ target, dryRun: false }) ? 1 : 0;
  } finally {
    rl.close();
  }
}

if (process.argv.length <= 2) {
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
  const failed = runUninstall({ target: options.target ?? null, dryRun: options.dryRun });
  process.exit(failed ? 1 : 0);
} catch (error) {
  console.error(`ERROR: ${error.message}`);
  usage();
  process.exit(2);
}
