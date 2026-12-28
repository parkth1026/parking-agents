# Gemini 网页端观察记录

本文记录 `2026-12-24` 至 `2026-12-26` 实测看到的控件，不是选择器契约。界面会改版，文案随语言变化，定位以现场快照为准。行为规则见 [SKILL.md](../SKILL.md)。

## 已登录

### 输入与会话

- 输入框：`textbox "Ask Gemini"`。
- 发送按钮：输入框为空时按钮位显示 `button "Dictate"`；输入文字后才出现 `button "Send message"`（及 `button "Expand input to Fullscreen"`）。悬停 `Send message` 会触发 `Submit` tooltip，导致按钮纵向位移约 21 px，按坐标的标准点击可能静默落空，页面内 `.click()` 可稳定提交（`2026-12-26` Orca 实测）。
- 会话模式：`tablist "Conversation mode"`，含 `tab "Chat"` 和 `tab "Task"`。
- 新对话入口：`New chat`。
- 对话容器：`article "Conversation"`，内含 `region "You"` 和 `region "Gemini"`。
- 正常回复结构：正文在 `region "Gemini"` 内的 `paragraph` 中，附 `Response actions` 操作栏（`2026-12-24` Orca 与系统 Chrome `Auto` 均实测返回 `OK`）。
- 生成中状态与停止按钮：生成中出现 `Thinking…` 与 `button "Stop response"`，结束后停止按钮消失（`2026-12-24` 系统 Chrome `Neon High` 实测）。
- 回复操作栏：`Response actions`，含 `Good response`、`Bad response`、`Redo`、`Copy response`、`Show more options`。
- 会话建立后，URL 从 `/app` 变为 `/app/<id>`。
- 重载多轮会话后页面默认滚到最新一轮，滚出视口的早期轮次 `section[data-test-id="model-response"]` 的 DOM `innerText` 可能为空；读取时优先读当前轮次，或先将该轮滚入视口后再读取（`2026-12-26` Orca 实测）。

### 模型与思考档位

模型按钮的名称是 `Selected model: <当前值>`，快捷键 `Ctrl+Shift+M`。

| 菜单 | 观察到的选项 |
| --- | --- |
| 模型 | `Auto Adapts to your needs`、`Everyday help Helium`、`Deeper analysis Neon`、`Code & complex work Carbon` |
| `Thinking level` 子菜单 | `Low Fast and efficient`、`Medium Balanced depth`、`High Extra thorough` |

- 新标签页曾观察到显示 `Selected model: Neon`（`Low`）或 `Selected model: Auto`；当初始为 `Auto` 时，选定 `Neon` 后菜单内才出现 `Thinking level` 子菜单。
- 选 `High` 后，按钮显示 `Selected model: Neon High`。
- 同一标签页从 `Neon High` 切到 `Helium`，按钮显示 `Selected model: Helium High`，档位保留。
- 同一标签页点 `New chat`，`Neon High` 保留。

### 工具与上传

按钮名称是 `Open input menu to select tools and upload types`，界面显示为 `Upload & tools`。

- 上传项：`Upload files. Documents, data, code files`、`Add from Drive. Sheets, Docs, Slides`、`More uploads`。
- 8 个 `menuitemcheckbox`：`Search Google`、`Create images`、`Create videos`、`Create music`、`Canvas`、`Deep research`、`Guided learning`、`Personal Intelligence Labs`。
- `Personal Intelligence Labs` 观察到 `checked=true`，探测时没有改动。
- 部分布局或视口下，菜单折叠出 `menuitem "More tools"`，`Deep research` 等工具可能收进该子菜单。
- 勾选 `Deep research` 后，输入框变为 `textbox "What do you want to research?"`，工具栏出现 `button "Deselect Deep research"`（`2026-12-26` Orca 实测）。

### Deep research 计划卡

`2026-12-26` 在 Orca 内置浏览器使用已登录 `Auto` + `Deep research` 实测捕获：

- 容器：`section[data-test-id="deep-research-confirmation"]`（`aria-labelledby` 指向 `h3[data-test-id="title"]`，位于 `section[aria-label="Gemini"]` 内，`data-turn-status="settled"`）。
- 内部结构：`research-steps` > `step-description-wrapper-N` > `step-description-N`（默认第 0 组展开，其余折叠）、展开按钮 `toggle-description-expansion-button`（`More research plan details`）、耗时估计 `time-estimation-message`、操作按钮 `action-button-wrapper` > `edit-button`（`修改方案` / `Edit plan`）与 `confirm-button`（`开始研究` / `Start research`）。调研启动后 `edit-button` 与 `confirm-button` 均变为 `disabled=true`。`button "Try again without Deep Research"` 并非每次都出现。
- 计划卡上同时存在 `toolbar "Response actions"`（`Good response`、`Bad response`、`Copy response`、`Show more options` 等），因此状态判定中 `awaiting_plan_confirm` 必须优先于 `completed`。
- 无障碍快照（a11y）会把长 `StaticText` 截断到约 120 字；读取计划卡、用户消息和报告全文时改读 DOM `innerText`。
- 在已有的 `/app/<id>` 会话中，`button "Selected model: <当前值>"` 也可能出现在底部输入表单栏内。

### Deep research 启动后、完成态与引用

`2026-12-26` 在 Orca 内置浏览器使用已登录 `Auto` + `Deep research` 完成端到端实测：

