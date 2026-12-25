import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { posix, win32 } from "node:path";
import { fileId, normalizePathForCompare, physicalPath } from "./skill-paths.mjs";

export function userHome(env = process.env, platform = process.platform) {
  if (env === process.env) return process.env.PARKING_AGENTS_HOME || homedir();
  const explicit = env?.PARKING_AGENTS_HOME?.trim();
  if (explicit) return explicit;
  const primary = platform === "win32" ? env?.USERPROFILE?.trim() || env?.HOME?.trim() : env?.HOME?.trim() || env?.USERPROFILE?.trim();
  return primary || homedir();
}

export function stripWinDevicePrefix(raw) {
  const s = String(raw);
  if (/^(?:\\\\\?|\\\?\?)\\UNC\\/i.test(s)) {
    return "\\\\" + s.replace(/^(?:\\\\\?|\\\?\?)\\UNC\\/i, "");
  }
  return s.replace(/^(?:\\\\\?|\\\?\?)\\/, "");
}

const trimSlash = (p) => {
  const s = String(p);
  if (/^[a-zA-Z]:[\\/]?$/.test(s)) return s.slice(0, 2) + "/";
  if (s === "/" || s === "\\") return "/";
  return s.replace(/[\\/]+$/, "");
};
const toPosixPath = (p) => trimSlash(stripWinDevicePrefix(p).replace(/\\/g, "/"));

export function normalizeLocationKey(p, platform = process.platform) {
  const posix = toPosixPath(p);
  return platform === "win32" ? posix.toLowerCase() : posix;
}

export function displayHomePath(p, home = userHome()) {
  const h = toPosixPath(home);
  const full = toPosixPath(p);
  if (full.toLowerCase() === h.toLowerCase()) return "~";
  if (full.toLowerCase().startsWith(h.toLowerCase() + "/")) {
    return "~" + full.slice(h.length);
  }
  return full;
}

function isWinStylePath(p) {
  const s = String(p ?? "");
  return /^[a-zA-Z]:[\\/]/.test(s) || /^\\\\[^\\]+\\[^\\]+/.test(s) || s.includes("\\");
}

function isPosixStylePath(p) {
  const s = String(p ?? "");
  return s.startsWith("/") && !s.startsWith("//");
}

function pathOpsFor(platform, samplePath = "") {
  if (isWinStylePath(samplePath)) return win32;
  if (isPosixStylePath(samplePath) && platform !== "win32") return posix;
  return platform === "win32" ? win32 : posix;
}

function isAnyAbsolute(cleaned) {
  return (
    cleaned.startsWith("/") ||
    /^[a-zA-Z]:[\\/]/.test(cleaned) ||
    /^\\\\[^\\]+\\[^\\]+/.test(cleaned)
  );
}

function resolveContext(homeOrOptions, maybeOptions) {
  const hasObjFirst = typeof homeOrOptions === "object" && homeOrOptions !== null;
  const opts = (hasObjFirst ? homeOrOptions : maybeOptions) ?? {};
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;
  const explicitHome = hasObjFirst ? opts.home : homeOrOptions;
  const home = explicitHome ?? userHome(env, platform);
  return { home, platform, env, appDirs: opts.appDirs };
}

function expandPath(raw, home = userHome(), platform = process.platform) {
  if (!raw) return null;
  const cleaned = stripWinDevicePrefix(raw);
  const ops = pathOpsFor(platform, home || cleaned);
  if (cleaned === "~") return home;
  if (cleaned.startsWith("~/") || cleaned.startsWith("~\\")) return ops.join(home, cleaned.slice(2));
  if (/^\\\\[^\\]+\\[^\\]+/.test(cleaned)) return cleaned;
  return isAnyAbsolute(cleaned) ? cleaned : ops.resolve(home, cleaned);
}

export function resolveConfigRoot(
  { defaultSegments, envVars = [], envFileVars = [], xdgSubpath = null },
  homeOrOptions,
  maybeOptions,
) {
  const { home, platform, env } = resolveContext(homeOrOptions, maybeOptions);
  const ops = pathOpsFor(platform, home);
  for (const name of envVars) {
    const val = env?.[name]?.trim();
    if (val) return { dir: expandPath(val, home, platform), viaEnv: name };
  }
  for (const name of envFileVars) {
    const val = env?.[name]?.trim();
    if (val) {
      const expanded = expandPath(val, home, platform);
      return { dir: pathOpsFor(platform, expanded).dirname(expanded), viaEnv: name };
    }
  }
  if (xdgSubpath) {
    const xdg = env?.XDG_CONFIG_HOME?.trim();
    if (xdg) {
      const xdgBase = expandPath(xdg, home, platform);
      return { dir: pathOpsFor(platform, xdgBase).join(xdgBase, ...xdgSubpath), viaEnv: "XDG_CONFIG_HOME" };
    }
  }
  return { dir: ops.join(home, ...defaultSegments), viaEnv: null };
}

/**
 * 所有可扫描/可安装的技能目录。
 * 共享目录 id 为 "shared"（兼容历史别名 "agents"）。
 */
