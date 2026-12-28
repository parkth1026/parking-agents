# 预览按名安装

## Sub-features

列出候选变更，并保留原来的目标状态。

## How to get to it (user POV)

安装 CLI 的 `--dry-run`。

## Driving it with Node

Preconditions: 隔离的 agents 目录中已有一个外部技能。执行 `node scripts/install-skills.mjs --target agents --mode copy --skills wayfinder --dry-run`。在待创建清单中读回技能名 `wayfinder` 和仓库来源 `skills/third-party/mattpocock-skills/engineering/wayfinder`，随后从磁盘检查目录内容与预览前完全相同。

## Gotchas

预览列出 created 也可能只是计划。以磁盘读回判断是否发生写入。
