# WeKnora 深度调研与 karpathy-llm-wiki 能力对比（2026-12-11）

- 调研对象：`G:\GIT\AI_WorkFlow_ref\WeKnora`（Tencent/WeKnora），`VERSION = 0.9.1`，提交 `ff44a4e2`。
- 对照对象：本仓 `skills/ue/karpathy-llm-wiki/`。
- 方法：全程静态阅读源码、数据库迁移、提示词与官方文档。未构建或运行 WeKnora。
- 路径约定：未标注仓库前缀的路径均相对 WeKnora 根目录。

## 0. 核心结论

1. WeKnora 是企业级知识管理框架，统一承载 `RAG (检索增强生成)`、Agent 任务与 Wiki 三种形态，三者共享同一批知识库。
2. WeKnora Wiki 的工程重心在分布式可靠性，不在提示词。Wiki 提示词共 597 行，Wiki 相关 Go 非测试代码共 26,086 行、测试代码 33,125 行，代码与提示词行数比约为 44 : 1。
3. WeKnora Wiki 与 `karpathy-llm-wiki` 属于两种架构范式：
   - WeKnora Wiki 是数据库原生、文档事件驱动的异步 Map-Reduce 流水线，目标是 40,000 篇文档规模下的无人值守吞吐与故障恢复；
   - `karpathy-llm-wiki` 是文件原生、Markdown 与 Obsidian 兼容的 Agent 编译知识库，目标是零基础设施依赖下的高信号知识复利与严格门禁。
4. WeKnora 有 4 项经过生产验证的机制直接补齐 `karpathy-llm-wiki` 的已暴露缺口，且均可落地为零依赖 Node (`mjs`) 脚本：
   - **R1 知识保全守卫**：拦截拆分与重写时的条目或表格行静默丢失；
   - **R2 机械化交叉链接**：用纯文本规则把未建链提及自动升级为 `[[wikilink]]`，避免星型拓扑；
   - **R3 别名解析、改名工具与断链修复候选**：补齐 `aliases` 一等字段、`rename-page.mjs` 反向链接重写与三级模糊候选；
   - **R4 建页前相似页预筛**：用 `n-gram (N 元语法)` + `Jaccard similarity (杰卡德相似度)` 在建页前给出 Top-5 候选，并施加 `related ≠ same` 决策门。
5. `karpathy-llm-wiki` 有 5 项能力领先 WeKnora，必须保留：
   - `staleness (陈旧度)` 机械检测与 `recurrence` 回流契约；
   - 断链 = 0 硬门禁；
   - 图结构体检（有机孤儿、未建链提及、叶子占比与星型拓扑告警）；
   - 增量回流路径的只追加快照核对与引句逐字验收；
   - 200 行单页上限与续页接新机制。
6. WeKnora Wiki 存在 4 个代码核实的缺陷，禁止照搬：
   - 自动再生成会覆盖人工编辑（仅靠历史快照事后回滚）；
   - 无自动拆页机制；
   - 无独立新鲜度检测；
   - RAG 侧的 `PluginWikiBoost` 加分插件在非测试代码中不存在 `wiki_page` 分块写入点。

---

## 1. 调研范围与仓库规模

### 1.1 证据分级

| 来源 | 覆盖范围 |
| --- | --- |
| 直接阅读源码与迁移 | `internal/agent/prompts_wiki.go`、`internal/types/wiki_page.go`、`internal/types/wiki_page_write_snapshot.go`、`internal/application/service/wiki_{page,ingest,ingest_batch,ingest_cite,ingest_dedup,lint,linkify,rewrite_quality,write_row_guard,slug_handles}.go`、`slug_fuzzy.go`、`chat_pipeline/wiki_boost.go`、`migrations/versioned/000037~000142`、`website-docs/02-architecture/01-overview.md`、`03-features/{09-knowledge-graph,14-wiki,23-memory}.md` |
| 只读子代理源码取证（标注 `[scout]`） | 全仓 `internal/` 42 个包拓扑、文档解析与分块、`sourceloc` 对齐算法、Neo4j GraphRAG、长期记忆、外部数据源同步、混合检索与重排、`context compaction (上下文压缩)`、前端图布局、MCP 服务端 |
| 统计命令 | `git ls-files`、`wc -l`、`git grep`、`git log` |

### 1.2 代码规模事实

| 指标 | 数值 |
| --- | --- |
| 跟踪文件总数 | 6,752 |
| 提交总数 | 4,586（首提交 2025-08-05，最新提交 2026-12-11） |
| Go 非测试代码 | 1,732 个文件，498,872 行 |
| Go 测试代码 | 2,292 个文件，451,999 行（测试比 0.91） |
| `docreader` Python 代码 | 27,253 行 |
| PostgreSQL 迁移文件 | 144 个 `.up.sql` |
| Wiki Go 非测试代码 | 56 个文件，26,086 行 |
| Wiki Go 测试代码 | 115 个文件，33,125 行（测试比 1.27） |
| Wiki 专属迁移文件 | 10 个（`000037`、`000040`、`000041`、`000061`、`000075`、`000077`、`000139`、`000140`、`000142`、`000143`） |
| 前端 Wiki 相关文件 | 28 个 |
| Wiki 提示词文件 | `internal/agent/prompts_wiki.go`，597 行（11 个提示词常量 + 3 档粒度指引） |

---

## 2. WeKnora 全景架构调研

### 2.1 技术栈与运行形态

WeKnora 采用「Go 主服务 + Vue 3 前端 + Python 文档解析微服务」的三进程架构，依赖 PostgreSQL 与 Redis（`website-docs/02-architecture/01-overview.md:14-78`）。

