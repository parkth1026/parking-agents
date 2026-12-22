// rules.mjs — 内置清理经验（机器可读）。一条规则 = 一条经验：匹配条件、分级、删了会怎样、正确的清理方式。
// 通用经验加在这里并跑 run-tests.mjs；只对本机成立的写本机规则文件（见 local-rules.mjs）。
//
// 字段：
//   id       kebab-case，唯一
//   os       适用的平台（win32 | darwin | linux），省略 = 全部
//   what     它是什么（报告里显示）
//   tier     safe 可再生 | tool 走工具 | ask 需确认 | keep 不动
//   note     删了会怎样 / 为什么这样分级
//   clean    推荐的清理方式（文字，给 Agent 组命令用）；或 { win32, posix }；文字里的 {drive} 在报告里换成该项所在的盘符
//   match    匹配对象或其数组（任一命中即命中）：
//              name     目录或文件名（字符串不分大小写，或正则）
//              parent   父目录名
//              ancestor 任一祖先名
//              under    必须位于这些前缀之下（支持 %VAR% 与 ~）
//              sibling  父目录里必须有的条目（文件或目录）
//   probe    已知位置 { win32: [...], posix: [...] }，analyze 会单独量它们
//   relocate 迁移提示 { class: plain | config | app | reinstall, how }
//
// 没命中任何规则的路径，从最近的命中规则的祖先继承分级；所以放进「不动」目录里的东西默认也是「不动」。

import { toPosix } from "./paths.mjs";

export const TIERS = {
  safe: { label: "可再生", order: 3, summary: "缓存、构建产物、临时文件；删了只是下次重建或重新下载" },
  tool: { label: "走工具", order: 2, summary: "必须经工具自己的命令清，手删会损坏状态" },
  ask: { label: "需确认", order: 1, summary: "用户数据，删了不可恢复" },
  keep: { label: "不动", order: 0, summary: "系统与应用本体、删了会坏的东西" },
};
const TIER_IDS = Object.keys(TIERS);
const OS_IDS = ["win32", "darwin", "linux"];
const RELOCATE_CLASSES = ["plain", "config", "app", "reinstall"];
const MATCH_KEYS = ["name", "parent", "ancestor", "sibling", "under"];

const CONDA_ROOT = /(conda|anaconda|mini(conda|forge)|mamba(for)?ge|micromamba)\d*$/i;
const JETBRAINS_VERSION = /\d{4}\.\d/;
const WIN = ["win32"];
const POSIX = ["darwin", "linux"];

