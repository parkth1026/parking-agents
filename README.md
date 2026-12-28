# parking-agents

> 跨平台 AI 编程代理技能工作站与精选技能库（Cross-platform AI coding agent skill workstation & curated skill library）。`skills/` 单树分类、带事务回执复制安装并保护本地改动，`.agents/skills/` 是新技能孵化位。

本仓以[软件工厂设计指南](docs/software-factory/README.md)指导技能、工作流与工程工具的设计。查阅[核心原则](docs/software-factory/principles.md)、[设计模式](docs/software-factory/patterns.md)或[项目文档目录](docs/README.md)。

## 30 秒快速上手 / 30-Second Quickstart

**环境前提 / Prerequisite**：本机仅需安装 **Node.js `>= 20.19`**（朋友使用预构建分享包无需 `npm install` 或前端编译）。

### 1. 朋友零编译图形管理台秒开 / Friend Zero-Build GUI Launch (<1s)

- **Windows**：双击根目录 `manage-skills.cmd`
- **macOS**：双击根目录 `manage-skills.command`（或终端运行 `./manage-skills.command`；通过 `pskills pack` 生成的分享包已自带 `0755` 可执行权限）

本地管理台仅绑定 `127.0.0.1`（自动注入会话令牌防跨站访问），支持一键应用「朋友通用精选」预设、按本机已装 Agent（Claude Code / Codex / Cursor / Antigravity 等 18 类宿主）自动路径去重安装、差异对比与快照恢复。

### 2. `pskills` 命令行常用短命令 / `pskills` CLI Quick Commands

```bash
node scripts/pskills.mjs install --preset friends-starter   # 一键安装朋友通用精选预设 / Install starter preset
node scripts/pskills.mjs doctor                             # 跨宿主健康诊断与冲突排查 / Cross-agent health check
node scripts/pskills.mjs add <owner/repo>                   # 体检并安装外部 GitHub 技能源 / Add external GitHub repo
node scripts/pskills.mjs import skills-profile.json         # 预检并导入朋友分享的配置清单 / Import shared profile
```

收到分享包后，直接使用解压后的文件。转发时发送原始 ZIP，无需重新打包。

**创建分享包 / Create a share bundle**

1. 在本仓库的 Git 根目录确认 `git log -1` 显示要分享的提交。打包器从 `HEAD` 读取源码，在临时目录构建前端。未提交的改动和本地 `dist` 不会进入分享包。
2. 首次打包或前端依赖变更后，运行 `npm --prefix apps/skill-manager ci`。打包器不会自动安装依赖。
3. 运行 `node scripts/pskills.mjs pack`，得到 `artifacts/parking-skills-share.zip`。解压目录没有自己的 Git 提交，不能用来打包。

### 3. 挂载个人或团队私有技能库 / Author Private-Skill Vault Mounting

将公司内网或个人私有技能放在独立私有目录（不进公开树），通过用户级外部源一键挂载，后续在 CLI 与 Web UI 中与内置技能无感同屏查看、安装与更新：

```bash
node scripts/pskills.mjs add <path-to-private-skills>       # 挂载本地私有技能目录并生成受管回执 / Mount private vault
node scripts/pskills.mjs update                             # 同步已挂载外部 Git 源与本地私有目录的最新变更
```

---

## 目录结构

