// volumes.mjs — 列出本机卷及容量：Windows 走 CIM，其余走 df -k -P
import { spawnSync } from "node:child_process";
import { powershellExe } from "./paths.mjs";

const WIN_TYPES = { 2: "可移动", 3: "本地", 4: "网络", 5: "光盘" };
const PSEUDO = /^(tmpfs|devtmpfs|udev|overlay|squashfs|none|proc|sysfs|cgroup2?|devfs|runfs|efivarfs|fdescfs|autofs|iso9660|nsfs|mqueue|shm|ramfs|fuse\.portal|portal|devfd)$/;

function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: "utf8", windowsHide: true });
  if (r.error || r.status !== 0) {
    throw new Error(`${cmd} 执行失败：${(r.stderr || r.error?.message || "").trim()}`);
  }
  return r.stdout;
}

export function listVolumes() {
  if (process.platform === "win32") return windowsVolumes();
  return posixVolumes();
}

function windowsVolumes() {
  const out = run(powershellExe(), [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    "Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID,DriveType,FileSystem,VolumeName,Size,FreeSpace | ConvertTo-Json -Compress",
  ]);
  const raw = JSON.parse(out.trim());
  const arr = Array.isArray(raw) ? raw : [raw];
  return arr
    .map((d) => ({
      id: d.DeviceID,
      type: WIN_TYPES[d.DriveType] ?? `类型${d.DriveType}`,
      fs: d.FileSystem || "",
      label: d.VolumeName || "",
      sizeBytes: Number(d.Size),
      freeBytes: Number(d.FreeSpace),
    }))
    .filter((v) => v.sizeBytes > 0);
}

function posixVolumes() {
  const lines = run("df", ["-k", "-P"]).split(/\r?\n/);
  const seen = new Set();
  const out = [];
  for (const line of lines.slice(1)) {
    const m = /^(\S+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)%\s+(.+)$/.exec(line.trim());
    if (!m || PSEUDO.test(m[1]) || seen.has(m[1])) continue;
    seen.add(m[1]);
    const size = Number(m[2]) * 1024;
    const used = Number(m[3]) * 1024;
    out.push({ id: m[6].trim(), type: "本地", fs: m[1], label: "", sizeBytes: size, freeBytes: size - used, usedBytes: used });
  }
  return out;
}

export function usedOf(v) {
  return v.usedBytes ?? Math.max(0, v.sizeBytes - v.freeBytes);
}

/** 已用率达到 critical 记 "critical"，达到 warn 记 "warn"，否则 "ok" */
export function statusOf(v, { warn = 80, critical = 90 } = {}) {
  const pct = (usedOf(v) / v.sizeBytes) * 100;
  return pct >= critical ? "critical" : pct >= warn ? "warn" : "ok";
}
