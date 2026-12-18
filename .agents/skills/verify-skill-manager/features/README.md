# 技能管理器验证地图

从仓库根运行 [验证技能中的命令](../SKILL.md)。每一轮使用独立临时用户目录与新端口，不复用本机已开实例。CLI 安装/卸载见 `verify-skill-installer`。

## Baseline preconditions

- `apps/skill-manager/dist/index.html` 已构建。
- 用 `run-verify.mjs` 启动；`open: false`，`port: 0`，`trackRuntime: false`。
- 设置 `PARKING_AGENTS_HOME`、`HOME`、`USERPROFILE` 指向本轮临时目录。
- Doctor 通过后再驱动。
- 绝不驱动非本轮启动的实例。

## Driving conventions

- 从技能仓库首页开始，除非功能文件另有前置。
- 优先 ARIA role 与 accessible name。
- 浏览器动作由 `run-verify.mjs` 内 Playwright 执行。
- 清理临时 home 与 server；保留证据目录。

## Proof and skip reporting

- 证据含动作与结果态（ARIA + 截图 + `proof.json`）。
- 截图须能辨认品牌或当前页标题。
- 写盘功能须二次读回证明。
- 达不到前置时记失败原因，不改用别的入口冒充通过。

## Features

- [浏览技能仓库](./browse-catalog.md) — 主导航进入仓库、可见标题与套装/列表。
- [编辑 Global Instructions](./edit-prompts.md) — 打开提示词页、选择宿主文件、读回内容。
- [查看本机状态](./local-status.md) — 打开本机状态页、看到目录/问题区。

## 导航复核

先按[启动说明](../SKILL.md#launch)准备依赖、构建和浏览器。从完整 Git 检出目录执行。每条路径单独启动临时服务和浏览器。复核程序只在试验页捕获点击，记录目标、拦截标记、点击前及最终页面。产品和受测判据不接收判分表。

| 条件 | 浏览仓库 | 打开指令 | 本机状态 |
| --- | --- | --- | --- |
| 正常 | 通过 | 通过 | 通过 |
| 拦截所有主导航点击 | 在指令页失败 | 在指令页失败 | 在状态页失败 |
| 只拦截进入本机状态 | 在状态页失败 | 通过 | 在状态页失败 |
| 解除拦截后重跑 | 通过 | 通过 | 通过 |

浏览时先看仓库，再到指令页、仓库、状态页，最后点品牌回仓库。每一步都要同时看到当前导航和对应内容。仓库要有标题和可见的实际套装或技能，预设卡不计。指令页要有标题和可编辑的文本框，未登记文件时允许页面只显示「暂无已登记的全局指令文件。」。状态页要有标题和技能目录或异常筛选区。此处只验证打开页面。若要证明保存成功，必须另做写入和读回。

逐条执行。前两条特意保留缺陷，预期各退出 1。不能只凭退出码验收。

```sh
node .agents/skills/verify-skill-manager/replay-navigation.mjs --baseline
node .agents/skills/verify-skill-manager/replay-navigation.mjs --omit-status
node .agents/skills/verify-skill-manager/replay-navigation.mjs
```

1. `--baseline` 从 Git 读取 `4d07571` 的旧检查，使用当前构建。预期 5 条受阻路径仍报通过，复核标为 `MISSED`。
2. `--omit-status` 只在内存副本里撤掉浏览路径对状态页的检查。预期仅 `block-status browse-catalog` 漏报。
3. 默认运行使用当前检查。4 条应过路径和 3 条恢复路径均要退出 0，标为 `OK`。5 条受阻路径须在表中指定步骤退出 1，标为 `DETECTED`。全部相符时复核退出 0。

查看命令打印的 `artifacts/verify-skill-manager/navigation-*/report.json`。先核对提交、平台、构建摘要和各行脚本摘要，再看 `route`、`trace`、`failureAt`、`failedPage`、`result` 与 `exit`。沿 `proof` 打开逐步记录、同目录文本和截图。旧版没有逐步断言，用下一次点击前的页面和最终页面还原路径。缺历史、缺依赖、服务身份不符、拦截未生效、证据缺失或不明超时都无法判定。看到 `INCONCLUSIVE` 或命令中断时先排除环境问题，再重跑。

应过路径在已知页面失败时标为 `UNEXPECTED_FAILURE`，需检查产品和判据。导航动作或失败步骤不符时标为 `WRONG_STEP`。两者都阻止复核通过。导航角标不参与判断。指令页仅在显示约定空态且导航正确时允许没有标题。驱动源码定位点缺失或重复时，先修正复核脚本再运行。

复查宿主隔离时，给父进程设置带唯一标记的虚构配置路径。核对报告的 `excludedOverrides` 列出这些变量、每条记录的 `overrides` 为空，页面文本不含标记。报告只记录变量名。

## 在其他领域复用

先固定逐项期望，再构造能骗过旧检查的错误，最后恢复。虚构库存表中，甲和乙应各有 7 件和 3 件。调换后共 10 件，核总数仍通过，按品类核对却能指出甲少 4 件、乙多 4 件。恢复为 7 和 3 后两种检查都通过。这只能检验核对方法。真实库存还需要独立盘点。
