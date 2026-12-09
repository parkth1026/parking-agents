# 端到端真机自动化测试手册（RDM + Computer Use）

> **边界声明（必读）**：
> - 本手册**仅用于技能开发与回归验收阶段的自动化测试**，方便代理在不打扰用户手敲密码的前提下，端到端复刻真实人工操作路径并校验业务终态。
> - **正式使用边界不变**：日常生产运行 `windows-ssh-link`（无论是用户双击 `bin/ssh-link.exe` 还是运行 `connect link` CLI）时，密码步骤**始终由用户本人在交互终端自行输入**，正式技能流程不自动从 RDM 提取或代填密码。

---

## 一、安全与脱敏红线

1. **密码零明文暴露**：
   - 测试第 3 步允许通过 `orca computer` 点击桌面版 RDM 条目右键菜单中的 **`Copy password`**（快捷键 `Ctrl+Shift+B`，无障碍树显示 `[redacted]`），随后直接在 `ssh-link.exe` 的无回显 `password:` 提示符窗口发送 `Ctrl+V` + `Return`。
   - 从点击 `Copy password` 到配对完成剪贴板被自动覆盖为 `ssh <别名>` 期间，**严禁调用 `Get-Clipboard`、严禁把剪贴板内容拼入任何命令行参数（如 `--text`）、严禁向有回显的输入框粘贴**。
2. **公开仓库脱敏**：
   - 测试报告、GitHub Issue 评论与提交记录中不得出现真实内网 IP、主机名、设备 ID 或用户名，统一使用 `发起端`、`w0x`、`dev-win10`、`<TARGET_IP>`、`<TARGET_USER>` 等代号。
3. **只做等价人工动作**：
   - `orca computer` 仅模拟真人交付后会做的动作：双击/启动 `bin/ssh-link.exe`、在向导输入目标信息、在 RDM 目标机管理员窗口粘贴第 2 步命令、在 RDM 右键复制密码并粘贴进第 3 步提示符。禁止在后台偷改目标机 `authorized_keys` 或跳过向导步骤。

---

## 二、测试前置检查

1. **确认编译产物为最新且无旧进程残留**：
   - 运行 `scripts/Test.ps1`、`scripts/Build.ps1` 与 `node run-tests.mjs` 确保离线单测与安装检查全绿。
   - 检查本机无旧版驻留的 `ssh-link.exe` 占用或混淆测试窗口；测试专用窗口应在测试结束后显式输入 `q` 退出回收。
2. **准备完整 1 → 2 → 3 步覆盖条件**：
   - 若目标测试机此前已启动 `sshd` 且开放密码认证（会导致第 1 步探测后自动跳过第 2 步），测试完整剪贴板链路前可先在 RDM 目标机的管理员终端执行 `Stop-Service sshd -Force`（并可切换至 `cmd` 同步验证 `CMD` / `PowerShell` 双壳粘贴兼容性）。

---

## 三、标准五步自动化验收流程

### 步骤 1：真实交互窗口启动 `ssh-link.exe`（模拟双击）

使用 `Start-Process` 直接拉起独立控制台窗口（确保 `!Console.IsInputRedirected && !Console.IsOutputRedirected == true`，完整触发真实剪贴板子进程与彩色 TUI）：

```powershell
$p = Start-Process -FilePath "<REPO_ROOT>\skills\pub\windows-ssh-link\bin\ssh-link.exe" -PassThru
```

通过 `orca computer list-apps` / `get-app-state` 定位标题为 **`Windows SSH 连接向导`** 的窗口。

### 步骤 2：填写第 1 步目标参数并验证第 2 步剪贴板隔离

1. 向 `Windows SSH 连接向导` 窗口依次输入 `<TARGET_IP>` + `Return`、`<TARGET_USER>` + `Return`、`<ALIAS>`（或直接 `Return` 使用默认别名）。
2. 当窗口进入 `【第 2/3 步】` 并提示 `✓ 命令已自动复制到本机剪贴板！` 时，采样宿主机 Win32 剪贴板状态：
   - 断言 `GetOpenClipboardWindow() == IntPtr.Zero`、`GetClipboardOwner() == IntPtr.Zero`、`OpenClipboard()` 返回 `true`（主进程零剪贴板锁残留）。

