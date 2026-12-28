import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import {
  pidAlive,
  renameWithRetry,
  sleepSync,
  withDirLock,
  writeFileAtomic,
  writeJsonAtomic,
} from "../../scripts/skill-fs-primitives.mjs";

const MOD_URL = new URL("../../scripts/skill-fs-primitives.mjs", import.meta.url).href;

test("pidAlive distinguishes current process, invalid PIDs, and exited child process", () => {
  assert.equal(pidAlive(process.pid), true);
  assert.equal(pidAlive(0), false);
  assert.equal(pidAlive(-1), false);
  assert.equal(pidAlive(1.5), false);
  assert.equal(pidAlive(null), false);
  assert.equal(pidAlive(undefined), false);

  const exited = spawnSync(process.execPath, ["-e", "process.exit(0)"], { windowsHide: true });
  assert.equal(exited.status, 0);
  assert.ok(Number.isInteger(exited.pid) && exited.pid > 0);
  assert.equal(pidAlive(exited.pid), false);
});

test("sleepSync handles non-positive and positive durations", () => {
  assert.doesNotThrow(() => sleepSync(0));
  assert.doesNotThrow(() => sleepSync(-10));
  const t0 = Date.now();
  sleepSync(15);
  assert.ok(Date.now() - t0 >= 5, "sleepSync(15) should pause briefly");
});

test("renameWithRetry retries transient Windows EBUSY errors and succeeds without retrying non-retryable errors", (t) => {
  const sandbox = mkdtempSync(join(tmpdir(), "fs-prim-rename-"));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));

  const a = join(sandbox, "a.txt");
  const b = join(sandbox, "b.txt");
  writeFileSync(a, "hello", "utf8");
  renameWithRetry(a, b);
  assert.equal(existsSync(a), false);
  assert.equal(readFileSync(b, "utf8"), "hello");

  const src = join(sandbox, "src.txt");
  const dst = join(sandbox, "dst.txt");
  writeFileSync(src, "retried-ok", "utf8");
  const preload = join(sandbox, "rename-retry-preload.mjs");
  writeFileSync(
    preload,
    `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const origRename = fs.renameSync;
let attempts = 0;
fs.renameSync = (from, to) => {
  attempts += 1;
  if (attempts <= 2) {
    throw Object.assign(new Error("busy " + attempts), { code: "EBUSY" });
  }
  return origRename(from, to);
};
syncBuiltinESMExports();
process.on("exit", () => {
  fs.writeFileSync(${JSON.stringify(join(sandbox, "attempts.txt"))}, String(attempts), "utf8");
});
`,
  );
  const run = spawnSync(
    process.execPath,
    [
      "--import",
      pathToFileURL(preload).href,
      "--input-type=module",
      "-e",
      `import { renameWithRetry } from ${JSON.stringify(MOD_URL)};
renameWithRetry(${JSON.stringify(src)}, ${JSON.stringify(dst)}, { delaysMs: [1, 1, 1], platform: "win32" });`,
    ],
    { encoding: "utf8", windowsHide: true },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.equal(readFileSync(dst, "utf8"), "retried-ok");
  assert.equal(readFileSync(join(sandbox, "attempts.txt"), "utf8"), "3");

  assert.throws(
    () => renameWithRetry(join(sandbox, "missing.txt"), join(sandbox, "out.txt"), { delaysMs: [1, 1] }),
    (err) => err.code === "ENOENT",
  );
});

test("writeFileAtomic and writeJsonAtomic write cleanly and remove temp file when rename fails", (t) => {
  const sandbox = mkdtempSync(join(tmpdir(), "fs-prim-atomic-"));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));

  const textPath = join(sandbox, "sub", "hello.txt");
  writeFileAtomic(textPath, "world\n");
  assert.equal(readFileSync(textPath, "utf8"), "world\n");

  const jsonPath = join(sandbox, "sub", "data.json");
  writeJsonAtomic(jsonPath, { ok: true, count: 2 });
  assert.deepEqual(JSON.parse(readFileSync(jsonPath, "utf8")), { ok: true, count: 2 });

  const failDir = join(sandbox, "fail-dir");
  mkdirSync(failDir, { recursive: true });
  const failTarget = join(failDir, "target.json");
  const preload = join(sandbox, "rename-fail-preload.mjs");
  writeFileSync(
    preload,
    `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
fs.renameSync = () => {
  throw Object.assign(new Error("simulated EIO"), { code: "EIO" });
};
syncBuiltinESMExports();
`,
  );
  const run = spawnSync(
    process.execPath,
    [
      "--import",
      pathToFileURL(preload).href,
      "--input-type=module",
      "-e",
      `import { writeJsonAtomic } from ${JSON.stringify(MOD_URL)};
try {
  writeJsonAtomic(${JSON.stringify(failTarget)}, { bad: true });
  process.exit(1);
} catch (err) {
  if (err.code !== "EIO") process.exit(2);
}`,
    ],
    { encoding: "utf8", windowsHide: true },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.deepEqual(readdirSync(failDir), [], "failed writeJsonAtomic must clean up its .tmp file");
});

