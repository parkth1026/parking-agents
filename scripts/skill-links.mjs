import { existsSync, readdirSync, readFileSync } from "node:fs";
import { copyBatch } from "./skill-install-batch.mjs";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The skills/ tree is the single install source. */
export const repoSources = [join(repoRoot, "skills")];

/** Named install sets, expressed as category exclusions. */
export const SETS = {
  default: ["deprecated", "in-progress"],
  progress: ["deprecated"],
  all: [],
};

/**
 * Installable targets. `agents` is the cross-client open-standard directory
 * (Codex, Cursor, Gemini CLI, ... read it too); `claude` is Claude Code's
 * own personal skills dir (Claude Code does NOT read ~/.agents/skills —
 * verified against its 2.1.295 binary and official docs); `workbuddy` is the
 * WorkBuddy desktop app's user skills dir; `gemini` is the ~/.gemini/config
 * skills dir (~/.gemini/config/skills/<name>/SKILL.md).
 */
export const TARGET_DIRS = {
  agents: () => join(homedir(), ".agents", "skills"),
  claude: () => join(homedir(), ".claude", "skills"),
  workbuddy: () => join(homedir(), ".workbuddy", "skills"),
  gemini: () => join(homedir(), ".gemini", "config", "skills"),
};

/**
 * workbuddy opts into the default only when the host actually uses it: the
 * probe requires the skills dir itself, not just ~/.workbuddy, so a leftover
 * ~/.workbuddy from an uninstalled WorkBuddy never drags the target in.
 */
export function workbuddyDetected() {
  return existsSync(TARGET_DIRS.workbuddy());
}

/**
 * gemini opts into the default when ~/.gemini/config exists (the parent dir
 * created by Gemini/Antigravity config setup; unlike WorkBuddy, the skills/
 * subdirectory is not pre-created until skills are installed).
 */
export function geminiDetected() {
  return existsSync(dirname(TARGET_DIRS.gemini()));
}

/**
 * Resolve the target selection:
 *   "all"   every known target, optional hosts detected-or-not
 *   "both"  agents + claude (historical meaning, kept for compatibility)
 *   null    the default: agents + claude, plus workbuddy/gemini when detected
 */
export function resolveTargetKeys(requested) {
  if (requested === "all") return Object.keys(TARGET_DIRS);
  if (requested === "both") return ["agents", "claude"];
  if (requested !== null && requested !== undefined) return [requested];
  const keys = ["agents", "claude"];
  if (workbuddyDetected()) keys.push("workbuddy");
  if (geminiDetected()) keys.push("gemini");
  return keys;
}

/** The `name:` a SKILL.md declares, unquoted. */
export const declaredName = (text) => text.match(/^name:\s*(.+)$/m)?.[1].trim().replace(/^["']|["']$/g, "");

export function discoverSkills(root) {
  const skills = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const dirPath = join(dir, entry.name);
      if (existsSync(join(dirPath, "SKILL.md"))) {
        const fromRoot = relative(root, dirPath).split(sep);
        // A vendored skill can retain its upstream directory for relative
        // calls while exposing a distinct installation identity.
        const aliasFile = join(dirPath, ".install-name");
        const installName = existsSync(aliasFile) ? readFileSync(aliasFile, "utf8").trim() : entry.name;
        if (existsSync(aliasFile) && !/^[a-z0-9][a-z0-9-]*$/.test(installName)) throw new Error(`Invalid installation identity: ${aliasFile}`);
        if (installName !== entry.name) {
          const declared = declaredName(readFileSync(join(dirPath, "SKILL.md"), "utf8"));
          if (declared !== installName) throw new Error(`Installation alias does not match SKILL.md: ${dirPath}`);
        }
        skills.push({
          name: installName,
          dir: dirPath,
          category: fromRoot.length > 1 ? fromRoot[0] : null,
        });
      } else {
        walk(dirPath);
      }
    }
  };
  if (existsSync(root)) walk(root);
  return skills;
}

/** Every skill in the repo's skills/ tree (single source). */
export function discoverRepoSkills() {
  return repoSources.flatMap((source) => discoverSkills(source));
}

