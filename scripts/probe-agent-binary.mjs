#!/usr/bin/env node
/**
 * 流式本机二进制 / CLI 入口字符串取证脚本（零外部依赖）：
 *   node scripts/probe-agent-binary.mjs <cmd-or-path> <keyword...> [--context 48] [--limit 20] [--json]
 *
 * 自动在 PATH 上定位命令，并在 Windows 下自动穿透 npm .cmd 包装脚本追踪到底层 .js 或原生 .exe，
 * 以 4 MiB 分块流式扫描替代整文件 readFileSync，在 100 MB+ 二进制上保持毫秒级耗时与低内存占用。
 */

import { spawnSync } from "node:child_process";
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

function parseArgs(argv) {
  const keywords = [];
  let target = null;
  let contextBytes = 48;
  let limit = 20;
  let asJson = false;

  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--context") contextBytes = Math.max(8, Math.min(240, Number(argv[++i]) || 48));
    else if (a === "--limit") limit = Math.max(1, Math.min(200, Number(argv[++i]) || 20));
    else if (a === "--json") asJson = true;
    else if (a === "--help" || a === "-h") return { help: true };
    else if (!target) target = a;
    else keywords.push(a);
  }
  return { help: false, target, keywords, contextBytes, limit, asJson };
}

function resolveOnPath(cmd) {
  if (existsSync(cmd) && statSync(cmd).isFile()) return [resolve(cmd)];
  const locator = process.platform === "win32" ? "where.exe" : "which";
  const res = spawnSync(locator, [cmd], { encoding: "utf8" });
  if (res.status !== 0) return [];
  return res.stdout
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s && existsSync(s));
}

