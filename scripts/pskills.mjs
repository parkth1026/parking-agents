#!/usr/bin/env node
/**
 * Unified cross-platform short-verb CLI (`pskills` / `parking-skills`).
 * Zero external dependencies — pure Node built-in modules.
 *
 * Subcommands:
 *   pskills install [--agents a,b] [--skills s1,s2 | --set default|progress|all | --only <cat>] [--target <t>] [--dry-run] [--json]
 *   pskills remove  [--skills s1,s2] [--agents a,b] [--target <t> | --all] [--dry-run] [--json]   (alias: uninstall)
 *   pskills adopt   --skills s1,s2 [--target <t>] [--dry-run] [--json]
 *   pskills status  [--agents a,b] [--skills s1,s2] [--json]
 *   pskills doctor  [--json]
 *   pskills list    [--set default|progress|all] [--json]
 *   pskills ui      [--port <n>] [--no-open] [--rebuild] [--build-only]
 */

import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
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
import { copyBatch } from "./skill-install-batch.mjs";
import { RECEIPT_FILE, STATE_DIR, adoptSkill, inspect, inspectForeign, readReceipt, resolveSkillDir } from "./skill-install-copy.mjs";
import { SETS, discoverRepoSkills, repoRoot } from "./skill-links.mjs";
import { printDoctorHuman, runDoctor } from "./skill-doctor.mjs";

export { runDoctor };
import {
  assertValidSkillEntryNames,
  buildEnrichedCatalogAndSkills,
  executeRoutedSkillPlan,
  filterSkillsBySet,
  isHostMetadata,
  loadCatalog,
  resolveDelegatedSkills,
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
  const raw = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
  return { name: raw.name ?? "parking-skills", version: raw.version ?? "0.0.0" };
}

