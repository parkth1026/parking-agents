Part of #100

## 问题

`orchestration` 域的 `storage` 与 `lifecycle` 两个场景在当前 dev（`8f0553a`）上**是红的**，
且红是 **2026-08-27 恢复线（#132 / merge `23217e1`）带进来的**。

```
orchestration/P2.3-07/v2-compat-assessment-terminal 失败:
TypeError: Cannot read properties of null (reading 'currentTask')
  at orchestrationStorageCompatibility (selftest.mjs:2402)
```

`selftest.mjs:2402` 断言 `persistedWorker.assessment.currentTask === 'v2-assessment-preserved'`，
即「v2 status.json 升 v3 后 assessment 必须被保留」；实际 `assessment` 为 `null`。

## 机械二分证据

在**有同级 worktree** 的环境下逐点实跑 `selftest.mjs orchestration`：

| commit | 说明 | 结果 |
| --- | --- | --- |
| `d19b81e` | 恢复前 dev 最后一笔（#84） | **绿 27/27** |
| `f2d28c8` | 恢复线上，#62 交付提交之父 | 红 |
| `56f15d4` | #62 交付（AC-007 stage 证据失效检测） | 红 |
| `ede543f` | #64 交付合并点 | 红 |
| `5d3dfae` | 恢复线最大覆盖点（#73） | 红 |
| `23217e1` | 恢复 merge | 红 |
| `8f0553a` | 当前 dev HEAD | 红 |

结论：**红点在 worker 分支上、早于 #62 的交付提交**，不是恢复 merge 的冲突解决引入的。

场景级现状（当前 dev）：`storage` 红、`lifecycle` 红，
`governance` / `continuous` / `boundary` / `contract` / `runner-lifecycle` / `recovery` /
`trajectory-replay` / `discovered-work` / `delivery-merge` / `stale-base-evidence` 全绿。

## 为什么这条值得单独修

七张被恢复的票（#62/#64/#65/#72/#73/#76/#78）关闭评论**各自自报「独立 QA 十域全绿」**，
而这条线的实际状态是 orchestration 域红。这是 [[关票 SHA 不等于交付生效]] 的第二层：
**关票自报的门禁结论，同样不等于线上真绿。**

复现依赖现场：在**没有**同级 worktree 的目录里跑，同一场景以
`AssertionError: storage fixture 需要一个同级 worktree` 提前失败，
掩盖了真正的 TypeError——这可能正是当时各 worker 分支自测时看不见它的原因
（与 #118 的 REPO_MISMATCH 假红、#131 偏差 1/2 的「陈旧现场」同族）。

## 影响

- `run-tests.mjs` 全量在当前 dev 上**必红**，任何以「十域全绿」为验收口径的票都无法通过；
- 已知规避：把 `[A]` 档 verify 收窄到具体场景（`--scenario <name>`），绕开 `storage`/`lifecycle`。
  #142 的契约即按此处理。

## 建议

1. 先定性：`collectStatus` 的 v2→v3 升级路径是否真的丢了 `assessment`，还是 fixture 前提变了；
2. 若是真丢：补回保留逻辑并加回归；若是 fixture 前提变了：修 fixture 并让「缺同级 worktree」
   变成显式 skip 而不是伪装成断言失败（后者会掩盖真实缺陷，本次就掩盖了）；
3. 顺带评估：把「场景依赖同级 worktree」这类现场前提做成显式前置检查（与 #118 同族）。

## 关联

- #132（分支 reset 事故，已关）：本票是它的**未发现残留**——恢复了代码，没恢复绿。
- #142（出站解耦）：其 `[A]` 档 verify 因本票收窄到 `--scenario outbox`；本票落地后可放宽回全域。
- #118（fixture 域 REPO_MISMATCH 假红）、#131 偏差 1/2/6（陈旧现场与 known-flaky）：同族。