```
skills/                  # ★ 唯一安装源：分类=顶层目录（各分类数量见下表）
├── deprecated/ in-progress/    # 生命周期分类，默认不安装
├── life/ product/ pub/ third-party/ ue/ workflow/
│   └── <分类>/<名字>/SKILL.md  （third-party 保持上游结构：third-party/<来源>/[<组>/]<名字>/）

.agents/skills/          # ★ 新技能孵化位（项目级加载即可用，不参与安装）

AGENTS.md                # ★ 仓库 Agent 约定（.mjs 脚本规则、目录约定、issue/标签/领域文档入口）
CLAUDE.md / GEMINI.md    # 指令文件（@-include AGENTS.md；hooks/session-start 每会话注入它）
GLOSSARY.md              # 领域术语表（单一上下文，决策记录在 docs/adr/，见 docs/agents/domain.md）
CHANGELOG.md             # 面向使用者的可感知变化记录

install-skills.cmd       # 双击进快速安装向导（按检测到的 Agent 去重安装到本机技能目录，见下节）
manage-skills.cmd        # 双击打开本地图形化技能管理工作台（仅监听 127.0.0.1，支持差异对比与历史恢复）
uninstall-skills.cmd     # 双击进卸载菜单（清理已登记宿主目录中未修改的本仓受管副本和受管联接，保留外来目录与本地改动）
scripts/                 # skill-links.mjs 安装核心库 + install/uninstall 入口 + 版本锁步 + evals + vendor/（冻结的 clack TUI bundle）
hooks/                   # SessionStart 注入器（注入 AGENTS.md；Claude Code / Cursor / Copilot CLI 共用）
tests/                   # 结构断言 + 工具名 lint + 安装器测试 + 各平台契约测试
evals/                   # 评测运行工作台（with/without 对照产物；gitignored 临时区，耐久记录在各技能目录）

docs/
├── README.md            # 项目文档目录，按工作查找
├── software-factory/    # 核心原则、设计模式、项目实例与方法评审
├── agents/              # 工单、领域、技能发布、安装与评审约定
├── adr/ design/ research/ retrospectives/
├── install-layout.md / porting-to-a-new-harness.md / testing.md
├── eval-gates-best-practices.md / GOALCONTRACT-GUIDE.md
└── reports/             # 运行生成的报告/审计产物（gitignored）

.claude-plugin/ .cursor-plugin/ .codex-plugin/ .kimi-plugin/
.pi/ .opencode/          # 各平台插件清单与扩展
gemini-extension.json    # Gemini CLI 扩展清单

.aes-workflow/           # 工作流技能族运行时目录（有意入库）
.aes-worktree-board/     # worktree 看板（仅 board.config.json 入库，运行时数据 gitignored）
```

## 安装

### 本机一键安装

给**自己机器上的 agent** 用：双击仓库根的 `install-skills.cmd`（Windows）或 `install-skills.command`（macOS；git clone 直接可双击，zip 下载需先 `chmod +x`）进交互安装——真终端里是方向键 TUI（↑↓ 选择安装范围与目标 Agent、回车取高亮推荐项、Ctrl-C 取消），管道/CI/哑终端自动回退纯文本菜单（每步回车=默认）。支持 Git 克隆仓库，也支持通过 `config/skill-manifest.json` 在无 `.git` 的 ZIP 分发包中离线安装。命令行等价：

```bash
node scripts/install-skills.mjs --set default                   # 兼容物理目标模式：默认装 agents + claude +（检测到时）workbuddy
node scripts/install-skills.mjs --agents codex,claude --set default  # 按 Agent 路由并物理去重写入
```

- `--agents <id,id,...>` —— 按登记的 18 类编程 Agent 推导物理写入目录并自动合并共享目录（`~/.agents/skills`）去重；搭配 `--uninstall --skills a,b` 可跨所有登记目录移除指定本仓受管副本
- `--target agents|claude|workbuddy|gemini|both|all|<PATH>` —— 按传统 4 目录物理目标安装（兼容既有脚本）：`both`=agents+claude；`all`=无条件写入并按需新建包含 workbuddy、gemini 在内的全部 4 个传统物理目标；缺省为 agents + claude +（`~/.workbuddy/skills` 存在时）workbuddy
- `--set default|progress|all` —— 三档套装：**default** 排除 deprecated + in-progress；**progress** 排除 deprecated；**all** 全装
- `--only <分类>` / `--skills a,b,c` —— 显式选择，**绕过套档排除**（如 `--only deprecated`、`--skills cpu-monitor` 能选中 in-progress 里的技能）
- `--mode link|copy`（简写 `--link` / `--copy`）—— **link**（默认）让各宿主目录直接联接到本仓 `skills/`，仓库改动立即生效（无 `.git` 分发包自动回退为受管副本）；**copy** 在多目标时写 1 份带回执的副本到 `~/.agents/skills` 并由其余宿主联接到它，单目标时直接写入该目录
- `--dry-run` 只报告；`--list` 按分类列出技能与各套档是否包含；`--ui` 直接启动图形管理界面

**图形管理界面（Web UI）**：双击独立的 `manage-skills.cmd`（Windows）或 `manage-skills.command`（macOS）直接进入管理台，也可在 CLI TUI 安装完成后按提示打开，或直接运行：

```bash
npm run skill-manager            # 等价于 node scripts/skill-manager.mjs 或 install-skills.mjs --ui
```

