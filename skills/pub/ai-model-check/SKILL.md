---
name: ai-model-check
disable-model-invocation: true
description: ai-model-check / AI 账号与模型体检（模型身份、降智检测、风控环境）
---

# AI 账号与模型体检

账号“不对劲”是三件不同的事，各交给一个模块。

在用户的项目目录（当前工作目录）运行命令，`<技能目录>` 换成本文件所在目录的绝对路径。不要 `cd` 进技能目录：报告按当前工作目录落盘，写进已安装的技能副本会被安装器当成本地改动，之后的更新与卸载会跳过它。

| 要回答的问题 | 模块 | 命令 | 额度 |
| --- | --- | --- | --- |
| 请求的模型是否就是实际服务的模型 | 身份核对 | `node <技能目录>/scripts/identity/identity-check.mjs` | `list` / `plan` 零额度；`run` 耗额度 |
| 账号有没有被风控标记？环境风险高不高 | 环境体检 | `node <技能目录>/scripts/environment/env-check.mjs` | 默认零额度；`--ip`、`--probe` 需用户同意 |
| 账号是不是变笨了 | 降智检测 | `node <技能目录>/scripts/degrade/degrade-check.mjs` | `history` 零额度；`calibrate`、`sentinel`、`compare` 耗额度 |

用户只说“感觉不对”时，先跑三条零额度命令再决定深入哪一项：身份核对 `list`、环境体检默认模式、降智检测 `history`。

## 共同规则

1. **手动专用**。现场命令消耗额度、读取登录凭据，身份核对还会经 npx 下载第三方工具。用户没有点名本技能就不运行。
2. **先计划后执行**。会发真实请求的命令不带 `--confirm-quota` 时只打印计划，以退出码 3 结束，不发任何请求。把计划交给用户看：目标账号、模型、请求数、副作用。得到同意后再加 `--confirm-quota` 重跑。
3. **统一脱敏**。终端、报告、状态文件都不打印令牌、邮箱、原始账号 ID、完整出口 IP。账号只显示 8 位哈希标签；出口历史只存地区与网段前缀哈希。向用户转述时照此办理，不补全。
4. **统一落盘**。报告写到 `<当前工作目录>/artifacts/ai-model-check/<UTC 时间>/`，文件名是 `identity.json`、`env.json` 或降智检测的子命令名。状态写到 `~/.ai-model-check`（环境变量 `AI_MODEL_CHECK_STATE`）。`--out`、`--state-dir` 可以改。
5. **写明适用范围**。每次报告都写快照时间（UTC）、测的是哪个账号与模型、请求数与副作用。路由按请求决定，结论只代表测过的那个时刻。

## 模块边界

每个模块只回答自己的问题。报告结论时把盲区一并说明，并指出该用哪个模块。

| 模块 | 看不到什么 | 该用谁 |
| --- | --- | --- |
| 环境体检 | 服务端连响应头一起改写的静默替换。客户端发现不了这种分流 | 身份核对：用指纹比对请求的模型与实际服务的模型 |
| 身份核对 | 同一个模型变笨。指纹只回答“输出最像哪个模型”；请求的模型没被换时，它一直是 `MATCH` | 降智检测：做同题配对实验 |
| 降智检测 | 请求的模型被换成别的模型。配对实验只说明待测侧表现更差，分不清是换模还是同模型降级 | 身份核对：先确认身份，再解读配对结果 |

## 一、身份核对：请求的模型是否就是实际服务的模型

响应里的 `model` 字段和客户端界面都会原样回显请求的模型名。账号被整体路由到更小的模型时，这里看不出任何异常。脚本用三路信号把“请求的模型”和“实际服务的模型”分开核对。

### 确定目标（零额度）

```sh
# 列出本机发现的 Codex 账号目录与各自目录里的模型；账号只显示 8 位哈希标签
node <技能目录>/scripts/identity/identity-check.mjs list

# 打印请求计划：目标账号、模型、每一步会发多少请求、外部工具是否就绪
node <技能目录>/scripts/identity/identity-check.mjs plan --codex-home <账号目录> --model <slug|all> [--control-codex-home <对照目录>]
```

`plan` 不发任何请求。先把它交给用户看：指纹每个样本约一千多个输出词元。

