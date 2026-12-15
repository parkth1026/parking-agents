# upstream-skills 设计记录

## 意图与触发场景

本技能为 `parking-agents-manual` 仓库专用的项目级上游技能管家，常驻 `.agents/skills/upstream-skills/`（不在其他业务项目中全局安装，避免跨仓误触发）。

用于三类请求：
1. **收纳（Ingest）**：用户给出一个外部 GitHub 仓库链接或本机参考克隆目录，指定要归档/发布的技能路径，要求纳入 `skills/third-party/<来源>/` 并记录同步规则。
2. **巡检与更新（Status & Update）**：用户要求检查哪些第三方技能有上游更新，或把指定来源升级到最新 release tag / commit。
3. **规则或转换器变更重建（Rebuild）**：修改了 `config/upstream-skills.json` 的过滤/补丁策略或 `scripts/upstream/*.mjs` 后，按锁定 commit 批量重放所有来源。

## 设计取舍

1. **合一而非拆分为两个技能**：「首次收纳」与「后续更新」读写同一对真源（`config/upstream-skills.json` 与 `config/upstream-skills.lock.json`）。上游版本升级经常引入新的斜杠词（`reviewedSlashTokens`）、误提交隐藏垃圾文件（`exclude`）或触发 `Patch drift`，更新时必须复用收纳的配置判断协议。采用单技能 + `references/onboarding.md` 渐进披露，既消除日常更新的上下文负担，又保持单一事实源。
2. **确定性探查先行（`scripts/inspect-repo.mjs`）**：把「查仓库有哪些 `SKILL.md`、有没有插件清单与许可证、目标路径会抽出哪些斜杠引用和隐藏文件、是否与现有技能重名、候选 JSON 配置长什么样」固化为零依赖 Node 脚本，杜绝每次收纳临时手写探测脚本或漏查官方安装清单。
3. **无 Blob 裸克隆底座**：底层统一调用 `scripts/sync-upstream-skills.mjs`，`fetch` 使用 `--bare --filter=blob:none` 只拉 `heads` 与 `tags`，`plan` 按需单包预取目标路径对象，兼顾巨型 Monorepo 子目录技能与纯技能小仓。

## 验收条件

| AC | 条件 | 验证方式 |
|---|---|---|
| AC-1 | 技能目录位于 `.agents/skills/upstream-skills/`，frontmatter、`agents/openai.yaml` 与引用文档完整，正文及参考文档不含任何宿主专用工具名 | `run-tests.mjs` 静态断言 + `test-skill-discovery.mjs` |
| AC-2 | `scripts/inspect-repo.mjs` 对隔离 Git 仓库准确识别 `SKILL.md` 布局、插件清单、许可证、斜杠词上下文、隐藏文件与重名冲突，并生成合法候选配置 | `run-tests.mjs` 夹具测试 |
| AC-3 | 用探查产出的配置在隔离工作区完成首次收纳（`plan` → `apply` → `check`）、远端新版本巡检（`status` 检出 `upToDate: false`）与升级闭环（`plan --ref` → `apply` → `check` 零失败） | `run-tests.mjs` 端到端闭环测试 |

## 迭代记录

- 2026-12-10 初建（关联 Issue #238）：合并「收纳外部技能」与「巡检持续更新」为单一项目级技能，配套零依赖探查脚本 `scripts/inspect-repo.mjs`、渐进披露规范 `references/onboarding.md` 与端到端回归测试 `run-tests.mjs`。
- 2026-12-15 分层准入升级（关联 Issue #259、#264）：在收纳入口前置三层维护责任分流（第 1 层委托、第 1 层按锁 SHA 拉取、第 2 层二开保留副本）与副本保留三判据，在 `references/onboarding.md` 固化第 2 层改造规则 3 档阶梯与独立建仓晋级规则。
