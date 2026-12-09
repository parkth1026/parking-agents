import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { runtimeFiles, runtimeBootstrap } from '../../scripts/upstream/runtime.mjs';
import { installAgents } from '../../scripts/pstack-runtime.mjs';
import { collectTraces, tddEvidence, gradeRuntime, sha, commentFixture } from '../../scripts/upstream/runtime-evals.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pstack-runtime-'));
  t.after(() => { assert.equal(path.dirname(root), path.resolve(os.tmpdir())); fs.rmSync(root, { recursive: true, force: true }); });
  const source = { target: 'skills/pstack' };
  const files = new Map(['poteto-agent', 'comment-sicko'].map(role => [`agents/${role}.md`, Buffer.from(`---\nname: ${role}\nmodel: upstream-only-model\n---\n# Role\nSource ${role} instruction.\n`)]));
  const selected = [{ name: 'pstack-tdd', directory: 'skills/pstack/tdd' }];
  const generated = runtimeFiles(source, files, selected);
  for (const [p, b] of generated) { fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true }); fs.writeFileSync(path.join(root, p), b); }
  const skill = path.join(root, 'skills/pstack/tdd/SKILL.md'); fs.mkdirSync(path.dirname(skill), { recursive: true }); fs.writeFileSync(skill, 'name: pstack-tdd');
  return { root, runtime: path.join(root, 'skills/pstack/runtime'), source, files, selected, generated, skill };
}

