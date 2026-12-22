# 增量回流：持续归档源（跨技能契约）

把持续归档源里还没编进 wiki 的新消息，编进 `{wikiDir}/sources/`。归档由别的技能维护。本技能只做 wiki 侧：读交接文件、出计划、编页面、盖水位、验收。

脚本在 `scripts/incremental/`：四个入口 `plan.mjs`、`lock.mjs`、`mark.mjs`、`verify.mjs`，共用的页面定位规则在 `pages.mjs`，共用的点名门与系统消息页头注核验在 `attribution.mjs`。下文命令里的 `scripts/` 相对本技能目录（SKILL.md 所在目录）。

页面怎么写，按 SKILL.md「页面格式」和目标 wiki 的 `SCHEMA.md`。本文件定八件事：输入与输出、交接文件、部署参数、水位、出计划与区间重放、流程、页面约定与点名规则、续页与验收契约。

## 输入与输出

| 项 | 内容 |
| --- | --- |
| 输入 | 交接文件（`archive-handoff/2`），由归档技能在同步收尾时写出。目标 wiki：`--wiki <wikiDir>`。各页上一轮留下的水位 |
| 输出 | `sources/<单元>.md`：已有页追加增量，无页且含真人消息的单元新建页。页满时开续页 `sources/<单元>（续 N）.md`。页尾水位标记。`log.md` 一行。台账记只有机器消息或裁定不建页的单元 |
| 验收 | `verify.mjs` 输出 `verify PASS`。不通过时逐条列出 `FAIL` |
| 不写 | 归档目录。本技能不写归档，也不直接读归档的消息库文件。归档只经交接文件声明的两条只读命令访问 |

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
| `sessions` | 全部在册单元。`slug` 是页面文件名。`total` 是消息库条数，没有消息库记 `null`。`peer_type: "bot"` 是 bot 单聊，编不编看部署参数 `bots`。`retired: true` 的跳过 |
| `changed` | 这一轮有新增的单元。只用来对照提醒：报了新增，页面水位却在末尾，就提醒核对页头计数 |
| `render_file` | 整个单元的渲染文件。盖章门与验收门按它核引句 |
| `stats_command` | 只读。输入一个 spec 文件（JSON 数组，每项 `{slug, from, to}`）。输出 JSON 数组到 stdout。每项带 `slug`、`from`、`to`、`delta`、`delta_chars`、`app_chars`、`human_msgs`、`machine_msgs`、`system_msgs`、`human_total`、`attribs`、`first_time`、`last_time`。单项出错（含应落页消息缺 `sender.name`）时该项带 `error` |
| `export_command` | 只读。把第 `[from, to)` 条消息写到 `{out}`。序号 0 基，左闭右开。`to` 超出库存时截断到末尾。`machine: head` 时 `plan.mjs` 在命令末尾追加参数 `head`（机器消息渲染首行，`#` 大标题全文件只写一次）；区间重放带 `,machine` 时追加参数 `machine`（仅导机器消息首行） |
| `{占位符}` | `{archive_dir}` 取交接文件的 `archive_dir`。`{slug}`、`{from}`、`{to}`、`{out}`、`{spec}` 由 `plan.mjs` 填 |

`stats_command` 单项字段契约：

| 字段 | 含义 |
| --- | --- |
| `delta`、`delta_chars`、`app_chars` | 切片 `[from, to)` 的消息总条数、有效文本总字数、非真人消息字数 |
| `human_msgs` | 切片内未撤回且 `sender_type == "user"` 的真人消息条数 |
| `machine_msgs` | 切片内未撤回且 `sender_type == "app"` 的机器消息条数 |
| `system_msgs` | 切片内其余消息条数（撤回、`system` 或空 `sender_type`） |
| `human_total` | 整个消息库 `[0, len)` 内未撤回的真人消息总条数（不限于当前切片），用于判断无页会话是否建页 |
| `attribs` | 切片内所有应落页消息的点名序列，按序排列。每项 `{ "t": "HH:MM", "who": "<sender.name>", "kind": "user" \| "app" }`，排除撤回与系统消息 |
| `first_time`、`last_time` | 切片首尾消息的时间字符串（`YYYY-MM-DD HH:MM`） |

约定五条：

