import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';

const ALLOWED_PROXY_PROTOCOLS = new Set([
  'http:',
  'https:',
  'socks4:',
  'socks4a:',
  'socks5:',
  'socks5h:',
]);

const STRING_KEYS = ['yt_dlp', 'ffmpeg_dir', 'proxy', 'cookies_file', 'cookies_from_browser'];

export function validateProxyUrl(raw) {
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('proxy 必须是合法的代理 URL');
  }
  if (!ALLOWED_PROXY_PROTOCOLS.has(parsed.protocol)) {
    throw new Error(`不支持的代理协议: ${parsed.protocol}`);
  }
  return raw;
}

export function createConfigError(message) {
  const err = new Error(message);
  err.errorType = 'INVALID_INPUT';
  err.exitCode = 1;
  err.nextAction = '检查 SKILL_ENV 或 ~/.config/parking-agents/download-video.json 的路径、JSON 格式和字段类型，或通过 CLI 参数显式覆盖';
  return err;
}

export async function loadTools() {
  const explicit = process.env.SKILL_ENV;
  const personal = join(homedir(), '.config', 'parking-agents', 'download-video.json');
  let path = explicit || personal;
  try {
    if ((await stat(path)).isDirectory()) path = join(path, 'download-video.json');
    const raw = (await readFile(path, 'utf8')).replace(/^\uFEFF/, '');
    const config = JSON.parse(raw);
    if (!config || Array.isArray(config) || typeof config !== 'object') {
      throw new Error('配置必须是 JSON 对象');
    }
    const output = {};
    for (const key of STRING_KEYS) {
      if (config[key] === undefined) continue;
      if (typeof config[key] !== 'string' || !config[key].trim()) {
        throw new Error(`配置 ${key} 必须是非空字符串`);
      }
      const value = config[key].trim();
      if (key === 'proxy') validateProxyUrl(value);
      output[key] = value;
    }
    return output;
  } catch (error) {
    if (!explicit && error.code === 'ENOENT') return {};
    throw createConfigError(`无法读取 download-video 工具配置: ${error.message}`);
  }
}
