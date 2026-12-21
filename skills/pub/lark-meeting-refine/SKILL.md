---
name: lark-meeting-refine
description: 飞书会议两件事：智能纪要按逐字稿核对出修正稿（模式 A，只读飞书）；对照原音原地修复妙记/文字记录/智能纪要的转写错字（模式 B，写飞书）
---

# lark-meeting-refine：飞书会议 → 本地镜像 + 修正稿；或 → 原地修转写错字

飞书智能纪要自带「AI 生成可能不准确」免责声明（9-17 实测：71 条要点中 25 条有问题——19 条无依据、6 条事实错误），不可直接采信。本 skill 处理一场会议的两种请求：

- **模式 A（默认）**：取数 → 媒体本地化 → 镜像三件套 → 逐条核对 → 转写核验（三层漏斗）→ 修正稿 → 一页纸摘要。飞书侧只读。
- **模式 B（转写纠错）**：用户给妙记 / 文字记录 / 智能纪要链接，要求修复识别错误（人名、术语）。核验走同一套三层漏斗，再在飞书侧原地修 7 处产物。流程、文件格式、写回配方见 `references/fix-asr.md`。

行为基准：`.aes-workflow/grilling/2026-09-18-feishu-minutes-refine/2-prototype/behavior.md`（8 变化行 + 6 边界值 + 不变清单）。修正稿形态 golden 样例：`agent/evidence/2026-09-17-WDP6-discussion-corrected-minutes.md`（**只读对照物，不可修改**）。

下文命令里 `K` = 技能根目录（本 SKILL.md 所在目录，技能列表里 `lark-meeting-refine` 的路径）。个人技能缺省装在 `~/.agents/skills/`；从别处加载时先设 `SKILL_DIR`：

```bash
K=${SKILL_DIR:-~/.agents/skills/lark-meeting-refine}
```

## 提问时机（2026-12-10 用户裁定）

流水线中途不停下来问。说话人是谁、某条 C 级改不改、是否写回，这类要用户决定的事：先做完全部不依赖答案的工作，在交付物里写「待确认」，交付本地版时用 `aes-interview` 一次问完。2026-12-09 实测：模式 A 全程 2.2 小时，其中 40 分钟在等一次中途提问的回答。

## 模式 A

### 第 1 步：机械流水线（脚本，behavior 变化行 1-6）

```bash
# cwd=仓库根（agent/evidence 所在仓库）；node + lark-cli（--as user 已认证）
node $K/scripts/run.mjs --meeting <会议ID或URL> --slug <YYYY-MM-DD-english-slug>
# 或已知双文档 token 时：
node $K/scripts/run.mjs --minutes <token> --transcript <token> --slug <...>
```

产出两份镜像（`agent/evidence/<slug>-smart-minutes.md`、`-meeting-transcript.md`）与 `-assets/`。镜像文字逐字忠实、evidence 不可变（已存在且有差异时拒绝落盘）。产物细节与异常介入点见 `references/mode-a-details.md` 第 1 节。

### 第 2 步：逐条核对与修正稿（Agent 语义工作，behavior 变化行 7-8）

以**逐字稿为事实基准**（智能纪要仅作对照索引，冲突以逐字稿为准并显式标注）。逐字稿本身是机器转写，也有错，所以核对分两段：先核纪要，再核转写。

**A. 纪要逐条核对**，产出 `agent/evidence/<slug>-corrected-minutes.md`：

1. 纪要每个要点在逐字稿检索依据（关键词 + 说话人 + 行号→最近时间戳映射），三分类：**保留**（补全精度时间戳 HH:MM:SS 或起止区间）/ **修正**（表述与口播不符：改写并标注）/ **删除**（逐字稿零命中，含整节臆造）。
2. **四项编辑裁定（用户裁定口径，不可擅改）**：① 无依据即删；② 推论（非会上原话、由上下文推得）保留但显式标注「推论」；③ 修正稿全量补时间戳；④ 删除/修正决策全部进文末对照表。
3. **修正稿结构**（五节，`# 总结` 为标题锚定）：修正说明（blockquote 置顶：基准、核对范围、三分类统计）→ `# 总结`（保留原纪要骨架与节序）→ `# 未决分歧`（原稿把挂起/争议写成已定的一律移此，防搁置被误读为共识）→ `# 待办` → `# 修正对照表`（编号表格：# / 位置 / 原稿内容 / 问题 / 修正 / 逐字稿依据；每行至少一条全精度时间戳，零命中删除行写「全文检索无命中」）。frontmatter 含 `correction_stats`（原稿 N 条 → 保留 x / 修正 y / 删除 z）。
4. 结构与措辞参照 golden 样例；尾段与议题无关的闲聊不臆造为规则/结论，替换为一句说明 + 对照表记录。

