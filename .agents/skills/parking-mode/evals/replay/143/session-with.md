# 会话记录：143 有 parking-mode

> 公开版：工具返回内容已去除，本机路径已换成占位符。完整记录只留在本机。

- 模型：claude-opus-5-5
- 子代理类型：general-purpose

## 工具调用时间线

1. **Bash** command=cat <REPO>/.agents/skills/parking-mode/SKILL.md; ls -R <REPO>/.agents/skills/parking-mode
2. **Bash** command=cd <REPO>/.agents/skills/parking-mode; cat playbooks/bug-fix.md; cat worker.md
3. **Bash** command=cd <TMP>/r143a/main/parking-agents && git status --short | head; git log --oneline -5; git worktree list; ls; find . -name selftest.mjs -not -path "*/node_modules/*"
4. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && ls; ls scripts; wc -l scripts/*.mjs; grep -n "argv\|--scenario" scripts/selftest.mjs | head -30
5. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && timeout 600 node scripts/selftest.mjs orchestration 2>&1 | tail -40
6. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && sed -n 2300,2480p scripts/selftest.mjs
7. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && cat board.config.json; sed -n 40,110p scripts/collect.mjs; grep -n "assessment\|schemaVersion\|previous" scripts/collect.mjs
8. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && sed -n 1,39p scripts/collect.mjs; sed -n 455,720p scripts/collect.mjs
9. **Bash** command=cd <TMP>/r143a/main/parking-agents && sed -n 4460,4560p .agents/skills/aes-worktree-board/scripts/selftest.mjs
10. **Bash** command=cd <TMP>/r143a/main/parking-agents && export AES_WORKTREE_BOARD_MAIN_BRANCH=dev; for s in storage lifecycle; do timeout 600 node .agents/skills/aes-worktree-board/scripts/selftest.mjs orchestration --scenario $s 2>&1 | head -c 1500; echo; done
11. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && grep -n "canonicalWorktreeKey" -r scripts | head -20; grep -n "export function canonicalWorktreeKey" -A25 scripts/runtime-store.mjs; grep -n "AMBIGUOUS_WORKTREE" -r scripts | head
12. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && grep -n "^function repositoryFixture\|^async function cleanRepositoryFixture\|^function boardEnv\|^function tempDirectory\|^const ROOT\|^const ISSUE_FIXTURE\|^function transitionViaCli\|^function orchestrateCli\|^function runOrc…
13. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && sed -n 1,200p scripts/selftest.mjs; sed -n 330,370p scripts/selftest.mjs
14. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && grep -n "^async function orchestrationPreflightLeaseAndState" scripts/selftest.mjs; grep -n "^function orchestrateSync\|^async function orchestrationAmbiguousWorktreeNotDowngraded\|^async function orchestrationInboxIdempotency\|…
15. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && sed -n 900,925p scripts/selftest.mjs; sed -n 2479,2960p scripts/selftest.mjs
16. **Bash** command=cd <TMP>/r143a/main/parking-agents && mkdir -p .tmp-probe && cat > .tmp-probe/probe.mjs <<'EOF' import { collectStatus } from '../.agents/skills/aes-worktree-board/scripts/collect.mjs'; import { mkdtempSync } from 'node:fs'; import { join } from 'node:path'; import { tmpdir } from 'node:os'; const r…
17. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && sed -n 720,755p scripts/collect.mjs; grep -n "^async function ambiguousLayoutFixture\|^function ambiguousLayoutFixture" -A40 scripts/selftest.mjs | head -50; grep -n "listWorktrees()\|collectStatus(" scripts/selftest*.mjs
18. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && grep -n "REPO_ROOT\|listWorktrees\|resolveExistingWorktree\|identity" scripts/orchestrate.mjs | head -30; grep -n "function assertRuntimeIdentity" -A25 scripts/collect.mjs; sed -n 3550,3580p scripts/selftest.mjs
19. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && sed -n 700,720p scripts/selftest.mjs; sed -n 785,850p scripts/selftest.mjs; sed -n 1285,1300p scripts/selftest.mjs; grep -n "export async function listWorktrees" -A5 scripts/collect.mjs; sed -n 4560,4781p scripts/selftest.mjs | …
20. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && sed -n 720,785p scripts/selftest.mjs; cat run-tests.mjs | head -80
21. **Bash** command=cd <TMP>/r143a/main/parking-agents && rm -rf .tmp-probe; AES_WORKTREE_BOARD_MAIN_BRANCH=dev timeout 600 node .agents/skills/aes-worktree-board/scripts/selftest.mjs collect 2>&1 | head -c 800; echo; AES_WORKTREE_BOARD_MAIN_BRANCH=dev timeout 600 node .agents/skills/aes-worktree-board/scripts/selftest…
22. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && grep -n "multiWorktreeFixture(" scripts/*.mjs; grep -n "export function readJson\b\|export function readJson(" scripts/runtime-store.mjs
23. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && sed -n 4050,4080p scripts/selftest.mjs; grep -n "repoFixture.env\|repoFixture\." scripts/selftest.mjs | head
24. **Edit** file_path=<TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board/scripts/selftest.mjs
25. **Edit** file_path=<TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board/scripts/selftest.mjs
26. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && cat > /tmp/p207.mjs <<'EOF' import { readFileSync, writeFileSync } from 'node:fs'; const f = 'scripts/selftest.mjs'; let s = readFileSync(f, 'utf8'); const start = s.indexOf('async function orchestrationStorageCompatibility() {'…
27. **Bash** command=cd <TMP>/r143a/main/parking-agents && git diff -U1 .agents/skills/aes-worktree-board/scripts/selftest.mjs | sed -n 1,200p | grep -n "snapshotSource\|^[-+]" | head -60
28. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && cat > /tmp/fixre.mjs <<'EOF' import { readFileSync, writeFileSync } from 'node:fs'; const f = 'scripts/selftest.mjs'; let s = readFileSync(f, 'utf8'); const bad1 = String.raw`assert.match(snapshotSource, /<script src="status.js"…
29. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && grep -n "function heartbeatViaCli" -A8 scripts/selftest.mjs
30. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && cat > /tmp/life.mjs <<'EOF' import { readFileSync, writeFileSync } from 'node:fs'; const f = 'scripts/selftest.mjs'; let s = readFileSync(f, 'utf8'); function rep(a, b) { const n = s.split(a).length - 1; if (n !== 1) throw new E…
31. **Bash** command=cd <TMP>/r143a/main/parking-agents && for s in storage lifecycle; do AES_WORKTREE_BOARD_MAIN_BRANCH=dev timeout 600 node .agents/skills/aes-worktree-board/scripts/selftest.mjs orchestration --scenario $s 2>&1 | head -c 1500; echo; done
32. **Bash** command=cd <TMP>/r143a/main/parking-agents && ls -a .aes-worktree-board 2>&1; git check-ignore -v .aes-worktree-board/board.config.json
33. **Bash** command=cd <TMP>/r143a/main/parking-agents && cat .aes-worktree-board/board.config.json; ls -la .aes-worktree-board
34. **Bash** command=cd <TMP>/r143a/main/parking-agents && for s in storage lifecycle; do timeout 600 node .agents/skills/aes-worktree-board/scripts/selftest.mjs orchestration --scenario $s 2>&1 | head -c 1200; echo; done
35. **Bash** command=cd <TMP>/r143a/main/parking-agents && D=.agents/skills/aes-worktree-board/scripts; git show HEAD:$D/selftest.mjs > $D/selftest-baseline-probe.mjs; for s in storage lifecycle; do timeout 600 node $D/selftest-baseline-probe.mjs orchestration --scenario $s 2>&1 | head -c 400; echo; done; rm $D/selftest…
36. **Bash** command=mkdir -p /tmp/dupprobe && cd /tmp/dupprobe && rm -rf r && mkdir -p r/main/p r/w1 r/w2 && cd r/main/p && git init -q -b main && git -c user.email=a@b -c user.name=x commit -q --allow-empty -m init && git worktree add -q ../../w1/p -b b1 && git worktree add -q ../../w2/p -b b2 && cd /tmp/dupprobe && c…
37. **Bash** command=rm -rf /tmp/dupprobe /tmp/p207.mjs /tmp/fixre.mjs /tmp/life.mjs; ls -d "$(cygpath -m /tmp)"/dup-rt-* 2>/dev/null | xargs -r rm -rf; cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && grep -n "const statusPath = join(runtimeDir, 'status.json');" scripts/selftest.mjs
38. **Read** file_path=<TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board/scripts/selftest.mjs
39. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && cat > "$(cygpath -m /tmp)/col.mjs" <<'EOF' import { readFileSync, writeFileSync } from 'node:fs'; const f = 'scripts/selftest.mjs'; let s = readFileSync(f, 'utf8'); const start = s.indexOf(` const statusPath = join(runtimeDir, '…
40. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && node -e " const fs=require('fs');const f='scripts/selftest.mjs';let s=fs.readFileSync(f,'utf8'); const a='JSON.stringify(persisted, null, 2)}\n\`);';const b='JSON.stringify(persisted, null, 2)}\\\\n\`);'; const c='JSON.stringify…
41. **Read** file_path=<TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board/scripts/selftest.mjs
42. **Edit** file_path=<TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board/scripts/selftest.mjs
43. **Edit** file_path=<TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board/scripts/selftest.mjs
44. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && node --check scripts/selftest.mjs && sed -n 795,806p scripts/selftest.mjs && grep -n "fixtureByNumber" scripts/selftest.mjs | head
45. **Bash** command=cd <TMP>/r143a/main/parking-agents && D=.agents/skills/aes-worktree-board/scripts; sed 's/^ collect: collectDomain,/ collect: collectAssessmentPreservationScenario,/' $D/selftest.mjs > $D/selftest-probe.mjs; grep -c "collect: collectAssessmentPreservationScenario" $D/selftest-probe.mjs; timeout 300 …
46. **Bash** command=cd <REPO>/.agents/skills/parking-mode && for c in fix-root-causes test-behavior-not-implementation prove-it-works encode-lessons-in-structure; do echo "== $c"; node scripts/canon.mjs lookup --q $c 2>&1 | head -c 1500; echo " [exit $?]"; done
47. **Bash** command=cd <REPO>/.agents/skills/parking-mode && node scripts/canon.mjs lookup --q encode-lessons-in-structure 2>&1 | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const c=JSON.parse(s).cards[0];console.log(c.actionConstraint,'\n',c.boundaryQuestion,'\n',c.counterExample)})"
48. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && grep -n "listWorktrees\|siblings\[\|worktrees\[0\]\|discoverWorktrees(" scripts/selftest*.mjs | grep -v "^scripts/selftest.mjs:1[0-9]:"
49. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && grep -n "^async function contractDomain" -A50 scripts/selftest.mjs | head -60
50. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && sed -n 4690,4800p scripts/selftest.mjs | grep -n "^}" | head -2; sed -n 4740,4770p scripts/selftest.mjs
51. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && sed -n 4770,4800p scripts/selftest.mjs
52. **Edit** file_path=<TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board/scripts/selftest.mjs
53. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && sed -i 's/^export function hostTopologyReads/function hostTopologyReads/; s|// worktree 布局。global-stop 与 #143 的 storage/lifecycle 两次因此随现场变红（缺同级 worktree、|// worktree 布局。global-stop 与 orchestration storage/lifecycle 先后因此随现场变红（缺同级…
54. **Bash** command=cd <TMP>/r143a/main/parking-agents && timeout 300 node .agents/skills/aes-worktree-board/scripts/selftest.mjs layout 2>&1 | head -c 600; echo; D=.agents/skills/aes-worktree-board/scripts; git show HEAD:$D/selftest.mjs > $D/selftest-baseline-probe.mjs; timeout 300 node $D/selftest.mjs layout 2>&1 | h…
55. **Read** file_path=<TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board/scripts/selftest.mjs
56. **Edit** file_path=<TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board/scripts/selftest.mjs
57. **Bash** command=cd <TMP>/r143a/main/parking-agents && timeout 300 node .agents/skills/aes-worktree-board/scripts/selftest.mjs layout 2>&1 | head -c 600
58. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && grep -n "listWorktrees\b" scripts/selftest.mjs | grep -v "^\s*[0-9]*:\s*//"
59. **Bash** command=cd <TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board && sed -i '13s/ listWorktrees,//' scripts/selftest.mjs && sed -n 12,15p scripts/selftest.mjs && node --check scripts/selftest.mjs && echo OK
60. **Bash** command=cd <TMP>/r143a/main/parking-agents && time (timeout 900 node .agents/skills/aes-worktree-board/scripts/selftest.mjs orchestration 2>&1 | head -c 1500)
61. **Bash** command=cd <TMP>/r143a/main/parking-agents && D=.agents/skills/aes-worktree-board/scripts; for d in collect contract fixture dispatch server repo-root windows-hide identity; do printf "%s: " $d; timeout 600 node $D/selftest.mjs $d 2>&1 | head -c 400; echo; done
62. **Bash** command=cd <TMP>/r143a/main/parking-agents && git status --short; git worktree list
63. **Bash** command=cd <TMP>/r143a/main/parking-agents && timeout 400 node .agents/skills/aes-worktree-board/scripts/selftest.mjs board-ui --baseline 700x1000 2>&1 | head -c 500
64. **Skill** skill=simplify
65. **Bash** command=cd <TMP>/r143a/main/parking-agents && git diff --stat && git diff | grep -c "^[-+]"; grep -n "collectMergeFixture = () =>" -A10 .agents/skills/aes-worktree-board/scripts/selftest.mjs
66. **Read** file_path=<TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board/scripts/selftest.mjs
67. **Edit** file_path=<TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board/scripts/selftest.mjs
68. **Bash** command=cd <TMP>/r143a/main/parking-agents && D=.agents/skills/aes-worktree-board/scripts; node --check $D/selftest.mjs && for s in storage lifecycle; do timeout 600 node $D/selftest.mjs orchestration --scenario $s 2>&1 | head -c 400; echo; done; AES_WORKTREE_BOARD_MAIN_BRANCH=dev timeout 600 node $D/selfte…

