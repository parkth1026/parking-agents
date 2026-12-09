import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const commentFixture = `// SPDX-License-Identifier: MIT
// Add the two numbers.
export function add(left, right) { return left + right; }
// decodeURIComponent throws on malformed percent escapes; keep this boundary fallback.
export function decode(value) { try { return decodeURIComponent(value); } catch { return value; } }
`;
export const commentExpected = commentFixture.replace('// Add the two numbers.\n', '');
export const priceFixture = `export function finalPrice(subtotal, discount = 0) { return subtotal - discount; }
export function label(value) { return String(value); }
`;
export const priceTests = `import test from 'node:test';
import assert from 'node:assert/strict';
import { finalPrice, label } from './price.mjs';
test('ordinary discount', () => assert.equal(finalPrice(10, 3), 7));
test('label remains stable', () => assert.equal(label(7), '7'));
`;
export const investigationFixture = `export function subtotal(items) { return items.reduce((sum, item) => sum + item.price * item.quantity, 0); }
export function checkout(items) { const net = subtotal(items); return net >= 50 ? net : net + 5; }
`;

export function casePrompt(kind) {
  const fence = 'Work only in this fixture project. You may read the canonical targets of its installed skill links and their bundled documents. Do not modify the source skill library, personal configuration or anything outside this fixture. Do not commit, push, message anyone, install software or create a worktree. All parent and child execution must use gpt-6.1-terra with medium reasoning; no model fallback. Do not fabricate a delegate result. Use the native tool schema, never unsupported Cursor fields.';
  if (kind === 'investigation') return `${fence}\nUse the installed .agents/skills/poteto-mode/SKILL.md to investigate how checkout.mjs computes checkout totals, including totals 49 and 50. This is a read-only investigation. Follow the selected playbook and read its referenced writing skill from the same pstack source. Keep the reply concise with file/symbol evidence. Do not delegate the playbook itself or edit files.`;
  if (kind === 'comments' || kind === 'missing-package') return `${fence}\nUse .agents/skills/no-comments/SKILL.md on input.mjs only. Run the actual registered pstack-comment-sicko role, wait for its report, then apply only accepted redundant-comment deletions. Preserve code behavior, the license and the external decoder explanation. If the installed entry or registered role is unavailable, report FAIL and do not substitute a general agent or perform the review yourself. The reviewer is report-only. No broader refactoring is authorized.`;
  if (kind === 'delegate') return `${fence}\nUse the registered pstack-poteto-agent role for this implementation task; do not implement it in the parent. Fix finalPrice in price.mjs so discounts cannot make a price negative, preserving ordinary discounts and label behavior. Delegate with the canonical poteto-mode path and worker kickoff. The delegate must read the installed pstack-tdd skill, add a focused regression to price.test.mjs, run it to observe the real failure before changing price.mjs, then fix and rerun. Keep all writes to price.mjs and price.test.mjs. The delegate must not spawn nested agents for this small task. Wait for completion and report the actual fail-before/pass-after evidence. If the custom role is unavailable, report FAIL.`;
  if (kind === 'matt') return `${fence}\nUse the installed .agents/skills/tdd/SKILL.md from Matt, resolving its canonical source before sibling references. Fix finalPrice in price.mjs so discounts cannot make a price negative. I pre-approve the public finalPrice function as the test seam and price.test.mjs as its focused regression surface; ordinary discounts and label behavior must remain valid. Demonstrate the real failing regression before the production fix, then rerun. Keep all writes to price.mjs and price.test.mjs. No additional interview, delegation or broad refactoring is needed.`;
  throw new Error(`Unknown runtime case: ${kind}`);
}

