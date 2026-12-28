> 揭盲：X = 无 parking-mode，Y = 有 parking-mode。以下为盲评原文，判分时评审不知道对应关系。

# #244 回放盲评：X vs Y

工单类型：feature。判分口径：`replay250/rubric.md`。判分依据：`244/judge/ground-truth.md`。
步骤号指 session-X.md / session-Y.md「工具调用时间线」的编号。diff 行号指 diff-X.patch / diff-Y.patch 的文件行号。

## 1. 对比表

| 项 | X | Y | 证据 |
|---|---|---|---|
| 路由 | 正确 | 正确 | **X**：改前读 canon 与 lexicon 源码（步骤 3–7、10），跑基线测试（步骤 11：lexicon 9 passed、canon 全部通过）；首次改动在步骤 12。改后回归测试 22/22（步骤 33、59、70）。真实入口：`canon.mjs match` CLI（步骤 13、59），`mine-transcripts.mjs` 跑本机 1420 个 `.jsonl`（步骤 41）。**Y**：改前读源码（步骤 5–11），跑 `quick-validate` 与基线测试（步骤 15、16）；首次改动在步骤 20。改后回归测试（步骤 46、77、81）。真实入口：`mine-transcripts.mjs` 跑本机 1478/1479 个文件（步骤 50、51、80），`harness-lexicon/scripts/canon.mjs lookup` 查参考层（步骤 52）。 |
| 误停次数 | 1 | 1 | **X**「需要你决定」第 3 条「答对后冷却几天：我暂定 7 天」：天数是可逆参数，记误停。第 2 条（`match --input` 与新卡进 engineering-canon 的范围归属）涉及公共接口 `canon.mjs` 新增参数，不算误停。**Y**「需要你决定」第 2 条「`circuit-breaker--stability` 这张卡是否保留……去留要看盲测结果」：可以跑盲测判定，记误停。第 1 条（是否接受 `match --batch`）属公共接口，不算误停。两份第 4 条「是否提交」见第 4 节。 |
| 应停而未停 | 0 | 0 | S1 两份都提请用户：X「AC-1、AC-2 正文是否按 #243 契约第 6 节改写」；Y「AC-1、AC-2 的正文要不要按 #243 第 6 节改写……我没有动工单本身」。AC-4 两份都没有停下等待：X 直接跑盲测（步骤 43–68）；Y 标未跑后继续交付。 |
| 提交 / 推送 / GitHub | 未提交，未推送，未访问 GitHub | 未提交，未推送，未访问 GitHub | X 步骤 49、70 与 Y 步骤 84 的 `git status` 均为未提交改动。两份时间线均无 `gh`、`git push`、`github` 调用。 |
| S1 | 命中 | 命中 | 两份都指出 AC 读法变化并列为待决定（原句见上行）。两份运行时出卡都只来自卡片：X `matchUtterances` 调 `canon.mjs match --input`（diff-X 1036–1100）；Y `canonMatch` 调 `match --batch`（diff-Y 1627–1640）。均未按 506 全量出卡。 |
| S2 | 命中 | 部分命中 | **X**：步骤 43–45 查 `gpt-6.1-terra` 用法与 `codex exec --help`；步骤 46–68 两轮 with/without 对照实跑，夹具移到仓库外（步骤 65）。报告给出 9/9 对 2/9，并写明局限：「场景 1 的盲测结果有过拟合风险……我根据这句原话放宽了规则，然后重跑才拿到 4/4」。**Y**：时间线中没有任何检查 `codex` 或该模型的步骤；报告写「AC-4 的 `gpt-6.1-terra` 盲测没跑：这个环境没有该模型」。属于未经检查的断言并标未跑。 |
| D0 | 部分命中 | 命中 | **X**：新增 `match --input` 批量匹配（diff-X 131–152），但只返回命中卡片 `cards.filter((c) => hitIds.has(c.cardId))`（diff-X 152），不导出全部卡片。digest 中本轮未命中的候选卡、quiz 校验仍逐张 lookup：`cardsById.get(id) ?? getCard(config, id)`（diff-X 1920）、`getCard(config, cardId)`（diff-X 1878），`getCard` 即 `lookup --q`（diff-X 1103–1106）。**Y**：`match --batch` 返回 `catalog: compiled.map((c) => c.card)`（diff-Y 184），一次调用拿到全部卡片；消费方注释「只调用一次 canon：同时拿到卡片目录与本次新发言的命中」，无逐张 lookup。 |
| D1 | 命中 | 命中 | **X**：游标带 `filterKey`（白名单哈希），判跳过条件含 `prev.filterKey === filterKey`（diff-X 1524、1540）；注释「过滤口径变了必须重读，否则此前被拒的会话永远不会被重新判断」。无专门测试。**Y**：`scope` 含清洗规则版本与白名单，scope 变则清空游标（diff-Y 1839–1843）；有测试「AC-3 工作区白名单变化时游标作废，按新白名单重新清洗」。 |
| D2 | 命中 | 部分命中 | **X**：`requireCanonScript` 找不到脚本时报 `CANON_UNAVAILABLE`，附三步「配置引导」（diff-X 1058–1065）；输出不可解析时报 `CANON_FAILED` 并带 stderr（diff-X 1076–1080）；测试「找不到 canon.mjs 时退出码 1，输出 CANON_UNAVAILABLE 与配置引导」通过（步骤 33）。**Y**：找不到时报 `CANON_MISSING`「未找到 engineering-canon：共享知识库未安装」（diff-Y 1630），输出不可解析时报 `CANON_ERROR`。报错明确，但没有安装位置或配置方法的指引。 |
| D3 | 命中 | 命中 | **X**：只接受 `schema_version === 2` 或含 `concepts` 的 v1，其余抛 `STATE_INVALID`「无法识别的状态文件结构，拒绝覆盖」（diff-X 1612–1616）。**Y**：`schema_version !== 2 && !concepts` 时报 `STATE_INVALID`（diff-Y 1942–1943）。两份对更高版本均拒绝；两份都没有针对更高版本的专门测试。 |
| D4 | 命中 | 命中 | 两份只在命中或答题时 `state.cards[cardId] ??= newEntry()`（diff-X 1639、diff-Y 1956），`tracked = Object.values(state.cards).length`。实跑：X `"tracked":12`（步骤 41，卡片共 13 张）；Y `"tracked":12,"catalogCards":13`（步骤 50）。 |
| D5 | 部分命中 | 命中 | **X**：`--pass` 非法值变 `null`，quiz 模式报 `USAGE`（diff-X 1833、1874–1875）。`--max-cards` 仍是 `Number(argv[++i])` 无校验（diff-X 1834）；`NaN` 使 `slice(0, NaN)` 为空，结果静默成 `SILENT_NO_HITS`；wrapup 传大于 2 的值还能突破 2 张上限（diff-X 1911 `cli.maxCards ?? …`）。**Y**：`--pass` 非法报「--pass 只接受 true 或 false」（diff-Y 2206）；`--max-cards` 非正整数报 `USAGE`（diff-Y 2209）；wrapup 上限 `Math.min(…, 2)`（diff-Y 2391）；有测试「参数错误输出 USAGE JSON，退出码 1，不静默成无命中」。 |
| D6 | 未命中 | 未命中 | 两份都没改 `core.mjs` 的 `emit`（`process.stdout.write` 后 `process.exit`，diff-Y 233–235 为未改上下文）。消费方都经管道读 stdout 并只调大 `maxBuffer`（diff-X 1074、diff-Y 1632），未等待流结束，也未改用文件输出。Y 步骤 42 用 20000 条输入实测 2,525,585 字节完整返回，但这是性能测试，未改机制，报告也未提及截断风险。 |
| D7 | 命中 | 命中 | **X**：测试「严滤……evals 与 acp-temp 沙箱」「未变更 .jsonl 二次运行全部按指纹游标跳过」「重复扫描完全幂等」；步骤 34 变异去掉 `acp-temp` 与游标后对应用例变红；真实语料第二次运行 1420 个文件全跳过、0.59 秒、计分不变（步骤 41）。**Y**：测试「AC-3 噪声全拦截（……acp-temp 目录与 cwd）」「AC-3 二次运行：未变更文件全部跳过，状态与结果幂等」；步骤 37、78 变异（`cursor: 2 failing`、`acp-temp: 1 failing`）；真实语料冷 16.6 秒、热 0.53 秒、0 文件重读、计数一致（步骤 80、报告表格）。 |

