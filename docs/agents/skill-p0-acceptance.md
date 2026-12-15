# 技能分发 P0 逐条验收

2026-12-16 在 Windows 上用 Node 24.19.0 完成复核后的验收。安装器和工作台代码对应提交 `d682abb`。历史对照脚本与本记录一同提交。使用临时用户目录、项目目录和本机 Git 仓库。所有结果限定为本地工作区。未验证 macOS、Linux、真实公网服务及进程中途终止后的跨目录回滚。

## 原始缺陷复现

从 `5b89131` 读取 scripts、config、package.json 和 skills/pub/mindmap 到临时目录。加入当前 test-update-preview.mjs。使用 `--test-name-pattern="#285 external preview|#287 missing local source"` 执行两条用例。旧代码在两个行为断言处失败。当前代码两项通过。

| 旧行为 | 原始断言日志摘录 |
| --- | --- |
| #285 错误确认未触发 409 | `AssertionError [ERR_ASSERTION]: Missing expected exception.` |
| #287 全量查询遗漏移走的目录 | `AssertionError [ERR_ASSERTION]: missing local source must remain listed` |

## [#285 更新前确认删除清单](https://github.com/parkth1026/parking-agents/issues/285)

| 标准 | 结果 | 复核证据 |
| --- | --- | --- |
| AC-1 | 通过 | [预览测试](../../tests/skills/test-update-preview.mjs) 的 external preview 比较预览前后的整个临时目录。文件 template 变成目录后，清单分别列出删除 template 和增加 template/new。[复制测试](../../tests/skills/test-skill-install-copy.mjs) 的 preservedUserFiles 另验保留清单。冲突目标在 skipped 中给出原因 |
| AC-2 | 通过 | 伪造摘要返回 409。通过命令行提交旧摘要返回非零及 preview_changed。拒绝前后的目录摘要见下文。工作台提示重新预览，两份回执保持原文 |
| AC-3 | 通过 | target choice 用例只改项目选择，或只改将被删除的子目录内文件，旧确认均失败。临时反转来源目录和已装目录的 readdirSync 返回值，先断言两处顺序均改变，再验证摘要和明细相等。其余三个入口分别测试空目标新增文件和已有副本待删除文件被改写，第一处均未被提前写入 |
| AC-4 | 通过 | 外部更新无人值守时 completed 为 0，heldBack 为 1，旧模板仍可读。普通安装、预设同步、配置导入各有两份旧副本，均返回完成 0、暂缓 2 和待确认原因。重新确认后完成 2、暂缓 0，再执行均为 0。外部源重新预览并确认后按清单更新。再次执行返回 kept，副本摘要不变。[浏览器用例](../../apps/skill-manager/e2e/smoke.spec.mjs) Issue #272 验证取消、拒绝过期确认和重新确认后的实际文件 |
| AC-5 | 通过 | 双目标中仅干净副本删除旧子目录，另一处用户写入的 mine 保留。复制测试覆盖保留文件、备份、恢复及冲突。工作台另跑共享副本与独立目录的保护场景 |
| AC-6 | 通过 | install、sync、import 用隔离发布清单分别在两个全局目录安装 v1。v2 保留原始来源文件，只从发布清单移除 old.txt，同时修改 SKILL.md 并新增 new.txt。逐目标核对清单、暂缓前后的文件及回执摘要、过期拒绝与最终落盘。外部源在项目目录用 pskills update --json 读回真实文件。浏览器对两个全局目录执行确认 |

脱敏清单，来自本轮 `external preview`。每个物理目标分别包含 changes、skipped 和 heldBack。执行时把本次预览返回的 preview 原值传给 `--expected-preview`。拒绝后重新获取，禁止自动重试旧确认。

```json
{"name":"demo-preview","added":["template/new"],"modified":["SKILL.md"],"removed":["template"],"preserved":[]}
```

按相对路径排序，连续向 SHA-256 输入每个文件的相对路径和原始字节。临时目录包含项目副本、安装回执、来源登记以及测试用来源。下列数据来自同一次运行。临时路径和回执时间会影响不同运行的摘要。

| 检查点 | SHA-256 |
| --- | --- |
| 拒绝前 | `9320127697bee849d045f4dd1c88a99732559d89075056ee8ab74dd710ac1ab6` |
| 拒绝后 | `9320127697bee849d045f4dd1c88a99732559d89075056ee8ab74dd710ac1ab6` |

## [#286 可复跑的项目评审规则](https://github.com/parkth1026/parking-agents/issues/286)

| 标准 | 结果 | 复核证据 |
| --- | --- | --- |
| AC-1 | 通过 | [AGENTS.md](../../AGENTS.md) 的项目评审段直接链接[评审规则](skill-review.md)。缺陷表和新增模板均含来源、后果、遗漏检查、命令与通过条件 |
| AC-2 | 通过 | A 核对缓存树，B 核对 ZIP 文件名，C 核对配置导入的并发编辑。用 git show 逐项核对 5b31cee、3a0e7ea 的测试与修复。三个筛选命令各命中 1 项。隔离副本中只改 A 的用例名，原命令仍返回 0，评审脚本识别零命中并返回 1 |
| AC-3 | 通过 | 规则按用户后果分三级。每级规定证据、通过与阻断条件。混合变更取最高级 |
| AC-4 | 通过 | 人工按表演练。一行删除为深度，筛选为标准，纯文案为快速，文案加回执为深度。平台差异与未验证范围单独记录 |
| AC-5 | 通过 | [隔离对照脚本](../../tests/skills/replay-skill-review.mjs) 分别撤去 B、C 的校验。两例均因未抛出预期异常失败。恢复后分别通过。差异、日志行号和命令见评审规则 |
| AC-6 | 通过 | 规则以外部源更新为例，区分实测、源码观察、推断、未验证。缺证据阻断。新增步骤指明如何将用例接入已有测试 |

