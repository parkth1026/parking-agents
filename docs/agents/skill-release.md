# 自研技能晋级约定

新技能在 `.agents/skills/` 孵化（项目级加载即可用，不参与安装）；`skills/` 是唯一安装源，分类即顶层目录（`deprecated`、`in-progress` 是生命周期分类，默认不被安装）。晋级包含 `git mv` 与登记两步。`config/skill-manifest.json` 是从 Git index（Git 索引）派生的发布清单，由 `scripts/build-skill-manifest.mjs` 根据 `git ls-files --cached` 生成，未跟踪文件不会被写入；`config/catalog.json` 是人工策展配置，定义套装与业务分类归属，脚本不会自动猜测分类。`node scripts/check-skill-registration.mjs` 与 `pre-commit` 会拦截漏登记。

## 门槛

晋级门槛不变：**评测五件套齐全 + 最新一轮 `run-tests.mjs` 退出码为 0（绿）**。

五件套固定为：`trigger-evals.json`、`output-evals.json`、`run-tests.mjs`、`trigger-benchmark.json`、`history.json`。仓库不设通过率数字门槛；每个技能自己的 `run-tests.mjs` 是唯一判定尺子。

**浏览器会话类例外**（核心循环依赖宿主浏览器、浏览器单会话且仅主 agent 可控，如 use-deepseek）：subagent 并行评测臂架构上不可行，五件套不适用。替代门槛为：`run-tests.mjs` 绿 + `references/design.md` 迭代记录中有一次带会话链接的实机冒烟记录（发送→等待生成完成→读回全文→转录落盘）。日后设计出可行的触发/输出评测口径时，回到五件套要求。

**手动专用类例外**（双开关硬关、仅用户显式 `/命令` 调用，如 ambitious）：无自动触发面，触发评测没有对象，`trigger-evals.json`/`trigger-benchmark.json` 不适用。替代门槛为：`run-tests.mjs` 绿 + 输出评测两件已沉淀（`output-evals.json`、`history.json`，断言引用 design.md 的 AC 编号）。若日后技能改为可自动触发，回到五件套要求。

## 步骤

1. **孵化**：技能目录建在 `.agents/skills/<技能名>/`，项目级加载即可试用。
2. **过门槛**：确认五件套齐全，并真实跑一轮：

   ```bash
   npm run evals -- --skill <技能名>
   ```

   `run-tests.mjs` 退出码不是 0 就先修技能或评测。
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