export const BUILTIN_RULES = [
  // ───── 容器与系统（Windows）─────
  {
    id: "win-windows", os: WIN, what: "系统目录", tier: "keep",
    note: "只清本表点名的子项，其余不手删。",
    match: { name: "Windows", under: "%SystemDrive%/" },
  },
  {
    id: "win-program-files", os: WIN, what: "已安装软件", tier: "keep",
    note: "要省空间走「设置 → 应用」卸载，或卸载后装到别的盘；不手删目录。",
    match: { name: ["Program Files", "Program Files (x86)"], under: "%SystemDrive%/" },
    relocate: { class: "reinstall", how: "卸载后重装时选别的盘" },
  },
  {
    id: "win-program-data", os: WIN, what: "程序共享数据", tier: "keep",
    note: "只清本表点名的子项，其余不手删。",
    match: { name: "ProgramData", under: "%SystemDrive%/" },
  },
  {
    id: "win-user-programs", os: WIN, what: "按用户安装的软件", tier: "keep",
    note: "VS Code、Python 等按用户安装的软件在这里。不手删目录。",
    match: { name: "Programs", under: "%LOCALAPPDATA%/" },
    relocate: { class: "reinstall", how: "卸载后重装时选别的盘" },
  },
  {
    id: "win-appdata", os: WIN, what: "应用数据", tier: "keep",
    note: "只清本表点名的子项，其余是各应用的数据与配置。",
    match: { name: "AppData" },
  },
  {
    id: "win-package-cache", os: WIN, what: "安装器缓存", tier: "keep",
    note: "Visual Studio、VC++ 运行库等安装器的缓存。卸载、修复、更新都要用，删了这些操作会失败。",
    match: { name: "Package Cache", under: "%ProgramData%/" },
  },
  {
    id: "win-installer", os: WIN, what: "MSI 数据库", tier: "keep",
    note: "删了软件无法卸载、修复、更新。",
    match: { name: "Installer", parent: "Windows" },
  },
  {
    id: "win-prefetch", os: WIN, what: "预读数据", tier: "keep",
    note: "删了不省空间，只会让程序首次启动变慢。",
    match: { name: "Prefetch", under: "%SystemRoot%/" },
  },
  {
    id: "win-system-volume-info", os: WIN, what: "还原点与索引", tier: "keep",
    note: "系统还原点在这里。要减占用用 `vssadmin resize shadowstorage`，不手删。",
    match: { name: "System Volume Information" },
  },
  {
    id: "win-winsxs", os: WIN, what: "组件存储", tier: "tool",
    note: "手删会坏系统。只走 `Dism /Online /Cleanup-Image /StartComponentCleanup`（管理员）；先跑 `/AnalyzeComponentStore` 看能省多少。",
    clean: "Dism /Online /Cleanup-Image /AnalyzeComponentStore，再 /StartComponentCleanup（管理员）",
    match: { name: "WinSxS", parent: "Windows" },
  },
  {
    id: "win-wu-download", os: WIN, what: "更新下载缓存", tier: "tool",
    note: "走「磁盘清理 → Windows 更新清理」，或停 wuauserv 服务后清空 Download。",
    clean: "磁盘清理（cleanmgr）→ Windows 更新清理",
    match: { name: "Download", parent: "SoftwareDistribution" },
    probe: { win32: ["%SystemRoot%\\SoftwareDistribution\\Download"] },
  },
  {
    id: "win-do-cache", os: WIN, what: "传递优化缓存", tier: "tool",
    note: "走「磁盘清理 → 传递优化文件」。",
    clean: "磁盘清理（cleanmgr）→ 传递优化文件",
    match: { name: "Cache", parent: "DeliveryOptimization" },
    probe: { win32: ["%SystemRoot%\\ServiceProfiles\\NetworkService\\AppData\\Local\\Microsoft\\Windows\\DeliveryOptimization\\Cache"] },
  },
  {
    id: "win-windows-old", os: WIN, what: "上一版 Windows", tier: "ask",
    note: "删了就不能回退系统。走「磁盘清理 → 以前的 Windows 安装」。",
    clean: "磁盘清理（cleanmgr）→ 以前的 Windows 安装",
    match: { name: "Windows.old", under: "%SystemDrive%/" },
    probe: { win32: ["%SystemDrive%\\Windows.old"] },
  },
  {
    id: "win-recycle-bin", os: WIN, what: "回收站", tier: "ask",
    note: "清空后不可恢复。",
    clean: "Clear-RecycleBin -DriveLetter {drive} -Force",
    match: { name: "$Recycle.Bin" },
  },
  {
    id: "win-memory-dmp", os: WIN, what: "蓝屏转储", tier: "ask",
    note: "排障用不着就删。",
    clean: "直接删文件（管理员）",
    match: { name: /^MEMORY\.DMP$/i, under: "%SystemRoot%/" },
    probe: { win32: ["%SystemRoot%\\MEMORY.DMP"] },
  },
  {
    id: "win-temp-user", os: WIN, what: "用户临时文件", tier: "safe",
    note: "正在使用的文件删不掉，会自动跳过。",
    clean: "清空目录内容（Remove-Item -Recurse -Force）",
    match: { name: "Temp", under: "%LOCALAPPDATA%/" },
    probe: { win32: ["%LOCALAPPDATA%\\Temp"] },
  },
  {
    id: "win-temp-system", os: WIN, what: "系统临时文件", tier: "safe",
    note: "需要管理员权限。",
    clean: "清空目录内容（管理员）",
    match: { name: "Temp", under: "%SystemRoot%/" },
    probe: { win32: ["%SystemRoot%\\Temp"] },
  },
  {
    id: "win-crashdumps", os: WIN, what: "崩溃转储", tier: "safe",
    note: "程序崩溃转储，排障用不着就删。",
    clean: "直接删目录",
    match: { name: "CrashDumps", under: "%LOCALAPPDATA%/" },
    probe: { win32: ["%LOCALAPPDATA%\\CrashDumps"] },
  },
  {
    id: "win-wer", os: WIN, what: "错误报告", tier: "safe",
    note: "Windows 错误报告队列。走「磁盘清理 → 错误报告」或直接删（管理员）。",
    clean: "磁盘清理（cleanmgr）→ 错误报告",
    match: { name: "WER", parent: "Microsoft", under: "%ProgramData%/" },
    probe: { win32: ["%ProgramData%\\Microsoft\\Windows\\WER"] },
  },
  {
    id: "win-cbs-logs", os: WIN, what: "系统维护日志", tier: "safe",
    note: "CBS 日志，排障用不着就删日志文件（管理员）。",
    clean: "删目录里的日志文件（管理员）",
    match: { name: "CBS", parent: "Logs", under: "%SystemRoot%/" },
    probe: { win32: ["%SystemRoot%\\Logs\\CBS"] },
  },
  {
    id: "win-thumbcache", os: WIN, what: "缩略图缓存", tier: "safe",
    note: "自动重建。走「磁盘清理 → 缩略图」。",
    clean: "磁盘清理（cleanmgr）→ 缩略图",
    match: { name: /^(thumbcache|iconcache)_.*\.db$/i, under: "%LOCALAPPDATA%/Microsoft/Windows/Explorer/" },
  },
  {
    id: "win-updater-cache", os: WIN, what: "应用更新包缓存", tier: "safe",
    note: "Electron 应用的更新包缓存（如 cursor-updater）。下次更新时重新下载。",
    clean: "直接删目录",
    match: { name: /-updater$/i, under: "%LOCALAPPDATA%/" },
  },

  // ───── 开发缓存与构建产物（跨平台）─────
  {
    id: "node-modules", what: "项目依赖", tier: "safe",
    note: "删后 `npm ci` / `pnpm install --frozen-lockfile` 重建，需要 lockfile。pnpm 项目的依赖是指向全局 store 的硬链接：dust 只在 macOS / Linux 按 inode 去重，Windows 上每个链接各算一次（2026-12-22 实测：10 MiB 文件 2 个链接报 20 MiB），估算偏高，以删后实测为准。",
    clean: "直接删目录",
    match: { name: "node_modules" },
  },
  {
    // 与 node-modules 同时直接命中时取更保守的分级：这些位置的 node_modules 是程序本体的一部分。
    // 2026-12-22 真机实测：%APPDATA%\npm\node_modules（全局 npm 包，3.9 GiB）曾被判成可再生
    id: "node-modules-app", what: "程序自带的 node_modules", tier: "keep",
    note: "全局 npm 前缀、已安装程序、应用 resources 里的 node_modules 是程序本体的一部分，删了全局命令或应用就坏。",
    match: [
      { name: "node_modules", parent: ["npm", "installation"] },
      { name: "node_modules", under: ["%LOCALAPPDATA%/Programs/", "%ProgramFiles%/", "%ProgramFiles(x86)%/"] },
      { name: "node_modules", ancestor: "resources" },
    ],
  },
  {
    id: "npm-cache", what: "npm 下载缓存", tier: "safe",
    note: "`npm cache clean --force`。改过 cache 目录的机器上，它可能被挪到别的盘的根目录（2026-12-22 实测：`G:\\npm-cache` 10.2 GiB）。",
    clean: "npm cache clean --force",
    match: [{ name: "npm-cache" }, { name: "_cacache", parent: ".npm" }],
    probe: { win32: ["%LOCALAPPDATA%\\npm-cache"], posix: ["~/.npm"] },
    relocate: { class: "config", how: "`npm config set cache <目录>`" },
  },
  {
    id: "npm-global", os: WIN, what: "全局安装的 npm 包", tier: "ask",
    note: "`npm ls -g` 看清单；用 `npm uninstall -g <包>` 删，不整目录删。",
    clean: "npm uninstall -g <包>",
    match: { name: "npm", under: "%APPDATA%/" },
  },
  {
    id: "pnpm-store", what: "pnpm 全局包仓", tier: "safe",
    note: "项目里的 node_modules 多是指向这里的硬链接，两边都删才真正省空间。`pnpm store prune` 只删没人引用的包。项目在别的盘上时，pnpm 会在那块盘的根目录另建 `.pnpm-store`（2026-12-22 实测：`G:\\.pnpm-store` 24.6 GiB）。不要搬到别的盘：硬链接不能跨卷，搬后原盘项目的 `pnpm install` 退化成完整复制。",
    clean: "pnpm store prune",
    match: [{ name: "store", parent: "pnpm" }, { name: ".pnpm-store" }],
    probe: { win32: ["%LOCALAPPDATA%\\pnpm\\store"], posix: ["~/.local/share/pnpm/store"] },
  },
  {
    id: "yarn-cache", what: "Yarn 下载缓存", tier: "safe",
    note: "`yarn cache clean`。",
    clean: "yarn cache clean",
    match: [{ name: "Cache", parent: "Yarn", under: "%LOCALAPPDATA%/" }, { name: "yarn", parent: ".cache" }, { name: "cache", parent: "berry", ancestor: ".yarn" }],
    probe: { win32: ["%LOCALAPPDATA%\\Yarn\\Cache"], posix: ["~/.cache/yarn", "~/.yarn/berry/cache"] },
  },
  {
    id: "cargo-target", what: "Rust 构建产物", tier: "safe",
    note: "`cargo clean` 或直接删，下次 build 重建。",
    clean: "直接删目录",
    match: { name: "target", sibling: "Cargo.toml" },
    relocate: { class: "config", how: "设 `CARGO_TARGET_DIR` 到别的盘" },
  },
  {
    id: "cargo-registry", what: "crate 下载缓存", tier: "safe",
    note: "下载的 crate 包与解压源码，删后重新下载。",
    clean: "直接删目录",
    match: { name: "registry", parent: ".cargo" },
    probe: { win32: ["%USERPROFILE%\\.cargo\\registry"], posix: ["~/.cargo/registry"] },
    relocate: { class: "config", how: "设 `CARGO_HOME` 到别的盘" },
  },
  {
    id: "pycache", what: "Python 字节码缓存", tier: "safe",
    note: "运行时自动重建。",
    clean: "直接删目录",
    match: { name: "__pycache__" },
  },
  {
    id: "py-tool-cache", what: "Python 检查工具缓存", tier: "safe",
    note: "pytest、mypy、ruff、tox 的缓存，下次运行重建。",
    clean: "直接删目录",
    match: { name: /^\.(pytest|mypy|ruff|tox)_cache$/ },
  },
  {
    id: "pip-cache", what: "pip 下载缓存", tier: "safe",
    note: "`pip cache purge`。",
    clean: "pip cache purge",
    match: [{ name: "cache", parent: "pip", under: "%LOCALAPPDATA%/" }, { name: "pip", parent: ".cache" }],
    probe: { win32: ["%LOCALAPPDATA%\\pip\\cache"], posix: ["~/.cache/pip"] },
    relocate: { class: "config", how: "设 `PIP_CACHE_DIR` 到别的盘" },
  },
  {
    id: "uv-cache", what: "uv 缓存", tier: "safe",
    note: "`uv cache clean`。",
    clean: "uv cache clean",
    match: [{ name: "cache", parent: "uv", under: "%LOCALAPPDATA%/" }, { name: "uv", parent: ".cache" }],
    probe: { win32: ["%LOCALAPPDATA%\\uv\\cache"], posix: ["~/.cache/uv"] },
    relocate: { class: "config", how: "设 `UV_CACHE_DIR` 到别的盘" },
  },
  {
    id: "python-venv", what: "Python 虚拟环境", tier: "ask",
    note: "能按 lock 文件重建，但手工装过的包会丢。路径写死在脚本里，不能直接搬。",
    clean: "确认能重建后整目录删",
    match: { name: [".venv", "venv", ".conda"] },
  },
  {
    id: "conda-pkgs", what: "conda 包缓存", tier: "tool",
    note: "`conda clean --all`。",
    clean: "conda clean --all",
    match: { name: "pkgs", parent: CONDA_ROOT },
    relocate: { class: "config", how: ".condarc 里设 `pkgs_dirs`" },
  },
  {
    id: "conda-envs", what: "conda 环境", tier: "ask",
    note: "能重建；路径写死，不能直接搬。用 `conda env remove -n <名>` 删。",
    clean: "conda env remove -n <名>",
    match: { name: "envs", parent: CONDA_ROOT },
  },
  {
    id: "nuget-packages", what: "NuGet 全局包缓存", tier: "tool",
    note: "`dotnet nuget locals all --clear`。",
    clean: "dotnet nuget locals all --clear",
    match: { name: "packages", parent: ".nuget" },
    relocate: { class: "config", how: "设 `NUGET_PACKAGES` 到别的盘" },
  },
  {
    id: "dotnet-obj", what: ".NET 构建产物", tier: "safe",
    note: "下次 dotnet build 重建。",
    clean: "直接删目录",
    match: { name: ["bin", "obj"], sibling: /\.csproj$/i },
  },
  // Unreal Engine 工程产物。2026-12-22 真机实测：3.1 TiB 的 Perforce 工作区里 Intermediate 369 GiB、Saved 374 GiB、DerivedDataCache 37 GiB。
  // 以 .uproject / .uplugin 为邻，避免命中别的引擎或工具的同名目录
  {
    id: "ue-intermediate", what: "UE 编译中间文件", tier: "safe",
    note: "工程与插件根下的 Intermediate（旁边有 .uproject / .uplugin）和引擎的 Engine\\Intermediate。主要是 Build\\Win64 下的编译中间件。删后打开工程重新编译，大工程数十分钟；源码引擎是整个引擎重编，数小时。没有硬链接，估算与实腾一致（2026-12-22 实测删 567 GiB 实腾 567 GiB）。",
    clean: "直接删目录",
    match: [{ name: "Intermediate", sibling: [/\.uproject$/i, /\.uplugin$/i] }, { name: "Intermediate", parent: "Engine" }],
  },
  {
    id: "ue-ddc", what: "UE 派生数据缓存", tier: "safe",
    note: "DerivedDataCache 及按引擎分的 DerivedDataCacheNeon51 这类目录，存着色器等派生数据。删后首次打开工程重算；旧引擎版本的可以单独删。",
    clean: "直接删目录",
    match: { name: /^DerivedDataCache/i },
  },
  {
    id: "ue-saved-cooked", what: "UE cook 产物", tier: "safe",
    note: "Saved\\Cooked 是 cook 的输出，重新 cook 可重建（每工程 30–60 分钟）。",
    clean: "直接删目录",
    match: { name: "Cooked", parent: "Saved" },
  },
  {
    id: "ue-saved-staged", what: "UE 打包好的构建", tier: "ask",
    note: "Saved\\StagedBuilds、Saved\\Packages 是历次打包的成品（exe、dll、pak 与 Manifest_*.txt），常有多个旧版本和同名 zip。保留最新版，其余由用户挑。",
    clean: "用户确认后删旧版本",
    match: { name: ["StagedBuilds", "Packages"], parent: "Saved" },
  },
  {
    id: "ue-saved-media", what: "UE 录屏与渲染视频", tier: "ask",
    note: "Saved\\VideoCaptures、Saved\\MovieRenders 是用户生成的视频，不可重建。要省空间就迁走。",
    clean: "用户确认后删或迁走",
    match: { name: ["VideoCaptures", "MovieRenders"], parent: "Saved" },
  },
  {
    id: "gradle-caches", what: "Gradle 缓存", tier: "safe",
    note: "依赖与构建缓存，删后重新下载。",
    clean: "直接删目录",
    match: { name: "caches", parent: ".gradle" },
    relocate: { class: "config", how: "设 `GRADLE_USER_HOME` 到别的盘" },
  },
  {
    id: "maven-repo", what: "Maven 本地仓库", tier: "ask",
    note: "多数能重新下载，但本地 install 的私有构件删了就没了。",
    clean: "确认无私有构件后整目录删",
    match: { name: "repository", parent: ".m2" },
    relocate: { class: "config", how: "settings.xml 里设 `<localRepository>`" },
  },
  {
    id: "go-build-cache", what: "Go 构建缓存", tier: "safe",
    note: "`go clean -cache`。",
    clean: "go clean -cache",
    match: [{ name: "go-build", under: "%LOCALAPPDATA%/" }, { name: "go-build", parent: ".cache" }],
    relocate: { class: "config", how: "设 `GOCACHE` 到别的盘" },
  },
  {
    id: "go-mod-cache", what: "Go 模块缓存", tier: "safe",
    note: "`go clean -modcache`。",
    clean: "go clean -modcache",
    match: { name: "mod", parent: "pkg", ancestor: "go" },
    relocate: { class: "config", how: "设 `GOMODCACHE`（或 `GOPATH`）到别的盘" },
  },
  {
    id: "playwright-browsers", what: "Playwright 浏览器", tier: "safe",
    note: "`npx playwright install` 重装。",
    clean: "直接删目录",
    match: { name: "ms-playwright" },
    relocate: { class: "config", how: "设 `PLAYWRIGHT_BROWSERS_PATH` 到别的盘" },
  },

  // ───── AI 模型与容器 ─────
  {
    id: "hf-cache", what: "HuggingFace 模型缓存", tier: "tool",
    note: "`huggingface-cli delete-cache` 交互式选删。",
    clean: "huggingface-cli delete-cache",
    match: { name: "huggingface", parent: ".cache" },
    relocate: { class: "config", how: "设 `HF_HOME` 到别的盘" },
  },
  {
    id: "torch-cache", what: "PyTorch 权重缓存", tier: "safe",
    note: "预训练权重，删后下次用时重新下载（可能数 GB）。",
    clean: "直接删目录",
    match: { name: "torch", parent: ".cache" },
    relocate: { class: "config", how: "设 `TORCH_HOME` 到别的盘" },
  },
  {
    id: "ollama-models", what: "Ollama 模型", tier: "ask",
    note: "`ollama rm <模型>` 删单个模型。",
    clean: "ollama rm <模型>",
    match: { name: "models", parent: ".ollama" },
    relocate: { class: "config", how: "设 `OLLAMA_MODELS` 到别的盘" },
  },
  {
    id: "codex-sessions", what: "Codex 会话记录", tier: "ask",
    note: "删了历史对话不可恢复，只删确定不要的。",
    clean: "用户确认后删",
    match: { name: ["sessions", "archived_sessions", "visualizations"], parent: ".codex" },
  },
  {
    id: "claude-projects", what: "Claude Code 会话记录", tier: "ask",
    note: "删了历史对话不可恢复，只删确定不要的。",
    clean: "用户确认后删",
    match: { name: "projects", parent: ".claude" },
  },
  {
    // 2026-12-22 真机实测：%LOCALAPPDATA%\copilot\pkg\win32-x64 下多版本解包并存（6 个版本 1.8 GiB）
    id: "copilot-cli-pkg", os: WIN, what: "Copilot CLI 解包版本", tier: "ask",
    note: "多版本并存；先跑 `copilot --version` 与进程检查确认在用版本并保留，其余旧版本可删。",
    clean: "确认非当前版本后删目录",
    match: { name: /^\d+\.\d+\.\d+/, ancestor: "pkg", under: "%LOCALAPPDATA%/copilot/" },
  },
  {
    id: "docker-desktop-disk", what: "Docker 虚拟磁盘", tier: "tool",
    note: "在容器里 `docker system prune -a --volumes`（先确认）后不会自动变小，还要压缩：先 `wsl --shutdown`，再用 Docker Desktop 的 Clean / Purge data 或 `Optimize-VHD`。",
    clean: "docker system prune，再压缩 vhdx（步骤见 cleanup-knowledge.md）",
    match: [{ name: /\.(vhdx|raw)$/i, under: "%LOCALAPPDATA%/Docker/" }, { name: "Docker.raw", ancestor: "com.docker.docker" }],
    relocate: { class: "app", how: "Docker Desktop → Settings → Resources → Advanced → Disk image location" },
  },
  {
    id: "wsl-vhdx", os: WIN, what: "WSL 发行版虚拟磁盘", tier: "tool",
    note: "先在发行版内清理，再 `wsl --shutdown` 后 `Optimize-VHD`，或新版 WSL 的 `wsl --manage <发行版> --set-sparse true`。",
    clean: "发行版内清理，再压缩 vhdx（步骤见 cleanup-knowledge.md）",
    match: { name: "ext4.vhdx" },
    relocate: { class: "app", how: "`wsl --manage <发行版> --move <路径>`（新版 WSL）或 export / import" },
  },

  // ───── 开发工具与应用数据 ─────
  {
    id: "jetbrains-cache", what: "JetBrains 索引与缓存", tier: "safe",
    note: "下次打开重建（索引要等一会）。",
    clean: "直接删目录",
    match: { name: ["caches", "index", "log", "tmp"], parent: JETBRAINS_VERSION, under: "%LOCALAPPDATA%/JetBrains/" },
    relocate: { class: "config", how: "Help → Edit Custom Properties 里改 `idea.system.path`" },
  },
  {
    id: "vscode-cache", what: "VS Code 缓存", tier: "safe",
    note: "自动重建。",
    clean: "直接删目录",
    match: { name: ["Cache", "CachedData", "CachedExtensionVSIXs", "Code Cache", "GPUCache", "logs"], under: "%APPDATA%/Code/" },
  },
  {
    id: "vscode-workspace-storage", os: WIN, what: "VS Code 工作区状态", tier: "ask",
    note: "每个工作区的状态，含聊天记录与未保存的编辑。删了这些会丢。",
    clean: "用户确认后删",
    match: { name: "workspaceStorage", parent: "User", ancestor: "Code", under: "%APPDATA%/" },
  },
  {
    id: "browser-cache", what: "浏览器网页缓存", tier: "safe",
    note: "自动重建。不要删整个 User Data：那是配置、登录与密码。",
    clean: "直接删目录",
    match: { name: ["Cache", "Code Cache", "GPUCache", "CacheStorage"], ancestor: "User Data" },
  },
  {
    id: "git-dir", what: "Git 版本历史", tier: "keep",
    note: "不删。仓库胖时用 `git gc`，`git count-objects -vH` 看成因。",
    match: { name: ".git" },
  },

  // ───── 用户数据 ─────
  {
    id: "downloads", what: "下载目录", tier: "ask",
    note: "用户数据。按大小和日期挑着删，或整目录迁到别的盘。",
    clean: "用户确认后删",
    match: { name: ["Downloads", "下载"], under: ["%USERPROFILE%/", "~/"] },
    relocate: { class: "app", how: "Windows：属性 → 位置；macOS：访达设置" },
  },
  {
    id: "downloads-heavy", what: "下载的安装包与压缩包", tier: "ask",
    note: "装完、解压完通常可删。",
    clean: "用户确认后删",
    match: { name: /\.(iso|msi|exe|dmg|pkg|deb|rpm|appimage|zip|7z|rar|tar|gz|tgz|img|vhdx?)$/i, ancestor: ["Downloads", "下载"] },
  },
  {
    id: "steamapps", what: "Steam 游戏库", tier: "ask",
    note: "在 Steam 里卸载，不手删。",
    clean: "Steam 里卸载游戏",
    match: { name: "steamapps" },
    relocate: { class: "app", how: "Steam → 设置 → 存储 → 添加库文件夹后移动" },
  },
  {
    id: "wechat-files", what: "微信聊天记录与文件", tier: "ask",
    note: "在微信「设置 → 存储空间」里清理。",
    clean: "微信 → 设置 → 存储空间",
    match: { name: ["WeChat Files", "xwechat_files"] },
    relocate: { class: "app", how: "微信 → 设置 → 文件管理 → 更改" },
  },

  // ───── Linux ─────
  {
    id: "posix-tmp", os: ["linux"], what: "系统临时目录", tier: "safe",
    note: "重启或由系统清理。",
    clean: "直接清空",
    match: { name: "tmp", under: ["/var/", "/tmp"] },
    probe: { posix: ["/tmp", "/var/tmp"] },
  },
  {
    id: "apt-archives", os: ["linux"], what: "apt 下载缓存", tier: "tool",
    note: "`sudo apt clean`。",
    clean: "sudo apt clean",
    match: { name: "archives", parent: "apt", under: "/var/cache/" },
    probe: { posix: ["/var/cache/apt/archives"] },
  },
  {
    id: "linux-journal", os: ["linux"], what: "systemd 日志", tier: "tool",
    note: "`sudo journalctl --vacuum-time=7d`。",
    clean: "sudo journalctl --vacuum-time=7d",
    match: { name: "journal", parent: "log", under: "/var/" },
    probe: { posix: ["/var/log/journal"] },
  },
  {
    id: "linux-docker", os: ["linux"], what: "Docker 数据", tier: "tool",
    note: "`docker system prune -a --volumes`（先确认）。",
    clean: "docker system prune -a --volumes",
    match: { name: "docker", under: "/var/lib/" },
    probe: { posix: ["/var/lib/docker"] },
  },
  {
    id: "dnf-cache", os: ["linux"], what: "dnf 缓存", tier: "tool",
    note: "`sudo dnf clean all`。",
    clean: "sudo dnf clean all",
    match: { name: "dnf", under: "/var/cache/" },
    probe: { posix: ["/var/cache/dnf"] },
  },
  {
    id: "pacman-pkg", os: ["linux"], what: "pacman 包缓存", tier: "tool",
    note: "`sudo pacman -Sc`。",
    clean: "sudo pacman -Sc",
    match: { name: "pkg", parent: "pacman", under: "/var/cache/" },
    probe: { posix: ["/var/cache/pacman/pkg"] },
  },
  {
    id: "xdg-cache", os: POSIX, what: "用户缓存目录", tier: "safe",
    note: "里面的东西都能重建，但模型类缓存重新下载很慢，先看子项。",
    clean: "按子项处理",
    match: { name: ".cache", under: "~/" },
  },

  // ───── macOS ─────
  {
    id: "mac-caches", os: ["darwin"], what: "应用缓存", tier: "safe",
    note: "各自会重建。",
    clean: "直接删目录",
    match: { name: "Caches", parent: "Library", under: "~/" },
    probe: { posix: ["~/Library/Caches"] },
  },
  {
    id: "mac-homebrew", os: ["darwin"], what: "Homebrew 下载缓存", tier: "tool",
    note: "`brew cleanup -s`。",
    clean: "brew cleanup -s",
    match: { name: "Homebrew", parent: "Caches", ancestor: "Library", under: "~/" },
    probe: { posix: ["~/Library/Caches/Homebrew"] },
  },
  {
    id: "mac-derived-data", os: ["darwin"], what: "Xcode 构建产物", tier: "safe",
    note: "下次编译重建。",
    clean: "直接删目录",
    match: { name: "DerivedData", parent: "Xcode" },
    probe: { posix: ["~/Library/Developer/Xcode/DerivedData"] },
  },
  {
    id: "mac-device-support", os: ["darwin"], what: "iOS 调试符号", tier: "ask",
    note: "旧 iOS 版本的符号，连新设备会重新生成。",
    clean: "用户确认后删",
    match: { name: "iOS DeviceSupport", parent: "Xcode" },
  },
  {
    id: "mac-logs", os: ["darwin"], what: "应用日志", tier: "safe",
    note: "~/Library/Logs 下的日志，排障用不着就删。",
    clean: "直接删日志文件",
    match: { name: "Logs", parent: "Library", under: "~/" },
    probe: { posix: ["~/Library/Logs"] },
  },
  {
    id: "mac-trash", os: ["darwin"], what: "废纸篓", tier: "ask",
    note: "清空后不可恢复。",
    clean: "清倒废纸篓",
    match: { name: ".Trash", under: "~/" },
    probe: { posix: ["~/.Trash"] },
  },
];

