---
name: rdm-cli
description: 本地 Remote Desktop Manager (RDM) 与 Devolutions CLI (devo) 的命令行操作及排障技能（底层调用官方 devo 与内置 scripts/rdm-bridge.mjs，系统中无 rdm-cli 可执行文件）。用于查询 RDM 机器台账、排查 devo login/workspace/daemon 与 Connections.db 或加密库故障、同步受保护凭据镜像、对未配公钥机器免明文执行远程 SSH 命令、驱动后台无头 RDP，或向 windows-ssh-link 提供标准目标主机与协议路由。
---

# 本地 RDM 命令行协同标准操作（`rdm-cli`）

> **命令名防误判声明**：本技能名为 `rdm-cli`，但**系统中不存在 `rdm-cli` 可执行程序**——底层官方二进制名为 **`devo`**（Devolutions CLI），统一桥接入口为本技能目录下的零依赖脚本 [scripts/rdm-bridge.mjs](scripts/rdm-bridge.mjs)（全局安装后位于 `~/.agents/skills/rdm-cli/scripts/rdm-bridge.mjs`，本仓内位于 `skills/pub/rdm-cli/scripts/rdm-bridge.mjs`；执行时解析为本 `SKILL.md` 所在目录的绝对路径）。

通过 `rdm-bridge.mjs` 连接桌面版 RDM（`2026.3+`）与 `devo` CLI，使人和代理共用同一份机器清单与凭据，同时保证明文密码与库口令永不进入终端标准输出或对话上下文。与 `windows-ssh-link` 的联动协议见 [references/windows-ssh-link-integration.md](references/windows-ssh-link-integration.md)。

## 四条架构与安全铁律

1. **Context 路径只指目录、不指 `.db` 文件**
   - `devo login --name local-rdm --local "<RDM配置根目录>"` 必须指向包含工作区的配置目录（Windows 默认 `%LOCALAPPDATA%\Devolutions\RemoteDesktopManager`）。若误指到具体 `.db` 文件，`devo` 守护进程启动会以退出码 `3` 崩溃。
2. **双库读写分离（规避 BinaryGUID 驱动差异与并发写锁）**
   - 桌面版 RDM 默认 `Connections.db`（`SecurityProviderName=Default`）不向 `devo` 开放密码解密，仅能查主机与账号元数据。
   - 人机共用凭据库必须使用 `Shared passphrase (v2)` 安全提供程序（`DatabaseVersion >= 156`，桌面版 RDM 需 `2026.3+` 并勾选记住口令）。
   - 桌面版 RDM（`System.Data.SQLite`）将条目 `ID` 存为 16 字节二进制 `BLOB`，而 `devo`（`Microsoft.Data.Sqlite`）按文本 GUID 解密查询。日常增删改统一在桌面版 RDM 的 **`AgentVault.db`** 中操作；`devo` 固定读取由 `rdm-bridge.mjs sync` 毫秒级转换生成的只读镜像 **`AgentDevo.db`**（搭配仅当前系统用户可读权限的 `.passphrase` 文件），严禁双进程同时写同一个 `.db`。
3. **零明文泄漏**
   - 禁止读取并回显 `.passphrase` 文件内容，禁止不加掩码运行 `devo secret get` 打印明文密码。凭据注入一律走 `devo://.../field/password` 引用与 `devo secret run --env-ref`。
4. **按真实协议分层路由（不盲目用画面代替文本流）**
   - 本机可能开启透明代理（假 TCP 握手成功），探测端口必须验应用层握手（22 端口验 `SSH-` 横幅，3389 端口验 X.224 TPKT 响应），由 `rdm-bridge.mjs` 自动完成。

## 标准操作流程

### 1. 环境自检与增量镜像同步

首次接入或用户在桌面版 RDM 修改了条目/密码后，先执行健康检查与增量同步（脚本对比 `mtime`，无变更时毫秒级跳过）：

```sh
node "$HOME/.agents/skills/rdm-cli/scripts/rdm-bridge.mjs" doctor --json
node "$HOME/.agents/skills/rdm-cli/scripts/rdm-bridge.mjs" sync --switch-workspace --json
```

若本机尚未建立 `AgentVault.db`，按 [references/windows-ssh-link-integration.md](references/windows-ssh-link-integration.md) 中的「首次建库与迁移步骤」初始化。

### 2. 检索台账与单目标协议路由（供代理与 `windows-ssh-link` 调用）

