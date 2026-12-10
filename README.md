# parking-agents

> 个人自用的跨平台 skill 开发与发布仓库。`skills/` 单树分类、junction 即时生效，`.agents/skills/` 是新技能孵化位。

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

install-skills.cmd       # 双击进安装菜单（junction 本机技能目录，见下节）
uninstall-skills.cmd     # 双击进卸载菜单（全清指向本仓 skills/ 的链接）
scripts/                 # skill-links.mjs 安装核心库 + install/uninstall 入口 + 版本锁步 + evals + vendor/（冻结的 clack TUI bundle）
hooks/                   # SessionStart 注入器（注入 AGENTS.md；Claude Code / Cursor / Copilot CLI 共用）
tests/                   # 结构断言 + 工具名 lint + 安装器测试 + 各平台契约测试
evals/                   # 评测运行工作台（with/without 对照产物；gitignored 临时区，耐久记录在各技能目录）

docs/
├── agents/              # issue-tracker / triage-labels / domain / skill-release 四份约定
├── adr/ research/ retrospectives/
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

### 本机一键安装（junction 安装器）

给**自己机器上的 agent** 用：双击仓库根的 `install-skills.cmd`（Windows）或 `install-skills.command`（macOS；git clone 直接可双击，zip 下载需先 `chmod +x`）进交互安装——真终端里是方向键 TUI（↑↓ 选择、回车取高亮推荐项：**默认目标 + default 档**、Ctrl-C 取消），管道/CI/哑终端自动回退纯文本菜单（每步回车=默认）。命令行等价：

```bash
node scripts/install-skills.mjs --set default   # 目标缺省 = agents + claude +（检测到时）workbuddy / gemini
```

- `--target agents|claude|workbuddy|gemini|both|all` —— both=agents+claude（旧语义不变）；all=含 workbuddy、gemini 的全部目标；**缺省**为 agents + claude，另当 `~/.workbuddy/skills` 存在时自动附加 workbuddy，当 `~/.gemini/config` 存在时自动附加 gemini（安装到 `~/.gemini/config/skills/<技能名>/SKILL.md`）
- `--set default|progress|all` —— 三档套装：**default** 排除 deprecated + in-progress；**progress** 排除 deprecated；**all** 全装
- `--only <分类>` / `--skills a,b,c` —— 显式选择，**绕过套档排除**（如 `--only deprecated`、`--skills cpu-monitor` 能选中 in-progress 里的技能）
- `--dry-run` 只报告；`--list` 按分类列出技能与各套档是否包含；`--ui` 直接启动图形管理界面

**图形管理界面（Web UI）**：默认双击 `install-skills.cmd` / `install-skills.command` 仍先进 CLI 交互菜单，菜单里可直接选「打开图形管理界面」，或在 CLI 安装完成后顺手进入界面；也可以直接运行：

```bash
npm run skill-manager            # 等价于 node scripts/skill-manager.mjs 或 install-skills.mjs --ui
```

首次启动会自动在 `apps/skill-manager/` 下安装前端依赖并构建，随后启动只监听 `127.0.0.1` 的本地服务（带会话令牌与 Host 校验）并打开浏览器。界面支持：
- **技能矩阵**：覆盖本机已装的 14 个主流 Agent + 共享 `~/.agents`（显示本仓链接 / 外来技能 / 经共享生效 / 多目录重复 / 坏链接），支持单格安装/移除（含外来技能，真实目录移到 `skills-backup-<ts>/` 可恢复）以及按套档预览并批量同步；
- **System Prompt 编辑**：统一查看和编辑各 Agent 用户级指令文件（`CLAUDE.md`、`AGENTS.md`、`AGENTS.override.md`、`GEMINI.md`、`copilot-instructions.md`、`SYSTEM.md` 等），保存前自动备份到 `~/.parking-agents/backups/prompts/`，保留原文件 BOM/CRLF，外部修改时 409 拦截不覆盖；
- **Agent 与目录体检**：展示每个 Agent 的路径核实状态（已核实 / 仅本机观察 / 未核实）与一键清理坏链接。

每个技能一条 junction 指向 `skills/<分类>/<名字>/`，agent 直读工作区、永不漂移；**整档安装**（菜单或 `--set`）会把套装外的本仓旧链接一并收走（从 all 档切回 default 档时 deprecated/in-progress 链接自动清除），`--only` / `--skills` 则是外科手术式选择、只动选中项。已存在的真实目录先挪进 `skills-backup-<ts>/`；每次安装附带体检：清死链、报告异常项，lark-* 等外来链接不动，WorkBuddy 的 `_bm_*.json`、Claude 的 `.trash` 等宿主自管文件不报不碰。POSIX 下退化为普通 symlink。

> **WorkBuddy 注意**：WorkBuddy 扫描器是否跟随 junction 未经官方文档保证（本机实测可用）。若安装后技能未出现在 WorkBuddy 里，改用 `--skills` 明确装一个技能验证；写回风险（WorkBuddy 向技能目录写元数据会经 junction 落到本仓工作树）已知，遇到脏文件 `git checkout` 即可。

