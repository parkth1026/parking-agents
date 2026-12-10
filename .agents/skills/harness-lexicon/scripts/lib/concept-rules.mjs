export const CONCEPT_RULES = [
  {
    conceptId: "Idempotence",
    wikiFile: "Idempotence.md",
    fallbackZh: "幂等性",
    fallbackBook: "B28",
    colloquialPatterns: [
      /重复发.*(?:别|不).*(?:两次|重复|翻倍)/i,
      /重跑.*(?:别|不).*(?:重复|两遍|多算)/i,
      /来两遍.*(?:别|不).*(?:加两次|扣两次)/i,
      /超时重[试发].*(?:别|不).*(?:多创建|重复)/i,
    ],
    activePatterns: [/幂等/, /\bidempoten(?:t|ce|cy)\b/i],
    operationalBoundaryQuestion: "重放判重依赖哪个稳定操作标识，若同一标识携带被篡改的不同负载到达，应返回冲突拒绝还是覆盖？",
    dispatchTemplate: "该写入入口须满足幂等性（Idempotence），以请求唯一标识原子记录处理摘要，同键同体返回重复确认，同键异体按冲突拒绝。",
    quiz: {
      prompt: "按 B28《数据密集型应用系统设计》，为非天然幂等的累加操作补齐幂等保护时最关键的状态条件是什么？",
      options: [
        { key: "A", text: "将唯一消息标识与状态变更在同一原子边界内持久化并在重放时核对", correct: true },
        { key: "B", text: "在客户端把网络超时调大并把重试次数限制为最多一次", correct: false },
      ],
    },
  },
  {
    conceptId: "Choreography and Orchestration",
    wikiFile: "Choreography and Orchestration.md",
    fallbackZh: "编舞与编排",
    fallbackBook: "B23",
    colloquialPatterns: [
      /一个主脑控制.*(?:其他|所有)/i,
      /主\s*agent\s*(?:去发送|派发|控制).*(?:子|其他|worktree)/i,
      /总控.*(?:派活|发任务|盯着)/i,
    ],
    activePatterns: [/中心编排/, /编舞与编排/, /\borchestration\b/i, /\bchoreography\b/i],
    operationalBoundaryQuestion: "主协调器挂掉或重启时，以哪份持久化状态文件作为单一恢复真源，子节点的半程任务如何对账？",
    dispatchTemplate: "采用中心编排（Orchestration），仅由协调器读写单一状态真源并派发步骤，子节点互不直连通信，明确协调器重启后的幂等对账规则。",
    quiz: {
      prompt: "按 B23《软件架构基础》，选择中心编排（Orchestration）替代节点编舞（Choreography）时引入的主要架构代价是什么？",
      options: [
        { key: "A", text: "工作流错误处理收拢了，但协调器成为跨节点耦合中心与状态恢复瓶颈", correct: true },
        { key: "B", text: "子节点之间无法并行执行任何独立任务", correct: false },
      ],
    },
  },
  {
    conceptId: "Decoupling Planning and Execution",
    wikiFile: "Decoupling Planning and Execution.md",
    fallbackZh: "将计划与执行解耦",
    fallbackBook: "B20",
    colloquialPatterns: [
      /不要超时.*(?:过了一天|隔天).*(?:点确认|继续)/i,
      /(?:过了一天|隔天).*(?:点确认|点击).*(?:继续|唤醒)/i,
      /先出.*方案.*(?:等我点|确认后).*再真跑/i,
    ],
    activePatterns: [/计划与执行解耦/, /检查点唤醒/, /\bdecoupling planning and execution\b/i],
    operationalBoundaryQuestion: "等待人工确认期间进程是立即退出并落盘计划状态，还是保持进程常驻阻塞连接？恢复执行前需校验哪些工具或环境未漂移？",
    dispatchTemplate: "将计划与执行解耦（Decoupling Planning and Execution），确认前将待执行计划与输入摘要落盘并释放进程，收到确认事件后先校验前置状态未漂移再拉起执行。",
    quiz: {
      prompt: "按 B20《AI 工程》，将计划与执行解耦并在中间插入校验器的核心收益是什么？",
      options: [
        { key: "A", text: "在真正消耗外部工具调用或跨越长等待前拦截不可执行或已过期的计划", correct: true },
        { key: "B", text: "保持单条长连接永不断开以省去状态序列化", correct: false },
      ],
    },
  },
  {
    conceptId: "Cognitive Load",
    wikiFile: "Cognitive Load.md",
    fallbackZh: "认知负荷",
    fallbackBook: "B22",
    colloquialPatterns: [
      /省\s*token.*变成废\s*token/i,
      /全塞进.*(?:上下文|prompt).*(?:太长|看不完|记不住)/i,
      /每次都要读一堆.*(?:说明|文档).*才敢改/i,
    ],
    activePatterns: [/认知负荷/, /\bcognitive load\b/i],
    operationalBoundaryQuestion: "哪些信息是所有分支每轮必读的常驻契约，哪些属于仅特定分支命中指针时才按需加载的参考资料？",
    dispatchTemplate: "控制入口文档认知负荷（Cognitive Load），根文件仅保留无条件步骤与分支触发指针，领域明细下沉至按需披露文件，禁止首轮全量预加载。",
    quiz: {
      prompt: "按 B22《软件设计哲学》，衡量模块或指令文档认知负荷高低的真实尺度是什么？",
      options: [
        { key: "A", text: "调用方为安全完成任务必须同时装进工作记忆的隐含契约与依赖数量", correct: true },
        { key: "B", text: "文件或代码单纯的字符总行数", correct: false },
      ],
    },
  },
  {
    conceptId: "Preconditions and Postconditions",
    wikiFile: "Preconditions and Postconditions.md",
    fallbackZh: "前置条件与后置条件",
    fallbackBook: "B07",
    colloquialPatterns: [
      /访问不到就直接告诉用户现状/i,
      /连不上就先停住别瞎跑/i,
      /跑之前先看看.*(?:在不在|通不通).*不通就报错/i,
    ],
    activePatterns: [/前置条件/, /后置条件/, /\bpreconditions?\b/i, /\bfail[- ]?fast\b/i, /失败关闭/],
    operationalBoundaryQuestion: "前置探测失败时的退出码、必须报告的不可达现状字段，以及是否严格禁止回退到本地临时目录伪装成功？",
    dispatchTemplate: "在入口显式校验前置条件（Preconditions），外部依赖不可达时立即失败关闭并输出不可达路径与受影响操作，禁止静默降级或半程写入。",
    quiz: {
      prompt: "按 B07《面向对象软件构造》契约式设计，前置条件不满足时被调模块的正确职责是什么？",
      options: [
        { key: "A", text: "立即明确拒绝执行并保持系统状态零副作用，不猜测替代输入勉强往下跑", correct: true },
        { key: "B", text: "吞掉错误并返回空结果让调用方以为执行成功", correct: false },
      ],
    },
  },
  {
    conceptId: "Characterization Tests",
    wikiFile: "Characterization Tests.md",
    fallbackZh: "特征测试",
    fallbackBook: "B25",
    colloquialPatterns: [
      /改老代码.*别把(?:原来|别的|既有)的搞坏/i,
      /搬迁.*保证跟以前跑出来一模一样/i,
      /先锁住现在的输出再动手改/i,
    ],
    activePatterns: [/特征测试/, /\bcharacterization tests?\b/i],
    operationalBoundaryQuestion: "动手重构前需要先采集哪些代表性输入下的真实输出快照作为行为安全网，哪些易变字段（如时间戳）需要归一化？",
    dispatchTemplate: "动手修改存量逻辑前先补齐特征测试（Characterization Tests），锁定代表性输入的既有可观察输出，确认全绿后再做结构迁移。",
    quiz: {
      prompt: "按 B25《修改代码的艺术》，编写特征测试的首要目的与常规新功能测试有何不同？",
      options: [
        { key: "A", text: "如实记录存量代码当前实际产生的行为作为防回归基准，而非先评判它该不该这样", correct: true },
        { key: "B", text: "顺手把存量代码里的历史怪癖一起改掉再写断言", correct: false },
      ],
    },
  },
  {
    conceptId: "Architectural Fitness Function",
    wikiFile: "Architectural Fitness Function.md",
    fallbackZh: "架构适应度函数",
    fallbackBook: "B21",
    colloquialPatterns: [
      /平时开发.*碰到的问题添加到\s*gate/i,
      /怕以后又腐化.*加个自动检查拦住/i,
      /光写在文档里没用.*得有个脚本看住架构规则/i,
    ],
    activePatterns: [/适应度函数/, /\bfitness functions?\b/i],
    operationalBoundaryQuestion: "这项规则应在本地提交前同步阻断还是在持续集成阶段异步告警，如何附带正反夹具自测证明门禁本身没空转？",
    dispatchTemplate: "将该架构约束编码为可执行架构适应度函数（Architectural Fitness Function），接入回归门禁并配齐违规正例与合规反例自测。",
    quiz: {
      prompt: "按 B21《演进式架构》，架构适应度函数的核心作用是什么？",
      options: [
        { key: "A", text: "用可自动重复运行的客观检查守护架构关键特征在持续迭代中不发生静默退化", correct: true },
        { key: "B", text: "在项目结项时一次性手工打分评估代码美观度", correct: false },
      ],
    },
  },
  {
    conceptId: "Make Illegal States Unrepresentable",
    wikiFile: "Make Illegal States Unrepresentable.md",
    fallbackZh: "让非法状态无法表示",
    fallbackBook: "B08",
    colloquialPatterns: [
      /两个状态字段经常对不上/i,
      /伪装成.*答案.*被渲染成尚未回答/i,
      /别靠每次写\s*if\s*去防两个布尔值冲突/i,
    ],
    activePatterns: [/非法状态无法表示/, /\billegal states unrepresentable\b/i, /可辨识联合/],
    operationalBoundaryQuestion: "当前哪几个松散布尔值或可空字段会组合出业务上矛盾的非法状态，能否合并为单一互斥状态枚举？",
    dispatchTemplate: "重构状态数据结构以让非法状态无法表示（Make Illegal States Unrepresentable），用单一互斥联合状态替代多布尔标志同步。",
    quiz: {
      prompt: "按 B08《函数式领域建模》，消除状态字段互相矛盾的最高杠杆做法是什么？",
      options: [
        { key: "A", text: "把数据结构改为互斥的可辨识联合，使矛盾组合在结构层就无法构造出来", correct: true },
        { key: "B", text: "保留多个布尔字段但在每个读取处补写防御判断", correct: false },
      ],
    },
  },
  {
    conceptId: "Deep Module",
    wikiFile: "Deep Module.md",
    fallbackZh: "深模块",
    fallbackBook: "B22",
    colloquialPatterns: [
      /别拆一堆只做转发的小碎文件/i,
      /外面调起来越简单越好.*脏活包在里面/i,
    ],
    activePatterns: [/深模块/, /浅模块/, /\bdeep modules?\b/i],
    operationalBoundaryQuestion: "对外暴露的最小入口签名保留哪几个参数即可覆盖核心场景，哪些内部转换与容错应彻底隐藏在模块内部？",
    dispatchTemplate: "按深模块（Deep Module）设计接口，合并仅做透传的薄包装层，对外只暴露窄契约并将复杂边界处理封装在模块内部。",
    quiz: {
      prompt: "按 B22《软件设计哲学》，什么形态属于应当避免的浅模块（Shallow Module）？",
      options: [
        { key: "A", text: "接口签名和配置很繁琐，内部却几乎只做一层简单透转发而没有隐藏复杂度", correct: true },
        { key: "B", text: "入口函数只有两个参数，内部却封装了完整的重试、解析与原子落盘", correct: false },
      ],
    },
  },
  {
    conceptId: "Circuit Breaker (Shape Up)",
    wikiFile: "Circuit Breaker.md",
    fallbackZh: "到期停止机制",
    fallbackBook: "B04",
    contextGuard: /排期|周期|延期|做不完|砍掉|立项|预算|时间盒|appetite/i,
    colloquialPatterns: [
      /(?:到期|超时|时间到了)没做完就(?:直接停|砍掉|别无限拖)/i,
      /别无休止延期.*定死时间上限做不完就重新评估/i,
    ],
    activePatterns: [/到期停止机制/, /shape\s*up.*circuit\s*breaker/i],
    operationalBoundaryQuestion: "本轮投入的时间盒上限（Appetite）定为多大，到期仍未收敛时是默认整单撤回重塑还是砍掉次要分支交付最小闭环？",
    dispatchTemplate: "设定明确投入上限与到期停止机制（B04 Circuit Breaker），超预算未收敛时停止追加沉没成本，退回重新塑形而非自动顺延。",
    quiz: {
      prompt: "注意跨书同名消歧：在 B04《Shape Up》中，Circuit Breaker 指的是什么机制？",
      options: [
        { key: "A", text: "一个固定周期结束仍未完成交付时默认中止项目以防失控延期，而非微服务网络熔断器", correct: true },
        { key: "B", text: "下游 HTTP 接口报错率超阈值时自动断开网络连接", correct: false },
      ],
    },
  },
  {
    conceptId: "Bulkheads",
    wikiFile: "Bulkheads.md",
    fallbackZh: "舱壁隔离",
    fallbackBook: "B30",
    contextGuard: /接口|服务|线程|并发|队列|下游|超时|连接|池|worker|subagent/i,
    colloquialPatterns: [
      /(?:下游|一个任务|慢接口|外部调用).*(?:卡死|挂了|超时).*别把(?:整个|其他|全部).*(?:拖死|占满|卡住|拖垮)/i,
      /(?:断路|熔断|隔离开).*别让一个坏渠道耗光所有并发/i,
    ],
    activePatterns: [/舱壁隔离/, /\bbulkheads?\b/i],
    operationalBoundaryQuestion: "慢通道或高风险外部调用独立分配多少并发槽位与超时上限，槽位耗尽时如何快速拒绝以保护主链路？",
    dispatchTemplate: "对外部慢调用实施舱壁隔离（Bulkheads），固定独立并发池上限与硬超时，局部耗尽时快速失败且不挤占核心工作流配额。",
    quiz: {
      prompt: "注意跨书同名消歧：当你要防止单个慢下游耗尽全局并发池拖垮整个系统时，应查阅 B30 的舱壁隔离（Bulkheads）而非 B04 的项目停损。舱壁隔离的核心手段是什么？",
      options: [
        { key: "A", text: "按下游或租户切分独立的连接池与并发配额，把故障爆炸半径锁死在单舱内", correct: true },
        { key: "B", text: "所有下游共享同一个尽可能大的全局工作线程池以提高吞吐", correct: false },
      ],
    },
  },
  {
    conceptId: "The Two Hats",
    wikiFile: "The Two Hats.md",
    fallbackZh: "两顶帽子",
    fallbackBook: "B26",
    colloquialPatterns: [
      /加新功能的时候别顺手大改老结构/i,
      /重构和改业务混在一起.*根本看不清哪步改坏的/i,
    ],
    activePatterns: [/两顶帽子/, /\btwo hats\b/i, /\bseparate tidying\b/i, /先整理/],
    operationalBoundaryQuestion: "本次变更是先提交纯结构整理并保持行为测试逐字不变，还是只做功能增量而不触碰周边结构？",
    dispatchTemplate: "遵守两顶帽子（The Two Hats）纪律，将纯结构整理与业务行为变更拆成可独立验证的前后两次提交，禁止同提交混改。",
    quiz: {
      prompt: "按 B26《重构》两顶帽子原则，在重整代码结构的那一顶帽子下允许做什么？",
      options: [
        { key: "A", text: "只调整代码组织结构且不改变任何外部可观察行为，既有测试无需改断言即全过", correct: true },
        { key: "B", text: "一边搬移模块结构一边顺手修掉两个业务逻辑边界缺陷", correct: false },
      ],
    },
  },
];
