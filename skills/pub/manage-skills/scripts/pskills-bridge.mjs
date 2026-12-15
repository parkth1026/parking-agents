#!/usr/bin/env node
/**
 * Zero-dependency standalone bridge for `manage-skills`.
 * Safe to copy into any host skill directory (e.g. `~/.agents/skills/manage-skills/scripts/pskills-bridge.mjs`).
 *
 * Locates and invokes `pskills` in deterministic priority order:
 *   1. `process.env.PSKILLS_CLI_PATH` (explicit override)
 *   2. `../../../../scripts/pskills.mjs` relative to this script (direct repo tree execution)
 *   3. `<userHome>/.parking-agents/cli-locator.json` -> `cliPath` (installed copy resolution)
 *   4. `pskills` executable on `PATH` (`npm link` / global install)
 */

import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const bridgeDir = dirname(fileURLToPath(import.meta.url));

export function resolveUserHome(env = process.env, platform = process.platform) {
  const explicit = env?.PARKING_AGENTS_HOME?.trim();
  if (explicit) return explicit;
  const primary =
    platform === "win32"
      ? env?.USERPROFILE?.trim() || env?.HOME?.trim()
      : env?.HOME?.trim() || env?.USERPROFILE?.trim();
  return primary || homedir();
}

function isRegularFile(filePath) {
  if (!filePath || !existsSync(filePath)) return false;
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function isExecutableFile(filePath, platform = process.platform) {
  if (!isRegularFile(filePath)) return false;
  if (platform === "win32") return true;
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function findPskillsOnPath(env = process.env, platform = process.platform) {
  const rawPath =
    platform === "win32"
      ? (env?.PATH ?? env?.Path ?? "")
      : (env?.PATH ?? "");
  if (!rawPath) return null;
  const sep = platform === "win32" ? ";" : ":";
  const binNames =
    platform === "win32"
      ? ["pskills.exe", "pskills.cmd", "pskills.bat", "pskills"]
      : ["pskills"];
  for (const rawDir of String(rawPath).split(sep)) {
    const dir = rawDir.trim();
    if (!dir) continue;
    for (const bin of binNames) {
      const candidate = join(dir, bin);
      if (isExecutableFile(candidate, platform)) {
        return candidate;
      }
    }
  }
  return null;
}

export function resolvePskillsCli({
  env = process.env,
  platform = process.platform,
  scriptDir = bridgeDir,
} = {}) {
  const checked = [];

  // 1. Explicit environment override
  const envCli = env?.PSKILLS_CLI_PATH?.trim();
  if (envCli) {
    const absEnvCli = resolve(envCli);
    checked.push({ tier: "PSKILLS_CLI_PATH", path: absEnvCli });
    if (isRegularFile(absEnvCli)) {
      return { ok: true, kind: "node-script", source: "PSKILLS_CLI_PATH", target: absEnvCli };
    }
  }

  // 2. Direct execution inside the parking-agents repository tree
  const repoCandidate = resolve(scriptDir, "../../../../scripts/pskills.mjs");
  checked.push({ tier: "repo-tree", path: repoCandidate });
  if (isRegularFile(repoCandidate)) {
    return { ok: true, kind: "node-script", source: "repo-tree", target: repoCandidate };
  }

  // 3. Installed copy lookup via `<userHome>/.parking-agents/cli-locator.json`
  const home = resolveUserHome(env, platform);
  const locatorFile = join(home, ".parking-agents", "cli-locator.json");
  checked.push({ tier: "cli-locator", path: locatorFile });
  if (isRegularFile(locatorFile)) {
    try {
      const parsed = JSON.parse(readFileSync(locatorFile, "utf8"));
      if (typeof parsed?.cliPath === "string" && parsed.cliPath.trim()) {
        const locatorCli = resolve(parsed.cliPath.trim());
        if (isRegularFile(locatorCli)) {
          return {
            ok: true,
            kind: "node-script",
            source: "cli-locator",
            target: locatorCli,
            locatorFile,
          };
        }
      }
      if (typeof parsed?.repoRoot === "string" && parsed.repoRoot.trim()) {
        const fallbackCli = resolve(parsed.repoRoot.trim(), "scripts", "pskills.mjs");
        if (isRegularFile(fallbackCli)) {
          return {
            ok: true,
            kind: "node-script",
            source: "cli-locator",
            target: fallbackCli,
            locatorFile,
          };
        }
      }
    } catch {
      // Malformed locator JSON falls through to PATH check.
    }
  }

  // 4. Global `pskills` executable on PATH
  checked.push({ tier: "PATH", path: "pskills" });
  const pathBin = findPskillsOnPath(env, platform);
  if (pathBin) {
    return { ok: true, kind: "path-bin", source: "PATH", target: pathBin };
  }

  return {
    ok: false,
    code: "PSKILLS_CLI_NOT_FOUND",
    locatorFile,
    checked,
  };
}

function emitMissingCliError(resolution, wantJson) {
  const error = "未找到本机 pskills 命令行入口（既不在仓库目录内，也未检测到 ~/.parking-agents/cli-locator.json 或全局 PATH 中的 pskills）。";
  const hint =
    "请在 parking-agents 仓库根目录运行一次 install-skills.cmd（Windows）或 ./install-skills.command（macOS）以自动登记 CLI 位置，或在仓库根目录执行 npm link，也可显式传入环境变量 PSKILLS_CLI_PATH=<仓库目录>/scripts/pskills.mjs。";

  if (wantJson) {
    console.log(
      JSON.stringify(
        {
          schemaVersion: 1,
          ok: false,
          code: resolution.code,
          error,
          hint,
          locatorFile: resolution.locatorFile,
          checked: resolution.checked,
        },
        null,
        2,
      ),
    );
  } else {
    console.error(`ERROR: ${error}\n修复方式: ${hint}`);
  }
  return 1;
}

const WIN_CMD_META_RE = /[&|<>^%\r\n\0]/;

function unwrapCmdWrapperToMjs(cmdPath) {
  if (!isRegularFile(cmdPath)) return null;
  let text;
  try {
    text = readFileSync(cmdPath, "utf8");
  } catch {
    return null;
  }
  const wrapperDir = dirname(resolve(cmdPath));
  const pattern = /"([^"\r\n]+?\.mjs)"|([^\s"\r\n]+?\.mjs)/gi;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    const rawToken = match[1] ?? match[2];
    if (!rawToken) continue;
    const expanded = rawToken
      .replace(/%~dp0/gi, `${wrapperDir}\\`)
      .replace(/%dp0%/gi, wrapperDir);
    const candidate = resolve(wrapperDir, expanded);
    if (isRegularFile(candidate)) {
      return candidate;
    }
  }
  return null;
}

