---
title: pstack 工程设计与 Lauren Tan 的实践依据
audience: 工程 Agent、技能作者与技术评审
as_of: 2026-12-05
upstream: cursor/plugins
plugin_version: 0.15.51
repository_commit: a19705b938adff9da71d626b13e8c7901370f8ef
plugin_tree: defc4895e1ba72b7192d051a9560ee9d0c6ad363
scope: 源码与版本历史分析、作者一手材料核对、watch-pr 局部策略测试
---

# pstack 工程设计与 Lauren Tan 的实践依据

**结论。** pstack 把资深工程师每天要做的几类判断交给 Agent 执行：怎样弄清意图，什么观察能排除一个解释，谁来检查改动，以及失败时该退回哪一步。它最重要的工程资产是项目自己的验证能力。一个新启动的 Agent 能亲自操作产品，认出正确实例，拿到修改前后的差异，并把证据留给下一位复核者。有了这个条件，增加并行任务才有机会增加可交付的结果。作者也记录了反例：能修好眼前的问题，仍可能交出维护成本很高的代码。 [A1][A1] · [A2][A2] · [P2][P2] · [P5][P5]

**使用本报告。** 查动机读第 1 节，查机制和适用条件读第 2—4 节，做评审读第 5—7 节。A 表示作者文章、署名演讲或本人样例，P 表示该快照的源码，H 表示变更记录。带“分析”或“建议”的文字是本报告的归纳。P 链接固定到上述提交，可从本地插件目录打开同一相对路径。人类阅读版见[配套 HTML](report.html)。

## 1. 作者为什么这样设计

| 来源与时间（2026 年） | 她碰到的问题或观察 | 她采取的做法，以及今天能找到的对应物 |
|---|---|---|
| 05-25，《How I Use Cursor》 | 她做过工程管理，也做过自己的 Agent 编排工具。新同事能通过入职培训继承团队习惯，Agent 换一次对话却容易丢失这些经验。多个会话同时写代码后，人要检查的东西反而更多。 | 把日常反复纠正的行为编成可复用技能。调试时要求提出多个解释并逐个排除，入口负责选剧本。她在面试项目里就试过按任务切换模型，并喜欢让不同模型互相审查。 [A1][A1] · [P2][P2] · [P12][P12] |
| 06-24，《Loops You Can Trust》 | 刚到 Cursor 就要排查 Agents Window 性能，Electron 有时在一次性能采样结束前便因内存问题崩溃。模型给出笃定的解释，她却看不到相应观测。她之前为 React Compiler 做过工具实验，想让 Agent 获得工程师能看到的诊断信号。 | 她做了内部的 `/control-glass`，让 Agent 可以启动开发版、驱动界面、获取 CPU profile 和堆快照，同条件重测。公开插件把这种做法推广为每个项目可生成的 `verify-<app>`。Glass 是作者内部经历。 [A2][A2] · [P5][P5] |
| 06-24，同文 | 多个开发实例共享进程、端口、用户数据，会互相干扰。隔离后改动能工作，她仍得退回质量差的代码。她借用 Andy Grove 对早餐生产线“限制步骤”的分析，把人工复现和验收视为自己当时的瓶颈。 | 第一层隔离运行状态，第二层提高单次任务的设计和验证质量。评估能否扩大并行时，要看谁还在等待谁、哪一种缺陷会流到下游。 [A2][A2] · [P8][P8] · [P10][P10] |
| 08-12 工作坊、08-31 指南第一篇 | 仅给 Agent 一个启动命令，它还得反复猜按钮在哪、哪些条件会让功能不可达。作者在工作坊把逐步授权称为 Agent trust curve。 | 验证驱动提供操作能力；Feature Map 按用户视角保存入口、动作与可见结果。她将地图称为可共享的压缩记忆。个人仓库 Atlas 提供虚构应用的地图示范，明确省略 CLI 实现；该样例不能充当生产测验。工作坊 08:35、20:04、26:34 分别讨论功能地图、评测和云端扩展。 [A3][A3] · [A5][A5] · [A7][A7] · [P7][P7] |
| 09-09，指南第二篇 | 她在 Cursor 调查虚拟列表故障时，新对话又从头搜。设计 Dune 客户端框架时，她先写一篇供调用方使用的教程，第一稿把教程、参考、操作指南和架构说明混在了一起。 | 前一个问题催生了对会话检索的需要；后一个让她先做 `/technical-writing` 再写教程。她还让 Agent 用自己的话复述含噪的反馈，好尽早发现误解，也给 Agent 留下提出其他实现的余地。 [A4][A4] · [P40][P40] · [P41][P41] |
| 11-11，AI Engineer CODE 主题演讲 | 如果代码库本身提供了容易模仿的坏示例，给新 Agent 写一段提醒的约束力很有限。她把时间优先投向代码设计、静态检查，再叠加运行验证和形式验证。 | 将错误写法变得难以表达，让工具在违反约束时指出替代做法。1:03:27 开始讲约束层次，1:11:28 讲运行观测，1:12:14 讲 TLA+ 与 Lean 的探索。她将形式验证描述为仍在尝试的附加手段。12 月仓库进一步加入 `no-prose`。这两项证据说明方向一致，不能仅凭先后顺序推定提交的直接动因。 [A6][A6] · [H3][H3] · [P20][P20] · [P23][P23] |