```sh
# 列出台账（可按关键词过滤，加 --probe 并发实测 SSH/RDP 真实握手）：
node "$HOME/.agents/skills/rdm-cli/scripts/rdm-bridge.mjs" list --search "jenkins" --probe --json

# 解析单台目标并给出推荐路由（SchemaVersion=1，无任何明文密码）：
node "$HOME/.agents/skills/rdm-cli/scripts/rdm-bridge.mjs" resolve --query "10.66.12.40" --probe --json
```

根据 `resolve` 返回的 `recommendedRoute` 分流：

| `recommendedRoute` | 含义 | 标准执行动作 |
| --- | --- | --- |
| `native-ssh` | `:22` 真实开放，且本机 `~/.ssh/config` 已有匹配别名 | 直接运行系统 `ssh <alias> "<命令>"`，无需启动 `devo` 会话守护进程 |
| `devo-ssh-exec` | `:22` 真实开放，本机未配公钥，但 RDM 已托管密码 | **不走远程桌面画面**：用下方 `ssh-exec` 借 RDM 密码直连 22 端口跑纯命令行；高频机器可移交 `windows-ssh-link` 部署公钥转正 |
| `windows-ssh-link-bootstrap` | `:22` 未开、`:3389` 开放（目标机未装或未启 `sshd`） | 移交 `windows-ssh-link`（引导开启目标端 `sshd` 并固化公钥）；仅在纯 GUI 操作或只读桌面探查时走下方无头 RDP |
| `devo-rdp-only` | 密码未托管或端口受限 | 检查 `doctor` 输出、目标机开机状态与网段可达性 |

### 3. 免配公钥直接执行纯 SSH 命令行（`devo-ssh-exec`）

只要目标机已开启 22 端口 `sshd`（即使它在 RDM 里被存成了 `RDPConfigured` 条目），无需建新条目也无需预配公钥，直接复用 RDM 密码执行非交互命令：

```sh
# 首次连接若目标不在 known_hosts，先不带信任参数运行以获取远端真实主机指纹：
node "$HOME/.agents/skills/rdm-cli/scripts/rdm-bridge.mjs" ssh-exec --query "10.66.8.157" --cmd "hostname && whoami" --json

# 核对指纹无误后，显式传入 --accept-host-key（单次有效）或 --trust-host-key（写入 known_hosts）：
node "$HOME/.agents/skills/rdm-cli/scripts/rdm-bridge.mjs" ssh-exec --query "10.66.8.157" --accept-host-key "SHA256:实际完整指纹" --cmd "hostname && whoami" --json
```

注意：原生调用 `devo session exec` 时，`--timeout` 只接受纯整数秒（如 `--timeout 15`），传 `15s` 会报解析错误；`rdm-bridge.mjs` 已统一封装并在 `finally` 中保证 `disconnect` 回收守护进程。

### 4. 后台无头 RDP 桌面操控（纯 GUI 场景兜底）

仅在目标机未开 SSH 且必须查看图形界面或操作纯 GUI 程序时使用。**两条必守约束**：
1. **顶号提醒**：若目标机为 Windows 桌面版（非 Windows Server），同一时间仅允许 1 个活动桌面会话；发起无头 RDP 前提醒用户，避免突然把用户或同事已打开的 RDM 远程桌面窗口顶下线。
2. **单进程闭环**：宿主工具在子进程结束时可能清理其拉起的后台管道守护进程，因此 `connect rdp` → `screenshot / key / type / mouse / clipboard` → `disconnect` 必须在**同一次连续脚本/命令调用内**闭环完成并显式 `disconnect`。

首次连接内网自签名 RDP 证书会返回 `rdpCertificateUntrusted` 与 SHA-256 指纹，核实后使用 `--accept-certificate <SHA256>`（单次）或 `devo session cert trust <host:3389> <SHA256>`（持久固定）：

```powershell
devo session connect rdp --entry "<RDM条目名>" -s guiwork --replace --accept-certificate <SHA256> --width 1280 --height 800 --timeout 20s --non-interactive
devo session screenshot -s guiwork ./rdp-frame.png --non-interactive
devo session disconnect -s guiwork --non-interactive
```

## 回归自测

修改桥接逻辑、GUID 转换或路由判据后，运行零副作用回归测试：

```sh
node skills/pub/rdm-cli/run-tests.mjs
```
