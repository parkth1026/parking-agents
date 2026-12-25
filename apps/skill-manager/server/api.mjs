import {
  STATE_DIR,
  adoptSkill,
  forgetLink,
  inspect,
  inspectForeign,
  installLink,
  installSkill,
  planInstall,
  readReceipt,
  recordedLinks,
  removeLink,
  resolveSkillDir,
  restoreBackupSkill,
  uninstallSkill,
} from "../../../scripts/skill-install-copy.mjs";
import { stalePreviewError } from "../../../scripts/skill-confirmation.mjs";
import { copySlotPreview, indexExternalSourcesByTag, scanCopies } from "./copy-ops.mjs";
import {
  backupRoot,
  loadHistoryRecords,
  publicHistoryView,
  tryAppendHistoryEntry,
  updateHistoryRecords,
} from "./history.mjs";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { SETS, discoverRepoSkills, repoRoot, repoSources } from "../../../scripts/skill-links.mjs";
import { randomToken, withDirLock, writeFileAtomic } from "../../../scripts/skill-fs-primitives.mjs";
import { installBatch, uninstallBatch } from "../../../scripts/skill-install-batch.mjs";
import { removeLocationEntries, verifier } from "../../../scripts/skill-removal.mjs";
import { inspectManagedLink, slotReceipt } from "../../../scripts/skill-install-mode.mjs";
import {
  fileId,
  isSafeDirEntryName,
  isValidManagedSkillName,
  normalizePathForCompare,
  physicalPath,
  resolveStoredLinkTarget,
  slotId,
} from "../../../scripts/skill-paths.mjs";
import {
  AGENTS,
  SHARED_PROMPT_AGENTS,
  SKILL_LOCATIONS,
  buildLocationReadersIndex,
  deriveDefaultAgentIdsFromDetections,
  detectAgent,
  displayHomePath,
  findAgent,
  findPromptAgent,
  findSkillLocation,
  resolveAllUniqueLocations,
  resolveInstructionPath,
  resolveLocationInfo,
  resolveLocationPath,
  userHome,
} from "../../../scripts/agent-registry.mjs";
import {
  addExternalSource,
  listExternalSources,
  loadExternalSourcesRegistry,
  removeExternalSource,
  resolveRegisteredExternalSkill,
  updateExternalSourcesAsync,
} from "../../../scripts/skill-external-sources.mjs";
import {
  applyPreset,
  deleteCustomPreset,
  listPresets,
  saveCustomPreset,
} from "../../../scripts/skill-presets.mjs";
import { exportProfile, importProfile } from "../../../scripts/skill-profile.mjs";
import {
  buildEnrichedCatalogAndSkills,
  discoverAvailableRepoSkills,
  effectiveRepoRoot,
  executeRoutedSkillPlan,
  filterSkillsBySet,
  isHostMetadata,
  loadCatalog,
  resolveSingleSkillIconFile,
  toResolvedRepoSkill,
} from "../../../scripts/skill-routing.mjs";
import { movePathSafe, removeSkillEntries, scanSkillDir, timestamp, uniqueBackupPath } from "./skill-ops.mjs";

const PROMPT_READ_LIMIT = 2 * 1024 * 1024;
const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);

const httpError = (status, message, code, extra = {}) =>
  Object.assign(new Error(message), { status, code, ...extra });

function requirePreview(preview, message) {
  if (!preview || typeof preview !== "string" || !preview.trim()) {
    throw httpError(400, message, "bad_request");
  }
  return preview.trim();
}
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

let cachedSkillDirByName = null;

function detectBufferEncoding(buf) {
  const hasBom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
  return { bom: hasBom, eol: buf.includes("\r\n") ? "CRLF" : "LF" };
}

function hasBufferNonEmptyText(buf, encoding) {
  const slice = encoding.bom ? buf.subarray(3) : buf;
  return slice.toString("utf8").trim().length > 0;
}

function inspectFileStat(path, home = userHome()) {
  const meta = {
    path,
    display: displayHomePath(path, home),
    exists: false,
    hasContent: false,
    isLink: false,
    realpath: null,
    size: null,
    mtime: null,
    sha256: null,
    encoding: { bom: false, eol: "LF" },
  };
  let st = null;
  try {
    const lst = lstatSync(path);
    meta.isLink = lst.isSymbolicLink();
    st = meta.isLink ? statSync(path) : lst;
  } catch (err) {
    if (err.code !== "ENOENT") meta.error = err.message;
    else if (meta.isLink) meta.error = "链接目标不存在";
    return { meta, st: null };
  }
  if (!st.isFile()) {
    return { meta: { ...meta, exists: true, error: "不是普通文件" }, st: null };
  }
  meta.exists = true;
  meta.realpath = realpathSync(path);
  meta.size = st.size;
  meta.mtime = st.mtime.toISOString();
  return { meta, st };
}

function fileMetaWithBuffer(path, home = userHome()) {
  const { meta, st } = inspectFileStat(path, home);
  if (!st) return { meta, raw: null };
  const raw = readFileSync(path);
  meta.sha256 = sha256(raw);
  meta.encoding = detectBufferEncoding(raw);
  meta.hasContent = hasBufferNonEmptyText(raw, meta.encoding);
  return { meta, raw };
}

function fileMeta(path, home = userHome()) {
  return fileMetaWithBuffer(path, home).meta;
}

export function buildSnapshot() {
  const home = userHome();
  const { catalog, skills } = buildEnrichedCatalogAndSkills({ home });
  cachedSkillDirByName = new Map(skills.map((s) => [s.name, s.dir]));

  const metaCache = new Map();
  const repoSkills = skills.map(({ _iconFile: _omitIcon, _declared, _resolvedSkill: _omitResolved, ...rest }) => {
    metaCache.set(normalizePathForCompare(rest.dir), {
      hasSkillMd: true,
      declared: _declared ?? rest.name,
      description: rest.description ?? null,
      expectedName: rest.name,
    });
    return rest;
  });

  const detections = new Map(AGENTS.map((agent) => [agent.id, detectAgent(agent, home)]));
  const detectedIds = AGENTS.filter((a) => detections.get(a.id)?.detected).map((a) => a.id);
  const defaultAgents = deriveDefaultAgentIdsFromDetections(detectedIds);
  const defaultAgentSet = new Set(defaultAgents);

  const cache = new Map();
  const scanByKey = new Map();
  const sharedPath = resolveLocationPath("shared", home);
  const sharedId = fileId(sharedPath);
  const uniqueLocations = resolveAllUniqueLocations(home);
  const readersByKey = buildLocationReadersIndex(home);
  const extRegistry = loadExternalSourcesRegistry({ home });
  const extBySourceTag = indexExternalSourcesByTag(extRegistry);
  let sharedLinkIndex = [];
  let sharedLinkIndexCorrupt = false;
  let sharedLinkIndexError = null;
  if (existsSync(sharedPath)) {
    try {
      sharedLinkIndex = recordedLinks(sharedPath);
    } catch (err) {
      if (err?.code === "corrupt_link_index") {
        sharedLinkIndexCorrupt = true;
        sharedLinkIndexError = err.message;
      } else {
        throw err;
      }
    }
  }
  const activeRepoRoot = effectiveRepoRoot();
  const locations = SKILL_LOCATIONS.map((loc) => {
    const info = resolveLocationInfo(loc, home);
    let scan = scanByKey.get(info.normalizedKey);
    if (!scan) {
      scan = scanSkillDir(info.path, { sources: repoSources, metaCache });
      scan.copies = scan.exists
        ? scanCopies(info.path, scan.entries, skills, cache, {
            home,
            repoRoot: activeRepoRoot,
            sharedPath,
            sharedId,
            uniqueLocations,
            readersByKey,
            extRegistry,
            extBySourceTag,
            sharedLinkIndex,
            linkIndexCorrupt: sharedLinkIndexCorrupt,
            linkIndexError: sharedLinkIndexError,
            onLinkIndexCorrupt: (errMsg) => {
              scan.linkIndexCorrupt = true;
              scan.linkIndexError = errMsg;
            },
          })
        : [];
      scanByKey.set(info.normalizedKey, scan);
    }
    return {
      ...info,
      aliases: loc.aliases ?? [],
      ...scan,
    };
  });

  const agents = AGENTS.map((agent) => {
    const detection = detections.get(agent.id);
    return {
      id: agent.id,
      name: agent.name,
      market: agent.market ?? "intl",
      detected: detection.detected,
      detectReason: detection.reason,
      signal: detection.signal ?? null,
      defaultSelected: defaultAgentSet.has(agent.id),
      optIn: Boolean(agent.optIn),
      writeMode: agent.writeMode,
      ownLocationId: agent.ownLocationId,
      upstreamWrite: agent.upstreamWrite,
      decisionNote: agent.decisionNote ?? null,
      evidenceLevel: agent.evidenceLevel ?? "verified",
      confidence: agent.confidence,
      evidence: agent.evidence ?? [],
      skillLocations: agent.skillLocations,
      reads: agent.reads,
      skillNote: agent.skillNote ?? null,
      promptNote: agent.promptNote ?? null,
      readsSharedAgentsMd: Boolean(agent.readsSharedAgentsMd),
      instructionFiles: agent.instructionFiles.map((file) => ({
        id: file.id,
        label: file.label,
        role: file.role ?? "primary",
        note: file.note ?? null,
        ...fileMeta(resolveInstructionPath(agent, file, home), home),
      })),
    };
  });

  const sharedPrompts = SHARED_PROMPT_AGENTS.map((shared) => ({
    id: shared.id,
    name: shared.name,
    readers: shared.readers ?? [],
    instructionFiles: shared.instructionFiles.map((file) => ({
      id: file.id,
      label: file.label,
      role: file.role ?? "primary",
      note: file.note ?? null,
      ...fileMeta(resolveInstructionPath(shared, file, home), home),
    })),
  }));

  const history = loadHistoryRecords().map(publicHistoryView);
  const externalSources = listExternalSources({ home });
  const presets = listPresets({ home });
  const bRoot = backupRoot();
  return {
    scannedAt: new Date().toISOString(),
    platform: process.platform,
    home,
    backupRoot: bRoot,
    backupDisplay: displayHomePath(bRoot, home),
    backupRootDisplay: displayHomePath(bRoot, home),
    repo: { root: repoRoot, skills: repoSkills },
    catalog,
    presets,
    sets: Object.fromEntries(Object.entries(SETS).map(([k, v]) => [k, { excludes: v }])),
    locations,
    agents,
    sharedPrompts,
    defaultAgents,
    externalSources,
    history,
  };
}

