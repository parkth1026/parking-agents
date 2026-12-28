#!/usr/bin/env node
/**
 * Friend Share Bundle Packager (#275).
 * Pure zero-dependency Node `.mjs` ZIP builder (`node:zlib` deflateRawSync + CRC-32 + UNIX mode bits).
 *
 * Builds the public archive from Git HEAD and freshly compiled frontend assets.
 *
 * Usage:
 *   node scripts/build-share-bundle.mjs [--out <path>] [--json]
 */

import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { crc32 as zlibCrc32, deflateRawSync } from "node:zlib";
import {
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
  const out = execFileSync("git", ["--git-dir=.git", "--no-optional-locks", "ls-tree", "-r", "-z", "HEAD"], {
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
    const batchRes = spawnSync("git", ["--git-dir=.git", "--no-optional-locks", "cat-file", "--batch"], {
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

function walkRegularFiles(baseDir) {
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
        out.push(toPosix(relative(baseDir, abs)));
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

const appPath = "apps/skill-manager";
const distPath = `${appPath}/dist`;

function checkFrontendDependencies(modules, lockBytes) {
  try {
    const expected = JSON.parse(lockBytes).packages;
    const installed = JSON.parse(readFileSync(join(modules, ".package-lock.json"), "utf8")).packages;
    if (!expected?.[""] || !installed || typeof installed !== "object" || Array.isArray(installed)) {
      throw new Error("缺少 packages 记录");
    }
    for (const key of new Set([...Object.keys(expected), ...Object.keys(installed)])) {
      if (!key) continue;
      const pkg = expected[key];
      const local = installed[key];
      if (pkg?.optional === true && local === undefined) continue;
      if (
        !pkg?.version || pkg.version !== local?.version ||
        (!pkg.integrity && pkg.inBundle !== true) ||
        pkg.integrity !== local.integrity || pkg.inBundle !== local.inBundle
      ) {
        throw new Error(key);
      }
    }
  } catch (err) {
    throw new Error(`前端依赖记录缺失或与 HEAD 不一致（${err.message}），请运行 npm --prefix apps/skill-manager ci`);
  }
}

function buildFrontendAssets(repoRoot, paths, readTrackedBlob) {
  const modules = resolve(repoRoot, appPath, "node_modules");
  checkFrontendDependencies(modules, readTrackedBlob(`${appPath}/package-lock.json`));
  const base = realpathSync(tmpdir());
  const workspace = mkdtempSync(join(base, "share-bundle-head-ui-"));
  const app = join(workspace, appPath);
  const link = join(app, "node_modules");
  const dist = join(app, "dist");
  try {
    for (const rel of paths) {
      if (!rel.startsWith(`${appPath}/`)) continue;
      const dst = resolve(workspace, rel);
      if (!dst.startsWith(app + sep)) throw new Error(`无效的前端路径: ${rel}`);
      mkdirSync(dirname(dst), { recursive: true });
      writeFileSync(dst, readTrackedBlob(rel));
    }
    symlinkSync(modules, link, process.platform === "win32" ? "junction" : "dir");
    const options = {
      cwd: app,
      encoding: "utf8",
      windowsHide: true,
      env: { ...process.env, npm_config_offline: "true" },
    };
    const build = process.platform === "win32"
      ? spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", "npm run build"], options)
      : spawnSync("npm", ["run", "build"], options);
    if (build.status !== 0) {
      throw new Error(`HEAD 前端构建失败，请检查 npm --prefix apps/skill-manager ci 的安装结果\n${build.error ?? build.stdout}\n${build.stderr ?? ""}`);
    }
    const hash = computeFrontendSourceHash(app);
    if (!hash || !existsSync(join(dist, "index.html"))) throw new Error("HEAD 前端源码或构建产物不完整");
    writeFileSync(join(dist, ".build-stamp"), `${hash}\n`);
    const assets = new Map();
    for (const file of walkRegularFiles(dist)) {
      assets.set(`${distPath}/${file}`, readFileSync(join(dist, file)));
    }
    return assets;
  } finally {
    if (dirname(workspace) !== base || realpathSync(workspace) !== workspace) {
      throw new Error(`临时构建目录路径异常: ${workspace}`);
    }
    if (lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) unlinkSync(link);
    rmSync(workspace, { recursive: true, force: true, maxRetries: 3 });
  }
}

export function buildShareBundle({
  repoRoot = defaultRepoRoot,
  outFile = null,
} = {}) {
  const destPath = resolve(repoRoot, outFile ?? join("artifacts", "parking-skills-share.zip"));
  let snapshot;
  try {
    if (!existsSync(join(repoRoot, ".git"))) throw new Error("缺少 .git");
    snapshot = readGitHeadSnapshot(repoRoot);
  } catch (err) {
    throw new Error(`请在本项目的 Git 检出目录打包，并确认 HEAD 有可读提交（${err.message}）`);
  }
  const { trackedPaths, execSet, readTrackedBlob } = snapshot;
  const readBaseFileText = (rel) => readTrackedBlob(rel)?.toString("utf8") ?? null;
  const rawReleaseCfgText = readBaseFileText("config/public-release.json");
  if (!rawReleaseCfgText) throw new Error("HEAD 缺少 config/public-release.json");
  const rawReleaseCfg = JSON.parse(rawReleaseCfgText);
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

  const sourcePaths = trackedPaths.filter((rel) =>
    !rel.split("/").includes("node_modules") &&
    rel !== distPath && !rel.startsWith(`${distPath}/`) &&
    !rel.startsWith(".git/") && rel !== ".git"
  );
  const assets = buildFrontendAssets(repoRoot, sourcePaths, readTrackedBlob);
  const readBaseFileBytes = (rel) => assets.get(rel) ?? readTrackedBlob(rel);
  const relPathSet = new Set(sourcePaths.filter((rel) => !matchesExcludedPath(rel, excludedPrefixes)));
  for (const rel of assets.keys()) relPathSet.add(rel);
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
      executable: !assets.has(rel) && isUnixExecutableEntry(rel, bytes, execSet),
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
    console.log("从本项目的 Git HEAD 打包，在临时目录构建前端，不使用本地 dist。");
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
