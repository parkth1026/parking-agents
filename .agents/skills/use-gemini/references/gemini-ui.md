# Gemini 网页端观察记录

本文记录 `2026-12-24` 在英文界面看到的控件，不是选择器契约。界面会改版，文案随语言变化，定位以现场快照为准。行为规则见 [SKILL.md](../SKILL.md)。

## 已登录

### 输入与会话

- 输入框：`textbox "Ask Gemini"`。
- 发送按钮：`Send message`。标准点击成功，没有遮挡。
- 会话模式：`tablist "Conversation mode"`，含 `tab "Chat"` 和 `tab "Task"`。
- 新对话入口：`New chat`。
- 对话容器：`article "Conversation"`，内含 `region "You"` 和 `region "Gemini"`。
- 回复操作栏：`Response actions`，含 `Good response`、`Bad response`、`Redo`、`Copy response`、`Show more options`。
- 会话建立后，URL 从 `/app` 变为 `/app/<id>`。

### 模型与思考档位

模型按钮的名称是 `Selected model: <当前值>`，快捷键 `Ctrl+Shift+M`。

| 菜单 | 观察到的选项 |
| --- | --- |
| 模型 | `Auto Adapts to your needs`、`Everyday help New Helium`、`Deeper analysis Neon`、`Code & complex work Carbon` |
| `Thinking level` 子菜单 | `Low Fast and efficient`、`Medium Balanced depth`、`High Extra thorough` |

- 新标签页显示 `Selected model: Neon`，档位是 `Low`。
- 选 `High` 后，按钮显示 `Selected model: Neon High`。
- 同一标签页从 `Neon High` 切到 `Helium`，按钮显示 `Selected model: Helium High`，档位保留。
- 同一标签页点 `New chat`，`Neon High` 保留。

### 工具与上传

按钮名称是 `Open input menu to select tools and upload types`，界面显示为 `Upload & tools`。

- 上传项：`Upload files. Documents, data, code files`、`Add from Drive. Sheets, Docs, Slides`、`More uploads`。
- 8 个 `menuitemcheckbox`：`Search Google`、`Create images`、`Create videos`、`Create music`、`Canvas`、`Deep research`、`Guided learning`、`Personal Intelligence Labs`。
- `Personal Intelligence Labs` 观察到 `checked=true`，探测时没有改动。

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
- 原因未知。

### 地区拦截

同日较早的 Q8 授权探测只发送了 1 次已登录消息。`region "Gemini"` 内的 `status` 显示 `Gemini isn’t currently supported in your country. Stay tuned!`，并附 `button "Retry"`。URL 停在 `/app`，没有生成会话。原因未知。

## 待验证

| 项目 | 缺少的观察 |
| --- | --- |
| 已登录的正常回复 | 正文结构 |
| 已登录的停止按钮 | 控件名称，出现和消失的时机 |
| `Deep research` 计划卡 | 计划正文、启动与修改控件 |
| 引用 | 链接的 DOM 结构与读取方式 |
| `Canvas` | 打开、读取与导出 |
| `Guided learning` | 交互流程 |
| 媒体下载 | 下载控件与文件格式 |
| 额度用尽提示 | 原文与重置时间的位置 |

补充观察时写明日期和登录状态。会话 ID 写成 `/app/<id>`，不记录账号信息和历史标题。
