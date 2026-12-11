/**
 * CLI 与 GUI 服务端共享的策展加载、三层元数据质量门与按 Agent 路由安装/卸载核心（零外部依赖）。
 * 与 scripts/skill-links.mjs 保持独立，确保 upstream-sync 的 generatorHash 零漂移。
 */

import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { basename, dirname, extname, isAbsolute, join, normalize, relative, resolve, sep } from "node:path";
import {
  SETS,
  declaredName,
  discoverRepoSkills,
  repoRoot,
  repoSources,
} from "./skill-links.mjs";
import {
  deriveWriteTargets,
  detectDuplicateReadRisks,
  findAgent,
  normalizeLocationKey,
  resolveAllUniqueLocations,
  resolveLocationReaders,
  stripWinDevicePrefix,
  userHome,
} from "./agent-registry.mjs";

const PLACEHOLDER_RE = /^create and use the .+ skill\.?$/i;
const HAS_CJK_RE = /[\u4e00-\u9fff]/;
const ICON_MIME_BY_EXT = {
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
};

function badRequest(message) {
  return Object.assign(new Error(message), { status: 400, code: "bad_request" });
}

/**
 * 平台感知的路径比较归一化：
 *   - Windows (win32) 与 macOS (darwin) 默认折叠大小写；
 *   - Linux 等大小写敏感文件系统保留原大小写；
 *   - 若传入无盘符的 POSIX 绝对路径（如单测跨平台探针 `/REPO/skills`）也可通过 `platform` 指定比较语义。
 */
export function normalizePathForCompare(p, platform = process.platform) {
  const cleaned = stripWinDevicePrefix(p);
  const isUnc = /^\\\\[^\\]+\\[^\\]+/.test(cleaned);
  const isPosixAbs = cleaned.startsWith("/") && !cleaned.startsWith("//");
  const abs = isUnc || isPosixAbs || /^[a-zA-Z]:[\\/]/.test(cleaned) ? cleaned : resolve(cleaned);
  let posix = abs.replace(/\\/g, "/");
  if (posix.length > 1) posix = posix.replace(/\/+$/, "");
  return platform === "win32" || platform === "darwin" ? posix.toLowerCase() : posix;
}

export function resolveStoredLinkTarget(linkPath, rawTarget) {
  const cleaned = stripWinDevicePrefix(rawTarget);
  if (/^\\\\[^\\]+\\[^\\]+/.test(cleaned) || /^[a-zA-Z]:[\\/]/.test(cleaned) || isAbsolute(cleaned)) {
    return cleaned;
  }
  return resolve(dirname(linkPath), cleaned);
}

export function readResolvedLinkTarget(entryPath) {
  return resolveStoredLinkTarget(entryPath, readlinkSync(entryPath));
}

export function isPathUnderRepoSources(absPath, sources = repoSources, platform = process.platform) {
  const effectivePlatform =
    platform === process.platform &&
    String(absPath).startsWith("/") &&
    Array.isArray(sources) &&
    sources.every((s) => String(s).startsWith("/"))
      ? "linux"
      : platform;
  const norm = normalizePathForCompare(absPath, effectivePlatform);
  return sources.some((src) => {
    const rootNorm = normalizePathForCompare(src, effectivePlatform);
    return norm === rootNorm || norm.startsWith(rootNorm + "/");
  });
}

export function expectedRepoInstallName(skillDir) {
  const aliasPath = join(skillDir, ".install-name");
  if (existsSync(aliasPath)) {
    try {
      const alias = readFileSync(aliasPath, "utf8").trim();
      if (alias) return alias;
    } catch {
    }
  }
  return basename(skillDir);
}

export function createDirLink(desiredDir, linkPath) {
  symlinkSync(desiredDir, linkPath, process.platform === "win32" ? "junction" : "dir");
}

export const isHostMetadata = (name) => name.startsWith(".") || name.startsWith("_");

export function isValidSkillEntryName(name) {
  return (
    typeof name === "string" &&
    Boolean(name.trim()) &&
    name === name.trim() &&
    !/[\\/]/.test(name) &&
    name !== "." &&
    name !== ".."
  );
}

