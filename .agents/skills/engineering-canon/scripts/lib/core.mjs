import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const DOMAIN = "engineering-canon";
export const SKILL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const DEFAULT_CARDS_DIR = path.join(SKILL_ROOT, "cards");
export const UNAVAILABLE = "UNAVAILABLE";

// 与参考层 wiki SCHEMA.md「领域」tag 一一对应。
export const DOMAIN_TAGS = [
  "requirements", "design", "architecture", "domain-modeling", "data", "testing",
  "code-craft", "delivery", "operations", "observability", "reliability", "security",
  "systems-thinking", "organization", "product-flow", "usability", "ai-engineering", "management",
];

const WIKI_SUBDIRS = ["terms", "concepts", "entities", "sources"];

// 同步写 fd 1：stdout 是 POSIX 管道时异步写会被紧随的 process.exit 截断。
export function emit(result, code) {
  fs.writeSync(1, JSON.stringify(result, null, 2) + "\n");
  process.exit(code);
}

// 书籍来源按页码引用（B28 p.500），非书籍来源按章节引用（E001 §结论）。
export const citation = (e) => (e.source.startsWith("B") ? `${e.source} p.${e.pages}` : `${e.source} ${e.pages}`);

export function parseCli(argv, options, usage) {
  try {
    return parseArgs({ args: argv, options, allowPositionals: true, strict: true });
  } catch (e) {
    return emit({ status: "USAGE", message: `${e.message}\n${usage}` }, 1);
  }
}

export function listMarkdown(dir) {
  try {
    return fs.readdirSync(dir).filter((f) => f.endsWith(".md"));
  } catch (e) {
    if (e.code === "ENOENT") return [];
    throw e;
  }
}

// 每项为 { file, card } 或 { file, error }，由调用方决定如何报告坏文件。
export function loadCards(dir = DEFAULT_CARDS_DIR) {
  return fs.readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((file) => {
      try {
        return { file, card: JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")) };
      } catch (e) {
        return { file, error: e.message };
      }
    });
}

export const toRegex = (source) => new RegExp(source, "i");

function expandHome(p) {
  return p.startsWith("~/") || p.startsWith("~\\") ? path.join(os.homedir(), p.slice(2)) : p;
}

function configCandidates() {
  const candidates = [];
  if (process.env.SKILL_ENV) {
    const target = expandHome(process.env.SKILL_ENV);
    candidates.push(target, path.join(target, `${DOMAIN}.json`));
  }
  candidates.push(path.join(os.homedir(), ".config", "parking-agents", `${DOMAIN}.json`));
  return candidates;
}

// 参考层解析：没配置 → UNAVAILABLE（卡片层照常工作）；配置写错或不可达 → 失败状态（必须暴露，不降级）。
export function resolveWiki(cliWikiDir) {
  let dir = cliWikiDir;
  let via = "CLI";
  if (!dir) {
    const file = configCandidates().find((f) => fs.statSync(f, { throwIfNoEntry: false })?.isFile());
    if (!file) return { status: UNAVAILABLE };
    let config;
    try {
      config = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    } catch (e) {
      return { status: "CONFIG_INVALID", via: file, message: e.message };
    }
    if (!config.wikiDir) return { status: UNAVAILABLE };
    dir = config.wikiDir;
    via = file;
  }
  dir = path.resolve(expandHome(dir));
  if (!fs.existsSync(path.join(dir, "index.md"))) return { status: "WIKI_UNREACHABLE", dir, via };
  return { status: "OK", dir };
}

export function findPage(wikiDir, name) {
  for (const sub of WIKI_SUBDIRS) {
    const p = path.join(wikiDir, sub, `${name}.md`);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export function frontmatterTags(text) {
  const m = text.match(/^tags:\s*\[(.*)\]/m);
  return m ? m[1].split(",").map((t) => t.trim()) : [];
}

// 一页可能有多个「## How It Works（某义）」章节，全部返回。
export function howItWorks(text) {
  const sections = text.split(/^(?=## )/m).filter((s) => s.startsWith("## How It Works"));
  return sections.length ? sections.join("\n").trim() : null;
}
