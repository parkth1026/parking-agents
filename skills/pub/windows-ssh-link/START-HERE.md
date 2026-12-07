# Windows SSH Link 2.0

这是一个完整 Skill，内含 C# CLI、全部源码和测试。两台 Windows 各放同一份，每次只连接一台。

## 不想输入命令

直接双击 `bin/ssh-link.exe`，用方向键和回车操作，也可以直接按数字。需要修改被连接端系统设置时，右键 EXE，选择「以管理员身份运行」。向导会显示本机 IP，让你选择已有密钥、浏览公钥和连接文件，并在配置前显示计划。公钥和连接文件通过自己的可信渠道交接。导入连接文件时，从目标电脑核对并粘贴完整主机指纹。

首次使用依次选择发起端的「准备公钥」、接收端的「配置本机并导出连接文件」、发起端的「导入目标、配置并测试」。以后可直接选发起端的「测试已配置的连接」，检查有效配置、TCP、严格主机校验、公钥登录、远端账号和电脑名。第二个测试选项会额外检查远端能否运行 Codex CLI。接收端的「只检查本机」检查服务和端口，也可一并核对账号和公钥。

## 在哪台电脑执行

若 A 要通过 SSH 连接 B：A 选「从本机连接别人」，B 选「让别人连接本机」。私钥只留在 A；B 使用 B 自己的本地登录账号。

若用 RDM（远程桌面管理工具）操作 B，先打开 B 的远程桌面，在 **B 桌面里**运行接受连接的向导；再回到 **A 自己的桌面**运行发起连接的向导。以 EXE 实际运行的电脑为准，RDM 不改变连接方向。首次配置可通过远程桌面完成，无需预先打通 SSH。

## 安装前检查与源码构建

`bin/ssh-link.exe` 是必需交付物，随 Git 和完整 ZIP 一起提供。直接运行 EXE 不需要 Node 或 .NET；安装、打包和安装回归测试使用 Node 内置模块。在技能目录运行 `node scripts/check-install.mjs` 可检查 EXE 是否存在、能否启动、版本是否与源码一致。

仓库安装器、`Install.ps1` 和 `Package.ps1` 都会在写入目标前检查。独立安装脚本完成复制后再检查一次。缺少 EXE 时，使用者重新取得完整包。源码维护者在有 .NET 10 SDK 和 PowerShell 7 的开发电脑执行：

```powershell
.\scripts\Build.ps1
node .\scripts\check-install.mjs
node .\run-tests.mjs
.\scripts\Package.ps1
```

SDK 不在 PATH 时给 `Build.ps1` 加 `-Dotnet '实际 SDK 的 dotnet.exe 绝对路径'`。构建默认输出 Windows x64 的 `bin/ssh-link.exe`，完整包输出 `dist/windows-ssh-link.zip`。源码更新后重建、验证，并把 EXE 与源码一起提交。使用电脑无需 SDK。安装检查只证明文件和启动接口有效，实际连接仍需在两台机器验证。

在本目录打开 PowerShell：

```powershell
.\bin\ssh-link.exe --help
# 发起连接电脑上执行
.\bin\ssh-link.exe connect check
# 被连接电脑上执行；Administrator 是这台电脑自己的登录账号
.\bin\ssh-link.exe accept check --peer-ip 10.66.8.27 --user Administrator
```

详细配置流程见 `references/workflow.md`。修改配置的命令默认先给计划，加 `--apply` 才执行。单文件 EXE 可独立复制，不需要旁边的脚本或预装 .NET；源码、Skill 文档和 SDK 只在代理指导或开发时需要。

要安装整个 Skill：

```powershell
.\scripts\Install.ps1
# 更新已有版本并完整保留旧目录：
.\scripts\Install.ps1 -Update
```

新会话说：`使用 $windows-ssh-link，当前电脑是被连接端，允许 10.66.8.27 连接。先检查，再按结果配置和验证，一次只处理这一台。`

发起端说：`使用 $windows-ssh-link，当前电脑是发起端，只处理我提供的这一个目标文件。先检查，再核对指纹、配置和测试。`

源码在 `src/SshLink`，测试在 `tests/SshLink.Tests`，构建/测试/打包/安装入口都在 `scripts`。使用 CLI 不需要 SDK；从源码构建需要 .NET 10 SDK。系统防火墙适配仍调用系统 PowerShell，核心工作流已迁入 C#。编译及测试边界见 `references/implementation.md`。
