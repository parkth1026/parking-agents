# 模式 B：转写纠错（对照原音，原地修）

适用：用户给妙记 / 文字记录 / 智能纪要链接，要求修复识别错误（人名、术语、口误转写）。
与模式 A 的区别：模式 B **写飞书**，修的是飞书侧产物本身；模式 A 只读飞书、在本地出修正稿。

## 1. 开工先定范围：同一处错字分布在 7 处

2026-11-30 实测：这些产物互不同步。妙记逐字稿做了词替换，两份 docx 不变；docx 改了，妙记总结也不变。漏看一处就留一处错。

| # | 产物 | 读取 | 写回 | 备注 |
| --- | --- | --- | --- | --- |
| 1 | 妙记逐字稿 | `minutes +detail --transcript` | `minutes +word-replace` | 词对批量替换；内部文本空格不规则 |
| 2 | 文字记录 docx | `docs +fetch --detail full` | `docs +update --command str_replace` | 行内替换保 cite / 样式 / block id |
| 3 | 智能纪要 docx | 同上 | 同上 | 同上 |
| 4 | 妙记总结 | `minutes +detail --summary` | `minutes +summary`（PUT，全量替换） | 读实况 → 替换 → 整体写回 |
| 5 | 妙记待办 | `minutes +detail --todo` | `minutes +todo`（批量 update） | 带 todo_id、content、is_done |
| 6 | 妙记章节、关键词 | `--chapter` / `--keyword` | **只读，无写接口** | 脚本落修正文本，页面手工粘贴 |
| 7 | 派生图片：AI 白板、配图 | `docs +media-download` / `whiteboard +export` | 白板只能整板重建 | 看图逐张核；重建须用户确认 |

导出的 `transcript.txt` 开头有页眉（时间、时长、Keywords），页眉里的关键词属于第 6 处，不计入逐字稿。

## 2. 流程

基线：2026-11-30 一场 27 分钟会议，手工流程 1 小时 50 分；按本流程目标 45–55 分钟。耗时数据见 `asr-second-opinion.md`。

1. **留底**：`node scripts/asr-fix.mjs fetch --minutes <妙记 URL> --out <目录> --audio`。产物包是修前快照，也是回读校验的基准。脚本一条命令拉齐 7 处中的 1–6 与媒体。
2. **列候选**：`scan --dir <目录>` → `candidates.md`。三类：词表命中（按 7 处分别计数）、逐字稿外文/数字 token、说话人标签。
3. **第二意见**（可选）：后台跑 turbo 全片；跑完后 `align --dir --second <json>` → `align.md`。只读「内容差异候选」一节。
4. **定向复核**：把 scan 的可疑 token 与 align 的可疑处合成时间点清单：`clips --dir --at "HH:MM:SS@术语;HH:MM:SS@术语"` → `extras/asr-python/recheck.py`。只复核这些片段，不做全片人工听。
5. **外部核实**：每个外文术语查知识库 / 官网 / 论文。真名（人名、公司名、产品名）以用户标记与名册为准。
6. **定稿清单** `replacements.json`（字段见第 5 节）。长模式带 ≥ 6 字上下文，防误伤。拿不准的标 C 级，不默认改。
7. **出计划**：`plan --dir --spec`。各处计数须与 scan 对得上；STALE = old 写错或已修；SPLIT = 模式跨标签，行内替换够不着。
8. **用户确认后写回**：`apply --dir --yes`。默认只打印；写回顺序 = 妙记逐字稿 → 妙记总结/待办 → docx；章节/关键词只落文本。
9. **回读校验**：`verify --dir`。可写产物残留须为 0；只读产物残留列给用户。docx 结构计数（cite、span、br、block）须与留底一致。
10. **报告与回填**：报告写了几处、残留几处、哪几处需手工；新证实的错字模式回填域文件词表。

## 3. 证据分级

| 级别 | 含义 | 处理 |
| --- | --- | --- |
| A | 外部事实可核（论文、官网、知识库有该术语） | 直接改 |
| B | 第二意见 ASR 与判断一致，或上下文语义唯一 | 改，依据写进对照表 |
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
6. Windows：经 shell 传中文和引号易被转义，`.cmd` 入口也不能无 shell 直接调用。脚本一律用 node 直调 lark-cli 包入口，参数按数组传。
7. 白板：只能 `whiteboard +export --output-type raw` → 改 → `whiteboard +update --input_format raw --overwrite` 整板重建。执行前必须得到用户确认。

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

域文件（词表、名册、本机第二意见环境）解析顺序：`--env` > `$SKILL_ENV`（目录 → `<目录>/lark-meeting-refine.json`；文件 → 该文件）> `~/.config/parking-agents/lark-meeting-refine.json`。公司内部术语只放域文件，不进技能仓库。

```json
{
  "glossary": [{ "wrong": "Isec", "right": "Isaac", "note": "2026-11-30" }],
  "roster": ["李小明", "王小芳"],
  "asr": { "python": "C:/…/python.exe", "modelsDir": "G:/…/faster-whisper", "device": "cpu", "compute": "int8" }
}
```

## 6. 第二意见的边界

1. 全片差异不是有效过滤器：27 分钟会议 104 段里 102 段有差异，多数是语气词和分句。有效做法 = 外文 token 扫描 + 短片段复核。
2. 人名提示词会让短片段幻觉出视频结尾（请点赞订阅、感谢观看）。只用「无提示」与「术语提示」两种变体；结尾文字一律不采信。
3. 第二意见的词级时间戳与飞书差 1–2 秒，窗口首尾的差异按边界溢出处理，不进候选。
