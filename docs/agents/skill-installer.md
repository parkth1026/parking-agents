# 技能安装器与图形化工作台架构边界

本文件说明本仓技能安装管线与 `apps/skill-manager/` 的职责切分及不可破不变量。

## 两种安装模式

安装器支持 `link` 和 `copy`。默认值是 `link`。`pskills install`、`pskills preset apply`、`pskills import` 和 `scripts/install-skills.mjs` 都接受 `--mode link|copy`，简写是 `--link` 和 `--copy`。同时给出两种模式或给出其他值时，命令返回 2。`pskills protocol` 用 `installModes` 和 `defaultInstallMode` 声明支持范围。

| 模式 | 写入内容 | 仓库改动何时生效 |
| --- | --- | --- |
| `link` | 每个目标目录写一条目录联接（Windows 用 junction，POSIX 用 symlink），指向 `<仓库>/skills/.../<技能>` | 立即生效 |
| `copy` | `~/.agents/skills/<技能>` 写 1 份带回执的共享副本。其余目标目录写联接，指向共享副本 | 重新安装后生效 |

规则如下。

1. `copy` 只有 1 个目标目录时，直接在该目录写副本，不建联接。`--project` 和单个 `--target` 属于这种情况。
2. `copy` 有 2 个以上目标目录、但未选中 `~/.agents/skills` 时，安装器把它加入计划。预览中该目录带 `canonicalStore: true` 和 `implicit: true`。整档同步不清理这个附加目录。
3. `link` 遇到不在仓库 `skills/` 内的来源，或当前仓库是分发包（`publicBundle: true`）或无 `.git` 的导出目录时，改用 `copy` 并在 `plans[].fallbackReason` 写明原因。第 1 层拉取技能和外部源技能同理，安装器不把宿主目录联接到缓存或临时分发包。
4. 已知经目录联接会失效的第三方技能（如 `anti-ai-writing-kit-zh`）在两种模式下均对每个目标写独立受管副本（`plans[].kind` 为 `independent-copy`），并写明原因。
5. 操作系统拒绝建立联接时，安装器在该目录写副本。`plans[].kind` 为 `copy-fallback`。
6. 共享副本未就绪时，安装器跳过依赖它的联接。
7. 预览锚定模式、槽位状态、物理归属、目标路径与受影响的关联宿主（`copy` 额外锚定内容摘要；`link` 在目标路径和槽位不变时直接读取仓库最新文件）。预览记录目标目录和关联宿主目录的物理位置，以及已存在父目录的文件标识（设备号与 inode）。父联接改指、或同一路径的父目录被改名后重建，旧确认都失效。执行层按变化发生的时间处理：
   - 提交前预览摘要失配：整批返回 409，零写入。
   - 提交后发生并发竞争，执行层在锁内核对时发现：安装器跳过冲突项，该项保留原状，其他项继续执行。外部源移除仍注销登记，并把冲突项列为跳过。
8. preset 保存与 profile 导出保留 `installMode`；应用/导入时按「显式命令行参数 > 已保存的 `installMode` > 默认 `link`」生效，旧版无该字段的文件默认按 `link` 处理。

`link` 模式下，宿主目录里的文件就是仓库文件。通过宿主路径编辑文件会直接修改仓库工作区。测试需要改写已安装文件时，必须加 `--copy`。

### 联接的归属与保护

联接没有回执。安装器每次按联接指向判断归属，实现位于 `scripts/skill-install-mode.mjs` 的 `inspectManagedLink`。

| 状态 | 判定 | 允许的操作 |
| --- | --- | --- |
| `linked-repo` | 指向仓库 `skills/` 内的同名技能 | 保持、改换模式、卸载 |
| `linked-canonical` | 指向 `~/.agents/skills/<技能>`，且该条目由本安装器管理 | 保持、改换模式、卸载 |
| `broken-managed-link` | 目标在上述两处，但已失效或名称不符 | 重新安装时修复，卸载时移除 |
| 外来联接 | 指向其他位置 | 保护并跳过 |

