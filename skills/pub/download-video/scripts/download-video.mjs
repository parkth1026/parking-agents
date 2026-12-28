#!/usr/bin/env node
import { constants, existsSync, realpathSync } from 'node:fs';
import {
  access,
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { loadTools, validateProxyUrl } from './lib/config.mjs';
import { verifyMedia } from './lib/media.mjs';
import { redactSecrets, runProcess } from './lib/process.mjs';

const HELP = `下载并验证单个视频或指定分 P，或执行环境体检、格式探测与已有文件校验。

用法:
  node scripts/download-video.mjs --url URL --output-dir DIR [选项]
  node scripts/download-video.mjs --verify-only FILE [--audio-only] [--ffmpeg-dir BIN] [--receipt FILE] [--timeout SEC]
  node scripts/download-video.mjs --probe URL [--proxy URL] [--cookies-file FILE | --cookies-from-browser SPEC] [--items SPEC] [--yt-dlp EXE] [--ffmpeg-dir BIN]
  node scripts/download-video.mjs --doctor [--yt-dlp EXE] [--ffmpeg-dir BIN]
  node scripts/download-video.mjs --help

下载选项:
  --profile compat|best          画质与编码策略，默认 compat（偏好 H.264/AAC MP4，不静默转码）
  --min-height INT               最低短边分辨率（竖屏按短边），不满足返回 FORMAT_UNAVAILABLE
  --format SELECTOR              显式 yt-dlp -f 格式选择器（不可与 --min-height 混用）
  --audio-only                   仅提取音频（MP3）并执行全片音频解码验收
  --subs LANGS                   主视频验收后单独拉取字幕（如 zh-Hans,en），失败记入 warnings
  --items SPEC                   分 P/列表项范围（如 2 或 1,3）；默认单视频 --no-playlist
  --proxy URL                    显式代理 URL（日志与输出脱敏）
  --concurrency INT              分片并发数（1-32，默认 4）
  --timeout SEC                  单阶段总超时秒数（默认 1800）
  --idle-timeout SEC             下载阶段无输出空闲超时秒数（默认 120，合并静默期不触发）
  --cookies-file FILE            显式 Netscape cookies 文件（走受保护临时副本，不改原文件）
  --cookies-from-browser SPEC    显式浏览器 cookies 来源（仅显式授权时透传）
  --receipt FILE                 独占写入 JSON 收据（默认不落盘，文件已存在则拒绝）
  --yt-dlp EXE                   覆盖 yt-dlp 可执行文件路径
  --ffmpeg-dir BIN               覆盖包含 ffmpeg 与 ffprobe 的目录

优先级: CLI > SKILL_ENV > ~/.config/parking-agents/download-video.json > PATH
输出: stdout 始终仅输出单个 JSON（--help 除外），下载进度与诊断信息输出到 stderr。
退出码: 0=success，1=执行/校验失败，2=参数错误。`;

const AUTH_PATTERNS = [
  /sign in to confirm you['’]re not a bot/i,
  /use --cookies-from-browser or --cookies/i,
  /sign in to confirm your age/i,
  /http error 403/i,
  /login required/i,
  /members-only/i,
  /available to this channel'?s members/i,
  /private video/i,
  /需要登录|大会员|付费视频/,
];

const FORMAT_PATTERNS = [
  /requested format is not available/i,
  /no video formats found/i,
  /format is not available/i,
];

function appError(errorType, message, { exitCode = 1, nextAction = '', retainedFiles = [] } = {}) {
  const err = new Error(message);
  err.errorType = errorType;
  err.exitCode = exitCode;
  err.nextAction = nextAction;
  err.retainedFiles = retainedFiles;
  return err;
}

function validateHttpUrl(raw) {
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw appError('INVALID_INPUT', '只接受无内嵌凭据的 HTTP/HTTPS URL', {
      exitCode: 2,
      nextAction: '请传入有效的 http:// 或 https:// 链接，勿在 URL 中嵌入用户名密码',
    });
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw appError('INVALID_INPUT', '只接受无内嵌凭据的 HTTP/HTTPS URL', {
      exitCode: 2,
      nextAction: '请传入有效的 http:// 或 https:// 链接，勿在 URL 中嵌入用户名密码',
    });
  }
  return raw;
}

function parsePositiveInt(raw, name, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (!/^\d+$/.test(String(raw))) {
    throw appError('INVALID_INPUT', `参数 --${name} 必须是整数`, {
      exitCode: 2,
      nextAction: `请为 --${name} 提供 ${min} 到 ${max} 之间的整数`,
    });
  }
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < min || n > max) {
    throw appError('INVALID_INPUT', `参数 --${name} 超出范围（${min}-${max}）`, {
      exitCode: 2,
      nextAction: `请为 --${name} 提供 ${min} 到 ${max} 之间的整数`,
    });
  }
  return n;
}

