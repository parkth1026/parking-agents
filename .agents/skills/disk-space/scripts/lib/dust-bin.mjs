// dust-bin.mjs — 找到 dust 可执行文件：参数 > $DUST_BIN > PATH > 常见安装目录 > 注册表 PATH
// 只跑绝对路径。按名字启动时 Windows 会先搜当前目录，项目目录里放一个假的 dust.exe 就会被执行到。
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { expandEnv, IS_WIN, powershellExe } from "./paths.mjs";

const EXE = IS_WIN ? "dust.exe" : "dust";

/** 跑 `dust --version`，成功返回版本号字符串，否则 null */
function probeVersion(bin) {
  const r = spawnSync(bin, ["--version"], { encoding: "utf8", windowsHide: true });
  if (r.error || r.status !== 0) return null;
  const m = /(\d+\.\d+\.\d+)/.exec(r.stdout ?? "");
  return m ? m[1] : null;
}

/** Windows：安装后当前进程的 PATH 不会自己变，从注册表重读用户级与系统级 PATH */
function registryPath() {
  if (!IS_WIN) return [];
  const r = spawnSync(
    powershellExe(),
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "[Environment]::GetEnvironmentVariable('Path','User') + ';' + [Environment]::GetEnvironmentVariable('Path','Machine')",
    ],
    { encoding: "utf8", windowsHide: true },
  );
  return r.status === 0 ? r.stdout.split(";").map((s) => s.trim()).filter(Boolean) : [];
}

/** 包管理器安装 dust 的默认位置（不经 PATH 也能找到） */
function wellKnownDirs() {
  if (IS_WIN) {
    return ["%USERPROFILE%\\.cargo\\bin", "%USERPROFILE%\\.local\\bin", "%LOCALAPPDATA%\\Microsoft\\WinGet\\Links", "%USERPROFILE%\\scoop\\shims", "%ProgramData%\\chocolatey\\bin"]
      .map((p) => expandEnv(p))
      .filter(Boolean);
  }
  return ["~/.cargo/bin", "~/.local/bin", "/usr/local/bin", "/opt/homebrew/bin"].map((p) => expandEnv(p)).filter(Boolean);
}

/** 当前进程 PATH 里的绝对路径目录（相对条目不取：按相对路径启动还是会搜当前目录） */
function pathDirs() {
  return (process.env.PATH ?? "")
    .split(IS_WIN ? ";" : ":")
    .map((s) => s.trim().replace(/^"|"$/g, ""))
    .filter((s) => s && isAbsolute(s));
}

/** 在候选目录里找 name，跑得起来才返回 { bin, source, version } */
function firstHit(candidates, name = EXE) {
  for (const { dir, source } of candidates) {
    const bin = join(dir, name);
    if (!existsSync(bin)) continue;
    const version = probeVersion(bin);
    if (version) return { bin, source, version };
  }
  return null;
}

/**
 * 返回 { bin, source, version } 或 null。
 * source："参数" | "DUST_BIN" | "PATH" | 具体目录
 */
export function resolveDust(explicit) {
  const direct = [];
  if (explicit) direct.push({ bin: explicit, source: "参数" });
  if (process.env.DUST_BIN) direct.push({ bin: process.env.DUST_BIN, source: "DUST_BIN" });
  for (const c of direct) {
    if (isAbsolute(c.bin)) {
      const version = probeVersion(c.bin);
      if (version) return { ...c, version };
      continue;
    }
    // 只给了一个名字：只在 PATH 上找，不搜当前目录
    const hit = firstHit(
      pathDirs().map((dir) => ({ dir, source: c.source })),
      c.bin,
    );
    if (hit) return hit;
  }

  const wellKnown = wellKnownDirs();
  const hit = firstHit([
    ...pathDirs().map((dir) => ({ dir, source: "PATH" })),
    ...wellKnown.map((dir) => ({ dir, source: dir })),
  ]);
  // 走到这里说明当前 PATH 与常见安装目录里都没有；注册表 PATH 要起一次 PowerShell，只在需要时读
  return hit ?? firstHit(
    registryPath()
      .filter(isAbsolute)
      .map((dir) => ({ dir, source: dir })),
  );
}
