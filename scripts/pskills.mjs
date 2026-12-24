#!/usr/bin/env node
/**
 * Unified cross-platform short-verb CLI (`pskills` / `parking-skills`).
 * Zero external dependencies — pure Node built-in modules.
 *
 * Subcommands:
 *   pskills install [--agents a,b] [--skills s1,s2 | --set default|progress|all | --only <cat>] [--target <t>] [--mode link|copy] [--dry-run] [--json]
 *   pskills remove  [--skills s1,s2] [--agents a,b] [--target <t> | --all] [--dry-run] [--json]   (alias: uninstall)
 *   pskills adopt   --skills s1,s2 [--target <t>] [--dry-run] [--json]
 *   pskills status  [--agents a,b] [--skills s1,s2] [--json]
 *   pskills doctor  [--json]
 *   pskills list    [--set default|progress|all] [--json]
 *   pskills ui      [--port <n>] [--no-open] [--rebuild] [--build-only]
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import {
  AGENTS,
  SKILL_LOCATIONS,
  deriveWriteTargets,
  detectAgent,
  displayHomePath,
  findAgent,
  findSkillLocation,
  normalizeLocationKey,
  recordCliLocator,
  resolveAllUniqueLocations,
  resolveDefaultAgentIds,
  resolveLocationInfo,
  userHome,
} from "./agent-registry.mjs";
import { installBatch, summarizeTargets, uninstallBatch } from "./skill-install-batch.mjs";
import { DEFAULT_INSTALL_MODE, INSTALL_MODES, combineInstallModeFlag, inspectManagedLink } from "./skill-install-mode.mjs";
import { RECEIPT_FILE, STATE_DIR, adoptSkill, inspect, inspectForeign, readReceipt } from "./skill-install-copy.mjs";
import { SETS, repoRoot } from "./skill-links.mjs";
import { printDoctorHuman, runDoctor } from "./skill-doctor.mjs";
import {
  addExternalSource,
  resolveExternalWriteTargets,
  listExternalSources,
  removeExternalSource,
  updateExternalSourcesAsync,
  computeOperationPreviewDigest,
} from "./skill-external-sources.mjs";
import {
  applyPreset,
  deleteCustomPreset,
  listPresets,
  saveCustomPreset,
} from "./skill-presets.mjs";
import { exportProfile, importProfile } from "./skill-profile.mjs";
import { buildShareBundle } from "./build-share-bundle.mjs";

export { runDoctor };
import {
  assertValidSkillEntryNames,
  buildEnrichedCatalogAndSkills,
  discoverAvailableRepoSkills,
  effectiveRepoRoot,
  executeRoutedSkillPlan,
  filterSkillsBySet,
  isHostMetadata,
  listAvailableRepoSkillMeta,
  loadCatalog,
  resolveDelegatedSkills,
  toResolvedRepoSkill,
} from "./skill-routing.mjs";

const LEGACY_LOCATION_ALIASES = {
  agents: "shared",
  gemini: "antigravity",
};

class CliUsageError extends Error {
  constructor(message) {
    super(message);
    this.name = "CliUsageError";
    this.exitCode = 2;
  }
}

function readPackageMeta() {
  const wsRoot = effectiveRepoRoot();
  const raw = JSON.parse(readFileSync(join(wsRoot, "package.json"), "utf8"));
  return { name: raw.name ?? "parking-skills", version: raw.version ?? "0.0.0" };
}

function usageText() {
  return `用法: pskills <子命令> [选项]

子命令:
  protocol    只读查询工具版本、协议和能力（JSON）
  install     安装或按档同步本仓受管技能副本（按目标 Agent 自动物理路径去重）
              选项: --agents <a,b>  --skills <s1,s2>  --preset <id>  --set <default|progress|all>
                    --only <分类>   --target <目标>   --project <项目目录>   --mode <link|copy>  --dry-run  --json
  preset      管理与应用命名预设组（内置场景精选 + ~/.parking-agents/presets.json 自定义预设）
              用法: pskills preset list [--json]
                    pskills preset save <id> --title <标题> --skills <s1,s2> [--blurb <简介>] [--mode <link|copy>] [--json]
                    pskills preset delete <id> [--json]
                    pskills preset apply <id> [--agents <a,b> | --target <目标> | --project <项目目录>] [--fill-missing | --sync] [--mode <link|copy>] [--dry-run] [--json]
  export      导出跨设备可分享的技能配置清单（skills-profile.json，自动剥离本机路径与仅本机项；别名: profile export）
              用法: pskills export [--out <文件>] [--skills <s1,s2>] [--preset <id>] [--json]
  import      预检并导入 skills-profile.json 或社区 skills-lock.json（哈希或路径异常时零写入中止；别名: profile import）
              用法: pskills import <文件> [--agents <a,b> | --target <目标> | --project <项目目录>] [--mode <link|copy>] [--dry-run] [--json]
  add         从外部技能源（owner/repo、Git URL、本地目录、.zip/.skill）体检并安装外部技能
              用法: pskills add <source> [--ref <ref>] [--skill <s1,s2>]
                    [--agents <a,b> | --target <目标> | --project <项目目录>] [--dry-run] [--json]
  update      拉取已登记外部 Git 技能源的最新远端提交并安全升级（自动保护本地已修改副本）
              选项: --source <id>  --skills <s1,s2>  --agents <a,b>  --target <目标>
                    --project <项目目录>  --dry-run  --json
  source      查看或解绑已登记外部技能源
              用法: pskills source list [--json]
                    pskills source remove <id> [--uninstall] [--dry-run] [--expected-preview <摘要>] [--json]
  remove      移除本仓或外部受管技能副本（别名: uninstall；保留外来项与本地修改）
              选项: --skills <s1,s2>  --agents <a,b>  --target <目标>  --all  --dry-run  --expected-preview <摘要>  --json
  adopt       只读预览或无损接管外来技能目录/软链为独立受管副本（绝不改动软链外部源目录）
              选项: --skills <s1,s2>  --target <目标>  --dry-run  --json
  status      查看本机已识别 Agent 与技能目录安装状态
              选项: --agents <a,b>  --skills <s1,s2>  --project <项目目录>  --json
  doctor      跨宿主全量健康诊断（重复读取、外来条目/软链、本地漂移、已退役副本）
              选项: --json
  list        列出本仓可用技能、外部委托与用户已接入外部技能源
              选项: --set <default|progress|all>  --json
  ui          启动本地回环图形化管理工作台（127.0.0.1）
              选项: --port <0-65535>  --no-open  --rebuild  --build-only
  pack        从本项目的 Git HEAD 打包，在临时目录构建前端，不使用本地 dist。
              用法: pskills pack [--out <输出.zip>] [--json]

安装模式（install、preset apply 与 import）。未指定时，preset 与 import 先用清单中保存的模式，没有保存则为 link:
  --mode link    默认。各宿主目录直接联接到本仓 skills/ 工作目录，仓库改动立即生效；外部来源、分发包和不支持联接的技能改用副本（别名: --link）
  --mode copy    写 1 份带回执的副本到 ~/.agents/skills，其余宿主目录联接到它；只有 1 个目标目录时直接写副本（别名: --copy）

全局选项:
  -h, --help     显示帮助信息并退出
  -v, --version  显示版本号并退出`;
}

function isCustomPathTarget(val) {
  return isAbsolute(val) || val.includes("/") || val.includes("\\") || val.startsWith(".");
}

function parseCsvList(raw, flagName) {
  const items = String(raw)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (items.length === 0) throw new CliUsageError(`${flagName} 名单不能为空`);
  return items;
}

function parseAgentList(raw) {
  const ids = parseCsvList(raw, "--agents");
  for (const id of ids) {
    if (!findAgent(id)) throw new CliUsageError(`未知 Agent '${id}'`);
  }
  return ids;
}

function parseSkillList(raw) {
  const names = parseCsvList(raw, "--skills");
  try {
    assertValidSkillEntryNames(names);
  } catch (err) {
    throw new CliUsageError(err.message);
  }
  return names;
}

function resolveTargetLocations(requested, { mode = "install", home = userHome() } = {}) {
  if (requested === "both") {
    const seen = new Set();
    const out = [];
    for (const id of ["shared", "claude"]) {
      const info = resolveLocationInfo(id, home);
      if (seen.has(info.normalizedKey)) continue;
      seen.add(info.normalizedKey);
      out.push({
        key: info.normalizedKey,
        locationIds: [info.id],
        path: info.path,
        display: info.display,
        viaEnv: info.viaEnv,
        shared: info.shared,
      });
    }
    return out;
  }

  if (requested === "all") {
    if (mode === "install") {
      const seen = new Set();
      const out = [];
      for (const id of ["shared", "claude", "workbuddy", "antigravity"]) {
        const info = resolveLocationInfo(id, home);
        if (seen.has(info.normalizedKey)) continue;
        seen.add(info.normalizedKey);
        out.push({
          key: info.normalizedKey,
          locationIds: [info.id],
          path: info.path,
          display: info.display,
          viaEnv: info.viaEnv,
          shared: info.shared,
        });
      }
      return out;
    }
    const baseKeys = new Set([
      resolveLocationInfo("shared", home).normalizedKey,
      resolveLocationInfo("claude", home).normalizedKey,
    ]);
    return resolveAllUniqueLocations(home).filter((loc) => baseKeys.has(loc.key) || existsSync(loc.path));
  }

  const mapped = LEGACY_LOCATION_ALIASES[requested] ?? requested;
  const loc = findSkillLocation(mapped);
  if (loc) {
    const info = resolveLocationInfo(loc, home);
    return [
      {
        key: info.normalizedKey,
        locationIds: [info.id],
        path: info.path,
        display: info.display,
        viaEnv: info.viaEnv,
        shared: info.shared,
      },
    ];
  }

  if (isCustomPathTarget(requested)) {
    const abs = resolve(requested);
    return [
      {
        key: normalizeLocationKey(abs),
        locationIds: [],
        path: abs,
        display: displayHomePath(abs, home),
        viaEnv: null,
        shared: false,
      },
    ];
  }

  const validIds = ["agents", "claude", "workbuddy", "gemini", "both", "all", ...SKILL_LOCATIONS.map((l) => l.id)];
  throw new CliUsageError(`非法 --target '${requested}'（可选: ${[...new Set(validIds)].join(", ")} 或目录路径）`);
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

function projectTargetRow(t) {
  return {
    key: t.key,
    locationIds: t.locationIds ?? [],
    path: t.path,
    display: t.display,
    changes: t.changes ?? [],
    heldBack: t.heldBack ?? [],
    previews: t.previews,
    canonicalStore: Boolean(t.canonicalStore),
    implicit: Boolean(t.implicit),
    plans: t.plans ?? [],
    materialized: t.materialized ?? [],
    demandedBy: t.demandedBy ?? [],
    readers: t.readers ?? [],
    created: t.created ?? [],
    repaired: t.repaired ?? [],
    kept: t.kept ?? [],
    removed: t.removed ?? [],
    skippedConflict: t.skippedConflict ?? [],
    skippedSource: t.skippedSource ?? [],
    skipped: t.skipped ?? [],
    ok: Boolean(t.ok),
    error: t.error ?? null,
  };
}

export function runList({ set = null, home = userHome(), repoRoot: explicitRepoRoot = null } = {}) {
  const wsRoot = effectiveRepoRoot(explicitRepoRoot);
  if (set !== null && !(set in SETS)) {
    throw new CliUsageError(`非法 --set '${set}'（可选: ${Object.keys(SETS).join(", ")}）`);
  }
  const { catalog, skills } = buildEnrichedCatalogAndSkills({ home, repoRoot: wsRoot });
  const catMap = new Map();
  for (const sk of skills) {
    const key = sk.category ?? "(无分类)";
    catMap.set(key, (catMap.get(key) ?? 0) + 1);
  }
  const categories = [...catMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([category, count]) => ({
      category,
      count,
      inDefault: category !== "(无分类)" && !SETS.default.includes(category),
      inProgress: category !== "(无分类)" && !SETS.progress.includes(category),
    }));

  const effectiveSet = set ?? "all";
  const filtered = filterSkillsBySet(skills, effectiveSet).map((s) => ({
    name: s.name,
    category: s.category,
    pack: s.pack,
    recommended: s.recommended,
    summary: s.summary,
  }));

  return {
    schemaVersion: 1,
    set: effectiveSet,
    total: filtered.length,
    counts: {
      default: filterSkillsBySet(skills, "default").length,
      progress: filterSkillsBySet(skills, "progress").length,
      all: skills.length,
    },
    categories,
    skills: filtered,
    delegated: catalog.delegated ?? [],
    externalSources: listExternalSources({ home, repoRoot: wsRoot }),
  };
}

function printListHuman(report, explicitSet) {
  console.log("分类        数量  default  progress  all");
  for (const row of report.categories) {
    const d = row.inDefault ? "  ✓   " : "  ✗   ";
    const p = row.inProgress ? "  ✓   " : "  ✗   ";
    console.log(`${row.category.padEnd(12)}${String(row.count).padStart(3)}   ${d}    ${p}  ✓`);
  }
  console.log(
    `\n共 ${report.counts.all} 个技能: default ${report.counts.default} / progress ${report.counts.progress} / all ${report.counts.all}`,
  );
  if (report.delegated?.length) {
    console.log(`\n外部委托分发 (${report.delegated.length} 项，本仓仅登记展示，不写入目录):`);
    for (const d of report.delegated) {
      const detLabel = d.detected ? `本机已探测 (${d.detectedDisplay})` : "本机未探测";
      console.log(`  ${d.name.padEnd(28)} [delegated · ${detLabel}] ${d.url}`);
      if (d.installHint) console.log(`    ↳ ${d.installHint}`);
    }
  }
  if (report.externalSources?.length) {
    console.log(`\n已接入外部技能源 (${report.externalSources.length} 项):`);
    for (const src of report.externalSources) {
      const ver = src.commit ? src.commit.slice(0, 12) : src.kind;
      const skillNames = (src.skills ?? []).map((s) => s.name).join(", ");
      console.log(`  ${src.id.padEnd(28)} [${src.kind} · ${ver}] ${src.label} (${skillNames})`);
    }
  }
  if (explicitSet) {
    console.log(`\n[${explicitSet}] 档包含 ${report.skills.length} 个技能:`);
    for (const sk of report.skills) {
      console.log(`  ${sk.name.padEnd(28)} ${(sk.category ?? "").padEnd(12)} ${sk.summary}`);
    }
  }
}

function resolveInstallSelection({ skills, only, set, home = userHome(), repoRoot: wsRoot = effectiveRepoRoot() }) {
  const allMeta = listAvailableRepoSkillMeta({ repoRoot: wsRoot });
  if (skills) {
    const delegatedByName = new Map(loadCatalog({ repoRoot: wsRoot }).delegated.map((d) => [d.name, d]));
    const delegatedHits = skills.map((n) => delegatedByName.get(n)).filter(Boolean);
    if (delegatedHits.length > 0) {
      const err = new Error(
        `外部委托分发技能不支持通过本安装器写入: ${delegatedHits
          .map((d) => `${d.name}（${d.installHint || "由上游自有安装器管理"}）`)
          .join("；")}`,
      );
      err.exitCode = 1;
      throw err;
    }
    const byName = new Map(allMeta.map((s) => [s.name, s]));
    const unknown = skills.filter((n) => !byName.has(n));
    if (unknown.length > 0) throw new CliUsageError(`未知技能: ${unknown.join(", ")}`);
    const selected = [...new Set(skills)];
    const allRepo = discoverAvailableRepoSkills({
      repoRoot: wsRoot,
      home,
      allowUnreachable: true,
      onlyNames: selected,
    });
    return { verb: "install", selected, set: null, allRepo };
  }
  if (only) {
    const matched = allMeta.filter((s) => s.category === only).map((s) => s.name);
    if (matched.length === 0) {
      const avail = [...new Set(allMeta.map((s) => s.category).filter(Boolean))].sort().join(", ");
      throw new CliUsageError(`未知分类 '${only}'（可选: ${avail}）`);
    }
    const allRepo = discoverAvailableRepoSkills({
      repoRoot: wsRoot,
      home,
      allowUnreachable: true,
      onlyNames: matched,
    });
    return { verb: "install", selected: matched, set: null, allRepo };
  }
  const effectiveSet = set ?? "default";
  if (!(effectiveSet in SETS)) {
    throw new CliUsageError(`非法 --set '${effectiveSet}'（可选: ${Object.keys(SETS).join(", ")}）`);
  }
  const selected = filterSkillsBySet(allMeta, effectiveSet)
    .map((s) => s.name)
    .sort();
  const allRepo = discoverAvailableRepoSkills({
    repoRoot: wsRoot,
    home,
    allowUnreachable: true,
    onlyNames: selected,
  });
  return { verb: "sync-set", selected, set: effectiveSet, allRepo };
}

/** Slot previews of the run the user confirmed, planned again now; undefined when nothing was confirmed. */
function confirmedPreviews(run, options, context) {
  if (options.expectedPreview == null) return undefined;
  const plan = run({ ...options, dryRun: true, expectedPreview: null }, context);
  if (plan.preview !== options.expectedPreview)
    throw Object.assign(new Error("预览已变化，请重新预览"), { status: 409, code: "preview_changed" });
  return Object.fromEntries(plan.targets.map((t) => [t.key, t.previews]));
}

