# 模式 B：转写纠错（对照原音，原地修）

适用：用户给妙记 / 文字记录 / 智能纪要链接，要求修复识别错误（人名、术语、口误转写）。
与模式 A 的区别：模式 B **写飞书**，修的是飞书侧产物本身；模式 A 只读飞书、在本地出修正稿。

## 1. 开工先定范围：同一处错字分布在 7 处

2026-11-30 实测：这些产物互不同步。妙记逐字稿做了词替换，两份 docx 不变；docx 改了，妙记总结也不变。漏看一处就留一处错。

| # | 产物 | 读取 | 写回 | 备注 |
| --- | --- | --- | --- | --- |
| 1 | 妙记逐字稿 | `minutes +detail --transcript` | `minutes +word-replace` | 词对批量替换；内部文本空格不规则 |
| 2 | 文字记录 docx | `docs +fetch --detail full` | `docs +update --command str_replace` | 行内替换保 cite / 样式 / block id |
| 3 | 智能纪要 docx | 同上 | 同上 | 同上；`# 总结` 是第二处「总结」 |
| 4 | 妙记总结 | `minutes +detail --summary` | `minutes +summary`（PUT，全量替换） | 读实况 → 替换 → 整体写回 |
| 5 | 妙记待办 | `minutes +detail --todo` | `minutes +todo`（批量 update） | 带 todo_id、content、is_done |
| 6 | 妙记章节、关键词 | `--chapter` / `--keyword` | **只读，无写接口** | 脚本落 `妙记章节修正文本.md`；交用户手工粘贴；本技能禁用浏览器，未改不计完成 |
| 7 | 派生图片：AI 白板、配图 | `docs +media-download` / `whiteboard +export` | 白板只能整板重建 | 看图逐张核；重建须用户确认 |

导出的 `transcript.txt` 开头有页眉（时间、时长、Keywords），页眉里的关键词属于第 6 处，不计入逐字稿。

## 2. 流程（三层漏斗）

基线：2026-11-30 一场 27 分钟会议，手工流程 1 小时 50 分。漏斗后的耗时数据见 `asr-second-opinion.md`。下文命令里 `K` = 技能根目录（见 `SKILL.md` 开头的定义）。

1. **L1 留底与初筛**：

   ```bash
   node $K/scripts/asr-fix.mjs prepare --minutes <妙记或纪要docx链接> --out <工作目录>
   ```

   一条命令做四件事：留底 7 处中的 1–6 与媒体（默认不下音频）、查妙记说话人、写 `brief.md`、写 `clips.json`。传纪要或文字记录的 docx 链接时，脚本按 docx 标题里的日期搜本人的妙记，再用 note 核对 docx token，唯一定位。产物包是修前快照，也是回读校验的基准。brief 各节的读法：

   - **词表命中**：带证据字段、未标「视语境」的是已证实映射，直接进替换清单；其余只是候选，逐处读上下文。
   - **称谓词**：名册与词表都没有的 X哥 / X姐，去 IM 归档查是谁。
   - **外文 token**：逐个对知识库核拼写。
   - **L1 启发式命中**：机械信号，命中 ≠ 错。只用来决定切哪些片段。
   - **妙记说话人**：`Speaker N（待绑定）`要先定人。**视频会议**可另查 `vc +detail` 取参会人；**本地「新录音」**无 VC 记录，只看 brief。
2. **同音扫描**（读稿之前，一条命令）：

   ```bash
   node $K/scripts/asr-fix.mjs sweep --dir <工作目录> [--fuzzy]
   ```

   智能纪要里的词（出现 ≥ 5 次），加词表正字与名册，到逐字稿里找同音异形。输出分三组：未处理的高置信（不含虚词，也不是正常词组被切碎的一段）、低置信、已处理（在词表或替换清单里，排在各表末尾）。**只读高置信组**。需要域环境 `asr.python` 里有 `pypinyin` 与 `jieba`（`"<asr.python>" -m pip install pypinyin jieba`）。`--fuzzy` 再放宽 n / ng（xu ~ xun），命中多，噪音也多。

   两条读法规则：
   - 同音 ≠ 错字。逐条读上下文定级，再查知识库或切片。
   - **方向要人判**。智能纪要会把逐字稿里的错字带进去（2026-12-09：巨神、四组、奇遇 都出现在纪要里），「对应词」不一定是对的形。
