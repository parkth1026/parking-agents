---
name: ai-vip-tweet-archive
description: 每期一次把 9 名硅谷 AI 大佬（karpathy/DrJimFan/swyx/natfriedman/_sholtodouglas/ylecun/drfeifei/DemisHassabis/Dylan522p）的新推文归档为可检索的 md 库（exports/ai-vip-tweets/）：三信源发现 → fxtwitter 抓取（quote 递归一层/thread 上溯）→ pbs 原图入库 → core/related/noise 三档打标 + 中文心得 → 自动 index。用户说「跑一期大佬推文归档 / 更新 ai-vip-tweets / 归档大佬推文」或定时任务要求执行本技能时使用。数据路径全确定性脚本，LLM 只做打标与中文心得提炼。
---

# ai-vip-tweet-archive · 大佬推文心得库

把散在时间流里的大佬 AI 判断变成 repo 内的增量资产。库根 `exports/ai-vip-tweets/`（git 入库，含素材原图）。
设计依据、数据契约、退出码与验收条件见 `references/design.md`。

## 前置条件

- Node ≥ 20.19（内置 `fetch`，与仓库运行环境一致）
- 无需 X 登录态（发现式无登录：guest 精选流 + 第三方档案站 + exa，强约束禁止登录态与自建 RSSHub）
- exa key：`~/.dsh/.env` 的 `EXA_API_KEY`（或环境变量）；无 key 时 exa 信源记 no_api_key，靠 guest+档案站
- 配置：`~/.config/parking-agents/ai-vip-tweet-archive.json`（两层解析照 github-trending-weekly：CLI `--config-file/--library` > `$SKILL_ENV` > 用户配置 > `config.example.json` 兜底）

## 每期工作流（按序，不要跳步）

设 `<S>` = 本技能目录。库位置由配置解析（默认 `<repo>/exports/ai-vip-tweets/`）。

### Step 0 · guest 精选流采集（agent 辅助，机械无判断）

x.com guest 页是客户端渲染，脚本直连拿不到推文链接。用宿主的网页抓取能力（或浏览器访问）逐人读取 `https://x.com/<handle>`，
把页面里 `/status/<id>` 链接中的 id 机械提取，写入库的 `runs/<YYYY-MM-DD>-guest.json`：

```json
[{ "handle": "karpathy", "found": [{ "id": "2105819303471976479", "url": "https://x.com/karpathy/status/2105819303471976479" }] }]
```

没有链接就写空数组（如实记录 no_data）。此文件是 guest 信源的证据载体（陈旧度判定依据）。省 call 可 9 人合一次批量做。

### Step 1 · 跑管线

```bash
node <S>/scripts/run-pipeline.mjs --library "<repo>/exports/ai-vip-tweets"
```

五步：`[1/5] discover`（名单核验三条件：code=200 且 followers≥10000 且 name 与 config 登记名一致，不过者整期跳过；三信源发现）→ `[2/5] dedup`（archived_ids 集合去重；首期 30 天窗口；单期保险丝 30 条/人）→ `[3/5] archive`（fxtwitter 抓取、pbs 原图、quote 递归一层、thread 上溯、404 落 stub、连续 3 条网络失败熔断）→ `[4/5] validate` → `[5/5] index`（9 人 index.md + README.md 自动重建）。

退出码：`0` 完成（含 0 新）/ `3` 熔断（部分成果保留，等 10-30 分钟重跑全流程，幂等兜底）/ `4` 结构校验失败（排查后重跑）/ `2` 前置失败（config/名单，按报错三步引导）。

### Step 2 · 打标与中文心得（LLM 唯一进场的步骤）

管线产出 `runs/<date>-tagwork.json`（unrated 条目清单）。逐条读 `tweet.md`（原文+素材+引用关系），
对每条决定 `tag`（闭集 `core_insight` 心得干货 / `related` 相关动态 / `noise` 噪声收录）并写中文心得（首行 ≤40 字做 index 一句话，可续长段），落 decisions 文件后一次应用：

