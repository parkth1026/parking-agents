# WeKnora Wiki REST 接口参考（锁定 v0.9.1）

来源：`Tencent/WeKnora` commit `71c32af9273482e0dad013d0e3bea2f4d719516c`（tag `v0.9.1`）的 `internal/router/routes_knowledge.go` 第 353–398 行。

## 1. 锁定版本的 22 条路由

前缀 `/api/v1/knowledgebase/{kb_id}/wiki` 下共 21 条（10 GET、5 POST、4 PUT、2 DELETE），另有 1 条跨库检索 `POST /api/v1/wiki-search`。

| 路由（方法 完整路径） | 守卫 | API key 能力 | 关键参数或请求体 |
| --- | --- | --- | --- |
| `GET /api/v1/knowledgebase/{kb_id}/wiki/pages` | `Viewer` + `KBAccessRead` | `retrieve` 或 `full access` | `page`（默认 1）、`page_size`（默认 20，上限 200）、`folder_id`（显式空串表示根目录，省略表示不过滤）、`category_path`、`category_depth`、`page_type`、`status`、`query`、`sort_by`（默认 `updated_at`）、`sort_order`（默认 `desc`） |
| `GET /api/v1/knowledgebase/{kb_id}/wiki/pages/{slug}` | `Viewer` + `KBAccessRead` | `retrieve` 或 `full access` | `slug` 支持层级路径；含 `/` 时，原样书写与编码为 `%2F` 在当前 CLI 上均可用 |
| `GET /api/v1/knowledgebase/{kb_id}/wiki/revisions/{slug}` | `Viewer` + `KBAccessRead` | `retrieve` 或 `full access` | `content_version`、`version`、`limit`（默认 50）、`offset`（默认 0）；含 `/` 的 `slug` 写法同上 |
| `GET /api/v1/knowledgebase/{kb_id}/wiki/folders` | `Viewer` + `KBAccessRead` | `retrieve` 或 `full access` | `parent_id`、`page_types` |
| `GET /api/v1/knowledgebase/{kb_id}/wiki/index` | `Viewer` + `KBAccessRead` | `retrieve` 或 `full access` | `types`、`limit`、`cursor`（偏移量，对选中的分组统一生效） |
| `GET /api/v1/knowledgebase/{kb_id}/wiki/graph` | `Viewer` + `KBAccessRead` | `retrieve` 或 `full access` | `mode`（`overview` 或 `ego`，默认 `overview`，其他值返回 400）、`center`（`mode=ego` 时必填，缺失返回 400）、`depth`（1–3，默认 1）、`limit`（默认 500，上限 2000）、`types`；`depth`、`limit` 超过上限时按上限取值，不是正整数时返回 400（`v0.9.1:internal/handler/wiki_page.go:858-863,889-928`） |
| `GET /api/v1/knowledgebase/{kb_id}/wiki/stats` | `Viewer` + `KBAccessRead` | `retrieve` 或 `full access` | 无必填参数，返回页面统计、孤页与待处理任务/问题计数 |
| `GET /api/v1/knowledgebase/{kb_id}/wiki/search` | `Viewer` + `KBAccessRead` | `retrieve` 或 `full access` | `q`、`limit`（默认 10，上限 50） |
| `GET /api/v1/knowledgebase/{kb_id}/wiki/lint` | `Viewer` + `KBAccessRead` | `retrieve` 或 `full access` | 无必填参数；大库响应实测约 2.96 MB（2.82 MiB），接近 Node 默认 `maxBuffer`（1 MiB）的 3 倍，不调大会报 `ENOBUFS`；`--format text` 原文与 JSON 信封的字节数略有差异 |
| `GET /api/v1/knowledgebase/{kb_id}/wiki/issues` | `Viewer` + `KBAccessRead` | `retrieve` 或 `full access` | `slug`、`status` |
| `POST /api/v1/knowledgebase/{kb_id}/wiki/pages` | `OwnedWikiKBOrAdmin` + `KBAccessWrite` | `ingest` 或 `full access` | 页面 JSON 对象，`slug` 必填（缺失在 `v0.9.1` 返回 500）；可选 `title`、`content`、`page_type`、`status` |
| `POST /api/v1/knowledgebase/{kb_id}/wiki/revert` | `OwnedWikiKBOrAdmin` + `KBAccessWrite` | `ingest` 或 `full access` | 必填 `slug`、`version`（≥1） |
| `POST /api/v1/knowledgebase/{kb_id}/wiki/folders` | `OwnedWikiKBOrAdmin` + `KBAccessWrite` | `ingest` 或 `full access` | `parent_id`（空为根目录）、`name` |
| `POST /api/v1/knowledgebase/{kb_id}/wiki/rebuild-links` | `OwnedWikiKBOrAdmin` + `KBAccessWrite` | `ingest` 或 `full access` | 重建库内页面双链；接受空请求体 |
| `POST /api/v1/knowledgebase/{kb_id}/wiki/auto-fix` | `OwnedWikiKBOrAdmin` + `KBAccessWrite` | `ingest` 或 `full access` | 自动修复可修问题 |
| `PUT /api/v1/knowledgebase/{kb_id}/wiki/move-page` | `OwnedWikiKBOrAdmin` + `KBAccessWrite` | `ingest` 或 `full access` | 必填 `slug`，目标 `folder_id`（空为根目录） |
| `PUT /api/v1/knowledgebase/{kb_id}/wiki/pages/{slug}` | `OwnedWikiKBOrAdmin` + `KBAccessWrite` | `ingest` 或 `full access` | 可选 `title`、`content`、`summary`、`page_type`、`status`、`aliases`、`version`（>0 时启用乐观锁，冲突返回 409） |
| `PUT /api/v1/knowledgebase/{kb_id}/wiki/folders/{folder_id}` | `OwnedWikiKBOrAdmin` + `KBAccessWrite` | `ingest` 或 `full access` | 可选 `name`、`parent_id`、`move_parent`（为 `true` 才变更父目录） |
| `PUT /api/v1/knowledgebase/{kb_id}/wiki/issues/{issue_id}/status` | `OwnedWikiKBOrAdmin` + `KBAccessWrite` | `ingest` 或 `full access` | 必填 `status`：`pending`、`ignored` 或 `resolved` |
| `DELETE /api/v1/knowledgebase/{kb_id}/wiki/pages/{slug}` | `OwnedWikiKBOrAdmin` + `KBAccessWrite` | `ingest` 或 `full access` | 删除指定页面 |
| `DELETE /api/v1/knowledgebase/{kb_id}/wiki/folders/{folder_id}` | `OwnedWikiKBOrAdmin` + `KBAccessWrite` | `ingest` 或 `full access` | 删除指定目录 |
| `POST /api/v1/wiki-search` | `Viewer` + 逐库授权校验 | `retrieve` 或 `full access` | 必填 `query` 与 `knowledge_base_ids`（或 `knowledge_base_id`），可选 `limit`（默认 10，上限 50，所有目标库合计） |