3. **L2 窄范围查证**（不碰音频）：逐字稿通读标疑点 → 只对疑点查域文件、IM 归档、项目 wiki、官网 / 论文 → 每个外文术语定一个正字。知识库检索用 `kb`（第 7 节），输出有上限。真名（人名、公司名、产品名）以用户标记与名册为准。需要用户决定的事（说话人是谁、C 级改不改）记「待确认」往下做，本地版交付时一次问完（`SKILL.md`「提问时机」）。
4. **L3 定向切片**（需要原音时）：

   ```bash
   node $K/scripts/asr-fix.mjs prepare --dir <工作目录> --audio                                   # 补下音频，只重建 brief 与 clips
   node $K/scripts/asr-fix.mjs clips --dir <工作目录> --at "HH:MM:SS@术语;HH:MM:SS" --append         # 把 L2 的新疑点追加进 clips.json
   python -I -X utf8 $K/extras/asr-python/recheck.py <工作目录>/audio/<录音> <工作目录>/clips.json
   ```

   `recheck.py` 按片段 seek 解码（不解码全片），Whisper 与 Paraformer 各转一遍。stdout 对 `prepare` 的片段只列各路与飞书的差异；手工追加的片段没有窗口原文，列各路全文。每条带提示词的片段有一行「目标词」（各路读法里有没有这个词）。只重复了提示词的变体（`会上提到了X。`）是回声，不计。**引擎结果有缓存**：同一批片段重跑只转新片段（实测 2 条 0.18 秒），改了时间范围或提示词才重转；`--fresh` 全部重转。读法：目标词行里 whisper 与 paraformer 都是 ✓ = B 级音频证据；只有 `whisper+hint` 是 ✓ = 线索；仍多解 = C 级。
5. **全片重转（可选深核）**：`python -I -X utf8 $K/extras/asr-python/multi_compare.py --dir <工作目录> --out <compare.md>`。默认只列实质差异，分七节（否定翻转 / 句首句尾多出 / 外文数字 / 词表名册命中 / 多路一致 / 多路同报 / 弱差异）。什么时候跑、怎么读，见 `asr-second-opinion.md` 第 1、4 节。
6. **定稿清单** `replacements.json`（字段见第 5 节）。长模式带 ≥ 6 字上下文，防误伤。**B 级条目必须带 `evidence`**，写明依据是音频还是上下文。拿不准的标 C 级，不默认改。缺时间戳的条目用 `fill-ts` 补上段首时间与说话人。
7. **出计划**：`plan --dir --spec`。各处计数须与 brief 对得上；STALE = old 写错或已修；SPLIT = 模式跨标签，行内替换够不着；**`⚠️ 双端不对称（ASYM）`** = 未限定 targets 的条目仅命中妙记或仅命中文字记录 docx（常见于中英/中数空格差异，缩短 `old` 或配 `miaoji` 字段消除漏改）。`plan` 另做三道检查，退出码不为 0 时按下表处理：

   | 退出码 | 含义 | 处理 |
   | --- | --- | --- |
   | 2 | B 级条目缺 `evidence`，或 ctx 型没写 `why` | 补字段后重跑。一个字都不写 |
   | 1 | 有 `DOWNGRADED` 条目 | 该条按 C 级处理，`apply` 不写回。有上下文依据就改写成 ctx 型；没有就列给用户确认 |
   | 0 | 通过 | — |

   同一次输出里还会提示「妙记跨句」：old 跨过「句末标点 + 空格」，妙记的词替换匹配不上。按提示拆成两条，各配新词，`targets` 写 `["miaoji-transcript"]`。
