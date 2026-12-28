---
name: harness-lexicon
description: harness-lexicon / 50本书工程词典实践中学习
---

# harness-lexicon：50 本书工程词典实践中学习

将用户在工程会话与架构访谈中的口语表达映射到 50 本书软件工程词典，通过「任务收尾增量复盘 + 10 秒边界提取 + 3 次主动使用自动毕业」与「需求澄清期一行重述追问」，在不打断编码心流的前提下升级工程概念分辨率并补齐操作性边界。

严禁将本技能用作前置 Prompt 词面改写器，也不在编码或排障中途插入教学长文。所有 `node scripts/...` 命令均在本技能根目录下执行。

## 知识来源与配置

工程概念全部来自系统 0 技能 `engineering-canon` 的卡片，本技能不解析 wiki。脚本默认调用同级目录的 `../engineering-canon/scripts/canon.mjs`；找不到或它返回失败时，以退出码 `1` 输出安装指引，不伪造空结果。

脚本按以下优先级解析配置（首个存在项生效）：

1. CLI 显式参数：`--canon-script`、`--state-file`、`--workspaces`、`--grilling-dir`、`--transcript-dir`
2. 环境变量 `$SKILL_ENV`（指向 JSON 文件，或指向含 `harness-lexicon.json` 的目录）
3. `~/.config/parking-agents/harness-lexicon.json`（拷贝本目录 `config.example.json` 按本机路径填写）
4. `~/.config/parking-agents/skill-env.json` 中的 `harness-lexicon` 字段

## 模式分流与执行流程

按用户当前所处阶段选择对应分支：

### 1. 任务收尾随流复盘（默认高频路径，`wrapup`）

在合入代码、关闭议题或结束一轮开发任务时运行增量扫描：

```bash
node scripts/mine-transcripts.mjs --mode wrapup --json
```

若已知本次会话转录文件路径，可加 `--session-file <jsonl路径>` 仅扫描当次会话。按返回 JSON 的 `status` 分支处理：

- `status === "SILENT_NO_HITS"`：本次会话无未毕业口语命中。**保持静默**，不向用户输出任何词典卡片或无命中提示。
- `status === "CARDS_READY"`：向用户展示返回的 `cards`（上限 `2` 张）。每张卡片必须包含四项事实：
  1. **原话与出处**：`observedQuote.quote` 及会话来源标识。
  2. **原书锚点**：`termEn`（`termZh`，有 `sense` 时一并标出）与 `pageCitations`（如 `B23 p.203`）。
  3. **必问操作性边界、派活句式与不适用边界**：`operationalBoundaryQuestion`、下次可直接复用的 `dispatchTemplate` 与 `counterExample`。
  4. **10 秒主动提取题**：`quiz` 不为空时展示 `quiz.prompt` 与选项，等待用户作答以建立长期存储强度。

用户作答提取题后，立刻落盘记录答题结果：

```bash
node scripts/mine-transcripts.mjs --mode quiz --concept "<cardId>" --pass <true|false>
```

答错的概念在后续 `wrapup` 与 `digest` 中优先出卡；答对的概念 7 天内不再出卡。

### 2. 冷启动基线或周期总复盘（`digest` 与 `status`）

首次启用本技能（建议传入项目 `.aes-workflow/grilling` 建立个人基线）或每周汇总时运行：

```bash
node scripts/mine-transcripts.mjs --mode digest --json
```

输出掌握度总览（`graduated` 已毕业数、`learning` 练习中数）及前 `3` 张未毕业卡片：最近答错的排最前，其余按历史口语出现频次排序。历史 `.jsonl` 文件按大小与修改时间记录游标，没变过的文件不重读。仅查看当前掌握度账本而不扫描新语料时运行：

```bash
node scripts/mine-transcripts.mjs --mode status
```

**毕业状态不变量**：`mine-transcripts.mjs` 按发言内容哈希幂等去重；当监测到用户在 `3` 条不同的真实发言中主动使用某标准概念（如主动写出「幂等」或 `Idempotence`），该概念自动晋升为 `graduated`，此后 `wrapup` 与 `digest` 均不再为其出卡。

### 3. 需求澄清期一行嵌入式重述（仅限访谈与方案选型阶段）

当用户正在澄清模糊需求或架构选型且出现口语症状时，必须先在本技能根目录查询共享知识库，拿到真实书页锚点与操作边界，不得凭记忆猜测页码：

```bash
node ../engineering-canon/scripts/canon.mjs match --text "<用户原话>"
node ../engineering-canon/scripts/canon.mjs lookup --q "<术语或拆分子句>"
```

先用 `match` 找原话里藏着的概念；没命中或想查具体术语时用 `lookup`。原话包含多个独立诉求时按子句分别查。按返回结果分支：

- **命中卡片**（`match` 的 `cards` 非空，或 `lookup` 返回 `layer: "card"`）：在回复开头用**一句话**点出卡片的 `conceptId`（`zh`）与 `evidence` 锚点，紧接着追问卡片的 `boundaryQuestion`。
- **只命中参考层**（`lookup` 返回 `layer: "reference"`）：同样一句话点出 `wikiPage` 和 `howItWorks` 里与用户诉求最相关那一条的页码锚点，再据这一条追问一个操作边界。不要把 `howItWorks` 整段转述给用户。
- **`NOT_COVERED`**：直接说共享知识库没有覆盖，不要用记忆补一个概念和页码。

不展开长篇教学，也不把用户输入改写成伪专业 Prompt：

- 合格示例：「你说的『访问不到就立刻停住报现状』对应 **Preconditions and Postconditions（前置条件与后置条件 · B07 p.368）**；请先拍板一个边界：探测失败的退出码如何与本地配置缺失区分，且是否严禁回退本地临时目录？」
- 跨书同名消歧：卡片用 `contextGuard` 按语境区分排期停损（`B04` 的 `Circuit Breaker`）与服务并发隔离（`B30` 的 `Bulkheads`），以脚本返回结果为准。

## 参考与自测

- 设计依据与验收条件：`references/design.md`（AC-1 至 AC-5）
- 配置模板：`config.example.json`
- 每次修改脚本或规则表后必须运行技能根目录黑盒回归测试：

```bash
node run-tests.mjs
```