响应结构（2026-12-24 在服务器 `0.9.1` 实测；单库路由省略前缀，字段位于 CLI JSON 信封的 `data` 下）：

- `GET /wiki/pages`：`{page, page_size, pages, total, total_pages}`。
- `GET /wiki/revisions/{slug}`：`{current_version, revisions, total}`。
- `GET /wiki/folders`：`{folders, parent_id}`。
- `GET /wiki/index`：顶层为 `{groups, intro, version}`。`next_cursor` 位于每个被截断的 `groups[]` 条目内，未截断的条目不含该字段。`cursor` 是偏移量，对所有选中的分组统一生效；省略 `types` 时仍返回全部 5 个分组。只翻某一分组时，同时传该分组的 `types` 与它的 `next_cursor`（作为 `cursor`）。
- `GET /wiki/stats`：主要字段为 `total_pages`、`total_links`、`pages_by_type`、`orphan_count`、`pending_issues`、`pending_tasks`、`is_active`、`recent_updates`。
- `POST /api/v1/wiki-search`：CLI JSON 为双层嵌套，即 `envelope.data = {data: [...], success: true}`，结果数组位于 `envelope.data.data`。

## 2. 晚于锁定版本的可选接口

以下接口不在 `v0.9.1` 路由表内，调用前先核对目标服务器版本；返回 404 时，先核对 `kb_id` 与访问权限，若确无此路由再按版本不支持处理（`weknora api` 遇到 HTTP 404 均退出 4，缺失页面同样如此）：

