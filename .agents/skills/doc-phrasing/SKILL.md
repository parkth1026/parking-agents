---
name: doc-phrasing
description: 朴桐虎正式文档（周报、月度 TOP5、季度复盘与规划、汇报 PPT、对外提案）的共享风格层与静态发布门禁。用于统一读者视角、事实边界、作者判断前置与个人写作习惯，并清理草稿脚手架与超限问题；当用户要求按本人风格改写/审校正式文档，或其他写文档技能需要共享风格与门禁时使用。不用于纯代码、日志，也不替代散文去 AI 味技能（anti-ai-writing-kit-zh 不接入周报和 TOP5）。
---

# 共享风格层与文档门禁（`doc-phrasing`）

按需查阅的薄共享层，不建独立多轮写作流。起草、改写或审校正式文档前，先读同目录 [my-writing-habits.md](my-writing-habits.md) 与对应体裁真样文 [references/voice-samples.md](references/voice-samples.md)。

## 四条核心规则

1. **读者视角，清零脚手架**：只留读者做判断需要的信息，删除口播时长、`TODO / 【待补】`、草稿自语与 `Part N` 编号；正式汇报正文控制在 3–4 个 `##`，明细账单与止损细则沉入 `## 附录`。
2. **事实与边界诚实**：显式区分内部成本与对外售价、基本目标与挑战目标、上下游归属；局部或替代输入实测标明来源，不夸大、不编造。拿不准的补写或改写显式标「猜的」。
3. **作者判断前置**：开头直接给结论、取舍或真实卡点，按 `**短标**：精准事实/状态` 的脑图树形展开，同一事实全篇只讲一次，不洗成公文腔。
4. **冲突优先级**：`当前明确要求 > 个人习惯表与真样文 > 具体体裁契约 > 通用默认`。

## 个人习惯表与真样文

- [my-writing-habits.md](my-writing-habits.md) — 三栏个人规则（`不动` / `硬偏好` / `踩坑必避`），每次写作或审校前必读。
- [references/voice-samples.md](references/voice-samples.md) — 三种体裁各 2 段真样文；**只学口气和结构，严禁搬运日期、项目名、数字、结论**。

## 交付前确定性门禁

仅检查脚手架、占位符、emoji、调用方禁词/必含词与章节/字数上限，不查主观文风：

```sh
node "<本技能目录>/scripts/lint-doc.mjs" "<目标Markdown>" \
  --appendix-heading "## 附录" --max-body-h2 4 --max-body-han 3500 \
  --forbid "<业务禁词>" --require "<必含词>"
```

退出码：`0` 通过，`1` 命中阻断项，`2` 参数或文件错误；加 `--json` 输出 `schemaVersion: 1`。

## 其他技能接入（1 行指针）

在 `top5-forge`、`feishu-weekly-report`、`briefing-ppt` 等技能中加一行指针即可共享本层：

```markdown
共享风格层：起草或审校前先读 `<doc-phrasing 目录>` 下的 `SKILL.md`、`my-writing-habits.md` 与对应体裁真样文。
```

## 参考与回归

- [references/before-after-cases.md](references/before-after-cases.md) — 5 类改写标尺对照；[references/design.md](references/design.md) — 设计取舍与验收记录；改后必跑 `node run-tests.mjs`。
