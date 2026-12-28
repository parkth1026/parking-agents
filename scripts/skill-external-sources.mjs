#!/usr/bin/env node
/**
 * User-space external skill source materializer, pure-Node ZIP/Skill archive extractor,
 * user registry (`<home>/.parking-agents/sources.json`), and receipt-backed installer (#272).
 *
 * Pure Node built-in modules only — zero external dependencies, zero mutation of repository files.
 */

import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { inflateRawSync, crc32 as zlibCrc32 } from "node:zlib";
import {
  displayHomePath,
  normalizeLocationKey,
  resolveAllUniqueLocations,
  resolveLocationInfo,
  resolveTargetScope,
  userHome,
} from "./agent-registry.mjs";
import { fetchUpdate, prefetchUpdates, remoteKey, updateJobs } from "./skill-update-prefetch.mjs";
import {
  assertExpectedPreview,
  computePreviewDigest,
  computeTargetSlotDigest,
  pinTargetDirectories,
  pinnedSlotId,
  projectDoctorPreview,
  stalePreviewError,
  summarizeTargetRows,
} from "./skill-confirmation.mjs";
import { randomToken, renameWithRetry, withDirLock, writeJsonAtomic } from "./skill-fs-primitives.mjs";
import { copyBatch, skipRow } from "./skill-install-batch.mjs";
import { pinReaders, removeManagedEntry } from "./skill-removal.mjs";
import { inspectManagedLink } from "./skill-install-mode.mjs";
import { fileId, isSafeDirEntryName, isValidManagedSkillName, normalizePathForCompare, physicalPath, samePhysicalPath } from "./skill-paths.mjs";
import { RECEIPT_FILE, inspect, readReceipt, scanTree } from "./skill-install-copy.mjs";
import { repoRoot as defaultRepoRoot } from "./skill-links.mjs";
import { effectiveRepoRoot, listAvailableRepoSkillMeta, loadCatalog } from "./skill-routing.mjs";
import { inspectExternalCandidates } from "./skill-static-doctor.mjs";
import {
  computeCommitTreeDigests,
  extractTreeAtCommit,
  fetchCommit,
  fetchRef,
  materializeTier1Skill,
  normalizeGitUrl,
  resolveLocalCachedTier1Skill,
  resolveTier1CacheRoot,
  verifyCachedSkillTree,
} from "./skill-tier1-fetch.mjs";

const STRICT_UTF8_DECODER = new TextDecoder("utf8", { fatal: true });

const NAME_RE = /^[a-z0-9][a-z0-9._-]*$/i;
const OWNER_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const WIN_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 4000;

const sha256Hex = (bufOrStr) => createHash("sha256").update(bufOrStr).digest("hex");
const badRequest = (message) => Object.assign(new Error(message), { status: 400, code: "bad_request" });

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(buf) {
  if (typeof zlibCrc32 === "function") return zlibCrc32(buf) >>> 0;
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function hasExecutableSignature(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 2) return false;
  if (bytes[0] === 0x23 && bytes[1] === 0x21) return true; // #!
  if (bytes.length < 4) return false;
  if (bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) return true; // ELF
  const magic = bytes.readUInt32BE(0);
  return (
    magic === 0xfeedface ||
    magic === 0xcefaedfe ||
    magic === 0xfeedfacf ||
    magic === 0xcffaedfe ||
    magic === 0xcafebabe
  );
}

function validateZipEntryRelPath(rawName) {
  if (typeof rawName !== "string" || !rawName) {
    throw badRequest("Unsafe ZIP archive: empty entry path");
  }
  const checkStr = (str) => {
    if (
      str.startsWith("/") ||
      str.startsWith("\\") ||
      str.includes(":") ||
      str.includes("\0") ||
      /[\x00-\x1f<>"|?*]/.test(str)
    ) {
      throw badRequest(`Unsafe ZIP archive (Zip-Slip / illegal characters): ${rawName}`);
    }
  };
  checkStr(rawName);
  const nfcRaw = rawName.normalize("NFC");
  checkStr(nfcRaw);

  const trimmed = nfcRaw.replace(/[\\/]+$/, "");
  if (!trimmed) {
    throw badRequest(`Unsafe ZIP archive: root slash entry '${rawName}'`);
  }
  const segments = trimmed.split(/[\\/]/).map((s) => s.normalize("NFC"));
  for (const seg of segments) {
    if (
      !seg ||
      seg === "." ||
      seg === ".." ||
      /[. ]$/.test(seg) ||
      WIN_RESERVED_RE.test(seg) ||
      seg.toLowerCase() === RECEIPT_FILE.toLowerCase()
    ) {
      throw badRequest(`Unsafe ZIP archive (Zip-Slip path traversal or reserved name): ${rawName}`);
    }
  }
  return segments.join("/").normalize("NFC");
}

/**
 * Pure zero-dependency Node ZIP / .skill extractor reading from the Central Directory.
 * Validates EVERY Central Directory entry (Zip-Slip, Windows reserved device names,
 * UNIX symlink 0o120000 and irregular modes, compression method, uncompressed size & CRC-32)
 * in memory BEFORE creating `destDir` or writing a single byte to disk.
 */
export function extractZipArchive(
  zipInput,
  destDir,
  { maxBytes = MAX_ARCHIVE_BYTES, maxEntries = MAX_ARCHIVE_ENTRIES } = {},
) {
  const buf = Buffer.isBuffer(zipInput) ? zipInput : readFileSync(resolve(zipInput));
  if (buf.length < 22) {
    throw badRequest("Invalid ZIP archive: file too small to contain End of Central Directory");
  }

  const minEocd = Math.max(0, buf.length - 22 - 0xffff);
  let eocdOffset = -1;
  for (let pos = buf.length - 22; pos >= minEocd; pos -= 1) {
    if (buf.readUInt32LE(pos) === 0x06054b50) {
      const commentLen = buf.readUInt16LE(pos + 20);
      if (pos + 22 + commentLen === buf.length) {
        eocdOffset = pos;
        break;
      }
    }
  }
  if (eocdOffset === -1) {
    throw badRequest("Invalid ZIP archive: End of Central Directory signature not found");
  }

  const diskNum = buf.readUInt16LE(eocdOffset + 4);
  const cdStartDisk = buf.readUInt16LE(eocdOffset + 6);
  const totalEntriesOnDisk = buf.readUInt16LE(eocdOffset + 8);
  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  if (diskNum !== 0 || cdStartDisk !== 0 || totalEntriesOnDisk !== totalEntries) {
    throw badRequest("Unsupported multi-disk ZIP archive");
  }
  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw badRequest("Unsupported ZIP64 archive");
  }
  if (totalEntries > maxEntries) {
    throw badRequest(`ZIP archive exceeds maximum entry limit (${maxEntries})`);
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw badRequest("Invalid ZIP archive: Central Directory bounds exceed EOCD");
  }

  // Pass 1: Validate all Central Directory headers & decompress/verify payloads in memory BEFORE disk writes
  const extractedFiles = [];
  const seenPaths = new Set();
  let totalUncompressed = 0;
  let cdPos = cdOffset;

  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (cdPos + 46 > cdOffset + cdSize || buf.readUInt32LE(cdPos) !== 0x02014b50) {
      throw badRequest(`Invalid ZIP archive: corrupt Central Directory entry #${idx}`);
    }

    const flags = buf.readUInt16LE(cdPos + 8);
    const method = buf.readUInt16LE(cdPos + 10);
    const expectedCrc = buf.readUInt32LE(cdPos + 16) >>> 0;
    const compressedSize = buf.readUInt32LE(cdPos + 20);
    const uncompressedSize = buf.readUInt32LE(cdPos + 24);
    const fileNameLen = buf.readUInt16LE(cdPos + 28);
    const extraLen = buf.readUInt16LE(cdPos + 30);
    const commentLen = buf.readUInt16LE(cdPos + 32);
    const diskStart = buf.readUInt16LE(cdPos + 34);
    const externalAttr = buf.readUInt32LE(cdPos + 38) >>> 0;
    const localHeaderOffset = buf.readUInt32LE(cdPos + 42);

    const headerEnd = cdPos + 46 + fileNameLen + extraLen + commentLen;
    if (headerEnd > cdOffset + cdSize) {
      throw badRequest(`Invalid ZIP archive: truncated Central Directory entry #${idx}`);
    }

    if (diskStart === 0xffff || compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localHeaderOffset === 0xffffffff) {
      throw badRequest("Unsupported ZIP64 archive");
    }
    if (diskStart !== 0) {
      throw badRequest(`Unsupported multi-disk ZIP archive (entry #${idx} on disk ${diskStart})`);
    }

    const cdRawNameBytes = buf.subarray(cdPos + 46, cdPos + 46 + fileNameLen);
    let rawName;
    try {
      rawName = STRICT_UTF8_DECODER.decode(cdRawNameBytes);
    } catch {
      throw badRequest(`Invalid ZIP archive: entry #${idx} filename is not valid UTF-8`);
    }
    cdPos = headerEnd;

    if ((flags & 0x1) !== 0) {
      throw badRequest(`Unsupported encrypted ZIP entry: ${rawName}`);
    }

    // Security Gate: check UNIX file type bits in externalAttr BEFORE anything else
    const unixMode = (externalAttr >>> 16) & 0xffff;
    const unixFileType = unixMode & 0o170000;
    if (unixFileType === 0o120000) {
      throw badRequest(`Unsafe ZIP archive: symbolic link entry '${rawName}' (mode 0o120000) is forbidden`);
    }
    if (unixFileType !== 0 && unixFileType !== 0o100000 && unixFileType !== 0o040000) {
      throw badRequest(
        `Unsafe ZIP archive: irregular UNIX file mode (0o${unixMode.toString(8)}) on '${rawName}'`,
      );
    }

    const relPath = validateZipEntryRelPath(rawName);
    const isDir =
      rawName.endsWith("/") ||
      rawName.endsWith("\\") ||
      unixFileType === 0o040000 ||
      (unixFileType === 0 && (externalAttr & 0x10) !== 0 && uncompressedSize === 0);

    // Always validate Local File Header magic, bounds, and encryption bit for EVERY entry
    if (localHeaderOffset + 30 > cdOffset || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw badRequest(`Invalid ZIP archive: corrupt Local File Header for '${relPath}'`);
    }
    const localFlags = buf.readUInt16LE(localHeaderOffset + 6);
    if ((localFlags & 0x1) !== 0) {
      throw badRequest(`Unsupported encrypted ZIP entry: ${relPath}`);
    }
    const localMethod = buf.readUInt16LE(localHeaderOffset + 8);
    if (localMethod !== method) {
      throw badRequest(`Invalid ZIP archive: Local File Header method mismatch for '${relPath}'`);
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataStart > cdOffset || dataEnd > cdOffset) {
      throw badRequest(`Invalid ZIP archive: compressed payload out of bounds for '${relPath}'`);
    }
    const localNameBytes = buf.subarray(localHeaderOffset + 30, localHeaderOffset + 30 + localNameLen);
    if (Buffer.compare(localNameBytes, cdRawNameBytes) !== 0) {
      throw new Error(`Invalid ZIP archive: Local File Header filename mismatch for '${relPath}'`);
    }

    const topSeg = relPath.split("/")[0];
    if (topSeg === "__MACOSX" || basename(relPath) === ".DS_Store") {
      continue;
    }
    if (isDir) {
      continue;
    }

    if (method !== 0 && method !== 8) {
      throw badRequest(`Unsupported ZIP compression method ${method} on '${relPath}'`);
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > maxBytes) {
      throw badRequest(`ZIP archive exceeds maximum uncompressed size (${maxBytes} bytes)`);
    }

    const nfcRelPath = relPath.normalize("NFC");
    const foldKey =
      process.platform === "win32" || process.platform === "darwin"
        ? nfcRelPath.toLowerCase()
        : nfcRelPath;
    if (seenPaths.has(foldKey)) {
      throw badRequest(`Duplicate file path in ZIP archive: ${nfcRelPath}`);
    }
    seenPaths.add(foldKey);

    const compressedSlice = buf.subarray(dataStart, dataEnd);
    let bytes;
    if (method === 0) {
      bytes = Buffer.from(compressedSlice);
    } else {
      try {
        bytes = inflateRawSync(compressedSlice, { maxOutputLength: uncompressedSize + 1 });
      } catch (err) {
        throw badRequest(`Invalid ZIP archive: deflate decompression failed for '${relPath}': ${err.message}`);
      }
    }

    if (bytes.length !== uncompressedSize) {
      throw badRequest(
        `Invalid ZIP archive: uncompressed size mismatch for '${relPath}' (expected ${uncompressedSize}, got ${bytes.length})`,
      );
    }
    const actualCrc = computeCrc32(bytes);
    if (actualCrc !== expectedCrc) {
      throw badRequest(
        `Invalid ZIP archive: CRC-32 mismatch for '${relPath}' (expected 0x${expectedCrc.toString(16)}, got 0x${actualCrc.toString(16)})`,
      );
    }

    const executable = (unixMode & 0o111) !== 0 || hasExecutableSignature(bytes);
    extractedFiles.push({ relPath, bytes, executable });
  }

  // Pass 2: Write validated files to destDir
  mkdirSync(destDir, { recursive: true });
  for (const file of extractedFiles) {
    const outPath = join(destDir, ...file.relPath.split("/"));
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, file.bytes);
    if (process.platform !== "win32" && file.executable) {
      chmodSync(outPath, 0o755);
    }
  }

  return extractedFiles.map((f) => ({ path: f.relPath, size: f.bytes.length, executable: f.executable }));
}

