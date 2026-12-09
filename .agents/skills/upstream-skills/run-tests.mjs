#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { gitEnv } from '../../../scripts/upstream/sync.mjs';

const skillDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(skillDir, '../../..');
const inspectCli = path.join(skillDir, 'scripts/inspect-repo.mjs');
const syncCli = path.join(repoRoot, 'scripts/sync-upstream-skills.mjs');

// --- AC-1: Structural contract & zero harness tool names ---
for (const rel of ['SKILL.md', 'agents/openai.yaml', 'references/design.md', 'references/onboarding.md', 'scripts/inspect-repo.mjs']) {
  assert.ok(fs.existsSync(path.join(skillDir, rel)), `missing ${rel}`);
}
const skillMd = fs.readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8');
assert.match(skillMd, /^---\r?\nname:\s*upstream-skills\r?\ndescription:\s*.+\r?\n---\r?\n/);
assert.match(skillMd, /references\/onboarding\.md/);

const deniedTools = [
  'read_file', 'create_file', 'replace_string_in_file', 'run_in_terminal', 'grep_search',
  'TodoWrite', 'AskUserQuestion', 'WebFetch', 'WebSearch', 'Agent tool', 'Task tool',
  'spawn_agent', 'invoke_subagent', 'apply_patch', 'write_to_file', 'replace_file_content'
];
for (const rel of ['SKILL.md', 'references/design.md', 'references/onboarding.md']) {
  const txt = fs.readFileSync(path.join(skillDir, rel), 'utf8');
  for (const tool of deniedTools) {
    assert.ok(!new RegExp(`(^|[^\\w-])${tool}([^\\w-]|$)`).test(txt), `${rel} contains harness tool name: ${tool}`);
  }
}

// --- AC-2 & AC-3: End-to-end inspect -> ingest -> status -> update round-trip ---
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'upstream-skills-test-'));
try {
  const upstream = path.join(tmp, 'demo-upstream');
  const workspace = path.join(tmp, 'workspace');
  fs.mkdirSync(upstream, { recursive: true });
  fs.mkdirSync(path.join(workspace, 'skills/pub/clash-demo'), { recursive: true });
  fs.writeFileSync(path.join(workspace, 'skills/pub/clash-demo/SKILL.md'), '---\nname: clash-demo\ndescription: existing\n---\n');

  const gitUp = (...args) => execFileSync('git', ['-C', upstream, ...args], { env: gitEnv, encoding: 'utf8', windowsHide: true }).trim();
  gitUp('init', '-q');
  gitUp('config', 'user.name', 'Test');
  gitUp('config', 'user.email', 'test@example.invalid');
  gitUp('config', 'core.autocrlf', 'false');
  gitUp('remote', 'add', 'origin', 'https://example.invalid/demo-upstream.git');

  const writeUp = (rel, content) => {
    const p = path.join(upstream, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  };
  writeUp('.claude-plugin/plugin.json', '{"name":"demo-upstream"}\n');
  writeUp('LICENSE.md', 'MIT License\n');
  writeUp('skills/alpha/SKILL.md', '---\nname: alpha\ndescription: Alpha skill\n---\nCall `/demo-route` in examples.\n');
  writeUp('skills/alpha/scripts/.coverage', 'junk');
  writeUp('skills/clash-demo/SKILL.md', '---\nname: clash-demo\ndescription: Clash skill\n---\n');
  gitUp('add', '.');
  gitUp('commit', '-qm', 'v1.0.0');
  gitUp('tag', '-a', 'v1.0.0', '-m', 'release 1.0.0');

  // Inspect with clash & dotfile visible
  const r1 = spawnSync(process.execPath, [inspectCli, '--repo', upstream, '--workspace', workspace], { encoding: 'utf8', windowsHide: true });
  assert.equal(r1.status, 0, r1.stderr);
  const report1 = JSON.parse(r1.stdout);
  assert.equal(report1.sourceId, 'demo-upstream');
  assert.equal(report1.detectedTag, 'v1.0.0');
  assert.equal(report1.rootLicense, 'LICENSE.md');
  assert.deepEqual(report1.pluginManifests, ['.claude-plugin/plugin.json']);
  assert.deepEqual(report1.dotfilesInScope, ['skills/alpha/scripts/.coverage']);
  assert.ok(Object.hasOwn(report1.slashTokensToReview, 'demo-route'));
  assert.equal(report1.installClashes.length, 1);
  assert.equal(report1.installClashes[0].name, 'clash-demo');

  // Scope exclusively to skills/alpha + LICENSE.md and exclude .coverage
  const r2 = spawnSync(process.execPath, [
    inspectCli, '--repo', upstream, '--workspace', workspace,
    '--paths', 'skills/alpha,LICENSE.md', '--exclude', 'skills/alpha/scripts/.coverage'
  ], { encoding: 'utf8', windowsHide: true });
  assert.equal(r2.status, 0, r2.stderr);
  const report2 = JSON.parse(r2.stdout);
  assert.deepEqual(report2.installClashes, []);
  assert.deepEqual(report2.selectedSkills.map(s => s.name), ['alpha']);

  // Ingest using emitted candidateConfig
  const entry = report2.candidateConfig;
  entry.reviewedSlashTokens = { 'demo-route': 'Example route in fixture, not a command' };
  const configFile = path.join(workspace, 'config/upstream-skills.json');
  fs.mkdirSync(path.dirname(configFile), { recursive: true });
  fs.writeFileSync(configFile, JSON.stringify({ schemaVersion: 1, sources: { [report2.sourceId]: entry } }, null, 2) + '\n');

  const runSync = (...args) => {
    const res = spawnSync(process.execPath, [syncCli, ...args, '--workspace', workspace, '--config', configFile], { encoding: 'utf8', windowsHide: true });
    assert.equal(res.status, 0, res.stderr || res.stdout);
    return JSON.parse(res.stdout);
  };

  const plan1 = path.join(tmp, 'plan1.json');
  runSync('plan', '--source', 'demo-upstream', '--source-root', upstream, '--out', plan1);
  runSync('apply', '--plan', plan1);
  const check1 = runSync('check', '--source', 'demo-upstream', '--source-root', upstream);
  assert.deepEqual(check1[0].failures, []);
  assert.ok(fs.existsSync(path.join(workspace, 'skills/third-party/demo-upstream/alpha/LICENSE.md')));

  // Advance upstream to v1.1.0 and test update flow
  writeUp('skills/alpha/SKILL.md', '---\nname: alpha\ndescription: Alpha skill v1.1\n---\nCall `/demo-route` in examples.\n');
  gitUp('add', '.');
  gitUp('commit', '-qm', 'v1.1.0');
  const c2 = gitUp('rev-parse', 'HEAD');
  gitUp('tag', '-a', 'v1.1.0', '-m', 'release 1.1.0');

  const plan2 = path.join(tmp, 'plan2.json');
  runSync('plan', '--source', 'demo-upstream', '--source-root', upstream, '--ref', 'v1.1.0', '--out', plan2);
  runSync('apply', '--plan', plan2);
  const check2 = runSync('check', '--source', 'demo-upstream', '--source-root', upstream);
  assert.equal(check2[0].commit, c2);
  assert.deepEqual(check2[0].failures, []);
  assert.match(fs.readFileSync(path.join(workspace, 'skills/third-party/demo-upstream/UPSTREAM.md'), 'utf8'), /版本：v1\.1\.0/);
  console.log('PASS — upstream-skills structural and end-to-end ingest/update checks passed');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
