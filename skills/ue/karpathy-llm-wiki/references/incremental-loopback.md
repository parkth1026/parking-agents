# 增量回流：持续归档源（跨技能契约）

把持续归档源里还没编进 wiki 的新消息，编进 `{wikiDir}/sources/`。归档由别的技能维护。本技能只做 wiki 侧：读交接文件、出计划、编页面、盖水位、验收。

脚本在 `scripts/incremental/`：四个入口 `plan.mjs`、`lock.mjs`、`mark.mjs`、`verify.mjs`，共用的页面定位规则在 `pages.mjs`。下文命令里的 `scripts/` 相对本技能目录（SKILL.md 所在目录）。

页面怎么写，按 SKILL.md「页面格式」和目标 wiki 的 `SCHEMA.md`。本文件定七件事：输入与输出、交接文件、部署参数、水位、流程、续页、验收契约。

## 输入与输出

| 项 | 内容 |
| --- | --- |
| 输入 | 交接文件（`archive-handoff/2`），由归档技能在同步收尾时写出。目标 wiki：`--wiki <wikiDir>`。各页上一轮留下的水位 |
| 输出 | `sources/<单元>.md`：已有页追加增量，无页单元新建页。页满时开续页 `sources/<单元>（续 N）.md`。页尾水位标记。`log.md` 一行。台账记裁定不建页的单元 |
| 验收 | `verify.mjs` 输出 `verify PASS`。不通过时逐条列出 `FAIL` |
| 不写 | 归档目录。本技能不写归档，也不读归档的消息库。归档只经交接文件声明的两条只读命令访问 |

## 交接文件（archive-handoff/2）

交接文件是生产者与本技能之间唯一的接口。它是寻址表和触发信号，不是待编清单。待编多少，由本技能从页面水位算。

```json
{
  "schema": "archive-handoff/2",
  "source": "sync-im-archive",
  "cycle": "2026-12-06",
  "generated_at": "2026-12-06T23:01:00.000Z",
  "archive_dir": "agent/evidence/im-archive",
  "export_command": ["python", "-X", "utf8", "<引擎路径>", "--archive-dir", "{archive_dir}", "--export-delta", "{slug}", "{from}", "{to}", "{out}"],
  "stats_command": ["python", "-X", "utf8", "<引擎路径>", "--archive-dir", "{archive_dir}", "--delta-stats", "{spec}"],
  "sessions": [
    { "slug": "<单元名>", "name": "<显示名>", "kind": "group", "peer_type": "human", "retired": false,
      "total": 2078, "last_time": "2026-12-06 18:40",
      "render_file": "agent/evidence/im-archive/<单元名>/聊天记录-full.md",
      "changed": { "new_messages": 4, "new_assets": 0, "error": null } }
  ],
  "changed": ["<单元名>"], "failed": [], "newly_registered": [], "retired": []
}
```

| 字段 | 本技能怎么用 |
| --- | --- |
| `sessions` | 全部在册单元。`slug` 是页面文件名。`total` 是消息库条数，没有消息库记 `null`。`peer_type: "bot"` 的默认不编。`retired: true` 的跳过 |
| `changed` | 这一轮有新增的单元。只用来对照提醒：报了新增，页面水位却在末尾，就提醒核对页头计数 |
| `render_file` | 整个单元的渲染文件。验收门按它核引句 |
| `stats_command` | 只读。输入一个 spec 文件（JSON 数组，每项 `{slug, from, to}`）。输出 JSON 数组到 stdout。每项带 `slug`、`from`、`to`、`delta`、`delta_chars`、`app_chars`、`human_msgs`、`user_runs`、`first_time`、`last_time`。单项出错时该项带 `error` |
| `export_command` | 只读。把第 `[from, to)` 条按渲染文件的同一套格式写到 `{out}`。序号 0 基，左闭右开。`to` 超出库存时截断到末尾 |
| `{占位符}` | `{archive_dir}` 取交接文件的 `archive_dir`。`{slug}`、`{from}`、`{to}`、`{out}`、`{spec}` 由 `plan.mjs` 填 |

约定五条：