export function assertValidSkillEntryNames(names) {
  for (const name of names) {
    if (!isValidSkillEntryName(name) || isHostMetadata(name)) {
      throw badRequest(`非法技能名称: ${String(name)}`);
    }
  }
}

export function filterSkillsBySet(skills, set) {
  const excluded = new Set(SETS[set] ?? []);
  return skills.filter((s) => !s.category || !excluded.has(s.category));
}

export function parseSkillFrontmatterDescription(mdText) {
  const fmMatch = String(mdText).match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!fmMatch) return null;
  const lines = fmMatch[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(/^description:\s*(.*)$/);
    if (!m) continue;
    const inline = m[1].trim();
    if (inline && !/^[|>][-+]?$/.test(inline)) {
      return inline.replace(/^["']|["']$/g, "").trim() || null;
    }
    const block = [];
    for (let j = i + 1; j < lines.length; j += 1) {
      if (/^[a-zA-Z0-9_-]+:/.test(lines[j])) break;
      const trimmed = lines[j].trim();
      if (trimmed) block.push(trimmed);
    }
    return block.join(" ").replace(/^["']|["']$/g, "").trim() || null;
  }
  return null;
}

function parseOpenaiYaml(yamlText) {
  const readKey = (key) => {
    const m = String(yamlText).match(new RegExp(`^\\s*${key}:\\s*(.+)$`, "m"));
    if (!m) return null;
    let val = m[1].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    return val.trim() || null;
  };
  return {
    displayName: readKey("display_name"),
    shortDescription: readKey("short_description"),
    iconSmall: readKey("icon_small"),
  };
}

function resolveSafeSkillIconFile(skillDir, iconRelPath) {
  if (!iconRelPath || typeof iconRelPath !== "string") return null;
  const ext = extname(iconRelPath).toLowerCase();
  const mime = ICON_MIME_BY_EXT[ext];
  if (!mime) return null;
  const base = resolve(skillDir);
  const candidate = normalize(resolve(base, iconRelPath));
  if (!candidate.startsWith(base + sep)) return null;
  try {
    const lst = lstatSync(candidate);
    if (lst.isSymbolicLink()) return null;
    const st = statSync(candidate);
    if (!st.isFile() || st.size <= 0 || st.size > 1024 * 1024) return null;
    return { path: candidate, mime };
  } catch {
    return null;
  }
}

export function resolveSingleSkillIconFile(skillDir) {
  const yamlPath = join(skillDir, "agents", "openai.yaml");
  if (!existsSync(yamlPath)) return null;
  try {
    const yaml = parseOpenaiYaml(readFileSync(yamlPath, "utf8"));
    return yaml.iconSmall ? resolveSafeSkillIconFile(skillDir, yaml.iconSmall) : null;
  } catch {
    return null;
  }
}

export function loadCatalog() {
  const catalogPath = join(repoRoot, "config", "catalog.json");
  const raw = JSON.parse(readFileSync(catalogPath, "utf8"));
  const suites = Array.isArray(raw.suites) ? raw.suites : [];
  const categories = Array.isArray(raw.categories) ? raw.categories : [];
  const suiteById = new Map(suites.map((s) => [s.id, s]));
  const suiteIds = raw.recommended?.suiteIds ?? [];
  const singleNames = raw.recommended?.singleNames ?? [];
  const recommendedSkills = [
    ...new Set([
      ...suiteIds.flatMap((id) => suiteById.get(id)?.skills ?? []),
      ...singleNames,
    ]),
  ];
  return {
    suites,
    categories,
    recommended: {
      suiteIds,
      singleNames,
      skills: recommendedSkills,
    },
    overrides: raw.overrides ?? {},
  };
}

function passesOpenaiYamlQualityGate({ shortDescription, isOwnSkill, fallbackDescription }) {
  const trimmed = String(shortDescription ?? "").trim();
  if (!trimmed || trimmed.length < 8) return false;
  if (PLACEHOLDER_RE.test(trimmed)) return false;
  if (isOwnSkill && !HAS_CJK_RE.test(trimmed) && HAS_CJK_RE.test(String(fallbackDescription ?? ""))) {
    return false;
  }
  return true;
}

export function buildEnrichedCatalogAndSkills() {
  const catalog = loadCatalog();
  const suiteBySkill = new Map();
  for (const suite of catalog.suites) {
    for (const name of suite.skills) suiteBySkill.set(name, suite);
  }
  const categoryBySkill = new Map();
  for (const cat of catalog.categories) {
    for (const name of cat.skills) categoryBySkill.set(name, cat);
  }
  const recommendedSet = new Set(catalog.recommended.skills);

  const skills = discoverRepoSkills().map((skill) => {
    const relSource = relative(repoRoot, skill.dir).replace(/\\/g, "/");
    let description = null;
    let declared = null;
    try {
      const md = readFileSync(join(skill.dir, "SKILL.md"), "utf8");
      description = parseSkillFrontmatterDescription(md);
      declared = declaredName(md) ?? null;
    } catch {
    }

    let yaml = { displayName: null, shortDescription: null, iconSmall: null };
    const yamlPath = join(skill.dir, "agents", "openai.yaml");
    if (existsSync(yamlPath)) {
      try {
        yaml = parseOpenaiYaml(readFileSync(yamlPath, "utf8"));
      } catch {
      }
    }

    const iconFile = yaml.iconSmall ? resolveSafeSkillIconFile(skill.dir, yaml.iconSmall) : null;
    const override = catalog.overrides[skill.name] ?? null;
    const isOwnSkill = skill.category !== "third-party";

    let summary = "";
    let summarySource = "skill.md";
    if (override?.summary) {
      summary = override.summary.trim();
      summarySource = "catalog-curated";
    } else if (
      passesOpenaiYamlQualityGate({
        shortDescription: yaml.shortDescription,
        isOwnSkill,
        fallbackDescription: description,
      })
    ) {
      summary = yaml.shortDescription.trim();
      summarySource = "openai.yaml";
    } else {
      summary = (description ?? "").trim() || `${skill.name} 技能`;
      summarySource = "skill.md";
    }

    const suite = suiteBySkill.get(skill.name) ?? null;
    const bizCat = categoryBySkill.get(skill.name) ?? null;
    const iconUrl = iconFile ? `/api/skill-icon?name=${encodeURIComponent(skill.name)}` : null;
    const iconKey = override?.icon ?? null;
    const iconSource = iconUrl ? "openai.yaml" : iconKey ? "catalog-brand" : "category-fallback";
    const displayName = yaml.displayName && yaml.displayName !== skill.name ? yaml.displayName : skill.name;

    return {
      name: skill.name,
      category: skill.category,
      dir: skill.dir,
      source: relSource,
      pack: suite?.id ?? skill.category ?? "other",
      suiteId: suite?.id ?? null,
      bizCategoryId: bizCat?.id ?? null,
      recommended: recommendedSet.has(skill.name),
      isOwn: isOwnSkill,
      description,
      displayName,
      shortDescription: summary,
      summary,
      summarySource,
      iconUrl,
      iconKey,
      iconSource,
      _iconFile: iconFile,
      _declared: declared,
    };
  });

  skills.sort((a, b) => a.name.localeCompare(b.name));
  return { catalog, skills };
}

function projectReaders(readers) {
  return readers.map((r) => ({
    agentId: r.agentId,
    agentName: r.agentName,
    conditional: r.conditional,
    shadowsShared: r.shadowsShared,
  }));
}

function readRepoLinkTarget(entryPath) {
  let lst = null;
  try {
    lst = lstatSync(entryPath);
  } catch {
    return null;
  }
  if (!lst.isSymbolicLink()) return null;
  const absTarget = readResolvedLinkTarget(entryPath);
  return isPathUnderRepoSources(absTarget, repoSources) ? absTarget : null;
}

function computeCliEquivalent({ verb, agents, skills, set, hasOnlyKeys }) {
  const args = ["node scripts/install-skills.mjs"];
  if (verb === "uninstall") {
    args.push("--uninstall", "--skills", skills.join(","));
    return { exact: !hasOnlyKeys, command: args.join(" ") };
  }
  if (Array.isArray(agents) && agents.length > 0) {
    args.push("--agents", agents.join(","));
  }
  if (verb === "sync-set") args.push("--set", set);
  else args.push("--skills", skills.join(","));
  return {
    exact: Boolean(!hasOnlyKeys && Array.isArray(agents) && agents.length > 0),
    command: args.join(" "),
  };
}

/**
 * 按 Agent 路由生成预览计划或实际执行（支持 install / uninstall / sync-set）。
 * 不变量：
 *   1. 同一物理路径（按平台 normalizedKey）最多执行 1 次；
 *   2. 安装遇到同名外来真实目录或指向仓外的有效链接时绝不覆盖，记入 skippedConflict；
 *   3. 卸载跨所有已登记目录清理指向本仓 skills/ 的链接（含未选目标上的历史本仓链接），绝不触碰外来真实目录。
 */
export function executeRoutedSkillPlan({
  verb = "install",
  agents = [],
  skills = null,
  set = "default",
  dryRun = false,
  onlyKeys = null,
  home = userHome(),
} = {}) {
  if (!["install", "uninstall", "sync-set"].includes(verb)) {
    throw badRequest(`未知操作类型: ${verb}`);
  }
  if (typeof dryRun !== "boolean") {
    throw badRequest("dryRun 必须是布尔值");
  }
  if (agents !== undefined && agents !== null) {
    if (!Array.isArray(agents)) throw badRequest("agents 必须是数组");
    for (const id of agents) {
      if (typeof id !== "string" || !findAgent(id)) {
        throw badRequest(`未知 Agent: ${String(id)}`);
      }
    }
  }

  const allRepoSkills = discoverRepoSkills();
  const repoSkillByName = new Map(
    allRepoSkills.map((s) => [s.name, { ...s, normDir: normalizePathForCompare(s.dir) }]),
  );

  let selectedSkillNames = [];
  if (verb === "sync-set") {
    if (!(set in SETS)) {
      throw badRequest(`未知套档: ${set}`);
    }
    selectedSkillNames = filterSkillsBySet(allRepoSkills, set)
      .map((s) => s.name)
      .sort();
  } else {
    if (!Array.isArray(skills) || skills.length === 0) {
      throw badRequest("skills 必须是非空数组");
    }
    const normalizedInput = skills.map((s) => {
      if (typeof s !== "string") throw badRequest("skills 数组元素必须是字符串");
      if (!isValidSkillEntryName(s) || isHostMetadata(s)) {
        throw badRequest(`非法技能名称: ${s}`);
      }
      return s;
    });
    selectedSkillNames = [...new Set(normalizedInput)];
    if (verb === "install") {
      const unknown = selectedSkillNames.filter((n) => !repoSkillByName.has(n));
      if (unknown.length > 0) {
        throw badRequest(`未知技能: ${unknown.join(", ")}`);
      }
    }
  }

  const onlyKeySet = Array.isArray(onlyKeys) && onlyKeys.length > 0
    ? new Set(onlyKeys.map((k) => normalizeLocationKey(k)))
    : null;

  if (verb === "uninstall") {
    const selectedTargets = agents?.length ? deriveWriteTargets(agents, home) : [];
    const selectedKeySet = new Set(selectedTargets.map((t) => t.key));
    const selectedByKey = new Map(selectedTargets.map((t) => [t.key, t]));
    const allLocs = resolveAllUniqueLocations(home);

    const targets = [];
    const removedLinksForRestore = [];

    for (const loc of allLocs) {
      if (onlyKeySet && !onlyKeySet.has(loc.key)) continue;
      if (!existsSync(loc.path)) continue;
      const resolvedLocDir = resolve(loc.path);

      const toRemove = [];
      let dirError = null;
      try {
        for (const name of selectedSkillNames) {
          const entryPath = join(loc.path, name);
          if (dirname(resolve(entryPath)) !== resolvedLocDir) {
            throw badRequest(`非法技能名称: ${name}`);
          }
          const absTarget = readRepoLinkTarget(entryPath);
          if (absTarget) toRemove.push({ name, entryPath, absTarget });
        }
      } catch (err) {
        if (err.status === 400) throw err;
        dirError = err.message;
      }

      if (toRemove.length === 0 && !dirError) continue;

      const removed = [];
      if (!dirError) {
        for (const item of toRemove) {
          try {
            if (!dryRun) rmSync(item.entryPath);
            removed.push(item.name);
            removedLinksForRestore.push({
              locationId: loc.locationIds[0],
              locationPath: loc.path,
              skillName: item.name,
              targetDir: item.absTarget,
            });
          } catch (err) {
            dirError = err.message;
            break;
          }
        }
      }

      const selTarget = selectedByKey.get(loc.key);
      const readers = projectReaders(selTarget?.readers ?? resolveLocationReaders(loc.key, home));
      targets.push({
        key: loc.key,
        locationIds: loc.locationIds,
        path: loc.path,
        display: loc.display,
        viaEnv: loc.viaEnv,
        shared: loc.shared,
        outsideSelected: !selectedKeySet.has(loc.key),
        demandedBy: selTarget?.demandedBy ?? [],
        readers,
        created: [],
        repaired: [],
        kept: [],
        skippedConflict: [],
        removed,
        ok: !dirError,
        error: dirError,
      });
    }

    return {
      verb,
      dryRun,
      skills: selectedSkillNames,
      targets,
      duplicateRisks: [],
      cliEquivalent: computeCliEquivalent({
        verb,
        agents,
        skills: selectedSkillNames,
        set,
        hasOnlyKeys: Boolean(onlyKeySet),
      }),
      _restoreLinks: removedLinksForRestore,
    };
  }

  if (!Array.isArray(agents) || agents.length === 0) {
    throw badRequest("agents 必须是非空数组");
  }
  const derivedTargets = deriveWriteTargets(agents, home);
  const selectedSet = new Set(selectedSkillNames);

  const targets = [];
  for (const t of derivedTargets) {
    if (onlyKeySet && !onlyKeySet.has(t.key)) continue;
    const created = [];
    const repaired = [];
    const kept = [];
    const skippedConflict = [];
    const removed = [];
    let ok = true;
    let error = null;

    try {
      if (!dryRun) mkdirSync(t.path, { recursive: true });
      for (const name of selectedSkillNames) {
        const skill = repoSkillByName.get(name);
        if (!skill) continue;
        const entryPath = join(t.path, name);
        let lst = null;
        try {
          lst = lstatSync(entryPath);
        } catch {
          lst = null;
        }

        if (!lst) {
          if (!dryRun) createDirLink(skill.dir, entryPath);
          created.push(name);
        } else if (lst.isSymbolicLink()) {
          const absTarget = readResolvedLinkTarget(entryPath);
          if (normalizePathForCompare(absTarget) === skill.normDir) {
            kept.push(name);
          } else if (!existsSync(absTarget) || isPathUnderRepoSources(absTarget, repoSources)) {
            if (!dryRun) {
              rmSync(entryPath);
              createDirLink(skill.dir, entryPath);
            }
            repaired.push(name);
          } else {
            skippedConflict.push(name);
          }
        } else {
          skippedConflict.push(name);
        }
      }

      if (verb === "sync-set" && existsSync(t.path)) {
        for (const entry of readdirSync(t.path, { withFileTypes: true })) {
          if (selectedSet.has(entry.name) || isHostMetadata(entry.name)) continue;
          const entryPath = join(t.path, entry.name);
          if (readRepoLinkTarget(entryPath)) {
            if (!dryRun) rmSync(entryPath);
            removed.push(entry.name);
          }
        }
      }
    } catch (err) {
      ok = false;
      error = err.message;
    }

    targets.push({
      key: t.key,
      locationIds: t.locationIds,
      path: t.path,
      display: t.display,
      viaEnv: t.viaEnv,
      shared: t.shared,
      outsideSelected: false,
      demandedBy: t.demandedBy,
      readers: projectReaders(t.readers),
      created,
      repaired,
      kept,
      skippedConflict,
      removed,
      ok,
      error,
    });
  }

  return {
    verb,
    set: verb === "sync-set" ? set : null,
    dryRun,
    skills: selectedSkillNames,
    targets,
    duplicateRisks: detectDuplicateReadRisks(derivedTargets, agents, home).map((r) => ({
      agentId: r.agentId,
      locationIds: r.locationIds,
    })),
    cliEquivalent: computeCliEquivalent({
      verb,
      agents,
      skills: selectedSkillNames,
      set,
      hasOnlyKeys: Boolean(onlyKeySet),
    }),
  };
}
