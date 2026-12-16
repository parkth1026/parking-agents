# pstack 来源对照

[软件工厂方法论](README.md) · [上游清单](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/plugin.json) · 版本 0.15.51 · cursor/plugins 提交 `c6a1d764ee9eb0308ee099e17c04e566c76128b9` · pstack 目录树 `defc4895e1ba72b7192d051a9560ee9d0c6ad363`。

“这一版在解决什么”概括上游用途。最后三列为本研究的归类和裁决。采纳表示保留原理。改造表示更换默认动作或补充适用条件。选用表示特定项目才需要。舍弃默认表示保留可检验的意图，取消一律执行的要求。任何一类都没有隐含行动授权。

按路径逐项对照。表中多项可能服务同一个决定，不能按入口数统计独立原理。

## 任务技能（36）

| 上游入口 | 这一版在解决什么 | 主要决定 | 取舍 | 在我们的体系中如何使用 |
| --- | --- | --- | --- | --- |
| [architect](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/architect/SKILL.md) | 先比较数据形状、接口和状态归属 | 设计 | 采纳 | 让调用者少知道内部细节。若两处独立调用都需绕过接口，重开设计。 |
| [arena](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/arena/SKILL.md) | 同一问题独立求解，再择优组合 | 协作 | 改造 | 多种可行设计才竞争。先定约束，选可维护的基础方案，合并后重新验收。 |
| [automate-me](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/automate-me/SKILL.md) | 从历史纠正和偏好提炼个人工作方式 | 学习 | 改造 | 只用授权材料。用本人判断确认偏好，用新任务验证行为，少数偶发选择不固化。 |
| [benchmark-checklist](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/benchmark-checklist/SKILL.md) | 追查数字究竟测到了什么 | 度量 | 采纳 | 核对工作量、错误、缓存、资源上限和波动。局部提速不能直接解释端到端变化。 |
| [blast-radius](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/blast-radius/SKILL.md) | 找出改动在别处造成的后果 | 调查 | 采纳 | 检查调用者、外部消费者和旧数据。列出影响、可排除项与最小验证动作。 |
| [bro](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/bro/SKILL.md) | 用更自然的语言重述上次答复 | 交接 | 改造 | 读者难以判断时保留结论、依据和选择，删去不改变决定的术语。 |
| [correct](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/correct/SKILL.md) | 把反复出现的同类错误消除在更早阶段 | 学习 | 采纳 | 先查架构和类型，再考虑检查与测试。以旧错验证防线。 |
| [create-formal-verification-skill](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/create-formal-verification-skill/SKILL.md) | 为高后果性质建立可重跑的形式化检查 | 验证 | 改造 | 分清时序问题与全输入命题。写明界限和代码对应关系，故意破坏性质后检查必须能失败。 |
| [create-verification-skill](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/create-verification-skill/SKILL.md) | 从项目调查生成真实操作入口和功能地图 | 验证 | 采纳 | 先启动、确认实例、操作、留证、清理再读证。走通一个功能只证明该路径。 |
| [figure-it-out](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/figure-it-out/SKILL.md) | 当现成任务手册失配时先设计工作过程 | 计划 | 采纳 | 写明完成条件，先试最能推翻方案的未知项。按证据逐段保留或撤回。 |
| [how](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/how/SKILL.md) | 追踪当前实现怎样运行 | 调查 | 采纳 | 从入口追到可观察状态。历史动机另查记录。 |
| [in-your-own-words](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/in-your-own-words/SKILL.md) | 独立复述要解决的问题 | 定义 | 采纳 | 从原始反馈说出预期与实际差异，避免把报告人的原因猜测当结论。 |
| [interrogate](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/interrogate/SKILL.md) | 独立挑战后逐条复现，合并同源发现 | 评审 | 改造 | 有可测对象时使用。暂不能复现的重大风险单列待查，不能直接宣布安全。 |
| [ketchup](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/ketchup/SKILL.md) | 以用户上次发言为起点说明进展和待决项 | 交接 | 采纳 | 只报告影响判断的新事实。把需要用户决定的取舍与可选建议分开。 |
| [ketchup-video](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/ketchup-video/SKILL.md) | 用带字幕的短片解释进展 | 交接 | 选用 | 涉及时间顺序的交互用视频，纯数据变更优先留前后对照。 |
| [make-bot-ui](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/make-bot-ui/SKILL.md) | 让用户从界面触发自动化 | 运行 | 选用 | 用户确需自助入口时采用。凭据由服务端管理，界面反馈需区分受理和完成。 |
| [maintain-formal-verification-skill](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/maintain-formal-verification-skill/SKILL.md) | 从上次同步点核查代码与验证描述是否一致 | 验证 | 采纳 | 先比较步骤与假设再看结果。模型已更新和产品仍有错误可以同时成立。 |
| [maintain-verification-skill](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/maintain-verification-skill/SKILL.md) | 核对功能地图、源码与真实操作 | 验证 | 采纳 | 区分文档过期、工具失效和产品回归。缺前提时注明试过的入口。 |
| [no-comments](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/no-comments/SKILL.md) | 由专门角色清理注释并追查绕行实现 | 设计 | 舍弃默认 | 优先消除不必要的绕行。保留解释外部协议、兼容原因和不可见约束的资料。 |
| [no-prose](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/no-prose/SKILL.md) | 逐条分类说明，转成检查，再做删减实验 | 学习 | 采纳 | 先验证替代检查，再删除重复文字。短且必要的政策无需为删而测。 |
| [poteto-help](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/poteto-help/SKILL.md) | 提供可执行提问例和原文位置 | 交接 | 采纳 | 使用者只问用法时给出最小示例，到此停止。 |
| [poteto-mode](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/poteto-mode/SKILL.md) | 按任务类型选手册，遇到决策点再取原则 | 计划 | 改造 | 保留按需调用。组织权限与工具选择由本地决定。 |
| [recall](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/recall/SKILL.md) | 恢复相关工作历史和当前状态 | 交接 | 改造 | 仅看授权范围。历史结论指向当时版本，核对当前差异后再继承。 |
| [reflect](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/reflect/SKILL.md) | 把会话中的长期经验分流到现有能力 | 学习 | 采纳 | 区分已覆盖、可执行约束、需要判断和一次性噪声。先确认哪一步会改变。 |
| [reframe](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/reframe/SKILL.md) | 区分相近问题，再借用邻域词汇 | 定义 | 采纳 | 找能区分问题的迹象，说明迁移失效点。无需凑足术语数量。 |
| [setup-pstack](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/setup-pstack/SKILL.md) | 按执行角色检查和配置可用模型 | 协作 | 选用 | 保留能力预检和实际配置记录。固定厂商、档位和安装位置留给具体环境。 |
| [sharpen](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/sharpen/SKILL.md) | 识别专家会索取的原始材料和客观检验 | 定义 | 采纳 | 加深任务的证据要求，保持原范围。偏好由决策者选择。 |
| [show-me-your-work](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/show-me-your-work/SKILL.md) | 随决策追加原因、证据、结果，事后审计 | 交接 | 改造 | 长任务记录改变方向的判断，纠错保留旧结论和替代依据。无需公开私人会话。 |
| [statechart](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/statechart/SKILL.md) | 把状态或证明转换为读者可核查的图和路径 | 验证 | 选用 | 优先说明最短反例及业务破坏。图形可读性无法证明模型忠实。 |
| [swarm](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/swarm/SKILL.md) | 预先声明分工或竞赛方式，汇总各份证据 | 协作 | 改造 | 要求各份结果带相同版本与口径。分工缺一块就保留缺口。 |
| [tdd](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/tdd/SKILL.md) | 先让目标故障在测试里出现 | 实现 | 采纳 | 能稳定复现时先失败后修复。只能现场触发时保留等价的直接记录。 |
| [teach](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/teach/SKILL.md) | 结合现行机制和历史理由讲解 | 交接 | 采纳 | 围绕听者下一步要做的判断解释。展示一个边界实例。 |
| [technical-writing](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/technical-writing/SKILL.md) | 按读者任务组织说明 | 交接 | 采纳 | 把理解原理、照步骤做事和查询事实分开，让命令可照原样复跑。 |
| [typescript-best-practices](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/typescript-best-practices/SKILL.md) | 用类型区分状态、语义和边界 | 设计 | 选用 | 在合适语言中使用判别联合等机制。其他环境保留同样的非法状态约束。 |
| [unslop](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/unslop/SKILL.md) | 删掉没有事实贡献的表述 | 交接 | 改造 | 保留原始证据、例外和不确定性。按读者语言选择表达方式。 |
| [why](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/why/SKILL.md) | 从引入和演变记录重构理由 | 调查 | 采纳 | 查当时替代方案与限制。记录未说明的内容标为推断。 |


