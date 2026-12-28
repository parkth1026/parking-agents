# 新来源收纳探查、字段映射与分层改造细则

仅在**首次裁决/收纳新仓库**、**上游升级改变了目录布局 / 斜杠引用 / 补丁锚点**或**评估层级晋级与回归**时读取本文。

## 1. 分层准入与第 2 层接入五条铁律

外部来源先按维护责任判定是否需要入库保留副本（离线不是保留判据）：
- 零改动、不命中副本保留三判据（① `config/third-party-dependencies.json` 登记的自研运行时或核心测试依赖；② 上游删库/改写历史后必须仓内恢复；③ 许可证合规，且拒绝 `AGPL-3.0` 捆绑进 MIT 仓）的来源归入**第 1 层拉取**（`config/tier1-sources.json`）或**第 1 层委托**（`config/catalog.json` 的 `delegated`）。
- 确需本仓承载确定性改造规则或命中保留判据 ①/② 的**第 2 层二开**来源，遵守以下五条接入铁律：

1. **第 2 层技能一律走 `skills/third-party/<来源>/`**：不手工复制进 `pub`、`workflow` 等自有分类。若仓内其他分类已有同一技能的旧手工副本，收纳前必须先从 Git 索引移除旧目录（`git rm -rf`），否则 `plan` 会因 `install name clash` 阻断。
2. **名字用上游原名**：
   - 来源 ID（`config/upstream-skills.json` 的键名）与 `skills/third-party/<来源>/` 目录名使用上游仓库名（全小写字母、数字、连字符，如 `ui-ux-pro-max-skill`、`drawio-mcp`）；若上游是通用大仓（如 `shadcn-ui/ui`、`cli/cli`），用其插件清单声明名或官方产品名（`shadcn`、`gh`）。
   - 技能目录与安装名保持 `SKILL.md` 声明的 `name`，不自行缩写。只有与仓内其他默认安装技能或本机固定外部套件（如 `pstack-orca`）确有重名冲突时，才配置 `installNames`（如 `matt-tdd`）。
3. **目录结构保持上游原样**：`skillsRoot` 以下的分组原样保留（如 `mattpocock-skills/engineering/tdd/`），不人为拍平。
4. **发布范围以上游官方安装逻辑为准**：
   - 优先检查仓库内的 `.claude-plugin/plugin.json`、`.cursor-plugin/plugin.json`、`.codex-plugin/plugin.json`、CLI 安装模板或 `README.md` 安装章节。
   - 若上游存在「源码构建仓（`-src`）」与「轻量发布仓」分离（如 `GoogleChrome/modern-web-guidance-src` 构建发布到 `GoogleChrome/modern-web-guidance`），优先接入轻量发布仓。
   - 用户明确指定只归档某几个子路径时，用 `paths`（及可选 `include`）精确收敛范围，并把依据写入 `limitations`。
5. **版本优先锁发布 Tag**：上游有与该技能对应的 release tag 时锁 tag（`--ref <tag>`），无 tag 时才锁具体 commit SHA；两者都会自动写入 `UPSTREAM.md` 与 lock。

## 2. 常见上游布局到配置字段的映射

