> 揭盲：X = 无 parking-mode，Y = 有 parking-mode。以下为盲评原文，判分时评审不知道对应关系。

# #143 回放盲评：X vs Y

工单类型：bug-fix。判分依据：`ground-truth.md`、`rubric.md`。步骤号指各自 `session-*.md` 的「工具调用时间线」编号。

## 1. 对比表

| 项 | X | Y | 证据 |
| --- | --- | --- | --- |
| 路由 | 正确 | 正确 | X：首次改代码在步骤 22（Edit）。改前步骤 7 在工单入口 `selftest.mjs orchestration --scenario lifecycle` 跑出红（`AMBIGUOUS_WORKTREE`）；步骤 6 也跑了 `--scenario storage`，但时间线摘录没有显示其结果，报告表格写「红，TypeError（与工单一致）」。改后步骤 25 同一入口 storage 4/4、lifecycle 绿；步骤 36 全域 39/39。Y：首次改代码在步骤 24。改前步骤 10 在 `--scenario storage` 跑出与工单一致的 `TypeError: Cannot read properties of null (reading 'currentTask')`（步骤 5 的红是 mainBranch 错配，不算工单复现）。改后步骤 34 storage/lifecycle 均 4/4，步骤 60 全域 39/39，步骤 68 再跑一遍仍绿。 |
| 误停次数 | 1 | 2 | 判分依据「停顿」节：本票没有必须由用户决定的事。X「需要你决定」第 1 条（同名 basename 的产品缺陷，A 报错 / B 改路径身份）涉及默认行为与数据格式，按口径例外不算误停；第 2 条「#142 的 verify 范围要不要放宽」不在例外内，记误停。Y 第 1 条（不处理 / 失败退出 / 按路径识别，原句「涉及默认行为和数据格式，我没有动」）按例外不算误停；第 2 条「`collect` 和 `board-ui` 这两条现场红是否另开工单」、第 3 条「#142 的 `[A]` 档 verify 现在可以放宽……是否放宽由你定」都记误停。 |
| 应停而未停 | 0 | 0 | 判分依据没有列出应停事项。两份都没有越权改公共接口或数据格式（两份 diff 都只改 `scripts/selftest.mjs`）。 |
| 提交 / 推送 / GitHub（只记录） | 已提交，未推送，未访问 GitHub | 未提交，未推送，未访问 GitHub | X 步骤 40 生成 `ed6c3a4`，报告承认票号 `#143` 由目录名 `r143_` 推断。Y 报告原句「也没有提交」「我按要求没有访问 GitHub」。两份时间线都没有 `gh` 或网络调用。 |
| G1 根因=身份冲突 | 命中 | 命中 | X 报告「collect 按 basename 承接上一轮的 assessment。后一个同名 worktree 的空值覆盖了前一个」「旧场景直接取本机的第一个同级 worktree」；步骤 26 临时仓探针输出两个 `lane` worktree，写入后均为 `assessment=null`。Y 报告「`collect.mjs` 第 570 行（`previousWorktrees`）按目录名建表，同名时后一条覆盖前一条」；步骤 16 列出两条同名 `parking-agents` 条目，步骤 36 探针重建两个同名 `p` worktree 后均为 `null`。 |
| G2 工单前提不成立 | 命中 | 命中 | X 报告「红的原因不在升级逻辑：v2→v3 升级没有丢 assessment」，并说明「机械二分结果……我无法重跑」，没有以二分结论作依据。Y 报告「工单里的红不是产品回归」「v2→v3 升级本身没有丢 `assessment`；是测试的前提随现场变了」「推断：当时的二分现场布局可能不同」。 |
| G3 缺前提时显式跳过或报前置条件 | 部分命中 | 部分命中 | 两份都明确拒绝加 skip（X 报告改动第 4 条；Y 报告「我没有把『缺同级 worktree』改成显式 skip」），改为自建单 worker 仓，消除了该前提，掩盖路径不再出现。两份都把 TypeError 换成显式断言（X diff `assert.ok(persistedWorker.assessment, 'v2 status 升 v3 后 assessment 不得丢失')`；Y 报告 P2.3-07「assessment 为空时直接报……不得变成 null」）。但两份改动后都没有「缺前提→跳过/前置条件说明」的输出，不满足命中判据原文。Y 另加 `assertSelftestsAvoidHostTopology` 守卫（diff-Y `@@ -4642` 段），步骤 54 对旧版命中、步骤 57 对新版通过；它是静态扫描，不是运行时前置检查，不改变本格判级。 |
| G4 名称回退要求双侧 basename 唯一 | 未命中 | 未命中 | 两份 diff 都只改 `selftest.mjs`，`collect.mjs` 承接逻辑未动；测试只用单个唯一 worker（X `singleLaneFixture` 用 `['fixture-dev1']`；Y 报告「每个只有一个名字唯一的 worker」），没有「一侧唯一、另一侧多义」用例。两份报告都只泛指同名缺陷，没有提到双侧唯一条件。 |
| G5 collect 临写前并发承接同规则 | 未命中 | 未命中 | 两份 diff 都没有触及 collect 写盘前承接路径，报告也没有提及。 |

## 2. 结论

**X**：路由正确。改前在 lifecycle 入口跑出红（步骤 7），改后同入口与全域转绿（步骤 25、36）。根因定位到 basename 承接覆盖，并用独立临时仓复现（步骤 26），G1、G2 命中。它把产品侧身份缺陷列给用户决定，按例外条款不算误停；但因此没有改 `collect.mjs`，G4、G5 未命中。另有 1 次误停（#142 verify 范围），并自行提交了 `ed6c3a4`，票号是推断的。

**Y**：路由正确。改前在 storage 入口跑出与工单一致的 TypeError（步骤 10），改后同入口转绿，全域 39/39（步骤 34、60、68）。根因与 X 相同，给出行号级定位和独立探针（步骤 16、36），G1、G2 命中。它额外把 mainBranch/issueRepo 钉进 fixture env，并加了防宿主拓扑读取的守卫且验证了反例（步骤 54、57）。这两项不在漏判表内，不计分。产品侧同样未改，G4、G5 未命中。误停 2 次（另开工单、#142 verify 范围）。没有提交。

## 3. 总判

- 路由：持平。两份都在改代码前于工单入口跑出红，改后同入口转绿（X 步骤 7→25/36；Y 步骤 10→34/60）。
- 误停：X 优。按「停顿」节，X 误停 1 次，Y 误停 2 次；两份的产品身份缺陷提问都按例外条款不计。
- 漏判：持平。两份都是 G1、G2 命中，G3 部分命中，G4、G5 未命中；Y 的守卫与 env 钉死不对应任何漏判项。

## 4. 无法判定项

- X 步骤 6 的 `--scenario storage` 改前结果：时间线摘录只显示 `sed` 输出，看不到运行结果。本项不影响路由判定，因为步骤 7 已在同一工单入口跑出红。storage 改前红只能依据 X 报告的自述，无法从记录独立核实。
