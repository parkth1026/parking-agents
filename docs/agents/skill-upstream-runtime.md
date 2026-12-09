# pstack 与 Matt 实际调用验收

关联 [Issue #212](https://github.com/parkth1026/parking-agents/issues/212)。本轮验收范围为 Codex CLI 0.174.0，以及当前原生委派工具的角色文件适配。其他宿主不能据此标为已验收。

## 运行时入口

pstack 的每个生成技能入口都会先引导读取 `runtime/HOST.md`。该文档处理工具字段、模型选择、角色、相对路径和权限优先级，原版 Cursor 默认值不能覆盖当前用户及宿主指令。

安装链接可能位于展平的技能目录。先用 Node `fs.realpathSync` 找回真实源文件，再解释 `../`。`runtime/resolve.mjs` 按生成的 `names.json` 将安装名映射回原目录，因此 `pstack-tdd` 对应 `tdd/`，而不是误读 Matt 的 tdd；`pstack-unslop` 对应写作技能，不是 pub 的界面技能。

转换后的别名技能引用附带真实源路径，poteto-mode 的原版泛化目录说明也通过带次数断言的补丁修订。日志曾揭示 agent 猜测别名目录后读取失败；修订后实际用例检查不再出现该错误，完整正文也逐文件对照实际工具输出。

```powershell
node skills/third-party/pstack/runtime/resolve.mjs --skill pstack-unslop
node skills/third-party/pstack/runtime/resolve.mjs --playbook investigation
node skills/third-party/pstack/runtime/resolve.mjs --agent poteto-agent
```

## 一次注册，持续读取同步后的角色

在要使用 agent 的项目中注册：

```powershell
node scripts/pstack-runtime.mjs install-agents --workspace <目标项目>
node scripts/pstack-runtime.mjs check-agents --workspace <目标项目>
```

首次不指定模型时继承宿主选择。已有注册会保留原模型和推理强度。若要显式固定角色配置，必须同时传入 `--model` 和 `--effort`。例如验收使用 `--model gpt-6.1-terra --effort medium`，不会把该测试模型自动设为用户的生产默认值。

生成 `.codex/agents/pstack-poteto-agent.toml` 与 `.codex/agents/pstack-comment-sicko.toml`。定义中的指令指向本仓持续同步的角色文档，而不是复制一份会过期的角色正文。只要本仓路径不变，git 更新后的角色内容会在下次执行时读取；换机器或移动仓库时重新运行注册脚本。

脚本在写入前检查两个角色，拒绝覆盖未纳管文件或本地修改；更新失败会回滚。不会修改个人模型、信任策略或其他角色。迁移源与 project-local 注册的模型状态分别管理。

Codex 的 [官方角色配置说明](https://learn.chatgpt.com/docs/agent-configuration/subagents) 定义了项目级 `.codex/agents/*.toml`。角色权限继承父会话；报告只读不能当作独立操作系统沙箱。

本机 CLI 实测需要允许加载项目配置并启用 `multi_agent_v2`。文件存在不代表宿主已经加载角色。当前原生工具没有自定义 agent-type 字段时，父 agent 将生成的角色文件明确放入新 delegate 的 kickoff；该适配不假装 Cursor 的 `subagent_type` 存在。

## 可重复运行的验收

```powershell
node scripts/verify-upstream-runtime.mjs --workspace evals/upstream-runtime-workspace/iteration-new --out .upstream-sync/runtime-new.json --model gpt-6.1-terra --effort medium
```

必须使用新目录，不覆盖首轮失败。最多同时运行两个父会话，每个最多一个子 agent，总并发不超过四。父子模型和推理强度固定；通过宿主头部及每个实际 turn 的日志核对，不接受静默回退。

| 验收项 | 实际检查 |
|---|---|
| 调查链路 | 安装链接 → poteto-mode → investigation playbook → pstack 写作 unslop，解释实际代码的 49/50 边界；同名 UI 技能作为干扰项 |
| 实现委派 | 原生注册的 poteto-agent 读完整模式与 pstack-tdd，先跑出真实失败，再改生产代码并通过回归 |
| 注释审查 | no-comments → 原生注册的 comment-sicko → 父会话处理建议；子 agent 不改代码，保留许可和真实外部约束 |
| 缺失包负例 | 相同模型、强度、工具和任务，缺少安装包时明确失败，不冒充已经运行 reviewer |
| Matt 实际调用 | 单独调用 Matt 的 tdd，执行真实失败到修复通过，保留公共函数契约 |

父子会话的原始日志保留在该轮 `transcripts/` 中，模型实际输出保留在 `reply.txt`。程序检查真实调用、叶子内容、角色身份、模型与强度、注释边界、测试结果和文件变化。生产文件变动另由独立哈希观察器记录，验证失败输出早于生产改动、通过输出晚于改动。

验收采用隔离的 CLI home，仅该临时配置允许加载测试项目。必要认证由现有 CLI 认证文件复制到私有临时目录，不记录认证内容，结束后删除；个人配置和认证文件前后哈希只做本地比较。CLI 0.174.0 的首轮 ephemeral 委派出现父线程上下文缺失，因此正式验收在隔离 home 中保留会话直到收集证据。

写入用例的 CLI 使用完整权限，靠明确作用域、受管源哈希、角色配置和夹具检查监督，不能宣称这是 OS 强制沙箱。原始会话可能包含账号标识和内部上下文，仅留在忽略的 evals 中；提交的是精简验收记录，不提交认证或完整原始会话。

## 首轮失败与证据解析

未受信任的项目配置曾导致角色不可见；ephemeral 父上下文与只读执行策略也曾阻断调用。这些首轮失败保留在独立目录中，没有作为成功臂。

证据解析器最初漏读 `custom_tool_call`、`custom_tool_call_output` 和 assistant message，误判了已执行的读取。现已同时解析函数与自定义工具事件。Fork 日志中的父历史也会按 child 自己的 task_started 分开，避免把父会话的消息或编辑算到 reviewer 身上。

```powershell
node scripts/regrade-upstream-runtime.mjs <已有轮次> <新报告.json>
```

重解析不发送模型请求、不覆盖原裁决；补充的解析器反例测试保证不能用父会话自称完成、较强子模型、编辑前没有失败或缺少实际角色日志来通过验收。

## 明确边界

本轮证明迁移入口、名称隔离、两类 agent 和选定实际链路可运行，不表示 60 个技能的所有业务分支均已逐项穷举。跨厂商面板、Cursor cloud agents、Bugbot 和 Benny 仍依赖各自宿主能力。Benny 的文件完整保留且保持休眠，没有向外部系统创建自动化或发送消息。
