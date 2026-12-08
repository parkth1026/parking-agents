---
name: lark-meeting-refine
description: 飞书会议两件事：智能纪要按逐字稿核对出修正稿（模式 A，只读飞书）；对照原音原地修复妙记/文字记录/智能纪要的转写错字（模式 B，写飞书）
---

# lark-meeting-refine：飞书会议 → 本地镜像 + 修正稿；或 → 原地修转写错字

飞书智能纪要自带「AI 生成可能不准确」免责声明（9-17 实测：71 条要点中 25 条有问题——19 条无依据、6 条事实错误），不可直接采信。本 skill 处理一场会议的两种请求：

- **模式 A（默认）**：取数 → 媒体本地化 → 镜像三件套 → 逐条核对 → 修正稿 → 一页纸摘要。飞书侧只读。
- **模式 B（转写纠错）**：用户给妙记 / 文字记录 / 智能纪要链接，要求修复识别错误（人名、术语）。对照原音，在飞书侧原地修 7 处产物。流程、证据分级、写回配方见 `references/fix-asr.md`。

行为基准：`.aes-workflow/grilling/2026-09-18-feishu-minutes-refine/2-prototype/behavior.md`（8 变化行 + 6 边界值 + 不变清单）。修正稿形态 golden 样例：`agent/evidence/2026-09-17-WDP6-discussion-corrected-minutes.md`（**只读对照物，不可修改**）。

## 模式 A

### 第 1 步：机械流水线（脚本，behavior 变化行 1-6）

```bash
# cwd=仓库根；node + lark-cli（--as user 已认证）
node .agents/skills/lark-meeting-refine/scripts/run.mjs --meeting <会议ID或URL> --slug <YYYY-MM-DD-english-slug>
# 或已知双文档 token 时：
node .agents/skills/lark-meeting-refine/scripts/run.mjs --minutes <token> --transcript <token> --slug <...>
```

脚本产出并报告：

- `agent/evidence/<slug>-smart-minutes.md` / `<slug>-meeting-transcript.md` — 镜像（frontmatter：source/document_id/revision_id/fetched_at/media；正文：cite→@人名、grid 解包、readonly-block 丢弃、文字逐字忠实、媒体相对路径引用）。
- `agent/evidence/<slug>-assets/` — 图片 `<token>.png`、白板 `whiteboard-<token>.<ext>`（缩略图快照）。
- 降级（不阻塞）：媒体 403 时图片剥离仅告警、白板退回 token 标注。
- slug 命名沿系列约定 `YYYY-MM-DD-<英文slug>`；evidence 不可变——镜像已存在且正文有差异时脚本拒绝落盘（`--refresh` 才覆盖）。

异常介入点：认证失效 → 按 CLI 提示 re-auth 后重跑；会议无 note_id → 妙记备选路径（`minutes +detail`，见 lark-workflow-meeting-summary）；纪要含「说话人 N」→ 参会人节如实补未识别说话人，不猜身份（妙记逐字稿侧已具名时，两份 docx 不会同步，以妙记说话人表为准并在报告中指出）。

### 第 2 步：逐条核对与修正稿（Agent 语义工作，behavior 变化行 7-8）

以**逐字稿为唯一事实基准**（智能纪要仅作对照索引，冲突以逐字稿为准并显式标注），对纪要正文每条要点做三分类，产出 `agent/evidence/<slug>-corrected-minutes.md`：

1. **逐条核对**：纪要每个要点在逐字稿检索依据（关键词 + 说话人 + 行号→最近时间戳映射），三分类：
   - **保留**：逐字稿有依据 → 保留原文骨架，补全精度时间戳（HH:MM:SS 或起止区间）；
   - **修正**：表述与口播不符（误写、归因错误、过度承诺）→ 改写并标注「修正」；
   - **删除**：逐字稿零命中（含整节臆造）→ 从正文删除，对照表注明「全文检索无命中」。