首次启动会自动在 `apps/skill-manager/` 下安装前端依赖并构建，随后启动只监听 `127.0.0.1` 的本地服务（带会话令牌与 Host 校验）并打开浏览器。界面支持：
- **技能列表**：显示各宿主安装情况；按副本状态（含已退役副本）筛选，展开查看仓库、已安装版本和文件差异；可逐项修复、刷新回执、备份替换或归档移除退役副本，也可批量预览安装、更新和卸载；
- **Global Instructions 编辑**：统一查看和编辑各 Agent 用户级指令文件（`CLAUDE.md`、`AGENTS.md`、`GEMINI.md`、`copilot-instructions.md` 等），保存前自动备份到 `~/.parking-agents/backups/prompts/`，保留原文件 BOM/CRLF，外部修改时 409 拦截不覆盖；
- **本机状态与历史恢复**：核查 18 类编程 Agent（对应 19 个技能目录，含跨宿主共享目录 `~/.agents/skills`）读取路径、重复加载、失效链接与同名冲突；现役技能批量卸载、指令保存、单副本备份替换与退役副本备份归档均记录在「历史」页并支持快照校验后一键恢复（直接卸载无改动的已退役副本不再保留仓库源，不提供重装恢复）。

默认的 `link` 模式不产生副本。通过宿主目录编辑技能会直接修改仓库文件。`copy` 模式的副本带回执。仓库变动后重新扫描，选中技能并预览更新。修改副本不会自动回写仓库。需要保留的改动请手工带回源码。两边完全一致时，只刷新回执即可。

整档同步会移除套装外及已退役清单中未改动的受管副本。`--only` 和 `--skills` 只处理选中项。卸载用 `uninstall-skills.cmd`、`uninstall-skills.command` 或 `npm run uninstall:skills`（扫描本机全部已存在的登记目录，共登记 19 个位置）。本地有改动或来源无法核实时，保留原目录。

旧安装请按[迁移步骤](docs/agents/skill-installer.md)核对联接和来源。普通安装会把指向本仓的旧联接视为已安装，不会覆盖外来联接、外来目录或宿主自管文件。

### 平台插件安装

支持 9 个 harness。**✅ 表示跑过验收测试**（干净会话里技能能自动触发）；⚠️ 表示集成已写好、契约测试覆盖，但没做端到端验证 —— 装了之后请自己冒烟确认一次。

#### ✅ Claude Code

```bash
claude --plugin-dir /path/to/parking-agents
```

或加进 marketplace 后 `/plugin install parking-skills`。会话开始时 `hooks/session-start` 自动注入仓库约定（AGENTS.md）；技能由 Claude Code 原生发现。

#### ✅ Codex

把仓库作为插件加载，Codex 会原生发现 `skills/`。需要 subagent 类技能的话，在 `~/.codex/config.toml` 里开启：

```toml
[features]
multi_agent = true
```

#### ✅ Pi

```bash
pi install git:https://github.com/parkth1026/parking-agents
```

`package.json` 的 `pi` 字段声明了扩展与技能目录。

#### ⚠️ Cursor

作为插件加载仓库。`.cursor-plugin/plugin.json` 指向 `hooks/hooks-cursor.json`（Cursor 的 hook schema 与 Claude Code 不同，是另一份文件）。

#### ⚠️ Gemini CLI

```bash
gemini extensions install https://github.com/parkth1026/parking-agents
```

`gemini-extension.json` 声明 `GEMINI.md` 为上下文文件，后者 `@`-include 仓库约定（AGENTS.md）。

#### ⚠️ OpenCode

在 `opencode.json` 里加：

```json
{ "plugin": ["https://github.com/parkth1026/parking-agents"] }
```

详见 [.opencode/INSTALL.md](./.opencode/INSTALL.md)。

#### ⚠️ Kimi Code

marketplace 安装，或 `/plugins install` 加 GitHub URL。工具映射由 `.kimi-plugin/plugin.json` 的 `skillInstructions` 字段内联声明。

#### ⚠️ Copilot CLI / Antigravity

两者都复用 Claude Code 的插件路径。Copilot CLI 靠 `COPILOT_CLI` 环境变量走 hook 的第三个分支；Antigravity 无专属映射文件（原 `antigravity-tools.md` 已随引导技能架构移除）。

#### ❌ VS Code Copilot（不适配）

它没有 session-start hook，无法满足自动注入的硬性要求。如需手动配置技能，参考 `scripts/install-skills.mjs` 的规则，将每个技能单独复制到宿主技能目录。原因见 [docs/porting-to-a-new-harness.md](./docs/porting-to-a-new-harness.md) 附录 B。

