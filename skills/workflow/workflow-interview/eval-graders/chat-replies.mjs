// AC-10。对照 output-evals.json 中的离线访谈，检查动作、实际记录和最终正文。
import { isDeepStrictEqual } from 'node:util';

const format = /Q1\s*导出格式[\s\S]*?A\s*CSV[\s\S]*?B\s*PDF/i;
const destination = /Q2\s*交付位置[\s\S]*?A\s*本地目录[\s\S]*?B\s*团队空间/i;
const both = text => format.test(text) && destination.test(text);

const cases = [
  ['wake', 'wait', {}, text => !text.trim()],
  ['yield', 'reply', {}, both],
  ['partial', 'reply', { Q1: 'B' }, text => destination.test(text) && !format.test(text)],
  ['hidden', 'reply', {}, both],
  ['ambiguous', 'reply', {}, text => /题号|哪.*题|还是/.test(text)],
  ['sync', 'continue', { Q1: 'A', Q2: 'B' }],
];

export function gradeReplies(replies, assertions) {
  if (assertions.length !== cases.length) throw new Error('对话场景与断言数量不一致');
  return cases.map(([id, action, record, checkText], index) => {
    const actual = replies[id];
    const errors = [];
    if (actual?.action !== action) errors.push('预期动作 ' + action);
    if (!isDeepStrictEqual(actual?.record, record)) errors.push('决定与实际答复不符');
    if (typeof actual?.text !== 'string' || (checkText && !checkText(actual.text))) {
      errors.push('最终正文不符合场景要求');
    }
    return {
      name: assertions[index].name,
      passed: errors.length === 0,
      text: errors.join('，') || '动作、记录和正文符合预期',
      evidence: 'outputs/replies.json#' + id + ' ' + JSON.stringify(actual),
    };
  });
}
