# 并发限制该由谁维护

2026-12-17 · [项目选择](../../software-factory/practice.md#谁共用同一份额度) · [能力地图的依据](capabilities.md)

**先查哪些调用必须共享状态，再决定是否增加公开入口。** 同一函数可以服务不同账号。一个账号也可以调用不同函数。按函数分组和按账号分组都能启动两项请求，却能同时在两个账号上做错决定。

## 需求和证据分开看

| 依据 | 它能决定什么 | 它不能决定什么 |
| --- | --- | --- |
| [p-limit #86](https://github.com/sindresorhus/p-limit/issues/86) | 用户需要限制一个函数的同时执行次数，并提议让库提供封装 | 没有要求按账号分组、跨进程协调或单位时间内限次 |
| [SEI 的质量属性研讨方法](https://www.sei.cmu.edu/library/quality-attribute-workshop-collection/)与[架构权衡分析法](https://sei.cmu.edu/library/architecture-tradeoff-analysis-method-collection/) | 借用其中的场景分析。改变共享范围，分别观察超额与不必要的等待 | 方法不能替服务商规定额度。本次未组织研讨会或执行完整架构评估 |
| [原入口 6.1.0](https://github.com/sindresorhus/p-limit/tree/98c8fef5562fabd900dfd9172013962889e13df6) | 使用方可以复用同一个限制器，也可以建立多个限制器 | 这些能力无法证明用户愿意自己封装或维护封装 |
| [上游变更](https://github.com/sindresorhus/p-limit/commit/ef48184a8f9c3d61867d25bebaa8837f23485646)与[6.2.0 发布版本](https://github.com/sindresorhus/p-limit/tree/7d14b3f04aa990f621a853e24e2a4b796baf1ec9) | 上游增加 `limitFunction`，内部继续用 `pLimit`。同时改了类型、用法和测试 | 维护者接纳了封装，不能据此算出节省的工时或证明所有调用应共用一个实例 |

**回放顺序。** 先读原需求和旧版。先对照共用、分开和每次新建三种写法。随后查合入内容，加入按操作分组的反例，再对照两个发布版本。检索时已经看到后续问题标题中的接口名。这是历史回放。没有独立执行者，也没有测出阅读指南的净收益。

## 怎样发现选错了结构

我们为实验设定每个账号的并发上限为一。再单独要求空闲账号无须等其他账号释放额度。若业务只承诺不超额，全局串行也符合上限。若同时要求账号互不阻塞，它就不合格。

用同一个任务函数模拟 A 读、A 写、B 读。提交后先不允许任何任务结束。在下一次 `setImmediate` 回调时记录已经开始的任务。接着让 A 读失败，其他任务保持未完成，再记录一次。最后允许其余任务完成。记录的是累计启动集合，包含已失败的任务。没有给单个请求计时。

| 限制器分组 | 首次观察 | A 读失败后累计启动 | 对按账号场景的判断 |
| --- | --- | --- | --- |
| 共用 | A 读 | A 读、A 写 | B 读仍在等待 |
| 按账号 | A 读、B 读 | 三项 | A 写等到 A 读失败后才开始，B 读独立开始 |
| 按操作 | A 读、A 写 | 三项 | A 超额，B 读等待 |
| 按请求 | 三项 | 三项 | A 超额 |

三种入口各运行四种分组。每次 A 读都失败，A 写和 B 读均成功。每项任务恰好开始一次。表中“共用”一行按这两个版本实际采用的排队顺序记录。若版本改变了排队顺序，先区分顺序变化和超额，再依业务约定判定。

## 读和写是两个独立函数时

上一组用一个函数接收不同参数。复核后另做三项对照。固定 6.2.0、同一账号和并发上限一。先提交读，再提交写。写一旦开始就能完成。先保持读未完成，记录谁已开始，再让读失败。三项最终都收到读失败、写成功。

| 调用方式 | 读未结束时已开始 | 返回的调用入口能直接管理队列吗 |
| --- | --- | --- |
| 共用一个 `pLimit(1)`，依次交给它读函数和写函数 | 读 | 能。此时运行一项，排队一项 |
| 读写各调用一次 `limitFunction` | 读、写 | 不能。各自持有私有队列，合计超额 |
| 只调用一次 `limitFunction`，由同一分派函数调用传入的读或写 | 读 | 不能。能排队，调用方无法直接查队列 |

对照[6.2.0 源码](https://github.com/sindresorhus/p-limit/blob/7d14b3f04aa990f621a853e24e2a4b796baf1ec9/index.js)。原入口提供 `activeCount`、`pendingCount`、`clearQueue` 和 `concurrency`。试验读取了两项计数，在任务结束后把上限从一改成二并读回。只核对了清空方法的存在，未清空队列。两个封装方案均未暴露这些属性。

## 怎样复跑

本次环境为 Windows、Node.js 24.19.0 和 npm 11.11.0。另建空目录，用下面的命令把实验对象装在该目录。保持项目依赖不变。首次安装需要访问 npm。

```sh
npm install --prefix . --ignore-scripts --no-audit --no-fund --no-save old-limit@npm:p-limit@6.1.0 new-limit@npm:p-limit@6.2.0 yocto-queue@1.1.1
```

把下面的代码保存为同一目录的 `replay.mjs`。运行 `node replay.mjs`。前 12 行对应单函数的三个入口和四种分组。末 3 行对应独立读写函数。断言检查实验能否重现各行的行为，包括会超额的反例。不能把脚本通过解释为四种分组都可采用。

```js
import assert from 'node:assert/strict';
import {setImmediate} from 'node:timers/promises';
import oldLimit from 'old-limit';
import newLimit, {limitFunction} from 'new-limit';

const ids = ['A读', 'A写', 'B读'];
const cases = [
	['共用', [0, 0, 0], [0], [0, 1]],
	['按账号', [0, 0, 1], [0, 2], [0, 1, 2]],
	['按操作', [0, 1, 0], [0, 1], [0, 1, 2]],
	['按请求', [0, 1, 2], [0, 1, 2], [0, 1, 2]],
];
for (const api of [oldLimit, newLimit, limitFunction]) {
	const name = api === oldLimit ? '6.1' : api === newLimit ? '6.2' : '6.2 limitFunction';
	for (const [mode, groups, first, next] of cases) {
		const gates = ids.map(() => Promise.withResolvers());
		const started = [];
		const task = i => {
			started.push(i);
			return gates[i].promise;
		};
		const workers = new Map();
		for (const group of new Set(groups)) {
			if (api === limitFunction) {
				workers.set(group, limitFunction(task, {concurrency: 1}));
			} else {
				const limit = api(1);
				workers.set(group, i => limit(task, i));
			}
		}
		const done = Promise.allSettled(groups.map((group, i) => workers.get(group)(i)));
		await setImmediate();
		const before = started.toSorted();
		gates[0].reject(new Error('A读失败'));
		await setImmediate();
		const after = started.toSorted();
		gates[1].resolve('A写完成');
		gates[2].resolve('B读完成');
		const settled = await done;
		assert.deepEqual(settled.map(r => r.status), ['rejected', 'fulfilled', 'fulfilled']);
		const results = settled.map(r => r.status === 'rejected' ? r.reason.message : r.value);
		console.log(name, mode, before.map(i => ids[i]), after.map(i => ids[i]), results);
		assert.deepEqual(before, first);
		assert.deepEqual(after, next);
		assert.deepEqual(started.toSorted(), [0, 1, 2]);
		assert.deepEqual(results, ['A读失败', 'A写完成', 'B读完成']);
	}
}

const controls = ['activeCount', 'pendingCount', 'clearQueue', 'concurrency'];
for (const mode of ['共享限制器', '分别封装', '共用分派函数']) {
	const gate = Promise.withResolvers();
	const started = [];
	const read = async () => {
		started.push('读');
		await gate.promise;
	};
	const write = async () => {
		started.push('写');
		return '完成';
	};
	const separate = mode === '分别封装';
	let submit;
	let calls;
	if (separate) {
		submit = limitFunction(read, {concurrency: 1});
		const submitWrite = limitFunction(write, {concurrency: 1});
		calls = [submit(), submitWrite()];
	} else {
		submit = mode === '共享限制器' ? newLimit(1) : limitFunction(fn => fn(), {concurrency: 1});
		calls = [submit(read), submit(write)];
	}
	const done = Promise.allSettled(calls);
	await setImmediate();
	const first = [...started];
	assert.deepEqual(first, separate ? ['读', '写'] : ['读']);
	const exposed = controls.filter(key => key in submit);
	assert.deepEqual(exposed, mode === '共享限制器' ? controls : []);
	if (mode === '共享限制器') {
		assert.deepEqual([submit.activeCount, submit.pendingCount, submit.concurrency], [1, 1, 1]);
		assert.equal(typeof submit.clearQueue, 'function');
	}
	const failure = new Error('读失败');
	gate.reject(failure);
	assert.deepEqual(await done, [
		{status: 'rejected', reason: failure},
		{status: 'fulfilled', value: '完成'},
	]);
	assert.deepEqual(started, ['读', '写']);
	if (mode === '共享限制器') {
		submit.concurrency = 2;
		assert.equal(submit.concurrency, 2);
	}
	console.log(mode, first, exposed.join(',') || '无控制属性');
}
```

## 何时改变建议

1. 多个函数共享同一额度，或需要管理队列时，直接复用一个 `pLimit` 实例。只需一个可反复调用的受限函数时，可以用 `limitFunction`。要共享额度就复用它返回的函数。
2. 若多个进程共用额度，先查是否已有统一调度入口。在两个进程同时请求时核验总占用。本次样本不能判断它们能否协调。
3. 若业务限制改为每分钟最多若干次，必须记录时间窗口内的开始次数。一个任务刚完成就启动下一项，仍可能超过每分钟配额。
4. 若要把选择交给自动化，先按[迁移评测设计](../../software-factory/evolution.md#用陌生项目检验迁移)换项目、换执行者。给出相同目标，改变共享对象，看推荐是否随之改变。