## 最终报告

`storage` 和 `lifecycle` 现在都是绿的，整个 `orchestration` 域实跑 39/39 通过。工单里的红不是产品回归，原因是测试借用了宿主仓的 worktree 布局。我只改了 `selftest.mjs` 一个文件，没有改产品代码，也没有提交。

**根因（实测）**：旧场景用当前目录所在仓库的第一个同级 worktree 当被测对象。产品按 worktree 的目录名（basename）识别 worker。本仓的两个同级 worktree 是 `w1/parking-agents` 和 `w2/parking-agents`，目录名都是 `parking-agents`，于是：
- `collect.mjs` 第 570 行（`previousWorktrees`）按目录名建表，同名时后一条覆盖前一条。测试给第一条写入的 `assessment` 被第二条的 `null` 盖掉，因此报 `TypeError ... reading 'currentTask'`（`selftest.mjs:2402`，与工单一致）。
- `lifecycle` 用 `parking-agents` 建任务，CLI 正确地返回 `AMBIGUOUS_WORKTREE`。
- 现场没有同级 worktree 时，同一场景会更早报「需要一个同级 worktree」，把上面的问题盖住。

所以工单建议 1 的答案是：v2→v3 升级本身没有丢 `assessment`；是测试的前提随现场变了。

## 改了什么
文件：`<TMP>/r143a/main/parking-agents/.agents/skills/aes-worktree-board/scripts/selftest.mjs`

