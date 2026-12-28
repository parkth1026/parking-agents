---
name: upstream-skills
description: 按三层分发模型裁决外部技能归属，收纳第 2 层二开来源到 skills/third-party/ 并持续巡检、更新上游锁定版本。用户在本仓要求评估、归档或收纳某个外部技能仓库/路径、检查哪些第三方技能有更新、升级某个第三方技能到新版本、或在调整同步与补丁规则后重建产物时使用。
---

# 第三方技能分层准入、收纳与持续更新

本技能仅在 `parking-agents-manual` 仓库根目录下运行，底层全部委托给零依赖 Node 脚本，不手工复制或手改 `skills/third-party/` 与 `third-party/upstream/` 下的受管文件。

## 前置分流：三层维护责任与准入判据

处理新来源或复审存量来源前，先按维护责任判定层级（离线安装不是保留仓内副本的判据）：

- **第 1 层委托（只装不改 · 上游自有分发）**：外部套件自带独立生命周期安装器，或由本仓大规模二开晋级独立建仓（如 `pstack-orca`）。只在 `config/catalog.json` 的 `delegated` 登记只读元数据，**不进入** `sync-upstream-skills.mjs` 管线。
- **第 1 层拉取（只装不改 · 按锁 SHA 拉取）**：零内容补丁、零安装名重命名，且不命中仓内副本保留三判据（① 自研技能运行时或本仓核心测试实质依赖；② 上游删库或改写历史后必须能在仓内恢复；③ 许可证合规要求，且 `AGPL-3.0` 等传染性许可证严禁捆绑入 MIT 仓内树）。归入 `config/tier1-sources.json` 由 `scripts/skill-tier1-fetch.mjs` 按锁 SHA 拉取（纯个人临时外部源直接用 `pskills add`），**不在仓内新增双份目录**。
- **第 2 层二开（本仓负责确定性改造规则 · 保留仓内副本）**：确需本仓维护确定性适配规则（第 1 档 `installNames` / `textPatches` / `exclude`、第 2 档 `patch` 文件队列、第 3 档零依赖 `.mjs` 结构转换），或命中副本保留判据 ①/②。仅第 2 层来源进入下方**分支 A** 入库管线。

确认目标属于第 2 层（或维护尚未迁出的存量同步来源）后，选择执行分支：

- **分支 A（收纳第 2 层新仓库）**：用户给出一个外部 GitHub URL 或本机参考克隆目录（以及可选的目标路径/子技能），经前置分流确认为第 2 层，要求纳入本仓同步管线。
- **分支 B（巡检与持续更新）**：用户想看已纳管来源是否落后上游，或要求把某个/某批来源升级到新 tag / commit。
- **分支 C（规则变更重建或层级晋级/回归）**：刚改完 `config/upstream-skills.json` 的过滤/补丁规则或 `scripts/upstream/*.mjs` 需要刷新版本锁与产物，或某来源触发向上晋级（独立建仓转委托）与向下回归（去补丁转第 1 层拉取）。

---

## 分支 A：收纳第 2 层新仓库（Ingest）

1. **按需阅读探查细则**：打开 [收纳探查与字段映射细则](references/onboarding.md) 核对五条接入原则、目录映射表与改造规则 3 档边界。
2. **运行确定性探查脚本**（支持 HTTPS 仓库地址或本机只读参考克隆路径，不会改动本机参考克隆）：
   ```sh
   node .agents/skills/upstream-skills/scripts/inspect-repo.mjs --repo <https-url-or-local-dir> [--paths <p1,p2>] [--skills-root <dir>] [--ref <tag|HEAD>]
   ```
3. **核查探查报告中的四项关键证据**：
   - **发布范围**：核对 `allSkillFilesInSubdir` 与 `pluginManifests`。若用户已明确指定要归档的路径，按用户指定结合根许可证文件（`rootLicense`）收敛 `--paths` 再跑一次确认；若用户未指定路径，读取上游插件清单或安装文档确认官方默认安装范围。
   - **隐藏垃圾文件**：检查 `dotfilesInScope`。若含 `.coverage`、`.DS_Store`、`__pycache__` 等误提交文件，加入 `exclude`。
   - **斜杠词分类**：逐条检查 `slashTokensToReview` 给出的行上下文，在 `reviewedSlashTokens` 中如实写明该词是 URL 路径、正则标志、命令参数还是宿主专有指令。
   - **旧手工副本清理**：检查 `installClashes`。若仓内 `skills/pub/` 或 `skills/in-progress/` 存在同名旧手工副本，先向用户说明或按指令用 `git rm -rf` 移除旧目录。
