# `ssh-easy-link` 与 `rdm-cli` 协同接口规范

本文档定义 `ssh-easy-link`（或其他上层运维技能）如何调用 `rdm-cli` 技能完成「从本地 RDM 台账发现目标 → 判定真实协议状态 → 快速打通或转正原生免密 SSH」，同时列出首次搭建本地加密库的标准步骤。

## 一、上层技能调用契约（`resolve --probe --json`）

当用户只说出 RDM 里的机器备注名、分组或部分 IP（例如「帮我把 jenkins 40 打通 SSH」「连上成都那台 datatool2 机器」）时，先调用：

```sh
node "$HOME/.agents/skills/rdm-cli/scripts/rdm-bridge.mjs" resolve --query "<机器名或IP或ID>" --probe --json
```

### 返回 JSON 结构（`SchemaVersion: 1`，不含任何明文密码）

```json
{
  "SchemaVersion": 1,
  "ok": true,
  "sync": {
    "ok": true,
    "skipped": true,
    "reason": "up_to_date"
  },
  "target": {
    "id": "99e154ea-f795-4c24-af2c-0e781d2cbba2",
    "name": "10.66.12.40 jenkins server",
    "group": "AntAgent",
    "entryType": "RDPConfigured",
    "host": "10.66.12.40",
    "port": null,
    "username": "admin",
    "secretReady": true,
    "passwordRef": "devo://local/de700000-0000-4000-8000-00000000de70/vault/default/entry/99e154ea-f795-4c24-af2c-0e781d2cbba2/field/password"
  },
  "localSshAliases": [],
  "probes": {
    "ssh22": {
      "open": false,
      "banner": null
    },
    "rdp3389": {
      "open": true,
      "protocol": "rdp-x224"
    }
  },
  "recommendedRoute": "windows-ssh-link-bootstrap"
}
```

### `ssh-easy-link` 分流决策表

1. **`recommendedRoute === "native-ssh"`**（`probes.ssh22.open === true` 且 `localSshAliases` 非空）
   - 说明该机器已配置在本机 `~/.ssh/config` 且远端 `sshd` 在线。
   - 直接运行 `ssh -o BatchMode=yes <alias> "whoami && hostname"`，或在 Windows 发起端运行 `& "$HOME\.agents\skills\ssh-easy-link\dist\ssh-easy-link.exe" connect test --alias <alias> --json` 验证即可，无需重复引导。
2. **`recommendedRoute === "devo-ssh-exec"`**（`probes.ssh22.open === true`，`localSshAliases` 为空，但 `secretReady === true`）
   - 说明目标机**已经安装并运行 `sshd`**，只是本机尚未写入公钥与别名（RDM 里常被旧习惯存成了 `RDPConfigured`）。
   - **临时执行命令**：直接调 `node "$HOME/.agents/skills/rdm-cli/scripts/rdm-bridge.mjs" ssh-exec --query "<id>" --accept-host-key "<指纹>" --cmd "<命令>" --json`，全程纯命令行、零画面。
   - **永久转正为公钥免密 SSH**：跳过 `ssh-easy-link` 被连接端开启 `sshd` 的步骤，严格按 `SchemaVersion=2` 两段式契约执行：
     1. 代理先在 Windows 发起端运行不带 `--apply` 的计划命令，检查退出码为 `2`、读取**全部** `State="PLAN"` 行并核对 `Meta.needsAdmin`：
        ```powershell
        & "$HOME\.agents\skills\ssh-easy-link\dist\ssh-easy-link.exe" connect link --host <target.host> --user <target.username> --alias <alias> --json
        ```
     2. 获得用户授权后，交由**用户在自己的交互终端**运行以下命令向原生 OpenSSH 输入一次密码（代理绝不代输密码）：
        ```powershell
        & "$HOME\.agents\skills\ssh-easy-link\dist\ssh-easy-link.exe" connect link --host <target.host> --user <target.username> --alias <alias> --apply --json
        ```
3. **`recommendedRoute === "windows-ssh-link-bootstrap"`**（`probes.ssh22.open === false` 且 `probes.rdp3389.open === true`；枚举名保持 `windows-ssh-link-bootstrap` 与 `ssh-easy-link` 兼容）
   - 说明目标机**尚未安装或未启动 `sshd` 服务**，仅 3389 远程桌面在线。
   - 直接复用 `resolve` 查出的精确 `target.host` 与 `target.username`，启动 `ssh-easy-link` 标准引导：
     - 手动最简：用户在 Windows 本机运行 `& "$HOME\.agents\skills\ssh-easy-link\dist\ssh-easy-link.exe"` 打开本地网页向导并填入 `target.host` / `target.username` → 在桌面版 RDM 双击打开该机器（`AgentVault` 已记住口令、免密秒开），在远端管理员终端粘贴引导命令开启 `sshd` → 本机输入一次密码自动完成公钥部署、权限收紧与 `known_hosts`/`config` 固化。