## [#287 逐技能检查来源](https://github.com/parkth1026/parking-agents/issues/287)

下表中 Git 场景使用[外部源测试](../../tests/skills/test-external-sources.mjs)。按 `#287` 匹配。命令行与工作台比较使用[工作台接口测试](../../apps/skill-manager/test/update-health.test.mjs)。

| 标准 | 结果 | 复核证据 |
| --- | --- | --- |
| AC-1 | 通过 | 无登记时为 empty。移走本地来源后，全量与指定来源均返回原来源 ID、受影响的 demo-preview、source_missing 和 retry。移回后为 up_to_date。归档返回 unsupported，界面说明不支持更新 |
| AC-2 | 通过 | 只改仓库文档时远端提交变化，两个技能都为 up_to_date，计划写入 0 处。只改 A 时，A 为 update_available，B 为 up_to_date。父级 .gitattributes 触发重新规范化后，读回脚本从 CRLF 变成 LF。检查阶段锁定版本不变 |
| AC-3 | 通过 | 远端提交移除 A 后，A 为 source_gone，B 为 up_to_date。执行结果逐目标列出 ext-alpha、source_gone 和“来源已移除该技能，保留副本”。批量执行前后的用户文件、回执和登记相同。恢复 A 后再次检查可见更新 |
| AC-4 | 通过 | 移走 Git 远端、指定不存在的旧提交、在有效提交上故意写错 A 的基线摘要，均为 error。比较失败时 A 只允许 retry，B 仍为 up_to_date。去掉基线摘要为 unknown。两者都没有显示最新或来源已移除 |
| AC-5 | 通过 | 8 条 Git 登记共用 6 个分支，main、dev 各重复一次。计数替身实际收到 6 次查询，最大并发 4。预取尚未完成时能写入新的分支。Git 故障未中断本地来源检查 |
| AC-6 | 通过 | 并发改分支后旧请求返回 409，重新读取仍为 switched。命令行与 HTTP 对比四轮，状态依次为 empty、complete、partial_failure、complete。每轮的摘要、来源明细及计数一致。浏览器 Issue #287 对照接口核对正常、丢失、恢复、归档四次显示，均无确认更新按钮。浏览器使用预置归档登记，模块测试另用实际 ZIP 文件 |
| AC-7 | 通过 | A 同时出现上游变化和用户修改。检查分别报告 update_available 和 localChanged，动作只允许 review_local。检查前后对比安装文件、回执、登记原文一致 |

**自动化兼容性**。执行 `pskills update --dry-run --json` 时，只要出现 source_missing、error 或 unknown，汇总为 partial_failure，进程返回 1。仍会输出其他来源的检查结果。无人值守脚本需要保留并解析该 JSON。此前全量检查会漏掉丢失的本地目录并返回成功。现在空登记、只有不支持更新的归档或正常完成时返回 0。source_gone 表示已核实上游移除该技能，保留副本并报告跳过。

下列为计数替身的脱敏输出。每个 Git 登记含两个技能，因此故障影响 16 项。另有一个本地技能正常返回。

```json
{"calls":["a","b","c","d","dev","main"],"peak":4,"status":"partial_failure","counts":{"error":16,"up_to_date":1},"completed":0,"heldBack":0}
```

## 复跑与结果

在仓库根目录依次运行。工作台构建共用输出目录，串行执行。前四组共 125 项，按各组的报告计数。后续独立验证和提交门禁的复跑不再累加。

复核时发现三份旧记录早于最后一次代码修改。本表使用 2026-12-16 的新记录。最后一次修改代码或测试文件的时间为 00:04:48。以下时间为新加坡时间，按本轮日志最后写入时间记录。

| 命令 | 本机结果 |
| --- | --- |
| `node --test tests/skills/test-external-sources.mjs tests/skills/test-presets-and-profile.mjs tests/skills/test-pskills-cli.mjs tests/skills/test-update-preview.mjs` | 36/36 |
| `npm run test:skill-install-copy` | 58/58，另有安装入口隔离检查通过 |
| `npm run test:skill-manager` | 21/21，含类型检查与静态检查 |
| `npm --prefix apps/skill-manager run test:e2e` | 浏览器 10/10 |
| `node tests/skills/replay-skill-review.mjs` | 3 个指定用例均命中，2 组先失败、恢复后通过 |
| `node tests/skills/test-install-skills.mjs` | 00:08:38，run-evals 和 skill-links 均通过，覆盖交互安装、卸载与清理 |
| `node .agents/skills/verify-skill-installer/run-tests.mjs` | 00:05:54，PASS |
| `node .agents/skills/verify-skill-manager/run-verify.mjs --feature browse-catalog` | 00:06:04，browse-catalog PASS |
