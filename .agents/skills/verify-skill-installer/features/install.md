# 按名安装与再次安装

## Sub-features

读取已安装技能、重复执行、请求不存在的技能。

## How to get to it (user POV)

安装 CLI 的 `--skills`。

## Driving it with Node

Preconditions: 使用本轮已核对的临时用户目录。运行 `node scripts/install-skills.mjs --target agents --skills why`，从目标位置解析链接并打开 SKILL.md，与本仓来源逐字节比较。重复执行并核对同一目标。请求不存在的名字应返回非零且原安装仍可读。

## Gotchas

目录存在不能证明链接指向这个工作区。多个开发副本可能提供同名技能。

常规安装开始前，驱动先卸载按名安装的链接并读回目录，确认只剩原有外部技能。随后执行 `node scripts/install-skills.mjs --target agents --set default`，检查每个 pstack 技能都指回本仓来源且正文一致，并检查 Matt 的 Wayfinder 也进入同一个安装目标。这样能发现只影响全新安装的遗漏。
