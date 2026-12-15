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