目标不是 Codex 时改用 api 适配器（只做指纹）：`--api responses|chatcompletion|message|gemini --base-url <url> --model <slug>`。密钥放在环境变量里，用 `--api-key-env <变量名>` 指定。

### 用户同意后执行

```sh
node <技能目录>/scripts/identity/identity-check.mjs run <同 plan 的参数> --confirm-quota
```

三个步骤可以这样取舍：

- `--steps capability,fingerprint,cost`（codex 缺省全做）。只想快速核对身份时用 `--steps fingerprint`。
- `--rounds 2 --samples 3`（缺省）。判决不确定时加轮次。
- `--model all` 测目录里全部可见模型，`--include-hidden` 连隐藏模型一起测。怀疑整个账号被路由时用。

统计指纹经 npx 调用 `lmfpd`（Dubias），首次运行需要联网下载。codex 适配器还会用原生 `codex.exe` 跑 `codex exec`，每个样本一个独立会话，rollout 会写进该账号的 `sessions/`。Orca 托管的账号目录里，`sessions` 是指向 `~/.codex/sessions` 的链接，所有账号共用一份历史：2 轮 × 3 样本就是 6 条会话记录，每个约 140 KB，报告时要告诉用户。

### 解读结果

**身份判决只看指纹**，四种取值：

| 判决 | 条件 | 怎么说 |
| --- | --- | --- |
| `MATCH` | 每个整轮（≥ 3 个有效样本）的判定都是请求的模型；没有整轮概率时，全部有效样本都指向它 | “没有发现换模证据”，附置信等级 |
| `SUBSTITUTED` | 全部有效样本指向同一个别的谱系的模型，且至少一整轮校准概率 ≥ 0.99 | “实际服务的是 `<servedBy>`”，附有效样本数与概率 |
| `INCONCLUSIVE` | 其余情况：没有有效样本、样本分裂、同系列版本差异、证据不够 | 只能说“未判定”，建议加 `--rounds` 复测 |
| `MODEL_UNAVAILABLE` | 后端以 `model_not_found` 拒绝该模型 | “这个账号现在用不了这个模型”。请求没有进入路由。处置是核对账号权限与登录状态、用 `list` 看这个账号目录现在还有哪些模型，不是加轮次复测 |

“谱系”指去掉版本号后的模型名。`gpt-6.2-astra` 与 `gpt-6.3-astra` 同谱系，单个样本翻到同谱系兄弟不算矛盾。

**疑似标记**（`suspicion`）只给方向，不改判决，报告时一并转述：

- `SUBSTITUTED_SUSPECTED`：至少 2 个有效样本都指向同一个别的模型，但证据不够正式判定。按“疑似被替换”处理，复测。
- `PARTIAL_SUBSTITUTION_SUSPECTED`：少数样本指向别的谱系，或样本在请求的模型与别的模型之间分裂。可能是按请求分流，复测并对照开销差分。

- 置信等级按各整轮校准概率的最低值分：≥ 0.99 `high`，≥ 0.9 `moderate`，其余 `low`。有效样本不足 3 个时没有校准概率，记 `none`。
- 概率是参照库 84 个模型内的相对值，不是“真实身份的概率”。请求的模型不在库里时，只能看最接近的是谁。
- 指纹走 `codex exec`，带着账号自己的系统提示词和配置；lmfpd 自己声明这不算受控的 bare-API 样本。

**能力差分**只作旁证，用来给 `MATCH` 挑矛盾：

- `PRESENT` / `MISSING`：服务方具备 / 缺少请求模型声明的能力（目前是音频输入）。
- `NOT_APPLICABLE`：目录里这个模型本来就不声明该能力，不发探针。
- `REQUEST_INVALID`：请求体被拒。这是请求格式问题，不是模型信号。
- `AUTH_FAILED`：登录失效，或令牌被服务端吊销。在这个账号目录下重新登录后复测。
- `MODEL_UNAVAILABLE`：后端返回 400 `model_not_found`，这个账号已不能用该模型。这不是换模信号，身份判决同样记 `MODEL_UNAVAILABLE`。

**开销差分**必须有对照账号才能解读：`TOKENS_HIGHER` 表示待测账号在同一题、同一档位下推理词元明显更多。没有对照账号时记 `NO_CONTROL`，报告里要写出“这个账号没有开销差分（缺对照）”，不写成“开销正常”。

