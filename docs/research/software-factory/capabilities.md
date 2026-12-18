# 能力地图的依据与本仓缺口

2026-12-16 · [地图正文](../../software-factory/capabilities.md) · [研究入口](README.md) · [固定版 pstack 对照](pstack.md)

**本仓能找到访谈、契约、原型、分工、安装、回放和评测入口。最值得先查的是这些入口交接时，用户原来的要求还有没有得到验证。** 工作台能复现错放。其他领域有些缺少项目间通用的判断办法，有些只缺实测。本页分别说明。

## 先做哪些决定

| 次序 | 建议和理由 | 最小验证与改选条件 |
| --- | --- | --- |
| 先消除已知误判 | **12、13　#290 的三条工作台路径。** 原判据在已知故障上放行。已有浏览器驱动可用 | 在原入口验证必经页内容、合法空态和恢复。另留一个新故障。若内容没有可区分信号，先改善观察，暂停单独放行 |
| 同期验证设计能力 | **01、02、05、08、11　选一项新需求，跟到集成版本。** 现有案例多从已知问题出发，容易高估“发现问题和选方案”的能力 | 首次提案保留原始反馈、维持现状的选项、用户选择和推翻条件。换人从原入口验收一个改动和一个不变项。若旧办法足够，保留入口并停止新增 |
| 在下一次有状态发布前 | **06、14、16、17　串起升级、恢复和退出。** 已有备份与恢复工具。仍需区分恢复文件、恢复旧版本可用性和恢复用户工作 | 隔离副本执行旧版读取、新版写入、回退或向前修复。读回原用户数据、本地定制与未选目标。若不承诺旧版可读，明确迁移点和恢复办法 |
| 在扩大自动化前 | **04、19、20、21　验证是否值得复用。** 单项提速可能把工作转给评审者 | 对同类任务分别比较原项目、增加指南、接入选定能力。保留未运行与失败样本。若两次增量均无收益，停在原办法。换任务验证，避免把熟悉题目当作迁移 |

次序来自已知用户损失、影响是否可逆和能否改变下一个决定。安全、数据、许可和权限问题随任务立即处理。表中没有授权写入、发布或建立新门禁。

## 调研和判断口径

先查具备公开范围说明的标准，再查能改变选择的方法、生产实例与失败报告。检索聚焦软件生命周期、能力目录、工程经济、可访问性、依赖来源、交付恢复和智能体生产率。方法原作者能解释机制，不能单凭作者推荐证明本仓收益。

