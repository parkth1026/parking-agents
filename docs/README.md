# 项目文档

**设计新能力，从[软件工厂设计指南](software-factory/README.md)开始。** 它说明本仓怎样选择方法、怎样验证结果，以及怎样把选定的能力留给下一位执行者。已有具体任务时，按下表进入相应说明。

完整仓库和 `pskills pack` 分享包都包含指南、案例与评审规则。分享包不含研发资料与项目级技能。下方列出[公开依据](#工程方法)和[完整仓库中的资料路径](#完整仓库中的资料)。

| 设计时要回答的问题 | 入口 |
| --- | --- |
| 从需求到退役，哪些决定还缺负责人或验证办法？ | [软件工厂能力地图](software-factory/capabilities.md) |
| 这项改变值得做吗？应该保护什么？ | [八条核心原则](software-factory/principles.md) |
| 哪种做法适合眼前的问题？ | [设计模式](software-factory/patterns.md) |
| 怎样给用户选项，怎样证明原工具可用或需要改造？ | [从调查到交付](software-factory/practice.md) |
| 如何吸收外部方法，发现失效后怎样撤回？ | [方法的维护与评审](software-factory/evolution.md) |

## 按工作查找

| 工作 | 先读 | 需要深入时 |
| --- | --- | --- |
| 确定术语与既有取舍 | [术语表](../GLOSSARY.md) · [架构决策记录](adr/README.md) | [领域文档约定](agents/domain.md) |
| 明确目标、拆解和跟踪任务 | [目标契约](GOALCONTRACT-GUIDE.md) · [工单约定](agents/issue-tracker.md) | [分诊标签](agents/triage-labels.md) |
| 编写、评测和发布自研技能 | [写作指南](../skills/workflow/parking-skill-creator/references/writing-guide.md) · [晋级约定](agents/skill-release.md) | [评测方法](eval-gates-best-practices.md) |
| 改动安装、外部源、配置导入或工作台 | [安装器](agents/skill-installer.md) · [上游同步](agents/skill-upstream-sync.md) · [评审规则](agents/skill-review.md) | [设计资料](#完整仓库中的资料) · [P0 验收](agents/skill-p0-acceptance.md) · [P1 验收](agents/skill-p1-acceptance.md) |
| 支持新宿主，验证技能是否能被发现 | [安装布局](install-layout.md) · [宿主移植](porting-to-a-new-harness.md) | [仓库测试](testing.md) |
| 查证一项方法的来源和边界 | [工程方法](#工程方法) · [作者与实现](#作者与实现) | [pstack 原则取舍](software-factory/evolution.md#从-pstack-到本仓的取舍) · [本仓实例](software-factory/practice.md) |

## 工程方法

| 需要判断的事 | 可直接核对的资料 |
| --- | --- |
| 外部经验能否迁移 | [循证软件工程](https://web-backend.simula.no/sites/default/files/publications/Dyba.2005.1.pdf#page=2)给出评价和应用证据的步骤。[经验工厂](https://www.cs.umd.edu/~basili/presentations/1SELpersp.SEKE99.pdf#page=11)区分项目交付与经验复用 |
| 怎样比较方案 | [SEI 架构权衡分析](https://www.sei.cmu.edu/library/architecture-tradeoff-analysis-method-collection/)用于按场景找风险。[Essence 1.2](https://www.omg.org/spec/Essence/1.2/PDF#page=32)分别描述各方面的进展 |
| 如何把方法接入日常工作 | [AWS AI-DLC 工程指南](https://github.com/awslabs/aidlc-workflows/blob/a278ff752ef08068e491adaebd191767e4e203d9/docs/harness-engineering/00-overview.md)区分工作、执行者和检查 |
| 如何判断用户是否恢复 | [OpenAI 性能案例](https://openai.com/index/how-openai-performance-factory-keeps-chatgpt-fast/)给出回到原始症状复查的例子 |

## 作者与实现

Lauren Tan 在 [Loops You Can Trust](https://x.com/poteto/status/2069824386283319343) 讨论如何识别限制交付的环节，在 [The Complete Guide to pstack](https://x.com/poteto/status/2094457600259842065) 说明怎样把用户路径连到操作入口。对照 [pstack 固定版本](https://github.com/cursor/plugins/tree/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills)与 [Benny 的接入说明](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/automations/benny/README.md)查实现。本仓对这些经验的取舍见[维护与评审](software-factory/evolution.md)。

## 完整仓库中的资料

以下路径从仓库根目录算起。分享包读者可以直接阅读上方原始出处和[项目实例](software-factory/practice.md)。需要重放历史研究时，先确认具备相应版本的源文件与实验记录。

| 查什么 | 完整仓库路径 |
| --- | --- |
| 能力地图的外部依据、本仓证据和缺口优先级 | `docs/research/software-factory/capabilities.md` |
| 单函数与独立读写函数的并发限制实验 | `docs/research/software-factory/concurrency.md` |
| 评测门禁的仓库调研 | `docs/research/ref-repos-gate-research.md` |
| 软件工厂研究入口 | `docs/research/software-factory/README.md`。同目录下的 `prior-art.md`、`evidence.md`、`pstack.md` 分别记录同类方法、作者实践与上游逐项取舍 |
| 方法选择、导航实验与跨项目迁移试验、门店推演 | 同一研究目录下的 `decisions.md`、`transfer.md`、`cases.md`。原始浏览器记录另存于实验机器 |
| 技能写作实验 | `docs/research/2026-12-10-issue-239-terminology-ablation.md` 及同名 `.json` |
| 复制安装设计 | `docs/design/2026-12-14-skill-manager-copy-scope.md` |
| 工程知识库入口 | `.agents/skills/engineering-canon/SKILL.md` |
| 工作台验证地图和驱动 | `.agents/skills/verify-skill-manager/` 下的 `features/README.md`、`features/browse-catalog.md` 和 `run-verify.mjs` |

## 新材料放在哪里

通用取舍放在 `software-factory/`。专项操作放在 `agents/` 或现有专项正文。长期架构取舍放在 `adr/`。具体产品方案放在 `design/`。外部资料和实验放在 `research/`。事后复盘放在 `retrospectives/`。同一条规则只维护一份正文，其他入口链接到它。
