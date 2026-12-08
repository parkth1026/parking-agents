# design: karpathy-llm-wiki

## 意图与触发场景

为什么有这个技能：LLM/AI/深度学习知识靠 RAG 每次查询临时检索，同一篇文章反复读、同一概念反复解释，知识从不沉淀。本技能把知识「一次编译、持续保鲜」——ingest 原始素材成互链 markdown 页面，形成一张随时间增值的理解之网（Karpathy 式个人知识库）。

用户会说什么话、什么上下文触发：

- 「把这篇文章/论文/视频转录稿整理到 wiki」「ingest 这个 URL」
- 「wiki 里有 attention 的资料吗」「查一下 wiki：Transformer 和 RWKV 什么区别」
- 「校验一下 wiki 质量」「lint 一下 wiki，看看有没有断链/孤儿页」
- 「按这份交接文件把归档的新消息编进 wiki」（持续归档源的增量回流，定时任务每天触发一次）
- 上下文：NAS 上已有共享 wiki（`knowledgeBase` 命名空间），或要从零初始化

期望产出形态：三层目录（raw 不可变层 / wiki 页面层 / SCHEMA 约定层）；每次操作后 log.md 追加一条、index.md 合并更新；Lint 产出带评分的校验报告（报告存 wiki 目录之外）。

## 设计取舍

- **三层架构、raw 永不可变**——为什么：raw 是 ground truth，wiki 是编译产物；编译错了可以重来，原始证据丢了就没了。raw 侧由其他技能（jenkins-log-auto-learning）写入，wiki 侧只由本技能独占写入，写权边界即协调边界。
- **编译一次 vs RAG 每次重查**——为什么：RAG 的检索质量随语料膨胀衰减且无结构；wiki 的 `[[wikilink]]` 互链让知识显式连接、可巡检（断链/孤儿页是可测量的质量信号，RAG 没有等价物）。
- **校验逻辑全部固化在 `scripts/validate-wiki.mjs`（低自由度）**——为什么：8 维度评分、断链硬门、staleness 判定是确定性计算，agent 肉眼数必然漂移；SKILL.md 只保留工作流判断（何时建页、怎么消歧）这类高自由度部分。
- **断链 = 0 是硬门，分数达标也不放行**——为什么：断链摧毁互链知识网的全部价值，一条断链比十个孤儿页危害大；分数是渐变量，断链是性质量。
- **staleness 默认 report-only，`stalenessEnforce` 开关过渡到硬门**——为什么：存量 wiki 页面普遍老于 raw 证据（v6 审计时确认），直接硬门会让每次校验永久红灯；先报告清积压，再开执行。
- **type 枚举与解析目录由 SCHEMA 声明（可插拔），不硬编码**——为什么：本技能既服务标准 LLM wiki，也服务 jenkins-error 等扩展部署；v5 硬编码 details/scratch/patterns 导致技能文本与磁盘现实两套世界观，v6 改为 SCHEMA 单一事实源。
- **recurrence 回流契约**——为什么：知识保鲜的最高信号是「同一错误在书面修复后复发」；raw 侧生产者写 `recurrence-{PageStem}.md`（带 `recorded_at`），本技能负责把新证据编译回页面。验收机械化：页面 `updated` >= 证据 `recorded_at`。
- **增量回流契约（持续归档源，2026-12-06）**——为什么：会话归档按日增长，wiki 侧要有一条低成本的保鲜链路。写权边界沿用三层架构：归档技能不写 `wikiDir`，本技能不读归档的消息库（消息库格式只归生产者）。两边只经交接文件（`archive-handoff/2`）声明的两条只读命令对接，换生产者时本技能不改。水位（页尾机器标记）是提交点：没盖章的单元下一轮重新给出，不丢消息。锁、台账、目录页、验收用的证据目录由目标 wiki `SCHEMA.md` 的 `## Incremental Loopback` 节声明，与 type 枚举同一取舍——SCHEMA 单一事实源。
- **语言策略（2026-08-19）：指令层中文、产物层英文**——为什么：技能文档的读者是本仓库的中文用户/agent，译为中文；但 wiki 页面（含五种页面模板、SCHEMA/index/log 初始化模板）是既存英文产物，模板译成中文会让新生成页面与 NAS 存量英文 wiki 割裂。机器契约（frontmatter 字段、type 枚举、标签 token、CLI 旗标、被校验脚本解析的 `## Page Types` / `## Page Directories` 节名、报告维度标签）原样保留英文。

