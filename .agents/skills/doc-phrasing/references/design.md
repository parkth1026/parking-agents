# design: doc-phrasing

## 意图与触发场景

- **意图**：沉淀一套独立、轻量的共享参考技能，统一正式对外或向上汇报文档（复盘、季度规划、提案、产品需求文档、宣讲底稿）的发布视角净化、脑图/PPT 标题化压缩、商业与架构边界用词、证据口径纪律与静态门禁脚本。定位仿照 `codebase-design` 的共享词汇库机制：既可由用户直接调用，也可被 `briefing-ppt`、`feishu-weekly-report`、`top5-forge`、`technical-showcase` 等写文档类技能用一行上下文指针引用，避免各技能重复维护措辞规范。
- 触发模式：语境触发
- **触发语境**：
  1. 用户要求按正式对外/向上汇报标准优化文档措辞、删掉作者自用脚手架、压缩啰嗦长句为标题化要点，或核查口径与职责边界；
  2. 其他写文档类技能在起草、改写、审校或交付前需要查阅统一的正式文档措辞规则并运行确定性静态门禁。
- **不触发边界**：纯代码、提交信息、机器日志、个人随手备忘不适用；仅做中文散文去 AI 味润色时交由 `anti-ai-writing-kit-zh` 或 `humanizer-zh`（本技能与之互补，不替代）。
- **期望产出**：对外可直接阅读/投屏的精炼文档（正文零脚手架、主线紧凑、口径诚实），以及 `scripts/lint-doc.mjs` 退出码为 `0` 的静态校验结果。

## 设计取舍

1. **采用 `--structure reference` 而非重流程型**：本技能本质是「随时可查的规范库 + 确定性门禁」，不是独立的多轮访谈会话。让其他写文档技能在自身流程末尾直接查阅并调用脚本，上下文成本最低。
2. **高自由度规则与低自由度门禁分离**：
   - 高自由度（`SKILL.md` 与 `references/before-after-cases.md`）：判断锋芒保留、架构层级边界、商业精确用词与证据诚实度依赖语义理解，写成规则、共享词汇与反例对照；
   - 低自由度（`scripts/lint-doc.mjs`）：作者脚手架、占位符、emoji、自定义禁词/必含词、正文一级标题数与汉字数上限极易靠肉眼漏检，用零依赖 Node 内置脚本确定性拦住。
3. **只拦明确脚手架、不误伤真实业务表述**：口播时长仅匹配标题或括号内的节奏标注（如 `（~1.5 分钟）`），不误拦正文里的真实耗时指标（如 `29.5 分钟`）；占位符仅匹配 `TODO / TBD / FIXME / 【待…】 / 待补 / 待核补` 等草稿标记，不误拦「待客户拍板」等真实业务状态。
4. **脚本参数化以支持跨技能复用**：`scripts/lint-doc.mjs` 不把单一项目的业务禁词硬编码进脚本，而是提供 `--forbid`、`--forbid-body`、`--require`、`--max-body-h2`、`--max-body-han`、`--appendix-heading`、`--fail-on-warn`、`--json`，让每个调用方按自身文档契约传参。
5. **与现有全局规则和去 AI 味技能正交**：全局规则管单句清晰度，`anti-ai-writing-kit-zh` 管中文散文去机器味，本技能专管正式汇报文档的读者视角、结构密度、商业/架构边界用词与交付前静态门禁。

## 验收条件

| 编号 | 条件 | 类型 |
| --- | --- | --- |
| AC-1 | `SKILL.md` frontmatter 合法、行数 `≤ 50`，无待办占位、无宿主工具名；同目录 `my-writing-habits.md` 行数 `≤ 60` 且含三栏（`不动` / `硬偏好` / `踩坑必避`）；`references/voice-samples.md` 含三体裁各 2 段真样文并标明严禁搬运旧事实；`quick-validate.mjs` 退出码为 `0` 且无警告。 | script |
| AC-2 | `scripts/lint-doc.mjs` 对干净的正式汇报文档（含真实业务耗时如 `29.5 分钟` 与附录分隔）返回退出码 `0`，且 `--json` 输出符合 `schemaVersion: 1` 契约并给出准确正文字数与标题计数。 | script |
| AC-3 | `scripts/lint-doc.mjs` 对含作者脚手架（`TODO`、`【待补】`、`（~1.5 分钟）`、`阅读导引`、`一稿两用`、emoji）的文档返回退出码 `1`，并逐条定位行号与规则名。 | script |
| AC-4 | `scripts/lint-doc.mjs` 正确执行调用方传入的 `--forbid`、`--forbid-body`、`--require`、`--max-body-h2`、`--max-body-han`、`--appendix-heading` 与 `--fail-on-warn`，非法参数或文件不存在返回退出码 `2`。 | script |
| AC-5 | `scripts/lint-doc.mjs` 只保留脚手架、占位、emoji、超限与调用方显式禁词/必含词等确定性门禁，不内置主观官话词表；代码块内示例 `TODO` 不误报，兼容保留 `--fail-on-warn` 参数。 | script |
| AC-6 | 用真实文档 `2026-12-22-Aper数据探索-Q4复盘与Q1规划.md` 搭配业务参数执行 `scripts/lint-doc.mjs`，验证退出码 `0`、正文 `##` 数与汉字数统计准确，且实测无假阳、无漏检。 | script |
| AC-7 | `references/before-after-cases.md` 覆盖 5 类典型改写标尺（去脚手架、标题化压缩、商业边界用词、架构层级纠偏、保留判断锋芒），正文与参考文件无重复堆砌、无孤儿文件。 | manual/script |

## 迭代记录
<!-- 只追加。按 AC 记录用例或命令、实际结果、证据位置和未验证项。仅在做过对照时记录差异。 -->
| 日期 | 改了什么 | 验收结果与证据 | 未验证项 |
| --- | --- | --- | --- |
| 2026-12-27 | 初建 `doc-phrasing` 共享参考技能：`SKILL.md`、`scripts/lint-doc.mjs`、`references/before-after-cases.md`、`references/design.md`、`agents/openai.yaml`、`run-tests.mjs` 与 3 份 `fixtures/` | `quick-validate.mjs` PASS（0 告警，触发模式与声明一致）；`node run-tests.mjs` 20/20 通过（覆盖 AC-1–AC-5/AC-7）；真实文档 `2026-12-22-Aper数据探索-Q4复盘与Q1规划.md` 带 `--max-body-h2 3 --max-body-han 3200 --forbid ... --forbid-exact "531,000" --fail-on-warn` 实测 PASS（`bodyH2=3, bodyHan=2960`，覆盖 AC-6） | 跨宿主触发评测与在其他写文档技能中挂接引用待按需开展 |
| 2026-12-28 | 按「说话像我」拍板方案收口为三份薄资产：`SKILL.md` 收到 ≤ 50 行；新建 `my-writing-habits.md`（≤ 60 行，三栏：不动 / 硬偏好 / 踩坑必避）与 `references/voice-samples.md`（三体裁各 2 段真样文，旁注严禁搬运旧事实）；`scripts/lint-doc.mjs` 移除主观 `hollow-phrase` / `filler-column` 告警，仅保留确定性发布门禁；保持孵化位不晋级不全局安装 | `SKILL.md` 44 行、`my-writing-habits.md` 29 行；`node run-tests.mjs` 22/22 PASS；`quick-validate.mjs` PASS（0 错误 0 告警）；实测 `2026-12-22-Aper数据探索-Q4复盘与Q1规划.md` 退出码 0（`bodyH2=3, bodyHan=2960`） | 晋级 `skills/pub` 与全局安装待主人另行拍板 |
