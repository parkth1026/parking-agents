# 面向 Vibe Coding 与 Harness Engineering 的软件工程经典 Top 50 书单

> **目标读者**：不手写代码、通过 AI Agent 进行 Vibe Coding，希望建立纯正**软件工程与系统工程思维**以设计有效 **Harness（护栏、规格、验证闭环与演化脚手架）** 的实践者  
> **重构标准**：`0 编程语言语法书` · `0 底层 CS/算法/硬件教材` · `纳入系统工程与复杂系统防错经典` · `逐本标注代码依赖度与 Harness 落地映射`  
> **生成日期**：2026-12-06

---

## 一、第一性原理：为什么写好 Harness 必须懂软件工程？

在 Vibe Coding 时代，**代码生成的边际成本趋近于零**，但软件失败的概率不降反升。原因在于：AI 极度擅长“局部生成”，却天然缺乏**全局边界感、不变量守护、回归验证和长期演化纪律**。

**Harness（缰绳 / 工程脚手架）** 的本质，就是把过去 50 年软件工程与系统工程沉淀下来的纪律，固化成 AI 无法绕过的外部结构。本报告按 Harness 的**五大核心工程支柱**精选 50 本高信噪比经典：

```mermaid
flowchart TD
    H["有效的 Vibe Coding Harness"]
    H --> P1["支柱一：意图、规格与边界 (10本)<br/>把模糊想法变成无歧义契约与范围边界"]
    H --> P2["支柱二：验证、测试与反馈闭环 (10本)<br/>不看懂每行代码，也能确定 AI 改对了"]
    H --> P3["支柱三：架构护栏与演化控制 (11本)<br/>防止代码两周内腐化成无法修改的泥潭"]
    H --> P4["支柱四：系统防错、可靠性与可观测性 (10本)<br/>用控制论与防错清单拦截静默漂移与崩溃"]
    H --> P5["支柱五：工程元规律与精益流动 (9本)<br/>控制批量、识别瓶颈与管理多 Agent 协作"]
```

### 阅读门槛图例（代码依赖度）
- 🟢 **`无代码`**：纯工程原理、架构、流程或系统思维，非编码者可直接通读。
- 🔵 **`低代码`**：偶有伪代码或极简示意，不影响概念理解，可直接略过代码看正文。
- 🟡 **`中代码-可跳读`**：含中等比例代码示例，报告已标明非编码者**该读什么、跳过什么**。
- 🟠 **`高代码-只读核心章`**：代码占比较高，但拥有无可替代的 Harness 级思想，**只需精读指定章节/术语表**，切忌逐行啃代码。

---

## 二、支柱一：意图、规格与边界工程（10 本）

*解决 Vibe Coding 第一大死因：**需求模糊、范围蔓延、AI 自由发挥跑偏**。*

