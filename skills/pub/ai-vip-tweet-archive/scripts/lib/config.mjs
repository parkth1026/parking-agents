// config.mjs — 两层解析（照 github-trending-weekly 惯例）：CLI > $SKILL_ENV > ~/.config/parking-agents/ > 兜底默认
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { homedir } from "node:os";
import { expandHome, repoRoot } from "./util.mjs";

export function skillDir() {
  // 兼容 Windows：import.meta.url file:///
  const url = new URL(".", import.meta.url);
  const p = process.platform === "win32"
    ? decodeURIComponent(url.pathname.replace(/^\/([A-Za-z]:)/, "$1"))
    : decodeURIComponent(url.pathname);
  return join(p, "..", "..");
}

export function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2).replace(/-/g, "_"); // --config-file → config_file
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) { args[key] = next; i++; }
      else args[key] = true;
    } else args._.push(a);
  }
  return args;
}

function defaults() {
  return JSON.parse(readFileSync(join(skillDir(), "config.example.json"), "utf8"));
}

export function loadConfig(argv = {}) {
  const def = defaults();
  let cfg = structuredClone(def);
  // 显式 --config-file > $SKILL_ENV（文件 → 即本域配置；目录 → <目录>/ai-vip-tweet-archive.json）> ~/.config/parking-agents/ai-vip-tweet-archive.json
  const candidates = [];
  if (argv.config_file) candidates.push(expandHome(String(argv.config_file)));
  if (process.env.SKILL_ENV) {
    const p = expandHome(process.env.SKILL_ENV);
    candidates.push(isAbsolute(p) && p.endsWith(".json") ? p : join(p, "ai-vip-tweet-archive.json"));
  }
  candidates.push(join(homedir(), ".config", "parking-agents", "ai-vip-tweet-archive.json"));
  for (const c of candidates) {
    if (existsSync(c)) {
      const user = JSON.parse(readFileSync(c, "utf8"));
      cfg = deepMerge(cfg, user);
      cfg._config_file = c;
      break;
    }
  }
  cfg = deepMerge(cfg, pickCli(argv));
  // library_root 归一：默认 <repo>/exports/ai-vip-tweets
  let root = cfg.library_root;
  if (!root || root === "<repo>/exports/ai-vip-tweets") root = join(repoRoot(), "exports", "ai-vip-tweets");
  cfg.library_root = expandHome(root);
  cfg._skill_dir = skillDir();
  return cfg;
}

function pickCli(argv) {
  const out = {};
  if (argv.library) out.library_root = argv.library;
  return out;
}

export function deepMerge(base, over) {
  const out = structuredClone(base);
  for (const [k, v] of Object.entries(over ?? {})) {
    if (v !== null && typeof v === "object" && !Array.isArray(v) && typeof out[k] === "object" && !Array.isArray(out[k])) {
      out[k] = deepMerge(out[k], v);
    } else if (v !== undefined) out[k] = v;
  }
  return out;
}

// 三步引导（名单为空 / config 缺失时）
export function configGuidance(cfg) {
  return [
    "配置缺失或不完整，按以下三步处理后重跑：",
    `1. 拷贝模板：cp "${join(skillDir(), "config.example.json")}" ~/.config/parking-agents/ai-vip-tweet-archive.json`,
    "2. 编辑该文件：至少填 people（handle/display_name）与 library_root（绝对路径）；display_name 必须与 X 端点 name 一致（名单核验用）",
    "3. 重跑本技能；或临时用 --library <目录> 覆盖输出位置",
  ].join("\n");
}
