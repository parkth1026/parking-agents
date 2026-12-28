# 适配器：各厂商怎么接

目录
1. 任何适配器都要提供的四样东西
2. codex 适配器（已实测）
3. api 适配器（接线已测，实机未测）
4. 还没接的订阅型 CLI
5. 中转与聚合平台

## 1. 任何适配器都要提供的四样东西

| 要提供的 | 用途 | codex 的来源 |
| --- | --- | --- |
| 凭据 | 发请求 | `$CODEX_HOME/auth.json` |
| 能发裸提示词的传输 | 指纹 | `codex exec --json`（lmfpd `--codex-cli`） |
| 模型目录与能力声明 | 决定能力差分测不测 | `$CODEX_HOME/models_cache.json` |
| 请求体合法性规则 | 把“我写错了”和“模型不支持”分开 | 见第 2 节 |

缺任何一样，对应步骤只能跳过或记 `UNKNOWN`。

## 2. codex 适配器（已实测）

实测日期 2026-12-21，结果见 `evidence.md`。

**凭据与目录**
- `auth.json`：`auth_mode` 为 `chatgpt`；用 `tokens.access_token` 和 `tokens.account_id`。access token 有效期约 10 天。
- `models_cache.json`：`models[].slug`、`visibility`（`hide` 为隐藏）、`input_modalities`（含 `audio` 的只有 `gpt-6.3-astra`）。
- `config.toml`：`model` 是不带 `--model` 时的待测模型。

**能力差分与开销差分的请求**
- `POST https://chatgpt.com/backend-api/codex/responses`（自测时用 `--endpoint` 改地址）。
- 请求头：`authorization: Bearer <access_token>`、`chatgpt-account-id`、`openai-beta: responses=experimental`、`originator: codex_cli_rs`、`user-agent: codex_cli_rs/<版本>`、`session_id: <uuid>`。
- 请求体必须带 `store: false` 和 `stream: true`。缺了返回 400 `{"detail":"Store must be set to false"}`。
- 音频字段是 `input_audio` 加 `audio_url`（data URL）。标准的 `input_audio.data` 形态返回 400 `missing_required_parameter`。
- 响应没有 `Content-Type`，按 `event:` / `data:` 行解析 SSE。`audio_too_short` 是 HTTP 200 的流内 `error` 事件。
- 账号已不能用某模型时返回 400 `{"error":{"code":"model_not_found","message":"The '<slug>' model is not supported when using Codex with a ChatGPT account."}}`；`codex exec` 以同一段文本退出码 1。2026-12-21 在一个 Pro 账号上见到：目录只剩 5 个模型（luna、terra、reserve、auto-review），约 30 秒后该目录的令牌被服务端吊销（401 `token_revoked`）。原因未查明。

**指纹传输**
- lmfpd `--codex-cli-path` 要原生 `codex.exe` 的完整路径。脚本在 `<node 目录>/node_modules/@openai/` 和 `%APPDATA%/npm/node_modules/@openai/` 下找；找不到时用 `--codex-exe` 或环境变量 `CODEX_EXE`。
- 每个样本是一个独立的 `codex exec --json`，用账号现有登录，在空临时目录运行，会写该账号的 `sessions/`，也会触发账号配置里的钩子与 MCP 服务。
- Orca 托管的账号目录里，`sessions`、`archived_sessions` 等是指向 `~/.codex` 的链接（config 里 `sqlite_home` 也指向那里），所有账号共用一份历史。样本写进这份共享历史，按目录分不出账号；会话归属查 `%APPDATA%/orca/agent-session-domain.db` 的 `agent_session_records.record_json` 里的 `accountHome.path`。

**多账号**
- Orca 把每个账号放在 `%APPDATA%/orca/codex-accounts/<id>/home`，`list` 会自动扫描。其他布局用 `--homes-root <目录>`（扫 `<目录>/*/home` 和 `<目录>/*`）。
- 测哪个账号就传哪个 `--codex-home`；不要复制 `auth.json` 到别处再刷新。

## 3. api 适配器（接线已测，实机未测）

- 范围：lmfpd 支持的四种接口（OpenAI Responses、OpenAI Chat Completions、Anthropic Messages、Gemini），只做指纹。
- 密钥放在环境变量里（默认 `API_KEY`，`--api-key-env` 改名）。脚本把它放进子进程环境，不出现在命令行参数里。
- 本地替身验证了参数、密钥通道和判决（`tests/identity-tests.mjs`）。对真实厂商的实机运行还没有做过。
- 要补能力差分或开销差分：在 `measureModel` 里按 `--api` 分支实现请求体，并先用健康账号验证该厂商“声明有、实测无”的能力项。

## 4. 还没接的订阅型 CLI

Claude Code、Gemini CLI、Antigravity 这类客户端目前没有适配器。接入按这个顺序，每步都有可检查的产物：

1. 找到能发裸提示词的传输：CLI 的非交互模式（能拿到最终回答文本），或抓取并重放它的 HTTP 请求。产物：一条命令，输入提示词，输出纯文本。
2. 确认参照库里有该模型。产物：`npx lmfpd@latest -m <slug> …` 的报告里 `prediction` 能取到该模型。
3. 找对照：另一个账号，或厂商按量计费的 API。产物：对照账号的指纹是 `MATCH`。
4. 从模型文档里挑一项能力差分，并在健康账号上验证它成立。产物：健康账号 `PRESENT`。
5. 用一个已知健康和一个怀疑被换的账号各跑一遍，结果记进 `evidence.md`，再把这里标成“已实测”。

第 5 步做完之前，对这些厂商只能说“方法理论上适用”。

## 5. 中转与聚合平台

- 用 api 适配器。问题变成“中转站给的是不是它标的那家模型”，参照库里要有这个模型。
- 中转站可能改写系统提示词、温度或采样参数，指纹分布会偏移。对照用厂商官方接口跑同一模型最可靠。