| 层次 | 关键技术 | 说明 |
| --- | --- | --- |
| 后端主服务 | Go 1.26.0、Gin v1.12.0、GORM v1.31.1、`go.uber.org/dig` | 42 个 `internal/` 包，承载 REST/SSE、RAG、Agent、异步 Worker、IM 渠道、内置 MCP Server |
| 数据库 | PostgreSQL（默认 ParadeDB pg17）或 SQLite | `DB_DRIVER` 仅接受 `postgres` 与 `sqlite`（`container.go:1046-1130` `[scout]`）；ParadeDB 内置 BM25 与 pgvector，默认无需外置向量库 |
| 异步任务队列 | Asynq v0.26.0（Redis）+ DB 持久化表 `task_pending_ops` | 6 个专用 Worker 池；Lite 模式退化为进程内执行器 |
| 向量与检索引擎 | 10 种驱动 | `postgres`、`sqlite`、`elasticsearch_v7/v8`、`opensearch`、`qdrant`、`weaviate`、`milvus`、`doris`、`tencent_vectordb`（`container.go:1577-1862` `[scout]`） |
| 文档解析 | Python `docreader`（gRPC `:50051`）+ 内嵌 Rust/cgo `anydoc-go` | 8 种解析引擎，支持 25+ 格式；PDF 之外的 Office 文件默认优先走进程内 `anydoc`（`docparser/engines.go:13-66` `[scout]`） |
| 对象存储 | 8 种驱动 | `local`、`minio`、`cos`、`tos`、`s3`、`obs`、`oss`、`dummy` |
| 模型目录 | 31 家内置厂商 + Ollama | 含 OpenAI、Anthropic、Gemini、DeepSeek、Qwen、Hunyuan、Zhipu、MiniMax、LiteLLM 等（`models/providers/builtin.go` `[scout]`） |
| 前端与客户端 | Vue 3.5 + TDesign + Pinia + Wails v2 + Go CLI | 另有内置 Streamable HTTP MCP Server、网站嵌入组件、微信小程序、BrowserSkill 扩展、DeepSeek Harness 插件 |
| 可观测与治理 | OpenTelemetry + Langfuse + 审计日志 + 4 级 `RBAC (基于角色的访问控制)` | 角色为 `owner`、`admin`、`contributor`、`viewer`；支持 OIDC PKCE 与作用域 API Key |

部署形态支持 4 种：Docker Compose（标准全量）、Helm Chart（Kubernetes）、Lite 单二进制（SQLite + `sqlite-vec` + 内存流管理器 + 零外部依赖）、Wails 桌面版（内嵌 Lite，仅 macOS 支持本地 Seatbelt 沙箱）。

### 2.2 核心业务子系统

#### 1. 文档处理流水线与精确引用定位

1. **5 阶段 `DAG (有向无环图)` 流水线**（`internal/types/knowledge_span.go:41-72` `[scout]`）：`docreader → chunking → embedding / multimodal（并行） → postprocess（汇合）`。每个阶段与子任务写入 `knowledge_processing_spans` 表，支持 Langfuse 风格时间线排障与中止解析。
2. **自适应 3 层分块与校验降级**（`internal/infrastructure/chunker/strategy.go:17-61` `[scout]`）：策略链为 `auto → heading → heuristic → legacy`。每层输出执行 `ValidateChunks`，不达标自动回退下一层。父子分块默认父块 4096 字符、子块 384 字符，子块继承父块标题面包屑。
3. **分块级版本历史与 `optimistic locking (乐观锁)`**（`internal/types/chunk.go:128-217`、`service/chunk.go:498-657` `[scout]`）：每个分块保留不可变的 `SourceContent` 与递增 `ContentRevision`，编辑前校验 `expectedRevision`，旧版本原子写入 `ChunkRevision` 表并支持回滚。
4. **精确原文定位器 `SourceLocators`**（`internal/sourceloc/align.go:32-110` `[scout]`）：支持 `pdf`、`docx`、`slide`、`sheet`、`text`、`time`、`section` 7 种定位类型，通过游标文本对齐校验打标 `"exact"`，废弃了旧的比例估算方案，使问答引用可直接跳转原文位置。

#### 2. 检索与重排

1. **`hybrid search (混合检索)`**：向量检索与 BM25 关键词检索并行，过召回上限 500 条，使用加权 `RRF (倒数排名融合)` 归一到 `[0, 1]`（`knowledgebase_search_fusion.go:145` `[scout]`）。
2. **重排与多样性**：支持文本与图像向量多模态召回、重排阈值 0.7× 自动回退重试、`MMR (最大边际相关性)` 去冗余，并仅对重排后留存结果加载父块/相邻块/图谱关联块（`internal/reranking/rerank.go` `[scout]`）。
3. **Agent 知识工具**：统一收口为 `search_knowledge`、`read_document`、`list_documents`，按输出 Token 预算自动裁剪低分结果。

#### 3. Agent 运行时、沙箱与自动化

1. **ReACT 引擎与会话控制**（`internal/agent/` `[scout]`）：支持流式纠偏（steer）、会话分叉（fork）、带沙箱检查点的就地回退（rewind）、多 Agent 协作委托与定时/一次性自动化任务（`service/automation.go`，连续失败 3 次自动暂停）。
2. **`context compaction (上下文压缩)`**（`internal/agent/compaction/compactor.go` `[scout]`）：按 `MaxContextTokens - ReserveTokens` 触发，按 Token 预算切分（允许回合内截断），持久化 `Checkpoint{TurnID, Summary}` 避免重复摘要；摘要超限拒收，失败降级为原始归档。
3. **执行边界与沙箱**：支持 Docker / Cube / E2B 会话持久沙箱（含交互终端与图形桌面）、BrowserSkill 本机浏览器接管、3 档执行权限（只读 / 变更前确认 / 自动写入）、带绑定哈希的 `AgentGrant` 授权以及加密个人凭据库 `credential_vault_items`（`internal/types/{agent_grant,credential_vault}.go` `[scout]`）。

#### 4. 外部数据源同步

1. **已注册 13 种连接器**（`container.go:2210-2247` `[scout]`）：飞书文档/云盘、Lark 文档/云盘、Notion、Confluence、语雀、钉钉文档、腾讯 IMA、RSS、GitLab、Seafile、Nextcloud。
2. **增量与流式检查点**（`internal/datasource/connector.go`、`datasource_service.go` `[scout]`）：连接器自行定义 JSON 游标；流式连接器边拉取、边入库、边写检查点；支持删除传播（`SyncDeletions`）与子树清理（`sweepStaleSubtree`）。
3. **向 Wiki 的级联**：数据源不直连 Wiki，而是走标准文档入库管道，在 `postprocess` 阶段通过 `SeedKnowledgeFinalizingWithPendingOp` 同事务投递 Wiki 待办。

