#!/usr/bin/env node
// quick-validate.mjs — 技能快速校验（官方 quick_validate.py 规则集逐字移植，去 PyYAML）
// 用法: node quick-validate.mjs <技能目录>
// 退出码: 0 合法 / 1 校验失败 / 2 用法错 / 3 无法判定（frontmatter 含解析器支持子集外的构造）
import { spawnSync } from "node:child_process";
import { readFileSync, existsSync, lstatSync, statSync, realpathSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { parseSkillMdFile } from "./lib/frontmatter.mjs";
import { machineTreeOffenders } from "./lib/path-gate.mjs";
import { canonAudit, formatCanonAudit } from "./lib/canon-audit.mjs";
import { parseArgs } from "node:util";

// 宿主实际支持的 skill frontmatter 键。前 6 个来自官方 quick_validate.py；其余逐条
// 求证自 Claude Code 自身的 changelog（issue #63）。这份清单**不是**判定依据，只用于
// 提示与拼写近似比对——枚举宿主功能集必然落后（这 12 个键是数千行 changelog 陆续新增
// 的），而官方校验器正因为拿它当判定依据，拒掉了 31 个官方技能中的 24 个。
const KNOWN_KEYS = [
  "name", "description", "license", "allowed-tools", "metadata", "compatibility",
  "disable-model-invocation", "argument-hint", "user-invocable", "effort", "model",
  "context", "background", "agent", "disallowed-tools", "display-name",
  "default-enabled", "fallback",
];

// 宿主对部分 skill 键接受 kebab-case / snake_case / camelCase 三种写法（changelog L1042），
// 所以比对前先归一，免得把 display_name 当成 display-name 的拼写错误。
const normKey = (k) => k.toLowerCase().replace(/[-_]/g, "");
const KNOWN_NORM = new Map(KNOWN_KEYS.map((k) => [normKey(k), k]));

/** 编辑距离（Levenshtein），用于分辨「拼错的已知键」与「宿主新增的未知键」 */
function editDistance(a, b) {
  const m = a.length, n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

/**
 * 未知键分诊：拼错的已知键 → 错误；宿主新增的键 → 警告。
 * 阈值同时要求「绝对距离 ≤2」与「距离 ≤ 键长/3」——后者防短键误判
 * （否则 5 个字母的合法新键很容易落在任一已知键的 2 距离内）。
 */
function triageUnknownKey(key) {
  const nk = normKey(key);
  let best = null, bestD = Infinity;
  for (const [kn, orig] of KNOWN_NORM) {
    const d = editDistance(nk, kn);
    if (d < bestD) { bestD = d; best = orig; }
  }
  if (bestD > 0 && bestD <= 2 && bestD <= Math.floor(nk.length / 3)) {
    return { kind: "typo", suggestion: best, distance: bestD };
  }
  return { kind: "unknown" };
}

// 本校验器实际读值的键。解析器越界只有落在这些键上才会让判定失效——
// 例如 `allowed-tools: [Read, Glob]` 是合法 flow 序列，但我们不校验它的内容，
// 对它失败关闭只会无故拒掉正常技能（野外语料 3 处命中全在这类键上）。
const VALIDATED_KEYS = ["name", "description", "compatibility"];

/**
 * 触发模式检测（2026-10-04 三档口径，判据与声明一致性规则见 gate-rules.md）：
 * 1) 任一硬开关（frontmatter disable-model-invocation: true / openai.yaml
 *    allow_implicit_invocation: false）→ 手动专用，报告开关是否齐全；
 * 2) 无开关且 description 为名字式（含技能名，剔除名字与分隔符后剩余 ≤16 可见字符）→ 名字触发（规范形态）；
 * 3) 无开关且 description 含点名条款（点名/显式调用/explicitly names…）→ 名字触发（条款式，过渡形态）；
 * 4) 其余 → 语境触发（全描述）。
 * design.md 声明（「触发模式：」行）存在时做一致性比对，不一致给警告（不挡退出码）。
 */
function detectTriggerMode(skillDir, name, desc, values) {
  const frontSwitch = /^true$/i.test(String(values["disable-model-invocation"] ?? "").trim());
  let yamlSwitch = false;
  try {
    const y = readFileSync(join(skillDir, "agents", "openai.yaml"), "utf8");
    if (/allow_implicit_invocation:\s*false/.test(y)) yamlSwitch = true;
  } catch {}
  let declared = null;
  try {
    declared = readFileSync(join(skillDir, "references", "design.md"), "utf8")
      .match(/触发模式[:：]\s*([^\n；。]+)/)?.[1]?.trim() ?? null;
  } catch {}

  let mode, form;
  if (frontSwitch || yamlSwitch) {
    mode = "手动专用";
    const missing = [];
    if (!frontSwitch) missing.push("frontmatter disable-model-invocation: true");
    if (!yamlSwitch) missing.push("openai.yaml allow_implicit_invocation: false");
    form = missing.length ? `开关不全（缺 ${missing.join("、")}）` : "双开关齐全";
  } else if (/点名|显式调用|explicitly names|explicitly invokes/i.test(desc)) {
    mode = "名字触发"; form = "条款式 description（规范形态=只写名字中英双语）";
  } else if (name && desc.includes(name)
    && [...desc.split(name).join("").replace(/[/·—：:()（）【】\s-]/g, "")].length <= 16) {
    mode = "名字触发"; form = "名字式 description（规范形态）";
  } else {
    mode = "语境触发"; form = "全描述";
  }

  let warn = null;
  if (declared) {
    // 仅显式点名=名字触发的严格变体，允许落到更硬的手动专用开关上，不算冲突。
    const expect = /手动专用/.test(declared) ? new Set(["手动专用"])
      : /仅显式点名|仅点名/.test(declared) ? new Set(["名字触发", "手动专用"])
      : /名字触发/.test(declared) ? new Set(["名字触发"])
      : /语境触发/.test(declared) ? new Set(["语境触发"]) : null;
    if (expect && !expect.has(mode)) {
      warn = `design.md 声明触发模式「${declared}」，但 artifacts 检测为${mode}——请修正声明或补齐对应开关/description 形态`;
    }
  }
  return { mode, form, declared, warn };
}

function findBrokenRelativeLinks(skillDir) {
  const mdFiles = [join(skillDir, "SKILL.md")];
  const refsDir = join(skillDir, "references");
  if (existsSync(refsDir) && statSync(refsDir).isDirectory()) {
    for (const entry of readdirSync(refsDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith(".md")) {
        mdFiles.push(join(refsDir, entry.name));
      }
    }
  }
  const broken = [];
  for (const file of mdFiles) {
    if (!existsSync(file) || !statSync(file).isFile()) continue;
    const raw = readFileSync(file, "utf8");
    // 剔除围栏代码块与行内代码，避免把示例/命令里的 [a](b) 当成真实链接。
    const stripped = raw
      .replace(/```[\s\S]*?```/g, "")
      .replace(/`[^`\r\n]+`/g, "");
    const re = /!?\[[^\]]*\]\(([^)\r\n]+)\)/g;
    let m;
    while ((m = re.exec(stripped)) !== null) {
      let target = m[1].trim();
      // 去掉可选标题，如 (foo.md "title")
      const spaceIdx = target.search(/\s/);
      if (spaceIdx !== -1) target = target.slice(0, spaceIdx);
      if (!target || target.startsWith("#")) continue;
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(target)) continue;
      if (/[<>{}$*]/.test(target)) continue;
      const cleanPath = target.split("#")[0].split("?")[0];
      if (!cleanPath) continue;
      const resolved = resolve(dirname(file), decodeURIComponent(cleanPath));
      if (!existsSync(resolved)) {
        const relFile = relative(skillDir, file).replace(/\\/g, "/");
        broken.push(`断链引用: ${relFile} -> ${target}（目标文件不存在）`);
      }
    }
  }
  return broken;
}

const BILINGUAL_TITLE_CASE_GLOSS_RE =
  /[\u4e00-\u9fff]\s*[（(]\s*([A-Z][a-z]+(?:\s+(?:[A-Z][a-z]+|&|of|for|in|to|and|the|-)){1,5})\s*[)）]|([A-Z][a-z]+(?:\s+(?:[A-Z][a-z]+|&|of|for|in|to|and|the|-)){1,5})\s*[（(]\s*[\u4e00-\u9fff]/g;

function detectBilingualInflation(skillDir) {
  const skillPath = join(skillDir, "SKILL.md");
  if (!existsSync(skillPath) || !statSync(skillPath).isFile()) return [];
  const raw = readFileSync(skillPath, "utf8")
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "")
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`[^`\r\n]+`/g, "");
  const cjkCount = (raw.match(/[\u4e00-\u9fff]/g) || []).length;
  if (cjkCount < 100) return [];

  const hits = [...raw.matchAll(BILINGUAL_TITLE_CASE_GLOSS_RE)].map((m) => (m[1] || m[2]).trim());
  if (hits.length === 0) return [];

  const warnings = [];
  const counts = new Map();
  for (const h of hits) {
    const k = h.toLowerCase();
    counts.set(k, { label: counts.get(k)?.label ?? h, count: (counts.get(k)?.count ?? 0) + 1 });
  }
  const dups = [...counts.values()].filter((v) => v.count > 1);
  if (dups.length > 0) {
    warnings.push(`双语括号重复标注: ${dups.map((d) => `'${d.label}'×${d.count}`).join("、")}（同一术语仅首次出现标注一次）`);
  }
  const nonEmptyLines = Math.max(1, raw.split(/\r?\n/).filter((l) => l.trim().length > 0).length);
  if (hits.length >= 6 && hits.length / nonEmptyLines > 0.12) {
    warnings.push(`双语伪术语密度偏高: ${nonEmptyLines} 行非空正文含 ${hits.length} 处多词首字母大写括号标签（高风险边界优先写操作性定义，勿把普通短语拼成伪术语）`);
  }
  return warnings;
}

const ENTRYPOINT_ARGV1_RE = /process\.argv\[1\]/;
const ENTRYPOINT_META_URL_RE = /import\.meta\.url/;
const ENTRYPOINT_REALPATH_RE = /realpathSync|realPath\(/;
const ENTRYPOINT_SKIP_DIR_RE = /^(?:fixtures.*|node_modules|dist)$/;

function isExcludedFromEntrypointGate(skillDir) {
  let target;
  try {
    target = realpathSync(skillDir);
  } catch {
    target = resolve(skillDir);
  }
  return /(?:^|\/)skills\/(?:deprecated|third-party)(?:\/|$)/.test(target.replace(/\\/g, "/"));
}

function findEntrypointOffendersInSkill(skillDir) {
  if (isExcludedFromEntrypointGate(skillDir)) return [];
  const hits = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (ENTRYPOINT_SKIP_DIR_RE.test(entry.name)) continue;
        walk(join(dir, entry.name));
        continue;
      }
      if (!entry.isFile() || !/\.m?js$/i.test(entry.name)) continue;
      const full = join(dir, entry.name);
      const rel = relative(skillDir, full).replace(/\\/g, "/");
      const lines = readFileSync(full, "utf8").split(/\r?\n/);
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        if (
          ENTRYPOINT_ARGV1_RE.test(line) &&
          ENTRYPOINT_META_URL_RE.test(line) &&
          !ENTRYPOINT_REALPATH_RE.test(line)
        ) {
          hits.push(`${rel}:${i + 1}`);
        }
      }
    }
  };
  walk(skillDir);
  return hits;
}

