# 单主多从扇出编译（Fan-out Batch Ingest）

一次性将大批量原始素材（如数十本书或数百篇文档）并发编译进同一 wiki 时，不要让多个子代理直接争抢 `index.md` 与 `log.md`。采用「**主代理规划与单点合入 + 子代理无共享写页**」流水线。

## 步骤

1. **初始化骨架**：主代理先创建 `SCHEMA.md`（声明全部合法标签、扩展 `## Page Types` 与 `## Page Directories`）、`index.md`、`log.md`。工作文件一律放在 `{wikiDir}` **之外**的构建目录（如 `wiki-build/`）。
2. **机械化分轮与归属校验**：主代理将素材元数据（标题、作者、年份、版次限制）预提取进 `plan.json`，运行：
   ```bash
   node {skill-dir}/scripts/batch/plan-fanout.mjs --plan wiki-build/plan.json --out wiki-build --wiki "{wikiDir}"
   ```
   - **归属不相交与防孪生查重（Disjoint Ownership & Twin Guard）**：
     - 任意两个轮次不得拥有归一化同标题页面（`normalizeIdentityTitle` 去空白转小写，保留书名号等标点区分作品与概念，如 `《寓言》` ≠ `寓言`）。
     - **跨目录/空格变体同标题硬阻断**：拟建页若与库内既有页面（或既有 `aliases`）归一化标题相同（如库内已有 `entities/FlashAttention.md`，计划拟建 `concepts/Flash Attention.md`），无条件阻断报错；仅允许指向既有原路径且显式声明 `allowUpdate: true` 的原位增补轮。
     - **二元组近似重名门禁（Jaccard ≥ 0.50）**：拟建新页与既有页或同批其他计划页的字符二元组相似度 `>= 0.50` 时默认阻断并提示候选；主代理核实确属不同事物（`related ≠ same`，如 `FlashAttention-2` vs `FlashAttention-3`）后，在该页面项显式加 `"allowSimilar": true` 放行。
     - 脚本同时直接拦截 Windows/Obsidian 非法文件名字符（`: ? " * < > | / \`）。
   - **正面双清单**：脚本产出全量白名单 `planned-targets.txt` 及每轮专属 `rounds/<RID>.md`（正面列出本轮 `must_create` 与预提取元数据；清单外但属于 `planned-targets.txt` 的名字全部为 `link_only`）。避免「给全量名单再禁止建页」的否定式冲突。
3. **派发编译子代理**：每波并发子代理只写本轮 `must_create` 页面与 `reports/<RID>.json`，不碰 `index.md` / `log.md` / `SCHEMA.md` / 他轮文件。每个子代理交卷前必须跑子集零缺陷门禁作为完成判据：
   ```bash
   node {skill-dir}/scripts/validate-wiki.mjs --wiki "{wikiDir}" --report wiki-build/reports/<RID>.json --planned-targets wiki-build/planned-targets.txt
   ```
   该命令退出码为 `0` 才允许结束子代理任务。
4. **波次单点合入**：每波子代理全部返回后，主代理运行：
   ```bash
   node {skill-dir}/scripts/batch/merge-wave.mjs --wiki "{wikiDir}" --reports wiki-build/reports/R01.json wiki-build/reports/R02.json --planned-targets wiki-build/planned-targets.txt
   ```
   脚本先逐份复验 `--report` 与波次内撞名（任一失败则拒绝改动 `log.md` / `index.md`），通过后按「先追加 `log.md`、再重读合并 `index.md`」写入。
5. **收官整库校验与独立审查**：全部波次与主题 MOC 页合入后，跑不带 `--report` 的整库 `validate-wiki.mjs`（确认未兑现的计划链接清零、总分 `>= 9.0`、断链 `= 0`），并按 [review-checklist.md](review-checklist.md) 派只读审查代理抽检跨源语义冲突。

## 子代理报告格式（`reports/<RID>.json`）

```json
{
  "round": "R01",
  "pages": [
    {
      "path": "sources/B04 Shape Up.md",
      "title": "B04 Shape Up",
      "type": "source",
      "tags": ["book", "product-flow"],
      "desc": "Basecamp 六周固定时间预算的产品开发方法"
    }
  ],
  "issues": ["源素材缺口或未建页候选说明"]
}
```