#### 5. 跨会话长期记忆

1. **5 类记忆与生命周期**（`website-docs/03-features/23-memory.md`、`internal/types/memory.go` `[scout]`）：`profile`、`preference`、`interest` 常驻注入；`fact`、`task` 按查询词法或向量召回。
2. **确认与防复发**：后台自动提取的推断项先落为 `pending`，不参与注入；用户确认后生效，拒绝则写入 `tombstone (墓碑)` 阻止同一来源重复提取。
3. **合并与遗忘**：提取时向模型展示 15 条相关既有记忆防重复；每 24 小时自动整理合并近义条目并归档超期任务；超容量上限（默认 200）时按重要度与最近使用时间淘汰。

#### 6. 知识图谱（GraphRAG）与 Wiki 图谱的隔离

WeKnora 内存在两套完全独立的图系统，无共享存储，仅在文档 `postprocess` 阶段与分块 ID 层产生交集（`09-knowledge-graph.md:177`、`14-wiki.md:52`）：

| 维度 | Neo4j 知识图谱（GraphRAG） | Wiki 页面链接图 |
| --- | --- | --- |
| 节点与边语义 | 逐分块抽取的实体节点与有向关系边 | Wiki 页面节点与 `[[slug]]` 引用边 + 摘要页同源边 |
| 持久化方式 | Neo4j + APOC 插件（可选） | 无独立图存储；由 `wiki_pages.in_links` / `out_links` JSONB 派生 |
| 核心用途 | 问答时按实体一跳邻居补充召回分块 | 浏览器可视化导航、社区分组聚焦、Lint 连通性检查 |
| 社区分组计算 | 无 | 前端 `wikiGraphLayout.ts` 内存运行多级 Louvain 分组 `[scout]` |

---

## 3. WeKnora Wiki 引擎深度拆解

### 3.1 数据库表结构（9 张关联表 + 1 个触发器）

直接核实自 `migrations/versioned/{000037,000041,000061,000075,000077,000139,000140,000142}_*.up.sql` 与 `internal/types/wiki_page.go`：

1. **`wiki_pages`**：页面主表。
   - 核心标识：`slug`（`<type>/<name>`，唯一索引 `(knowledge_base_id, slug) WHERE deleted_at IS NULL`）、`title`、`aliases`（JSONB）、`page_type`（`summary` / `entity` / `concept` / `index` / `synthesis` / `comparison`，后两类仅 Agent 创建）、`status`（`draft` / `published` / `archived`）。
   - 正文与摘要：`content`（Markdown 正文，无 `frontmatter (前置元数据)`）、`summary`（15–40 词单句索引简介）。
   - 双层证据引用：`source_refs`（文档级 `"<knowledge_id>|<doc_title>"`，建 GIN 索引）与 `chunk_refs`（分块 UUID 数组）。
   - 图与检索缓存：`in_links`、`out_links`（JSONB 数组）、`to_tsvector('simple', ...)` 全文索引、`lower(title) gin_trgm_ops` 三元组索引（供去重预筛）。
   - 目录缓存：`folder_id`（唯一事实源）+ 派生缓存 `category_path`、`wiki_path`、`depth`、`sort_order`。
   - 版本与溯源：`version`（仅用户可见字段变化时递增）、`last_edit_source`（`pipeline` / `agent` / `user` / `revert`）、`last_editor_id`。
2. **`wiki_folders`**：`adjacency list (邻接表)` 目录树，允许空目录独立存在；提示词限 2 级，存储硬上限 `WikiCategoryMaxDepth = 3`。
3. **`wiki_page_revisions`**：不可变旧版快照表，仅存被取代的历史版本，唯一索引 `(page_id, version)` 配合 `ON CONFLICT DO NOTHING` 实现 `idempotency (幂等性)`。两级保留：软上限 50 版（只裁 `pipeline` 与空来源快照），硬上限 200 版（全来源裁剪）。
4. **`wiki_page_issues`**：问题台账表，类型含 `mixed_entities`、`contradictory_facts`、`out_of_date`、`other`，状态含 `pending`、`ignored`、`resolved`。
5. **`task_pending_ops` & `task_dead_letters`**：持久待办表（`claim_epoch` 防旧 Worker 乱写，支持 `SELECT ... FOR UPDATE SKIP LOCKED`）与 `DLQ (死信队列)` 表。
6. **`wiki_ingest_plans`、`wiki_ingest_page_progress`、`wiki_ingest_results`**：逐文档不可变 Map 计划、逐页写入回执（含约束 `CHECK (NOT effects_done OR applied)`）、文档级进度与 Token/调用计量表。
7. **触发器 `trg_wiki_source_attempt_fence`**：在 `knowledge_processing_spans` 插入或变更代次时加 PostgreSQL `advisory lock (咨询锁)`，与 Wiki 认领排他锁配合，阻断文档重解析与 Wiki 读取竞态。
8. **历史演进事实**：迁移 `000077_remove_wiki_log` 删除了独立的 `wiki_log_entries` 表与 `log` 页面类型，操作日志统一收口至知识库审计活动流。

### 3.2 四阶段 Map-Reduce 编译流水线

直接核实自 `internal/application/service/wiki_ingest*.go`、`internal/agent/prompts_wiki.go` 与 `14-wiki.md:265-337`：