- `GET /api/v1/knowledgebase/{kb_id}/wiki/documents`（晚于 v0.9.1）
- `POST /api/v1/knowledgebase/{kb_id}/wiki/retry`（晚于 v0.9.1）

## 3. 权限、API key 能力与 403 含义

能力定义见 `v0.9.1:internal/router/rbac.go:231-267`：

- 读路由（10 条单库 GET 与 `POST /api/v1/wiki-search`）要求 `Viewer` 角色；单库路由校验 `KBAccessRead`，跨库搜索逐库调用 `AuthorizeTenantAPIKeyKnowledgeTargets`。API key 需具备 `retrieve` 或 `full access`。
- 写路由（单库 5 条 POST、4 条 PUT、2 条 DELETE）要求 `OwnedWikiKBOrAdmin`（Admin 或该 Wiki 知识库创建者）与 `KBAccessWrite`。API key 需具备 `ingest` 或 `full access`。
- **403 含义**：表示当前用户角色、知识库归属或 API key 能力不足，不得解释为接口不存在。受限 API key 在 `POST /api/v1/wiki-search` 中引用允许范围外的库也会返回 403（`v0.9.1:internal/types/tenant_api_key.go:392-404`）。排查时先核对是否为库所有者或 Admin，以及 key 是否包含所需能力。
- **404 含义**：核对 `kb_id` / `slug` 是否存在、服务器版本是否早于目标接口，以及调用方是否有权访问目标库（`SearchPagesAcross` 对非受限 API key 路径的越权目标库返回 404，见 `v0.9.1:internal/application/service/wiki_page.go:1326-1330`）。此时 `weknora api` 退出 4，`stdout` 为空，`stderr` 含 `error.type: "resource.not_found"`。

## 4. 跨库搜索请求体

```json
{ "query": "keyword", "knowledge_base_ids": ["kb-example-id"], "limit": 10 }
```

- 依据 `v0.9.1:internal/handler/wiki_page.go:1164-1172`，`query` 去除空白后为空、或 `knowledge_base_id` 与 `knowledge_base_ids` 同时为空时服务器返回 400。
- 依据 `v0.9.1:internal/application/service/wiki_page.go:57,1289-1292`，去重后目标库数量超过 32 个也返回 400；非法正则的处理见第 5 节。
- 目标库必须均为已启用的 Wiki 知识库且对当前凭据可见。
- 服务器一次查询所有目标库，按 `match_rank`、`updated_at` 降序排序，再对总数应用 `limit`（默认 10，上限 50），不是每库各取 `limit` 条。排序没有唯一的末级排序键，两项都相同的结果不保证顺序（`v0.9.1:internal/application/repository/wiki_page.go:1518-1565`）。2026-12-24 实测中，颠倒 `knowledge_base_ids` 顺序时前 10 条顺序相同。

## 5. 搜索后端差异

依据 `v0.9.1:internal/application/repository/wiki_page.go:1509-1560`：

- **PostgreSQL**：使用 POSIX 不区分大小写正则操作符 `~*` 匹配 `title`、`slug`、`summary`、`content`。查询词包含正则元字符时按正则解释。查询词为非法正则（如 `(`）时，两个搜索接口的返回不同：
  - `GET /api/v1/knowledgebase/{kb_id}/wiki/search`：返回 HTTP 500，`weknora api` 退出 7（`server.error`）。服务层直接返回数据库错误，处理器把所有搜索错误都写成 500（`v0.9.1:internal/application/service/wiki_page.go:1265-1267`、`v0.9.1:internal/handler/wiki_page.go:1112-1116`）。先检查查询词是否为合法正则；非法时修正查询词，不要原样重试。
  - `POST /api/v1/wiki-search`：返回 HTTP 400，`weknora api` 退出 5（`input.invalid_argument`）。服务层用 `isInvalidWikiSearchQuery` 识别该错误（`v0.9.1:internal/application/service/wiki_page.go:1337-1343,1370-1377`），处理器 `SearchPagesAcross` 原样传出（`v0.9.1:internal/handler/wiki_page.go:1181-1186`）。
  - 退出码映射见 `v0.9.1:cli/cmd/api/api.go:384-386`、`v0.9.1:cli/internal/cmdutil/errors.go:367-385`（HTTP 状态到错误码）与 `v0.9.1:cli/internal/cmdutil/exit.go:74-88`（错误码到退出码）。
