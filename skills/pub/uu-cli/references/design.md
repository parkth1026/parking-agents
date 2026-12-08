# design: uu-cli

## 意图与触发场景

通过网易 UU 远程命令行 `uuyc-cli`（GameViewer），把已绑定同一账号的远端 Windows 电脑作为可编程执行节点：执行 PowerShell 命令与批量任务、带 SHA256 校验的小文件收发、窗口与 UIA 查询、缩略图截屏、DPAPI 锁屏密码管理与会话生命周期清理。适用于无法打通 SSH 或无公网穿透的远端 Windows 自动化场景。

- 触发模式：**手动专用**（双开关硬关：SKILL.md `disable-model-invocation: true` + `agents/openai.yaml` `allow_implicit_invocation: false`）。本技能可在远端执行任意 PowerShell、驱动真实光标并修改远端系统状态，属于高副作用远控能力，仅在用户显式调用 `/uu-cli` 时激活，禁止模型在普通对话语境下自动触发。
- 期望产出：先只读体检（`--check`）确认本机与在线状态，再按最小权限调用 `scripts/uu-exec.py` 完成远端操作并返回结构化结果（或 `--json` 单对象输出），任务结束清理本工具创建的远端会话。

## 设计取舍

- **保留上游 Python + `pywinpty` 传输核心（豁免纯 `.mjs` 约定）**：`uuyc-cli term` 强制要求真实 Windows ConPTY（普通管道返回退出码 108），且锁屏密码持久化依赖 Win32 DPAPI（`CryptProtectData` / `CryptUnprotectData`）。Node 内置模块零依赖无法提供原生 ConPTY 与 Win32 FFI；保留上游经实测验证的 `scripts/_uulib.py` 与 `scripts/uu-exec.py`（参考 `skills/pub/windows-ssh-link` 原生依赖先例）可避免重造 ConPTY 轮子并保留同步上游协议修复的能力。技能回归测试 `run-tests.mjs` 仍严格使用零依赖 Node `.mjs`。
- **移除冗余脚本与开源仓外围文档**：移除与 `uu-exec.py --check` 功能重叠的 `scripts/uu-doctor.ps1`（避免在仓内维护 `.ps1` 副本），移除面向人类仓维护的 `README*.md`、`CHANGELOG.md`、`CONTRIBUTING.md`、`SECURITY.md`（保留 MIT `LICENSE` 归属），将 `examples/cmds.txt` 归位至标准 `assets/cmds.txt`。
- **触发评测豁免**：手动专用双开关硬关后无自动触发面，`trigger-evals.json` / `trigger-benchmark.json` 不适用（见 `docs/agents/skill-release.md` 手动专用类例外）。
- **离线回归测试边界**：`run-tests.mjs` 仅验证结构契约、文档引用完整性、`uu-exec.py` 参数与退出码契约、`_uulib.py` 确定性逻辑（命令拆分、会话名隔离、DPAPI 往返）以及 `--check --no-device --json` 离线行为，不声称两台实机 UU 远程连通。

## 验收条件

| 编号 | 条件 | 类型 |
| --- | --- | --- |
| AC-1 | 手动专用双开关齐全（`SKILL.md` 含 `name: uu-cli`、`disable-model-invocation: true`、无 `whenToUse`；`agents/openai.yaml` 含 `display_name: uu-cli`、`allow_implicit_invocation: false` 与 `$uu-cli`） | script |
| AC-2 | 目录与引用洁净：无 `scripts/uu-doctor.ps1`、无死链指向已清理的 `CHANGELOG.md` / `uu-doctor.ps1`、`assets/cmds.txt` 与全部 11 份 `references/*.md` 存在 | script |
| AC-3 | `scripts/uu-exec.py` 入口契约：`--help` 返回 0，非法参数与冲突动作返回退出码 1 | script |
| AC-4 | `scripts/_uulib.py` 核心确定性逻辑正确：`split_command` 仅在顶层 `;` 切分（不切引号/括号内分号），`OWNED_NAME` 精准匹配本工具会话且不误伤 `uu-deploy`/`prod` 等外部会话 | script |
| AC-5 | 安全与铁律边界保留在 `SKILL.md`：远端输出不可信提示、高危操作先授权、`--kill-all` 命名范围、220 字符单写限制与锁屏能力边界 | script |
| AC-6 | 离线只读体检 `uu-exec.py --check --no-device --json` 输出合法单 JSON 对象，且含 `action="check"`、`ok` 布尔值与 `events` 中的 `READY_SCOPE=local-preflight` | script |

## 迭代记录
<!-- 行格式: | 日期 | 改了什么一句 | 本轮 vs 上轮 won/lost/tie | 拆分建议结论(如有) |；只追加不回改 -->
| 日期 | 改了什么 | 轮次结果 | 拆分建议 |
| --- | --- | --- | --- |
| 2026-12-08 | 从上游 `uu-cli-skill` 收编入库：目录对齐 `uu-cli`、改手动专用双开关、移除 `whenToUse`/`uu-doctor.ps1`/外围文档、补齐 `design.md` 与 `run-tests.mjs` | 首次入库（离线回归全绿；真机链路沿用上游 `references/verification.md` 实测基线） | 无（单一远控能力域，无需拆分） |
| 2026-12-08 | 跑 `iteration-1` 严格输出评测（`flash` 低能力模型双臂对照 3 题 × 2 gate，沉淀 `output-evals.json` / `history.json`，打包验通 `uu-cli.skill`） | 首轮（无上轮可比）：`with_skill` 100%（12/12）vs `without_skill` 33%（4/12），delta +0.67；结构审查信号未命中 | 无需拆分 |
