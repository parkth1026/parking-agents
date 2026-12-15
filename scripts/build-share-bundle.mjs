#!/usr/bin/env node
/**
 * Friend Share Bundle Packager (#275).
 * Pure zero-dependency Node `.mjs` ZIP builder (`node:zlib` deflateRawSync + CRC-32 + UNIX mode bits).
 *
 * Produces a 100% MIT-compliant, 0-leak, 0-AGPL, 0-node_modules, prebuilt-`dist` `.zip` archive
 * ready for instant <1s launch via `manage-skills.cmd` / `./manage-skills.command`.
 *
 * Usage:
 *   node scripts/build-share-bundle.mjs [--out <path>] [--json]
 */

import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { crc32 as zlibCrc32, deflateRawSync } from "node:zlib";
import {
  loadPublicReleaseConfig,
  matchesExcludedPath,
  runSanitizationCheck,
} from "./check-public-sanitization.mjs";
import { buildDeclarations } from "./check-third-party-deps.mjs";
import { extractZipArchive } from "./skill-external-sources.mjs";
import { computeFrontendSourceHash } from "./skill-manager.mjs";

const defaultRepoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const byUtf8 = (a, b) => Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
const toPosix = (p) => p.split(sep).join("/").replace(/\\/g, "/").replace(/^\.\/+/, "");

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

