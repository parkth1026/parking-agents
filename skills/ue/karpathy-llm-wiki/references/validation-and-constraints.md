# 校验与约束

本参考包含校验脚本说明、详细参考与操作约束。实现或审查 wiki 流水线时阅读。

## 校验脚本

`scripts/validate-wiki.mjs` 脚本执行综合质量检查。

### 用法

```bash
# 整库校验（--raw 可重复传入多个证据目录合并扫描；支持按项过期豁免清单）
node {skill-dir}/scripts/validate-wiki.mjs --wiki "{wikiDir}" --config "{skill-dir}/config.json" [--raw "{rawDir1}" --raw "{rawDir2}"] [--catalog "{catalogPath}"] [--accepted-issues "{acceptedJson}"]

# 导出当前存量旧债（staleness / ambiguous_name / organic_orphan）为带到期日的豁免清单
node {skill-dir}/scripts/validate-wiki.mjs --wiki "{wikiDir}" [--raw "{rawDir1}"] --export-accepted "{workDir}/accepted-issues.json" --until YYYY-MM-DD --reason "存量基线冻结"

# 批次子集零缺陷门禁（供扇出编译子代理在合并 index.md 前自检）
node {skill-dir}/scripts/validate-wiki.mjs --wiki "{wikiDir}" (--report "{roundReportJson}" | --files "{page1.md}" --files "{page2.md}") [--planned-targets "{plannedTargetsTxt}"] [--config "{skill-dir}/config.json"]
```

子集模式（`--report` 或 `--files`，文件名含逗号时重复传 `--files`）仅校验本批次页面：跳过合入前尚不成立的 `index.md` 完整性与全局孤儿检查，但强制要求**本批零缺陷**（断链 = 0、复读退化 = 0、自引用 = 0、frontmatter 闭合且 `title` 与文件名逐字一致、目录合法、标签合规、行数与出链达标、与既有页面无跨目录同名或冲突别名碰撞）；`--planned-targets` 允许链接同波/后续轮次计划创建的页面名（但仍拦截 `[[Page|alias]]` 无锚点别名）。`--planned-targets` 禁止在整库模式下单独传入（退出码 2）。
`--raw` 可省略且支持重复传入多个目录合并扫描：传入 `--raw` 时只用传入的目录；省略时读环境层配置，仅当 `knowledgeBase.wikiDir` 与 `--wiki` 指向同一真实目录时才使用 `knowledgeBase.rawDir`（完整路径规范化与目录判等规则见 [configuration.md](configuration.md)）。没有可用的 rawDir 或环境层文件不可读/无效时 staleness 检查跳过（报告中标明原因），不影响 8 维评分（但仅存在于该 rawDir 的来源条目会出现在 advisory 的 `Dangling Sources` 中）。

### 检查维度（8 维度 + staleness + v7 图结构体检）

维度名称与脚本报告输出的标签一致，保持英文。

| 维度 | 权重 | 检查什么 |
|-----------|--------|----------------|
| Broken Links | 25% | `[[wikilink]]` 指向不存在的页面（含 `index.md` / `log.md` / `SCHEMA.md` 活链接；`log/SCHEMA` 代码区示例豁免，`index.md` 反引号内亦计入。锚点链接 `[[Page#heading]]` 按 `#` 前页面名或唯一 `aliases` 解析；多页撞别名或无锚点 `[[Page\|alias]]` 整串判断链；每条断链附带归一化相等或二元组 Jaccard ≥ 0.45 的 Top-3 修复候选） |
| Self References | 10% | 页面链向自己（含大小写变体与链向本页自身的 `aliases`） |
| Orphan Pages | 10% | 入链为零的页面（`indexCountsAsInbound=true` 默认下与 Index Completeness 互为充要——逻辑恒真，不能证明连通性，见 Organic Orphans） |
| Index Completeness | 15% | 每个页面都列进了 index.md |
| Frontmatter | 15% | 必填 YAML 字段齐全且有效；`type` 必须是基础类型或 SCHEMA.md `## Page Types` 声明的类型 |
| Page Size | 10% | 无页面超过 maxLines（index.md 不在此维度，但有独立恒报告的行数检查） |
| Outbound Links | 10% | 每页 >= minOutboundLinks |
| Tag Compliance | 5% | 所有标签在 SCHEMA.md 中定义（同时解析单行 `[a, b]` 与多行 `- item` YAML 块列表；Page Types / Page Directories / Quality Gates / Incremental Loopback 节不计入标签集） |