export function runInstallCommand(options, context) {
  if (options.preset) return installSelected(options, context);
  const expected = confirmedPreviews(runInstallCommand, options, context);
  const report = installSelected({ ...options, expected }, context);
  report.summary = summarizeTargets(report.targets);
  report.preview = computeOperationPreviewDigest([report.verb, report.installMode, report.skills, report.targets.map(t => [t.key, t.previews])]);
  return report;
}

function installSelected(
  { agents = null, skills = null, preset = null, set = null, only = null, target = null, projectDir = null, installMode, dryRun = false, expected, expectedPreview },
  { home = userHome(), repoRoot: explicitRepoRoot = null } = {},
) {
  const wsRoot = effectiveRepoRoot(explicitRepoRoot);
  if (agents !== null && target !== null) {
    throw new CliUsageError("--target 与 --agents 不能同时使用");
  }
  if (preset !== null && (skills !== null || set !== null || only !== null)) {
    throw new CliUsageError("--preset 不能与 --skills、--set 或 --only 同时使用");
  }
  if (only !== null && skills !== null) {
    throw new CliUsageError("--only 与 --skills 不能同时使用");
  }
  if (set !== null && !(set in SETS)) {
    throw new CliUsageError(`非法 --set '${set}'（可选: ${Object.keys(SETS).join(", ")}）`);
  }
  if (agents === null && skills === null && preset === null && set === null && only === null && target === null) {
    throw new CliUsageError(
      "请显式指定安装参数（例如: pskills install --skills <名称>、pskills install --preset <id>、pskills install --set default 或 --agents <id>）",
    );
  }
  if (preset !== null) {
    const applied = applyPreset({
      id: preset,
      projectDir,
      expectedPreview,
      agents,
      target,
      sync: false,
      installMode,
      dryRun,
      home,
      repoRoot: wsRoot,
    });
    return {
      schemaVersion: 1,
      ok: applied.ok,
      command: "install",
      verb: "install",
      installMode: applied.installMode,
      dryRun,
      agents: applied.agents,
      target,
      preview: applied.preview,
      summary: applied.summary,
      preset: applied.preset,
      set: null,
      skills: applied.skills,
      targets: applied.targets,
      duplicateRisks: [],
    };
  }

  installMode ??= DEFAULT_INSTALL_MODE;
  const sel = resolveInstallSelection({ skills, only, set, home, repoRoot: wsRoot });
  const explicitSkills = Boolean(skills?.length);

  if (target !== null || projectDir !== null) {
    const locations = projectDir !== null
      ? resolveExternalWriteTargets({ home, projectDir, agents, target }).targets
      : resolveTargetLocations(target, { mode: "install", home });
    let failed = false;
    const targets = installBatch({
      installMode,
      targets: locations,
      all: sel.allRepo,
      selected: sel.selected,
      verb: sel.verb,
      dryRun,
      expected,
      root: wsRoot,
      home,
    }).map((rows) => {
      if (rows.failures.length > 0 || hasFatalSourceSkip(rows, { explicitSkills })) failed = true;
      return projectTargetRow({ ...rows, ok: rows.failures.length === 0, error: rows.failures.join(", ") || null });
    });
    if (!dryRun && !failed) {
      recordCliLocator({ repoRoot: wsRoot, home });
    }
    return {
      schemaVersion: 1,
      ok: !failed,
      command: "install",
      verb: sel.verb,
      installMode,
      dryRun,
      agents: null,
      target,
      set: sel.set,
      skills: sel.selected,
      targets,
      duplicateRisks: [],
    };
  }

  const effectiveAgents = agents ?? resolveDefaultAgentIds(home);
  const res = executeRoutedSkillPlan({
    verb: sel.verb,
    previews: expected,
    agents: effectiveAgents,
    skills: sel.verb === "sync-set" ? null : sel.selected,
    set: sel.set ?? "default",
    installMode,
    dryRun,
    home,
    repoRoot: wsRoot,
  });

  let failed = false;
  const targets = res.targets.map((t) => {
    if (!t.ok || hasFatalSourceSkip(t, { explicitSkills })) failed = true;
    return projectTargetRow(t);
  });

  if (!dryRun && !failed) {
    recordCliLocator({ repoRoot: wsRoot, home });
  }
  return {
    schemaVersion: 1,
    ok: !failed,
    command: "install",
    verb: res.verb,
    installMode,
    dryRun,
    agents: effectiveAgents,
    target: null,
    set: res.set,
    skills: res.skills,
    targets,
    duplicateRisks: res.duplicateRisks,
  };
}