const SANITIZE_SKIP_DIRS = new Set([".git", "node_modules", ".parking-agents", ".upstream-sync"]);

function probeRepoSanitizer(skillDir) {
  let realSkillDir;
  try {
    realSkillDir = realpathSync(skillDir);
  } catch {
    realSkillDir = resolve(skillDir);
  }
  let cur = realSkillDir;
  while (true) {
    const script = join(cur, "scripts", "check-public-sanitization.mjs");
    const cfg = join(cur, "config", "public-release.json");
    if (existsSync(script) && existsSync(cfg)) {
      const rel = relative(cur, realSkillDir).replace(/\\/g, "/");
      if (rel && !rel.startsWith("..")) {
        return { repoRoot: cur, script, realSkillDir };
      }
      return null;
    }
    const parent = dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

function collectSkillFilesForSanitization(realSkillDir, repoRoot) {
  const relFiles = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (SANITIZE_SKIP_DIRS.has(entry.name)) continue;
      const abs = join(dir, entry.name);
      const st = lstatSync(abs, { throwIfNoEntry: false });
      if (!st || st.isSymbolicLink()) continue;
      if (st.isDirectory()) {
        walk(abs);
      } else if (st.isFile()) {
        relFiles.push(relative(repoRoot, abs).replace(/\\/g, "/"));
      }
    }
  };
  walk(realSkillDir);
  return relFiles.sort();
}

