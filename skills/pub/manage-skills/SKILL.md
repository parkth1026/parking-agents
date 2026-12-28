---
name: manage-skills
description: 本机编程 Agent 技能（Skills）环境体检、冲突排查与按宿主去重装卸技能（底层调用内置 scripts/pskills-bridge.mjs 与 pskills 结构化 CLI）。当用户要求查看本机装了哪些技能、检查 Claude Code / Codex / Cursor / Antigravity / OpenCode / WorkBuddy 等宿主的技能安装状态、排查技能重复加载或断链与本地修改漂移、给指定 Agent 安装或更新技能、无损接管存量手工目录或软链为受管副本、卸载已安装技能，或打开本机技能图形管理工作台时使用。不用于从零编写与评测新技能（交由 parking-skill-creator），也不用于拉取第三方上游技能仓库（交由 upstream-skills）。
---

# 本机技能体检与安全编排（`manage-skills`）

通过本技能内置的零依赖桥接脚本 [scripts/pskills-bridge.mjs](scripts/pskills-bridge.mjs) 调用本仓 `pskills` 结构化 CLI，在当前会话内完成跨宿主技能健康诊断、按 Agent 物理路径去重安装、存量外来条目无损接管与受管副本安全卸载。系统设计与验收依据见 [references/design.md](references/design.md)。

## 统一入口与定位机制

所有命令统一通过本 `SKILL.md` 所在目录下的 `scripts/pskills-bridge.mjs` 执行，并始终传入 `--json` 获取 `schemaVersion: 1` 的结构化输出（将下方示例中的 `<本技能目录>` 替换为本 `SKILL.md` 所在目录的真实绝对路径，例如全局安装后的 `$HOME/.agents/skills/manage-skills` 或仓库内的 `skills/pub/manage-skills`）：

```sh
node "<本技能目录>/scripts/pskills-bridge.mjs" doctor --json
```

`pskills-bridge.mjs` 不依赖全局 `npm link`，按以下四级确定性优先级自动定位 `pskills`：
1. 环境变量 `PSKILLS_CLI_PATH`（显式覆盖时优先）；
2. 相对路径 `../../../../scripts/pskills.mjs`（在 `parking-agents` 仓库树内直接运行时命中）；
3. `~/.parking-agents/cli-locator.json` 中的 `cliPath`（由安装器、常规命令或工作台登记，供复制到 `~/.agents/skills/manage-skills` 的独立副本寻址）；
4. 系统 `PATH` 中的全局 `pskills` 可执行文件。