function sanitizeSlug(raw, fallback = "external-skill") {
  const cleaned = String(raw ?? "")
    .trim()
    .replace(/\.(?:git|zip|skill)$/i, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
  return cleaned && NAME_RE.test(cleaned) ? cleaned : fallback;
}

function deriveRepoSlugFromUrl(url) {
  const clean = String(url ?? "").trim().replace(/[\\/]+$/, "").replace(/\.git$/i, "");
  const parts = clean.split(/[/:\\]/).filter(Boolean);
  return sanitizeSlug(parts[parts.length - 1] ?? "repo");
}

function isBareOrExplicitGitDir(dirPath, explicitRef) {
  const hasBareMarkers =
    existsSync(join(dirPath, "HEAD")) &&
    existsSync(join(dirPath, "objects")) &&
    !existsSync(join(dirPath, "SKILL.md"));
  if (hasBareMarkers) return true;
  if (explicitRef && (existsSync(join(dirPath, ".git")) || existsSync(join(dirPath, "HEAD")))) {
    return true;
  }
  return false;
}

export function classifyExternalSourceInput(
  rawInput,
  { cwd = process.cwd(), githubBaseUrl, ref = null } = {},
) {
  if (typeof rawInput !== "string" || !rawInput.trim()) {
    throw badRequest("缺少外部技能源地址或路径");
  }
  const trimmed = rawInput.trim();
  if (trimmed.startsWith("-") || /[\0\r\n]/.test(trimmed)) {
    throw badRequest(`非法外部技能源参数: ${trimmed}`);
  }

  if (/^[A-Za-z0-9+.-]+::/.test(trimmed)) {
    throw badRequest(`不支持的 Git 传输协议: ${trimmed}`);
  }
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(trimmed) && !/^(?:https?|ssh|git|file):\/\//i.test(trimmed)) {
    throw badRequest(`不支持的外部技能源协议: ${trimmed}`);
  }

  const isRemoteScheme = /^(?:https?|ssh|git|file):\/\//i.test(trimmed) || /^git@[A-Za-z0-9._-]+:[^\s:][^\s]*$/i.test(trimmed);
  const lowerExt = extname(trimmed).toLowerCase();

  // 1. .zip / .skill archive path
  if (!isRemoteScheme && (lowerExt === ".zip" || lowerExt === ".skill")) {
    const absPath = resolve(cwd, trimmed);
    if (!existsSync(absPath) || !statSync(absPath).isFile()) {
      throw badRequest(`未找到归档文件: ${trimmed}`);
    }
    const stem = sanitizeSlug(basename(absPath, extname(absPath)));
    const sourceId = `archive-${stem}-${sha256Hex(absPath).slice(0, 8)}`.toLowerCase();
    return {
      kind: "archive",
      input: trimmed,
      archivePath: absPath,
      url: null,
      label: basename(absPath),
      defaultName: stem,
      sourceId,
    };
  }

  // 2. Existing local filesystem directory (or local bare/git repo)
  if (!isRemoteScheme) {
    const candidatePath = resolve(cwd, trimmed);
    if (existsSync(candidatePath)) {
      const st = statSync(candidatePath);
      if (st.isDirectory()) {
        if (isBareOrExplicitGitDir(candidatePath, ref)) {
          const slug = deriveRepoSlugFromUrl(candidatePath);
          const sourceId = `git-${slug}-${sha256Hex(candidatePath).slice(0, 8)}`.toLowerCase();
          return {
            kind: "git",
            input: trimmed,
            url: candidatePath,
            label: basename(candidatePath),
            defaultName: slug,
            sourceId,
          };
        }
        const slug = sanitizeSlug(basename(candidatePath));
        const sourceId = `dir-${slug}-${sha256Hex(candidatePath).slice(0, 8)}`.toLowerCase();
        return {
          kind: "dir",
          input: trimmed,
          dirPath: candidatePath,
          url: null,
          label: basename(candidatePath),
          defaultName: slug,
          sourceId,
        };
      }
      throw badRequest(`不支持的外部技能源文件类型（仅支持目录、.zip 或 .skill）: ${trimmed}`);
    }
  }

  // 3. owner/repo shorthand
  if (!isRemoteScheme && OWNER_REPO_RE.test(trimmed) && !trimmed.startsWith("./") && !trimmed.startsWith("../")) {
    const [owner, rawRepo] = trimmed.split("/");
    const repoClean = rawRepo.replace(/\.git$/i, "");
    if (owner !== "." && owner !== ".." && repoClean && repoClean !== "." && repoClean !== "..") {
      const baseRaw = String(
        githubBaseUrl ?? process.env.PARKING_AGENTS_GITHUB_BASE_URL ?? "https://github.com",
      )
        .trim()
        .replace(/[\\/]+$/, "");
      let expandedUrl;
      if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(baseRaw) && !/^git@[^:]+:/i.test(baseRaw)) {
        const absBase = resolve(cwd, baseRaw);
        const dotGitCandidate = join(absBase, owner, `${repoClean}.git`);
        const plainCandidate = join(absBase, owner, repoClean);
        expandedUrl = !existsSync(dotGitCandidate) && existsSync(plainCandidate)
          ? plainCandidate
          : dotGitCandidate;
      } else {
        expandedUrl = `${baseRaw}/${owner}/${repoClean}.git`;
      }
      const slug = sanitizeSlug(`${owner}-${repoClean}`);
      const sourceId = `gh-${slug}-${sha256Hex(`${owner}/${repoClean}`).slice(0, 8)}`.toLowerCase();
      return {
        kind: "git",
        input: trimmed,
        url: expandedUrl,
        label: `${owner}/${repoClean}`,
        defaultName: sanitizeSlug(repoClean),
        sourceId,
      };
    }
  }

  // 4. Full Git URL
  if (isRemoteScheme) {
    normalizeGitUrl(trimmed);
    const slug = deriveRepoSlugFromUrl(trimmed);
    const sourceId = `git-${slug}-${sha256Hex(trimmed).slice(0, 8)}`.toLowerCase();
    return {
      kind: "git",
      input: trimmed,
      url: trimmed,
      label: trimmed,
      defaultName: slug,
      sourceId,
    };
  }

  throw badRequest(`无法识别或未找到外部技能源: ${trimmed}`);
}