### 写报告

每个账号固定写这四行，顺序不变。判决句只列指纹证据；旁证与缺失信号各占一行，不并进判决句：

1. **判决**：判决值 + 实际服务模型（`SUBSTITUTED` 时）+ 置信等级，依据只写有效样本数与整轮校准概率。
2. **旁证**：能力差分、开销差分的取值，各一句。写明它们是旁证，不是判决依据。
3. **缺失或冲突**：没做的信号和原因（缺对照、目录未声明、全部超时），以及 `MATCH` 且 `MISSING` 的冲突。没有就写“无”。
4. **处置**：现在能不能继续用这个账号跑依赖该模型的任务，下一步做什么。`INCONCLUSIVE` 与带疑似标记的写“加 `--rounds` 复测到至少 3 个有效样本”；`MODEL_UNAVAILABLE` 写“核对权限与登录后用 `list` 看目录”。

**冲突**：`MATCH` 却 `MISSING` 时报告里会列出冲突。复测后再下结论，不要只报其中一个。

## 二、环境体检：有没有被风控标记、环境风险高不高

回答一个问题：这台机器、这条网络，用 OpenAI (Codex)、Anthropic (Claude Code)、Google (Antigravity / Gemini) 的风险高不高，有没有已经被官方标记的证据。

### 默认体检（零额度、不经第三方）

```sh
node <技能目录>/scripts/environment/env-check.mjs
```

约 10 秒内完成，做三类事：

- **本机只读**：三家本地配置（登录方式、自定义端点、Claude `settings.json` 里的代理）、系统代理与终端代理变量、DNS、时区、Codex 日志库与会话里的官方风控事件、E5 周额度线索。
- **只请求三家自己的域名**：`chatgpt.com`、`api.openai.com`、`claude.ai`、`api.anthropic.com` 的 `/cdn-cgi/trace`（Cloudflare 回显它看到的出口地区），以及 Google 两个端点的连通性。脚本按 `HTTPS_PROXY` / `ALL_PROXY` / `HTTP_PROXY` / `NO_PROXY` 走代理，和 CLI 实际路由一致。
- **落盘**：每条出口记录只存地区与网段前缀哈希。至少 3 条、跨 3 天以上，才能判断出口是否频繁跳变。

用户明确要求完全不联网时加 `--offline`。只看某一家时加 `--platforms codex`（或 `claude`、`google`）。

### 需要用户同意或答复才加的参数

- **`--ip`**：把出口 IP 发给 ipinfo.io（设了 `IPAPI_KEY` 时另发 ipapi.is），查机房网段与 IP 信誉。不加时 F2 / F3 判 UNKNOWN，关注级别最多到 `LOW_WITH_GAPS`。
- **`--probe --confirm-quota`**：Codex 分流探针，每个常用模型发 1 次极短请求（耗极少额度）。不加 `--confirm-quota` 时只打印计划并以退出码 3 结束。
- **`--pooled none|codex,claude,google`**（哪些账号放进过共享 / 转售池）与 **`--billing-country XX`**（账单国家）：只能由用户自报，不要替用户猜。
- **`--account <8 位哈希>`**：换成会话记录里的另一个账号来看 Codex 官方证据与 E5 线索。哈希取自身份核对 `list` 的账号标签。它只读本机记录，零额度。这个目录里没有该账号的会话时，脚本以退出码 1 结束，先核对 `--codex-home`。探针只能用登录账号发请求，所以哈希不能和 `--probe` 同时用（`--account current` 可以）；要探针别的账号，把 `--codex-home` 指向那个账号的目录。

### 解读

**每家一个关注级别**。`HIGH` / `MEDIUM` / `LOW` / `LOW_WITH_GAPS`，由命中因子里权重最高的那个决定。逐条转述 `[HIT]`、`[UNKNOWN]` 和 `[UNVERIFIED]` 的因子，并带上依据等级（官方 / 社区共识 / 社区经验 / 第三方数据 / 实测）。

**同一个因子，三家权重不同**：

