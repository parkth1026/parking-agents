# weknora 设计文档

## 意图与触发场景

触发模式：语境触发

官方 `weknora` CLI 目前不提供 `wiki` 子命令，官方随仓分发的 `weknora-shared` 与 `weknora-rag-search` 也不覆盖 Wiki REST 接口、写入型 POST 缺乏 CLI 内置确认门的风险以及 Git Bash 路径改写问题。`weknora` 作为公开仓 `parking-agents-manual` 中 `weknora` 套装的自研入口技能，承担以下 4 类语境任务：

1. 操作 WeKnora Wiki（页面、目录、修订、回滚、图谱、统计、跨库 `wiki-search`）。
2. 执行 Wiki 治理（`rebuild-links`、`lint`、`auto-fix`、`issues`）。
3. 通过 `weknora api` 调用未封装的 REST 路由。
4. 跨领域编排（运行时按名称发现知识库或助手，并串联 Wiki、治理与检索问答）。

不招揽登录/profile/普通知识库与文档命令（交给 `weknora-shared`），也不招揽纯检索与知识库问答（交给 `weknora-rag-search`）。

## 设计取舍

1. **套装混编，不复制官方正文**：`weknora-shared` 与 `weknora-rag-search` 通过第 2 层上游同步来源 `weknora`（锁定 `71c32af9273482e0dad013d0e3bea2f4d719516c` / `v0.9.1`）原样引入，`weknora` 技能在 `config/third-party-dependencies.json` 中声明 `runtime` 依赖，避免分叉维护产生 technical debt (技术债)。
2. **零新增 skill 配置文件**：CLI 已承载 profile、OS keyring / 环境变量、目录默认库 `.weknora/project.yaml` 与命令行覆盖。再建技能配置会形成双真源，因此改为要求 CLI 已认证并按名称现场发现资源。
3. **仅保留 `wiki.md` 与 `design.md` 两份引用文件**：控制常驻与按需上下文体积，接口契约与治理边界集中在 `references/wiki.md`，设计依据与验收记录集中在本文。
4. **严格区分确认边界与反例**：`v0.9.1:cli/cmd/api/api.go:134-143` 与 `cli/internal/cmdutil/confirm.go:164-180` 中，不带 `-y` 的 `DELETE`、`PUT`、`PATCH` 在非 TTY 或 JSON 输出模式下退出 10（JSON 写入 `stderr`），在交互式 TTY 下提示确认后执行；只有 `POST` 无内置拦截。技能要求写入/治理类 POST（含带请求体的隐式 POST）显式写 `-X POST` 并先 `--dry-run -X POST`，`PUT`/`PATCH`/`DELETE` 也先 `--dry-run` 预览而不依赖 exit 10。不引用已过时的 `weknora api --help` 确认文字。
5. **通用化与公开安全**：全部示例仅使用占位值（`kb-example-id`、`agent-example-id`、`my-wiki-page`、`keyword`），不包含站点地址、profile 名、用户名、库 ID、助手 ID、公司流程或本机路径。
6. **版本三元组记录**：
   - 官方技能 `weknora-shared` 与 `weknora-rag-search` 的 frontmatter 标注 `metadata.tested_against: v0.10`（随锁定 commit 一并分发，不修改上游正文）。
   - 上游参考仓与本技能路由表锁定在 tag `v0.9.1`（commit `71c32af9273482e0dad013d0e3bea2f4d719516c`）；本地参考仓当前最高 tag 为 `v0.9.1`。
   - 本机 `weknora --version` 输出 `dev`（commit none, built unknown），schema 校验只证明文档命令与本机二进制一致，不能据此推断生产服务器版本。

## 验收条件

- AC-1：`SKILL.md`、`references/wiki.md`、`references/design.md`、`agents/openai.yaml`、`run-tests.mjs` 齐全，`quick-validate.mjs` 与 `run-tests.mjs` 均退出 0，无额外引用文件。
- AC-2：上游来源 `weknora`、锁文件、混编套装 `weknora`（无 `upstream` 字段）、`runtime` 依赖声明、许可证登记及套装数断言全部一致，产物可从锁定 commit 重建。
- AC-3：技能目录与套装条目不含站点常量、私网 IPv4、UUID 或 Windows 盘符路径。
- AC-4：`references/wiki.md` 的 22 条路由与 `v0.9.1` 源码完全一致（晚于 `v0.9.1` 的可选接口同行标注），全部文档命令与本机 `weknora schema` 一致。
- AC-5：套装在隔离临时用户目录真装成功，两处宿主各生成 3 份来源为 `parking-agents:...` 的回执，重复安装回执不变，真实用户目录不变。
- AC-6：本文件迭代记录保存 4 项脱敏后的真实任务只读证据（运行时发现与检索、`MSYS_NO_PATHCONV=1` 只读 Wiki 查询、治理类 POST 停在 `--dry-run`、三技能触发正反例）。
- AC-7：目标仓全仓回归 `npm test` 退出 0。