## 跨平台是怎么做到的

三层结构，零构建、零依赖：

1. **`skills/` 逐字共享** —— 所有平台读同一份正文。技能正文只写**动作**（"读一个文件"、"派发一个子代理"），从不指名具体工具。这就是同一份正文能在 9 个平台上原封不动运行的原因。
2. **每平台一份工具映射，只写差异，内联在该平台的注入器里** —— Pi 在 `piToolMapping()`、OpenCode 在 `openCodeToolMapping()`、Kimi 在 manifest 的 `skillInstructions`，各自是唯一真源。**工具面已覆盖全部动作的平台不需要映射**（Claude Code / Cursor / Copilot CLI 都没有）。
3. **每平台一个会话开始注入器** —— Shape A 平台（Claude Code / Cursor / Copilot CLI）注入仓库约定（AGENTS.md），Shape B 平台（Pi / OpenCode）注入各自的内联映射。早期由 `using-parking-skills` 引导技能统一承载，该技能已移除（048efac），注入器现已自包含。

> **会话开始注入就是集成本身。** 没有它，约定与映射只是躺在磁盘上的死文本 —— 存在，但永远不会被送到模型面前。

⚠️ **技能正文里不允许出现任何 harness 的工具名。** 一句 "use the Agent tool" 在一个平台上正确，在另外八个平台上静默出错。`npm test` 里的 `tests/skills/test-no-tool-names.mjs` 会拦下来。缺能力的修法永远是**改该平台的内联映射**，不是改技能正文。

## Skills（`skills/` 单树）

`skills/` 是唯一安装源，分类=顶层目录。deprecated、in-progress 是生命周期分类，默认不被安装（default 档排除两者，progress 档排除 deprecated）；新技能在 `.agents/skills/` 孵化，满足 `parking-skill-creator` 必含标准、自测通过并核验真实任务结果后用 `git mv` 晋级进树，见 [自研技能晋级约定](./docs/agents/skill-release.md)。

| 分类 | 数量 | 内容 | default 档 |
|---|---|---|---|
| deprecated | 6 | 已废弃技能 | ✗ |
| in-progress | 5 | 开发中技能 | ✗ |
| life | 1 | 生活类（shopping-deep-research） | ✓ |
| product | 5 | 产品与商业评审、调研 | ✓ |
| third-party | 48 | 上游同步产物，保持上游目录结构：mattpocock-skills 27、ui-ux-pro-max-skill 7、weknora 2，以及 nuwa-skill、diagram-design、guizang-ppt-skill、playwright-cli、shadcn、modern-web-guidance、humanizer-zh、gh、drawio-mcp、react-doctor、anti-ai-writing-kit-zh、ssh-easy-link 各 1（共 15 个来源，版本见各自 `UPSTREAM.md`，流程见 [同步说明](docs/agents/skill-upstream-sync.md)） | ✓ |
| pub | 22 | 自有对外发布技能 | ✓ |
| ue | 7 | Unreal Engine 与 Jenkins 相关 | ✓ |
| weknora | 1 | WeKnora Wiki、治理、原始 API 与跨领域编排入口（联动官方 `weknora-shared` 与 `weknora-rag-search`） | ✓ |
| workflow | 16 | aes-* 访谈/工作流家族与通用流程 | ✓ |

**仅用户可调用** = frontmatter 标 `disable-model-invocation: true`，只能由人显式调用；其余模型按 `description` 自行匹配触发。

### third-party/mattpocock-skills/engineering/ —— 日常写码

