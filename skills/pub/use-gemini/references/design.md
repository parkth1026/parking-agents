# design: use-gemini

交付状态：正式发布版（已晋级至 `pub` 分类；Orca 与系统 Chrome `Auto` 普通问答、Orca `Auto` + `Deep research` 完整端到端闭环、修订后零偏差复测与 6 题语境触发盲测均已通过）。

## 意图与触发场景

用户希望在任意具备浏览器能力的宿主里使用 Gemini 网页端的调研、分析、评审与媒体生成能力，并使用网页端独立计算的额度。产出是带会话 URL 的回复全文、转录和独立核对结果。

触发模式：语境触发

用户必须明确提到 Gemini。泛化的调研请求不触发，避免抢占其他调研技能，也避免未经用户选择就把内容发给外部服务。

| 类型 | 用户请求 | 预期 |
| --- | --- | --- |
| 正例 | 「让 Gemini 调研一下 WebGPU 渲染引擎的现状」 | 触发 |
| 负例 | 「帮我调研一下 WebGPU 渲染引擎的现状」 | 不触发 |

## 设计取舍

| 方案 | 结论 | 依据 |
| --- | --- | --- |
| 逆向 Cookie API / 混合快路径 | 不采用 | 2026-12-25 至 2026-12-26 实测验证了 Firefox + `uv` 快路径后主动弃用：非官方 RPC 协议存在上游变更脆性与风控灰度风险，真实长回答末尾夹带 `<ElicitationsGroup>` 原始前端标签，且不支持 `Deep research` 与精确思考档位；统一回归正规浏览器会话操作 |
| 官方 Gemini API 或 CLI | 不采用 | 独立计费或占用开发工具额度池，不使用网页端独立额度 |
| 固化选择器的浏览器脚本 | 不采用 | 页面改版后会失效，还要另行维护登录态 |
| 文字协议、带日期的界面观察、结构自测 | 采用 | 适用于多个宿主，定位由现场快照决定 |

- 错误回复也可能满足空闲条件，所以先判失败；`Deep research` 计划卡也会同时出现 `Response actions` 操作栏，所以 `awaiting_plan_confirm` 必须先于 `completed` 判定。
- 用户未指定模型时默认选 `Auto`：`2026-12-24` 与 `2026-12-26` 实测显示，`Auto` 在 Orca 与系统 Chrome 的普通问答及 `Deep research` 计划生成中 3/3 成功，而 `Neon High` 4/4 触发服务端软错误；用户显式指定模型时仍严格按指定选择。仅在未指定模型且 `Auto` 不可选时按唯一排序降级，因为菜单描述不保证能比较能力高低。
- 前端 `executeGraphqlStream` 静默断开（`status: 0`）会使页面停在 `Thinking…` 但服务端已落盘结果；在已生成 `/app/<id>` 且超过等待检查点时，统一新开临时只读标签页核对落盘状态（不直接刷新活动标签页以免丢失草稿或打断页面状态），不点停止也不重发，守住发送操作的非幂等边界。
- 自测只查结构与路径规范。对规则文案做关键词匹配，不能证明规则正确，还会阻碍改写。
- 外发检查依靠执行者遵守，技能文档没有运行时拦截能力。

## 验收条件

| 编号 | 条件 | 类型 | 状态 |
| --- | --- | --- | --- |
| AC-1 | frontmatter 合规，触发模式声明与检测结果一致，校验无告警 | script：`quick-validate.mjs` | 见迭代记录 |
| AC-2 | 必含文件、元数据、四节标题、引用路径、孤儿文件、占位标记、JSONL 样例与文档零硬编码宿主扫描根路径通过结构检查 | script：`run-tests.mjs` | 见迭代记录 |
| AC-3 | 技能正文无宿主工具名，目录脱敏扫描至少 6 个文件且 0 命中 | script：仓库门禁 | 见迭代记录 |
| AC-4 | 兄弟技能、`config/` 与根 `package.json` 零改动 | script：Git 检查 | 见迭代记录 |
| AC-read-through | 通读全部文件，确认无反向规则、无个人信息、`SKILL.md` 无宿主命令，并明确修根因（服务端错误与地区拦截禁止自动重试或兜底掩盖）与幂等性（发送操作非幂等，按本轮基线判重且禁止重复点击发送）边界 | manual | PASS（经 Codex 只读复审、OMP 实测修订与用户授权晋级） |
| AC-live-smoke | 已登录会话完成 1 轮普通问答和 1 轮 `Deep research`，核对计划确认、停止按钮、引用读取和去敏转录 | manual | PASS（见 2026-12-26 与 2026-12-27 迭代记录） |

