# 谁已经做过软件工厂

[软件工厂方法论](README.md) · 2026-12-16 · [本仓对照实验与迁移判断](transfer.md)

**已有可以直接借用的方法。** 若要让项目从别处学到经验，优先读 Basili 团队的研究。若要为仓库选择工程措施，先看 AWS 的评审方法和卡内基梅隆大学软件工程研究所（SEI）的场景分析。若要把选中的做法交给智能体执行，先看 AWS 的 AI-Driven Development Life Cycle (人工智能驱动的开发生命周期，AI-DLC) 和 Stripe 的实践。pstack 提供了大量具体判断，可以拿这些方法逐项检验。

| 我们要解决的问题 | 首选先例 | 建议直接借用的部分 | 项目仍须提供什么 |
| --- | --- | --- | --- |
| 怎样判断一项外部实践值得采用 | [循证软件工程](https://web-backend.simula.no/sites/default/files/publications/Dyba.2005.1.pdf) | 提问、检索、评价、结合本地条件、追踪结果 | 哪个决策会改变，什么后果不能接受 |
| 怎样让下一项目获得经验 | [NASA 软件工程实验室的经验工厂](https://www.cs.umd.edu/~basili/presentations/1SELpersp.SEKE99.pdf#page=11) | 区分项目交付和跨项目学习。经验要随环境一起交回 | 原始反例、例外、负责人和复验机会 |
| 怎样组合不同方法 | [OMG Essence 1.2](https://www.omg.org/spec/Essence/1.2/PDF#page=32) | 分别判断工作各方面到了什么状态。状态可以倒退 | 哪些事实能证明当前状态，谁能改变承诺 |
| 怎样给仓库选措施 | [AWS Well-Architected](https://docs.aws.amazon.com/wellarchitected/2024-06-27/framework/the-review-process.html) 和 [SEI 的架构权衡分析方法](https://www.sei.cmu.edu/library/architecture-tradeoff-analysis-method-collection/) | 围绕具体场景比较风险、收益和待查事实 | 现有工具在哪个样本上失效，谁承受代价 |
| 怎样把选择交给执行者 | [AWS AI-DLC 工程指南](https://github.com/awslabs/aidlc-workflows/blob/a278ff752ef08068e491adaebd191767e4e203d9/docs/harness-engineering/00-overview.md) 和 [Stripe Minions](https://stripe.dev/blog/minions-stripes-one-shot-end-to-end-coding-agents-part-2) | 把工作、执行者和确定性检查分开 | 单一可信入口、输入、授权、实际可执行的步骤 |
| 上线之后怎样认定问题已解决 | [Google SRE](https://sre.google/workbook/canarying-releases/) 和 [OpenAI Performance Factory](https://openai.com/index/how-openai-performance-factory-keeps-chatgpt-fast/) | 比较受影响与未受影响对象，回看原始用户信号 | 真实使用数据、观察窗口、停止条件和恢复责任人 |

上表是本研究的选型建议。原作者各自解决的问题不同。下文区分原始主张、现场记录和我们的取舍。

## 一、最接近系统 0 的先例已有几十年历史

### 先判断外部经验能否改变当前决定

Dybå、Kitchenham 和 Jørgensen 在 [Evidence-Based Software Engineering for Practitioners，第 2 至 3 页](https://web-backend.simula.no/sites/default/files/publications/Dyba.2005.1.pdf#page=2) 提出 Evidence-Based Software Engineering (循证软件工程，EBSE)。它直接回答了我们如何吸收优秀技能的问题。

1. 把困难写成可回答的问题。例子是“对起点与终点相同的导航，检查最终标题能否发现中间页面从未打开”。
2. 先检索已有解法和失败记录。查标准、原始研究、实现、测试、工单与维护者复盘。接着查本仓已有能力。
3. 判断证据是否可靠、差异是否重要、原有条件能否迁移。用同一案例写出的演讲、博文和代码只提供一组现场经验。
4. 结合实际经验、用户目标和现场限制选办法。已有办法满足条件时，记录如何找到它就可以停止。
5. 观察使用后的结果。若仍需人重做，或误拒正常行为，重新检查选择。

这是把论文的方法用于本仓的示例。论文讨论研究与实践怎么结合。它没有提出智能体的测试架构。

**对 meta-skill 的启发。** 可以直接借用这五步来寻找最佳实践。每次还要交付检索到的方法本身、操作例子和失效条件。软件工厂负责维护软件领域的具体经验。两个职责可以共享同一组证据。

### 把经验交给下一项目时，必须带上环境

Basili 团队的 Experience Factory (经验工厂) 让项目团队解决交付问题，让另一项明确的职责分析结果、整理经验、帮助下一项目做适配。[原始讲义第 10 至 12 页](https://www.cs.umd.edu/~basili/presentations/1SELpersp.SEKE99.pdf#page=10)把经验的提炼、调整、表达和传播分开。小团队可以由同一个人承担两项职责，但要分别验收。

团队还给出了两个配套方法。

- [Quality Improvement Paradigm (质量改进范式，QIP)](https://www.cs.umd.edu/users/basili/qip/tsld006.htm) 依次描述环境、设定目标、选择方法、执行、分析、整理可复用经验。对我们最重要的顺序是先描述环境，再选工具。
- [Goal Question Metric (目标、问题、度量，GQM)](https://www.cs.umd.edu/~basili/presentations/1SELpersp.SEKE99.pdf#page=6) 要求从具体角色的目标提出问题，再决定采什么数据。负责人想知道“能否取消人工重复点击”，需要同时知道漏报和误拒。总通过率无法回答这个问题。

**追到失败记录，结论发生了变化。** [实验室 25 年复盘，第 8 至 10 页](https://www.cs.umd.edu/users/basili/publications/proceedings/P94.pdf#page=8)指出，稳定、相近的项目便于比较。组织任务变化会削弱旧经验的适用性。改进必须由真正使用它的组织负责。项目紧张时，额外采集最先受到影响。

因此我们建议，优先用工单、已有测试和发布记录回答问题。每条长期经验要能说出“哪个项目会再用、谁能撤销、什么变化使结论失效”。跨项目只保留可以检验的判断。不要让知识库维护者替项目承担交付决定。

### 多种方法可以围绕同一组事实协作

[Essence 的状态与清单](https://www.omg.org/spec/Essence/1.2/PDF#page=32)允许复查时退回先前状态。[Munich Re 实践记录](https://www.omg.org/news/whitepapers/Munich_Re_Essence_Case_Study-2014-12-01_JP.pdf#page=2)展示了如何逐项比较实践，再为不同生命周期组合它们。该案例由方法相关方提供，可以证明有人这样使用，不能估算平均收益。

在本仓，可以让“目标已确认、软件在特定环境可用、允许发布、用户问题已解决”分别有自己的证据。平台尚未运行时，保留其他平台结论。用户修改承诺时，重评有关证据。这里的四个问题是本地裁剪。Essence 原始规范并没有规定这四项。

[Thoughtworks 技术雷达](https://www.thoughtworks.com/radar/faq)还提示了另一个区别。一项工具在别人那里已经投入生产，我们这里仍可能只适合试用。记录“来源方做到什么”和“我们实测到什么”时应分开写。

## 二、系统 1 需要的是能改变选择的问题

| 遇到什么情况 | 已有做法 | 在具体仓库里怎样用 |
| --- | --- | --- |
| 用户带着一个明确方案来 | [英国政府服务手册的需求探索](https://www.gov.uk/service-manual/agile-delivery/how-the-discovery-phase-works) | 先看用户卡在哪里。现有功能难找时，修入口或说明。没有可改善之处时，给出停止理由 |
| 想检查工程活动是否有缺口 | [Microsoft ISE 工程手册](https://microsoft.github.io/code-with-engineering-playbook/)及[检查清单](https://microsoft.github.io/code-with-engineering-playbook/engineering-fundamentals-checklist/) | 按故障找相关问题，查项目真实做法。缺少清单中的一项只能引出调查 |
| 准备给项目做评估 | [AWS 的架构评审过程](https://docs.aws.amazon.com/wellarchitected/2024-06-27/framework/the-review-process.html) | 与工作负责人核对关键风险。未知项形成待查问题，能解决的问题形成行动。评审者提供选择依据 |
| “可靠”和“快速”说法都对 | [SEI 的质量属性场景](https://sei.cmu.edu/documents/734/2004_005_001_14396.pdf#page=22)与[架构权衡分析](https://www.sei.cmu.edu/library/architecture-tradeoff-analysis-method-collection/) | 明确谁触发、发生什么、作用于何物、处于何种环境、应如何响应、怎样度量。指出哪个决定同时改善一项又损害另一项 |
| 同一个词导致各方判断相反 | [Domain-Driven Design 中的 Bounded Context (限界上下文)](https://martinfowler.com/bliki/BoundedContext.html) | 先看事实由谁维护。“已选预设”和“已装副本”分别归选择记录和目标目录。两者之间需要显式转换 |
| 反复跨团队排队等帮助 | [Team Topologies 的团队交互方式](https://teamtopologies.com/key-concepts) | 首次探索可限时协作。团队缺技能时安排辅导。需求稳定且反复出现时提供自助服务。先检验交接次数是否减少 |

**一个能改变架构选择的例子。** 用户确认导入后，另一位用户改了同名预设。写入时要拒绝过期确认，保留他人修改。只核对导入文件，无法识别目标变化。锁住全部配置能简化一致性判断，却会阻塞无关编辑。只核对即将覆盖项可缩小影响范围，但前提是能完整列举写入对象，还能控制核对与写入之间的并发。

本仓[历史缺陷 C](../../agents/skill-review.md)证明漏掉目标状态会让测试暴露问题。它只覆盖预览后、提交前的一次变化。上段对并发窗口的讨论是架构推演。没有据此宣称当前实现存在新的竞态。

## 三、已经有哪些可复用的智能体工程方案

先按用途看最接近的替代方案。下表中的“借用”指借用已有方法或接口。未安装这些框架，也未验证它们能否在本仓直接运行。

| 需要的能力 | 一手材料与已有做法 | 取舍 |
| --- | --- | --- |
| 选择开发流程 | [GitHub Spec Kit](https://github.com/github/spec-kit/blob/a5f53678faceb3264f7c5ebeb62ef6221eefb652/README.md)给功能、修复、想法评估和自定义流程不同入口。[Superpowers](https://github.com/obra/superpowers/blob/522986dabe61efd8bee711a6ffe30df679cf6195/README.md)把设计确认、计划、测试和执行连接起来 | 需要完整开发流程时先试现成入口。一个已经明确的文字修正无需重新做全套设计 |
| 维护长期行为规格 | [OpenSpec](https://github.com/Fission-AI/OpenSpec/blob/3a369962f6b0345c59a553a38c7d1fe4ffe85aa0/docs/concepts.md)将现行规格与提议中的增删改分开，归档时合并变更 | 多版本、多方并行时值得试。已有唯一契约时先查能否直接表达差异，避免两处各记一份 |
| 调整执行方法 | [AWS AI-DLC v2.12.0](https://github.com/awslabs/aidlc-workflows/blob/a278ff752ef08068e491adaebd191767e4e203d9/docs/harness-engineering/00-overview.md)分开定义阶段、执行角色、适用范围、规则、检查和知识 | 最值得细读的现成实现。先借用职责边界。只有项目确需多种可组合流程时才评估它的运行工具 |
| 给智能体提供工程环境 | [OpenAI 的代码库实践](https://openai.com/index/harness-engineering/)记录了单个超长说明文件的失败。团队改用简短入口、仓内文档、结构检查和运行观察 | 项目已有入口就修入口。可机械判断的错误由工具解释如何修复。新建知识副本会增加过期风险 |
| 区分事前引导和事后观察 | [Birgitta Böckeler 的分析](https://martinfowler.com/articles/harness-engineering.html)将时机与判断方式分开 | 操作前既能限制工具范围，也能给出领域示例。操作后既能查真实状态，也能请人判断是否满足目标。仅加提示不能证明行为改善 |
| 划定自主判断范围 | [Stripe 的 Blueprint](https://stripe.dev/blog/minions-stripes-one-shot-end-to-end-coding-agents-part-2)把固定步骤和允许探索的节点放在同一流程中 | 诊断可探索。身份核对、指定测试是否命中、授权条件检查应由确定性步骤执行。优先调用已有命令 |
| 隔离验收依据 | [StrongDM 的场景验证](https://factory.strongdm.ai/)把部分场景放在实现者不能随手改写的位置，并构造外部服务替代环境 | 借用独立场景，保留允许通过的近似例。可精确判断的状态直接计算。替代环境仍需与真实行为核对 |
| 管理长期任务 | [OpenAI Symphony 规范](https://github.com/openai/symphony/blob/be10a1b79df723d6d7612b5651c8522704dafb2e/SPEC.md)定义调度、隔离、重试与状态核对。[StrongDM Attractor 规范](https://github.com/strongdm/attractor/blob/fb57a55ed97372a27ac90102f436947e29f48426/attractor-spec.md)描述可恢复的任务图和人工决策点 | 真有跨会话失联、重复执行时先对照这两份规范。恢复内部进度后仍须确认外部写入。两份规范本身不能证明运行可靠 |
| 划分责任与权限 | [FDLC 指南](https://fdlc.ai/guide/01-understand/02-the-factory-in-one-view)区分能力生产、任务执行与决策责任。[Agent Baseline 的参考架构](https://github.com/agentbaseline/agentbaseline/blob/d842a1bb34a42e9d7c0d54a1b12ead9e0e59e283/software-factory/software-factory.md)把权限提议和独立授权分开 | 复用已有权限系统。执行者的计划只能请求权限。审核通过、合并、发布仍各有授权条件。这两份材料提供设计建议 |
| 控制运行代价 | [Uber 的模型选型](https://www.uber.com/us/en/blog/efficient-software-factory/)用有已知缺陷的真实变更比较不同模型的检出、误报、超时、成本和延迟 | 用同一类本地任务比较。固定可接受的质量后再看每件验收通过任务的总代价，计入失败重试和人工返工 |

### 为什么优先读 AWS 的实现和变更记录

[AWS 最初的 AI-DLC 介绍](https://aws.amazon.com/blogs/devops/ai-driven-development-life-cycle/)用启动、构建、运行来讲生命周期。具体工具还要回答哪些步骤需要执行、为什么跳过、跳过后谁缺少输入。只读文章会遗漏这些条件。

[工程指南](https://github.com/awslabs/aidlc-workflows/blob/a278ff752ef08068e491adaebd191767e4e203d9/docs/harness-engineering/00-overview.md)让阶段选择执行角色。角色无需知道自己将出现在哪些阶段。更换执行者时，验收所要求的事实仍可保持不变。检查可以给出提示，也可以在明确的批准点阻止继续。

[2026-12-09 的变更记录](https://github.com/awslabs/aidlc-workflows/blob/a278ff752ef08068e491adaebd191767e4e203d9/CHANGELOG.md)提供两个更有价值的反例。

1. 对没有部署对象的工作，先判定是否适用，再读取部署方法。我们的知识库也应先返回相关问题。对本地研究，不加载发布流程。
2. 跳过产出文档的阶段时，明确后续哪些阶段要使用它。我们的补充判断是，若缺失的是强制验收证据，下游只能记录未验证，不能自动通过。

同样的工程先例在本仓已有一部分。[ADR-0001](../../adr/0001-整合落点为独立组合层编排技能.md)把编排责任与已有技能分开。[项目评审规则](../../agents/skill-review.md)按操作后果选择证据。可以直接引用这两处决定，无需在研究资料中另立一套仓库规则。

## 四、沿一张真实工单看软件工厂怎样工作

Vercel 的 AI SDK 团队描述了[工厂设计与生产记录](https://vercel.com/blog/building-a-software-factory-for-ai-sdk)。我们沿着公开工单核对到版本回移，得到以下记录。

| 当时要决定什么 | 能复查的记录 | 给我们的启发 |
| --- | --- | --- |
| 这是缺陷还是新能力 | [#17898 的分类和分析](https://github.com/vercel/ai/issues/17898)指出，已有接口只暴露允许域名。用户要求同时排除指定域名 | 先查现有承诺。上游服务支持某个参数，无法证明封装层已承诺支持 |
| 原测试全过能否停止 | 同一工单的分析记录显示，原有 52 项定向测试都通过。新增调用样本在 4.0.22 上报 TS2353 | 先构造用户实际会写的调用。已有测试全过只说明原有条件未被违反 |
| 谁确认改动足够 | [#18033](https://github.com/vercel/ai/pull/18033)包含类型、请求序列化、示例和风险评审记录。维护者 lgrammel 合并 | 能传入、能正确传给下游、符合产品目标，需要不同证据。自动评审结论与合并责任分开 |
| 主分支成功能否直接复用 | [v5 的 #18036](https://github.com/vercel/ai/pull/18036)留下回移冲突和后续修复两次提交 | 目标分支变化会改变证据的适用范围。保留原结论，对变化处重新验证 |

公开页面能证明团队记录了这些观察和决定。我们没有重新运行 Vercel 的类型样本或付费服务。下面两种反例可阻止过度推广。

- StrongDM 描述了无需人逐行评审的做法。Vercel 明确保留人工合并。判断依据应是后果、验收独立性和现有授权。把无人干预当作成熟目标，会掩盖谁承担误判后果。
- [METR 的维护者评审研究笔记](https://metr.org/notes/2026-03-10-many-swe-bench-passing-prs-would-not-be-merged-into-main/)发现，部分通过自动评分的补丁仍不被维护者接受。样本只覆盖三个仓库，且没有正常的反馈迭代。它支持区分测试通过与可合并，不能预测当前模型在本仓的成功率。

## 五、从交付速度追到用户恢复

### 哪一段真的限制交付

[持续交付原则](https://continuousdelivery.com/principles/)鼓励小批交付和尽早发现问题。[DORA 的价值流分析](https://dora.dev/guides/value-stream-management/)把正常交付和故障恢复分开。[阿里云云效](https://help.aliyun.com/zh/yunxiao/use-cases/how-do-we-measure-r-d-effectiveness)展示如何联合看交付周期、各阶段积压和交付速率。

因此，先看等待发生在哪里。评审排队时，可以按 [DORA 的在制品限制](https://dora.dev/capabilities/wip-limits/)暂停接收同类新工作，协助核实已有变更。再检查等待是否转移到别处。若队列主要在等用户决定标准，增加执行者无法解除这个条件。

度量时沿用 [DORA 的五项定义](https://dora.dev/guides/dora-metrics/)，分别看变更前置时间、部署频率、失败部署恢复时间、变更失败率、部署返工率。尚未部署的本地任务只报告本地等待、验收和返工。[SLSA 的产物来源记录](https://slsa.dev/spec/v1.2/provenance)能帮助确认实际运行的版本怎样生成。它无法说明该版本是否解决了用户问题。

### 交付之后什么情况要重开调查

[Google SRE 的服务目标](https://sre.google/workbook/implementing-slos/)从使用者关心的行为定义可靠性。[错误预算示例](https://sre.google/workbook/error-budget-policy/)说明何时限制普通发布、怎样处理例外。[小范围发布](https://sre.google/workbook/canarying-releases/)需要有意义的对照组。不可逆的数据损失不应当作可以消耗的预算。

[OpenAI 的线上性能工厂](https://openai.com/index/how-openai-performance-factory-keeps-chatgpt-fast/)记录了一个反例。智能体把图片失败归因于文件定位服务，但定位服务已恢复，图片请求仍在失败。评审者据此重新打开调查。修复上线后，团队复查原指标。部分恢复时保留剩余问题，未改善时重新调查。

对我们而言，业务完成和经验生效还各缺一次观察。发布后回到原来受影响的人群，确认问题是否消失。下一次相近任务再看新做法能否减少同类误判。前者支持结束本次任务，后者才支持扩大方法的使用范围。[Google 的事故复盘](https://sre.google/sre-book/postmortem-culture/)给出了追踪后续改进行动的组织方式。

## 检索范围与未覆盖项

本轮先在线查同类系统，随后才与本仓对照。英文检索覆盖 software factory、experience factory、evidence-based software engineering、method composition、agentic engineering 和 harness engineering。中文检索覆盖研发效能、持续交付和价值流。优先看原作者、规范、代码仓、公开工单和事后复盘。对同一组织的多篇报道不累计为独立验证。

这是针对本仓决策的定向调查。没有系统穷举所有论文，没有把厂商自报产出当成因果收益，也没有给工具排通用名次。代码托管链接尽量固定到读取版本。厂商在线手册会继续更新。需要采用具体实现时，应在目标仓库验证版本、依赖和维护责任。
