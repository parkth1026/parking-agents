# 工具与下载故障处理

## 个人工具配置

默认读取 `~/.config/parking-agents/download-video.json`；设置环境变量 `SKILL_ENV` 时优先读取该文件（或该目录下的 `download-video.json`）。优先级：`CLI > SKILL_ENV > 个人配置 > PATH`。

```json
{
  "yt_dlp": "/absolute/path/to/yt-dlp",
  "ffmpeg_dir": "/absolute/path/to/ffmpeg/bin",
  "proxy": "http://127.0.0.1:7890",
  "cookies_file": "/absolute/path/to/cookies.txt",
  "cookies_from_browser": "edge"
}
```

- 全部字段均可选；显式配置路径不存在、JSON 损坏或字段类型非法时立即报错（`INVALID_INPUT`，退出码 1），绝不静默回退 PATH。
- `proxy` 中的账号密码与敏感查询参数在 stderr 日志和 stdout JSON 中自动脱敏。
- `cookies_file` 与 `cookies_from_browser` 仅在显式配置或显式 CLI 参数传入时生效；CLI 认证参数覆盖个人配置。个人配置不进入技能包。

## 环境体检与工具缺失（`TOOL_MISSING`）

1. 先运行 `node <skill-dir>/scripts/download-video.mjs --doctor`，核对 Node（需 >=20 才满足 yt-dlp EJS 兼容）、`yt-dlp`、`ffmpeg`、`ffprobe` 四项状态。
2. 仅核查用户指定目录与 PATH，不遍历整块磁盘。
3. 需补充工具时，从 [yt-dlp 官方仓库](https://github.com/yt-dlp/yt-dlp) 获取当前发布版本并核验校验和；Windows 便携 FFmpeg 可核验 [Gyan 构建](https://www.gyan.dev/ffmpeg/builds/) 或官方推荐来源，确保 `ffmpeg` 与 `ffprobe` 同目录可用，不静默覆盖既有版本。

## YouTube Botgate 与认证指引（`AUTH_REQUIRED`）

- **能力边界**：脚本默认透传 `--no-js-runtimes --js-runtimes node:<当前Node路径>` 解决 YouTube EJS 挑战，但它**无法绕过出口 IP 级 Botgate**（如 `Sign in to confirm you're not a bot`）。
- **优先方案（低风险）**：切换干净、低风控的出口代理并通过 `--proxy` 传入重试。
- **次选方案（显式 cookies 文件）**：按 yt-dlp 官方导出指南操作：
  1. 打开浏览器**无痕/隐私窗口**，登录非主力小号并访问目标页面确认可播放；
  2. 导出 Netscape 格式的 `cookies.txt`；
  3. **立即关闭该无痕窗口**（避免打开的标签页触发 YouTube cookies 轮换导致导出文件失效）；
  4. 通过 `--cookies-file <路径>` 传入脚本。脚本会将该文件复制到受保护临时副本供 yt-dlp 使用并在结束后删除副本，原文件字节与修改时间保持不变。
- **风险提示**：YouTube 会轮换活跃会话的 cookies，高频自动化请求存在触发风控或限制账号的风险。`--cookies-from-browser` 仅在用户明确授权时透传，且同样受 YouTube cookies 轮换与本地浏览器文件锁影响；未获明确授权绝不自动读取浏览器凭据。

## 错误类型速查（7 码闭集）

| `error_type` | 常见原因 | 处理方式 |
| --- | --- | --- |
| `INVALID_INPUT` | 参数错误、非 HTTP(S) 或含内嵌凭据 URL、配置损坏、`--receipt` 已存在、输出目录联接逃逸 | 按 `next_action` 修正参数、配置或收据路径 |
| `TOOL_MISSING` | `yt-dlp`、`ffmpeg` 或 `ffprobe` 不可启动 | 运行 `--doctor` 定位缺失项并配置路径 |
| `AUTH_REQUIRED` | YouTube Botgate、登录/年龄/会员限制、HTTP 403 | 换低风控 `--proxy`，或按上文无痕导出 `--cookies-file` |
| `FORMAT_UNAVAILABLE` | `--min-height` 或 `--format` 无匹配流 | 运行 `--probe <URL>` 查实际可用分辨率与编码后调整参数 |
| `DOWNLOAD_FAILED` | 网络断开、提取器报错、HLS 缺片中止 | 检查网络与代理后重试；提取器过期时升级 `yt-dlp` |
| `VERIFY_FAILED` | 文件为空、损坏、非音频模式无视频流、时长偏差超 `max(2s, 2%)`、全片解码报错 | 保留 `retained_files` 排查，换新目录重下，不删除用户原文件 |
| `TIMEOUT` | 超过 `--timeout` 或下载阶段 `--idle-timeout`（已回收子进程树） | 检查网络或调大 `--timeout` / `--idle-timeout` 后重跑续传 |

## 常见行为说明

- **编码兼容提醒**：默认 `--profile compat` 优先 H.264/AAC，若源站仅提供 AV1/VP9/HEVC，会下载最佳原生流并在 `warnings` 提示播放器兼容性，不自动转码。
- **字幕单独拉取**：`--subs` 在主视频通过全片解码后执行，源站无对应语言字幕或字幕抓取失败只记入 `warnings`，不重下主视频。
- **合并静默期**：`--idle-timeout` 仅监控下载阶段；进入合并或后处理阶段后自动停用空闲计时器，仅受 `--timeout` 约束。
