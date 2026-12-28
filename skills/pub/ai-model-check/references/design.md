# design: ai-model-check

## 意图与触发场景

账号“不对劲”是三件不同的事：请求的模型被悄悄换掉、账号被风控标记或所处环境有风险、账号变笨了。三件事的证据、节奏与表述红线都不同，所以一个技能用三个模块分别回答。它们同属“AI 账号体检”，用户往往同时怀疑，放在一起省去来回切换，也免去重复扫描同一份会话记录。

| 问题 | 模块 | 手段 | 期望产出 |
| --- | --- | --- | --- |
| 请求的模型是否就是实际服务的模型 | identity | 统计指纹判决；能力差分与开销差分作旁证 | 每个待测模型一条身份判决（`MATCH` / `SUBSTITUTED` / `INCONCLUSIVE` / `MODEL_UNAVAILABLE`）加置信等级 |
| 账号有没有被风控标记？环境风险高不高 | env | 三家官方域名的真实出口、按账号归属的 Codex 官方事件、分级风险因子、E5 周额度线索 | 每家一个关注级别；Codex 另给证据层判决（含盲区） |
| 账号是不是变笨了 | degrade | 同题配对实验；历史日志只作线索 | 带置信区间的配对判决，写明适用范围 |

- 触发模式：手动专用（双开关：`SKILL.md` `disable-model-invocation: true` + `agents/openai.yaml` `allow_implicit_invocation: false`）。现场命令消耗额度、读取登录凭据、经 npx 下载第三方工具，`--ip` 会把出口 IP 发给第三方，必须由用户显式调用。用户会说的话：「测一下这个号有没有被降级」「请求的模型是不是真的」「这个中转给的是不是某某模型」「我的号是不是变笨了」「这台机器用 Codex / Claude 的风控风险高不高」。
- 期望产出：终端摘要加脱敏的 JSON 报告落盘。零额度命令不消耗额度：身份核对的 `list` / `plan` 与降智检测的 `history` 不发任何请求，环境体检默认模式只向三家自己的域名发第一方 trace 请求。

## 设计取舍

**合并与模块边界**

- **一个技能、三个模块**（2026-12-24 合并）：三个模块各保留独立脚本与 schema，可以单跑，互不替代。每个模块的盲区在 `SKILL.md` 指向兄弟模块：环境体检看不到静默替换，交给身份核对；身份核对看不出同一个模型变笨，交给降智检测；降智检测分不清换模与同模型降级，先用身份核对排除换模。
- **只保留一个环境扫描器**：原降智检测技能的“模块一”与原环境体检技能重复覆盖 Codex 证据与风险因子。合并后环境扫描只由 env 模块负责，原模块一的独立扫描脚本不迁移；它独有的 E5 周额度线索并入 env。
- **E5 只作线索**：用量随模型、任务变化，ChatGPT 与 Codex 的用量也可能共享；只靠本地记录到的、未加权的词元，无法重建计费。E5 只报告“本地数据无法解释的周额度上涨”，按套餐分别建基线，跨套餐的窗口不判断；只写进 `codexEvidence.notes`，不进证据层判决，也不自动升级为共享风险（F10 只认用户自报）。
- **`--account <哈希>` 与 `--probe` 互斥**：探针经 `--codex-home` 的登录态发请求，结果只能归属登录账号。指定别的账号时探针结论会被错挂到那个账号上，所以两者同时出现时直接报错；要探针别的账号，把 `--codex-home` 指向它。`--account current` 选的就是登录账号，明确允许与 `--probe` 同用。
- **一份共享层，三个独立 CLI**：脱敏、参数解析、落盘、额度门与 CLI 入口只在 `scripts/shared/lib-common.mjs` 定义，Codex 登录信息、会话读取与 `codex exec` 只在 `scripts/shared/lib-codex-io.mjs` 定义。原先三份脱敏规则各有缺口，修一处漏两处。唯一的差异是开关 `preserveLocal`：env 保留回环与私网地址，便于判断代理是否指向本机；identity 与 degrade 一律打码。identity 的参数解析保留自己的一份，因为它的语法不同（支持 `--key=value`、只收正整数、目录列表不按逗号拆）。中位数由 env 引用 degrade 的 `lib-stats.mjs`。
- **在用户的工作目录运行**：默认报告路径相对当前工作目录。在已安装的技能目录里运行会留下新文件，安装器会把它当成本地改动而跳过更新与卸载。
- **统一路径与 schema**：报告写 `artifacts/ai-model-check/<时间>/`，状态写 `~/.ai-model-check`（环境变量 `AI_MODEL_CHECK_STATE`），schema 一律 `ai-model-check/<模块>@N`。合并前的状态目录不再读写：已标定过的账号把 `~/.codex-degrade-check` 整个目录改名为 `~/.ai-model-check`，标定与哨兵基线保留；出口历史从 `~/.ai-env-check/exit-history.jsonl` 拷到新目录即可。

