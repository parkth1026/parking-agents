# design: ai-env-check

## 意图与触发场景

用户想知道：现在这台机器、这条网络用 OpenAI (Codex)、Anthropic (Claude Code)、Google (Antigravity / Gemini) 风险高不高，以及有没有已经被官方标记的证据。技能给每家一个按依据分级的关注级别，Codex 另给官方证据判决。“是否变笨”不在本技能范围，交给 `model-degrade-check`。

- 触发模式：手动专用（双开关：`SKILL.md` `disable-model-invocation: true` + `agents/openai.yaml` `allow_implicit_invocation: false`）。`--ip` 会把出口 IP 发给第三方，`--probe` 消耗额度，必须由用户显式调用。
- 期望产出：终端摘要 + 完整 JSON 报告；每家逐条列出因子的状态、依据等级与权重，附浏览器人工核对指引。

## 设计取舍

- **从 codex-degrade-check 拆出来**（#179 → #213）：环境风控和降智检测是两个问题，节奏不同；旧版 E5 额度反推信噪比太低，已删除。
- **直接问各家自己的域名**：Node 22.21 之前内置 https 不读代理变量，只问 ipinfo.io 又会被分流规则骗过。改为零依赖代理传输层（HTTP CONNECT / SOCKS5 / SOCKS5h）+ 各家 `/cdn-cgi/trace`。这是第一方请求、零额度，所以默认开启；第三方信誉查询仍需 `--ip`。
- **同一因子按厂商 × 登录方式定权重**：机房 IP 对 Claude 订阅是 HIGH，对 Codex 订阅 / Antigravity 是 MEDIUM，对 API Key 只是 LOW；中转模式下网络因子不适用。依据见 `references/evidence.md`。
- **证据与风险分层**：只有 Codex 有能归属到当前账号的官方事件（迁移旧实现：日志按活跃会话归属，用户粘贴文本只记疑似）。Claude 与 Google 明说“本机无官方事件可读”，不编造证据。
- **Google 地区只做推断**：Google 不走 Cloudflare；只有和 Cloudflare 目标同路由、且各家出口网段一致时才借用其视角，并标注“推断”。实机发现：终端没设代理时，chatgpt.com 和 claude.ai 仍从两个不同网段出去（网关按域名分流），所以“同路由”不等于“同出口”，必须再比网段。
- **纯命令行，不接无头浏览器**：无头浏览器的配置和用户日常浏览器不同，测出来不代表真实情况；改为报告内人工核对指引。
- **出口历史只存地区与网段前缀哈希**，不存 IP；每次联网运行自动记一条，用于判断跳变。
- **统一脱敏**：所有写盘与终端输出过同一个函数，覆盖 JWT、API Key（sk- / AIza）、Bearer、邮箱、公网 IPv4/IPv6、URL 内凭据和本机登记的凭据值；回环与私网地址保留，便于判断代理指向本机。

## 验收条件

| 编号 | 条件 | 类型 |
| --- | --- | --- |
| AC-1 | 手动专用双开关齐全 | script |
| AC-2 | 代理变量解析正确：HTTPS_PROXY → ALL_PROXY → HTTP_PROXY 优先级、小写优先、NO_PROXY 后缀与端口匹配；HTTP CONNECT 与 SOCKS5/5h（含用户名密码）隧道能用本地假代理打通；socks5 本机解析、socks5h 远端解析 | script |
| AC-3 | Codex 日志与会话事件按账号归属，多账号时不归给当前账号；助手正文与用户粘贴文本不算证据；结论附带盲区；探针输出能识别分流 | script |
| AC-4 | 三家本地配置识别登录方式（oauth / api_key / relay / cloud）；Claude settings.json 里的代理覆盖终端变量参与探测；Google 配置中的非官方端点判 HIGH | script |
| AC-5 | 风险权重按厂商 × 登录方式区分（机房 IP：Claude 订阅 HIGH、Codex 订阅 MEDIUM、API Key LOW）；不支持地区与自报共享池判 HIGH；中转模式网络因子不适用；未查询项判 UNKNOWN，关注级别最多 LOW_WITH_GAPS | script |
| AC-6 | `--ip` 之外不向第三方发包；`--probe` 未加 `--confirm-quota` 时只打印计划并以退出码 3 结束，且发生在任何联网之前；`--offline` 不联网；非法参数早失败 | script |
| AC-7 | 报告、终端输出与状态文件不含令牌、邮箱、原始账号 ID 或完整出口 IP | script |
| AC-8 | 报告不出现 E5 / 额度反推；说明里声明关注级别不是降智证据 | script |

## 迭代记录
<!-- 行格式: | 日期 | 改了什么一句 | 本轮 vs 上轮 won/lost/tie | 拆分建议结论(如有) |；只追加不回改 -->
| 日期 | 改了什么 | 轮次结果 | 拆分建议 |
| --- | --- | --- | --- |
| 2026-12-09 | 首版：从 codex-degrade-check 拆出环境风控部分，扩到三家；零依赖代理传输 + 各家 trace 真实出口；按厂商 × 登录方式分权重；删除 E5；同路由不同网段时检出分流、不再推断 Google 地区 | run-tests 71/71；本机默认模式约 4 秒、报告无完整 IP；未跑输出评测（#217） | 已拆分：降智检测归 model-degrade-check |
