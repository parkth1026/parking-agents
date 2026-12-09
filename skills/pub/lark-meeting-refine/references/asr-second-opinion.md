# 第二意见：本地 ASR（Whisper + Paraformer）

模式 B 的可选外部依赖。没有它，模式 B 退化为词表命中、外文 token 扫描和读稿。脚本在技能根目录的 `extras/asr-python/`，不依赖技能内置脚本的运行环境。

## 1. 什么时候跑哪一层

音频核验分三层，从省到费。默认只走前两层，全片重转是可选项。

| 层 | 命令 | 覆盖音频 | 2026-12-08 实测（23 分钟会议） | 用途 |
| --- | --- | --- | --- | --- |
| L1 初筛 | `asr-fix.mjs prepare` | 0 秒 | brief 50 行；14 条片段共 206 秒（占全片 15%） | 机械初筛，决定切哪些片段 |
| L3 切片 | `recheck.py` | 206 秒 | 约 41 秒；20 处真值里读到 5 处 | 给 L1 / L2 的疑点定读法 |
| 全片重转 | `multi_compare.py` | 全片 | 转写 141 秒 + 55 秒，比对 0.5 秒；点到 15 处，读到 7 处 | 扫漏网，不代替读稿 |

跑全片的情形：

1. 用户要求深核，或明确要求「逐句对原音」。
2. 会议含关键数字或对外承诺。
3. L2 读稿和 L3 切片做完，仍有成片疑点没着落。

三个口径：「点到」= 报告里有这一处的差异。「读到」= 某一路的读法等于订正文本，多为单路，仍要 L2 知识库佐证。「漏掉」= 报告里没有这一处。

## 2. 安装（一次性）

1. Python 3.11+：`pip install faster-whisper av`
2. 模型（Hugging Face，标准库脚本多连接下载，断点续传）：
   ```bash
   python -I -X utf8 $K/extras/asr-python/fetch_model.py <modelsDir> turbo       # 1.62 GB
   python -I -X utf8 $K/extras/asr-python/fetch_model.py <modelsDir> large-v3    # 3.09 GB
   ```
3. 可选 Paraformer：建一个装了 `funasr` 的 venv，模型缓存目录由 `MODELSCOPE_CACHE` 指定。
4. 路径写进域文件 `asr` 节（格式见 `fix-asr.md` 第 5 节）。模型目录按模型名建子目录。`asr.funasr` 缺省时只跑 Whisper。

`K` = 技能根目录，定义见 `SKILL.md` 开头。

## 3. 命令

```bash
X=$K/extras/asr-python
# L1：留底（不下音频）+ brief + clips.json
node $K/scripts/asr-fix.mjs prepare --minutes <妙记或纪要docx链接> --out <工作目录>
# 要原音时补下音频，只重建 brief 与 clips.json
node $K/scripts/asr-fix.mjs prepare --dir <工作目录> --audio
# L3：按 clips.json 切片，Whisper 与 Paraformer 各转一遍；prepare 的片段只列差异，手工片段列全文
python -I -X utf8 $X/recheck.py <工作目录>/audio/<录音> <工作目录>/clips.json
# 全片重转（可选）：默认只列实质差异，写 --out 的同时打印 stdout
python -I -X utf8 $X/multi_compare.py --dir <工作目录> --out <compare.md>
python -I -X utf8 $X/multi_compare.py --dir <工作目录> --out <compare.md> --all              # 全量并排
python -I -X utf8 $X/multi_compare.py --dir <工作目录> --out <compare.md> --inputs "large-v3=a.json,paraformer=b.json"   # 只合并已有结果
# 改过 $X 下任何脚本之后
python -I -X utf8 $X/selftest.py
```

`recheck.py` 选项：`--engines whisper,paraformer`、`--variants none,hint`、`--names "会议录音。"`、`--beam 5`、`--all`（列各路全文）、`--work`、`--env`、`--model`、`--fresh`（忽略缓存，全部重转）。