```bash
node <S>/scripts/tag.mjs --library "<repo>/exports/ai-vip-tweets" --file decisions.json
# 单条：--id <tweet_id> --tag core_insight --summary "…" [--insight "…"]
```

打标口径：大佬对最新 AI 的理解/判断/方法论 → core_insight；行业动态、转发评论但无方法论 → related；
政治/生活/纯情绪 → noise（固定文案「（噪声收录，不打心得）」自动生成，不写心得）。
tag.mjs 自动重建受影响人的 index 与 README，并同步 quote.md 的 tag。

### Step 3 · 终检

```bash
node <S>/scripts/validate-library.mjs --full --library "<repo>/exports/ai-vip-tweets"   # 期望 exit 0
```

## 运行后状态

- 期终摘要打印 `no_new`（判定没发）与 `not_found_warning`（判定没发现，含 guest 陈旧度证据；长期亮起需人工补捞）两态；README 固化同款告警行
- 同日重跑幂等：`+0`，条目与 state.json 字节不变（runs/ 中间产物除外——契约设计内）
- stub（404/抓取失败）每期重试 +1，计数 ≥3 转 `fetch_abandoned` 终态保留；缺图条目下期重试 3 期后停试

## 关键口径（强约束速查）

- 原文逐字 = fxtwitter `text` 字段（t.co 已剥）；链接语义由 quote_of/quote.md 承载，不臆造还原
- engagement 归档时刻快照，永不回填；视频只存 CDN 直链（会过期，tweet.md 注明抓取日期）
- `tag` 闭集 core_insight|related|noise|unrated（瞬态）；`status` 闭集 ok|degraded|fetch_failed|fetch_abandoned；assets source 闭集 pbs-orig|pbs-orig-quote、state 闭集 ok|missing
- 零 HTML 产出（库内只有 md/json/图片）；`exports/2026-10-02-karpathy-llm-understanding/` 原样保留零接触
- 纯转推跳过（日志留痕）；quote 递归一层不套娃；quote.md 的 assets 恒 pbs-orig-quote
- thread：候选带 `replying_to_status` 沿链上溯到链头，`<date>-<主推id>/` 内 tweet.md（主推）+ tweet-2.md…；index 只列主推
- 低原创账号预期：ylecun 自述只转不发，常态 0 new 是预期不是故障；natfriedman 同类风险（README 已写明）

## 维护

- 回归测试（改动脚本后必跑，全离线）：`node <S>/run-tests.mjs`（退出码 0=全绿；映射 AC-001..AC-006）
- 黄金例：`fixtures/golden-karpathy-2105819303471976479/`（真实 fxtwitter JSON → 期望 tweet.md/quote.md；render-fixture.mjs 复算比对）
- 信源轮换：档案站解析器在 `lib/discover.mjs`（threadreaderapp/unrollnow 个人页当前 JS 渲染 no_data，如实记录；换站改 `ARCHIVE_SITES`）；guest 走 Step 0 的 agent 辅助文件
- exa 调用：每人每期至多 1 次（fallback 模式：guest+档案站零候选才烧）；query 模板在 `buildExaRequest`
- 改 frontmatter/state.json 格式前必须先问用户（契约锁定）；扩人/删人改 config 的 people（handle 需先过名单核验三条件）

## 已知偏差与裁决记录

- 契约 D-01 括注称黄金例推文 2105819303471976479 为 quote 推——与数据不符（该推 quotes=1030 是被引计数，自身无 quote 对象；同日另一条 2105909609487872075 才是 quote 推）。黄金例以双输入覆盖：input.json（普通推）+ quote-input.json（quote 推，尖刺实证 t-karpathy JSON）。
- 熔断判定只把网络层失败（网络错误/429/5xx）计入连续计数；404 是业务 miss（落 stub），证明服务存活，重置计数。
- 增量窗口 = 上期运行日 −14 天宽限（首期 30 天）：防稀疏发现漏近推；窗口外新 id 记 runs 不归档（可追溯）。
