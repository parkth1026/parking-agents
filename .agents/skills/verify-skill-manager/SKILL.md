---
name: verify-skill-manager
description: 验证本仓技能管理器 Web UI（apps/skill-manager）的用户路径——启动本地回环服务、按主导航驱动页面、核对侧效应与证据。在改 UI、本地 API、会话令牌或安装矩阵后使用。
---

# 验证技能管理器

从仓库根目录运行。项目级技能按本仓约定放在 `.agents/skills/`。CLI 安装路径另见 `verify-skill-installer`。功能入口在[验证地图](features/README.md)。

## Launch

使用 Git、Node.js 22 或 24、npm 和 Playwright Chromium。在新检出目录先安装依赖。前端变更后重新构建。

```sh
npm --prefix apps/skill-manager ci --no-audit --no-fund
npm --prefix apps/skill-manager exec -- playwright install chromium
npm --prefix apps/skill-manager run build
```

验证运行**不得**复用用户本机已开的管理器。为每一轮创建独立用户目录，并用 `port: 0` 绑定新端口：

```sh
node .agents/skills/verify-skill-manager/run-verify.mjs
```

该脚本会：

1. 建临时 `PARKING_AGENTS_HOME` / `HOME` / `USERPROFILE`
2. 动态 import `apps/skill-manager/server/server.mjs` 的 `startServer({ port: 0, open: false, trackRuntime: false })`
3. 等到返回的 `{ url, port, token, server }` 可用
4. 用 Playwright 驱动浏览器走完选定功能
5. 关掉 `server`，删临时 home；**保留** `artifacts/verify-skill-manager/<run>/` 证据

就绪信号：`GET http://127.0.0.1:<port>/api/health` 返回 `{ ok: true, pid, port }`，且 `Host` 为 `127.0.0.1:<port>`。页面 HTML 的 `<meta name="skill-manager-token">` 携带本轮会话令牌；浏览器驱动走页面，不必手写 `X-Session-Token`。API 直调时必须带该令牌。

## Doctor

在驱动前（或异常时）执行只读检查：

```sh
node .agents/skills/verify-skill-manager/run-verify.mjs --doctor
```

通过条件：

- `dist/index.html` 存在
- Playwright `@playwright/test` 可解析
- 若已有本轮 server：health `ok: true` 且 `pid` 等于本进程（或本轮记录的 pid）

单独执行 `--doctor` 只检查构建和模块解析。驱动时再核对服务身份。脚本在加载服务前设置临时用户目录，清除已登记的宿主配置目录和文件覆盖变量。

任何一项失败则停止驱动，不要碰用户已运行的 `18420` 实例。

## Drive

默认驱动地图里的「浏览技能仓库」：

```sh
node .agents/skills/verify-skill-manager/run-verify.mjs --feature browse-catalog
```

其它入口：

```sh
node .agents/skills/verify-skill-manager/run-verify.mjs --feature edit-prompts
node .agents/skills/verify-skill-manager/run-verify.mjs --feature local-status
```

稳定句柄（优先 ARIA）：

- 导航：`getByRole('navigation', { name: '主导航' })`
- 页：`技能仓库` / `本机状态` / `Global Instructions` / `历史`
- 品牌：按钮文案 `Parking Skills`
- 仓库标题：`getByRole('heading', { name: '技能仓库' })`

不要用坐标点击。不要驱动未经本脚本启动的实例。

## Evidence

证据目录：`artifacts/verify-skill-manager/<run-id>/`（仓库根；已 gitignore）。

每轮至少保留：

| 文件 | 内容 |
| --- | --- |
| `proof.json` | 命令、health、feature id、裁决 `PASS`/`FAIL`、观测摘要 |
| `aria.txt` | 驱动后主文档 ARIA 快照（或可见文本树） |
| `screen.png` | 截图，须能辨认 Parking Skills 品牌或当前页标题 |

证明标准：

- 走真实用户路径（主导航点击），不调用内部 React setter
- 同时保留「动作」与「结果态」（截图 + ARIA/文案）
- 有磁盘侧效应的功能（改 Global Instructions）须再读回文件或二次打开页核对
- 清理后重新打开 `proof.json` 与截图仍在

## Cleanup

`run-verify.mjs` 在 `finally` 里：

1. `server.close()`（只关本轮 server）
2. 删除本轮临时 home
3. **不删除** `artifacts/verify-skill-manager/<run-id>/`

失败轮次同样走 cleanup，避免端口与临时目录残留。

## Helpers

改导航、页面内容或验证脚本时，按[导航复核表](features/README.md#导航复核)重跑正常、受阻和恢复路径。复核旧版和撤掉一项检查的命令也在表下。

| 命令 | 作用 |
| --- | --- |
| `node .agents/skills/verify-skill-manager/run-verify.mjs` | 完整一轮：launch → doctor → drive → evidence → cleanup |
| `node .agents/skills/verify-skill-manager/run-verify.mjs --doctor` | 只读体检（可无 server；有 `--url`/`--token` 则查 health） |
| `node .agents/skills/verify-skill-manager/run-verify.mjs --feature <id>` | 指定功能 |
| `node .agents/skills/verify-skill-manager/replay-navigation.mjs` | 检查导航验证能否发现故障 |

维护地图用 `/maintain-verification-skill`。
