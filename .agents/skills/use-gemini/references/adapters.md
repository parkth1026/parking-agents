# 宿主浏览器接入

发送、判定与停机规则见 [SKILL.md](../SKILL.md)。

## 选择后端

优先用 Orca 内置浏览器。没有 Orca 时，从下表选当前宿主已有的一项。

| 后端 | 接入方式 | 登录态来源 | 状态 |
| --- | --- | --- | --- |
| Orca 内置浏览器 | `orca` CLI | Orca 浏览器 profile 中用户已完成的登录 | 页面操作已实测，有效回复未取得 |
| `omp` browser | `omp` 自带的浏览器工具 | 该工具的固定 profile，需用户在其中登录 | 未实测 |
| `agent-browser` | `agent-browser` CLI | 该工具所用的 profile，需用户在其中登录 | 未实测 |
| `chrome-cdp` | 连接用户已开启远程调试的 Chrome | 该 Chrome 的现有登录 | 未实测 |

使用备选后端前，先查工具说明，用只读快照确认能看到已登录页面，再继续。

## Windows 启动护栏

Chromium 153 及以上版本用新 profile 打开首个标签页时，会用空密码调用一次 `LogonUser`。Windows 把它记为一次失败登录（Security 事件 4625）。次数达到账户锁定阈值后，PIN、密码、SSH 和 RDP 会一起失效。

- 不为本技能启动新的系统 Chrome、Edge 或全量版 Chromium，不新建一次性 profile。
- 不修改系统浏览器的启动配置，不删除 profile 来重试。
- 机器上有浏览器启动规则时，先读规则再启动任何浏览器。

## Orca 命令

以下命令在 `2026-12-24` 用于 Gemini 页面。`<page>` 取自新建标签页返回的 `browserPageId`，`<ref>` 取自最近一次输出。

```bash
orca browser identity get --json
orca tab create --url https://gemini.google.com/app --json
orca wait --page <page> --load load --json
orca snapshot --page <page> --json
orca click --page <page> --element <ref> --json
orca fill --page <page> --element <ref> --value "<text>" --json
orca tab close --page <page> --json
```

- 每条页面命令都带 `--page`。不带时，命令可能落到用户正在看的标签页。
- `orca tab create` 默认在后台打开。只有用户要看页面时才加 `--focus`。
- 长文本用 `--value-stdin` 从标准输入写入，避免 shell 改写内容。它会去掉末尾的 1 个换行；需要保留末尾换行时，多补 1 个。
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

## Orca 身份兜底

实测 `identity` 为 `native` 时可以登录，默认保持不变。

仅当当前模式是 `native`，且 Google 登录页明确拒绝当前浏览器登录时，才考虑切换到 `clean`。地区拦截、回复区内的软错误、验证码和额度用尽都不是登录拒绝，不适用。

1. 执行 `orca browser identity get --json`，记下 `configuredMode` 和 `appliedMode`。任一项不是 `native` 时，不执行本节，停下并报告。
2. 向用户报告登录拒绝的原文，取得明确授权。授权必须同时覆盖 3 项：切换到 `clean`；影响范围是这台 Orca 的全部浏览器页面，以及持续到何时；结束后恢复原模式。
3. 执行 `orca browser identity set --mode clean --json`，重新打开页面，由用户亲自登录。仍被拒绝时，不再尝试。
4. 在授权的期限结束时恢复原模式。登录成功、登录失败、用户取消和中途出错都要恢复：执行 `orca browser identity set --mode <原模式> --json`。
5. 再次执行 `orca browser identity get --json`，确认 `configuredMode` 和 `appliedMode` 都等于原模式。不相等或 `restartRequired` 为 `true` 时，告知用户全局模式尚未恢复，由用户决定是否重启 Orca。

`clean` 切换未实测，恢复原模式后登录态是否保留也未实测。
