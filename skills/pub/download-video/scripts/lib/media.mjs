import { stat } from 'node:fs/promises';
import { runProcess } from './process.mjs';

const COMPAT_VIDEO_CODECS = new Set(['h264', 'avc1']);

function verifyError(message, nextAction = '保留失败文件并检查源文件完整性或重新下载到新目录') {
  const err = new Error(message);
  err.errorType = 'VERIFY_FAILED';
  err.exitCode = 1;
  err.nextAction = nextAction;
  return err;
}

export function durationTolerance(expectedSeconds) {
  return Math.max(2, expectedSeconds * 0.02);
}

export async function verifyMedia({
  filepath,
  ffmpeg,
  ffprobe,
  audioOnly = false,
  expectedDuration = null,
  profile = 'compat',
  timeoutMs = 1800 * 1000,
  reused = false,
}) {
  let info;
  try {
    info = await stat(filepath);
  } catch {
    throw verifyError(`媒体文件缺失或无法访问: ${filepath}`);
  }
  if (!info.isFile() || info.size === 0) {
    throw verifyError('媒体文件缺失或为空');
  }

  let probe;
  try {
    probe = await runProcess(
      ffprobe,
      [
        '-v', 'error',
        '-show_entries', 'format=duration,size:stream=codec_name,codec_type,width,height',
        '-of', 'json',
        filepath,
      ],
      { timeoutMs: Math.min(timeoutMs, 60 * 1000) },
    );
  } catch (error) {
    if (error.errorType === 'TIMEOUT' || error.errorType === 'TOOL_MISSING') throw error;
    throw verifyError(`媒体探测失败: ${error.stderr?.trim() || error.message}`);
  }
  if (probe.stderr.trim()) {
    throw verifyError(`媒体探测报告错误: ${probe.stderr.trim()}`);
  }

  let media;
  try {
    media = JSON.parse(probe.stdout);
  } catch {
    throw verifyError('ffprobe 未返回合法 JSON');
  }

  const streams = Array.isArray(media.streams) ? media.streams : [];
  const video = streams.find(s => s.codec_type === 'video');
  const audio = streams.find(s => s.codec_type === 'audio');
  const duration = Number(media.format?.duration);

  if (!Number.isFinite(duration) || duration <= 0) {
    throw verifyError('无法确认有效的正数媒体时长');
  }

  if (audioOnly) {
    if (!audio) {
      throw verifyError('纯音频模式下文件不含有效音轨');
    }
  } else {
    if (!video) {
      throw verifyError('文件不含视频流，拒绝以纯音频冒充视频');
    }
    if (!video.width || !video.height) {
      throw verifyError('无法确认有效的视频分辨率');
    }
  }

  if (typeof expectedDuration === 'number' && Number.isFinite(expectedDuration) && expectedDuration > 0) {
    const tol = durationTolerance(expectedDuration);
    const diff = Math.abs(duration - expectedDuration);
    if (diff > tol) {
      throw verifyError(
        `实际时长 ${duration.toFixed(2)}s 与预期时长 ${expectedDuration.toFixed(2)}s 偏差 ${diff.toFixed(2)}s，超过容差 ${tol.toFixed(2)}s（可能缺片或截断）`,
      );
    }
  }

  const decodeArgs = audioOnly
    ? ['-v', 'error', '-xerror', '-i', filepath, '-map', '0:a', '-f', 'null', '-']
    : ['-v', 'error', '-xerror', '-i', filepath, '-map', '0:v?', '-map', '0:a?', '-f', 'null', '-'];

  let decode;
  try {
    decode = await runProcess(ffmpeg, decodeArgs, { timeoutMs });
  } catch (error) {
    if (error.errorType === 'TIMEOUT' || error.errorType === 'TOOL_MISSING') throw error;
    throw verifyError(`全片解码失败: ${error.stderr?.trim() || error.message}`);
  }
  if (decode.stderr.trim()) {
    throw verifyError(`全片解码报告错误: ${decode.stderr.trim()}`);
  }

  const warnings = [];
  if (!audioOnly && profile === 'compat' && video?.codec_name) {
    if (!COMPAT_VIDEO_CODECS.has(video.codec_name.toLowerCase())) {
      warnings.push(
        `视频编码为 ${video.codec_name}，部分系统默认播放器可能无法直接播放`,
      );
    }
  }

  const asset = audioOnly
    ? {
        filepath,
        width: null,
        height: null,
        duration_seconds: duration,
        size_bytes: info.size,
        video_codec: null,
        audio: true,
        audio_codec: audio.codec_name ?? null,
        reused,
      }
    : {
        filepath,
        width: video.width,
        height: video.height,
        duration_seconds: duration,
        size_bytes: info.size,
        video_codec: video.codec_name ?? null,
        audio: Boolean(audio),
        reused,
      };

  return { asset, warnings };
}
