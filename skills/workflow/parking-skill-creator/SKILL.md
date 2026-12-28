---
name: parking-skill-creator
description: 本机技能生产流水线——按规范创建、校验、自测、迭代与打包技能；统一目录骨架、frontmatter 与触发模式校验、design.md 验收条件、run-tests.mjs 回归测试与 .skill 分发包，仅在用户明确要求时执行对照评测，只依赖 Node 内置模块；仅当用户点名或明确要求创建/校验/评测/打包技能时使用。
---

# parking-skill-creator：技能生产流水线

先满足技能必含标准，再用真实任务验收。只有用户明确要求时才运行对照评测。脚本只依赖 Node 内置模块。

## 你的角色

判断用户在流程的哪一步，直接接手推进：

- 「我想做一个 X 技能」→ 从第 1 步开始走六步主线。
- 「我有个技能草稿，帮我测/改」→ 先按第 6 步选验收方法。需要新旧对照时先保存快照，再修改并执行第 5、6 步。
- 「技能触发不准/和别的技能抢」→ 直接进触发评测章节。
- 「把这个技能打包」→ 直接进打包章节。
- 用户只想聊聊不想跑评测？跟着走就是了，流程是骨架不是枷锁。

## 六步主线总览

1. **理解意图与具体例子** — 问清技能做什么、何时触发、产出什么。
2. **规划三类资源与自由度分级** — 从例子反推 scripts/references/assets 清单。
3. **init 脚手架** — 确定性生成骨架，不徒手写 boilerplate。
4. **写资源再写 SKILL.md** — 先实现可复用资源，再写主文档。
5. **quick-validate + 自带测试** — 规则校验与回归测试，越早发现问题越便宜。
6. **按任务验收** — 核对交付结果，回放历史错误；仅用户明确要求时做对照。

本文所有 `node scripts/…`、`node eval-viewer/…` 命令都在**本技能目录**下执行；init 缺省输出目录按脚本自身位置解析，与当前工作目录无关。

## 技能必含标准

创建、改造或审核任意技能时，优先核对以下必含基线：

| 检查项 | 必须满足的标准 |
| --- | --- |
| `SKILL.md` | 含合法 frontmatter（`name` kebab-case ≤64 与目录同名、`description` ≤1024 无尖括号且符合触发模式）；正文 <500 行、渐进披露、中文优先与操作性定义优先；不写宿主工具名。 |
| `references/design.md` | 四节齐全（意图与触发场景 / 设计取舍 / 验收条件 `AC-1…AC-N` / 迭代记录）；触发模式声明与 `description`/开关一致。 |
| `agents/openai.yaml` | `display_name` 与技能名一致，含 `short_description` 和引用 `$<技能名>` 的 `default_prompt`；手动专用技能配齐双开关（`disable-model-invocation: true` + `allow_implicit_invocation: false`）。 |
| `run-tests.mjs` | 退出码 0。脚本/工具类测真实输入输出与边界异常；纯指令/规范类测结构契约（frontmatter、引用路径存在、模板字段、已知错误回归），不对散文措辞做脆弱字面匹配。 |
| 资源与校验 | `scripts/` 脚本仅用 Node 内置模块（`.mjs`）；路径相对技能目录、无孤儿资源、无嵌套 `.git`；`quick-validate.mjs` 退出 0。 |

## 副作用分层与确认

- 应用户要求创建、测试、迭代或打包时，直接执行已授权的本地操作；评测新建轮次目录并报告落点。
- 覆盖已有用户产物、外发资料或扩大范围前，确认新增操作。
- 评测产物默认落在 skills 祖先父级的 `evals/<技能名>-workspace/` 或用户指定目录，不得写入技能扫描根；
  发现路径冲突、已有文件或 `SKILL.md` 影子文件时停止并报告，不覆盖、不自动清理。
- 本技能可调用 subagent，但必须把技能路径、输入工件和产物目录显式传入；
  不把评测结论预先注入探针上下文，也不把未完成评测标成通过。

---

## 第 1 步：理解意图与具体例子

当前会话里可能已经有想捕获的工作流（用户说「把刚才这套做成技能」）——先从会话历史提取：工具、步骤顺序、用户纠正、输入输出格式，然后再问缺口，逐条确认：

