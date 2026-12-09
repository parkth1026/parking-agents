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
| 6 | 妙记章节、关键词 | `--chapter` / `--keyword` | **只读，无写接口** | 脚本落修正文本，页面手工粘贴 |
| 7 | 派生图片：AI 白板、配图 | `docs +media-download` / `whiteboard +export` | 白板只能整板重建 | 看图逐张核；重建须用户确认 |

导出的 `transcript.txt` 开头有页眉（时间、时长、Keywords），页眉里的关键词属于第 6 处，不计入逐字稿。

## 2. 流程（三层漏斗）

基线：2026-11-30 一场 27 分钟会议，手工流程 1 小时 50 分。漏斗后的耗时数据见 `asr-second-opinion.md`。下文命令里 `K` = 技能根目录（见 `SKILL.md` 开头的定义）。

1. **L1 留底与初筛**：

   ```bash
   node $K/scripts/asr-fix.mjs prepare --minutes <妙记或纪要docx链接> --out <工作目录>
   ```

   一条命令做四件事：留底 7 处中的 1–6 与媒体（默认不下音频）、查妙记说话人、写 `brief.md`、写 `clips.json`。传纪要或文字记录的 docx 链接时，脚本按 docx 标题里的日期搜本人的妙记，再用 note 核对 docx token，唯一定位。产物包是修前快照，也是回读校验的基准。brief 各节的读法：

   - **词表命中**：未标「视语境」的是已证实映射，直接进替换清单；标了「视语境」的只是候选，逐处读上下文。
   - **称谓词**：名册与词表都没有的 X哥 / X姐，去 IM 归档查是谁。
   - **外文 token**：逐个对知识库核拼写。
   - **L1 启发式命中**：机械信号，命中 ≠ 错。只用来决定切哪些片段。
   - **妙记说话人**：`Speaker N（待绑定）`要先定人。**视频会议**可另查 `vc +detail` 取参会人；**本地「新录音」**无 VC 记录，只看 brief。
2. **L2 窄范围查证**（不碰音频）：逐字稿通读标疑点 → 只对疑点查域文件、IM 归档、项目 wiki、官网 / 论文 → 每个外文术语定一个正字。真名（人名、公司名、产品名）以用户标记与名册为准。
3. **L3 定向切片**（需要原音时）：

   ```bash
   node $K/scripts/asr-fix.mjs prepare --dir <工作目录> --audio                                   # 补下音频，只重建 brief 与 clips
   node $K/scripts/asr-fix.mjs clips --dir <工作目录> --at "HH:MM:SS@术语;HH:MM:SS" --append         # 把 L2 的新疑点追加进 clips.json
   python -I -X utf8 $K/extras/asr-python/recheck.py <工作目录>/audio/<录音> <工作目录>/clips.json
   ```

   `recheck.py` 按片段 seek 解码（不解码全片），Whisper 与 Paraformer 各转一遍，stdout 只列每条片段里各路与飞书的差异。读法：各路给出相同替代读法 = B 级；只有一路 = 线索；仍多解 = C 级。
4. **全片重转（可选深核）**：`python -I -X utf8 $K/extras/asr-python/multi_compare.py --dir <工作目录> --out <compare.md>`。默认只列实质差异，分七节（否定翻转 / 句首句尾多出 / 外文数字 / 词表名册命中 / 多路一致 / 多路同报 / 弱差异）。什么时候跑、怎么读，见 `asr-second-opinion.md` 第 1、4 节。
5. **定稿清单** `replacements.json`（字段见第 5 节）。长模式带 ≥ 6 字上下文，防误伤。拿不准的标 C 级，不默认改。
6. **出计划**：`plan --dir --spec`。各处计数须与 brief 对得上；STALE = old 写错或已修；SPLIT = 模式跨标签，行内替换够不着；**`⚠️ 双端不对称（ASYM）`** = 未限定 targets 的条目仅命中妙记或仅命中文字记录 docx（常见于中英/中数空格差异，缩短 `old` 或配 `miaoji` 字段消除漏改）。
7. **总结级纠偏**（词替换修不了 AI 概括偏差时）：写 `ai-edits.json`（字段见第 5 节）。两处「总结」都要看：妙记总结，和智能纪要 docx 的 `# 总结`。做法：用修正稿里核出的偏差逐条对照两处总结；妙记总结全文从 `payload` 生成的 `summary.new.md` 起步改写；docx 的每条 `old` 照 docx 原文写（数字两侧无空格，与 markdown 导出不同）。
8. **用户确认后写回**：先绑定说话人（如需，`speakers --dir <工作目录> --bind "Speaker 1=ou_xxx;Speaker 2=ou_yyy" --yes`，默认干跑），再 `apply --dir --yes [--ai-edits ai-edits.json]`（默认只打印）。写回顺序 = 妙记逐字稿 → 妙记总结 / 待办 → docx 词替换 → docx 总结级改写；章节 / 关键词只落文本。带 `--ai-edits` 时脚本先对**写时实况**断言（每条恰好命中 1 次、待办 id 存在、妙记总结自留底后未变），任何一条不过就整体不写。
9. **回读校验**：`verify --dir`。可写产物残留须为 0；总结级改写旧文 0 残留、待办内容一致；只读产物残留列给用户。docx 结构计数（cite、span、br、block）须与留底一致。
10. **报告与回填**：报告按位置逐块列「已改 / 未改 / 残留」（妙记逐字稿 / 文字记录 docx / 智能纪要 docx / 妙记总结 / 妙记待办 / 章节 / 派生图），每条改动逐行列全；新证实的错字模式回填域文件词表。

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