## 工程原则（24）

| 上游入口 | 这一版在解决什么 | 主要决定 | 取舍 | 在我们的体系中如何使用 |
| --- | --- | --- | --- | --- |
| [attack-the-premise](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/principle-attack-the-premise/SKILL.md) | 同前提修复相继失败后直接检验前提 | 调查 | 采纳 | 写出前提若错会出现什么不同观察，先做该观察。 |
| [boundary-discipline](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/principle-boundary-discipline/SKILL.md) | 在系统边界解析、验证和处理错误 | 设计 | 采纳 | 输入或信任关系改变时再次检查。不在已保证的内部路径重复验证。 |
| [build-the-lever](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/principle-build-the-lever/SKILL.md) | 先做一个样本，留下能重做或复核的工具 | 实现 | 改造 | 先验证已有入口。高风险的一次性工作也可留复核工具，无须自建通用框架。 |
| [encode-lessons-in-structure](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/principle-encode-lessons-in-structure/SKILL.md) | 把重复提醒变成结构约束 | 学习 | 采纳 | 自动检查能抓住历史错误后才删除对应提醒，判断性例外保留实例。 |
| [exhaust-the-design-space](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/principle-exhaust-the-design-space/SKILL.md) | 陌生交互或架构并排比较原型 | 设计 | 改造 | 让原型在关键取舍上真正不同。已有成熟模式且风险低时直接沿用。 |
| [experience-first](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/principle-experience-first/SKILL.md) | 产品选择以真实使用体验为先 | 定义 | 采纳 | 按用户能完成的任务做选择，遇到数据损害或权限冲突先守住硬约束。 |
| [explain-the-number](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/principle-explain-the-number/SKILL.md) | 把指标与限制因素、噪声和样本联系起来 | 度量 | 采纳 | 先定决定会因何变化。未完成的工作不计作加速，差异落在波动内就保留未知。 |
| [fix-root-causes](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/principle-fix-root-causes/SKILL.md) | 追到第一次错误决策 | 调查 | 采纳 | 合法异常需妥善处理。非法状态要修正产生它的步骤。 |
| [foundational-thinking](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/principle-foundational-thinking/SKILL.md) | 按读写方式选择数据结构和基础能力 | 设计 | 采纳 | 用最常见查询、写入竞争和失败恢复检查模型，再写业务判断。 |
| [guard-the-context-window](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/principle-guard-the-context-window/SKILL.md) | 限制同时占用的工作上下文 | 协作 | 改造 | 按决定提取必要事实，保留可回查的来源。遇到争议回到原件。 |
| [laziness-protocol](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/principle-laziness-protocol/SKILL.md) | 集中重复决策，减少不必要的修改 | 设计 | 采纳 | 若最小改动仍产生两个决策来源，扩大到统一决策所需的最小范围。 |
| [make-operations-idempotent](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/principle-make-operations-idempotent/SKILL.md) | 重复或中断后读取当前状态并收敛 | 运行 | 采纳 | 重试前识别同一次意图。外部结果未知就先核对，不能盲目再写。 |
| [migrate-callers-then-delete-legacy-apis](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/principle-migrate-callers-then-delete-legacy-apis/SKILL.md) | 迁移完调用者后删除旧入口 | 实现 | 改造 | 仅在调用方可穷尽且可共同发布时一次迁完。对外接口需要兼容承诺和退出条件。 |
| [minimize-reader-load](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/principle-minimize-reader-load/SKILL.md) | 减少必须跨越的层和隐含可变状态 | 设计 | 采纳 | 删只转发的层，保留封装独立变化和责任的边界。 |
| [model-the-domain](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/principle-model-the-domain/SKILL.md) | 让结构承载业务状态与合法转换 | 设计 | 采纳 | 多个开关必须同步时显式列状态和转换。单一局部条件可维持原状。 |
| [never-block-on-the-human](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/principle-never-block-on-the-human/SKILL.md) | 可逆选择主动推进 | 运行 | 改造 | 以用户授权为上限。能撤回的外部消息也可能已经被阅读。 |
| [outcome-oriented-execution](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/principle-outcome-oriented-execution/SKILL.md) | 按目标架构和明确阶段收敛 | 实现 | 改造 | 只有已隔离且可恢复的中间状态可暂时不完整。对外始终满足已承诺的行为。 |
| [prove-it-works](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/principle-prove-it-works/SKILL.md) | 直接核查承诺的产物和状态 | 验证 | 采纳 | 看实际入口和副作用。遇到轻易通过的检查，先构造会被漏掉的错误。 |
| [redesign-from-first-principles](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/principle-redesign-from-first-principles/SKILL.md) | 假设新约束从第一天就存在，重画设计 | 设计 | 采纳 | 比较新结构能否消除重复变通。优势不足时保留现状。 |
| [separate-before-serializing-shared-state](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/principle-separate-before-serializing-shared-state/SKILL.md) | 先消除共享写入，再考虑顺序控制 | 协作 | 采纳 | 独立事实分别保存，必须共同维护一个不变量时才集中写入。 |
| [sequence-verifiable-units](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/principle-sequence-verifiable-units/SKILL.md) | 按可独立验证的单元推进 | 计划 | 采纳 | 先定可用基准，每次变更都要能查清影响。跨单元承诺另做整体验收。 |
| [subtract-before-you-add](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/principle-subtract-before-you-add/SKILL.md) | 先清除已经无用的行为或结构 | 实现 | 改造 | 证实无消费者、无历史兼容要求后再删除。看不到调用不等于没有调用。 |
| [test-behavior-not-implementation](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/principle-test-behavior-not-implementation/SKILL.md) | 验证外部可观察的承诺 | 验证 | 采纳 | 破坏行为应失败，等价重构应通过。调用次数若本身涉及收费也属于行为。 |
| [type-system-discipline](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/principle-type-system-discipline/SKILL.md) | 让非法组合、参数混用和遗漏分支无法通过 | 设计 | 采纳 | 类型只覆盖已解析数据，外部输入仍需检查。 |