export const SKILL_LOCATIONS = [
  {
    id: "shared",
    aliases: ["agents"],
    label: "共享目录 (~/.agents/skills)",
    shortLabel: "共享",
    defaultSegments: [".agents", "skills"],
    shared: true,
    cliTarget: "agents",
  },
  {
    id: "claude",
    label: "~/.claude/skills",
    shortLabel: "Claude",
    root: { defaultSegments: [".claude"], envVars: ["CLAUDE_CONFIG_DIR"] },
    subpath: ["skills"],
    shared: false,
    cliTarget: "claude",
  },
  {
    id: "codex",
    label: "~/.codex/skills",
    shortLabel: "Codex 私有",
    root: { defaultSegments: [".codex"], envVars: ["CODEX_HOME"] },
    subpath: ["skills"],
    shared: false,
  },
  {
    id: "cursor",
    label: "~/.cursor/skills",
    shortLabel: "Cursor 私有",
    root: { defaultSegments: [".cursor"], envVars: ["CURSOR_CONFIG_DIR"] },
    subpath: ["skills"],
    shared: false,
  },
  {
    id: "copilot",
    label: "~/.copilot/skills",
    shortLabel: "Copilot 私有",
    root: { defaultSegments: [".copilot"], envVars: ["COPILOT_HOME"] },
    subpath: ["skills"],
    shared: false,
  },
  {
    id: "opencode",
    label: "~/.config/opencode/skills",
    shortLabel: "OpenCode 私有",
    root: {
      defaultSegments: [".config", "opencode"],
      envVars: ["OPENCODE_CONFIG_DIR"],
      envFileVars: ["OPENCODE_CONFIG"],
      xdgSubpath: ["opencode"],
    },
    subpath: ["skills"],
    shared: false,
  },
  {
    id: "pi",
    label: "~/.pi/agent/skills",
    shortLabel: "Pi 私有",
    root: { defaultSegments: [".pi", "agent"], envVars: ["PI_CODING_AGENT_DIR"] },
    subpath: ["skills"],
    shared: false,
  },
  {
    id: "kimi",
    label: "~/.kimi-code/skills",
    shortLabel: "Kimi 私有",
    root: { defaultSegments: [".kimi-code"], envVars: ["KIMI_CODE_HOME"] },
    subpath: ["skills"],
    shared: false,
  },
  {
    id: "gemini-cli",
    label: "~/.gemini/skills",
    shortLabel: "Gemini CLI 私有",
    root: { defaultSegments: [".gemini"], envVars: ["GEMINI_CLI_HOME"] },
    subpath: ["skills"],
    shared: false,
  },
  {
    id: "antigravity",
    aliases: ["gemini"],
    label: "~/.gemini/config/skills",
    shortLabel: "Antigravity",
    defaultSegments: [".gemini", "config", "skills"],
    shared: false,
    cliTarget: "gemini",
  },
  {
    id: "zcode",
    label: "~/.zcode/skills",
    shortLabel: "ZCode 私有",
    defaultSegments: [".zcode", "skills"],
    shared: false,
  },
  {
    id: "grok",
    label: "~/.grok/skills",
    shortLabel: "Grok 私有",
    root: { defaultSegments: [".grok"], envVars: ["GROK_HOME"] },
    subpath: ["skills"],
    shared: false,
  },
  {
    id: "workbuddy",
    label: "~/.workbuddy/skills",
    shortLabel: "WorkBuddy",
    defaultSegments: [".workbuddy", "skills"],
    shared: false,
    cliTarget: "workbuddy",
  },
  {
    id: "codebuddy",
    label: "~/.codebuddy/skills",
    shortLabel: "CodeBuddy",
    root: { defaultSegments: [".codebuddy"], envVars: ["CODEBUDDY_CONFIG_DIR"] },
    subpath: ["skills"],
    shared: false,
  },
  {
    id: "trae",
    label: "~/.trae/skills",
    shortLabel: "Trae",
    defaultSegments: [".trae", "skills"],
    shared: false,
  },
  {
    id: "trae-cn",
    label: "~/.trae-cn/skills",
    shortLabel: "Trae CN",
    defaultSegments: [".trae-cn", "skills"],
    shared: false,
  },
  {
    id: "qoder",
    label: "~/.qoder/skills",
    shortLabel: "Qoder",
    defaultSegments: [".qoder", "skills"],
    shared: false,
  },
  {
    id: "qoder-cn",
    label: "~/.qoder-cn/skills",
    shortLabel: "Qoder CN",
    defaultSegments: [".qoder-cn", "skills"],
    shared: false,
  },
  {
    id: "lingma",
    label: "~/.lingma/skills",
    shortLabel: "通义灵码",
    defaultSegments: [".lingma", "skills"],
    shared: false,
  },
  {
    id: "windsurf",
    label: "~/.codeium/windsurf/skills",
    shortLabel: "Windsurf",
    defaultSegments: [".codeium", "windsurf", "skills"],
    shared: false,
  },
];

const LOCATION_BY_ID = new Map();
for (const loc of SKILL_LOCATIONS) {
  LOCATION_BY_ID.set(loc.id, loc);
  for (const alias of loc.aliases ?? []) LOCATION_BY_ID.set(alias, loc);
}

export function findSkillLocation(id) {
  return LOCATION_BY_ID.get(id) ?? null;
}

export function resolveLocationInfo(locOrId, homeOrOptions, maybeOptions) {
  const { home, platform, env } = resolveContext(homeOrOptions, maybeOptions);
  const loc = typeof locOrId === "string" ? findSkillLocation(locOrId) : locOrId;
  if (!loc) throw new Error(`未知技能目录: ${locOrId}`);
  let path;
  let viaEnv = null;
  if (loc.root) {
    const resolved = resolveConfigRoot(loc.root, home, { platform, env });
    path = pathOpsFor(platform, resolved.dir).join(resolved.dir, ...(loc.subpath ?? []));
    viaEnv = resolved.viaEnv;
  } else {
    path = pathOpsFor(platform, home).join(home, ...loc.defaultSegments);
  }
  return {
    id: loc.id,
    label: loc.label,
    shortLabel: loc.shortLabel ?? loc.label,
    path,
    display: displayHomePath(path, home),
    normalizedKey: normalizeLocationKey(path, platform),
    viaEnv,
    shared: Boolean(loc.shared),
    cliTarget: loc.cliTarget ?? null,
  };
}

export function resolveLocationPath(locOrId, homeOrOptions, maybeOptions) {
  return resolveLocationInfo(locOrId, homeOrOptions, maybeOptions).path;
}

