# 依据与来源分级

核对日期：2026-12-09。来源会过时，引用前先确认。依据等级：**官方**（厂商条款或源码）> **社区共识**（多方独立报告一致）> **社区经验**（少量报告）> **第三方数据**（IP 库等商业数据源）。**实测**指本次运行直接观察到的结果。

## 一、官方机制（Codex 可作为直接证据）

- **网络安全风险分流**：OpenAI 检测到潜在网络安全风险时，把请求分流到较弱的模型。官方恢复途径是在 chatgpt.com/cyber 完成 Trusted Access for Cyber 身份验证。
  - 客户端发现方式：服务端返回的模型和请求的不一致时，Codex 发出 `model/rerouted`（原因枚举目前只有 `highRiskCyberActivity`）；exec 里表现为 `item.completed` / `error`，文本 `model rerouted: <from> -> <to> (<reason>)`。
  - 相关信号：`cyber_policy` 拦截；`model/verification`（`trusted_access_for_cyber`，exec 会丢弃）；`model/safetyBuffering/updated`。
  - 来源：openai/codex 源码 `codex-rs/app-server/tests/suite/v2/safety_check_downgrade.rs`、`codex-rs/exec/src/event_processor_with_jsonl_output.rs`；app-server v2 schema（本机 codex-cli 0.174.0 `app-server generate-json-schema` 导出核对）；<https://github.com/openai/codex/issues/12126>。
- **Claude 与 Google 没有等价的本地事件**：两家 CLI 本机没有已知的、能表明“账号被标记”的官方事件记录，所以本技能对它们只评估环境风险。

## 二、三家共同的官方红线（判 HIGH）

