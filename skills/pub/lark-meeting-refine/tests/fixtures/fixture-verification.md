# Fixture 冻结核验记录（D-03）

冻结日期：2026-09-18。对应契约：`.aes-workflow/grilling/2026-09-18-feishu-minutes-refine/3-contract/contract.md`（D-01/D-02/D-03 条目、AC-002）。

## 冻结产物与 sha256

| 产物 | 路径（相对 skill 根） | sha256 |
| --- | --- | --- |
| D-01 纪要正文 XML | `tests/fixtures/minutes-content.xml` | `e55d22ef22dbce070907c8b389a3ff8d7c77afa3a023587c98fd5fe814c82b31` |
| D-02 期望输出 MD | `tests/fixtures/minutes-body.expected.md` | `bf80ff18e58fb3cae7c519f4ce49bb27e152f0972eb59f692957837855079bd1` |
| 冻结生成器（原型原样复制件） | `tests/fixtures/xml-to-md.frozen.mjs` | `5ecceefc514257073373f1124456d465bea215fc448f4d833d244cf3ac146634` |

## D-01 来源

- 2026-09-18 重拉：`lark-cli docs +fetch --doc OcivdY4hboE99KxwERVcdLqlnoE --doc-format xml --as user`，取 `data.document.content`（revision_id 5，与 golden sample 镜像同版）。
- 6,736 字符。与生成 golden 镜像时的正文一致性由 D-02 交叉验证兜底（见下）。

## D-02 生成与防自指

- 生成器 = `2-prototype/scripts/xml-to-md.mjs` 的**原样复制件**（`tests/fixtures/xml-to-md.frozen.mjs`，sha256 与原型逐字节一致），**不是** skill 内被测转换器（`scripts/xml-to-md.mjs`）。
- 生成命令：`node xml-to-md.frozen.mjs --xml minutes-content.xml --out minutes-body.expected.md --assets-rel "2026-09-17-WDP6-discussion-assets"`。
- **交叉验证**：D-02 与 golden sample 镜像 `agent/evidence/2026-09-17-WDP6-discussion-smart-minutes.md` 去 frontmatter 后的正文**逐字节一致**（仅差 frontmatter 闭合后的一个空行）。即：重拉的 D-01 经冻结原型得到的输出 = 9-17 实跑落盘的镜像正文，形成双源互证。
- `verify-fixture.mjs` 只读 D-02 做 diff，不重新生成 D-02。

## behavior.md 变化行 4-5 逐条人工核验（冻结前完成）

变化行 4（cite → `@人名`；相邻 cite 用「、」分隔）：

| 检查项 | XML 侧（D-01） | 期望输出侧（D-02） | 结论 |
| --- | --- | --- | --- |
| 相邻 cite | 参会人行 4 个无分隔文本的连续 `<cite>`（朴桐虎/罗文斌/马冠杰/彭博） | `@朴桐虎、@罗文斌、@马冠杰、@彭博` | ✅ |
| 行内 cite | 3 个 checkbox 待办尾部的 `<cite user-name="马冠杰">` | 各行尾 ` @马冠杰` | ✅ |
| cite 计数 | 7 | 7 处 `@人名` 渲染（参会人 4 + 待办 3） | ✅ 无丢失 |

变化行 5（grid/column 解包保内容；readonly-block 丢弃；文字逐字忠实）：

| 检查项 | XML 侧（D-01） | 期望输出侧（D-02） | 结论 |
| --- | --- | --- | --- |
| grid 解包 | 1 个 grid / 3 column：左右两列为空 `<p>`，中列嵌 `<img src="VNOvbdyV9oUoLBxdBPYcOrFHnTb" caption="已排除路线对比说明">` | `![已排除路线对比说明](2026-09-17-WDP6-discussion-assets/VNOvbdyV9oUoLBxdBPYcOrFHnTb.png)`（列表项内缩进跟随） | ✅ 内容保真、空列自然消解 |
| 顶层/嵌套 img | 2 个 `<img>`（VNOvbdy…、ZaoabJGv…） | 2 处 `![caption](assets-rel/<token>.png)` 相对路径引用 | ✅ |
| whiteboard | 1 个 `<whiteboard token="LSd7watquhO6FKbbv53crm4tn7d">` | `> 🧩 白板（token …）：[缩略图快照](…whiteboard-….jpg)（静态快照，交互版见飞书文档内嵌画板）` | ✅ |
| readonly-block 丢弃 | 2 个，内容均为空字符串 | 不出现，且无内容损失 | ✅ |
| 逐字忠实 | 2 个 ≥40 字符的 `<p>` 长文本片段 | 解码实体后逐字节出现在 D-02（2/2 通过） | ✅ 抽查通过 |

