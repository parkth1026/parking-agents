import { randomBytes } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { normalizePathForCompare, physicalPath } from "./skill-paths.mjs";

const SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4));
const TRANSIENT_WIN_IO_CODES = new Set(["EBUSY", "EPERM", "EACCES"]);
const LOCK_CONTENTION_CODES = new Set(["EEXIST", "ENOTEMPTY", "EPERM", "EBUSY", "EACCES"]);
const TRANSIENT_LOCK_IO_CODES = new Set(["ENOENT", "EPERM", "EACCES", "EBUSY"]);
const DEFAULT_RENAME_DELAYS_MS = [20, 40, 80, 160];
const heldDirLocks = new Set();

export function randomToken() {
  return `${process.pid}-${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`;
}

export function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

export function sleepSync(ms) {
  if (ms > 0) Atomics.wait(SLEEP_BUF, 0, 0, ms);
}

export function renameWithRetry(
  from,
  to,
  { delaysMs = DEFAULT_RENAME_DELAYS_MS, platform = process.platform } = {},
) {
  try {
    renameSync(from, to);
    return;
  } catch (err) {
    if (platform !== "win32" || !TRANSIENT_WIN_IO_CODES.has(err?.code)) {
      throw err;
    }
    let lastErr = err;
    for (const ms of delaysMs) {
      sleepSync(ms);
      try {
        renameSync(from, to);
        return;
      } catch (retryErr) {
        lastErr = retryErr;
        if (!TRANSIENT_WIN_IO_CODES.has(retryErr?.code)) break;
      }
    }
    throw lastErr;
  }
}

export function writeFileAtomic(filePath, content, { encoding = "utf8", delaysMs } = {}) {
  const abs = resolve(filePath);
  mkdirSync(dirname(abs), { recursive: true });
  const tmpPath = join(dirname(abs), `.${basename(abs)}.${randomToken()}.tmp`);
  let moved = false;
  try {
    if (typeof content === "string") {
      writeFileSync(tmpPath, content, encoding);
    } else {
      writeFileSync(tmpPath, content);
    }
    renameWithRetry(tmpPath, abs, delaysMs ? { delaysMs } : undefined);
    moved = true;
  } finally {
    if (!moved) {
      try {
        rmSync(tmpPath, { force: true });
      } catch {
      }
    }
  }
}

export function writeJsonAtomic(filePath, data, options) {
  writeFileAtomic(filePath, `${JSON.stringify(data, null, 2)}\n`, options);
}

function readLockEntryPid(lockDir, entryName) {
  const m = /^(\d+)-/.exec(entryName);
  if (m) return Number(m[1]);
  try {
    const raw = readFileSync(join(lockDir, entryName), "utf8").trim();
    if (/^\d+$/.test(raw)) return Number(raw);
    const parsed = JSON.parse(raw);
    if (Number.isInteger(parsed?.pid) && parsed.pid > 0) return parsed.pid;
  } catch {
  }
  return null;
}

function lockError(message, status, code) {
  return Object.assign(new Error(message), { status, code });
}

function inspectAndReclaimStaleLock(lockDir, status, code, invalidMessage) {
  let lst;
  try {
    lst = lstatSync(lockDir);
  } catch (err) {
    if (TRANSIENT_LOCK_IO_CODES.has(err?.code)) return "retry";
    throw err;
  }
  if (!lst.isDirectory()) {
    throw lockError(invalidMessage, status, code);
  }
  let entries;
  try {
    entries = readdirSync(lockDir);
  } catch (err) {
    if (TRANSIENT_LOCK_IO_CODES.has(err?.code)) return "retry";
    throw err;
  }
  if (entries.length === 0) {
    // withDirLock always populates owner in tempDir before renaming into lockDir,
    // so an empty lockDir can only be a mid-release or an orphan whose rmdirSync lost a Windows handle race.
    try {
      rmdirSync(lockDir);
    } catch {
    }
    return "retry";
  }
  const deadEntries = [];
  let hasLiveOrUnknown = false;
  for (const name of entries) {
    const pid = readLockEntryPid(lockDir, name);
    if (pid !== null && !pidAlive(pid)) {
      deadEntries.push(name);
    } else {
      hasLiveOrUnknown = true;
    }
  }
  if (!hasLiveOrUnknown && deadEntries.length > 0) {
    for (const name of deadEntries) {
      const entryPath = join(lockDir, name);
      try {
        rmSync(entryPath, { force: true });
      } catch (rmErr) {
        if (!TRANSIENT_LOCK_IO_CODES.has(rmErr?.code)) {
          throw rmErr;
        }
        let lockStillThere;
        let entryStillThere;
        try {
          lockStillThere = lstatSync(lockDir, { throwIfNoEntry: false });
          entryStillThere = lockStillThere ? lstatSync(entryPath, { throwIfNoEntry: false }) : undefined;
        } catch {
          return "retry";
        }
        if (!lockStillThere) return "retry";
        if (!entryStillThere) continue;
        return "retry";
      }
    }
    try {
      rmdirSync(lockDir);
    } catch {
    }
    return "retry";
  }
  return "busy";
}

