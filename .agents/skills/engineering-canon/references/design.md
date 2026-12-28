# engineering-canon 设计依据

- 触发模式：名字触发。主要消费方是其他技能，它们按路径调用 `scripts/canon.mjs`，不靠技能触发；用户点名 `engineering-canon` 或「共享工程知识底座」时才加载。
- 来源：契约 #243（https://github.com/parkth1026/parking-agents/issues/243#issuecomment-7617597495），实现票 #247，地图 #242。

## 关键取舍

1. **参考层不进仓。** `parking-agents` 是公开仓，v2 llm-wiki 的词条是带页码的书摘转述，在 `product-research` 里也被 `.git/info/exclude` 排除。所以随仓只分发自写卡片，wiki 通过本机配置挂载。
2. **卡片格式沿用 `harness-lexicon` 的 `CONCEPT_RULES`。** 那 12 条本来就是手写的蒸馏知识，首批卡片由一次性脚本从它生成：正则存成 `.source` 字符串，统一按 `i` 标志编译（原规则只有中文模式不带 `i`，加上不改变匹配结果）。另外手工补了 `tags`、`evidence`、`counterExample`，每条反例都能在对应 wiki 页的 How It Works 里找到依据。
3. **契约外新增可选字段 `triggers.contextGuard`。** 原规则里 Bulkheads 和 Shape Up 熔断靠它防误报，删掉会让 `match` 在无关上下文里命中。
4. **同名多义拆成两张卡。** 原 `conceptId: "Circuit Breaker (Shape Up)"` 迁为 `cardId: circuit-breaker--shape-up`、`conceptId: "Circuit Breaker"`、`sense: "Shape Up 到期停止"`。#244 迁移 harness-lexicon 状态文件时，`state.concepts` 的旧键需要按这个映射改名，其余 11 条的旧键等于新卡的 `conceptId`。
5. **防搬运门禁遮掉术语原词。** 首轮对真实 wiki 跑 `validate-cards` 时，`Make Illegal States Unrepresentable`、`Decoupling Planning and Execution` 因术语名本身超过 30 字被判红。规范术语原词正是卡片应该用的，所以比对前把卡片自己的 `conceptId` 换成分隔符。
6. **退出码。** `0` 命中（`match` 未命中也是 `0`，空列表是正常结果），`2` `NOT_COVERED`，`1` `WIKI_UNREACHABLE`、`CONFIG_INVALID`、`CARDS_INVALID` 或 `USAGE`。配置写错时必须失败，不能静默退回卡片层，否则消费方会把“没配好”误当成“没覆盖”。这条只约束用到参考层的 `lookup` 与 `moc`；`cards`、`match`、`scan` 只读卡片层，在解析参考层配置之前就返回，wiki 写错不影响它们（#245）。
7. **`lookup` 的参考层检索**按 wiki `index.md` 自带的 Query protocol：先匹配目录行（完全同名 > 标题包含 > 描述包含），都未命中再在 `terms/` 正文里找；只返回排第一的页的 How It Works，其余页名放进 `alternatives`。
8. **口语触发分两种语气（#245）。** 首批规则是"别重复扣两次"这类提需求的说法，对设计文档里事后描述的失败现象（"超时重试后库里多了两条订单"）一张卡都不命中。每张卡补了失败描述类规则，`run-tests.mjs` 逐卡断言一句失败描述能命中；用提交前的卡片回跑这 12 句，命中数为 0。另有反例断言："最多重试两次"、"每次循环计数器加一"、"调用方得自己处理错误码"这类日常说法不命中，所以计数类规则只认事件触发的计数（"每次打回递增"），不认任意计数器。
9. **`scan` 逐行匹配、义项守卫看整段。** 设计文档的 AC 常是一张表，整段匹配只能报到表头行；逐行才能定位到具体哪条 AC。分辨义项的上下文常在相邻行，所以 `contextGuard` 仍按段判断。`scan` 同时认 `active` 原词，因为设计文档会直接写出概念名；但跳过 Markdown 标题行，"## 前置条件"这类小节名只是文档结构。
10. **原则卡与概念卡共用一份 schema（#248）。** 系统 1（parking-mode）运行时不调用 pstack，所需工程原则蒸馏成 `kind: "principle"` 卡，由 `canon.mjs lookup --q <cardId>` 取。原则卡的字段含义与概念卡一一对应：`triggers.colloquial` 是"该用这条原则"的情境或失败描述，`actionConstraint` 是做法，`boundaryQuestion` 是自检问句，`counterExample` 是不适用的情形。`kind` 缺省为 `concept`，所以既有 12 张卡不改文件；`canon.mjs` 输出时统一补齐 `kind`，下游只需认两个值。原则卡的每条口语规则在 `run-tests.mjs` 里各配一句只靠它命中的样例：首版有两条规则因反斜杠丢失（`\s*` 写成 `s*`）从未生效，整句样例被同卡别的规则兜住，测试照样绿。原则卡必填 `derivedFrom`（如 `pstack:principle-prove-it-works`），上游原则改名或改写时可按它逐张比对；概念卡写了 `derivedFrom` 判红。`evidence` 仍要求书页锚点，上游原则本身不算出处。首批 5 张只覆盖 feature、bug-fix、skill-authoring 三个 playbook 要引用的原则。实测接入后 harness-lexicon 在本机 732 个会话、1955 句用户话里，5 张原则卡共命中 3 次，不构成噪声。