8. **总结级纠偏**（词替换修不了 AI 概括偏差时）：写 `ai-edits.json`（字段见第 5 节）。两处「总结」都要看：妙记总结，和智能纪要 docx 的 `# 总结`。做法：用修正稿里核出的偏差逐条对照两处总结；妙记总结全文从 `payload` 生成的 `summary.new.md` 起步改写；docx 的每条 `old` 用 `nodes --find "词"` 取 docx 里的原文（数字两侧无空格，与 markdown 导出不同）。
9. **用户确认后写回**：先绑定说话人（如需，`speakers --dir <工作目录> --bind "Speaker 1=ou_xxx;Speaker 2=ou_yyy" --yes`，默认干跑；绑定会记入 `apply-log.json`，后续 `apply` 会保留该记录）。写前可先 `snapshot` 确认实况没被别人改过。再 `apply --dir --yes [--ai-edits ai-edits.json]`（默认只打印）。写回顺序 = 妙记逐字稿 → 妙记总结 / 待办 → docx 词替换 → docx 总结级改写；章节 / 关键词只落 `妙记章节修正文本.md`，交用户手工粘贴。带 `--ai-edits` 时脚本先对**写时实况**断言（每条恰好命中 1 次、待办 id 存在、妙记总结自留底后未变），任何一条不过就整体不写。docx 返回失败的操作自动重发一次；仍有失败时退出码 2，末尾列失败清单和补跑方法（第 4 节第 10 条）。
10. **回读校验**：`verify --dir [--done "id,id"]`。把「留底 + 已成功的操作」算成期望态，与实况逐字比对；逐条逐处给状态（已改 / 未采用 / 只读残留 / 未写回 / 残留 / 失败未补）。退出码：0 = `COMPLETE`；1 = 期望态不一致或有失败未补；**3 = 仅只读章节/关键词残留，`INCOMPLETE`**。日志里记为失败、实况已改的条目，重跑时用 `--done` 声明。说话人绑定的标签改名自动计入期望态，绑定记录在报告中输出。
11. **报告与回填**：`report --dir` 生成 `写回报告.md`，首部输出完成状态（`COMPLETE` / `INCOMPLETE`）与说话人绑定，按位置逐块列「已改 / 未改 / 残留」（妙记逐字稿 / 文字记录 docx / 智能纪要 docx / 妙记总结 / 妙记待办 / 章节 / 总结级纠偏 / 派生图），每条改动逐行列全。`report` 退出码：0 = 完整；3 = 不完整（含只读残留或失败未补）。新证实的错字模式回填域文件词表，**必须带 `evidence`**，否则下次只当候选。

## 3. 证据分级

| 级别 | 含义 | 处理 |
| --- | --- | --- |
| A | 外部事实可核（论文、官网、知识库有该术语） | 直接改 |
| B | 各路第二意见给出相同读法，或上下文语义唯一 | 改，依据写进对照表 |
| C | 语义推断，多种读法都说得通 | **列给用户确认**，不默认改 |

判定规则：

1. 真名不改。人名以用户标记为准；同音高频词（博客、误导、metrics）不用短模式全局替换，须带上下文。
2. 第二意见只是「另一种听法」，不是真值。它和飞书不一致时回到上下文判断，再决定是否复核。
3. 拿不准就不改，报告里列为「未改、待确认」。
4. **两路与飞书听成一样，不算证据**（回声）。只有一路给出新读法，也只是线索。
5. **B 级要写明依据是音频还是上下文**，放进条目的 `evidence` 字段：

   ```json
   { "type": "audio", "ts": "00:46:57" }
   { "type": "ctx", "why": "同段自证「ego 数据出仿真场景」" }
   ```

   - `audio` 型由 `plan` 机器核对：`recheck-work*/` 的缓存里，覆盖该时间点（或窗口里含该 old）的片段中，Whisper 与 Paraformer **都给出了新读法**。比对去标点、去空白、忽略大小写；纯数字接受中文逐位读法。带提示的 Whisper 变体只重复了提示词（`会上提到了X。`）时是回声，不算给出读法。核对不过，该条降为 C 级。
   - `ctx` 型由 Agent 负责，`why` 写出上下文依据，进对照表供用户复核。
   - 实际分布（2026-12-09 一场 111 分钟会议）：33 条 B 级里，17 条备注提到了引擎读法。按上面规则重放，只有 5 条两路都给出了新读法（Gitam→给他们、cinemap→map、新能源的→信通院的、41730.9→417309、出访谈场景→出仿真场景）。其余 12 条当时靠的是上下文自证，应写 ctx 型并写明依据。单路直出（头牌→头环：whisper 直出，paraformer 仍作头牌）与两路听成近音（上下位级：两路作「上下位积 / 上下危机」）都过不了机器核对。
6. **智能纪要不是正字来源**。它会沿用逐字稿里的错字（巨神公司、四组巡检、奇遇），所以总结里也要按清单逐处修，同音扫描的「对应词」也要人判方向。