```text
文档解析 finalizing ─(同事务写 task_pending_ops)─> 延迟 30s 触发 wiki:ingest
  │
  ├─ 认领批次（默认每批 5 篇，每 KB 并发上限 4 批，每文档 3 轮总预算）
  │
  ├─ MAP 阶段（批内并发 10，每篇文档独立）
  │    ├─ 1. 重建文本+图片OCR/Caption，硬截断至 32,768 rune
  │    ├─ 2. Pass 0：WikiCandidateSlugPrompt 抽候选实体/概念骨架（带 <previous_slugs> 复用约束）
  │    ├─ 3. 三层去重：确定性同标题 → pg_trgm/bigram Top-5 预筛 → WikiDeduplicationPrompt
  │    └─ 4. 并行：
  │         ├─ WikiSummaryPrompt 生成文档摘要页 summary/<kid>（不传文件名防扫描件幻觉）
  │         └─ WikiChunkCitationPrompt 分批（12,000 rune/批，并发 4）标注分块引用并补 new_slugs
  │
  ├─ 批级目录规划：WikiTaxonomyPlanPrompt 一次规划本批 ≤60 条目，>60 目录时用向量取 Top-3 候选
  │
  ├─ REDUCE 阶段（按 slug 聚合，批内并发 10）
  │    ├─ 取每 slug Redis 锁（TTL 5 分钟，等待 10s，忙则延后最多 18 次不扣文档预算）
  │    ├─ 绑定全字段写快照（WikiPageWriteSnapshot）
  │    ├─ 注入低熵句柄 ref-N 替代真实 slug、掩码图片 URL
  │    ├─ WikiPageModifySystemPrompt + UserPrompt 整页重写（Temp 0.3, Thinking off, MaxTokens 32768）
  │    ├─ 截断续写（最多 3 轮）→ 病态输出校验 → 表格行守卫 → 版本 CAS + 原子写快照
  │    └─ 仅在 FolderID == "" 时应用目录规划，保留人工移动位置
  │
  └─ FINALIZE 阶段（延迟 20s，按 KB 合并去重执行，独立 60s 锁）
       ├─ 索引简介 LLM 增量刷新（仅此步调 LLM，其余纯代码）
       ├─ cleanDeadLinks（死链三级模糊修复，修不了降为纯文本）
       ├─ injectCrossLinks（本批受影响页纯文本自动加链）
       └─ PruneEmptyFolderChains（确认 ingest 车道清空后修剪空目录）
```

### 3.3 工程亮点与关键机制（代码核实）

1. **写入前双守卫（拦截静默数据损坏）**：
   - **表格行守卫**（`wiki_write_row_guard.go` + `wiki_page.go:208-262`）：把所有写入口收口到 `UpdatePage`。解析 GFM 表格数据行，取首个非空单元格归一化作为行身份集合比较。Agent 整页写允许丢失比例为 `0.00`（丢 1 行即拒写），自动管道允许 `0.20`（容忍合法行合并），人工编辑/回滚/回撤豁免。
   - **病态输出校验**（`wiki_rewrite_quality.go:34-111`）：在持久化前拦截 4 类 LLM 退化输出——段内 64 字符块循环、重复短行占比 ≥20%、重复长行占比 ≥5%、重复长句占比 ≥10%、以及全文超 16,000 字符且超输入 4 倍的异常膨胀。
   - **续写去重与截断放弃**：触达输出上限时回放已生成部分作为 assistant 轮续写最多 3 轮，边界通过 `trimWikiContinuationOverlap` 去重；3 轮仍未结束则整次放弃写入，不落盘残页。
2. **三层 `deduplication (去重)` 与确定性护栏**（`wiki_ingest_dedup.go`）：
   - 第一层确定性同标题复用（`exactIdentityTarget`）：归一化标题（去空白+小写，保留书名号等标点防概念与作品混淆），同类型优先，无同类型则跨 `entity ↔ concept` 复用，根治模型类型漂移造孪生页。
   - 第二层表面预筛（`selectDedupCandidatePages`）：超 25 页时按名称与别名分别算 slug token + 字符二元组 Jaccard（分数线 0.08，Top-5），阻断弱模型面对全库目录时的幻觉合并。
   - 第三层硬拒绝（`dedupMergeRejectReason`）：即使 LLM 输出合并决策，只要目标不在该条目自身候选集内、缺类型前缀或跨类型，代码层直接拒收。提示词内置 13 条反例强化 `related ≠ same`。
3. **三项提示词工程防错与降本手段**：
   - **静态块前置适配 `prefix caching (前缀缓存)`**：`WikiChunkCitationPrompt` 与 `WikiPageModifySystemPrompt/UserPrompt` 均把固定规则与文档级共享上下文置于顶部，把单页/单批可变数据置于末尾。
   - **低熵句柄隔离 UUID 抄写错误**（`wiki_slug_handles.go`）：用 `ref-1`、`ref-2` 替代含 UUID 的 `summary/...` 等高熵 slug，生成后还原。
   - **图片 URL 掩码还原**（`wiki_ingest.go:3611-3700`）：防止模型改写、缩短或破坏图片地址。
4. **纯文本安全加链与三级断链修复**：
   - `linkifyContent`（`wiki_linkify.go:35-94`）执行 7 条保护规则：长名优先防子串抢占、避开代码围栏/行内代码/已有链接/Markdown 链接/图片、ASCII 词边界校验、跳过单个汉字、每目标仅首现加链、已链跳过、自链跳过。
   - `resolveDeadSlug`（`slug_fuzzy.go:91-160`）三级降级：显示文本反查标题 → 去连字符归一化相等 → 字符二元组 Jaccard；均失败才降级为纯文本。
   - 机器改链走 `UpdateAutoLinkedContent`，不递增用户可见版本号。
5. **全链路删除回撤与断点续编**：
   - 删除文档写 1 小时 Redis 墓碑、清在途待办、单来源页直接删、多来源页入 `retract` 队列由模型剔除该文档独占事实。
   - `wiki_ingest_plans` + `wiki_ingest_page_progress` 持久化使进程崩溃或重启后跳过已完成页面，不重复消耗 LLM 调用；单文档每轮调用次数、Token 与失败原因均可追溯并支持按文档重试。
6. **索引 O(page_size) 投影**：`wiki_pages.content` 在索引页仅保存 LLM 生成的 2–3 句简介，目录列表改为读取时按轻量列投影分页组装（`types/wiki_page.go:817-826`），避免 40,000 页规模下的全量 Markdown 重写。

### 3.4 代码核实的 6 项局限

