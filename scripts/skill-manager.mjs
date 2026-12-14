#!/usr/bin/env node
/**
 * 技能管理器图形界面入口：
 *
 *   node scripts/skill-manager.mjs [--port <n>] [--no-open] [--rebuild] [--build-only] [--help]
 *
 * 首次运行自动在 apps/skill-manager/ 下 `npm install` 并构建前端；源码比构建
 * 产物新时自动重建。随后启动只监听 127.0.0.1 的本地服务并打开浏览器。
 * 前端依赖只装在 apps/skill-manager/，不进入仓库根 package.json（根包同时是
 * Pi / OpenCode 插件包，不能被界面依赖拖重）。
 */

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { recordCliLocator } from "./agent-registry.mjs";
import { repoRoot } from "./skill-links.mjs";

const appDir = join(repoRoot, "apps", "skill-manager");

function usage() {
  console.log(`用法: node scripts/skill-manager.mjs [选项]

启动 Parking Skills 本地回环图形管理工作台（仅监听 127.0.0.1，启用 Host 与 X-Session-Token 校验）。
首次运行或前端源码有更新时自动在 apps/skill-manager/ 下安装依赖并构建产物。

  --port <0-65535>    指定监听端口（默认首选 18420，显式指定端口被占用时不自动回退）
  --no-open           启动服务后不自动打开系统浏览器
  --rebuild           强制重新构建前端静态资源
  --build-only        仅检查并确保前端静态资源已构建为最新后退出
  -h, --help          显示本帮助信息并退出`);
}

function parseCliArgs(argv) {
  const parsed = {
    port: null,
    explicitPort: false,
    open: true,
    rebuild: false,
    buildOnly: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--help" || a === "-h") {
      parsed.help = true;
    } else if (a === "--rebuild") {
      parsed.rebuild = true;
    } else if (a === "--build-only") {
      parsed.buildOnly = true;
    } else if (a === "--no-open") {
      parsed.open = false;
    } else if (a === "--port") {
      const raw = argv[++i];
      if (raw === undefined || raw.startsWith("--")) {
        throw new Error("--port 缺少端口号（需为 0-65535 的整数）");
      }
      const num = Number(raw);
      if (!Number.isInteger(num) || num < 0 || num > 65535) {
        throw new Error(`--port '${raw}' 非法（需为 0-65535 的整数）`);
      }
      parsed.port = num;
      parsed.explicitPort = true;
    } else {
      throw new Error(`未知参数 ${a}（可用: --port <n> --no-open --rebuild --build-only --help）`);
    }
  }
  return parsed;
}

let cli;
try {
  cli = parseCliArgs(process.argv.slice(2));
} catch (err) {
  console.error(`ERROR: ${err.message}`);
  process.exit(2);
}

if (cli.help) {
  usage();
  process.exit(0);
}

function npm(...npmArgs) {
  console.log(`> npm ${npmArgs.join(" ")}  (apps/skill-manager)`);
  // Windows 上 npm 是 .cmd，Node ≥ 20 起必须经 shell 启动。
  const result = spawnSync("npm", npmArgs, { cwd: appDir, stdio: "inherit", shell: process.platform === "win32" });
  if (result.status !== 0) {
    console.error(`ERROR: npm ${npmArgs.join(" ")} 失败（退出码 ${result.status ?? result.error?.message}）`);
    process.exit(1);
  }
}

function newestMtime(path) {
  if (!existsSync(path)) return 0;
  const st = statSync(path);
  if (!st.isDirectory()) return st.mtimeMs;
  let newest = 0;
  for (const name of readdirSync(path)) newest = Math.max(newest, newestMtime(join(path, name)));
  return newest;
}

const builtAt = newestMtime(join(appDir, "dist", "index.html"));
const sourcesAt = Math.max(
  ...["src", "index.html", "package.json", "vite.config.ts"].map((p) => newestMtime(join(appDir, p))),
);

if (!existsSync(join(appDir, "node_modules"))) npm("install", "--no-audit", "--no-fund");
if (cli.rebuild || builtAt === 0 || sourcesAt > builtAt) npm("run", "build");

if (cli.buildOnly) {
  process.exit(0);
}

recordCliLocator({ repoRoot });

const { DEFAULT_MANAGER_PORT, openBrowser, probeLiveManagerInstance, startServer } = await import(
  pathToFileURL(join(appDir, "server", "server.mjs")).href
);
const opts = {
  port: cli.explicitPort ? cli.port : DEFAULT_MANAGER_PORT,
  fallbackOnBusy: !cli.explicitPort,
  open: cli.open,
  trackRuntime: true,
};

try {
  if (!cli.explicitPort) {
    const live = await probeLiveManagerInstance();
    if (live) {
      console.log(`复用已运行的技能管理器: ${live.url} (PID ${live.pid})`);
      if (opts.open) openBrowser(live.url);
      process.exit(0);
    }
  }
  await startServer(opts);
} catch (err) {
  console.error(`ERROR: ${err.message}`);
  process.exit(1);
}