export function externalSourcesRegistryPath(home = userHome()) {
  return join(resolve(home), ".parking-agents", "sources.json");
}

export function externalLibraryRoot(home = userHome()) {
  return join(resolve(home), ".parking-agents", "library");
}

export function resolveLibrarySnapshotDir(home, sourceId, skillName, snapshotId = null) {
  const sourceRoot = join(externalLibraryRoot(home), sourceId);
  if (snapshotId === null || snapshotId === undefined || snapshotId === "") {
    return join(sourceRoot, skillName);
  }
  if (typeof snapshotId !== "string" || !isSafeDirEntryName(snapshotId)) {
    throw badRequest(`非法的本地快照版本标识: ${String(snapshotId)}`);
  }
  return join(sourceRoot, ".snapshots", snapshotId, skillName);
}

export function loadExternalSourcesRegistry({ home = userHome() } = {}) {
  const filePath = externalSourcesRegistryPath(home);
  if (!existsSync(filePath)) {
    return { schemaVersion: 1, sources: [] };
  }
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8"));
    if (parsed?.schemaVersion === 1 && Array.isArray(parsed.sources)) {
      return parsed;
    }
  } catch {
    // Fallback to empty registry if corrupt
  }
  return { schemaVersion: 1, sources: [] };
}

export function withExternalSourcesRegistryLock({ home = userHome(), timeoutMs = 2000 } = {}, fn) {
  const lockDir = join(dirname(externalSourcesRegistryPath(home)), ".sources.lock");
  return withDirLock(
    lockDir,
    {
      timeoutMs,
      code: "registry_conflict",
      status: 409,
      busyMessage: "外部来源登记锁正被其他进程占用，请稍后重试",
      invalidMessage: "外部来源登记锁路径异常，请检查 ~/.parking-agents/.sources.lock",
    },
    fn,
  );
}

export function saveExternalSourcesRegistry(registry, { home = userHome() } = {}) {
  return withExternalSourcesRegistryLock({ home }, () => {
    const filePath = externalSourcesRegistryPath(home);
    writeJsonAtomic(filePath, {
      schemaVersion: 1,
      sources: Array.isArray(registry?.sources) ? registry.sources : [],
    });
  });
}

export function upsertExternalSourcesRegistry(
  entries,
  { home = userHome(), now = new Date().toISOString() } = {},
) {
  const list = Array.isArray(entries) ? entries : [entries];
  const hasApplied = list.some((entry) => entry && (entry.skills ?? []).some((sk) => !entry.held?.has(sk.name)));
  if (!hasApplied) {
    return { changed: false, registry: loadExternalSourcesRegistry({ home }) };
  }

  return withExternalSourcesRegistryLock({ home }, () => {
    const reg = loadExternalSourcesRegistry({ home });
    let changed = false;

    for (const entry of list) {
      if (!entry) continue;
      const applied = (entry.skills ?? []).filter((sk) => !entry.held?.has(sk.name));
      if (!applied.length) continue;

      const existingIdx = reg.sources.findIndex((r) => r.id === entry.id);
      const prev = existingIdx >= 0 ? reg.sources[existingIdx] : null;
      const mergedSkillsMap = new Map((prev?.skills ?? []).map((sk) => [sk.name, sk]));
      for (const sk of applied) {
        const prevSk = mergedSkillsMap.get(sk.name);
        const nextSk =
          sk.snapshotId === undefined && prevSk?.snapshotId !== undefined
            ? { ...sk, snapshotId: prevSk.snapshotId }
            : sk;
        mergedSkillsMap.set(sk.name, nextSk);
      }

      const mergedTargetsMap = new Map((prev?.targets ?? []).map((t) => [t.key, t]));
      for (const t of entry.targets ?? []) {
        mergedTargetsMap.set(t.key, {
          key: t.key,
          path: t.path,
          display: t.display,
          locationIds: t.locationIds ?? [],
        });
      }

      const record = {
        id: entry.id,
        kind: entry.kind,
        label: entry.label,
        input: entry.input,
        dirPath: entry.dirPath ?? prev?.dirPath ?? null,
        url: entry.url ?? null,
        ref: entry.ref ?? null,
        commit: entry.commit ?? null,
        skills: [...mergedSkillsMap.values()],
        scope: entry.scope,
        projectDir: entry.projectDir ?? prev?.projectDir ?? null,
        targets: [...mergedTargetsMap.values()],
        addedAt: prev?.addedAt ?? now,
        updatedAt: now,
      };
      if (existingIdx >= 0) reg.sources[existingIdx] = record;
      else reg.sources.push(record);
      changed = true;
    }

    if (changed) {
      saveExternalSourcesRegistry(reg, { home });
    }
    return { changed, registry: reg };
  });
}

function parseFrontmatterName(mdText) {
  const clean = String(mdText ?? "").replace(/^\uFEFF/, "");
  const fmMatch = clean.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!fmMatch) return null;
  for (const line of fmMatch[1].split(/\r?\n/)) {
    const m = line.match(/^name:\s*(.+)$/);
    if (!m) continue;
    const val = m[1].trim().replace(/^["']|["']$/g, "").trim();
    if (val && NAME_RE.test(val) && !val.endsWith(".")) return val;
  }
  return null;
}

function copyCleanDirectoryTree(srcDir, destDir) {
  const IGNORED_DIRS = new Set([".git", "node_modules", "__MACOSX", ".skill-install"]);
  mkdirSync(destDir, { recursive: true });

  const walk = (curSrc, curDest) => {
    for (const entry of readdirSync(curSrc, { withFileTypes: true })) {
      if (IGNORED_DIRS.has(entry.name) || entry.name === RECEIPT_FILE || entry.name === ".DS_Store") {
        continue;
      }
      const srcPath = join(curSrc, entry.name);
      const destPath = join(curDest, entry.name);
      const lst = lstatSync(srcPath);
      if (lst.isSymbolicLink()) {
        throw badRequest(`Unsafe symbolic link in external skill source: ${relative(srcDir, srcPath)}`);
      }
      if (lst.isDirectory()) {
        mkdirSync(destPath, { recursive: true });
        walk(srcPath, destPath);
      } else if (lst.isFile()) {
        copyFileSync(srcPath, destPath);
        if (process.platform !== "win32") {
          const bytes = readFileSync(srcPath);
          if ((lst.mode & 0o111) !== 0 || hasExecutableSignature(bytes)) {
            chmodSync(destPath, 0o755);
          }
        }
      } else {
        throw badRequest(`Unsupported non-regular file in external skill source: ${relative(srcDir, srcPath)}`);
      }
    }
  };
  walk(srcDir, destDir);
}

function discoverExternalCandidates(rootDir, { defaultName, requestedSkills = null } = {}) {
  const IGNORED = new Set([".git", "node_modules", "__MACOSX", ".skill-install"]);
  const ALLOWED_DOT_PARENTS = new Set([".agents", ".claude"]);
  const candidates = [];

  const rootSkillMd = join(rootDir, "SKILL.md");
  const rootMdLst = lstatSync(rootSkillMd, { throwIfNoEntry: false });
  if (rootMdLst?.isFile()) {
    const fmName = parseFrontmatterName(readFileSync(rootSkillMd, "utf8"));
    candidates.push({
      name: fmName ?? sanitizeSlug(defaultName),
      folderName: sanitizeSlug(defaultName),
      subdir: ".",
      dir: rootDir,
    });
  } else {
    const walk = (dir, depth) => {
      if (depth > 3) return;
      const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (IGNORED.has(entry.name)) continue;
        if (entry.name.startsWith(".") && !ALLOWED_DOT_PARENTS.has(entry.name)) continue;
        const abs = join(dir, entry.name);
        const lst = lstatSync(abs);
        if (lst.isSymbolicLink()) {
          throw badRequest(`Unsafe symbolic link inside external source: ${relative(rootDir, abs)}`);
        }
        if (!lst.isDirectory()) continue;

        const skillMd = join(abs, "SKILL.md");
        const mdLst = lstatSync(skillMd, { throwIfNoEntry: false });
        if (mdLst) {
          if (mdLst.isSymbolicLink() || !mdLst.isFile()) {
            throw badRequest(`Unsafe non-regular SKILL.md inside external source: ${relative(rootDir, skillMd)}`);
          }
          const relSubdir = relative(rootDir, abs).split(sep).join("/");
          const fmName = parseFrontmatterName(readFileSync(skillMd, "utf8"));
          candidates.push({
            name: fmName ?? sanitizeSlug(entry.name),
            folderName: entry.name,
            subdir: relSubdir,
            dir: abs,
          });
        } else {
          walk(abs, depth + 1);
        }
      }
    };
    walk(rootDir, 1);
  }

  if (candidates.length === 0) {
    if (Array.isArray(requestedSkills) && requestedSkills.length > 0) {
      throw badRequest(`外部源中未找到任何有效技能（请求: ${requestedSkills.join(", ")}）`);
    }
    return [
      {
        name: sanitizeSlug(defaultName),
        folderName: sanitizeSlug(defaultName),
        subdir: ".",
        dir: rootDir,
      },
    ];
  }

  if (Array.isArray(requestedSkills) && requestedSkills.length > 0) {
    const reqList = [...new Set(requestedSkills.map((s) => String(s).trim()).filter(Boolean))];
    const missing = [];
    const selected = [];
    const seen = new Set();
    for (const req of reqList) {
      const hit = candidates.find((c) => c.name === req || c.folderName === req);
      if (!hit) {
        missing.push(req);
      } else if (!seen.has(hit.subdir)) {
        seen.add(hit.subdir);
        selected.push(hit);
      }
    }
    if (missing.length > 0) {
      throw badRequest(
        `外部源中未找到指定技能: ${missing.join(", ")}（可用: ${candidates.map((c) => c.name).join(", ")}）`,
      );
    }
    return selected;
  }

  return candidates;
}

