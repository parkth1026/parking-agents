# 清理经验

规则表（`scripts/lib/rules.mjs`）记录已知的目录。本文写规则表放不下的东西：怎么判断没见过的目录、走工具的项怎么做、dust 量不到的占用、数字对不上的原因。

## 给没命中规则的目录定级

先看里面是什么，再按顺序问四个问题。第一个答「是」的就是分级。

```bash
dust -d 1 -n 15 -c -w 200 <目录>
dust -t -n 10 -c -w 200 <目录>
dust -F -n 10 -c -w 200 <目录>
```

| 顺序 | 问题 | 是的话 | 线索 |
| --- | --- | --- | --- |
| 1 | 是系统或应用本体吗 | 不动 | Windows、Program Files、ProgramData、AppData 下叫不出用途的目录；带 `.exe`、`.dll` 的目录 |
| 2 | 是用户产生的数据吗 | 需确认 | 文档、下载、聊天记录、导出的媒体、自己训练或下载的模型。看最近修改时间帮用户回忆 |
| 3 | 能原样重建吗 | 可再生 | 旁边有 lockfile 或构建配置：package-lock.json、pnpm-lock.yaml、Cargo.lock、requirements.txt、*.csproj。缓存目录（cache、caches、_cacache、store）也算 |
| 4 | 有工具自己的清理命令吗 | 走工具 | 包管理器、容器、IDE 多数有 `clean`、`prune`、`purge`。有就用它，不手删 |

四个都是「否」或拿不准：不动，报告里标「待识别」。用户说明了用途后，按 SKILL.md「沉淀经验」写回规则。

判断时用的数字要带口径：dust 给的是磁盘占用；估算「删了能腾多少」用它；「这个目录有多大」给用户看也用它。

## 走工具项的做法

### Docker 虚拟磁盘（Windows）

删镜像和容器不会让 vhdx 变小。顺序：

1. 在容器里清理：`docker system prune -a --volumes`。`-a` 会删掉没在运行的镜像，`--volumes` 会删匿名卷，先让用户确认。
2. `wsl --shutdown`。
3. 压缩 vhdx，三选一：
   - Docker Desktop → Troubleshoot → Clean / Purge data。
   - PowerShell（管理员，需 Hyper-V 模块）：`Optimize-VHD -Path "<vhdx>" -Mode Full`。
   - diskpart（管理员）：`select vdisk file="<vhdx>"`，`attach vdisk readonly`，`compact vdisk`，`detach vdisk`。