function resolveRepoSkillDir(skillName) {
  if (!cachedSkillDirByName?.has(skillName)) {
    const discovered = discoverAvailableRepoSkills({ home: userHome(), onlyNames: [skillName] });
    if (!cachedSkillDirByName) cachedSkillDirByName = new Map();
    for (const s of discovered) cachedSkillDirByName.set(s.name, s.dir);
  }
  return cachedSkillDirByName.get(skillName) ?? null;
}

export function readSkillIcon(skillName) {
  if (!skillName || typeof skillName !== "string") {
    throw httpError(400, "缺少技能名称参数 name", "bad_request");
  }
  const skillDir = resolveRepoSkillDir(skillName);
  const iconFile = skillDir ? resolveSingleSkillIconFile(skillDir) : null;
  if (!iconFile) {
    throw httpError(404, `技能 ${skillName} 未声明有效图标`, "not_found");
  }
  return {
    mime: iconFile.mime,
    bytes: readFileSync(iconFile.path),
  };
}

export function readSkillDoc(skillName) {
  if (!skillName || typeof skillName !== "string") {
    throw httpError(400, "缺少技能名称参数 name", "bad_request");
  }
  const entry = discoverAvailableRepoSkills({ home: userHome(), onlyNames: [skillName] }).find(
    (s) => s.name === skillName,
  );
  const skillDir = entry?.dir ?? resolveRepoSkillDir(skillName);
  if (!skillDir) {
    throw httpError(404, `未找到技能: ${skillName}`, "not_found");
  }
  const mdPath = join(skillDir, "SKILL.md");
  if (!existsSync(mdPath)) {
    throw httpError(404, `技能 ${skillName} 缺少 SKILL.md`, "not_found");
  }
  const sourcePath =
    entry?.tier === 1 && typeof entry.source === "string" && entry.source.startsWith("parking-agents:")
      ? `${entry.source.slice("parking-agents:".length)}/SKILL.md`
      : relative(effectiveRepoRoot(), mdPath).replace(/\\/g, "/");
  return {
    name: skillName,
    source: sourcePath,
    content: readFileSync(mdPath, "utf8"),
  };
}

function locationById(id) {
  const loc = findSkillLocation(id);
  if (!loc) throw httpError(400, `未知技能目录: ${id}`, "bad_request");
  return loc;
}

export function planAgentSkills(payload = {}) {
  const { _restoreCopies: _omit, ...plan } = executeRoutedSkillPlan({
    ...payload,
    dryRun: true,
    home: userHome(),
  });
  return plan;
}

export function applyAgentSkills(payload = {}) {
  if (payload?.dryRun !== undefined && typeof payload.dryRun !== "boolean") {
    throw httpError(400, "dryRun 必须是布尔值", "bad_request");
  }
  if (payload?.dryRun === true) {
    return { ...planAgentSkills(payload), historyEntry: null };
  }
  const { _restoreCopies, ...result } = executeRoutedSkillPlan({
    ...payload,
    dryRun: false,
    home: userHome(),
  });
  const okTargets = result.targets.filter((t) => t.ok);
  const badTargets = result.targets.filter((t) => !t.ok);

  let historyEntry = null;
  let historyWarning = null;
  if (result.verb === "uninstall") {
    const removedCount = result.targets.reduce((acc, t) => acc + t.removed.length, 0);
    const materializedCount = result.targets.reduce((acc, t) => acc + (t.materialized?.length ?? 0), 0);
    const skippedCount = result.targets.reduce((acc, t) => acc + (t.skipped?.length ?? 0), 0);
    const restorableCount = Array.isArray(_restoreCopies) ? _restoreCopies.length : 0;
    if (removedCount > 0 || materializedCount > 0) {
      const retiredRemoved = Math.max(0, removedCount - restorableCount);
      const retiredNote =
        retiredRemoved > 0
          ? restorableCount > 0
            ? `（可恢复 ${restorableCount} 个现役副本；另 ${retiredRemoved} 个已退役副本仓库无源不可恢复）`
            : `（已退役副本仓库无源，不可从历史一键重装）`
          : "";
      const materializedNote = materializedCount > 0 ? `，另将 ${materializedCount} 处关联宿主转为独立安装` : "";
      const issueNotes = [
        ...(skippedCount > 0 ? [`${skippedCount} 项跳过或受保护`] : []),
        ...(badTargets.length > 0 ? [`${badTargets.length} 位置失败`] : []),
      ];
      const issueSuffix = issueNotes.length > 0 ? `（${issueNotes.join("，")}）` : "";
      const summary = `卸载 ${result.skills.length} 个技能 · 共从 ${okTargets.length} 个位置移除 ${removedCount} 项受管安装${materializedNote}${retiredNote}${issueSuffix}`;
      ({ historyEntry, historyWarning } = tryAppendHistoryEntry({
        verb: "uninstall",
        summary,
        restorable: restorableCount > 0,
        restorePayload:
          restorableCount > 0
            ? { type: "uninstall-copies", copies: _restoreCopies }
            : null,
      }));
    }
  } else {
    const createdCount = result.targets.reduce((acc, t) => acc + t.created.length + t.repaired.length, 0);
    const skippedCount = result.targets.reduce((acc, t) => acc + t.skippedConflict.length, 0);
    const sweptCount = result.targets.reduce((acc, t) => acc + t.removed.length, 0);
    const materializedCount = result.targets.reduce((acc, t) => acc + (t.materialized?.length ?? 0), 0);
    if (createdCount > 0 || sweptCount > 0 || materializedCount > 0) {
      const label = result.verb === "sync-set" ? `按 ${result.set} 档整档同步` : `安装 ${result.skills.length} 个技能`;
      const extras = [
        `${result.installMode === "link" ? "直链" : "副本 + 联接"} +${createdCount} 项`,
        ...(sweptCount ? [`清理套档外 ${sweptCount} 项`] : []),
        ...(materializedCount ? [`转独立安装 ${materializedCount} 处`] : []),
        ...(skippedCount ? [`${skippedCount} 项受保护`] : []),
        ...(badTargets.length ? [`${badTargets.length} 位置失败`] : []),
      ].join("，");
      const doneWord = badTargets.length > 0 || skippedCount > 0 ? "部分完成" : "完成";
      ({ historyEntry, historyWarning } = tryAppendHistoryEntry({
        verb: "install",
        summary: `${label} → ${okTargets.length} 个位置${doneWord}（${extras}）`,
        restorable: false,
      }));
    }
  }

  return { ...result, historyEntry, ...(historyWarning ? { historyWarning } : {}) };
}

function assertSafeForeignEntryName(entryName) {
  if (!isSafeDirEntryName(entryName) || isHostMetadata(entryName)) {
    throw httpError(400, `非法目录条目名称: ${entryName}`, "bad_request");
  }
}

function assertManagedSkillName(skillName) {
  if (!isValidManagedSkillName(skillName) || isHostMetadata(skillName)) {
    throw httpError(400, `非法技能名称: ${skillName}`, "bad_request");
  }
}

