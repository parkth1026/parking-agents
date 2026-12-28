# 技能分发的项目评审规则

适用于安装器、外部源、配置导入与工作台。评审者从仓库根目录执行命令。使用临时用户目录。不要操作真实安装目录。

## 先看用户后果

阅读全部变更。沿调用链找到可能写入的目录、回执和锁定清单。对每条路径分级，整批取最高级。行数不影响分级。

| 级别 | 触发条件 | 必须提供的证据和通过条件 | 阻断条件 |
| --- | --- | --- | --- |
| 深度 | 删除、覆盖、迁移、回执或锁定版本变化，包括间接调用 | 标准级证据，加对应的历史回归、正常写入、撤销或失败路径、重复执行。核对写前和写后文件、回执、登记。旧确认要在首次写入前失效。本地改动与保留文件必须完好。涉及恢复时读回恢复内容 | 任一意外写入、遗漏删除项、未验证旧确认、未跑受影响平台或缺少必需证据 |
| 标准 | 筛选、排序、路由展示等普通业务逻辑，无上述写入后果 | 列出输入和预期输出。实测命中、未命中、空集。工作台同时跑接口和对应页面交互。展示与实际操作一致 | 仅截图、仅编译、结果错误或缺少边界用例 |
| 快速 | 只改文字，不改命令、默认值、选择器、提示中的操作含义 | 检查差异和最终显示，核对链接、命令及参数。确认行为未变 | 文案误导、链接失效或缺展示证据。发现行为变化时重新分级 |

### 四次分级演练

| 样例 | 追踪到的后果 | 判定 |
| --- | --- | --- |
| 在同步分支新增一行删除目录调用 | 旧副本可能消失 | 深度 |
| 在技能列表按名称筛选，仅改变可见项 | 候选项可能漏显 | 标准 |
| 只修正空列表提示中的错别字 | 只影响阅读 | 快速 |
| 改按钮文案，同时改回执中的来源版本 | 下一轮更新依赖新回执 | 深度 |

平台差异按 Windows 的盘符、大小写和目录联接，macOS 的 Unicode 文件名和卷大小写设置，Linux 的大小写、权限位和符号链接分别验证。仅声明实际运行过的平台。用参数模拟另一平台只能证明对应分支。若变更依赖该平台的真实文件系统，缺实测时标为未验证，阻断该平台通过。

## 历史缺陷与复跑

测试名列给出唯一匹配的名称前缀。前三条命令用于单独定位问题。最终验收运行第四条命令。脚本同时检查实际用例名、用例数、退出码和预期断言。零命中、误命中或多命中都阻断通过。