**Degenerate Content（v7.4 硬门槛）**：拦截大模型改写时的复读退化——单段 ≥1024 字符内 64 字符块重复 >2 次且重复块字符占比 >50%，或 ≥40 字符长句重复 >2 次且重复字符数 ≥200、占全文 ≥10%。命中即直接判 `Status: FAIL`（退出码 1）。

**Alias Links / Unresolved Sources / Near-duplicate Titles（v7.4 advisory，不计分）**：
- `Alias Links`：正文或 `index.md` 通过目标页唯一 frontmatter `aliases` 解析成功的链接列入此节提示归一为主标题；`log.md` 历史别名链接静默放行。若两页共享同一 `aliases` 或某页 `aliases` 与他页主标题碰撞，则列入 `Ambiguous Page Names` 且引用该冲突名按断链硬门报错。
- `Unresolved Sources`：解析每页 frontmatter `sources:`，报告既不在 wiki 页面/别名中也不在 `--raw` 目录中的悬空来源（`http/https` 外链除外），以及零被引用的非增量 `sources/` 页面。
- `Near-duplicate Titles`：按字符二元组 Jaccard ≥ 0.50 报告库内近似标题页面对（自动跳过 `（续 N）` 增量续页链）。

**SCHEMA.md `## Quality Gates` 与按项过期豁免（`wiki-accepted-issues/1`）**：
- 全局 `config.json` 中 `stalenessEnforce`、`ambiguousNamesEnforce`、`organicOrphansEnforce` 默认保持 `false`。目标库可在 `SCHEMA.md` 声明 `## Quality Gates` 按库启用：
  ```markdown
  ## Quality Gates
  - staleness_enforce: true
  - ambiguous_names_enforce: true
  - organic_orphans_enforce: true
  - accepted_issues: ../.wiki-work/accepted-issues.json
  ```
- 豁免清单路径优先级：`--accepted-issues <file>` > `SCHEMA.md` `accepted_issues` > `{wikiDir}/../.wiki-work/accepted-issues.json`。仅允许 `staleness`、`ambiguous_name`、`organic_orphan` 三类（断链永不可豁免），每项必填 `page`、`reason` 与 `until: YYYY-MM-DD`。未到期项归入 `Accepted Legacy Issues` 放行；已到期或不在清单内的新增违规在对应开关开启时返回退出码 1；显式传参缺失或 JSON/字段格式非法返回退出码 2。

## 确定性护栏脚本

- **拆页与改写知识保全（`scripts/preserve-guard.mjs`）**：`snapshot --page <file> --out <before.json>` 冻结 `preserve-snapshot/1`（表格首非空列、列表项、出链、含数字陈述句四类锚点）；`check --before <before.json> --after <p1>[,<p2>] --mode split|update [--allow-drop-reason "..."] [--json]` 核验锚点零丢失与零复读退化。
- **机械安全交叉链接（`scripts/linkify.mjs`）**：`--wiki <dir> [--write] [--scope <f1,f2>] [--json]`。默认 `dry-run` 零磁盘改动；`--write` 按长名优先（含长名二次出现防短词切碎）、跳过代码区/frontmatter/标题行/已有链接/URL、ASCII 词边界、跳过单汉字、每页每目标仅首现包裹 `[[Page Name]]`，自动跳过含 `<!-- no-linkify -->` 与 `archive-watermark` 的页面，不改 `updated`，二次执行零改动。
- **原子页面改名（`scripts/rename-page.mjs`）**：`--wiki <dir> --from "<Old>" --to "<New>" [--dry-run]`。校验无标题/别名碰撞与非法字符后重命名文件、更新 `title`、将旧名并入 `aliases`、改写全库正文与 `index.md` 非代码区入链（含 `#anchor`），保持历史 `log.md` 行不动并追加 1 条 `Rename` 记录。
- **建页前相似页预筛（`scripts/find-similar.mjs`）**：`--wiki <dir> --title "<Title>" [--aliases "a,b"] [--json] [--fail-on-exact]`。`normalizeIdentityTitle` 去空白转小写但保留书名号等标点（区分 `《寓言》` 与 `寓言`），输出跨目录同标题冲突与 Top-5 二元组相似候选。