function printTopologyNotes(report) {
  console.log(`安装模式 ${report.installMode}（${report.installMode === "link" ? "直链仓库工作目录" : "共享副本 + 其余宿主联接"}）`);
  for (const t of report.targets ?? []) {
    if (t.implicit) console.log(`  ${t.display} 不在所选目标内，作为共享副本存放目录写入`);
    for (const reason of new Set(t.plans.map((p) => p.fallbackReason).filter(Boolean))) {
      const names = t.plans.filter((p) => p.fallbackReason === reason).map((p) => p.name);
      console.log(`  ${t.display} ${names.length} 项未按 ${report.installMode} 安装 (${names.join(", ")}) · ${reason}`);
    }
  }
}

/** The summary line names skipped skills; why each one was skipped goes here. */
function printSkipReasons(row) {
  for (const { name, reason } of row.skipped ?? []) console.warn(`    跳过 ${name} · ${reason}`);
}

function printInstallHuman(report) {
  printChanges(report);
  printTopologyNotes(report);
  const prefix = report.dryRun ? "[DRY-RUN] " : "";
  const scopeLabel = report.agents ? `目标 Agent: ${report.agents.join(", ")}` : `目标位置: ${report.target}`;
  console.log(`${prefix}${scopeLabel} → 物理目录 ${report.targets.length} 处：`);
  for (const t of report.targets) {
    if (!t.ok) {
      console.error(`  ✗ ${t.display} 失败: ${t.error}`);
      continue;
    }
    const parts = [];
    if (t.created.length) parts.push(`+${t.created.length} ${report.dryRun ? "将新建" : "新建"}`);
    if (t.repaired.length) parts.push(`${t.repaired.length} 更新`);
    if (t.kept.length) parts.push(`${t.kept.length} 保持`);
    if (t.removed.length) parts.push(`-${t.removed.length} 套档外移除`);
    if (t.skippedConflict.length) parts.push(`${t.skippedConflict.length} 受保护跳过 (${t.skippedConflict.join(", ")})`);
    if (t.skippedSource.length) parts.push(`${t.skippedSource.length} 源未就绪跳过 (${t.skippedSource.join(", ")})`);
    console.log(`  ${t.display.padEnd(28)} ${parts.join("，") || "无变更"}`);
    printSkipReasons(t);
  }
}

/** The preview digest covers every slot to be removed and every host outside the scope that still reads a shared copy. */
export function runRemoveCommand(options, context) {
  const expected = confirmedPreviews(runRemoveCommand, options, context);
  const report = removeSelected({ ...options, expected }, context);
  report.preview = computeOperationPreviewDigest(["remove", report.skills, report.targets.map((t) => [t.key, t.previews])]);
  return report;
}