`AC-live-smoke` 验收依据：`2026-12-26` 已在 Orca 内置浏览器完成已登录 `Auto` 普通问答与完整 `Auto` + `Deep research` 端到端闭环（计划卡生成、进度跟踪、Canvas 报告面板提取全文与 37 条内联链接及 26 条来源、10/10 GitHub 仓库独立核验、去敏转录、`doctor.ps1` `PASS`），并据此完成 F1–F18 规则与 DOM 观察修订；`2026-12-27` 按修订后规则完成零偏差实机复测（Orca `Auto` 普通问答标准点击发送 + 5 秒长度稳定读取 + Canvas 报告面板只读复核 + 去敏转录 + `doctor.ps1` `PASS`）及 6 题语境触发盲测（正例 3/3 命中、近义负例 3/3 零误触发）。

其余宿主后端首次使用前各补跑 1 轮，结果写回 `references/adapters.md`。

## 迭代记录

<!-- 只追加，不回改。 -->

| 日期 | 改动或证据 | 结果 | 未验证 |
| --- | --- | --- | --- |
| 2026-12-24 | 实机探测（Orca 内置浏览器，`native` 身份）：未登录 1 次发送返回 `OK`；已登录 1 次发送（Q8 授权）遇地区拦截 | 登录、模型切换、写入和标准点击可用；0 次已登录有效回复 | 地区拦截的根因；待验证控件见 `references/gemini-ui.md` |
| 2026-12-24 | 2026-12-24 协调会话实测（独立于 Q8，已脱敏，未入仓库文件，无会话 ID）：已登录 3 次发送均返回软错误，其中 `Neon High` 2 次、`Helium High` 1 次 | 未见地区提示；0 次已登录有效回复 | 软错误的根因 |
| 2026-12-24 | 初版：6 个文件，软错误归入 `error` 并先于完成判定 | AC-1 至 AC-4 的脚本检查通过 | `AC-live-smoke`；触发准确率未量化 |
| 2026-12-24 | 按审计修订：回复按轮次基线归属，追问先过外发检查，忽略检查改查文件路径，`clean` 兜底必须恢复原模式；自测改为按结构解析 | AC-1 至 AC-4 的脚本检查通过，自测反例按预期失败 | `AC-live-smoke` |
| 2026-12-24 | 三端真机实测与文档同步：Orca（已登录 `Auto`）、系统 Chrome 直连（`agent-browser --auto-connect`，已登录 `Auto`）、`agent-browser` 独立匿名会话均返回有效回复 `OK`；系统 Chrome `Neon High` 复现软错误并捕获 `button "Stop response"`；补齐直连 Chrome 配方并禁 `networkidle`；`doctor.ps1` 0 锁号 | 普通问答已实锤通，AC-1 至 AC-4 复跑通过 | `Deep research` 完整流程、`Neon High` 有效回复、上传与下载 |
| 2026-12-26 | 试验并弃用 Firefox + `uv` 逆向快路径，回归纯浏览器协议；保留 `run-tests.mjs` 宿主扫描根路径检查与 `AC-read-through` 的修根因/幂等性边界；实机执行 Orca `Neon High` + `Deep research`（记录 `textbox "What do you want to research?"` 与 `button "Deselect Deep research"`，超时 3 分钟重开会话为空，按协议停机且 `doctor.ps1` 0 锁号） | AC-1 至 AC-4 与 `package-skill.mjs` 打包自检通过；快路径代码已完全清除 | `Deep research` 换模型（如 `Auto`）后的计划确认与引用闭环、上传与下载 |
| 2026-12-26 | 复查 `Neon High` + `Deep research` 会话（25 分钟后服务端落盘软错误）；实机探测 Orca `Auto` + `Deep research`，捕获计划卡（`region "<调研主题>"`、`修改方案`/`开始研究` 与伴随 `Response actions`）及 `executeGraphqlStream` 静默断开（`status: 0`）致页面冻结根因；修订未指定模型默认选 `Auto`、`awaiting_plan_confirm` 优先于 `completed`、`/app/<id>` 检查点只读刷新核对及 `omp` 后端选择护栏 | AC-1 至 AC-4 全部脚本门禁复跑通过；`Auto` 普通问答与 `Deep research` 计划生成 3/3 成功 | `Deep research` 启动后的研究进度与引用链接 DOM、`Canvas`、`Guided learning`、上传与下载 |
| 2026-12-26 | 依据 Codex（`gpt-6.3-astra`）严格只读评审修复 8 项问题：P0 补齐交付代码与构建/测试钩子先审后测、最小隔离范围与高危改动确认；6 项 P1 修复显式指定 `Thinking level` 未指定模型时停下确认、按本轮基线核对新增用户消息、统一临时只读新标签页卡死核对与 `Deep research` 最终报告正文完成信号、发送确认后立即落盘 `main` 行与 `/app/<id>` 并定义空回复去敏状态行、`agent-browser --auto-connect` 绑定标签页编号并核对 URL 后显式关闭、协调 Windows 启动护栏与 `omp` 固定 profile 例外；4 项 P2 加固 `run-tests.mjs`（AC 行列数与描述校验、剥离 HTML 注释后再抽 JSONL、字符串时间戳校验、反斜杠宿主扫描根路径匹配） | `quick-validate.mjs`、`run-tests.mjs`（9/9）、`test-no-tool-names.mjs` 与 `check-public-sanitization.mjs`（6 文件 0 命中）全部通过，4 项 P2 边界反例按预期拦截 | `Deep research` 启动后的研究执行、引用链接读取与去敏转录闭环；`Canvas`、`Guided learning`、上传与下载 |
| 2026-12-26 | `omp` 严格真实用例端到端实测（Orca `Auto` + `Deep research`，`https://gemini.google.com/app/<id>`）：按修订前规则标 `FAIL` 并记录 2 处偏差（`DEV-1` 发送按钮 `Submit` tooltip 位移约 21 px 致标准点击静默未命中，改执行 1 次页面内 `.click()`；`DEV-2` 点击 `Open <标题> in Canvas` 打开侧栏读取报告与引用），走通全流程（计划约 7–8 分钟、调研约 46 分钟、10/10 仓库 GitHub 独立核验、去敏转录、`doctor.ps1` `PASS`）；据此完成 F1–F18 修复：放宽第 4 步单次 `.click()` 回退至静默未命中、明确 `Deep research` 报告面板归属与完成态（不单凭停止按钮消失、兼容中英混用进度与真实耗时）、补充自动开始防误触发与先检再点、解决 `git check-ignore` 返回 1 时的无人值守落盘冲突，并同步 `adapters.md` 与 `gemini-ui.md` 全部实测 DOM 观察 | `quick-validate.mjs`（两张工程知识底座卡 `AC 已写明`）、`run-tests.mjs`（9/9）、`test-no-tool-names.mjs` 与 `check-public-sanitization.mjs`（6 文件 0 命中）全部通过；`AC-live-smoke` 待修复后无偏差复测确认 | `Deep research` 修改方案（`Edit plan`）、追问、`Canvas` 导出与独立编辑、`Guided learning`、媒体下载、额度用尽提示 |
| 2026-12-27 | 修订后零偏差复测、语境触发盲测与晋级发布：Orca 内置浏览器 `Auto` 普通问答（标准点击直发、间隔 6 秒两次读取均为 317 字、去敏转录落外部 scratch、`doctor.ps1` 返回 `RESULT: PASS`）、已完成 `Deep research` 会话（`https://gemini.google.com/app/<id>`）打开 Canvas 侧栏复核正文 17,400 字与 37 条内联链接；6 题语境触发盲测正例 3/3 命中 `use-gemini`、近义负例 3/3 分别路由至 `research` / `gemini-api-dev` / `gemini-api-cli`；按发布流程 `git mv` 晋级至 `pub` 分类并登记 `config/catalog.json`（`ai` 分类）与 `config/skill-manifest.json` | AC-1 至 AC-4、`AC-read-through` 与 `AC-live-smoke` 全部通过；达到正式晋级发布标准 | `Deep research` 修改方案（`Edit plan`）、追问、`Canvas` 导出与独立编辑、`Guided learning`、媒体下载、额度用尽提示 |
