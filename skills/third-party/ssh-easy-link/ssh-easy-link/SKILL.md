---
name: ssh-easy-link
description: 用单文件 ssh-easy-link（Windows dist/ssh-easy-link.exe、Linux dist/ssh-easy-link-linux-x64、macOS dist/ssh-easy-link-darwin-arm64）执行跨平台 OpenSSH 免密配对与双向管理：发起端连接列表、快速探活、完整测试、改名、改地址端口账号、重信指纹、重新配对、删除、接管手写配置；被连接端 sshd 开关、开机自启、密码登录与零钥匙拦截、防火墙来源收窄、端口修改、授权钥匙增删；v2 文件备份与恢复；本地回环网页界面与 SchemaVersion=2 的 --json CLI；可选 rdm-cli 前置台账发现。不用于跨网环回端口映射隧道或纯 RDM 台账查询。
---

# ssh-easy-link（0.3.x）

Go 单文件程序，内嵌本地网页界面与 `--json` CLI（`SchemaVersion=2`），无外部运行时依赖。同一个程序按角色在两台电脑上运行：

- `connect …` 在发起端运行，私钥留在本机。
- `accept …` 在被连接端运行，管理本机 `sshd`、防火墙、端口与授权钥匙。

`windows-ssh-link`（C# 2.1）原有全部 CLI 命令、参数、输出字段与退出码保持兼容。

## 三平台交付物与数据目录

| 平台 | 单文件产物 | 二进制形态 | 数据与备份目录 |
| --- | --- | --- | --- |
| Windows x64 | `dist/ssh-easy-link.exe` | PE GUI 子系统，双击无黑窗，终端 `AttachConsole` 与管道 `--json` 输出完整 | `%LOCALAPPDATA%\WindowsSshLink`，与 C# 2.1 共用目录，v2 备份互通 |
| Linux x64 | `dist/ssh-easy-link-linux-x64` | ELF x86-64 | `$XDG_DATA_HOME/ssh-easy-link`，未设环境变量时为 `~/.local/share/ssh-easy-link` |
| macOS arm64 | `dist/ssh-easy-link-darwin-arm64` | Mach-O arm64 | `~/Library/Application Support/ssh-easy-link` |

## 启动形态与调用契约

### 本地回环网页（人工操作）

无参数运行启动本地网页服务，监听 `127.0.0.1:<随机端口>` 并打开 `http://127.0.0.1:<端口>/#t=<一次性令牌>`：

- **单实例复用。** 同一数据目录下已有实例运行时，直接打开已有实例页面并退出当前进程。
- **令牌校验。** 页面读取 `#t=` 后立即从地址栏清除。全部 `/api/*` 请求校验一次性令牌请求头 `X-Token`，缺失或不匹配返回 `403 BAD_TOKEN`。
- **空闲自动退出。** 全部浏览器标签页关闭满 60 秒且无执行中配对或变更任务时，后台进程自动退出。

### CLI 自动化契约（AI / 脚本必须遵守）

1. 始终传 `--json`，从 `stdout` 读取完整 JSON。
2. 退出码 `0` 代表无 `FAIL`，`1` 代表失败，`2` 代表仅输出计划且未做任何修改。`Executed=false` 不代表成功。出现 `WARN` 或 `UNKNOWN` 时向用户如实说明。
3. **两段式变更。** 全部 19 个改动类动作（`serve`、`link`、`setup`、`trust`、`keygen`、`agent`、`restore`、`rename`、`edit`、`retrust`、`repair`、`remove`、`adopt`、`stop`、`autostart`、`password-login`、`firewall`、`port`、`revoke`）默认只输出计划（退出码 `2`）。必须先不带 `--apply` 运行，读取**全部** `State="PLAN"` 的行（计划为每步一行，只读 `Rows[0]` 会漏看后续步骤）并核对 `Meta.needsAdmin`。获得用户授权后，再加 `--apply` 执行。
4. **错误分级。** 失败时读取第一个 `State="FAIL"` 的行（`Stage`、`Detail`、`Remedy`）：
   - `Stage="参数/环境错误"` 表示未知动作、未知或重复选项、缺少必填参数。
   - `Stage="操作错误"` 表示参数合法但前置条件不成立，计划阶段直接返回退出码 `1` 且不出计划。`Meta.code` 给出机器可读原因：`NO_SUCH_HOST`、`NOT_MANAGED`（手写条目需先 `adopt`）、`INVALID_FIELD`（`Meta.field` 指出字段）、`NO_AUTHORIZED_KEYS`、`BUSY`、`NEEDS_ADMIN`。