2. **四项编辑裁定（用户裁定口径，不可擅改）**：① 无依据即删；② 推论（非会上原话、由上下文推得）保留但显式标注「推论」；③ 修正稿全量补时间戳；④ 删除/修正决策全部进文末对照表。
3. **修正稿结构**（五节，`# 总结` 为标题锚定）：修正说明（blockquote 置顶：基准、核对范围、三分类统计）→ `# 总结`（保留原纪要骨架与节序；补「未决分歧」类内容见下）→ `# 未决分歧`（原稿把挂起/争议写成已定的一律移此，防搁置被误读为共识）→ `# 待办` → `# 修正对照表`（编号表格：# / 位置 / 原稿内容 / 问题 / 修正 / 逐字稿依据；每行至少一条全精度时间戳，零命中删除行写「全文检索无命中」）。frontmatter 含 `correction_stats`（原稿 N 条 → 保留 x / 修正 y / 删除 z）。
4. **质量门槛**（写完后由 `exec-summary.mjs --verify` 机械把关）：修正稿与摘要出现的每个 HH:MM:SS 必须在逐字稿镜像中真实存在；修正稿正文（对照表前）与摘要不得残留环境层域词表的已知错字；对照表数据行数 ≤ 全稿不重复全精度时间戳数。
5. 结构与措辞参照 golden 样例（上文路径）；尾段与议题无关的闲聊不臆造为规则/结论，替换为一句说明 + 对照表记录。
6. **域词表 / 知识库正字与转写错字**：动笔写修正稿前，先读环境层域文件（`~/.config/parking-agents/lark-meeting-refine.json`）与项目知识库名册 / 近期群聊；逐字稿里的人名、术语有已证实错字时，修正稿正文与摘要一律用**正字**（括号注原转写），并记入文末对照表（镜像正文逐字不动）。遇人名冲突、语义矛盾或 ≥5 处疑似转写错字，须主动询问用户是否拉原音跑第二意见（模式 B）。

### 第 3 步：一页纸摘要（决策导向浓缩层，2026-09-19 用户裁定新增）

```bash
node .agents/skills/lark-meeting-refine/scripts/exec-summary.mjs --slug <slug> --scaffold   # 机械抽取待办/未决分歧/统计
node .agents/skills/lark-meeting-refine/scripts/exec-summary.mjs --slug <slug> --verify     # 质量门（含修正稿时间戳与域词表残留校验）
```

scaffold 生成 `agent/evidence/<slug>-executive-summary.md` 骨架（待决策标题+时间戳、待办、统计已机械抽取）；Agent 补两个语义节后跑 verify：

- **已定事项**：5–10 条决策级结论，每条一句话 + 时间戳；只用修正稿中已出现的时间戳。
- **关键数字**：3–6 条量化口径，每条带时间戳。
- 待决策每项补一句话现状（条数必须与修正稿未决分歧一一对应，不许丢项/加项）。

verify 门（全过才算完成）：①必备节齐全（已定事项/待决策/# 待办）；②**修正稿全部全精度时间戳**均存在于逐字稿，且摘要时间戳**同时存在于修正稿与逐字稿**；③待决策条数 === 修正稿未决分歧数、待办条数 === 修正稿待办 checkbox 数；④无 TODO 占位残留；⑤若存在域文件，修正稿正文与摘要无未加注的确定域词表错字。

### 第 4 步：报告

交付时报告：镜像路径与 revision、媒体清单（含降级）、三分类统计、修正稿与一页纸摘要路径；抽 5 条修正决策（删除/修正/保留三类各 ≥1）回逐字稿逐条展示依据。未核原音频时须在报告首部显式注明「本稿仅对照飞书逐字稿，未核原音频」。

## 模式 B：转写纠错

一条命令的脚本 `scripts/asr-fix.mjs`（node + lark-cli，除 `apply --yes` / `speakers --bind --yes` 外全部只读）：

```bash
# cwd 任意；--out 目录是修前留底，也是回读校验的基准
node .agents/skills/lark-meeting-refine/scripts/asr-fix.mjs fetch    --minutes <妙记URL> --out <目录> --audio
node .agents/skills/lark-meeting-refine/scripts/asr-fix.mjs speakers --dir <目录> [--bind "Speaker 1=ou_xxx;…" [--yes]]  # 查/绑妙记说话人（免疫 MSYS）
node .agents/skills/lark-meeting-refine/scripts/asr-fix.mjs scan     --dir <目录>            # 词表命中（7 处分别计数）/ 外文 token / 说话人标签 / 媒体
node .agents/skills/lark-meeting-refine/scripts/asr-fix.mjs align    --dir <目录> --second <second.json>   # 可选：内容差异候选（双路并排见 multi_compare.py）
node .agents/skills/lark-meeting-refine/scripts/asr-fix.mjs clips    --dir <目录> --at "HH:MM:SS@术语;…"      # 可选：定向复核清单
node .agents/skills/lark-meeting-refine/scripts/asr-fix.mjs plan     --dir <目录> --spec replacements.json  # 含双端不对称 ASYM 告警
node .agents/skills/lark-meeting-refine/scripts/asr-fix.mjs apply    --dir <目录> [--yes]    # 默认只打印
node .agents/skills/lark-meeting-refine/scripts/asr-fix.mjs verify   --dir <目录>
```