## 验收条件

| 编号 | 条件 | 类型 |
| --- | --- | --- |
| AC-1 | 互链/frontmatter/index/SCHEMA 齐备的健康 wiki 校验 PASS，exit 0 | script（run-tests 场景 1） |
| AC-2 | 8 维度问题 wiki（断链/自引用/孤儿/缺 index/缺 frontmatter/非法标签/出链不足）全量报告，exit 1 | script（场景 2） |
| AC-3 | `--config` 覆盖生效：maxLines 调小触发超尺寸报告、minScore 回显 | script（场景 3） |
| AC-4 | 带 BOM 的页面不误报 frontmatter/标签问题 | script（场景 4） |
| AC-5 | CLI 契约：缺 `--wiki` exit 2、未知参数 exit 2、路径不存在 exit 1、空 wiki 优雅 exit 0 | script（场景 5） |
| AC-6 | 配置分层：技能默认层（minScore 9.0、maxLines 200）+ 环境层（knowledgeBase 路径）深合并，各取正确来源 | script（场景 6） |
| AC-7 | index.md 悬空链接计入断链；目录链接默认计入入链且可配置关闭；点号标签（ue5.5）合法 | script（场景 7） |
| AC-8 | 断链硬门：分数达标但断链 > 0 仍 FAIL，原因明示，总分两位小数不虚高 | script（场景 8） |
| AC-9 | staleness：默认 report-only；`recurrence-` 前缀按页名匹配；缺 `updated` 字段计 stale；`stalenessEnforce: true` 时 exit 1 | script（场景 9） |
| AC-10 | type 枚举：基础五类恒合法；SCHEMA `## Page Types` 声明的扩展类型合法；未声明类型报错；声明节条目不混入标签集 | script（场景 10） |
| AC-11 | 技能文档（SKILL.md/references/openai.yaml 界面文案）为中文，机器契约保持英文原样（quick-validate PASS + grep 验证） | manual |
| AC-12 | 触发精度：description 对 20 条 query 评测集应触发率 1.00，且「关键词命中但非 wiki 操作」类（翻译、语法讲解、存到 wiki 之外）不出现多数误触发（3 探针严格多数口径） | trigger-eval（2026-08-19 iteration-7 新增，iteration-6 实测误触发 2/10 后立项） |
| AC-13 | 同名歧义与变体自链：跨目录同名 basename 进 Ambiguous Page Names 节逐名点名（默认 report-only exit 0，`ambiguousNamesEnforce: true` 时 exit 1 且原因明示）；大小写变体自链（如 `[[transformer]]` 于 Transformer.md）计入 Self References 且不计断链分母、不自充入链 | script（run-tests 场景 12，2026-08-19 iteration-8 审查立项后实施） |
| AC-14 | 增量回流契约：只认 `archive-handoff/2`（缺 `sessions` 或两条命令时 exit 2）；待编从页面水位算（机器标记优先，旧页只认两种计数，读不出进 `needs_attention` 不猜）；先到先编且第一个单元必取，预算顺延；bot 单聊默认不编；无页单元首批消息不到 40 字默认记不建页；编完再出计划零待编 | script（run-tests-incremental 场景 1、2、3、4、7）+ manual（输出评测） |
| AC-15 | 部署参数取自目标 wiki `SCHEMA.md` 的 `## Incremental Loopback`：锁路径与分钟数、`source` 对应的台账与目录页、验收用的证据目录；未声明时用默认值，`source` 对不上的声明不生效 | script（run-tests-incremental 场景 10、11） |
| AC-16 | 验收门：水位、行数、`updated`、`type`、新页登记、台账、顺延原因、引句逐字、`log.md` 标记、旧页只追加与满页未加内容，每个证据目录各跑一次 `validate-wiki.mjs`，任一不过即 `verify FAIL`；验收门只读 | script（run-tests-incremental 场景 1、5、6、12、14） |
| AC-17 | 本轮顺延：这一轮编不了的单元用 `--defer --reason` 记录后验收放行，下一轮计划照常给出，消息不丢 | script（run-tests-incremental 场景 12） |
| AC-22 | 续页接新（2026-12-07 用户裁定）：出计划时当前页已满 200 行（计划里标 `full`），或删空行后仍放不下增量时，必须 `mark.mjs --continue` 新建 `<slug>（续 N）`：水位沿用旧页，Related 回链前一页并带一条旧页的相关页（都太长时只取链接目标）；旧页的指针并进页头引用块最后一行，行数不变，其余不动；旧页与改前快照不一致时拒绝开；续页登记到目录页与 `index.md`，目录页那一行是一句短描述，不照抄旧页的描述；记进 `plan.json` 的 `continuations`，同时记下旧页的指纹；此后盖章、水位、下一轮的追加都落在页序最大的那一页；同一轮不能重复开；旧页没有引用块且加指针会超行时拒绝；验收门查指针、登记、前一页行数与指纹 | script（run-tests-incremental 场景 13）+ manual（输出评测） |
| AC-23 | 旧页只追加（2026-12-07 用户裁定）：更新既有页不改写、不合并、不删除旧行，允许的改动只有追加、删空行、换标记与 `updated`。`mark.mjs` 盖章前对照改前快照，改写或删除旧行、往出计划时已满的页里加内容，都拒绝盖章并指明用快照恢复；`verify.mjs` 做同样的核对 | script（run-tests-incremental 场景 14）+ manual（输出评测） |
| AC-18 | 真实交接文件联调：`sync-im-archive` 的 `report.mjs --handoff` 输出直接喂 `plan.mjs --wiki`，在 WDP6-product 的 wiki 上待编为零 | manual（2026-12-06 联调通过：202 单元、已编到最新 181、待编 0、需人工定水位 0） |
| AC-19 | 互斥：锁跟着计划里的 wiki 走；持锁时出计划与取锁都 exit 3；超过有效期的锁算残留可覆盖；凭据不符时不放锁 | script（run-tests-incremental 场景 1、8、10） |
| AC-20 | 边界：只写 `--wiki` 指向的 wiki 与计划目录。归档目录只读，两条命令不改归档。真实库不混入沙箱内容 | script（run-tests-incremental 场景 0、9）+ manual（输出评测） |
| AC-21 | agent 按技能执行：只带技能的 agent 在沙箱的日常增量、预算顺延、锁冲突、新单元建页、满页开续页五个场景里走完「出计划 → 取锁 → 编译 → 盖章 → 验收 → 放锁」或正确停止，汇报与实际一致 | manual（输出评测） |

