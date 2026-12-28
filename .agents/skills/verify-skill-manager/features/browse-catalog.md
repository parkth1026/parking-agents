# 浏览技能仓库

用户打开技能管理器后，应能从主导航进入技能仓库，看到品牌与仓库标题，并看到套装或技能列表区域。

## Sub-features

- `nav-skills` 从任意页回到技能仓库。
- `hero-visible` 页面展示「技能仓库」标题与 Parking Skills 品牌。
- `catalog-body` 套装卡片或技能列表至少一处可见。

## How to get to it (user POV)

- 启动管理器后默认落在技能仓库。
- 点击主导航「技能仓库」。
- 点击顶栏「Parking Skills」品牌按钮。

## Driving it with Playwright (run-verify.mjs)

Preconditions:

- 本轮 server 已启动且 Doctor 通过。
- 浏览器打开本轮 `url`（含会话 token meta）。

- **确认默认页。** 打开 `url`。可见 `getByRole('heading', { name: '技能仓库' })` 与品牌文案 `Parking Skills`。
- **离开再返回。** 点击主导航 `Global Instructions`，再点击 `技能仓库`。标题再次可见。
- **品牌回首页。** 进入 `本机状态` 后点击 `Parking Skills`。回到技能仓库标题。
- **Proof.** 保存 ARIA/文本树与截图到本轮证据目录；`proof.json` 记录 feature=`browse-catalog`。

## Gotchas

- 未构建 `dist` 时页面可能 503；先 build。
- 复用本机 18420 会混入真实用户状态；必须用本轮临时 home + 新端口。
- 套装 ID/文案可能随 catalog 变更；证明「有列表/套装区域」，不要写死某一个第三方技能名作为唯一依据，除非地图另行锁定。
