# 更新记录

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