function removeSelected(
  { skills = null, agents = null, target = null, all = false, dryRun = false, expected },
  { home = userHome(), repoRoot: explicitRepoRoot = null } = {},
) {
  const wsRoot = effectiveRepoRoot(explicitRepoRoot);
  if (agents !== null && target !== null) {
    throw new CliUsageError("--target 与 --agents 不能同时使用");
  }
  if (all && (skills !== null || agents !== null || (target !== null && target !== "all"))) {
    throw new CliUsageError("--all 用于全量清理已登记目录的未修改受管副本，不能与 --skills / --agents / 其他 --target 同时使用");
  }
  if (skills === null && target === null && !all) {
    throw new CliUsageError("请显式指定卸载范围（例如: pskills remove --skills <a,b>、--target <目标> 或 --all）");
  }

  if (skills !== null && target === null) {
    const scopedAgents = agents ?? resolveDefaultAgentIds(home);
    const onlyKeys = agents !== null ? deriveWriteTargets(scopedAgents, home).map((t) => t.key) : null;
    const res = executeRoutedSkillPlan({
      verb: "uninstall",
      agents: scopedAgents,
      skills,
      onlyKeys,
      dryRun,
      previews: expected,
      home,
      repoRoot: wsRoot,
    });
    const targets = res.targets.map(projectTargetRow);
    const failed = targets.some((t) => !t.ok);
    return {
      schemaVersion: 1,
      ok: !failed,
      command: "remove",
      dryRun,
      skills,
      target: null,
      all: false,
      targets,
    };
  }

  const allRepo = discoverAvailableRepoSkills({
    repoRoot: wsRoot,
    home,
    allowUnreachable: true,
    onlyNames: skills,
  });
  const effectiveTarget = all ? "all" : target;
  const locations = resolveTargetLocations(effectiveTarget, { mode: "uninstall", home });
  const selected = skills ?? allRepo.map((s) => s.name);
  const targets = [];
  let failed = false;

  const rowSets = uninstallBatch({
    targets: locations.filter((loc) => existsSync(loc.path)),
    all: allRepo,
    selected,
    dryRun,
    expected,
    root: wsRoot,
    home,
    sweepRetired: skills === null,
  });
  for (const rows of rowSets) {
    if (!rows.removed.length && !rows.failures.length && !rows.skipped.length && skills !== null) continue;
    if (rows.failures.length > 0) failed = true;
    targets.push(
      projectTargetRow({
        ...rows,
        ok: rows.failures.length === 0,
        error: rows.failures.join(", ") || null,
      }),
    );
  }

  if (!dryRun && !failed) {
    recordCliLocator({ repoRoot: wsRoot, home });
  }
  return {
    schemaVersion: 1,
    ok: !failed,
    command: "remove",
    dryRun,
    skills,
    target: effectiveTarget,
    all,
    targets,
  };
}

function printMaterialized(report) {
  const prefix = report.dryRun ? "[DRY-RUN] " : "";
  for (const t of report.targets) {
    for (const m of t.materialized) console.log(`${prefix}  ${m.display}/${m.name} 原联接到此共享副本，${report.dryRun ? "将" : "已"}转为独立安装`);
  }
}

function printRemoveHuman(report) {
  printChanges(report);
  const prefix = report.dryRun ? "[DRY-RUN] " : "";
  if (report.targets.length === 0) {
    console.log(`${prefix}未在目标目录发现可移除的本仓受管副本（外来与手工安装目录未改动）。`);
    return;
  }
  for (const t of report.targets) {
    if (!t.ok) {
      console.error(`  ✗ ${t.display}: ${t.error}`);
    } else {
      console.log(`${prefix}${t.display.padEnd(28)} 移除 ${t.removed.length} 项${t.removed.length ? `: ${t.removed.join(", ")}` : ""}`);
      for (const { name, reason } of t.skipped) console.warn(`  跳过 ${name} · ${reason}`);
    }
  }
  printMaterialized(report);
}

export function runAdoptCommand(
  { skills = null, target = null, dryRun = false },
  { home = userHome() } = {},
) {
  if (!dryRun && (!skills || skills.length === 0)) {
    throw new CliUsageError(
      "请显式指定待接管技能名称（例如: pskills adopt --skills <a,b> [--target <目标>]），或加 --dry-run 预览外来条目",
    );
  }

  const locations =
    target !== null
      ? resolveTargetLocations(target, { mode: "uninstall", home })
      : resolveAllUniqueLocations(home).filter((loc) => existsSync(loc.path));

  const requestedSkills = skills ? [...new Set(skills)] : null;
  const wsRoot = effectiveRepoRoot();
  const sharedPath = resolveLocationInfo("shared", home).path;
  const foundAnyBySkill = new Set();
  const targets = [];

  for (const loc of locations) {
    const locExists = existsSync(loc.path);
    if (!locExists && !(target !== null && locations.length === 1 && requestedSkills)) continue;

    let candidateNames = requestedSkills;
    if (!candidateNames) {
      candidateNames = [];
      for (const entry of readdirSync(loc.path, { withFileTypes: true })) {
        if (isHostMetadata(entry.name)) continue;
        const fullPath = join(loc.path, entry.name);
        const lst = lstatSync(fullPath, { throwIfNoEntry: false });
        if (lst?.isDirectory() && readReceipt(fullPath, loc.path, entry.name)) continue;
        try {
          assertValidSkillEntryNames([entry.name]);
          candidateNames.push(entry.name);
        } catch {
          // Ignore entries with illegal install names during discovery
        }
      }
      candidateNames.sort();
    }

    const adopted = [];
    const blocked = [];
    const entries = [];

    for (const name of candidateNames) {
      const managed = inspectManagedLink({ targetRoot: loc.path, name, repoRoot: wsRoot, sharedPath })?.healthy;
      if (managed && !requestedSkills) continue;
      const info = inspectForeign(loc.path, name);
      if (managed) Object.assign(info, { kind: "managed", adoptable: false, reasons: ["already managed by this installer"] });
      if (info.kind === "absent" && (target === null || locations.length > 1)) continue;
      if (info.kind !== "absent") foundAnyBySkill.add(name);

      if (dryRun) {
        if (info.adoptable) {
          adopted.push(name);
          entries.push({ ...info, action: "would-adopt" });
        } else {
          blocked.push({ name, kind: info.kind, reasons: info.reasons });
          entries.push({ ...info, action: "blocked" });
        }
      } else if (!info.adoptable) {
        blocked.push({ name, kind: info.kind, reasons: info.reasons });
        entries.push({ ...info, action: "blocked" });
      } else {
        const res = adoptSkill({
          targetRoot: loc.path,
          name,
          expectedPreview: info.preview,
        });
        if (res.action === "adopted") {
          adopted.push(name);
          entries.push({
            ...info,
            action: "adopted",
            source: res.source,
            backup: res.backup,
          });
        } else {
          blocked.push({ name, kind: info.kind, reasons: res.reasons });
          entries.push({ ...info, action: res.action, reasons: res.reasons });
        }
      }
    }

    if (entries.length > 0) {
      targets.push({
        key: loc.key,
        locationIds: loc.locationIds ?? [],
        path: loc.path,
        display: loc.display,
        adopted,
        blocked,
        entries,
        ok: blocked.length === 0,
        error: blocked.length ? blocked.map((b) => `${b.name}: ${b.reasons.join("; ")}`).join(", ") : null,
      });
    }
  }

  const missing = requestedSkills ? requestedSkills.filter((n) => !foundAnyBySkill.has(n)) : [];
  const failed =
    requestedSkills !== null ? missing.length > 0 || targets.some((t) => !t.ok) : false;

  if (!dryRun && !failed) {
    recordCliLocator({ repoRoot, home });
  }
  return {
    schemaVersion: 1,
    ok: !failed,
    command: "adopt",
    dryRun,
    skills: requestedSkills,
    target,
    missing,
    targets,
    ...(missing.length > 0 ? { error: `未在目标目录发现条目: ${missing.join(", ")}` } : {}),
  };
}

function printAdoptHuman(report) {
  const prefix = report.dryRun ? "[DRY-RUN] " : "";
  if (report.targets.length === 0) {
    if (report.missing?.length) {
      console.error(`${prefix}✗ 未在目标目录发现待接管条目: ${report.missing.join(", ")}`);
    } else {
      console.log(`${prefix}未发现待接管外来条目。`);
    }
    return;
  }
  for (const t of report.targets) {
    const verb = report.dryRun ? "可接管" : "已接管";
    console.log(
      `${prefix}${t.display.padEnd(28)} ${verb} ${t.adopted.length} 项${t.adopted.length ? `: ${t.adopted.join(", ")}` : ""}${t.blocked.length ? ` · 阻断 ${t.blocked.length} 项 (${t.error})` : ""}`,
    );
  }
  if (report.missing?.length) {
    console.error(`${prefix}✗ 未在目标目录发现: ${report.missing.join(", ")}`);
  }
}