### 步骤 3：RDM 目标机管理员窗口粘贴启动（`Ctrl+V`）与自动拆弹核验

1. 在 RDM 中聚焦目标测试机的**管理员 `CMD` 或管理员 `PowerShell`** 窗口，发送 `hotkey --key "ctrl+v"` + `press-key --key Return`。
2. 确认远端窗口零报错输出绿字 `【目标端服务已就绪】`。
3. 等待 1.5～3 秒观察本机 `Windows SSH 连接向导` 窗口：
   - 断言自动打印 `✓ 已自动检测到目标电脑 <TARGET_IP>:22 SSH 服务就绪` 并跳入 `【第 3/3 步】` 的 `password:` 提示符；
   - 断言宿主机剪贴板已被拆弹逻辑自动替换为带 `ExcludeClipboardContentFromMonitorProcessing` 标志的 `ssh <ALIAS>`，RDM 的延迟渲染 `DataObject` 已被驱逐，`GetOpenClipboardWindow() == IntPtr.Zero`。

### 步骤 4：RDM `Copy password` 完成第 3 步配对（零明文）

1. 记录当前 `user32.dll` `GetClipboardSequenceNumber()` 起始整数（只读序号，不读剪贴板内容）。
2. 在 RDM 左侧连接树左键单击选中目标测试机条目（确保键盘焦点在左侧连接树而非右侧 RDP 远程画布），发送 RDM 原生复制密码快捷键 `hotkey --key "ctrl+shift+b"`（等价于右键菜单中的 **`Copy password [redacted]`**，并规避弹出菜单在窗口焦点切换时自动收起的问题；严禁触发 `View password`）。
3. 再次读取 `GetClipboardSequenceNumber()`，断言序号已递增（证明密码已进入系统剪贴板，全程零明文接触）。
4. 立即聚焦本机 `Windows SSH 连接向导` 窗口（此时正停在无回显的 `<TARGET_USER>@<TARGET_IP>'s password:`），发送 `hotkey --key "ctrl+v"` + `press-key --key Return`。
5. 等待向导跑完公钥写入、ACL 收紧、本机 `known_hosts` / `config` 落盘、严格公钥复测与远端临时密码策略回滚，确认屏幕出现绿色汇总框：
   - **`【已打通 / 实锤免密验证通过】`**
   - **`✓ 已将免密连接命令 ssh <ALIAS> 写入剪贴板（已开启本地防同步保护...）`**

### 步骤 5：独立外部探针三重业务终态实锤（必检）

不信任向导自身的界面绿字，必须用外部原生命令逐项实锤：

1. **原生免密非交互登录实锤**：
   ```powershell
   ssh.exe -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=5 <ALIAS> "whoami && hostname"
   ```
   断言退出码为 `0`，且返回目标机真实身份与主机名（全程零密码提示）。
2. **远端安全策略收尾实锤**（针对原本禁用密码登录的目标机）：
   ```powershell
   ssh.exe -v -o BatchMode=yes -o PreferredAuthentications=none -o StrictHostKeyChecking=no -o UserKnownHostsFile=NUL <TARGET_USER>@<TARGET_IP>
   ```
   断言 `Authentications that can continue:` 已恢复为原策略（原禁密码机器只剩 `publickey`）。
3. **宿主机剪贴板零锁死与密码擦除实锤**：
   - 采样 `user32.dll`：`GetOpenClipboardWindow() == IntPtr.Zero`、`OpenClipboard()` 成功（`LastError == 0`）；
   - 断言剪贴板内挂有 `ExcludeClipboardContentFromMonitorProcessing` 且内容已被覆盖为 `ssh <ALIAS>`（刚才复制的密码已被自动擦除，且 RDM / GameViewer 无后台抢锁循环）；
   - 向测试用的 `Windows SSH 连接向导` 窗口发送 `q` + `Return` 正常退出进程。