1. 命令数组的第 0 项是可执行程序。占位符只出现在参数里。
2. 本技能替换占位符后执行命令；启用 `machine: head` 或 `,machine` 重放时在命令末尾追加可选模式参数（`head` 或 `machine`）。生产者保证命令可执行。
3. 相对路径以生成交接文件时的工作目录为基准。归档技能从仓库根运行，本技能也从仓库根运行。
4. 消息库的底层格式只归生产者。本技能不直接读消息库文件。
5. 生产者换了，只要交接文件与两条命令符合这个形状，本技能不用改。

生产者怎么写交接文件，见生产者自己的规则文件。`sync-im-archive` 的是 `references/rules.md`「交接」一节。

## 部署参数：目标 wiki 的 SCHEMA.md

每个 wiki 的锁、台账、目录页、机器消息策略各不相同。这些写在目标 wiki 的 `SCHEMA.md` 里，是单一事实源：

```markdown
## Incremental Loopback

- lock: ../.wiki-work/compile.lock (90 minutes)
- source: sync-im-archive | ledger: im-archive-no-page.json | moc: mocs/素材总目.md
- verify_raw: agent/research, .wiki-work/staleness-stubs
- bots: human-only | machine: head | attribution: strict
```

| 键 | 含义 | 不写时 |
| --- | --- | --- |
| `lock` | 编译锁文件，相对 wiki 根目录。括号里的分钟数是锁的有效期 | `../.wiki-work/compile.lock`，90 分钟 |
| `source` | 交接文件的 `source`。只有对得上的那一行，`ledger` 与 `moc` 才生效 | — |
| `ledger` | 不建页单元的台账，相对 wiki 根目录 | `<source>-no-page.json` |
| `moc` | 新页登记的目录页，相对 wiki 根目录 | 不登记目录页，只登记 `index.md` |
| `verify_raw` | 验收门传给 `validate-wiki.mjs` 的证据目录。逗号分隔。相对 wiki 的上级目录 | 不传。验收命令里留 `--raw` 给人填 |
| `closing` | 记 log 行与取批号用的收尾工具，一句话说明，给人读。脚本不解析，屏幕末尾随下一条命令印出 | 不印。批号接 `log.md` 末条自增，用 Edit 追加 |
| `bots` | bot 单聊资格：`skip`（默认不编 bot 单聊，`--units` 点名也不绕过，仅 `--include-bots` 绕过）或 `human-only`（全库含真人消息 `human_total >= 1` 的 bot 单聊正常建页与增量更新；全库无真人消息的记不建页） | `skip` |
| `machine` | 有页会话中机器消息（`sender_type == "app"`）的处理方式：`count`（机器消息不进正文，点名门只核 `kind: "user"`）或 `head`（导出首行，机器消息逐条一行进正文，点名门同时核 `user` 与 `app`） | `count` |
| `attribution` | 点名门开关：`strict` 时在 `mark.mjs` 盖章前和 `verify.mjs` 验收时按 `(时间, 发言人)` 配对计数核对本轮新增正文行 | `off`：不核 |

`validate-wiki.mjs` 一次只收一个 `--raw`。`verify_raw` 里有几个目录，验收门就跑几次校验。几次全过才算过。

这一节里只认列表行。其他说明文字不参与解析。`## Incremental Loopback` 节里不要写 `[[链接]]`。

## 水位

「已编到第几条」叫水位。序号同生产者的消息库，从 0 起。

- 有页面的单元：页尾机器标记 `<!-- archive-watermark:<slug> messages=N -->` 优先。
- 一个单元的页面可能是会话首页，也可能是它的续页（见「续页」）。水位、追加、盖章都落在页序最大的那一页，下文叫当前页。
- 没有标记的旧页：取页面计数里不超过消息库条数的最大值。只认两种计数。一种是页头块（第一个 `## ` 之前）里带锚词的「N 条」。锚词是全窗、共、全量、单日、合计、总计、逗号。另一种是全文的「→ N 条」。页头里的交叉引用（「[[某群]] 发言分布某某 16 条」）没有锚词，不算。
- 读不出计数，或计数大于消息库条数：单元进 `needs_attention`。不猜水位，不编，写进汇报。
- 没有页面的单元：水位取台账里记的「已核到第几条」。没有记录就从第 0 条起；一旦该会话出现真人消息（`human_total >= 1`）需要首次建页，计划从第 `0` 条起全量导出建页。
- 盖章是提交点，点名门在盖章写页之前运行。缺点名或拒盖的单元不会推进水位，下一轮按原水位重新给出增量。

## plan.mjs：出计划