## 4. 写回配方与坑

1. `minutes +word-replace --replace-words '[{"source_word","target_word"}]'`：按导出件原样发，失败的再去掉汉字与字母数字之间的空格重试（内部存储与导出件的空格不一致）。返回 message 里的 Succeeded / Failed 列表是唯一依据。
2. `minutes +summary`：PUT 全量替换，必须先读实况再改再写，不拼接旧文本。
3. `minutes +todo`：每条 `{"operation":"update","todo_id","content","is_done"}`。
4. `docs +update --command str_replace`：全局跨 block；保留 cite、样式 span、br、block id；标题里的加粗 run 可能被拆成两段（`<b>` 计数增多，渲染不变）；每次调用 = 一个 revision。
5. 章节与关键词只读：CLI 与官方开放接口都没有写入口，只能页面手工改。
6. Windows：经 shell 传中文和引号易被转义，`.cmd` 入口也不能无 shell 直接调用。脚本一律用 node 直调 lark-cli 包入口，参数按数组传。`lark-cli api GET /open-apis/...` 在 Git Bash 下必须 `MSYS_NO_PATHCONV=1`，`speakers` 子命令已内置。
7. 白板：只能 `whiteboard +export --output-type raw` → 改 → `whiteboard +update --input_format raw --overwrite` 整板重建。执行前必须得到用户确认。
8. 产物包不可变：`prepare` / `fetch` 见到 `manifest.json` 就拒绝覆盖。要重留底就换 `--out`。

## 5. 文件格式

替换清单 `replacements.json`：

```json
[
  { "id": "T01", "old": "李小铭", "new": "李小明", "grade": "A", "why": "用户标记的参会人", "ts": "00:00:04" },
  { "id": "T02", "old": "说话人 1", "new": "王小芳", "targets": ["transcript-doc"] },
  { "id": "T08", "old": "你那么给他 2 开吗", "miaoji": "你那么给他2开吗", "new": "你能不能给他二开吗" }
]
```

- `old` / `new` 必填；`targets` 可选，缺省在各处产物都找；`miaoji` 可选，给妙记逐字稿专用词。
- `grade`、`why`、`ts` 原样进对照表。

总结级纠偏 `ai-edits.json`（三个字段都可省，至少给一个）：

```json
{
  "summary_file": "summary.fixed.md",
  "todos": [ { "todo_id": "1796…", "content": "梳理项目总地图（陈文婕）：…", "is_done": false } ],
  "doc_edits": [
    { "id": "S01", "doc": "minutes-doc", "old": "现有工具复用：可直接复用现有刚性测试标准", "new": "现有工具预估（未实测）：…" }
  ]
}
```

- `summary_file`（相对本文件）或 `summary`：妙记总结全文，整体覆盖。给了它就以它为准，词替换算出的总结不再写。
- `todos`：按 `todo_id` 覆盖内容；同一待办若也在词替换范围内，以这里为准。
- `doc_edits`：`doc` 取 `minutes-doc` 或 `transcript-doc`；`old` 照 docx 原文写；默认须恰好命中 1 次，确认要全改才加 `"allow_multi": true`。

域文件（词表、名册、本机第二意见环境）解析顺序：`--env` > `$SKILL_ENV`（目录 → `<目录>/lark-meeting-refine.json`；文件 → 该文件）> `~/.config/parking-agents/lark-meeting-refine.json`。公司内部术语只放域文件，不进技能仓库。

```json
{
  "glossary": [{ "wrong": "Isec", "right": "Isaac", "note": "2026-11-30" }],
  "roster": ["李小明", "王小芳"],
  "asr": {
    "python": "C:/…/python.exe", "modelsDir": "G:/…/faster-whisper", "model": "large-v3",
    "device": "cuda", "compute": "int8_float16", "cudaDllDirs": ["G:/…/cublas/bin", "G:/…/cudnn/bin", "G:/…/cuda_nvrtc/bin"],
    "funasr": { "python": "G:/…/venvs/funasr/Scripts/python.exe", "modelsDir": "G:/…/funasr" }
  }
}
```

- `note` 里写「视语境」的词条只当候选（如「表格」可能是真表格）。新证实的映射把日期写进 `note`。
- `asr.funasr` 缺省时只跑 Whisper。

## 6. 漏斗的边界（2026-12-08 一场 23 分钟会议，20 处 A / B 级真值）

1. **L1 启发式**：15 处命中，3 处落在真值上（现在只应该是、不可以、几处）。命中 ≠ 错，只用来决定切哪些片段。
2. **L3 切片**（14 条 206 秒，约 41 秒）：读到 5 处真值。人名昵称（博哥、标哥）、句尾截断（只有重量）、否定翻转（我们可以）这几类，切片一听就有。
3. **音频层定不了的 5 处**：各路与飞书听成一样的（数字男生→数字孪生、几处→挤出）；靠上下文语义才唯一的（放化→泛化、正常→专长）；全片没报、切片加术语提示才出来的（人才→人采）。这几类靠的是 L2 读稿加知识库，不是多转几路。
4. **全片重转是可选项**：报告 275 行，点到 15 处、读到 7 处。它适合「扫一遍找漏网」，不适合当唯一依据，默认不跑。数据见 `asr-second-opinion.md` 第 5 节。
