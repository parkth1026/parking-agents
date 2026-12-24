# 交互式安装（TUI）

## Sub-features

双击启动安装器、选择安装范围、多选目标 Agent、选择安装模式、确认写入计划、安装后跳过图形工作台。

## How to get to it (user POV)

双击仓库根目录的 `install-skills.cmd`（Windows）或 `install-skills.command`（macOS），进入终端交互菜单。TUI 读取真实 `isTTY`，与管道输入触发的纯文本菜单不同。

## Driving it with Node

Preconditions: 隔离的临时用户目录，且未安装任何本机 agent 专属技能。运行：

```sh
node .agents/skills/verify-skill-installer/run-tui.mjs
```

驱动用 `--import` 预加载 `fake-tty.mjs` 把子进程的 stdin/stdout 标记为 TTY，启动 `node scripts/install-skills.mjs`，按真实按键走完：下方向键选「精选推荐组合」→ 回车 → 在「目标 Agent」多选菜单回车确认默认项 → 在「安装模式」回车选默认的 link → 确认写入计划 → 安装完成后跳过打开图形工作台。随后检查退出码为 0、stderr 为空、两个目标目录均存在 `recommended` 集合的每个技能目录、`SKILL.md`，且目录的真实路径位于仓库 `skills/` 内。

## Gotchas

- 管道输入不会走 TUI 分支。只测 `spawnSync(..., { input: "\n\n\n" })` 会漏掉 `clack.select` / `clack.multiselect` 的真实渲染与按键路径。
- `scripts/vendor/clack-prompts.mjs` 是手工冻结的 bundle。调用方新增 `clack.*` 导出而 bundle 未重新打包时，TUI 运行期会报 `clack.<name> is not a function`。先运行 `node .agents/skills/verify-skill-installer/run-tui.mjs --doctor` 检查导出契约。
- 模拟 TTY 只证明 Node 交互路径；Windows 双击窗口的 conhost 行为仍需人工烟测。