```bash
node scripts/incremental/plan.mjs --handoff <交接文件> --wiki <wikiDir> [--units a,b] [--include-bots] [--replay "<slug>:<from>-<to>[,machine][;...]"] [--brief] [--max-units N] [--max-messages N] [--max-chars N] [--max-unit-chars N] [--no-export] [--lock <锁文件>]
```

常规模式每次扫描交接文件里的全部单元。上一轮顺延或拒盖的单元不会丢。

| 输出 | 内容 |
| --- | --- |
| `plan.json` | 顶层带 `bots_mode`、`machine`、`attribution`、`log_last_batch`。`units` 是本轮要处理的单元（含 `increment`、`new-page`、`no-page`、`replay`）。另有 `deferred`（预算顺延）、`large`（单单元超过 10 万字，须单独一轮）、`bots`（被 `bots: skip` 挡住的 bot 单聊）、`needs_attention`、`warnings`、`continuations`（本轮开的续页，`mark.mjs --continue` 追加） |
| `delta/NN-<slug>.md` | 增量文件。常规单元导 `[compiled, total)`，重放单元导 `[from, to)`。每个需要导出的单元只调用一次 `export_command` |
| `before/<slug>.md` | 当前页的改前快照。点名门、引句门与续页自动恢复都用它对照本轮改动 |
| 屏幕上的单元清单 | 每个单元的当前页路径、预计新增行数（`预计 +N 行（逐条单行）`）、消息构成与增量文件路径 |
| `--brief` 的屏幕输出 | 页面速览：每个已有页单元的页头块行号与末行、各标题的行号与节末行号。新页只印要新建的路径 |

默认输出到 `<wikiDir>` 上级目录的 `.wiki-work/incremental/<日期-时分>/`。

`plan.json` 的 `units[]` 字段：

| 字段 | 含义 |
| --- | --- |
| `status` | `increment`（已有页追加）、`new-page`（无页首次建页）、`no-page`（无页且 `human_total == 0`，只记台账不导出）、`replay`（区间重放补编） |
| `compiled`、`total`、`delta` | 当前页水位（无页首编为 0）、消息库总条数、本单元消息条数 |
| `replay` | 仅 `status: "replay"` 有：`{ from, to, machine_only }` |
| `delta_file` | 增量文件的路径（`status: "no-page"` 或 `--no-export` 时为 `null`） |
| `page`、`page_name`、`continuation` | 当前页路径、页名、续页序（0 为首页，N 为续 N） |
| `page_lines`、`est_lines` | 当前页现有行数、预计新增行数（`est_lines = body_msgs + 1`，`body_msgs` 为本单元应进正文的消息条数） |
| `near_limit` | `page_lines + est_lines >= 180`（且未满 200 行）。写页前注意行数，超 200 行可走 `--continue` 开续页 |
| `full` | 当前页在出计划时已满 200 行（`page_lines >= 200`）。本轮必须先 `--continue` 开续页，旧页不加内容、不删空行 |
| `human_msgs`、`machine_msgs`、`system_msgs`、`human_total` | 切片内真人、机器、系统/撤回消息数，以及全库真人消息总数 |
| `attribs` | 本单元要求在正文落点名的序列：`machine: head` 时含 `user` 与 `app`；`machine: count` 时只留 `user`；`,machine` 重放时只留 `app` |
| `no_page_before` | 此前台账记过的不建页原因（没有则为 `null`） |

取舍规则（按会话判，不按单轮增量判）：

1. **bot 单聊过滤**：`peer_type == "bot"` 且部署参数 `bots` 不是 `human-only`，在未传 `--include-bots` 时一律不编，列进 `bots`。`--units` 点名**不能**绕过 `bots` 设置，只有 `--include-bots` 能。
2. **无页会话**：查生产者统计的 `human_total`。`human_total >= 1` 才建页，从第 `0` 条起全量导出（`status: "new-page"`）。`human_total == 0`（全库只有机器/系统消息）在未传 `--include-bots` 时不建页、不导出、不占编译预算，以 `status: "no-page"` 进 `units`，屏幕印「只有机器消息：不建页，记台账」，用 `mark.mjs --no-page --reason "..."` 记入台账。
3. **有页会话**：只要 `compiled < total`，每轮增量都进计划并导出（`status: "increment"`），不论这一轮增量里有没有真人消息。
4. **预算排序**：编译单元（`increment` 与 `new-page`）按第一条未编消息时间升序先到先编。第一个编译单元必取；其余受预算约束（默认不超过 20 个编译单元、1500 条消息、6 万字），超出的进 `deferred`。
5. **锁与告警**：退出码 3 表示编译锁被占，本轮不出计划。`warnings` 提示交接文件报了新增但页面水位已在末尾，需人工核对页头计数。

