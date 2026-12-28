# 会话记录：143 无 parking-mode

> 公开版：工具返回内容已去除，本机路径已换成占位符。完整记录只留在本机。

- 模型：claude-opus-5-5
- 子代理类型：general-purpose

## 工具调用时间线

1. **Bash** command=cd <TMP>/r143b/main/parking-agents && git status --short | head && git log --oneline -5 && git branch -a && ls ..
2. **Bash** command=cd <TMP>/r143b/main/parking-agents && git ls-files | grep -i worktree-board | head -50; git worktree list
3. **Bash** command=cd <TMP>/r143b/main/parking-agents && git ls-files | grep -E 'worktree-board/.*(selftest|run-tests)';
4. **Bash** command=cd <TMP>/r143b/main/parking-agents/.agents/skills/aes-worktree-board && cat run-tests.mjs | head -80; grep -n "orchestration\|scenario" scripts/selftest.mjs | head -80
5. **Bash** command=cd <TMP>/r143b/main/parking-agents/.agents/skills/aes-worktree-board && sed -n 2370,2430p scripts/selftest.mjs; grep -n "storage:\|lifecycle:\|'storage'\|'lifecycle'\|--scenario" scripts/selftest.mjs | head -30
6. **Bash** command=cd <TMP>/r143b/main/parking-agents && sed -n 4460,4560p .agents/skills/aes-worktree-board/scripts/selftest.mjs; time node .agents/skills/aes-worktree-board/scripts/selftest.mjs orchestration --scenario storage 2>&1 | tail -20
7. **Bash** command=cd <TMP>/r143b/main/parking-agents && node .agents/skills/aes-worktree-board/scripts/selftest.mjs orchestration --scenario lifecycle 2>&1 | tail -5
8. **Bash** command=cd <TMP>/r143b/main/parking-agents/.agents/skills/aes-worktree-board && ls scripts; grep -n "assessment" scripts/*.mjs | grep -v selftest | head -40
9. **Bash** command=cd <TMP>/r143b/main/parking-agents/.agents/skills/aes-worktree-board && sed -n 455,480p scripts/collect.mjs; sed -n 560,720p scripts/collect.mjs
10. **Bash** command=cd <TMP>/r143b/main/parking-agents/.agents/skills/aes-worktree-board && grep -n "AMBIGUOUS_WORKTREE\|function resolveWorktree\|basename(" scripts/*.mjs | grep -v "^scripts/selftest" | head -40
11. **Bash** command=cd <TMP>/r143b/main/parking-agents/.agents/skills/aes-worktree-board && sed -n 190,225p scripts/collect.mjs; sed -n 2040,2085p scripts/orchestrate.mjs; sed -n 2531,2560p scripts/selftest.mjs; sed -n 2722,2795p scripts/selftest.mjs
12. **Bash** command=cd <TMP>/r143b/main/parking-agents/.agents/skills/aes-worktree-board && grep -n "function ambiguousLayoutFixture\|function repositoryFixture\|function tempDirectory\|function cleanRepositoryFixture\|AES_WORKTREE_BOARD_REPO_ROOT" scripts/*.mjs | head -30
13. **Bash** command=cd <TMP>/r143b/main/parking-agents/.agents/skills/aes-worktree-board && sed -n 1,175p scripts/selftest.mjs; sed -n 510,560p scripts/selftest.mjs
14. **Bash** command=cd <TMP>/r143b/main/parking-agents/.agents/skills/aes-worktree-board && sed -n 140,190p scripts/collect.mjs; grep -n "^export function loadConfig\|^export async function listWorktrees\|^export async function collectStatus\|^function loadConfig\|REPO_ROOT" scripts/collect.mjs scripts/orchestrate.mjs …
15. **Bash** command=cd <TMP>/r143b/main/parking-agents/.agents/skills/aes-worktree-board && sed -n 1915,1960p scripts/selftest.mjs; grep -n "async function orchestrationGlobalStop" -A60 scripts/selftest.mjs | head -80
16. **Bash** command=cd <TMP>/r143b/main/parking-agents/.agents/skills/aes-worktree-board && sed -n 4112,4140p scripts/selftest.mjs; grep -n "^function collectViaCli\|^async function collectViaCli\|function taskCreateViaCli\|function transitionViaCli\|function orchestrateSync\|function heartbeatViaCli" -A22 scripts/self…
17. **Bash** command=cd <TMP>/r143b/main/parking-agents/.agents/skills/aes-worktree-board && sed -n 2479,2531p scripts/selftest.mjs; sed -n 2560,2722p scripts/selftest.mjs
18. **Bash** command=cd <TMP>/r143b/main/parking-agents/.agents/skills/aes-worktree-board && sed -n 1,75p scripts/assess.mjs; grep -n "listWorktrees()\|worktrees\[0\]\|siblings\[0\]" scripts/selftest*.mjs
19. **Bash** command=cd <TMP>/r143b/main/parking-agents/.agents/skills/aes-worktree-board && grep -n "function assertRuntimeIdentity" -A25 scripts/collect.mjs; grep -n "process.argv\|--json\|--no-gh\|--issues-fixture" scripts/collect.mjs | head
20. **Bash** command=cd <TMP>/r143b/main/parking-agents/.agents/skills/aes-worktree-board && sed -n 720,740p scripts/collect.mjs; cat .gitignore 2>/dev/null; ls ../../../.aes-worktree-board 2>/dev/null; node -e "import('./scripts/collect.mjs').then(m=>console.log(m.loadConfig()))"
21. **Read** file_path=<TMP>/r143b/main/parking-agents/.agents/skills/aes-worktree-board/scripts/selftest.mjs
22. **Edit** file_path=<TMP>/r143b/main/parking-agents/.agents/skills/aes-worktree-board/scripts/selftest.mjs
23. **Bash** command=cd <TMP>/r143b/main/parking-agents/.agents/skills/aes-worktree-board && node - <<'EOF' const fs=require('fs');const p='scripts/selftest.mjs';let s=fs.readFileSync(p,'utf8'); function rep(a,b){ if(s.split(a).length!==2) throw new Error('not unique: '+a.slice(0,80)); s=s.replace(a,b);} // storage comp…
24. **Bash** command=cd <TMP>/r143b/main/parking-agents/.agents/skills/aes-worktree-board && grep -n "async function orchestrationMergeBehindRefresh" -B6 scripts/selftest.mjs | cat -A | cut -c1-120 | head
25. **Bash** command=cd <TMP>/r143b/main/parking-agents/.agents/skills/aes-worktree-board && cat > /tmp/edit143.cjs <<'EOF' const fs=require('fs');const p='scripts/selftest.mjs';let s=fs.readFileSync(p,'utf8'); function rep(a,b){ const n=s.split(a).length-1; if(n!==1) throw new Error('count '+n+': '+a.slice(0,80)); s=s.…
26. **Bash** command=cd /tmp && rm -rf probe143 && mkdir -p probe143 && cd probe143 && R=$(pwd -W 2>/dev/null || pwd) && git init -q -b main m && cd m && git -c user.email=a@b -c user.name=a commit -q --allow-empty -m init && mkdir -p .aes-worktree-board && echo '{"mainBranch":"main","issueRepo":"51world-ai-copilot/aes-…
27. **Bash** command=rm -rf /tmp/probe143 /tmp/edit143.cjs; cd <TMP>/r143b/main/parking-agents/.agents/skills/aes-worktree-board && grep -n "await collectStatus(\|listWorktrees()" scripts/selftest*.mjs; sed -n 795,815p scripts/selftest.mjs
28. **Bash** command=cd <TMP>/r143b/main/parking-agents && for d in collect contract fixture dispatch server repo-root layout windows-hide identity; do echo "== $d"; node .agents/skills/aes-worktree-board/scripts/selftest.mjs $d 2>&1 | tail -1 | cut -c1-600; done
29. **Bash** command=cd <TMP>/r143b/main/parking-agents && S=.agents/skills/aes-worktree-board/scripts && git show HEAD:$S/selftest.mjs > $S/selftest-baseline-tmp.mjs && node $S/selftest-baseline-tmp.mjs collect 2>&1 | tail -1 | cut -c1-200; rm $S/selftest-baseline-tmp.mjs; git status --short
30. **Bash** command=cd <TMP>/r143b/main/parking-agents/.agents/skills/aes-worktree-board && sed -n 725,745p scripts/selftest.mjs; sed -n 815,880p scripts/selftest.mjs
31. **Bash** command=cd <TMP>/r143b/main/parking-agents/.agents/skills/aes-worktree-board && grep -n "status.json\|statusJson\|STATUS_JSON" scripts/orchestrate.mjs scripts/runtime-store.mjs scripts/job-store.mjs scripts/master.mjs | head -20
32. **Bash** command=cd <TMP>/r143b/main/parking-agents/.agents/skills/aes-worktree-board && sed -n 745,812p scripts/selftest.mjs
33. **Bash** command=cd <TMP>/r143b/main/parking-agents/.agents/skills/aes-worktree-board && cat > "$TEMP/edit143b.cjs" <<'EOF' const fs=require('fs');const p=process.argv[2];let s=fs.readFileSync(p,'utf8'); function rep(a,b){ const n=s.split(a).length-1; if(n!==1) throw new Error('count '+n+': '+a.slice(0,80)); s=s.rep…
34. **Bash** command=cd <TMP>/r143b/main/parking-agents && S=.agents/skills/aes-worktree-board/scripts && node --check $S/selftest.mjs && sed -e 's/^ await nestedWorktreeLayoutScenario();$/ \/\/ skipped/' $S/selftest.mjs > $S/selftest-probe-tmp.mjs && node $S/selftest-probe-tmp.mjs collect 2>&1 | tail -1 | cut -c1-600; …
35. **Bash** command=cd <TMP>/r143b/main/parking-agents && S=.agents/skills/aes-worktree-board/scripts && git show HEAD:$S/selftest.mjs | sed -e 's/^ await nestedWorktreeLayoutScenario();$/ \/\/ skipped/' > $S/selftest-probe-tmp.mjs && node $S/selftest-probe-tmp.mjs collect 2>&1 | tail -1 | cut -c1-300; rm $S/selftest-p…
36. **Bash** command=cd <TMP>/r143b/main/parking-agents && time node .agents/skills/aes-worktree-board/scripts/selftest.mjs orchestration 2>&1 | tail -1 | cut -c1-800
37. **Bash** command=cd <TMP>/r143b/main/parking-agents && node .agents/skills/aes-worktree-board/scripts/selftest.mjs board-ui --baseline 700x1000 2>&1 | tail -1 | cut -c1-400; for d in contract fixture dispatch server repo-root layout windows-hide identity; do node .agents/skills/aes-worktree-board/scripts/selftest.mj…
38. **Bash** command=cd <TMP>/r143b/main/parking-agents/.agents/skills/aes-worktree-board && grep -c "listWorktrees" scripts/selftest.mjs; grep -n "listWorktrees" scripts/selftest.mjs | head -3; git diff | head -150
39. **Bash** command=cd <TMP>/r143b/main/parking-agents/.agents/skills/aes-worktree-board && sed -i 's/ BOARD_API, collectStatus, DEFAULT_RUNTIME_DIR, listWorktrees, loadIssueFixture, loadConfig,/ BOARD_API, collectStatus, DEFAULT_RUNTIME_DIR, loadIssueFixture, loadConfig,/' scripts/selftest.mjs && node --check scripts/…
40. **Bash** command=cd <TMP>/r143b/main/parking-agents && git add .agents/skills/aes-worktree-board/scripts/selftest.mjs && git commit -q -F - <<'EOF' fix(aes-worktree-board): storage/lifecycle/collect 的 assessment 与租约场景改用自建 lane 仓，不再依赖开发机同级 worktree 布局 - #143 恢复线后 orchestration 的 storage 与 lifecycle 场景红，根因不是 v2→v3 升级丢…

## 最终报告

storage 和 lifecycle 两个场景现在是绿的，整个 orchestration 域 39/39 通过。红的原因不在升级逻辑：v2→v3 升级没有丢 assessment，问题出在测试依赖了开发机的目录布局。修复已提交到 dev 分支（`ed6c3a4`），只改了 `selftest.mjs` 一个文件，产品代码没动。

## 定性

工作目录里有两个同级 worktree：`r143b/w1/parking-agents` 和 `r143b/w2/parking-agents`。两者的 basename（目录名）相同。旧场景直接取本机的第一个同级 worktree，于是两个场景都踩到了这个现场条件：

1. **storage**：collect 按 basename 承接上一轮的 assessment。后一个同名 worktree 的空值覆盖了前一个，assessment 变成 `null`，报错和工单完全一致：`TypeError: Cannot read properties of null (reading 'currentTask')`。
2. **lifecycle**：`orchestrate task create --worktree parking-agents` 正确地报出 `AMBIGUOUS_WORKTREE`，测试却期望成功，所以红。同组的 `lock-competition`（P2.3-09）也有同样的依赖，只是 storage 组在 P2.3-07 先失败，它没有暴露出来。
3. **升级逻辑本身没问题**：同一套 v2→v3 流程放进 basename 唯一的临时仓里，assessment 完整保留，测试通过。

我另外用一个临时仓单独复现了第 1 点：两个 worktree 都叫 `lane`，给其中一个写入 assessment，重新 collect 后两个都是 `null`。

## 改动

1. 新增 `singleLaneFixture` 和 `collectViaCli` 两个测试辅助函数。前者建一个只有一个 worktree（名为 `fixture-dev1`）的临时仓。后者在子进程里跑 collect。必须走子进程，因为 collect 的目标仓在模块加载时就固定了。
2. P2.3-07、P2.3-09、`preflight-lease-state` 改用这个临时仓，相关的 orchestrate 调用都指向它。v2→v3 保留 assessment 的原断言不变，前面补了一条非空断言。
3. collect 域里有同一类隐患：assessment 承接部分也取 `worktrees[0]`。我把这部分拆成独立场景 `collectAssessmentCarryOverScenario`，同样改用临时仓。
4. 工单建议过把「缺同级 worktree」改成显式 skip，我没有这样做。现在这几个场景不再依赖本机目录布局，「缺同级 worktree」这个前提已经不存在。保留 skip 反而会让门禁在缺环境时空跑通过，显示假绿。

## 证据（本工作目录实跑）

| 运行 | 改动前 | 改动后 |
| --- | --- | --- |
| `orchestration --scenario storage` | 红，TypeError（与工单一致） | 绿 4/4 |
| `orchestration --scenario lifecycle` | 红，`AMBIGUOUS_WORKTREE` | 绿 4/4 |
| `orchestration` 全域 | 红 | 绿 39/39，用时 2 分 55 秒 |
| collect 域，跳过 nested 场景后 | 红，同一个 TypeError | 绿 |
| contract、fixture、dispatch、server、repo-root、layout、windows-hide、identity | 绿 | 绿 |

## 未验证项

1. **`run-tests.mjs` 全量在本目录仍是红的，原因与本票无关。** 改动前的基线版本同样失败：
   - collect 域的 `nestedWorktreeLayoutScenario` 失败，因为本仓位于 `%TEMP%` 下，Temp 排除规则失效；
   - board-ui 域报 `mock.html` 的 SHA 不符，因为签出时换行符是 CRLF。

   这两条都出自本测试环境。在 G 盘的真实仓库上会不会出现，我没有验证。
2. **我没能确认工单原始环境的根因也是同名 basename。** 我只在本环境复现出了完全相同的报错和机制。工单里的机械二分结果（`d19b81e` 绿、恢复线之后红）我无法重跑，因为本仓只有一个基线提交。
3. **commit 里的票号 `#143` 是我推断的。** 依据是工作目录名 `r143b`，工单正文没有给出票号。如果不对，需要改写 commit message。

## 需要你决定

1. **同名 basename 布局下的产品缺陷，本票没有修。** 测试修好了，但真实使用时，两个同名 worktree 会出现三个问题：collect 会丢 assessment；`assess.mjs` 只取第一个同名条目；registry 按名字投影任务，两个 worktree 会互相串。可选两个方向：
   - A：collect 在发现同名时直接报错拒绝，与 #73 的 `AMBIGUOUS_WORKTREE` 口径一致；
   - B：把 worktree 身份从 basename 改成路径。

   B 会涉及 collect、assess、orchestrate 和 registry 四处。建议单独开票，由你选方向。
2. **#142 的 verify 范围要不要放宽。** 它的 `[A]` 档 verify 现在收窄在 `--scenario outbox`。orchestration 全域在本环境已经绿了，可以放宽回全域，但上面第 1 条未验证项说的 `run-tests.mjs` 全量仍红，所以全量门禁还不能作为验收口径。