- 安装器替换或移除联接时，只处理联接本身，不处理目标内容。
- 副本与回执一致时可以改为联接。有本地修改、缺失文件或用户定制文件的副本保持原样。
- 卸载共享副本前，安装器查找仍联接到它的其他宿主目录（合并当前已登记目录与 `~/.agents/skills/.skill-install/canonical-links.json` 记录的历史联接路径和登记时的物理位置，按物理槽位去重），先把每条联接换成独立副本。预览在 `materialized` 中列出这些目录。
- 整个查找、提升和移除过程持有共享目录的锁。加锁顺序固定为先共享目录、后宿主目录。共享目录被其他进程占用时，安装器不改动任何宿主。
- 出现以下任一情况时，安装器保留共享副本：关联路径或其上级联接不可达；宿主目录有未完成的、旧目标或新目标指向该共享副本的联接切换事务（槽位为空或非空都检查）；替换失败。
- 旧版本写入的 `canonical-links.json` 记录没有 `physicalLinkPath`。下一次触及该宿主的安装或同步操作验证到健康联接时，安装器在锁内补写该字段。补写之前父联接已经改指的目录，安装器无法事后反推。补写失败包括：共享目录被其他进程占用；取得锁后目录已变化或不可达；登记与原物理位置不匹配；读写登记出错。补写失败时，安装器不把该技能计为“保持”。它跳过该项，保留现有联接，并报告失败原因；活锁时附占锁 PID。改指目录之前，先恢复原路径或解除占用，再重试。
- `recover` 在前滚前核对新联接目标，在恢复旧联接前核对旧联接目标。目标须包含普通文件 `SKILL.md`，且安装器能实际打开并读取它。同名目录、文件符号链接和被 Windows 独占锁占用的文件都不算。授权根（仓库 `skills/` 或共享目录）须是事务开始时的同一个物理目录。仓库联接须解析到仓库 `skills/` 内的同名技能；共享联接须指向健康的受管共享条目。新目标无效且旧条目有效时，`recover` 恢复旧条目。两者都无效时，保留现场并列入 `pending`。
- 事务备份在崩溃后被改动或换入时，`recover` 保留备份和日志，列入 `pending` 供人工检查。清理只信任与本次事务原回执一致的备份回执。旧版安装器的日志没有原回执摘要。此时若备份与事务快照不一致，安装器不信任备份内的任何回执。只有备份内每个文件都与当前目标的同路径文件内容一致时，安装器才清理备份；否则保留整份备份并列入 `pending`。
- `doctor` 把 `linked-repo` 和 `linked-canonical` 计为正常安装，把 `broken-managed-link` 和外来联接列为问题，并核查历史登记的联接。
- 实测基线说明：本轮真实文件系统验证在 Windows（junction）完成；macOS 大小写敏感卷与 Linux symlink 分支尚未在本机实机验证。

## 副本与核对

1. `copy` 模式的共享副本、单目标副本和回退副本都带 `.skill-receipt.json`。打开管理器、重新扫描或执行操作后，管理器按实际目录核对本地文件、上次回执和当前发布清单。
2. 管理器按相对路径和 SHA-256 核对文件。提交号用于追溯。第三方另核对上游提交、转换规则和锁定文件摘要。仓库有变化时，选中技能并预览安装，只更新未修改的副本。回执不保存原文。文本视图比较当前仓库与本地内容。二进制或超过 256 KiB 的文件显示大小和摘要。
3. 本地新增、修改或缺少文件时，自动更新和卸载都跳过该项。技能运行时在安装目录里生成的 `__pycache__/`、`*.pyc` 不算本地新增；发布清单自带的 `.pyc` 仍按受管文件核对。把需要的修改手工带回源码后，若两边完全相同，选择“只刷新回执”。需要放弃受管修改时，单独确认“备份并替换”（原副本完整备份，同时携带 `config/skill-lifecycle.json` 登记的 `preservedUserFiles` 用户定制文件）。备份路径显示在详情中，恢复时逐级拒绝链接并核对快照摘要。
4. Git 工作区使用已跟踪文件的当前字节。新文件先加入版本管理，或用下方单项命令逐个指定 `--include-untracked` 或 `--exclude-untracked`。参数使用相对技能目录的路径。回执保存选择。后续新增文件仍需核对。无 Git 的分发包或无 `git` 可执行文件的环境用 `config/skill-manifest.json` 将仓库相对技能目录映射到文件路径数组（增删跟踪技能文件后运行 `npm run build:skill-manifest` 更新，由 `npm run check:skill-manifest` 与 `pre-commit` 的 `node scripts/check-skill-registration.mjs --staged` 暂存索引校验锁步保护）。没有清单时停止写入。
5. 整档同步只清理档外、同源且无本地变化的受管副本。`--only` 和 `--skills` 仅操作选中项。普通安装和卸载保留外来联接、未接管目录和宿主元数据。