**一个真实的反例。** 她回顾从 SCSS 迁移共享 UI 到 StyleX：一次 PR 接近 40 万行，其中不少是生成的验证证据。计算样式和所采集状态的像素对得上，内部试用仍发现层叠顺序、外部调用者使用全局类名、`!important` 优先级冲突。后来一次只选一个叶组件，删类前检查消费方，并跨主题、交互状态保存对照，让另一位 Agent 查看媒体。这里最值得保留的是失败的含义：原有证据对已观察状态成立，遗漏的是状态之间及组件之间的依赖。行数和结果均为作者自述。 [A2][A2]

**关于产量。** 8 月指南自述每月约 2,000 个 PR，9 月 21 日发帖自述上个月约 2,500 个。两次陈述有各自的时间和措辞，本文没有对应的内部 PR 台账、回归率基线或对照组。可以用来理解她为何在意人工审核容量，不能用来估算安装插件后的收益。 [A3][A3] · [A8][A8]

## 2. 插件究竟把什么交给了谁

本地参考为 `G:\GIT\AI_WorkFlow_ref\0.skills\cursor-plugins\pstack`。两个清单均为 0.15.51。Cursor 清单注册 `./skills/` 和 `./agents/`。直接计数得到 **60** 个顶层技能，其中 **24** 个是 `principle-*`，另 **36** 个是其他技能；`poteto-mode/playbooks/` 下 **22** 个 Markdown 剧本；`agents/` 有 **2** 个定义。剧本嵌在技能里，Benny 的三个内嵌技能也在另一目录，均未计入 60。 [P0][P0] · [P1][P1] · [P2][P2] · [P17][P17]

| 构件 | 谁使用，何时读 | 决策和产物 |
|---|---|---|
| `setup-pstack` | 操作者配置宿主时 | 按预算与角色配置模型。具体型号属于快照默认值；同一个生成、判断或验证角色可以被重新配置。 [P33][P33] · [P25][P25] |
| `poteto-mode` 与剧本 | 人点选模式，当前对话根据意图装入匹配文件 | 先复述目标及最小改动，把任务映射到调查、开发、优化、交付等不同剧本。大型、跨域、无人值守或无合适剧本的任务可交 `figure-it-out` 设计阶段、终止条件与证据。宿主和模型执行这些 Markdown 约定。 [P2][P2] · [P4][P4] |
| 原则叶文件 | 路由入口给出触发条件，作出选择前读相关叶文件 | 入口要求说明“哪条原则改变了哪个决定”。例如两个共享同一前提的修复都失败时，先写出前提，再做能把两种解释分开的观测。 [P2][P2] · [P30][P30] |
| `poteto-agent`、`comment-sicko`、`worker.md` | 父会话直接委派，或专门技能建立评审角色 | 前者承担工程子任务，后者专查注释。新 worker 的第一行指向绝对路径的 `worker.md`，约定会继续传给它的子任务。父会话读 diff、复核结果、自己作总结。这样换会话后仍能知道为谁工作、什么情况值得阻塞。 [P0][P0] · [P2][P2] · [P3][P3] · [H2][H2] |
| 项目生成物与确定性脚本 | 在真实项目验收或跟进 PR 时 | `verify-<app>`、功能地图属于目标项目；`watch-pr` 实现查询和状态策略，`statechart` 把形式工具的输出做成人能读的图。阅读提示和运行工具是两个不同强度的证据。 [P5][P5] · [P23][P23] · [P26][P26] |

