# 更新记录

## 2026-12-10

来自 2026-12-09 一场 111 分钟会议全流程（模式 A + 模式 B）的复盘。会话实测：模式 A 2.2 小时，其中 40 分钟在等一次中途提问的回答；模式 B 1.3 小时。两段共输出 47 万 token，推理占 75%；读进来的字符 86% 来自工具输出。四项加固，产物结构不变：

- **写回安全**
  - `plan` 加证据门：B 级条目必须带 `evidence`（`audio` 带 `ts`，或 `ctx` 带 `why`），缺字段退出码 2。`audio` 型对 `recheck-work*/` 的缓存做机器核对：覆盖该时间点的片段里，Whisper 与 Paraformer 都给出新读法才算过；核对不过该条降为 C 级（`DOWNGRADED`，`apply` 不写回，`plan` 退出码 1）。
  - `plan` 预检妙记跨句：模式跨过「句末标点 + 空白」时提示拆半，`apply` 不发该词对。
  - `apply` 失败记账：docx 失败的操作自动重发一次；仍有失败时退出码 2，末尾列失败清单与补跑方法。
  - `verify` 改为期望态比对（留底 + 已成功的操作 = 实况，逐字比对）。旧判据「旧词残留 > 0」有三类误报：新词包含旧词、追加式改写、次轮已补写。新增 `--done` 声明补写完成的条目；说话人绑定的标签改名按段位置对照后计入期望态。
- **证据机械化**
  - 域词表 fail-closed：词条带 `evidence`（`{type, source, at}`）才算已证实。域文件 106 条已迁移：ctx 36、earlier-run 27、kb 23、ext 4、audio 7（按 12-09 当场的缓存核对），未证实 9 条不加字段。
  - 新增 `sweep` 同音扫描（`extras/asr-python/homophone_sweep.py`，需 pypinyin 与 jieba）：拿纪要里的词到逐字稿找同音异形，分高置信 / 低置信 / 已处理三组。
  - 判读规则入文档：两路与飞书听成一样不算证据；B 级写明依据是音频还是上下文；智能纪要会沿用逐字稿的错字，同音扫描的方向要人判。
- **提速**
  - `recheck.py` 增量缓存：缓存键是片段起止时间加提示词，重跑只转新片段。实测同批 2 条 0.18 秒，追加 1 条只转那 1 条（18.7 秒）。新增 `--fresh`。
  - 收编 7 条子命令：`ctx`（上下文窗）、`nodes`（docx 按块原文）、`snapshot`（实况存成产物包格式）、`report`（写回报告）、`fill-ts`（补时间戳）、`kb`（知识库检索限幅，范围在域文件 `kb.roots`）、`sweep`。2026-12-09 那次为查证临时写过约 33 个一次性脚本。
- **流程规则**：提问时机改为「本地版做完再问，交付物里先写待确认」；`speakers --bind --yes` 把绑定记入 `apply-log.json`。
- **回归门**：纯逻辑抽到 `scripts/asr-core.mjs`（不读盘、不联网）。`verify-asr-fixture.mjs` 新增三节：纯函数的手写期望；证据门与跨句预检的退出码和干跑排除；4 份新冻结期望与同音扫描合成包。`selftest.py` 新增缓存规划 8 例。三道门全绿。
- **只读重放**（12-09 留底包的副本，13 步退出码全部符合预期）：`plan` 对原始清单退出码 2（33 条 B 级都没有证据字段）；补证据字段后，声明音频型的 17 条只有 5 条通过两路核对；`verify` 不带 `--done` 时抓到 2 处「首轮失败、次轮已补写」，带 `--done` 后 5 处可写产物逐字一致。重放中修掉三处：读法比对的归一化（`012` 对 `0、1、2`、`四幺七三零九` 对 `417309`）、说话人标签改名没进期望态、补写未登记没有提示。记录见 `tests/fixtures/fixture-verification.md` 附录四。
- **同日复核补修两处**（拿 12-09 会议的两条残留线索实跑 `recheck` 时发现）：
  - `recheck.py` 的摘要有假象：手工追加的片段和 `--all` 都被打印成「各路与飞书一致」，没有做任何比对。现在手工片段不做比对、列各路全文；`--all` 列全文；统计行分「一致 / 有差异 / 列全文」三项。每条带提示词的片段加一行「目标词」，直接写明各路读法里有没有这个词。
  - 提示词回声被当成读法：带提示的变体只重复了提示词（`会上提到了X。`）时，原先的长度判定放过它（12-09 那场的缓存里有 14 条）。`recheck.py` 现在把它记为 `null`；`plan` 的证据门对早先的缓存再判一次，回声不算 Whisper 给出读法。回声规则之后重放，17 条音频证据仍是 5 条通过、12 条降级。
  - 回归：`selftest.py` 增 18 例（回声判定、目标词、打印分类、Whisper 工作进程确实调用回声判定），`verify-asr-fixture.mjs` 增 4 例纯函数与 2 例端到端（带 `recheck` 缓存的 `plan`）。防自指再加 4 例（G–J），全部被对应的门抓到。