- 脚本在 `-I`（隔离模式）下运行，自己补回 user site 以加载依赖。读下载件的脚本一律 `-I`。
- **`recheck.py` 的结果有缓存**（`--work` 目录下的 `recheck-whisper.json` 与 `recheck-paraformer.json`）。缓存键是片段的起止时间与提示词；对得上的片段直接复用，只转新片段或改过的片段。2026-12-10 之前重跑会把全部片段重转一遍，还丢掉带提示词那一路的结果；2026-12-09 为打印全文重跑一次，139 条用了 7.0 分钟。现在同批重跑 0.18 秒（2 条），追加 1 条只转那 1 条（18.7 秒）。某条片段的某个变体没出文本，或被判定为回声、幻觉时，缓存里记 `null`，算做过，不重转。报告头部标出「复用 / 本次重转」的片段数；引擎名后的「（缓存）」表示这一路没有加载模型。
- `--all` 只改变打印（列各路全文），不触发重转。
- `multi_compare.py` 从域文件读词表和名册：某路的读法命中术语或人名时，差异进「词表/名册命中」节。
- GPU：ctranslate2 需要 CUDA 12 运行库和 cuDNN 9。缺 DLL 时用域文件 `asr.cudaDllDirs` 补目录，否则退到 CPU。
- 联网下载模型前先确认出站可达。单连接被限速时脚本自动多连接。

## 4. 怎么读输出

`recheck.py`：每条片段一组。`prepare` 生成的片段只列各路与飞书的实质差异，没有差异只列一行。手工片段（`clips --at` 追加的）没有窗口原文，不做比对，列各路全文。2026-12-10 之前，手工片段和 `--all` 也打印成「各路与飞书一致」，其实没有比对。

1. **先看「目标词」行**：各路读法里有没有提示词里的那个词。`whisper` 与 `paraformer` 都是 ✓，才是 B 级音频证据。条目写 `"evidence": {"type":"audio","ts":"HH:MM:SS"}`，`plan` 会回到这份缓存里核对（`fix-asr.md` 第 3 节）。
2. 只有 `whisper+hint` 一路 ✓，是提示词带出来的，只算线索。像错字的，回 L2 查知识库。
3. 各路分歧且知识库无据 = C 级，列给用户。
4. 各路与飞书听成一样 = 回声，不是证据。
5. 标「提示词回声，不计」的变体只重复了提示词本身，没有听出任何东西。

`multi_compare.py`（默认）：七节，按优先级排。

1. 否定翻转：语义反转，单路也列。
2. 句首 / 句尾多出：飞书可能漏转。
3. 外文 / 数字：拼写候选。
4. 词表 / 名册命中：某路读法是已知术语或人名。
5. 多路一致：可作 B 级证据。
6. 多路同报：各路都不认飞书的写法，但读法不同。
7. 弱差异：单路。后两节只当线索。

wh = Whisper 系，pf = Paraformer。每条差异前的时间是段内估计时间，可用 `asr-fix.mjs clips --at` 追加切片复核。

## 5. 实测数据

2026-12-08 会议，23 分 15 秒，逐字稿 161 段。真值 = 已核定的 28 处分级差异里的 20 处 A / B 级。

| 项 | 数值 |
| --- | --- |
| L1 启发式 | 14 组 15 处；3 处落在真值上（现在只应该是、不可以、几处） |
| L3 切片 | 14 条 206 秒；Whisper 23.8 秒，Paraformer 17.2 秒；输出 74 行 7.3 KB |
| L3 读到 | 5 / 20：谷歌→博哥、表格→标哥、博客→博哥、现在只应该是→只有重量、不可以→我们可以 |
| 全片 diff-only | 275 行 26.7 KB（全量并排 809 行 78.0 KB）；点到 15 / 20，读到 7 / 20 |
| 全片滤掉 | 边界截断、语气词虚词、串音段差异 555 处 |

音频层（L1 / L3 / 全片）都定不了的 5 处，只有 L2 读稿加知识库能定：