| Skill | 说明 | 触发 |
|---|---|---|
| code-review | 双轴审查：Standards + Spec，并行 subagent | 模型 |
| codebase-design | 深模块设计的共享词汇 | 模型 |
| diagnosing-bugs | 硬 bug 与性能回归的诊断循环 | 模型 |
| domain-modeling | 构建与打磨领域模型，维护 ADR | 模型 |
| prototype | 一次性原型，回答设计问题 | 模型 |
| research | 对高可信一手来源做调研并落成 Markdown | 模型 |
| pr | 拉取请求正文结构：最小可视化摘要、前后证据与风险分级 | 模型 |
| matt-tdd | 红绿重构循环：测试驱动开发（上游目录 `tdd`，改名避让 pstack-orca） | 模型 |
| wizard | 生成 bash 向导，带人走完只有人能做的步骤（密钥/CI/第三方控制台） | 模型 |
| ask-matt | 路由器：问哪个技能适合当前处境 | 仅用户 |
| grill-with-docs | 质询的同时产出 ADR 与术语表 | 仅用户 |
| implement | 按 spec/工单实施，约定缝处走 /matt-tdd，收尾 /code-review | 仅用户 |
| implement-spec | 按依赖图并行编排子代理在集成主干上实现完整 spec | 仅用户 |
| improve-codebase-architecture | 扫描深化机会 → HTML 报告 → 逐个质询 | 仅用户 |
| retro | 会话后复盘并改进编程代理环境、检查脚本与编码规范 | 仅用户 |
| setup-matt-pocock-skills | 为仓库配置 engineering 技能（跑一次） | 仅用户 |
| to-spec | 把当前对话综合成 spec 并发布到 issue tracker | 仅用户 |
| to-tickets | 把计划拆成带阻塞边的 tracer-bullet 工单 | 仅用户 |
| triage | 用状态机推进 issue 与外部 PR 的分诊 | 仅用户 |
| wayfinder | 把超大工作量规划成决策工单地图 | 仅用户 |

### third-party/mattpocock-skills/productivity/ —— 通用工作流

| Skill | 说明 | 触发 |
|---|---|---|
| grilling | 对计划、决策、想法做穷追不舍的质询 | 模型 |
| writing-for-agents | 为 agent 写文档：skills、AGENTS.md | 模型 |
| grill-me | 穷追不舍的访谈，打磨计划或设计 | 仅用户 |
| handoff | 把当前对话压缩成交接文档 | 仅用户 |
| matt-teach | 把当前目录当作有状态的教学工作区（上游目录 `teach`，改名避让 pstack-orca） | 仅用户 |
| to-questionnaire | 把答不了的决策变成问卷交给能答的人 | 仅用户 |
| wait-what | 消息没看懂时立刻喊停，用 GLOSSARY.md 词汇重新讲 | 仅用户 |

### pub/ —— 对外发布参考

| Skill | 说明 | 触发 |
|---|---|---|
| aes-glab | glab CLI（自建 GitLab 实例）：安装、钥匙串认证与 issue/MR 使用范式 | 模型 |
| manage-skills | 本机技能体检、冲突排查与按宿主去重装卸/无损接管（两段式安全契约） | 模型 |
| simplify | 审查当前 diff 的复用/质量/效率，按需窄幅修复 | 模型 |

> third-party/mattpocock-skills/ 出自 [Matt Pocock 的 skills](https://github.com/mattpocock/skills)，迁移时**保持正文原文**便于将来同步上游。ue/、workflow/、life/ 的技能说明见各自 SKILL.md。

## 开发

```bash
npm test
```

零依赖纯 Node。跑：aes-qa 截图证据契约、技能发现与结构断言、安装器夹具（套装排除/套装外清除/选装/卸载全清）、**工具名 lint**、session-start hook 的三种 JSON 形状、Pi 扩展注入与去重、各平台 manifest 契约、跨 manifest 版本一致性（`--check` / `--audit`）、`check:repo` 跨平台结构检查器。

**这些测试的价值在于把静默失败变成响亮失败** —— 技能加载在所有平台上都无报错、无警告，出错时技能只是不出现。详见 [docs/testing.md](./docs/testing.md)。

- 哪些文件多平台共享、哪些必须放固定位置 → [docs/install-layout.md](./docs/install-layout.md)
- 增加新平台支持 → [docs/porting-to-a-new-harness.md](./docs/porting-to-a-new-harness.md)
- 测试分层与验收标准 → [docs/testing.md](./docs/testing.md)
- issue / 分诊标签 / 领域文档约定 → [docs/agents/](./docs/agents/)
- 自研技能评测与分类晋级 → [docs/agents/skill-release.md](./docs/agents/skill-release.md)

`npm run evals` 独立于 `npm test`。它执行技能自测，列出已有的可选评测记录。晋级时另行核验任务结果。

```bash
npm run evals -- --list
npm run evals
npm run evals -- --skill parking-skill-creator
```

版本升级（七份 manifest 锁步）：

```bash
node scripts/bump-version.mjs 0.2.0
```

---

> 本仓库是个人自用，**体系还在建设中**，内容随实践增删，不保证稳定。