test("withDirLock supports reentrancy, contention timeout, stale-PID reclamation, and owner write cleanup", async (t) => {
  const sandbox = mkdtempSync(join(tmpdir(), "fs-prim-lock-"));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  const lockDir = join(sandbox, ".demo.lock");

  let depth = 0;
  const val = withDirLock(lockDir, { code: "demo_busy", status: 409 }, () => {
    depth += 1;
    assert.equal(existsSync(lockDir), true);
    return withDirLock(lockDir, { code: "demo_busy", status: 409 }, () => {
      depth += 1;
      return "ok";
    });
  });
  assert.equal(val, "ok");
  assert.equal(depth, 2);
  assert.equal(existsSync(lockDir), false, "lock dir must be removed after outer exit");

  const exited = spawnSync(process.execPath, ["-e", "process.exit(0)"], { windowsHide: true });
  mkdirSync(lockDir, { recursive: true });
  writeFileSync(join(lockDir, `${exited.pid}-stale-owner`), JSON.stringify({ pid: exited.pid }), "utf8");
  let reclaimed = false;
  withDirLock(lockDir, { timeoutMs: 200 }, () => {
    reclaimed = true;
  });
  assert.equal(reclaimed, true, "stale dead-PID lock must be reclaimed");
  assert.equal(existsSync(lockDir), false);

  const readyFile = join(sandbox, "holder-ready");
  const releaseFile = join(sandbox, "holder-release");
  const holderCode = `import fs from "node:fs";
import { withDirLock, sleepSync } from ${JSON.stringify(MOD_URL)};
withDirLock(${JSON.stringify(lockDir)}, { timeoutMs: 1000 }, () => {
  fs.writeFileSync(${JSON.stringify(readyFile)}, "1");
  const until = Date.now() + 5000;
  while (!fs.existsSync(${JSON.stringify(releaseFile)}) && Date.now() < until) {
    sleepSync(15);
  }
});`;
  const holder = spawn(process.execPath, ["--input-type=module", "-e", holderCode], {
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    const waitUntil = Date.now() + 5000;
    while (!existsSync(readyFile) && Date.now() < waitUntil) sleepSync(10);
    assert.equal(existsSync(readyFile), true, "holder process must acquire lock");

    assert.throws(
      () =>
        withDirLock(
          lockDir,
          { timeoutMs: 80, code: "custom_lock_busy", status: 409, busyMessage: "busy now" },
          () => {},
        ),
      (err) => err.status === 409 && err.code === "custom_lock_busy" && err.message === "busy now",
    );
  } finally {
    writeFileSync(releaseFile, "go", "utf8");
    await new Promise((res) => holder.on("close", res));
  }
  assert.equal(existsSync(lockDir), false);

  const enospcDir = join(sandbox, "enospc-case");
  mkdirSync(enospcDir, { recursive: true });
  const enospcLock = join(enospcDir, ".enospc.lock");
  const preload = join(sandbox, "enospc-preload.mjs");
  writeFileSync(
    preload,
    `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
fs.writeFileSync = () => {
  throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
};
syncBuiltinESMExports();
`,
  );
  const enospcRun = spawnSync(
    process.execPath,
    [
      "--import",
      pathToFileURL(preload).href,
      "--input-type=module",
      "-e",
      `import { withDirLock } from ${JSON.stringify(MOD_URL)};
try {
  withDirLock(${JSON.stringify(enospcLock)}, {}, () => {});
  process.exit(1);
} catch (err) {
  if (err.code !== "ENOSPC") process.exit(2);
}`,
    ],
    { encoding: "utf8", windowsHide: true },
  );
  assert.equal(enospcRun.status, 0, `${enospcRun.stdout}\n${enospcRun.stderr}`);
  assert.deepEqual(readdirSync(enospcDir), [], "ENOSPC during owner file write must clean up temp lock dir");
});

test("withDirLock propagates non-contention renameSync errors (ENOSPC, EROFS, EXDEV) on attempt 1 and persistent EACCES/EPERM after bounded retries instead of 409 lock_busy", (t) => {
  const sandbox = mkdtempSync(join(tmpdir(), "fs-prim-lock-errs-"));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));

  for (const errCode of ["ENOSPC", "EROFS", "EXDEV", "EACCES", "EPERM"]) {
    const caseDir = join(sandbox, `case-${errCode.toLowerCase()}`);
    mkdirSync(caseDir, { recursive: true });
    const lockDir = join(caseDir, ".target.lock");
    const callsFile = join(sandbox, `calls-${errCode.toLowerCase()}.txt`);
    const preload = join(sandbox, `preload-${errCode.toLowerCase()}.mjs`);
    writeFileSync(
      preload,
      `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
let renameCalls = 0;
fs.renameSync = () => {
  renameCalls += 1;
  throw Object.assign(new Error("simulated " + ${JSON.stringify(errCode)}), { code: ${JSON.stringify(errCode)} });
};
syncBuiltinESMExports();
process.on("exit", () => {
  fs.writeFileSync(${JSON.stringify(callsFile)}, String(renameCalls), "utf8");
});
`,
    );
    const t0 = Date.now();
    const run = spawnSync(
      process.execPath,
      [
        "--import",
        pathToFileURL(preload).href,
        "--input-type=module",
        "-e",
        `import { withDirLock } from ${JSON.stringify(MOD_URL)};
try {
  withDirLock(${JSON.stringify(lockDir)}, { timeoutMs: 2500, code: "lock_busy", status: 409 }, () => {});
  process.exit(1);
} catch (err) {
  if (err.code !== ${JSON.stringify(errCode)} || err.status !== undefined) {
    console.error("UNEXPECTED:", err.status, err.code, err.message);
    process.exit(2);
  }
}`,
      ],
      { encoding: "utf8", windowsHide: true },
    );
    const elapsedMs = Date.now() - t0;
    const renameCalls = Number(readFileSync(callsFile, "utf8"));
    assert.equal(run.status, 0, `${errCode}: ${run.stdout}\n${run.stderr}`);
    if (errCode === "EPERM" || errCode === "EACCES") {
      assert.equal(renameCalls, 3, `${errCode} with absent lockDir must stop after 2 bounded retries (3 total calls)`);
    } else {
      assert.equal(renameCalls, 1, `${errCode} must rethrow immediately on attempt 1 with zero retries`);
    }
    assert.ok(elapsedMs < 2000, `${errCode} must fail immediately without sleeping for timeoutMs (took ${elapsedMs}ms)`);
    assert.deepEqual(readdirSync(caseDir), [], `${errCode}: failed lock acquisition must clean up temp lock dir`);
  }
});

