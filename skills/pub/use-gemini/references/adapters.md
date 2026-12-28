# 宿主浏览器接入

发送、判定与停机规则见 [SKILL.md](../SKILL.md)。

## 选择后端

在 Orca 内优先用 Orca 内置浏览器；在非 Orca 宿主或需要跨宿主复用日常 Chrome 登录态时，优先用 `agent-browser --auto-connect` 直连已运行的系统 Chrome。

| 后端 | 接入方式 | 登录态来源 | 状态 |
| --- | --- | --- | --- |
| Orca 内置浏览器 | `orca` CLI | Orca 浏览器 profile 中用户已完成的登录 | `2026-12-26` 已实测：`Auto` 普通问答与完整 `Deep research` 端到端闭环（计划卡、进度跟踪、报告面板与引用提取）均已通过；`Neon High` 普通问答与 `Deep research` 均触发服务端软错误 |
| `agent-browser` 直连 Chrome（`chrome-cdp`） | `agent-browser --auto-connect` | 附着已运行的 Chrome（`DevToolsActivePort`），直接复用现有登录 | 已登录 `Auto` 普通问答已实测通过；`Neon High` 遇软错误；`Deep research` 未实测 |
| `agent-browser` 独立会话 | `agent-browser --session <name>` | 默认临时 profile 仅匿名态；持久化登录须传 `--profile <dir>` | 匿名普通问答已实测通过；持久化 `--profile` 登录未实测 |
| `omp` browser | `omp` 自带的浏览器工具 | 该工具的固定 profile，需用户在其中登录 | 未实测；在 Orca 内优先走 `orca` CLI 或 `agent-browser --auto-connect` |

在 Orca 内运行 `omp` 时，优先使用 `orca` CLI（复用 Orca 已登录 profile）或 `agent-browser --auto-connect`（通过 Chrome CDP 附着已运行 Chrome），先于 `omp` 自带浏览器工具。确需使用 `omp` 自带浏览器工具时，遵守下方「Windows 启动护栏」，不得删除或重建它的固定 profile。

使用未实测后端前，先查工具说明，用只读快照确认能看到已登录页面，再继续。

## Windows 启动护栏

Chromium 153 及以上版本用新 profile 打开首个标签页时，会用空密码调用一次 `LogonUser`。Windows 把它记为一次失败登录（Security 事件 4625）。次数达到账户锁定阈值后，PIN、密码、SSH 和 RDP 会一起失效。

- 除本机浏览器启动规则显式允许的 `omp` 自带 `browser` 工具固定 profile 例外外，禁止为本技能启动新的系统 Chrome、Edge 或全量版 Chromium，禁止新建一次性 profile。
- 确需使用 `omp` 自带 `browser` 工具时，直接复用其既有固定 profile（仅首次初始化记 1 次失败，之后命中缓存）；禁止删除该固定 profile 或新建临时环境绕过与重试。
- 不修改系统浏览器的启动配置，不删除任何 profile 来重试。
- 机器上有浏览器启动规则时，先读规则再启动任何浏览器。

## Orca 命令

以下命令在 `2026-12-24` 至 `2026-12-26` 用于 Gemini 页面。`<page>` 取自新建标签页返回的 `browserPageId`，`<ref>` 取自最近一次输出。

```bash
orca browser identity get --json
orca tab create --url https://gemini.google.com/app --json
orca wait --page <page> --load load --json
orca snapshot --page <page> --json
orca reload --page <page> --json
orca click --page <page> --element <ref> --json
orca fill --page <page> --element <ref> --value "<text>" --json
orca tab close --page <page> --json
```

- 每条页面命令都带 `--page`。不带时，命令可能落到用户正在看的标签页。
- 当会话 URL 已生成 `/app/<id>`，且因 `executeGraphqlStream` 静默断开导致页面停在 `Thinking…` 超过检查点（普通问答与 `Deep research` 计划生成 60–90 秒，启动后的 `Deep research` 每 90–120 秒）时，优先用 `orca tab create --url <session-url> --json` 新开临时只读标签页再 `snapshot` 核对服务端已落盘状态；仅在新标签页确认已落盘后关闭旧标签页，不要点击停止按钮、`Retry` 或重发。仅在用户明确同意，或在无草稿的干净只读标签页上，才使用 `orca reload --page <page> --json`。
- `orca tab create` 默认在后台打开。只有用户要看页面时才加 `--focus`。
- 长文本用 `--value-stdin` 从标准输入写入，避免 shell 改写内容。它会去掉末尾的 1 个换行；需要保留末尾换行时，多补 1 个。
- 对 `Send message` 执行 `orca click` 时，悬停触发的 `Submit` tooltip 可能将按钮纵向位移约 21 px，导致点击落在按钮外却仍静默返回 `ok: true` 与 `effects.page: "unchanged"`。重读页面确认输入框草稿未变、相对本轮基线没有新增用户消息（新对话 URL 未变为 `/app/<id>`）后，将其视为静默未命中，按 [SKILL.md](../SKILL.md) 第 4 步执行最多 1 次页面内 `.click()`。
- `orca click` 返回的 `effects.page.lines` 可能被截断（`truncated: true`），此时补跑一次 `orca snapshot --page <page> --json` 获取完整内容；关闭菜单后等待约 1 秒再取快照，避免命中刚关闭但仍滞留在无障碍树中的失效菜单节点。
- 上传命令是 `orca upload --page <page> --element <ref> --files "<path>" --json`，在 Gemini 页面未实测。
- `--files` 用逗号分隔多个文件，路径含空格时要加引号。单个文件名含逗号，且无法确认它会作为 1 个文件上传时，改用分块文本。