const RAW_AGENTS = [
  {
    id: "claude",
    name: "Claude Code",
    market: "intl",
    writeMode: "own",
    ownLocationId: "claude",
    upstreamWrite: "own",
    optIn: false,
    evidenceLevel: "verified",
    confidence: "verified",
    configRoot: { defaultSegments: [".claude"], envVars: ["CLAUDE_CONFIG_DIR"] },
    detectPaths: [[".claude"]],
    winAppData: [["Claude Code"]],
    winLocalAppData: [["claude-cli-nodejs"]],
    reads: [{ locationId: "claude", conditional: null, shadowsShared: false }],
    skillNote: "只读 ~/.claude/skills，不读共享目录。",
    decisionNote: null,
    instructionFiles: [
      {
        id: "claude-md",
        label: "CLAUDE.md",
        rel: ["CLAUDE.md"],
        role: "primary",
        note: "用户级全局指令；另有 ~/.claude/rules/**/*.md 规则目录。",
      },
    ],
    evidence: [
      "https://code.claude.com/docs/en/skills",
      "https://code.claude.com/docs/en/memory",
    ],
  },
  {
    id: "codex",
    name: "Codex",
    market: "intl",
    writeMode: "shared",
    ownLocationId: "codex",
    upstreamWrite: "shared",
    optIn: false,
    evidenceLevel: "verified",
    confidence: "verified",
    configRoot: { defaultSegments: [".codex"], envVars: ["CODEX_HOME"] },
    detectPaths: [[".codex"]],
    detectAbsPosix: ["/etc/codex"],
    darwinApps: ["Codex.app"],
    winAppData: [["Codex"]],
    reads: [
      { locationId: "codex", conditional: null, shadowsShared: false },
      { locationId: "shared", conditional: null, shadowsShared: false },
    ],
    skillNote: "同时读取 ~/.codex/skills 与 ~/.agents/skills；私有目录仅用于识别历史安装，不再双写。",
    decisionNote: null,
    instructionFiles: [
      {
        id: "agents-md",
        label: "AGENTS.md",
        rel: ["AGENTS.md"],
        role: "primary",
      },
    ],
    evidence: [
      "https://developers.openai.com/codex/skills",
      "https://developers.openai.com/codex/guides/agents-md",
    ],
  },
  {
    id: "cursor",
    name: "Cursor",
    market: "intl",
    writeMode: "shared",
    ownLocationId: "cursor",
    upstreamWrite: "shared",
    optIn: false,
    evidenceLevel: "local",
    confidence: "local-only",
    configRoot: { defaultSegments: [".cursor"], envVars: ["CURSOR_CONFIG_DIR"] },
    detectPaths: [[".cursor"]],
    darwinApps: ["Cursor.app"],
    winAppData: [["Cursor"]],
    winLocalAppData: [["cursor-agent"], ["Programs", "cursor", "Cursor.exe"]],
    reads: [
      { locationId: "cursor", conditional: null, shadowsShared: false },
      { locationId: "shared", conditional: null, shadowsShared: false },
      { locationId: "claude", conditional: null, shadowsShared: false },
      { locationId: "codex", conditional: null, shadowsShared: false },
      { locationId: "grok", conditional: null, shadowsShared: false },
    ],
    skillNote: "cursor-agent 除 ~/.cursor/skills 外，还扫描 ~/.agents、~/.claude、~/.codex、~/.grok 的技能目录。",
    promptNote: "Cursor 的用户级 User Rules 存在 IDE 内部数据库中，没有独立的用户级 Markdown 文件可编辑。",
    decisionNote: null,
    instructionFiles: [],
    evidence: [
      "本机 cursor-agent 2026.12.04 包核实技能目录列表",
      "https://docs.cursor.com/context/rules",
    ],
  },
  {
    id: "copilot",
    name: "GitHub Copilot CLI",
    market: "intl",
    writeMode: "shared",
    ownLocationId: "copilot",
    upstreamWrite: "shared",
    optIn: false,
    evidenceLevel: "verified",
    confidence: "verified",
    configRoot: { defaultSegments: [".copilot"], envVars: ["COPILOT_HOME"] },
    detectPaths: [[".copilot"]],
    reads: [
      { locationId: "copilot", conditional: null, shadowsShared: false },
      { locationId: "shared", conditional: null, shadowsShared: false },
    ],
    skillNote: "读取 ~/.copilot/skills、~/.agents/skills 及 COPILOT_SKILLS_DIRS。",
    decisionNote: null,
    instructionFiles: [
      {
        id: "copilot-instructions-md",
        label: "copilot-instructions.md",
        rel: ["copilot-instructions.md"],
        role: "primary",
        note: "另有 ~/.copilot/instructions/**/*.instructions.md 目录。",
      },
    ],
    evidence: [
      "https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference#skills-reference",
    ],
  },
  {
    id: "opencode",
    name: "OpenCode",
    market: "intl",
    writeMode: "shared",
    ownLocationId: "opencode",
    upstreamWrite: "shared",
    optIn: false,
    evidenceLevel: "verified",
    confidence: "verified",
    configRoot: {
      defaultSegments: [".config", "opencode"],
      envVars: ["OPENCODE_CONFIG_DIR"],
      envFileVars: ["OPENCODE_CONFIG"],
      xdgSubpath: ["opencode"],
    },
    detectPaths: [[".config", "opencode"]],
    reads: [
      { locationId: "opencode", conditional: null, shadowsShared: false },
      { locationId: "shared", conditional: null, shadowsShared: false },
      { locationId: "claude", conditional: "官方文档列出兼容 ~/.claude/skills", shadowsShared: false },
    ],
    skillNote: "配置根：OPENCODE_CONFIG_DIR → $XDG_CONFIG_HOME/opencode → ~/.config/opencode。",
    decisionNote: null,
    instructionFiles: [
      {
        id: "agents-md",
        label: "AGENTS.md",
        rel: ["AGENTS.md"],
        role: "primary",
        note: "也可在 opencode.json 的 instructions 字段里追加引用其他文件。",
      },
    ],
    evidence: ["https://opencode.ai/v2/docs/skills", "https://opencode.ai/docs/rules"],
  },
  {
    id: "pi",
    name: "Pi",
    market: "intl",
    writeMode: "shared",
    ownLocationId: "pi",
    upstreamWrite: "shared",
    optIn: false,
    evidenceLevel: "verified",
    confidence: "verified",
    configRoot: { defaultSegments: [".pi", "agent"], envVars: ["PI_CODING_AGENT_DIR"] },
    detectPaths: [[".pi", "agent"]],
    reads: [
      { locationId: "pi", conditional: null, shadowsShared: false },
      { locationId: "shared", conditional: null, shadowsShared: false },
    ],
    skillNote: "读取 ~/.pi/agent/skills 与 ~/.agents/skills。",
    decisionNote: null,
    instructionFiles: [
      { id: "agents-md", label: "AGENTS.md", rel: ["AGENTS.md"], role: "primary" },
    ],
    evidence: [
      "https://github.com/badlogic/pi-mono/blob/53fa77c/packages/coding-agent/docs/skills.md",
    ],
  },
  {
    id: "gemini-cli",
    name: "Gemini CLI",
    market: "intl",
    writeMode: "shared",
    ownLocationId: "gemini-cli",
    upstreamWrite: "shared",
    optIn: false,
    evidenceLevel: "doc",
    confidence: "unverified",
    configRoot: { defaultSegments: [".gemini"], envVars: ["GEMINI_CLI_HOME"] },
    detectPaths: [[".gemini", "settings.json"]],
    envDetectSubpath: ["settings.json"],
    reads: [
      { locationId: "gemini-cli", conditional: null, shadowsShared: false },
      { locationId: "shared", conditional: null, shadowsShared: false },
    ],
    skillNote: "读取 ~/.gemini/skills 与 ~/.agents/skills。",
    decisionNote: null,
    instructionFiles: [
      {
        id: "gemini-md",
        label: "GEMINI.md",
        rel: ["GEMINI.md"],
        role: "primary",
        note: "Google 系公约数全局指令文件：Gemini CLI 与 Antigravity / agy 均读取 ~/.gemini/GEMINI.md。",
      },
    ],
    evidence: ["https://geminicli.com/docs/cli/skills/"],
  },
  {
    id: "antigravity",
    name: "Antigravity / agy",
    market: "intl",
    writeMode: "shared",
    ownLocationId: "antigravity",
    upstreamWrite: "own",
    optIn: false,
    evidenceLevel: "verified",
    confidence: "verified",
    configRoot: { defaultSegments: [".gemini", "config"] },
    detectPaths: [[".gemini", "config"], [".gemini", "antigravity"], [".gemini", "antigravity-cli"]],
    darwinApps: ["Antigravity.app"],
    winAppData: [["Antigravity"]],
    winLocalAppData: [["Programs", "antigravity", "Antigravity.exe"]],
    reads: [
      { locationId: "antigravity", conditional: null, shadowsShared: false },
      { locationId: "shared", conditional: null, shadowsShared: true },
    ],
    skillNote: "IDE 与 agy CLI 均支持全局直读 ~/.agents/skills，同时也读取 ~/.gemini/config/skills（同名时私有优先）。",
    promptNote: "与 Gemini CLI 取公约数统一管理 ~/.gemini/GEMINI.md（agy.exe 证实同时支持 ~/.gemini/ 与 ~/.gemini/config/ 下的 GEMINI.md / AGENTS.md 并自动去重）。",
    decisionNote: "本机实测确认直读 ~/.agents/skills，本仓统一只写共享目录去重；上游 skills@1.10.1 仍标 globalReadsCanonical:false 写 ~/.gemini/config/skills。",
    instructionFiles: [
      {
        id: "gemini-md",
        label: "GEMINI.md",
        rel: [".gemini", "GEMINI.md"],
        fromHome: true,
        role: "primary",
        note: "Google 系公约数全局指令文件：Gemini CLI 与 Antigravity / agy 均读取 ~/.gemini/GEMINI.md。",
      },
    ],
    evidence: ["本机实测确认 agy 直接读取 ~/.agents/skills", "本机 agy.exe 1.5.27 内嵌文档与更新日志核实"],
  },
  {
    id: "zcode",
    name: "ZCode",
    market: "cn",
    writeMode: "shared",
    ownLocationId: "zcode",
    upstreamWrite: "own",
    optIn: false,
    evidenceLevel: "local",
    confidence: "verified-local",
    configRoot: { defaultSegments: [".zcode"] },
    detectPaths: [[".zcode"]],
    darwinApps: ["ZCode.app"],
    detectAbsDarwin: ["/Applications/ZCode.app"],
    winAppData: [["ZCode"]],
    reads: [
      { locationId: "zcode", conditional: null, shadowsShared: false },
      { locationId: "shared", conditional: null, shadowsShared: false },
    ],
    skillNote: "读取 ~/.zcode/skills 与 ~/.agents/skills。",
    decisionNote: "上游写 ~/.zcode/skills；本机 app.asar 证实读共享，双写会重复加载，故只写共享。",
    instructionFiles: [
      { id: "agents-md", label: "AGENTS.md", rel: ["AGENTS.md"], role: "primary" },
    ],
    evidence: ["本机 ZCode app.asar 核实：~/.zcode/skills、~/.agents/skills、~/.zcode/AGENTS.md"],
  },
  {
    id: "kimi",
    name: "Kimi Code",
    market: "cn",
    writeMode: "shared",
    ownLocationId: "kimi",
    upstreamWrite: "shared",
    optIn: false,
    evidenceLevel: "local",
    confidence: "local-only",
    configRoot: { defaultSegments: [".kimi-code"], envVars: ["KIMI_CODE_HOME"] },
    detectPaths: [[".kimi-code"], [".kimi"]],
    reads: [
      { locationId: "kimi", conditional: null, shadowsShared: false },
      { locationId: "shared", conditional: null, shadowsShared: false },
    ],
    skillNote: "读取 ~/.kimi-code/skills 与 ~/.agents/skills。",
    decisionNote: null,
    readsSharedAgentsMd: true,
    instructionFiles: [
      {
        id: "agents-md",
        label: "AGENTS.md",
        rel: ["AGENTS.md"],
        role: "primary",
        note: "同时共享读取 ~/.agents/AGENTS.md。",
      },
    ],
    evidence: ["本机 kimi.exe 二进制核实"],
  },
  {
    id: "grok",
    name: "Grok Build",
    market: "intl",
    writeMode: "shared",
    ownLocationId: "grok",
    upstreamWrite: "own",
    optIn: false,
    evidenceLevel: "verified",
    confidence: "verified",
    configRoot: { defaultSegments: [".grok"], envVars: ["GROK_HOME"] },
    detectPaths: [[".grok"]],
    reads: [
      { locationId: "grok", conditional: null, shadowsShared: false },
      { locationId: "shared", conditional: null, shadowsShared: false },
      { locationId: "claude", conditional: "兼容开关", shadowsShared: false },
      { locationId: "cursor", conditional: "兼容开关", shadowsShared: false },
    ],
    skillNote: "读取 ~/.grok/skills、~/.agents/skills，以及兼容开关下的 ~/.claude/skills 与 ~/.cursor/skills。",
    promptNote: "Grok 使用 ~/.grok/rules/*.md，暂无单一顶层 AGENTS.md 核实依据。",
    decisionNote: "上游写 ~/.grok/skills；官方文档+本机证实读共享，只写共享。",
    instructionFiles: [],
    evidence: ["https://docs.x.ai/build/features/skills-plugins-marketplaces"],
  },
  {
    id: "workbuddy",
    name: "WorkBuddy",
    market: "cn",
    writeMode: "own",
    ownLocationId: "workbuddy",
    upstreamWrite: "absent",
    optIn: false,
    evidenceLevel: "faq",
    confidence: "verified-local",
    configRoot: { defaultSegments: [".workbuddy"] },
    detectPaths: [[".workbuddy", "skills"]],
    darwinApps: ["WorkBuddy.app"],
    winAppData: [["WorkBuddy"]],
    reads: [{ locationId: "workbuddy", conditional: null, shadowsShared: false }],
    skillNote: "上游未收录；是否兼读 ~/.agents/skills 未核实，保守写入专属目录。",
    promptNote: "本机 ~/.workbuddy/ 下存在 SOUL.md / USER.md 等，官方未确认通用 System Prompt 契约，暂不开放盲写。",
    decisionNote: null,
    instructionFiles: [],
    evidence: ["https://www.workbuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/FAQ"],
  },
  {
    id: "codebuddy",
    name: "CodeBuddy",
    market: "cn",
    writeMode: "own",
    ownLocationId: "codebuddy",
    upstreamWrite: "own",
    optIn: true,
    evidenceLevel: "upstream",
    confidence: "unverified",
    configRoot: { defaultSegments: [".codebuddy"], envVars: ["CODEBUDDY_CONFIG_DIR"] },
    detectPaths: [[".codebuddy"]],
    reads: [{ locationId: "codebuddy", conditional: null, shadowsShared: false }],
    skillNote: "上游登记写 ~/.codebuddy/skills；未实机核实，默认不勾需手动启用。",
    decisionNote: null,
    instructionFiles: [
      {
        id: "codebuddy-md",
        label: "CODEBUDDY.md",
        rel: ["CODEBUDDY.md"],
        role: "primary",
        note: "路径来自公开文档摘要，尚未从二进制复核。",
      },
    ],
    evidence: ["skills@1.10.1 上游登记表"],
  },
  {
    id: "trae",
    name: "Trae",
    market: "intl",
    writeMode: "own",
    ownLocationId: "trae",
    upstreamWrite: "own",
    optIn: true,
    evidenceLevel: "upstream",
    confidence: "unverified",
    configRoot: { defaultSegments: [".trae"] },
    detectPaths: [[".trae"]],
    darwinApps: ["Trae.app"],
    winAppData: [["Trae"]],
    reads: [{ locationId: "trae", conditional: null, shadowsShared: false }],
    skillNote: "上游登记写 ~/.trae/skills；未实机核实，默认不勾需手动启用。",
    decisionNote: null,
    instructionFiles: [],
    evidence: ["skills@1.10.1 上游登记表"],
  },
  {
    id: "trae-cn",
    name: "Trae CN",
    market: "cn",
    writeMode: "own",
    ownLocationId: "trae-cn",
    upstreamWrite: "own",
    optIn: true,
    evidenceLevel: "upstream",
    confidence: "unverified",
    configRoot: { defaultSegments: [".trae-cn"] },
    detectPaths: [[".trae-cn"]],
    darwinApps: ["Trae CN.app"],
    winAppData: [["Trae CN"]],
    reads: [{ locationId: "trae-cn", conditional: null, shadowsShared: false }],
    skillNote: "上游登记写 ~/.trae-cn/skills；未实机核实，默认不勾需手动启用。",
    decisionNote: null,
    instructionFiles: [],
    evidence: ["skills@1.10.1 上游登记表"],
  },
  {
    id: "qoder",
    name: "Qoder",
    market: "intl",
    writeMode: "own",
    ownLocationId: "qoder",
    upstreamWrite: "own",
    optIn: true,
    evidenceLevel: "upstream",
    confidence: "unverified",
    configRoot: { defaultSegments: [".qoder"] },
    detectPaths: [[".qoder"]],
    reads: [{ locationId: "qoder", conditional: null, shadowsShared: false }],
    skillNote: "上游登记写 ~/.qoder/skills；未实机核实，默认不勾需手动启用。",
    decisionNote: null,
    instructionFiles: [],
    evidence: ["skills@1.10.1 上游登记表"],
  },
  {
    id: "qoder-cn",
    name: "Qoder CN",
    market: "cn",
    writeMode: "own",
    ownLocationId: "qoder-cn",
    upstreamWrite: "own",
    optIn: true,
    evidenceLevel: "upstream",
    confidence: "unverified",
    configRoot: { defaultSegments: [".qoder-cn"] },
    detectPaths: [[".qoder-cn"]],
    reads: [{ locationId: "qoder-cn", conditional: null, shadowsShared: false }],
    skillNote: "上游登记写 ~/.qoder-cn/skills；未实机核实，默认不勾需手动启用。",
    decisionNote: null,
    instructionFiles: [],
    evidence: ["skills@1.10.1 上游登记表"],
  },
  {
    id: "lingma",
    name: "通义灵码 Lingma",
    market: "cn",
    writeMode: "own",
    ownLocationId: "lingma",
    upstreamWrite: "own",
    optIn: true,
    evidenceLevel: "upstream",
    confidence: "unverified",
    configRoot: { defaultSegments: [".lingma"] },
    detectPaths: [[".lingma"]],
    reads: [{ locationId: "lingma", conditional: null, shadowsShared: false }],
    skillNote: "上游登记写 ~/.lingma/skills；未实机核实，默认不勾需手动启用。",
    decisionNote: null,
    instructionFiles: [],
    evidence: ["skills@1.10.1 上游登记表"],
  },
  {
    id: "windsurf",
    name: "Windsurf",
    market: "intl",
    writeMode: "own",
    ownLocationId: "windsurf",
    upstreamWrite: "own",
    optIn: true,
    evidenceLevel: "upstream",
    confidence: "unverified",
    configRoot: { defaultSegments: [".codeium", "windsurf"] },
    detectPaths: [[".codeium", "windsurf"]],
    darwinApps: ["Windsurf.app"],
    winAppData: [["Windsurf"]],
    reads: [{ locationId: "windsurf", conditional: null, shadowsShared: false }],
    skillNote: "上游登记写 ~/.codeium/windsurf/skills；未实机核实，默认不勾需手动启用。",
    decisionNote: null,
    instructionFiles: [],
    evidence: ["skills@1.10.1 上游登记表"],
  },
];