5. **CLI 不自弹提权框。** `Meta.needsAdmin=true` 的 CLI 命令加 `--apply` 时，必须在管理员或 root 终端运行；权限不足直接返回 `FAIL`。按需图形提权仅在网页路径触发。

### 可选 `rdm-cli` 前置发现（文档级松耦合）

当用户只给出 RDM 机器备注名或分组、未给明确 IP 与登录账号，且本机装有 `rdm-cli` 时，先解析目标路由（禁止硬编码真实机器信息，下方 `<关键词>` 与 `192.168.1.220` 为占位示例）：

```bash
node "$HOME/.agents/skills/rdm-cli/scripts/rdm-bridge.mjs" resolve --query "<关键词>" --probe --json
```

按返回的 `recommendedRoute` 分流：

- `native-ssh`：直接运行 `connect test` 验证免密连通。
- `devo-ssh-exec`（SSH 端口已通、未配公钥）：跳过被连接端开服务，直接在发起端运行 `connect link --host 192.168.1.220 --user <账号>`。
- `windows-ssh-link-bootstrap`（SSH 端口未开）：先在被连接端引导开启 `sshd`，再从发起端配对。

## CLI 命令参考

全局选项：`--apply`（执行改动）、`--json`（输出 JSON）、`--key-path <私钥路径>`（默认 `~/.ssh/id_ed25519_ssh_link`）、`--report-file <新文件路径>`（另存报告，不覆盖已有文件；含内网信息，禁止公开上传）、`--help`、`--version`。

### 发起端（`connect`）

| 命令 | 性质 | 说明 |
| --- | --- | --- |
| `connect list [--check]` | 只读 | 列出 `~/.ssh/config` 全部具体 `Host`（排除 `*`、通配符、`!` 否定与 `Match`；`Include` 文件只读按手写列出）。加 `--check` 并发探活（每台 3 秒超时，绝不弹密码）：受管主机 `mode:"pubkey"` 返回 `ok` / `unreachable` / `hostkey_changed` / `auth_failed`；手写条目 `mode:"tcp"` 返回 `port_open` / `unreachable`。 |
| `connect link --host <IP> --user <账号> [--port N] [--alias A] [--fingerprint SHA256:…] [--key-path K]` | 改动 | 交互终端输一次密码，完成公钥部署、写入 `known_hosts` 与受管 `Host` 区块、6 项免密复测，并自动关回被连接端临时开启的密码登录。默认 TOFU 显示指纹；传 `--fingerprint` 时严格比对。 |
| `connect test --alias <A> [--key-path K]` | 只读 | 按顺序验证 `ssh -G`、`TCP`、`主机校验`、`公钥认证`、`whoami`、`hostname`（禁用 `ProxyJump`），结果记入 `last-tests.json`。 |
| `connect test --target-file <F> [--key-path K] [--check-codex]` | 只读 | 基于 `accept export` 导出的目标文件执行 6 项连通验证；`--check-codex` 附加检查远端 `codex` 命令。 |
| `connect rename --alias <A> --new-alias <B>` | 改动 | 原地改写受管区块别名，`known_hosts` 与文件其余字节不变。 |
| `connect edit --alias <A> [--host IP] [--port N] [--user U] [--fingerprint SHA256:…]` | 改动 | 修改受管连接地址、端口或账号；地址或端口变化时更新 `known_hosts`（传 `--fingerprint` 时先比对）。 |
| `connect retrust --alias <A> --fingerprint <SHA256:…>` | 改动 | 对方重装系统后替换 `known_hosts` 中对应主机指纹。 |
| `connect repair --alias <A> [--key-path K]` | 改动 | 免密失效时在交互终端重输一次密码，重放公钥、修复远端权限、免密复测并关回临时密码登录。 |
| `connect remove --alias <A> [--revoke-remote]` | 改动 | 删除受管配置区块与 `known_hosts` 记录；`--revoke-remote` 先尝试用现有密钥登录对方收回授权公钥。 |
| `connect adopt --alias <A>` | 改动 | 在手写 `Host` 条目外围原地包裹 `# BEGIN/END WINDOWS-SSH-LINK <别名小写>` 受管标记，原配置内容不改。 |
| `connect check [--key-path K]` | 只读 | 检查本机 OpenSSH 客户端、`ssh-agent` 与密钥状态。 |
| `connect keygen --no-passphrase [--key-path K]` | 改动 | 生成无口令 Ed25519 密钥对（仅在用户接受无口令方案或首次配对缺省时使用）。 |
| `connect agent` | 改动 | 启动并配置本机 `ssh-agent` 服务（Windows 需管理员）。 |
| `connect trust --target-file <F> --fingerprint <SHA256:…>` | 改动 | 手工交接流程：校验指纹并写入 `known_hosts`。 |
| `connect setup --target-file <F> [--key-path K]` | 改动 | 手工交接流程：按目标文件写入受管 `~/.ssh/config` 区块。 |
| `connect restore --manifest <manifest.json>` | 改动 | 恢复本机当前操作员的一份 v2 备份（恢复前先自动备份现状）。 |