| # | 书名（英文 / 中文） | 作者 / 年份 | 代码依赖度 | 非编码者阅读攻略 | 可直接转化为 Harness 的设计规则 |
| :-: | --- | --- | :---: | --- | --- |
| 1 | **Specification by Example** / 《实例化需求》 | Gojko Adzic (2011) | 🟢 无代码 | 全书通读，重点看“活文档”与用具体例子澄清边界的案例 | **强制“先给输入/输出反例再写代码”**：要求每次任务先产出可执行的 Given-When-Then 验收例，禁止抽象口号式 Prompt。 |
| 2 | **Domain-Driven Design** / 《领域驱动设计》 | Eric Evans (2003) | 🔵 低代码 | 重点读战略设计（Part IV 限界上下文、通用语言），略过 Java 实体代码 | **建立项目术语表（Glossary）与上下文边界**：在 Harness 中锁定核心业务名词定义，禁止 AI 在不同模块混用同名异义概念。 |
| 3 | **Software Requirements** (3rd Ed.) / 《软件需求》 | Karl Wiegers, Joy Beatty (2013) | 🟢 无代码 | 当工具书按需查阅：需求澄清清单、非功能需求、变更控制 | **需求完备性门禁**：在 Spec 模板中强制包含“明确不做什么（Out of Scope）”、异常路径与性能/安全非功能约束。 |
| 4 | **Shape Up** / 《Shape Up》 | Ryan Singer (2019) | 🟢 无代码 | 免费在线短书，极易读，重点学 Appetite、Rabbit Holes 与 No-gos | **任务塑形（Shaping）护栏**：给 AI 派活前先划定“预算上限、明确雷区（Rabbit Holes）和禁区（No-gos）”，防止 AI 陷入过度设计。 |
| 5 | **User Story Mapping** / 《用户故事地图》 | Jeff Patton (2014) | 🟢 无代码 | 全书图文极佳，重点看横向用户旅程与纵向 MVP 切片 | **垂直切片交付**：禁止 AI 一次把整个系统从底到顶写完；用故事地图把任务切成可独立验证的端到端薄切片。 |
| 6 | **Impact Mapping** / 《影响地图》 | Gojko Adzic (2012) | 🟢 无代码 | 极薄小册子，2 小时读完，掌握 Goal→Actor→Impact→Deliverable | **防自嗨校验**：在 Harness 评审节点追问“这个改动改变谁的什么行为”，拦住无业务价值的 AI 功能堆砌。 |
| 7 | **Object-Oriented Software Construction** (2nd Ed.) / 《面向对象软件构造》 | Bertrand Meyer (1997) | 🟡 中代码-可跳读 | **只读第 11 章《Design by Contract》**，其余可全部跳过 | **契约式设计（DbC）**：要求 AI 为关键模块显式声明前置条件、后置条件与系统不变量（Invariants），并用断言自动检查。 |
| 8 | **Domain Modeling Made Functional** / 《函数式领域建模》 | Scott Wlaschin (2018) | 🟡 中代码-可跳读 | 跳过 F# 语法细节，只看“如何用状态机和类型约束业务规则” | **让非法状态无法表示**：在 Schema/类型定义层把业务约束写死（例如订单状态流转），而不是靠 Prompt 叮嘱 AI“别忘检查”。 |
| 9 | **The Design of Everyday Things** / 《设计心理学》 | Don Norman (2013) | 🟢 无代码 | 全书通读，重点关注示能（Affordance）、约束与防错（Poka-yoke） | **面向 AI 的防错接口设计**：把 CLI、脚本参数和目录结构设计得让 AI“想用错都难”，错误提示必须自带修复指引。 |
| 10 | **Don't Make Me Think** / 《点石成金》 | Steve Krug (2014) | 🟢 无代码 | 极轻快通读，学习低成本可用性走查 | **端到端交互验收清单**：在前端/交互类 Vibe Coding 中，把“3 秒看懂主路径、无歧义状态反馈”写入视觉验收 Harness。 |

---

## 三、支柱二：验证、测试与反馈闭环（10 本）

*解决 Vibe Coding 第二大死因：**AI 自信地宣称“已修复”，实际悄悄破坏了旧功能或写了假测试**。*

