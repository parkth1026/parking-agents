# 输出对照流程

只在 `SKILL.md` 第 6 步决定需要对照时读本文件。模型与推理强度配置见 `references/eval-models.md`。外部证据按 `references/evidence.md` 预检并分发。要验证文档修改的质量增益时，按该文件「质量假设」绑定风险、断言和比较组。

本文路径和命令均以本技能（Creator）目录为基准。

评测结果默认放 skills 祖先父级的 `evals/<技能名>-workspace/`（向上找 skills 祖先，任意嵌套深度）；workspace 在技能扫描根之外，评测产物/夹具里出现再多的 `SKILL.md` 也不会被宿主识别成技能。workspace 是 scratch、不入库（.gitignore 已忽略）——持久评测依据住技能目录，clean 前先把成绩沉淀进去。若显式沿用扫描根内的旧 workspace，跑完 iteration 要用 `check-shadow-skills` 复查产物有没有冒充技能。按迭代组织（`iteration-1/`、`iteration-2/`…），每个测试用例一个 `eval-<描述性名>/` 目录。目录随用随建，不要预先全铺。

## 6.1 解析低成本 profile，分批 spawn run

评测配置叫 **gate**（= 产物目录名）。只跑 `SKILL.md` 第 6 步选定的组。运行 `node scripts/resolve-eval-profile.mjs --host <codex|claude> --output <iteration-dir>/eval-profile.resolved.json` 解析随包 `economy`。「严格测试」提高验收强度，模型仍用默认值。只有显式选择 `strict` profile 才需指定模型。模型不可用时继续本地检查。模型和宿主通道细则见 `references/eval-models.md`。

先运行 `node scripts/plan-eval-batches.mjs --kind output --items <eval数> --group-size <gate数>`，逐批按计划 spawn。全局硬上限 4、不自适应；同一 eval 的各 gate 是不可拆比较组，gate 超 4 失败关闭。收完 timing 与产物再发下一批，别先跑 with 再补 baseline。

带技能 run 的 prompt 模板：

```
执行这个任务：
- 技能路径: <path-to-skill>
- 任务: <eval prompt>
- 输入文件: <有则列出，无则 "none">
- 产物保存到: <workspace>/iteration-<N>/eval-<名>/<gate>/run-1/outputs/
- 要保存的产物: <用户关心的东西，如 "最终的 .docx 文件">
- 完成标记: 全部产物与验证完成后，最后写 outputs/completion.json，内容为 {"status":"complete"}
- 沙箱纪律: 仅可读写本 run 目录，workspace 其余内容（其他轮次产物、评分器、技能快照）禁读禁写
```
headless run 传 `--completion-file outputs/completion.json`；launcher 等标记稳定并给 15 秒退出宽限，避免产物已完成但 Agent 收尾不退出被误判 TIMEOUT。没有标记仍以进程退出为准。

沙箱纪律一行不得省略：without_skill 臂一旦读到 workspace 里其他轮次的评分器或技能快照，就等于提前知道判罚口径、借用被测技能的工具——基线被污染，delta 失真（karpathy 技能 iteration-8/13 两次实证）。评分侧对 without 臂 process-log 抽查 `grader|snapshot|评分方式` 关键词，发现借用痕迹该臂判罚标注污染、不计入 won-lost 依据。

目录布局对齐聚合器口径：`<config>/run-<K>/outputs/`（run 序号从 1 起，同一 eval 重跑多个 run 时递增）——聚合器只认 `run-<数字>` 子目录，产物直接放 `<config>/outputs/` 会收不到。重要轮次（发版验收、疑似 flaky 的 eval）可在同一 eval 下同轮追加 `run-2` 再跑一臂，聚合器自动池化多 run 统计——同轮方差不用等跨轮才看见。

