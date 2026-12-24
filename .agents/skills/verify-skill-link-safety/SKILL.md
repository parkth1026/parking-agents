---
name: verify-skill-link-safety
description: 形式化核对技能安装器对目标目录的突变安全——外来真实目录与仓库外链接不得被 install/uninstall 删除。改 scripts/skill-links.mjs 的安装、清扫或卸载逻辑后使用。
---

# 验证技能链接突变安全

## 属性（一句话）

安装和卸载必须保留本地改动、未接管目录、外来链接和宿主元数据。移除受管联接时只删除联接本身。

## 危害

若该属性破了，用户的外来技能目录或第三方 junction 会被装机器清掉，且难以从 git 恢复。

## 工具与理由

用仓库内 **Node 穷尽模型检查器**（`model/check.mjs`），不引入 TLA+/Java 依赖：本仓安装器是 Node，模型状态空间小（若干条目 × 若干入口种类 × 整档/外科/卸载），一次命令即可在 CI 与本地复跑。模型步骤与 `scripts/skill-links.mjs` 中 `installSkills` / `uninstallSkills` 的可观察突变对齐。

读模型失败（不变量违例）时，用 pstack 的 `/statechart` 把最短反例说成代码用语的步骤序列。本技能不复制 `/statechart` 的命令或路径。

## 覆盖范围

| 项 | 值 |
| --- | --- |
| 代码 | `scripts/skill-links.mjs` → `installSkills`、`uninstallSkills`（含整档 out-of-set 清扫与外科跳过） |
| 同步提交 | `06f5482` 之后的 #262 工作区，已改用复制安装 |
| 界 | 抽象条目种类：`absent` / `managed` / `modified` / `repo_link` / `foreign_link` / `real_dir` / `host_meta`；3 个可选技能和 1 个非选集名称，操作序列长度 ≤ 3 |
| 假设 | 不建模 Windows junction 与 POSIX symlink 差异；不建模 `windows-ssh-link` 安装前检查；不建模 dry-run |
| 未覆盖 | 受管联接的替换与移除（指向本仓 `skills/` 或共享副本的联接，由 `node --test tests/skills/test-install-modes.mjs` 覆盖）、GUI `apps/skill-manager` 写盘路径、并发双进程抢同一 target、权限失败半写 |

改动触及上表「代码」列时：先跑检查；有意改语义则更新模型与本表同步提交（仅在确认模型仍描述该提交代码后前移）。

## 何时使用

- diff 碰到 `scripts/skill-links.mjs` 的选集、清扫、备份真实目录、卸载过滤
- 怀疑「default 套档降级」或「卸载」误伤外来技能

## 如何跑

从仓库根：

```sh
node .agents/skills/verify-skill-link-safety/run-check.mjs
```

期望：打印 `PASS`，退出码 0。可选：

```sh
node .agents/skills/verify-skill-link-safety/run-check.mjs --concurrency-bridge
```

在临时目录上对真实 `installSkills`/`uninstallSkills` 跑小型场景，核对与模型不变量一致。

```sh
node .agents/skills/verify-skill-link-safety/run-check.mjs --expect-fail
```

启用模型内注入的损坏 `uninstall`（同时删除 `real_dir` / `foreign_link`）。期望抓住违例并打印最短反例；用于确认检查器能失败，不是生产路径。

区分真 bug 与建模错误：

- 反例步骤能在代码里逐行对上 → 当 findings 报告，**不要**为了变绿削弱属性
- 反例依赖模型里不存在的代码步骤 → 修模型，并说明哪一段代码被误抽象

## 维护

有意改安装语义后用 `/maintain-formal-verification-skill` 对齐模型与同步提交。
