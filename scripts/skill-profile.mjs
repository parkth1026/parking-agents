#!/usr/bin/env node
/**
 * Shareable `skills-profile.json` Export & Import Engine (#273 AC-2 & AC-3):
 *   - Exports active/selected built-in skills, portable locked external Git sources, and custom presets
 *     with strict `$HOME` / URL-credential privacy scrubbing and `excludedLocalItems` reporting.
 *   - Imports native `skills-profile.json` (`schemaVersion: 1`) and community `skills-lock.json` (`version: 1`)
 *     with ALL-OR-NOTHING preflight validation (JSON schema, path traversal, built-in existence, exact commit
 *     extraction, SHA-256 `artifact`/`files` integrity verification, and Static Doctor) in an isolated temp
 *     staging directory BEFORE writing a single byte to `~/.parking-agents` or any host target directory.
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
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  recordCliLocator,
  resolveAllUniqueLocations,
  userHome,
} from "./agent-registry.mjs";
import {
  classifyExternalSourceInput,
  loadExternalSourcesRegistry,
  resolveExternalWriteTargets,
  saveExternalSourcesRegistry,
} from "./skill-external-sources.mjs";
import { copyBatch } from "./skill-install-batch.mjs";
import { readReceipt, scanTree } from "./skill-install-copy.mjs";
import { discoverRepoSkills, repoRoot as defaultRepoRoot } from "./skill-links.mjs";
import {
  isSafePresetSlug,
  isSafeSkillSlug,
  listPresets,
  loadBuiltInPresets,
  loadCustomPresetsStore,
  saveCustomPreset,
} from "./skill-presets.mjs";
import { isHostMetadata, loadCatalog, normalizePathForCompare } from "./skill-routing.mjs";
import { inspectExternalCandidates } from "./skill-static-doctor.mjs";
import {
  Tier1IntegrityError,
  assertSafeRelPath,
  extractTreeAtCommit,
  fetchCommit,
  fetchRef,
  materializeTier1Skill,
  verifyCachedSkillTree,
} from "./skill-tier1-fetch.mjs";

const OWNER_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const COMMIT_SHA_RE = /^[0-9a-f]{40,64}$/i;
const HEX64_RE = /^[0-9a-f]{64}$/i;

const randomToken = () => `${process.pid}-${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`;

function profileError(status, message, code = "bad_request", extra = {}) {
  return Object.assign(new Error(message), { status, code, ...extra });
}

function writeTextAtomic(filePath, text) {
  const abs = resolve(filePath);
  mkdirSync(dirname(abs), { recursive: true });
  const tmpPath = `${abs}.${randomToken()}.tmp`;
  writeFileSync(tmpPath, text, "utf8");
  renameSync(tmpPath, abs);
}

export function stripUrlCredentials(rawUrl) {
  const trimmed = String(rawUrl ?? "").trim();
  if (!trimmed) return trimmed;

  if (/^(?:https?|ssh|git|file):\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        parsed.username = "";
        parsed.password = "";
      } else {
        parsed.password = "";
        if (parsed.username && parsed.username.toLowerCase() !== "git") {
          parsed.username = "";
        }
      }
      return parsed.toString();
    } catch {
      return trimmed.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/i, "$1");
    }
  }

  // SCP-like syntax: user:token@host:owner/repo.git -> git@host:owner/repo.git or host:owner/repo.git
  if (/^[^/@\s]+:[^/@\s]+@[^:\s]+:.+/i.test(trimmed)) {
    return trimmed.replace(/^([^:@/\s]+):[^@/\s]+@/, (_, user) =>
      user.toLowerCase() === "git" ? "git@" : "",
    );
  }
  return trimmed;
}

function resolveLocalFilesystemGitPath(rawUrl) {
  const trimmed = String(rawUrl ?? "").trim();
  if (!trimmed) return null;
  if (/^file:\/\//i.test(trimmed)) {
    try {
      return resolve(fileURLToPath(trimmed));
    } catch {
      return null;
    }
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) || /^git@[^:]+:/i.test(trimmed)) {
    return null;
  }
  return resolve(trimmed);
}

function isPathInsideHome(candidatePath, home) {
  const normCand = normalizePathForCompare(resolve(candidatePath));
  const normHome = normalizePathForCompare(resolve(home));
  return normCand === normHome || normCand.startsWith(`${normHome}/`);
}

export function assertSerializedProfilePrivacy(serializedJson, home) {
  const absHome = resolve(home);
  const posixHome = absHome.replace(/\\/g, "/");
  const winHome = absHome.replace(/\//g, "\\");
  const jsonEscapedWinHome = JSON.stringify(winHome).slice(1, -1);
  let fileUrlHome = "";
  try {
    fileUrlHome = pathToFileURL(absHome).href;
  } catch {
    fileUrlHome = "";
  }

  const lowerJson = serializedJson.toLowerCase();
  const forbiddenHomeForms = [absHome, posixHome, winHome, jsonEscapedWinHome, fileUrlHome]
    .map((s) => s.trim())
    .filter((s) => s.length > 1);

  for (const form of forbiddenHomeForms) {
    if (lowerJson.includes(form.toLowerCase())) {
      throw profileError(
        500,
        "隐私安全门拦截：导出的配置清单检测到个人主目录路径泄露，已中止导出",
        "privacy_violation",
      );
    }
  }

  if (
    /(?:https?|ssh|git|file):\/\/[^/\s"']+:[^@\s"']+@/i.test(serializedJson) ||
    /https?:\/\/[^/\s"'@]+@/i.test(serializedJson)
  ) {
    throw profileError(
      500,
      "隐私安全门拦截：导出的配置清单检测到 URL 内嵌凭据，已中止导出",
      "privacy_violation",
    );
  }
}

function scanInstalledManagedReceipts(home) {
  const byName = new Map();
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
      const fullDir = join(loc.path, entry.name);
      const lst = lstatSync(fullDir, { throwIfNoEntry: false });
      if (!lst || lst.isSymbolicLink() || !lst.isDirectory()) continue;
      const receipt = readReceipt(fullDir, loc.path, entry.name);
      if (receipt && !byName.has(entry.name)) {
        byName.set(entry.name, { receipt, dir: fullDir });
      }
    }
  }
  return byName;
}

export function exportProfile({
  skills = null,
  presetIds = null,
  includeCustomPresets = true,
  outputPath = null,
  home = userHome(),
  repoRoot = defaultRepoRoot,
} = {}) {
  const allRepoSkills = discoverRepoSkills();
  const repoSkillSet = new Set(allRepoSkills.map((s) => s.name));
  const extReg = loadExternalSourcesRegistry({ home });
  const extSkillToSource = new Map();
  for (const record of extReg.sources) {
    for (const sk of record.skills ?? []) {
      if (sk?.name && !extSkillToSource.has(sk.name)) {
        extSkillToSource.set(sk.name, { record, sk });
      }
    }
  }
  const installedReceipts = scanInstalledManagedReceipts(home);

  const hasExplicitSelection =
    (Array.isArray(skills) && skills.length > 0) ||
    (Array.isArray(presetIds) && presetIds.length > 0);

  const selectedNames = new Set();
  if (hasExplicitSelection) {
    if (skills !== null && skills !== undefined) {
      if (!Array.isArray(skills)) {
        throw profileError(400, "skills 必须是字符串数组", "bad_request");
      }
      for (const s of skills) {
        if (typeof s !== "string" || !isSafeSkillSlug(s)) {
          throw profileError(400, `非法技能名称: ${String(s)}`, "bad_request");
        }
        selectedNames.add(s);
      }
    }
    if (presetIds !== null && presetIds !== undefined) {
      if (!Array.isArray(presetIds)) {
        throw profileError(400, "presetIds 必须是字符串数组", "bad_request");
      }
      const availablePresets = listPresets({ home, repoRoot });
      const presetById = new Map(availablePresets.map((p) => [p.id, p]));
      for (const pid of presetIds) {
        const hit = presetById.get(String(pid ?? "").trim());
        if (!hit) {
          throw profileError(404, `未找到预设: ${String(pid)}`, "not_found");
        }
        for (const sk of hit.skills) selectedNames.add(sk);
      }
    }

    const unknown = [...selectedNames].filter(
      (n) => !repoSkillSet.has(n) && !extSkillToSource.has(n) && !installedReceipts.has(n),
    );
    if (unknown.length > 0) {
      throw profileError(400, `未知技能: ${unknown.join(", ")}`, "bad_request");
    }
  } else {
    for (const name of installedReceipts.keys()) {
      selectedNames.add(name);
    }
  }

  const builtinSkills = [];
  const excludedLocalItems = [];
  const excludedSeen = new Set();
  const pushExcluded = (name, kind, reason) => {
    const key = `${kind}:${name}`;
    if (excludedSeen.has(key)) return;
    excludedSeen.add(key);
    excludedLocalItems.push({ name, kind, reason });
  };

  const selectedBySourceId = new Map();

  for (const name of [...selectedNames].sort((a, b) => a.localeCompare(b))) {
    if (repoSkillSet.has(name)) {
      builtinSkills.push(name);
      continue;
    }

    if (extSkillToSource.has(name)) {
      const { record, sk } = extSkillToSource.get(name);
      if (!selectedBySourceId.has(record.id)) {
        selectedBySourceId.set(record.id, { record, skills: [] });
      }
      selectedBySourceId.get(record.id).skills.push(sk);
      continue;
    }

    const inst = installedReceipts.get(name);
    if (inst) {
      const srcTag = String(inst.receipt.source ?? "");
      if (srcTag.startsWith("local:") && inst.receipt.sourceRef === "adopted") {
        pushExcluded(name, "adopted-local", "本机无损接管的独立本地技能副本，无远端 Git 来源");
      } else if (srcTag.startsWith("parking-agents:")) {
        pushExcluded(name, "retired", "本仓已退役的历史技能副本，当前版本不再内置");
      } else {
        pushExcluded(name, "unregistered-local", "未在外部源注册表登记的本机独立副本");
      }
    }
  }

  const externalSources = [];
  for (const { record, skills: chosenSkills } of selectedBySourceId.values()) {
    if (record.kind === "dir" || record.kind === "archive") {
      const reason =
        record.kind === "archive"
          ? "由本机归档包 (.zip/.skill) 安装，不包含可跨设备拉取的远端 Git 地址"
          : "由本机纯本地目录安装，不包含可跨设备拉取的远端 Git 地址";
      for (const sk of chosenSkills) {
        pushExcluded(sk.name, record.kind, reason);
      }
      continue;
    }

    if (record.kind !== "git" || !record.commit) {
      for (const sk of chosenSkills) {
        pushExcluded(sk.name, String(record.kind ?? "unknown"), "缺少可锁定的 Git 提交版本");
      }
      continue;
    }

    let portableSource = null;
    const trimmedInput = String(record.input ?? "").trim();
    if (
      OWNER_REPO_RE.test(trimmedInput) &&
      !trimmedInput.startsWith("./") &&
      !trimmedInput.startsWith("../") &&
      !/^[a-zA-Z]:/.test(trimmedInput)
    ) {
      portableSource = trimmedInput.replace(/\.git$/i, "");
    } else {
      const candidateUrl = String(record.url ?? trimmedInput).trim();
      const localFsPath = resolveLocalFilesystemGitPath(candidateUrl);
      if (localFsPath && isPathInsideHome(localFsPath, home)) {
        for (const sk of chosenSkills) {
          pushExcluded(sk.name, "local-git", "位于个人主目录内的本地 Git 仓库，已为保护隐私自动剔除");
        }
        continue;
      }
      portableSource = stripUrlCredentials(candidateUrl);
    }

    const lockedSkills = chosenSkills
      .map((sk) => {
        let artifact = sk.artifact ?? null;
        let files = sk.files ?? null;
        if (!artifact || !files) {
          const materialized = materializeTier1Skill(
            {
              name: sk.name,
              sourceId: record.id,
              source: `external:${record.id}/${sk.name}`,
              url: record.url,
              commit: record.commit,
              subdir: sk.subdir ?? ".",
              allowUnlocked: true,
            },
            { home },
          );
          artifact = materialized.expectedArtifact;
          files = materialized.expectedFiles;
        }
        const sortedFiles = Object.fromEntries(
          Object.entries(files).sort(([a], [b]) => a.localeCompare(b)),
        );
        return {
          name: sk.name,
          subdir: sk.subdir ?? ".",
          artifact,
          files: sortedFiles,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    externalSources.push({
      source: portableSource,
      ref: record.ref ?? "HEAD",
      commit: String(record.commit).toLowerCase(),
      skills: lockedSkills,
    });
  }

  externalSources.sort((a, b) => a.source.localeCompare(b.source));
  excludedLocalItems.sort((a, b) => a.name.localeCompare(b.name));

  const portableSkillSet = new Set([
    ...builtinSkills,
    ...externalSources.flatMap((src) => src.skills.map((s) => s.name)),
  ]);

  const exportedPresets = [];
  if (includeCustomPresets) {
    const customStore = loadCustomPresetsStore({ home });
    const filterIds =
      Array.isArray(presetIds) && presetIds.length > 0
        ? new Set(presetIds.map((id) => String(id).trim()))
        : null;
    for (const p of customStore.presets) {
      if (!p || typeof p.id !== "string") continue;
      if (filterIds && !filterIds.has(p.id)) continue;
      const portableMemberSkills = (Array.isArray(p.skills) ? p.skills : []).filter((n) =>
        portableSkillSet.has(n),
      );
      if (portableMemberSkills.length === 0) continue;
      exportedPresets.push({
        id: p.id,
        title: String(p.title ?? p.id).trim(),
        blurb: String(p.blurb ?? "").trim(),
        skills: portableMemberSkills,
      });
    }
  }

  const profile = {
    kind: "parking-skills-profile",
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    builtinSkills,
    externalSources,
    presets: exportedPresets,
    excludedLocalItems,
  };

  const json = `${JSON.stringify(profile, null, 2)}\n`;
  assertSerializedProfilePrivacy(json, home);

  let resolvedOut = null;
  if (outputPath !== null && outputPath !== undefined && String(outputPath).trim() !== "") {
    resolvedOut = resolve(String(outputPath));
    writeTextAtomic(resolvedOut, json);
  }

  return {
    schemaVersion: 1,
    ok: true,
    command: "export",
    outputPath: resolvedOut,
    excludedLocalItems,
    profile,
    json,
  };
}

function normalizeSubdirValue(rawSubdir) {
  if (rawSubdir === undefined || rawSubdir === null || rawSubdir === "" || rawSubdir === ".") {
    return ".";
  }
  if (typeof rawSubdir !== "string") {
    throw profileError(400, `非法外部技能子路径 subdir: ${String(rawSubdir)}`, "bad_request");
  }
  const trimmed = rawSubdir.trim().replace(/\/+$/, "");
  if (!trimmed || trimmed === ".") return ".";
  return assertSafeRelPath(trimmed, "subdir");
}

function normalizeLockSkillPathToSubdir(rawSkillPath) {
  if (rawSkillPath === undefined || rawSkillPath === null || rawSkillPath === "") {
    return null;
  }
  if (typeof rawSkillPath !== "string") {
    throw profileError(400, `非法 skills-lock skillPath: ${String(rawSkillPath)}`, "bad_request");
  }
  let clean = rawSkillPath.trim();
  if (!clean || clean === "." || clean === "SKILL.md" || clean === "./SKILL.md") {
    return ".";
  }
  if (clean.startsWith("./")) clean = clean.slice(2);
  if (clean.endsWith("/SKILL.md")) {
    clean = clean.slice(0, -"/SKILL.md".length);
  }
  if (!clean || clean === ".") return ".";
  return assertSafeRelPath(clean, "skillPath");
}

function parseAndValidateProfileDocument(rawInput, { repoRoot }) {
  let doc = rawInput;
  if (typeof rawInput === "string") {
    try {
      doc = JSON.parse(rawInput);
    } catch (err) {
      throw profileError(400, `配置文件不是合法的 JSON: ${err.message}`, "invalid_json");
    }
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
    throw profileError(400, "配置清单根节点必须是 JSON 对象", "invalid_schema");
  }

  // Branch 1: Community `skills-lock.json` (`version: 1`, `skills: { ... }`)
  if (
    doc.kind !== "parking-skills-profile" &&
    doc.version === 1 &&
    doc.skills &&
    typeof doc.skills === "object" &&
    !Array.isArray(doc.skills)
  ) {
    const grouped = new Map();
    for (const [skillName, entry] of Object.entries(doc.skills)) {
      if (!isSafeSkillSlug(skillName)) {
        throw profileError(400, `配置清单包含非法技能名称: ${String(skillName)}`, "bad_request");
      }
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        throw profileError(400, `skills-lock 条目 '${skillName}' 格式损坏`, "invalid_schema");
      }
      if (typeof entry.source !== "string" || !entry.source.trim() || /[\0\r\n]/.test(entry.source) || entry.source.trim().startsWith("-")) {
        throw profileError(400, `skills-lock 条目 '${skillName}' 缺少合法 Git source`, "bad_request");
      }
      const sourceType = entry.sourceType ? String(entry.sourceType).toLowerCase() : "github";
      if (sourceType === "local" || sourceType === "dir" || sourceType === "archive") {
        throw profileError(
          400,
          `skills-lock 条目 '${skillName}' 为不可移植本地类型 (${sourceType})，拒绝导入`,
          "bad_request",
        );
      }
      const source = entry.source.trim();
      const ref = entry.ref !== undefined && entry.ref !== null ? String(entry.ref).trim() : null;
      if (ref && (/[\0\r\n\s]/.test(ref) || ref.startsWith("-"))) {
        throw profileError(400, `skills-lock 条目 '${skillName}' 包含非法 ref: ${ref}`, "bad_request");
      }
      const commit = entry.commit !== undefined && entry.commit !== null ? String(entry.commit).trim().toLowerCase() : null;
      if (commit && !COMMIT_SHA_RE.test(commit)) {
        throw profileError(400, `skills-lock 条目 '${skillName}' 包含非法 commit SHA: ${commit}`, "bad_request");
      }
      const subdir = normalizeLockSkillPathToSubdir(entry.skillPath);
      let computedHash = null;
      if (entry.computedHash !== undefined && entry.computedHash !== null && String(entry.computedHash).trim() !== "") {
        const cleanHash = String(entry.computedHash).trim().replace(/^sha256:/i, "").toLowerCase();
        if (!HEX64_RE.test(cleanHash)) {
          throw profileError(400, `skills-lock 条目 '${skillName}' 包含非法 computedHash`, "bad_request");
        }
        computedHash = cleanHash;
      }

      const groupKey = `${source}\0${ref ?? ""}\0${commit ?? ""}`;
      if (!grouped.has(groupKey)) {
        grouped.set(groupKey, { source, ref, commit, skills: [] });
      }
      grouped.get(groupKey).skills.push({
        name: skillName,
        subdir,
        artifact: null,
        files: null,
        computedHash,
      });
    }

    return {
      format: "skills-lock",
      builtinSkills: [],
      externalSources: [...grouped.values()],
      presets: [],
    };
  }

  // Branch 2: Native `skills-profile.json`
  const isNativeCandidate =
    doc.kind === "parking-skills-profile" ||
    Object.hasOwn(doc, "builtinSkills") ||
    Object.hasOwn(doc, "externalSources");

  if (!isNativeCandidate || doc.schemaVersion !== 1) {
    throw profileError(
      400,
      "无法识别或不支持的配置清单格式：仅支持 skills-profile.json (schemaVersion: 1) 或 skills-lock.json (version: 1)",
      "invalid_schema",
    );
  }

  if (doc.builtinSkills !== undefined && !Array.isArray(doc.builtinSkills)) {
    throw profileError(400, "builtinSkills 必须是字符串数组", "invalid_schema");
  }
  if (doc.externalSources !== undefined && !Array.isArray(doc.externalSources)) {
    throw profileError(400, "externalSources 必须是数组", "invalid_schema");
  }
  if (doc.presets !== undefined && !Array.isArray(doc.presets)) {
    throw profileError(400, "presets 必须是数组", "invalid_schema");
  }

  const builtinSkills = [];
  const seenBuiltins = new Set();
  for (const name of doc.builtinSkills ?? []) {
    if (typeof name !== "string" || !isSafeSkillSlug(name)) {
      throw profileError(400, `配置清单包含非法内置技能名称: ${String(name)}`, "bad_request");
    }
    if (!seenBuiltins.has(name)) {
      seenBuiltins.add(name);
      builtinSkills.push(name);
    }
  }

  const externalSources = [];
  for (const [srcIdx, rawSrc] of (doc.externalSources ?? []).entries()) {
    if (!rawSrc || typeof rawSrc !== "object" || Array.isArray(rawSrc)) {
      throw profileError(400, `externalSources[${srcIdx}] 格式损坏`, "invalid_schema");
    }
    if (
      typeof rawSrc.source !== "string" ||
      !rawSrc.source.trim() ||
      /[\0\r\n]/.test(rawSrc.source) ||
      rawSrc.source.trim().startsWith("-")
    ) {
      throw profileError(400, `externalSources[${srcIdx}] 缺少合法 source`, "bad_request");
    }
    const ref = rawSrc.ref !== undefined && rawSrc.ref !== null ? String(rawSrc.ref).trim() : "HEAD";
    if (!ref || /[\0\r\n\s]/.test(ref) || ref.startsWith("-")) {
      throw profileError(400, `externalSources[${srcIdx}] 包含非法 Git ref: ${String(rawSrc.ref)}`, "bad_request");
    }
    if (typeof rawSrc.commit !== "string" || !COMMIT_SHA_RE.test(rawSrc.commit.trim())) {
      throw profileError(
        400,
        `externalSources[${srcIdx}] 缺少有效的锁定 commit SHA: ${String(rawSrc.commit)}`,
        "bad_request",
      );
    }
    const commit = rawSrc.commit.trim().toLowerCase();

    if (!Array.isArray(rawSrc.skills) || rawSrc.skills.length === 0) {
      throw profileError(400, `externalSources[${srcIdx}].skills 必须是非空数组`, "invalid_schema");
    }

    const parsedSkills = [];
    for (const [skIdx, rawSk] of rawSrc.skills.entries()) {
      if (!rawSk || typeof rawSk !== "object" || Array.isArray(rawSk)) {
        throw profileError(400, `externalSources[${srcIdx}].skills[${skIdx}] 格式损坏`, "invalid_schema");
      }
      if (typeof rawSk.name !== "string" || !isSafeSkillSlug(rawSk.name)) {
        throw profileError(
          400,
          `externalSources[${srcIdx}] 包含非法外部技能名称: ${String(rawSk.name)}`,
          "bad_request",
        );
      }
      let subdir;
      try {
        subdir = normalizeSubdirValue(rawSk.subdir);
      } catch (err) {
        throw profileError(400, `非法外部技能路径 (${rawSk.name}): ${err.message}`, "bad_request");
      }

      let artifact = null;
      if (rawSk.artifact !== undefined && rawSk.artifact !== null) {
        const cleanArt = String(rawSk.artifact).trim().replace(/^sha256:/i, "").toLowerCase();
        if (!HEX64_RE.test(cleanArt)) {
          throw profileError(
            400,
            `SHA-256 mismatch: 外部技能 '${rawSk.name}' 的 artifact 哈希格式非法 (${String(rawSk.artifact)})`,
            "integrity_error",
          );
        }
        artifact = `sha256:${cleanArt}`;
      }

      let files = null;
      if (rawSk.files !== undefined && rawSk.files !== null) {
        if (typeof rawSk.files !== "object" || Array.isArray(rawSk.files) || Object.keys(rawSk.files).length === 0) {
          throw profileError(400, `外部技能 '${rawSk.name}' 的 files 哈希表格式非法`, "invalid_schema");
        }
        files = {};
        for (const [relPath, fileHash] of Object.entries(rawSk.files)) {
          let safeRel;
          try {
            safeRel = assertSafeRelPath(relPath, "files entry");
          } catch (err) {
            throw profileError(400, `非法外部技能文件路径 (${rawSk.name}): ${err.message}`, "bad_request");
          }
          const cleanHex = String(fileHash ?? "").trim().replace(/^sha256:/i, "").toLowerCase();
          if (!HEX64_RE.test(cleanHex)) {
            throw profileError(
              400,
              `SHA-256 mismatch: 外部技能 '${rawSk.name}' 文件 '${safeRel}' 哈希格式非法`,
              "integrity_error",
            );
          }
          files[safeRel] = cleanHex;
        }
      }

      if (!artifact && !files) {
        throw profileError(
          400,
          `SHA-256 mismatch: 外部技能 '${rawSk.name}' 缺少锁定的 artifact 或 files 校验哈希`,
          "integrity_error",
        );
      }

      parsedSkills.push({
        name: rawSk.name,
        subdir,
        artifact,
        files,
        computedHash: null,
      });
    }

    externalSources.push({
      source: rawSrc.source.trim(),
      ref,
      commit,
      skills: parsedSkills,
    });
  }

  const builtInPresetIdsLower = new Set(loadBuiltInPresets({ repoRoot }).map((p) => p.id.toLowerCase()));
  const presets = [];
  for (const [pIdx, rawPreset] of (doc.presets ?? []).entries()) {
    if (!rawPreset || typeof rawPreset !== "object" || Array.isArray(rawPreset)) {
      throw profileError(400, `presets[${pIdx}] 格式损坏`, "invalid_schema");
    }
    if (typeof rawPreset.id !== "string" || !isSafePresetSlug(rawPreset.id)) {
      throw profileError(400, `配置清单包含非法预设 ID: ${String(rawPreset.id)}`, "bad_request");
    }
    if (builtInPresetIdsLower.has(rawPreset.id.toLowerCase())) {
      throw profileError(400, `配置清单预设 ID '${rawPreset.id}' 与内置预设冲突`, "bad_request");
    }
    const title = typeof rawPreset.title === "string" ? rawPreset.title.trim() : "";
    if (!title) {
      throw profileError(400, `预设 '${rawPreset.id}' 缺少标题 title`, "bad_request");
    }
    if (!Array.isArray(rawPreset.skills) || rawPreset.skills.length === 0) {
      throw profileError(400, `预设 '${rawPreset.id}' 的 skills 必须是非空数组`, "bad_request");
    }
    const cleanSkills = [];
    const seen = new Set();
    for (const skName of rawPreset.skills) {
      if (typeof skName !== "string" || !isSafeSkillSlug(skName)) {
        throw profileError(400, `预设 '${rawPreset.id}' 包含非法技能名: ${String(skName)}`, "bad_request");
      }
      if (!seen.has(skName)) {
        seen.add(skName);
        cleanSkills.push(skName);
      }
    }
    presets.push({
      id: rawPreset.id,
      title,
      blurb: typeof rawPreset.blurb === "string" ? rawPreset.blurb.trim() : "",
      skills: cleanSkills,
    });
  }

  return {
    format: "parking-skills-profile",
    builtinSkills,
    externalSources,
    presets,
  };
}

function discoverSubdirInExtractedRepo(repoRootDir, skillName) {
  const rootMd = join(repoRootDir, "SKILL.md");
  if (existsSync(rootMd) && lstatSync(rootMd).isFile()) {
    return ".";
  }
  const matches = [];
  const walk = (dir, depth) => {
    if (depth > 3) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      if (entry.name.startsWith(".") && entry.name !== ".agents" && entry.name !== ".claude") continue;
      const abs = join(dir, entry.name);
      const lst = lstatSync(abs);
      if (lst.isSymbolicLink() || !lst.isDirectory()) continue;
      const md = join(abs, "SKILL.md");
      if (existsSync(md) && lstatSync(md).isFile()) {
        const rel = relative(repoRootDir, abs).split(sep).join("/");
        if (basename(abs) === skillName) {
          matches.push(rel);
        } else {
          const text = readFileSync(md, "utf8");
          const m = text.match(/^---\r?\n[\s\S]*?^name:\s*["']?([^"'\r\n]+)["']?/m);
          if (m && m[1].trim() === skillName) {
            matches.push(rel);
          }
        }
      } else {
        walk(abs, depth + 1);
      }
    }
  };
  walk(repoRootDir, 1);
  if (matches.length === 0) {
    throw profileError(400, `外部源仓库中未找到技能 '${skillName}'`, "bad_request");
  }
  return matches[0];
}

function mergeDoctorReports(perSourceReports, platform) {
  const allSkills = [];
  const allFrontmatter = [];
  const allToolWarnings = [];
  const allExecutables = [];
  const allCollisions = [];
  let blockerCount = 0;
  let warningCount = 0;

  const fold = (n) =>
    platform === "win32" || platform === "darwin" ? n.normalize("NFC").toLowerCase() : n.normalize("NFC");
  const seenAcrossProfile = new Set();

  for (const rep of perSourceReports) {
    blockerCount += rep.summary.blockers;
    warningCount += rep.summary.warnings;
    allFrontmatter.push(...(rep.frontmatter ?? []));
    allToolWarnings.push(...(rep.toolNameWarnings ?? []));
    allExecutables.push(...(rep.executables ?? []));
    allCollisions.push(...(rep.collisions ?? []));

    for (const sk of rep.skills ?? []) {
      const key = fold(sk.name);
      if (seenAcrossProfile.has(key)) {
        const dup = { skill: sk.name, kind: "duplicate-in-source", name: sk.name };
        allCollisions.push(dup);
        sk.collisions.push(dup);
        sk.blocked = true;
        sk.status = "blocked";
        blockerCount += 1;
      }
      seenAcrossProfile.add(key);
      allSkills.push(sk);
    }
  }

  const blocked = allSkills.some((s) => s.blocked);
  const status = blocked ? "blocked" : warningCount > 0 ? "warn" : "ok";
  return {
    ok: !blocked,
    blocked,
    status,
    summary: {
      status,
      totalCandidates: allSkills.length,
      blockers: blockerCount,
      warnings: warningCount,
      toolNameWarnings: allToolWarnings.length,
      executables: allExecutables.length,
      collisions: allCollisions.length,
    },
    frontmatter: allFrontmatter,
    toolNameWarnings: allToolWarnings,
    executables: allExecutables,
    collisions: allCollisions,
    skills: allSkills,
  };
}

export function importProfile({
  profile = null,
  filePath = null,
  agents = null,
  target = null,
  projectDir = null,
  dryRun = false,
  home = userHome(),
  cwd = process.cwd(),
  repoRoot = defaultRepoRoot,
  githubBaseUrl = undefined,
  platform = process.platform,
} = {}) {
  if (typeof dryRun !== "boolean") {
    throw profileError(400, "dryRun 必须是布尔值", "bad_request");
  }

  let rawInput = profile;
  if (filePath !== null && filePath !== undefined && String(filePath).trim() !== "") {
    const absFile = resolve(cwd, String(filePath));
    if (!existsSync(absFile)) {
      throw profileError(404, `未找到配置文件: ${String(filePath)}`, "not_found");
    }
    rawInput = readFileSync(absFile, "utf8");
  }
  if (rawInput === null || rawInput === undefined || rawInput === "") {
    throw profileError(400, "缺少待导入的配置清单内容或文件路径", "bad_request");
  }

  // Step 1 & 2: Parse JSON + validate schema & path traversal BEFORE any fetch or disk write
  const parsed = parseAndValidateProfileDocument(rawInput, { repoRoot });
  const targetScope = resolveExternalWriteTargets({ agents, target, projectDir, home, cwd });

  // Step 3: Validate built-in skills against repository & delegated list BEFORE any fetch or disk write
  const allRepoSkills = discoverRepoSkills();
  const repoByName = new Map(allRepoSkills.map((s) => [s.name, s]));
  const delegatedByName = new Map(loadCatalog().delegated.map((d) => [d.name, d]));

  for (const bName of parsed.builtinSkills) {
    if (delegatedByName.has(bName)) {
      throw profileError(400, `配置清单包含不支持直接写入的委托技能: ${bName}`, "bad_request");
    }
    if (!repoByName.has(bName)) {
      throw profileError(400, `配置清单包含未知内置技能: ${bName}`, "bad_request");
    }
  }

  // Validate preset skill references before any fetch/write
  const existingExtReg = loadExternalSourcesRegistry({ home });
  const knownSkillUniverse = new Set([
    ...repoByName.keys(),
    ...parsed.externalSources.flatMap((s) => s.skills.map((k) => k.name)),
    ...existingExtReg.sources.flatMap((s) => (s.skills ?? []).map((k) => k.name)),
  ]);
  for (const preset of parsed.presets) {
    const unknownInPreset = preset.skills.filter((n) => !knownSkillUniverse.has(n));
    if (unknownInPreset.length > 0) {
      throw profileError(
        400,
        `导入预设 '${preset.id}' 引用了未知技能: ${unknownInPreset.join(", ")}`,
        "bad_request",
      );
    }
  }

  // Step 4: Isolated Staging Preflight — Git fetch, tree extract, strict SHA-256 verification & Static Doctor
  const tempWorkRoot = mkdtempSync(join(tmpdir(), "pskills-profile-import-"));
  const stagingCacheRoot = join(tempWorkRoot, "tier1-cache");

  try {
    const builtInAndDelegatedNames = [...repoByName.keys(), ...delegatedByName.keys()];
    const stagedSources = [];
    const perSourceDoctorReports = [];
    const stagedExternalResolvedSkills = [];

    for (const [srcIdx, extSrc] of parsed.externalSources.entries()) {
      let classified;
      try {
        classified = classifyExternalSourceInput(extSrc.source, {
          cwd,
          githubBaseUrl,
          ref: extSrc.ref || extSrc.commit || "HEAD",
        });
      } catch (err) {
        throw profileError(400, `外部技能源 '${extSrc.source}' 无效: ${err.message}`, "bad_request");
      }
      if (classified.kind !== "git") {
        throw profileError(
          400,
          `配置清单仅允许导入可复现的 Git 外部源，拒绝非 Git 类型 (${classified.kind}): ${extSrc.source}`,
          "bad_request",
        );
      }

      const fetched = extSrc.commit
        ? fetchCommit({ url: classified.url, commit: extSrc.commit, cacheRoot: stagingCacheRoot })
        : fetchRef({ url: classified.url, ref: extSrc.ref || "HEAD", cacheRoot: stagingCacheRoot });

      let fullRepoExtractDir = null;
      const sourceCandidates = [];
      const verifiedSkillSpecs = [];

      for (const [skIdx, sk] of extSrc.skills.entries()) {
        let resolvedSubdir = sk.subdir;
        if (resolvedSubdir === null) {
          if (!fullRepoExtractDir) {
            fullRepoExtractDir = join(tempWorkRoot, `full-repo-${srcIdx}`);
            extractTreeAtCommit({
              bareDir: fetched.bareDir,
              commit: fetched.commit,
              destDir: fullRepoExtractDir,
              subdir: ".",
            });
          }
          resolvedSubdir = discoverSubdirInExtractedRepo(fullRepoExtractDir, sk.name);
        }

        const candDir = join(tempWorkRoot, `cand-${srcIdx}-${skIdx}-${sk.name}`);
        extractTreeAtCommit({
          bareDir: fetched.bareDir,
          commit: fetched.commit,
          destDir: candDir,
          subdir: resolvedSubdir,
        });

        // Strict SHA-256 verification BEFORE any write to user home or host targets!
        const verified = verifyCachedSkillTree(candDir, {
          files: sk.files,
          artifact: sk.artifact,
          requireSkillMd: true,
        });

        if (sk.computedHash) {
          const actualArtHex = verified.artifact.replace(/^sha256:/i, "").toLowerCase();
          const skillMdSha = verified.files.find((f) => f.path === "SKILL.md")?.sha256 ?? "";
          if (sk.computedHash !== actualArtHex && sk.computedHash !== skillMdSha) {
            throw new Tier1IntegrityError(
              `SHA-256 mismatch for ${sk.name}: expected computedHash ${sk.computedHash}, got ${actualArtHex}`,
            );
          }
        }

        const lockedFiles = Object.fromEntries(verified.files.map((f) => [f.path, f.sha256]));
        const extSourceTag = `external:${classified.sourceId}/${sk.name}`;

        sourceCandidates.push({
          name: sk.name,
          folderName: sk.name,
          subdir: resolvedSubdir,
          dir: candDir,
        });

        verifiedSkillSpecs.push({
          name: sk.name,
          subdir: resolvedSubdir,
          artifact: verified.artifact,
          files: lockedFiles,
        });

        stagedExternalResolvedSkills.push({
          name: sk.name,
          tier: 1,
          source: extSourceTag,
          sourceRef: fetched.commit,
          upstreamHash: fetched.commit,
          rulesHash: null,
          dir: candDir,
          manifest: verified.files.map((f) => f.path),
          expectedFiles: lockedFiles,
          expectedArtifact: verified.artifact,
        });
      }

      const docReport = inspectExternalCandidates({
        candidates: sourceCandidates,
        builtInNames: builtInAndDelegatedNames,
        targets: targetScope.targets,
        sourceId: classified.sourceId,
        platform,
      });
      perSourceDoctorReports.push(docReport);

      stagedSources.push({
        classified,
        url: fetched.normalizedUrl,
        ref: extSrc.ref ?? "HEAD",
        commit: fetched.commit,
        skills: verifiedSkillSpecs,
      });
    }

    const doctor = mergeDoctorReports(perSourceDoctorReports, platform);
    const previewSources = stagedSources.map((s) => ({
      id: s.classified.sourceId,
      source: s.classified.input,
      label: s.classified.label,
      ref: s.ref,
      commit: s.commit,
      skills: s.skills.map((k) => ({ name: k.name, subdir: k.subdir, artifact: k.artifact })),
    }));

    if (doctor.blocked) {
      if (dryRun) {
        return {
          schemaVersion: 1,
          ok: false,
          blocked: true,
          dryRun: true,
          command: "import",
          format: parsed.format,
          builtinSkills: parsed.builtinSkills,
          externalSources: previewSources,
          presetsToImport: parsed.presets,
          doctor,
          targets: [],
        };
      }
      throw profileError(
        409,
        "导入前静态体检未通过（存在重名冲突或 SKILL.md 元数据阻断），未写入任何目标目录",
        "conflict",
        {
          ok: false,
          blocked: true,
          doctor,
          targets: [],
        },
      );
    }

    const selectedBuiltinEntries = parsed.builtinSkills.map((n) => repoByName.get(n));
    const allSelectedNames = [
      ...parsed.builtinSkills,
      ...stagedExternalResolvedSkills.map((s) => s.name),
    ];

    // Step 5: dryRun preview — zero writes to ~/.parking-agents or host target directories
    if (dryRun) {
      const cache = new Map();
      const targetResults = [];
      let anyFailure = false;
      const previewBatchAll = [...selectedBuiltinEntries, ...stagedExternalResolvedSkills];

      for (const loc of targetScope.targets) {
        const rows = copyBatch({
          target: loc.path,
          all: previewBatchAll,
          selected: allSelectedNames,
          verb: "install",
          dryRun: true,
          cache,
          root: repoRoot,
          sweepRetired: false,
          platform,
        });
        if (rows.failures.length > 0 || rows.skippedSource.length > 0) {
          anyFailure = true;
        }
        targetResults.push({
          key: loc.key,
          locationIds: loc.locationIds ?? [],
          path: loc.path,
          display: loc.display,
          created: rows.created,
          repaired: rows.repaired,
          kept: rows.kept,
          removed: rows.removed,
          skippedConflict: rows.skippedConflict,
          skippedSource: rows.skippedSource,
          skipped: rows.skipped,
          ok: rows.failures.length === 0,
          error: rows.failures.join(", ") || null,
        });
      }

      return {
        schemaVersion: 1,
        ok: !anyFailure,
        blocked: false,
        dryRun: true,
        command: "import",
        format: parsed.format,
        builtinSkills: parsed.builtinSkills,
        externalSources: previewSources,
        presetsToImport: parsed.presets,
        doctor,
        targets: targetResults,
      };
    }

    // Step 6: 100% preflight passed & dryRun=false -> materialize into user Tier-1 cache, install to targets, persist registries
    const materializedExternalSkills = [];
    for (const s of stagedSources) {
      for (const sk of s.skills) {
        const materialized = materializeTier1Skill(
          {
            name: sk.name,
            sourceId: s.classified.sourceId,
            source: `external:${s.classified.sourceId}/${sk.name}`,
            url: s.url,
            commit: s.commit,
            subdir: sk.subdir,
            files: sk.files,
            artifact: sk.artifact,
          },
          { home },
        );
        materializedExternalSkills.push(materialized);
      }
    }

    const batchAll = [...selectedBuiltinEntries, ...materializedExternalSkills];
    const cache = new Map();
    const targetResults = [];
    let anyFailure = false;

    for (const loc of targetScope.targets) {
      const rows = copyBatch({
        target: loc.path,
        all: batchAll,
        selected: allSelectedNames,
        verb: "install",
        dryRun: false,
        cache,
        root: repoRoot,
        sweepRetired: false,
        platform,
      });
      if (rows.failures.length > 0 || rows.skippedSource.length > 0) {
        anyFailure = true;
      }
      targetResults.push({
        key: loc.key,
        locationIds: loc.locationIds ?? [],
        path: loc.path,
        display: loc.display,
        created: rows.created,
        repaired: rows.repaired,
        kept: rows.kept,
        removed: rows.removed,
        skippedConflict: rows.skippedConflict,
        skippedSource: rows.skippedSource,
        skipped: rows.skipped,
        ok: rows.failures.length === 0,
        error: rows.failures.join(", ") || null,
      });
    }

    if (stagedSources.length > 0) {
      const now = new Date().toISOString();
      const reg = loadExternalSourcesRegistry({ home });
      for (const s of stagedSources) {
        const existingIdx = reg.sources.findIndex((r) => r.id === s.classified.sourceId);
        const prev = existingIdx >= 0 ? reg.sources[existingIdx] : null;
        const mergedSkillsMap = new Map((prev?.skills ?? []).map((k) => [k.name, k]));
        for (const sk of s.skills) mergedSkillsMap.set(sk.name, sk);

        const mergedTargetsMap = new Map((prev?.targets ?? []).map((t) => [t.key, t]));
        for (const t of targetScope.targets) {
          mergedTargetsMap.set(t.key, {
            key: t.key,
            path: t.path,
            display: t.display,
            locationIds: t.locationIds ?? [],
          });
        }

        const record = {
          id: s.classified.sourceId,
          kind: "git",
          label: s.classified.label,
          input: s.classified.input,
          url: s.url,
          ref: s.ref,
          commit: s.commit,
          skills: [...mergedSkillsMap.values()],
          scope: targetScope.scope,
          projectDir: targetScope.projectDir ?? prev?.projectDir ?? null,
          targets: [...mergedTargetsMap.values()],
          addedAt: prev?.addedAt ?? now,
          updatedAt: now,
        };
        if (existingIdx >= 0) reg.sources[existingIdx] = record;
        else reg.sources.push(record);
      }
      saveExternalSourcesRegistry(reg, { home });
    }

    const presetsImported = [];
    for (const preset of parsed.presets) {
      const saved = saveCustomPreset({
        id: preset.id,
        title: preset.title,
        blurb: preset.blurb,
        skills: preset.skills,
        home,
        repoRoot,
      });
      presetsImported.push(saved);
    }

    if (!anyFailure) {
      recordCliLocator({ repoRoot, home });
    }

    return {
      schemaVersion: 1,
      ok: !anyFailure,
      blocked: false,
      dryRun: false,
      command: "import",
      format: parsed.format,
      builtinSkills: parsed.builtinSkills,
      externalSources: previewSources,
      installedSkills: allSelectedNames,
      presetsToImport: parsed.presets,
      presetsImported,
      doctor,
      targets: targetResults,
    };
  } finally {
    rmSync(tempWorkRoot, { recursive: true, force: true });
  }
}