## 4. 写回配方与坑

1. `minutes +word-replace --replace-words '[{"source_word","target_word"}]'`：按导出件原样发，失败的再去掉汉字与字母数字之间的空格重试（内部存储与导出件的空格不一致）。返回 message 里的 Succeeded / Failed 列表是唯一依据。
2. `minutes +summary`：PUT 全量替换，必须先读实况再改再写，不拼接旧文本。
3. `minutes +todo`：每条 `{"operation":"update","todo_id","content","is_done"}`。
4. `docs +update --command str_replace`：全局跨 block；保留 cite、样式 span、br、block id；标题里的加粗 run 可能被拆成两段（`<b>` 计数增多，渲染不变）；每次调用 = 一个 revision。
5. 章节与关键词只读：CLI 与官方开放接口都没有写入口。**本技能只用 lark-cli 开放能力，不使用浏览器、Playwright/CDP 或电脑控制代改**；脚本落 `妙记章节修正文本.md`，交用户手工粘贴。`verify` / `report` 把残留记为 `INCOMPLETE`（退出码 3），未改完不得称飞书已改完。
6. Windows：经 shell 传中文和引号易被转义，`.cmd` 入口也不能无 shell 直接调用。脚本一律用 node 直调 lark-cli 包入口，参数按数组传。`lark-cli api GET /open-apis/...` 在 Git Bash 下必须 `MSYS_NO_PATHCONV=1`，`speakers` 子命令已内置。
7. 白板：只能 `whiteboard +export --output-type raw` → 改 → `whiteboard +update --input_format raw --overwrite` 整板重建。执行前必须得到用户确认。
8. 产物包不可变：`prepare` / `fetch` 见到 `manifest.json` 就拒绝覆盖。要重留底就换 `--out`。
9. **妙记的词替换以句为单位匹配**。模式跨过「句末标点 + 空白」（`转化成OI。 s 的全量用户`）就匹配不上，整词返回 Failed。`plan` 会提示拆半。2026-12-09 这一条首轮失败，次轮拆成「转化成OI。」「s 的全量用户」两条才成。
10. **`apply` 有失败时的补跑方法**。退出码 2，末尾列失败清单（妙记词、docx 条目、总结级改写、需拆半的条目）。不要在原留底包目录里再跑一次 `apply`：第二次运行会覆盖 `apply-log.json`，首轮日志丢了，`verify --done` 就没有依据。做法：
    1. `snapshot --dir <留底包> --out <新目录>`：拉实况存成产物包格式，并与留底逐处比对。
    2. `apply --dir <新目录> --spec <只含未完成条目的清单> --yes`。
    3. `verify --dir <留底包> --done "补跑完成的编号"`。
11. 去空格重试可能没有返回消息。脚本按未成功处理，并在失败清单里提示用 `ctx --find` 看实况。
12. 说话人绑定后，飞书的 `speaker_id` 会整体换掉，名单顺序也会变。`verify` 按段位置对照留底与实况的段首标签，把改名计入期望态。
13. 回读判据用期望态比对，不用「旧词残留 > 0」。旧判据有三类误报：新词包含旧词（俊明→谢俊明）、追加式改写（现有工具复用→现有工具复用（未实测））、次轮已补写但首轮日志记为失败。
14. **工具返回解析与完成态**（2026-12-22 修复）：`word-replace` 的 `Failed: none.` 表示无失败，解析器归为 `[]`（不得把 `none` 当失败词导致 `apply` 退出码 2）；`apply` 写 `apply-log.json` 时保留先前 `speakers --bind` 的 `speakers` 记录。`verify` / `report` 在仅有只读章节/关键词残留时输出 `INCOMPLETE` 并退出码 3；`verify` 校验不过退出码 1；只有退出码 0 才可报飞书改完。

## 5. 文件格式

替换清单 `replacements.json`：

