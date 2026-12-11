## 背景与现状证据

`.agents/skills/harness-lexicon/`（#240 初版）承担 **管道 A（面向使用者自我进化）** 的职责：检查日常人与 Agent 的对话及访谈语料，定位模糊口语背后的工程边界盲区并给出强化建议。经源码与新编译的 50 本书 v2 `llm-wiki` 对照核查，当前存在四项明确缺口：

1. **v1 → v2 词库契约断层（阻断性）**
   - `scripts/lib/config.mjs` 的 `requireValidWikiDir` 硬校验 `wiki/terms/术语索引.md` 存在，而 v2 `llm-wiki` 已改为根目录 `index.md` + `concepts/MOC *.md`，直接指向新词库会报 `WIKI_UNREACHABLE`（退出码 `1`）。
   - `scripts/index-wiki.mjs` 仍按 v1 正则提取 `## 术语定义`、`## 原则`、`## 最佳实践`、`## 对照术语` 及半角方括号页码 `[B23 p.203]`；而 v2 词条已统一为 `## How It Works`、`## Examples`、`## Related`、`## Sources` 及全角圆括号页码 `（B28 p.500）`，且同名多义词（如 `Circuit Breaker.md`）已重组为同页多义章节。
2. **共享知识库解耦与覆盖率瓶颈**
   - 当前词库读取逻辑内嵌在 `harness-lexicon/scripts/index-wiki.mjs` 中，未与管道 B 共用独立的系统 0 共享知识库技能；
   - `scripts/lib/concept-rules.mjs` 仅硬编码了 **12 条** `CONCEPT_RULES`，其余 **494 个** v2 词条在 `wrapup` / `digest` 模式下完全不参与挖掘、出卡与掌握度追踪。
3. **语料过滤与增量游标细节缺口**
   - `NOISE_SUBPATH_RE` 遗漏了 #240 规格要求的 `acp-temp` 临时目录过滤；
   - 未指定 `--session-file` 时每次全量重读所有 `.jsonl` 并仅靠内存 `processed_utterances` 哈希字典去重，缺少文件级指纹游标（`mtime` + `size`），随历史会话增长存在耗时与状态文件膨胀问题。
4. **提取题（`quiz`）结果未反哺状态机**
   - `quiz_attempts` / `quiz_passes` 目前仅落盘记账，未参与 `digest` 候选排序、错题优先复现或已答对冷却控制。

## 改造范围与操作性边界

1. **改为消费系统 0 共享知识库技能**：移除私有 v1 解析器，统一通过共享知识库技能接口读取 v2 `llm-wiki`（含 `index.md`、12 张 `MOC`、`How It Works` 操作边界、同页多义消歧与 `（Bxx p.N）` 页码锚点）。
2. **突破 12 条硬编码规则限制**：结合共享知识库的检索/症状映射索引，将可召回与可追踪掌握度的词条扩展至全库核心工程概念，同时保持收尾 `wrapup` 零未毕业命中静默（`SILENT_NO_HITS`）与每次最多 2 张高信噪比卡片的心流保护不变量。
3. **补齐工程细节**：`NOISE_SUBPATH_RE` 纳入 `acp-temp`；`state.json` 增加文件级增量游标跳过未变更历史文件；将 `quiz` 答错复现与答对冷却纳入出卡排序权重（毕业硬门槛仍保持「跨 3 条独立真实发言主动准确使用」不变）。

## 验收条件

- [ ] AC-1：接入系统 0 共享知识库技能，实扫 v2 `llm-wiki` 全部 506 个 `terms` 与 12 张 `MOC` 零解析丢失，同页双义词（如 `Circuit Breaker` 的 B37 服务熔断 vs B04 六周停损）按上下文准确分流。
- [ ] AC-2：突破 12 条硬编码上限，对 12 条之外的 v2 词条口语症状及澄清期 `--lookup` 均能召回原书页码锚点与操作性边界追问。
- [ ] AC-3：拦截 `acp-temp` 等全部沙箱/子代理噪声；文件指纹游标生效，未变更历史 `.jsonl` 二次运行不触发全文重解析且结果完全幂等；`quiz` 对错状态可观察地改变后续出卡优先级。
- [ ] AC-4：通过 `quick-validate.mjs`、`path-gate.mjs`、黑盒回归测试与固定弱模型（`gpt-6.1-terra, effort: low`）对照盲测，符合晋级 `skills/` 标准。