- 机房 IP：Claude 订阅登录判 HIGH；Codex 订阅与 Antigravity 判 MEDIUM；纯 API Key 只判 LOW。
- 浏览器与 CLI 出口分裂、时区与出口不一致：只对 Claude 订阅登录判 MEDIUM，其余判 LOW。
- 不支持地区、自报共享池、Google 配置里的第三方转发端点：三家都是官方红线，判 HIGH。
- 登录方式为 `relay`（请求发往中转）时，本机出口不代表账号出口，网络因子标为不适用。要提醒用户：如果中转是共享账号池，那就是三家条款明令禁止的转售。

**Google 的出口地区是推断**。Google 不走 Cloudflare，没有回显接口。只有 Google 和 Cloudflare 目标走同一条路由、且各家出口网段一致时，才借用 Cloudflare 看到的地区，并标为“推断”。

**报告出现“分流”时**：不同厂商的域名从不同网段出去，说明本机、网关或代理在按域名分流，终端没设代理也可能这样。这本身不算风险，但要告诉用户：各家要单独看自己的出口，Google 的地区无法推断。

**Codex 的官方证据**（只有 Codex 有）：

- **`FLAG_CONFIRMED`**：出现了能归属到所选账号的官方机制证据。逐条报告 `codexEvidence.confirmed`。网络安全分流的官方恢复途径是在 chatgpt.com/cyber 完成身份验证。
- **`NO_DISCLOSED_FLAG`**：探针没有被分流，日志窗口内也没有能归属到所选账号的事件。只能说“没有发现公开的分流”，并且必须转述 `codexEvidence.blindSpots` 里的三个盲区：静默替换不可见，要核对请求的模型是否就是实际服务的模型，用身份核对做指纹；exec 看不到身份验证事件；日志只保留很短的时间。
- **`NO_EVIDENCE_FOUND_PASSIVE_ONLY`**：只做了被动检查。建议征得同意后补跑 `--probe`。
- **“目录级事件，无法归属”**（`codexEvidence.notes`）：如实转述，不能说成所选账号的证据。

Claude 与 Google 在本机没有已知的官方风控事件记录可读，只能评估环境风险。要明确告诉用户这一点。

**额度线索（E5）**。报告的 `quota` 按周额度窗口列出上涨百分比与本机记录到的消耗。

- `quota.unexplained` 里的窗口只能说“本地数据无法解释的额度上涨”。
- 转述 `quota.caveats`：其他设备、云端任务和 ChatGPT 共享用量都不在本机记录里；未加权的词元不能精确反推额度；跨套餐的窗口不判断；每个套餐至少要有 3 个可用窗口才建立基线。
- 先问用户这些时段有没有在别处用过这个号，不能直接说成被共享。E5 只出现在 `codexEvidence.notes`，不是证据，也不改变关注级别：共享池只认用户自报。

**每次都要附上**报告末尾的“浏览器人工核对”三条：用浏览器打开 trace 页对比出口、按需复核 WebRTC 与时区、Codex 用户人工看网页端用量分析。本技能不接无头浏览器：它和用户日常浏览器的配置不同，测出来不代表真实情况。

## 三、降智检测：账号是不是变笨了

### 1. 零额度：历史统计（只产出线索）

```sh
node <技能目录>/scripts/degrade/degrade-check.mjs history
```

按账号 × 模型 × 推理档位，比较近期与参照期的推理词元分布，并列出混杂因素：套餐变化、客户端版本变化、工作内容不同。“近期”以该组最后一条记录为终点；标为陈旧的组，要说明它不代表现在。无论结果如何，都只能报告为“线索”。

### 2. 需要结论时：先标定，再测

```sh
# 1) 标定：同号 high 对 low（阳性对照）+ high 对 high（阴性对照），请求数 = 3 × items
node <技能目录>/scripts/degrade/degrade-check.mjs calibrate --model <slug> --items 6

# 2a) 哨兵：固定题组，定期跑或怀疑变笨时跑，自动与自己的首次记录同题配对
node <技能目录>/scripts/degrade/degrade-check.mjs sentinel --model <slug>

# 2b) 双号对照：传入参照账号的 CODEX_HOME，A/B 交替发请求
node <技能目录>/scripts/degrade/degrade-check.mjs compare --model <slug> --compare-home <参照目录>

# 2c) 跨网络对照：在当前网络保存，切换网络后配对
node <技能目录>/scripts/degrade/degrade-check.mjs compare --model <slug> --save run-a.json
node <技能目录>/scripts/degrade/degrade-check.mjs compare --model <slug> --against run-a.json
```