```json
[
  { "id": "T01", "old": "李小铭", "new": "李小明", "grade": "A", "why": "用户标记的参会人", "ts": "00:00:04" },
  { "id": "T02", "old": "说话人 1", "new": "王小芳", "targets": ["transcript-doc"] },
  { "id": "T03", "old": "现有工具复用", "new": "现有工具预估（未实测）", "grade": "B", "evidence": { "type": "ctx", "why": "同段自证「没有实测过」" } },
  { "id": "T04", "old": "表哥", "new": "标哥", "grade": "B", "ts": "00:03:11", "evidence": { "type": "audio", "ts": "00:03:11" } },
  { "id": "T08", "old": "你那么给他 2 开吗", "miaoji": "你那么给他2开吗", "new": "你能不能给他二开吗" }
]
```

- `old` / `new` 必填；`targets` 可选，缺省在各处产物都找；`miaoji` 可选，给妙记逐字稿专用词。
- `grade`、`why`、`ts` 原样进对照表。
- `grade` 为 `B` 时 `evidence` 必填（第 3 节第 5 条）。A、C 级不需要。

总结级纠偏 `ai-edits.json`（三个字段都可省，至少给一个）：

```json
{
  "summary_file": "summary.fixed.md",
  "todos": [ { "todo_id": "1796…", "content": "梳理项目总地图（陈文婕）：…", "is_done": false } ],
  "doc_edits": [
    { "id": "S01", "doc": "minutes-doc", "old": "现有工具复用：可直接复用现有刚性测试标准", "new": "现有工具预估（未实测）：…" },
    { "id": "S02", "doc": "transcript-doc", "old": "…", "new": "…", "allow_multi": true }
  ]
}
```

- `summary_file`（相对本文件）或 `summary`：妙记总结全文，整体覆盖。给了它就以它为准，词替换算出的总结不再写。
- `todos`：按 `todo_id` 覆盖内容；同一待办若也在词替换范围内，以这里为准。
- `doc_edits`：`doc` 取 `minutes-doc` 或 `transcript-doc`；`old` 照 docx 原文写（用 `nodes --doc <文档> --find "词"` 取）；默认须恰好命中 1 次，确认要全改才加 `"allow_multi": true`。

域文件（词表、名册、本机第二意见环境、知识库范围）解析顺序：`--env` > `$SKILL_ENV`（目录 → `<目录>/lark-meeting-refine.json`；文件 → 该文件）> `~/.config/parking-agents/lark-meeting-refine.json`。公司内部术语只放域文件，不进技能仓库。

```json
{
  "glossary": [
    { "wrong": "Isec", "right": "Isaac", "note": "2026-11-30", "evidence": { "type": "earlier-run", "source": "留底包 .wiki-work/fix-asr-2026-11-30", "at": "2026-11-30" } },
    { "wrong": "表格", "right": "标哥", "note": "视语境：2026-12-08 证实「表，表格，我觉得需要一个数据」=标哥", "evidence": { "type": "ctx", "source": "「表，表格，我觉得需要一个数据」=标哥", "at": "2026-12-08" } }
  ],
  "roster": ["李小明", "王小芳"],
  "kb": { "roots": { "im": "G:/…/agent/evidence/im-archive", "wiki": "G:/…/wiki" } },
  "asr": {
    "python": "C:/…/python.exe", "modelsDir": "G:/…/faster-whisper", "model": "large-v3",
    "device": "cuda", "compute": "int8_float16", "cudaDllDirs": ["G:/…/cublas/bin", "G:/…/cudnn/bin", "G:/…/cuda_nvrtc/bin"],
    "funasr": { "python": "G:/…/venvs/funasr/Scripts/python.exe", "modelsDir": "G:/…/funasr" }
  }
}
```

- **词条带 `evidence` 才算已证实**（fail-closed，2026-12-10 起）：`{ "type", "source", "at" }`，`type` 取 `audio`（两路引擎给出新读法）/ `kb`（知识库、wiki、IM 归档）/ `ctx`（逐字稿自身语境）/ `ext`（公开名称的标准拼写）/ `earlier-run`（早先某场核实过，`source` 指向该场留底包）。没有 `evidence`、或 `note` 里写了「视语境」「未证实」的，`scan` 与 brief 只当候选。新词条回填时必须写。
- `note` 里写「视语境」的词条本身是真词（如「表格」可能是真表格），即使带证据也逐处看上下文。
- `kb.roots` 是 `kb` 子命令的默认检索范围（`{"标签": "目录"}`）。
- `asr.funasr` 缺省时只跑 Whisper。

## 6. 漏斗的边界（2026-12-08 一场 23 分钟会议，20 处 A / B 级真值）