function quoteWinCmdToken(token) {
  const s = String(token ?? "");
  if (!s) return '""';
  const escaped = s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1");
  return /[\s"]/u.test(s) ? `"${escaped}"` : escaped;
}

export function main(
  argv = process.argv.slice(2),
  { env = process.env, platform = process.platform, scriptDir = bridgeDir } = {},
) {
  const wantJson = argv.includes("--json");
  const resolved = resolvePskillsCli({ env, platform, scriptDir });

  if (!resolved.ok) {
    return emitMissingCliError(resolved, wantJson);
  }

  if (argv[0] === "--resolve-cli") {
    if (wantJson) {
      console.log(
        JSON.stringify(
          {
            schemaVersion: 1,
            ok: true,
            kind: resolved.kind,
            source: resolved.source,
            target: resolved.target,
          },
          null,
          2,
        ),
      );
    } else {
      console.log(resolved.target);
    }
    return 0;
  }

  if (resolved.kind === "node-script") {
    const res = spawnSync(process.execPath, [resolved.target, ...argv], {
      stdio: "inherit",
      env,
      windowsHide: true,
      shell: false,
    });
    if (res.error) {
      console.error(`ERROR: 调用 ${resolved.target} 失败: ${res.error.message}`);
      return 1;
    }
    return res.status ?? 1;
  }

  const isWinCmdWrapper = platform === "win32" && /\.(cmd|bat)$/i.test(resolved.target);
  if (isWinCmdWrapper) {
    if (WIN_CMD_META_RE.test(resolved.target) || argv.some((arg) => WIN_CMD_META_RE.test(String(arg)))) {
      const msg = "拒绝向 Windows .cmd/.bat 包装脚本传递包含命令解释器元字符 (&|<>^% 或换行) 的不安全参数。";
      if (wantJson) {
        console.log(
          JSON.stringify(
            {
              schemaVersion: 1,
              ok: false,
              code: "UNSAFE_SHELL_ARGS",
              error: msg,
            },
            null,
            2,
          ),
        );
      } else {
        console.error(`ERROR: ${msg}`);
      }
      return 2;
    }

    const unwrappedMjs = unwrapCmdWrapperToMjs(resolved.target);
    if (unwrappedMjs) {
      const res = spawnSync(process.execPath, [unwrappedMjs, ...argv], {
        stdio: "inherit",
        env,
        windowsHide: true,
        shell: false,
      });
      if (res.error) {
        console.error(`ERROR: 调用 ${unwrappedMjs} 失败: ${res.error.message}`);
        return 1;
      }
      return res.status ?? 1;
    }

    const comspec = env?.ComSpec?.trim() || process.env.ComSpec?.trim() || "cmd.exe";
    const cmdLine = `"${quoteWinCmdToken(resolved.target)}${argv.map((a) => ` ${quoteWinCmdToken(a)}`).join("")}"`;
    const res = spawnSync(comspec, ["/d", "/s", "/c", cmdLine], {
      stdio: "inherit",
      env,
      windowsHide: true,
      shell: false,
      windowsVerbatimArguments: true,
    });
    if (res.error) {
      console.error(`ERROR: 调用 ${resolved.target} 失败: ${res.error.message}`);
      return 1;
    }
    return res.status ?? 1;
  }

  const res = spawnSync(resolved.target, argv, {
    stdio: "inherit",
    env,
    windowsHide: true,
    shell: false,
  });
  if (res.error) {
    console.error(`ERROR: 调用 ${resolved.target} 失败: ${res.error.message}`);
    return 1;
  }
  return res.status ?? 1;
}

let isMain = false;
if (process.argv[1]) {
  try {
    isMain =
      pathToFileURL(realpathSync(process.argv[1])).href ===
      pathToFileURL(realpathSync(fileURLToPath(import.meta.url))).href;
  } catch {
    isMain = false;
  }
}

if (isMain) {
  process.exit(main(process.argv.slice(2)));
}