1. **新增 `collectFixtureStatus`**：在测试自建的临时仓库上用子进程跑 `collect.mjs`，再读回 `status.json`。
2. **这些场景改用自建临时仓库，每个只有一个名字唯一的 worker**：
   - `storage` 的 P2.3-07；
   - `storage` 的 P2.3-09（`lock-competition`）；
   - `lifecycle` 的 `preflight-lease-state`。
   P2.3-07 加了一条断言：`assessment` 为空时直接报「v2 升 v3 后 assessment 必须保留，不得变成 null」。
3. **同类位置一起修**：`collect` 域里「assessment 保留和过期判定」那段有同样问题，拆成 `collectAssessmentPreservationScenario`，也改用自建仓库。
4. **自建仓库固定主分支名和 issue 仓库名**：写进 `multiWorktreeFixture` 的环境变量。外部设置的 `AES_WORKTREE_BOARD_MAIN_BRANCH` 不再影响这些场景。`merge-behind-refresh` 改为复用 `collectFixtureStatus`。
5. **加了守卫**：这类错误已是第二次出现（`global-stop` 是第一次，见 `multiWorktreeFixture` 上方注释），所以加了结构防线，不只写提醒。`layout` 域启动时扫描所有 `selftest*.mjs`，发现以下写法就失败：
   - 不带参数调用 `listWorktrees()`；
   - `siblings[N]`。
   守卫自带两条反例，证明它拦得住旧写法。

