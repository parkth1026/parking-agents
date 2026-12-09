# 更新 pstack 与 Matt 技能

关联 [Issue #212](https://github.com/parkth1026/parking-agents/issues/212)。同步由零依赖 Node 脚本执行，不需要模型。

## 文件的职责

- `config/upstream-skills.json`：远端、初始 commit、选取策略、安装名映射、已分类的斜杠引用。
- `config/upstream-skills.lock.json`：当前实际采用的 commit、转换器指纹和受管文件哈希。后续默认采用该版本，避免退回初始版本。
- `third-party/upstream/<来源>/`：原版仓库里所需那个文件夹（`subdir` 加可选 `paths`）在锁定 commit 下的逐字节快照（`exclude` 列出的文件除外，写在 `UPSTREAM.md`）；安全的源内符号链接展开为普通文件，并在迁移报告中列明。发布产物引用的上游文档落在这里。三个来源都保留快照；发布产物打过补丁时（如 ui-ux-pro-max-skill 的 SKILL.md），快照是唯一与上游逐字节一致的原件。`"archive": false` 只用于确实不需要原件的来源。
- `skills/third-party/<来源>/`：安装用产物，保持上游技能根目录下的原有结构（如 `mattpocock-skills/engineering/tdd/`）。`UPSTREAM.md` 记录同步版本：锁定 commit 上有 tag 记 tag，否则记 commit；lock 的 `tag` 字段同源。改 `target` 后重新 plan/apply，工具会删除旧位置的受管文件并在新位置写入。不要直接修改受管文件；修订转换规则后重新生成。目录内已有的手工 README、未纳管文件不会被批量清除。
- `.upstream-sync/`：不提交的计划、缓存、互斥锁和失败恢复日志。

参考仓库只读。脚本不对它们执行 pull、reset、checkout，也不修改个人安装目录。只有 `fetch` 会更新脚本自己的 Git 缓存。

## 常规更新

先在参考仓库完成你自己的 Git 更新，再指定要采用的 commit：

```powershell
node scripts/sync-upstream-skills.mjs plan --source pstack --source-root 'G:\GIT\AI_WorkFlow_ref\0.skills\cursor-plugins' --ref <commit> --out .upstream-sync/pstack-plan.json
node scripts/sync-upstream-skills.mjs apply --plan .upstream-sync/pstack-plan.json
node scripts/sync-upstream-skills.mjs check --source pstack --source-root 'G:\GIT\AI_WorkFlow_ref\0.skills\cursor-plugins'
```

Matt 使用相同流程，`--source mattpocock-skills`，参考根为 `G:\GIT\AI_WorkFlow_ref\0.skills\mattpocock-skills`。

ui-ux-pro-max-skill 同理，`--source ui-ux-pro-max-skill`，参考根为 `G:\GIT\AI_WorkFlow_ref\0.skills\ui-ux-pro-max-skill`，锁定发版 tag（`--ref v2.15.0`）。`paths` 只取 `.claude/skills` 与 `LICENSE`，`exclude` 去掉误提交的 `.coverage`（上游 CLI 打包也剔除它），`canvas-fonts` 保留，7 个技能全部发布，与上游插件清单和 `uipro init` 一致。

来源布局写在配置里：`skillsRoot`（技能所在目录，默认 `skills`）、`skillDepth`（技能标识占几段路径，默认 1，Matt 为 2）、`include`（省略即全部发布）、`paths`（快照只取原版仓库里的这些路径）、`exclude`（从快照和发布中剔除的上游文件，写相对 `subdir` 的完整文件路径，须落在 `paths` 内且不能是符号链接；上游删掉该文件后同步会报 `Exclude drift`，提醒你删掉这条，例如 ui-ux-pro-max-skill 误提交的 `ui-styling/scripts/.coverage`）、`archive`（快照目录，或 `false` 不留快照）、`limitations`（写进计划报告的已知限制）。来源 id 与目录名用上游原名。新增来源只改配置，不改转换器。

先阅读 plan 的 `changes`、`blockers` 和 `report`。遇到阻断，apply 不会执行；plan 退出码非零。apply 重建计划，确认来源、目标、规则和版本锁都没变，才写入。新版本写入后再次 plan 不传 `--ref`，应为零变更。

来源存在未提交改动时会报告，但只读取指定 commit 的 Git 对象。远端地址与来源配置不一致会拒绝执行。

首次迁移允许接管与原版完全相同、或仅换行符不同的旧文件；其他本地差异必须先转为明确规则。之后受管文件的本地修改或删除一律阻断。

## 新机器和 CI

普通使用者拉取本仓即可获得已经适配的产物，不必获取两个参考仓库。

```powershell
node scripts/sync-upstream-skills.mjs check --source all
node --test tests/skills/test-upstream-sync.mjs
```

第一条检查本地完整性；它不表示已联网重建上游。需要重建时：

```powershell
node scripts/sync-upstream-skills.mjs fetch --source pstack
node scripts/sync-upstream-skills.mjs check --source pstack --source-root .upstream-sync/cache/pstack.git
```

`fetch` 只下载缓存，不改变已采用版本。计划也可以直接使用缓存目录。完整真实历史升级演练：

```powershell
node scripts/verify-upstream-sync.mjs --pstack-root 'G:\GIT\AI_WorkFlow_ref\0.skills\cursor-plugins' --mattpocock-skills-root 'G:\GIT\AI_WorkFlow_ref\0.skills\mattpocock-skills' --out .upstream-sync/rehearsal.json
```

## 安装名与调用关系

源码目录保持 `tdd`、`teach`、`unslop`，只有 pstack 三个技能的声明与安装名分别为 `pstack-tdd`、`pstack-teach`、`pstack-unslop`。`.install-name` 是安装器读取的显式映射；不存在该文件时保持原有目录命名方式。

因此 `../tdd/SKILL.md` 仍指向同一来源的目录，Matt 的 `tdd`、`teach` 和 pub 的 `unslop` 可以同时保留。转换器只改写已知形式的技能调用，保留普通英语、历史链接和原始目录引用；静态资源引用按来源到产物的路径映射重定位。

新增的未分类斜杠引用阻断更新。`reviewedSlashTokens` 记录为什么该词是外部能力、宿主指令或示例路径；列入表中不代表这个能力已在当前宿主可用。动态路径会列在报告里，不能用静态路径检查冒充实机验证。

已确认的特殊改动放在来源配置的 `textPatches`：指定源文件、原文、替换文和预期出现次数。上游改变该位置或删掉文件时立即报错，不静默跳过补丁。例如 automate-me 的描述中 `create-skill + unslop` 也需要指向 pstack 的写作技能，而非 pub 的界面技能。

## 支持边界

原版内容、静态引用与安装验证和技能行为验证分开报告。pstack 的 60 个顶层技能随安装源提供；22 个 playbook 随 poteto-mode 保留。2 个 agent 与 Benny 的 3 个内嵌技能、模板和指南完整留在来源快照中。

同步脚本生成 Codex 运行时适配与两个角色文档；通过 `node scripts/pstack-runtime.mjs install-agents --workspace <项目>` 注册项目角色，后续继续读取同步后的角色源。实际调用、模型检查和复跑入口见 [运行时验收](skill-upstream-runtime.md)。其他宿主、跨厂商面板与自动化能力仍需单独验收，Benny 保持休眠。

## 失败恢复

正常异常会自动回滚，受管文件和版本锁恢复到写入前。如果进程被强制终止，先检查 `.upstream-sync/apply.lock` 的 PID，确认该进程已退出后删除这个单独的锁文件，再运行：

```powershell
node scripts/sync-upstream-skills.mjs recover
```

恢复器检查日志中的路径及写入前后哈希，不覆盖中断后出现的其他修改。存在未恢复事务时，新的 apply 被拒绝。不要通过删掉整个 `.upstream-sync/` 绕过未完成事务。