不带技能的 gate（如 `without_skill`）：同 prompt 去掉「技能路径」一行，产物存对应 gate 目录。改进既有技能的 `old_skill` gate 用改动前快照：`node scripts/snapshot-skill.mjs <技能目录> [<workspace>]`（workspace 缺省为 skills 祖先父级的 `evals/<技能名>-workspace`；快照目录 `skill-snapshot`，已占用自动递增）。脚本会把快照里的 `SKILL.md` 改名 `SKILL.md.bak`——技能扫描器按 `SKILL.md` 文件名认技能，若 workspace 沿用扫描根内的旧同级位置，快照里留活的 `SKILL.md` 会冒出同名双技能、污染触发评测的技能清单；新缺省位置虽在扫描根外，改名仍是双保险。别徒手复制目录造快照。old_skill run 的「技能路径」填快照目录，prompt 注明技能文档读 `SKILL.md.bak`，产物存 `old_skill/run-1/outputs/`。怀疑技能清单混进了快照/评测产物冒充的技能时，运行 `node scripts/check-shadow-skills.mjs <扫描根>` 复查。

每个 eval 目录写 `eval_metadata.json`（断言可先空，见 6.2）：

```json
{
  "prompt": "用户任务原话",
  "assertions": [ { "name": "表格覆盖全部日志文件", "type": "manual", "ac": "AC-1" } ]
}
```

断言的 `ac` 字段**可选**：引用本技能 `references/design.md` 验收条件表的编号（AC-N），建立「评测断言 ↔ 设计验收」的追溯链——SKILL.md 怎么迭代，设计锚点不动，评测始终有据可依。不带 `ac` 的断言照常合法（老技能零迁移），评分器不因缺 `ac` 拒绝。

给 eval 起描述性名字（`eval-日志归类表格`，不是 `eval-0`），目录名同名。本轮改过 prompt 的 eval 都要重新写 metadata，别沿用上轮的。

## 6.2 评分前核对断言

运行前确定共同断言。运行中可补录已确定的判据。看过产物后新增的判据只用于探索或下一轮。好断言名字能在评测页上一眼懂；断言只考**任务本质**——计数、归并、正确性、prompt 明确承诺的输出形态；被测技能的私有输出契约（固定列数、私有格式）不进基线断言：对照组没读过技能，按其私有格式判罚会系统性夸大 with_skill 优势（要验契约时单列为 with_skill 的附加检查）。主观技能别硬上断言，走人工评审。**既有技能没有 `references/design.md` 时，先按 init 的四节模板补建骨架、填出本轮能引用的验收条件，再起草断言。**写回 `eval_metadata.json`。断言**引用 design.md 的 AC 编号**：能在 `references/design.md` 验收条件表里找到出处的断言，标上 `ac` 字段（如 `"ac": "AC-1"`）——评分与后续迭代都能追溯「这条断言当初为什么存在」。空断言集合法（grader 会在 eval_feedback 里点名「无区分度」）。

## 6.3 run 完成通知到达：立刻抓 timing

每个 subagent 完成通知里带 `total_tokens` 与 `duration_ms`——这是唯一捕获机会，事后不可恢复。通知一条处理一条，写进该 run 目录的 `timing.json`：

```json
{ "total_tokens": 48213, "duration_ms": 137000 }
```

数值拿不到就写 `null`（聚合器会跳过并计入 skipped；若本轮某项 timing 全部缺失，会在 `benchmark.json`/终端显著告警，统计保持「未测量」而不是伪造为 0）。

通知到达时同时核对**产物已落盘**——该 run 的 `outputs/` 有文件、任务要求的关键产物存在。空产物是执行臂故障（agent 报完成但没写盘），不是技能回归：先纠偏续跑或重跑该臂补齐，再进评分；纠偏产生的 timing 按各段累计。

## 6.4 评分与聚合

