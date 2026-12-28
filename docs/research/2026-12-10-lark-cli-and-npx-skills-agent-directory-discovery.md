# `lark-cli` 与 `npx skills` 跨 Agent 技能目录探测与安装规则拆解（2026-12-10）

关联 Issue：[#241](https://github.com/parkth1026/parking-agents/issues/241)（跨 Agent 技能矩阵与 `scripts/agent-registry.mjs` 适配参考）

## 一、证据来源

1. **`larksuite/cli`（`v1.0.100`）本地源码仓**：
   - `scripts/install-wizard.js`（首次安装向导）
   - `internal/skillscheck/sync.go`、`internal/selfupdate/updater.go`（常规公网 `lark-cli update`）
   - `internal/skillscheck/prepared.go`、`internal/distribution/install.go`（企业内网离线 Manifest 分发模式）
2. **Vercel `skills` CLI（`skills@1.10.1`，`npx skills` 底层实现）**：
   - `dist/_chunks/list-state.mjs`（完整 79 个 Agent 注册表、`detectInstalled` 探测条件、`getAgentBaseDir`、`readsCanonicalGlobally`、`chooseTargetAgents`、`defaultInstallMode`）
3. **本仓当前实现对照**：
   - `scripts/agent-registry.mjs`（14 个主流 Agent + 共享 `~/.agents` 登记表）
   - `scripts/skill-links.mjs`（Windows 目录联接 junction 安装核心库）

---

## 二、`lark-cli` 仓库自身的双链路架构

`lark-cli` 在源码中把技能安装分成了两条完全独立的链路：

### 1. 链路 A：企业内网离线分发模式（`internal/skillscheck/prepared.go`）

当配置了企业自定义分发源（Manifest Mode，不依赖外网 npm / npx）时，`lark-cli` 自己执行 `preparedSkillsTargets`（`prepared.go:119-142`），**仅检测 3 个固定目录**：

1. `~/.agents/skills`（无条件必装）
2. `$CLAUDE_CONFIG_DIR/skills` 或 `~/.claude/skills`（当 `CLAUDE_CONFIG_DIR` 非空，或 `~/.claude` 目录存在时）
3. `$CODEX_HOME/skills` 或 `~/.codex/skills`（当 `CODEX_HOME` 非空，或 `~/.codex` 目录存在时）

**架构教训（反面案例，本仓不应效仿）**：
- `prepared.go:213-220` 使用 `os.CopyFS` 向上述每个命中目录**各硬拷贝一份完整文件**。
- 由于 Codex 会同时扫描 `~/.codex/skills` 与 `~/.agents/skills`，两边同时硬拷贝会导致同名技能在 Codex 中重复加载，且多份实体拷贝没有单一事实源，极易产生版本漂移。

### 2. 链路 B：公网默认模式（`install-wizard.js` + `internal/skillscheck/sync.go`）

- 首次运行 `npx @larksuite/cli@latest install` 或日常运行 `lark-cli update` 时，`lark-cli` **自己不做任何 Agent 目录嗅探**，只在 `~/.lark-cli/skills-state.json` 记录已同步的官方技能名与布局（`separate` 或 `suite`），实际落盘全部委托给子进程：
  ```sh
  npx -y skills add https://open.feishu.cn/lark-cli/skills/regular -y -g
  # 失败时回退 GitHub 源：
  npx -y skills add larksuite/cli -y -g
  ```
- 因此，“飞书技能最终装到本机哪些 Agent 目录”100% 由 `npx skills` 的规则决定。

---

## 三、`npx skills`（`skills@1.10.1`）的核心决策规则

从 `list-state.mjs` 提取出以下四条核心判定函数与状态不变量：

### 1. Agent 分类与 `readsCanonicalGlobally` 判定（最关键的防重复设计）

每个登记的 Agent 包含：
- `skillsDir`：项目级相对目录（若为 `".agents/skills"`，则 `isUniversalAgent(type) === true`）。
- `globalSkillsDir`：该 Agent 自身的私有全局目录（`null` 表示不支持 `-g` 全局安装）。
- `globalReadsCanonical`：可选布尔值，仅在**项目级读 `.agents/skills`、但全局级不读 `~/.agents/skills`** 时显式设为 `false`（在 `1.10.1` 中仅 `antigravity` 与 `antigravity-cli` 设了 `globalReadsCanonical: false`）。

全局安装目标路径由 `getAgentBaseDir(agentType, global = true)` 决定：

```js
function readsCanonicalGlobally(type) {
  return isUniversalAgent(type) && agents[type].globalReadsCanonical !== false;
}

function getAgentBaseDir(agentType, global, cwd) {
  if (global ? readsCanonicalGlobally(agentType) : isUniversalAgent(agentType)) {
    return join(global ? homedir() : cwd, ".agents", "skills");
  }
  const agent = agents[agentType];
  return global ? agent.globalSkillsDir : join(cwd, agent.skillsDir);
}
```

**操作性推论**：
- 对 `codex`、`cursor`、`gemini-cli`、`github-copilot`、`opencode`、`pi`、`kimi-code-cli` 等 20 个 `readsCanonicalGlobally === true` 的 Agent，虽然它们各自也有私有全局目录（如 `~/.cursor/skills`、`~/.gemini/skills`、`~/.config/opencode/skills`），但 **`npx skills add -g` 故意不会往它们的私有全局目录写任何文件或软链**，统一只写一份 `~/.agents/skills/<skill>`！它们的 `globalSkillsDir` 字段仅用于 `skills ls -g` 盘点历史/私有残留技能。
- 对 `antigravity` / `antigravity-cli`（`globalReadsCanonical: false`）以及 `claude-code`、`codebuddy`、`grok`、`trae`、`trae-cn`、`windsurf`、`zcode` 等 `isUniversalAgent === false` 的 Agent，全局安装时才会去它们各自的 `globalSkillsDir` 建立指向 `~/.agents/skills/<skill>` 的软链。

### 2. 非交互自动选择规则（`chooseTargetAgents` + `-y -g`）

当调用方传入 `-y -g` 且未传 `-a/--agent` 时：
1. 并行执行全部 79 个 Agent 的 `detectInstalled()`。
2. 若检测到 `>= 1` 个已安装 Agent，调用 `ensureUniversalAgents(installedAgents)`（把所有 `readsCanonicalGlobally` 的通用 Agent 自动并入生效集合，确保 `~/.agents/skills` 被写入），再过滤掉 `globalSkillsDir === null` 的纯项目级 Agent（如 `eve`、`promptscript`）。
3. 若本机 `0` 个 Agent 被检测到且带了 `-y`，退化为选中全部支持全局目录的 Agent。

### 3. 实体拷贝 vs 软链切换规则（`defaultInstallMode`）

```js
function defaultInstallMode(targets, global) {
  const uniqueBaseDirs = new Set(targets.map(t => getAgentBaseDir(t.agent, global)));
  return uniqueBaseDirs.size <= 1 ? "copy" : "symlink";
}
```

- 如果所有命中 Agent 解析出的 `BaseDir` 去重后只有 1 个目录（例如全都是直读 `~/.agents/skills` 的通用 Agent，没有任何私有目录 Agent），直接 `copy` 一份实体到该目录即可。
- 只要跨了 `>= 2` 个不同的物理目录（例如 `~/.agents/skills` + `~/.claude/skills`），自动切为 `symlink` 模式：实体统一落盘在 `~/.agents/skills/<skill>`，其余私有目录全部建符号链接指向它（注：Windows 未开启开发者模式且无管理员权限时，`symlink` 可能失败或回退，不如本仓的目录 `junction` 稳健）。

### 4. 环境变量与基础路径解析优先级

`list-state.mjs` 顶部定义的环境变量优先链：

| 变量名 | 解析规则（优先环境变量，否则回退默认路径） |
|---|---|
| `configHome` | `$XDG_CONFIG_HOME`（通过 `xdg-basedir`） → `~/.config` |
| `claudeHome` | `$CLAUDE_CONFIG_DIR` → `~/.claude` |
| `codexHome` | `$CODEX_HOME` → `~/.codex` |
| `grokHome` | `$GROK_HOME` → `~/.grok` |
| `vibeHome` | `$VIBE_HOME` → `~/.vibe` |
| `hermesHome` | `$HERMES_HOME` → `~/.hermes` |
| `autohandHome` | `$AUTOHAND_HOME` → `~/.autohand` |
| `sarvamHome` | `$SARVAM_HOME` → `~/.sarvam` |
| `reasonixHome` | `$REASONIX_HOME` → Windows 为 `%APPDATA%\reasonix`，其他平台为 `~/.reasonix` |

特殊探测辅助函数：
- `isZCodeInstalled`：`~/.zcode` 存在 **或** `/Applications/ZCode.app` 存在
- `isMiniMaxCodeInstalled`：`~/.minimax` 存在 **或** `/Applications/MiniMax Code.app` 存在
- `isKimchiInstalled`：`~/.config/kimchi` 存在
- `isPositAssistantInstalled`：`~/.posit/assistant` 存在 **或** `~/.positai` 存在
- `getOpenClawGlobalSkillsDir`：按顺序探测 `~/.openclaw` → `~/.clawdbot` → `~/.moltbot`，取第一个存在的目录下的 `skills/`（都不存在时默认 `~/.openclaw/skills`）

---

## 四、`skills@1.10.1` 完整 79 个 Agent 目录与探测契约总表

- **`globalSkillsDir`（自身全局目录）**：Agent 私有全局技能目录（`skills ls -g` 会扫描）。
- **`-g` 实际写入位置**：`skills add -g` 真正落盘/建链的目标目录（区分“走 `~/.agents/skills` 共享直读”与“写私有目录软链”）。

| Agent ID (`-a`) | 显示名称 | 项目级 `skillsDir` | 自身 `globalSkillsDir` | `-g` 实际写入位置 | 本机安装探测条件 (`detectInstalled`) |
|---|---|---|---|---|---|
| `aider-desk` | AiderDesk | `.aider-desk/skills` | `~/.aider-desk/skills` | `~/.aider-desk/skills` | `existsSync(join(home, ".aider-desk"))` |
| `amp` | Amp | `.agents/skills` | `~/.config/agents/skills` | `~/.agents/skills (共享直读)` | `existsSync(join(configHome, "amp"))` |
| `antigravity` | Antigravity | `.agents/skills` | `~/.gemini/config/skills` | `~/.gemini/config/skills` | `existsSync(join(home, ".gemini/antigravity"))` |
| `antigravity-cli` | Antigravity CLI | `.agents/skills` | `~/.gemini/config/skills` | `~/.gemini/config/skills` | `existsSync(join(home, ".gemini/antigravity-cli"))` |
| `astrbot` | AstrBot | `data/skills` | `~/.astrbot/data/skills` | `~/.astrbot/data/skills` | `existsSync(join(cwd, "data/skills")) \|\| existsSync(join(home, ".astrbot"))` |
| `autohand-code` | Autohand Code CLI | `.autohand/skills` | `~/.autohand/skills` | `~/.autohand/skills` | `existsSync(autohandHome)` |
| `augment` | Augment | `.augment/skills` | `~/.augment/skills` | `~/.augment/skills` | `existsSync(join(home, ".augment"))` |
| `bob` | IBM Bob | `.bob/skills` | `~/.bob/skills` | `~/.bob/skills` | `existsSync(join(home, ".bob"))` |
| `claude-code` | Claude Code | `.claude/skills` | `~/.claude/skills` | `~/.claude/skills` | `existsSync(claudeHome)` |
| `openclaw` | OpenClaw | `skills` | `~/.openclaw/skills`（兼容 `.clawdbot`/`.moltbot`） | `~/.openclaw/skills` | `existsSync(join(home, ".openclaw")) \|\| existsSync(join(home, ".clawdbot")) \|\| existsSync(join(home, ".moltbot"))` |
| `cline` | Cline | `.agents/skills` | `~/.agents/skills` | `~/.agents/skills (共享直读)` | `existsSync(join(home, ".cline"))` |
| `codearts-agent` | CodeArts Agent | `.codeartsdoer/skills` | `~/.codeartsdoer/skills` | `~/.codeartsdoer/skills` | `existsSync(join(home, ".codeartsdoer"))` |
| `codebuddy` | CodeBuddy | `.codebuddy/skills` | `~/.codebuddy/skills` | `~/.codebuddy/skills` | `existsSync(join(cwd, ".codebuddy")) \|\| existsSync(join(home, ".codebuddy"))` |
| `codemaker` | Codemaker | `.codemaker/skills` | `~/.codemaker/skills` | `~/.codemaker/skills` | `existsSync(join(home, ".codemaker"))` |
| `codestudio` | Code Studio | `.codestudio/skills` | `~/.codestudio/skills` | `~/.codestudio/skills` | `existsSync(join(home, ".codestudio"))` |
| `codex` | Codex | `.agents/skills` | `~/.agents/skills` | `~/.agents/skills (共享直读)` | `existsSync(codexHome) \|\| existsSync("/etc/codex")` |
| `command-code` | Command Code | `.commandcode/skills` | `~/.commandcode/skills` | `~/.commandcode/skills` | `existsSync(join(home, ".commandcode"))` |
| `continue` | Continue | `.continue/skills` | `~/.continue/skills` | `~/.continue/skills` | `existsSync(join(cwd, ".continue")) \|\| existsSync(join(home, ".continue"))` |
| `cortex` | Cortex Code | `.cortex/skills` | `~/.snowflake/cortex/skills` | `~/.snowflake/cortex/skills` | `existsSync(join(home, ".snowflake/cortex"))` |
| `crush` | Crush | `.crush/skills` | `~/.config/crush/skills` | `~/.config/crush/skills` | `existsSync(join(home, ".config/crush"))` |
| `cursor` | Cursor | `.agents/skills` | `~/.cursor/skills` | `~/.agents/skills (共享直读)` | `existsSync(join(home, ".cursor"))` |
| `deepagents` | Deep Agents | `.agents/skills` | `~/.deepagents/agent/skills` | `~/.agents/skills (共享直读)` | `existsSync(join(home, ".deepagents"))` |
| `devin` | Devin for Terminal | `.devin/skills` | `~/.config/devin/skills` | `~/.config/devin/skills` | `existsSync(join(configHome, "devin"))` |
| `dexto` | Dexto | `.agents/skills` | `~/.agents/skills` | `~/.agents/skills (共享直读)` | `existsSync(join(home, ".dexto"))` |
| `droid` | Droid | `.agents/skills` | `~/.factory/skills` | `~/.agents/skills (共享直读)` | `existsSync(join(home, ".factory"))` |
| `eve` | Eve | `agent/skills` | `(null)` | `(不支持 -g)` | `existsSync(join(cwd, "agent")) && packageJsonHasDependency(join(cwd, "package.json"), "eve")` |
| `firebender` | Firebender | `.agents/skills` | `~/.firebender/skills` | `~/.agents/skills (共享直读)` | `existsSync(join(home, ".firebender"))` |
| `forgecode` | ForgeCode | `.forge/skills` | `~/.forge/skills` | `~/.forge/skills` | `existsSync(join(home, ".forge"))` |
| `fx` | fx | `.agents/skills` | `~/.agents/skills` | `~/.agents/skills (共享直读)` | `existsSync(join(home, ".fx"))` |
| `gemini-cli` | Gemini CLI | `.agents/skills` | `~/.gemini/skills` | `~/.agents/skills (共享直读)` | `existsSync(join(home, ".gemini"))` |
| `github-copilot` | GitHub Copilot | `.agents/skills` | `~/.copilot/skills` | `~/.agents/skills (共享直读)` | `existsSync(join(home, ".copilot"))` |
| `goose` | Goose | `.goose/skills` | `~/.config/goose/skills` | `~/.config/goose/skills` | `existsSync(join(configHome, "goose"))` |
| `grok` | Grok Build | `.grok/skills` | `~/.grok/skills` | `~/.grok/skills` | `existsSync(grokHome)` |
| `hermes-agent` | Hermes Agent | `.hermes/skills` | `~/.hermes/skills` | `~/.hermes/skills` | `existsSync(hermesHome)` |
| `inference-sh` | inference.sh | `.inferencesh/skills` | `~/.inferencesh/skills` | `~/.inferencesh/skills` | `existsSync(join(home, ".inferencesh"))` |
| `jazz` | Jazz | `.jazz/skills` | `~/.jazz/skills` | `~/.jazz/skills` | `existsSync(join(home, ".jazz")) \|\| existsSync(join(cwd, ".jazz"))` |
| `junie` | Junie | `.junie/skills` | `~/.junie/skills` | `~/.junie/skills` | `existsSync(join(home, ".junie"))` |
| `iflow-cli` | iFlow CLI | `.iflow/skills` | `~/.iflow/skills` | `~/.iflow/skills` | `existsSync(join(home, ".iflow"))` |
| `kilo` | Kilo Code | `.agents/skills` | `~/.kilo/skills` | `~/.agents/skills (共享直读)` | `existsSync(join(home, ".kilo")) \|\| existsSync(join(home, ".kilocode"))` |
| `kimchi` | Kimchi | `.kimchi/skills` | `~/.config/kimchi/harness/skills` | `~/.config/kimchi/harness/skills` | `isKimchiInstalled()` |
| `kimi-code-cli` | Kimi Code CLI | `.agents/skills` | `~/.agents/skills` | `~/.agents/skills (共享直读)` | `existsSync(join(home, ".kimi-code")) \|\| existsSync(join(home, ".kimi"))` |
| `kiro-cli` | Kiro CLI | `.kiro/skills` | `~/.kiro/skills` | `~/.kiro/skills` | `existsSync(join(home, ".kiro"))` |
| `kode` | Kode | `.kode/skills` | `~/.kode/skills` | `~/.kode/skills` | `existsSync(join(home, ".kode"))` |
| `lingma` | Lingma | `.lingma/skills` | `~/.lingma/skills` | `~/.lingma/skills` | `existsSync(join(home, ".lingma"))` |
| `loaf` | Loaf | `.agents/skills` | `~/.agents/skills` | `~/.agents/skills (共享直读)` | `existsSync(join(home, ".loaf"))` |
| `mcpjam` | MCPJam | `.mcpjam/skills` | `~/.mcpjam/skills` | `~/.mcpjam/skills` | `existsSync(join(home, ".mcpjam"))` |
| `minimax-code` | MiniMax Code | `.minimax/skills` | `~/.minimax/skills` | `~/.minimax/skills` | `isMiniMaxCodeInstalled()` |
| `mistral-vibe` | Mistral Vibe | `.vibe/skills` | `~/.vibe/skills` | `~/.vibe/skills` | `existsSync(vibeHome)` |
| `moxby` | Moxby | `.moxby/skills` | `~/.moxby/skills` | `~/.moxby/skills` | `existsSync(join(home, ".moxby"))` |
| `mux` | Mux | `.mux/skills` | `~/.mux/skills` | `~/.mux/skills` | `existsSync(join(home, ".mux"))` |
| `opencode` | OpenCode | `.agents/skills` | `~/.config/opencode/skills` | `~/.agents/skills (共享直读)` | `existsSync(join(configHome, "opencode"))` |
| `openhands` | OpenHands | `.openhands/skills` | `~/.openhands/skills` | `~/.openhands/skills` | `existsSync(join(home, ".openhands"))` |
| `ona` | Ona | `.ona/skills` | `~/.ona/skills` | `~/.ona/skills` | `existsSync(join(home, ".ona"))` |
| `pi` | Pi | `.agents/skills` | `~/.agents/skills` | `~/.agents/skills (共享直读)` | `existsSync(join(home, ".pi/agent"))` |
| `posit-assistant` | Posit Assistant | `.posit/assistant/skills` | `~/.posit/assistant/skills` | `~/.posit/assistant/skills` | `isPositAssistantInstalled()` |
| `qoder` | Qoder | `.qoder/skills` | `~/.qoder/skills` | `~/.qoder/skills` | `existsSync(join(home, ".qoder"))` |
| `qoder-cn` | Qoder CN | `.qoder/skills` | `~/.qoder-cn/skills` | `~/.qoder-cn/skills` | `existsSync(join(home, ".qoder-cn"))` |
| `qwen-code` | Qwen Code | `.qwen/skills` | `~/.qwen/skills` | `~/.qwen/skills` | `existsSync(join(home, ".qwen"))` |
| `replit` | Replit | `.agents/skills` | `~/.config/agents/skills` | `~/.agents/skills (共享直读)` | `existsSync(join(cwd, ".replit"))` |
| `reasonix` | Reasonix | `.reasonix/skills` | `~/AppData/Roaming/reasonix/skills`（非 Win 为 `~/.reasonix/skills`） | `~/AppData/Roaming/reasonix/skills` | `existsSync(reasonixHome)` |
| `rovodev` | Rovo Dev | `.rovodev/skills` | `~/.rovodev/skills` | `~/.rovodev/skills` | `existsSync(join(home, ".rovodev"))` |
| `roo` | Roo Code | `.roo/skills` | `~/.roo/skills` | `~/.roo/skills` | `existsSync(join(home, ".roo"))` |
| `sarvam-code` | Sarvam Code | `.agents/skills` | `~/.agents/skills` | `~/.agents/skills (共享直读)` | `existsSync(sarvamHome)` |
| `tabnine-cli` | Tabnine CLI | `.tabnine/agent/skills` | `~/.tabnine/agent/skills` | `~/.tabnine/agent/skills` | `existsSync(join(home, ".tabnine"))` |
| `terramind` | Terramind | `.terramind/skills` | `~/.terramind/skills` | `~/.terramind/skills` | `existsSync(join(home, ".terramind"))` |
| `tinycloud` | Tinycloud | `.tinycloud/skills` | `~/.tinycloud/skills` | `~/.tinycloud/skills` | `existsSync(join(home, ".tinycloud"))` |
| `trae` | Trae | `.trae/skills` | `~/.trae/skills` | `~/.trae/skills` | `existsSync(join(home, ".trae"))` |
| `trae-cn` | Trae CN | `.trae/skills` | `~/.trae-cn/skills` | `~/.trae-cn/skills` | `existsSync(join(home, ".trae-cn"))` |
| `warp` | Warp | `.agents/skills` | `~/.agents/skills` | `~/.agents/skills (共享直读)` | `existsSync(join(home, ".warp"))` |
| `windsurf` | Windsurf | `.windsurf/skills` | `~/.codeium/windsurf/skills` | `~/.codeium/windsurf/skills` | `existsSync(join(home, ".codeium/windsurf"))` |
| `zed` | Zed | `.agents/skills` | `~/.agents/skills` | `~/.agents/skills (共享直读)` | `existsSync(join(configHome, "zed")) \|\| existsSync(join(APPDATA, "Zed")) \|\| existsSync(join(FLATPAK_XDG_CONFIG_HOME, "zed"))` |
| `zcode` | ZCode | `.zcode/skills` | `~/.zcode/skills` | `~/.zcode/skills` | `existsSync(join(home, ".zcode")) \|\| existsSync("/Applications/ZCode.app")` |
| `zencoder` | Zencoder | `.zencoder/skills` | `~/.zencoder/skills` | `~/.zencoder/skills` | `existsSync(join(home, ".zencoder"))` |
| `zenflow` | Zenflow | `.zencoder/skills` | `~/.zencoder/skills` | `~/.zencoder/skills` | `existsSync(join(home, ".zencoder"))` |
| `neovate` | Neovate | `.neovate/skills` | `~/.neovate/skills` | `~/.neovate/skills` | `existsSync(join(home, ".neovate"))` |
| `pochi` | Pochi | `.pochi/skills` | `~/.pochi/skills` | `~/.pochi/skills` | `existsSync(join(home, ".pochi"))` |
| `promptscript` | PromptScript | `.agents/skills` | `(null)` | `(不支持 -g)` | `existsSync(join(cwd, ".promptscript")) \|\| existsSync(join(cwd, "promptscript.yaml"))` |
| `adal` | AdaL | `.adal/skills` | `~/.adal/skills` | `~/.adal/skills` | `existsSync(join(home, ".adal"))` |
| `universal` | Universal | `.agents/skills` | `~/.config/agents/skills` | `~/.agents/skills (共享直读)` | `false`（仅显式 `-a universal` 时使用） |

---

## 五、对照本仓 `scripts/agent-registry.mjs` 的优势与待吸收适配清单

### 1. 本仓已领先 `lark-cli` / `npx skills` 的设计（继续保持）
- **Windows 免权限目录联接（Junction）**：本仓 `scripts/skill-links.mjs` 在 Windows 下使用目录 junction 直连工作区，无需管理员权限或开发者模式，且修改仓库即刻生效、零拷贝漂移。
- **跨目录重复扫描冲突建模**：`npx skills` 未建模 Cursor / Grok 对 `~/.claude/skills`、`~/.codex/skills` 的跨工具兼容扫描，也未收录腾讯 **WorkBuddy**（`~/.workbuddy/skills`）；本仓 `agent-registry.mjs` 的 `skillLocations` 优先级数组能精确识别“经共享生效”与“多目录重复加载”。

### 2. 后续迭代可直接吸收的适配项（关联 #241）
1. **国内版 / 国际版双目录拆分**：
   - **Trae**：区分国际版 `~/.trae/skills`（检测 `~/.trae`）与国内版 **Trae CN** `~/.trae-cn/skills`（检测 `~/.trae-cn`）。
   - **Qoder**（若后续纳入）：区分国际版 `~/.qoder/skills` 与国内版 `~/.qoder-cn/skills`。
2. **既有 Agent 的探测信号加固**：
   - **Antigravity**：`detectPaths` 增加 `[".gemini", "antigravity"]` 与 `[".gemini", "antigravity-cli"]`，与原生 Gemini CLI（`~/.gemini/settings.json`）边界更清晰；同时注意 `skills@1.10.1` 将 Antigravity 标为 `globalReadsCanonical: false`（必须显式挂 `~/.gemini/config/skills`，与本仓 `install-skills.mjs` 默认把 `gemini` 纳入安装目标的实测策略完全吻合）。
   - **Kimi Code**：`detectPaths` 除 `[".kimi-code"]` 外兼容旧版 `[".kimi"]`。
   - **OpenCode**：配置根目录解析在 `OPENCODE_CONFIG_DIR` / `OPENCODE_CONFIG` 之外兼容 `$XDG_CONFIG_HOME/opencode`。
   - **ZCode**：macOS 下增加 `/Applications/ZCode.app` 兜底探测。
3. **默认批量安装策略对齐 `readsCanonicalGlobally`**：
   - 对已核实全局直读 `~/.agents/skills` 的 Agent（Codex、Cursor、Copilot CLI、OpenCode、Pi、ZCode、Kimi、Grok），整档默认同步**只写 `~/.agents/skills`**，不向它们的私有 `skills/` 重复挂链；仅对全局不读 `~/.agents/skills`（或 `globalReadsCanonical: false`）的 Agent（Claude Code、Antigravity、WorkBuddy、CodeBuddy、Trae / Trae CN 等）额外写入专属目录。
4. **候选扩展 Agent 路径储备**（按需加入 Web UI 矩阵）：
   - **Windsurf**（`~/.codeium/windsurf/skills`）、**Roo Code**（`~/.roo/skills`）、**Qwen Code**（`~/.qwen/skills`）、**通义灵码 Lingma**（`~/.lingma/skills`）、**OpenClaw**（`~/.openclaw/skills`，兼容 `.clawdbot` / `.moltbot`）、**Kilo Code**（`~/.kilo/skills`，兼容 `.kilocode`）、**Droid**（`~/.factory/skills`）、**Goose**（`$XDG_CONFIG_HOME/goose/skills`）、**Crush**（`~/.config/crush/skills`）。