function runRepoSanitizationGate(skillDir) {
  const probed = probeRepoSanitizer(skillDir);
  if (!probed) return [];
  const relFiles = collectSkillFilesForSanitization(probed.realSkillDir, probed.repoRoot);
  if (relFiles.length === 0) return [];
  const issues = [];
  const CHUNK = 200;
  for (let i = 0; i < relFiles.length; i += CHUNK) {
    const batch = relFiles.slice(i, i + CHUNK);
    const res = spawnSync(
      process.execPath,
      [probed.script, "--repo-root", probed.repoRoot, "--paths", ...batch, "--json"],
      { cwd: probed.repoRoot, encoding: "utf8", windowsHide: true },
    );
    if (res.status === 0) continue;
    let parsed = null;
    try {
      parsed = JSON.parse(String(res.stdout || "").trim());
    } catch {
      parsed = null;
    }
    if (parsed && Array.isArray(parsed.hits) && parsed.hits.length > 0) {
      for (const h of parsed.hits) {
        issues.push(`公开树脱敏违规: ${h.file}:${h.line} [${h.rule}] ${h.snippet}`);
      }
    } else {
      const detail = (res.error?.message || res.stderr || res.stdout || "").trim().slice(0, 200);
      issues.push(`公开树脱敏检查执行失败 (exit ${res.status ?? "err"}): ${detail}`);
    }
  }
  return issues;
}