## D-01 边界形态清单（含/不含）

**含**：

- 媒体：`img` ×2（1 个在 grid 内、1 个嵌套于 li 内）、`whiteboard` ×1。
- cite：共 7，含 4 连相邻 cite（顿号分隔路径）与行内 cite（跟随文字路径）。
- 容器：grid ×1 / column ×3；readonly-block ×2（均为空，**未覆盖带内容的 readonly-block**）。
- 列表：ul ×10 / li ×80（含嵌套媒体块）；checkbox ×3（含 done 属性两侧形态）。
- 标题：title ×1、h1 ×3；blockquote ×2；粗体 `b` ×61；链接 `a` ×1。

**不含（留待后续合成 fixture 或实战样本覆盖）**：

- `table`（0 个）、`ol`（0 个）——表格与有序列表渲染路径未被本 fixture 覆盖。
- 带实际内容的 readonly-block（本 fixture 两个均为空）。
- 媒体下载失败/403 降级、说话人 N、逐字稿前 N 分钟缺失、会议无 note_id——这四类属流水线边界（behavior.md 边界值表），不在纪要正文 XML 单元内，由端到端实战与后续 fixture 覆盖。
- `i/em`、`br`、`code` 等行内标签（0 个）。

## 重冻结条件

behavior.md 转换规则变更时（契约「必须停下来问」项），D-01 不动、D-02 由冻结生成器重新生成并重核验本记录，sha256 同步更新。

## 附录：G-01/G-02 li 内嵌 grid 回归对（2026-10-12 新增）

背景：2026-10-12「阶段1对齐」实战样本发现 `li` 内嵌 grid 的 column 文本列（`<ul>`）整列丢失——旧实现把 grid 交给 `emitMediaBlocks`，该函数不解 column 内 ul。修复为 `emitGridBlocks`（`scripts/xml-to-md.mjs`）；column 内 `p`/`table` 维持原消解行为，D fixture 输出不受影响（门实测仍逐字节一致）。

| 产物 | 路径（相对 skill 根） | sha256 |
| --- | --- | --- |
| G-01 合成 XML | `tests/fixtures/li-grid-content.xml` | `0cd283833c5ccea976f20e3c8c71d9ccbd7d653c7abdd0c59ea5b671e0fad3c2` |
| G-02 期望输出 | `tests/fixtures/li-grid-expected.md` | `53e1b4f7879ae7bc66bb42636a0a4161b68f0747d3b435e626bc551b5c24f22e` |

- G-01 为手工合成（非实战抓取）：覆盖 `li>grid>column(ul 文本列)+column(img)+column(空 p)` 与 `li>ul+img` 两种形态。
- **G-02 为手工撰写**：新行为无法由冻结生成器产生——冻结生成器含旧缺陷，对 G-01 的输出 0 处「文本」命中（已实测），即本 fixture 对旧缺陷必然 FAIL，构成防自指（与 D-02 的冻结生成器互证互补）。
- `verify-fixture.mjs` 已扩展为双 case 门（D + G），任一失败 exit 1。
- 端到端复验：修复后转换器对 2026-10-12 真实纪要 XML（doc `J9RVdWn02oUZTuxzCLZcN8fTncc` rev 6）的输出，与当日手工补回的归档镜像正文逐字节一致（10,299 B）。

## 附录二：模式 B 纠错脚本合成产物包（2026-11-30 新增）

门脚本：`scripts/verify-asr-fixture.mjs`。被测：`scripts/asr-fix.mjs` 的只读子命令 scan / plan / align / clips / payload / apply（干跑）。

