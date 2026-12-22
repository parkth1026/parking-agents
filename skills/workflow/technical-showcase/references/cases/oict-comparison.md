# 案例：OICT 港口场景（原生 HTML 基准）

本文件记录一个已交付案例的具体取值，用作参考，不作为通用规范。不要把港口项目的事实、媒体或结论复制到其他案例。

目录：`agent/product/2026-12-18-OICT-CAD港口场景生成能力说明书/`（相对仓库根）

| 文件 | 类型 | 参考点 |
|---|---|---|
| `Scene-Agent.html` | 流程演示 | 输入 → 关键操作 → 结果；锚点 `start` |
| `OICT2-Horizon-WebGL-UE.html` | 对比演示 | 双路线并排、机位库、联动缩放、配置切换 |

## 对比页的具体取值

- 方案名统一为 `WebGL` 与 `Unreal Engine`，不混用 `UE`、`UE Runtime`。
- 标题栏：深蓝灰底 `#203e4e`，白色名称，浅灰蓝配置文字 `#d6e4ea`，分隔线 `#526c79`。
- 图标放在等大白色圆角底上：桌面 32 px，窄屏 26 或 22 px。
- 历史交付的语言配置仅用于兼容性回归。公开版提供 English 与繁體中文；`?review=1` 增加简体中文。

## 刷新基准案例

只在需要刷新这两个原生基准案例时执行（PowerShell，仓库根）。`$skill` 填本技能目录的绝对路径：

    $skill = '<本技能目录的绝对路径>'
    $dir = 'agent/product/2026-12-18-OICT-CAD港口场景生成能力说明书'
    node "$skill/scripts/build-page.mjs" "$dir/Scene-Agent.html" --title "Scene Agent" --top start
    node "$skill/scripts/build-page.mjs" "$dir/OICT2-Horizon-WebGL-UE.html" --title "Render Comparison"