test("withDirLock retries Windows lock-release EPERM/EACCES race when lockDir disappears before lstatSync", (t) => {
  const sandbox = mkdtempSync(join(tmpdir(), "fs-prim-lock-release-race-"));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));

  for (const errCode of ["EPERM", "EACCES"]) {
    const caseDir = join(sandbox, `race-${errCode.toLowerCase()}`);
    mkdirSync(caseDir, { recursive: true });
    const lockDir = join(caseDir, ".target.lock");
    const callsFile = join(sandbox, `race-calls-${errCode.toLowerCase()}.txt`);
    const preload = join(sandbox, `race-preload-${errCode.toLowerCase()}.mjs`);
    mkdirSync(lockDir, { recursive: true });
    writeFileSync(
      preload,
      `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const origRename = fs.renameSync;
const origRm = fs.rmSync;
let renameCalls = 0;
fs.renameSync = (from, to) => {
  renameCalls += 1;
  if (renameCalls === 1 && to === ${JSON.stringify(lockDir)}) {
    origRm(to, { recursive: true, force: true });
    throw Object.assign(new Error("simulated release race " + ${JSON.stringify(errCode)}), { code: ${JSON.stringify(errCode)} });
  }
  return origRename(from, to);
};
syncBuiltinESMExports();
process.on("exit", () => {
  fs.writeFileSync(${JSON.stringify(callsFile)}, String(renameCalls), "utf8");
});
`,
    );
    const run = spawnSync(
      process.execPath,
      [
        "--import",
        pathToFileURL(preload).href,
        "--input-type=module",
        "-e",
        `import { withDirLock } from ${JSON.stringify(MOD_URL)};
let entered = false;
withDirLock(${JSON.stringify(lockDir)}, { timeoutMs: 500 }, () => {
  entered = true;
});
if (!entered) process.exit(3);`,
      ],
      { encoding: "utf8", windowsHide: true },
    );
    assert.equal(run.status, 0, `${errCode} release race: ${run.stdout}\n${run.stderr}`);
    assert.equal(Number(readFileSync(callsFile, "utf8")), 2, `${errCode} release race should succeed on immediate retry`);
    assert.deepEqual(readdirSync(caseDir), [], `${errCode} release race must leave lock dir clean after release`);
  }
});

