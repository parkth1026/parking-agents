# design: disk-space

## 意图与触发场景

用户的机器有多块盘，有的快满了。过去要看空间去向得手敲 du、dust，再凭记忆判断哪些能删。本技能用 dust 量占用，用积累的规则给每个目录分级，输出带命令和数字的清理或迁移建议。用户点名 disk-space 时使用。

触发模式：名字触发。用户说 `/disk-space C 盘满了` 或点名 disk-space 时触发。

产出形态：一份报告（盘符表、空间去向、分级清单、命令与代价）；用户确认后才有的删除或搬动。经验沉淀在规则表与本机规则文件里。

## 设计取舍

| 取舍 | 选择 | 为什么没选别的 |
| --- | --- | --- |
| 引擎 | dust 的 JSON 输出，脚本封装 | du 要自己排序去重；dust 并行、硬链接只计一次、不进 junction |
| 经验载体 | 机器可读规则表（`scripts/lib/rules.mjs`）+ 两份知识文档 | 只写文档，Agent 每次要重判；只写规则表，放不下步骤与判据 |
| 分级 | 四级：可再生、走工具、需确认、不动 | 「可再生」与「走工具」的差别是手删会不会坏状态，合并会让 Agent 手删 Docker 的 vhdx |
| 继承 | 没命中的路径从最近的命中祖先继承分级 | 放进 Windows、AppData 的东西默认不动，少写规则也不漏防 |
| 整盘找分散实例 | `-n 5000` 走一遍，按规则汇总 | 每条规则过滤一次要重走整盘，31 s 一次 |
| 本机经验 | JSON 文件，同 schema 子集，同 id 覆盖内置 | 通用经验进仓库；机器事实（不许动的目录、已迁走的目录）不进 git |
| 删除 | `clean.mjs` 默认预览，有被拒项就整体不删 | Agent 手写 `rm -rf` 一处笔误就不可逆 |
| 安装 | 只经系统包管理器，装完重新解析 | `curl \| sh` 执行网络脚本，供应链风险不可控 |
| 平台 | 脚本跨平台；规则以 Windows 为主，Linux 与 macOS 只收可再生缓存与包管理器缓存 | 用户机器是 Windows；其他平台没有实测台，多写就是猜 |
| 技能形式 | 薄入口 + playbooks + references + scripts | 用户要求参考 poteto mode 的形式；本仓 parking-mode 同形，运行时不引用第三方 |

自由度：安装、扫描、汇总、删除护栏用脚本锁死；给没命中的目录定级、排方案优先级留给 Agent 判断。

## 验收条件

| 编号 | 条件 | 类型 |
| --- | --- | --- |
| AC-1 | `quick-validate.mjs` 对本技能 PASS | script |
| AC-2 | 路由表与 `playbooks/` 一一对应；SKILL.md 引用的 references 存在 | script |
| AC-3 | 内置规则表合法：id 唯一且 kebab-case，tier、os、match、probe、relocate 字段合法定义 | script |
| AC-4 | 分级逻辑：直接命中优先于继承；多条命中取更保守的分级；parent、under、sibling 约束生效；嵌套实例不重复计；迁到别的盘的缓存目录（盘根 `.pnpm-store`、任意位置的 `npm-cache`）照常命中；`clean` 里的 `{drive}` 换成该项所在的盘符 | script |
| AC-5 | analyze：合计等于 dust 的根大小，第 1 层各项之和等于合计；分级合计正确；行按大小降序；继承「不动」的行照列并标 `inherited`（下钻靠它找到容器内部）；`--depth` 生效；`--json` 的 `rows` 受 `--show` 截断时 `rowsOmitted` 说明少了几行；已知位置只量所扫的盘上的，别的盘上的列进 `probesSkippedOffDrive`；扫描根的直接子项与名单内任意深度的目录联接都被列出；路径不存在退出码 2 | script |
| AC-6 | 本机规则解析链：`$SKILL_ENV` 指向文件即读它，指向目录读 `<目录>/disk-space.json`；同 id 覆盖内置；坏文件警告且不崩溃 | script |
| AC-7 | measure：文件长度合计与文件数逐字节正确；`--cold N` 给出旧字节与占比；最新修改可读 | script |
| AC-8 | clean：不加 `--yes` 只预览，预览时 `--json` 也给出将删什么；盘根与共享根（含 `\\?\C:` 写法）、UNC 路径、用户主目录、链接、「走工具」与「不动」两级被拒且整体不删；别名写法（8.3 短名、subst 盘）绕不过拒绝，按名字命中与按真实路径复核两条路各有用例；本机规则文件没被采用时整体拒绝并说明原因；清单里下级随上级删、不重复计；`--yes` 删除含只读文件的目录；重跑幂等 | script |
| AC-9 | drives：输出卷清单；`--warn`、`--critical` 生效；非法阈值退出码 2；PATH 上没有 PowerShell 目录时仍能列出卷 | script |
| AC-10 | ensure-dust：`--check` 报告 found 与版本并给出存在的绝对路径；`$DUST_BIN` 优先；PATH 上没有时从安装目录找到；当前目录里有假的 `dust` 时仍选真的那个；未知安装方式退出码 2；没装时 `--check` 与 `--dry-run` 退出码 3 并给出手动安装命令 | script |
| AC-11 | 未安装时经系统包管理器安装并验证可执行；安装器失败后换下一种、说成功却找不到时不报告已安装；超时后不叠加第二个安装器；`--dry-run` 只出计划；`--method` 指到本平台不支持的方式时退出码 2 | script（用默认拒绝的安装器替身验；真安装器没跑过） |
| AC-12 | 找不到 dust 时 analyze、measure、clean 退出码 3 并提示运行 ensure-dust；ensure-dust 自身 `--check`、`--dry-run` 退出码 3 并给出手动安装命令 | script（把 dust 藏起来实测；靠替身拒掉全部探测，不依赖本机把 dust 装在哪） |
| AC-13 | 在真实机器上按 survey playbook 跑通：盘符表、满盘的空间去向、一句结论 | manual |
| AC-14 | 迁移步骤在 Windows 上走通：robocopy 后源与目标的文件长度合计、文件数相等，源里的目录联接不被复制；源改名后建目录联接，原路径仍可读；删 .old 后联接与目标数据完好 | script（命令取自 migrate-knowledge.md） |