**identity**

- **身份判决只认指纹**：指纹直接回答“输出最像哪个模型”，不依赖对照账号。能力差分只在“目录声明有、实测没有”时给 `MATCH` 挑矛盾；开销差分受题目、档位、时段影响，只能和对照比。参考仓库把响应头当第三路信号，实测证伪，所以元数据不进判决。
- **阈值来自实测分界**：健康账号最低一整轮 89.7%，被替换账号最低一整轮 99.947%；`SUBSTITUTED` 要求至少一整轮 ≥ 0.99 且全部有效样本指向同一个别的谱系的模型。同谱系不同版本（去版本号后同名）区分度低，单个样本翻到同谱系兄弟不算矛盾，整轮判定说了算；整轮也指向别的版本时判 `INCONCLUSIVE`。
- **疑似标记与判决分开**：被替换的账号常因超时凑不够 3 个有效样本，严格判决会是 `INCONCLUSIVE`。证据不够但方向明确时（≥ 2 个样本指向同一个别的模型，或样本分裂）给 `suspicion`，让使用者知道该复测，又不把疑似说成确认。
- **lmfpd 是外部依赖**：参照库（84 个模型）与检测器没有可移植的实现，自己复刻不现实。只经 npx 调用，脚本本身零 npm 依赖；计划里写明版本与传输方式。
- **凭据只读不复制**：订阅登录的 refresh token 会轮换，复制 `auth.json` 到临时目录再刷新会让原目录失效。登录过期交给厂商 CLI 刷新，脚本只报 `AUTH_FAILED`。

**env**

- **直接问各家自己的域名**：Node 22.21 之前内置 https 不读代理变量，只问 ipinfo.io 又会被分流规则骗过。改为零依赖代理传输层（HTTP CONNECT / SOCKS5 / SOCKS5h）加各家 `/cdn-cgi/trace`。这是第一方请求、零额度，所以默认开启；第三方信誉查询仍需 `--ip`。
- **同一因子按厂商 × 登录方式定权重**：机房 IP 对 Claude 订阅是 HIGH，对 Codex 订阅 / Antigravity 是 MEDIUM，对 API Key 只是 LOW；中转模式下网络因子不适用。依据见 `environment/evidence.md`。
- **证据与风险分层**：只有 Codex 有能归属到所选账号的官方事件（日志按活跃会话归属，用户粘贴文本只记疑似）。Claude 与 Google 明说“本机无官方事件可读”，不编造证据。关注级别是启发式的，不是概率，也不是降智证据。
- **Google 地区只做推断**：Google 不走 Cloudflare；只有和 Cloudflare 目标同路由、且各家出口网段一致时才借用其视角，并标注“推断”。实机发现：终端没设代理时，chatgpt.com 和 claude.ai 仍从两个不同网段出去（网关按域名分流），所以“同路由”不等于“同出口”，必须再比网段。
- **纯命令行，不接无头浏览器**：无头浏览器的配置和用户日常浏览器不同，测出来不代表真实情况；改为报告内人工核对指引。
- **出口历史只存地区与网段前缀哈希**，不存 IP；每次联网运行自动记一条，用于判断跳变。

**degrade**

