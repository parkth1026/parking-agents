# 技能分发 P1 逐条验收

2026-12-16 在 Windows 上使用 Node.js 24.19.0。P1 的基线为 `215a627`。在 `638f217` 上复现链接启动故障后，另用 Node.js 22.15.1 和 24.19.0 复测 #288。测试使用临时用户目录、临时项目和本地 Git 仓库。浏览器连接到本机随机端口。以下结果只覆盖实测环境。

## [#288 写入前核对命令行接口](https://github.com/parkth1026/parking-agents/issues/288)

| 条件 | 实测结果 | 可复查证据 |
| --- | --- | --- |
| AC-1 | 通过。首次查询未创建登记目录。已有登记时，查询前后 5 个文件的合并摘要相同。 | [命令行测试](../../tests/skills/test-pskills-cli.mjs) 的 `#288 protocol`，含定位文件、来源登记、项目正文及两个回执 |
| AC-2 | 通过。显式路径、仓库、登记和 PATH 均有成功用例。显式路径无效、登记损坏和已登记文件失效均未调用 PATH。 | [桥接测试](../../skills/pub/manage-skills/run-tests.mjs) 的定位用例与 `testProtocolGuard` |
| AC-3 | 通过。旧协议、缺少能力、无效 JSON 和错误身份各触发一次查询。4 次均返回非零退出码，写入 0 次。 | 同一测试检查每次调用参数、错误码、恢复建议和敏感标记 |
| AC-4 | 通过。更换路径、同路径替换程序、更改版本、实现摘要或能力、增加技能或宿主均使旧确认失效。桥接拒绝强制参数。 | `testProtocolGuard` 在最后一次有效确认前断言写入 0 次 |
| AC-5 | 通过。新建 1 个副本、保护 1 个外来目录、2 个目标缺少发布文件。返回非零退出码和分项路径、原因。另测过期确认、目标冲突、纯保护和写入中断。 | 命令行测试的 `#288 mixed` 和 `#288 a missing` |
| AC-6 | 通过。可用的 mindmap 保存到预设后全局部署仍为 0。仅装到项目后全局为 0，项目为 1。再给 Codex 和 ZCode 安装只新增 1 个全局副本。 | `#288 protocol` 核对项目路径、回执内容及实际目标 |
| AC-7 | Windows 通过。已运行 .cmd 包装器和安装副本。诊断退出码为 1 时仍能解析 JSON。3 个 .command 脚本通过静态检查和 Windows Git Bash 演练。文件链接和目录联接均能返回协议版本 1。**macOS 未实测，AC-7 仍待验收。** | [使用说明](../../skills/pub/manage-skills/SKILL.md)、[字段与恢复步骤](../../skills/pub/manage-skills/references/design.md#协议与确认) 和两组测试 |

### 写入与失败样本

受控入口调用日志共记录协议查询 16 次、预览 11 次、写入 1 次、诊断 1 次。其中不兼容的 4 次调用均只查询协议。下方依次摘录真实入口的安装结果和旧协议替身的拒绝结果。

```json
{"ok":true,"targets":[{"demandedBy":["codex","zcode"],"created":["mindmap"]}]}
```

```json
{"schemaVersion":1,"ok":false,"code":"protocol_incompatible","error":"pskills 协议版本不兼容","hint":"检查入口及命令参数，必要时用 install-skills.cmd 或 install-skills.command 重新登记兼容版本","details":{"required":1}}
```

| SHA-256 核对项 | 操作前 | 操作后 |
| --- | --- | --- |
| 查询协议的 5 个文件 | `3b8692cdfe78f09cfa552ffc307a88e53d140bdfa1d6fc25d3a888c446dfa1ec` | 与查询前相同 |
| 共享 mindmap 的 SKILL.md | 缺失，预览后仍缺失 | `198ef986923186095b4437634e26a6a878216cffa12993e93f8956f26bd03dfe` |
| 同一副本的 .skill-receipt.json | 缺失，预览后仍缺失 | `09962707d73207a40ceac7e2716b27afde2824afd13f736c199b6b2e9509db69` |

再次预览返回空计划。回执含时间和临时路径，复跑时在同一次运行中比较前后值。

### 复核后追加的检查

| 场景 | 结果 |
| --- | --- |
| 只有受保护项，未执行写入 | `outcome=protected`、`code=target_conflict`、`ok=false`、退出码 1 |
| 写入一个目标，另一个受保护 | `outcome=partial`、`code=target_conflict`、`ok=true`、退出码 0。需读取分项结果 |
| 单独模拟写入中断 | 替身写入第一个目标后输出 ENOSPC 与敏感标记，退出码 7。桥接返回 `write_interrupted`，识别 1 个回执变化，另 1 项待核实，未回显敏感标记。回执变化不保证文件完整 |
| 文件链接与目录联接 | 修复前，两种链接启动时退出码均为 0，标准输出为空。修复后，两种链接均返回协议版本 1。 |
| 标准输入导入 | 修复前后均无输出。此项用于防止导入模块时意外执行命令。 |
| 桥接程序通过 PATH 启动 | 从临时目录中的 .cmd 定位到目录联接下的 pskills.mjs。两个 Node.js 版本对照结果相同。用 `638f217` 的入口时返回 `invalid_response`，退出码为 1。改用修复后的入口时返回协议版本 1，退出码为 0。 |
| 隔离的 PATH | Windows Git Bash 仅使用临时目录中的 pskills 和 node.exe 链接。两个 Node.js 版本都返回协议版本 1 和工具版本 0.1.0。macOS 上还需运行下方桥接和命令行测试，验证可执行链接和 .command 脚本。 |
| 3 个 .command 启动脚本 | Windows Git Bash 打开或关闭标准输入各执行一次。管理、安装、卸载依次使用 `--unknown-flag`、`--list`、`--unknown-flag`，退出码依次为 2、0、2。6 次都未等待按键 |

## [#289 工作台选择与预设](https://github.com/parkth1026/parking-agents/issues/289)

| 条件 | 实测结果 | 可复查证据 |
| --- | --- | --- |
| AC-1 | 通过。已选 A、B 时，A/B/B、B/C、C/D 分别隐藏 0、1、2 项。滚动不改变计数。折叠分组后第 7 项从可见变成隐藏。 | [计数测试](../../apps/skill-manager/test/catalog.test.mjs) 与 [浏览器测试](../../apps/skill-manager/e2e/smoke.spec.mjs) 的 `#289 跨筛选` |
| AC-2 | 通过。展开隐藏清单可见 gh 和 mindmap。只保留可见的 gh 后，清空搜索仍只选 1 项。全选或取消可见项均保留原有隐藏选择。 | 同一浏览器用例，检查操作栏和清单 |
| AC-3 | 通过。安装时 1 项需写入、1 项已安装。卸载 3 个选择时 2 项可移除，simplify 无可卸载副本。另测含本地改动的 mindmap 受保护，取消后逐文件比较内容和回执。 | [安装确认页](skill-p1/shared-install.png) 与 [卸载确认页](skill-p1/cancel-removal.png) |
| AC-4 | 通过。技能装齐 1/2、部署目标完成 3/4。预览仅列出 mindmap 到 Claude Code。完成后重新加载为 2/2、4/4。 | [补齐确认页](skill-p1/fill-preset.png) 与 `#289 按两个目录` |
| AC-5 | 通过。两项都只装到共享目录时显示部分部署、0/2 和 2/4。仅保存或勾选仍未部署。本地改动在补齐前后可见。 | 空预设与未选目标均由计数测试和浏览器验证。两种情况下禁用预览安装 |
| AC-6 | 通过。Codex 和 ZCode 共用一个目录。gh 写入、卸载各 1 个副本。未勾选的 Claude Code 副本逐文件不变。 | 浏览器核对计划、共享影响提示和回执。未勾选目录时不展示范围更大的命令 |
| AC-7 | 通过。两条新用例均使用真实浏览器、真实本机服务和临时宿主目录。 | 复跑下列浏览器命令，在应用的 test-results 目录查看截图 |

### 预设入口一致性

工作台和开箱向导默认发送 `fillMissing: true`，对应 `pskills preset apply <id> --fill-missing`。命令行和接口省略该选项时保留原有的更新行为。工作台也可以明确选择补齐并更新。整组对齐会额外移除组外未修改的副本，不能与仅补齐同时使用。

[接口对照测试](../../apps/skill-manager/test/api.test.mjs) 的 `#289 CLI` 使用旧版 mindmap 与缺失的 gh。两个入口对同一模式生成相同摘要。跨模式使用旧确认返回 409，未写入 gh。仅补齐时写入 gh 并保留旧版 mindmap。再按更新计划执行后，mindmap 与来源文件一致。

### 目录和回执对照

每次测试都使用独立目录。表内每个技能均有同名有效回执。浏览器测试逐个核对回执的名称与目标根目录。

| 场景 | 共享目录 ~/.agents/skills | 私有目录 ~/.claude/skills |
| --- | --- | --- |
| 安装前 | mindmap | gh |
| 两个共享宿主安装 gh 后 | mindmap、gh | gh 未变 |
| 取消卸载后 | mindmap、gh 均未变 | gh 未变 |
| 保留 gh 选择并确认卸载后 | 仅 mindmap | gh 未变 |
| 独立预设用例补齐前 | gh、带本地修改的 mindmap | gh |
| 补齐并重新加载后 | 两项及回执均未变 | gh 未变，新增 mindmap |

## 在 macOS 验收 #288 AC-7

在完整仓库或解压后的分享包根目录执行。先保留原权限，避免手动补权限掩盖分发错误。需要 Node.js 和 Git。

```sh
sw_vers
node --version
node --test tests/harnesses/test-harness-manifests.mjs tests/skills/test-pskills-cli.mjs &&
  node skills/pub/manage-skills/run-tests.mjs
```

1. 确认 `#288 POSIX` 实际运行。它从临时目录直接启动 3 个 `.command` 文件。标准输入关闭和保持打开时，管理、安装、卸载的退出码都应依次为 2、0、2。管理和卸载故意传入无效参数。
2. 确认两个 `#288 linked` 用例都通过。检查 `bridge checks` 的 `platform` 为 `darwin`，不兼容入口的 `incompatible` 记录为 4 次查询、0 次写入。Windows 专用的 `.cmd` 用例应跳过。
3. 保存系统版本、Node.js 版本、提交号或分享包摘要和完整输出。任一命令失败或上述用例跳过时，保留原始错误。直接执行脚本的测试不覆盖 Finder 双击和系统授权提示。

## Windows 历史复跑记录

在仓库根目录执行。命令行测试也包含在 42 项核心测试中。下表不累计重叠的用例。

用 Node.js 22.15.1 和 24.19.0 分别执行前两条命令。前者通过真实路径识别入口，后者读取 `import.meta.main`。确认两个版本都执行了 6 项 `#288` 测试。Windows 上需要文件符号链接权限才能覆盖全部用例。

另行复跑 Git Bash 演练时，在空临时目录内创建两个文件符号链接。用 `pskills` 指向仓库的 `scripts/pskills.mjs`，用 `node.exe` 指向待测 Node.js。进入临时目录，执行 `PATH="$PWD" pskills protocol --json` 和 `PATH="$PWD" pskills --version --json`。这两条命令只验证链接启动。桥接程序由下表第一条命令验证。

| 命令 | 结果 |
| --- | --- |
| `node skills/pub/manage-skills/run-tests.mjs` | 桥接流程与技能资产检查通过 |
| `node --test tests/skills/test-pskills-cli.mjs` | 两个版本各 16/16，其中 #288 各 6/6，无跳过 |
| `node --test tests/skills/test-update-preview.mjs tests/skills/test-external-sources.mjs tests/skills/test-presets-and-profile.mjs tests/skills/test-pskills-cli.mjs` | 42/42 |
| `node tests/skills/replay-skill-review.mjs` | 3 个历史用例各命中 1 项，2 组对照移除修复后失败、还原后通过 |
| `npm run test:skill-install-copy` | 58/58，沙箱检查通过 |
| `node .agents/skills/verify-skill-installer/run-tests.mjs` | 通过 |
| `node .agents/skills/verify-skill-installer/run-tui.mjs` | 通过 |
| `node tests/skills/test-installed-entries.mjs` | 通过 |
| `node tests/skills/test-install-skills.mjs` | 通过 |
| `npm run test:skill-manager` | 24/24 |
| `npm --prefix apps/skill-manager run check` | 类型和静态检查通过，保留 17 条信息提示 |
| `npm --prefix apps/skill-manager run test:e2e` | 12/12 |
| `node .agents/skills/verify-skill-manager/run-verify.mjs --feature browse-catalog` | 通过 |