4. **登记配置并落盘验证**：
   - 将完善好 `reviewedSlashTokens`、`tagPattern`（多包大仓或重置过版本号的仓库按需配置）与 `limitations` 的条目写入 `config/upstream-skills.json`。
   - 确定 `--source-root`：若用户给的是远端 HTTPS 地址，先运行 `node scripts/sync-upstream-skills.mjs fetch --source <id>`，以 `.upstream-sync/cache/<id>.git` 作为 `<source-root>`；若用户给的是本机已有的参考克隆目录，直接将该本机目录作为 `<source-root>`，跳过 `fetch`。
   - 生成计划、确认 `blockers: []` 后应用并加入 Git 索引：
     ```sh
     node scripts/sync-upstream-skills.mjs plan --source <id> --source-root <source-root> [--ref <tag|commit>] --out .upstream-sync/<id>-plan.json
     node scripts/sync-upstream-skills.mjs apply --plan .upstream-sync/<id>-plan.json
     git add -A skills/third-party/<id> third-party/upstream/<id> config/upstream-skills.json config/upstream-skills.lock.json
     node scripts/sync-upstream-skills.mjs check --source <id> --source-root <source-root>
     ```
   - 同步更新 `README.md` 分类计数与 `docs/agents/skill-upstream-sync.md` 来源列表，最后运行 `npm test` 确认全仓门禁通过。

---

## 分支 B：巡检与持续更新（Status & Update）

1. **确认目标版本与 `<source-root>`**：
   - **远端 HTTPS 巡检**（用户未指定本机参考克隆目录时）：
     ```sh
     node scripts/sync-upstream-skills.mjs status --source all
     ```
     （也可传单个 `--source <id>`。）输出每个来源当前锁定的 `lockedTag` / `lockedCommit`、远端最新语义化标签 `latestTag`、远端 `remoteHead` 以及 `upToDate`。若用户只是询问更新情况，汇总列出 `upToDate: false` 的来源、当前版本与远端目标版本，请用户确认要升级哪些来源；确认升级后运行 `node scripts/sync-upstream-skills.mjs fetch --source <id>`，以 `.upstream-sync/cache/<id>.git` 作为 `<source-root>`。
   - **本机参考克隆升级**（用户已给出本机参考克隆目录时）：直接将该本机目录作为 `<source-root>`，**跳过 `status` 与 `fetch`**（避免无意义的联网请求），改用 `node .agents/skills/upstream-skills/scripts/inspect-repo.mjs --repo <source-root>` 读取 `latestMergedTag` 确认最新正式版 release tag。
2. **锁定目标 `<ref>` 并生成升级计划**：
   按来源接入原则，**有新正式版 release tag 时 `<ref>` 优先取该 release tag（如 `v1.1.0`），不要盲目锁在 tag 之后尚未发版的 `HEAD` 开发提交上**；仅当上游从不打 tag 或用户明确指定 commit 时才取 `HEAD` / commit：
   ```sh
   node scripts/sync-upstream-skills.mjs plan --source <id> --source-root <source-root> --ref <ref> --out .upstream-sync/<id>-update.json
   ```
3. **审阅计划与异常消解**：
   - 阅读计划输出中的 `changes`、`blockers` 与 `report`。
   - 若出现新的 `unreviewed slash reference`、`Exclude drift` 或 `Patch drift`，按 [收纳探查与字段映射细则](references/onboarding.md) 更新 `config/upstream-skills.json` 后重新 `plan`，禁止手改受管产物绕过阻断。
4. **应用、入库与核验**：
   ```sh
   node scripts/sync-upstream-skills.mjs apply --plan .upstream-sync/<id>-update.json
   git add -A skills/third-party/<id> third-party/upstream/<id> config/upstream-skills.json config/upstream-skills.lock.json
   node scripts/sync-upstream-skills.mjs check --source <id> --source-root <source-root>
   ```
   注意：若上游删除了旧文件，必须用 `git add -A` 把受管目录下的删除一并暂存，确保工作区与暂存区一致以通过 `pre-commit` 钩子。

---

## 分支 C：转换器或配置修改后重建与层级迁移（Rebuild & Tier Transition）

1. **常规规则变更重建**：当 `check` 提示 `Converter changed` 或调整了某来源的 `exclude` / `textPatches` / `paths` 时：

   ```sh
   node scripts/sync-upstream-skills.mjs rebuild --source all
   ```

   - 只有 lock 指纹变化时会自动落盘。
   - 若受管文件内容发生变化，命令会列出 `changes` 并以退出码 `1` 停下供人工核对；确认变化符合预期后，加 `--apply` 重跑并暂存受影响目录，再运行 `node scripts/sync-upstream-skills.mjs check --source all` 与 `npm run check:third-party-deps`。
2. **层级晋级与回归**：
   - 二开改动超出路径与命名适配范围、或需要自有测试套件时，按 [收纳探查与字段映射细则](references/onboarding.md) 第 4 节独立建仓，迁入 `config/catalog.json` 的 `delegated`（第 1 层委托）。
   - 存量零补丁且无自研运行时依赖的来源迁往第 1 层拉取时，按每源一提交将锁定 SHA 与文件哈希写入 `config/tier1-sources.json`、解耦测试硬编码路径、移除仓内双份目录并运行 `node scripts/check-third-party-deps.mjs --write` 刷新依赖声明。
