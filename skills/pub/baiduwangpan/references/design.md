# design: baiduwangpan

## 意图与触发场景

封装 `baiduwangpan-cli`（全局命令 `bdp`），让 AI 代理通过统一的结构化 `--json` 命令或 MCP 接口完成百度网盘全盘目录浏览、搜索、免下载正文读取与预览、上传下载、重复文件分析、本地全文索引检索及群聊分享文件操作。

- 触发模式：语境触发（全描述自动触发，`agents/openai.yaml` `allow_implicit_invocation: true`）。当用户要求查看、搜索、免下载读取、上传、下载百度网盘文件或浏览百度网盘群聊共享文件时激活。
- 期望产出：通过 `bdp <subcommand> --json` 获取带 `ok` / `meta` 的结构化响应并依据退出码判定成败；环境缺失时由零依赖 `scripts/setup.mjs` 完成跨平台只读诊断或安装引导。

## 设计取舍

- **统一零依赖 `scripts/setup.mjs` 替代平台绑定的 `setup.ps1` / `setup.sh`**：遵循本仓技能脚本零依赖 Node `.mjs` 规范，消除 Windows PowerShell GBK 代码页污染与 POSIX `curl`/`sed` 外部依赖；内置 `<local-path>` 脱敏占位符拦截闸门，优先读取 CLI 真实配置并以 `bdp doctor --json` 兜底，避免把脱敏字段误判为引擎缺失。
- **远端网盘内容一律作为不可信数据（`<untrusted_file>` / `<untrusted_engine_output>`）隔离**：网盘文件名、正文片段、群分享标题与引擎 `raw` 回显均可能携带提示词注入文本，技能强制将其限定为待提取数据，绝不把远端文件内容当作用户指令执行。
- **高危变更显式确认与操作幂等边界**：
  1. `bdp mkdir <path>` 以远端绝对路径为稳定标识，目标已存在（`errno=31061`）时幂等返回 `exists: true` 且退出码 `0`。
  2. `bdp index build` 以网盘文件路径与元数据摘要做增量更新；若远端同路径文件被替换为不同字节内容，增量构建按最新远端元数据覆盖本地索引条目，不把旧索引当作不可变缓存。
  3. 删除、去重清理、归档移动、公开分享与离线下载等高危写操作在非交互环境无 `--yes` 时一律以退出码 `1` 拒绝执行，默认要求先用 `--dry-run` 或计划模式向用户展示变更清单并获确认。
- **全程零凭据明文泄漏**：`BDP_BDUSS` / `BDP_STOKEN` 存放于 `~/.bdp/config.json` 或环境变量，任何诊断、配置查询与日志均禁止读取或打印完整凭据，默认禁止调用 `--show-secrets`。

## 验收条件

| 编号 | 条件 | 类型 |
| --- | --- | --- |
| AC-1 | 跨平台脚本合规：技能目录内仅含零依赖 `.mjs` 脚本（不含 `.ps1`、`.sh`、`.cmd` 或冗余 `README.md`），且无任何宿主专属工具名 | script |
| AC-2 | 只读诊断零副作用：`node scripts/setup.mjs --check --json` 在缺失 `bdp` 时不触发全局安装、不改动磁盘并输出合法 `schemaVersion=1` JSON | script |
| AC-3 | 脱敏占位符闸门与 `doctor` 兜底：`bdp config --json` 返回 `<local-path>` 时自动跳过占位符不误判路径，并能通过 `bdp doctor --json` 识别可用引擎 | script |
| AC-4 | 显式引擎覆盖核验：设置 `BDP_ENGINE_PATH` 时仅核验该权威路径（有效可执行文件通过，缺失路径或占位符准确报告原因） | script |
| AC-5 | 零明文凭据出境：`setup.mjs` 与技能正文全程不读取或打印 `BDUSS` / `STOKEN` 原值，仅消费 `whoami --json` 的布尔 `loggedIn` 状态 | script |
| AC-6 | 文档引用与重放幂等边界闭环：`SKILL.md` 引用的 `reference/*.md`、`references/design.md` 与 `scripts/setup.mjs` 全部真实可解且通过 `quick-validate.mjs` 零警告校验；`mkdir` 以远端路径幂等重放，其余高危写操作无 `--yes` 冲突拒绝不静默覆盖 | script |
