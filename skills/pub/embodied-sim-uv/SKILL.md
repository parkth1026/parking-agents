---
name: embodied-sim-uv
description: Windows 11 + NVIDIA GPU 本机使用 uv 安装、维护、启动和排障具身智能主流仿真环境（NVIDIA Isaac Sim、NVIDIA Isaac Lab、MuJoCo/MJX/Warp、Genesis）的标准方法论。当用户要安装、升级、重建、启动或排查上述具身智能仿真环境，或需要查询本机 E:\Simulators 环境台账与 uv 镜像加速策略时使用。
---

# 具身智能仿真环境 `uv` 标准方法论（Windows 11 + NVIDIA GPU）

本技能固化了在 Windows 11（无系统代理、C 盘空间受限、NVIDIA RTX GPU）上使用 `uv` 安装与维护 4 套主流具身智能仿真环境的已验证标准流程。

## 1. 核心架构原则

1. **一框一环境（强隔离）**：`isaacsim`、`isaaclab`、`mujoco`、`genesis` 各自独占独立虚拟环境，禁止混装。
2. **全量落盘非系统盘（本机为 E 盘）**：所有虚拟环境、源码、缓存、Python 运行时统一放在 `E:\Simulators\`，禁止写入 C 盘：
   - 根目录：`E:\Simulators\`
   - 虚拟环境：`E:\Simulators\envs\{isaacsim,isaaclab,mujoco,genesis}`
   - 源码仓库：`E:\Simulators\IsaacLab`
   - 共享缓存：`E:\Simulators\cache\uv`（通过 `UV_CACHE_DIR` 共享，多个环境复用同一个 1.8 GB `torch` wheel）
   - Omniverse 缓存/数据：`E:\Simulators\cache\omni`
3. **统一基准运行时**：全部使用 **Python 3.12**（`IsaacLab` 2026 主线要求 `>=3.12,<3.13`）与 **PyTorch `2.11.0+cu130`**（驱动支持 CUDA 13.0+，统一版本可实现跨环境零重复下载）。
4. **国内网络三源协同 + `--no-config` 纪律**：
   - 常规 PyPI 包：`https://pypi.tuna.tsinghua.edu.cn/simple`（与官方哈希一致）
   - PyTorch CUDA 包：`https://mirrors.nju.edu.cn/pytorch/whl/cu130`（显式锁定 `+cu130`，防止误装 109 MB CPU 版）
   - NVIDIA 私有包：`https://pypi.nvidia.com`（`isaacsim-*`、`ovstorage`、`ovstage`）
   - 关键防坑：在含 `pyproject.toml` 的目录（如 `IsaacLab`）执行 `uv pip install` 时**必须传 `--no-config`**，否则 `uv` 会读取项目 `pyproject.toml` 中的 `pypi.org/simple` 与 `unsafe-best-match` 导致解析超时。
5. **并发锁防踩坑**：不要多个 `uv` 进程同时首次下载同一个 1.8 GB `torch` wheel（会触发 300s 缓存锁超时）。应先让一个环境把 `torch==2.11.0+cu130` 写入 `UV_CACHE_DIR`，再启动其余环境秒级复用。

---

## 2. 标准环境变量（每次安装前设置）

```powershell
$env:UV_CACHE_DIR = "E:\Simulators\cache\uv"
$env:UV_LINK_MODE = "copy"
$env:UV_DEFAULT_INDEX = "https://pypi.tuna.tsinghua.edu.cn/simple"
$env:UV_HTTP_TIMEOUT = "600"
```

---

## 3. 四大仿真环境标准安装命令

### 3.1 MuJoCo + MJX + MuJoCo Warp
```powershell
uv venv E:\Simulators\envs\mujoco --python 3.12 --clear
uv pip install --python E:\Simulators\envs\mujoco\Scripts\python.exe `
  mujoco "mujoco-mjx[warp]" mujoco-warp gymnasium torch==2.11.0+cu130 `
  --extra-index-url https://mirrors.nju.edu.cn/pytorch/whl/cu130 `
  --index-strategy unsafe-best-match
```
- **已知 Windows 限制**：`playground>=1.1` 依赖的 `reaf==2.0.0` 当前无 Windows 预编译 wheel，MSVC 源码编译易失败；如需运行 `MuJoCo Playground` 完整训练流，建议改用 Linux 节点或 WSL2。
- **启动图形查看器**：双击 `E:\Simulators\launch_mujoco.bat`，或运行：
  ```powershell
  E:\Simulators\envs\mujoco\Scripts\python.exe -m mujoco.viewer
  ```

### 3.2 Genesis（多物理场 GPU 仿真）
```powershell
uv venv E:\Simulators\envs\genesis --python 3.12 --clear
uv pip install --python E:\Simulators\envs\genesis\Scripts\python.exe `
  torch==2.11.0+cu130 torchvision==0.26.0+cu130 `
  --extra-index-url https://mirrors.nju.edu.cn/pytorch/whl/cu130 `
  --index-strategy unsafe-best-match