## 任务手册（22）

| 上游入口 | 这一版在解决什么 | 主要决定 | 取舍 | 在我们的体系中如何使用 |
| --- | --- | --- | --- | --- |
| [authoring-a-skill](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/poteto-mode/playbooks/authoring-a-skill.md) | 验证结构与引用，精简影响决策的表达 | 学习 | 改造 | 对主观质量保留人工比较，对可判定行为补真实调用。只做结构检查不能证明效果。 |
| [autonomous-run](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/poteto-mode/playbooks/autonomous-run.md) | 运行前写可核查的终止条件 | 运行 | 改造 | 加入授权、资源和时间边界。达不到条件说明卡点，不能修改目标来结束。 |
| [autopilot-full](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/poteto-mode/playbooks/autopilot-full.md) | 分开编写、复验和发布责任 | 交付 | 选用 | 只有明确授权和可撤回机制俱全才自动发布。新版本需对应验收。 |
| [autopilot-stack](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/poteto-mode/playbooks/autopilot-stack.md) | 按真实依赖组织变更，验证完交接 | 交付 | 选用 | 下层变化会传递到上层。按授权停在可审阅的版本，不自行合并。 |
| [babysit](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/poteto-mode/playbooks/babysit.md) | 跟进冲突、评审意见与持续集成 | 交付 | 选用 | 按阻断原因处置。监测状态不带来合并权限。 |
| [bug-fix](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/poteto-mode/playbooks/bug-fix.md) | 复现、按证据排除原因、原入口复验 | 调查 | 采纳 | 触发困难时缩小条件或补观察。反证出现后移除无效尝试。 |
| [eval](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/poteto-mode/playbooks/eval.md) | 预先固定对照、隔离、盲评和晋级条件 | 度量 | 采纳 | 先用客观结果判，主观比较交换顺序。报告丢失样本与未按计划执行的情况。 |
| [feature](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/poteto-mode/playbooks/feature.md) | 追踪现状，明确设计、分工和真实验收 | 实现 | 改造 | 先划分写入责任。单一顺序工作可由一个执行者完成。 |
| [hillclimb](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/poteto-mode/playbooks/hillclimb.md) | 针对同一目标连续进行单项试验 | 度量 | 采纳 | 先验证测量能区分工作负荷，再固定条件。收益不超噪声或正确性受损就撤回。 |
| [investigation](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/poteto-mode/playbooks/investigation.md) | 只读查证后交付解释或选择依据 | 调查 | 采纳 | 只有解释请求就停在证据和未知处，不顺带修改目标系统。 |
| [multi-phase-plan](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/poteto-mode/playbooks/multi-phase-plan.md) | 列依赖、单元、负责人和验证边界 | 计划 | 改造 | 风险相关时加入性能门槛。仅要求计划时不自动执行。 |
| [opening-a-pr](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/poteto-mode/playbooks/opening-a-pr.md) | 把意图、影响、变更与证据组成可审查单元 | 交付 | 改造 | 保留审查结构，公开提交和创建请求遵守实际授权。 |
| [pause-safely](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/poteto-mode/playbooks/pause-safely.md) | 在安全边界保存可继续的状态 | 交接 | 改造 | 标明未提交内容、未验证项和下一动作。暂停本身不授权提交。 |
| [perf-issue](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/poteto-mode/playbooks/perf-issue.md) | 以实际轨迹定位耗时，优先消除不必要工作 | 度量 | 采纳 | 优先取消、去重、减量或延后。确认没有把等待转移给下一个用户动作。 |
| [prototype](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/poteto-mode/playbooks/prototype.md) | 为一项决策构造可丢弃的比较对象 | 设计 | 采纳 | 比较后记录决定，正式实现重审边界。没有待决定问题就跳过。 |
| [refactoring](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/poteto-mode/playbooks/refactoring.md) | 先固定外部行为，再改变内部组织 | 实现 | 采纳 | 验证等价并说明减少了哪种复杂度。改变默认行为另立目标。 |
| [runtime-forensics](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/poteto-mode/playbooks/runtime-forensics.md) | 在运行实例采集信号并验证机制 | 调查 | 改造 | 只在可控实例干预。生产环境权限不足时只读采样并保留假设。 |
| [session-pickup](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/poteto-mode/playbooks/session-pickup.md) | 依据历史进度定位恢复点 | 交接 | 采纳 | 保留完成的工作，重新核对发生变化的前提和所称结果。 |
| [shipping](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/poteto-mode/playbooks/shipping.md) | 只交付依赖齐备且有当前证据的变更 | 交付 | 改造 | 区分补丁与实际产物。基础依赖变化后重新判断受影响的结论。 |
| [trace-forensics](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/poteto-mode/playbooks/trace-forensics.md) | 把已有轨迹转换为可查询的事实 | 调查 | 采纳 | 绑定原构建和符号。单份采样只能提出最有支持的假设。 |
| [visual-parity](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/poteto-mode/playbooks/visual-parity.md) | 冻结原界面状态，逐组件比较变化 | 验证 | 改造 | 严格视觉等价时按约定比较像素。交互、层叠和全局消费者另外验。 |
| [worktree-cleanup](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/poteto-mode/playbooks/worktree-cleanup.md) | 盘点状态和实际使用者再释放资源 | 运行 | 改造 | 仅清理明确归属且获准清理的资源。活动、固定、归属不明或含未保存工作时保留。 |