1. **AI 再生成覆盖人工编辑**：`UpdatePage` 与 `wiki_ingest*.go` 均无按 `last_edit_source == "user"` 跳过或保护的逻辑；摘要页更是直接整页赋值覆盖。人工改动只能事后从 `wiki_page_revisions` 回滚，或整库关闭 `auto_generate`。
2. **无自动拆页**：服务层不存在任何页长上限与拆页逻辑，超大实体页持续膨胀直到触发续写或 `WEKNORA_WIKI_REWRITE_MAX_INPUT_BYTES` 放弃更新。
3. **无独立新鲜度检测**：Wiki 更新完全依赖文档入库/删除事件驱动；若原始文档更新未触发重解析或外部证据更新，Lint 仅检查 `stale_ref`（来源文档被删），不比较页面与来源证据时间戳。
4. **RAG 加分插件无数据来源**：`chat_pipeline/wiki_boost.go` 对 `ChunkType == "wiki_page"` 分块乘以 1.3，但全仓非测试代码不存在任何创建 `ChunkTypeWikiPage` 分块的写入点。Wiki 侧检索实际仅靠 `wiki_search` 的正则/子串匹配（按标题 4 / slug 3 / 摘要 2 / 正文 1 加权）。
5. **长文档抽取硬截断**：`maxContentForWiki = 32768` rune 截断输入，超长文档后半段不进入 Pass 0 候选抽取与摘要生成，只能依赖引用阶段的 `new_slugs` 补漏。
6. **Lint 与问题闭环割裂**：`RunLint` 仅按需由 HTTP API 触发（无定时调度），其发现不自动写入 `wiki_page_issues` 表；`wiki_page_issues` 仅靠人工或 Agent 调 `wiki_flag_issue` 录入；`missing_cross_ref` 全库二重扫描复杂度为 $O(\text{页数} \times \text{实体数})$。

---

## 4. karpathy-llm-wiki 现状基线

路径：`skills/ue/karpathy-llm-wiki/`（总计 5,360 行，全部脚本基于 Node 内置模块、零第三方依赖）。

1. **三层文件原生架构**：`{rawDir}`（不可变原始素材）+ `{wikiDir}`（Markdown + `[[wikilink]]` 互链页 + `index.md` + `log.md`）+ `SCHEMA.md`（单一事实源，可插拔声明扩展 `Page Types`、`Page Directories`、`Incremental Loopback` 部署参数）。
2. **工作流与契约体系**：
   - `Ingest`（8 步，含讨论要点、建页门槛、先 `log.md` 后 `index.md` 写入顺序）；
   - `Query`（三步防漏检协议：查 `index.md` → 按 SCHEMA 词表 grep `tags:` → 双词形 grep 正文，仍无才诚实报未覆盖；高价值综合回答沉淀至 `comparisons/` 与 `queries/`）；
   - `Lint`（8 维加权评分，满分 10、通过线 9.0，断链 = 0 硬门禁）；
   - `Recurrence` 跨技能回流契约（raw 侧只写 `recurrence-<PageStem>.md`，wiki 侧编译回流并满足 `updated >= recorded_at`）；
   - 持续归档源增量回流（`scripts/incremental/{plan,lock,mark,verify,pages}.mjs`，经 `archive-handoff/2` 解耦，页尾 `watermark (水位)` 为提交点，更新既有页强制只追加并对照改前快照，验收门核对「」逐字引句）；
   - 单主多从扇出批量编译（`scripts/batch/{plan-fanout,merge-wave}.mjs`，归属不相交校验 + 子集零缺陷门禁 + 单点合入）。
3. **图结构体检（v7.0–v7.2）**：在 8 维基础分之外独立报告 `Staleness`、`Ambiguous Page Names`、`Broken Anchors`（支持 `[[#heading]]` 与多级锚点）、`Organic Orphans`、`Unlinked Mentions`、`Graph Structure`（叶子占比 >70% 星型拓扑告警）、`index.md` 行数超限与嵌套 Obsidian Vault 探测。
4. **测试与评测护城河**：`check.mjs` 一键执行语法检查、122 条核心断言（`run-tests.mjs`）+ 175 条增量回流断言（`run-tests-incremental.mjs`）+ 技能结构校验，并配有 `eval-graders/` 与真实语料演练工具 `rehearse-continuation.mjs`。

---

## 5. 第一性原理核心能力对比

从知识工程第一性原理出发，任何 LLM Wiki 系统均围绕 4 个核心问题运转：**如何进入（摄入与身份）**、**如何不变坏（合并、保全与新鲜度）**、**如何成网（链接、图结构与治理）**、**如何被用（检索与消费）**。

### 5.1 20 维全景对比矩阵