**B. 转写核验：三层漏斗**（先便宜后贵；每层只处理上一层剩下的疑点。逐层做完再交付，不等用户追问）：

1. **L1 机械初筛**（一条命令，默认不下音频）：

   ```bash
   # cwd=仓库根；工作目录用 .wiki-work/fix-asr-<日期>/（git 忽略；音频只放这里，不入 evidence）
   node $K/scripts/asr-fix.mjs prepare --minutes <妙记或纪要docx链接> --out <工作目录>
   ```

   读 stdout 的 `brief.md`（≤ 100 行）：词表命中、称谓词（X哥/X姐）、外文 token、启发式命中（半截句 / 否定后接肯定 / 孤立的否定句 / 段间空档）、派生媒体、说话人绑定状态。带证据字段、未标「视语境」的词表命中是已证实映射，直接用正字；其余只当候选。启发式命中率低（12-08：15 处中 3 处落在真值上），只用来定向切片，不逐条写进报告。
2. **L2 窄范围查证**（不碰音频）：
   - **先跑同音扫描，再读稿**：`node $K/scripts/asr-fix.mjs sweep --dir <工作目录> [--fuzzy]`。它拿智能纪要里的词，到逐字稿里找同音异形，输出分三组：未处理的高置信、低置信、已处理。只读高置信组。2026-12-09 的主题词 `后续链`→`后训练`（6 处）是它找到的，读稿漏过。同音 ≠ 错字，方向也要人判。
   - 逐字稿通读一遍，标出读不通的词。同音错字（巨神→具身、鱼数→宇树）只有读稿能发现。
   - 只对疑点查知识库：`node $K/scripts/asr-fix.mjs kb --terms "词;词"`（每词最多 6 条、每条前后 30 字；范围在域文件 `kb.roots`），再查域文件词表与名册、IM 归档（看同事实际怎么称呼）。外部术语查官网 / 论文。
   - 未绑定的「Speaker N」：用名册与 IM 归档定人。拿不准不猜，记「待确认」，按上面的「提问时机」办。
3. **L3 定向切片**（需要原音时才做；14 条片段约 40 秒）：

   ```bash
   node $K/scripts/asr-fix.mjs prepare --dir <工作目录> --audio                      # 补下音频
   node $K/scripts/asr-fix.mjs clips --dir <工作目录> --at "HH:MM:SS@术语;HH:MM:SS" --append   # L2 新疑点
   python -I -X utf8 $K/extras/asr-python/recheck.py <工作目录>/audio/<录音> <工作目录>/clips.json
   ```

   输出里每条带提示词的片段有一行「目标词」，写明各路读法里有没有这个词。Whisper 与 Paraformer 都有 = B 级音频证据；只有 `whisper+hint` 有 = 线索（是提示词带出来的）；仍多解 = C 级。手工追加的片段列各路全文，不做比对。各路与飞书听成一样，不算证据。
4. **全片重转是可选项，不是默认。** 只在这些情形升级：用户要求深核；会议含关键数字或对外承诺；L1–L3 之后仍有成片读不通的段落。命令与读法见 `references/asr-second-opinion.md`。

**C. 定字并落稿**。证据分级：A = 知识库或外部事实可核；B = 各路第二意见一致，或上下文语义唯一；C = 多种读法都说得通。B 级要写明依据是音频还是上下文。两路与飞书听成一样，不算证据。修正稿正文与摘要一律用**正字**（括号注原转写）；文末列转写差异清单（时间戳 / 原转写 / 修正 / 证据 / 等级）。A、B 级直接改；C 级列出待确认，不默认改。真名以用户标记为准。

质量门槛（写完后由 `exec-summary.mjs --verify` 机械把关）：修正稿与摘要出现的每个 HH:MM:SS 必须在逐字稿镜像中真实存在；修正稿正文（对照表前）与摘要不得残留域词表的已知错字；对照表数据行数 ≤ 全稿不重复全精度时间戳数。

