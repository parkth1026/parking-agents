# design: manage-skills

## 意图与触发场景

为 Claude Code、Codex、Cursor、Antigravity、OpenCode、WorkBuddy 等编程 Agent 提供会话内自管理本机技能的标准操作协议：通过内置零依赖桥接脚本 `scripts/pskills-bridge.mjs` 调用 `pskills` 结构化 CLI，在绝不绕过 `.skill-receipt.json` 回执内核的前提下，按「只读体检 / `--dry-run` 预览解释 → 用户确认后写入」的两段式契约完成技能状态盘点、跨宿主重复读取与漂移排障、按 Agent 物理路径去重装卸及存量外来条目无损接管。

- 触发模式：语境触发（全描述自动触发，`agents/openai.yaml` `allow_implicit_invocation: true`）。当用户要求检查本机安装了哪些技能、诊断技能重复加载/断链/本地改动漂移、为指定编程 Agent 安装或更新技能、把手工放入或软链的外部技能接管为受管副本、安全卸载技能或启动本机技能管理工作台时自动触发；不用于从零创建与评测新技能（`parking-skill-creator`）或同步第三方上游仓库（`upstream-skills`）。
- 期望产出：始终基于 `pskills-bridge.mjs <subcommand> ... --json` 的 `schemaVersion: 1` 结构化数据汇报目标物理路径、`~/.agents/skills` 共享与专属目录去重关系、跨宿主重复读取提示以及受保护跳过项（`local-changed`、`preservedUserFiles`、`foreign`），并在用户确认后精确执行批准范围内的变更。

## 设计取舍

- **内置 `scripts/pskills-bridge.mjs` + `~/.parking-agents/cli-locator.json` 四级寻址，而非假设全局 `PATH` 已存在 `pskills`**：`manage-skills` 作为独立副本安装到 `~/.agents/skills/manage-skills/` 后脱离了仓库目录，而普通双击 `install-skills.cmd` / `install-skills.command` 的用户往往未执行 `npm link`。让 `install-skills.mjs`、`pskills.mjs` 与 `skill-manager.mjs` 在运行期尽力写入 `~/.parking-agents/cli-locator.json`（只读沙箱写失败时静默降级不报错），再由零依赖 `pskills-bridge.mjs` 按 `PSKILLS_CLI_PATH` → 仓库内相对路径 → `cli-locator.json` → 全局 `PATH` 四级确定性解析，彻底消除独立安装副本的寻址断点。
- **强制两段式变更护栏，而非单步直接写入**：整档同步（`--set default`）会清理套档外未改动的受管副本，多宿主路由还会涉及 Cursor 等跨目录扫描宿主的 `duplicateRisks`；强制先跑 `--dry-run --json` 并向用户交代物理路径、去重路由与跳过保护项，能将黑盒副作用转化为可审阅的确定性计划。
- **硬性封堵 `ln -s` / `mklink` / `cp -r` / `rm -rf` 裸目录操作**：没有 `.skill-receipt.json` 与 `.skill-install/` 事务日志支撑的手工操作会破坏 SHA-256 漂移检测，甚至误删软链指向的外部源码目录；所有变更统一收敛至 `pskills` 子命令。
- **本地漂移冲突分流至 `127.0.0.1` 图形工作台，而非在命令行盲目强覆**：当副本处于 `local-changed` 或 `both-changed` 时，用户往往需要先逐文件审阅文本差异再决定「只刷新回执」或「备份并替换（保留 `preservedUserFiles`）」，分流至本地工作台能兼顾安全性与可恢复性。

## 验收条件

| 编号 | 条件 | 类型 |
| --- | --- | --- |
| AC-1 | 独立副本零配置寻址：无论是仓库树内直接运行，还是复制到隔离的 `~/.agents/skills/manage-skills/` 且全局 `PATH` 无 `pskills`，`scripts/pskills-bridge.mjs` 均能按四级优先级准确定位 `scripts/pskills.mjs` 并返回 `--json` 结构化输出；四级全空时输出清晰的 `install-skills.cmd` / `install-skills.command` 修复提示 | script |
| AC-2 | 禁止裸文件系统直改宿主目录：严禁对 `~/.agents/skills`、`~/.claude/skills` 等宿主技能目录执行 `ln -s`、`mklink`、`New-Item -ItemType Junction/SymbolicLink`、`cp -r` 或 `rm -rf`，所有装卸与接管操作必须经过维护 `.skill-receipt.json` 的 `pskills` 子命令 | script |
| AC-3 | 严格两段式预览与路由保护说明：任何安装、接管、卸载均先运行 `--dry-run --json`（纯诊断走 `doctor --json` / `status --json` / `list --json`），向用户说明目标物理目录、`~/.agents/skills` 共享与专属目录去重关系及跳过受保护项（`local-changed`、`preservedUserFiles`、`foreign`），确认后才在批准范围内执行写入 | script |
| AC-4 | 存量外来目录与软链无损接管：针对无回执目录或有效软链/目录联接，先执行 `adopt --dry-run --json` 预览并在确认后原地转换为带 `local:` 回执的受管独立副本，原软链备份归档且绝不触碰或污染软链指向的外部源目录 | script |
| AC-5 | 跨平台零私有工具名与仓库策展门禁：通过 `run-tests.mjs`、`quick-validate.mjs`、`test-no-tool-names.mjs`、`run-evals.mjs`、`check:skill-manifest`、`check:repo` 与 `test:skill-manager`，归入 `config/catalog.json` 的 `ops` 分类且不残留任何宿主沙箱副作用 | script |

## 迭代记录
<!-- 行格式: | 日期 | 改了什么一句 | 本轮 vs 上轮 won/lost/tie | 拆分建议结论(如有) |；只追加不回改 -->
| 日期 | 改了什么 | 轮次结果 | 拆分建议 |
| --- | --- | --- | --- |
| 2026-12-15 | 首版实现 `pskills-bridge.mjs` + `cli-locator.json` 四级零配置寻址、两段式安全编排协议、20 条触发评测集（含 `parking-skill-creator` / `upstream-skills` / `fix-codex` 近邻负例）与隔离沙箱四链路回归测试 | 首轮基线（`run-tests.mjs` 与评测五件套全绿） | 四信号未命中，无需拆分 |
