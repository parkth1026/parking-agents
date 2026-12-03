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