1. 这个技能让 agent 能做什么？
2. 触发模式三选一——手动专用（双开关硬关，仅用户显式调用，command 型）/名字触发（description 只写名字、中英双语，本仓默认）/语境触发（常规全描述自动触发），执行细则与检测判据见 writing-guide；定案记进 design.md「意图与触发场景」。
3. 期望的输出形态？
4. 测试用例：产出客观可验的技能（文件转换、数据抽取、固定流程）**必须**把测试固化进技能（第 4 步写进 `run-tests.mjs`，升级校验全靠它）；主观结果交人工评审，可自动核对的约束仍写入自测。

一次别问太多，先问最重要的再逐步补。例子要真实：请用户给（「举两个你会这么用的说法」）或你生成后请用户确认，不臆想。改既有技能且用户说得具体时可跳过本步。

结束标志：技能应支持的功能有了清晰共识。

## 第 2 步：规划三类资源与自由度分级

对每个具体例子做两个分析：

1. **从零执行这个例子会怎么做？**
2. **反复执行时，什么会被重造？**——重造的就是该进技能的资源：

| 分析发现 | 落进 |
| --- | --- |
| 同一段代码每次重写（如 PDF 旋转、格式转换） | `scripts/` |
| 每次重新查 schema/API/领域知识 | `references/` |
| 每次重画同样的 boilerplate/模板/字体 | `assets/` |
| 同一段验证步骤每次手工重跑 | `run-tests.mjs`（技能目录根部） |

同时给每个部分定**自由度分级**（低自由度=具体脚本固定参数，给脆弱操作上护栏；高自由度=文字指令，留给 agent 判断）。详见 `references/writing-guide.md`。

产出：一份「资源清单 + 每项自由度 + 要固化的测试用例」的计划，向用户过一遍再动手。

## 第 3 步：init 脚手架

新技能从模板起步，别徒手写 boilerplate（技能已存在则跳过本步）：

```bash
node scripts/init-skill.mjs <技能名> --structure <workflow|task|reference|capabilities> [--path <输出目录>]
```

- 名字自动归一化 kebab-case（`Log Classifier` → `log-classifier`），超 64 字符退出码 2。
- 默认输出到本技能同级的技能目录；目标已存在且非空时拒绝（退出码 1，不覆盖）。
- 产出：含待办占位与「结构选择指南」节的 SKILL.md + 技能目录根部 `run-tests.mjs` 回归测试骨架 + `references/design.md` 设计文档骨架（四节：意图与触发场景/设计取舍/验收条件 AC-N/迭代记录）+ `agents/openai.yaml`（`display_name` 用技能名，default prompt 引用 `$<技能名>`；手动专用加 `--invocation manual` 双开关）+ 按结构生成的 scripts/references/assets 占位 README。模板是**通用**的，不带本仓库假设——本仓库惯例见文末「本仓库使用提示」。

## 第 4 步：写资源再写 SKILL.md

动手前先把 `references/design.md` 的四节骨架填成真实内容（不是留 TODO 的骨架）：这个技能为什么存在、关键取舍是什么、验收条件编号 AC-1…AC-N。SKILL.md 会频繁迭代，设计意图与验收依据固化在 design.md 里不随波逐流——它也是后续评测断言的锚点。

然后实现第 2 步清单里的资源（这步常需要用户提供材料：品牌资产、模板、文档），再写 SKILL.md 把它们串起来。加入的脚本必须真实跑过至少一个代表性用例，不许「应该能跑」；跑通的用例当场固化进技能根部的 `run-tests.mjs`（init 已生成骨架；既有技能缺该文件时按同结构补建。check() 计数器 + 黑盒执行，fixtures/ 放黄金输入与 expected）——测试随技能分发，是升级校验的依据。

写 SKILL.md 的完整方法论见 `references/writing-guide.md`，核心：

- **渐进披露**：description 常驻上下文；正文 <500 行；细节进 references 并在正文留「何时读哪个文件」的指针。
- **description 形态由第 1 步的触发模式决定**：语境触发=做什么+何时用写全并主动招揽（agent 天生漏触发）；名字触发=只写名字、中英双语；手动专用=只写名字+双开关；「何时使用」信息只在 description，不写正文节。
- **风格**：祈使句；解释为什么而不是堆 MUST；从反馈泛化而不是过拟合测试例子；写完初稿用新眼光重读一遍。

frontmatter 只允许 name/description（必需）+ license/allowed-tools/metadata/compatibility（可选）+ 手动专用键 `disable-model-invocation`。

### 中文 Prompt 的语言与术语边界

本技能及生成的 skill 默认中文。高风险边界优先写操作性定义（输入条件、状态不变量与验收结果），术语不替代边界。
English 只用于机器契约（`name`、CLI flag、schema field、path…）与过四道 gate（`Named concept` / `Execution impact` / `English information gain` / `Stable mapping`）的核心术语；不设固定数量上限，不足为 0，禁造首字母大写伪术语。详见 `references/writing-guide.md`「中文 Prompt 的术语克制」节。