### 第 3 步：一页纸摘要（决策导向浓缩层，2026-09-19 用户裁定新增）

```bash
node $K/scripts/exec-summary.mjs --slug <slug> --scaffold   # 机械抽取待办/未决分歧/统计
node $K/scripts/exec-summary.mjs --slug <slug> --verify     # 质量门（含修正稿时间戳与域词表残留校验）
```

scaffold 出 `agent/evidence/<slug>-executive-summary.md` 骨架；Agent 补「已定事项」（5–10 条，每条一句话 + 修正稿里已有的时间戳）与「关键数字」（3–6 条，带时间戳），待决策条数必须与修正稿未决分歧一一对应。verify 五道门全过才算完成。节规则与门的明细见 `references/mode-a-details.md` 第 2 节。

### 第 4 步：报告

镜像与 revision、三分类统计、修正稿与摘要路径、5 条抽样依据；转写核验核到哪一层（L1 / L2 / L3 / 全片）、音频核了什么、知识库查了什么，差异清单逐行列全。没做 L3 时在报告首部注明「未核原音频」。明细见 `references/mode-a-details.md` 第 4 节。

## 模式 B：转写纠错

一条命令的脚本 `scripts/asr-fix.mjs`（node + lark-cli，除 `apply --yes` / `speakers --bind --yes` 外全部只读）。**只用 lark-cli 开放能力，禁用浏览器操作（Playwright/CDP/电脑控制）修改妙记**：

```bash
# cwd 任意；--out 目录是修前留底，也是回读校验的基准
S=$K/scripts/asr-fix.mjs
node $S prepare  --minutes <妙记或纪要docx链接> --out <目录> [--audio]      # L1：留底 + 说话人 + brief + clips.json
node $S sweep    --dir <目录> [--fuzzy]                                       # 同音扫描（先跑它，再读稿）
node $S kb       --terms "词;词"                                              # 知识库检索，输出限幅
node $S speakers --dir <目录> --bind "Speaker 1=ou_xxx;…" [--yes]              # 绑定妙记说话人（默认干跑）
node $S fill-ts  --dir <目录> --spec replacements.json                        # 给缺时间戳的条目补段首时间与说话人
node $S plan     --dir <目录> --spec replacements.json                        # 词替换计划（含 ASYM 告警、证据核对、跨句预检）
node $S apply    --dir <目录> [--spec …] [--ai-edits ai-edits.json] [--yes]   # 词替换 + 总结级纠偏；默认只打印
node $S verify   --dir <目录> [--done "id,id"]                                # 回读校验：实况与期望态逐字比对
node $S report   --dir <目录>                                                 # 由 verify 结果生成写回报告
# 查证与补救（全部只读飞书）：ctx 取上下文窗；nodes 取 docx 按块原文；snapshot 拉实况存成产物包格式
```

Agent 负责语义部分，脚本只做机械部分：

