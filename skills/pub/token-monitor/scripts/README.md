# 参数与证据

核算脚本只向标准输出写脱敏 JSON。报表脚本输出 Markdown。使用用户已授权的本地数据。仅在可信环境使用 --monitor，工具会加载该目录下的 Token Monitor 代码。脚本不需要 Python 或 npm 安装。

## 报表

在技能目录内，将本次三个核算命令的脱敏 JSON 分别用 `ConvertFrom-Json` 接入进程变量。只传用户请求的账号。不要传原始日志或账号凭据。核算与报表必须使用同一份价表，若核算指定了 `--prices`，报表也加上相同参数。

```powershell
$rows = @(
  @{ result=$claudeResult }
  @{ result=$codexResult }
  @{ result=$agyResult }
)
ConvertTo-Json -InputObject $rows -Depth 12 -Compress | node scripts/report.mjs
node scripts/report.mjs --prices-only
```

- 每个 result 必须来自同一轮按账号独立执行的周池核算。保留失败行的 JSON。脚本只输出已知错误类型，其余错误用“核算失败”表示。周估值或月费缺失时，相应合计和倍数留空。
- 每行可单独指定 plan 和 monthlyUSD。按本次指定金额、本机同账号同套餐配置、已核实的公开月价依次取值。传 null 表示不使用回退。未指定套餐时保留平台名。脚本不会自动识别订阅或获取账单。
- 脚本用 accountRef 做身份去重。不要生成或打印该字段。重复提交同一账号时会返回 DUPLICATE_ACCOUNT。旧结果缺少 accountRef 时重新核算。互斥情景分别出表。
- 只传单个对象也可以。读取失败时保留错误说明和缺失行，禁止把失败账号静默排除后给总金额。仅查询 5 小时池时，按技能说明提供用量明细，价格表单独用 --prices-only 生成。价表过期先复核，不改系统时间绕过。

## 调用

以当前进程内已存在的私有变量 $account 为例，禁止把真实值写进命令文本。若宿主无法安全提供账号，用当前登录配置并在本地比对身份，无法核实时暂停。

```powershell
@{email=$account} | ConvertTo-Json -Compress | node scripts/token-monitor.mjs --provider agy --stdin --monitor "$tm" --require-full
```

- --provider 取 codex、claude 或 agy。--window 为 weekly 或 5h。仅支持固定的七天或五小时总池。agy 限 Gemini 池。禁止拿 Claude 专项额度、第三方池或积分余额替代。
- --stdin 接收一份 JSON 对象。email 选择本地账号。scope 可限定 Codex 工作区或 Claude 组织 ID。同邮箱多组织必须消歧。snapshot 可传已有 Token Monitor 读数，优先于自动发现。不可用时不要伪造。--snapshot 也接受本地已有 JSON 文件。
- --as-of 为带时区的 ISO 时间，选取当时有效的最近快照。--home 使用隔离根。--tm-home 和 --orca 指定数据目录。--prices 指向完整价表。--live 仅限当前 agy，不与回放或外部快照混用。
- 读数格式可为单行 provider 对象或含 providers 数组的对象。要求 provider、accountEmail、updatedAt、windows。状态如有应为 ok。Codex 需要 accountKey 或 providerAccountId，Claude 需要 accountKey 或 organizationId。agy provider 为 antigravity。窗口字段为 kind（weekly/session）、windowMinutes、usedPercent（0 至 100）、resetsAt。agy 还需要 limitId（gemini-weekly/gemini-5h）或对应的 Gemini weekly、Gemini 5-hour 标签。

## 数据来源

使用 Token Monitor 的账号匹配、配额历史键、Codex 计数器、Claude 日志根和 Antigravity ACP 发现模块。只读打开 limits-history.sqlite 的可验证百分比流。session-usage-archive.sqlite 只做会话交叉核对。归档中的自然日或整月总量无法切到精确重置时刻。不要把归档和日志相加。

无显式读数时，在当前有效、可关联账号的 Token Monitor 历史和 Orca 本机记录中取较新的采样。多个来源的重置时间冲突则停止估值。只选择在采样前已存在且之后未改写的本地身份配置作为 Orca 候选依据。默认配置与历史账号的关系属于推断。若用户要求强证据，用绑定账号的配额快照再次核对。单个历史源若超过一小时未刷新，不能给当前估值。历史复核应使用实际采样时间作为 --as-of。

- Codex 按用户 ID 和工作区 ID 校验原生日志。只从本地身份文件在内存中解析关联字段，不验证远端登录。按 session ID 和累计计数识别重复事件，只加本次增量。相同累计计数的增量明细冲突时停止外推。跳过分叉前复制的历史。matchingResetEvents 统计重置时间吻合的事件。共享目录不能当作同一账号。
- Claude 按 session-owner 的账号和组织判定。仅在父会话归属唯一时让子会话继承。按消息 ID 去重。副本缺请求 ID 时仍只计一次。两个已知请求 ID 不同或用量不一致时停止外推。排除 fallback_credit 标记为真的记录，保留订阅池小计并提示 otherPool。没有单独思考数据时不将 0 解读为没思考。
- agy 按同一日志目录内唯一的认证时段与模型请求关联。使用 steps.metadata 记录，通过 transcript_full.jsonl 确认模型，按响应 ID 去重。计入检查点。优先完成时刻，其次生成结束时刻，缺失才用创建时刻。Orca 历史回退要求采样时间附近一秒内有唯一匹配的非生成认证日志。这是时间关联，不能替代后端账单。

## 停止条件

Codex 的 contextUpdates 只统计压缩后第一次计数中，会话累计明细完全不变、五项增量均为零且窗口总数为正的记录。仅记录窗口变化，不计入费用。缺少压缩标记或增量存在冲突时仍停止外推。

核对本周期起点至所选快照时刻的采样。同一时刻已用百分比不一致、重置时间差超过 1 秒或某次采样值越界时，标记 conflict，停止外推。导入快照也核对已绑定的 Token Monitor 历史。当前读数冲突时，已用和剩余比例均留空。不同时间的读数回落单独记录。Antigravity 同一步出现不同模型名时停止外推。归属或费用不完整时，隐藏 Neon 和 Carbon 的费用占比。

遇到 NO_CURRENT_WINDOW、SNAPSHOT_EXPIRED 时寻找同一账号有效快照。ACCOUNT_NOT_FOUND、AMBIGUOUS_ACCOUNT 或账号冲突时先核对组织和登录来源。unknown、conflict、invalid、unreadable、otherPool、unpriced 表示有不确定数据。保留已知小计并说明覆盖缺口。MISSING_FULL_SAMPLE 表示没有观测到满额。VERIFY_PRICES 表示需要复核价表。禁止为消除错误而改写历史。

遇到 TOKEN_MONITOR_REQUIRED、TOKEN_MONITOR_INCOMPATIBLE、BAD_LOCAL_PLAN、BAD_LOCAL_FEE 或 HISTORY_UNAVAILABLE 时，按 [安装与配置](../references/setup.md) 检查源码、设置和历史目录。
