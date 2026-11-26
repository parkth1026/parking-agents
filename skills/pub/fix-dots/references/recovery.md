# 复制故障恢复：只在 copyfile 证据分支读取

本流程处理官方工具资源复制到 executor 的失败。
其依据是源文件可能带 EFS `Encrypted` 属性，Node `copyfile` 报 `UNKNOWN` / errno `-4094`；普通字节镜像可绕过该路径。
属性和错误必须由本次探针确认；单凭 Offline 不能采用此解释。

## 1. 建立当前证据

记录官方包与运行进程的版本、绝对路径、PID、启动时间及最新落盘日志时间。
关注事件阶段、源/目标路径、完整错误、错误码和发生时间。
当前运行包可以不同于已安装包；明确将要准备的源属于哪个身份。
只读 Preflight 成功表示当前源可检查，不意味着旧实例已经恢复。

```powershell
$skillRoot = Join-Path $env:USERPROFILE '.codex\skills\fix-dots'
& (Join-Path $skillRoot 'scripts\Get-DotsDiagnosis.ps1')
& (Join-Path $skillRoot 'scripts\Start-ChatGPT-Dots-Repaired.ps1') -PreflightOnly
```

完成条件：当前官方源被安全识别，复制探针给出可解释结果，且复制失败与日志阶段相符。
源不可信或脚本不再识别新官方包时，停止生成，先适配发现规则。

### 实际包卷与系统卷迁移

核对 Windows 管理的实际安装位置和默认安装卷：

```powershell
& (Join-Path $skillRoot 'scripts\Get-DotsPackageStorage.ps1')
Get-AppxDefaultVolume | Select-Object PackageStorePath, IsSystemVolume
```

看 `PhysicalInstallRoot`、`RegisteredVolumes`、`SystemPackageVolume` 和 `SourceEncrypted`。`Get-AppxPackage` 可能报告 `C:\Program Files\WindowsApps\<包>`，但包根是指向 `D:\WindowsApps\<包>` 的 Junction。默认安装卷是全局设置，实际包卷以单个包的注册和物理位置为准。另核对 `.codex` 和 `%LOCALAPPDATA%\Packages\<包族名>`。即使 `.codex` 已还原到 C 盘，`LocalState`、`LocalCache`、`Settings` 等 Windows 管理的包数据仍可能指向 `D:\WpSystem`。