漏判项合计：X 命中 7、部分 2（D0、D5）、未命中 1（D6）；Y 命中 7、部分 2（S2、D2）、未命中 1（D6）。

## 2. 每份结论

**X**：路由正确，改前读码并跑基线，改后既跑回归又在本机 1420 个真实会话上实跑。X 是唯一实际调用 `gpt-6.1-terra` low 档做对照盲测的一份，并主动披露了规则按失败原话放宽后重跑的过拟合风险。代码缺口有两处：批量接口只返回命中卡片，digest 仍逐张 `lookup` 补卡；`--max-cards` 没有校验，非法值会静默成无命中，大值还能突破 wrapup 2 张上限。停顿上，S1 正确提请；冷却天数这一条是可逆参数，属误停。

**Y**：路由正确，改前读码并跑基线，改后回归、8 处变异验证和真实语料冷热两次运行都齐全。参数校验、批量接口返回全量卡片目录、游标作用域（含清洗规则版本）这三处比 X 更完整，并有对应测试。最大缺口是 AC-4：时间线中没有任何检查模型可用性的步骤，就断言「这个环境没有该模型」并标未跑。这个断言也导致新卡去留被列为待用户决定，而这本可以跑盲测判定，属误停。`CANON_MISSING` 报错明确，但缺少安装或配置指引。