function parsePositiveNumber(raw, name) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) {
    throw appError('INVALID_INPUT', `参数 --${name} 必须是正数`, {
      exitCode: 2,
      nextAction: `请为 --${name} 提供大于 0 的数值`,
    });
  }
  return n;
}

function parseCli(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: false,
      options: {
        help: { type: 'boolean', default: false },
        doctor: { type: 'boolean', default: false },
        probe: { type: 'string' },
        'verify-only': { type: 'string' },
        url: { type: 'string' },
        'output-dir': { type: 'string' },
        profile: { type: 'string' },
        'min-height': { type: 'string' },
        format: { type: 'string' },
        'audio-only': { type: 'boolean', default: false },
        subs: { type: 'string' },
        items: { type: 'string' },
        proxy: { type: 'string' },
        concurrency: { type: 'string' },
        timeout: { type: 'string' },
        'idle-timeout': { type: 'string' },
        'cookies-file': { type: 'string' },
        'cookies-from-browser': { type: 'string' },
        receipt: { type: 'string' },
        'yt-dlp': { type: 'string' },
        'ffmpeg-dir': { type: 'string' },
      },
    });
  } catch (error) {
    throw appError('INVALID_INPUT', `参数解析失败: ${error.message}`, {
      exitCode: 2,
      nextAction: '运行 --help 查看合法参数与用法',
    });
  }

  const v = parsed.values;
  for (const [k, val] of Object.entries(v)) {
    if (typeof val === 'string' && !val.trim()) {
      throw appError('INVALID_INPUT', `参数 --${k} 不能为空`, {
        exitCode: 2,
        nextAction: `请为 --${k} 提供非空参数值`,
      });
    }
  }

  if (v.help) return { mode: 'help' };

  const modes = [];
  if (v.doctor) modes.push('doctor');
  if (v.probe !== undefined) modes.push('probe');
  if (v['verify-only'] !== undefined) modes.push('verify');
  if (v.url !== undefined) modes.push('download');
  if (modes.length === 0) {
    throw appError('INVALID_INPUT', '需要 --url 和 --output-dir，或指定 --verify-only / --probe / --doctor / --help', {
      exitCode: 2,
      nextAction: '运行 --help 查看各模式用法',
    });
  }
  if (modes.length > 1) {
    throw appError('INVALID_INPUT', `不能同时使用多个模式参数: ${modes.join(', ')}`, {
      exitCode: 2,
      nextAction: '每次调用只选择一种执行模式',
    });
  }

  const mode = modes[0];
  if (v['cookies-file'] && v['cookies-from-browser']) {
    throw appError('INVALID_INPUT', '--cookies-file 与 --cookies-from-browser 不能同时传入', {
      exitCode: 2,
      nextAction: '请只选择一种显式认证方式',
    });
  }

  if (v.proxy) {
    try {
      validateProxyUrl(v.proxy);
    } catch (error) {
      throw appError('INVALID_INPUT', error.message, {
        exitCode: 2,
        nextAction: '请传入 http/https/socks5 代理 URL',
      });
    }
  }

  const timeoutSec = v.timeout !== undefined ? parsePositiveNumber(v.timeout, 'timeout') : 1800;
  const idleTimeoutSec = v['idle-timeout'] !== undefined ? parsePositiveNumber(v['idle-timeout'], 'idle-timeout') : 120;

  if (mode === 'doctor') {
    const disallowed = ['output-dir', 'profile', 'min-height', 'format', 'subs', 'items', 'proxy', 'concurrency', 'cookies-file', 'cookies-from-browser', 'receipt'];
    if (v['audio-only'] || disallowed.some(k => v[k] !== undefined)) {
      throw appError('INVALID_INPUT', '--doctor 不能与下载或校验参数混用', {
        exitCode: 2,
        nextAction: '运行 --doctor [--yt-dlp EXE] [--ffmpeg-dir BIN]',
      });
    }
    return {
      mode,
      ytDlp: v['yt-dlp'],
      ffmpegDir: v['ffmpeg-dir'],
      timeoutSec,
    };
  }

  if (mode === 'verify') {
    const disallowed = ['output-dir', 'profile', 'min-height', 'format', 'subs', 'items', 'proxy', 'concurrency', 'cookies-file', 'cookies-from-browser', 'yt-dlp'];
    if (disallowed.some(k => v[k] !== undefined)) {
      throw appError('INVALID_INPUT', '--verify-only 不能与下载参数混用', {
        exitCode: 2,
        nextAction: '运行 --verify-only FILE [--audio-only] [--ffmpeg-dir BIN] [--receipt FILE]',
      });
    }
    return {
      mode,
      verifyOnly: v['verify-only'],
      audioOnly: v['audio-only'],
      ffmpegDir: v['ffmpeg-dir'],
      receipt: v.receipt,
      timeoutSec,
    };
  }

  if (mode === 'probe') {
    const disallowed = ['output-dir', 'profile', 'min-height', 'format', 'subs', 'concurrency', 'receipt'];
    if (v['audio-only'] || disallowed.some(k => v[k] !== undefined)) {
      throw appError('INVALID_INPUT', '--probe 不能与下载写入参数混用', {
        exitCode: 2,
        nextAction: '运行 --probe URL [--proxy URL] [--cookies-file FILE] [--items SPEC]',
      });
    }
    validateHttpUrl(v.probe);
    return {
      mode,
      url: v.probe,
      items: v.items,
      proxy: v.proxy,
      cookiesFile: v['cookies-file'],
      cookiesFromBrowser: v['cookies-from-browser'],
      ytDlp: v['yt-dlp'],
      ffmpegDir: v['ffmpeg-dir'],
      timeoutSec,
    };
  }

  // download mode
  if (!v['output-dir']) {
    throw appError('INVALID_INPUT', '下载模式必须显式指定 --output-dir', {
      exitCode: 2,
      nextAction: '请传入 --url <URL> --output-dir <绝对目录>',
    });
  }
  validateHttpUrl(v.url);

  const profile = v.profile ?? 'compat';
  if (!['compat', 'best'].includes(profile)) {
    throw appError('INVALID_INPUT', `不支持的 --profile: ${profile}`, {
      exitCode: 2,
      nextAction: '--profile 仅支持 compat 或 best',
    });
  }

  const minHeight = v['min-height'] !== undefined ? parsePositiveInt(v['min-height'], 'min-height', { min: 1, max: 16384 }) : null;
  if (minHeight !== null && v.format) {
    throw appError('INVALID_INPUT', '--min-height 与 --format 不能同时使用', {
      exitCode: 2,
      nextAction: '请二选一：用 --min-height 按短边画质过滤，或用 --format 指定原始选择器',
    });
  }
  if (minHeight !== null && v['audio-only']) {
    throw appError('INVALID_INPUT', '--audio-only 不能与 --min-height 同时使用', {
      exitCode: 2,
      nextAction: '纯音频模式请移除 --min-height',
    });
  }

  const concurrency = v.concurrency !== undefined ? parsePositiveInt(v.concurrency, 'concurrency', { min: 1, max: 32 }) : 4;

  return {
    mode,
    url: v.url,
    outputDir: v['output-dir'],
    profile,
    minHeight,
    format: v.format,
    audioOnly: v['audio-only'],
    subs: v.subs,
    items: v.items,
    proxy: v.proxy,
    concurrency,
    timeoutSec,
    idleTimeoutSec,
    cookiesFile: v['cookies-file'],
    cookiesFromBrowser: v['cookies-from-browser'],
    receipt: v.receipt,
    ytDlp: v['yt-dlp'],
    ffmpegDir: v['ffmpeg-dir'],
  };
}