function expandCmdShimTargets(filePath) {
  const out = [filePath];
  if (!/\.(cmd|bat)$/i.test(filePath)) return out;
  let text = "";
  try {
    text = readFileSync(filePath, "utf8");
  } catch {
    return out;
  }
  const baseDir = dirname(filePath);
  const relMatches = text.matchAll(/%(?:~dp0|dp0%)[\\/]?([^\s"%]+?\.(?:mjs|cjs|js|exe))/gi);
  for (const m of relMatches) {
    const candidate = resolve(baseDir, m[1].replace(/\\/g, "/"));
    if (existsSync(candidate) && !out.includes(candidate)) out.push(candidate);
    if (/\.(?:mjs|cjs|js)$/i.test(candidate)) {
      const candDir = dirname(candidate);
      const pkgRoot = basename(candDir) === "bin" || basename(candDir) === "dist" ? resolve(candDir, "..") : candDir;
      for (const vc of findPackagePayloads(pkgRoot, 8)) {
        if (!out.includes(vc)) out.push(vc);
      }
      const parentScopeDir = dirname(pkgRoot);
      const pkgBase = basename(pkgRoot);
      if (existsSync(parentScopeDir)) {
        try {
          for (const sib of readdirSync(parentScopeDir)) {
            if (sib.startsWith(`${pkgBase}-`)) {
              for (const vc of findPackagePayloads(join(parentScopeDir, sib), 7)) {
                if (!out.includes(vc)) out.push(vc);
              }
            }
          }
        } catch {
        }
      }
    }
  }
  return out;
}

const PAYLOAD_DIR_RE = /^(?:node_modules|vendor|bin|dist|codex|@.+|.*(?:win32|darwin|linux|msvc|gnu|x86_64|aarch64).*)$/i;

function findPackagePayloads(dir, maxDepth) {
  if (maxDepth < 0 || !existsSync(dir)) return [];
  let names = [];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const hits = [];
  for (const name of names) {
    if (name === ".git") continue;
    const full = join(dir, name);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isFile() && (/\.(?:exe|asar)$/i.test(name) || (/\.(?:mjs|cjs|js)$/i.test(name) && st.size >= 64 * 1024))) {
      hits.push(full);
    } else if (st.isDirectory() && PAYLOAD_DIR_RE.test(name)) {
      hits.push(...findPackagePayloads(full, maxDepth - 1));
    }
  }
  return hits;
}

function toPrintableAscii(buf) {
  let out = "";
  for (let i = 0; i < buf.length; i += 1) {
    const b = buf[i];
    out += b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : " ";
  }
  return out.replace(/\s+/g, " ").trim();
}

async function scanFileStreaming(filePath, keywords, contextBytes, limit) {
  const needles = keywords.map((kw) => ({ kw, buf: Buffer.from(kw, "utf8") }));
  const maxNeedle = Math.max(...needles.map((n) => n.buf.length));
  const overlap = maxNeedle + contextBytes * 2;
  const results = Object.fromEntries(keywords.map((kw) => [kw, { count: 0, contexts: [] }]));
  const seenPerKw = Object.fromEntries(keywords.map((kw) => [kw, new Set()]));

  let carry = Buffer.alloc(0);
  let baseOffset = 0;

  for await (const chunk of createReadStream(filePath, { highWaterMark: 4 * 1024 * 1024 })) {
    const windowBuf = carry.length > 0 ? Buffer.concat([carry, chunk]) : chunk;
    const scanStartBoundary = carry.length > 0 ? Math.max(0, carry.length - maxNeedle + 1) : 0;

    for (const { kw, buf: needle } of needles) {
      let idx = windowBuf.indexOf(needle, scanStartBoundary);
      while (idx !== -1) {
        results[kw].count += 1;
        if (results[kw].contexts.length < limit) {
          const sliceStart = Math.max(0, idx - contextBytes);
          const sliceEnd = Math.min(windowBuf.length, idx + needle.length + contextBytes);
          const snippet = toPrintableAscii(windowBuf.subarray(sliceStart, sliceEnd));
          if (!seenPerKw[kw].has(snippet)) {
            seenPerKw[kw].add(snippet);
            results[kw].contexts.push({ offset: baseOffset + idx, snippet });
          }
        }
        idx = windowBuf.indexOf(needle, idx + needle.length);
      }
    }

    if (windowBuf.length > overlap) {
      const drop = windowBuf.length - overlap;
      carry = Buffer.from(windowBuf.subarray(drop));
      baseOffset += drop;
    } else {
      carry = Buffer.from(windowBuf);
    }
  }
  return results;
}

const opts = parseArgs(process.argv.slice(2));
if (opts.help || !opts.target || opts.keywords.length === 0) {
  console.log("用法: node scripts/probe-agent-binary.mjs <命令名或文件路径> <关键词1> [关键词2...] [--context 48] [--limit 20] [--json]");
  process.exit(opts.help ? 0 : 2);
}

const initialPaths = isAbsolute(opts.target) && existsSync(opts.target)
  ? [opts.target]
  : resolveOnPath(opts.target);

if (initialPaths.length === 0) {
  console.error(`ERROR: 未找到目标命令或文件: ${opts.target}`);
  process.exit(1);
}

const expandedFiles = [...new Set(initialPaths.flatMap(expandCmdShimTargets))];
const report = [];
const t0 = performance.now();

for (const file of expandedFiles) {
  const size = statSync(file).size;
  const matches = await scanFileStreaming(file, opts.keywords, opts.contextBytes, opts.limit);
  report.push({ file, sizeBytes: size, matches });
}

const elapsedMs = Math.round(performance.now() - t0);

if (opts.asJson) {
  console.log(JSON.stringify({ target: opts.target, elapsedMs, files: report }, null, 2));
} else {
  console.log(`Target: ${opts.target} (${expandedFiles.length} file(s), ${elapsedMs}ms)`);
  for (const item of report) {
    console.log(`\n[${item.file}] (${(item.sizeBytes / (1024 * 1024)).toFixed(2)} MiB)`);
    for (const kw of opts.keywords) {
      const m = item.matches[kw];
      console.log(`  "${kw}": ${m.count} hit(s)`);
      for (const ctx of m.contexts) {
        console.log(`    @0x${ctx.offset.toString(16)}: ${ctx.snippet}`);
      }
    }
  }
}
