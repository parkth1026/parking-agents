/**
 * CLI 与 GUI 服务端共享的策展加载、三层元数据质量门与按 Agent 路由安装/卸载核心（零外部依赖）。
 * 与 scripts/skill-links.mjs 保持独立，确保 upstream-sync 的 generatorHash 零漂移。
 */

import { isDeepStrictEqual } from "node:util";
import { copyBatch } from "./skill-install-batch.mjs";
import { resolveSkillDir } from "./skill-install-copy.mjs";
import {
  existsSync,
  lstatSync,
  readFileSync,
  readlinkSync,
  statSync,
} from "node:fs";
import { basename, dirname, extname, isAbsolute, join, normalize, relative, resolve, sep } from "node:path";
import {
  SETS,
  declaredName,
  discoverSkills,
  repoRoot,
  repoSources,
} from "./skill-links.mjs";
import { discoverTier1RepoSpecs, resolveTier1RepoSkills } from "./skill-tier1-fetch.mjs";
import {
  deriveWriteTargets,
  detectDuplicateReadRisks,
  displayHomePath,
  findAgent,
  normalizeLocationKey,
  recordCliLocator,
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

export function effectiveRepoRoot(explicitRepoRoot = null) {
  if (explicitRepoRoot) return resolve(explicitRepoRoot);
  const envRoot = process.env.PARKING_AGENTS_REPO_ROOT?.trim();
  if (envRoot) return resolve(envRoot);
  return repoRoot;
}

/**
 * Merge physical in-tree skills (`<repoRoot>/skills`) with locked Tier-1 / zero-mod skills
 * (`config/upstream-skills.json` + `config/upstream-skills.lock.json` or `config/tier1-sources.json`)
 * whose physical `skills/third-party/...` directory is absent on disk (#263).
 */
export function discoverAvailableRepoSkills({
  repoRoot: explicitRepoRoot = null,
  home = userHome(),
  allowUnreachable = true,
  onlyNames = null,
} = {}) {
  const wsRoot = effectiveRepoRoot(explicitRepoRoot);
  const inTree = discoverSkills(join(wsRoot, "skills"));
  const seen = new Set(inTree.map((s) => s.name));
  const tier1 = resolveTier1RepoSkills({
    repoRoot: wsRoot,
    home,
    allowUnreachable,
    onlyNames,
  }).filter((s) => !seen.has(s.name));
  return [...inTree, ...tier1];
}

export function listAvailableRepoSkillMeta({ repoRoot: explicitRepoRoot = null } = {}) {
  const wsRoot = effectiveRepoRoot(explicitRepoRoot);
  const inTree = discoverSkills(join(wsRoot, "skills"));
  const seen = new Set(inTree.map((s) => s.name));
  const tier1Specs = discoverTier1RepoSpecs({ repoRoot: wsRoot })
    .filter((s) => !seen.has(s.name))
    .map((s) => ({ name: s.name, category: s.category ?? "third-party", tier: 1 }));
  return [...inTree, ...tier1Specs];
}

export function toResolvedRepoSkill(entry, { repoRoot: explicitRepoRoot = null } = {}) {
  if (!entry) return null;
  if (entry._resolvedSkill) return entry._resolvedSkill;
  if (entry.delegated || entry.sourceError || (typeof entry.source === "string" && Number.isInteger(entry.tier))) {
    return entry;
  }
  return resolveSkillDir(entry.dir, { name: entry.name, root: effectiveRepoRoot(explicitRepoRoot) });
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

export function loadCatalog({ repoRoot: explicitRepoRoot = null } = {}) {
  const wsRoot = effectiveRepoRoot(explicitRepoRoot);
  const catalogPath = join(wsRoot, "config", "catalog.json");
  if (!existsSync(catalogPath)) {
    return {
      suites: [],
      categories: [],
      recommended: { suiteIds: [], singleNames: [], skills: [] },
      delegated: [],
      presets: [],
      overrides: {},
    };
  }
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
    delegated: Array.isArray(raw.delegated) ? raw.delegated : [],
    presets: Array.isArray(raw.presets) ? raw.presets : [],
    overrides: raw.overrides ?? {},
  };
}

export function resolveDelegatedSkills(home = userHome(), rawDelegated = loadCatalog().delegated) {
  const list = Array.isArray(rawDelegated) ? rawDelegated : [];
  return list.map((d) => {
    const probes = Array.isArray(d.probePaths) ? d.probePaths : [];
    let matchedPath = null;
    for (const segments of probes) {
      if (!Array.isArray(segments) || segments.length === 0) continue;
      const candidate = join(home, ...segments);
      if (existsSync(candidate)) {
        matchedPath = candidate;
        break;
      }
    }
    return {
      id: d.id,
      name: d.name,
      title: d.title ?? d.name,
      origin: d.origin ?? "",
      url: d.url ?? "",
      manager: d.manager ?? d.id,
      probePaths: probes,
      installHint: d.installHint ?? "",
      blurb: d.blurb ?? "",
      state: "delegated",
      detected: Boolean(matchedPath),
      detectedDisplay: matchedPath ? displayHomePath(matchedPath, home) : null,
    };
  });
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

export function buildEnrichedCatalogAndSkills({ home = userHome(), repoRoot: explicitRepoRoot = null } = {}) {
  const wsRoot = effectiveRepoRoot(explicitRepoRoot);
  const rawCatalog = loadCatalog({ repoRoot: wsRoot });
  const catalog = {
    ...rawCatalog,
    delegated: resolveDelegatedSkills(home, rawCatalog.delegated),
  };
  const suiteBySkill = new Map();
  for (const suite of catalog.suites) {
    for (const name of suite.skills) suiteBySkill.set(name, suite);
  }
  const categoryBySkill = new Map();
  for (const cat of catalog.categories) {
    for (const name of cat.skills) categoryBySkill.set(name, cat);
  }
  const recommendedSet = new Set(catalog.recommended.skills);

  const skills = discoverAvailableRepoSkills({ repoRoot: wsRoot, home, allowUnreachable: true }).map((skill) => {
    const isTier1 = skill.tier === 1;
    const relSource =
      isTier1 && typeof skill.source === "string" && skill.source.startsWith("parking-agents:")
        ? skill.source.slice("parking-agents:".length)
        : relative(wsRoot, skill.dir).replace(/\\/g, "/");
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
      ...(isTier1 ? { _resolvedSkill: skill } : {}),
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

export function executeRoutedSkillPlan({
  verb = "install",
  agents = [],
  skills = null,
  set = "default",
  dryRun = false,
  onlyKeys = null,
  previews,
  home = userHome(),
  repoRoot: explicitRepoRoot = null,
} = {}) {
  const wsRoot = effectiveRepoRoot(explicitRepoRoot);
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

  const allMeta = listAvailableRepoSkillMeta({ repoRoot: wsRoot });
  const availableNameSet = new Set(allMeta.map((s) => s.name));

  let selectedSkillNames = [];
  if (verb === "sync-set") {
    if (!(set in SETS)) {
      throw badRequest(`未知套档: ${set}`);
    }
    selectedSkillNames = filterSkillsBySet(allMeta, set)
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
      const delegatedByName = new Map(loadCatalog({ repoRoot: wsRoot }).delegated.map((d) => [d.name, d]));
      const delegatedHits = selectedSkillNames.map((n) => delegatedByName.get(n)).filter(Boolean);
      if (delegatedHits.length > 0) {
        throw badRequest(
          `外部委托分发技能不支持通过本安装器写入: ${delegatedHits
            .map((d) => `${d.name}（${d.installHint || "由上游自有安装器管理"}）`)
            .join("；")}`,
        );
      }
      const unknown = selectedSkillNames.filter((n) => !availableNameSet.has(n));
      if (unknown.length > 0) {
        throw badRequest(`未知技能: ${unknown.join(", ")}`);
      }
    }
  }

  const allRepoSkills = discoverAvailableRepoSkills({
    repoRoot: wsRoot,
    home,
    allowUnreachable: true,
    onlyNames: selectedSkillNames,
  });

  const onlyKeySet = Array.isArray(onlyKeys) && onlyKeys.length > 0
    ? new Set(onlyKeys.map((k) => normalizeLocationKey(k)))
    : null;

  if (verb !== "uninstall" && !agents?.length) throw badRequest("agents 必须是非空数组");
  if (onlyKeys != null && (!Array.isArray(onlyKeys) || !onlyKeys.length || onlyKeys.some(k => typeof k !== "string")))
    throw badRequest("onlyKeys 必须包含所选目录");
  const derived = agents?.length ? deriveWriteTargets(agents, home) : [];
  const byKey = new Map(derived.map(t => [t.key, t]));
  const locations = verb === "uninstall" ? resolveAllUniqueLocations(home) : derived;
  if (!dryRun && previews !== undefined && verb !== "uninstall") {
    const current = executeRoutedSkillPlan({ verb, agents, skills, set, onlyKeys, dryRun: true, home, repoRoot: wsRoot });
    if (!isDeepStrictEqual(current.previews, previews)) {
      throw Object.assign(new Error("预览已变化，请重新预览"), { status: 409, code: "preview_changed" });
    }
  }
  const targets = [], restore = [], cache = new Map();
  for (const t of locations) {
    if (onlyKeySet && !onlyKeySet.has(t.key)) continue;
    if (verb === "uninstall" && !existsSync(t.path)) continue;
    const demand = byKey.get(t.key);
    const { restore: items, ...rows } = copyBatch({
      all: allRepoSkills, target: t.path, selected: selectedSkillNames, verb, dryRun, cache,
      root: wsRoot,
      sweepRetired: verb === "sync-set",
      expected: !dryRun && previews !== undefined ? previews?.[t.key] ?? {} : undefined,
    });
    if (verb === "uninstall" && !rows.removed.length && !rows.failures.length && !rows.skipped.length) continue;
    restore.push(...items.map(item => ({ ...item, locationId: t.locationIds[0] })));
    targets.push({
      key: t.key, locationIds: t.locationIds, path: t.path, display: t.display, viaEnv: t.viaEnv,
      shared: t.shared, outsideSelected: !demand, demandedBy: demand?.demandedBy ?? [],
      readers: projectReaders(demand?.readers ?? resolveLocationReaders(t.key, home)),
      ...rows, ok: !rows.failures.length, error: rows.failures.join(", ") || null,
    });
  }
  if (!dryRun && targets.every((t) => t.ok)) {
    recordCliLocator({ repoRoot: wsRoot, home });
  }
  return {
    verb, set: verb === "sync-set" ? set : null, dryRun, skills: selectedSkillNames, targets,
    previews: Object.fromEntries(targets.map(t => [t.key, t.previews])),
    duplicateRisks: verb === "uninstall" ? [] : detectDuplicateReadRisks(derived, agents, home)
      .map(({ agentId, locationIds }) => ({ agentId, locationIds })),
    cliEquivalent: computeCliEquivalent({ verb, agents, skills: selectedSkillNames, set, hasOnlyKeys: Boolean(onlyKeySet) }),
    _restoreCopies: restore,
  };
}