function encodeDosDateTime(date = new Date()) {
  const year = Math.max(1980, Math.min(2107, date.getUTCFullYear()));
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const hours = date.getUTCHours();
  const minutes = date.getUTCMinutes();
  const seconds = Math.floor(date.getUTCSeconds() / 2);
  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

function hasBinaryExecMagic(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 4) return false;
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

function isUnixExecutableEntry(relPosix, bytes, gitExecSet) {
  if (gitExecSet.has(relPosix)) return true;
  if (relPosix.endsWith(".command") || relPosix.startsWith(".githooks/")) return true;
  if (relPosix.endsWith("/ssh-easy-link-linux-x64") || relPosix.endsWith("/ssh-easy-link-darwin-arm64")) return true;
  if (relPosix.startsWith("scripts/") && relPosix.endsWith(".mjs") && bytes.length >= 2) {
    if (bytes[0] === 0x23 && bytes[1] === 0x21) return true;
  }
  return hasBinaryExecMagic(bytes);
}

function readGitHeadSnapshot(root) {
  const env = { ...process.env };
  delete env.GIT_PREFIX;
  for (const key of ["GIT_DIR", "GIT_COMMON_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) {
    delete env[key];
  }
  const out = execFileSync("git", ["--no-optional-locks", "ls-tree", "-r", "-z", "HEAD"], {
    cwd: root,
    env,
    encoding: "utf8",
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 32 * 1024 * 1024,
  });
  const trackedPaths = [];
  const execSet = new Set();
  const oidByPath = new Map();
  for (const rec of out.split("\0")) {
    if (!rec) continue;
    const tab = rec.indexOf("\t");
    if (tab === -1) continue;
    const [mode, objType, oid] = rec.slice(0, tab).trim().split(/\s+/);
    const rel = toPosix(rec.slice(tab + 1));
    if (objType !== "blob" || mode === "120000" || mode === "160000") continue;
    trackedPaths.push(rel);
    oidByPath.set(rel, oid);
    if (mode === "100755") execSet.add(rel);
  }

  const uniqueOids = [...new Set(oidByPath.values())];
  const blobByOid = new Map();
  if (uniqueOids.length > 0) {
    const batchRes = spawnSync("git", ["--no-optional-locks", "cat-file", "--batch"], {
      cwd: root,
      env,
      input: Buffer.from(`${uniqueOids.join("\n")}\n`, "utf8"),
      windowsHide: true,
      maxBuffer: 256 * 1024 * 1024,
    });
    if (batchRes.status !== 0) {
      throw new Error(`git cat-file --batch HEAD failed: ${(batchRes.stderr || "").toString("utf8")}`);
    }
    const buf = batchRes.stdout;
    let offset = 0;
    while (offset < buf.length) {
      const nl = buf.indexOf(0x0a, offset);
      if (nl === -1) break;
      const header = buf.subarray(offset, nl).toString("utf8");
      const [oid, type, sizeStr] = header.split(" ");
      if (type !== "blob") {
        throw new Error(`Unexpected git cat-file header: ${header}`);
      }
      const size = Number(sizeStr);
      const bodyStart = nl + 1;
      const bodyEnd = bodyStart + size;
      blobByOid.set(oid, Buffer.from(buf.subarray(bodyStart, bodyEnd)));
      offset = bodyEnd + 1; // trailing LF after blob bytes
    }
  }

  return {
    trackedPaths,
    execSet,
    readTrackedBlob: (rel) => {
      const oid = oidByPath.get(rel);
      return oid ? (blobByOid.get(oid) ?? null) : null;
    },
  };
}

function walkRegularFiles(baseDir, relPrefix) {
  const out = [];
  if (!existsSync(baseDir)) return out;
  const walk = (cur) => {
    for (const entry of readdirSync(cur, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === ".git" || entry.name === ".DS_Store") continue;
      const abs = join(cur, entry.name);
      const lst = lstatSync(abs, { throwIfNoEntry: false });
      if (!lst || lst.isSymbolicLink()) continue;
      if (lst.isDirectory()) {
        walk(abs);
      } else if (lst.isFile()) {
        const sub = toPosix(relative(baseDir, abs));
        out.push(relPrefix ? `${relPrefix}/${sub}` : sub);
      }
    }
  };
  walk(baseDir);
  return out;
}

function buildPrunedCatalogBuffer(rawCatalogJson, privateSkillNames) {
  const catalog = JSON.parse(rawCatalogJson);
  const privateSet = new Set(privateSkillNames);

  if (Array.isArray(catalog.suites)) {
    catalog.suites = catalog.suites
      .map((suite) => ({
        ...suite,
        skills: (suite.skills ?? []).filter((name) => !privateSet.has(name)),
      }))
      .filter((suite) => suite.skills.length > 0);
  }

  if (Array.isArray(catalog.categories)) {
    catalog.categories = catalog.categories
      .map((cat) => ({
        ...cat,
        skills: (cat.skills ?? []).filter((name) => !privateSet.has(name)),
      }))
      .filter((cat) => cat.skills.length > 0);
  }

  if (catalog.recommended) {
    const validSuiteIds = new Set((catalog.suites ?? []).map((s) => s.id));
    if (Array.isArray(catalog.recommended.suiteIds)) {
      catalog.recommended.suiteIds = catalog.recommended.suiteIds.filter((id) => validSuiteIds.has(id));
    }
    if (Array.isArray(catalog.recommended.singleNames)) {
      catalog.recommended.singleNames = catalog.recommended.singleNames.filter((name) => !privateSet.has(name));
    }
  }

  if (Array.isArray(catalog.presets)) {
    catalog.presets = catalog.presets
      .map((preset) => ({
        ...preset,
        skills: (preset.skills ?? []).filter((name) => !privateSet.has(name)),
      }))
      .filter((preset) => preset.skills.length > 0);
  }

  if (catalog.overrides && typeof catalog.overrides === "object") {
    const nextOverrides = {};
    for (const [k, v] of Object.entries(catalog.overrides)) {
      if (!privateSet.has(k)) nextOverrides[k] = v;
    }
    catalog.overrides = nextOverrides;
  }

  return Buffer.from(`${JSON.stringify(catalog, null, 2)}\n`, "utf8");
}

function buildPrunedUpstreamJsonBuffers(readSourceText, excludedCopyleftPaths) {
  const overrides = new Map();
  const rawCfg = readSourceText("config/upstream-skills.json");
  if (!rawCfg) return overrides;
  const cfg = JSON.parse(rawCfg);
  const excludedSourceIds = new Set();

  for (const [id, src] of Object.entries(cfg.sources ?? {})) {
    if (typeof src?.target === "string" && matchesExcludedPath(src.target, excludedCopyleftPaths)) {
      excludedSourceIds.add(id);
      delete cfg.sources[id];
    }
  }
  if (excludedSourceIds.size === 0) return overrides;

  overrides.set("config/upstream-skills.json", Buffer.from(`${JSON.stringify(cfg, null, 2)}\n`, "utf8"));

  const rawLock = readSourceText("config/upstream-skills.lock.json");
  if (rawLock) {
    const lock = JSON.parse(rawLock);
    for (const id of excludedSourceIds) {
      if (lock.sources) delete lock.sources[id];
    }
    overrides.set("config/upstream-skills.lock.json", Buffer.from(`${JSON.stringify(lock, null, 2)}\n`, "utf8"));
  }

  return overrides;
}

function buildBundleSkillManifest(bundleRelPaths) {
  const nonThirdPartySkills = bundleRelPaths.filter(
    (p) => p.startsWith("skills/") && !p.startsWith("skills/third-party/"),
  );
  const candidateRoots = nonThirdPartySkills
    .filter((p) => p.endsWith("/SKILL.md"))
    .map((p) => p.slice(0, -"/SKILL.md".length))
    .filter((dir) => dir.split("/").every((seg) => seg && !seg.startsWith(".")))
    .sort(byUtf8);

  const skillRoots = [];
  for (const dir of candidateRoots) {
    if (skillRoots.some((parent) => dir.startsWith(`${parent}/`))) continue;
    skillRoots.push(dir);
  }

  const manifest = {};
  for (const relDir of skillRoots) {
    const prefix = `${relDir}/`;
    const files = nonThirdPartySkills
      .filter((p) => p.startsWith(prefix))
      .map((p) => p.slice(prefix.length))
      .sort(byUtf8);
    manifest[relDir] = files;
  }

  return {
    skillCount: skillRoots.length,
    buffer: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8"),
  };
}

function encodeZipArchive(entries) {
  const { dosTime, dosDate } = encodeDosDateTime();
  const localParts = [];
  const centralParts = [];
  let localOffset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.path, "utf8");
    const rawData = entry.bytes;
    const crc = computeCrc32(rawData);
    let method = 0;
    let payload = rawData;
    if (rawData.length > 0) {
      const deflated = deflateRawSync(rawData);
      if (deflated.length < rawData.length) {
        method = 8;
        payload = deflated;
      }
    }

    const versionMadeBy = (3 << 8) | 20; // UNIX + ZIP 2.0
    const versionNeeded = 20;
    const unixMode = entry.executable ? 0o100755 : 0o100644;
    const externalAttr = ((unixMode & 0xffff) << 16) >>> 0;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(versionNeeded, 4);
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc >>> 0, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, payload);

    const cdHeader = Buffer.alloc(46);
    cdHeader.writeUInt32LE(0x02014b50, 0);
    cdHeader.writeUInt16LE(versionMadeBy, 4);
    cdHeader.writeUInt16LE(versionNeeded, 6);
    cdHeader.writeUInt16LE(0x0800, 8); // UTF-8 filename flag
    cdHeader.writeUInt16LE(method, 10);
    cdHeader.writeUInt16LE(dosTime, 12);
    cdHeader.writeUInt16LE(dosDate, 14);
    cdHeader.writeUInt32LE(crc >>> 0, 16);
    cdHeader.writeUInt32LE(payload.length, 20);
    cdHeader.writeUInt32LE(rawData.length, 24);
    cdHeader.writeUInt16LE(nameBuf.length, 28);
    cdHeader.writeUInt16LE(0, 30);
    cdHeader.writeUInt16LE(0, 32);
    cdHeader.writeUInt16LE(0, 34);
    cdHeader.writeUInt16LE(0, 36);
    cdHeader.writeUInt32LE(externalAttr, 38);
    cdHeader.writeUInt32LE(localOffset, 42);

    centralParts.push(cdHeader, nameBuf);
    localOffset += localHeader.length + nameBuf.length + payload.length;
  }

  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(localOffset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function computeSnapshotFrontendHash(trackedPaths, readFileBytes) {
  const prefix = "apps/skill-manager/";
  const appRelFiles = trackedPaths
    .filter((p) => {
      if (!p.startsWith(prefix)) return false;
      const sub = p.slice(prefix.length);
      return (
        sub === "index.html" ||
        sub === "package.json" ||
        sub === "vite.config.ts" ||
        sub.startsWith("src/")
      );
    })
    .map((p) => p.slice(prefix.length))
    .sort(byUtf8);
  if (!appRelFiles.some((sub) => sub.startsWith("src/"))) return null;
  const outer = createHash("sha256");
  for (const relPosix of appRelFiles) {
    const raw = readFileBytes(`${prefix}${relPosix}`);
    if (!raw) continue;
    const payload = raw.includes(0)
      ? raw
      : Buffer.from(raw.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
    const digest = createHash("sha256").update(payload).digest("hex");
    outer.update(`${relPosix}\0${digest}\n`);
  }
  return outer.digest("hex");
}

export function buildShareBundle({
  repoRoot = defaultRepoRoot,
  outFile = null,
} = {}) {
  const destPath = resolve(repoRoot, outFile ?? join("artifacts", "parking-skills-share.zip"));

  // 1. Collect clean public tracked files from HEAD (when in a Git checkout)
  const hasGit = existsSync(join(repoRoot, ".git"));
  const headSnap = hasGit ? readGitHeadSnapshot(repoRoot) : null;
  const trackedPaths = headSnap
    ? headSnap.trackedPaths
    : walkRegularFiles(repoRoot, "").filter(
        (p) =>
          !p.startsWith("apps/skill-manager/dist/") &&
          !p.startsWith("artifacts/") &&
          !p.startsWith(".parking-agents/"),
      );
  const execSet = headSnap ? headSnap.execSet : new Set();

  // 2. Build or reuse prebuilt frontend dist matching the EXACT snapshot frontend source hash (HEAD)
  const appDir = join(repoRoot, "apps", "skill-manager");
  let activeDistDir = join(appDir, "dist");
  let tempFrontendWorkspace = null;

  try {
    const snapshotFrontendHash = headSnap
      ? computeSnapshotFrontendHash(trackedPaths, (rel) => headSnap.readTrackedBlob(rel))
      : computeFrontendSourceHash(appDir);
    const worktreeFrontendHash = computeFrontendSourceHash(appDir);

    if (headSnap && snapshotFrontendHash && snapshotFrontendHash !== worktreeFrontendHash) {
      // Working-tree frontend has uncommitted edits: build clean dist from HEAD snapshot in temp workspace!
      if (!existsSync(join(appDir, "node_modules"))) {
        const ensureDeps = spawnSync(
          process.execPath,
          [join(repoRoot, "scripts", "skill-manager.mjs"), "--build-only"],
          { cwd: repoRoot, encoding: "utf8" },
        );
        if (ensureDeps.status !== 0) {
          throw new Error(
            `Failed to prepare apps/skill-manager dependencies:\n${ensureDeps.stdout ?? ""}\n${ensureDeps.stderr ?? ""}`,
          );
        }
      }
      tempFrontendWorkspace = mkdtempSync(join(tmpdir(), "share-bundle-head-ui-"));
      const tempAppDir = join(tempFrontendWorkspace, "apps", "skill-manager");
      for (const rel of trackedPaths) {
        if (!rel.startsWith("apps/skill-manager/")) continue;
        const blob = headSnap.readTrackedBlob(rel);
        if (!blob) continue;
        const dst = join(tempFrontendWorkspace, ...rel.split("/"));
        mkdirSync(dirname(dst), { recursive: true });
        writeFileSync(dst, blob);
      }
      symlinkSync(
        join(appDir, "node_modules"),
        join(tempAppDir, "node_modules"),
        process.platform === "win32" ? "junction" : "dir",
      );
      const runBuild =
        process.platform === "win32"
          ? spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", "npm run build"], {
              cwd: tempAppDir,
              encoding: "utf8",
              shell: false,
            })
          : spawnSync("npm", ["run", "build"], { cwd: tempAppDir, encoding: "utf8", shell: false });
      if (runBuild.status !== 0) {
        throw new Error(
          `Failed to build clean HEAD apps/skill-manager/dist:\n${runBuild.stdout ?? ""}\n${runBuild.stderr ?? ""}`,
        );
      }
      activeDistDir = join(tempAppDir, "dist");
      writeFileSync(join(activeDistDir, ".build-stamp"), `${computeFrontendSourceHash(tempAppDir)}\n`, "utf8");
    } else {
      const buildRes = spawnSync(
        process.execPath,
        [join(repoRoot, "scripts", "skill-manager.mjs"), "--build-only"],
        { cwd: repoRoot, encoding: "utf8" },
      );
      if (buildRes.status !== 0) {
        throw new Error(
          `Failed to build apps/skill-manager/dist before packaging:\n${buildRes.stdout ?? ""}\n${buildRes.stderr ?? ""}`,
        );
      }
    }

    if (!existsSync(join(activeDistDir, "index.html")) || !existsSync(join(activeDistDir, ".build-stamp"))) {
      throw new Error("apps/skill-manager/dist/index.html or .build-stamp is missing after build");
    }

  const readBaseFileBytes = (rel) => {
    if (rel.startsWith("apps/skill-manager/dist/")) {
      const sub = rel.slice("apps/skill-manager/dist/".length);
      const absDist = join(activeDistDir, ...sub.split("/"));
      return existsSync(absDist) ? readFileSync(absDist) : null;
    }
    if (headSnap) {
      return headSnap.readTrackedBlob(rel);
    }
    const abs = join(repoRoot, ...rel.split("/"));
    const lst = lstatSync(abs, { throwIfNoEntry: false });
    if (!lst || !lst.isFile() || lst.isSymbolicLink()) return null;
    return readFileSync(abs);
  };
  const readBaseFileText = (rel) => {
    const b = readBaseFileBytes(rel);
    return b ? b.toString("utf8") : null;
  };

  const rawReleaseCfgText = readBaseFileText("config/public-release.json");
  const rawReleaseCfg = rawReleaseCfgText
    ? JSON.parse(rawReleaseCfgText)
    : loadPublicReleaseConfig(repoRoot);
  const cfg = {
    schemaVersion: 1,
    privatePaths: (rawReleaseCfg.privatePaths ?? []).map((s) =>
      String(s).trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, ""),
    ),
    excludedCopyleftPaths: (rawReleaseCfg.excludedCopyleftPaths ?? []).map((s) =>
      String(s).trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, ""),
    ),
    privateSkillNames: [...(rawReleaseCfg.privateSkillNames ?? [])],
  };
  const excludedPrefixes = [...cfg.privatePaths, ...cfg.excludedCopyleftPaths];

  const requiredPublicReleaseFiles = [
    "LICENSE",
    "THIRD_PARTY_NOTICES.md",
    "config/public-release.json",
    "scripts/check-public-sanitization.mjs",
    "scripts/build-share-bundle.mjs",
    ".github/workflows/ci.yml",
  ];

  const relPathSet = new Set();
  for (const rel of [...trackedPaths, ...requiredPublicReleaseFiles]) {
    if (rel.includes("/node_modules/") || rel.startsWith("node_modules/")) continue;
    if (rel === ".git" || rel.startsWith(".git/")) continue;
    if (matchesExcludedPath(rel, excludedPrefixes)) continue;
    if (readBaseFileBytes(rel) !== null) {
      relPathSet.add(rel);
    }
  }

  for (const distRel of walkRegularFiles(activeDistDir, "apps/skill-manager/dist")) {
    relPathSet.add(distRel);
  }

  const sortedRelPaths = [...relPathSet].sort(byUtf8);

  // 3. Build sanitized in-bundle config overrides (publicBundle stamp, catalog, skill-manifest, package.json, upstream & third-party-deps)
  const overrideBuffers = buildPrunedUpstreamJsonBuffers(readBaseFileText, cfg.excludedCopyleftPaths);
  overrideBuffers.set(
    "config/public-release.json",
    Buffer.from(`${JSON.stringify({ ...rawReleaseCfg, publicBundle: true }, null, 2)}\n`, "utf8"),
  );
  const rawCatalog = readBaseFileText("config/catalog.json");
  if (!rawCatalog) throw new Error("Missing config/catalog.json in source snapshot");
  overrideBuffers.set("config/catalog.json", buildPrunedCatalogBuffer(rawCatalog, cfg.privateSkillNames));

  const rawPkgText = readBaseFileText("package.json");
  if (rawPkgText) {
    const pkg = JSON.parse(rawPkgText);
    if (pkg.scripts && typeof pkg.scripts["test:upstream-sync"] === "string") {
      pkg.scripts["test:upstream-sync"] = pkg.scripts["test:upstream-sync"]
        .replace(/\s*&&\s*node\s+\.agents\/skills\/upstream-skills\/run-tests\.mjs\b/, "")
        .trim();
    }
    overrideBuffers.set("package.json", Buffer.from(`${JSON.stringify(pkg, null, 2)}\n`, "utf8"));
  }

  const manifestInfo = buildBundleSkillManifest(sortedRelPaths);
  overrideBuffers.set("config/skill-manifest.json", manifestInfo.buffer);

  if (relPathSet.has("config/third-party-dependencies.json")) {
    const virtualReader = (rel) => {
      const clean = String(rel).replace(/\\/g, "/");
      const buf = overrideBuffers.get(clean) ?? readBaseFileBytes(clean);
      if (!buf) throw new Error(`Missing virtual bundle file: ${clean}`);
      return buf;
    };
    const { manifest } = buildDeclarations(virtualReader);
    overrideBuffers.set(
      "config/third-party-dependencies.json",
      Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8"),
    );
  }

  // 4. Assemble ZIP entries with UNIX executable mode bits
  const entries = sortedRelPaths.map((rel) => {
    const bytes = overrideBuffers.get(rel) ?? readBaseFileBytes(rel);
    if (!bytes) throw new Error(`Missing source bytes for bundle entry: ${rel}`);
    return {
      path: rel,
      bytes,
      executable: isUnixExecutableEntry(rel, bytes, execSet),
    };
  });

  const zipBuffer = encodeZipArchive(entries);

  // 5. Self-extract & verify 0 sanitization/copyleft hits BEFORE writing output ZIP
  const verifyTmp = mkdtempSync(join(tmpdir(), "share-bundle-verify-"));
  try {
    extractZipArchive(zipBuffer, verifyTmp, {
      maxBytes: 256 * 1024 * 1024,
      maxEntries: 10000,
    });
    const checkReport = runSanitizationCheck({
      repoRoot,
      dir: verifyTmp,
      checkLicense: true,
    });
    if (!checkReport.ok) {
      const sample = checkReport.hits
        .slice(0, 10)
        .map((h) => `${h.file}:${h.line} [${h.rule}] ${h.snippet}`)
        .join("\n  ");
      throw new Error(`Share bundle failed pre-release sanitization/license check (${checkReport.hitCount} hits):\n  ${sample}`);
    }
  } finally {
    rmSync(verifyTmp, { recursive: true, force: true });
  }

  mkdirSync(dirname(destPath), { recursive: true });
  const tmpZip = `${destPath}.${process.pid}-${randomBytes(4).toString("hex")}.tmp`;
  try {
    writeFileSync(tmpZip, zipBuffer);
    renameSync(tmpZip, destPath);
  } finally {
    rmSync(tmpZip, { force: true });
  }

  return {
    schemaVersion: 1,
    ok: true,
    command: "pack",
    outFile: destPath,
    sizeBytes: zipBuffer.length,
    fileCount: entries.length,
    nonThirdPartySkillCount: manifestInfo.skillCount,
    sanitization: { ok: true, hitCount: 0 },
  };
  } finally {
    if (tempFrontendWorkspace) {
      rmSync(tempFrontendWorkspace, { recursive: true, force: true });
    }
  }
}