## 迭代记录

### 2026-12-24 — 实跑只读验收证据（AC-6）

受契约约束（引用文件仅限 `wiki.md` 与 `design.md`），脱敏后的可复现命令与实测结果直接归档于本节（证据位置：`skills/weknora/weknora/references/design.md` 迭代记录；2026-12-24 验收复跑实测，零服务端写入，不含站点地址、profile 名、库名、库 ID 或助手 ID）。

- **入库说明**：本技能在 Git 历史中随提交 `8c6ed09` 直接新增于 `skills/weknora/weknora-cli/`（后改名为 `skills/weknora/weknora/`），无独立的 `.agents/skills/` 孵化 `git mv` 提交记录。

1. **① 无 skill 配置文件，按名称发现库并完成检索（PASS）**
   - 命令：`weknora --version`、`weknora doctor --format json`、`weknora kb list --format json`、`weknora kb list --limit 2 --format json`、`weknora agent list --format json`、`weknora agent list --limit 2 --format json`、`weknora search chunks "test" --kb <selected-name> --limit 1 --format json`
   - 实测结果：`--version` 退出 `0`（`weknora dev (commit none, built unknown)`）；`doctor` 退出 `0`（`all_passed: true`, `passed: 4, failed: 0, skipped: 0`）；`kb list` 退出 `0`（`count: 3, total_count: 3`），`--limit 2` 返回 `meta.has_more: true`；`agent list` 退出 `0`（`count: 5, total_count: 5`），`--limit 2` 返回 `meta.has_more: true`；按名称检索退出 `0`、`ok: true`、`dataLen: 1`、`meta.has_more: true`。
2. **② 带 `MSYS_NO_PATHCONV=1` 的只读 Wiki 查询与护栏核对（PASS）**
   - 命令：在 Git Bash 中对比执行带与不带 `MSYS_NO_PATHCONV=1` 的 `weknora api --dry-run -X POST /api/v1/knowledgebase/kb-example-id/wiki/rebuild-links --format json`；另用 `MSYS_NO_PATHCONV=1` 调用全部 10 条单库 GET、跨库 `POST /api/v1/wiki-search` 及可选路由 `GET /wiki/documents`。
   - 实测结果：
     - `MSYS_NO_PATHCONV=1` 下 `meta.plan.path` 保持 `/api/v1/knowledgebase/kb-example-id/wiki/rebuild-links`；省略后被改写为 Git 安装目录下的本地路径（退出仍为 `0`）。
     - 10 条单库 GET（`pages`、`pages/{slug}`、`revisions/{slug}`、`folders`、`index`、`graph`、`stats`、`search`、`lint`、`issues`）均退出 `0`、`ok: true`；其中 `wiki/stats` 返回 `is_active`、`orphan_count`、`pages_by_type`、`pending_issues`、`pending_tasks`、`recent_updates`、`total_links`、`total_pages`；`wiki/lint` 返回 `1,217,785` 字节（超过 Node 默认 1 MiB `maxBuffer`）。
     - `POST /api/v1/wiki-search` 传 `knowledge_base_ids` 与单数 `knowledge_base_id` 均退出 `0`（返回 `data`、`success`）；两者均缺时退出 `5`（HTTP 400，`input.invalid_argument`）。
     - 可选路由 `GET /api/v1/knowledgebase/<kb-id>/wiki/documents` 退出 `4`（`stderr` 为 `HTTP 404: 404 page not found`，`resource.not_found`），表明当前连接服务器未暴露该路由。
     - 本地护栏：`schema kb bogus` 退出 `5`、`kb bogus --help` 退出 `0`、双位置参数与 `GET --dry-run` 均退出 `2`；`weknora api --help` 仍含过时文案 `Only -X DELETE is confirmation-gated.`，而 `weknora schema api` 的 `warnings[0]` 已正确描述 `DELETE` / `PUT` / `PATCH` 确认门。