1. 各路与飞书听成一样：数字男生→数字孪生、几处→挤出。
2. 引擎没给出另一读法，靠上下文语义唯一：放化→泛化、正常→专长。
3. 全片没报，切片加术语提示才出来：人才→人采。

同类但被全片点到的：鱼数→宇树（两路读成「语术 / 语速」，知识库定「宇树」）。结论：口音级同音错字靠听是听不出来的，知识库不是可选项。

早期数据（2026-11-30，CPU int8，27 分钟会议）：

| 项目 | turbo | large-v3 |
| --- | --- | --- |
| 全片耗时 | 658 秒（0.41 倍实时） | 2024 秒（0.80 倍实时） |
| 全片差异片段（≥ 2 字） | 370 | 379 |
| 22 个正确术语的命中 | 18 | 18 |

GPU 上 large-v3 全片 141 秒，CPU Paraformer-VAD 55 秒。

## 6. 数据契约

全片输出 JSON，供 `multi_compare.py` 读取：

```json
{ "offset": 0, "segments": [ { "start": 1.2, "end": 3.4, "text": "…", "words": [ { "w": "你", "s": 1.2, "e": 1.3, "p": 0.98 } ] } ] }
```

`offset` 是切片起点（秒），加到每个时间上。`words` 缺失时按 `segments` 整句处理。

复核清单 `clips.json`：`[{"id","start","end","feishu","hint","note"}]`。`prepare` 生成的条目另带 `win`（片段窗口内的飞书原文）、`ctx`（命中的上下文）、`why`（命中的规则）。

## 7. 坑

1. Whisper 提示词会回声。写「术语：X」时模型把提示词念出来；写「参会人：…」会触发「请不吝点赞订阅」幻觉。可用格式只有一种：`会议录音。会上提到了X、Y。` 用这个格式时，短片段上模型仍可能只输出提示词本身（2026-12-10 实测：`会上提到了上量。`；12-09 那场的缓存里有 14 条这样的变体）。原先的回声判定只看长度，放过了它们。现在 `recheck.py` 把这类输出记为 `null`，报告里标「提示词回声，不计」；`plan` 的证据门对早先的缓存再判一次。
2. Whisper 偶发输出繁体。比较前统一转简体（Windows `LCMapStringW` 加残留表）。
3. 逐句窗口定不了句界。句首或句尾被听错的词，放在上一句句尾和这一句句首得分相同，而它正是证据。`multi_compare.py` 改为全文一次字符对齐再映射句界。
4. Windows 排序键不是拼音，不能用它判同音。同音扫描（`asr-fix.mjs sweep`，脚本 `homophone_sweep.py`）用 pypinyin，装在域环境 `asr.python` 里；比较器 `multi_compare.py` 仍只做文本级比较。
5. Python 的 `\s` 会删掉 `\x1c`–`\x1f`。分隔符用 `^`，放进正则时要转义。
6. 人名提示词会让短片段结尾幻觉（视频结束语）。只跑 `none,hint` 两种变体，`recheck.py` 默认即此。
7. Windows 终端显示 UTF-8 为乱码是代码页问题，不代表文件损坏。判断编码用程序读字节。
8. 30 秒窗口编码是固定开销：短片段再短也接近同一耗时，复核条数按需控制。
9. 同音扫描的三条教训（2026-12-10 定降噪规则时各踩一次）：(a) AI 总结会把逐字稿的错字带进去，所以「AI 产物里也出现这个形」不能用来降档，`巨神`×9 曾因此被压下去；(b) 更长的词组在纪要里出现 ≥ 2 次也不能当「碎片」的依据（`巨神公司`、`四组巡检` 都在纪要里），碎片只认 AI 产物的分词词条与 jieba 的跨词切分；(c) 虚词表里不能放 `后`、`上`、`下` 这类会构成实词的字，否则 `后续链`、`上下位级` 被降档。
10. jieba 会往 stderr 打加载日志（Building prefix dict…），不是报错。