| # | 书名（英文 / 中文） | 作者 / 年份 | 代码依赖度 | 非编码者阅读攻略 | 可直接转化为 Harness 的设计规则 |
| :-: | --- | --- | :---: | --- | --- |
| 11 | **Continuous Delivery** / 《持续交付》 | Jez Humble, David Farley (2010) | 🟢 无代码 | 重点读 Part I–II（部署流水线、提交阶段、验收测试阶段与回滚） | **自动化验证流水线**：把静态检查 → 单元测试 → 集成/端到端测试 → 构建打包设为 AI 提交前不可跳过的硬门禁。 |
| 12 | **Modern Software Engineering** / 《现代软件工程》 | David Farley (2021) | 🟢 无代码 | **强烈推荐首读**；极清晰地将软件工程归结为“控复杂度 + 提反馈速度” | **以反馈环速度为核心指标**：设计 Harness 时优先缩短“AI 改完 → 自动化报错”的秒级反馈闭环，而不是靠人工最后大验收。 |
| 13 | **Growing Object-Oriented Software, Guided by Tests** (GOOS) | Steve Freeman, Nat Pryce (2009) | 🟠 高代码-只读核心章 | **只读 Part I–II（约前 80 页）**，跳过中间 Java 拍卖系统代码 | **由外向内验收驱动**：先让 AI（或人）写好最外层的端到端验收测试（红灯），再允许 AI 写内部实现直到绿灯，严禁先写实现再补水测试。 |
| 14 | **Test-Driven Development: By Example** / 《测试驱动开发》 | Kent Beck (2002) | 🟡 中代码-可跳读 | 重点读 Part III（TDD 模式）与红-绿-重构节奏，代码扫读即可 | **强制红-绿-重构门禁**：要求 AI 在修 Bug 时必须先产出“能稳定复现该 Bug 的失败测试”，看到红灯后再动手修。 |
| 15 | **Unit Testing Principles, Practices, and Patterns** / 《单元测试：原则、实践与模式》 | Vladimir Khorikov (2020) | 🟡 中代码-可跳读 | 跳过 C# 代码细节，精读“好测试四大支柱”与“防重构阻力”章节 | **拦截 AI 假测试（Mock 滥用）**：在 Harness 中规定测试必须验证**可观察行为**而非内部实现细节，禁止 AI 通过过度 Mock 让测试永远通过。 |
| 16 | **Explore It!** / 《探索吧！探索式软件测试》 | Elisabeth Hendrickson (2013) | 🟢 无代码 | 全书通读，掌握边界值、并发、中断、异常输入等测试启发式 | **对抗性探索测试清单**：自动化测试只验证已知路径；用本书启发式给“测试 Agent”派发专门找茬的探索式任务。 |
| 17 | **Lessons Learned in Software Testing** / 《软件测试经验与教训》 | Cem Kaner, James Bach, Bret Pettichord (2001) | 🟢 无代码 | 293 条短经验，适合碎片翻阅，建立反直觉的质量观 | **警惕覆盖率虚荣指标**：不要只要求“90% 测试覆盖率”（AI 极易刷出毫无断言意义的覆盖率），要关注真实风险与边界覆盖。 |
| 18 | **The Art of Software Testing** (3rd Ed.) / 《软件测试的艺术》 | Glenford J. Myers et al. (2011) | 🔵 低代码 | 精读前 4 章：测试心理学、等价类划分、边界值分析 | **测试角色隔离原则**：Myers 指出“开发者测自己代码存在心理盲区”；Harness 中应将“写代码的 Agent”与“写验收/审查的 Agent”上下文隔离。 |
| 19 | **xUnit Test Patterns** / 《xUnit 测试模式》 | Gerard Meszaros (2007) | 🟡 中代码-可跳读 | **当词典查，别通读**；只看 Test Smells（测试坏味道）目录 | **测试套件防腐化检查**：定期用测试坏味道清单（脆弱测试、慢测试、隐蔽测试）审计 AI 生成的测试代码。 |
| 20 | **AI Engineering** / 《AI 工程》 | Chip Huyen (2025) | 🔵 低代码 | 重点读评估体系（Evaluation）、护栏（Guardrails）与 Agent 架构章节 | **非确定性系统的 Eval Harness**：当你的产品本身包含 AI/LLM 时，用确定性检查 + LLM-as-a-Judge + 黄金数据集构建多层评估闭环。 |

---

## 四、支柱三：架构护栏、模块化与演化控制（11 本）

*解决 Vibe Coding 第三大死因：**前三天起飞，两周后改一处崩三处，AI 上下文爆炸失控**。*

