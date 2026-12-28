import fs from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const DOMAIN = "harness-lexicon";
const SKILL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
// 安装后两个技能是同级目录，仓库内孵化期也同级。
const DEFAULT_CANON_SCRIPT = path.join(SKILL_ROOT, "..", "engineering-canon", "scripts", "canon.mjs");

export function expandHome(inputPath) {
  if (!inputPath || typeof inputPath !== "string") return inputPath;
  if (inputPath === "~") return os.homedir();
  if (inputPath.startsWith("~/") || inputPath.startsWith("~\\")) {
    return path.join(os.homedir(), inputPath.slice(2));
  }
  return inputPath;
}

export function readJsonFile(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, ""));
}

export function writeJsonAtomic(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(value, null, 2) + "\n", "utf8");
  fs.renameSync(tmpPath, filePath);
}

function isFile(candidate) {
  try {
    return Boolean(candidate) && fs.existsSync(candidate) && fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
}

export function resolveEnvConfigFile() {
  const candidates = [];
  if (process.env.SKILL_ENV) {
    const envTarget = expandHome(process.env.SKILL_ENV);
    candidates.push({ file: envTarget, via: "SKILL_ENV_FILE" });
    candidates.push({ file: path.join(envTarget, `${DOMAIN}.json`), via: "SKILL_ENV_DIR" });
  }
  const configDir = path.join(os.homedir(), ".config", "parking-agents");
  candidates.push({ file: path.join(configDir, `${DOMAIN}.json`), via: "DOMAIN_CONFIG" });
  candidates.push({ file: path.join(configDir, "skill-env.json"), via: "LEGACY_SKILL_ENV" });

  for (const item of candidates) {
    if (isFile(item.file)) return item;
  }
  return null;
}

export function loadResolvedConfig(cliOverrides = {}) {
  const layer = resolveEnvConfigFile();
  let fileConfig = {};
  if (layer) {
    const parsed = readJsonFile(layer.file);
    fileConfig = layer.via === "LEGACY_SKILL_ENV" && parsed && typeof parsed[DOMAIN] === "object"
      ? parsed[DOMAIN]
      : parsed;
  }

  const defaultState = path.join(os.homedir(), ".config", "parking-agents", `${DOMAIN}-state.json`);
  const canonScript = cliOverrides.canonScript ?? fileConfig.canonScript ?? DEFAULT_CANON_SCRIPT;
  const stateFile = cliOverrides.stateFile ?? fileConfig.stateFile ?? defaultState;
  const workspaceAllowlist = cliOverrides.workspaceAllowlist ?? fileConfig.workspaceAllowlist ?? [];
  const grillingDirs = cliOverrides.grillingDirs ?? fileConfig.grillingDirs ?? [];
  const transcriptDirs = cliOverrides.transcriptDirs ?? fileConfig.transcriptDirs ?? [];

  return {
    source: layer ? `${layer.via}:${layer.file}` : "CLI_ONLY",
    canonScript: path.resolve(expandHome(canonScript)),
    stateFile: path.resolve(expandHome(stateFile)),
    workspaceAllowlist: workspaceAllowlist.map((p) => path.resolve(expandHome(p))),
    grillingDirs: grillingDirs.map((p) => path.resolve(expandHome(p))),
    transcriptDirs: transcriptDirs.map((p) => path.resolve(expandHome(p))),
  };
}

// 知识只从系统 0 engineering-canon 取，一次进程拉全部卡片，逐句匹配在本地做。
export function loadCanonCards(config) {
  const fail = (detail) => {
    const msg = [
      `无法从 engineering-canon 读取卡片: ${config.canonScript}`,
      detail,
      "请安装 engineering-canon 技能（与本技能同级目录），或在配置中用 canonScript 指向其 scripts/canon.mjs。",
    ].join("\n");
    throw Object.assign(new Error(msg), { code: "CANON_UNREACHABLE" });
  };
  if (!fs.existsSync(config.canonScript)) fail("文件不存在");
  // 卡片数会增长，默认 1MB 输出上限不够用。
  const res = spawnSync(process.execPath, [config.canonScript, "cards"], { encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  if (res.error) fail(`进程启动失败：${res.error.message}`);
  let out;
  try {
    out = JSON.parse(res.stdout);
  } catch {
    fail(`输出不是 JSON（退出码 ${res.status}）：${(res.stderr || res.stdout).slice(0, 300)}`);
  }
  if (out?.status !== "OK" || !Array.isArray(out.cards)) {
    fail(`返回 ${out?.status}：${out?.message ?? JSON.stringify(out?.errors ?? "")}`);
  }
  return out.cards;
}
