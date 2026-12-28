# 组件指南（React 路径）

基础层使用 React、TypeScript、Tailwind CSS 和 shadcn/ui 的 Radix 版本。业务层用组合和属性扩展。相同样式优先加 variant（变体）。保留原生语义，按钮中不能嵌套按钮。

| 文件 | 组件与用法 |
|---|---|
| [shell.tsx](../components/showcase/shell.tsx) | `renderPage` 接收英文 `title` 和 `sections(t)`。每节提供稳定 `id`、导航 `label`、标题 `heading` 和正文 `body`。`ShowcaseHeader` 与 `LanguageSwitcher` 共用原版标志和导航样式 |
| [comparison.tsx](../components/showcase/comparison.tsx) | `TechnologyHeader` 接收 `name`、`icon`、`detail`。`VideoComparison` 使用一条已同步的双画面视频，`chapters` 按秒升序、从 0 开始；字幕可传本地 WebVTT |
| 同上 | `ImageComparison` 接收两组标识 `routes` 与当前 `view`。`images` 顺序对应左右，默认 16∶9。`LinkedZoom` 统一倍率；放大后可拖动或用方向按钮；滑杆可点击并用键盘调整 |
| 同上 | `ViewpointSelector` 使用受控的 `value` 与 `select`。`Choices` 用原生单选组保证唯一选中。大图另传 `thumb` 缩略图，减少解码开销 |
| [content.tsx](../components/showcase/content.tsx) | `ProcessTimeline` 用 Tabs 切换步骤，至少传一步。`AssetGallery` 通过 Collapsible 原位展开，关键内容放在 `visible` 范围内 |
| 同上 | `CapabilityMatrix` 使用三列语义表格，第一列为比较项。`MetricSummary` 用 Card 呈现 `label`、`value` 和 `context` |

## 技术约定

- `t(英文, 简体中文)` 逐条翻译。不要用翻译后的标题作为持有播放或交互状态的组件 key，用稳定 id。
- 交互基础组件来自 [shadcn/ui](https://ui.shadcn.com/docs/components) 的 new-york-v4 注册表，源码在 `components/ui`，保留 [MIT 声明](../components/ui/LICENSE.md)。本地改过 `cn` 导入和 Slider 的 `thumbLabel`；更新时逐文件检查差异。
- 用 Radix 的 `asChild` 组合 `CollapsibleTrigger` 与 `Button`。图标用 lucide-react。阶段切换按需用 Motion。加其他效果库前，先检查离线依赖、授权和体积。
- 本地资源用 `import clip from "./clip.mp4?inline"` 导入。不写外部资源 URL。
- 只属于单个项目的交互或数据留在该页面目录，不放进 `components/`。
