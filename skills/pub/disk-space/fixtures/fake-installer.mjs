// fake-installer.mjs — run-tests.mjs 的安装器替身（不是黄金输入），经 `node --import` 预载，只在测试里用。
// 默认拒绝：子进程调用一律不执行，只按下面的名单应答，真安装器一次也不跑。
//   - shell 调用（ensure-dust.mjs 的 sh()）：按「可用安装方式」应答。sh() 必须带着两道「不搜当前目录」的护栏，缺了就当不可用
//   - 读注册表 PATH 的 powershell 调用：应答成空，本机真实安装的 dust 因此找不到，可以验「没装」的分支
//   - 其余调用：只放行 DS_FAKE_BIN 这一个绝对路径（「装上」的 dust 要真的能跑 --version），别的都当失败
// 环境变量：DS_FAKE_PM 被测的安装方式；DS_FAKE_PM2 也当成可用的第二种（排在它后面）；DS_FAKE_MODE ok | noop | fail | timeout；
//           DS_FAKE_LOG 收到的命令记在这里；DS_FAKE_SRC、DS_FAKE_BIN：ok 时把前者复制成后者，当作装好了
import cp from "node:child_process";
import { appendFileSync, copyFileSync, mkdirSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { dirname } from "node:path";

const INSTALLERS = ["winget", "scoop", "choco", "brew", "apt-get", "dnf", "pacman", "snap", "cargo"];
const MODES = ["ok", "noop", "fail", "timeout"];
const tested = process.env.DS_FAKE_PM;
const available = new Set([tested, process.env.DS_FAKE_PM2].filter(Boolean));
const mode = process.env.DS_FAKE_MODE ?? "ok";
const allowedBin = process.env.DS_FAKE_BIN;
// ensure-dust.mjs 的 sh() 用的系统目录：shell 调用必须在这个目录下跑，并关掉「先搜当前目录」
const SAFE_CWD = process.platform === "win32" ? process.env.SystemRoot : "/";
// 先存下原函数：同步之后具名导出也会变成下面这个替身，到时候再取就是自己调自己
const real = cp.spawnSync;
const fail = (why) => ({ status: 1, stdout: "", stderr: `fake-installer: ${why}\n` });

if (!MODES.includes(mode)) throw new Error(`fake-installer：DS_FAKE_MODE 写错了：${mode}（可选：${MODES.join(" / ")}）`);

cp.spawnSync = function (cmd, args, opts) {
  // shell 调用在预载脚本里看到的还是原始形态：cmd 是整条命令，第二个参数就是选项
  const o = (args && typeof args === "object" ? args : opts) ?? {};
  if (o.shell) {
    const line = String(cmd).trim();
    appendFileSync(process.env.DS_FAKE_LOG, `${line}\n`);
    if (o.cwd !== SAFE_CWD || o.env?.NoDefaultCurrentDirectoryInExePath !== "1") return fail("sh() dropped the cwd guard");
    if (line === "sudo -n true") return { status: 0, stdout: "", stderr: "" };
    const pm = INSTALLERS.find((n) => line === n || line.startsWith(`${n} `));
    if (line === `${pm} --version`) return { status: available.has(pm) ? 0 : 1, stdout: "", stderr: "" };
    // 其余都当安装命令：只有可用名单里的安装器可以被「运行」
    if (!available.has(pm)) return fail("refused");
    if (mode === "fail") return fail("install failed");
    if (mode === "timeout") return { status: null, signal: "SIGTERM", stdout: "", stderr: "", error: Object.assign(new Error("spawnSync ETIMEDOUT"), { code: "ETIMEDOUT" }) };
    if (mode === "noop") return { status: 0, stdout: "", stderr: "" };
    mkdirSync(dirname(allowedBin), { recursive: true });
    copyFileSync(process.env.DS_FAKE_SRC, allowedBin);
    return { status: 0, stdout: "", stderr: "" };
  }
  if (/powershell\.exe$/i.test(String(cmd))) return { status: 0, stdout: "", stderr: "" };
  if (allowedBin && String(cmd) === allowedBin) return real.call(this, cmd, args, opts);
  return fail("refused (non-shell spawn)");
};
cp.execSync = cp.execFileSync = () => {
  throw new Error("fake-installer: refused");
};
syncBuiltinESMExports();