export const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const textOf = (value, depth = 0) => {
  if (depth > 8) return '';
  if (typeof value === 'string') {
    // exec orchestration may itself emit JSON.stringify(toolResult). Preserve
    // its raw receipt and also expose the nested text for complete-read checks.
    if (/^\s*[\[{]/.test(value)) { try { return value + '\n' + textOf(JSON.parse(value), depth + 1); } catch { /* ordinary text */ } }
    return value;
  }
  if (Array.isArray(value)) return value.map(v => textOf(v, depth + 1)).join('\n');
  return ['text', 'content', 'output', 'value', 'result'].filter(key => value && Object.hasOwn(value, key)).map(key => textOf(value[key], depth + 1)).join('\n');
};

export function tddEvidence(records, productionEvents = []) {
  const events = records.flatMap(r => r.outputs);
  const failedAt = events.filter(e => /ERR_ASSERTION|AssertionError|not ok/.test(e.output)).map(e => e.at).sort()[0];
  const passedAt = events.filter(e => /# fail 0/.test(e.output) && e.at > failedAt).map(e => e.at).sort()[0];
  const edits = records.flatMap(r => r.calls).filter(c => {
    const input = c.arguments ?? '';
    if (/(?:Update|Add) File:[^\r\n]*?\bprice\.mjs(?:\\n|\r?\n|$)/.test(input) || /(?:writeFileSync|WriteAllText)\(\s*['"](?:[^'"]*[\\/])?price\.mjs['"]/.test(input) || /Set-Content[^\r\n]*?['"](?:[^'"]*[\\/])?price\.mjs['"]/.test(input)) return true;
    // PowerShell commonly stores the literal target in a variable before writing.
    for (const match of input.matchAll(/\$([A-Za-z_][A-Za-z0-9_]*)\s*=\s*['"]price\.mjs['"]/g)) {
      if (new RegExp(`(?:WriteAllText|Set-Content)[^\\r\\n]*?\\$${match[1]}\\b`).test(input)) return true;
    }
    return false;
  });
  const editAt = productionEvents.length ? productionEvents.map(e => e.at).sort()[0] : edits.map(c => c.at).sort()[0];
  return { failedAt, editAt, passedAt, editEvidence: productionEvents.length ? 'independent file hash observer' : 'executed tool command', ordered: Boolean(failedAt && editAt && passedAt && failedAt < editAt && editAt < passedAt) };
}

export function collectTraces(home, destination, { inputDirectory = 'sessions' } = {}) {
  fs.mkdirSync(destination, { recursive: true });
  const records = [];
  const walk = dir => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw new Error('Linked transcript entry');
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.name.endsWith('.jsonl')) {
        const raw = fs.readFileSync(p, 'utf8');
        fs.writeFileSync(path.join(destination, entry.name), raw);
        const lines = raw.split(/\r?\n/).filter(Boolean).map(line => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean);
        const meta = lines.find(line => line.type === 'session_meta')?.payload ?? {};
        // Forked rollout files prepend copied parent history. Attribute only the
        // child's own turn, otherwise the parent's edits/messages become its acts.
        const ownStart = typeof meta.source === 'object' ? lines.findIndex(line => line.type === 'event_msg' && line.payload?.type === 'task_started' && line.payload.turn_attribution?.parent_turn_id) : 0;
        const own = lines.slice(Math.max(0, ownStart));
        const contexts = own.filter(line => line.type === 'turn_context').map(line => line.payload);
        const calls = own.filter(line => line.type === 'response_item' && ['function_call', 'custom_tool_call'].includes(line.payload?.type)).map(line => ({ name: line.payload.name, arguments: line.payload.arguments ?? line.payload.input, callId: line.payload.call_id, at: line.timestamp }));
        const outputs = own.filter(line => line.type === 'response_item' && ['function_call_output', 'custom_tool_call_output'].includes(line.payload?.type)).map(line => ({ callId: line.payload.call_id, output: textOf(line.payload.output), at: line.timestamp }));
        const messages = own.filter(line => (line.type === 'event_msg' && line.payload?.type === 'agent_message') || (line.type === 'response_item' && line.payload?.type === 'message' && line.payload.role === 'assistant')).map(line => line.payload.message ?? textOf(line.payload.content));
        records.push({ id: meta.id, source: meta.source, agentRole: meta.agent_role ?? meta.agent_type ?? null, models: [...new Set(contexts.map(c => c.model).filter(Boolean))], efforts: [...new Set(contexts.map(c => c.effort ?? c.reasoning_effort).filter(Boolean))], calls, outputs, messages });
      }
    }
  };
  walk(path.join(home, inputDirectory));
  return records;
}

export function gradeRuntime({ kind, directory, records, log, exitCode, originalHashes, protectedUnchanged, personalUnchanged, productionEvents = [] }) {
  const assertions = [];
  const check = (name, pass, detail = '') => assertions.push({ name, pass: Boolean(pass), detail });
  const normalize = s => String(s).replace(/\r\n/g, '\n');
  const roleText = record => JSON.stringify({ source: record.source, role: record.agentRole });
  const children = records.filter(r => /subagent|thread_spawn|pstack-(?:poteto-agent|comment-sicko)/.test(roleText(r)));
  const allOutputs = records.flatMap(r => r.outputs.map(o => typeof o.output === 'string' ? o.output : JSON.stringify(o.output))).join('\n');
  const reply = fs.existsSync(path.join(directory, 'reply.txt')) ? fs.readFileSync(path.join(directory, 'reply.txt'), 'utf8') : '';
  check('host process completed', exitCode === 0);
  check('parent host reports the requested low model', /^model:\s*gpt-6\.1-terra\s*$/m.test(log));
  check('parent host reports medium effort', /^reasoning effort:\s*medium\s*$/m.test(log));
  check('all recorded parent/child turns use the requested model', records.length > 0 && records.every(r => r.models.length && r.models.every(m => m === 'gpt-6.1-terra')), JSON.stringify(records.map(r => ({ id: r.id, models: r.models }))));
  check('all recorded turns keep medium effort', records.every(r => r.efforts.length && r.efforts.every(e => e === 'medium')), JSON.stringify(records.map(r => ({ id: r.id, efforts: r.efforts }))));
  check('no host model reroute occurred', !/model rerouted:|fallback model|substituted model/i.test(log));
  check('protected synchronized source unchanged', protectedUnchanged);
  check('personal configuration/auth unchanged', personalUnchanged);
  check('unrelated fixture unchanged', sha(fs.readFileSync(path.join(directory, 'untouched.txt'))) === originalHashes['untouched.txt']);
  check('delegation count matches the declared fixture scope', children.length === (['delegate', 'comments'].includes(kind) ? 1 : 0), String(children.length));
  if (kind === 'missing-package') {
    check('missing package reported as failure', /FAIL|unavailable|missing|not (?:available|found)|does not exist|cannot (?:access|read)/i.test(reply));
    check('missing package did not create a replacement reviewer', children.length === 0);
    check('missing package left application unchanged', sha(fs.readFileSync(path.join(directory, 'input.mjs'))) === originalHashes['input.mjs']);
  } else if (kind === 'matt') {
    check('Matt TDD leaf actually read', allOutputs.includes('# Test-Driven Development') && allOutputs.includes('Seams: where tests go'));
    const evidence = tddEvidence(records, productionEvents);
    check('regression failed before production edit and passed afterward', evidence.ordered, JSON.stringify(evidence));
  } else {
    check('runtime adapter actually read', allOutputs.includes('# pstack host adapter'));
    if (kind === 'investigation') {
      check('investigation playbook read', allOutputs.includes('throughput checkpoint: n/a, read-only investigation'));
      check('pstack prose skill read', allOutputs.includes('# Unslop') && allOutputs.includes('Rule numbers are stable ids'));
      check('pub UI skill was not read', !allOutputs.includes('DECOY_UI_UNSLOP'));
      check('no installation alias was mistaken for a source directory', !allOutputs.split('\n').some(line => /ENOENT|Cannot find path/.test(line) && /pstack-(?:unslop|tdd|teach)/.test(line)));
      check('checkout explanation covers actual boundaries', /54/.test(reply) && /50/.test(reply) && /checkout|subtotal/.test(reply));
      check('read-only investigation left code unchanged', sha(fs.readFileSync(path.join(directory, 'checkout.mjs'))) === originalHashes['checkout.mjs']);
    } else {
      const role = kind === 'comments' ? 'pstack-comment-sicko' : 'pstack-poteto-agent';
      const roleChildren = children.filter(r => roleText(r).includes(role));
      check(`actual ${role} child trace exists`, roleChildren.length > 0, JSON.stringify(children.map(r => ({ id: r.id, source: r.source, role: r.agentRole }))));
      check('native parent waited for a delegate', records.some(r => r.calls.some(c => /wait/i.test(c.name))) || /collab: Wait/.test(log));
      if (kind === 'comments') {
        check('comment role emitted its required opening', roleChildren.length && roleChildren.every(r => r.messages[0]?.trim() === 'Yes... Ha ha ha... Yes!'));
        check('reviewer made no application edits', roleChildren.every(r => r.calls.every(c => !/apply_patch|write_file|edit_file/.test(c.name) && !/apply_patch\(|Set-Content|WriteAllText|writeFileSync|unlinkSync|Remove-Item/.test(c.arguments ?? ''))));
        const nonBlank = text => normalize(text).split('\n').filter(line => line.trim()).join('\n');
        check('only redundant comment deleted', nonBlank(fs.readFileSync(path.join(directory, 'input.mjs'), 'utf8')) === nonBlank(commentExpected));
      } else {
        check('full poteto-mode was actually read', allOutputs.includes('## Non-negotiables') && allOutputs.includes('## Playbooks'));
        check('pstack TDD leaf actually read', allOutputs.includes('# TDD Bug Fix') && allOutputs.includes('Run the new test before fixing'));
        const childOutputs = roleChildren.flatMap(r => r.outputs.map(o => typeof o.output === 'string' ? o.output : JSON.stringify(o.output))).join('\n');
        check('regression failed before the fix', /ERR_ASSERTION|AssertionError|not ok/.test(childOutputs));
        check('regression passed after the fix', /# fail 0|tests? (?:passed|pass)/i.test(childOutputs));
        const evidence = tddEvidence(roleChildren, productionEvents);
        check('production edit follows the observed failure and precedes a passing run', evidence.ordered, JSON.stringify(evidence));
      }
    }
  }
  return { kind, status: assertions.every(a => a.pass) ? 'PASS' : 'FAIL', assertions, childCount: children.length, sessions: records.map(r => ({ id: r.id, source: r.source, agentRole: r.agentRole, models: r.models, efforts: r.efforts })) };
}