export function fixDirectoryIssue({ kind, locationId, skillName, preview } = {}) {
  assertManagedSkillName(skillName);
  const home = userHome();
  const loc = resolveLocationInfo(locationById(locationId), home);
  const owner = AGENTS.find(a => a.ownLocationId === loc.id);
  if (kind !== "duplicate-remove" || loc.shared || owner?.writeMode !== "shared") {
    throw httpError(400, "仅可移除与共享副本一致的受管重复安装，其他条目请先核对路径", "bad_request");
  }
  const shared = resolveLocationPath("shared");
  if (normalizePathForCompare(shared) === normalizePathForCompare(loc.path)) {
    throw httpError(409, "预览已变化或两处副本未同步", "conflict");
  }

  const repo = discoverAvailableRepoSkills({ home, onlyNames: [skillName] }).find(s => s.name === skillName);
  const cache = new Map();
  const skill = repo ? toResolvedRepoSkill(repo) : null;
  const managedLink = (targetRoot) => {
    const link = inspectManagedLink({ targetRoot, name: skillName, repoRoot: effectiveRepoRoot(), sharedPath: shared });
    return link?.healthy ? link : null;
  };
  const ownLink = managedLink(loc.path);
  // The listed preview of a copy row also names the physical slot it was read from.
  const slot = slotId(join(loc.path, skillName), fileId(loc.path));
  const isListed = (own) => copySlotPreview(loc.path, skillName, own, slot) === preview;
  if (repo || ownLink) {
    const own = ownLink ? { state: "synced", preview: `${ownLink.state}/${ownLink.linkTarget}` } : inspect(loc.path, skillName, skill, cache);
    // A fan-out link is only healthy while the shared entity is ours, so it vouches for the shared side.
    const sharedReady = ownLink?.viaShared || managedLink(shared) || inspect(shared, skillName, skill, cache).state === "synced";
    if (own.state !== "synced" || !isListed(own.preview) || !sharedReady) {
      throw httpError(409, "预览已变化或两处副本未同步", "conflict");
    }
    const result = applyAgentSkills({
      verb: "uninstall",
      agents: [],
      skills: [skillName],
      onlyKeys: [loc.normalizedKey],
      previews: { [loc.normalizedKey]: { [skillName]: `uninstall/${preview}` } },
    });
    if (!result.targets[0]?.removed.length) throw httpError(409, "副本受保护", "conflict", { zeroWrite: true });
    return {
      ok: true,
      kind,
      locationId,
      skillName,
      historyEntry: result.historyEntry,
      ...(result.historyWarning ? { historyWarning: result.historyWarning } : {}),
    };
  }

  // Standalone (`external:*` or `local:adopted`) duplicate removal when both shared & private copies carry identical clean receipts
  const ownReceipt = readReceipt(join(loc.path, skillName), loc.path, skillName);
  const sharedReceipt = readReceipt(join(shared, skillName), shared, skillName);
  const isStandaloneReceipt = (r) =>
    Boolean(
      r &&
        typeof r.source === "string" &&
        (r.source.startsWith("external:") || (r.source.startsWith("local:") && r.sourceRef === "adopted")),
    );
  if (!isStandaloneReceipt(ownReceipt) || !isStandaloneReceipt(sharedReceipt)) {
    throw httpError(400, "仅可移除与共享副本一致的受管重复安装，其他条目请先核对路径", "bad_request");
  }
  if (
    ownReceipt.source !== sharedReceipt.source ||
    ownReceipt.hashes?.artifact !== sharedReceipt.hashes?.artifact
  ) {
    throw httpError(409, "预览已变化或两处副本未同步", "conflict");
  }

  const extSkill = ownReceipt.source.startsWith("external:")
    ? resolveRegisteredExternalSkill(skillName, ownReceipt.source, { home })
    : null;
  let matchedSkill = extSkill;
  let stOwn = inspect(loc.path, skillName, matchedSkill, cache);
  if (matchedSkill && !isListed(stOwn.preview)) {
    const stNull = inspect(loc.path, skillName, null, cache);
    if (isListed(stNull.preview)) {
      matchedSkill = null;
      stOwn = stNull;
    }
  }
  const stShared = inspect(shared, skillName, matchedSkill, cache);
  if (stOwn.state !== "synced" || !isListed(stOwn.preview) || stShared.state !== "synced") {
    throw httpError(409, "预览已变化或两处副本未同步", "conflict");
  }
  const un = uninstallSkill({
    targetRoot: loc.path,
    skill: matchedSkill,
    name: skillName,
    expectedPreview: stOwn.preview,
    expectedSlot: slot,
  });
  if (un.action !== "uninstalled") {
    throw httpError(409, un.reasons?.join(", ") || "副本受保护", "conflict");
  }
  const kindTag = ownReceipt.source.startsWith("external:") ? "外部源" : "本地接管";
  const { historyEntry, historyWarning } = tryAppendHistoryEntry({
    verb: "uninstall",
    summary: `移除重复${kindTag}副本 ${skillName} · ${loc.display}（保留共享目录副本）`,
    restorable: false,
  });
  return {
    ok: true,
    kind,
    locationId,
    skillName,
    historyEntry,
    ...(historyWarning ? { historyWarning } : {}),
  };
}

const inspectLinkAt = (loc, name) =>
  inspectManagedLink({ targetRoot: loc.path, name, repoRoot: effectiveRepoRoot(), sharedPath: resolveLocationPath("shared", userHome()) });

/** Links this installer owns are uninstalled, not adopted: adopting one would fork a repo skill into a `local:` copy. */
function describeForeign(loc, name) {
  const info = inspectForeign(loc.path, name);
  const link = inspectLinkAt(loc, name);
  if (!link?.owned) return info;
  return link.healthy
    ? { ...info, kind: "managed", adoptable: false, reasons: ["already managed by this installer"] }
    : { ...info, adoptable: false };
}

export function inspectForeignEntry({ locationId, name } = {}) {
  if (!locationId || typeof locationId !== "string") {
    throw httpError(400, "缺少目录标识 locationId", "bad_request");
  }
  assertSafeForeignEntryName(name);
  const loc = resolveLocationInfo(locationById(locationId), userHome());
  const info = describeForeign(loc, name);
  return {
    locationId: loc.id,
    locationDisplay: loc.display,
    ...info,
  };
}

export function adoptForeignEntry({ locationId, name, preview } = {}) {
  if (!locationId || typeof locationId !== "string") {
    throw httpError(400, "缺少目录标识 locationId", "bad_request");
  }
  assertManagedSkillName(name);
  if (!preview || typeof preview !== "string") {
    throw httpError(400, "缺少预览摘要 preview，请先检查外来条目", "bad_request");
  }
  const loc = resolveLocationInfo(locationById(locationId), userHome());
  if (inspectLinkAt(loc, name)?.healthy || slotReceipt(loc.path, name)) {
    throw httpError(409, "该条目已是受管联接，无需接管", "conflict");
  }
  const res = adoptSkill({
    targetRoot: loc.path,
    name,
    expectedPreview: preview,
  });
  if (res.action !== "adopted") {
    if (res.reasons?.includes("preview changed; inspect again")) {
      throw stalePreviewError("预览已变化，请刷新后重试");
    }
    throw httpError(
      409,
      res.reasons?.join("；") || "预览已变化或条目不可接管，请刷新后重试",
      "conflict",
    );
  }
  const kindNote =
    res.kind === "foreign-link"
      ? "外部软链已无损解耦为独立副本，外部源目录未改动"
      : "原未纳管目录已备份保全并转为受管副本";
  const { historyEntry, historyWarning } = tryAppendHistoryEntry({
    verb: "adopt",
    summary: `接管外来技能 ${name} · ${loc.display}（${kindNote}）`,
    restorable: false,
  });
  return {
    ok: true,
    locationId: loc.id,
    locationDisplay: loc.display,
    ...res,
    historyEntry,
    ...(historyWarning ? { historyWarning } : {}),
  };
}

export function removeForeignEntry({ locationId, name, preview } = {}) {
  if (!locationId || typeof locationId !== "string") {
    throw httpError(400, "缺少目录标识 locationId", "bad_request");
  }
  assertSafeForeignEntryName(name);
  const expectedPreview = requirePreview(preview, "缺少预览摘要 preview，请先检查外来条目");
  const loc = resolveLocationInfo(locationById(locationId), userHome());
  const info = describeForeign(loc, name);
  if (info.preview !== expectedPreview) {
    throw stalePreviewError("预览已变化，请刷新后重试");
  }
  if (info.kind === "absent") {
    throw httpError(404, `条目不存在: ${name}`, "not_found");
  }
  if (info.kind === "managed") {
    throw httpError(409, "该条目已是受管副本，请通过受管卸载操作移除", "conflict", { zeroWrite: true });
  }
  const locationFileId = fileId(loc.path);
  const locationPhysicalPath = normalizePathForCompare(physicalPath(loc.path));
  const { removed, failures } = removeSkillEntries({ target: loc.path, names: [name] });
  if (failures.length > 0 || removed.length === 0) {
    throw httpError(409, failures.join("；") || "移除外来条目失败", "conflict");
  }
  const item = removed[0];
  const isBackedUp = item.action === "backed-up" && Boolean(item.backup);
  const restorePayload = isBackedUp
    ? {
        type: "restore-foreign-entry",
        kind: "backed-up",
        locationId: loc.id,
        locationPath: loc.path,
        locationFileId,
        locationPhysicalPath,
        skillName: name,
        backupPath: item.backup,
      }
    : info.linkTarget
      ? {
          type: "restore-foreign-entry",
          kind: "unlinked",
          locationId: loc.id,
          locationPath: loc.path,
          locationFileId,
          locationPhysicalPath,
          skillName: name,
          linkTarget: info.linkTarget,
        }
      : null;
  const summary = isBackedUp
    ? `安全备份移除外来条目 ${name} · ${loc.display}（已移至 ${displayHomePath(item.backup)}）`
    : `移除外来软链 ${name} · ${loc.display}（仅解除链接，外部源目录未改动）`;
  const { historyEntry, historyWarning } = tryAppendHistoryEntry({
    verb: "foreign-remove",
    summary,
    restorable: Boolean(restorePayload),
    restorePayload,
  });
  return {
    ok: true,
    locationId: loc.id,
    name,
    action: item.action,
    backup: item.backup ?? null,
    linkTarget: info.linkTarget,
    historyEntry,
    ...(historyWarning ? { historyWarning } : {}),
  };
}