/** 校验规则表，返回错误信息数组（空数组 = 合法） */
export function validateRules(rules) {
  const errors = [];
  const ids = new Set();
  const str = (v) => typeof v === "string" && v.trim().length > 0;
  // 空字符串会匹配一切（盘根的名字就是空串），所以字符串必须非空
  const matcher = (v) => (typeof v === "string" && v.trim().length > 0) || v instanceof RegExp;
  for (const r of rules ?? []) {
    const at = `规则 ${r?.id ?? "<无 id>"}`;
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(r?.id ?? "")) errors.push(`${at}：id 必须是 kebab-case`);
    else if (ids.has(r.id)) errors.push(`${at}：id 重复`);
    else ids.add(r.id);
    if (!TIER_IDS.includes(r?.tier)) errors.push(`${at}：tier 必须是 ${TIER_IDS.join(" / ")}`);
    if (!str(r?.what)) errors.push(`${at}：缺 what`);
    if (!str(r?.note)) errors.push(`${at}：缺 note`);
    if (r?.os && !(Array.isArray(r.os) && r.os.length && r.os.every((o) => OS_IDS.includes(o)))) errors.push(`${at}：os 必须是 ${OS_IDS.join(" / ")} 的数组`);
    if (r?.clean !== undefined && !(str(r.clean) || (r.clean && typeof r.clean === "object" && ["win32", "posix"].some((k) => str(r.clean[k]))))) errors.push(`${at}：clean 必须是字符串或 { win32, posix }`);
    if (Array.isArray(r?.match) && !r.match.length) errors.push(`${at}：match 不能是空数组`);
    if (r?.match !== undefined) {
      for (const m of [].concat(r.match)) {
        // 空对象或不是对象的 match 会匹配一切，还会盖掉从祖先继承的「不动」，必须拒
        if (!m || typeof m !== "object" || Array.isArray(m) || !Object.keys(m).length) {
          errors.push(`${at}：match 的每一项必须是非空对象`);
          continue;
        }
        const unknown = Object.keys(m).filter((k) => !MATCH_KEYS.includes(k));
        if (unknown.length) errors.push(`${at}：match 有不认识的字段 ${unknown.join("、")}（可用：${MATCH_KEYS.join(" / ")}）`);
        for (const k of MATCH_KEYS) {
          if (m[k] === undefined) continue;
          const list = [].concat(m[k]);
          // 空数组等于没写约束；空字符串会匹配一切（盘根的名字就是空串），同样要拒
          if (!list.length) errors.push(`${at}：match.${k} 不能是空数组`);
          else if (k === "under" ? !list.every((u) => typeof u === "string" && u.trim().length > 0) : !list.every(matcher)) errors.push(`${at}：match.${k} 必须是${k === "under" ? "非空字符串" : "非空字符串、正则"}或其数组`);
        }
      }
    }
    if (r?.probe !== undefined) {
      for (const k of Object.keys(r.probe)) {
        if (!["win32", "posix"].includes(k) || !Array.isArray(r.probe[k]) || !r.probe[k].every((p) => typeof p === "string")) errors.push(`${at}：probe 只能是 { win32: [...] | posix: [...] }`);
      }
    }
    if (r?.relocate !== undefined && !(r.relocate && RELOCATE_CLASSES.includes(r.relocate.class) && str(r.relocate.how))) errors.push(`${at}：relocate 必须是 { class: ${RELOCATE_CLASSES.join(" / ")}, how }`);
  }
  return errors;
}

