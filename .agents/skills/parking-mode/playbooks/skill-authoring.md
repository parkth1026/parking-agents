# Skill authoring：新建、修改或审查技能

`canon.mjs` 指本技能的 `scripts/canon.mjs`，用法见 SKILL.md「取工程原则」。

先判断模式：用户要产出或改动一个技能，走「新建或修改」；用户要检查已有技能哪里漏了边界，走「审查已有技能」。

## 新建或修改

1. **走流水线。** 按 `skill:parking-skill-creator` 的六步主线做。
2. **补边界。** quick-validate 末尾的「知识底座」提示（格式见该技能 `references/gate-rules.md`）里，每条不是「AC 已写明」的命中都要处理：先回答它的边界问句，再把答案写成 design.md 的一条验收条件或 `run-tests.mjs` 的一条断言。提示为「design.md 无验收条件节」时，先补上该节。
3. **测试。** 能客观判定的产出都固化进 `run-tests.mjs`，按 `canon:test-behavior-not-implementation` 写。
4. **真实调用。** 按 `canon:prove-it-works`，用一个真实请求调用技能并读产物，不以 quick-validate 通过代替。
5. **提交前审查。** 用 `skill:simplify` 审查本次 diff，修掉成立的问题，重跑 `run-tests.mjs` 与 quick-validate。
6. **报告。** 按 SKILL.md「完成报告」写。

## 审查已有技能

这个模式只产出发现清单和待开的票，不直接修改任何技能。产物写到用户指定的目录；用户没指定时，写到系统临时目录下的 `parking-mode-skill-review-<日期>/`，并在报告里给出路径。

1. **扫描排序。** 对范围内每个技能跑 `skill:parking-skill-creator` 的 quick-validate，从「知识底座」提示里记三项：是否缺验收条件节、未写明 AC 的命中数、命中卡片数。排序：缺验收条件节的在前，再按未写明数降序，再按命中数降序。写成 `ranking.md`。
2. **精读。** 按排序逐个精读，按 SKILL.md「子代理」一节派活。每个技能先取第 1 步命中卡片的 `tags` 作领域 tag（没有命中时运行 `canon.mjs moc --tag x`，从报错输出的 `domainTags` 里选），用 `canon.mjs moc --tag <tag>` 找主题地图，再用 `canon.mjs lookup` 读相关词条的工作原理与反例，对照技能的 SKILL.md 与 design.md，找出没写明的执行边界。
3. **出发现清单。** 每个精读过的技能写一份 `<技能名>.md`：发现、依据（卡片或词条锚点）、建议改法。没有发现也写「无」和依据。
4. **开票。** 每条需要修的发现开一张票，修复走上面「新建或修改」。用户要求时才创建 issue；否则把待开的票列进报告。