| 编号与来源 | 触发条件与用户后果 | 当时遗漏的检查 | 风险 | 测试名与通过条件 |
| --- | --- | --- | --- | --- |
| A · [5b31cee](https://github.com/parkth1026/parking-agents/commit/5b31cee) 外部源缓存 | 已缓存的提交树多出 extra.mjs。再次安装可能把登记外的文件分发到新目录 | 命中缓存时没有重新核对整棵文件树 | 深度 | Codex #1 regression: tampered Tier-1 trees/ cache。添加和更新均拒绝被改动的缓存，第二个目标没有被创建 |
| B · [3a0e7ea](https://github.com/parkth1026/parking-agents/commit/3a0e7ea) 归档解包 | ZIP 本地文件头与中央目录文件名不同。用户可能接受条目身份不一致的归档 | 未逐字节比较两处文件名 | 深度 | Codex #7 & Claude P3-2 regression。报告 Local File Header filename mismatch，解包目录不存在 |
| C · [3a0e7ea](https://github.com/parkth1026/parking-agents/commit/3a0e7ea) 配置导入 | 预览后用户改写同名预设。旧导入可能覆盖并发编辑 | 预览摘要遗漏即将被覆盖的已有预设 | 深度 | Codex R2 #2, #3, #4。修改 team-race 后用旧摘要导入，必须返回 409 并要求重新预览 |

按 A、B、C 顺序运行。前两条对应 [外部源测试](../../tests/skills/test-external-sources.mjs)，第三条对应 [配置测试](../../tests/skills/test-presets-and-profile.mjs)。

```sh
node --test --test-name-pattern="Codex #1 regression" tests/skills/test-external-sources.mjs
node --test --test-name-pattern="Codex #7 & Claude P3-2" tests/skills/test-external-sources.mjs
node --test --test-name-pattern="Codex R2 #2, #3, #4" tests/skills/test-presets-and-profile.mjs
node tests/skills/replay-skill-review.mjs
```

### A、B、C 的命中检查

2026-12-16 对三条筛选命令分别复跑。以下摘录保留每条用例名的唯一前缀、实际耗时和计数。

| 缺陷 | 测试名匹配结果 | 耗时 | 计数 |
| --- | --- | --- | --- |
| A | ✔ Codex #1 regression | 5904.3118 ms | tests 1 / pass 1 / fail 0 |
| B | ✔ Codex #7 & Claude P3-2 regression | 6.7699 ms | tests 1 / pass 1 / fail 0 |
| C | ✔ Codex R2 #2, #3, #4 | 19654.2097 ms | tests 1 / pass 1 / fail 0 |

反向验证时，在临时副本中只把 A 的测试名前缀从 `Codex #1 regression:` 换成 `RENAMED regression:`。相同筛选条件下，Node 24.19.0 把测试文件本身计为 1 项通过，返回 0。评审脚本检查到输出不含指定测试名，报 `未命中指定测试 Codex #1 regression` 并返回 1。恢复原名后再运行，A、B、C 均通过。

### B、C 的失败和通过日志

2026-12-16，Windows，Node 24.19.0。[对照脚本](../../tests/skills/replay-skill-review.mjs)将当前实现、配置和测试复制到临时目录。A 直接运行现有测试。B 和 C 每次只撤去表中所列的校验，再恢复原文件。两次运行同一条测试。这里的旧行为来自隔离副本。脚本检查异常类型、断言行号和命中数量。依赖缺失、编译失败和其他断言失败均使演练失败。

| 用例 | 临时副本中撤去的代码 | 撤去后日志摘录 | 恢复后日志摘录 |
| --- | --- | --- | --- |
| B | skill-external-sources.mjs 中从 `if (Buffer.compare(localNameBytes, cdRawNameBytes) !== 0) {` 至对应右括号的三行，含抛出文件名不匹配错误的语句 | test-external-sources.mjs:788 · AssertionError [ERR_ASSERTION] Missing expected exception · pass 0 / fail 1 | pass 1 / fail 0 |
| C | skill-profile.mjs 的导入摘要数组中仅撤去 `existingTouchedPresetDigests,` 这一行 | test-presets-and-profile.mjs:1105 · AssertionError [ERR_ASSERTION] Missing expected exception · pass 0 / fail 1 | pass 1 / fail 0 |

## 评审实例与新增记录

以外部源更新为例。用户确认后可能删除模板，判为深度。

1. **源码观察**。从工作台的检查更新按钮追到 `POST /api/sources/update`，检查 `scripts/skill-external-sources.mjs` 的整批摘要和 `scripts/skill-install-batch.mjs` 的删除判定。列出会写入的目标、回执及登记文件。
2. **实测**。执行下方检查。核对预览、取消、旧确认拒绝、重新确认和第二次执行。用 [P0 逐条验收记录](skill-p0-acceptance.md) 中的文件摘要、浏览器断言和命中数量判定结果。工作台构建要串行运行。
3. **推断**。同一判断函数能降低命令行和工作台规则分叉的风险。这一判断不能代替任一入口的实测。
4. **未验证**。本次没有在 macOS 或 Linux 上使用真实文件系统复跑，也没有模拟断电。不能从 409 推断任意中途失败都能回滚。
5. **结论**。按验收记录限定通过范围。缺少旧确认失败时的落盘检查、对应历史用例或实际交互时，阻断通过。

```sh
node --test tests/skills/test-update-preview.mjs tests/skills/test-external-sources.mjs tests/skills/test-presets-and-profile.mjs tests/skills/test-pskills-cli.mjs
npm run test:skill-install-copy
node .agents/skills/verify-skill-installer/run-tests.mjs
npm run test:skill-manager
node .agents/skills/verify-skill-manager/run-verify.mjs --feature browse-catalog
npm --prefix apps/skill-manager run test:e2e -- --grep "Issue #272|Issue #287"
```

新增缺陷时，先在隔离目录复现，记下用户损失。再补一条能在目标行为处失败的测试。修复后原样复跑。把用例接到现有安装器测试、工作台接口测试或浏览器测试中。更新下表记录，并检查上面的验证入口能实际运行新用例。

最小记录模板

| 缺陷来源和子系统 | 触发条件 | 用户后果 | 遗漏检查 | 风险级别 | 测试文件和名称 | 复跑命令 | 预期结果和证据 | 目标平台及未验证项 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 提交或工单 | 输入及步骤 | 丢失或错误的内容 | 漏掉的条件 | 深度、标准或快速 | 可定位的用例 | 仓库根目录执行 | 通过与阻断条件 | 分平台记录 |
