---
name: codex-degrade-check
description: codex-degrade-check / Codex 账号风控与降智检测
disable-model-invocation: true
---

# Codex 账号风控与降智检测

回答两个独立的问题，分别用两个模块。两个模块同样重要，都要保留：

| 问题 | 模块 | 默认成本 |
| --- | --- | --- |
| 我的号有没有被风控标记？我现在的环境风险高不高？ | `scripts/risk-check.mjs` | 零额度 |
| 我的号是不是变笨了？ | `scripts/degrade-check.mjs` | `history` 零额度；`calibrate` / `sentinel` / `compare` 会消耗额度 |

参考文档：
- `references/evidence.md`：依据与来源分级。需要解释“为什么这算证据”时读。
- `references/method.md`：统计方法。需要解释判决、样本量或标定原理时读。

## 第一步：模块一，零额度扫描

```sh
node .agents/skills/codex-degrade-check/scripts/risk-check.mjs
```

默认只读本机文件，不联网，检查以下几项：
- **E1**：Codex 日志库中的 `model/rerouted`（分流）、`model/verification`（要求网络安全身份验证）、`model/safetyBuffering`（额外安全检查）事件。只有日志窗口内活跃的会话全部属于当前账号时，这些事件才算当前账号的。
- **E2**：会话记录里的客户端警告事件。用户角色的文本只记为疑似。
- **E5**：本地数据无法解释的周额度上涨（线索）。
- **R5 / R7**：共享情况（用户自报）、本机账号数量。

下面这些操作要先问用户，得到同意或答复后再追加参数：
- **`--probe --confirm-quota`**：每个常用模型发 1 次极短请求，检查是否被分流（消耗极少额度）。不加 `--confirm-quota` 时只打印计划。
- **`--ip`**：查询出口国家、网络运营商与机房属性。会把用户的出口 IP 发给 ipinfo.io（设置了 `IPAPI_KEY` 时还会发给 ipapi.is）。每次查询都会追加到出口历史；至少有 3 条、跨 3 天以上的记录，才能判断出口是否频繁跳变。
- **`--pooled yes|no|unknown`**（是否放进过 sub2api 等共享池）与 **`--billing-country XX`**（账单国家）：只能由用户自报。

### 解读模块一

**证据层结论**
- **`FLAG_CONFIRMED`**：出现了能归属到当前账号的官方机制证据。逐条报告 `evidence.confirmed`。网络安全分流的官方恢复途径是在 chatgpt.com/cyber 完成身份验证。
- **`NO_DISCLOSED_FLAG`**：现场探针没有被分流，日志窗口内也没有能归属到当前账号的事件。只能说“没有发现公开的分流”，并且必须转述 `evidence.blindSpots` 里的三个盲区：
  - 静默替换不可见；要核对“请求的模型是否就是实际服务的模型”，用 `model-identity-check` 做指纹；
  - exec 看不到身份验证事件；
  - 日志只保留很短的时间。
- **`NO_EVIDENCE_FOUND_PASSIVE_ONLY`**：只做了被动检查。建议征得同意后补跑 `--probe`。
- **`evidence.notes` 中的“目录级事件，无法归属”**：要如实转述，不能把它说成当前账号的证据。

**每次都要提醒用户的人工核对（E4）**：登录 ChatGPT 网页端，在 Codex 用量分析里查看按模型统计的实际用量。

**额度线索（E5）**
- 只能说“本地数据无法解释的额度上涨”，并转述 `quota.caveats`：
  - 其他设备、云端任务和 ChatGPT 共享用量都不在本机记录里；
  - 未加权的词元不能精确反推额度。
- 先问用户这些时段有没有在别处用过这个号，不能直接说成被共享。

**风险等级**
- 风险等级（HIGH / MEDIUM / LOW / LOW_WITH_GAPS）是启发式关注级别，表示被拦截、封禁或标记的可能性。它不是概率，也不是降智证据。
- 逐条转述 `risk.factors` 及其依据等级（官方 / 社区共识 / 社区经验 / 第三方数据）。
- 说明 `UNKNOWN` 和 `UNVERIFIED` 的项。例如 R1 判为“未核实”时，提醒用户对照官方支持列表核实。