| # | 能力维度 | WeKnora Wiki | karpathy-llm-wiki | 胜出与定性 |
| --- | --- | --- | --- | --- |
| 1 | 载体与标识 | 数据库表 `wiki_pages`；slug `<type>/<name>`；`aliases` 为一等字段 | 本地 Markdown 文件；文件名 = 标题；无别名字段 | 架构范式取舍 |
| 2 | 触发与编排 | 文档入库/删除事件驱动，Asynq 异步队列 | 用户或定时任务触发，Agent 编排 + 确定性脚本 | 架构范式取舍 |
| 3 | 编译流水线 | 固定 4 阶段 Map-Reduce | 单文档直接编译；大批量走单主多从扇出 | WeKnora 流水线确定性高 |
| 4 | 证据 `grounding (事实接地)` | 文档级 `source_refs` + 分块级 `chunk_refs` 两列持久化；正文禁内联 ID | `sources:` 页名列表（校验器未解析）；增量路径具备「」引句逐字验收 | WeKnora 粒度细，karpathy 增量路径验收更硬 |
| 5 | 建页门槛与密度 | 3 档可配置粒度（`focused`/`standard`/`exhaustive`），每档带明确正反例 | 固定单一门槛（2+ 素材或核心主题或知名实体） | WeKnora 可配置性强 |
| 6 | 实体身份与去重 | 三层漏斗（确定性同标题跨类型复用 → n-gram Top-5 预筛 → LLM 判定 + 代码硬拒绝） | 靠 Agent 扫 `index.md`；脚本仅拦截完全同名 basename | **WeKnora 显著领先** |
| 7 | 页面合并语义 | 整页交给 LLM 重写，会覆盖人工编辑 | 增量路径强制只追加并对照改前快照；通用路径由 Agent 自主合并 | **karpathy 增量路径更安全** |
| 8 | 写入前保全守卫 | 统一收口 `UpdatePage`：表格行身份守卫 + 4 类病态输出检测 + 截断续写 | 仅增量路径 `mark.mjs` 有改前快照核对；通用拆分/更新无脚本门禁 | **WeKnora 显著领先** |
| 9 | 删除与回撤 | `retract` 待办 + 1h 墓碑 + 剔除独占事实 | 无删除回撤（前提假设 raw 永不可变） | WeKnora 完备 |
| 10 | 矛盾处理 | 提示词二分法（明确取代则更新正文+写节；模糊则保留正文+写节）；无结构化表 | 统一带日期与来源的双记录；无「明确取代」分层 | 各有所长 |
| 11 | 链接与 `backlink (反向链接)` 维护 | 纯文本安全自动加链 + 三级模糊断链修复 + `wiki_rename_page` 全库改写反链 | 手写链接；Lint 仅报告断链与未建链提及；无自动加链与改名工具 | **WeKnora 显著领先** |
| 12 | 质量检查与门禁 | 6 类问题、0–100 扣分、AutoFix（断链降纯文本/空页归档/清死来源）、无硬门 | 8 维加权评分（≥9.0）+ 断链 = 0 硬门 + 6 类独立图谱体检 | **karpathy 诊断更深，WeKnora 修复闭环更全** |
| 13 | 新鲜度与保鲜闭环 | 仅事件驱动，无独立时间戳比对 | `staleness` 机械比对 + `recurrence` 回流 + 持续源水位增量回流 | **karpathy 显著领先** |
| 14 | 页面大小与拆分 | 无自动拆页，大页持续膨胀 | 200 行硬上限 + 拆分搬运纪律 + 满页自动开续页 | **karpathy 显著领先** |
| 15 | 版本历史与回滚 | `wiki_page_revisions` 原子快照 + 两级保留（50 软 / 200 硬）+ 4 类来源追踪 + 回滚 | 依赖外部 Git/NAS 备份，技能内无版本与来源区分 | WeKnora 强 |
| 16 | 问题状态治理 | `wiki_page_issues` 表（`pending`/`ignored`/`resolved`），可由 Agent 接力修复 | 仅靠 `log.md` 文本与全局布尔开关（无法按项豁免） | WeKnora 状态化更好 |
| 17 | 目录与索引组织 | `wiki_folders` 邻接表 + 批级 LLM 规划；索引页按轻量列投影实时组装 | 固定 5 目录 + 可插拔扩展目录；实体 `index.md`（热点）+ 人工精选 MOC | WeKnora 索引无漂移，karpathy 人工 MOC 语义质量高 |
| 18 | 检索与消费 | 9 个 Agent 工具 + MCP + REST + 字段加权正则搜索（无向量索引） | 三步防漏检协议（人工/Agent 即席 grep）+ 回答沉淀 `comparisons/` 与 `queries/` | WeKnora 工具化强，karpathy 知识沉淀闭环好 |
| 19 | 并发与规模 | 持久队列 + 每 slug 锁 + 版本 `CAS (比较并交换)` + 咨询锁栅栏 + 死信，面向 40,000 文档 | 文件锁 + 单主多从扇出合入，面向数百至数千页 | 适配规模不同 |
| 20 | 运维与依赖成本 | Go + Python + PostgreSQL + Redis（或 219MB Lite） | 纯 Node 内置模块，零安装负担 | **karpathy 极轻** |

### 5.2 差异背后的 4 条工程本质

1. **单点写入口决定守卫覆盖率**：WeKnora 将自动管道、Agent、人工编辑全部汇入 `UpdatePage`，因此表格行守卫与版本快照能一次覆盖全部写者；`karpathy-llm-wiki` 仅在增量回流路径通过 `mark.mjs` 形成单点提交门，通用 `Ingest` 与拆分仍靠 Agent 直接写文件，导致 iteration-14 在拆分场景出现 36 条要点行丢 4 条的真实回归（`references/design.md:73-74`）。
2. **「确定性预筛 + 模型判断 + 代码硬拒绝」三段式显著优于「让模型直接读全库做判断」**：WeKnora 的去重、死链修复与加链都把可计算的表面特征（n-gram、归一化标题、词边界、代码区遮蔽）下沉到确定性代码，LLM 只面对缩窄后的高信噪比候选，且输出仍受代码规则裁决。
3. **检测与修复分离时，图谱必然退化**：`karpathy-llm-wiki` v7.0 已证明 342 页星型拓扑能在 8 维基础分拿 10/10；但 Unlinked Mentions 若只报不修，面对上百条提及，Agent 手改 Token 成本极高，图连通性难以持续改善。
4. **索引作为「实体文件」还是「派生投影」决定了并发热点与漂移根源**：`index.md` 既是 `karpathy-llm-wiki` 的并发热点，又占了 15% 校验权重，还让默认配置下 `orphan page (孤儿页)` 检查退化为逻辑恒真；WeKnora 把索引列表降级为元数据投影，从根源消灭了索引漂移。

---

## 6. 面向 karpathy-llm-wiki 的可落地强化路线图

所有方案严格遵守本仓与技能约束：仅用 Node 内置模块（零依赖）、确定性逻辑进脚本、判断逻辑留 `SKILL.md`、工作文件放 `{wikiDir}` 之外（`../.wiki-work/`）、部署差异由 `SCHEMA.md` 声明、改动经 `check.mjs` 全量回归验证。

### 优先级总览

| 编号 | 强化项 | 优先级 | 解决的核心痛点 / 证据来源 | 落地产物 |
| --- | --- | --- | --- | --- |
| **R1** | 通用写入与拆分知识保全守卫 | **P0** | iteration-14 实测拆分丢 4/36 要点行，目前仅靠文字纪律 | `scripts/preserve-guard.mjs` + `SKILL.md` |
| **R2** | 机械化安全交叉链接器 | **P0** | 342 页星型拓扑实锤；v7 未建链提及只报不修 | `scripts/linkify.mjs` |
| **R3** | `aliases` 解析 + 改名工具 + 断链修复候选 | **P0** | 断链为唯一硬门（25% 权重）；改名后历史 `log.md` 链接变断链 | `validate-wiki.mjs` 扩展 + `scripts/rename-page.mjs` |
| **R4** | 建页前相似页预筛 + `related ≠ same` 门 | **P1** | 建页前仅扫 `index.md`，近似重复只靠合入后抽检 | `scripts/find-similar.mjs` + 校验器 `Near-duplicate Titles` |
| **R5** | 结构化问题台账与按项豁免 | **P1** | 3 个 enforce 开关因存量积压无法开启，缺按项过期豁免机制 | `.wiki-work/issues.json` + `validate-wiki.mjs` 参数 |
| **R6** | 确定性字段加权查询脚本 | **P1** | Query 三步全靠 Agent 即席多轮 grep，耗时耗上下文 | `scripts/wiki-search.mjs` |
| **R7** | `sources:` 解析校验与无引用源检测 | **P1** | `validate-wiki.mjs` 当前完全未校验 frontmatter `sources:` | `validate-wiki.mjs` `Unresolved Sources` 节 |
| **R8** | `index.md` 从手写文件升级为投影（需裁定） | **P2** | 根除 `index.md` 并发热点、漂移问题与孤儿检查逻辑恒真 | frontmatter `summary:` + `scripts/build-index.mjs` |
| **R9** | `SCHEMA.md` 可配置抽取粒度档位 | **P2** | 不同领域 wiki（精编研究 vs 术语表）需要不同建页密度 | `SCHEMA.md` `## Page Threshold` |
| **R10** | 矛盾处理增加「明确取代」分层语义 | **P2** | 当前仅有并列双记录，事实明确更新时易读性弱 | `SKILL.md` 矛盾处理条款 |

