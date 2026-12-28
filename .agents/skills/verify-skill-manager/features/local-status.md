# 查看本机状态

用户应能打开本机状态页，查看各 Agent 目录核实与问题列表区域。

## Sub-features

- `open-status` 主导航进入本机状态。
- `status-body` 页面展示状态或问题相关区域。

## How to get to it (user POV)

- 点击主导航「本机状态」。

## Driving it with Playwright (run-verify.mjs)

Preconditions:

- Doctor 通过；本轮临时 home 已预建最小 Agent 目录。

- **打开页。** 点击主导航 `本机状态`。导航按钮 `aria-current=page` 落在本机状态。
- **观察主体。** 页面主体非空白；可见状态、路径或问题相关文案。
- **Proof.** 截图 + 文本树写入证据目录。

## Gotchas

- 问题角标只在有 issue 时出现；无角标不等于页失败。
- 不要在本机状态页对用户真实目录执行「一键清理」；验证默认只读浏览。