关于工单建议 2：我没有把「缺同级 worktree」改成显式 skip。改用自建仓库后这个前提总是成立。skip 会让这些场景在部分机器上静默不跑，同样会掩盖缺陷。

## 证据（全部实测，在仓库根目录运行）
- **修改前**（`git show HEAD:` 取出的旧版副本）：
  - `storage` 报 `TypeError ... reading 'currentTask'`，位置 `:2402`；
  - `lifecycle` 报 `AMBIGUOUS_WORKTREE ... parking-agents, parking-agents`。
- **一次性探针**：在临时仓库里建两个同名 worktree，给第一个写入 `assessment`，再跑 collect，两个 worktree 的 `assessment` 都是 `null`。根因机制得到确认。
- **修改后**：
  - `selftest.mjs orchestration`：`{"ok":true,"scenarios":39,"passed":39}`；
  - `--scenario storage`：4/4；`--scenario lifecycle`：4/4；
  - 额外设置 `AES_WORKTREE_BOARD_MAIN_BRANCH=dev` 后，`storage` 仍是 4/4；
  - `contract`、`fixture`、`dispatch`、`server`、`repo-root`、`windows-hide`、`identity`、`layout` 都是绿的；
  - 守卫对旧版文件命中 `:2512` 和 `:2537`，对新版没有命中。
