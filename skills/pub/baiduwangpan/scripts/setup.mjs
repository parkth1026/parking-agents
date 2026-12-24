#!/usr/bin/env node
/**
 * baiduwangpan 技能跨平台环境诊断与安装脚本（零依赖 Node 内置模块）。
 *
 * 用法:
 *   node scripts/setup.mjs [--check] [--json]
 *   BDP_SETUP_CHECK_ONLY=1 node scripts/setup.mjs
 *
 * --check / BDP_SETUP_CHECK_ONLY=1：只读诊断（不执行 npm install，不修改磁盘或 PATH）。
 */

import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, realpathSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { delimiter, dirname, extname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const IS_WIN = process.platform === "win32";
const requireFromHere = createRequire(import.meta.url);

function isRedactedPlaceholder(value) {
  return typeof value === "string" && /<[^>]+>/.test(value.trim());
}

function isExecutableFile(filePath) {
  try {
    const st = statSync(filePath);
    if (!st.isFile()) return false;
    if (IS_WIN) {
      const ext = extname(filePath).toLowerCase();
      return !ext || [".exe", ".cmd", ".bat", ".com", ".mjs", ".js"].includes(ext);
    }
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function resolveOnPath(binName, env = process.env) {
  const rawPath = env.PATH ?? env.Path ?? "";
  if (!rawPath) return null;
  const dirs = rawPath.split(delimiter).filter(Boolean);
  const exts = IS_WIN
    ? extname(binName)
      ? [""]
      : (env.PATHEXT || ".COM;.EXE;.BAT;.CMD")
          .split(";")
          .filter(Boolean)
    : [""];
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = join(dir, binName + ext);
      if (isExecutableFile(candidate)) return candidate;
    }
  }
  return null;
}

function quoteCmdArg(arg) {
  const s = String(arg);
  if (!/[ \t"&|<>^()]/.test(s)) return s;
  return `"${s.replace(/"/g, '""')}"`;
}

function runCommand(binPath, args = [], { stdio = "pipe", env = process.env, timeout = 30000 } = {}) {
  const ext = extname(binPath).toLowerCase();
  if (IS_WIN && (ext === ".cmd" || ext === ".bat")) {
    const comspec = env.ComSpec || process.env.ComSpec || "cmd.exe";
    const line = `"${quoteCmdArg(binPath)} ${args.map(quoteCmdArg).join(" ")}"`;
    return spawnSync(comspec, ["/d", "/s", "/c", line], {
      encoding: "utf8",
      windowsHide: true,
      windowsVerbatimArguments: true,
      stdio,
      env,
      timeout,
    });
  }
  return spawnSync(binPath, args, {
    encoding: "utf8",
    windowsHide: true,
    stdio,
    env,
    timeout,
  });
}

function checkEngineCandidate(candidate, env = process.env) {
  const raw = String(candidate ?? "").trim();
  if (!raw) return { ok: false, path: "", reason: "候选路径为空" };
  if (isRedactedPlaceholder(raw)) {
    return { ok: false, path: "", redacted: true, reason: `脱敏占位符，不是真实路径：${raw}` };
  }
  if (raw.includes("/") || raw.includes("\\") || isAbsolute(raw)) {
    const abs = resolve(raw);
    if (isExecutableFile(abs)) return { ok: true, path: abs, reason: "" };
    return { ok: false, path: "", reason: `路径不存在或不可执行：${raw}` };
  }
  const found = resolveOnPath(raw, env);
  if (found) return { ok: true, path: found, reason: "" };
  return { ok: false, path: "", reason: `PATH 上找不到：${raw}` };
}

function collectPackageRoots(bdpPath, env = process.env) {
  const roots = new Set();
  const npmBin = resolveOnPath("npm", env);
  if (npmBin) {
    const r = runCommand(npmBin, ["root", "-g"], { env, timeout: 10000 });
    const out = (r.stdout ?? "").trim().split(/\r?\n/)[0]?.trim();
    if (r.status === 0 && out) roots.add(out);
  }
  if (bdpPath) {
    roots.add(join(dirname(bdpPath), "node_modules"));
    roots.add(join(dirname(bdpPath), "..", "lib", "node_modules"));
  }
  return [...roots];
}

function readEnginePathFromInstalledCli(bdpPath, env = process.env) {
  for (const root of collectPackageRoots(bdpPath, env)) {
    const cfgJs = join(root, "baiduwangpan-cli", "lib", "config.js");
    if (!existsSync(cfgJs)) continue;
    try {
      const mod = requireFromHere(cfgJs);
      const pcsPath = mod?.get?.()?.pcsPath;
      if (typeof pcsPath === "string" && pcsPath.trim()) return pcsPath.trim();
    } catch {
      // Fall back to next candidate root.
    }
  }
  return null;
}

function parseJsonSafe(raw) {
  try {
    return JSON.parse(String(raw ?? "").trim());
  } catch {
    return null;
  }
}

export function runSetup(argv = process.argv.slice(2), env = process.env) {
  const help = argv.includes("--help") || argv.includes("-h");
  const jsonMode = argv.includes("--json");
  const checkOnly = argv.includes("--check") || env.BDP_SETUP_CHECK_ONLY === "1";
  const unknown = argv.filter((a) => !["--check", "--json", "--help", "-h"].includes(a));
  if (unknown.length > 0) {
    const msg = `ERROR: 未知参数 ${unknown.join(" ")}（支持: --check --json --help）`;
    if (jsonMode) console.log(JSON.stringify({ ok: false, error: msg }));
    else console.error(msg);
    return 2;
  }
  if (help) {
    console.log("用法: node scripts/setup.mjs [--check] [--json]");
    return 0;
  }

  const log = (...args) => {
    if (!jsonMode) console.log(...args);
  };

  log("=== baiduwangpan-cli 环境检测与安装 ===");
  if (checkOnly) log("（只读检测模式：不执行安装、不修改 PATH）");
  log(`Node.js: ${process.version}`);

  let bdpPath = resolveOnPath("bdp", env);
  if (bdpPath) {
    log(`bdp 已安装: ${bdpPath}`);
  } else if (checkOnly) {
    log("未检测到 bdp（只读模式，不执行安装）");
  } else {
    const npmBin = resolveOnPath("npm", env);
    if (!npmBin) {
      const msg = "未找到 npm，无法自动执行 npm install -g baiduwangpan-cli";
      if (jsonMode) console.log(JSON.stringify({ ok: false, error: msg }));
      else console.error(msg);
      return 1;
    }
    log("正在全局安装 baiduwangpan-cli...");
    const inst = runCommand(npmBin, ["install", "-g", "baiduwangpan-cli"], {
      stdio: jsonMode ? "pipe" : "inherit",
      env,
      timeout: 300000,
    });
    if (inst.status !== 0) {
      const msg = "npm install -g baiduwangpan-cli 失败";
      if (jsonMode) console.log(JSON.stringify({ ok: false, error: msg, stderr: inst.stderr ?? "" }));
      else console.error(msg);
      return 1;
    }
    bdpPath = resolveOnPath("bdp", env);
  }

  log("\n=== 引擎检测 ===");
  const override = String(env.BDP_ENGINE_PATH ?? "").trim();
  const candidates = [];
  if (override) {
    candidates.push({ value: override, source: "BDP_ENGINE_PATH" });
  } else if (bdpPath) {
    const cliPcs = readEnginePathFromInstalledCli(bdpPath, env);
    if (cliPcs) candidates.push({ value: cliPcs, source: "CLI(lib/config.js)" });
    const cfgRun = runCommand(bdpPath, ["config", "--json"], { env, timeout: 15000 });
    const cfgObj = cfgRun.status === 0 ? parseJsonSafe(cfgRun.stdout) : null;
    if (typeof cfgObj?.pcsPath === "string" && cfgObj.pcsPath.trim()) {
      candidates.push({ value: cfgObj.pcsPath.trim(), source: "bdp config --json" });
    }
  }

  let enginePath = "";
  let engineSource = "";
  let engineReason = bdpPath ? "" : "bdp 未安装";
  let engineOkByDoctor = false;
  const skippedPlaceholders = [];

  for (const c of candidates) {
    const checked = checkEngineCandidate(c.value, env);
    if (checked.ok) {
      enginePath = checked.path;
      engineSource = c.source;
      engineReason = "";
      break;
    }
    if (checked.redacted) {
      skippedPlaceholders.push({ source: c.source, value: c.value });
    } else {
      engineReason = checked.reason;
    }
  }

  if (!enginePath && !override && bdpPath) {
    const docRun = runCommand(bdpPath, ["doctor", "--json"], { env, timeout: 15000 });
    const docObj = docRun.status === 0 ? parseJsonSafe(docRun.stdout) : null;
    if (docObj?.engine?.ok === true) {
      engineOkByDoctor = true;
      engineSource = "bdp doctor --json";
      engineReason = "";
    } else if (typeof docObj?.engine?.detail === "string" && docObj.engine.detail.trim()) {
      engineReason = docObj.engine.detail.trim();
    }
  }

  for (const s of skippedPlaceholders) {
    log(`  · 跳过脱敏占位符（来源 ${s.source}）: ${s.value} —— 非真实路径`);
  }

  const engineOk = Boolean(enginePath) || engineOkByDoctor;
  if (enginePath) {
    log(`已检测到 BaiduPCS-Go 引擎: ${enginePath}`);
  } else if (engineOkByDoctor) {
    log("已检测到 BaiduPCS-Go 引擎（bdp doctor 确认引擎可启动）");
  } else {
    log("未检测到 BaiduPCS-Go 引擎");
    if (engineReason) log(`  原因: ${engineReason}`);
    log("  修复: 运行 bdp doctor --json 查看诊断，或参见 reference/troubleshooting.md");
  }

  let loggedIn = false;
  let loginChecked = false;
  if (bdpPath) {
    const whoRun = runCommand(bdpPath, ["whoami", "--json"], { env, timeout: 15000 });
    const whoObj = whoRun.status === 0 ? parseJsonSafe(whoRun.stdout) : null;
    if (whoObj && typeof whoObj === "object") {
      loginChecked = true;
      loggedIn = whoObj.loggedIn === true;
    }
  }

  log("");
  if (loggedIn) {
    log("已登录百度网盘");
  } else {
    log("尚未配置有效登录态：请运行 bdp login（扫码）或参见 reference/authentication.md");
  }

  const report = {
    schemaVersion: 1,
    ok: true,
    checkOnly,
    nodeVersion: process.version,
    bdpInstalled: Boolean(bdpPath),
    bdpPath: bdpPath ?? null,
    engine: {
      ok: engineOk,
      path: enginePath || null,
      source: engineSource || null,
      byDoctor: engineOkByDoctor,
      reason: engineReason || null,
      skippedPlaceholders,
    },
    login: {
      checked: loginChecked,
      loggedIn,
    },
  };

  if (jsonMode) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    log("");
    log(checkOnly ? "=== 只读检测完成（未执行安装或环境改动） ===" : "=== 检测与安装流程完成 ===");
  }
  return 0;
}

// 经 junction/符号链接安装时 argv[1] 是链接路径而 import.meta.url 是真实路径，两边都取真实路径再比，否则静默 exit 0。
const realPath = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && realPath(process.argv[1]) === realPath(fileURLToPath(import.meta.url))) {
  process.exit(runSetup());
}
