# wayfinder 体系与 aes-workflow 体系深度调研：供 workflow-interview 完善参考

- 日期：2026-11-28
- 性质：只读调研。本次没有改任何仓库的文件。
- 目标：弄清两个参照体系各自的长处与短处，给出 workflow-interview 可以采纳和不该采纳的清单。

## 路径约定

下文的 `别名\路径:行号` 按这张表展开成绝对路径。

| 别名 | 绝对路径 |
| --- | --- |
| `A\` | `G:\GIT\AI_WorkFlow_ref\0.skills\mattpocock-skills\` |
| `M\` | `G:\GIT\AI_WorkFlow_ref\0.skills\wayfinder-maps\` |
| `B\` | `G:\GIT\AI_WorkFlow\aes-workflow\` |
| `B-eng\` | `B\skills\engineering\` |
| `B-prod\` | `B\skills\productivity\` |
| `R\` | `G:\GIT\AI_WorkFlow\parking-agents-manual\` |
| `WI\` | `R\skills\workflow\workflow-interview\` |
| `W\` | `R\skills\workflow\` |

引用写法是 `别名\相对路径:行号`。同一段里承接上一条引用时省略目录，只写 `文件名:行号`。两份同名的 `asking.md` 这样区分：不带前缀的 `asking.md` 指 `WI\references\asking.md`，B 里那份写成完整路径。

三个对象在全文只用下面三个名字。

- **A**：wayfinder 体系，即 mattpocock-skills v1.3.2。
- **B**：aes-workflow 体系，即 `B-eng` 下的 18 个 `aes-*` 技能、协议文件和 `awf` 命令行工具。
- **WI**：你的 workflow-interview 及三个子技能（aes-interview、aes-prototype、aes-goal-contract）。

---

## 0. 摘要

### 0.1 十条结论

1. **B 是融合体，不是 A 的替代品。** B 的三个入口技能在 frontmatter 里声明了上游：`superpowers:using-superpowers`、`mattpocock/skills:wayfinder`、`oh-my-codex:deep-interview / aes-grilling`（`B-eng\aes-using-workflow\SKILL.md:5`、`B-eng\aes-wayfinder\SKILL.md:5`、`B-eng\aes-interview\SKILL.md:4`）。第四个来源是整目录拷贝：你的 workflow-interview 家族。B 里真正的提问方法正文，就是你家族 2026-08-14 版的 `asking.md`。
2. **A 的长处是轻。** wayfinder 128 行，grilling 30 行。走一张票不需要额外命令。A 的短处是无强制：0 个测试、0 处机器校验、访谈结论默认不落盘。A 的「坍缩（collapse，把分散的决定合成可建的计划）」写在 `ask-matt` 的正文和 `docs/` 里，wayfinder 自己的 SKILL.md 全文不出现 to-spec。
3. **B 的长处是用工具强制 invariant（不变量）。** 23 条命名不变量逐条映射到本地测试（`B-eng\aes-wayfinder\references\upstream-parity.md:15-39`）。B 的短处是重：Rust 26,790 行加 9 个 Python 脚本文件。B 自己的红队记录写明：走一张 grilling 票固定读 1722 行参考文件，换工具后「一张新票都没有再产生过」（`B\workflow\wayfinder-upstream-distill\research\field-red-team-research.md:18`、`:39`）。
4. **A、B、WI 三方都没有可信的「访谈质量」证据。** A 没有评测，自述 `There is no automated eval`（`A\docs\productivity\writing-for-agents.md:47`）。B 的 16 用例行为评测没有执行过。B 另有一组 9 条用例实跑过一次，4 通过、5 失败，B 自己的复盘认定测量方法有缺陷。WI 的 `evals.json` 有 4 例 30 条断言，仓库内没有运行记录。
5. **WI 在三方中提问方法最细，契约校验最密。** 提问方法有 2×2 分诊、百分比分布、选项三段。契约侧有 finalize（收尾校验）的 8 道硬检查和 14 项结构校验，`ready` 可以撤销。A 没有等价物。B 的机器校验集中在记录结构和交付闸门，从访谈到设计这一跳没有工具闸门。
6. **你的真实语料是三方唯一的访谈行为数据。** 全量 105 例：提问区的推荐被用户推翻 13.2%。34% 的案例从未进入契约阶段。选项三段式的落地率在 2026-09-01 之后是 pros+cons 32.9%、covers 15.7%，而规则写的是「一段都不省」。
7. **WI 的差距集中在四处。** (1)「该问什么」没有显式的上游枚举模型。(2) 任务过大时没有升级出口，单会话是隐含默认。(3) 默认区「不反对就算定」没有人工确认凭证。已完成的案例里，12% 到 20% 的提问行没有答案，比例取决于判定口径。闸门不查。(4) 访谈行为没有可执行的评测。
8. **建议采纳 6 条主建议和 2 条可选建议。** 全部是轻量机制：决策树加 fog（迷雾，指现在还说不清的问题）清单、升级出口、人工回应凭证、`ready → handed_off` 状态对、反例复查、行为评测落地。可选：非阻塞调查、schema 版本与历史语料回归。
9. **不建议采纳 6 条。** 把 tracker（议题跟踪器）地图搬进访谈、全量记录 schema、Python/Rust 工具链、用 grilling 替换现有提问法、回复文风 linter、提问轮数上限。
10. **方法类建议的收益都没有被证实**（见结论 4）。所以每条建议都配「历史事故案例回放」做验收。

### 0.2 推荐清单

| 编号 | 建议 | 来源 | 级别 |
| --- | --- | --- | --- |
| R1 | 行为评测落地：把访谈质量从无证据变成有证据 | B 的行为评测规格（从未执行） | P0 |
| R2 | 升级出口：任务过大时带包转交，不在单会话里硬撑 | A 的会话数判据，B 的「会话转图」 | P0 |
| R3 | 人工回应凭证：让「不反对就算定」留下用户说过话的证据 | A 的 HITL 原则，B 的凭证字段 | P1 |
| R4 | 决策树加 fog 清单：给「该问什么」一个显式模型 | A 的 grilling 与 wayfinder | P1 |
| R5 | `ready → handed_off` 状态对：区分「待接」和「已接」 | B 的 WayFinder，你自己的 story-map spec | P1 |
| R6 | 反例复查：收口前对每个「已定」维度给一个会打破它的场景 | B 工程版 aes-interview | P2 |
| R7 | 非阻塞调查：先问不依赖调查结果的问题 | A 的 grilling | P2，可选 |
| R8 | schema 版本号加 105 例历史语料回归 | B 的协议版本，A 的 changeset | P2，可选 |

### 0.3 四个可能推翻第 8 节的关键问题

1. 升级出口的接收端是谁？story-workflow 现在不调用 WI，也没有在真实产品 Story 上验证过。
2. 你是否接受「按批次记录用户回应」对分诊效率的影响？不接受的话，R3 只能降为告警。
3. 评测语料是否代表你的真实需求类型？105 例里大部分是技能开发任务。
4. 两个参照系都没有证明自己的访谈方法有效。如果你认为无证据的方法不值得引入，R4、R6、R7 应该等 R1 出结果后再定。

详见第 9.4 节。

---

## 1. 调研范围与方法

### 1.1 对象快照

| 项 | A | B | WI |
| --- | --- | --- | --- |
| 路径 | `A\` | `B-eng\` | `WI\` |
| HEAD | d1478fc，v1.3.2 | 4498849 | 17cadfd |
| HEAD 日期 | 2026-10-29 | 2026-11-13 | 2026-11-01 |
| 跟踪文件 | 175 个 | `skills/engineering` 下 18 个技能目录 | 22 个 |
| 规则正文 | wayfinder 128 行，grilling 30 行 | 18 个 SKILL.md 合计 1505 行；`protocol.md` 1042 行；references 8 份 2284 行 | SKILL.md 127 行；3 份 references 393 行 |
| 代码 | 没有闸门或校验脚本。6 个脚本共 402 行，其中 3 个是维护脚本，3 个是 shell 模板 | `awf` Rust 26,790 行（源码 19,913，测试 6,877）；Python 脚本文件 9 个 | 脚本 8 个 2970 行 |
| 测试 | 0 | Python `def test_` 189 个；Rust `#[test]` 117 个 | 7 个文件，411 个静态断言点 |
| 提交 | 550 个，首提交 2026-02-03 | 717 个，首提交 2026-07-27 | 该路径 10 个 |
| 真实使用记录 | GitHub issue 和作者文档里的故障记录 | `B\workflow\` 下 1141 个文件，63 个 Work Item | 本机 9 个仓 105 个去重案例 |

补充三条事实。

- 上游 GitHub 比 `A\` 多 19 个提交（到 2026-11-27）。其中 3 个触及 wayfinder 链路：to-tickets 改 1 行，implement-spec 改 2 行，GLOSSARY-FORMAT 改 3 行。
- B 的提交按月分布：7 月 8 个，8 月 382 个，9 月 295 个，10 月 6 个，11 月 26 个。
- WI 的测试文件大部分断言命令行的退出码、文案和盘上文件，没有一条断言访谈行为。

### 1.2 与既有调研的关系

`R\docs\research\` 里已有 8 份相关报告。08-29 的 4 份：mattpocock 全景、wayfinder 双变体、engineering 路由与门禁、web 能力全景。08-31 的 4 份：goal-contract 深析、实锤审计、20 案例复检、all-cases 分析。本文把这 8 份当作既有结论，只写增量。旧结论里已经过时的部分见 11.2 节。

本次新增的内容有四类。

1. 两个参照体系的现状（都变了：A 多 93 个提交，B 的 Python 工具已退役并换成 Rust）。
2. 「用 fog 和 frontier（前沿，指前提已定、现在就能问的决定）给访谈做上游规划」。旧报告提到这两个词的地方都在讲地图协议，没有一处把它们当作访谈的上游规划。
3. 全量 105 例的语料统计。旧报告只覆盖 20 到 21 例。
4. B 的红队研究记录和自我使用记录。旧报告没有读 `B\workflow\`。

### 1.3 证据规则与局限

- 每条结论带 `路径:行号`。引用保留原文语言。
- 关键引用由主会话回源核对。语料数字由主会话独立复算，不沿用转述。
- 局限一：A、B 的深读由 4 个只读 subagent 完成，主会话只回源核对了其中的关键条目。未核对的部分标在引用里，由事实核查轮补查。
- 局限二：语料是本机 9 个仓的现存记录。被删除或不在本机的案例不在内。
- 局限三：WI 的测试本次没有运行。411 是静态断言点数。

---

## 2. 三方的真实关系

### 2.1 B 的四个上游

B 的三个入口技能在 frontmatter 的 `metadata.upstream` 里声明了来源。表中第四行是整目录拷贝，证据是提交号。

| B 的入口 | 声明的上游 | 证据 |
| --- | --- | --- |
| aes-using-workflow | `superpowers:using-superpowers` | `B-eng\aes-using-workflow\SKILL.md:5` |
| aes-wayfinder | `mattpocock/skills:wayfinder` | `B-eng\aes-wayfinder\SKILL.md:5` |
| aes-interview（工程版） | `oh-my-codex:deep-interview / aes-grilling` | `B-eng\aes-interview\SKILL.md:4` |
| `B-prod\` 下的访谈家族四个目录 | 你的家族，2026-08-14 引入，2026-08-17 更新 | 提交 d2f9972、24424c8 |

### 2.2 你的家族在 B 里的拷贝

`B-prod\` 下有 workflow-interview、aes-interview、aes-prototype、aes-goal-contract 四个目录。它们是你家族的旧版本：2026-08-14 引入，2026-08-17 更新过一次。该目录下另有 4 个与访谈无关的技能目录。

| 文件 | 你现在的版本 | B 里的拷贝 |
| --- | --- | --- |
| workflow-interview 的 session.mjs | 1129 行 | 793 行 |
| aes-interview 的 SKILL.md | 210 行 | 205 行 |
| aes-prototype 的 SKILL.md | 232 行 | 222 行 |
| aes-goal-contract 的 SKILL.md | 299 行 | 254 行 |
| asking.md | 177 行 | 149 行 |

这份拷贝缺三样东西：delivery（正式交付登记）、dossier（决策档案导出）、contract-revision（契约修订）。

B 工程版的访谈链路是三层。

1. `B-eng\aes-interview\SKILL.md`，62 行的 adapter（适配层）。它写明「问清楚，但不交出流程」。
2. `B-prod\aes-interview\SKILL.md`，205 行。它规定调查事实、四分类、批量提问。
3. `B-prod\workflow-interview\references\asking.md`，149 行。它是真正的方法正文。

所以比较 A 和 B 的「提问方法」，实际是在比较 A 的 grilling 和你家族 08-14 版的 asking.md。

B 的历史里还有一个已删除的技能 `aes-grilling`。它 2026-07-27 建立，2026-08-14 在提交 d2f9972 里被 aes-interview 取代。它的行为评测文件 `B\tests\skills\aes-grilling\behavior-eval.yaml` 还在，测试脚本指向已删除的目录。

### 2.3 你仓库里的 A

`R\skills\matt-skills\` 是 A 的 vendored（直接入库的）拷贝。逐字节对照的结果：除上游的 deprecated、in-progress、misc 三个桶之外，与 v1.3.2 完全一致。

你的 story-workflow 已经在复用 A。它的路由表 `W\story-workflow\references\matt-routing.md:5-14` 列了 8 个阶段，共指向 `matt-skills` 下的 10 个技能正文。

story-workflow 不调用 WI。证据有三条。

- `W\story-workflow\trigger-evals.json:19` 把「用 workflow-interview 访谈这个产品需求，今天只锁需求」标为 `should_trigger: false`。
- `W\story-workflow\references\design.md:7` 写「不修改旧workflow-interview与既有契约」。
- story-workflow 的 SKILL.md 和 matt-routing.md 里 0 次提到 workflow-interview。

### 2.4 本机安装状态

| 技能族 | 用户级 `~/.agents/skills/` | 指向 |
| --- | --- | --- |
| wayfinder、grilling、grill-me、grill-with-docs、to-spec、to-tickets、to-questionnaire、handoff、ask-matt、writing-for-agents | 已装，符号链接（matt-skills 的链接共 27 个，这里只列与本题相关的 10 个） | `R\skills\matt-skills\` 下的对应目录 |
| workflow-interview、aes-interview、aes-prototype、aes-goal-contract、workflow-interview-web | 已装，符号链接 | `R\skills\workflow\` |
| aes-go、aes-wayfinder、aes-brainstorm、aes-using-workflow 等 B 的 18 个技能 | 未装 | 无 |

### 2.5 调用关系图

```text
A（用户输入触发）                              B（用户输入触发）
├─ /grill-me ──────→ grilling                 ├─ /aes-using-workflow（入口，路由到 1 个主技能）
├─ /grill-with-docs → grilling + domain-modeling
│                    └→ /to-spec → /to-tickets ─→ /implement（每票新窗口）  ├─ /aes-go <组合>（按 chain 顺序执行）
├─ /wayfinder ──→ map + N 张决策票             │    ├─ aes-wayfinder（A 的 map 协议 + 工具闸门）
│     ├─ grilling 票 → grilling + domain-modeling │    │     ├─ grilling 票 → aes-interview（62 行适配层）
│     ├─ prototype 票 → prototype              │    │     │                 └→ B-prod 的 aes-interview（你的旧版）
│     ├─ research 票 → research subagent       │    │     └─ research 票 → aes-research
│     └─ task 票                                │    ├─ aes-brainstorm → design.md
└─ 地图清空 → /to-spec（见 ask-matt 与 docs）        │    ├─ aes-plan → aes-execute → aes-review
                                               │    └─ aes-validate → 【停：等人工核对】→ aes-finish
