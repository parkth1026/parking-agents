#!/usr/bin/env node
// ensure-dust.mjs — 检测 dust；没装就经系统包管理器安装，再验证。
// 只经包管理器安装，不执行网络脚本。dust 是 Apache-2.0 许可的自由软件。
// 用法: node ensure-dust.mjs [--check] [--dry-run] [--method <名>] [--json]
// 退出码: 0 已有或已装好 / 1 没装成功 / 2 用法错 / 3 --check 或 --dry-run 且未安装
import { spawnSync } from "node:child_process";
import { resolveDust } from "./lib/dust-bin.mjs";

const OS = process.platform;

const METHODS = {
  winget: { os: ["win32"], needs: "winget", run: "winget install --id bootandy.dust -e --source winget --accept-source-agreements --accept-package-agreements --disable-interactivity", label: "winget install bootandy.dust" },
  scoop: { os: ["win32"], needs: "scoop", run: "scoop install dust", label: "scoop install dust" },
  choco: { os: ["win32"], needs: "choco", run: "choco install dust -y --no-progress", label: "choco install dust" },
  brew: { os: ["darwin", "linux"], needs: "brew", run: "brew install dust", label: "brew install dust" },
  apt: { os: ["linux"], needs: "apt-get", sudo: true, run: "apt-get install -y du-dust", label: "sudo apt-get install -y du-dust" },
  dnf: { os: ["linux"], needs: "dnf", sudo: true, run: "dnf install -y du-dust", label: "sudo dnf install -y du-dust" },
  pacman: { os: ["linux"], needs: "pacman", sudo: true, run: "pacman -S --noconfirm dust", label: "sudo pacman -S --noconfirm dust" },
  snap: { os: ["linux"], needs: "snap", sudo: true, run: "snap install dust", label: "sudo snap install dust", note: "snap 版只能读 /home 下的文件" },
  cargo: { needs: "cargo", run: "cargo install du-dust", label: "cargo install du-dust", note: "从源码编译，要几分钟", timeout: 20 * 60_000 },
};
const ORDER = {
  win32: ["winget", "scoop", "choco", "cargo"],
  darwin: ["brew", "cargo"],
  linux: ["brew", "apt", "dnf", "pacman", "snap", "cargo"],
};
const MANUAL = {
  win32: "winget install --id bootandy.dust（或 scoop install dust / choco install dust / cargo install du-dust）",
  darwin: "brew install dust（或 cargo install du-dust）",
  linux: "sudo apt install du-dust / sudo dnf install du-dust / sudo pacman -S dust / cargo install du-dust",
};

// 子进程在系统目录下跑，并关掉「先搜当前目录」：否则项目目录里放一个假的 scoop.cmd、choco.cmd 会被当成可用的安装器执行
const SAFE_CWD = OS === "win32" ? process.env.SystemRoot : "/";
function sh(cmd, timeout = 20_000) {
  return spawnSync(cmd, { shell: true, encoding: "utf8", windowsHide: true, timeout, cwd: SAFE_CWD, env: { ...process.env, NoDefaultCurrentDirectoryInExePath: "1" } });
}
const has = (cmd) => sh(`${cmd} --version`).status === 0;
// sudo 要密码时 Agent 没法输入，这类安装方式直接跳过
const sudoOk = () => sh("sudo -n true").status === 0;

function usage() {
  console.error("用法: node ensure-dust.mjs [--check] [--dry-run] [--method <名>] [--json]");
  process.exit(2);
}

const argv = process.argv.slice(2);
const opts = { check: false, dryRun: false, json: false, method: undefined };
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--check") opts.check = true;
  else if (argv[i] === "--dry-run") opts.dryRun = true;
  else if (argv[i] === "--json") opts.json = true;
  else if (argv[i] === "--method" && argv[i + 1] && METHODS[argv[i + 1]]) opts.method = argv[++i];
  else if (argv[i] === "--method") {
    console.error(`未知的安装方式：${argv[i + 1]}（可选：${Object.keys(METHODS).join(" / ")}）`);
    process.exit(2);
  } else usage();
}