| 红线 | OpenAI | Anthropic | Google |
| --- | --- | --- | --- |
| 从不支持地区访问 | [支持国家列表](https://help.openai.com/en/articles/7947663-chatgpt-and-openai-api-supported-countries-and-territories)；API 返回 403 `unsupported_country_region_territory` | [Supported countries](https://www.anthropic.com/supported-countries)；条款按“人所在地、公司总部、控股方”三层限制，不只看 IP | [Gemini API available regions](https://ai.google.dev/gemini-api/docs/available-regions)；香港不在 Gemini API 列表内 |
| 共享 / 转售账号 | Codex 负责人表示把订阅转成 API 分享给多人会被反欺诈系统标记（二手转述） | 使用条款禁止共享账号 | Antigravity 条款与 FAQ 禁止把一个订阅给多人用 |
| 把订阅登录态接入第三方转发 | — | — | Antigravity 条款与 FAQ（2026 更新）：禁止把 Antigravity OAuth 令牌接入第三方软件或模型代理；允许通过 ACP、`agy -p` 无头模式、作为子代理调用未修改的官方程序。违规只封 Antigravity / Gemini CLI，不影响整个 Google 账号，有一次申诉机会（InfoWorld、flaviocopes 等报道；官方链接待补） |

内置“已知不支持”名单：CN、HK、MO、RU、BY、IR、KP、SY、CU。内置“已抽查支持”名单：US、CA、GB、DE、FR、NL、JP、KR、SG、AU、TW。两份名单之外的地区判“未核实”，提示用户对照官方列表。

## 三、按厂商区分权重的环境因子

| 因子 | 依据等级 | Claude 订阅 | Codex 订阅 / Antigravity | 纯 API Key | 已知后果 |
| --- | --- | --- | --- | --- | --- |
| 机房 / 托管网段出口 | 社区共识 | HIGH | MEDIUM | LOW | Cloudflare 1020 拦截、风险评分升高；Claude 订阅用户封号报告最集中 |
| IP 被标记为 VPN / 代理 / 滥用 | 第三方数据 | MEDIUM | MEDIUM | LOW | 同上 |
| 出口频繁跳变（30 天内跨地区或网段切换 ≥3 次） | 社区经验 | MEDIUM | MEDIUM | LOW | 被当成疑似盗号，临时停用 |
| 浏览器与 CLI 出口分裂（OAuth 在浏览器、推理在 CLI） | 社区经验 | MEDIUM | LOW | LOW | 同一会话两个出口，等同跳变 |
| 时区与出口地区不一致 | 社区经验 | MEDIUM | LOW | LOW | 浏览器会暴露时区；CLI 是否上报未核实 |
| IPv4 / IPv6 出口不一致 | 社区经验 | MEDIUM | MEDIUM | MEDIUM | 系统优先 IPv6 时从另一地区出去 |
| socks5（不带 h）本机解析 DNS | 社区经验 | LOW | LOW | LOW | DNS 查询暴露真实网络 |
| 账单国家与出口不一致 | 社区经验 | MEDIUM | MEDIUM | MEDIUM | 支付风控 |
| 本机近 30 天 ≥3 个 Codex 账号 | 社区经验 | — | MEDIUM | — | 被判为滥用 |

- 来源：<https://natchecker.com/blog/vpn-chatgpt>、<https://qcode.cc/en/codex-account-ban-guide>（第三方，可能有商业立场）；checkcc.org 一类 Claude 环境检测站的检查项。
- **没有一手资料证明“IP 风险会导致静默降智”**。Anthropic 公开的两次质量事故（2025-09 基础设施 bug；2026-04 Claude Code 默认推理档位由 high 调为 medium，叠加思考链清除 bug）都和用户环境无关：环境干净也可能遇到降智。
- PoW 难度、WebRTC 泄漏、浏览器时区只适用于网页端，不适用于 Codex CLI。本技能不检测这些，只在报告末尾提示人工复核。

## 四、为什么这样测出口

- Node 22.21 之前，内置 `https` 不读代理环境变量（本机 Node 22.15.1 实测 `--use-env-proxy` 报 bad option，也没有 `undici`）。旧版直接 `https.get("https://ipinfo.io/json")` 测到的可能不是 CLI 真正的出口。
- 规则代理可能让 ipinfo.io 和 chatgpt.com 走不同的出口，所以直接请求各家自己的域名：`/cdn-cgi/trace` 由 Cloudflare 回显它看到的 `ip` / `loc` / `colo`。这是第一方请求，平时用 CLI 时厂商本来就能看到这个 IP。
- Claude Code 的 `settings.json` `env` 会注入 Claude 进程，里面的代理变量会让 Claude 流量走和终端不同的出口，所以 Anthropic 目标按合并后的变量探测。
- 本机解析 `chatgpt.com` 得到 198.18.0.0/15，是 Clash / Mihomo 一类 fake-ip（TUN 接管）的特征：这时系统代理关着、终端也没有变量，流量仍然走代理。

## 五、本地数据的局限

- Codex 日志库只保留很短的窗口；事件行不带会话编号，多账号目录下无法归属。
- Google 没有出口回显接口，地区只能在同路由时借用 Cloudflare 视角推断。
- 系统代理只读 Windows 注册表与 macOS `scutil`；Linux 桌面代理设置分散，只看环境变量。

## 六、额度线索（E5 为什么只是线索）

- OpenAI 说明用量会随模型、任务变化，ChatGPT 与 Codex 的用量也可能共享：
  - <https://help.openai.com/en/articles/20001625-understanding-chatgpt-and-codex-usage-limits>
  - <https://help.openai.com/en/articles/12642688-using-credits-for-flexible-usage-in-chatgpt-personal-plans>
- 本地会话只记录这个 CODEX_HOME 的未加权词元，没有办法重建计费，所以“无法解释的上涨”只是线索，不能用来归因。
- 判定规则在技能根目录的 `scripts/env/lib-codex.mjs`（`analyzeQuota`）：只取 `window_minutes = 10080` 的周窗口，重复快照去重；每个套餐至少有 3 个单一套餐、本机消耗 ≥ 2M 词元的窗口才建立基线；跨套餐的窗口不判断；上涨 ≥ 10 个百分点且超过基线应涨量的 3 倍才记入 `unexplained`。
- 线索只写进 `codexEvidence.notes`，不进证据层判决，也不改变关注级别。共享池（F10）只认用户自报。