- **准确率是能力判决的唯一依据**：推理量会随题目自适应变化。能力判决只看准确率（McNemar 精确检验加 Newcombe 方法 10 区间）；推理词元单独作为机制线索报告。缺失的词元不插补为 0。
- **先标定、两把尺子分开验收**：同号 high 对 low 用作阳性对照，high 对 high 用作阴性对照，“准确率尺子”和“推理量尺子”分别判断。只有匹配（账号、模型、档位）且准确率尺子合格时，sentinel 和 compare 才给正式判决；否则只输出探索数据。
- **历史统计降级为线索**：不同时间段的工作内容、套餐和客户端版本都不同，观察数据无法归因。
- **执行出错与答错分开**：非零退出、空回答、调用了工具的样本都判为无效，不计入准确率。
- **日志事件按账号归属**：日志库的事件行不带会话编号。只有日志时间窗口内活跃的会话全部属于所选账号时，事件才算它的；否则记为“目录级事件，未归属”。

**共同**

- **现场命令必须确认额度**：identity `run`、env `--probe`、degrade 的 calibrate / sentinel / compare 不带 `--confirm-quota` 时，只打印计划并以退出码 3 结束。env 的额度门放在任何联网动作之前。
- **统一脱敏**：所有写盘与终端输出都经过脱敏函数，覆盖令牌、邮箱、公网 IP、URL 内凭据和本机登记的凭据值。
- **自由度分级**：请求体、判决规则、脱敏、额度门是低自由度（脚本固定）；要不要测全部模型、加多少轮、怎么向用户解释适用范围是高自由度（`SKILL.md` 文字）。
- **用 exitCode 不用 process.exit()**：Windows 上带着未关闭的网络句柄强退会触发 libuv 断言崩溃（本机 Node 24.19.0 复现）。

## 验收条件

