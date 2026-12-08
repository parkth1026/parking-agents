# Lauren Tan 的 pstack 设计理念｜归档与阅读笔记

2026-12-06。五份原件来自 `G:\GIT\AI_WorkFlow\WDP6-product\agent\research\2026-12-06-pstack`。本目录保留文件名和原始字节。本页是阅读材料后的归纳。

## 五份材料怎么读

打开[原厂全节点树](pstack-original-atlas.html#full-map)，可直接看到各技能的中文用途与原厂名称。看原版的协作方式，从[谁调用谁](pstack-original-atlas.html#relationships)开始；看一条工程原则如何变成仓库自己的验收，从[三层定位](pstack-original-atlas.html#position)开始。完整索引保留 60 个顶层技能、22 个剧本、2 个代理及 Benny 的 3 个内嵌技能。

当前工作区的[技能结构树与使用教程](skill-tree-guide.html)说明原则知识库、战术建设技能和仓库自身的 Harness 如何衔接。以下五份文件保留原始研究材料。

| 材料 | 适合查什么 |
| --- | --- |
| [设计报告 HTML](pstack-design-report.html) | 作者背景、九项设计取舍、插件路线与小样本对照 |
| [设计报告 Markdown](pstack-agent-report.md) | 按 C01–C09 查设计判断，再按 A、S 或 PR 引用区分作者陈述、固定版本实现与实验记录 |
| [分享图册 HTML](pstack-share-atlas.html) | 从六个工程现场进入，再按具体问题找分享 |
| [分享案例 Markdown](pstack-share-cases.md) | 查尝试、结果、出处、时间与作者后来修正的部分 |
| [结构化证据 ZIP](pstack-share-evidence.zip) | 用来源 URL 查作品，用作品 ID 查具体内容分项；项目 PR 和讨论另表存放 |

## 我怎样理解她的设计

**人的判断先决定什么值得做，项目环境帮助 Agent 独立判断做到没有。** Lauren 回顾 Netflix 的管理经验时，强调管理者提供上下文，工程师自己选路径。在 pstack 里，人可以把原始反馈交给 Agent，让它先复述问题。当双方对目标理解一致，能用代码或原型回答的选择就可以交给 Agent。设计 Dune 时先写调用者教程，和让 Agent 复述问题有相同的作用：在实现投入之前，把双方原本看不见的分歧暴露出来。[设计报告 · 作者明确谈过的影响](pstack-agent-report.md#lauren-为什么这样设计) · [作者指南第二篇](https://x.com/poteto/status/2097732320606507506)

**信任曲线和倒置的信任金字塔回答两个问题。** 曲线讲何时放手。先观察一个 Agent 工作，等它能独立操作真实产品、发现失败并带回证据，再考虑扩大并行或无人值守。金字塔讲为什么可以放手。架构能排除的坏写法，先由架构排除；类型、lint 和测试拦下仍可能发生的错误；运行验证观察具体用户路径，形式验证检查选定性质；文字保留给仍然需要判断的事情。获得某条路径的证据，与获得合并或发布权限，是两个决定。[作者工作坊](https://maven.com/p/e23d9c/how-cursor-turned-ai-agents-into-better-engineers) · [AI Engineer 演讲](https://ai.engineer/code/2026/talks/lauren-tan)

**证据要能暴露“我们验错了什么”。** Tibo 的故事模式说明了这一点：人先从状态图确认玩家应该能走到哪里，模型检查寻找违反选定性质的路径，再回到真实游戏验证。更早的缓存事故给出另一种盲区：新代码已移除旧 Service Worker，先前用户仍可能被旧入口 HTML 困住，只有从旧用户的状态出发才能检查恢复。这起事故解释了起始状态为何重要；材料没有把它列为某条 pstack 命令的直接起因。[Tibo 与形式化边界](https://x.com/poteto/status/2118416074601545968) · [缓存事故与恢复](https://x.com/poteto/status/1256066054784053248)

**工程经验可来自一次意外的好做法，也可来自推翻旧做法。** StyleX 批量迁移中，Agent 主动写了代码转换工具，又给子 Agent 写局部技能。Lauren 观察到这个做法，才将它提炼为 Build the Lever。相反，她早期欣赏对抗评审，后来观察到，模型只对着 diff 反复争论，可能增加无关意见和过度修改。于是她收窄这项做法的适用范围，让审查发现带上可重跑的反例。这是方法的修订过程。[工具化原则的出处](https://x.com/poteto/status/2059870196559700428) · [作者后来对评审的修正](https://x.com/poteto/status/2117437607940681849)

**技能也要经得起空白对照。** 上游对四条原则的改写做了三组盲测。在“旧规则误禁正确行为”的一组题上，旧文、新文、无该原则分别得到 23/30、30/30、30/30。新文解决了旧文导致的伤害，这组结果仍不足以证明保留新文优于删掉它。另一次工具化实验中，小样本的可重跑性改善，正确性没有变化。衡量经验是否值得留下，应先说清它改善的是产品行为、复核成本，还是人的介入次数。数字均来自项目报告，本轮未重跑实验。[原则改写对照](https://github.com/cursor/plugins/pull/633) · [工具化对照](https://github.com/cursor/plugins/pull/102)

## 归档核验

逐项比较源文件与副本，五项 SHA-256 全部相同。ZIP 的六个成员通过 CRC 校验。解析四张 JSONL 表后，核得 2,142 个不同来源网址、563 张作品卡、711 个内容分项及 248 条项目变更与讨论记录。内容分项的作品 ID 均能找到对应作品，作品所引的主来源 URL 均能找到来源记录。含内容分项的作品覆盖 745 个不同来源网址。一篇作品可以含多项讨论，一项讨论可以涉及多个发布入口；这些数不能换算成独立成功案例。

本轮精读集中在两份报告的设计章节、六个工程现场、对应证据记录和项目对照表。全表解析用于验证归档结构；没有逐一重访全部外部网址。

| 文件 | SHA-256 |
| --- | --- |
| pstack-design-report.html | `e31e5f55574d6d37b3144612fc3b68ccc377f85407cd2df4a3be9c05e26f9093` |
| pstack-agent-report.md | `2e00f9f6aa1069916777db756b1e66d2c8522bf53a273114187e62e8fb3bfa94` |
| pstack-share-atlas.html | `0cd932c72e8ad7e0b65c48d77ef976b3f5d4fd18740ac1d3ea96f95f8a94a4ab` |
| pstack-share-cases.md | `bdbea688809c08c8d680d8da2f60b9dfa856a4ec5ef9cc62a713a3158fa6b204` |
| pstack-share-evidence.zip | `4d072568f150f1c17baae4244fbc0f7067643098df3abbefdb34debcc558b0c7` |