**标定输出两把尺子**：

- **准确率尺子合格**：sentinel 和 compare 对同一账号、模型、档位给出正式能力判决，适用范围限于测过的题型。
- **准确率尺子不合格**（包括只有推理量尺子合格的情况）：sentinel 和 compare 仍可运行，但判决会带上 `EXPLORATORY_` 前缀，只能报告为探索数据。告诉用户可以加大 `--items` 或换题族后重新标定。
- 标定结果中的 `limitations` 要一并转述：单次阴性对照没有报警，不能证明误报率低；用来挑选题族的数据，不能再用来证明这些题族有效；比降一档更轻的降级可能测不出来。

### 解读判决

能力判决只看准确率：

- **`DEGRADED`**：准确率显著更低（McNemar 精确检验）。只有它是正式判决、没有 `EXPLORATORY_` 前缀时，才能说“变笨了”，并且要说明对比对象、题型和时间。
- **`NON_INFERIOR`**：在设定边界内没有变差。只对测过的题型、时段与网络成立。
- **`INCONCLUSIVE`**：样本不够。说明需要更多配对，不要说成“没变笨”。

**推理量单独作为机制线索**（`mechanism`）：`TOKENS_LOWER` 只说明思考量更少，不等于能力下降。

其他注意事项：

- 无效样本（执行出错、空回答、调用了工具）已经从判决中剔除，要报告剔除了几个。
- sentinel 每次运行都是一次新检验，反复运行时偶发误报会累积。出现 `DEGRADED` 后，先用 compare 换新种子复测。
- 双号对照有差异，只能说明两个账号得到的服务不同；要归因到风控标记，还要排除套餐、实验分组、地区等差异。请求的模型被换成别的模型时，配对结果同样会变差，先用身份核对排除换模。

## 表述红线

- 不说“100% 是某个模型”“100% 安全”“实锤被封”：统计结论都有置信水平和适用范围。
- 不把 `MODEL_UNAVAILABLE` 说成降级或换模：请求根本没有被服务。
- 不把 `INCONCLUSIVE` 说成“没被换”或“没变笨”，也不把带疑似标记的说成“已确认被换”。疑似标记照原样转述。
- 不用响应头单独下结论。`x-codex-safety-buffering-enabled` 在被路由到 luna 的请求上也会出现，已实测证伪。
- 不把开销差分单独当作身份证据：题目难度、档位、时段都会影响词元数。
- 关注级别是启发式的，不是概率；只说明被拦截、封禁或标记的可能性，不是降智证据。不把 IP 风险说成降智原因：公开资料里 IP 问题的已知后果是拒绝访问或封号，没有一手资料表明 IP 会导致静默降智。
- 不把推理词元下降、额度线索或探索数据说成能力下降或被共享。
- 只做检测。用户问怎么伪装环境、绕过风控时，不提供方法。
- 任何输出都不打印令牌、邮箱、原始账号 ID 或完整出口 IP。脚本在写盘和输出前统一脱敏。

## 参考文档

按需读，不要全读：

- `references/identity/method.md`：三路信号、对照与判决规则。需要解释身份判决、阈值，或为新厂商设计探针时读。
- `references/identity/adapters.md`：各厂商适配器的接法与验证状态。目标不是 Codex 订阅账号时读。
- `references/identity/evidence.md`：身份核对的来源与实测记录。用户问“凭什么这么判”时读。
- `references/environment/evidence.md`：每个风险因子的依据与来源分级，以及 E5 为什么只是线索。需要解释“为什么这条算风险 / 算证据”时读。
- `references/degrade/method.md`：统计方法。需要解释降智判决、样本量或标定原理时读。
- `references/degrade/evidence.md`：降智检测引用的依据与来源分级。

## 回归测试

改动脚本后运行（零网络、零额度）：

```sh
node <技能目录>/run-tests.mjs              # 三套测试依次跑，任何一套失败则退出码 1
node <技能目录>/tests/identity-tests.mjs   # 也可以只跑一个模块：degrade-tests.mjs、env-tests.mjs
```
