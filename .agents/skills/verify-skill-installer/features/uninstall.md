# 卸载本仓技能

## Sub-features

移除本仓副本并保留用户已有的外部技能。

## How to get to it (user POV)

卸载 CLI 的 `--target agents`。

## Driving it with Node

Preconditions: 仅在驱动新建的临时用户目录中，已有本仓 wayfinder 副本和外部技能。执行 `node scripts/uninstall-skills.mjs --target agents`。重新列出目录，并打开外部 SKILL.md 与卸载前比较。

## Gotchas

卸载命令处理该目标中属于本仓的同源且未修改的受管副本。受管联接只移除联接本身。保留 `.skill-install` 中的日志和恢复记录。复现实验请运行技能提供的隔离驱动。