- **范围。** [ISO/IEC/IEEE 12207:2026 公开摘要](https://www.iso.org/standard/90219.html)覆盖构想、获取与供应、开发、运行、支持、维护及退出。本次只用公开范围，未逐条审计付费标准。用 [IEEE SWEBOK 4.0a 目录](https://ieeecs-media.computer.org/media/education/swebok/swebok-v4.pdf#page=6)检查知识缺项，用 [DORA 能力目录](https://dora.dev/capabilities/)检查组织与交付实践。三者各有侧重，本仓按需要独立作出的决定重新分组。
- **本仓。** 以 `303a5aa` 为代码基线，另读工作区指南、研究、架构记录和分享包测试。沿 [项目文档](../../README.md)、工作流技能、安装器及其测试追到具体入口。检索退役、回滚、来源、授权、误判、成本和积压。对照 [pstack 0.15.51](pstack.md) 已记录的入口与[作者实践](evidence.md)。下表只列可借用部分，空白处不推断上游做不到。
- **证据。** “已见失效”指有明确反例。“有记录”指存在限定版本和条件的观察。“有入口”指能定位说明、代码或测试。“待调查”指样本不能回答问题。每项状态只修饰紧随其后的事实。均不代表整个领域通过，历史材料也不算本次重跑。
- **限制。** 这里没有团队访谈、真实运营数据、跨平台重验或跨项目独立盲测。未在所列入口发现统一办法，不等于整个仓库或团队从未做过。标准目录不能替代安全、隐私、无障碍或行业合规评审。

## 逐项对照

下表编号对应[能力地图](../../software-factory/capabilities.md)。外部资料列出可借用的机制。pstack 列使用[上游入口名](pstack.md)，只表示相邻能力。末列先写观察，再写能改变决定的下一项证据。

| 能力 | 外部先例和可借用的方法 | pstack 能贡献什么 | 本仓证据与剩余问题 |
| --- | --- | --- | --- |
| 01 问题发现 | [英国政府服务手册](https://www.gov.uk/service-manual/agile-delivery/how-the-discovery-phase-works)允许调查后停止建设。先查用户现有做法和约束 | `in-your-own-words` 区分现象与原因猜测 | **有入口**。[访谈](../../../skills/workflow/aes-interview/SKILL.md)分开用户方案和意图假设。待查下一次真实提案能否在入口已够用时建议不开发 |
| 02 需求与验收 | [IEEE 需求章](https://ieeecs-media.computer.org/media/education/swebok/swebok-v4.pdf#page=7)区分需求冲突、规约和验收条件 | `sharpen` 找决定性材料 | **有记录**。[#289](../../agents/skill-p1-acceptance.md#预设入口一致性)保留两种合法行为。下一次改需求时，验证旧计划与相应断言一起失效 |
| 03 获取与供应 | [ISO 生命周期](https://www.iso.org/standard/90219.html)把供需双方纳入范围。[开源许可指引](https://opensource.guide/legal/)提醒先查可用权限 | `blast-radius` 找下游使用者 | **有入口**。[上游分层](../../agents/skill-upstream-sync.md)已有委托、保留副本与自研取舍。抽一个来源停更的场景，检查谁决定继续固定版本、替换或退役 |
| 04 工程经济 | [SEI CBAM 成本收益分析法](https://insights.sei.cmu.edu/documents/670/2001_005_001_13916.pdf#page=11)把架构选择与收益、成本、资源约束放在一起 | `benchmark-checklist` 审核测量口径 | **待调查**。[本仓选型](../../software-factory/patterns.md#选择已有能力)有维护代价判断。未取得同类任务的使用频次、返工和维护记录。先观察决定会随哪个假设反转 |
| 05 架构决策 | [SEI ATAM 架构权衡分析法](https://resources.sei.cmu.edu/asset_files/TechnicalReport/2000_005_001_13727.pdf#page=33)找影响多个质量目标的决定与敏感条件 | `architect` 比较数据和接口，`prototype` 排除方案 | **有记录**。[并发限制回放](./concurrency.md)比较同一场景中的超额与等待。下一次真实提案仍需跟踪用户取舍与集成结果，见[架构记录](../../adr/README.md) |
| 06 数据兼容 | [DORA 数据库变更管理](https://dora.dev/capabilities/database-change-management/)把变更纳入版本管理。[Amazon 回退实践](https://aws.amazon.com/builders-library/ensuring-rollback-safety-during-deployments/)核对版本兼容性 | `statechart` 表达状态，`blast-radius` 查旧数据 | **有入口**。[联接迁移](../../agents/skill-installer.md#从旧联接迁移)有备份、续跑与核对。借用版本兼容问题检验文件回执。这里没有假定项目使用数据库 |
| 07 交互与可访问性 | [W3C WCAG 2.2](https://www.w3.org/TR/WCAG22/)的 2.1.1 与 2.4.7 分别检查键盘操作与焦点可见性 | `visual-parity` 固定界面状态做对照 | **有记录**。[#289](../../agents/skill-p1-acceptance.md)覆盖隐藏选择、取消和部署结果。这份记录未证明只用键盘也能发现隐藏选择并安全退出 |
| 08 生产组织 | [Team Topologies 团队协作模型](https://teamtopologies.com/key-concepts-content/team-interaction-modeling-with-team-topologies)先查实际通信关系。[DORA 小批量](https://dora.dev/capabilities/working-in-small-batches/)缩短反馈时间 | `swarm` 分工，`multi-phase-plan` 排依赖 | **有记录**。[历史复盘](../../retrospectives/aes-worktree-board-multi-agent-orchestration-retrospective-2026-08-24.md)曾发现协调状态依赖上下文。不能据此认定现版仍坏。下一轮在交接处中断，检查漏领、重复执行和最终集成 |
| 09 环境与工具 | [OpenAI 工程支撑实践](https://openai.com/index/harness-engineering/)把项目知识和反馈留在执行环境 | `create-verification-skill` 连接操作和证据 | **有入口**。[启动标准化](../../../skills/workflow/aes-standardize-repo/SKILL.md)要求实跑安全动作。仍要让陌生执行者从项目首页找到它，记录首次求助点 |
| 10 实现与评审 | [Google 小变更](https://google.github.io/eng-practices/review/developer/small-cls.html)降低评审复杂度。[评审标准](https://google.github.io/eng-practices/review/reviewer/standard.html)关注整体代码健康 | `tdd` 先暴露失败，`correct` 消除复发条件 | **有入口**。[项目评审](../../agents/skill-review.md)按后果定风险。拆小后若各步均通过，仍须在合并版本核对跨入口承诺 |
| 11 配置与集成 | [DORA 目录](https://dora.dev/capabilities/)把版本控制、持续集成、测试数据和自动部署分开考察 | `shipping` 追踪候选变化 | **有记录**。[#288](../../agents/skill-p1-acceptance.md)有 Windows 结果。[工作流](../../../.github/workflows/ci.yml)列出 macOS。配置存在仍缺对应实机结果 |
| 12 用户结果 | [Anthropic 智能体评测](https://www.anthropic.com/research/demystifying-evals-for-ai-agents)区分动作记录与环境终态 | `maintain-verification-skill` 比对功能说明和实际驱动 | **已见失效**。[浏览要求](../../../.agents/skills/verify-skill-manager/features/browse-catalog.md)包含列表或套装区域。[驱动](../../../.agents/skills/verify-skill-manager/run-verify.mjs)主要等标题。下一次应在每个必经页检查目标内容 |
| 13 检查质量 | [Google 变异测试](https://research.google/pubs/practical-mutation-testing-at-scale-a-view-from-google/)筛选有意义的错误，避免把无效变更计为漏报 | `eval` 控制对照，保留失败样本 | **有记录**。[历史回放](../../software-factory/practice.md#已有检查足够时直接复用)中 B、C 撤去保护会触发预期失败，A 没有做等价撤除。不能把这三项都记为同等强度 |
| 14 发布控制 | [Google 分批发布](https://sre.google/workbook/canarying-releases/)比较候选与对照，观察扩大影响前的信号 | `shipping` 检查当前证据与依赖 | **有入口**。[分享包测试](../../../tests/skills/test-public-release-bundle.mjs)可验证解压后使用。离线分发先验证指定宿主组合。无流量对照时不声称线上灰度已通过 |
| 15 运行可靠性 | [Google 错误预算示例](https://sre.google/workbook/error-budget-policy/)把可靠性目标和发布策略关联 | `runtime-forensics` 观察实际实例 | **有记录**。[#287](../../agents/skill-p0-acceptance.md)区分来源丢失、未知、错误和恢复。持续服务才需另定观察窗口、用户成功比例与暂停权。不能直接照搬示例阈值 |
| 16 事件恢复 | [Google 事件分工](https://sre.google/static/pdf/Anatomy_Of_An_Incident.pdf#page=38)明确协调和通信。[Cloudflare 事故](https://blog.cloudflare.com/18-november-2025-outage/)展示配置产物也会传播故障 | `pause-safely` 保存状态，`session-pickup` 复核前提 | **有入口**。[上游恢复](../../agents/skill-upstream-sync.md#失败恢复)说明异常与强制终止。补测恢复后原受影响使用者能否继续，避免只核对锁文件 |
| 17 维护退役 | [英国政府退役指南](https://www.gov.uk/service-manual/agile-delivery/retiring-your-service)要求说明替代路径、通知和数据去向 | `blast-radius` 找外部消费者 | **有入口**。[安装测试](../../../tests/skills/test-install-skills.mjs)覆盖退役副本清理。[生命周期](../../agents/skill-release.md)控制默认安装。仍需查外部调用者、定制数据与支持退出安排 |
| 18 安全与隐私 | [NIST SSDF 安全开发框架](https://csrc.nist.gov/Projects/SSDF)覆盖开发过程。[SLSA 1.2 产物核验](https://slsa.dev/spec/v1.2/verifying-artifacts)要求核对来源预期。[NIST 隐私框架](https://nvlpubs.nist.gov/nistpubs/CSWP/NIST.CSWP.40.pdf#page=11)覆盖处理与处置 | `blast-radius` 辅助盘点影响范围 | **有入口**。[公开扫描](../../../scripts/check-public-sanitization.mjs)和[包边界](../../../config/public-release.json)各管一部分。待查来源信任、日志保留和撤销路径。公开包排除了文件，Git 历史仍可能包含它 |
| 19 智能体授权 | [DORA 的 AI 能力实践](https://cloud.google.com/blog/products/ai-machine-learning/from-adoption-to-impact-putting-the-dora-ai-capabilities-model-to-work)关注组织政策和环境。[Anthropic](https://www.anthropic.com/research/demystifying-evals-for-ai-agents)按任务评测模型与工具组合 | `pause-safely` 保留停止点 | **有入口**。[授权原则](../../software-factory/principles.md#分别判断能力和授权)和[技能评测](../../../skills/workflow/parking-skill-creator/SKILL.md)已分开。需在同一任务改变权限或撤销授权，验证实际副作用 |
| 20 交付度量 | [SPACE 开发者生产力度量](https://www.microsoft.com/en-us/research/publication/the-space-of-developer-productivity-theres-more-to-it-than-you-think/)要求多维判断。[METR 后续说明](https://metr.org/blog/2026-02-24-uplift-update/)指出自选参与和计时偏差 | `benchmark-checklist` 排查遗漏和波动 | **待调查**。[度量规则](../../software-factory/evolution.md#怎样知道指南在起作用)定义了分母。尚缺同类任务中评审等待、返工、人工负担和用户结果的联合记录 |
| 21 组织学习 | [Basili 经验工厂](https://www.cs.umd.edu/~basili/presentations/1SELpersp.SEKE99.pdf#page=11)把项目交付和经验整理分工，按新环境调整经验 | `reflect` 分流经验，`correct` 改回项目 | **有记录**。[写作工具试验](./transfer.md#五用相同回执回答两个问题)证明题目可区分。下一次需换陌生执行者和未公布答案的任务，分别检验指导与实际入口的收益 |

## 反查地图是否漏项

以下按原始目录反查。左栏 SWEBOK 使用章号。DORA 编号由本次按公开目录标题出现的先后顺序编排，仅用于复查这个版本。中栏为中文概括，右栏为地图编号。重复落点表示同一项能力借用了不同知识。这里检验主题去向，不计算成熟度或覆盖率。

| 来源与位置 | 主题 | 地图落点与取舍 |
| --- | --- | --- |
| SWEBOK 1 | 需求 | 01、02、07，区分用户困难和确认后的范围 |
| SWEBOK 2、3、4 | 架构、设计、构造 | 05、06、07、10，分别看跨模块约束和具体行为 |
| SWEBOK 5、12 | 测试、质量 | 12、13、14，检查方法也需要接受评审 |
| SWEBOK 6、7、8 | 运行、维护、配置管理 | 06、11、14 至 17，包含退出后仍需保留的资料 |
| SWEBOK 9、10、11 | 管理、过程、模型与方法 | 05、08、20、21，按问题选择过程和表达形式 |
| SWEBOK 13、14、15 | 安全、职业实践、经济 | 03、04、08、18 至 20，保留职业责任与决策权 |
| SWEBOK 16、17、18 | 计算、数学、工程基础 | 05、06、10、13、20 的分析工具。例如用状态转换找重试反例，用分母检查误报。基础学科不单设交付阶段 |
| DORA 1、2、13 | 智能体可用的内部资料、组织使用政策、数据质量 | 06、09、18、19，能读取和有权使用分开判断 |
| DORA 3、4、5、7、8 | 可维护性、持续交付、持续集成、数据库变更、部署自动化 | 06、10、11、14、17 |
| DORA 6、18、28 | 客户反馈、业务决策所需监测、以用户为中心 | 01、02、07、15、20 |
| DORA 9、10、11、20 | 文档质量、工具选择权、灵活的基础设施、平台工程 | 03、08、09、21，先排除入口不可发现 |
| DORA 12、14、15、26、32 | 组织文化、满意度、学习文化、领导方式、身心健康 | 08、20、21 只能观察部分信号。领导方式、心理安全和团队感受需要访谈，仓库记录不足 |
| DORA 16、30、31、33、34 | 松耦合团队、工作流可见性、可视化管理、在制品限制、小批量 | 08、11、20，复查交接、等待和返工 |
| DORA 17、19、21、22 | 监测与可观测性、全程安全、主动故障通知、变更审批 | 14 至 16、18、19 |
| DORA 23、24、25、27、29 | 团队实验、测试自动化、测试数据、主干开发、版本控制 | 06、11 至 13、21，不改变本仓分支约定 |

从生命周期另查两端。ISO 摘要中的构想对应 01、02，获取和供应对应 03、18，开发对应 05 至 13，运行与支持对应 14 至 16，维护和退出对应 06、17。04、19 至 21 可影响多个阶段。若用它评估硬件、受监管行业或多组织采购，还要另查适用标准、合同和责任主体。

## 回退与退役演练

2026-12-19 在 Windows、Node.js 24.19.0 下验证 06、16 和 17。借用 [AWS 回退实践](https://aws.amazon.com/builders-library/ensuring-rollback-safety-during-deployments/)中的旧版本读取问题。使用 [5b31cee](https://github.com/parkth1026/parking-agents/commit/5b31cee) 的复制安装器和本仓当前实现。脚本中的 v1、v2 表示示例技能版本，和安装器提交号分开记录。

在包含该提交的完整仓库根目录运行以下命令。第一条从 Git 提取三份旧模块到临时目录。它给两个模拟宿主安装同一个示例技能，只对第一个执行更新、恢复和归档。无须安装 npm 包。第二条复跑安装器原有回归。

```sh
node docs/research/software-factory/replay-lifecycle.mjs
node --test tests/skills/test-skill-install-copy.mjs
```

按[五项输出对应的状态](../../software-factory/practice.md#怎样确认旧版还能工作)核对。第一次试验误用 `repair`，安装器拒绝了没有受管文件改动的副本。保留这个反例。改用 `update` 并显式要求备份，依次核对新旧版本、过期恢复、原始回执、退役数据和相邻副本。原有回归本次 58 项通过。这里没有证明生产服务恢复时间、外部消费者迁移或其他操作系统的兼容性。

## 怎样推翻本轮推荐

**情形一，用户只需确认首页能显示。** 首页内容可见就能回答这个问题。强制访问其他页面会误拒合法实现。若承诺包括离开并返回，就必须查离开的事实。若承诺包含操作成功，再查操作结果。详见[原导航实验的适用范围](transfer.md)。

**情形二，用户从版本更新改为只补缺失项。** 保留旧版从故障变成正确结果。此时重新评估 02、05、12，核对预览与实际写入。无需新增发布系统。若改成允许移除多余副本，重新检查 06、16、18 的备份和授权。

**情形三，首个项目已有可靠工具。** 给出入口即可完成时，记录复用。若下一项目没有相同的业务终态，沿用调查办法，替换判据。只有当不同执行者在新任务中重复遇到同一种决策缺口，才讨论是否把这一步交给技能。

## 复查与更新

从仓库根目录运行以下只读命令。先查两个表的编号是否一致。再按上表逐项比对 IEEE 目录和 DORA 标题。外部目录增删后先说明版本差异，保留原记录。结构检查无法证明含义相符。

```sh
node --input-type=module -e "import {readFileSync} from 'node:fs';import assert from 'node:assert/strict';for(const d of ['docs/software-factory','docs/research/software-factory']){const text=readFileSync(d+'/capabilities.md','utf8');const ids=Array.from(text.matchAll(/^\| (\d\d) /gm),m=>Number(m[1]));assert.deepEqual(ids,Array.from({length:21},(_,i)=>i+1));console.log(d,ids.length)}"
```

当新任务暴露一项独立决定时，先找能推翻旧规则的实例。能由原行解释时只补边界。若责任人、要保护的结果和验证办法都不同，再增加一行。新增来源和项目收益分别按[方法评审](../../software-factory/evolution.md)处理。