1. **评分**：先用 `node scripts/plan-eval-batches.mjs --kind grader --items <run数>` 规划，再 spawn grader subagent（读 `agents/grader.md`）逐断言对照产物，把 `grading.json` 写进每个 run 目录。同批最多 4 个；可编程验证的断言写脚本判。
2. **聚合**：

   ```bash
   node scripts/aggregate-benchmark.mjs <workspace>/iteration-<N> --skill-name <技能名> [--history <技能目录>]
   ```

   产出 `benchmark.json` + `benchmark.md`：pass_rate/time_ms/tokens 的 mean±stddev（样本方差）+ delta（with − baseline）。按 `delta_configs` 读取相减顺序。三组时主差值为新版减旧版。另用各组的均值计算新版减无技能，分开报告两个结论。

   `--history` 是评测数据反向写进技能目录的**唯一通道**（聚合默认不碰技能目录，须显式传参）：把本轮各 gate 指标**追加**一条 run 进 `<技能目录>/history.json`（只追加不覆盖，历史可审计），并同通道**整写** `<技能目录>/output-evals.json`——本轮全部 eval 的题面（prompt）与断言（含 `ac` 引用），接收方 clone 仓库后不依赖 workspace 就能重建同一套评测用例（跨轮题面变化由 git 记录）。**专项轮**（只跑题库子集的探针轮）要加 `--keep-evals`：保留题库中本轮未跑的 eval，防止部分场景轮把题库整写成子集；全量轮换代（有意汰换旧场景）不要带该旗标。**从首轮起每轮聚合都带上它**（用户明说不沉淀除外）——某轮忘带则 history 断档，下一轮的对比会静默跳过断档轮；若当前 `iteration-N` 的同级 `iteration-(N-1)` 目录仍在但 history 没有对应记录，聚合器会在 `benchmark.json` 与终端给出断档警告，但不会伪造或回补丢失历史。终端多 3 行趋势摘要。history.json 随 .skill 包分发——workspace 会被 clean，成绩沉淀进技能才留得住；但 `vs_previous` 的逐 eval 对比要**现场重算上一轮 iteration 目录**，所以 clean workspace 前先把该轮聚合并沉淀（跨机/跨会话续跑时旧目录可能已不在，对比会记「不可比」而不是报错）。目标目录不可写时拒绝追加（退出码 1），已产出的 benchmark 不回滚。

   对比与星标口径（防脏数据）：**主 gate** = with_skill，没有 with_skill 时取字典序首个 gate 名。`vs_previous` 与上一条 run 按**同 eval 名**比 won/lost/tie（pass 布尔翻转；本轮新增 eval 计入 total 不计胜负，上轮有本轮没有的 eval 标 dropped）；两轮主 gate 名不同且无共同 with_skill 时记「gate 不连续不可比」，**绝不当失败记 lost**。`current_best` 按主 gate pass_rate 严格更高才推进、平局不推进（防抖）；主 gate 名不同的轮次（纯实验 gate）不参与推进；同一 iteration 重复聚合视为修正——追加一条并在 stdout 提示，星标以该 iteration 最新一条为准（早期半程数据锁不住上限）。`iteration_ref` 存本机绝对路径，仅供本机回溯，跨机时只作轮次标识读。
3. **分析**：读 benchmark 数据做一轮 analyst pass（读 `agents/analyzer.md` 的 Analyzing Benchmark Results 节）——找聚合看不见的模式：两组全过的无区分度断言、高方差疑似 flaky 的 eval、时间/token 代价。观察写入 benchmark.json 的 `notes` 数组，viewer 会展示。

## 6.5 结构审查：拆分建议（只建议，不执行）

聚合完成后、起评审页前，对**被评技能本体**做一轮结构审查——判断它是不是「该拆而没拆」的混合技能。按四信号 checklist 逐条判：

| # | 信号 | 判什么 |
| --- | --- | --- |
| 1 | 原子能力可复用 | 技能内某段例程/知识，别的技能也各自实现了一份（重复劳动信号） |
| 2 | 多类不相干意图 | description 或正文同时招揽不止一类互不相干的请求 |
| 3 | 编排逻辑内嵌 | 主体是「调度多个步骤/子能力」的流程逻辑，却和原子能力混写在同一份 SKILL.md |
| 4 | 触发评测 near-miss 集中 | 触发评测的误触发案例集中在某一类意图上（失败 query 按意图聚类看） |

样板参照：**grill-with-docs 之于 grilling**——前者是薄编排层（带着文档生成去调度访谈流程），后者是原子访谈能力；拆层后各自触发面干净、原子能力可被别的编排复用。本地对照（文件不存在时跳过，上文描述已足够判定）：`<mattpocock-skills-repo>/skills/engineering/grill-with-docs/SKILL.md` 与 `<mattpocock-skills-repo>/skills/productivity/grilling/SKILL.md`。