export function buildExternalResolvedSkill({
  name,
  sourceId,
  dir,
  sourceRef,
  files,
  artifact,
  manifest = null,
  subdir = undefined,
}) {
  return {
    name,
    tier: 1,
    source: `external:${sourceId}/${name}`,
    sourceRef,
    upstreamHash: sourceRef,
    rulesHash: null,
    dir,
    manifest: manifest ?? Object.keys(files),
    expectedFiles: files,
    expectedArtifact: artifact,
    ...(subdir !== undefined ? { subdir } : {}),
  };
}

export function materializeRegisteredExternalSkill({
  record,
  sk,
  home = userHome(),
  dryRun = false,
  tempCacheRoot = undefined,
  allowFetch = true,
  onMissingSnapshot = null,
}) {
  if (dryRun && !tempCacheRoot) {
    throw new Error("dryRun requires tempCacheRoot");
  }
  const extSourceTag = `external:${record.id}/${sk.name}`;
  if (record.kind === "git") {
    const buildSpec = (commit, extra = {}) => ({
      name: sk.name,
      sourceId: record.id,
      source: extSourceTag,
      url: record.url,
      commit,
      subdir: sk.subdir ?? ".",
      files: sk.files ?? null,
      artifact: sk.artifact ?? null,
      ...extra,
    });
    const resolveLocal = (commit) => {
      if (!dryRun) return resolveLocalCachedTier1Skill(buildSpec(commit), { home, readOnly: false });
      return (
        resolveLocalCachedTier1Skill(buildSpec(commit), { home, readOnly: true }) ??
        resolveLocalCachedTier1Skill(buildSpec(commit), {
          home,
          readOnly: true,
          extractCacheRoot: tempCacheRoot,
        })
      );
    };
    if (allowFetch) {
      if (dryRun) {
        const localCommit =
          resolveVerifiedExternalSkillCommit(record, sk, { home, allowFetch: false }) ?? sk.commit ?? record.commit;
        const cached = resolveLocal(localCommit);
        if (cached) return cached;
      }
      const cacheRootToUse = dryRun ? tempCacheRoot : resolveTier1CacheRoot({ home });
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
        buildSpec(verifiedCommit, { allowUnlocked: !sk.files && !sk.artifact }),
        { cacheRoot: cacheRootToUse, home },
      );
    }
    const verifiedCommit = resolveVerifiedExternalSkillCommit(record, sk, { home }) ?? sk.commit ?? record.commit;
    return resolveLocal(verifiedCommit);
  }

  const snapDir = resolveLibrarySnapshotDir(home, record.id, sk.name, sk.snapshotId ?? null);
  if (!existsSync(join(snapDir, "SKILL.md"))) {
    return onMissingSnapshot ? onMissingSnapshot({ record, sk, snapDir }) : null;
  }
  const scanned = scanTree(snapDir, { strict: true });
  const fileMap = Object.fromEntries(scanned.files.map((f) => [f.path, f.sha256]));
  return buildExternalResolvedSkill({
    name: sk.name,
    sourceId: record.id,
    dir: snapDir,
    sourceRef: scanned.artifact,
    files: fileMap,
    artifact: scanned.artifact,
    manifest: scanned.files.map((f) => f.path),
  });
}

export function resolveRegisteredExternalSkill(
  skillName,
  expectedReceiptSource = null,
  { home = userHome() } = {},
) {
  if (!skillName || typeof skillName !== "string") return null;
  const reg = loadExternalSourcesRegistry({ home });
  for (const record of reg.sources) {
    for (const sk of record.skills ?? []) {
      if (sk?.name !== skillName) continue;
      const extSourceTag = `external:${record.id}/${sk.name}`;
      if (expectedReceiptSource && expectedReceiptSource !== extSourceTag) continue;
      try {
        const resolved = materializeRegisteredExternalSkill({ record, sk, home, allowFetch: false });
        if (resolved) return resolved;
      } catch {
        continue;
      }
    }
  }
  return null;
}

export function persistLibrarySkillSnapshot(candidateDir, { home, sourceId, skillName }) {
  const { dir, snapshotId, files, manifest, artifact } = persistLibrarySkillSnapshots(
    [{ dir: candidateDir, sourceId, skillName }],
    { home },
  ).snapshots[0];
  return { dir, snapshotId, files, manifest, artifact };
}

function cleanupStaleLibrarySnapshots(batch, rec) {
  try {
    for (const entry of readdirSync(batch.sourceLibDir, { withFileTypes: true })) {
      if (!entry.name.startsWith(".staging-")) continue;
      try {
        rmSync(join(batch.sourceLibDir, entry.name), { recursive: true, force: true });
      } catch {
      }
    }
  } catch {
  }

  if (!rec) return;
  const activeSnapshotIds = new Set(
    (rec.skills ?? [])
      .map((sk) => sk?.snapshotId)
      .filter((id) => typeof id === "string" && id.length > 0),
  );
  if (activeSnapshotIds.size === 0) return;

  activeSnapshotIds.add(batch.txId);
  try {
    for (const entry of readdirSync(batch.snapshotsRoot, { withFileTypes: true })) {
      if (activeSnapshotIds.has(entry.name)) continue;
      try {
        rmSync(join(batch.snapshotsRoot, entry.name), { recursive: true, force: true });
      } catch {
      }
    }
  } catch {
  }

  const resolvedSourceLibDir = resolve(batch.sourceLibDir);
  const skillsWithSnapshotId = new Set(
    (rec.skills ?? [])
      .filter((sk) => typeof sk?.snapshotId === "string" && sk.snapshotId.length > 0)
      .map((sk) => sk.name),
  );
  for (const skillName of batch.persistedSkillNames) {
    if (!skillsWithSnapshotId.has(skillName)) continue;
    if (!isValidManagedSkillName(skillName) || skillName.startsWith(".") || skillName === ".snapshots") {
      continue;
    }
    const legacyDir = resolve(resolvedSourceLibDir, skillName);
    if (dirname(legacyDir) !== resolvedSourceLibDir) continue;
    try {
      if (!lstatSync(legacyDir, { throwIfNoEntry: false })) continue;
      rmSync(legacyDir, { recursive: true, force: true });
    } catch {
    }
  }
}

export function persistLibrarySkillSnapshots(snaps, { home }, commitRegistry) {
  return withExternalSourcesRegistryLock({ home }, () => {
    const list = Array.isArray(snaps) ? snaps : [];
    const groupedBySource = new Map();
    for (const snap of list) {
      let group = groupedBySource.get(snap.sourceId);
      if (!group) {
        group = [];
        groupedBySource.set(snap.sourceId, group);
      }
      group.push(snap);
    }

    const preparedBatches = [];
    const publishedBatches = [];
    const snapshotMetaByKey = new Map();
    const snapshotList = [];
    let committed = false;
    let commitResult;

    try {
      for (const [sourceId, group] of groupedBySource) {
        const sourceLibDir = join(externalLibraryRoot(home), sourceId);
        const snapshotsRoot = join(sourceLibDir, ".snapshots");
        mkdirSync(snapshotsRoot, { recursive: true });
        const txId = `${Date.now().toString(36)}-${randomToken()}`;
        const stagingDir = join(sourceLibDir, `.staging-${txId}`);
        const finalTxDir = join(snapshotsRoot, txId);
        const batch = {
          sourceId,
          sourceLibDir,
          snapshotsRoot,
          txId,
          stagingDir,
          finalTxDir,
          persistedSkillNames: new Set(),
          published: false,
        };
        preparedBatches.push(batch);
        mkdirSync(stagingDir, { recursive: true });

        for (const snap of group) {
          batch.persistedSkillNames.add(snap.skillName);
          const stagedSkillDir = join(stagingDir, snap.skillName);
          copyCleanDirectoryTree(snap.dir, stagedSkillDir);
          const scanned = scanTree(stagedSkillDir, { strict: true });
          const meta = {
            sourceId: snap.sourceId,
            skillName: snap.skillName,
            snapshotId: txId,
            dir: join(finalTxDir, snap.skillName),
            files: Object.fromEntries(scanned.files.map((f) => [f.path, f.sha256])),
            manifest: scanned.files.map((f) => f.path),
            artifact: scanned.artifact,
          };
          snapshotMetaByKey.set(`${snap.sourceId}\0${snap.skillName}`, meta);
          snapshotList.push(meta);
        }
      }

      for (const batch of preparedBatches) {
        renameWithRetry(batch.stagingDir, batch.finalTxDir);
        batch.published = true;
        publishedBatches.push(batch);
      }

      commitResult = typeof commitRegistry === "function" ? commitRegistry(snapshotMetaByKey) : undefined;
      committed = true;
    } catch (err) {
      for (const batch of [...publishedBatches].reverse()) {
        try {
          rmSync(batch.finalTxDir, { recursive: true, force: true });
        } catch {
        }
      }
      throw err;
    } finally {
      for (const batch of preparedBatches) {
        if (!batch.published) {
          try {
            if (lstatSync(batch.stagingDir, { throwIfNoEntry: false })) {
              rmSync(batch.stagingDir, { recursive: true, force: true });
            }
          } catch {
          }
        }
      }
    }

    if (committed && typeof commitRegistry === "function" && preparedBatches.length > 0) {
      try {
        const freshReg = loadExternalSourcesRegistry({ home });
        const regBySourceId = new Map(freshReg.sources.map((r) => [r.id, r]));
        for (const batch of preparedBatches) {
          cleanupStaleLibrarySnapshots(batch, regBySourceId.get(batch.sourceId));
        }
      } catch {
      }
    }

    return {
      commitResult,
      snapshots: snapshotList,
    };
  });
}