## 迭代记录
<!-- 行格式: | 日期 | 改了什么一句 | 本轮 vs 上轮 won/lost/tie | 拆分建议结论(如有) |；只追加不回改 -->
| 日期 | 改了什么 | 轮次结果 | 拆分建议 |
| --- | --- | --- | --- |
| 2026-12-21 | 孵化首版：ensure-dust、drives、analyze、measure、clean 五个脚本，内置规则表，survey / cleanup / migrate 三个 playbook，两份知识文档 | 首版，无对照 | — |
| 2026-12-21 | 真机冒烟（AC-13）后补：未命中路径从最近祖先继承分级；`-n 5000` 一次走盘按规则汇总；探测项落在扫描根之下时重量；目录联接与符号链接单独列出、指向别的盘的探测不计入合计；`clean.mjs` 拒绝链接与「不动」级；`--files-from` 单路径与重名后缀两个坑 | run-tests 66 过 0 败 | — |
| 2026-12-21 | 改名 disk-cleanup → disk-space：名字取对象不取动作，分析是主入口，清理与迁移是分支。正文去掉子代理一句（playbook 不派子代理）；量剩余空间的口径改成与 `clean.mjs` 一致（每批一次） | 未评测 | — |
| 2026-12-21 | 规范审查：description 收成名字中英双语；去掉重复的「测试」节与联接沉淀一条；run-tests 汇总行报跳过数；`clean.mjs` 按真实路径复核并删除，`\\?\` 前缀与 8.3 短名的别名不能再绕过「不动」级与盘根（实测 `C:\PROGRA~1`、`\\?\C:\Windows` 原先被当成未命中规则放行）；管理共享写法（`\\localhost\c$`）直接拒；subst 盘的别名经真实路径覆盖（实测 `Q:` 映射到 `C:\Windows` 时真实路径为 `C:\Windows\System32`） | 未评测 | — |
| 2026-12-21 | 独立审查（reviewer 子代理，18 条）后修：`isDriveRoot` 对 `C:\` 一直不命中，盘根护栏实际失效，只靠「主目录祖先」兜底；`clean.mjs` 拒绝全部 UNC 路径与「走工具」级，清单里下级随上级删不重复计，`--json` 被拒时也输出 JSON；按名字启动改为只跑绝对路径，子进程关掉当前目录搜索（项目目录里的假 `dust.exe`、`choco.cmd` 不再被执行到，实测）；安装超时不再叠加第二个安装器；`validateRules` 拒绝空对象、非对象、空数组的 `match` 与未知字段；`$SKILL_ENV` 支持 `~`；相对符号链接读回绝对目标；dust 无输出时不崩溃；`measure.mjs` 单文件计 1、中文表头对齐；拒绝类用例一律不带 `--yes`，临时目录在 exit 时清理 | run-tests 83 过 0 败 | — |
| 2026-12-22 | 复核 reviewer 的 18 条，补 2 条漏项：8 个只在本文件用的函数不再导出；直接调内部函数的断言（AC-3 的 match 写法、AC-4 分级、AC-8 盘根写法与链接目标）改为经 analyze、clean 的输出验证。新查出并修：`volumes.mjs` 按名字启动 powershell.exe，PATH 上没有该目录时 `drives.mjs` 退出 1，项目目录里的假 powershell.exe 会被执行到（实测），改用绝对路径；`ensure-dust --dry-run` 没装时退出码由 1 改 3，与头注释一致；没装 dust 时才跑的 AC-12 用例写进 `run-tests.mjs`（analyze、measure、clean 退出码 3），已装 dust 的机器上走不到 | run-tests 86 过 0 败 | — |
| 2026-12-22 | 把未闭环的项修完：黄金输入移进 `fixtures/`（`tree.json`、`rules-iso.json`）；AC-11 自动安装改用安装器替身实测（装上并验证、失败后换下一种、说成功却找不到、超时不叠加第二个安装器、`--dry-run`、`--method` 不适用），去掉「超时即停」后用例确实变红；AC-12 把 dust 藏起来实测，装没装 dust 的机器上都跑；新增 AC-14：robocopy 搬运、校验、改名建联接、删 .old，命令取自知识文档；`repo-conventions.md` 的 `$SKILL_ENV` 解析链更新为一域一文件 | run-tests 107 过 0 败 | — |
| 2026-12-22 | 第二轮独立复核（新报 1 条 P1、5 条 P2、6 条 P3）后修：`clean.mjs` 在本机规则文件没被采用时整体拒绝（原先静默丢掉全部「不动」规则照常放行）；`validateRules` 拒绝空字符串、空白字符串与空数组字段的 `match`（`{ancestor: ""}` 原先匹配一切）；`clean.mjs --json` 在预览时也输出 JSON；安装器替身改成默认拒绝（只放行「装上」的那一个 dust），并要求 `sh()` 带着两道不搜当前目录的护栏，macOS 与 Linux 上也藏得住 dust；注册表 PATH 里的相对条目不再用于启动；`measure.mjs` 对 0 字节文件计 1 个文件；`analyze --json` 加 `rowsOmitted`；新增用例：规则文件坏掉、subst 盘别名（按名字与按真实路径各一条）、当前目录里有假的 dust、0 字节文件、空字符串与空数组匹配器 | run-tests 121 过 0 败 | — |
| 2026-12-22 | 造评测样本时发现并修两处：`analyze` 的已知位置探测原先不管扫描根在哪都去量系统缓存，还会计进合计（扫 `D:\projects` 会把 `C:\WINDOWS` 下的缓存算进来，样本上还误报「无权限」），现在只量所扫的盘上的位置，别的盘上的列进 `probesSkippedOffDrive`；目录联接原先只查扫描根的直接子项，按盘符扫描时深层的全漏掉，现在扫描树里任意深度都查。新增 `evals/make-disk-sample.mjs`（造磁盘样本）与 `evals/check-run.mjs`（核对样本有没有被改动） | run-tests 123 过 0 败 | — |
| 2026-12-22 | 真机正向实跑（C 盘 323 GiB 40 s、G 盘 7.5 TiB 12 分钟）后修三处：「空间去向」原先把继承「不动」的行全滤掉，扫 `AppData`（114 GiB）时看不到 `Local`（57 GiB），下钻断了，现在全部行按大小列；回收站的清理命令写死 `-DriveLetter C`，在 G 盘上是错的，现在 `clean` 里写 `{drive}`、报告时按项所在盘符展开；`G:\npm-cache`（10.2 GiB）与 `G:\.pnpm-store`（24.6 GiB）没命中规则（都是迁到别的盘的缓存），去掉 `npm-cache` 的 `under` 限制、给 `pnpm-store` 加 `.pnpm-store`。survey 写明多 TB 盘的用时 | run-tests 127 过 0 败 | — |
| 2026-12-22 | 给 C 盘出清理方案时发现：`node-modules` 规则把全局 npm 前缀下的 `%APPDATA%\npm\node_modules`（3.9 GiB）、已安装程序与 `resources` 里的 `node_modules` 判成可再生，照单删会让全局命令和应用坏。新增「不动」级规则 `node-modules-app`（全局前缀、`Programs`、`Program Files`、`resources` 之下），与 `node-modules` 同时命中时取更保守的分级；知识文档补一条判断法 | run-tests 129 过 0 败 | — |
| 2026-12-22 | 真机清理与迁移实操后沉淀 4 项：新增 `copilot-cli-pkg`（需确认）匹配 `%LOCALAPPDATA%\copilot\pkg\*\<版本>` 多版本解包目录；修 `dust.mjs` 的 `collect()` 无法剥离多层 `(父目录)` 后缀导致跨盘对等路径（如 `C:\Users\<user>\go` 与 `E:\Users\<user>\go`）量成 null 的缺陷；`migrate-knowledge.md` 补齐 Go 走环境变量不走联接、Windows `.codex` 不整目录迁只迁子目录联接、Windows 跨盘 `dust -s` 目录分配差异核验法；`cleanup-knowledge.md` 补多版本 CLI 运行时清理核验法 | run-tests 131 过 0 败 | — |
| 2026-12-27 | 从 `.agents/skills/disk-space` 晋级至 `skills/pub/disk-space`，登记至 `config/catalog.json`（`ops`）与 `config/skill-manifest.json`，删除过期 `.claude/skills/disk-space/SKILL.md` 桩文件及对应 AC-2 校验，脱敏 `design.md` 与 `trigger-evals.json` 个人路径示例，修复 `evals/` 入口脚本在联接模式下的 `realpathSync` 比较 | run-tests 131 过 0 败 0 跳过；npm test 与安装干跑全绿 | — |