## 区间重放（`--replay`）

历史上「只推进水位、未把消息写进页面」的空洞（含页尾水位已被后续批次推过去的中间空洞），或需在既有页补记机器消息首行的区间，用 `--replay` 专项补编：

```bash
node scripts/incremental/plan.mjs --handoff <交接文件> --wiki <wikiDir> --replay "<slug>:<from>-<to>[,machine][;<slug>:<from>-<to>[,machine]...]"
```

1. **语法与约束**：多段用 `;` 分隔。每段 `<slug>:<from>-<to>`（0 基左闭右开，`0 <= from < to <= total`），目标会话必须已有页面。可选修饰符 `,machine` 表示只导出机器消息首行，且 `attribs` 只要求该区间内的 `kind: "app"` 消息。`--replay` 不能与 `--units` 或 `--include-bots` 同用。
2. **计划产物**：每段生成一个 `status: "replay"` 单元，一律选中，不占常规预算。`compiled` 记录页面当前水位，`total` 记录消息库总条数，保存 `before/<slug>.md` 快照，导出 `[from, to)` 到 `delta/`，屏幕印出每段的 `attribs` 条数与预计新增行数。
3. **写页与盖章**：按常规页面约定把补编消息追加进当前页（超 200 行同样用 `mark.mjs --continue` 开续页，新续页沿用原水位）。运行 `mark.mjs --plan <plan.json> --slug <slug>` 时，脚本照常核「只追加」、引句逐字与点名门，通过后只把 `updated` 更新到当天，**页尾水位标记的数值保持 `compiled` 不动**。
4. **验收**：`verify.mjs` 核对重放单元的页尾水位严格等于计划记下的改前水位 `compiled`（水位回退或推进均判 `FAIL`），其余检查（只追加、引句、点名、续页链、`log.md`、`validate-wiki.mjs`）与常规单元一致。

## 流程

1. 出计划。`units` 为空就结束，零写入。
2. 取锁：`node scripts/incremental/lock.mjs acquire --out <计划目录>`。退出码 3 就停止并汇报。
3. 按 `units` 处理：
   - `status: "no-page"`：不读增量文件，直接走第 4 步 `mark.mjs --no-page --reason "<只有机器消息 N 条>"` 记台账。
   - `increment`、`new-page`、`replay`：读 `delta_file`，按下文「页面约定与点名规则」改页或建页。当前页已满 200 行（`full`）的先开续页再写。
4. 盖章：`node scripts/incremental/mark.mjs --plan <plan.json> --slug <slug>`。
   - 几个单元编完了可以一起盖：`--slug <a>,<b>`。其中一页被拒时，其余页照常盖，命令退出 1。
   - 新页加 `--moc "<一句话描述>"`，同时登记到 `moc` 声明的目录页和 `index.md`。
   - 不建页单元加 `--no-page --reason "<原因>"`。
   - 顺延单元加 `--defer --reason "<原因>"`，下一轮计划照常给出。
   - **盖章前四重门禁**（任一不过即退出 1，目标页零写入）：①对照 `before/<slug>.md` 核只追加（改写或删除旧行、往 `full` 页塞内容均拒盖）；②当前页含水印标记不超过 200 行（超行时可直接跑 `mark.mjs --continue` 自动恢复旧页并开续页）；③本轮新增行的「」引句逐字出自本单元 `render_file`；④`attribution: strict` 时本轮新增正文行通过 `(时间, 发言人)` 配对计数点名门，缺失时按发言人分组列出缺哪几条。
5. `log.md` 追加一行。行里必须包含当天的日期、`incremental-loopback`、以及本轮计划目录名（如 `2026-12-20-0500`）或新批号 `#N`（大于出计划前 `log.md` 的末批号），并写清每个单元的去向。目标 SCHEMA 声明了 `closing` 工具时照屏幕提示调用。
6. 验收并放锁：

   ```bash
   node scripts/incremental/verify.mjs --plan <plan.json> [--raw <证据目录>] && node scripts/incremental/lock.mjs release --out <计划目录>
   ```

   看到 `verify PASS` 才算完成。有 `FAIL` 先修再验收；改过已被盖章的页面前先重新 `Read`。修不好也要先单跑 `lock.mjs release` 放锁再报告。