1. 命令数组的第 0 项是可执行程序。占位符只出现在参数里。
2. 本技能只替换占位符，原样执行命令。生产者保证两条命令原样可执行，包括解释器参数的位置。
3. 相对路径以生成交接文件时的工作目录为基准。归档技能从仓库根运行，本技能也从仓库根运行。
4. 消息库的格式只归生产者。本技能不读消息库文件。
5. 生产者换了，只要交接文件符合这个形状，本技能不用改。

生产者怎么写交接文件，见生产者自己的规则文件。`sync-im-archive` 的是 `references/rules.md`「交接」一节。

## 部署参数：目标 wiki 的 SCHEMA.md

每个 wiki 的锁、台账、目录页各不相同。这些写在目标 wiki 的 `SCHEMA.md` 里，是单一事实源：

```markdown
## Incremental Loopback

- lock: ../.wiki-work/compile.lock (90 minutes)
- source: sync-im-archive | ledger: im-archive-no-page.json | moc: mocs/素材总目.md
- verify_raw: agent/research, .wiki-work/staleness-stubs
```

| 键 | 含义 | 不写时 |
| --- | --- | --- |
| `lock` | 编译锁文件，相对 wiki 根目录。括号里的分钟数是锁的有效期 | `../.wiki-work/compile.lock`，90 分钟 |
| `source` | 交接文件的 `source`。只有对得上的那一行，`ledger` 与 `moc` 才生效 | — |
| `ledger` | 不建页单元的台账，相对 wiki 根目录 | `<source>-no-page.json` |
| `moc` | 新页登记的目录页，相对 wiki 根目录 | 不登记目录页，只登记 `index.md` |
| `verify_raw` | 验收门传给 `validate-wiki.mjs` 的证据目录。逗号分隔。相对 wiki 的上级目录 | 不传。验收命令里留 `--raw` 给人填 |

`validate-wiki.mjs` 一次只收一个 `--raw`。`verify_raw` 里有几个目录，验收门就跑几次校验。几次全过才算过。

这一节里只认列表行。其他说明文字不参与解析。`## Incremental Loopback` 节里不要写 `[[链接]]`。

## 水位

「已编到第几条」叫水位。序号同生产者的消息库，从 0 起。

- 有页面的单元：页尾机器标记 `<!-- archive-watermark:<slug> messages=N -->` 优先。
- 一个单元的页面可能是会话首页，也可能是它的续页（见「续页」）。水位、追加、盖章都落在页序最大的那一页，下文叫当前页。
- 没有标记的旧页：取页面计数里不超过消息库条数的最大值。只认两种计数。一种是页头块（第一个 `## ` 之前）里带锚词的「N 条」。锚词是全窗、共、全量、单日、合计、总计、逗号。另一种是全文的「→ N 条」。页头里的交叉引用（「[[某群]] 发言分布某某 16 条」）没有锚词，不算。
- 读不出计数，或计数大于消息库条数：单元进 `needs_attention`。不猜水位，不编，写进汇报。
- 没有页面的单元：水位取台账里记的「已核到第几条」。没有记录就从第 0 条起。
- 盖章是提交点。没盖章的单元，下一轮按原水位重新给出增量。消息不会丢。

## plan.mjs：出计划

```bash
node scripts/incremental/plan.mjs --handoff <交接文件> --wiki <wikiDir> [--units a,b] [--include-bots] [--max-units N] [--max-messages N] [--max-chars N] [--max-unit-chars N] [--no-export] [--lock <锁文件>]
```

每次看交接文件里的全部单元。上一轮顺延或漏编的单元不会丢。

| 输出 | 内容 |
| --- | --- |
| `plan.json` | `units` 是本轮要编的单元，按顺序。另有 `deferred`（预算顺延）、`large`（单单元超过 10 万字，须单独一轮）、`bots`（默认不编的 bot 单聊）、`needs_attention`、`warnings`、`continuations`（本轮开的续页，`mark.mjs --continue` 追加） |
| `delta/NN-<slug>.md` | 增量文件。该单元第 `[已编, 库存)` 条消息 |
| `before/<slug>.md` | 当前页的改前快照。验收门用「改后减改前」取本轮新增行 |

