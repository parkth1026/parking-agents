/**
 * 统一的 Agent 路径登记表：记录各主流编程 Agent 的用户级技能目录、指令文件
 * （System Prompt / AGENTS.md / CLAUDE.md / GEMINI.md 等）、环境变量覆盖规则
 * 与本机检测信号。
 *
 * 原则：
 *   - 只写有证据的路径；未经官方文档或本机二进制核实的项显式标为
 *     `local-only` 或 `unverified`，不在界面里伪装成已核实。
 *   - 所有路径基于 os.homedir() 与对应环境变量动态解析，不写死盘符或用户名。
 *   - 共享目录（如 ~/.agents/skills）与专属目录分开建模，界面可以准确展示
 *     "某 Agent 通过共享目录看到此技能" 以及 "多目录重复加载" 冲突。
 */

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";

/** 允许测试用环境变量覆盖用户主目录。 */
export const userHome = () => process.env.PARKING_AGENTS_HOME || homedir();

function expandPath(raw, home = userHome()) {
  if (!raw) return null;
  if (raw === "~") return home;
  if (raw.startsWith("~/") || raw.startsWith("~\\")) return join(home, raw.slice(2));
  return isAbsolute(raw) ? raw : resolve(home, raw);
}

/**
 * 解析一个配置根目录：按顺序检查 envVars，第一个非空值生效，否则回退 defaultSegments。
 * 部分工具（如 OpenCode 的 OPENCODE_CONFIG）给的是配置文件路径而非目录，用 envFileVars 表示取其 dirname。
 */
function resolveConfigRoot({ defaultSegments, envVars = [], envFileVars = [] }, home = userHome()) {
  for (const name of envVars) {
    const val = process.env[name]?.trim();
    if (val) return { dir: expandPath(val, home), viaEnv: name };
  }
  for (const name of envFileVars) {
    const val = process.env[name]?.trim();
    if (val) return { dir: dirname(expandPath(val, home)), viaEnv: name };
  }
  return { dir: join(home, ...defaultSegments), viaEnv: null };
}

/**
 * 所有可扫描/可安装的技能目录（去重后的物理位置）。
 * `cliTarget` 对应 scripts/skill-links.mjs 的 TARGET_DIRS 键名（用于 CLI 兼容与默认勾选）。
 */
export const SKILL_LOCATIONS = [
  {
    id: "agents",
    label: "~/.agents/skills",
    defaultSegments: [".agents", "skills"],
    shared: true,
    cliTarget: "agents",
  },
  {
    id: "claude",
    label: "~/.claude/skills",
    root: { defaultSegments: [".claude"], envVars: ["CLAUDE_CONFIG_DIR"] },
    subpath: ["skills"],
    shared: false,
    cliTarget: "claude",
  },
  {
    id: "codex",
    label: "~/.codex/skills",
    root: { defaultSegments: [".codex"], envVars: ["CODEX_HOME"] },
    subpath: ["skills"],
    shared: false,
  },
  {
    id: "antigravity",
    label: "~/.gemini/config/skills",
    defaultSegments: [".gemini", "config", "skills"],
    shared: false,
    cliTarget: "gemini",
  },
  {
    id: "gemini-cli",
    label: "~/.gemini/skills",
    root: { defaultSegments: [".gemini"], envVars: ["GEMINI_CLI_HOME"] },
    subpath: ["skills"],
    shared: false,
  },
  {
    id: "copilot",
    label: "~/.copilot/skills",
    root: { defaultSegments: [".copilot"], envVars: ["COPILOT_HOME"] },
    subpath: ["skills"],
    shared: false,
  },
  {
    id: "opencode",
    label: "~/.config/opencode/skills",
    root: { defaultSegments: [".config", "opencode"], envVars: ["OPENCODE_CONFIG_DIR"], envFileVars: ["OPENCODE_CONFIG"] },
    subpath: ["skills"],
    shared: false,
  },
  {
    id: "workbuddy",
    label: "~/.workbuddy/skills",
    defaultSegments: [".workbuddy", "skills"],
    shared: false,
    cliTarget: "workbuddy",
  },
  {
    id: "pi",
    label: "~/.pi/agent/skills",
    root: { defaultSegments: [".pi", "agent"], envVars: ["PI_CODING_AGENT_DIR"] },
    subpath: ["skills"],
    shared: false,
  },
  {
    id: "codebuddy",
    label: "~/.codebuddy/skills",
    root: { defaultSegments: [".codebuddy"], envVars: ["CODEBUDDY_CONFIG_DIR"] },
    subpath: ["skills"],
    shared: false,
  },
  {
    id: "zcode",
    label: "~/.zcode/skills",
    defaultSegments: [".zcode", "skills"],
    shared: false,
  },
  {
    id: "cursor",
    label: "~/.cursor/skills",
    root: { defaultSegments: [".cursor"], envVars: ["CURSOR_CONFIG_DIR"] },
    subpath: ["skills"],
    shared: false,
  },
  {
    id: "kimi",
    label: "~/.kimi-code/skills",
    root: { defaultSegments: [".kimi-code"], envVars: ["KIMI_CODE_HOME"] },
    subpath: ["skills"],
    shared: false,
  },
  {
    id: "grok",
    label: "~/.grok/skills",
    root: { defaultSegments: [".grok"], envVars: ["GROK_HOME"] },
    subpath: ["skills"],
    shared: false,
  },
  {
    id: "trae",
    label: "~/.trae/skills",
    defaultSegments: [".trae", "skills"],
    shared: false,
  },
];

