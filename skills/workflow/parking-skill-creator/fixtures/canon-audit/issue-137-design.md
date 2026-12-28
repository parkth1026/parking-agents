# review-loop-demo 设计

## 意图与触发场景

review 生命周期由 merge-worker 侧完整驱动：按 effectiveRisk 出 depthTier 分档、`stage review` 上报、MUST_FIX 生成打回报文、reviewLoops 记账、预算耗尽转 AWAITING_HUMAN。

## 设计取舍

- 记账权在 merge-worker 侧，被审 worker 无法自报 PASS。

## 验收条件

| 编号 | 条件 |
| --- | --- |
| AC-1 | claim 后按 effectiveRisk 输出 depthTier 分档，registry 可断言 |
| AC-2 | MUST_FIX 时生成 review-return/v1 报文，与锁定 mock 逐字段对照一致 |
| AC-3 | reviewLoops 每次打回递增，记账权在 merge-worker 侧 |
| AC-4 | 预算耗尽 → `REVIEW_BUDGET_EXHAUSTED`，job 转 AWAITING_HUMAN |

## 迭代记录

| 日期 | 改动 |
| --- | --- |
| 2026-08-28 | 立项草稿（#137）。 |