function usage() {
  console.log("用法: node quick-validate.mjs <技能目录> [--canon-script <engineering-canon 的 canon.mjs>]");
  console.log("示例: node quick-validate.mjs ../my-skill");
  process.exit(2);
}

/**
 * 校验技能目录，返回 { valid, errors, summary }。
 * errors 为规则级违规数组（逐条报规则名）；summary 供 PASS 时展示。
 */
export function validateSkill(skillDir) {
  const errors = [];

  if (!existsSync(skillDir)) {
    return { valid: false, errors: [`目录不存在: ${skillDir}`], summary: null };
  }
  if (!statSync(skillDir).isDirectory()) {
    return { valid: false, errors: [`不是目录: ${skillDir}`], summary: null };
  }

  const { name, description, keys, values, unsupported, error } = parseSkillMdFile(skillDir, readFileSync);
  if (error === "SKILL.md not found" || error === "SKILL.md is a directory") {
    return { valid: false, errors: [error], summary: null };
  }
  if (error) {
    return { valid: false, errors: [`frontmatter 结构错误: ${error}`], summary: null };
  }

  // 无法判定：解析器读不了被校验键的值，就不猜——既不判 PASS 也不判 FAIL。
  // 假 PASS 比没有门禁更危险（见 issue #54：1201 字符的 description 曾被读成 600 而放行）。
  const blocking = (unsupported || []).filter((u) => VALIDATED_KEYS.includes(u.key));
  if (blocking.length > 0) {
    return { valid: false, undecidable: blocking, errors: [], summary: null };
  }

  // 未知键分诊（issue #63）：这条规则真正能防的是必填键拼错，不是枚举宿主功能集。
  // 拼错的已知键判错误；宿主新增的未知键只提示，不挡退出码。
  const warnings = [];
  for (const k of keys) {
    if (KNOWN_NORM.has(normKey(k))) continue;
    const t = triageUnknownKey(k);
    if (t.kind === "typo") {
      errors.push(`键 '${k}' 疑似拼错（与已知键 '${t.suggestion}' 相差 ${t.distance} 个字符）`);
    } else {
      warnings.push(`未知键 '${k}'——不在已知 skill 键集内。若是宿主新增的键可忽略；若是笔误请改正`);
    }
  }

  // 必填键
  if (!keys.includes("name")) errors.push("缺少必填键: name");
  if (!keys.includes("description")) errors.push("缺少必填键: description");

  // name 规则（kebab-case ≤64，与官方逐字对齐）
  if (keys.includes("name")) {
    if (typeof values.name !== "string" || values.name === null) {
      errors.push("name 必须是字符串");
    } else {
      const n = name.trim();
      if (!n) {
        errors.push("name 不能为空");
      } else {
        if (!/^[a-z0-9-]+$/.test(n)) {
          errors.push(`name '${n}' 必须是 kebab-case（仅小写字母、数字、连字符）`);
        }
        if (n.startsWith("-") || n.endsWith("-") || n.includes("--")) {
          errors.push(`name '${n}' 不能以连字符开头/结尾或含连续连字符`);
        }
        if (n.length > 64) {
          errors.push(`name 超长（${n.length} 字符，上限 64）`);
        }
      }
    }
  }

  // description 规则（≤1024 且无尖括号）
  if (keys.includes("description")) {
    if (typeof values.description !== "string" || values.description === null) {
      errors.push("description 必须是字符串");
    } else {
      const d = description.trim();
      if (!d) {
        errors.push("description 不能为空");
      } else {
        if (d.includes("<") || d.includes(">")) {
          errors.push("description 不得含尖括号（< 或 >）");
        }
        if (d.length > 1024) {
          errors.push(`description 超长（${d.length} 字符，上限 1024）`);
        }
      }
    }
  }

  // compatibility 可选（≤500）
  if (keys.includes("compatibility") && typeof values.compatibility === "string" && values.compatibility) {
    if (values.compatibility.length > 500) {
      errors.push(`compatibility 超长（${values.compatibility.length} 字符，上限 500）`);
    }
  }

  // 嵌套 .git 门禁：防止外部技能整目录直拷时带入独立 git 仓库。
  if (existsSync(join(skillDir, ".git"))) {
    errors.push("技能目录内存在嵌套 .git（请移除 .git 后再入库，避免产生嵌套 git 仓库）");
  }

  // 机器盘树出厂门禁（2026-09-11 绝对路径审计对策）：分发件 .md/.mjs 不得携带本机真实
  // 工程树绝对路径；占位符与降级句写法豁免，design/evidence*/report 溯源载体不扫。
  for (const hit of machineTreeOffenders(skillDir)) {
    errors.push(`分发件含本机工程树绝对路径: ${hit}（占位/示例/降级句写法见 scripts/lib/path-gate.mjs 豁免口径）`);
  }

  for (const hit of findEntrypointOffendersInSkill(skillDir)) {
    errors.push(`脚本入口比较未用 realpathSync 归一化: ${hit}（同时含 process.argv[1] 与 import.meta.url 时两侧须先经 realpathSync 归一化）`);
  }

  for (const hit of runRepoSanitizationGate(skillDir)) {
    errors.push(hit);
  }

  // 相对链接断链检测（警告不挡退出码）：前置暴露外部技能裁剪外围文档后遗留的死链。
  for (const broken of findBrokenRelativeLinks(skillDir)) {
    warnings.push(broken);
  }

  for (const infl of detectBilingualInflation(skillDir)) {
    warnings.push(infl);
  }

  // 触发模式检测：信息性输出，不挡退出码（检测失败保持沉默，不让它变成新的假红）。
  let triggerMode = null;
  try {
    triggerMode = detectTriggerMode(skillDir, name.trim(), description.trim(), values);
    if (triggerMode.warn) warnings.push(triggerMode.warn);
  } catch {}

  return {
    valid: errors.length === 0,
    undecidable: null,
    errors,
    warnings,
    summary: { name: name.trim(), nameLen: name.trim().length, descLen: description.trim().length, keys, triggerMode },
  };
}