- **SQLite / Lite**：使用带显式 `ESCAPE` 的字面 `LIKE` 子串匹配。
- 两者共享过滤与排序规则：排除 `status = "archived"`，按字段优先级 `title`（4）> `slug`（3）> `summary`（2）> `content`（1）排序，`limit` 默认 10、上限 50。

## 6. Git Bash 路径改写与 `weknora api` 示例

在 Git Bash / MSYS 环境下，以 `/` 开头的参数可能被自动改写为本地路径。调用 `weknora api` 时始终在命令前加 `MSYS_NO_PATHCONV=1`。

```bash
# 单库只读搜索（GET 无需确认，且禁止加 --dry-run）
MSYS_NO_PATHCONV=1 weknora api "/api/v1/knowledgebase/kb-example-id/wiki/search?q=keyword"

# 跨库只读搜索（只读 POST 无需确认，必须带 knowledge_base_ids）
MSYS_NO_PATHCONV=1 weknora api -X POST /api/v1/wiki-search -d '{"query":"keyword","knowledge_base_ids":["kb-example-id"]}'

# 写入/治理类 POST：CLI 无内置拦截，必须先 --dry-run -X POST
MSYS_NO_PATHCONV=1 weknora api --dry-run -X POST /api/v1/knowledgebase/kb-example-id/wiki/rebuild-links
MSYS_NO_PATHCONV=1 weknora api --dry-run -X POST /api/v1/knowledgebase/kb-example-id/wiki/pages -d '{"title":"示例页面","slug":"my-wiki-page"}'

# PUT / DELETE：先 --dry-run 预览；用户明确同意后再去掉 --dry-run 并加 -y
MSYS_NO_PATHCONV=1 weknora api --dry-run -X PUT /api/v1/knowledgebase/kb-example-id/wiki/pages/my-wiki-page -d '{"title":"新标题"}'
MSYS_NO_PATHCONV=1 weknora api --dry-run -X DELETE /api/v1/knowledgebase/kb-example-id/wiki/pages/my-wiki-page
```

反例（不要这样调用）：

- `weknora api GET /api/v1/knowledge-bases`（反例：传了 2 个位置参数，退出 2）。
- `weknora api --dry-run /api/v1/knowledgebase/kb-example-id/wiki/stats`（反例：对 GET 使用 `--dry-run`，退出 2）。
- `weknora api /api/v1/knowledgebase/kb-example-id/wiki/pages -d '{"title":"示例"}'`（反例：隐式 POST 缺少显式 `-X POST` 与 `--dry-run`）。

## 7. 有前提的版本或站点经验（非接口约束）

以下内容来自特定部署与版本的经验，不是 `v0.9.1` 通用接口必填约束，使用前先核对目标环境：

- **`source_refs: ["|manual"]`**：部分版本或部署约定用该标记表示手工维护页面，避免删除关联文档时级联清理该页。新建接口不强制要求此字段。
- **`question_generation_config.enabled=true`**：部分 `v0.9.1` 加 ParadeDB 部署中观察到的规避配置。它属于知识库配置，需用 `PATCH /api/v1/knowledge-bases/{id}` 修改（预览示例：`MSYS_NO_PATHCONV=1 weknora api --dry-run -X PATCH /api/v1/knowledge-bases/kb-example-id -d '{"question_generation_config":{"enabled":true}}'`）；Wiki 页面本身更新仍使用 `PUT`。