| 产物 | 路径（相对 skill 根） | sha256 |
| --- | --- | --- |
| 合成产物包 | `tests/fixtures/asr/bundle/`（manifest / miaoji-transcript.txt / transcript-doc.json / minutes-doc.json / miaoji-artifacts.json） | manifest `a001dc84…f7e5f`，逐字稿 `95486dd6…0a88d`，文字记录 `4aa97bfa…0eb4`，智能纪要 `88f18008…5167`，AI 产物 `239e0de3…51b4` |
| 域文件 | `tests/fixtures/asr/env.json` | `492ab704fbce515884b28a11071e966baa853a8c470a06f5bdaa5b57328f1266` |
| 替换清单 | `tests/fixtures/asr/replacements.json` | `5e7d99d388872b993530bddb1afbb98ac2f2da1294b0aa31e204b3c51866bcc5` |
| 第二意见 | `tests/fixtures/asr/second.json` | `3433bbd927be918a1ec2aa7d1209d5be1a7b59808eff0755fd0f253f7fc7206f` |
| 期望输出 ×9 | `tests/fixtures/asr/expected/` | candidates `8b2e0c76…7a2e`、plan `701bb4eb…83c1`、对照表 `c6061ec5…5488`、align `43e41669…c73`、clips `07994e4a…80c3`、apply-plan `6b415be6…b82a`、summary.new `57658f13…2799`、todos.update `f3b13579…4d5`、章节修正文本 `0ca846a8…c08` |

- 合成数据手工撰写，人名为中性虚构（李小明 / 王小芳 / 李小铭）。覆盖的判定：OK ×12、SPLIT ×1（docx 里 `做<b>A16</b>一样` 模式跨标签，行内替换够不着）、READONLY ×1（只出现在妙记章节）、STALE ×1（old 各处都没有）、`targets` 限定 ×2（两份 docx 的「说话人」写法不同）、链式约束 ×1（C01 的 new 含 T00 的 old）、重叠 ×3（长模式含短模式）。
- 期望侧来源：2026-11-30 首版脚本对合成包的输出，**逐项人工核对后冻结**（各处计数、判定、顺序均与手算一致），路径归一为 `<TMP>` / `<FX>`，`plan.json` 去掉 `generated_at`。门只读期望文件，不重新生成。
- 防自指验证：篡改 `expected/plan.json`（stale 列表加一项）后门 exit 1，恢复后 exit 0。
- **不覆盖**：`fetch`、`apply --yes`、`verify`（需飞书写权限与实网）。这三条路径的真实验证记录（2026-11-30，会议「项目推进与分工决策会」27 分钟）：`fetch` 一条命令拉齐两份 docx（JSON+MD）、妙记 AI 产物、妙记逐字稿、3 件媒体（白板按魔数识别为 JPEG）、24 MB 音频；`scan` 在修前快照上复现当日全部词表命中（蒲鸽：逐字稿 ×9、文字记录 docx ×10、智能纪要 docx ×7，并列出当日漏看的妙记待办 ×6、章节 ×2、总结 ×2）；`plan` 47 条全 OK（0 STALE、0 SPLIT）；`verify` 在修后状态抓到 1 处当日手工核验漏掉的残留（妙记逐字稿「AES 7」），`apply --yes` 补修后可写产物残留 0。

## 附录三：token 提取与 L1 一键入口（2026-12-09 新增）

门脚本仍是 `scripts/verify-asr-fixture.mjs`，被测新增两处：`scripts/tokens.mjs`（token 提取，期望手工写在门脚本 `TOKEN_CASES`）；`asr-fix.mjs prepare --dir` 加 `clips --append`（离线，跑在合成包的第二份拷贝上）。

| 产物 | 路径（相对 skill 根） | sha256 |
| --- | --- | --- |
| L1 brief 期望 | `tests/fixtures/asr/expected/prepare-brief.md` | `e27b2ee1…fda9` |
| 自动 + 追加片段期望 | `tests/fixtures/asr/expected/prepare-clips-append.json` | `aa0ba026…371e` |

- 起因：`docToken` 对无捕获组的正则取 `[1]`，恒为 `undefined`，`--minutes-doc` / `--transcript-doc` 两个参数自 2026-11-30 起从未生效（静默回落到 note 查询）。2026-12-09 用真实会议冒烟测试 `prepare --minutes <纪要 docx 链接>` 时发现并修复，随后补进门。
- L1 期望来源：2026-12-09 脚本对合成包的输出，逐项人工核对后冻结。核对项：4 组词表命中及各处计数与附录二冻结的 `candidates.md` 一致；外文 token 4 个 = `candidates.md` 的 8 个减去词表已覆盖的 3 个再减去纯数字 1 个；段间空档 178 秒（191.18 − 13.2）、按最慢语速约 12 秒（39 字 ÷ 3.2）手算一致；自动片段 181.18–195.18（空档前 10 秒到下一句开始后 4 秒，封顶 14 秒）；追加的手工片段编号接为 C02。路径归一为 `<TMP>`。
- 防自指验证：篡改期望（命中 4 组改 3 组）后门 exit 1；把 `docToken` 改回取 `[1]` 后门 exit 1（token 3 例 FAIL）；恢复后 exit 0。
- **不覆盖**：`prepare --minutes`（实网）。真实只读验证（2026-12-09，一场 23 分钟会议）：传智能纪要 docx 链接，脚本从标题解析出会议与日期，`minutes +search` 按所有者加 ±1 天搜到 1 条，`note +detail` 核对 docx token 一致；15 秒完成留底、说话人（3 人）、brief（38 行）、clips（12 条 154 秒）。

