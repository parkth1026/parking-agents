# Lauren Tan 如何修正自己的方法

[软件工厂方法论](README.md) · 资料核对至 2026-12-16。下文按原帖的 UTC 日期排列。

[其他团队的工程方法](prior-art.md)独立列出原始论文、规范、工单、工程记录和本文的取舍。以下内容保留 Lauren Tan 的实践背景。

作者在文章里解释追求什么，变更记录说明曾如何调整，当前源文件决定这一版实际要求什么。三者有差异时保留差异。首次接触本体系，建议先读 6 月的实践复盘、9 月的设计方法和 11 月的演讲。

## 一、从个人习惯到可检验的方法

以下均为意译。X 网页在本次检索中无法直接读取。通过 FxTwitter 的公开读取接口按原帖编号取得 8 篇长文和 4 条短帖。核对返回的编号、账号 `poteto`、发布时间和正文，链接指向原帖。[公开索引](https://poteto.fyi/en/sources/)只用于找到入口。文中个人经历属于作者自述。

| 作者材料与原文位置 | 当时的问题与做法 | 我们如何取舍 |
| --- | --- | --- |
| 01-22 [deepcoding](https://x.com/poteto/status/2014257661035094246) · inverting the pyramid | 事后反复纠正时，错误示例已经进入上下文。开工前先提供高质量参照。 | 先给真实用例、关键限制、正确的相邻范例。若相邻代码都提供错误范例，回到项目中修范例。 |
| 01-23 [Coding is Dead, Long Live Engineering](https://x.com/poteto/status/2014823103239749881) · The Factory Must Grow | 作者认为越来越多限制来自模型周围的工具、搜索、上下文和工程判断。 | 先测哪一环限制交付。模型连明确且独立的问题也解不了时，仍须比较模型能力。 |
| 05-25 [How I Use Cursor](https://x.com/poteto/status/2058975157503570132) · Building Cursor with Cursor，维护案例 Benny | 新加入的执行者需要知道本项目怎样工作。先以复现、定位和验证建立信任，再增加并行。 | 用一次无聊天历史的执行检验项目能否教会新人。把“无需反复指导”与“无需任何监督”分开。 |
| 06-24 [Loops You Can Trust](https://x.com/poteto/status/2069824386283319343) · The Limiting Step，Building Trust，Lessons From A Real Migration | 借用 Andy Grove 管理思想，从限制步骤、质量检查和可重复利用的投入思考软件交付。作者先给执行者复现与测量工具，再隔离资源，又发现返工随产出增加。 | 每改进一处就重新找限制步骤。固定动作交给可重放工具，异常解释交给能判断的人或智能体。 |
| 08-31 [The Complete Guide to pstack Pt. 1](https://x.com/poteto/status/2094457600259842065) · Make it Reproducible，Feature Maps | 让执行者有人工调试时可用的控制与观测能力。功能地图把用户词汇连到具体入口。文章建议经常复核地图。 | 保留项目自己的启动、操作、观测与清理方法。按相关变更和实际漂移调整复核频率。云端运行和每日复查均属情境选择。 |
| 09-09 [The Complete Guide to pstack Pt. 2](https://x.com/poteto/status/2097732320606507506) · In your own words，Working backwards，Architecting bigger changes | 先让执行者独立复述，避免植入根因。共享接口先写用法。拿原型解决有争议的设计。 | 追问能改变决定的信息。涉及公开承诺时先写边界。纯机械修改跳过方案竞赛。 |
| 09-25 [Coding is dead, long live Coding](https://x.com/poteto/status/2103571281014861957) · 结尾 | 编程经验仍体现在框架、语言、工具和想实现的产品中。更多人因此有机会参与创造。 | 允许领域人员用具体工作样本描述质量。作者表达的是价值取向，不能据此估算生产率。 |
| 11-18 [Automate Anything with Grok Bot](https://x.com/poteto/status/2123159537016533493) · Start with the goal，Teach your bot how you think，Let your bots improve themselves | 预约完成要看保存和确认。记录发生冲突时要知道信谁。获取过程与服务结果的反馈，再定触发时机。 | 软件之外同样需要结果、事实来源、例外处理和反馈。行业自己的责任和授权继续有效。 |

### 一次迁移如何改变了下一次迁移

在 [6 月复盘的 StyleX 段落](https://x.com/poteto/status/2069824386283319343)中，作者讲述了一次共享界面库迁移。旧样式与新样式在采集状态中一致。团队实际使用仍发现层叠顺序、跨组件引用全局类名和样式优先级的问题。原有比较回答了“指定状态画得是否相同”。它没有枚举“谁还依赖这个类”和“状态改变后谁盖住了谁”。

作者随后改成每次迁移一个末端组件。选择组件前先检查归属、动态类名和层叠风险。删除旧类前搜索外部使用者。在不同主题、焦点、悬停、禁用等状态比较计算样式和交互证据。发现差异就停在当前组件。这里同时改变了批量、入选条件和观察范围，无法从作者的记录单独计算每项措施的收益。

**可迁移的判断。** 抽样范围由依赖关系决定。某个状态若会改变另一个对象的行为，就必须有一条跨边界检查。一次失败暴露很多潜在原因时，缩小交付单元能让下一次失败更容易归因。多个组件必须原子切换时，可以逐个验证，但仍要联合交付并准备整体回退。

### 四条短帖补充了哪些边界

- 11-03 [对抽象反方评审的反思](https://x.com/poteto/status/2117437607940681849)。作者偏向把资源投入实测和形式化验证，并考虑以后移除 `interrogate`。当前样本仍有这个技能。应保留主动找反例的能力，限制缺乏可观察事实的审查。
- 12-02 [学习专业词汇](https://x.com/poteto/status/2128224903812006072)。词汇扩大可以提出的问题。它能帮助发现设计选项，能否提高执行准确率需要另一组证据。
- 12-03 [非结构化文字的成本](https://x.com/poteto/status/2128593148456898836)及[清查步骤](https://x.com/poteto/status/2128595523787431957)。先逐条识别能自动执行的约束，再用消融试验判断剩余指令的贡献。始终保留尚无等效执行手段的安全和授权要求。

## 二、公开演讲和可检查的实现

[AI Engineer 主办方逐字稿](https://ai.engineer/code/2026/talks/lauren-tan)按整场录像计时。约 1:06 至 1:08，作者以 React 和 Electron 为例说明如何限制容易出错的用法。约 1:11 至 1:14，作者说明为何需要用户视角的功能地图、运行证据和模型检查。约 1:17 至 1:18，作者讨论验证充分后能移交哪些工作。这里可以复用的是消除整类错误的思路。对具体框架接口的限制应由项目决定。

[与 Matt Pocock 的访谈](https://www.youtube.com/watch?v=MN9dGgmLyso&t=2971s)约 49:31 至 51:19，作者讨论抽样和项目特有的约束。依据[带时间戳的第三方转录](https://mwolf.dev/library/live-poteto-creator-of-pstack-on-shipping-1-000-s-of-pr-s-a-month-at-spacex/live-poteto-creator-of-pstack-on-shipping-1-000-s-of-pr-s-a-month-at-spacex)定位，未逐字校音。[工作坊章节](https://maven.com/p/e23d9c)把验证地图、技能评测和扩展并行分别放在 08:35、20:04、26:34。章节顺序只用于导航。

作者的 [verification-skill-example](https://github.com/poteto/verification-skill-example) 给出虚构产品的项目级验证示例。可学习功能如何编号、入口如何被发现。示例本身不能证明实际产品已经通过验收。

## 三、演化史揭示了哪些选择

以下记录来自 `cursor/plugins` 的 Pull Request (合并请求) 正文与本地历史。编号链接可查看原始上下文。作者账号提交的变更说明可能包含智能体生成的段落。这里引述变更动机和实验报告，未将这些文本当成个人访谈或独立复现。

| 时间 | 上游记录 | 对方法设计的影响 |
| --- | --- | --- |
| 5 月 | [#73](https://github.com/cursor/plugins/pull/73) 初版编排，[#88](https://github.com/cursor/plugins/pull/88) 逐轮排除假设 | 任务类型决定完成条件。调试题中有干扰线索。命中正确文件还需要证实机制。 |
| 5 月 | [#99](https://github.com/cursor/plugins/pull/99) 先写调用者用法，[#102](https://github.com/cursor/plugins/pull/102) 扩大工具化范围 | 值得保留的工具能让他人复核一次高风险工作。是否重复使用只是其中一个理由。 |
| 6 月 | [#114](https://github.com/cursor/plugins/pull/114) 新增独立原则未显示增益 | 保留已有原则里缺失的执行顺序，合并重复建议。该次试验不足以说明所有新增原则都无效。 |
| 7 月 | [#150](https://github.com/cursor/plugins/pull/150) 同时引入验证创建与维护 | 项目启动、控制和证据必须能被别人运行。创建时走通一个功能和维护时复核全部已登记功能是两种承诺。 |
| 9 月 | [#419](https://github.com/cursor/plugins/pull/419) 对照删除指令 | 固定要求复盘若干条会诱发凑数。删掉冗余提醒有时降低噪声，不同模型可能出现不同副作用。 |
| 10 月 | [#494](https://github.com/cursor/plugins/pull/494) 纠错，[#495](https://github.com/cursor/plugins/pull/495) 设计期限制错误 | 一端回顾反复出现的错误，另一端预想只读一个文件的贡献者会怎样修改。设计和复盘使用同一个问题。 |
| 10 月 | [#573](https://github.com/cursor/plugins/pull/573) 数据库端口已打开，初始化尚未完成 | 技术信号要能代表下一步所需的业务能力。写探针时问清下游第一个读写动作。 |
| 10 月 | [#633](https://github.com/cursor/plugins/pull/633) 重写四条过细的规则 | 以判断依据代替特定语法禁令。行为损坏应使检查失败，内部等价重构应通过。有效状态在消费处处理，非法状态追到产生处。 |
| 10 月 | [#709](https://github.com/cursor/plugins/pull/709) 形式化验证，[#716](https://github.com/cursor/plugins/pull/716) 配套维护 | 需要回答“所有允许的交错顺序是否成立”时建立模型。实现改变后要核对模型与实现的对应关系。 |
| 10 至 11 月 | [#1043](https://github.com/cursor/plugins/pull/1043) 简化项目编排，[#1249](https://github.com/cursor/plugins/pull/1249) 删除旧手册和无人执行的计划检查 | 作者 9 月文章中的编排细节已经变化。当前样本将大任务交给 `figure-it-out`，并给新执行者单独传递约束。 |
| 11 至 12 月 | [#1326](https://github.com/cursor/plugins/pull/1326) 先区分问题，[#1422](https://github.com/cursor/plugins/pull/1422) 审查文字与改进评测 | 先决定词汇能否帮助提出正确问题，再决定文字是否值得常驻。把实验设计也纳入审查。 |

## 四、用独立材料检验外推

| 容易得出的过度结论 | 对照材料 | 可以支持的较窄判断 |
| --- | --- | --- |
| 把更多经验都写到常驻指令 | [OpenAI 的工程案例](https://openai.com/index/harness-engineering/)采用短入口、分层文档和结构检查。[Gloaguen 等的研究](https://arxiv.org/abs/2602.11988)没有发现加入仓库上下文普遍提高成功率。 | 先测能找到什么、会采取什么行动。不同工作负载上的结果不可合并为一个排名。 |
| 智能体越多越好 | [Kim 等的研究](https://arxiv.org/abs/2512.08296)中，能分解的任务与强顺序依赖任务结果不同。 | 先判断是否能隔离，再比较完整交付时间、遗漏和返工。 |
| 自动化必然提高速度 | [METR 的随机对照](https://metr.org/blog/2025-07-10-early-2025-ai-experienced-os-dev-study/)在 2025 年初工具和熟悉各自项目的开源开发者中测得用时增加。 | 不能把旧工具的结果套到当前模型。也不能以高产作者的个人记录代替项目内对照。 |
| 测试通过就说明检查有效 | [Google 的变异测试实践](https://research.google/pubs/practical-mutation-testing-at-scale-a-view-from-google/)筛选有意义的程序错误。[Anthropic 的评测方法](https://www.anthropic.com/research/demystifying-evals-for-ai-agents)区分过程与结果。 | 优先选择能改变用户结果的错误，再查检查是否发现。无效果的代码变动不计为漏报。 |
| 所有验证都由程序判定 | [Google SRE 的排障方法](https://sre.google/sre-book/effective-troubleshooting/)要求用观察与干预检验假设。Lauren 的 StyleX 复盘显示真实使用能揭示样本遗漏。 | 程序能比较已定义的性质。用户试用和现场观察用来发现定义中漏掉的性质。 |

调查没有获得作者团队的完整生产事故分母、用户满意度序列或未经筛选的工时记录。因此无法把公开的合并请求数量换算成可靠交付率，也无法估计移植后的收益。
