# 测试

```bash
npm test
```

零依赖，纯 Node。没有 `node_modules`，没有 lockfile，没有测试框架 —— 只有 `node:test` 和 `node:assert`。

---

## 为什么这些测试值得存在

**技能加载在所有平台上都是静默失败。** frontmatter 缩进错了、目录嵌套深了一层、`openai.yml` 写成了 `.yml` —— 没有报错、没有警告、没有日志。那个技能只是从此再也不被调用。仓库里的 `.copilot/agents/Simplify.md` 就以这种状态存在了很久，没人发现。

所以这里的测试不是"验证功能正确"，而是**把静默失败变成响亮失败**。

---

## 三层结构

### 1. 结构断言 —— `tests/skills/`

| 文件 | 守住什么 |
|---|---|
| `test-skill-discovery.mjs` | `skills/` 树能被发现：递归到 `SKILL.md` 为止、category=第一段（matt-skills 子组归为 matt-skills）、frontmatter 可解析且 `name` 与目录名一致、套装排除的分类真实存在、`agents/openai.yaml` 命名正确、`.agents/skills/` 孵化位保持扁平、仓库根 `AGENTS.md` 存在（session-start 注入源） |
| `test-install-skills.mjs` | junction 的全量语义（create/keep/repoint/convert）、三档套装排除、套装外清除、`--only` / `--skills` 绕过排除、跨分类同名 clash、卸载全清、`resolveTargetKeys` 目标解析矩阵（缺省/both/all/显式，含 workbuddy / gemini 检测）、dry-run 不落盘创建目标目录、宿主自管文件（`_bm_*.json`、`.trash`）不报不碰；同一段还调用 evals 入口夹具 |
| `test-install-modes.mjs` | `link` 与 `copy` 两种安装模式：纯函数规划、联接归属判定、重复安装零写入、模式切换、本地改动与外来条目保护、卸载共享副本后不留断链、预览失效返回 409、第 1 层来源回退、技能脚本经联接启动。全部使用临时仓库 |
| `test-run-evals.mjs` | evals 按名字在 `.agents/skills/` 与整个 `skills/` 树解析技能、`--list` 仅列记录。可选记录不影响自测。缺自测或执行失败返回非零，晋级另行核验任务结果 |
| `test-no-tool-names.mjs` | **铁律一**：技能正文只写动作，不写任何 harness 的工具名 |

`test-no-tool-names.mjs` 是整套改造的支点。动作语言纪律没有编译器保证 —— 它靠的是人不写错。这个测试是唯一的自动防线。

豁免名单见该文件 `ALLOWLIST`：`skills/third-party/` 下的上游同步技能保持正文原文，工具名转换类技能（`claude-to-vscode-skill-converter`、`making-skills-cross-platform`）的主题就是工具名对照表，`workflow-interview/references/asking.md` 是带无工具回退的提问工具能力说明，`parking-skill-creator/references/eval-models.md` 记录各宿主固定评测模型的调用参数。新增豁免必须在 `ALLOWLIST` 注明理由；若该分类在 `package.json` `check:repo` 的扫描范围内，还须同步其 `--allow`。

### 2. Hook 输出契约 —— `tests/hooks/`

`test-session-start.mjs` 用三种环境变量组合真实执行 `hooks/session-start`，断言每个平台**恰好一个**顶层 JSON 字段。

这条断言是防双重注入的核心：**Claude Code 会同时读 `additional_context` 和 `hookSpecificOutput`，且不去重**。多输出一个字段，AGENTS.md 约定就被注入两遍。

### 3. Doc-contract 测试 —— `tests/harnesses/`、`tests/pi/`

大部分平台无法在这台机器上安装或驱动，写不出端到端测试。**能钉住的是契约**：

- manifest 声明了该 harness 真正会读的字段
- 注入器指向的文件确实存在（Gemini 的 `@`-include 指向不存在的文件时会静默加载空内容）
- 内联工具映射点名了该平台真实拥有的工具
- 每个带版本号的 manifest 都登记进了 `.version-bump.json`
- Shape B 插件的去重逻辑真的能挡住第二次注入

`tests/pi/test-pi-extension.mjs` 额外断言：**实际注入的 `piToolMapping()` 覆盖关键映射与降级指引**。它是 Pi 映射的唯一真源（曾经与 `references/pi-tools.md` 双份维护，后者已随引导技能移除）。

---

## doc-contract 测试不能证明什么

它证明契约没烂，**不证明端到端能跑通**。

`docs/porting-to-a-new-harness.md` 附录 A 的「验证」一列如实区分了这两者。测试全绿不是把 ⚠️ 改成 ✅ 的理由 —— 只有跑过 Part 3 的验收测试并留下 transcript 才是。

## 验收测试（人工）

每个能实际运行的 harness，开一个**干净会话**，发一句不含技能名的话：

> 帮我写个 PowerShell 脚本检查磁盘空间

`ps1-creator` 必须在**写任何代码之前**自动触发。触发不了，说明技能发现或会话开始注入没生效 —— 技能全都躺在磁盘上没被调用。

冒烟快检：问「你现在有哪些 parking skills？」。发现与注入都生效的话模型知道自己有。