function scanLocationState(loc, repoSkillByName, cache, skillFilterSet = null, wsRoot = effectiveRepoRoot(), home = userHome()) {
  const sharedPath = resolveLocationInfo("shared", home).path;
  const exists = existsSync(loc.path);
  const copies = [];
  const foreign = [];
  if (!exists) {
    return {
      key: loc.key,
      locationIds: loc.locationIds,
      display: loc.display,
      path: loc.path,
      exists: false,
      counts: { managed: 0, synced: 0, linked: 0, drifted: 0, retired: 0, foreign: 0 },
      copies,
      foreign,
    };
  }

  const seenNames = new Set();
  for (const entry of readdirSync(loc.path, { withFileTypes: true })) {
    if (isHostMetadata(entry.name)) continue;
    if (skillFilterSet && !skillFilterSet.has(entry.name)) continue;
    seenNames.add(entry.name);
    const fullPath = join(loc.path, entry.name);
    const lst = lstatSync(fullPath);
    if (lst.isSymbolicLink()) {
      const link = inspectManagedLink({ targetRoot: loc.path, name: entry.name, repoRoot: wsRoot, sharedPath });
      const { state, target, resolvedTarget, reason } = link;
      if (link.healthy) {
        copies.push({ name: entry.name, path: fullPath, source: link.canonicalSource, state, linkTarget: target, resolvedTarget,
          retired: false, localChanged: false, sourceChanged: false });
      } else if (state === "broken-managed-link") {
        foreign.push({ name: entry.name, kind: state, linkTarget: target, reason });
      } else {
        foreign.push({ name: entry.name, kind: "link" });
      }
      continue;
    }
    if (!lst.isDirectory()) {
      foreign.push({ name: entry.name, kind: "file" });
      continue;
    }
    const receipt = readReceipt(fullPath, loc.path, entry.name);
    if (!receipt) {
      foreign.push({ name: entry.name, kind: "dir" });
      continue;
    }
    const repoSkill = repoSkillByName.get(entry.name) ?? null;
    const st = inspect(loc.path, entry.name, repoSkill, cache, { root: wsRoot });
    copies.push({
      name: entry.name,
      path: fullPath,
      receiptPath: join(fullPath, RECEIPT_FILE),
      source: receipt.source,
      state: st.state,
      retired: Boolean(st.retired),
      localChanged: Boolean(st.localChanged),
      sourceChanged: Boolean(st.sourceChanged),
    });
  }

  if (existsSync(join(loc.path, STATE_DIR, "log.jsonl"))) {
    for (const [name, repoSkill] of repoSkillByName.entries()) {
      if (seenNames.has(name)) continue;
      if (skillFilterSet && !skillFilterSet.has(name)) continue;
      const st = inspect(loc.path, name, repoSkill, cache, { root: wsRoot });
      if (st.state === "install-missing") {
        copies.push({
          name,
          state: st.state,
          retired: false,
          localChanged: false,
          sourceChanged: false,
        });
      }
    }
  }

  copies.sort((a, b) => a.name.localeCompare(b.name));
  foreign.sort((a, b) => a.name.localeCompare(b.name));

  let synced = 0;
  let linked = 0;
  let drifted = 0;
  let retired = 0;
  for (const c of copies) {
    if (c.linkTarget) linked += 1;
    else if (c.retired) retired += 1;
    else if (c.state === "synced") synced += 1;
    else drifted += 1;
  }

  return {
    key: loc.key,
    locationIds: loc.locationIds,
    display: loc.display,
    path: loc.path,
    exists: true,
    counts: {
      managed: copies.length,
      synced,
      linked,
      drifted,
      retired,
      foreign: foreign.length,
    },
    copies,
    foreign,
  };
}

export function runStatus({ agents = null, skills = null, projectDir = null } = {}, { home = userHome(), repoRoot: explicitRepoRoot = null } = {}) {
  const wsRoot = effectiveRepoRoot(explicitRepoRoot);
  const agentFilter = agents ? new Set(agents.map((id) => findAgent(id).id)) : null;
  const skillFilter = skills ? new Set(skills) : null;

  const selectedAgents = AGENTS.filter((a) => !agentFilter || agentFilter.has(a.id)).map((a) => {
    const det = detectAgent(a, home);
    const writeLocId = a.writeMode === "shared" ? "shared" : a.ownLocationId;
    return {
      id: a.id,
      name: a.name,
      detected: det.detected,
      signal: det.signal,
      optIn: Boolean(a.optIn),
      writeMode: a.writeMode,
      writeLocationId: writeLocId,
      targetDisplay: resolveLocationInfo(writeLocId, home).display,
      reads: a.reads.map((r) => r.locationId),
    };
  });

  const relevantLocIds = agentFilter
    ? new Set(selectedAgents.flatMap((a) => [a.writeLocationId, ...a.reads]))
    : null;

  const repoSkills = discoverAvailableRepoSkills({
    repoRoot: wsRoot,
    home,
    allowUnreachable: true,
    onlyNames: skills,
  });
  const repoSkillByName = new Map(repoSkills.map((s) => [s.name, toResolvedRepoSkill(s, { repoRoot: wsRoot })]));
  const cache = new Map();

  const scope = projectDir !== null ? resolveExternalWriteTargets({ home, agents, projectDir }) : null;
  const locations = (scope?.targets ?? resolveAllUniqueLocations(home))
    .filter((loc) => !relevantLocIds || loc.locationIds.some((id) => relevantLocIds.has(id)))
    .map((loc) => scanLocationState(loc, repoSkillByName, cache, skillFilter, wsRoot, home));
  const deployments = locations.flatMap(loc => loc.copies.filter(c => c.receiptPath || c.linkTarget));

  const summary = {
    detectedAgents: selectedAgents.filter((a) => a.detected).length,
    totalAgents: selectedAgents.length,
    activeLocations: locations.filter((l) => l.exists).length,
    managedCopies: deployments.length,
    syncedCopies: locations.reduce((acc, l) => acc + l.counts.synced, 0),
    linkedEntries: locations.reduce((acc, l) => acc + l.counts.linked, 0),
    driftedCopies: locations.reduce((acc, l) => acc + l.counts.drifted, 0),
    retiredCopies: locations.reduce((acc, l) => acc + l.counts.retired, 0),
    foreignEntries: locations.reduce((acc, l) => acc + l.counts.foreign, 0),
  };

  const delegated = resolveDelegatedSkills(home, loadCatalog({ repoRoot: wsRoot }).delegated).filter(
    (d) => !skillFilter || skillFilter.has(d.name),
  );
  const locationKeys = new Set(locations.map(loc => loc.key));
  const externalSources = listExternalSources({ home, repoRoot: wsRoot })
    .filter(src => !skillFilter || src.skills.some(sk => skillFilter.has(sk.name)))
    .map(src => ({
      ...src,
      installations: src.installations.filter(row => locationKeys.has(row.targetKey) && (!skillFilter || skillFilter.has(row.skillName))),
    }));

  recordCliLocator({ repoRoot: wsRoot, home });
  return {
    schemaVersion: 1,
    platform: process.platform,
    home,
    scope: scope?.scope ?? "global",
    projectDir: scope?.projectDir ?? null,
    deployments,
    summary,
    agents: selectedAgents,
    locations,
    delegated,
    externalSources,
  };
}

function printStatusHuman(report) {
  console.log(
    `已探测 Agent: ${report.summary.detectedAgents}/${report.summary.totalAgents} · 活跃目录: ${report.summary.activeLocations} · 受管安装: ${report.summary.managedCopies}（同步 ${report.summary.syncedCopies} / 联接 ${report.summary.linkedEntries} / 漂移 ${report.summary.driftedCopies} / 退役 ${report.summary.retiredCopies}） · 外来项: ${report.summary.foreignEntries}`,
  );
  for (const loc of report.locations.filter((l) => l.exists)) {
    console.log(
      `  ${loc.display.padEnd(28)} 受管 ${String(loc.counts.managed).padStart(3)} (同步 ${loc.counts.synced}, 联接 ${loc.counts.linked}, 漂移 ${loc.counts.drifted}, 退役 ${loc.counts.retired}) · 外来 ${loc.counts.foreign}`,
    );
  }
  if (report.delegated?.length) {
    console.log(`外部委托分发 (${report.delegated.length}):`);
    for (const d of report.delegated) {
      const detLabel = d.detected ? `本机已探测 (${d.detectedDisplay})` : "本机未探测";
      console.log(`  ${d.name.padEnd(28)} [delegated · ${detLabel}] — ${d.installHint}`);
    }
  }
  if (report.externalSources?.length) {
    console.log(`已接入外部技能源 (${report.externalSources.length}):`);
    for (const src of report.externalSources) {
      const ver = src.commit ? src.commit.slice(0, 12) : src.kind;
      console.log(`  ${src.id.padEnd(28)} [${src.kind} · ${ver}] ${src.label}`);
    }
  }
}