export function resolveLocationPath(loc, home = userHome()) {
  if (loc.root) {
    const { dir } = resolveConfigRoot(loc.root, home);
    return join(dir, ...(loc.subpath ?? []));
  }
  return join(home, ...loc.defaultSegments);
}

/**
 * 15 个登记项（共享标准目录 + 14 个主流编程 Agent）。
 * `skillLocations` 按各 Agent 实际读取顺序排列（高优先级在前）。
 * `instructionFiles` 按优先级排列；相对路径基于该 Agent 的 configRoot，
 * 若设 `fromHome: true` 则基于 userHome()。
 */
export const AGENTS = [
  {
    id: "shared-agents",
    name: "共享 ~/.agents",
    configRoot: { defaultSegments: [".agents"] },
    detectPaths: [[".agents", "skills"], [".agents"]],
    skillLocations: ["agents"],
    skillNote: "开放标准共享目录：Codex、Antigravity、Copilot、OpenCode、Pi、ZCode、Cursor、Kimi、Grok 等都会读取。",
    instructionFiles: [
      {
        id: "agents-md",
        label: "AGENTS.md",
        rel: ["AGENTS.md"],
        role: "primary",
        note: "跨工具通用指令文件（Kimi Code 等会在自身 AGENTS.md 之外回退读取此文件）。",
      },
    ],
    confidence: "verified",
    evidence: ["https://agentskills.io"],
  },
  {
    id: "claude",
    name: "Claude Code",
    configRoot: { defaultSegments: [".claude"], envVars: ["CLAUDE_CONFIG_DIR"] },
    detectPaths: [[".claude"]],
    skillLocations: ["claude"],
    skillNote: "只读自身 ~/.claude/skills，不读取 ~/.agents/skills。",
    instructionFiles: [
      {
        id: "claude-md",
        label: "CLAUDE.md",
        rel: ["CLAUDE.md"],
        role: "primary",
        note: "用户级全局指令；另有 ~/.claude/rules/**/*.md 规则目录。",
      },
    ],
    confidence: "verified",
    evidence: [
      "https://code.claude.com/docs/en/slash-commands",
      "https://code.claude.com/docs/en/memory",
    ],
  },
  {
    id: "codex",
    name: "Codex CLI",
    configRoot: { defaultSegments: [".codex"], envVars: ["CODEX_HOME"] },
    detectPaths: [[".codex"]],
    skillLocations: ["codex", "agents"],
    skillNote: "同时读取 ~/.codex/skills 与 ~/.agents/skills；两边都装同名技能会重复。",
    instructionFiles: [
      {
        id: "agents-override-md",
        label: "AGENTS.override.md",
        rel: ["AGENTS.override.md"],
        role: "override",
        note: "存在时覆盖同级 AGENTS.md。",
      },
      {
        id: "agents-md",
        label: "AGENTS.md",
        rel: ["AGENTS.md"],
        role: "primary",
      },
    ],
    confidence: "verified",
    evidence: [
      "https://developers.openai.com/codex/skills",
      "https://developers.openai.com/codex/guides/agents-md",
    ],
  },
  {
    id: "antigravity",
    name: "Antigravity / agy",
    configRoot: { defaultSegments: [".gemini", "config"] },
    detectPaths: [[".gemini", "config"]],
    skillLocations: ["antigravity", "agents"],
    skillNote: "IDE 与 agy CLI 共用 ~/.gemini/config/skills，并读取 ~/.agents/skills（同名时 ~/.gemini 优先）。",
    promptNote: "支持 ~/.gemini/config/ 下的 GEMINI.md / AGENTS.md 以及 ~/.gemini/ 根目录同名文件，多个并存时的优先级未在文档中写明。",
    instructionFiles: [
      { id: "config-gemini-md", label: "config/GEMINI.md", rel: ["GEMINI.md"], role: "primary" },
      { id: "config-agents-md", label: "config/AGENTS.md", rel: ["AGENTS.md"], role: "primary" },
      { id: "root-gemini-md", label: "~/.gemini/GEMINI.md", rel: [".gemini", "GEMINI.md"], fromHome: true, role: "primary" },
      { id: "root-agents-md", label: "~/.gemini/AGENTS.md", rel: [".gemini", "AGENTS.md"], fromHome: true, role: "primary" },
    ],
    confidence: "local-only",
    evidence: ["本机 agy.exe 1.5.27 内嵌文档与更新日志核实"],
  },
  {
    id: "gemini-cli",
    name: "Gemini CLI",
    configRoot: { defaultSegments: [".gemini"], envVars: ["GEMINI_CLI_HOME"] },
    detectPaths: [[".gemini", "settings.json"]],
    skillLocations: ["gemini-cli", "agents"],
    skillNote: "读取 ~/.gemini/skills 与 ~/.agents/skills（同级下 .agents 优先）。",
    instructionFiles: [
      {
        id: "gemini-md",
        label: "GEMINI.md",
        rel: ["GEMINI.md"],
        role: "primary",
        note: "默认文件名；可在 settings.json 的 context.fileName 改名。",
      },
    ],
    confidence: "unverified",
    evidence: ["https://geminicli.com/docs/cli/skills", "未在本机安装，仅依据文档摘要"],
  },
  {
    id: "copilot",
    name: "GitHub Copilot CLI",
    configRoot: { defaultSegments: [".copilot"], envVars: ["COPILOT_HOME"] },
    detectPaths: [[".copilot"]],
    skillLocations: ["copilot", "agents"],
    skillNote: "读取 ~/.copilot/skills、~/.agents/skills 及 COPILOT_SKILLS_DIRS。",
    instructionFiles: [
      {
        id: "copilot-instructions-md",
        label: "copilot-instructions.md",
        rel: ["copilot-instructions.md"],
        role: "primary",
        note: "另有 ~/.copilot/instructions/**/*.instructions.md 目录。",
      },
    ],
    confidence: "verified",
    evidence: [
      "https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference#skills-reference",
      "本机 Copilot CLI 1.0.124 帮助与指令表核实",
    ],
  },
  {
    id: "opencode",
    name: "OpenCode",
    configRoot: { defaultSegments: [".config", "opencode"], envVars: ["OPENCODE_CONFIG_DIR"], envFileVars: ["OPENCODE_CONFIG"] },
    detectPaths: [[".config", "opencode"]],
    skillLocations: ["opencode", "agents"],
    skillNote: "读取 ~/.config/opencode/skills 与 ~/.agents/skills（v1 版本还兼容 ~/.claude/skills）。",
    instructionFiles: [
      {
        id: "agents-md",
        label: "AGENTS.md",
        rel: ["AGENTS.md"],
        role: "primary",
        note: "也可在 opencode.json 的 instructions 字段里追加引用其他文件。",
      },
    ],
    confidence: "verified",
    evidence: ["https://opencode.ai/v2/docs/skills", "https://opencode.ai/docs/rules"],
  },
  {
    id: "workbuddy",
    name: "WorkBuddy",
    configRoot: { defaultSegments: [".workbuddy"] },
    detectPaths: [[".workbuddy", "skills"]],
    skillLocations: ["workbuddy"],
    skillNote: "只探测到 ~/.workbuddy/skills；是否兼读 ~/.agents/skills 尚未核实。",
    promptNote: "本机 ~/.workbuddy/ 下存在 SOUL.md / USER.md / IDENTITY.md 等文件，但官方未确认其作为通用 System Prompt 的契约，暂不开放盲写。",
    instructionFiles: [],
    confidence: "unverified",
    evidence: ["本机 ~/.workbuddy/skills 目录存在；其余路径未核实"],
  },
  {
    id: "pi",
    name: "Pi",
    configRoot: { defaultSegments: [".pi", "agent"], envVars: ["PI_CODING_AGENT_DIR"] },
    detectPaths: [[".pi", "agent"]],
    skillLocations: ["pi", "agents"],
    skillNote: "读取 ~/.pi/agent/skills 与 ~/.agents/skills。",
    instructionFiles: [
      { id: "agents-md", label: "AGENTS.md", rel: ["AGENTS.md"], role: "primary" },
      { id: "append-system-md", label: "APPEND_SYSTEM.md", rel: ["APPEND_SYSTEM.md"], role: "append", note: "追加在内置系统提示之后。" },
      { id: "system-md", label: "SYSTEM.md", rel: ["SYSTEM.md"], role: "replace", note: "存在时会完全替换内置系统提示，谨慎编辑。" },
    ],
    confidence: "verified",
    evidence: [
      "https://github.com/badlogic/pi-mono/blob/53fa77c/packages/coding-agent/docs/skills.md",
      "本机 @earendil-works/pi-coding-agent 包核实",
    ],
  },
  {
    id: "codebuddy",
    name: "CodeBuddy",
    configRoot: { defaultSegments: [".codebuddy"], envVars: ["CODEBUDDY_CONFIG_DIR"] },
    detectPaths: [[".codebuddy"]],
    skillLocations: ["codebuddy"],
    skillNote: "读取 ~/.codebuddy/skills；是否兼读 ~/.agents/skills 未核实。",
    instructionFiles: [
      {
        id: "codebuddy-md",
        label: "CODEBUDDY.md",
        rel: ["CODEBUDDY.md"],
        role: "primary",
        note: "路径来自公开文档摘要，尚未从二进制复核。",
      },
    ],
    confidence: "unverified",
    evidence: ["本机 ~/.codebuddy/skills 存在；CODEBUDDY.md 依据文档摘要"],
  },
  {
    id: "zcode",
    name: "ZCode",
    configRoot: { defaultSegments: [".zcode"] },
    detectPaths: [[".zcode"]],
    skillLocations: ["zcode", "agents"],
    skillNote: "读取 ~/.zcode/skills 与 ~/.agents/skills。",
    instructionFiles: [
      { id: "agents-md", label: "AGENTS.md", rel: ["AGENTS.md"], role: "primary" },
    ],
    confidence: "local-only",
    evidence: ["本机 ZCode app.asar 核实：~/.zcode/skills、~/.agents/skills、~/.zcode/AGENTS.md"],
  },
  {
    id: "cursor",
    name: "Cursor",
    configRoot: { defaultSegments: [".cursor"], envVars: ["CURSOR_CONFIG_DIR"] },
    detectPaths: [[".cursor"]],
    skillLocations: ["cursor", "agents", "claude", "codex", "grok"],
    skillNote: "cursor-agent 除 ~/.cursor/skills 外，还会扫描 ~/.agents、~/.claude、~/.codex、~/.grok 的技能目录。",
    promptNote: "Cursor 的用户级 User Rules 存在 IDE 内部数据库中，没有独立的用户级 Markdown 文件可编辑。",
    instructionFiles: [],
    confidence: "local-only",
    evidence: [
      "本机 cursor-agent 2026.12.04 包核实技能目录列表",
      "https://docs.cursor.com/context/rules",
    ],
  },
  {
    id: "kimi",
    name: "Kimi Code",
    configRoot: { defaultSegments: [".kimi-code"], envVars: ["KIMI_CODE_HOME"] },
    detectPaths: [[".kimi-code"]],
    skillLocations: ["kimi", "agents"],
    skillNote: "读取 ~/.kimi-code/skills 与 ~/.agents/skills（不读取 ~/.claude/skills）。",
    instructionFiles: [
      {
        id: "agents-md",
        label: "AGENTS.md",
        rel: ["AGENTS.md"],
        role: "primary",
        note: "也会读取 ~/.agents/AGENTS.md。",
      },
    ],
    confidence: "local-only",
    evidence: ["本机 kimi.exe 二进制核实"],
  },
  {
    id: "grok",
    name: "Grok CLI",
    configRoot: { defaultSegments: [".grok"], envVars: ["GROK_HOME"] },
    detectPaths: [[".grok"]],
    skillLocations: ["grok", "agents", "claude", "cursor"],
    skillNote: "读取 ~/.grok/skills、~/.agents/skills，以及兼容开关下的 ~/.claude/skills 与 ~/.cursor/skills。",
    promptNote: "Grok 使用 ~/.grok/rules/*.md（以及 Claude/Cursor 兼容规则目录），暂无单一顶层 AGENTS.md 核实依据。",
    instructionFiles: [],
    confidence: "verified",
    evidence: [
      "https://docs.x.ai/build/features/skills-plugins-marketplaces",
      "本机 ~/.grok/docs/user-guide/08-skills.md 与 12-project-rules.md 核实",
    ],
  },
  {
    id: "trae",
    name: "Trae",
    configRoot: { defaultSegments: [".trae"] },
    detectPaths: [[".trae"]],
    skillLocations: ["trae"],
    skillNote: "本机仅有 ~/.trae-aicc（设备配置，不是技能目录）；~/.trae/skills 尚未核实。",
    promptNote: "用户级规则可能存在 IDE 设置中或 ~/.trae/user_rules.md，未核实，暂不开放盲写。",
    instructionFiles: [],
    confidence: "unverified",
    evidence: ["docs.trae.ai 文档摘要；本机未发现 ~/.trae/skills"],
  },
];

export function resolveInstructionPath(agent, file, home = userHome()) {
  if (file.fromHome) return join(home, ...file.rel);
  const { dir } = resolveConfigRoot(agent.configRoot, home);
  return join(dir, ...file.rel);
}

/**
 * 检测本机是否安装/使用该 Agent。
 * 优先检查环境变量指定的配置根目录；否则检查 detectPaths 中任意路径是否存在。
 */
export function detectAgent(agent, home = userHome()) {
  const { dir, viaEnv } = resolveConfigRoot(agent.configRoot, home);
  if (viaEnv && existsSync(dir)) return { detected: true, reason: `环境变量 ${viaEnv} 指向的目录存在` };
  for (const segs of agent.detectPaths ?? []) {
    const p = join(home, ...segs);
    if (existsSync(p)) return { detected: true, reason: `发现 ~/${segs.join("/")}` };
  }
  return { detected: false, reason: `未发现 ${agent.detectPaths.map((s) => `~/${s.join("/")}`).join(" 或 ")}` };
}
