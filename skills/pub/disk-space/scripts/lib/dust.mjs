// dust.mjs — 调 dust 拿 JSON、压平成行、批量量多个路径（命令形状与坑见 references/cli.md）
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isUnder, samePath, toPosix } from "./paths.mjs";

/** mode：undefined=磁盘占用 | "apparent"=文件长度 | "count"=文件数 | "mtime"=最新修改秒 | "old"=days 天前的旧字节 */
function modeArgs(mode, days) {
  switch (mode) {
    case "apparent":
      return ["-s"];
    case "count":
      return ["-f"];
    case "mtime":
      return ["-m", "m"];
    case "old":
      return ["-M", `+${days}`];
    default:
      return [];
  }
}

function runDust(bin, args) {
  const r = spawnSync(bin, ["-j", "-P", "-o", "b", ...args], {
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 512 * 1024 * 1024,
  });
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

function toBytes(sizeField) {
  const n = parseInt(String(sizeField), 10);
  return Number.isFinite(n) ? n : 0;
}

function parseTree(stdout) {
  const i = stdout.indexOf("{");
  if (i < 0) return null;
  try {
    return JSON.parse(stdout.slice(i));
  } catch {
    return null;
  }
}

/** 把树压平：depth 1 = 根的直接子项；根自身不进 rows */
function flatten(tree) {
  const rows = [];
  const walk = (node, depth) => {
    rows.push({ path: toPosix(node.name), bytes: toBytes(node.size), depth });
    for (const c of node.children ?? []) walk(c, depth + 1);
  };
  for (const c of tree.children ?? []) walk(c, 1);
  return rows;
}

function warningsFrom(stderr) {
  const out = [];
  for (const line of stderr.split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    out.push(/Did not have permissions/i.test(t) ? "有目录无权限读取（多为系统目录），合计略小于实际；需要时以管理员身份重跑" : t);
  }
  return out;
}

function fail(r, paths) {
  return Object.assign(new Error(`dust 没有输出 JSON（退出码 ${r.status}）：${r.stderr.trim() || "路径不存在或不可读"}：${paths.join(" ")}`), {
    status: r.status,
    stderr: r.stderr,
  });
}

/** 扫描若干路径；paths 多于一个时，dust 的根名固定为 "(total)" */
export function scanRows(bin, paths, { depth, top = 200, mode, days } = {}) {
  const args = ["-n", String(top)];
  if (depth !== undefined && depth !== null) args.push("-d", String(depth));
  args.push(...modeArgs(mode, days));
  const r = runDust(bin, [...args, ...paths]);
  const tree = parseTree(r.stdout);
  if (!tree) throw fail(r, paths);
  return { rows: flatten(tree), totalBytes: toBytes(tree.size), warnings: warningsFrom(r.stderr) };
}

// 多个路径时根是合成的 "(total)"、各路径是它的子项；只有一个路径时根就是这个路径本身。
// 顶层名字有重复时（如两个 Temp，或跨盘对等路径 C:\Users\u\go 与 E:\Users\u\go），
// dust 会连续追加多个 "(父目录名)" 后缀（在 Windows 上甚至重复到 "(\)"）；逐层剥离直到匹配原路径。
function collect(tree, paths, map) {
  if (!tree) return;
  for (const node of [tree, ...(tree?.children ?? [])]) {
    let key = paths.find((p) => samePath(p, node.name));
    if (key === undefined) {
      let cur = node.name;
      while (/\([^()]*\)$/.test(cur)) {
        cur = cur.replace(/\([^()]*\)$/, "");
        key = paths.find((p) => samePath(p, cur));
        if (key !== undefined) break;
      }
    }
    if (key !== undefined) map.set(key, toBytes(node.size));
  }
}

/**
 * 多个路径各出一个数，经 --files-from 一次调用。量不到（不存在、无权限）的路径值为 null。
 * 路径互不包含时一次调用；有嵌套时嵌套的路径会并进父路径的子树、不出现在根下，所以逐个调用。
 * mode 与 scanRows 相同。
 */
export function batchSizes(bin, paths, { mode, days } = {}) {
  const map = new Map(paths.map((p) => [p, null]));
  if (!paths.length) return { map, warnings: [] };
  const args = modeArgs(mode, days);
  const nested = paths.some((p) => paths.some((q) => q !== p && isUnder(p, q)));
  if (nested) {
    let warnings = [];
    for (const p of paths) {
      const r = runDust(bin, ["-d", "0", "-n", "2", ...args, p]);
      const tree = parseTree(r.stdout);
      if (tree) map.set(p, toBytes(tree.size));
      warnings = [...new Set([...warnings, ...warningsFrom(r.stderr)])];
    }
    return { map, warnings };
  }
  const dir = mkdtempSync(join(tmpdir(), "disk-space-"));
  const file = join(dir, "paths.txt");
  try {
    writeFileSync(file, paths.join("\n") + "\n", "utf8");
    // -d 0：每个路径只出自身一行（整棵子树的大小），不让它们的子目录挤占 -n 名额
    const r = runDust(bin, ["-d", "0", "-n", String(paths.length + 1), ...args, "--files-from", file]);
    collect(parseTree(r.stdout), paths, map);
    return { map, warnings: warningsFrom(r.stderr) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}