Agent 负责语义部分，脚本只做机械部分：

1. **开工先说范围**：同一处错字分布在 7 处（妙记逐字稿、两份 docx、妙记总结、待办、章节/关键词、派生图片），互不同步，逐处修。章节/关键词只读，派生图片只能重建。
2. **证据分级后定稿清单**：A=外部事实可核、B=第二意见一致、C=语义推断。C 级项列给用户确认，不默认改；真名以用户标记为准。
3. **`plan` 计数须与 `scan` 对得上**再写回；STALE 条目先查 old 写法。
4. **写回前取得用户确认**（清单、C 级项、白板是否重建），再 `apply --yes`。
5. **`verify` 可写产物残留须为 0**；只读残留与图片内错字写进报告，给出手工修正文本的路径。
6. 收尾：新证实的错字模式回填域文件词表；报告按 `references/fix-asr.md` 第 2 节第 10 步。

第二意见（本地 ASR）是可选外部依赖，装法、命令与实测数据见 `references/asr-second-opinion.md`。

## 回归门（转换保真 + 纠错脚本）

```bash
node .agents/skills/lark-meeting-refine/scripts/verify-fixture.mjs       # 模式 A：xml-to-md 转换保真
node .agents/skills/lark-meeting-refine/scripts/verify-asr-fixture.mjs   # 模式 B：scan / align / plan / 写回载荷
```

冻结的 9-17 纪要 XML（`tests/fixtures/minutes-content.xml`）经被测转换器输出须与期望输出（`tests/fixtures/minutes-body.expected.md`，由冻结原型生成，核验记录见 `tests/fixtures/fixture-verification.md`）逐字节一致。改 `scripts/xml-to-md.mjs` 前必须先跑此门；期望侧由冻结生成器 `tests/fixtures/xml-to-md.frozen.mjs` 生成，**不得用被测转换器重新生成 D-02**。

门同时校验第二对 fixture（2026-10-12 新增）：`li-grid-content.xml` → `li-grid-expected.md`，守卫 `li` 内嵌 grid 的 column 文本列（`<ul>`）不丢（期望侧手工撰写，防自指说明见 fixture-verification.md 附录）。任一对失败 exit 1。

模式 B 的门（2026-11-30 新增）用合成产物包（`tests/fixtures/asr/`，中性人名）校验 `asr-fix.mjs` 的纯函数路径：词表扫描计数、逐段对齐的边界与候选、替换计划的 OK/STALE/SPLIT/只读判定、顺序约束、总结与待办的写回载荷。改 `asr-fix.mjs` 前必须先跑；期望侧手工撰写，登记见 `fixture-verification.md` 附录二。任一用例失败 exit 1。

## 不变清单（硬约束）

- 模式 A 飞书侧全程只读，零写入。模式 B 只写用户点名的那一场会议，且 `apply --yes` 之前：清单已定稿、`plan` 计数与 `scan` 一致、用户已确认；C 级项与白板整板重建须单独确认。
- `agent/evidence/` 既有镜像正文文字逐字不动；升级仅限媒体本地化与形式转换（同 token 且正文一致时才允许原地更新 frontmatter）。
- 9-17 golden sample 系列（两镜像 + 修正稿 + 提炼稿 + assets，sha256 见契约强约束节）只读守护——**不得对该会议重跑升级或刷新**。
- `agent/tmp-meeting-transcript.txt` 不删除、不修改。
- 修正稿等内部证据不入飞书 wiki（ADR-001）。
- 内置脚本仅依赖 lark-cli 与 node 标准库。第二意见（faster-whisper）是可选外部依赖，只在 `extras/asr-python/`；缺失时模式 B 退化为词表 + 外文 token 扫描。
- 公司内部术语、人名词表只放环境层域文件，不进技能仓库。