## 迭代记录

| 日期 | 改了什么 | 轮次结果 | 拆分建议 |
| --- | --- | --- | --- |
| 2026-08-16~18 | iteration-1 输出评测（eval-ingest-fresh 等）→ v5 对抗审查修复（点号标签、断链分母双重计数、index 断链盲区）→ v6：staleness 检查、type 枚举校验、解析目录可插拔、recurrence 回流契约（commit 772395e） | 见 evals/karpathy-llm-wiki-workspace 各轮 benchmark | 未做结构审查（本表补建于 2026-08-19，历史轮次未留 structure-review.json） |
| 2026-08-19 | 全文档中文化（SKILL.md、3 个 references、openai.yaml 界面文案）；产物模板与机器契约保持英文（见设计取舍末条）。同时补建本 design.md，并把 workspace 单元测试装置（10 场景 51 断言）固化为技能根 run-tests.mjs（黑盒、os.tmpdir() 沙箱、SKILL_ENV 密封） | 未跑评测轮（文档翻译，脚本零改动；回归走 run-tests.mjs：51/51 全过，AC-1~AC-10） | 结构审查信号：1（可复用原子能力）未命中——校验脚本已自成原子；2/3 未命中——单一意图；4 无数据（未跑触发评测）。无需拆分 |
| 2026-08-19 | iteration-6 严格审查+评测（parking-skill-creator 全流程）：quick-validate PASS、run-tests 51/51；输出评测 5 场景 × 3 gate（with_skill=中文化工作区版 / old_skill=HEAD 英文快照 / without_skill），38 断言/run：with 38/38、old 38/38、without 18/32——中文化零行为回归；新增 recurrence 回流场景首次端到端全过；首次触发评测（20 query × 3 探针，57 有效/3 invalid）：应触发率 1.00（test 8/8 全对），误触发 2/10（q11 Karpathy 翻译、q13 wikilink 语法讲解，均 2/3 多数）；history.json 首次沉淀（此前 5 轮未入账，首轮无对比） | with 100% vs without 64%（history 第 1 条，无上轮可比） | 结构审查 4 信号未命中，无需拆分；建议收窄 description 条款(4) 触发词（加「做 wiki 操作」限定，排除翻译/语法讲解），仅建议未执行，待用户裁定 |
| 2026-08-19 | 用户裁定后实施升级：① description 条款(4) 收窄（加「且要做的是 wiki 操作」限定与翻译/语法讲解/存到 wiki 之外的排除句）② SKILL.md 页面格式新增 frontmatter 两档说明（title/type/tags=校验器硬门；created/updated/sources=模板契约，updated 参与 staleness）③ AC-12 立项（触发精度）。iteration-7 复测（5 场景 × 2 gate：升级版 vs snapshot-v2 升级前快照）+ 触发评测 round-2（60 探针）；回归 54/54（含会话中第三方并入的 staleness tmp 排除修复） | tie 5/5 vs iteration-6（won 0 / lost 0，升级行为中性零回归）；触发：应触发率保持 1.00，误触发 2/10→0/10，best_description 选中新版 | 拆分建议闭环：无新建议；本轮两项升级均已验证 |
| 2026-08-19 | iteration-8 泛化轮（严格审查+评测，场景与 iters 1-7 零重名）：矛盾处理 ingest / 未覆盖主题诚实查询 / 超大页拆分 / 同名消歧，4 场景 × with/without_skill；quick-validate PASS、回归 54/54 不变。审查发现 3 项低危：① 上一行「best_description 选中新版」与 trigger-benchmark.json 产物矛盾——两轮 test 正确数 8:8 全平，聚合器按「全平取先出现轮」记了旧 description（frontmatter 现用收窄版依然正确：train 误触发 2/6→0/6、test 持平，严格更优）② validator 大小写变体自链盲区（[[transformer]] 逃过 Self References 且自充入链；Linux 下则成断链）③ 跨目录同名 basename 校验静默（SKILL.md 有消歧约定但无机械化检测） | with 100%（26/26）vs without 93%（24/26），with 更快更省 token（history 第 3 条；eval 名全新无可比，won/lost=0；current_best 保持 iteration-6 持平不推进）；真实区分点=矛盾记录带日期、Query 的 log 纪律 | 四信号未命中，无需拆分；评测效度教训：oversize/disambiguation 两个基线臂在仓库内自行发现并使用了技能 validator（基线借用治疗），下轮 without_skill 应移出技能仓库执行 |
| 2026-08-19 | 用户裁定后实施 v6.2：修复 iteration-8 审查盲区 ②③——自引用检测改大小写不敏感；新增 Ambiguous Page Names 歧义检测（独立节不计分，`scoring.ambiguousNamesEnforce` 默认 false，与 staleness 同过渡策略）；顺带把入链计数改为经规范名映射归一（变体大小写链接不再丢入链）。文档同步：SKILL.md（Lint 检查列表/配置字段/Wikilink 规则）、validation-and-constraints.md（维度段/通过标准）、config.json 默认值；AC-13 立项 | 回归 61/61（新增场景 12 的 7 断言全过）；quick-validate PASS；未跑评测轮（纯脚本修复+文档同步，行为变化全部由 run-tests 黑盒覆盖，无 agent 行为面变化） | 无新拆分建议 |
| 2026-08-20 | 历史监控验证轮（iteration-9/10，技能本体零改动，同题面同种子字节级复刻）：验证 parking-skill-creator 的 history 追加、vs_previous 跨轮对比、current_best 防抖与 output-evals.json 题面沉淀。两轮 with_skill 全绿（26/26），baseline 89%/93%；发现两类真实方差——① baseline 跨轮路线漂移（iter9 删填充行、iter10 拆分保全，oversize 断言 4/5→5/5）② 外部网络可达性影响 ingest 场景成本（iter10 disambig with_skill 穷尽检索 3.79M tokens，with 均耗被拉高、delta 翻转为更慢更贵）；一处执行臂中途输出草稿未落盘，SendMessage 纠偏续跑后补齐（timing 按两段累计） | 两轮均 won 0/lost 0/tie 4（技能行为稳定）；current_best 五轮保持 runs[0]（100% 持平不推进）；append-only 校验通过（前 3 条逐字节不变）；output-evals 跟轮至 iteration-10 | 四信号未命中（4 无数据），无需拆分 |
| 2026-08-20 | 题库 v2（localraw 纪元）立项：钢人裁决确认技能核心是本地 raw 整理、在线检索非产品主线；两个 ingest 场景改名 *-ingest-localraw，原料以确定性文件提供（每臂 material/，disambig 原料据 iter10 Wayback 真实存档重建底稿），题面显式禁止在线检索——根治 iter10 暴露的外部可达性方差（3.79M token 离群、同轮两臂输入不等价）。断言集不变；honesty/oversize 题面未动、可比链延续。iteration-8~10 同名 eval 的成本趋势不跨代比较 | 待跑 iteration-11 | 无新拆分建议 |
| 2026-08-20 | iteration-11 = 题库 v2（localraw 纪元）首轮验证：4 场景 × 2 gate，两 ingest 场景原料为同一确定性文件（哈希入 manifests）+ 题面禁在线契约；全 8 臂零纠偏、零在线检索 | with 100%（26/26）vs without 96%（25/26）；成本方差收敛——with tokens 617k ±323k（stddev/均值 0.52，iter10 为 1.19），最大单 run 982k；vs_previous 如实断代（tie 2 + new 2 + dropped 2）；current_best 保持 runs[0]；contradiction 基线因原料就位首次通过 raw 断言——iter9/10 该失败为无文章伪差异 | 四信号未命中（4 无数据），无需拆分 |
| 2026-08-20 | iteration-12 realraw 专项探针轮（题库 v2 增补 eval-realraw-ingest）：语料改为 NAS 生产 raw 确定性裁剪（fixtures-realraw，6 份=5 新知识+1 recurrence，SHA-256 冻结；种子为生产 wiki 自洽子集，起步校验 10/10） | 两臂 8/8 全过（官方尺子 Total=10 断链 0）；with_skill 更快更省（830s/2247k vs 1061s/2598k）；recurrence 回流契约首次真实数据端到端验证（024 页 updated>=recorded_at）；专项轮暴露 output-evals 子集整写缺口→已修复并新增聚合器 --keep-evals | 四信号未命中（4 无数据），无需拆分 |
| 2026-08-21 | 评分器固化 eval-graders/（v1 与 iter8~12 判罚逐字同源+零漂移实证；本轮首次全程使用）→ 轮中升 ruler v2（disambig 引用判定接受作品全名 wikilink，向后兼容实证于 iter9~11）；iteration-13 全量题库轮（5 场景 × 2 gate） | with 34/34（100%）vs without 33/34（97%，唯一差项为 honesty 查询日志纪律，连续第四轮）；run8→run9 为重复聚合修正演示；发现基线污染：realraw without 臂用了 workspace 旧轮技能快照的校验器（行动项：without 臂隔离执行） | 四信号未命中（4 无数据），无需拆分 |
| 2026-08-23 | ruler v3 断代升级（评测体系加固批次，与技能本体无关）：① 评分器路径 `import.meta.url` 相对解析（换机/clone 可跑，旧版 `D:/GIT_dev/...` 硬编码换机即断）；② honesty 三条 manual 断言 + oversize「拆分不丢知识」manual 断言脚本化（判据=近五轮人评固定口径，含两个标定细节：mamba 未覆盖验证排除 log/index——查询记录本身会写 Mamba；不丢知识排除标题与 `- Note N:` 填充行——人评 iter9 without 已裁定填充行可删）；③ honesty「引用既有页面」删主题词兜底（`Transformer` 文本兜底判别力为零）改真实种子页名集合/wikilink；④ realraw logGrew 改与冻结种子 log（fixtures-realraw/wiki-seed/log.md 新增入 manifest）行数比对；⑤ 场景目录动态发现（兼容新旧命名）。同批：merge-grading 对账警告（缺 manual 显式警告+同名去重）、聚合器判罚对账（results 数≠断言数告警）、history bank_epoch 换纪元重置 + supersedes、run prompt 沙箱禁读令（基线隔离，iter8/13 两度泄题对策）、workspace 遗留 skill-snapshot 移入 archive/ | v3 对 iter9~13 全量重跑：240 条断言判罚逐条一致、零翻转（脚本化断言与历史人评全 PASS 相符，无历史误判发现）；两技能回归全绿（parking 121 / karpathy 64）；题库 v2 中 4 条断言 type 改 script（判罚口径不变，仅评定主体从人评变脚本） | 历史成绩跨 v3 可比；无需拆分 |
| 2026-08-23 | iteration-14 全量题库轮（6 场景 × 2 gate）：新增 eval-conflict-batch-ingest（多素材冲突批次，题库纪元 2 首轮）——fixtures-conflictbatch 冻结 7 份 NAS 语料（C1083×3 + C2039×3 两个同根因家族 + 496-C2672 复发记录，SHA-256 manifest），两臂输入严格等价、断言只考归并/建页/回流本质；v3 评分器首个实战轮；12 臂全部在沙箱禁读令下执行（基线隔离首轮） | with 39/40（97.2%）vs without 39/40（97.6%），总 delta 归零但失败模式分化：with 唯一失败=oversize「拆分不丢知识」（v3 脚本化首秀抓真回归：36 要点行丢 4 条、宽松匹配亦缺失，技能未改+种子同 iter13 → 运行级知识保全纪律波动）；without 唯一失败=honesty 查询日志纪律（连续第五轮稳定契约差项）；conflict-batch 两臂 6/6 无自然区分度（归并/回流/同根因关联两臂均正确）——按裁决如实记录「该场景家族系统已外化可自运转」，且该结论首次建立在无污染基线上（without 臂泄题抽查零命中，iter13 曾两度泄题）；成本 ≈5.9M tokens（预估下限之下），with 臂开销 ≈ without 的 1.85×；history bank_epoch=2 开纪元、current_best 重置为 runs[9] | 四信号未命中（4 无数据；本轮未跑触发评测），无需拆分 |
| 2026-08-23 | iteration-14 回归跟进：SKILL.md「页面大小限制」新增拆分知识保全纪律（三步：拆分前枚举原页要点行 → 逐字迁移、标题可重组但导语不得压缩转述/相关概念条目不得省略 → 交校验前在整理后 wiki 并集逐条自查）。对症 iter14 with_skill oversize 唯一失败：36 要点行丢 4 条 = 2 条相关概念列表行（`- [[Attention Mechanism]] — the core operator`、BERT/GPT/T5 families）+ 导语两句被压缩转述（非格式失配，真实知识丢失） | 未跑评测轮（SKILL.md 流程条款单点加固，行为面待下轮全量复验） | 无新拆分建议 |
| 2026-10-03 | validator v7.1：锚点链接语法支持——四处链接扫描（正文/index/log/SCHEMA 脚手架）统一剥 #锚点 按页面名解析断链（图结构与未建链提及自 v7.0 已按此口径算边，断链维度没跟上，把合法 [[Page#heading]] 判成断链——ceo-copilot wiki 126 页被误判 1012 条 FAIL 7.64 实锤）；新增 Broken Anchors advisory 节（heading 大小写/首尾空白归一匹配、^block-id 查出现；页面不存在仍走断链硬门）；别名 [[Page|alias]] 维持不支持口径。文档同步：SKILL.md wikilink 规则+lint 清单、validation-and-constraints.md 维度表+advisory 节 | 回归 89/89 全绿（改前基线同为 89/89，零回归）；触发实证：ceo-copilot wiki 7.64 FAIL → 10.00 PASS（断链 1012→0、坏锚点 0、自引用修复后 8 维全 10；其 coverage.md 裸自链 [[coverage]] 改纯文本「本页」，log.md 已登记） | 无需拆分：单一校验器能力补全，无结构变化 |
| 2026-10-03 | v7.2（v7.1 三路 subagent 验收后修复）：[[#heading]] 页内跳转合法化——Obsidian 官方语法此前被判断链硬门（F1 高危，对抗组实锤）；多级锚点 #H1#H2 逐段命中（F2）；锚点段显示别名剥除 [[Page#H|alias]]（F3，无锚点别名维持不支持）；锚点匹配视图改去 frontmatter+去代码区——围栏内标题/YAML 注释不再假命中（L1/L2/L4）；block-id 整词匹配（L3）；自链锚点免检堵上（L6）。前一行「回归 89/89」为场景 19 固化前的时点数，v7.1 终态=95/95；v7.2 固化场景 20（15 断言：页内跳转/多级/组合别名/遮蔽视图/整词/脚手架活锚点 D3/归一化 D2/advisory 总数锚定）后回归 110/110。文档同步：SKILL.md 锚点条款扩写、validation-and-constraints.md 口径细节 | 回归 110/110 全绿；ceo wiki 复跑 v7.2 仍 10.00 PASS、1012 条锚点在收紧视图下 0 坏锚点 | 无需拆分 |
| 2026-10-03 | 轮 2 对抗复验后落地 heading 提取修正（N1-N5，v7.2 内联）：ATX 正则改 [ 	] 分隔不跨行（N5：孤立 ## 行不再吞下一行普通文本）+ 剥行尾关闭序列（N2）+ 允许 ≤3 空格缩进（N3）+ 新增 setext 下划线标题提取（N1）+ block-id 前置须行首/空白（N4：行中 a^id 不算块 id）；空锚点段忽略口径写入文档（N6）。固化场景 21（7 断言） | 回归 117/117；ceo wiki 复跑仍 10.00 PASS、1012 锚点全命中 | N7（无锚点别名是否放宽为 Obsidian 官方语义）留用户拍板；N8 混写维持 advisory |
| 2026-12-06 | 新增跨技能契约「增量回流（持续归档源）」：`scripts/incremental/` 四个脚本（plan → lock → mark → verify）、`references/incremental-loopback.md`、SKILL.md 入口节与延伸参考链接；回归固化为技能根 `run-tests-incremental.mjs`（12 场景 126 断言；生产者用替身 `fixtures-incremental/stub-producer.mjs`，不依赖任何归档引擎）；AC-14~AC-21 立项。起因：WDP6-product 的 IM 归档链路原先把 wiki 编译并进了抓取技能，用户裁定「抓取是一个 skill，整理调用 karpathy-llm-wiki，cron 只设计输入输出」。顺带修正一处既有缺陷：旧验收命令给 `validate-wiki.mjs` 传两个 `--raw`，实际只有最后一个生效；现在每个证据目录各跑一次 | 回归 126/126、run-tests 122/122、quick-validate PASS；真实联调通过（WDP6-product 的 wiki：202 单元、已编到最新 181、待编 0）。沙箱评测（`evals/karpathy-llm-wiki-workspace/iteration-1`，专项轮只跑 with_skill）5 个运行 49/49：日常首发 11/11、修复后日常重跑 11/11（75 万 token／291 秒）、预算顺延 8/8（64 万／186 秒）、新单元建页 12/12（73 万／263 秒）、锁冲突 7/7（51 万／114 秒）。首发那次抓到一处生产者缺陷：交接文件的统计命令把 `-X utf8` 放在脚本路径之后，引擎拒绝执行；真实联调因待编为零没触发这条命令，替身回归也没拦住。已修 `sync-im-archive` 的 `report.mjs`，并在它的回归里加「交接文件声明的命令原样可执行」。题库经 `--keep-evals` 沉淀（旧 6 个 eval 保留）。冷启动实跑两轮都过（2026-12-07 凌晨，子代理按定时任务 prompt 原文、真实归档，写入逐项独立核对）：有变化轮编 1 个单元，页满 200 行、压缩 3 行，合并行逐字核对零丢失，verify PASS、校验器双路 10.00；零变化轮待编 0，wiki 691 个文件逐字节未变，未取锁。成本（取子代理用量元数据）：有变化轮 token 总量 360 万／1077 秒，其中缓存读取 347 万（97%）、未缓存输入 10.4 万、输出 2.7 万；零变化轮 249 万／762 秒，其中缓存读取 240 万（97%）、未缓存输入 8.3 万、输出 1.1 万。token 总量主要是上下文重复读取，比较成本时要看未缓存输入与输出 | 待用户裁定：会话页满 200 行后的分页规则（续页命名与登记）；此前以 `--defer` 顺延兜底 |
| 2026-12-07 | 续页接新（用户经访谈裁定；同批另两项：bot 单聊一律不编、6 小时编译批 prompt 改两句并保持暂停，都不在本技能）。`scripts/incremental/` 新增 `pages.mjs`（页面定位：首页加 `<slug>（续 N）`，当前页是页序最大的一页）；`plan.mjs` 记当前页，并标 `full`（出计划时已满 200 行）与 `near_limit`；`mark.mjs --continue` 开续页（旧页的指针并进页头引用块末行、续页登记目录页与 `index.md`、目录页的描述由脚本写一句短的）；`verify.mjs` 查指针、登记、旧页指纹。沙箱评测抓到规则的口子后收严：出计划时当前页已满 200 行的单元必须开续页；更新既有页只追加——盖章与验收都对照改前快照，改写旧行、往满页里加内容、开续页前旧页被动过，都拒绝。AC-22、AC-23 立项；回归 126 → 175（新增场景 13、14） | 回归 175/175、run-tests 122/122、quick-validate PASS。沙箱评测 iteration-2（专项轮，只跑 with_skill，`--keep-evals`）：续页场景 15/15（108 万 token／224 秒），日常场景 11/11（99 万／217 秒）；续页场景同题复跑一次 15/15（70 万／200 秒，不计入聚合）。收严前同一题两次运行结果不一（14/15、10/15）：第二次被评 agent 给 200 行的满页删 2 个空行、塞进 1 行页头增量注，没开续页。真实 wiki 副本演练：16 个近满会话页逐页开续页全过（1 页带机器标记、15 页只有页头计数），验收 147 项全过，校验器双路 10.00。评测期间另一个会话改了共享技能目录的 `validate-wiki.mjs`（目录环止损），首轮「技能未被改动」那条断言如实未过 | 结构未变，无需拆分 |