function printExternalAddHuman(report) {
  const prefix = report.dryRun ? "[DRY-RUN] " : "";
  const src = report.source;
  const ver = src.commit ? ` @ ${src.commit.slice(0, 12)}` : "";
  console.log(`${prefix}外部技能源: ${src.label} (${src.kind}${ver})`);
  if (report.doctor) {
    console.log(
      `  安装前静态体检: ${report.doctor.status.toUpperCase()}（候选 ${report.doctor.summary.totalCandidates} / 阻断 ${report.doctor.summary.blockers} / 提示 ${report.doctor.summary.warnings}）`,
    );
    for (const col of report.doctor.collisions ?? []) {
      console.error(`    ✗ 冲突阻断 [${col.kind}]: ${col.name}${col.targetDisplay ? ` (${col.targetDisplay})` : ""}`);
    }
    for (const sk of report.doctor.skills ?? []) {
      for (const err of sk.frontmatter.errors ?? []) {
        console.error(`    ✗ ${sk.name} frontmatter: ${err}`);
      }
      for (const warn of sk.frontmatter.warnings ?? []) {
        console.log(`    ! ${sk.name} frontmatter: ${warn}`);
      }
    }
    if ((report.doctor.toolNameWarnings?.length ?? 0) > 0) {
      console.log(`    ! 检出 ${report.doctor.toolNameWarnings.length} 处宿主私有工具名调用提示`);
    }
    if ((report.doctor.executables?.length ?? 0) > 0) {
      console.log(
        `    ! 携带可执行脚本/二进制 (${report.doctor.executables.length}): ${report.doctor.executables.map((e) => `${e.path}[${e.format}]`).join(", ")}`,
      );
    }
  }
  if (report.blocked) {
    console.error(`${prefix}✗ 安装已被静态体检阻断，目标目录未做任何写入。`);
    return;
  }
  for (const t of report.targets ?? []) {
    const parts = [];
    if (t.created.length) parts.push(`+${t.created.length} ${report.dryRun ? "将新建" : "新建"}`);
    if (t.repaired.length) parts.push(`${t.repaired.length} 更新`);
    if (t.kept.length) parts.push(`${t.kept.length} 保持`);
    if (t.skippedConflict.length) parts.push(`${t.skippedConflict.length} 受保护跳过 (${t.skippedConflict.join(", ")})`);
    console.log(`  ${t.display.padEnd(28)} ${parts.join("，") || "无变更"}`);
    printSkipReasons(t);
  }
}

function printChanges(report) {
  const targets = report.targets ?? report.sources?.flatMap(s => s.targets) ?? [];
  for (const t of targets) {
    for (const c of t.changes ?? []) {
      if (c.removed.length) console.log(t.display + "/" + c.name + " 将删除 " + c.removed.join(", "));
    }
    if (t.heldBack?.length) console.log("暂缓 " + t.heldBack.join(", ") + "，请先用 --dry-run 查看删除清单");
  }
  if (report.summary?.heldBack) console.log("已完成 " + report.summary.completed + " 处，暂缓 " + report.summary.heldBack + " 处");
  if (report.dryRun && report.preview) console.log("确认这份计划时附加 --expected-preview " + report.preview);
}

function printExternalUpdateHuman(report) {
  printChanges(report);
  const prefix = report.dryRun ? "[DRY-RUN] " : "";
  if (!report.sources?.length) {
    console.log(`${prefix}当前无匹配的外部技能源。`);
    return;
  }
  for (const src of report.sources) {
    console.log(prefix + src.label + " (" + src.id + ")");
    for (const c of src.checks) console.log("  " + c.name + " " + c.status + (c.copies.some(x => x.localChanged) ? " 本地有修改" : ""));
    for (const t of src.targets ?? []) {
      const parts = [];
      if (t.repaired.length) parts.push(`${t.repaired.length} 更新 (${t.repaired.join(", ")})`);
      if (t.created.length) parts.push(`+${t.created.length} 新建`);
      if (t.kept.length) parts.push(`${t.kept.length} 保持`);
      if (t.skippedConflict.length) parts.push(`${t.skippedConflict.length} 受保护跳过 (${t.skippedConflict.join(", ")})`);
      for (const row of t.skipped) {
        if (row.kind === "source_gone") parts.push(row.name + " 跳过 · " + row.reason);
      }
      console.log(`  ${t.display.padEnd(28)} ${parts.join("，") || "无变更"}`);
      printSkipReasons({ skipped: t.skipped.filter(row => row.kind !== "source_gone") });
    }
  }
}

function printSourceListHuman(sources) {
  if (!sources.length) {
    console.log("当前未登记任何外部技能源。");
    return;
  }
  console.log(`已接入外部技能源 (${sources.length}):`);
  for (const s of sources) {
    const ver = s.commit ? `${s.ref ?? "HEAD"}@${s.commit.slice(0, 10)}` : s.kind;
    const skillNames = (s.skills ?? []).map((sk) => sk.name).join(", ");
    console.log(`  ${s.id}  [${ver}]  ${s.label}  → 技能: ${skillNames}`);
  }
}

function printPresetListHuman(presets) {
  console.log(`可用技能预设组 (${presets.length}):`);
  for (const p of presets) {
    const tag = p.builtin ? "内置" : "自定义";
    console.log(`  ${p.id.padEnd(22)} [${tag} · ${String(p.skillCount).padStart(2)} 项] ${p.title}`);
    if (p.blurb) console.log(`    ↳ ${p.blurb}`);
  }
}

function printPresetApplyHuman(report) {
  printChanges(report);
  printTopologyNotes(report);
  const prefix = report.dryRun ? "[DRY-RUN] " : "";
  const modeNote = report.sync ? "（整组对齐 --sync）" : "（增量补齐）";
  console.log(`${prefix}应用预设 '${report.preset.title}' (${report.preset.id}) ${modeNote} → ${report.targets.length} 处目录：`);
  for (const t of report.targets) {
    if (!t.ok) {
      console.error(`  ✗ ${t.display} 失败: ${t.error}`);
      continue;
    }
    const parts = [];
    if (t.created.length) parts.push(`+${t.created.length} ${report.dryRun ? "将新建" : "新建"}`);
    if (t.repaired.length) parts.push(`${t.repaired.length} 更新`);
    if (t.kept.length) parts.push(`${t.kept.length} 保持`);
    if (t.removed.length) parts.push(`-${t.removed.length} 移除`);
    if (t.skippedConflict.length) parts.push(`${t.skippedConflict.length} 受保护跳过`);
    console.log(`  ${t.display.padEnd(28)} ${parts.join("，") || "无变更"}`);
    printSkipReasons(t);
  }
}

function printProfileImportHuman(report) {
  printChanges(report);
  if (!report.blocked) printTopologyNotes(report);
  const prefix = report.dryRun ? "[DRY-RUN] " : "";
  console.log(
    `${prefix}导入配置清单 (${report.format})：内置 ${report.builtinSkills.length} 项，外部 Git 源 ${report.externalSources.length} 个`,
  );
  if (report.doctor && report.externalSources.length > 0) {
    console.log(
      `  安装前静态体检: ${report.doctor.status.toUpperCase()}（候选 ${report.doctor.summary.totalCandidates} / 阻断 ${report.doctor.summary.blockers} / 提示 ${report.doctor.summary.warnings}）`,
    );
  }
  if (report.blocked) {
    console.error(`${prefix}✗ 导入已被静态体检阻断，目标目录零写入。`);
    return;
  }
  for (const t of report.targets ?? []) {
    const parts = [];
    if (t.created.length) parts.push(`+${t.created.length} ${report.dryRun ? "将新建" : "新建"}`);
    if (t.repaired.length) parts.push(`${t.repaired.length} 更新`);
    if (t.kept.length) parts.push(`${t.kept.length} 保持`);
    if (t.skippedConflict.length) parts.push(`${t.skippedConflict.length} 受保护跳过`);
    console.log(`  ${t.display.padEnd(28)} ${parts.join("，") || "无变更"}`);
    printSkipReasons(t);
  }
}