---

### P0 级（高价值、低风险、立即消除真实故障）

#### R1：通用写入与拆分知识保全守卫（`scripts/preserve-guard.mjs`）

- **借鉴点**：WeKnora `wiki_write_row_guard.go`（表行身份集合比对，Agent 阈值为 0）+ `wiki_rewrite_quality.go`（退化循环/异常膨胀拦截）。
- **设计方案**：
  1. `snapshot --page <file> --out <workDir/before.json>`：改写或拆页前冻结要点身份集合，涵盖 4 类锚点——Markdown 列表条目、GFM 表格数据行首非空单元格、出链 `[[target]]` 集合、含数字/版本号的陈述句（比较前归一化空白与强调符）。
  2. `check --before <before.json> --after <page1>[,<page2>...] --mode split|update`：
     - `split` 模式要求所有目标页的并集覆盖原页 100% 身份集合（阈值 0）；
     - `update` 模式要求既有身份不无故消失（显式删除需传 `--allow-drop-reason` 留痕）；
     - 同步执行 `validateRewriteQuality`（拦截段内重复、行重复与异常膨胀）。
  3. 缺失项逐条输出并退出码 1，Agent 据清单补全后复测。
- **验收标准**：丢 1 条列表项或表格行的拆分必 FAIL 且点名缺失行；调整标题与分节但要点全留必 PASS；纯格式归一化变动不误报。
- **边界取舍**：与 WeKnora 一致，只守「条目/行存在性」而不强校验同格内措辞微调，避免误杀合法润色。

#### R2：机械化安全交叉链接器（`scripts/linkify.mjs`）

- **借鉴点**：WeKnora `wiki_linkify.go` 的 7 条纯文本安全规则与 `UpdateAutoLinkedContent` 不扰动内容语义的设计。
- **设计方案**：
  1. 复用 `validate-wiki.mjs` 的页面索引、代码区/frontmatter 遮蔽与未建链提及匹配规则。
  2. 严格执行 7 条安全约束：长名优先、跳过代码围栏/行内代码/已有链接/Markdown 链接/图片、ASCII 词边界校验、跳过单汉字标题、每页对同一目标仅首现加链、已链跳过、自链跳过。
  3. 支持 `--scope <file1,file2>`（单批增量范围）与整库模式；默认 `dry-run (预演运行)` 打印 diff，显式 `--write` 才落盘。
  4. 支持页面级退出标记 `<!-- no-linkify -->`（用于逐字引文库），改动不刷新页面 `updated` 日期，仅追加 1 条 `log.md`。
- **验收标准**：星型拓扑测试夹具运行后有机入链显著增长、叶子占比下降；代码区/URL/ASCII 子串/单汉字零误伤；连续执行第二次 0 改动（幂等）。

#### R3：`aliases` 一等支持 + `scripts/rename-page.mjs` + 断链修复候选

- **借鉴点**：WeKnora `aliases` 参与检索与去重、`wiki_rename_page` 级联更新反向链接、`slug_fuzzy.go` 三级模糊解析。
- **设计方案**：
  1. **别名字段**：frontmatter 新增可选 `aliases: [...]`（模板契约档）。校验器解析 `[[X]]` 时若标题未命中但唯一命中某页别名，解析通过并在 advisory 节 `Alias Links` 列出（鼓励逐步归一到主标题）；命中多页则报 `Ambiguous Page Names`。继续保持 `[[Page|alias]]` 无锚点显示别名不支持口径，避免与既有规范冲突。
  2. **原子改名脚本** `scripts/rename-page.mjs --wiki <dir> --from "<旧名>" --to "<新名>"`：校验新名无碰撞与合法字符 → 重命名文件并更新 `title` → 把 `<旧名>` 自动写入新页 `aliases` → 批量改写全库正文及 `index.md` 中的入链（含 `[[旧名#anchor]]` 与大小写变体，不动代码区）→ 追加 `log.md`。关键收益：历史 `log.md` 中对旧名的活链接经 `aliases` 自动解析，不再违反追加式日志原则或触发断链硬门。
  3. **断链修复候选**：`validate-wiki.mjs` 的 `Broken Links` 节为每条断链附带 Top-3 候选（去连字符/大小写归一化相等优先，其次字符二元组 Jaccard ≥ 0.45）。
- **验收标准**：改名后全库断链 = 0、历史 `log.md` 零报错；两页声明冲突别名时报歧义；拼写错 1–2 字符的断链能给出正确首选修复建议。

---

### P1 级（体系化补强：降错、控债、省 Token）

#### R4：建页前相似页预筛（`scripts/find-similar.mjs` + 校验器 `Near-duplicate Titles`）