function resolveBinary(ffmpegDir, name) {
  if (!ffmpegDir) return name;
  return join(resolve(ffmpegDir), name + (process.platform === 'win32' ? '.exe' : ''));
}

async function resolveExecutablePath(cmd) {
  if (isAbsolute(cmd) || cmd.includes('/') || cmd.includes('\\')) {
    return resolve(cmd);
  }
  const finder = process.platform === 'win32' ? 'where.exe' : 'which';
  try {
    const res = await runProcess(finder, [cmd], { timeoutMs: 5000 });
    const first = res.stdout.split(/\r?\n/).map(s => s.trim()).find(Boolean);
    return first || cmd;
  } catch {
    return cmd;
  }
}

export function classifyYtDlpError(error, redactValues, retainedFiles = []) {
  if (error.errorType === 'TIMEOUT' || error.errorType === 'TOOL_MISSING' || error.errorType === 'INVALID_INPUT') {
    error.retainedFiles = retainedFiles;
    return error;
  }
  const combined = redactSecrets(`${error.stderr ?? ''}\n${error.stdout ?? ''}\n${error.message ?? ''}`, redactValues);
  const firstErrorLine =
    combined
      .split(/\r?\n/)
      .map(s => s.trim())
      .find(line => /^ERROR:/i.test(line))
      ?.replace(/^ERROR:\s*/i, '') ||
    combined.trim().slice(0, 400);

  if (AUTH_PATTERNS.some(re => re.test(combined))) {
    return appError('AUTH_REQUIRED', firstErrorLine, {
      exitCode: 1,
      nextAction:
        '请切换低风控代理（--proxy），或在无痕窗口登录小号导出 Netscape cookies 后关闭窗口并通过 --cookies-file 传入（注意 YouTube 存在 cookies 轮换与账号风控风险）',
      retainedFiles,
    });
  }
  if (FORMAT_PATTERNS.some(re => re.test(combined))) {
    return appError('FORMAT_UNAVAILABLE', firstErrorLine, {
      exitCode: 1,
      nextAction: '先运行 --probe <URL> 查看当前实际可用分辨率与编码，再调整 --min-height、--format 或认证状态',
      retainedFiles,
    });
  }
  return appError('DOWNLOAD_FAILED', firstErrorLine, {
    exitCode: 1,
    nextAction: '核对网络、代理或站点提取器报错，必要时重试或查看 references/troubleshooting.md',
    retainedFiles,
  });
}