export function installSkills({
  sources = repoSources,
  target,
  labelBase = repoRoot,
  cache,
  dryRun = false,
  only,
  skillNames,
  excludeCategories,
}) {
  const excluded = new Set(excludeCategories ?? []);
  const discovered = sources.map((source) => discoverSkills(source));
  const availableNames = new Set(discovered.flat().map((skill) => skill.name));
  let selectedNames = null;

  if (only) {
    const releaseCategories = new Set(
      discovered.flat().map((skill) => skill.category).filter(Boolean)
    );
    if (!releaseCategories.has(only)) {
      const available = [...releaseCategories].sort().join(", ") || "none";
      return selectionFailure(`未知分类 '${only}'（可选: ${available}）`);
    }
    selectedNames = new Set(
      discovered.flat().filter((skill) => skill.category === only).map((skill) => skill.name)
    );
  } else if (skillNames) {
    selectedNames = new Set(skillNames);
    const unknown = [...selectedNames].filter((name) => !availableNames.has(name));
    if (unknown.length > 0) return selectionFailure(`未知技能: ${unknown.join(", ")}`);
  }

  // Set exclusion happens BEFORE the byName map: a filtered-out skill never
  // enters the selection, so clash detection sees only what will be installed.
  const visible = discovered.map((skills) =>
    only
      ? skills.filter((skill) => skill.category === only)
      : selectedNames
      ? skills.filter((skill) => selectedNames.has(skill.name))
      : excluded.size > 0
        ? skills.filter((skill) => !skill.category || !excluded.has(skill.category))
        : skills
  );

  const byName = new Map();
  const byIdentity = new Map();
  const clashes = [];
  for (const skills of visible) {
    for (const skill of skills) {
      const identity = skill.name.normalize("NFC").toLowerCase();
      if (byIdentity.has(identity)) {
        clashes.push(`${skill.name}:\n  ${byIdentity.get(identity).dir}\n  ${skill.dir}`);
      } else {
        byName.set(skill.name, skill);
        byIdentity.set(identity, skill);
      }
    }
  }

  if (clashes.length) return selectionFailure(`技能安装名冲突，安装目录未改动：\n${clashes.join("\n")}`);

  const sshLink = byName.get("windows-ssh-link");
  if (sshLink && process.platform === "win32") {
    const check = spawnSync(process.execPath, [join(sshLink.dir, "scripts", "check-install.mjs")], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 70000,
    });
    if (check.status !== 0) {
      const detail = check.error?.message || check.stderr?.trim() || "未取得检查结果";
      return selectionFailure("windows-ssh-link 安装前检查失败，安装目录未改动。\n" + detail);
    }
  }

  const all = only || skillNames ? [...byName.values()] : discovered.flat();
  const result = copyBatch({ all, target, dryRun, selected: byName.keys(), cache,
    verb: only || skillNames ? "install" : "sync-set" });
  const lines = result.created.map(name => name + "  <-  " + relative(labelBase, byName.get(name).dir));
  console.log("created (" + lines.length + "):\n" + lines.map(line => "  " + line).join("\n"));
  report(result, dryRun);
  return result;
}

function report(result, dryRun) {
  for (const { name, reason } of result.skipped) console.warn("跳过 " + name + " · " + reason);
  for (const failure of result.failures) console.error(failure);
  console.log(dryRun ? "预览" : "执行", "更新", result.repaired.join(", "), "保留", result.kept.length,
    "移除", result.removed.join(", "), "复制字节", result.bytesCopied);
}

function selectionFailure(message) {
  console.error("ERROR: " + message);
  return { created: [], kept: [], repaired: [], removed: [], skipped: [], failures: [message] };
}

export function uninstallSkills({ sources = repoSources, target, dryRun = false, cache }) {
  const all = sources.flatMap(source => discoverSkills(source));
  const result = copyBatch({ target, all, selected: all.map(s => s.name), verb: "uninstall", dryRun, cache });
  report(result, dryRun);
  return result;
}