```powershell
node scripts/pskills.mjs install --agents codex,claude --skills story-workflow --dry-run
node scripts/pskills.mjs install --agents codex,claude --skills story-workflow
node scripts/pskills.mjs install --agents codex,claude --skills story-workflow --mode copy
node scripts/pskills.mjs status --json
node scripts/pskills.mjs doctor --json
node scripts/pskills.mjs remove --skills story-workflow
node scripts/skill-install-copy.mjs status --target "$HOME/.agents/skills" --name story-workflow --json
```

单项操作使用 `node scripts/skill-install-copy.mjs <操作> --target <宿主技能目录> --skill-dir <来源目录> --expected-preview <上次预览的 preview>`。文件缺失用 `repair`。整目录丢失且日志证明曾安装时用 `restore`。两边内容一致时用 `refresh`。占用时稍后重试。异常退出后用 `recover --target <宿主技能目录>` 检查事务日志。不要删除 `.skill-install`。

## 从旧联接迁移

指向本仓的旧联接现在就是 `linked-repo`，可以直接保留。需要改为副本时，运行 `pskills install --mode copy`。下面的脚本用于需要逐项计划、备份和回读的迁移，它把每条联接改为独立副本。

1. 用 `node scripts/skill-install-copy.mjs baseline --out <盘点文件>` 记录所有已登记位置。
2. 运行 `node scripts/migrate-skill-links.mjs plan <新计划.json> [选择.json]`。核对安装名、实际目标和来源。选择文件以安装名为键，值为包含 `include` 和 `exclude` 数组的对象。只填写已核对的未跟踪文件。遇到 `blocked` 或 `preserve` 时查明原因，保留未确认条目。
3. 运行 `node scripts/migrate-skill-links.mjs apply <计划.json>`。脚本重新检查预览，在目标卷暂存并核验完整副本。它将原联接移到宿主技能目录旁的 `.skills-previous-links`。退役断链还须通过旧发布清单和退役提交核对。计划旁的 `.jsonl` 逐项记录旧目标和备份位置。中断后可使用同一计划续跑。保留计划和记录，勿公开本机路径。
4. 运行 `node scripts/migrate-skill-links.mjs verify <计划.json>` 并复跑盘点。脚本逐项核对备份联接和原目标。备份丢失或指向变化时，脚本返回非零。若中断发生在副本替换之后、记录写入之前，重新执行 `apply` 会根据宿主事务日志和备份补齐记录。核对外来条目未变。若本仓有效联接或断链仍有余量，继续处理未决项。
5. 运行 `node tests/skills/test-installed-entries.mjs` 验证隔离副本。当前机器的共享、Claude 和 WorkBuddy 目录都安装了相关技能时，可加 `--verify-hosts`。检查合法和非法依赖、帮助正文及离线渲染产物。

## 四层文件职责与 `generatorHash` 冻结边界

1. **`scripts/skill-links.mjs`（冻结核心，勿随意改动）**
   - 负责发现 `skills/` 树、解析 `SKILL.md` frontmatter 。它调用 `skill-install-batch.mjs` 执行选择。命令行和管理器都用 `skill-install-copy.mjs` 写入和恢复，用 `skill-install-publication.mjs` 核对发布清单，用 `skill-install-state.mjs` 判定状态和允许的操作。它导出的 `installSkills` 只写独立副本，不区分模式。命令行和管理器改用下方的批量层。
   - **隐藏耦合警告**：`scripts/upstream/sync.mjs` 的 `toolHash()` 直接将 `scripts/skill-links.mjs` 原始字节纳入哈希，并与 `config/upstream-skills.lock.json` 中所有上游源的 `generatorHash` 逐一比对。修改 `scripts/skill-links.mjs` 的任何字节（含注释）都会使 `npm run check:upstream-sync` 失败并要求全量 `rebuild --source all`。
   - 新增 Agent 路由、策展分类、GUI 扫描或安全修复逻辑**一律放入下方扩展层**，不改 `scripts/skill-links.mjs`。

   - 模式层在扩展文件中：`skill-install-mode.mjs` 定义模式、纯函数 `planSkillTopology` 和联接操作；`skill-install-batch.mjs` 的 `installBatch` 与 `uninstallBatch` 按「先共享副本、后联接」和「先联接、后共享副本」的顺序执行。