function extractProxySecrets(proxy) {
  if (!proxy) return [];
  const secrets = [];
  try {
    const parsed = new URL(proxy);
    if (parsed.password) secrets.push(decodeURIComponent(parsed.password), parsed.password);
    if (parsed.username && parsed.password) {
      secrets.push(`${parsed.username}:${parsed.password}`);
    }
  } catch {}
  return secrets.filter(Boolean);
}

async function prepareTempCookies(cookiesFile) {
  if (!cookiesFile) return { path: null, cleanup: async () => {} };
  const source = resolve(cookiesFile);
  let info;
  try {
    info = await stat(source);
  } catch {
    throw appError('INVALID_INPUT', `cookies 文件不存在或不可读: ${source}`, {
      exitCode: 1,
      nextAction: '检查 --cookies-file 路径是否存在且可读',
    });
  }
  if (!info.isFile()) {
    throw appError('INVALID_INPUT', `cookies 路径不是普通文件: ${source}`, {
      exitCode: 1,
      nextAction: '请提供导出的 Netscape cookies.txt 文件路径',
    });
  }
  const dir = await mkdtemp(join(tmpdir(), 'download-video-cookies-'));
  try {
    if (process.platform !== 'win32') await chmod(dir, 0o700);
    const copyPath = join(dir, 'cookies.txt');
    await copyFile(source, copyPath);
    if (process.platform !== 'win32') await chmod(copyPath, 0o600);
    return {
      path: copyPath,
      cleanup: async () => {
        await rm(dir, { recursive: true, force: true }).catch(() => {});
      },
    };
  } catch (error) {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
    throw appError('INVALID_INPUT', `无法创建临时 cookies 副本: ${error.message}`, {
      exitCode: 1,
      nextAction: '检查系统临时目录写入权限',
    });
  }
}

function buildBaseYtDlpArgs({ ffmpegDir, proxy, tempCookiesPath, cookiesFromBrowser, items }) {
  const args = [
    '--ignore-config',
    '--no-js-runtimes',
    '--js-runtimes', `node:${process.execPath}`,
    '--socket-timeout', '30',
    '--retries', '3',
    '--fragment-retries', '3',
  ];
  if (items) {
    args.push('--yes-playlist', '--playlist-items', items);
  } else {
    args.push('--no-playlist');
  }
  if (ffmpegDir) args.push('--ffmpeg-location', resolve(ffmpegDir));
  if (proxy) args.push('--proxy', proxy);
  if (tempCookiesPath) args.push('--cookies', tempCookiesPath);
  else if (cookiesFromBrowser) args.push('--cookies-from-browser', cookiesFromBrowser);
  return args;
}

function buildFormatArgs({ audioOnly, format, minHeight, profile }) {
  const args = [];
  if (audioOnly) {
    args.push('-f', format ?? 'ba/b', '-x', '--audio-format', 'mp3');
    return args;
  }
  if (format) {
    args.push('-f', format);
  } else if (minHeight !== null) {
    args.push(
      '-f',
      `bv*[height>=${minHeight}][width>=?${minHeight}]+ba/b[height>=${minHeight}][width>=?${minHeight}]/bv*[height>=${minHeight}][width>=?${minHeight}]`,
    );
  } else {
    args.push('-f', 'bv*+ba/b');
  }

  if (profile === 'compat') {
    const targetRes = Math.max(1080, minHeight ?? 1080);
    args.push('-S', `vcodec:h264,res:${targetRes},acodec:aac`, '--merge-output-format', 'mp4');
  } else {
    args.push('--merge-output-format', 'mkv');
  }
  return args;
}

async function checkReceiptNotExists(receipt) {
  if (!receipt) return null;
  const abs = resolve(receipt);
  try {
    await access(abs);
    throw appError('INVALID_INPUT', '收据已存在，请使用新的收据路径', {
      exitCode: 1,
      nextAction: '更换 --receipt 为尚未存在的文件路径，或省略 --receipt 仅输出到 stdout',
    });
  } catch (error) {
    if (error.errorType) throw error;
    if (error.code !== 'ENOENT') {
      throw appError('INVALID_INPUT', `无法检查收据路径: ${error.message}`, { exitCode: 1 });
    }
  }
  return abs;
}

