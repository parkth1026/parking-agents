#!/usr/bin/env node
/**
 * Named Presets Engine (#273 AC-1):
 *   - Built-in curated presets from `config/catalog.json` (`builtin: true`)
 *   - User custom presets persisted atomically in `<home>/.parking-agents/presets.json` (`builtin: false`)
 *   - Deduplicated target application (`applyPreset`) supporting both built-in repo skills and
 *     registered user-space external sources (`<home>/.parking-agents/sources.json`).
 *
 * Pure Node built-in modules only — zero external dependencies.
 */

import { randomBytes } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  recordCliLocator,
  resolveAllUniqueLocations,
  resolveLocationInfo,
  userHome,
} from "./agent-registry.mjs";
import {
  computeOperationPreviewDigest,
  computeTargetSlotDigest,
  externalLibraryRoot,
  loadExternalSourcesRegistry,
  resolveExternalWriteTargets,
  resolveVerifiedExternalSkillCommit,
} from "./skill-external-sources.mjs";
import {
  describeTopology, detachFanoutLinks, installBatch, pinReaders, projectRowSet, recordChanges, removeOwnedLink, resolveTopology, skipRow, summarizeTargets,
  withSharedEntry,
} from "./skill-install-batch.mjs";
import { DEFAULT_INSTALL_MODE, INSTALL_MODES, assertInstallMode, detectInstallMode, inspectManagedLink } from "./skill-install-mode.mjs";
import { inspect, readReceipt, scanTree, uninstallSkill } from "./skill-install-copy.mjs";
import { fileId, samePhysicalPath, slotId } from "./skill-paths.mjs";
import { discoverSkills, repoRoot as defaultRepoRoot } from "./skill-links.mjs";
import {
  discoverAvailableRepoSkills,
  effectiveRepoRoot,
  isHostMetadata,
  isValidSkillEntryName,
  listAvailableRepoSkillMeta,
  toResolvedRepoSkill,
} from "./skill-routing.mjs";
import { materializeTier1Skill, resolveTier1CacheRoot } from "./skill-tier1-fetch.mjs";

const SLUG_RE = /^[a-z0-9][a-z0-9._-]*$/i;
const WIN_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

const randomToken = () => `${process.pid}-${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`;

function presetError(status, message, code) {
  return Object.assign(new Error(message), { status, code });
}

function writeJsonAtomic(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${randomToken()}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  renameSync(tmpPath, filePath);
}

export function isSafePresetSlug(id) {
  return (
    typeof id === "string" &&
    id.length > 0 &&
    id === id.trim() &&
    SLUG_RE.test(id) &&
    !id.endsWith(".") &&
    !WIN_RESERVED_RE.test(id)
  );
}

export function isSafeSkillSlug(name) {
  return (
    typeof name === "string" &&
    isValidSkillEntryName(name) &&
    !isHostMetadata(name) &&
    SLUG_RE.test(name) &&
    !name.endsWith(".") &&
    !WIN_RESERVED_RE.test(name)
  );
}

export function customPresetsPath(home = userHome()) {
  return join(resolve(home), ".parking-agents", "presets.json");
}

function readCatalogForRepo(repoRoot = defaultRepoRoot) {
  const catalogPath = join(resolve(repoRoot), "config", "catalog.json");
  if (!existsSync(catalogPath)) {
    return { presets: [], delegated: [] };
  }
  const raw = JSON.parse(readFileSync(catalogPath, "utf8"));
  return {
    presets: Array.isArray(raw.presets) ? raw.presets : [],
    delegated: Array.isArray(raw.delegated) ? raw.delegated : [],
  };
}

export function loadBuiltInPresets({ repoRoot = defaultRepoRoot } = {}) {
  const { presets } = readCatalogForRepo(repoRoot);
  return presets.map((p) => {
    const skills = Array.isArray(p.skills)
      ? [...new Set(p.skills.map((s) => String(s).trim()).filter(Boolean))]
      : [];
    return {
      id: String(p.id ?? "").trim(),
      title: String(p.title ?? p.id ?? "").trim(),
      blurb: String(p.blurb ?? "").trim(),
      skills,
      builtin: true,
    };
  });
}

