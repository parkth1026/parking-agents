import { inspect, installSkill, planInstall, resolveSkillDir, uninstallSkill } from "../../../scripts/skill-install-copy.mjs";
import { scanCopies } from "./copy-ops.mjs";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import {
  SETS,
  discoverRepoSkills,
  installSkills,
  repoRoot,
  repoSources,
  uninstallSkills,
} from "../../../scripts/skill-links.mjs";
import {
  AGENTS,
  SHARED_PROMPT_AGENTS,
  SKILL_LOCATIONS,
  deriveDefaultAgentIdsFromDetections,
  detectAgent,
  displayHomePath,
  findPromptAgent,
  findSkillLocation,
  resolveInstructionPath,
  resolveLocationInfo,
  resolveLocationPath,
  userHome,
} from "../../../scripts/agent-registry.mjs";
import {
  buildEnrichedCatalogAndSkills,
  executeRoutedSkillPlan,
  isHostMetadata,
  isValidSkillEntryName,
  normalizePathForCompare,
  resolveSingleSkillIconFile,
} from "../../../scripts/skill-routing.mjs";
import { movePathSafe, removeSkillEntries, scanSkillDir, timestamp, uniqueBackupPath } from "./skill-ops.mjs";

const PROMPT_READ_LIMIT = 2 * 1024 * 1024;
const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);

const httpError = (status, message, code, extra = {}) =>
  Object.assign(new Error(message), { status, code, ...extra });
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

let cachedSkillDirByName = null;

export const backupRoot = () =>
  process.env.PARKING_AGENTS_BACKUP_DIR || join(userHome(), ".parking-agents", "backups");

function historyFilePath() {
  return join(backupRoot(), "history.json");
}

function atomicReplaceFile(destPath, writeTmp) {
  mkdirSync(dirname(destPath), { recursive: true });
  const tmp = join(dirname(destPath), `.${basename(destPath)}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`);
  try {
    writeTmp(tmp);
    renameSync(tmp, destPath);
  } finally {
    rmSync(tmp, { force: true });
  }
}

