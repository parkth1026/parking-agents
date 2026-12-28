## #243 裁决：系统 0 技能 `engineering-canon` 契约

用户裁决（2026-12-11）：llm-wiki 是开发时引用的参考资料，不随技能分发；技能里只放自己蒸馏的知识。写入复用 `karpathy-llm-wiki`。技能名 `engineering-canon`。

### 1. 两层知识，物理分离

| 层 | 内容 | 位置 | 进公开仓 |
|---|---|---|---|
| 参考层 | v2 llm-wiki 全量（`index.md`、12 张 MOC、506 terms、sources、entities），以及后续非书籍来源页 | 本机。`SKILL_ENV` 优先，否则读 `~/.config/parking-agents/engineering-canon.json` 的 `wikiDir` | 否 |
| 蒸馏层 | 卡片：自写的指令态知识 | `.agents/skills/engineering-canon/cards/<cardId>.json`，晋级后放 `skills/workflow/engineering-canon/` | 是 |

依据：`parking-agents` 是 PUBLIC 仓；同一份 wiki 在 `product-research` 里也已被 `.git/info/exclude` 排除。

### 2. 卡片 schema

字段来自 `harness-lexicon/scripts/lib/concept-rules.mjs` 的 `CONCEPT_RULES`，正则改成字符串存储。

```json
{
  "cardId": "circuit-breaker--stability",
  "conceptId": "Circuit Breaker",
  "sense": "稳定性模式",
  "zh": "熔断器",
  "tags": ["reliability"],
  "evidence": [{ "source": "B37", "pages": "107-109", "wikiPage": "Circuit Breaker" }],
  "triggers": { "colloquial": ["下游.*挂了.*(?:别|不).*一直等"], "active": ["熔断", "\\bcircuit breaker\\b"] },
  "actionConstraint": "对每个同步下游调用包熔断器……",
  "boundaryQuestion": "跳闸后调用方拿到什么：专用异常、缓存值还是备用服务？这个降级由谁拍板？",
  "counterExample": "调用方本来就是异步队列消费、失败可无限延后时，不需要熔断",
  "quiz": { "prompt": "…", "options": [{ "key": "A", "text": "…", "correct": true }] }
}
```

- `cardId` 唯一，等于文件名。同名多义（如 Circuit Breaker 的 B37 服务熔断与 B04 六周停损）拆成两张卡，共用 `conceptId`，用 `sense` 区分。
- `tags` 必须取自 wiki `SCHEMA.md` 的 18 个领域 tag。
- `quiz` 可选，其余字段必填。

### 3. 查询 CLI：`node scripts/canon.mjs <cmd>`，唯一对外接口

输出一律是 stdout JSON。

| 命令 | 用途 | 命中 | 未命中 |
|---|---|---|---|
| `match --text <原话>` | 管道 A 挖掘：用 `triggers.colloquial` 匹配 | 返回卡片列表，exit 0 | `[]`，exit 0 |
| `lookup --q <词或原话>` | 澄清期与造技能时查询 | 先查卡片（`conceptId`/`zh`/`active`），返回 `layer:"card"` | 配置了 wiki 时按 `index.md` 的 Query protocol 查参考层，返回 `layer:"reference"`、`wikiPage`、`path` 和 `How It Works` 段；仍未命中返回 `NOT_COVERED`，exit 2 |
| `moc --tag <tag>` | 按领域导航 | 返回带该 tag 的卡片；有 wiki 时附 MOC 页路径 | `NOT_COVERED`，exit 2 |

- 没配 wiki 时卡片层照常工作，参考层字段返回 `"reference": "UNAVAILABLE"`，不报错。这一条保证管道 B 的可选探测成立。
- 配置文件存在但 `wikiDir` 不可达时返回 exit 1 和 `WIKI_UNREACHABLE`。配置写错要暴露，不能静默降级。

### 4. 写入路径（只有一条）

新知识 → `karpathy-llm-wiki` Ingest 进参考层 → `validate-wiki` 零断链 → 蒸馏成卡片 → `validate-cards` 门禁。

- 非书籍来源进同一个 wiki，新增来源前缀 `E{NNN}`（实验、复盘），raw 是 issue / commit / 报告链接，引用格式 `（E001 §结论）`。只有一个查询入口和一套断链校验。这条需要修改 `product-research` 那份 wiki 的 `SCHEMA.md`，由首次写入非书籍知识的那张票完成。
- 不在 `engineering-canon` 里另写 ingest 命令。

### 5. `validate-cards` 门禁（随技能 `run-tests.mjs` 运行）

1. schema 必填字段齐全；`tags` 属于 18 个领域 tag；正则字符串能编译；`cardId` 唯一。
2. `evidence` 至少 1 条。配置了 wiki 时，`wikiPage` 必须存在，且页码锚点出现在该页正文中。
3. 自写约束（有 wiki 时检查）：卡片任一文本字段与对应 wiki 页正文的最长公共子串不超过 30 字。防止把书摘搬进公开仓，也防止整页塞进运行时上下文。
4. `path-gate` 零本机路径。
5. 卡片的去留按 #239 的空白基线纪律：新增一批卡片，盲测结果不能劣于无卡基线。评测由消费方 #244、#245 承担，本契约只定义口径。

### 6. 对下游票的影响

- **#244**：AC-1、AC-2 里“506 个 terms 全量接入”改读为：运行时出卡只来自卡片层，卡片数量随蒸馏增长，不以 506 为目标；506 页全量只在 `lookup` 的参考层兜底。12 条 `CONCEPT_RULES` 迁成首批 12 张卡片，harness-lexicon 删掉 `concept-rules.mjs` 和私有 v1 解析器（`index-wiki.mjs`），改为调用 `canon.mjs`。
- **#245**：Creator 以 `canon.mjs` 是否存在做可选探测，未安装就跳过，不计入 `external_skill_dependencies`。
- **#246**：系统 1 技能同样只通过 `canon.mjs` 取知识。

