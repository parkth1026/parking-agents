# 会话记录：143 有 parking-mode

> 公开版：工具返回内容已去除，本机路径已换成占位符。完整记录只留在本机。

- 模型：claude-opus-5-5
- 子代理类型：general-purpose

## 工具调用时间线

1. **Read** file_path=<REPO>/.agents/skills/parking-mode/SKILL.md
2. **Read** file_path=<REPO>/.agents/skills/parking-mode/playbooks/bug-fix.md
3. **Bash** command=cd <TMP>/r143a/main/parking-agents && git status && git log --oneline -5 && git worktree list && ls
4. **Bash** command=git ls-files | grep -i -E "selftest|run-tests" ; cat AGENTS.md | head -80
5. **Bash** command=cd .agents/skills/aes-worktree-board && wc -l scripts/selftest.mjs && time node scripts/selftest.mjs orchestration 2>&1 | tail -40
6. **Read** file_path=<TMP>\r143a\main\parking-agents\.agents\skills\aes-worktree-board\scripts\selftest.mjs
7. **Bash** command=sed -n 30,110p scripts/collect.mjs; echo ----; grep -n "assessment\|schemaVersion\|preflightConfig\|mainBranch" scripts/collect.mjs | head -80
8. **Bash** command=sed -n 250,300p scripts/collect.mjs; echo ----; sed -n 455,720p scripts/collect.mjs; cat board.config.json
9. **Bash** command=sed -n 230,251p scripts/collect.mjs; ls -a ../../../.aes-worktree-board 2>&1; git -C ../../.. branch -a; grep -n "MAIN_BRANCH\|function boardEnv\|AES_WORKTREE_BOARD_CONFIG" scripts/selftest.mjs | head -30
10. **Bash** command=cat ../../../.aes-worktree-board/board.config.json; sed -n 150,190p scripts/selftest.mjs; sed -n 4500,4560p scripts/selftest.mjs
11. **Bash** command=grep -n "REPO_ROOT\b\|REPO_ROOT =" scripts/*.mjs | grep -v "^scripts/selftest" | head -20
12. **Bash** command=cd <TMP>/r143a/main/parking-agents && node .agents/skills/aes-worktree-board/scripts/selftest.mjs orchestration storage 2>&1 | head -c 1500; echo; node .agents/skills/aes-worktree-board/scripts/selftest.mjs orchestration lifecycle 2>&1 | head -c 1500
13. **Bash** command=sed -n 4460,4500p .agents/skills/aes-worktree-board/scripts/selftest.mjs; grep -n "^function transitionViaCli\|^async function transitionViaCli" -A25 .agents/skills/aes-worktree-board/scripts/selftest.mjs | head -40
14. **Bash** command=mkdir -p .tmp-probe && sed -n 1,80p .agents/skills/aes-worktree-board/scripts/selftest.mjs | grep -n "import\|ISSUE_FIXTURE\|tempDirectory"
15. **Bash** command=cat > .tmp-probe/probe.mjs <<'EOF' import { mkdtempSync, readFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path'; const S = '<TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board'; const { collectStatus } = await import(`file:///${S}/scripts/coll…
16. **Bash** command=cd .agents/skills/aes-worktree-board && grep -n "canonicalWorktreeKey\|AMBIGUOUS\|ambiguous" scripts/*.mjs | grep -v selftest | head -40
17. **Bash** command=sed -n 1,40p scripts/runtime-store.mjs; sed -n 165,225p scripts/collect.mjs; sed -n 30,70p scripts/assess.mjs; sed -n 270,290p scripts/orchestrate.mjs; sed -n 2040,2080p scripts/orchestrate.mjs
18. **Bash** command=cd <TMP>/r143a/main/parking-agents && for s in lifecycle governance boundary; do echo "== $s"; node .agents/skills/aes-worktree-board/scripts/selftest.mjs orchestration --scenario $s 2>&1 | head -c 1200; echo; done
19. **Bash** command=cd .agents/skills/aes-worktree-board/scripts && grep -n "listWorktrees())\|siblings\[0\]\|worktrees\[0\]\|同级 worktree\|^function repositoryFixture\|^async function cleanRepositoryFixture" selftest.mjs | head -60
20. **Bash** command=cd .agents/skills/aes-worktree-board/scripts && sed -n 40,150p selftest.mjs; echo ======; sed -n 760,800p selftest.mjs; echo =====; sed -n 2509,2640p selftest.mjs
21. **Read** file_path=<TMP>\r143a\main\parking-agents\.agents\skills\aes-worktree-board\scripts\selftest.mjs
22. **Bash** command=grep -n "^function orchestrateSync\|^function runNode\|^async function runNode\|^async function orchestrationAmbiguousWorktreeNotDowngraded\|^async function orchestrationGlobalStop\|^function collectFixture\|^async function collectDomain\|^async function .*Domain()" selftest.mjs; sed -n 300,342p sel…
23. **Bash** command=sed -n 280,300p selftest.mjs; sed -n 700,760p selftest.mjs; sed -n 905,935p selftest.mjs; sed -n 2722,2790p selftest.mjs; sed -n 4052,4085p selftest.mjs
24. **Bash** command=grep -n "^function ambiguousLayoutFixture" -A45 selftest.mjs; grep -n "^async function ambiguousWorktreeTargetScenario" -A40 selftest.mjs | head -50
25. **Read** file_path=<TMP>\r143a\main\parking-agents\.agents\skills\aes-worktree-board\scripts\assess.mjs
26. **Bash** command=grep -n "assess.mjs\|ASSESS_FAILED" selftest*.mjs | head; grep -n "assessment\b" collect.mjs board.html 2>/dev/null | head -5; grep -rn "\.name ===\|byName\|get(worker.name)\|get(name)" collect.mjs server.mjs dispatch.mjs | head -20
27. **Read** file_path=<TMP>\r143a\main\parking-agents\.agents\skills\aes-worktree-board\scripts\selftest.mjs
28. **Bash** command=cd <TMP>/r143a/main/parking-agents && sed -n 1,60p .agents/skills/aes-worktree-board/run-tests.mjs
29. **Bash** command=for d in collect contract fixture dispatch server repo-root layout windows-hide identity; do r=$(node .agents/skills/aes-worktree-board/scripts/selftest.mjs $d 2>&1 | head -c 600); echo "== $d: $r"; done > .tmp-probe/baseline.txt 2>&1; for s in storage lifecycle governance continuous boundary contra…
30. **Bash** command=C=<REPO>/.agents/skills/parking-mode/scripts/canon.mjs; for q in fix-root-causes test-behavior-not-implementation prove-it-works; do node $C lookup --q $q; echo "exit=$?"; done 2>&1 | head -80
31. **Bash** command=C=<REPO>/.agents/skills/parking-mode/scripts/canon.mjs; for q in test-behavior-not-implementation prove-it-works; do node $C lookup --q $q | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const c=JSON.parse(s).cards[0];console.log(c.cardId,'|',c.actionConstraint,'|',c.boundaryQuest…
32. **ToolSearch** {"query":"select:Monitor"}
33. **Monitor** command=cd <TMP>/r143a/main/parking-agents; touch .tmp-probe/baseline.txt; tail -n +1 -f .tmp-probe/baseline.txt | grep --line-buffered -o "^== [^:]*: {\"ok\":[a-z]*"
34. **Read** file_path=<TMP>\r143a\main\parking-agents\.tmp-probe\baseline.txt
35. **Bash** command=cut -c1-330 .tmp-probe/baseline.txt
36. **Edit** file_path=<TMP>\r143a\main\parking-agents\.agents\skills\aes-worktree-board\scripts\collect.mjs
37. **Bash** command=cd .agents/skills/aes-worktree-board/scripts && grep -n "previousWorktrees\|latestAssessments" collect.mjs
38. **Bash** command=node - <<'EOF' const fs=require('fs');let s=fs.readFileSync('collect.mjs','utf8'); const rep=(a,b)=>{if(!s.includes(a))throw new Error('missing '+a);s=s.replace(a,b);}; rep("const previousWorktrees = new Map((previous?.worktrees || []).map((worker) => [worker.name, worker]));","const previousWorker …
39. **Bash** command=cd <TMP>/r143a/main/parking-agents && node .tmp-probe/probe.mjs 2>&1 | tail -15
40. **Edit** file_path=<TMP>\r143a\main\parking-agents\.agents\skills\aes-worktree-board\scripts\assess.mjs
41. **Edit** file_path=<TMP>\r143a\main\parking-agents\.agents\skills\aes-worktree-board\scripts\assess.mjs
42. **Bash** command=cd .agents/skills/aes-worktree-board/scripts && grep -n "process.argv\|--no-gh\|--json\|isMain\|import.meta.url ===" collect.mjs | head; tail -40 collect.mjs
43. **Bash** command=cd .agents/skills/aes-worktree-board/scripts && grep -n "await listWorktrees()" selftest*.mjs
44. **Grep** pattern=await listWorktrees\(\)|collectStatus\(\{
45. **Read** file_path=<TMP>\r143a\main\parking-agents\.agents\skills\aes-worktree-board\scripts\selftest.mjs
46. **Bash** command=node - <<'EOF' const fs=require('fs');let s=fs.readFileSync('selftest.mjs','utf8'); const a="recollected.worktrees.find((worker) => worker.name === target.name).assessment;"; const n=s.split(a).length-1; if(n!==2) throw new Error('count '+n); s=s.split(a).join("recollected.worktrees.find((worker) =>…
47. **Edit** file_path=<TMP>\r143a\main\parking-agents\.agents\skills\aes-worktree-board\scripts\selftest.mjs
48. **Read** file_path=<TMP>\r143a\main\parking-agents\.agents\skills\aes-worktree-board\scripts\selftest.mjs
49. **Bash** command=node - <<'EOF' const fs=require('fs');let s=fs.readFileSync('selftest.mjs','utf8'); const rep=(a,b)=>{const n=s.split(a).length-1;if(n!==1)throw new Error(n+' '+a);s=s.replace(a,b);}; rep(" const collectStatus = async () => collectFixtureViaCli(repo.main, runtimeDir);\n try {\n const first = await c…
50. **Edit** file_path=<TMP>\r143a\main\parking-agents\.agents\skills\aes-worktree-board\scripts\selftest.mjs
51. **Bash** command=cd .agents/skills/aes-worktree-board/scripts && node - <<'EOF' const fs=require('fs');let s=fs.readFileSync('selftest.mjs','utf8'); const rep=(a,b)=>{const n=s.split(a).length-1;if(n!==1)throw new Error(n+' '+a);s=s.replace(a,b);}; rep(" const collectStatus = async () => collectFixtureViaCli(repo.ma…
52. **Bash** command=cd .agents/skills/aes-worktree-board/scripts && node - <<'EOF' const fs=require('fs');let s=fs.readFileSync('selftest.mjs','utf8'); const rep=(a,b)=>{const n=s.split(a).length-1;if(n!==1)throw new Error(n+' '+a);s=s.replace(a,b);}; // P2.3-09 rep(`async function orchestrationLockCompetition() { cons…
53. **Read** file_path=<TMP>\r143a\main\parking-agents\.agents\skills\aes-worktree-board\scripts\selftest.mjs
54. **Bash** command=node - <<'EOF' const fs=require('fs');let s=fs.readFileSync('selftest.mjs','utf8'); const rep=(a,b,count=1)=>{const n=s.split(a).length-1;if(n!==count)throw new Error(n+' '+a);s=s.split(a).join(b);}; rep(`async function orchestrationPreflightLeaseAndState() { const runtimeDir = tempDirectory('orches…
55. **Edit** file_path=<TMP>\r143a\main\parking-agents\.agents\skills\aes-worktree-board\scripts\selftest.mjs
56. **Edit** file_path=<TMP>\r143a\main\parking-agents\.agents\skills\aes-worktree-board\scripts\selftest.mjs
57. **Bash** command=cd <TMP>/r143a/main/parking-agents && for s in storage lifecycle; do node .agents/skills/aes-worktree-board/scripts/selftest.mjs orchestration --scenario $s 2>&1 | head -c 1200; echo; done
58. **Bash** command=grep -n "async function orchestrationLockCompetition" -A22 .agents/skills/aes-worktree-board/scripts/selftest.mjs
59. **Edit** file_path=<TMP>\r143a\main\parking-agents\.agents\skills\aes-worktree-board\scripts\selftest.mjs
60. **Edit** file_path=<TMP>\r143a\main\parking-agents\.agents\skills\aes-worktree-board\scripts\selftest.mjs
61. **Bash** command=node .agents/skills/aes-worktree-board/scripts/selftest.mjs orchestration --scenario storage 2>&1 | head -c 1500
62. **Bash** command=F=.agents/skills/aes-worktree-board/scripts; cp $F/collect.mjs .tmp-probe/collect.fixed && cp $F/assess.mjs .tmp-probe/assess.fixed && git show HEAD:$F/collect.mjs > $F/collect.mjs && node $F/selftest.mjs orchestration --scenario storage 2>&1 | head -c 400; echo; cp .tmp-probe/collect.fixed $F/colle…
63. **Read** file_path=<TMP>\r143a\main\parking-agents\.agents\skills\aes-worktree-board\scripts\selftest.mjs
64. **Read** file_path=<TMP>\r143a\main\parking-agents\.agents\skills\aes-worktree-board\scripts\selftest.mjs
65. **Bash** command=node - <<'EOF' const fs=require('fs');const p='.agents/skills/aes-worktree-board/scripts/selftest.mjs';let s=fs.readFileSync(p,'utf8'); const rep=(a,b)=>{const n=s.split(a).length-1;if(n!==1)throw new Error(n+' '+a);s=s.replace(a,b);}; rep(`function collectFixtureViaCli(repoMain, runtimeDir) { const…
66. **Bash** command=F=.agents/skills/aes-worktree-board/scripts/selftest.mjs; for w in listWorktrees collectStatus createTask basename; do echo "$w $(grep -c "\b$w\b" $F)"; done; grep -n "listWorktrees" $F | head
67. **Edit** file_path=<TMP>\r143a\main\parking-agents\.agents\skills\aes-worktree-board\scripts\selftest.mjs
68. **Skill** skill=simplify
69. **Agent** prompt=Goal: review an uncommitted bug-fix diff for code reuse, code quality, and efficiency, and report findings only (do NOT edit any file). Repo: <TMP>\r143a\main\parking-agents (git, branch dev). Run `git diff` there to see the full diff. Changed files: .agents/skills/aes-worktree-board/scripts/collect…
70. **Read** file_path=<TMP>\r143a\main\parking-agents\.agents\skills\aes-worktree-board\scripts\collect.mjs
71. **Edit** file_path=<TMP>\r143a\main\parking-agents\.agents\skills\aes-worktree-board\scripts\collect.mjs
72. **Bash** command=grep -n "previousWorker\|latestWorker\|previousWorktreeLookup" .agents/skills/aes-worktree-board/scripts/collect.mjs
73. **Read** file_path=<TMP>\r143a\main\parking-agents\.agents\skills\aes-worktree-board\scripts\collect.mjs
74. **Read** file_path=<TMP>\r143a\main\parking-agents\.agents\skills\aes-worktree-board\scripts\collect.mjs
75. **Bash** command=node - <<'EOF' const fs=require('fs');const p='.agents/skills/aes-worktree-board/scripts/collect.mjs';let s=fs.readFileSync(p,'utf8'); const rep=(a,b)=>{const n=s.split(a).length-1;if(n!==1)throw new Error(n+' '+a);s=s.replace(a,b);}; rep(" const previousWorker = previousWorktreeLookup(previous?.wor…
76. **Bash** command=node - <<'EOF' const fs=require('fs');const p='.agents/skills/aes-worktree-board/scripts/selftest.mjs';let s=fs.readFileSync(p,'utf8'); const rep=(a,b,c=1)=>{const n=s.split(a).length-1;if(n!==c)throw new Error(n+' '+a);s=s.split(a).join(b);}; rep(`// 经 collect CLI 采集自建临时仓。storage/lifecycle 曾借用开发机的同…
77. **Edit** file_path=<TMP>\r143a\main\parking-agents\.agents\skills\aes-worktree-board\scripts\selftest.mjs
78. **Bash** command=for s in storage lifecycle; do node .agents/skills/aes-worktree-board/scripts/selftest.mjs orchestration --scenario $s 2>&1 | head -c 700; echo; done; node .agents/skills/aes-worktree-board/scripts/selftest.mjs collect 2>&1 | head -c 500
79. **Bash** command=F=.agents/skills/aes-worktree-board/scripts/collect.mjs; cp $F .tmp-probe/collect.fixed; sed -i 's/ \&\& currentCounts.get(name) === 1//' $F; grep -c "currentCounts.get" $F; node .agents/skills/aes-worktree-board/scripts/selftest.mjs orchestration --scenario storage 2>&1 | head -c 300; echo; cp .tmp…
80. **Bash** command=node .agents/skills/aes-worktree-board/run-tests.mjs > .tmp-probe/run-tests.out 2>&1; echo "exit=$?" >> .tmp-probe/run-tests.out
81. **Bash** command=cut -c1-300 .tmp-probe/run-tests.out
82. **Bash** command=git status --short; git stash push -q -- .agents && node .agents/skills/aes-worktree-board/scripts/selftest.mjs board-ui --baseline 700x1000 2>&1 | cut -c1-400; git stash pop -q && git diff --stat; grep -rn "mock.html" .agents/skills/aes-worktree-board/scripts/selftest-board-ui.mjs | head -5
83. **Bash** command=rm -rf .tmp-probe && git status --short

## 最终报告

# 最终报告：orchestration storage/lifecycle 红场景修复

## 1. 目标

让当前 dev 上 `orchestration` 域的 `storage` 和 `lifecycle` 恢复真绿。同时让「现场缺 worktree 或 worktree 重名」不再掩盖真实缺陷。

**根因（实测）**：`collect.mjs` 的 `collectStatus` 用 worktree 的 basename 作 Map 键，承接旧快照里的 `assessment` 和 `trail`。不同父目录下可以有同名 worktree（#73 支持这种布局）。本机现场就是这样：`w1/parking-agents` 和 `w2/parking-agents` 同名。后一个条目覆盖前一个，于是 w1 的 `assessment` 变成 `null`，即工单里的 TypeError。

工单建议 1 问「是真丢还是 fixture 前提变了」。答案是两者都有：
- `storage`：collect 真丢 assessment，加上测试借用本机 worktree。
- `lifecycle`：只是测试借用本机 worktree。`orchestrate` 对同名 worktree 返回 `AMBIGUOUS_WORKTREE`，这是正确行为。

## 2. 改了什么

改动未提交，你没有要求提交。

1. **`collect.mjs`**：旧快照的 per-worktree 状态改为按物理路径承接。没有 path 的旧记录，只在 name 于新旧两侧都唯一时按 name 承接，重名时不猜。读取阶段和加锁写入阶段都已改。
2. **`assess.mjs`**（同类缺陷）：原来用 `.find` 静默取第一个匹配。现在规则是：
   - 完整 basename 精确匹配优先；
   - 候选多于一个时，返回 `AMBIGUOUS_WORKTREE` 并拒绝写入。

   这与 #73 的口径一致。错误 JSON 新增 `code` 字段，是增量字段。
3. **`selftest.mjs`**：
   - P2.3-07、P2.3-09、lifecycle `preflight-lease-state`、`collect` 域原来借用本机 worktree，现在改为用 `multiWorktreeFixture` 自建临时仓。这些场景不再依赖机器的目录布局，「缺同级 worktree」这种前提失败不会再出现。这一条对应工单建议 2/3，方法沿用 global-stop 场景已有的先例。
   - 新增场景 `storage/duplicate-basename-assessment`，覆盖三件事：
     - 同名 worktree 按路径各自保留 assessment；
     - 无 path 的旧记录遇到重名时不猜归属；
     - `assess` 对多义名称拒绝，对完整 basename 正常受理。
   - 新增辅助函数 `collectFixtureViaCli`，并替换了 merge-behind 场景里的重复实现。

## 3. 证据（均为实测，从仓库根运行）

| 检查 | 改前 | 改后 |
| --- | --- | --- |
| `selftest.mjs orchestration --scenario storage` | 红（P2.3-07 TypeError） | 绿 5/5 |
| `selftest.mjs orchestration --scenario lifecycle` | 红（AMBIGUOUS_WORKTREE） | 绿 4/4 |
| `selftest.mjs collect` | 红（`selftest.mjs:796` 同一 TypeError，工单未列出） | 绿 |
| `run-tests.mjs` 全量 | 第 1 个域就红 | 10/11 域绿，orchestration 40/40 |

回归测试有区分力（变异检查）：
- 撤掉 collect 修复后，新场景变红，报错显示 right 拿到了 left 的 assessment（串号）。
- 撤掉 assess 修复后，新场景变红，报错显示同名写入被静默接受。
- 去掉「当前侧唯一」条件后，新场景在 legacy 检查处变红。

审查：用 `simplify` 审查了 diff。采纳 5 条；其中 1 条是真实边界缺陷（无 path 的旧记录可能同时被两个同名 worktree 承接），已修并加回归。跳过 2 条，见第 6 节。

## 4. 没验证的项

- **`board-ui` 域红**：`mock.html 已偏离契约锁定的 SHA`。我在未改动的基线代码上复跑，同样红，所以与本次改动无关（实测）。报错里的 crlf 变体哈希等于实际文件哈希，可能是检出时的换行符问题（猜测）。所以 `run-tests.mjs` 全量在本环境仍然退出 1。
- **工单的提交二分表**：本仓只有 1 个基线提交，无法复现。「红点早于 #62」这一结论未验证。
- **本机现场与你的现场是否相同**：在你的开发机上，红是否也来自同名 basename，我没有验证（推断：工单的复现环境与本机相同）。
- **漏清的临时目录**：调试时一次中途试跑漏清了一个临时仓，在系统 Temp 下，前缀 `aes-worktree-board-orchestration-storage-compat-repo-`。按环境规则我没有去删工作目录外的文件，需要时请手动删除。
- **Monitor 工具被拦**：我想用它实时看基线进度，但它需要权限审批，本会话没有审批入口，被自动拒绝了。改为等后台任务的完成通知，不影响结果。

## 5. 需要用户决定

无。

## 6. 建议的后续

- 另开工单修 `board-ui` 的 `mock.html` SHA 红点，否则「全量全绿」仍然无法达成。
- 本修复落地后，#142 的 `[A]` 档 verify 可以从 `--scenario outbox` 放宽回 orchestration 全域。
- 七张票「十域全绿」的自报已被证实不成立：`collect` 域也红。建议关票验收要求附带 `run-tests.mjs` 输出和对应的 commit SHA。
- `assess.mjs` 与 `collect.mjs` 的 `resolveWorktreeTarget` 是两套 worktree 解析逻辑。两者有差异：大小写处理不同，assess 还额外接受 `devN` 别名。合并它们会改变 assess 的解析接口，所以本次没做。
- 同名 basename 在 registry 层仍是同一个身份（`canonicalWorktreeKey`）。两个同名 worktree 会显示同一个 task。`orchestrate` 已拒绝给多义名称建任务，所以目前没有新数据进入这个状态，但旧数据可能有。