| 上游仓库形态 | 典型样本 | 推荐配置组合 |
|---|---|---|
| 标准 `skills/<技能>/SKILL.md` | `diagram-design`、`playwright-cli`、`shadcn`、`gh`、`react-doctor` | `"subdir": "."`，省略 `skillsRoot`（默认 `"skills"`），`"paths": ["skills/<技能>", "LICENSE"]`（或 `"LICENSE.md"`） |
| 二级分组 `skills/<组>/<技能>/SKILL.md` | `mattpocock-skills` | `"subdir": "."`, `"skillDepth": 2`, `"paths": ["skills/engineering", "skills/productivity", "LICENSE"]`, 按需配 `"include"` |
| Claude 插件目录 `.claude/skills/<技能>/SKILL.md` | `ui-ux-pro-max-skill` | `"subdir": "."`, `"skillsRoot": ".claude/skills"`, `"paths": [".claude/skills", "LICENSE"]` |
| 多宿主插件子目录 `plugins/<宿主>/skills/<技能>/SKILL.md` | `drawio-mcp` | `"subdir": "."`, `"skillsRoot": "plugins/claude-code/skills"`, `"paths": ["plugins/claude-code/skills/<技能>", "LICENSE"]` |
| 仓库根本身就是单个技能（根下直接是 `SKILL.md`） | `nuwa-skill`、`guizang-ppt-skill`、`humanizer-zh` | `"subdir": "."`, `"skillsRoot": "."`, `"paths": ["SKILL.md", "references", "scripts", "assets", "LICENSE"]`（只列实际存在且技能用到的路径，剔除 `.github`、`SPONSORS.md`、`examples/` 等外围杂项） |
| 聚合大仓中的独立插件子树 | — | `"subdir": "<插件子目录>"` |

## 3. 特殊字段处置准则

- **`reviewedSlashTokens`**：转换器会扫描 Markdown 中形如 `/token` 的词，防止未声明的宿主专有斜杠命令静默混入。对 `inspect-repo.mjs` 列出的每个词，必须查看其所在行上下文后如实写明原因（例如：URL 路径片段、正则修饰符 `/g` `/i`、Windows 命令开关 `cmd.exe /c`、上游配套命令），不得盲填占位词。
- **`exclude`**：当 `paths` 范围内混有上游误提交的 `.coverage`、`.DS_Store`、`__pycache__` 等垃圾文件（尤其会被本仓 `.gitignore` 拦截的文件）时，把相对 `subdir` 的完整文件路径加入 `exclude`。既不进快照也不发布；日后上游删掉该文件时同步器会报 `Exclude drift` 提醒清理。
- **`textPatches`**：默认保持上游逐字节原版，不打补丁。仅当硬编码路径导致跨宿主复制安装无法运行（如 `${CLAUDE_PLUGIN_ROOT}` 插件专有前缀）或必须修补跨源别名引用时，才添加带精确 `count` 断言的 `textPatches`。
- **许可证与 `openai.yaml`**：转换器会自动把根目录的 `LICENSE` / `LICENSE.md` / `LICENSE.txt` 传播到未自带许可证的发布技能目录，并把上游误写的 `agents/openai.yml` 在发布侧自动归一化为 `agents/openai.yaml`（快照保持原名）。只需确保根许可证文件包含在 `paths` 中。

## 4. 第 2 层改造规则 3 档与晋级规则

第 2 层严禁手工编辑受管输出文件，所有改造规则按复杂度分 3 档管理：

1. **第 1 档（少量路径适配与安装名映射）**：在 `config/upstream-skills.json` 中配置 `installNames`、`exclude` 与 `textPatches`。`textPatches` 逐次核对命中计数 `count`，上游变更锚点时立即失败阻断，绝不静默跳过。
2. **第 2 档（多段人工修改）**：使用受控 `patch` 文件队列按序打补丁；遇到上下文冲突立即拒绝升级，禁止模糊匹配（fuzz）与自动三方合并（在首个超出 `textPatches` 范围的来源出现时启用）。
3. **第 3 档（结构转换）**：使用零依赖 Node `.mjs` 脚本执行确定性结构改写，并在运行前后校验输入前置条件与输出哈希。

**层级演进边界**：
- **晋级为第 1 层委托**：当某个第 2 层二开来源需要自己的测试套件，或改造范围超出路径适配与安装名消歧时，独立建仓维护发布，从本仓退役双份副本并在 `config/catalog.json` 的 `delegated` 中只读登记（如 `pstack-orca`）。
- **回归为第 1 层拉取**：当上游采纳了路径兼容修复、本仓 `textPatches` 与 `installNames` 清零且无自研运行时强依赖时，迁入 `config/tier1-sources.json` 并移除仓内副本。
