# 技能安装器与图形化工作台架构边界

本文件说明本仓技能安装管线与 `apps/skill-manager/` 的职责切分及不可破不变量。

## 四层文件职责与 `generatorHash` 冻结边界

1. **`scripts/skill-links.mjs`（冻结核心，勿随意改动）**
   - 负责发现 `skills/` 树、解析 `SKILL.md` frontmatter 以及创建跨平台目录链接（Windows `junction` / POSIX `symlink`）。
   - **隐藏耦合警告**：`scripts/upstream/sync.mjs` 的 `toolHash()` 直接将 `scripts/skill-links.mjs` 原始字节纳入哈希，并与 `config/upstream-skills.lock.json` 中所有上游源的 `generatorHash` 逐一比对。修改 `scripts/skill-links.mjs` 的任何字节（含注释）都会使 `npm run check:upstream-sync` 失败并要求全量 `rebuild --source all`。
   - 新增 Agent 路由、策展分类、GUI 扫描或安全修复逻辑**一律放入下方扩展层**，不改 `scripts/skill-links.mjs`。

2. **`scripts/agent-registry.mjs`（18 宿主路径与指令登记表）**
   - 单一权威数据源：定义各编程 Agent 的探测信号、技能读取优先级（`reads`）、写入去重策略（`writeMode: "shared" | "own"`）、环境变量覆盖以及每宿主唯一权威 `Global Instructions` 路径。
   - 新增或修订宿主路径前，先用 `node scripts/probe-agent-binary.mjs <cmd-or-exe> ".agents/skills" "AGENTS.md"` 对本机实际二进制取证。

3. **`scripts/skill-routing.mjs` + `config/catalog.json`（策展质量门与按宿主路由执行层）**
   - `config/catalog.json` 定义 5 套核心套装、6 大单技能业务分类与精选推荐清单，解耦只读的 `skills/third-party/` 目录。
   - `scripts/skill-routing.mjs` 为 CLI（`scripts/install-skills.mjs`）与 GUI 服务端提供同一套三层简介质量门与物理路径归一化去重计划/执行实现。新增正式技能必须同步归入 `config/catalog.json`（由 `test:skill-manager` 常驻校验）。

4. **`apps/skill-manager/`（独立前端工作台与本地回环服务）**
   - 依赖完全隔离在 `apps/skill-manager/package.json`，严禁写入仓库根 `package.json`。
   - `server/server.mjs` 仅监听 `127.0.0.1`（交互首选端口 `18420`，占用自动回退；单实例状态写入 `~/.parking-agents/skill-manager-runtime.json`），强制校验 `Host` 头与 `X-Session-Token`，所有磁盘写操作与资源管理器定位（`POST /api/fs/reveal`）必须走登记白名单闭集。

## 第三方依赖

删除发布副本或升级来源前，先在仓库根目录核对 [依赖声明](../../config/third-party-dependencies.json)。按 `source` 查 `sources` 中的提交和标签。用 `kind` 区分运行时调用、测试读取和目录引用。测试的 `files` 列出实际读取或验证的文件。`external` 记录外部仓库演练，`excluded` 说明排除理由。

1. 运行 `node scripts/check-third-party-deps.mjs --scan`。检查 `candidates` 中的新引用。命令名、测试样本和技能名可能相同。脚本能拦截未声明的 `skill:<安装名>` 与显式来源文件路径。人工核对自由文本和动态拼接的路径。
2. 新增消费者时，在 `scripts/check-third-party-deps.mjs` 的 `buildDeclarations` 中补充读取依据和文件范围。调整 Story 的依赖时更新 [阶段表](../../skills/workflow/story-workflow/references/matt-routing.md)。
3. 审核上游变更并更新锁文件后，运行 `node scripts/check-third-party-deps.mjs --write`。核对总表及 Story 随包声明的差异。随包声明只包含该技能需要的版本、安装名和文件哈希。
4. 运行 `npm run check:third-party-deps` 和 `npm run test:third-party-deps`。校验命令只读。来源版本、文件内容、消费者或随包声明不一致时返回非零。`npm run check:upstream-sync` 包含此校验，`npm test` 包含隔离安装回归。

## 验证命令

- 后端、策展完整性、前端类型与 Biome 静态检查：`npm run test:skill-manager`
- CLI 安装与卸载回归：`node tests/skills/test-install-skills.mjs`
- 前端独立静态检查：`npm --prefix apps/skill-manager run check`
- 前端真实浏览器冒烟 E2E：`npm --prefix apps/skill-manager run test:e2e`
- 启动脚本与插件清单权限校验：`node --test tests/harnesses/test-harness-manifests.mjs`
