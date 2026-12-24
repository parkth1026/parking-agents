# 构建与验收

本文件只写命令与检查项。步骤顺序由 `playbooks/` 决定。

命令在本技能目录下执行。路径相对于本技能目录，另有说明的除外。

## 选择构建路径

| 条件 | 路径 |
|---|---|
| 新建页面，且需要对比、步骤切换、联动缩放等交互 | A. React 组件 |
| 更新已有 React 页面 | A. 在任务的构建目录改 `templates/<名>/` 源码后重新构建；不能直接编辑打包后的脚本 |
| 更新带 `showcase:` 注释的原生 HTML，或制作只有图文的轻量静态页 | B. 原生 HTML；保留现有技术栈，只需要 Node 运行时，不装依赖 |

## A. React 组件

环境：Node.js 22.12+ 或 24 LTS；安装依赖时需要访问 npm 仓库。

交付页面在**任务构建目录**里构建，不写入技能目录。技能目录若是安装器管理的副本，在里面新增文件或安装依赖后会被判为本地已改动，安装器此后跳过它的更新和卸载。维护公共层的构建在源码仓库的技能目录进行，见 `playbooks/shared-layer.md`。

1. 在任务目录新建构建目录，例如 `<任务目录>/showcase-build/`。从技能目录复制工具链，保持相对路径不变：`assets/`、`components/`、`templates/`、`scripts/react/`、`index.html`、`package.json`、`package-lock.json`、`tsconfig.json`。
2. 在构建目录执行 `npm ci`。
3. 选一个模板，把整个目录复制到 `templates/` 下的新目录，例如 `templates/site-review/`。目录名匹配 `^[a-z][a-z0-9-]*$`，且该目录不能已存在。保留基准模板与测试。允许归档的素材才能放进受控目录。
4. 修改新目录的 `index.tsx`。替换所有 demo 引用、数据、插图和文案。
5. 在构建目录执行 `npm run build -- site-review`。入口 `scripts/react/pages.mjs` 生成 `dist/site-review.html`。`dist/` 是临时目录。
6. 验收通过后，把单文件复制到任务指定的交付路径。保留构建目录里的页面源码以便重新生成，`node_modules/` 可删除。不要把客户资料加入公共模板。

`npm test`（构建目录内执行）只检查三个基准示例（comparison、process、capability）。可设 `SCREENSHOTS=1` 留存示例截图。测试示例不能作为客户成果。检查真实交付页用 `npm test -- <交付文件.html>`：离线打开，查控制台错误、外链请求、320~1440 px 横向溢出、语言切换、页头点击目标小于 44 × 44 px，以及点导航后目标被页头遮住。

浏览器只用 Playwright 内置 headless shell（`chromium.launch({ headless: true })`，不传 `channel` 或 `executablePath`）。不要启动系统 Chrome 或 Edge 的新 profile：Chromium 153 及以上每个新 profile 触发一次 Windows 登录失败，多次后账户被锁。启动失败就停下并报告，不换浏览器。

## B. 原生 HTML

新建（`--new` 拒绝覆盖已有文件）：

    node scripts/build-page.mjs demo.html --new --title "Scene Agent"

1. 编辑 `main`、页面专用样式和脚本。导航写在 `<!-- navigation -->` 注释对之间。
2. 保留 `showcase:theme` 和 `showcase:header` 两对边界。公共区由生成器写入。
3. 静态文案按 `assets/page.html` 写两份同级元素。动态页面调用一次 `Showcase.mount((index, code, save) => {...})`。新页默认按 `en`、`zh-CN` 排列，索引为 0、1。`save` 表示用户主动切换。旧页刷新时保留已有语言顺序，按 `code` 选择译文。
4. 正文按需组合 `lead`、`eyebrow`、`section`、`figure`、`figcaption`。页面专用规则只控制内容区。
5. 迁移旧页面时，先把正文和导航接入 `assets/page.html` 的结构，再更新。未接入的 HTML 不能直接传给更新命令。
6. 更新已接入的文件时去掉 `--new`，保持原有锚点。

## 验收

两条构建路径都要对最终交付文件执行以下检查。交付文件不在本技能目录下时写绝对路径。默认上限为 10 MB（10,000,000 字节）。按文件实际字节数计入所有内嵌资源和编码开销。不要用压缩包大小或素材大小代替。超出默认上限时，按 `references/narrative-patterns.md`「素材取舍」精简后重测。

    node scripts/check-size.mjs "<交付文件.html>"

1. 连续构建两次，文件哈希相同；导航和媒体没有丢失。
2. 在构建目录运行 `npm test -- <交付文件.html>`（命令见上文「A. React 组件」）。覆盖 320、390、768、1440 px 和布局断点两侧。检查横向溢出、控制台错误和网络请求。需要截图时用内置 headless shell，不用系统 Chrome 或 Edge。
3. 验证导航目标、英文和简体中文切换、用户指定的其他语言、选中态、键盘焦点、正文和动态交互。对比页先看英文最长名称和配置。
4. 切换语言时，机位、缩放和播放位置保持不变。切换单侧配置时，参照画面保持不变。逐项验证联动、复位、滑杆和触屏纵向滚动。
5. 文字对比度至少 4.5∶1；图标在高像素密度下清晰。
6. 对照原始素材，按正常尺寸和页面最大倍率检查关键细节、颜色与对齐。确认首屏可见关键对照。实测视频播放与章节跳转，核对剪辑点前后画面、两侧同步和标注时长。大视频另测内存占用。
7. 审阅后重新打开公开入口，检查语言、术语和匿名要求，并按 `references/disclosure-checklist.md` 完成披露核对。
8. 记录每份成品的实测大小、保留的关键点、精简内容、画质检查结果、验证范围、未验证项和可复现的问题。已证实的共性问题补进模板或本节。
