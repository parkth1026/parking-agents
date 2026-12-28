---
name: weknora
description: 处理 WeKnora Wiki（页面、目录、修订、回滚、图谱、统计、跨库 wiki-search）、Wiki 治理（rebuild-links、lint、auto-fix、issues）、通过 weknora api 调用未封装 REST 接口，以及跨领域编排（如运行时发现库或助手并串联 Wiki 与治理步骤）时使用。
---

# WeKnora CLI — Wiki、治理、原始 API 与跨领域编排

先读 `weknora-shared` 获取认证、`--kb` 解析、JSON envelope（信封）与退出码规则。纯检索与知识库问答（`chat`、`session ask`、`search chunks`、`search docs`、`search kb`、`search sessions`）交给 `weknora-rag-search`。本技能不重复官方技能正文，只承载官方未覆盖的 Wiki 接口、治理确认边界、原始 API 护栏与跨领域编排流程。

## 零新增配置文件

不创建任何 skill 配置文件。连接、凭据与默认库全部复用 `weknora` CLI 现有承载者：

| 配置项 | 现有承载者 | 位置或优先级 |
| --- | --- | --- |
| 连接与多环境 | `weknora profile` | `~/.config/weknora/config.yaml`（遵循 `XDG_CONFIG_HOME`） |
| 密钥 | OS keyring | 或环境变量 `WEKNORA_API_KEY`、`WEKNORA_TOKEN` |
| 目录默认库 | `weknora link` | `.weknora/project.yaml` |
| 单次覆盖 | 参数与环境变量 | `--kb` → `WEKNORA_KB_ID` → `.weknora/project.yaml` |
| 库与助手名称 | 服务端元数据 | `weknora kb list`、`weknora agent list` |

不要依赖 `config.yaml` 中的 `default_kb_id` 字段：CLI 的 `factory.go` 不读取它。

## 环境与命令契约核对

执行任务前按需确认环境与真实命令契约：

```bash
weknora doctor        # 查看 data.summary.all_passed；server_version 可能来自缓存
weknora doctor --no-cache   # 核实服务器当前版本时使用
weknora --version     # 本地自建可能输出 dev，不能据此推断服务器版本
weknora config view   # 查看 active_profile 与 project_link
weknora schema api    # 以 warnings 为准，不要引用过时的 api --help 确认说明
weknora schema kb create
```

- `weknora schema kb bogus` 退出 5，而 `weknora kb bogus --help` 退出 0（反例：不能用 `--help` 判断命令是否存在）。

## 运行时发现规则

前提是 CLI 已认证。不硬编码库 ID 或助手 ID，按名称现场发现：

```bash
weknora kb list --format json
weknora kb list --format json --limit 1000   # 仅当上一步 meta.has_more 为 true
weknora agent list
weknora session ask --agent agent-example-id "问题" --reference
```

- `weknora kb list` 与 `weknora agent list` 默认都只返回 30 条（`--limit` 客户端截断）。仅当 `meta.has_more === true` 时，先提高 `--limit` 重新拉取再匹配名称。未截断的响应不含 `meta.has_more`，只返回 `meta: {count, total_count}`。
- 名称命中 0 个或多个时，立即停下，列出候选并询问用户，不自行猜测。
- 需要跨领域调用自定义助手时，用 `weknora agent list` 查到 ID 后再执行 `weknora session ask`；若只是纯检索或问答选择，回到 `weknora-rag-search`。

## `weknora api` 硬约束与确认规则

`weknora api` 只接受 1 个位置参数（以 `/api/v1/` 开头），HTTP 方法通过 `-X` 指定。在 Git Bash 或 MSYS 环境中调用 REST 路径时，命令前加 `MSYS_NO_PATHCONV=1`，防止路径被改写为本地目录路径。

- `weknora api GET /api/v1/knowledge-bases`（反例：传了 2 个位置参数，退出 2）。
- `weknora api --help` 中关于哪些方法需要确认的文字已过时，不得引用；以 `weknora schema api` 的 `warnings` 为准。
- 按 `v0.9.1:cli/cmd/api/api.go:134-143` 与 `cli/internal/cmdutil/confirm.go:164-180`，不带 `-y` 时 `DELETE`、`PUT`、`PATCH` 在非 TTY 或 JSON 输出模式下退出 10（JSON 错误写入 `stderr`，`error.type = input.confirmation_required`），在交互式 TTY 下会提示确认后执行；写方法中只有 `POST` 没有内置确认门。