export const AGENTS = RAW_AGENTS.map((agent) => ({
  ...agent,
  skillLocations: agent.reads.map((r) => r.locationId),
}));
export const SHARED_PROMPT_AGENTS = [
  {
    id: "shared-agents",
    name: "共享 ~/.agents",
    configRoot: { defaultSegments: [".agents"] },
    readers: ["kimi"],
    instructionFiles: [
      {
        id: "agents-md",
        label: "AGENTS.md",
        rel: ["AGENTS.md"],
        role: "primary",
        note: "跨宿主共享全局指令。本机二进制与源码实测：目前仅 Kimi Code 会共享读取此文件；Claude / Codex / Pi / OpenCode / agy / ZCode / Copilot CLI 仅读取各自专属全局指令文件。",
      },
    ],
  },
];

const AGENT_BY_ID = new Map(AGENTS.map((a) => [a.id, a]));
if (AGENT_BY_ID.has("claude")) AGENT_BY_ID.set("claude-code", AGENT_BY_ID.get("claude"));
const PROMPT_AGENT_BY_ID = new Map([
  ...AGENT_BY_ID.entries(),
  ...SHARED_PROMPT_AGENTS.map((a) => [a.id, a]),
]);

export function findAgent(id) {
  return AGENT_BY_ID.get(id) ?? null;
}

