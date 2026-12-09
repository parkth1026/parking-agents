# 用 pstack 建设项目 Harness

[打开技能结构树与使用教程](../../../docs/research/pstack-2026-12-06/skill-tree-guide.html)。从三层结构找到技能，按当前任务查看调用示例与交付物。

[查看 pstack 原版完整技能图谱](../../../docs/research/pstack-2026-12-06/pstack-original-atlas.html)。从 60 个顶层技能、22 个剧本、代理和 Benny 自动化查原版设计，再对照本仓已覆盖与待验证的环节。

本仓引入 Lauren Tan 的 pstack v0.15.51：60 个顶层技能，包含 24 个原则；22 个 playbook 随 poteto-mode 提供，每个可独立安装的目录附上游 MIT 许可。完整插件来源留在 [固定版本快照](../../../third-party/upstream/pstack/README.md)，包含 agent、Benny 自动化包和文档资源。同步脚本按版本锁和固定规则生成安装产物，日常更新参见 [同步说明](../../../docs/agents/skill-upstream-sync.md)。[上游快照](https://github.com/cursor/plugins/tree/a19705b938adff9da71d626b13e8c7901370f8ef/pstack)

本文下表保留首批 8 个技能的项目使用路线；全量技能可从 [poteto-help](poteto-help/SKILL.md) 和 [poteto-mode](poteto-mode/SKILL.md) 进入。为避免与 Matt 和 pub 重名，pstack 的 tdd、teach、unslop 安装名为 `pstack-tdd`、`pstack-teach`、`pstack-unslop`，源码目录和相对路径保持原名。

**验证范围：**同步、静态引用与隔离安装可以由脚本复跑。当前 Codex CLI 的调查、TDD、双 agent 与名称隔离已完成 [实机验收](../../../docs/agents/skill-upstream-runtime.md)，通过角色注册脚本使用。其他宿主、跨厂商面板与 Benny 执行仍按各自能力单独验收，不据此宣称所有业务分支已跨宿主通过。

| 层次 | 眼前任务 | 入口 |
|---|---|---|
| 系统 0 · 战略 | 判断为什么采用一项工程原则，哪些条件下它会失效 | 软件工厂的设计文档与原则知识库，来源包括传统软件工程最佳实践和 [Lauren Tan 的设计理念与案例](../../../docs/research/pstack-2026-12-06/pstack-agent-report.md)。传统工程知识库另仓调研。 |
| 通用基础工具 | 编写、修订和评测具体技能 | [parking-skill-creator](../../workflow/parking-skill-creator/SKILL.md)、[编写手册](poteto-mode/playbooks/authoring-a-skill.md)和[评测手册](poteto-mode/playbooks/eval.md)。编写使用用户指定主模型，技能测试、子代理与模型评分显式固定低能力模型；对照推理档一致。 |
| 各层可用 | 追溯决定、提炼经验、把规则变成可运行的工具 | [why](why/SKILL.md)、[reflect](reflect/SKILL.md)、[Build the Lever](principle-build-the-lever/SKILL.md)、[Encode Lessons in Structure](principle-encode-lessons-in-structure/SKILL.md)、[Prove It Works](principle-prove-it-works/SKILL.md) |
| 系统 1 · 战术 | 调查目标仓库，解释候选方案及依据，由用户选定后初始化或优化仓库 | 项目验收可用 [create-verification-skill](create-verification-skill/SKILL.md) 与 [maintain-verification-skill](maintain-verification-skill/SKILL.md)。启动标准化参见 [aes-standardize-repo](../../workflow/aes-standardize-repo/SKILL.md)。[aes-gate](../../workflow/aes-gate/SKILL.md) 中生成并注册本地门禁的用法也属于这一层。 |
| 系统 2 · 项目 Harness | 新 Agent 从本仓日常入口复跑，再读回真实结果 | 本仓的[技能安装器验收](../../../.agents/skills/verify-skill-installer/SKILL.md)。其他落点包括项目脚本、配置、代码、检查或指向已有工具的链接。 |

**从一个问题开始。** 已有一宗反复出现的错误时，先用 why 找回历史依据，再选 correct 查同一类错误的重复记录。缺少可实际操作的验收入口时，使用 create-verification-skill。验收说明与实现逐渐偏离时，使用 maintain-verification-skill。reflect 适用于从一次会话提取可持续复用的修订建议。它的原版流程要求先审阅提案，再修改技能副本。

Matt 的 [Wayfinder](../mattpocock-skills/engineering/wayfinder/SKILL.md) 已承接设计决策。[improve-codebase-architecture](../mattpocock-skills/engineering/improve-codebase-architecture/SKILL.md) 可用于讨论多种结构调整方案。真实任务暴露出原版能力覆盖不到的地方时，把具体案例带回[首批核心技能评估](https://github.com/parkth1026/parking-agents/issues/177)。

## 仓库安装来源

本目录与 `skills/third-party/mattpocock-skills/`、`skills/third-party/ui-ux-pro-max-skill/` 同属工作区的默认安装源。仓库安装器运行 default 档时自动发现这 60 个技能，Benny 内嵌技能保持休眠，不会被默认安装。保留各技能原版的调用开关。受管产物通过同步脚本更新；需要修改时先修订转换规则，不直接编辑生成文件。完整 22 篇 playbook 位于 [poteto-mode/playbooks](poteto-mode/playbooks/)。