### 24 条原则各自试图改变哪类选择

以下按入口的五组归纳。组中的条目是仓库原则的中文释义。

| 组别 | 原则覆盖面 | 实际决策举例 |
|---|---|---|
| 核心（10） | 最小改动、先定基础数据结构、从第一性原理重做、检验共同前提、先删后加、降低阅读负担、面向最终结果、用户体验优先、试遍有意义的方案、造可复用工具 | 迁移时先做一例，弄清转换规则，再把机械步骤写成可重跑的转换器和检查器。 [P2][P2] · [P35][P35] · [A2][A2] |
| 架构（6） | 领域建模、边界约束、类型约束、幂等操作、先迁移调用方再删旧 API、先拆共享状态再考虑串行化 | 为每份状态指定一个所有者；命令可能重试时，明确重复执行后的终态。并发任务共用同一资料目录时先处理所有权。 [P2][P2] · [P8][P8] |
| 验证（5） | 证明产物有效、定位根因、分成可验证的单元、测试外部行为、解释测量值 | 用两个假想修改衡量测试：用户行为错了应失败，只改内部实现应继续通过。对性能结论另查瓶颈、错误数、测量边界和噪声。 [P2][P2] · [P31][P31] · [P32][P32] |
| 委派（2） | 节省主会话上下文、可逆工作自主推进 | 大量调查交给 worker，父会话保留文件指针、结论和裁决；权限与不可逆动作仍受宿主及当前任务约束。 [P2][P2] · [P3][P3] |
| 元原则（1） | 把反复教训编码进结构 | 能用类型或 lint 表达的约束，由工具执行；确实需要判断的，才保留文字并举出具体失败例。 [P22][P22] · [P20][P20] |

## 3. 按问题类型选择工作方式

| 手头的未知 | 读取入口 | 需要交回的证据 | 最容易误用的地方 |
|---|---|---|---|
| 当前行为怎么实现？当初为何这么做？ | `how`、`why`，需要讲清时用 `teach` | 前者追源码与运行路径，后者查引入及后续改动的提交、PR 讨论，标出推断和缺口 | 从现在的实现倒推作者原意；把早期文章提及的每一种连接器都说成当前必需品。 [P34][P34] · [P28][P28] · [A4][A4] |
| 产品意图清楚，实现形状未定 | `architect`、Prototype、Multi-phase plan | 追踪受影响系统，画出两种类型、签名和模块边界，按状态归属、调用者负担取舍；能用小原型裁决的分歧先跑。多 PR 计划记录依赖、验收和落地次序 | 提前写死实现；对没有可运行对象的抽象想法反复发起评审。 [P8][P8] · [P29][P29] · [A4][A4] |
| 多个人做同一题，各有优点 | `arena` | 同题独立候选、预定标准、交叉评判；主会话读完各稿，选基础方案，吸收其余可验证优点再复核 | 只按模型声望选稿。评审模型不可用或候选缺席要如实记载。 [P9][P9] |
| 多个范围都须覆盖，或明确要竞速 | `swarm` | 预先定分片或竞速规则、交付物、版本及测量方法；按声明规则汇总。覆盖任务必须交代缺片 | 把先回来的一个 PASS 当作全量覆盖。缺 SHA 或口径时重派一次，再缺即记缺口。 [P10][P10] |
| 已有改动可能违背意图 | `interrogate` | 审查者独立尝试打破已声明行为；协调者重跑命令，按根因合并确证发现，报告剔除项；只交发现 | 从几份审查里选“最好的一份”会丢掉互补缺陷。复现失败或与任务意图无关不能当作缺陷成立。 [P11][P11] |
| 某功能坏了，或某指标要持续改善 | Bug fix、Hillclimb、`benchmark-checklist` | 缺陷先复现、排除解释，再回同一入口验证。优化先验证测量方法能分辨工作负载，冻结后一次一假设，超过噪声且回归通过才保留 | 仅凭 diff 宣布修复；改测量方法制造进步；把一次偶然快值当趋势。 [P12][P12] · [P13][P13] · [P32][P32] |
| 长任务、交接或落地 | Autonomous run、`show-me-your-work`、Babysit、Shipping | 退出条件、能唤醒任务的事件、只追加的决定日志；交付时由独立验证者核对父版和当前补丁，向仓库服务回读已合并状态 | Babysit 解决冲突、讨论、CI，仅到可合并；Shipping 才处理合并。队列接受请求与合并到主干是不同状态。 [P15][P15] · [P16][P16] · [P38][P38] · [P14][P14] |

