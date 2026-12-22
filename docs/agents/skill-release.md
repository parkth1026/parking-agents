# 自研技能晋级约定

新技能在 `.agents/skills/` 孵化（项目级加载即可用，不参与安装）；`skills/` 是唯一安装源，分类即顶层目录（`deprecated`、`in-progress` 是生命周期分类，默认不被安装）。晋级包含 `git mv` 与登记两步。`config/skill-manifest.json` 是从 Git index（Git 索引）派生的发布清单，由 `scripts/build-skill-manifest.mjs` 根据 `git ls-files --cached` 生成，未跟踪文件不会被写入；`config/catalog.json` 是人工策展配置，定义套装与业务分类归属，脚本不会自动猜测分类。`node scripts/check-skill-registration.mjs` 与 `pre-commit` 会拦截漏登记。

## 晋级条件

晋级前核对两件事。当前版本的 `run-tests.mjs` 必须退出 0。审核人还要依据 `references/design.md` 的验收条件，确认真实任务的结果满足交付要求。

- 脚本或工具类技能在 `run-tests.mjs` 中测试输入、输出、边界和异常。
- 纯指令或规范类技能在 `run-tests.mjs` 中只检查结构契约（如 frontmatter、引用路径存在、模板字段和已知错误回归），不对散文措辞做字面匹配。
- 只检查技能文件存在、名称正确的脚手架测试不能证明任务完成。

### 按任务核验证据

1. 选一个能代表用途的真实任务，逐条检查本次承诺的验收条件。脚本可用真实输入和预期输出固化测试。工作流要检查关键步骤、异常处理和最终产物。规范或偏好要回放已知错误。分析、判断和创作要保留样例与评审结论。已有测试能证明的结果可直接引用。
2. 在 `references/design.md` 的迭代记录写明版本或日期、验收编号、输入或复现命令、实际结果、证据位置和未验证项。依赖宿主浏览器的单会话技能保留实机记录和会话链接，覆盖发送、等待、读回全文与转录落盘。模拟结果不能代替实机证据。
3. 核对触发范围。名字或语境触发的技能检查应触发和不应触发的请求。发现冲突或要量化准确率时，独立运行触发评测。手动专用技能逐项核对 `disable-model-invocation: true` 和 `allow_implicit_invocation: false`。两个开关都生效才免做自动触发检查。
4. 若承诺提升模型能力，按 [Creator 第 6 步](../../skills/workflow/parking-skill-creator/SKILL.md#第-6-步按决策验收)比较有技能和无技能的结果。需要选择版本时比较新版和旧版。只有同时要回答两个问题或用户明确要求时才跑三组。普通验收和缺陷回归不要求对照。

按实际运行保存记录。输出对照保留 `output-evals.json` 和 `history.json`，触发评测保留 `trigger-evals.json` 和 `trigger-benchmark.json`。未运行的评测不补空文件。保留既有历史，区分旧成绩与本次证据。

**任一交付条件失败或缺少必要证据时，暂停晋级。** 仓库不设统一通过率。对照平局不能证明增益。若增益是交付条件，须补充能检验该条件的任务和结果。

## 步骤

1. **孵化**：技能目录建在 `.agents/skills/<技能名>/`，项目级加载即可试用。
2. **验收**。先对当前版本执行自测。

   ```bash
   npm run evals -- --skill <技能名>
   ```

   命令只执行自测并列出可选记录。自测缺失或失败时返回非零。自测通过后，按上文核验任务结果。两项都通过才能继续。
3. **晋级**：选一个分类（`skills/` 顶层目录名），移动整个技能目录：

   ```bash
   git mv .agents/skills/<技能名> skills/<分类>/
   ```

4. **登记**：把新技能归入人工策展的 `config/catalog.json` 套装或业务分类，并同步更新 `config/skill-manifest.json`：

   ```bash
   node scripts/register-skill.mjs <技能名> --category <分类id>
   # 或归属套装：
   node scripts/register-skill.mjs <技能名> --suite <套装id>
   ```

   脚本不会自动猜测分类，也不会执行 `git add`。随后把技能目录与两份配置一起暂存：

   ```bash
   git add skills/<分类>/<技能名> config/catalog.json config/skill-manifest.json
   ```

   只移动技能目录而不登记时，`pre-commit` 运行的 `node scripts/check-skill-registration.mjs --staged` 会拦截提交。

5. **验证安装**：用新安装器干跑确认目标侧可见：

   ```bash
   node scripts/install-skills.mjs --target both --only <分类> --dry-run
   node scripts/install-skills.mjs --target both --skills <技能名> --dry-run
   ```

   确认无误后去掉 `--dry-run` 真跑也安全：`--only` / `--skills` 是外科手术式选择，只动选中的技能，**不做套装外清除**，目标里其余本仓链接原样保留。

6. **收尾**：`npm test` 全绿后提交。`in-progress` 与 `deprecated` 之间的移动同样是 `git mv`，随后运行 `node scripts/build-skill-manifest.mjs --write` 并暂存 `config/skill-manifest.json`；若从 `in-progress` 晋级到正式分类，还须按第 4 步登记 `config/catalog.json`。
