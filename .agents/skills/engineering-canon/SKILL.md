---
name: engineering-canon
description: engineering-canon / 共享工程知识底座
---

# engineering-canon：共享工程知识底座

系统 0 的知识供给技能（契约见 #243）。管道 A（`harness-lexicon`）、管道 B（`parking-skill-creator`）和系统 1 技能都只通过 `scripts/canon.mjs` 取工程知识，不各自解析 wiki。所有 `node scripts/...` 命令在本技能根目录执行。

## 两层知识

| 层 | 内容 | 位置 |
|---|---|---|
| 卡片层 | 自写的指令态知识：触发条件、动作约束、自检问句、反例边界、出处锚点 | 本技能 `cards/<cardId>.json`，随仓分发 |
| 参考层 | 50 本书 v2 llm-wiki 全量（及后续非书籍来源页） | 只在本机，不进仓库 |

参考层按以下顺序解析，首个存在的生效：

1. CLI `--wiki-dir <dir>`
2. 环境变量 `SKILL_ENV`：指向 JSON 文件，或指向含 `engineering-canon.json` 的目录
3. `~/.config/parking-agents/engineering-canon.json`（照 `config.example.json` 填 `wikiDir`）

都没有时卡片层照常工作，参考层字段返回 `"UNAVAILABLE"`。配置了 `wikiDir` 但目录下没有 `index.md` 时，所有命令以退出码 `1` 输出 `WIKI_UNREACHABLE`，不降级。配置文件不是合法 JSON 时输出 `CONFIG_INVALID`，卡片文件无法解析时输出 `CARDS_INVALID`，退出码都是 `1`。

## 查询接口

输出一律是 stdout JSON，读 `status` 字段分支：

| 命令 | 用途 | 结果 |
|---|---|---|
| `node scripts/canon.mjs cards` | 批量消费方一次取全部卡片，自己逐句匹配 | `status: "OK"`，`cards` 为全部卡片，每张附拼好的 `citations`（如 `B28 p.500`）；退出码 `0` |
| `node scripts/canon.mjs match --text "<用户原话>"` | 从口语里找隐藏的工程概念 | `status: "OK"`，`cards` 为命中卡片，可能为空；退出码 `0` |
| `node scripts/canon.mjs scan --file <文档> [--file <文档>...]` | 审查设计文档里写到或描述到的工程概念 | `status: "OK"`，`cards` 为命中卡片，每张附 `hits`（`file`、`line`、`via`：`active` 规范原词或 `colloquial` 现象描述）；逐行匹配，义项守卫看整段；文件不存在时 `USAGE`，退出码 `1` |
| `node scripts/canon.mjs lookup --q "<术语或原话>"` | 查一个概念的操作性边界 | 命中卡片：`layer: "card"`。卡片未命中且有参考层：`layer: "reference"`，带 `wikiPage`、`path`、`howItWorks`。都未命中：`NOT_COVERED`，退出码 `2` |
| `node scripts/canon.mjs moc --tag <领域tag>` | 按领域列出卡片和 MOC 主题地图 | `cards` 与 `mocs`；都为空时 `NOT_COVERED`，退出码 `2`；tag 不在 18 个领域 tag 内时 `USAGE`，退出码 `1` |

使用约束：

- 收到 `NOT_COVERED` 时，明确告诉用户“共享知识库未覆盖”，不要用模型记忆补一个定义冒充出处。
- 引用知识时带上卡片 `evidence` 里的锚点（如 `B28 p.500`），或参考层段落里的原锚点。
- 只把卡片的 `actionConstraint`、`boundaryQuestion`、`counterExample` 用进派活或追问；不要把 `howItWorks` 整段贴进运行时上下文。

## 写入新知识

只有一条路径：

1. 用 `karpathy-llm-wiki` 的 Ingest 把来源收进参考层，跑它的 `validate-wiki` 确认零断链。非书籍来源用 `E{NNN}` 编号，引用格式 `（E001 §结论）`。
2. 蒸馏成一张卡片，写到 `cards/<cardId>.json`。字段：`cardId`（等于文件名）、`conceptId`（规范英文原词，同 wiki 页标题）、可选 `sense`（同名多义时区分）、`zh`、`tags`（18 个领域 tag）、`evidence[{source, pages, wikiPage}]`、`triggers{colloquial[], active[], contextGuard?}`（正则字符串，按不区分大小写编译）、`actionConstraint`、`boundaryQuestion`、`counterExample`、可选 `quiz`。工程原则（如「用真实产物证明可用」）写成 `kind: "principle"` 卡：`conceptId` 写原则名，`triggers.colloquial` 写该用这条原则的情境，并必填 `derivedFrom`（`<来源>:<原则名>`，如 `pstack:principle-prove-it-works`）；`kind` 缺省为 `concept`。
3. 跑 `node scripts/validate-cards.mjs`。有参考层时它额外检查两件事：锚点 `B28 p.500` 必须原样出现在对应页里；卡片文字与对应页正文的公共片段不得超过 30 字（术语原词除外）。必须用自己的话写，不能搬原文。
4. 跑 `node run-tests.mjs`，全绿才算写入完成。

卡片的去留看效果：新增一批卡片后，消费方的盲测结果不能比无卡基线差。