export function loadCustomPresetsStore({ home = userHome() } = {}) {
  const filePath = customPresetsPath(home);
  if (!existsSync(filePath)) {
    return { schemaVersion: 1, presets: [] };
  }
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8"));
    if (parsed?.schemaVersion === 1 && Array.isArray(parsed.presets)) {
      return parsed;
    }
  } catch {
    // Fallback to empty store if corrupt
  }
  return { schemaVersion: 1, presets: [] };
}

export function saveCustomPresetsStore(store, { home = userHome() } = {}) {
  writeJsonAtomic(customPresetsPath(home), {
    schemaVersion: 1,
    presets: Array.isArray(store?.presets) ? store.presets : [],
  });
}

function collectKnownSkillUniverse({ home = userHome(), repoRoot = defaultRepoRoot } = {}) {
  const wsRoot = effectiveRepoRoot(repoRoot === defaultRepoRoot ? null : repoRoot);
  const repoSkills = listAvailableRepoSkillMeta({ repoRoot: wsRoot });
  const repoSet = new Set(repoSkills.map((s) => s.name));
  const { delegated } = readCatalogForRepo(wsRoot);
  const delegatedByName = new Map(delegated.map((d) => [d.name, d]));

  const extReg = loadExternalSourcesRegistry({ home });
  const extSet = new Set();
  for (const src of extReg.sources) {
    for (const sk of src.skills ?? []) {
      if (sk?.name) extSet.add(sk.name);
    }
  }

  const installedSet = new Set();
  const sharedPath = resolveLocationInfo("shared", home).path;
  for (const loc of resolveAllUniqueLocations(home)) {
    if (!existsSync(loc.path)) continue;
    let entries;
    try {
      entries = readdirSync(loc.path, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (isHostMetadata(entry.name)) continue;
      const dir = join(loc.path, entry.name);
      const lst = lstatSync(dir, { throwIfNoEntry: false });
      if (lst?.isSymbolicLink()) {
        if (inspectManagedLink({ targetRoot: loc.path, name: entry.name, repoRoot: wsRoot, sharedPath }).healthy) installedSet.add(entry.name);
        continue;
      }
      if (!lst?.isDirectory()) continue;
      if (readReceipt(dir, loc.path, entry.name)) {
        installedSet.add(entry.name);
      }
    }
  }

  return { repoSkills, repoSet, delegatedByName, extReg, extSet, installedSet };
}

function enrichPresetRecord(preset, universe) {
  const skills = Array.isArray(preset.skills) ? preset.skills : [];
  const availableSkills = [];
  const missingSkills = [];
  for (const name of skills) {
    if (universe.repoSet.has(name) || universe.extSet.has(name) || universe.installedSet.has(name)) {
      availableSkills.push(name);
    } else {
      missingSkills.push(name);
    }
  }
  return {
    id: preset.id,
    title: preset.title,
    blurb: preset.blurb ?? "",
    skills,
    skillCount: skills.length,
    builtin: Boolean(preset.builtin),
    availableSkills,
    missingSkills,
    ...(INSTALL_MODES.includes(preset.installMode) ? { installMode: preset.installMode } : {}),
    ...(preset.createdAt ? { createdAt: preset.createdAt } : {}),
    ...(preset.updatedAt ? { updatedAt: preset.updatedAt } : {}),
  };
}

export function listPresets({ home = userHome(), repoRoot = defaultRepoRoot } = {}) {
  const universe = collectKnownSkillUniverse({ home, repoRoot });
  const builtIns = loadBuiltInPresets({ repoRoot }).map((p) => enrichPresetRecord(p, universe));
  const builtInIdsLower = new Set(builtIns.map((p) => p.id.toLowerCase()));
  const store = loadCustomPresetsStore({ home });
  const customs = store.presets
    .filter((p) => p && typeof p.id === "string" && !builtInIdsLower.has(p.id.toLowerCase()))
    .map((p) =>
      enrichPresetRecord(
        {
          id: p.id,
          title: p.title ?? p.id,
          blurb: p.blurb ?? "",
          skills: Array.isArray(p.skills) ? p.skills : [],
          builtin: false,
          installMode: p.installMode,
          createdAt: p.createdAt,
          updatedAt: p.updatedAt,
        },
        universe,
      ),
    );
  return [...builtIns, ...customs];
}

/** How this machine stores the repo skills among `names` now: "link" | "copy" | "mixed" | null. */
export function installedMode({ names, home = userHome(), repoRoot = defaultRepoRoot }) {
  const wanted = new Set(names);
  return detectInstallMode({
    skills: discoverSkills(join(repoRoot, "skills")).filter((s) => wanted.has(s.name)),
    roots: resolveAllUniqueLocations(home).map((loc) => loc.path).filter((path) => existsSync(path)),
    repoRoot,
    sharedPath: resolveLocationInfo("shared", home).path,
  });
}

/**
 * `installMode` is what applying the preset without an explicit mode will use. Left out, it keeps the
 * saved value, else the mode these skills are installed in now; a mixed or empty machine saves none.
 */
export function saveCustomPreset({
  id,
  title,
  blurb = "",
  skills,
  installMode = null,
  home = userHome(),
  repoRoot = defaultRepoRoot,
  allowUnresolved = false,
} = {}) {
  const rawId = typeof id === "string" ? id : String(id ?? "");
  if (!isSafePresetSlug(rawId)) {
    throw presetError(
      400,
      `非法预设 ID '${rawId}'（仅允许字母、数字、点、下划线与连字符，且须以字母或数字开头）`,
      "bad_request",
    );
  }

  const builtIns = loadBuiltInPresets({ repoRoot });
  if (builtIns.some((b) => b.id.toLowerCase() === rawId.toLowerCase())) {
    throw presetError(400, `内置预设 '${rawId}' 不允许被覆盖或修改`, "bad_request");
  }

  const cleanTitle = typeof title === "string" ? title.trim() : "";
  if (!cleanTitle) {
    throw presetError(400, "预设标题 title 不能为空", "bad_request");
  }
  const cleanBlurb = typeof blurb === "string" ? blurb.trim() : "";
  if (installMode != null) assertInstallMode(installMode);

  if (!Array.isArray(skills) || skills.length === 0) {
    throw presetError(400, "预设技能列表 skills 必须是非空数组", "bad_request");
  }

  const universe = collectKnownSkillUniverse({ home, repoRoot });
  const dedupedSkills = [];
  const seen = new Set();
  for (const item of skills) {
    if (typeof item !== "string" || !isSafeSkillSlug(item)) {
      throw presetError(400, `预设包含非法技能名称: ${String(item)}`, "bad_request");
    }
    if (universe.delegatedByName.has(item)) {
      const d = universe.delegatedByName.get(item);
      throw presetError(
        400,
        `外部委托分发技能不支持写入预设安装: ${d.name}（${d.installHint || "由上游自有安装器管理"}）`,
        "bad_request",
      );
    }
    if (!seen.has(item)) {
      seen.add(item);
      dedupedSkills.push(item);
    }
  }

  if (!allowUnresolved) {
    const unknown = dedupedSkills.filter(
      (n) => !universe.repoSet.has(n) && !universe.extSet.has(n) && !universe.installedSet.has(n),
    );
    if (unknown.length > 0) {
      throw presetError(400, `预设包含未知技能: ${unknown.join(", ")}`, "bad_request");
    }
  }

  const now = new Date().toISOString();
  const store = loadCustomPresetsStore({ home });
  const existingIdx = store.presets.findIndex((p) => p?.id?.toLowerCase() === rawId.toLowerCase());
  const prev = existingIdx >= 0 ? store.presets[existingIdx] : null;

  const mode = installMode ?? prev?.installMode ??
    installedMode({ names: dedupedSkills, home, repoRoot: effectiveRepoRoot(repoRoot === defaultRepoRoot ? null : repoRoot) });
  const record = {
    id: prev?.id ?? rawId,
    title: cleanTitle,
    blurb: cleanBlurb,
    skills: dedupedSkills,
    ...(INSTALL_MODES.includes(mode) ? { installMode: mode } : {}),
    createdAt: prev?.createdAt ?? now,
    updatedAt: now,
  };

  if (existingIdx >= 0) store.presets[existingIdx] = record;
  else store.presets.push(record);
  saveCustomPresetsStore(store, { home });

  return enrichPresetRecord({ ...record, builtin: false }, universe);
}

export function deleteCustomPreset({ id, home = userHome(), repoRoot = defaultRepoRoot } = {}) {
  const cleanId = typeof id === "string" ? id.trim() : "";
  if (!cleanId) {
    throw presetError(400, "缺少预设 ID", "bad_request");
  }

  const builtIns = loadBuiltInPresets({ repoRoot });
  if (builtIns.some((b) => b.id.toLowerCase() === cleanId.toLowerCase())) {
    throw presetError(400, `内置预设 '${cleanId}' 不允许删除`, "bad_request");
  }

  const store = loadCustomPresetsStore({ home });
  const idx = store.presets.findIndex((p) => p?.id === cleanId);
  if (idx === -1) {
    throw presetError(404, `未找到自定义预设: ${cleanId}`, "not_found");
  }

  const [removed] = store.presets.splice(idx, 1);
  saveCustomPresetsStore(store, { home });
  return {
    ok: true,
    deletedId: removed.id,
    preset: { ...removed, builtin: false },
  };
}

function materializeRegisteredExternalSkill({ record, sk, home, dryRun, tempCacheRoot }) {
  const extSourceTag = `external:${record.id}/${sk.name}`;
  if (record.kind === "git") {
    const realCacheRoot = resolveTier1CacheRoot({ home });
    const cacheRootToUse = dryRun && !existsSync(realCacheRoot) ? tempCacheRoot : realCacheRoot;
    const verifiedCommit = resolveVerifiedExternalSkillCommit(record, sk, {
      home,
      cacheRoot: cacheRootToUse,
      allowFetch: true,
    });
    if (!verifiedCommit) {
      throw new Error(
        `SHA-256 mismatch for external skill '${sk.name}': no candidate commit matches locked artifact ${sk.artifact}`,
      );
    }
    return materializeTier1Skill(
      {
        name: sk.name,
        sourceId: record.id,
        source: extSourceTag,
        url: record.url,
        commit: verifiedCommit,
        subdir: sk.subdir ?? ".",
        files: sk.files ?? null,
        artifact: sk.artifact ?? null,
        allowUnlocked: !sk.files && !sk.artifact,
      },
      { cacheRoot: cacheRootToUse, home },
    );
  }

  const snapDir = join(externalLibraryRoot(home), record.id, sk.name);
  if (!existsSync(snapDir)) {
    throw presetError(
      400,
      `外部本地技能源 '${record.label}' 的缓存副本已缺失: ${sk.name}`,
      "bad_request",
    );
  }
  const scanned = scanTree(snapDir, { strict: true });
  const fileMap = Object.fromEntries(scanned.files.map((f) => [f.path, f.sha256]));
  return {
    name: sk.name,
    tier: 1,
    source: extSourceTag,
    sourceRef: scanned.artifact,
    upstreamHash: scanned.artifact,
    rulesHash: null,
    dir: snapDir,
    manifest: scanned.files.map((f) => f.path),
    expectedFiles: fileMap,
    expectedArtifact: scanned.artifact,
  };
}

export function applyPreset({
  id,
  agents = null,
  target = null,
  projectDir = null,
  sync = false,
  fillMissing = false,
  installMode: requestedMode = null,
  dryRun = false,
  expectedPreview = null,
  home = userHome(),
  cwd = process.cwd(),
  repoRoot = defaultRepoRoot,
  platform = process.platform,
} = {}) {
  const cleanId = typeof id === "string" ? id.trim() : "";
  if (!cleanId) {
    throw presetError(400, "缺少预设 ID", "bad_request");
  }
  if (requestedMode != null) assertInstallMode(requestedMode);
  if (typeof fillMissing !== "boolean" || (sync && fillMissing)) {
    throw presetError(400, "补齐与整组同步不能同时使用", "bad_request");
  }
  if (typeof sync !== "boolean") {
    throw presetError(400, "sync 必须是布尔值", "bad_request");
  }
  if (typeof dryRun !== "boolean") {
    throw presetError(400, "dryRun 必须是布尔值", "bad_request");
  }

  const wsRoot = effectiveRepoRoot(repoRoot === defaultRepoRoot ? null : repoRoot);
  const allPresets = listPresets({ home, repoRoot: wsRoot });
  const preset = allPresets.find((p) => p.id === cleanId);
  if (!preset) {
    throw presetError(404, `未找到预设: ${cleanId}`, "not_found");
  }
  const installMode = requestedMode ?? preset.installMode ?? DEFAULT_INSTALL_MODE;

  const targetScope = resolveExternalWriteTargets({ agents, target, projectDir, home, cwd });
  const allRepoMeta = listAvailableRepoSkillMeta({ repoRoot: wsRoot });
  const repoMetaSet = new Set(allRepoMeta.map((s) => s.name));
  const extReg = loadExternalSourcesRegistry({ home });
  const extByName = new Map();
  for (const record of extReg.sources) {
    for (const sk of record.skills ?? []) {
      if (sk?.name && !extByName.has(sk.name)) {
        extByName.set(sk.name, { record, sk });
      }
    }
  }

  const missing = preset.skills.filter((n) => !repoMetaSet.has(n) && !extByName.has(n));
  if (missing.length > 0) {
    throw presetError(
      400,
      `预设 '${preset.id}' 包含未安装或未登记的外部技能: ${missing.join(", ")}`,
      "bad_request",
    );
  }

  const selectedBuiltinNames = preset.skills.filter((n) => repoMetaSet.has(n));
  const allRepoSkills = discoverAvailableRepoSkills({
    repoRoot: wsRoot,
    home,
    allowUnreachable: true,
    onlyNames: sync ? null : selectedBuiltinNames,
  });
  const repoByName = new Map(allRepoSkills.map((s) => [s.name, s]));

  const tempWorkRoot = dryRun ? mkdtempSync(join(tmpdir(), "pskills-preset-dry-")) : null;
  try {
    const resolvedExternalSkills = [];
    const selectedRepoEntries = [];

    for (const skillName of preset.skills) {
      if (repoByName.has(skillName)) {
        selectedRepoEntries.push(repoByName.get(skillName));
      } else {
        const { record, sk } = extByName.get(skillName);
        resolvedExternalSkills.push(
          materializeRegisteredExternalSkill({
            record,
            sk,
            home,
            dryRun,
            tempCacheRoot: tempWorkRoot ? join(tempWorkRoot, "tier1-cache") : undefined,
          }),
        );
      }
    }

    const externalSelectedSet = new Set(resolvedExternalSkills.map((s) => s.name));
    const batchAll = sync
      ? [...allRepoSkills.filter((s) => !externalSelectedSet.has(s.name)), ...resolvedExternalSkills]
      : [...selectedRepoEntries, ...resolvedExternalSkills];

    const presetNameSet = new Set(preset.skills);
    const cache = new Map();

    // Compute deterministic preview digest BEFORE any target mutation
    const probeTarget = targetScope.targets[0]?.path ?? join(wsRoot, ".preview-probe");
    const repoDigests = selectedRepoEntries
      .map((entry) => {
        const resolved = toResolvedRepoSkill(entry, { repoRoot: wsRoot });
        const st = inspect(probeTarget, entry.name, resolved, cache, { root: wsRoot });
        return [entry.name, resolved.source, st.publication?.artifact ?? st.publication?.error ?? null];
      })
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    const extDigests = resolvedExternalSkills
      .map((ext) => [ext.name, ext.source, ext.sourceRef, ext.expectedArtifact])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    const batch = {
      installMode, targets: targetScope.targets, all: batchAll, selected: preset.skills, root: wsRoot, home, fillMissing,
    };
    const { topology } = resolveTopology(batch);
    const sharedPath = resolveLocationInfo("shared", home).path;
    // What the confirmation saw; the writes and the sweep must still find these directories and reader slots.
    const pins = new Map(topology.targets.map((t) => [t.path, { id: fileId(t.path) }]));
    const readerPins = new Map();
    const targetDigests = [...topology.targets]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((loc) => {
        const slotNames = new Set(preset.skills);
        if (sync && !loc.implicit && existsSync(loc.path)) {
          for (const e of readdirSync(loc.path)) {
            if (!isHostMetadata(e)) slotNames.add(e);
          }
        }
        // Hosts outside the scope that read the shared entry change with it, so they are part of the confirmation.
        const readers = samePhysicalPath(loc.path, sharedPath) ? (n) => pinReaders(readerPins, { name: n, home }) : () => [];
        return [loc.key, [...slotNames].sort().map((n) => [computeTargetSlotDigest(loc.path, n), readers(n)])];
      });
    const preview = computeOperationPreviewDigest([
      "preset-apply",
      preset.id,
      sync,
      fillMissing,
      describeTopology(topology),
      repoDigests,
      extDigests,
      targetDigests,
    ]);

    if (expectedPreview !== null && expectedPreview !== undefined && preview !== expectedPreview) {
      throw presetError(409, "预览已变化，请重新预检后再确认", "conflict");
    }

    const rowSets = installBatch({
      ...batch, verb: sync ? "sync-set" : "install", confirmed: expectedPreview != null, dryRun, cache, platform, pins,
    });

    // When sync=true, also sweep unmodified standalone external skills outside preset.skills.
    // Hosts linked to the shared copy come first, so the copy never disappears under a live link.
    const released = new Set();
    const sweepOrder = sync ? rowSets.filter((r) => !r.implicit).sort((a, b) => Number(samePhysicalPath(a.path, sharedPath)) - Number(samePhysicalPath(b.path, sharedPath))) : [];
    for (const rows of sweepOrder) {
      if (!existsSync(rows.path)) continue;
      const skip = (name, reason) => skipRow(rows, name, reason);
      for (const entry of readdirSync(rows.path, { withFileTypes: true })) {
        if (isHostMetadata(entry.name) || presetNameSet.has(entry.name)) continue;
        const fullDir = join(rows.path, entry.name);
        const slot = slotId(fullDir, pins.get(rows.path)?.id);
        const lst = lstatSync(fullDir, { throwIfNoEntry: false });
        if (lst?.isSymbolicLink()) {
          const link = inspectManagedLink({ targetRoot: rows.path, name: entry.name, repoRoot: wsRoot, sharedPath });
          if (!link.canonicalSource?.startsWith("external:")) continue;
          if (!dryRun) {
            const row = removeOwnedLink({ targetRoot: rows.path, name: entry.name, link, root: wsRoot, home, slot });
            if (row.action !== "removed") {
              skip(entry.name, row.reasons.join(", "));
              continue;
            }
          }
          released.add(slotId(fullDir));
          rows.removed.push(entry.name);
          continue;
        }
        if (!lst?.isDirectory()) continue;
        const receipt = readReceipt(fullDir, rows.path, entry.name);
        if (!receipt || typeof receipt.source !== "string" || !receipt.source.startsWith("external:")) continue;

        const shared = samePhysicalPath(rows.path, sharedPath);
        const sweepCopy = () => {
          const st = inspect(rows.path, entry.name, null, cache, { root: repoRoot });
          if (!st.allowedActions.includes("uninstall")) return skip(entry.name, st.state);
          if (!recordChanges(rows, st, true, dryRun, expectedPreview != null)) return;
          if (shared) {
            const { materialized, blocked } = detachFanoutLinks({ name: entry.name, home, root: wsRoot, dryRun, released, expected: readerPins.get(entry.name) ?? new Set() });
            rows.materialized.push(...materialized);
            if (blocked) return skip(entry.name, blocked);
          }
          if (!dryRun) {
            const un = uninstallSkill({
              targetRoot: rows.path,
              name: entry.name,
              expectedPreview: st.preview,
              expectedSlot: slot,
              root: repoRoot,
              home,
            });
            if (un.action !== "uninstalled" && un.action !== "absent") return skip(entry.name, un.reasons?.join(", ") || un.action);
          }
          rows.removed.push(entry.name);
        };
        try {
          if (shared) withSharedEntry({ name: entry.name, home, dryRun }, sweepCopy);
          else sweepCopy();
        } catch (err) {
          rows.failures.push(`${entry.name}: ${err.message}`);
        }
      }
    }

    const targetResults = rowSets.map(projectRowSet);
    const anyFailure = rowSets.some((rows) => rows.failures.length > 0 || rows.skippedSource.length > 0);

    if (!dryRun && !anyFailure) {
      recordCliLocator({ repoRoot: wsRoot, home });
    }

    return {
      schemaVersion: 1,
      ok: !anyFailure,
      command: "preset-apply",
      installMode,
      dryRun,
      sync,
      fillMissing,
      preview,
      preset: {
        id: preset.id,
        title: preset.title,
        builtin: preset.builtin,
        skills: preset.skills,
      },
      scope: targetScope.scope,
      agents: targetScope.agents,
      projectDir: targetScope.projectDir,
      skills: preset.skills,
      summary: summarizeTargets(targetResults),
      targets: targetResults,
    };
  } finally {
    if (tempWorkRoot) {
      rmSync(tempWorkRoot, { recursive: true, force: true });
    }
  }
}