// --- CLI（仅直接运行时执行；被 package-skill 等导入时只提供 validateSkill） ---
import { pathToFileURL } from "node:url";
// isMain 判等必须双向 realpath 归一：经 symlink 挂载路径调用时，node 会把主模块 URL
// 解析到真实文件而 argv[1] 保留挂载路径，字面判不等 → CLI 整段静默跳过（零输出
// exit 0 空转假绿，2026-09-12 审计实测）。argv[1] 非文件（realpath 失败）不视为主模块。
let isMain = false;
if (process.argv[1]) {
  try {
    isMain =
      pathToFileURL(realpathSync(process.argv[1])).href ===
      pathToFileURL(realpathSync(new URL(import.meta.url))).href;
  } catch {
    isMain = false;
  }
}
if (isMain) {
  let cli;
  try {
    cli = parseArgs({ args: process.argv.slice(2), options: { "canon-script": { type: "string" } }, allowPositionals: true, strict: true });
  } catch {
    usage();
  }
  const [dir] = cli.positionals;
  const canonScript = cli.values["canon-script"];
  if (!dir || cli.positionals.length > 1) usage();
  const printCanonAudit = () => formatCanonAudit(canonAudit(dir, canonScript ? { canonScript, explicit: true } : {})).forEach((l) => console.log(l));

  const { valid, errors, summary, undecidable, warnings } = validateSkill(dir);
  if (undecidable && undecidable.length > 0) {
    console.log(`UNDECIDABLE ${dir}`);
    console.log("  frontmatter 含解析器支持子集外的构造，无法确认宿主会读到什么值：");
    for (const u of undecidable) console.log(`  - ${u.key}: ${u.construct} → ${u.detail}`);
    console.log("  改写成受支持的写法后重跑；不要把本结果当作通过或失败。");
    process.exit(3);
  }
  if (valid) {
    console.log(`PASS ${dir}`);
    console.log(`  name: ${summary.name || "(空)"} (${summary.nameLen}/64)`);
    console.log(`  description: ${summary.descLen}/1024, 无尖括号`);
    console.log(`  键: ${summary.keys.join(", ")} ✓`);
    if (summary.triggerMode) {
      const tm = summary.triggerMode;
      console.log(`  触发模式: ${tm.mode}（${tm.form}）${tm.declared ? (tm.warn ? "；design.md 声明冲突" : "；design.md 声明一致") : "；design.md 未声明模式"}`);
    }
    for (const w of warnings || []) console.log(`  警告: ${w}`);
    if (!existsSync(join(dir, "run-tests.mjs"))) {
      console.log("  警告: 无 run-tests.mjs——新技能必须固化测试(init 脚手架自带)；旧技能升级时补上");
    }
    if (!existsSync(join(dir, "references", "design.md"))) {
      console.log("  警告: 无 references/design.md——设计依据不可考(新技能必须,老技能升级时补)");
    }
    // 只识别模板占位 [TODO: ...]；正文引用字面量「[TODO」不应触发误报。
    if (/\[\s*TODO\s*[:\]]/i.test(readFileSync(join(dir, "SKILL.md"), "utf8"))) {
      console.log("  提示: SKILL.md 仍含 TODO 占位（完成占位再分发）");
    }
    printCanonAudit();
    process.exit(0);
  } else {
    console.log(`FAIL ${dir}`);
    for (const e of errors) console.log(`  - ${e}`);
    for (const w of warnings || []) console.log(`  警告: ${w}`);
    printCanonAudit();
    process.exit(1);
  }
}