| 请求类别 | CLI 内置确认 | 技能执行规则 |
| --- | --- | --- |
| `GET` | 无 | 直接执行；禁止加 `--dry-run`（会退出 2） |
| 只读 `POST /api/v1/wiki-search` | 无 | 直接执行，不需要确认；请求体必须带 `knowledge_base_ids`（单库也接受 `knowledge_base_id`） |
| 其他 `POST`（写入或治理类，含带 `-d`/`--input`/`-F` 的隐式 POST） | 无 | 必须显式写 `-X POST` 并先运行 `--dry-run -X POST`；用户明确同意后去掉 `--dry-run` 再执行 |
| `PUT`、`PATCH`、`DELETE` | 非 TTY / JSON 下不带 `-y` 退出 10；TTY 下交互确认 | 先用 `--dry-run` 预览（退出 0、不发请求）；用户明确同意后去掉 `--dry-run` 并加 `-y`。不得把触发 exit 10 当作预览 |

常用调用模板（占位值 `kb-example-id`、`my-wiki-page` 不对应真实资源）：

```bash
# GET 只读
MSYS_NO_PATHCONV=1 weknora api "/api/v1/knowledgebase/kb-example-id/wiki/stats"

# 只读跨库 POST（无需确认）
MSYS_NO_PATHCONV=1 weknora api -X POST /api/v1/wiki-search -d '{"query":"keyword","knowledge_base_ids":["kb-example-id"]}'

# 写入或治理类 POST：先预览
MSYS_NO_PATHCONV=1 weknora api --dry-run -X POST /api/v1/knowledgebase/kb-example-id/wiki/rebuild-links

# PUT / PATCH / DELETE：先预览（用户明确同意后才去掉 --dry-run 并加 -y）
MSYS_NO_PATHCONV=1 weknora api --dry-run -X PUT /api/v1/knowledgebase/kb-example-id/wiki/pages/my-wiki-page -d '{"title":"新标题"}'
MSYS_NO_PATHCONV=1 weknora api --dry-run -X DELETE /api/v1/knowledgebase/kb-example-id/wiki/pages/my-wiki-page
```

- `weknora api --dry-run /api/v1/knowledgebase/kb-example-id/wiki/stats`（反例：对 `GET` 加 `--dry-run` 退出 2）。
- `weknora api /api/v1/knowledgebase/kb-example-id/wiki/pages -d '{"title":"示例"}'`（反例：隐式 POST 未显式写 `-X POST` 且未先 `--dry-run`）。

## 跨领域编排与错误判读

串联 Wiki、治理与检索问答时按以下顺序推进：

1. **发现资源**：运行 `weknora kb list --format json`（必要时扩大 `--limit`）或 `weknora agent list`，确认唯一目标 ID。
2. **分派入口**：普通库/文档/会话命令按 `weknora-shared` 执行；纯问答与片段检索交给 `weknora-rag-search`；Wiki 路由与未封装接口查阅 `references/wiki.md` 后通过 `weknora api` 执行。
   - 知识库上传文档数为 `0` 但有 Wiki 页面时，`weknora search docs` 与 `weknora search chunks` 在该类库上返回 `0` 条（未测 `chat` / `session ask`）；可改查 `GET /wiki/search` 或 `POST /api/v1/wiki-search`。
3. **写操作预览与确认**：任何写入或治理动作先用 `--dry-run` 展示请求方法、路径与请求体；等待用户明确同意后再执行真实请求。
4. **回读校验**：写入成功后调用对应只读 `GET` 接口核对状态与字段。

错误判读边界：

- **403**：权限不足（角色、库归属或 API key 能力不够），不得解释为接口不存在。具体守卫与能力映射见 `references/wiki.md`。
- **404**：先确认服务器版本、`kb_id` / `slug` 是否存在，以及调用方是否有访问权限（跨库搜索的非受限 API key 路径对无权访问的库会返回 404）。部分 Wiki 路由晚于 `v0.9.1`。`weknora api` 遇到 HTTP 404 时退出 4，并在 `stderr` 输出 `error.type: "resource.not_found"`（不含 `retry_argv`）；`weknora schema api` 仍警告类型化错误覆盖不完整，因此先判断退出码。
- **400**：确认目标库已启用 Wiki；调用 `wiki-search` 时同时确认 `query` 非空、提供至少一个 `knowledge_base_ids`（或 `knowledge_base_id`）、去重后不超过 32 个知识库，且 PostgreSQL 下查询词为合法正则。单库 `GET /wiki/search` 遇到非法正则时不返回 400，见 `references/wiki.md` 第 5 节。

## 版本基线与参考文件

- 配套官方技能 `weknora-shared` 与 `weknora-rag-search` 的 frontmatter 标注 `metadata.tested_against: v0.10`，仓库锁定来源为 WeKnora `v0.9.1`（commit `71c32af9273482e0dad013d0e3bea2f4d719516c`），本机自建 CLI 可能输出 `dev`。三者关系与验收记录见 `references/design.md`。
- 需要查询 22 条 Wiki 路由、请求参数、RBAC 守卫、API key 能力、搜索后端差异、`MSYS_NO_PATHCONV=1` 细节、晚于 `v0.9.1` 的可选接口或有前提的站点经验时，读取 `references/wiki.md`。
