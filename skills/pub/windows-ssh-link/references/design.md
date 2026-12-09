# 设计与验收依据

## 意图与触发场景

触发模式：语境触发（全描述自动触发）。面向局域网或 VPN 真实可达 IP 下的 Windows 到 Windows 单台 OpenSSH 免密连接引导、公钥与 ACL 部署及连通性排障。手动使用者双击单文件中文向导即可走完 3 步配对，无需理解命令行参数；代理保留结构化 `--json` 与两步/高级 CLI 接口。跨网环回端口映射（归属远控隧道工具）与纯 RDM 台账/无头 RDP 操作（归属 `rdm-cli`）不在本技能本体职责内。

## 设计取舍

EXE 是必须随 Git 和 ZIP 分发的自包含零依赖交付物。安装和打包前共用 Node 只读检查，避免缺文件时先移动旧安装。中文向导复用同一配置引擎，保持计划、备份和主机信任边界。两端各自运行，以实际执行电脑区分角色；RDM 作为首次配置操作渠道，与 `rdm-cli` 仅在 `SKILL.md` 文档层松耦合消费 `resolve --probe --json` 脱敏输出，不向 C# 二进制引入 Node 或 `devo` 依赖；严守真实可达 IP 直连边界，不混入 `HostKeyAlias` 环回映射分支。

## 验收条件

- AC-1：缺失、空或不可运行的 EXE 阻止新安装与更新，保留原目标。
- AC-2：版本不符时阻止安装；完整副本安装后能运行版本及帮助查询。
- AC-3：EXE 不被 Git 忽略，完整 ZIP 包含它。
- AC-4：向导可退出、处理无效菜单与输入结束，未确认变更时不执行配置；角色和 RDM 文档一致。
- AC-5：保持参数接口及现有隔离测试通过；本机测试不声称两台实机连通。
- AC-6：单机 3 步零预拷贝引导与两步 CLI（`accept serve` + `connect link`）支持 `< 2000` 字符跨壳（`cmd.exe` / `PowerShell`）启动脚本及管理员一次性 HTTP 短命令双保险，兼容 Windows OpenSSH 7.7/9.5 并在免密复测通过后自动回滚临时密码登录策略。
- AC-7：严格密码安全边界——密码仅由用户在自身交互终端向系统原生 `ssh.exe` 输入一次，代理绝不索取、代输、落盘或通过参数/环境变量传递明文密码；不想走密码或需严格带外核对指纹时提供 `.pub`/JSON 高级流程。
- AC-8：宿主机剪贴板与控制台零副作用——剪贴板写入全部隔离在 1.2s 超时强杀的短命子进程中，并附带防历史/云同步与节点结束驱逐远程桌面延迟渲染（`ExcludeClipboardContentFromMonitorProcessing`）标志，交互 `ssh.exe` 退出后兜底恢复终端 `ConsoleMode`。
- AC-9：职责与协同边界清晰——仅处理真实可达 IP 直连；当用户仅提供 RDM 机器备注名且本机存在 `rdm-cli` 时，在文档层按 `rdm-bridge.mjs resolve --probe --json` 的 `recommendedRoute` 分流，不臆造不存在的 CLI 参数。

## 迭代记录

2026-12-08：补齐 EXE 分发、安装前后检查和中文交互入口。

2.1.0：新增两步默认流程 `accept serve` + `connect link`。用户实际约束是：目标端只能「启动服务」，发起端只愿交互一次「输入密码」，原 `.pub`/JSON 双向搬运成本过高。取舍：

- 主机信任默认首次信任（TOFU）并显示指纹，与 OpenSSH 首次连接行为同级；需要防中间人时用 `--fingerprint` 严格比对，或走原高级流程。
- 防火墙默认放行任意来源（规则 `WindowsSshLink-Any-<端口>`），因为发起端可能多网卡/VPN，猜错 PeerIp 会导致首连失败；`--peer-ip` 可收窄。
- 密码只经 OpenSSH 自己的控制台提示输入，不经 CLI、参数、环境变量或日志；远端脚本以 `-EncodedCommand` 执行，兼容 cmd/PowerShell 默认 Shell 和 cmd 8191 字符上限。若目标机原本禁用了密码登录（含 `Match` 段或 `AuthenticationMethods publickey`），`accept serve` 临时开启并在重启后做本机握手复核，`connect link` 在免密复测通过后自动恢复原配置并重启 `sshd`。
- 交互终端输出按状态分级着色（`PASS`/成功汇总框=绿、`WARN`=黄、`FAIL`/失败汇总框=红，`NO_COLOR` 或重定向时自动关闭颜色）。
- 无参数向导升级为「单机 3 步一键配对引导」（双保险方案 C）：默认零回连单行跨壳（`cmd.exe` 与 `PowerShell` 逐字节一致、`< 2000` 字符防 Win10 `PSReadLine` 崩溃）启动命令自动写入剪贴板（无 UAC、不受发起端 Public 防火墙或单向 NAT 限制），管理员启动且无防火墙入站拦截时支持本机一次性 HTTP 服务下发 EXE，后台自动轮询侦测目标机 SSH 就绪后直达输密码配对；输入 `m` 保留完整双角色进阶菜单。
- 剪贴板与控制台零污染防护：所有剪贴板写入均在带 `1.2s` 硬超时强杀的独立短命子进程（`__internal-set-clipboard`）中通过正规 `HWND_MESSAGE` 窗口完成，交互主进程永不创建 Win32 GUI 线程或残留剪贴板锁；第 2 步命令附带 `CanIncludeInClipboardHistory=0` / `CanUploadToCloudClipboard=0`（保留 RDP 同步），第 2 步结束与第 3 步配对完成时自动写入带 `ExcludeClipboardContentFromMonitorProcessing` 标志的纯内存文本 `ssh <别名>`，主动驱逐 RDM 等远程桌面的 `DataObject` 延迟渲染句柄并阻断跨端剪贴板同步死循环；交互 `ssh.exe` 退出或超时后自动恢复 `ConsoleMode` 输入回显与 `Ctrl+C` 标志。
- 旧 `trust/export/setup` 作为高级流程保留。
- 2026-12-09：明确严守真实可达 IP 直连边界（不引入 `127.0.0.1` 跨网环回或 `HostKeyAlias`）与 `rdm-cli` 文档级松耦合约定，沉淀真机回归手册 `references/e2e-test-manual.md` 及评测五件套（`codex` + `gpt-6.1-terra` `low` 双臂对照 `100%` vs `25%`，`delta +0.75`；60 路触发探针触发率 `1.00`、误触发率 `0.00`；结构审查四项信号均未命中，无需拆分）。