const activeRestoreIds = new Set();

function ensureVerifiedRestoreTarget(targetRoot, { existed, parentId, previewPhysicalPath }) {
  if (existed) {
    const curId = fileId(targetRoot);
    if (curId !== parentId || normalizePathForCompare(physicalPath(targetRoot)) !== previewPhysicalPath) {
      throw httpError(409, "安装目录在恢复前发生变化，已中止恢复", "restore_conflict");
    }
    return parentId ?? previewPhysicalPath;
  }
  const before = lstatSync(targetRoot, { throwIfNoEntry: false });
  if (before?.isSymbolicLink() || (before && !before.isDirectory())) {
    throw httpError(409, "安装目录路径被符号链接或非目录占用，已中止恢复", "restore_conflict");
  }
  if (normalizePathForCompare(physicalPath(targetRoot)) !== previewPhysicalPath) {
    throw httpError(409, "安装目录物理路径已变化，已中止恢复", "restore_conflict");
  }
  mkdirSync(targetRoot, { recursive: true });
  const after = lstatSync(targetRoot, { throwIfNoEntry: false });
  if (!after || after.isSymbolicLink() || !after.isDirectory()) {
    throw httpError(409, "安装目录不是真实目录，已中止恢复", "restore_conflict");
  }
  if (normalizePathForCompare(physicalPath(targetRoot)) !== previewPhysicalPath) {
    throw httpError(409, "安装目录物理路径已变化，已中止恢复", "restore_conflict");
  }
  return fileId(targetRoot) ?? previewPhysicalPath;
}

function verifyForeignRestoreRoot(root, payload) {
  const rootLstat = lstatSync(root, { throwIfNoEntry: false });
  if (rootLstat?.isSymbolicLink()) {
    throw httpError(409, "安装目录路径被符号链接占用，已中止恢复", "restore_conflict", { zeroWrite: true });
  }
  const expectedPhysicalPath = payload.locationPhysicalPath ?? normalizePathForCompare(resolve(root));
  if (payload.locationFileId !== undefined && payload.locationFileId !== null) {
    ensureVerifiedRestoreTarget(root, {
      existed: true,
      parentId: payload.locationFileId,
      previewPhysicalPath: expectedPhysicalPath,
    });
  } else if (!rootLstat) {
    ensureVerifiedRestoreTarget(root, {
      existed: false,
      parentId: null,
      previewPhysicalPath: expectedPhysicalPath,
    });
  } else if (!rootLstat.isDirectory() || normalizePathForCompare(physicalPath(root)) !== expectedPhysicalPath) {
    throw httpError(409, "安装目录在恢复前发生变化，已中止恢复", "restore_conflict", { zeroWrite: true });
  }
}

function restoreLink({ targetRoot, item, existed, parentId, previewPhysicalPath }) {
  const path = join(targetRoot, item.skillName);
  const sharedPath = resolveLocationPath("shared");
  const destination = resolveStoredLinkTarget(path, item.linkTarget);
  const canonicalRoot = item.linkState === "linked-canonical" ? sharedPath : null;
  const verifiedParentId = ensureVerifiedRestoreTarget(targetRoot, { existed, parentId, previewPhysicalPath });
  const slot = slotId(path, verifiedParentId);
  const row = installLink({
    targetRoot,
    name: item.skillName,
    destination,
    current: { kind: "absent" },
    canonicalRoot,
    root: effectiveRepoRoot(),
    expectedSlot: slot,
  });
  if (row.action !== "linked") {
    throw httpError(409, row.reasons.join(", ") || "安装位置已被占用", "restore_conflict");
  }
  const link = inspectManagedLink({
    targetRoot,
    name: item.skillName,
    repoRoot: effectiveRepoRoot(),
    sharedPath,
  });
  if (!link?.healthy) {
    try {
      const undone = removeLink({
        targetRoot,
        name: item.skillName,
        link: link?.linkTarget ?? destination,
        verify: () => slotId(path) === slot,
      });
      if (canonicalRoot && undone.action === "removed") forgetLink({ canonicalRoot, linkPath: path });
    } catch {
    }
    throw httpError(409, "联接目标已失效，未恢复联接", "restore_conflict");
  }
  return slot;
}