function parseCli(argv) {
  const opts = { outFile: null, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--help" || a === "-h") {
      opts.help = true;
    } else if (a === "--json") {
      opts.json = true;
    } else if (a === "--out") {
      const val = argv[++i];
      if (!val || val.startsWith("-")) throw new Error("--out 缺少输出路径");
      opts.outFile = val;
    } else {
      throw new Error(`未知参数: ${a}`);
    }
  }
  return opts;
}

export function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseCli(argv);
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    return 2;
  }
  if (opts.help) {
    console.log("用法: node scripts/build-share-bundle.mjs [--out <输出.zip>] [--json]");
    return 0;
  }
  try {
    const report = buildShareBundle({ outFile: opts.outFile });
    if (opts.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      const mib = (report.sizeBytes / (1024 * 1024)).toFixed(2);
      console.log(
        `已打包免编译分享包 → ${report.outFile}（${mib} MiB，共 ${report.fileCount} 个文件，敏感信息与 AGPL 校验 0 命中）`,
      );
    }
    return 0;
  } catch (err) {
    if (opts.json) {
      console.log(JSON.stringify({ schemaVersion: 1, ok: false, error: err.message }, null, 2));
    } else {
      console.error(`ERROR: ${err.message}`);
    }
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exit(main(process.argv.slice(2)));
}