- **借鉴点**：WeKnora `selectDedupCandidatePages`（n-gram Jaccard 预筛）+ `WikiDeduplicationPrompt`（`related ≠ same` 原则与反例清单）。
- **设计方案**：
  1. `scripts/find-similar.mjs --wiki <dir> --title "<候选名>" [--aliases "a,b"]`：计算与全库标题及别名的归一化匹配 + 字符二元组 Jaccard，输出 Top-5 相似页、分数、类型与摘要。
  2. `validate-wiki.mjs` 增加 advisory 节 `Near-duplicate Titles`（默认阈值 0.50），巡检存量近似重复页。
  3. `SKILL.md` Ingest 第 4 步升级为：建新页前必跑 `find-similar.mjs`，再按「`related ≠ same`（不同版本/竞品/上下位概念禁止合并）」规则裁决更新既有页或新建页。
  4. 同步把 `find-similar` 接入 `scripts/batch/plan-fanout.mjs`，在扇出分轮阶段拦截跨轮近似重名。

#### R5：结构化问题台账与按项豁免（`.wiki-work/issues.json`）

- **借鉴点**：WeKnora `wiki_page_issues` 的状态机（`pending`/`ignored`/`resolved`），解决「全局布尔开关一刀切」难题。
- **设计方案**：
  1. 台账位于 `{wikiDir}` 之外（由 `SCHEMA.md` 声明或默认 `../.wiki-work/issues.json`），主键为 `(type, page, target)`。
  2. `validate-wiki.mjs` 支持 `--accept <key> --reason "<理由>" --until <YYYY-MM-DD>` 与 `--resolve <key>`。
  3. 校验报告区分 `new` 与 `accepted`：开启 `stalenessEnforce` / `ambiguousNamesEnforce` / `organicOrphansEnforce` 后，未过期的 `accepted` 项不判 FAIL，新冒头项立刻拦红灯；过期自动回到 `new`。
  4. 同步替代 `log.md` 中自由文本记录「待建页候选」的做法，使候选被提及次数可机械计数并触发建页门槛。

#### R6：确定性字段加权查询脚本（`scripts/wiki-search.mjs`）

- **借鉴点**：WeKnora `SearchAcross` 字段加权排序（标题 4 > slug 3 > 摘要 2 > 正文 1）与输出预算控制。
- **设计方案**：一条命令执行 Query 第 1–2 步——按「标题精确/前缀 > `aliases` > `tags`（对照 SCHEMA 词表）> `index.md` 描述 > 正文多词形（自动拆分中英文词形）」加权排序，输出 Top-K 路径、分数、入链数与命中片段；全空时明确输出 `NOT_COVERED` 信号，直接节省 Agent 多轮 grep 上下文。

#### R7：`sources:` 解析校验（`validate-wiki.mjs` 扩展）

- **借鉴点**：WeKnora `source_refs` 索引与 `LintIssueStaleRef` 检查。
- **设计方案**：校验器解析每页 frontmatter 的 `sources:` 数组，新增 advisory 节 `Unresolved Sources`：报告指向不存在页面/raw 文件的悬空来源，并列出零被引用的 `sources/` 页面，闭合证据溯源链路。

---

### P2 级（演进与需拍板项）

#### R8（需用户裁定）：`index.md` 升级为元数据投影

- **做法**：frontmatter 增加可选 `summary:` 单句简介，新增 `scripts/build-index.mjs` 从全部页面确定性生成 `index.md` 的条目区（保留人工编写的头部说明与 MOC 入口）。
- **收益**：彻底消灭 `index.md` 并发写冲突与漏登漂移；可将 `scoring.indexCountsAsInbound` 设为 `false`，让基础孤儿检查恢复真实图连通性语义。
- **取舍**：改变当前手工编辑 `index.md` 的习惯；分层 MOC 仍保持人工精选（保留 WHY 描述纪律）。建议裁定后再实施。

#### R9：`SCHEMA.md` 可配置抽取粒度档位

- **做法**：在 `SCHEMA.md` 新增可选 `## Page Threshold` 节（`focused` / `standard` / `exhaustive`，缺省沿用现行 2+ 素材门槛），并在 `SKILL.md` 内联类似 WeKnora `WikiGranularityGuidance` 的明确纳入/排除准则。

#### R10：矛盾处理增加「明确取代」分层语义

- **做法**：在 `SKILL.md`「矛盾处理」保留现有双记录规则作为「冲突未决/口径差异」默认路径，同时新增「明确取代」路径：当新证据直接推翻旧结论时，主结论更新为最新事实，旧结论在同节下方保留并标注 `（于 YYYY-MM-DD 被 [[新来源]] 取代）`，兼顾可读性与历史不可篡改。

---

## 7. 明确不建议照搬的设计（反模式边界）

1. **数据库 + Redis 队列底座**：`karpathy-llm-wiki` 的核心优势是 Obsidian 直开、Git 可 diff、零服务运维；文件锁 + 扇出单点合入已覆盖个人/团队数百至数千页场景。
2. **整页 LLM 重写合并语义**：WeKnora 每次更新整页交给模型重写，导致人工精修内容被覆盖；`karpathy-llm-wiki` 增量回流的只追加 + 快照校验更安全，绝不回退。
3. **Wiki 页面塞入向量检索并硬乘 1.3**：不仅 WeKnora 自身该路径未闭合，且对于结构化互链小中规模 wiki，受控标签 + 标题/别名/正文词法检索 + 沿链接跳读的可解释性与精确度高于盲目向量召回。
4. **批级 LLM 自动规划多层目录**：目录树漂移成本高；`karpathy-llm-wiki` 的固定核心类型目录 + 人工精选 MOC（要求写清 WHY）语义信噪比更高。
5. **32,768 rune 输入硬截断**：直接丢弃长文档后半段属于妥协性缺陷，不应引入。

---

## 8. 核实边界与未执行项

1. 本次调研为纯静态代码与文档审计，未启动 WeKnora 服务，未实测其 LLM 生成耗时、Token 账单与真实检索准确率。
2. 标注 `[scout]` 的周边子系统细节（`docreader`、`sourceloc`、`memory`、`datasource`、`compaction`、前端 `wikiGraphLayout.ts`、MCP 工具实现）来自只读子代理源码取证，未逐行二次复核；所有 Wiki 核心结论（提示词、表结构、管道、去重、加链、断链修复、写入守卫、Lint、人工覆盖、`PluginWikiBoost` 写入点）均经本人直接读取原文件与 `git grep` 核实。
3. `testdata/wiki_test/` 下 3 份测试夹具与 `index` 页首次创建调用点在本次检索中未命中引用，不影响上述架构与能力对比结论。