function loadHistoryRecords() {
  const file = historyFilePath();
  if (!existsSync(file)) return [];
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveHistoryRecords(records) {
  atomicReplaceFile(historyFilePath(), (tmp) => {
    writeFileSync(tmp, `${JSON.stringify(records, null, 2)}\n`, "utf8");
  });
}

function pruneHistoryRecords(records, cap = 200) {
  if (records.length <= cap) return records;
  const head = records.slice(0, cap);
  const tailRestorable = records.slice(cap).filter((r) => r.restorable && !r.restored);
  return [...head, ...tailRestorable];
}

function appendHistoryEntry({ verb, summary, restorable = false, restorePayload = null }) {
  const records = loadHistoryRecords();
  const now = new Date();
  const id = `hist_${now.toISOString().slice(0, 10).replace(/-/g, "")}_${randomBytes(4).toString("hex")}`;
  const entry = {
    id,
    at: now.toISOString(),
    verb,
    summary,
    restorable: Boolean(restorable),
    restored: false,
    restoredAt: null,
    restorePayload: restorable ? restorePayload : null,
  };
  records.unshift(entry);
  saveHistoryRecords(pruneHistoryRecords(records, 200));
  return publicHistoryView(entry);
}

function publicHistoryView(entry) {
  const { restorePayload: _omit, ...rest } = entry;
  return rest;
}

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
    st = statSync(path);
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
  const { catalog, skills } = buildEnrichedCatalogAndSkills();
  cachedSkillDirByName = new Map(skills.map((s) => [s.name, s.dir]));

  const metaCache = new Map();
  const repoSkills = skills.map(({ _iconFile: _omitIcon, _declared, ...rest }) => {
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
  const locations = SKILL_LOCATIONS.map((loc) => {
    const info = resolveLocationInfo(loc, home);
    let scan = scanByKey.get(info.normalizedKey);
    if (!scan) {
      scan = scanSkillDir(info.path, { sources: repoSources, metaCache });
      scan.copies = scan.exists ? scanCopies(info.path, scan.entries, skills, cache) : [];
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
  const bRoot = backupRoot();
  return {
    scannedAt: new Date().toISOString(),
    platform: process.platform,
    home,
    backupRoot: bRoot,
    backupDisplay: displayHomePath(bRoot, home),
    repo: { root: repoRoot, skills: repoSkills },
    catalog,
    sets: Object.fromEntries(Object.entries(SETS).map(([k, v]) => [k, { excludes: v }])),
    locations,
    agents,
    sharedPrompts,
    defaultAgents,
    history,
  };
}

function resolveRepoSkillDir(skillName) {
  if (!cachedSkillDirByName?.has(skillName)) {
    cachedSkillDirByName = new Map(discoverRepoSkills().map((s) => [s.name, s.dir]));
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
  const skillDir = resolveRepoSkillDir(skillName);
  if (!skillDir) {
    throw httpError(404, `未找到技能: ${skillName}`, "not_found");
  }
  const mdPath = join(skillDir, "SKILL.md");
  if (!existsSync(mdPath)) {
    throw httpError(404, `技能 ${skillName} 缺少 SKILL.md`, "not_found");
  }
  return {
    name: skillName,
    source: relative(repoRoot, mdPath).replace(/\\/g, "/"),
    content: readFileSync(mdPath, "utf8"),
  };
}

function locationById(id) {
  const loc = findSkillLocation(id);
  if (!loc) throw httpError(400, `未知技能目录: ${id}`, "bad_request");
  return loc;
}

function captureLogs(fn) {
  const lines = [];
  const push = (...args) => lines.push(args.join(" "));
  const prev = { log: console.log, warn: console.warn, error: console.error };
  console.log = push;
  console.warn = push;
  console.error = push;
  try {
    return { result: fn(), lines };
  } finally {
    Object.assign(console, prev);
  }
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
  if (result.verb === "uninstall") {
    const removedCount = result.targets.reduce((acc, t) => acc + t.removed.length, 0);
    const restorableCount = Array.isArray(_restoreCopies) ? _restoreCopies.length : 0;
    const retiredRemoved = Math.max(0, removedCount - restorableCount);
    const retiredNote = retiredRemoved > 0 ? `（含 ${retiredRemoved} 个已退役副本不可恢复）` : "";
    historyEntry = appendHistoryEntry({
      verb: "uninstall",
      summary: `卸载 ${result.skills.length} 个技能 · 共从 ${okTargets.length} 个位置移除 ${removedCount} 个本仓副本${retiredNote}`,
      restorable: restorableCount > 0 && retiredRemoved === 0,
      restorePayload:
        restorableCount > 0 && retiredRemoved === 0
          ? { type: "uninstall-copies", copies: _restoreCopies }
          : null,
    });
  } else {
    const createdCount = result.targets.reduce((acc, t) => acc + t.created.length + t.repaired.length, 0);
    const skippedCount = result.targets.reduce((acc, t) => acc + t.skippedConflict.length, 0);
    const sweptCount = result.targets.reduce((acc, t) => acc + t.removed.length, 0);
    const label = result.verb === "sync-set" ? `按 ${result.set} 档整档同步` : `安装 ${result.skills.length} 个技能`;
    const extras = [
      `+${createdCount} 副本`,
      ...(sweptCount ? [`清理套档外 ${sweptCount} 项`] : []),
      ...(skippedCount ? [`${skippedCount} 项受保护`] : []),
      ...(badTargets.length ? [`${badTargets.length} 位置失败`] : []),
    ].join("，");
    historyEntry = appendHistoryEntry({
      verb: "install",
      summary: `${label} → ${okTargets.length} 个位置完成（${extras}）`,
      restorable: false,
    });
  }

  return { ...result, historyEntry };
}

function validateSkillEntryName(skillName) {
  if (!isValidSkillEntryName(skillName) || isHostMetadata(skillName)) {
    throw httpError(400, `非法技能名称: ${skillName}`, "bad_request");
  }
}

export function fixDirectoryIssue({ kind, locationId, skillName, preview } = {}) {
  validateSkillEntryName(skillName);
  const loc = resolveLocationInfo(locationById(locationId), userHome());
  const owner = AGENTS.find(a => a.ownLocationId === loc.id);
  const repo = discoverRepoSkills().find(s => s.name === skillName);
  if (kind !== "duplicate-remove" || loc.shared || owner?.writeMode !== "shared" || !repo)
    throw httpError(400, "仅可移除与共享副本一致的受管重复安装，其他条目请先核对路径", "bad_request");
  const skill = resolveSkillDir(repo.dir, { name: skillName });
  const shared = resolveLocationPath("shared");
  const cache = new Map();
  const st = inspect(loc.path, skillName, skill, cache);
  if (normalizePathForCompare(shared) === normalizePathForCompare(loc.path) ||
      st.state !== "synced" || st.preview !== preview || inspect(shared, skillName, skill, cache).state !== "synced")
    throw httpError(409, "预览已变化或两处副本未同步", "conflict");
  const result = applyAgentSkills({ verb: "uninstall", agents: [], skills: [skillName], onlyKeys: [loc.normalizedKey],
    previews: { [loc.normalizedKey]: { [skillName]: `uninstall/${preview}` } } });
  if (!result.targets[0]?.removed.length) throw httpError(409, "副本受保护", "conflict");
  return { ok: true, kind, locationId, skillName, historyEntry: result.historyEntry };
}

export function restoreHistoryEntry({ historyId } = {}) {
  if (!historyId || typeof historyId !== "string") {
    throw httpError(400, "缺少 historyId", "bad_request");
  }
  const records = loadHistoryRecords();
  const idx = records.findIndex((r) => r.id === historyId);
  if (idx === -1) {
    throw httpError(404, `未找到历史记录: ${historyId}`, "not_found");
  }
  const entry = records[idx];
  if (!entry.restorable || entry.restored || !entry.restorePayload) {
    throw httpError(409, "该历史记录不可恢复或已经执行过恢复", "restore_conflict");
  }

  const payload = entry.restorePayload;
  let detail = "";

  if (payload.type === "uninstall-copies") {
    const repo = discoverRepoSkills();
    const cache = new Map();
    const jobs = payload.copies.map(item => {
      const targetRoot = resolveLocationPath(locationById(item.locationId));
      const src = repo.find(s => s.name === item.skillName);
      if (!src || targetRoot !== item.locationPath || src.dir !== item.targetDir)
        throw httpError(409, "安装位置或来源已变化", "restore_conflict");
      const skill = resolveSkillDir(src.dir, { name: src.name, includeUntracked: item.included, excludeUntracked: item.excluded });
      const plan = planInstall({ targetRoot, skill, cache });
      if (plan.action !== "install" || plan.artifact !== item.artifact)
        throw httpError(409, "来源已变化或安装位置已被占用", "restore_conflict");
      return { targetRoot, skill, expectedPreview: plan.preview };
    });
    const done = [];
    try {
      for (const job of jobs) {
        const result = installSkill(job);
        if (result.action !== "installed") throw httpError(409, result.reasons.join(", "), "restore_conflict");
        done.push(job);
      }
    } catch (err) {
      for (const { targetRoot, skill } of done) uninstallSkill({ targetRoot, skill, name: skill.name });
      throw err;
    }
    detail = `已恢复 ${done.length} 个安装副本`;
  } else if (payload.type === "restore-backup-dir") {
    validateSkillEntryName(payload.skillName);
    const root = resolveLocationPath(locationById(payload.locationId));
    const target = join(root, payload.skillName);
    if (root !== payload.locationPath || lstatExists(target) ||
        dirname(payload.backupPath) !== join(backupRoot(), "skills", payload.locationId))
      throw httpError(409, "请先核对原安装位置和备份目录", "restore_conflict");
    movePathSafe(payload.backupPath, target);
    detail = `已恢复 ${payload.skillName}`;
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
      );
    }
    atomicReplaceFile(payload.path, (tmp) => {
      copyFileSync(payload.backupPath, tmp);
    });
    detail = `已从备份恢复 ${displayHomePath(payload.path)}`;
  } else {
    throw httpError(400, `未知恢复载荷类型: ${payload.type}`, "bad_request");
  }

  records[idx] = {
    ...entry,
    restored: true,
    restoredAt: new Date().toISOString(),
  };
  saveHistoryRecords(records);

  return {
    ok: true,
    restoredHistoryId: historyId,
    detail,
  };
}

export function installToLocations({ locations, skills = null, set = "default", dryRun = false } = {}) {
  if (!Array.isArray(locations) || locations.length === 0) throw httpError(400, "locations 不能为空", "bad_request");
  if (skills !== null && (!Array.isArray(skills) || skills.length === 0)) {
    throw httpError(400, "skills 必须是非空数组或省略", "bad_request");
  }
  if (!(set in SETS)) throw httpError(400, `未知套档: ${set}`, "bad_request");
  return {
    results: locations.map((id) => {
      const loc = locationById(id);
      const { result, lines } = captureLogs(() =>
        installSkills({
          sources: repoSources,
          target: resolveLocationPath(loc),
          labelBase: repoRoot,
          dryRun,
          skillNames: skills,
          excludeCategories: skills ? [] : SETS[set],
        }),
      );
      return { location: id, ...result, log: lines };
    }),
  };
}

export function removeFromLocation({ location, names, dryRun = false } = {}) {
  if (!Array.isArray(names) || names.length === 0) throw httpError(400, "names 不能为空", "bad_request");
  const loc = locationById(location);
  return { location, ...removeSkillEntries({ target: resolveLocationPath(loc), names, dryRun }) };
}

export function uninstallRepoFromLocations({ locations, dryRun = false } = {}) {
  if (!Array.isArray(locations) || locations.length === 0) throw httpError(400, "locations 不能为空", "bad_request");
  return {
    results: locations.map((id) => {
      const loc = locationById(id);
      const { result, lines } = captureLogs(() =>
        uninstallSkills({ sources: repoSources, target: resolveLocationPath(loc), dryRun }),
      );
      return { location: id, ...result, log: lines };
    }),
  };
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
      { currentSha256: before.sha256 },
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

  atomicReplaceFile(writePath, (tmp) => {
    writeFileSync(tmp, outBuf);
  });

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
  const historyEntry = appendHistoryEntry({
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

  return { ...after, backup, historyEntry };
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
      if (!isValidSkillEntryName(skillName)) {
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