---

## 二、首次将本地默认 RDM 库升级为人机共用加密库的标准步骤

当 `rdm-bridge.mjs doctor` 显示仅有 `Connections.db`（`SecurityProviderName=Default`，`devo` 无法解密密码）而尚无 `AgentVault.db` / `AgentDevo.db` 时，按以下无损流程一次性初始化：

1. **校验版本对齐**：
   - `devo --version`（`2026.3+` 使用 SQLite `DatabaseVersion 156`）要求桌面版 RDM 同样为 **`2026.3+`**（旧版 `2026.2` 为 `155`，无法打开 `156` 新库）。若版本偏低，先关闭 RDM 并通过 `winget upgrade --id Devolutions.RemoteDesktopManager --exact` 升级。
2. **冷备原库与配置**：
   - 备份 `%LOCALAPPDATA%\Devolutions\RemoteDesktopManager\` 下的 `Connections.db`、`RemoteDesktopManager.cfg`、`RemoteDesktopManager.enc`、`RemoteDesktopManager.ext`。
3. **生成高熵口令文件并创建 `AgentVault.db`**：
   - 在 RDM 配置根目录生成 24+ 字节随机口令写入 `AgentVault.db.passphrase`（UTF-8 无换行，绝不打印到终端），用 `icacls` 收紧权限为仅当前 Windows 用户完全控制（`/inheritance:r /grant:r "%USERDOMAIN%\%USERNAME%:(F)"`）。
   - 执行：
     ```powershell
     devo login --name local-rdm --local "$env:LOCALAPPDATA\Devolutions\RemoteDesktopManager" --replace
     devo workspace create "AgentVault" --passphrase-file "$env:LOCALAPPDATA\Devolutions\RemoteDesktopManager\AgentVault.db.passphrase" --no-set-current --yes
     ```
4. **桌面版 RDM 挂载并记住口令**：
   - 在桌面版 RDM 顶部 `File -> Workspaces` 新增 `SQLite` 工作区指向 `AgentVault.db`，粘贴口令并勾选 **Save / Remember passphrase**（此后打开 RDM 零弹窗）。
   - 从原本地工作区 `File -> Export`（勾选 **Include credentials**）导出 `.rdm`，切到 `AgentVault` 导入后立即彻底删除临时 `.rdm` 文件。
5. **生成 `devo` 专用只读镜像 `AgentDevo.db`**：
   - 运行 `node "$HOME/.agents/skills/rdm-cli/scripts/rdm-bridge.mjs" sync --switch-workspace --force --json`。
   - 此后用户在桌面版 RDM 操作 `AgentVault`，代理通过 `rdm-bridge.mjs` 自动增量同步并读取 `AgentDevo`。

---

## 三、Devolutions CLI (`2026.3`) 已验证底层踩坑速查

- **`--local` 传文件路径崩溃**：`devo login --local` 传 `.db` 文件会导致守护进程退出码 `3`；必须传父级配置目录。
- **二进制 GUID 导致 `payloadUnavailable`**：桌面版 RDM 写入 `Connections.ID` 为 16 字节混合字节序 `BLOB`（`.NET Guid.ToByteArray()`），`devo` 按小写连字符 `TEXT` GUID 查询解密；`rdm-bridge.mjs sync` 负责无损单向转换，切勿直接原地改写桌面版 RDM 正在使用的 `AgentVault.db`（否则桌面版 RDM 按 `BinaryGUID=True` 更新条目会匹配 0 行）。
- **`RDPConfigured` 条目直传 `connect ssh --entry` 被拒**：`devo session connect ssh --entry` 只接受 `SSHShell` 类型条目；对已开 22 端口但存为 `RDPConfigured` 的机器，必须用 `devo secret run --env-ref SSH_PASSWORD=<devo://.../field/password> -- devo session connect ssh <user>@<host>`（已内置于 `rdm-bridge.mjs ssh-exec`）。
- **`devo session exec --timeout` 单位差异**：`connect` 接受 `15s` 字符串，而 `exec --timeout` 仅接受纯整数秒（如 `15`）。