- **新增 `check.mjs`**：一条命令跑完语法（`.mjs`、`.py`）、三道回归门和技能结构校验，实测 5.7 秒；`--fast` 只查语法。技能仓库的 pre-commit 钩子在提交涉及本技能的改动时自动调用它。此前三道门只能手动跑。

## 2026-12-09

音频核验改为三层漏斗：L1 机械初筛 → L2 窄范围查证（读稿 + 知识库）→ L3 定向切片。全片重转降为可选。2026-12-08 会议（23 分钟）实测：切片只转 206 秒音频（占 15%），约 41 秒；差异报告 275 行（全量并排 809 行）；20 处 A / B 级真值里，切片读到 5 处，全片点到 15 处、读到 7 处。

- **`asr-fix.mjs` 新增 `prepare`**：一条命令留底（默认不下音频）、查妙记说话人、写 `brief.md`（词表命中、称谓词、外文 token、启发式命中、派生媒体）与 `clips.json`。启发式取四种信号：句末悬空的半截句、句中孤立的否定句、否定后 45 字内接肯定、段间空档。「视语境」词条各取首现处做一片。`--dir` 离线重建，`--audio` 补下音频。`clips` 新增 `--append`。
- **`apply --ai-edits`**：妙记总结（全文）、待办（按 `todo_id`）、docx 总结级行内改写统一收编。干跑写 `apply-plan.json`。写前对写时实况断言（每条 `old` 恰好命中 1 次、`todo_id` 存在、妙记总结自留底后未变），任一条不过则整体不写。`verify` 增加总结级改写的残留校验。
- **`asr-fix.mjs prepare` 接受 docx 链接**：用户通常粘智能纪要或文字记录的 docx 链接。脚本从 docx 标题解析会议与日期，`minutes +search` 按所有者加 ±1 天搜，再用 `note +detail` 核对 docx token，唯一定位妙记。真实会议只读验证：15 秒完成留底、说话人、brief、clips。
- **修复 `docToken`**：对无捕获组的正则取 `[1]`，恒为 `undefined`，`--minutes-doc` / `--transcript-doc` 自 2026-11-30 起从未生效。token 提取移到 `scripts/tokens.mjs`，回归门 `verify-asr-fixture.mjs` 补 4 例手工期望，并新增 `prepare --dir` 与 `clips --append` 的 2 份冻结期望（登记见 `tests/fixtures/fixture-verification.md` 附录三）。
- **`recheck.py` 重写**：按片段起点 seek 解码，不解码全片；Whisper 与 Paraformer 双路；读域文件 `asr` 节；stdout 只列差异。新增 `recheck_paraformer.py`。
- **`multi_compare.py` 默认只列实质差异**（`--all` 才写全量并排），分七节，同时打印 stdout。句界改由全文一次字符对齐映射：逐句窗口定不了句首、句尾被听错的词，而那正是证据。新增共享模块 `asr_text.py` 与回归自测 `selftest.py`。
- **`SKILL.md` 改为渐进披露**（130 行）：模式 A 的流水线细节下沉到新文件 `references/mode-a-details.md`，模式 B 写三层漏斗。命令里的脚本路径统一用技能根目录变量 `K`（原写法 `.agents/skills/lark-meeting-refine/…` 相对 cwd，在证据仓库下不存在该链接，照抄必然报找不到模块）。`references/fix-asr.md`、`references/asr-second-opinion.md` 同步。
- 新记的坑：Whisper 提示词会回声，可用格式只有「会议录音。会上提到了X。」；Python 的 `\s` 会删 `\x1c`–`\x1f`；Windows 排序键不是拼音。

## 2026-12-08

来自 2026-12-08 一场 23 分钟研讨会全流程（模式 A + 4 路原音核验 + 模式 B 原地写回）复盘的 4 项加固：

- **`exec-summary.mjs --verify` 补两项机械门**：① 校验修正稿全部全精度时间戳均真实存在于逐字稿镜像（此前只查摘要，导致修正稿坏时间戳可被放行）；② 若存在环境层域文件，扫描修正稿正文（排除对照表与括号原转写引述）与摘要是否残留非「视语境」的已知域词表错字（支持 `--env` / `--no-glossary`）。
- **`asr-fix.mjs plan` 新增双端不对称（ASYM）告警**：未限定 `targets` 的条目若仅命中妙记逐字稿或仅命中文字记录 docx，在 stdout 显式告警并探测中英/中数去空格变体（保持 `plan.json` 冻结字段结构不变，双回归门全绿）。
- **`asr-fix.mjs` 新增 `speakers` 子命令**：Node 数组直调 `speakerlist` 与 `minutes +speaker-replace`（免疫 Git Bash `MSYS_NO_PATHCONV` 路径转换坑），支持只读列说话人与 `--bind "展示名=ou_xxx;..." [--yes]`（默认干跑，同名多条拒绝执行，写后回读确认）。
- **`extras/asr-python/` 新增 `multi_compare.py` 与 `paraformer_vad_run.py`**：从环境层域文件 `asr` 节读取 GPU / `cudaDllDirs` / 可选 `funasr` 配置，一键产出按飞书段落对齐的多路并排对照 markdown（支持 `--inputs` 仅合并模式）；同步更新 `SKILL.md` 模式 A 域词表/知识库正字前置要求与未核音频边界声明。