function parseSubcommandFlags(sub, rest) {
  const opts = {
    positionals: [],
    sourceInput: null,
    sourceId: null,
    ref: null,
    projectDir: null,
    uninstall: false,
    agents: null,
    skills: null,
    preset: null,
    presets: null,
    title: null,
    blurb: null,
    outPath: null,
    sync: false,
    fillMissing: false,
    set: null,
    only: null,
    target: null,
    all: false,
    dryRun: false,
    installMode: null,
    strict: false,
    includePrivate: false,
    json: false,
    help: false,
  };
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    const nextVal = () => {
      const v = rest[++i];
      if (v === undefined || v.startsWith("-")) throw new CliUsageError(`缺少参数值: ${arg}`);
      return v;
    };
    if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--json") opts.json = true;
    else if (arg === "--expected-preview" && ["install", "remove", "add", "update", "source", "preset", "import"].includes(sub)) opts.expectedPreview = nextVal();
    else if (
      arg === "--dry-run" &&
      ["install", "remove", "adopt", "add", "update", "source", "preset", "import"].includes(sub)
    ) {
      opts.dryRun = true;
    } else if (["--mode", "--link", "--copy"].includes(arg) && ["install", "preset", "import"].includes(sub)) {
      try {
        opts.installMode = combineInstallModeFlag(opts.installMode, arg === "--mode" ? nextVal() : arg.slice(2));
      } catch (err) {
        throw new CliUsageError(err.message);
      }
    } else if (arg === "--strict" && sub === "import") opts.strict = true;
    else if (arg === "--include-private" && sub === "export") opts.includePrivate = true;
    else if (arg === "--sync" && sub === "preset") opts.sync = true;
    else if (arg === "--fill-missing" && sub === "preset") opts.fillMissing = true;
    else if (arg === "--title" && sub === "preset") opts.title = nextVal();
    else if (arg === "--blurb" && sub === "preset") opts.blurb = nextVal();
    else if (arg === "--out" && (sub === "export" || sub === "pack")) opts.outPath = nextVal();
    else if (arg === "--preset" && sub === "install") {
      const list = parseCsvList(nextVal(), "--preset");
      if (list.length !== 1) throw new CliUsageError("--preset 仅支持指定单个预设 ID");
      opts.preset = list[0];
    } else if (arg === "--preset" && sub === "export") {
      opts.presets = parseCsvList(nextVal(), "--preset");
    } else if (arg === "--all" && sub === "remove") opts.all = true;
    else if (arg === "--uninstall" && sub === "source") opts.uninstall = true;
    else if (arg === "--ref" && sub === "add") opts.ref = nextVal();
    else if (arg === "--source" && sub === "update") opts.sourceId = nextVal();
    else if (arg === "--project" && ["add", "update", "source", "preset", "import", "install", "status"].includes(sub)) {
      opts.projectDir = nextVal();
    } else if (
      arg === "--agents" &&
      ["install", "remove", "status", "add", "update", "source", "preset", "import"].includes(sub)
    ) {
      opts.agents = parseAgentList(nextVal());
    } else if (
      (arg === "--skills" &&
        ["install", "remove", "adopt", "status", "add", "update", "preset", "export"].includes(sub)) ||
      (arg === "--skill" && ["add", "update"].includes(sub))
    ) {
      opts.skills = parseSkillList(nextVal());
    } else if (arg === "--set" && ["install", "list"].includes(sub)) {
      opts.set = nextVal();
    } else if (arg === "--only" && sub === "install") {
      opts.only = nextVal();
    } else if (
      arg === "--target" &&
      ["install", "remove", "adopt", "add", "update", "source", "preset", "import"].includes(sub)
    ) {
      opts.target = nextVal();
    } else if (!arg.startsWith("-") && ["add", "source", "preset", "import"].includes(sub)) {
      opts.positionals.push(arg);
    } else {
      throw new CliUsageError(`子命令 '${sub}' 不支持参数: ${arg}`);
    }
  }
  return opts;
}

function printResult(report) {
  console.log(JSON.stringify(report, null, 2));
}

function finishMutation(report, json, printHuman) {
  const targets = report.targets ?? (report.command === "update" ? report.sources.flatMap(s => s.targets) : []);
  const details = { planned: [], completed: [], materialized: [], protected: [], failed: [] };
  const changes = report.dryRun ? details.planned : details.completed;
  for (const t of targets) {
    const item = name => ({ name, path: join(t.path, name) });
    for (const action of ["created", "repaired", "adopted", "removed"]) {
      for (const name of t[action] ?? []) changes.push({ ...item(name), action });
    }
    // Not counted as completed: a removal that only converted its readers still left the shared copy in place.
    for (const { name, path } of t.materialized ?? []) details.materialized.push({ name, path });
    for (const { name, kind, reason } of t.skipped ?? []) {
      if (kind === "conflict" || kind === "held") details.protected.push({ ...item(name), reason });
      if (kind === "source") details.failed.push({ ...item(name), reason });
    }
    for (const row of t.blocked ?? []) details.protected.push({ ...item(row.name), reason: row.reasons.join(", ") });
    if (t.ok === false && t.error && !t.blocked?.length) details.failed.push({ path: t.path, reason: t.error });
  }
  const failed = !report.ok || report.blocked === true;
  const protectedOnly = !report.dryRun && !details.completed.length && details.protected.length > 0;
  const ok = !failed && !protectedOnly;
  const outcome = failed ? "failed" : report.dryRun ? "preview" : protectedOnly ? "protected"
    : details.protected.length || details.failed.length ? "partial" : "complete";
  const extra = {};
  if (details.failed.length) {
    extra.code = "target_failed";
    extra.error = "部分目标操作失败";
    extra.hint = "检查来源和目标目录后重新预览";
  } else if (details.protected.length) {
    extra.code = "target_conflict";
    extra.error = "目标受保护，已跳过";
    extra.hint = "核对受保护路径和本地修改后重新预览";
  }
  const result = { ...extra, ...report, ok, outcome, details };
  if (json) printResult(result);
  else printHuman(result);
  return ok ? 0 : 1;
}

function printCommandError(err, json, command) {
  const stale = err.code === "preview_changed" || (err.status === 409 && /预览/.test(err.message));
  const code = stale ? "preview_changed" : err.code ?? (err instanceof CliUsageError ? "invalid_arguments" : "command_failed");
  const error = String(err.message).replace(/(?:https?|ssh):\/\/\S+|(?:token|password|secret)=\S+|(?:sk-|ghp_)\S+/gi, "[已隐藏]");
  const hint = stale ? "目标或来源已变化，请重新预览并确认" : "检查参数、来源和目标后重试";
  if (json) console.log(JSON.stringify({ schemaVersion: 1, ok: false, code, ...(stale ? { previewChanged: true } : {}), error, hint, details: { command } }));
  else console.error("ERROR: " + error);
}