1. **L1 启发式**：15 处命中，3 处落在真值上（现在只应该是、不可以、几处）。命中 ≠ 错，只用来决定切哪些片段。
2. **L3 切片**（14 条 206 秒，约 41 秒）：读到 5 处真值。人名昵称（博哥、标哥）、句尾截断（只有重量）、否定翻转（我们可以）这几类，切片一听就有。
3. **音频层定不了的 5 处**：各路与飞书听成一样的（数字男生→数字孪生、几处→挤出）；靠上下文语义才唯一的（放化→泛化、正常→专长）；全片没报、切片加术语提示才出来的（人才→人采）。这几类靠的是 L2 读稿加知识库，不是多转几路。
4. **全片重转是可选项**：报告 275 行，点到 15 处、读到 7 处。它适合「扫一遍找漏网」，不适合当唯一依据，默认不跑。数据见 `asr-second-opinion.md` 第 5 节。
5. **同音扫描补的是读稿的漏**（2026-12-09 一场 111 分钟会议，36 处已证实的纯中文错字）：精确拼音在 44 个候选里点到 14 处；n / ng 模糊在 89 个里点到 16 处，其中 `后续链`→`后训练`（6 处，全会的主题词）读稿漏过。反例规则「词在纪要里有、逐字稿里没有」在 77 条已证实修正里只点到 5 条，已弃用。降噪后的现行输出（同一场，留底包副本重放）：精确模式 60 个候选 = 未处理的高置信 9 + 未处理的低置信 33 + 已处理 18；模糊模式 123 个 = 26 + 77 + 20。9 个未处理的高置信候选都是正常词，只有 `商量`~`上量` 值得看一眼。词表与替换清单里已知的 18 个纯中文错形全部被点到并标「已处理」（其中 17 个已证实）：模糊模式下 16 个在高置信表，`和赛`、`吉之家` 因含虚词字「和」「之」在低置信表；`后续链`、`后续练` 只在模糊模式出现。

## 7. 查证与收尾工具（2026-12-10 收编，全部只读飞书）

2026-12-09 那次为查证临时写了约 33 个一次性脚本。以下 7 条命令是其中可复用的部分。

```bash
S=$K/scripts/asr-fix.mjs
node $S ctx     --dir <目录> --find "词;词" [--keys miaoji-transcript,summary] [--pad 30] [--max 12] [--para]
node $S nodes   --dir <目录> --doc minutes-doc|transcript-doc [--find "词"] [--live]
node $S kb      --terms "词;词" [--max 6] [--pad 30] [--roots "tag=目录;tag=目录"]
node $S sweep   --dir <目录> [--fuzzy] [--min-freq 5]
node $S fill-ts --dir <目录> --spec replacements.json [--out <文件>]
node $S snapshot --dir <留底包> --out <新目录>
node $S report  --dir <目录>
```

| 命令 | 用途 | 输出上限 |
| --- | --- | --- |
| `ctx` | 各处产物里的上下文窗，带时间戳与说话人。代替把整份逐字稿读进上下文 | 每词每处最多 `--max` 条 |
| `nodes` | docx 按块的纯文本（行内标签已并入），给 `ai-edits.json` 的 `old` 取原文 | 不带 `--find` 且超过 60 块时拒绝直接打印，要求落盘 |
| `kb` | 知识库检索：按 `kb.roots`（或 `--roots`）索引本地文件。命中里若有本场会议自己的纠错产物，不算外部证据 | 每词最多 `--max` 条，每条前后 `--pad` 字 |
| `sweep` | 同音扫描，见第 2 节第 2 步 | — |
| `fill-ts` | 给缺时间戳的条目补段首时间与说话人；只写 `--out`，不覆盖输入清单 | — |
| `snapshot` | 拉实况存成产物包格式，并与留底逐处比对。写前确认实况没被别人改过；补跑时的 `--dir` | — |
| `report` | 由 `verify.json` 与 `apply-log.json` 生成 `写回报告.md` | — |

实测（2026-12-09 留底包副本重放，本机）：`kb` 索引 3830 个文件查 3 个词 2.2 秒；`ctx` 查 2 个词输出 16 行；`snapshot` 7 秒；`report` 269 行；`sweep` 精确与模糊各 1 秒。