## 2026-11-30

新增模式 B「转写纠错」（对照原音，在飞书侧原地修转写错字）。来源：2026-11-30 一场 27 分钟会议的实战复盘——手工修了 1 小时 50 分，仍漏了妙记自带的总结 / 待办 / 章节，因为同一处错字分布在 7 处互不同步的产物里。

- **新增 `scripts/asr-fix.mjs`**（node + lark-cli，零额外依赖；除 `apply --yes` 外全部只读）：`fetch` 一条命令留底 7 处产物（两份 docx、妙记逐字稿、妙记 AI 产物、媒体、音频）；`scan` 按域文件词表列候选并在各处分别计数，另列外文 token、说话人标签、派生媒体；`align` 把飞书逐字稿与第二意见逐段对齐，只输出「内容差异候选」；`clips` 按时间点生成短片段复核清单；`plan` 校验清单并给出 OK / STALE / SPLIT / 只读判定与顺序约束；`payload` 离线预览总结 / 待办 / 章节的写回载荷；`apply` 默认干跑、`--yes` 才写（妙记词替换失败自动去空格重试）；`verify` 回读各处产物，可写产物残留须为 0，docx 结构计数与留底比对。
- **新增 `references/fix-asr.md`**（模式 B 流程、证据分级 A/B/C、判定规则、写回配方与坑）与 `references/asr-second-opinion.md`（faster-whisper 装法、命令、数据契约、实测数据）。
- **新增 `extras/asr-python/`**（可选外部依赖）：解码、全片转写、短片段复核、模型下载四个脚本。实测 CPU：turbo 全片 0.41 倍实时、large-v3 0.80 倍实时，全片质量持平（差异片段 370 / 379，术语命中各 18/22）；全片差异不是有效过滤器（104 段里 102 段有差异），定错靠外文 token 扫描 + 短片段复核。
- **新增回归门 `scripts/verify-asr-fixture.mjs`**：合成产物包（中性人名）× 9 份期望输出逐字比对；篡改期望后 exit 1 已验证。登记见 `tests/fixtures/fixture-verification.md` 附录二。
- **`SKILL.md`**：描述覆盖两种模式；模式 B 的范围、步骤与确认点；不变清单把「飞书侧只读」限定到模式 A，模式 B 只写用户点名的一场且写回前须用户确认；公司内部词表只放环境层域文件。
- **`run.mjs` / `exec-summary.mjs`**：仓库根改为 cwd（契约）或 `--repo-root`，不再按脚本位置向上四层推导——技能经 junction 链接到别处时会推错。
- 实战复验：`scan` 在修前快照上复现当日全部命中并列出漏看的三处；`verify` 在修后状态又抓到 1 处手工核验漏掉的残留（妙记逐字稿「AES 7」），补修后可写产物残留 0。章节与关键词无写接口（CLI 与官方开放接口均无），只能页面手工改；AI 白板里的错字须整板重建，执行前须用户确认。

## 2026-10-12

两处修复，均由「阶段1对齐」（2026-10-12）实战归档暴露并当日端到端复验：

- **转换器内容丢失修复**：`li` 内嵌 grid 的 column 文本列（`<ul>`）整列丢失——旧实现把 li 内 grid 全部交给 `emitMediaBlocks`，该函数只解媒体不解 ul。新增 `emitGridBlocks` 统一处理 column 内 ul/ol 与 img/whiteboard；column 内 `p`/`table` 维持消解行为，冻结期望输出不受影响。修复后对实战样本（纪要 doc rev 6）的输出与人工逐字补回的镜像正文 10,299 B 逐字节一致。
- **回归门升级**：新增合成 fixture 对 `li-grid-content.xml` / `li-grid-expected.md` 并纳入 `verify-fixture.mjs` 双 case 门；期望侧手工撰写（冻结生成器含旧缺陷，对其输入 0 命中，天然防自指）。台账见 `tests/fixtures/fixture-verification.md` 附录。
- **媒体下载白名单修复**：`run.mjs` 在 `--evidence-root` 指向 repoRoot 外（相对路径含 `..`）时，`+media-download --output` 被 lark-cli 路径白名单拒绝、媒体全部降级。改为统一在账号临时目录落盘（cwd=临时目录）再按 CLI 产出 basename 移入 assets；原故障场景复测 4 媒体全下、零降级。