## 第 5 步：quick-validate

```bash
node scripts/quick-validate.mjs <技能目录>
```

四个退出码：`0` PASS / `1` 违规（逐条列规则名）/ `2` 用法错 / `3` `UNDECIDABLE`——frontmatter 用了解析器支持子集外的构造，
**既不判 PASS 也不判 FAIL**，因为读不到宿主会读到的值，猜一个比没有门禁更危险。
规则集是 name kebab-case ≤64、description ≤1024 且无尖括号、compatibility ≤500，加上未知键的拼写分诊；并输出**触发模式检测**（开关/名字式 description/design.md 声明一致性，判据见 gate-rules）。

支持子集的边界、键分诊的阈值与全仓复扫回归见 `references/gate-rules.md`——改校验器或想知道某个写法为什么被拦时读它。

PASS 但缺 `run-tests.mjs` 或 `references/design.md` 时给警告、SKILL.md 仍含待办占位时给提示（都不挡退出码——存量技能升级时补，本仓晋级时两者都要有）。修完再跑直到 PASS。PASS 后跑 `node <技能目录>/run-tests.mjs`，自带测试全过才算过本步（宿主允许且没有可自动检查的条件时，记录人工验收结果）；此后每次升级改动，先跑它做回归。

## 第 6 步：按任务验收

先确认第 5 步和「技能必含标准」全部通过，再按技能目标与 `references/design.md` 的 AC 编号核验真实任务结果。混合技能按改动分别验证。

| 技能目标 | 默认怎么验 |
| --- | --- |
| 脚本或工具 | 用真实输入比对输出，检查边界、失败与恢复。把复现用例加入自测。 |
| 工作流 | 回放真实任务，核对关键步骤、异常分支和最终交付物。 |
| 团队规范或偏好 | 逐条核对约定，用历史错误检查是否复发。私有格式在这里验。 |
| 分析、判断或创作 | 用真实案例按事先约定的标准评审，保留样例与结论。需要择优时隐藏版本，做人工盲评。 |

### 验收与回归

1. 把任务、预期结果和失败条件对应到 `references/design.md` 的 AC 编号。复现缺陷时保留原始输入。外部数据按 `references/evidence.md` 预检，区分回放与实机结果。
2. 验收交付或修复缺陷时，直接检查当前版本。自测已覆盖的条件复用结果。其余条件检查实际产物、操作记录或人工反馈。静态审查不能证明任务成功。
3. 在迭代记录追加日期、改动、AC、用例或命令、实际结果、证据位置和未验证项。核对下方的触发范围。完成上述核验后即可结束输出验收，不默认启动对照、评分器或评审页，也不为凑数生成题库或成绩。

### 对照评测（仅用户明确要求时）

- **`with_skill` + `without_skill`**：**仅当用户明确要求**对比有无技能的效果增益时才运行，默认不启动。
- **`with_skill` + `old_skill`**：**仅当用户明确要求**对比新旧版本或做版本择优时才运行。**修改前**按 `references/output-eval.md` 第 6.1 节保存旧版快照；没有可信旧版时说明限制，不用无技能组替代旧版。
- **三组对照**：仅当用户明确要求同时回答两个问题时才运行。
- 主模型负责编写。用户要求跑模型对照时，按 `references/eval-models.md` 选较弱模型；各组固定模型、推理强度、输入、工具和权限，只改变被测技能；提前确定共同评分标准，读 `references/output-eval.md` 第 6.1–6.7 节执行、评分和汇总，并把结果与限制写回迭代记录。全组满分时如实记录未证明增益，缺少必要证据时保留未验证状态。

---

## 触发评测（独立入口）

手动专用技能确认双开关均生效后，跳过触发评测。名字或语境触发的技能在首次验收、触发范围变化时检查应触发和不应触发的请求。出现漏触发、误触发、与相邻技能冲突或需要量化时，独立运行触发评测。

完整流程读 `references/trigger-eval.md`——同宿主 subagent 探针、约 20 条题库的写法（正负样本按触发模式取材、含 near-miss）、
分批并发纪律、防泄漏红线、`aggregate-trigger.mjs` 的分层统计与样本下限、description 迭代收敛，
以及宿主没有嵌套 Agent 工具时的降级路径（`references/headless-trigger-fallback.md`，能力或授权不足就交回主会话直跑）。
## 前向测试（复杂技能上线前）