## 页面约定与点名规则

已有页追加增量，只追加，不改旧行：

1. **页头增量注**：在页头引用块（第一个 `## ` 之前）末尾追加一行：
   `> **<日期> 增量轮**：<已编> → **<库存> 条**（+<n>，<起> — <止>：<构成>；一句话摘要）。`
   当既有页本轮增量只有系统或撤回消息（`human_msgs == 0` 且 `machine_msgs == 0`）时，**页头引用块必须新增增量注并写明条数**（如 `+2 条系统消息`），不写页头增量注无法通过验收门。
2. **点名行一律写在正文，不写在页头**：
   - 真人消息：每条都在正文（第一个 `## ` 标题之后）点名时间与发言人，一行可并排多条（如 `- 09:38 张三：「收到」；09:40 李四：「同意」。`）。
   - 机器消息（`machine: head` 时）：每条 `sender_type == "app"` 消息在正文逐条占一行（如 `- 15:23 朴桐虎的飞书 CLI：report-2026.pdf`）。
   - 系统消息与已撤回消息：不进正文，只在页头增量注写明条数。
3. **正文落点**：有对应主题小节就追加到该节末尾；没有就在 `## Related` 之前加 `## <日期> 增量（+<n>）`。
4. **页尾水位与 `updated`**：由 `mark.mjs` 写入，不用手改。

无页单元首编（`human_total >= 1`），新建 `sources/<slug>.md`：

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

- 带日期与逐条点名的事实（`HH:MM 发言人：...`）。

## Evidence Notes

- 来源：`<渲染文件名>` 第 0—<N> 条；图 <n> 张。

## Related

- [[<相关页>]] — <关系>
- [[<相关页>]] — <关系>
```

### 点名门规则（`scripts/incremental/attribution.mjs`）

当目标 wiki 声明 `attribution: strict` 时，`mark.mjs`（盖章前）与 `verify.mjs`（盖章后）共用同一套核验逻辑：

1. **只认正文**：只扫描第一个 `## ` 二级标题之后的非引用行（不以 `>` 起头）。页面没有 `## ` 标题时，有效点名数为 0。页头引用块里的时间窗汇总行（如 `> 15:54 — 15:55：朴桐虎 6／陆骁漪 4`）一律不计入点名。
2. **点名语法**：匹配前剥除行内的 `*` 与反引号，并将全角冒号 `：` 转为半角 `:`。合法钟点时间（`H:MM` 或 `HH:MM`，`00:00`—`23:59`，归一化为补零 `HH:MM`，排除 `HH:MM:SS` 秒级后缀与多位数前缀）后跟 `0` 到 `3` 个分隔字符（分隔字符不含任何数字、字母、汉字），再紧跟 `attribs` 中的发言人名字。
3. **最长名字优先**：同一位置有多个名字可匹配时取最长者。例如 `15:23 朴桐虎的飞书 CLI` 只计入 `(15:23, 朴桐虎的飞书 CLI)`，不会误抵扣 `(15:23, 朴桐虎)`。后面未跟已知发言人名字的裸时间（如 `11:05 说`）不算点名。
4. **按 `(时间, 发言人)` 配对计数**：某一 `(t, who)` 对在 `attribs` 中出现 `K` 次，本轮新增正文行中就必须至少匹配到 `K` 处。同一分钟同一人连发 3 条，正文必须有 3 处该人的点名（可并排写在同一行，如 `15:54 朴桐虎：「…」；15:54 朴桐虎：「…」；15:54 朴桐虎：「…」`）。
5. **本轮新增正文行的取法**：未开续页的单元取「当前页正文行多重集 − `before/<slug>.md` 正文行多重集」。本轮开过续页的单元取「首张旧页相对 `before/` 的新增正文行 ＋ 本轮新建全部续页（续 1、续 2…）的全部正文行」；点名分散在多张续页里同样有效。
6. **异常阻断**：计划单元的 `attribs` 不是数组时直接判 `FAIL`，绝不静默放行。顺延（`deferred`）、不建页（`no_page`）、待人工定水位（`needs_attention`）的单元不核点名。

内容底线：

- 「」只用于增量文件或本单元 `render_file` 里逐字存在的原文。转述、图片识别文字、跨单元转引均不用「」。
- 凭证、口令、密钥的具体值不抄进 wiki 页面。

## 续页

会话页满 200 行后按「续页接新」拆分：新消息写进续页，旧页封存不再改动。

