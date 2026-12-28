#!/usr/bin/env node
// 开发模式：同时拉起 API（--dev，固定端口与令牌）和 vite dev server（/api 代理到 API）。
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const appDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const env = {
  ...process.env,
  SKILL_MANAGER_API_PORT: process.env.SKILL_MANAGER_API_PORT ?? "47321",
  SKILL_MANAGER_TOKEN: process.env.SKILL_MANAGER_TOKEN ?? "dev-token",
};

const children = [
  spawn(process.execPath, ["server/server.mjs", "--dev", "--port", env.SKILL_MANAGER_API_PORT], { cwd: appDir, env, stdio: "inherit" }),
  spawn("npx", ["vite"], { cwd: appDir, env, stdio: "inherit", shell: process.platform === "win32" }),
];
const stop = () => {
  for (const c of children) c.kill();
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
for (const c of children) {
  c.on("exit", (code) => {
    stop();
    process.exitCode = code ?? 0;
  });
}
