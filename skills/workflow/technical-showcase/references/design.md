# design: technical-showcase

## 意图与触发场景

- 目的：让 agent 制作的 51WORLD 对外技术展示，内容讲得清、经得起客户核对，页面品牌统一、英简双语、离线可用。
- 触发模式：语境触发。项目 `AGENTS.md`「界面样式规范」要求新建或修改对外技术能力展示页、客户演示 HTML、技术宣传页时使用本技能，所以 description 写全做什么和何时用。
- 典型说法：「把 Scene Agent 做成对外展示页」「给客户做一个 WebGL 和 UE 的对比演示」「更新 OICT 说明书页面的文案」「先帮我理一下这项能力怎么给客户讲」。
- 产出：① 讲解稿（Markdown，交用户确认）；② 单文件离线 HTML；③ 验收记录。

## 设计取舍

- **三层结构：原则 / playbook / 规范**（参照 pstack 的 principle / playbook / mode 分层）。SKILL.md 只做路由：硬规则触发表、原则索引（名称 + 适用时机）、playbook 索引、规范索引，不复述下层内容。原则是可单独引用的叶子；playbook 定步骤顺序与回复格式，按名称引用原则；规范只写页面实现。
- **不拆技能**（2026-12-18 用户裁定）。`principles/` 与媒介无关，不引用页面实现；出现第二个媒介复用时，可整目录抽成 `principle-*` 技能。
- **索引一致性由代码检查**。原则、playbook 的增删必须同步 SKILL.md 索引，`run-tests.mjs` 校验，不靠文字提醒。
- **理由只留改变判断的一句**。遵循 parking-skill-creator「解释为什么」，同时按 pstack「只保留改变决策的文字」删去背景叙述。
- **讲解稿是必经确认点**。内容错误在页面完成后才暴露，返工成本最高。讲解稿把受众、主张、证据、边界和名称表固定下来，也是页面文案的依据。只改样式或修缺陷时可以跳过，但须说明理由。
- **案例与规范分离**。旧版把 OICT 页面的颜色、方案名和图标尺寸写成规范，属于过拟合。现在通用规则只引用变量名，具体取值进 `references/cases/`。
- **变量只存一份**。取值只在 `assets/showcase.css` 和 `components/showcase/theme.css`，文档只写变量名和用途。
- **自由度分级**：
  - 低：构建（`scripts/build-page.mjs`、`scripts/react/pages.mjs`）、模板目录名、离线单文件、公共区边界注释。
  - 中：playbook 步骤顺序、三种叙事结构、讲解稿字段、验收清单。
  - 高：具体文案、章节划分、证据选择，由 agent 按原则判断并交用户确认。
- **两条构建路径并存**。原生 HTML 路径服务已有页面和轻量页，只需要 Node 运行时、不装依赖；React 路径服务新建交互页。两条路径共用标志和 `showcase.css`。
- **React 构建不写入技能目录**（2026-12-22 实测）。安装器把副本内新增的文件判为本地已改动，此后跳过该副本的更新和卸载。所以交付页在任务构建目录的工具链副本里构建；技能目录只在源码仓库里维护公共层时构建。
- **浏览器验证只用内置 headless shell，并提供现成检查命令**（2026-12-22 实测）。agent 各自写的一次性 Playwright 脚本用系统 Chrome 的新 profile 启动，Chromium 153+ 每次触发一次 Windows 登录失败，一轮评测 9 次启动就把账户锁死。所以 `npm test` 改为 `chromium.launch({ headless: true })`，去掉 `CHROME_PATH`；交付页检查并入 `npm test -- <文件>`，agent 不再自己写启动脚本。

## 验收条件