- 启动后进入第 2 轮：`region "You (turn 2)"` 与 `section[aria-label="Gemini (turn 2)"][data-test-id="model-response"]`（进行中 `data-turn-status="pending"`），正文先显示 1 句确认提示，随后出现进度卡 `div[role="group"][data-test-id="canvas-artifact-card"]`（创建期间 `aria-busy="true"`）。
- 进度文案位于 `span[data-test-id="canvas-artifact-subtitle"]`，实测序列为 `Starting research...` -> `Researching N websites...` -> `正在生成您的报告...` -> `正在撰写您的报告...` -> 完成后变为 `Open`（重载后）/ `Viewing`（活动标签页）；创建期伴随 `span[data-tone="accent"]`（`Creating…`）。进度文案中英混用，判定状态应以 `data-turn-status` 与卡片状态为准，不依赖固定英文文案。
- 活动标签页在长调研中途可能丢失 `button "Stop response"`，但 `data-turn-status` 仍为 `pending` 且进度持续更新；只读重开的标签页仍保留 `Stop response`，完成后显示 `button "Open <标题> in Canvas"`。
- 实测耗时（`Auto`）：计划生成约 7–8 分钟，启动后的完整调研约 46 分钟（远超卡片上「只需要几分钟」的估计）。
- 完成态对话区（`article[aria-label="Conversation"]`）只包含 1 句完成提示、`button "Open <标题> in Canvas"`（标准点击即可打开）与 `toolbar "Response actions"`；对话区本身有 0 字节报告正文与 0 个引用链接。
- 点击卡片后打开 `complementary "<标题>"`（`<aside>`，URL 不变），工具栏含 `Contents`、`Copy`、`Docs`、`Create`、`Full screen`、`Close panel`。
- 报告正文容器为 `[data-testid="side-panel-deep-research-content"]`（含 `h1[data-testid="deep-research-report-title"]` 与正文块）。内联链接为 `a[data-test-id="inline-prose-link"][href]`；段落与表格末尾带来源展开按钮（可访问名 `View source details for citations from ...`）；底部带 `heading "Sources & References (N)"` 与参考链接列表。无障碍快照会截断长文本，读取全文与链接应通过 DOM 提取。

## 未登录

- 有 `button "Sign in"`。输入框是 `textbox "Enter a prompt for Gemini"`。
- 模型菜单中 `Auto` 可选，`Helium`、`Neon`、`Carbon` 不可选。
- 标准点击 `Send message` 报告被 `<::before>` 遮挡。页面内 `.click()` 发送成功。
- 回复结构是 `You said` 和 `Gemini said` 两级标题。1 次短消息返回 `OK`。

## 失败样本

### 回复区内的软错误

协调会话另做的 3 次已登录发送都未见地区提示，建立了 `/app/<id>`，网络请求返回 HTTP 200，控制台没有错误，但都没有得到有效回答。

| 模型 | 次数 | 回复原文 |
| --- | --- | --- |
| `Neon High` | 2 | `I seem to be encountering an error. Can I try something else for you?` |
| `Helium High` | 1 | `I encountered an error doing what you asked. Could you try again?` |

- 文案出现在 `region "Gemini"` 内。错误回复同样带操作栏 `Response actions`。
- `Neon High` 的 2 次发送，侧栏标题是 `Failed Request`。
- 同日通过 `agent-browser --auto-connect` 在系统 Chrome 内发送 `Neon High` 1 次，同样进入 `Thinking…` 后返回 `I encountered an error doing what you asked. Could you try again?`；而同账号同网络下 `Auto` 在 Orca 与系统 Chrome 均正常返回 `OK`。软错误并非 Orca 浏览器专属，具体服务端原因未知。
- `2026-12-26` 在 Orca 内置浏览器以 `Neon High` 勾选 `Deep research` 发送调研请求，生成 `/app/<id>` 且页面标题更新，但原标签页持续 `Thinking…` 与 `button "Stop response"` 超过 3 分钟，新开标签页打开同一 URL 当时仅见用户消息、`region "Gemini"` 为空；25 分钟后复查该 `/app/<id>`，服务端已落盘软错误 `I encountered an error doing what you asked. Could you try again?`。具体服务端原因未知。
- `2026-12-26` 在 Orca 内置浏览器以 `Auto` + `Deep research` 实测时观察到前端流式断连：`executeGraphqlStream` 静默断开（`status: 0`）后，页面持续冻结在 `Thinking…` 与停止按钮，只读刷新同一 `/app/<id>` 后立即显示服务端已落盘的计划卡。

### 地区拦截

同日较早的 Q8 授权探测只发送了 1 次已登录消息。`region "Gemini"` 内的 `status` 显示 `Gemini isn’t currently supported in your country. Stay tuned!`，并附 `button "Retry"`。URL 停在 `/app`，没有生成会话。原因未知。

## 待验证

| 项目 | 缺少的观察 |
| --- | --- |
| `Deep research` 修改方案（`Edit plan`） | 点击 `修改方案` / `Edit plan` 后的编辑与重新生成计划流程 |
| 追问 | 同一会话内针对已有回复或调研报告继续追问的 DOM 与状态表现 |
| `Canvas`（`Copy`/`Docs`/`Export` 与独立模式） | 报告面板导出动作，以及用户主动开启独立 `Canvas` 的编辑与导出流程 |
| `Guided learning` | 交互流程 |
| 媒体下载 | 下载控件与文件格式 |
| 额度用尽提示 | 原文与重置时间的位置 |

补充观察时写明日期和登录状态。会话 ID 写成 `/app/<id>`，不记录账号信息和历史标题。