vhdx 的位置：`%LOCALAPPDATA%\Docker\wsl\` 下。

### WSL 发行版虚拟磁盘

1. 进发行版清理：`sudo apt clean`、`sudo apt autoremove`、`docker system prune`（有的话）。
2. `wsl --shutdown`。
3. 压缩：`Optimize-VHD` 或 diskpart，同上。新版 WSL 可以 `wsl --manage <发行版> --set-sparse true`，之后自动回收。

位置：`%LOCALAPPDATA%\wsl\{GUID}\ext4.vhdx`，或 `%LOCALAPPDATA%\Packages\...\LocalState\ext4.vhdx`（微软商店安装的发行版）。`wsl --list --verbose` 看发行版名。

### 回收站

```powershell
Clear-RecycleBin -DriveLetter <盘符> -Force
```

每块盘各清一次，盘符用该项所在的盘。清空后不可恢复。先让用户知道里面有没有要的东西。

### Perforce 工作区里的 UE 构建产物

删 `Intermediate`、`Saved`、`DerivedDataCache` 之前做两道检查。

1. 没有进程在用：UnrealEditor、ShaderCompileWorker、UnrealBuildTool、Zenserver。
2. 没被服务器跟踪。多数工作区用 `P4IGNORE` 排除这些目录，但误提交过的生成文件会留在里面，删了工作区就与服务器不一致。
   ```bash
   p4 set                                              # P4USER、P4IGNORE；P4CLIENT 默认是主机名，可能不是真实存在的 client
   p4 -ztag clients -u <P4USER>                        # 字段是小写的 client 与 Root，找 Root 等于工作区根的那个
   p4 -ztag -c <client> client -o                     # 确认 Root
   p4 -c <client> have "//.../Intermediate/..."       # 没有输出就是没跟踪；have 不接受 -s、-m，输出多就用 head 截
   ```
   清单里含被跟踪文件的目录整项剔除。2026-12-22 实测：`G:\P4_SH` 3 TiB 的工作区里只有 `neon\adt-scene-sample\Meet_MS1__2` 一个工程有 22 个误提交的生成文件。

## dust 量不到的占用

非管理员扫盘符根时，下面这些文件和目录读不到，报告的合计会小于「已用」。逐项查，结果并入清单。

| 项 | 查法 | 处理 | 代价 |
| --- | --- | --- | --- |
| pagefile.sys（虚拟内存） | `Get-CimInstance Win32_PageFileUsage` 看 `AllocatedBaseSize`（MB）与所在盘 | 系统属性 → 高级 → 性能设置 → 高级 → 虚拟内存。可改小或移到别的盘 | 太小会让大内存程序报内存不足。交用户决定 |
| hiberfil.sys（休眠） | `powercfg /a` 看休眠是否开启；文件是否存在 | `powercfg /h off` 删除；`powercfg /h /type reduced` 缩小到只够快速启动 | 关掉后没有休眠与快速启动 |
| 还原点 | 管理员：`vssadmin list shadowstorage` | `vssadmin resize shadowstorage /for=C: /on=C: /maxsize=10GB` | 上限变小会删掉旧的还原点 |
| WinSxS（组件存储） | 管理员：`Dism /Online /Cleanup-Image /AnalyzeComponentStore` | `Dism /Online /Cleanup-Image /StartComponentCleanup`。不加 `/ResetBase` | 加了 `/ResetBase` 就不能卸载已装的更新 |
| 传递优化、更新缓存、错误报告、缩略图 | 「磁盘清理」→ 清理系统文件 | 勾选对应项 | 无 |
| Linux 旧内核与依赖 | `apt autoremove --purge` 列出 | 执行 | 无 |
| Linux snap 旧版本 | `snap list --all` 里标 `disabled` 的 | `sudo snap remove <名> --revision=<版本>` | 无 |
| macOS 应用缓存 | `analyze.mjs ~/Library/Caches --depth 1` | 按子项删 | 应用下次启动重建 |

## 为什么删了却没腾出空间

实际腾出比估算少时，按顺序排查：

1. 用资源管理器删的东西进了回收站。清空回收站才腾出。
2. 硬链接。pnpm 的 node_modules 指向全局 store，删 node_modules 只删了链接，store 和其他 worktree 还引着的文件不会释放；两边都删才算。Windows 上 dust 不按 inode 去重，cargo 的 target 内部也有硬链接，估算天然偏高：2026-12-22 实测删 160 GiB 的 target 实腾 142 GiB，删 90 GiB 的 pnpm node_modules 实腾 26 GiB。
3. 文件被占用。Windows 上删不掉的文件会留在原地。关掉相关程序再删。
4. 虚拟磁盘。删了里面的东西，vhdx 不会自己变小，要压缩。
5. 还原点。开了系统保护的盘，删掉的块可能被还原点留着。
6. 稀疏文件或压缩。磁盘占用本来就小于文件长度，估算时用错了口径。
7. 别的进程在同时写。对比剩余空间前后多量几次。

## 规则表之外的补充

- `node_modules` 只有项目根下那一个是依赖：删了用 lockfile 重建。全局 npm 前缀、已安装程序、`resources` 下的是程序本体（规则表已单列）。home 下工具自己的目录（`.xxx`）里的 `node_modules` 多半也是工具自带的，删之前先看父目录是不是项目（有 `package.json`）。
- 多版本并存的 CLI 运行时目录（如 `%LOCALAPPDATA%\copilot\pkg\win32-x64\<版本>`、`%USERPROFILE%\.t3\tools\github-copilot-cli\<版本>`、`%USERPROFILE%\.vite-plus\<版本>`）：先查 `--version`、`current` 目录联接与活动进程，确认在用版本并保留，再删旧版本。
- Electron 应用的更新缓存在 `%LOCALAPPDATA%\<应用>-updater`，是 electron-updater 的默认位置。删了下次更新重新下载。
- 浏览器只删 `Cache`、`Code Cache`、`GPUCache`、`CacheStorage`。`User Data` 整个删会丢配置、登录与密码。
- VS Code 的 `User\workspaceStorage` 存着每个工作区的状态，含聊天记录与未保存的编辑。
- AI 编程工具的会话目录可能很大（本机实测：`.codex` 的 `sessions` 18 GiB）。它是用户数据，只删用户确定不要的。
- `C:\ProgramData\Package Cache` 与 `C:\Windows\Installer` 不能删。卸载、修复、更新要用。
- `Prefetch` 删了不省空间，只会拖慢启动。