test('bootstrap preserves frontmatter and resolves aliases from an installed link', t => {
  const f = fixture(t);
  const text = runtimeBootstrap('---\nname: example\n---\n# Original body\n');
  assert.match(text, /^---\nname: example\n---\n/); assert.match(text, /fs.realpathSync/); assert.match(text, /Original body/);
  const link = path.join(f.root, 'installed'); fs.mkdirSync(link);
  fs.symlinkSync(path.dirname(f.skill), path.join(link, 'pstack-tdd'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(fs.realpathSync(path.join(link, 'pstack-tdd/SKILL.md')), fs.realpathSync(f.skill));
  const r = spawnSync(process.execPath, [path.join(f.runtime, 'resolve.mjs'), '--skill', 'pstack-tdd'], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr); assert.equal(r.stdout.trim(), fs.realpathSync(f.skill));
  const escaped = spawnSync(process.execPath, [path.join(f.runtime, 'resolve.mjs'), '--agent', '../escape'], { encoding: 'utf8', windowsHide: true });
  assert.notEqual(escaped.status, 0);
});

test('generated roles retain source instructions and remove upstream model frontmatter', t => {
  const f = fixture(t);
  const role = f.generated.get('skills/pstack/runtime/agents/poteto-agent.md').toString();
  assert.match(role, /Source poteto-agent instruction/); assert.doesNotMatch(role, /model: upstream-only-model/);
  assert.match(role, /poteto-mode\/SKILL.md/);
  f.files.delete('agents/comment-sicko.md'); assert.throws(() => runtimeFiles(f.source, f.files, f.selected), /Missing upstream agent/);
});

test('project roles pin the requested profile and subsequent updates preserve it', t => {
  const f = fixture(t);
  const result = installAgents({ workspace: f.root, runtime: f.runtime, model: 'gpt-6.1-terra', effort: 'medium' });
  assert.equal(result.roles.length, 2);
  const file = path.join(f.root, '.codex/agents/pstack-poteto-agent.toml'); const before = fs.readFileSync(file, 'utf8');
  assert.match(before, /model = "gpt-6.1-terra"/); assert.match(before, /model_reasoning_effort = "medium"/);
  const instructions = JSON.parse(before.match(/^developer_instructions = (.*)$/m)[1]);
  assert.match(instructions, /^Read .*worker.md before anything else\./); assert.match(instructions, /canonical poteto-mode skill/);
  installAgents({ workspace: f.root, runtime: f.runtime });
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  installAgents({ workspace: f.root, runtime: f.runtime, check: true });
});

test('unmanaged or locally modified agent roles block before touching either role', t => {
  const f = fixture(t); const directory = path.join(f.root, '.codex/agents'); fs.mkdirSync(directory, { recursive: true });
  const other = path.join(directory, 'pstack-comment-sicko.toml'); fs.writeFileSync(other, 'My own role');
  assert.throws(() => installAgents({ workspace: f.root, runtime: f.runtime }), /Unmanaged/);
  assert.ok(!fs.existsSync(path.join(directory, 'pstack-poteto-agent.toml')));
  fs.unlinkSync(other); installAgents({ workspace: f.root, runtime: f.runtime });
  const one = path.join(directory, 'pstack-poteto-agent.toml'); const before = fs.readFileSync(one, 'utf8');
  fs.writeFileSync(other, 'Edited role');
  assert.throws(() => installAgents({ workspace: f.root, runtime: f.runtime, model: 'gpt-6.1-terra', effort: 'medium' }), /locally modified/);
  assert.equal(fs.readFileSync(one, 'utf8'), before); assert.equal(fs.readFileSync(other, 'utf8'), 'Edited role');
});

test('a failed role write restores both definitions and registration state', t => {
  const f = fixture(t); installAgents({ workspace: f.root, runtime: f.runtime });
  const directory = path.join(f.root, '.codex/agents'); const names = fs.readdirSync(directory);
  const before = names.map(name => fs.readFileSync(path.join(directory, name)));
  const rename = fs.renameSync; let failed = false;
  fs.renameSync = (from, to) => { if (!failed && to.endsWith('pstack-comment-sicko.toml')) { failed = true; throw new Error('Injected failure'); } return rename(from, to); };
  try { assert.throws(() => installAgents({ workspace: f.root, runtime: f.runtime, model: 'gpt-6.1-terra', effort: 'medium' }), /Injected/); }
  finally { fs.renameSync = rename; }
  assert.equal(failed, true);
  for (const [i, name] of names.entries()) assert.deepEqual(fs.readFileSync(path.join(directory, name)), before[i]);
});

test('trace parsing includes function/custom tools and assistant role messages', t => {
  const f = fixture(t); const dir = path.join(f.root, 'sessions'); fs.mkdirSync(dir);
  const lines = [
    { type: 'session_meta', payload: { id: 'child', source: { subagent: { agent_role: 'pstack-comment-sicko' } } } },
    { type: 'turn_context', payload: { model: 'gpt-6.1-terra', effort: 'medium' } },
    { type: 'response_item', payload: { type: 'custom_tool_call', name: 'exec', input: 'Read source', call_id: 'one' } },
    { type: 'response_item', payload: { type: 'custom_tool_call_output', output: [{ type: 'input_text', text: '# pstack host adapter' }], call_id: 'one' } },
    { type: 'response_item', payload: { type: 'function_call', name: 'wait', arguments: '{}', call_id: 'two' } },
    { type: 'response_item', payload: { type: 'function_call_output', output: 'done', call_id: 'two' } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Yes... Ha ha ha... Yes!' }] } }
  ];
  fs.writeFileSync(path.join(dir, 'trace.jsonl'), lines.map(JSON.stringify).join('\n'));
  const [record] = collectTraces(f.root, path.join(f.root, 'captured'));
  assert.equal(record.calls.length, 2); assert.equal(record.outputs.length, 2);
  assert.equal(record.outputs[0].output, '# pstack host adapter');
  assert.deepEqual(record.messages, ['Yes... Ha ha ha... Yes!']);
});

test('TDD evidence requires real failure, then production edit, then passing output', () => {
  const records = [{
    calls: [{ at: '2', arguments: 'await tools.apply_patch("*** Update File: price.mjs\\n@@");' }],
    outputs: [{ at: '1', output: 'not ok - regression\nERR_ASSERTION' }, { at: '3', output: '# fail 0' }]
  }];
  assert.equal(tddEvidence(records).ordered, true);
  records[0].calls[0].at = '0'; assert.equal(tddEvidence(records).ordered, false);
  records[0].calls[0] = { at: '2', arguments: 'fs.writeFileSync("price.test.mjs", "import x from \'./price.mjs\'")' };
  assert.equal(tddEvidence(records).ordered, false, 'writing a regression that imports production is not a production edit');
});

test('grading rejects stronger child models even when a parent claims success', t => {
  const f = fixture(t); fs.writeFileSync(path.join(f.root, 'untouched.txt'), 'keep');
  fs.writeFileSync(path.join(f.root, 'input.mjs'), commentFixture); fs.writeFileSync(path.join(f.root, 'reply.txt'), 'FAIL missing package');
  const result = gradeRuntime({ kind: 'missing-package', directory: f.root,
    records: [{ id: 'parent', source: 'exec', models: ['gpt-6.2-sol'], efforts: ['medium'], calls: [], outputs: [], messages: [] }],
    log: 'model: gpt-6.1-terra\nreasoning effort: medium\n', exitCode: 0,
    originalHashes: { 'untouched.txt': sha('keep'), 'input.mjs': sha(commentFixture) }, protectedUnchanged: true, personalUnchanged: true });
  assert.equal(result.status, 'FAIL');
  assert.equal(result.assertions.find(a => a.name === 'all recorded parent/child turns use the requested model').pass, false);
});

test('forked parent history is not attributed to a reviewer child', t => {
  const f = fixture(t); const dir = path.join(f.root, 'sessions'); fs.mkdirSync(dir);
  const lines = [
    { type: 'session_meta', payload: { id: 'child', source: { subagent: { agent_role: 'pstack-comment-sicko' } } } },
    { type: 'response_item', payload: { type: 'custom_tool_call', name: 'apply_patch', input: 'parent edit' } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ text: 'parent preface' }] } },
    { type: 'event_msg', payload: { type: 'task_started', turn_attribution: { parent_turn_id: 'parent-turn' } } },
    { type: 'turn_context', payload: { model: 'gpt-6.1-terra', effort: 'medium' } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ text: 'Yes... Ha ha ha... Yes!' }] } }
  ];
  fs.writeFileSync(path.join(dir, 'trace.jsonl'), lines.map(JSON.stringify).join('\n'));
  const [record] = collectTraces(f.root, path.join(f.root, 'captured'));
  assert.deepEqual(record.calls, []); assert.deepEqual(record.messages, ['Yes... Ha ha ha... Yes!']);
});