**并行性的边界。** 设计比较允许选一个基础方案，缺陷审查必须取可复现发现的并集，功能覆盖必须逐片收齐。三者可以调用相似模型，正确的汇总算法却不同。跨供应商评审能增加视角；相同错误需求、相同夹具或相同失真的观测仍会使所有人一致出错。这后一条是分析。 [P9][P9] · [P10][P10] · [P11][P11]

## 4. 验证基础设施如何运转

1. **查仓库。** 找用户真正接触的 UI、CLI、API 等入口，确定启动命令、种子数据、权限、可观测副作用、并行实例能否隔离。已存在的驱动优先复用。 [P5][P5]
2. **生成并试跑。** 每个项目具备 Launch、Doctor、Drive、Evidence、Cleanup 等说明；附脚本就要说明调用方式。Doctor 确认操作的是目标实例，Drive 从公开入口操作，Evidence 同时留动作和结果，Cleanup 后检查证据仍在。生成器至少真实走通一个已映射功能。剩余条目尚待逐项运行。 [P5][P5]
3. **描述用户行为。** 以仓库提供的 Notes 搜索举例，输入正文关键词 `budget` 应找到 `Quarterly plan` 并显示命中摘要。按 `/` 能否打开搜索还取决于焦点是否在可编辑控件。检查真实结果列表，就能区分“对话框弹出了”和“用户找到了笔记”。这是文档示例，本研究没有运行 Notes。 [P7][P7]
4. **维护这套工具。** `maintain-verification-skill` 要求读源码后仍实际驱动功能。分清说明过期、驱动失效、产品损坏。前两类修补后重跑；产品问题单独交回。遇到不可达功能要记录尝试过的入口及缺失前提。 [P6][P6]
5. **补上难以枚举的状态。** 真实 UI 证明特定条件下发生了什么。并发、重试或协议状态过多时，单独定义性质、模型范围和实现对应关系。TLA+/TLC 可给违反性质的执行路径，Lean 可检查定理与依赖；`statechart` 显示证明缺口或未检查规则。抽象模型与产品的一致性依然需要单独支持。 [P23][P23] · [P24][P24] · [A6][A6]

**从“可合并”到“已交付”。** Shipping 为每个 PR 指定独立于作者的验证者，在父版本和当前版本上驱动用户路径，给出 `PASS`、`PASS+NOTES` 或 `FAIL`。依赖栈只合并从底部开始连续通过的段；若中间一层缺证据，上层即使通过也需等待或重新证明它可独立落地。变基后检查补丁是否仍等价，最后回读确已合入目标主干。这样裁决绑定到被测对象。 [P14][P14]

## 5. 完整走读一条真实存在的工作流：Benny

这是静态控制流走读。Benny 是需要在目标仓库配置的两条 Cursor Automations。安装 pstack 后，这些模板处于休眠状态。它给出了一个少见的答案：收到报告后，什么时候应当结束任务，并且不产生任何新补丁？ [P17][P17] · [P18][P18]

| 阶段 | 判定条件 | 通过与中止各意味着什么 |
|---|---|---|
| Slack 反馈 → 分流 | 冻结来源频道、根线程，仅接收指定分流身份在该线程发布的唯一标记 | `bug` 或 `performance` 才进入复现；其他分类、不可信来源、超时或标记冲突终止。 [P18][P18] |
| 检查归属 | 已有人负责？有具体验证对象？ | 有负责人而无产物就停。已有 PR 或提交，就比较修复前后，不另开竞争补丁。 [P18][P18] · [P19][P19] |
| 真实复现 | 控制适配器驱动真实 UI，相同特征症状出现两次 | 证据要区分这次缺陷与相似症状；内部状态检查可佐证，不能靠注入直接制造结果。复现不成立则不能开始自写修复。 [P18][P18] |
| 复核或修复 | 已有补丁时，同一环境下在旧版本复现两次，再于新版本走相同路径两次 | 旧版不复现或新版无法运行，判定不确定；新版仍有症状，判定修复不足。无既有补丁且小范围修复符合条件时，验证前后结果及相关行为后开草稿 PR，此流程到此为止。 [P18][P18] · [P19][P19] |