| 编号 | 条件 | 类型 |
|---|---|---|
| AC-1 | 制作页面前产出讲解稿，并交用户确认；讲解稿含受众与决策问题、一句话能力、主张–证据表、条件与边界、名称表、披露范围 | manual |
| AC-2 | 一句话能力含输入、条件和可见结果，不用形容词代替数据 | manual |
| AC-3 | 每个主张都有证据，并标有证据等级；示意和推断不作为结论；来源已写明的内容不降级为推断或待查证 | manual |
| AC-4 | 对比只改一个变量，并区分技术名称和配置名称；区分交付包限制和技术上限 | manual |
| AC-5 | 关键条件与边界在第一层或第二层可见，不放进悬停提示或弹窗 | manual |
| AC-6 | 同一对象全篇只用一个名称（标题、图例、替代文字、文件名） | manual |
| AC-7 | 交付件为单个 HTML，默认不超过 10 MB。离线打开没有网络请求和控制台错误 | script（`scripts/check-size.mjs` 检查成品，`npm test` 覆盖基准模板） |
| AC-8 | 320–1440 px 没有横向溢出；默认只制作 English 和简体中文，切换时保留交互状态 | script（`npm test`）/ manual |
| AC-9 | 技能自身的引用路径全部可达；`build-page.mjs` 两次构建结果一致；文档中的变量名在样式文件里存在；SKILL.md 索引与 principles/、playbooks/ 一致 | script（`run-tests.mjs`） |
| AC-10 | 通用规范不含案例专属取值（OICT 的颜色值只出现在 `references/cases/`） | script（`run-tests.mjs`） |
| AC-11 | 核心机位首屏可见或常显可选，精简后关键细节和对比条件可核对 | manual |

## 迭代记录

<!-- 行格式: | 日期 | 改了什么一句 | 本轮 vs 上轮 won/lost/tie | 拆分建议结论(如有) |；只追加不回改 -->
| 日期 | 改了什么 | 轮次结果 | 拆分建议 |
| --- | --- | --- | --- |
| 2026-12-18 | iteration-1：重构为「表达原则 + 页面规范」两部分；新增讲解稿确认点、证据分级、案例分离、design.md 与 run-tests.mjs | 首轮；with 24/24、old 22/24、without 21/24 | 信号 1 命中（表达原则可复用），建议单技能内分层；用户裁定不拆 |
| 2026-12-18 | iteration-2：证据等级新增「声明」，写明「推断」「待查证」的适用范围（修复把素材已写明的输入要求降级为待查证） | 专项轮（仅能力题，题库换纪元不可比）；三组 9/9；with 组降级问题消失 | — |
| 2026-12-18 | 按 metaskill 三层重排：8 个原则叶子（principles/）、4 个 playbook（playbooks/）、SKILL.md 改为路由；去除原则与规范间的重复；索引一致性写进 run-tests | 未跑评测（按用户要求以规范对齐为主） | 维持不拆 |
| 2026-12-22 | 命令改为在本技能目录执行；去掉孵化位路径 `.agents/skills/technical-showcase/`（技能已进 `skills/workflow/`，安装后目录位置随宿主变化）；技能登记进 workflow 套装 | 未跑评测（路径修正，run-tests 全过） | — |
| 2026-12-22 | 原生 HTML 构建脚本由 Python 改为只用 Node 内置模块的 `scripts/build-page.mjs`、`scripts/check-size.mjs`，与仓库「技能脚本写 mjs」约定对齐；新脚本与旧脚本输出逐字节一致后再删除旧脚本 | 未跑评测（脚本迁移，run-tests 全过） | — |
| 2026-12-22 | React 工具链目录（原名 scripts/build/）被仓库根 `.gitignore` 的 `build/` 规则忽略：`pages.mjs`、`test.mjs` 从未进 manifest，安装副本里 React 路径一直缺文件。目录改名为 `scripts/react/`，随包分发 | 未跑评测（目录改名，npm test 全过） | — |
| 2026-12-22 | iteration-1（按 Creator 流程补齐评测）：3 题 × with_skill/old_skill/without_skill，触发题库 20 条 × 3 探针。本轮技能改动：路径修正、脚本迁 mjs、React 构建迁出技能目录、`npm test` 改 headless shell 并提供 `npm test -- <文件>` | 首轮；with 17/17、old 17/17、without 16/17（delta 0；耗时因供应商限流不可比，tokens 未测量）；触发 train 12/12、test 8/8（60 探针 0 无效） | 信号 3 命中：表达原则与 React 构建工具链同住一个技能，本轮两处维护都来自工具链；建议评估拆出工具链，是否拆分待用户裁定，本轮未拆 |