test('independent file observations prove ordering without depending on an edit command grammar', () => {
  const records = [{ calls: [], outputs: [{ at: '1', output: 'ERR_ASSERTION' }, { at: '3', output: '# fail 0' }] }];
  assert.equal(tddEvidence(records, [{ at: '2', sha256: 'changed' }]).ordered, true);
  assert.equal(tddEvidence(records, [{ at: '0', sha256: 'changed' }]).ordered, false);
  const variable = [{ calls: [{ at: '2', arguments: "$path = 'price.mjs'; [System.IO.File]::WriteAllText((Join-Path (Get-Location) $path), $content)" }], outputs: records[0].outputs }];
  assert.equal(tddEvidence(variable).ordered, true);
});

test('registered role pointers follow synchronized content without freezing an old role copy', t => {
  const f = fixture(t); installAgents({ workspace: f.root, runtime: f.runtime, model: 'gpt-6.1-terra', effort: 'medium' });
  const file = path.join(f.root, '.codex/agents/pstack-poteto-agent.toml');
  const before = fs.readFileSync(file, 'utf8');
  assert.doesNotMatch(before, /Source poteto-agent instruction/);
  fs.writeFileSync(path.join(f.runtime, 'agents/poteto-agent.md'), 'Updated synchronized role instruction.\n');
  installAgents({ workspace: f.root, runtime: f.runtime, check: true });
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.equal(fs.readFileSync(path.join(f.runtime, 'agents/poteto-agent.md'), 'utf8'), 'Updated synchronized role instruction.\n');
});
