# quick-validate 的判定细则

SKILL.md 第 5 步只写「跑什么、四个退出码各是什么意思」。要改校验器、要判断某个 frontmatter 写法会不会被拦、
或者拿到 `UNDECIDABLE` 想知道为什么时，读本文件。

## 支持子集与越界失败关闭

规则集：name kebab-case ≤64；description ≤1024 且无尖括号；compatibility ≤500；**键分诊**（下述）。合法 → `PASS`（退出码 0）；违规逐条列规则名（退出码 1）；参数缺失出用法（退出码 2）；frontmatter 含解析器支持子集外的构造时报 `UNDECIDABLE`（退出码 3）——**既不判 PASS 也不判 FAIL**，因为读不到宿主会读到的值，猜一个比没有门禁更危险。支持子集（与宿主 YAML 语义对齐）：单行/多行 plain 标量（含行尾注释剥离与续行折叠）、双引号标量（含 `\"` `\n` `\uNNNN` 等转义）、单引号标量、块标量 `|` 与 `>`（含 strip/clip）、嵌套块父键；越界即失败关闭：flow 集合 `[...]`/`{...}`、跨行引号标量、单引号双写 `''`、块标量 keep chomping `+`。越界只有落在被校验的键（name/description/compatibility）上才阻塞判定——`allowed-tools: [Read, Glob]` 这类合法 flow 序列不影响 PASS。打包门同样拒绝无法判定的技能。CRLF 与 LF 同判定。

## 键分诊

**键分诊**：未知键**不判失败**，只提示。理由是枚举宿主的键集必然落后——官方 `quick_validate.py` 正因为拿白名单当判定依据，拒掉了 31 个官方技能中的 24 个（`user-invocable`、`version`、`argument-hint` 都是宿主真实支持却不在表内的键）。这条规则真正能防的是**必填键拼错**：`descrption:` 写错了技能就没有触发面。所以改为——与已知键编辑距离 ≤2 且 ≤ 键长/3 的未知键判**拼写错误**（退出码 1，报出建议键名）；其余未知键只出警告。已知键集含官方 6 项与 changelog 逐条求证的 12 项宿主 skill 键（`disable-model-invocation`/`argument-hint`/`user-invocable`/`effort`/`model`/`context`/`background`/`agent`/`disallowed-tools`/`display-name`/`default-enabled`/`fallback`），比对前按 kebab/snake/camel 归一（宿主对部分键接受三种写法）。

## 全仓复扫防腐化

键集腐化只有在真实语料上才暴露（单技能 fixture 看不见），所以 `run-tests.mjs` 有一条**全仓复扫**：进程内直接调 `validateSkill()` 遍历本仓全部技能，任一失败即测试失败（实测 58 个技能 20ms；换成 spawn CLI 要 48 秒——这条回归能常设，前提是走进程内调用）。非本仓布局的宿主自动跳过。

## 触发模式检测（2026-10-04 三档口径）

PASS 输出末尾给一行**触发模式**检测（信息性，不挡退出码；检测自身异常保持沉默，不制造新假红）。三档语义见 writing-guide「frontmatter 与 description」。判定按优先级短路：

1. **手动专用**：frontmatter `disable-model-invocation: true` 或 openai.yaml `allow_implicit_invocation: false` 任一命中即判；并报告开关是否齐全（双开关=frontmatter 键 + yaml false，范例 wait-what）。
2. **名字触发·条款式**（过渡形态）：无开关，description 含点名条款关键词（`点名`/`显式调用`/`explicitly names`/`explicitly invokes`）。条款判定优先于名字式——含点名条款的 description 即便很短也不是纯名字。历史技能的大段「仅当用户点名…」description 都落这里；迁移到规范形态=改写成名字中英双语。
3. **名字触发·名字式**（规范形态）：无开关无条款，description 含技能 name，且把 name 全部出现与分隔符（`/ · — ： : ( ) （ ） 【 】 空格 连字符`）剔除后剩余可见字符 ≤16——即 description 只剩名字的中英双语表达。
4. **语境触发**：其余（全描述）。

**声明一致性**：design.md「意图与触发场景」节的「触发模式：…」行存在时做比对——`手动专用`→期望手动专用；`名字触发`→期望名字触发；`仅显式点名/仅点名`（严格变体）→名字触发与手动专用都算自洽；`语境触发`→期望语境触发。不一致出警告（仍 PASS），修法二选一：改声明，或补齐对应开关/description 形态。无声明时报「未声明模式」，不构成任何信号。

阈值 16 的依据：规范名字式=英文名+中文名+分隔符，实测 `local-mr-squash / 本地 MR squash 合并` 剔除后余 12 字符；任何带「做什么」动词短语的 description 都远超此值。改阈值须同步改本节与 run-tests 的检测用例。

## 双语伪术语膨胀检测（Issue #239）

取消 `2 / 5` 固定英文词数上限后，为阻止普通短语被批量包装成首字母大写双语标签，`quick-validate` 对中文主体技能（去代码块后汉字 ≥100）附加两项信息性警告（不挡退出码，英文第三方技能不受影响）：

1. **双语括号重复标注**：同一多词首字母大写英文括号注疏在正文出现 ≥2 次（违反「首次出现仅注一次」）。
2. **双语伪术语密度偏高**：多词首字母大写括号标签总数 ≥6 且占非空正文行数比例 >12%（高风险边界应写操作性定义，而非堆砌伪术语）。

## 知识底座提示（Issue #245）

`quick-validate` 在 PASS 与 FAIL 两条路径末尾各输出一段「知识底座」提示，**任何情况都不改变退出码**：

1. **探测**：先找与 Creator 同级安装的 `engineering-canon/scripts/canon.mjs`，再向上找仓库孵化位 `.agents/skills/engineering-canon/`；`--canon-script <path>` 可显式指定。自动探测不到时只输出「跳过」，Creator 单包分发照常工作；显式指定的路径不存在则显示「未能扫描」，因为那是配置写错，不该伪装成没装。
2. **扫描**：调用 `canon.mjs scan --file references/design.md --file SKILL.md`（子进程 30 秒超时）。卡片的规范原词（`active`）与失败现象描述（`colloquial`）都算命中，逐行定位，跳过 Markdown 标题行；义项守卫（`contextGuard`）按整段判断。`scan` 只读卡片层，参考层配置写错不影响它。每张卡最多列 5 处位置。
3. **AC 覆盖**：design.md「验收条件」节写出了概念本身（中文名 `zh` 或 `active` 词）才算「AC 已写明」，按整节判断，不要求与命中行同一行。不比对 `conceptId`，因为同名多义的卡共用它。只在 AC 里描述现象不算覆盖，这正是需要补边界的地方；未写明时附卡片反例，提示把边界问句的答案写成 AC 或 `run-tests.mjs` 断言。design.md 没有「验收条件」节时显示「design.md 无验收条件节」，不误报未写明。
4. **canon 报错或超时**时显示「未能扫描」，同样不挡退出码。

收益回放：`fixtures/canon-audit/issue-137-design.md` 是 #137 立项时的真实 AC。「reviewLoops 每次打回递增」没有写同一 commit 重放时怎么处理，后来 5d6fbd5 修的正是重放重复扣次数。`run-tests.mjs` 断言提示能在这份旧草稿上报出幂等性并定位到 AC-3 行，写明幂等后转为「AC 已写明」。

已知噪声：本身就在讲这些概念的文档（如 engineering-canon、harness-lexicon 的设计文档）会出现只提到概念、并非缺边界的命中；提示只给信息，由作者判断。