export function restoreHistoryEntry({ historyId } = {}) {
  if (!historyId || typeof historyId !== "string") {
    throw httpError(400, "缺少 historyId", "bad_request");
  }
  const bRoot = backupRoot();
  const restoreKey = `${normalizePathForCompare(physicalPath(bRoot))}\0${historyId}`;
  if (activeRestoreIds.has(restoreKey)) {
    throw httpError(409, "该历史记录正在恢复中，请勿重复操作", "restore_conflict", { zeroWrite: true });
  }
  const lockDir = join(bRoot, `.restore-${sha256(Buffer.from(historyId)).slice(0, 16)}.lock`);

  return withDirLock(
    lockDir,
    {
      timeoutMs: 0,
      code: "restore_conflict",
      status: 409,
      busyMessage: "该历史记录正在恢复中，请勿重复操作",
      invalidMessage: "历史恢复锁路径异常，请检查备份目录",
    },
    () => {
      activeRestoreIds.add(restoreKey);
      try {
        const records = loadHistoryRecords(bRoot);
        const idx = records.findIndex((r) => r.id === historyId);
        if (idx === -1) {
          throw httpError(404, `未找到历史记录: ${historyId}`, "not_found");
        }
        const entry = records[idx];
        if (!entry.restorable || entry.restored || !entry.restorePayload) {
          throw httpError(409, "该历史记录不可恢复或已经执行过恢复", "restore_conflict", { zeroWrite: true });
        }

        const payload = entry.restorePayload;
        let detail = "";

        if (payload.type === "uninstall-copies") {
          const wantedNames = [...new Set(payload.copies.map((c) => c.skillName))];
          const repo = discoverAvailableRepoSkills({ home: userHome(), onlyNames: wantedNames });
          const cache = new Map();
          const jobs = payload.copies.map(item => {
            const targetRoot = resolveLocationPath(locationById(item.locationId));
            const src = repo.find(s => s.name === item.skillName);
            if (!src || targetRoot !== item.locationPath || src.dir !== item.targetDir)
              throw httpError(409, "安装位置或来源已变化", "restore_conflict");
            const existed = existsSync(targetRoot);
            const parentId = fileId(targetRoot);
            const previewPhysicalPath = normalizePathForCompare(physicalPath(targetRoot));
            if (item.linkTarget) {
              if (lstatExists(join(targetRoot, item.skillName))) throw httpError(409, "安装位置已被占用", "restore_conflict");
              return { targetRoot, item, existed, parentId, previewPhysicalPath };
            }
            const skill = src.tier === 1
              ? toResolvedRepoSkill(src)
              : resolveSkillDir(src.dir, { name: src.name, includeUntracked: item.included, excludeUntracked: item.excluded });
            const plan = planInstall({ targetRoot, skill, cache });
            if (plan.action !== "install" || plan.artifact !== item.artifact)
              throw httpError(409, "来源已变化或安装位置已被占用", "restore_conflict");
            return {
              targetRoot, skill, existed, parentId, previewPhysicalPath, expectedPreview: plan.preview,
              expectedSlot: existed ? slotId(join(targetRoot, skill.name), parentId ?? previewPhysicalPath) : null,
            };
          });
          const done = [];
          try {
            // Copies first: a fan-out link is only valid once the shared entity is back.
            for (const job of jobs.sort((a, b) => Number(Boolean(a.item)) - Number(Boolean(b.item)))) {
              let slot;
              if (job.item) {
                slot = restoreLink(job);
              } else {
                const verifiedParentId = ensureVerifiedRestoreTarget(job.targetRoot, job);
                const expectedSlot = slotId(join(job.targetRoot, job.skill.name), verifiedParentId);
                const result = installSkill({ ...job, expectedSlot });
                if (result.action !== "installed") throw httpError(409, result.reasons.join(", "), "restore_conflict");
                slot = expectedSlot;
              }
              done.push({ ...job, slot });
            }
          } catch (err) {
            const sharedPath = resolveLocationPath("shared");
            for (const { targetRoot, skill, item, slot } of done.reverse()) {
              try {
                if (item) {
                  const linkPath = join(targetRoot, item.skillName);
                  const at = { targetRoot, name: item.skillName, repoRoot: effectiveRepoRoot(), sharedPath };
                  const cur = inspectManagedLink(at);
                  const undone = cur && removeLink({
                    targetRoot,
                    name: item.skillName,
                    link: cur.linkTarget,
                    verify: verifier(at, slot),
                  });
                  if (item.linkState === "linked-canonical" && undone?.action === "removed") forgetLink({ canonicalRoot: sharedPath, linkPath });
                } else {
                  uninstallSkill({ targetRoot, skill, name: skill.name, expectedSlot: slot });
                }
              } catch {
              }
            }
            throw err;
          }
          detail = `已恢复 ${done.length} 项受管安装`;
        } else if (payload.type === "restore-backup-dir" || payload.type === "restore-replaced-dir") {
          assertManagedSkillName(payload.skillName);
          const root = resolveLocationPath(locationById(payload.locationId));
          if (root !== payload.locationPath) {
            throw httpError(409, "请先核对原安装位置和备份目录", "restore_conflict");
          }
          const allowedBases = [
            { baseRoot: bRoot, parentDir: join(bRoot, "skills", payload.locationId) },
            { baseRoot: root, parentDir: join(root, STATE_DIR, "backup") },
          ];
          const isReplaceRestore = payload.type === "restore-replaced-dir";
          const repo = isReplaceRestore
            ? discoverAvailableRepoSkills({ home: userHome(), onlyNames: [payload.skillName] }).find(
                (s) => s.name === payload.skillName,
              )
            : null;
          const skill = repo
            ? toResolvedRepoSkill(repo)
            : isReplaceRestore
              ? resolveRegisteredExternalSkill(payload.skillName, null, { home: userHome() })
              : null;
          const restored = restoreBackupSkill({
            targetRoot: root,
            name: payload.skillName,
            backupSrc: payload.backupPath,
            allowedBases,
            expectedBackupSnapshot: payload.backupSnapshot ?? null,
            allowOverwriteManaged: isReplaceRestore,
            replacedSnapshot: payload.replacedSnapshot ?? null,
            replacedArtifact: payload.replacedArtifact ?? null,
            skill,
          });
          if (restored.action === "not-found") {
            throw httpError(404, restored.reasons[0] || `备份目录已不存在: ${payload.backupPath}`, "not_found");
          }
          if (restored.action !== "restored") {
            throw httpError(
              409,
              `${restored.reasons.join("；") || "恢复校验未通过"}（原备份仍保留在 ${payload.backupPath}）`,
              "restore_conflict",
            );
          }
          detail = isReplaceRestore ? `已从备份恢复替换前的 ${payload.skillName}` : `已恢复 ${payload.skillName}`;
        } else if (payload.type === "restore-prompt") {
          if (!existsSync(payload.backupPath)) {
            throw httpError(404, `指令备份文件已不存在: ${payload.backupPath}`, "not_found");
          }
          const current = fileMeta(payload.path);
          if (current.exists && (!payload.savedSha256 || current.sha256 !== payload.savedSha256)) {
            throw httpError(
              409,
              "指令文件在该次保存后又被修改过，为防覆盖最新内容已中止自动恢复，请对照备份文件手动合并。",
              "restore_conflict",
              { zeroWrite: true },
            );
          }
          writeFileAtomic(payload.path, readFileSync(payload.backupPath));
          detail = `已从备份恢复 ${displayHomePath(payload.path)}`;
        } else if (payload.type === "restore-foreign-entry") {
          assertSafeForeignEntryName(payload.skillName);
          const root = resolveLocationPath(locationById(payload.locationId));
          if (root !== payload.locationPath) {
            throw httpError(409, "请先核对原安装位置和备份目录", "restore_conflict", { zeroWrite: true });
          }

          let absBackup = null;
          if (payload.kind === "backed-up") {
            if (typeof payload.backupPath !== "string" || !payload.backupPath) {
              throw httpError(400, "缺少备份路径", "bad_request");
            }
            absBackup = resolve(payload.backupPath);
            const backupContainer = dirname(absBackup);
            if (
              resolve(dirname(backupContainer)) !== resolve(dirname(root)) ||
              !basename(backupContainer).startsWith("skills-backup-") ||
              lstatSync(backupContainer, { throwIfNoEntry: false })?.isSymbolicLink()
            ) {
              throw httpError(409, "备份目录血统校验未通过", "restore_conflict", { zeroWrite: true });
            }
            if (!lstatExists(absBackup)) {
              throw httpError(404, `备份条目已不存在: ${payload.backupPath}`, "not_found");
            }
          } else if (payload.kind === "unlinked") {
            if (typeof payload.linkTarget !== "string" || !payload.linkTarget) {
              throw httpError(400, "缺少原软链目标路径", "bad_request");
            }
          } else {
            throw httpError(400, `未知外来条目恢复类型: ${String(payload.kind)}`, "bad_request");
          }

          verifyForeignRestoreRoot(root, payload);
          const destPath = join(root, payload.skillName);
          if (lstatExists(destPath)) {
            throw httpError(409, "原位置已存在同名条目，为防覆盖已中止自动恢复", "restore_conflict", { zeroWrite: true });
          }

          const pinPath = join(root, `.restore-pin-${randomToken()}.tmp`);
          const pinFd = openSync(pinPath, "wx");
          try {
            verifyForeignRestoreRoot(root, payload);
            if (lstatExists(destPath)) {
              throw httpError(409, "原位置已存在同名条目，为防覆盖已中止自动恢复", "restore_conflict", { zeroWrite: true });
            }
            if (payload.kind === "backed-up") {
              movePathSafe(absBackup, destPath, {
                skipMkdir: true,
                beforeDeleteSource: () => verifyForeignRestoreRoot(root, payload),
              });
              detail = `已从备份恢复外来条目 ${payload.skillName}`;
            } else {
              symlinkSync(payload.linkTarget, destPath, process.platform === "win32" ? "junction" : "dir");
              detail = `已恢复软链 ${payload.skillName}`;
            }
          } finally {
            closeSync(pinFd);
            try {
              rmSync(pinPath, { force: true });
            } catch {
            }
          }
        } else {
          throw httpError(400, `未知恢复载荷类型: ${payload.type}`, "bad_request");
        }

        let historyWarning = null;
        try {
          const restoredAt = new Date().toISOString();
          updateHistoryRecords(bRoot, (freshRecords) => {
            const freshIdx = freshRecords.findIndex((r) => r.id === historyId);
            if (freshIdx !== -1) {
              freshRecords[freshIdx] = {
                ...freshRecords[freshIdx],
                restored: true,
                restoredAt,
              };
            }
            return freshRecords;
          });
        } catch (err) {
          historyWarning = `磁盘恢复已完成，但更新历史状态失败：${err?.message || "未知错误"}`;
        }

        return {
          ok: true,
          restoredHistoryId: historyId,
          detail,
          ...(historyWarning ? { historyWarning } : {}),
        };
      } finally {
        activeRestoreIds.delete(restoreKey);
      }
    },
  );
}

export function installToLocations({ locations, skills = null, set = "default", installMode, dryRun = false } = {}) {
  if (!Array.isArray(locations) || locations.length === 0) throw httpError(400, "locations 不能为空", "bad_request");
  if (skills !== null && (!Array.isArray(skills) || skills.length === 0)) {
    throw httpError(400, "skills 必须是非空数组或省略", "bad_request");
  }
  if (Array.isArray(skills)) {
    const delegatedByName = new Map(loadCatalog().delegated.map((d) => [d.name, d]));
    const hits = skills.map((n) => delegatedByName.get(n)).filter(Boolean);
    if (hits.length > 0) {
      throw httpError(
        400,
        `外部委托分发技能不支持通过本安装器写入: ${hits.map((d) => d.name).join(", ")}`,
        "bad_request",
      );
    }
  }
  if (!(set in SETS)) throw httpError(400, `未知套档: ${set}`, "bad_request");
  const all = discoverRepoSkills();
  const rows = installBatch({
    installMode,
    targets: batchTargets(locations),
    all,
    selected: skills ?? filterSkillsBySet(all, set).map((s) => s.name),
    verb: skills ? "install" : "sync-set",
    dryRun,
  });
  return { results: rows.map(locationResult) };
}

const batchTargets = (locations) =>
  locations.map((id) => {
    const info = resolveLocationInfo(locationById(id), userHome());
    return { key: info.normalizedKey, location: id, locationIds: [info.id], path: info.path, display: info.display };
  });

const locationResult = ({ location, locationIds, ...rows }) => ({ location: location ?? locationIds[0], ...rows });

export function removeFromLocation({ location, names, dryRun = false } = {}) {
  if (!Array.isArray(names) || names.length === 0) throw httpError(400, "names 不能为空", "bad_request");
  const loc = locationById(location);
  const targetRoot = resolveLocationPath(loc);
  return {
    location,
    ...removeLocationEntries({
      targetRoot,
      names,
      dryRun,
      root: effectiveRepoRoot(),
      home: userHome(),
      removeUnmanaged: removeSkillEntries,
    }),
  };
}

export function uninstallRepoFromLocations({ locations, dryRun = false } = {}) {
  if (!Array.isArray(locations) || locations.length === 0) throw httpError(400, "locations 不能为空", "bad_request");
  const all = discoverRepoSkills();
  const rows = uninstallBatch({ targets: batchTargets(locations), all, selected: all.map((s) => s.name), dryRun });
  return { results: rows.map(locationResult) };
}

