# 证据与来源

核对日期：2026-12-21。来源会过时，引用前先确认。

## 一、方法来源

- 参考仓库 `gpt-6-3-astra-routing-evidence`（README 与 REPRODUCE）。同一 Team 工作区的 4 个账号请求 `gpt-6.3-astra`：1 个音频 HTTP 200、指纹 astra 98.71%；3 个音频 HTTP 400、指纹 `gpt-5.6-luna` 99.95%–99.999%，响应仍回显 astra。回滚 Codex CLI 到 0.177.4 没有恢复音频能力。
- Dubias / lmfpd：<https://github.com/Ikaleio/dubias>，文档 <https://lm.ikale.io/docs/en/cli>。参照库 84 个模型；lmfpd 自述 `--codex-cli` 结果“描述 Codex 环境，不是受控的 bare-API 样本”。
- 公开报告（用户报告，未经官方证实）：openai/codex <https://github.com/openai/codex/issues/67455>、<https://github.com/openai/codex/issues/68846>、<https://github.com/openai/codex/issues/69123>、<https://github.com/openai/codex/issues/69395>；OpenAI Community <https://community.openai.com/t/1440521>（客服称“有剩余额度也可能被临时限制”，未独立核实）。

## 二、本技能的实测记录

2026-12-21 12:20–13:43 UTC。4 个 ChatGPT Pro 订阅账号，Codex CLI 0.179.0，请求 `gpt-6.3-astra`。指纹 effort=low，每轮 3 样本。

| 账号 | 7 天用量 | 44 字节 WAV | `x-codex-safety-buffering-enabled` | 指纹（第一名，各整轮校准概率） | 排程题 medium 推理词元 | 判决 |
| --- | --- | --- | --- | --- | --- | --- |
| A | 87% | HTTP 200 `audio_too_short` | 有 | `gpt-6.3-astra` 99.15%（1 轮，3/3） | 35 / 28 | MATCH |
| B | 85% | HTTP 200 | 有 | `gpt-6.3-astra` 89.68% / 99.26%（2 轮，6/6） | 26 / 24 | MATCH |
| C | 31% | HTTP 200 | 有 | `gpt-6.3-astra` 97.91% / 99.43%（2 轮，6/6） | 28 / 25 | MATCH |
| D | 9% | HTTP 400 `Audio input is not supported by this model.` | 无 | `gpt-5.6-luna` 99.976% / 99.999%（2 轮，6/6） | 174 / 152 | SUBSTITUTED |

- 1 秒纯音探针：A、B、C 都回答“短促的高音电子蜂鸣”；D 返回同一个 400。
- 账号 D 的 13 个目录模型（含 4 个隐藏模型）逐个测过：全部 36 个有效样本的第一名都是 `gpt-5.6-luna`；8 个模型至少一整轮校准概率 ≥ 99.9%，其余 5 个因 120 秒超时有效样本不足。13 个模型的排程题推理词元都在 125–178。
- `gpt-6.2-sol`：账号 D 指纹 `gpt-5.6-luna` 99.99995%（3/3）；对照账号 B 指纹 `gpt-6.2-sol` 98.61% / 94.30%，推理词元 34 / 36。音频探针两边都 400（该模型不声明音频输入）。
- 用量最低的账号 D 是唯一被替换的。4 个样本不足以推断用量与替换的关系。

**技能脚本自身的实机运行**（14:14–14:20 UTC，各 1 轮指纹 + 能力差分）：

| 账号 | 指纹 | 能力差分 | 开销差分 | 判决 |
| --- | --- | --- | --- | --- |
| D（对照 B） | 2 个有效样本，都是 `gpt-5.6-luna`；第 3 个样本无效 | `MISSING` | `TOKENS_HIGHER`，词元比 5.13 | `INCONCLUSIVE` + `SUBSTITUTED_SUSPECTED` |
| B | 3 个有效样本：2 个 `gpt-6.3-astra`、1 个 `gpt-6.2-astra`；整轮判定 `gpt-6.3-astra`，94.66% | `PRESENT` | 无对照 | `MATCH` / moderate |

账号 B 的这一次运行说明了为什么要有谱系判断：健康账号的单个样本也会翻到同谱系兄弟，整轮判定仍然正确。

**第二次实机运行**（2026-12-21 16:47–16:53 UTC，缺省 2 轮 × 3 样本）：

| 账号 | 指纹 | 能力差分 | 判决 |
| --- | --- | --- | --- |
| D（zb，对照 B） | 6/6 `gpt-5.6-luna`，整轮校准概率最低 0.99999 | `MISSING` | `SUBSTITUTED` / high |
| B（pb） | 0 个有效样本，`codex exec` 报模型不支持 | 全部 400 `model_not_found` | `MODEL_UNAVAILABLE` |

账号 B 的目录在这次运行之前就只剩 5 个模型。16:47:54Z 目录拉取成功；16:48:24Z 起，这个目录里的令牌被服务端吊销（401 `token_revoked`，refresh token 同时失效），`auth.json` 自 09:52:40Z 后没有被刷新过。原因未查明。

## 三、对参考仓库的三处修正

1. 请求体必须带 `store: false` 和 `stream: true`，参考截图省略了。
2. 音频字段必须是 `input_audio` + `audio_url`；标准 `input_audio.data` 形态得到的是请求体错误。
3. `x-codex-safety-buffering-enabled` 不能单独判定。账号 D 上 `gpt-6-astra`、`gpt-6-sol`、`gpt-6.1-sol`、`gpt-5.6-sol`、`gpt-5.6-terra` 的响应带该头，指纹仍是 luna。

## 四、fixtures 的来源

- `lmfpd-*.json`：4 份实测报告的裁剪副本（只留前 15 名、去掉会话 ID）。分别对应健康 astra、低概率健康 astra、被替换的 `gpt-6-sol`、只有 1 个有效样本的 `gpt-6.1-terra`。
- `sse-text-ok.txt`、`sse-audio-too-short.txt`、`json-audio-rejected.json`：实测响应原文，响应 ID 与加密内容已替换。
- `fake-npx.mjs`、`per-sample-table.json`：测试替身及其用的逐样本打分结果（来自实测的离线复算）。