| # | 书名（英文 / 中文） | 作者 / 年份 | 代码依赖度 | 非编码者阅读攻略 | 可直接转化为 Harness 的设计规则 |
| :-: | --- | --- | :---: | --- | --- |
| 21 | **Building Evolutionary Architectures** (2nd Ed.) / 《演进式架构》 | Neal Ford et al. (2022) | 🟢 无代码 | **Harness 必读第一神书**；精读“架构适应度函数（Fitness Functions）”全章 | **把架构原则变成自动化适应度函数**：如“禁止模块循环依赖”、“单文件不超 300 行”、“API 响应 <200ms”，写入 CI/脚本自动拦停违规代码。 |
| 22 | **A Philosophy of Software Design** / 《软件设计哲学》 | John Ousterhout (2021) | 🔵 低代码 | 薄而极深，全书通读，核心看“深模块 vs 浅模块”与“信息隐藏” | **深模块设计约束**：要求 AI 设计“接口极简、内部封装复杂”的深模块，拦截 AI 喜欢过度拆分碎文件、透传参数的“浅模块”恶习。 |
| 23 | **Fundamentals of Software Architecture** / 《软件架构基础》 | Mark Richards, Neal Ford (2020) | 🟢 无代码 | 重点读架构特征（-ilities）、模块化度量与 ADR（架构决策记录） | **强制 ADR（架构决策记录）**：每次 AI 做重大技术选型或结构改动，必须沉淀 1 页 ADR 记录背景、权衡与放弃的备选方案，防止跨会话失忆。 |
| 24 | **Software Architecture: The Hard Parts** / 《软件架构：权衡之道》 | Neal Ford, Mark Richards et al. (2021) | 🟢 无代码 | 全书通读，建立“架构没有银弹、只有权衡（Trade-offs）”的决策框架 | **双向权衡审批门**：在 Harness 规划阶段强制 AI 给出至少 2 个方案并对比耦合度、一致性与复杂度代价，再由你拍板。 |
| 25 | **Working Effectively with Legacy Code** / 《修改代码的艺术》 | Michael C. Feathers (2004) | 🟠 高代码-只读核心章 | **只读 Part I（前 5 章）**：理解接缝（Seam）与特征测试（Characterization Test） | **存量代码防回归策略**：让 AI 改老模块前，先为其套上锁定当前行为的“特征测试安全网”，确保只改目标行为不误伤周边。 |
| 26 | **Refactoring** (2nd Ed.) / 《重构》 | Martin Fowler (2018) | 🟠 高代码-只读核心章 | **只读第 2–4 章**（重构原则、代码坏味道、构筑测试体系），跳过后半本重构目录 | **“两顶帽子”铁律**：Harness 严禁 AI 在“加新功能”的同时顺手大重构；必须拆分为独立的“重构提交”与“功能提交”。 |
| 27 | **Tidy First?** / 《先整理？》 | Kent Beck (2023) | 🔵 低代码 | 极薄小书，重点读 Part II–III（结构性变更 vs 行为性变更的经济权衡） | **小步整理门禁**：允许 AI 在改功能前做极小范围的“先整理（Tidy）”，但必须单独验证且有严格上限，防止无休止重写。 |
| 28 | **Designing Data-Intensive Applications** (DDIA) | Martin Kleppmann (2017) | 🟢 无代码 | 不必一次啃完；精读第 1、2、4、7 章（可靠性、数据模型、演进兼容性、事务） | **数据演化与兼容性底线**：代码可以随时推倒重来，数据不行。用第 4 章原则约束 AI：数据库 Schema 和 API 变更必须向后兼容。 |
| 29 | **Clean Architecture** / 《架构整洁之道》 | Robert C. Martin (2017) | 🔵 低代码 | 重点读 Part III–V（组件边界、依赖倒置原则、核心业务与框架解耦） | **依赖方向守卫**：在 Harness 中用静态依赖检查规则确保“核心业务逻辑不依赖具体 UI/数据库/第三方框架”，降低 AI 改库牵连面。 |
| 30 | **Building Microservices** (2nd Ed.) / 《微服务设计》 | Sam Newman (2021) | 🟢 无代码 | 重点读前 4 章（边界、信息隐藏、何时**不要**拆分微服务） | **反过度分布式护栏**：默认要求 AI 构建“模块化单体（Modular Monolith）”，除非有明确扩展证据，禁止 AI 擅自拆成多服务增加运维地狱。 |
| 31 | **Design Patterns** (GoF) / 《设计模式》 | Erich Gamma et al. (1994) | 🟠 高代码-只读核心章 | **只读第 1 章引言 + 熟悉 23 种模式名称与意图**，不要啃 C++ 代码 | **高密度架构沟通词典**：你不需要会写策略模式/适配器模式，但当你对 AI 说“用 Adapter 隔离外部 SDK”时，1 句话顶 500 字 Prompt。 |

