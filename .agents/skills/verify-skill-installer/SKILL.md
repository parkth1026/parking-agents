---
name: verify-skill-installer
description: 验证本仓技能安装器的用户路径，包括预览、按名安装后读取技能、卸载后保留外部目录。在调整技能来源、安装选择或复制逻辑后使用。
---

# 验证本仓技能安装器

从仓库根目录运行，无需安装 npm 依赖。这是一条真实 Node CLI 路径。项目级技能按本仓约定放在 `.agents/skills/`。功能入口在[验证地图](features/README.md)。

## Launch 与 Doctor

运行 `node --version` 和 `node scripts/install-skills.mjs --help`。交互式 TUI 路径先跑只读体检：

```sh
node .agents/skills/verify-skill-installer/run-tui.mjs --doctor
```

体检要求 Node >= 20、安装脚本存在、`scripts/vendor/clack-prompts.mjs` 可导入且导出安装/卸载脚本使用的全部 `clack.*` 成员。下面的驱动为每轮创建独立临时用户目录，先用子进程核对实际 home，再调用安装器。只有读到预期目录才继续。每次调用 CLI 都等它退出。

## Drive

非交互 CLI 路径：

```sh
node .agents/skills/verify-skill-installer/run-tests.mjs
```

驱动调用用户使用的安装和卸载命令，用 `--mode copy` 检查目标位置的独立副本、安装回执、实际技能正文和相邻目录，再用默认模式检查联接指向仓库且卸载后仓库文件仍在，并记录未知技能名的拒绝结果。维护时可直接比较地图里的预期与原始记录。

交互式 TUI 路径：

```sh
node .agents/skills/verify-skill-installer/run-tui.mjs
```

驱动用 `fake-tty.mjs` 预加载把子进程标记为 TTY，按真实按键完成「精选推荐组合 → 目标 Agent 多选 → 安装模式（默认 link）→ 确认写入 → 跳过图形工作台」，核对退出码、stderr 与两个目标目录的联接指向。它覆盖双击 `install-skills.cmd` / `install-skills.command` 进入的同一 TUI 分支。

运行 `node tests/skills/test-installed-entries.mjs`。核对安装目录上级存在联接时，入口仍返回有效结果。真实目录迁移使用[安装器说明](../../../docs/agents/skill-installer.md)中的盘点、预览和回读命令。

## Evidence 与 Cleanup

非交互路径证据：`artifacts/verify-skill-installer/<本轮目录>/proof.json`。交互路径证据：`artifacts/verify-skill-installer/<本轮目录>/tui-proof.json`。均含命令、退出码、观测与最终裁决。驱动只清理本轮创建的临时用户目录，清理后重新打开证据。准备环境失败的轮次请先检查 Doctor；只有通过的路径才能作为验收依据。非交互样本覆盖 agents 目标，交互样本覆盖 TUI 推荐组合与默认双目标。

## Helpers

| 命令 | 作用 |
| --- | --- |
| `node .agents/skills/verify-skill-installer/run-tests.mjs` | 非交互 CLI 完整一轮 |
| `node .agents/skills/verify-skill-installer/run-tui.mjs` | 交互 TUI 完整一轮 |
| `node .agents/skills/verify-skill-installer/run-tui.mjs --doctor` | TUI 只读体检与 vendor 导出契约检查 |
