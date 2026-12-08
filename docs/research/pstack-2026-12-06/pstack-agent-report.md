---
title: "Lauren Tan 的 pstack：设计理由、实现与证据目录"
language: zh-CN
audience: engineering-agent
as_of_local: 2026-12-06
timezone: Asia/Singapore
upstream: https://github.com/cursor/plugins
path: pstack/
plugin_version: "0.15.51"
snapshot_commit: "aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb"
official_inventory: {commands: 36, principles: 24, skills_total: 60, playbooks: 22, agents: 2}
corpus_counts: {recent_records: 300, x_records: 288, x_longforms: 8, career_records: 144, author_prs: 186, author_comments_found: 62, public_repos: 85, public_gists: 230, bluesky_posts_and_replies: 146, x_additional_locators: 1541, catalog_rows: 2872, distinct_primary_urls: 2811}
coverage: "可枚举目录逐项收录。全网及社交平台全历史覆盖未知。"
evidence_semantics: {A: "作者发言、作品、可读转载或明确标出的收藏", S: "固定提交的实现", numeric: "项目署名提案；指标为项目自报", C: "本报告的综合解释"}
---

# Lauren Tan 的 pstack 设计与公开分享

## Agent 使用约定

- 用 C01–C09 定位设计判断。每条给出动机、实现、适用边界和直接来源。查作者原意优先读署名原作或带说话人的访谈；查插件现状优先读固定源码。
- 引用每一个数字时同时传递主体、单位、时间窗口和实验条件。登记的来源 URL、转载、演讲场次和独立作品是不同统计口径。
- 目录保留相同作品在不同渠道的入口。仅有目录／元数据的条目只用于发现。不要把 fork、机器人追加评审或联合嘉宾的说法归给 Lauren 本人。
- 独立重建源码口径时，取上述提交，运行 `node scripts/check-pstack-docs.mjs`。本次实际结果为 12 份文档、369 次命令提及、261 个相对链接、0 个问题。该命令检查清单与文档；插件真实运行效果另需同任务下的对照。

### 按需检索这份长文件

只需摘要时读取“怎样读懂 pstack”“九项设计取舍”和“哪些改动经受过对照”。重建作者的证据链时先查 C 编号，再查该条关联的 A、S 或 PR 编号。附录规模较大，适合按段或主键检索。例如搜索 `PR633` 得到带合入 SHA 的项目记录，搜索 `X2094457600259842065` 得到验证指南的原帖、可读副本及发布时间。正文中的“本报告分析”和说明例不得作为作者实验原话转引。

### 可复核的枚举条件

| 对象 | 可重跑的条件 | 计数注意事项 |
| --- | --- | --- |
| 上游署名提案 | GitHub issues search 使用 `repo:cursor/plugins author:poteto is:pr`，每页 100 行，取尽分页 | 从 191 个提案排除独立 orchestrate 插件的 #63、#118、#119、#120，以及 mercury 的 #540 |
| 当前源码 | 在上游 checkout 执行 `git log --first-parent aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb -- pstack/` 与 `node scripts/check-pstack-docs.mjs` | 目录提交可与 PR 的计数不同。仅修改仓库根文档的 PR 也可能属于 pstack 研究史 |
| 账户仓库／Gist | 分页读取 `/users/poteto/repos` 和 `/users/poteto/gists` | 仓库可为 fork；一个 Gist 可能只是讲稿里的一段示例 |
| Bluesky | 取 `did:plc:ydl4ahzh2bqmcxkf5ahtxn5q` 的 `app.bsky.feed.post` 集合，使用 listRecords 的 cursor 直到结束 | 该集合记录含回复；点赞和转发属于其他集合 |
| X | 先从作者页、专题索引、访谈和时间线发现状态，再校验 `status ID`、署名和 UTC 日期 | 正文可核实的专题收录和只取得状态链接的定位项分开；原帖、长文章入口和镜像可能指向同一作品 |

### 把本报告用于任务评估

下列结构是本报告为下游 agent 设计的记录模板。原版 pstack 的决策日志使用 TSV，字段见 S18。

```yaml
task_goal: ""
user_visible_entry_point: ""
current_commit: ""
baseline_failure_or_metric: ""
hypothesis: ""
change: ""
verification_command_or_action: ""
observed_result: ""
evidence_artifact: ""
verdict: "verified | not_verified | inconclusive"
remaining_scope_or_assumptions: ""
human_decision_if_any: ""
```


## 怎样读懂 pstack

Lauren Tan 把自己在工程现场反复做的判断拆成了可以交给 agent 的工作：先说清要解决谁的问题，给它运行真实产品的办法，让每次改动留下可复核的证据，再决定是否把同一套流程交给更多 agent。她把并行放在这条链的后端，因为每个无法自己验收的任务，最终都会回到人手上。 [A01](<https://www.linkedin.com/posts/laurenelizabethtan_cursor-pstack-the-skills-behind-9000-activity-7465439429042737152-OznD>)　[A03](<https://x.com/poteto/status/2094457600259842065>)　[A06](<https://mwolf.dev/library/live-poteto-creator-of-pstack-on-shipping-1-000-s-of-pr-s-a-month-at-spacex/live-poteto-creator-of-pstack-on-shipping-1-000-s-of-pr-s-a-month-at-spacex>)　[S01](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/README.md#L1-L9>)

原版由 Lauren Tan（GitHub @poteto）发布在 cursor/plugins 的 pstack/ 子目录。2026 年 5 月首发 PR 列出 10 项工作流、17 项原则和 1 个子代理。本次对 12 月 4 日的 0.15.51 固定快照实跑官方文档检查程序，返回 60 项技能（36 个命令＋24 条原则）、22 个剧本、2 个子代理；文档检查为 0 个问题。剧本是路由器调用的任务配方，不应再加进 60 项技能。 [73](<https://github.com/cursor/plugins/pull/73>)　[META](<https://github.com/cursor/plugins/commit/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb>)　[CHECK](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/scripts/check-pstack-docs.mjs>)　[1422](<https://github.com/cursor/plugins/pull/1422>)

插件包含给模型阅读的 Markdown、按需调用的脚本和与宿主集成的定义。/poteto-mode 在接收任务的主会话里选择剧本，读取适用原则，按步骤组织验收和委派；poteto-agent 承接委派工作，另一个专用子代理负责注释审查。规则的执行依赖模型和宿主。仓库也给出了 Claude Code 官方适配；社区的多宿主移植要另核各自实现。 [S03](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/SKILL.md#L13-L33>)　[S06](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/SKILL.md#L102-L110>)　[S07](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/worker.md>)　[S27](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/scripts/watch-pr/policy.ts#L8-L51>)　[S29](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/docs/harness/claude-code.md>)　[S38](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/README.md#L10-L34>)　[S41](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/README.md#L192-L201>)

阅读术语：agent 是能使用工具执行任务的模型会话；PR 是提交给项目审查和合入的一组代码改动。CI 指仓库自动跑的检查，lint 指把约定写成程序后做的静态检查。本文把可重复运行、用于检查用户所见行为的工具称为“验证驱动”。


### 实跑两个组件，看看哪些事由代码保证

本次还运行了日志辅助脚本。给它一个新目录，先写入建立基准的决定，再写入一条含有换行和制表符的验证决定。结果文件恰有一行表头、两行数据，每行六列，第一行的旧决定仍在。这验证了顺序追加与字段清理。日志里填写的“已通过”是否属实，仍要打开它指向的证据，这正是该技能另设会话核查步骤的原因。 [S43](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/show-me-your-work/scripts/log.sh>)　[S18](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/show-me-your-work/SKILL.md#L11-L75>)

又用仓库的模拟 GitHub 读接口直接运行了 watch-pr 的判定逻辑。给第 10 号 PR 一项失败 CI，给第 11 号 PR 一个合并冲突，观测器返回 blocker / merge-conflicts / 11；给第 20 号 PR 正常状态、让第 21 号 PR 等待检查，结果为 waiting / 21。它在代码里决定先处理哪个阻塞、该等哪一个 PR。这里验证的是确定性分支，没有连接真实 GitHub，也没有运行完整 Cursor agent 会话。 [S25](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/babysit.md#L3-L10>)　[S27](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/scripts/watch-pr/policy.ts#L8-L51>)　[S44](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/scripts/watch-pr/policy.test.ts#L155-L197>)


## Lauren 为什么这样设计


### 能直接追溯的两条影响

Lauren 在 YC 面对 Garry Tan 明确提到，gstack 示范了如何把个人工作方法整理成可以随身携带的一套工具。她希望做一套更符合自己工程流程的版本。在 Matt Pocock 访谈中，她也主动把 Netflix 管理者提供背景、让工程师自主决定路径的经验，连到自己怎样带 agent。这两条有本人的回顾作为依据。 [A05](<https://www.youtube.com/watch?v=y1-9yeYLJUo&t=1654s>)　[A25](<https://ulisten.ai/channels/y-combinator/grok-bot-what-changes-when-you-can-build-ai-teammates_JpJUHOe8bDo/transcript>)　[A06](<https://mwolf.dev/library/live-poteto-creator-of-pstack-on-shipping-1-000-s-of-pr-s-a-month-at-spacex/live-poteto-creator-of-pstack-on-shipping-1-000-s-of-pr-s-a-month-at-spacex>)　[A17](<https://www.youtube.com/watch?v=MN9dGgmLyso>)


### 能看到延续，但证据止于相似

2020 年的个人贡献者文章把营造团队环境、训练接手者、通过架构让开发者更容易做对视为高级工程师的产出。2025 年她与两位同事联名发布的 React Compiler 1.0 把部分规则放进编译器与 lint，并提供渐进采用路径。两者有助于理解 /correct 的取向；把某条 pstack 指令说成由 React Compiler 直接移植，尚缺资料。 [A12](<https://www.no.lol/2020-05-11-this-time-is-different/>)　[A16](<https://www.linkedin.com/pulse/what-dont-tell-you-growth-individual-contributor-lauren-tan>)　[A14](<https://react.dev/blog/2025/10/07/react-compiler-1>)　[S20](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/correct/SKILL.md#L13-L28>)


### 她为哪些事保留人工判断

她会让 agent 先复述问题，自己看它有没有把现象误当目标。工具可以测试两个 API 哪个能保持行为一致；哪个使用体验更值得追求、哪些错误代价不可接受，则取决于实际使用者。她后来的形式验证分享再次提醒，性质选择有误时，证明也可能严格地回答错题。 [A04](<https://x.com/poteto/status/2097732320606507506>)　[A09](<https://x.com/poteto/status/2118416074601545968>)　[S23](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/create-formal-verification-skill/SKILL.md#L15-L39>)　[S35](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/in-your-own-words/SKILL.md>)


### 可以核对的旧做法

2024 年她在 React Compiler 工作组写过一个具体调试步骤：先局部关闭编译确认问题消失，再撤掉这个开关确认问题回来。这与 pstack 要求在相同表面重跑复现、证明检查确实能失败的做法有明确的行为对应；两份材料之间的版本继承关系仍需单独证据。 [A26](<https://github.com/reactwg/react-compiler/discussions/7>)　[S16](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/bug-fix.md#L3-L15>)　[S23](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/create-formal-verification-skill/SKILL.md#L15-L39>)


### 一条原则的来历：她也向 agent 学

5 月 28 日她记录了一个可以追溯到单项功能的起因。向 StyleX 迁移一大批组件时，运行 /poteto-mode 的 agent 自己写出批量改写代码的 codemod，还替负责不同组件的子代理写了专用技能。Lauren 观察到这种做法后，把它抽象成 Build the Lever。第二天 #102 又测试，一次性任务是否也值得留下可重跑的小工具。这里能看到一条完整的演变线：先有实际行为，作者为它命名，再用对照试验修订触发范围。 [A36](<https://x.com/poteto/status/2059870196559700428>)　[A37](<https://api.fxtwitter.com/status/2059870196559700428>)　[102](<https://github.com/cursor/plugins/pull/102>)　[S45](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-build-the-lever/SKILL.md>)


### 信任怎样逐步扩大

她把两件容易混淆的事讲得很具体。工作坊的“信任曲线”讲人何时敢放手：先看着一个 agent 工作，等它能交回可重跑的证据，再让它独立完成任务，最后才考虑并行、无人值守或受权合并。AI Engineer 演讲的“倒置的信任金字塔”讲团队把时间花在哪里：架构能消除的错误在架构里消除，仍可能发生的错误交给类型、lint 和测试，对关键行为再用运行证据或形式验证核查，最窄的一层才放给人和 agent 阅读的规则、技能等文字，处理依然需要判断的决定。前一个是授权过程，后一个是如何把授权的依据建出来。 [A17](<https://www.youtube.com/watch?v=MN9dGgmLyso>)　[A20](<https://maven.com/p/e23d9c/how-cursor-turned-ai-agents-into-better-engineers>)　[A27](<https://ai.engineer/talks/O_zcc6Xl12g-all-code-is-slop-except-mine>)　[S20](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/correct/SKILL.md#L13-L28>)　[S26](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/autopilot-full.md#L3-L19>)


### 首发之前有哪些公开实验

在 Cursor 首次合入 pstack 之前，她的 GitHub 已有三个相关工程。noodle 探索如何用技能编排 agent，brainmaxxing 用 Markdown 记录跨会话经验，how 单独探索如何解释架构及何时引入其他角度。4 月 14 日她还公开分享了 Cursor 与 Slack 工单分流的 Gist，说明从团队沟通中产生可执行任务，在插件首发前已经有具体示例。原版 pstack 的运行依赖和命令，仍要以该插件自己的 manifest 与路由器为准。 [A28](<https://github.com/poteto/noodle>)　[A29](<https://github.com/poteto/brainmaxxing>)　[A30](<https://github.com/poteto/how>)　[A34](<https://gist.github.com/poteto/e9dec1044311ffed11506a6497970c60>)　[A35](<https://x.com/poteto/status/2043918249600135520>)　[S02](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/.cursor-plugin/plugin.json#L1-L11>)　[S03](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/SKILL.md#L13-L33>)


### 一个实际例子：怎样让下一个 agent 不再复制旧补丁

在 AI Engineer 演讲 06:56 一段，她解释 Cursor 里一些局部时序问题如何演变成全应用的卡顿。一次补丁用了定时器，旁边的注释解释这个特例为什么合理；后来的 agent 读到这些代码，把它当成仓库惯例继续复制。大量定时器被创建和销毁后，垃圾回收的代价落到了用户体验上。具体案例来自她的演讲，不能据此外推所有应用都该禁用定时器。 [A27](<https://ai.engineer/talks/O_zcc6Xl12g-all-code-is-slop-except-mine>)

演讲中的 Dune 框架把 Electron 的主进程和渲染进程分到明确目录，再用依赖图与 lint 拒绝不允许的导入。于是“这个模块能不能导入这里”只需在架构层解决一次，后来的人和 agent 各自遇到同一问题时都能得到一致反馈。这也解释了她为什么愿意花时间做工具、清理会被复制的旧例，并在十二月把类似的持续养护交给 Samwise。 [A27](<https://ai.engineer/talks/O_zcc6Xl12g-all-code-is-slop-except-mine>)　[A24](<https://x.com/poteto/status/2129302748898484386>)　[S04](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/SKILL.md#L31-L72>)　[S20](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/correct/SKILL.md#L13-L28>)


## 九项设计取舍


### C01 · 先让一个 agent 独立验收，再扩大并行度

- **问题与经验**　她在访谈中回忆，优化 Cursor 的 Agents 窗口时，火焰图和堆快照要靠她本人查看，再把观察转给模型。只要她还占着这个位置，更多 agent 就意味着更多人等她。她把操作产品和读取结果的能力交给 agent，才有条件同时委派更多工作。
- **机制**　项目本地的验证技能写明怎样启动、检查实例、驱动真实入口、收集证据和清理。功能地图把每个功能的入口、前置条件和可观察终态写在一起。生成器交付前要亲自照着运行，维护器也要重新跑一次。
- **界限与取舍**　公开 Atlas 仓库是虚构桌面应用的范本，刻意省略了 CLI 实现。可以借鉴目录和验收方式；要复制这个能力，仍须为自己的产品补上能工作的驱动。
- **证据**　[A03](<https://x.com/poteto/status/2094457600259842065>)　[A06](<https://mwolf.dev/library/live-poteto-creator-of-pstack-on-shipping-1-000-s-of-pr-s-a-month-at-spacex/live-poteto-creator-of-pstack-on-shipping-1-000-s-of-pr-s-a-month-at-spacex>)　[A11](<https://github.com/poteto/verification-skill-example>)　[S14](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/create-verification-skill/SKILL.md#L13-L40>)　[S15](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/maintain-verification-skill/SKILL.md#L25-L37>)


### C02 · 在写代码前，让错误的理解先暴露

- **问题与经验**　她在第二篇指南里描述了一种间接提问法。把原始讨论交给 agent，先听它用自己的话讲问题。这样能发现它抓错了重点，也减小了人把未验证的猜想悄悄写进需求的机会。
- **机制**　/how 从当前源码追行为，/why 回查引入及后续修改的提交和 PR。/recall 恢复相关旧会话；/teach 让人有机会质疑解释。/in-your-own-words 可以单独调用。碰到能实验裁决的分歧，就做小原型。
- **界限与取舍**　实现能说明系统今天如何运行，设计者当时的取舍需要历史记录。产品优先级、审美偏好和目标本身，仍由需求方决定。
- **证据**　[A04](<https://x.com/poteto/status/2097732320606507506>)　[A07](<https://www.youtube.com/watch?v=wyM8cSv85hk&t=1044s>)　[S08](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/how/SKILL.md#L9-L21>)　[S09](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/why/SKILL.md#L7-L9>)　[S31](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/recall/SKILL.md>)　[S35](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/in-your-own-words/SKILL.md>)


### C03 · 从调用者如何使用往回设计

- **问题与经验**　她说自己通过代码做规划。为 Dune 桌面框架写教程的经历，让她先面对开发者第一次使用 API 时会看到什么，再思考内部结构。早年的文章也提醒读者按项目的实际代价取舍。
- **机制**　/architect 在跨函数边界前梳理受影响的系统，草拟两种类型、签名或模块边界，检查每份状态归谁、调用者需要知道多少。争议大时进入 /arena。实现前优先删掉多余抽象；重复补丁失败时，验证这些补丁共同依赖的前提。
- **界限与取舍**　她在 2026 年文章里亲自把 README 驱动开发和规划相连。2017 年同题 Gist 则明确标为从 zsup 派生，不能据此把方法发明权归给她。
- **证据**　[A04](<https://x.com/poteto/status/2097732320606507506>)　[A12](<https://www.no.lol/2020-05-11-this-time-is-different/>)　[A15](<https://gist.github.com/poteto/47b2e58c6e82dc70e93f33b1a1b1514a>)　[S04](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/SKILL.md#L31-L72>)　[S10](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/architect/SKILL.md#L7-L11>)　[S39](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-attack-the-premise/SKILL.md>)　[99](<https://github.com/cursor/plugins/pull/99>)


### C04 · 给不同问题安排不同的并行方式

- **问题与经验**　多一个模型有时能带来不同方案，有时只会重复同一份错误。她早期强调多模型，十一月又解释，脱离运行结果或确定性检查的评审很容易把钱花在枝节上。两段经验解释了为什么要限定每个评审到底交什么。
- **机制**　/arena 让候选者独立完成同一题，主代理按预定标准选底稿、吸收具体优点后再验。/swarm 可分片或竞赛，先约定完成条件再汇总。/interrogate 的评审提交可以重跑的异常，主代理逐条复查，同一根因归并。
- **界限与取舍**　三人赞同同一假设仍可能一起错。同题竞争消耗更多资源；可独立分片的工作才适合按范围分派。共享可写状态需预先分离或明确所有者。
- **证据**　[A08](<https://x.com/poteto/status/2117437607940681849>)　[A31](<https://x.com/poteto/status/2117440753551204735>)　[A06](<https://mwolf.dev/library/live-poteto-creator-of-pstack-on-shipping-1-000-s-of-pr-s-a-month-at-spacex/live-poteto-creator-of-pstack-on-shipping-1-000-s-of-pr-s-a-month-at-spacex>)　[S11](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/arena/SKILL.md#L11-L48>)　[S12](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/swarm/SKILL.md#L18-L39>)　[S13](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/interrogate/SKILL.md#L9-L30>)　[S34](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/feature.md#L5-L19>)


### C05 · 让真实表现决定一项修改是否留下

- **问题与经验**　她在指南第一篇强调，从一个人可复核的用户动作开始。这样的动作既能产生修复前的失败，也能裁决修复后到底好了没有。性能工作还要知道数字究竟测到什么。
- **机制**　修 bug 时回到同一入口重跑相同触发条件。持续优化则冻结测量方法和真实负载，一次改一个因素，改前改后都测；报告性能收益需要改进超过噪声且行为检查仍通过；若实现变得更简单、指标持平且行为没有退步，也允许保留。对于测试难覆盖的并发顺序和状态约束，另有生成项目本地形式验证技能的入口。
- **界限与取舍**　形式化工具证明的是所写性质在给定模型和界限内成立。人的意图写错、模型漏掉一步、或基准少做了实际工作，绿色结果都回答不了原问题。
- **证据**　[A03](<https://x.com/poteto/status/2094457600259842065>)　[A09](<https://x.com/poteto/status/2118416074601545968>)　[S16](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/bug-fix.md#L3-L15>)　[S17](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/hillclimb.md#L3-L21>)　[S23](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/create-formal-verification-skill/SKILL.md#L15-L39>)　[S36](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/benchmark-checklist/SKILL.md>)


### C06 · 把可复核的决定留在会话之外

- **问题与经验**　她修 Cursor 虚拟列表问题时，多次在新聊天里重建相同上下文；她也希望能在离开期间让任务继续，回来能看懂哪次尝试值得信。
- **机制**　/recall 解决从哪儿续上，/show-me-your-work 解决当时据什么做决定。后者用只追加的 TSV 记时间、阶段、决定、理由、证据路径和结果，并把日志同本次会话核对。监控 PR 的部分还有真正读取提交和检查状态的脚本。
- **界限与取舍**　日志必须指向能打开的产物。记录过审这一动作，也应能说明评审者是否真的运行；项目早期实验就捕捉过模型生成无依据的“没有问题”报告。
- **证据**　[A04](<https://x.com/poteto/status/2097732320606507506>)　[S18](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/show-me-your-work/SKILL.md#L11-L75>)　[S27](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/scripts/watch-pr/policy.ts#L8-L51>)　[S31](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/recall/SKILL.md>)　[89](<https://github.com/cursor/plugins/pull/89>)


### C07 · 把反复纠正的事做成工程约束

- **问题与经验**　她把会话里一再纠正的错误当成改进环境的材料。目标是让下一位 agent 在第一次动手时就能走对，而人的判断集中在需要取舍的地方。
- **机制**　/reflect 从会话找出可长期复用的教训，并在批准后更新合适的本地技能。/correct 先考虑重构、类型、lint 或 CI，再考虑测试，最后才写提醒。/automate-me 根据使用者真实工作记录提炼自己的方法。
- **界限与取舍**　自动执行的检查也要能在错误样本上触发。难以机械判定的偏好适合保留成短规则；一次性的版本号、绕路经历和偶发错误不值得成为长期指令。
- **证据**　[A01](<https://www.linkedin.com/posts/laurenelizabethtan_cursor-pstack-the-skills-behind-9000-activity-7465439429042737152-OznD>)　[A10](<https://x.com/poteto/status/2128595523787431957>)　[S19](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/reflect/SKILL.md#L9-L17>)　[S20](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/correct/SKILL.md#L13-L28>)　[S32](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/automate-me/SKILL.md>)　[114](<https://github.com/cursor/plugins/pull/114>)


### C08 · 指令也得证明自己值得占用上下文

- **问题与经验**　她在十二月访谈谈到，模型能力提高后，一些既有指令可能会消失。维护技能库因此包括定期检验旧指令的价值。对她而言，这能同时减少 token 支出、降低流程复杂度，也能发现原有禁令正在伤害正确行为。
- **机制**　/no-prose 比较完整指令、仅领域指令、最小根指令三组。在相同任务上做独立重复，隐藏版本和模型身份，优先用确定性检查给成品打分，再看主观维度；检查会话是否真的读了分配的文件。
- **界限与取舍**　项目日志有正例也有负例。一条文字可能提高证据可重跑性，正确率却保持原样；同一道题甚至可能删掉整条规定更加好。新模型和新项目要重新测。
- **证据**　[A07](<https://www.youtube.com/watch?v=wyM8cSv85hk&t=1044s>)　[A10](<https://x.com/poteto/status/2128595523787431957>)　[S21](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/no-prose/SKILL.md#L19-L46>)　[S22](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/eval.md#L3-L25>)　[102](<https://github.com/cursor/plugins/pull/102>)　[419](<https://github.com/cursor/plugins/pull/419>)　[633](<https://github.com/cursor/plugins/pull/633>)　[1422](<https://github.com/cursor/plugins/pull/1422>)


### C09 · 委派越久，越要划清权限与交接点

- **问题与经验**　在她的内外循环描述里，内圈负责构建、运行、纠错；外圈从用户反馈、工单或沟通渠道取得新任务，再把结果带回来。Grok Bot、Cursor 云环境和 pstack 分别承担不同工作。
- **机制**　/poteto-mode 把主会话设为负责人。长任务留下分支、证据和仍待决策的项目。Babysit 区分查一次、跟评审、维护到可合并；Autopilot-full 另需队列授权和独立验收。Benny 是需另外配置的两套工单自动化模板。
- **界限与取舍**　“到可合并”与“获准合并”是两个状态。宿主权限、实际可用的模型和能否启动隔离环境决定哪些步骤能运行。仅安装插件无法复制她团队的整套工作环境。
- **证据**　[A05](<https://www.youtube.com/watch?v=y1-9yeYLJUo&t=1654s>)　[A06](<https://mwolf.dev/library/live-poteto-creator-of-pstack-on-shipping-1-000-s-of-pr-s-a-month-at-spacex/live-poteto-creator-of-pstack-on-shipping-1-000-s-of-pr-s-a-month-at-spacex>)　[S05](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/SKILL.md#L74-L100>)　[S25](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/babysit.md#L3-L10>)　[S26](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/autopilot-full.md#L3-L19>)　[S28](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/automations/benny/README.md#L1-L11>)　[S29](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/docs/harness/claude-code.md>)


## 任务如何走完

同样是“让更多 agent 工作”，比较备选方案、并行处理独立份额、让人相信一个有争议的结论，分别需要不同的输入与验收方式。下表可以当作阅读源码的入口。

| 任务 | 源码入口 | 要交还什么 | 证据 |
| --- | --- | --- | --- |
| 解释目前行为 | /how | 当前代码的调用路径、状态归属 | [S08](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/how/SKILL.md#L9-L21>) |
| 还原设计动机 | /why | 原始提交、PR 与后续修改；找不到原因时标明未知 | [S09](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/why/SKILL.md#L7-L9>) |
| 澄清目标／恢复上下文 | /in-your-own-words、/recall | 可被用户纠正的理解；有来源的当前状态 | [S35](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/in-your-own-words/SKILL.md>)　[S31](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/recall/SKILL.md>) |
| 发现实现分歧 | /architect → 必要时 /arena | 两个接口草图或同题独立成品；明确取舍；综合后验收 | [S10](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/architect/SKILL.md#L7-L11>)　[S11](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/arena/SKILL.md#L11-L48>) |
| 独立片区或多次测量 | /swarm | 切分范围、可检验的完成条件、每个分片的结果与缺口 | [S12](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/swarm/SKILL.md#L18-L39>) |
| 对已有改动找反例 | /interrogate | 给出意图、实际／期待输出和可重跑证据；如无发现则记录 | [S13](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/interrogate/SKILL.md#L9-L30>) |
| 复现与优化 | Bug fix／Hillclimb | 同入口失败→通过，或冻结基线、噪声区间、接受／回退记录 | [S16](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/bug-fix.md#L3-L15>)　[S17](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/hillclimb.md#L3-L21>) |
| 让项目自己能验收 | /create-verification-skill、/maintain-verification-skill | 能运行的驱动、功能地图、实测、可保留的证据 | [S14](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/create-verification-skill/SKILL.md#L13-L40>)　[S15](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/maintain-verification-skill/SKILL.md#L25-L37>) |
| 证明一种关键性质 | /create-formal-verification-skill | 明确性质、与代码的映射、边界和反例；在破坏性变体上能失败 | [S23](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/create-formal-verification-skill/SKILL.md#L15-L39>) |
| 长时间委派 | /show-me-your-work、Babysit、Autopilot | 有版本指针的证据和明确权限；按所选剧本结束 | [S18](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/show-me-your-work/SKILL.md#L11-L75>)　[S25](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/babysit.md#L3-L10>)　[S26](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/autopilot-full.md#L3-L19>) |
| 改进工作方法 | /reflect、/correct、/no-prose | 可持久的教训、可执行约束、文本消融报告 | [S19](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/reflect/SKILL.md#L9-L17>)　[S20](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/correct/SKILL.md#L13-L28>)　[S21](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/no-prose/SKILL.md#L19-L46>) |
| 无现成剧本 | /figure-it-out | 先写可证伪的完成条件、风险与阶段，再按实验推进 | [S24](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/figure-it-out/SKILL.md#L15-L50>) |


### 一次列表跳动，怎样从用户反馈走到可复查的修改

以下为按源码编排的说明例，借用官方 README 的滚动问题场景。实验结果取决于实际应用，下面没有假设某项修复已经成功。 [S16](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/bug-fix.md#L3-L15>)　[S33](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/docs/guide/06-verify-and-ship.md#L9-L49>)


### 先固定复现条件

例如用户反馈“滚动长列表时画面周期性跳动”。保存数据量、操作顺序和受影响的应用版本；录到跳动，并留下时间线和对应的运行 trace。若暂时无法复现，尝试构造触发条件、缩小范围或加运行监测；已走到工具能抵达的边界，才说明还缺什么。 [S16](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/bug-fix.md#L3-L15>)　[S33](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/docs/guide/06-verify-and-ship.md#L9-L49>)


### 在同一入口比较

根据 trace 区分渲染延迟和滚动位置恢复两种解释，运行能区分它们的最小实验。修改跨过函数边界时就用 /architect 比较接口方案，即使两个函数位于同一模块。一次手改只处理被证据支持的根因。 [S10](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/architect/SKILL.md#L7-L11>)　[S16](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/bug-fix.md#L3-L15>)　[S39](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-attack-the-premise/SKILL.md>)


### 验证并归还证据

用原始数据和同样动作重跑，检查跳动、刷新和边界列表，记录失败前和通过后的结果。若同时宣称“更快”，另外做样本量、缓存、错误数和负载一致的基准。给独立验证者相同版本与入口。 [S16](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/bug-fix.md#L3-L15>)　[S17](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/hillclimb.md#L3-L21>)　[S34](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/feature.md#L5-L19>)　[S36](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/benchmark-checklist/SKILL.md>)


### 决定哪些经验应留下

如果以后改动都可能重新引入跳动，补上能观察滚动位置的检查；如果问题在于同一状态有两个写入者，优先消除冲突的写入来源。把本次假设、失败尝试和证据留在决策日志，一次性参数留在这次实验里。 [S18](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/show-me-your-work/SKILL.md#L11-L75>)　[S19](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/reflect/SKILL.md#L9-L17>)　[S20](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/correct/SKILL.md#L13-L28>)


### 移到另一个项目，先检查这三件事

第一，项目能否从干净状态启动，且 agent 能驱动用户真正在用的入口。第二，是否能把任务、分支、运行实例和验收证据一一对应。第三，人工负责的决策与已授权的自动动作能否从记录中区分。项目越难构造真实负载或重现副作用，越应把“未验证”写进交付状态。多模型评审会增加运行和阅读产物的成本；可由脚本直接决定的结果，优先走脚本。 [S14](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/create-verification-skill/SKILL.md#L13-L40>)　[S22](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/eval.md#L3-L25>)　[S25](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/babysit.md#L3-L10>)　[S26](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/autopilot-full.md#L3-L19>)　[S37](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/setup-pstack/SKILL.md>)


## 哪些改动经受过对照

下列数字取自上游署名提案的公开实验说明。样本、对照、改善的维度各不相同。本次独立复核了源码与提案所述的改动，未用相同模型重跑作者的实验。

| 日期／提案 | 所测问题 | 提案报告的结果 | 读数边界 |
| --- | --- | --- | --- |
| [2026-05-27 · #89](<https://github.com/cursor/plugins/pull/89>) | 让独立评审真正发生 | 三轮各 3 个候选。由建议改为强制，再要求点名评审模型，实际调用分别为 1/3、2/3、1/3。 | 写得更强硬没有稳定提高遵循率，最后的改动让漏做更可见。 |
| [2026-05-29 · #102](<https://github.com/cursor/plugins/pull/102>) | 一次性任务是否也值得制作用于复核的小工具 | 18 次盲测，3 道题、3 种模型。某个一次性数据任务产出可重新运行工具的次数从 0/3 到 2/3，评审信心均值从 2.0 到 3.3，正确性无变化。 | 复核成本和任务正确性应分开度量；该小组样本不能外推。 |
| [2026-06-05 · #114](<https://github.com/cursor/plugins/pull/114>) | 新原则是否有增加价值 | 单独新增一条“让规定可强制执行”的原则，项目 A/B 评估未见额外行为收益。最终把有区分度的执行机制优先次序合入原有原则。 | 一次合理的变更可以是放弃新增技能。 |
| [2026-09-23 · #419](<https://github.com/cursor/plugins/pull/419>) | 删掉 19 项文字要求 | 在两个植入问题的 diff 上，两侧各 22 次评审；删除后检出 142/154，保留时 139/154。Opus 5.5 的无关发现每次评审多 0.83，其他两个模型未见同样变化。 | 同时跟踪漏报和噪声；命中率单项变好不能概括全部代价。 |
| [2026-10-15 · #633](<https://github.com/cursor/plugins/pull/633>) | 写原则背后的判断，能否修复过度概括 | 10 个留出案例 × 3 种模型 × 2 次重复 × 3 组＝180 次。计费方依赖的状态码契约测试，旧文保留 0/6，新文保留 6/6；在“旧规则禁掉正确行为”一类，旧／新／无原则分别 23/30、30/30、30/30。 | 新文本打败坏文本，不一定打败空白对照。评委只读 diff 和答复，还可能漏掉过程中实际做过的检查。 |
| [2026-11-16 · #1249](<https://github.com/cursor/plugins/pull/1249>) | 维护成本如何改变插件本身 | 把 /reflect 缩为单文件并取消子评审；/architect 只在大或有争议的设计上转 /arena；Orchestrate 剧本删除，大任务交给 /figure-it-out。 | 用旧访谈解读今天的版本时，需要逐条查差异。 |
| [2026-12-04 · #1422](<https://github.com/cursor/plugins/pull/1422>) | 怎样评价文本是否真的改善产物 | 新增 /no-prose，以配对基线、负对照、盲化顺序、运行记录和重复试验约束技能评估。PR 也报告文档及生成副本检查通过。 | 这里是评估协议和交付检查。每个使用者还要在自己的任务上测实际收益。 |


### 如何理解 10,000、2,500 与 11,000

发布帖正文说的是团队在上一周使用其技能约 10,000 次；同一 LinkedIn 页的旧链接预览写 9,000。九月自录演讲标题中的 2,500 是她对上月 PR 吞吐的自述。十一月 AI Engineer 演讲给了另一个月的口径：她个人约 3,000 个 PR，包含在团队约 11,000 个之中。她在十二月的 Latent Space 对谈再次谈到团队这组数字，不能算作一次独立观测。技能调用、PR、用户功能是三个计量单位，也都缺少一个可归因给 pstack 的对照组。 [A01](<https://www.linkedin.com/posts/laurenelizabethtan_cursor-pstack-the-skills-behind-9000-activity-7465439429042737152-OznD>)　[A19](<https://x.com/poteto/status/2102050467505430555>)　[A07](<https://www.youtube.com/watch?v=wyM8cSv85hk&t=1044s>)　[A27](<https://ai.engineer/talks/O_zcc6Xl12g-all-code-is-slop-except-mine>)

AI Engineer 主办方的演讲记录还把约 0.5% 称为回退 PR 占比。后来另开一个 PR 补修缺陷不会进入这个分子。要将这个数字理解为用户遇到错误的概率，缺少必要的数据。 [A27](<https://ai.engineer/talks/O_zcc6Xl12g-all-code-is-slop-except-mine>)

判断方法可否复制时，更有价值的问题是：原本会漏掉的回归有没有被抓住？验证能否在同一份代码上重跑？相同质量下人少花多少复核时间、系统多花多少 token？她在回复中也承认，一次聊天多做验证可能更慢，可是人能够同时监督其他项目。公开素材对前两问给出方法和少量局部实验，对最后一问没有通用的跨团队经济账。 [A32](<https://x.com/poteto/status/2120375285724123578>)　[102](<https://github.com/cursor/plugins/pull/102>)　[419](<https://github.com/cursor/plugins/pull/419>)　[633](<https://github.com/cursor/plugins/pull/633>)　[S22](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/eval.md#L3-L25>)


## 原作阅读顺序


### 《How I Use Cursor》与发布帖

为什么从工具切换谈到把个人工程经验变成可复用技能；工程团队的一周调用量属于采用情况。 [A02](<https://x.com/poteto/status/2058975157503570132>)　[A01](<https://www.linkedin.com/posts/laurenelizabethtan_cursor-pstack-the-skills-behind-9000-activity-7465439429042737152-OznD>)


### 《Loops You Can Trust》与指南第一篇

先获得可靠的运行反馈，再把循环延长。读到 Atlas 示例时可以对照仓库，留意哪些部件需要自己实现。 [A18](<https://x.com/poteto/status/2069824386283319343>)　[A03](<https://x.com/poteto/status/2094457600259842065>)　[A22](<https://threadnavigator.com/thread/2094457600259842065/>)　[A11](<https://github.com/poteto/verification-skill-example>)


### 指南第二篇

间接提问、先写使用者教程、从历史召回上下文、让可运行的原型裁决经验分歧。 [A04](<https://x.com/poteto/status/2097732320606507506>)　[A23](<https://threadnavigator.com/thread/2097732320606507506/>)


### Maven 工作坊与 38 分钟自录演讲

工作坊 08:35 起谈功能地图，20:04 起谈评估。后者是为 London 准备后自行发布的演讲，适合观察她如何解释扩大授权的过程。 [A20](<https://maven.com/p/e23d9c/how-cursor-turned-ai-agents-into-better-engineers>)　[A19](<https://x.com/poteto/status/2102050467505430555>)


### Matt Pocock、Peter Yang、YC 访谈

Matt 的 16 分钟段谈验证、33 分钟后谈内外循环、41 分钟段谈 Netflix 的管理经验。YC 27:34 起是她亲口解释与 gstack 的关系。多人访谈中的观点归具体说话人。 [A17](<https://www.youtube.com/watch?v=MN9dGgmLyso>)　[A06](<https://mwolf.dev/library/live-poteto-creator-of-pstack-on-shipping-1-000-s-of-pr-s-a-month-at-spacex/live-poteto-creator-of-pstack-on-shipping-1-000-s-of-pr-s-a-month-at-spacex>)　[A21](<https://www.youtube.com/watch?v=xZ5TEaleUdg>)　[A05](<https://www.youtube.com/watch?v=y1-9yeYLJUo&t=1654s>)　[A25](<https://ulisten.ai/channels/y-combinator/grok-bot-what-changes-when-you-can-build-ai-teammates_JpJUHOe8bDo/transcript>)


### 十一月评审帖、十二月访谈及 PR

对通用评审的怀疑、对规范与意图的区分，同 /reflect 的缩减和 /no-prose 的加入可以交叉核对。在 Latent Space 原片的 26:58 起听盲评，31:34 起听运行环境的责任。 [A08](<https://x.com/poteto/status/2117437607940681849>)　[A09](<https://x.com/poteto/status/2118416074601545968>)　[A07](<https://www.youtube.com/watch?v=wyM8cSv85hk&t=1044s>)　[1249](<https://github.com/cursor/plugins/pull/1249>)　[1422](<https://github.com/cursor/plugins/pull/1422>)


### 2020 年的管理文章与访谈、2025 年的编译器公告

早期一手资料解释她怎样看待设计权衡和团队效率。2025 年 React 公告是三人合著的工程实践，可信地说明技术背景。 [A12](<https://www.no.lol/2020-05-11-this-time-is-different/>)　[A13](<https://www.softwaresessions.com/episodes/senior-engineers-and-baby-managers/>)　[A14](<https://react.dev/blog/2025/10/07/react-compiler-1>)　[A16](<https://www.linkedin.com/pulse/what-dont-tell-you-growth-individual-contributor-lauren-tan>)


### 她公开发表的八篇 X 长文

下表按原帖的 UTC 发布顺序排列。两篇同样以 Coding is dead 开头的文章分别发表于一月与九月，题名和内容都不同。《指南》第二篇末尾预告了第三篇；截至核对日，本次能确认单独发表并取得正文的是前两篇。 [A23](<https://threadnavigator.com/thread/2097732320606507506/>)

| UTC 发布日 | 原作 | 与这项研究的关系 |
| --- | --- | --- |
| 2026-01-22 | [deepcoding](<https://x.com/poteto/status/2014257661035094246>) | 在动手前装入仓库背景、实现约束和指导，通过她的 Claude Code 插件把准备工作变成流程。 |
| 2026-01-23 | [Coding is Dead, Long Live Engineering](<https://x.com/poteto/status/2014823103239749881>) | 以 Factorio 比喻从亲手挖矿到设计生产系统；区分手写代码与工程判断。 |
| 2026-05-25 | [How I Use Cursor](<https://x.com/poteto/status/2058975157503570132>) | 从旁观单一 agent、手动传递性能数据到让它控制产品；公开 pstack，并描述 Benny 的问题复现与验证。 |
| 2026-06-24 | [Loops You Can Trust](<https://x.com/poteto/status/2069824386283319343>) | 生成提速后，慢环节移到验证；开发者持续为 agent 配置控制能力、观察信号和停止条件。 |
| 2026-08-31 | [The Complete Guide to pstack Pt. 1](<https://x.com/poteto/status/2094457600259842065>) | 把验证视为需长期维护的基础设施；用小 CLI 控制产品，让 feature map 告诉 agent 如何走到目标界面。 |
| 2026-09-09 | [The Complete Guide to pstack Pt. 2](<https://x.com/poteto/status/2097732320606507506>) | 规划从源码调研、现成实现、原型与可运行方案开始，在证据充分后再定设计。 |
| 2026-09-25 | [Coding is dead, long live Coding](<https://x.com/poteto/status/2103571281014861957>) | 从个人爱好谈起，解释为何手写过程的改变可以与工程创造力并存；不要与一月标题相近的另一篇文章合并。 |
| 2026-11-18 | [Automate Anything with Grok Bot](<https://x.com/poteto/status/2123159537016533493>) | 先描述目标、反馈、常用工具和隐含判断，要求 bot 复述并验收，再决定何时自动触发。 |


## 收录范围与缺口


### 研究截止

2026-12-06（新加坡）。源码基准为 2026-12-04 合入的 0.15.51；社交帖按原始 UTC 日期，作者站照页面日期。相同时刻跨时区可能相差一天。


### 本人近期分享

近期语料表共 300 个来源入口，含 288 个不同 X 原帖／回复（其中 8 篇长文），以及 12 个 LinkedIn／课程／节目入口；同一作品可跨渠道出现。检索对象包括 @poteto 及历史名 @potetotes、@sugarpirate_、@sugarpirate。


### 可逐项枚举的作者目录

no.lol 写作 33/33、演讲 16/16、Speaker Deck 17/17、DockYard 作者页 11/11。一个演讲可能同时拥有讲稿、场次页和录播；资料条数不代表独立观点数。


### GitHub 提案与评论

cursor/plugins 内 @poteto 的 PR 查询分页返回 191 条，按范围保留 186 条，其中 176 条合入、10 条关闭未合入，95 条带有 agent 草拟正文标记。另外找到 62 条本人评论／评审回复（53 条行内回复与 9 条一般评论）。Git 第一父链中触及 pstack/ 的提交为 179 条；一个提交与一条提案所计对象不同。


### 账户级可检索记录

GitHub 公开仓库 85 个和 Gist 230 条，仅按账户收录元数据。Bluesky 的 no.lol 账户逐页读到 146 条公开发帖／回复（2023-04-23 至 2025-07-21），其时间范围早于 pstack 公开首发。


### 仍可能漏掉的来源

X 和 LinkedIn 的全部历史回复、曾公开后删除的文章、旧短链、未公开材料、部分旧会议音视频，以及只有目录线索的节目，都无法核成全网全集。未取得原文的材料保留访问状态；为避免错误归因，本报告不从它们提炼具体观点。


### 公开时间线补查

公开原帖与回复时间线合并去重得到 1784 个可定位的状态入口，日期为 2014-10-05 至 2026-12-05（UTC），其中 744 条来自 2026 年。与专题语料合并后共有 1829 个不同 X 状态链接。时间线与已写中文提要的专题原帖重合 243 个，其余 1541 个另列。推断日期取自状态 ID，主题为索引标签。原帖时间线触及 2014 年后连续八页只重复置顶内容；近期回复分页也出现反复，历史回复另靠专题搜索补齐。额外入口只承担回查作用，不能用账号发帖证明每句话由本人亲笔。


### 重复与归因

附录共 2872 行，按主 URL 精确去重为 2811 个入口。清单含源码、元数据、镜像线索和交叉引用，不能把这个总数当作 Lauren 创作的独立作品数。PR 实验按项目自报处理；没有原始日志的实验未作独立复现。


### 检索和校验办法

沿着作者官网、讲者自列目录、历史账号、主办方和节目页向外找原始材料；对旧 Medium 与个人站、活动与录播、X 与 LinkedIn 同文分别保留入口。近期还交叉检查 X Articles 列表、中文整理的 99 个混合入口、ThoughtfulBits 的 41 个不同状态链接及公开时间线，再从可读原帖或其公开结构化副本核对作者、时间和正文。二手索引只用于发现材料。视频按可得的原片元数据、主办方章节及逐字记录核实；没有逐秒校听全部录像。

GitHub 用作者和仓库构造分页查询，再与关键词检索、主线目录提交记录交叉匹配。只搜标题和正文会漏掉 #89、#131、#151。全库关键词命中还包括其他插件和社区贡献。首发说明的时间、项目曾经试过的变化、当前正式发布的行为，分别回到对应 PR、提交及固定目录核查。

十二月访谈片段可直接与节目方公开字幕的 30:11–30:19 核对。她想象当未来模型默认就能做到时可以删掉这些技能，这是条件性预判。0.15.51 仍在分发。 [A07](<https://www.youtube.com/watch?v=wyM8cSv85hk&t=1044s>)　[A33](<https://rss.beehiiv.com/podcasts/transcriptions/01a23f49-35b8-7e4b-966e-e7154afe9eb1.vtt>)　[META](<https://github.com/cursor/plugins/commit/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb>)

作者自列的 YouTube 片单标示 19 个视频，可识别 18 个上传物；余下一项身份未知。个人博客、讲稿、旧 Gist 与公开仓库可按目录复查。在 pstack 目录的主线记录里，另有 #484、#486 与 #536 三个他人账号发起的合入提案；署名清单按账号划界。X 时间线、历史回复、Threads 和 LinkedIn 没有取得可核对的完整清单。站点抓取可见性会变化。

[项目全部署名 PR](<https://github.com/cursor/plugins/pulls?q=is%3Apr+author%3Apoteto>)　[固定源码树](<https://github.com/cursor/plugins/tree/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack>)　[个人站写作](<https://www.no.lol/>)　[个人站演讲](<https://www.no.lol/speaking/>)　[Speaker Deck](<https://speakerdeck.com/poteto>)　[DockYard](<https://dockyard.com/blog/authors/lauren-tan>)　[自列讲者目录](<https://gist.github.com/poteto/8e109b10ac0997b8c5749f5cce4dcf1b>)　[自列视频片单](<https://www.youtube.com/playlist?list=PLan19OJ97cWgibOzz2dI1O9k0BgWoZ31H>)　[X 文章入口](<https://x.com/poteto/articles>)　[X 研究线索目录](<https://ythx-101.github.io/lauren-tan-ai/>)　[ThoughtfulBits 引用索引](<https://thoughtfulbits.ai/how-to-be-like-poteto>)　[公开 repo API](<https://api.github.com/users/poteto/repos?per_page=100>)　[公开 Gist API](<https://api.github.com/users/poteto/gists?per_page=100>)　[Bluesky 账号](<https://bsky.app/profile/no.lol>)　[Bluesky 记录集](<https://shimeji.us-east.host.bsky.network/xrpc/com.atproto.repo.listRecords?repo=did%3Aplc%3Aydl4ahzh2bqmcxkf5ahtxn5q&collection=app.bsky.feed.post&limit=100>)


## 可检索资料目录

按渠道保留原始入口，附来源身份、日期和中文索引。对于同一主题，可先读原作，再用 PR 找改动动机，用固定源码核实现行做法。


### 八篇 X 署名长文（8）

按原帖 UTC 日期，保留文章入口和可读副本。

| 记录 ID | 日期 | 来源与核对状态 | 条目／原始入口 | 提要 |
| --- | --- | --- | --- | --- |
| X2014257661035094246 | 2026-01-22 | X 长文 · 转接口核对署名、UTC 时间与文章正文 | [deepcoding](<https://x.com/poteto/status/2014257661035094246>) · [读取副本](<https://api.fxtwitter.com/status/2014257661035094246>) · [文章入口](<https://x.com/i/article/2014236287847575552>) | 在动手前装入仓库背景、实现约束和指导，通过她的 Claude Code 插件把准备工作变成流程。 |
| X2014823103239749881 | 2026-01-23 | X 长文 · 转接口核对署名、UTC 时间与文章正文 | [Coding is Dead, Long Live Engineering](<https://x.com/poteto/status/2014823103239749881>) · [读取副本](<https://api.fxtwitter.com/status/2014823103239749881>) · [文章入口](<https://x.com/i/article/2014803131457273859>) | 以 Factorio 比喻从亲手挖矿到设计生产系统，区分手写代码与工程判断。 |
| X2058975157503570132 | 2026-05-25 | X 长文 · 转接口核对署名、UTC 时间与文章正文 | [How I Use Cursor](<https://x.com/poteto/status/2058975157503570132>) · [读取副本](<https://api.fxtwitter.com/status/2058975157503570132>) · [文章入口](<https://x.com/i/article/2057201109002059776>) | 从旁观单一 agent、手动传递性能数据到让它控制产品，公开 pstack，并描述 Benny 的问题复现与验证。 |
| X2069824386283319343 | 2026-06-24 | X 长文 · 转接口核对署名、UTC 时间与文章正文 | [Loops You Can Trust](<https://x.com/poteto/status/2069824386283319343>) · [读取副本](<https://api.fxtwitter.com/status/2069824386283319343>) · [文章入口](<https://x.com/i/article/2066965659259686912>) | 生成提速后，慢环节移到验证，开发者持续为 agent 配置控制能力、观察信号和停止条件。 |
| X2094457600259842065 | 2026-08-31 | X 长文 · 转接口核对署名、UTC 时间与文章正文 | [The Complete Guide to pstack Pt. 1](<https://x.com/poteto/status/2094457600259842065>) · [读取副本](<https://api.fxtwitter.com/status/2094457600259842065>) · [文章入口](<https://x.com/i/article/2094151284949688320>) | 把验证视为需长期维护的基础设施，用小 CLI 控制产品，让 feature map 告诉 agent 如何走到目标界面。 |
| X2097732320606507506 | 2026-09-09 | X 长文 · 转接口核对署名、UTC 时间与文章正文 | [The Complete Guide to pstack Pt. 2](<https://x.com/poteto/status/2097732320606507506>) · [读取副本](<https://api.fxtwitter.com/status/2097732320606507506>) · [文章入口](<https://x.com/i/article/2094940651607715840>) | 规划从源码调研、现成实现、原型与可运行方案开始，在证据充分后再定设计。 |
| X2103571281014861957 | 2026-09-25 | X 长文 · 转接口核对署名、UTC 时间与文章正文 | [Coding is dead, long live Coding](<https://x.com/poteto/status/2103571281014861957>) · [读取副本](<https://api.fxtwitter.com/status/2103571281014861957>) · [文章入口](<https://x.com/i/article/2103566873501835264>) | 从个人爱好谈起，解释为何手写过程的改变可以与工程创造力并存，不要与一月标题相近的另一篇文章合并。 |
| X2123159537016533493 | 2026-11-18 | X 长文 · 转接口核对署名、UTC 时间与文章正文 | [Automate Anything with Grok Bot](<https://x.com/poteto/status/2123159537016533493>) · [读取副本](<https://api.fxtwitter.com/status/2123159537016533493>) · [文章入口](<https://x.com/i/article/2122921713864171520>) | 先描述目标、反馈、常用工具和隐含判断，要求 bot 复述并验收，再决定何时自动触发。 |


### 近期演讲、采访与 LinkedIn（12）

含跨平台刊发、宣传帖和多人访谈。

| 记录 ID | 日期 | 来源与核对状态 | 条目／原始入口 | 提要 |
| --- | --- | --- | --- | --- |
| I2AA9A46 | 2026-04-07 | LinkedIn 帖 · 作者原帖 | [从 Meta 到 Cursor](<https://www.linkedin.com/posts/laurenelizabethtan_i-left-meta-3-weeks-ago-after-6-fulfilling-activity-7447312270633725952-AFhF>) | 回顾六年 React 相关工作，并宣布加入 Cursor，属于经历背景。 |
| I2E5C3E9 | 2026-05-27 | LinkedIn 帖 · 作者原帖及 datePublished | [公开 pstack 与团队使用量](<https://www.linkedin.com/posts/laurenelizabethtan_cursor-pstack-the-skills-behind-9000-activity-7465439429042737152-OznD>) | 发布 pstack，称上周团队约一万次技能使用，评论链接 5 月 25 日长文。与工作质量或独立任务计数有别。 |
| I8580F99 | 2026-08-12 | 工作坊 · 主办页与录像章节 | [How Cursor Turned AI Agents Into Better Engineers](<https://maven.com/p/e23d9c/how-cursor-turned-ai-agents-into-better-engineers>) | 08:35 验证能力与功能地图，16:20 从观察到的失误建技能，20:04 用评测维护技能，41:00 Dune 的硬约束。 |
| I9D98DE1 | 2026-08-19 | LinkedIn 帖 · 作者原帖及 datePublished | [Cloud Agents and Cursor Harness Improvements](<https://www.linkedin.com/posts/laurenelizabethtan_cloud-agents-and-cursor-harness-improvements-activity-7495972438262853632-bLQ5>) | 与同日 X 分享内容相近。内部称 lauren-mode，Grok Bot 从外部收集信息，云 agents 执行、验证与交付。 |
| I4F3AC15 | 2026-09-15 | 联合直播 · 主办方公布阵容与分日日程；回放索引 https://grok.com/galaxy | [Grok Bot Galaxy: Livestream](<https://luma.com/3ifrgttw>) | 9 月 15–17 日与 Matt Palmer、Roshan Sadanani 公开合作，尝试三天用 Grok Bot 构建产品。现场还有其他人讲授的分场，不能把每场归给 Lauren。 |
| I6196CCE | 2026-09-27 | 联合访谈 · 主办页公开章节，部分文字付费；公开视频 xZ5TEaleUdg | [We Built Grok Bot. Here Are Our 14 Best Bots](<https://creatoreconomy.so/p/grok-bot-team-14-best-bots-peng-zheng-lauren-tan>) | 与 Peng Zheng 对谈。14:16 验证、25:22 实际合并、38:59 如何逐步扩大委派。设计 bot 案例应归 Peng。 |
| I9CB35DF | 2026-10-02 | 访谈 · 主办方视频；作者同日 X 贴交叉确认 | [LIVE: Poteto (creator of pstack) on shipping 1,000's of PR's a month at SpaceX](<https://www.youtube.com/watch?v=MN9dGgmLyso>) | Matt Pocock 对谈。回顾 noodle、手动传 trace、动态抽查及其适用的领域。日期按作者发出同日分享的 UTC 日期。 |
| ID9F1AAE | 2026-11-11 | 会议报告 · 主办方录像、章节与转录；11 月 14 日发布录像 | [All Code Is Slop (Except Mine)](<https://ai.engineer/talks/O_zcc6Xl12g-all-code-is-slop-except-mine>) | 09:40 左右运行时验证、10:50 形式验证、13:32 团队吞吐。单列个人自报约 3,000 和团队约 11,000，两者都没有独立归因对照。 |
| I6ABCA5C | 2026-11-14 | 联合访谈 · 主办方；原视频 y1-9yeYLJUo 和公开转录可互校 | [The Rise Of AI Coworkers](<https://www.ycombinator.com/library/n0-the-rise-of-ai-coworkers>) | 与 Roman Ugarte 共同出席。谈 gstack、各工程师自选工具、模拟用户验证、对抗评审过拟合与保留产品判断。 |
| IE8673EE | 2026-11-19 | 现场采访短片 · 发布者 Ray Fernando 的视频说明与发言摘要 | [Lauren Tan on pstack at AI Engineer](<https://www.youtube.com/watch?v=r5GdlT226hE>) | 会议走廊中解释状态图如何让人读懂代码。视频中另一位发言人 Alex Volkov 的使用评价要单独归属。 |
| IB458856 | 2026-11-20 | LinkedIn 长文 · 作者署名全文 | [Automate Anything with Grok Bot](<https://www.linkedin.com/pulse/automate-anything-grok-bot-lauren-tan-ypvrc>) | 11 月 18 日 X 同题文章的 LinkedIn 版本，单列渠道。 |
| IDF6F05A | 2026-12-03 | 联合访谈 · 主办页标 12 月 3 日；Lauren 于 4 日发布链接 | [Deep Dive on Grok Bot 1.0](<https://latent.space/p/deep_dive_on_grok_bot_1_0_lauren_tan_matt_palmer_spacexsi/>) | 与 Matt Palmer 同台。17:24 复述意图，26:58 跨模型盲评，31:34 模型能力与运行环境分工。主持人、Matt 的经历各有归属。 |


### X 公开帖与回复（280）

原帖编号区分讨论串中的不同回复。同一作者自述的转载与宣传不构成独立验证。

| 记录 ID | 日期 | 来源与核对状态 | 条目／原始入口 | 提要 |
| --- | --- | --- | --- | --- |
| X1896315606271725791 | 2025-03-02 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [一次调试面试留下的印象](<https://x.com/poteto/status/1896315606271725791>) · [读取副本](<https://api.fxtwitter.com/status/1896315606271725791>) | 回忆从一个真实 Preact 问题展开的面试，以实际调试能力为评价对象。 |
| X1949894511263453609 | 2025-07-28 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [PromptScripting 的示例](<https://x.com/poteto/status/1949894511263453609>) · [读取副本](<https://api.fxtwitter.com/status/1949894511263453609>) | 她曾用类似函数调用的表达演示如何减少指令歧义，属于前期试探。 |
| X1984403065571848511 | 2025-10-31 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [谁来决定什么可以交付](<https://x.com/poteto/status/1984403065571848511>) · [读取副本](<https://api.fxtwitter.com/status/1984403065571848511>) | 早在 2025 年，她已把资深工程师的职责说成给团队造护栏、培养判断、对交付质量负责。 |
| X2023244082303447256 | 2026-02-16 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [不同模型的分工](<https://x.com/poteto/status/2023244082303447256>) · [读取副本](<https://api.fxtwitter.com/status/2023244082303447256>) | 她当时偏好让 Claude 管理、Codex 编码，这是早期选择。 |
| X2024877908196827393 | 2026-02-20 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [跨会话提炼人的干预](<https://x.com/poteto/status/2024877908196827393>) · [读取副本](<https://api.fxtwitter.com/status/2024877908196827393>) | 二月公开总结把多轮纠偏整理成后续能执行的原则。 |
| X2025303062307635643 | 2026-02-21 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [二月对持续对抗评审的立场](<https://x.com/poteto/status/2025303062307635643>) · [读取副本](<https://api.fxtwitter.com/status/2025303062307635643>) | 比十一月反思更早，当时公开赞成持续交叉评审。 |
| X2025644769737924697 | 2026-02-22 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [按问题选择语言](<https://x.com/poteto/status/2025644769737924697>) · [读取副本](<https://api.fxtwitter.com/status/2025644769737924697>) | 在 agent 协助下，语法熟悉程度让位于语言与问题的匹配度。 |
| X2026029854832136206 | 2026-02-23 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [对固定 skill 版本的看法](<https://x.com/poteto/status/2026029854832136206>) · [读取副本](<https://api.fxtwitter.com/status/2026029854832136206>) | 主张技能需要随行为和工作底座演变，这解释了为何持续做评测与修订。 |
| X2026689237526229276 | 2026-02-25 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [工程工作的边界改变](<https://x.com/poteto/status/2026689237526229276>) · [读取副本](<https://api.fxtwitter.com/status/2026689237526229276>) | 她认为新工具拓宽可做任务的范围，单项任务提速只说明其中一部分。 |
| X2027119983722221676 | 2026-02-26 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [模型把改单行配置扩大为全局重构](<https://x.com/poteto/status/2027119983722221676>) · [读取副本](<https://api.fxtwitter.com/status/2027119983722221676>) | 给出偏离任务范围的失败实例，说明为什么应核对初衷及改动边界。 |
| X2027157494158827974 | 2026-02-26 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [从干预中提取工程原则](<https://x.com/poteto/status/2027157494158827974>) · [读取副本](<https://api.fxtwitter.com/status/2027157494158827974>) | 用个人仓库和历史会话举例说明从经验中获取原则。 |
| X2027278274037207191 | 2026-02-27 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [公开 brainmaxxing](<https://x.com/poteto/status/2027278274037207191>) · [读取副本](<https://api.fxtwitter.com/status/2027278274037207191>) | 从更大项目中抽出持续记忆和技能改进的一组工具，想法早于 pstack。 |
| X2027470154486190342 | 2026-02-27 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [为持久化原则新增计划、检查](<https://x.com/poteto/status/2027470154486190342>) · [读取副本](<https://api.fxtwitter.com/status/2027470154486190342>) | 将原则用于计划和复评，展示早期记忆实验的功能。 |
| X2027489010550247465 | 2026-02-27 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [noodle 中的反思流程](<https://x.com/poteto/status/2027489010550247465>) · [读取副本](<https://api.fxtwitter.com/status/2027489010550247465>) | 纠正之后运行 reflect，从会话抽取重复经验，再写回原则。 |
| X2027832563923034161 | 2026-02-28 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [调度也能委派](<https://x.com/poteto/status/2027832563923034161>) · [读取副本](<https://api.fxtwitter.com/status/2027832563923034161>) | 提出让负责调度的 agent 替代人逐个安排任务，是后来协调者角色的动机之一。 |
| X2028553148303032757 | 2026-03-02 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [对调试模型差异的早期观察](<https://x.com/poteto/status/2028553148303032757>) · [读取副本](<https://api.fxtwitter.com/status/2028553148303032757>) | 当时认为 Codex 的修错与技能调用更稳定，属于个人经验。 |
| X2028608916129767582 | 2026-03-02 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [公开 noodle](<https://x.com/poteto/status/2028608916129767582>) · [读取副本](<https://api.fxtwitter.com/status/2028608916129767582>) | 介绍能自行运行技能的开源试验，是 pstack 之前的工作。 |
| X2028645625525596349 | 2026-03-03 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [早期常用的对抗评审](<https://x.com/poteto/status/2028645625525596349>) · [读取副本](<https://api.fxtwitter.com/status/2028645625525596349>) | 她在三月公开推荐 noodle 中的技能，为校验十一月转向提供时间线。 |
| X2028663223055204464 | 2026-03-03 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [跨模型与额度](<https://x.com/poteto/status/2028663223055204464>) · [读取副本](<https://api.fxtwitter.com/status/2028663223055204464>) | 她也曾因 Claude 的周用量而使用另一模型评审，模型选择同时受资源限制。 |
| X2028693723593552037 | 2026-03-03 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [早期交叉评审](<https://x.com/poteto/status/2028693723593552037>) · [读取副本](<https://api.fxtwitter.com/status/2028693723593552037>) | 她报告 Codex 能找出 Claude 遗漏的问题，且评审受同一组工程原则约束。 |
| X2028924706305524131 | 2026-03-03 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [noodle 已提出把教训写进结构](<https://x.com/poteto/status/2028924706305524131>) · [读取副本](<https://api.fxtwitter.com/status/2028924706305524131>) | 三月原帖明确说光让 agent 记住规则并不可靠，这是 pstack 原则的直接前身。 |
| X2028925357404168565 | 2026-03-03 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [公开计划与历史任务](<https://x.com/poteto/status/2028925357404168565>) · [读取副本](<https://api.fxtwitter.com/status/2028925357404168565>) | 她说明把计划、积压和完成情况保存在项目中，方便检验原则如何执行。 |
| X2028961906900549768 | 2026-03-03 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [noodle 如何启动循环](<https://x.com/poteto/status/2028961906900549768>) · [读取副本](<https://api.fxtwitter.com/status/2028961906900549768>) | 回顾用提示启动系统和从既有会话学习的方法。 |
| X2036536104468488654 | 2026-03-24 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [作者宣布加入 Cursor](<https://x.com/poteto/status/2036536104468488654>) · [读取副本](<https://api.fxtwitter.com/status/2036536104468488654>) | 核对个人职业与插件产生时期。 |
| X2036566437385609409 | 2026-03-24 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [征集 trace 与 dump](<https://x.com/poteto/status/2036566437385609409>) · [读取副本](<https://api.fxtwitter.com/status/2036566437385609409>) | 她主动向用户要性能材料，说明以后让 agent 自己采集这些信号要解决什么。 |
| X2039771083583508852 | 2026-04-02 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [加入 Cursor 后的实际任务](<https://x.com/poteto/status/2039771083583508852>) · [读取副本](<https://api.fxtwitter.com/status/2039771083583508852>) | 自述第二天开始处理客户端性能问题，是后来验证工具产生的背景。 |
| X2040567406058479878 | 2026-04-04 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [同题多模型并行](<https://x.com/poteto/status/2040567406058479878>) · [读取副本](<https://api.fxtwitter.com/status/2040567406058479878>) | 以一次出行期间的工作举例说明给三个模型相同任务，成为后期 arena 的历史参照。 |
| X2042312165835915504 | 2026-04-09 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [交付 PR 同时附上录像](<https://x.com/poteto/status/2042312165835915504>) · [读取副本](<https://api.fxtwitter.com/status/2042312165835915504>) | 说明她为何把可目检的真实产物与云端执行放在一起。 |
| X2043430515861340519 | 2026-04-12 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [实现更容易后工程判断更重要](<https://x.com/poteto/status/2043430515861340519>) · [读取副本](<https://api.fxtwitter.com/status/2043430515861340519>) | 作者在 pstack 发布前表述的立场。 |
| X2043432825446338837 | 2026-04-12 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [征求 brainmaxxing 在更大仓库的反馈](<https://x.com/poteto/status/2043432825446338837>) · [读取副本](<https://api.fxtwitter.com/status/2043432825446338837>) | 询问实际使用者经验，没有把自己的小项目扩展为所有仓库适用的结论。 |
| X2043918249600135520 | 2026-04-14 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [Cursor 与 Slack 的问题分流 Gist](<https://x.com/poteto/status/2043918249600135520>) · [读取副本](<https://api.fxtwitter.com/status/2043918249600135520>) | 由她公开的具体自动化配方，可同后来的 Benny 时间线互证。 |
| X2044142264298156289 | 2026-04-14 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [独立公开 /how](<https://x.com/poteto/status/2044142264298156289>) · [读取副本](<https://api.fxtwitter.com/status/2044142264298156289>) | 在 pstack 正式发布前就开放了用于理解架构的技能，人和 agent 都可借其获得背景。 |
| X2044487818609889742 | 2026-04-15 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [交互式可视化辅助判断](<https://x.com/poteto/status/2044487818609889742>) · [读取副本](<https://api.fxtwitter.com/status/2044487818609889742>) | 举 canvas 作为理解和操作复杂信息的手段，属于外围实践。 |
| X2044824938633466228 | 2026-04-16 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [/how 中的多模型分工](<https://x.com/poteto/status/2044824938633466228>) · [读取副本](<https://api.fxtwitter.com/status/2044824938633466228>) | 举自己的技能为例，说明她按探索和综合等任务类型指定模型。 |
| X2044827627010326605 | 2026-04-16 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [对 agent 用法演变的评论](<https://x.com/poteto/status/2044827627010326605>) · [读取副本](<https://api.fxtwitter.com/status/2044827627010326605>) | 分享她认为能表达自己使用方式变化的讨论，应区分转引与本人补充。 |
| X2046633916585611655 | 2026-04-21 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [开源账户的费用经历](<https://x.com/poteto/status/2046633916585611655>) · [读取副本](<https://api.fxtwitter.com/status/2046633916585611655>) | 关于 Claude OSS 计费的个人经历，作为使用背景留档。 |
| X2047002643747504501 | 2026-04-22 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [保留会话背景再委派到云端](<https://x.com/poteto/status/2047002643747504501>) · [读取副本](<https://api.fxtwitter.com/status/2047002643747504501>) | 减少把同一背景手工解释给每个执行者的成本。 |
| X2047767152145654005 | 2026-04-24 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [子任务应能指定不同模型](<https://x.com/poteto/status/2047767152145654005>) · [读取副本](<https://api.fxtwitter.com/status/2047767152145654005>) | 明确提出不同环节可有不同偏好，用作多模型设计的起源证据。 |
| X2048092593087721736 | 2026-04-25 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [先信任单个 agent 再扩大并行](<https://x.com/poteto/status/2048092593087721736>) · [读取副本](<https://api.fxtwitter.com/status/2048092593087721736>) | 想并行派工，需先知道一个 agent 能否独立完成经验证的工作。 |
| X2049203366673400213 | 2026-04-28 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [在 /multitask 中选择工作模型](<https://x.com/poteto/status/2049203366673400213>) · [读取副本](<https://api.fxtwitter.com/status/2049203366673400213>) | 记录插件发布前就存在的模型分工偏好。 |
| X2049558929949278713 | 2026-04-29 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [云环境提供独立机器](<https://x.com/poteto/status/2049558929949278713>) · [读取副本](<https://api.fxtwitter.com/status/2049558929949278713>) | 发布前讨论工具、模型与可操作计算机是 agent 实际完成工作的条件。 |
| X2051749708826321060 | 2026-05-05 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [让 agent 自己处理 CI](<https://x.com/poteto/status/2051749708826321060>) · [读取副本](<https://api.fxtwitter.com/status/2051749708826321060>) | 用一句简短的比喻说明修一次故障与赋予长期反馈能力的差别。 |
| X2052436584931451009 | 2026-05-07 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [按工作类型匹配前沿模型](<https://x.com/poteto/status/2052436584931451009>) · [读取副本](<https://api.fxtwitter.com/status/2052436584931451009>) | 从自己写的技能谈选择：写作与评测、代码实现可使用不同角色。 |
| X2053014462718988560 | 2026-05-09 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [自动化组装后的成本疑问](<https://x.com/poteto/status/2053014462718988560>) · [读取副本](<https://api.fxtwitter.com/status/2053014462718988560>) | 她在流水线刚打通时把 token 投入是否值得保留为待验证问题。 |
| X2054428503299514677 | 2026-05-13 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [真实应用驱动与诊断](<https://x.com/poteto/status/2054428503299514677>) · [读取副本](<https://api.fxtwitter.com/status/2054428503299514677>) | 在公开 pstack 之前已强调为调试模式提供 CDP 或类似控制接口。 |
| X2054657980705185933 | 2026-05-13 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [agent 改变重写工作的取舍吗](<https://x.com/poteto/status/2054657980705185933>) · [读取副本](<https://api.fxtwitter.com/status/2054657980705185933>) | 公开征集已改变的工程常识，举重写为例，保留讨论语气。 |
| X2054657981888024912 | 2026-05-13 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [语言迁移的工程投入如何估计](<https://x.com/poteto/status/2054657981888024912>) · [读取副本](<https://api.fxtwitter.com/status/2054657981888024912>) | 以 Bun 和 React Compiler 的移植为例补充上一条问题。 |
| X2056865079543681329 | 2026-05-19 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [在不同规模真实仓库检验编译器](<https://x.com/poteto/status/2056865079543681329>) · [读取副本](<https://api.fxtwitter.com/status/2056865079543681329>) | 以 React Compiler 的 Rust 移植说明大仓库测试及真实环境验证。 |
| X2059046010966684134 | 2026-05-25 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [多模型的 token 成本](<https://x.com/poteto/status/2059046010966684134>) · [读取副本](<https://api.fxtwitter.com/status/2059046010966684134>) | 多用前沿模型会显著增加花费，成本敏感的人应先权衡。 |
| X2059793670359204225 | 2026-05-28 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [多模型当时解决什么问题](<https://x.com/poteto/status/2059793670359204225>) · [读取副本](<https://api.fxtwitter.com/status/2059793670359204225>) | 较强的主模型管理工作，其他模型执行与复核，可以按优势和预算组合。 |
| X2059870196559700428 | 2026-05-28 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [原则来自一次大重构](<https://x.com/poteto/status/2059870196559700428>) · [读取副本](<https://api.fxtwitter.com/status/2059870196559700428>) | 迁移 StyleX 组件时，agent 为自己和下属写了 codemod 和专用技能。她把这一可复用行为写成 Build the Lever 原则。 |
| X2062641880240964068 | 2026-06-04 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [并行与个人吞吐](<https://x.com/poteto/status/2062641880240964068>) · [读取副本](<https://api.fxtwitter.com/status/2062641880240964068>) | 她把产量变化归于自己对验证和 agent 的信任，是个人观察。 |
| X2063187547564745039 | 2026-06-06 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [首次开放模型选择的历史节点](<https://x.com/poteto/status/2063187547564745039>) · [读取副本](<https://api.fxtwitter.com/status/2063187547564745039>) | 作者在 v0.8.0 介绍 /setup-pstack，可以按实际条件选择路由。 |
| X2063815573361111470 | 2026-06-08 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [低信任的循环怎样浪费 token](<https://x.com/poteto/status/2063815573361111470>) · [读取副本](<https://api.fxtwitter.com/status/2063815573361111470>) | 强调先建立质量判断与验证能力，再让任务反复执行。 |
| X2063816859817013555 | 2026-06-08 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [pstack 与平台 /loop](<https://x.com/poteto/status/2063816859817013555>) · [读取副本](<https://api.fxtwitter.com/status/2063816859817013555>) | 说明二者可以搭配，执行循环与 pstack 本身的职责有别。 |
| X2064378717955400077 | 2026-06-09 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [重新看 noodle 原型](<https://x.com/poteto/status/2064378717955400077>) · [读取副本](<https://api.fxtwitter.com/status/2064378717955400077>) | 离职后的小项目尝试把反复执行的环做得可控，作者直接反思当时的构想。 |
| X2064527293096280269 | 2026-06-10 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [用模型协助维护两种语言实现](<https://x.com/poteto/status/2064527293096280269>) · [读取副本](<https://api.fxtwitter.com/status/2064527293096280269>) | 公开说正在查阅编译器的问题与 PR，尝试同时维护 TS 与 Rust。 |
| X2064787762998546538 | 2026-06-10 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [验证时间与 token 的交换](<https://x.com/poteto/status/2064787762998546538>) · [读取副本](<https://api.fxtwitter.com/status/2064787762998546538>) | 消耗更多推理资源，可以节省人类手动使用与检查产品的时间。 |
| X2065261102888575028 | 2026-06-12 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [从裸环境观察错误](<https://x.com/poteto/status/2065261102888575028>) · [读取副本](<https://api.fxtwitter.com/status/2065261102888575028>) | 先试真实工作，再把反复出现的失误转成技能，若能用结构或 lint 直接阻止则优先。 |
| X2071993461578813477 | 2026-06-30 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [Benny 怎样得到候选工单](<https://x.com/poteto/status/2071993461578813477>) · [读取副本](<https://api.fxtwitter.com/status/2071993461578813477>) | 公开说明自动汇集用户反馈，送去分流、尝试修复，补足教程之外的实践轨迹。 |
| X2074969878277333216 | 2026-07-08 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [模型槽位的版本变动](<https://x.com/poteto/status/2074969878277333216>) · [读取副本](<https://api.fxtwitter.com/status/2074969878277333216>) | 公开 PR 说明某次模型路由更换，这类默认值会随供应与模型变化。 |
| X2075310768984326552 | 2026-07-09 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [arena 的多模型投入](<https://x.com/poteto/status/2075310768984326552>) · [读取副本](<https://api.fxtwitter.com/status/2075310768984326552>) | 明确多种前沿模型同时尝试有资源代价，通常用于值得比较的工作。 |
| X2077644468615106995 | 2026-07-16 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [职业转变与重新获得乐趣](<https://x.com/poteto/status/2077644468615106995>) · [读取副本](<https://api.fxtwitter.com/status/2077644468615106995>) | 介绍离开 Meta 的思考，用于解释工程习惯演变的个人背景。 |
| X2077874001637151159 | 2026-07-16 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [从建议变成可以观察的原型](<https://x.com/poteto/status/2077874001637151159>) · [读取副本](<https://api.fxtwitter.com/status/2077874001637151159>) | 先做出 PR 或可运行的原型，降低围绕抽象可能性来回讨论的成本。 |
| X2078527882499150286 | 2026-07-18 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [Organic architecture](<https://x.com/poteto/status/2078527882499150286>) · [读取副本](<https://api.fxtwitter.com/status/2078527882499150286>) | 已有的结构、类型和编译器约束在上下文最少时仍然有效。 |
| X2078647907524411609 | 2026-07-19 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [让执行过程留证据](<https://x.com/poteto/status/2078647907524411609>) · [读取副本](<https://api.fxtwitter.com/status/2078647907524411609>) | 推荐 show-me-your-work，用于自治时提供关键行动和决策的可审阅记录。 |
| X2082555523958976848 | 2026-07-29 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [云端并行的个人体验](<https://x.com/poteto/status/2082555523958976848>) · [读取副本](<https://api.fxtwitter.com/status/2082555523958976848>) | 以自己采用 Cursor 与云端执行后的 PR 数为观察，附对数量局限的说明。 |
| X2082556871358251345 | 2026-07-29 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [模型的速度和单价改变试错策略](<https://x.com/poteto/status/2082556871358251345>) · [读取副本](<https://api.fxtwitter.com/status/2082556871358251345>) | 低成本快速模型使并行探索更容易纳入日常开发。 |
| X2082874054483255805 | 2026-07-30 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [生成与维护验证技能](<https://x.com/poteto/status/2082874054483255805>) · [读取副本](<https://api.fxtwitter.com/status/2082874054483255805>) | 按项目生成真实产品的驱动及导航清单，再安排维护，避免界面和文档脱节。 |
| X2084151518169895147 | 2026-08-03 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [/no-comments 与 Comment Sicko](<https://x.com/poteto/status/2084151518169895147>) · [读取副本](<https://api.fxtwitter.com/status/2084151518169895147>) | 介绍清理无用注释的技能和专用检查者，体现她对冗余说明的取舍。 |
| X2084841831393788356 | 2026-08-05 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [Factorio 对其管理方法的影响](<https://x.com/poteto/status/2084841831393788356>) · [读取副本](<https://api.fxtwitter.com/status/2084841831393788356>) | 她用这款自动化游戏解释工程兴趣与如何组织 agents，属于个人比喻。 |
| X2084844251100438890 | 2026-08-05 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [本地协调者与云执行者](<https://x.com/poteto/status/2084844251100438890>) · [读取副本](<https://api.fxtwitter.com/status/2084844251100438890>) | 本地协调 agent 负责确认其他 agents 遵守剧本，任务在独立云端环境执行。 |
| X2085873757017751805 | 2026-08-07 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [两天 221 个 PR](<https://x.com/poteto/status/2085873757017751805>) · [读取副本](<https://api.fxtwitter.com/status/2085873757017751805>) | 个人短周期自报，未给统一任务复杂度或质量对照。 |
| X2085885450468909083 | 2026-08-08 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [评审发现问题之后](<https://x.com/poteto/status/2085885450468909083>) · [读取副本](<https://api.fxtwitter.com/status/2085885450468909083>) | 当时采用 Bugbot、agent 评审，修复实际发现后允许 agent 合并。 |
| X2086258720779215290 | 2026-08-09 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [Maven 工作坊通知](<https://x.com/poteto/status/2086258720779215290>) · [读取副本](<https://api.fxtwitter.com/status/2086258720779215290>) | 公开邀请读者参加 Colin Matthews 主持的工作坊，是同一活动的早期通知。 |
| X2087227636590465030 | 2026-08-11 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [Grok Bot 发布](<https://x.com/poteto/status/2087227636590465030>) · [读取副本](<https://api.fxtwitter.com/status/2087227636590465030>) | 介绍独立计算机、个人助理和编程 bot 等用途，属于平台背景。 |
| X2087244771849089270 | 2026-08-11 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [Dune 与合并后的检查](<https://x.com/poteto/status/2087244771849089270>) · [读取副本](<https://api.fxtwitter.com/status/2087244771849089270>) | 她称所用框架使 agent 自行合并成为可能，随后抽查落到主线的代码。 |
| X2087311081433964965 | 2026-08-11 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [个人 PR 进度估计](<https://x.com/poteto/status/2087311081433964965>) · [读取副本](<https://api.fxtwitter.com/status/2087311081433964965>) | 当时谈的是当月进度与预测，不能记成最终结果。 |
| X2087316343859351974 | 2026-08-11 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [Maven 课程预告](<https://x.com/poteto/status/2087316343859351974>) · [读取副本](<https://api.fxtwitter.com/status/2087316343859351974>) | 预告 8 月工作坊，与正式课程是同一活动。 |
| X2087977008253071816 | 2026-08-13 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [云环境与工作树](<https://x.com/poteto/status/2087977008253071816>) · [读取副本](<https://api.fxtwitter.com/status/2087977008253071816>) | 云端隔离计算环境让她同时运行多个任务，减少本地机器切换。 |
| X2087988284001837362 | 2026-08-13 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [由 Grok Bot 发起云代理](<https://x.com/poteto/status/2087988284001837362>) · [读取副本](<https://api.fxtwitter.com/status/2087988284001837362>) | 讨论外围负责接收请求、云中执行，不应把这一平台能力归为技能文本本身。 |
| X2088171552961642686 | 2026-08-14 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [朋友反馈的评审个案](<https://x.com/poteto/status/2088171552961642686>) · [读取副本](<https://api.fxtwitter.com/status/2088171552961642686>) | 转述熟人称评审发现了一个潜在缺陷。个案未经独立验证，不能推断通用命中率。 |
| X2088361407666659653 | 2026-08-14 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [线性 PR 栈](<https://x.com/poteto/status/2088361407666659653>) · [读取副本](<https://api.fxtwitter.com/status/2088361407666659653>) | 向读者推荐 autopilot stack 剧本，针对可审阅的一串关联 PR。 |
| X2089067865098113024 | 2026-08-16 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [纠正如何固化](<https://x.com/poteto/status/2089067865098113024>) · [读取副本](<https://api.fxtwitter.com/status/2089067865098113024>) | 反复给人或 agent 纠偏时，依次考虑架构与数据、lint/CI、技能、人工评审。 |
| X2089166694719922483 | 2026-08-17 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [代码库本身能记忆](<https://x.com/poteto/status/2089166694719922483>) · [读取副本](<https://api.fxtwitter.com/status/2089166694719922483>) | 持续存在的类型、范例与边界能把上一次决策带进下一次会话。 |
| X2089227731305464150 | 2026-08-17 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [Solid 到 React 的迁移](<https://x.com/poteto/status/2089227731305464150>) · [读取副本](<https://api.fxtwitter.com/status/2089227731305464150>) | 说明团队内迁移进度与保留的运行时选择，是比较系统约束的具体语境。 |
| X2089592031043879011 | 2026-08-18 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [细粒度状态与性能](<https://x.com/poteto/status/2089592031043879011>) · [读取副本](<https://api.fxtwitter.com/status/2089592031043879011>) | 谈 Cursor 内部 Solid store 与 React 的组合，属于性能设计背景。 |
| X2089918081762238973 | 2026-08-19 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [把编程者的三种美德用于 bot](<https://x.com/poteto/status/2089918081762238973>) · [读取副本](<https://api.fxtwitter.com/status/2089918081762238973>) | 解释减少重复劳动、做出原型及为结果负责的取向。 |
| X2090141955695198633 | 2026-08-19 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [云 agent 的内外环](<https://x.com/poteto/status/2090141955695198633>) · [读取副本](<https://api.fxtwitter.com/status/2090141955695198633>) | 她报告上月约一千个 PR，讲述 Grok Bot 收集线索、pstack 自治执行的分工。 |
| X2090147276434112518 | 2026-08-19 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [人工抽查与系统纠偏](<https://x.com/poteto/status/2090147276434112518>) · [读取副本](<https://api.fxtwitter.com/status/2090147276434112518>) | 读合并后的代码，发现重复模式则改环境和约束，把工程师时间留给系统改进。 |
| X2090166484219953463 | 2026-08-19 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [她当时为何偏向云端执行](<https://x.com/poteto/status/2090166484219953463>) · [读取副本](<https://api.fxtwitter.com/status/2090166484219953463>) | 提倡从本地工作树迁到云 agent，与更早使用隔离工作树的历程同读。 |
| X2090181049754206370 | 2026-08-19 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [环境与评审记录](<https://x.com/poteto/status/2090181049754206370>) · [读取副本](<https://api.fxtwitter.com/status/2090181049754206370>) | 先靠代码和 lint 守住一致性，必要时让 agent 复查当前变更。 |
| X2090521338452844807 | 2026-08-20 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [发布节奏与一线反馈](<https://x.com/poteto/status/2090521338452844807>) · [读取副本](<https://api.fxtwitter.com/status/2090521338452844807>) | 讨论团队关注作品交到用户手中，作为维护外环的文化背景。 |
| X2090546476464451907 | 2026-08-20 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [代码库需要持续照看](<https://x.com/poteto/status/2090546476464451907>) · [读取副本](<https://api.fxtwitter.com/status/2090546476464451907>) | 跟踪持续流入的 PR，把发现的重复问题变为不会再生的规则。 |
| X2090560211698458703 | 2026-08-20 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [推荐外部 TypeScript lint 规则](<https://x.com/poteto/status/2090560211698458703>) · [读取副本](<https://api.fxtwitter.com/status/2090560211698458703>) | 把读者指向 dmmulroy/anti-slop，规则作者为另一位开发者。 |
| X2090821979851173957 | 2026-08-21 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [Cursor Compile 原定场次](<https://x.com/poteto/status/2090821979851173957>) · [读取副本](<https://api.fxtwitter.com/status/2090821979851173957>) | 伦敦、阿姆斯特丹为原计划，她后来说明因与全球直播冲突改为自行发布演讲。 |
| X2091229896907595821 | 2026-08-22 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [编码技能的定义](<https://x.com/poteto/status/2091229896907595821>) · [读取副本](<https://api.fxtwitter.com/status/2091229896907595821>) | 把键入实现同解决问题、做取舍与验证交付区分，解释为何仍重视工程训练。 |
| X2091368467060662497 | 2026-08-23 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [定时例行任务的费用](<https://x.com/poteto/status/2091368467060662497>) · [读取副本](<https://api.fxtwitter.com/status/2091368467060662497>) | 过密轮询浪费资源，应让触发器频率与真正的需求相符。 |
| X2091760248570994715 | 2026-08-24 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [按角色与成本配置模型](<https://x.com/poteto/status/2091760248570994715>) · [读取副本](<https://api.fxtwitter.com/status/2091760248570994715>) | 在 setup 中给协调者分配强模型，把规则清楚的编码工作交给便宜模型。 |
| X2091768756687258052 | 2026-08-24 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [社区经历与职业成长](<https://x.com/poteto/status/2091768756687258052>) · [读取副本](<https://api.fxtwitter.com/status/2091768756687258052>) | 回忆首次 EmberConf 的邀约及平台上的职业联系，为公开分享的背景。 |
| X2091936535751110759 | 2026-08-24 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [为何选可组合的技能](<https://x.com/poteto/status/2091936535751110759>) · [读取副本](<https://api.fxtwitter.com/status/2091936535751110759>) | 按任务加载的技能可组合，常驻说明会持续占用窗口，她认为前者更灵活。 |
| X2092284842952249540 | 2026-08-25 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [在大量执行中控制成本](<https://x.com/poteto/status/2092284842952249540>) · [读取副本](<https://api.fxtwitter.com/status/2092284842952249540>) | 她解释当时选用较便宜的模型配置来支持高用量。 |
| X2092310250464714828 | 2026-08-25 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [当月个人使用进度](<https://x.com/poteto/status/2092310250464714828>) · [读取副本](<https://api.fxtwitter.com/status/2092310250464714828>) | 个人排行榜进度，只能用于还原叙事。 |
| X2092714420296433935 | 2026-08-26 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [性能维护也属于产出](<https://x.com/poteto/status/2092714420296433935>) · [读取副本](<https://api.fxtwitter.com/status/2092714420296433935>) | 她描述自己希望优先改善桌面和移动端使用流畅度。 |
| X2092884264581013952 | 2026-08-27 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [个人 token 消耗自报](<https://x.com/poteto/status/2092884264581013952>) · [读取副本](<https://api.fxtwitter.com/status/2092884264581013952>) | 解释时间单位及自己的估计，不可推广为插件用量。 |
| X2093023531642863686 | 2026-08-27 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [让 bot 的过程可视](<https://x.com/poteto/status/2093023531642863686>) · [读取副本](<https://api.fxtwitter.com/status/2093023531642863686>) | 分享可看见各 bot 状态的项目，对应随后发布的 botvillage 提示。 |
| X2093023533123400135 | 2026-08-27 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [生成交互式 bot 界面的技能](<https://x.com/poteto/status/2093023533123400135>) · [读取副本](<https://api.fxtwitter.com/status/2093023533123400135>) | 介绍 /Make Bot UI 在那个版本的用途，不能据此推定当今包的持有情况。 |
| X2093023536558555531 | 2026-08-27 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [让工作中的 bot 可视化](<https://x.com/poteto/status/2093023536558555531>) · [读取副本](<https://api.fxtwitter.com/status/2093023536558555531>) | 发布 botvillage 构想：通过可视化识别各 bot 当前在做什么。 |
| X2093036427047227703 | 2026-08-27 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [向职业早期工程师开放提问](<https://x.com/poteto/status/2093036427047227703>) · [读取副本](<https://api.fxtwitter.com/status/2093036427047227703>) | 作者开放问答，作为工程成长讨论的一处可追溯入口。 |
| X2093052299979739618 | 2026-08-27 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [如何解释产量](<https://x.com/poteto/status/2093052299979739618>) · [读取副本](<https://api.fxtwitter.com/status/2093052299979739618>) | 她认为输出量与质量合看能反映系统投资，单一计数缺少归因能力。 |
| X2093108757299638301 | 2026-08-27 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [读代码的方式改变](<https://x.com/poteto/status/2093108757299638301>) · [读取副本](<https://api.fxtwitter.com/status/2093108757299638301>) | 她会读代码，并用 agent 巡检提交，寻找会传播的坏习惯，再设置约束。 |
| X2093151162333880463 | 2026-08-28 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [限制注释针对的失败模式](<https://x.com/poteto/status/2093151162333880463>) · [读取副本](<https://api.fxtwitter.com/status/2093151162333880463>) | agent 倾向用注释解释绕过根因的补丁，下一个 agent 又会复制。 |
| X2093182292915298366 | 2026-08-28 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [从零技能开始做对照测试](<https://x.com/poteto/status/2093182292915298366>) · [读取副本](<https://api.fxtwitter.com/status/2093182292915298366>) | 先看没有技能时的真实表现，再选择性引入并评估它是否改善任务结果。 |
| X2093242112255103391 | 2026-08-28 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [让 bot 帮忙配置 bot](<https://x.com/poteto/status/2093242112255103391>) · [读取副本](<https://api.fxtwitter.com/status/2093242112255103391>) | 举例可以让一个 bot 创建其他 bot，此处不可推导出固定人员规模。 |
| X2093392701005946931 | 2026-08-28 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [Dr Eggbot 最初版本](<https://x.com/poteto/status/2093392701005946931>) · [读取副本](<https://api.fxtwitter.com/status/2093392701005946931>) | 让工具为使用者创建专职 bots，编码类使用 pstack，其他类型继承相似的任务明确与验证要求。 |
| X2093414407196012990 | 2026-08-28 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [先创建项目自己的验证能力](<https://x.com/poteto/status/2093414407196012990>) · [读取副本](<https://api.fxtwitter.com/status/2093414407196012990>) | 推荐使用生成器，让 agent 能运行、观察用户真正使用的应用。 |
| X2093414966326096310 | 2026-08-28 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [模型组合可配置](<https://x.com/poteto/status/2093414966326096310>) · [读取副本](<https://api.fxtwitter.com/status/2093414966326096310>) | 指向 setup 技能，强调运行组合应随人的使用条件调整。 |
| X2093520466032136644 | 2026-08-29 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [向读者分享另一工作模板](<https://x.com/poteto/status/2093520466032136644>) · [读取副本](<https://api.fxtwitter.com/status/2093520466032136644>) | 简短回复直接分享 bot 链接，第三方模板目录收录为 loom，正文未解释算法。 |
| X2093535543028269215 | 2026-08-29 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [关于自动触发的历史选择](<https://x.com/poteto/status/2093535543028269215>) · [读取副本](<https://api.fxtwitter.com/status/2093535543028269215>) | 她说当时为技能设置 disable-model-invocation，须用当前源码核对今日行为。 |
| X2093624029504745541 | 2026-08-29 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [团队的批准边界](<https://x.com/poteto/status/2093624029504745541>) · [读取副本](<https://api.fxtwitter.com/status/2093624029504745541>) | 提及 agent review、Bugbot 以及有些领域仍要人为签核，团队情境不能外推。 |
| X2093625075119632399 | 2026-08-29 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [在自有设备上运行云 agent](<https://x.com/poteto/status/2093625075119632399>) · [读取副本](<https://api.fxtwitter.com/status/2093625075119632399>) | 讨论用已有机器作为工作环境，说明隔离执行与资源部署可分开考虑。 |
| X2094229449126629468 | 2026-08-31 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [项目环境与吞吐](<https://x.com/poteto/status/2094229449126629468>) · [读取副本](<https://api.fxtwitter.com/status/2094229449126629468>) | 将个人生产规模归于预先设计过的环境，属于个人归因。 |
| X2094603112900432054 | 2026-09-01 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [一个协调者委派多个执行者](<https://x.com/poteto/status/2094603112900432054>) · [读取副本](<https://api.fxtwitter.com/status/2094603112900432054>) | 她惯常让 bot 创建云 agents，管理 agent 自己不承担全部工作。 |
| X2094883369188499937 | 2026-09-01 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [Tinkabot](<https://x.com/poteto/status/2094883369188499937>) · [读取副本](<https://api.fxtwitter.com/status/2094883369188499937>) | 发布帮助制作 Grok Bot 插件的 bot，读 API 后组织 MCP 或技能，属于外围工具。 |
| X2094967827019243547 | 2026-09-02 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [Dr Eggbot 的日常巡检](<https://x.com/poteto/status/2094967827019243547>) · [读取副本](<https://api.fxtwitter.com/status/2094967827019243547>) | 讨论例行任务是否闲置或代价高，以及从会话中寻找纠偏、误解等信号。 |
| X2094998865229607159 | 2026-09-02 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [用 eval 改进技能](<https://x.com/poteto/status/2094998865229607159>) · [读取副本](<https://api.fxtwitter.com/status/2094998865229607159>) | 向 Peter Yang 推荐按更改目标评测 skill，并可迭代优化。 |
| X2095581519566049357 | 2026-09-03 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [按需添加规则](<https://x.com/poteto/status/2095581519566049357>) · [读取副本](<https://api.fxtwitter.com/status/2095581519566049357>) | 她解释默认规则的取舍受到上下文和 token 预算影响。 |
| X2095958774716760487 | 2026-09-04 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [Dr Eggbot 的健康检查](<https://x.com/poteto/status/2095958774716760487>) · [读取副本](<https://api.fxtwitter.com/status/2095958774716760487>) | 为多个 bot 定期检查运行状况，减少长期自动化积累的问题。 |
| X2096089814672314420 | 2026-09-05 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [将应用内反馈转给 bot](<https://x.com/poteto/status/2096089814672314420>) · [读取副本](<https://api.fxtwitter.com/status/2096089814672314420>) | 把一线问题直接送入调查流程的实例。 |
| X2096786161981366338 | 2026-09-07 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [给出改进前后的桌面性能](<https://x.com/poteto/status/2096786161981366338>) · [读取副本](<https://api.fxtwitter.com/status/2096786161981366338>) | 说明提前启动、恢复等用户可感知的量化指标，比单报 PR 数更接近结果。 |
| X2096802412350894302 | 2026-09-07 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [当时的规划与编码模型组合](<https://x.com/poteto/status/2096802412350894302>) · [读取副本](<https://api.fxtwitter.com/status/2096802412350894302>) | 限定在这批改进，交代规划和执行由不同模型承担。 |
| X2097380152703615396 | 2026-09-08 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [0.15.0 的 token 取舍](<https://x.com/poteto/status/2097380152703615396>) · [读取副本](<https://api.fxtwitter.com/status/2097380152703615396>) | 发布时报告因加载组合不同可节省约 3–11%，另纳入检验前提与测试行为的原则。 |
| X2097380402000486878 | 2026-09-08 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [当时的自动更新渠道](<https://x.com/poteto/status/2097380402000486878>) · [读取副本](<https://api.fxtwitter.com/status/2097380402000486878>) | 说明 Cursor、Grok Bot 用户的更新方式，是历史发布信息。 |
| X2097580035930751417 | 2026-09-09 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [用语言说清想做什么](<https://x.com/poteto/status/2097580035930751417>) · [读取副本](<https://api.fxtwitter.com/status/2097580035930751417>) | 在工程意图与实现分工的背景下讨论表达能力。 |
| X2098165460714057863 | 2026-09-10 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [Cursor Projects 与 pstack](<https://x.com/poteto/status/2098165460714057863>) · [读取副本](<https://api.fxtwitter.com/status/2098165460714057863>) | 项目环境用来保存背景与委派工作，牵涉平台能力。 |
| X2098180318612300142 | 2026-09-10 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [她用 Projects 组织工作的方式](<https://x.com/poteto/status/2098180318612300142>) · [读取副本](<https://api.fxtwitter.com/status/2098180318612300142>) | 用项目来管理相关会话和协调者，属于平台条件。 |
| X2098186080839475568 | 2026-09-10 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [用 Projects 保存工作上下文](<https://x.com/poteto/status/2098186080839475568>) · [读取副本](<https://api.fxtwitter.com/status/2098186080839475568>) | 将散在不同会话的相关工作集中，由协调 agent 利用先前执行者留下的资料。 |
| X2098224482372800668 | 2026-09-11 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [项目间的合并策略有区别](<https://x.com/poteto/status/2098224482372800668>) · [读取副本](<https://api.fxtwitter.com/status/2098224482372800668>) | 她在部分项目允许 agent 合并，再进行主线复查，没有声称全项目通用。 |
| X2098634643323142286 | 2026-09-12 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [pstack 公开答疑入口](<https://x.com/poteto/status/2098634643323142286>) · [读取副本](<https://api.fxtwitter.com/status/2098634643323142286>) | 作者征集具体问题，应连看她在这段时间的答复。 |
| X2098637947021205856 | 2026-09-12 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [只挑解决自己问题的技能](<https://x.com/poteto/status/2098637947021205856>) · [读取副本](<https://api.fxtwitter.com/status/2098637947021205856>) | 给新手的路径是从无技能观察失误，也可以只试 pstack 的部分技能。 |
| X2098641104480678281 | 2026-09-12 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [用 Eval 剧本评估技能](<https://x.com/poteto/status/2098641104480678281>) · [读取副本](<https://api.fxtwitter.com/status/2098641104480678281>) | 读者问如何改进 pstack，她指向技能作用的评测方法。 |
| X2098649778158797128 | 2026-09-12 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [工具偏好和亲身使用](<https://x.com/poteto/status/2098649778158797128>) · [读取副本](<https://api.fxtwitter.com/status/2098649778158797128>) | 说明 pstack 匹配作者习惯，她没有据此评判没用过的框架。 |
| X2098815981787414978 | 2026-09-12 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [三人三天联合直播预告](<https://x.com/poteto/status/2098815981787414978>) · [读取副本](<https://api.fxtwitter.com/status/2098815981787414978>) | 解释为何改为发布为 Cursor Compile 准备的录播，Grok Bot Galaxy 是共同做产品的另一场活动。 |
| X2098822005168763279 | 2026-09-12 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [错误上线的代价](<https://x.com/poteto/status/2098822005168763279>) · [读取副本](<https://api.fxtwitter.com/status/2098822005168763279>) | 认为验证的计算成本应同线上失误付出的费用一起衡量。 |
| X2099871914655424894 | 2026-09-15 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [Grok Bot Galaxy 开播提醒](<https://x.com/poteto/status/2099871914655424894>) · [读取副本](<https://api.fxtwitter.com/status/2099871914655424894>) | 分享主办方报名页，与三天直播归为同一活动。 |
| X2100663630111084913 | 2026-09-17 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [把实际玩家反馈接回执行环](<https://x.com/poteto/status/2100663630111084913>) · [读取副本](<https://api.fxtwitter.com/status/2100663630111084913>) | 接受原型存在问题，并让 bot 持续处理游戏内反馈、错误及界面改进。 |
| X2101384547543978195 | 2026-09-19 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [强类型优于软约定的动机](<https://x.com/poteto/status/2101384547543978195>) · [读取副本](<https://api.fxtwitter.com/status/2101384547543978195>) | 以 Bend 为例，讨论弱类型与 lint 在某些约束上的局限，这是对验证技术的兴趣。 |
| X2101749467951296526 | 2026-09-20 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [直播产品交给 bot 持续维护](<https://x.com/poteto/status/2101749467951296526>) · [读取副本](<https://api.fxtwitter.com/status/2101749467951296526>) | 联合直播结束后继续从产品运行中取得反馈，举例内容改版。 |
| X2102050467505430555 | 2026-09-21 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [How I shipped 2,500 PRs last month to production](<https://x.com/poteto/status/2102050467505430555>) · [读取副本](<https://api.fxtwitter.com/status/2102050467505430555>) | 原拟在 Cursor Compile London 讲述，改为自行公开的视频，题注用 2,500，口述约 2,000，不宜作精确度量。 |
| X2102201638824157449 | 2026-09-22 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [个人工作流的评审](<https://x.com/poteto/status/2102201638824157449>) · [读取副本](<https://api.fxtwitter.com/status/2102201638824157449>) | 称当时她自己这些 PR 由 agent 合并，这是个人流程，不能解释为整个团队统一规则。 |
| X2102504221648339170 | 2026-09-22 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [性能优化怎样向用户汇报](<https://x.com/poteto/status/2102504221648339170>) · [读取副本](<https://api.fxtwitter.com/status/2102504221648339170>) | 分享特定版桌面客户端几十项修复的前后值，指标与测试条件需分别核对。 |
| X2102835770784694385 | 2026-09-23 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [Grok Bot Galaxy 复盘](<https://x.com/poteto/status/2102835770784694385>) · [读取副本](<https://api.fxtwitter.com/status/2102835770784694385>) | 回顾用 bot 搭建游戏工作室，链接活动回放、首个游戏与公开指南。 |
| X2103252563999232092 | 2026-09-24 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [多个独立 Projects 并行的例子](<https://x.com/poteto/status/2103252563999232092>) · [读取副本](<https://api.fxtwitter.com/status/2103252563999232092>) | 作者自述同时推进性能、技术债、研究、反馈与游戏等十余个项目。 |
| X2104260894004039831 | 2026-09-27 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [Peter Yang 节目的作者入口](<https://x.com/poteto/status/2104260894004039831>) · [读取副本](<https://api.fxtwitter.com/status/2104260894004039831>) | 她发布与 Peter Yang 的对谈信息，与 9 月 27 日主办方节目合并理解。 |
| X2104664283808428165 | 2026-09-28 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [多人 bot 的上下文与职责](<https://x.com/poteto/status/2104664283808428165>) · [读取副本](<https://api.fxtwitter.com/status/2104664283808428165>) | 介绍团队 bot 可使用项目共享的插件、技能及相关上下文。 |
| X2104714676978479423 | 2026-09-28 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [个人资源使用里程碑](<https://x.com/poteto/status/2104714676978479423>) · [读取副本](<https://api.fxtwitter.com/status/2104714676978479423>) | 展示个人高用量里程碑，作为投入量背景。 |
| X2104744961904394699 | 2026-09-29 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [先让 agent 复述](<https://x.com/poteto/status/2104744961904394699>) · [读取副本](<https://api.fxtwitter.com/status/2104744961904394699>) | 开始较长的工作前，让 agent 用自己的话解释目标和要求，尽早暴露误解。 |
| X2105336247548006760 | 2026-09-30 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [从倦怠到重新投入](<https://x.com/poteto/status/2105336247548006760>) · [读取副本](<https://api.fxtwitter.com/status/2105336247548006760>) | 回顾离开前职后的个人感受，侧面解释为何愿意长期投入自动化。 |
| X2105377066942349794 | 2026-09-30 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [从 Slack 启动云任务](<https://x.com/poteto/status/2105377066942349794>) · [读取副本](<https://api.fxtwitter.com/status/2105377066942349794>) | 分享团队工程 bot 接受请求、开云 agent 并用 Projects 管理相关会话的方法。 |
| X2105576730413134291 | 2026-10-01 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [她怎样交代 bug 修复](<https://x.com/poteto/status/2105576730413134291>) · [读取副本](<https://api.fxtwitter.com/status/2105576730413134291>) | 借 bot 已拥有的上下文减少重复说明，属于公开的例子。 |
| X2106114332434309616 | 2026-10-02 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [用团队自己的 bot 开发 bot](<https://x.com/poteto/status/2106114332434309616>) · [读取副本](<https://api.fxtwitter.com/status/2106114332434309616>) | 描述团队自用与日常反馈，属于产品设计经验。 |
| X2106134336705843554 | 2026-10-02 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [Matt Pocock 访谈的作者发布说明](<https://x.com/poteto/status/2106134336705843554>) · [读取副本](<https://api.fxtwitter.com/status/2106134336705843554>) | 表示不同工具可按工作习惯混用，与节目本身相互印证。 |
| X2106202416853262408 | 2026-10-03 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [为什么还要能删产品](<https://x.com/poteto/status/2106202416853262408>) · [读取副本](<https://api.fxtwitter.com/status/2106202416853262408>) | 生成降低添加功能的成本，若团队只奖励新增指标，容易把组织边界直接暴露给用户。 |
| X2106542593656111276 | 2026-10-04 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [从微观管理转向环境](<https://x.com/poteto/status/2106542593656111276>) · [读取副本](<https://api.fxtwitter.com/status/2106542593656111276>) | 用 /correct 将重复干预转为类型、代码和可运行的检查，把代码库视为需要持续修整的作品。 |
| X2106802802567848324 | 2026-10-04 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [自述生产率大幅提升](<https://x.com/poteto/status/2106802802567848324>) · [读取副本](<https://api.fxtwitter.com/status/2106802802567848324>) | 个人用感，无工时、质量和对照任务口径，用于说明她怎么看待组合使用。 |
| X2106893179605876927 | 2026-10-04 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [自己的演讲和延伸访谈](<https://x.com/poteto/status/2106893179605876927>) · [读取副本](<https://api.fxtwitter.com/status/2106893179605876927>) | 作者区分预录演讲与 Matt Pocock 的问答，两条入口讲同一主题的不同环节。 |
| X2106894888814137460 | 2026-10-04 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [环境投资与返工](<https://x.com/poteto/status/2106894888814137460>) · [读取副本](<https://api.fxtwitter.com/status/2106894888814137460>) | 前期 token 和工程投入使后续 agent 更容易做出正确选择。 |
| X2106916667599278365 | 2026-10-05 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [受前人工程方法影响](<https://x.com/poteto/status/2106916667599278365>) · [读取副本](<https://api.fxtwitter.com/status/2106916667599278365>) | 把自己的 agent 管理实践与以往程序设计、计算机科学经验联系。 |
| X2107158163145576902 | 2026-10-05 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [/poteto-help 的来历](<https://x.com/poteto/status/2107158163145576902>) · [读取副本](<https://api.fxtwitter.com/status/2107158163145576902>) | 介绍用于选择合适技能的帮助入口，举出发布时的实际使用方法。 |
| X2107510472601985336 | 2026-10-06 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [任务的第一步和最后一步](<https://x.com/poteto/status/2107510472601985336>) · [读取副本](<https://api.fxtwitter.com/status/2107510472601985336>) | 从协作工具筛出问题，交给云 agent 重现、修复和验证，外环发现与回收结果。 |
| X2107527180263829827 | 2026-10-06 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [发布与质量流程](<https://x.com/poteto/status/2107527180263829827>) · [读取副本](<https://api.fxtwitter.com/status/2107527180263829827>) | 描述以不同团队 bot 协调发布管理、测试与工程工作的一个实例。 |
| X2107529149355319657 | 2026-10-06 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [为什么发布 QA 能自动化](<https://x.com/poteto/status/2107529149355319657>) · [读取副本](<https://api.fxtwitter.com/status/2107529149355319657>) | 将这次经验明确归因于已有项目级验证技能，而非仅有调度与聊天。 |
| X2107538850344296622 | 2026-10-06 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [个人 PR 的主要种类](<https://x.com/poteto/status/2107538850344296622>) · [读取副本](<https://api.fxtwitter.com/status/2107538850344296622>) | 自述多数为重构、修错和性能工作，PR 数不能换算为功能数。 |
| X2107913381751730352 | 2026-10-07 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [重写时间作为思考实验](<https://x.com/poteto/status/2107913381751730352>) · [读取副本](<https://api.fxtwitter.com/status/2107913381751730352>) | 她提出用完全放手重写可能花多久来检查环境、能力与缺口，同时明确它不是跨项目互比的数值。 |
| X2107963437154435182 | 2026-10-07 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [从反馈区分需求和错误](<https://x.com/poteto/status/2107963437154435182>) · [读取副本](<https://api.fxtwitter.com/status/2107963437154435182>) | 把功能诉求送到问题追踪，把可复现错误交给云 agent，展示不同入口的分流。 |
| X2108232222163812795 | 2026-10-08 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [把外部反馈整理成定期摘要](<https://x.com/poteto/status/2108232222163812795>) · [读取副本](<https://api.fxtwitter.com/status/2108232222163812795>) | 分享用 bot 筛选工作案例并汇报的例子，用于说明外环。 |
| X2108279582088671583 | 2026-10-08 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [为何可以并行许多 PR](<https://x.com/poteto/status/2108279582088671583>) · [读取副本](<https://api.fxtwitter.com/status/2108279582088671583>) | 列出不同维护项目与独立改进方向，说明并非一个超大功能被重复提交。 |
| X2108290818746528017 | 2026-10-08 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [她看待产量的理由](<https://x.com/poteto/status/2108290818746528017>) · [读取副本](<https://api.fxtwitter.com/status/2108290818746528017>) | 产量与质量和系统能力一并考量，工程中更重要的任务转向改善生产软件的方法。 |
| X2108592835046101383 | 2026-10-09 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [给新用户的工程 bot 入口](<https://x.com/poteto/status/2108592835046101383>) · [读取副本](<https://api.fxtwitter.com/status/2108592835046101383>) | 介绍如何配置工程 bot 使用云 agent 与 pstack，属于平台配套。 |
| X2108689504811012135 | 2026-10-09 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [工程招聘应该评估什么](<https://x.com/poteto/status/2108689504811012135>) · [读取副本](<https://api.fxtwitter.com/status/2108689504811012135>) | 提出考察系统设计和真实解决问题的能力，作为工程判断观的延伸。 |
| X2108697834581340358 | 2026-10-09 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [她如何看待工程师技能](<https://x.com/poteto/status/2108697834581340358>) · [读取副本](<https://api.fxtwitter.com/status/2108697834581340358>) | 讨论生成能力改变之后，经验、基础工程功底与判断仍有什么价值。 |
| X2109024196760305861 | 2026-10-10 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [怎样恢复跨项目背景](<https://x.com/poteto/status/2109024196760305861>) · [读取副本](<https://api.fxtwitter.com/status/2109024196760305861>) | 她同时处理多个 Projects，用简报式提示快速找回决策与待办，数量属当时自报。 |
| X2109110547824378140 | 2026-10-11 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [对已有代码质量的看法](<https://x.com/poteto/status/2109110547824378140>) · [读取副本](<https://api.fxtwitter.com/status/2109110547824378140>) | 她提醒人工编写的老系统同样会留下技术债，不能用作者身份判断质量。 |
| X2109116030761230571 | 2026-10-11 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [缩短技能或讨论可维护性](<https://x.com/poteto/status/2109116030761230571>) · [读取副本](<https://api.fxtwitter.com/status/2109116030761230571>) | 报告删减 pstack 文本后的观察，并区分易维护规则与被无限扩大的文档。 |
| X2109356992032817621 | 2026-10-11 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [可维护性与性能的取舍](<https://x.com/poteto/status/2109356992032817621>) · [读取副本](<https://api.fxtwitter.com/status/2109356992032817621>) | 质疑以人工可读性为唯一目标的抽象，提出审视间接层的实际运行代价。 |
| X2109436202554372476 | 2026-10-12 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [正确性与质量](<https://x.com/poteto/status/2109436202554372476>) · [读取副本](<https://api.fxtwitter.com/status/2109436202554372476>) | 强调任务意图、实测证据与团队约束，一次程序跑通只回答部分问题。 |
| X2109699980248408574 | 2026-10-12 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [工程师对产出质量负有责任](<https://x.com/poteto/status/2109699980248408574>) · [读取副本](<https://api.fxtwitter.com/status/2109699980248408574>) | 把真实验证和可执行代码约束列为减少低质量产出的两类动作。 |
| X2109885001584292091 | 2026-10-13 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [写作与意图对齐](<https://x.com/poteto/status/2109885001584292091>) · [读取副本](<https://api.fxtwitter.com/status/2109885001584292091>) | 谈个人写作习惯，相关更新把复述需求独立成 /in-your-own-words。 |
| X2110047236369547621 | 2026-10-13 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [发布 /in-your-own-words](<https://x.com/poteto/status/2110047236369547621>) · [读取副本](<https://api.fxtwitter.com/status/2110047236369547621>) | 以独立技能帮助双方在开始工作之前核对目标。 |
| X2110149626133438732 | 2026-10-13 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [注释如何固化临时绕路](<https://x.com/poteto/status/2110149626133438732>) · [读取副本](<https://api.fxtwitter.com/status/2110149626133438732>) | 解释一个记录 workaround 的注释如何被后续 agent 模仿，用途是识别并修正重复错误源。 |
| X2110192382096679248 | 2026-10-14 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [通过邮件让 bot 协作](<https://x.com/poteto/status/2110192382096679248>) · [读取副本](<https://api.fxtwitter.com/status/2110192382096679248>) | 列出分析错误报告、客户支持等协作场景，属于交接与外环的设想。 |
| X2110496830429839869 | 2026-10-14 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [工程原则的耐久性](<https://x.com/poteto/status/2110496830429839869>) · [读取副本](<https://api.fxtwitter.com/status/2110496830429839869>) | 她将精炼的工程原则看作可能跨越模型变化的部分，链接逐条原则说明。 |
| X2110757066709356851 | 2026-10-15 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [pstack 的迭代频率与目的](<https://x.com/poteto/status/2110757066709356851>) · [读取副本](<https://api.fxtwitter.com/status/2110757066709356851>) | 作者把持续调校、精简与严谨自主工作联系，链接为插件的另一个安装入口。 |
| X2110758136852385984 | 2026-10-15 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [给代码库做面向 agent 的重构](<https://x.com/poteto/status/2110758136852385984>) · [读取副本](<https://api.fxtwitter.com/status/2110758136852385984>) | 公开示例提示如何让结构和工作惯例帮助后续 agent，属于可操作的工程设计分享。 |
| X2111133080526495985 | 2026-10-16 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [建立信任的方法清单](<https://x.com/poteto/status/2111133080526495985>) · [读取副本](<https://api.fxtwitter.com/status/2111133080526495985>) | 汇总代码结构、可验证任务与工具，让 agent 可以逐步承担更大范围。 |
| X2111321176769442251 | 2026-10-17 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [聊天是否是最终的 agent UI](<https://x.com/poteto/status/2111321176769442251>) · [读取副本](<https://api.fxtwitter.com/status/2111321176769442251>) | 面向公众的设计投票，参与者是自选样本，不能当作普遍用户研究。 |
| X2111596610836955561 | 2026-10-17 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [预告验证技能](<https://x.com/poteto/status/2111596610836955561>) · [读取副本](<https://api.fxtwitter.com/status/2111596610836955561>) | 记录随后加入的验证能力仍在开发的时点。 |
| X2111911178503082422 | 2026-10-18 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [agent 交互界面的两种取向](<https://x.com/poteto/status/2111911178503082422>) · [读取副本](<https://api.fxtwitter.com/status/2111911178503082422>) | 记录对用户如何看待 agent 的观察：自主协作者与个人能力延伸影响交互需求。 |
| X2111926622278521253 | 2026-10-18 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [形式规格与状态图](<https://x.com/poteto/status/2111926622278521253>) · [读取副本](<https://api.fxtwitter.com/status/2111926622278521253>) | 介绍形式验证技能和可读状态图，把人类可审查的流转与机器检查放在同一工作中。 |
| X2111926733985444085 | 2026-10-18 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [pstack 的 Grok Bot 入口](<https://x.com/poteto/status/2111926733985444085>) · [读取副本](<https://api.fxtwitter.com/status/2111926733985444085>) | 给出市场入口，与早期 Cursor 插件属不同分发面。 |
| X2112736749281759566 | 2026-10-21 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [用状态图解释产品流程](<https://x.com/poteto/status/2112736749281759566>) · [读取副本](<https://api.fxtwitter.com/status/2112736749281759566>) | 先画出使用者会经过的状态，再用模型检查找违反约束的路径。 |
| X2113398433977659654 | 2026-10-22 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [状态图和形式规格对照](<https://x.com/poteto/status/2113398433977659654>) · [读取副本](<https://api.fxtwitter.com/status/2113398433977659654>) | 预告配套技能，既帮助读者理解运行过程，也将图中的逻辑与此前建立的规格对照。 |
| X2114095305910280363 | 2026-10-24 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [再谈以代码规划](<https://x.com/poteto/status/2114095305910280363>) · [读取副本](<https://api.fxtwitter.com/status/2114095305910280363>) | 作者在后续讨论中再次链接指南第二篇，同文按渠道归并。 |
| X2114099131845423142 | 2026-10-24 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [随模型能力增强而删技能](<https://x.com/poteto/status/2114099131845423142>) · [读取副本](<https://api.fxtwitter.com/status/2114099131845423142>) | 她把精简说明当作持续工作，模型升级后旧文本可能已无成本收益。 |
| X2114626630429913383 | 2026-10-26 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [从 Ron Minsky 的演讲学到什么](<https://x.com/poteto/status/2114626630429913383>) · [读取副本](<https://api.fxtwitter.com/status/2114626630429913383>) | 讨论强类型、属性测试、状态模拟与预期输出如何产生可供 agent 利用的反馈，指明原讲者。 |
| X2114630175040348590 | 2026-10-26 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [React Compiler 的 expect tests 实例](<https://x.com/poteto/status/2114630175040348590>) · [读取副本](<https://api.fxtwitter.com/status/2114630175040348590>) | 指向 React Compiler 实物，用预期结果展示行为。这是将编译器工程经验与 agent 反馈联系的直接桥梁。 |
| X2115133011352240581 | 2026-10-27 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [让正确选择成为最容易的路径](<https://x.com/poteto/status/2115133011352240581>) · [读取副本](<https://api.fxtwitter.com/status/2115133011352240581>) | 将团队执行能力同代码库结构联系，点出产品、设计和工程人员均可能参与。 |
| X2115205951649423585 | 2026-10-27 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [把社交反馈变成任务输入](<https://x.com/poteto/status/2115205951649423585>) · [读取副本](<https://api.fxtwitter.com/status/2115205951649423585>) | 介绍 Tibot 如何监视提及和整理相关信息，属于获取真实反馈的外围工具。 |
| X2115644484226777581 | 2026-10-29 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [注释及其例外](<https://x.com/poteto/status/2115644484226777581>) · [读取副本](<https://api.fxtwitter.com/status/2115644484226777581>) | 她说团队限制用注释合理化绕路实现，并保留上游问题链接和许可证等例外。 |
| X2115664844863201667 | 2026-10-29 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [保留注释的例外](<https://x.com/poteto/status/2115664844863201667>) · [读取副本](<https://api.fxtwitter.com/status/2115664844863201667>) | 向读者明确上游问题链接、法律与许可证声明属于其项目允许的注释。 |
| X2115880102601101414 | 2026-10-29 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [statechart 进入可用阶段](<https://x.com/poteto/status/2115880102601101414>) · [读取副本](<https://api.fxtwitter.com/status/2115880102601101414>) | 宣布特定版本的工具能将模型与图连接，用于定位状态与分布式逻辑错误。 |
| X2116191971714953262 | 2026-10-30 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [让正确实现自然产生](<https://x.com/poteto/status/2116191971714953262>) · [读取副本](<https://api.fxtwitter.com/status/2116191971714953262>) | 大量并发代码流入后，工程团队需要用框架、语言与一致的结构控制复杂度。 |
| X2116302165702783320 | 2026-10-30 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [征集状态图与反例](<https://x.com/poteto/status/2116302165702783320>) · [读取副本](<https://api.fxtwitter.com/status/2116302165702783320>) | 请读者分享 /statechart 图与通过形式验证找到的问题，能看出她期待用户交付何种证据。 |
| X2116576229319233596 | 2026-10-31 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [管理少量高质量 bots](<https://x.com/poteto/status/2116576229319233596>) · [读取副本](<https://api.fxtwitter.com/status/2116576229319233596>) | 解释从任务、工具、经验与复述建立 bot 工作方法，无需预设固定 bot 数量。 |
| X2116580481236115933 | 2026-10-31 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [主动执行的定时与订阅触发](<https://x.com/poteto/status/2116580481236115933>) · [读取副本](<https://api.fxtwitter.com/status/2116580481236115933>) | 区分按时查看任务与订阅真实事件，交代如何维持外环。 |
| X2117004709198475365 | 2026-11-01 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [用 Grok Bot 和 Cursor 开发游戏](<https://x.com/poteto/status/2117004709198475365>) · [读取副本](<https://api.fxtwitter.com/status/2117004709198475365>) | 分享已可公开操作的游戏，是其个人实践示例。 |
| X2117043478140276847 | 2026-11-01 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [用游戏开发观察错误如何再次发生](<https://x.com/poteto/status/2117043478140276847>) · [读取副本](<https://api.fxtwitter.com/status/2117043478140276847>) | 记录项目的 PR 数量与发现错误后增加 lint 的方法。自报的工程活动量不是质量指标。 |
| X2117437607940681849 | 2026-11-03 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [重新评价对抗评审](<https://x.com/poteto/status/2117437607940681849>) · [读取副本](<https://api.fxtwitter.com/status/2117437607940681849>) | 一般性的模型互评经常使改动过度雕琢。她把更多 token 放到实测和形式验证，并已减少 interrogate 的调用。 |
| X2117440510847803764 | 2026-11-03 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [规格与实现可能漂移](<https://x.com/poteto/status/2117440510847803764>) · [读取副本](<https://api.fxtwitter.com/status/2117440510847803764>) | 即使 agents 经常能保持同步，也应追问是否有机制真正强制二者一致。 |
| X2117440753551204735 | 2026-11-03 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [她反对的是脱离运行与检查的评审](<https://x.com/poteto/status/2117440753551204735>) · [读取副本](<https://api.fxtwitter.com/status/2117440753551204735>) | 亲自澄清批评范围：仅让模型看代码而不运行产品，也不做确定性检查。 |
| X2117445316043825393 | 2026-11-03 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [为什么多轮抽象评审会过度改动](<https://x.com/poteto/status/2117445316043825393>) · [读取副本](<https://api.fxtwitter.com/status/2117445316043825393>) | 评审者缺少需求来龙去脉，写代码的 agent 又一味接受意见，导致偏离最初目标。 |
| X2118017093677494706 | 2026-11-04 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [团队 PR 统计与演讲预告](<https://x.com/poteto/status/2118017093677494706>) · [读取副本](<https://api.fxtwitter.com/status/2118017093677494706>) | 分享团队图表和性能指标，月份、范围都与个人 PR 数不同，性能不能由该统计作因果推断。 |
| X2118051545468301479 | 2026-11-04 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [澄清产量统计的范围](<https://x.com/poteto/status/2118051545468301479>) · [读取副本](<https://api.fxtwitter.com/status/2118051545468301479>) | 她明确标注图表统计团队所有 PR，为分清团队与个人数字的直接证据。 |
| X2118416074601545968 | 2026-11-05 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [形式化验证的边界](<https://x.com/poteto/status/2118416074601545968>) · [读取副本](<https://api.fxtwitter.com/status/2118416074601545968>) | 证明的结果受规格和假设约束，人要核对产品意图，并结合运行实测。另举游戏的子系统实践。 |
| X2118419507685544058 | 2026-11-05 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [游戏子系统的形式规格](<https://x.com/poteto/status/2118419507685544058>) · [读取副本](<https://api.fxtwitter.com/status/2118419507685544058>) | 作者报告为自己的游戏按子系统编写验证技能，交由 agent 维护。 |
| X2118613050462728659 | 2026-11-06 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [质疑「软件工厂」的说法](<https://x.com/poteto/status/2118613050462728659>) · [读取副本](<https://api.fxtwitter.com/status/2118613050462728659>) | 主张确定性工程，团队发布量说明个人工作情境，不能当作插件的基准测试。 |
| X2118904450106654888 | 2026-11-07 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [团队与个人 PR 数必须分开](<https://x.com/poteto/status/2118904450106654888>) · [读取副本](<https://api.fxtwitter.com/status/2118904450106654888>) | 明确约 1.1 万个 PR 是整个团队，并称人的参与分布在多个工作流。 |
| X2119313621188849806 | 2026-11-08 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [缺少领域词汇时如何提需求](<https://x.com/poteto/status/2119313621188849806>) · [读取副本](<https://api.fxtwitter.com/status/2119313621188849806>) | 用做游戏音乐、视频的经历说明，补充术语和复述能帮助识别意图。 |
| X2119521036660314339 | 2026-11-08 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [分子系统建模](<https://x.com/poteto/status/2119521036660314339>) · [读取副本](<https://api.fxtwitter.com/status/2119521036660314339>) | 分别处理通知等子系统的规格和状态图，人复核可见流程是否符合产品预期。 |
| X2119606119559782488 | 2026-11-09 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [状态图让人复核规格](<https://x.com/poteto/status/2119606119559782488>) · [读取副本](<https://api.fxtwitter.com/status/2119606119559782488>) | 举通知系统为例，模型检查机器性质，人检查用户看到的流程设计。 |
| X2119824409087348984 | 2026-11-09 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [测试与语言工具的长期机会](<https://x.com/poteto/status/2119824409087348984>) · [读取副本](<https://api.fxtwitter.com/status/2119824409087348984>) | 提出个人预测：验证、编程语言和运行时研究可能受益于 agent 普及。 |
| X2119841446308221152 | 2026-11-09 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [AI Engineer 演讲预告](<https://x.com/poteto/status/2119841446308221152>) · [读取副本](<https://api.fxtwitter.com/status/2119841446308221152>) | 提示该场演讲将讨论整个 Grok Bot 团队的交付情况，对应 11 月正式演讲。 |
| X2120313779691168082 | 2026-11-11 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [由 bot 创建和管理 Projects](<https://x.com/poteto/status/2120313779691168082>) · [读取副本](<https://api.fxtwitter.com/status/2120313779691168082>) | 公开说明多人项目的设置入口，与插件外部运行环境有关。 |
| X2120333909674414106 | 2026-11-11 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [Projects 与其他交互入口可以并用](<https://x.com/poteto/status/2120333909674414106>) · [读取副本](<https://api.fxtwitter.com/status/2120333909674414106>) | 她在写代码时主要使用 Projects，这是使用偏好。 |
| X2120375285724123578 | 2026-11-11 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [个别会话变慢却能提升整体并行度](<https://x.com/poteto/status/2120375285724123578>) · [读取副本](<https://api.fxtwitter.com/status/2120375285724123578>) | 验证可能增加单个会话耗时，减少每个任务所需的人类持续看护，使作者能够并行负责更多工作。 |
| X2120577296277119129 | 2026-11-11 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [AI Engineer 上台前分享直播](<https://x.com/poteto/status/2120577296277119129>) · [读取副本](<https://api.fxtwitter.com/status/2120577296277119129>) | 与 11 月演讲相同场次，单列活动通知。 |
| X2120967515224609057 | 2026-11-12 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [连接器提供上下文](<https://x.com/poteto/status/2120967515224609057>) · [读取副本](<https://api.fxtwitter.com/status/2120967515224609057>) | 讨论如何把完成任务所需的记录、工具接入 Grok Bot，属于外围使用经验。 |
| X2121115992353091815 | 2026-11-13 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [如何照看约三十个 Projects](<https://x.com/poteto/status/2121115992353091815>) · [读取副本](<https://api.fxtwitter.com/status/2121115992353091815>) | 作者说在多个项目轮换并借助 bot 做汇总。项目数与同时运行的 agent 数口径不同。 |
| X2121323671587606654 | 2026-11-13 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [让 bot 参加会议取得背景](<https://x.com/poteto/status/2121323671587606654>) · [读取副本](<https://api.fxtwitter.com/status/2121323671587606654>) | 以会议为例，说明把上下文直接传给 bot 如何减少人员中转。 |
| X2121417335055831368 | 2026-11-14 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [带可演示结果回来](<https://x.com/poteto/status/2121417335055831368>) · [读取副本](<https://api.fxtwitter.com/status/2121417335055831368>) | 用一个看得见的演示推动可逆探索，避免只围绕值不值得做进行讨论。 |
| X2121646643124809848 | 2026-11-14 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [快速补丁的传播成本](<https://x.com/poteto/status/2121646643124809848>) · [读取副本](<https://api.fxtwitter.com/status/2121646643124809848>) | 局部改动虽小，后续 agent 可能反复仿写，有时应投入更大的根因修复。 |
| X2121673563489140863 | 2026-11-14 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [公开 AI Engineer 演讲录像](<https://x.com/poteto/status/2121673563489140863>) · [读取副本](<https://api.fxtwitter.com/status/2121673563489140863>) | 作者贴出会议录像，与演讲记录为同一讲话的分发。 |
| X2122067662373269960 | 2026-11-15 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [回看自己对工程师角色的判断](<https://x.com/poteto/status/2122067662373269960>) · [读取副本](<https://api.fxtwitter.com/status/2122067662373269960>) | 作者引回 2025 年对护栏和人类质量责任的原帖。 |
| X2122167308189831388 | 2026-11-16 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [为什么愿意让 agent 写实现](<https://x.com/poteto/status/2122167308189831388>) · [读取副本](<https://api.fxtwitter.com/status/2122167308189831388>) | 回顾高中起的编程兴趣，把自己的价值判断落在解决问题与真实交付。 |
| X2122774297840398639 | 2026-11-17 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [让自动化先复述新的工作](<https://x.com/poteto/status/2122774297840398639>) · [读取副本](<https://api.fxtwitter.com/status/2122774297840398639>) | 语音叙述需求与常用工具，确认复述准确之后再保存为可复用的工作流。 |
| X2122780927466287345 | 2026-11-17 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [让 Dr Eggbot 盘点开销（另一回复）](<https://x.com/poteto/status/2122780927466287345>) · [读取副本](<https://api.fxtwitter.com/status/2122780927466287345>) | 与同日回复指向相同方案，保留渠道记录。 |
| X2122783864242507898 | 2026-11-17 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [让 Dr Eggbot 盘点开销](<https://x.com/poteto/status/2122783864242507898>) · [读取副本](<https://api.fxtwitter.com/status/2122783864242507898>) | 向用户推荐检查现有 bot 用量，与另一近同时回复表述相同。 |
| X2123159763626430464 | 2026-11-18 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [Dr Eggbot v2 模板](<https://x.com/poteto/status/2123159763626430464>) · [读取副本](<https://api.fxtwitter.com/status/2123159763626430464>) | 说明新模板支持自动化工作与个人流程，并提醒迁移旧有操作经验。 |
| X2123208699309347294 | 2026-11-19 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [/correct 的用武之地](<https://x.com/poteto/status/2123208699309347294>) · [读取副本](<https://api.fxtwitter.com/status/2123208699309347294>) | 把反复出现的操作者纠正变为 agent 能运行的确定性检查。 |
| X2123824683862855898 | 2026-11-20 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [v0.15.46 的精简与模型调整](<https://x.com/poteto/status/2123824683862855898>) · [读取副本](<https://api.fxtwitter.com/status/2123824683862855898>) | 当时缩短技能文本、调整评审模型，并可用 setup 重新选择。 |
| X2123893687319208147 | 2026-11-20 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [对「零 bug」的调侃](<https://x.com/poteto/status/2123893687319208147>) · [读取副本](<https://api.fxtwitter.com/status/2123893687319208147>) | 提醒面向真实用户的软件仍会暴露错误，保证的范围必须明确。 |
| X2123898792487576021 | 2026-11-20 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [把注释规约变成 lint](<https://x.com/poteto/status/2123898792487576021>) · [读取副本](<https://api.fxtwitter.com/status/2123898792487576021>) | 既可试用 /no-comments，也可把适合项目的部分固化为自动检查。 |
| X2124525336994177412 | 2026-11-22 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [持续照看代码库的实践](<https://x.com/poteto/status/2124525336994177412>) · [读取副本](<https://api.fxtwitter.com/status/2124525336994177412>) | 她推荐读者整理代码库，转帖中的详细 prompt 来自 Ray Fernando。 |
| X2125029185379008573 | 2026-11-24 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [发布 /reframe](<https://x.com/poteto/status/2125029185379008573>) · [读取副本](<https://api.fxtwitter.com/status/2125029185379008573>) | 给知道目标但表达困难的人提供领域词汇，可配合 /sharpen 缩小需求歧义。 |
| X2125340394938593344 | 2026-11-24 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [当时使用的模型](<https://x.com/poteto/status/2125340394938593344>) · [读取副本](<https://api.fxtwitter.com/status/2125340394938593344>) | 她记录日常切换到 Gemini Neon 的使用感受，只反映当时的个人选择。 |
| X2125344778892292255 | 2026-11-24 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [特定时点的多模型实践](<https://x.com/poteto/status/2125344778892292255>) · [读取副本](<https://api.fxtwitter.com/status/2125344778892292255>) | 当时日常用 Neon、Opus 评审，应同她对泛化评审成本的反思一起读。 |
| X2125657724126138682 | 2026-11-25 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [定期重新定位瓶颈](<https://x.com/poteto/status/2125657724126138682>) · [读取副本](<https://api.fxtwitter.com/status/2125657724126138682>) | 支持识别仍依赖人工审核的慢环节，再让 agent 或确定性代码承担其中合适的部分。 |
| X2126374995098288438 | 2026-11-27 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [修改技能时何时重跑 eval](<https://x.com/poteto/status/2126374995098288438>) · [读取副本](<https://api.fxtwitter.com/status/2126374995098288438>) | 更新过期资料与改变技能行为区别处理，后者她会先要求运行评测。 |
| X2126387506036040180 | 2026-11-27 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [核心包与基础设施的批准条件](<https://x.com/poteto/status/2126387506036040180>) · [读取副本](<https://api.fxtwitter.com/status/2126387506036040180>) | 她明确说团队某些核心包和基础设施合并仍须人类同意，纠正「全团队零人审」说法。 |
| X2126754224843473374 | 2026-11-28 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [把目标写得更有挑战](<https://x.com/poteto/status/2126754224843473374>) · [读取副本](<https://api.fxtwitter.com/status/2126754224843473374>) | 举例从逐个修 bug 到过去错误的属性测试及隐藏不变量，用证据校验大胆目标。 |
| X2127183911050690606 | 2026-11-29 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [将「实证」写进指令](<https://x.com/poteto/status/2127183911050690606>) · [读取副本](<https://api.fxtwitter.com/status/2127183911050690606>) | 她建议要求 agent 用实际观察证明一项判断。 |
| X2127474814063645003 | 2026-11-30 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [重写 Cursor 客户端的经验](<https://x.com/poteto/status/2127474814063645003>) · [读取副本](<https://api.fxtwitter.com/status/2127474814063645003>) | 谈 Dune 框架如何被复用、高保真原型和多人参与，约六周为作者自述。 |
| X2127525487660683349 | 2026-11-30 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [High Output Management](<https://x.com/poteto/status/2127525487660683349>) · [读取副本](<https://api.fxtwitter.com/status/2127525487660683349>) | 她公开推荐 Andy Grove 的管理书籍以理解如何管理 agents。 |
| X2127525942105108961 | 2026-11-30 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [再次分发 Loops You Can Trust](<https://x.com/poteto/status/2127525942105108961>) · [读取副本](<https://api.fxtwitter.com/status/2127525942105108961>) | 与 6 月的长文交叉链接，按分发渠道留档。 |
| X2127626859857002670 | 2026-12-01 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [团队共享项目](<https://x.com/poteto/status/2127626859857002670>) · [读取副本](<https://api.fxtwitter.com/status/2127626859857002670>) | 称约三十人同在一个项目协作重写，是实际协作案例而非最优团队规模。 |
| X2127686467283714206 | 2026-12-01 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [自己同时推进哪些工作](<https://x.com/poteto/status/2127686467283714206>) · [读取副本](<https://api.fxtwitter.com/status/2127686467283714206>) | 列举性能、重构、后端、界面打磨、评测、编译器和静态分析，交代个人吞吐的工作类型。 |
| X2127688366926016618 | 2026-12-01 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [维护工作并不会自然消失](<https://x.com/poteto/status/2127688366926016618>) · [读取副本](<https://api.fxtwitter.com/status/2127688366926016618>) | 作者把工具带来的增量主要解释为终于能处理原先排不上时间的工作。 |
| X2127692732802207901 | 2026-12-01 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [多个 Projects 之间切换](<https://x.com/poteto/status/2127692732802207901>) · [读取副本](<https://api.fxtwitter.com/status/2127692732802207901>) | 她用多个项目组织工作，同时承认适应了频繁上下文切换。 |
| X2127826975704088770 | 2026-12-01 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [用事件取代高频轮询](<https://x.com/poteto/status/2127826975704088770>) · [读取副本](<https://api.fxtwitter.com/status/2127826975704088770>) | 建议把适合的例行流程改为事件唤醒，降低无事可做时的开销。 |
| X2127878696308822509 | 2026-12-01 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [产品细节的价值](<https://x.com/poteto/status/2127878696308822509>) · [读取副本](<https://api.fxtwitter.com/status/2127878696308822509>) | 以游戏设计为例表达，人对作品细节的投入即使在生成容易时依然重要。 |
| X2128170764520260001 | 2026-12-02 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [让默认行为更可靠的难度](<https://x.com/poteto/status/2128170764520260001>) · [读取副本](<https://api.fxtwitter.com/status/2128170764520260001>) | 她同时强调这件事可以做和仍然困难，肯定工程环境的影响。 |
| X2128224903812006072 | 2026-12-02 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [领域词汇与可表达目标](<https://x.com/poteto/status/2128224903812006072>) · [读取副本](<https://api.fxtwitter.com/status/2128224903812006072>) | 使用体验、并发与验证术语可让需求更具辨识度。 |
| X2128227297828421937 | 2026-12-02 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [用 /reframe 学所需术语](<https://x.com/poteto/status/2128227297828421937>) · [读取副本](<https://api.fxtwitter.com/status/2128227297828421937>) | 指向仓库中的技能说明。 |
| X2128322135949205636 | 2026-12-03 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [2026 GitHub 活动回顾](<https://x.com/poteto/status/2128322135949205636>) · [读取副本](<https://api.fxtwitter.com/status/2128322135949205636>) | 作者贴出个人活动年度记录，不能从图表推导产出质量。 |
| X2128593148456898836 | 2026-12-03 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [无结构说明的机会成本](<https://x.com/poteto/status/2128593148456898836>) · [读取副本](<https://api.fxtwitter.com/status/2128593148456898836>) | 指示文本也可能损害表现，建议评测并尝试把可表达的约束移入代码。 |
| X2128595523787431957 | 2026-12-03 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [用盲消融决定哪些说明应保留](<https://x.com/poteto/status/2128595523787431957>) · [读取副本](<https://api.fxtwitter.com/status/2128595523787431957>) | 列出三种文本条件，各做三次独立运行，预先登记删减阈值，盲评交付物并检查实际读过哪些文件。 |
| X2128596544651927852 | 2026-12-03 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [清理注释的工具入口](<https://x.com/poteto/status/2128596544651927852>) · [读取副本](<https://api.fxtwitter.com/status/2128596544651927852>) | 回复读者可用 pstack 的 /no-comments 实施整理，应结合前后规则及例外理解。 |
| X2128726142148628828 | 2026-12-04 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [Latent Space 节目分享](<https://x.com/poteto/status/2128726142148628828>) · [读取副本](<https://api.fxtwitter.com/status/2128726142148628828>) | 作者本人发布节目入口，与 Matt Palmer 联合访谈为同次内容。 |
| X2129302748898484386 | 2026-12-05 | X 帖 · 转接口核对署名、UTC 时间与帖文正文 | [Samwise：让代码库养护定期运行](<https://x.com/poteto/status/2129302748898484386>) · [读取副本](<https://api.fxtwitter.com/status/2129302748898484386>) | 发布以 pstack 为底层的 Grok Bot，从流入 PR 的重复问题提炼检查，让环境逐步更可验证。 |
| X2129303436437164266 | 2026-12-05 | X 回复 · 转接口核对署名、UTC 时间与帖文正文 | [迁移旧 bot 的经验](<https://x.com/poteto/status/2129303436437164266>) · [读取副本](<https://api.fxtwitter.com/status/2129303436437164266>) | 在 Samwise 帖下解释怎样让旧 bot 交接既有信息到 Dr Eggbot v2。 |


### no.lol 文章（33）

按作者页核对，文章、讲稿和现场场次各有自己的入口。

| 记录 ID | 日期 | 来源与核对状态 | 条目／原始入口 | 提要 |
| --- | --- | --- | --- | --- |
| EE5B7EEE | 2020-05-12 | no.lol 文章 · 作者原文 | [This Time Is Different](<https://www.no.lol/2020-05-11-this-time-is-different/>) | 以学习 Elixir 为例，说明简短或可扩展都要受现实问题、机会成本、团队容忍的取舍约束。 |
| EB94047D | 2020-02-17 | no.lol 文章 · 作者原文 | [Does It Spark Joy?](<https://www.no.lol/2020-01-17-does-it-spark-joy/>) | 解释离开 Netflix 管理岗回归编程的个人决定，以及定期重新检查目标的约定。 |
| EACF06C0 | 2019-12-28 | no.lol 文章 · 作者原文 | [Type Narrowing in TypeScript](<https://www.no.lol/2019-12-27-type-narrowing/>) | 用类型收窄给编译器更多信息，使定义和调用更容易理解。 |
| E8BA334E | 2019-03-25 | no.lol 文章 · 作者原文 | [#2 Maximizing Success in Engineering Interviews](<https://www.no.lol/2019-03-25-maximizing-success-in-engineering-interviews/>) | 将面试拆成可准备、可练习、可回顾的环节，来自一次获准公开的 1:1 咨询。 |
| E3C728D3 | 2019-03-17 | no.lol 文章 · 作者原文 | [Migrating from Medium to Gatsby](<https://www.no.lol/2019-03-16-medium-to-gatsby/>) | 记录迁出 Medium、以 Gatsby 托管并自动运行 Lighthouse 性能检查的经过。 |
| E69AA2D6 | 2019-03-09 | no.lol 文章 · 作者原文 | [#1 Should I Become a Tech Lead?](<https://www.no.lol/2019-03-09-should-i-become-a-tech-lead/>) | 说明技术负责人要提高整个团队效率，也要判断自己是否喜欢这种工作。 |
| E86F70E6 | 2018-10-28 | no.lol 文章 · 作者原文 | [Exploring the Strongly Typed Graph](<https://www.no.lol/2018-10-28-exploring-the-strongly-typed-graph/>) | 思考用 GraphQL 和客户端类型形成跨边界的契约。 |
| EC333E8B | 2018-02-28 | no.lol 文章 · 作者原文 | [Commit to Commit](<https://www.no.lol/2018-02-28-commit-to-commit/>) | 无法立刻决定时约定何时给答复，再按约跟进，减少无根据承诺。 |
| E4AD8869 | 2018-02-26 | no.lol 文章 · 作者原文 | [An Engineer’s Guide to Communication](<https://www.no.lol/2018-02-26-an-engineers-guide-to-communication/>) | 解释书面交流的损耗与 Netflix 的决策负责人做法，用缺少测试的 PR 说明先问缘由。 |
| E56C0ACE | 2017-10-11 | no.lol 文章 · 作者原文 | [Skeleton Screen Loading in Ember.js](<https://www.no.lol/2017-10-11-skeleton-screen-loading-in-ember-js/>) | 解释骨架屏如何改善加载时的感知体验。 |
| EAB5A62A | 2017-05-30 | no.lol 文章 · 作者原文 | [I Am Still Learning](<https://www.no.lol/2017-05-30-i-am-still-learning/>) | 回顾克服公开写作和演讲恐惧的经历，将不确定当成成长信号。 |
| EDD9F4F8 | 2016-08-12 | no.lol 文章 · 作者原文 | [Rise From the Ashes — Incremental APIs With Phoenix](<https://www.no.lol/2016-08-12-rise-from-the-ashes-incremental-apis-with-phoenix/>) | 说明如何通过反向代理逐步用 Phoenix 替换现有 API。 |
| E51530CA | 2016-06-28 | no.lol 文章 · 作者原文 | [Component dependency injection in Ember.js](<https://www.no.lol/2016-06-28-component-dependency-injection-in-ember-js/>) | 以依赖注入减少组件的耦合，提高 Ember 组件的可测试性。 |
| E11D1D39 | 2016-06-17 | no.lol 文章 · 作者原文 | [Bringing Ecto Changesets into Ember.js](<https://www.no.lol/2016-06-17-bringing-ecto-changesets-into-ember-js/>) | 将 Phoenix/Ecto 的 changeset 思路带到 Ember 表单与验证。 |
| E9814F8F | 2016-04-21 | no.lol 文章 · 作者原文 | [Declarative Templating in Ember with Composable Helpers](<https://www.no.lol/2016-04-21-declarative-templating-in-ember-with-composable-helpers/>) | 利用可组合的小型 helper 使模板表达意图。 |
| EDF5A21C | 2016-04-21 | no.lol 文章 · 作者原文 | [Route Closure Actions in Ember.js](<https://www.no.lol/2016-04-21-route-closure-actions-in-ember-js/>) | 讨论 Ember 的路由闭包操作，让组件触发与路由有关的动作。 |
| E8EBB1E6 | 2016-01-13 | no.lol 文章 · 作者原文 | [Warning — Breaking Changes](<https://www.no.lol/2016-01-13-warning-breaking-changes/>) | 回顾职业变动、公开演讲以及持续写博客的经验。 |
| E7FFA2AF | 2015-12-03 | no.lol 文章 · 作者原文 | [Ember.js — Goodbye MVC](<https://www.no.lol/2015-12-03-ember-js-goodbye-mvc/>) | 讨论 Ember 2 的路由组件及如何将控制器状态移入服务。 |
| EA028A48 | 2015-11-16 | no.lol 文章 · 作者原文 | [Ember.js — Functional Programming and the Observer Effect](<https://www.no.lol/2015-11-16-ember-js-functional-programming-and-the-observer-effect/>) | 比较观察者与可推导状态，讨论 Ember 中的函数式做法。 |
| EA365245 | 2015-08-07 | no.lol 文章 · 作者原文 | [Applying the Adapter Pattern for Analytics in Ember.js Apps](<https://www.no.lol/2015-08-07-applying-the-adapter-pattern-for-analytics-in-ember-js-apps/>) | 以多种分析服务为例说明如何通过适配器隔离接口。 |
| EBF2363F | 2015-06-01 | no.lol 文章 · 作者原文 | [Declarative Breadcrumb Navigation in Ember.js](<https://www.no.lol/2015-06-01-declarative-breadcrumb-navigation-in-ember-js/>) | 利用应用的路由与声明式信息生成面包屑导航。 |
| E03145E8 | 2015-04-17 | no.lol 文章 · 作者原文 | [Creating an Ember CLI addon — Detecting Ember.js Components Entering or Leaving the Viewport](<https://www.no.lol/2015-04-17-creating-an-ember-cli-addon-detecting-ember-js-components-entering-or-leaving-the-viewport/>) | 以检测组件进出视口为例，演示构建并发布一个 Ember CLI 插件。 |
| E32B3CB5 | 2015-04-10 | no.lol 文章 · 作者原文 | [The Importance of Being Experience First](<https://www.no.lol/2015-04-10-the-importance-of-being-experience-first/>) | 强调设计与工程应以使用者的体验为出发点。 |
| E74DAAD8 | 2015-01-16 | no.lol 文章 · 作者原文 | [Ember.js & Reactive Programming — Computed Properties and Observers](<https://www.no.lol/2015-01-16-ember-js-reactive-programming-computed-properties-and-observers/>) | 解释 Ember 中计算属性与观察者如何工作及何时使用。 |
| E52BC45C | 2014-12-28 | no.lol 文章 · 作者原文 | [My 2014 in Review — Or How I Beat Impostor Syndrome](<https://www.no.lol/2014-12-28-my-2014-in-review-or-how-i-beat-impostor-syndrome/>) | 回顾从 UI 设计走向前端开发、学习和公开分享的过程。 |
| E7206A09 | 2014-12-22 | no.lol 文章 · 作者原文 | [Submit an Ember TextArea with Command or Ctrl + Enter](<https://www.no.lol/2014-12-22-submit-an-ember-textarea-with-command-or-ctrl-enter/>) | 展示让多行输入框支持组合键提交的实现。 |
| ED80B23B | 2014-12-14 | no.lol 文章 · 作者原文 | [Lazy Loading Videos in Ember](<https://www.no.lol/2014-12-14-lazy-loading-videos-in-ember/>) | 通过延后创建 iframe 来避免不必要的视频加载。 |
| EC50CE72 | 2014-11-30 | no.lol 文章 · 作者原文 | [Adding Flash Messages to an Ember App](<https://www.no.lol/2014-11-30-adding-flash-messages-to-an-ember-app/>) | 用提示消息及时反馈系统状态。 |
| E35D1B04 | 2014-11-21 | no.lol 文章 · 作者原文 | [Ember.js — Detecting if a DOM Element is in the Viewport](<https://www.no.lol/2014-11-21-ember-js-detecting-if-a-dom-element-is-in-the-viewport/>) | 展示如何检测元素进出视口并据此触发界面行为。 |
| E43FA7FD | 2014-11-19 | no.lol 文章 · 作者原文 | [Ember – Simple text search computed property macro](<https://www.no.lol/2014-11-19-ember-simple-text-search-computed-property-macro/>) | 用计算属性宏搜索已载入的记录。 |
| E2CE2C01 | 2014-11-15 | no.lol 文章 · 作者原文 | [Slack-style loading messages in an Ember app](<https://www.no.lol/2014-11-15-slack-style-loading-messages-in-an-ember-app/>) | 在 Ember 应用实现类似 Slack 的加载提示。 |
| E23C9C19 | 2014-11-13 | no.lol 文章 · 作者原文 | [Using Highcharts.js in an Ember app](<https://www.no.lol/2014-11-13-using-highcharts-js-in-an-ember-app/>) | 在 Ember 生命周期中集成 Highcharts。 |
| EA7189C8 | 2014-09-25 | no.lol 文章 · 作者原文 | [Ember.js and HTML5 Drag and Drop](<https://www.no.lol/2014-09-25-ember-js-and-html5-drag-and-drop/>) | 利用 HTML5 拖放 API 实现 Ember 交互。 |


### no.lol 演讲（16）

按作者页核对，文章、讲稿和现场场次各有自己的入口。

| 记录 ID | 日期 | 来源与核对状态 | 条目／原始入口 | 提要 |
| --- | --- | --- | --- | --- |
| E4475614 | 2020-01-30 | no.lol 演讲 · 作者场次页 | [js.la Meetup—Just Use Any: js.la Edition](<https://www.no.lol/speaking/2020/js-la/>) | 以 Netflix TypeScript 的实际经历说明如何争取同事与管理者支持。 日期据作者场次页。 |
| E33F24FC | 2019-11-13 | no.lol 演讲 · 作者场次页 | [Netflix UI JS Talks—Ambitious UIs for Pitch to Play Workflows](<https://www.no.lol/speaking/2019/netflix/>) | 与 Joshua Godi 合讲，以 Netflix 制作工具解释 React、TypeScript、GraphQL 的架构选择。 日期据作者场次页。 |
| E801645C | 2019-10-11 | no.lol 演讲 · 作者场次页 | [TSConf—Just Use Any: How to Win Colleagues & Influence Your Boss](<https://www.no.lol/speaking/2019/tsconf/>) | 从工程与业务两个角度解释如何推动团队采纳 TypeScript。 日期据作者场次页。 |
| ECB0543E | 2018-11-28 | no.lol 演讲 · 作者场次页 | [dotJS—Learning to Love Type Systems](<https://www.no.lol/speaking/2018/dotjs/>) | 讨论类型为何提高改动信心，以及跨网络边界的类型。 日期据作者场次页。 |
| E31F98A4 | 2018-09-08 | no.lol 演讲 · 作者场次页 | [Reactathon—Learning to Love Type Systems](<https://www.no.lol/speaking/2018/reactathon/>) | 同题 Reactathon 场次。 日期据作者场次页。 |
| EF1D6E08 | 2018-08-17 | no.lol 演讲 · 作者场次页 | [React Rally—Learning to Love Type Systems](<https://www.no.lol/speaking/2018/react-rally/>) | 同题 React Rally 场次。 日期据作者场次页。 |
| E245C713 | 2018-03-08 | no.lol 演讲 · 作者场次页 | [RubyConf—Building the World's Largest Studio at Netflix](<https://www.no.lol/speaking/2018/rubyconf/>) | 介绍 Netflix 为影视内容制作团队构建的软件。 日期据作者场次页。 |
| E294D24B | 2017-05-25 | no.lol 演讲 · 作者场次页 | [Code Europe—Monoliths to Services with Elixir & Phoenix](<https://www.no.lol/speaking/2017/code-europe/>) | 从单体迁向服务，结合 Elixir umbrella、Phoenix 和 BEAM。 日期据作者场次页。 |
| E5127503 | 2017-03-29 | no.lol 演讲 · 作者场次页 | [EmberConf—Confessions of an Ember Addon Author](<https://www.no.lol/speaking/2017/emberconf/>) | 作为 Ember 扩展作者分享测试、封装和社区实践。 日期据作者场次页。 |
| E8D8DB60 | 2017-03-23 | no.lol 演讲 · 作者场次页 | [Erlang and Elixir Factory—From Front End to Full Stack](<https://www.no.lol/speaking/2017/erlang-and-elixir-factory/>) | 从前端转全栈的经历、Elixir/Phoenix 的测试与建模。 日期据作者场次页。 |
| E1271F35 | 2016-09-02 | no.lol 演讲 · 作者场次页 | [ElixirConf—From Front End to Full Stack](<https://www.no.lol/speaking/2016/elixirconf/>) | 同题 ElixirConf 场次。 日期据作者场次页。 |
| EB329BA7 | 2016-07-12 | no.lol 演讲 · 作者场次页 | [EmberCamp—I Can Write My App with no Handlebars](<https://www.no.lol/speaking/2016/embercamp/>) | 通过词汇和小型 helper 表达 UI 意图。 日期据作者场次页。 |
| ED2D01A1 | 2016-03-30 | no.lol 演讲 · 作者场次页 | [EmberConf—Idiomatic Ember: Finding the Sweet Spot of Performance & Productivity](<https://www.no.lol/speaking/2016/emberconf/>) | 探讨 Ember 2 的数据与动作方向、式样及其性能影响。 日期据作者场次页。 |
| EA6543CE | 2016-03-04 | no.lol 演讲 · 作者场次页 | [Øredev—Declarative Templating in Ember.js](<https://www.no.lol/speaking/2016/oredev-1/>) | 聚焦声明式模板、最小能力原则及 helper 边界。 日期据作者场次页。 |
| E16798AD | 2016-03-03 | no.lol 演讲 · 作者场次页 | [Øredev—Idiomatic Ember: Finding the Sweet Spot of Performance & Productivity](<https://www.no.lol/speaking/2016/oredev-2/>) | 与 EmberConf 同题的 Øredev 场次。 日期据作者场次页。 |
| E1975DA2 | 2015-03-03 | no.lol 演讲 · 作者场次页 | [EmberConf—Ambitious UX for Ambitious Apps](<https://www.no.lol/speaking/2015/emberconf/>) | 从可复用组件出发，让设计者也能构建互动体验。 日期据作者场次页。 |


### Speaker Deck 讲稿（17）

按作者页核对，文章、讲稿和现场场次各有自己的入口。

| 记录 ID | 日期 | 来源与核对状态 | 条目／原始入口 | 提要 |
| --- | --- | --- | --- | --- |
| E382B1DD | 2020-01-30 | Speaker Deck 讲稿 · 作者上传页 | [Just Use Any: js.la Edition](<https://speakerdeck.com/poteto/just-use-any-js-dot-la-edition>) | js.la 场演讲材料。 此处记录发布材料，可能与场次页对应。 |
| ED360ACC | 2019-10-11 | Speaker Deck 讲稿 · 作者上传页 | [TSConf 2019: Just Use Any - How to Win Colleagues and Influence Your Boss](<https://speakerdeck.com/poteto/tsconf-2019-just-use-any-how-to-win-colleagues-and-influence-your-boss>) | TSConf 场演讲材料。 此处记录发布材料，可能与场次页对应。 |
| E30B0A60 | 2018-11-09 | Speaker Deck 讲稿 · 作者上传页 | [DotJS 2018 - Learning to Love Type Systems](<https://speakerdeck.com/poteto/dotjs-2018-learning-to-love-type-systems>) | dotJS 版类型系统演讲材料。 此处记录发布材料，可能与场次页对应。 |
| EA7A0A53 | 2018-08-17 | Speaker Deck 讲稿 · 作者上传页 | [Swipe Left, Uncaught TypeError: Learning to Love Type Systems](<https://speakerdeck.com/poteto/swipe-left-uncaught-typeerror-learning-to-love-type-systems>) | React Rally 等场次所用类型系统讲稿。 此处记录发布材料，可能与场次页对应。 |
| EA520DF8 | 2017 | Speaker Deck 讲稿 · 作者上传页 | [EmberFest 2017 - Ember @ Netflix](<https://speakerdeck.com/poteto/emberfest-2017-ember-at-netflix>) | Netflix 使用 Ember 的会场材料。 此处记录发布材料，可能与场次页对应。 |
| EEFFD3DA | 2017 | Speaker Deck 讲稿 · 作者上传页 | [CodeEurope 2017 – Monoliths to Services with Elixir and Phoenix](<https://speakerdeck.com/poteto/codeeurope-2017-monoliths-to-services-with-elixir-and-phoenix>) | 单体到服务的 Code Europe 讲稿。 此处记录发布材料，可能与场次页对应。 |
| E119C73F | 2017-03-29 | Speaker Deck 讲稿 · 作者上传页 | [EmberConf 2017 – Confessions of an Ember Addon Author](<https://speakerdeck.com/poteto/emberconf-2017-confessions-of-an-ember-addon-author>) | 扩展作者经验讲稿。 此处记录发布材料，可能与场次页对应。 |
| EF77EC61 | 2016-09-02 | Speaker Deck 讲稿 · 作者上传页 | [ElixirConf 2016 - From Front-End to Full Stack with Elixir & Phoenix](<https://speakerdeck.com/poteto/elixirconf-2016-from-front-end-to-full-stack-with-elixir-and-phoenix>) | 从前端到全栈的 ElixirConf 讲稿。 此处记录发布材料，可能与场次页对应。 |
| EFC27600 | 2016-07-13 | Speaker Deck 讲稿 · 作者上传页 | [EmberCamp 2016 – I Can Write My App With No Handlebars: Declarative Templating in Ember](<https://speakerdeck.com/poteto/embercamp-2016-i-can-write-my-app-with-no-handlebars-declarative-templating-in-ember>) | 声明式模板演讲材料。 此处记录发布材料，可能与场次页对应。 |
| E29A9325 | 2016-03-30 | Speaker Deck 讲稿 · 作者上传页 | [EmberConf 2016 – Idiomatic Ember (Speaker Notes)](<https://speakerdeck.com/poteto/emberconf-2016-idiomatic-ember-speaker-notes>) | 与同题幻灯片配套的讲者笔记。 此处记录发布材料，可能与场次页对应。 |
| E4C3EC6F | 2016-03-30 | Speaker Deck 讲稿 · 作者上传页 | [EmberConf 2016 – Idiomatic Ember: Finding the Sweet Spot of Performance & Productivity](<https://speakerdeck.com/poteto/emberconf-2016-idiomatic-ember-finding-the-sweet-spot-of-performance-and-productivity>) | EmberConf 2016 正式投影片。 此处记录发布材料，可能与场次页对应。 |
| E786EA63 | 2015-10-22 | Speaker Deck 讲稿 · 作者上传页 | [Black Swans: What They Can Teach Us about the Future](<https://speakerdeck.com/poteto/black-swans-what-they-can-teach-us-about-the-future>) | 同一作者关于黑天鹅事件的非插件演讲。 此处记录发布材料，可能与场次页对应。 |
| E06580FB | 2015-08-13 | Speaker Deck 讲稿 · 作者上传页 | [Applying the Adapter Pattern for Analytics in Ember.js Apps](<https://speakerdeck.com/poteto/applying-the-adapter-pattern-for-analytics-in-ember-dot-js-apps>) | 将适配器模式用于分析系统的讲稿。 此处记录发布材料，可能与场次页对应。 |
| ED7257AF | 2015 | Speaker Deck 讲稿 · 作者上传页 | [The Science of Ice Cream](<https://speakerdeck.com/poteto/the-science-of-ice-cream>) | 同一作者的非软件主题内部演示。 此处记录发布材料，可能与场次页对应。 |
| E2C81DE2 | 2015-03-11 | Speaker Deck 讲稿 · 作者上传页 | [MelbJS March 2015 – The Ember Developer Experience](<https://speakerdeck.com/poteto/melbjs-march-2015-the-ember-developer-experience>) | MelbJS 关于 Ember 开发体验的材料。 此处记录发布材料，可能与场次页对应。 |
| E45F8747 | 2015-03-03 | Speaker Deck 讲稿 · 作者上传页 | [EmberConf 2015 – Ambitious UX for Ambitious Apps](<https://speakerdeck.com/poteto/emberconf-2015-ambitious-ux-for-ambitious-apps>) | 以用户体验为中心的 EmberConf 投影片。 此处记录发布材料，可能与场次页对应。 |
| ED4A6E7F | 2015-01-15 | Speaker Deck 讲稿 · 作者上传页 | [Boston Ember.js - Lazy Loading Videos](<https://speakerdeck.com/poteto/boston-ember-dot-js-lazy-loading-videos>) | Boston Ember 的视频懒加载演讲。 此处记录发布材料，可能与场次页对应。 |


### DockYard 文章（11）

按作者页核对，文章、讲稿和现场场次各有自己的入口。

| 记录 ID | 日期 | 来源与核对状态 | 条目／原始入口 | 提要 |
| --- | --- | --- | --- | --- |
| E40C1871 | 2016-07-01 | DockYard 文章 · 雇主署名页 | [The Personal Growth Cycle: Learning How To Learn](<https://dockyard.com/blog/2016/07/01/cycle-of-growth>) | 讲述作者学习新技能时的压力、练习与信心的变化。 与个人站文章有交叉。 |
| E25D7488 | 2016-06-28 | DockYard 文章 · 雇主署名页 | [Component Dependency Injection for Testing In Ember.js](<https://dockyard.com/blog/2016/06/28/component-dependency-injection>) | 为测试替换组件依赖。 与个人站文章有交叉。 |
| E6EA1C9F | 2016-06-17 | DockYard 文章 · 雇主署名页 | [Bringing Ecto Changesets into Ember.js](<https://dockyard.com/blog/2016/06/17/ember-changeset>) | 在 Ember 实现 Ecto 式变更集。 与个人站文章有交叉。 |
| E9B7B4A8 | 2016-04-18 | DockYard 文章 · 雇主署名页 | [Ember: Declarative Templating with Composable Helpers](<https://dockyard.com/blog/2016/04/18/ember-composable-helpers>) | 用 helper 组合声明式模板。 与个人站文章有交叉。 |
| E0FF62CF | 2016-02-19 | DockYard 文章 · 雇主署名页 | [Ember Best Practices: Route Actions](<https://dockyard.com/blog/2016/02/19/best-practices-route-actions>) | 讨论路由动作、闭包和职责边界。 与个人站文章有交叉。 |
| EF5809ED | 2015-12-07 | DockYard 文章 · 雇主署名页 | [Ember Best Practices: Service Backed Components](<https://dockyard.com/blog/2015/12/07/best-practices-service-backed-components>) | 用服务支撑组件，替代控制器中的共享状态。 与个人站文章有交叉。 |
| E2831837 | 2015-11-16 | DockYard 文章 · 雇主署名页 | [Ember Best Practices: Functional Programming and the Observer Effect](<https://dockyard.com/blog/2015/11/16/best-practices-functional-programming-and-the-observer-effect>) | 在 Ember 中理解函数式设计与观察者。 与个人站文章有交叉。 |
| E75B846C | 2015-08-10 | DockYard 文章 · 雇主署名页 | [Applying the Adapter Pattern for Analytics](<https://dockyard.com/blog/2015/08/10/ember-metrics>) | 抽离不同分析平台在调用接口上的差异。 与个人站文章有交叉。 |
| E33B8423 | 2015-06-02 | DockYard 文章 · 雇主署名页 | [Declarative Breadcrumb Navigation in Ember.js](<https://dockyard.com/blog/2015/06/02/ember-crumbly>) | 在 Ember 构建声明式面包屑导航。 与个人站文章有交叉。 |
| EDC7D4C7 | 2015-04-20 | DockYard 文章 · 雇主署名页 | [Detecting Ember.js Components Entering or Leaving the Viewport](<https://dockyard.com/blog/2015/04/20/ember-in-viewport>) | 检测 Ember 组件何时可见。 与个人站文章有交叉。 |
| E5C091DD | 2015-04-09 | DockYard 文章 · 雇主署名页 | [The Importance of Being Experience First](<https://dockyard.com/blog/2015/04/09/the-importance-of-being-experience-first>) | 从体验出发设计产品。 与个人站文章有交叉。 |


### 其他工程作品、访谈、会议与索引（67）

包含公开的合著、fork、仅可确认元数据的材料。

| 记录 ID | 日期 | 来源与核对状态 | 条目／原始入口 | 提要 |
| --- | --- | --- | --- | --- |
| E852AFAC | 2019-03-07 | 公开索引 · 本人维护 | [Speaking directory and self-listed conference appearances](<https://gist.github.com/poteto/8e109b10ac0997b8c5749f5cce4dcf1b>) | 含 OpenCamps、Ember ATX、SV Ember、EmberWeekend 等场次或节目级线索，撤回和未入选另有明确标记。日期为建档日期。 |
| EBEF2BF9 | 日期不详 | 公开索引 · 本人账号 | [Lauren Tan on Medium](<https://medium.com/@sugarpirate>) | 旧 Medium 账号指向新站，许多条目在 no.lol 重发。 |
| E44D79F8 | 2017-02-23 | Gist 收藏 · fork 来源已核 | [Documentation-Driven Development (DDD) — public fork](<https://gist.github.com/poteto/47b2e58c6e82dc70e93f33b1a1b1514a>) | GitHub 标明 forked from zsup/ddd.md，内容是先写用户文档、收集反馈、按文档测试并同步版本。只证明账号收藏，不能当作其首创，更不能确认为 /architect 渊源。 |
| E5897732 | 2020-05-15 | LinkedIn 长文 · 作者原文 | [What they don’t tell you about growth as an Individual Contributor](<https://www.linkedin.com/pulse/what-dont-tell-you-growth-individual-contributor-lauren-tan>) | Staff 的贡献包括团队健康、优先级、培训接手者、设计更容易让工程师做对的架构，明确引述 Camille Fournier 对 multiplier 的看法。 |
| E604BDD1 | 2020 | LinkedIn 发帖 · 作者原帖 | [Joining Facebook’s Web Core team](<https://www.linkedin.com/posts/laurenelizabethtan_im-thrilled-to-share-that-ive-joined-facebook-activity-6661308246520922112-vz8L>) | 职业变动与重建 Facebook Web 的项目介绍。 |
| E6F592CB | 2020 | LinkedIn 发帖 · 作者原帖 | [Software Sessions — author’s episode note](<https://www.linkedin.com/posts/laurenelizabethtan_software-sessions-activity-6684125113799049216-cGwV>) | 作者挑出四个访谈话题，包括资深工程师拒绝不合适的工作、抗拒巧妙但不必要的抽象。 |
| EFAC7E14 | 2018 | 会议演讲 · 主办方场次页 | [Learning to Love Type Systems — QCon San Francisco](<https://qconsf.com/sf2018/sf2018/speakers/lauren-tan.html>) | 同一类型系统主题在 QCon 的另一场，列于作者 Gist、未列于个人站演讲索引。 |
| E422838C | 2016-01-16 | 会议活动 · 主办方讲者名单 | [Ember gets wings (Global Ember Meetup S02E01)](<https://www.bigmarker.com/global-ember-meetup/Season-2-Episode-1-Ember-gets-wings>) | 多人活动。主办方列其为演讲人，不把其他讲者的发言算给她。 |
| ED8C4080 | 2016-02-26 | 播客专访 · 节目原页 | [Ambitious UX and Ambitious Apps with Ember and Lauren Tan — Hanselminutes #516](<https://www.hanselminutes.com/516/ambitious-ux-and-ambitious-apps-with-ember-and-lauren-tan>) | 从 Ember 及 UI 设计出发，讨论怎样服务真实用户。 |
| E2C3EC0B | 2016-10-03 | 播客存档线索 · 旧 RSS 二手索引＋本人讲者目录 | [Elixir Fountain — Lauren Tan](<https://dev.to/adolfont/titles-of-all-elixir-fountain-podcast-episodes-4o9m>) | 原播客旧 RSS 的节目清单可核日期及嘉宾，未取得该期一手全文，未推断其内容。 |
| E4C46358 | 2018-09 | 播客 · 节目发行账号 | [Type systems — a static drink list (#066)](<https://dev.to/front-end-happy-hour/episode-066-type-systems-a-static-drink-list>) | Front End Happy Hour 把类型系统与前端实践作为话题。 |
| E037B2E7 | 2018-11 | 播客 · 发行摘要索引 | [Senior Engineer — Master Brewer (#070)](<https://metacast.app/podcast/front-end-happy-hour/DpJMvSf6/episode-070---senior-engineer---master-brewer/pbHV3EPR>) | 与节目讨论资深软件工程师的职责，节目简介列 Lauren 为嘉宾。 |
| E78B1F2E | 2019-10 | 播客 · 发行摘要索引 | [Hollywood Martinis — Netflix Studio Engineering (#089)](<https://metacast.app/podcast/front-end-happy-hour/DpJMvSf6/episode-089---hollywood-martinis---netflix-studio-engineering/kc0rGCKI>) | 与 Priyankaa Vijayakumar 一同谈 Netflix Studio 团队工程。 |
| EF67F37E | 2020-03-18 | 播客专访 · 节目原文与逐字稿 | [Engineer to manager and back again — Changelog Interviews #386](<https://changelog.com/podcast/386>) | 职业转型、公开写作、EmberConf，以及管理和实际写代码各自带来的满足。 |
| E2418A5D | 2020-07-01 | 播客专访 · 节目原文与逐字稿 | [Senior engineers and baby managers](<https://www.softwaresessions.com/episodes/senior-engineers-and-baby-managers/>) | 约 27:34 起讲 Netflix 文化：经理给背景与自主权，让工程师用原型或文档验证分歧，允许结论不确定。 |
| EA96DB05 | 2021-03-24 | 播客专访 · 节目发行账号 | [Lauren Tan on Manager vs. Individual Contributor — single-threaded](<https://dev.to/single-threaded/lauren-tan-on-manager-vs-individual-contributor>) | 从个人贡献者转管理再回工程岗，节目页含收听入口。 |
| EF2ED268 | 2021-12 | 技术会议 · 官方议程 | [React 18 Keynote — React Conf 2021](<https://conf.reactjs.org/stage>) | 与 Andrew Clark、Juan Tejada 和 Ricky Hanlon 合讲，不要将整场内容都归给她。 |
| E5F8AD17 | 2024-05 | 技术会议 · 官方回顾与录像 | [State of React — React Conf 2024 Day 1 Keynote](<https://react.dev/blog/2024/05/22/react-conf-2024-recap>) | Lauren 负责 React 生态现状段落，当天编译器内部原理深挖由其他讲者完成。 |
| E7D4481D | 2024-05 | 技术会议 · 主办方场次页 | [Forget About Memo — React Conf 2024](<https://conf2024.react.dev/talks/5>) | 讲解实际使用 React Compiler 及自动记忆化。 |
| E370B993 | 2024-05 | 技术会议 · 主办方议程 | [React team Q&A — React Conf 2024](<https://conf2024.react.dev/talks>) | 列入首日 React 团队问答嘉宾，多人共同参与。 |
| E6F5F7F4 | 2025-10-07 | 技术会议 · 官方回顾与录像 | [React Compiler 1.0 keynote — React Conf 2025](<https://react.dev/blog/2025/10/16/react-conf-2025-recap>) | 在首日主题演讲公布 React Compiler 1.0，包括 lint 与渐进迁移。 |
| E730E899 | 2025-10 | 技术会议 · 官方议程 | [React team Q&A — React Conf 2025](<https://conf.react.dev/agenda>) | 多人问答嘉宾。 |
| E45D1F0E | 2025-10 | 视频线索 · 引文可见／未取得原视频正文 | [React Conf 2025 — team interview](<https://www.youtube.com/watch?v=NJUXAWTuaTo>) | 二手资料指向此采访，未据此推演新的设计动机。 |
| E8C94CA3 | 2024-10-21 | React 技术文章 · 独立署名 | [React Compiler Beta Release](<https://react.dev/blog/2024/10/21/react-compiler-beta-release>) | 公开工作组、引导渐进采用，并提供由编译器支持的 ESLint 检查。 |
| EC2A656D | 2025-04-21 | React 技术文章 · 与 Mofei Zhang 合著 | [React Compiler RC](<https://fa.react.dev/blog/2025/04/21/react-compiler-rc>) | 团队因出现误报而临时关闭一项默认校验。英文主站原地址现跳转至 1.0，此官方镜像保留 RC 英文正文和双人署名。 |
| EC76280D | 2025-10-07 | React 技术文章 · 与 Joe Savona、Mofei Zhang 合著 | [React Compiler v1.0](<https://react.dev/blog/2025/10/07/react-compiler-1>) | 用真实部署、增量采用和静态检查推进发布，回顾在前轮验证基础上重写编译器表示。 |
| EF98C7B2 | 2024-04-11 | React 工作组公告 · 账号发帖 | [React Compiler Experimental Release Strategy](<https://github.com/reactwg/react-compiler/discussions/1>) | React Compiler 工作组 #1。由应用到库再到稳定版，按正确性、性能、开发体验征集证据。 |
| E6F1DDE4 | 2024-04-11 | React 工作组公告 · 账号发帖 | [Introducing React Compiler](<https://github.com/reactwg/react-compiler/discussions/5>) | React Compiler 工作组 #5。阐释自动记忆化、现有 React 规则和适用范围。 |
| E7B0E1BB | 2024-04-23 | React 工作组公告 · 账号发帖 | [Debugging](<https://github.com/reactwg/react-compiler/discussions/7>) | React Compiler 工作组 #7。临时局部禁用编译，再移除禁用以确认缺陷重现，随后报告最小复现。 |
| E01BC469 | 2024-04-30 | React 工作组公告 · 账号发帖 | [Successfully rolling out the compiler to your codebase](<https://github.com/reactwg/react-compiler/discussions/8>) | React Compiler 工作组 #8。讨论为工程实践设计的渐进上线步骤。 |
| EE4AFFDE | 2024-05-08 | React 工作组公告 · 账号发帖 | [Joining the Working Group](<https://github.com/reactwg/react-compiler/discussions/9>) | React Compiler 工作组 #9。介绍工作组和加入方式，后补充公开参与信息。 |
| E2019AF8 | 2026-04-14 | 开源工程／资料 · 账号项目 | [poteto/how](<https://github.com/poteto/how>) | 按问题复杂度决定是否多角度探索，解释与批评是两种模式。 日期为建仓日。 |
| E34EF4F2 | 2026-07-30 | 开源工程／资料 · 账号项目 | [poteto/verification-skill-example](<https://github.com/poteto/verification-skill-example>) | 虚构的大型桌面应用验证资料，约 30 个行为功能文件，驱动 CLI 有意省略，不可声称能直接运行。 日期为建仓日。 |
| E9E47A56 | 2026-02-22 | 开源工程／资料 · 账号项目 | [poteto/noodle](<https://github.com/poteto/noodle>) | 以 Go 实现基于技能的 agent 编排，是相关独立项目。 日期为建仓日。 |
| E016C323 | 2026-02-27 | 开源工程／资料 · 账号项目 | [poteto/brainmaxxing](<https://github.com/poteto/brainmaxxing>) | 以 Markdown/Obsidian 仓库存储跨会话经验，通过反思、回看、清理逐步修订技能。 日期为建仓日。 |
| E1B266D2 | 2017-03-15 | 开源工程／资料 · 账号项目 | [poteto/hiring-without-whiteboards](<https://github.com/poteto/hiring-without-whiteboards>) | 创立并接受社区投稿的面试方式名录。作者收集符合实际工作技能的面试样例，条目本身来自多人。 日期为建仓日。 |
| E39DE95A | 2016-11-29 | 开源工程／资料 · 账号项目 | [poteto/ember-workshop](<https://github.com/poteto/ember-workshop>) | 作者的 Ember 中级实践工作坊资料。 日期为建仓日。 |
| E3AE1DA7 | 2015-11-26 | 开源工程／资料 · 账号项目 | [poteto/component-best-practices](<https://github.com/poteto/component-best-practices>) | 组件最佳实践演讲的示例代码。 日期为建仓日。 |
| E9437DD5 | 2015-09-18 | 开源工程／资料 · 账号项目 | [poteto/e4e-2015](<https://github.com/poteto/e4e-2015>) | engineers4engineers 会议笔记，收录他人讲述的内容。 日期为建仓日。 |
| E7212B16 | 2016-09-01 | 开源工程／资料 · 账号项目 | [poteto/elixirconf-2016](<https://github.com/poteto/elixirconf-2016>) | ElixirConf 2016 汇总，包括其他讲者内容。 日期为建仓日。 |
| E211E30D | 2017-09-07 | 开源工程／资料 · 账号项目 | [poteto/elixirconf-2017](<https://github.com/poteto/elixirconf-2017>) | ElixirConf 2017 汇总，包括其他讲者内容。 日期为建仓日。 |
| E4FEEF36 | 2015-03-04 | 开源工程／资料 · 账号项目 | [poteto/emberconf-2015](<https://github.com/poteto/emberconf-2015>) | EmberConf 2015 资料链接，属于策展。 日期为建仓日。 |
| E1445617 | 2016-03-29 | 开源工程／资料 · 账号项目 | [poteto/emberconf-2016](<https://github.com/poteto/emberconf-2016>) | EmberConf 2016 资料链接，属于策展。 日期为建仓日。 |
| EBB9DF66 | 2017-03-27 | 开源工程／资料 · 账号项目 | [poteto/emberconf-2017](<https://github.com/poteto/emberconf-2017>) | EmberConf 2017 资料链接，属于策展。 日期为建仓日。 |
| E9A2AAB1 | 2020-08-20 | 开源工程／资料 · 账号项目 | [poteto/rustconf-2020](<https://github.com/poteto/rustconf-2020>) | RustConf 2020 链接汇集，接受共同完善。 日期为建仓日。 |
| EF26A411 | 2020-12-21 | React 技术文章 · 四人共同署名 | [Introducing Zero-Bundle-Size React Server Components](<https://legacy.reactjs.org/blog/2020/12/21/data-fetching-with-react-server-components.html>) | 公开当时的研究演示、数据获取方式及局限，同一主题在作者公开视频单中有录像。 |
| E2572C04 | 2022-06-15 | React 技术文章 · 十三人共同署名 | [React Labs: What We’ve Been Working On — June 2022](<https://legacy.reactjs.org/blog/2022/06/15/react-labs-what-we-have-been-working-on-june-2022.html>) | 团队说明研究存在弯路，介绍基于实验反馈的服务器组件设计变更，列出仍未定案的课题。 |
| E9E19F1E | 2023-03-22 | React 技术文章 · 八人共同署名 | [React Labs: What We’ve Been Working On — March 2023](<https://react.dev/blog/2023/03/22/react-labs-what-we-have-been-working-on-march-2023>) | 团队披露服务器组件、新数据获取和 React Forget 等多项研究进展。 |
| EEED748E | 日期不详 | 公开索引 · 本人 Gist 指向的片单 | [Talks by Lauren Tan (@potetotes) — playlist](<https://www.youtube.com/playlist?list=PLan19OJ97cWgibOzz2dI1O9k0BgWoZ31H>) | 网页标示 19 个视频，可列出 18 个公开视频的标题与 ID，均核读公开播放器元数据。剩余 1 个未识别，无法判定其状态。 |
| EA187DE7 | 2021-12-09 | 作者片单视频 · 播放器元数据 | [React 18 Keynote](<https://www.youtube.com/watch?v=FZ0cG47msEk>) | 由 React Conf 上传，日期为视频发布日。同题演讲在个人站或 Speaker Deck 的资料属另一载体。 |
| E537BFB7 | 2020-12-21 | 作者片单视频 · 播放器元数据 | [Data Fetching with React Server Components](<https://www.youtube.com/watch?v=TQQPAU21ZUw>) | 由 Meta Open Source 上传，日期为视频发布日。同题演讲在个人站或 Speaker Deck 的资料属另一载体。 |
| E65B2888 | 2019-12-19 | 作者片单视频 · 播放器元数据 | [Just Use Any - How to Win Colleagues and Influence Your Boss - Lauren Tan](<https://www.youtube.com/watch?v=p5Hwb1YbNMY>) | 由 SitePen 上传，日期为视频发布日。同题演讲在个人站或 Speaker Deck 的资料属另一载体。 |
| E0DB18FE | 2020-02-17 | 作者片单视频 · 播放器元数据 | [Lauren Tan: Just Use Any ... Typed Javascript \| js.la January 2020](<https://www.youtube.com/watch?v=ZWhrlOWjbqU>) | 由 js.la 上传，日期为视频发布日。同题演讲在个人站或 Speaker Deck 的资料属另一载体。 |
| E03EC566 | 2018-11-28 | 作者片单视频 · 播放器元数据 | [dotJS 2018 - Lauren Tan - Learning to Love Type Systems](<https://www.youtube.com/watch?v=cj07Fwzamy0>) | 由 dotconferences 上传，日期为视频发布日。同题演讲在个人站或 Speaker Deck 的资料属另一载体。 |
| EF62201F | 2018-09-20 | 作者片单视频 · 播放器元数据 | [Lauren Tan - Swipe Left, Uncaught TypeError: Learning to Love Type Systems](<https://www.youtube.com/watch?v=CPECnlUwk-c>) | 由 Real World React 上传，日期为视频发布日。同题演讲在个人站或 Speaker Deck 的资料属另一载体。 |
| ECD65A41 | 2018-08-22 | 作者片单视频 · 播放器元数据 | [Lauren Tan - Swipe Left, Uncaught TypeError: Learning to Love Type Systems](<https://www.youtube.com/watch?v=y3uXazpAdwo>) | 由 ReactRally 上传，日期为视频发布日。同题演讲在个人站或 Speaker Deck 的资料属另一载体。 |
| E61306C6 | 2017-10-23 | 作者片单视频 · 播放器元数据 | [Monoliths to Services with Elixir and Phoenix - lecture by Lauren Tan - Code Europe Spring 2017](<https://www.youtube.com/watch?v=g2ATsmnkjbs>) | 由 Code Europe 上传，日期为视频发布日。同题演讲在个人站或 Speaker Deck 的资料属另一载体。 |
| E84FE15F | 2017-03-23 | 作者片单视频 · 播放器元数据 | [From Front End to Full Stack with Elixir & Phoenix - Lauren Tan](<https://www.youtube.com/watch?v=zlZdOwAWcbo>) | 由 Erlang Solutions 上传，日期为视频发布日。同题演讲在个人站或 Speaker Deck 的资料属另一载体。 |
| E0FC92D7 | 2017-04-08 | 作者片单视频 · 播放器元数据 | [EmberConf 2017: Confessions of an Ember Addon Author by Lauren Elizabeth Tan](<https://www.youtube.com/watch?v=ln_DvmQsvis>) | 由 Ember Videos 上传，日期为视频发布日。同题演讲在个人站或 Speaker Deck 的资料属另一载体。 |
| EC5A6197 | 2016-09-27 | 作者片单视频 · 播放器元数据 | [ElixirConf 2016 - From Front End to Full Stack with Elixir and Phoenix by Lauren Tan](<https://www.youtube.com/watch?v=r4ulu8wo_GI>) | 由 Confreaks 上传，日期为视频发布日。同题演讲在个人站或 Speaker Deck 的资料属另一载体。 |
| EB95DC68 | 2016-08-25 | 作者片单视频 · 播放器元数据 | [Lauren Tan: I Can Write My App With No Handlebars](<https://www.youtube.com/watch?v=2VQNK_sO9pQ>) | EmberATX 发布的 Austin 版，作者场次 Gist 仅写了聚会名，自建站未逐条列出该场。 |
| E5CA544D | 2016-09-16 | 作者片单视频 · 播放器元数据 | [EmberCamp London 2016: I Can Write My App with No Handlebars by Lauren Tan](<https://www.youtube.com/watch?v=ZpM4cV7rfj0>) | 由 Ember Videos 上传，日期为视频发布日。同题演讲在个人站或 Speaker Deck 的资料属另一载体。 |
| EBB9BD0D | 2016-04-15 | 作者片单视频 · 播放器元数据 | [EmberConf 2016: Idiomatic Ember: Sweet Spot of Performance and Productivity by Lauren Elizabeth Tan](<https://www.youtube.com/watch?v=lP9ap-AKBAM>) | 由 Ember Videos 上传，日期为视频发布日。同题演讲在个人站或 Speaker Deck 的资料属另一载体。 |
| ED4DB60D | 2015-03-09 | 作者片单视频 · 播放器元数据 | [EMBERCONF 2015 - AMBITIOUS UX FOR AMBITIOUS APPS](<https://www.youtube.com/watch?v=TlU0m18Pr-Y>) | 由 Confreaks 上传，日期为视频发布日。同题演讲在个人站或 Speaker Deck 的资料属另一载体。 |
| EB625751 | 2015-12-05 | 作者片单视频 · 播放器元数据 | [Global Ember Meetup – Component Best Practices by Lauren Tan](<https://www.youtube.com/watch?v=9fcH61sRb7w>) | Lauren 自己上传关于 Ember 组件设计的演示，与 component-best-practices 示例仓库同题。 |
| EB7C583C | 2016-09-05 | 作者片单视频 · 播放器元数据 | [ember and chill #programming](<https://www.youtube.com/watch?v=di0YvHNhAk8>) | Lauren 自己上传的 Ember 短片，仅作为独立发布物记录，未用来解释 pstack。 |
| ECDF6D53 | 2018-12-19 | 作者片单视频 · 播放器元数据 | [Lauren Tan - Building the World's Largest Studio at Netflix](<https://www.youtube.com/watch?v=5_Xj7okmauc>) | 由 Ruby Australia 上传，日期为视频发布日。同题演讲在个人站或 Speaker Deck 的资料属另一载体。 |


### Lauren 署名的 pstack PR（186）

日期用 UTC 合入日或关闭日。已合入附确切提交；未合入的讨论保留其提案状态。

| 记录 ID | 日期 | 来源与核对状态 | 条目／原始入口 | 提要 |
| --- | --- | --- | --- | --- |
| PR73 | 2026-05-23 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#73 Add pstack plugin](<https://github.com/cursor/plugins/pull/73>) · [合入提交](<https://github.com/cursor/plugins/commit/1fcd4d626199fd8c018c9aa499e2153782a89cf7>) | 首发声明列出路由、10 项工作流、17 项原则和一个子代理，外部团队工具是可选配合项。 |
| PR75 | 2026-05-23 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#75 pstack: complete README skills table](<https://github.com/cursor/plugins/pull/75>) · [合入提交](<https://github.com/cursor/plugins/commit/baffd4c7e4499a03ea84c5df5ff726ed93f6f358>) | 补全公开 README 中的技能表。 |
| PR76 | 2026-05-23 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#76 pstack: add usage examples to README](<https://github.com/cursor/plugins/pull/76>) · [合入提交](<https://github.com/cursor/plugins/commit/3dd382f4dbf3753ea5c5fac0935bb5a8a0789021>) | 加入可直接观察输入、路由和预期产物的用例。 |
| PR77 | 2026-05-24 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#77 pstack: simplify the feature README example](<https://github.com/cursor/plugins/pull/77>) · [合入提交](<https://github.com/cursor/plugins/commit/b8f2564c2e8da66b331c1dd63c2a2925d6739961>) | 简化功能开发示例，降低上手门槛。 |
| PR78 | 2026-05-24 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#78 pstack: add figure-it-out and show-me-your-work skills](<https://github.com/cursor/plugins/pull/78>) · [合入提交](<https://github.com/cursor/plugins/commit/35f33923cde39e9c27d68d95517e4e4e83719c7c>) | 无匹配手册的复杂任务先定义可证伪的完成条件，用独立的 TSV 记录决定、理由和证据。 |
| PR79 | 2026-05-25 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#79 pstack: harden show-me-your-work log.sh (formula-injection + mkdir -p) and shorten skill descriptions](<https://github.com/cursor/plugins/pull/79>) · [合入提交](<https://github.com/cursor/plugins/commit/11ecc12a3ffc037b4ef3b64de2be449668e8afc7>) | 修复决策日志写入的边缘情况并收短技能描述。 |
| PR80 | 2026-05-25 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#80 pstack: add figure-it-out and show-me-your-work to README examples](<https://github.com/cursor/plugins/pull/80>) · [合入提交](<https://github.com/cursor/plugins/commit/a9e675642ea4297553a4d8c23f5d8a5b004f6626>) | 将自拟工作流和决策日志补入用户示例。 |
| PR81 | 2026-05-26 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#81 pstack: add refactoring playbook](<https://github.com/cursor/plugins/pull/81>) · [合入提交](<https://github.com/cursor/plugins/commit/f18ffc1bd6b41a017ab97c53debcf140a8f754fd>) | 为行为不变的结构调整增加单独手册。 |
| PR82 | 2026-05-26 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#82 Add pstack to the root README plugins list](<https://github.com/cursor/plugins/pull/82>) · [合入提交](<https://github.com/cursor/plugins/commit/ee7ed916fcfd282d655db9092a85edb5aaaad261>) | 把插件列入总仓库首页。 |
| PR83 | 2026-05-26 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#83 pstack: add session-pickup and trace-forensics playbooks](<https://github.com/cursor/plugins/pull/83>) · [合入提交](<https://github.com/cursor/plugins/commit/bbc0d75eb2f115124f6fbe9e5c8f27f579779345>) | 支持中途接手会话以及分析已经采集的性能记录。 |
| PR84 | 2026-05-26 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#84 pstack: add build-the-lever principle](<https://github.com/cursor/plugins/pull/84>) · [合入提交](<https://github.com/cursor/plugins/commit/7b1c32e4c3427c30ad2595630ed74815c52fe4e9>) | 重复劳动先手做几次学会规律，再制作可摊薄成本的工具。 |
| PR85 | 2026-05-26 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#85 pstack: refresh README playbooks (full list as a table)](<https://github.com/cursor/plugins/pull/85>) · [合入提交](<https://github.com/cursor/plugins/commit/7dddd9bcfe5f53136ee4d9a8377da96a4860ef4a>) | 用表格展示完整手册目录。 |
| PR86 | 2026-05-26 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#86 pstack: bump version to 0.2.0](<https://github.com/cursor/plugins/pull/86>) · [合入提交](<https://github.com/cursor/plugins/commit/21327bee99f30a73758c99f6c6459571bc9f6e98>) | 将发布元数据更新至 0.2.0。 |
| PR87 | 2026-05-26 | GitHub PR · @poteto · 已关闭未合入 · GitHub API 完整提案正文 | [#87 pstack: sharpen bug-fix into a binary-search hypothesis loop](<https://github.com/cursor/plugins/pull/87>) | 与随后合入的 #88 重复，未独立入主线。 |
| PR88 | 2026-05-26 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#88 pstack: bug-fix binary-search hypothesis loop](<https://github.com/cursor/plugins/pull/88>) · [合入提交](<https://github.com/cursor/plugins/commit/8d7ca2653dfe8632f02a33c426df28c064ca41be>) | 将排错改为逐步排除竞争假设的实验，必要时构造复现条件，PR 记录两组盲测。 |
| PR89 | 2026-05-27 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#89 show-me-your-work: add cross-model review of the trail](<https://github.com/cursor/plugins/pull/89>) · [合入提交](<https://github.com/cursor/plugins/commit/47f3df82728f0df2233ed9d773ba0fba74cd79e3>) | 三轮实验中真正启动审查者为 1/3、2/3、1/3。署名要求增加漏审的可见性，最后一轮仍有漏审。 |
| PR90 | 2026-05-27 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#90 pstack: bump version to 0.3.0](<https://github.com/cursor/plugins/pull/90>) · [合入提交](<https://github.com/cursor/plugins/commit/6f2e0c63189ce3b661040153d82a32a2038560ba>) | 将发布元数据更新至 0.3.0。 |
| PR91 | 2026-05-28 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#91 pstack: build-the-lever can be a skill your subagents follow](<https://github.com/cursor/plugins/pull/91>) · [合入提交](<https://github.com/cursor/plugins/commit/65f4dacee2ed677a295de8d295b889bbfe2ad27c>) | 可复用杠杆也能是一份供多个子代理照做的技能。作者账户在评论中记录曾关闭、经扇出实验后重新打开。 |
| PR93 | 2026-05-28 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#93 pstack: bump version to 0.4.0](<https://github.com/cursor/plugins/pull/93>) · [合入提交](<https://github.com/cursor/plugins/commit/9da4009e1278994a5623f23c262f8bde55830598>) | 将发布元数据更新至 0.4.0。 |
| PR98 | 2026-05-29 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#98 pstack: update Opus 4.7 references to 4.8](<https://github.com/cursor/plugins/pull/98>) · [合入提交](<https://github.com/cursor/plugins/commit/ec44aed93cda65227954d46c75be3a2f218144a3>) | 调整当时的默认模型版本。 |
| PR99 | 2026-05-28 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#99 pstack: architect usage-first design (caller's usage as the spec)](<https://github.com/cursor/plugins/pull/99>) · [合入提交](<https://github.com/cursor/plugins/commit/0fe5b8a0952fd8888f9068f0693099ae74d25902>) | 先写快速上手示例和真实调用处，再反推出类型与接口。 |
| PR100 | 2026-05-29 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#100 pstack: interrogate gains a multi-model code-quality lens](<https://github.com/cursor/plugins/pull/100>) · [合入提交](<https://github.com/cursor/plugins/commit/939812915e8a1c2359b0ea8d93fee7c29c41f60e>) | 在交付前质询中加入多模型对代码质量的判断。 |
| PR101 | 2026-05-29 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#101 pstack: bump version to 0.5.0](<https://github.com/cursor/plugins/pull/101>) · [合入提交](<https://github.com/cursor/plugins/commit/bb3e1656658b12f0b1f2f1aa868449b678779487>) | 将发布元数据更新至 0.5.0。 |
| PR102 | 2026-05-29 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#102 pstack: build-the-lever defaults to building the tool for any non-trivial work](<https://github.com/cursor/plugins/pull/102>) · [合入提交](<https://github.com/cursor/plugins/commit/ba7781cce69f65bf3edc0e789d28233d9e967f96>) | 将一次性但不简单的任务纳入工具化：审核者可以重跑。18 次盲测中小型一次性任务可重跑工具 0/3→2/3，正确性无变化。 |
| PR103 | 2026-05-29 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#103 pstack: frame reply impact for the consumer and the maintainer](<https://github.com/cursor/plugins/pull/103>) · [合入提交](<https://github.com/cursor/plugins/commit/c532aa167cdbceb3440706ceacea2361e4d395df>) | 回复同时说明用户看见的变化和维护者负责的变化。 |
| PR104 | 2026-05-29 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#104 pstack: bump to 0.6.0 and refresh README](<https://github.com/cursor/plugins/pull/104>) · [合入提交](<https://github.com/cursor/plugins/commit/683cdbda983ea8be4b766ac3fe94b7b88e7f75ad>) | 将发布元数据更新至 0.6.0。 |
| PR105 | 2026-05-30 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#105 pstack: concision pass on why and poteto-mode](<https://github.com/cursor/plugins/pull/105>) · [合入提交](<https://github.com/cursor/plugins/commit/f7e01457bba4499be1ce302484e4225f9a3c9eca>) | 精简历史调查及路由器文本。 |
| PR106 | 2026-05-30 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#106 pstack: concision pass on how, interrogate, architect, reflect](<https://github.com/cursor/plugins/pull/106>) · [合入提交](<https://github.com/cursor/plugins/commit/c8402bc8e3673b973719fe3acc2c4837fef34f86>) | 精简机制解释、质询、架构设计和复盘文本。 |
| PR114 | 2026-06-05 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#114 pstack: fold enforcement-strength rung into encode-lessons-in-structure](<https://github.com/cursor/plugins/pull/114>) · [合入提交](<https://github.com/cursor/plugins/commit/64fe0147d32e0c05d2953501ddf9ff65ebcadc54>) | 原拟单列的原则在 A/B 中无额外提升，只把有差异的约束强度梯度并入已有原则。 |
| PR115 | 2026-06-06 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#115 pstack: add pause-safely playbook](<https://github.com/cursor/plugins/pull/115>) · [合入提交](<https://github.com/cursor/plugins/commit/2f3a47e6c404daa4bd24e8a0686751be39ed889b>) | 在暂停前保留一致、可恢复的检查点。 |
| PR116 | 2026-06-06 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#116 pstack: sync skeptical-reviewer trigger + arena routing](<https://github.com/cursor/plugins/pull/116>) · [合入提交](<https://github.com/cursor/plugins/commit/97d645a601330acf0257e51ce646aa497855c35f>) | 允许有证据地驳回复查意见，存在真正不同的实现形状时引入竞选。 |
| PR117 | 2026-06-06 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#117 pstack: bump version to 0.7.0](<https://github.com/cursor/plugins/pull/117>) · [合入提交](<https://github.com/cursor/plugins/commit/881e794248cd8d3855807abd7e48f2083809d175>) | 将发布元数据更新至 0.7.0。 |
| PR121 | 2026-06-06 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#121 pstack: per-role model configuration via /setup-pstack](<https://github.com/cursor/plugins/pull/121>) · [合入提交](<https://github.com/cursor/plugins/commit/6605d7adc3d4733b87273158c4cc49ae184409ab>) | 按职责配置模型，允许不同用户按可访问模型选择，缺省配置仍可工作。 |
| PR122 | 2026-06-06 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#122 pstack: self-unblock empirical forks with a sketch instead of asking](<https://github.com/cursor/plugins/pull/122>) · [合入提交](<https://github.com/cursor/plugins/commit/318e8f74ccc316b5f53e058de03fd1978ba5e041>) | 运行一次低成本原型即可回答的分歧由代理实验，偏好和产品判断交由人决定。 |
| PR123 | 2026-06-06 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#123 pstack: add 'sequence work into verifiable units' principle](<https://github.com/cursor/plugins/pull/123>) · [合入提交](<https://github.com/cursor/plugins/commit/27daaa309189aabce2dcaa2554cc940d65749a25>) | 将工作排序成可独立验证的小单元。 |
| PR124 | 2026-06-06 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#124 pstack: shape refactoring commits before opening the PR](<https://github.com/cursor/plugins/pull/124>) · [合入提交](<https://github.com/cursor/plugins/commit/91707573f17bde34e376f772ef4dd8f504747cb6>) | 在开 PR 前把重构组织成可检查的提交。 |
| PR125 | 2026-06-07 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#125 pstack: bump version to 0.9.0](<https://github.com/cursor/plugins/pull/125>) · [合入提交](<https://github.com/cursor/plugins/commit/a5cda8b561bb6536e880481734199a568cb647f4>) | 将发布元数据更新至 0.9.0。 |
| PR126 | 2026-06-07 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#126 pstack: sync README with shipped principles and playbooks](<https://github.com/cursor/plugins/pull/126>) · [合入提交](<https://github.com/cursor/plugins/commit/74dd2291e8e37b12fd6dc49b2acbd655c6bdaf12>) | 根据实际已发布目录校对 README。 |
| PR127 | 2026-06-07 | GitHub PR · @poteto · 已关闭未合入 · GitHub API 完整提案正文 | [#127 pstack: add the teach skill](<https://github.com/cursor/plugins/pull/127>) | 早期教学技能提案关闭，随后由 #153 发布。 |
| PR131 | 2026-06-14 | GitHub PR · @poteto · 已关闭未合入 · GitHub API 完整提案正文 | [#131 poteto-mode: add the Hillclimb playbook](<https://github.com/cursor/plugins/pull/131>) | 早期 hillclimb 提案关闭，被 #132 替换。 |
| PR132 | 2026-06-14 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#132 poteto-mode: add the Hillclimb playbook and tighten Autonomous run stop semantics](<https://github.com/cursor/plugins/pull/132>) · [合入提交](<https://github.com/cursor/plugins/commit/b64f02a456924867d0d293cdb2f94eaecd25b50a>) | 固定度量与实验装置，每回合只改一个因素，记录收益或回退，无人值守的完成条件单列。 |
| PR133 | 2026-06-14 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#133 pstack: bump to 0.9.1 and list the hillclimb playbook in the README](<https://github.com/cursor/plugins/pull/133>) · [合入提交](<https://github.com/cursor/plugins/commit/cfd81b3961ef5fddc90e9f2994fa1c87cd454e61>) | 更新版本和 README 中的 hillclimb 条目。 |
| PR135 | 2026-06-17 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#135 pstack: add recall and blast-radius skills](<https://github.com/cursor/plugins/pull/135>) · [合入提交](<https://github.com/cursor/plugins/commit/e46364b8be46000b7df0f260550cd712afbb8d36>) | 新增查回会话经验以及追踪改动影响面的技能。 |
| PR137 | 2026-06-24 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#137 pstack: add Benny issue automation pack](<https://github.com/cursor/plugins/pull/137>) · [合入提交](<https://github.com/cursor/plugins/commit/0452e08a314c03621ec5ac1324f1ad1dd824f1a4>) | 加入 Benny 的 issue 自动化包，区分工作流和运行所需外部环境。 |
| PR142 | 2026-07-08 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#142 pstack: route composer slots to grok-4.5-fast-xhigh](<https://github.com/cursor/plugins/pull/142>) · [合入提交](<https://github.com/cursor/plugins/commit/dc2fae6625a268361243ca044eb5af141c124704>) | 更新历史代码工作角色的默认模型。 |
| PR143 | 2026-07-08 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#143 pstack: route hardest tasks to claude-fable-5-thinking-max](<https://github.com/cursor/plugins/pull/143>) · [合入提交](<https://github.com/cursor/plugins/commit/9b80b5349872b2a3404be58bd9236cc9b83833bb>) | 更新历史高难度任务的默认模型。 |
| PR144 | 2026-07-09 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#144 pstack: make poteto-mode a sticky mode with a conditional reminder](<https://github.com/cursor/plugins/pull/144>) · [合入提交](<https://github.com/cursor/plugins/commit/0dda29e839d15464a137af9935665a5a47ee09b8>) | 记录会话持续模式的早期实现，可与当前界面行为对照。 |
| PR147 | 2026-07-11 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#147 pstack: add model-the-domain principle; true up README](<https://github.com/cursor/plugins/pull/147>) · [合入提交](<https://github.com/cursor/plugins/commit/a8145426e541afa424a403e3866496216c1b8142>) | 引入领域建模原则，并校准说明。 |
| PR148 | 2026-07-11 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#148 pstack: lead the README with the two-step quickstart](<https://github.com/cursor/plugins/pull/148>) · [合入提交](<https://github.com/cursor/plugins/commit/9251b2666bc9876396825c1f0df5685dbdaaddb5>) | 将两步快速开始放到首页开头。 |
| PR149 | 2026-07-11 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#149 pstack: give poteto-mode a human display name](<https://github.com/cursor/plugins/pull/149>) · [合入提交](<https://github.com/cursor/plugins/commit/9d2a3f2d12bbe0dca3e61bbc0e9dbfe2df09fb56>) | 提升路由器的人类可读名称。 |
| PR150 | 2026-07-12 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#150 pstack: add create-verification-skill and maintain-verification-skill](<https://github.com/cursor/plugins/pull/150>) · [合入提交](<https://github.com/cursor/plugins/commit/e42d29fd5c8fe4f13e3bee7f53b35f410f65aee8>) | 为项目生成、执行、维护真实用户路径的验证技能，PR 记录在四个项目上的云代理验证。 |
| PR151 | 2026-07-12 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#151 maintain-verification-skill: cleanup granularity, re-doctor, evidence checks](<https://github.com/cursor/plugins/pull/151>) · [合入提交](<https://github.com/cursor/plugins/commit/6714489fa233263f00e419f6cfc4759b07c81056>) | 增加清理粒度、环境复检和证据完整性要求。 |
| PR152 | 2026-07-12 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#152 pstack: add the teach skill; bump to 0.11.1](<https://github.com/cursor/plugins/pull/152>) · [合入提交](<https://github.com/cursor/plugins/commit/20bdb6cdfdd8ffa683befe62d76104e5654c861d>) | 版本及发布安排，教学技能的正式实现见 #153。 |
| PR153 | 2026-07-12 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#153 pstack: add the teach skill (compose how + why into one explanation)](<https://github.com/cursor/plugins/pull/153>) · [合入提交](<https://github.com/cursor/plugins/commit/8f008c41981dca484d5beaf688d3aa2ea4ecf89b>) | 将机制 how 和历史 why 合成面向学习者的解释。 |
| PR154 | 2026-07-12 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#154 pstack: bump version to 0.11.2](<https://github.com/cursor/plugins/pull/154>) · [合入提交](<https://github.com/cursor/plugins/commit/a29f5a8ca161b1de4ffc5484454958bebc04eaa5>) | 将发布元数据更新至 0.11.2。 |
| PR155 | 2026-07-13 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#155 poteto-mode: give the perf playbook its eight strategy families](<https://github.com/cursor/plugins/pull/155>) · [合入提交](<https://github.com/cursor/plugins/commit/f4d9e39d979815fee68af6398c693144d5d38521>) | 明确性能实验的八类可检验方向。 |
| PR156 | 2026-07-14 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#156 pstack: parity sweep with the private skill tree](<https://github.com/cursor/plugins/pull/156>) · [合入提交](<https://github.com/cursor/plugins/commit/3fe2823ce17c1656c222d4b7c59d3f82fbf20143>) | 对齐非公开工作树与公开版，发现性能基线敏感性等缺失，只可核验公开移入内容。 |
| PR158 | 2026-07-19 | GitHub PR · @poteto · 已关闭未合入 · GitHub API 完整提案正文 | [#158 pstack: strengthen blinded eval bakeoffs](<https://github.com/cursor/plugins/pull/158>) | 未合入的早期盲评设计提案，12 月的已发布评测规范另见 #1422。 正文带 agent 草拟标记。 |
| PR162 | 2026-07-22 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#162 fix-root-causes: paragraph-long workaround comments are a tell](<https://github.com/cursor/plugins/pull/162>) · [合入提交](<https://github.com/cursor/plugins/commit/fe77e7792d99b57dd6ad6281022791d7ef2db266>) | 把冗长的绕路说明当作检查根因的线索。 正文带 agent 草拟标记。 |
| PR163 | 2026-07-22 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#163 pstack: honor inherit-parent / auto (omit Task model)](<https://github.com/cursor/plugins/pull/163>) · [合入提交](<https://github.com/cursor/plugins/commit/63432f3196d77c3a04425d65d988819fe89069ff>) | 明确模型配置可继承父会话。 正文带 agent 草拟标记。 |
| PR164 | 2026-07-22 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#164 pstack: add public usage tutorial](<https://github.com/cursor/plugins/pull/164>) · [合入提交](<https://github.com/cursor/plugins/commit/02c03a9deddad3aef581da053cecf9603b8caba1>) | 增加正式的公开使用教程。 正文带 agent 草拟标记。 |
| PR165 | 2026-07-22 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#165 pstack: default panels to fable/sol/grok](<https://github.com/cursor/plugins/pull/165>) · [合入提交](<https://github.com/cursor/plugins/commit/e1007b141f5574a340460414a23f5e18f56c3121>) | 更新历史评议席位。 正文带 agent 草拟标记。 |
| PR166 | 2026-07-22 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#166 pstack: explorers default to grok](<https://github.com/cursor/plugins/pull/166>) · [合入提交](<https://github.com/cursor/plugins/commit/03e087aebe707ddeed6ba6d13880d50e23e6bed6>) | 更新历史探索角色默认值。 正文带 agent 草拟标记。 |
| PR167 | 2026-07-23 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#167 pstack: cut model-config prose to its definition sites](<https://github.com/cursor/plugins/pull/167>) · [合入提交](<https://github.com/cursor/plugins/commit/04166ac89136d36de2a87f24429e6cc307594953>) | 只在模型配置真正定义处保留说明。 正文带 agent 草拟标记。 |
| PR169 | 2026-07-26 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#169 pstack: add Opus 5 xhigh as fourth panel candidate](<https://github.com/cursor/plugins/pull/169>) · [合入提交](<https://github.com/cursor/plugins/commit/d45ad028b7d50fca8550a33e7b40842e67fea284>) | 历史评审组增加一个不同候选席位。 正文带 agent 草拟标记。 |
| PR170 | 2026-07-26 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#170 Clarify ownership of autonomous run discoveries](<https://github.com/cursor/plugins/pull/170>) · [合入提交](<https://github.com/cursor/plugins/commit/ba7b5907843e1e21ec692418c180e1f912cbf7d3>) | 确认无人值守任务中发现的新工作由谁负责。 正文带 agent 草拟标记。 |
| PR172 | 2026-07-31 | GitHub PR · @poteto · 已关闭未合入 · GitHub API 完整提案正文 | [#172 pstack: inline playbook principle rules, keep leaves as deep references](<https://github.com/cursor/plugins/pull/172>) | 未合入的原则内联与资料分层提案，评论记录暂缓。 |
| PR174 | 2026-07-27 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#174 feat(pstack): teach constructive type modeling](<https://github.com/cursor/plugins/pull/174>) · [合入提交](<https://github.com/cursor/plugins/commit/91be0f994b5de7a75f4d6f2b3b00958126d9195e>) | 设计合法状态的构造方式，以类型限制错误状态。 正文带 agent 草拟标记。 |
| PR175 | 2026-07-29 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#175 pstack: add architect-only interface depth guidance](<https://github.com/cursor/plugins/pull/175>) · [合入提交](<https://github.com/cursor/plugins/commit/45c66fde1f1681a902a30d1ae8bca1cc64465d6e>) | 为候选接口增加深度判断，限定在架构设计场景。 正文带 agent 草拟标记。 |
| PR178 | 2026-07-30 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#178 Add feature map reference to create-verification-skill](<https://github.com/cursor/plugins/pull/178>) · [合入提交](<https://github.com/cursor/plugins/commit/4483dcd246c3212ff38890bd53977c16d7b54fb7>) | 为自动生成的验证技能定义用户可观察的功能地图。 正文带 agent 草拟标记。 |
| PR180 | 2026-07-30 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#180 Add swarm skill to pstack](<https://github.com/cursor/plugins/pull/180>) · [合入提交](<https://github.com/cursor/plugins/commit/91dd7b7119883318831e54b00aea544fef96bc8d>) | 新增 swarm 的并行覆盖与竞赛，要求起跑前确定判定规则。 正文带 agent 草拟标记。 |
| PR181 | 2026-07-30 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#181 docs(pstack): refresh guide for 0.12.0](<https://github.com/cursor/plugins/pull/181>) · [合入提交](<https://github.com/cursor/plugins/commit/0b7ef5b61f39d60645c54101ebac762fbb493494>) | 将公开指南同步至当时的 0.12.0。 正文带 agent 草拟标记。 |
| PR185 | 2026-08-02 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#185 pstack: add autopilot playbooks, /no-comments, Comment Sicko, and /technical-writing (0.13.0)](<https://github.com/cursor/plugins/pull/185>) · [合入提交](<https://github.com/cursor/plugins/commit/b047069f4f3a73e87dd1f11f7913386d25876b91>) | 增加自动驾驶模式、注释清理、审查子代理及技术写作。 |
| PR187 | 2026-08-02 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#187 pstack: add bro, babysit/shipping/orchestrate/worktree-cleanup, and catch-up ports (0.14.0)](<https://github.com/cursor/plugins/pull/187>) · [合入提交](<https://github.com/cursor/plugins/commit/99559f2f52047978602ef365589275831e76af07>) | 加入 PR 值守、交付、协调、工作树清理及面向人的简明说明，其中协调实现后来更改。 |
| PR188 | 2026-08-02 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#188 docs(pstack): bring guide current with new skills and playbooks](<https://github.com/cursor/plugins/pull/188>) · [合入提交](<https://github.com/cursor/plugins/commit/424829e3e0f7e5a8b9181412ca04e84e026a0c02>) | 更新新技能和手册的用户指南。 正文带 agent 草拟标记。 |
| PR210 | 2026-08-13 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#210 chore(pstack): bump Grok default from 4.5 to 4.6](<https://github.com/cursor/plugins/pull/210>) · [合入提交](<https://github.com/cursor/plugins/commit/63d938c2e4a165a0fec1bd0f61a8e325f0cb751e>) | 更新具体模型选择。 正文带 agent 草拟标记。 |
| PR238 | 2026-08-21 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#238 docs(pstack): port opening-a-pr, autopilot audit, and Record boundary](<https://github.com/cursor/plugins/pull/238>) · [合入提交](<https://github.com/cursor/plugins/commit/46125561306434d8a1d7745d540d8932ab0cd2a2>) | 移入 PR、自动驾驶审计和数据边界的指导。 正文带 agent 草拟标记。 |
| PR258 | 2026-08-25 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#258 docs(pstack): make the multi-PR plan a verified checklist](<https://github.com/cursor/plugins/pull/258>) · [合入提交](<https://github.com/cursor/plugins/commit/bdf7aa355337897f167153e05069aca505dae17c>) | 多 PR 项目计划改成可验证检查表。 正文带 agent 草拟标记。 |
| PR271 | 2026-08-27 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#271 feat(pstack): add make-bot-ui skill](<https://github.com/cursor/plugins/pull/271>) · [合入提交](<https://github.com/cursor/plugins/commit/799151d91b6e12ee7dbd09f708eec108d7de9b3b>) | 为机器人前端引入单独技能。 正文带 agent 草拟标记。 |
| PR275 | 2026-08-27 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#275 fix(pstack): register make-bot-ui at the skills root](<https://github.com/cursor/plugins/pull/275>) · [合入提交](<https://github.com/cursor/plugins/commit/6fecddba65801f9b9c08b8b328d998ee5b09d290>) | 将机器人前端技能移到可发现的位置。 正文带 agent 草拟标记。 |
| PR300 | 2026-09-01 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#300 fix(pstack): disable model invocation for five skills](<https://github.com/cursor/plugins/pull/300>) · [合入提交](<https://github.com/cursor/plugins/commit/73f8be4873ea4ba2b7378243a036d3360c69e04d>) | 约束五个技能的模型自动调用。 正文带 agent 草拟标记。 |
| PR301 | 2026-09-01 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#301 docs(pstack): port forge-neutral playbooks and Fable 5.1 defaults](<https://github.com/cursor/plugins/pull/301>) · [合入提交](<https://github.com/cursor/plugins/commit/23a56e2dac2efd54788056db8eced26e371d7b5e>) | 减少对特定代码托管平台的绑定并调整模型。 正文带 agent 草拟标记。 |
| PR303 | 2026-09-02 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#303 feat(pstack): add plugin logo](<https://github.com/cursor/plugins/pull/303>) · [合入提交](<https://github.com/cursor/plugins/commit/efa2a531985e0a8084d36ff3cf87233be8a9f34b>) | 补充插件标识。 正文带 agent 草拟标记。 |
| PR309 | 2026-09-03 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#309 fix(pstack): shrink logo under 512KiB](<https://github.com/cursor/plugins/pull/309>) · [合入提交](<https://github.com/cursor/plugins/commit/7314f723a487ec406b6369fe5865ba034cfed166>) | 调整图像以满足平台限制。 |
| PR329 | 2026-09-07 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#329 pstack: density and mannered-prose pass across the skills, two new principle leaves](<https://github.com/cursor/plugins/pull/329>) · [合入提交](<https://github.com/cursor/plugins/commit/e8d856f0273b42ebafe0ec3546bd645709e7c1b0>) | 压缩技能表达并加入两个原则。 |
| PR331 | 2026-09-08 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#331 pstack: replace semicolons, em dashes, and connector colons in skill prose with periods or commas](<https://github.com/cursor/plugins/pull/331>) · [合入提交](<https://github.com/cursor/plugins/commit/d7cde2b84eadbcd6fd890302c876f4436ccb6d82>) | 统一代理产出文字的标点风格。 |
| PR333 | 2026-09-08 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#333 chore(pstack): bump to 0.15.0 and sync README/docs counts](<https://github.com/cursor/plugins/pull/333>) · [合入提交](<https://github.com/cursor/plugins/commit/71ed0d1076fec562c1b74ee353121a8d00f75382>) | 校对版本与文档目录计数。 正文带 agent 草拟标记。 |
| PR341 | 2026-09-09 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#341 pstack: every claim carries its evidence or its label](<https://github.com/cursor/plugins/pull/341>) · [合入提交](<https://github.com/cursor/plugins/commit/f8abeddd1862dc73704e3d719dd73df0d51b8c71>) | 对结论要求证据或标签，PR 报告真实调用复测有规则 5/5、无规则 0/5，摘要仍可能将推断重述为事实。 |
| PR362 | 2026-09-11 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#362 fix(pstack): operator-neutral pronouns + in-chat status tick](<https://github.com/cursor/plugins/pull/362>) · [合入提交](<https://github.com/cursor/plugins/commit/f5bdd6826fd0a0d9cbc4347134c3a74a200b9d9d>) | 调整使用者的称谓及会话内状态更新。 正文带 agent 草拟标记。 |
| PR365 | 2026-09-12 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#365 fix(pstack): bug-fix/perf/hillclimb defaults to grok 4.6](<https://github.com/cursor/plugins/pull/365>) · [合入提交](<https://github.com/cursor/plugins/commit/889ec4b68fa5aab0e867dad71ec3fdf386ae48f3>) | 更新特定任务角色的历史默认模型。 正文带 agent 草拟标记。 |
| PR366 | 2026-09-13 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#366 feat(pstack): setup-pstack budget ask (max/xhigh/high/medium)](<https://github.com/cursor/plugins/pull/366>) · [合入提交](<https://github.com/cursor/plugins/commit/5bf2b1544db739998121a306340631963c2ff3de>) | 将推理开销选择暴露给使用者。 正文带 agent 草拟标记。 |
| PR379 | 2026-10-03 | GitHub PR · @poteto · 已关闭未合入 · GitHub API 完整提案正文 | [#379 fix(pstack): allow model invocation for unslop (0.15.3)](<https://github.com/cursor/plugins/pull/379>) | 未合入的自动触发配置提案。 正文带 agent 草拟标记。 |
| PR396 | 2026-09-18 | GitHub PR · @poteto · 已关闭未合入 · GitHub API 完整提案正文 | [#396 chore(pstack): remove orchestrate playbook (0.15.3)](<https://github.com/cursor/plugins/pull/396>) | 当时未合入的移除协调手册提案，后来 #1249 才移除。 正文带 agent 草拟标记。 |
| PR414 | 2026-09-23 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#414 feat(pstack): port skill updates and default to Opus 5.5 and Grok 4.7](<https://github.com/cursor/plugins/pull/414>) · [合入提交](<https://github.com/cursor/plugins/commit/70b2dc8b4b85c8d5648624ca40d692c421fff32f>) | 调整模型并移入技能变化，后续消融见 #419。 |
| PR415 | 2026-09-23 | GitHub PR · @poteto · 已关闭未合入 · GitHub API 完整提案正文 | [#415 fix(pstack): scrub old model names from public upgrade help](<https://github.com/cursor/plugins/pull/415>) | 未合入的升级说明修订，随后有 #416。 正文带 agent 草拟标记。 |
| PR416 | 2026-09-23 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#416 fix(pstack): scrub old model names from public upgrade help](<https://github.com/cursor/plugins/pull/416>) · [合入提交](<https://github.com/cursor/plugins/commit/b42effe0aa50f59c693d7e2924714e015e00bf7c>) | 清除公开升级指南中过期的模型名称。 正文带 agent 草拟标记。 |
| PR419 | 2026-09-23 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#419 docs(pstack): cut 19 more instructions Opus 5.5 does not need](<https://github.com/cursor/plugins/pull/419>) · [合入提交](<https://github.com/cursor/plugins/commit/b0b9c7a0baf8b6aa1d00bf77d4101e577d4ba411>) | 通过 A/B 删除 19 条说明，种植问题召回 139/154→142/154，某模型的额外审查噪声同时增加。 |
| PR422 | 2026-09-23 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#422 fix(pstack): resolve rule conflicts and read the model rule the same way](<https://github.com/cursor/plugins/pull/422>) · [合入提交](<https://github.com/cursor/plugins/commit/12d587dfb20741cafc376c42c696c5f6e2a64487>) | 解开相互矛盾的规则并统一模型配置读取。 |
| PR491 | 2026-10-03 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#491 feat(pstack): port explain-the-number, fresh subagents, hourly autopilot tick, PR headings, schema-first cast (0.15.6)](<https://github.com/cursor/plugins/pull/491>) · [合入提交](<https://github.com/cursor/plugins/commit/23e4138daa01c42d4969f7a5465f82704e64f798>) | 增加对数字举证、子代理隔离、自动进度更新及数据结构边界的指导。 正文带 agent 草拟标记。 |
| PR494 | 2026-10-03 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#494 feat(pstack): add /correct skill](<https://github.com/cursor/plugins/pull/494>) · [合入提交](<https://github.com/cursor/plugins/commit/9511e60321f7e533a187d62854a3d53a53752874>) | 从纠正记录找重复错误，通过架构、类型、校验或测试消除复发条件。 正文带 agent 草拟标记。 |
| PR495 | 2026-10-03 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#495 feat(pstack): make /architect designs resist agent mistakes](<https://github.com/cursor/plugins/pull/495>) · [合入提交](<https://github.com/cursor/plugins/commit/a58628271271837ef5f386adca29c0812683a19a>) | 要求评审架构时考虑下一位只读局部文件的维护代理是否容易做对。 正文带 agent 草拟标记。 |
| PR496 | 2026-10-04 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#496 refactor(pstack): use bare performance mantras in perf-issue step 2](<https://github.com/cursor/plugins/pull/496>) · [合入提交](<https://github.com/cursor/plugins/commit/e43c7ee26e0038c6c1fa8380dd34ce86ff94cb2a>) | 精简性能手册的策略提示。 正文带 agent 草拟标记。 |
| PR502 | 2026-10-05 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#502 feat(pstack): add /poteto-help skill](<https://github.com/cursor/plugins/pull/502>) · [合入提交](<https://github.com/cursor/plugins/commit/4e5b1cf2ccb0ea3716f08c8ee0a5856b5ab93536>) | 增加为用户导航到合适技能的帮助入口。 正文带 agent 草拟标记。 |
| PR506 | 2026-10-05 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#506 fix(pstack): make /poteto-help typed-only](<https://github.com/cursor/plugins/pull/506>) · [合入提交](<https://github.com/cursor/plugins/commit/00b52d954a99ff67802cad428ff19218659f76fd>) | 帮助命令改为用户显式启动。 正文带 agent 草拟标记。 |
| PR507 | 2026-10-05 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#507 feat(pstack): add prompting references to /poteto-help](<https://github.com/cursor/plugins/pull/507>) · [合入提交](<https://github.com/cursor/plugins/commit/807c031086fcf71c88c863b4a4e6938b6785c58f>) | 将提示撰写参考加入帮助入口。 |
| PR508 | 2026-10-05 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#508 docs(pstack): refresh guide for /correct, checklist, prompting tips](<https://github.com/cursor/plugins/pull/508>) · [合入提交](<https://github.com/cursor/plugins/commit/2cbf58508f40de470d7490b55c51d71241928fa2>) | 补充纠错、核查清单及提示实践的用户说明。 正文带 agent 草拟标记。 |
| PR509 | 2026-10-06 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#509 feat(pstack): have /poteto-help ask about /setup-pstack when no model rule exists](<https://github.com/cursor/plugins/pull/509>) · [合入提交](<https://github.com/cursor/plugins/commit/1e56b2913469f05101e4ffd4d437c2e6fd2c1b8d>) | 没有模型规则时由帮助入口提示设置。 正文带 agent 草拟标记。 |
| PR511 | 2026-10-06 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#511 feat(pstack): drop Sol, default to Opus xhigh and Grok](<https://github.com/cursor/plugins/pull/511>) · [合入提交](<https://github.com/cursor/plugins/commit/df581122cde17e6e27686b5a448bde23e4ad4318>) | 调整历史模型路由，说明默认模型会轮换。 正文带 agent 草拟标记。 |
| PR538 | 2026-10-10 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#538 refactor(pstack): distill skill prompts to cut tokens](<https://github.com/cursor/plugins/pull/538>) · [合入提交](<https://github.com/cursor/plugins/commit/00b14f1df36b32a8dd1529324a3a459f6563b127>) | 35 个文件的文字压缩，PR 自报所触及文件体积下降 9.7%、词数下降 9.0%。 正文带 agent 草拟标记。 |
| PR539 | 2026-10-10 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#539 feat(pstack): add /ketchup skill](<https://github.com/cursor/plugins/pull/539>) · [合入提交](<https://github.com/cursor/plugins/commit/978ca6e9c0e012047cd5058b8e829240336e704e>) | 提供帮助人类快速回到工作现场的阶段摘要。 正文带 agent 草拟标记。 |
| PR570 | 2026-10-12 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#570 feat(pstack): show /ketchup decisions as before/after visuals](<https://github.com/cursor/plugins/pull/570>) · [合入提交](<https://github.com/cursor/plugins/commit/ea32d9562a1c9f077d7cdd3be53d07383eb18866>) | 阶段摘要优先用变更前后的实际视觉证据说明决定。 正文带 agent 草拟标记。 |
| PR571 | 2026-10-12 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#571 refactor(pstack): cut unneeded sections from seven skills](<https://github.com/cursor/plugins/pull/571>) · [合入提交](<https://github.com/cursor/plugins/commit/08bd59b37834550f5e8fa0bb5e8852204a7534cf>) | 删除七项技能中没有作用的部分。 正文带 agent 草拟标记。 |
| PR572 | 2026-10-12 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#572 fix(pstack): drop "Must always apply." from unslop description](<https://github.com/cursor/plugins/pull/572>) · [合入提交](<https://github.com/cursor/plugins/commit/bc697d0a5a163cec979e362b601e36f5616083fd>) | 取消清理文字技能的无条件启动要求。 正文带 agent 草拟标记。 |
| PR573 | 2026-10-12 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#573 fix(pstack): create-verification-skill readiness means the app is usable](<https://github.com/cursor/plugins/pull/573>) · [合入提交](<https://github.com/cursor/plugins/commit/c49b37a2c0e7bede60a71ad7322e3f12c337a3da>) | 验证技能的就绪判定要反映应用实际可使用。 正文带 agent 草拟标记。 |
| PR574 | 2026-10-12 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#574 fix(pstack): worktree-audit checks MERGED against the default branch, not origin/main](<https://github.com/cursor/plugins/pull/574>) · [合入提交](<https://github.com/cursor/plugins/commit/cf9a111eaf1eda5724abb607ef4c446ced843d65>) | 按仓库的实际默认分支检查合入情况。 正文带 agent 草拟标记。 |
| PR575 | 2026-10-12 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#575 fix(pstack): make the /poteto-mode chat the runner, poteto-agent a delegate](<https://github.com/cursor/plugins/pull/575>) · [合入提交](<https://github.com/cursor/plugins/commit/2bd5dd4f22ef958435082c417c027079f8f4ddb7>) | 主会话持有待办和子代理启动权。修复基于社区 #358 并注明共同作者，触发案例为 5 次待办写入失败、0 次委派。 正文带 agent 草拟标记。 |
| PR576 | 2026-10-12 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#576 feat(pstack): add Agent Plugins v1 root manifest](<https://github.com/cursor/plugins/pull/576>) · [合入提交](<https://github.com/cursor/plugins/commit/e5a02f8fb0409c2db7eb06eae9078b235a2b5009>) | 增加可被插件规范发现的根清单。 正文带 agent 草拟标记。 |
| PR577 | 2026-10-12 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#577 fix(pstack): tell agents where bundled leaf skills live](<https://github.com/cursor/plugins/pull/577>) · [合入提交](<https://github.com/cursor/plugins/commit/364a77eb358f16292410a7295fd8d103fb7dd40e>) | 指明打包的细粒度技能存放位置。 正文带 agent 草拟标记。 |
| PR581 | 2026-10-12 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#581 chore(pstack): bump to 0.15.20](<https://github.com/cursor/plugins/pull/581>) · [合入提交](<https://github.com/cursor/plugins/commit/1b6d44ff26d4e242f4e8f68c391e6d2f7ca16def>) | 将发布元数据更新至 0.15.20。 正文带 agent 草拟标记。 |
| PR584 | 2026-10-12 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#584 chore(pstack): bump to 0.15.21](<https://github.com/cursor/plugins/pull/584>) · [合入提交](<https://github.com/cursor/plugins/commit/997ffc7fe26bdaa6478a14e7f5b8d5f9ed747102>) | 将发布元数据更新至 0.15.21。 正文带 agent 草拟标记。 |
| PR595 | 2026-10-13 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#595 feat(pstack): shorten /ketchup replies and build them on real visuals](<https://github.com/cursor/plugins/pull/595>) · [合入提交](<https://github.com/cursor/plugins/commit/d00ba6ee9b26ff3bb084b8a5051ff6436860cbdf>) | 要求阶段摘要短且建立在真正的视觉产物上。 正文带 agent 草拟标记。 |
| PR597 | 2026-10-13 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#597 fix(pstack): let poteto-agent find poteto-mode, drop ignored frontmatter, document the / menu](<https://github.com/cursor/plugins/pull/597>) · [合入提交](<https://github.com/cursor/plugins/commit/b93e8117880f695bc49ef7b1ef72c09bfcc7c1de>) | 修正子代理发现路由技能的路径，澄清菜单操作。 正文带 agent 草拟标记。 |
| PR602 | 2026-10-13 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#602 feat(pstack): add /in-your-own-words to play back the goal before work](<https://github.com/cursor/plugins/pull/602>) · [合入提交](<https://github.com/cursor/plugins/commit/7d8d9091e59a1fe9600bb317a1b7f69a31daa349>) | 接手前用自己的话复述目标，以便及早发现理解偏差。 |
| PR603 | 2026-10-14 | GitHub PR · @poteto · 已关闭未合入 · GitHub API 完整提案正文 | [#603 feat(pstack): add /in-your-own-words to play back the goal before work](<https://github.com/cursor/plugins/pull/603>) | 同名早期重复提案未合入，参见 #602。 正文带 agent 草拟标记。 |
| PR604 | 2026-10-13 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#604 feat(pstack): propose a cheap always-on signal after a deep debugging dig](<https://github.com/cursor/plugins/pull/604>) · [合入提交](<https://github.com/cursor/plugins/commit/36cecbf2b5089b275254d59cb4612d6f96f00fbd>) | 在付出昂贵诊断后建议留下廉价的常驻观测信号。 |
| PR605 | 2026-10-13 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#605 chore(pstack): bump to 0.15.22](<https://github.com/cursor/plugins/pull/605>) · [合入提交](<https://github.com/cursor/plugins/commit/3177dab5d4057724e6a02a198596664707795444>) | 将发布元数据更新至 0.15.22。 |
| PR606 | 2026-10-13 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#606 refactor(pstack): reword /in-your-own-words around goals and the problem](<https://github.com/cursor/plugins/pull/606>) · [合入提交](<https://github.com/cursor/plugins/commit/dbf49813a39c1a5389c5e28cb8e4c1c2379e2454>) | 将复述范围聚焦在目标和要解决的问题。 |
| PR609 | 2026-10-13 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#609 refactor(pstack): make /ketchup read like /bro in 150 words](<https://github.com/cursor/plugins/pull/609>) · [合入提交](<https://github.com/cursor/plugins/commit/c86f349b102feb91f1966f8a6a60882a4e601b50>) | 让阶段简报更适合人快速阅读。 正文带 agent 草拟标记。 |
| PR613 | 2026-10-14 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#613 feat(pstack): match subagent effort to the job, drop Graphite from orchestrate, and cut playbooks to principles](<https://github.com/cursor/plugins/pull/613>) · [合入提交](<https://github.com/cursor/plugins/commit/ce649c03ac3b75b6ae80cbd15b7e2c536caedb5a>) | 按任务分配推理开销、降低协调器对特定工具的依赖、把部分手册收敛成原则。 正文带 agent 草拟标记。 |
| PR614 | 2026-10-14 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#614 chore(pstack): bump to 0.15.25](<https://github.com/cursor/plugins/pull/614>) · [合入提交](<https://github.com/cursor/plugins/commit/6ce45c59b9301a638c1fe1a7b8dc2a82b650898f>) | 将发布元数据更新至 0.15.25。 正文带 agent 草拟标记。 |
| PR615 | 2026-10-14 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#615 feat(pstack): add /sharpen](<https://github.com/cursor/plugins/pull/615>) · [合入提交](<https://github.com/cursor/plugins/commit/79afd75d5bd51383fbb526b72f36db03180b8301>) | 增加对提示词的改写技能。 |
| PR616 | 2026-10-14 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#616 feat(pstack): autopilot loops catch the operator up with /ketchup](<https://github.com/cursor/plugins/pull/616>) · [合入提交](<https://github.com/cursor/plugins/commit/8043881e5cbb962f8948d1a1f8f8e28089d67c9a>) | 自动运行时将人需要决定的事汇入阶段简报。 |
| PR617 | 2026-10-14 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#617 chore(pstack): bump to 0.15.24](<https://github.com/cursor/plugins/pull/617>) · [合入提交](<https://github.com/cursor/plugins/commit/1e5c90a4b6f249917bd21fe361b3a2a7deb741b8>) | 将发布元数据更新至 0.15.24。 |
| PR628 | 2026-10-14 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#628 feat(pstack): have /ketchup explain changes with screenshots, videos, and diagrams](<https://github.com/cursor/plugins/pull/628>) · [合入提交](<https://github.com/cursor/plugins/commit/afd51cf66a3100a95f878d6c4b93a01f6508e3b0>) | 截图、视频和图用于解释用户真正看得见的变化。 正文带 agent 草拟标记。 |
| PR633 | 2026-10-15 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#633 pstack: restate four overspecified principles as reasoning, not rules](<https://github.com/cursor/plugins/pull/633>) · [合入提交](<https://github.com/cursor/plugins/commit/e5136d82418d2db3165ea1050d17577cd618cc05>) | 审核 24 条原则，重写其中 4 条。180 次三组盲评：旧规定会误删契约测试，重写后保留次数由 0/6 到 6/6。 正文带 agent 草拟标记。 |
| PR634 | 2026-10-15 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#634 refactor(pstack): cut marginal sections from four skills](<https://github.com/cursor/plugins/pull/634>) · [合入提交](<https://github.com/cursor/plugins/commit/99743e9c151c8537cbbf1f98bb38f34ef3368453>) | 精简四个技能中增益有限的部分。 正文带 agent 草拟标记。 |
| PR637 | 2026-10-16 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#637 feat(pstack): install pstack in Claude Code from a generated tree](<https://github.com/cursor/plugins/pull/637>) · [合入提交](<https://github.com/cursor/plugins/commit/182f2ce414e83224915c190d2f63239c1608d0a5>) | 官方为 Claude Code 生成适配树，维护一份源内容并检查派生结果。 正文带 agent 草拟标记。 |
| PR692 | 2026-10-18 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#692 fix(pstack): list every waiting item so each ketchup call is decidable](<https://github.com/cursor/plugins/pull/692>) · [合入提交](<https://github.com/cursor/plugins/commit/16541c6bc1ed6c8d808b2f78a33364003e82b967>) | 即使需简短也逐一列出待人判断的事项。 |
| PR700 | 2026-10-17 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#700 fix(pstack): make a brand with a type guard, not as](<https://github.com/cursor/plugins/pull/700>) · [合入提交](<https://github.com/cursor/plugins/commit/0317eb8b858c991c57721358daaee19dbe8c814d>) | 用类型守卫建立品牌类型，减少未经检查的断言。 |
| PR702 | 2026-10-17 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#702 fix(pstack): name every skill after its folder](<https://github.com/cursor/plugins/pull/702>) · [合入提交](<https://github.com/cursor/plugins/commit/a968159326d1fc6b7d483491ec5c457986a20af2>) | 统一技能名与目录名。 |
| PR704 | 2026-10-17 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#704 pstack: refresh the docs and add a docs-vs-tree check](<https://github.com/cursor/plugins/pull/704>) · [合入提交](<https://github.com/cursor/plugins/commit/019a6a20592c10bf92869e5740368f578a9997fd>) | 用脚本检查文档、命令和实际文件树是否相符。 |
| PR705 | 2026-10-17 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#705 fix(pstack): close three gaps in the Claude Code plugin](<https://github.com/cursor/plugins/pull/705>) · [合入提交](<https://github.com/cursor/plugins/commit/1b800800583ee8ff7f2676caf7a5cb7f0804be85>) | 修补官方 Claude Code 分发的三处缺口。 |
| PR708 | 2026-10-18 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#708 fix(pstack): say outright that ketchup never cuts items to stay under a word count](<https://github.com/cursor/plugins/pull/708>) · [合入提交](<https://github.com/cursor/plugins/commit/bc1443790cc980d0ea857663260a831299884508>) | 明确人要决定的事项不得因篇幅目标被截去。 正文带 agent 草拟标记。 |
| PR709 | 2026-10-18 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#709 feat(pstack): add /create-formal-verification-skill](<https://github.com/cursor/plugins/pull/709>) · [合入提交](<https://github.com/cursor/plugins/commit/4382e687a50b8d2c5ce4d141d001186589cff8d5>) | 为高价值的单个性质建立可复跑的形式验证能力，并用已知破坏变体验证其敏感性。 正文带 agent 草拟标记。 |
| PR710 | 2026-10-18 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#710 chore(pstack): bump to 0.15.26](<https://github.com/cursor/plugins/pull/710>) · [合入提交](<https://github.com/cursor/plugins/commit/0b8e952052d482ee6de06deebf14d590d77b1b34>) | 将发布元数据更新至 0.15.26。 正文带 agent 草拟标记。 |
| PR712 | 2026-10-18 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#712 pstack: drop the rewritten-prompt ban from sharpen](<https://github.com/cursor/plugins/pull/712>) · [合入提交](<https://github.com/cursor/plugins/commit/75fabace38ce507ee044546eaca64167c8c1e21b>) | 删除对提示改写的一项限制。 正文带 agent 草拟标记。 |
| PR713 | 2026-10-18 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#713 chore(pstack): bump to 0.15.27](<https://github.com/cursor/plugins/pull/713>) · [合入提交](<https://github.com/cursor/plugins/commit/0148b78c56c72a1b8412055913c79f767095b217>) | 将发布元数据更新至 0.15.27。 正文带 agent 草拟标记。 |
| PR715 | 2026-10-18 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#715 pstack: offer formal verification in setup, sync help and guide](<https://github.com/cursor/plugins/pull/715>) · [合入提交](<https://github.com/cursor/plugins/commit/f9be7aa00c2b2bf4b13562143a6918445e06b99d>) | 在设置和指南中集成可选形式验证流程。 正文带 agent 草拟标记。 |
| PR716 | 2026-10-19 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#716 pstack: add maintain-formal-verification-skill](<https://github.com/cursor/plugins/pull/716>) · [合入提交](<https://github.com/cursor/plugins/commit/7b353f78f6ec193bdbe48ed8059444eb09b6878e>) | 为形式验证技能提供维护循环。 正文带 agent 草拟标记。 |
| PR721 | 2026-10-19 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#721 fix(pstack): add TLA+ default and no-verifier fallback to create-formal-verification-skill](<https://github.com/cursor/plugins/pull/721>) · [合入提交](<https://github.com/cursor/plugins/commit/6b78e9f4e46c75d1697d837e51f07c2692e60b24>) | 明确默认验证工具和工具不可用时的处理。 正文带 agent 草拟标记。 |
| PR724 | 2026-10-19 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#724 chore(pstack): bump to 0.15.28, sync guide with create-formal-verification-skill](<https://github.com/cursor/plugins/pull/724>) · [合入提交](<https://github.com/cursor/plugins/commit/d457567332aa6989e753ea289f30ea2bfbc80bc0>) | 校对形式验证相关的文档和版本。 正文带 agent 草拟标记。 |
| PR729 | 2026-10-20 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#729 pstack: restore /sharpen to the original prompt, return only the rewrite](<https://github.com/cursor/plugins/pull/729>) · [合入提交](<https://github.com/cursor/plugins/commit/88d47514b82e7c44f00f2b2a72ff6dd12158038c>) | 将 sharpen 恢复为只给出改写结果的设计。 正文带 agent 草拟标记。 |
| PR741 | 2026-10-22 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#741 feat(pstack): add the statechart skill to draw TLA+ models as charts](<https://github.com/cursor/plugins/pull/741>) · [合入提交](<https://github.com/cursor/plugins/commit/eb4db2b55b2b7dec3d9282754cddf0a56bf4ff10>) | 以图展示 TLA+ 模型，帮助人检查模型表达的实际行为。 正文带 agent 草拟标记。 |
| PR776 | 2026-10-22 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#776 fix(pstack): bring the statechart skill up to date with six fixes](<https://github.com/cursor/plugins/pull/776>) · [合入提交](<https://github.com/cursor/plugins/commit/7698375f92a729f8bb89d113c633dce9ff9dc6db>) | 修复状态图技能的六项问题。 正文带 agent 草拟标记。 |
| PR779 | 2026-10-22 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#779 refactor(pstack): delete statechart comments that repeat the code, and rename helpers](<https://github.com/cursor/plugins/pull/779>) · [合入提交](<https://github.com/cursor/plugins/commit/4ec7ffa173eaa70d3d9467a627baf0954645a353>) | 通过命名和代码结构替代重复说明的注释。 正文带 agent 草拟标记。 |
| PR791 | 2026-10-23 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#791 feat(pstack): bring the statechart skill up to date, with the Pele renderer](<https://github.com/cursor/plugins/pull/791>) · [合入提交](<https://github.com/cursor/plugins/commit/076f4b2f57844ff9eb4ada914d4763884d40146e>) | 更新状态图呈现方式。 正文带 agent 草拟标记。 |
| PR792 | 2026-10-23 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#792 chore(pstack): bump to 0.15.31](<https://github.com/cursor/plugins/pull/792>) · [合入提交](<https://github.com/cursor/plugins/commit/642289e6b1eb01c25b02ea041dccaf7b5864e131>) | 将发布元数据更新至 0.15.31。 正文带 agent 草拟标记。 |
| PR794 | 2026-10-23 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#794 feat(pstack): tell generated verify skills to read each model-check result with /statechart](<https://github.com/cursor/plugins/pull/794>) · [合入提交](<https://github.com/cursor/plugins/commit/00d5decc6f05669044fd092dec73da9ef6f7eec0>) | 让生成出的验证技能通过图检查模型验证结果。 正文带 agent 草拟标记。 |
| PR797 | 2026-10-23 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#797 feat(pstack): add the ketchup-video skill](<https://github.com/cursor/plugins/pull/797>) · [合入提交](<https://github.com/cursor/plugins/commit/3c0fdb4e76293ebcdaed16f0d096c788bd3b49b2>) | 增加面向人类的短视频进度简报。 正文带 agent 草拟标记。 |
| PR798 | 2026-10-23 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#798 chore(pstack): bump to 0.15.32](<https://github.com/cursor/plugins/pull/798>) · [合入提交](<https://github.com/cursor/plugins/commit/b1a129891c49f6b84d0613477f5d021a0782b5e0>) | 将发布元数据更新至 0.15.32。 正文带 agent 草拟标记。 |
| PR800 | 2026-10-23 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#800 fix(pstack): route reflect edits out of the plugin cache](<https://github.com/cursor/plugins/pull/800>) · [合入提交](<https://github.com/cursor/plugins/commit/7054003c3723e82d099fb7620e3bc8d7d63eebc6>) | 禁止把复盘修改写入可被安装过程覆盖的缓存。 正文带 agent 草拟标记。 |
| PR801 | 2026-10-23 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#801 fix(watch-pr): distinguish fork heads during stack discovery](<https://github.com/cursor/plugins/pull/801>) · [合入提交](<https://github.com/cursor/plugins/commit/96dec8ee58deb7b388fa080fbceaba4460a7c9dd>) | 修补不同 fork 使用同名分支时的 PR 识别。 正文带 agent 草拟标记。 |
| PR802 | 2026-10-23 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#802 fix(watch-pr): cap polling sleeps at the deadline](<https://github.com/cursor/plugins/pull/802>) · [合入提交](<https://github.com/cursor/plugins/commit/fe096ef31c94c30997207ffb6e30c51f15a34f16>) | 按截止时间限制观察器轮询等待。 正文带 agent 草拟标记。 |
| PR803 | 2026-10-23 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#803 fix(pstack): recognize matching inline code delimiters](<https://github.com/cursor/plugins/pull/803>) · [合入提交](<https://github.com/cursor/plugins/commit/86c2448db179ad2f9193aecea549e664c5905895>) | 修正行内代码的定界符匹配。 正文带 agent 草拟标记。 |
| PR804 | 2026-10-23 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#804 fix(orch): prefer active PR over branch history](<https://github.com/cursor/plugins/pull/804>) · [合入提交](<https://github.com/cursor/plugins/commit/3c596e701b5ca3d213e072464eec36baf0dee3e7>) | 同一分支有历史 PR 时优先选活动 PR。 正文带 agent 草拟标记。 |
| PR805 | 2026-10-23 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#805 fix(pstack): make worktree-audit's LAST_CHAT work with GNU stat and date](<https://github.com/cursor/plugins/pull/805>) · [合入提交](<https://github.com/cursor/plugins/commit/f83fbe695ee14badf3ac128d3718f9fb71a3a3f9>) | 修正工作树审计在不同系统对时间戳的读取。 正文带 agent 草拟标记。 |
| PR806 | 2026-10-23 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#806 docs(pstack): note Claude Code auto-update is off for third-party marketplaces](<https://github.com/cursor/plugins/pull/806>) · [合入提交](<https://github.com/cursor/plugins/commit/a0b0ad99fc11efee2b18b50c33dc94abad4fd51e>) | 明确 Claude Code 第三方市场的更新设置。 正文带 agent 草拟标记。 |
| PR807 | 2026-10-23 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#807 fix(pstack): renumber swarm's Phase A and fix its dangling table reference](<https://github.com/cursor/plugins/pull/807>) · [合入提交](<https://github.com/cursor/plugins/commit/e73df471cd4bd918367e99f3dd9c51bd53ddf5f0>) | 修正并行工作流的步骤引用。 正文带 agent 草拟标记。 |
| PR977 | 2026-10-27 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#977 feat(pstack): port the statechart compiler](<https://github.com/cursor/plugins/pull/977>) · [合入提交](<https://github.com/cursor/plugins/commit/34b1b7c96f09f81a21a6c78f65b7833f7dcb5b24>) | 移入状态图编译器。 正文带 agent 草拟标记。 |
| PR978 | 2026-10-27 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#978 chore(pstack): bump to 0.15.33](<https://github.com/cursor/plugins/pull/978>) · [合入提交](<https://github.com/cursor/plugins/commit/7c7bde7033df2a83a23294571ef12c51cf560217>) | 将发布元数据更新至 0.15.33。 正文带 agent 草拟标记。 |
| PR981 | 2026-10-27 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#981 test(pstack): wait for the reap in the statechart SIGKILL view test](<https://github.com/cursor/plugins/pull/981>) · [合入提交](<https://github.com/cursor/plugins/commit/519d36aa98955bf680db01bcde5fdfba686dc901>) | 修复状态图进程相关测试的等待逻辑。 正文带 agent 草拟标记。 |
| PR982 | 2026-10-27 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#982 fix(pstack): keep qualified action names in statechart property traces](<https://github.com/cursor/plugins/pull/982>) · [合入提交](<https://github.com/cursor/plugins/commit/740d2c0786246cafac41906198f656b135194d3b>) | 在性质轨迹中保留带限定的动作名。 正文带 agent 草拟标记。 |
| PR983 | 2026-10-27 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#983 chore(pstack): bump to 0.15.34](<https://github.com/cursor/plugins/pull/983>) · [合入提交](<https://github.com/cursor/plugins/commit/164ced10fa576ddf91e1f03b4fa9d1183c8272fe>) | 将发布元数据更新至 0.15.34。 正文带 agent 草拟标记。 |
| PR986 | 2026-10-27 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#986 feat(pstack): port recent skill updates](<https://github.com/cursor/plugins/pull/986>) · [合入提交](<https://github.com/cursor/plugins/commit/ab1f702ce8e8b6557edb56b09f52cde8bfb83f17>) | 同步最近的多个技能变更，具体范围见正文。 正文带 agent 草拟标记。 |
| PR1043 | 2026-10-27 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#1043 feat(pstack): make Orchestrate agentic and delete the orch scripts](<https://github.com/cursor/plugins/pull/1043>) · [合入提交](<https://github.com/cursor/plugins/commit/c742dd61706fbacc1b95f1a20b7b988cf096ce6c>) | 协调器改用代理与项目已有能力，删去专用记账脚本，仅代表这个时间点。 正文带 agent 草拟标记。 |
| PR1236 | 2026-11-15 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#1236 feat(pstack): new default models, one-file why and how, statechart fixes, sharpen and reflect text](<https://github.com/cursor/plugins/pull/1236>) · [合入提交](<https://github.com/cursor/plugins/commit/bf0c7cd80abdbf7fe47b634978a7d1b4071f71a7>) | 合并 how 和 why 各自零散的文件，调整路由、复盘和状态图。 |
| PR1249 | 2026-11-16 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#1249 feat(pstack): shorter skill texts, worker.md, and Opus-first routing capped at xhigh](<https://github.com/cursor/plugins/pull/1249>) · [合入提交](<https://github.com/cursor/plugins/commit/2f87c854fe3e2fcda44ca86b46ede35aad3c46b7>) | 删除专用 Orchestrate 手册，大型工作转给 figure-it-out，reflect 收为无子代理的单文件。子代理改读统一 worker.md。 |
| PR1283 | 2026-11-19 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#1283 chore(pstack): route the Gemini seat to Gemini 4 Neon](<https://github.com/cursor/plugins/pull/1283>) · [合入提交](<https://github.com/cursor/plugins/commit/e58dd043600587dbaf58ba315e7f2b38373eeb43>) | 更新评审组 Gemini 席位。 |
| PR1284 | 2026-11-19 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#1284 chore(pstack): run the Gemini panel seat at gemini-4-neon-xhigh](<https://github.com/cursor/plugins/pull/1284>) · [合入提交](<https://github.com/cursor/plugins/commit/dd24b6707267cd89c6621c4efc6fa91a1d0666ec>) | 调整 Gemini 评议席的推理档位。 |
| PR1292 | 2026-11-19 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#1292 fix(pstack): run /statechart on native Windows and read TLC's \\r\\n line ends](<https://github.com/cursor/plugins/pull/1292>) · [合入提交](<https://github.com/cursor/plugins/commit/0b46ec399d55f2829e88822998f53b84944837d3>) | 修复 Windows 环境及模型检查器的换行符。 |
| PR1308 | 2026-11-21 | GitHub PR · @poteto · 已关闭未合入 · GitHub API 完整提案正文 | [#1308 chore(pstack): fail a verifier verdict that names a medium or high defect](<https://github.com/cursor/plugins/pull/1308>) | 未合入的判决门槛提案，PR 自述 12 个改动的实验并承认证据有限。 |
| PR1324 | 2026-11-23 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#1324 feat(pstack): add /reframe to learn the expert words for what you're building](<https://github.com/cursor/plugins/pull/1324>) · [合入提交](<https://github.com/cursor/plugins/commit/2dd5c0ccc5b207dc23a69759871a35954082cbf7>) | 帮助用户找到领域术语、相邻领域和真实可打开的文献，以提出更精确的问题。 |
| PR1326 | 2026-11-24 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#1326 feat(pstack): have /reframe list the problems a vague description could be](<https://github.com/cursor/plugins/pull/1326>) · [合入提交](<https://github.com/cursor/plugins/commit/9e278fe4d4ecd8bfe98b1b79bf4be662efb338cc>) | 在模糊描述有多种解释时列出可能的问题。 |
| PR1366 | 2026-11-29 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#1366 feat(pstack): add Lean 4 proof compilation to /statechart](<https://github.com/cursor/plugins/pull/1366>) · [合入提交](<https://github.com/cursor/plugins/commit/4d5593ed7f5d978ab643800443aad3d8c131d289>) | 为状态图增加 Lean 4 证明依赖、证明树和审计视图。 |
| PR1389 | 2026-11-30 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#1389 docs(pstack): tighten statechart skill prose](<https://github.com/cursor/plugins/pull/1389>) · [合入提交](<https://github.com/cursor/plugins/commit/eb55343ae3a4756eb49fee9367d1e870992414b4>) | 精简状态图技能文字。 |
| PR1422 | 2026-12-04 | GitHub PR · @poteto · 已合入 · GitHub API 完整提案正文 | [#1422 feat(pstack): add /no-prose skill, eval playbook controls, and /reframe recipe](<https://github.com/cursor/plugins/pull/1422>) · [合入提交](<https://github.com/cursor/plugins/commit/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb>) | 增加 no-prose，以结构约束和盲消融审查代理文字。评测引入配对、负对照、交换顺序及污染检查。 |


### Lauren 的公开项目评论（62）

评论与回复保留原始锚点。抓到的线程数量不能外推到全部评论。

| 记录 ID | 日期 | 来源与核对状态 | 条目／原始入口 | 提要 |
| --- | --- | --- | --- | --- |
| D1BF9F2A | 2026-05-23 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #73 · 验证流程不应依赖一个未随插件提供的脚本，改用可检查的通用条件](<https://github.com/cursor/plugins/pull/73#discussion_r3292146458>) | 验证流程不应依赖一个未随插件提供的脚本，改用可检查的通用条件。 |
| DB1A2D53 | 2026-05-23 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #73 · 从会话提取经验时只读取当前工作区](<https://github.com/cursor/plugins/pull/73#discussion_r3292149193>) | 从会话提取经验时只读取当前工作区。 |
| D7F609F7 | 2026-05-23 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #73 · 原有复盘检索遗漏了不同形式的技能来源，改进发现与路由](<https://github.com/cursor/plugins/pull/73#discussion_r3292151765>) | 原有复盘检索遗漏了不同形式的技能来源，改进发现与路由。 |
| DA6CC4A3 | 2026-05-23 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #73 · 将处理不可信输入的约束加入另一位评审的配置](<https://github.com/cursor/plugins/pull/73#discussion_r3292154487>) | 将处理不可信输入的约束加入另一位评审的配置。 |
| D4696EAF | 2026-05-23 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #73 · 综合者要使用适合取证需求的模式](<https://github.com/cursor/plugins/pull/73#discussion_r3292157344>) | 综合者要使用适合取证需求的模式。 |
| DA4435A0 | 2026-05-23 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #73 · 盲判发生在候选完成之后，可与主代理独立阅读同时进行](<https://github.com/cursor/plugins/pull/73#discussion_r3293439774>) | 盲判发生在候选完成之后，可与主代理独立阅读同时进行。 |
| DF494627 | 2026-05-26 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #87 · 说明重复 PR 的内容已由 #88 合入](<https://github.com/cursor/plugins/pull/87#issuecomment-4549250880>) | 说明重复 PR 的内容已由 #88 合入。 |
| D694F4E1 | 2026-05-28 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #91 · 关闭未经要求打开的提案，同时保留分支](<https://github.com/cursor/plugins/pull/91#issuecomment-4560496628>) | 关闭未经要求打开的提案，同时保留分支。 |
| DBA8939C | 2026-05-28 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #91 · 用扇出迁移实验说明为何重开工具化技能提案](<https://github.com/cursor/plugins/pull/91#issuecomment-4560770174>) | 用扇出迁移实验说明为何重开工具化技能提案。 |
| DD5EF3A0 | 2026-06-06 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #122 · 视觉问题用可运行界面判断，行为问题用最小实验脚本判断](<https://github.com/cursor/plugins/pull/122#discussion_r3368311595>) | 视觉问题用可运行界面判断，行为问题用最小实验脚本判断。 |
| DE5B7FDE | 2026-06-06 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #122 · 用户若只要带来源的解释，应保持只读取证](<https://github.com/cursor/plugins/pull/122#discussion_r3368311602>) | 用户若只要带来源的解释，应保持只读取证。 |
| DF800392 | 2026-06-06 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #122 · 证据形式要匹配问题：界面图像、行为输出或计时](<https://github.com/cursor/plugins/pull/122#discussion_r3368311617>) | 证据形式要匹配问题：界面图像、行为输出或计时。 |
| DA1406C0 | 2026-06-06 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #123 · 先把提交组织成可验证单元，然后开 PR](<https://github.com/cursor/plugins/pull/123#discussion_r3368311638>) | 先把提交组织成可验证单元，然后开 PR。 |
| D402630A | 2026-06-07 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #127 · 关闭早期提案以继续迭代](<https://github.com/cursor/plugins/pull/127#issuecomment-4644389913>) | 关闭早期提案以继续迭代。 |
| D5C1DC8D | 2026-06-14 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #131 · 说明早期版本被 #132 替代，并增加可配置的模型角色](<https://github.com/cursor/plugins/pull/131#issuecomment-4700211447>) | 说明早期版本被 #132 替代，并增加可配置的模型角色。 |
| D2FAA266 | 2026-06-14 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #132 · 承认停止条件相互冲突，澄清只复用唤醒机制](<https://github.com/cursor/plugins/pull/132#discussion_r3408812433>) | 承认停止条件相互冲突，澄清只复用唤醒机制。 |
| D37B8B1C | 2026-07-11 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #147 · 补上路由器中缺失的领域建模索引条目](<https://github.com/cursor/plugins/pull/147#discussion_r3562924750>) | 补上路由器中缺失的领域建模索引条目。 |
| D616F6C4 | 2026-07-12 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #149 · 在当时的实现中区分显示名和命令解析身份；后续命名约束见 #702](<https://github.com/cursor/plugins/pull/149#discussion_r3565320413>) | 在当时的实现中区分显示名和命令解析身份，后续命名约束见 #702。 |
| DE2B2025 | 2026-07-12 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #150 · 为一次低成本、可撤回的提示保留判断空间，详列所有文件检测规则会令清单脆弱](<https://github.com/cursor/plugins/pull/150#discussion_r3565292578>) | 为一次低成本、可撤回的提示保留判断空间，详列所有文件检测规则会令清单脆弱。 |
| D67189F7 | 2026-07-12 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #150 · 真实验收的会话粒度要遵守产品自己的启动模型](<https://github.com/cursor/plugins/pull/150#discussion_r3565292608>) | 真实验收的会话粒度要遵守产品自己的启动模型。 |
| D0855DAE | 2026-07-12 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #150 · 先定位项目专属验证技能；缺少时转到生成流程](<https://github.com/cursor/plugins/pull/150#discussion_r3565292638>) | 先定位项目专属验证技能，缺少时转到生成流程。 |
| D4275773 | 2026-07-12 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #150 · 元数据决定技能注册与发现，需写清](<https://github.com/cursor/plugins/pull/150#discussion_r3565292688>) | 元数据决定技能注册与发现，需写清。 |
| D048955F | 2026-07-12 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #150 · 由协调者负责写入，子角色只读；行为契约可以与具体执行器的参数名称分开](<https://github.com/cursor/plugins/pull/150#discussion_r3565292727>) | 由协调者负责写入，子角色只读，行为契约可以与具体执行器的参数名称分开。 |
| DDFB9996 | 2026-07-12 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #150 · 真实验证结束时一律执行清理，同时保留证据](<https://github.com/cursor/plugins/pull/150#discussion_r3565292750>) | 真实验证结束时一律执行清理，同时保留证据。 |
| D715D2CB | 2026-07-12 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #150 · 环境自检失败时先处理阻塞](<https://github.com/cursor/plugins/pull/150#discussion_r3565292778>) | 环境自检失败时先处理阻塞。 |
| D84E7205 | 2026-07-12 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #150 · 驱动失败之后也必须清理](<https://github.com/cursor/plugins/pull/150#discussion_r3565292811>) | 驱动失败之后也必须清理。 |
| D5F66E28 | 2026-07-12 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #150 · 从命令入口调用已安装技能，避免依赖不稳定文件布局](<https://github.com/cursor/plugins/pull/150#discussion_r3565292822>) | 从命令入口调用已安装技能，避免依赖不稳定文件布局。 |
| D8EAB56F | 2026-07-12 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #150 · 治具修复也要遵守统一的辅助工具约定](<https://github.com/cursor/plugins/pull/150#discussion_r3565292833>) | 治具修复也要遵守统一的辅助工具约定。 |
| DC30036E | 2026-07-12 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #150 · 清理后需确认验收证据仍然存在](<https://github.com/cursor/plugins/pull/150#discussion_r3565292855>) | 清理后需确认验收证据仍然存在。 |
| D8979E72 | 2026-07-12 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #150 · 若失败源自验证技能漂移，先修复并重试一次](<https://github.com/cursor/plugins/pull/150#discussion_r3565300660>) | 若失败源自验证技能漂移，先修复并重试一次。 |
| DC4B0EAD | 2026-07-12 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #150 · 修改测试装置后需再走真实路径验证](<https://github.com/cursor/plugins/pull/150#discussion_r3565300688>) | 修改测试装置后需再走真实路径验证。 |
| D9AEB41E | 2026-07-12 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #150 · 健康检查粒度跟随具体应用的运行单位](<https://github.com/cursor/plugins/pull/150#discussion_r3565300727>) | 健康检查粒度跟随具体应用的运行单位。 |
| D9CE8846 | 2026-07-12 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #150 · 每次失败后立即清理，防止污染下一项验收](<https://github.com/cursor/plugins/pull/150#discussion_r3565300753>) | 每次失败后立即清理，防止污染下一项验收。 |
| DD804C8D | 2026-07-12 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #150 · 以失败实际发生的粒度清理，共用实例不应在验收途中被终止](<https://github.com/cursor/plugins/pull/150#discussion_r3565325721>) | 以失败实际发生的粒度清理，共用实例不应在验收途中被终止。 |
| D21C01A3 | 2026-07-12 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #150 · 修复验证流程漂移后，清理并重启，再复查环境](<https://github.com/cursor/plugins/pull/150#discussion_r3565325750>) | 修复验证流程漂移后，清理并重启，再复查环境。 |
| D16F421E | 2026-07-12 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #150 · 每次清理都要复核验收证据是否仍在](<https://github.com/cursor/plugins/pull/150#discussion_r3565325775>) | 每次清理都要复核验收证据是否仍在。 |
| DBA9CD62 | 2026-07-12 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #150 · 长驻实例驱动失败后，需要重新自检再继续验收下一项](<https://github.com/cursor/plugins/pull/150#discussion_r3565325791>) | 长驻实例驱动失败后，需要重新自检再继续验收下一项。 |
| DA3F6292 | 2026-07-12 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #151 · 用跨失败方式都成立的条件取代穷举的恢复分支](<https://github.com/cursor/plugins/pull/151#discussion_r3565344306>) | 用跨失败方式都成立的条件取代穷举的恢复分支。 |
| DA3195D0 | 2026-07-12 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #151 · 进程存活也可能界面卡死，此时要恢复到已知状态](<https://github.com/cursor/plugins/pull/151#discussion_r3565344352>) | 进程存活也可能界面卡死，此时要恢复到已知状态。 |
| D0BB6F8B | 2026-07-12 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #151 · 清理责任应覆盖卡死、退出和共享会话](<https://github.com/cursor/plugins/pull/151#discussion_r3565344371>) | 清理责任应覆盖卡死、退出和共享会话。 |
| D9624295 | 2026-07-12 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #151 · 承认原则化改写丢失要求，恢复按会话做健康检查](<https://github.com/cursor/plugins/pull/151#discussion_r3565361172>) | 承认原则化改写丢失要求，恢复按会话做健康检查。 |
| D90F569F | 2026-07-12 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #153 · 历史证据检索按提问范围选材，并记录略过的类别](<https://github.com/cursor/plugins/pull/153#discussion_r3565611441>) | 历史证据检索按提问范围选材，并记录略过的类别。 |
| DAC2E66D | 2026-07-12 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #153 · 教学可改写表达，但必须保留调查所给的置信程度](<https://github.com/cursor/plugins/pull/153#discussion_r3565611501>) | 教学可改写表达，但必须保留调查所给的置信程度。 |
| D9D85AB9 | 2026-07-12 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #153 · 区分无意义的缓和措辞与对证据置信度的标记](<https://github.com/cursor/plugins/pull/153#discussion_r3565634224>) | 区分无意义的缓和措辞与对证据置信度的标记。 |
| DA8AB4E1 | 2026-07-19 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #158 · 对照应代表真实基线，不能一概用完全删去技能](<https://github.com/cursor/plugins/pull/158#discussion_r3609892204>) | 对照应代表真实基线，不能一概用完全删去技能。 |
| D85E0AF2 | 2026-07-19 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #158 · 记录各试验工作区和日志位置，审计只读对应记录](<https://github.com/cursor/plugins/pull/158#discussion_r3609892230>) | 记录各试验工作区和日志位置，审计只读对应记录。 |
| DE24C74E | 2026-07-19 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #158 · 各组独立启动，避免共享资料泄露](<https://github.com/cursor/plugins/pull/158#discussion_r3609892246>) | 各组独立启动，避免共享资料泄露。 |
| DD4EF3C2 | 2026-07-19 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #158 · 检查所有技能加载来源，确保拿掉技能的组确实没有看见它](<https://github.com/cursor/plugins/pull/158#discussion_r3609892294>) | 检查所有技能加载来源，确保拿掉技能的组确实没有看见它。 |
| DB0EAEEB | 2026-07-19 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #158 · 评测比较各组结果，不要在实验中途揉合多个候选答案](<https://github.com/cursor/plugins/pull/158#discussion_r3609892400>) | 评测比较各组结果，不要在实验中途揉合多个候选答案。 |
| D0FBB7F3 | 2026-07-19 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #158 · 在搭建对照组之前先决定提示集合](<https://github.com/cursor/plugins/pull/158#discussion_r3609892477>) | 在搭建对照组之前先决定提示集合。 |
| D560D600 | 2026-07-19 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #158 · 对照环境的隔离不得改变另一组要测试的配置](<https://github.com/cursor/plugins/pull/158#discussion_r3609908834>) | 对照环境的隔离不得改变另一组要测试的配置。 |
| DD83E651 | 2026-07-31 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #172 · 暂缓将原则内联的重构](<https://github.com/cursor/plugins/pull/172#issuecomment-5139553158>) | 暂缓将原则内联的重构。 |
| D08E2278 | 2026-08-02 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #185 · 使用插件已注册的代理类型，避免依赖工作区路径](<https://github.com/cursor/plugins/pull/185#discussion_r3697597609>) | 使用插件已注册的代理类型，避免依赖工作区路径。 |
| DA0D08EF | 2026-08-02 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #185 · 规则只有触发提示还不够，将检查放进开 PR 的实际步骤](<https://github.com/cursor/plugins/pull/185#discussion_r3697597669>) | 规则只有触发提示还不够，将检查放进开 PR 的实际步骤。 |
| DF13AFC4 | 2026-08-02 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #187 · 校准输出状态与观察脚本契约，避免等一个永远不会出现的状态](<https://github.com/cursor/plugins/pull/187#discussion_r3699985361>) | 校准输出状态与观察脚本契约，避免等一个永远不会出现的状态。 |
| D3771029 | 2026-08-27 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #271 · 记录当时对嵌套目录能否发现技能的判断；后来 #275 调整目录](<https://github.com/cursor/plugins/pull/271#discussion_r3868058101>) | 记录当时对嵌套目录能否发现技能的判断，后来 #275 调整目录。 |
| DC07EDF6 | 2026-09-07 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #329 · 承认压缩文档误删了两种自动运行模式的区分](<https://github.com/cursor/plugins/pull/329#discussion_r3952734711>) | 承认压缩文档误删了两种自动运行模式的区分。 |
| D8E14971 | 2026-09-18 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #396 · 说明当时决定暂时保留协调手册](<https://github.com/cursor/plugins/pull/396#issuecomment-5737595362>) | 说明当时决定暂时保留协调手册。 |
| DF68F0E2 | 2026-09-23 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #414 · 纠正报告中对于哪个提交已经验证的描述](<https://github.com/cursor/plugins/pull/414#discussion_r4078365913>) | 纠正报告中对于哪个提交已经验证的描述。 |
| DD94FA6F | 2026-09-23 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #414 · 变基后的提交须通过 CI，再判断先前的审查结果能否沿用](<https://github.com/cursor/plugins/pull/414#discussion_r4078418832>) | 变基后的提交须通过 CI，再判断先前的审查结果能否沿用。 |
| D93ABE83 | 2026-10-12 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #486 · 致谢社区修复](<https://github.com/cursor/plugins/pull/486#issuecomment-6118094321>) | 致谢社区修复。 |
| D52477A2 | 2026-10-13 | GitHub 讨论 · @poteto · 公开评论正文 | [PR #595 · 触发机器人复核的操作性评论](<https://github.com/cursor/plugins/pull/595#issuecomment-6150068707>) | 触发机器人复核的操作性评论。 |


### 固定快照、源文件与研究引用（94）

正文中 A 是署名来源或其可读版本，S 是固定源码，数字指项目提案。

| 记录 ID | 日期 | 来源与核对状态 | 条目／原始入口 | 提要 |
| --- | --- | --- | --- | --- |
| A01 | 见来源 | 本人署名公开帖 · 正文定位 | [Lauren 在 LinkedIn 发布 pstack](<https://www.linkedin.com/posts/laurenelizabethtan_cursor-pstack-the-skills-behind-9000-activity-7465439429042737152-OznD>) | Lauren 在 LinkedIn 发布 pstack |
| A02 | 见来源 | 本人长文 · 正文定位 | [How I Use Cursor](<https://x.com/poteto/status/2058975157503570132>) | How I Use Cursor |
| A03 | 见来源 | 本人长文 · 正文定位 | [The Complete Guide to pstack · Pt. 1](<https://x.com/poteto/status/2094457600259842065>) | The Complete Guide to pstack · Pt. 1 |
| A04 | 见来源 | 本人长文 · 正文定位 | [The Complete Guide to pstack · Pt. 2](<https://x.com/poteto/status/2097732320606507506>) | The Complete Guide to pstack · Pt. 2 |
| A05 | 见来源 | 本人受访／主办方原视频 · 正文定位 | [Y Combinator 访谈 · 27:34 起谈 gstack](<https://www.youtube.com/watch?v=y1-9yeYLJUo&t=1654s>) | Y Combinator 访谈 · 27:34 起谈 gstack |
| A06 | 见来源 | 本人受访／第三方转录 · 正文定位 | [与 Matt Pocock 的访谈 · 分说话人、带时间点的转录](<https://mwolf.dev/library/live-poteto-creator-of-pstack-on-shipping-1-000-s-of-pr-s-a-month-at-spacex/live-poteto-creator-of-pstack-on-shipping-1-000-s-of-pr-s-a-month-at-spacex>) | 与 Matt Pocock 的访谈 · 分说话人、带时间点的转录 |
| A07 | 见来源 | 本人受访／节目原视频 · 正文定位 | [Latent Space · 17:24 任务复述、26:58 技能盲评、31:34 运行环境](<https://www.youtube.com/watch?v=wyM8cSv85hk&t=1044s>) | Latent Space · 17:24 任务复述、26:58 技能盲评、31:34 运行环境 |
| A08 | 见来源 | 本人公开帖 · 正文定位 | [为什么重新看待通用对抗评审](<https://x.com/poteto/status/2117437607940681849>) | 为什么重新看待通用对抗评审 |
| A09 | 见来源 | 本人公开帖 · 正文定位 | [对规范与人的意图边界的说明](<https://x.com/poteto/status/2118416074601545968>) | 对规范与人的意图边界的说明 |
| A10 | 见来源 | 本人公开帖 · 正文定位 | [评估给 agent 的文字是否值得保留](<https://x.com/poteto/status/2128595523787431957>) | 评估给 agent 的文字是否值得保留 |
| A11 | 见来源 | 本人项目 · 正文定位 | [Atlas 验证技能和功能地图示例](<https://github.com/poteto/verification-skill-example>) | Atlas 验证技能和功能地图示例 |
| A12 | 见来源 | 本人博客 · 正文定位 | [This Time Is Different](<https://www.no.lol/2020-05-11-this-time-is-different/>) | This Time Is Different |
| A13 | 见来源 | 本人受访／节目转录 · 正文定位 | [Senior engineers and baby managers](<https://www.softwaresessions.com/episodes/senior-engineers-and-baby-managers/>) | Senior engineers and baby managers |
| A14 | 见来源 | 合著技术公告 · 正文定位 | [React Compiler v1.0](<https://react.dev/blog/2025/10/07/react-compiler-1>) | React Compiler v1.0 |
| A15 | 见来源 | 本人收藏／原作者 zsup · 正文定位 | [Documentation-Driven Development 的个人 Gist fork](<https://gist.github.com/poteto/47b2e58c6e82dc70e93f33b1a1b1514a>) | Documentation-Driven Development 的个人 Gist fork |
| 73 | 见来源 | 项目署名 PR／可含 agent 草稿 · 正文定位 | [cursor/plugins PR #73](<https://github.com/cursor/plugins/pull/73>) | cursor/plugins PR #73 |
| 89 | 见来源 | 项目署名 PR／可含 agent 草稿 · 正文定位 | [cursor/plugins PR #89](<https://github.com/cursor/plugins/pull/89>) | cursor/plugins PR #89 |
| 102 | 见来源 | 项目署名 PR／可含 agent 草稿 · 正文定位 | [cursor/plugins PR #102](<https://github.com/cursor/plugins/pull/102>) | cursor/plugins PR #102 |
| 114 | 见来源 | 项目署名 PR／可含 agent 草稿 · 正文定位 | [cursor/plugins PR #114](<https://github.com/cursor/plugins/pull/114>) | cursor/plugins PR #114 |
| 419 | 见来源 | 项目署名 PR／可含 agent 草稿 · 正文定位 | [cursor/plugins PR #419](<https://github.com/cursor/plugins/pull/419>) | cursor/plugins PR #419 |
| 633 | 见来源 | 项目署名 PR／可含 agent 草稿 · 正文定位 | [cursor/plugins PR #633](<https://github.com/cursor/plugins/pull/633>) | cursor/plugins PR #633 |
| 1236 | 见来源 | 项目署名 PR／可含 agent 草稿 · 正文定位 | [cursor/plugins PR #1236](<https://github.com/cursor/plugins/pull/1236>) | cursor/plugins PR #1236 |
| 1249 | 见来源 | 项目署名 PR／可含 agent 草稿 · 正文定位 | [cursor/plugins PR #1249](<https://github.com/cursor/plugins/pull/1249>) | cursor/plugins PR #1249 |
| 1422 | 见来源 | 项目署名 PR／可含 agent 草稿 · 正文定位 | [cursor/plugins PR #1422](<https://github.com/cursor/plugins/pull/1422>) | cursor/plugins PR #1422 |
| S01 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [作者自序与工程目标](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/README.md#L1-L9>) | 作者自序与工程目标 |
| S02 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [插件清单与作者](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/.cursor-plugin/plugin.json#L1-L11>) | 插件清单与作者 |
| S03 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [路由器：触发条件和任务所有者](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/SKILL.md#L13-L33>) | 路由器：触发条件和任务所有者 |
| S04 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [24 条原则的索引与分组](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/SKILL.md#L31-L72>) | 24 条原则的索引与分组 |
| S05 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [授权、角色、模型和成本](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/SKILL.md#L74-L100>) | 授权、角色、模型和成本 |
| S06 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [playbook 路由与升级](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/SKILL.md#L102-L110>) | playbook 路由与升级 |
| S07 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [新 worker 首读的约定](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/worker.md>) | 新 worker 首读的约定 |
| S08 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [how：追运行路径](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/how/SKILL.md#L9-L21>) | how：追运行路径 |
| S09 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [why：回查决策历史](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/why/SKILL.md#L7-L9>) | why：回查决策历史 |
| S10 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [architect：比较两种设计形状](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/architect/SKILL.md#L7-L11>) | architect：比较两种设计形状 |
| S11 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [arena：同题竞赛、交叉判断、综合后重验](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/arena/SKILL.md#L11-L48>) | arena：同题竞赛、交叉判断、综合后重验 |
| S12 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [swarm：分片、竞赛与汇总](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/swarm/SKILL.md#L18-L39>) | swarm：分片、竞赛与汇总 |
| S13 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [interrogate：重跑每条发现](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/interrogate/SKILL.md#L9-L30>) | interrogate：重跑每条发现 |
| S14 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [项目验证技能生成器](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/create-verification-skill/SKILL.md#L13-L40>) | 项目验证技能生成器 |
| S15 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [验证技能的维护与真实运行](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/maintain-verification-skill/SKILL.md#L25-L37>) | 验证技能的维护与真实运行 |
| S16 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [一次缺陷修复的验收顺序](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/bug-fix.md#L3-L15>) | 一次缺陷修复的验收顺序 |
| S17 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [持续性能实验的保留、回退与停止条件](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/hillclimb.md#L3-L21>) | 持续性能实验的保留、回退与停止条件 |
| S18 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [日志格式、核对和独立复阅](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/show-me-your-work/SKILL.md#L11-L75>) | 日志格式、核对和独立复阅 |
| S19 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [reflect：留下哪些经验](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/reflect/SKILL.md#L9-L17>) | reflect：留下哪些经验 |
| S20 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [correct：结构、类型、测试和文字](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/correct/SKILL.md#L13-L28>) | correct：结构、类型、测试和文字 |
| S21 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [no-prose：三组消融与防泄漏](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/no-prose/SKILL.md#L19-L46>) | no-prose：三组消融与防泄漏 |
| S22 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [Eval：对照、盲化与判定](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/eval.md#L3-L25>) | Eval：对照、盲化与判定 |
| S23 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [正式验证的适用范围](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/create-formal-verification-skill/SKILL.md#L15-L39>) | 正式验证的适用范围 |
| S24 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [项目自定义工作流](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/figure-it-out/SKILL.md#L15-L50>) | 项目自定义工作流 |
| S25 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [Babysit 的退出和权限](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/babysit.md#L3-L10>) | Babysit 的退出和权限 |
| S26 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [Autopilot-full 的授权与复核](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/autopilot-full.md#L3-L19>) | Autopilot-full 的授权与复核 |
| S27 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [PR 观测器读取提交状态的实现](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/scripts/watch-pr/policy.ts#L8-L51>) | PR 观测器读取提交状态的实现 |
| S28 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [Benny 两个可选自动化](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/automations/benny/README.md#L1-L11>) | Benny 两个可选自动化 |
| S29 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [Claude Code 适配与限制](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/docs/harness/claude-code.md>) | Claude Code 适配与限制 |
| S30 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [项目官方十章指南](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/docs/guide/README.md>) | 项目官方十章指南 |
| S31 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [跨会话还原工作现场](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/recall/SKILL.md>) | 跨会话还原工作现场 |
| S32 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [从历史提取个人方法](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/automate-me/SKILL.md>) | 从历史提取个人方法 |
| S33 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [用户视角的证据与性能测量](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/docs/guide/06-verify-and-ship.md#L9-L49>) | 用户视角的证据与性能测量 |
| S34 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [从需求拆出共享状态与验收单元](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/feature.md#L5-L19>) | 从需求拆出共享状态与验收单元 |
| S35 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [手工触发的目标复述](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/in-your-own-words/SKILL.md>) | 手工触发的目标复述 |
| S36 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [没有证据时不报告性能提升](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/benchmark-checklist/SKILL.md>) | 没有证据时不报告性能提升 |
| S37 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [按角色选择模型预算](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/setup-pstack/SKILL.md>) | 按角色选择模型预算 |
| S38 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [带许可证的官方 README 安装方式](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/README.md#L10-L34>) | 带许可证的官方 README 安装方式 |
| S39 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [反复失败时检查共同前提](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-attack-the-premise/SKILL.md>) | 反复失败时检查共同前提 |
| S40 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [按请求意图生成快报](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/ketchup/SKILL.md>) | 按请求意图生成快报 |
| S41 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [常驻委派角色及专用评论评审](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/README.md#L192-L201>) | 常驻委派角色及专用评论评审 |
| S42 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [在权限内交还给人决定的事](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-never-block-on-the-human/SKILL.md#L9-L15>) | 在权限内交还给人决定的事 |
| A16 | 见来源 | 本人署名文章 · 正文定位 | [把高级工程师的产出扩展到团队能否做好工作](<https://www.linkedin.com/pulse/what-dont-tell-you-growth-individual-contributor-lauren-tan>) | 把高级工程师的产出扩展到团队能否做好工作 |
| A17 | 见来源 | 本人受访／节目原片 · 正文定位 | [Matt Pocock 访谈原片](<https://www.youtube.com/watch?v=MN9dGgmLyso>) | Matt Pocock 访谈原片 |
| A18 | 见来源 | 本人长文 · 正文定位 | [Loops You Can Trust](<https://x.com/poteto/status/2069824386283319343>) | Loops You Can Trust |
| A19 | 见来源 | 本人视频 · 正文定位 | [原计划用于 Cursor Compile London 的自录演讲](<https://x.com/poteto/status/2102050467505430555>) | 原计划用于 Cursor Compile London 的自录演讲 |
| A20 | 见来源 | 主办方课程与章节 · 正文定位 | [Maven 工作坊 · 08:35 验证、20:04 技能评估、50:38 成本](<https://maven.com/p/e23d9c/how-cursor-turned-ai-agents-into-better-engineers>) | Maven 工作坊 · 08:35 验证、20:04 技能评估、50:38 成本 |
| A21 | 见来源 | 多人访谈／原片 · 正文定位 | [Peter Yang 与 Peng Zheng、Lauren Tan 的对话](<https://www.youtube.com/watch?v=xZ5TEaleUdg>) | Peter Yang 与 Peng Zheng、Lauren Tan 的对话 |
| A22 | 见来源 | 本人长文／第三方镜像 · 正文定位 | [指南 Pt. 1 可读镜像](<https://threadnavigator.com/thread/2094457600259842065/>) | 指南 Pt. 1 可读镜像 |
| A23 | 见来源 | 本人长文／第三方镜像 · 正文定位 | [指南 Pt. 2 可读镜像](<https://threadnavigator.com/thread/2097732320606507506/>) | 指南 Pt. 2 可读镜像 |
| A24 | 见来源 | 本人公开帖 · 正文定位 | [发布 Samwise，将重复出现的代码问题写入检查](<https://x.com/poteto/status/2129302748898484386>) | 发布 Samwise，将重复出现的代码问题写入检查 |
| A25 | 见来源 | 节目第三方带时标转录 · 正文定位 | [Y Combinator 访谈逐字记录 · 按说话人核对](<https://ulisten.ai/channels/y-combinator/grok-bot-what-changes-when-you-can-build-ai-teammates_JpJUHOe8bDo/transcript>) | Y Combinator 访谈逐字记录 · 按说话人核对 |
| A26 | 见来源 | 本人工作组发帖 · 正文定位 | [React Compiler 工作组：Debugging](<https://github.com/reactwg/react-compiler/discussions/7>) | React Compiler 工作组：Debugging |
| META | 见来源 | 官方提交 · 正文定位 | [本次快照的 GitHub 提交](<https://github.com/cursor/plugins/commit/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb>) | 本次快照的 GitHub 提交 |
| CHECK | 见来源 | 官方工具／本次实跑 · 正文定位 | [清点技能、剧本、代理和文档一致性的检查程序](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/scripts/check-pstack-docs.mjs>) | 清点技能、剧本、代理和文档一致性的检查程序 |
| A27 | 见来源 | 主办方原节目 · 正文定位 | [AI Engineer · All Code Is Slop (Except Mine)](<https://ai.engineer/talks/O_zcc6Xl12g-all-code-is-slop-except-mine>) | AI Engineer · All Code Is Slop (Except Mine) |
| S43 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [实际运行的 TSV 追加脚本](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/show-me-your-work/scripts/log.sh>) | 实际运行的 TSV 追加脚本 |
| A28 | 见来源 | 本人维护的仓库 · 正文定位 | [早期独立项目 · noodle](<https://github.com/poteto/noodle>) | 早期独立项目 · noodle |
| A29 | 见来源 | 本人维护的仓库 · 正文定位 | [早期独立项目 · brainmaxxing](<https://github.com/poteto/brainmaxxing>) | 早期独立项目 · brainmaxxing |
| A30 | 见来源 | 本人维护的仓库 · 正文定位 | [早期独立项目 · how](<https://github.com/poteto/how>) | 早期独立项目 · how |
| A31 | 见来源 | 本人回复 · 正文定位 | [对抽象评审的限定说明](<https://x.com/poteto/status/2117440753551204735>) | 对抽象评审的限定说明 |
| A32 | 见来源 | 本人回复 · 正文定位 | [单任务变慢与人可并行监督的权衡](<https://x.com/poteto/status/2120375285724123578>) | 单任务变慢与人可并行监督的权衡 |
| S44 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [PR 状态判定：跨栈优先级与等待归属的测试](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/scripts/watch-pr/policy.test.ts#L155-L197>) | PR 状态判定：跨栈优先级与等待归属的测试 |
| A33 | 见来源 | 节目方英文 WebVTT · 正文定位 | [Latent Space 节目方提供的逐字字幕](<https://rss.beehiiv.com/podcasts/transcriptions/01a23f49-35b8-7e4b-966e-e7154afe9eb1.vtt>) | Latent Space 节目方提供的逐字字幕 |
| 99 | 见来源 | 项目署名 PR · 正文定位 | [cursor/plugins PR #99 · 从调用用法开始设计](<https://github.com/cursor/plugins/pull/99>) | cursor/plugins PR #99 · 从调用用法开始设计 |
| A34 | 见来源 | 本人公开分享的 Gist · 正文定位 | [四月的 Cursor 与 Slack 工单分流示例](<https://gist.github.com/poteto/e9dec1044311ffed11506a6497970c60>) | 四月的 Cursor 与 Slack 工单分流示例 |
| A35 | 见来源 | 本人公开帖 · 正文定位 | [作者发布工单分流 Gist 的原帖](<https://x.com/poteto/status/2043918249600135520>) | 作者发布工单分流 Gist 的原帖 |
| A36 | 见来源 | 本人公开帖 · 正文定位 | [StyleX 重构揭示了 Build the Lever 的起因](<https://x.com/poteto/status/2059870196559700428>) | StyleX 重构揭示了 Build the Lever 的起因 |
| A37 | 见来源 | 本人公开帖／第三方转读 · 正文定位 | [StyleX 原帖的结构化阅读副本](<https://api.fxtwitter.com/status/2059870196559700428>) | StyleX 原帖的结构化阅读副本 |
| S45 | 2026-12-04 快照 | 固定版本源码 · 正文定位 | [把一次好做法固定为可迁移的原则](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-build-the-lever/SKILL.md>) | 把一次好做法固定为可迁移的原则 |


### 36 个命令、24 条原则、22 个剧本与 2 个子代理（84）

按官方目录清点，每项均链接到固定版本定义。

| 记录 ID | 日期 | 来源与核对状态 | 条目／原始入口 | 提要 |
| --- | --- | --- | --- | --- |
| P01 | 0.15.51 | 原则 · 固定版本源码 | [laziness-protocol](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-laziness-protocol/SKILL.md>) | 以最小变更或删除解决问题 |
| P02 | 0.15.51 | 原则 · 固定版本源码 | [foundational-thinking](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-foundational-thinking/SKILL.md>) | 先定数据结构、顺序和共享关系 |
| P03 | 0.15.51 | 原则 · 固定版本源码 | [redesign-from-first-principles](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-redesign-from-first-principles/SKILL.md>) | 把新需求作为基础假设重新设计 |
| P04 | 0.15.51 | 原则 · 固定版本源码 | [attack-the-premise](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-attack-the-premise/SKILL.md>) | 对反复失败的共同前提做实验 |
| P05 | 0.15.51 | 原则 · 固定版本源码 | [subtract-before-you-add](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-subtract-before-you-add/SKILL.md>) | 新增之前先拆掉废弃部分 |
| P06 | 0.15.51 | 原则 · 固定版本源码 | [minimize-reader-load](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-minimize-reader-load/SKILL.md>) | 减少读者必须同时记住的隐含状态 |
| P07 | 0.15.51 | 原则 · 固定版本源码 | [outcome-oriented-execution](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-outcome-oriented-execution/SKILL.md>) | 迁移阶段围绕最终结果组织 |
| P08 | 0.15.51 | 原则 · 固定版本源码 | [experience-first](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-experience-first/SKILL.md>) | 优先考虑实际使用体验 |
| P09 | 0.15.51 | 原则 · 固定版本源码 | [exhaust-the-design-space](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-exhaust-the-design-space/SKILL.md>) | 为无先例的选择比较可运行原型 |
| P10 | 0.15.51 | 原则 · 固定版本源码 | [build-the-lever](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-build-the-lever/SKILL.md>) | 造一个可以重跑的工具来做事或验收 |
| P11 | 0.15.51 | 原则 · 固定版本源码 | [model-the-domain](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-model-the-domain/SKILL.md>) | 用状态机、类型或表表达领域规则 |
| P12 | 0.15.51 | 原则 · 固定版本源码 | [boundary-discipline](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-boundary-discipline/SKILL.md>) | 外部边界集中校验、内部依靠类型 |
| P13 | 0.15.51 | 原则 · 固定版本源码 | [type-system-discipline](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-type-system-discipline/SKILL.md>) | 用类型排除非法状态 |
| P14 | 0.15.51 | 原则 · 固定版本源码 | [make-operations-idempotent](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-make-operations-idempotent/SKILL.md>) | 重试或中断后仍收敛到同一终态 |
| P15 | 0.15.51 | 原则 · 固定版本源码 | [migrate-callers-then-delete-legacy-apis](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-migrate-callers-then-delete-legacy-apis/SKILL.md>) | 迁完内部调用方后删除旧接口 |
| P16 | 0.15.51 | 原则 · 固定版本源码 | [separate-before-serializing-shared-state](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-separate-before-serializing-shared-state/SKILL.md>) | 优先隔离写入目标，必要时才串行 |
| P17 | 0.15.51 | 原则 · 固定版本源码 | [prove-it-works](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-prove-it-works/SKILL.md>) | 在实际产物上验证 |
| P18 | 0.15.51 | 原则 · 固定版本源码 | [fix-root-causes](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-fix-root-causes/SKILL.md>) | 定位第一个错误状态再修 |
| P19 | 0.15.51 | 原则 · 固定版本源码 | [sequence-verifiable-units](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-sequence-verifiable-units/SKILL.md>) | 每个小单元通过检查再推进 |
| P20 | 0.15.51 | 原则 · 固定版本源码 | [test-behavior-not-implementation](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-test-behavior-not-implementation/SKILL.md>) | 测试消费者可观察的行为 |
| P21 | 0.15.51 | 原则 · 固定版本源码 | [explain-the-number](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-explain-the-number/SKILL.md>) | 解释瓶颈、噪声与工作是否真的发生 |
| P22 | 0.15.51 | 原则 · 固定版本源码 | [guard-the-context-window](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-guard-the-context-window/SKILL.md>) | 大块探索委派，主会话保留决策上下文 |
| P23 | 0.15.51 | 原则 · 固定版本源码 | [never-block-on-the-human](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-never-block-on-the-human/SKILL.md>) | 在权限内推进可逆工作，产品方向留给人 |
| P24 | 0.15.51 | 原则 · 固定版本源码 | [encode-lessons-in-structure](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/principle-encode-lessons-in-structure/SKILL.md>) | 将反复发生的教训编码为结构和检查 |
| K01 | 0.15.51 | 命令 · 固定版本源码 | [architect](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/architect/SKILL.md>) | 接口与状态所有权 |
| K02 | 0.15.51 | 命令 · 固定版本源码 | [arena](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/arena/SKILL.md>) | 同题竞争与综合 |
| K03 | 0.15.51 | 命令 · 固定版本源码 | [automate-me](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/automate-me/SKILL.md>) | 提炼个人工作方式 |
| K04 | 0.15.51 | 命令 · 固定版本源码 | [benchmark-checklist](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/benchmark-checklist/SKILL.md>) | 审计测量质量 |
| K05 | 0.15.51 | 命令 · 固定版本源码 | [blast-radius](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/blast-radius/SKILL.md>) | 验证改动依赖的关键假设 |
| K06 | 0.15.51 | 命令 · 固定版本源码 | [bro](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/bro/SKILL.md>) | 把说明改成白话 |
| K07 | 0.15.51 | 命令 · 固定版本源码 | [correct](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/correct/SKILL.md>) | 把重复纠正升级成约束 |
| K08 | 0.15.51 | 命令 · 固定版本源码 | [create-formal-verification-skill](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/create-formal-verification-skill/SKILL.md>) | 生成性质级验证技能 |
| K09 | 0.15.51 | 命令 · 固定版本源码 | [create-verification-skill](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/create-verification-skill/SKILL.md>) | 生成产品级验证技能 |
| K10 | 0.15.51 | 命令 · 固定版本源码 | [figure-it-out](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/figure-it-out/SKILL.md>) | 为无适配剧本的任务设计流程 |
| K11 | 0.15.51 | 命令 · 固定版本源码 | [how](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/how/SKILL.md>) | 解释源码行为 |
| K12 | 0.15.51 | 命令 · 固定版本源码 | [in-your-own-words](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/in-your-own-words/SKILL.md>) | 复述要解决的问题 |
| K13 | 0.15.51 | 命令 · 固定版本源码 | [interrogate](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/interrogate/SKILL.md>) | 重跑评审的反例 |
| K14 | 0.15.51 | 命令 · 固定版本源码 | [ketchup](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/ketchup/SKILL.md>) | 汇总进展与待决事项 |
| K15 | 0.15.51 | 命令 · 固定版本源码 | [ketchup-video](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/ketchup-video/SKILL.md>) | 把进展制作成短视频 |
| K16 | 0.15.51 | 命令 · 固定版本源码 | [maintain-formal-verification-skill](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/maintain-formal-verification-skill/SKILL.md>) | 校对性质、实现与验证模型 |
| K17 | 0.15.51 | 命令 · 固定版本源码 | [maintain-verification-skill](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/maintain-verification-skill/SKILL.md>) | 比对功能地图与实际产品 |
| K18 | 0.15.51 | 命令 · 固定版本源码 | [make-bot-ui](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/make-bot-ui/SKILL.md>) | 生成唤醒 bot 的界面 |
| K19 | 0.15.51 | 命令 · 固定版本源码 | [no-comments](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/no-comments/SKILL.md>) | 审视注释能否被结构取代 |
| K20 | 0.15.51 | 命令 · 固定版本源码 | [no-prose](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/no-prose/SKILL.md>) | 对 agent 指令做消融 |
| K21 | 0.15.51 | 命令 · 固定版本源码 | [poteto-help](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-help/SKILL.md>) | 按目标查找用法 |
| K22 | 0.15.51 | 命令 · 固定版本源码 | [poteto-mode](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/SKILL.md>) | 任务路由与总负责 |
| K23 | 0.15.51 | 命令 · 固定版本源码 | [recall](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/recall/SKILL.md>) | 恢复历史工作上下文 |
| K24 | 0.15.51 | 命令 · 固定版本源码 | [reflect](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/reflect/SKILL.md>) | 从会话提取可持久的改进 |
| K25 | 0.15.51 | 命令 · 固定版本源码 | [reframe](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/reframe/SKILL.md>) | 找准问题和专业术语 |
| K26 | 0.15.51 | 命令 · 固定版本源码 | [setup-pstack](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/setup-pstack/SKILL.md>) | 配置角色与预算 |
| K27 | 0.15.51 | 命令 · 固定版本源码 | [sharpen](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/sharpen/SKILL.md>) | 改进任务说明 |
| K28 | 0.15.51 | 命令 · 固定版本源码 | [show-me-your-work](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/show-me-your-work/SKILL.md>) | 追加式决策日志 |
| K29 | 0.15.51 | 命令 · 固定版本源码 | [statechart](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/statechart/SKILL.md>) | 把模型和证明结果画成状态图 |
| K30 | 0.15.51 | 命令 · 固定版本源码 | [swarm](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/swarm/SKILL.md>) | 并行分片或竞赛 |
| K31 | 0.15.51 | 命令 · 固定版本源码 | [tdd](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/tdd/SKILL.md>) | 可低成本复现时先红后绿 |
| K32 | 0.15.51 | 命令 · 固定版本源码 | [teach](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/teach/SKILL.md>) | 把行为与来由讲给读者 |
| K33 | 0.15.51 | 命令 · 固定版本源码 | [technical-writing](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/technical-writing/SKILL.md>) | 组织面向读者的技术文档 |
| K34 | 0.15.51 | 命令 · 固定版本源码 | [typescript-best-practices](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/typescript-best-practices/SKILL.md>) | 把类型原则落到 TypeScript |
| K35 | 0.15.51 | 命令 · 固定版本源码 | [unslop](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/unslop/SKILL.md>) | 精简表达 |
| K36 | 0.15.51 | 命令 · 固定版本源码 | [why](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/why/SKILL.md>) | 从历史记录查决策动机 |
| B01 | 0.15.51 | 剧本 · 固定版本源码 | [investigation](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/investigation.md>) | 只读调查 |
| B02 | 0.15.51 | 剧本 · 固定版本源码 | [bug-fix](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/bug-fix.md>) | 复现、定位并验证缺陷 |
| B03 | 0.15.51 | 剧本 · 固定版本源码 | [perf-issue](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/perf-issue.md>) | 一次性能问题的实测与修复 |
| B04 | 0.15.51 | 剧本 · 固定版本源码 | [hillclimb](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/hillclimb.md>) | 围绕明确目标的多轮实测优化 |
| B05 | 0.15.51 | 剧本 · 固定版本源码 | [runtime-forensics](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/runtime-forensics.md>) | 运行现场取证 |
| B06 | 0.15.51 | 剧本 · 固定版本源码 | [trace-forensics](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/trace-forensics.md>) | 分析已捕获的 trace 等记录 |
| B07 | 0.15.51 | 剧本 · 固定版本源码 | [feature](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/feature.md>) | 设计并实现新行为 |
| B08 | 0.15.51 | 剧本 · 固定版本源码 | [refactoring](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/refactoring.md>) | 保持行为的重构 |
| B09 | 0.15.51 | 剧本 · 固定版本源码 | [prototype](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/prototype.md>) | 用一次性原型裁决分歧 |
| B10 | 0.15.51 | 剧本 · 固定版本源码 | [visual-parity](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/visual-parity.md>) | 冻结参考图再检验视觉一致性 |
| B11 | 0.15.51 | 剧本 · 固定版本源码 | [authoring-a-skill](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/authoring-a-skill.md>) | 撰写或修改技能 |
| B12 | 0.15.51 | 剧本 · 固定版本源码 | [eval](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/eval.md>) | 盲评一次提示或技能变更 |
| B13 | 0.15.51 | 剧本 · 固定版本源码 | [babysit](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/babysit.md>) | 将 PR 维护至选定的检查状态 |
| B14 | 0.15.51 | 剧本 · 固定版本源码 | [shipping](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/shipping.md>) | 独立验证后按授权合入 |
| B15 | 0.15.51 | 剧本 · 固定版本源码 | [autonomous-run](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/autonomous-run.md>) | 有条件结束的长任务 |
| B16 | 0.15.51 | 剧本 · 固定版本源码 | [autopilot-full](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/autopilot-full.md>) | 独立 PR 各自有负责人并按授权合入 |
| B17 | 0.15.51 | 剧本 · 固定版本源码 | [autopilot-stack](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/autopilot-stack.md>) | 为人工审查和合并准备 PR |
| B18 | 0.15.51 | 剧本 · 固定版本源码 | [session-pickup](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/session-pickup.md>) | 恢复上一会话的工作 |
| B19 | 0.15.51 | 剧本 · 固定版本源码 | [pause-safely](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/pause-safely.md>) | 留下可续做状态后暂停 |
| B20 | 0.15.51 | 剧本 · 固定版本源码 | [multi-phase-plan](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/multi-phase-plan.md>) | 多阶段或堆叠 PR 的计划 |
| B21 | 0.15.51 | 剧本 · 固定版本源码 | [worktree-cleanup](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/worktree-cleanup.md>) | 带检查的工作树清理 |
| B22 | 0.15.51 | 剧本 · 固定版本源码 | [opening-a-pr](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/skills/poteto-mode/playbooks/opening-a-pr.md>) | 把可审查的小提交组织成 PR |
| AG1 | 0.15.51 | 子代理 · 固定版本源码 | [poteto-agent](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/agents/poteto-agent.md>) | 承接受委派的工程任务。 |
| AG2 | 0.15.51 | 子代理 · 固定版本源码 | [comment-sicko](<https://github.com/cursor/plugins/blob/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb/pstack/agents/comment-sicko.md>) | 只读审查注释与可替代的表达方式。 |


### GitHub 账户的公开仓库（85）

逐页取得名称、创建日、fork 状态。这是账户对象索引，含第三方派生项目。

| 记录 ID | 日期 | 来源与核对状态 | 条目／原始入口 | 提要 |
| --- | --- | --- | --- | --- |
| R41558959 | 2015-08-28 | 仓库 · 非 fork · API 元数据 | [poteto/-_-](<https://github.com/poteto/-_->) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R160021919 | 2018-12-02 | 仓库 · 非 fork · API 元数据 | [poteto/advent-of-code-2018](<https://github.com/poteto/advent-of-code-2018>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R1226241467 | 2026-05-01 | 仓库 · 非 fork · API 元数据 | [poteto/benny-avatars](<https://github.com/poteto/benny-avatars>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R26783609 | 2014-11-18 | 仓库 · 非 fork · API 元数据 | [poteto/birthday-puzzle](<https://github.com/poteto/birthday-puzzle>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R440254839 | 2021-12-20 | 仓库 · 非 fork · API 元数据 | [poteto/bitburner-scripts](<https://github.com/poteto/bitburner-scripts>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R226634597 | 2019-12-08 | 仓库 · 非 fork · API 元数据 | [poteto/boba-js](<https://github.com/poteto/boba-js>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R1168230020 | 2026-02-27 | 仓库 · 非 fork · API 元数据 | [poteto/brainmaxxing](<https://github.com/poteto/brainmaxxing>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R46942054 | 2015-11-26 | 仓库 · 非 fork · API 元数据 | [poteto/component-best-practices](<https://github.com/poteto/component-best-practices>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R518558987 | 2022-07-27 | 仓库 · 非 fork · API 元数据 | [poteto/deadcrabs](<https://github.com/poteto/deadcrabs>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R42723504 | 2015-09-18 | 仓库 · 非 fork · API 元数据 | [poteto/e4e-2015](<https://github.com/poteto/e4e-2015>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R27116932 | 2014-11-25 | 仓库 · 非 fork · API 元数据 | [poteto/elixir-portal-test](<https://github.com/poteto/elixir-portal-test>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R86175389 | 2017-03-25 | 仓库 · 非 fork · API 元数据 | [poteto/elixir-workshop-pragdave](<https://github.com/poteto/elixir-workshop-pragdave>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R67132730 | 2016-09-01 | 仓库 · 非 fork · API 元数据 | [poteto/elixirconf-2016](<https://github.com/poteto/elixirconf-2016>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R102758774 | 2017-09-07 | 仓库 · 非 fork · API 元数据 | [poteto/elixirconf-2017](<https://github.com/poteto/elixirconf-2017>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R85798735 | 2017-03-22 | 仓库 · 非 fork · API 元数据 | [poteto/ember-api-feature-flags](<https://github.com/poteto/ember-api-feature-flags>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R36042369 | 2015-05-21 | 仓库 · 非 fork · API 元数据 | [poteto/ember-crumbly](<https://github.com/poteto/ember-crumbly>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R36680174 | 2015-06-01 | 仓库 · 非 fork · API 元数据 | [poteto/ember-crumbly-demo](<https://github.com/poteto/ember-crumbly-demo>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R84378271 | 2017-03-09 | 仓库 · 非 fork · API 元数据 | [poteto/ember-deep-set](<https://github.com/poteto/ember-deep-set>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R39472220 | 2015-07-21 | 仓库 · 非 fork · API 元数据 | [poteto/ember-gsg](<https://github.com/poteto/ember-gsg>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R29523928 | 2015-01-20 | 仓库 · 非 fork · API 元数据 | [poteto/ember-gsg-reference](<https://github.com/poteto/ember-gsg-reference>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R41917143 | 2015-09-04 | 仓库 · 非 fork · API 元数据 | [poteto/ember-hypersearch](<https://github.com/poteto/ember-hypersearch>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R34076237 | 2015-04-16 | 仓库 · 非 fork · API 元数据 | [poteto/ember-in-viewport-demo](<https://github.com/poteto/ember-in-viewport-demo>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R68667679 | 2016-09-20 | 仓库 · 非 fork · API 元数据 | [poteto/ember-ja-query](<https://github.com/poteto/ember-ja-query>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R27981399 | 2014-12-14 | 仓库 · 非 fork · API 元数据 | [poteto/ember-lazy-video](<https://github.com/poteto/ember-lazy-video>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R43317919 | 2015-09-28 | 仓库 · 非 fork · API 元数据 | [poteto/ember-macaroni](<https://github.com/poteto/ember-macaroni>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R88228858 | 2017-04-14 | 仓库 · 非 fork · API 元数据 | [poteto/ember-pipeline](<https://github.com/poteto/ember-pipeline>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R51787619 | 2016-02-15 | 仓库 · 非 fork · API 元数据 | [poteto/ember-redux-experiment](<https://github.com/poteto/ember-redux-experiment>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R66793435 | 2016-08-28 | 仓库 · 非 fork · API 元数据 | [poteto/ember-test-component](<https://github.com/poteto/ember-test-component>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R51449342 | 2016-02-10 | 仓库 · 非 fork · API 元数据 | [poteto/ember-toggle-helper](<https://github.com/poteto/ember-toggle-helper>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R75047792 | 2016-11-29 | 仓库 · 非 fork · API 元数据 | [poteto/ember-workshop](<https://github.com/poteto/ember-workshop>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R31674354 | 2015-03-04 | 仓库 · 非 fork · API 元数据 | [poteto/emberconf-2015](<https://github.com/poteto/emberconf-2015>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R54993834 | 2016-03-29 | 仓库 · 非 fork · API 元数据 | [poteto/emberconf-2016](<https://github.com/poteto/emberconf-2016>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R86294956 | 2017-03-27 | 仓库 · 非 fork · API 元数据 | [poteto/emberconf-2017](<https://github.com/poteto/emberconf-2017>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R27585574 | 2014-12-05 | 仓库 · fork · API 元数据 | [poteto/emberfire](<https://github.com/poteto/emberfire>) | 派生仓库，查上游了解原作者。 |
| R68423950 | 2016-09-17 | 仓库 · fork · API 元数据 | [poteto/erlguten](<https://github.com/poteto/erlguten>) | 派生仓库，查上游了解原作者。 |
| R19873534 | 2014-05-16 | 仓库 · 非 fork · API 元数据 | [poteto/flushed](<https://github.com/poteto/flushed>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R27072421 | 2014-11-24 | 仓库 · 非 fork · API 元数据 | [poteto/go-test](<https://github.com/poteto/go-test>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R500624016 | 2022-06-06 | 仓库 · fork · API 元数据 | [poteto/Guildsite](<https://github.com/poteto/Guildsite>) | 派生仓库，查上游了解原作者。 |
| R24448221 | 2014-09-25 | 仓库 · fork · API 元数据 | [poteto/highcharts-rails](<https://github.com/poteto/highcharts-rails>) | 派生仓库，查上游了解原作者。 |
| R85031442 | 2017-03-15 | 仓库 · 非 fork · API 元数据 | [poteto/hiring-without-whiteboards](<https://github.com/poteto/hiring-without-whiteboards>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R1171107674 | 2026-03-02 | 仓库 · 非 fork · API 元数据 | [poteto/homebrew-tap](<https://github.com/poteto/homebrew-tap>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R1210818754 | 2026-04-14 | 仓库 · 非 fork · API 元数据 | [poteto/how](<https://github.com/poteto/how>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R85274233 | 2017-03-17 | 仓库 · 非 fork · API 元数据 | [poteto/hww-api](<https://github.com/poteto/hww-api>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R27896878 | 2014-12-11 | 仓库 · fork · API 元数据 | [poteto/jest](<https://github.com/poteto/jest>) | 派生仓库，查上游了解原作者。 |
| R18865710 | 2014-04-17 | 仓库 · fork · API 元数据 | [poteto/jquery-datatables-rails](<https://github.com/poteto/jquery-datatables-rails>) | 派生仓库，查上游了解原作者。 |
| R80787350 | 2017-02-03 | 仓库 · fork · API 元数据 | [poteto/jsonapi-deserializable](<https://github.com/poteto/jsonapi-deserializable>) | 派生仓库，查上游了解原作者。 |
| R80786578 | 2017-02-03 | 仓库 · fork · API 元数据 | [poteto/jsonapi-parser](<https://github.com/poteto/jsonapi-parser>) | 派生仓库，查上游了解原作者。 |
| R247885278 | 2020-03-17 | 仓库 · 非 fork · API 元数据 | [poteto/monkers](<https://github.com/poteto/monkers>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R65421471 | 2016-08-10 | 仓库 · fork · API 元数据 | [poteto/munson](<https://github.com/poteto/munson>) | 派生仓库，查上游了解原作者。 |
| R1163725218 | 2026-02-22 | 仓库 · 非 fork · API 元数据 | [poteto/noodle](<https://github.com/poteto/noodle>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R125012238 | 2018-03-13 | 仓库 · 非 fork · API 元数据 | [poteto/number1.pizza](<https://github.com/poteto/number1.pizza>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R5677120 | 2012-09-04 | 仓库 · fork · API 元数据 | [poteto/octopress-relatedposts](<https://github.com/poteto/octopress-relatedposts>) | 派生仓库，查上游了解原作者。 |
| R98594001 | 2017-07-28 | 仓库 · 非 fork · API 元数据 | [poteto/orion_takehome](<https://github.com/poteto/orion_takehome>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R90512893 | 2017-05-07 | 仓库 · 非 fork · API 元数据 | [poteto/peedy](<https://github.com/poteto/peedy>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R1229159911 | 2026-05-04 | 仓库 · fork · API 元数据 | [poteto/plugins](<https://github.com/poteto/plugins>) | 派生仓库，查上游了解原作者。 |
| R278440286 | 2020-07-09 | 仓库 · 非 fork · API 元数据 | [poteto/poteto](<https://github.com/poteto/poteto>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R1170242703 | 2026-03-01 | 仓库 · 非 fork · API 元数据 | [poteto/poteto.github.io](<https://github.com/poteto/poteto.github.io>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R1034082973 | 2025-08-07 | 仓库 · fork · API 元数据 | [poteto/react](<https://github.com/poteto/react>) | 派生仓库，查上游了解原作者。 |
| R1028631632 | 2025-07-29 | 仓库 · 非 fork · API 元数据 | [poteto/react-compiler-styled-jsx](<https://github.com/poteto/react-compiler-styled-jsx>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R32765661 | 2015-03-23 | 仓库 · fork · API 元数据 | [poteto/react-dropdown](<https://github.com/poteto/react-dropdown>) | 派生仓库，查上游了解原作者。 |
| R32765591 | 2015-03-23 | 仓库 · fork · API 元数据 | [poteto/react-fittext](<https://github.com/poteto/react-fittext>) | 派生仓库，查上游了解原作者。 |
| R27903834 | 2014-12-12 | 仓库 · fork · API 元数据 | [poteto/react-googlemaps](<https://github.com/poteto/react-googlemaps>) | 派生仓库，查上游了解原作者。 |
| R256313321 | 2020-04-16 | 仓库 · fork · API 元数据 | [poteto/react-native](<https://github.com/poteto/react-native>) | 派生仓库，查上游了解原作者。 |
| R27460676 | 2014-12-03 | 仓库 · 非 fork · API 元数据 | [poteto/react-test](<https://github.com/poteto/react-test>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R30576485 | 2015-02-10 | 仓库 · fork · API 元数据 | [poteto/react-typeahead](<https://github.com/poteto/react-typeahead>) | 派生仓库，查上游了解原作者。 |
| R32764584 | 2015-03-23 | 仓库 · fork · API 元数据 | [poteto/react-waypoint](<https://github.com/poteto/react-waypoint>) | 派生仓库，查上游了解原作者。 |
| R503501142 | 2022-06-14 | 仓库 · fork · API 元数据 | [poteto/reactjs.org](<https://github.com/poteto/reactjs.org>) | 派生仓库，查上游了解原作者。 |
| R383833047 | 2021-07-07 | 仓库 · fork · API 元数据 | [poteto/relay](<https://github.com/poteto/relay>) | 派生仓库，查上游了解原作者。 |
| R86002193 | 2017-03-23 | 仓库 · 非 fork · API 元数据 | [poteto/remark-lint-hiring-without-whiteboards-links](<https://github.com/poteto/remark-lint-hiring-without-whiteboards-links>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R936775109 | 2025-02-21 | 仓库 · 非 fork · API 元数据 | [poteto/repro-32440](<https://github.com/poteto/repro-32440>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R65108742 | 2016-08-07 | 仓库 · 非 fork · API 元数据 | [poteto/reverse_proxy](<https://github.com/poteto/reverse_proxy>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R289057174 | 2020-08-20 | 仓库 · 非 fork · API 元数据 | [poteto/rustconf-2020](<https://github.com/poteto/rustconf-2020>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R182629076 | 2019-04-22 | 仓库 · 非 fork · API 元数据 | [poteto/rustic](<https://github.com/poteto/rustic>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R20951974 | 2014-06-18 | 仓库 · fork · API 元数据 | [poteto/select2-rails](<https://github.com/poteto/select2-rails>) | 派生仓库，查上游了解原作者。 |
| R27582166 | 2014-12-05 | 仓库 · 非 fork · API 元数据 | [poteto/steamcircle](<https://github.com/poteto/steamcircle>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R34288218 | 2015-04-20 | 仓库 · 非 fork · API 元数据 | [poteto/styleguides](<https://github.com/poteto/styleguides>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R1263378107 | 2026-06-08 | 仓库 · fork · API 元数据 | [poteto/stylex](<https://github.com/poteto/stylex>) | 派生仓库，查上游了解原作者。 |
| R324425499 | 2020-12-25 | 仓库 · fork · API 元数据 | [poteto/syntax](<https://github.com/poteto/syntax>) | 派生仓库，查上游了解原作者。 |
| R65160389 | 2016-08-08 | 仓库 · 非 fork · API 元数据 | [poteto/terraform](<https://github.com/poteto/terraform>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R114084003 | 2017-12-13 | 仓库 · 非 fork · API 元数据 | [poteto/validated-proxy](<https://github.com/poteto/validated-proxy>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R1317644120 | 2026-07-30 | 仓库 · 非 fork · API 元数据 | [poteto/verification-skill-example](<https://github.com/poteto/verification-skill-example>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R1045193477 | 2025-08-26 | 仓库 · fork · API 元数据 | [poteto/vite](<https://github.com/poteto/vite>) | 派生仓库，查上游了解原作者。 |
| R1047070652 | 2025-08-29 | 仓库 · fork · API 元数据 | [poteto/vite-plugin-react](<https://github.com/poteto/vite-plugin-react>) | 派生仓库，查上游了解原作者。 |
| R75862666 | 2016-12-07 | 仓库 · 非 fork · API 元数据 | [poteto/vscode-tinacious-contrast](<https://github.com/poteto/vscode-tinacious-contrast>) | 账号名下的仓库，创建日期不能代替内容发布日期。 |
| R258327432 | 2020-04-23 | 仓库 · fork · API 元数据 | [poteto/webamp](<https://github.com/poteto/webamp>) | 派生仓库，查上游了解原作者。 |


### GitHub 账户的公开 Gist（230）

收录元数据与可打开的文件入口。许多是同一篇演讲或文章的配套片段。

| 记录 ID | 日期 | 来源与核对状态 | 条目／原始入口 | 提要 |
| --- | --- | --- | --- | --- |
| G1b7dcd9356a29073bea1654a752c6bbb | 2026-05-08 | Gist · API 元数据 | [PR #113294 expanded](<https://gist.github.com/poteto/1b7dcd9356a29073bea1654a752c6bbb>) | 文件：expanded.png、gist-placeholder.png。仅按账户收录，来源和用途以该页为准。 |
| Gf14d459725865aac98d203c8d17ca622 | 2026-05-08 | Gist · API 元数据 | [PR #113294 collapsed](<https://gist.github.com/poteto/f14d459725865aac98d203c8d17ca622>) | 文件：collapsed.png、gist-placeholder.png。仅按账户收录，来源和用途以该页为准。 |
| G04bc66610f82563041eebe555e4a049e | 2026-05-08 | Gist · API 元数据 | [PR #112792 playground](<https://gist.github.com/poteto/04bc66610f82563041eebe555e4a049e>) | 文件：gist-placeholder.png、playground-still-works.png。仅按账户收录，来源和用途以该页为准。 |
| Gdc1661cbbfa69f9411ceed98a31a78fd | 2026-05-08 | Gist · API 元数据 | [PR #112792 killswitch](<https://gist.github.com/poteto/dc1661cbbfa69f9411ceed98a31a78fd>) | 文件：gist-placeholder.png、killswitch.png。仅按账户收录，来源和用途以该页为准。 |
| Gd8e7a1f8b4333af1bf38d73e31e525ca | 2026-05-08 | Gist · API 元数据 | [PR #112792 streaming](<https://gist.github.com/poteto/d8e7a1f8b4333af1bf38d73e31e525ca>) | 文件：gist-placeholder.png、streaming.png。仅按账户收录，来源和用途以该页为准。 |
| G87d5474276c3038b1b8da1d1c06bd6b4 | 2026-05-08 | Gist · API 元数据 | [PR #112792 static](<https://gist.github.com/poteto/87d5474276c3038b1b8da1d1c06bd6b4>) | 文件：gist-placeholder.png、static.png。仅按账户收录，来源和用途以该页为准。 |
| G2cb1549ee4c9a70b959835982e547874 | 2026-05-08 | Gist · API 元数据 | [PR #112792 static](<https://gist.github.com/poteto/2cb1549ee4c9a70b959835982e547874>) | 文件：gist-placeholder.png。仅按账户收录，来源和用途以该页为准。 |
| G9bf9619e99e01bd9d7e044aaf7d131ce | 2026-05-08 | Gist · API 元数据 | [test](<https://gist.github.com/poteto/9bf9619e99e01bd9d7e044aaf7d131ce>) | 文件：gist-placeholder.png。仅按账户收录，来源和用途以该页为准。 |
| G6e8347df9b7b3a9674d4acf641f733d6 | 2026-05-08 | Gist · API 元数据 | [transport error after](<https://gist.github.com/poteto/6e8347df9b7b3a9674d4acf641f733d6>) | 文件：transport-error-after.png。仅按账户收录，来源和用途以该页为准。 |
| Ga4d3a89bed6e81118508ca036f65136b | 2026-05-08 | Gist · API 元数据 | [transport error before](<https://gist.github.com/poteto/a4d3a89bed6e81118508ca036f65136b>) | 文件：transport-error-before.png。仅按账户收录，来源和用途以该页为准。 |
| Gae975a18e5b5a6d854d1f03bc10498af | 2026-05-08 | Gist · API 元数据 | [stream-load-error-after.png](<https://gist.github.com/poteto/ae975a18e5b5a6d854d1f03bc10498af>) | 文件：stream-load-error-after.png。仅按账户收录，来源和用途以该页为准。 |
| G98e8193e960e5b435a726353cffb6a14 | 2026-05-08 | Gist · API 元数据 | [stream-load-error-before.png](<https://gist.github.com/poteto/98e8193e960e5b435a726353cffb6a14>) | 文件：stream-load-error-before.png。仅按账户收录，来源和用途以该页为准。 |
| Gcf159a89714e90b355acd6e4c42a909a | 2021-09-03 | Gist · API 元数据 | [sample-discord-coc.md](<https://gist.github.com/poteto/cf159a89714e90b355acd6e4c42a909a>) | 文件：sample-discord-coc.md。仅按账户收录，来源和用途以该页为准。 |
| G8e109b10ac0997b8c5749f5cce4dcf1b | 2019-03-07 | Gist · API 元数据 | [Looking for a speaker for your upcoming tech conference? I'm an engineering leader and software engineer at Netflix](<https://gist.github.com/poteto/8e109b10ac0997b8c5749f5cce4dcf1b>) | 文件：lauren-tan-speaking.md。仅按账户收录，来源和用途以该页为准。 |
| Gf3186ef2409446b90b7993643693332e | 2019-02-24 | Gist · API 元数据 | [WIP: Create busy placeholders in GCal](<https://gist.github.com/poteto/f3186ef2409446b90b7993643693332e>) | 文件：mark-empty-as-busy.js。仅按账户收录，来源和用途以该页为准。 |
| G20f1a19bad7740ec6f47f90b873d2795 | 2019-02-18 | Gist · API 元数据 | [Quick and dirty script to generate some random dates. Copy/paste into your console, it will copy those dates into y](<https://gist.github.com/poteto/20f1a19bad7740ec6f47f90b873d2795>) | 文件：generate-random-dates.js。仅按账户收录，来源和用途以该页为准。 |
| G3d5667542e87e80c7249227cf301f73c | 2018-03-29 | Gist · API 元数据 | [Treat a Google Sheet like a JSON API](<https://gist.github.com/poteto/3d5667542e87e80c7249227cf301f73c>) | 文件：gas_sheet_as_json.js。仅按账户收录，来源和用途以该页为准。 |
| G0d1cb865f187edd38d9350caed5a6a38 | 2018-02-17 | Gist · API 元数据 | [Delete everyone from your Facebook group! Thanks for the dark UX, FB](<https://gist.github.com/poteto/0d1cb865f187edd38d9350caed5a6a38>) | 文件：FBGroupMemberRemover.js。仅按账户收录，来源和用途以该页为准。 |
| G44e1aac8ed7ad53cd45c7419c655e77d | 2017-12-13 | Gist · API 元数据 | [changeset es6 proxy](<https://gist.github.com/poteto/44e1aac8ed7ad53cd45c7419c655e77d>) | 文件：controllers.application.js、lib.changeset.js、lib.validation-result.js。仅按账户收录，来源和用途以该页为准。 |
| Gf88640bab62390311605981b267484c7 | 2017-10-11 | Gist · API 元数据 | [skeleton-5.js](<https://gist.github.com/poteto/f88640bab62390311605981b267484c7>) | 文件：skeleton-5.js。仅按账户收录，来源和用途以该页为准。 |
| Ge82c8591f7859b2eaa70cb1206fc33f4 | 2017-10-11 | Gist · API 元数据 | [skeleton-4.hbs](<https://gist.github.com/poteto/e82c8591f7859b2eaa70cb1206fc33f4>) | 文件：skeleton-4.hbs。仅按账户收录，来源和用途以该页为准。 |
| G5a569c0406b2edb6b2d5730e74559018 | 2017-10-11 | Gist · API 元数据 | [skeleton-3.hbs](<https://gist.github.com/poteto/5a569c0406b2edb6b2d5730e74559018>) | 文件：skeleton-3.hbs。仅按账户收录，来源和用途以该页为准。 |
| G12acf37d7d76ee0530018cc4a471805f | 2017-10-11 | Gist · API 元数据 | [skeleton-2.js](<https://gist.github.com/poteto/12acf37d7d76ee0530018cc4a471805f>) | 文件：skeleton-2.js。仅按账户收录，来源和用途以该页为准。 |
| Gb7489a0682f38df1f2d4a7aefe1eb9c4 | 2017-10-11 | Gist · API 元数据 | [route loading jank](<https://gist.github.com/poteto/b7489a0682f38df1f2d4a7aefe1eb9c4>) | 文件：controllers.application.js、routes.application.js、templates.application-loading.hbs。仅按账户收录，来源和用途以该页为准。 |
| G73218af3d76a8447fd413af6f6bd039f | 2017-10-11 | Gist · API 元数据 | [skeleton-1.js](<https://gist.github.com/poteto/73218af3d76a8447fd413af6f6bd039f>) | 文件：skeleton-1.js。仅按账户收录，来源和用途以该页为准。 |
| Gc0f98a5b62287d4a88fa80be65d3ba0d | 2017-10-06 | Gist · API 元数据 | [data loader components](<https://gist.github.com/poteto/c0f98a5b62287d4a88fa80be65d3ba0d>) | 文件：components.giphy-loader.js、controllers.application.js、lib.giphy-client.js。仅按账户收录，来源和用途以该页为准。 |
| Gde8c4d4aaf2b2e30f6593b671967c5a6 | 2017-10-06 | Gist · API 元数据 | [make-mixin](<https://gist.github.com/poteto/de8c4d4aaf2b2e30f6593b671967c5a6>) | 文件：controllers.application.js、templates.application.hbs、twiddle.json。仅按账户收录，来源和用途以该页为准。 |
| G7c93dd6bc5228773d86fda43ae678a1f | 2017-05-19 | Gist · API 元数据 | [debounced-input](<https://gist.github.com/poteto/7c93dd6bc5228773d86fda43ae678a1f>) | 文件：components.debounced-input.js、controllers.application.js、templates.application.hbs。仅按账户收录，来源和用途以该页为准。 |
| Gcae4cfdb9d47dc461630a43a1dfca48d | 2017-04-14 | Gist · API 元数据 | [ember-pipeline demo](<https://gist.github.com/poteto/cae4cfdb9d47dc461630a43a1dfca48d>) | 文件：controllers.application.js、templates.application.hbs、twiddle.json。仅按账户收录，来源和用途以该页为准。 |
| G611606709a33c405da755c56338487ce | 2017-04-05 | Gist · API 元数据 | [atmentions](<https://gist.github.com/poteto/611606709a33c405da755c56338487ce>) | 文件：components.comment-box.js、components.mention-atom.js、components.mention-dropdown.js。仅按账户收录，来源和用途以该页为准。 |
| G93c638edfbea9b8bd948d881edb64d20 | 2017-03-08 | Gist · API 元数据 | [deeply set an object](<https://gist.github.com/poteto/93c638edfbea9b8bd948d881edb64d20>) | 文件：controllers.application.js、templates.application.hbs、twiddle.json。仅按账户收录，来源和用途以该页为准。 |
| Gc32e1e48b63da58d64225b861389b709 | 2017-03-08 | Gist · API 元数据 | [Deeply set a value on any Object / Ember.Object, even if the deeply nested objects don't exist yet](<https://gist.github.com/poteto/c32e1e48b63da58d64225b861389b709>) | 文件：readme.md。仅按账户收录，来源和用途以该页为准。 |
| G47b2e58c6e82dc70e93f33b1a1b1514a | 2017-02-23 | Gist · API 元数据 | [Documentation-Driven Development (DDD)](<https://gist.github.com/poteto/47b2e58c6e82dc70e93f33b1a1b1514a>) | 文件：ddd.md。仅按账户收录，来源和用途以该页为准。 |
| G2bd837e57440eaf52a30cc27db7d9e1f | 2017-02-23 | Gist · API 元数据 | [How to mock components](<https://gist.github.com/poteto/2bd837e57440eaf52a30cc27db7d9e1f>) | 文件：controllers.application.js、templates.application.hbs、templates.components.my-component.hbs。仅按账户收录，来源和用途以该页为准。 |
| G803ff1f8cbd5e43d25f04779eb7d27bf | 2016-12-12 | Gist · API 元数据 | [component DI](<https://gist.github.com/poteto/803ff1f8cbd5e43d25f04779eb7d27bf>) | 文件：controllers.application.js、templates.application.hbs、templates.components.yielded-link-to.hbs。仅按账户收录，来源和用途以该页为准。 |
| Gd36f08acbc9ee97c58fc3e3ecc1ac020 | 2016-12-07 | Gist · API 元数据 | [zach](<https://gist.github.com/poteto/d36f08acbc9ee97c58fc3e3ecc1ac020>) | 文件：components.environment-modal.js、controllers.application.js、templates.application.hbs。仅按账户收录，来源和用途以该页为准。 |
| Gad7133a47b104f77cc484e647b98b861 | 2016-11-29 | Gist · API 元数据 | [currying](<https://gist.github.com/poteto/ad7133a47b104f77cc484e647b98b861>) | 文件：controllers.application.js、templates.application.hbs、templates.components.foo-bar.hbs。仅按账户收录，来源和用途以该页为准。 |
| Gebcb5ec7c6eb6b2127ea03b9f2f4696d | 2016-09-22 | Gist · API 元数据 | [each-in contextual components](<https://gist.github.com/poteto/ebcb5ec7c6eb6b2127ea03b9f2f4696d>) | 文件：controllers.application.js、templates.application.hbs、templates.components.x-bar.hbs。仅按账户收录，来源和用途以该页为准。 |
| Ge5068020fea38f3594acf1e15cee89fb | 2016-08-14 | Gist · API 元数据 | [Flatten deeply nested Map in Elixir](<https://gist.github.com/poteto/e5068020fea38f3594acf1e15cee89fb>) | 文件：flatten_nested_json.ex。仅按账户收录，来源和用途以该页为准。 |
| G91bc9a5b455d2be0a958a6991fb3af82 | 2016-08-12 | Gist · API 元数据 | [terra4.ex](<https://gist.github.com/poteto/91bc9a5b455d2be0a958a6991fb3af82>) | 文件：terra4.ex。仅按账户收录，来源和用途以该页为准。 |
| G8eecc8b9e84f4e0c804864c4a71f60e9 | 2016-08-12 | Gist · API 元数据 | [terra3.ex](<https://gist.github.com/poteto/8eecc8b9e84f4e0c804864c4a71f60e9>) | 文件：terra3.ex。仅按账户收录，来源和用途以该页为准。 |
| Gf621130779803c8d443bcb3d24e268e2 | 2016-08-12 | Gist · API 元数据 | [terra2.ex](<https://gist.github.com/poteto/f621130779803c8d443bcb3d24e268e2>) | 文件：terra2.ex。仅按账户收录，来源和用途以该页为准。 |
| G39e19ca0edf3e361da22beeffefac442 | 2016-08-12 | Gist · API 元数据 | [terra1.ex](<https://gist.github.com/poteto/39e19ca0edf3e361da22beeffefac442>) | 文件：terra1.ex。仅按账户收录，来源和用途以该页为准。 |
| G623efb0def87c97855787a1ea05b9513 | 2016-08-12 | Gist · API 元数据 | [siege.txt](<https://gist.github.com/poteto/623efb0def87c97855787a1ea05b9513>) | 文件：siege.txt。仅按账户收录，来源和用途以该页为准。 |
| G717d4c5f774d0b2822e853d67ef7c3a9 | 2016-07-09 | Gist · API 元数据 | [helpers should be pure](<https://gist.github.com/poteto/717d4c5f774d0b2822e853d67ef7c3a9>) | 文件：controllers.application.js、helpers.sort.js、templates.application.hbs。仅按账户收录，来源和用途以该页为准。 |
| Ge31a6415a4e3134770d6875d110da30a | 2016-07-06 | Gist · API 元数据 | [New Twiddle](<https://gist.github.com/poteto/e31a6415a4e3134770d6875d110da30a>) | 文件：controllers.application.js、routes.application.js、templates.application.hbs。仅按账户收录，来源和用途以该页为准。 |
| Gcf68d2a460efd11d0f686a737f43c853 | 2016-07-05 | Gist · API 元数据 | [gistfile1.txt](<https://gist.github.com/poteto/cf68d2a460efd11d0f686a737f43c853>) | 文件：gistfile1.txt。仅按账户收录，来源和用途以该页为准。 |
| G9ff369f3e9801bff588e91d7008372df | 2016-07-05 | Gist · API 元数据 | [Importing CSS into your Ember Twiddle is pretty simple – just import it as a dependency and give it a unique key. T](<https://gist.github.com/poteto/9ff369f3e9801bff588e91d7008372df>) | 文件：twiddle.json。仅按账户收录，来源和用途以该页为准。 |
| Ge5eaa7bee6ed76257f5a62e618c315e8 | 2016-07-01 | Gist · API 元数据 | [ember-changeset-validations demo](<https://gist.github.com/poteto/e5eaa7bee6ed76257f5a62e618c315e8>) | 文件：controllers.application.js、models.user.js、routes.application.js。仅按账户收录，来源和用途以该页为准。 |
| Gf15fe83d2bde526343823b8b8c3d2216 | 2016-06-28 | Gist · API 元数据 | [di-11.js](<https://gist.github.com/poteto/f15fe83d2bde526343823b8b8c3d2216>) | 文件：di-11.js。仅按账户收录，来源和用途以该页为准。 |
| G3dc98b1de07c3606a811b684fe7e7dea | 2016-06-28 | Gist · API 元数据 | [di-10.js](<https://gist.github.com/poteto/3dc98b1de07c3606a811b684fe7e7dea>) | 文件：di-10.js。仅按账户收录，来源和用途以该页为准。 |
| G2ede16af403fdf4d71b27c448cc8d51c | 2016-06-28 | Gist · API 元数据 | [di-9.js](<https://gist.github.com/poteto/2ede16af403fdf4d71b27c448cc8d51c>) | 文件：di-9.js。仅按账户收录，来源和用途以该页为准。 |
| G25ded7ac6fc776e4db9dd5952fafb862 | 2016-06-28 | Gist · API 元数据 | [di-8.hbs](<https://gist.github.com/poteto/25ded7ac6fc776e4db9dd5952fafb862>) | 文件：di-8.hbs。仅按账户收录，来源和用途以该页为准。 |
| G461420f42853486a923aeed36607f850 | 2016-06-28 | Gist · API 元数据 | [di-7.hbs](<https://gist.github.com/poteto/461420f42853486a923aeed36607f850>) | 文件：di-7.hbs。仅按账户收录，来源和用途以该页为准。 |
| G3b171d82bfcff31af676fe23ee39298f | 2016-06-28 | Gist · API 元数据 | [di-6.js](<https://gist.github.com/poteto/3b171d82bfcff31af676fe23ee39298f>) | 文件：di-6.js。仅按账户收录，来源和用途以该页为准。 |
| G69727c257c275a2de529eab6d6dc8d83 | 2016-06-28 | Gist · API 元数据 | [di-5.hbs](<https://gist.github.com/poteto/69727c257c275a2de529eab6d6dc8d83>) | 文件：di-5.hbs。仅按账户收录，来源和用途以该页为准。 |
| G9b0c13c5bd53567d78589f27c0cf4ace | 2016-06-28 | Gist · API 元数据 | [di-4.hbs](<https://gist.github.com/poteto/9b0c13c5bd53567d78589f27c0cf4ace>) | 文件：di-4.hbs。仅按账户收录，来源和用途以该页为准。 |
| G377e51192f79cf77a7e1e76f436e1950 | 2016-06-28 | Gist · API 元数据 | [di-3.js](<https://gist.github.com/poteto/377e51192f79cf77a7e1e76f436e1950>) | 文件：di-3.js。仅按账户收录，来源和用途以该页为准。 |
| G748a1251e7145d279bf92abd9ed57650 | 2016-06-28 | Gist · API 元数据 | [di-2.js](<https://gist.github.com/poteto/748a1251e7145d279bf92abd9ed57650>) | 文件：di-2.js。仅按账户收录，来源和用途以该页为准。 |
| Gba0433eebae0665ddab57a2026b2c3e9 | 2016-06-28 | Gist · API 元数据 | [di-1.js](<https://gist.github.com/poteto/ba0433eebae0665ddab57a2026b2c3e9>) | 文件：di-1.js。仅按账户收录，来源和用途以该页为准。 |
| G3d16531231b6767cb32d1448d2a81ef0 | 2016-06-21 | Gist · API 元数据 | [New Twiddle](<https://gist.github.com/poteto/3d16531231b6767cb32d1448d2a81ef0>) | 文件：controllers.application.js、templates.application.hbs、templates.components.hello-world.hbs。仅按账户收录，来源和用途以该页为准。 |
| G475d403ef880430eccfa8a85fb5aa273 | 2016-06-17 | Gist · API 元数据 | [changeset-13.js](<https://gist.github.com/poteto/475d403ef880430eccfa8a85fb5aa273>) | 文件：changeset-13.js。仅按账户收录，来源和用途以该页为准。 |
| Gcd31a94c3e9380e63df91f9a8cdc7958 | 2016-06-17 | Gist · API 元数据 | [changeset-12.js](<https://gist.github.com/poteto/cd31a94c3e9380e63df91f9a8cdc7958>) | 文件：changeset-12.js。仅按账户收录，来源和用途以该页为准。 |
| G810b36c14f0e1948791041c61fa18c4f | 2016-06-17 | Gist · API 元数据 | [changeset-11.js](<https://gist.github.com/poteto/810b36c14f0e1948791041c61fa18c4f>) | 文件：changeset-11.js。仅按账户收录，来源和用途以该页为准。 |
| G8d2e70b1833cd4b9ac83cf4cb185a05c | 2016-06-17 | Gist · API 元数据 | [changeset-10.js](<https://gist.github.com/poteto/8d2e70b1833cd4b9ac83cf4cb185a05c>) | 文件：changeset-10.js。仅按账户收录，来源和用途以该页为准。 |
| G4cff779316ec781a951fd09f254e3540 | 2016-06-17 | Gist · API 元数据 | [changeset-9.hbs](<https://gist.github.com/poteto/4cff779316ec781a951fd09f254e3540>) | 文件：changeset-9.hbs。仅按账户收录，来源和用途以该页为准。 |
| Gc6089a9ace2d8faca3b2fe0487a39c1d | 2016-06-17 | Gist · API 元数据 | [changeset-8.hbs](<https://gist.github.com/poteto/c6089a9ace2d8faca3b2fe0487a39c1d>) | 文件：changeset-8.hbs。仅按账户收录，来源和用途以该页为准。 |
| G978648d1d99f66884c451fd6fbdf5e73 | 2016-06-17 | Gist · API 元数据 | [changeset-7.js](<https://gist.github.com/poteto/978648d1d99f66884c451fd6fbdf5e73>) | 文件：changeset-7.js。仅按账户收录，来源和用途以该页为准。 |
| G9c3bfc5e86ddb7e375a79de8a287f2c6 | 2016-06-17 | Gist · API 元数据 | [changeset-6.js](<https://gist.github.com/poteto/9c3bfc5e86ddb7e375a79de8a287f2c6>) | 文件：changeset-6.js。仅按账户收录，来源和用途以该页为准。 |
| Gd665d3dcfab9e9f59befc52858172cba | 2016-06-17 | Gist · API 元数据 | [changeset-5.js](<https://gist.github.com/poteto/d665d3dcfab9e9f59befc52858172cba>) | 文件：changeset-5.js。仅按账户收录，来源和用途以该页为准。 |
| G8917301045930bf0aa287ed95a812af3 | 2016-06-17 | Gist · API 元数据 | [changeset-4.js](<https://gist.github.com/poteto/8917301045930bf0aa287ed95a812af3>) | 文件：changeset-4.js。仅按账户收录，来源和用途以该页为准。 |
| Gbbb048cc376b86087d5c1a070859eac6 | 2016-06-17 | Gist · API 元数据 | [changeset-3.js](<https://gist.github.com/poteto/bbb048cc376b86087d5c1a070859eac6>) | 文件：changeset-3.js。仅按账户收录，来源和用途以该页为准。 |
| Gb21ce3c15e0aece1c241efe4297d98ad | 2016-06-17 | Gist · API 元数据 | [changeset-2.js](<https://gist.github.com/poteto/b21ce3c15e0aece1c241efe4297d98ad>) | 文件：changeset-2.js。仅按账户收录，来源和用途以该页为准。 |
| Gb163125c384ae06506a1f402302c7f39 | 2016-06-17 | Gist · API 元数据 | [changeset-1.js](<https://gist.github.com/poteto/b163125c384ae06506a1f402302c7f39>) | 文件：changeset-1.js。仅按账户收录，来源和用途以该页为准。 |
| Gb022b7a3a59ba087bc34f11673d1b6d0 | 2016-06-14 | Gist · API 元数据 | [freeze-it](<https://gist.github.com/poteto/b022b7a3a59ba087bc34f11673d1b6d0>) | 文件：controllers.application.js、templates.application.hbs、twiddle.json。仅按账户收录，来源和用途以该页为准。 |
| G928fa0f66c7a96da2901f1aa4dcd5970 | 2016-06-14 | Gist · API 元数据 | [derp](<https://gist.github.com/poteto/928fa0f66c7a96da2901f1aa4dcd5970>) | 文件：controllers.application.js、templates.application.hbs、twiddle.json。仅按账户收录，来源和用途以该页为准。 |
| Gb4e4db63691565601ecf178e7453ce94 | 2016-05-13 | Gist · API 元数据 | [client.ex](<https://gist.github.com/poteto/b4e4db63691565601ecf178e7453ce94>) | 文件：client.ex、dwolla.ex、service.ex。仅按账户收录，来源和用途以该页为准。 |
| G1e12485c386ca30f7ee719128d30522c | 2016-04-21 | Gist · API 元数据 | [composable-7.hbs](<https://gist.github.com/poteto/1e12485c386ca30f7ee719128d30522c>) | 文件：composable-7.hbs。仅按账户收录，来源和用途以该页为准。 |
| Ga2b36bc8b21e8967b03dd6f1b2203a0f | 2016-04-21 | Gist · API 元数据 | [composable-6.js](<https://gist.github.com/poteto/a2b36bc8b21e8967b03dd6f1b2203a0f>) | 文件：composable-6.js。仅按账户收录，来源和用途以该页为准。 |
| Gce9b4cf84b129250ef76ca0d23a307c4 | 2016-04-21 | Gist · API 元数据 | [composable-5.hbs](<https://gist.github.com/poteto/ce9b4cf84b129250ef76ca0d23a307c4>) | 文件：composable-5.hbs。仅按账户收录，来源和用途以该页为准。 |
| Gf219e29e836b4e35eaacd956812faa03 | 2016-04-21 | Gist · API 元数据 | [composable-4.hbs](<https://gist.github.com/poteto/f219e29e836b4e35eaacd956812faa03>) | 文件：composable-4.hbs。仅按账户收录，来源和用途以该页为准。 |
| G8d336de4894dfad752e8dfae1352a5b6 | 2016-04-21 | Gist · API 元数据 | [composable-3.ex](<https://gist.github.com/poteto/8d336de4894dfad752e8dfae1352a5b6>) | 文件：composable-3.ex。仅按账户收录，来源和用途以该页为准。 |
| G0cc935e75d92d28b8a8e49c37514d686 | 2016-04-21 | Gist · API 元数据 | [composable-2.hbs](<https://gist.github.com/poteto/0cc935e75d92d28b8a8e49c37514d686>) | 文件：composable-2.hbs。仅按账户收录，来源和用途以该页为准。 |
| Gd1e6a0a269622dce30f607545fcb3a77 | 2016-04-21 | Gist · API 元数据 | [composable-1.hbs](<https://gist.github.com/poteto/d1e6a0a269622dce30f607545fcb3a77>) | 文件：composable-1.hbs。仅按账户收录，来源和用途以该页为准。 |
| Gdfa98baa974822731195becf0948845a | 2016-04-21 | Gist · API 元数据 | [route-action-5.js](<https://gist.github.com/poteto/dfa98baa974822731195becf0948845a>) | 文件：route-action-5.js。仅按账户收录，来源和用途以该页为准。 |
| G83cd8fc23cda758541a4d529d68fa195 | 2016-04-21 | Gist · API 元数据 | [route-action-4.js](<https://gist.github.com/poteto/83cd8fc23cda758541a4d529d68fa195>) | 文件：route-action-4.js。仅按账户收录，来源和用途以该页为准。 |
| G68dfa335aec11d9224687534c3835e5b | 2016-04-21 | Gist · API 元数据 | [route-action-3.js](<https://gist.github.com/poteto/68dfa335aec11d9224687534c3835e5b>) | 文件：route-action-3.js。仅按账户收录，来源和用途以该页为准。 |
| Gd929304292018f1b08cd12cddc34bf60 | 2016-04-21 | Gist · API 元数据 | [route-action-2.hbs](<https://gist.github.com/poteto/d929304292018f1b08cd12cddc34bf60>) | 文件：route-action-2.hbs。仅按账户收录，来源和用途以该页为准。 |
| Gf76b8c3288cfd74222816057fa16fb87 | 2016-04-21 | Gist · API 元数据 | [route-action-1.hbs](<https://gist.github.com/poteto/f76b8c3288cfd74222816057fa16fb87>) | 文件：route-action-1.hbs。仅按账户收录，来源和用途以该页为准。 |
| G872f4a84bfda8499904cb33f6348154d | 2016-04-19 | Gist · API 元数据 | [nuked parent route](<https://gist.github.com/poteto/872f4a84bfda8499904cb33f6348154d>) | 文件：controllers.application.js、router.js、routes.index.js。仅按账户收录，来源和用途以该页为准。 |
| G36c7751b10d6fcd85e96f40ef268b854 | 2016-04-19 | Gist · API 元数据 | [keybase.md](<https://gist.github.com/poteto/36c7751b10d6fcd85e96f40ef268b854>) | 文件：keybase.md。仅按账户收录，来源和用途以该页为准。 |
| G3851482c453c0269ce15 | 2016-03-17 | Gist · API 元数据 | [route-action-5.js](<https://gist.github.com/poteto/3851482c453c0269ce15>) | 文件：route-action-5.js。仅按账户收录，来源和用途以该页为准。 |
| Gf2e1c0a3890225aff895 | 2016-03-17 | Gist · API 元数据 | [route-action-4.js](<https://gist.github.com/poteto/f2e1c0a3890225aff895>) | 文件：route-action-4.js。仅按账户收录，来源和用途以该页为准。 |
| G8b42c7bfda52e447c3fc | 2016-03-17 | Gist · API 元数据 | [route-action-3.js](<https://gist.github.com/poteto/8b42c7bfda52e447c3fc>) | 文件：route-action-3.js。仅按账户收录，来源和用途以该页为准。 |
| G0b1b29926b3336b5142c | 2016-03-17 | Gist · API 元数据 | [route-action-2.hbs](<https://gist.github.com/poteto/0b1b29926b3336b5142c>) | 文件：route-action-2.hbs。仅按账户收录，来源和用途以该页为准。 |
| Gd70a5b7517c0d5814dba | 2016-03-17 | Gist · API 元数据 | [route-action-1.hbs](<https://gist.github.com/poteto/d70a5b7517c0d5814dba>) | 文件：route-action-1.hbs。仅按账户收录，来源和用途以该页为准。 |
| G37b71a01e2ff9d062628 | 2016-03-11 | Gist · API 元数据 | [When you don't know what keys to observe for a CP, you can use a macro that determines the keys at runtime.](<https://gist.github.com/poteto/37b71a01e2ff9d062628>) | 文件：cp-macro.js。仅按账户收录，来源和用途以该页为准。 |
| Gf857fbc4e65c5f717114 | 2016-02-26 | Gist · API 元数据 | [test pipe](<https://gist.github.com/poteto/f857fbc4e65c5f717114>) | 文件：application.controller.js、application.template.hbs、helpers.append.js。仅按账户收录，来源和用途以该页为准。 |
| Gaa6660ffdccc0ee7a2d4 | 2016-02-18 | Gist · API 元数据 | [Function composition](<https://gist.github.com/poteto/aa6660ffdccc0ee7a2d4>) | 文件：application.controller.js、application.template.hbs、foo-bar.template.hbs。仅按账户收录，来源和用途以该页为准。 |
| Ga385e0bf774b812b6668 | 2016-02-10 | Gist · API 元数据 | [ember-toggle-helper](<https://gist.github.com/poteto/a385e0bf774b812b6668>) | 文件：application.controller.js、application.template.hbs、helpers.toggle.js。仅按账户收录，来源和用途以该页为准。 |
| Gf444c8c8883f7fe75108 | 2016-02-04 | Gist · API 元数据 | [test](<https://gist.github.com/poteto/f444c8c8883f7fe75108>) | 文件：application.controller.js、application.template.hbs、helpers.not.js。仅按账户收录，来源和用途以该页为准。 |
| Gc14b1d23405a6eaca312 | 2015-12-08 | Gist · API 元数据 | [JSON for usecases](<https://gist.github.com/poteto/c14b1d23405a6eaca312>) | 文件：uc1.json、uc2.json、uc3.json。仅按账户收录，来源和用途以该页为准。 |
| G0ad6b08e96e1b22813cf | 2015-12-05 | Gist · API 元数据 | [thing.js](<https://gist.github.com/poteto/0ad6b08e96e1b22813cf>) | 文件：thing.js。仅按账户收录，来源和用途以该页为准。 |
| G8c0394e359ed1ae8066b | 2015-12-03 | Gist · API 元数据 | [sbc-4.hbs](<https://gist.github.com/poteto/8c0394e359ed1ae8066b>) | 文件：sbc-4.hbs。仅按账户收录，来源和用途以该页为准。 |
| G5ab05ee63f73d61af2cc | 2015-12-03 | Gist · API 元数据 | [sbc-3.js](<https://gist.github.com/poteto/5ab05ee63f73d61af2cc>) | 文件：sbc-3.js。仅按账户收录，来源和用途以该页为准。 |
| G832411f541ec2b73cdc1 | 2015-12-03 | Gist · API 元数据 | [sbc-2.js](<https://gist.github.com/poteto/832411f541ec2b73cdc1>) | 文件：sbc-2.js。仅按账户收录，来源和用途以该页为准。 |
| Ge99f090fbe036fccc385 | 2015-12-03 | Gist · API 元数据 | [sbc-1.hbs](<https://gist.github.com/poteto/e99f090fbe036fccc385>) | 文件：sbc-1.hbs。仅按账户收录，来源和用途以该页为准。 |
| G33c48a0db328dd803ca9 | 2015-12-01 | Gist · API 元数据 | [click-outside.js](<https://gist.github.com/poteto/33c48a0db328dd803ca9>) | 文件：click-outside.js。仅按账户收录，来源和用途以该页为准。 |
| G9dc36a3e856ba0ce010d | 2015-11-24 | Gist · API 元数据 | [Converts a HTML table with `thead` and `tbody` into an array of objects. You can then use JSON.stringify(json) or c](<https://gist.github.com/poteto/9dc36a3e856ba0ce010d>) | 文件：bookmarklet.js、table-to-json.js。仅按账户收录，来源和用途以该页为准。 |
| G8d13a31a67312c647161 | 2015-11-12 | Gist · API 元数据 | [fp5.hbs](<https://gist.github.com/poteto/8d13a31a67312c647161>) | 文件：fp5.hbs。仅按账户收录，来源和用途以该页为准。 |
| G8f48ea31674f5f1e79e3 | 2015-11-12 | Gist · API 元数据 | [fp5.js](<https://gist.github.com/poteto/8f48ea31674f5f1e79e3>) | 文件：fp5.js。仅按账户收录，来源和用途以该页为准。 |
| Ge7b9569131286045f679 | 2015-11-12 | Gist · API 元数据 | [fp4.hbs](<https://gist.github.com/poteto/e7b9569131286045f679>) | 文件：fp4.hbs。仅按账户收录，来源和用途以该页为准。 |
| G72d585c4b2f09ee38eae | 2015-11-12 | Gist · API 元数据 | [fp4.js](<https://gist.github.com/poteto/72d585c4b2f09ee38eae>) | 文件：fp4.js。仅按账户收录，来源和用途以该页为准。 |
| Gce0f7f5dc992a9874a1e | 2015-11-12 | Gist · API 元数据 | [fp3-2.hbs](<https://gist.github.com/poteto/ce0f7f5dc992a9874a1e>) | 文件：fp3-2.hbs。仅按账户收录，来源和用途以该页为准。 |
| G63c275604c91b08a77a5 | 2015-11-12 | Gist · API 元数据 | [fp3.hbs](<https://gist.github.com/poteto/63c275604c91b08a77a5>) | 文件：fp3.hbs。仅按账户收录，来源和用途以该页为准。 |
| G9eca18320477eaa7c27e | 2015-11-12 | Gist · API 元数据 | [fp3.js](<https://gist.github.com/poteto/9eca18320477eaa7c27e>) | 文件：fp3.js。仅按账户收录，来源和用途以该页为准。 |
| G9006487fb79361992ba5 | 2015-11-12 | Gist · API 元数据 | [fp2.js](<https://gist.github.com/poteto/9006487fb79361992ba5>) | 文件：fp2.js。仅按账户收录，来源和用途以该页为准。 |
| G049e23777c547175a7ca | 2015-11-12 | Gist · API 元数据 | [fp1.hbs](<https://gist.github.com/poteto/049e23777c547175a7ca>) | 文件：fp1.hbs。仅按账户收录，来源和用途以该页为准。 |
| G975c6370e6ba6e912c43 | 2015-11-12 | Gist · API 元数据 | [fp1.js](<https://gist.github.com/poteto/975c6370e6ba6e912c43>) | 文件：fp1.js。仅按账户收录，来源和用途以该页为准。 |
| Ge3d1a713c78af35e96c4 | 2015-10-23 | Gist · API 元数据 | [Upgrading to El Capitan](<https://gist.github.com/poteto/e3d1a713c78af35e96c4>) | 文件：upgrade.md。仅按账户收录，来源和用途以该页为准。 |
| G416738a54b93a8ee6074 | 2015-10-12 | Gist · API 元数据 | [https://trello.com/jobs/ecmascript-developer](<https://gist.github.com/poteto/416738a54b93a8ee6074>) | 文件：trello-puzzle.md。仅按账户收录，来源和用途以该页为准。 |
| G69adca72f56d057bbe2d | 2015-10-09 | Gist · API 元数据 | [ember-workshop.md](<https://gist.github.com/poteto/69adca72f56d057bbe2d>) | 文件：ember-workshop.md。仅按账户收录，来源和用途以该页为准。 |
| G9b3fed724b8bedd8342b | 2015-09-24 | Gist · API 元数据 | [use-pojos-not-switch.js](<https://gist.github.com/poteto/9b3fed724b8bedd8342b>) | 文件：use-pojos-not-switch.js。仅按账户收录，来源和用途以该页为准。 |
| G6238d2a748bb7ff61bb9 | 2015-09-22 | Gist · API 元数据 | [Import a global](<https://gist.github.com/poteto/6238d2a748bb7ff61bb9>) | 文件：shim.js。仅按账户收录，来源和用途以该页为准。 |
| G0c8746c5ac53ab0d3656 | 2015-09-17 | Gist · API 元数据 | [Install PhantomJS 2 for TravisCI](<https://gist.github.com/poteto/0c8746c5ac53ab0d3656>) | 文件：.travis.yml。仅按账户收录，来源和用途以该页为准。 |
| G31cc57d461b5ad1902f4 | 2015-08-12 | Gist · API 元数据 | [In Ember-CLI, transforms are located in app/transforms/name.js](<https://gist.github.com/poteto/31cc57d461b5ad1902f4>) | 文件：array.js、object.js。仅按账户收录，来源和用途以该页为准。 |
| G46828d8625ccffc10db0 | 2015-08-07 | Gist · API 元数据 | [metrics-9-2.js](<https://gist.github.com/poteto/46828d8625ccffc10db0>) | 文件：metrics-9-2.js。仅按账户收录，来源和用途以该页为准。 |
| Gad4048f95ee29c701167 | 2015-08-07 | Gist · API 元数据 | [metrics-13.js](<https://gist.github.com/poteto/ad4048f95ee29c701167>) | 文件：metrics-13.js。仅按账户收录，来源和用途以该页为准。 |
| G9ad3aa6ab9e30763f930 | 2015-08-07 | Gist · API 元数据 | [metrics-12.js](<https://gist.github.com/poteto/9ad3aa6ab9e30763f930>) | 文件：metrics-12.js。仅按账户收录，来源和用途以该页为准。 |
| G7974ee29bfb4b72379f6 | 2015-08-07 | Gist · API 元数据 | [metrics-11.js](<https://gist.github.com/poteto/7974ee29bfb4b72379f6>) | 文件：metrics-11.js。仅按账户收录，来源和用途以该页为准。 |
| G9eb28c28e419dca58c80 | 2015-08-07 | Gist · API 元数据 | [metrics-10.js](<https://gist.github.com/poteto/9eb28c28e419dca58c80>) | 文件：metrics-10.js。仅按账户收录，来源和用途以该页为准。 |
| G251ac898ca02589fdc2d | 2015-08-07 | Gist · API 元数据 | [metrics-9.js](<https://gist.github.com/poteto/251ac898ca02589fdc2d>) | 文件：metrics-9.js。仅按账户收录，来源和用途以该页为准。 |
| Ge553f03f895e4c068940 | 2015-08-07 | Gist · API 元数据 | [metrics-8.js](<https://gist.github.com/poteto/e553f03f895e4c068940>) | 文件：metrics-8.js。仅按账户收录，来源和用途以该页为准。 |
| Gb8c9209e2f435279f5ba | 2015-08-07 | Gist · API 元数据 | [metrics-7.js](<https://gist.github.com/poteto/b8c9209e2f435279f5ba>) | 文件：metrics-7.js。仅按账户收录，来源和用途以该页为准。 |
| G061f1543f823bea41c5f | 2015-08-07 | Gist · API 元数据 | [metrics-6.js](<https://gist.github.com/poteto/061f1543f823bea41c5f>) | 文件：metrics-6.js。仅按账户收录，来源和用途以该页为准。 |
| G8c498756de05e5e4308f | 2015-08-07 | Gist · API 元数据 | [metrics-5.js](<https://gist.github.com/poteto/8c498756de05e5e4308f>) | 文件：metrics-5.js。仅按账户收录，来源和用途以该页为准。 |
| Gf0d53ad8a23752aea549 | 2015-08-07 | Gist · API 元数据 | [metrics-4.js](<https://gist.github.com/poteto/f0d53ad8a23752aea549>) | 文件：metrics-4.js。仅按账户收录，来源和用途以该页为准。 |
| G2e4cbaf2a43a93497937 | 2015-08-07 | Gist · API 元数据 | [metrics-3.js](<https://gist.github.com/poteto/2e4cbaf2a43a93497937>) | 文件：metrics-3.js。仅按账户收录，来源和用途以该页为准。 |
| G58b48677bcf01fc7f90c | 2015-08-07 | Gist · API 元数据 | [metrics-2.js](<https://gist.github.com/poteto/58b48677bcf01fc7f90c>) | 文件：metrics-2.js。仅按账户收录，来源和用途以该页为准。 |
| Gb699b125d795c166be1e | 2015-08-07 | Gist · API 元数据 | [metrics-1.js](<https://gist.github.com/poteto/b699b125d795c166be1e>) | 文件：metrics-1.js。仅按账户收录，来源和用途以该页为准。 |
| Gbe303cdc146a12cc3d63 | 2015-07-13 | Gist · API 元数据 | [example-acceptance-test.js](<https://gist.github.com/poteto/be303cdc146a12cc3d63>) | 文件：example-acceptance-test.js、onboard.js、page-object.js。仅按账户收录，来源和用途以该页为准。 |
| Gb1cd5af94bf7ce38045b | 2015-06-01 | Gist · API 元数据 | [crumbly-11.hbs](<https://gist.github.com/poteto/b1cd5af94bf7ce38045b>) | 文件：crumbly-11.hbs。仅按账户收录，来源和用途以该页为准。 |
| G6e4d18b261731102b289 | 2015-06-01 | Gist · API 元数据 | [crumbly-10.js](<https://gist.github.com/poteto/6e4d18b261731102b289>) | 文件：crumbly-10.js。仅按账户收录，来源和用途以该页为准。 |
| Ged4c64bbb886b0314ba2 | 2015-06-01 | Gist · API 元数据 | [crumbly-9.js](<https://gist.github.com/poteto/ed4c64bbb886b0314ba2>) | 文件：crumbly-9.js。仅按账户收录，来源和用途以该页为准。 |
| G6e95b2e9228126336e7b | 2015-06-01 | Gist · API 元数据 | [crumbly-8.js](<https://gist.github.com/poteto/6e95b2e9228126336e7b>) | 文件：crumbly-8.js。仅按账户收录，来源和用途以该页为准。 |
| G24e2c8ffec76375ecc58 | 2015-06-01 | Gist · API 元数据 | [crumbly-7.js](<https://gist.github.com/poteto/24e2c8ffec76375ecc58>) | 文件：crumbly-7.js。仅按账户收录，来源和用途以该页为准。 |
| Gf92c2f7b5c00aa792831 | 2015-06-01 | Gist · API 元数据 | [crumbly-6.js](<https://gist.github.com/poteto/f92c2f7b5c00aa792831>) | 文件：crumbly-6.js。仅按账户收录，来源和用途以该页为准。 |
| Ga997d785b2d8a1ffa47d | 2015-06-01 | Gist · API 元数据 | [crumbly-5.js](<https://gist.github.com/poteto/a997d785b2d8a1ffa47d>) | 文件：crumbly-5.js。仅按账户收录，来源和用途以该页为准。 |
| G1751beb683521fd60ab7 | 2015-06-01 | Gist · API 元数据 | [crumbly-4.js](<https://gist.github.com/poteto/1751beb683521fd60ab7>) | 文件：crumbly-4.js。仅按账户收录，来源和用途以该页为准。 |
| G7223c6a2af84fb1d49e5 | 2015-06-01 | Gist · API 元数据 | [crumbly-3.js](<https://gist.github.com/poteto/7223c6a2af84fb1d49e5>) | 文件：crumbly-3.js。仅按账户收录，来源和用途以该页为准。 |
| G959ded250e28f3d6a202 | 2015-06-01 | Gist · API 元数据 | [crumbly-2.js](<https://gist.github.com/poteto/959ded250e28f3d6a202>) | 文件：crumbly-2.js。仅按账户收录，来源和用途以该页为准。 |
| Ga028c60d04ba688c1aad | 2015-06-01 | Gist · API 元数据 | [crumbly-1.js](<https://gist.github.com/poteto/a028c60d04ba688c1aad>) | 文件：crumbly-1.js。仅按账户收录，来源和用途以该页为准。 |
| Gac77d6f463795da182ba | 2015-05-11 | Gist · API 元数据 | [currying.scss](<https://gist.github.com/poteto/ac77d6f463795da182ba>) | 文件：currying.scss。仅按账户收录，来源和用途以该页为准。 |
| G61ee66d808d947cb326a | 2015-04-23 | Gist · API 元数据 | [ember-listings.css](<https://gist.github.com/poteto/61ee66d808d947cb326a>) | 文件：ember-listings.css。仅按账户收录，来源和用途以该页为准。 |
| Gcc39d464955c82d82048 | 2015-04-17 | Gist · API 元数据 | [in-viewport-12.js](<https://gist.github.com/poteto/cc39d464955c82d82048>) | 文件：in-viewport-12.js。仅按账户收录，来源和用途以该页为准。 |
| G07955e81c008bd4998a7 | 2015-04-17 | Gist · API 元数据 | [in-viewport-11.js](<https://gist.github.com/poteto/07955e81c008bd4998a7>) | 文件：in-viewport-11.js。仅按账户收录，来源和用途以该页为准。 |
| G728bc5dc95e8342ebca6 | 2015-04-17 | Gist · API 元数据 | [in-viewport-10.js](<https://gist.github.com/poteto/728bc5dc95e8342ebca6>) | 文件：in-viewport-10.js。仅按账户收录，来源和用途以该页为准。 |
| Gd39fed02ff5274ccb68c | 2015-04-17 | Gist · API 元数据 | [in-viewport-9.js](<https://gist.github.com/poteto/d39fed02ff5274ccb68c>) | 文件：in-viewport-9.js。仅按账户收录，来源和用途以该页为准。 |
| Gf680f83cfeed0aebef83 | 2015-04-17 | Gist · API 元数据 | [in-viewport-8.js](<https://gist.github.com/poteto/f680f83cfeed0aebef83>) | 文件：in-viewport-8.js。仅按账户收录，来源和用途以该页为准。 |
| Ge8991ba667fa8380280c | 2015-04-17 | Gist · API 元数据 | [in-viewport-7.js](<https://gist.github.com/poteto/e8991ba667fa8380280c>) | 文件：in-viewport-7.js。仅按账户收录，来源和用途以该页为准。 |
| G821b6e56f372c72e6bbc | 2015-04-17 | Gist · API 元数据 | [in-viewport-6.js](<https://gist.github.com/poteto/821b6e56f372c72e6bbc>) | 文件：in-viewport-6.js。仅按账户收录，来源和用途以该页为准。 |
| Geadecd5ac366ab068245 | 2015-04-17 | Gist · API 元数据 | [in-viewport-5.js](<https://gist.github.com/poteto/eadecd5ac366ab068245>) | 文件：in-viewport-5.js。仅按账户收录，来源和用途以该页为准。 |
| G161bdaeb82e94f8ec232 | 2015-04-17 | Gist · API 元数据 | [in-viewport-4.js](<https://gist.github.com/poteto/161bdaeb82e94f8ec232>) | 文件：in-viewport-4.js。仅按账户收录，来源和用途以该页为准。 |
| G43b93d3ce6ed16d6612e | 2015-04-17 | Gist · API 元数据 | [in-viewport-3.js](<https://gist.github.com/poteto/43b93d3ce6ed16d6612e>) | 文件：in-viewport-3.js。仅按账户收录，来源和用途以该页为准。 |
| Gee739ab49344fc57c8dc | 2015-04-17 | Gist · API 元数据 | [in-viewport-2.js](<https://gist.github.com/poteto/ee739ab49344fc57c8dc>) | 文件：in-viewport-2.js。仅按账户收录，来源和用途以该页为准。 |
| G5fcf542e8103f41fc094 | 2015-04-17 | Gist · API 元数据 | [is-in-viewport.js](<https://gist.github.com/poteto/5fcf542e8103f41fc094>) | 文件：is-in-viewport.js。仅按账户收录，来源和用途以该页为准。 |
| G203399f142a65b8044e1 | 2015-04-17 | Gist · API 元数据 | [in-viewport-1.js](<https://gist.github.com/poteto/203399f142a65b8044e1>) | 文件：in-viewport-1.js。仅按账户收录，来源和用途以该页为准。 |
| G207e71c2552d9e5e7078 | 2015-04-17 | Gist · API 元数据 | [package.json](<https://gist.github.com/poteto/207e71c2552d9e5e7078>) | 文件：package.json。仅按账户收录，来源和用途以该页为准。 |
| G8520d04badf7198104a9 | 2015-02-10 | Gist · API 元数据 | [Mock for `google-maps-infobox` in Jest.js](<https://gist.github.com/poteto/8520d04badf7198104a9>) | 文件：google-maps-infobox-mock.js。仅按账户收录，来源和用途以该页为准。 |
| G168aecea095e39f9cb0e | 2015-02-04 | Gist · API 元数据 | [loading.hbs](<https://gist.github.com/poteto/168aecea095e39f9cb0e>) | 文件：loading.hbs。仅按账户收录，来源和用途以该页为准。 |
| G6bf65d48947cdfb9cd89 | 2015-02-04 | Gist · API 元数据 | [loading-message.hbs](<https://gist.github.com/poteto/6bf65d48947cdfb9cd89>) | 文件：loading-message.hbs。仅按账户收录，来源和用途以该页为准。 |
| Ga3a23caada4b8f24b563 | 2015-02-04 | Gist · API 元数据 | [loading.scss](<https://gist.github.com/poteto/a3a23caada4b8f24b563>) | 文件：loading.scss。仅按账户收录，来源和用途以该页为准。 |
| Gbc27bb04d51f408dd48a | 2015-02-04 | Gist · API 元数据 | [sample.es6](<https://gist.github.com/poteto/bc27bb04d51f408dd48a>) | 文件：sample.es6。仅按账户收录，来源和用途以该页为准。 |
| Ge4551686bf2a152da57f | 2015-02-04 | Gist · API 元数据 | [loading-message.es6](<https://gist.github.com/poteto/e4551686bf2a152da57f>) | 文件：loading-message.es6。仅按账户收录，来源和用途以该页为准。 |
| Gf5b26831013d37e062e5 | 2015-02-04 | Gist · API 元数据 | [draggable.scss](<https://gist.github.com/poteto/f5b26831013d37e062e5>) | 文件：draggable.scss。仅按账户收录，来源和用途以该页为准。 |
| G37a32fa0978d5286f4a3 | 2015-02-04 | Gist · API 元数据 | [controller.es6](<https://gist.github.com/poteto/37a32fa0978d5286f4a3>) | 文件：controller.es6。仅按账户收录，来源和用途以该页为准。 |
| G31147b9d9a53cddfbf6e | 2015-02-04 | Gist · API 元数据 | [snippet.es6](<https://gist.github.com/poteto/31147b9d9a53cddfbf6e>) | 文件：snippet.es6。仅按账户收录，来源和用途以该页为准。 |
| G5fcab739360a64a50582 | 2015-02-04 | Gist · API 元数据 | [index.hbs](<https://gist.github.com/poteto/5fcab739360a64a50582>) | 文件：index.hbs。仅按账户收录，来源和用途以该页为准。 |
| G2096423466836d6a6cdd | 2015-02-04 | Gist · API 元数据 | [draggable-item.es6](<https://gist.github.com/poteto/2096423466836d6a6cdd>) | 文件：draggable-item.es6、draggable-item.hbs。仅按账户收录，来源和用途以该页为准。 |
| Gc9615fb696c57b02ab19 | 2015-02-04 | Gist · API 元数据 | [draggable-dropzone.es6](<https://gist.github.com/poteto/c9615fb696c57b02ab19>) | 文件：draggable-dropzone.es6、draggable-dropzone.hbs。仅按账户收录，来源和用途以该页为准。 |
| Gd789ed3cc6b69bcdf579 | 2015-02-01 | Gist · API 元数据 | [flash-message-object-destroy.js](<https://gist.github.com/poteto/d789ed3cc6b69bcdf579>) | 文件：flash-message-object-destroy.js。仅按账户收录，来源和用途以该页为准。 |
| G762f6356e9d9717e5259 | 2015-02-01 | Gist · API 元数据 | [flash-message-object-destroy-later.js](<https://gist.github.com/poteto/762f6356e9d9717e5259>) | 文件：flash-message-object-destroy-later.js。仅按账户收录，来源和用途以该页为准。 |
| G8279269cdaa39f59ea75 | 2015-02-01 | Gist · API 元数据 | [flash-message-object-props.js](<https://gist.github.com/poteto/8279269cdaa39f59ea75>) | 文件：flash-message-object-props.js。仅按账户收录，来源和用途以该页为准。 |
| G878bb800268b1dd8f97a | 2015-02-01 | Gist · API 元数据 | [add.js](<https://gist.github.com/poteto/878bb800268b1dd8f97a>) | 文件：add.js。仅按账户收录，来源和用途以该页为准。 |
| Ga7ac19a8bc4b81a37b07 | 2015-02-01 | Gist · API 元数据 | [new-flash-message.js](<https://gist.github.com/poteto/a7ac19a8bc4b81a37b07>) | 文件：new-flash-message.js。仅按账户收录，来源和用途以该页为准。 |
| G79c14ed182f14ef7044a | 2015-02-01 | Gist · API 元数据 | [public.js](<https://gist.github.com/poteto/79c14ed182f14ef7044a>) | 文件：public.js。仅按账户收录，来源和用途以该页为准。 |
| G5021b5155c74cfd10c0c | 2015-02-01 | Gist · API 元数据 | [public.js](<https://gist.github.com/poteto/5021b5155c74cfd10c0c>) | 文件：public.js。仅按账户收录，来源和用途以该页为准。 |
| G80ae51d3045f2da00fe0 | 2015-02-01 | Gist · API 元数据 | [props.js](<https://gist.github.com/poteto/80ae51d3045f2da00fe0>) | 文件：props.js。仅按账户收录，来源和用途以该页为准。 |
| G5db523d436c6aaa3d02e | 2015-02-01 | Gist · API 元数据 | [usage.js](<https://gist.github.com/poteto/5db523d436c6aaa3d02e>) | 文件：usage.js。仅按账户收录，来源和用途以该页为准。 |
| Gad9858dde1e5f962f7bc | 2015-01-16 | Gist · API 元数据 | [coach.js](<https://gist.github.com/poteto/ad9858dde1e5f962f7bc>) | 文件：coach.js。仅按账户收录，来源和用途以该页为准。 |
| G7b997a249d9fb69b6aa0 | 2015-01-16 | Gist · API 元数据 | [observer-example-1.js](<https://gist.github.com/poteto/7b997a249d9fb69b6aa0>) | 文件：observer-example-1.js。仅按账户收录，来源和用途以该页为准。 |
| G3e8682fe04843cbf208a | 2015-01-16 | Gist · API 元数据 | [player.js](<https://gist.github.com/poteto/3e8682fe04843cbf208a>) | 文件：player.js。仅按账户收录，来源和用途以该页为准。 |
| Gf1277ab27598b1cbef75 | 2015-01-16 | Gist · API 元数据 | [team.js](<https://gist.github.com/poteto/f1277ab27598b1cbef75>) | 文件：team.js。仅按账户收录，来源和用途以该页为准。 |
| G17f116d43a03c1331943 | 2015-01-16 | Gist · API 元数据 | [cpm-example-3.js](<https://gist.github.com/poteto/17f116d43a03c1331943>) | 文件：cpm-example-3.js。仅按账户收录，来源和用途以该页为准。 |
| G4a9938e3178f7c64370b | 2015-01-16 | Gist · API 元数据 | [cpm-example-2.js](<https://gist.github.com/poteto/4a9938e3178f7c64370b>) | 文件：cpm-example-2.js。仅按账户收录，来源和用途以该页为准。 |
| Gdffee25dc1746f1c1978 | 2015-01-16 | Gist · API 元数据 | [cpm-example-1](<https://gist.github.com/poteto/dffee25dc1746f1c1978>) | 文件：cpm-example-1.js。仅按账户收录，来源和用途以该页为准。 |
| G0db533ab0008562c92d2 | 2014-12-22 | Gist · API 元数据 | [textarea.hbs](<https://gist.github.com/poteto/0db533ab0008562c92d2>) | 文件：textarea.hbs、textarea.js。仅按账户收录，来源和用途以该页为准。 |
| Gcb73b39f8129c73e421e | 2014-12-14 | Gist · API 元数据 | [lazy-video initializer](<https://gist.github.com/poteto/cb73b39f8129c73e421e>) | 文件：lazy-video.js。仅按账户收录，来源和用途以该页为准。 |
| Gf50f7adfbe612ddf7c9e | 2014-12-14 | Gist · API 元数据 | [lazy-video component](<https://gist.github.com/poteto/f50f7adfbe612ddf7c9e>) | 文件：lazy-video.hbs、lazy-video.js、lazy-video.scss。仅按账户收录，来源和用途以该页为准。 |
| G4ace93536b9dabf7513f | 2014-12-14 | Gist · API 元数据 | [provider](<https://gist.github.com/poteto/4ace93536b9dabf7513f>) | 文件：youtube.js。仅按账户收录，来源和用途以该页为准。 |
| G541868bb18be3312c0a6 | 2014-12-14 | Gist · API 元数据 | [provider](<https://gist.github.com/poteto/541868bb18be3312c0a6>) | 文件：vimeo.js。仅按账户收录，来源和用途以该页为准。 |
| Ge36e6df542a656878458 | 2014-12-14 | Gist · API 元数据 | [lazy-video service](<https://gist.github.com/poteto/e36e6df542a656878458>) | 文件：lazy-video-providers.js。仅按账户收录，来源和用途以该页为准。 |
| G19e269d2af60c1781296 | 2014-11-30 | Gist · API 元数据 | [flash-messages-service.js](<https://gist.github.com/poteto/19e269d2af60c1781296>) | 文件：flash-messages-service.js。仅按账户收录，来源和用途以该页为准。 |
| G73d09e4f349616f39672 | 2014-11-30 | Gist · API 元数据 | [flash-message.hbs](<https://gist.github.com/poteto/73d09e4f349616f39672>) | 文件：flash-message.hbs、flash-message.js。仅按账户收录，来源和用途以该页为准。 |
| G77f02fc2e1a517a3b6c8 | 2014-11-30 | Gist · API 元数据 | [object.js](<https://gist.github.com/poteto/77f02fc2e1a517a3b6c8>) | 文件：object.js。仅按账户收录，来源和用途以该页为准。 |
| G366002c9f0ae1c044dad | 2014-11-30 | Gist · API 元数据 | [flash-messages-service.js](<https://gist.github.com/poteto/366002c9f0ae1c044dad>) | 文件：flash-messages-service.js。仅按账户收录，来源和用途以该页为准。 |
| G90f69c615294a0fdc137 | 2014-11-21 | Gist · API 元数据 | [in-viewport-api.js](<https://gist.github.com/poteto/90f69c615294a0fdc137>) | 文件：in-viewport-api.js。仅按账户收录，来源和用途以该页为准。 |
| G95a27c31896b19505b73 | 2014-11-21 | Gist · API 元数据 | [in-viewport-scroll.js](<https://gist.github.com/poteto/95a27c31896b19505b73>) | 文件：in-viewport-scroll.js。仅按账户收录，来源和用途以该页为准。 |
| Gfeff528caae50f1850e6 | 2014-11-21 | Gist · API 元数据 | [in-viewport-setup.js](<https://gist.github.com/poteto/feff528caae50f1850e6>) | 文件：in-viewport-setup.js。仅按账户收录，来源和用途以该页为准。 |
| Gd88d19dbd23c04b7f9e7 | 2014-11-21 | Gist · API 元数据 | [in-viewport.js](<https://gist.github.com/poteto/d88d19dbd23c04b7f9e7>) | 文件：in-viewport.js。仅按账户收录，来源和用途以该页为准。 |
| G30729748dba31c1af381 | 2014-11-19 | Gist · API 元数据 | [simple text search computed property macro](<https://gist.github.com/poteto/30729748dba31c1af381>) | 文件：search.js。仅按账户收录，来源和用途以该页为准。 |
| Gd93d6a8bab314a18e028 | 2014-11-15 | Gist · API 元数据 | [fndtn-slider.js](<https://gist.github.com/poteto/d93d6a8bab314a18e028>) | 文件：fndtn-slider.js。仅按账户收录，来源和用途以该页为准。 |
| Gacb720a6aa3620b262a4 | 2014-11-14 | Gist · API 元数据 | [Slack-like loading messages in an Ember app](<https://gist.github.com/poteto/acb720a6aa3620b262a4>) | 文件：computed-properties.js、loading-message.hbs、loading-message.js。仅按账户收录，来源和用途以该页为准。 |
| Gcd2bb47e77bf87c94d33 | 2014-11-13 | Gist · API 元数据 | [Integrating Highcharts.js into Ember](<https://gist.github.com/poteto/cd2bb47e77bf87c94d33>) | 文件：highcharts-component.js、highcharts-theme-mixin.js。仅按账户收录，来源和用途以该页为准。 |
| G1816e69a43e48e530ccd | 2014-11-06 | Gist · API 元数据 | [Sublime Packages](<https://gist.github.com/poteto/1816e69a43e48e530ccd>) | 文件：Default (OSX).sublime-keymap、sublime-packages.json、sublime-preferences.json。仅按账户收录，来源和用途以该页为准。 |
| G94498cc91e804c9883fe | 2014-11-05 | Gist · API 元数据 | [gistfile1.js](<https://gist.github.com/poteto/94498cc91e804c9883fe>) | 文件：gistfile1.js。仅按账户收录，来源和用途以该页为准。 |
| Gab76e45150061cb8c007 | 2014-10-17 | Gist · API 元数据 | [Upgrading from Mavericks to Yosemite for Rails Devs](<https://gist.github.com/poteto/ab76e45150061cb8c007>) | 文件：upgrade-mavericks-yosemite-rails.markdown。仅按账户收录，来源和用途以该页为准。 |
| G1069e1c0f1abac24912d | 2014-06-05 | Gist · API 元数据 | [speech_api.js](<https://gist.github.com/poteto/1069e1c0f1abac24912d>) | 文件：speech_api.js。仅按账户收录，来源和用途以该页为准。 |
| G7255401e7d1022d3fe20 | 2014-05-06 | Gist · API 元数据 | [gistfile1.sh](<https://gist.github.com/poteto/7255401e7d1022d3fe20>) | 文件：gistfile1.sh。仅按账户收录，来源和用途以该页为准。 |
| G5997803 | 2013-07-15 | Gist · API 元数据 | [fix ubuntu weird mysql.sock path ](<https://gist.github.com/poteto/5997803>) | 文件：gistfile1.txt。仅按账户收录，来源和用途以该页为准。 |
| G3931614 | 2012-10-22 | Gist · API 元数据 | [Sass media queries](<https://gist.github.com/poteto/3931614>) | 文件：_media_queries.sass。仅按账户收录，来源和用途以该页为准。 |
| G3903885 | 2012-10-17 | Gist · API 元数据 | [subtle background glow](<https://gist.github.com/poteto/3903885>) | 文件：gistfile1.scss。仅按账户收录，来源和用途以该页为准。 |
| G3890715 | 2012-10-15 | Gist · API 元数据 | [Web tools directory](<https://gist.github.com/poteto/3890715>) | 文件：webdev-tools.md。仅按账户收录，来源和用途以该页为准。 |
| G3743679 | 2012-09-18 | Gist · API 元数据 | [Cooking for Programmers: Spaghetti Carbonara](<https://gist.github.com/poteto/3743679>) | 文件：spaghetti_carbonara.rb。仅按账户收录，来源和用途以该页为准。 |
| G3728497 | 2012-09-15 | Gist · API 元数据 | [\[rails\] using devise and oauth](<https://gist.github.com/poteto/3728497>) | 文件：devise-oauth.md。仅按账户收录，来源和用途以该页为准。 |
| G3728358 | 2012-09-15 | Gist · API 元数据 | [\[rails\] postgres bigint migration](<https://gist.github.com/poteto/3728358>) | 文件：rails-postgres-bigint-migration.rb。仅按账户收录，来源和用途以该页为准。 |
| G3633115 | 2012-09-05 | Gist · API 元数据 | [Collapsible Blog Posts](<https://gist.github.com/poteto/3633115>) | 文件：collapse.css、collapse.js、example.html。仅按账户收录，来源和用途以该页为准。 |
| G3447677 | 2012-08-24 | Gist · API 元数据 | [new postgres db on local machine](<https://gist.github.com/poteto/3447677>) | 文件：new-pg-db.md。仅按账户收录，来源和用途以该页为准。 |
| G2814239 | 2012-05-27 | Gist · API 元数据 | [Batch IP Geolocation script](<https://gist.github.com/poteto/2814239>) | 文件：ip_lookup.py。仅按账户收录，来源和用途以该页为准。 |
| G2720710 | 2012-05-17 | Gist · API 元数据 | [extract all files of filetype from many zip files](<https://gist.github.com/poteto/2720710>) | 文件：extract_filetype_from_zip.py。仅按账户收录，来源和用途以该页为准。 |


### Bluesky 账户的公开帖与回复（146）

遍历本人数据仓库中 app.bsky.feed.post 的当前记录；仅列定位信息，排除转发记录和点赞集合。

| 记录 ID | 日期 | 来源与核对状态 | 条目／原始入口 | 提要 |
| --- | --- | --- | --- | --- |
| BS3luiway2vds2w | 2025-07-21 | Bluesky 回复 · AT Protocol 记录 | [React Compiler · 回复 · 3luiway2vds2w](<https://bsky.app/profile/no.lol/post/3luiway2vds2w>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3luihms5f2s2u | 2025-07-21 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3luihms5f2s2u](<https://bsky.app/profile/no.lol/post/3luihms5f2s2u>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3luihlpcr3s2u | 2025-07-21 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3luihlpcr3s2u](<https://bsky.app/profile/no.lol/post/3luihlpcr3s2u>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3luihl7vnsc2u | 2025-07-21 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3luihl7vnsc2u](<https://bsky.app/profile/no.lol/post/3luihl7vnsc2u>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3luihkdeyps2u | 2025-07-21 | Bluesky 回复 · AT Protocol 记录 | [工程与产品 · 回复 · 3luihkdeyps2u](<https://bsky.app/profile/no.lol/post/3luihkdeyps2u>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3luihkcwcyk2u | 2025-07-21 | Bluesky 回复 · AT Protocol 记录 | [React Compiler · 回复 · 3luihkcwcyk2u](<https://bsky.app/profile/no.lol/post/3luihkcwcyk2u>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3luihkcgyr22u | 2025-07-21 | Bluesky 回复 · AT Protocol 记录 | [React Compiler · 回复 · 3luihkcgyr22u](<https://bsky.app/profile/no.lol/post/3luihkcgyr22u>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3luihkbx2yk2u | 2025-07-21 | Bluesky 回复 · AT Protocol 记录 | [React Compiler · 回复 · 3luihkbx2yk2u](<https://bsky.app/profile/no.lol/post/3luihkbx2yk2u>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3luihkbebgk2u | 2025-07-21 | Bluesky 回复 · AT Protocol 记录 | [React Compiler · 回复 · 3luihkbebgk2u](<https://bsky.app/profile/no.lol/post/3luihkbebgk2u>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3luihkalqbk2u | 2025-07-21 | Bluesky 发帖 · AT Protocol 记录 | [React Compiler · 发帖 · 3luihkalqbk2u](<https://bsky.app/profile/no.lol/post/3luihkalqbk2u>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lu6snpyzqk2w | 2025-07-17 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3lu6snpyzqk2w](<https://bsky.app/profile/no.lol/post/3lu6snpyzqk2w>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lu6q36hhhc2b | 2025-07-17 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3lu6q36hhhc2b](<https://bsky.app/profile/no.lol/post/3lu6q36hhhc2b>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lu6pzni37c2b | 2025-07-17 | Bluesky 回复 · AT Protocol 记录 | [React / Hooks · 回复 · 3lu6pzni37c2b](<https://bsky.app/profile/no.lol/post/3lu6pzni37c2b>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lu6pxyspks2b | 2025-07-17 | Bluesky 回复 · AT Protocol 记录 | [工程与产品 · 回复 · 3lu6pxyspks2b](<https://bsky.app/profile/no.lol/post/3lu6pxyspks2b>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lu6pxqmosc2b | 2025-07-17 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3lu6pxqmosc2b](<https://bsky.app/profile/no.lol/post/3lu6pxqmosc2b>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lu6pxerh2k2b | 2025-07-17 | Bluesky 回复 · AT Protocol 记录 | [React Compiler · 回复 · 3lu6pxerh2k2b](<https://bsky.app/profile/no.lol/post/3lu6pxerh2k2b>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lu6mvkdhoc2b | 2025-07-17 | Bluesky 回复 · AT Protocol 记录 | [React / Hooks · 回复 · 3lu6mvkdhoc2b](<https://bsky.app/profile/no.lol/post/3lu6mvkdhoc2b>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lu6dqvnpzs24 | 2025-07-17 | Bluesky 回复 · AT Protocol 记录 | [工程与产品 · 回复 · 3lu6dqvnpzs24](<https://bsky.app/profile/no.lol/post/3lu6dqvnpzs24>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lu6cpmqmb224 | 2025-07-17 | Bluesky 回复 · AT Protocol 记录 | [React Compiler · 回复 · 3lu6cpmqmb224](<https://bsky.app/profile/no.lol/post/3lu6cpmqmb224>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lu443gpc2c2t | 2025-07-16 | Bluesky 发帖 · AT Protocol 记录 | [React Compiler · 发帖 · 3lu443gpc2c2t](<https://bsky.app/profile/no.lol/post/3lu443gpc2c2t>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lu4335tuk225 | 2025-07-16 | Bluesky 回复 · AT Protocol 记录 | [工程与产品 · 回复 · 3lu4335tuk225](<https://bsky.app/profile/no.lol/post/3lu4335tuk225>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lu42zdtrz225 | 2025-07-16 | Bluesky 回复 · AT Protocol 记录 | [工程与产品 · 回复 · 3lu42zdtrz225](<https://bsky.app/profile/no.lol/post/3lu42zdtrz225>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lrbgviyukk2y | 2025-06-10 | Bluesky 回复 · AT Protocol 记录 | [React Compiler · 回复 · 3lrbgviyukk2y](<https://bsky.app/profile/no.lol/post/3lrbgviyukk2y>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lqpt55gm722a | 2025-06-03 | Bluesky 回复 · AT Protocol 记录 | [React / Hooks · 回复 · 3lqpt55gm722a](<https://bsky.app/profile/no.lol/post/3lqpt55gm722a>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lq4vwbixms2r | 2025-05-27 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3lq4vwbixms2r](<https://bsky.app/profile/no.lol/post/3lq4vwbixms2r>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3loghh77os22m | 2025-05-05 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3loghh77os22m](<https://bsky.app/profile/no.lol/post/3loghh77os22m>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lo264hsbik2h | 2025-04-30 | Bluesky 回复 · AT Protocol 记录 | [React Compiler · 回复 · 3lo264hsbik2h](<https://bsky.app/profile/no.lol/post/3lo264hsbik2h>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lngncuuydc2d | 2025-04-22 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3lngncuuydc2d](<https://bsky.app/profile/no.lol/post/3lngncuuydc2d>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lmgfgxoiac2s | 2025-04-10 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3lmgfgxoiac2s](<https://bsky.app/profile/no.lol/post/3lmgfgxoiac2s>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3ljsrfhus2s2b | 2025-03-07 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3ljsrfhus2s2b](<https://bsky.app/profile/no.lol/post/3ljsrfhus2s2b>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3ljaql6xtr22c | 2025-02-28 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3ljaql6xtr22c](<https://bsky.app/profile/no.lol/post/3ljaql6xtr22c>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3ljaq4bgmqc2c | 2025-02-28 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3ljaq4bgmqc2c](<https://bsky.app/profile/no.lol/post/3ljaq4bgmqc2c>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lj75ueaxys2f | 2025-02-28 | Bluesky 发帖 · AT Protocol 记录 | [React / Hooks · 发帖 · 3lj75ueaxys2f](<https://bsky.app/profile/no.lol/post/3lj75ueaxys2f>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lcnatgwz6225 | 2024-12-06 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3lcnatgwz6225](<https://bsky.app/profile/no.lol/post/3lcnatgwz6225>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lbxue6fmac2i | 2024-11-28 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3lbxue6fmac2i](<https://bsky.app/profile/no.lol/post/3lbxue6fmac2i>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lbuucw3n222t | 2024-11-26 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3lbuucw3n222t](<https://bsky.app/profile/no.lol/post/3lbuucw3n222t>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lbi27vwrvk2b | 2024-11-21 | Bluesky 发帖 · AT Protocol 记录 | [React Compiler · 发帖 · 3lbi27vwrvk2b](<https://bsky.app/profile/no.lol/post/3lbi27vwrvk2b>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lbciozct4k26 | 2024-11-19 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3lbciozct4k26](<https://bsky.app/profile/no.lol/post/3lbciozct4k26>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lbcinhjwhk26 | 2024-11-19 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3lbcinhjwhk26](<https://bsky.app/profile/no.lol/post/3lbcinhjwhk26>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lbb5g33ns22z | 2024-11-19 | Bluesky 回复 · AT Protocol 记录 | [React / Hooks · 回复 · 3lbb5g33ns22z](<https://bsky.app/profile/no.lol/post/3lbb5g33ns22z>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lbb4x66jds2z | 2024-11-19 | Bluesky 回复 · AT Protocol 记录 | [React / Hooks · 回复 · 3lbb4x66jds2z](<https://bsky.app/profile/no.lol/post/3lbb4x66jds2z>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lbay6pn6fc2x | 2024-11-18 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3lbay6pn6fc2x](<https://bsky.app/profile/no.lol/post/3lbay6pn6fc2x>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lbasjb4cm22g | 2024-11-18 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3lbasjb4cm22g](<https://bsky.app/profile/no.lol/post/3lbasjb4cm22g>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lbargdq6cs2s | 2024-11-18 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3lbargdq6cs2s](<https://bsky.app/profile/no.lol/post/3lbargdq6cs2s>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3laxa4hs73s25 | 2024-11-15 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3laxa4hs73s25](<https://bsky.app/profile/no.lol/post/3laxa4hs73s25>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lawaae3eyc2k | 2024-11-14 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3lawaae3eyc2k](<https://bsky.app/profile/no.lol/post/3lawaae3eyc2k>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3law4zzdfac22 | 2024-11-14 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3law4zzdfac22](<https://bsky.app/profile/no.lol/post/3law4zzdfac22>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3laui4gxwrk23 | 2024-11-13 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3laui4gxwrk23](<https://bsky.app/profile/no.lol/post/3laui4gxwrk23>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3latwlfll722e | 2024-11-13 | Bluesky 回复 · AT Protocol 记录 | [React Compiler · 回复 · 3latwlfll722e](<https://bsky.app/profile/no.lol/post/3latwlfll722e>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3laopeunwf225 | 2024-11-11 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3laopeunwf225](<https://bsky.app/profile/no.lol/post/3laopeunwf225>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lajhyyervc2x | 2024-11-09 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3lajhyyervc2x](<https://bsky.app/profile/no.lol/post/3lajhyyervc2x>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lajgznhcok2x | 2024-11-09 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3lajgznhcok2x](<https://bsky.app/profile/no.lol/post/3lajgznhcok2x>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lahjnlyowk27 | 2024-11-08 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3lahjnlyowk27](<https://bsky.app/profile/no.lol/post/3lahjnlyowk27>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lahjn2drrs27 | 2024-11-08 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3lahjn2drrs27](<https://bsky.app/profile/no.lol/post/3lahjn2drrs27>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lahiytnf3c2v | 2024-11-08 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3lahiytnf3c2v](<https://bsky.app/profile/no.lol/post/3lahiytnf3c2v>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lah4sbo23s2t | 2024-11-08 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3lah4sbo23s2t](<https://bsky.app/profile/no.lol/post/3lah4sbo23s2t>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lah4nqriuy23 | 2024-11-08 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3lah4nqriuy23](<https://bsky.app/profile/no.lol/post/3lah4nqriuy23>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lah4jm6gfp2n | 2024-11-08 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3lah4jm6gfp2n](<https://bsky.app/profile/no.lol/post/3lah4jm6gfp2n>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lafdadjz4y2a | 2024-11-07 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3lafdadjz4y2a](<https://bsky.app/profile/no.lol/post/3lafdadjz4y2a>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3lafa5ikbz523 | 2024-11-07 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3lafa5ikbz523](<https://bsky.app/profile/no.lol/post/3lafa5ikbz523>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3laey7xlmqt2a | 2024-11-07 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3laey7xlmqt2a](<https://bsky.app/profile/no.lol/post/3laey7xlmqt2a>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3la7rmbrvqa2n | 2024-11-05 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3la7rmbrvqa2n](<https://bsky.app/profile/no.lol/post/3la7rmbrvqa2n>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3la7qwgkslu23 | 2024-11-05 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3la7qwgkslu23](<https://bsky.app/profile/no.lol/post/3la7qwgkslu23>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3la7ninhcst2a | 2024-11-05 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3la7ninhcst2a](<https://bsky.app/profile/no.lol/post/3la7ninhcst2a>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3la7goo3iah2h | 2024-11-05 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3la7goo3iah2h](<https://bsky.app/profile/no.lol/post/3la7goo3iah2h>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3la7glg7df72p | 2024-11-05 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3la7glg7df72p](<https://bsky.app/profile/no.lol/post/3la7glg7df72p>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3la5hbffskd22 | 2024-11-04 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3la5hbffskd22](<https://bsky.app/profile/no.lol/post/3la5hbffskd22>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3la3cevoqki23 | 2024-11-03 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3la3cevoqki23](<https://bsky.app/profile/no.lol/post/3la3cevoqki23>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3la3cbd2r2w2g | 2024-11-03 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3la3cbd2r2w2g](<https://bsky.app/profile/no.lol/post/3la3cbd2r2w2g>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3la3bo7gzof2m | 2024-11-03 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3la3bo7gzof2m](<https://bsky.app/profile/no.lol/post/3la3bo7gzof2m>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3la3bkln3rx2j | 2024-11-03 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3la3bkln3rx2j](<https://bsky.app/profile/no.lol/post/3la3bkln3rx2j>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3la3biisnsm2e | 2024-11-03 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3la3biisnsm2e](<https://bsky.app/profile/no.lol/post/3la3biisnsm2e>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3la3a4xei6x2z | 2024-11-03 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3la3a4xei6x2z](<https://bsky.app/profile/no.lol/post/3la3a4xei6x2z>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3la2liorlty2j | 2024-11-03 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3la2liorlty2j](<https://bsky.app/profile/no.lol/post/3la2liorlty2j>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3la2jf7bev62j | 2024-11-03 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3la2jf7bev62j](<https://bsky.app/profile/no.lol/post/3la2jf7bev62j>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7wbt4tco72e | 2024-11-01 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3l7wbt4tco72e](<https://bsky.app/profile/no.lol/post/3l7wbt4tco72e>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7vkvqm2lp24 | 2024-11-01 | Bluesky 发帖 · AT Protocol 记录 | [React Compiler · 发帖 · 3l7vkvqm2lp24](<https://bsky.app/profile/no.lol/post/3l7vkvqm2lp24>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7v4s7nd6o24 | 2024-11-01 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3l7v4s7nd6o24](<https://bsky.app/profile/no.lol/post/3l7v4s7nd6o24>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7ubr2fnfq2j | 2024-11-01 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3l7ubr2fnfq2j](<https://bsky.app/profile/no.lol/post/3l7ubr2fnfq2j>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7tsrnwmtl2k | 2024-10-31 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3l7tsrnwmtl2k](<https://bsky.app/profile/no.lol/post/3l7tsrnwmtl2k>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7tog27fjb2y | 2024-10-31 | Bluesky 回复 · AT Protocol 记录 | [React / Hooks · 回复 · 3l7tog27fjb2y](<https://bsky.app/profile/no.lol/post/3l7tog27fjb2y>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7tngbge3e2o | 2024-10-31 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3l7tngbge3e2o](<https://bsky.app/profile/no.lol/post/3l7tngbge3e2o>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7tm5n47jb2m | 2024-10-31 | Bluesky 发帖 · AT Protocol 记录 | [React Compiler · 发帖 · 3l7tm5n47jb2m](<https://bsky.app/profile/no.lol/post/3l7tm5n47jb2m>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7tforb3ta2e | 2024-10-31 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3l7tforb3ta2e](<https://bsky.app/profile/no.lol/post/3l7tforb3ta2e>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7tdrouusf2u | 2024-10-31 | Bluesky 回复 · AT Protocol 记录 | [React Compiler · 回复 · 3l7tdrouusf2u](<https://bsky.app/profile/no.lol/post/3l7tdrouusf2u>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7tbx3he6n2u | 2024-10-31 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3l7tbx3he6n2u](<https://bsky.app/profile/no.lol/post/3l7tbx3he6n2u>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7t6vgzzrk2m | 2024-10-31 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3l7t6vgzzrk2m](<https://bsky.app/profile/no.lol/post/3l7t6vgzzrk2m>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7t2hnqq7s2l | 2024-10-31 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3l7t2hnqq7s2l](<https://bsky.app/profile/no.lol/post/3l7t2hnqq7s2l>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7szegypso2i | 2024-10-31 | Bluesky 回复 · AT Protocol 记录 | [React Compiler · 回复 · 3l7szegypso2i](<https://bsky.app/profile/no.lol/post/3l7szegypso2i>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7szcokiy62i | 2024-10-31 | Bluesky 回复 · AT Protocol 记录 | [React Compiler · 回复 · 3l7szcokiy62i](<https://bsky.app/profile/no.lol/post/3l7szcokiy62i>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7szaaes4c2t | 2024-10-31 | Bluesky 发帖 · AT Protocol 记录 | [React Compiler · 发帖 · 3l7szaaes4c2t](<https://bsky.app/profile/no.lol/post/3l7szaaes4c2t>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7syyhrhbh2v | 2024-10-31 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3l7syyhrhbh2v](<https://bsky.app/profile/no.lol/post/3l7syyhrhbh2v>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7ql55cfyi2b | 2024-10-30 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3l7ql55cfyi2b](<https://bsky.app/profile/no.lol/post/3l7ql55cfyi2b>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7pbk5c65t26 | 2024-10-30 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3l7pbk5c65t26](<https://bsky.app/profile/no.lol/post/3l7pbk5c65t26>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7p45wpfb225 | 2024-10-30 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3l7p45wpfb225](<https://bsky.app/profile/no.lol/post/3l7p45wpfb225>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7ouenvzvi26 | 2024-10-30 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3l7ouenvzvi26](<https://bsky.app/profile/no.lol/post/3l7ouenvzvi26>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7oidjbxcz2y | 2024-10-29 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3l7oidjbxcz2y](<https://bsky.app/profile/no.lol/post/3l7oidjbxcz2y>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7obcyyq5n2y | 2024-10-29 | Bluesky 回复 · AT Protocol 记录 | [React Compiler · 回复 · 3l7obcyyq5n2y](<https://bsky.app/profile/no.lol/post/3l7obcyyq5n2y>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7obb224ge2e | 2024-10-29 | Bluesky 回复 · AT Protocol 记录 | [React Compiler · 回复 · 3l7obb224ge2e](<https://bsky.app/profile/no.lol/post/3l7obb224ge2e>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7oavtox5e2o | 2024-10-29 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3l7oavtox5e2o](<https://bsky.app/profile/no.lol/post/3l7oavtox5e2o>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7oavedgzg2x | 2024-10-29 | Bluesky 回复 · AT Protocol 记录 | [React / Hooks · 回复 · 3l7oavedgzg2x](<https://bsky.app/profile/no.lol/post/3l7oavedgzg2x>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7oamqx5ok2y | 2024-10-29 | Bluesky 回复 · AT Protocol 记录 | [React Compiler · 回复 · 3l7oamqx5ok2y](<https://bsky.app/profile/no.lol/post/3l7oamqx5ok2y>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7o7wbhzb22e | 2024-10-29 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3l7o7wbhzb22e](<https://bsky.app/profile/no.lol/post/3l7o7wbhzb22e>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7locbuzzo2f | 2024-10-28 | Bluesky 回复 · AT Protocol 记录 | [React Compiler · 回复 · 3l7locbuzzo2f](<https://bsky.app/profile/no.lol/post/3l7locbuzzo2f>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7lltjtxzg2j | 2024-10-28 | Bluesky 发帖 · AT Protocol 记录 | [React Compiler · 发帖 · 3l7lltjtxzg2j](<https://bsky.app/profile/no.lol/post/3l7lltjtxzg2j>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7bkcodujt2j | 2024-10-24 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3l7bkcodujt2j](<https://bsky.app/profile/no.lol/post/3l7bkcodujt2j>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l7a5fw2jaa2m | 2024-10-24 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3l7a5fw2jaa2m](<https://bsky.app/profile/no.lol/post/3l7a5fw2jaa2m>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l74kwk4y7g2p | 2024-10-22 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3l74kwk4y7g2p](<https://bsky.app/profile/no.lol/post/3l74kwk4y7g2p>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l72v2cxeyw24 | 2024-10-22 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3l72v2cxeyw24](<https://bsky.app/profile/no.lol/post/3l72v2cxeyw24>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l72jyik2vg2j | 2024-10-21 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3l72jyik2vg2j](<https://bsky.app/profile/no.lol/post/3l72jyik2vg2j>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l72jvqnbcq2m | 2024-10-21 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3l72jvqnbcq2m](<https://bsky.app/profile/no.lol/post/3l72jvqnbcq2m>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l72hdmajq42v | 2024-10-21 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3l72hdmajq42v](<https://bsky.app/profile/no.lol/post/3l72hdmajq42v>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l72cxszqvh2m | 2024-10-21 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3l72cxszqvh2m](<https://bsky.app/profile/no.lol/post/3l72cxszqvh2m>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3l4ikc2jxwl2w | 2024-09-19 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3l4ikc2jxwl2w](<https://bsky.app/profile/no.lol/post/3l4ikc2jxwl2w>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3kw5ccimsal2e | 2024-06-30 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3kw5ccimsal2e](<https://bsky.app/profile/no.lol/post/3kw5ccimsal2e>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3kw5caulm4l25 | 2024-06-30 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3kw5caulm4l25](<https://bsky.app/profile/no.lol/post/3kw5caulm4l25>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3kw46uqs5pj2n | 2024-06-30 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3kw46uqs5pj2n](<https://bsky.app/profile/no.lol/post/3kw46uqs5pj2n>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3kw46clk7cg2d | 2024-06-30 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3kw46clk7cg2d](<https://bsky.app/profile/no.lol/post/3kw46clk7cg2d>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3kswgubo6l32u | 2024-05-20 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3kswgubo6l32u](<https://bsky.app/profile/no.lol/post/3kswgubo6l32u>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3kskfqhvdmg2a | 2024-05-15 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3kskfqhvdmg2a](<https://bsky.app/profile/no.lol/post/3kskfqhvdmg2a>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3ksk5uejefv2l | 2024-05-15 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3ksk5uejefv2l](<https://bsky.app/profile/no.lol/post/3ksk5uejefv2l>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3ksk5tjbkxv2n | 2024-05-15 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3ksk5tjbkxv2n](<https://bsky.app/profile/no.lol/post/3ksk5tjbkxv2n>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3krcya6oqs22y | 2024-04-30 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3krcya6oqs22y](<https://bsky.app/profile/no.lol/post/3krcya6oqs22y>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3krc3liaj642v | 2024-04-29 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3krc3liaj642v](<https://bsky.app/profile/no.lol/post/3krc3liaj642v>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3krc3gi4ggu24 | 2024-04-29 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3krc3gi4ggu24](<https://bsky.app/profile/no.lol/post/3krc3gi4ggu24>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3knyl7degyr2k | 2024-03-18 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3knyl7degyr2k](<https://bsky.app/profile/no.lol/post/3knyl7degyr2k>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3jxguz3jgsj2i | 2023-06-05 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3jxguz3jgsj2i](<https://bsky.app/profile/no.lol/post/3jxguz3jgsj2i>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3jvcztohjss2w | 2023-05-09 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3jvcztohjss2w](<https://bsky.app/profile/no.lol/post/3jvcztohjss2w>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3jur36u4m4g2h | 2023-05-02 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3jur36u4m4g2h](<https://bsky.app/profile/no.lol/post/3jur36u4m4g2h>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3jur33xkbzp25 | 2023-05-02 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3jur33xkbzp25](<https://bsky.app/profile/no.lol/post/3jur33xkbzp25>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3jur2yhtffw2h | 2023-05-02 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3jur2yhtffw2h](<https://bsky.app/profile/no.lol/post/3jur2yhtffw2h>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3juqyulq5jn25 | 2023-05-02 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3juqyulq5jn25](<https://bsky.app/profile/no.lol/post/3juqyulq5jn25>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3juc6ye2jgy2o | 2023-04-26 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3juc6ye2jgy2o](<https://bsky.app/profile/no.lol/post/3juc6ye2jgy2o>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3jua2evgga22z | 2023-04-25 | Bluesky 回复 · AT Protocol 记录 | [React / Hooks · 回复 · 3jua2evgga22z](<https://bsky.app/profile/no.lol/post/3jua2evgga22z>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3ju7nxe3vkc2t | 2023-04-25 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3ju7nxe3vkc2t](<https://bsky.app/profile/no.lol/post/3ju7nxe3vkc2t>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3ju5p3fnoit2x | 2023-04-24 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3ju5p3fnoit2x](<https://bsky.app/profile/no.lol/post/3ju5p3fnoit2x>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3ju54v5tg4g2p | 2023-04-24 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3ju54v5tg4g2p](<https://bsky.app/profile/no.lol/post/3ju54v5tg4g2p>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3ju54mc7jya2p | 2023-04-24 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3ju54mc7jya2p](<https://bsky.app/profile/no.lol/post/3ju54mc7jya2p>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3ju4xjbkmbm2x | 2023-04-24 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3ju4xjbkmbm2x](<https://bsky.app/profile/no.lol/post/3ju4xjbkmbm2x>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3ju4xewricd2e | 2023-04-24 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3ju4xewricd2e](<https://bsky.app/profile/no.lol/post/3ju4xewricd2e>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3ju3nzqadfx2a | 2023-04-24 | Bluesky 回复 · AT Protocol 记录 | [React Compiler · 回复 · 3ju3nzqadfx2a](<https://bsky.app/profile/no.lol/post/3ju3nzqadfx2a>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3ju3nppnylu2s | 2023-04-24 | Bluesky 发帖 · AT Protocol 记录 | [React Compiler · 发帖 · 3ju3nppnylu2s](<https://bsky.app/profile/no.lol/post/3ju3nppnylu2s>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3ju3h2u5szb2x | 2023-04-24 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3ju3h2u5szb2x](<https://bsky.app/profile/no.lol/post/3ju3h2u5szb2x>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3ju3h2leqlf2p | 2023-04-24 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3ju3h2leqlf2p](<https://bsky.app/profile/no.lol/post/3ju3h2leqlf2p>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3ju3h2dcoa62l | 2023-04-24 | Bluesky 回复 · AT Protocol 记录 | [公开动态 · 回复 · 3ju3h2dcoa62l](<https://bsky.app/profile/no.lol/post/3ju3h2dcoa62l>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |
| BS3ju376bhegg2s | 2023-04-23 | Bluesky 发帖 · AT Protocol 记录 | [公开动态 · 发帖 · 3ju376bhegg2s](<https://bsky.app/profile/no.lol/post/3ju376bhegg2s>) | 仅用于定位公开发帖，主题取自关键词，个人动态不作为工程结论的依据。 |


### X 公开时间线的补充定位（1541）

这些状态在可访问的时间线中可定位；已在专题目录里逐条摘要的原帖不再列出。

| 记录 ID | 日期 | 来源与核对状态 | 条目／原始入口 | 提要 |
| --- | --- | --- | --- | --- |
| XL518655172105355264 | 2014-10-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 518655172105355264](<https://x.com/poteto/status/518655172105355264>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL519664109533409281 | 2014-10-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 519664109533409281](<https://x.com/poteto/status/519664109533409281>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL519987868517691392 | 2014-10-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 519987868517691392](<https://x.com/poteto/status/519987868517691392>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL519997074696200192 | 2014-10-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 519997074696200192](<https://x.com/poteto/status/519997074696200192>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL522499311578279937 | 2014-10-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 522499311578279937](<https://x.com/poteto/status/522499311578279937>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL525060833886228480 | 2014-10-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 525060833886228480](<https://x.com/poteto/status/525060833886228480>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL525638509936132096 | 2014-10-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区、产品与经验分享 · 525638509936132096](<https://x.com/poteto/status/525638509936132096>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL532907441411739648 | 2014-11-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 532907441411739648](<https://x.com/poteto/status/532907441411739648>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL533059972490211329 | 2014-11-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 533059972490211329](<https://x.com/poteto/status/533059972490211329>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL533414857568051200 | 2014-11-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 533414857568051200](<https://x.com/poteto/status/533414857568051200>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL535205977973620738 | 2014-11-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 535205977973620738](<https://x.com/poteto/status/535205977973620738>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL535620591508672512 | 2014-11-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 535620591508672512](<https://x.com/poteto/status/535620591508672512>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL535626915063660544 | 2014-11-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 535626915063660544](<https://x.com/poteto/status/535626915063660544>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL535938251371319296 | 2014-11-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 535938251371319296](<https://x.com/poteto/status/535938251371319296>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL536037589556289536 | 2014-11-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 536037589556289536](<https://x.com/poteto/status/536037589556289536>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL539222348009062400 | 2014-12-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 539222348009062400](<https://x.com/poteto/status/539222348009062400>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL540036997016846336 | 2014-12-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 540036997016846336](<https://x.com/poteto/status/540036997016846336>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL541835557773406208 | 2014-12-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 541835557773406208](<https://x.com/poteto/status/541835557773406208>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL543942150358982657 | 2014-12-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区、产品与经验分享 · 543942150358982657](<https://x.com/poteto/status/543942150358982657>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL544129930536038400 | 2014-12-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 544129930536038400](<https://x.com/poteto/status/544129930536038400>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL544243666341343232 | 2014-12-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 544243666341343232](<https://x.com/poteto/status/544243666341343232>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL544298073459916801 | 2014-12-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 544298073459916801](<https://x.com/poteto/status/544298073459916801>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL544668563148009472 | 2014-12-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 544668563148009472](<https://x.com/poteto/status/544668563148009472>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL547149693755871232 | 2014-12-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 547149693755871232](<https://x.com/poteto/status/547149693755871232>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL549323992293986304 | 2014-12-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 549323992293986304](<https://x.com/poteto/status/549323992293986304>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL549755866006564864 | 2014-12-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 549755866006564864](<https://x.com/poteto/status/549755866006564864>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL553408334796034048 | 2015-01-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 553408334796034048](<https://x.com/poteto/status/553408334796034048>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL555493096402997248 | 2015-01-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 555493096402997248](<https://x.com/poteto/status/555493096402997248>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL555927510312292354 | 2015-01-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 555927510312292354](<https://x.com/poteto/status/555927510312292354>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL556173264897441792 | 2015-01-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区、产品与经验分享 · 556173264897441792](<https://x.com/poteto/status/556173264897441792>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL556211742687383552 | 2015-01-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 556211742687383552](<https://x.com/poteto/status/556211742687383552>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL558457119213494273 | 2015-01-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 558457119213494273](<https://x.com/poteto/status/558457119213494273>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL559865087658188801 | 2015-01-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 559865087658188801](<https://x.com/poteto/status/559865087658188801>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL560200094717181952 | 2015-01-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 560200094717181952](<https://x.com/poteto/status/560200094717181952>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL560612461628235777 | 2015-01-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 560612461628235777](<https://x.com/poteto/status/560612461628235777>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL561872061338238976 | 2015-02-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 561872061338238976](<https://x.com/poteto/status/561872061338238976>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL562411668559249409 | 2015-02-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 562411668559249409](<https://x.com/poteto/status/562411668559249409>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL562764959609012224 | 2015-02-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 562764959609012224](<https://x.com/poteto/status/562764959609012224>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL562814802125660161 | 2015-02-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 562814802125660161](<https://x.com/poteto/status/562814802125660161>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL563497656945627136 | 2015-02-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 563497656945627136](<https://x.com/poteto/status/563497656945627136>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL565285828944224256 | 2015-02-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 565285828944224256](<https://x.com/poteto/status/565285828944224256>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL567563471932239873 | 2015-02-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 567563471932239873](<https://x.com/poteto/status/567563471932239873>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL569790961238167552 | 2015-02-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区、产品与经验分享 · 569790961238167552](<https://x.com/poteto/status/569790961238167552>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL570761632906809345 | 2015-02-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 570761632906809345](<https://x.com/poteto/status/570761632906809345>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL571893741042061312 | 2015-03-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 571893741042061312](<https://x.com/poteto/status/571893741042061312>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL572263063769915393 | 2015-03-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 572263063769915393](<https://x.com/poteto/status/572263063769915393>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL572271285796921344 | 2015-03-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 572271285796921344](<https://x.com/poteto/status/572271285796921344>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL572797701953232897 | 2015-03-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 572797701953232897](<https://x.com/poteto/status/572797701953232897>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL572870418249334784 | 2015-03-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 572870418249334784](<https://x.com/poteto/status/572870418249334784>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL572893516294049792 | 2015-03-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 572893516294049792](<https://x.com/poteto/status/572893516294049792>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL572900555661701122 | 2015-03-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 572900555661701122](<https://x.com/poteto/status/572900555661701122>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL573176801062625280 | 2015-03-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 573176801062625280](<https://x.com/poteto/status/573176801062625280>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL573191911185391616 | 2015-03-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 573191911185391616](<https://x.com/poteto/status/573191911185391616>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL573197158494552064 | 2015-03-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 573197158494552064](<https://x.com/poteto/status/573197158494552064>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL573263427734388736 | 2015-03-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 573263427734388736](<https://x.com/poteto/status/573263427734388736>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL573291150544527360 | 2015-03-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区、产品与经验分享 · 573291150544527360](<https://x.com/poteto/status/573291150544527360>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL573428255505588225 | 2015-03-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 573428255505588225](<https://x.com/poteto/status/573428255505588225>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL573915796600004608 | 2015-03-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 573915796600004608](<https://x.com/poteto/status/573915796600004608>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL574744882910138369 | 2015-03-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 574744882910138369](<https://x.com/poteto/status/574744882910138369>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL574800322582839296 | 2015-03-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区、产品与经验分享 · 574800322582839296](<https://x.com/poteto/status/574800322582839296>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL575033281806127104 | 2015-03-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 575033281806127104](<https://x.com/poteto/status/575033281806127104>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL575153718754045953 | 2015-03-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 575153718754045953](<https://x.com/poteto/status/575153718754045953>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL575581823251562496 | 2015-03-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 575581823251562496](<https://x.com/poteto/status/575581823251562496>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL575626140984856579 | 2015-03-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 575626140984856579](<https://x.com/poteto/status/575626140984856579>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL576110985934680064 | 2015-03-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 576110985934680064](<https://x.com/poteto/status/576110985934680064>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL577744137941704705 | 2015-03-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 577744137941704705](<https://x.com/poteto/status/577744137941704705>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL578188135202304000 | 2015-03-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 578188135202304000](<https://x.com/poteto/status/578188135202304000>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL580006355953672192 | 2015-03-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 580006355953672192](<https://x.com/poteto/status/580006355953672192>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL582557514002251777 | 2015-03-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 582557514002251777](<https://x.com/poteto/status/582557514002251777>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL582740386130460672 | 2015-03-31 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 582740386130460672](<https://x.com/poteto/status/582740386130460672>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL583403048418070528 | 2015-04-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 583403048418070528](<https://x.com/poteto/status/583403048418070528>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL586241350556876801 | 2015-04-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 586241350556876801](<https://x.com/poteto/status/586241350556876801>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL588813691711283201 | 2015-04-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 588813691711283201](<https://x.com/poteto/status/588813691711283201>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL589158312517701632 | 2015-04-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 589158312517701632](<https://x.com/poteto/status/589158312517701632>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL590255732492230656 | 2015-04-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 590255732492230656](<https://x.com/poteto/status/590255732492230656>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL590632034499960833 | 2015-04-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 590632034499960833](<https://x.com/poteto/status/590632034499960833>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL590960299513118721 | 2015-04-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 590960299513118721](<https://x.com/poteto/status/590960299513118721>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL598487036249649153 | 2015-05-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 598487036249649153](<https://x.com/poteto/status/598487036249649153>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL601843299922620416 | 2015-05-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 601843299922620416](<https://x.com/poteto/status/601843299922620416>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL603355823977287680 | 2015-05-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 603355823977287680](<https://x.com/poteto/status/603355823977287680>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL605848930954321923 | 2015-06-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 605848930954321923](<https://x.com/poteto/status/605848930954321923>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL607931292370534400 | 2015-06-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 607931292370534400](<https://x.com/poteto/status/607931292370534400>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL610563262527197188 | 2015-06-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 610563262527197188](<https://x.com/poteto/status/610563262527197188>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL610569648011104256 | 2015-06-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 610569648011104256](<https://x.com/poteto/status/610569648011104256>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL610824469293191168 | 2015-06-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 610824469293191168](<https://x.com/poteto/status/610824469293191168>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL610847284646047745 | 2015-06-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 610847284646047745](<https://x.com/poteto/status/610847284646047745>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL624541065551421440 | 2015-07-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 624541065551421440](<https://x.com/poteto/status/624541065551421440>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL628412074935218176 | 2015-08-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 628412074935218176](<https://x.com/poteto/status/628412074935218176>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL630838551064743937 | 2015-08-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 630838551064743937](<https://x.com/poteto/status/630838551064743937>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL631826691942416384 | 2015-08-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 631826691942416384](<https://x.com/poteto/status/631826691942416384>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL634733806684106752 | 2015-08-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 634733806684106752](<https://x.com/poteto/status/634733806684106752>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL637271583279738881 | 2015-08-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 637271583279738881](<https://x.com/poteto/status/637271583279738881>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL644524519605055488 | 2015-09-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 644524519605055488](<https://x.com/poteto/status/644524519605055488>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL644899915316002817 | 2015-09-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 644899915316002817](<https://x.com/poteto/status/644899915316002817>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL645926376311271424 | 2015-09-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 645926376311271424](<https://x.com/poteto/status/645926376311271424>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL645981352697942016 | 2015-09-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 645981352697942016](<https://x.com/poteto/status/645981352697942016>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL646314796904808448 | 2015-09-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 646314796904808448](<https://x.com/poteto/status/646314796904808448>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL648587052854939648 | 2015-09-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 648587052854939648](<https://x.com/poteto/status/648587052854939648>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL653961561845989376 | 2015-10-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 653961561845989376](<https://x.com/poteto/status/653961561845989376>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL654271000926908416 | 2015-10-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 654271000926908416](<https://x.com/poteto/status/654271000926908416>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL654323515391410180 | 2015-10-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 654323515391410180](<https://x.com/poteto/status/654323515391410180>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL655047482561462273 | 2015-10-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 655047482561462273](<https://x.com/poteto/status/655047482561462273>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL655053798226984960 | 2015-10-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 655053798226984960](<https://x.com/poteto/status/655053798226984960>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL659165876252315649 | 2015-10-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 659165876252315649](<https://x.com/poteto/status/659165876252315649>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL660156449939656704 | 2015-10-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 660156449939656704](<https://x.com/poteto/status/660156449939656704>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL660281731434479616 | 2015-10-31 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 660281731434479616](<https://x.com/poteto/status/660281731434479616>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL661192663585136641 | 2015-11-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 661192663585136641](<https://x.com/poteto/status/661192663585136641>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL661989164905271296 | 2015-11-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 661989164905271296](<https://x.com/poteto/status/661989164905271296>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL663157276040130560 | 2015-11-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 663157276040130560](<https://x.com/poteto/status/663157276040130560>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL666347402283098112 | 2015-11-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 666347402283098112](<https://x.com/poteto/status/666347402283098112>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL666652949045780482 | 2015-11-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 666652949045780482](<https://x.com/poteto/status/666652949045780482>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL667029989695582208 | 2015-11-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 667029989695582208](<https://x.com/poteto/status/667029989695582208>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL668878675912302593 | 2015-11-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 668878675912302593](<https://x.com/poteto/status/668878675912302593>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL669192609156452352 | 2015-11-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 669192609156452352](<https://x.com/poteto/status/669192609156452352>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL669975056798359552 | 2015-11-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 669975056798359552](<https://x.com/poteto/status/669975056798359552>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL670019918004404224 | 2015-11-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 670019918004404224](<https://x.com/poteto/status/670019918004404224>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL672539599743266816 | 2015-12-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 672539599743266816](<https://x.com/poteto/status/672539599743266816>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL672852715064705024 | 2015-12-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 672852715064705024](<https://x.com/poteto/status/672852715064705024>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL672915252489682945 | 2015-12-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 672915252489682945](<https://x.com/poteto/status/672915252489682945>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL673184734839627776 | 2015-12-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 673184734839627776](<https://x.com/poteto/status/673184734839627776>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL673194128595804160 | 2015-12-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 673194128595804160](<https://x.com/poteto/status/673194128595804160>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL673216843784425472 | 2015-12-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 673216843784425472](<https://x.com/poteto/status/673216843784425472>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL673927042350620672 | 2015-12-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 673927042350620672](<https://x.com/poteto/status/673927042350620672>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL673950336676200448 | 2015-12-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 673950336676200448](<https://x.com/poteto/status/673950336676200448>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL674056695786708992 | 2015-12-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 674056695786708992](<https://x.com/poteto/status/674056695786708992>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL676119776176029696 | 2015-12-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 676119776176029696](<https://x.com/poteto/status/676119776176029696>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL676551398897672192 | 2015-12-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 676551398897672192](<https://x.com/poteto/status/676551398897672192>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL679402366999920641 | 2015-12-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 679402366999920641](<https://x.com/poteto/status/679402366999920641>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL680394138148311040 | 2015-12-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 680394138148311040](<https://x.com/poteto/status/680394138148311040>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL684419775649439744 | 2016-01-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 684419775649439744](<https://x.com/poteto/status/684419775649439744>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL684469291354292224 | 2016-01-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 684469291354292224](<https://x.com/poteto/status/684469291354292224>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL684477063542255616 | 2016-01-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 684477063542255616](<https://x.com/poteto/status/684477063542255616>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL684535233669132288 | 2016-01-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 684535233669132288](<https://x.com/poteto/status/684535233669132288>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL686604242535247872 | 2016-01-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 686604242535247872](<https://x.com/poteto/status/686604242535247872>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL686666594454515713 | 2016-01-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 686666594454515713](<https://x.com/poteto/status/686666594454515713>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL687309362797408256 | 2016-01-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 687309362797408256](<https://x.com/poteto/status/687309362797408256>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL687315690173390849 | 2016-01-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 687315690173390849](<https://x.com/poteto/status/687315690173390849>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL687677545198829569 | 2016-01-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 687677545198829569](<https://x.com/poteto/status/687677545198829569>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL688075366922084353 | 2016-01-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 688075366922084353](<https://x.com/poteto/status/688075366922084353>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL691666840750329857 | 2016-01-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 691666840750329857](<https://x.com/poteto/status/691666840750329857>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL692018634592555008 | 2016-01-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 692018634592555008](<https://x.com/poteto/status/692018634592555008>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL692803873182982144 | 2016-01-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 692803873182982144](<https://x.com/poteto/status/692803873182982144>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL695350786562240512 | 2016-02-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 695350786562240512](<https://x.com/poteto/status/695350786562240512>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL695714309700218880 | 2016-02-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 695714309700218880](<https://x.com/poteto/status/695714309700218880>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL695996551232147457 | 2016-02-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 695996551232147457](<https://x.com/poteto/status/695996551232147457>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL697471411191947264 | 2016-02-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 697471411191947264](<https://x.com/poteto/status/697471411191947264>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL697912181103403008 | 2016-02-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 697912181103403008](<https://x.com/poteto/status/697912181103403008>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL698281568088018945 | 2016-02-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 698281568088018945](<https://x.com/poteto/status/698281568088018945>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL700350920807342080 | 2016-02-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 700350920807342080](<https://x.com/poteto/status/700350920807342080>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL700385132079902721 | 2016-02-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 700385132079902721](<https://x.com/poteto/status/700385132079902721>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL701803192053534721 | 2016-02-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 701803192053534721](<https://x.com/poteto/status/701803192053534721>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL701820820881014784 | 2016-02-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 701820820881014784](<https://x.com/poteto/status/701820820881014784>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL703323357341687813 | 2016-02-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 703323357341687813](<https://x.com/poteto/status/703323357341687813>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL704752016749363200 | 2016-03-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 704752016749363200](<https://x.com/poteto/status/704752016749363200>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL706914458237542402 | 2016-03-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 706914458237542402](<https://x.com/poteto/status/706914458237542402>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL710186590761566209 | 2016-03-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 710186590761566209](<https://x.com/poteto/status/710186590761566209>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL713752702451335168 | 2016-03-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 713752702451335168](<https://x.com/poteto/status/713752702451335168>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL714064278584750080 | 2016-03-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 714064278584750080](<https://x.com/poteto/status/714064278584750080>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL714294026740981761 | 2016-03-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 714294026740981761](<https://x.com/poteto/status/714294026740981761>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL714625513264775168 | 2016-03-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 714625513264775168](<https://x.com/poteto/status/714625513264775168>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL714845835800907776 | 2016-03-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 714845835800907776](<https://x.com/poteto/status/714845835800907776>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL714861165470330884 | 2016-03-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 714861165470330884](<https://x.com/poteto/status/714861165470330884>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL715218431725989888 | 2016-03-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 715218431725989888](<https://x.com/poteto/status/715218431725989888>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL715244835490426880 | 2016-03-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 715244835490426880](<https://x.com/poteto/status/715244835490426880>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL715417985146425344 | 2016-03-31 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 715417985146425344](<https://x.com/poteto/status/715417985146425344>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL717058682283028481 | 2016-04-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 717058682283028481](<https://x.com/poteto/status/717058682283028481>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL717726836961255424 | 2016-04-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 717726836961255424](<https://x.com/poteto/status/717726836961255424>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL719570731210829824 | 2016-04-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 719570731210829824](<https://x.com/poteto/status/719570731210829824>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL720618712823373824 | 2016-04-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 720618712823373824](<https://x.com/poteto/status/720618712823373824>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL720661985076113408 | 2016-04-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 720661985076113408](<https://x.com/poteto/status/720661985076113408>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL721027797993529344 | 2016-04-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 721027797993529344](<https://x.com/poteto/status/721027797993529344>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL721061330837327872 | 2016-04-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 721061330837327872](<https://x.com/poteto/status/721061330837327872>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL722534303985463297 | 2016-04-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 722534303985463297](<https://x.com/poteto/status/722534303985463297>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL722539600154095617 | 2016-04-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 722539600154095617](<https://x.com/poteto/status/722539600154095617>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL723181120318234624 | 2016-04-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 723181120318234624](<https://x.com/poteto/status/723181120318234624>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL723205809455271936 | 2016-04-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 723205809455271936](<https://x.com/poteto/status/723205809455271936>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL723528822306553856 | 2016-04-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 723528822306553856](<https://x.com/poteto/status/723528822306553856>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL723534050540027905 | 2016-04-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 723534050540027905](<https://x.com/poteto/status/723534050540027905>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL727536910198030336 | 2016-05-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 727536910198030336](<https://x.com/poteto/status/727536910198030336>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL728700738088620034 | 2016-05-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 728700738088620034](<https://x.com/poteto/status/728700738088620034>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL730122817786744832 | 2016-05-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 730122817786744832](<https://x.com/poteto/status/730122817786744832>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL730449005658910721 | 2016-05-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 730449005658910721](<https://x.com/poteto/status/730449005658910721>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL731266736419422212 | 2016-05-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 731266736419422212](<https://x.com/poteto/status/731266736419422212>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL734895169124859904 | 2016-05-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 734895169124859904](<https://x.com/poteto/status/734895169124859904>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL735276123349766144 | 2016-05-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 735276123349766144](<https://x.com/poteto/status/735276123349766144>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL736244106297479168 | 2016-05-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 736244106297479168](<https://x.com/poteto/status/736244106297479168>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL736715066612056064 | 2016-05-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 736715066612056064](<https://x.com/poteto/status/736715066612056064>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL737730187102703616 | 2016-05-31 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 737730187102703616](<https://x.com/poteto/status/737730187102703616>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL737748374284275716 | 2016-05-31 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 737748374284275716](<https://x.com/poteto/status/737748374284275716>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL738446781873324032 | 2016-06-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 738446781873324032](<https://x.com/poteto/status/738446781873324032>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL740234626002784256 | 2016-06-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区、产品与经验分享 · 740234626002784256](<https://x.com/poteto/status/740234626002784256>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL740550722069135360 | 2016-06-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 740550722069135360](<https://x.com/poteto/status/740550722069135360>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL740552073004126208 | 2016-06-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 740552073004126208](<https://x.com/poteto/status/740552073004126208>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL740681301112524801 | 2016-06-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 740681301112524801](<https://x.com/poteto/status/740681301112524801>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL740927023569375232 | 2016-06-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 740927023569375232](<https://x.com/poteto/status/740927023569375232>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL741285886411870208 | 2016-06-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 741285886411870208](<https://x.com/poteto/status/741285886411870208>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL741399297204293632 | 2016-06-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 741399297204293632](<https://x.com/poteto/status/741399297204293632>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL743488588604710917 | 2016-06-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 743488588604710917](<https://x.com/poteto/status/743488588604710917>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL743860524014723072 | 2016-06-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 743860524014723072](<https://x.com/poteto/status/743860524014723072>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL743919356128731136 | 2016-06-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 743919356128731136](<https://x.com/poteto/status/743919356128731136>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL744923629054484480 | 2016-06-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 744923629054484480](<https://x.com/poteto/status/744923629054484480>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL745060979248140288 | 2016-06-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法、工程组织与技术选择 · 745060979248140288](<https://x.com/poteto/status/745060979248140288>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL745065413483036676 | 2016-06-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 745065413483036676](<https://x.com/poteto/status/745065413483036676>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL747837223391879169 | 2016-06-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 747837223391879169](<https://x.com/poteto/status/747837223391879169>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL748863380878815232 | 2016-07-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 748863380878815232](<https://x.com/poteto/status/748863380878815232>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL749941348392992768 | 2016-07-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 749941348392992768](<https://x.com/poteto/status/749941348392992768>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL749941627548991489 | 2016-07-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 749941627548991489](<https://x.com/poteto/status/749941627548991489>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL750140961792020480 | 2016-07-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 750140961792020480](<https://x.com/poteto/status/750140961792020480>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL751037124804243456 | 2016-07-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 751037124804243456](<https://x.com/poteto/status/751037124804243456>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL751046933179932672 | 2016-07-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区、产品与经验分享 · 751046933179932672](<https://x.com/poteto/status/751046933179932672>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL752785343670259712 | 2016-07-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 752785343670259712](<https://x.com/poteto/status/752785343670259712>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL752799401182101504 | 2016-07-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 752799401182101504](<https://x.com/poteto/status/752799401182101504>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL752843574505504769 | 2016-07-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 752843574505504769](<https://x.com/poteto/status/752843574505504769>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL752852100988735488 | 2016-07-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 752852100988735488](<https://x.com/poteto/status/752852100988735488>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL753318145482428421 | 2016-07-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 753318145482428421](<https://x.com/poteto/status/753318145482428421>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL755117852135333888 | 2016-07-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 755117852135333888](<https://x.com/poteto/status/755117852135333888>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL756540682559369216 | 2016-07-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 756540682559369216](<https://x.com/poteto/status/756540682559369216>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL758792946229452800 | 2016-07-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 758792946229452800](<https://x.com/poteto/status/758792946229452800>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL759848081441501184 | 2016-07-31 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 759848081441501184](<https://x.com/poteto/status/759848081441501184>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL762013127907024897 | 2016-08-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 762013127907024897](<https://x.com/poteto/status/762013127907024897>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL762102964773191680 | 2016-08-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 762102964773191680](<https://x.com/poteto/status/762102964773191680>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL762922928547639297 | 2016-08-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 762922928547639297](<https://x.com/poteto/status/762922928547639297>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL763510225605308416 | 2016-08-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 763510225605308416](<https://x.com/poteto/status/763510225605308416>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL764176382301761536 | 2016-08-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 764176382301761536](<https://x.com/poteto/status/764176382301761536>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL764631234039250945 | 2016-08-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 764631234039250945](<https://x.com/poteto/status/764631234039250945>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL764968232709001217 | 2016-08-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 764968232709001217](<https://x.com/poteto/status/764968232709001217>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL764984614871896065 | 2016-08-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 764984614871896065](<https://x.com/poteto/status/764984614871896065>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL765028791852773376 | 2016-08-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 765028791852773376](<https://x.com/poteto/status/765028791852773376>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL766318874446868481 | 2016-08-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 766318874446868481](<https://x.com/poteto/status/766318874446868481>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL766356480094109696 | 2016-08-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 766356480094109696](<https://x.com/poteto/status/766356480094109696>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL766763088548737024 | 2016-08-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 766763088548737024](<https://x.com/poteto/status/766763088548737024>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL767079850850996224 | 2016-08-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 767079850850996224](<https://x.com/poteto/status/767079850850996224>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL767092969799245824 | 2016-08-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 767092969799245824](<https://x.com/poteto/status/767092969799245824>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL767162279221604352 | 2016-08-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 767162279221604352](<https://x.com/poteto/status/767162279221604352>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL767883322139643905 | 2016-08-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 767883322139643905](<https://x.com/poteto/status/767883322139643905>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL770093184542183433 | 2016-08-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 770093184542183433](<https://x.com/poteto/status/770093184542183433>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL770643043372326914 | 2016-08-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 770643043372326914](<https://x.com/poteto/status/770643043372326914>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL770655988034646017 | 2016-08-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 770655988034646017](<https://x.com/poteto/status/770655988034646017>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL770699378835255296 | 2016-08-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 770699378835255296](<https://x.com/poteto/status/770699378835255296>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL770707015677149184 | 2016-08-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 770707015677149184](<https://x.com/poteto/status/770707015677149184>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL770729900516990976 | 2016-08-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 770729900516990976](<https://x.com/poteto/status/770729900516990976>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL771483823360118784 | 2016-09-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 771483823360118784](<https://x.com/poteto/status/771483823360118784>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL771725000797806592 | 2016-09-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 771725000797806592](<https://x.com/poteto/status/771725000797806592>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL771725717012934658 | 2016-09-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 771725717012934658](<https://x.com/poteto/status/771725717012934658>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL771763399734755328 | 2016-09-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 771763399734755328](<https://x.com/poteto/status/771763399734755328>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL771784191184924672 | 2016-09-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 771784191184924672](<https://x.com/poteto/status/771784191184924672>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL772053620921606144 | 2016-09-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 772053620921606144](<https://x.com/poteto/status/772053620921606144>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL772507551145472000 | 2016-09-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 772507551145472000](<https://x.com/poteto/status/772507551145472000>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL772508742998831104 | 2016-09-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 772508742998831104](<https://x.com/poteto/status/772508742998831104>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL772931209538088960 | 2016-09-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 772931209538088960](<https://x.com/poteto/status/772931209538088960>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL773204653043363840 | 2016-09-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 773204653043363840](<https://x.com/poteto/status/773204653043363840>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL773282150342733824 | 2016-09-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程与形式验证 · 773282150342733824](<https://x.com/poteto/status/773282150342733824>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL774766775023972352 | 2016-09-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 774766775023972352](<https://x.com/poteto/status/774766775023972352>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL774768022921760768 | 2016-09-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 774768022921760768](<https://x.com/poteto/status/774768022921760768>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL777564818370732032 | 2016-09-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 777564818370732032](<https://x.com/poteto/status/777564818370732032>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL777971653871493120 | 2016-09-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区、产品与经验分享 · 777971653871493120](<https://x.com/poteto/status/777971653871493120>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL779062179395801088 | 2016-09-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 779062179395801088](<https://x.com/poteto/status/779062179395801088>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL779385970047131648 | 2016-09-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 779385970047131648](<https://x.com/poteto/status/779385970047131648>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL779808342524866562 | 2016-09-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 779808342524866562](<https://x.com/poteto/status/779808342524866562>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL780503494549581824 | 2016-09-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 780503494549581824](<https://x.com/poteto/status/780503494549581824>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL780822568647352320 | 2016-09-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 780822568647352320](<https://x.com/poteto/status/780822568647352320>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL781271041331040256 | 2016-09-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区、产品与经验分享 · 781271041331040256](<https://x.com/poteto/status/781271041331040256>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL781974274898657280 | 2016-09-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 781974274898657280](<https://x.com/poteto/status/781974274898657280>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL782711491262681088 | 2016-10-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 782711491262681088](<https://x.com/poteto/status/782711491262681088>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL784059413443129344 | 2016-10-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 784059413443129344](<https://x.com/poteto/status/784059413443129344>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL790728754721009664 | 2016-10-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 790728754721009664](<https://x.com/poteto/status/790728754721009664>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL793263847054290944 | 2016-11-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 793263847054290944](<https://x.com/poteto/status/793263847054290944>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL796697520483303424 | 2016-11-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 796697520483303424](<https://x.com/poteto/status/796697520483303424>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL796701429289385985 | 2016-11-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 796701429289385985](<https://x.com/poteto/status/796701429289385985>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL798252004984266752 | 2016-11-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区、产品与经验分享 · 798252004984266752](<https://x.com/poteto/status/798252004984266752>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL798647362851774464 | 2016-11-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 798647362851774464](<https://x.com/poteto/status/798647362851774464>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL798940474845315073 | 2016-11-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 798940474845315073](<https://x.com/poteto/status/798940474845315073>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL806566824644997120 | 2016-12-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 806566824644997120](<https://x.com/poteto/status/806566824644997120>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL807368253236314112 | 2016-12-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 807368253236314112](<https://x.com/poteto/status/807368253236314112>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL807811831351820288 | 2016-12-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 807811831351820288](<https://x.com/poteto/status/807811831351820288>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL808758733970911232 | 2016-12-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 808758733970911232](<https://x.com/poteto/status/808758733970911232>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL831532369031024641 | 2017-02-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 831532369031024641](<https://x.com/poteto/status/831532369031024641>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL833458621052657664 | 2017-02-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 833458621052657664](<https://x.com/poteto/status/833458621052657664>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL838481907176235008 | 2017-03-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区、产品与经验分享 · 838481907176235008](<https://x.com/poteto/status/838481907176235008>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL839611595722387456 | 2017-03-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 839611595722387456](<https://x.com/poteto/status/839611595722387456>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL839911012610420736 | 2017-03-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 839911012610420736](<https://x.com/poteto/status/839911012610420736>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL839939181363068928 | 2017-03-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 839939181363068928](<https://x.com/poteto/status/839939181363068928>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL839978178215006208 | 2017-03-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 839978178215006208](<https://x.com/poteto/status/839978178215006208>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL841858828908015618 | 2017-03-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 841858828908015618](<https://x.com/poteto/status/841858828908015618>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL842016271273099265 | 2017-03-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 842016271273099265](<https://x.com/poteto/status/842016271273099265>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL842652868498751488 | 2017-03-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 842652868498751488](<https://x.com/poteto/status/842652868498751488>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL843236314300346368 | 2017-03-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 843236314300346368](<https://x.com/poteto/status/843236314300346368>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL843635414661394433 | 2017-03-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 843635414661394433](<https://x.com/poteto/status/843635414661394433>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL843883314029060096 | 2017-03-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 843883314029060096](<https://x.com/poteto/status/843883314029060096>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL845376474127351808 | 2017-03-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 845376474127351808](<https://x.com/poteto/status/845376474127351808>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL845668811281858560 | 2017-03-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 845668811281858560](<https://x.com/poteto/status/845668811281858560>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL845682376156033029 | 2017-03-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 845682376156033029](<https://x.com/poteto/status/845682376156033029>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL845840858352017408 | 2017-03-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 845840858352017408](<https://x.com/poteto/status/845840858352017408>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL846079820387643392 | 2017-03-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 846079820387643392](<https://x.com/poteto/status/846079820387643392>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL846472343086120960 | 2017-03-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 846472343086120960](<https://x.com/poteto/status/846472343086120960>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL846765191840784384 | 2017-03-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 846765191840784384](<https://x.com/poteto/status/846765191840784384>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL846766333119258624 | 2017-03-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 846766333119258624](<https://x.com/poteto/status/846766333119258624>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL846785104424796160 | 2017-03-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 846785104424796160](<https://x.com/poteto/status/846785104424796160>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL846873011537960960 | 2017-03-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 846873011537960960](<https://x.com/poteto/status/846873011537960960>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL847196687017938944 | 2017-03-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 847196687017938944](<https://x.com/poteto/status/847196687017938944>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL848910065331392512 | 2017-04-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 848910065331392512](<https://x.com/poteto/status/848910065331392512>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL849699971473571840 | 2017-04-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 849699971473571840](<https://x.com/poteto/status/849699971473571840>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL849875602093948929 | 2017-04-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 849875602093948929](<https://x.com/poteto/status/849875602093948929>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL851511858741817344 | 2017-04-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 851511858741817344](<https://x.com/poteto/status/851511858741817344>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL851640817080913920 | 2017-04-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 851640817080913920](<https://x.com/poteto/status/851640817080913920>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL852572120521494528 | 2017-04-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区、产品与经验分享 · 852572120521494528](<https://x.com/poteto/status/852572120521494528>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL852961403497590784 | 2017-04-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 852961403497590784](<https://x.com/poteto/status/852961403497590784>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL853727312017108992 | 2017-04-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 853727312017108992](<https://x.com/poteto/status/853727312017108992>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL854170530303188992 | 2017-04-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 854170530303188992](<https://x.com/poteto/status/854170530303188992>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL859243108977868800 | 2017-05-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 859243108977868800](<https://x.com/poteto/status/859243108977868800>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL859666621710819329 | 2017-05-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 859666621710819329](<https://x.com/poteto/status/859666621710819329>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL861694984990404612 | 2017-05-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 861694984990404612](<https://x.com/poteto/status/861694984990404612>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL862792276572950528 | 2017-05-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 862792276572950528](<https://x.com/poteto/status/862792276572950528>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL863525961760768000 | 2017-05-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 863525961760768000](<https://x.com/poteto/status/863525961760768000>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL864110532042698752 | 2017-05-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 864110532042698752](<https://x.com/poteto/status/864110532042698752>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL864128000983416834 | 2017-05-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 864128000983416834](<https://x.com/poteto/status/864128000983416834>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL864644159063314432 | 2017-05-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 864644159063314432](<https://x.com/poteto/status/864644159063314432>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL864690802395463681 | 2017-05-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 864690802395463681](<https://x.com/poteto/status/864690802395463681>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL864873858498568192 | 2017-05-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 864873858498568192](<https://x.com/poteto/status/864873858498568192>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL864888866204995584 | 2017-05-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 864888866204995584](<https://x.com/poteto/status/864888866204995584>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL865293262365577219 | 2017-05-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 865293262365577219](<https://x.com/poteto/status/865293262365577219>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL866182271627272192 | 2017-05-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 866182271627272192](<https://x.com/poteto/status/866182271627272192>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL866916385250783232 | 2017-05-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 866916385250783232](<https://x.com/poteto/status/866916385250783232>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL867358128047828992 | 2017-05-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 867358128047828992](<https://x.com/poteto/status/867358128047828992>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL867478106470309888 | 2017-05-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 867478106470309888](<https://x.com/poteto/status/867478106470309888>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL867639840749309952 | 2017-05-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 867639840749309952](<https://x.com/poteto/status/867639840749309952>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL867681100805623809 | 2017-05-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 867681100805623809](<https://x.com/poteto/status/867681100805623809>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL867886203143462913 | 2017-05-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 867886203143462913](<https://x.com/poteto/status/867886203143462913>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL868368125041012736 | 2017-05-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 868368125041012736](<https://x.com/poteto/status/868368125041012736>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL868566094298198020 | 2017-05-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 868566094298198020](<https://x.com/poteto/status/868566094298198020>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL868762135467364352 | 2017-05-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 868762135467364352](<https://x.com/poteto/status/868762135467364352>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL869045067503198209 | 2017-05-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 869045067503198209](<https://x.com/poteto/status/869045067503198209>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL869378047224434688 | 2017-05-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 869378047224434688](<https://x.com/poteto/status/869378047224434688>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL869557930743431168 | 2017-05-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 869557930743431168](<https://x.com/poteto/status/869557930743431168>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL890350476067078144 | 2017-07-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 890350476067078144](<https://x.com/poteto/status/890350476067078144>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL905825960704040960 | 2017-09-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 905825960704040960](<https://x.com/poteto/status/905825960704040960>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL916863486784765952 | 2017-10-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 916863486784765952](<https://x.com/poteto/status/916863486784765952>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL918229695816224768 | 2017-10-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 918229695816224768](<https://x.com/poteto/status/918229695816224768>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL918810127834271745 | 2017-10-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 918810127834271745](<https://x.com/poteto/status/918810127834271745>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL918893401176756224 | 2017-10-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 918893401176756224](<https://x.com/poteto/status/918893401176756224>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL920785498326515712 | 2017-10-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 920785498326515712](<https://x.com/poteto/status/920785498326515712>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL923620576970731520 | 2017-10-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区、产品与经验分享 · 923620576970731520](<https://x.com/poteto/status/923620576970731520>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL927959630206177281 | 2017-11-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 927959630206177281](<https://x.com/poteto/status/927959630206177281>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL930827508089368577 | 2017-11-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 930827508089368577](<https://x.com/poteto/status/930827508089368577>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL931660464311767040 | 2017-11-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 931660464311767040](<https://x.com/poteto/status/931660464311767040>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL935318353392025600 | 2017-11-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 935318353392025600](<https://x.com/poteto/status/935318353392025600>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL937477868962983936 | 2017-12-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 937477868962983936](<https://x.com/poteto/status/937477868962983936>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL938230769314553856 | 2017-12-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 938230769314553856](<https://x.com/poteto/status/938230769314553856>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL938440369510871040 | 2017-12-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 938440369510871040](<https://x.com/poteto/status/938440369510871040>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL942148501722480640 | 2017-12-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 942148501722480640](<https://x.com/poteto/status/942148501722480640>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL950411064935579653 | 2018-01-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 950411064935579653](<https://x.com/poteto/status/950411064935579653>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL950427712413421568 | 2018-01-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 950427712413421568](<https://x.com/poteto/status/950427712413421568>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL958274357905702912 | 2018-01-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 958274357905702912](<https://x.com/poteto/status/958274357905702912>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL959965681163714561 | 2018-02-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 959965681163714561](<https://x.com/poteto/status/959965681163714561>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL960060236479393792 | 2018-02-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 960060236479393792](<https://x.com/poteto/status/960060236479393792>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL960296852137549825 | 2018-02-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 960296852137549825](<https://x.com/poteto/status/960296852137549825>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL960314060867747841 | 2018-02-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 960314060867747841](<https://x.com/poteto/status/960314060867747841>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL960349216257142784 | 2018-02-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 960349216257142784](<https://x.com/poteto/status/960349216257142784>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL960772553601048576 | 2018-02-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区、产品与经验分享 · 960772553601048576](<https://x.com/poteto/status/960772553601048576>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL964723064486293504 | 2018-02-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 964723064486293504](<https://x.com/poteto/status/964723064486293504>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL967172430996291584 | 2018-02-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 967172430996291584](<https://x.com/poteto/status/967172430996291584>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL967924042069000192 | 2018-02-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 967924042069000192](<https://x.com/poteto/status/967924042069000192>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL968184649448067072 | 2018-02-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 968184649448067072](<https://x.com/poteto/status/968184649448067072>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL968908914929651712 | 2018-02-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 968908914929651712](<https://x.com/poteto/status/968908914929651712>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL970506470910410752 | 2018-03-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 970506470910410752](<https://x.com/poteto/status/970506470910410752>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL972445468088156160 | 2018-03-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 972445468088156160](<https://x.com/poteto/status/972445468088156160>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL973404224871530496 | 2018-03-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 973404224871530496](<https://x.com/poteto/status/973404224871530496>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL973429380083892224 | 2018-03-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 973429380083892224](<https://x.com/poteto/status/973429380083892224>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL974384707843514368 | 2018-03-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 974384707843514368](<https://x.com/poteto/status/974384707843514368>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL975838650981261312 | 2018-03-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 975838650981261312](<https://x.com/poteto/status/975838650981261312>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1011314969969766400 | 2018-06-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区、产品与经验分享 · 1011314969969766400](<https://x.com/poteto/status/1011314969969766400>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1014339665673875456 | 2018-07-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1014339665673875456](<https://x.com/poteto/status/1014339665673875456>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1016367134723727363 | 2018-07-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1016367134723727363](<https://x.com/poteto/status/1016367134723727363>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1018186487416832000 | 2018-07-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1018186487416832000](<https://x.com/poteto/status/1018186487416832000>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1022522946127114241 | 2018-07-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区、产品与经验分享 · 1022522946127114241](<https://x.com/poteto/status/1022522946127114241>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1023320318721458176 | 2018-07-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1023320318721458176](<https://x.com/poteto/status/1023320318721458176>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1026873201404649474 | 2018-08-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1026873201404649474](<https://x.com/poteto/status/1026873201404649474>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1027229779601190912 | 2018-08-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1027229779601190912](<https://x.com/poteto/status/1027229779601190912>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1028462308782104577 | 2018-08-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1028462308782104577](<https://x.com/poteto/status/1028462308782104577>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1029516977692323840 | 2018-08-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1029516977692323840](<https://x.com/poteto/status/1029516977692323840>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1029796655279693824 | 2018-08-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1029796655279693824](<https://x.com/poteto/status/1029796655279693824>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1030108898118709249 | 2018-08-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1030108898118709249](<https://x.com/poteto/status/1030108898118709249>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1030139641251262469 | 2018-08-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1030139641251262469](<https://x.com/poteto/status/1030139641251262469>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1030448580337721344 | 2018-08-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1030448580337721344](<https://x.com/poteto/status/1030448580337721344>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1030462837401956354 | 2018-08-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1030462837401956354](<https://x.com/poteto/status/1030462837401956354>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1030466194849943553 | 2018-08-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1030466194849943553](<https://x.com/poteto/status/1030466194849943553>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1030466895953063942 | 2018-08-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1030466895953063942](<https://x.com/poteto/status/1030466895953063942>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1030484679164653569 | 2018-08-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1030484679164653569](<https://x.com/poteto/status/1030484679164653569>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1030506458096402432 | 2018-08-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1030506458096402432](<https://x.com/poteto/status/1030506458096402432>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1030511032563712000 | 2018-08-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1030511032563712000](<https://x.com/poteto/status/1030511032563712000>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1030790011543678977 | 2018-08-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1030790011543678977](<https://x.com/poteto/status/1030790011543678977>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1031587429579456512 | 2018-08-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1031587429579456512](<https://x.com/poteto/status/1031587429579456512>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1031930372999733248 | 2018-08-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1031930372999733248](<https://x.com/poteto/status/1031930372999733248>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1032291385099993088 | 2018-08-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1032291385099993088](<https://x.com/poteto/status/1032291385099993088>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1032292008507764737 | 2018-08-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1032292008507764737](<https://x.com/poteto/status/1032292008507764737>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1032631616588341248 | 2018-08-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区、产品与经验分享 · 1032631616588341248](<https://x.com/poteto/status/1032631616588341248>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1033123112982724610 | 2018-08-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 1033123112982724610](<https://x.com/poteto/status/1033123112982724610>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1033157553218154496 | 2018-08-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1033157553218154496](<https://x.com/poteto/status/1033157553218154496>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1037084839374020608 | 2018-09-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1037084839374020608](<https://x.com/poteto/status/1037084839374020608>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1037731839043985408 | 2018-09-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1037731839043985408](<https://x.com/poteto/status/1037731839043985408>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1037743072484847616 | 2018-09-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1037743072484847616](<https://x.com/poteto/status/1037743072484847616>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1038115200438657024 | 2018-09-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1038115200438657024](<https://x.com/poteto/status/1038115200438657024>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1038473176705990656 | 2018-09-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1038473176705990656](<https://x.com/poteto/status/1038473176705990656>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1038482327305768960 | 2018-09-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1038482327305768960](<https://x.com/poteto/status/1038482327305768960>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1038524952733839361 | 2018-09-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1038524952733839361](<https://x.com/poteto/status/1038524952733839361>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1039265891043561473 | 2018-09-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1039265891043561473](<https://x.com/poteto/status/1039265891043561473>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1039278112683388928 | 2018-09-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1039278112683388928](<https://x.com/poteto/status/1039278112683388928>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1039543233112551426 | 2018-09-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1039543233112551426](<https://x.com/poteto/status/1039543233112551426>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1041694643170074624 | 2018-09-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1041694643170074624](<https://x.com/poteto/status/1041694643170074624>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1042981272400752640 | 2018-09-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1042981272400752640](<https://x.com/poteto/status/1042981272400752640>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1043418903592882176 | 2018-09-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1043418903592882176](<https://x.com/poteto/status/1043418903592882176>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1054185695693008897 | 2018-10-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1054185695693008897](<https://x.com/poteto/status/1054185695693008897>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1055666997902495745 | 2018-10-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1055666997902495745](<https://x.com/poteto/status/1055666997902495745>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1056354550523682816 | 2018-10-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1056354550523682816](<https://x.com/poteto/status/1056354550523682816>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1056619923433111552 | 2018-10-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1056619923433111552](<https://x.com/poteto/status/1056619923433111552>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1056957347162017795 | 2018-10-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1056957347162017795](<https://x.com/poteto/status/1056957347162017795>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1059603441004163072 | 2018-11-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1059603441004163072](<https://x.com/poteto/status/1059603441004163072>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1060096855810457600 | 2018-11-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1060096855810457600](<https://x.com/poteto/status/1060096855810457600>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1060504291067224064 | 2018-11-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1060504291067224064](<https://x.com/poteto/status/1060504291067224064>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1060826962460053504 | 2018-11-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1060826962460053504](<https://x.com/poteto/status/1060826962460053504>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1060874130587897856 | 2018-11-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1060874130587897856](<https://x.com/poteto/status/1060874130587897856>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1060879745821347841 | 2018-11-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1060879745821347841](<https://x.com/poteto/status/1060879745821347841>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1060879920614785026 | 2018-11-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1060879920614785026](<https://x.com/poteto/status/1060879920614785026>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1061387369679675393 | 2018-11-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1061387369679675393](<https://x.com/poteto/status/1061387369679675393>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1061387370988105729 | 2018-11-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1061387370988105729](<https://x.com/poteto/status/1061387370988105729>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1061996640641470464 | 2018-11-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1061996640641470464](<https://x.com/poteto/status/1061996640641470464>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1062005512605175808 | 2018-11-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1062005512605175808](<https://x.com/poteto/status/1062005512605175808>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1062051886398889984 | 2018-11-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1062051886398889984](<https://x.com/poteto/status/1062051886398889984>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1062076260636155904 | 2018-11-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1062076260636155904](<https://x.com/poteto/status/1062076260636155904>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1065316003100258304 | 2018-11-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1065316003100258304](<https://x.com/poteto/status/1065316003100258304>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1066907121168527360 | 2018-11-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1066907121168527360](<https://x.com/poteto/status/1066907121168527360>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1067147512065085442 | 2018-11-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1067147512065085442](<https://x.com/poteto/status/1067147512065085442>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1067154651345113094 | 2018-11-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1067154651345113094](<https://x.com/poteto/status/1067154651345113094>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1067813445813198849 | 2018-11-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1067813445813198849](<https://x.com/poteto/status/1067813445813198849>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1067868891827789825 | 2018-11-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1067868891827789825](<https://x.com/poteto/status/1067868891827789825>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1068189857728684032 | 2018-11-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1068189857728684032](<https://x.com/poteto/status/1068189857728684032>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1069408309344530432 | 2018-12-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1069408309344530432](<https://x.com/poteto/status/1069408309344530432>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1069863982419197952 | 2018-12-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1069863982419197952](<https://x.com/poteto/status/1069863982419197952>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1070235873751388161 | 2018-12-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1070235873751388161](<https://x.com/poteto/status/1070235873751388161>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1070374394097152000 | 2018-12-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1070374394097152000](<https://x.com/poteto/status/1070374394097152000>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1082804848502829056 | 2019-01-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1082804848502829056](<https://x.com/poteto/status/1082804848502829056>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1083537103235932160 | 2019-01-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区、产品与经验分享 · 1083537103235932160](<https://x.com/poteto/status/1083537103235932160>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1091067872732798977 | 2019-01-31 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1091067872732798977](<https://x.com/poteto/status/1091067872732798977>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1092608253970636800 | 2019-02-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1092608253970636800](<https://x.com/poteto/status/1092608253970636800>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1092868071369240577 | 2019-02-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1092868071369240577](<https://x.com/poteto/status/1092868071369240577>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1094406624163201024 | 2019-02-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1094406624163201024](<https://x.com/poteto/status/1094406624163201024>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1100817567248072704 | 2019-02-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1100817567248072704](<https://x.com/poteto/status/1100817567248072704>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1101943502592602113 | 2019-03-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1101943502592602113](<https://x.com/poteto/status/1101943502592602113>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1102029289631842304 | 2019-03-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1102029289631842304](<https://x.com/poteto/status/1102029289631842304>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1102092191093075968 | 2019-03-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1102092191093075968](<https://x.com/poteto/status/1102092191093075968>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1102352796953731073 | 2019-03-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1102352796953731073](<https://x.com/poteto/status/1102352796953731073>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1102375732745916417 | 2019-03-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 1102375732745916417](<https://x.com/poteto/status/1102375732745916417>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1102845324870115328 | 2019-03-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1102845324870115328](<https://x.com/poteto/status/1102845324870115328>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1104546884377403392 | 2019-03-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1104546884377403392](<https://x.com/poteto/status/1104546884377403392>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1104807739191058432 | 2019-03-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1104807739191058432](<https://x.com/poteto/status/1104807739191058432>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1105152165218271232 | 2019-03-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1105152165218271232](<https://x.com/poteto/status/1105152165218271232>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1105171159891369985 | 2019-03-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1105171159891369985](<https://x.com/poteto/status/1105171159891369985>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1105480701485309956 | 2019-03-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1105480701485309956](<https://x.com/poteto/status/1105480701485309956>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1106982959041568768 | 2019-03-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1106982959041568768](<https://x.com/poteto/status/1106982959041568768>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1107688879702925317 | 2019-03-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1107688879702925317](<https://x.com/poteto/status/1107688879702925317>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1108092761155100672 | 2019-03-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1108092761155100672](<https://x.com/poteto/status/1108092761155100672>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1108478538556960768 | 2019-03-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1108478538556960768](<https://x.com/poteto/status/1108478538556960768>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1109101960114765824 | 2019-03-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1109101960114765824](<https://x.com/poteto/status/1109101960114765824>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1109648517683773440 | 2019-03-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1109648517683773440](<https://x.com/poteto/status/1109648517683773440>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1109649557464346629 | 2019-03-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1109649557464346629](<https://x.com/poteto/status/1109649557464346629>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1110234001808089088 | 2019-03-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1110234001808089088](<https://x.com/poteto/status/1110234001808089088>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1110236732279144449 | 2019-03-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 1110236732279144449](<https://x.com/poteto/status/1110236732279144449>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1111689632213655552 | 2019-03-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1111689632213655552](<https://x.com/poteto/status/1111689632213655552>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1111695883718950912 | 2019-03-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1111695883718950912](<https://x.com/poteto/status/1111695883718950912>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1112099271405273088 | 2019-03-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1112099271405273088](<https://x.com/poteto/status/1112099271405273088>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1112509397459034112 | 2019-04-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 1112509397459034112](<https://x.com/poteto/status/1112509397459034112>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1112739592615002112 | 2019-04-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1112739592615002112](<https://x.com/poteto/status/1112739592615002112>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1112756039277936645 | 2019-04-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1112756039277936645](<https://x.com/poteto/status/1112756039277936645>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1112789163286228995 | 2019-04-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1112789163286228995](<https://x.com/poteto/status/1112789163286228995>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1112894516879486976 | 2019-04-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1112894516879486976](<https://x.com/poteto/status/1112894516879486976>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1113314004800143361 | 2019-04-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1113314004800143361](<https://x.com/poteto/status/1113314004800143361>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1113585854595780610 | 2019-04-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1113585854595780610](<https://x.com/poteto/status/1113585854595780610>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1144348273592786945 | 2019-06-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1144348273592786945](<https://x.com/poteto/status/1144348273592786945>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1151199348098600960 | 2019-07-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1151199348098600960](<https://x.com/poteto/status/1151199348098600960>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1151199348832665600 | 2019-07-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1151199348832665600](<https://x.com/poteto/status/1151199348832665600>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1152377415542304769 | 2019-07-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1152377415542304769](<https://x.com/poteto/status/1152377415542304769>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1159197325438230528 | 2019-08-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1159197325438230528](<https://x.com/poteto/status/1159197325438230528>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1159617620485611520 | 2019-08-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1159617620485611520](<https://x.com/poteto/status/1159617620485611520>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1161475312791633920 | 2019-08-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1161475312791633920](<https://x.com/poteto/status/1161475312791633920>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1164604603620421632 | 2019-08-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1164604603620421632](<https://x.com/poteto/status/1164604603620421632>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1170029861051617280 | 2019-09-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1170029861051617280](<https://x.com/poteto/status/1170029861051617280>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1171164522624585728 | 2019-09-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1171164522624585728](<https://x.com/poteto/status/1171164522624585728>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1175145696057384960 | 2019-09-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1175145696057384960](<https://x.com/poteto/status/1175145696057384960>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1182665023124062209 | 2019-10-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1182665023124062209](<https://x.com/poteto/status/1182665023124062209>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1182790483623514113 | 2019-10-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1182790483623514113](<https://x.com/poteto/status/1182790483623514113>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1183088762089140225 | 2019-10-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1183088762089140225](<https://x.com/poteto/status/1183088762089140225>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1185208035695661056 | 2019-10-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 1185208035695661056](<https://x.com/poteto/status/1185208035695661056>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1188328028222312448 | 2019-10-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1188328028222312448](<https://x.com/poteto/status/1188328028222312448>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1188330974834118656 | 2019-10-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1188330974834118656](<https://x.com/poteto/status/1188330974834118656>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1189312729284304899 | 2019-10-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1189312729284304899](<https://x.com/poteto/status/1189312729284304899>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1189314149471395841 | 2019-10-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1189314149471395841](<https://x.com/poteto/status/1189314149471395841>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1190378318287163392 | 2019-11-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1190378318287163392](<https://x.com/poteto/status/1190378318287163392>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1193661085494022145 | 2019-11-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1193661085494022145](<https://x.com/poteto/status/1193661085494022145>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1200620903307939840 | 2019-11-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1200620903307939840](<https://x.com/poteto/status/1200620903307939840>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1200699239124234240 | 2019-11-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1200699239124234240](<https://x.com/poteto/status/1200699239124234240>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1203572139300835329 | 2019-12-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1203572139300835329](<https://x.com/poteto/status/1203572139300835329>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1208108186890203136 | 2019-12-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1208108186890203136](<https://x.com/poteto/status/1208108186890203136>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1208469769680113664 | 2019-12-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1208469769680113664](<https://x.com/poteto/status/1208469769680113664>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1210983894151041030 | 2019-12-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1210983894151041030](<https://x.com/poteto/status/1210983894151041030>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1211062209754755073 | 2019-12-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1211062209754755073](<https://x.com/poteto/status/1211062209754755073>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1211128747438436353 | 2019-12-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1211128747438436353](<https://x.com/poteto/status/1211128747438436353>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1211431060791185409 | 2019-12-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1211431060791185409](<https://x.com/poteto/status/1211431060791185409>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1211893231295709184 | 2019-12-31 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1211893231295709184](<https://x.com/poteto/status/1211893231295709184>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1212042898906075136 | 2019-12-31 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1212042898906075136](<https://x.com/poteto/status/1212042898906075136>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1212068082534891520 | 2019-12-31 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1212068082534891520](<https://x.com/poteto/status/1212068082534891520>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1213215561179512833 | 2020-01-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1213215561179512833](<https://x.com/poteto/status/1213215561179512833>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1229513510205427714 | 2020-02-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1229513510205427714](<https://x.com/poteto/status/1229513510205427714>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1238247707418021894 | 2020-03-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1238247707418021894](<https://x.com/poteto/status/1238247707418021894>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1238247708902785026 | 2020-03-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 1238247708902785026](<https://x.com/poteto/status/1238247708902785026>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1240414169356054529 | 2020-03-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1240414169356054529](<https://x.com/poteto/status/1240414169356054529>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1240437542345781248 | 2020-03-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1240437542345781248](<https://x.com/poteto/status/1240437542345781248>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1240492167488892929 | 2020-03-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1240492167488892929](<https://x.com/poteto/status/1240492167488892929>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1240755911926239234 | 2020-03-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1240755911926239234](<https://x.com/poteto/status/1240755911926239234>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1241150466630619136 | 2020-03-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1241150466630619136](<https://x.com/poteto/status/1241150466630619136>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1241191419181559809 | 2020-03-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1241191419181559809](<https://x.com/poteto/status/1241191419181559809>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1244875205668790272 | 2020-03-31 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1244875205668790272](<https://x.com/poteto/status/1244875205668790272>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1247537918974910466 | 2020-04-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1247537918974910466](<https://x.com/poteto/status/1247537918974910466>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1247930540553932801 | 2020-04-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1247930540553932801](<https://x.com/poteto/status/1247930540553932801>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1247930541451530241 | 2020-04-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1247930541451530241](<https://x.com/poteto/status/1247930541451530241>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1248047817601384448 | 2020-04-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1248047817601384448](<https://x.com/poteto/status/1248047817601384448>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1248692001408577536 | 2020-04-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1248692001408577536](<https://x.com/poteto/status/1248692001408577536>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1248790605473275909 | 2020-04-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1248790605473275909](<https://x.com/poteto/status/1248790605473275909>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1249004562381287425 | 2020-04-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1249004562381287425](<https://x.com/poteto/status/1249004562381287425>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1249050563028725761 | 2020-04-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1249050563028725761](<https://x.com/poteto/status/1249050563028725761>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1249733847907893248 | 2020-04-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1249733847907893248](<https://x.com/poteto/status/1249733847907893248>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1250539436871348224 | 2020-04-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1250539436871348224](<https://x.com/poteto/status/1250539436871348224>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1250581337091616768 | 2020-04-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1250581337091616768](<https://x.com/poteto/status/1250581337091616768>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1250936552785498112 | 2020-04-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1250936552785498112](<https://x.com/poteto/status/1250936552785498112>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1251920807099396096 | 2020-04-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1251920807099396096](<https://x.com/poteto/status/1251920807099396096>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1253119252128690177 | 2020-04-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1253119252128690177](<https://x.com/poteto/status/1253119252128690177>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1254532158611271681 | 2020-04-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1254532158611271681](<https://x.com/poteto/status/1254532158611271681>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1254532475935588352 | 2020-04-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1254532475935588352](<https://x.com/poteto/status/1254532475935588352>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1255878735519256577 | 2020-04-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1255878735519256577](<https://x.com/poteto/status/1255878735519256577>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1255879116760297474 | 2020-04-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1255879116760297474](<https://x.com/poteto/status/1255879116760297474>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1255893070169554944 | 2020-04-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1255893070169554944](<https://x.com/poteto/status/1255893070169554944>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1255933253812236288 | 2020-04-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1255933253812236288](<https://x.com/poteto/status/1255933253812236288>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1256066051244097536 | 2020-05-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1256066051244097536](<https://x.com/poteto/status/1256066051244097536>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1256066054784053248 | 2020-05-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1256066054784053248](<https://x.com/poteto/status/1256066054784053248>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1256254398121955328 | 2020-05-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1256254398121955328](<https://x.com/poteto/status/1256254398121955328>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1256254416388145152 | 2020-05-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1256254416388145152](<https://x.com/poteto/status/1256254416388145152>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1256286636536545280 | 2020-05-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1256286636536545280](<https://x.com/poteto/status/1256286636536545280>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1256868857324597249 | 2020-05-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1256868857324597249](<https://x.com/poteto/status/1256868857324597249>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1257845094972944384 | 2020-05-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1257845094972944384](<https://x.com/poteto/status/1257845094972944384>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1257849502179790848 | 2020-05-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1257849502179790848](<https://x.com/poteto/status/1257849502179790848>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1257850412503195649 | 2020-05-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1257850412503195649](<https://x.com/poteto/status/1257850412503195649>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1258806737735282688 | 2020-05-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1258806737735282688](<https://x.com/poteto/status/1258806737735282688>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1258806755967897600 | 2020-05-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1258806755967897600](<https://x.com/poteto/status/1258806755967897600>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1261112870412189696 | 2020-05-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1261112870412189696](<https://x.com/poteto/status/1261112870412189696>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1261112871561420803 | 2020-05-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1261112871561420803](<https://x.com/poteto/status/1261112871561420803>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1261317856148381696 | 2020-05-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1261317856148381696](<https://x.com/poteto/status/1261317856148381696>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1261359428181168129 | 2020-05-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1261359428181168129](<https://x.com/poteto/status/1261359428181168129>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1261388987463110663 | 2020-05-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1261388987463110663](<https://x.com/poteto/status/1261388987463110663>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1261734749329973249 | 2020-05-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1261734749329973249](<https://x.com/poteto/status/1261734749329973249>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1262908216150818818 | 2020-05-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1262908216150818818](<https://x.com/poteto/status/1262908216150818818>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1262908218503643138 | 2020-05-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1262908218503643138](<https://x.com/poteto/status/1262908218503643138>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1263592165801771010 | 2020-05-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1263592165801771010](<https://x.com/poteto/status/1263592165801771010>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1265340255567114241 | 2020-05-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1265340255567114241](<https://x.com/poteto/status/1265340255567114241>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1265465590459756544 | 2020-05-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1265465590459756544](<https://x.com/poteto/status/1265465590459756544>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1265465591671881728 | 2020-05-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1265465591671881728](<https://x.com/poteto/status/1265465591671881728>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1265754498091212800 | 2020-05-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1265754498091212800](<https://x.com/poteto/status/1265754498091212800>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1278349765147652096 | 2020-07-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1278349765147652096](<https://x.com/poteto/status/1278349765147652096>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1283150455351083008 | 2020-07-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1283150455351083008](<https://x.com/poteto/status/1283150455351083008>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1286015605498187776 | 2020-07-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1286015605498187776](<https://x.com/poteto/status/1286015605498187776>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1286080846626054144 | 2020-07-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1286080846626054144](<https://x.com/poteto/status/1286080846626054144>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1286483973036625925 | 2020-07-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1286483973036625925](<https://x.com/poteto/status/1286483973036625925>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1286484064946417665 | 2020-07-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1286484064946417665](<https://x.com/poteto/status/1286484064946417665>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1287867850070175744 | 2020-07-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1287867850070175744](<https://x.com/poteto/status/1287867850070175744>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1287880438912974849 | 2020-07-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1287880438912974849](<https://x.com/poteto/status/1287880438912974849>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1288651942076375041 | 2020-07-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 1288651942076375041](<https://x.com/poteto/status/1288651942076375041>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1288655471767822336 | 2020-07-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1288655471767822336](<https://x.com/poteto/status/1288655471767822336>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1288894833390579712 | 2020-07-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1288894833390579712](<https://x.com/poteto/status/1288894833390579712>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1288897476896858114 | 2020-07-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1288897476896858114](<https://x.com/poteto/status/1288897476896858114>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1290436963166806016 | 2020-08-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1290436963166806016](<https://x.com/poteto/status/1290436963166806016>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1291185630278426624 | 2020-08-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1291185630278426624](<https://x.com/poteto/status/1291185630278426624>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1294096217173975041 | 2020-08-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1294096217173975041](<https://x.com/poteto/status/1294096217173975041>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1296488470739918853 | 2020-08-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1296488470739918853](<https://x.com/poteto/status/1296488470739918853>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1296583745034547200 | 2020-08-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1296583745034547200](<https://x.com/poteto/status/1296583745034547200>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1296584713033793536 | 2020-08-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1296584713033793536](<https://x.com/poteto/status/1296584713033793536>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1296585749760901121 | 2020-08-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1296585749760901121](<https://x.com/poteto/status/1296585749760901121>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1296607807752433665 | 2020-08-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1296607807752433665](<https://x.com/poteto/status/1296607807752433665>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1296608336385720321 | 2020-08-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1296608336385720321](<https://x.com/poteto/status/1296608336385720321>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1303467350759321600 | 2020-09-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1303467350759321600](<https://x.com/poteto/status/1303467350759321600>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1306394165073162240 | 2020-09-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1306394165073162240](<https://x.com/poteto/status/1306394165073162240>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1316031084958642177 | 2020-10-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1316031084958642177](<https://x.com/poteto/status/1316031084958642177>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1316031085692612613 | 2020-10-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1316031085692612613](<https://x.com/poteto/status/1316031085692612613>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1323396557014589440 | 2020-11-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1323396557014589440](<https://x.com/poteto/status/1323396557014589440>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1333490781101854720 | 2020-11-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1333490781101854720](<https://x.com/poteto/status/1333490781101854720>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1334233145412096000 | 2020-12-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1334233145412096000](<https://x.com/poteto/status/1334233145412096000>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1334690844520005638 | 2020-12-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1334690844520005638](<https://x.com/poteto/status/1334690844520005638>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1334690845757374464 | 2020-12-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1334690845757374464](<https://x.com/poteto/status/1334690845757374464>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1334987095262126081 | 2020-12-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1334987095262126081](<https://x.com/poteto/status/1334987095262126081>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1335273980622680073 | 2020-12-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1335273980622680073](<https://x.com/poteto/status/1335273980622680073>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1335273981725847552 | 2020-12-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1335273981725847552](<https://x.com/poteto/status/1335273981725847552>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1336082557331509250 | 2020-12-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1336082557331509250](<https://x.com/poteto/status/1336082557331509250>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1336391924610043904 | 2020-12-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1336391924610043904](<https://x.com/poteto/status/1336391924610043904>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1340844165169623040 | 2020-12-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1340844165169623040](<https://x.com/poteto/status/1340844165169623040>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1341073101057089537 | 2020-12-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1341073101057089537](<https://x.com/poteto/status/1341073101057089537>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1341091293053771780 | 2020-12-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1341091293053771780](<https://x.com/poteto/status/1341091293053771780>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1341131913239670786 | 2020-12-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1341131913239670786](<https://x.com/poteto/status/1341131913239670786>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1341131914078511110 | 2020-12-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1341131914078511110](<https://x.com/poteto/status/1341131914078511110>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1341141198258524163 | 2020-12-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1341141198258524163](<https://x.com/poteto/status/1341141198258524163>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1341141199898472450 | 2020-12-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1341141199898472450](<https://x.com/poteto/status/1341141199898472450>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1341234988566626310 | 2020-12-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1341234988566626310](<https://x.com/poteto/status/1341234988566626310>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1341368790102228993 | 2020-12-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1341368790102228993](<https://x.com/poteto/status/1341368790102228993>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1341368791758991363 | 2020-12-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1341368791758991363](<https://x.com/poteto/status/1341368791758991363>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1341491682492203008 | 2020-12-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1341491682492203008](<https://x.com/poteto/status/1341491682492203008>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1341493812301078530 | 2020-12-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1341493812301078530](<https://x.com/poteto/status/1341493812301078530>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1341494937909669890 | 2020-12-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 1341494937909669890](<https://x.com/poteto/status/1341494937909669890>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1341722103968632838 | 2020-12-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1341722103968632838](<https://x.com/poteto/status/1341722103968632838>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1341722106644602887 | 2020-12-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1341722106644602887](<https://x.com/poteto/status/1341722106644602887>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1341729657100660736 | 2020-12-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1341729657100660736](<https://x.com/poteto/status/1341729657100660736>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1341826304522543105 | 2020-12-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1341826304522543105](<https://x.com/poteto/status/1341826304522543105>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1341892351996932096 | 2020-12-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1341892351996932096](<https://x.com/poteto/status/1341892351996932096>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1341892353255239680 | 2020-12-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1341892353255239680](<https://x.com/poteto/status/1341892353255239680>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1342167761116659713 | 2020-12-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1342167761116659713](<https://x.com/poteto/status/1342167761116659713>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1342314937520107520 | 2020-12-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1342314937520107520](<https://x.com/poteto/status/1342314937520107520>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1342315317264003073 | 2020-12-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1342315317264003073](<https://x.com/poteto/status/1342315317264003073>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1342503344296906759 | 2020-12-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1342503344296906759](<https://x.com/poteto/status/1342503344296906759>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1342956610793172999 | 2020-12-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1342956610793172999](<https://x.com/poteto/status/1342956610793172999>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1343269042350661641 | 2020-12-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1343269042350661641](<https://x.com/poteto/status/1343269042350661641>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1343277038422142987 | 2020-12-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1343277038422142987](<https://x.com/poteto/status/1343277038422142987>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1343690905472135168 | 2020-12-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1343690905472135168](<https://x.com/poteto/status/1343690905472135168>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1345444002833838088 | 2021-01-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1345444002833838088](<https://x.com/poteto/status/1345444002833838088>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1346545571079839744 | 2021-01-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1346545571079839744](<https://x.com/poteto/status/1346545571079839744>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1346546178066886663 | 2021-01-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1346546178066886663](<https://x.com/poteto/status/1346546178066886663>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1346834618901786627 | 2021-01-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1346834618901786627](<https://x.com/poteto/status/1346834618901786627>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1346840605905854465 | 2021-01-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1346840605905854465](<https://x.com/poteto/status/1346840605905854465>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1346888085737512960 | 2021-01-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1346888085737512960](<https://x.com/poteto/status/1346888085737512960>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1346967734085672963 | 2021-01-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1346967734085672963](<https://x.com/poteto/status/1346967734085672963>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1347997795593150466 | 2021-01-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1347997795593150466](<https://x.com/poteto/status/1347997795593150466>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1348042033244622852 | 2021-01-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1348042033244622852](<https://x.com/poteto/status/1348042033244622852>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1348042035094315010 | 2021-01-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1348042035094315010](<https://x.com/poteto/status/1348042035094315010>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1348044775887233024 | 2021-01-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1348044775887233024](<https://x.com/poteto/status/1348044775887233024>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1348045390189363204 | 2021-01-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1348045390189363204](<https://x.com/poteto/status/1348045390189363204>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1348063483712184325 | 2021-01-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1348063483712184325](<https://x.com/poteto/status/1348063483712184325>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1348796939605843969 | 2021-01-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1348796939605843969](<https://x.com/poteto/status/1348796939605843969>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1349140677947482112 | 2021-01-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1349140677947482112](<https://x.com/poteto/status/1349140677947482112>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1349347452927827968 | 2021-01-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1349347452927827968](<https://x.com/poteto/status/1349347452927827968>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1349385749196640259 | 2021-01-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1349385749196640259](<https://x.com/poteto/status/1349385749196640259>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1349565635345395712 | 2021-01-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1349565635345395712](<https://x.com/poteto/status/1349565635345395712>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1350095781064290310 | 2021-01-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1350095781064290310](<https://x.com/poteto/status/1350095781064290310>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1350136252813684739 | 2021-01-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1350136252813684739](<https://x.com/poteto/status/1350136252813684739>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1351567986625286151 | 2021-01-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1351567986625286151](<https://x.com/poteto/status/1351567986625286151>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1352742616023003136 | 2021-01-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1352742616023003136](<https://x.com/poteto/status/1352742616023003136>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1355275207431364614 | 2021-01-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1355275207431364614](<https://x.com/poteto/status/1355275207431364614>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1355275408376258564 | 2021-01-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1355275408376258564](<https://x.com/poteto/status/1355275408376258564>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1356703952616771585 | 2021-02-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1356703952616771585](<https://x.com/poteto/status/1356703952616771585>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1357395083746770950 | 2021-02-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1357395083746770950](<https://x.com/poteto/status/1357395083746770950>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1359535303170674692 | 2021-02-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1359535303170674692](<https://x.com/poteto/status/1359535303170674692>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1359553048448651266 | 2021-02-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1359553048448651266](<https://x.com/poteto/status/1359553048448651266>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1359615488578437130 | 2021-02-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1359615488578437130](<https://x.com/poteto/status/1359615488578437130>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1362113434419159042 | 2021-02-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1362113434419159042](<https://x.com/poteto/status/1362113434419159042>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1362832607478751235 | 2021-02-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、产品与经验分享 · 1362832607478751235](<https://x.com/poteto/status/1362832607478751235>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1363892571261526017 | 2021-02-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1363892571261526017](<https://x.com/poteto/status/1363892571261526017>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1363950436240285701 | 2021-02-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1363950436240285701](<https://x.com/poteto/status/1363950436240285701>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1363951788530032644 | 2021-02-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1363951788530032644](<https://x.com/poteto/status/1363951788530032644>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1363976870660866048 | 2021-02-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1363976870660866048](<https://x.com/poteto/status/1363976870660866048>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1363976871801716736 | 2021-02-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区、产品与经验分享 · 1363976871801716736](<https://x.com/poteto/status/1363976871801716736>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1364651500111282179 | 2021-02-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 1364651500111282179](<https://x.com/poteto/status/1364651500111282179>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1365343940275224576 | 2021-02-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1365343940275224576](<https://x.com/poteto/status/1365343940275224576>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1365343941143506951 | 2021-02-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1365343941143506951](<https://x.com/poteto/status/1365343941143506951>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1367571416531492871 | 2021-03-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1367571416531492871](<https://x.com/poteto/status/1367571416531492871>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1367585033146396679 | 2021-03-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1367585033146396679](<https://x.com/poteto/status/1367585033146396679>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1369337916577767429 | 2021-03-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1369337916577767429](<https://x.com/poteto/status/1369337916577767429>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1369380413291065351 | 2021-03-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1369380413291065351](<https://x.com/poteto/status/1369380413291065351>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1369779879282155523 | 2021-03-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1369779879282155523](<https://x.com/poteto/status/1369779879282155523>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1370104950353768456 | 2021-03-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1370104950353768456](<https://x.com/poteto/status/1370104950353768456>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1374794459599241222 | 2021-03-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1374794459599241222](<https://x.com/poteto/status/1374794459599241222>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1377796020592128002 | 2021-04-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1377796020592128002](<https://x.com/poteto/status/1377796020592128002>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1406645634292125707 | 2021-06-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1406645634292125707](<https://x.com/poteto/status/1406645634292125707>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1416114313304150023 | 2021-07-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1416114313304150023](<https://x.com/poteto/status/1416114313304150023>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1423683241702313984 | 2021-08-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1423683241702313984](<https://x.com/poteto/status/1423683241702313984>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1428058202571264005 | 2021-08-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1428058202571264005](<https://x.com/poteto/status/1428058202571264005>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1428061205902630916 | 2021-08-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1428061205902630916](<https://x.com/poteto/status/1428061205902630916>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1428061207492169738 | 2021-08-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 1428061207492169738](<https://x.com/poteto/status/1428061207492169738>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1428468419175845894 | 2021-08-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 1428468419175845894](<https://x.com/poteto/status/1428468419175845894>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1428468421356892162 | 2021-08-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1428468421356892162](<https://x.com/poteto/status/1428468421356892162>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1428870957200969729 | 2021-08-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1428870957200969729](<https://x.com/poteto/status/1428870957200969729>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1428870958438309891 | 2021-08-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1428870958438309891](<https://x.com/poteto/status/1428870958438309891>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1429874352338649089 | 2021-08-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1429874352338649089](<https://x.com/poteto/status/1429874352338649089>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1429896043735527429 | 2021-08-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1429896043735527429](<https://x.com/poteto/status/1429896043735527429>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1430983034128510988 | 2021-08-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1430983034128510988](<https://x.com/poteto/status/1430983034128510988>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1433154487582068742 | 2021-09-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1433154487582068742](<https://x.com/poteto/status/1433154487582068742>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1437644206328197120 | 2021-09-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1437644206328197120](<https://x.com/poteto/status/1437644206328197120>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1442579879032233986 | 2021-09-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1442579879032233986](<https://x.com/poteto/status/1442579879032233986>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1445087394848456707 | 2021-10-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1445087394848456707](<https://x.com/poteto/status/1445087394848456707>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1446138996703350791 | 2021-10-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1446138996703350791](<https://x.com/poteto/status/1446138996703350791>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1446142845958725633 | 2021-10-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1446142845958725633](<https://x.com/poteto/status/1446142845958725633>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1446272215746494466 | 2021-10-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1446272215746494466](<https://x.com/poteto/status/1446272215746494466>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1449067040459956227 | 2021-10-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 1449067040459956227](<https://x.com/poteto/status/1449067040459956227>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1451209381446569986 | 2021-10-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1451209381446569986](<https://x.com/poteto/status/1451209381446569986>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1453448097074499587 | 2021-10-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1453448097074499587](<https://x.com/poteto/status/1453448097074499587>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1453790399588442119 | 2021-10-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1453790399588442119](<https://x.com/poteto/status/1453790399588442119>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1461185747134918661 | 2021-11-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1461185747134918661](<https://x.com/poteto/status/1461185747134918661>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1461485480546115590 | 2021-11-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1461485480546115590](<https://x.com/poteto/status/1461485480546115590>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1461819208354906113 | 2021-11-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1461819208354906113](<https://x.com/poteto/status/1461819208354906113>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1461819662614814721 | 2021-11-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1461819662614814721](<https://x.com/poteto/status/1461819662614814721>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1461862496386666501 | 2021-11-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1461862496386666501](<https://x.com/poteto/status/1461862496386666501>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1466827188523651080 | 2021-12-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1466827188523651080](<https://x.com/poteto/status/1466827188523651080>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1466890969526247426 | 2021-12-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 1466890969526247426](<https://x.com/poteto/status/1466890969526247426>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1468362464945389573 | 2021-12-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1468362464945389573](<https://x.com/poteto/status/1468362464945389573>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1468634723903750144 | 2021-12-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1468634723903750144](<https://x.com/poteto/status/1468634723903750144>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1468676530440126476 | 2021-12-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1468676530440126476](<https://x.com/poteto/status/1468676530440126476>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1468728071784128514 | 2021-12-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1468728071784128514](<https://x.com/poteto/status/1468728071784128514>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1468962706065477633 | 2021-12-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1468962706065477633](<https://x.com/poteto/status/1468962706065477633>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1469428318848139265 | 2021-12-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1469428318848139265](<https://x.com/poteto/status/1469428318848139265>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1469429920149524481 | 2021-12-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1469429920149524481](<https://x.com/poteto/status/1469429920149524481>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1470468233740308482 | 2021-12-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1470468233740308482](<https://x.com/poteto/status/1470468233740308482>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1471525606315761674 | 2021-12-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1471525606315761674](<https://x.com/poteto/status/1471525606315761674>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1471525608089915393 | 2021-12-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 1471525608089915393](<https://x.com/poteto/status/1471525608089915393>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1471894662004842505 | 2021-12-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1471894662004842505](<https://x.com/poteto/status/1471894662004842505>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1472769216453521409 | 2021-12-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1472769216453521409](<https://x.com/poteto/status/1472769216453521409>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1481863755407495179 | 2022-01-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1481863755407495179](<https://x.com/poteto/status/1481863755407495179>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1483152784287535107 | 2022-01-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1483152784287535107](<https://x.com/poteto/status/1483152784287535107>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1487568975861096456 | 2022-01-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1487568975861096456](<https://x.com/poteto/status/1487568975861096456>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1501263739290480643 | 2022-03-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1501263739290480643](<https://x.com/poteto/status/1501263739290480643>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1527718918231670786 | 2022-05-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1527718918231670786](<https://x.com/poteto/status/1527718918231670786>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1527718920035115009 | 2022-05-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1527718920035115009](<https://x.com/poteto/status/1527718920035115009>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1534586098730557444 | 2022-06-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1534586098730557444](<https://x.com/poteto/status/1534586098730557444>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1537140613350576128 | 2022-06-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区、产品与经验分享 · 1537140613350576128](<https://x.com/poteto/status/1537140613350576128>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1539648238219055105 | 2022-06-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1539648238219055105](<https://x.com/poteto/status/1539648238219055105>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1547313936822927363 | 2022-07-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1547313936822927363](<https://x.com/poteto/status/1547313936822927363>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1547325477618159616 | 2022-07-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1547325477618159616](<https://x.com/poteto/status/1547325477618159616>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1549125696873791488 | 2022-07-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1549125696873791488](<https://x.com/poteto/status/1549125696873791488>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1550546002523828224 | 2022-07-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1550546002523828224](<https://x.com/poteto/status/1550546002523828224>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1560661955341598721 | 2022-08-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1560661955341598721](<https://x.com/poteto/status/1560661955341598721>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1563212732236582912 | 2022-08-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 1563212732236582912](<https://x.com/poteto/status/1563212732236582912>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1563214867636813826 | 2022-08-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 1563214867636813826](<https://x.com/poteto/status/1563214867636813826>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1563585833969778688 | 2022-08-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1563585833969778688](<https://x.com/poteto/status/1563585833969778688>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1563585835739426817 | 2022-08-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1563585835739426817](<https://x.com/poteto/status/1563585835739426817>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1564003969680162816 | 2022-08-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1564003969680162816](<https://x.com/poteto/status/1564003969680162816>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1564006497666928642 | 2022-08-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1564006497666928642](<https://x.com/poteto/status/1564006497666928642>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1564368248719687689 | 2022-08-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1564368248719687689](<https://x.com/poteto/status/1564368248719687689>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1574897277768011776 | 2022-09-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 1574897277768011776](<https://x.com/poteto/status/1574897277768011776>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1579581942831276038 | 2022-10-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1579581942831276038](<https://x.com/poteto/status/1579581942831276038>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1584992387549777921 | 2022-10-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1584992387549777921](<https://x.com/poteto/status/1584992387549777921>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1585709302643232768 | 2022-10-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1585709302643232768](<https://x.com/poteto/status/1585709302643232768>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1588980016507158528 | 2022-11-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1588980016507158528](<https://x.com/poteto/status/1588980016507158528>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1589284165778018304 | 2022-11-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1589284165778018304](<https://x.com/poteto/status/1589284165778018304>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1589772892950368256 | 2022-11-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1589772892950368256](<https://x.com/poteto/status/1589772892950368256>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1589775349889765376 | 2022-11-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1589775349889765376](<https://x.com/poteto/status/1589775349889765376>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1589777620127731713 | 2022-11-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1589777620127731713](<https://x.com/poteto/status/1589777620127731713>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1590033942614507521 | 2022-11-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1590033942614507521](<https://x.com/poteto/status/1590033942614507521>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1590125290462015489 | 2022-11-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1590125290462015489](<https://x.com/poteto/status/1590125290462015489>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1590387935895257088 | 2022-11-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1590387935895257088](<https://x.com/poteto/status/1590387935895257088>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1590502359633137665 | 2022-11-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1590502359633137665](<https://x.com/poteto/status/1590502359633137665>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1593451439766081536 | 2022-11-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1593451439766081536](<https://x.com/poteto/status/1593451439766081536>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1593451441556955136 | 2022-11-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1593451441556955136](<https://x.com/poteto/status/1593451441556955136>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1593700356361527299 | 2022-11-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1593700356361527299](<https://x.com/poteto/status/1593700356361527299>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1603129536421691392 | 2022-12-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1603129536421691392](<https://x.com/poteto/status/1603129536421691392>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1605349313286119424 | 2022-12-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1605349313286119424](<https://x.com/poteto/status/1605349313286119424>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1611434157397217282 | 2023-01-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1611434157397217282](<https://x.com/poteto/status/1611434157397217282>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1611824150796177408 | 2023-01-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1611824150796177408](<https://x.com/poteto/status/1611824150796177408>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1611826112128057347 | 2023-01-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1611826112128057347](<https://x.com/poteto/status/1611826112128057347>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1613195957914460161 | 2023-01-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1613195957914460161](<https://x.com/poteto/status/1613195957914460161>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1613226595908714497 | 2023-01-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1613226595908714497](<https://x.com/poteto/status/1613226595908714497>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1623770786535284737 | 2023-02-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1623770786535284737](<https://x.com/poteto/status/1623770786535284737>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1625255926281256960 | 2023-02-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1625255926281256960](<https://x.com/poteto/status/1625255926281256960>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1625255927615049728 | 2023-02-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1625255927615049728](<https://x.com/poteto/status/1625255927615049728>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1626979603574149121 | 2023-02-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1626979603574149121](<https://x.com/poteto/status/1626979603574149121>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1628767600007159814 | 2023-02-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1628767600007159814](<https://x.com/poteto/status/1628767600007159814>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1628829504918413315 | 2023-02-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1628829504918413315](<https://x.com/poteto/status/1628829504918413315>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1629147681183473665 | 2023-02-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1629147681183473665](<https://x.com/poteto/status/1629147681183473665>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1630238166316904450 | 2023-02-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1630238166316904450](<https://x.com/poteto/status/1630238166316904450>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1631017518784544769 | 2023-03-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1631017518784544769](<https://x.com/poteto/status/1631017518784544769>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1631401117186764803 | 2023-03-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1631401117186764803](<https://x.com/poteto/status/1631401117186764803>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1631783300338425858 | 2023-03-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1631783300338425858](<https://x.com/poteto/status/1631783300338425858>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1631783301995266048 | 2023-03-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1631783301995266048](<https://x.com/poteto/status/1631783301995266048>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1632799296272715778 | 2023-03-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1632799296272715778](<https://x.com/poteto/status/1632799296272715778>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1633547805175193600 | 2023-03-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1633547805175193600](<https://x.com/poteto/status/1633547805175193600>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1634271963584647171 | 2023-03-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1634271963584647171](<https://x.com/poteto/status/1634271963584647171>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1634676683935449088 | 2023-03-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1634676683935449088](<https://x.com/poteto/status/1634676683935449088>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1635413526683713536 | 2023-03-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1635413526683713536](<https://x.com/poteto/status/1635413526683713536>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1636748758619926528 | 2023-03-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1636748758619926528](<https://x.com/poteto/status/1636748758619926528>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1638239245650341894 | 2023-03-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1638239245650341894](<https://x.com/poteto/status/1638239245650341894>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1638245593096024071 | 2023-03-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1638245593096024071](<https://x.com/poteto/status/1638245593096024071>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1638641747134763008 | 2023-03-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1638641747134763008](<https://x.com/poteto/status/1638641747134763008>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1639312608145686546 | 2023-03-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1639312608145686546](<https://x.com/poteto/status/1639312608145686546>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1641476862860840960 | 2023-03-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1641476862860840960](<https://x.com/poteto/status/1641476862860840960>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1648701938848989185 | 2023-04-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1648701938848989185](<https://x.com/poteto/status/1648701938848989185>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1649475655262785536 | 2023-04-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1649475655262785536](<https://x.com/poteto/status/1649475655262785536>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1649475656718098442 | 2023-04-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1649475656718098442](<https://x.com/poteto/status/1649475656718098442>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1650277957464719360 | 2023-04-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1650277957464719360](<https://x.com/poteto/status/1650277957464719360>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1650282103328628736 | 2023-04-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1650282103328628736](<https://x.com/poteto/status/1650282103328628736>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1665804831653593099 | 2023-06-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1665804831653593099](<https://x.com/poteto/status/1665804831653593099>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1665807681112686593 | 2023-06-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1665807681112686593](<https://x.com/poteto/status/1665807681112686593>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1673709488329695232 | 2023-06-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1673709488329695232](<https://x.com/poteto/status/1673709488329695232>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1677006079194980381 | 2023-07-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1677006079194980381](<https://x.com/poteto/status/1677006079194980381>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1682050063747391489 | 2023-07-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区、产品与经验分享 · 1682050063747391489](<https://x.com/poteto/status/1682050063747391489>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1682050065907478531 | 2023-07-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 1682050065907478531](<https://x.com/poteto/status/1682050065907478531>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1682056909568847873 | 2023-07-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1682056909568847873](<https://x.com/poteto/status/1682056909568847873>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1686075782802653208 | 2023-07-31 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1686075782802653208](<https://x.com/poteto/status/1686075782802653208>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1708936134863045049 | 2023-10-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1708936134863045049](<https://x.com/poteto/status/1708936134863045049>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1715290244193345852 | 2023-10-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1715290244193345852](<https://x.com/poteto/status/1715290244193345852>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1715358126667657416 | 2023-10-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1715358126667657416](<https://x.com/poteto/status/1715358126667657416>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1717926051328758122 | 2023-10-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1717926051328758122](<https://x.com/poteto/status/1717926051328758122>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1758592680873832450 | 2024-02-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1758592680873832450](<https://x.com/poteto/status/1758592680873832450>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1760730223228932301 | 2024-02-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1760730223228932301](<https://x.com/poteto/status/1760730223228932301>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1765890916080910589 | 2024-03-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1765890916080910589](<https://x.com/poteto/status/1765890916080910589>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1770883873125154989 | 2024-03-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1770883873125154989](<https://x.com/poteto/status/1770883873125154989>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1770883875247440163 | 2024-03-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1770883875247440163](<https://x.com/poteto/status/1770883875247440163>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1774883066391007595 | 2024-04-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1774883066391007595](<https://x.com/poteto/status/1774883066391007595>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1775611231543398697 | 2024-04-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1775611231543398697](<https://x.com/poteto/status/1775611231543398697>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1775957335157985523 | 2024-04-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1775957335157985523](<https://x.com/poteto/status/1775957335157985523>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1777750759389458567 | 2024-04-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1777750759389458567](<https://x.com/poteto/status/1777750759389458567>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1780184713078177975 | 2024-04-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1780184713078177975](<https://x.com/poteto/status/1780184713078177975>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1782521464878432294 | 2024-04-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1782521464878432294](<https://x.com/poteto/status/1782521464878432294>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1782782783485542901 | 2024-04-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1782782783485542901](<https://x.com/poteto/status/1782782783485542901>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1782782785351991725 | 2024-04-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1782782785351991725](<https://x.com/poteto/status/1782782785351991725>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1783708978574242241 | 2024-04-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1783708978574242241](<https://x.com/poteto/status/1783708978574242241>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1783708979547242728 | 2024-04-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1783708979547242728](<https://x.com/poteto/status/1783708979547242728>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1783713677943656819 | 2024-04-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1783713677943656819](<https://x.com/poteto/status/1783713677943656819>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1783722261922406808 | 2024-04-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 1783722261922406808](<https://x.com/poteto/status/1783722261922406808>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1783851217770168809 | 2024-04-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1783851217770168809](<https://x.com/poteto/status/1783851217770168809>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1783987949345833259 | 2024-04-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1783987949345833259](<https://x.com/poteto/status/1783987949345833259>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1783990986667933789 | 2024-04-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1783990986667933789](<https://x.com/poteto/status/1783990986667933789>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1784001043837149438 | 2024-04-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1784001043837149438](<https://x.com/poteto/status/1784001043837149438>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1784280736947683466 | 2024-04-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1784280736947683466](<https://x.com/poteto/status/1784280736947683466>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1784280739145543996 | 2024-04-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1784280739145543996](<https://x.com/poteto/status/1784280739145543996>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1784301386248654883 | 2024-04-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1784301386248654883](<https://x.com/poteto/status/1784301386248654883>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1785082556053893478 | 2024-04-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1785082556053893478](<https://x.com/poteto/status/1785082556053893478>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1785304020757721280 | 2024-04-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1785304020757721280](<https://x.com/poteto/status/1785304020757721280>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1785381936275316742 | 2024-04-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1785381936275316742](<https://x.com/poteto/status/1785381936275316742>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1785854155984109958 | 2024-05-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1785854155984109958](<https://x.com/poteto/status/1785854155984109958>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1785854975534309617 | 2024-05-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1785854975534309617](<https://x.com/poteto/status/1785854975534309617>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1785864511389372545 | 2024-05-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1785864511389372545](<https://x.com/poteto/status/1785864511389372545>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1786024268112822566 | 2024-05-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1786024268112822566](<https://x.com/poteto/status/1786024268112822566>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1786126020443062537 | 2024-05-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1786126020443062537](<https://x.com/poteto/status/1786126020443062537>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1788703436961157429 | 2024-05-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1788703436961157429](<https://x.com/poteto/status/1788703436961157429>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1788995437367898247 | 2024-05-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1788995437367898247](<https://x.com/poteto/status/1788995437367898247>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1789162917482447105 | 2024-05-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1789162917482447105](<https://x.com/poteto/status/1789162917482447105>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1789360860315455947 | 2024-05-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1789360860315455947](<https://x.com/poteto/status/1789360860315455947>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1790398754698207555 | 2024-05-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1790398754698207555](<https://x.com/poteto/status/1790398754698207555>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1790774492941431263 | 2024-05-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1790774492941431263](<https://x.com/poteto/status/1790774492941431263>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1790794028776309106 | 2024-05-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1790794028776309106](<https://x.com/poteto/status/1790794028776309106>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1790797603204120901 | 2024-05-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1790797603204120901](<https://x.com/poteto/status/1790797603204120901>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1790801071620927602 | 2024-05-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1790801071620927602](<https://x.com/poteto/status/1790801071620927602>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1790809982730125401 | 2024-05-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1790809982730125401](<https://x.com/poteto/status/1790809982730125401>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1790814367421776122 | 2024-05-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1790814367421776122](<https://x.com/poteto/status/1790814367421776122>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1790847633549844582 | 2024-05-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1790847633549844582](<https://x.com/poteto/status/1790847633549844582>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1790858455806562472 | 2024-05-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1790858455806562472](<https://x.com/poteto/status/1790858455806562472>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1790906754882310543 | 2024-05-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1790906754882310543](<https://x.com/poteto/status/1790906754882310543>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1790907340935622674 | 2024-05-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1790907340935622674](<https://x.com/poteto/status/1790907340935622674>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1791117904462901702 | 2024-05-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1791117904462901702](<https://x.com/poteto/status/1791117904462901702>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1791117906560086034 | 2024-05-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1791117906560086034](<https://x.com/poteto/status/1791117906560086034>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1791157839744147712 | 2024-05-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1791157839744147712](<https://x.com/poteto/status/1791157839744147712>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1791160816366235660 | 2024-05-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1791160816366235660](<https://x.com/poteto/status/1791160816366235660>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1791183900791931285 | 2024-05-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1791183900791931285](<https://x.com/poteto/status/1791183900791931285>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1791184779926437998 | 2024-05-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1791184779926437998](<https://x.com/poteto/status/1791184779926437998>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1791187579053932694 | 2024-05-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1791187579053932694](<https://x.com/poteto/status/1791187579053932694>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1791188042574856407 | 2024-05-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1791188042574856407](<https://x.com/poteto/status/1791188042574856407>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1791301751842410619 | 2024-05-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1791301751842410619](<https://x.com/poteto/status/1791301751842410619>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1791502648639897816 | 2024-05-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1791502648639897816](<https://x.com/poteto/status/1791502648639897816>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1791528818492272723 | 2024-05-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1791528818492272723](<https://x.com/poteto/status/1791528818492272723>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1791679805428998527 | 2024-05-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1791679805428998527](<https://x.com/poteto/status/1791679805428998527>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1791679807043862738 | 2024-05-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1791679807043862738](<https://x.com/poteto/status/1791679807043862738>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1791680691685523595 | 2024-05-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1791680691685523595](<https://x.com/poteto/status/1791680691685523595>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1792013658198884584 | 2024-05-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1792013658198884584](<https://x.com/poteto/status/1792013658198884584>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1792261456311775697 | 2024-05-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1792261456311775697](<https://x.com/poteto/status/1792261456311775697>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1792271028111987166 | 2024-05-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 1792271028111987166](<https://x.com/poteto/status/1792271028111987166>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1792275540692394055 | 2024-05-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1792275540692394055](<https://x.com/poteto/status/1792275540692394055>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1792550501386506612 | 2024-05-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1792550501386506612](<https://x.com/poteto/status/1792550501386506612>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1792550503047369128 | 2024-05-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1792550503047369128](<https://x.com/poteto/status/1792550503047369128>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1792550504641310793 | 2024-05-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1792550504641310793](<https://x.com/poteto/status/1792550504641310793>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1792620805727174832 | 2024-05-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1792620805727174832](<https://x.com/poteto/status/1792620805727174832>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1792677093832266180 | 2024-05-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1792677093832266180](<https://x.com/poteto/status/1792677093832266180>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1792727825780486295 | 2024-05-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1792727825780486295](<https://x.com/poteto/status/1792727825780486295>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1792924769597170068 | 2024-05-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 1792924769597170068](<https://x.com/poteto/status/1792924769597170068>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1792924771761402322 | 2024-05-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 1792924771761402322](<https://x.com/poteto/status/1792924771761402322>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1793011071353000226 | 2024-05-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1793011071353000226](<https://x.com/poteto/status/1793011071353000226>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1793011073609584742 | 2024-05-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1793011073609584742](<https://x.com/poteto/status/1793011073609584742>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1793242905496224052 | 2024-05-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1793242905496224052](<https://x.com/poteto/status/1793242905496224052>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1793261158574457196 | 2024-05-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1793261158574457196](<https://x.com/poteto/status/1793261158574457196>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1793276770973548675 | 2024-05-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 1793276770973548675](<https://x.com/poteto/status/1793276770973548675>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1793284067791716644 | 2024-05-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1793284067791716644](<https://x.com/poteto/status/1793284067791716644>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1793332971274965106 | 2024-05-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1793332971274965106](<https://x.com/poteto/status/1793332971274965106>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1793800987876196529 | 2024-05-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1793800987876196529](<https://x.com/poteto/status/1793800987876196529>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1794980616406282491 | 2024-05-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1794980616406282491](<https://x.com/poteto/status/1794980616406282491>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1794980620210147404 | 2024-05-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1794980620210147404](<https://x.com/poteto/status/1794980620210147404>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1796405393104740706 | 2024-05-31 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1796405393104740706](<https://x.com/poteto/status/1796405393104740706>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1796540222819455341 | 2024-05-31 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1796540222819455341](<https://x.com/poteto/status/1796540222819455341>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1796676316621861173 | 2024-05-31 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1796676316621861173](<https://x.com/poteto/status/1796676316621861173>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1796800578380857703 | 2024-06-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1796800578380857703](<https://x.com/poteto/status/1796800578380857703>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1797251558104617169 | 2024-06-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1797251558104617169](<https://x.com/poteto/status/1797251558104617169>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1797695825369518391 | 2024-06-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1797695825369518391](<https://x.com/poteto/status/1797695825369518391>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1797736939472191613 | 2024-06-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1797736939472191613](<https://x.com/poteto/status/1797736939472191613>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1798104832689275038 | 2024-06-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1798104832689275038](<https://x.com/poteto/status/1798104832689275038>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1798476029687963883 | 2024-06-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1798476029687963883](<https://x.com/poteto/status/1798476029687963883>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1798476031466332166 | 2024-06-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1798476031466332166](<https://x.com/poteto/status/1798476031466332166>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1798487995953086972 | 2024-06-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1798487995953086972](<https://x.com/poteto/status/1798487995953086972>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1798489523350905300 | 2024-06-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1798489523350905300](<https://x.com/poteto/status/1798489523350905300>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1798718254502101387 | 2024-06-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1798718254502101387](<https://x.com/poteto/status/1798718254502101387>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1798729515377795566 | 2024-06-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1798729515377795566](<https://x.com/poteto/status/1798729515377795566>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1798729517122695511 | 2024-06-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1798729517122695511](<https://x.com/poteto/status/1798729517122695511>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1798731753093476641 | 2024-06-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1798731753093476641](<https://x.com/poteto/status/1798731753093476641>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1798757687645393376 | 2024-06-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1798757687645393376](<https://x.com/poteto/status/1798757687645393376>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1799231893625356606 | 2024-06-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1799231893625356606](<https://x.com/poteto/status/1799231893625356606>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1799235712514154650 | 2024-06-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1799235712514154650](<https://x.com/poteto/status/1799235712514154650>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1799416060090745201 | 2024-06-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1799416060090745201](<https://x.com/poteto/status/1799416060090745201>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1799500390133567989 | 2024-06-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1799500390133567989](<https://x.com/poteto/status/1799500390133567989>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1799527713952166383 | 2024-06-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1799527713952166383](<https://x.com/poteto/status/1799527713952166383>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1799527907510911441 | 2024-06-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1799527907510911441](<https://x.com/poteto/status/1799527907510911441>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1799580685956448679 | 2024-06-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1799580685956448679](<https://x.com/poteto/status/1799580685956448679>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1799580804500062627 | 2024-06-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1799580804500062627](<https://x.com/poteto/status/1799580804500062627>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1799783891894702442 | 2024-06-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1799783891894702442](<https://x.com/poteto/status/1799783891894702442>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1799799588116943116 | 2024-06-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1799799588116943116](<https://x.com/poteto/status/1799799588116943116>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1800205004806250703 | 2024-06-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1800205004806250703](<https://x.com/poteto/status/1800205004806250703>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1800249338486210849 | 2024-06-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1800249338486210849](<https://x.com/poteto/status/1800249338486210849>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1800566529823748603 | 2024-06-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1800566529823748603](<https://x.com/poteto/status/1800566529823748603>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1800569971883553273 | 2024-06-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1800569971883553273](<https://x.com/poteto/status/1800569971883553273>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1800579630392590670 | 2024-06-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1800579630392590670](<https://x.com/poteto/status/1800579630392590670>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1800600933149069668 | 2024-06-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1800600933149069668](<https://x.com/poteto/status/1800600933149069668>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1800616742584201495 | 2024-06-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1800616742584201495](<https://x.com/poteto/status/1800616742584201495>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1800676393451425818 | 2024-06-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1800676393451425818](<https://x.com/poteto/status/1800676393451425818>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1800698637980254305 | 2024-06-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1800698637980254305](<https://x.com/poteto/status/1800698637980254305>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1800701312595886295 | 2024-06-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1800701312595886295](<https://x.com/poteto/status/1800701312595886295>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1802387848991023513 | 2024-06-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1802387848991023513](<https://x.com/poteto/status/1802387848991023513>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1802387850370929023 | 2024-06-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1802387850370929023](<https://x.com/poteto/status/1802387850370929023>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1802391316967399458 | 2024-06-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1802391316967399458](<https://x.com/poteto/status/1802391316967399458>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1802392397709476314 | 2024-06-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1802392397709476314](<https://x.com/poteto/status/1802392397709476314>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1802751110219804777 | 2024-06-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1802751110219804777](<https://x.com/poteto/status/1802751110219804777>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1802751111763472450 | 2024-06-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1802751111763472450](<https://x.com/poteto/status/1802751111763472450>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1802843758914163184 | 2024-06-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1802843758914163184](<https://x.com/poteto/status/1802843758914163184>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1802853168176316737 | 2024-06-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1802853168176316737](<https://x.com/poteto/status/1802853168176316737>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1802853169178739060 | 2024-06-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1802853169178739060](<https://x.com/poteto/status/1802853169178739060>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1802865451329871912 | 2024-06-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1802865451329871912](<https://x.com/poteto/status/1802865451329871912>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1803224393411092935 | 2024-06-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1803224393411092935](<https://x.com/poteto/status/1803224393411092935>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1803232121034592513 | 2024-06-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1803232121034592513](<https://x.com/poteto/status/1803232121034592513>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1804963612345176556 | 2024-06-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1804963612345176556](<https://x.com/poteto/status/1804963612345176556>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1804974323566035173 | 2024-06-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1804974323566035173](<https://x.com/poteto/status/1804974323566035173>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1804974929143566402 | 2024-06-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1804974929143566402](<https://x.com/poteto/status/1804974929143566402>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1804998230780129541 | 2024-06-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1804998230780129541](<https://x.com/poteto/status/1804998230780129541>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1805271042400645278 | 2024-06-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 1805271042400645278](<https://x.com/poteto/status/1805271042400645278>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1805606252476559612 | 2024-06-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 1805606252476559612](<https://x.com/poteto/status/1805606252476559612>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1805682051531628801 | 2024-06-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1805682051531628801](<https://x.com/poteto/status/1805682051531628801>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1805735700425515280 | 2024-06-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1805735700425515280](<https://x.com/poteto/status/1805735700425515280>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1805781987145232497 | 2024-06-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1805781987145232497](<https://x.com/poteto/status/1805781987145232497>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1805781988428960124 | 2024-06-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1805781988428960124](<https://x.com/poteto/status/1805781988428960124>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1806031427642822778 | 2024-06-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1806031427642822778](<https://x.com/poteto/status/1806031427642822778>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1806087169968054420 | 2024-06-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1806087169968054420](<https://x.com/poteto/status/1806087169968054420>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1806347512699080741 | 2024-06-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1806347512699080741](<https://x.com/poteto/status/1806347512699080741>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1806347514511303060 | 2024-06-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1806347514511303060](<https://x.com/poteto/status/1806347514511303060>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1806503635301339609 | 2024-06-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1806503635301339609](<https://x.com/poteto/status/1806503635301339609>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1806504092103323723 | 2024-06-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1806504092103323723](<https://x.com/poteto/status/1806504092103323723>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1806532764834922999 | 2024-06-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1806532764834922999](<https://x.com/poteto/status/1806532764834922999>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1806672273681629440 | 2024-06-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1806672273681629440](<https://x.com/poteto/status/1806672273681629440>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1806745906521272779 | 2024-06-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1806745906521272779](<https://x.com/poteto/status/1806745906521272779>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1806992450395001075 | 2024-06-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1806992450395001075](<https://x.com/poteto/status/1806992450395001075>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1807933597447553435 | 2024-07-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1807933597447553435](<https://x.com/poteto/status/1807933597447553435>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1808297602427113699 | 2024-07-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1808297602427113699](<https://x.com/poteto/status/1808297602427113699>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1812895384865296601 | 2024-07-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1812895384865296601](<https://x.com/poteto/status/1812895384865296601>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1813981989395186014 | 2024-07-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1813981989395186014](<https://x.com/poteto/status/1813981989395186014>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1813998937482883260 | 2024-07-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1813998937482883260](<https://x.com/poteto/status/1813998937482883260>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1814020475808604355 | 2024-07-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1814020475808604355](<https://x.com/poteto/status/1814020475808604355>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1815780075196793127 | 2024-07-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 1815780075196793127](<https://x.com/poteto/status/1815780075196793127>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1816187296498212877 | 2024-07-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1816187296498212877](<https://x.com/poteto/status/1816187296498212877>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1816502108847301060 | 2024-07-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1816502108847301060](<https://x.com/poteto/status/1816502108847301060>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1818424658997231663 | 2024-07-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1818424658997231663](<https://x.com/poteto/status/1818424658997231663>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1818704088982601732 | 2024-07-31 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1818704088982601732](<https://x.com/poteto/status/1818704088982601732>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1819057100439671110 | 2024-08-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1819057100439671110](<https://x.com/poteto/status/1819057100439671110>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1820933534480990502 | 2024-08-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1820933534480990502](<https://x.com/poteto/status/1820933534480990502>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1820933941999587655 | 2024-08-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1820933941999587655](<https://x.com/poteto/status/1820933941999587655>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1821591650923376909 | 2024-08-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1821591650923376909](<https://x.com/poteto/status/1821591650923376909>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1824263238252478939 | 2024-08-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1824263238252478939](<https://x.com/poteto/status/1824263238252478939>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1844078770904498305 | 2024-10-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1844078770904498305](<https://x.com/poteto/status/1844078770904498305>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1844422986574799037 | 2024-10-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1844422986574799037](<https://x.com/poteto/status/1844422986574799037>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1844423048000401522 | 2024-10-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1844423048000401522](<https://x.com/poteto/status/1844423048000401522>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1848434298862637478 | 2024-10-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1848434298862637478](<https://x.com/poteto/status/1848434298862637478>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1848475867716194675 | 2024-10-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1848475867716194675](<https://x.com/poteto/status/1848475867716194675>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1848489588056318425 | 2024-10-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1848489588056318425](<https://x.com/poteto/status/1848489588056318425>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1850997953244381562 | 2024-10-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1850997953244381562](<https://x.com/poteto/status/1850997953244381562>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1852006842802590152 | 2024-10-31 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1852006842802590152](<https://x.com/poteto/status/1852006842802590152>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1852018060900671968 | 2024-10-31 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1852018060900671968](<https://x.com/poteto/status/1852018060900671968>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1852018439864336823 | 2024-10-31 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 1852018439864336823](<https://x.com/poteto/status/1852018439864336823>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1853904950201663924 | 2024-11-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1853904950201663924](<https://x.com/poteto/status/1853904950201663924>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1854934811523088792 | 2024-11-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1854934811523088792](<https://x.com/poteto/status/1854934811523088792>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1891234003610472804 | 2025-02-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1891234003610472804](<https://x.com/poteto/status/1891234003610472804>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1891234005057483019 | 2025-02-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1891234005057483019](<https://x.com/poteto/status/1891234005057483019>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1891911200830636282 | 2025-02-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1891911200830636282](<https://x.com/poteto/status/1891911200830636282>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1892282053221056662 | 2025-02-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1892282053221056662](<https://x.com/poteto/status/1892282053221056662>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1893010547383099590 | 2025-02-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1893010547383099590](<https://x.com/poteto/status/1893010547383099590>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1893011138406703112 | 2025-02-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1893011138406703112](<https://x.com/poteto/status/1893011138406703112>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1895218930224112127 | 2025-02-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1895218930224112127](<https://x.com/poteto/status/1895218930224112127>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1895218985618346308 | 2025-02-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1895218985618346308](<https://x.com/poteto/status/1895218985618346308>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1896667599062315119 | 2025-03-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1896667599062315119](<https://x.com/poteto/status/1896667599062315119>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1896679365876105620 | 2025-03-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1896679365876105620](<https://x.com/poteto/status/1896679365876105620>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1896962488970903615 | 2025-03-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1896962488970903615](<https://x.com/poteto/status/1896962488970903615>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1898097033807901133 | 2025-03-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1898097033807901133](<https://x.com/poteto/status/1898097033807901133>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1899250418397360501 | 2025-03-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1899250418397360501](<https://x.com/poteto/status/1899250418397360501>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1909645374723072489 | 2025-04-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1909645374723072489](<https://x.com/poteto/status/1909645374723072489>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1911857670895599916 | 2025-04-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1911857670895599916](<https://x.com/poteto/status/1911857670895599916>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1912199700725235733 | 2025-04-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1912199700725235733](<https://x.com/poteto/status/1912199700725235733>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1912203852717199574 | 2025-04-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1912203852717199574](<https://x.com/poteto/status/1912203852717199574>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1912206045277220870 | 2025-04-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1912206045277220870](<https://x.com/poteto/status/1912206045277220870>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1914785297424114069 | 2025-04-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1914785297424114069](<https://x.com/poteto/status/1914785297424114069>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1914787150740250771 | 2025-04-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1914787150740250771](<https://x.com/poteto/status/1914787150740250771>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1914790196811268591 | 2025-04-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1914790196811268591](<https://x.com/poteto/status/1914790196811268591>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1914790750195257393 | 2025-04-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 1914790750195257393](<https://x.com/poteto/status/1914790750195257393>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1915084710713176441 | 2025-04-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1915084710713176441](<https://x.com/poteto/status/1915084710713176441>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1915092337581003120 | 2025-04-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1915092337581003120](<https://x.com/poteto/status/1915092337581003120>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1915564716975698404 | 2025-04-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1915564716975698404](<https://x.com/poteto/status/1915564716975698404>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1915934056698581027 | 2025-04-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1915934056698581027](<https://x.com/poteto/status/1915934056698581027>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1917220482987815349 | 2025-04-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1917220482987815349](<https://x.com/poteto/status/1917220482987815349>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1917223144605069316 | 2025-04-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1917223144605069316](<https://x.com/poteto/status/1917223144605069316>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1918401550570967211 | 2025-05-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1918401550570967211](<https://x.com/poteto/status/1918401550570967211>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1933584220204544440 | 2025-06-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 1933584220204544440](<https://x.com/poteto/status/1933584220204544440>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1945554155055034748 | 2025-07-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1945554155055034748](<https://x.com/poteto/status/1945554155055034748>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1947339454940590558 | 2025-07-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1947339454940590558](<https://x.com/poteto/status/1947339454940590558>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1947339457180336607 | 2025-07-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1947339457180336607](<https://x.com/poteto/status/1947339457180336607>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1948801039173648441 | 2025-07-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1948801039173648441](<https://x.com/poteto/status/1948801039173648441>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1949894508918845698 | 2025-07-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 1949894508918845698](<https://x.com/poteto/status/1949894508918845698>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1961530115638399286 | 2025-08-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1961530115638399286](<https://x.com/poteto/status/1961530115638399286>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1972739978615812574 | 2025-09-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1972739978615812574](<https://x.com/poteto/status/1972739978615812574>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1973556838764519642 | 2025-10-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1973556838764519642](<https://x.com/poteto/status/1973556838764519642>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1974194931775480185 | 2025-10-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1974194931775480185](<https://x.com/poteto/status/1974194931775480185>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1975591934711505375 | 2025-10-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1975591934711505375](<https://x.com/poteto/status/1975591934711505375>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1982279570012127484 | 2025-10-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1982279570012127484](<https://x.com/poteto/status/1982279570012127484>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1982648343374553547 | 2025-10-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1982648343374553547](<https://x.com/poteto/status/1982648343374553547>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1982847133066895533 | 2025-10-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1982847133066895533](<https://x.com/poteto/status/1982847133066895533>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1982847134757179408 | 2025-10-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1982847134757179408](<https://x.com/poteto/status/1982847134757179408>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1982951164372025645 | 2025-10-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1982951164372025645](<https://x.com/poteto/status/1982951164372025645>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1982996685178712303 | 2025-10-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1982996685178712303](<https://x.com/poteto/status/1982996685178712303>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1983184952389972122 | 2025-10-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1983184952389972122](<https://x.com/poteto/status/1983184952389972122>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1983185673315332365 | 2025-10-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1983185673315332365](<https://x.com/poteto/status/1983185673315332365>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1983189593198576060 | 2025-10-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1983189593198576060](<https://x.com/poteto/status/1983189593198576060>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1983192435162575169 | 2025-10-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1983192435162575169](<https://x.com/poteto/status/1983192435162575169>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1983231403417366807 | 2025-10-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1983231403417366807](<https://x.com/poteto/status/1983231403417366807>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1983287834590269690 | 2025-10-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1983287834590269690](<https://x.com/poteto/status/1983287834590269690>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1983297806577095103 | 2025-10-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 1983297806577095103](<https://x.com/poteto/status/1983297806577095103>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1983297809626575359 | 2025-10-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1983297809626575359](<https://x.com/poteto/status/1983297809626575359>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1983319359025209363 | 2025-10-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 1983319359025209363](<https://x.com/poteto/status/1983319359025209363>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL1983365921264833015 | 2025-10-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 1983365921264833015](<https://x.com/poteto/status/1983365921264833015>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2014378059672248791 | 2026-01-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2014378059672248791](<https://x.com/poteto/status/2014378059672248791>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2014798437099962618 | 2026-01-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2014798437099962618](<https://x.com/poteto/status/2014798437099962618>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2014798443924140393 | 2026-01-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2014798443924140393](<https://x.com/poteto/status/2014798443924140393>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2018399287982633126 | 2026-02-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2018399287982633126](<https://x.com/poteto/status/2018399287982633126>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2021420138474672287 | 2026-02-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2021420138474672287](<https://x.com/poteto/status/2021420138474672287>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2025648915480285624 | 2026-02-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2025648915480285624](<https://x.com/poteto/status/2025648915480285624>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2025676237721735204 | 2026-02-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2025676237721735204](<https://x.com/poteto/status/2025676237721735204>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2025802287910990052 | 2026-02-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2025802287910990052](<https://x.com/poteto/status/2025802287910990052>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2026560557365735520 | 2026-02-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2026560557365735520](<https://x.com/poteto/status/2026560557365735520>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2026564746565267829 | 2026-02-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2026564746565267829](<https://x.com/poteto/status/2026564746565267829>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2026690773568434426 | 2026-02-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2026690773568434426](<https://x.com/poteto/status/2026690773568434426>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2027090063541354857 | 2026-02-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2027090063541354857](<https://x.com/poteto/status/2027090063541354857>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2027123879924428930 | 2026-02-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2027123879924428930](<https://x.com/poteto/status/2027123879924428930>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2027132420265517293 | 2026-02-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2027132420265517293](<https://x.com/poteto/status/2027132420265517293>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2027170454105182586 | 2026-02-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2027170454105182586](<https://x.com/poteto/status/2027170454105182586>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2027278691852783715 | 2026-02-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2027278691852783715](<https://x.com/poteto/status/2027278691852783715>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2027472275453448679 | 2026-02-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2027472275453448679](<https://x.com/poteto/status/2027472275453448679>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2027534393095737517 | 2026-02-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2027534393095737517](<https://x.com/poteto/status/2027534393095737517>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2027824009262600227 | 2026-02-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2027824009262600227](<https://x.com/poteto/status/2027824009262600227>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2027829767287017961 | 2026-02-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2027829767287017961](<https://x.com/poteto/status/2027829767287017961>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2028609354010955977 | 2026-03-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2028609354010955977](<https://x.com/poteto/status/2028609354010955977>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2028944652800540775 | 2026-03-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2028944652800540775](<https://x.com/poteto/status/2028944652800540775>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2028947604252553650 | 2026-03-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2028947604252553650](<https://x.com/poteto/status/2028947604252553650>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2028961909312241733 | 2026-03-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2028961909312241733](<https://x.com/poteto/status/2028961909312241733>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2029045411084996828 | 2026-03-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2029045411084996828](<https://x.com/poteto/status/2029045411084996828>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2030105184794448237 | 2026-03-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2030105184794448237](<https://x.com/poteto/status/2030105184794448237>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2032709476227379514 | 2026-03-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2032709476227379514](<https://x.com/poteto/status/2032709476227379514>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2034024625014022211 | 2026-03-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2034024625014022211](<https://x.com/poteto/status/2034024625014022211>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2036545859312296291 | 2026-03-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2036545859312296291](<https://x.com/poteto/status/2036545859312296291>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2039771085726728577 | 2026-04-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2039771085726728577](<https://x.com/poteto/status/2039771085726728577>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2040165530779492800 | 2026-04-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2040165530779492800](<https://x.com/poteto/status/2040165530779492800>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2041583242495848497 | 2026-04-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2041583242495848497](<https://x.com/poteto/status/2041583242495848497>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2043031043192619263 | 2026-04-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2043031043192619263](<https://x.com/poteto/status/2043031043192619263>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2043800036065317053 | 2026-04-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2043800036065317053](<https://x.com/poteto/status/2043800036065317053>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2043915295295975612 | 2026-04-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2043915295295975612](<https://x.com/poteto/status/2043915295295975612>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2043938470071284158 | 2026-04-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2043938470071284158](<https://x.com/poteto/status/2043938470071284158>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2044098591581712521 | 2026-04-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2044098591581712521](<https://x.com/poteto/status/2044098591581712521>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2044177542077395127 | 2026-04-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法、产品与经验分享 · 2044177542077395127](<https://x.com/poteto/status/2044177542077395127>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2044178451230536190 | 2026-04-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2044178451230536190](<https://x.com/poteto/status/2044178451230536190>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2044490739795829073 | 2026-04-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2044490739795829073](<https://x.com/poteto/status/2044490739795829073>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2044541619010179156 | 2026-04-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2044541619010179156](<https://x.com/poteto/status/2044541619010179156>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2044572688807850322 | 2026-04-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2044572688807850322](<https://x.com/poteto/status/2044572688807850322>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2044634052259680609 | 2026-04-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2044634052259680609](<https://x.com/poteto/status/2044634052259680609>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2044884880308502778 | 2026-04-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2044884880308502778](<https://x.com/poteto/status/2044884880308502778>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2045230254063808984 | 2026-04-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2045230254063808984](<https://x.com/poteto/status/2045230254063808984>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2045986791996674312 | 2026-04-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2045986791996674312](<https://x.com/poteto/status/2045986791996674312>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2046326217427870089 | 2026-04-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2046326217427870089](<https://x.com/poteto/status/2046326217427870089>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2046658329276199144 | 2026-04-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2046658329276199144](<https://x.com/poteto/status/2046658329276199144>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2047014169279635741 | 2026-04-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2047014169279635741](<https://x.com/poteto/status/2047014169279635741>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2048089630097252607 | 2026-04-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2048089630097252607](<https://x.com/poteto/status/2048089630097252607>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2048482311625445884 | 2026-04-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2048482311625445884](<https://x.com/poteto/status/2048482311625445884>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2048482577494012072 | 2026-04-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2048482577494012072](<https://x.com/poteto/status/2048482577494012072>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2049279308410307063 | 2026-04-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2049279308410307063](<https://x.com/poteto/status/2049279308410307063>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2049314798819758111 | 2026-04-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2049314798819758111](<https://x.com/poteto/status/2049314798819758111>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2050262260074057780 | 2026-05-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2050262260074057780](<https://x.com/poteto/status/2050262260074057780>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2050646673949704360 | 2026-05-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2050646673949704360](<https://x.com/poteto/status/2050646673949704360>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2051706312116056471 | 2026-05-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2051706312116056471](<https://x.com/poteto/status/2051706312116056471>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2052232144962080803 | 2026-05-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2052232144962080803](<https://x.com/poteto/status/2052232144962080803>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2052491267989504022 | 2026-05-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 2052491267989504022](<https://x.com/poteto/status/2052491267989504022>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2053013551028306414 | 2026-05-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2053013551028306414](<https://x.com/poteto/status/2053013551028306414>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2053014137190613132 | 2026-05-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2053014137190613132](<https://x.com/poteto/status/2053014137190613132>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2053939931031220583 | 2026-05-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2053939931031220583](<https://x.com/poteto/status/2053939931031220583>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2054479603465625904 | 2026-05-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2054479603465625904](<https://x.com/poteto/status/2054479603465625904>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2054651284956107200 | 2026-05-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 2054651284956107200](<https://x.com/poteto/status/2054651284956107200>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2055726561769447616 | 2026-05-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2055726561769447616](<https://x.com/poteto/status/2055726561769447616>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2055735281933041812 | 2026-05-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2055735281933041812](<https://x.com/poteto/status/2055735281933041812>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2056124210192486847 | 2026-05-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2056124210192486847](<https://x.com/poteto/status/2056124210192486847>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2056422775334850783 | 2026-05-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2056422775334850783](<https://x.com/poteto/status/2056422775334850783>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2057212610400129417 | 2026-05-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 2057212610400129417](<https://x.com/poteto/status/2057212610400129417>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2057279704072405342 | 2026-05-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2057279704072405342](<https://x.com/poteto/status/2057279704072405342>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2058266985642041707 | 2026-05-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2058266985642041707](<https://x.com/poteto/status/2058266985642041707>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2058303459741581761 | 2026-05-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [pstack 与配套技能 · 2058303459741581761](<https://x.com/poteto/status/2058303459741581761>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2058632421596426325 | 2026-05-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2058632421596426325](<https://x.com/poteto/status/2058632421596426325>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2058980052835176880 | 2026-05-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2058980052835176880](<https://x.com/poteto/status/2058980052835176880>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2059870339749057010 | 2026-05-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [pstack 与配套技能 · 2059870339749057010](<https://x.com/poteto/status/2059870339749057010>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2060048480945775061 | 2026-05-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [pstack 与配套技能、agent 工作方法 · 2060048480945775061](<https://x.com/poteto/status/2060048480945775061>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2060555753782653417 | 2026-05-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2060555753782653417](<https://x.com/poteto/status/2060555753782653417>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2061637115444936915 | 2026-06-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2061637115444936915](<https://x.com/poteto/status/2061637115444936915>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2062586177333694521 | 2026-06-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2062586177333694521](<https://x.com/poteto/status/2062586177333694521>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2063032397118279957 | 2026-06-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [pstack 与配套技能 · 2063032397118279957](<https://x.com/poteto/status/2063032397118279957>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2063719362666827780 | 2026-06-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2063719362666827780](<https://x.com/poteto/status/2063719362666827780>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2063800625167823341 | 2026-06-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2063800625167823341](<https://x.com/poteto/status/2063800625167823341>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2064470622462513313 | 2026-06-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、开发技术与社区 · 2064470622462513313](<https://x.com/poteto/status/2064470622462513313>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2064772618373521706 | 2026-06-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [pstack 与配套技能 · 2064772618373521706](<https://x.com/poteto/status/2064772618373521706>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2064959430844985829 | 2026-06-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2064959430844985829](<https://x.com/poteto/status/2064959430844985829>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2064959432875024685 | 2026-06-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2064959432875024685](<https://x.com/poteto/status/2064959432875024685>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2065220118230245742 | 2026-06-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2065220118230245742](<https://x.com/poteto/status/2065220118230245742>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2065904799288348942 | 2026-06-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2065904799288348942](<https://x.com/poteto/status/2065904799288348942>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2066899046967787972 | 2026-06-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2066899046967787972](<https://x.com/poteto/status/2066899046967787972>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2067046640557654446 | 2026-06-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 2067046640557654446](<https://x.com/poteto/status/2067046640557654446>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2067056221769843130 | 2026-06-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2067056221769843130](<https://x.com/poteto/status/2067056221769843130>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2067119078519750837 | 2026-06-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2067119078519750837](<https://x.com/poteto/status/2067119078519750837>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2067645697919430776 | 2026-06-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2067645697919430776](<https://x.com/poteto/status/2067645697919430776>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2068114470564770224 | 2026-06-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2068114470564770224](<https://x.com/poteto/status/2068114470564770224>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2068488477801685091 | 2026-06-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2068488477801685091](<https://x.com/poteto/status/2068488477801685091>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2069598109001543716 | 2026-06-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2069598109001543716](<https://x.com/poteto/status/2069598109001543716>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2070284802130108636 | 2026-06-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2070284802130108636](<https://x.com/poteto/status/2070284802130108636>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2071642714085724329 | 2026-06-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2071642714085724329](<https://x.com/poteto/status/2071642714085724329>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2071648342229102697 | 2026-06-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2071648342229102697](<https://x.com/poteto/status/2071648342229102697>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2072056709300858952 | 2026-06-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2072056709300858952](<https://x.com/poteto/status/2072056709300858952>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2073217593725407559 | 2026-07-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [pstack 与配套技能 · 2073217593725407559](<https://x.com/poteto/status/2073217593725407559>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2074667643307790622 | 2026-07-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2074667643307790622](<https://x.com/poteto/status/2074667643307790622>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2074962481605472263 | 2026-07-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2074962481605472263](<https://x.com/poteto/status/2074962481605472263>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2075311905963659714 | 2026-07-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [pstack 与配套技能 · 2075311905963659714](<https://x.com/poteto/status/2075311905963659714>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2076840024033935664 | 2026-07-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 2076840024033935664](<https://x.com/poteto/status/2076840024033935664>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2077615119912329600 | 2026-07-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [pstack 与配套技能 · 2077615119912329600](<https://x.com/poteto/status/2077615119912329600>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2077975909131579618 | 2026-07-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2077975909131579618](<https://x.com/poteto/status/2077975909131579618>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2080033600054145125 | 2026-07-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2080033600054145125](<https://x.com/poteto/status/2080033600054145125>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2080069561848889831 | 2026-07-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2080069561848889831](<https://x.com/poteto/status/2080069561848889831>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2080799932211237058 | 2026-07-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2080799932211237058](<https://x.com/poteto/status/2080799932211237058>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2081851166468804749 | 2026-07-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2081851166468804749](<https://x.com/poteto/status/2081851166468804749>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2082371906309849354 | 2026-07-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、产品与经验分享 · 2082371906309849354](<https://x.com/poteto/status/2082371906309849354>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2082496102235074875 | 2026-07-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2082496102235074875](<https://x.com/poteto/status/2082496102235074875>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2082607895934611844 | 2026-07-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择、产品与经验分享 · 2082607895934611844](<https://x.com/poteto/status/2082607895934611844>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2084021680901603809 | 2026-08-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2084021680901603809](<https://x.com/poteto/status/2084021680901603809>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2084341428512272475 | 2026-08-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2084341428512272475](<https://x.com/poteto/status/2084341428512272475>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2084887542110015506 | 2026-08-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2084887542110015506](<https://x.com/poteto/status/2084887542110015506>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2085763010833105197 | 2026-08-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [pstack 与配套技能 · 2085763010833105197](<https://x.com/poteto/status/2085763010833105197>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2085797970495385784 | 2026-08-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2085797970495385784](<https://x.com/poteto/status/2085797970495385784>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2085905646894063930 | 2026-08-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2085905646894063930](<https://x.com/poteto/status/2085905646894063930>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2086927332972118485 | 2026-08-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [pstack 与配套技能 · 2086927332972118485](<https://x.com/poteto/status/2086927332972118485>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2087053494570361136 | 2026-08-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2087053494570361136](<https://x.com/poteto/status/2087053494570361136>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2087223063385678059 | 2026-08-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2087223063385678059](<https://x.com/poteto/status/2087223063385678059>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2087429058326126825 | 2026-08-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2087429058326126825](<https://x.com/poteto/status/2087429058326126825>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2087567251503550585 | 2026-08-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2087567251503550585](<https://x.com/poteto/status/2087567251503550585>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2087632453641114082 | 2026-08-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2087632453641114082](<https://x.com/poteto/status/2087632453641114082>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2087650641900691687 | 2026-08-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2087650641900691687](<https://x.com/poteto/status/2087650641900691687>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2087948380253401417 | 2026-08-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [pstack 与配套技能 · 2087948380253401417](<https://x.com/poteto/status/2087948380253401417>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2088298972263911601 | 2026-08-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2088298972263911601](<https://x.com/poteto/status/2088298972263911601>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2088315374509203932 | 2026-08-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 2088315374509203932](<https://x.com/poteto/status/2088315374509203932>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2088351273628430387 | 2026-08-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2088351273628430387](<https://x.com/poteto/status/2088351273628430387>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2088419798879502847 | 2026-08-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2088419798879502847](<https://x.com/poteto/status/2088419798879502847>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2088718464760553525 | 2026-08-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2088718464760553525](<https://x.com/poteto/status/2088718464760553525>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2088748011384082940 | 2026-08-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2088748011384082940](<https://x.com/poteto/status/2088748011384082940>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2089208377511751733 | 2026-08-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2089208377511751733](<https://x.com/poteto/status/2089208377511751733>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2089368535369982044 | 2026-08-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2089368535369982044](<https://x.com/poteto/status/2089368535369982044>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2089369732554404153 | 2026-08-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2089369732554404153](<https://x.com/poteto/status/2089369732554404153>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2089384783499678061 | 2026-08-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2089384783499678061](<https://x.com/poteto/status/2089384783499678061>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2089400096740032808 | 2026-08-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2089400096740032808](<https://x.com/poteto/status/2089400096740032808>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2089543631262945577 | 2026-08-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2089543631262945577](<https://x.com/poteto/status/2089543631262945577>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2089803535848542696 | 2026-08-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2089803535848542696](<https://x.com/poteto/status/2089803535848542696>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2089942463477846261 | 2026-08-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2089942463477846261](<https://x.com/poteto/status/2089942463477846261>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2089977731752853644 | 2026-08-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2089977731752853644](<https://x.com/poteto/status/2089977731752853644>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2090142209979171132 | 2026-08-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2090142209979171132](<https://x.com/poteto/status/2090142209979171132>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2090171328875909321 | 2026-08-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2090171328875909321](<https://x.com/poteto/status/2090171328875909321>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2090589832401891490 | 2026-08-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2090589832401891490](<https://x.com/poteto/status/2090589832401891490>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2090853599517794763 | 2026-08-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2090853599517794763](<https://x.com/poteto/status/2090853599517794763>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2090962170469363803 | 2026-08-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2090962170469363803](<https://x.com/poteto/status/2090962170469363803>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2091251747188867231 | 2026-08-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2091251747188867231](<https://x.com/poteto/status/2091251747188867231>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2091455919242768457 | 2026-08-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2091455919242768457](<https://x.com/poteto/status/2091455919242768457>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2091459882469994721 | 2026-08-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2091459882469994721](<https://x.com/poteto/status/2091459882469994721>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2091557747154407712 | 2026-08-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2091557747154407712](<https://x.com/poteto/status/2091557747154407712>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2091567946481164651 | 2026-08-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2091567946481164651](<https://x.com/poteto/status/2091567946481164651>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2091631716465303615 | 2026-08-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2091631716465303615](<https://x.com/poteto/status/2091631716465303615>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2091982918835118317 | 2026-08-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2091982918835118317](<https://x.com/poteto/status/2091982918835118317>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2092026335439081545 | 2026-08-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2092026335439081545](<https://x.com/poteto/status/2092026335439081545>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2092317628635418739 | 2026-08-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 2092317628635418739](<https://x.com/poteto/status/2092317628635418739>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2092319573836202485 | 2026-08-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2092319573836202485](<https://x.com/poteto/status/2092319573836202485>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2092384150246633943 | 2026-08-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2092384150246633943](<https://x.com/poteto/status/2092384150246633943>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2092396221306671353 | 2026-08-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2092396221306671353](<https://x.com/poteto/status/2092396221306671353>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2092433577942372858 | 2026-08-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [pstack 与配套技能 · 2092433577942372858](<https://x.com/poteto/status/2092433577942372858>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2092666279102710024 | 2026-08-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2092666279102710024](<https://x.com/poteto/status/2092666279102710024>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2092700749730140284 | 2026-08-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2092700749730140284](<https://x.com/poteto/status/2092700749730140284>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2093039389651915263 | 2026-08-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2093039389651915263](<https://x.com/poteto/status/2093039389651915263>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2093063044062650744 | 2026-08-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2093063044062650744](<https://x.com/poteto/status/2093063044062650744>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2093366551571476809 | 2026-08-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2093366551571476809](<https://x.com/poteto/status/2093366551571476809>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2093421500217147557 | 2026-08-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2093421500217147557](<https://x.com/poteto/status/2093421500217147557>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2093421618047709299 | 2026-08-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2093421618047709299](<https://x.com/poteto/status/2093421618047709299>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2093512560297558490 | 2026-08-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2093512560297558490](<https://x.com/poteto/status/2093512560297558490>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2093621487039287411 | 2026-08-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [pstack 与配套技能 · 2093621487039287411](<https://x.com/poteto/status/2093621487039287411>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2093827590192529534 | 2026-08-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 2093827590192529534](<https://x.com/poteto/status/2093827590192529534>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2093860451138543791 | 2026-08-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2093860451138543791](<https://x.com/poteto/status/2093860451138543791>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2094546261403893925 | 2026-08-31 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2094546261403893925](<https://x.com/poteto/status/2094546261403893925>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2094565050610786513 | 2026-08-31 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 2094565050610786513](<https://x.com/poteto/status/2094565050610786513>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2094833982592672231 | 2026-09-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2094833982592672231](<https://x.com/poteto/status/2094833982592672231>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2094884692621451747 | 2026-09-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法、开发技术与社区 · 2094884692621451747](<https://x.com/poteto/status/2094884692621451747>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2095175089969074243 | 2026-09-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2095175089969074243](<https://x.com/poteto/status/2095175089969074243>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2095339004757745892 | 2026-09-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2095339004757745892](<https://x.com/poteto/status/2095339004757745892>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2095356243963707747 | 2026-09-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2095356243963707747](<https://x.com/poteto/status/2095356243963707747>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2095356343842705449 | 2026-09-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2095356343842705449](<https://x.com/poteto/status/2095356343842705449>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2095565678212420058 | 2026-09-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2095565678212420058](<https://x.com/poteto/status/2095565678212420058>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2095763443332850019 | 2026-09-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2095763443332850019](<https://x.com/poteto/status/2095763443332850019>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2095958773110366554 | 2026-09-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2095958773110366554](<https://x.com/poteto/status/2095958773110366554>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2096310320537256252 | 2026-09-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2096310320537256252](<https://x.com/poteto/status/2096310320537256252>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2096314789022896522 | 2026-09-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2096314789022896522](<https://x.com/poteto/status/2096314789022896522>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2097398380364497381 | 2026-09-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2097398380364497381](<https://x.com/poteto/status/2097398380364497381>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2097576691053031767 | 2026-09-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2097576691053031767](<https://x.com/poteto/status/2097576691053031767>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2097761647331062005 | 2026-09-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 2097761647331062005](<https://x.com/poteto/status/2097761647331062005>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2097767040195194903 | 2026-09-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2097767040195194903](<https://x.com/poteto/status/2097767040195194903>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2097931908483342364 | 2026-09-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2097931908483342364](<https://x.com/poteto/status/2097931908483342364>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2098186505659564114 | 2026-09-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2098186505659564114](<https://x.com/poteto/status/2098186505659564114>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2098186602241822974 | 2026-09-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 2098186602241822974](<https://x.com/poteto/status/2098186602241822974>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2098331406464356705 | 2026-09-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2098331406464356705](<https://x.com/poteto/status/2098331406464356705>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2098331943872143430 | 2026-09-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法、开发技术与社区 · 2098331943872143430](<https://x.com/poteto/status/2098331943872143430>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2099347299550056797 | 2026-09-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2099347299550056797](<https://x.com/poteto/status/2099347299550056797>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2099516697489314157 | 2026-09-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2099516697489314157](<https://x.com/poteto/status/2099516697489314157>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2099521565243461721 | 2026-09-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2099521565243461721](<https://x.com/poteto/status/2099521565243461721>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2099558917282181186 | 2026-09-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [pstack 与配套技能 · 2099558917282181186](<https://x.com/poteto/status/2099558917282181186>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2099570399839478136 | 2026-09-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2099570399839478136](<https://x.com/poteto/status/2099570399839478136>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2099875666313527436 | 2026-09-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2099875666313527436](<https://x.com/poteto/status/2099875666313527436>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2099877111964316107 | 2026-09-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2099877111964316107](<https://x.com/poteto/status/2099877111964316107>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2100243310417743994 | 2026-09-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2100243310417743994](<https://x.com/poteto/status/2100243310417743994>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2100611185355956465 | 2026-09-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2100611185355956465](<https://x.com/poteto/status/2100611185355956465>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2100611273746759888 | 2026-09-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2100611273746759888](<https://x.com/poteto/status/2100611273746759888>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2100635838363349026 | 2026-09-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2100635838363349026](<https://x.com/poteto/status/2100635838363349026>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2100664629391442214 | 2026-09-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2100664629391442214](<https://x.com/poteto/status/2100664629391442214>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2100732919560261776 | 2026-09-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2100732919560261776](<https://x.com/poteto/status/2100732919560261776>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2101003465933902324 | 2026-09-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2101003465933902324](<https://x.com/poteto/status/2101003465933902324>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2101391010442121672 | 2026-09-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2101391010442121672](<https://x.com/poteto/status/2101391010442121672>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2101719568184180881 | 2026-09-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2101719568184180881](<https://x.com/poteto/status/2101719568184180881>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2101751094791827578 | 2026-09-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2101751094791827578](<https://x.com/poteto/status/2101751094791827578>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2101926376781885949 | 2026-09-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2101926376781885949](<https://x.com/poteto/status/2101926376781885949>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2102070411538337893 | 2026-09-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2102070411538337893](<https://x.com/poteto/status/2102070411538337893>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2102071050569978070 | 2026-09-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2102071050569978070](<https://x.com/poteto/status/2102071050569978070>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2102279369767129543 | 2026-09-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2102279369767129543](<https://x.com/poteto/status/2102279369767129543>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2102456292698890707 | 2026-09-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2102456292698890707](<https://x.com/poteto/status/2102456292698890707>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2102529642485961090 | 2026-09-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2102529642485961090](<https://x.com/poteto/status/2102529642485961090>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2103161592770883815 | 2026-09-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2103161592770883815](<https://x.com/poteto/status/2103161592770883815>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2103254158342254893 | 2026-09-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2103254158342254893](<https://x.com/poteto/status/2103254158342254893>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2103563084707266569 | 2026-09-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2103563084707266569](<https://x.com/poteto/status/2103563084707266569>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2103588051243159592 | 2026-09-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2103588051243159592](<https://x.com/poteto/status/2103588051243159592>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2103604741695799347 | 2026-09-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2103604741695799347](<https://x.com/poteto/status/2103604741695799347>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2103894438397546787 | 2026-09-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2103894438397546787](<https://x.com/poteto/status/2103894438397546787>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2103923390327509419 | 2026-09-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2103923390327509419](<https://x.com/poteto/status/2103923390327509419>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2104646114427457941 | 2026-09-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2104646114427457941](<https://x.com/poteto/status/2104646114427457941>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2104745542828122358 | 2026-09-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2104745542828122358](<https://x.com/poteto/status/2104745542828122358>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2104972739253874836 | 2026-09-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2104972739253874836](<https://x.com/poteto/status/2104972739253874836>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2104984182950891698 | 2026-09-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2104984182950891698](<https://x.com/poteto/status/2104984182950891698>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2104984736116719952 | 2026-09-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2104984736116719952](<https://x.com/poteto/status/2104984736116719952>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2105051957258055938 | 2026-09-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2105051957258055938](<https://x.com/poteto/status/2105051957258055938>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2105324768186777634 | 2026-09-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2105324768186777634](<https://x.com/poteto/status/2105324768186777634>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2105520338998304814 | 2026-10-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2105520338998304814](<https://x.com/poteto/status/2105520338998304814>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2105576926593302770 | 2026-10-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2105576926593302770](<https://x.com/poteto/status/2105576926593302770>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2105718847181656361 | 2026-10-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2105718847181656361](<https://x.com/poteto/status/2105718847181656361>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2105733341618253878 | 2026-10-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2105733341618253878](<https://x.com/poteto/status/2105733341618253878>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2106051199959265652 | 2026-10-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2106051199959265652](<https://x.com/poteto/status/2106051199959265652>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2106086031116439565 | 2026-10-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2106086031116439565](<https://x.com/poteto/status/2106086031116439565>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2106436624309768414 | 2026-10-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2106436624309768414](<https://x.com/poteto/status/2106436624309768414>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2106542725017604277 | 2026-10-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [pstack 与配套技能、agent 工作方法 · 2106542725017604277](<https://x.com/poteto/status/2106542725017604277>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2106836662898897115 | 2026-10-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2106836662898897115](<https://x.com/poteto/status/2106836662898897115>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2106946639135207817 | 2026-10-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2106946639135207817](<https://x.com/poteto/status/2106946639135207817>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2107173759962771569 | 2026-10-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2107173759962771569](<https://x.com/poteto/status/2107173759962771569>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2107175192078553224 | 2026-10-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2107175192078553224](<https://x.com/poteto/status/2107175192078553224>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2107186688472813638 | 2026-10-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2107186688472813638](<https://x.com/poteto/status/2107186688472813638>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2107236325271404601 | 2026-10-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2107236325271404601](<https://x.com/poteto/status/2107236325271404601>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2107286347883180315 | 2026-10-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2107286347883180315](<https://x.com/poteto/status/2107286347883180315>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2107305851862270161 | 2026-10-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2107305851862270161](<https://x.com/poteto/status/2107305851862270161>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2107312605429940583 | 2026-10-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2107312605429940583](<https://x.com/poteto/status/2107312605429940583>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2107319565969707185 | 2026-10-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2107319565969707185](<https://x.com/poteto/status/2107319565969707185>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2107337615116763441 | 2026-10-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2107337615116763441](<https://x.com/poteto/status/2107337615116763441>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2107596645122875439 | 2026-10-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2107596645122875439](<https://x.com/poteto/status/2107596645122875439>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2107600193185292582 | 2026-10-06 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2107600193185292582](<https://x.com/poteto/status/2107600193185292582>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2107634927617638858 | 2026-10-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2107634927617638858](<https://x.com/poteto/status/2107634927617638858>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2107728968501903652 | 2026-10-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2107728968501903652](<https://x.com/poteto/status/2107728968501903652>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2107830403549831186 | 2026-10-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2107830403549831186](<https://x.com/poteto/status/2107830403549831186>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2107963575105192357 | 2026-10-07 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 2107963575105192357](<https://x.com/poteto/status/2107963575105192357>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2108071056259125309 | 2026-10-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2108071056259125309](<https://x.com/poteto/status/2108071056259125309>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2108073484647878765 | 2026-10-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2108073484647878765](<https://x.com/poteto/status/2108073484647878765>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2108161535990517941 | 2026-10-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2108161535990517941](<https://x.com/poteto/status/2108161535990517941>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2108164314012205396 | 2026-10-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2108164314012205396](<https://x.com/poteto/status/2108164314012205396>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2108232974672224484 | 2026-10-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2108232974672224484](<https://x.com/poteto/status/2108232974672224484>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2108234315096330255 | 2026-10-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2108234315096330255](<https://x.com/poteto/status/2108234315096330255>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2108261735199371451 | 2026-10-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2108261735199371451](<https://x.com/poteto/status/2108261735199371451>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2108293717555908763 | 2026-10-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 2108293717555908763](<https://x.com/poteto/status/2108293717555908763>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2108299315764777171 | 2026-10-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2108299315764777171](<https://x.com/poteto/status/2108299315764777171>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2108322008304124254 | 2026-10-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2108322008304124254](<https://x.com/poteto/status/2108322008304124254>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2108443581384135109 | 2026-10-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2108443581384135109](<https://x.com/poteto/status/2108443581384135109>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2108452552404840649 | 2026-10-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2108452552404840649](<https://x.com/poteto/status/2108452552404840649>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2108586021936120242 | 2026-10-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2108586021936120242](<https://x.com/poteto/status/2108586021936120242>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2108613514575446368 | 2026-10-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2108613514575446368](<https://x.com/poteto/status/2108613514575446368>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2108613714840854999 | 2026-10-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2108613714840854999](<https://x.com/poteto/status/2108613714840854999>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2108689995460723068 | 2026-10-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2108689995460723068](<https://x.com/poteto/status/2108689995460723068>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2108699190180352178 | 2026-10-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2108699190180352178](<https://x.com/poteto/status/2108699190180352178>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2108785822950653973 | 2026-10-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2108785822950653973](<https://x.com/poteto/status/2108785822950653973>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2108808972954423578 | 2026-10-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2108808972954423578](<https://x.com/poteto/status/2108808972954423578>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2108820703793545553 | 2026-10-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2108820703793545553](<https://x.com/poteto/status/2108820703793545553>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2108821769293529143 | 2026-10-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2108821769293529143](<https://x.com/poteto/status/2108821769293529143>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2108955829550616592 | 2026-10-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2108955829550616592](<https://x.com/poteto/status/2108955829550616592>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2108957076169060708 | 2026-10-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2108957076169060708](<https://x.com/poteto/status/2108957076169060708>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2108993937101000795 | 2026-10-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2108993937101000795](<https://x.com/poteto/status/2108993937101000795>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2109013640519274836 | 2026-10-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2109013640519274836](<https://x.com/poteto/status/2109013640519274836>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2109123442712994148 | 2026-10-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2109123442712994148](<https://x.com/poteto/status/2109123442712994148>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2109437986870100379 | 2026-10-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2109437986870100379](<https://x.com/poteto/status/2109437986870100379>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2109507886758203764 | 2026-10-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2109507886758203764](<https://x.com/poteto/status/2109507886758203764>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2109700439482724764 | 2026-10-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2109700439482724764](<https://x.com/poteto/status/2109700439482724764>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2109784281916878885 | 2026-10-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2109784281916878885](<https://x.com/poteto/status/2109784281916878885>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2109900862978138370 | 2026-10-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2109900862978138370](<https://x.com/poteto/status/2109900862978138370>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2110029484758028732 | 2026-10-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2110029484758028732](<https://x.com/poteto/status/2110029484758028732>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2110047891201114165 | 2026-10-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [pstack 与配套技能、agent 工作方法 · 2110047891201114165](<https://x.com/poteto/status/2110047891201114165>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2110192878379278662 | 2026-10-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2110192878379278662](<https://x.com/poteto/status/2110192878379278662>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2110412015844135048 | 2026-10-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2110412015844135048](<https://x.com/poteto/status/2110412015844135048>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2110419598965387674 | 2026-10-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2110419598965387674](<https://x.com/poteto/status/2110419598965387674>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2110428850673025089 | 2026-10-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2110428850673025089](<https://x.com/poteto/status/2110428850673025089>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2110496962202193973 | 2026-10-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [pstack 与配套技能、agent 工作方法 · 2110496962202193973](<https://x.com/poteto/status/2110496962202193973>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2110544242829566033 | 2026-10-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2110544242829566033](<https://x.com/poteto/status/2110544242829566033>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2110767476153950269 | 2026-10-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2110767476153950269](<https://x.com/poteto/status/2110767476153950269>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2110840796954202186 | 2026-10-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2110840796954202186](<https://x.com/poteto/status/2110840796954202186>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2110934095564054960 | 2026-10-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2110934095564054960](<https://x.com/poteto/status/2110934095564054960>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2110934170684043658 | 2026-10-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2110934170684043658](<https://x.com/poteto/status/2110934170684043658>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2111186228662112448 | 2026-10-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2111186228662112448](<https://x.com/poteto/status/2111186228662112448>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2111507917644222496 | 2026-10-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2111507917644222496](<https://x.com/poteto/status/2111507917644222496>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2111667941171466566 | 2026-10-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2111667941171466566](<https://x.com/poteto/status/2111667941171466566>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2112246281016119780 | 2026-10-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2112246281016119780](<https://x.com/poteto/status/2112246281016119780>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2112261641505231330 | 2026-10-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2112261641505231330](<https://x.com/poteto/status/2112261641505231330>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2112356481597317544 | 2026-10-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2112356481597317544](<https://x.com/poteto/status/2112356481597317544>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2112358119829577826 | 2026-10-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2112358119829577826](<https://x.com/poteto/status/2112358119829577826>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2112569721216442856 | 2026-10-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2112569721216442856](<https://x.com/poteto/status/2112569721216442856>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2112606908893053223 | 2026-10-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2112606908893053223](<https://x.com/poteto/status/2112606908893053223>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2112995138717016529 | 2026-10-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2112995138717016529](<https://x.com/poteto/status/2112995138717016529>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2113044830196769164 | 2026-10-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2113044830196769164](<https://x.com/poteto/status/2113044830196769164>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2113411672815944075 | 2026-10-22 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2113411672815944075](<https://x.com/poteto/status/2113411672815944075>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2113426421075050909 | 2026-10-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2113426421075050909](<https://x.com/poteto/status/2113426421075050909>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2113430923857527080 | 2026-10-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2113430923857527080](<https://x.com/poteto/status/2113430923857527080>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2113716185384784018 | 2026-10-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2113716185384784018](<https://x.com/poteto/status/2113716185384784018>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2113723252942241975 | 2026-10-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2113723252942241975](<https://x.com/poteto/status/2113723252942241975>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2113745636382343364 | 2026-10-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2113745636382343364](<https://x.com/poteto/status/2113745636382343364>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2114071326411690209 | 2026-10-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2114071326411690209](<https://x.com/poteto/status/2114071326411690209>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2114535806199275809 | 2026-10-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2114535806199275809](<https://x.com/poteto/status/2114535806199275809>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2114537688347054558 | 2026-10-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2114537688347054558](<https://x.com/poteto/status/2114537688347054558>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2114542876055216191 | 2026-10-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2114542876055216191](<https://x.com/poteto/status/2114542876055216191>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2114584198468272349 | 2026-10-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2114584198468272349](<https://x.com/poteto/status/2114584198468272349>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2114608724312752550 | 2026-10-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2114608724312752550](<https://x.com/poteto/status/2114608724312752550>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2114619209640718517 | 2026-10-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2114619209640718517](<https://x.com/poteto/status/2114619209640718517>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2114772732944728512 | 2026-10-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2114772732944728512](<https://x.com/poteto/status/2114772732944728512>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2114818880548041189 | 2026-10-26 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2114818880548041189](<https://x.com/poteto/status/2114818880548041189>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2115208436816445477 | 2026-10-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2115208436816445477](<https://x.com/poteto/status/2115208436816445477>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2115242399312290040 | 2026-10-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2115242399312290040](<https://x.com/poteto/status/2115242399312290040>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2115314718370054312 | 2026-10-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2115314718370054312](<https://x.com/poteto/status/2115314718370054312>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2115586637484921102 | 2026-10-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2115586637484921102](<https://x.com/poteto/status/2115586637484921102>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2115648413530542286 | 2026-10-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2115648413530542286](<https://x.com/poteto/status/2115648413530542286>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2115714174026436832 | 2026-10-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2115714174026436832](<https://x.com/poteto/status/2115714174026436832>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2116662792631746861 | 2026-10-31 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2116662792631746861](<https://x.com/poteto/status/2116662792631746861>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2117328786555564192 | 2026-11-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2117328786555564192](<https://x.com/poteto/status/2117328786555564192>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2117328788438851750 | 2026-11-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2117328788438851750](<https://x.com/poteto/status/2117328788438851750>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2117366076342460440 | 2026-11-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2117366076342460440](<https://x.com/poteto/status/2117366076342460440>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2117745465332846698 | 2026-11-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2117745465332846698](<https://x.com/poteto/status/2117745465332846698>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2118053110203707701 | 2026-11-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2118053110203707701](<https://x.com/poteto/status/2118053110203707701>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2118057708230423033 | 2026-11-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2118057708230423033](<https://x.com/poteto/status/2118057708230423033>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2119313623155888626 | 2026-11-08 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2119313623155888626](<https://x.com/poteto/status/2119313623155888626>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2119875790485741964 | 2026-11-09 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2119875790485741964](<https://x.com/poteto/status/2119875790485741964>) | 发现入口：X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2120225063060513064 | 2026-11-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2120225063060513064](<https://x.com/poteto/status/2120225063060513064>) | 发现入口：X 公开帖子与回复时间线、X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2120232138603975020 | 2026-11-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2120232138603975020](<https://x.com/poteto/status/2120232138603975020>) | 发现入口：X 公开帖子与回复时间线、X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2120256415185199411 | 2026-11-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2120256415185199411](<https://x.com/poteto/status/2120256415185199411>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2120292438619329010 | 2026-11-10 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2120292438619329010](<https://x.com/poteto/status/2120292438619329010>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2120323171077554189 | 2026-11-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2120323171077554189](<https://x.com/poteto/status/2120323171077554189>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2120576177169637429 | 2026-11-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2120576177169637429](<https://x.com/poteto/status/2120576177169637429>) | 发现入口：X 公开帖子与回复时间线、X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2120615648619577368 | 2026-11-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2120615648619577368](<https://x.com/poteto/status/2120615648619577368>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2120662276613324865 | 2026-11-11 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2120662276613324865](<https://x.com/poteto/status/2120662276613324865>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2120693062095831540 | 2026-11-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2120693062095831540](<https://x.com/poteto/status/2120693062095831540>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2120693963950887237 | 2026-11-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2120693963950887237](<https://x.com/poteto/status/2120693963950887237>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2120697993666211880 | 2026-11-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2120697993666211880](<https://x.com/poteto/status/2120697993666211880>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2120732891571458379 | 2026-11-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2120732891571458379](<https://x.com/poteto/status/2120732891571458379>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2120767454121283620 | 2026-11-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2120767454121283620](<https://x.com/poteto/status/2120767454121283620>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2120771353322364934 | 2026-11-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2120771353322364934](<https://x.com/poteto/status/2120771353322364934>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2120937105602040110 | 2026-11-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [产品与经验分享 · 2120937105602040110](<https://x.com/poteto/status/2120937105602040110>) | 发现入口：X 公开帖子与回复时间线、X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2120943081038188969 | 2026-11-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2120943081038188969](<https://x.com/poteto/status/2120943081038188969>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2120944376839033164 | 2026-11-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2120944376839033164](<https://x.com/poteto/status/2120944376839033164>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2120979485654937798 | 2026-11-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2120979485654937798](<https://x.com/poteto/status/2120979485654937798>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2121021824842727593 | 2026-11-12 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2121021824842727593](<https://x.com/poteto/status/2121021824842727593>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2121117574679429242 | 2026-11-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2121117574679429242](<https://x.com/poteto/status/2121117574679429242>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2121124921137074336 | 2026-11-13 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2121124921137074336](<https://x.com/poteto/status/2121124921137074336>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2121439814277062685 | 2026-11-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2121439814277062685](<https://x.com/poteto/status/2121439814277062685>) | 发现入口：X 公开帖子与回复时间线、X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2121466139155087488 | 2026-11-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2121466139155087488](<https://x.com/poteto/status/2121466139155087488>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2121466726265282882 | 2026-11-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2121466726265282882](<https://x.com/poteto/status/2121466726265282882>) | 发现入口：X 公开帖子与回复时间线、X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2121628535186231533 | 2026-11-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2121628535186231533](<https://x.com/poteto/status/2121628535186231533>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2121654756330610951 | 2026-11-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2121654756330610951](<https://x.com/poteto/status/2121654756330610951>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2121661123510567014 | 2026-11-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2121661123510567014](<https://x.com/poteto/status/2121661123510567014>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2121717123265577072 | 2026-11-14 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2121717123265577072](<https://x.com/poteto/status/2121717123265577072>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2121791390673973589 | 2026-11-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2121791390673973589](<https://x.com/poteto/status/2121791390673973589>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2121821856068141377 | 2026-11-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2121821856068141377](<https://x.com/poteto/status/2121821856068141377>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2122031468918833661 | 2026-11-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2122031468918833661](<https://x.com/poteto/status/2122031468918833661>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2122032278658511317 | 2026-11-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2122032278658511317](<https://x.com/poteto/status/2122032278658511317>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2122068584524652913 | 2026-11-15 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2122068584524652913](<https://x.com/poteto/status/2122068584524652913>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2122134938824884451 | 2026-11-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2122134938824884451](<https://x.com/poteto/status/2122134938824884451>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2122136248160747914 | 2026-11-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2122136248160747914](<https://x.com/poteto/status/2122136248160747914>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2122157129092239363 | 2026-11-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2122157129092239363](<https://x.com/poteto/status/2122157129092239363>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2122176289440502016 | 2026-11-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2122176289440502016](<https://x.com/poteto/status/2122176289440502016>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2122210856725541004 | 2026-11-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2122210856725541004](<https://x.com/poteto/status/2122210856725541004>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2122368248385859699 | 2026-11-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2122368248385859699](<https://x.com/poteto/status/2122368248385859699>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2122396903082217502 | 2026-11-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2122396903082217502](<https://x.com/poteto/status/2122396903082217502>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2122466044715642995 | 2026-11-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [工程组织与技术选择 · 2122466044715642995](<https://x.com/poteto/status/2122466044715642995>) | 发现入口：X 公开帖子与回复时间线、X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2122466726822674535 | 2026-11-16 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2122466726822674535](<https://x.com/poteto/status/2122466726822674535>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2122490679121297782 | 2026-11-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2122490679121297782](<https://x.com/poteto/status/2122490679121297782>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2122497850898801132 | 2026-11-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2122497850898801132](<https://x.com/poteto/status/2122497850898801132>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2122521351617753411 | 2026-11-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2122521351617753411](<https://x.com/poteto/status/2122521351617753411>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2122540032787620064 | 2026-11-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2122540032787620064](<https://x.com/poteto/status/2122540032787620064>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2122717490174411123 | 2026-11-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2122717490174411123](<https://x.com/poteto/status/2122717490174411123>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2122718075032400281 | 2026-11-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2122718075032400281](<https://x.com/poteto/status/2122718075032400281>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2122738914079465895 | 2026-11-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2122738914079465895](<https://x.com/poteto/status/2122738914079465895>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2122745512172609602 | 2026-11-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2122745512172609602](<https://x.com/poteto/status/2122745512172609602>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2122783128427352310 | 2026-11-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2122783128427352310](<https://x.com/poteto/status/2122783128427352310>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2122827440758411386 | 2026-11-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2122827440758411386](<https://x.com/poteto/status/2122827440758411386>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2122828169808158812 | 2026-11-17 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2122828169808158812](<https://x.com/poteto/status/2122828169808158812>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2122854754258989304 | 2026-11-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2122854754258989304](<https://x.com/poteto/status/2122854754258989304>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2122856351626035206 | 2026-11-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2122856351626035206](<https://x.com/poteto/status/2122856351626035206>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2122858843189506499 | 2026-11-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2122858843189506499](<https://x.com/poteto/status/2122858843189506499>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2122908811598156016 | 2026-11-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2122908811598156016](<https://x.com/poteto/status/2122908811598156016>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2122940539612098627 | 2026-11-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2122940539612098627](<https://x.com/poteto/status/2122940539612098627>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2123071895457395124 | 2026-11-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2123071895457395124](<https://x.com/poteto/status/2123071895457395124>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2123090924406505846 | 2026-11-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2123090924406505846](<https://x.com/poteto/status/2123090924406505846>) | 发现入口：X 公开帖子与回复时间线、X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2123102335987757101 | 2026-11-18 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2123102335987757101](<https://x.com/poteto/status/2123102335987757101>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2123216736040222986 | 2026-11-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2123216736040222986](<https://x.com/poteto/status/2123216736040222986>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2123217163607580791 | 2026-11-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2123217163607580791](<https://x.com/poteto/status/2123217163607580791>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2123217428557758679 | 2026-11-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2123217428557758679](<https://x.com/poteto/status/2123217428557758679>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2123217503564472683 | 2026-11-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2123217503564472683](<https://x.com/poteto/status/2123217503564472683>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2123227123636719859 | 2026-11-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2123227123636719859](<https://x.com/poteto/status/2123227123636719859>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2123276239679205558 | 2026-11-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2123276239679205558](<https://x.com/poteto/status/2123276239679205558>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2123288922448965851 | 2026-11-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法、开发技术与社区 · 2123288922448965851](<https://x.com/poteto/status/2123288922448965851>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2123291467783549359 | 2026-11-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2123291467783549359](<https://x.com/poteto/status/2123291467783549359>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2123430873706152194 | 2026-11-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2123430873706152194](<https://x.com/poteto/status/2123430873706152194>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2123432963450773754 | 2026-11-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2123432963450773754](<https://x.com/poteto/status/2123432963450773754>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2123456507622641876 | 2026-11-19 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2123456507622641876](<https://x.com/poteto/status/2123456507622641876>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2123612398989062284 | 2026-11-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2123612398989062284](<https://x.com/poteto/status/2123612398989062284>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2123613573293498547 | 2026-11-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2123613573293498547](<https://x.com/poteto/status/2123613573293498547>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2123902314608263411 | 2026-11-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2123902314608263411](<https://x.com/poteto/status/2123902314608263411>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2123907614551810372 | 2026-11-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2123907614551810372](<https://x.com/poteto/status/2123907614551810372>) | 发现入口：X 公开帖子与回复时间线、X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2123911264061751491 | 2026-11-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2123911264061751491](<https://x.com/poteto/status/2123911264061751491>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2123921886023426325 | 2026-11-20 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2123921886023426325](<https://x.com/poteto/status/2123921886023426325>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2123972719272452221 | 2026-11-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2123972719272452221](<https://x.com/poteto/status/2123972719272452221>) | 发现入口：X 公开帖子与回复时间线、X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2124048704772739190 | 2026-11-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2124048704772739190](<https://x.com/poteto/status/2124048704772739190>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2124053046045163595 | 2026-11-21 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2124053046045163595](<https://x.com/poteto/status/2124053046045163595>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2124943708160458785 | 2026-11-23 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2124943708160458785](<https://x.com/poteto/status/2124943708160458785>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2125041148423229570 | 2026-11-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2125041148423229570](<https://x.com/poteto/status/2125041148423229570>) | 发现入口：X 公开帖子与回复时间线、X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2125317052089188511 | 2026-11-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2125317052089188511](<https://x.com/poteto/status/2125317052089188511>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2125340734614380594 | 2026-11-24 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2125340734614380594](<https://x.com/poteto/status/2125340734614380594>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2125618997567885587 | 2026-11-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2125618997567885587](<https://x.com/poteto/status/2125618997567885587>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2125642825387909580 | 2026-11-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2125642825387909580](<https://x.com/poteto/status/2125642825387909580>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2125647237690843206 | 2026-11-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法、产品与经验分享 · 2125647237690843206](<https://x.com/poteto/status/2125647237690843206>) | 发现入口：X 公开帖子与回复时间线、X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2125651854877225455 | 2026-11-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2125651854877225455](<https://x.com/poteto/status/2125651854877225455>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2125729358698741853 | 2026-11-25 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2125729358698741853](<https://x.com/poteto/status/2125729358698741853>) | 发现入口：X 公开帖子与回复时间线、X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2126120091318366369 | 2026-11-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2126120091318366369](<https://x.com/poteto/status/2126120091318366369>) | 发现入口：X 公开帖子与回复时间线、X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2126380197440344356 | 2026-11-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2126380197440344356](<https://x.com/poteto/status/2126380197440344356>) | 发现入口：X 公开帖子与回复时间线、X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2126392354332659958 | 2026-11-27 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2126392354332659958](<https://x.com/poteto/status/2126392354332659958>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2126470231921140097 | 2026-11-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2126470231921140097](<https://x.com/poteto/status/2126470231921140097>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2126730970221236375 | 2026-11-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2126730970221236375](<https://x.com/poteto/status/2126730970221236375>) | 发现入口：X 公开帖子与回复时间线、X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2126766061781717219 | 2026-11-28 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2126766061781717219](<https://x.com/poteto/status/2126766061781717219>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127123838144287018 | 2026-11-29 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127123838144287018](<https://x.com/poteto/status/2127123838144287018>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127463815721660475 | 2026-11-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127463815721660475](<https://x.com/poteto/status/2127463815721660475>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127463876241359093 | 2026-11-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127463876241359093](<https://x.com/poteto/status/2127463876241359093>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127468049443737635 | 2026-11-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127468049443737635](<https://x.com/poteto/status/2127468049443737635>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127478838208950574 | 2026-11-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127478838208950574](<https://x.com/poteto/status/2127478838208950574>) | 发现入口：X 公开帖子与回复时间线、X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127489897342906833 | 2026-11-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127489897342906833](<https://x.com/poteto/status/2127489897342906833>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127493806669090994 | 2026-11-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127493806669090994](<https://x.com/poteto/status/2127493806669090994>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127503031344435384 | 2026-11-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127503031344435384](<https://x.com/poteto/status/2127503031344435384>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127527512507093271 | 2026-11-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127527512507093271](<https://x.com/poteto/status/2127527512507093271>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127529291139432667 | 2026-11-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127529291139432667](<https://x.com/poteto/status/2127529291139432667>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127537601586598376 | 2026-11-30 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127537601586598376](<https://x.com/poteto/status/2127537601586598376>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127562961346875693 | 2026-12-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127562961346875693](<https://x.com/poteto/status/2127562961346875693>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127563642908676392 | 2026-12-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127563642908676392](<https://x.com/poteto/status/2127563642908676392>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127575698886021334 | 2026-12-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127575698886021334](<https://x.com/poteto/status/2127575698886021334>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127685152541442446 | 2026-12-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127685152541442446](<https://x.com/poteto/status/2127685152541442446>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127686980649832842 | 2026-12-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127686980649832842](<https://x.com/poteto/status/2127686980649832842>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127687523266949408 | 2026-12-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127687523266949408](<https://x.com/poteto/status/2127687523266949408>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127803454659895796 | 2026-12-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127803454659895796](<https://x.com/poteto/status/2127803454659895796>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127805051305705979 | 2026-12-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127805051305705979](<https://x.com/poteto/status/2127805051305705979>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127830221898301594 | 2026-12-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127830221898301594](<https://x.com/poteto/status/2127830221898301594>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127832003282153588 | 2026-12-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127832003282153588](<https://x.com/poteto/status/2127832003282153588>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127836882297930056 | 2026-12-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127836882297930056](<https://x.com/poteto/status/2127836882297930056>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127838730383663115 | 2026-12-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127838730383663115](<https://x.com/poteto/status/2127838730383663115>) | 发现入口：X 公开帖子与回复时间线、X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127859166677217344 | 2026-12-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127859166677217344](<https://x.com/poteto/status/2127859166677217344>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127875989221056643 | 2026-12-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127875989221056643](<https://x.com/poteto/status/2127875989221056643>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127879929073459208 | 2026-12-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127879929073459208](<https://x.com/poteto/status/2127879929073459208>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127885265943568452 | 2026-12-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127885265943568452](<https://x.com/poteto/status/2127885265943568452>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127903438046654860 | 2026-12-01 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127903438046654860](<https://x.com/poteto/status/2127903438046654860>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127917807690268842 | 2026-12-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127917807690268842](<https://x.com/poteto/status/2127917807690268842>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127919115742429493 | 2026-12-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127919115742429493](<https://x.com/poteto/status/2127919115742429493>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2127957195870326998 | 2026-12-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2127957195870326998](<https://x.com/poteto/status/2127957195870326998>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128161727074410759 | 2026-12-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128161727074410759](<https://x.com/poteto/status/2128161727074410759>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128163271857647929 | 2026-12-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128163271857647929](<https://x.com/poteto/status/2128163271857647929>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128204119185690638 | 2026-12-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128204119185690638](<https://x.com/poteto/status/2128204119185690638>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128208354845581697 | 2026-12-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128208354845581697](<https://x.com/poteto/status/2128208354845581697>) | 发现入口：X 公开帖子与回复时间线、X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128225139720630757 | 2026-12-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128225139720630757](<https://x.com/poteto/status/2128225139720630757>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128268755528712301 | 2026-12-02 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128268755528712301](<https://x.com/poteto/status/2128268755528712301>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128278191341203879 | 2026-12-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128278191341203879](<https://x.com/poteto/status/2128278191341203879>) | 发现入口：X 公开帖子与回复时间线、X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128278962803798400 | 2026-12-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128278962803798400](<https://x.com/poteto/status/2128278962803798400>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128322682005664115 | 2026-12-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128322682005664115](<https://x.com/poteto/status/2128322682005664115>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128334791728652484 | 2026-12-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128334791728652484](<https://x.com/poteto/status/2128334791728652484>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128348604205269239 | 2026-12-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128348604205269239](<https://x.com/poteto/status/2128348604205269239>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128348678729744417 | 2026-12-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128348678729744417](<https://x.com/poteto/status/2128348678729744417>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128348851925123538 | 2026-12-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128348851925123538](<https://x.com/poteto/status/2128348851925123538>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128394750848041468 | 2026-12-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128394750848041468](<https://x.com/poteto/status/2128394750848041468>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128538320678646152 | 2026-12-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128538320678646152](<https://x.com/poteto/status/2128538320678646152>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128556744221868422 | 2026-12-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128556744221868422](<https://x.com/poteto/status/2128556744221868422>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128567740533190904 | 2026-12-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128567740533190904](<https://x.com/poteto/status/2128567740533190904>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128594552529506386 | 2026-12-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128594552529506386](<https://x.com/poteto/status/2128594552529506386>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128597343419396354 | 2026-12-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法 · 2128597343419396354](<https://x.com/poteto/status/2128597343419396354>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128606327433781428 | 2026-12-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128606327433781428](<https://x.com/poteto/status/2128606327433781428>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128610808703971819 | 2026-12-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128610808703971819](<https://x.com/poteto/status/2128610808703971819>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128611730171298301 | 2026-12-03 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [开发技术与社区 · 2128611730171298301](<https://x.com/poteto/status/2128611730171298301>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128643906560778388 | 2026-12-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128643906560778388](<https://x.com/poteto/status/2128643906560778388>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128667178224197757 | 2026-12-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128667178224197757](<https://x.com/poteto/status/2128667178224197757>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128750810272256112 | 2026-12-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128750810272256112](<https://x.com/poteto/status/2128750810272256112>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128755154707226845 | 2026-12-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128755154707226845](<https://x.com/poteto/status/2128755154707226845>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128890110775369955 | 2026-12-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128890110775369955](<https://x.com/poteto/status/2128890110775369955>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128890527332630664 | 2026-12-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [agent 工作方法、产品与经验分享 · 2128890527332630664](<https://x.com/poteto/status/2128890527332630664>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128900778551349327 | 2026-12-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128900778551349327](<https://x.com/poteto/status/2128900778551349327>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128928178349682835 | 2026-12-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128928178349682835](<https://x.com/poteto/status/2128928178349682835>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128929963403247774 | 2026-12-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128929963403247774](<https://x.com/poteto/status/2128929963403247774>) | 发现入口：X 公开帖子与回复时间线、X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128967693336301721 | 2026-12-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128967693336301721](<https://x.com/poteto/status/2128967693336301721>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2128970564102709632 | 2026-12-04 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2128970564102709632](<https://x.com/poteto/status/2128970564102709632>) | 发现入口：X 公开帖子与回复时间线、X 公开原帖时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2129026322819055903 | 2026-12-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2129026322819055903](<https://x.com/poteto/status/2129026322819055903>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2129276932025881087 | 2026-12-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2129276932025881087](<https://x.com/poteto/status/2129276932025881087>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2129304633516724588 | 2026-12-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2129304633516724588](<https://x.com/poteto/status/2129304633516724588>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |
| XL2129305289971113991 | 2026-12-05 | X 定位条目 · 在公开镜像的 @poteto 状态地址核对账号；日期来自状态 ID 的 UTC 时间；未逐字核读 | [其他或主题未判定 · 2129305289971113991](<https://x.com/poteto/status/2129305289971113991>) | 发现入口：X 公开帖子与回复时间线。保留状态链接，未逐项提炼工程观点。 |