默认输出到 `<wikiDir>` 上级目录的 `.wiki-work/incremental/<日期-时分>/`。

`units` 里每个单元带的提示：

| 字段 | 含义 |
| --- | --- |
| `status` | `increment` 是已有页。`new-page` 是无页首编 |
| `compiled`、`total`、`delta` | 已编到第几条、库存几条、这一轮编几条 |
| `delta_file` | 增量文件的路径 |
| `page`、`page_name`、`continuation` | 当前页。`continuation` 是 0 表示会话首页，N 表示第 N 页续页。增量写进这一页 |
| `near_limit` | 页已到 180 行、还没满。先删标题后的空行；放不下就开续页 |
| `full` | 当前页在出计划时已满 200 行。本轮必须开续页：不往旧页里加内容，也不删旧页的空行腾位置 |
| `low_info` | 增量不到 40 字 |
| `machine_only` | 没有真人消息 |
| `notice_group` | 通知群。增量文件只导出真人的那几段 |
| `no_page_before` | 此前裁定不建页的理由 |

取舍规则：

1. 先到先编。按第一条未编消息的时间排序。第一个单元必取。其余受预算约束：默认不超过 20 个单元、1500 条消息、6 万字。超出的进 `deferred`，下一轮自动接上。
2. bot 单聊默认不编，列在 `bots`。
3. 通知群：没有页面，真人消息不超过 30 条，八成以上的字数是机器发的。
4. `warnings`：交接文件报了新增，页面水位却在末尾，之后页面也没动过。这提醒页头计数可能虚高，要人工核对。
5. 退出码 3 表示编译锁被占。本轮不出计划。

交接文件写出之后，归档又同步了一轮：这一轮仍按交接文件的条数编。多出来的消息下一份交接文件会报，下一轮从水位处接上。

## 流程

1. 出计划。`units` 为空就结束，零写入。
2. 取锁：`node scripts/incremental/lock.mjs acquire --out <计划目录>`。退出码 3 就停止并汇报。
3. 按 `units` 的顺序逐个单元编译。`plan.mjs` 已在屏幕上列出每个单元和它的增量文件，不必读 `plan.json`。读 `delta_file`，按下文「页面约定」改页或建页。几个单元的页面编辑互不依赖，可以一起发。
4. 盖章：`node scripts/incremental/mark.mjs --plan <plan.json> --slug <slug>`。
   - 几个单元编完了可以一起盖：`--slug <a>,<b>`。其中一页超行数时，其余页照常盖，命令退出 1。
   - 新页加 `--moc "<一句话描述>"`。盖章的同时登记到 `moc` 声明的目录页和 `index.md`。描述照目录页既有条目的后半句写。
   - 裁定不建页加 `--no-page --reason "<原因>"`。
   - 当前页已满 200 行（`full`）：先 `--continue` 开续页，增量全部写进续页，哪怕只有一行页头增量注。旧页不删空行、不加内容。
   - 当前页接近上限（`near_limit`），删空行后仍放不下：也这样开续页。见「续页」。
   - 盖章前脚本会拿当前页与改前快照（`before/<slug>.md`）核对：改写或删除旧行、往已满的页里加内容，都拒绝盖章。按提示用改前快照恢复旧页，把增量重新写成追加的行。
   - 这一轮编不了加 `--defer --reason "<原因>"`。验收门放行这一单元，下一轮计划照常给出。
5. `log.md` 追加一行。行里要有 `incremental-loopback`、计划目录名、每个单元的去向（追加了哪页、新建、不建页及理由、顺延及理由）。开过续页的单列一句：哪个会话、开到第几页、从第几条起。批号接 `log.md` 末条自增。行里的页面名用 `[[页名]]`，都是已存在的页。log 行和汇报里的汇总数字照抄 `plan.mjs` 的屏幕输出，不要自己数。
6. 验收并放锁。`plan.mjs` 屏幕末尾给出了这两条命令，照着执行：

   ```bash
   node scripts/incremental/verify.mjs --plan <plan.json> [--raw <证据目录>] && node scripts/incremental/lock.mjs release --out <计划目录>
   ```

   看到 `verify PASS` 才算完成。有 `FAIL` 先修再验收。修不好也要先放锁（单跑放锁那条命令），再报告。