显式入口无效、定位文件损坏或登记入口缺失时立即停止。只有未登记时才查找 PATH。运行 `node "<本技能目录>/scripts/pskills-bridge.mjs" protocol --json` 查询身份和能力。此查询不刷新定位文件。错误码和恢复步骤见 [协议说明](references/design.md#协议与确认)。

若桥接脚本返回 `PSKILLS_CLI_NOT_FOUND`，提示用户在 `parking-agents` 仓库根目录运行一次 `install-skills.cmd`（Windows）或 `./install-skills.command`（macOS）完成 CLI 位置登记。

用 `list --json` 查看可用技能，用 `preset list --json` 查看预设成员。用 `status --summary --json` 紧凑盘点本机宿主与目录受管计数，用 `status --skills mindmap --json` 核对单个技能的全局部署与回执。项目安装要在两步中都加 `--project <项目目录>`，再用 `status --project <项目目录> --skills mindmap --json` 核对 `deployments` 中的路径和回执。只保存预设不会部署技能。

应用预设时，工作台默认只补齐缺少的副本。命令行用 `preset apply <id> --fill-missing` 执行同一操作。省略 `--fill-missing` 会同时更新来源已变化的副本。`--sync` 还会移除预设外未改动的受管副本。三种方式都要先预览。

## 两条安全铁律

### 1. 禁止绕过回执内核直改宿主技能目录

宿主技能目录（`~/.agents/skills`、`~/.claude/skills`、`~/.codex/skills`、`~/.cursor/skills`、`~/.workbuddy/skills`、`~/.gemini/config/skills` 等）中的受管安装有两种形态：联接（指向仓库技能目录或共享副本）和副本。每个受管副本都依赖 `.skill-receipt.json` 记录来源标识、逐文件 SHA-256 摘要与 `.skill-install/` 事务日志。

严禁对上述宿主技能目录手写 `ln -s`、`mklink`、PowerShell `New-Item -ItemType Junction` 或 `SymbolicLink`、`cp -r`、`rm -rf` 等裸文件系统命令：
- 手工建链会绕过预览和去重路由，指向其他位置的联接会被 `doctor` 判为外来项（`foreign`）；直拷不会生成 `.skill-receipt.json`，同样是外来项。两者都可能引发同一宿主跨目录重复加载；
- `link` 模式下宿主目录里的文件就是仓库文件，通过宿主路径写入或删除文件会直接改动仓库；
- 手工删除软链或目录容易误伤外部源码仓库，也会绕过本地未提交修改（`local-changed`）与用户保留定制文件（`preservedUserFiles`）保护。

### 2. 严格两段式变更协议（先预览解释，确认后再写入）

- **第 1 步（只读诊断 / 干跑预览，零磁盘改动）**：
  - 纯查询与排障直接运行只读命令：`doctor --json`、`status --summary --json`（按技能核对回执用 `status --skills <名称> --json`，全量原始清单用 `status --json`）或 `list --json`。
  - 涉及安装、更新、接管或卸载时，先运行带 `--dry-run --json` 的预览命令（`install ... --dry-run --json`、`adopt ... --dry-run --json`、`remove ... --dry-run --json`）。
  - 根据返回的 JSON 向用户清晰说明三项信息，随后等待用户确认：
    1. **目标物理目录**：实际将发生写入或删除的物理路径（`targets[].display` 与 `targets[].path`）。
    2. **共享与私有目录去重路由**：读取 `~/.agents/skills` 共享目录的宿主（Codex、Cursor、GitHub Copilot CLI、OpenCode、Pi、Gemini CLI、Antigravity、ZCode、Kimi Code、Grok Build）自动合并写入 `~/.agents/skills` 单一副本，不往各自私有目录双写；仅读取专属目录的宿主（如 Claude Code `~/.claude/skills`、WorkBuddy `~/.workbuddy/skills`）单独写入。若 `duplicateRisks` 非空（例如同时勾选 Cursor 与 Claude Code 时，Cursor 会同时扫描 `~/.agents/skills` 与 `~/.claude/skills`），主动向用户点明该宿主行为。
    3. **受保护与跳过项**：逐项说明因本地改动漂移（`local-changed`、`both-changed`）、用户定制保留文件（`preservedUserFiles`，如 `skill-customized.md`）或未接管外来目录/软链（`foreign` / `skippedConflict`）而跳过的技能名称与原因。
- **第 2 步（用户确认后在批准范围内执行）**：
  - 用户明确确认后，将 `--dry-run` 换成 `--confirm <confirmation>`。使用本次预览返回的 `confirmation`，保持其他参数和顺序不变。程序、能力、预览或范围变化时重新预览并取得确认。执行后核对退出码、`ok`、`outcome` 和实际变更列表（`created`、`repaired`、`switched`、`kept`、`adopted`、`removed`；其中 `switched` 标出在 `link` 与 `copy` 之间切换模式的技能，仍同时记在 `repaired` 中）。`partial` 表示仅部分完成。`protected` 表示因保护规则未执行变更。收到 `write_interrupted` 时，按原范围查询 `status --json` 核对回执，不要直接重试。
  - 未获用户确认前，绝不把按名安装（`--skills`）擅自放大为整档同步（`--set default` 会清理套档外未改动的受管副本），也绝不擅自运行 `remove --all`。

## 四类标准工作流

### 1. 跨宿主健康体检与目录盘点（只读）

```sh
# 全量体检：检测跨目录重复加载(duplicateReads)、外来项/断链(foreignEntries)、本地漂移(driftedCopies)与退役副本(retiredCopies)
node "<本技能目录>/scripts/pskills-bridge.mjs" doctor --json

# 紧凑盘点本机已探测到的编程 Agent 与各技能目录受管计数（推荐；可加 --agents codex,claude 过滤）
node "<本技能目录>/scripts/pskills-bridge.mjs" status --summary --json

# 按技能核对完整部署路径与回执细节（需要全量清单时去掉 --skills 使用 status --json）
node "<本技能目录>/scripts/pskills-bridge.mjs" status --skills <名称> --json

# 列出仓库可用技能、套档(default / progress / all)与策展简介
node "<本技能目录>/scripts/pskills-bridge.mjs" list --set default --json
```

注意：`doctor` 在发现任何异常项（`healthy: false`）时退出码为 `1`，其标准输出依然是完整的诊断 JSON——直接解析 `stdout` JSON 汇总问题清单与修复建议，不要把退出码 `1` 误判为脚本崩溃。

### 2. 按目标 Agent 去重安装或更新技能（两段式）

```sh
# 第 1 步：干跑预览物理目标去重结果与冲突跳过项（零写盘）
node "<本技能目录>/scripts/pskills-bridge.mjs" install --agents codex,claude --skills story-workflow,simplify --dry-run --json

# 第 2 步：用户确认后执行安装
node "<本技能目录>/scripts/pskills-bridge.mjs" install --agents codex,claude --skills story-workflow,simplify --confirm <confirmation> --json
```

安装模式用 `--mode` 指定，两步保持一致：
- `link`（默认）：各宿主目录直接联接到仓库技能目录，仓库改动立即生效。适合在本机开发技能的用户。
- `copy`：多目标时写 1 份带 `.skill-receipt.json` 的副本到 `~/.agents/skills`，其余宿主目录联接到它；只有 1 个目标目录时直接写入该目录。适合要固定版本的用户。

预览时读取 `targets[].plans`：`kind` 说明每项写成联接还是副本，`fallbackReason` 说明改用副本的原因；`targets[].switched` 标出将在 `link` 与 `copy` 之间切换模式的技能（仍同时记在 `targets[].repaired` 中）。`implicit: true` 的目录不在用户所选范围内，要单独说明。已有 `copy` 安装时，省略 `--mode` 会把未改动的副本换成联接；先用 `status --skills <名称> --json` 查看现有状态（`linked-repo`、`linked-canonical` 或 `synced`），沿用用户现在的模式。

按分类或按套档同步同理（先加 `--dry-run --json` 预览，确认后改用 `--confirm <confirmation>`）：
- `--only <分类>`：仅安装指定顶层分类（外科手术式选择，不清理其他已装技能）。
- `--set default`：按正式全集整档同步，会自动移除套档外及已退役清单中**未发生本地改动**的受管副本；预览时若 `targets[].removed` 非空，务必在确认前向用户逐一列出将被收走的技能。

### 3. 存量手工目录与外部软链无损接管（两段式）

当 `doctor --json` 在 `foreignEntries` 中报告无回执真实目录（`dir`）或外部软链/目录联接（`link` 且 `broken: false`）时，用 `adopt` 原地转换为带 `local:` 回执的独立受管副本：

```sh
# 第 1 步：只读预览可接管条目、来源类型(foreign-dir / foreign-link)与阻断原因
node "<本技能目录>/scripts/pskills-bridge.mjs" adopt --skills <技能名1>,<技能名2> --dry-run --json

# 第 2 步：用户确认后执行无损接管（若需限定目录，在预览前加 --target shared 或 --target claude）
node "<本技能目录>/scripts/pskills-bridge.mjs" adopt --skills <技能名1>,<技能名2> --confirm <confirmation> --json
```

接管软链时，内核会将原软链移入同级 `.skills-adopted-links/` 备份并在宿主目录生成独立文件副本，**绝不修改或写入软链指向的外部源目录**。若条目为悬空断链（`broken: true`）或缺少合法 `SKILL.md`，`adopt` 会安全阻断并给出 `reasons`，请交由用户核实后再处理。

### 4. 安全卸载受管技能副本（两段式）

```sh
# 第 1 步：干跑预览各已登记目录中将被移除的副本与联接（自动跳过外来项与 local-changed 副本）
node "<本技能目录>/scripts/pskills-bridge.mjs" remove --skills <技能名1>,<技能名2> --dry-run --json

# 第 2 步：用户确认后执行移除（若需限定目录，在预览前加 --agents <a,b> 或 --target <locationId>）
node "<本技能目录>/scripts/pskills-bridge.mjs" remove --skills <技能名1>,<技能名2> --confirm <confirmation> --json
```

移除联接只删除联接本身。范围只含共享目录时，`targets[].materialized` 列出的宿主会先得到独立副本，预览时一并说明。

## 漂移冲突裁决与图形管理工作台分流

当副本处于以下状态时，常规 CLI 批量更新与卸载都会自动保护跳过，不应强行覆盖：

| 副本状态 | 含义 | 标准处理建议 |
| --- | --- | --- |
| `local-changed` / `both-changed` | 本地已安装副本被用户或工具手工修改过（或仓库与本地同时变化） | 引导用户打开本地图形管理工作台逐文件查看文本差异：若修改已带回仓库源码且两边字节一致可「只刷新回执」；若确认放弃本地改动可执行「备份并替换」（自动保留 `config/skill-lifecycle.json` 登记的 `preservedUserFiles` 并生成历史快照） |
| `broken-managed-link` | 联接指向仓库或共享目录，但目标已移动、改名或删除 | 重新执行两段式 `install --skills <名称>` 修复；仓库已无该技能时执行两段式 `remove` |
| `foreign`（无回执或外来软链） | 非本仓安装器写入的外部目录或软链 | 若需纳入本机统一管理，按上方第 3 类工作流执行 `adopt --dry-run --json` 预览后无损接管；否则保持原样不动 |
| `install-missing` | 事务日志记录曾受管安装，但目录被外部误删 | 重新对该技能执行两段式 `install --skills <名称>` 即可恢复受管副本 |

如需为用户启动仅监听 `127.0.0.1`（带 `Host` 头与 `X-Session-Token` 鉴权）的本地图形管理工作台，在告知用户后执行 `node "<本技能目录>/scripts/pskills-bridge.mjs" ui`（或提示用户直接双击仓库根目录的 `manage-skills.cmd` / `manage-skills.command`）。
