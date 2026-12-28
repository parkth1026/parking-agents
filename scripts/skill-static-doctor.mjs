/**
 * Install-Time Static Doctor for external skill candidates (#272 AC-2 & AC-3).
 *
 * Scans candidate external skill trees BEFORE target writes:
 *   1. `frontmatter`: SKILL.md regular file presence, UTF-8 validity, YAML frontmatter (`name`, `description`)
 *   2. `toolNameWarnings`: Cross-harness private tool-name occurrences in Markdown instructions
 *   3. `executables`: Bundled executable scripts & native binaries (ensuring 0o755 on non-Windows)
 *   4. `collisions`: Case-aware name collisions against built-in repo skills, batch duplicates, and occupied target slots
 *
 * Pure Node built-in modules — zero external dependencies.
 */

import { chmodSync, existsSync, lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";
import { resolveLocationPath, userHome } from "./agent-registry.mjs";
import { readReceipt } from "./skill-install-copy.mjs";
import { inspectManagedLink } from "./skill-install-mode.mjs";
import { repoRoot } from "./skill-links.mjs";

const NAME_RE = /^[a-z0-9][a-z0-9._-]*$/i;

const SCRIPT_EXTS = new Set([
  ".sh",
  ".bash",
  ".zsh",
  ".command",
  ".py",
  ".mjs",
  ".js",
  ".cjs",
  ".ts",
  ".mts",
  ".cts",
  ".ps1",
  ".cmd",
  ".bat",
  ".rb",
  ".pl",
]);

const NATIVE_BINARY_EXTS = new Set([".exe", ".dll", ".node", ".so", ".dylib"]);

const DENIED_HARNESS_TOOLS = {
  "VS Code Copilot": [
    "read_file",
    "create_file",
    "replace_string_in_file",
    "multi_replace_string_in_file",
    "run_in_terminal",
    "grep_search",
    "file_search",
    "list_dir",
    "manage_todo_list",
    "runSubagent",
    "vscode_askQuestions",
    "fetch_webpage",
    "get_errors",
  ],
  "Claude Code": [
    "TodoWrite",
    "TodoRead",
    "MultiEdit",
    "subagent_type",
    "Agent tool",
    "Task tool",
    "Skill tool",
    "AskUserQuestion",
    "WebFetch",
    "WebSearch",
  ],
  "Cursor / Windsurf": [
    "codebase_search",
    "delete_file",
    "reapply",
    "fetch_rules",
    "write_to_file",
    "replace_file_content",
    "view_file_outline",
    "view_code_item",
  ],
  Other: [
    "spawn_agent",
    "invoke_agent",
    "invoke_subagent",
    "activate_skill",
    "write_todos",
    "apply_patch",
    "todowrite",
    "webfetch",
    "read_many_files",
    "run_shell_command",
    "list_directory",
    "google_web_search",
  ],
};

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const COMPILED_TOOL_PATTERNS = Object.entries(DENIED_HARNESS_TOOLS).flatMap(([harness, tools]) =>
  tools.map((tool) => ({
    harness,
    tool,
    regex: new RegExp(`(^|[^\\w-])${escapeRegExp(tool)}([^\\w-]|$)`),
  })),
);

function foldName(name, platform = process.platform) {
  const norm = String(name ?? "").normalize("NFC");
  return platform === "win32" || platform === "darwin" ? norm.toLowerCase() : norm;
}

function parseFrontmatterFields(mdText) {
  const clean = String(mdText ?? "").replace(/^\uFEFF/, "");
  const fmMatch = clean.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!fmMatch) {
    return { hasFrontmatter: false, declaredName: null, description: null };
  }
  const lines = fmMatch[1].split(/\r?\n/);
  const readKey = (key) => {
    const re = new RegExp(`^${key}:\\s*(.*)$`);
    for (let i = 0; i < lines.length; i += 1) {
      const m = lines[i].match(re);
      if (!m) continue;
      const inline = m[1].trim();
      if (inline && !/^[|>][-+]?$/.test(inline)) {
        return inline.replace(/^["']|["']$/g, "").trim() || null;
      }
      const block = [];
      for (let j = i + 1; j < lines.length; j += 1) {
        if (/^[a-zA-Z0-9_-]+:/.test(lines[j])) break;
        const trimmed = lines[j].trim();
        if (trimmed) block.push(trimmed);
      }
      return block.join(" ").replace(/^["']|["']$/g, "").trim() || null;
    }
    return null;
  };
  return {
    hasFrontmatter: true,
    declaredName: readKey("name"),
    description: readKey("description"),
  };
}

function inspectFrontmatter(skillDir, candidateName) {
  const errors = [];
  const warnings = [];

  if (typeof candidateName !== "string" || !NAME_RE.test(candidateName) || candidateName.endsWith(".")) {
    errors.push(`非法技能安装名: ${String(candidateName)}`);
  }

  const mdPath = join(skillDir, "SKILL.md");
  const lst = lstatSync(mdPath, { throwIfNoEntry: false });
  if (!lst || lst.isSymbolicLink() || !lst.isFile()) {
    errors.push("缺少常规 SKILL.md 文件");
    return {
      valid: false,
      blocked: true,
      hasSkillMd: false,
      declaredName: null,
      description: null,
      errors,
      warnings,
    };
  }

  let rawBytes;
  try {
    rawBytes = readFileSync(mdPath);
  } catch (err) {
    errors.push(`无法读取 SKILL.md: ${err.message}`);
    return {
      valid: false,
      blocked: true,
      hasSkillMd: false,
      declaredName: null,
      description: null,
      errors,
      warnings,
    };
  }

  if (rawBytes.includes(0)) {
    errors.push("SKILL.md 包含二进制空字节，不是有效 UTF-8 文本");
    return {
      valid: false,
      blocked: true,
      hasSkillMd: true,
      declaredName: null,
      description: null,
      errors,
      warnings,
    };
  }

  let mdText;
  try {
    mdText = new TextDecoder("utf8", { fatal: true }).decode(rawBytes);
  } catch {
    errors.push("SKILL.md 不是合法的 UTF-8 编码文本");
    return {
      valid: false,
      blocked: true,
      hasSkillMd: true,
      declaredName: null,
      description: null,
      errors,
      warnings,
    };
  }

  const parsed = parseFrontmatterFields(mdText);
  if (!parsed.hasFrontmatter) {
    warnings.push("SKILL.md 缺少 YAML frontmatter (---)");
  } else {
    if (!parsed.declaredName) warnings.push("SKILL.md frontmatter 缺少 name 字段");
    if (!parsed.description) warnings.push("SKILL.md frontmatter 缺少 description 字段");
  }

  const blocked = errors.length > 0;
  const valid = !blocked && warnings.length === 0;
  return {
    valid,
    blocked,
    hasSkillMd: true,
    declaredName: parsed.declaredName,
    description: parsed.description,
    errors,
    warnings,
  };
}

function collectRegularFiles(rootDir) {
  const files = [];
  if (!existsSync(rootDir)) return files;
  const walk = (dir) => {
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name === ".git" || entry.name === ".skill-install" || entry.name === ".skill-receipt.json") {
        continue;
      }
      const abs = join(dir, entry.name);
      const lst = lstatSync(abs, { throwIfNoEntry: false });
      if (!lst || lst.isSymbolicLink()) continue;
      if (lst.isDirectory()) {
        walk(abs);
      } else if (lst.isFile()) {
        files.push({
          absPath: abs,
          relPath: relative(rootDir, abs).split(sep).join("/"),
          mode: lst.mode,
        });
      }
    }
  };
  walk(rootDir);
  return files;
}

function scanToolNamesInSkill(files) {
  const warnings = [];
  for (const file of files) {
    if (!file.relPath.toLowerCase().endsWith(".md")) continue;
    let text;
    try {
      text = readFileSync(file.absPath, "utf8").replace(/^\uFEFF/, "");
    } catch {
      continue;
    }
    const lines = text.split(/\r?\n/);
    let bodyStartIdx = 0;
    if (lines[0] === "---") {
      const endIdx = lines.findIndex((ln, idx) => idx > 0 && ln === "---");
      if (endIdx !== -1) bodyStartIdx = endIdx + 1;
    }
    for (let i = bodyStartIdx; i < lines.length; i += 1) {
      const line = lines[i];
      for (const { harness, tool, regex } of COMPILED_TOOL_PATTERNS) {
        if (regex.test(line)) {
          warnings.push({
            file: file.relPath,
            line: i + 1,
            harness,
            tool,
          });
        }
      }
    }
  }
  return warnings;
}

function classifyExecutableFile(file) {
  let bytes;
  try {
    bytes = readFileSync(file.absPath);
  } catch {
    return null;
  }

  const ext = extname(file.relPath).toLowerCase();

  // 1. Native binary magic bytes & extensions
  if (bytes.length >= 4 && bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) {
    return { kind: "binary", format: "elf" };
  }
  if (bytes.length >= 4) {
    const magic = bytes.readUInt32BE(0);
    if (
      magic === 0xfeedface ||
      magic === 0xcefaedfe ||
      magic === 0xfeedfacf ||
      magic === 0xcffaedfe ||
      magic === 0xcafebabe
    ) {
      return { kind: "binary", format: "mach-o" };
    }
    if (bytes[0] === 0x00 && bytes[1] === 0x61 && bytes[2] === 0x73 && bytes[3] === 0x6d) {
      return { kind: "binary", format: "wasm" };
    }
  }
  if (ext === ".wasm") {
    return { kind: "binary", format: "wasm" };
  }
  if (
    bytes.length >= 2 &&
    bytes[0] === 0x4d &&
    bytes[1] === 0x5a &&
    (NATIVE_BINARY_EXTS.has(ext) || ext === ".sys" || ext === ".com" || bytes.includes(0))
  ) {
    return { kind: "binary", format: "pe" };
  }
  if (NATIVE_BINARY_EXTS.has(ext)) {
    return { kind: "binary", format: "native-binary" };
  }

  // 2. Script extensions & shebangs
  const hasShebang = bytes.length >= 2 && bytes[0] === 0x23 && bytes[1] === 0x21;
  if (SCRIPT_EXTS.has(ext)) {
    return { kind: "script", format: ext.slice(1) };
  }
  if (hasShebang) {
    return { kind: "script", format: "shebang" };
  }

  // 3. POSIX executable mode fallback
  if (process.platform !== "win32" && (file.mode & 0o111) !== 0) {
    return bytes.includes(0)
      ? { kind: "binary", format: "binary" }
      : { kind: "script", format: "executable" };
  }

  return null;
}

function scanExecutablesInSkill(files) {
  const executables = [];
  for (const file of files) {
    const detected = classifyExecutableFile(file);
    if (!detected) continue;
    let executableBit = true;
    if (process.platform !== "win32") {
      try {
        if ((file.mode & 0o111) === 0) {
          chmodSync(file.absPath, 0o755);
        }
        executableBit = (statSync(file.absPath).mode & 0o111) !== 0;
      } catch {
        executableBit = (file.mode & 0o111) !== 0;
      }
    }
    executables.push({
      path: file.relPath,
      kind: detected.kind,
      format: detected.format,
      executableBit,
    });
  }
  return executables;
}

function scanTargetCollisions({ candidateName, targets, sourceId, platform, home }) {
  const collisions = [];
  const foldedCand = foldName(candidateName, platform);
  const expectedSource = `external:${sourceId}/${candidateName}`;

  for (const loc of targets ?? []) {
    if (!loc?.path || !existsSync(loc.path)) continue;
    let lstRoot;
    try {
      lstRoot = lstatSync(loc.path);
    } catch {
      continue;
    }
    if (!lstRoot.isDirectory()) continue;

    let matchedName = null;
    for (const entryName of readdirSync(loc.path)) {
      if (foldName(entryName, platform) === foldedCand) {
        matchedName = entryName;
        break;
      }
    }
    if (!matchedName) continue;

    const entryPath = join(loc.path, matchedName);
    const lstEntry = lstatSync(entryPath, { throwIfNoEntry: false });
    if (!lstEntry) continue;

    const receipt =
      lstEntry.isDirectory() && !lstEntry.isSymbolicLink()
        ? readReceipt(entryPath, loc.path, matchedName)
        : null;

    if (receipt && receipt.source === expectedSource && matchedName === candidateName) {
      continue;
    }
    const link = inspectManagedLink({ targetRoot: loc.path, name: matchedName, repoRoot, sharedPath: resolveLocationPath("shared", home) });
    if (link?.canonicalSource === expectedSource && matchedName === candidateName) continue;

    const existingSource = receipt
      ? receipt.source
      : lstEntry.isSymbolicLink()
        ? "foreign-link"
        : lstEntry.isDirectory()
          ? "foreign-dir"
          : "foreign-file";

    collisions.push({
      kind: "target-occupied",
      name: candidateName,
      target: loc.path,
      targetDisplay: loc.display ?? loc.path,
      existingSource,
    });
  }

  return collisions;
}

/**
 * Run Install-Time Static Doctor over all candidate external skill trees BEFORE target writes.
 */
export function inspectExternalCandidates({
  candidates = [],
  builtInNames = [],
  targets = [],
  sourceId = "external",
  platform = process.platform,
  home = userHome(),
} = {}) {
  const builtInFolded = new Map();
  for (const name of builtInNames) {
    builtInFolded.set(foldName(name, platform), name);
  }

  const seenInBatch = new Set();
  const skillReports = [];
  const allToolWarnings = [];
  const allExecutables = [];
  const allCollisions = [];
  let blockerCount = 0;
  let warningCount = 0;

  for (const cand of candidates) {
    const fm = inspectFrontmatter(cand.dir, cand.name);
    const files = fm.hasSkillMd ? collectRegularFiles(cand.dir) : [];
    const toolNameWarnings = fm.hasSkillMd ? scanToolNamesInSkill(files) : [];
    const executables = fm.hasSkillMd ? scanExecutablesInSkill(files) : [];
    const collisions = [];

    const folded = foldName(cand.name, platform);
    if (builtInFolded.has(folded)) {
      collisions.push({
        kind: "builtin",
        name: cand.name,
        builtInName: builtInFolded.get(folded),
      });
    }
    if (seenInBatch.has(folded)) {
      collisions.push({
        kind: "duplicate-in-source",
        name: cand.name,
      });
    }
    seenInBatch.add(folded);

    collisions.push(
      ...scanTargetCollisions({
        candidateName: cand.name,
        targets,
        sourceId,
        platform,
        home,
      }),
    );

    const skillBlocked = Boolean(fm.blocked || collisions.length > 0);
    const hasSkillWarnings =
      !fm.valid || toolNameWarnings.length > 0 || executables.length > 0;
    const skillStatus = skillBlocked ? "blocked" : hasSkillWarnings ? "warn" : "ok";

    if (fm.blocked) blockerCount += fm.errors.length || 1;
    blockerCount += collisions.length;
    warningCount += fm.warnings.length + toolNameWarnings.length + executables.length;

    for (const w of toolNameWarnings) allToolWarnings.push({ skill: cand.name, ...w });
    for (const ex of executables) allExecutables.push({ skill: cand.name, ...ex });
    for (const col of collisions) allCollisions.push({ skill: cand.name, ...col });

    skillReports.push({
      name: cand.name,
      subdir: cand.subdir ?? ".",
      blocked: skillBlocked,
      status: skillStatus,
      frontmatter: {
        valid: fm.valid,
        hasSkillMd: fm.hasSkillMd,
        declaredName: fm.declaredName,
        description: fm.description,
        errors: fm.errors,
        warnings: fm.warnings,
      },
      toolNameWarnings,
      executables,
      collisions,
    });
  }

  const blocked = skillReports.some((s) => s.blocked);
  const status = blocked ? "blocked" : warningCount > 0 ? "warn" : "ok";

  return {
    ok: !blocked,
    blocked,
    status,
    summary: {
      status,
      totalCandidates: skillReports.length,
      blockers: blockerCount,
      warnings: warningCount,
      toolNameWarnings: allToolWarnings.length,
      executables: allExecutables.length,
      collisions: allCollisions.length,
    },
    frontmatter: skillReports.map((s) => ({ skill: s.name, ...s.frontmatter })),
    toolNameWarnings: allToolWarnings,
    executables: allExecutables,
    collisions: allCollisions,
    skills: skillReports,
  };
}