test("withDirLock handles concurrent stale-owner rmSync EPERM contention without leaking EPERM", (t) => {
  const sandbox = mkdtempSync(join(tmpdir(), "fs-prim-stale-rm-race-"));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));

  const exited = spawnSync(process.execPath, ["-e", "process.exit(0)"], { windowsHide: true });
  assert.equal(exited.status, 0);

  const caseDir = join(sandbox, "case");
  mkdirSync(caseDir, { recursive: true });
  const lockDir = join(caseDir, ".stale.lock");
  mkdirSync(lockDir, { recursive: true });
  const staleOwner = join(lockDir, `${exited.pid}-stale-owner`);
  writeFileSync(staleOwner, JSON.stringify({ pid: exited.pid }), "utf8");

  const preload = join(sandbox, "stale-rm-preload.mjs");
  writeFileSync(
    preload,
    `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const origRm = fs.rmSync;
let injected = false;
fs.rmSync = (target, opts) => {
  if (!injected && target === ${JSON.stringify(staleOwner)}) {
    injected = true;
    origRm(${JSON.stringify(lockDir)}, { recursive: true, force: true });
    throw Object.assign(new Error("simulated peer EPERM during stale cleanup"), { code: "EPERM" });
  }
  return origRm(target, opts);
};
syncBuiltinESMExports();
`,
  );

  const run = spawnSync(
    process.execPath,
    [
      "--import",
      pathToFileURL(preload).href,
      "--input-type=module",
      "-e",
      `import { withDirLock } from ${JSON.stringify(MOD_URL)};
let entered = false;
withDirLock(${JSON.stringify(lockDir)}, { timeoutMs: 1000 }, () => {
  entered = true;
});
if (!entered) process.exit(3);`,
    ],
    { encoding: "utf8", windowsHide: true },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.deepEqual(readdirSync(caseDir), [], "lock dir must be removed after stale reclaim + release");
});

test("withDirLock stress: 4 concurrent child processes reclaim stale lock and serialize critical sections with zero EPERM flakes", async (t) => {
  const sandbox = mkdtempSync(join(tmpdir(), "fs-prim-stress-"));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));

  const exited = spawnSync(process.execPath, ["-e", "process.exit(0)"], { windowsHide: true });
  assert.equal(exited.status, 0);

  const lockDir = join(sandbox, ".shared.lock");
  const counterFile = join(sandbox, "counter.txt");
  const goFile = join(sandbox, "go");
  writeFileSync(counterFile, "0", "utf8");
  mkdirSync(lockDir, { recursive: true });
  writeFileSync(join(lockDir, `${exited.pid}-dead-owner`), JSON.stringify({ pid: exited.pid }), "utf8");

  const workerCode = `import fs from "node:fs";
import { withDirLock, sleepSync } from ${JSON.stringify(MOD_URL)};
const waitUntil = Date.now() + 5000;
while (!fs.existsSync(${JSON.stringify(goFile)}) && Date.now() < waitUntil) sleepSync(5);
for (let i = 0; i < 5; i += 1) {
  withDirLock(${JSON.stringify(lockDir)}, { timeoutMs: 5000 }, () => {
    const n = Number(fs.readFileSync(${JSON.stringify(counterFile)}, "utf8").trim());
    fs.writeFileSync(${JSON.stringify(counterFile)}, String(n + 1), "utf8");
  });
}`;

  const workers = Array.from({ length: 4 }, () =>
    spawn(process.execPath, ["--input-type=module", "-e", workerCode], {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    }),
  );
  const outputs = workers.map((child) => {
    let out = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    return new Promise((res) => child.on("close", (code) => res({ code, out })));
  });

  writeFileSync(goFile, "1", "utf8");
  const results = await Promise.all(outputs);
  for (const [idx, r] of results.entries()) {
    assert.equal(r.code, 0, `worker #${idx} failed with code ${r.code}: ${r.out}`);
  }
  assert.equal(Number(readFileSync(counterFile, "utf8").trim()), 20);
  assert.equal(existsSync(lockDir), false, "lock dir must not remain after all workers finish");
});