async function writeReceiptFile(receiptAbs, payload) {
  if (!receiptAbs) return;
  await mkdir(dirname(receiptAbs), { recursive: true });
  await writeFile(receiptAbs, JSON.stringify(payload, null, 2) + '\n', { flag: 'wx' });
}

async function snapshotDir(dir) {
  const map = new Map();
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return map;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    try {
      const s = await stat(full);
      if (s.isFile()) map.set(realpathSync(full), { size: s.size, mtimeMs: s.mtimeMs });
    } catch {}
  }
  return map;
}

async function collectNewFiles(dir, beforeMap) {
  const afterMap = await snapshotDir(dir);
  const created = [];
  for (const p of afterMap.keys()) {
    if (!beforeMap.has(p)) created.push(p);
  }
  return created;
}

export function assertInsideOutputDir(realOutput, candidatePath) {
  let realFile;
  try {
    realFile = realpathSync(resolve(candidatePath));
  } catch {
    throw appError('VERIFY_FAILED', `下载产物不存在或无法解析真实路径: ${candidatePath}`, {
      exitCode: 1,
      nextAction: '检查输出目录与下载器返回的文件路径',
    });
  }
  const rel = relative(realOutput, realFile);
  if (!rel || rel === '..' || rel.startsWith('..\\') || rel.startsWith('../') || isAbsolute(rel)) {
    throw appError('INVALID_INPUT', '下载器返回的文件路径超出输出目录边界', {
      exitCode: 1,
      nextAction: '检查输出目录中是否存在指向外部的联接或符号链接',
    });
  }
  return realFile;
}

async function runDoctor(options) {
  let config = {};
  if (!options.ffmpegDir || !options.ytDlp) {
    config = await loadTools();
  }
  const ffmpegDir = options.ffmpegDir ?? config.ffmpeg_dir;
  const ytCmd = options.ytDlp ?? config.yt_dlp ?? 'yt-dlp';
  const ffmpegCmd = resolveBinary(ffmpegDir, 'ffmpeg');
  const ffprobeCmd = resolveBinary(ffmpegDir, 'ffprobe');

  const nodeMajor = Number(process.versions.node.split('.')[0]);
  const tools = {
    node: {
      ok: true,
      version: process.versions.node,
      path: process.execPath,
      ejs_compatible: Number.isFinite(nodeMajor) && nodeMajor >= 20,
    },
    yt_dlp: { ok: false, version: null, path: null },
    ffmpeg: { ok: false, path: null },
    ffprobe: { ok: false, path: null },
  };
  const warnings = [];
  if (!tools.node.ejs_compatible) {
    warnings.push(`当前 Node 版本 ${process.versions.node} 低于 20，可能无法作为 yt-dlp EJS 运行时`);
  }

  const probeTool = async (cmd, args) => {
    try {
      const res = await runProcess(cmd, args, { timeoutMs: 10000 });
      const resolvedPath = await resolveExecutablePath(cmd);
      return { ok: true, stdout: res.stdout, path: resolvedPath };
    } catch (error) {
      return { ok: false, error: error.message, path: null };
    }
  };

  const [ytRes, ffmpegRes, ffprobeRes] = await Promise.all([
    probeTool(ytCmd, ['--version']),
    probeTool(ffmpegCmd, ['-version']),
    probeTool(ffprobeCmd, ['-version']),
  ]);

  if (ytRes.ok) {
    tools.yt_dlp = {
      ok: true,
      version: ytRes.stdout.trim().split(/\r?\n/)[0] || null,
      path: ytRes.path,
    };
  }
  if (ffmpegRes.ok) {
    tools.ffmpeg = { ok: true, path: ffmpegRes.path };
  }
  if (ffprobeRes.ok) {
    tools.ffprobe = { ok: true, path: ffprobeRes.path };
  }

  const missing = [];
  if (!tools.yt_dlp.ok) missing.push('yt-dlp');
  if (!tools.ffmpeg.ok) missing.push('ffmpeg');
  if (!tools.ffprobe.ok) missing.push('ffprobe');

  if (missing.length > 0) {
    const payload = {
      status: 'failed',
      error_type: 'TOOL_MISSING',
      error: `缺少或无法启动必需工具: ${missing.join(', ')}`,
      next_action: '请安装缺失工具或通过 --yt-dlp / --ffmpeg-dir / ~/.config/parking-agents/download-video.json 指定路径',
      tools,
      warnings,
      retained_files: [],
    };
    console.log(JSON.stringify(payload, null, 2));
    process.exitCode = 1;
    return payload;
  }

  const payload = { status: 'success', tools, warnings };
  console.log(JSON.stringify(payload, null, 2));
  return payload;
}

