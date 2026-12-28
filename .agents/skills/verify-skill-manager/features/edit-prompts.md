# 编辑 Global Instructions

用户应能打开 Global Instructions 页，看到可编辑的宿主指令文件入口，并读到文件内容（空文件也算合法内容）。

## Sub-features

- `open-prompts` 主导航进入 Global Instructions。
- `list-or-editor` 显示文件列表或编辑区。
- `read-content` 能观察到当前文件正文（含空）。

## How to get to it (user POV)

- 点击主导航「Global Instructions」。

## Driving it with Playwright (run-verify.mjs)

Preconditions:

- 本轮临时 home 下可创建宿主目录（脚本会预建 `.claude` 等探测目录）。
- Doctor 通过。

- **打开页。** 点击主导航 `Global Instructions`。URL 仍在本轮 host；页内出现与指令/编辑相关的可见区域（列表、文本框或空态说明）。
- **选一个文件（若列表可见）。** 点击第一个可点的宿主/文件项。编辑区或正文区域更新。
- **Proof.** 截图 + 文本树；若发生保存，须再读磁盘文件核对。默认冒烟只读打开，不强制写入。

## Gotchas

- 临时 home 若无任何 Agent 探测目录，界面可能回退到共享 + Claude；预建空目录后再驱动。
- 保存会写真实路径（相对本轮 home）；清理临时 home 前先取证。
- 外部修改冲突会 409；验证轮次不要并行改同一文件。
