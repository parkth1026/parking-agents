# 外部测试的可比性检查

1. 锁定同一档位、模型、速度、配额池与生效时间。优先选择公开原始记录、样本规模和计价方法的研究。区分官方规则、第三方拟合和用户自测。
2. 统一为美元每周。若只公布月值，必须知道对方采用的周数。月报按 4.35 周折算，年报按 12 个月折算。用本机周估值除以外部周中位数，再减 1，得到相对偏差。
3. 报告本机已用百分数、样本数、计价范围、缓存读取占比和写入期限。核对各方是否计入子会话、跨设备和其他产品共享额度。四分位区间覆盖中间一半样本，不是异常判定线。
4. 仅在用户要求时模拟模型权重。若外部研究按每美元设定权重，先将各模型的 API 美元乘以对应权重再求和，除以原 API 总额，得到本机模型组合的平均权重。外部基准周额度除以平均权重，才是同组合的预测值。用同一权重回推再对照，无法独立验证该权重。
5. 单列来源、测试日期和适用条件。禁止用外部价格或用量均值改写本机历史。数据不足时保留结论边界。

## 复核入口

- [Google 套餐](https://antigravity.google/docs/plans/) 和 [模型](https://antigravity.google/docs/models/) 说明共享池与超额积分。[Wokey 的 Antigravity 实测](https://wokey.ai/antigravity-limits) 区分回归系数和最终采用的近似权重。[开发者社区交替测试](https://discuss.ai.google.dev/t/ultra-20x-abab-cli-audit-carbon-2-13x-per-quota-weight-1-replica-bounce/212512) 只研究 5 小时池。
- [Anthropic 共享用量说明](https://support.claude.com/en/articles/11145838-using-claude-code-with-your-pro-or-max-plan)、[Wokey 分档数据](https://wokey.ai/claude-usage-limits) 和 [Opus 单账号实验](https://github.com/phuryn/experiments/blob/main/subscription-multipliers/05-claude-pro/README.md) 可用于核对不同流量结构。
- [OpenAI 套餐规则](https://help.openai.com/en/articles/9793128-about-chatgpt-pro-tiers)、[Wokey 多账号样本](https://wokey.ai/codex-usage-limits) 和 [Vapor 逐账号记录](https://vapor.town/blog/subscription-yield-measured-locally) 可用于核对共享用量和子会话归属。[ModelDial 模型分档](https://modeldial.com/en/subscriptions/codex?currency=USD&period=month&provider=OpenAI&view=catalog) 需要区分直接测得的档位与按比例推算的档位。

以上页面可能更新。每次引用前重新检查原文。