卸载：双击 `uninstall-skills.cmd`（Windows）/ `uninstall-skills.command`（macOS）或 `npm run uninstall:skills`，删除目标里**所有**指向本仓 `skills/` 的链接（含历史上装的 deprecated/in-progress），外来项与真实目录不动，目标选择语义与安装器一致。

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

它没有 session-start hook，无法满足自动注入的硬性要求。且 `skills/` 已改为三分类两层布局，不再能靠单条 junction 满足「扁平一层」的发现要求 —— 如确需使用，参考 `scripts/install-skills.mjs` 的扁平化规则逐技能挂接。原因见 [docs/porting-to-a-new-harness.md](./docs/porting-to-a-new-harness.md) 附录 B。

## 跨平台是怎么做到的

三层结构，零构建、零依赖：

1. **`skills/` 逐字共享** —— 所有平台读同一份正文。技能正文只写**动作**（"读一个文件"、"派发一个子代理"），从不指名具体工具。这就是同一份正文能在 9 个平台上原封不动运行的原因。
2. **每平台一份工具映射，只写差异，内联在该平台的注入器里** —— Pi 在 `piToolMapping()`、OpenCode 在 `openCodeToolMapping()`、Kimi 在 manifest 的 `skillInstructions`，各自是唯一真源。**工具面已覆盖全部动作的平台不需要映射**（Claude Code / Cursor / Copilot CLI 都没有）。
3. **每平台一个会话开始注入器** —— Shape A 平台（Claude Code / Cursor / Copilot CLI）注入仓库约定（AGENTS.md），Shape B 平台（Pi / OpenCode）注入各自的内联映射。早期由 `using-parking-skills` 引导技能统一承载，该技能已移除（048efac），注入器现已自包含。

> **会话开始注入就是集成本身。** 没有它，约定与映射只是躺在磁盘上的死文本 —— 存在，但永远不会被送到模型面前。

⚠️ **技能正文里不允许出现任何 harness 的工具名。** 一句 "use the Agent tool" 在一个平台上正确，在另外八个平台上静默出错。`npm test` 里的 `tests/skills/test-no-tool-names.mjs` 会拦下来。缺能力的修法永远是**改该平台的内联映射**，不是改技能正文。

## Skills（`skills/` 单树）

`skills/` 是唯一安装源，分类=顶层目录。deprecated、in-progress 是生命周期分类，默认不被安装（default 档排除两者，progress 档排除 deprecated）；新技能在 `.agents/skills/` 孵化，五件套评测门槛过了 `git mv` 晋级进树，见 [自研技能晋级约定](./docs/agents/skill-release.md)。

| 分类 | 数量 | 内容 | default 档 |
|---|---|---|---|
| deprecated | 6 | 已废弃技能 | ✗ |
| in-progress | 5 | 开发中技能 | ✗ |
| life | 1 | 生活类（shopping-deep-research） | ✓ |
| product | 5 | 产品与商业评审、调研 | ✓ |
| third-party | 105 | 上游同步产物，保持上游目录结构：pstack 60、mattpocock-skills 27、ui-ux-pro-max-skill 7，以及 nuwa-skill、diagram-design、unslop、guizang-ppt-skill、playwright-cli、shadcn、modern-web-guidance、humanizer-zh、gh、drawio-mcp、react-doctor 各 1（共 14 个来源，版本见各自 `UPSTREAM.md`，流程见 [同步说明](docs/agents/skill-upstream-sync.md)） | ✓ |
| pub | 18 | 自有对外发布技能 | ✓ |
| ue | 7 | Unreal Engine 与 Jenkins 相关 | ✓ |
| workflow | 15 | aes-* 访谈/工作流家族与通用流程 | ✓ |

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
| resolving-merge-conflicts | 逐 hunk 解决进行中的 merge / rebase 冲突 | 模型 |
| tdd | 红绿重构循环：测试驱动开发 | 模型 |
| wizard | 生成 bash 向导，带人走完只有人能做的步骤（密钥/CI/第三方控制台） | 模型 |
| ask-matt | 路由器：问哪个技能适合当前处境 | 仅用户 |
| grill-with-docs | 质询的同时产出 ADR 与术语表 | 仅用户 |
| implement | 按 spec/工单实施，约定缝处走 /tdd，收尾 /code-review | 仅用户 |
| improve-codebase-architecture | 扫描深化机会 → HTML 报告 → 逐个质询 | 仅用户 |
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
| teach | 把当前目录当作有状态的教学工作区 | 仅用户 |
| to-questionnaire | 把答不了的决策变成问卷交给能答的人 | 仅用户 |
| wait-what | 消息没看懂时立刻喊停，用 GLOSSARY.md 词汇重新讲 | 仅用户 |

### pub/ —— 对外发布参考

| Skill | 说明 | 触发 |
|---|---|---|
| aes-glab | glab CLI（自建 GitLab 实例）：安装、钥匙串认证与 issue/MR 使用范式 | 模型 |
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

评测入口独立于 `npm test`（避免真实模型评测意外耗时或耗 key）：

```bash
npm run evals --list
npm run evals
npm run evals -- --skill parking-skill-creator
```

版本升级（七份 manifest 锁步）：

```bash
node scripts/bump-version.mjs 0.2.0
```

---

> 本仓库是个人自用，**体系还在建设中**，内容随实践增删，不保证稳定。