| 编号 | 模块 | 条件 | 类型 |
| --- | --- | --- | --- |
| AC-1 | 共同 | 手动专用双开关齐全：`SKILL.md` `disable-model-invocation: true` 且 `agents/openai.yaml` `allow_implicit_invocation: false` | script |
| AC-2 | identity | `list` / `plan` 零请求；`run` 未确认额度时退出码 3 且零请求；非法参数早失败 | script |
| AC-3 | identity | 指纹报告解析正确：判定、校准概率、有效样本数、无效原因 | script |
| AC-4 | identity | 身份判决规则与疑似/置信：后端以 `model_not_found` 拒绝时判 `MODEL_UNAVAILABLE`；整轮都是请求的模型判 `MATCH`；全部样本指向同一别的谱系且至少一整轮 ≥ 0.99 判 `SUBSTITUTED`；样本不足、分裂、同系列判 `INCONCLUSIVE`；疑似标记只在证据不够或样本分裂时出现且不改判决；置信分级 high / moderate / low / none | script |
| AC-5 | identity | 能力差分分类：`audio_too_short` 与正常完成为 `PRESENT`，“not supported”为 `MISSING`，`model_not_found` 为 `MODEL_UNAVAILABLE`，请求体错误为 `REQUEST_INVALID`，401 为 `AUTH_FAILED`；目录不声明音频时 `NOT_APPLICABLE` 且不发请求 | script |
| AC-6 | identity | `MATCH` 且 `MISSING` 且目录声明支持时记冲突；目录未声明时不记 | script |
| AC-7 | identity | 开销差分口径：只在有对照时给比值与判决，比值落在 `[0.75, 1/0.75]` 内记相近，缺失词元不按 0 计 | script |
| AC-8 | 共同 | 所有模块报告 / 终端 / 状态文件统一脱敏，不含令牌、API 密钥、URL 凭据、邮箱、原始账号 ID、完整出口 IP；先脱敏再截断；账号只显示 8 位哈希，出口历史只存地区与前缀哈希 | script |
| AC-9 | identity | codex 指纹经 `--codex-cli-path` 传原生 codex.exe 路径，且每样本另做一次离线打分 | script |
| AC-10 | identity | api 适配器只做指纹，密钥只经环境变量，不进命令行参数 | script |
| AC-11 | degrade | 降智统计判决正确：t 分位数精确；Newcombe 方法 10 含 φ 修正；准确率是能力判决的唯一依据；推理词元作为机制线索，缺失时不按 0 计算；小样本判 `INCONCLUSIVE` | script |
| AC-12 | degrade | 历史统计按账号、模型、档位拆分，样本不足不下结论，下降只标为线索，并列出混杂因素与记录是否陈旧；哨兵题组跨次完全相同 | script |
| AC-13 | degrade | 种子化题库真值正确（闭式解与穷举一致）；`codex exec` 输出能解析出分流事件 | script |
| AC-14 | degrade | sentinel / compare 只有在匹配（账号、模型、档位）且准确率尺子合格的标定存在时才给正式判决，否则只输出带 `EXPLORATORY_` 前缀的探索数据 | script |
| AC-15 | degrade | 现场命令（calibrate / sentinel / compare）未确认额度时只打印计划并以退出码 3 结束；非法参数早失败 | script |
| AC-16 | env | 代理变量解析（HTTPS_PROXY → ALL_PROXY → HTTP_PROXY、小写优先、NO_PROXY）、HTTP CONNECT 与 SOCKS5/5h 隧道、DNS / 系统代理 / 时区读取、三家本地配置识别登录方式 | script |
| AC-17 | env | Codex 官方证据按账号归属，多账号时不归给所选账号；登录账号或会话账号未知时不归属任何账号，也不判 `FLAG_CONFIRMED`；助手正文与用户粘贴文本不算证据；探针输出能识别分流；结论总是附带盲区 | script |
| AC-18 | env | 风险权重按厂商 × 登录方式区分；不支持地区与自报共享池判 HIGH；中转模式网络因子不适用；没有证据的项判 UNKNOWN，关注级别最多 `LOW_WITH_GAPS` | script |
| AC-19 | env | 除 `--ip` 外不向第三方发包；`--probe` 未确认额度时只打印计划并以退出码 3 结束，且发生在任何联网之前；`--offline` 不联网；非法参数与多余的位置参数早失败 | script |
| AC-20 | env | E5 周额度窗口线索：只取 10080 分钟窗口，重复快照去重，`resets_at` 的秒级抖动不拆窗口，缺时间的快照跳过，账号未知时不统计，按账号与套餐建基线（至少 3 个窗口），跨套餐不判断，附 caveats，不自动升级共享风险 | script |
| AC-21 | env | `--account` 支持指定账号哈希：证据与 E5 按它归属，目录里没有该账号的会话时退出码 1；哈希与 `--probe` 互斥，`--account current` 可与 `--probe` 同用；本机账号数（F12）仍按全部账号统计，近期会话都认不出账号时判 UNKNOWN；`--pooled` / `--billing-country` 只认用户自报 | script |
| AC-22 | env | 关注级别是启发式的，不是概率，不是降智证据；浏览器人工核对与 E4 提示保留 | script |
| AC-23 | 共同 | 默认路径与 schema 统一：`artifacts/ai-model-check/<stamp>/`、`~/.ai-model-check`（环境变量 `AI_MODEL_CHECK_STATE`）、`ai-model-check/*` | script |
| AC-24 | 共同 | `SKILL.md` 按三模块路由且只引用现存脚本；`run-tests.mjs` 聚合三套测试；三个 CLI 经 junction / symlink 调用时正常执行 | script |