2. **`scripts/agent-registry.mjs`（宿主路径与指令登记表）**
   - 单一权威数据源：定义各编程 Agent 的探测信号、技能读取优先级（`reads`）、写入去重策略（`writeMode: "shared" | "own"`）、环境变量覆盖以及每宿主唯一权威 `Global Instructions` 路径。
   - 新增或修订宿主路径前，先用 `node scripts/probe-agent-binary.mjs <cmd-or-exe> ".agents/skills" "AGENTS.md"` 对本机实际二进制取证。

3. **`scripts/skill-routing.mjs` + `config/catalog.json`（策展质量门与按宿主路由执行层）**
   - `config/catalog.json` 定义 5 套核心套装、6 大单技能业务分类与精选推荐清单，解耦只读的 `skills/third-party/` 目录。
   - `scripts/skill-routing.mjs` 为 CLI（`scripts/install-skills.mjs`）与 GUI 服务端提供同一套三层简介质量门与物理路径归一化去重计划/执行实现。新增正式技能必须运行 `node scripts/register-skill.mjs` 归入 `config/catalog.json`，由 `node scripts/check-skill-registration.mjs` 与 `test:skill-manager` 常驻校验。

4. **`apps/skill-manager/`（独立前端工作台与本地回环服务）**
   - 依赖完全隔离在 `apps/skill-manager/package.json`，严禁写入仓库根 `package.json`。
   - `server/server.mjs` 仅监听 `127.0.0.1`（交互首选端口 `18420`，占用自动回退；单实例状态写入 `~/.parking-agents/skill-manager-runtime.json`），强制校验 `Host` 头与 `X-Session-Token`，所有磁盘写操作与资源管理器定位（`POST /api/fs/reveal`）必须走登记白名单闭集。

## 第三方依赖

删除发布副本或升级来源前，先在仓库根目录核对 [依赖声明](../../config/third-party-dependencies.json)。按 `source` 查 `sources` 中的提交和标签。用 `kind` 区分运行时调用、测试读取和目录引用。测试的 `files` 列出实际读取或验证的文件。`external` 记录外部仓库演练，`excluded` 说明排除理由。

1. 运行 `node scripts/check-third-party-deps.mjs --scan`。检查 `candidates` 中的新引用。命令名、测试样本和技能名可能相同。脚本能拦截未声明的 `skill:<安装名>` 与显式来源文件路径。人工核对自由文本和动态拼接的路径。
2. 新增消费者时，在 `scripts/check-third-party-deps.mjs` 的 `buildDeclarations` 中补充读取依据和文件范围。调整 Story 的依赖时更新 [阶段表](../../skills/workflow/story-workflow/references/matt-routing.md)。
3. 审核上游变更并更新锁文件后，运行 `node scripts/check-third-party-deps.mjs --write`。核对总表及 Story 随包声明的差异。随包声明只包含该技能需要的版本、安装名和文件哈希。
4. 运行 `npm run check:third-party-deps` 和 `npm run test:third-party-deps`。校验命令只读。来源版本、文件内容、消费者或随包声明不一致时返回非零。`npm run check:upstream-sync` 包含此校验，`npm test` 包含隔离安装回归。

## 验证命令

- 后端、策展完整性、前端类型与 Biome 静态检查：`npm run test:skill-manager`
- 统一短命令 CLI、双平台探测与 `doctor` 体检回归：`node --test tests/skills/test-pskills-cli.mjs`
- 安装模式、联接保护、模式切换与入口脚本回归：`node --test tests/skills/test-install-modes.mjs`
- CLI 安装与卸载回归：`node tests/skills/test-install-skills.mjs`
- 前端独立静态检查：`npm --prefix apps/skill-manager run check`
- 前端真实浏览器冒烟 E2E：`npm --prefix apps/skill-manager run test:e2e`
- 启动脚本与插件清单权限校验：`node --test tests/harnesses/test-harness-manifests.mjs`
