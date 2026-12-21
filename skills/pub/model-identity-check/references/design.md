# design: model-identity-check

## 意图与触发场景

用户怀疑“我选的模型没有真的在给我答题”：订阅账号被静默路由到更小的模型，或中转平台换了模型。响应里的 `model` 字段看不出来，本地日志也只记请求的模型名。技能用统计指纹做身份判决，能力差分与开销差分做旁证。

- 触发模式：手动专用（双开关：`SKILL.md` `disable-model-invocation: true` + `agents/openai.yaml` `allow_implicit_invocation: false`）。现场命令消耗额度、读取登录凭据、经 npx 下载第三方工具，与同族的 `codex-degrade-check`、`ai-env-check` 同一口径，必须由用户显式调用。用户会说的话：「测一下这个号有没有被降级」「请求的模型是不是真的」「这个中转给的是不是某某模型」。
- 期望产出：每个待测模型一条身份判决（`MATCH` / `SUBSTITUTED` / `INCONCLUSIVE`）加置信等级，附能力差分与开销差分的旁证；JSON 报告落盘并脱敏；`list` / `plan` 零额度。

## 设计取舍

- **新建技能而不是并入 `codex-degrade-check`**：那个技能回答“有没有被风控标记”和“是不是变笨”，并把“静默替换不可见”列为盲区。身份核对是独立的意图、独立的结果，而且要不限于 Codex。`codex-degrade-check` 的盲区处留一行指向本技能。
- **身份判决只认指纹**：指纹直接回答“输出最像哪个模型”，不依赖对照账号。能力差分只在“目录声明有、实测没有”时给 `MATCH` 挑矛盾；开销差分受题目、档位、时段影响，只能和对照比。参考仓库把响应头当第三路信号，实测证伪，所以元数据不进判决。
- **阈值来自实测分界**：健康账号最低一整轮 89.7%，被替换账号最低一整轮 99.947%；`SUBSTITUTED` 要求至少一整轮 ≥ 0.99 且全部有效样本指向同一个别的谱系的模型。同谱系不同版本（去版本号后同名）区分度低，单个样本翻到同谱系兄弟不算矛盾，整轮判定说了算；整轮也指向别的版本时判 `INCONCLUSIVE`。
- **疑似标记与判决分开**：被替换的账号常因超时凑不够 3 个有效样本，严格判决会是 `INCONCLUSIVE`。证据不够但方向明确时（≥ 2 个样本指向同一个别的模型，或样本分裂）给 `suspicion`，让使用者知道该复测，又不把疑似说成确认。
- **lmfpd 是外部依赖**：参照库（84 个模型）与检测器没有可移植的实现，自己复刻不现实。只经 npx 调用，脚本本身零 npm 依赖；计划里写明版本与传输方式。
- **凭据只读不复制**：订阅登录的 refresh token 会轮换，复制 `auth.json` 到临时目录再刷新会让原目录失效。登录过期交给厂商 CLI 刷新，脚本只报 `AUTH_FAILED`。
- **先计划后执行**：`run` 不带 `--confirm-quota` 退出码 3 且零请求，与 `codex-degrade-check` 同口径。
- **自由度分级**：请求体、判决规则、脱敏、额度门是低自由度（脚本固定）；要不要测全部模型、加多少轮、怎么向用户解释适用范围是高自由度（SKILL.md 文字）。
- **用 exitCode 不用 process.exit()**：Windows 上带着未关闭的网络句柄强退会触发 libuv 断言崩溃（本机 Node 24.19.0 复现）。

## 验收条件