test("withDirLock re-entrancy succeeds when realpathSync(absLockDir) returns a Windows NTFS $Extend\\$Deleted path", (t) => {
  const sandbox = mkdtempSync(join(tmpdir(), "fs-prim-lock-deleted-realpath-"));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));

  const caseDir = join(sandbox, "case");
  mkdirSync(caseDir, { recursive: true });
  const lockDir = join(caseDir, ".reentrant.lock");
  const preload = join(sandbox, "deleted-realpath-preload.mjs");
  writeFileSync(
    preload,
    `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";

const origRealpath = fs.realpathSync;
const origRealpathNative = fs.realpathSync.native;
const targetLower = ${JSON.stringify(lockDir.toLowerCase())};
let lockDirCalls = 0;

function interceptRealpath(origFn, p, options) {
  if (typeof p === "string" && p.toLowerCase() === targetLower) {
    lockDirCalls += 1;
    if (lockDirCalls === 1) {
      return "C:\\\\$Extend\\\\$Deleted\\\\fake-node";
    }
  }
  return origFn(p, options);
}

const patchedRealpath = (p, options) => interceptRealpath(origRealpath, p, options);
patchedRealpath.native = (p, options) => interceptRealpath(origRealpathNative, p, options);
fs.realpathSync = patchedRealpath;
syncBuiltinESMExports();
`,
  );

  const run = spawnSync(
    process.execPath,
    [
      "--import",
      pathToFileURL(preload).href,
      "--input-type=module",
      "-e",
      `import { withDirLock } from ${JSON.stringify(MOD_URL)};
const result = withDirLock(${JSON.stringify(lockDir)}, { timeoutMs: 300 }, () =>
  withDirLock(${JSON.stringify(lockDir)}, { timeoutMs: 300 }, () => "nested-ok"),
);
if (result !== "nested-ok") process.exit(3);`,
    ],
    { encoding: "utf8", windowsHide: true },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.deepEqual(readdirSync(caseDir), [], "lock dir must be removed after nested re-entrant exit");
});

test("withDirLock retries transient EPERM on owner rmSync during release and leaves no orphaned live lock", (t) => {
  const sandbox = mkdtempSync(join(tmpdir(), "fs-prim-lock-release-eperm-"));
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));

  const caseDir = join(sandbox, "case");
  mkdirSync(caseDir, { recursive: true });
  const lockDir = join(caseDir, ".release-eperm.lock");
  const injectedFile = join(sandbox, "injected.txt");
  const preload = join(sandbox, "release-eperm-preload.mjs");
  writeFileSync(
    preload,
    `import fs from "node:fs";
import { dirname } from "node:path";
import { syncBuiltinESMExports } from "node:module";

const origRm = fs.rmSync;
const targetLower = ${JSON.stringify(lockDir.toLowerCase())};
let ownerRmCalls = 0;

fs.rmSync = (target, opts) => {
  if (typeof target === "string" && dirname(target).toLowerCase() === targetLower) {
    ownerRmCalls += 1;
    if (ownerRmCalls === 1) {
      throw Object.assign(new Error("simulated transient EPERM on owner unlink"), { code: "EPERM" });
    }
  }
  return origRm(target, opts);
};
syncBuiltinESMExports();
process.on("exit", () => {
  fs.writeFileSync(${JSON.stringify(injectedFile)}, String(ownerRmCalls), "utf8");
});
`,
  );

  const run = spawnSync(
    process.execPath,
    [
      "--import",
      pathToFileURL(preload).href,
      "--input-type=module",
      "-e",
      `import { existsSync } from "node:fs";
import { withDirLock } from ${JSON.stringify(MOD_URL)};
const first = withDirLock(${JSON.stringify(lockDir)}, { timeoutMs: 300 }, () => "first-ok");
if (first !== "first-ok") process.exit(3);
if (existsSync(${JSON.stringify(lockDir)})) {
  console.error("orphaned lock dir remained after release");
  process.exit(4);
}
const second = withDirLock(${JSON.stringify(lockDir)}, { timeoutMs: 300 }, () => "second-ok");
if (second !== "second-ok") process.exit(5);`,
    ],
    { encoding: "utf8", windowsHide: true },
  );
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  assert.ok(Number(readFileSync(injectedFile, "utf8")) >= 2, "owner rmSync must be retried after one-time EPERM");
  assert.deepEqual(readdirSync(caseDir), [], "lock dir must be fully cleaned up after release and subsequent acquire");
});