## 附录四：证据门、期望态与新子命令（2026-12-10 新增）

门脚本仍是 `scripts/verify-asr-fixture.mjs`（新增第 4–6 节）与 `extras/asr-python/selftest.py`（新增缓存规划 8 例；同日复核再加报告与回声 18 例）。被测新增：`scripts/asr-core.mjs`（纯函数，期望手写在门脚本里）；`plan` / `apply` 干跑在证据门与跨句预检下的退出码，含带 `recheck` 缓存的 `plan`（提示词回声不算读法）；`ctx` / `nodes` / `fill-ts` / `report` 的冻结输出；`sweep` 在合成包上的分组。

| 产物 | 路径（相对 skill 根） | sha256 |
| --- | --- | --- |
| 域文件夹具（改动） | `tests/fixtures/asr/env.json` | `f13cc736…ce9b` |
| 替换清单（改动） | `tests/fixtures/asr/replacements.json` | `a690daf5…cbaf` |
| 新期望 ×4 | `tests/fixtures/asr/expected/` | ctx `2665c23d…8bd7`、nodes `e691ecf3…4f9b`、fill-ts `207eca71…9665`、report `86046538…5092` |
| `report` 的输入 ×2 | `tests/fixtures/asr/report/` | verify.json `4a5c2e60…73bc`、apply-log.json `b1112e01…34bb` |
| 同音扫描合成包 | `tests/fixtures/asr/sweep/` | 逐字稿 `8a55046a…5d63`、纪要 `6983c9a7…f2e4`、AI 产物 `60739571…c088`、替换清单 `4b0bebbd…0357`、env.json `e959b19f…a643` |
| 随之改写的既有期望 | `tests/fixtures/asr/expected/` | candidates `39484ba0…6f0f`、plan `656442dc…ff46`、prepare-brief `6c5bcd50…3f69` |

期望怎么来的：

1. `env.json`：5 个词条里 4 个补了 `evidence`（字符串，或带 `source` 的对象），「小鱼圈」保持没有。手写。
2. `replacements.json`：T03–T06 四条 B 级补 `evidence: {"type":"ctx","why":…}`。手写。`expected/plan.json` 的 `specItems` 同步手工加入这 4 个对象。
3. `candidates.md`、`prepare-brief.md`：表头与命中行的标记手工改写（【已证实】/【视语境】；词表计数拆成「已证实 N / 视语境 M」）。核对项：5 个词条 4 个已证实、1 个视语境，各处命中数与附录二的冻结值一致。
4. `ctx.md`、`nodes.md`、`fill-ts.json`、`report.md`：脚本首版对合成包的输出，逐项人工核对后冻结，路径归一为 `<TMP>`。核对项：`ctx` 的 ADS 2 处在两端各有窗口、Isec 在 6 处产物各有命中；`nodes` 的块号、标签、文本与 XML 对应；`fill-ts` 给缺 `ts` 的条目补 P0 的 `00:00:00`；`report` 各节的状态计数与 `verify.json` 一致。
5. 同音扫描合成包（`sweep/`）：手写 3 段逐字稿、1 份纪要、1 条替换清单、5 条词条的域文件。门不断言整份输出，只断言分组。

防自指验证（2026-12-10，各在一次性拷贝上做；恢复后三道门 exit 0）：

