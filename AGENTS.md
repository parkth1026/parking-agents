# AGENTS.md — 本仓库 Agent 约定
## 设计指导

设计或评审技能、工作流与工程工具时，用[软件工厂设计指南](docs/software-factory/README.md)判断取舍。引入新方法前先查公开先例，再核对本仓已有能力和历史失误。按问题选用模式，具体操作与验收沿用[专项约定](docs/README.md#按工作查找)。

## Commit 规范

- commit message 必须中文，写面向用户的解释：关键参数的修正、针对行业知识的修改；不能写成改动代码的流水账。
- 正在执行 issue 时，必须把 issue 编号加入 commit message。例：`fix(workflow): 通过通用能力标志保留历史交互草稿 - #48`
- 合并分支的 merge message 禁止使用默认模板，按 `skills/workflow/local-mr-squash/SKILL.md` 的溯源规范编写。

## 仓库约定

- 本仓库以技能开发为主，不走常规开发的 worktree 流程：以用户指定的开发文件夹为唯一工作目录；除用户明确要求外，不切换也不新建 worktree。
- 仓库 `skill` 里内置脚本（`skills/`、`.agents/skills/`）以及面向 AI Agent 调用的 CLI 脚本，避免写 `ps1`、`cmd`、`python` 跟用户环境有关的脚本，可以假定用户有 `node`，写 `mjs`（Node 内置模块、零依赖），不给 Agent 调用增加安装负担。面向人类用户的独立工具/前端应用（如 `apps/skill-manager/`）不受零构建限制，可采用独立子目录 `package.json` + 标准前端构建（如 React + Vite），但依赖必须隔离在该子目录内，禁止污染仓库根 `package.json`（根包同时是 Pi / OpenCode 插件包）。
- `.agents/skills/` 是新技能孵化位（项目级加载即可用，不参与安装）；`skills/` 是唯一安装源，分类=顶层目录，deprecated/in-progress 默认不装。晋级按 `docs/agents/skill-release.md`。
- 编写或修改自研中文 `SKILL.md`、工作流或领域文档前：读 `skills/workflow/parking-skill-creator/references/writing-guide.md` 与 `docs/agents/domain.md`（操作性定义优先，术语按四道 gate 逐词准入）；第三方英文上游技能保持原文不变。
- 修改技能安装器、Agent 目录路由、`config/catalog.json`、`apps/skill-manager/` 或上游同步前：读 `docs/agents/skill-installer.md` 与 `docs/agents/skill-upstream-sync.md`（`scripts/skill-links.mjs` 受 `generatorHash` 锁定，勿随意改动）。

## 项目评审

评审安装器、外部源、配置导入或工作台时，先按[项目评审规则](docs/agents/skill-review.md)判定风险。混合变更取最高级。按缺陷记录复跑对应检查，缺少必要证据时阻断通过。

## Agent skills
### Issue tracker

Issues and specs are tracked in GitHub Issues. See `docs/agents/issue-tracker.md`.

每次认领 Issue（工单）前，先核对用户要解决的问题、当前实现和验收条件。用证据说明问题是否仍存在、拟议改动能否解决它、怎样验证结果。只认领合理且仍需处理的工单。已经解决、重复或前提不成立时，说明依据并跳过。证据不足时先调查。

### Triage labels

The five canonical triage roles use their default label names. See `docs/agents/triage-labels.md`.

### Domain docs

This repository uses a single-context domain documentation layout. See `docs/agents/domain.md`.
