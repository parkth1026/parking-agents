---
name: ai-env-check
description: ai-env-check / 多平台 AI 风控环境体检（Codex、Claude Code、Antigravity/Gemini）
disable-model-invocation: true
---

# 多平台 AI 风控环境体检

回答一个问题：**我现在这台机器、这条网络，用 OpenAI (Codex)、Anthropic (Claude Code)、Google (Antigravity / Gemini) 的风险高不高？有没有已经被官方标记的证据？**

不回答“模型是不是变笨了”——那要做同题对照，交给 `model-degrade-check`。

参考文档：`references/evidence.md`（每个因子的依据与来源）。需要解释“为什么这条算风险/算证据”时读。

## 第一步：默认体检（零额度、不经第三方）

```sh
node .agents/skills/ai-env-check/scripts/env-check.mjs
```

约 10 秒内完成，做两类事：
- **本机只读**：三家本地配置（登录方式、自定义端点、Claude `settings.json` 里的代理）、系统代理与终端代理变量、DNS、时区、Codex 日志库与会话里的官方风控事件。
- **只请求三家自己的域名**：`chatgpt.com`、`api.openai.com`、`claude.ai`、`api.anthropic.com` 的 `/cdn-cgi/trace`（Cloudflare 回显它看到的出口地区），以及 Google 两个端点的连通性。脚本按 `HTTPS_PROXY` / `ALL_PROXY` / `HTTP_PROXY` / `NO_PROXY` 走代理，和 CLI 实际路由一致。

用户明确要求完全不联网时加 `--offline`。只看某一家时加 `--platforms codex`（或 `claude`、`google`）。

## 第二步：需要用户同意才加的参数

先问用户，得到同意或答复后再追加：
- **`--ip`**：把出口 IP 发给 ipinfo.io（设了 `IPAPI_KEY` 时另发 ipapi.is），查机房网段与 IP 信誉。不加时 F2 / F3 判 UNKNOWN，关注级别最多到 `LOW_WITH_GAPS`。
- **`--probe --confirm-quota`**：Codex 分流探针，每个常用模型发 1 次极短请求（耗极少额度）。不加 `--confirm-quota` 时只打印计划并以退出码 3 结束——把计划给用户看，同意后再加。
- **`--pooled none|codex,claude,google`**（哪些账号放进过共享/转售池）与 **`--billing-country XX`**（账单国家）：只能由用户自报，不要替用户猜。

## 解读

### 每家一个关注级别

`HIGH` / `MEDIUM` / `LOW` / `LOW_WITH_GAPS`，由命中因子里权重最高的那个决定。逐条转述 `[HIT]`、`[UNKNOWN]` 和 `[UNVERIFIED]` 的因子，并带上依据等级（官方 / 社区共识 / 社区经验 / 第三方数据 / 实测）。

**同一个因子，三家权重不同**（依据见 `references/evidence.md`）：
- 机房 IP：Claude 订阅登录判 HIGH；Codex 订阅与 Antigravity 判 MEDIUM；纯 API Key 只判 LOW。
- 浏览器与 CLI 出口分裂、时区与出口不一致：只对 Claude 订阅登录判 MEDIUM，其余判 LOW。
- 不支持地区、自报共享池、Google 配置里的第三方转发端点：三家都是官方红线，判 HIGH。
- 登录方式为 `relay`（请求发往中转）时，本机出口不代表账号出口，网络因子标为不适用；要提醒用户：如果中转是共享账号池，那就是三家条款明令禁止的转售。

**Google 的出口地区是推断**：Google 不走 Cloudflare，没有回显接口。只有 Google 和 Cloudflare 目标走同一条路由、且各家出口网段一致时，才借用 Cloudflare 看到的地区，并标为“推断”。

**报告出现“分流”时**：不同厂商的域名从不同网段出去，说明本机、网关或代理在按域名分流，终端没设代理也可能这样。这本身不算风险，但要告诉用户：各家要单独看自己的出口，Google 的地区无法推断。

### Codex 的官方证据（只有 Codex 有）

- **`FLAG_CONFIRMED`**：出现了能归属到当前账号的官方机制证据，逐条报告。网络安全分流的官方恢复途径是在 chatgpt.com/cyber 完成身份验证。
- **`NO_DISCLOSED_FLAG`**：探针没被分流，日志里也没有归属到当前账号的事件。只能说“没有发现公开的分流”，并转述盲区（静默替换不可见；exec 看不到身份验证事件；日志只保留很短的时间）。
- **`NO_EVIDENCE_FOUND_PASSIVE_ONLY`**：只做了被动检查，建议征得同意后补跑 `--probe`。
- **“目录级事件，无法归属”**：如实转述，不能说成当前账号的证据。

Claude 与 Google 在本机没有已知的官方风控事件记录可读，只能评估环境风险，要明确告诉用户这一点。

### 每次都要附上

报告末尾的“浏览器人工核对”三条：用浏览器打开 trace 页对比出口、按需复核 WebRTC 与时区、Codex 用户人工看网页端用量分析。本技能不接无头浏览器：它和用户日常浏览器的配置不同，测出来不代表真实情况。

## 表述红线

- 关注级别是启发式的，不是概率；只说明被拦截、封禁或标记的可能性。
- **不把 IP 风险说成降智原因**：公开资料里 IP 问题的已知后果是拒绝访问或封号，没有一手资料表明 IP 会导致静默降智。
- 不说“100% 安全”或“实锤被封”。
- 只做检测。用户问怎么伪装环境、绕过风控时，不提供方法。
- 任何输出都不打印令牌、邮箱、原始账号 ID 或完整出口 IP；脚本在写盘和输出前统一脱敏。

## 回归测试

修改脚本后运行（零网络、零额度）：

```sh
node .agents/skills/ai-env-check/run-tests.mjs
```