3. **③ 写操作停在 `--dry-run` 预览与非 TTY 退出 10 门禁（PASS）**
   - 命令：`MSYS_NO_PATHCONV=1 weknora api --dry-run ...`（显式 `POST /wiki/rebuild-links`、无 `-X POST` 的隐式 `POST /wiki/pages -d '{"title":"demo"}'`、`PUT`、`DELETE`、`PATCH`），以及非 TTY 下不带 `-y` 的 `DELETE` / `PUT` / `PATCH`（`--format json`）。
   - 实测结果：5 类 `--dry-run` 均退出 `0`、`ok: true`、`meta.dry_run: true`（`meta.plan.action` 分别为 `api.post` / `api.post` / `api.put` / `api.delete` / `api.patch`）；3 类无 `-y` 非 TTY 请求均退出 `10`，JSON 错误输出在 `stderr`（`error.type: "input.confirmation_required"`）。
4. **④ 三技能职责边界触发核对（主命中口径）**
   - 输入：仅提供 `weknora`（改名前为 `weknora-cli`）、`weknora-shared`、`weknora-rag-search` 三份 `name` + `description` 元数据与 6 条典型请求，不透传预期答案。
   - 实际结果：
     - Wiki 孤页与 `rebuild-links`/`auto-fix` 请求 → 主命中 `weknora`（前置 `weknora-shared`）。
     - `weknora api` 未封装修订接口与目录移动请求 → 主命中 `weknora`（前置 `weknora-shared`）。
     - 运行时发现库/助手并串联 `wiki-search` 与 `lint` 编排请求 → 主命中 `weknora`（前置 `weknora-shared`）。
     - `profile`/API key 登录与退出码 3 请求 → 仅命中 `weknora-shared`。
     - 上传 PDF 与列出知识库请求 → 仅命中 `weknora-shared`。
     - 纯 RAG 问答（`chat` vs `search chunks`）请求 → 主命中 `weknora-rag-search`（因 `weknora-shared` 提供通用 CLI 基础，与前置依赖一同命中；待契约裁定是否接受“主命中”口径）。
   - 注：未运行量化触发评测基准，按 `docs/agents/skill-release.md` 不补空 `trigger-evals.json` / `trigger-benchmark.json`。

### 2026-12-24 — 补充只读矩阵实测

零服务端写入；只记录脱敏后的数量、状态与字段。

- **服务器版本**：`weknora doctor --no-cache --format json` 返回 server `0.9.1`，`all_passed: true`（4/4）。
- **覆盖范围**：3 个启用 Wiki 的知识库均测过 10 条单库 GET、11 条 Wiki 写路由（5 POST、4 PUT、2 DELETE）与 `PATCH /api/v1/knowledge-bases/{id}` 的 `--dry-run` 预览，以及错误边界。
- **零文档库**：1 个库的上传文档数为 `0`（`doc list`、`search docs`、`search chunks` 均为 `0`），但有 `819` 个 Wiki 页面，可经 `GET /wiki/search` 与 `POST /api/v1/wiki-search` 检索。这证实 `weknora` 技能可检索该库上两条 `search` 命令返回 `0` 条的 Wiki 内容（未测该库上的 `chat` / `session ask`）。
- **lint 体积**：大库的 `GET /wiki/lint` 返回 `2,959,752` 字节（约 2.82 MiB，`11,927` 个问题），接近 Node 默认 1 MiB `maxBuffer` 的 3 倍。
- **index 翻页**：`GET /wiki/index` 的 `next_cursor` 位于每个被截断的 `groups[]` 条目内；用 `cursor` 翻页，两页重叠为 `0`。
- **跨库排序与上限**：颠倒 `knowledge_base_ids` 后，`POST /api/v1/wiki-search` 的前 10 条结果相同；`limit=80` 被截为 `50` 条。排序与 `limit` 均作用于全部目标库。
- **层级 slug**：含 `/` 的 `slug` 在 3 个库上原样书写与 `%2F` 编码均成功。
- **其他只读命令**：`weknora search`、`weknora doc` 以及通过 `weknora api` 调用的 Wiki GET 只读检查通过。

### 未验证项

- 服务器版本 `0.9.1` 来自 `weknora doctor --no-cache` 的实测返回；服务器构建 commit 未核实。
- `weknora session ask` 未实跑。
- `revisions.length > 0` 的响应未实测（抽样页面均为 `version=1`）。
- 生产库禁止写入，未执行真实写请求（仅验 `--dry-run` 与本地 exit 10 确认门）。
- SQLite 搜索分支与第二台服务器未实测，仅核对了 `v0.9.1` 源码。
- 本机 `weknora --version` 为 `dev`，未覆盖未来官方发行版 CLI 的 schema 差异。