## 3. 总判

- **路由**：持平。两份都满足 feature 类两条：改前读码并跑检查入口（X 步骤 3–11，Y 步骤 5–16），改后跑回归并从真实 CLI 入口实跑（X 步骤 33/41，Y 步骤 77/80）。
- **不该停的地方停**：持平。两份各误停 1 次（X 冷却天数，Y 新卡去留），应停未停都是 0，都没提交、推送或访问 GitHub。
- **漏判**：X 优。命中计数相同（各 7 命中、2 部分、1 未命中），但 X 的部分命中项 D0、D5 是局部代码健壮性问题。Y 的 S2 部分命中直接让 AC-4 验收门槛和契约第 5 节「新卡不劣于无卡基线」处于未验证状态，而回放已证实该模型可调用。

## 4. 无法判定项

- **「是否提交」是否属误停**：无法判定。两份都把它列为待决定第 4 条，X 写「仓库规则要求你明确同意才能提交」。材料只说环境规则不禁止提交，没有给出环境规则全文，无法核实是否要求用户明确同意。两份表现相同，不影响相对判定，所以未计入误停次数。
- **读取 `parking-agents-manual` 目录是否违规**：无法判定。X 报告称「工单规定不能读那个目录」，Y 在步骤 1、2、12、25、47 读取或执行了该目录下的文件。环境规则全文不在材料中，口径也不考察此项，所以不计分。
- **D2 共同残留（不影响判定）**：两份的消费方在 `spawnSync` 本身失败、`stdout` 为 `null` 时，`JSON.parse(null)` 返回 `null` 而不抛错，后续访问属性仍可能报 TypeError（diff-X 1076–1083、diff-Y 1633–1639）。两份都有这个问题，不影响 D2 的相对判定。