## 委派角色（2）

| 上游入口 | 这一版在解决什么 | 主要决定 | 取舍 | 在我们的体系中如何使用 |
| --- | --- | --- | --- | --- |
| [comment-sicko](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/agents/comment-sicko.md) | 由独立角色找无用注释和被注释掩盖的变通 | 评审 | 舍弃默认 | 保留检查根因的视角。角色偏好不足以裁定删除，须核对行为与维护价值。 |
| [poteto-agent](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/agents/poteto-agent.md) | 委托者共享规则，主责者统一组织 | 协作 | 改造 | 委托写清目标、归属、输入输出和禁区。执行者不能自行扩大授权。 |


## Benny 自动化技能（3）

| 上游入口 | 这一版在解决什么 | 主要决定 | 取舍 | 在我们的体系中如何使用 |
| --- | --- | --- | --- | --- |
| [setup-benny](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/automations/benny/skills/setup-benny/SKILL.md) | 配置工作区、来源、路由和控制能力 | 运行 | 选用 | 先用无害样本验证消息归属与操作范围。没有集成条件时保留人工接入。 |
| [triage-issue-reports](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/automations/benny/skills/triage-issue-reports/SKILL.md) | 先核实原报告、问题类型、责任人与重复项 | 定义 | 采纳 | 证据不够就补问或停下。转交、已知问题和预期行为都有明确出口。 |
| [reproduce-and-fix-issues](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/automations/benny/skills/reproduce-and-fix-issues/SKILL.md) | 依据分诊结果复现，优先核对已有修复 | 运行 | 改造 | 有人处理时避免冲突。只有复现明确且风险有界时才建议小修，任何外发另受授权约束。 |