export function findPromptAgent(id) {
  return PROMPT_AGENT_BY_ID.get(id) ?? null;
}

export function resolveInstructionPath(agent, file, homeOrOptions, maybeOptions) {
  const { home, platform, env } = resolveContext(homeOrOptions, maybeOptions);
  if (file.fromHome) return pathOpsFor(platform, home).join(home, ...file.rel);
  const { dir } = resolveConfigRoot(agent.configRoot, home, { platform, env });
  return pathOpsFor(platform, dir).join(dir, ...file.rel);
}

/**
 * 检测本机是否安装/使用该 Agent。
 * 支持注入 `{ platform, env, appDirs }` 以便在任意操作系统确定性单测 Windows 与 macOS 探测信号。
 * 优先检查显式环境变量指向的路径；否则依次检查 detectPaths 与平台特定安装目录（macOS `.app` / Windows `%APPDATA%`）。
 */
export function detectAgent(agent, homeOrOptions, maybeOptions) {
  const { home, platform, env, appDirs } = resolveContext(homeOrOptions, maybeOptions);
  const homeOps = pathOpsFor(platform, home);
  const isSandboxed = Boolean(env?.PARKING_AGENTS_HOME?.trim());

  const { dir, viaEnv } = resolveConfigRoot(agent.configRoot, home, { platform, env });
  if (viaEnv) {
    const probe = agent.envDetectSubpath ? pathOpsFor(platform, dir).join(dir, ...agent.envDetectSubpath) : dir;
    if (existsSync(probe)) {
      return {
        detected: true,
        reason: `${displayHomePath(probe, home)}（${viaEnv}）`,
        signal: displayHomePath(probe, home),
        viaEnv,
      };
    }
  }
  for (const segs of agent.detectPaths ?? []) {
    const p = homeOps.join(home, ...segs);
    if (existsSync(p)) {
      const sig = `~/${segs.join("/")}`;
      return { detected: true, reason: sig, signal: sig, viaEnv: null };
    }
  }
  if (platform !== "win32" && !isSandboxed && !Array.isArray(appDirs)) {
    for (const abs of agent.detectAbsPosix ?? []) {
      if (existsSync(abs)) return { detected: true, reason: abs, signal: abs, viaEnv: null };
    }
  }
  if (platform === "darwin") {
    const effectiveAppDirs = Array.isArray(appDirs)
      ? appDirs
      : isSandboxed
        ? [homeOps.join(home, "Applications")]
        : ["/Applications", homeOps.join(home, "Applications")];
    for (const appDir of effectiveAppDirs) {
      if (!appDir) continue;
      const appOps = pathOpsFor(platform, appDir);
      for (const appName of agent.darwinApps ?? []) {
        const p = appOps.join(appDir, appName);
        if (existsSync(p)) {
          const sig = displayHomePath(p, home);
          return { detected: true, reason: sig, signal: sig, viaEnv: null };
        }
      }
    }
    if (!Array.isArray(appDirs) && !isSandboxed) {
      for (const abs of agent.detectAbsDarwin ?? []) {
        if (existsSync(abs)) return { detected: true, reason: abs, signal: abs, viaEnv: null };
      }
    }
  }
  if (platform === "win32") {
    const isInsideHome = (candidate) => {
      if (!candidate) return false;
      const h = toPosixPath(home).toLowerCase();
      const c = toPosixPath(candidate).toLowerCase();
      return c === h || c.startsWith(h + "/");
    };
    const rawAppData = env?.APPDATA?.trim();
    const useExplicitAppData = Boolean(rawAppData && (!isSandboxed || isInsideHome(rawAppData)));
    const roamingDir = useExplicitAppData
      ? expandPath(rawAppData, home, platform)
      : homeOps.join(home, "AppData", "Roaming");
    for (const segs of agent.winAppData ?? []) {
      const p = pathOpsFor(platform, roamingDir).join(roamingDir, ...segs);
      if (existsSync(p)) {
        const sig = displayHomePath(p, home);
        return {
          detected: true,
          reason: useExplicitAppData ? `${sig}（APPDATA）` : sig,
          signal: sig,
          viaEnv: useExplicitAppData ? "APPDATA" : null,
        };
      }
    }

    const rawLocalAppData = env?.LOCALAPPDATA?.trim();
    const useExplicitLocalAppData = Boolean(rawLocalAppData && (!isSandboxed || isInsideHome(rawLocalAppData)));
    const localDir = useExplicitLocalAppData
      ? expandPath(rawLocalAppData, home, platform)
      : homeOps.join(home, "AppData", "Local");
    for (const segs of agent.winLocalAppData ?? []) {
      const p = pathOpsFor(platform, localDir).join(localDir, ...segs);
      if (existsSync(p)) {
        const sig = displayHomePath(p, home);
        return {
          detected: true,
          reason: useExplicitLocalAppData ? `${sig}（LOCALAPPDATA）` : sig,
          signal: sig,
          viaEnv: useExplicitLocalAppData ? "LOCALAPPDATA" : null,
        };
      }
    }
  }
  return {
    detected: false,
    reason: `未发现 ${(agent.detectPaths ?? []).map((s) => `~/${s.join("/")}`).join(" 或 ")}`,
    signal: null,
    viaEnv: null,
  };
}