## 页面约定

已有页追加增量，只做三处改动，不动其他行：

1. 页头引用块末尾加一行，紧接上一条引用行：
   `> **<日期> 增量轮**：<已编> → **<库存> 条**（+<n>，<起> — <止>：<构成>；最值得记的一件事）。`
2. 正文有业务信息才加。有对应主题小节就追加带日期的条目。没有就在 `## Related` 之前加 `## <日期> 增量（+<n>）`。
3. 盖章（`mark.mjs`）负责页尾标记与 `updated`，不用手改。

无页单元首编，新建 `sources/<slug>.md`：

```markdown
---
title: <slug>
created: <日期>
updated: <日期>
type: source
tags: [internal-evidence, <1—3 个领域标签>]
sources: []
---

# <slug>

> **内部证据，非对外调研事实**。编译自 `<归档目录>/<slug>/`（`<source>` 持续归档单元，末次同步 <时间>）。
> <这个单元是什么：群或私聊、全窗 N 条与时间范围、构成、发言分布>。
> 下文日期省略年份。「」内是逐字原文。

## Key Facts

- 带日期的事实，一条一句。

## Evidence Notes

- 来源：`<渲染文件名>` 第 <a>—<b> 条；图 <n> 张。

## Related

- [[<相关页>]] — <关系>
- [[<相关页>]] — <关系>
```

`sources: []` 表示没有 raw 素材页可指。标签词表在目标 wiki `SCHEMA.md` 的「Tag Taxonomy」。

内容规则：

- 只编增量文件里的消息。矛盾双记录，带日期。
- 更新既有页只追加。不改写旧行，不合并要点，不删旧行。允许的改动只有三种：追加新行；删标题后、摘要行后的空行；换页尾标记与 `updated`。盖章与验收门会对照改前快照核对。
- 「」只用于增量文件或本单元渲染文件里逐字存在的原文。转述不加引号。图片里读到的文字写成陈述并标「图」，不用「」。
- 不引用别的单元的原话。要提别的单元，写 `[[页名]]` 加转述。
- 机器人与系统消息没有业务信息就不进正文。
- 没有业务信息的增量：已有页只加页头增量注一行。无页单元用 `--no-page`。无页单元的首批消息不到 40 字（计划里标 `low_info`），或只有寒暄、通知、单句提醒，也记不建页，理由写明。等它有了业务内容再建页。
- 当前页 180—199 行（`near_limit`）：先删标题后、摘要行后的空行再追加，含标记行在内不超过 200 行。
- 当前页已满 200 行（`full`），或删空行后仍放不下：开续页，见下一节。

## 续页

会话页的历史一直长，200 行装不下。规则是「续页接新」：页满后，新消息写进新的一页；旧页不再改动。

- 命名 `<slug>（续 N）`，N 从 1 起。中文括号，数字前一个空格。`p2p-彭博（续 1）`、`p2p-彭博（续 2）`。
- 开续页用 `node scripts/incremental/mark.mjs --plan <plan.json> --slug <slug> --continue`。一个单元一次只能开一页，同一轮不能重复开。
- 脚本做四件事。新建续页：沿用旧页的标签，水位等于旧页的水位，Related 回链前一页，再带一条旧页的相关页（旧页的相关页都太长时只取链接目标）。旧页页头引用块的最后一行并进一句指针「本页已满：后续内容见续页」，不新增行，其余一字不动。续页登记到目录页（排在旧页那一行之后）和 `index.md`；目录页那一行的描述由脚本写，写明是哪一页的续页、页序是多少，不照抄旧页的描述。把这页续页记进 `plan.json` 的 `continuations`。
- 开完续页，把增量写进续页，再 `mark.mjs --slug <slug>` 盖章。盖章、水位、下一轮的追加都落在当前页，也就是页序最大的那一页。续页也满了，再开下一页。
- 指向旧页的链接不用改。旧页页头有指针，读者点一次就到最新。本轮新写的链接指向当前页。
- 旧的满页不提前统一拆。哪个会话来了新消息、当前页已满或删空行后仍放不下，就给哪个开续页。
- 什么时候必须开：出计划时当前页已满 200 行（`full`）的单元一律开。新消息哪怕只够写一行，也写进续页；旧页不删空行腾位置。
- 开续页前旧页不能动过。脚本会拿旧页与改前快照比，不一样就拒绝，并提示用快照覆盖当前页。已经写进旧页的增量改写进续页。所以先判断再动手：页已满或余量明显不够，先开续页。
- 开完续页，旧页的指纹记进 `plan.json`。验收门据此查旧页之后没再动。
- 开续页不用通读旧页。指针、回链、登记都由脚本做。

