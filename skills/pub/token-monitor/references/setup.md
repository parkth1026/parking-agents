# 安装与配置

## 准备依赖

1. 复制完整技能目录。使用 Node.js 24，已验证 24.19.0。进入技能目录。
2. 运行 `node run-tests.mjs`。合成测试使用临时目录。核算与报表子进程只继承测试需要的环境变量。Node 文件读取权限限于技能、临时目录和指定源码。`--home` 模式下，Antigravity 会话发现忽略宿主环境指定的目录。
3. 核算时指定可信 Token Monitor 源码根目录。可用 `--monitor` 或环境变量 `TOKEN_MONITOR_ROOT`。桌面应用的数据目录与源码目录分开。脚本会执行该源码中的模块。
4. 用 `node run-tests.mjs --monitor "$tm"` 运行第二套自测。已验证 Token Monitor 0.110.0，提交 09dbb4fb。要检查其他版本，先用本地合成记录验证。在没有源码时只查价格。
5. 获取同一账号的周采样与本机用量记录。首次安装不会自动补齐历史。仅有一张非满额截图时无法验证周期曾为满额。

源码需要提供 `src/shared` 内的 hashKey、limits/usageItems，以及 providers 下的 codex/auth、codex/localUsageStore、claude/paths 和 antigravity/acpPaths。压缩日志还需 codex/transcript。配额历史需要 `src/electron/limits/historyIdentity`。详见 [数据来源](../scripts/README.md#数据来源)。

## 设置本机订阅

1. 初始状态无需配置，默认不写历史。在本机核算目标账号，保留 JSON 作为进程变量。
2. 需要持久化时，参考 [配置模板](../config/settings.example.json) 在用户主目录下创建 `.config/token-monitor-skill/settings.json`。保留已有账号。不要将配置或数据库复制到技能目录。
3. 将模板的占位键替换为核算结果中的 accountRef。该值由平台、用户与工作区或平台账号键派生，可关联多次采样。仅供本机使用，不公开。
4. 可选的 plan 值为 claude-pro、codex-pro-200 和 agy-ultra-20x。其他套餐省略 plan。monthlyUSD 为确认的月费。年付按实付除以 12。省略金额时可以采用价表已核实的月价。明确设为 null 时不使用公开价。
5. 需要历史时仅对目标账号设置 `history: true`。本机目录和数据库须可写。配置文件只允许当前用户访问。

## 查询和维护历史

周核算成功且见过满额时，在本机配置目录的 cycles.sqlite 中写入聚合数据。它记录账号引用、池、重置时间、采样时刻、用量、模型、单价版本和观察结果。每个账号的每个池每周期最多一行，只有更新的采样才能替换。不会保存消息、邮箱、日志路径、凭据或会话 ID。

周报列出最近八个已结束周期的最后有效采样。采样可能早于重置，不代表周期末实耗。换价表后按价格版本分组。没有历史时从首次有效采样开始。关闭开关仅停止后续读写。

指定 `--no-history`、`--as-of`、导入快照或查询 5 小时池时，跳过历史读写。历史访问失败不影响当次核算。没有定时任务。

## 维护价表

从 [计价依据](README.md) 逐项核对输入、缓存、输出与长文本阈值。核实日期和有效期后，用 `--prices` 或环境变量 `TOKEN_MONITOR_PRICES` 指向新文件。核算和报表要用同一份价表。脚本校验日期和费率摘要。只改截止日期无法核实价格。

内置价格快照的复核截止日期为 2027-01-12。Google 公告届时改变 Gemini 4 缓存写入价格。在日志能区分缓存写入前，不把未知写入算作免费。
