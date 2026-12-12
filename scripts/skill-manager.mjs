#!/usr/bin/env node
/**
 * 技能管理器图形界面入口：
 *
 *   node scripts/skill-manager.mjs [--port <n>] [--no-open] [--rebuild]
 *
 * 首次运行自动在 apps/skill-manager/ 下 `npm install` 并构建前端；源码比构建
 * 产物新时自动重建。随后启动只监听 127.0.0.1 的本地服务并打开浏览器。
 * 前端依赖只装在 apps/skill-manager/，不进入仓库根 package.json（根包同时是
 * Pi / OpenCode 插件包，不能被界面依赖拖重）。
 *
 * 命令行安装能力不受影响：scripts/install-skills.mjs / uninstall-skills.mjs 照旧可用。
 */

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { repoRoot } from "./skill-links.mjs";

const appDir = join(repoRoot, "apps", "skill-manager");
const args = process.argv.slice(2);
const rebuild = args.includes("--rebuild");
const serverArgs = args.filter((a) => a !== "--rebuild");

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
if (rebuild || builtAt === 0 || sourcesAt > builtAt) npm("run", "build");

const { DEFAULT_MANAGER_PORT, openBrowser, probeLiveManagerInstance, startServer } = await import(
  pathToFileURL(join(appDir, "server", "server.mjs")).href
);
const opts = { port: DEFAULT_MANAGER_PORT, fallbackOnBusy: true, open: true, trackRuntime: true };
let explicitPort = false;
for (let i = 0; i < serverArgs.length; i++) {
  if (serverArgs[i] === "--port") {
    opts.port = Number(serverArgs[++i]);
    opts.fallbackOnBusy = false;
    explicitPort = true;
  } else if (serverArgs[i] === "--no-open") opts.open = false;
  else {
    console.error(`ERROR: 未知参数 ${serverArgs[i]}（可用: --port <n> --no-open --rebuild）`);
    process.exit(2);
  }
}
try {
  if (!explicitPort) {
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
