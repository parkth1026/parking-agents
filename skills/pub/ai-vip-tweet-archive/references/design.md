# design: ai-vip-tweet-archive

## 意图与触发场景

将 9 位硅谷 AI 领域核心人物（`karpathy`、`DrJimFan`、`swyx`、`natfriedman`、`_sholtodouglas`、`ylecun`、`drfeifei`、`DemisHassabis`、`Dylan522p`）的新推文增量归档为仓库内可检索的 Markdown 知识库（默认 `exports/ai-vip-tweets/`，含 `pbs` 原图与一层引用上下文）。

- 触发模式：语境触发（全描述自动触发，`agents/openai.yaml` `allow_implicit_invocation: true`）。当用户要求运行一期大佬推文归档、更新 `ai-vip-tweets` 库，或由定时任务触发归档更新时激活。
- 期望产出：确定性脚本采集与落盘 `tweet.md`、`quote.md`、`tweet-api.json`、原图素材、`state.json` 及 9 人 `index.md` / `README.md`，再经 `tag.mjs` 写入三档标签（`core_insight` / `related` / `noise`）与中文心得，并通过 `validate-library.mjs --full` 全量校验（退出码 `0`）。

## 设计取舍

- **无登录态三信源发现 + fxtwitter 确定性落盘，LLM 仅做打标与心得提炼**：禁止依赖 X 登录态或自建 RSSHub；数据发现、名单三条件核验、去重、引用链上溯、素材拉取与索引渲染全部由零依赖 `.mjs` 脚本确定性完成，避免模型转抄篡改推文原文与计数。
- **名单三条件强核验防同名仿冒（decoy）**：`fxtwitter` 用户接口必须同时满足 `code === 200`、`followers >= 10000` 且 `name` 与配置登记名大小写无关一致；任一不满足则整期跳过该账号并告警，防止错抓同名低粉号或失效账号。
- **网络故障熔断与业务 404 分离**：连续 `>= 3` 次网络错误、`429` 或 `5xx` 时立即以退出码 `3` 熔断保留已完成成果；单条 `404` 记为业务缺失落 `stub`（重试满 3 期转 `fetch_abandoned` 终态），并重置网络连续失败计数。
- **重放幂等与负载完整性边界**：稳定去重标识为 `state.json` 中按账号维护的 `archived_ids`（推文 Snowflake `id`）。同一 `id` 在后续运行中直接跳过（同日重跑 `+0`，条目、`state.json`、`index.md`、`README.md` 字节级不变；仅 `runs/` 运行日志记录当次执行）。若落盘目录内文件被外部篡改导致 frontmatter、`tag`/`status` 闭集或 `quote_of -> quote.md` 引用破坏，`validate-library.mjs --full` 直接返回退出码 `4` 拒绝放行，不会用损坏负载静默覆盖历史归档。

## 验收条件

| 编号 | 条件 | 类型 |
| --- | --- | --- |
| AC-001 | 目录与结构校验：每个条目具备合规 frontmatter、`assets/`、`tweet-api.json`（含 `quote_of` 时必有 `quote.md`），库内零 HTML 产物；结构违规时 `validate-library.mjs --full` 返回退出码 `4` | script |
| AC-002 | 增量重放幂等：以推文 `id`（`state.json.archived_ids`）为稳定操作标识，同输入同日重跑退出码 `0`、新增 `+0`，已归档条目、`state.json` 与索引字节不变 | script |
| AC-003 | 收录上限、打标闭集与两态告警：单人单期超过 30 条触发 `fused` 保险丝留痕；纯转推跳过；`tag.mjs` 强制校验 `core_insight \| related \| noise` 闭集与首行 `<= 40` 字摘要；准确区分 `no_new` 与 `not_found_warning` | script |
| AC-004 | 失败降级与网络熔断：`404` 落 `stub` 并在 3 期重试后转 `fetch_abandoned`；图片缺失标 `degraded` 并在下期补齐；连续 `>= 3` 次网络/5xx/429 失败以退出码 `3` 熔断且保留已落盘成果 | script |
| AC-005 | 黄金样本逐字节还原：普通推与带引用（quote）推离线回放产物与 `fixtures/golden-karpathy-2105819303471976479/` 期望 Markdown 完全一致 | script |
| AC-006 | 名单三条件核验：9 位真人快照全部通过核验，低粉仿冒号、错人号、`404` 失效号及名称不符账号一律拒收且不建条目目录 | script |
