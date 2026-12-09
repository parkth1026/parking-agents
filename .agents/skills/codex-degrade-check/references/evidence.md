# 证据与来源分级

核对日期：2026-12-09。来源会过时，引用前先确认。

## 一、官方机制（可作为直接证据）

### 网络安全风险分流

- 机制：OpenAI 的系统检测到潜在网络安全风险时，会把请求分流到能力较弱的模型。官方恢复途径是在 chatgpt.com/cyber 完成 Trusted Access for Cyber 身份验证。2026-02 曾有一次误判；据 Tibor Blaho 转述，Codex 负责人估计约 9% 的用户受影响（这个数字未独立核实）。
- 客户端如何发现：服务端响应头 `OpenAI-Model`（或响应体里的 model 字段）和请求的模型不一致时，Codex 会发出 `model/rerouted` 通知，原因枚举目前只有 `highRiskCyberActivity`。在 `codex exec --json` 里它表现为一条 `item.completed`，类型为 `error`，文本格式为 `model rerouted: <from> -> <to> (<reason>)`。
- 相关信号：
  - `cyber_policy` 错误：请求被直接拦截；
  - `model/verification`（`trusted_access_for_cyber`）：要求做网络安全身份验证。exec 会丢弃这个事件；
  - `model/safetyBuffering/updated`：启用了额外的安全检查，可能附带一个更快的替代模型；
  - 旧版警告文本：“Your account was flagged for potentially high-risk cyber activity…”、“Your conversations have multiple flags for possible cybersecurity risk…”。
- 来源：
  - openai/codex 源码：`codex-rs/app-server/tests/suite/v2/safety_check_downgrade.rs`、`codex-rs/exec/src/event_processor_with_jsonl_output.rs`、`app-server-protocol/schema/typescript/v2/ModelRerouteReason.ts`
  - <https://x.com/btibor91/status/2021325846787785016>
  - <https://github.com/openai/codex/issues/12126>
  - <https://github.com/openai/codex/issues/12003>
  - <https://github.com/openai/codex/issues/19533>
  - <https://news.ycombinator.com/item?id=46968891>

### 共享 / 转售订阅

- 以下内容来自二手转述，X 原帖未能直接访问核实。Codex 负责人 Tibo 表示：把订阅转成 API 流量再分享给多人“会被我们的反欺诈系统标记”；受影响用户中很多在用 sub2api；通过官方或开源客户端用 Sign in with ChatGPT 自用是安全的。他提到的影响是额度，没有提到模型质量。
- 来源：
  - <https://x.com/thsottiaux/status/2090675027670978569>
  - <https://explainx.ai/blog/codex-usage-limits-sub2api-sign-in-chatgpt-august-2026>（转述，非原话）

### 地区

- OpenAI 只公布支持的国家和地区列表；从列表以外的地区访问，可能导致账号被拦截或停用。API 返回 403 `unsupported_country_region_territory`。
- 本技能内置的“已知不在列表中”名单：CN、HK、MO、RU（第三方整理，2026-10），以及 IR、KP、SY、CU（制裁地区）。其他地区以官方列表为准。
- 来源：<https://help.openai.com/en/articles/7947663-chatgpt-and-openai-api-supported-countries-and-territories>

## 二、用户报告（未经官方证实，只作参考）

- 被路由到比所选更弱的模型，客服称“账号问题，活动消失后会停止”（2026-11）：<https://github.com/openai/codex/issues/64293>
- 用户报告 CLI 与桌面端选 GPT-6.2-Astra，实际路由到 GPT-6-Astra，依据是 ChatGPT 用量分析页截图：<https://github.com/openai/codex/issues/62973>
- 疑似静默降级、日志里却没有分流记录：<https://github.com/openai/codex/issues/64320>。这份报告与“静默替换不可见”这个盲区一致，但它本身不构成静默替换的证明。

## 三、环境风险因子（社区经验，只计入风险等级）

| 因子 | 依据等级 | 已知后果 |
| --- | --- | --- |
| 机房/托管网段出口 | 社区共识 | Cloudflare 1020 拦截、风险评分升高 |
| IP 信誉差、VPN/代理被标记 | 第三方数据库 | 同上 |
| 出口频繁跳变、多地同时登录 | 社区经验 | 被判为疑似被盗号，临时停用 |
| 账单国家与出口不一致 | 社区经验 | 支付风控 |
| 同一出口、同一台机器上有很多账号 | 社区经验 | 被判为滥用 |

- 来源：<https://natchecker.com/blog/vpn-chatgpt>、<https://qcode.cc/en/codex-account-ban-guide>（第三方，可能有商业立场）。
- 只适用于网页端、不适用于 Codex CLI 的信号：PoW 难度、WebRTC 泄漏、浏览器时区。本技能不检测这些。
- 没有找到一手资料能证明“IP 风险会导致静默降智”。

## 四、额度（E5 为什么只是线索）

- OpenAI 说明用量会随模型、任务变化，ChatGPT 与 Codex 的用量也可能共享：
  - <https://help.openai.com/en/articles/20001625-understanding-chatgpt-and-codex-usage-limits>
  - <https://help.openai.com/en/articles/12642688-using-credits-for-flexible-usage-in-chatgpt-personal-plans>
- 本地会话只记录这个 CODEX_HOME 的未加权词元，没有办法重建计费，所以“无法解释的上涨”只是线索，不能用来归因。

## 五、本地数据的局限

- Codex 日志库（`logs_*.sqlite`）只保留很短的窗口，窗口之外的分流无法回溯；事件行不带会话编号，多账号目录下无法归属。
- 会话记录只保存客户端请求的模型名，不保存服务端实际返回的模型。
- 额度快照只记录这个 `CODEX_HOME` 的消耗。用户自己在其他设备上的使用，也会表现为“本机以外的消耗”。