## 第二步：模块二，是否变笨

### 1. 零额度：历史统计（只产出线索）

```sh
node .agents/skills/codex-degrade-check/scripts/degrade-check.mjs history
```

按账号 × 模型 × 推理档位，比较近期与参照期的推理词元分布，并列出混杂因素：套餐变化、客户端版本变化、工作内容不同。“近期”以该组最后一条记录为终点；标为陈旧的组，要说明它不代表现在。无论结果如何，都只能报告为“线索”。

### 2. 需要结论时：先标定，再测

现场命令不加 `--confirm-quota` 时，只打印请求计划并退出（退出码 3）。先把计划给用户看，得到同意后再加 `--confirm-quota` 执行。

```sh
# 1) 标定：同号 high 对 low（阳性对照）+ high 对 high（阴性对照），请求数 = 3 × items
node .agents/skills/codex-degrade-check/scripts/degrade-check.mjs calibrate --model <slug> --items 6

# 2a) 哨兵：固定题组，定期跑或怀疑变笨时跑，自动与自己的首次记录同题配对
node .agents/skills/codex-degrade-check/scripts/degrade-check.mjs sentinel --model <slug>

# 2b) 双号对照：传入参照账号的 CODEX_HOME，A/B 交替发请求
node .agents/skills/codex-degrade-check/scripts/degrade-check.mjs compare --model <slug> --compare-home <参照目录>

# 2c) 跨网络对照：在当前网络保存，切换网络后配对
node .agents/skills/codex-degrade-check/scripts/degrade-check.mjs compare --model <slug> --save run-a.json
node .agents/skills/codex-degrade-check/scripts/degrade-check.mjs compare --model <slug> --against run-a.json
```

**标定输出两把尺子：**
- **准确率尺子合格**：sentinel 和 compare 对同一账号、模型、档位给出正式能力判决，适用范围限于测过的题型。
- **准确率尺子不合格**（包括只有推理量尺子合格的情况）：sentinel 和 compare 仍可运行，但判决会带上 `EXPLORATORY_` 前缀，只能报告为探索数据。告诉用户可以加大 `--items` 或换题族后重新标定。
- 标定结果中的 `limitations` 要一并转述：
  - 单次阴性对照没有报警，不能证明误报率低；
  - 用来挑选题族的数据，不能再用来证明这些题族有效；
  - 比降一档更轻的降级可能测不出来。

### 解读模块二判决

能力判决只看准确率：
- **`DEGRADED`**：准确率显著更低（McNemar 精确检验）。只有它是正式判决、没有 `EXPLORATORY_` 前缀时，才能说“变笨了”，并且要说明对比对象、题型和时间。
- **`NON_INFERIOR`**：在设定边界内没有变差。只对测过的题型、时段与网络成立。
- **`INCONCLUSIVE`**：样本不够。说明需要更多配对，不要说成“没变笨”。

**推理量单独作为机制线索（`mechanism`）**：`TOKENS_LOWER` 只说明思考量更少，不等于能力下降。

**其他注意事项：**
- 无效样本（执行出错、空回答、调用了工具）已经从判决中剔除，要报告剔除了几个。
- sentinel 每次运行都是一次新检验，反复运行时偶发误报会累积。出现 `DEGRADED` 后，先用 compare 换新种子复测。
- 双号对照有差异，只能说明两个账号得到的服务不同；要归因到风控标记，还要排除套餐、实验分组、地区等差异。

## 表述红线

- 不说“100% 实锤”：统计结论都有置信水平和适用范围。
- 不把 IP 风险说成降智原因：公开证据中，IP 问题的已知后果是拒绝访问或封禁。
- 不把推理词元下降、额度线索或探索数据说成能力下降或被共享。
- 任何输出都不打印令牌、邮箱、原始 `account_id` 或完整出口 IP。脚本在写盘和输出前会统一脱敏。

## 回归测试

修改脚本后运行（零网络、零额度）：

```sh
node .agents/skills/codex-degrade-check/run-tests.mjs
```
