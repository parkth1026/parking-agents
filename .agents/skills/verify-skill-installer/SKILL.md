---
name: verify-skill-installer
description: 验证本仓技能安装器的用户路径，包括预览、按名安装后读取技能、卸载后保留外部目录。在调整技能来源、安装选择或复制逻辑后使用。
---

# 验证本仓技能安装器

从仓库根目录运行，无需安装 npm 依赖。这是一条真实 Node CLI 路径。项目级技能按本仓约定放在 `.agents/skills/`。功能入口在[验证地图](features/README.md)。

## Launch 与 Doctor

运行 `node --version` 和 `node scripts/install-skills.mjs --help`。下面的驱动为每轮创建独立临时用户目录，先用子进程核对实际 home，再调用安装器。只有读到预期目录才继续。每次调用 CLI 都等它退出。

## Drive

```sh
node .agents/skills/verify-skill-installer/run-tests.mjs
```

驱动调用用户使用的安装和卸载命令，检查目标位置的独立副本、安装回执、实际技能正文和相邻目录，并记录未知技能名的拒绝结果。维护时可直接比较地图里的预期与原始记录。

运行 `node tests/skills/test-installed-entries.mjs`。核对安装目录上级存在联接时，入口仍返回有效结果。真实目录迁移使用[安装器说明](../../../docs/agents/skill-installer.md)中的盘点、预览和回读命令。

## Evidence 与 Cleanup

读取最后打印的 `artifacts/verify-skill-installer/<本轮目录>/proof.json`。含命令、输出、退出码、目标状态与最终裁决。驱动只清理本轮创建的临时用户目录，清理后重新打开证据。准备环境失败的轮次请先检查 Doctor；只有通过的路径才能作为验收依据。本样本覆盖 agents 目标的非交互 CLI。