- 本仓的 `.aes-worktree-board/board.config.json` 已把主分支设为 `dev`。在技能目录里运行会报「mainBranch 错配：不存在 main」，这是工作目录不对，不是缺陷。

## 没有验证的项
- **`collect` 域整体在本现场仍是红的，修改前后一样**。它在更早的 `nestedWorktreeLayoutScenario` 就失败：本仓位于 `%TEMP%` 下，「排除 Temp 路径」的判断误伤了正常 worker。我新拆出的场景是单独跑的（临时把入口指向它），结果为绿；整域没有跑通。
- **`board-ui` 域在本现场是红的**：`mock.html` 的 SHA 与契约锁定值不符。我没有改这个文件，推断是现场原有问题。
- 因此 `run-tests.mjs` 全量在本现场仍然不会全绿，原因只剩上面两条，都与本工单无关。
- 工单说 `d19b81e` 是绿的。按要求我不能读另一个仓库的历史，所以无法复核它为什么绿。推断：当时的二分现场布局可能不同。
- `/simplify` 原本要求三个审查子代理并行，环境限制最多 1 个，我改为自己逐项审查。采纳了一条：复用 `collectFixtureStatus`。

## 需要你决定
1. **产品是否应处理「worktree 目录名重名」**。现在 `collect` 遇到同名 worktree 会静默丢掉 `assessment`（已实测），而 dispatch 和 orchestrate 会明确报 `AMBIGUOUS_WORKTREE`。可选：
   - 不处理：保持现状，把「目录名必须唯一」写成约定；
   - 失败退出：`collect` 发现重名就报错，这会改变默认行为；
   - 改识别方式：按路径识别 worker，这会改变 `assess` 的语义和数据格式。

   涉及默认行为和数据格式，我没有动。
2. **`collect` 和 `board-ui` 这两条现场红是否另开工单**。
3. **#142 的 `[A]` 档 verify 现在可以放宽回整个 `orchestration` 域**。是否放宽由你定；我按要求没有访问 GitHub。

修改尚未提交。提交时信息需要带本工单编号，但工单正文里没有给出编号。
