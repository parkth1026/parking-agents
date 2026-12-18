# 一项外部经验怎样进入项目

[软件工厂方法论](README.md) · [在线调研与出处](prior-art.md) · 2026-12-16

**先借用已有工具，再试最小差异。** 本仓需要改进的是判断导航是否成功的依据。现有浏览器、启动器和隔离环境足以做这次比较。没有证据支持另建通用测试平台。

## 一、同一批操作，三个判断

[Vercel #17898](https://github.com/vercel/ai/issues/17898) 的使用样本暴露了原测试没有覆盖的参数。本仓 [#290](https://github.com/parkth1026/parking-agents/issues/290) 的情况略有不同。调用已经存在，验收脚本仍可能把停在原页判为成功。两者都要先找出原检查忽略的差异。

### 先查我们已经有什么

- [验证地图](../../../.agents/skills/verify-skill-manager/features/README.md)规定了用户路径和隔离条件。[已有驱动](../../../.agents/skills/verify-skill-manager/run-verify.mjs)负责启动临时服务、点击、保存证据和清理。
- [浏览器测试](../../../apps/skill-manager/e2e/smoke.spec.mjs)已在指令页检查编辑区，在状态页检查筛选控件。可直接参考 [Playwright 的可见性和属性断言](https://playwright.dev/docs/test-assertions)。
- [前一轮实验](cases.md)发现，现有判据漏掉了当时 5 条受阻路径。本轮增加只拦指令页、隐藏状态正文和只隐藏角标的样本。前一轮不计入本轮分母。

### 固定能改变决定的问题

目标是判定能否信任导航验收。若只补最终标题就能分辨全部样本，不需要保留中途观察。若还会漏报，再查用户承诺要求的页面和内容。候选办法若拒绝正常路径，也不能直接采用。

每一次浏览器操作产生一份记录。以下三种判断读取同一份记录。判定过程不读取故障开关。另用实验条件生成预期，再比较实际结论。

| 判断 | 取证方法 | 每轮错放，分母 8 | 每轮误拒，分母 9 |
| --- | --- | --- | --- |
| A　原脚本 | 保留原来的驱动和通过条件 | 8 | 0 |
| B　补看最终标题 | A 通过，且最后的主标题包含目标名称 | 4 | 0 |
| C　查页面轨迹与终点内容 | B 通过，当前导航与终点一致，按脚本顺序记录导航与主标题，另查终点内容 | 0 | 0 |

实验在 Windows、Node.js 24.19.0、无头 Chromium、1440 × 900 视口下运行。每轮 17 次独立启动。共运行 3 轮。三轮计数相同。每个组合重复 3 次，只有 17 种组合。没有测模型能力或运行速度。

### 拆开看为什么相差四条

| 浏览器干预 | 应放行 | 应拦下 | B 仍会放行的错误 |
| --- | --- | --- | --- |
| 正常 | 三条 | 无 | 无 |
| 阻止所有主导航点击 | 无 | 三条 | 浏览仓库 |
| 只阻止进入状态页 | 打开指令 | 查看状态、浏览仓库 | 浏览仓库 |
| 只阻止进入指令页 | 查看状态 | 打开指令、浏览仓库 | 浏览仓库 |
| 仅在查看状态时隐藏正文，保留标题 | 无 | 查看状态 | 查看状态 |
| 仅在查看状态时隐藏可选的角标 | 查看状态 | 无 | 无 |
| 移除全部干预，重新启动 | 三条 | 无 | 无 |

浏览仓库的起点和终点相同。应该先到指令页，返回仓库，再到状态页，用品牌按钮回仓库。三次不同的拦截仍留下正确的最终标题。单看终点无法区分这些情况。另一次，状态页标题确实出现，用户却看不到状态内容。反过来，角标可有可无，缺角标仍应通过。

C 在当前样本上记录活动导航与主标题相符时的页面顺序。指令页检查编辑区有布局区域，状态页查可见正文中的“目录与副本健康度”，仓库查有文字且占据布局区域的内容区。这些信号适合这次比较。编辑区被遮挡、正文数据错误、角标本身成为交付目标时，这些信号不足。空态是否合法要回到项目约定。

**实验边界。** 浏览仓库时，C 只在终点核查仓库内容。中间的指令页和状态页只核对导航与主标题。隐藏正文的样本只测了以状态页为终点的路径。若中间页标题正常但正文未加载，C 没有对应的内容断言。现有结果不能证明这种故障也能被发现。

**建议只迁移判断依据。** 在真实路径要求经过的每个页面，用已有断言等待目标内容。两页都要访问但先后不限时，两种顺序都应通过。若用户只承诺最终落盘，直接读回文件即可。研究脚本使用页面变化记录和固定采样等待，不宜直接充当正式验收脚本。

### 证据与复查

本轮复用此前已构建的工作台。仓库版本为 `303a5aaac91b2ca23b6fa6fd03543adb1ad2b546`。验证脚本的 SHA-256 为 `6824296fee7bb49af6d3fdeee65c3688b115b3331b2109f8e63f9e600623c00e`。三轮都在内存中核对驱动函数文本未变。实验记录的构建入口摘要只能识别入口文件，无法证明全部前端文件与当前提交一致。

本机在仓库根目录保留 `artifacts/software-factory-291/`。其中的 `compare.mjs` 是独立研究脚本，复用正式驱动。以下命令要求本地已有工作台构建和 Playwright 浏览器。复跑会在该目录下新建一轮证据。

```sh
node artifacts/software-factory-291/compare.mjs
```

从本轮已有记录独立核数可用以下命令。每行按轮次和判据依次显示样本数、应拦却放行数、应放却拦下数。仓库文档随附样本矩阵，原始截图与脚本保留在本机。

```sh
node -e "for(const d of ['trial-8JaKes','trial-yDPYjG','trial-Vho3ha']){const r=require('./artifacts/software-factory-291/'+d+'/observations.json').results;for(const k of ['A','B','C'])console.log(d,k,r.length,r.filter(x=>x[k]&&!x.expected).length,r.filter(x=>!x[k]&&x.expected).length)}"
```

三轮 51 份原始回执均可读取，保留截图和页面文本。原驱动均报通过。B、C 是附加观测得到的研究判断。样本由研究者选择，固定顺序重复。结果支持优先试用 C，尚未证明正式脚本已修复、其他平台有效或可以免除人工验收。

## 二、同一种思路，换任务后应改选办法

| 用户的实际承诺 | 先借用什么 | 哪项事实会改变决定 | 可复用的部分与边界 |
| --- | --- | --- | --- |
| [#288 从链接启动命令](../../agents/skill-p1-acceptance.md) | 已有链接启动、协议解析和导入测试 | 作为主程序启动必须收到协议。作为模块导入应保持安静 | 都要按真实用法判断。这里查输出和导入副作用，无需浏览器。Windows 证据仍无法填补 macOS |
| [#289 补齐预设](../../agents/skill-p1-acceptance.md) | 已有接口对照、预览摘要、目录和回执比对 | 用户选择补齐时，旧副本要保留。明确要求更新时，同一旧副本应刷新 | 比较同一模式下的结果。要求两个入口默认行为完全相同会误判 |
| [配置导入覆盖](../../agents/skill-review.md) | 已有历史缺陷 C 和隔离回放命令 | 确认后目标变化，旧计划应被拒绝。重新确认后才可执行 | 核对拒绝时原文件完好。仅凭界面报错无法确认 |
| 性能修复已发布 | 借用 [OpenAI 线上复查](https://openai.com/index/how-openai-performance-factory-keeps-chatgpt-fast/) | 原受影响人群没有恢复时重开调查。只有部分恢复时单列剩余影响 | 有合适的现场信号才适用。此行为外部案例，本仓未运行 |
| [门店收取预约意向](cases.md) | 现有登记编号、预约簿和确认记录 | 承诺改成正式预约时，需另查占位和确认。只承诺登记时不能声称占位 | 借用承诺与事实的对应关系。门店例为推演，未做实地试验 |

[SEI 的软件产品线研究](https://sei.cmu.edu/library/variability-in-software-product-lines/)解释了如何为一组产品保留共同资产和可变部分。应用到这里，真正可复用的是“找到能区分成功、失败和合理例外的观察”。浏览器、命令行、目标目录、线上指标、预约簿各有适用条件。只有反复出现的相同工作才值得提取为共同实现。

## 三、本仓哪些知识可以直接复用

在 [engineering-canon](../../../.agents/skills/engineering-canon/SKILL.md) 目录运行 `node scripts/canon.mjs cards` 和 `node scripts/canon.mjs lookup --q "查询词"`。本机参考层可用。以下记录区分了直接命中、正文提及和未覆盖。书页编号沿用知识库返回的锚点，本次没有复查原书扫描页。

| 查询词 | 2026-12-16 读取结果 | 对本研究的决定 |
| --- | --- | --- |
| `Test Behavior, Not Implementation`、`Prove It Works` | 两张原则卡，B15 p.91、B11 p.222、B40 p.68 | 公开入口和实际结果已有明确要求。把导航样本作为新证据，无需再造同义原则 |
| `Encode Lessons in Structure` | 原则卡，B09 p.156、B22 p.87 | 原则已存在。下一步应验证项目里的具体检查 |
| `Work in Progress`、`Canary Release` | 分别命中 Lean Management（B45 p.66）和 Canary Deployment（B38 p.266）的正文 | 可以继续查已有资料。先确认适用条件，不凭名称重复建卡 |
| `Essence` | 参考层返回 No Silver Bullet 的正文，B42 p.115，讨论软件的固有困难 | 同一个英文词具有不同含义。此处应回到 OMG 的具体规范 |
| `Experience Factory`、`Evidence-Based Software Engineering`、`Quality Improvement Paradigm`、`Goal Question Metric` | 共享知识库未覆盖。上述查询返回 `NOT_COVERED` | 优先保留外部原始出处。先试这些方法能否改变“复用还是自研”的决定 |
| `Architecture Tradeoff Analysis Method`、`Quality Attribute Scenario`、`Software Product Lines`、`AI-DLC` | 共享知识库未覆盖。上述查询返回 `NOT_COVERED` | 用项目出现过的取舍检验，再决定是否需要长期收录 |

这里的“未覆盖”只陈述当前检索结果。它可能来自别名、索引或资料范围。检索命中也不能自动证明语义匹配。完整书目仍沿用[原有工程书单](../2026-12-06-harness-software-engineering-top50-books.md)。本轮没有另建知识库或修改现有卡片。

## 四、给下一位执行者的选择样例

以下是系统 1 将来可以交给用户的一份建议。它使用本轮研究结果。这里不改变仓库的正式流程。

**要决定什么。** 工作台导航能否交给自动检查。用户担心页面从未打开却被报告成功。

**现有能力。** 本仓已能安全启动、操作并保存页面证据。原脚本在设计的故障上仍报通过。增加最终标题能发现一部分错误。

**可选方案。** 如果只承诺打开单页，可以在现有脚本中核对目标内容和当前导航。如果还承诺来回切换，就要在每次有意义的跳转后确认到达。若无法稳定观察页面，暂保留人工复核，把缺少的证据说清楚。

**建议与代价。** 为浏览仓库选第二种。需要维护各页可见内容和合法空态。不要锁定特定技能名称或角标数。现有工具覆盖这些观察，无需新建运行器。

**选择后再做什么。** 经项目方选定后，系统 2 才负责把检查接回原验证入口。重放正常、受阻、近似例外和恢复样本。再加入未参与设计的新样本，例如导航高亮正确但内容仍停在上一页。换一个执行者复跑，保留误拒和漏报。页面设计或约定变化后重新评估。

**什么情况下撤回。** 新规则因合法空态反复误拒，或某条受阻路径再次通过，就撤回该规则的独立放行资格。保留有效的证据采集能力。将失效样本和适用条件交回系统 0。

## 五、用相同回执回答两个问题

**要检验的选择。** 工作台案例要求观察页面。换成写作工具，哪一步还能复用？先固定两项承诺。第一项只判断指定候选稿是否通过检查。第二项要求交付文件与已通过检查的指定候选稿逐字节相同。

**实测对象。** 在 Windows、Node.js 24.19.0 下从 `anti-ai-writing-kit-zh` 的提交 `2586d33b702a23604f6ee9fcd75debc670806f0e` 提取 [检查脚本](https://github.com/evelynyaxueke/anti-ai-writing-kit-zh/blob/2586d33b702a23604f6ee9fcd75debc670806f0e/scripts/check-final.mjs)、依赖、同版本规则与[原有测试](https://github.com/evelynyaxueke/anti-ai-writing-kit-zh/blob/2586d33b702a23604f6ee9fcd75debc670806f0e/tests/check-final.test.mjs)。在隔离目录运行，未读取工作区修改版规则。原有测试 4 项通过。下面是另做的文件对照。

| 样本 | 原命令的实际结果 | 能证明什么 |
| --- | --- | --- |
| A　周一收到了12份申请。 | 退出 0，29 字节，候选稿摘要以 `052295fd175f` 开头 | A 通过所选规则 |
| B　周一收到了13份申请。 | 退出 0，29 字节，候选稿摘要以 `023ec303e838` 开头 | B 也通过，长度相同，内容与 A 有别 |
| 上游测试中的待复核句 | 退出 1，无通过回执 | 内容被规则拦下 |
| A 末尾加一个换行 | 退出 2，无通过回执 | 输入不符合约定，不能判为内容不合格 |

**只改变承诺。** 第一项直接复用原命令。第二项固定 A 的成功回执，另从目标文件读取原始字节并比较完整 SHA-256 摘要。依次读取 A、B、异名同内容副本、缺失文件、恢复后的 A，得到一致、不一致、一致、未验证、一致。这里用本地文件模拟交付目标。没有发送稿件，也没有检查真实接收端。

**如何复跑。** 在该提交的干净副本中执行 `node --test tests/check-final.test.mjs`。准备表中四个文本文件，按 UTF-8 保存，不带字节序标记。仅最后一项带末尾换行。第三项沿用原测试 `review candidate blocks final delivery` 的输入。以下命令在该副本根目录运行，把占位符换成实际参数。

```sh
node --input-type=module -e "import {buildActiveRules,activeRulesSha256} from './scripts/print-active-rules.mjs'; console.log(activeRulesSha256(buildActiveRules(process.cwd())))"
node scripts/check-final.mjs --input <文件> --format text --fail-on review --rules-sha256 <规则摘要>
node --input-type=module -e "import {readFileSync} from 'node:fs'; import {createHash} from 'node:crypto'; console.log(createHash('sha256').update(readFileSync(process.argv[1])).digest('hex'))" <目标文件>
```

本次规则摘要为 `4172755c5f8383843a0792eb4f129eb243eccde55e3a7094293b2e8ca1a8a4fd`。规则摘要识别规则版本。文件比对使用 A 的 `candidate_sha256`。表中仅为阅读截短了摘要。若交付允许改换行或改变编码，先按新承诺重新定义等价条件。

**边界。** 这个试验只检验了能否构造两项可区分的任务。既有工具已充分回答第一项。第二项多一次目标读回就能判断。尚无证据表明需要新建技能。独立执行者能否自行做出这一选择，见[下一轮评测设计](../../software-factory/evolution.md#用陌生项目检验迁移)。

## 六、先查哪件事会改变选择

2026-12-17 · [项目选型步骤](../../software-factory/practice.md#找出会改变选择的事实) · [八种情形的判读结果](../../software-factory/practice.md#换一组样本再决定) · [脱敏观察记录](navigation-2026-12-17.json)

[NASA 的决策分析](https://science.nasa.gov/wp-content/uploads/2023/04/nasa_systems_engineering_handbook_0.pdf#page=178)提出，消除某项不确定性是否值得投入，取决于它能否改变候选排序。[英国政府服务评估](https://www.gov.uk/service-manual/service-assessments/how-service-assessments-work)建议用原型检验风险最高的假设。本仓将这两点用在系统 1。先问什么结果会改选，再查这个结果。对使用者有强制要求的检查，无论是否影响排序都要保留。

**复用已有能力。** 在 `07e0698` 运行 [#289 的对照命令](../../software-factory/practice.md#预设里的旧副本该不该动)，实际命中 1 项并通过。测试同时包含旧版和缺失副本，检验了两种模式各自的结果和旧确认的拒绝。需要向用户确认的是旧版的处置意图。两个入口已经能表达这项区别，无需再设计一个同步模式。

**改造原判据。** 对 [#290](https://github.com/parkth1026/parking-agents/issues/290)，前一组 17 项样本没有检验往返途中只有标题可见的情况。按[浏览要求](../../../.agents/skills/verify-skill-manager/features/browse-catalog.md)，套装卡片和技能列表允许只出现一种。故障样本能淘汰宽松规则，合法样本能淘汰过严规则。两个方向都需要。

**复核更正。** 首版七种情形中的“隐藏卡片”同时隐藏了三类对象。[工作台实现](../../../apps/skill-manager/src/views/SkillsCatalogView.tsx)为核心套装、预设、外部委托使用同一个样式类 `.suite-card`。隐藏全部卡片无法判断检查是否认错对象。新增 `decoys`，仅隐藏核心套装与技能行。在三次首页观察中仍各有 5 张其他卡片。原先在七种情形没有错放的逐页判据，每轮都放过新增故障。下文只统计重新采集的八种情形。前一版的 21 条记录不并入本次分母。

### 观察条件

1. 在同一提交、Windows、Node.js 24.19.0 下，按[验证技能](../../../.agents/skills/verify-skill-manager/SKILL.md)检查依赖与构建。用原 `run-verify.mjs --feature browse-catalog` 入口。每次独立启动进程、临时用户目录、随机端口和无头 Chromium。核对健康检查返回的进程号和端口。未修改产品或验证技能。
2. 在试验进程中预加载浏览器观察脚本。在页面首次打开前用 `page.addInitScript` 注册监听。页面载入后，仅对该页添加样式。记录中 `inputs` 每行依次为情形名、隐藏目标、预期是否放行。非空目标应用 `display:none!important`。正常和恢复使用新进程，不隐藏元素。研究记录保留观察值，临时脚本未作为项目工具发布。
3. 在每次按钮点击被页面处理前，以及最后关闭浏览器前采样。五次依次是首页、指令、首页、状态、首页。记录导航和标题。确认它们在所有运行中一致后，合并为 `route`。这次顺序由脚本确定。不能从中推导出用户必须按此顺序访问。
4. 每轮按表中固定顺序运行。共三轮，每轮八项。检查被隐藏目标仍存在，且没有布局区域。干预未生效、实例身份不符或观察缺失时，停止统计并单列原因。本次 24 次均取得记录。每条 `proofSHA256` 只供持有本地原始回执的人比对。摘要无法独立还原原始证据。

### 从观察值复算

每个计数对为「有布局区域且可见的数量、匹配总数」。`home` 记录三次首页，每次依次保存同样式卡片、技能行、有无可见文字分区、核心套装、预设、外部委托。后三项按 `article[data-suite]`、`article[data-preset]`、`article[data-delegated]` 分开计数。技能行用 `article[data-skill]`。这些标记只用于区分本次样本。它们不保证文字和行为正确。

`editor` 是指令页文本框，`status` 是状态页异常筛选控件，`health` 表示可见文本中有“目录与副本健康度”。`original` 来自原验证入口。其余四个判据共享相同的页面序列，每次都已匹配预期标题和导航。终点分区判据近似先前的 C，采样时间和页面记录方式有变化，两个实验不合并。

在仓库根目录运行 `node`，粘贴以下代码。每轮按原入口、终点分区、同样式卡片或技能行、核心套装或技能行、核心套装和技能行的顺序输出。每对数值依次为错放数和误拒数。三轮各应得到 `[[4,0],[4,0],[1,0],[0,0],[0,2]]`。

```js
{
  const { inputs, records } = require('./docs/research/software-factory/navigation-2026-12-17.json')
  const check = require('node:assert/strict')
  check.equal(inputs.length, 8)
  check.equal(records.length, 3 * inputs.length)
  check.equal(new Set(records.map(r => r.proofSHA256)).size, records.length)
  for (const round of [1, 2, 3]) {
    const rows = records.filter(r => r.round === round)
    check.deepEqual(rows.map(r => r.label), inputs.map(i => i[0]))
    const errors = Array.from({length: 5}, () => [0, 0])
    rows.forEach((r, i) => {
      const pages = r.editor[0] > 0 && r.status[0] > 0 && r.health
      check.equal(r.home.length, 3)
      for (const [cards, skills, , core, presets, external] of r.home) {
        for (const k of [0, 1]) check.equal(cards[k], core[k] + presets[k] + external[k])
        if (r.label === 'decoys') {
          check.ok(core[1] && skills[1] && presets[0] && external[0])
          check.equal(core[0] + skills[0], 0)
        }
      }
      const broad = r.home.every(([cards, skills]) => cards[0] > 0 || skills[0] > 0)
      const either = r.home.every(([, skills, , core]) => core[0] > 0 || skills[0] > 0)
      const both = r.home.every(([, skills, , core]) => core[0] > 0 && skills[0] > 0)
      const scores = [r.home.at(-1)[2], pages && broad, pages && either, pages && both]
      check.deepEqual(scores, r.scores)
      const expected = inputs[i][2]
      const verdicts = [r.original === 'PASS', ...scores]
      verdicts.forEach((pass, j) => {
        if (pass !== expected) errors[j][Number(expected)]++
      })
    })
    console.log(round, errors)
  }
}
```

**证据限制。** 初始目录有内容，未覆盖合法空库、正文错误但仍可见、控件被遮挡、慢加载和写入。采样时页面有布局不能证明用户可操作。按 [Playwright 的用户可见行为与等待建议](https://playwright.dev/docs/best-practices)等待约定内容，并在证据不足时区分环境和产品失败。以上比较只用于选判据。

## 在项目入口重跑

2026-12-19 在 Windows、Node.js 24.19.0 上，按[导航复核表](../../../.agents/skills/verify-skill-manager/features/README.md#导航复核)运行。三组用同一前端构建，文件树摘要前 12 位为 `4682c09868d8`。历史检查取自 `4d07571`，应用仍用当前版本。早期旧版记录出现宿主路径，已排除。复核程序先过滤宿主配置覆盖变量，再启动子进程。三组均设置虚构宿主路径，36 份页面文本均未出现该路径。

| 条件和路径 | 正确行为 | 旧检查 | 撤去浏览时的状态页检查 | 新检查 |
| --- | --- | --- | --- | --- |
| 正常，三条 | 到达各目标 | 3 通过 | 3 通过 | 3 通过 |
| 全拦，浏览与指令 | 停在仓库，未到指令页 | 2 漏报 | 2 检出 | 2 检出 |
| 全拦，状态 | 停在仓库，未到状态页 | 漏报 | 检出 | 检出 |
| 只拦状态，浏览 | 第二次离开仓库失败 | 漏报 | 漏报 | 检出 |
| 只拦状态，指令 | 能进入指令页 | 通过 | 通过 | 通过 |
| 只拦状态，状态 | 停在仓库，未到状态页 | 漏报 | 检出 | 检出 |
| 解除拦截，三条 | 到达各目标 | 3 通过 | 3 通过 | 3 通过 |
| 整组退出码 | 有漏报时非零 | 1 | 1 | 0 |

三组各 12 条，逐条检查服务进程、端口、拦截记录、文本与截图。新检查在浏览路径记录五次页面状态。一次复核需要启动 12 次独立服务和浏览器。判据随页面约定维护，复核还依赖驱动的插入位置和旧提交。驱动结构变化时，要重验能否撤去指定检查和观察点击。单次日常检查仍可只跑一条路径。

另在试验浏览器改变页面内容，单独运行新检查。只留技能行、只留核心套装、指令页改成约定空态，三次均通过。隐藏编辑区、把编辑区改为只读、状态页保留导航与标题却换成仓库文字、隐藏核心套装与技能行但保留其他卡片，四次均在对应页面失败。七次试验不计入上表。这里只模拟了空态显示，没有证明后端能产生该状态。
