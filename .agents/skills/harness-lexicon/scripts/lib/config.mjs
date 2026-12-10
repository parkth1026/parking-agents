import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const DOMAIN = "harness-lexicon";
const SKILL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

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
  const wikiTermsDir = cliOverrides.wikiTermsDir ?? fileConfig.wikiTermsDir ?? null;
  const stateFile = cliOverrides.stateFile ?? fileConfig.stateFile ?? defaultState;
  const workspaceAllowlist = cliOverrides.workspaceAllowlist ?? fileConfig.workspaceAllowlist ?? [];
  const grillingDirs = cliOverrides.grillingDirs ?? fileConfig.grillingDirs ?? [];
  const transcriptDirs = cliOverrides.transcriptDirs ?? fileConfig.transcriptDirs ?? [];

  return {
    source: layer ? `${layer.via}:${layer.file}` : "CLI_ONLY",
    wikiTermsDir: wikiTermsDir ? path.resolve(expandHome(wikiTermsDir)) : null,
    stateFile: path.resolve(expandHome(stateFile)),
    workspaceAllowlist: workspaceAllowlist.map((p) => path.resolve(expandHome(p))),
    grillingDirs: grillingDirs.map((p) => path.resolve(expandHome(p))),
    transcriptDirs: transcriptDirs.map((p) => path.resolve(expandHome(p))),
    templatePath: path.join(SKILL_ROOT, "config.example.json"),
    recommendedConfigPath: path.join(os.homedir(), ".config", "parking-agents", `${DOMAIN}.json`),
  };
}

export function requireValidWikiDir(config) {
  if (!config.wikiTermsDir) {
    const msg = [
      `缺少 50 本书词条目录配置（已检查 --wiki-dir、$SKILL_ENV 与 ${config.recommendedConfigPath}）。`,
      "配置引导:",
      `  1. 拷贝模板: ${config.templatePath}`,
      `  2. 保存至:   ${config.recommendedConfigPath}`,
      "  3. 将 wikiTermsDir 指向本机 50 本书 wiki/terms 目录，或通过 --wiki-dir 显式传入。",
    ].join("\n");
    throw Object.assign(new Error(msg), { code: "CONFIG_MISSING" });
  }
  const indexFile = path.join(config.wikiTermsDir, "术语索引.md");
  if (!fs.existsSync(config.wikiTermsDir) || !fs.existsSync(indexFile)) {
    const msg = [
      `50 本书词条目录不可达或缺少 术语索引.md: ${config.wikiTermsDir}`,
      "请核对 wikiTermsDir 路径是否正确且磁盘已挂载。",
    ].join("\n");
    throw Object.assign(new Error(msg), { code: "WIKI_UNREACHABLE" });
  }
  return indexFile;
}
