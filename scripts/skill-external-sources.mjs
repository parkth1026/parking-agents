#!/usr/bin/env node
/**
 * User-space external skill source materializer, pure-Node ZIP/Skill archive extractor,
 * user registry (`<home>/.parking-agents/sources.json`), and receipt-backed installer (#272).
 *
 * Pure Node built-in modules only — zero external dependencies, zero mutation of repository files.
 */

import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { inflateRawSync, crc32 as zlibCrc32 } from "node:zlib";
import {
  SKILL_LOCATIONS,
  deriveWriteTargets,
  displayHomePath,
  findAgent,
  findSkillLocation,
  normalizeLocationKey,
  resolveAllUniqueLocations,
  resolveDefaultAgentIds,
  resolveLocationInfo,
  userHome,
} from "./agent-registry.mjs";
import { copyBatch } from "./skill-install-batch.mjs";
import { RECEIPT_FILE, inspect, readReceipt, scanTree, uninstallSkill } from "./skill-install-copy.mjs";
import { repoRoot as defaultRepoRoot } from "./skill-links.mjs";
import { effectiveRepoRoot, listAvailableRepoSkillMeta, loadCatalog } from "./skill-routing.mjs";
import { inspectExternalCandidates } from "./skill-static-doctor.mjs";
import {
  computeCommitTreeDigests,
  diffTier1Commits,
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

const LEGACY_LOCATION_ALIASES = {
  agents: "shared",
  gemini: "antigravity",
};

const sha256Hex = (bufOrStr) => createHash("sha256").update(bufOrStr).digest("hex");
const randomToken = () => `${process.pid}-${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`;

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

function writeJsonAtomic(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${randomToken()}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  renameSync(tmpPath, filePath);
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
    throw new Error("Unsafe ZIP archive: empty entry path");
  }
  const checkStr = (str) => {
    if (
      str.startsWith("/") ||
      str.startsWith("\\") ||
      str.includes(":") ||
      str.includes("\0") ||
      /[\x00-\x1f<>"|?*]/.test(str)
    ) {
      throw new Error(`Unsafe ZIP archive (Zip-Slip / illegal characters): ${rawName}`);
    }
  };
  checkStr(rawName);
  const nfcRaw = rawName.normalize("NFC");
  checkStr(nfcRaw);

  const trimmed = nfcRaw.replace(/[\\/]+$/, "");
  if (!trimmed) {
    throw new Error(`Unsafe ZIP archive: root slash entry '${rawName}'`);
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
      throw new Error(`Unsafe ZIP archive (Zip-Slip path traversal or reserved name): ${rawName}`);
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
    throw new Error("Invalid ZIP archive: file too small to contain End of Central Directory");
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
    throw new Error("Invalid ZIP archive: End of Central Directory signature not found");
  }

  const diskNum = buf.readUInt16LE(eocdOffset + 4);
  const cdStartDisk = buf.readUInt16LE(eocdOffset + 6);
  const totalEntriesOnDisk = buf.readUInt16LE(eocdOffset + 8);
  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  if (diskNum !== 0 || cdStartDisk !== 0 || totalEntriesOnDisk !== totalEntries) {
    throw new Error("Unsupported multi-disk ZIP archive");
  }
  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new Error("Unsupported ZIP64 archive");
  }
  if (totalEntries > maxEntries) {
    throw new Error(`ZIP archive exceeds maximum entry limit (${maxEntries})`);
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error("Invalid ZIP archive: Central Directory bounds exceed EOCD");
  }

  // Pass 1: Validate all Central Directory headers & decompress/verify payloads in memory BEFORE disk writes
  const extractedFiles = [];
  const seenPaths = new Set();
  let totalUncompressed = 0;
  let cdPos = cdOffset;

  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (cdPos + 46 > cdOffset + cdSize || buf.readUInt32LE(cdPos) !== 0x02014b50) {
      throw new Error(`Invalid ZIP archive: corrupt Central Directory entry #${idx}`);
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
      throw new Error(`Invalid ZIP archive: truncated Central Directory entry #${idx}`);
    }

    if (diskStart === 0xffff || compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localHeaderOffset === 0xffffffff) {
      throw new Error("Unsupported ZIP64 archive");
    }
    if (diskStart !== 0) {
      throw new Error(`Unsupported multi-disk ZIP archive (entry #${idx} on disk ${diskStart})`);
    }

    const cdRawNameBytes = buf.subarray(cdPos + 46, cdPos + 46 + fileNameLen);
    let rawName;
    try {
      rawName = STRICT_UTF8_DECODER.decode(cdRawNameBytes);
    } catch {
      throw new Error(`Invalid ZIP archive: entry #${idx} filename is not valid UTF-8`);
    }
    cdPos = headerEnd;

    if ((flags & 0x1) !== 0) {
      throw new Error(`Unsupported encrypted ZIP entry: ${rawName}`);
    }

    // Security Gate: check UNIX file type bits in externalAttr BEFORE anything else
    const unixMode = (externalAttr >>> 16) & 0xffff;
    const unixFileType = unixMode & 0o170000;
    if (unixFileType === 0o120000) {
      throw new Error(`Unsafe ZIP archive: symbolic link entry '${rawName}' (mode 0o120000) is forbidden`);
    }
    if (unixFileType !== 0 && unixFileType !== 0o100000 && unixFileType !== 0o040000) {
      throw new Error(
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
      throw new Error(`Invalid ZIP archive: corrupt Local File Header for '${relPath}'`);
    }
    const localFlags = buf.readUInt16LE(localHeaderOffset + 6);
    if ((localFlags & 0x1) !== 0) {
      throw new Error(`Unsupported encrypted ZIP entry: ${relPath}`);
    }
    const localMethod = buf.readUInt16LE(localHeaderOffset + 8);
    if (localMethod !== method) {
      throw new Error(`Invalid ZIP archive: Local File Header method mismatch for '${relPath}'`);
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataStart > cdOffset || dataEnd > cdOffset) {
      throw new Error(`Invalid ZIP archive: compressed payload out of bounds for '${relPath}'`);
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
      throw new Error(`Unsupported ZIP compression method ${method} on '${relPath}'`);
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > maxBytes) {
      throw new Error(`ZIP archive exceeds maximum uncompressed size (${maxBytes} bytes)`);
    }

    const nfcRelPath = relPath.normalize("NFC");
    const foldKey =
      process.platform === "win32" || process.platform === "darwin"
        ? nfcRelPath.toLowerCase()
        : nfcRelPath;
    if (seenPaths.has(foldKey)) {
      throw new Error(`Duplicate file path in ZIP archive: ${nfcRelPath}`);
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
        throw new Error(`Invalid ZIP archive: deflate decompression failed for '${relPath}': ${err.message}`);
      }
    }

    if (bytes.length !== uncompressedSize) {
      throw new Error(
        `Invalid ZIP archive: uncompressed size mismatch for '${relPath}' (expected ${uncompressedSize}, got ${bytes.length})`,
      );
    }
    const actualCrc = computeCrc32(bytes);
    if (actualCrc !== expectedCrc) {
      throw new Error(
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
    throw new Error("缺少外部技能源地址或路径");
  }
  const trimmed = rawInput.trim();
  if (trimmed.startsWith("-") || /[\0\r\n]/.test(trimmed)) {
    throw new Error(`非法外部技能源参数: ${trimmed}`);
  }

  if (/^[A-Za-z0-9+.-]+::/.test(trimmed)) {
    throw new Error(`不支持的 Git 传输协议: ${trimmed}`);
  }
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(trimmed) && !/^(?:https?|ssh|git|file):\/\//i.test(trimmed)) {
    throw new Error(`不支持的外部技能源协议: ${trimmed}`);
  }

  const isRemoteScheme = /^(?:https?|ssh|git|file):\/\//i.test(trimmed) || /^git@[A-Za-z0-9._-]+:[^\s:][^\s]*$/i.test(trimmed);
  const lowerExt = extname(trimmed).toLowerCase();

  // 1. .zip / .skill archive path
  if (!isRemoteScheme && (lowerExt === ".zip" || lowerExt === ".skill")) {
    const absPath = resolve(cwd, trimmed);
    if (!existsSync(absPath) || !statSync(absPath).isFile()) {
      throw new Error(`未找到归档文件: ${trimmed}`);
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
      throw new Error(`不支持的外部技能源文件类型（仅支持目录、.zip 或 .skill）: ${trimmed}`);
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

  throw new Error(`无法识别或未找到外部技能源: ${trimmed}`);
}

export function externalSourcesRegistryPath(home = userHome()) {
  return join(resolve(home), ".parking-agents", "sources.json");
}

export function externalLibraryRoot(home = userHome()) {
  return join(resolve(home), ".parking-agents", "library");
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

export function saveExternalSourcesRegistry(registry, { home = userHome() } = {}) {
  const filePath = externalSourcesRegistryPath(home);
  writeJsonAtomic(filePath, {
    schemaVersion: 1,
    sources: Array.isArray(registry?.sources) ? registry.sources : [],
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
        throw new Error(`Unsafe symbolic link in external skill source: ${relative(srcDir, srcPath)}`);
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
        throw new Error(`Unsupported non-regular file in external skill source: ${relative(srcDir, srcPath)}`);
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
  if (existsSync(rootSkillMd) && lstatSync(rootSkillMd).isFile()) {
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
          throw new Error(`Unsafe symbolic link inside external source: ${relative(rootDir, abs)}`);
        }
        if (!lst.isDirectory()) continue;

        const skillMd = join(abs, "SKILL.md");
        if (existsSync(skillMd)) {
          const mdLst = lstatSync(skillMd);
          if (mdLst.isSymbolicLink() || !mdLst.isFile()) {
            throw new Error(`Unsafe non-regular SKILL.md inside external source: ${relative(rootDir, skillMd)}`);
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
      throw new Error(`外部源中未找到任何有效技能（请求: ${requestedSkills.join(", ")}）`);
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
      throw new Error(
        `外部源中未找到指定技能: ${missing.join(", ")}（可用: ${candidates.map((c) => c.name).join(", ")}）`,
      );
    }
    return selected;
  }

  return candidates;
}

function isCustomPathTarget(val) {
  return isAbsolute(val) || val.includes("/") || val.includes("\\") || val.startsWith(".");
}

export function resolveExternalWriteTargets({
  agents = null,
  target = null,
  projectDir = null,
  home = userHome(),
  cwd = process.cwd(),
} = {}) {
  const scopeFlags = [agents !== null, target !== null, projectDir !== null].filter(Boolean).length;
  if (scopeFlags > 1) {
    throw new Error("--agents、--target 与 --project 不能同时使用");
  }

  if (projectDir !== null) {
    const absProject = resolve(cwd, projectDir);
    const skillsPath = join(absProject, ".agents", "skills");
    return {
      scope: "project",
      projectDir: absProject,
      agents: null,
      targets: [
        {
          key: normalizeLocationKey(skillsPath),
          locationIds: ["project"],
          path: skillsPath,
          display: `${displayHomePath(absProject, home)}/.agents/skills`,
          viaEnv: null,
          shared: false,
        },
      ],
    };
  }

  if (target !== null) {
    if (target === "both") {
      const seen = new Set();
      const targets = [];
      for (const id of ["shared", "claude"]) {
        const info = resolveLocationInfo(id, home);
        if (seen.has(info.normalizedKey)) continue;
        seen.add(info.normalizedKey);
        targets.push({
          key: info.normalizedKey,
          locationIds: [info.id],
          path: info.path,
          display: info.display,
          viaEnv: info.viaEnv,
          shared: info.shared,
        });
      }
      return { scope: "global", projectDir: null, agents: null, targets };
    }
    if (target === "all") {
      const seen = new Set();
      const targets = [];
      for (const id of ["shared", "claude", "workbuddy", "antigravity"]) {
        const info = resolveLocationInfo(id, home);
        if (seen.has(info.normalizedKey)) continue;
        seen.add(info.normalizedKey);
        targets.push({
          key: info.normalizedKey,
          locationIds: [info.id],
          path: info.path,
          display: info.display,
          viaEnv: info.viaEnv,
          shared: info.shared,
        });
      }
      return { scope: "global", projectDir: null, agents: null, targets };
    }
    const mapped = LEGACY_LOCATION_ALIASES[target] ?? target;
    const loc = findSkillLocation(mapped);
    if (loc) {
      const info = resolveLocationInfo(loc, home);
      return {
        scope: "global",
        projectDir: null,
        agents: null,
        targets: [
          {
            key: info.normalizedKey,
            locationIds: [info.id],
            path: info.path,
            display: info.display,
            viaEnv: info.viaEnv,
            shared: info.shared,
          },
        ],
      };
    }
    if (isCustomPathTarget(target)) {
      const abs = resolve(cwd, target);
      return {
        scope: "global",
        projectDir: null,
        agents: null,
        targets: [
          {
            key: normalizeLocationKey(abs),
            locationIds: [],
            path: abs,
            display: displayHomePath(abs, home),
            viaEnv: null,
            shared: false,
          },
        ],
      };
    }
    const validIds = ["agents", "claude", "workbuddy", "gemini", "both", "all", ...SKILL_LOCATIONS.map((l) => l.id)];
    throw new Error(`非法 --target '${target}'（可选: ${[...new Set(validIds)].join(", ")} 或目录路径）`);
  }

  const effectiveAgents = agents ?? resolveDefaultAgentIds(home);
  for (const id of effectiveAgents) {
    if (!findAgent(id)) throw new Error(`未知 Agent '${id}'`);
  }
  const derived = deriveWriteTargets(effectiveAgents, home);
  return {
    scope: "global",
    projectDir: null,
    agents: effectiveAgents,
    targets: derived.map((t) => ({
      key: t.key,
      locationIds: t.locationIds,
      path: t.path,
      display: t.display,
      viaEnv: t.viaEnv,
      shared: t.shared,
    })),
  };
}

export function computeTargetSlotDigest(targetRoot, skillName) {
  const absRoot = resolve(targetRoot);
  const entryPath = join(absRoot, skillName);
  const lst = lstatSync(entryPath, { throwIfNoEntry: false });
  if (!lst) return [absRoot, skillName, "absent"];
  if (lst.isSymbolicLink()) {
    let linkTarget = null;
    try {
      linkTarget = readlinkSync(entryPath);
    } catch {
      linkTarget = "symlink";
    }
    return [absRoot, skillName, "link", linkTarget];
  }
  if (!lst.isDirectory()) return [absRoot, skillName, "file", lst.size];
  const receipt = readReceipt(entryPath, absRoot, skillName);
  const tree = scanTree(entryPath, { strict: false });
  return [absRoot, skillName, "dir", receipt, tree.artifact, tree.irregular, tree.busy];
}

export function computeOperationPreviewDigest(payload) {
  return `sha256:${sha256Hex(JSON.stringify(payload))}`;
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
      if (record.kind === "git") {
        const verifiedCommit = resolveVerifiedExternalSkillCommit(record, sk, { home }) ?? sk.commit ?? record.commit;
        const resolved = resolveLocalCachedTier1Skill(
          {
            name: sk.name,
            sourceId: record.id,
            source: extSourceTag,
            url: record.url,
            commit: verifiedCommit,
            subdir: sk.subdir ?? ".",
            files: sk.files ?? null,
            artifact: sk.artifact ?? null,
          },
          { home },
        );
        if (resolved) return resolved;
      } else {
        const snapDir = join(externalLibraryRoot(home), record.id, sk.name);
        if (!existsSync(join(snapDir, "SKILL.md"))) continue;
        try {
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
        } catch {
          continue;
        }
      }
    }
  }
  return null;
}

function persistLibrarySkillSnapshot(candidateDir, { home, sourceId, skillName }) {
  const libSkillDir = join(externalLibraryRoot(home), sourceId, skillName);
  const parentDir = dirname(libSkillDir);
  mkdirSync(parentDir, { recursive: true });
  const stagingDir = join(parentDir, `.staging-${skillName}-${randomToken()}`);
  try {
    copyCleanDirectoryTree(candidateDir, stagingDir);
    rmSync(libSkillDir, { recursive: true, force: true });
    renameSync(stagingDir, libSkillDir);
  } finally {
    rmSync(stagingDir, { recursive: true, force: true });
  }
  const scanned = scanTree(libSkillDir, { strict: true });
  const expectedFiles = Object.fromEntries(scanned.files.map((f) => [f.path, f.sha256]));
  return {
    dir: libSkillDir,
    files: expectedFiles,
    manifest: scanned.files.map((f) => f.path),
    artifact: scanned.artifact,
  };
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
  const targetScope = resolveExternalWriteTargets({ agents, target, projectDir, home, cwd });

  const tempWorkRoot = mkdtempSync(join(tmpdir(), "pskills-ext-work-"));
  try {
    let gitCommit = null;
    let gitRef = null;
    let normalizedGitUrl = null;
    let fetchedBareDir = null;
    const inspectRoot = join(tempWorkRoot, "extracted");

    if (classified.kind === "git") {
      gitRef = ref && String(ref).trim() ? String(ref).trim() : "HEAD";
      const cacheRoot = dryRun ? join(tempWorkRoot, "tier1-cache") : resolveTier1CacheRoot({ home });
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
      extractZipArchive(classified.archivePath, inspectRoot);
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

    const targetPreviewRows = [...targetScope.targets]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((loc) => [
        loc.key,
        candidates
          .map((c) => c.name)
          .sort()
          .map((name) => computeTargetSlotDigest(loc.path, name)),
      ]);

    const preview = computeOperationPreviewDigest([
      "external-add",
      classified.sourceId,
      classified.kind,
      gitCommit,
      candidatePreviewRows,
      [
        doctor.blocked,
        doctor.status,
        doctor.summary,
        doctor.executables ?? [],
        doctor.toolNameWarnings ?? [],
        (doctor.collisions ?? []).map((c) => [c.kind, c.name, c.target ?? null, c.existingSource ?? null]),
      ],
      targetPreviewRows,
    ]);

    if (expectedPreview !== null && expectedPreview !== undefined && preview !== expectedPreview) {
      throw Object.assign(new Error("预览已变化，请重新预检后再确认"), {
        status: 409,
        code: "conflict",
        preview,
      });
    }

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

    // Build ResolvedSkills (using temporary inspect dirs during dryRun so ~/.parking-agents is never written)
    const resolvedSkills = [];
    const registeredSkills = [];

    for (const cand of candidates) {
      const extSourceTag = `external:${classified.sourceId}/${cand.name}`;
      if (dryRun) {
        const scanned = scanTree(cand.dir, { strict: true });
        const fileMap = Object.fromEntries(scanned.files.map((f) => [f.path, f.sha256]));
        const refVal = gitCommit ?? scanned.artifact;
        resolvedSkills.push({
          name: cand.name,
          tier: 1,
          source: extSourceTag,
          sourceRef: refVal,
          upstreamHash: refVal,
          rulesHash: null,
          dir: cand.dir,
          manifest: scanned.files.map((f) => f.path),
          expectedFiles: fileMap,
          expectedArtifact: scanned.artifact,
        });
        registeredSkills.push({
          name: cand.name,
          subdir: cand.subdir,
          artifact: scanned.artifact,
          files: fileMap,
        });
      } else if (classified.kind === "git") {
        const expectedDigests = gitDigestsBySubdir.get(cand.subdir);
        const materialized = materializeTier1Skill(
          {
            name: cand.name,
            sourceId: classified.sourceId,
            source: extSourceTag,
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
      } else {
        const snap = persistLibrarySkillSnapshot(cand.dir, {
          home,
          sourceId: classified.sourceId,
          skillName: cand.name,
        });
        resolvedSkills.push({
          name: cand.name,
          tier: 1,
          source: extSourceTag,
          sourceRef: snap.artifact,
          upstreamHash: snap.artifact,
          rulesHash: null,
          dir: snap.dir,
          manifest: snap.manifest,
          expectedFiles: snap.files,
          expectedArtifact: snap.artifact,
        });
        registeredSkills.push({
          name: cand.name,
          subdir: cand.subdir,
          artifact: snap.artifact,
          files: snap.files,
        });
      }
    }

    const selectedNames = resolvedSkills.map((s) => s.name);
    const cache = new Map();
    const targetResults = [];
    let anyFailure = false;

    for (const loc of targetScope.targets) {
      const rows = copyBatch({
        target: loc.path,
        all: resolvedSkills,
        selected: selectedNames,
        verb: "install",
        dryRun,
        cache,
        root: wsRoot,
        sweepRetired: false,
        platform,
      });
      const ok = rows.failures.length === 0 && rows.skippedConflict.length === 0 && rows.skippedSource.length === 0;
      if (!ok) anyFailure = true;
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

    if (!dryRun) {
      const now = new Date().toISOString();
      const reg = loadExternalSourcesRegistry({ home });
      const existingIdx = reg.sources.findIndex((s) => s.id === classified.sourceId);
      const prev = existingIdx >= 0 ? reg.sources[existingIdx] : null;
      const mergedSkillsMap = new Map((prev?.skills ?? []).map((sk) => [sk.name, sk]));
      for (const sk of registeredSkills) mergedSkillsMap.set(sk.name, sk);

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
        id: classified.sourceId,
        kind: classified.kind,
        label: classified.label,
        input: classified.input,
        dirPath: classified.dirPath ?? prev?.dirPath ?? null,
        url: normalizedGitUrl,
        ref: gitRef,
        commit: gitCommit,
        skills: [...mergedSkillsMap.values()],
        scope: targetScope.scope,
        projectDir: targetScope.projectDir ?? prev?.projectDir ?? null,
        targets: [...mergedTargetsMap.values()],
        addedAt: prev?.addedAt ?? now,
        updatedAt: now,
      };
      if (existingIdx >= 0) reg.sources[existingIdx] = record;
      else reg.sources.push(record);
      saveExternalSourcesRegistry(reg, { home });
    }

    return {
      schemaVersion: 1,
      ok: !anyFailure,
      blocked: false,
      dryRun,
      preview,
      source: sourceSummary,
      installedSkills: selectedNames,
      candidates: candidates.map((c) => ({ name: c.name, subdir: c.subdir })),
      doctor,
      targets: targetResults,
    };
  } finally {
    rmSync(tempWorkRoot, { recursive: true, force: true });
  }
}

function collectLocationsForSource(record, home) {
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
  for (const loc of resolveAllUniqueLocations(home)) {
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

  return reg.sources.map((record) => {
    const candidateLocs = collectLocationsForSource(record, home);
    const installations = [];
    for (const loc of candidateLocs) {
      if (!existsSync(loc.path)) continue;
      for (const sk of record.skills ?? []) {
        const installDir = join(loc.path, sk.name);
        if (!existsSync(installDir)) continue;
        const receipt = readReceipt(installDir, loc.path, sk.name);
        if (!receipt || receipt.source !== `external:${record.id}/${sk.name}`) continue;
        const st = inspect(loc.path, sk.name, null, cache, { root: repoRoot });
        installations.push({
          targetKey: loc.key,
          locationIds: loc.locationIds,
          display: loc.display,
          path: loc.path,
          skillName: sk.name,
          state: st.state,
          localChanged: Boolean(st.localChanged),
          installedRef: receipt.sourceRef,
        });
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
      } else if (!cacheRoot) {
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

export function updateExternalSources({
  sourceId = null,
  skills = null,
  agents = null,
  target = null,
  projectDir = null,
  dryRun = false,
  expectedPreview = null,
  home = userHome(),
  cwd = process.cwd(),
  repoRoot = defaultRepoRoot,
  platform = process.platform,
  doctorInspector = inspectExternalCandidates,
} = {}) {
  const wsRoot = effectiveRepoRoot(repoRoot === defaultRepoRoot ? null : repoRoot);
  const reg = loadExternalSourcesRegistry({ home });
  let selectedRecords = [];
  if (sourceId !== null && sourceId !== undefined && String(sourceId).trim() !== "") {
    const idx = findRegisteredSourceIndex(reg.sources, String(sourceId));
    if (idx === -1) {
      const err = new Error(`未找到已登记的外部技能源: ${sourceId}`);
      err.status = 404;
      err.code = "not_found";
      throw err;
    }
    if (reg.sources[idx].kind !== "git" && reg.sources[idx].kind !== "dir") {
      const err = new Error(`外部技能源 '${reg.sources[idx].label}' (${reg.sources[idx].kind}) 不是 Git 仓库或本地目录，不支持自动升级`);
      err.status = 400;
      err.code = "bad_request";
      throw err;
    }
    selectedRecords = [reg.sources[idx]];
  } else {
    selectedRecords = reg.sources.filter((s) => s.kind === "git" || s.kind === "dir");
  }

  const hasExplicitTargetScope = agents !== null || target !== null || projectDir !== null;
  const explicitTargets = hasExplicitTargetScope
    ? resolveExternalWriteTargets({ agents, target, projectDir, home, cwd }).targets
    : null;

  const skillFilterSet =
    Array.isArray(skills) && skills.length > 0
      ? new Set(skills.map((s) => String(s).trim()).filter(Boolean))
      : null;

  const tempWorkRoot = mkdtempSync(join(tmpdir(), "pskills-ext-update-"));
  try {
    const updatedSources = [];
    let anyFailure = false;
    let registryMutated = false;

    for (const record of selectedRecords) {
      const activeSkills = (record.skills ?? []).filter(
        (sk) => !skillFilterSet || skillFilterSet.has(sk.name),
      );
      if (skillFilterSet && activeSkills.length === 0) {
        continue;
      }

      const resolvedSkills = [];
      const nextSkillRecordsMap = new Map((record.skills ?? []).map((sk) => [sk.name, sk]));
      let refToFetch = record.ref || "HEAD";
      let oldCommit = record.commit ?? null;
      let newCommit = record.commit ?? null;
      let advanced = false;
      let changedFiles = [];

      if (record.kind === "dir") {
        const baseDir = record.dirPath ?? resolve(cwd, record.input ?? "");
        if (!existsSync(baseDir) || !statSync(baseDir).isDirectory()) {
          if (sourceId !== null && sourceId !== undefined && String(sourceId).trim() !== "") {
            throw new Error(`未找到本地外部技能目录: ${baseDir}`);
          }
          continue;
        }
        refToFetch = "dir";
        const discovered = discoverExternalCandidates(baseDir, { defaultName: record.label });
        const byName = new Map(discovered.map((c) => [c.name, c]));
        const oldArtifacts = [];
        const newArtifacts = [];
        for (const sk of activeSkills) {
          const cand = byName.get(sk.name);
          if (!cand) continue;
          oldArtifacts.push(`${sk.name}:${sk.artifact ?? ""}`);
          const extSourceTag = `external:${record.id}/${sk.name}`;
          if (dryRun) {
            const scanned = scanTree(cand.dir, { strict: true });
            const fileMap = Object.fromEntries(scanned.files.map((f) => [f.path, f.sha256]));
            newArtifacts.push(`${sk.name}:${scanned.artifact}`);
            resolvedSkills.push({
              name: sk.name,
              tier: 1,
              source: extSourceTag,
              sourceRef: scanned.artifact,
              upstreamHash: scanned.artifact,
              rulesHash: null,
              dir: cand.dir,
              manifest: scanned.files.map((f) => f.path),
              expectedFiles: fileMap,
              expectedArtifact: scanned.artifact,
            });
          } else {
            const snap = persistLibrarySkillSnapshot(cand.dir, {
              home,
              sourceId: record.id,
              skillName: sk.name,
            });
            newArtifacts.push(`${sk.name}:${snap.artifact}`);
            resolvedSkills.push({
              name: sk.name,
              tier: 1,
              source: extSourceTag,
              sourceRef: snap.artifact,
              upstreamHash: snap.artifact,
              rulesHash: null,
              dir: snap.dir,
              manifest: snap.manifest,
              expectedFiles: snap.files,
              expectedArtifact: snap.artifact,
            });
            nextSkillRecordsMap.set(sk.name, {
              name: sk.name,
              subdir: cand.subdir,
              artifact: snap.artifact,
              files: snap.files,
            });
          }
        }
        oldCommit = oldArtifacts.join("|") || null;
        newCommit = newArtifacts.join("|") || null;
        advanced = oldCommit !== newCommit;
      } else {
        const cacheRoot = dryRun ? join(tempWorkRoot, `cache-${record.id}`) : resolveTier1CacheRoot({ home });
        const fetched = fetchRef({ url: record.url, ref: refToFetch, cacheRoot, home });
        for (const [sName, existingSk] of nextSkillRecordsMap.entries()) {
          const verifiedExistingCommit = resolveVerifiedExternalSkillCommit(record, existingSk, {
            home,
            bareDir: fetched.bareDir,
          });
          if (verifiedExistingCommit && verifiedExistingCommit !== existingSk.commit) {
            nextSkillRecordsMap.set(sName, { ...existingSk, commit: verifiedExistingCommit });
          }
        }
        oldCommit = record.commit;
        newCommit = fetched.commit;
        advanced = oldCommit !== newCommit;

        if (oldCommit && advanced && !dryRun) {
          try {
            const diffOut = diffTier1Commits({
              url: record.url,
              oldCommit,
              newCommit,
              home,
            });
            const fileSet = new Set();
            for (const line of diffOut.split(/\r?\n/)) {
              const m = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
              if (m) fileSet.add(m[2]);
            }
            changedFiles = [...fileSet];
          } catch {
            changedFiles = [];
          }
        }

        const inspectDir = join(tempWorkRoot, `tree-${record.id}`);
        extractTreeAtCommit({
          bareDir: fetched.bareDir,
          commit: newCommit,
          destDir: inspectDir,
          subdir: ".",
        });

        const updateCandidates = [];
        const digestsBySkill = new Map();
        for (const sk of activeSkills) {
          const subdir = sk.subdir ?? ".";
          const candDir = subdir !== "." ? join(inspectDir, ...subdir.split("/")) : inspectDir;
          const digests = computeCommitTreeDigests({
            bareDir: fetched.bareDir,
            commit: newCommit,
            subdir,
          });
          verifyCachedSkillTree(candDir, {
            files: digests.files,
            artifact: digests.artifact,
            requireSkillMd: true,
          });
          digestsBySkill.set(sk.name, { subdir, candDir, digests });
          updateCandidates.push({
            name: sk.name,
            folderName: sk.name,
            subdir,
            dir: candDir,
          });
        }

        if (typeof doctorInspector === "function") {
          const builtInNames = [
            ...listAvailableRepoSkillMeta({ repoRoot: wsRoot }).map((s) => s.name),
            ...loadCatalog({ repoRoot: wsRoot }).delegated.map((d) => d.name),
          ];
          const doc = doctorInspector({
            candidates: updateCandidates,
            builtInNames,
            targets: explicitTargets ?? [],
            sourceId: record.id,
            platform,
          });
          if (doc.blocked) {
            throw new Error(`更新前静态体检未通过 (${record.label}): 存在重名冲突或无效 SKILL.md`);
          }
        }

        for (const sk of activeSkills) {
          const extSourceTag = `external:${record.id}/${sk.name}`;
          const { subdir, candDir, digests } = digestsBySkill.get(sk.name);
          if (dryRun) {
            resolvedSkills.push({
              name: sk.name,
              tier: 1,
              source: extSourceTag,
              sourceRef: newCommit,
              upstreamHash: newCommit,
              rulesHash: null,
              dir: candDir,
              manifest: digests.manifest,
              expectedFiles: digests.files,
              expectedArtifact: digests.artifact,
            });
          } else {
            const materialized = materializeTier1Skill(
              {
                name: sk.name,
                sourceId: record.id,
                source: extSourceTag,
                url: record.url,
                commit: newCommit,
                subdir,
                files: digests.files,
                artifact: digests.artifact,
                allowUnlocked: false,
              },
              { home },
            );
            resolvedSkills.push(materialized);
            nextSkillRecordsMap.set(sk.name, {
              name: sk.name,
              subdir,
              commit: newCommit,
              artifact: materialized.expectedArtifact,
              files: materialized.expectedFiles,
            });
          }
        }
      }

      // Resolve targets that currently hold installed copies of this source (or explicit target scope)
      let targetsForRecord = explicitTargets;
      if (!targetsForRecord) {
        const candidateLocs = collectLocationsForSource(record, home);
        const recordedKeys = new Set((record.targets ?? []).map((t) => t.key));
        targetsForRecord = candidateLocs.filter((loc) => {
          if (!existsSync(loc.path)) return recordedKeys.has(loc.key);
          for (const sk of activeSkills) {
            const receipt = readReceipt(join(loc.path, sk.name), loc.path, sk.name);
            if (receipt?.source === `external:${record.id}/${sk.name}`) return true;
          }
          return false;
        });
      }

      const selectedNames = resolvedSkills.map((s) => s.name);
      const cache = new Map();
      const targetResults = [];
      for (const loc of targetsForRecord) {
        const rows = copyBatch({
          target: loc.path,
          all: resolvedSkills,
          selected: selectedNames,
          verb: "install",
          dryRun,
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

      if (!dryRun) {
        const regIdx = reg.sources.findIndex((s) => s.id === record.id);
        if (regIdx >= 0) {
          reg.sources[regIdx] = {
            ...reg.sources[regIdx],
            commit: record.kind === "git" ? newCommit : null,
            skills: [...nextSkillRecordsMap.values()],
            updatedAt: new Date().toISOString(),
          };
          registryMutated = true;
        }
      }

      updatedSources.push({
        id: record.id,
        label: record.label,
        kind: record.kind,
        ref: refToFetch,
        oldCommit,
        newCommit,
        advanced,
        changedFiles,
        skills: selectedNames,
        targets: targetResults,
      });
    }

    if (!dryRun && registryMutated) {
      saveExternalSourcesRegistry(reg, { home });
    }

    return {
      schemaVersion: 1,
      ok: !anyFailure,
      command: "update",
      dryRun,
      sources: updatedSources,
    };
  } finally {
    rmSync(tempWorkRoot, { recursive: true, force: true });
  }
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

  if (uninstall) {
    const hasExplicitTargetScope = agents !== null || target !== null || projectDir !== null;
    const locations = hasExplicitTargetScope
      ? resolveExternalWriteTargets({ agents, target, projectDir, home, cwd }).targets
      : collectLocationsForSource(record, home);

    const cache = new Map();
    for (const loc of locations) {
      if (!existsSync(loc.path)) continue;
      const removed = [];
      const skippedConflict = [];
      const skipped = [];
      const failures = [];

      for (const sk of record.skills ?? []) {
        const installDir = join(loc.path, sk.name);
        if (!existsSync(installDir)) continue;
        const receipt = readReceipt(installDir, loc.path, sk.name);
        if (!receipt || receipt.source !== `external:${record.id}/${sk.name}`) continue;

        const st = inspect(loc.path, sk.name, null, cache, { root: repoRoot });
        if (!st.allowedActions.includes("uninstall")) {
          skippedConflict.push(sk.name);
          skipped.push({ name: sk.name, reason: st.state, kind: "conflict" });
          continue;
        }
        if (!dryRun) {
          const row = uninstallSkill({
            targetRoot: loc.path,
            name: sk.name,
            expectedPreview: st.preview,
            root: repoRoot,
          });
          if (row.action !== "uninstalled" && row.action !== "absent") {
            skippedConflict.push(sk.name);
            skipped.push({ name: sk.name, reason: row.reasons?.join(", ") || row.action, kind: "conflict" });
            continue;
          }
        }
        removed.push(sk.name);
      }

      if (removed.length > 0 || skippedConflict.length > 0 || failures.length > 0) {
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
          skippedConflict,
          skippedSource: [],
          skipped,
          ok: failures.length === 0,
          error: failures.join(", ") || null,
        });
      }
    }
  }

  if (!dryRun && !anyFailure) {
    reg.sources.splice(idx, 1);
    saveExternalSourcesRegistry(reg, { home });
    if (record.kind === "dir" || record.kind === "archive") {
      rmSync(join(externalLibraryRoot(home), record.id), { recursive: true, force: true });
    }
  }

  return {
    schemaVersion: 1,
    ok: !anyFailure,
    command: "source-remove",
    dryRun,
    uninstall,
    removedSource: {
      id: record.id,
      label: record.label,
      kind: record.kind,
      skills: (record.skills ?? []).map((s) => s.name),
    },
    targets: targetResults,
  };
}

export { diffTier1Commits, resolveAllUniqueLocations };
