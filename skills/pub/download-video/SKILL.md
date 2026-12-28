---
name: download-video
description: 用 yt-dlp 将 YouTube、Bilibili 等视频网页或 MP4/WebM/M3U8 媒体直链下载到本机，并用 FFmpeg 合并音视频、校验预期时长与全片解码。用户说下载这个视频、把视频保存下来、下载 B 站或 YouTube 视频、提取音频、下载分 P 或字幕、验证已有视频是否完整时使用。默认优先兼容 MP4 编码且不静默转码；不用于只看视频内容、截图、转录、上传或仅转换已有文件格式。
---

# 下载视频

把视频页面、分 P 或媒体直链保存到本机，并完成媒体探测、预期时长比对与全片解码验收。所有模式（`--help` 除外）在 stdout 输出单个 JSON 对象，下载进度与诊断信息输出到 stderr。

## 执行步骤

1. 从用户消息提取 URL，保留 `?p=N` 等必要查询参数。只接受无内嵌凭据的 `http://` 或 `https://` 链接；默认按单视频（`--no-playlist`）处理，用户明确要求多条分 P 时传入 `--items`。
2. 确定输出目录。优先使用用户指定目录；续下载沿用当前会话目录。首次调用未指定目录时，使用用户下载目录下按站点命名的子目录，并在汇报中给出绝对路径。
3. 环境不明或首次出错时先运行环境体检：

   ```text
   node <skill-dir>/scripts/download-video.mjs --doctor
   ```

   工具与配置优先级为 `CLI > SKILL_ENV > ~/.config/parking-agents/download-video.json > PATH`。配置损坏或路径无效时脚本立即报错，不静默回退 PATH。配置格式与故障排查见 [故障处理](references/troubleshooting.md)。
4. 执行单次下载与全片解码验收（以参数数组调用，避免经 shell 拼接 URL 或路径）：

   ```text
   node <skill-dir>/scripts/download-video.mjs --url <URL> --output-dir <绝对目录>
   ```

   - 默认行为：`--profile compat`（偏好 H.264/AAC 并合并为 MP4；源站无原生 H.264 时保留最佳原生流并在 `warnings` 提醒播放器兼容性，**绝不静默转码**）；并发 4 路分片（`--concurrency 4`）；开启缺片即中止；文件名带 `[<id>] [<format_id>]` 且绝不覆盖已有文件；默认收据不落盘（`receipt_path: null`），仅显式传 `--receipt <不存在路径>` 时独占写入。
   - 常用可选参数：
     - `--profile best`：保留最高原画与 MKV/原容器。
     - `--min-height <像素>`：按短边分辨率过滤（竖屏按短边），不满足时返回 `FORMAT_UNAVAILABLE`；升画质重下产生带新 `format_id` 的独立文件，不误复用旧低画质文件。
     - `--format <选择器>`：显式指定 yt-dlp 格式选择器（先用 `--probe <URL>` 查实际格式，不与 `--min-height` 混用）。
     - `--audio-only`：提取 MP3 并走独立全片音频解码验收。
     - `--subs <语言列表>`：主视频验收通过后单独拉取字幕（如 `zh-Hans,en`）；字幕失败或缺失只写入 `warnings`，不重下主视频。
     - `--items <范围>`：下载指定分 P 或合集项（如 `2` 或 `1,3`）。
     - `--proxy <URL>`：走显式代理（凭据在日志和 JSON 中自动脱敏）。
     - `--timeout <秒>` / `--idle-timeout <秒>`：默认总超时 1800 秒、下载阶段空闲超时 120 秒（合并静默期不触发），超时自动回收整棵子进程树。
5. 以 stdout JSON 中 `status: "success"` 为完成判据。进程退出、HTTP 200 或磁盘出现文件都不单独构成验收通过。
6. 回复时给出可点击的绝对文件路径、实际分辨率、时长、大小、编码、音轨状态、是否复用已有文件（`reused`）以及 `warnings`。失败时说明 `error_type`、`next_action` 与 `retained_files`，绝不删除用户已有文件，也不把失败产物称为已验证视频。

## 仅探测与仅验证

- 查看可用格式但不下载：

  ```text
  node <skill-dir>/scripts/download-video.mjs --probe <URL>
  ```

- 验证已有视频或音频文件（不修改原文件）：

  ```text
  node <skill-dir>/scripts/download-video.mjs --verify-only <文件绝对路径> [--audio-only] [--receipt <新收据路径>]
  ```

无音轨的合法视频默认可通过验证，并在结果中如实报告 `audio: false`。非 `--audio-only` 模式拒绝纯音频冒充视频。

## 认证与诚实边界

- 默认匿名下载。**未获用户显式参数或显式个人配置前，绝不读取浏览器 cookies**。
- 透传本机 Node 24 作为 yt-dlp EJS 运行时仅解决 YouTube JS 挑战，**不解决出口 IP 级反爬拦截**。遇到 `AUTH_REQUIRED` 时按 [故障处理](references/troubleshooting.md) 引导用户切换低风控 `--proxy`，或使用无痕窗口登录小号导出 Netscape `cookies.txt` 后关闭窗口再通过 `--cookies-file` 传入。
- `--cookies-file` 运行时自动复制到受保护临时副本供 yt-dlp 使用，结束后删除副本，原文件字节与修改时间不变。
- 本技能不包含格式转码，也不承诺所有站点或受 DRM 保护内容都可下载。全片解码与预期时长校验（容差 `max(2s, 2%)`）证明文件可完整解码且无明显截断，不保证特定第三方播放器的解码体验。
- 验收标准与架构取舍见 [设计说明](references/design.md)。升级后运行 `node <skill-dir>/run-tests.mjs` 完成离线回归。