subagent 前向测试是把技能当评测面：验证泛化，不是验证另一个 agent 能否从泄漏上下文重建答案。纪律见 `references/writing-guide.md` 末节：探针不知道自己在测试技能、传原始工件不传结论、每轮重建上下文并清理上轮残留。只有看得见泄漏上下文才通过的前向测试结果不可信。

## 打包（可选出口）

```bash
node scripts/package-skill.mjs <技能目录> [输出目录]
```

打包前自动校验，存在 `run-tests.mjs` 时自动执行。校验或自测失败就拒绝打包。已有的设计与评测记录随包分发。产出 `<技能名>.skill`，采用 ZIP STORE 格式，路径含技能目录名前缀。排除根下的 `evals/`、`__pycache__/`、`node_modules/`、`*.pyc`、`.DS_Store`。打包成功不代表通过晋级审核。

## 迭代依据的发现约定

改动前先读设计与自测。再按本轮任务读取已有的输出或触发记录。缺少可选记录时，保留未知项。

| 文件 | 角色 |
| --- | --- |
| `run-tests.mjs` | 回归门——升级改动先跑它 |
| `references/design.md` | 验收锚（AC-N）与迭代记录（只追加） |
| `history.json` | 输出评测指标史（`--history` 沉淀，含 vs_previous 对比） |
| `output-evals.json` | 输出评测题面与断言（`--history` 同通道整写，接收方可重建用例） |
| `trigger-evals.json` | 触发题库（定稿资产，随包分发） |
| `trigger-benchmark.json` | 触发评测指标史（`--persist` 沉淀） |
| `eval-graders/`（可选） | 输出评测判罚口径（脚本化评分的场景族；版本化冻结，改动=新版本+断代登记，防尺子漂移破坏 pass 史可比性） |

评测脚本由 Creator 统一维护。各技能只保存自己的验收依据和实际产生的记录。

## 宿主与仓库约定

在本仓库建技能、或技能需要读环境值（路径、凭据）时，读 `references/repo-conventions.md`：
运行时与脚本约定、测试固化口径、评测沙箱位置、git 提交惯例，以及 `$SKILL_ENV` 族级解析链。
零配置技能和别的宿主仓库都用不到这一节。

## 参考文件

**按需读**（正文只留指针，读的时机写在指针那一行）：

- `references/output-eval.md` — 输出对照全流程 6.1–6.7（快照、分批、断言、计时、评分、聚合、结构审查与评审页；决定做对照时读）
- `references/eval-models.md` — 评测模型、推理强度与宿主通道配置（需要模型执行测试、触发探针或评分时读）
- `references/trigger-eval.md` — 触发评测全流程（需要量化或排查触发问题时）
- `references/gate-rules.md` — quick-validate 的支持子集、键分诊阈值与全仓复扫（改校验器或想知道某写法为何被拦时）
- `references/repo-conventions.md` — 本仓库运行时/测试/git 约定与 `$SKILL_ENV` 解析链（在本仓库建技能、或技能要读环境值时）
- `references/writing-guide.md` — 技能写作方法论（渐进披露、自由度分级、description 写法、中文术语克制、防泄漏纪律）
- `references/evidence.md` — 外部证据 replay/record/live、provider seam 与质量假设流程（题目含外部时变输入时读取）
- `references/headless-trigger-fallback.md` — 无嵌套 Agent 工具时的单轮 headless 探针、安全凭据与残留扫描契约
- `references/schemas.md` — 全部 JSON 契约（eval_metadata 含 ac 字段/grading/timing/benchmark/feedback/history.json/structure-review/触发评测三契约）
- `references/design.md` — 本技能的意图、设计取舍和 AC-1…AC-29 验收依据
- `agents/openai.yaml` — 技能列表 UI 元数据，字段值不含宿主路径
- `agents/grader.md` — grader subagent 指令（评分哲学与 grading.json 契约）
- `agents/analyzer.md` — 基准分析指令（analyst pass：找聚合看不见的模式）
- `eval-profiles.json` — 随包分发的零配置 `economy` 默认和显式 `representative`/`strict` profile
- `scripts/` — init-skill / snapshot-skill / resolve-eval-profile / plan-eval-batches / run-headless-eval-arm / check-shadow-skills / quick-validate / aggregate-benchmark / aggregate-trigger / package-skill + lib/
- `eval-viewer/` — generate-review.mjs（服务器与 --static 模式）+ viewer.html
---

交付时说明验证了哪些任务、结果如何、哪些判断还缺证据。