**Staleness（v6，不计分、独立报告）**：raw 证据日期新于页面 `updated` 即为 stale。
证据日期取 raw 文件 frontmatter `recorded_at` / `ingested` / `date`，缺省回退 mtime；
`recurrence-{PageStem}.md` 去前缀后按页名匹配。默认 report-only；
`scoring.stalenessEnforce: true` 时存在 stale 页直接 FAIL——
这是复利闭环「知识不旧于原始证据」的机械化验收（见 SKILL.md Recurrence 回流）。

**Ambiguous Page Names（v6.2，不计分、独立报告）**：跨目录同名 basename 的页面
（如 `concepts/Attention.md` + `sources/Attention.md`）让 `[[Title]]` 解析产生歧义。
默认 report-only（逐名点名冲突文件）；`scoring.ambiguousNamesEnforce: true` 时
存在同名歧义直接 FAIL——与 staleness 同过渡策略。自引用检测自 v6.2 起
大小写不敏感：`[[transformer]]` 在 `Transformer.md` 内同样计入 Self References。

**v7.1/v7.2 锚点链接（advisory，不计分）**：`[[Page#heading]]` / `[[Page#^block-id]]`
按页面名解析断链后，`#` 后的目标在目标页内独立校验。对不上时报 Broken Anchors
（advisory，不计断链分）。口径细节：
- 页内跳转 `[[#heading]]`（页面段空）解析为当前文件：不计断链/出链/入链，
  不报 Self References；显式自名 `[[Self#h]]` 计自引用——两类都做锚点校验
- 多级锚点 `#H1#H2` 逐段独立命中；锚点段的 `|alias` 显示别名剥除后校验
  （无锚点 `[[Page|alias]]` 维持整串判断链）
- 匹配视图 = 去 frontmatter + 去代码区；heading 忽略大小写与首尾空白；
  block-id 整词匹配（`^real` 不命中 `^realabc`）
修复口径：把 `#` 后文本改成目标页内真实标题的逐字文本。

**v7 图结构体检（2026-09-02 wiki-top5 审计后新增：342 页星型拓扑拿 10/10，
暴露质量模型只看「每页合规」不看「库是图」的盲区）**：

- **Organic Orphans（有机孤儿）**：除 index.md 外零入链的页面，恒报告；
  `scoring.organicOrphansEnforce: true` 时 FAIL。默认孤儿检查在
  `indexCountsAsInbound=true` 下与 index 完整性互为充要（每页都被要求进 index、
  index 链接又计入入链），「孤儿 0」不能证明图连通性——本节才是真实度量
- **Unlinked Mentions（未建链提及，advisory）**：页面正文以纯文本出现其他页面
  basename 但全页从未链过——关系数据（花名册/责任人/汇报线）逃逸出图的检测。
  匹配口径：CJK 名 ≥2 字符、ASCII 名 ≥4 字符（3 字符缩写如 Sim/PCG 误报面过大）；
  链一次即豁免该名其余纯文本提及；frontmatter/代码围栏/行内代码不计；
  长名优先遮蔽防子串误报（王超凡 不误报 王超）。报告 top 20 页 + 总数；
  逐字照录语料库可按保真约束保留部分纯文本，但结构化字段不在此列
