---
name: fix-dots
description: 诊断这台 Windows 电脑的 Dots 本机连接不可用、Offline、连接故障复发，并在用户明确要求重启后验收恢复；按当前官方包和运行进程取证，保留本机任务。
---

# Windows Dots 连接诊断与恢复

默认执行只读 Diagnose + Preflight，先交付当前原因和证据。
有资源复制失败证据时，可以准备新的未使用镜像；启动恢复由用户显式授权并手动执行。

## 边界

- 保留当前任务、应用进程、活动数据库和原始日志。
- 动态发现官方安装包、运行 PID、路径、版本、启动时间；固定版本或历史 hash 不能作为当前目标。
- 本技能不默认结束或重启应用，不改全局环境变量、权限、登录、安装或活动数据库。
- 恢复资源只写入新的 generation；默认根目录为 `%LOCALAPPDATA%\OpenAI\Codex\repairs\dots`，输出不得位于技能目录。
- 使用脚本的结构化结果；异常、缺少字段、超时分别保留原始证据，不能补成成功。

## 1. 只读诊断

在 PowerShell 7 中以技能绝对路径调用：

```powershell
$skillRoot = Join-Path $env:USERPROFILE '.codex\skills\fix-dots'
& (Join-Path $skillRoot 'scripts\Get-DotsDiagnosis.ps1')
& (Join-Path $skillRoot 'scripts\Start-ChatGPT-Dots-Repaired.ps1') -PreflightOnly
```

完成条件：记录 JSON 的 running/installed identity、freshness、events、copyProbe 和 launch receipts。
核对事件时间与进程启动时间；区分当前运行实例、当前安装版本和历史恢复实例。
记录日志最后修改时间及读取时间；零新增行可能是缓冲，不能称为实时观测或故障消失。
仅打开旧日志时，将当前运行状态保留为未知。

## 2. 按证据分支

| 证据 | 下一步与完成条件 |
| --- | --- |
| prepare 阶段 `copyfile` 失败，源位于官方 `codex-app-tools`，目标为 executor | 读取 [复制故障恢复](references/recovery.md)，核对源属性、原生复制探针及实际 Appx 卷。`InstallLocation` 显示 C 盘时也要解析包根 Junction。确认非系统卷加密触发失败后，优先交付单应用迁移方案。 |
| HTTP、TLS、认证或 rendezvous 错误 | 按具体事件定位网络、证书、认证或服务端阶段；报告错误及时间，镜像不作为该分支修复。 |
| UI 只有 Offline | 获取对应后端事件与 freshness；证据不足时报告未定位，保留进程。 |
| 已连接但 permissions 缺授权 | 报告连接层已通过及授权层未通过；由用户完成当前 UI 授权，再验证一次本机操作。 |
| 日志缺失、陈旧或写入不明 | 报告可观测性不足；保留最新落盘事件，不能用无错误推导健康。 |
| 官方包路径、协议或 capability 已变化 | 记录实际发现；脚本不能安全识别时停止恢复，更新适配后重新预检。 |

多个错误可以并存；为每项分别记录证据，不将复制错误解释为所有 Offline 的原因。
历史恢复只有进程级覆盖时，普通启动或更新后可能不再使用它；此结论应由启动收据和当前身份支撑。
没有证据时只报告“当前是否应用覆盖未知”，不能猜测配置已丢失。
用户报告“恢复入口有效，普通打开又失败”时，按 recovery.md 的“启动入口复发”对照两次启动的日志，再检查实际包卷和日常入口。恢复快捷方式只作临时方案。

## 3. 临时镜像的准备与手动切换

选用临时镜像时，按 recovery.md 的 Prepare、ValidateGeneration 和手动启动流程操作。
先在当前终端完成 Preflight、Prepare、ValidateGeneration，确认可用后再交付退出与启动步骤。
Prepare 生成 unused 镜像仅验证准备过程，不表示连接成功，也不要求退出当前应用。
用户明确授权启动后，仍由用户保存任务、完全退出应用，再手动运行完整 `-Launch` 命令。Launch 会新建并校验独立 generation，不复用预准备镜像。
脚本的 CIM guard 只拒绝冲突，不能结束任何应用；进程仍存在时停止切换。
Launch 是真实切换，不能作为门禁、fixture 或测试命令试跑。

## 4. 分层验收

每层使用 `PASS / FAIL / NOT_RUN / BLOCKED`，附可核对的证据时间与路径：

| 层 | PASS 的必要证据 |
| --- | --- |
| PATTERN | 当前事件与所选故障分类匹配；复制分支须有复制错误和源探针证据。 |
| PREFLIGHT | 动态发现的当前安装身份和只读探针通过；不推导应用运行健康。 |
| GENERATION | 新镜像校验通过，源身份、清单、路径约束和保护检查相符。 |
| LAUNCH | 手动启动收据与实际新 PID、路径、环境覆盖相符。 |
| CONNECTED | 新实例的、时间对应的日志出现 rendezvous connected 等明确连接证据。 |
| AUTHORIZED | 当前 UI 或等价可核对结果证明 Dots 本机访问授权有效。 |
| LOCAL_TASK | 用户授权的一次实际本机任务成功，并有结果读回。 |

只准备了资源时，CONNECTED/AUTHORIZED/LOCAL_TASK 均为 NOT_RUN。
历史 `connected to rendezvous` 只证明当时连接，不证明当前连接、授权或任务成功。
等待 30 秒没有新日志不判成功；结合日志缓冲、进程寿命和后续落盘继续判断。

## 5. 输出与停止条件

报告当前原因、证据新鲜度、已完成层及未验层；明确哪些是事实、历史记录或推断。
需要手动切换时，只给使用本次已预检脚本的一条完整启动命令及 RepairRoot 路径，说明必须先保存任务并完全退出。
无需切换时直接说明，不把普通重启描述成已验证修复。
出现来源不明、源在准备期间变化、路径/ACL 校验失败、运行进程冲突或 capability 不兼容时停止相应恢复步骤。
保留已完成诊断和输出路径；不能以连接目标为由越过进程、权限或数据边界。

## 维护验证

修改脚本后运行技能根目录的 `node run-tests.mjs`，其中包含恢复和诊断脚本的离线回归。
测试与真实恢复分开报告；fixture 通过不替代实际连接、授权和本机任务验收。
