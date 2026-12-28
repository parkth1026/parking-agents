/**
 * Path identity for installer slots.
 *
 * Existing paths are compared by device and inode, which is right on case-sensitive volumes of any
 * platform. Text comparison is the fallback for paths that do not exist yet.
 */

import { closeSync, existsSync, fstatSync, lstatSync, openSync, readFileSync, readSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { stripWinDevicePrefix } from "./agent-registry.mjs";

const MANAGED_SKILL_NAME_RE = /^[a-z0-9][a-z0-9._-]*$/i;

export function isSafeDirEntryName(name) {
  return (
    typeof name === "string" &&
    name.length > 0 &&
    !/[\\/\x00-\x1f\x7f]/.test(name) &&
    name !== "." &&
    name !== ".."
  );
}

export function isValidManagedSkillName(name) {
  return typeof name === "string" && MANAGED_SKILL_NAME_RE.test(name) && !name.endsWith(".");
}

/**
 * 平台感知的路径文本归一化：Windows 与 macOS 折叠大小写，Linux 保留；盘符根保留尾部斜杠（`D:\` -> `d:/`）。
 * 单测可用 `platform` 指定比较语义。
 */
export function normalizePathForCompare(p, platform = process.platform) {
  const cleaned = stripWinDevicePrefix(p);
  const isUnc = /^\\\\[^\\]+\\[^\\]+/.test(cleaned);
  const isPosixAbs = cleaned.startsWith("/") && !cleaned.startsWith("//");
  const abs = isUnc || isPosixAbs || /^[a-zA-Z]:[\\/]/.test(cleaned) ? cleaned : resolve(cleaned);
  let posix = abs.replace(/\\/g, "/");
  if (/^[a-zA-Z]:\/+$/.test(posix)) posix = posix.slice(0, 3);
  else if (posix.length > 1) posix = posix.replace(/\/+$/, "");
  return platform === "win32" || platform === "darwin" ? posix.toLowerCase() : posix;
}

export function resolveStoredLinkTarget(linkPath, rawTarget) {
  const cleaned = stripWinDevicePrefix(rawTarget);
  if (/^\\\\[^\\]+\\[^\\]+/.test(cleaned) || /^[a-zA-Z]:[\\/]/.test(cleaned) || isAbsolute(cleaned)) {
    return cleaned;
  }
  return resolve(dirname(linkPath), cleaned);
}

export const readLinkDestination = (linkPath) => resolveStoredLinkTarget(linkPath, readlinkSync(linkPath));

export function realOrNull(path) {
  try {
    return realpathSync.native(path);
  } catch {
    return null;
  }
}

/** Real path of the nearest existing ancestor plus the segments that do not exist yet. */
export function physicalPath(path) {
  const abs = resolve(path);
  const real = realOrNull(abs);
  if (real) return real;
  const parent = dirname(abs);
  return parent === abs ? abs : join(physicalPath(parent), basename(abs));
}

/**
 * Real path of the nearest existing ancestor, or null when a dead link stands in the way:
 * nobody can tell where such a path would have led.
 */
export function nearestRealAncestor(path) {
  const abs = resolve(path);
  const real = realOrNull(abs);
  if (real) return real;
  const parent = dirname(abs);
  if (parent === abs || lstatSync(abs, { throwIfNoEntry: false })) return null;
  return nearestRealAncestor(parent);
}

/** `dev:ino`, or null when the path is absent or its filesystem has no stable ids. */
export function fileId(path, stat = statSync) {
  try {
    const st = stat(path, { bigint: true, throwIfNoEntry: false });
    return st?.ino ? `${st.dev}:${st.ino}` : null;
  } catch {
    return null;
  }
}

const sameText = (a, b) => normalizePathForCompare(a) === normalizePathForCompare(b);

/** Same directory on disk, following links. */
export function samePhysicalPath(a, b) {
  const [left, right] = [fileId(a), fileId(b)];
  return left || right ? left === right : sameText(physicalPath(a), physicalPath(b));
}

/** Same directory entry: the entry itself is not followed, its parent is. */
export function sameEntry(a, b) {
  if (!samePhysicalPath(dirname(a), dirname(b))) return false;
  const [left, right] = [fileId(a, lstatSync), fileId(b, lstatSync)];
  return left || right ? left === right : sameText(join("/", basename(a)), join("/", basename(b)));
}

export function isInside(child, root) {
  const rootId = fileId(root);
  const rootPhys = rootId ? null : normalizePathForCompare(physicalPath(root));
  for (let path = physicalPath(child); dirname(path) !== path; path = dirname(path)) {
    const parent = dirname(path);
    const parentId = fileId(parent);
    if (parentId || rootId ? parentId === rootId : normalizePathForCompare(physicalPath(parent)) === rootPhys) {
      return true;
    }
  }
  return false;
}

/** The name a repo skill installs under: `.install-name` when present, else its directory name. */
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

/**
 * Which directory entry a slot is: the identity of its parent directory plus its name. Equal for two
 * spellings of one slot; different once the parent is replaced, even at the same path. Previews pin it.
 * Pass `parentId: null` for the text form, used while the parent does not exist yet.
 */
export function slotId(path, parentId = fileId(dirname(path))) {
  const name = basename(path).normalize("NFC");
  return `${parentId ?? normalizePathForCompare(physicalPath(dirname(path)))}\0${process.platform === "win32" ? name.toLowerCase() : name}`;
}

/**
 * A plain file this user can read now. A symbolic link is refused because it may lead anywhere.
 * The file is really opened and read: access() does not see Windows share locks.
 */
export function isReadableRegularFile(path) {
  try {
    if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) return false;
    const fd = openSync(path, "r");
    try {
      const st = fstatSync(fd);
      if (!st.isFile()) return false;
      if (st.size > 0) readSync(fd, Buffer.alloc(1), 0, 1, 0);
      return true;
    } finally {
      closeSync(fd);
    }
  } catch {
    return false;
  }
}