WI（名字触发）
├─ workflow-interview（编排器，10 个子命令）
│    ├─ aes-interview（阶段 1）→ aes-prototype（阶段 2）→ aes-goal-contract（阶段 3）
│    └─ 产物：contract.md + 两段交接文本 + dossier.html
└─ story-workflow（story 级，复用 A，不调用 workflow-interview）
```

---

## 3. 体系 A 解剖

### 3.1 定位

wayfinder 解决的问题是一个会话装不下、路线不可见的工作。原文：

> `A\skills\engineering\wayfinder\SKILL.md:3` Plan a huge chunk of work (more than one agent session can hold) as a shared map of decision tickets on your issue tracker, and resolve them one at a time until the way to the destination is clear.

它只产出决定，不产出交付物（`:13` `produce decisions, not deliverables`）。它由用户输入触发（`:4` `disable-model-invocation: true`）。

### 3.2 wayfinder 的五条规则

1. **地图是索引，不是仓库。** 地图是一个 issue，标签 `wayfinder:map`。一个决定只存在于它的票里，地图只写一行摘要加链接（`:21`、`:23`）。
2. **地图正文有五节。** Destination、Notes、Decisions so far、Not yet specified、Out of scope（`:31-53`）。开放的票不列在地图上，靠查询找（`:29`）。
3. **票有四种类型。** research（AFK）、prototype（HITL）、grilling（HITL，默认类型）、task（HITL 或 AFK）。类型由标签承载（`:65`、`:77-80`）。HITL 指 human in the loop（人在环），AFK 指 away from keyboard（无人值守）。
4. **认领靠 assignee（指派人）。** 开工前先把票指派给自己。frontier 是开放、无阻塞、未认领的票（`:67`、`:69`）。
5. **一个会话最多解决一张票。** research 票例外（`:105`）。每张票的尺寸是一个 100K token 的会话（`:57`）。

### 3.3 fog 的判据

fog 指预感会来、但现在还钉不住的问题（`:84`）。fog 和票的分界只有一条判据：

> `:88` The test is whether you can state the question precisely now, _not_ whether you can answer it now.

- 问题已经能精确表述，就开票。即使它现在被阻塞（`:90`）。
- 还表述不了，就写进 Not yet specified。不要预先把 fog 切成票（`:91`）。
- 解决一张票之后，把现在能表述的部分升级成新票，并从 Not yet specified 里删掉（`:126`）。

Out of scope（范围外）和 fog 的区别是范围，不是清晰度（`:97` `Scope, not sharpness, lands it here.`）。范围外的内容永不升级（`:99`）。

### 3.4 两种调用

**建图（Chart）** 分 6 步（`:111-116`）。

1. 先定 Destination（目的地）。调用 grilling 和 domain-modeling。
2. 再做一次 breadth-first（广度优先）的 grilling，铺开全部开放决定。如果这一步没有发现任何 fog，就不需要地图，停下来问用户（`:112`）。
3. 建地图。
4. 建票，第二遍再连阻塞关系。
5. 为每张 research 票派一个新上下文的 subagent，结果放在一个永不合并的分支上（`:115`）。
6. 停。建图是一个会话的工作，不解决任何票。

**逐票（Work）** 分 5 步（`:122-126`）。

1. 低分辨率载入地图。
2. 选票并认领。
3. 按标签的类型解决。
4. 记录：发 resolution comment（结论评论），关票，在地图的 Decisions so far 加一行。
5. 补新票，把 fog 升级成票。

### 3.5 grilling 的九条规则

grilling 只有 30 行，由模型或用户触发，被 5 个技能复用：grill-me、grill-with-docs、triage、wayfinder、improve-codebase-architecture。

1. 把访谈对象画成 design tree（决策树）。每个决定分叉出挂在它下面的决定（`A\skills\productivity\grilling\SKILL.md:6`）。
2. 按轮进行。frontier 是前提已定的全部决定（`:8`）。
3. 一轮问完整个 frontier。每题编号并给出推荐答案（`:8`）。
4. 答案依赖本轮未答问题的，留到后一轮（`:26`）。
5. 查事实是 Agent 的事，不是用户的事。派新上下文的 subagent 去查（`:28`）。
6. 不阻塞。只有依赖调查结果的问题等 subagent，其余的现在就问（`:28`）。
7. 决定是用户的。逐个交给用户并等待（`:28`）。
8. 措辞让「yes」等于接受推荐答案（`:24`）。
9. frontier 为空就结束。每条分支都访问过，没有静默的假设。用户确认之后才能动手（`:30`）。

问题的固定格式（`:13-21`）：

```text
❓ **Q1** - **<问题标题>**: <问题正文>

➡️ <你的推荐答案>
```

grilling 没有的东西：分诊、百分比、好处与代价字段、答案的落盘格式、提问数量上限、反方论证步骤。

### 3.6 出口家族

| 技能 | 作用 | 关键约束 | 证据 |
| --- | --- | --- | --- |
| to-spec | 把当前对话合成 1 个 spec issue，7 节 | `Do NOT interview the user; just synthesize what you already know.` | `A\skills\engineering\to-spec\SKILL.md:7` |
| to-tickets | 把 spec 切成 N 张票 | 每片纵切贯穿所有层，单独可演示，尺寸是一个新上下文窗口 | `A\skills\engineering\to-tickets\SKILL.md:31-34` |
| implement | 每票一个新窗口 | 取票后先陈述票的标题 | `A\skills\engineering\implement\SKILL.md:9` |
| implement-spec | 多票并行：每票一个实施 subagent，最后统一做代码审查 | 上游在本地 HEAD 之后把措辞收紧为每票一个全新的 subagent（提交 a496f55） | `A\skills\engineering\implement-spec\SKILL.md` |
| to-questionnaire | 把访谈转成给第三人填的问卷 | `Grill the send, not the subject.` | `A\skills\productivity\to-questionnaire\SKILL.md:9` |
| handoff | 把在途线索写成一个临时 md | 已落盘的内容只留路径 | `A\skills\productivity\handoff\SKILL.md` |

to-tickets 发布前要向用户展示拆分，迭代到用户批准为止（`to-tickets\SKILL.md:56` `Iterate until the user approves the breakdown.`）。它明确不碰父 issue（`:67`）。

### 3.7 调用约定与写作理论

`A\.agents\invocation.md` 规定三件事。

1. user-invoked（只有用户能触发）的技能，任何技能都不能调用。
2. 调用别的技能时写 `Call the Skill tool with "name"`，不写 `/name`。
3. Skill 工具一次只接收一个技能。

`A\skills\productivity\writing-for-agents\SKILL.md` 是写作理论。它要求每个步骤以完成判据结尾（`:47`），分支测试决定内容放在正文还是外置文件（`:39`）。

### 3.8 A 明确拒绝的三件事

| 请求 | 拒绝理由（原文） | 证据 |
| --- | --- | --- |
| 提问数量上限 | `A fixed cap would either cut off useful exploration on hard problems or feel arbitrary on easy ones.` | `A\.out-of-scope\question-limits.md:7` |
| 同上 | `natural-language steering is the intended control surface, not a numeric limit.` | `:12` |
| 在技能里点名宿主的提问工具 | `Structured pickers push the model towards multiple-choice questions with pre-baked answers, which is the opposite of what grilling is for` | `A\.out-of-scope\native-question-tool.md:9` |
| 新增技能 | `if you can compose the behaviour from existing skills, it doesn't get a new skill.` | `A\.out-of-scope\new-skills.md:9` |

第三条和 WI 的设计方向相反。WI 用 AskUserQuestion 加百分比选项。这是价值观分歧，第 9.1 节做 steelman。

### 3.9 演化时间线

| 日期 | 提交 | 事件 |
| --- | --- | --- |
| 2026-05-31 | 221ffca | grilling 首版 10 行：`Ask the questions one at a time` |
| 2026-06-15 | ab7196a | decision-mapping 首版 103 行，地图是本地 md |
| 2026-07-02 | 1f16ea9 | 删除 Handoff ceremony（交接仪式），其中包括「地图完成」判据 |
| 2026-07-02 | 9272935 | 地图改成索引，不是仓库 |
| 2026-07-06 | e5932a7 | grilling 分开事实和决定 |
| 2026-07-13 | 170ad48 | 一次一问的最后一版：`Asking multiple questions at once is bewildering.` |
| 2026-07-16 | a4b2009 | 改成按轮提问，引入 design tree 和 frontier |
| 2026-10-06 | cffab50 | to-tickets 的票挂成父 issue 的 sub-issue |
| 2026-10-07 | 8295b8e | wayfinder 4 项修正：禁止 triage 标签、交叉引用只用真实 id、研究分支不开 PR、按标签解决票 |
| 2026-10-07 | 95249b0 | grilling 加「yes 等于接受推荐」 |
| 2026-10-29 | 7739eae | subagent 必须是新上下文窗口 |

### 3.10 你的一次实跑：issue #147

这是 wayfinder 在你手里唯一一次完整的地图（`parkth1026/parking-agents` issue #147）。

- 建图 2026-08-28T18:37Z，关闭 2026-08-29T04:18Z，历时 9 小时 41 分。
- 12 张子票全部关闭：4 张调研票（#148 到 #151），8 张裁决或定稿票（#152 到 #159）。
- 7 张裁决票（#152 到 #158）每张在 25 到 61 分钟内关闭，标签 `wayfinder:grilling`。
- 地图的 Notes 里写了你当时的判断：「workflow-interview-web 的 grilling 与全局掌控高效，但拆解能力弱……wayfinder 的分布式拆单正是解药」。

