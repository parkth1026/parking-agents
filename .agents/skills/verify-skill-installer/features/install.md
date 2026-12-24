# 按名安装与再次安装

## Sub-features

读取已安装技能、重复执行、请求不存在的技能。

## How to get to it (user POV)

安装 CLI 的 `--skills`。

## Driving it with Node

Preconditions: 使用本轮已核对的临时用户目录。运行 `node scripts/install-skills.mjs --target agents --mode copy --skills wayfinder`，从目标位置确认目录独立并打开 SKILL.md，与本仓来源逐字节比较。核对回执来源。重复执行时复制字节数应为 0。请求不存在的名字应返回非零且原安装仍可读。

默认模式另跑一轮：省略 `--mode copy`，核对目标条目的真实路径等于仓库技能目录；卸载后条目消失，仓库文件仍在。

## Gotchas

目录存在不能证明内容与来源一致。多个开发副本可能提供同名技能。

常规安装开始前，驱动先卸载按名安装的副本并读回目录，确认只剩原有外部技能。随后执行 `node scripts/install-skills.mjs --target agents --mode copy --set default`，检查每个第三方来源的代表技能（如 Matt 的 wayfinder、shadcn）的正文与本仓来源逐字节一致，回执来源相符。这样能发现只影响全新安装的遗漏。
