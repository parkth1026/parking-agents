# 下载视频技能设计

## 意图与触发场景

- 触发模式：语境触发
- 用途：把用户提供的 YouTube、Bilibili 等视频页面、指定分 P 或 HTTP/HTTPS 媒体直链（MP4/WebM/M3U8）下载到本机，执行媒体探测、预期时长比对与全片解码验收，并支持音频提取、字幕后置拉取、独立格式探测、环境体检和已有文件校验。
- 非触发边界：不用于只总结视频内容、截图、音视频转录、上传视频、剪辑或纯本地格式转换。

## 设计取舍

1. **精简 4 文件纯 Node 架构**：运行代码严格控制在 4 个零依赖 `.mjs` 文件（入口 `scripts/download-video.mjs` + `scripts/lib/config.mjs`、`scripts/lib/process.mjs`、`scripts/lib/media.mjs`），采用 `node:util` `parseArgs` 单一扁平 CLI、2 态 `status`（`success` / `failed`）与 7 个核心 `error_type` 闭集。不自建 `planner`、不拆多层薄包装、不内建易碎站点 HTML 爬虫（抖音与小红书先依赖 `yt-dlp` 原生提取器）。
2. **单次下载取预期时长与防覆盖**：取消下载前强制二次站点提取（避免加重 YouTube 风控），通过单次调用的 `--print-to-file` 同时取得最终路径与预期时长；输出模板升级为 `%(title).120B [%(id)s] [%(format_id)s].%(ext)s` 配合 `--no-overwrites`，既保留 `yt-dlp` 原生 `.part` 断点续传，又彻底阻断低画质升级时误复用旧文件。
3. **兼容预设且不静默转码**：默认 `--profile compat`（`-S vcodec:h264,res:1080,acodec:aac`，合并容器 MP4）；源站无原生 H.264 时保留最佳原生流并在 `warnings` 提醒兼容性，守住“不做格式转码”边界；HTTP 媒体直链保持原容器不变。
4. **安全边界与进程回收**：所有外部调用走 `spawn(..., { shell: false })` + 参数数组 + `--` 终止符；入口与输出目录边界双向 `realpathSync` 归一化以兼容 Windows Junction/POSIX Symlink 并拦截联接逃逸；`--cookies-file` 走受保护临时副本并在结束删除，原文件零改动；日志与 JSON 自动脱敏；Windows 超时经 `taskkill /PID <pid> /T /F` 回收整棵子进程树，`--idle-timeout` 仅作用于下载阶段避免误杀合并静默期。
5. **收据默认不落盘与诚实披露**：默认仅在 stdout 输出单条精简 JSON（`receipt_path: null`），仅显式传 `--receipt` 时预检不存在并以 `flag: 'wx'` 独占写盘。明确区分 Node 24 EJS（解 JS 挑战）与出口 IP 级 Botgate，并如实记录已实测与未实测范围。

## 验收条件

| 编号 | 条件 |
| --- | --- |
| AC-1 | 全部外部进程经 `shell: false` 参数数组与 `--` 执行；拒绝非 HTTP/HTTPS 或含内嵌凭据 URL（退出码 2）；入口与输出目录经 `realpathSync` 归一化，支持 Windows Junction 启动并拦截输出目录内部联接逃逸。 |
| AC-2 | 默认显式透传本机 Node 24 EJS；`--doctor` 准确报告 Node EJS 兼容状态与 `yt-dlp`/`ffmpeg`/`ffprobe` 状态；`--probe` 复用同一参数构造器只探测不下载。 |
| AC-3 | 默认 `--profile compat` 优先 H.264/AAC 且不静默转码（非 H.264 写入 `warnings`）；`--min-height` 按短边过滤且不满足返回 `FORMAT_UNAVAILABLE`；文件名含 `[%(format_id)s]`，画质升级产新文件不误复用旧低画质文件，同格式重跑保护原文件哈希不变并标记 `reused: true`。 |
| AC-4 | 启用 `--abort-on-unavailable-fragments` 与默认 4 路并发；同一次下载通过 `--print-to-file` 取得预期时长并向 stderr 转发实时进度；验收阶段校验文件存在、媒体流合法（非 `--audio-only` 拒纯音频冒充视频，无音轨视频合法报告 `audio: false`）、实际时长偏差不超 `max(2s, 2%)` 且全片解码无错退出 0。 |
| AC-5 | `--timeout` 与下载期 `--idle-timeout` 超时回收整棵子进程树（Windows `taskkill /T /F`）并返回 `TIMEOUT`，不误杀合并静默期；失败保留产物路径于 `retained_files` 且不删除用户原文件。 |
| AC-6 | 默认收据不落盘（`receipt_path: null`），显式 `--receipt` 独占写盘（`flag: 'wx'`）且拒绝覆盖旧收据；`--cookies-file` 走临时副本并清理、原文件未改；敏感凭据脱敏；YouTube Botgate 映射为 `AUTH_REQUIRED` 与官方无痕导出/代理指引，绝不静默抓浏览器 cookies。 |
| AC-7 | 支持 `--audio-only`（独立全片音频解码验收）、`--subs`（主视频通过后拉取，失败进 `warnings` 不重下主视频）、`--items` 与 `?p=N` 分 P、`--proxy` 与配置 `CLI > SKILL_ENV > 个人配置 > PATH`（坏配置拒回退）。 |
| AC-8 | 单入口离线回归 `run-tests.mjs` 全绿且清理临时目录；实机完成 B 站单视频及指定 `?p=N` 分 P 下载与全片解码验证；通过仓库 `quick-validate.mjs`、`evals` 与 `check:fast` 门禁。 |

## 迭代记录

| 日期 | 改动 | 证据与限制 | 拆分建议 |
| --- | --- | --- | --- |
| 2026-10-03 | V1：从三次真实下载提取单视频下载与验证流程，加入个人工具配置。 | 16 项回归通过。实机下载 `BV1ms411z7Jz`（1920×1080、195.01s、有音轨）与 Mappedin WebM（1280×720、38.10s、无音轨）全片解码通过。模型对照与触发评测 NOT_RUN。 | 无需拆分。 |
| 2026-12-28 | V2 精简高可靠版：按 4 文件架构重构并晋级至 `skills/pub/download-video`，登记入 `config/catalog.json` `ops` 分类；补齐 Junction `realpathSync`、Node 24 EJS、代理与 cookies 临时副本脱敏、`compat` 预设、`[%(format_id)s]` 防误复用、单次 `--print-to-file` 与实时进度、预期时长容差、`idle-timeout` 与子进程树回收、2 态 7 错误码、默认不落盘收据以及 `--doctor`/`--probe`/`--audio-only`/`--subs`/`--items`。 | 离线高信号回归 `run-tests.mjs` 32/32 通过且清理临时目录（含 3 轮进程树回收稳定性复测）。`--doctor` 报告 Node 24.19.0 (`ejs_compatible: true`)、yt-dlp 2026.12.12、ffmpeg、ffprobe 均就绪。B 站实机冒烟通过：单视频 `BV1ms411z7Jz`（`30080+30280`，1920×1080，`h264`+`aac`，195.01s，43767764 字节，全片解码通过）；指定分 P `BV17x411w7KC/?p=2`（`30016+30216`，640×360，`h264`+`aac`，205.73s，10920651 字节，精准落盘 `p02` 且全片解码通过）。未验证项：YouTube 真机授权/代理下载、抖音/小红书原生提取器真机验证与全局宿主 `pskills` 覆盖均留待交付后人工复核，不宣称已实测通过。 | 维持 4 文件极简内核，不拆多余薄层。 |