function usageText() {
  return `用法: pskills <子命令> [选项]

子命令:
  install     安装或按档同步本仓受管技能副本（按目标 Agent 自动物理路径去重）
              选项: --agents <a,b>  --skills <s1,s2>  --set <default|progress|all>
                    --only <分类>   --target <目标>   --dry-run  --json
  remove      移除本仓受管技能副本（别名: uninstall；保留外来项与本地修改）
              选项: --skills <s1,s2>  --agents <a,b>  --target <目标>  --all  --dry-run  --json
  adopt       只读预览或无损接管外来技能目录/软链为独立受管副本（绝不改动软链外部源目录）
              选项: --skills <s1,s2>  --target <目标>  --dry-run  --json
  status      查看本机已识别 Agent 与技能目录安装状态
              选项: --agents <a,b>  --skills <s1,s2>  --json
  doctor      跨宿主全量健康诊断（重复读取、外来条目/软链、本地漂移、已退役副本）
              选项: --json
  list        列出本仓可用技能与套档分布
              选项: --set <default|progress|all>  --json
  ui          启动本地回环图形化管理工作台（127.0.0.1）
              选项: --port <0-65535>  --no-open  --rebuild  --build-only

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

export function runList({ set = null, home = userHome() } = {}) {
  if (set !== null && !(set in SETS)) {
    throw new CliUsageError(`非法 --set '${set}'（可选: ${Object.keys(SETS).join(", ")}）`);
  }
  const { catalog, skills } = buildEnrichedCatalogAndSkills({ home });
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
  if (explicitSet) {
    console.log(`\n[${explicitSet}] 档包含 ${report.skills.length} 个技能:`);
    for (const sk of report.skills) {
      console.log(`  ${sk.name.padEnd(28)} ${(sk.category ?? "").padEnd(12)} ${sk.summary}`);
    }
  }
}

function resolveInstallSelection({ skills, only, set }) {
  const allRepo = discoverRepoSkills();
  if (skills) {
    const delegatedByName = new Map(loadCatalog().delegated.map((d) => [d.name, d]));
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
    const byName = new Map(allRepo.map((s) => [s.name, s]));
    const unknown = skills.filter((n) => !byName.has(n));
    if (unknown.length > 0) throw new CliUsageError(`未知技能: ${unknown.join(", ")}`);
    return { verb: "install", selected: [...new Set(skills)], set: null, allRepo };
  }
  if (only) {
    const matched = allRepo.filter((s) => s.category === only).map((s) => s.name);
    if (matched.length === 0) {
      const avail = [...new Set(allRepo.map((s) => s.category).filter(Boolean))].sort().join(", ");
      throw new CliUsageError(`未知分类 '${only}'（可选: ${avail}）`);
    }
    return { verb: "install", selected: matched, set: null, allRepo };
  }
  const effectiveSet = set ?? "default";
  if (!(effectiveSet in SETS)) {
    throw new CliUsageError(`非法 --set '${effectiveSet}'（可选: ${Object.keys(SETS).join(", ")}）`);
  }
  const selected = filterSkillsBySet(allRepo, effectiveSet)
    .map((s) => s.name)
    .sort();
  return { verb: "sync-set", selected, set: effectiveSet, allRepo };
}

export function runInstallCommand(
  { agents = null, skills = null, set = null, only = null, target = null, dryRun = false },
  { home = userHome() } = {},
) {
  if (agents !== null && target !== null) {
    throw new CliUsageError("--target 与 --agents 不能同时使用");
  }
  if (only !== null && skills !== null) {
    throw new CliUsageError("--only 与 --skills 不能同时使用");
  }
  if (set !== null && !(set in SETS)) {
    throw new CliUsageError(`非法 --set '${set}'（可选: ${Object.keys(SETS).join(", ")}）`);
  }
  if (agents === null && skills === null && set === null && only === null && target === null) {
    throw new CliUsageError(
      "请显式指定安装参数（例如: pskills install --skills <名称>、pskills install --set default 或 --agents <id>）",
    );
  }

  const sel = resolveInstallSelection({ skills, only, set });
  const explicitSkills = Boolean(skills?.length);

  if (target !== null) {
    const locations = resolveTargetLocations(target, { mode: "install", home });
    const cache = new Map();
    const targets = [];
    let failed = false;
    for (const loc of locations) {
      const rows = copyBatch({
        all: sel.allRepo,
        target: loc.path,
        selected: sel.selected,
        verb: sel.verb,
        dryRun,
        cache,
        sweepRetired: sel.verb === "sync-set",
      });
      const ok = rows.failures.length === 0 && !hasFatalSourceSkip(rows, { explicitSkills });
      if (!ok) failed = true;
      targets.push(
        projectTargetRow({
          ...loc,
          ...rows,
          ok: rows.failures.length === 0,
          error: rows.failures.join(", ") || null,
        }),
      );
    }
    if (!dryRun && !failed) {
      recordCliLocator({ repoRoot, home });
    }
    return {
      schemaVersion: 1,
      ok: !failed,
      command: "install",
      verb: sel.verb,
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
    agents: effectiveAgents,
    skills: sel.verb === "sync-set" ? null : sel.selected,
    set: sel.set ?? "default",
    dryRun,
    home,
  });

  let failed = false;
  const targets = res.targets.map((t) => {
    if (!t.ok || hasFatalSourceSkip(t, { explicitSkills })) failed = true;
    return projectTargetRow(t);
  });

  if (!dryRun && !failed) {
    recordCliLocator({ repoRoot, home });
  }
  return {
    schemaVersion: 1,
    ok: !failed,
    command: "install",
    verb: res.verb,
    dryRun,
    agents: effectiveAgents,
    target: null,
    set: res.set,
    skills: res.skills,
    targets,
    duplicateRisks: res.duplicateRisks,
  };
}

function printInstallHuman(report) {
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
  }
}

export function runRemoveCommand(
  { skills = null, agents = null, target = null, all = false, dryRun = false },
  { home = userHome() } = {},
) {
  if (agents !== null && target !== null) {
    throw new CliUsageError("--target 与 --agents 不能同时使用");
  }
  if (all && (skills !== null || agents !== null || (target !== null && target !== "all"))) {
    throw new CliUsageError("--all 用于全量清理已登记目录的未修改受管副本，不能与 --skills / --agents / 其他 --target 同时使用");
  }
  if (skills === null && target === null && !all) {
    throw new CliUsageError("请显式指定卸载范围（例如: pskills remove --skills <a,b>、--target <目标> 或 --all）");
  }

  const allRepo = discoverRepoSkills();

  if (skills !== null && target === null) {
    const scopedAgents = agents ?? resolveDefaultAgentIds(home);
    const onlyKeys = agents !== null ? deriveWriteTargets(scopedAgents, home).map((t) => t.key) : null;
    const res = executeRoutedSkillPlan({
      verb: "uninstall",
      agents: scopedAgents,
      skills,
      onlyKeys,
      dryRun,
      home,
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

  const effectiveTarget = all ? "all" : target;
  const locations = resolveTargetLocations(effectiveTarget, { mode: "uninstall", home });
  const selected = skills ?? allRepo.map((s) => s.name);
  const sweepRetired = skills === null;
  const cache = new Map();
  const targets = [];
  let failed = false;

  for (const loc of locations) {
    if (!existsSync(loc.path)) continue;
    const rows = copyBatch({
      all: allRepo,
      target: loc.path,
      selected,
      verb: "uninstall",
      dryRun,
      cache,
      sweepRetired,
    });
    if (!rows.removed.length && !rows.failures.length && !rows.skipped.length && skills !== null) continue;
    if (rows.failures.length > 0) failed = true;
    targets.push(
      projectTargetRow({
        ...loc,
        ...rows,
        ok: rows.failures.length === 0,
        error: rows.failures.join(", ") || null,
      }),
    );
  }

  if (!dryRun && !failed) {
    recordCliLocator({ repoRoot, home });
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

function printRemoveHuman(report) {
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
    }
  }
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
      const info = inspectForeign(loc.path, name);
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

function scanLocationState(loc, repoSkillByName, cache, skillFilterSet = null) {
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
      counts: { managed: 0, synced: 0, drifted: 0, retired: 0, foreign: 0 },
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
      foreign.push({ name: entry.name, kind: "link" });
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
    const st = inspect(loc.path, entry.name, repoSkill, cache);
    copies.push({
      name: entry.name,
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
      const st = inspect(loc.path, name, repoSkill, cache);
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
  let drifted = 0;
  let retired = 0;
  for (const c of copies) {
    if (c.retired) retired += 1;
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
      drifted,
      retired,
      foreign: foreign.length,
    },
    copies,
    foreign,
  };
}

export function runStatus({ agents = null, skills = null } = {}, { home = userHome() } = {}) {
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

  const repoSkills = discoverRepoSkills();
  const repoSkillByName = new Map(repoSkills.map((s) => [s.name, resolveSkillDir(s.dir, { name: s.name })]));
  const cache = new Map();

  const locations = resolveAllUniqueLocations(home)
    .filter((loc) => !relevantLocIds || loc.locationIds.some((id) => relevantLocIds.has(id)))
    .map((loc) => scanLocationState(loc, repoSkillByName, cache, skillFilter));

  const summary = {
    detectedAgents: selectedAgents.filter((a) => a.detected).length,
    totalAgents: selectedAgents.length,
    activeLocations: locations.filter((l) => l.exists).length,
    managedCopies: locations.reduce((acc, l) => acc + l.counts.managed, 0),
    syncedCopies: locations.reduce((acc, l) => acc + l.counts.synced, 0),
    driftedCopies: locations.reduce((acc, l) => acc + l.counts.drifted, 0),
    retiredCopies: locations.reduce((acc, l) => acc + l.counts.retired, 0),
    foreignEntries: locations.reduce((acc, l) => acc + l.counts.foreign, 0),
  };

  const delegated = resolveDelegatedSkills(home).filter((d) => !skillFilter || skillFilter.has(d.name));

  recordCliLocator({ repoRoot, home });
  return {
    schemaVersion: 1,
    platform: process.platform,
    home,
    summary,
    agents: selectedAgents,
    locations,
    delegated,
  };
}

function printStatusHuman(report) {
  console.log(
    `已探测 Agent: ${report.summary.detectedAgents}/${report.summary.totalAgents} · 活跃目录: ${report.summary.activeLocations} · 受管副本: ${report.summary.managedCopies}（同步 ${report.summary.syncedCopies} / 漂移 ${report.summary.driftedCopies} / 退役 ${report.summary.retiredCopies}） · 外来项: ${report.summary.foreignEntries}`,
  );
  for (const loc of report.locations.filter((l) => l.exists)) {
    console.log(
      `  ${loc.display.padEnd(28)} 受管 ${String(loc.counts.managed).padStart(3)} (同步 ${loc.counts.synced}, 漂移 ${loc.counts.drifted}, 退役 ${loc.counts.retired}) · 外来 ${loc.counts.foreign}`,
    );
  }
  if (report.delegated?.length) {
    console.log(`外部委托分发 (${report.delegated.length}):`);
    for (const d of report.delegated) {
      const detLabel = d.detected ? `本机已探测 (${d.detectedDisplay})` : "本机未探测";
      console.log(`  ${d.name.padEnd(28)} [delegated · ${detLabel}] — ${d.installHint}`);
    }
  }
}

function parseSubcommandFlags(sub, rest) {
  const opts = {
    agents: null,
    skills: null,
    set: null,
    only: null,
    target: null,
    all: false,
    dryRun: false,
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
    else if (arg === "--dry-run" && ["install", "remove", "adopt"].includes(sub)) opts.dryRun = true;
    else if (arg === "--all" && sub === "remove") opts.all = true;
    else if (arg === "--agents" && ["install", "remove", "status"].includes(sub)) {
      opts.agents = parseAgentList(nextVal());
    } else if (arg === "--skills" && ["install", "remove", "adopt", "status"].includes(sub)) {
      opts.skills = parseSkillList(nextVal());
    } else if (arg === "--set" && ["install", "list"].includes(sub)) {
      opts.set = nextVal();
    } else if (arg === "--only" && sub === "install") {
      opts.only = nextVal();
    } else if (arg === "--target" && ["install", "remove", "adopt"].includes(sub)) {
      opts.target = nextVal();
    } else {
      throw new CliUsageError(`子命令 '${sub}' 不支持参数: ${arg}`);
    }
  }
  return opts;
}

export function main(argv = process.argv.slice(2)) {
  if (argv.length === 0) {
    console.error("ERROR: 请指定子命令（如 install / remove / status / doctor / list / ui）");
    console.error(usageText());
    return 2;
  }

  const [first, ...rest] = argv;
  if (first === "--help" || first === "-h" || first === "help") {
    console.log(usageText());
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

  const normalizedSub = first === "uninstall" ? "remove" : first;
  if (!["install", "remove", "adopt", "status", "doctor", "list"].includes(normalizedSub)) {
    console.error(`ERROR: 未知子命令 '${first}'`);
    console.error(usageText());
    return 2;
  }

  let opts;
  try {
    opts = parseSubcommandFlags(normalizedSub, rest);
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    return err.exitCode ?? 2;
  }

  if (opts.help) {
    console.log(usageText());
    return 0;
  }

  try {
    if (normalizedSub === "list") {
      const report = runList({ set: opts.set });
      if (opts.json) console.log(JSON.stringify(report, null, 2));
      else printListHuman(report, opts.set);
      return 0;
    }

    if (normalizedSub === "install") {
      const report = runInstallCommand(opts);
      if (opts.json) console.log(JSON.stringify(report, null, 2));
      else printInstallHuman(report);
      return report.ok ? 0 : 1;
    }

    if (normalizedSub === "remove") {
      const report = runRemoveCommand(opts);
      if (opts.json) console.log(JSON.stringify(report, null, 2));
      else printRemoveHuman(report);
      return report.ok ? 0 : 1;
    }

    if (normalizedSub === "adopt") {
      const report = runAdoptCommand(opts);
      if (opts.json) console.log(JSON.stringify(report, null, 2));
      else printAdoptHuman(report);
      return report.ok ? 0 : 1;
    }

    if (normalizedSub === "status") {
      const report = runStatus({ agents: opts.agents, skills: opts.skills });
      if (opts.json) console.log(JSON.stringify(report, null, 2));
      else printStatusHuman(report);
      return 0;
    }

    if (normalizedSub === "doctor") {
      recordCliLocator({ repoRoot });
      const report = runDoctor();
      if (opts.json) console.log(JSON.stringify(report, null, 2));
      else printDoctorHuman(report);
      return report.healthy ? 0 : 1;
    }
  } catch (err) {
    if (opts?.json) {
      console.log(JSON.stringify({ schemaVersion: 1, ok: false, error: err.message }, null, 2));
    } else {
      console.error(`ERROR: ${err.message}`);
    }
    return err.exitCode ?? 1;
  }

  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exit(main(process.argv.slice(2)));
}