/**
 * 计算默认勾选的目标 Agent 集合：
 *   - 已检测且非 optIn（已核实）宿主全部默认勾选；
 *   - 始终包含 claude + 至少 1 个共享目录宿主（若无任何共享宿主命中则补 codex），
 *     保证零检测或单宿主机器默认写入范围与既有 CLI resolveTargetKeys(null)（共享 + Claude）完全等价，
 *     且绝不回退全选未安装专属宿主或未核实 optIn 宿主。
 */
export function deriveDefaultAgentIdsFromDetections(detectedAgentIds) {
  const detectedSet = new Set(detectedAgentIds);
  const verified = AGENTS.filter((a) => !a.optIn && detectedSet.has(a.id)).map((a) => a.id);
  const set = new Set(["claude", ...verified]);
  const hasSharedWriter = [...set].some((id) => findAgent(id)?.writeMode === "shared");
  if (!hasSharedWriter) set.add("codex");
  return AGENTS.filter((a) => set.has(a.id)).map((a) => a.id);
}

export function resolveDefaultAgentIds(homeOrOptions, maybeOptions) {
  const ctx = resolveContext(homeOrOptions, maybeOptions);
  const detectedIds = AGENTS.filter((a) => !a.optIn && detectAgent(a, ctx.home, ctx).detected).map((a) => a.id);
  return deriveDefaultAgentIdsFromDetections(detectedIds);
}

function resolveAllLocationsMap(home, options) {
  const byId = new Map();
  for (const loc of SKILL_LOCATIONS) {
    const info = resolveLocationInfo(loc, home, options);
    byId.set(loc.id, info);
    for (const alias of loc.aliases ?? []) byId.set(alias, info);
  }
  return byId;
}

