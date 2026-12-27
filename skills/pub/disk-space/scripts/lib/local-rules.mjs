// local-rules.mjs — 本机规则（只对本机成立的清理经验），与内置规则合并；同 id 覆盖，新 id 追加
// 解析链（与 github-trending-weekly、lark-meeting-refine 等技能的「一域一文件」口径一致）：
//   $SKILL_ENV（指向文件 → 即本域配置；指向目录 → <目录>/disk-space.json）> ~/.config/parking-agents/disk-space.json
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { expandEnv } from "./paths.mjs";
import { BUILTIN_RULES, validateRules } from "./rules.mjs";

const DOMAIN = "disk-space";
const DEFAULT_CONFIG = join(homedir(), ".config", "parking-agents", `${DOMAIN}.json`);

function configCandidates(env = process.env) {
  const out = [];
  const se = env.SKILL_ENV?.trim();
  if (se) {
    // 支持 ~ 开头；%VAR% 展不开时原样保留，后面按「不存在」处理
    const base = resolve(expandEnv(se, env) ?? se);
    out.push({ path: base, via: "SKILL_ENV" });
    out.push({ path: join(base, `${DOMAIN}.json`), via: "SKILL_ENV" });
  }
  out.push({ path: DEFAULT_CONFIG, via: "缺省" });
  return out;
}

function isFile(p) {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

/** 返回 { rules, path, warnings }；没有本机规则文件时 path 为 null */
function loadLocalRules(env = process.env) {
  const hit = configCandidates(env).find((c) => isFile(c.path));
  if (!hit) return { rules: [], path: null, warnings: [] };
  const warnings = [];
  let rules = [];
  try {
    const json = JSON.parse(readFileSync(hit.path, "utf8"));
    rules = Array.isArray(json?.rules) ? json.rules : [];
  } catch (e) {
    warnings.push(`本机规则文件不是合法 JSON，已忽略：${hit.path}（${e.message}）`);
    return { rules: [], path: hit.path, warnings };
  }
  const malformed = rules.filter((r) => !r || typeof r !== "object" || Array.isArray(r));
  if (malformed.length) {
    warnings.push(`本机规则文件有 ${malformed.length} 条不是对象，整份忽略：${hit.path}`);
    return { rules: [], path: hit.path, warnings };
  }
  return { rules, path: hit.path, warnings };
}

/** 内置 + 本机；本机同 id 覆盖内置的同名字段（本机规则可以只写要改的字段） */
function mergeRules(builtin, local) {
  const byId = new Map(builtin.map((r) => [r.id, r]));
  for (const r of local) byId.set(r.id, { ...(byId.get(r.id) ?? {}), ...r });
  return [...byId.values()];
}

/**
 * 各脚本统一入口：合并后的规则 + 本机规则文件路径 + 警告。
 * 合法性按合并后的规则判：覆盖内置的规则可以只写要改的字段。
 */
export function loadRules(env = process.env) {
  const local = loadLocalRules(env);
  let rules = mergeRules(BUILTIN_RULES, local.rules);
  const errors = validateRules(rules);
  const warnings = [...local.warnings];
  if (errors.length) {
    warnings.push(`本机规则文件导致 ${errors.length} 处不合法，本机规则整份忽略：${local.path}`, ...errors);
    rules = BUILTIN_RULES;
    return { rules, localPath: local.path, localCount: 0, warnings };
  }
  return { rules, localPath: local.path, localCount: local.rules.length, warnings };
}