uv pip install --python E:\Simulators\envs\genesis\Scripts\python.exe genesis-world
```

### 3.3 NVIDIA Isaac Lab（原生 `uv.lock` + Newton / Warp 后端）
```powershell
git clone --depth 1 https://github.com/isaac-sim/IsaacLab.git E:\Simulators\IsaacLab
Set-Location E:\Simulators\IsaacLab

# 1. 从官方 uv.lock 离线导出冻结依赖（零修改仓库文件，避免触发可选 GitHub 仓库克隆）
uv export --frozen --no-hashes --no-dev --output-file E:\Simulators\cache\isaaclab-req.txt

# 2. 创建环境并用 --no-config 绕过 pyproject.toml 内的海外 pypi.org 索引
uv venv E:\Simulators\envs\isaaclab --python 3.12 --clear
uv pip install --no-config --python E:\Simulators\envs\isaaclab\Scripts\python.exe `
  -r E:\Simulators\cache\isaaclab-req.txt --no-deps `
  --default-index https://pypi.tuna.tsinghua.edu.cn/simple `
  --extra-index-url https://mirrors.nju.edu.cn/pytorch/whl/cu130 `
  --extra-index-url https://pypi.nvidia.com `
  --index-strategy unsafe-best-match --prerelease allow
```

### 3.4 NVIDIA Isaac Sim（完整光追与扩展包）
```powershell
uv venv E:\Simulators\envs\isaacsim --python 3.12 --clear
uv pip install --python E:\Simulators\envs\isaacsim\Scripts\python.exe `
  torch==2.11.0+cu130 torchvision==0.26.0+cu130 `
  --extra-index-url https://mirrors.nju.edu.cn/pytorch/whl/cu130 `
  --index-strategy unsafe-best-match

# 推荐先装 isaacsim[all]（跳过 5.1 GiB 离线扩展预缓存包，快速交付可用；首次启动按需拉取扩展）
uv pip install --python E:\Simulators\envs\isaacsim\Scripts\python.exe `
  "isaacsim[all]" `
  --extra-index-url https://pypi.nvidia.com `
  --index-strategy unsafe-best-match

# 若需全离线运行，再额外补装 extscache（含 5.1 GiB 单包，建议设 UV_CONCURRENT_DOWNLOADS=2）
# $env:UV_CONCURRENT_DOWNLOADS = "2"
# uv pip install --python E:\Simulators\envs\isaacsim\Scripts\python.exe "isaacsim[extscache]" --extra-index-url https://pypi.nvidia.com --index-strategy unsafe-best-match
```
- **启动图形界面**（自动接受 EULA 并将 Omniverse 缓存重定向至 E 盘）：双击 `E:\Simulators\launch_isaacsim.bat`，或运行：
  ```powershell
  $env:OMNI_KIT_ACCEPT_EULA = "YES"
  $env:OMNI_USER_DATA_DIR = "E:\Simulators\cache\omni\data"
  $env:OMNI_CACHE_DIR = "E:\Simulators\cache\omni\cache"
  E:\Simulators\envs\isaacsim\Scripts\isaacsim.exe
  ```

---

## 4. 一键验活检查清单

执行以下命令确认导入与 CUDA GPU 可用：
```powershell
$env:OMNI_KIT_ACCEPT_EULA = "YES"
E:\Simulators\envs\mujoco\Scripts\python.exe -c "import mujoco, mujoco.mjx, mujoco_warp, torch; print('mujoco', mujoco.__version__, 'cuda:', torch.cuda.is_available())"
E:\Simulators\envs\genesis\Scripts\python.exe -c "import genesis as gs, torch; print('genesis', gs.__version__, 'cuda:', torch.cuda.is_available())"
E:\Simulators\envs\isaaclab\Scripts\python.exe -c "import isaaclab, newton, warp, torch; print('isaaclab/newton', newton.__version__, 'cuda:', torch.cuda.is_available())"
E:\Simulators\envs\isaacsim\Scripts\python.exe -c "import isaacsim, torch; print('isaacsim OK, cuda:', torch.cuda.is_available())"
```
