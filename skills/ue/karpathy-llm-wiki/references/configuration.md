# 配置来源与路径解析

从 SKILL.md「配置」挪来（2026-12-11）：配置从哪来、路径值怎么规范化、目录不存在时怎么办。第一次部署本技能、改环境层配置、或校验脚本报路径类错误时读它；日常的 ingest、lint、增量回流用不到。

## 配置分层

配置分层（深合并；环境层覆盖技能默认值）：

- **技能默认** `config.json`（与本文 SKILL.md 同目录，随仓库版本化）：存放 `scoring` 与 `page` 规则。
- **环境层** `~/.config/parking-agents/skill-env.json`（工具中立、永不入库）：存放本机真实的 `knowledgeBase.wikiDir` / `knowledgeBase.rawDir`（NAS 后端）。解析链：`SKILL_ENV` 环境变量 > 该路径。

`knowledgeBase` 命名空间**与本机其他技能共享**（如 jenkins-log-auto-learning）——双方指向同一物理 wiki/raw 目录，值只在一处维护。

## 路径解析（第 0 步）

读完 config.json 后，**先把所有路径值规范化**再使用。配置路径可能是三种风格：

1. **`~/...`**（波浪号前缀）— 把 `~` 展开为用户主目录。Node 写法：`path.join(os.homedir(), configPath.replace(/^~[\\/]/, ''))`。示例：`~/memory/jenkins-learnings` → `<home>/memory/jenkins-learnings`
2. **`./...`**（点斜杠相对路径）— 相对**当前工作目录**解析（不是技能目录）。Node 写法：`path.resolve(configPath)`。示例：`./wiki-raw/jenkins-learnings` → `<cwd>/wiki-raw/jenkins-learnings`
3. **绝对路径** — 原样使用。正斜杠在 Windows 上可用。

**需要套用此解析的路径**：`knowledgeBase.wikiDir`、`knowledgeBase.rawDir`。

解析后用 `fs.existsSync` 逐一确认目录存在。创建缺失目录属于持久写入：先展示解析后的路径、取得用户确认，再调用 `fs.mkdirSync(dir, { recursive: true })`；用户不确认则报告缺失目录并停止。批量/自动化模式下，明确要求 wiki 操作的任务即隐含创建所配置目录的授权——继续执行并把该决定记入 `log.md`。