/** 当前平台适用的规则 */
export function rulesForPlatform(rules, platform = process.platform) {
  return rules.filter((r) => !r.os || r.os.includes(platform));
}

/** 当前平台上要单独去量的已知位置（已展开占位符、去重） */
export function probeLocations(rules, platform = process.platform) {
  const key = platform === "win32" ? "win32" : "posix";
  const out = [];
  for (const r of rulesForPlatform(rules, platform)) {
    for (const p of r.probe?.[key] ?? []) {
      const e = p.replace(/\\/g, "/");
      if (!out.some((x) => x.path === e)) out.push({ path: e, rule: r });
    }
  }
  return out;
}

/** 规则的清理方式文字。`{drive}` 换成各项所在的盘符（回收站按盘清），跨多块盘时每块盘各写一条 */
export function cleanText(rule, paths = [], platform = process.platform) {
  const text = typeof rule?.clean === "string" ? rule.clean : rule?.clean?.[platform === "win32" ? "win32" : "posix"];
  if (!text?.includes("{drive}")) return text ?? null;
  const drives = [...new Set(paths.map((p) => (/^[A-Za-z]/.exec(toPosix(String(p)))?.[0] ?? "").toUpperCase()).filter(Boolean))];
  return drives.length ? drives.map((d) => text.replaceAll("{drive}", d)).join("；") : text;
}
