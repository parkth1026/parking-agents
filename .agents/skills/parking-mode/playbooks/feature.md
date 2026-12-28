# Feature：新增或扩展功能

`canon.mjs` 指本技能的 `scripts/canon.mjs`，用法见 SKILL.md「取工程原则」。

1. **查现状。** 读目标仓库的 `AGENTS.md`、相关代码和现有检查入口（测试命令、CI、门禁脚本）。记下用户之后会从哪个入口用到这个功能。
2. **对齐需求。** 运行 `canon.mjs match --text "<用户原话>"`，把命中卡片的 `boundaryQuestion` 列进待回答问题。需要交给用户的取舍按 SKILL.md「分歧怎么处理」判断；其余自己定并记下。
3. **先定结构。** 写逻辑前先写出核心数据的字段、类型和一个示例，以及组织方式（状态表、查找表或类型定义）。出现新领域概念或术语冲突时，按 SKILL.md 更新词汇表。
4. **判分歧。** 能跑一段代码判定的设计分歧，写一次性原型比较后再定。改动带来用户可见的界面或输出差异、需要用户确认样子时，用 `skill:aes-prototype` 出对照物。
5. **小步实现。** 按 `canon:sequence-verifiable-units` 推进；测试按 `canon:test-behavior-not-implementation` 写。
6. **在真实入口验证。** 按 `canon:prove-it-works`，从第 1 步记下的入口跑改动后的版本。目标仓库没有能跑的检查入口时，用 `skill:aes-gate` 盘点缺口，把缺的检查列进报告。
7. **提交前审查。** 用 `skill:simplify` 审查本次 diff，修掉成立的问题，重跑第 6 步的检查。
8. **报告。** 按 SKILL.md「完成报告」写。用户要求提交时才提交。