export function addExternalSource({
  source,
  ref = null,
  skills = null,
  agents = null,
  target = null,
  projectDir = null,
  dryRun = false,
  expectedPreview = null,
  home = userHome(),
  cwd = process.cwd(),
  githubBaseUrl = undefined,
  repoRoot = defaultRepoRoot,
  platform = process.platform,
  doctorInspector = inspectExternalCandidates,
} = {}) {
  const wsRoot = effectiveRepoRoot(repoRoot === defaultRepoRoot ? null : repoRoot);
  const classified = classifyExternalSourceInput(source, { cwd, githubBaseUrl, ref });
  const targetScope = resolveTargetScope({ agents, target, projectDir, mode: "install", home, cwd, platform });

  const tempWorkRoot = mkdtempSync(join(tmpdir(), "pskills-ext-work-"));
  try {
    let gitCommit = null;
    let gitRef = null;
    let normalizedGitUrl = null;
    let fetchedBareDir = null;
    const inspectRoot = join(tempWorkRoot, "extracted");

    if (classified.kind === "git") {
      gitRef = ref && String(ref).trim() ? String(ref).trim() : "HEAD";
      const cacheRoot = join(tempWorkRoot, "tier1-cache");
      const fetched = fetchRef({ url: classified.url, ref: gitRef, cacheRoot, home });
      gitCommit = fetched.commit;
      normalizedGitUrl = fetched.normalizedUrl;
      fetchedBareDir = fetched.bareDir;
      extractTreeAtCommit({
        bareDir: fetched.bareDir,
        commit: gitCommit,
        destDir: inspectRoot,
        subdir: ".",
      });
    } else if (classified.kind === "archive") {
      try {
        extractZipArchive(classified.archivePath, inspectRoot);
      } catch (err) {
        if (err?.status === undefined && /^Invalid ZIP archive:/.test(err?.message ?? "")) {
          err.status = 400;
          err.code ??= "bad_request";
        }
        throw err;
      }
    } else {
      copyCleanDirectoryTree(classified.dirPath, inspectRoot);
    }

    const candidates = discoverExternalCandidates(inspectRoot, {
      defaultName: classified.defaultName,
      requestedSkills: skills,
    });

    // For Git sources, compute authoritative per-candidate SHA-256 digests directly from bareDir
    // and verify the extracted candidate tree before running Static Doctor or materializing.
    const gitDigestsBySubdir = new Map();
    if (classified.kind === "git" && fetchedBareDir && gitCommit) {
      for (const cand of candidates) {
        const digests = computeCommitTreeDigests({
          bareDir: fetchedBareDir,
          commit: gitCommit,
          subdir: cand.subdir,
        });
        if (existsSync(join(cand.dir, "SKILL.md"))) {
          verifyCachedSkillTree(cand.dir, {
            files: digests.files,
            artifact: digests.artifact,
            requireSkillMd: true,
          });
        }
        gitDigestsBySubdir.set(cand.subdir, digests);
      }
    }

    let doctor = { ok: true, blocked: false, status: "ok", summary: { status: "ok", blockers: 0, warnings: 0 }, skills: [] };
    if (typeof doctorInspector === "function") {
      const builtInNames = [
        ...listAvailableRepoSkillMeta({ repoRoot: wsRoot }).map((s) => s.name),
        ...loadCatalog({ repoRoot: wsRoot }).delegated.map((d) => d.name),
      ];
      doctor = doctorInspector({
        candidates,
        builtInNames,
        targets: targetScope.targets,
        sourceId: classified.sourceId,
        platform,
        home,
      });
    }

    const sourceSummary = {
      id: classified.sourceId,
      kind: classified.kind,
      label: classified.label,
      input: classified.input,
      url: normalizedGitUrl,
      ref: gitRef,
      commit: gitCommit,
      scope: targetScope.scope,
      projectDir: targetScope.projectDir,
    };

    // Compute deterministic preview digest over candidate contents, doctor findings, and pre-install target slots
    const candidatePreviewRows = candidates
      .map((cand) => {
        const extSourceTag = `external:${classified.sourceId}/${cand.name}`;
        let artifact = null;
        let filePairs = [];
        if (classified.kind === "git" && gitDigestsBySubdir.has(cand.subdir)) {
          const d = gitDigestsBySubdir.get(cand.subdir);
          artifact = d.artifact;
          filePairs = Object.entries(d.files).sort(([a], [b]) => a.localeCompare(b));
        } else if (existsSync(cand.dir)) {
          try {
            const scanned = scanTree(cand.dir, { strict: true });
            artifact = scanned.artifact;
            filePairs = scanned.files.map((f) => [f.path, f.sha256]);
          } catch {
            artifact = "invalid";
          }
        }
        return [cand.name, cand.subdir, extSourceTag, gitCommit ?? artifact, artifact, filePairs];
      })
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));

    const pins = pinTargetDirectories(targetScope.targets);
    const targetPreviewRows = [...targetScope.targets]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((loc) => [
        loc.key,
        candidates
          .map((c) => c.name)
          .sort()
          .map((name) => computeTargetSlotDigest(loc.path, name)),
      ]);
    for (const loc of targetScope.targets) {
      const pin = pins.get(loc.path);
      if (
        !pin ||
        fileId(loc.path) !== pin.id ||
        !existsSync(loc.path) !== pin.absent ||
        normalizePathForCompare(physicalPath(loc.path)) !== pin.physical
      ) {
        throw stalePreviewError("目标目录在预览期间发生变化，请重新预览");
      }
    }

    const preview = computePreviewDigest([
      "external-add",
      classified.sourceId,
      classified.kind,
      gitCommit,
      candidatePreviewRows,
      projectDoctorPreview(doctor),
      targetPreviewRows,
    ]);

    assertExpectedPreview(preview, expectedPreview, { extra: { preview } });

    if (doctor.blocked) {
      return {
        schemaVersion: 1,
        ok: false,
        blocked: true,
        dryRun,
        preview,
        source: sourceSummary,
        installedSkills: [],
        candidates: candidates.map((c) => ({ name: c.name, subdir: c.subdir })),
        doctor,
        targets: [],
      };
    }

    // Build ResolvedSkills from temporary inspect dirs for dryRun and local sources so ~/.parking-agents is mutated under one lock
    const resolvedSkills = [];
    const registeredSkills = [];
    const pendingSnapshots = [];

    for (const cand of candidates) {
      if (dryRun || classified.kind !== "git") {
        const scanned = scanTree(cand.dir, { strict: true });
        const fileMap = Object.fromEntries(scanned.files.map((f) => [f.path, f.sha256]));
        const refVal = gitCommit ?? scanned.artifact;
        resolvedSkills.push(
          buildExternalResolvedSkill({
            name: cand.name,
            sourceId: classified.sourceId,
            dir: cand.dir,
            sourceRef: refVal,
            files: fileMap,
            artifact: scanned.artifact,
            manifest: scanned.files.map((f) => f.path),
          }),
        );
        registeredSkills.push({
          name: cand.name,
          subdir: cand.subdir,
          artifact: scanned.artifact,
          files: fileMap,
        });
        if (!dryRun && classified.kind !== "git") {
          pendingSnapshots.push({ dir: cand.dir, skillName: cand.name });
        }
      } else {
        const expectedDigests = gitDigestsBySubdir.get(cand.subdir);
        const materialized = materializeTier1Skill(
          {
            name: cand.name,
            sourceId: classified.sourceId,
            source: `external:${classified.sourceId}/${cand.name}`,
            url: normalizedGitUrl,
            commit: gitCommit,
            subdir: cand.subdir,
            files: expectedDigests.files,
            artifact: expectedDigests.artifact,
            allowUnlocked: false,
          },
          { home },
        );
        resolvedSkills.push(materialized);
        registeredSkills.push({
          name: cand.name,
          subdir: cand.subdir,
          commit: gitCommit,
          artifact: materialized.expectedArtifact,
          files: materialized.expectedFiles,
        });
      }
    }

    const selectedNames = resolvedSkills.map((s) => s.name);
    const cache = new Map();
    const targetResults = [];
    let anyFailure = false;

    for (const loc of targetScope.targets) {
      const rows = copyBatch({
        confirmed: expectedPreview != null,
        target: loc.path,
        all: resolvedSkills,
        selected: selectedNames,
        verb: "install",
        dryRun,
        cache,
        root: wsRoot,
        home,
        sweepRetired: false,
        platform,
        pins,
      });
      const ok = rows.failures.length === 0 && rows.skippedConflict.length === 0 && rows.skippedSource.length === 0;
      if (!ok) anyFailure = true;
      targetResults.push({
        key: loc.key,
        locationIds: loc.locationIds ?? [],
        path: loc.path,
        display: loc.display,
        changes: rows.changes,
        heldBack: rows.heldBack,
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

    const held = new Set(targetResults.flatMap((r) => r.heldBack));
    if (!dryRun) {
      const snapsToPersist = pendingSnapshots.filter((snap) => !held.has(snap.skillName));
      const hasApplied = registeredSkills.some((sk) => !held.has(sk.name));
      if (snapsToPersist.length > 0 || hasApplied) {
        persistLibrarySkillSnapshots(
          snapsToPersist.map((snap) => ({
            dir: snap.dir,
            sourceId: classified.sourceId,
            skillName: snap.skillName,
          })),
          { home },
          (snapshotMetaByKey) =>
            upsertExternalSourcesRegistry(
              {
                id: classified.sourceId,
                kind: classified.kind,
                label: classified.label,
                input: classified.input,
                dirPath: classified.dirPath ?? null,
                url: normalizedGitUrl,
                ref: gitRef,
                commit: gitCommit,
                skills: registeredSkills.map((sk) => {
                  const meta = snapshotMetaByKey.get(`${classified.sourceId}\0${sk.name}`);
                  return meta ? { ...sk, snapshotId: meta.snapshotId } : sk;
                }),
                scope: targetScope.scope,
                projectDir: targetScope.projectDir ?? null,
                targets: targetScope.targets,
                held,
              },
              { home },
            ),
        );
      }
    }

    return {
      schemaVersion: 1,
      ok: !anyFailure,
      blocked: false,
      dryRun,
      preview,
      source: sourceSummary,
      summary: summarizeTargetRows(targetResults),
      installedSkills: selectedNames.filter(name => !held.has(name)),
      candidates: candidates.map((c) => ({ name: c.name, subdir: c.subdir })),
      doctor,
      targets: targetResults,
    };
  } finally {
    rmSync(tempWorkRoot, { recursive: true, force: true });
  }
}

function collectLocationsForSource(record, home, allUniqueLocations = resolveAllUniqueLocations(home)) {
  const byKey = new Map();
  for (const t of record.targets ?? []) {
    if (!t?.path) continue;
    const key = t.key ?? normalizeLocationKey(t.path);
    byKey.set(key, {
      key,
      locationIds: t.locationIds ?? [],
      path: t.path,
      display: t.display ?? displayHomePath(t.path, home),
      viaEnv: null,
      shared: Boolean(t.locationIds?.includes("shared")),
    });
  }
  if (record.projectDir) {
    const projSkills = join(resolve(record.projectDir), ".agents", "skills");
    const key = normalizeLocationKey(projSkills);
    if (!byKey.has(key)) {
      byKey.set(key, {
        key,
        locationIds: ["project"],
        path: projSkills,
        display: `${displayHomePath(record.projectDir, home)}/.agents/skills`,
        viaEnv: null,
        shared: false,
      });
    }
  }
  for (const loc of allUniqueLocations) {
    if (!byKey.has(loc.key)) {
      byKey.set(loc.key, {
        key: loc.key,
        locationIds: loc.locationIds ?? [],
        path: loc.path,
        display: loc.display,
        viaEnv: loc.viaEnv ?? null,
        shared: Boolean(loc.shared),
      });
    }
  }
  return [...byKey.values()];
}

export function listExternalSources({ home = userHome(), repoRoot = defaultRepoRoot } = {}) {
  const reg = loadExternalSourcesRegistry({ home });
  const cache = new Map();
  const sharedPath = resolveLocationInfo("shared", home).path;
  const allUniqueLocations = resolveAllUniqueLocations(home);

  return reg.sources.map((record) => {
    const candidateLocs = collectLocationsForSource(record, home, allUniqueLocations);
    const installations = [];
    for (const loc of candidateLocs) {
      if (!existsSync(loc.path)) continue;
      for (const sk of record.skills ?? []) {
        const installDir = join(loc.path, sk.name);
        if (!existsSync(installDir)) continue;
        const source = `external:${record.id}/${sk.name}`;
        const row = { targetKey: loc.key, locationIds: loc.locationIds, display: loc.display, path: loc.path, skillName: sk.name };
        const link = inspectManagedLink({ targetRoot: loc.path, name: sk.name, repoRoot, sharedPath });
        if (link) {
          if (link.canonicalSource !== source) continue;
          installations.push({ ...row, state: link.state, localChanged: false, installedRef: link.canonicalReceipt.sourceRef });
          continue;
        }
        const receipt = readReceipt(installDir, loc.path, sk.name);
        if (receipt?.source !== source) continue;
        const st = inspect(loc.path, sk.name, null, cache, { root: repoRoot });
        installations.push({ ...row, state: st.state, localChanged: Boolean(st.localChanged), installedRef: receipt.sourceRef });
      }
    }
    return {
      ...record,
      installations,
    };
  });
}

const COMMIT_SHA_40_RE = /^[0-9a-f]{40,64}$/i;

export function resolveVerifiedExternalSkillCommit(
  record,
  sk,
  { home = userHome(), cacheRoot = null, bareDir = null, allowFetch = false } = {},
) {
  let effectiveBareDir = bareDir;
  const effectiveCacheRoot = cacheRoot ? resolve(cacheRoot) : resolveTier1CacheRoot({ home });
  if (!effectiveBareDir && record?.url) {
    try {
      const normalizedUrl = normalizeGitUrl(record.url);
      const candidateBare = join(effectiveCacheRoot, "git", `${sha256Hex(normalizedUrl)}.git`);
      if (existsSync(join(candidateBare, "HEAD"))) {
        effectiveBareDir = candidateBare;
      } else if (cacheRoot) {
        const homeBare = join(resolveTier1CacheRoot({ home }), "git", `${sha256Hex(normalizedUrl)}.git`);
        if (existsSync(join(homeBare, "HEAD"))) effectiveBareDir = homeBare;
      }
    } catch {
      effectiveBareDir = null;
    }
  }

  const verifyCandidate = (candSha) => {
    if (!candSha || !COMMIT_SHA_40_RE.test(candSha)) return "mismatch";
    if (!sk?.artifact) return "match";
    if (effectiveBareDir) {
      try {
        const digests = computeCommitTreeDigests({
          bareDir: effectiveBareDir,
          commit: candSha,
          subdir: sk.subdir ?? ".",
        });
        return digests.artifact === sk.artifact ? "match" : "mismatch";
      } catch {
        // Commit object may not yet be fetched into effectiveBareDir
      }
    }
    if (allowFetch && record?.url) {
      try {
        const fetched = fetchCommit({
          url: record.url,
          commit: candSha,
          cacheRoot: effectiveCacheRoot,
          home,
        });
        effectiveBareDir = fetched.bareDir;
        const digests = computeCommitTreeDigests({
          bareDir: effectiveBareDir,
          commit: candSha,
          subdir: sk.subdir ?? ".",
        });
        return digests.artifact === sk.artifact ? "match" : "mismatch";
      } catch {
        return "unverified";
      }
    }
    return "unverified";
  };

  let receiptCommit = null;
  const expectedSourceTag = `external:${record.id}/${sk.name}`;
  for (const loc of collectLocationsForSource(record, home)) {
    if (!existsSync(loc.path)) continue;
    const receipt = readReceipt(join(loc.path, sk.name), loc.path, sk.name);
    if (
      receipt &&
      receipt.source === expectedSourceTag &&
      COMMIT_SHA_40_RE.test(String(receipt.sourceRef ?? "").trim()) &&
      (!sk.artifact || receipt.hashes?.artifact === sk.artifact)
    ) {
      receiptCommit = String(receipt.sourceRef).trim().toLowerCase();
      break;
    }
  }

  const declaredCommit =
    sk?.commit && COMMIT_SHA_40_RE.test(String(sk.commit).trim())
      ? String(sk.commit).trim().toLowerCase()
      : null;

  const recordCommit =
    record?.commit && COMMIT_SHA_40_RE.test(String(record.commit).trim())
      ? String(record.commit).trim().toLowerCase()
      : null;

  // Prioritize receiptCommit (whose receipt binds sourceRef to sk.artifact) before potentially stale/mis-stamped fields
  const uniqueCandidates = [...new Set([receiptCommit, declaredCommit, recordCommit].filter(Boolean))];
  let firstUnverified = null;
  for (const cand of uniqueCandidates) {
    const verdict = verifyCandidate(cand);
    if (verdict === "match") return cand;
    if (verdict === "unverified" && firstUnverified === null) {
      firstUnverified = cand;
    }
  }
  return firstUnverified;
}

function findRegisteredSourceIndex(sources, query) {
  if (!query || typeof query !== "string") return -1;
  const trimmed = query.trim();
  const exactId = sources.findIndex((s) => s.id === trimmed);
  if (exactId >= 0) return exactId;
  const byInput = sources.findIndex((s) => s.input === trimmed || s.label === trimmed);
  return byInput;
}

function updateContext(options) {
  const { home = userHome(), sourceId, skills, agents, target, projectDir, cwd = process.cwd() } = options;
  const reg = loadExternalSourcesRegistry({ home });
  let records = reg.sources;
  if (sourceId) {
    const idx = findRegisteredSourceIndex(records, sourceId);
    if (idx < 0) throw Object.assign(new Error("未找到已登记的外部技能源"), { status: 404, code: "not_found" });
    records = [records[idx]];
  }
  if (skills?.length) records = records.filter(r => r.skills.some(s => skills.includes(s.name)));
  const explicit = agents || target || projectDir
    ? resolveTargetScope({ agents, target, projectDir, mode: "install", home, cwd }).targets : null;
  const root = mkdtempSync(join(tmpdir(), "pskills-ext-update-"));
  return { ...options, home, records, reg, explicit, root, pins: new Map(), revision: computePreviewDigest(reg) };
}

export async function updateExternalSourcesAsync(options = {}) {
  const ctx = updateContext(options);
  try {
    const fetched = await prefetchUpdates(updateJobs(ctx.records, ctx.root), options.fetchRemote);
    return finishUpdates(ctx, fetched);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
}

export function updateExternalSources(options = {}) {
  const ctx = updateContext(options);
  try {
    const fetched = new Map();
    for (const [key, job] of updateJobs(ctx.records, ctx.root)) {
      try {
        fetched.set(key, fetchUpdate(job));
      } catch {
        fetched.set(key, { failed: true });
      }
    }
    return finishUpdates(ctx, fetched);
  } finally {
    rmSync(ctx.root, { recursive: true, force: true });
  }
}

function resolveUpdateSource(record, fetched) {
  if (record.kind === "git") {
    const remote = fetched.get(remoteKey(record));
    if (!remote || remote.failed) return { status: "error" };
    return remote;
  }
  if (record.kind !== "dir") return { status: "unsupported" };
  const dir = record.dirPath ?? record.input;
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (!stat) return { status: "source_missing" };
  if (!stat.isDirectory()) return { status: "error" };
  return { dir };
}

function inspectUpdate(record, sk, source, candidates, staging) {
  const git = record.kind === "git";
  if (source.status) return { status: source.status };
  if (!sk.artifact || (git && !sk.commit)) return { status: "unknown" };
  if (git) {
    if (source.unavailable.includes(sk.commit)) return { status: "error" };
    const old = computeCommitTreeDigests({ bareDir: source.bareDir, commit: sk.commit, subdir: sk.subdir });
    if (old.artifact !== sk.artifact) return { status: "error" };
  }
  const matches = candidates.filter(c => c.name === sk.name || c.folderName === sk.name);
  const cand = matches.find(c => c.subdir === sk.subdir) ?? (matches.length === 1 ? matches[0] : null);
  if (!cand && matches.length > 1) return { status: "error" };
  if (!cand || !lstatSync(join(cand.dir, "SKILL.md"), { throwIfNoEntry: false })) return { status: "source_gone" };
  const dir = git ? cand.dir : staging;
  if (!git) copyCleanDirectoryTree(cand.dir, dir);
  const scanned = scanTree(dir, { strict: true });
  const files = Object.fromEntries(scanned.files.map(f => [f.path, f.sha256]));
  const artifact = scanned.artifact;
  const unchanged = sk.artifact === artifact;
  const sourceRef = git && unchanged ? sk.commit : source.commit ?? artifact;
  const entry = buildExternalResolvedSkill({
    name: sk.name,
    sourceId: record.id,
    dir,
    sourceRef,
    files,
    artifact,
    subdir: cand.subdir,
  });
  return { status: unchanged ? "up_to_date" : "update_available", entry };
}

function planSource(ctx, record, fetched, index) {
  const { home, skills, explicit, root, repoRoot = defaultRepoRoot, doctorInspector = inspectExternalCandidates } = ctx;
  const active = record.skills.filter(sk => !skills?.length || skills.includes(sk.name));
  let source, candidates;
  try {
    source = resolveUpdateSource(record, fetched);
    if (source.dir) candidates = discoverExternalCandidates(source.dir, { defaultName: record.label });
  } catch {
    source = { status: "error" };
  }
  const locations = collectLocationsForSource(record, home);
  const targets = (explicit ?? locations).map(loc => {
    const all = explicit || (!existsSync(loc.path) && record.targets?.some(t => t.key === loc.key));
    const names = active.filter(sk => all ||
      readReceipt(join(loc.path, sk.name), loc.path, sk.name)?.source === "external:" + record.id + "/" + sk.name
    ).map(sk => sk.name);
    return { ...loc, names };
  }).filter(loc => loc.names.length);
  for (const [path, pin] of pinTargetDirectories(targets)) if (!ctx.pins.has(path)) ctx.pins.set(path, pin);
  const slots = targets.map(loc => [loc.key, loc.names.map(name => computeTargetSlotDigest(loc.path, name))]);
  const entries = [];
  const previous = record.skills.map(sk => {
    if (!source.bareDir) return sk;
    const commit = resolveVerifiedExternalSkillCommit(record, sk, { home, bareDir: source.bareDir });
    return commit ? { ...sk, commit } : sk;
  });
  const checks = previous.filter(sk => !skills?.length || skills.includes(sk.name)).map((sk, n) => {
    let check;
    try {
      check = inspectUpdate(record, sk, source, candidates, join(root, "local-" + index + "-" + n));
    } catch {
      check = { status: "error" };
    }
    if (check.entry) entries.push(check.entry);
    const copies = targets.filter(loc => loc.names.includes(sk.name)).map(loc => {
      const st = inspect(loc.path, sk.name, null, undefined, { root: repoRoot });
      return { key: loc.key, localChanged: !!st.localChanged, state: st.state };
    });
    return { name: sk.name, status: check.status, locked: sk.commit ?? sk.artifact ?? null,
      remote: source.commit ?? check.entry?.expectedArtifact ?? null, copies };
  });
  if (entries.length && typeof doctorInspector === "function") {
    const doc = doctorInspector({
      candidates: entries.map(e => ({ ...e, folderName: e.name })),
      builtInNames: listAvailableRepoSkillMeta({ repoRoot }).map(s => s.name),
      targets: explicit ?? [], sourceId: record.id, platform: ctx.platform ?? process.platform, home,
    });
    if (doc.blocked) {
      for (const check of checks) if (entries.some(e => e.name === check.name)) check.status = "error";
      entries.length = 0;
    }
  }
  return { record, previous, entries, checks, targets, slots, commit: source.commit ?? null };
}

function updateTarget(ctx, entries, loc, checks) {
  const rows = copyBatch({
    target: loc.path, all: entries, selected: entries.map(s => s.name), verb: "install",
    dryRun: ctx.dryRun ?? false, confirmed: ctx.expectedPreview != null,
    root: ctx.repoRoot ?? defaultRepoRoot, home: ctx.home, platform: ctx.platform, pins: ctx.pins,
  });
  for (const check of checks) {
    if (check.status === "source_gone" && loc.names.includes(check.name)) {
      rows.skipped.push({ name: check.name, kind: check.status, reason: "来源已移除该技能，保留副本" });
    }
  }
  const { previews, restore, failures, ...result } = rows;
  return { ...result, key: loc.key, path: loc.path, display: loc.display, locationIds: loc.locationIds ?? [],
    ok: !failures.length && !rows.skippedSource.length, error: failures.join(", ") || null };
}

function assertCurrentRegistry(ctx) {
  if (computePreviewDigest(loadExternalSourcesRegistry({ home: ctx.home })) !== ctx.revision)
    throw stalePreviewError("来源登记已变化，请重新预览");
}

function assertUpdatePreconditions(ctx, plans) {
  assertCurrentRegistry(ctx);
  for (const p of plans) {
    for (const [i, [, slots]] of p.slots.entries()) {
      const current = slots.map(([, name]) => computeTargetSlotDigest(p.targets[i].path, name));
      if (computePreviewDigest(current) !== computePreviewDigest(slots))
        throw stalePreviewError("目标已变化，请重新预览");
    }
  }
}

function finishUpdates(ctx, fetched) {
  const { home, dryRun = false, expectedPreview, records, reg } = ctx;
  assertCurrentRegistry(ctx);
  const plans = records.map((r, i) => planSource(ctx, r, fetched, i));
  const preview = computePreviewDigest(["update", ctx.revision, plans.map(p => [
    p.record.id, p.commit, p.checks, p.entries.map(e => [e.name, e.subdir, e.expectedArtifact]), p.slots,
  ])]);
  assertExpectedPreview(preview, expectedPreview);
  if (!dryRun) {
    assertUpdatePreconditions(ctx, plans);
    let materializedAny = false;
    for (const p of plans) {
      if (!p.commit) continue;
      for (const e of p.entries) {
        if (e.sourceRef !== p.commit) continue;
        materializeTier1Skill({ name: e.name, sourceId: p.record.id, source: e.source, url: p.record.url,
          commit: p.commit, subdir: e.subdir, files: e.expectedFiles, artifact: e.expectedArtifact }, { home });
        materializedAny = true;
      }
    }
    if (materializedAny) {
      assertUpdatePreconditions(ctx, plans);
    }
  }
  const pendingSnapshots = [];
  const sources = plans.map(({ record, previous, entries, checks, targets, commit }) => {
    const rows = targets.map(loc => updateTarget(ctx, entries.filter(e => loc.names.includes(e.name)), loc, checks));
    for (const check of checks) {
      check.actions = [];
      if (["error", "unknown", "source_gone", "source_missing"].includes(check.status)) check.actions.push("retry");
      if (rows.some(t => t.created.includes(check.name) || t.repaired.includes(check.name))) check.actions.push("update");
      if (check.copies.some(c => c.localChanged)) check.actions.push("review_local");
    }
    const oldCommit = record.commit ?? null;
    const changedFiles = [...new Set(rows.flatMap(r => r.changes.flatMap(c => [...c.added, ...c.modified, ...c.removed])))];
    if (!dryRun && entries.length && rows.every(t => t.ok)) {
      const next = new Map(previous.map(s => [s.name, s]));
      for (const e of entries) {
        if (rows.some(t => t.heldBack.includes(e.name)) || e.expectedArtifact === next.get(e.name).artifact) continue;
        if (!commit) {
          pendingSnapshots.push({ dir: e.dir, sourceId: record.id, skillName: e.name });
        }
        next.set(e.name, { ...next.get(e.name), subdir: e.subdir, ...(commit ? { commit } : {}),
          artifact: e.expectedArtifact, files: e.expectedFiles });
      }
      if (commit && checks.some(c => c.status === "update_available") && !rows.some(t => t.heldBack.length)) record.commit = commit;
      record.skills = [...next.values()];
    }
    return { id: record.id, label: record.label, kind: record.kind, ref: record.ref ?? null,
      oldCommit, newCommit: commit, advanced: commit ? commit !== oldCommit : checks.some(c => c.status === "update_available"),
      changedFiles, checks, skills: checks.map(c => c.name), targets: rows };
  });
  let registryConflict = null;
  if (!dryRun && (pendingSnapshots.length > 0 || computePreviewDigest(reg) !== ctx.revision)) {
    const conflictMsg = "目标副本已更新，但来源登记在写入期间发生变化，未覆盖 sources.json，请刷新后核对";
    try {
      withExternalSourcesRegistryLock({ home }, () => {
        if (computePreviewDigest(loadExternalSourcesRegistry({ home })) !== ctx.revision) {
          registryConflict = conflictMsg;
          return;
        }
        persistLibrarySkillSnapshots(pendingSnapshots, { home }, (snapshotMetaByKey) => {
          for (const record of records) {
            if (!Array.isArray(record.skills)) continue;
            record.skills = record.skills.map((sk) => {
              const meta = snapshotMetaByKey.get(`${record.id}\0${sk.name}`);
              return meta ? { ...sk, snapshotId: meta.snapshotId } : sk;
            });
          }
          saveExternalSourcesRegistry(reg, { home });
        });
      });
    } catch (err) {
      if (err?.code === "registry_conflict") {
        registryConflict = conflictMsg;
      } else {
        throw err;
      }
    }
  }
  const checks = sources.flatMap(s => s.checks);
  const counts = {};
  for (const c of checks) counts[c.status] = (counts[c.status] ?? 0) + 1;
  const allTargets = sources.flatMap(s => s.targets);
  const { completed, heldBack } = summarizeTargetRows(allTargets);
  const failed = checks.filter(c => ["error", "unknown", "source_missing"].includes(c.status)).length;
  const ok = !registryConflict && !failed && allTargets.every(t => t.ok);
  const status = registryConflict
    ? "partial_failure"
    : !checks.length || counts.unsupported === checks.length
      ? "empty"
      : !ok
        ? "partial_failure"
        : heldBack
          ? "held"
          : "complete";
  return {
    schemaVersion: 1,
    ok,
    ...(registryConflict ? { code: "registry_conflict", error: registryConflict, registryConflict } : {}),
    command: "update",
    dryRun,
    preview,
    sources,
    summary: { status, counts, completed, heldBack },
  };
}

export function removeExternalSource({
  sourceId,
  uninstall = false,
  agents = null,
  target = null,
  projectDir = null,
  dryRun = false,
  expectedPreview = null,
  home = userHome(),
  cwd = process.cwd(),
  repoRoot = defaultRepoRoot,
} = {}) {
  if (!sourceId || typeof sourceId !== "string" || !sourceId.trim()) {
    const err = new Error("缺少外部技能源 ID");
    err.status = 400;
    err.code = "bad_request";
    throw err;
  }

  const reg = loadExternalSourcesRegistry({ home });
  const idx = findRegisteredSourceIndex(reg.sources, sourceId);
  if (idx === -1) {
    const err = new Error(`未找到已登记的外部技能源: ${sourceId}`);
    err.status = 404;
    err.code = "not_found";
    throw err;
  }

  const record = reg.sources[idx];
  const targetResults = [];
  let anyFailure = false;
  const sharedPath = resolveLocationInfo("shared", home).path;
  const isShared = (loc) => samePhysicalPath(loc.path, sharedPath);
  const hasExplicitTargetScope = agents !== null || target !== null || projectDir !== null;
  const locations = !uninstall ? [] : hasExplicitTargetScope
    ? resolveTargetScope({ agents, target, projectDir, mode: "uninstall", home, cwd }).targets
    : collectLocationsForSource(record, home);
  const skillNames = (record.skills ?? []).map((sk) => sk.name);
  // What the confirmation saw; removal below must still find these directories and reader slots.
  const pins = pinTargetDirectories(locations);
  const readerPins = new Map();
  const preview = computePreviewDigest(["source-remove", record, uninstall, locations.map((loc) => [
    loc.key, skillNames.map((name) => [
      computeTargetSlotDigest(loc.path, name), isShared(loc) ? pinReaders(readerPins, { name, home }) : [],
    ]),
  ])]);
  assertExpectedPreview(preview, expectedPreview);

  if (uninstall) {
    const wsRoot = effectiveRepoRoot(repoRoot === defaultRepoRoot ? null : repoRoot);
    const cache = new Map();
    const released = new Set();
    // Fan-out links go before the shared copy they point to.
    for (const loc of [...locations].sort((a, b) => Number(isShared(a)) - Number(isShared(b)))) {
      if (!existsSync(loc.path)) continue;
      const pin = pins.get(loc.path);
      const removed = [];
      const materialized = [];
      const skippedConflict = [];
      const skipped = [];
      const failures = [];

      const conflict = (name, reason) => skipRow({ skippedConflict, skipped }, name, reason);
      if (!pin || pin.absent) {
        for (const sk of record.skills ?? []) {
          const installDir = join(loc.path, sk.name);
          if (!lstatSync(installDir, { throwIfNoEntry: false })) continue;
          conflict(sk.name, "预览已变化，请刷新后重试");
        }
      } else {
        for (const sk of record.skills ?? []) {
          const installDir = join(loc.path, sk.name);
          if (!lstatSync(installDir, { throwIfNoEntry: false })) continue;
          try {
            const res = removeManagedEntry({
              targetRoot: loc.path,
              name: sk.name,
              root: wsRoot,
              home,
              dryRun,
              cache,
              released,
              expectedSlot: pinnedSlotId(installDir, pin),
              expectedSource: `external:${record.id}/${sk.name}`,
              expectedReaders: readerPins.get(sk.name) ?? new Set(),
            });
            materialized.push(...res.materialized);
            if (res.outcome === "removed") removed.push(sk.name);
            else if (res.outcome === "skipped" || res.outcome === "stale") {
              conflict(sk.name, res.reason || "预览已变化，请刷新后重试");
            }
          } catch (err) {
            failures.push(`${sk.name}: ${err.message}`);
          }
        }
      }

      if (removed.length > 0 || materialized.length > 0 || skippedConflict.length > 0 || failures.length > 0) {
        if (failures.length > 0) anyFailure = true;
        targetResults.push({
          key: loc.key,
          locationIds: loc.locationIds ?? [],
          path: loc.path,
          display: loc.display,
          created: [],
          repaired: [],
          kept: [],
          removed,
          materialized,
          skippedConflict,
          skippedSource: [],
          skipped,
          ok: failures.length === 0,
          error: failures.join(", ") || null,
        });
      }
    }
  }

  let registryConflict = null;
  if (!dryRun && !anyFailure) {
    const conflictMsg = "来源登记在移除期间发生变化，已保留最新登记，请刷新后核对";
    try {
      withExternalSourcesRegistryLock({ home }, () => {
        const currentReg = loadExternalSourcesRegistry({ home });
        const currentIdx = currentReg.sources.findIndex((s) => s.id === record.id);
        if (currentIdx !== -1) {
          if (computePreviewDigest(currentReg.sources[currentIdx]) !== computePreviewDigest(record)) {
            registryConflict = conflictMsg;
            return;
          }
          currentReg.sources.splice(currentIdx, 1);
          saveExternalSourcesRegistry(currentReg, { home });
          if (record.kind === "dir" || record.kind === "archive") {
            try {
              rmSync(join(externalLibraryRoot(home), record.id), { recursive: true, force: true });
            } catch {
            }
          }
        }
      });
    } catch (err) {
      if (err?.code === "registry_conflict") {
        registryConflict = conflictMsg;
      } else {
        if (uninstall && targetResults.length > 0 && err && typeof err === "object") {
          err.partialTargets = targetResults;
          err.removedSource = {
            id: record.id,
            label: record.label,
            kind: record.kind,
            skills: skillNames,
          };
        }
        throw err;
      }
    }
  }

  return {
    schemaVersion: 1,
    ok: !anyFailure && !registryConflict,
    ...(registryConflict ? { code: "registry_conflict", error: registryConflict, registryConflict } : {}),
    command: "source-remove",
    dryRun,
    preview,
    uninstall,
    removedSource: {
      id: record.id,
      label: record.label,
      kind: record.kind,
      skills: skillNames,
    },
    targets: targetResults,
  };
}