同一个仓里还有 11 张标签为 `wayfinder:map` 的「持续维护」地图（#100 到 #109、#15）。它们全部是 OPEN，其中 10 张评论数为 0。#100 到 #109 建于 2026-08-28，#15 建于 2026-08-24。

---

## 4. 体系 B 解剖

### 4.1 定位

B 用仓库里的版本化 Markdown 文件驱动开发任务。协议开头两行：

> `B-eng\aes-using-workflow\references\protocol.md:5` 流程状态就是仓库里的 markdown。没有数据库，没有后台服务。
> `:11` 规则由工具管，不靠人记得。

18 个技能全部由用户输入触发。

### 4.2 记录与状态

- 每个 Work Item（工作项）对应 `B\workflow\<任务词组>\` 下的一组记录文件：work-item.md、design.md、plan.md、change-note.md、implementation.md、reviews/、validation.md、manual-test.md、delivery.md 等，共 12 类加 research（`protocol.md:53-56`）。
- 状态取值五种：`proposed | active | in_review | done | cancelled`（`:141`）。
- 两种形态。原文（`:161`）：「五条及以下走契约形态，六条及以上走全量形态」。契约形态就是你家族的 Goal Contract（目标契约）。
- 同一个任务的固定文件只有一个写入者（`:533`）。
- 豁免只有一条通道，要写五要素（`:549` `没有别的豁免通道。`）。
- 规矩挡路时停下来问（`:860` `停下来问，不要改规矩。`）。

### 4.3 入口与路由

- aes-using-workflow 是入口，153 行。它按「该转给谁」的 10 条规则选 1 个主技能。
- aes-go 是编排器，按 chain（组合）的顺序逐个读取技能正文。4 个内置 chain：feature、fix、check、close。
- chain 的字段 `stop_at` 只允许 `manual-test` 或 `in_review`（`B\cli\awf\src\workflow\chain.rs:126`）。这个字段只被解析、校验和回显（`B\cli\awf\src\cli.rs:2887`），没有任何闸门读它。停下来靠技能文本（`B-eng\aes-go\SKILL.md:89`）。
- 两种模式都标不了 `done`（`aes-go\SKILL.md:93`）。人没在 manual-test.md 里勾完之前，谁也不能标完成（`B-eng\aes-finish\SKILL.md:45`、`:48`）。

### 4.4 WayFinder 移植：A 的协议加工具闸门

aes-wayfinder 保留 A 的语义，把载体从 issue tracker 换成本地文件，并增加了 6 类工具强制。

| 机制 | 内容 | 证据 |
| --- | --- | --- |
| 认领口令 | 开工前 `wayfinder-claim`，在文件锁里复查 frontier，写入认领字段并签发一次性口令。关闭票必须带匹配的口令 | `B-eng\aes-wayfinder\SKILL.md:84-89` |
| 人工确认凭证 | prototype 和 grilling 票关闭时必须写 `human_confirmation_artifact_id` | `:55-56` |
| 一会话一票 | 同一会话只能关闭一张非 research 票 | `:87-88` |
| 裁决票 | 整条路线被推翻时，先建一张 `adjudication` 票，永远由人决定 | `:110-117` |
| 失效留痕 | `wayfinder-withdraw` 保留文件和原因；重开建新票，用 `reopened_from` 指回旧票 | `:106-108` |
| 交接状态对 | 路线满足全部条件才写 `ready`；`ready` 只表示等待用户确认；用户确认后写 `handed_off` | `:135-139` |

关于人工确认凭证，原文有一句关键的限定（`:56`）：「一份访谈纪要确认一批票是常态——字段防的是 agent 自问自答，不要求逐票独立签署。」

aes-wayfinder 还有一条 A 没有的入口：「从长大了的会话转入」（`:125-129`）。用户带着一个聊得很长、装不下的会话来开图时，先通读会话，把已经定了的写成一行结论，把还没说清的提炼成 fog 清单，再建图。原文：「不让用户重新口述一遍。」

### 4.5 parity（对等）表

`B-eng\aes-wayfinder\references\upstream-parity.md` 把 A 的 23 条命名不变量逐条登记，每条指向一个真实存在的本地测试，并标注差异类型。

| 差异类型 | 条数 | 含义 |
| --- | --- | --- |
| 等价翻译 | 8 | 中文写法变化，运行行为不变 |
| Tracker 适配 | 5 | 外部 issue tracker 换成本地 Markdown、Git 和工具 |
| AES 加严 | 9 | 为审计、并发、安全或现行契约增加限制 |
| AES 放宽 | 1 | 允许上游默认限制之外的行为，写明边界和理由 |

表后有一段 pin（钉住的上游提交）漂移记录。它诚实记了一条教训（`:12-13`）：「2026-11-02 之前这张表列的测试名一个都不存在，那条断言让登记重新可信。」

### 4.6 访谈层

工程版 aes-interview 是 62 行的适配层。它允许外部访谈技能使用自己的临时状态，但规定正式结论只写入当前 Work Item（`:20-21`）。

用户只点名 aes-interview 时，它自己访谈，规则 5 条（`:27-31`）：

1. 先给出当前理解和证据。
2. 每次只追问会改变目标、范围、公共行为、非目标、约束或验收的问题。
3. 依赖上一答的问题逐题问。互不依赖且都已准备好的决定可以批量问。
4. 至少用一个反例、隐藏假设或冲突场景复查先前的答案。
5. 目标、结果、范围、非目标、约束和决策边界都明确后，做一次收口审计。

外部提供方的歧义分数、轮数和完成判断只用于辅助（`:33-34`）。外部提供方生成的 Goal Contract「可以作为临时资料引用，不能进入 AES 摘要链」（`:45-46`）。

从访谈到下一站（aes-brainstorm）没有工具闸门。停不停车靠文本。

### 4.7 回复文风约束

- `check_writing.py` 查 55 个 error 级词、7 种翻案句式、2 个句式。
- `reply_check.py` 是 Stop hook（停止钩子），查 5 样。它的定位是「有问题只记一笔，不打回」。
- 唯一会拦截的是 `pretooluse_commit_guard.py`，拦 `--no-verify` 和命令串里的署名。
- 18 个技能里 0 个使用了 `writing-style.md` 的 `exempt`（豁免）配置。

### 4.8 闸门与「工具弱于文本」

`awf` 的 `gates.rs` 里有一组闸门命令，违反时退出码为 3。深读记录列出的 8 条是：commit-guard、msg-check、staged-scope、install-hooks、merge-check、regress、merge-verify、finish-check。

B 自己的深读发现 5 处工具弱于文本。其中 4 处的行号经事实核查轮核对，第 5 处来自深读记录。

| 文本说 | 工具实际做 | 证据 |
| --- | --- | --- |
| aes-validate「把用例名填进固定模板执行」 | `awf record verify` 不执行任何用例，`executed` 写死为空数组 | `B\cli\awf\src\workflow\records.rs:1188`、`B-eng\aes-validate\SKILL.md:19` |
| merge-verify 检查目标分支包含合入的提交 | 只查两个引用存在 | `B\cli\awf\src\gates.rs:399-429` |
| commit-style「谁判：机器，全部五行」 | msg-check 只查首行形状、句号、36 字、中文占比 | `gates.rs:115-161` |
| 全量形态下，finish-check 也检查评审、验收、交付和交接 | 全量形态只查清单存在、有实现记录、锚点和本目录校验。这 5 道门只在契约形态里有 | `B\cli\awf\src\workflow\contract.rs:480-644`、`gates.rs:431-492` |
| finish-check 按同一口径数勾选 | 表格形态的勾选不计入 | `gates.rs:494-514` |

另有两处文本漂移。

- 技能文本仍用 Python 时代的命令名 `worktree-add`（`protocol.md:911`、`:927`、`B-eng\aes-todo\SKILL.md:104`）。Rust 命令行里对应的是 `awf worktree add`，没有同名别名。
- `B-eng\README.md:19` 写「普通请求不会自行加载这套流程」，`B\README.md:13` 写「普通请求不会自动加载」。`B-eng\aes-using-workflow\SKILL.md:3` 的末句写「仓库根目录的 AGENTS.md 或 CLAUDE.md 声明用 AES Workflow 时，用户没点名也要先用它」。两处说法相反。

### 4.9 测试与评测

| 目录 | 规模 | 测什么 |
| --- | --- | --- |
| `B\tests\skills\aes-workflow` | 60 个文件，`def test_` 158 个 | 文风检查器、写任务、回复检查、WayFinder 语义的文本断言 |
| `B\tests\skills\aes-grilling` | 8 个文件 | 指向 2026-08-14 已删除的技能 |
| `B\tests\console` | 15 个文件 | 控制台页面 |
| `B\cli\awf\tests` | 25 个文件，`#[test]` 101 个 | 命令行为 |

关于访谈质量，B 有一份行为评测规格和一次实跑记录。

- `B\tests\skills\aes-grilling\behavior-eval.yaml` 定义了 16 个用例，`status: experimental`，`execution: fresh-agent-required`。用例包括 `fact-does-not-consume-a-round`（可查事实不占一轮）、`closure-audit`（收口审计）、`acceptance-reopens-ambiguity`（验收重新打开歧义）。
- `B\tests\skills\aes-grilling\real-aes-regression-gate.md` 规定晋级条件：三行真实历史案例，任一行是 Pending、Not run 或 Failed 就禁止晋级。三行全是 `Blocked`。这份规格没有执行过。
- 工程版另有一组 9 条访谈用例，实跑过一次。`B\tests\skills\aes-workflow\evil-runs\interview-sonnet.json` 记录 4 条 passed、5 条 failed。同目录的 `interview-sonnet-benchmark.md:7` 写「通过率 | 44.4%」。同目录的 `interview-round1.json` 里 9 条全是 `not_run`。
- B 的复盘记录了测量方法的缺陷（`B\workflow\deep-interview-interface\retrospective.md:81-82`）：「斜杠命令调起的技能在事件流里没有任何痕迹……2026-08-12 那轮基线 trigger 通过率 16.7%，当时被当成技能写得不好，实际量的是噪声。」

### 4.10 B 的自我使用记录