## 入口以外的资料

固定目录有 643 个跟踪文件。排除 `skills/statechart/scripts/` 后有 117 份 Markdown 文档。上表 87 份，另 30 份用于核对用法与边界。用目录和标题清点全部 30 份，按问题查读正文。没有把测试输出当作方法来源。

| 位置 | 数量 | 核对内容 |
| --- | ---: | --- |
| [总览](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/README.md)、[指南目录](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/docs/guide/README.md)和第 01 至 10 章、[Claude Code 适配](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/docs/harness/claude-code.md) | 13 | 安装与角色、任务选择、理解与设计、构建、交付、无人值守、原则、个性化、常见误用。适配器揭示哪些能力依赖宿主。 |
| [Benny 安装说明](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/automations/benny/README.md)和同目录说明、模板、参考 | 8 | 两份说明、两份触发模板、控制契约、示例地图、已有修复核对、分诊路由。配置后才能运行。 |
| [功能地图示例](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/create-verification-skill/references/feature-map-example/README.md)及创建、搜索两个例子 | 3 | 从用户语言找到入口和预期结果。示例产品的选择器不能用来验收本仓。 |
| [提问指南](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/poteto-help/references/prompting.md)、[任务例子](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/poteto-help/references/recipes.md)、[委派规则](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/poteto-mode/worker.md)、[评审分诊](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/poteto-mode/references/bugbot-triage.md) | 4 | 区分提问与行动、派活边界、评审意见的取舍。 |
| [图形输出](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/statechart/references/render.md)、[类型示例](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/typescript-best-practices/references/patterns.md) | 2 | 区分表现方式、工具保证和语言特有实现。 |