### 级联子菜单

点击 `Thinking level` 后，直接从该次 `orca click` 返回的 `effects.page.lines` 读取子菜单项的 ref，再点击目标项。

不要在中间执行 `orca snapshot --selector "[role='menu']"`。实测它会使子菜单 ref 失效，下一次点击返回 `browser_stale_ref`。遇到该错误时，重新打开菜单并从新的点击结果取 ref。

### 输入法保护

`orca fill` 可能返回 `ok: false` 和 `error.code: "browser_user_composing"`。这表示用户正在用输入法打字，该次写入没有执行。

1. 暂停，告知用户页面写入在等待输入法结束。
2. 重读输入框。仍为空时，只重试 1 次。
3. 输入框非空，或重试再次失败时，停下并报告。不循环重试。

### 发送按钮的页面内点击

仅当 SKILL.md「发送」节的 3 项条件全部成立时，执行 1 次：

```bash
orca eval --page <page> --expression "document.querySelector('button[aria-label=\"Send message\"]').click()" --json
```

返回值不证明发送成功。执行后按 SKILL.md 核对页面。`aria-label` 随界面语言变化，先从快照确认。

## `agent-browser --auto-connect` 命令

以下命令在 `2026-12-24` 附着已运行的系统 Chrome（免重启、免新建 profile）实测通过。`<ref>` 取自最近一次 `snapshot -i` 输出。

```bash
agent-browser --auto-connect tab list
agent-browser --auto-connect tab new https://gemini.google.com/app
agent-browser --auto-connect tab list
agent-browser --auto-connect get url
agent-browser --auto-connect snapshot -i
agent-browser --auto-connect fill @<ref> "<text>"
agent-browser --auto-connect click @<ref>
agent-browser --auto-connect snapshot
agent-browser --auto-connect tab close <index>
```

- 不要用 `wait --load networkidle`。Gemini 存在长连接，实测 25 秒超时。新建标签页后短暂等待，直接用 `get url` 和 `snapshot -i` 确认加载完成。
- `tab new` 前后各运行一次 `agent-browser --auto-connect tab list`，比对差集绑定本任务新建标签页的 `<index>`。关闭前先用 `get url` 确认该标签页仍是本任务的会话 URL，再用显式编号 `agent-browser --auto-connect tab close <index>` 关闭；若无法确认目标标签页编号或 URL 不一致，保留该标签页并在报告中说明，禁止执行不带编号的裸 `tab close`。
- 展开级联子菜单（如 `Thinking level`）后，短暂等待再取 `snapshot -i` 获取子项 ref；若提示元素被遮挡，重新点击父按钮展开。
- 仅在需要独立无头演示时用 `--session <name>`，且不要让用户在临时 profile 窗口里登录（窗口关闭即清空）。

## Orca 身份兜底

实测 `identity` 为 `native` 时可以登录，默认保持不变。

仅当当前模式是 `native`，且 Google 登录页明确拒绝当前浏览器登录时，才考虑切换到 `clean`。地区拦截、回复区内的软错误、验证码和额度用尽都不是登录拒绝，不适用。

1. 执行 `orca browser identity get --json`，记下 `configuredMode` 和 `appliedMode`。任一项不是 `native` 时，不执行本节，停下并报告。
2. 向用户报告登录拒绝的原文，取得明确授权。授权必须同时覆盖 3 项：切换到 `clean`；影响范围是这台 Orca 的全部浏览器页面，以及持续到何时；结束后恢复原模式。
3. 执行 `orca browser identity set --mode clean --json`，重新打开页面，由用户亲自登录。仍被拒绝时，不再尝试。
4. 在授权的期限结束时恢复原模式。登录成功、登录失败、用户取消和中途出错都要恢复：执行 `orca browser identity set --mode <原模式> --json`。
5. 再次执行 `orca browser identity get --json`，确认 `configuredMode` 和 `appliedMode` 都等于原模式。不相等或 `restartRequired` 为 `true` 时，告知用户全局模式尚未恢复，由用户决定是否重启 Orca。

`clean` 切换未实测，恢复原模式后登录态是否保留也未实测。