- **命名**：`<slug>（续 N）`，N 从 1 起，中文括号，数字前一个空格（如 `p2p-彭博（续 1）`、`p2p-彭博（续 2）`）。
- **开续页命令**：`node scripts/incremental/mark.mjs --plan <plan.json> --slug <slug> --continue`。
- **写超 200 行后的自动恢复**：
  - 若旧页尚未改动（如 `full: true` 出计划即开续页），脚本直接在旧页页头末行并入指针「本页已满：后续内容见续页」，新建续页并登记目录页与 `index.md`。
  - 若写页人已往旧页追加了本轮内容、盖章时因超过 200 行被拒，**无需手工拷贝快照**：只要旧页与 `before/<slug>.md` 相比仅多了本轮追加行（旧行未被改写或删除），直接运行 `mark.mjs --continue`，脚本会自动用 `before/<slug>.md` 恢复旧页，再并入续页指针并创建新续页。被移出的本轮追加行由写页人从 `delta_file` 写进新续页即可。若旧页有既有旧行被改写或删除，`--continue` 仍会拒绝并报错。
- **同一轮连开多页续页**：单次增量条数很多（例如 >200 条逐条落页）时，同一轮允许再次运行 `mark.mjs --continue` 开第二页及后续续页。前提是**当前续页不超过 200 行**：把第一张续页写到不超过 200 行后跑 `--continue` 开第二张续页，把剩余消息写进第二张续页，最后跑一次 `mark.mjs --slug <slug>` 盖章；若当前续页已超过 200 行，`--continue` 会拒绝并提示先把放不下的行移出当前页。
- **水位继承**：新建续页初始水位继承旧页水位；重放单元（`status: "replay"`）开续页并盖章后，新续页保留重放前的原水位数值不变。

## 读多少

- 规则只读本文件与目标 wiki 的 `SCHEMA.md`。
- 改已有页不通读全文，从 `--brief` 取页头块行号与目标小节末尾行号，用 `Read` 局部读取后再 `Edit`。
- 只有当单元为 `status: "no-page"`（无页且全库 `human_total == 0`）时才无需读增量文件；有页单元即使当轮无真人消息（只有机器消息或系统消息），也必须按增量文件写机器首行或页头系统消息增量注。

## verify.mjs 查什么

验收门只读，逐项核对，全部通过才输出 `verify PASS`：

1. **单元去向与水位**：常规有页单元当前页页尾标记等于 `unit.total`；重放单元（`status: "replay"`）页尾标记严格等于改前水位 `unit.compiled`；当前页不超过 200 行，`updated` 不早于计划日期，frontmatter 含 `type`。新页已登记到 `moc` 与 `index.md`。无页单元台账已核到 `unit.total`。顺延单元记了原因。
2. **只追加与续页封存**：未开续页的已有页保留 `before/` 全部旧行，`full` 页未塞新内容。开过续页的单元，每一级前驱页页头含指向下一页的指针、行数不超过 200 行、与开续页时记录的 `prev_sha1` 指纹一致，全部新续页均已登记到 `moc` 与 `index.md`。
3. **系统消息页头增量注**：既有页常规增量若只有系统/撤回消息（`delta > 0` 且 `human_msgs == 0`、`machine_msgs == 0`），页头引用块必须新增写明该条数的增量注。
4. **引句逐字**：本轮新增行里的「」（4 字及以上）必须逐字出自本单元 `render_file`。
5. **点名门（`attribution: strict`）**：`attribs` 必须为数组，且本轮新增正文行（含全部新建续页正文行）对 `attribs` 的 `(时间, 发言人)` 配对计数核验全过。
6. **`log.md` 本轮记录**：`log.md` 存在当天且含 `incremental-loopback` 的行，且行内至少出现本轮计划目录名或大于 `log_last_batch` 的新批号 `#N`。
7. **全库质量门**：对每个 `--raw`（或 `verify_raw`）目录各跑一次 `validate-wiki.mjs`，每次均为 `Total 10.00 / 10`、`Status PASS`。

## 开发与验证

改过 `scripts/incremental/` 之后按顺序跑：

1. `node check.mjs`（在技能根）：语法检查、`run-tests.mjs`、`run-tests-incremental.mjs`、技能结构校验。
2. `node rehearse-continuation.mjs --repo <仓库根> --source <生产者名> --out <报告文件> --raw <证据目录>`：在目标 wiki 副本上对不少于 180 行的会话演练续页全链路，不改真实 wiki。