**分析。** “已有修复经验证”“证据不足”“有人正在处理”都是有价值的结束方式。若奖励函数只是“本轮必须交出 PR”，Agent 会有动力重复劳动，甚至倾向把难以复现的问题改写成容易通过的测试。Benny 的专用草稿 PR 约定与普通 worker 的 ready PR 约定也表明，复制某条规则时必须保留它所属的工作流。 [P3][P3] · [P18][P18] · [P19][P19]

## 6. 技能靠什么持续改进

- **从小实验追到发布记录。** 5 月 23 日合并的初版含 10 个工作流技能、17 个原则和 1 个子 Agent。5 月 26 日的 #88 给调试剧本补上逐轮排除假设的方法。PR 报告用“重复折扣”和“缓存键碰撞”两道有干扰项的题做盲试，候选均找到根因，且保留原测试。这是作者记录的小样本结果；本报告没有独立重跑该实验。[初始 PR #73](https://github.com/cursor/plugins/pull/73) · [调试实验 #88](https://github.com/cursor/plugins/pull/88)

- **让经验能迁移。** 10 月变更 #633 把四条原则从“使用或禁止某种具体手法”改写成判断方法。其中测试原则通过两个相反的改动检查测试的辨别力。若未来换断言库，判断依然能用。 [H1][H1] · [P31][P31]
- **明确什么必须传下去。** 11 月变更 #1249 缩短原则和剧本，删除常规 `architect` 的五阶段与固定模板；较大或争议设计仍可进入 `arena`。同一变更引入 `worker.md`，因为显式调用的上级技能不会自动变成子 Agent 的上下文。9 月指南曾提 23 个剧本；该次删去 Orchestrate 后，本地实数为 22。 [H2][H2] · [A4][A4] · [P2][P2] · [P3][P3]
- **按决定是否做得出来评价输出。** `ketchup` 曾限制摘要 150 词，导致模型把多个等待裁定的 PR 压成一个数字。#692 记录了去掉固定上限、让每个待决项各自列出链接、变化、风险和建议的原因。对操作者而言，节省阅读时间也必须保住作决定所需的信息。 [H4][H4]
- **让技能本身接受检验。** 12 月变更 #1422 的 `no-prose` 先逐条分解规则。代码已经表达的删掉，可以强制执行的改写成类型、lint 或测试，并用真实违规验证能拦住；无法编码的才保留。需要验证剩余文字价值时，用盲法消融，在同样任务上比较保留和删减版本。Eval 剧本要求事先固定判据、对照、排除规则，优先确定性测量，必要时才加裁判；比较次序互换，检查候选是否读过正确版本及是否串组。简单机械修复不必套完整评测。 [H3][H3] · [P20][P20] · [P21][P21]
- **复盘与生效分开。** `reflect` 从本次会话找在未来仍成立、且会改变行动的规则，列出采纳、拒绝和待办，修改前等确认。`automate-me` 则从多次工作习惯中提取个人模式。插件允许定制，其中的模型偏好和操作权限需要目标项目重新决定。 [P27][P27] · [P37][P37] · [P33][P33]

## 7. 复用决策与证据边界

**分析。** 如果要把理念迁到另一套 Agent 工作流，可以用下面三个问题推翻一项草率的迁移决策。

| 可证伪的问题 | 判别方法 | 不满足时可保留什么结论 |
|---|---|---|
| 已经有截图，是否足以覆盖该承诺？ | 为同一场景故意准备一个会骗过截图的情况，例如搜索返回正确行但实际不能打开，或主题切换后失效。检查当前验证能否区分。 | 只能确认该帧的外观。增加可读回的副作用、交互状态和消费方检查。 [P5][P5] · [P7][P7] · [A2][A2] |
| 增加 Agent 会不会提高可交付吞吐？ | 区分“提交了多少候选”和“多少独立验收通过”；同时记录共享实例冲突、人工复核时间与回退。 | 隔离或验收能力不足时，扩大并发带来的收益未知。多模型一致也不能代替产品证据。 [A1][A1] · [A2][A2] · [P10][P10] · [P14][P14] |
| 新增一段提示能不能减少错误？ | 先检查类型或工具能否阻止真实违规，再把文字做有无对照，在相同任务和模型上盲评。记录缺测、串组和波动。 | 一次成功仅能作观察。区分“规则有效”“规则未被读到”“当前题目不能区分”。 [P20][P20] · [P21][P21] · [H3][H3] |

