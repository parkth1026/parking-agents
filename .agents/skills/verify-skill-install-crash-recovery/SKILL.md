---
name: verify-skill-install-crash-recovery
description: 形式化验证本仓技能副本安装器的崩溃恢复协议（scripts/skill-install-copy.mjs 的 installSkill / uninstallSkill / recoverOne）。在修改锁定恢复、事务日志、备份清理或副本交换步骤后使用。
---

# 验证技能安装器崩溃恢复

核查事务日志写入后，任意一步崩溃或清理中断是否仍满足用户数据安全与可恢复性。验证范围是模型与真实恢复代码的崩溃状态矩阵，不替代单元测试。

## 运行

一条命令，需要 Java 8+ 在 PATH：

```sh
node .agents/skills/verify-skill-install-crash-recovery/run-check.mjs
```

命令依次运行：

1. TLC 模型检查 `model/InstallCrashRecovery.tla`（配置 `model/MC.cfg`）
2. 真实代码崩溃矩阵 `check-code.mjs`：用 `SKILL_INSTALL_COPY_CRASH_AT` 触发 `after-journal` / `after-backup` / `after-swap` / `after-log` / `after-trash`，再调用真实 `recover()`

固定工具：`model/tla2tools-v1.7.1.jar`（TLA+ 官方 `v1.7.1` 的 `tla2tools.jar`，TLC 2.16，SHA-256 `d532ba31aafe17afba1130f92410d9257454ff7393d1eb2fe032f0c07f352da5`）。

读取任何 TLA+ 运行结果（反例或通过状态图）前，先阅读 pstack 的 `/statechart` 技能。它把不变量违反展示为最短步骤路径。

## 为什么用 TLA+ 模型检查

目标问题是步骤顺序与崩溃时机：日志写入、备份改名、暂存交换、提交日志、递归清理之间任意一点断电。测试只覆盖已知崩溃点，模型检查遍历所有可达状态。真实代码矩阵负责核对模型描述与 `scripts/skill-install-copy.mjs` 一致。

## 验证的属性

`Inv == Safety` 包含以下五条不变量，全部在可达状态图与真实代码崩溃矩阵上通过验证（无不可恢复卡死状态）：

- `TargetWellFormed`：目标目录内容始终是旧版、新版或不存在，不出现损坏状态。
- `CommitMatches`：提交日志存在后，目标结果固定为提交的新版（卸载为不存在），恢复不能给出与提交日志冲突的状态。
- `OldPreserved`：提交前旧版持续存在于目标位置或备份/回收站。
- `Settled`：事务日志清除后，目标为新版且已提交，或旧版且未提交；备份目录为空，且不存在部分删除的暂存残余。
- `RecoveryProgress`：所有 `journal = "valid"` 的可达状态（含递归清理中断留下的部分备份/回收站 `OldPartial` 与部分暂存目录 `NewPartial`）均至少有一个与 `recoverOne` 对应的恢复动作可执行并收敛至 `journal = "none"`。

## 已解决的缺陷记录

形式化模型与真实代码矩阵曾检出两类递归清理中断导致的永久 `pending` 缺陷，均已在 `scripts/skill-install-copy.mjs` 的 `recoverOne` 中通过按分支精确校验修复并纳入常驻回归：

1. **提交后清理备份或回收站中断（`partial-backup-after-commit` / `partial-trash-after-uninstall-commit`）**
   - 根因：旧版 `recoverOne` 在分支判断前无条件执行 `if (hasBackup && !valid(backup, j.before)) return null`。当更新或卸载已写入 `log.jsonl`、随后进程在 `rmSync(backup/trash)` 中途死亡时，残余部分目录无法通过完整快照校验，导致 `recover()` 永久返回 `pending`。
   - 修复与契约：`recoverOne` 先判定 `alreadyCommitted = Boolean(tx && committed(root, tx))`。在 `uninstall` 已提交或非卸载 `valid(target, j.after) && !j.keepBackup && alreadyCommitted` 分支中，残余 `backup`/`trash` 仅属提交后待清理残余，直接执行 `rmSync(..., { recursive: true, force: true })` 收尾；而在 `!alreadyCommitted` 或 `j.keepBackup === true`（保留用户备份）时，仍严格要求 `valid(backup, j.before)`，备份损坏则拒绝清理日志并保持 `pending`。
2. **备份前回滚删除暂存目录中断（`partial-staging-during-rollback`）**
   - 根因：旧版 `recoverOne` 在分支判断前无条件执行 `if (hasStage && !valid(staged, j.after)) return null`。当更新在 `after-journal` 崩溃、恢复执行 `rmSync(staged)` 中途再次崩溃时，残余部分暂存目录导致后续 `recover()` 永久 `pending`。
   - 修复与契约：在 `hasStage && hasTarget`（备份前回滚）分支中，只校验 `!hasBackup && !alreadyCommitted && valid(target, j.before)`，不要求待丢弃的 `staged` 完整，直接完成 `rmSync(staged, { recursive: true, force: true })` 并返回 `"rolled-back"`；而在 `hasStage && !hasTarget`（前滚交换）分支中，仍严格校验 `valid(staged, j.after)`。

不要通过放宽上述不变量让检查变绿。修改恢复逻辑时若触发不变量违例，先按下方步骤核对模型与真实代码。

## 判断真实缺陷还是建模错误

1. 用 `/statechart` 读反例步骤。
2. 对照 `scripts/skill-install-copy.mjs` 中 `recoverOne` / `recoverLocked` 的实际分支与预检查。
3. 运行 `node .agents/skills/verify-skill-install-crash-recovery/check-code.mjs`，确认真实代码能复现。
4. 若模型动作与代码不一致，修正模型并记录；若代码违反属性，保留失败并报告发现，不改产品代码。

## 覆盖记录与同步点

覆盖文件与函数（`scripts/skill-install-copy.mjs`）：

- `installSkill` 的 install / update / repair 正向步骤：`StageNew`、`WriteJournal`、`BackupTarget`、`SwapStaged`、`CommitLog`、`DeleteBackupComplete`、`DeleteBackupCrash`
- `uninstallSkill` 正向步骤
- `recoverOne`、`recoverLocked`：全部备份/暂存校验与分支 `Recover*`
- `validJournal` 校验契约、`logCommit` 幂等提交记录

不在模型范围内：`adoptSkill`、`migrate`、`restoreBackupSkill`、`archiveSkill`、`relocateBackupDir`、锁竞争与 PID 存活判断、`trySwapStaged` 的 EBUSY 重试/回滚错误路径、写日志前的暂存孤儿目录、文件系统除目录 rename 原子性以外的损坏（位翻转、部分写文件）。

同步提交：`2253bb4ddceb600cbbab644ea5679069b6a50586`。

修改上述覆盖函数后，先运行 `git diff 2253bb4ddceb600cbbab644ea5679069b6a50586 -- scripts/skill-install-copy.mjs` 判断是否需要更新模型、代码矩阵与同步提交。只有确认验证仍描述新代码后，才把同步提交前移到新的 HEAD。

维护验证用 `/maintain-formal-verification-skill`。