1. **开工先说范围**：同一处错字分布在 7 处（妙记逐字稿、两份 docx、妙记总结、待办、章节/关键词、派生图片），互不同步，逐处修。章节/关键词只有只读接口；脚本落 `妙记章节修正文本.md` 交用户手工粘贴，不得用浏览器代改，派生图片只能重建。**可写 6 处 + 派生图处理完，但章节/关键词有残留时，只能报「可写部分完成」，不得称飞书已改完。**
2. **核验走模式 A 第 2 步 B 段的三层漏斗**（L1 `prepare` → `sweep` → L2 → L3 `recheck.py`）。
3. **证据分级后定稿清单**：A=外部事实可核、B=各路第二意见一致或上下文语义唯一、C=语义推断。**B 级条目必须带 `evidence`**（格式见 `references/fix-asr.md` 第 5 节）。C 级项列给用户确认，不默认改；真名以用户标记为准。
4. **`plan` 会做三道检查**，退出码不为 0 时不要往下走：B 级缺 `evidence`（退出码 2，一个字不写）；audio 型证据在 recheck 缓存里核对不上，该条降为 C 级（`DOWNGRADED`，退出码 1，`apply` 不写回）；模式跨过「句末标点 + 空格」（妙记匹配不上，要拆成两条）。
5. **「总结」有两处**：妙记总结，和智能纪要 docx 的 `# 总结`。词替换只修错字；AI 概括偏差另写 `ai-edits.json`（格式见 `references/fix-asr.md` 第 5 节）。
6. **`plan` 计数须与 brief / `scan` 对得上**再写回；STALE 条目先查 old 写法。
7. **写回前取得用户确认**（清单、C 级项、白板是否重建），再 `apply --yes`。`apply` 写前对实况断言每条恰好命中，任何一条不过就不写。写回后有失败时退出码 2，末尾列失败清单和补跑方法。
8. **`verify` 的期望态比对须全部一致**（留底 + 已成功的操作 = 实况）。退出码 0 才是 `COMPLETE`；退出码 1 = 期望态不一致或有失败未补；退出码 3 = 仅只读章节/关键词残留，输出 `INCOMPLETE`，不算飞书改完。日志里记为失败、实况已改的条目，用 `--done "id,id"` 声明；失败未补的按 `apply` 末尾的补跑方法处理。
9. 收尾：`report` 生成写回报告（按位置逐块列「已改 / 未改 / 残留」，每条改动逐行，首部输出 `COMPLETE` / `INCOMPLETE`；不完整退出码 3）。新证实的错字模式回填域文件词表，**必须带 `evidence`**，否则下次只当候选。只读章节/关键词残留时，报告并列 `妙记章节修正文本.md` 由用户手工粘贴。
10. 需要用户决定的事按上面的「提问时机」办：中途不停，交付物里写「待确认」。

## 回归门（转换保真 + 纠错脚本 + 比较器）

```bash
node $K/check.mjs                          # 一条命令：语法 + 下面三道门 + 技能结构（约 6 秒）；--fast 只查语法
node $K/scripts/verify-fixture.mjs        # 改 scripts/xml-to-md.mjs 之后
node $K/scripts/verify-asr-fixture.mjs    # 改 scripts/asr-fix.mjs、scripts/tokens.mjs 之后
python -I -X utf8 $K/extras/asr-python/selftest.py   # 改 extras/asr-python/ 之后
```

期望侧手工撰写或冻结生成，**不得用被测脚本重新生成**；任一用例失败 exit 1。技能仓库的 pre-commit 钩子在提交涉及本技能的改动时自动调用 `check.mjs`（暂存内容只有文档时跑 `--fast`）。同音扫描的用例要域环境 `asr.python` 里有 pypinyin 与 jieba，没有时打印 `SKIP`。各门守什么见 `references/mode-a-details.md` 第 3 节。

## 不变清单（硬约束）

- 模式 A 飞书侧全程只读，零写入。模式 B 只用 lark-cli 开放能力，禁用浏览器操作；只写用户点名的那一场会议，且 `apply --yes` 之前：清单已定稿、`plan` 的证据门通过（`DOWNGRADED` 条目按 C 级单独确认）、`plan` 计数与 brief / `scan` 一致、用户已确认；C 级项、总结级纠偏与白板整板重建须单独确认。写回后 `verify` 期望态不一致或有失败未补，不得报告为完成；仅有只读章节/关键词残留（verify/report exit 3，`INCOMPLETE`）时只能报「可写部分完成」，并给出 `妙记章节修正文本.md` 交用户手工粘贴。
- `agent/evidence/` 既有镜像正文文字逐字不动；升级仅限媒体本地化与形式转换（同 token 且正文一致时才允许原地更新 frontmatter）。
- 9-17 golden sample 系列（两镜像 + 修正稿 + 提炼稿 + assets，sha256 见契约强约束节）只读守护——**不得对该会议重跑升级或刷新**。
- `agent/tmp-meeting-transcript.txt` 不删除、不修改。
- 修正稿等内部证据不入飞书 wiki（ADR-0001）。音频不入 `agent/evidence/`（会议归档标准：媒体只归档图片与白板缩略图），只放 `.wiki-work/` 工作目录。
- 内置脚本仅依赖 lark-cli 与 node 标准库。第二意见（faster-whisper / FunASR）是可选外部依赖，只在 `extras/asr-python/`；缺失时退化为词表 + 外文 token 扫描 + 读稿，并在报告里写明未核原音频。
- 公司内部术语、人名词表只放环境层域文件，不进技能仓库。