#### 发起端故障分流

- `unreachable` 或 `TCP` FAIL：核实对方开机与 IP。IP 变更运行 `connect edit --alias <A> --host <新IP>`。
- `hostkey_changed` 或 `主机校验` FAIL：在对方电脑核实新指纹后运行 `connect retrust --alias <A> --fingerprint <新指纹>`。
- `auth_failed` 或 `公钥认证` FAIL：让用户在自己的交互终端运行 `connect repair --alias <A> --apply`。
- `NOT_MANAGED`：先运行 `connect adopt --alias <A> --apply`。

### 被连接端（`accept`）与备份查询

| 命令 | 性质 | 说明 |
| --- | --- | --- |
| `accept status` | 只读 | 输出与 `GET /api/local` 相同的本机状态 JSON（平台、主机名、账号、推荐排序的多网卡 IPv4、服务状态、密码登录开关、来源白名单、已授权钥匙列表）。 |
| `accept serve [--port N] [--peer-ip IP]` | 改动 | 安装/启动 `sshd`、设开机自启、放行防火墙、修复失效 `ListenAddress`；原本禁用密码登录时临时开启。 |
| `accept stop` | 改动 | 停止本机 `sshd` 服务。 |
| `accept autostart --enabled <true\|false>` | 改动 | 开启或关闭本机 `sshd` 开机自启。 |
| `accept password-login --enabled <true\|false>` | 改动 | 修改 `PasswordAuthentication` 并重载 `sshd`。**零钥匙保护**：当前授权钥匙数为 0 且请求 `--enabled false` 时直接 `FAIL`（`Meta.reason="NO_AUTHORIZED_KEYS"`），拒绝锁死。 |
| `accept firewall [--peer-ip a,b]` | 改动 | 更新本机 SSH 防火墙放行来源；省略或空值放行任意来源，传入逗号分隔 IP 收窄来源。 |
| `accept port --port <1-65535>` | 改动 | 修改 `sshd_config` 监听端口、放行新端口防火墙规则并重启自检。 |
| `accept setup --public-key-file <pub>` | 改动 | 向本机当前账号（或管理员公钥文件）追加一条授权公钥并修复文件权限。 |
| `accept setup --peer-ip <IP> --user <账号> [--port N] --public-key-file <pub>` | 改动 | 手工交接流程：完整配置本机 `sshd`、指定账号授权公钥、权限与限定来源防火墙规则。 |
| `accept revoke --fingerprint <SHA256:…>` | 改动 | 按指纹从本机授权钥匙文件中移除对应公钥并修复文件权限。 |
| `accept check [--peer-ip IP] [--user U] [--port N] [--public-key-file pub]` | 只读 | 检查本机 `sshd` 服务、端口监听、防火墙规则与授权钥匙文件权限。 |
| `accept export --peer-ip <IP> --user <U> --local-ip <IP> --alias <A> [--port N] --out-file <F>` | 只读 | 导出本机主机指纹与连接参数 JSON 供发起端手工交接使用。 |
| `accept restore --manifest <manifest.json>` | 改动 | 恢复被连接端的一份 v2 备份（涉及 `sshd_config` 或防火墙时需管理员 / root）。 |
| `backups` | 只读 | 按时间倒序列出全部备份 `{"backups":[{id, time, what, format, files, restorable, manifest}]}`；`format:1` 为旧脚本备份（`restorable:false`）。 |

## 三平台被连接端边界