**移植边界。** 应优先保留目标、观测、失败出口和相互独立的复核；模型名、worktree、自动合并和对外通知取决于宿主及操作者授权。原生 Cursor 可用云 Agent，Claude Code 官方适配把云隔离映射到 worktree，对不可用的 Cursor 专属能力注明跳过；非 Claude 模型可能回退到当前模型，实际供应商多样性需要单独确认。`/deslop` 和 `control-ui/control-cli` 来自配套 cursor-team-kit。模仿术语不能补齐缺失能力。 [P0][P0] · [P2][P2] · [P25][P25]

**核验记录。** 本次读取本地清单、路由、原则、关键剧本、验证生成器/维护器、Benny、适配说明、代表性脚本与提交说明，目录与 HEAD 对照无本地差异。复现计数命令如下，在插件根目录执行。

~~~powershell
git rev-parse HEAD
git rev-parse HEAD:pstack
(Get-ChildItem skills/*/SKILL.md).Count
(Get-ChildItem skills/principle-*/SKILL.md).Count
(Get-ChildItem skills/poteto-mode/playbooks/*.md).Count
(Get-ChildItem agents/*.md).Count
bun test ./skills/poteto-mode/scripts/watch-pr/policy.test.ts
~~~

在 Bun 1.4.2 实跑上述单个策略测试文件，**18 pass，0 fail，54 次断言**。其中一例提供表面全绿的检查列表、底层失败的提交状态和 GitHub 阻塞状态，要求 watcher 返回明确阻塞原因。测试内注入了模拟 reader 和时钟，这个结果只验证脚本在给定输入下的判断。**未运行** Cursor 多模型会话、云端 PR 合并、Benny 外部服务、TLC/Lean 产品证明或真实团队对照实验。源材料里的案例数据、生成器规定的步骤、本次运行结果应分别引用。 [P26][P26] · [P14][P14]

**出处说明。** Lauren 的身份由 GitHub 主页与插件署名交叉核对。四篇 X 长文按原帖 ID 经 FxTwitter 公开读取接口取得文章正文，并核对账号、标题和 UTC 日期；引用链接指向作者原帖。工作坊按主办方页面的章节核验，11 月演讲按活动方逐字稿核验。 [A9][A9] · [P1][P1] · [A5][A5] · [A6][A6]

## 来源索引

### 作者公开材料

- [A1 · 05.25 · How I Use Cursor][A1]
- [A2 · 06.24 · Loops You Can Trust][A2]
- [A3 · 08.31 · The Complete Guide to pstack, Pt. 1][A3]
- [A4 · 09.09 · The Complete Guide to pstack, Pt. 2][A4]
- [A5 · 08.12 · Maven 工作坊与分段索引][A5]
- [A6 · 11.11 · All Code Is Slop (Except Mine) 演讲与逐字稿][A6]
- [A7 · Lauren 的 Atlas 验证样例][A7]
- [A8 · 09.21 · Lauren 的产量自述][A8]
- [A9 · Lauren 的 GitHub 主页][A9]

### 上游变更记录

- [H1 · #633 · 将四条原则从处方改为判断依据][H1]
- [H2 · #1249 · 缩短技能并显式传递操作约束][H2]
- [H3 · #1422 · 引入 no-prose 与盲评控制][H3]
- [H4 · #692 · 修正摘要漏掉待决项][H4]

### 固定版本源码

- [P0 · 插件说明][P0]
- [P1 · Cursor 注册清单][P1]
- [P2 · poteto-mode 路由与原则][P2]
- [P3 · 子任务工作约定][P3]
- [P4 · 新任务的流程设计][P4]
- [P5 · 生成项目验证技能][P5]
- [P6 · 验证技能维护][P6]
- [P7 · 笔记搜索 Feature Map][P7]
- [P8 · 设计比较规则][P8]
- [P9 · 并行候选 arena][P9]
- [P10 · 分工与聚合 swarm][P10]
- [P11 · 独立挑战 interrogate][P11]
- [P12 · 缺陷修复剧本][P12]
- [P13 · 持续优化 hillclimb][P13]
- [P14 · 独立验收与合并][P14]
- [P15 · 决策记录与复核][P15]
- [P16 · 无人值守任务][P16]
- [P17 · Benny 配置说明][P17]
- [P18 · Benny 复现与修复][P18]
- [P19 · Benny 复核已有修复][P19]
- [P20 · 审计规则文字 no-prose][P20]
- [P21 · 提示词与技能盲评][P21]
- [P22 · 把经验编码进结构][P22]
- [P23 · 状态图与证明][P23]
- [P24 · 建立形式验证技能][P24]
- [P25 · Claude Code 适配说明][P25]
- [P26 · watch-pr 策略测试][P26]
- [P27 · 回顾一次会话][P27]
- [P28 · 工程决策溯源 why][P28]
- [P29 · 拆为多 PR 计划][P29]
- [P30 · 反证共同前提][P30]
- [P31 · 测试可观察行为][P31]
- [P32 · 解读测量结果][P32]
- [P33 · 宿主与预算配置][P33]
- [P34 · 信号与运行机制 how][P34]
- [P35 · 让下个执行者复用工具][P35]
- [P37 · 复盘个人习惯 automate-me][P37]
- [P38 · PR 状态跟进 babysit][P38]
- [P40 · 会话检索 recall][P40]
- [P41 · 写作技能][P41]

[A1]: https://x.com/poteto/status/2058975157503570132
[A2]: https://x.com/poteto/status/2069824386283319343
[P2]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/poteto-mode/SKILL.md
[P5]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/create-verification-skill/SKILL.md
[P12]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/poteto-mode/playbooks/bug-fix.md
[P8]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/architect/SKILL.md
[P10]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/swarm/SKILL.md
[A3]: https://x.com/poteto/status/2094457600259842065
[A5]: https://maven.com/p/e23d9c
[A7]: https://github.com/poteto/verification-skill-example
[P7]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/create-verification-skill/references/feature-map-example/search.md
[A4]: https://x.com/poteto/status/2097732320606507506
[P40]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/recall/SKILL.md
[P41]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/technical-writing/SKILL.md
[A6]: https://ai.engineer/code/2026/talks/lauren-tan
[H3]: https://github.com/cursor/plugins/commit/aa9d1dfec8a1e0a24e6cd71fb4f85d8ce66e75cb
[P20]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/no-prose/SKILL.md
[P23]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/statechart/SKILL.md
[A8]: https://x.com/poteto/status/2102050467505430555
[P0]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/README.md
[P1]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/.cursor-plugin/plugin.json
[P17]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/automations/benny/README.md
[P33]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/setup-pstack/SKILL.md
[P25]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/docs/harness/claude-code.md
[P4]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/figure-it-out/SKILL.md
[P30]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/principle-attack-the-premise/SKILL.md
[P3]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/poteto-mode/worker.md
[H2]: https://github.com/cursor/plugins/commit/2f87c854fe3e2fcda44ca86b46ede35aad3c46b7
[P26]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/poteto-mode/scripts/watch-pr/policy.test.ts
[P35]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/principle-build-the-lever/SKILL.md
[P31]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/principle-test-behavior-not-implementation/SKILL.md
[P32]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/benchmark-checklist/SKILL.md
[P22]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/principle-encode-lessons-in-structure/SKILL.md
[P34]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/how/SKILL.md
[P28]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/why/SKILL.md
[P29]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/poteto-mode/playbooks/multi-phase-plan.md
[P9]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/arena/SKILL.md
[P11]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/interrogate/SKILL.md
[P13]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/poteto-mode/playbooks/hillclimb.md
[P15]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/show-me-your-work/SKILL.md
[P16]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/poteto-mode/playbooks/autonomous-run.md
[P38]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/poteto-mode/playbooks/babysit.md
[P14]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/poteto-mode/playbooks/shipping.md
[P6]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/maintain-verification-skill/SKILL.md
[P24]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/create-formal-verification-skill/SKILL.md
[P18]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/automations/benny/skills/reproduce-and-fix-issues/SKILL.md
[P19]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/automations/benny/skills/reproduce-and-fix-issues/references/verify-existing-fix.md
[H1]: https://github.com/cursor/plugins/commit/e5136d82418d2db3165ea1050d17577cd618cc05
[H4]: https://github.com/cursor/plugins/commit/16541c6bc1ed6c8d808b2f78a33364003e82b967
[P21]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/poteto-mode/playbooks/eval.md
[P27]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/reflect/SKILL.md
[P37]: https://github.com/cursor/plugins/blob/a19705b938adff9da71d626b13e8c7901370f8ef/pstack/skills/automate-me/SKILL.md
[A9]: https://github.com/poteto