| 故意改坏什么 | 应由谁抓到 | 结果 |
| --- | --- | --- |
| A 冻结期望 `expected/ctx.md` 末尾加 1 字节 | 冻结输出比对 | exit 1，`FAIL [ctx.md]` |
| B 去掉 `glossaryConfirmed` 对「视语境 / 未证实」的判断 | 纯函数 | exit 1，`FAIL [core: 词表判定]` |
| C 让 audio 证据只凭 Whisper 一路就通过 | 纯函数 | exit 1，`FAIL [core: audio 只有一路 → 不通过]` |
| D 让 `crossSentence` 永不命中 | 纯函数、`plan`、`apply` 干跑 | exit 1，3 条 FAIL |
| E 把「后」放进同音扫描的虚词表 | `sweep` 分组 | exit 1，`FAIL [sweep 高置信 后续链]` |
| F 去掉 recheck 缓存规划里的提示词比较 | `selftest.py` | exit 1，`cache reuse: changed hint is work` |
| G 让提示词回声算作读法（`isEcho` 对非空文本恒为 false） | 纯函数、带 `recheck` 缓存的 `plan` | exit 1，3 条 FAIL：`回声判定`、`hint 变体是回声 → 不通过`、`plan 回声不算读法` |
| H 让手工片段也做比对（`render_clip` 不再看有没有 `win`） | `selftest.py` | exit 1，`report: manual clip is listed in full…` 等 2 条 |
| I 让 `recheck.py` 保留提示词回声（`is_echo` 恒为 False） | `selftest.py` | exit 1，`echo: …` 4 条与 `report: prompt echo is listed and not counted` |
| J Whisper 工作进程退回旧的内联回声判定 | `selftest.py` | exit 1，`worker: drops prompt echoes through is_echo` |

G–J 是同日复核时加的（见下文「两条残留线索」一行）。三道门加语法检查和技能结构校验，由技能根目录的 `check.mjs` 一条命令跑完（2026-12-10 新增，实测 5.7 秒）；仓库的 pre-commit 钩子会自动调用它。在改坏的拷贝上跑 `check.mjs`：G、G+H、以及带语法错误的 `--fast`，三次都是 exit 1。

- 同音扫描用例要域环境 `asr.python` 里有 pypinyin 与 jieba，没有时打印 `SKIP`，不算失败。
- **不覆盖**：`fetch` / `apply --yes` / `speakers --bind --yes` 的写入路径（需飞书写权限）。

真实会议只读重放（2026-12-10，用 2026-12-09 留底包的副本：一场 111 分钟会议，清单 77 条；原留底包不动，飞书只读）：

| 步 | 结果 |
| --- | --- |
| `plan`，原始清单（33 条 B 级都没有 `evidence`） | 退出码 2，逐条列出 |
| `plan`，按备注声明证据（audio 17 / ctx 16） | 退出码 1，`DOWNGRADED` 12 条。audio 只有 5 条通过两路核对：B01、B07、B20、B21、B24 |
| `plan`，B 级全部 ctx | 退出码 0，77 条 OK |
| `verify`，不带 `--done` | 退出码 1：抓到 A10b、B28m 两处「首轮失败、次轮已补写」，并提示 `--done "A10b,B28m"` |
| `verify --done "A10b,B28m"` | 退出码 0：5 处可写产物逐字一致；已改 157 处；说话人标签改名 2 条计入期望态 |
| `report` | 269 行写回报告 |
| `snapshot` | 7 秒；与修前留底逐处比对，只读的章节 / 关键词一致 |
| `kb` | 索引 3830 个文件，3 个词 2.2 秒 |
| `sweep` 精确 / 模糊 | 60 = 9 + 33 + 18；123 = 26 + 77 + 20（未处理的高置信 + 未处理的低置信 + 已处理）。词表与替换清单里已知的 18 个纯中文错形全部点到 |
| `ctx` / `nodes` / `fill-ts` | 正常 |
| `plan`（audio 17 条），回声规则加上之后重跑 | 退出码 1，仍是 `DOWNGRADED` 12 条、通过 5 条。12-09 的两个缓存里共有 14 条变体是提示词回声，没有一条影响这 5 条 |
| `recheck`，两条残留线索（`商量`~`上量`、`动舞`~`动捕`），4 个片段 56 秒 | 两路都没给出新读法。`上量`：whisper 作「上来吗」，paraformer 作「五五个月以上」，带提示的变体一个被判为回声、一个被判为幻觉。`动捕`：paraformer 作「动物 / 动舞」，只有一条带提示的变体给出「动捕」。两条都不改。修复前这份报告写的是「与飞书一致的片段 4 条，有差异 0 条」 |

重放中改掉三处：读法比对不认「012 = 0、1、2」与「四幺七三零九 = 417309」；说话人标签改名没进期望态（飞书的 `speaker_id` 在绑定后整体换掉，改按段位置对照）；补写完成但没登记时没有提示。

同日复核又改掉两处：`recheck.py` 把手工片段和 `--all` 一律打印成「与飞书一致」，没有比对（现在手工片段列全文，每条带提示词的片段加一行「目标词」）；带提示的变体只重复了提示词时被当成读法（现在记为 `null`，`plan` 的证据门对早先的缓存再判一次）。
