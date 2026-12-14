# design: rdm-cli

## 意图与触发场景

以零依赖 Node 桥接脚本连接本地桌面版 Remote Desktop Manager（RDM `2026.3+`）与官方 `devo` CLI，使日常桌面 GUI 操作者与 AI 代理共享同一份服务器清单及受保护凭据，支持零明文泄漏的机器检索、协议握手探测、未配公钥机器的纯 SSH 命令行执行、后台无头 RDP 应急操作，以及向 `ssh-easy-link` 输出标准化目标主机与路由信息。

- 触发模式：语境触发（全描述自动触发，`agents/openai.yaml` `allow_implicit_invocation: true`）。当用户提及查询本地 RDM 里的机器/IP/账号、配置或排查 `devo` CLI、在未配 SSH 公钥但 RDM 存有密码的机器上执行远程命令、用无头 RDP 后台查看远端桌面，或为 `ssh-easy-link` 解析 RDM 目标条目时自动触发。
- 期望产出：通过 `scripts/rdm-bridge.mjs` 输出 `SchemaVersion=1` 的无明文 JSON（含增量镜像同步状态、条目元数据、`devo://.../field/password` 引用、应用层 `SSH-` 与 `RDP X.224` 真实握手结果及推荐路由 `native-ssh` / `devo-ssh-exec` / `windows-ssh-link-bootstrap`），或通过 `ssh-exec` 返回远端命令的 `exitCode` / `stdout` / `stderr`。

## 设计取舍

- **技能名采用 `rdm-cli` 而非厂商二进制名 `devo`，并在首段做防误调护栏**：用户日常心智与口语均为“查我 RDM 里的机器”，对齐本仓 `*-cli` 命名家族可显著提升检索命中率；为防止弱模型臆想系统中存在 `rdm-cli.exe`，在 `description` 与正文首段强制声明底层官方二进制为 `devo`、统一脚本入口为 `scripts/rdm-bridge.mjs`。
- **双库读写分离（`AgentVault.db` → `AgentDevo.db`）而非单库双进程共写**：实测桌面版 RDM（`System.Data.SQLite`，`BinaryGUID=True`）将条目 `ID` 存为 16 字节混合字节序 `BLOB`，而 `devo 2026.3`（`Microsoft.Data.Sqlite`）按小写连字符 `TEXT` GUID 查询解密；原地改写会导致桌面版 RDM 更新条目匹配 0 行，且双进程共写本地 SQLite 存在锁冲突。由 `rdm-bridge.mjs sync` 按 `mtime` 增量生成 `AgentDevo.db` 只读镜像，兼顾桌面端 100% 原生无损与 CLI 端毫秒级免密解密。
- **应用层协议握手探测而非裸 TCP 连通性测试**：开发机常见透明代理（TUN/Fake-IP）会对任意闭合端口秒回虚假 TCP ACK；脚本强制在 22 端口校验 `SSH-` 协议横幅、在 3389 端口发送 19 字节 X.224 请求校验 TPKT `0x03/0xd0` 响应，彻底根除假阳性路由。
- **复用 `RDPConfigured` 密码引用直连 22 端口而非退化看画面**：用户历史习惯常把已开 `sshd` 的机器也在 RDM 中存为 `RDPConfigured`，直接传 `devo session connect ssh --entry` 会因类型不匹配被拒；`rdm-bridge.mjs ssh-exec` 提取其 `devo://.../field/password` 引用并通过 `devo secret run --env-ref SSH_PASSWORD=...` 驱动纯 SSH 会话，零画面、不顶号、不建重复条目。
- **严禁明文凭据出境**：所有子命令均不读取或打印 `.passphrase` 内容，不裸调 `devo secret get` 回显密码，且在 `finally` 块强制 `disconnect` 回收会话守护进程。

## 验收条件

| 编号 | 条件 | 类型 |
| --- | --- | --- |
| AC-1 | 防误调命令名护栏：代理清楚系统中不存在 `rdm-cli` 可执行程序，所有操作仅调用 `scripts/rdm-bridge.mjs` 或官方 `devo` 命令 | script |
| AC-2 | Context 路径与双库读写分离规范：`devo login --local` 仅指向 RDM 配置根目录（绝不指向 `.db` 文件），桌面端写 `AgentVault.db`、CLI 端经 `rdm-bridge.mjs sync` 转换混合字节序 `BLOB` GUID 后读 `AgentDevo.db` | script |
| AC-3 | 全链路零明文凭据泄漏：命令参数、终端输出与交付报告均不读取或打印 `.passphrase` 内容，也不使用 `devo secret get` 回显明文密码，凭据传递仅使用 `devo://.../field/password` 引用与 `devo secret run` | script |
| AC-4 | 防透明代理误判与三级协议路由：通过 `rdm-bridge.mjs resolve --probe --json` 验证应用层握手（`SSH-` 横幅与 `RDP X.224`）及 `~/.ssh/config` 别名，准确分流 `native-ssh`、`devo-ssh-exec` 与 `windows-ssh-link-bootstrap` | script |
| AC-5 | 已开 22 端口的 `RDPConfigured` 条目免画面命令行执行：准确使用 `rdm-bridge.mjs ssh-exec`（或 `devo secret run --env-ref SSH_PASSWORD=...` + 整数秒 `devo session exec --timeout <int>`），首次未知主机先核对指纹再显式传入 `--accept-host-key` 或 `--trust-host-key`，不退化走远程桌面画面 | script |
| AC-6 | 无头 RDP 安全边界：仅在未开 SSH 且需 GUI 操作时使用，提醒 Windows 桌面版单会话顶号风险，并在同一次连续脚本/进程调用内闭环完成 `connect -> 操作 -> disconnect` | manual |
| AC-7 | 自带 `run-tests.mjs` 离线校验结构规范、无宿主私有工具名、混合字节序 GUID 转换与去重、应用层协议探测及本机 `doctor` 零口令泄漏，退出码 0 为全过 | script |

## 迭代记录
<!-- 行格式: | 日期 | 改了什么一句 | 本轮 vs 上轮 won/lost/tie | 拆分建议结论(如有) |；只追加不回改 -->
| 日期 | 改了什么 | 轮次结果 | 拆分建议 |
| --- | --- | --- | --- |
| 2026-12-09 | 首轮 `gpt-6.1-terra` (`low`) 评测与触发描述泛化（补充 `devo` 登录/守护进程与本地库排障语义，触发率从训练集 0.83 升至 1.00，输出对照 `with_skill` 100% vs `without_skill` 25%，delta +0.75） | 首轮基线 (`with_skill` 3/3 全过) | 四信号未命中，无需拆分 |
| 2026-12-14 | 退役 `windows-ssh-link` 后将 SSH 免密协同目标切换为 `ssh-easy-link`，保留 `recommendedRoute: "windows-ssh-link-bootstrap"` 枚举契约兼容 | 协同路由更新（`run-tests.mjs` 全绿） | 四信号未命中，无需拆分 |