function promptTarget(agentId, fileId) {
  const agent = findPromptAgent(agentId);
  if (!agent) throw httpError(400, `未知 Agent: ${agentId}`, "bad_request");
  const file = agent.instructionFiles.find((f) => f.id === fileId);
  if (!file) throw httpError(400, `${agent.name} 没有登记文件 ${fileId}`, "bad_request");
  return { agent, file, path: resolveInstructionPath(agent, file) };
}

export function readPrompt({ agentId, fileId }) {
  const { path } = promptTarget(agentId, fileId);
  const { meta, st } = inspectFileStat(path);
  if (!st) return { ...meta, content: "" };
  if (st.size > PROMPT_READ_LIMIT) {
    throw httpError(413, `文件超过 ${PROMPT_READ_LIMIT} 字节，拒绝在界面中编辑`, "payload_too_large");
  }
  const raw = readFileSync(path);
  meta.sha256 = sha256(raw);
  meta.encoding = detectBufferEncoding(raw);
  const content = (meta.encoding.bom ? raw.subarray(3) : raw).toString("utf8");
  meta.hasContent = content.trim().length > 0;
  return { ...meta, content };
}

/**
 * 写入一个登记过的指令文件：
 *   - baseSha256 必须等于磁盘当前内容的 sha256（不存在时为 null），否则 409 conflict；
 *   - 覆盖前备份至 <backupRoot>/prompts/<agentId>/<stamp>-<filename>；
 *   - 原样保留原文件的 UTF-8 BOM 与 CRLF 换行；
 *   - 先写同目录临时文件再原子 rename。
 */
export function writePrompt({ agentId, fileId, content, baseSha256 = null } = {}) {
  if (typeof content !== "string") throw httpError(400, "content 必须是字符串", "bad_request");
  const { agent, path } = promptTarget(agentId, fileId);
  const { meta: before } = fileMetaWithBuffer(path);
  if ((before.sha256 ?? null) !== (baseSha256 ?? null)) {
    throw httpError(
      409,
      "文件在你打开之后被其他程序改过，已拒绝覆盖。请重新加载后再保存。",
      "conflict",
      { currentSha256: before.sha256, zeroWrite: true },
    );
  }
  const writePath = before.exists ? before.realpath : path;
  let outBuf;
  let backup = null;
  if (before.exists) {
    const enc = before.encoding;
    let normalized = content.replace(/\r\n/g, "\n");
    if (enc.eol === "CRLF") normalized = normalized.replace(/\n/g, "\r\n");
    const bodyBuf = Buffer.from(normalized, "utf8");
    outBuf = enc.bom ? Buffer.concat([UTF8_BOM, bodyBuf]) : bodyBuf;

    const dir = join(backupRoot(), "prompts", agentId);
    backup = uniqueBackupPath(dir, `${timestamp()}-${basename(path)}`);
    copyFileSync(writePath, backup);
  } else {
    outBuf = Buffer.from(content, "utf8");
  }

  writeFileAtomic(writePath, outBuf);

  const st = statSync(path);
  const outEncoding = detectBufferEncoding(outBuf);
  const after = {
    path,
    display: displayHomePath(path),
    exists: true,
    hasContent: hasBufferNonEmptyText(outBuf, outEncoding),
    isLink: before.isLink,
    realpath: realpathSync(path),
    size: st.size,
    mtime: st.mtime.toISOString(),
    sha256: sha256(outBuf),
    encoding: outEncoding,
  };
  const encDesc = `UTF-8 · ${after.encoding.eol} · ${after.encoding.bom ? "含 BOM" : "无 BOM"}`;
  const { historyEntry, historyWarning } = tryAppendHistoryEntry({
    verb: "prompt-save",
    summary: `${agent.name} · ${after.display}（${backup ? `已备份原文件，原样保留 ${encDesc}` : "新建指令文件"}）`,
    restorable: Boolean(backup),
    restorePayload: backup
      ? {
          type: "restore-prompt",
          agentId,
          fileId,
          path: writePath,
          backupPath: backup,
          savedSha256: after.sha256,
        }
      : null,
  });

  return { ...after, backup, historyEntry, ...(historyWarning ? { historyWarning } : {}) };
}

function lstatExists(targetPath) {
  try {
    lstatSync(targetPath);
    return true;
  } catch {
    return false;
  }
}

