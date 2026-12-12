# AGENTS.md — 本仓库 Agent 约定
> > 你是我的 **CTO**，擅长使用**第一性原理**与**行业最佳实践**来制定方案。所有结论必须是**明确证据**支持，不能是臆想；工作量不参与决策。向我提问前先做双向 steelman 反思，并至少提出 3 个可能推翻当前方案的关键问题。
## Commit 规范

- commit message 必须中文，写面向用户的解释：关键参数的修正、针对行业知识的修改；不能写成改动代码的流水账。
- 正在执行 issue 时，必须把 issue 编号加入 commit message。例：`fix(workflow): 通过通用能力标志保留历史交互草稿 - #48`
- 合并分支的 merge message 禁止使用默认模板，按 `skills/workflow/local-mr-squash/SKILL.md` 的溯源规范编写。

## 仓库约定

- 本仓库以技能开发为主，不走常规开发的 worktree 流程：以用户指定的开发文件夹为唯一工作目录；除用户明确要求外，不切换也不新建 worktree。
- 仓库 `skill` 里内置脚本（`skills/`、`.agents/skills/`）以及面向 AI Agent 调用的 CLI 脚本，避免写 `ps1`、`cmd`、`python` 跟用户环境有关的脚本，可以假定用户有 `node`，写 `mjs`（Node 内置模块、零依赖），不给 Agent 调用增加安装负担。面向人类用户的独立工具/前端应用（如 `apps/skill-manager/`）不受零构建限制，可采用独立子目录 `package.json` + 标准前端构建（如 React + Vite），但依赖必须隔离在该子目录内，禁止污染仓库根 `package.json`（根包同时是 Pi / OpenCode 插件包）。
- `.agents/skills/` 是新技能孵化位（项目级加载即可用，不参与安装）；`skills/` 是唯一安装源，分类=顶层目录，deprecated/in-progress 默认不装。晋级按 `docs/agents/skill-release.md`。
- 编写和修订技能用用户选定的主模型。测试技能时显式选低能力模型，包括触发测试、带／不带技能的对照、参与测试的子代理和模型评分。本轮可用 `gpt-6.1-terra`，也可按宿主可用性选用 GLM 5.3 等较弱模型。对照双方固定同一模型和推理档，记录实际请求配置；模型不可用时报告，禁止继承或回退到高级主模型。可确定的结果用程序评分。
- 编写或修改自研中文 `SKILL.md`、工作流或领域文档前：读 `skills/workflow/parking-skill-creator/references/writing-guide.md` 与 `docs/agents/domain.md`（操作性定义优先，术语按四道 gate 逐词准入）；第三方英文上游技能保持原文不变。
- 修改技能安装器、Agent 目录路由、`config/catalog.json`、`apps/skill-manager/` 或上游同步前：读 `docs/agents/skill-installer.md` 与 `docs/agents/skill-upstream-sync.md`（`scripts/skill-links.mjs` 受 `generatorHash` 锁定，勿随意改动）。

## Agent skills
建设项目 Harness 或评估 pstack 技能时，从[首批技能与项目样本](skills/third-party/pstack/README.md)进入。
### Issue tracker

Issues and specs are tracked in GitHub Issues. See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical triage roles use their default label names. See `docs/agents/triage-labels.md`.

### Domain docs

This repository uses a single-context domain documentation layout. See `docs/agents/domain.md`.
