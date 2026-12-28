# 第三方技能上游同步与分层模型

关联 [Issue #212](https://github.com/parkth1026/parking-agents/issues/212)、[#238](https://github.com/parkth1026/parking-agents/issues/238)、[#259](https://github.com/parkth1026/parking-agents/issues/259)、[#264](https://github.com/parkth1026/parking-agents/issues/264)。本仓按维护责任将技能分发划分为三层，配套两个执行后端。项目级技能 `.agents/skills/upstream-skills/` 封装了分层准入判断、第 2 层新仓收纳、远端巡检与版本升级流程。

## 三层分发模型与维护责任

层级按**维护责任**划分，不按当前目录位置划分：

| 层级 | 维护责任 | 执行后端 | 仓内真源与存储形态 |
|---|---|---|---|
| **第 1 层：只装不改** | 上游负责 | **拉取复制**：按锁定 commit SHA 拉取无 Blob 裸缓存、逐文件校验 SHA-256 后复制到宿主目录（`scripts/skill-tier1-fetch.mjs`）；或**委托**：上游自有安装器管理生命周期，本仓仅只读展示（如 `pstack-orca`） | 拉取档记入 `config/tier1-sources.json`，委托档记入 `config/catalog.json` 的 `delegated`；仓内不保留 `skills/third-party/<来源>/` 与 `third-party/upstream/<来源>/` 副本 |
| **第 2 层：二开** | 本仓负责改造规则 | **入库产物复制**：固定上游 commit + 确定性改造规则 + 原件快照与发布产物双入库，`check` 校验 `产物 = f(上游, 规则)` | `config/upstream-skills.json` + `config/upstream-skills.lock.json` + `third-party/upstream/<来源>/` + `skills/third-party/<来源>/` |
| **第 3 层：自研** | 本仓负责全部内容 | **发布清单复制**：从工作树按 `config/skill-manifest.json` 复制并写入安装回执 | `skills/<分类>/<技能>/`（孵化期在 `.agents/skills/`） |

### 仓内副本保留三判据

离线安装已明确排除为非判据；补丁改动处数也不是判据。仅当满足以下任一条件（或确需本仓承载第 2 层确定性改造规则以生成跨宿主可用产物）时，才在仓内保留第三方副本：

1. **判据 ①（内部依赖）**：自研技能运行时或本仓核心测试实质依赖该来源，以 `config/third-party-dependencies.json` 的声明为准。
2. **判据 ②（灾备恢复）**：上游删库或改写 Git 历史后，必须仅凭本仓历史即可完整恢复工作流。
3. **判据 ③（许可证要求）**：许可证条款要求随仓保留特定声明文本，或反向要求移出仓内源码树（例如 `AGPL-3.0` 与本仓 `MIT` 开源分发包冲突，移至第 1 层按锁 SHA 拉取可消除传染性源码捆绑）。

### 第 2 层改造规则 3 档

第 2 层禁止手改受管产物，所有改造规则按规模分 3 档演进：

1. **第 1 档（少量路径或安装名适配）**：使用 `config/upstream-skills.json` 现有的 `installNames`、`exclude` 与 `textPatches`。`textPatches` 强制校验精确命中次数 `count`（`scripts/upstream/adapters.mjs:18-21`），上游锚点变化立即报错阻断。
2. **第 2 档（多段人工修改）**：使用独立 `patch` 文件队列。上下文冲突即拒绝升级，禁止模糊匹配（fuzz）与自动三方合并。该档在首个超出 `textPatches` 表达能力的来源出现时再启用实现。
3. **第 3 档（结构转换）**：使用零依赖 Node `.mjs` 转换脚本，强制校验输入前置条件与输出文件哈希。

### 晋级与回归规则

- **向上晋级（独立建仓转第 1 层委托）**：当第 2 层二开需要独立测试套件，或改动超出路径修补与安装名映射边界时，独立建仓维护并发布，从本仓视角转为**第 1 层委托档**（例如 `pstack-orca` 已在 #258 退役仓内副本，并在 #263 登记为 `delegated`）。
- **向下回归（去补丁转第 1 层拉取）**：当上游吸收了跨宿主路径兼容改动，且该来源不命中副本保留三判据时，迁出 `config/upstream-skills.json` 并删除仓内双份副本，转为**第 1 层拉取档**。

## 15 个上游来源分层裁决表（#264）

当前 `config/upstream-skills.json` 共纳管 15 个来源（按 `git ls-files` 统计：`skills/third-party/` 1,056 文件 / 51,823 KiB，`third-party/upstream/` 1,002 文件 / 24,602 KiB，合计 **76,425 KiB**）。按上述规则逐源核验后：

- **保留为第 2 层二开（保留副本）**：**3 个来源**（`mattpocock-skills`、`ui-ux-pro-max-skill`、`weknora`）。
- **裁决为第 1 层拉取（去副本）**：**12 个来源**（将在 [#265](https://github.com/parkth1026/parking-agents/issues/265) 按每源一提交迁入 `config/tier1-sources.json` 并物理删除仓内副本）。
- **第 1 层委托（参考基线）**：15 个同步来源均无独立自更新安装器，因此无一归入委托档；已独立成仓的 **`pstack-orca`**（`parkth1026/pstack-orca`，MIT）作为本仓首个第 1 层委托条目登记在 `config/catalog.json` 的 `delegated`。

| 来源 ID | 锁定版本（Tag / Commit） | 裁决层级 | 裁决理由（对照三判据与改造规则） | 核验凭据（依赖声明 / 许可证 / 远端存续与仓内体积） |
|---|---|---|---|---|
| `mattpocock-skills` | `v1.3.2` (`d1478fcb140d`) | **第 2 层：二开（保留副本）** | 命中判据 ① 与 ②，且启用第 1 档改造规则（2 项 `installNames` 将 `tdd`/`teach` 映射为 `matt-tdd`/`matt-teach`，4 条 `textPatches` 修补 `implement`、`implement-spec` 内部调用与 `wayfinder` 调研结果回写及临时分支清理规则，按 `include` 精选 27 个技能） | `runtime` 依赖 3 处（`story-workflow` 12 技能、`aes-issue-worker` 3 技能、`aes-worktree-board` 1 技能），`test` 依赖 4 处（`test-third-party-deps.mjs`、`test-installed-entries.mjs`、`package.json`、`verify-skill-installer`）；MIT；`mattpocock/skills` 远端可达且 `upToDate: true`；共 471 KiB（发布 111 文件 / 快照 82 文件） |
| `ui-ux-pro-max-skill` | `v2.15.0` (`a38d04c3d5c2`) | **第 2 层：二开（保留副本）** | 启用第 1 档改造规则（1 条 `textPatches` 替换 11 处 Claude 插件专有路径前缀 + 1 条 `exclude` 剔除 `.coverage`）；补丁无法放弃也不宜提给上游（见下方专项裁决） | `runtime` 依赖 0 处，`test` 仅安装器通用巡检；MIT；`nextlevelbuilder/ui-ux-pro-max-skill` 远端可达且 `upToDate: true`；共 19,316 KiB（发布 7 技能 265 文件 / 快照 256 文件） |
| `nuwa-skill` | `v2.0.2` (`1723347cb54b`) | **第 1 层：拉取** | 零补丁、零重命名；判据 ①②③ 均不命中，仅按 `paths` 选取根技能文件 | `runtime` 依赖 0 处，`test` 仅 `verify-skill-installer` 通用枚举；MIT；`alchaincyf/nuwa-skill` 远端可达且 `upToDate: true`；迁出可释放 243 KiB（发布 17 文件 / 快照 16 文件） |
| `diagram-design` | `c3865e1ff9fa`（无 tag） | **第 1 层：拉取** | 零补丁、零重命名；判据 ①②③ 均不命中（`aes-prototype/references/diagram.md` 仅记录移植出处，已在 `excluded` 排除运行时依赖） | `runtime` 依赖 0 处，`test` 仅 `verify-skill-installer` 通用枚举；MIT；`cathrynlavery/diagram-design` 远端可达（`remoteHead: 649625125295`）；迁出可释放 12,050 KiB（发布 341 文件 / 快照 340 文件） |
| `guizang-ppt-skill` | `93d21bf4a73a`（无 tag） | **第 1 层：拉取** | 零补丁、零重命名；判据 ①② 不命中，**判据 ③ 许可证反向要求去副本**：上游为 `AGPL-3.0`，移出 MIT 仓库源码树改由用户按锁 SHA 拉取，消除许可证传染冲突 | `runtime` 依赖 0 处，`test` 仅 `verify-skill-installer` 通用枚举；**AGPL-3.0**（分享包已默认剔除）；`op7418/guizang-ppt-skill` 远端可达且 `upToDate: true`；迁出可释放 12,011 KiB（发布 32 文件 / 快照 31 文件） |
| `playwright-cli` | `v0.1.25` (`c872a33cec77`) | **第 1 层：拉取** | 零补丁、零重命名；判据 ①②③ 均不命中（自研脚本调用系统 `@playwright/cli` 命令而非加载同名技能，已在 `excluded` 登记 3 处） | `runtime` 依赖 0 处，`test` 仅 `verify-skill-installer` 通用枚举；Apache-2.0；`microsoft/playwright-cli` 远端可达（最新 tag `v0.1.26`）；迁出可释放 163 KiB（发布 13 文件 / 快照 12 文件） |
| `shadcn` | `shadcn@4.24.1` (`a3ba5d44947e`) | **第 1 层：拉取** | 零补丁、零重命名（仅自动归一化 `openai.yml` -> `openai.yaml`，`skill-tier1-fetch.mjs` 已原生支持 `normalizeOpenaiYaml: true`）；无自研运行时依赖 | `runtime` 依赖 0 处；`test` 含 `verify-skill-installer` 与 `apps/skill-manager/test/api.test.mjs`（仅借用 `shadcn-small.png` 测图标与断链接口，属偶然测试夹具，#265 迁移时改绑自研夹具后解除）；MIT；`shadcn-ui/ui` 远端可达且 `upToDate: true`；迁出可释放 341 KiB（发布 24 文件 / 快照 23 文件） |
| `modern-web-guidance` | `v1.0.4` (`583b65a74d80`) | **第 1 层：拉取** | 零补丁、零重命名；判据 ①②③ 均不命中 | `runtime` 依赖 0 处，`test` 仅 `verify-skill-installer` 通用枚举；Apache-2.0；`GoogleChrome/modern-web-guidance` 远端可达（最新 tag `v1.0.5`）；迁出可释放 4,272 KiB（发布 218 文件 / 快照 217 文件） |
| `humanizer-zh` | `f4518a8eab97`（无 tag） | **第 1 层：拉取** | 零补丁、零重命名；判据 ①②③ 均不命中 | `runtime` 依赖 0 处，`test` 仅 `verify-skill-installer` 通用枚举；MIT；`op7418/Humanizer-zh` 远端可达且 `upToDate: true`；迁出可释放 43 KiB（发布 3 文件 / 快照 2 文件） |
| `gh` | `v2.106.1` (`9171e63e7e60`) | **第 1 层：拉取** | 零补丁、零重命名；判据 ①②③ 均不命中 | `runtime` 依赖 0 处，`test` 仅 `verify-skill-installer` 通用枚举；MIT；`cli/cli` 远端可达（最新 tag `v2.107.0`）；迁出可释放 57 KiB（发布 3 文件 / 快照 2 文件） |
| `drawio-mcp` | `a180a6306781`（无 tag） | **第 1 层：拉取** | 零补丁、零重命名；判据 ①②③ 均不命中 | `runtime` 依赖 0 处，`test` 仅 `verify-skill-installer` 通用枚举；Apache-2.0；`jgraph/drawio-mcp` 远端可达（`remoteHead: 8b465de2f3a6`）；迁出可释放 109 KiB（发布 5 文件 / 快照 4 文件） |
| `react-doctor` | `v2.4.0` (`695e46eee203`) | **第 1 层：拉取** | 零补丁、零重命名；判据 ①②③ 均不命中 | `runtime` 依赖 0 处，`test` 仅 `verify-skill-installer` 通用枚举；Modified MIT；`millionco/react-doctor` 远端可达且 `upToDate: true`；迁出可释放 24 KiB（发布 4 文件 / 快照 3 文件） |
| `anti-ai-writing-kit-zh` | `2586d33b702a`（无 tag） | **第 1 层：拉取** | 零补丁、零重命名；判据 ①②③ 均不命中（用户自定义文件 `skill-customized.md` 的保留规则独立声明在 `config/skill-lifecycle.json`，不依赖仓内副本） | `runtime` 依赖 0 处，`test` 仅 `verify-skill-installer` 通用枚举；MIT；`evelynyaxueke/anti-ai-writing-kit-zh` 远端可达且 `upToDate: true`；迁出可释放 222 KiB（发布 9 文件 / 快照 8 文件） |
| `ssh-easy-link` | `main@5395517` 快照 (`05e6865df3b8`，无 tag) | **第 1 层：拉取** | 零补丁、零重命名；作者自有独立仓库且无自有技能安装器（非委托档）；`rdm-cli` 仅为可选协同移交（已在 `excluded` 声明 3 处）；按锁 SHA 拉取并赋予 POSIX `0755` 执行位即可去掉仓内 26.51 MiB 预编译二进制 | `runtime` 依赖 0 处，`test` 仅 `verify-skill-installer` 通用枚举；MIT；`parkth1026/ssh-easy-link` 远端可达，锁在快照分支 `skill-release` 的提交（从 `main` 干净检出后用上游自带的 `scripts/run/dist-skill.mjs` 构建，技能与三平台 CLI 同在一个提交里；不打 tag、不发 Release、不动 `main`；`main` 自身的 `dist/` 被 `.gitignore` 排除，只拿 `main` 得不到 CLI；`status` 只认 tag，升级前对比 `main` 头部后重建快照）；迁出可释放 27,171 KiB（发布 7 文件 / `archive: false`） |
| `weknora` | `v0.9.1` (`71c32af92734`) | **第 2 层：二开（保留副本）** | 命中判据 ①：`weknora` 运行时依赖官方 `weknora-shared` 与 `weknora-rag-search`，通过混编套装 `weknora` 分发，零补丁原样同步 `cli/skills` 与 `LICENSE` | `runtime` 依赖 1 处（`skills/weknora/weknora/SKILL.md`），`test` 含 `verify-skill-installer`；MIT；`Tencent/WeKnora`；共 88 KiB（发布 7 文件 50 KiB / 快照 6 文件 38 KiB） |

> **#265 逐源迁移前置约定**：上表 12 个第 1 层拉取来源在 #264 阶段保持现有锁定文件不动；进入 #265 按每源一提交迁移时，依次将该源锁定规格与逐文件 SHA-256 写入 `config/tier1-sources.json`、同步收敛 `.agents/skills/verify-skill-installer/run-tests.mjs` 的 `thirdPartyChecks`（`shadcn` 额外解耦 `apps/skill-manager/test/api.test.mjs` 与 `scripts/check-third-party-deps.mjs` 的图标测试探针）、删除对应 `skills/third-party/<来源>/` 与 `third-party/upstream/<来源>/` 目录，并执行 `node scripts/check-third-party-deps.mjs --write` 刷新依赖清单。

### `ui-ux-pro-max-skill` 补丁专项裁决

针对 `ui-ux-pro-max-skill` 的现状改动（`.claude/skills/ui-ux-pro-max/SKILL.md` 11 处路径替换 + `.claude/skills/ui-styling/scripts/.coverage` 排除），对三种候选方案裁决如下：

1. **放弃补丁（否决）**：上游 `.claude/skills/ui-ux-pro-max/SKILL.md` 第 42 至 186 行在全部 11 条检索命令中硬编码 `"${CLAUDE_PLUGIN_ROOT}/.claude/skills/ui-ux-pro-max/scripts/search.py"`。`CLAUDE_PLUGIN_ROOT` 仅由 Claude Code 原生插件市场加载器注入；在 Codex、Cursor、Antigravity、Windsurf、OpenCode、WorkBuddy 等宿主或 `~/.agents/skills/ui-ux-pro-max` 复制安装形态下，该环境变量未定义，POSIX shell 会展开为 `"/.claude/..."` 触发 `FileNotFoundError`，Windows 则把字面量 `"${CLAUDE_PLUGIN_ROOT}/..."` 传给 Python 导致调用失败。同时上游误提交的 `.coverage` 会被本仓 `.gitignore` 拦截，导致新克隆工作树在 `check` 时报缺受管文件。
2. **补丁提给上游（不适用）**：上游 `.claude/skills/ui-ux-pro-max/SKILL.md` 第 39 行明确约定插件加载态的工作目录为用户业务项目根而非技能目录（*"Always invoke it by its full path, do not assume a particular working directory"*），因此上游 `.claude/skills/` 源树必须保留 `${CLAUDE_PLUGIN_ROOT}` 前缀以保障 Claude Code 插件市场直接可用；其独立 CLI `uipro init` 则通过另一套打包模板做宿主分发。向上游提 PR 改成相对路径 `scripts/search.py` 会破坏上游官方插件主入口。
3. **保留为第 2 层二开（采纳）**：保留第 1 档 `textPatches`（`count: 11` 精确次数断言，上游修改任一命令锚点即阻断升级）与 `exclude`，继续保留 `third-party/upstream/ui-ux-pro-max-skill/` 原件快照与 `skills/third-party/ui-ux-pro-max-skill/` 发布产物。若未来上游源树改用跨宿主自定位脚本且删除 `.coverage`，再按回归规则迁入第 1 层拉取档。

## 第 2 层来源接入原则

- **第 2 层技能走仓内同步管线**：确需入库保留的第三方技能放进 `skills/third-party/<来源>/`，不手工复制进其他分类。手工副本会混入上游的不同版本，也绕开工具名豁免和版本记录。零改动且不命中副本保留三判据的外部技能归入第 1 层（`config/tier1-sources.json` 或 `delegated`），不再新增双份入库目录。本地深度定制、已沉淀自有评测与安全边界的分支（如 workflow 的 `best-practice-research`）已属第 3 层自研资产，留在原分类。
- **名字用上游原名**：来源 id 与 `skills/third-party/` 下的目录用上游仓库名，技能目录用 SKILL.md 声明的 `name`，不缩写。
- **结构保持上游原样**：技能根目录以下的分组照搬（如 `mattpocock-skills/engineering/tdd/`）；仓库根本身就是技能时（`"skillsRoot": "."`），发布到 `<来源>/<声明名>/`。
- **发布范围以上游官方安装逻辑为准**：先读插件清单、CLI 安装模板或 README 的安装段，确认默认装哪些技能，把依据写进 `limitations`。上游默认装全部就省略 `include`；上游要求按需手动复制的（如 nuwa-skill 的人物示例）不发布。
- **版本锁发布 tag**：有 release tag 就 `--ref <tag>`，没有才锁 commit。

## 第 2 层同步文件的职责

- `config/upstream-skills.json`：第 2 层（及 #265 迁移完成前的存量来源）远端地址、初始 commit、选取策略、安装名映射、补丁规则与已分类的斜杠引用。
- `config/upstream-skills.lock.json`：当前实际采用的 commit、转换器指纹和受管文件哈希。后续默认采用该版本，避免退回初始版本。
- `config/tier1-sources.json`（第 1 层拉取档真源，由 `scripts/skill-tier1-fetch.mjs` 解析）：记录无需仓内副本的第 1 层来源远端 URL、锁定 commit/tag、子路径及逐文件 SHA-256 摘要。
- `third-party/upstream/<来源>/`：第 2 层来源在原版仓库所需文件夹（`subdir` 加可选 `paths`）与锁定 commit 下的逐字节快照（`exclude` 列出的文件除外，写在 `UPSTREAM.md`）；安全的源内符号链接展开为普通文件，并在迁移报告中列明。发布产物打过补丁时（如 `ui-ux-pro-max-skill` 的 `SKILL.md`），快照是唯一与上游逐字节一致的原件。`"archive": false` 只用于确实不需要原件快照的来源。
- `skills/third-party/<来源>/`：安装用产物，保持上游技能根目录下的原有结构（如 `mattpocock-skills/engineering/tdd/`）。`UPSTREAM.md` 记录同步版本：锁定 commit 上有 tag 记 tag，否则记 commit；lock 的 `tag` 字段同源。改 `target` 后重新 plan/apply，工具会删除旧位置的受管文件并在新位置写入。不要直接修改受管文件；修订转换规则后重新生成。目录内已有的手工 README、未纳管文件不会被批量清除。
- `.upstream-sync/`：不提交的计划、缓存、互斥锁和失败恢复日志。

参考仓库只读。脚本不对它们执行 pull、reset、checkout，也不修改个人安装目录。只有 `fetch` 会更新脚本自己的 Git 缓存。

## 常规更新

先在参考仓库完成你自己的 Git 更新，再指定要采用的 commit：

```powershell
node scripts/sync-upstream-skills.mjs plan --source mattpocock-skills --source-root '<ref-repos>/mattpocock-skills' --ref <commit> --out .upstream-sync/mattpocock-skills-plan.json
node scripts/sync-upstream-skills.mjs apply --plan .upstream-sync/mattpocock-skills-plan.json
node scripts/sync-upstream-skills.mjs check --source mattpocock-skills --source-root '<ref-repos>/mattpocock-skills'
```

其他来源使用相同流程，换成各自的 `--source` 与参考根。

nuwa-skill 的仓库根就是 `huashu-nuwa` 技能，锁 `v2.0.2`；`paths` 只取 SKILL.md 及它链接到的 `references`、`scripts`、`COMMUNITY.md`、`CONTRIBUTING.md`、`LICENSE`。上游 README 让人按需复制 `examples/` 里的人物技能，所以不同步也不安装；发布技能内再出现 SKILL.md 时同步报 `Nested skill` 并停下。

ui-ux-pro-max-skill 同理，`--source ui-ux-pro-max-skill`，参考根为 `<ref-repos>/ui-ux-pro-max-skill`，锁定发版 tag（`--ref v2.15.0`）。`paths` 只取 `.claude/skills` 与 `LICENSE`，`exclude` 去掉误提交的 `.coverage`（上游 CLI 打包也剔除它），`canvas-fonts` 保留，7 个技能全部发布，与上游插件清单和 `uipro init` 一致。

来源布局写在配置里：`skillsRoot`（技能所在目录，默认 `skills`）、`skillDepth`（技能标识占几段路径，默认 1，Matt 为 2）、`include`（省略即全部发布）、`paths`（快照只取原版仓库里的这些路径）、`exclude`（从快照和发布中剔除的上游文件，写相对 `subdir` 的完整文件路径，须落在 `paths` 内且不能是符号链接；上游删掉该文件后同步会报 `Exclude drift`，提醒你删掉这条，例如 ui-ux-pro-max-skill 误提交的 `ui-styling/scripts/.coverage`）、`archive`（快照目录，或 `false` 不留快照）、`limitations`（写进计划报告的已知限制）。来源 id 与目录名用上游原名。新增来源只改配置，不改转换器。

先阅读 plan 的 `changes`、`blockers` 和 `report`。遇到阻断，apply 不会执行；plan 退出码非零。apply 重建计划，确认来源、目标、规则和版本锁都没变，才写入。新版本写入后再次 plan 不传 `--ref`，应为零变更。

来源存在未提交改动时会报告，但只读取指定 commit 的 Git 对象。远端地址与来源配置不一致会拒绝执行。

首次迁移允许接管与原版完全相同、或仅换行符不同的旧文件；其他本地差异必须先转为明确规则。之后受管文件的本地修改或删除一律阻断。

## 改了转换器或来源配置之后

`check` 报 `Converter changed` 或 `Source policy changed` 时，按锁定 commit 重建全部来源：

```powershell
node scripts/sync-upstream-skills.mjs fetch --source <id>          # 每个来源首次需要，之后可跳过
node scripts/sync-upstream-skills.mjs rebuild --source all          # 只刷新 lock 的直接应用；有文件变化的列出来，退出码 1
node scripts/sync-upstream-skills.mjs rebuild --source all --apply  # 审过上一步列出的 changes 后再应用
```

`rebuild` 逐个来源当场规划、当场应用，不会出现一个来源的 apply 让其他来源的计划过期。手写 plan/apply 批量处理多个来源时，每次 apply 之后都要重新 plan。

## 新机器和 CI

普通使用者拉取本仓即可获得已经适配的产物，不必获取参考仓库。

```powershell
node scripts/sync-upstream-skills.mjs check --source all
node --test tests/skills/test-upstream-sync.mjs
```

第一条检查本地完整性，也核对每个受管文件都在 git 索引里：上游带来的 `.coverage`、`__pycache__` 一类文件会被 `.gitignore` 挡住，新克隆就会缺文件，这时按提示 `git add -f`，或者用 `exclude` 排除。它不表示已联网重建上游。`npm test` 包含这两步；pre-commit 在暂存区涉及同步配置、转换器或第三方产物时自动运行它们。需要重建时：

```powershell
node scripts/sync-upstream-skills.mjs fetch --source mattpocock-skills
node scripts/sync-upstream-skills.mjs check --source mattpocock-skills --source-root .upstream-sync/cache/mattpocock-skills.git
```

`fetch` 使用无 Blob 裸克隆（`--bare --filter=blob:none`，仅映射 `heads` 与 `tags`，跳过 PR 引用），在 `plan` 读取目标路径时按需单包预取目标 Blob，不改变已采用版本，也不会对大型主仓（如 `shadcn-ui/ui`）拉取数百 MB 无关历史。计划也可以直接使用缓存目录。查询各来源是否落后上游远端（免克隆，通过 `git ls-remote` 比对锁定 commit/tag 与远端最新 tag/HEAD）：

```powershell
node scripts/sync-upstream-skills.mjs status --source all
```

完整真实历史升级演练：

```powershell
node scripts/verify-upstream-sync.mjs --mattpocock-skills-root '<ref-repos>/mattpocock-skills' --out .upstream-sync/rehearsal.json
```

## 安装名与调用关系

两个来源的技能重名且都要保留（或需为外部固定套件让出同名空间）时，用来源配置的 `installNames` 给本仓收录的一方改安装名。源码目录保持原名，同步时写入 `.install-name`，安装器按它安装；不存在该文件时保持原有目录命名方式。当前 `mattpocock-skills` 将 `tdd`、`teach` 映射为 `matt-tdd`、`matt-teach`，为 `pstack-orca` 让路。

改名后 `../tdd/SKILL.md` 这类相对链接仍指向同一来源的目录。转换器只改写已知形式的技能调用，保留普通英语、历史链接和原始目录引用；静态资源引用按来源到产物的路径映射重定位。

新增的未分类斜杠引用阻断更新。`reviewedSlashTokens` 记录为什么该词是外部能力、宿主指令或示例路径；列入表中不代表这个能力已在当前宿主可用。动态路径会列在报告里，不能用静态路径检查冒充实机验证。

已确认的特殊改动放在来源配置的 `textPatches`：指定源文件、原文、替换文和预期出现次数。上游改变该位置或删掉文件时立即报错，不静默跳过补丁。当前 `mattpocock-skills`（修补 `implement` 与 `implement-spec` 对 `matt-tdd` 的调用，以及 `wayfinder` 调研结果回写主分支后清理临时分支/worktree 的规则）与 `ui-ux-pro-max-skill` 的 SKILL.md 用到补丁。

## 支持边界

原版内容、静态引用与安装验证和技能行为验证分开报告。同步只保证产物与锁定版本一致、静态引用可解析，不代表技能在各宿主上的行为已验收。

本仓不收录 pstack。需要时使用 pstack-orca。安装本仓管理的第三方技能时，安装器按锁文件核对发布产物，再复制到宿主技能目录。详见[安装器说明](skill-installer.md)。

## 失败恢复

正常异常会自动回滚，受管文件和版本锁恢复到写入前。如果进程被强制终止，先检查 `.upstream-sync/apply.lock` 的 PID，确认该进程已退出后删除这个单独的锁文件，再运行：

```powershell
node scripts/sync-upstream-skills.mjs recover
```

恢复器检查日志中的路径及写入前后哈希，不覆盖中断后出现的其他修改。存在未恢复事务时，新的 apply 被拒绝。不要通过删掉整个 `.upstream-sync/` 绕过未完成事务。
