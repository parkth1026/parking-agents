#!/usr/bin/env node
/**
 * 技能管理器图形界面入口：
 *
 *   node scripts/skill-manager.mjs [--port <n>] [--no-open] [--rebuild] [--build-only] [--help]
 *
 * 预构建分享包（含 apps/skill-manager/dist/index.html 与匹配的 .build-stamp 内容摘要）
 * 直接毫秒级启动服务，绝不触发 npm install 或 Vite 编译；开发环境首次运行或前端源码摘要
 * 变化时自动在 apps/skill-manager/ 下安装依赖并构建产物。
 * 前端依赖只装在 apps/skill-manager/，不进入仓库根 package.json（根包同时是
 * Pi / OpenCode 插件包，不能被界面依赖拖重）。
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { recordCliLocator } from "./agent-registry.mjs";
import { repoRoot } from "./skill-links.mjs";

const appDir = join(repoRoot, "apps", "skill-manager");
const distDir = join(appDir, "dist");
const distIndexPath = join(distDir, "index.html");
const buildStampPath = join(distDir, ".build-stamp");

function usage() {
  console.log(`用法: node scripts/skill-manager.mjs [选项]

启动 Parking Skills 本地回环图形管理工作台（仅监听 127.0.0.1，启用 Host 与 X-Session-Token 校验）。
预构建分发包毫秒级直开；首次从源码运行或前端源码有更新时自动在 apps/skill-manager/ 下安装依赖并构建产物。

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

export function computeFrontendSourceHash(targetAppDir = appDir) {
  if (!existsSync(join(targetAppDir, "src"))) {
    return null;
  }
  const files = [];
  const collect = (absPath) => {
    if (!existsSync(absPath)) return;
    const st = statSync(absPath);
    if (st.isDirectory()) {
      for (const name of readdirSync(absPath).sort()) {
        collect(join(absPath, name));
      }
    } else if (st.isFile()) {
      files.push(absPath);
    }
  };
  for (const rel of ["index.html", "package.json", "vite.config.ts", "src"]) {
    collect(join(targetAppDir, rel));
  }
  files.sort((a, b) => {
    const ra = relative(targetAppDir, a).split(sep).join("/");
    const rb = relative(targetAppDir, b).split(sep).join("/");
    return Buffer.compare(Buffer.from(ra, "utf8"), Buffer.from(rb, "utf8"));
  });

  const outer = createHash("sha256");
  for (const abs of files) {
    const relPosix = relative(targetAppDir, abs).split(sep).join("/");
    const raw = readFileSync(abs);
    const payload = raw.includes(0) ? raw : Buffer.from(raw.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
    const digest = createHash("sha256").update(payload).digest("hex");
    outer.update(`${relPosix}\0${digest}\n`);
  }
  return outer.digest("hex");
}

function newestMtime(path) {
  if (!existsSync(path)) return 0;
  const st = statSync(path);
  if (!st.isDirectory()) return st.mtimeMs;
  let newest = 0;
  for (const name of readdirSync(path)) newest = Math.max(newest, newestMtime(join(path, name)));
  return newest;
}

function readBuildStamp() {
  if (!existsSync(buildStampPath)) return null;
  try {
    return readFileSync(buildStampPath, "utf8").trim() || null;
  } catch {
    return null;
  }
}

function writeBuildStamp(hash) {
  if (!hash || !existsSync(distDir)) return;
  writeFileSync(buildStampPath, `${hash}\n`, "utf8");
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

const hasDist = existsSync(distIndexPath);
const currentSourceHash = computeFrontendSourceHash(appDir);
let recordedStamp = hasDist ? readBuildStamp() : null;

if (hasDist && !recordedStamp && currentSourceHash !== null && !cli.rebuild) {
  const builtAt = newestMtime(distIndexPath);
  const sourcesAt = Math.max(
    ...["src", "index.html", "package.json", "vite.config.ts"].map((p) => newestMtime(join(appDir, p))),
  );
  if (builtAt > 0 && sourcesAt <= builtAt) {
    writeBuildStamp(currentSourceHash);
    recordedStamp = currentSourceHash;
  }
}

const needBuild =
  cli.rebuild ||
  !hasDist ||
  (currentSourceHash !== null && recordedStamp !== currentSourceHash);

if (needBuild) {
  if (!existsSync(join(appDir, "node_modules"))) {
    npm("install", "--no-audit", "--no-fund");
  }
  npm("run", "build");
  writeBuildStamp(computeFrontendSourceHash(appDir));
}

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