实现层选查 [交付状态判定及测试](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/poteto-mode/scripts/watch-pr/policy.test.ts)、[形式证明中的额外假设](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/statechart/scripts/lean/passes/trust.ts)。`statechart/scripts` 下有 496 个文件，包含实现、样本与快照。只运行前述交付状态策略测试，未审计全部实现，未在真实外部服务运行自动化。参见[实验记录](cases.md)。

## 复查来源覆盖

在本研究目录打开 PowerShell。将第一行替换为本地 pstack 目录。命令只读源库与本表，要求源库有上述提交。比较完整路径集合，拒绝缺项、重复、未知项和版本错误。内容判断仍需逐项读原文。

```powershell
$p = '<path-to-cursor-plugins>/pstack'
$rev = 'c6a1d764ee9eb0308ee099e17c04e566c76128b9'
$tree = git -C $p rev-parse "${rev}:pstack"
if ($tree -ne 'defc4895e1ba72b7192d051a9560ee9d0c6ad363') { throw '树不匹配' }
$all = @(git -C $p ls-tree -r --full-tree --name-only $tree)
$expected = @($all | Where-Object { $_ -cmatch '^(skills/[^/]+/SKILL\.md|skills/poteto-mode/playbooks/[^/]+\.md|agents/[^/]+\.md|automations/benny/skills/[^/]+/SKILL\.md)$' })
$body = (Get-Content -Encoding utf8 -Raw ./pstack.md) -split '## 入口以外的资料' | Select-Object -First 1
$actual = @([regex]::Matches($body, "(?m)^\| \[[^\]]+\]\(https://github\.com/cursor/plugins/blob/$rev/pstack/([^)]+)\)") | ForEach-Object { $_.Groups[1].Value })
$diff = @(Compare-Object -CaseSensitive $expected $actual)
$dup = @($actual | Group-Object -CaseSensitive | Where-Object Count -gt 1)
$docs = @($all | Where-Object { $_ -cmatch '\.md$' -and $_ -cnotmatch '^skills/statechart/scripts/' })
$files = @($all | Where-Object { $_ -cmatch '^skills/statechart/scripts/' })
$diff
$dup
if ($all.Count -ne 643 -or $docs.Count -ne 117 -or $files.Count -ne 496 -or $expected.Count -ne 87 -or $actual.Count -ne 87 -or $diff -or $dup) { throw '核对失败' }
"files=$($all.Count) docs=$($docs.Count) entries=$($actual.Count) diff=$($diff.Count) duplicates=$($dup.Count)"
```