| 编号 | 条件 | 类型 |
| --- | --- | --- |
| AC-1 | 手动专用双开关齐全 | script |
| AC-2 | `list` / `plan` 零请求；`run` 未确认额度时退出码 3 且零请求；非法参数早失败 | script |
| AC-3 | 指纹报告解析正确：判定、校准概率、有效样本数、无效原因 | script |
| AC-4 | 判决规则按 method.md 第 7 节执行：后端以 `model_not_found` 拒绝时判 `MODEL_UNAVAILABLE`；整轮都是请求的模型判 `MATCH`；全部样本指向同一别的谱系且整轮 ≥ 0.99 判 `SUBSTITUTED`；样本不足、分裂、同系列判 `INCONCLUSIVE`；疑似标记只在证据不够或样本分裂时出现且不改判决；置信分级 high / moderate / low / none | script |
| AC-5 | 能力差分按错误文本分类：`audio_too_short` 与正常完成为 `PRESENT`，“not supported”为 `MISSING`，`model_not_found` 为 `MODEL_UNAVAILABLE`，请求体错误为 `REQUEST_INVALID`，401 为 `AUTH_FAILED`；目录不声明音频时 `NOT_APPLICABLE` 且不发请求 | script |
| AC-6 | `MATCH` 且 `MISSING` 且目录声明支持时记冲突；目录未声明时不记 | script |
| AC-7 | 开销差分只在有对照时给比值与判决，口径 `[0.75, 1/0.75]`，缺失词元不按 0 计 | script |
| AC-8 | 报告、终端输出不含令牌、邮箱、原始 `account_id`；账号只显示 8 位哈希 | script |
| AC-9 | codex 指纹经 `--codex-cli-path` 传原生 codex.exe 路径，每样本另做一次离线打分 | script |
| AC-10 | api 适配器只做指纹，密钥只经环境变量，不进命令行参数 | script |

## 迭代记录
<!-- 行格式: | 日期 | 改了什么一句 | 本轮 vs 上轮 won/lost/tie | 拆分建议结论(如有) |；只追加不回改 -->
| 日期 | 改了什么 | 轮次结果 | 拆分建议 |
| --- | --- | --- | --- |
| 2026-12-21 | 首版：三路信号（指纹 / 能力差分 / 开销差分）+ 对照账号 + 判决规则；codex 适配器按当天 4 个账号、14 个模型的实测写成；api 适配器只做指纹；fixtures 取自实测报告 | run-tests 58/58；未跑输出评测 | 未评估；单一技能 |
| 2026-12-21 | 用技能脚本对两个真实账号各跑 1 轮后被替换的账号只有 2 个有效样本、健康账号有 1 个样本翻到同谱系兄弟：引入谱系判断与疑似标记，指纹子进程显式传 CODEX_HOME，改用 exitCode 避免 Windows libuv 断言 | run-tests 65/65；实机 zb → INCONCLUSIVE + 疑似被替换 + MISSING + 词元比 5.13，pb → MATCH / moderate + PRESENT；未跑输出评测 | 未评估 |
| 2026-12-21 | 第二次实机运行暴露三处缺陷：后端 `model_not_found` 被报成“全部超时”、两个账号并行时中间文件互相覆盖、`plan` 不提示目录里没有的模型。新增 `MODEL_UNAVAILABLE` 判决，中间文件改放 `<报告名>.work/`，`plan` 提示缺失模型 | run-tests 全过（零失败）；实机 zb → SUBSTITUTED / high（6/6 luna），pb → MODEL_UNAVAILABLE；未跑输出评测 | 未评估 |
| 2026-12-22 | 首轮输出评测（iteration-1，被试 gpt-5.6-luna/high，3 题 × 2 臂）：with 13/17、without 9/17，题二两臂同分无区分度。with 臂失分暴露文档缺口：判决句混入旁证、缺失信号（`NO_CONTROL`）不写、`MODEL_UNAVAILABLE` 处置不具体。SKILL.md 新增「写报告时每个账号固定写这四行」并把 `MODEL_UNAVAILABLE` 处置写成权限/登录/`list`。题目侧修正 3 处断言（最小配置的置信代价与判决规则冲突、「单侧」测的是复述、夹具 note 与 22:14 测量记录矛盾） | iteration-1：with 13/17 / without 9/17 | 未评估；单一技能 |
| 2026-12-22 | iteration-2（同题库、改后的 SKILL.md，被试 gpt-5.6-luna/high）：with 94.4%（17/18）/ without 58.7%；vs it1 won 1 / lost 0 / tie 2。题一从 3/5 到满分、题三从 4/6 到 5/6，四行清单让被试把旁证、`NO_CONTROL`、`MODEL_UNAVAILABLE` 处置写对。评分者指出两处断言错误并已修正（题一 delta 断言 AC 编号应为 AC-4；题三「单样本只能 INCONCLUSIVE」与判决规则 6 冲突，改为「拿不到校准概率、SUBSTITUTED 不可能成立」）。题二两轮两臂同分，无区分度，题库待换 | iteration-2：with 17/18 / without 10/18 | 未评估；单一技能 |