---

## 五、支柱四：系统工程、防错机制、可靠性与可观测性（10 本）

*纳入跨学科系统工程与安全科学经典——Harness 的底层哲学是**控制论（Cybernetics）与系统防错**。*

| # | 书名（英文 / 中文） | 作者 / 年份 | 代码依赖度 | 非编码者阅读攻略 | 可直接转化为 Harness 的设计规则 |
| :-: | --- | --- | :---: | --- | --- |
| 32 | **Thinking in Systems: A Primer** / 《系统之美》 | Donella Meadows (2008) | 🟢 无代码 | 必读通识经典；精读存量/流量、调节回路、延迟与系统 12 个杠杆点 | **识别高杠杆 Harness 节点**：与其在下游人工逐行审 AI 代码（低杠杆），不如在上游改系统规则、反馈回路与目标函数（高杠杆）。 |
| 33 | **Engineering a Safer World** / 《构建更安全的世界》 | Nancy Leveson (2011) | 🟢 无代码 | MIT 系统安全圣经；重点读 Part I–II（STAMP 模型与控制结构） | **把正确性当作“控制问题”**：AI 犯错不是单个组件坏了，而是控制环缺少反馈或约束失效。为每个高危操作设计“控制器→执行器→传感器反馈”闭环。 |
| 34 | **Drift into Failure** / 《滑向失败》 | Sidney Dekker (2011) | 🟢 无代码 | 航空与安全科学名著，通读理解“偏差正常化（Normalization of Deviance）” | **防静默漂移审计**：Vibe Coding 最怕每次“先跳过这个测试/先硬编码一下”累积成灾难。Harness 必须禁止静默降级检查项，违规必须显式登记债务。 |
| 35 | **Normal Accidents** / 《正常事故》 | Charles Perrow (1984) | 🟢 无代码 | 精读核心矩阵：**交互复杂性 × 紧耦合 = 必然发生不可预见事故** | **主动解耦与降维**：在系统设计评审中用 Perrow 矩阵检查 AI 方案——凡是“紧耦合 + 隐式交互复杂”的架构一律打回重构。 |
| 36 | **The Checklist Manifesto** / 《清单革命》 | Atul Gawande (2009) | 🟢 无代码 | 极流畅通读，区分“读-做清单”与“做-确认清单”及暂停点（Pause Points） | **极简关键暂停点清单**：把发布前、数据库迁移前、权限变更前的 5–7 条致命检查项固化成 Agent 必须逐项打勾的 Checklist。 |
| 37 | **Release It!** (2nd Ed.) / 《发布！设计与部署生产就绪软件》 | Michael T. Nygard (2018) | 🔵 低代码 | 重点读 Part I–II（稳定性反模式：级联故障、无界结果集；稳定性模式：超时、熔断、舱壁） | **生产弹性默认规则**：要求 AI 写的所有外部网络/LLM/数据库调用必须强制配置**超时（Timeout）、重试上限、熔断与分页上限**，严禁裸调。 |
| 38 | **Site Reliability Engineering** / 《SRE：Google 运维解密》 | Betsy Beyer et al. (2016) | 🟢 无代码 | 精读 SLO/SLI、错误预算（Error Budget）、消除琐事（Toil）与无指责复盘 | **结构化故障复盘（Postmortem）**：每次 AI 搞出严重线上或本地事故，把根因直接沉淀为一条新的自动化 Lint/测试规则，防止同类错误二次发生。 |
| 39 | **Observability Engineering** / 《可观测性工程》 | Charity Majors, Liz Fong-Jones, George Miranda (2022) | 🟢 无代码 | 精读结构化日志、高基数上下文与分布式追踪章节 | **让 AI 看得见运行态**：在 Harness 中强制要求关键路径输出结构化日志与 Trace ID——让排障 Agent 靠真实运行证据定位，而不是凭源码盲猜。 |
| 40 | **Debugging: The 9 Indispensable Rules** / 《调试九法》 | David J. Agans (2002) | 🟢 无代码 | 极薄趣读，2 小时读完，9 条排障铁律字字珠玑 | **排障 Agent 行为规范**：将“先复现失败、停止猜想去看日志、一次只改一个变量、保持审计追踪”直接写入 Debug Skill/Harness。 |
| 41 | **Security Engineering** (3rd Ed.) / 《安全工程》 | Ross Anderson (2020) | 🟢 无代码 | **当参考书按需选读**：重点读第 1 章（安全工程全景）与威胁建模思路 | **安全信任边界门禁**：在 Harness 中硬性隔离密钥（禁止硬编码/入库）、最小权限执行沙箱、以及对所有外部输入做 Schema 校验。 |

