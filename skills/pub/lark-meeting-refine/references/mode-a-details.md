# 模式 A 细节：流水线产物、摘要规则、回归门说明

主流程见 `SKILL.md`。本文件放只在对应步骤才需要的细节。

## 1. 第 1 步流水线的产物与异常

脚本 `scripts/run.mjs` 产出并报告：

- `agent/evidence/<slug>-smart-minutes.md` / `<slug>-meeting-transcript.md` — 镜像。frontmatter：source / document_id / revision_id / fetched_at / media。正文：cite→@人名、grid 解包、readonly-block 丢弃、文字逐字忠实、媒体用相对路径引用。
- `agent/evidence/<slug>-assets/` — 图片 `<token>.png`、白板 `whiteboard-<token>.<ext>`（缩略图快照）。
- 降级（不阻塞）：媒体 403 时图片剥离、仅告警；白板退回 token 标注。
- slug 沿系列约定 `YYYY-MM-DD-<英文slug>`。evidence 不可变：镜像已存在且正文有差异时脚本拒绝落盘，`--refresh` 才覆盖。

异常介入点：

1. 认证失效 → 按 CLI 提示 re-auth 后重跑。
2. 会议无 note_id → 妙记备选路径（`minutes +detail`，见 lark-workflow-meeting-summary）。
3. 纪要含「说话人 N」→ 参会人节如实补未识别说话人，不猜身份。妙记逐字稿侧已具名时，两份 docx 不会同步：以妙记说话人表为准，并在报告中指出。

## 2. 一页纸摘要的节规则

`exec-summary.mjs --scaffold` 生成 `agent/evidence/<slug>-executive-summary.md` 骨架：待决策标题 + 时间戳、待办、统计已机械抽取。Agent 补两个语义节：

- **已定事项**：5–10 条决策级结论，每条一句话 + 时间戳；只用修正稿中已出现的时间戳。
- **关键数字**：3–6 条量化口径，每条带时间戳。
- 待决策每项补一句话现状。条数必须与修正稿未决分歧一一对应，不许丢项、加项。

`exec-summary.mjs --verify` 门（全过才算完成）：

1. 必备节齐全：已定事项 / 待决策 / `# 待办`。
2. 修正稿全部全精度时间戳均存在于逐字稿；摘要时间戳同时存在于修正稿与逐字稿。
3. 待决策条数 === 修正稿未决分歧数；待办条数 === 修正稿待办 checkbox 数。
4. 无 TODO 占位残留。
5. 若存在域文件：修正稿正文与摘要无未加注的确定域词表错字。

## 3. 回归门说明

| 门 | 守什么 | 什么时候跑 |
| --- | --- | --- |
| `check.mjs` | 一条命令跑完：语法（`.mjs` 逐个 `node --check`，`.py` 逐个 `py_compile`）+ 下面三道门 + 技能结构（`parking-skill-creator` 的 `quick-validate.mjs`，找不到时跳过）。实测 5.7 秒。`--fast` 只查语法 | 改技能之后、提交之前。技能仓库的 pre-commit 钩子会自动调用（暂存内容只有文档时跑 `--fast`） |
| `scripts/verify-fixture.mjs` | `xml-to-md.mjs` 转换保真：冻结的 9-17 纪要 XML 输出须与 `minutes-body.expected.md` 逐字节一致；第二对 fixture 守 `li` 内嵌 grid 的 column 文本列（`<ul>`）不丢 | 改 `scripts/xml-to-md.mjs` 之前 |
| `scripts/verify-asr-fixture.mjs` | `asr-fix.mjs` 离线路径：token 提取（4 例，手工期望）；词表扫描计数、逐段对齐、替换计划判定（OK / STALE / SPLIT / 只读）、顺序约束、总结与待办写回载荷（9 份期望逐字比对）；`prepare --dir` 的 brief 与 `clips --append` 的编号（2 份期望）。2026-12-10 新增三节：`asr-core.mjs` 纯函数的手写期望（证据门、读法归一、提示词回声、跨句拆半、word-replace 消息、失败记账、词表 fail-closed、残留计数、期望态比对、docx 节点、说话人标签）；证据门与跨句预检的退出码和干跑排除，含带 `recheck` 缓存的 `plan`（回声不算读法）；`ctx` / `nodes` / `fill-ts` / `report` 的 4 份期望；同音扫描在合成包上的分组（域环境缺 pypinyin / jieba 时打印 `SKIP`） | 改 `scripts/asr-fix.mjs`、`scripts/asr-core.mjs`、`scripts/tokens.mjs`、`extras/asr-python/homophone_sweep.py` 之后 |
| `extras/asr-python/selftest.py` | 切片与全片比较：归一化、外文 token 打包、噪声过滤、对齐、分级；`recheck` 缓存规划的 8 例（复用、起止或提示词变了要重转、旧缓存没有元数据时全转）；报告与回声的 18 例（回声判定、目标词、手工片段列全文、`--all`、Whisper 工作进程调用回声判定） | 改 `extras/asr-python/` 任何脚本之后 |

- 期望侧都是手工撰写或冻结生成，**不得用被测脚本重新生成**。9-17 的期望由冻结生成器 `tests/fixtures/xml-to-md.frozen.mjs` 生成，核验记录见 `tests/fixtures/fixture-verification.md`。
- 任一用例失败 exit 1。本技能带 `check.mjs`：技能仓库的 pre-commit 钩子在提交涉及本技能的改动时自动调用，暂存内容只有文档时跑 `--fast`（只查语法）。
- 三道门都不碰飞书。`fetch` / `apply --yes` / `verify` / `snapshot` 这几条实网或写入路径，改动后要用一场真实会议做只读重放，并登记到 `tests/fixtures/fixture-verification.md`。

## 4. 报告要求

1. 镜像路径与 revision、媒体清单（含降级）、三分类统计、修正稿与一页纸摘要路径。
2. 抽 5 条修正决策（删除 / 修正 / 保留三类各 ≥ 1）回逐字稿逐条展示依据。
3. 转写核验核到哪一层（L1 / L2 / L3 / 全片）、音频核了什么、知识库查了什么。差异清单逐行列全：位置 / 原转写 / 修正 / 证据 / 已改或待确认。
4. 没做 L3 时在报告首部注明「未核原音频」。
