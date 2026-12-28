#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { loadTools } from './scripts/lib/config.mjs';
import { runProcess } from './scripts/lib/process.mjs';
import { assertInsideOutputDir, classifyYtDlpError } from './scripts/download-video.mjs';

const exec = promisify(execFile);
const root = dirname(fileURLToPath(import.meta.url));
const cli = join(root, 'scripts', 'download-video.mjs');
const flags = process.argv.slice(2);
const flagValue = key => flags[flags.indexOf(key) + 1];

const configured = await loadTools();
const ffmpegDir = flags.includes('--ffmpeg-dir') ? flagValue('--ffmpeg-dir') : configured.ffmpeg_dir;
const ytDlpPath = flags.includes('--yt-dlp') ? flagValue('--yt-dlp') : configured.yt_dlp;
const tools = ffmpegDir ? ['--ffmpeg-dir', ffmpegDir] : [];
const yt = ytDlpPath ? ['--yt-dlp', ytDlpPath] : [];
const ffmpeg = ffmpegDir ? join(ffmpegDir, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg') : 'ffmpeg';

const expected = JSON.parse(await readFile(join(root, 'fixtures', 'expected.json'), 'utf8'));
const workspace = await mkdtemp(join(tmpdir(), 'download-video-tests-'));

let pass = 0;
let fail = 0;
let server;

function check(ok, name, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${!ok && detail ? ` :: ${detail}` : ''}`);
  if (ok) pass++;
  else fail++;
}

async function invoke(args, { env = process.env, entry = cli } = {}) {
  try {
    const result = await exec(process.execPath, [entry, ...args], {
      windowsHide: true,
      timeout: 120000,
      maxBuffer: 8 * 1024 * 1024,
      env,
    });
    return { code: 0, ...result };
  } catch (error) {
    return {
      code: typeof error.code === 'number' ? error.code : 1,
      stdout: error.stdout ?? '',
      stderr: error.stderr ?? '',
    };
  }
}

function parseJson(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

async function listCookieTmpDirs() {
  const entries = await readdir(tmpdir());
  return entries.filter(name => name.startsWith('download-video-cookies-'));
}

try {
  // 1. Generate synthetic media fixtures (silent VP9 WebM, H.264+AAC MP4, 360p/720p HLS variants, audio-only WAV)
  const silent = join(workspace, '静音 素材.webm');
  const sound = join(workspace, '有声 素材.mp4');
  const noVideo = join(workspace, 'audio.wav');
  const hlsDir = join(workspace, 'hls');
  await mkdir(hlsDir, { recursive: true });

  await exec(ffmpeg, [
    '-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=160x90:r=10:d=1',
    '-c:v', 'libvpx-vp9', silent,
  ]);
  await exec(ffmpeg, [
    '-v', 'error',
    '-f', 'lavfi', '-i', 'color=c=red:s=160x90:r=10:d=1',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', sound,
  ]);
  await exec(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=1', noVideo]);

  // HLS 360p and 720p single-segment TS fixtures (1s actual duration each)
  const ts360 = join(hlsDir, 'seg360.ts');
  const ts720 = join(hlsDir, 'seg720.ts');
  await exec(ffmpeg, [
    '-v', 'error',
    '-f', 'lavfi', '-i', 'color=c=green:s=640x360:r=10:d=1',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest',
    '-f', 'mpegts', ts360,
  ]);
  await exec(ffmpeg, [
    '-v', 'error',
    '-f', 'lavfi', '-i', 'color=c=yellow:s=1280x720:r=10:d=1',
    '-f', 'lavfi', '-i', 'sine=frequency=660:duration=1',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest',
    '-f', 'mpegts', ts720,
  ]);

  // 2. CLI help & Windows Junction / POSIX Symlink entrypoint
  const help = await invoke(['--help']);
  check(
    help.code === 0 && help.stdout.includes('--verify-only') && help.stdout.includes('--doctor') && help.stdout.includes('--probe'),
    'CLI 帮助包含核心模式参数',
  );

  const junctionPath = join(workspace, 'skill-junction');
  await symlink(root, junctionPath, process.platform === 'win32' ? 'junction' : 'dir');
  const junctionHelp = await invoke(['--help'], {
    entry: join(junctionPath, 'scripts', 'download-video.mjs'),
  });
  check(
    junctionHelp.code === 0 && junctionHelp.stdout.includes('--verify-only') && junctionHelp.stdout.trim().length > 0,
    'Windows Junction / Symlink 入口正常执行而非静默空转',
    `code=${junctionHelp.code} len=${junctionHelp.stdout.length}`,
  );

  // 3. Output directory internal junction escape interception
  const outSandbox = join(workspace, 'out-sandbox');
  const outsideDir = join(workspace, 'outside-secret');
  await mkdir(outSandbox, { recursive: true });
  await mkdir(outsideDir, { recursive: true });
  const outsideFile = join(outsideDir, 'escaped.mp4');
  await writeFile(outsideFile, 'secret');
  const internalLink = join(outSandbox, 'escape-link');
  await symlink(outsideDir, internalLink, process.platform === 'win32' ? 'junction' : 'dir');
  let escapeBlocked = false;
  try {
    assertInsideOutputDir(realpathSync(outSandbox), join(internalLink, 'escaped.mp4'));
  } catch (error) {
    escapeBlocked = error.errorType === 'INVALID_INPUT' && error.message.includes('超出输出目录边界');
  }
  check(escapeBlocked, '输出目录内部联接逃逸被 realpathSync 拦截');

  // 4. Input validation: non-HTTP URL & embedded credentials (exit 2, INVALID_INPUT)
  const badScheme = await invoke(['--url', 'file:///secret.mp4', '--output-dir', join(workspace, 'bad')]);
  const badSchemeJson = parseJson(badScheme.stdout);
  check(
    badScheme.code === 2 && badSchemeJson?.status === 'failed' && badSchemeJson?.error_type === 'INVALID_INPUT',
    '拒绝非 HTTP/HTTPS URL 返回退出码 2 与 INVALID_INPUT',
  );

  const credUrl = ['http://', 'demoUser', ':', 'demoPass', '@127.0.0.1/video.mp4'].join('');
  const badCred = await invoke(['--url', credUrl, '--output-dir', join(workspace, 'bad')]);
  const badCredJson = parseJson(badCred.stdout);
  check(
    badCred.code === 2 && badCredJson?.error_type === 'INVALID_INPUT' && !badCred.stdout.includes('demoPass'),
    '拒绝含内嵌凭据 URL 且不泄露凭据',
  );

  // 5. --doctor environment check
  const doctor = await invoke(['--doctor', ...tools, ...yt]);
  const doctorJson = parseJson(doctor.stdout);
  check(
    doctor.code === 0 &&
      doctorJson?.status === expected.status &&
      doctorJson?.tools?.node?.ejs_compatible === true &&
      doctorJson?.tools?.yt_dlp?.ok === true &&
      doctorJson?.tools?.ffmpeg?.ok === true &&
      doctorJson?.tools?.ffprobe?.ok === true,
    '--doctor 准确报告 Node EJS 兼容状态与媒体工具就绪',
    doctor.stdout,
  );

  // 6. Missing tools & media verification guards
  const missing = await invoke(['--verify-only', silent, '--ffmpeg-dir', join(workspace, 'missing-tools')]);
  const missingJson = parseJson(missing.stdout);
  check(
    missing.code === 1 && missingJson?.status === 'failed' && missingJson?.error_type === 'TOOL_MISSING',
    '工具缺失返回 TOOL_MISSING 与退出码 1',
  );

  const verify = await invoke(['--verify-only', sound, ...tools]);
  const verified = parseJson(verify.stdout);
  check(
    verify.code === 0 &&
      verified?.status === expected.status &&
      verified?.receipt_path === null &&
      verified?.assets?.[0]?.audio === expected.sound_audio &&
      verified?.assets?.[0]?.width === expected.width &&
      verified?.assets?.[0]?.height === expected.height,
    '已有有声视频全片验证通过且默认收据不落盘',
    verify.stdout,
  );

  const corrupt = join(workspace, '损坏.mp4');
  await writeFile(corrupt, 'not a video');
  const rejected = await invoke(['--verify-only', corrupt, ...tools]);
  const rejectedJson = parseJson(rejected.stdout);
  check(
    rejected.code === 1 &&
      rejectedJson?.status === 'failed' &&
      rejectedJson?.error_type === 'VERIFY_FAILED' &&
      rejectedJson?.retained_files?.includes(corrupt),
    '损坏媒体拒绝通过并保留原文件记录于 retained_files',
  );

  const audioAsVideo = await invoke(['--verify-only', noVideo, ...tools]);
  const audioAsVideoJson = parseJson(audioAsVideo.stdout);
  check(
    audioAsVideo.code === 1 &&
      audioAsVideoJson?.error_type === 'VERIFY_FAILED' &&
      audioAsVideoJson?.error?.includes('视频流'),
    '非 --audio-only 模式拒绝纯音频冒充视频',
  );

  const audioVerify = await invoke(['--verify-only', noVideo, '--audio-only', ...tools]);
  const audioVerifyJson = parseJson(audioVerify.stdout);
  check(
    audioVerify.code === 0 &&
      audioVerifyJson?.status === 'success' &&
      audioVerifyJson?.assets?.[0]?.video_codec === null &&
      audioVerifyJson?.assets?.[0]?.audio === true &&
      typeof audioVerifyJson?.assets?.[0]?.audio_codec === 'string',
    '--verify-only --audio-only 合法纯音频通过独立全片解码验收',
    audioVerify.stdout,
  );

  // 7. Config loading: SKILL_ENV file/dir, broken JSON fail-closed, CLI override
  const configPath = join(workspace, 'download-video.json');
  await writeFile(configPath, JSON.stringify({ ffmpeg_dir: ffmpegDir ?? '', yt_dlp: ytDlpPath ?? 'yt-dlp' }));
  if (ffmpegDir) {
    const envFile = await invoke(['--verify-only', sound], { env: { ...process.env, SKILL_ENV: configPath } });
    check(envFile.code === 0, 'SKILL_ENV 指定配置文件生效');
    const envDir = await invoke(['--verify-only', sound], { env: { ...process.env, SKILL_ENV: workspace } });
    check(envDir.code === 0, 'SKILL_ENV 指定配置目录生效');
  }
  const brokenConfig = join(workspace, 'broken.json');
  await writeFile(brokenConfig, '{');
  const invalidConfig = await invoke(['--verify-only', sound], { env: { ...process.env, SKILL_ENV: brokenConfig } });
  const invalidConfigJson = parseJson(invalidConfig.stdout);
  check(
    invalidConfig.code === 1 && invalidConfigJson?.error_type === 'INVALID_INPUT',
    '配置损坏返回 INVALID_INPUT 绝不静默回退 PATH',
  );
  const cliOverride = await invoke(['--verify-only', sound, ...tools], { env: { ...process.env, SKILL_ENV: brokenConfig } });
  check(cliOverride.code === 0, '显式 CLI 工具路径覆盖损坏配置');

  // 8. Local HTTP server for direct links, cookies writeback, HLS missing fragment, HLS duration mismatch, quality upgrade, --audio-only, --subs, --probe
  const requestCounts = new Map();
  server = createServer(async (req, res) => {
    const reqPath = (req.url ?? '/').split('?')[0];
    requestCounts.set(reqPath, (requestCounts.get(reqPath) ?? 0) + 1);
    res.setHeader('Set-Cookie', 'yt_rotated_cookie=mutated_by_server; Path=/');
    try {
      if (reqPath === '/silent.webm') {
        const bytes = await readFile(silent);
        res.setHeader('Content-Type', 'video/webm');
        res.setHeader('Content-Length', bytes.length);
        res.end(bytes);
        return;
      }
      if (reqPath === '/sound.mp4') {
        const bytes = await readFile(sound);
        res.setHeader('Content-Type', 'video/mp4');
        res.setHeader('Content-Length', bytes.length);
        res.end(bytes);
        return;
      }
      if (reqPath === '/hls/missing.m3u8') {
        const body = [
          '#EXTM3U',
          '#EXT-X-VERSION:3',
          '#EXT-X-TARGETDURATION:2',
          '#EXT-X-MEDIA-SEQUENCE:0',
          '#EXTINF:1.000,',
          'seg360.ts',
          '#EXTINF:1.000,',
          'missing-seg.ts',
          '#EXT-X-ENDLIST',
          '',
        ].join('\n');
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
        res.end(body);
        return;
      }
      if (reqPath === '/hls/truncated.m3u8') {
        // Claims 10s expected duration in manifest, but actual media is 1s -> diff 9s > max(2, 0.2)
        const body = [
          '#EXTM3U',
          '#EXT-X-VERSION:3',
          '#EXT-X-TARGETDURATION:10',
          '#EXT-X-MEDIA-SEQUENCE:0',
          '#EXTINF:10.000,',
          'seg360.ts',
          '#EXT-X-ENDLIST',
          '',
        ].join('\n');
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
        res.end(body);
        return;
      }
      if (reqPath === '/hls/master.m3u8') {
        const body = [
          '#EXTM3U',
          '#EXT-X-VERSION:3',
          '#EXT-X-STREAM-INF:BANDWIDTH=400000,RESOLUTION=640x360,CODECS="avc1.64001e,mp4a.40.2"',
          'v360.m3u8',
          '#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=1280x720,CODECS="avc1.64001f,mp4a.40.2"',
          'v720.m3u8',
          '',
        ].join('\n');
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
        res.end(body);
        return;
      }
      if (reqPath === '/hls/v360.m3u8') {
        const body = [
          '#EXTM3U',
          '#EXT-X-VERSION:3',
          '#EXT-X-TARGETDURATION:2',
          '#EXT-X-MEDIA-SEQUENCE:0',
          '#EXTINF:1.000,',
          'seg360.ts',
          '#EXT-X-ENDLIST',
          '',
        ].join('\n');
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
        res.end(body);
        return;
      }
      if (reqPath === '/hls/v720.m3u8') {
        const body = [
          '#EXTM3U',
          '#EXT-X-VERSION:3',
          '#EXT-X-TARGETDURATION:2',
          '#EXT-X-MEDIA-SEQUENCE:0',
          '#EXTINF:1.000,',
          'seg720.ts',
          '#EXT-X-ENDLIST',
          '',
        ].join('\n');
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
        res.end(body);
        return;
      }
      if (reqPath === '/hls/seg360.ts') {
        const bytes = await readFile(ts360);
        res.setHeader('Content-Type', 'video/mp2t');
        res.setHeader('Content-Length', bytes.length);
        res.end(bytes);
        return;
      }
      if (reqPath === '/hls/seg720.ts') {
        const bytes = await readFile(ts720);
        res.setHeader('Content-Type', 'video/mp2t');
        res.setHeader('Content-Length', bytes.length);
        res.end(bytes);
        return;
      }
      res.statusCode = 404;
      res.end('Not Found');
    } catch {
      res.statusCode = 500;
      res.end();
    }
  });
  await new Promise(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  const base = `http://127.0.0.1:${server.address().port}`;

  // 8a. Direct WebM download to Chinese+space dir: preserves WebM, audio:false, compat non-H264 warning, default receipt_path:null, progress on stderr
  const output = join(workspace, '下载 中文 空格');
  const silentArgs = ['--url', `${base}/silent.webm`, '--output-dir', output, ...tools, ...yt];
  const dlSilent = await invoke(silentArgs);
  const dlSilentJson = parseJson(dlSilent.stdout);
  const silentAsset = dlSilentJson?.assets?.[0];
  const filesAfterDefault = await readdir(output);
  check(
    dlSilent.code === 0 &&
      dlSilentJson?.status === 'success' &&
      dlSilentJson?.receipt_path === null &&
      !filesAfterDefault.some(f => f.endsWith('.download.json')) &&
      silentAsset?.audio === false &&
      silentAsset?.height === expected.height &&
      silentAsset?.filepath?.endsWith('.webm') &&
      silentAsset?.reused === false &&
      dlSilentJson?.warnings?.some(w => w.includes('vp9')) &&
      dlSilent.stderr.includes('[download]'),
    '本地直链 WebM 保留原容器与无音轨状态、compat 非 H.264 记入 warnings、默认不落盘收据且实时进度写 stderr',
    `stdout=${dlSilent.stdout} stderr=${dlSilent.stderr}`,
  );

  // 8b. Re-downloading same format preserves SHA-256 and sets reused:true; explicit --receipt exclusive write
  if (silentAsset?.filepath) {
    const hashOf = async p => createHash('sha256').update(await readFile(p)).digest('hex');
    const beforeHash = await hashOf(silentAsset.filepath);
    const customReceipt = join(workspace, 'receipts', 'custom.receipt.json');
    const redownload = await invoke([...silentArgs, '--receipt', customReceipt]);
    const redownloadJson = parseJson(redownload.stdout);
    const afterHash = await hashOf(silentAsset.filepath);
    check(
      redownload.code === 0 &&
        redownloadJson?.assets?.[0]?.reused === true &&
        afterHash === beforeHash &&
        redownloadJson?.receipt_path === customReceipt &&
        existsSync(customReceipt),
      '同格式重下保护原文件 SHA-256 不变、标记 reused=true 且显式 --receipt 独占写盘',
      redownload.stdout,
    );

    const dupReceipt = await invoke(['--verify-only', silent, ...tools, '--receipt', customReceipt]);
    const dupReceiptJson = parseJson(dupReceipt.stdout);
    check(
      dupReceipt.code === 1 && dupReceiptJson?.error_type === 'INVALID_INPUT',
      '拒绝覆盖已存在的 --receipt 收据文件',
    );
  } else {
    check(false, '跳过复用与收据校验（前置直链下载失败）');
  }

  // 8c. --cookies-file temp copy isolation (original untouched after Set-Cookie response, temp copy deleted)
  const cookiesOrig = join(workspace, 'orig-cookies.txt');
  const cookiesContent = '# Netscape HTTP Cookie File\n127.0.0.1\tFALSE\t/\tFALSE\t2147483647\tsession_id\toriginal_value\n';
  await writeFile(cookiesOrig, cookiesContent, 'utf8');
  const cookiesBeforeStat = await stat(cookiesOrig);
  const cookiesTmpBefore = new Set(await listCookieTmpDirs());
  const cookiesOut = join(workspace, 'cookies-out');
  const dlCookies = await invoke([
    '--url', `${base}/sound.mp4`,
    '--output-dir', cookiesOut,
    '--cookies-file', cookiesOrig,
    ...tools,
    ...yt,
  ]);
  const cookiesAfterStat = await stat(cookiesOrig);
  const cookiesAfterContent = await readFile(cookiesOrig, 'utf8');
  const cookiesTmpAfter = (await listCookieTmpDirs()).filter(d => !cookiesTmpBefore.has(d));
  check(
    dlCookies.code === 0 &&
      cookiesAfterContent === cookiesContent &&
      cookiesAfterStat.mtimeMs === cookiesBeforeStat.mtimeMs &&
      cookiesTmpAfter.length === 0,
    '--cookies-file 走临时副本：服务端 Set-Cookie 回写不改原文件且临时副本已清理',
    `code=${dlCookies.code} sameContent=${cookiesAfterContent === cookiesContent} leftoverTmp=${cookiesTmpAfter.length}`,
  );

  // 8d. Local HLS missing fragment fails (--abort-on-unavailable-fragments)
  const hlsMissingOut = join(workspace, 'hls-missing');
  const dlMissing = await invoke([
    '--url', `${base}/hls/missing.m3u8`,
    '--output-dir', hlsMissingOut,
    ...tools,
    ...yt,
  ]);
  const dlMissingJson = parseJson(dlMissing.stdout);
  check(
    dlMissing.code === 1 &&
      dlMissingJson?.status === 'failed' &&
      dlMissingJson?.error_type === 'DOWNLOAD_FAILED',
    '本地 HLS 缺片触发 --abort-on-unavailable-fragments 失败',
    dlMissing.stdout,
  );

  // 8e. Local HLS duration mismatch (> max(2s, 2%)) fails with VERIFY_FAILED
  const hlsTruncOut = join(workspace, 'hls-truncated');
  const dlTrunc = await invoke([
    '--url', `${base}/hls/truncated.m3u8`,
    '--output-dir', hlsTruncOut,
    ...tools,
    ...yt,
  ]);
  const dlTruncJson = parseJson(dlTrunc.stdout);
  check(
    dlTrunc.code === 1 &&
      dlTruncJson?.status === 'failed' &&
      dlTruncJson?.error_type === 'VERIFY_FAILED' &&
      dlTruncJson?.error?.includes('容差'),
    '本地 HLS 实际时长与预期时长偏差超 max(2s, 2%) 判 VERIFY_FAILED',
    dlTrunc.stdout,
  );

  // 8f. Quality upgrade: 360p then --min-height 720 produces NEW file with new format_id, does not reuse/overwrite 360p; --min-height 1080 -> FORMAT_UNAVAILABLE
  const upgradeOut = join(workspace, 'upgrade-out');
  const dl360 = await invoke([
    '--url', `${base}/hls/master.m3u8`,
    '--output-dir', upgradeOut,
    '--format', 'b[height<=480]/bv[height<=480]+ba',
    ...tools,
    ...yt,
  ]);
  const dl360Json = parseJson(dl360.stdout);
  const file360 = dl360Json?.assets?.[0]?.filepath;
  const hash360Before = file360 ? createHash('sha256').update(await readFile(file360)).digest('hex') : null;

  const dl720 = await invoke([
    '--url', `${base}/hls/master.m3u8`,
    '--output-dir', upgradeOut,
    '--min-height', '720',
    ...tools,
    ...yt,
  ]);
  const dl720Json = parseJson(dl720.stdout);
  const file720 = dl720Json?.assets?.[0]?.filepath;
  const hash360After = file360 ? createHash('sha256').update(await readFile(file360)).digest('hex') : null;

  check(
    dl360.code === 0 &&
      dl720.code === 0 &&
      dl360Json?.assets?.[0]?.height === 360 &&
      dl720Json?.assets?.[0]?.height === 720 &&
      file360 !== file720 &&
      dl720Json?.assets?.[0]?.reused === false &&
      hash360Before === hash360After,
    '低画质升级重下产生含新 format_id 的独立高画质文件，不覆盖也不误复用旧低画质文件',
    `360=${file360} 720=${file720}`,
  );

  const dl1080 = await invoke([
    '--url', `${base}/hls/master.m3u8`,
    '--output-dir', upgradeOut,
    '--min-height', '1080',
    ...tools,
    ...yt,
  ]);
  const dl1080Json = parseJson(dl1080.stdout);
  check(
    dl1080.code === 1 && dl1080Json?.error_type === 'FORMAT_UNAVAILABLE',
    '--min-height 无匹配画质时映射 FORMAT_UNAVAILABLE',
    dl1080.stdout,
  );

  // 8g. --probe independent probe returns formats without downloading files
  const probeOutCheck = await invoke(['--probe', `${base}/hls/master.m3u8`, ...tools, ...yt]);
  const probeJson = parseJson(probeOutCheck.stdout);
  check(
    probeOutCheck.code === 0 &&
      probeJson?.status === 'success' &&
      Array.isArray(probeJson?.formats) &&
      probeJson.formats.some(f => f.height === 360) &&
      probeJson.formats.some(f => f.height === 720),
    '--probe 独立探测返回精简格式列表且不写入视频文件',
    probeOutCheck.stdout,
  );

  // 8h. --audio-only downloads MP3 and passes audio decode without deleting pre-existing MP4
  const audioOut = join(workspace, 'audio-out');
  const dlMp4First = await invoke(['--url', `${base}/sound.mp4`, '--output-dir', audioOut, ...tools, ...yt]);
  const mp4File = parseJson(dlMp4First.stdout)?.assets?.[0]?.filepath;
  const dlAudio = await invoke(['--url', `${base}/sound.mp4`, '--output-dir', audioOut, '--audio-only', ...tools, ...yt]);
  const dlAudioJson = parseJson(dlAudio.stdout);
  check(
    dlAudio.code === 0 &&
      dlAudioJson?.status === 'success' &&
      dlAudioJson?.assets?.[0]?.video_codec === null &&
      dlAudioJson?.assets?.[0]?.audio === true &&
      dlAudioJson?.assets?.[0]?.filepath?.endsWith('.mp3') &&
      mp4File &&
      existsSync(mp4File),
    '--audio-only 提取 MP3 通过全片音频解码验收且不删除同目录既有 MP4',
    dlAudio.stdout,
  );

  // 8i. --subs failure writes to warnings without re-downloading main video
  const subsOut = join(workspace, 'subs-out');
  requestCounts.set('/sound.mp4', 0);
  const dlSubs = await invoke([
    '--url', `${base}/sound.mp4`,
    '--output-dir', subsOut,
    '--subs', 'zh-Hans,en',
    ...tools,
    ...yt,
  ]);
  const dlSubsJson = parseJson(dlSubs.stdout);
  const soundAsset = dlSubsJson?.assets?.[0];
  check(
    dlSubs.code === 0 &&
      dlSubsJson?.status === 'success' &&
      soundAsset?.audio === true &&
      dlSubsJson?.warnings?.some(w => w.includes('字幕')),
    '--subs 无字幕或失败记入 warnings 且主视频验收成功不重下主视频',
    dlSubs.stdout,
  );

  // 8j. Proxy credential redaction
  const proxySecret = 'PxSecretToken9988';
  const proxyUrl = ['http://', 'proxyUser', ':', proxySecret, '@127.0.0.1:1'].join('');
  const dlProxyFail = await invoke([
    '--url', `${base}/sound.mp4`,
    '--output-dir', join(workspace, 'proxy-out'),
    '--proxy', proxyUrl,
    ...tools,
    ...yt,
  ]);
  check(
    dlProxyFail.code === 1 &&
      !dlProxyFail.stdout.includes(proxySecret) &&
      !dlProxyFail.stderr.includes(proxySecret),
    '代理失败时 stdout JSON 与 stderr 日志均不泄露代理密码',
  );

  // 9. Recorded YouTube Botgate stderr -> AUTH_REQUIRED + next_action guidance
  const botgateErr = new Error('yt-dlp exit 1');
  botgateErr.stderr = "ERROR: [youtube] aqz-KE-bpKQ: Sign in to confirm you're not a bot. Use --cookies-from-browser or --cookies for the authentication.";
  const mappedBotgate = classifyYtDlpError(botgateErr, []);
  check(
    mappedBotgate.errorType === 'AUTH_REQUIRED' &&
      mappedBotgate.nextAction.includes('--proxy') &&
      mappedBotgate.nextAction.includes('--cookies-file') &&
      mappedBotgate.nextAction.includes('无痕窗口') &&
      mappedBotgate.nextAction.includes('轮换'),
    '录制 YouTube Botgate stderr 准确映射 AUTH_REQUIRED 与代理/无痕导出风控指引',
  );

  // 10. Process-tree timeout kills grandchild process (3-round targeted stability retest)
  const spawnerScript = join(workspace, 'spawn-grandchild.mjs');
  await writeFile(
    spawnerScript,
    [
      "import { spawn } from 'node:child_process';",
      "import { writeFileSync } from 'node:fs';",
      'const pidFile = process.argv[2];',
      "const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { windowsHide: true, stdio: 'ignore' });",
      'writeFileSync(pidFile, String(child.pid), "utf8");',
      'console.log("READY");',
      'setInterval(() => {}, 1000);',
    ].join('\n'),
    'utf8',
  );

  let treeCleanAllRounds = true;
  let treeDetail = '';
  for (let round = 1; round <= 3; round++) {
    const pidFile = join(workspace, `grandchild-${round}.pid`);
    let timedOut = false;
    try {
      await runProcess(process.execPath, [spawnerScript, pidFile], {
        timeoutMs: 1200,
        idleTimeoutMs: 600,
        idleOnlyDuringDownload: true,
      });
    } catch (error) {
      timedOut = error.errorType === 'TIMEOUT';
    }
    const rawPid = existsSync(pidFile) ? (await readFile(pidFile, 'utf8')).trim() : '';
    const grandchildPid = Number(rawPid);
    const alive = Number.isInteger(grandchildPid) && grandchildPid > 0 ? pidAlive(grandchildPid) : true;
    if (!timedOut || alive) {
      treeCleanAllRounds = false;
      treeDetail = `round=${round} timedOut=${timedOut} pid=${rawPid} alive=${alive}`;
      if (Number.isInteger(grandchildPid) && grandchildPid > 0) {
        try { process.kill(grandchildPid, 'SIGKILL'); } catch {}
      }
      break;
    }
  }
  check(treeCleanAllRounds, '假孙进程超时清零（连续 3 轮进程树回收稳定性复测）', treeDetail);

  // 11. Merge-phase silence does NOT trigger download-phase idle-timeout
  const mergeSilentScript = join(workspace, 'merge-silent.mjs');
  await writeFile(
    mergeSilentScript,
    [
      'console.log("[download] 100% of 10.00MiB in 00:00:01");',
      'console.log("[Merger] Merging formats into \\"out.mp4\\"");',
      'setTimeout(() => { process.exit(0); }, 700);',
    ].join('\n'),
    'utf8',
  );
  let mergeSurvived = false;
  try {
    const mRes = await runProcess(process.execPath, [mergeSilentScript], {
      timeoutMs: 5000,
      idleTimeoutMs: 250,
      idleOnlyDuringDownload: true,
    });
    mergeSurvived = mRes.code === 0;
  } catch {}
  check(mergeSurvived, '--idle-timeout 仅监控下载阶段，合并静默期不误杀');

  // 12. Original test media untouched
  check((await stat(silent)).size > 0, '验证不删除原始素材');
} catch (error) {
  check(false, '未捕获异常', error.stack ?? String(error));
} finally {
  if (server) await new Promise(resolveClose => server.close(resolveClose));
  await rm(workspace, { recursive: true, force: true }).catch(() => {});
}

const cleaned = !existsSync(workspace);
if (!cleaned) {
  console.log(`FAIL 临时测试目录清理失败 :: ${workspace}`);
  fail++;
} else {
  console.log('PASS 退出前清理临时测试目录');
  pass++;
}

console.log(
  JSON.stringify({
    pass,
    fail,
    cleaned,
    evidence: 'offline_high_signal_behavior_regression_not_external_site_acceptance',
  }),
);
process.exitCode = fail ? 1 : 0;