---

## 六、支柱五：软件工程元规律、精益流动与大规模协作（9 本）

*解决 Vibe Coding 的**节奏控制、批量管理、真假进度识别与多 Agent 协作架构**。*

| # | 书名（英文 / 中文） | 作者 / 年份 | 代码依赖度 | 非编码者阅读攻略 | 可直接转化为 Harness 的设计规则 |
| :-: | --- | --- | :---: | --- | --- |
| 42 | **The Mythical Man-Month** / 《人月神话》 | Frederick P. Brooks Jr. (1995) | 🟢 无代码 | 必读元典；精读《没有银弹》（本质复杂度 vs 偶然复杂度）与《概念完整性》 | **守护概念完整性**：AI 消除了大量偶然复杂度，但**本质复杂度**仍在。你必须担任“首席架构师”维持全局概念统一，避免多轮对话把系统拼成四不像。 |
| 43 | **The Design of Design** / 《设计原本》 | Frederick P. Brooks Jr. (2010) | 🟢 无代码 | 重点读设计约束、预算与“为什么最好的设计来自明确的约束” | **显式约束清单**：给 AI 的上下文不是越长越好，而是**约束越清晰越好**（性能预算、依赖白名单、风格边界）。 |
| 44 | **Software Engineering at Google** / 《Google 软件工程》 | Titus Winters, Tom Manshreck, Hyrum Wright (2020) | 🟢 无代码 | 精读 Part I（时间与规模维度）、Code Review、文档即代码、静态分析与海勒姆定律 | **面向“下个月的自己和 AI”写工程**：把规则自动化（Linter/Formatter）而非靠口头叮嘱；把核心决策写成随代码同步更新的 Markdown 文档。 |
| 45 | **Accelerate** / 《加速》 | Nicole Forsgren, Jez Humble, Gene Kim (2018) | 🟢 无代码 | 极简实证报告，重点看小批量提交、主干开发与 DORA 四指标 | **强制小批量原子提交**：禁止 AI 一次改动 30 个文件不提交；通过小批量变更 + 频繁验证，将每次失败的爆炸半径降到最低。 |
| 46 | **Team Topologies** / 《团队拓扑》 | Matthew Skelton, Manuel Pais (2019) | 🟢 无代码 | 全书通读，重点看“认知负荷（Cognitive Load）”与四种团队/三种交互模式 | **多 Agent 职责切分**：AI 的上下文窗口就是“认知负荷”。借鉴流对齐团队/平台团队划分，把不同子任务拆给边界清晰、接口明确的独立子 Agent。 |
| 47 | **The Goal** / 《目标》 | Eliyahu M. Goldratt (1984) | 🟢 无代码 | 商业小说体，极易读，掌握约束理论（TOC）五步聚焦法 | **只优化真实瓶颈**：Vibe Coding 中“写代码”早已不是瓶颈，瓶颈往往在“规格澄清”或“验收环境搭建”。把 Harness 精力全部投入唯一瓶颈。 |
| 48 | **The Principles of Product Development Flow** / 《产品开发流原则》 | Donald G. Reinertsen (2009) | 🟢 无代码 | 较硬核，重点读第 3、5、6 章（批量大小、WIP 限制、快速反馈的经济学） | **限制在制品（WIP）**：不要同时开 10 个半成品分支让 AI 并行乱改导致合并地狱；严格控制 WIP，做完并验证合并一个再开下一个。 |
| 49 | **Facts and Fallacies of Software Engineering** / 《软件工程的事实与谬误》 | Robert L. Glass (2002) | 🟢 无代码 | 55 条实证规律，极适合做工程常识校准 | **工程决策防忽悠雷达**：例如“维护成本占生命周期 60%+、需求错误越晚发现修复成本越高”——直接证明前期写好 Spec 和验收 Harness 的最高 ROI。 |
| 50 | **The Pragmatic Programmer** (20th Anniv. Ed.) / 《程序员修炼之道》 | Andrew Hunt, David Thomas (2019) | 🔵 低代码 | 通读全部原则，重点看曳光弹（Tracer Bullets）、破窗效应、正交性与可逆性 | **曳光弹 + 零破窗纪律**：新项目先让 AI 跑通最小端到端骨架（曳光弹）；一旦发现坏代码/坏配置立刻修掉，绝不留“破窗”让 AI 模仿放大。 |

