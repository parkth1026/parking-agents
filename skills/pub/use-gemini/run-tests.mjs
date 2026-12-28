#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const REQUIRED = [
  "SKILL.md",
  "agents/openai.yaml",
  "references/adapters.md",
  "references/design.md",
  "references/gemini-ui.md",
  "run-tests.mjs",
];

let failed = 0;
function check(name, problems) {
  if (problems.length > 0) failed++;
  console.log(`${problems.length > 0 ? "FAIL" : "  ok"}  ${name}`);
  for (const problem of problems) console.log(`      ${problem}`);
}
const unless = (condition, problem) => (condition ? [] : [problem]);

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? walk(path) : [relative(ROOT, path).replaceAll("\\", "/")];
  });
}

const files = walk(ROOT);
const text = new Map(files.map((file) => [file, readFileSync(join(ROOT, file), "utf8")]));
const missing = REQUIRED.filter((file) => !text.get(file)?.trim());
check("必含文件存在且非空", missing);
if (missing.length) process.exit(1);

const docs = files.filter((file) => file.endsWith(".md"));

const skill = text.get("SKILL.md");
const frontmatter = skill.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1] ?? "";

function parseScalar(raw) {
  const quoted = raw.match(/^(["'])(.*?)\1(?:\s+#.*)?$/);
  if (quoted) return quoted[2];
  const plain = raw.replace(/(^|\s)#.*$/, "").trim();
  if (!plain) return undefined;
  if (plain === "true" || plain === "false") return plain === "true";
  return plain;
}
function parseYaml(source) {
  const root = {};
  let section = null;
  let sectionIndent = 0;
  for (const line of source.split(/\r?\n/)) {
    const match = line.match(/^( *)([\w-]+):(?:\s+(.*))?$/);
    if (!match) continue;
    const [, { length: indent }, key, raw = ""] = match;
    const value = parseScalar(raw.trim());
    if (indent === 0) {
      section = value === undefined ? {} : null;
      sectionIndent = 0;
      root[key] = section ?? value;
    } else if (section) {
      sectionIndent ||= indent;
      if (indent === sectionIndent) section[key] = value;
    }
  }
  return root;
}
const filled = (value) => typeof value === "string" && value.trim() !== "";

const meta = parseYaml(frontmatter);
const description = filled(meta.description) ? meta.description : "";
const lineCount = skill.trimEnd().split(/\r?\n/).length;
check("SKILL.md frontmatter 与行数", [
  ...unless(meta.name === basename(ROOT), "name 与目录名不一致"),
  ...unless(description.length > 0 && description.length <= 1024, `description 长度 ${description.length}`),
  ...unless(!/[<>]/.test(description), "description 含尖括号"),
  ...unless(String(meta["disable-model-invocation"]) !== "true", "语境触发技能禁用了模型触发"),
  ...unless(lineCount < 500, `SKILL.md 共 ${lineCount} 行`),
]);

const { interface: ui = {}, policy = {} } = parseYaml(text.get("agents/openai.yaml"));
check("openai.yaml 四项字段", [
  ...unless(ui.display_name === "use-gemini", "interface.display_name 不符"),
  ...unless(filled(ui.short_description), "interface.short_description 为空"),
  ...unless(/(?<![\w$-])\$use-gemini(?![\w-])/.test(ui.default_prompt), "interface.default_prompt 未引用 $use-gemini"),
  ...unless(policy.allow_implicit_invocation === true, "policy.allow_implicit_invocation 不是布尔值 true"),
]);

const prose = (file) => text.get(file).replace(/```[\s\S]*?```|<!--[\s\S]*?-->/g, "");

const cells = (line) =>
  line.trim().startsWith("|") ? line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim()) : [];
const isAcRow = (row) => /^AC-\S+$/.test(row[0] ?? "");
function hasAcTable(section) {
  const rows = section.split(/\r?\n/).map(cells);
  return rows.some((header, i) => {
    const separator = rows[i + 1];
    if (header.length < 2 || isAcRow(header) || separator?.length !== header.length) return false;
    if (!separator.every((cell) => /^:?-+:?$/.test(cell))) return false;
    let acCount = 0;
    for (let j = i + 2; rows[j]?.length; j++) {
      const row = rows[j];
      if (!isAcRow(row)) continue;
      if (row.length !== header.length || !filled(row[1])) return false;
      acCount++;
    }
    return acCount > 0;
  });
}

const design = prose("references/design.md");
const sections = new Map(design.split(/^## /m).slice(1).map((part) => [part.split("\n", 1)[0].trim(), part]));
check("design.md 结构", [
  ...unless(/^触发模式[:：]\s*语境触发\s*$/m.test(design), "未声明语境触发"),
  ...["意图与触发场景", "设计取舍", "验收条件", "迭代记录"]
    .filter((heading) => !sections.has(heading))
    .map((heading) => `缺少章节 ${heading}`),
  ...unless(hasAcTable(sections.get("验收条件") ?? ""), "验收条件章节缺少 AC 表格"),
]);

const broken = [];
const references = new Map();
for (const doc of docs) {
  const body = prose(doc);
  const links = [...body.matchAll(/\]\(([^)\s]+)[^)]*\)|^ {0,3}\[(?!\^)[^\]]+\]:\s*(\S+)/gm)]
    .map((match) => (match[1] ?? match[2]).split("#")[0])
    .filter((target) => target && !/^[a-z][a-z0-9+.-]*:/i.test(target))
    .map((target) => resolve(ROOT, dirname(doc), decodeURIComponent(target)));
  const inlinePaths = [...body.matchAll(/`((?:\.{1,2}|references|scripts|assets|agents)\/[^`\s]+)`/g)]
    .map((match) => match[1].split("#")[0])
    .map((target) => resolve(ROOT, target.startsWith(".") ? dirname(doc) : "", target));
  const targets = [...links, ...inlinePaths];
  for (const target of targets) {
    if (!existsSync(target)) broken.push(`${doc} -> ${relative(ROOT, target)}`);
  }
  references.set(doc, targets.map((target) => relative(ROOT, target).replaceAll("\\", "/")));
}
check("引用路径存在", broken);

const reachable = new Set(["SKILL.md", "agents/openai.yaml", "run-tests.mjs"]);
for (const file of reachable) {
  for (const target of references.get(file) ?? []) reachable.add(target);
}
check("无孤儿文件", files.filter((file) => !reachable.has(file)));

const placeholder = /\[\s*(?:TODO|TBD|FIXME)\s*[:\]]/i;
check("无未完成占位标记", files.filter((file) => placeholder.test(text.get(file))));

const samples = docs.flatMap((doc) =>
  [...text.get(doc).replace(/<!--[\s\S]*?-->/g, "").matchAll(/```jsonl\r?\n([\s\S]*?)```/g)].flatMap((match) =>
    match[1].trim().split(/\r?\n/),
  ),
);
const badSamples = samples.flatMap((line, index) => {
  try {
    const row = JSON.parse(line);
    const valid =
      typeof row?.ts === "string" &&
      !Number.isNaN(Date.parse(row.ts)) &&
      ["main", "gemini"].includes(row.role) &&
      typeof row.text === "string" &&
      row.text !== "";
    return unless(valid, `第 ${index + 1} 条字段不合规`);
  } catch {
    return [`第 ${index + 1} 条 JSON 无法解析`];
  }
});
check("JSONL 样例可解析", [...unless(samples.length > 0, "没有 JSONL 样例"), ...badSamples]);

const scanRoot =
  /(?:\.agents|\.claude|\.codex|\.cursor|\.gemini)[/\\]skills[/\\]|\bskills[/\\](?:pub|workflow|dev|ops|design|research)[/\\]/i;
const hardcodedPaths = docs.flatMap((doc) =>
  text
    .get(doc)
    .split(/\r?\n/)
    .flatMap((line, index) => (scanRoot.test(line) ? [`${doc}:${index + 1}`] : [])),
);
check("文档未硬编码宿主扫描根路径", hardcodedPaths);

console.log(failed > 0 ? `\n${failed} 项检查失败` : "\n全部检查通过");
process.exit(failed > 0 ? 1 : 0);