async function resolveRuntimeConfig(options) {
  const needsConfig =
    options.mode === 'verify'
      ? !options.ffmpegDir
      : true;
  const config = needsConfig ? await loadTools() : {};
  const ffmpegDir = options.ffmpegDir ?? config.ffmpeg_dir;
  const ytDlp = options.ytDlp ?? config.yt_dlp ?? 'yt-dlp';
  const proxy = options.proxy ?? config.proxy ?? null;

  let cookiesFile = null;
  let cookiesFromBrowser = null;
  if (options.cookiesFile) {
    cookiesFile = options.cookiesFile;
  } else if (options.cookiesFromBrowser) {
    cookiesFromBrowser = options.cookiesFromBrowser;
  } else if (config.cookies_file) {
    cookiesFile = config.cookies_file;
  } else if (config.cookies_from_browser) {
    cookiesFromBrowser = config.cookies_from_browser;
  }

  return { ffmpegDir, ytDlp, proxy, cookiesFile, cookiesFromBrowser };
}

async function runProbe(options, runtime) {
  const redactValues = extractProxySecrets(runtime.proxy);
  try {
    await runProcess(runtime.ytDlp, ['--version'], { timeoutMs: 10000, redactValues });
  } catch (error) {
    throw appError('TOOL_MISSING', `无法启动 yt-dlp: ${error.message}`, {
      exitCode: 1,
      nextAction: '安装 yt-dlp 或通过 --yt-dlp / 个人配置指定可执行文件',
    });
  }

  const cookies = await prepareTempCookies(runtime.cookiesFile);
  try {
    const args = [
      ...buildBaseYtDlpArgs({
        ffmpegDir: runtime.ffmpegDir,
        proxy: runtime.proxy,
        tempCookiesPath: cookies.path,
        cookiesFromBrowser: runtime.cookiesFromBrowser,
        items: options.items,
      }),
      '-J',
      '--no-download',
      '--',
      options.url,
    ];
    let res;
    try {
      res = await runProcess(runtime.ytDlp, args, {
        timeoutMs: options.timeoutSec * 1000,
        redactValues,
      });
    } catch (error) {
      throw classifyYtDlpError(error, redactValues);
    }

    let info;
    try {
      info = JSON.parse(res.stdout);
    } catch {
      throw appError('DOWNLOAD_FAILED', 'yt-dlp --probe 未返回合法 JSON', {
        exitCode: 1,
        nextAction: '检查链接是否为可解析的视频页面或直链',
      });
    }

    const entry = Array.isArray(info.entries) && info.entries.length > 0
      ? info.entries.find(Boolean) ?? info
      : info;
    const rawFormats = Array.isArray(entry.formats) ? entry.formats : [];
    const formats = rawFormats.map(f => ({
      format_id: f.format_id ?? null,
      height: typeof f.height === 'number' ? f.height : null,
      vcodec: f.vcodec && f.vcodec !== 'none' ? f.vcodec : null,
      acodec: f.acodec && f.acodec !== 'none' ? f.acodec : null,
      ext: f.ext ?? null,
    }));

    const payload = {
      status: 'success',
      title: entry.title ?? null,
      id: entry.id ?? null,
      duration_seconds: typeof entry.duration === 'number' ? entry.duration : null,
      formats,
      warnings: [],
    };
    console.log(JSON.stringify(payload, null, 2));
    return payload;
  } finally {
    await cookies.cleanup();
  }
}

async function runVerifyOnly(options, runtime) {
  const receiptAbs = await checkReceiptNotExists(options.receipt);
  const ffmpeg = resolveBinary(runtime.ffmpegDir, 'ffmpeg');
  const ffprobe = resolveBinary(runtime.ffmpegDir, 'ffprobe');

  try {
    await runProcess(ffprobe, ['-version'], { timeoutMs: 10000 });
    await runProcess(ffmpeg, ['-version'], { timeoutMs: 10000 });
  } catch (error) {
    throw appError('TOOL_MISSING', `无法启动 ffmpeg/ffprobe: ${error.message}`, {
      exitCode: 1,
      nextAction: '安装 FFmpeg 或通过 --ffmpeg-dir / 个人配置指定工具目录',
    });
  }

  const target = resolve(options.verifyOnly);
  try {
    const { asset, warnings } = await verifyMedia({
      filepath: target,
      ffmpeg,
      ffprobe,
      audioOnly: options.audioOnly,
      expectedDuration: null,
      profile: 'best',
      timeoutMs: options.timeoutSec * 1000,
      reused: false,
    });
    const payload = {
      status: 'success',
      assets: [asset],
      warnings,
      receipt_path: receiptAbs,
    };
    await writeReceiptFile(receiptAbs, payload);
    console.log(JSON.stringify(payload, null, 2));
    return payload;
  } catch (error) {
    error.retainedFiles = [target];
    throw error;
  }
}