export async function main(argv = process.argv.slice(2)) {
  if (argv.length === 0) {
    console.error(
      "ERROR: 请指定子命令（如 install / preset / export / import / add / update / source / remove / status / doctor / list / ui）",
    );
    console.error(usageText());
    return 2;
  }

  let [first, ...rest] = argv;
  if (first === "--help" || first === "-h" || first === "help") {
    console.log(usageText());
    return 0;
  }
  if (first === "protocol") {
    const { version } = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
    const scripts = join(repoRoot, "scripts");
    const implementation = createHash("sha256");
    for (const file of readdirSync(scripts).filter(name => /^(?:pskills|skill-.*|agent-registry|build-share-bundle)\.mjs$/.test(name)).sort()) {
      implementation.update(file).update("\0").update(readFileSync(join(scripts, file))).update("\0");
    }
    console.log(JSON.stringify({
      schemaVersion: 1, tool: "pskills", version, protocolVersion: 1,
      implementationDigest: "sha256:" + implementation.digest("hex"),
      installModes: INSTALL_MODES,
      defaultInstallMode: DEFAULT_INSTALL_MODE,
      capabilities: [
        "preview", "install", "adopt", "remove", "add", "update", "source.remove",
        "preset.save", "preset.delete", "preset.apply", "preset.fillMissing", "import", "export", "pack", "ui",
        "status", "project", "doctor", "list", "source.list", "preset.list",
      ],
    }));
    return 0;
  }
  if (first === "--version" || first === "-v" || first === "version") {
    const meta = readPackageMeta();
    if (rest.includes("--json")) {
      console.log(JSON.stringify({ schemaVersion: 1, ...meta }, null, 2));
    } else {
      console.log(`${meta.name} ${meta.version}`);
    }
    return 0;
  }

  if (first === "ui") {
    if (!rest.includes("--help") && !rest.includes("-h") && !rest.includes("--build-only")) {
      recordCliLocator({ repoRoot });
    }
    const res = spawnSync(process.execPath, [join(repoRoot, "scripts", "skill-manager.mjs"), ...rest], {
      stdio: "inherit",
    });
    return res.status ?? 1;
  }

  if (first === "profile") {
    const subAction = rest[0];
    if (subAction === "--help" || subAction === "-h") {
      console.log(usageText());
      return 0;
    }
    if (subAction === "export" || subAction === "import") {
      first = subAction;
      rest = rest.slice(1);
    } else {
      console.error("ERROR: 用法: pskills profile export [选项] | pskills profile import <文件> [选项]");
      return 2;
    }
  }

  const normalizedSub = first === "uninstall" ? "remove" : first;
  if (
    ![
      "install",
      "remove",
      "adopt",
      "status",
      "doctor",
      "list",
      "add",
      "update",
      "source",
      "preset",
      "export",
      "import",
      "pack",
    ].includes(normalizedSub)
  ) {
    console.error(`ERROR: 未知子命令 '${first}'`);
    console.error(usageText());
    return 2;
  }

  let opts;
  try {
    opts = parseSubcommandFlags(normalizedSub, rest);
  } catch (err) {
    printCommandError(err, rest.includes("--json"), normalizedSub);
    return err.exitCode ?? 2;
  }

  if (opts.help) {
    console.log(usageText());
    return 0;
  }

  try {
    if (normalizedSub === "pack") {
      const report = buildShareBundle({ outFile: opts.outPath });
      if (opts.json) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        const mib = (report.sizeBytes / (1024 * 1024)).toFixed(2);
        console.log(
          `已打包免编译分享包 → ${report.outFile}（${mib} MiB，共 ${report.fileCount} 个文件，敏感信息与 AGPL 校验 0 命中）`,
        );
      }
      return 0;
    }

    if (normalizedSub === "preset") {
      if (opts.dryRun && opts.positionals[0] !== "apply") throw new CliUsageError("只有 preset apply 支持 --dry-run");
      const action = opts.positionals[0];
      if (opts.installMode && !["apply", "save"].includes(action)) throw new CliUsageError("只有 preset apply 与 preset save 支持 --mode / --link / --copy");
      if (opts.fillMissing && action !== "apply") throw new CliUsageError("只有 preset apply 支持 --fill-missing");
      if (action === "list" && opts.positionals.length === 1) {
        const presets = listPresets();
        const report = { schemaVersion: 1, ok: true, command: "preset-list", presets };
        if (opts.json) printResult(report);
        else printPresetListHuman(presets);
        return 0;
      }
      if (action === "save" && opts.positionals.length === 2) {
        if (!opts.title) throw new CliUsageError("用法: pskills preset save <id> --title <标题> --skills <s1,s2>");
        if (!opts.skills || opts.skills.length === 0) {
          throw new CliUsageError("用法: pskills preset save <id> --title <标题> --skills <s1,s2>");
        }
        const preset = saveCustomPreset({
          id: opts.positionals[1],
          title: opts.title,
          blurb: opts.blurb ?? "",
          skills: opts.skills,
          installMode: opts.installMode,
        });
        const report = { schemaVersion: 1, ok: true, command: "preset-save", preset };
        if (opts.json) printResult(report);
        else console.log(`已保存自定义预设 '${preset.title}' (${preset.id}) · 共 ${preset.skillCount} 个技能`);
        return 0;
      }
      if ((action === "delete" || action === "rm") && opts.positionals.length === 2) {
        const del = deleteCustomPreset({ id: opts.positionals[1] });
        const report = { schemaVersion: 1, ok: true, command: "preset-delete", ...del };
        if (opts.json) printResult(report);
        else console.log(`已删除自定义预设: ${del.deletedId}`);
        return 0;
      }
      if (action === "apply" && opts.positionals.length === 2) {
        const report = applyPreset({
          expectedPreview: opts.expectedPreview,
          id: opts.positionals[1],
          agents: opts.agents,
          target: opts.target,
          projectDir: opts.projectDir,
          sync: opts.sync,
          fillMissing: opts.fillMissing,
          installMode: opts.installMode,
          dryRun: opts.dryRun,
        });
        return finishMutation(report, opts.json, printPresetApplyHuman);
      }
      throw new CliUsageError(
        "用法: pskills preset list | save <id> --title <标题> --skills <s1,s2> | delete <id> | apply <id> [选项]",
      );
    }

    if (normalizedSub === "export") {
      const res = exportProfile({
        skills: opts.skills,
        presetIds: opts.presets,
        includePrivate: opts.includePrivate,
        outputPath: opts.outPath,
      });
      const report = {
        schemaVersion: 1,
        ok: true,
        command: "export",
        outputPath: res.outputPath,
        installMode: res.installMode,
        excludedLocalItems: res.excludedLocalItems,
        profile: res.profile,
      };
      if (opts.json) {
        console.log(JSON.stringify(report, null, 2));
      } else if (res.outputPath) {
        console.log(
          `已导出配置清单 → ${res.outputPath}（内置 ${res.profile.builtinSkills.length} 项，外部 Git 源 ${res.profile.externalSources.length} 个${res.excludedLocalItems.length ? `，自动剔除仅本机项 ${res.excludedLocalItems.length} 个` : ""}）`,
        );
      } else {
        console.log(res.json.trimEnd());
      }
      if (!opts.json && res.installMode === "mixed")
        console.error("本机同时有直链与副本安装，清单未记录 installMode。导入时用 --link 或 --copy 指定，缺省为 link。");
      return 0;
    }

    if (normalizedSub === "import") {
      if (opts.positionals.length !== 1) {
        throw new CliUsageError("用法: pskills import <skills-profile.json | skills-lock.json> [选项]");
      }
      const report = importProfile({
        expectedPreview: opts.expectedPreview,
        filePath: opts.positionals[0],
        agents: opts.agents,
        target: opts.target,
        projectDir: opts.projectDir,
        installMode: opts.installMode,
        dryRun: opts.dryRun,
        strict: opts.strict,
      });
      return finishMutation(report, opts.json, printProfileImportHuman);
    }

    if (normalizedSub === "add") {
      if (opts.positionals.length !== 1) {
        throw new CliUsageError("用法: pskills add <owner/repo | Git-URL | 目录 | .zip/.skill> [选项]");
      }
      const report = addExternalSource({
        expectedPreview: opts.expectedPreview,
        source: opts.positionals[0],
        ref: opts.ref,
        skills: opts.skills,
        agents: opts.agents,
        target: opts.target,
        projectDir: opts.projectDir,
        dryRun: opts.dryRun,
      });
      if (!opts.dryRun && report.ok) recordCliLocator({ repoRoot });
      return finishMutation(report, opts.json, printExternalAddHuman);
    }

    if (normalizedSub === "update") {
      const report = await updateExternalSourcesAsync({
        expectedPreview: opts.expectedPreview,
        sourceId: opts.sourceId,
        skills: opts.skills,
        agents: opts.agents,
        target: opts.target,
        projectDir: opts.projectDir,
        dryRun: opts.dryRun,
      });
      if (!opts.dryRun && report.ok) recordCliLocator({ repoRoot });
      return finishMutation(report, opts.json, printExternalUpdateHuman);
    }

    if (normalizedSub === "source") {
      const action = opts.positionals[0];
      if (action === "list" && opts.positionals.length === 1) {
        const sources = listExternalSources();
        const report = { schemaVersion: 1, ok: true, command: "source-list", sources };
        if (opts.json) printResult(report);
        else printSourceListHuman(sources);
        return 0;
      }
      if ((action === "remove" || action === "rm") && opts.positionals.length === 2) {
        const report = removeExternalSource({
          sourceId: opts.positionals[1],
          uninstall: opts.uninstall,
          agents: opts.agents,
          target: opts.target,
          projectDir: opts.projectDir,
          dryRun: opts.dryRun,
          expectedPreview: opts.expectedPreview,
        });
        if (opts.json) printResult(report);
        else {
          const prefix = report.dryRun ? "[DRY-RUN] " : "";
          console.log(`${prefix}已解绑外部技能源: ${report.removedSource.label} (${report.removedSource.id})`);
          printMaterialized(report);
          printChanges(report);
        }
        return report.ok ? 0 : 1;
      }
      throw new CliUsageError("用法: pskills source list [--json] | pskills source remove <id> [--uninstall] [--dry-run] [--json]");
    }
    if (normalizedSub === "list") {
      const report = runList({ set: opts.set });
      if (opts.json) printResult(report);
      else printListHuman(report, opts.set);
      return 0;
    }

    if (normalizedSub === "install") {
      const report = runInstallCommand(opts);
      return finishMutation(report, opts.json, printInstallHuman);
    }

    if (normalizedSub === "remove") {
      const report = runRemoveCommand(opts);
      return finishMutation(report, opts.json, printRemoveHuman);
    }

    if (normalizedSub === "adopt") {
      const report = runAdoptCommand(opts);
      return finishMutation(report, opts.json, printAdoptHuman);
    }

    if (normalizedSub === "status") {
      const report = runStatus({ agents: opts.agents, skills: opts.skills, projectDir: opts.projectDir });
      if (opts.json) printResult(report);
      else printStatusHuman(report);
      return 0;
    }

    if (normalizedSub === "doctor") {
      recordCliLocator({ repoRoot });
      const report = runDoctor();
      if (opts.json) printResult(report);
      else printDoctorHuman(report);
      return report.healthy ? 0 : 1;
    }
  } catch (err) {
    printCommandError(err, opts.json, normalizedSub);
    return err.exitCode ?? 1;
  }

  return 2;
}

function isMainModule() {
  if (import.meta.main !== undefined) return import.meta.main;
  const entry = process.argv[1];
  if (!entry || entry === "-") return false;
  try {
    return realpathSync(entry) === realpathSync(import.meta.filename);
  } catch {
    return false;
  }
}

if (isMainModule()) {
  process.exitCode = await main(process.argv.slice(2));
}
