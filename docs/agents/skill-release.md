# 自研技能晋级约定

新技能在 `.agents/skills/` 孵化（项目级加载即可用，不参与安装）；`skills/` 是唯一安装源，分类即顶层目录（`deprecated`、`in-progress` 是生命周期分类，默认不被安装）。晋级包含 `git mv` 与登记两步。`config/skill-manifest.json` 是从 Git index（Git 索引）派生的发布清单，由 `scripts/build-skill-manifest.mjs` 根据 `git ls-files --cached` 生成，未跟踪文件不会被写入；`config/catalog.json` 是人工策展配置，定义套装与业务分类归属，脚本不会自动猜测分类。`node scripts/check-skill-registration.mjs` 与 `pre-commit` 会拦截漏登记。

## 晋级条件

晋级前核对三件事：

1. **遵守 [parking-skill-creator 技能必含标准](../../skills/workflow/parking-skill-creator/SKILL.md#技能必含标准)**：`quick-validate.mjs` 退出 0，`SKILL.md`、`references/design.md`（四节与 `AC-N`）、`agents/openai.yaml`、`run-tests.mjs` 齐全，触发模式声明与 `description`/开关一致，无宿主工具名与孤儿资源。
2. **当前版本的 `run-tests.mjs` 必须退出 0**。
   - 脚本或工具类技能在 `run-tests.mjs` 中测试输入、输出、边界和异常。
   - 纯指令或规范类技能在 `run-tests.mjs` 中只检查结构契约（如 frontmatter、引用路径存在、模板字段和已知错误回归），不对散文措辞做字面匹配。
   - 只检查技能文件存在、名称正确的脚手架测试不能证明任务完成。
3. **真实任务验收通过**：审核人依据 `references/design.md` 的验收条件，确认真实任务的结果满足交付要求。

### 按任务核验证据

1. 选一个能代表用途的真实任务，逐条检查本次承诺的验收条件。脚本可用真实输入和预期输出固化测试。工作流要检查关键步骤、异常处理和最终产物。规范或偏好要回放已知错误。分析、判断和创作要保留样例与评审结论。已有测试能证明的结果可直接引用。
2. 在 `references/design.md` 的迭代记录写明版本或日期、验收编号、输入或复现命令、实际结果、证据位置和未验证项。依赖宿主浏览器的单会话技能保留实机记录和会话链接，覆盖发送、等待、读回全文与转录落盘。模拟结果不能代替实机证据。
3. 核对触发范围。名字或语境触发的技能检查应触发和不应触发的请求。发现冲突或要量化准确率时，独立运行触发评测。手动专用技能逐项核对 `disable-model-invocation: true` 和 `allow_implicit_invocation: false`。两个开关都生效才免做自动触发检查。
4. 输出对照（`with_skill/without_skill` 或 `with_skill/old_skill`）**不是晋级前置条件**。仅当用户明确要求验证能力增益或对比新旧版本时，按 [Creator 第 6 步](../../skills/workflow/parking-skill-creator/SKILL.md#第-6-步按任务验收)执行对照并保存记录；默认不跑，也不为凑齐文件补跑。

按实际运行保存记录。输出对照保留 `output-evals.json` 和 `history.json`，触发评测保留 `trigger-evals.json` 和 `trigger-benchmark.json`。未运行的评测不补空文件。保留既有历史，区分旧成绩与本次证据。

**任一必含标准不合规、自测失败、真实任务验收未通过或缺少必要证据时，暂停晋级。** 仓库不设统一通过率；若用户明确要求对照且结果为平局，如实记录未证明增益。

## 步骤

1. **孵化**：技能目录建在 `.agents/skills/<技能名>/`，项目级加载即可试用。
2. **验收**。先对当前版本执行标准校验和自测。

   ```bash
   node skills/workflow/parking-skill-creator/scripts/quick-validate.mjs .agents/skills/<技能名>
   npm run evals -- --skill <技能名>
   ```

   前者校验 `SKILL.md` 与必含文件规范，后者只执行自测并列出可选记录（自测缺失或失败时返回非零）。两者通过后，按上文核验真实任务结果，全部通过才能继续。
3. **晋级**：选一个分类（`skills/` 顶层目录名），移动整个技能目录：

   ```bash
   git mv .agents/skills/<技能名> skills/<分类>/
   ```

   若存在对应的 `.claude/skills/<技能名>/SKILL.md` 引导存根，同时移除：

   ```bash
   git rm .claude/skills/<技能名>/SKILL.md
   ```

   遗留指向已移出 `.agents/skills/` 的悬空存根会被 `node scripts/check-skill-registration.mjs` 拦截。

4. **登记**：把新技能归入人工策展的 `config/catalog.json` 套装或业务分类，并同步更新 `config/skill-manifest.json`：

   ```bash
   node scripts/register-skill.mjs <技能名> --category <分类id>
   # 或归属套装：
   node scripts/register-skill.mjs <技能名> --suite <套装id>
   ```

   脚本不会自动猜测分类，也不会执行 `git add`。若 `config/catalog.json` 或 `config/skill-manifest.json` 已有未提交改动，`register-skill.mjs` 会在 stderr 输出 `WARN:`，提示核对 `git status`，避免将无关改动混入本次提交。随后把技能目录与两份配置一起暂存：

   ```bash
   git add skills/<分类>/<技能名> config/catalog.json config/skill-manifest.json
   ```

   只移动技能目录而不登记时，`pre-commit` 运行的 `node scripts/check-skill-registration.mjs --staged` 会拦截提交。

5. **验证安装**：用新安装器干跑确认目标侧可见：

   ```bash
   node scripts/install-skills.mjs --target both --only <分类> --dry-run
   node scripts/install-skills.mjs --target both --skills <技能名> --dry-run
   ```

   确认无误后去掉 `--dry-run` 真跑也安全：`--only` / `--skills` 是外科手术式选择，只动选中的技能，**不做套装外清除**，目标里其余本仓安装原样保留。默认模式把目标目录联接到仓库，需要副本时加 `--mode copy`。

6. **收尾**：先运行 `npm run check:fast` 快速反馈，再运行完整 `npm test`，全绿后提交。`in-progress` 与 `deprecated` 之间的移动同样是 `git mv`，随后运行 `node scripts/build-skill-manifest.mjs --write` 并暂存 `config/skill-manifest.json`；若从 `in-progress` 晋级到正式分类，还须按第 4 步登记 `config/catalog.json`。