- **Windows。** 管理 `sshd` 服务、`WindowsSshLink-Any-<端口>` 防火墙规则，以及 `administrators_authorized_keys`（仅允许 `SYSTEM` 与 `Administrators`）和普通用户 `authorized_keys` 的 DACL。网页路径需管理员时，通过 `ShellExecuteExW`（`runas`）按需单次拉起 `ssh-easy-link.exe accept … --apply --json`。用户在 UAC 框点「否」返回 `FAIL` 且文件零改动。
- **Linux。** 通过 `systemctl` 管理 `sshd` 或 `ssh` 服务，使用 `ufw` 或 `firewalld` 放行端口，并以 `chmod 700 ~/.ssh` 与 `chmod 600 ~/.ssh/authorized_keys` 锁紧权限。网页路径需 root 时，按需单次调用 `pkexec`（无图形环境回退 `sudo`）提权，主进程不常驻 root。
- **macOS。** `accept status` 只读探测远程登录状态并返回 `managedBy:"system-settings"`，不调用需要完全磁盘访问权限的命令。所有改服务类命令（`serve`、`stop`、`autostart`、`password-login`、`firewall`、`port`）不改系统设置，只返回前往「系统设置 → 通用 → 共享 → 远程登录」的操作引导。macOS 作为发起端（`connect`）的能力与 Windows、Linux 一致。

## 安全、剪贴板与备份边界

- **密码零落盘。** 代理不得代输密码，不得把密码写入命令行参数、文件或日志。CLI 的 `connect link --apply` 与 `connect repair --apply` 只能由用户在自己的交互终端向 OpenSSH 原生提示输入密码。网页路径仅在 `/api/pair/link` 与 `/api/hosts/{alias}/repair`（`apply:true`）请求体接收用户输入：先确认 TCP 连通（端口未通立即中止，不触发 askpass），再用 `ssh-keyscan` 预写 `known_hosts`，最后经 `127.0.0.1` 一次性内存令牌接口驱动 `SSH_ASKPASS`（配 `StrictHostKeyChecking=yes` 与 `SSH_ASKPASS_REQUIRE=force`）。密码全程留在内存，用后清零。
- **剪贴板防泄露与防死锁。** 复制动作一律由后端执行。引导命令写入 `CanIncludeInClipboardHistory=0` 与 `CanUploadToCloudClipboard=0`（不进剪贴板历史与云同步；Windows 单行双壳引导命令少于 2000 字符，防止 Win10 PSReadLine 崩溃）。完成页连接命令 `ssh <别名>` 由独立短命子进程写入 `ExcludeClipboardContentFromMonitorProcessing`，驱逐远程桌面（RDM、`mstsc`）延迟渲染句柄以防跨端剪贴板死锁。引导命令和连接命令复制失败时，网页显示手动复制框。
- **网页复制状态。** `POST /api/clipboard` 成功仍返回 `{"ok":true}`。失败时保留 `ok:false`、`message` 和可选的 `process`，增加 `reason`。占用为 `busy`，超时为 `timeout`，其他失败为 `failed`。只有占用时才提示检查多个远程工具的同步设置。配对成功后的自动复制在 `Meta.clipboard` 返回 `written` 或上述失败原因。复制失败不改变配对结果。
- **配置与备份边界。** 别名支持中文、字母、数字、`_`、`-`、`.`（1 至 63 字符，首字符非 `-`）。改写 `~/.ssh/config` 保留原换行符与 UTF-8 无 BOM，未经 `adopt` 不改手写条目。每次 `--apply` 改本机文件前写入含原始字节、权限或 DACL、SHA256 与变更摘要的 v2 备份。`restore` 仅恢复备份记录的文件与该次新建的防火墙规则，不是操作系统完整回滚（不卸载系统组件、不回退服务安装状态）。程序不重建主机密钥、不改默认 Shell、不跨账号提权。

## 构建、自动化测试与真机验收

```bash
cd ssh-easy-link
node scripts/build.mjs --all
npm run test:fast
npm test
npm run test:e2e
```

- `node scripts/build.mjs --all` 先执行 Vite 前端打包，再交叉编译出 Windows、Linux x64、macOS arm64 三个内嵌前端静态资源的单文件二进制。
- 沙箱测试通过 `SSH_EASY_LINK_HOME`、`SSH_EASY_LINK_DATA` 与假适配器隔离，不触碰开发机真实 `~/.ssh`、系统服务或剪贴板。
- **真机复核。** 发布前、更换签名策略，或修改平台适配器、引导命令、剪贴板与提权链路时，按 [docs/real-machine-checklist.md](docs/real-machine-checklist.md) 执行 5 分钟跨平台真机验收。