const result = { found: false, installed: false, path: null, version: null, source: null, method: null, attempts: [], hint: null };
const say = (line) => {
  if (!opts.json) console.log(line);
};

const found = resolveDust();
if (found) {
  Object.assign(result, { found: true, path: found.bin, version: found.version, source: found.source });
  say(`dust ${found.version}  ${found.bin}  （来源：${found.source}）`);
  console.log(JSON.stringify(result));
  process.exit(0);
}
say("未找到 dust。");

if (opts.check) {
  say(`--check：不安装。手动安装：${MANUAL[OS]}`);
  console.log(JSON.stringify({ ...result, hint: MANUAL[OS] }));
  process.exit(3);
}

// 按平台顺序挑可用的安装方式；要 sudo 的方式只在免密 sudo 可用时才用
const available = [];
for (const name of opts.method ? [opts.method] : ORDER[OS]) {
  const m = METHODS[name];
  if (m.os && !m.os.includes(OS)) continue;
  if (!has(m.needs)) continue;
  if (m.sudo && !sudoOk()) continue;
  available.push({ name, ...m });
}
if (opts.method && !available.length) {
  const m = METHODS[opts.method];
  const why = m.os && !m.os.includes(OS) ? `本平台（${OS}）不支持这种安装方式` : `没装 ${m.needs}${m.sudo ? "，或 sudo 需要密码" : ""}`;
  if (opts.json) console.log(JSON.stringify({ ...result, hint: `${opts.method}：${why}` }));
  else console.error(`本机用不了安装方式 ${opts.method}：${why}。`);
  process.exit(2);
}
if (!available.length) {
  say(`没有可用的包管理器。手动安装：${MANUAL[OS]}`);
  console.log(JSON.stringify({ ...result, hint: MANUAL[OS] }));
  // --dry-run 从不安装，「未安装」一律记 3；真去装而没装上才是 1
  process.exit(opts.dryRun ? 3 : 1);
}

say(`安装方式：${available.map((m) => m.label).join("，备选：")}`);
if (opts.dryRun) {
  say("--dry-run：只出计划，不安装。");
  console.log(JSON.stringify({ ...result, hint: `将运行：${available[0].label}` }));
  process.exit(3);
}

let hit = null;
for (const m of available) {
  say(`运行：${m.label}${m.note ? `（${m.note}）` : ""}`);
  const r = sh(m.run, m.timeout ?? 10 * 60_000);
  result.attempts.push({ method: m.name, status: r.status, stderr: (r.stderr || "").trim().slice(-600) });
  hit = resolveDust();
  if (hit) {
    Object.assign(result, { found: true, installed: true, path: hit.bin, version: hit.version, source: hit.source, method: m.name });
    break;
  }
  // 超时只杀掉了 shell，安装器可能还在跑。这时不再换别的方式，免得两个安装器同时装
  if (r.error?.code === "ETIMEDOUT") {
    say(`  ${m.label} 超时。安装器可能还在运行，等它结束后再重跑本脚本确认。`);
    result.hint = `${m.label} 超时，安装器可能仍在运行。等它结束后重跑本脚本确认。`;
    break;
  }
  say(`  没装上（退出码 ${r.status}）。试下一种。`);
}

if (hit) {
  result.hint = "当前终端的 PATH 要重开才刷新；本技能的脚本不依赖它，会直接找到这个文件。";
  say(`已安装：dust ${hit.version}  ${hit.bin}  （${result.method}）`);
  say(result.hint);
  console.log(JSON.stringify(result));
  process.exit(0);
}
const hint = result.hint ?? `安装失败。手动安装：${MANUAL[OS]}`;
say(hint);
console.log(JSON.stringify({ ...result, hint }));
process.exit(1);