function buildReadersIndex(locById) {
  const byKey = new Map();
  const seenByKey = new Map();
  for (const agent of AGENTS) {
    for (const r of agent.reads) {
      const info = locById.get(r.locationId);
      if (!info) continue;
      let seen = seenByKey.get(info.normalizedKey);
      if (!seen) {
        seen = new Set();
        seenByKey.set(info.normalizedKey, seen);
      }
      const dedupKey = `${agent.id}:${r.conditional ?? ""}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      let list = byKey.get(info.normalizedKey);
      if (!list) {
        list = [];
        byKey.set(info.normalizedKey, list);
      }
      list.push({
        agentId: agent.id,
        agentName: agent.name,
        locationId: r.locationId,
        conditional: r.conditional ?? null,
        shadowsShared: Boolean(r.shadowsShared),
      });
    }
  }
  return byKey;
}

function physicalLocationKey(path) {
  const id = fileId(path);
  return id ? `id:${id}` : `path:${normalizePathForCompare(physicalPath(path))}`;
}

function upsertUniqueLocation(byKey, info, demandedByAgentId = null, byPhysKey = null) {
  const physKey = byPhysKey ? physicalLocationKey(info.path) : null;
  let entry = byKey.get(info.normalizedKey) ?? (physKey ? byPhysKey.get(physKey) : undefined);
  if (!entry) {
    entry = {
      key: info.normalizedKey,
      locationIds: [info.id],
      path: info.path,
      display: info.display,
      viaEnv: info.viaEnv,
      shared: info.shared,
      ...(demandedByAgentId !== null ? { demandedBy: [], readers: [] } : {}),
    };
    byKey.set(info.normalizedKey, entry);
    if (physKey) byPhysKey.set(physKey, entry);
  } else {
    if (info.shared && !entry.shared) {
      byKey.delete(entry.key);
      entry.key = info.normalizedKey;
      entry.path = info.path;
      entry.display = info.display;
      entry.shared = true;
      if (!entry.locationIds.includes(info.id)) entry.locationIds.unshift(info.id);
      byKey.set(entry.key, entry);
    } else {
      if (!entry.locationIds.includes(info.id)) entry.locationIds.push(info.id);
      if (info.shared) entry.shared = true;
    }
    if (!entry.viaEnv && info.viaEnv) entry.viaEnv = info.viaEnv;
    if (physKey && !byPhysKey.has(physKey)) byPhysKey.set(physKey, entry);
  }
  if (demandedByAgentId) {
    if (!entry.demandedBy) entry.demandedBy = [];
    if (!entry.demandedBy.includes(demandedByAgentId)) {
      entry.demandedBy.push(demandedByAgentId);
    }
  }
  return entry;
}

export function buildLocationReadersIndex(homeOrOptions, maybeOptions) {
  const ctx = resolveContext(homeOrOptions, maybeOptions);
  const locById = resolveAllLocationsMap(ctx.home, ctx);
  return buildReadersIndex(locById);
}

export function resolveLocationReaders(targetKey, homeOrOptions, maybeOptions) {
  return buildLocationReadersIndex(homeOrOptions, maybeOptions).get(targetKey) ?? [];
}

/**
 * 由所选 Agent ID 数组推导去重后的物理写入目录列表：
 *   - writeMode === "shared" 的宿主统一映射至 "shared" (~/.agents/skills)；
 *   - writeMode === "own" 的宿主映射至各自 ownLocationId；
 *   - 按平台 normalizedKey 合并物理重合路径（例如 CLAUDE_CONFIG_DIR 指向 ~/.agents 时合并为 1 条目标）。
 */
export function deriveWriteTargets(agentIds, homeOrOptions, maybeOptions) {
  if (!Array.isArray(agentIds)) {
    throw Object.assign(new Error("agents 必须是数组"), { status: 400, code: "bad_request" });
  }
  const ctx = resolveContext(homeOrOptions, maybeOptions);
  const locById = resolveAllLocationsMap(ctx.home, ctx);
  const readersByKey = buildReadersIndex(locById);
  const byKey = new Map();
  const byPhysKey = ctx.platform === process.platform ? new Map() : null;

  for (const rawId of agentIds) {
    if (typeof rawId !== "string" || !rawId.trim()) {
      throw Object.assign(new Error(`未知 Agent: ${String(rawId)}`), { status: 400, code: "bad_request" });
    }
    const agent = findAgent(rawId);
    if (!agent) {
      throw Object.assign(new Error(`未知 Agent: ${rawId}`), { status: 400, code: "bad_request" });
    }
    const targetLocId = agent.writeMode === "shared" ? "shared" : agent.ownLocationId;
    const info = locById.get(targetLocId);
    if (!info) continue;
    upsertUniqueLocation(byKey, info, agent.id, byPhysKey);
  }

  const targets = [...byKey.values()];
  for (const target of targets) {
    target.readers = readersByKey.get(target.key) ?? [];
  }
  return targets;
}

/**
 * 识别在本次写入目标集合下会同时无条件读取 ≥2 个物理写入位置的已选 Agent（如 Cursor 同时读共享与 ~/.claude/skills）。
 * shadowsShared === true（如 Antigravity 同名私有优先不重复）与 conditional 条件读取不计入重复风险。
 */
export function detectDuplicateReadRisks(targets, agentIds, homeOrOptions, maybeOptions) {
  const ctx = resolveContext(homeOrOptions, maybeOptions);
  const locById = resolveAllLocationsMap(ctx.home, ctx);
  const targetKeys = new Set(targets.map((t) => t.key));
  const risks = [];
  for (const rawId of agentIds ?? []) {
    const agent = findAgent(rawId);
    if (!agent) continue;
    const hitLocs = [];
    const seenKeys = new Set();
    for (const r of agent.reads) {
      if (r.conditional || r.shadowsShared) continue;
      const info = locById.get(r.locationId) ?? resolveLocationInfo(r.locationId, ctx.home, ctx);
      if (targetKeys.has(info.normalizedKey) && !seenKeys.has(info.normalizedKey)) {
        seenKeys.add(info.normalizedKey);
        hitLocs.push(r.locationId);
      }
    }
    if (hitLocs.length >= 2) {
      risks.push({ agentId: agent.id, agentName: agent.name, locationIds: hitLocs });
    }
  }
  return risks;
}

export function resolveAllUniqueLocations(homeOrOptions, maybeOptions) {
  const ctx = resolveContext(homeOrOptions, maybeOptions);
  const byKey = new Map();
  const byPhysKey = ctx.platform === process.platform ? new Map() : null;
  for (const loc of SKILL_LOCATIONS) {
    upsertUniqueLocation(byKey, resolveLocationInfo(loc, ctx.home, ctx), null, byPhysKey);
  }
  return [...byKey.values()];
}

const LEGACY_ALL_INSTALL_IDS = ["shared", "claude", "workbuddy", "antigravity"];

function badRequest(message) {
  return Object.assign(new Error(message), { status: 400, code: "bad_request", scopeError: true });
}

function projectScopeTarget({ key, locationIds, path, display, viaEnv, shared }) {
  return { key, locationIds, path, display, viaEnv, shared };
}

function dedupeLocationIds(ids, home, ctx) {
  const byKey = new Map();
  const byPhysKey = ctx.platform === process.platform ? new Map() : null;
  for (const id of ids) {
    upsertUniqueLocation(byKey, resolveLocationInfo(id, home, ctx), null, byPhysKey);
  }
  return [...byKey.values()].map(projectScopeTarget);
}

export function isCustomPathTarget(val) {
  if (typeof val !== "string" || !val) return false;
  return isAnyAbsolute(stripWinDevicePrefix(val)) || val.includes("/") || val.includes("\\") || val.startsWith(".");
}

export function formatLegacyTargetLabel(loc, requested = null) {
  if (requested && requested !== "both" && requested !== "all" && findSkillLocation(requested)) {
    return requested;
  }
  const primaryId = loc?.locationIds?.[0];
  if (!primaryId) return loc?.path ?? "";
  return findSkillLocation(primaryId)?.cliTarget ?? primaryId;
}

export function resolveTargetScope({
  agents = null,
  target = null,
  projectDir = null,
  mode = "install",
  defaultStrategy = "agents",
  home = undefined,
  cwd = process.cwd(),
  platform = process.platform,
  env = process.env,
} = {}) {
  const scopeFlags = [agents !== null, target !== null, projectDir !== null].filter(Boolean).length;
  if (scopeFlags > 1) {
    throw badRequest("--agents、--target 与 --project 不能同时使用");
  }

  const ctx = resolveContext({ home, platform, env });

  if (projectDir !== null) {
    const projectOps = pathOpsFor(ctx.platform, isWinStylePath(projectDir) ? projectDir : cwd);
    const absProject = projectOps.resolve(cwd, projectDir);
    const skillsPath = pathOpsFor(ctx.platform, absProject).join(absProject, ".agents", "skills");
    return {
      scope: "project",
      projectDir: absProject,
      agents: null,
      targets: [
        {
          key: normalizeLocationKey(skillsPath, ctx.platform),
          locationIds: ["project"],
          path: skillsPath,
          display: `${displayHomePath(absProject, ctx.home)}/.agents/skills`,
          viaEnv: null,
          shared: false,
        },
      ],
    };
  }

  if (target !== null) {
    if (target === "both") {
      return {
        scope: "global",
        projectDir: null,
        agents: null,
        targets: dedupeLocationIds(["shared", "claude"], ctx.home, ctx),
      };
    }

    if (target === "all") {
      if (mode === "install") {
        return {
          scope: "global",
          projectDir: null,
          agents: null,
          targets: dedupeLocationIds(LEGACY_ALL_INSTALL_IDS, ctx.home, ctx),
        };
      }
      if (mode === "uninstall") {
        const baseKeys = new Set([
          resolveLocationInfo("shared", ctx.home, ctx).normalizedKey,
          resolveLocationInfo("claude", ctx.home, ctx).normalizedKey,
        ]);
        const targets = resolveAllUniqueLocations(ctx.home, ctx)
          .filter((loc) => baseKeys.has(loc.key) || existsSync(loc.path))
          .map(projectScopeTarget);
        return { scope: "global", projectDir: null, agents: null, targets };
      }
      throw badRequest(`非法 mode '${mode}'（可选: install, uninstall）`);
    }

    const loc = findSkillLocation(target);
    if (loc) {
      const info = resolveLocationInfo(loc, ctx.home, ctx);
      return {
        scope: "global",
        projectDir: null,
        agents: null,
        targets: [
          {
            key: info.normalizedKey,
            locationIds: [info.id],
            path: info.path,
            display: info.display,
            viaEnv: info.viaEnv,
            shared: info.shared,
          },
        ],
      };
    }

    if (isCustomPathTarget(target)) {
      const ops = pathOpsFor(ctx.platform, isWinStylePath(target) ? target : cwd);
      const abs = ops.resolve(cwd, target);
      return {
        scope: "global",
        projectDir: null,
        agents: null,
        targets: [
          {
            key: normalizeLocationKey(abs, ctx.platform),
            locationIds: [],
            path: abs,
            display: displayHomePath(abs, ctx.home),
            viaEnv: null,
            shared: false,
          },
        ],
      };
    }

    const validIds = [
      "agents",
      "claude",
      "workbuddy",
      "gemini",
      "both",
      "all",
      ...SKILL_LOCATIONS.map((l) => l.id),
    ];
    throw badRequest(`非法 --target '${target}'（可选: ${[...new Set(validIds)].join(", ")} 或目录路径）`);
  }

  if (agents !== null) {
    if (!Array.isArray(agents)) {
      throw badRequest("agents 必须是数组");
    }
    for (const id of agents) {
      if (typeof id !== "string" || !findAgent(id)) {
        throw badRequest(`未知 Agent '${id}'`);
      }
    }
    const derived = deriveWriteTargets(agents, ctx.home, ctx);
    return {
      scope: "global",
      projectDir: null,
      agents: [...agents],
      targets: derived.map(projectScopeTarget),
    };
  }

  if (defaultStrategy === "legacy-install") {
    const ids = ["shared", "claude"];
    if (existsSync(resolveLocationPath("workbuddy", ctx.home, ctx))) ids.push("workbuddy");
    return {
      scope: "global",
      projectDir: null,
      agents: null,
      targets: dedupeLocationIds(ids, ctx.home, ctx),
    };
  }

  if (defaultStrategy === "uninstall-all") {
    return resolveTargetScope({
      target: "all",
      mode: "uninstall",
      home: ctx.home,
      cwd,
      platform: ctx.platform,
      env: ctx.env,
    });
  }

  if (defaultStrategy === "agents") {
    const effectiveAgents = resolveDefaultAgentIds(ctx.home, ctx);
    const derived = deriveWriteTargets(effectiveAgents, ctx.home, ctx);
    return {
      scope: "global",
      projectDir: null,
      agents: effectiveAgents,
      targets: derived.map(projectScopeTarget),
    };
  }

  throw badRequest(`非法 defaultStrategy '${defaultStrategy}'`);
}

export function cliLocatorPath(home = userHome(), platform = process.platform) {
  return pathOpsFor(platform, home).join(home, ".parking-agents", "cli-locator.json");
}

/**
 * Best-effort recording of `<home>/.parking-agents/cli-locator.json` so installed copies of
 * `manage-skills` (e.g. `~/.agents/skills/manage-skills/scripts/pskills-bridge.mjs`) can locate
 * `scripts/pskills.mjs` even when `pskills` is not globally linked on `PATH`.
 * Never throws in read-only or sandboxed environments.
 */
export function recordCliLocator({ repoRoot, home = userHome(), platform = process.platform } = {}) {
  if (!repoRoot || !home) return null;
  let tmp = null;
  try {
    const repoOps = pathOpsFor(platform, repoRoot);
    const cliPath = repoOps.join(repoRoot, "scripts", "pskills.mjs");
    if (!existsSync(cliPath)) return null;
    const locatorFile = cliLocatorPath(home, platform);
    const dir = pathOpsFor(platform, locatorFile).dirname(locatorFile);
    mkdirSync(dir, { recursive: true });
    const text = `${JSON.stringify(
      {
        schemaVersion: 1,
        repoRoot,
        cliPath,
        updatedAt: new Date().toISOString(),
      },
      null,
      2,
    )}\n`;
    tmp = `${locatorFile}.${process.pid}.tmp`;
    writeFileSync(tmp, text, "utf8");
    try {
      renameSync(tmp, locatorFile);
    } catch {
      writeFileSync(locatorFile, text, "utf8");
    }
    return locatorFile;
  } catch {
    return null;
  } finally {
    if (tmp) {
      try {
        rmSync(tmp, { force: true });
      } catch {}
    }
  }
}