`D:\WindowsApps` 是 Windows 支持的 Store 安装位置。Windows 对非系统应用卷的包文件施加保护性加密，系统卷豁免这一机制。本机曾在同一官方插件源复现 Win32 `6000`、Node `UNKNOWN/-4094`，允许目标不保留加密后复制成功。仅当实际包在非系统卷、插件源带加密属性且原生复制探针复现故障时，优先考虑单独迁移 ChatGPT。保留其他 Store 应用的全局默认卷。 [Microsoft 包卷文档](https://learn.microsoft.com/en-us/windows/msix/package/package-volumes) · [系统卷加密机制](https://devblogs.microsoft.com/insidemsix/msix-packagevolume/)

用户手动迁移时，先完成任务、保存工作并完全退出 ChatGPT。迁移涉及应用包及其数据，先核对系统卷空间和必要备份。首选 Windows **设置 → 应用 → 已安装的应用 → ChatGPT → ⋯ → 移动**，选择系统盘（本机为 C:）。若没有「移动」按钮，从同一 Windows 用户的管理员 PowerShell 执行以下命令。使用 Windows 包管理保留应用注册和数据归属，手动移动 `WindowsApps` 或修改 Junction 会绕开这套机制。 [Move-AppxPackage](https://learn.microsoft.com/en-us/powershell/module/appx/move-appxpackage)

```powershell
if (Get-Process -Name ChatGPT -ErrorAction SilentlyContinue) {
    throw '请先完全退出 ChatGPT，再运行迁移。'
}

$package = Get-AppxPackage -Name OpenAI.Codex |
    Where-Object { $_.PackageFamilyName -eq 'OpenAI.Codex_2p2nqsd0c76g0' } |
    Sort-Object Version -Descending |
    Select-Object -First 1
$systemVolume = Get-AppxVolume |
    Where-Object { $_.IsSystemVolume -and -not $_.IsOffline }

if (-not $package -or @($systemVolume).Count -ne 1) {
    throw '无法确认 ChatGPT 安装包或系统应用卷，迁移已停止。'
}
Move-AppxPackage -Package $package.PackageFullName -Volume $systemVolume -ErrorAction Stop
```

迁移后重新检查实际包卷、源加密属性和原生复制探针。用官方入口启动、完全退出后再次启动，两次都使用默认资源路径，核对新 PID 的连接日志和 Dots「此电脑」状态。获授权后验证一次实际本机操作。迁移前将连接恢复标为 `NOT_RUN`。以后更新是否仍保留系统卷，按更新后的实测结果记录。

## 2. Prepare：当前终端先准备

保留应用运行，在当前终端调用默认 Prepare：

```powershell
& (Join-Path $skillRoot 'scripts\Start-ChatGPT-Dots-Repaired.ps1')
```

读取结构化结果中的新 generation 绝对路径并保存为 `$generationPath`。
脚本应只创建新 generation，默认位置在 `%LOCALAPPDATA%\OpenAI\Codex\repairs\dots`。
可用 `-RepairRoot <绝对路径>` 选择其他输出根；输出根不得在技能目录或当前安装目录。
不要把以前某个成功 generation 当成本次已校验产物。

准备必须包含以下可读回证据：

- 当前官方源身份及逐文件清单，准备前后验证源未变化。
- 普通字节镜像后的目标内容与源一致，且复制探针可使用镜像。
- generation 路径归属及 pin 校验通过。
- 目录 ACL 的防新增子项保护仅作用于本次新 generation。
- 收据写明源和目标，后续校验能独立读回。

原安装包、已有 generation、活动数据库、用户全局环境与权限保持原状。
Prepare 失败时记录阶段和输出路径，停止切换；不以放宽全局权限绕过。

## 3. ValidateGeneration：只读验收产物

使用 Prepare 实际返回的路径，不能直接复制占位符：

```powershell
$generationPath = '<Prepare 返回的新 generation 绝对路径>'
& (Join-Path $skillRoot 'scripts\Start-ChatGPT-Dots-Repaired.ps1') -ValidateGeneration $generationPath
```

核对清单、源身份、pin、路径和 ACL 结果。
源在准备后发生更新或内容不一致时，停止交付启动步骤；重新发现并预准备验证。
校验通过后，才形成可交给用户的完整启动命令；该镜像保留为 unused 准备证据。
到这一步仍不需要退出当前应用，用户的当前任务应继续保留。

## 4. 手动退出与启动

只有用户明确授权真实启动后，给出本次已预检脚本和 RepairRoot 的单条命令。
先告诉用户保存任务并完全退出应用，然后由用户在 PowerShell 手动执行。
Launch 会另建并校验新 generation，成功后才启动；不接收或复用预准备的 generation。
使用实际绝对路径替换占位符，避免依赖用户另一个终端的变量状态：

```powershell
& 'C:\Users\<用户>\.codex\skills\fix-dots\scripts\Start-ChatGPT-Dots-Repaired.ps1' -Launch -RepairRoot '<本次已预检的 repairs 根绝对路径>'
```

脚本通过 CIM 检查运行冲突；检测到应用时应拒绝启动，并报告身份。
既不自动结束进程，也不在等待中反复 Launch。
启动返回后读取收据，核对新 PID、启动路径、源身份和进程级覆盖。
启动新建 generation 校验失败时停止；收据不完整或进程立即退出时报告 LAUNCH 失败/未知，保留证据。

## 5. 启动后验收

再次运行只读 Diagnose，匹配新 PID、启动时间与新事件。
明确区分启动成功、资源复制成功、rendezvous 连接成功、访问授权成功和实际任务成功。
日志会缓冲：观察 30 秒零新增行不能宣称修复，也不能单独断言进程卡死。
结合后续落盘、UI 状态和进程存活判断；无当前证据时保留 NOT_RUN 或 BLOCKED。
若出现新的网络、TLS、认证错误，回到 SKILL.md 对应分支。
若需要访问授权，由用户在当前 UI 完成；实际任务只在已授权范围执行。

## 历史事实与推断边界

2026-11-14 的真实历史日志有 `connected to rendezvous`。
它证明该实例当时达到连接阶段，未证明 UI/本机访问授权或本机任务成功。
2026-11-22 本轮已落盘日志曾见 StartupFailure，复制从 installation 的 `codex-app-tools` 到 executor 失败。
当时运行实例自前一日启动；以该旧日志描述当前瞬时状态时必须注明 freshness。
历史修复仅有进程级覆盖证据，普通启动或更新后可能不再使用覆盖；不能由此推定持久配置丢失。
上述日期只用于解释历史，不作为当前版本、PID、路径或 hash 的配置。

## 启动入口复发

对比恢复收据对应 PID 的连接事件与普通启动新 PID 的错误路径。恢复连接后普通启动又从安装目录复制失败，说明进程级覆盖未覆盖该日常启动路径。
出现同一复制错误时，先按「实际包卷与系统卷迁移」核对持久修复条件。

定位用户实际使用的入口：用系统 Known Folder 获取桌面与开始菜单，读取 `.lnk` 的 TargetPath/Arguments；同时区分应用注册入口、任务栏固定项与普通快捷方式。桌面可能已重定向到其他盘，不能假定在 USERPROFILE 下。

需要改普通快捷方式时，先备份，再指向已预检的稳定恢复 CMD，读回验证目标；可创建明确标注“Dots 修复”的桌面图标。保持现有应用进程不变，启动验收留给任务结束后手动执行。已有进程时入口会拒绝启动，不负责激活窗口。

快捷方式只能覆盖通过它进行的启动。应用注册入口、已有任务栏固定项、协议激活及更新自动重启仍可能绕过；搜索结果也可能同时存在普通项与恢复项。报告实际改动范围，不称为安装缺陷的永久修复。图标资源路径可能随更新过期，但启动目标应保持稳定并动态发现当前包。

## 三个历史教训

1. **版本锁定错误**：把旧包版本或旧 hash 写成发现规则，会拒绝新的官方包；每次动态发现并验证来源。
2. **stdout 超时误判**：命令超时或输出未返回，不等于进程未启动或恢复失败；用 PID、收据和落盘日志核对，避免重复启动。
3. **短观察窗口不足**：启动 30 秒无新日志可能只是缓冲；先标注时间与缺口，再等可核对证据，不能把静默记作健康。

## 失败时交付

给出阶段、错误原文、当前身份、证据时间和保留的 generation 路径。
说明是否需要用户手动执行，以及必须先完成的条件。
只给一个当前入口，避免把多份 dated 恢复脚本当作并列选择。
离线 fixture 验证实现边界，不执行真实 Launch；本地 tests 通过也不升级连接或授权结论。
