# 迁移经验

## 候选判据

一个目录适合搬，要同时满足：

| 判据 | 怎么看 | 不满足时 |
| --- | --- | --- |
| 够大 | `measure.mjs` 的文件长度合计达到用户关心的量级 | 不值得搬 |
| 够冷 | `measure.mjs --cold 90` 的旧字节占比高 | 正在用的项目留在原盘，搬了会变慢或出错 |
| 能归入一种搬法 | 下表五种之一 | 归不了类的不搬 |
| 目标盘放得下 | 剩余 ≥ 搬运量 × 1.2 | 换目标盘 |

文件数决定搬运耗时。上百万个小文件搬起来很慢，分几次搬。

## 五种搬法

| 搬法 | 适用 | 做法 | 例子 |
| --- | --- | --- | --- |
| `plain` | 纯数据，没有程序记着它的路径 | 直接移过去。有快捷方式或配置指向原路径时，在原位置建目录联接 | 数据集、素材、录像、虚拟机镜像、归档 |
| `config` | 工具的缓存或数据目录，位置由环境变量或配置决定 | 改环境变量指向新位置，再移过去 | 下表 |
| `app` | 应用自带「改位置」的设置 | 用应用的设置搬，不手搬 | Docker Desktop、Steam、微信、OneDrive、用户的「下载」「文档」文件夹 |
| `reinstall` | 已安装的软件 | 卸载后装到别的盘。不用目录联接糊弄 | Program Files、`%LOCALAPPDATA%\Programs` 下的软件 |
| `no` | 搬了会坏或不该搬 | 不搬 | Windows、pagefile 以外的系统目录、MSIX 应用、路径写死的环境 |

### 位置由环境变量决定的目录

| 目录 | 环境变量 | 备注 |
| --- | --- | --- |
| npm 缓存 | `npm config set cache <目录>` | 不用环境变量 |
| pip 缓存 | `PIP_CACHE_DIR` | |
| uv 缓存 | `UV_CACHE_DIR` | |
| Cargo 下载缓存 | `CARGO_HOME` | 会连 rustup 的工具链一起搬，要一起移 |
| Cargo 构建产物 | `CARGO_TARGET_DIR` | 按项目设更合适 |
| Go 模块缓存 | `GOMODCACHE` / `GOPATH` | 直接改环境变量，不用目录联接：Go 1.20+ 的 `filepath.EvalSymlinks` 会把联接解析为物理盘路径，导致 `gopls`、Delve 与路径前缀校验出现偏差；`pkg\mod` 文件带只读属性，删旧目录前需清只读位（`clean.mjs` 自动处理） |
| Go 构建缓存 | `GOCACHE` | |
| NuGet 包 | `NUGET_PACKAGES` | |
| Gradle | `GRADLE_USER_HOME` | |
| Maven | `settings.xml` 的 `<localRepository>` | |
| conda 包缓存 | `.condarc` 的 `pkgs_dirs` | |
| HuggingFace | `HF_HOME` | |
| PyTorch 权重 | `TORCH_HOME` | |
| Ollama 模型 | `OLLAMA_MODELS` | |
| Playwright 浏览器 | `PLAYWRIGHT_BROWSERS_PATH` | |

改用户级环境变量：Windows「系统属性 → 环境变量」，或 `setx <名> <值>`。改完要重开终端与应用。

### 应用自带的搬迁入口

| 应用 | 入口 |
| --- | --- |
| Docker Desktop | Settings → Resources → Advanced → Disk image location |
| WSL 发行版 | `wsl --manage <发行版> --move <路径>`（新版 WSL）；旧版 `wsl --export` 后 `wsl --import` 到新位置再注销旧的 |
| Steam | 设置 → 存储 → 添加库文件夹 → 选中游戏移动 |
| 微信 | 设置 → 文件管理 → 更改 |
| OneDrive | 设置 → 账户 → 取消链接此电脑 → 重新登录时选新位置 |
| 下载、文档等用户文件夹 | 文件夹属性 → 位置 → 移动 |
| JetBrains IDE | Help → Edit Custom Properties，改 `idea.system.path` |

## 搬运与校验

### Windows：robocopy

```bat
robocopy "<源>" "<目标>" /E /COPY:DAT /DCOPY:DAT /XJ /R:1 /W:1 /MT:16 /NP /NFL /NDL /LOG:"<日志文件>"
```

- `/XJ`：不跟随目录联接。不加会把联接指向的内容复制一遍，遇到循环会出事。
- `/COPY:DAT /DCOPY:DAT`：复制数据、属性、时间戳。不复制权限，用户数据不需要。
- 退出码小于 8 都算成功。8 及以上看日志。

### macOS、Linux：rsync

```bash
rsync -a --info=progress2 "<源>/" "<目标>/"
```

`-a` 保留权限与时间戳。路径末尾的斜杠表示复制目录内容。

### 校验

```bash
node <本技能目录>/scripts/measure.mjs <源> <目标>
```

文件长度合计与文件数两项都要相等。磁盘占用可以不同：两个盘的簇大小不一样。不相等就不切换，先查漏了什么。Windows 跨盘校验时，如果文件数相等且 robocopy 报告 `0 Mismatch / 0 FAILED`，但 `measure.mjs` 的文件长度合计仍有小幅偏差（通常小于 1%），这是 `dust -s` 在 Windows 上计入 NTFS 目录分配差异所致；用脚本按 `lstat.size` 求和确认逐字节相等即可切换。

### 切换

1. 源改名为 `<名>.old`。
2. 需要原路径继续有效时，建目录联接：
   - Windows（不用管理员）：`cmd /c mklink /J "<原路径>" "<新位置>"`。
   - macOS、Linux：`ln -s "<新位置>" "<原路径>"`。
   - 或：按上表改环境变量、应用设置。
3. 打开相关应用，或跑一次构建。
4. 用户确认无误后删 `.old`：`node <本技能目录>/scripts/clean.mjs <路径>.old`，预览无误加 `--yes`。

### 回退

删 `.old` 之前都能回退：删掉目录联接或把环境变量改回去，再把 `.old` 改回原名。

## 已经用目录联接搬走的目录

`analyze.mjs` 报告的第四节列出扫描根的直接子项里的目录联接与符号链接。看到它们时：

- 它们指向的数据不在当前盘，算目标盘的占用。给清理建议时说明空间腾在哪块盘。
- 用户已经在用目录联接做迁移，新方案沿用同一做法，不必再解释。

## 不能搬或搬了会坏

- Windows 目录、Program Files 下的软件。要搬就重装到别的盘。
- MSIX（微软商店）应用。系统管着路径。
- Python 虚拟环境与 conda 环境。路径写死在脚本里，搬了启动不了。在新位置重建。
- 目录联接的目标不能是 exFAT、可移动盘或网络位置。
- 目标盘是可移动设备时，拔掉后原路径全部失效。
- Windows 上的 `.codex`（`CODEX_HOME`）：不要整目录迁移，也不要把 `.codex` 根目录做成目录联接。Codex 桌面端（MSIX）对 `.tmp\bundled-marketplaces\openai-bundled` 做保留市场路径强校验，`config.toml` 硬编码了 `C:\Users\<用户>\.codex` 路径，多账号宿主（如 Orca）也会在进程级覆写 `CODEX_HOME` 并反指原 `.codex` 子目录，整目录迁走会导致内置 Browser 与工具不可用或脑裂。安全做法是保留 `.codex` 实体目录在系统盘，只把重数据子目录（如 `visualizations`、`sessions`、`archived_sessions`）迁到目标盘后在原位建子目录联接，先以单子目录试点并保留 `.old` 验收后再删。