---

## 七、给 Vibe Coder 的三阶段极速通关路线图

> [!TIP]
> 不必读完 50 本才开始写 Harness。按以下 **12 本核心书** 推进，每读 1 本就往你的项目 Harness（`AGENTS.md` / Spec 模板 / 测试门禁 / 架构检查脚本）里加 1 条真实规则，边读边迭代。

### 第一阶段：建立 Harness 最小闭环（前 4 本，零代码门槛）
1. **`#12 Modern Software Engineering`**（建立总纲：软件工程 = 控复杂度 + 提反馈速度）
2. **`#1 Specification by Example`**（学会用具体正反例代替模糊 Prompt）
3. **`#4 Shape Up`**（学会用边界、雷区和禁区框住 AI 的任务范围）
4. **`#40 Debugging: The 9 Indispensable Rules`**（立刻治好 AI 乱猜乱改的排障坏毛病）

### 第二阶段：装上防腐化护栏与自动验收网（中间 4 本）
5. **`#21 Building Evolutionary Architectures`**（把你的工程要求变成自动化适应度函数）
6. **`#22 A Philosophy of Software Design`**（学会判断 AI 写出的模块结构是好是坏）
7. **`#11 Continuous Delivery`**（搭建从提交到验收的自动化验证流水线）
8. **`#16 Explore It!`**（学会在不看代码的情况下系统性抓出 AI 的隐藏 Bug）

### 第三阶段：驾驭复杂系统与多 Agent 长期演化（后 4 本）
9. **`#32 Thinking in Systems`** + **`#33 Engineering a Safer World`**（用系统控制论设计防错闭环）
10. **`#44 Software Engineering at Google`**（建立跨时间、跨会话的文档、评审与治理体系）
11. **`#46 Team Topologies`**（用认知负荷边界优雅切分多 Agent 协作）
12. **`#20 AI Engineering`**（如果你的目标应用也含 LLM，补齐非确定性 Eval 护栏）
