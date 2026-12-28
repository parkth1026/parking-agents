# 新建展示页

**你负责：页面逐条兑现已确认的讲解稿，并能离线交付。**

1. 确认讲解稿已经用户确认。没有时先走 `playbooks/brief.md`。
2. 按 `references/build.md`「选择构建路径」选 A（React 组件）或 B（原生 HTML）。
3. 选 A 时，按 `references/build.md` 在任务构建目录复制工具链，再按 `references/narrative-patterns.md` 选模板复制成新目录；组件用法读 `references/components.md`。选 B 时，用 `build-page.mjs --new` 生成。
4. 按 `references/design-system.md` 实现变量、标题栏、布局、交互和语言切换。交互按 `self-verification` 取舍。
5. 文案、名称、证据标注逐条对应讲解稿。发现讲解稿有误时，先改讲解稿并告知用户，再改页面。
6. 按 `references/build.md`「验收」逐项检查。
7. 按 `references/disclosure-checklist.md` 核对。用户明确授权后才对外发布。

**回复：** 交付文件路径与实测大小、关键机位与画质检查结果；构建路径与模板；验收范围、未验证项、可复现的问题；与讲解稿不一致之处（如有）。