命中信号（≥1 条有实质证据）时产出拆分建议，铁律：**只建议不执行**——拆不拆由用户裁定，agent 不动手改结构。产出落点按时间线分两步：

- **审查时（本步，起评审页之前）**：① 对话向用户报逐信号结论（✓/✗ + 证据一句）+ 一句建议 + 「是否拆分由你决定，我不动手」；② 把结论写进 `<iteration>/structure-review.json`（schema 见 `references/schemas.md`：signals 逐条 + recommendation + conclusion），viewer 评审页 Benchmark 页上方会渲染建议卡片（带「仅建议 · 未执行」标记；本轮还没聚合 benchmark 时卡片也照常出现）。
- **收尾时（6.7，用户裁定之后）**：把「建议 + 用户裁定」记入被审技能 `references/design.md` 的「迭代记录」节（如「建议拆出日志解析原子技能，用户未拆」）——裁定前别预写用户的决定。

信号 4 的输入是触发评测的误触发案例；该轮还没跑触发评测时（首轮常态）如实记 `hit: null`（无数据，viewer 显示「无数据」），evidence 写「触发评测未跑」，别凭空判 ✓/✗。信号全不命中时对话报一句「结构审查信号未命中，无需拆分」，structure-review.json 照写（如实记录），历史轮次可对照。

## 6.6 需要逐例评审时生成评审页

```bash
node eval-viewer/generate-review.mjs <workspace>/iteration-<N> [--history <技能目录>]
```

- 默认起 `http://127.0.0.1:3117`，端口被占自动换下一个空闲端口，Windows 下用 start 开浏览器，Ctrl+C 停。
- `--port` 必须是 1~65535 的整数；非法端口退出码 2，避免 NaN 或越界端口把服务器变成未处理异常。
- 迭代 ≥2 加 `--previous-workspace <workspace>/iteration-<N-1>`，保留上轮留言和原产物链接。静态页的原产物链接依赖评测文件位置。需要把旧文件一起嵌入并预览时加 `--embed-previous-outputs`。
- 加 `--history <技能目录>` 读 `history.json`：评审页顶部出现**历史轨迹**折叠区——历次评测 pass_rate/mean_ms/mean_tokens 表 + 本轮 vs 上轮 won/lost/tie + 逐 eval 明细（含 dropped），跨轮对比在评审页直接看。读不到 history.json 显示「无历史轨迹（首次评测）」不报错；不带该旗标则历史区不出现。标题技能名的优先级：`--skill-name` 显式 > history.json 的 skill 字段 > 目录名推断。
- 本轮做过结构审查（6.5）时，Benchmark 页上方自动出现**结构审查建议卡片**（读 `<iteration>/structure-review.json`，带「仅建议 · 未执行」标记）。
- 无浏览器/远程环境加 `--static <输出.html>`：单文件自包含，反馈改走对话（你按同结构手写 feedback.json）。

向用户说明实际生成的页面位置和反馈方式。

## 6.7 读反馈、改进、再来一轮

用户说看完了 → 读 `<iteration>/feedback.json`（`reviews[].{eval, config, run, comment}`；**空 comment = 该例满意**），聚焦有具体意见的用例改进技能。改进哲学：

1. **从反馈泛化**：技能将来要服务无数没见过的 prompt，别为眼前的例子打过拟合补丁；顽固问题换思路比加约束划算。
2. **保持精瘦**：读 transcript 而非只看产物，技能里让模型空转的部分直接砍。
3. **解释为什么**：反馈再简短也去理解用户真正要什么，把这份理解传进指令；满屏 ALWAYS 是黄旗。
4. **识别重复劳动**：几个测试的 subagent 各自写了相似脚本 = 该进 `scripts/` 的最强信号。

修改后重跑受影响的自测与任务。回到 `SKILL.md` 第 6 步重新选组。需要继续比较时使用新的 `iteration-<N+1>/`，保留旧轮证据。