`B\workflow\` 有 1141 个跟踪文件、63 个 Work Item（62 个 done、1 个 cancelled）。WayFinder 票共 47 张，分布在 7 个任务目录。

| 票类型 | 数量 |
| --- | --- |
| grilling | 18 |
| research | 19 |
| task | 10 |
| prototype | 0 |
| adjudication | 0 |

对 18 张 grilling 票做了两项核对。两项都按定义行核对，不按引用行。

- 人工确认凭证共 8 个不同的值。每个值都由 `B\workflow\<任务>\research\` 下的一份访谈记录定义，记录头写着 `artifact: research`、`producer: aes-interview`。18 张票对应 8 份访谈记录，一份记录确认 1 到 4 张票。设计稿只在依赖里引用这些记录。
- `multi-round-history` 任务的 13 张 grilling 票对应 6 份访谈记录。其中 11 张的 `claimed_at` 与 `resolved_at` 相差 0 到 1 秒。这说明它们是批量认领并批量关闭的。aes-wayfinder 的文本明示允许一批票由一份纪要确认，所以这不是违规。但它说明逐票访谈的粒度在实际使用中没有发生。

B 的红队记录写的是 8 个任务 50 张票（research 22）。它统计的是另一台机器上的目录。本机仓库的现状是 7 个任务目录 47 张票，没有删除记录。

### 4.11 B 的红队研究记录

`B\workflow\wayfinder-upstream-distill\research\field-red-team-research.md` 写于 2026-11-02 的修复之前。三段原文：

> `:18` Python 工具 2026-09-15 退役（commit `24cd401`）之后**一张新票都没有再产生过**，距今 7 周。这个语料本身就是最大的一条证据：换工具后整套流程没人再用。
>
> `:39` 跑约 **9-10 条命令、5 次文件读取**。原版：assignee→干→comment+close→map 加一行，**4 步 0 条额外命令**。
>
> `:70` 最重的过度工程不是哪个字段，而是：**用 7 周前就不可执行的流程，登记了 15 条「不变量」来约束一个没人再用的机制**。流程为使用者服务的第一判据是「有人用」——这条 AES 版目前是 0 分。

同目录的 `skill-architecture-research.md:143` 给出了原因判断：AES 版「把上游『SKILL.md 只写原则、操作细节外置』的分层丢了——约四成正文是会随 CLI 漂移的命令细节」。

2026-11-02 当天，B 做了 `wayfinder-upstream-distill`（对照上游去粗取精），之后做了 `wayfinder-gap-closure`，补了一批 CLI 缺口。该任务的设计记录列了 6 项兑现项（`B\workflow\wayfinder-upstream-distill\design.md:74-79`）。11 月有 26 个提交。

---

## 5. 长处与短处

### 5.1 A 的长处

1. **访谈原语极小。** grilling 30 行 2107 字节，被 5 个技能复用：grill-me、grill-with-docs、triage、wayfinder、improve-codebase-architecture（`A\skills\engineering\triage\SKILL.md:76`、`A\skills\engineering\wayfinder\SKILL.md:79`、`A\skills\engineering\ask-matt\SKILL.md:86`）。
2. **事实和决定分开，并规定决定必须等人。** `Finding _facts_ is your job, never the user's.` 和 `The _decisions_ are the user's: put each to them and wait.`（`grilling\SKILL.md:28`）。这条规则来自真实故障（提交 e5932a7）。
3. **调查不阻塞提问。** 只有依赖调查结果的问题等待，其余的现在就问（`grilling\SKILL.md:28`）。
4. **每题带推荐答案，yes 即接受。** 用户可以按编号作答（`grilling\SKILL.md:24`）。
5. **一轮之内的问题互不依赖。** 依赖本轮未答问题的留到后一轮（`grilling\SKILL.md:26`）。
6. **结束条件可判定，并带确认闸门。** `frontier is empty: every branch of the design tree visited, nothing left silently assumed`（`grilling\SKILL.md:30`）。
7. **fog、票、范围外三者有可操作的判据。** `wayfinder\SKILL.md:88`、`:97`。
8. **地图是索引，低分辨率载入，按需放大。** `wayfinder\SKILL.md:23`、`:29`、`:124`。
9. **票标明 HITL 或 AFK。** `a grilling agent that answers its own questions has broken this`（`:75`）。
10. **research 票在建图时并行消化。** 结果放在永不合并的分支上（`:115`）。
11. **拒绝清单公开，每条带理由和 issue 号。** `A\.out-of-scope\` 下 9 个文件。
12. **文档如实记录未修复的故障。** `A\docs\engineering\wayfinder.md:69`、`:71`、`:84`。
13. **变更管理成熟。** changeset 驱动。CHANGELOG 的 75 条里每条带 commit 链接，64 条带 PR 链接，20 条带 issue 链接。2026-10-29 发布 v1.3.2。
14. **你的一次实跑跑通了。** #147 在 9 小时 41 分内关闭 12 张票（第 3.10 节）。

### 5.2 A 的短处

1. **没有自动化测试，也没有评测。** `There is no automated eval. You check by running the document by hand`（`A\docs\productivity\writing-for-agents.md:47`）。
2. **没有机器校验。** wayfinder 的 11 步里没有校验步。认领靠 assignee，「一会话一票」靠自觉。
3. **坍缩不在 wayfinder 自己的 SKILL.md 里。** 坍缩只写在 `A\skills\engineering\ask-matt\SKILL.md:54` 和 docs 里。wayfinder 的 SKILL.md 里「to-spec」0 次出现。它只说「it's time to hand off」（`wayfinder\SKILL.md:13`），不说交给谁、怎么交。to-spec 的首句是 `takes the current conversation context`（`to-spec\SKILL.md:7`），没有覆盖「新窗口加一个地图编号」这种输入。
4. **没有「地图完成」这一步。** 提交 1f16ea9 删掉了它，其中包括判据 `No open tickets remain … the map is done`。
5. **已关闭的决定被推翻时没有机制。** 文档自述 `There is no official guidance`（`A\docs\engineering\wayfinder.md:84`），并承认 Agent 的默认行为是绕开坏决定而不是质疑它。
6. **访谈结论默认不落盘。** `Everything else you decided | The conversation, and nowhere else`（`A\docs\engineering\grill-with-docs.md:37`）。只有达到三条件的决定才写成 ADR。
7. **没有反方论证机制。** 文档自己指出失败模式：`answering "agreed, agreed, agreed" for forty questions and coming out with a plan the agent wrote and you nodded at`（`A\docs\productivity\grill-me.md:25`）。
8. **没有提问上限，长会话会退化。** `Very long sessions also drift into the dumb zone`（`grill-me.md:52`）。
9. **单会话假设。** to-spec 到 to-tickets 必须在同一个窗口（`A\skills\engineering\ask-matt\SKILL.md:38`）。大 spec 从 tracker 取回会截断（`A\docs\engineering\to-spec.md:62-63`）。
10. **文档与 SKILL.md 有多处不一致。** 深读记录列出 6 处。例：文档写 `The map has four sections`（`A\docs\engineering\wayfinder.md:33`），SKILL.md 的模板有 5 节。
11. **一行委托依赖被调技能真的加载。** `it is the most reported problem with this skill`（`A\docs\engineering\grill-with-docs.md:52`）。文档写明仍未修复（`A\docs\productivity\grilling.md:73` `still unfixed`）。
12. **约束和被约束者是同一个 Agent。** 地图的 Notes 由 Agent 自己写，它可以给自己授权执行（`A\docs\engineering\wayfinder.md:69`）。
13. **规模问题有记录。** `I charted 27 tickets, and by the time I got to the thirteenth, the rest no longer made sense.`（`:71`）。
14. **有一个语义洞。** 范围外的票是 closed 状态，所以被它阻塞的票会变成可取（`wayfinder\SKILL.md:69`、`:101`）。第三方仓库 wayfinder-maps 指出了这一点（`M\skills\README.md:43`）。
15. **为 GitHub 设计。** `Default posture: these skills were designed for GitHub.`（`A\skills\engineering\setup-matt-pocock-skills\SKILL.md:42`）。GitLab 的子 issue 关系和原生阻塞在免费版降级。仓库里 0 个中文字符。
16. **按轮批量并不适合所有人。** 文档承认 `Users who read slowly, who work in a second language … report that one question at a time` 更好（`A\docs\productivity\grilling.md:52`）。

### 5.3 B 的长处

1. **状态是文件，写入者唯一。** 同一个任务的固定文件只有一个人写（`protocol.md:533`）。WI 的 manifest 已经采用同一原则。
2. **身份在头部，不进路径。** 记录的短 ID 不进任何文件路径（`protocol.md:17`）。
3. **改版不覆盖。** 新版用 `supersedes` 指向旧版，旧版留在磁盘上（`protocol.md:397`）。
4. **记录何时作废有明确规则。** `protocol.md:433`。
5. **「人核对通过」只有一个来源。** `文件里的那个 [x]`（`B-eng\aes-finish\SKILL.md:48`）。对话里说「看过了」不算。
6. **豁免只有一条通道。** 要写五要素（`protocol.md:549`）。
7. **规矩挡路时停下来问。** `停下来问，不要改规矩。`（`:860`）。
8. **设计里提到删除的，必须有「影响面」一节，带具体数字。** `protocol.md:856`。
9. **不变量逐条映射到测试。** 23 条，每条指向一个 `fn` 或 `def`（`upstream-parity.md:15-39`）。
10. **人工确认凭证在真实使用里追溯到了访谈记录。** 18 张 grilling 票的凭证全部由 `producer: aes-interview` 的访谈记录定义（第 4.10 节）。字段防的是 Agent 自问自答，语料证明它起了作用。
11. **交接状态对。** `ready` 只表示等待用户确认，`handed_off` 才表示已交接（`B-eng\aes-wayfinder\SKILL.md:135-139`）。
12. **整条路线被推翻时有专用机制。** 裁决票永远由人决定，被作废的票逐张撤回并指回裁决票（`:110-117`）。
13. **会话转图入口。** 不让用户重新口述（`:125-129`）。
14. **反例复查和收口审计写进了自访谈规则。** `B-eng\aes-interview\SKILL.md:30-31`。
15. **行为评测有规格，晋级有门。** `behavior-eval.yaml` 的 16 个用例和 `real-aes-regression-gate.md`。
16. **复盘不参与检查。** 理由是那会逼出应付了事的复盘（`protocol.md:664`）。
17. **对自己的批评不留情面。** 第 4.11 节的三段原文。

### 5.4 B 的短处

1. **重。** 走一张 grilling 票固定读 1722 行参考文件，9 到 10 条命令。A 是 4 步 0 条额外命令（`field-red-team-research.md:39`）。
2. **换工具后流程停用。** Python 工具 2026-09-15 退役之后，没有产生过一张新票（`:18`）。10 月全仓只有 6 个提交。
3. **工具弱于文本。** 至少 5 处（第 4.8 节）。例如 `awf record verify` 的 `executed` 写死为空数组（`B\cli\awf\src\workflow\records.rs:1188`）。
4. **文本引用不存在的命令。** `worktree-add` 在 Rust 命令行里没有同名别名。
5. **文档互相矛盾。** `B-eng\README.md:19` 与入口 description 关于「不点名是否启动」说法相反。协议版本三处不一致：bundle 写 `1.3.0`，4 个 chain 写 `1.4.0`，protocol.md 标题写 `v1.3`。
6. **指针大批悬空。** `全仓库抽查 153 个指针，152 个指向的 ID 在当前仓库找不到`（`B\workflow\multi-round-history\work-item.md:23`）。
7. **评审不独立。** `这份评审不独立`，写评审的会话同时是同一条分支上五个提交的作者（`B\workflow\deep-interview-interface\reviews\interview-interface-review.md:35`）。
8. **访谈质量的证据很薄。** 16 用例的行为评测从未执行。另一组 9 条用例只实跑过一次，4 通过、5 失败。B 自己的复盘认定测量方法有缺陷。`aes-grilling` 测试套件指向已删除的技能。
9. **一票一问在实践中是批量确认。** 13 张 grilling 票对应 6 份访谈纪要，其中 11 张认领与关闭相差 0 到 1 秒。这是文本允许的做法，但逐票访谈的粒度没有发生。
10. **对访谈本身的投入很小。** 工程版 18 个技能里只有 aes-interview 与访谈直接相关，共 62 行。方法正文的 149 行来自你的家族。47 张票里 prototype 和 adjudication 各 0 张。
11. **重做次数多。** 协议版本在 2026-08-02 到 08-21 的 20 天里升了 4 次。另有多个任务改了记录形态但没有升版本号，例如 record-interface-overhaul、record-data-model、multi-round-history、closeout-summary。
12. **平台和语言绑定。** `本轮施工只对 Windows 负责；macOS/Linux 按任务范围不验收`（`B\docs\awf-cli.md:103`）。依赖链需要 Rust 1.89、Python、sh、pwsh、Node。
13. **声明的边界与现状部分不符。** `B\README.md:108` 写「不包含独立 CLI 产品、中央服务、数据库、Web UI」。现状是有 Rust 命令行和本地 Web 控制台。SQLite 只是读取 ZCode 会话库的依赖，B 自己没有数据库。
14. **`stop_at` 字段没有闸门消费。** 停下来全靠技能文本。

### 5.5 A 与 B 的共性短处

1. **都没有可信的访谈质量证据。** A 没有评测。B 的行为评测没有执行，另一组用例只实跑过一次。
2. **都有文档与正文脱节的问题。** A 有多处，B 也有多处。
3. **都没有解决「已定的决定被后来的事实推翻」。** A 自述没有官方指引。B 有裁决票机制，但 47 张票里 0 张使用。
4. **在 B 的实际使用里，prototype（对照物）这一步是 0 次。** WI 的语料里，对照物阶段贡献了 18% 的轮次。这是 WI 相对于两个参照系的独有投入。

---

## 6. 现状基线：workflow-interview

### 6.1 定位与关键数字

- **名字触发。** description 只有名字（`WI\SKILL.md:3`）。触发方式的成文依据在 `WI\references\design.md:5`。
- **编排器。** 它决定下一步进哪个阶段、卡住时退回哪里（`WI\SKILL.md:11`）。
- **10 个子命令。** init、round、stage、verify、rebuild、finalize、revise、list、delivery、submission-check。
- **状态。** 三个阶段的闸门状态有 5 种：pending、in_progress、done、skipped、needs_reinterview。顶层 status 有 3 种：in_progress、ready、blocked。
- **单一写入者。** `manifest.json` 只由 `session.mjs` 写（`WI\SKILL.md:35-36`）。

### 6.2 提问方法的八个要点

全部写在 `WI\references\asking.md`，三个阶段共用。

1. **批量问，不挤牙膏。** 一轮问完此刻所有互不依赖的歧义（`:9-21`）。
2. **先给候选。** 提问之前先给一份完整的推荐候选（`:15-16`）。
3. **问到本质那一层。** 两个选项落到同一个实现，这个问题就没问到点上（`:23-30`）。
4. **先分诊。** 2×2 表：置信是否达到 80%，选错是否可逆。分出默认区、确认区、提问区（`:38-43`）。
5. **百分比只在有证据的地盘上可信。** 跨出仓库边界的事一律进提问区（`:48-52`）。
6. **提问问不出来的东西靠对照物撞出来**（`:58-61`）。
7. **提问区的选项固定三段。** 选什么、好处、代价（`:103-120`）。每批不超过 4 题（`:91-98`）。
8. **每一问都要落盘**（`:172-177`）。

### 6.3 finalize 的 8 道硬检查

任何一道失败，退出码非 0 并撤销 `ready`。

1. 契约文件存在。
2. 正式清单校验（已登记时）。
3. 打回之后没改过契约的，不许重新 finalize（`WI\scripts\session.mjs:861`）。
4. 结构校验。调用 `validate-goal-contract.mjs`，共 14 项。
5. `[A]` 档冒烟。
6. 口径闸门。契约引用 mock.html 而访谈没问过复刻精度，拒收（`:940`）。
7. 残留风险对账（`:959`）。
8. 交接指令长度（`:979`）。

下列 5 项只告警不拒绝：契约不在仓库根下、非 `[A]` 段点名、疑似人验段、一条 `[A]` 都没有、声明像素级但没点名规格源。此外还有两类只告警不拒绝：旧任务未登记交付的提醒（`WI\scripts\session.mjs:852`）和契约校验器自己的 WARNING（`:873`）。

### 6.4 测试与评测

- 7 个测试文件 2230 行，411 个静态断言点。大部分断言走进程边界，检查退出码、文案和盘上文件。delivery 和 grilling-ignore 两个测试文件有一部分在进程内直接调用函数、断言返回值。
- `evals.json` 有 4 例 30 条断言，其中 programmatic 17 条、judgment 13 条。
- 技能根下没有 history.json、output-evals.json、trigger-evals.json、trigger-benchmark.json。
- `R\scripts\run-evals.mjs:15-21` 列出的评测五件套不含 `evals/evals.json`，`:93-107` 只执行 `run-tests.mjs`。
- WI 的测试不在 `R\package.json` 的 `test` 脚本里。

### 6.5 文档与实现的五处不一致

| 文档说 | 实现是 |
| --- | --- |
| `WI\SKILL.md:61`：前一阶段的状态不是 done 或 skipped 时，不得进入下一阶段 | `WI\scripts\session.mjs:152`：闸门只查本阶段自己的产物，不查上游阶段状态 |
| `WI\SKILL.md:56-57`：finalize 列 3 项检查 | 代码有 8 项。口径闸门在 SKILL.md 里 0 次出现 |
| `WI\SKILL.md:11`：自己不产出任何文件 | `export-dossier.mjs` 产出 dossier.html；init 写 `.gitignore`；revise 写归档目录 |
| `WI\references\design.md:20-22` 和 `WI\SKILL.md:96-97`：投影库两载体共用一份实现 | `WI\scripts\lib\dossier.mjs:3-5`：是两份尚未合并的副本 |
| `WI\references\design.md:5`：与 description 同步收窄 | frontmatter 的 description 只有名字 |

### 6.6 真实语料统计

**方法。** 扫描本机 10 个仓的 `.aes-workflow/grilling/*/`，共 131 个案例目录。按 rounds.jsonl 的文件内容去重后是 105 例，来自 9 个仓。时间范围 2026-08-13 到 2026-11-15。数字由主会话用脚本复算，再由事实核查轮独立复算一遍，主要数字全部复现。

| 指标 | 全部 105 例 | 2026-09-01 之后的 61 例 |
| --- | --- | --- |
| 轮次行总数 | 2879 | 不计 |
| 按档：默认区 / 确认区 / 提问区 | 1008 / 526 / 1344 | 583 / 248 / 810 |
| 按阶段：访谈 / 对照物 / 契约 | 1913 / 516 / 450 | 不计 |
| 每例行数：最小 / 中位数 / 最大 | 2 / 21 / 89 | 不计 |
| 行数达到 60 的案例 | 9 例 | 不计 |
| 推荐被推翻：默认区 / 确认区 / 提问区 | 1.7% / 4.6% / 13.2% | 2.6% / 3.6% / 14.2% |
| 至少有 1 次推翻的案例 | 71 例（67.6%） | 不计 |
| 选项带 pros 和 cons | 37.5% | 32.9% |
| 选项带 covers | 24.9% | 15.7% |
| 进入过契约阶段 | 69 例（65.7%） | 不计 |
| 未进入契约阶段：停在访谈 / 停在对照物 | 28 例 / 8 例 | 不计 |

另外七项。

1. **response type（回应类型）用了 6 种。** 设计了 9 种。按校验器的缺省归类规则，单选占 90.6%，长文本 4.3%，多选 2.2%，布尔 1.3%，短文本 1.0%，证据 0.6%。number、date_time、ranking 三种 0 次。
2. **已完成的 69 例里，提问行 903 条。** 其中一部分没有答案，比例取决于判定口径。行内没有任何答案键的，是 108 条（12.0%）。把答案键存在但取值为空的也算上，是 177 条（19.6%）。按问题去重后，在该案例的任何一行里都没有答案的问题，是 48 到 61 个。成因本次没有拆分。
3. **delivery 登记是 0 次。** 127 个 manifest 里没有一个是带 `delivery` 块的。2026-10-23 新增的 delivery、submission-check、revise 在本机语料里没有真实使用记录。
4. **rounds 行里有字段表以外的键。** 出现最多的八个：`status` 71 次、`steelman` 32 次、`crux` 24 次、`approval_status` 23 次、`flip_variables` 22 次、`concrete_scenario` 20 次、`web_artifact_confirmed` 20 次、`required_rework` 18 次。校验代码不拒绝未知键。
5. **选项三段式的落地率低于规则要求。** `asking.md:103` 写「一段都不省」。2026-09-01 之后，选项带 pros 和 cons 的占 32.9%，带 covers 的占 15.7%。
6. **有 65 个案例目录带 `1-interview/facts/`。** 说明调查 subagent 的分片机制在约一半的案例里被用过。
7. **墙钟时长。** 首末记录时间戳之差的中位数是 177 分钟。超过 3 小时的有 50 例（47.6%），超过 6 小时的有 31 例（29.5%），最长 3647 分钟。时长包含用户离开的时间。

**读法上的限制。**

- 三档加总是 2878 行。另有 1 行的 tier 写的是 `user-authorized-execution-change`，不属于这三档。
- 「推荐被推翻」只统计写了 `overturned_recommendation: true` 的行。默认区的推翻如果改写成提问区的新行，会计入提问区。
- 「没有答案」的提问行有三种可能成因：工具收到的答案没有回写、问题被后来的答案作废、用户叫停。三者没有分开。
- 语料的任务类型偏技能开发。product-research 的 17 例和 WDP6-product 的 18 例是产品类需求。
- 案例日期按目录名的前缀截取。有一个案例的前缀写成 `20260915-`，本报告按 2026-09-15 计入「2026-09-01 之后」。

### 6.7 七个概念的有无

| 概念 | WI 现状 | 证据 |
| --- | --- | --- |
| (a) 未知项清单、fog | 没有 fog。`context.md` 有「决定边界未知项」和「未知项」两个可选节，不在 6 个必填节里 | `WI\scripts\session.mjs:157` |
| (b) 把未知项分流给 subagent 研究 | 有事实调查 subagent，有四分类 Fact / User decision / Agent-owned / Blocked。subagent 只在访谈开头派一次，没有按未知项逐条分流的队列 | `W\aes-interview\SKILL.md:32`、`:46-52` |
| (c) 访谈结论坍缩成 spec | 没有 spec。`contract.md` 承担这个角色 | `W\aes-goal-contract\SKILL.md:169` |
| (d) 拆票 | 没有。只有逃生口：一个任务最多七条验收条件 | `WI\scripts\validate-goal-contract.mjs:132` |
| (e) 地图与决策档案分层 | 没有。每个案例一份 dossier，跨案例视图不落盘 | `WI\SKILL.md:103` |
| (f) 单会话假设 | 没有显式的会话模型。续跑靠重读 manifest | `WI\SKILL.md:42-43` |
| (g) 访谈质量评测 | 没有运行过的证据 | 第 6.4 节 |

---

## 7. 三方对比

| 维度 | A | B | WI |
| --- | --- | --- | --- |
| 定位 | 多会话规划：地图加决策票 | 全流程：Work Item 加 12 类记录加工具闸门 | 单目标缔约：三阶段编排器 |
| 触发 | 用户输入。grilling 可由模型触发 | 18 个技能全部用户输入 | 名字触发 |
| 未知集枚举 | 会话内用 design tree，地图级用 fog 清单 | 地图级用 fog 加票。设计记录有「未决问题」节 | 没有显式模型 |
| 归属分诊 | 事实归 Agent，决定归用户。票型 4 类 | 四分类。内容来自你的家族 | 四分类加 2×2 分诊。是源头 |
| 提问形式 | 整轮前沿，编号加推荐答案，yes 即接受 | 适配层 5 条规则。方法用你 08-14 版的 asking.md | 默认区、确认区一行一条。提问区三段加百分比，每批不超过 4 题 |
| 答案记录 | 不落盘。只有结论评论 | rounds.jsonl 旧版，加 `research/interview-research.md` | rounds.jsonl、context.md、contract.md、dossier.html |
| 终止判据 | frontier 为空，用户确认 | 五维自评加收口审计。内容来自你的家族 | 五维自评无「未定」加收口审计。done 闸门当场校验 |
| 交接物 | to-spec，只写在 docs 里。然后 to-tickets | 改写 work-item.md。这一跳没有闸门 | contract.md 加两段交接文本加 dossier.html |
| 机器校验 | 0 | `awf` 至少 8 条闸门。23 条不变量映射到测试。至少 5 处工具弱于文本 | manifest 单一写入者。3 个阶段闸门。finalize 8 道硬检查。契约校验 14 项 |
| 测试 | 0 | Python 189 个，Rust 117 个 | 411 个静态断言点，只测脚本 |
| 行为评测 | 没有 | 有规格，16 个用例，0 次执行。另一组 9 条用例实跑过 1 次，4 通过 | 有题库，4 例，0 次运行记录 |
| 会话模型 | 一会话一票。每张实施票新窗口 | 续跑靠重读记录。有会话转图入口 | 没有显式模型 |
| 人机边界 | HITL 票，Agent 不得代答 | 人工确认凭证字段。`[x]` 是唯一来源。豁免要五要素 | 默认区不反对即定。契约确认时「沉默或未回复都不是确认」 |
| 规则正文体量 | 128 行加 30 行 | 1505 行加 1042 行加 2284 行 | 127 行加 393 行。三个子技能另有 741 行 |
| 真实使用证据 | 作者文档里的故障记录。你 1 次完整实跑 | 47 张票，使用窗口 2026-08-21 到 09-14 | 105 例 |
| 平台依赖 | Claude Code 和 Codex 的 frontmatter 字段。为 GitHub 设计 | 只对 Windows 负责。Rust、Python、pwsh | Node |

三点读法。

1. **WI 的独有投入是对照物阶段。** 它贡献了 18% 的轮次（516 / 2879）。A 把 prototype 列为可选票型。B 的 47 张票里 prototype 是 0 张。
2. **A 和 B 在「事实归 Agent、决定归用户」上是同一个原则。** A 的首版 grilling（2026-05-31）就写了 `If a question can be answered by exploring the codebase, explore the codebase instead.`。B 的四分类来自你的家族。谁先谁后，本次没有考证。
3. **三方的「重」落在不同地方。** A 重在 tracker 协议。B 重在工具和记录 schema。WI 重在契约校验和交付登记。

---

## 8. 对 workflow-interview 的改进参考

### 8.1 先确认不动的六项

这些是 WI 相对于两个参照系的优势。第 8.2 节的建议都不触碰它们。

1. **对照物阶段是必经闸门。** 只有差异极小且用户文字确认过才允许 skipped，并且必须带理由。
2. **2×2 分诊和百分比分布。** 两个参照系都没有。
3. **finalize 的 8 道硬检查和可撤销的 `ready`。** 这些检查多半由真实事故驱动，代码注释带日期和来源（例如 `WI\scripts\session.mjs:362-363`、`:516-518`）。
4. **rounds.jsonl 的行级 schema 在写入点校验。** 加上 `overturned_recommendation` 等三个可检索字段。
5. **契约的 `[A]` 到 `[D]` 四档验收和冒烟。**
6. **needs_reinterview（需要重新访谈）的打回生命周期。** 打回同时撤销 `ready`、把 validation 标为 stale。

### 8.2 建议采纳

每条按六项写：要解决的问题、来源、做法、代价、风险、验收方式。

#### R1（P0）行为评测落地

- **问题。** 三方都没有访谈质量的证据。WI 有题库但没有执行它的程序，也没有运行记录。2026-08-31 定下的 10 个判别场景从未执行。7 个测试文件只断言命令行行为。
- **来源。** B 的 `behavior-eval.yaml` 用 16 个用例写清了「访谈做对了长什么样」，比如 `fact-does-not-consume-a-round`、`closure-audit`、`acceptance-reopens-ambiguity`。B 的 `real-aes-regression-gate.md` 给出了晋级门的形态。B 的失败教训也要吸收：用事件流测量，「实际量的是噪声」。
- **做法。**
  1. 把 B 的 16 个用例里与 WI 相关的约 9 个，加上 08-31 的 10 个判别场景，改写成 WI 的题库。
  2. 输入用你真实语料里的任务陈述原文。期望产出对照当时被推翻或被问回的记录。
  3. 评分只读盘上产物：rounds.jsonl、context.md、contract.md。不依赖宿主的事件流。
  4. 晋级门沿用 B 的形态：从「未验证」到「已验证」需要 N 个真实案例全部通过。
  5. 载体用 parking-skill-creator 已有的评测链：history.json 和 output-evals.json。
- **代价。** 一次性改写题库。之后每轮评测消耗 token。
- **风险。** 语料偏技能开发。需要从 product-research 和 WDP6-product 补产品类题目。
- **验收。** 至少跑通一轮，每例有通过或失败的结论，history.json 有记录。第一批建议测三个语料里已经看到的现象：推荐被推翻率、选项三段式的落地率、没有答案的提问行。

#### R2（P0）升级出口

- **问题。** WI 没有会话模型。语料里有 9 例的行数达到 60，最大 89 行。`asking.md:79-81` 自己写了「或者这个任务太大，该拆成几件能独立交付的事」，但后面没有对应的动作。2026-08-29 的 web 能力盘点已经诊断出根因，建议放弃「单会话跑完三阶段」的默认。纯对话版至今没有改。
- **来源。** A 的入口判据（`A\skills\engineering\wayfinder\SKILL.md:112`）和会话数判据（`A\docs\engineering\wayfinder.md:11`）。B 的「从长大了的会话转入」（`B-eng\aes-wayfinder\SKILL.md:125-129`）。
- **做法。**
  1. **入口判据。** 请求命中任一条，就先问用户这是单目标还是 story 级：请求里有 3 个以上可以独立交付的子结果；用户自带地图或票；用户明确说整个 Story。
  2. **中途判据。** 访谈中命中任一条就停止提问：分诊之后提问区仍多于 7 条；验收条件需要多于 7 条；rounds 行数超过 40；宿主提示上下文告急。前三个阈值是初始值，由回放校准。
  3. **升级包。** 由 `session.mjs` 新增子命令 `escalate` 生成。内容是 `context.md` 的各节，加一个「已定结论索引」。索引从 rounds 的默认区、确认区和已答的提问行投影而来。升级包只读投影，不新建真源。
  4. **接收端。** story-workflow 把升级包读成「已有决定」加「尚未明确」，不要求用户重述。
- **代价。** `session.mjs` 增加 1 个子命令，估计 80 到 120 行。SKILL.md 和 asking.md 各加一节。story-workflow 加一条入口规则。
- **风险。** 误升级。判据默认保守，不命中就不升级。
- **验收。** 用 9 个大案例回放，看判据是否在合理的时点触发。重点回放 `aes-agent` 仓的 `2026-08-30-aesagent-workflow-workbench`（72 行，后来手工拆成 3 份契约）。

#### R3（P1）人工回应凭证

- **问题。** 默认区和确认区是「不反对就算定」。已完成的 69 例里，12% 到 20% 的提问行没有答案（第 6.6 节）。阶段闸门只查结构。Agent 可以在用户没有看到清单时就写入默认区行并推进。2026-08-31 的审计把这类问题记为「有记录、无拦截」。
- **来源。** A 的 HITL 原则：`a grilling agent that answers its own questions has broken this`（`A\skills\engineering\wayfinder\SKILL.md:75`）。B 的 `human_confirmation_artifact_id`：HITL 票关闭时必须指向一份用户确认来源的记录。B 的 18 张 grilling 票全部追溯到了访谈纪要（第 4.10 节）。WI 不需要新建凭证文件，rounds.jsonl 已经是凭证的载体。
- **做法。** 凭证不是文件 ID，是用户的原话。
  1. `round` 命令的默认区和确认区行，`user` 字段从可选改为必填。取值三选一：`ack`（用户看过、没有反对，并附 `user_verbatim`）、`overturned`、`deferred`（用户叫停，转入残留风险）。
  2. 同一批次至少有一行带非空的 `user_verbatim`。一句话「以上 12 条没意见」即可满足。
  3. `stage 1-interview done` 增加一条闸门：存在没有任何 `user_verbatim` 的默认区或确认区批次，拒收。报错文案指明批次。
  4. 提问行没有答案的，要么后续有同一 `q_id` 的答案行，要么标 `deferred`。
  5. 旧案例兼容：没有 `user` 字段的旧行放行，`list` 给出提示。
- **代价。** `session.mjs` 增加 30 到 50 行校验。测试增加 6 到 10 条。
- **风险。** 退化成逐条确认。按批次要求而不是按条目要求，可以避免。两载体共用 `session.mjs`，新闸门对 web 载体同样生效。需要先核对 web 的提交吸收路径能带出 `user_verbatim`。
- **验收。** 新闸门在 69 个已完成案例上回放，核对被拦下的案例是否合理。

#### R4（P1）决策树加 fog 清单

- **问题。** 分诊只处理「已经想到的」待定项。想不到的不会被分诊。2026-08-31 的审计把一次真实事故归因为「采样偏差」：整体性的属性不属于任何一行变化，所以没有被问到。`context.md` 的「未知项」是可选节。
- **来源。** A 的 design tree（`A\skills\productivity\grilling\SKILL.md:6`）。A 的 fog 判据（`A\skills\engineering\wayfinder\SKILL.md:88`）和广度优先（`:112`）。
- **做法。**
  1. 在调查事实之后、批量提问之前，`context.md` 增加两个必填节：「决策树」和「尚未明确」。
  2. 决策树的根是目标一句话。一层分支是会改变结果的开局决定。叶子是依赖上游答案的决定。树只记结构，不记答案。
  3. 「尚未明确」一行一条，注明它依赖哪个决定。
  4. 现有的「未知项」节升为必填。可以为空，但要写明。
  5. 每轮回答之后重算。问题能精确表述了，就毕业为提问或默认区条目。超出目标的，移入契约的范围外。
  6. 收口审计增加一条判据：每个分支都已访问或已划出范围。「尚未明确」为空，或每条都已转入残留风险。
  7. `stage 1-interview done` 检查两个新节是否存在。
- **代价。** `W\aes-interview\SKILL.md` 增加约 25 行。`context.md` 模板增加 2 节。`session.mjs` 的必填节列表增加 2 项。测试增加 3 条。
- **风险。** 小任务也要画树，变成仪式。允许树只有根，并写明理由。
- **验收。** 用 `2026-08-30-aesagent-workflow-workbench` 和 2 个大案例回放：新模型下列出的分支，是否覆盖了当时漏掉的维度。

#### R5（P1）`ready → handed_off` 状态对

- **问题。** `ready` 之后没有「已经被接走」的状态。`list` 用文件修改时间提示陈旧，而 2026-08-31 的复检已经写明修改时间不是可靠的陈旧证据。契约被接走之后，WI 里没有记录。aes-issue-worker 以 `issue.contractDigest` 和 `issue.acceptanceCriteria` 为输入（`W\aes-issue-worker\SKILL.md:30`），不读取 contract.md 文件。
- **来源。** B 的规定：`ready` 只表示等待用户确认，用户确认后写 `handed_off`（`B-eng\aes-wayfinder\SKILL.md:135-139`）。你自己的 story-map spec 也接受了这个状态对，但没有实现。
- **做法。**
  1. `session.mjs` 新增子命令 `handoff`。把 status 从 `ready` 改为 `handed_off`，记录时间和执行者标识。
  2. `list` 区分「待接」和「已接」。
  3. `handed_off` 之后契约文件发生变化，标为 stale。复用现有的摘要比对。
- **代价。** `session.mjs` 增加约 40 行。测试 4 条。SKILL.md 的终态报告一节增加 3 行。
- **风险。** 执行者不调用这个命令。它是可选动作，不影响现有流程。
- **验收。** 单元测试通过。`list` 的输出能区分两种状态。

#### R6（P2）反例复查

- **问题。** WI 没有固定的反方论证步骤。只有一次可选的只读对抗审查（`WI\references\delivery-policy.md:137`）。语料里已经有人临时加了 `steelman` 32 行、`crux` 24 行、`flip_variables` 22 行、`concrete_scenario` 20 行。这说明实践中在做反例复查，但 schema 没有它的位置。
- **来源。** B 工程版的规则（`B-eng\aes-interview\SKILL.md:30`）：`至少用一个反例、隐藏假设或冲突场景复查先前答案`。A 自己指出的失败模式（`A\docs\productivity\grill-me.md:25`）：连续答四十个「同意」，最后拿到一份 Agent 写的、用户点头的计划。
- **做法。** 收口审计之前加一步「反例探针」。对五个维度里每个标「已定」的维度，写一个会打破它的具体场景。用户原话没有覆盖这个场景的，把维度降为「部分」，并生成一个提问或默认区条目。结果记为 rounds 的 `confirm` 行，`triggered_by` 写 `recheck:<维度名>`。不新增记录类型。
- **代价。** `W\aes-interview\SKILL.md` 增加约 10 行。不改脚本。
- **风险。** 仪式化。每个维度最多一个反例。
- **验收。** 纳入 R1 的行为评测用例。

#### R7（P2，可选）非阻塞调查

- **问题。** WI 是先调查、后提问，两个步骤串行（`W\aes-interview\SKILL.md:22`、`:59`）。调查时间长时用户在等。
- **来源。** `A\skills\productivity\grilling\SKILL.md:28`：`Don't block on it … only the questions downstream of it wait for the sub-agent to report; ask the rest of the frontier now.`
- **做法。** 调查步骤允许先发出不依赖调查结果的那一轮问题。调查 subagent 在后台运行，回来之后再发依赖它的。
- **代价。** 改两处技能文本。
- **风险。** 后来的事实推翻已经问出的问题。用户回答期间后台任务能否唤醒会话，取决于宿主。
- **验收。** 先在 1 个案例上试用，比较墙钟时长。语料里 105 例按首末记录时间戳算，墙钟时长的中位数是 177 分钟（第 6.6 节）。

#### R8（P2，可选）schema 版本号加历史语料回归

- **问题。** rounds 行没有 schema 版本号。manifest 有 `schema_version`，语料 127 个都是 1。校验只查必填，不拒绝未知键。语料里出现了 60 种字段表以外的键。2026-08-31 修复校验器时，你手工验证过 15 份历史契约仍然有效。这个结果只留在当时的会话记录里，没有写进调研报告，也没有做成自动的。
- **来源。** B 的协议版本和迁移文档。反面证据是 B 的版本号三处不一致，并且 20 天升了 4 次。A 的 changeset。
- **做法。**
  1. rounds 行加 `schema_version`，与 manifest 的版本对齐。
  2. 把 105 例语料做成只读回归夹具：每次改校验器，全量重放一遍，报告多少例仍然有效。
- **代价。** `session.mjs` 增加 15 行左右。一个回归脚本。
- **风险。** 语料里有任务原文。入库前需要脱敏，或者只在本地跑。
- **验收。** 改一次校验规则，回归脚本能报出受影响的案例数。

### 8.3 不建议采纳

| 编号 | 不采纳 | 理由 | 证据 |
| --- | --- | --- | --- |
| N1 | 把 tracker 地图搬进 WI | story-workflow 已经承接。2026-08-29 的路由调研已经裁定不引入第二套设计记录体系。A 的地图协议没有机器校验，并且有一个语义洞 | `W\story-workflow\references\matt-routing.md:7`；`R\docs\research\aes-workflow-engineering-路由与门禁思想-2026-08-29.md:163`；`M\skills\README.md:43` |
| N2 | B 的全量记录 schema | 同一份调研的判断：「单张 story 子票若各背七份记录会窒息」。B 自己的红队记录：1722 行固定阅读门槛 | 同上 `:169`；`B\workflow\wayfinder-upstream-distill\research\field-red-team-research.md:39` |
| N3 | Python 或 Rust 工具链 | 本仓约定内置脚本只写零依赖的 mjs。B 至少 5 处工具弱于文本。B 换工具之后流程停用 | `R\AGENTS.md`；`B\cli\awf\src\workflow\records.rs:1188` |
| N4 | 用 grilling 替换现有提问法 | WI 的分诊、百分比、三段式更细。grilling 自己的文档承认「连续同意」的失败模式。结构化选项与 A 的立场相反，这是价值观分歧，见第 9.1 节 | `A\.out-of-scope\native-question-tool.md:9` |
| N5 | 回复文风 linter（自动检查程序） | 你的全局 AGENTS.md 已经规定了文风。B 的回复检查「只记不打回」，18 个技能里 0 个使用豁免配置。收益没有证据 | `B-eng\aes-using-workflow\scripts\reply_check.py:2` |
| N6 | 提问轮数上限 | 三方一致不设。A 明确拒绝。WI 现行规则同向。B 的行为评测写 `fixed_round_cap: false` | `A\.out-of-scope\question-limits.md:7`；`WI\references\asking.md:19-20` |

### 8.4 分期路线

| 期 | 内容 | 先后依赖 |
| --- | --- | --- |
| P0 | R1 行为评测、R2 升级出口 | 两条互不依赖。R1 先跑一轮，给后面的建议提供基线 |
| P1 | R3 人工回应凭证、R4 决策树加 fog 清单、R5 状态对 | R4 的验收依赖 R1 的题库。R3 和 R5 可以独立做 |
| P2 | R6 反例复查。可选：R7 非阻塞调查、R8 schema 版本 | R6、R7、R8 等 R1 的第一轮结果出来后再定做不做 |

### 8.5 与旧路线图的关系

两轮调研的旧报告里一共留下 39 条与 WI 相关的待办：08-29 三份报告 14 条，08-31 四份报告 25 条。合并成一张表是本次调研做的。逐条核对的结果是：已落地 9 条，部分落地 12 条，未动 15 条（含 1 条未按原样落地），未吸收 1 条，不适用或搁浅 2 条。第 8.2 节的建议覆盖了其中 3 条未动和 2 条部分落地的条目。

| 旧条目 | 现状 | 对应建议 |
| --- | --- | --- |
| 判别场景评测 | 未动 | R1 |
| 放弃单会话跑完三阶段 | 部分落地。web 版改了，纯对话版未改 | R2 |
| F4 覆盖账 | 未动 | R4 |
| F6 版本绑定 | 部分 | R3、R5 |
| F8 模板与校验不一致 | 未动 | R8 |

---

## 9. 双向 steelman 与关键问题

每一节先写对立面的最强论据，再写反驳，最后写裁决。

### 9.1 steelman 一：「WI 应该更靠近 A，瘦成轻量原语」

**最强论据。**

1. A 的作者是高频真实用户，550 个提交。B 的红队记录给「有人用」这一条判据打了 0 分（`B\workflow\wayfinder-upstream-distill\research\field-red-team-research.md:70`）。
2. WI 在 2026-10-23 新增的 delivery、submission-check、revise，在本机 131 个案例目录里使用次数是 0（第 6.6 节）。工具先于需求。
3. WI 的文档与实现已经有五处不一致（第 6.5 节）。规则越多，脱节越多。

**反驳。**

1. WI 的 8 道 finalize 硬检查多半由真实事故驱动。A 没有等价物，并且在文档里记着多条未修复的故障（`A\docs\engineering\wayfinder.md:69`、`:84`）。
2. A 的轻来自不做持久化。代价是访谈结论 `The conversation, and nowhere else`（`A\docs\engineering\grill-with-docs.md:37`）。你的 105 例语料之所以存在，是因为 WI 落盘。
3. B 的问题不是「有工具」。B 的问题是工具与文本脱节，加上 1722 行的固定阅读门槛。WI 的脚本是状态写入者和闸门，不要求 Agent 读上千行协议。

**裁决。** 不整体靠近 A。只借 A 的三条判据：fog 判据、会话数判据、HITL 原则。它们分别落在 R4、R2、R3。

**一处价值观分歧：结构化选项。** A 的立场（`A\.out-of-scope\native-question-tool.md:9`）：结构化选择器把模型推向带预制答案的选择题，这与访谈的目的相反。支持 A 的证据在你自己的语料里：2026-08-31 的那次事故，形式上就是一次口径被预制答案吸收。WI 的立场：候选是靶子不是结论；百分比分布传递置信的形状；分诊之后没把握的项才进提问区。裁决：保留 WI 的结构化选项，把 A 的告诫落实成两条做法。一是整体性属性不进默认区，口径闸门已经在做。二是提问区保留自由作答的出口，语料的提问行里已经在用 `allow_custom` 字段。

### 9.2 steelman 二：「WI 应该更靠近 B，把不变量全部工具化」

**最强论据。**

1. 文本规则的落地率可以测量，而且低。选项三段式是 32.9%。提问行无答案是 12.0% 到 19.6%。B 的结论是「规则由工具管，不靠人记得」（`B-eng\aes-using-workflow\references\protocol.md:11`）。
2. B 把 23 条不变量映射到测试之后，写明「那条断言让登记重新可信」（`B-eng\aes-wayfinder\references\upstream-parity.md:12-13`）。
3. B 的人工确认凭证在真实使用里起了作用：18 张 grilling 票全部追溯到了访谈纪要（第 4.10 节）。这是「不变量工具化有效」的一个正面样本。

**反驳。**

1. B 的工具化产生了 2.7 万行 Rust，仍然至少有 5 处工具弱于文本（第 4.8 节）。
2. 本仓约定内置脚本只写零依赖的 mjs。WI 已经有单一写入者和阶段闸门。WI 缺的是两三个小闸门（R3、R4、R5），不是一个命令行产品。

**裁决。** 只借 B 的三个机制：凭证、状态对、把不变量映射到测试的写法。凭证落在 rounds 行上（R3），不新建文件类型。

### 9.3 steelman 三：「WI 不需要动」

**最强论据。**

1. 语料显示 65.7% 的案例进入过契约阶段。系统在真实使用中完成了大多数案例。
2. 你在 2026-08-31 的分析里裁定过：「保留三阶段访谈和有界单任务路径……优先把已有成熟做法变成稳定规则，不先重造另一套平台」（`R\docs\research\2026-08-31-grilling-all-cases-large-task-analysis.md:232`）。
3. story 级的问题已经由 story-workflow 承接。

**反驳。**

1. 34% 的案例没有进入契约阶段，其中 8 例停在对照物阶段。原因没有数据跟踪。
2. 9 例的行数达到 60 以上，最大 89 行。
3. 提问区 13.2% 的推荐被用户推翻。这是一个可以直接改进的数字。
4. R1 到 R6 没有一条是重造平台。最大的改动是 `session.mjs` 增加 2 个子命令。

**裁决。** 做最小集。先做 R1，让数据决定其余几条做不做。这与你在 08-31 的裁定方向一致。

### 9.4 四个可能推翻第 8 节的关键问题

| 编号 | 问题 | 为什么可能推翻建议 | 你的答案如何改变建议 |
| --- | --- | --- | --- |
| KQ1 | 升级出口的接收端是谁？ | story-workflow 现在不调用 WI，也没有在真实产品 Story 上验证过（`W\story-workflow\references\design.md:32`） | 用 story-workflow：按 R2 原样做。用 wayfinder：升级包改成 map 的 Decisions so far 加 Not yet specified 两节。两个都不用：R2 只做升级包落盘和提示 |
| KQ2 | 你是否接受「按批次记录用户回应」？ | 这是分诊效率的核心。多一步确认可能抵消默认区省下的时间 | 接受：R3 做成硬闸门。不接受：R3 降为告警，约束力下降 |
| KQ3 | 评测语料是否代表你的真实需求类型？ | 105 例里大部分是技能开发任务。2026-08-31 的复检也记了这一条（`R\docs\research\2026-08-31-grilling-语料20案例复检-goal-contract结论修订.md:84`） | WI 主要服务技能开发：题库偏技能开发。主要服务产品需求：从 product-research 和 WDP6-product 补题 |
| KQ4 | 没有证据的方法值不值得引入？ | A 和 B 都没有证明自己的访谈方法有效。R4、R6、R7 都是从它们那里借的方法 | 要求先有证据：R4、R6、R7 等 R1 出结果后再定。接受先试后评：按 8.4 节的路线做 |

---

## 10. 附带发现

这些不在调研目标内，但与你接下来的决定有关。

### 10.1 grilling 系列的下架决定被整包同步覆盖

- 2026-09-25 的提交 74d01ef 删除了 `R\skills\matt-skills\` 下的 grilling、grill-me、grill-with-docs 三个技能。提交说明写明：「此后整档安装不再装出这三个入口。」
- 2026-11-01 的提交 3e4007b 同步到 v1.3.2，把这三个技能（各 2 个文件）和 writing-for-agents 的 3 个文件重新加了回来。
- 上游没有下架过这些技能。它们的历史里只有新增和目录搬迁。
- 现在的用户级 `~/.agents/skills/` 里，grilling、grill-me、grill-with-docs 又出现了。grilling 的 description 含 'grill' 触发词，是语境触发，不是名字触发。

这条记录说明：本地的「不装」决定没有记成机器可查的形式，一次整包同步就能覆盖它。可以借 B 的 parity 表写法：每条本地裁定指向一个检查。落点有两个候选，需要你裁定：安装器（`R\scripts\install-skills.mjs`）的排除清单，或者把目录移进 `R\skills\deprecated\`。

### 10.2 本地检出的分支落后上游 19 个提交

`A\` 检出的分支停在 2026-10-29（d1478fc，分支 branch-2）。本地仓库已经取回到最新的远端提交（bbadaa6，2026-11-27），只是没有切过去。上游比检出分支多 19 个提交。与 wayfinder 链路相关的 3 个：

| 提交 | 日期 | 改动 |
| --- | --- | --- |
| 9223538 | 2026-11-27 | to-tickets：票的 Parent 节先写父 issue 的标题，再写引用。改 1 行 |
| a496f55 | 2026-10-29 | implement-spec：每张票和代码审查的修复各用一个全新的实施 subagent。改 2 行 |
| 2b7ab8c | 2026-11-25 | GLOSSARY-FORMAT：定义里提到别的术语时加粗，并写出两者的关系。改 3 行 |

其余 16 个提交里，13 个集中在 in-progress 的 chief-of-staff（6 个）、software-factory（5 个）和 CI 的 frontmatter 检查（2 个）。另 3 个是上述两个改动的合并或修补提交。上游在 2026-11-19 新增了 frontmatter 检查脚本 `scripts/check-frontmatter.mjs` 和对应的 CI。本地检出的分支里没有这两个文件。

### 10.3 第三方仓库 wayfinder-maps

`M\` 是 rengwu/wayfinder-maps，Go 语言。它是只读的命令行和查看器，与 A 的技能各自独立，只共享磁盘格式。它补了 A 没有的六块：

1. lint：README 列出 12 类 error、5 类 warning。
2. 状态靠派生，不存 `status:` 字段。
3. `undermined_by`：标记「前提后来被打破」的决定。
4. `claimed_at` 加 72 小时过期。
5. 提交前的 7 项校验清单。
6. 测试和 CI。

它列了三处有意的改动（`M\skills\README.md:39-43`）：票不删除（原文说明这是文件存储才需要的保护，基于 tracker 的方案不必采用）；给前提后来被打破的决定加 `undermined_by` 标记；范围外的票是关闭状态，会让被它阻塞的票变成可取。后两处对应 A 的缺口。

本节的六块和三处改动来自深读记录。事实核查轮核对了其中的 lint 条数、72 小时过期和 7 项校验清单的出处。

---

## 11. 附录

### 11.1 文本指标

规范词计数的做法：统计 must、never、always、only、do not、cannot、required、必须、不得、不要、不许、不能、禁止、一律、只有、务必 的命中次数。结果含误命中，只作量级参考。「代码围栏」一列数的是围栏行数，是代码块个数的两倍，含列表内缩进的围栏。

| 文件 | 行数 | 字节 | 节标题 | 代码围栏 | 指向其它文件的链接 | 规范词 |
| --- | --- | --- | --- | --- | --- | --- |
| `A\skills\engineering\wayfinder\SKILL.md` | 128 | 12536 | 17 | 4 | 0 | 20 |
| `A\skills\productivity\grilling\SKILL.md` | 30 | 2107 | 0 | 2 | 0 | 3 |
| `A\skills\engineering\to-spec\SKILL.md` | 75 | 3118 | 8 | 0 | 0 | 3 |
| `A\skills\engineering\to-tickets\SKILL.md` | 105 | 5917 | 10 | 0 | 0 | 7 |
| `A\skills\engineering\ask-matt\SKILL.md` | 97 | 12691 | 8 | 0 | 1 | 8 |
| `A\skills\productivity\writing-for-agents\SKILL.md` | 81 | 10967 | 7 | 0 | 2 | 22 |
| `B-eng\aes-using-workflow\SKILL.md` | 153 | 14064 | 10 | 0 | 6 | 23 |
| `B-eng\aes-wayfinder\SKILL.md` | 155 | 9484 | 11 | 0 | 0 | 25 |
| `B-eng\aes-interview\SKILL.md` | 62 | 3672 | 5 | 0 | 0 | 9 |
| `B-eng\aes-todo\SKILL.md` | 176 | 13777 | 11 | 2 | 0 | 39 |
| `B-eng\aes-finish\SKILL.md` | 95 | 7573 | 2 | 0 | 0 | 26 |
| `B-prod\aes-interview\SKILL.md` | 205 | 9250 | 21 | 10 | 2 | 7 |
| `B-eng\aes-using-workflow\references\protocol.md` | 1042 | 63818 | 36 | 28 | 0 | 90 |
| `B-eng\aes-using-workflow\references\record-shapes.md` | 509 | 23522 | 33 | 18 | 0 | 23 |
| `WI\SKILL.md` | 127 | 8343 | 9 | 4 | 7 | 11 |
| `WI\references\asking.md` | 177 | 10582 | 8 | 6 | 0 | 12 |
| `WI\references\delivery-policy.md` | 165 | 19452 | 11 | 8 | 0 | 40 |
| `W\aes-goal-contract\SKILL.md` | 299 | 21534 | 11 | 8 | 11 | 23 |
| `W\aes-prototype\SKILL.md` | 232 | 12549 | 16 | 12 | 4 | 14 |
| `W\story-workflow\SKILL.md` | 63 | 9302 | 5 | 0 | 1 | 7 |

三点读法。

1. A 的 SKILL.md 不依赖其它文件。指向其它文件的链接是 0 到 2 个。B 和 WI 用链接做渐进披露。
2. B 的规则主体在 protocol.md 和 record-shapes.md，两个文件合计 1551 行。18 个 SKILL.md 是入口。
3. WI 的 delivery-policy.md 平均每行 118 字节，是 asking.md 的 2 倍。单行信息密度高。

### 11.2 旧结论与现状

| 旧结论 | 出处 | 现状 |
| --- | --- | --- |
| B 的命令面是 workflow_tool.py，5271 行，wayfinder 专属命令 12 到 13 条 | `R\docs\research\wayfinder-双变体与票协议深读-2026-08-29.md` | Python 工具 2026-09-15 退役。Rust 的 `awf` 承接 |
| B 的「24 小时陈旧认领警告只存在于文档」 | 同上 `:46` | 2026-11-02 删除 reclaim 命令，改为 frontier 查询里认领超过一天的提醒 |
| B 的不变量是 15 条 | 同上 `:97` | 23 条 |
| 旧报告概括「普通请求不会自行加载这套流程」 | `R\docs\research\aes-workflow-engineering-路由与门禁思想-2026-08-29.md:24` | 这个概括漏了一句。入口 description 自 2026-08-02（提交 f36a285）起就写着「仓库声明用 AES Workflow 时，没点名也要先用它」。description 与 README 的矛盾一直存在 |
| B 的 engineering 有 14 到 15 个技能（旧报告两处写法不同） | 同上 | 18 个 |
| B 是「一任务一 worktree」 | 同上 `:168` | 新增共用档。调查类工作不建 worktree |
| 不在 story 级引入第二套设计记录体系 | 同上 `:163` | B 新增了契约形态（验收条件五条及以下），采用你的 Goal Contract |
| A 最长的已晋级技能是 140 行 | `R\docs\research\mattpocock-skills设计思想与写技能原则全景-2026-08-29.md:102` | `A\skills\engineering\pr\SKILL.md` 有 170 行 |
| A 的研究路径是 `G:\GIT\AI_WorkFlow_ref\mattpocock-skills` | 同上 | 现在是 `G:\GIT\AI_WorkFlow_ref\0.skills\mattpocock-skills` |
| 「地图产决策不产交付、走完即交接、坍缩不可省」 | 2026-08-29 经 ask-matt 向你讲解时的结论 | 原理仍然成立，写在 `A\skills\engineering\ask-matt\SKILL.md:54` 和 docs 里。wayfinder 自己的 SKILL.md 自 2026-07-02 起没有交接步 |

### 11.3 未读与未把握

**A。**

- GitHub issue 的正文没有读。只知道标题和 docs 页的转述。
- `gh issue create --parent`、`--blocked-by` 这些命令是否真实存在，没有验证。
- prototype 的 LOGIC.md 和 UI.md、codebase-design 的两份文件、tdd、code-review 没有读全文。
- wayfinder-maps 只读了 README、skills 和 CI。

**B。**

- `B\cli\awf\src\cli.rs` 只读了约 700 行。`console.rs` 没有读。`cli\awf\tests` 只做了检索。
- `workflow/` 下多份大设计只读了标题和关键决策段。
- 5 处「工具弱于文本」，4 处的行号经事实核查轮核对。第 5 处（`contract.rs:480-644`）来自深读记录，没有核对。
- 「认领到关闭相差 0 到 1 秒」是票头两个字段的差值。字段由谁写、是否批量回填，没有核对。

**WI。**

- 测试没有运行。411 是静态断言点数。
- `W\workflow-interview-web` 的 server、publish、continuation 三份脚本没有读。
- `/goal` 审计器的实际行为没有验证。
- 语料里「没有答案」的提问行有三种可能成因，没有分开。
- 墙钟时长是首末记录时间戳之差，包含用户离开的时间。
- 「15 份历史契约仍然有效」出自 2026-08-31 的会话记录，没有落盘成文件，本次无法从文件核实。

**通用。**

- 主会话回源核对了约 70 条关键引用。4 个事实核查员逐条回源核对了全文约 750 条引用和数字。结果记在 11.5 节。

### 11.4 关键文件索引

| 对象 | 文件 |
| --- | --- |
| A 地图协议 | `G:\GIT\AI_WorkFlow_ref\0.skills\mattpocock-skills\skills\engineering\wayfinder\SKILL.md` |
| A 访谈原语 | `G:\GIT\AI_WorkFlow_ref\0.skills\mattpocock-skills\skills\productivity\grilling\SKILL.md` |
| A 调用约定 | `G:\GIT\AI_WorkFlow_ref\0.skills\mattpocock-skills\.agents\invocation.md` |
| A 拒绝清单 | `G:\GIT\AI_WorkFlow_ref\0.skills\mattpocock-skills\.out-of-scope\` |
| A 设计说明 | `G:\GIT\AI_WorkFlow_ref\0.skills\mattpocock-skills\docs\engineering\wayfinder.md` |
| B 协议 | `G:\GIT\AI_WorkFlow\aes-workflow\skills\engineering\aes-using-workflow\references\protocol.md` |
| B WayFinder 移植 | `G:\GIT\AI_WorkFlow\aes-workflow\skills\engineering\aes-wayfinder\SKILL.md` |
| B parity 表 | `G:\GIT\AI_WorkFlow\aes-workflow\skills\engineering\aes-wayfinder\references\upstream-parity.md` |
| B 访谈适配层 | `G:\GIT\AI_WorkFlow\aes-workflow\skills\engineering\aes-interview\SKILL.md` |
| B 行为评测规格 | `G:\GIT\AI_WorkFlow\aes-workflow\tests\skills\aes-grilling\behavior-eval.yaml` |
| B 红队记录 | `G:\GIT\AI_WorkFlow\aes-workflow\workflow\wayfinder-upstream-distill\research\field-red-team-research.md` |
| WI 入口 | `G:\GIT\AI_WorkFlow\parking-agents-manual\skills\workflow\workflow-interview\SKILL.md` |
| WI 提问方法 | `G:\GIT\AI_WorkFlow\parking-agents-manual\skills\workflow\workflow-interview\references\asking.md` |
| WI 状态机 | `G:\GIT\AI_WorkFlow\parking-agents-manual\skills\workflow\workflow-interview\scripts\session.mjs` |
| story-workflow 复用表 | `G:\GIT\AI_WorkFlow\parking-agents-manual\skills\workflow\story-workflow\references\matt-routing.md` |

### 11.5 事实核查记录

初稿写完后，4 个只读核查员逐条回源核对了全文。分工是 A 部分引用、B 部分引用、WI 与语料、旧报告行号与全文一致性。核查后主会话按结果修订，并对最重的两条做了第二次回源核对。

| 核查范围 | 核对条数 | 有问题 | 无误 |
| --- | --- | --- | --- |
| A 部分 | 150 | 16 | 134 |
| B 部分 | 294 | 16 | 278 |
| WI 与语料，另抽查路线图 31 条 | 108 | 17 | 91 |
| 旧报告、血缘、全文一致性 | 310 | 29 | 281 |

四份核查之间有重叠，同一个问题会在多份里各出现一次。去重后的修订约 55 处。

**最重的一处：一条与事实相反的结论。**

- 初稿写：B 的 18 张 grilling 票，人工确认凭证全部指向设计稿。
- 事实：18 张票共用 8 个凭证值。8 个值的定义行全部在 `B\workflow\<任务>\research\` 下的访谈记录里。记录头写着 `artifact: research`、`producer: aes-interview`。
- 出错原因：主会话回源核对时用检索命中了设计稿里引用这些 ID 的行，没有把检索限定为定义行，也没有核对定义行的类型字段。
- 连带修改 5 处：0.2 节、4.10 节、5.3 节（这条从短处移到长处）、8.2 节的 R3、9.2 节。
- 撤回 1 条不采纳建议，原 N4「凭证等于文件 ID」。不采纳的条数从 7 条改为 6 条。
- 教训：按 ID 找定义时，用行首锚定的 `^artifact_id:` 检索，并核对定义行的 `artifact` 和 `producer`。

**第二重的一处：「没有答案的提问行 15.9%」。**

- 这个数只是一个判定口径下的值。换一种口径是 12.0%，再换一种是 19.6%。
- 修订后的写法是区间，并写明两种口径（6.6 节）。按问题去重后的数字同样改成区间：48 到 61 个。

**其余修订按类型。**

| 类型 | 条数 | 例子 |
| --- | --- | --- |
| 数字错 | 约 20 | 上游领先 21 改 19；grilling 的复用方 4 改 5；行为评测用例 15 改 16；error 级词 56 改 55；案例目录 133 改 131 |
| 表述过强 | 约 12 | 「坍缩只写在 docs 里」改为也写在 ask-matt 正文；「红队评为 0 分」改为只给「有人用」这一条判据；「CHANGELOG 每条带 PR 和 issue 链接」改为 75 条里 PR 链接 64 条、issue 链接 20 条 |
| 行号或路径错 | 4 | `B\README.md:19` 改 `B-eng\README.md:19`；`:46-50` 改 `:46-52`；`:57` 改 `:59` |
| 内部不一致 | 6 | 仓数 9 对 10；Python 脚本 7 对 9；旧报告 7 份对 8 份；「工具弱于文本 5 处」只列了 4 行；两处交叉引用指向不存在的内容 |
| 口径依赖 | 3 | 单选 89.0% 改 90.6%；manifest 其实有 `schema_version`；39 条待办的来源日期 |
| 无法核实，已改写或删除 | 5 | 「5 条 CLI 缺口」；「8 个任务改了记录形态」；「15 份历史契约」；lint 的 13 类；上游「只有新增记录」 |

**核查确认无误的部分。**

- 全部 `路径:行号` 引用在核查时都落在正确的行上。A 部分 150 条里行号偏差是 0。
- 语料的主要数字由核查员独立写脚本复算，全部复现：105 例、2879 行、三档分布、按阶段分布、推翻率、三段式落地率、行数达到 60 的 9 例。
- 旧报告的行号引用 31 条全部一致。
- 149 个带别名前缀的路径全部存在，行号没有越界。

**核查员留下的保留意见。**

- 「首档遮蔽已落地」成立。但每个验收段只跑第一个反引号命令（`WI\scripts\session.mjs:627`）。
- 「回合模式升格已落地」成立。但它仍列在 web 版 SKILL.md 的「降级阶梯」标题下。
- 待办「P1-6 跨仓检查」原先认定偏宽，本报告改记为未动。
- WF-I15 登记的测试名是前缀。实际函数名带 `_after_ready`（`B\cli\awf\tests\wayfinder_gate.rs:438`）。
