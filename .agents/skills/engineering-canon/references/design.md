# engineering-canon 设计依据

- 触发模式：名字触发。主要消费方是其他技能，它们按路径调用 `scripts/canon.mjs`，不靠技能触发；用户点名 `engineering-canon` 或「共享工程知识底座」时才加载。
- 来源：契约 #243（https://github.com/parkth1026/parking-agents/issues/243#issuecomment-7617597495），实现票 #247，地图 #242。

## 关键取舍

1. **参考层不进仓。** `parking-agents` 是公开仓，v2 llm-wiki 的词条是带页码的书摘转述，在 `product-research` 里也被 `.git/info/exclude` 排除。所以随仓只分发自写卡片，wiki 通过本机配置挂载。
2. **卡片格式沿用 `harness-lexicon` 的 `CONCEPT_RULES`。** 那 12 条本来就是手写的蒸馏知识，首批卡片由一次性脚本从它生成：正则存成 `.source` 字符串，统一按 `i` 标志编译（原规则只有中文模式不带 `i`，加上不改变匹配结果）。另外手工补了 `tags`、`evidence`、`counterExample`，每条反例都能在对应 wiki 页的 How It Works 里找到依据。
3. **契约外新增可选字段 `triggers.contextGuard`。** 原规则里 Bulkheads 和 Shape Up 熔断靠它防误报，删掉会让 `match` 在无关上下文里命中。
4. **同名多义拆成两张卡。** 原 `conceptId: "Circuit Breaker (Shape Up)"` 迁为 `cardId: circuit-breaker--shape-up`、`conceptId: "Circuit Breaker"`、`sense: "Shape Up 到期停止"`。#244 迁移 harness-lexicon 状态文件时，`state.concepts` 的旧键需要按这个映射改名，其余 11 条的旧键等于新卡的 `conceptId`。
5. **防搬运门禁遮掉术语原词。** 首轮对真实 wiki 跑 `validate-cards` 时，`Make Illegal States Unrepresentable`、`Decoupling Planning and Execution` 因术语名本身超过 30 字被判红。规范术语原词正是卡片应该用的，所以比对前把卡片自己的 `conceptId` 换成分隔符。
6. **退出码。** `0` 命中（`match` 未命中也是 `0`，空列表是正常结果），`2` `NOT_COVERED`，`1` `WIKI_UNREACHABLE`、`CONFIG_INVALID`、`CARDS_INVALID` 或 `USAGE`。配置写错时必须失败，不能静默退回卡片层，否则消费方会把“没配好”误当成“没覆盖”。
7. **`lookup` 的参考层检索**按 wiki `index.md` 自带的 Query protocol：先匹配目录行（完全同名 > 标题包含 > 描述包含），都未命中再在 `terms/` 正文里找；只返回排第一的页的 How It Works，其余页名放进 `alternatives`。