- **Graph Structure（图结构摘要，informational）**：有机节点/无向边/平均入度/
  入度分布/顶级枢纽/叶子占比（≤1 有机入链）。叶子占比 >70% 时提示
  hub-and-spoke 星型拓扑——关系不可导航，应在结构化字段补横向链接
- **index.md 行数（report-only）**：目录页豁免 pageSize 维度后无人守门；
  超过 `page.maxLines` 时提示拆分层 MOC（分类子目录页 + 精简 index 入口）
- **嵌套 vault 探测（report-only）**：wikiDir 祖先存在 `.obsidian` 即告警
  （Obsidian 不支持嵌套 vault；从父库打开时裸 `[[名]]` 因等深路径解析歧义，
  另一个同名页成死岛），并枚举祖先库与本库的 basename 碰撞清单。
  处置：迁移 wikiDir 出父库，或给碰撞页加 namespace 前缀

**链接解析目录（v6）**：规范五目录 + 根目录 + SCHEMA.md `## Page Directories` 声明的扩展目录
（v5 曾硬编码 details/scratch/patterns；部署形态现由 SCHEMA 声明）。

### 通过标准

wiki 满足以下条件才算通过校验：
- [ ] 校验脚本无错误跑完
- [ ] 断链数 = 0（**硬门槛**：断链 > 0 时即使分数 >= 9.0 仍判 FAIL；v7 起含 log/SCHEMA 活链接）
- [ ] 总分 >= 9.0/10
- [ ] staleness 节清零，或积压已被用户明确接受
      （`stalenessEnforce: true` 时这一条也是硬门槛）
- [ ] 无跨目录同名 basename 页面，或积压已被用户明确接受
      （`ambiguousNamesEnforce: true` 时这一条也是硬门槛）
- [ ] 有机孤儿清零，或积压已被用户明确接受
      （`organicOrphansEnforce: true` 时这一条也是硬门槛）
- [ ] 审阅 v7 报告节（Unlinked Mentions / Graph Structure / index 行数 /
      嵌套 vault）——advisory 项不拦 PASS，但 lint 语义上应逐节给出
      「已处置 / 明确接受」的结论后再宣称 wiki 健康
- [ ] 生成校验报告——保存在 `{wikiDir}` **之外**：wiki 内每个 `.md`
      都会被当作页面计数和校验

### 断链修复策略

发现断链时：
1. **建缺失页面** — 链接目标是有价值的概念/实体时
2. **删链接** — 链接目标不值得立页时
3. **改链接** — 目标存在但名字不同时

---

## 详细参考

| 主题 | 文件 |
|-------|------|
| 页面模板（全部类型） | [page-templates.md](page-templates.md) |
| 标签分类与指引 | [tagging-taxonomy.md](tagging-taxonomy.md) |

需要模板细节或标签指引时读对应参考文件。

---

## 约束

1. **永不修改原始素材**：`{rawDir}` 中的文件 ingest 后不可变
2. **会话启动协议**：操作前必读 SCHEMA.md → index.md → log.md
3. **配置驱动路径**：所有路径来自 config.json，不硬编码
4. **UTF-8 无 BOM**：所有产出文件；LF 或 CRLF 行尾均可
   （校验器拒绝的是 BOM，不是行尾）
5. **兼容 Obsidian**：wikilink 用 `[[Page Name]]` 格式，每页带 YAML frontmatter
6. **更新 index + log**：每个创建或修改页面的操作必须同时更新这两个文件
7. **页面质量门槛**：最少 2 条出链 wikilink、最多 200 行、frontmatter 合规
8. **标签纪律**：只用 SCHEMA.md 定义的标签；新标签先入 schema
9. **不建投机页面**：只建满足建页门槛的页面（2+ 素材，或单一素材的核心）
10. **空 wiki 优雅处理**：wiki 未初始化时，先创建 SCHEMA.md、index.md、log.md
