---
name: technical-showcase
description: 新建、改版或维护 51WORLD 对外技术能力展示页、客户演示 HTML 和技术宣传页时使用；也用于向客户讲清一项我方技术能力前先写讲解稿（受众、一句话能力、证据、边界），包括把测试数据或对比素材整理成讲解稿，用户只要讲法、没提页面时也适用。含技术表达原则、按任务分的 playbook，以及品牌、英简双语切换、离线单文件的页面规范。内部工具、产品操作界面、后台管理系统的功能页面（表格、表单、筛选分页）和纯归档任务不适用；写成文章或帖子的技术选型与评测、对内的教程和培训文档也不适用。
---

# 51WORLD 对外技术能力展示

本技能分三层。先按任务选 playbook，按其步骤执行；步骤引用原则和规范时，再读对应文件。

| 层 | 目录 | 作用 |
|---|---|---|
| 原则 | `principles/` | 怎样向客户讲清一项技术。与媒介无关 |
| playbook | `playbooks/` | 一类任务的步骤顺序与回复格式 |
| 规范 | `references/`、`assets/`、`templates/`、`components/` | 页面实现、构建、验收、披露 |

命令在本技能目录下执行。路径相对于本技能目录，另有说明的除外。

## 硬规则

- 默认只制作 English 和简体中文。仅在用户明确指定时增加其他语言，见 `references/design-system.md`「语言」。
- 每个离线 HTML 默认不超过 10 MB（10,000,000 字节）。先按 `references/narrative-patterns.md`「素材取舍」精简内容，保留核心画质。交付前按 `references/build.md` 检查成品。
- 写或改任何对外主张、数值、图注 → `evidence-grading`。
- 素材出现两个方案、两种配置或前后版本 → `controlled-comparison`。
- 写页面代码前 → 讲解稿已经用户确认（`playbooks/brief.md`）。只改样式或修缺陷时例外，须在回复中说明。
- 改 `assets/`、`components/` 或基准模板 → `playbooks/shared-layer.md`。
- 对外发布或发给客户 → `references/disclosure-checklist.md` 全部通过，且用户明确授权。
- 回复中点名影响了取舍的原则，并说明它改变了哪个选择。只引用本次读过的原则文件。

## 原则

原则名对应 `principles/<原则名>.md`。用到哪条读哪条。

- **decision-question**　开始讲解之前；内容在堆砌、不知道删什么时。
- **capability-sentence**　写标题、开头、摘要、页头能力名时。
- **evidence-grading**　写下或修改任何主张、数值、图注、媒体说明时。
- **mechanism-depth**　解释「为什么能做到」，或准备写术语、算法名、引擎参数时。
- **controlled-comparison**　出现两个方案、两种配置、前后两个版本时。
- **self-verification**　设计交互、图注、观察提示时。
- **state-the-boundary**　写完主张后；素材有失败案例、小样本、限制条件时。
- **one-name**　同一对象有多个叫法时；写多语言文案时。

## Playbook

按任务选一个，打开 `playbooks/<名>.md`，把步骤抄进待办清单后执行。

| 任务 | playbook |
|---|---|
| 讲清一项技术能力（任何媒介），或任何页面工作前的内容确认 | `brief` |
| 新建展示页 | `new-page` |
| 改版、更新已有页面（React 或原生 HTML） | `revise-page` |
| 修改标志、公共样式、组件或基准模板 | `shared-layer` |

## 规范

| 文件 | 内容 |
|---|---|
| `references/narrative-patterns.md` | 对比、流程、能力三种叙事结构的顺序 |
| `references/design-system.md` | 设计变量、标题栏、布局、交互、语言、离线 |
| `references/components.md` | React 组件用法与技术约定 |
| `references/build.md` | 构建路径选择、命令、验收清单 |
| `references/disclosure-checklist.md` | 对外披露核对 |
| `references/cases/oict-comparison.md` | OICT 已交付案例的具体取值。只作参考，不复制其事实、媒体或取值 |
| `assets/brief-template.md` | 讲解稿模板 |
| `references/design.md` | 本技能的设计取舍、验收条件、迭代记录 |