export function withDirLock(lockDir, optsOrFn, maybeFn) {
  const opts = typeof optsOrFn === "function" ? {} : (optsOrFn ?? {});
  const fn = typeof optsOrFn === "function" ? optsOrFn : maybeFn;
  if (typeof fn !== "function") {
    throw new TypeError("withDirLock requires a callback function");
  }
  const {
    timeoutMs = 2000,
    code = "lock_busy",
    status = 409,
    busyMessage = `锁正被其他进程占用，请稍后重试 (${basename(lockDir)})`,
    invalidMessage = `锁路径异常，请检查 ${lockDir}`,
  } = opts;

  const absLockDir = resolve(lockDir);
  const parentDir = dirname(absLockDir);
  const lockName = basename(absLockDir);
  mkdirSync(parentDir, { recursive: true });
  const lockKey = normalizePathForCompare(join(physicalPath(parentDir), lockName));
  if (heldDirLocks.has(lockKey)) {
    return fn();
  }

  const owner = randomToken();
  const tempDir = join(parentDir, `${lockName}-${owner}`);
  let acquired = false;
  let retryCount = 0;
  let missingLockPermRetries = 0;
  const deadline = Date.now() + Math.max(0, timeoutMs);
  const waitOrThrow = (capMs, allowFastRetry = false) => {
    if (allowFastRetry) {
      retryCount += 1;
      if (retryCount <= 2) return;
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw lockError(busyMessage, status, code);
    }
    sleepSync(Math.min(capMs, remaining));
  };
  try {
    mkdirSync(tempDir, { recursive: true });
    writeFileSync(
      join(tempDir, owner),
      JSON.stringify({ pid: process.pid, owner, createdAt: Date.now() }),
      { flag: "wx" },
    );
    while (true) {
      try {
        renameSync(tempDir, absLockDir);
        acquired = true;
        break;
      } catch (err) {
        if (err?.code === "ENOENT") {
          mkdirSync(parentDir, { recursive: true });
          retryCount += 1;
          if (retryCount > 3 && Date.now() >= deadline) {
            throw lockError(busyMessage, status, code);
          }
          continue;
        }
        if (!LOCK_CONTENTION_CODES.has(err?.code)) {
          throw err;
        }
        let existingLock;
        try {
          existingLock = lstatSync(absLockDir, { throwIfNoEntry: false });
        } catch (statErr) {
          if (TRANSIENT_WIN_IO_CODES.has(statErr?.code)) {
            waitOrThrow(10, true);
            continue;
          }
          throw statErr;
        }
        if (existingLock) {
          missingLockPermRetries = 0;
        } else if (err?.code === "EPERM" || err?.code === "EACCES") {
          if (missingLockPermRetries < 2) {
            missingLockPermRetries += 1;
            if (missingLockPermRetries > 1) sleepSync(5);
            continue;
          }
          throw err;
        }
        const state = inspectAndReclaimStaleLock(absLockDir, status, code, invalidMessage);
        if (state === "retry") {
          waitOrThrow(10, true);
          continue;
        }
        waitOrThrow(25, false);
      }
    }
  } finally {
    if (!acquired) {
      try {
        rmSync(tempDir, { recursive: true, force: true });
      } catch {
      }
    }
  }

  heldDirLocks.add(lockKey);
  try {
    return fn();
  } finally {
    heldDirLocks.delete(lockKey);
    const ownerPath = join(absLockDir, owner);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        rmSync(ownerPath, { force: true });
        if (!lstatSync(ownerPath, { throwIfNoEntry: false })) {
          break;
        }
        sleepSync(5 * (attempt + 1));
      } catch (rmErr) {
        if (rmErr?.code === "ENOENT") {
          break;
        }
        if (TRANSIENT_WIN_IO_CODES.has(rmErr?.code)) {
          sleepSync(5 * (attempt + 1));
          continue;
        }
        break;
      }
    }
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        rmdirSync(absLockDir);
        break;
      } catch (rmdirErr) {
        if (rmdirErr?.code === "ENOENT") {
          break;
        }
        if (rmdirErr?.code === "ENOTEMPTY") {
          try {
            rmSync(ownerPath, { force: true });
          } catch {
          }
          sleepSync(5 * (attempt + 1));
          continue;
        }
        if (TRANSIENT_WIN_IO_CODES.has(rmdirErr?.code)) {
          sleepSync(5 * (attempt + 1));
          continue;
        }
        break;
      }
    }
  }
}
