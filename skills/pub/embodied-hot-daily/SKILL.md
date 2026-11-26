---
name: embodied-hot-daily
description: 运行具身智能HOT学习日报，复用本地后台的采集、模型分析、编辑、复核和发布，核对数据库回执与读者页面，报告发布、复用、预算延期或失败。用户要求运行 embodied-hot-daily 或更新具身智能HOT日报时使用。不用于其他行业、修改评分标准或建立第二套采集流程。
---

# embodied-hot-daily

本技能是本地网站的 orchestration (编排) 入口。生成逻辑全部留在后台。模型调用可能产生费用，继续使用项目现有预算。

## 执行

1. 默认项目为 `G:/GIT/AI_Embodied_Workflow/Embodied-AI-HOT`。其他部署先确认有 `modules/learning/scripts/run.ts`。不要打印密钥。
2. 访问 `http://127.0.0.1:3002/learning/status`。服务不可达时执行现有启动脚本；失败则停止，不重新安装数据库。

   ```powershell
   & 'G:\GIT\AI_Embodied_Workflow\Embodied-AI-HOT\deploy\local\start.ps1'
   ```

3. 用本技能脚本执行一次。默认复用已有当期；只有用户明确要求重新抓取或重写当期时添加 `--refresh`。

   ```powershell
   node 'C:/Users/parking/.codex/skills/embodied-hot-daily/scripts/run.mjs'
   ```

   可选参数：`--refresh`、`--repo <绝对路径>`、`--base <本机Web地址>`。脚本只调用原有 `run.ts`。队列最长等待25分钟；超时后检查已有jobId，禁止再投一份。
4. 读取脚本输出和记录文件。`PUBLISHED` 表示本次新稿通过检查；`ALREADY_PUBLISHED` 表示复用；`DEFERRED_BUDGET` 表示未生成；`BUSY` 表示已有执行。`FAILED`、`VERIFICATION_FAILED`、`INCOMPLETE` 均不能报成功。
5. 返回状态、日报日期与链接、采集结果、引用背景及检查范围。延期时按 `Asia/Hong_Kong` 显示 `nextAttemptAt`。不提高预算、不循环重投、不新增定时任务、不发送通知。每天08:00及补刊继续由现有worker调度。

## 证据范围

记录写入 `<repo>/.local/runtime/skill-runs/<唯一运行ID>.json`。脚本核对job输出、日报行、两张完成的模型回执、API内容与HTML标题。不保存原文、模型提示词或凭据。

模型复核属于 same-model review (同模型复核)，不等于独立事实核验。Guide仅支持个人非商业学习或已经取得授权的用途；本技能不变更知识源和使用范围。

## 校验

```powershell
node 'C:/Users/parking/.codex/skills/embodied-hot-daily/run-tests.mjs'
```

验收条件见 [references/design.md](references/design.md)。
