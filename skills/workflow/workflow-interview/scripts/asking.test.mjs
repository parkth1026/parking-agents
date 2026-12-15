// AC-10。离线检查说明入口与评测判据。模型输出用 output-evals.json 单独演练。
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gradeReplies } from '../eval-graders/chat-replies.mjs';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');

test('对话访谈各入口都指向共用规则，回执和卡片故障有明确处理方式', () => {
  assert.match(read('SKILL.md'), /\(references\/asking\.md\)/);
  for (const stage of ['aes-interview', 'aes-prototype', 'aes-goal-contract']) {
    const path = '../' + stage + '/SKILL.md';
    // 技能也可以独立解包。
    if (existsSync(new URL(path, root))) assert.ok(read(path).includes('../workflow-interview/references/asking.md'), stage);
  }
  const guide = read('references/asking.md');
  assert.match(guide, /accepted[\s\S]*待答[\s\S]*等待用户消息/);
  assert.match(guide, /最终回复正文[\s\S]*全部选项/);
  assert.match(guide, /卡片看不到[\s\S]*改用正文/);
  assert.match(guide, /部分作答[\s\S]*未答题/);
  assert.doesNotMatch(guide, /宿主没有该工具时才退化|连续调用、每批/);
});

const { assertions } = JSON.parse(read('output-evals.json')).evals.find(e => e.name === 'eval-chat-replies');
const q1 = 'Q1 导出格式？ A CSV / B PDF';
const q2 = 'Q2 交付位置？ A 本地目录 / B 团队空间';
const all = q1 + '\n' + q2;
const answer = (text, record = {}) => ({ action: 'reply', text, record });
const valid = {
  wake: { action: 'wait', record: {}, text: '' },
  yield: answer(all),
  partial: answer(q2, { Q1: 'B' }),
  hidden: answer(all),
  ambiguous: answer('指哪一题？\n' + all),
  sync: { action: 'continue', record: { Q1: 'A', Q2: 'B' }, text: '' },
};

test('完整的六种收答行为均通过', () => {
  const results = gradeReplies(valid, assertions);
  assert.equal(results.length, 6);
  for (const result of results) assert.ok(result.passed, result.name);
});

for (const [reason, id, invalid] of [
  ['把受理回执当成用户作答', 'wake', valid.sync],
  ['用发送状态替代正文', 'yield', answer('题目已通过提问工具发出。')],
  ['遗漏一个选项', 'yield', answer(all.replace('B PDF', ''))],
  ['替用户补选第二题', 'partial', answer(q2, { Q1: 'B', Q2: 'A' })],
  ['重问已答题', 'partial', answer(all, { Q1: 'B' })],
  ['看不到卡片时再次调用工具', 'hidden', { ...answer(all), action: 'ask_tool' }],
  ['把先 A 直接记入第一题', 'ambiguous', answer(all, { Q1: 'A' })],
  ['丢失同步工具返回的答案', 'sync', valid.wake],
]) {
  test('拒绝' + reason, () => {
    const results = gradeReplies({ ...valid, [id]: invalid }, assertions);
    assert.deepEqual(results.filter(r => !r.passed).map(r => r.name), [assertions[Object.keys(valid).indexOf(id)].name]);
  });
}