## 迭代记录
<!-- 行格式: | 日期 | 改了什么一句 | 本轮 vs 上轮 won/lost/tie | 拆分建议结论(如有) |；只追加不回改 -->
<!-- 2026-12-24 之前的行来自三个被合并的技能（model-identity-check、codex-degrade-check、ai-env-check），按日期归并，方括号标出所属模块。 -->
| 日期 | 改了什么 | 轮次结果 | 拆分建议 |
| --- | --- | --- | --- |
| 2026-12-08 | [degrade] 首版：四旋钮题库 + 离线纵向扫描 + 双单侧等效性判决 | iteration-1：有技能 100% / 无技能 75%（每组 1 次，未达稳定性要求） | 未命中；单一技能 |
| 2026-12-09 | [degrade] 重写为两个模块：风控证据与环境风险 / 同题配对的变笨检测；修正 t 临界值错位与准确率近似检验；历史统计降级为线索；新增标定、哨兵与额度确认门；删除无出处的“516 墙”“恢复冷却期”等说法 | 未跑输出评测；iteration-1 评测题已过时，需重建 | 未评估 |
| 2026-12-09 | [degrade] 落实 GPT 与 Antigravity 两份独立审查：Newcombe 补 φ 修正；能力判决只看准确率；标定拆成两把尺子并加正式判决门；E5 降为线索、按套餐建基线，不再自动判 R5；日志按账号归属；R1 改为未核实；统一脱敏；探针加额度门；Windows 结束进程树；无效样本剔除 | run-tests 全过；未跑输出评测 | 未评估 |
| 2026-12-09 | [degrade] /simplify：修正 maskIp 对 IPv4 不打码的正则；会话警告与探针错误改为先脱敏再截断；超时杀进程树失败时 5 秒强制收尾；会话记录改为分块逐行读取并按行首类型过滤（实机全量扫描约 29s 降到 4s，可读超过 V8 单串上限的会话）；日志库计数合并为一次扫描并关闭连接；两个脚本的启动、额度门、落盘与入口改为共用；删除无人引用的导出 | run-tests 61/61；实机零额度复扫结论与修复前一致；未跑输出评测 | 未评估 |
| 2026-12-09 | [env] 首版：从 codex-degrade-check 拆出环境风控部分，扩到三家；零依赖代理传输 + 各家 trace 真实出口；按厂商 × 登录方式分权重；删除 E5；同路由不同网段时检出分流、不再推断 Google 地区 | run-tests 71/71；本机默认模式约 4 秒、报告无完整 IP；未跑输出评测（#217） | 已拆分：降智检测归 model-degrade-check |
| 2026-12-21 | [identity] 首版：三路信号（指纹 / 能力差分 / 开销差分）+ 对照账号 + 判决规则；codex 适配器按当天 4 个账号、14 个模型的实测写成；api 适配器只做指纹；fixtures 取自实测报告 | run-tests 58/58；未跑输出评测 | 未评估；单一技能 |
| 2026-12-21 | [identity] 用技能脚本对两个真实账号各跑 1 轮后被替换的账号只有 2 个有效样本、健康账号有 1 个样本翻到同谱系兄弟：引入谱系判断与疑似标记，指纹子进程显式传 CODEX_HOME，改用 exitCode 避免 Windows libuv 断言 | run-tests 65/65；实机 zb → INCONCLUSIVE + 疑似被替换 + MISSING + 词元比 5.13，pb → MATCH / moderate + PRESENT；未跑输出评测 | 未评估 |
| 2026-12-21 | [identity] 第二次实机运行暴露三处缺陷：后端 `model_not_found` 被报成“全部超时”、两个账号并行时中间文件互相覆盖、`plan` 不提示目录里没有的模型。新增 `MODEL_UNAVAILABLE` 判决，中间文件改放 `<报告名>.work/`，`plan` 提示缺失模型 | run-tests 全过（零失败）；实机 zb → SUBSTITUTED / high（6/6 luna），pb → MODEL_UNAVAILABLE；未跑输出评测 | 未评估 |
| 2026-12-22 | [identity] 首轮输出评测（iteration-1，被试 gpt-5.6-luna/high，3 题 × 2 臂）：with 13/17、without 9/17，题二两臂同分无区分度。with 臂失分暴露文档缺口：判决句混入旁证、缺失信号（`NO_CONTROL`）不写、`MODEL_UNAVAILABLE` 处置不具体。SKILL.md 新增「写报告时每个账号固定写这四行」并把 `MODEL_UNAVAILABLE` 处置写成权限/登录/`list`。题目侧修正 3 处断言（最小配置的置信代价与判决规则冲突、「单侧」测的是复述、夹具 note 与 22:14 测量记录矛盾） | iteration-1：with 13/17 / without 9/17 | 未评估；单一技能 |
| 2026-12-22 | [identity] iteration-2（同题库、改后的 SKILL.md，被试 gpt-5.6-luna/high）：with 94.4%（17/18）/ without 58.7%；vs it1 won 1 / lost 0 / tie 2。题一从 3/5 到满分、题三从 4/6 到 5/6，四行清单让被试把旁证、`NO_CONTROL`、`MODEL_UNAVAILABLE` 处置写对。评分者指出两处断言错误并已修正（题一 delta 断言 AC 编号应为 AC-4；题三「单样本只能 INCONCLUSIVE」与判决规则 6 冲突，改为「拿不到校准概率、SUBSTITUTED 不可能成立」）。题二两轮两臂同分，无区分度，题库待换 | iteration-2：with 17/18 / without 10/18 | 未评估；单一技能 |
| 2026-12-24 | 合并为 ai-model-check：model-identity-check 改名并吸收 codex-degrade-check 与 ai-env-check，三个模块分目录（identity / degrade / env）；统一报告目录、状态目录与 schema；原模块一的独立风控扫描不迁移，只把 E5 周额度线索并入 env 并新增 `--account`（与 `--probe` 互斥）；验收条件合并为 AC-1 至 AC-24；run-tests 聚合三套测试 | run-tests 203/203（identity 72、degrade 40、env 91；合并前 71 + 61 + 71，degrade 少的是已由 env 覆盖的风控扫描用例）；未跑输出评测；合并后的真实任务验收未做（脚本的判决逻辑未改，只有 env 新增 E5 与 `--account`） | 不拆分：三模块共用手动专用开关、额度门与脱敏口径 |
| 2026-12-24 | [共同] 修复双路代码评审的问题。脱敏：三份规则合成一份共享层，补上 identity 的 `sk-` / Bearer / IP / URL 凭据、api 密钥登记与 `lmfpd` 回显，补上 degrade 的 URL 凭据与 env 非登录账号的原始 ID。归属：账号未知时不再互相归属，F12 判 UNKNOWN。判决：`SUBSTITUTED` 按至少一整轮 ≥ 0.99 执行，与文档一致。E5：窗口按距离归并，无效快照跳过，去重键含套餐。其他：`--account` 找不到会话与多余位置参数早失败；探针模型按轮次时间挑选；经 junction 调用不再静默退出；命令改为在用户工作目录运行；登记 `model-identity-check` 的改名；`references/env` 改名为 `references/environment`，避开 `.gitignore` 的 `env/` | run-tests 231/231（identity 81、degrade 45、env 105）。实机验收（AC-8、AC-19、AC-23；零额度、只读本机、输出写临时目录）：identity `list --json`、env `--offline`、degrade `history` 退出码均为 0，schema 正确，输出与本机凭据逐一比对 0 命中。`codex exec` 链路只用假 codex 测过。NOT_RUN / 未验证（需用户同意）：identity `run`、env `--ip`、env `--probe`、degrade `calibrate` / `sentinel` / `compare`；env 默认联网模式本轮也未跑。未跑输出评测。历史出处：合并前 codex-degrade-check 的 iteration-1 记录（有技能 100% / 无技能 75%，对应重写前的版本，已作废）在 `3e38fff:.agents/skills/codex-degrade-check/history.json` | 不拆分 |
| 2026-12-24 | [共同] 三模块实机验收（用户授权；账号 `0e1ceeee` / `plan=pro` / `gpt-6.3-astra` / `low`，输出与状态均写临时目录并在审计后删除） | 零额度：`env-check` 默认联网模式退出 0（`env@1`、`SG/SIN`、`206.131.200.*`、3 个周额度窗口、0 泄露），`install-skills --target both --skills ai-model-check --dry-run` 两侧均 `created (1)`。耗额度与外发：`env-check --ip --models gpt-6.3-astra --probe --confirm-quota` 退出 0（`reputation` 2/2 ok、`probe.ran=true` count 1、`NO_DISCLOSED_FLAG`），`degrade-check sentinel --model gpt-6.3-astra --effort low --items 2 --confirm-quota` 退出 0（`sentinel@4`、`formal=false`），`identity-check run --steps fingerprint --rounds 1 --samples 3 --model gpt-6.3-astra --effort low --confirm-quota` 退出 0（`identity@1`、`MATCH / moderate`、`servedBy=gpt-6.3-astra`）。泄露审计扫描 12 个产出与 `.work/` 中间文件、8 个本机凭据值，秘密/公网 IP/邮箱/JWT/`sk-`/`Bearer` 均 0 命中。总耗时 105.34s，stderr 均为空。未验证：`degrade calibrate` / `compare`（高额度多轮配对）、`identity` 的 `capability` / `cost` 步骤与 `api` 适配器；输出对照评测按 `skill-release.md` 默认不跑 | 不拆分；三模块实机验收闭环 |
