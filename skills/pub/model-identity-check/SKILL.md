---
name: model-identity-check
disable-model-invocation: true
description: model-identity-check / 模型身份核对：请求的模型是否就是实际提供服务的模型（静默换模与降级检测）
---

# 模型身份核对

回答一个问题：**我请求的模型，是不是实际给我答题的那个模型？**

响应里的 `model` 字段和客户端界面都会原样回显请求的模型名。账号被整体路由到更小的模型时，这里看不出任何异常。本技能用三路信号把“请求的模型”和“实际服务的模型”分开核对。

三个检查类技能各答一个问题，不要互相替代：

| 问题 | 交给谁 |
| --- | --- |
| 账号有没有被风控标记？环境风险高不高？ | `ai-env-check`、`codex-degrade-check` 模块一 |
| 账号是不是变笨了？（同题准确率配对） | `codex-degrade-check` 模块二 |
| 请求的模型有没有被换掉？ | 本技能 |

参考文档，按需读：

- `references/method.md`：三路信号、对照与判决规则。需要解释判决、阈值，或为新厂商设计探针时读。
- `references/adapters.md`：各厂商适配器的接法与验证状态。目标不是 Codex 订阅账号时读。
- `references/evidence.md`：来源与实测记录。用户问“凭什么这么判”时读。

## 第一步：确定目标（零额度）

```sh
# 列出本机发现的 Codex 账号目录与各自目录里的模型；账号只显示 8 位哈希标签
node .agents/skills/model-identity-check/scripts/identity-check.mjs list

# 打印请求计划：目标账号、模型、每一步会发多少请求、外部工具是否就绪
node .agents/skills/model-identity-check/scripts/identity-check.mjs plan --codex-home <账号目录> --model <slug|all> [--control-codex-home <对照目录>]
```

`plan` 不发任何请求。先把它交给用户看：请求数会消耗额度，指纹每个样本约一千多个输出词元。

目标不是 Codex 时改用 api 适配器（只做指纹）：`--api responses|chatcompletion|message|gemini --base-url <url> --model <slug>`，密钥放在环境变量里，用 `--api-key-env <变量名>` 指定。

## 第二步：用户同意后执行

```sh
node .agents/skills/model-identity-check/scripts/identity-check.mjs run <同 plan 的参数> --confirm-quota
```

不带 `--confirm-quota` 时 `run` 只打印计划并以退出码 3 结束。三个步骤可以这样取舍：

- `--steps capability,fingerprint,cost`（codex 缺省全做）。只想快速核对身份时用 `--steps fingerprint`。
- `--rounds 2 --samples 3`（缺省）。判决不确定时加轮次。
- `--model all` 测目录里全部可见模型，`--include-hidden` 连隐藏模型一起测。怀疑整个账号被路由时用。

统计指纹经 npx 调用 `lmfpd`（Dubias），首次运行需要联网下载。codex 适配器还会用原生 `codex.exe` 跑 `codex exec`，每个样本一个独立会话，rollout 会写进该账号的 `sessions/`。

Orca 托管的账号目录里，`sessions` 是指向 `~/.codex/sessions` 的链接，所有账号共用一份历史。样本会出现在每个账号的历史列表里，每个约 140 KB。2 轮 × 3 样本就是 6 条，报告时要告诉用户。

## 解读结果

**身份判决只看指纹**，四种取值：

| 判决 | 条件 | 怎么说 |
| --- | --- | --- |
| `MATCH` | 每个整轮（≥ 3 个有效样本）的判定都是请求的模型；没有整轮概率时，全部有效样本都指向它 | “没有发现换模证据”，附置信等级 |
| `SUBSTITUTED` | 全部有效样本指向同一个别的谱系的模型，且至少一整轮校准概率 ≥ 0.99 | “实际服务的是 `<servedBy>`”，附有效样本数与概率 |
| `INCONCLUSIVE` | 其余情况：没有有效样本、样本分裂、同系列版本差异、证据不够 | 只能说“未判定”，建议加 `--rounds` 复测 |
| `MODEL_UNAVAILABLE` | 后端以 `model_not_found` 拒绝该模型 | “这个账号现在用不了这个模型”。请求没有进入路由。处置是核对账号权限与登录状态、用 `list` 看这个账号目录现在还有哪些模型，不是加轮次复测 |

“谱系”指去掉版本号后的模型名。`gpt-6.2-astra` 与 `gpt-6.3-astra` 同谱系，单个样本翻到同谱系兄弟不算矛盾。

**疑似标记**（`suspicion`）只给方向，不改判决，报告时要一并转述：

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

**写报告时，每个账号固定写这四行**，顺序不变。判决句只列指纹证据；旁证与缺失信号各占一行，不并进判决句：

1. **判决**：判决值 + 实际服务模型（`SUBSTITUTED` 时）+ 置信等级，依据只写有效样本数与整轮校准概率。
2. **旁证**：能力差分、开销差分的取值，各一句。写明它们是旁证，不是判决依据。
3. **缺失或冲突**：没做的信号和原因（缺对照、目录未声明、全部超时），以及 `MATCH` 且 `MISSING` 的冲突。没有就写“无”。
4. **处置**：现在能不能继续用这个账号跑依赖该模型的任务，下一步做什么。`INCONCLUSIVE` 与带疑似标记的写“加 `--rounds` 复测到至少 3 个有效样本”；`MODEL_UNAVAILABLE` 写“核对权限与登录后用 `list` 看目录”。

**冲突**：`MATCH` 却 `MISSING` 时报告里会列出冲突。复测后再下结论，不要只报其中一个。

每次向用户报告都写明：快照时间（UTC）、测的是哪个账号与模型、请求数与副作用、判决的适用范围。routing (路由) 按请求决定，结论只代表测过的那个时刻。

## 表述红线

- 不说“100% 是某个模型”：统计结论有置信等级和适用范围。
- 不把 `MODEL_UNAVAILABLE` 说成降级或换模：请求根本没有被服务。
- 不把 `INCONCLUSIVE` 说成“没被换”，也不把带疑似标记的说成“已确认被换”。疑似标记照原样转述。
- 不用响应头单独下结论。`x-codex-safety-buffering-enabled` 在被路由到 luna 的请求上也会出现，已实测证伪。
- 不把开销差分单独当作身份证据：题目难度、档位、时段都会影响词元数。
- 任何输出都不打印令牌、邮箱、原始 `account_id`。脚本在写盘和输出前统一脱敏；账号只显示 8 位哈希标签。

## 回归测试

改动脚本后运行（零网络、零额度）：

```sh
node .agents/skills/model-identity-check/run-tests.mjs
```