function parseMetaLines(rawText) {
  const rows = [];
  for (const line of rawText.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    if (parts.length < 3) {
      throw appError('DOWNLOAD_FAILED', '下载器未返回完整的元数据行', { exitCode: 1 });
    }
    let filepath;
    let formatId;
    try {
      filepath = JSON.parse(parts[0]);
      formatId = JSON.parse(parts[2]);
    } catch {
      throw appError('DOWNLOAD_FAILED', '下载器返回的文件路径不是合法 JSON', { exitCode: 1 });
    }
    if (typeof filepath !== 'string' || !filepath) {
      throw appError('DOWNLOAD_FAILED', '下载器未返回有效文件路径', { exitCode: 1 });
    }
    const rawDuration = parts[1]?.trim();
    const parsedDuration = rawDuration && rawDuration !== 'NA' && rawDuration !== 'None'
      ? Number(rawDuration)
      : null;
    rows.push({
      filepath,
      expectedDuration: Number.isFinite(parsedDuration) && parsedDuration > 0 ? parsedDuration : null,
      formatId: typeof formatId === 'string' ? formatId : null,
    });
  }
  return rows;
}

async function runDownload(options, runtime) {
  const receiptAbs = await checkReceiptNotExists(options.receipt);
  const redactValues = extractProxySecrets(runtime.proxy);
  const ffmpeg = resolveBinary(runtime.ffmpegDir, 'ffmpeg');
  const ffprobe = resolveBinary(runtime.ffmpegDir, 'ffprobe');

  try {
    await runProcess(ffprobe, ['-version'], { timeoutMs: 10000 });
    await runProcess(ffmpeg, ['-version'], { timeoutMs: 10000 });
    await runProcess(runtime.ytDlp, ['--version'], { timeoutMs: 10000, redactValues });
  } catch (error) {
    throw appError('TOOL_MISSING', `无法启动必需工具: ${error.message}`, {
      exitCode: 1,
      nextAction: '安装 yt-dlp 与 FFmpeg，或通过 CLI 参数 / 个人配置指定路径',
    });
  }

  const outputAbs = resolve(options.outputDir);
  await mkdir(outputAbs, { recursive: true });
  const realOutput = realpathSync(outputAbs);
  const beforeFiles = await snapshotDir(realOutput);

  const cookies = await prepareTempCookies(runtime.cookiesFile);
  const metaDir = await mkdtemp(join(tmpdir(), 'download-video-meta-'));
  const metaFile = join(metaDir, 'after_move.tsv');
  const audioTempDir = options.audioOnly ? join(metaDir, 'audio-stage') : null;
  if (audioTempDir) await mkdir(audioTempDir, { recursive: true });

  try {
    const baseArgs = buildBaseYtDlpArgs({
      ffmpegDir: runtime.ffmpegDir,
      proxy: runtime.proxy,
      tempCookiesPath: cookies.path,
      cookiesFromBrowser: runtime.cookiesFromBrowser,
      items: options.items,
    });
    const formatArgs = buildFormatArgs({
      audioOnly: options.audioOnly,
      format: options.format,
      minHeight: options.minHeight,
      profile: options.profile,
    });

    const args = [
      ...baseArgs,
      ...formatArgs,
      '--no-overwrites',
      '--windows-filenames',
      '--abort-on-unavailable-fragments',
      '-N', String(options.concurrency),
      '--progress',
      '--newline',
      '-P', audioTempDir ?? realOutput,
      '-o', '%(title).120B [%(id)s] [%(format_id)s].%(ext)s',
      '--print-to-file', 'after_move:%(filepath)j\t%(duration)s\t%(format_id)j', metaFile,
      '--',
      options.url,
    ];

    let dlResult;
    try {
      dlResult = await runProcess(runtime.ytDlp, args, {
        timeoutMs: options.timeoutSec * 1000,
        idleTimeoutMs: options.idleTimeoutSec * 1000,
        idleOnlyDuringDownload: true,
        forwardProgress: true,
        redactValues,
      });
    } catch (error) {
      const created = await collectNewFiles(realOutput, beforeFiles);
      throw classifyYtDlpError(error, redactValues, created);
    }

    let rawMeta = '';
    try {
      rawMeta = await readFile(metaFile, 'utf8');
    } catch {
      const created = await collectNewFiles(realOutput, beforeFiles);
      throw appError('DOWNLOAD_FAILED', '下载器未输出最终产物元数据', {
        exitCode: 1,
        nextAction: '检查链接是否包含可下载媒体流',
        retainedFiles: created,
      });
    }

    const rows = parseMetaLines(rawMeta);
    if (rows.length === 0) {
      const created = await collectNewFiles(realOutput, beforeFiles);
      throw appError('DOWNLOAD_FAILED', '未下载到任何媒体文件', {
        exitCode: 1,
        nextAction: '检查链接及 --items 范围是否有效',
        retainedFiles: created,
      });
    }
    if (!options.items && rows.length !== 1) {
      const created = await collectNewFiles(realOutput, beforeFiles);
      throw appError('DOWNLOAD_FAILED', `单视频模式预期 1 个产物，实际得到 ${rows.length} 个`, {
        exitCode: 1,
        nextAction: '如需下载多条分 P，请显式传入 --items',
        retainedFiles: created,
      });
    }

    const assets = [];
    const warnings = [];
    const verifiedPaths = [];

    for (const row of rows) {
      let targetPath = row.filepath;
      if (audioTempDir) {
        const stagedReal = assertInsideOutputDir(realpathSync(audioTempDir), row.filepath);
        const destCandidate = join(realOutput, basename(stagedReal));
        if (!existsSync(destCandidate)) {
          await copyFile(stagedReal, destCandidate, constants.COPYFILE_EXCL);
        }
        targetPath = destCandidate;
      }
      const realFile = assertInsideOutputDir(realOutput, targetPath);
      verifiedPaths.push(realFile);
      const prev = beforeFiles.get(realFile);
      const curr = await stat(realFile);
      const reused = Boolean(
        prev && prev.size === curr.size && Math.abs(prev.mtimeMs - curr.mtimeMs) < 1,
      );
      try {
        const result = await verifyMedia({
          filepath: realFile,
          ffmpeg,
          ffprobe,
          audioOnly: options.audioOnly,
          expectedDuration: row.expectedDuration,
          profile: options.profile,
          timeoutMs: options.timeoutSec * 1000,
          reused,
        });
        assets.push(result.asset);
        warnings.push(...result.warnings);
      } catch (error) {
        const created = await collectNewFiles(realOutput, beforeFiles);
        const retained = [...new Set([...created, ...(reused ? [] : [realFile])])];
        error.retainedFiles = retained;
        throw error;
      }
    }

    if (options.subs) {
      const beforeSubs = await snapshotDir(realOutput);
      const subArgs = [
        ...baseArgs,
        ...formatArgs,
        '--skip-download',
        '--write-subs',
        '--write-auto-subs',
        '--sub-langs', options.subs,
        '--no-overwrites',
        '--windows-filenames',
        '-P', realOutput,
        '-o', '%(title).120B [%(id)s] [%(format_id)s].%(ext)s',
        '--',
        options.url,
      ];
      try {
        const subRes = await runProcess(runtime.ytDlp, subArgs, {
          timeoutMs: Math.min(options.timeoutSec * 1000, 180 * 1000),
          idleTimeoutMs: options.idleTimeoutSec * 1000,
          idleOnlyDuringDownload: true,
          forwardProgress: true,
          redactValues,
        });
        const newSubFiles = await collectNewFiles(realOutput, beforeSubs);
        const combinedSubOut = `${subRes.stdout}\n${subRes.stderr}`;
        if (newSubFiles.length === 0 && /no subtitles/i.test(combinedSubOut)) {
          warnings.push(`字幕 ${options.subs} 不可用，已保留主视频`);
        } else if (newSubFiles.length === 0 && !/already been downloaded/i.test(combinedSubOut)) {
          warnings.push(`字幕 ${options.subs} 未产生新文件，已保留主视频`);
        }
      } catch {
        warnings.push(`字幕 ${options.subs} 下载失败，已保留主视频`);
      }
    }

    const payload = {
      status: 'success',
      assets,
      warnings,
      receipt_path: receiptAbs,
    };
    await writeReceiptFile(receiptAbs, payload);
    console.log(JSON.stringify(payload, null, 2));
    return payload;
  } finally {
    await cookies.cleanup();
    await rm(metaDir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseCli(argv);
  if (options.mode === 'help') {
    console.log(HELP);
    return;
  }
  if (options.mode === 'doctor') {
    return await runDoctor(options);
  }
  const runtime = await resolveRuntimeConfig(options);
  if (options.mode === 'probe') {
    return await runProbe(options, runtime);
  }
  if (options.mode === 'verify') {
    return await runVerifyOnly(options, runtime);
  }
  return await runDownload(options, runtime);
}

const realPath = p => { try { return realpathSync(p); } catch { return resolve(p); } };
if (process.argv[1] && realPath(process.argv[1]) === realPath(fileURLToPath(import.meta.url))) {
  main().catch(error => {
    const errorType = error.errorType ?? 'DOWNLOAD_FAILED';
    const payload = {
      status: 'failed',
      error_type: errorType,
      error: redactSecrets(error.message ?? String(error)),
      next_action: error.nextAction || '检查错误信息并参考 references/troubleshooting.md 处理',
      retained_files: Array.isArray(error.retainedFiles) ? error.retainedFiles : [],
    };
    console.log(JSON.stringify(payload, null, 2));
    process.exitCode = error.exitCode ?? 1;
  });
}