## 读多少

每读一份文档，后面每一轮对话都会再带一遍。所以只读用得上的：

- 规则只读本文件。生产者技能的规则不用读。交接文件已经写明怎么取数。
- 会话页的写法已在「页面约定」定式，不必读 `references/page-templates.md`。要另建概念页或实体页时才读它。
- 标签只查目标 wiki `SCHEMA.md` 的「Tag Taxonomy」。素材类型用 `internal-evidence`，领域主题取 1—3 个。
- 改已有页不通读全文。读页头引用块和文末各约 30 行，找到追加点。要找对应主题小节，用 grep 列出标题行。
- 写什么只依据增量文件。引句从增量文件里原样抄。
- `machine_only` 的单元不用读增量文件，直接盖章或记不建页。
- 验收门通过后不再人工抽查引句、链接和水位。验收门已逐项核过。

## verify.mjs 查什么

验收门只读。逐项核对，全部通过才输出 `verify PASS`：

- 计划里的每个单元都有去向。有页面：当前页的页尾标记等于库存条数，不超过 200 行，`updated` 不早于计划日期，frontmatter 有 `type`。新页：已登记到 `moc` 声明的目录页与 `index.md`。无页：台账记录已核到库存条数。顺延：记了原因。
- 没开续页的已有页只追加：改前快照里的行都还在；出计划时已满 200 行的页没有再加内容。
- 本轮开过续页的单元：前一页页头有指向续页的指针，前一页不超过 200 行，续页已登记到目录页与 `index.md`，前一页与开续页时记下的指纹一致（之后没再动）。
- 引句逐字。本轮新增行里的「」必须逐字出自本单元的渲染文件。比较时去空白与 markdown 强调符，全角转半角。短于 4 字的不核。改前页面里已有的引句算过。
- `log.md` 有含 `incremental-loopback` 的本轮记录。
- `validate-wiki.mjs`：每个证据目录各跑一次，每次 Total 10.00 / 10，Status PASS。

台账记裁定不建页的单元：`{ "<slug>": { "messages": <已核到第几条>, "date": "<日期>", "reason": "<原因>" } }`。这个单元再来新消息，计划会从没核过的那条起重新给出。

## 开发与验证

改过 `scripts/incremental/` 之后按顺序跑：

1. `node check.mjs`（在技能根）：语法、两套回归、技能结构校验，一条命令。续页相关的是 `run-tests-incremental.mjs` 的场景 13、14。
2. `node rehearse-continuation.mjs --repo <仓库根> --source <生产者名> --out <报告文件> --raw <证据目录>`。它在目标 wiki 的副本上，给每个当前页不少于 180 行的会话模拟来 1 条新消息，逐个走「出计划 → 开续页 → 写增量 → 盖章 → 记 log → 验收 → 再出计划」。只写副本，真实 wiki 不动。报告逐页列出旧页改动的行号（只应有指针和 `updated`）与验收结果。目标 SCHEMA 给验收配了几个 raw 目录，就传几个 `--raw`。
3. 改规则时注意一类不稳定的写法：要 agent 自己判断数量的分支（够不够、放得下放不下）。把它改成脚本算好的字段。出计划时标 `full`、`near_limit`，规则只引用字段；越界由 `mark.mjs`、`verify.mjs` 拒绝。只写「放不下就开续页」，同一个页面两次运行会得出不同结论（2026-12-07 沙箱评测实测）。改过这类规则，同一场景再跑一次。