function isExistingDirectory(dirPath) {
  try {
    return statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function nearestExistingDir(startDir) {
  let cur = resolve(startDir);
  while (true) {
    if (isExistingDirectory(cur)) return cur;
    const parent = dirname(cur);
    if (parent === cur) return userHome();
    cur = parent;
  }
}

function launchOsFileManager(openedPath, mode) {
  const abs = resolve(openedPath);
  if (abs.includes('"') || abs.includes("\0")) {
    throw httpError(400, "路径包含非法字符，拒绝调用系统文件管理器", "bad_request");
  }
  if (process.platform === "win32") {
    const arg = mode === "select" ? `/select,"${abs}"` : `"${abs}"`;
    spawn("explorer.exe", [arg], {
      windowsVerbatimArguments: true,
      detached: true,
      stdio: "ignore",
    }).unref();
    return;
  }
  if (process.platform === "darwin") {
    const args = mode === "select" ? ["-R", abs] : [abs];
    spawn("open", args, { detached: true, stdio: "ignore" }).unref();
    return;
  }
  const dir = mode === "select" ? dirname(abs) : abs;
  spawn("xdg-open", [dir], { detached: true, stdio: "ignore" }).unref();
}

/**
 * 在操作系统文件管理器（Explorer / Finder / xdg-open）中打开或高亮定位已登记白名单路径。
 * 严禁接收客户端任意绝对路径字符串，仅接受受控的 kind 与登记 ID。
 */
export function revealInFileManager(payload = {}) {
  const { kind, dryRun = false } = payload ?? {};
  let targetPath;
  let openedPath;
  let mode = "open-dir";
  let fallbackParent = false;

  if (kind === "location") {
    const { locationId, skillName } = payload;
    if (!locationId || typeof locationId !== "string") {
      throw httpError(400, "缺少目录标识 locationId", "bad_request");
    }
    const loc = findSkillLocation(locationId);
    if (!loc) {
      throw httpError(400, `未登记的技能目录标识: ${locationId}`, "bad_request");
    }
    const dirPath = resolveLocationPath(loc);
    if (skillName !== undefined && skillName !== null && skillName !== "") {
      if (!isSafeDirEntryName(skillName)) {
        throw httpError(400, `非法技能目录条目名: ${skillName}`, "bad_request");
      }
      const entryPath = join(dirPath, skillName);
      targetPath = entryPath;
      if (lstatExists(entryPath)) {
        openedPath = entryPath;
        mode = "select";
      } else {
        const dirOk = isExistingDirectory(dirPath);
        openedPath = dirOk ? dirPath : nearestExistingDir(dirPath);
        mode = "open-dir";
        fallbackParent = !dirOk;
      }
    } else {
      targetPath = dirPath;
      const dirOk = isExistingDirectory(dirPath);
      openedPath = dirOk ? dirPath : nearestExistingDir(dirPath);
      mode = "open-dir";
      fallbackParent = !dirOk;
    }
  } else if (kind === "repo-skill") {
    const { skillName } = payload;
    if (!skillName || typeof skillName !== "string") {
      throw httpError(400, "缺少技能名称 skillName", "bad_request");
    }
    const skillDir = resolveRepoSkillDir(skillName);
    if (!skillDir) {
      throw httpError(404, `未找到本仓技能: ${skillName}`, "not_found");
    }
    targetPath = skillDir;
    openedPath = nearestExistingDir(skillDir);
    mode = "open-dir";
    fallbackParent = openedPath !== resolve(skillDir);
  } else if (kind === "prompt") {
    const { agentId, fileId } = payload;
    const { path } = promptTarget(agentId, fileId);
    targetPath = path;
    if (lstatExists(path)) {
      openedPath = path;
      mode = "select";
    } else {
      openedPath = nearestExistingDir(dirname(path));
      mode = "open-dir";
      fallbackParent = true;
    }
  } else if (kind === "backup-root") {
    const bRoot = backupRoot();
    targetPath = bRoot;
    const dirOk = isExistingDirectory(bRoot);
    openedPath = dirOk ? bRoot : nearestExistingDir(bRoot);
    mode = "open-dir";
    fallbackParent = !dirOk;
  } else {
    throw httpError(400, `未知打开目标类型: ${String(kind)}`, "bad_request");
  }

  const noOpen = Boolean(dryRun) || process.env.PARKING_AGENTS_NO_OPEN === "1";
  if (!noOpen) {
    launchOsFileManager(openedPath, mode);
  }
  return {
    ok: true,
    targetPath: resolve(targetPath),
    openedPath: resolve(openedPath),
    mode,
    fallbackParent,
  };
}

function normalizeExternalApiScope(payload = {}) {
  const rawAgentIds = payload.agentIds ?? payload.agents ?? null;
  let agents = null;
  if (rawAgentIds !== null && rawAgentIds !== undefined) {
    if (!Array.isArray(rawAgentIds)) {
      throw httpError(400, "agentIds 必须是数组", "bad_request");
    }
    agents = rawAgentIds.map((id) => {
      if (typeof id !== "string" || !findAgent(id)) {
        throw httpError(400, `未知 Agent: ${String(id)}`, "bad_request");
      }
      return id;
    });
  }

  let skills = null;
  if (payload.skills !== undefined && payload.skills !== null && payload.skills !== "") {
    const rawList = Array.isArray(payload.skills)
      ? payload.skills
      : typeof payload.skills === "string"
        ? payload.skills.split(",").map((s) => s.trim()).filter(Boolean)
        : null;
    if (!rawList) {
      throw httpError(400, "skills 必须是字符串数组或逗号分隔字符串", "bad_request");
    }
    for (const name of rawList) assertManagedSkillName(name);
    skills = rawList.length > 0 ? [...new Set(rawList)] : null;
  }

  let projectDir = null;
  if (payload.projectDir !== undefined && payload.projectDir !== null && String(payload.projectDir).trim() !== "") {
    if (typeof payload.projectDir !== "string" || payload.projectDir.includes("\0")) {
      throw httpError(400, "非法 projectDir 参数", "bad_request");
    }
    projectDir = payload.projectDir.trim();
  }

  if (projectDir !== null && agents !== null) {
    throw httpError(400, "projectDir 与 agentIds 不能同时指定", "bad_request");
  }

  let ref = null;
  if (payload.ref !== undefined && payload.ref !== null && String(payload.ref).trim() !== "") {
    if (typeof payload.ref !== "string" || /[\0\r\n\s]/.test(payload.ref.trim()) || payload.ref.trim().startsWith("-")) {
      throw httpError(400, "非法 Git ref 参数", "bad_request");
    }
    ref = payload.ref.trim();
  }

  return { agents, skills, projectDir, ref };
}

export function getExternalSources() {
  return {
    ok: true,
    sources: listExternalSources({ home: userHome() }),
  };
}

export function previewExternalSourceApi(payload = {}) {
  if (!payload || typeof payload.source !== "string" || !payload.source.trim()) {
    throw httpError(400, "缺少外部技能源地址或路径 source", "bad_request");
  }
  const { agents, skills, projectDir, ref } = normalizeExternalApiScope(payload);
  const res = addExternalSource({
    source: payload.source.trim(),
    ref,
    skills,
    agents,
    projectDir,
    dryRun: true,
    home: userHome(),
  });
  return {
    ok: Boolean(!res.blocked && res.ok),
    blocked: Boolean(res.blocked),
    dryRun: true,
    preview: res.preview,
    source: res.source,
    candidates: res.candidates,
    doctor: res.doctor,
    targets: res.targets,
  };
}

export function addExternalSourceApi(payload = {}) {
  if (!payload || typeof payload.source !== "string" || !payload.source.trim()) {
    throw httpError(400, "缺少外部技能源地址或路径 source", "bad_request");
  }
  const expectedPreview = requirePreview(payload.preview, "缺少预览摘要 preview，请先执行体检预览");
  const { agents, skills, projectDir, ref } = normalizeExternalApiScope(payload);
  const res = addExternalSource({
    source: payload.source.trim(),
    ref,
    skills,
    agents,
    projectDir,
    dryRun: false,
    expectedPreview,
    home: userHome(),
  });

  if (res.blocked) {
    throw httpError(
      409,
      "安装前静态体检未通过（存在重名冲突或元数据阻断），未写入任何目标目录",
      "conflict",
      {
        ok: false,
        blocked: true,
        zeroWrite: true,
        source: res.source,
        candidates: res.candidates,
        doctor: res.doctor,
        targets: [],
      },
    );
  }

  const createdCount = res.targets.reduce((acc, t) => acc + t.created.length + t.repaired.length, 0);
  const failedTargets = res.targets.filter((t) => !t.ok).length;
  const protectedCount = res.targets.reduce((acc, t) => acc + t.skippedConflict.length, 0);
  const sourceErrCount = res.targets.reduce((acc, t) => acc + t.skippedSource.length, 0);
  let historyEntry = null;
  let historyWarning = null;
  if (res.ok || createdCount > 0) {
    const statusParts = [];
    if (!res.ok) statusParts.push("部分写入/存在冲突");
    if (protectedCount > 0) statusParts.push(`${protectedCount} 处受保护跳过`);
    if (sourceErrCount > 0) statusParts.push(`${sourceErrCount} 处来源失败`);
    if (failedTargets > 0) statusParts.push(`${failedTargets} 个位置失败`);
    const suffix = statusParts.length > 0 ? `（${statusParts.join("，")}）` : "";
    ({ historyEntry, historyWarning } = tryAppendHistoryEntry({
      verb: "external-add",
      summary: `接入外部技能源 ${res.source.label}（${res.installedSkills.join(", ")}） → +${createdCount} 副本${suffix}`,
      restorable: false,
    }));
  }

  return {
    ...res,
    historyEntry,
    ...(historyWarning ? { historyWarning } : {}),
  };
}

export async function updateExternalSourcesApi(payload = {}) {
  if (payload?.dryRun !== undefined && typeof payload.dryRun !== "boolean") {
    throw httpError(400, "dryRun 必须是布尔值", "bad_request");
  }
  const sourceId =
    payload?.sourceId !== undefined && payload?.sourceId !== null && String(payload.sourceId).trim() !== ""
      ? String(payload.sourceId).trim()
      : null;
  const { agents, skills, projectDir } = normalizeExternalApiScope(payload ?? {});
  const dryRun = Boolean(payload?.dryRun);

  const res = await updateExternalSourcesAsync({
    expectedPreview: payload.preview,
    sourceId,
    skills,
    agents,
    projectDir,
    dryRun,
    home: userHome(),
  });

  let historyEntry = null;
  let historyWarning = null;
  if (!dryRun && res.sources.length > 0) {
    const updatedCount = res.sources.reduce(
      (acc, s) => acc + s.targets.reduce((n, t) => n + t.repaired.length + t.created.length, 0),
      0,
    );
    const protectedCount = res.sources.reduce(
      (acc, s) => acc + s.targets.reduce((n, t) => n + t.skippedConflict.length, 0),
      0,
    );
    const failedCount = res.sources.reduce(
      (acc, s) => acc + s.targets.filter((t) => !t.ok).length,
      0,
    );
    if (updatedCount > 0) {
      const notes = [`更新 ${updatedCount} 处`];
      if (protectedCount > 0) notes.push(`保护跳过 ${protectedCount} 处本地改动`);
      if (failedCount > 0) notes.push(`${failedCount} 个位置失败`);
      if (res.registryConflict) notes.push(`登记冲突：${res.registryConflict}`);
      ({ historyEntry, historyWarning } = tryAppendHistoryEntry({
        verb: "external-update",
        summary: `检查并更新 ${res.sources.length} 个外部技能源（${notes.join("，")}）`,
        restorable: false,
      }));
    }
  }

  return {
    ...res,
    historyEntry,
    ...(historyWarning ? { historyWarning } : {}),
  };
}

export function removeExternalSourceApi(payload = {}) {
  if (!payload || typeof payload.sourceId !== "string" || !payload.sourceId.trim()) {
    throw httpError(400, "缺少外部技能源标识 sourceId", "bad_request");
  }
  if (payload.uninstall !== undefined && typeof payload.uninstall !== "boolean") {
    throw httpError(400, "uninstall 必须是布尔值", "bad_request");
  }
  if (payload.dryRun !== undefined && typeof payload.dryRun !== "boolean") {
    throw httpError(400, "dryRun 必须是布尔值", "bad_request");
  }
  const { agents, projectDir } = normalizeExternalApiScope(payload);
  const dryRun = Boolean(payload.dryRun);
  const uninstall = Boolean(payload.uninstall);
  const expectedPreview = dryRun ? null : requirePreview(payload.preview, "缺少预览摘要 preview，请先预览移除结果");

  const formatPartialRemoveSummary = (label, removedCount, materializedCount, reason) => {
    const parts = [];
    if (removedCount > 0) parts.push(`已清理 ${removedCount} 个未修改副本`);
    if (materializedCount > 0) parts.push(`已转独立安装 ${materializedCount} 处`);
    parts.push(reason);
    return `部分清理外部技能源 ${label}（${parts.join("，")}）`;
  };

  let res;
  try {
    res = removeExternalSource({
      sourceId: payload.sourceId.trim(),
      uninstall,
      agents,
      projectDir,
      dryRun,
      expectedPreview,
      home: userHome(),
    });
  } catch (err) {
    if (!dryRun && Array.isArray(err?.partialTargets)) {
      const removedCount = err.partialTargets.reduce((acc, t) => acc + (t.removed?.length ?? 0), 0);
      const materializedCount = err.partialTargets.reduce((acc, t) => acc + (t.materialized?.length ?? 0), 0);
      if (removedCount > 0 || materializedCount > 0) {
        const label = err.removedSource?.label || payload.sourceId.trim();
        tryAppendHistoryEntry({
          verb: "external-remove",
          summary: formatPartialRemoveSummary(
            label,
            removedCount,
            materializedCount,
            `登记移除失败：${err.code || err.message || "未知错误"}`,
          ),
          restorable: false,
        });
      }
    }
    throw err;
  }

  let historyEntry = null;
  let historyWarning = null;
  if (!dryRun) {
    const removedCount = res.targets.reduce((acc, t) => acc + (t.removed?.length ?? 0), 0);
    const materializedCount = res.targets.reduce((acc, t) => acc + (t.materialized?.length ?? 0), 0);
    if (res.ok || removedCount > 0 || materializedCount > 0) {
      let summary;
      if (res.ok) {
        const parts = [];
        if (uninstall) parts.push(`同步清理 ${removedCount} 个未修改副本`);
        if (materializedCount > 0) parts.push(`转独立安装 ${materializedCount} 处`);
        const suffix = parts.length > 0 ? `（${parts.join("，")}）` : "";
        summary = `解绑外部技能源 ${res.removedSource.label}${suffix}`;
      } else {
        summary = formatPartialRemoveSummary(
          res.removedSource.label,
          removedCount,
          materializedCount,
          res.registryConflict || res.error || "登记未移除",
        );
      }
      ({ historyEntry, historyWarning } = tryAppendHistoryEntry({
        verb: "external-remove",
        summary,
        restorable: false,
      }));
    }
  }

  return {
    ...res,
    historyEntry,
    ...(historyWarning ? { historyWarning } : {}),
  };
}

export function getPresetsApi() {
  return {
    ok: true,
    presets: listPresets({ home: userHome() }),
  };
}

export function savePresetApi(payload = {}) {
  const home = userHome();
  const preset = saveCustomPreset({
    id: payload?.id,
    title: payload?.title,
    blurb: payload?.blurb ?? "",
    skills: payload?.skills,
    home,
  });
  const { historyEntry, historyWarning } = tryAppendHistoryEntry({
    verb: "preset-save",
    summary: `保存自定义预设「${preset.title}」(${preset.id}) · 共 ${preset.skillCount} 个技能`,
    restorable: false,
  });
  return {
    ok: true,
    preset,
    presets: listPresets({ home }),
    historyEntry,
    ...(historyWarning ? { historyWarning } : {}),
  };
}

export function deletePresetApi(payload = {}) {
  const home = userHome();
  const res = deleteCustomPreset({
    id: payload?.id,
    home,
  });
  const { historyEntry, historyWarning } = tryAppendHistoryEntry({
    verb: "preset-delete",
    summary: `删除自定义预设 ${res.deletedId}`,
    restorable: false,
  });
  return {
    ok: true,
    deletedId: res.deletedId,
    presets: listPresets({ home }),
    historyEntry,
    ...(historyWarning ? { historyWarning } : {}),
  };
}

export function applyPresetApi(payload = {}) {
  if (payload?.dryRun !== undefined && typeof payload.dryRun !== "boolean") {
    throw httpError(400, "dryRun 必须是布尔值", "bad_request");
  }
  if (payload?.sync !== undefined && typeof payload.sync !== "boolean") {
    throw httpError(400, "sync 必须是布尔值", "bad_request");
  }
  const { agents, projectDir } = normalizeExternalApiScope(payload ?? {});
  const dryRun = Boolean(payload?.dryRun);
  const sync = Boolean(payload?.sync);
  const expectedPreview = dryRun ? null : requirePreview(payload?.preview, "缺少预览摘要 preview，请先生成预设安装预览");
  const home = userHome();

  const res = applyPreset({
    fillMissing: payload?.fillMissing,
    installMode: payload?.installMode,
    id: payload?.id,
    agents,
    projectDir,
    sync,
    dryRun,
    expectedPreview,
    home,
  });

  let historyEntry = null;
  let historyWarning = null;
  if (!dryRun) {
    const createdCount = res.targets.reduce((acc, t) => acc + t.created.length + t.repaired.length, 0);
    const removedCount = res.targets.reduce((acc, t) => acc + t.removed.length, 0);
    const materializedCount = res.targets.reduce((acc, t) => acc + (t.materialized?.length ?? 0), 0);
    const mutatedCount = createdCount + removedCount + materializedCount;
    if (mutatedCount > 0) {
      const failedTargets = res.targets.filter((t) => !t.ok).length;
      const protectedCount = res.targets.reduce((acc, t) => acc + t.skippedConflict.length, 0);
      const parts = [`+${createdCount} 副本`];
      if (removedCount > 0) parts.push(`同步移除 ${removedCount} 项`);
      if (materializedCount > 0) parts.push(`转独立安装 ${materializedCount} 处`);
      if (protectedCount > 0) parts.push(`${protectedCount} 项受保护跳过`);
      if (failedTargets > 0) parts.push(`${failedTargets} 个位置失败`);
      ({ historyEntry, historyWarning } = tryAppendHistoryEntry({
        verb: "preset-apply",
        summary: `应用预设「${res.preset.title}」(${res.preset.id}) → ${parts.join("，")}`,
        restorable: false,
      }));
    }
  }

  return {
    ...res,
    historyEntry,
    ...(historyWarning ? { historyWarning } : {}),
  };
}

export function exportProfileApi(payload = {}) {
  const home = userHome();
  const skills =
    payload?.skills !== undefined && payload?.skills !== null
      ? Array.isArray(payload.skills)
        ? payload.skills
        : null
      : null;
  if (payload?.skills !== undefined && payload?.skills !== null && !Array.isArray(payload.skills)) {
    throw httpError(400, "skills 必须是字符串数组", "bad_request");
  }
  const presetIds =
    payload?.presetIds !== undefined && payload?.presetIds !== null
      ? Array.isArray(payload.presetIds)
        ? payload.presetIds
        : null
      : null;
  if (payload?.presetIds !== undefined && payload?.presetIds !== null && !Array.isArray(payload.presetIds)) {
    throw httpError(400, "presetIds 必须是字符串数组", "bad_request");
  }
  const includeCustomPresets =
    payload?.includeCustomPresets !== undefined ? Boolean(payload.includeCustomPresets) : true;
  const includePrivate =
    payload?.includePrivate !== undefined ? Boolean(payload.includePrivate) : false;

  const res = exportProfile({
    skills,
    presetIds,
    includeCustomPresets,
    includePrivate,
    home,
  });
  return {
    ok: true,
    profile: res.profile,
    json: res.json,
    excludedLocalItems: res.excludedLocalItems,
  };
}

export function importProfileApi(payload = {}) {
  if (payload?.dryRun !== undefined && typeof payload.dryRun !== "boolean") {
    throw httpError(400, "dryRun 必须是布尔值", "bad_request");
  }
  if (payload?.profile === undefined || payload?.profile === null || payload?.profile === "") {
    throw httpError(400, "缺少待导入的配置清单内容 profile", "bad_request");
  }
  if (payload?.strict !== undefined && typeof payload.strict !== "boolean") {
    throw httpError(400, "strict 必须是布尔值", "bad_request");
  }
  const { agents, projectDir } = normalizeExternalApiScope(payload ?? {});
  const dryRun = Boolean(payload?.dryRun);
  const strict = Boolean(payload?.strict);
  const expectedPreview = dryRun ? null : requirePreview(payload?.preview, "缺少预览摘要 preview，请先执行清单预检预览");
  const home = userHome();

  const res = importProfile({
    profile: payload.profile,
    agents,
    projectDir,
    installMode: payload?.installMode,
    dryRun,
    strict,
    expectedPreview,
    home,
  });

  let historyEntry = null;
  let historyWarning = null;
  if (!dryRun) {
    const createdCount = res.targets.reduce((acc, t) => acc + t.created.length + t.repaired.length, 0);
    const persistedPresetsCount = res.presetsImported?.length ?? 0;
    const persistedSourcesCount =
      res.ok &&
      (res.externalSources ?? []).length > 0 &&
      (res.installedSkills ?? []).some((n) =>
        (res.externalSources ?? []).some((s) => (s.skills ?? []).some((k) => k.name === n)),
      )
        ? res.externalSources.length
        : 0;
    const anyPersisted = createdCount > 0 || persistedSourcesCount > 0 || persistedPresetsCount > 0;
    if (anyPersisted) {
      const failedTargets = res.targets.filter((t) => !t.ok).length;
      const protectedCount = res.targets.reduce((acc, t) => acc + t.skippedConflict.length, 0);
      const extraNotes = [];
      if (persistedPresetsCount > 0) extraNotes.push(`预设 ${persistedPresetsCount} 个`);
      if (protectedCount > 0) extraNotes.push(`${protectedCount} 项受保护跳过`);
      if (failedTargets > 0) extraNotes.push(`${failedTargets} 个位置失败`);
      const suffix = extraNotes.length > 0 ? `（${extraNotes.join("，")}）` : "";
      ({ historyEntry, historyWarning } = tryAppendHistoryEntry({
        verb: "profile-import",
        summary: `导入配置清单 (${res.format}) · 内置 ${res.builtinSkills.length} 项 + 外部源 ${res.externalSources.length} 个 → +${createdCount} 副本${suffix}`,
        restorable: false,
      }));
    }
  }

  return {
    ...res,
    historyEntry,
    ...(historyWarning ? { historyWarning } : {}),
  };
}
