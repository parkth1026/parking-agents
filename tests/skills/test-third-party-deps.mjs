import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { BUNDLE, MANIFEST, buildDeclarations, loadAndCheck } from '../../scripts/check-third-party-deps.mjs';
import { installSkill, resolveSkillDir } from '../../scripts/skill-install-copy.mjs';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const temp = mkdtempSync(join(tmpdir(), 'parking-dependencies-'));
after(() => rmSync(temp, { recursive: true, force: true }));
const root = join(temp, 'source');
const host = join(temp, 'host');
const subject = 'story-workflow';
const script = join(repo, 'scripts/check-third-party-deps.mjs');
const resolver = join(host, subject, 'scripts/resolve-dependency.mjs');
const run = (file, ...args) => spawnSync(process.execPath, [file, ...args], {
  cwd: temp, encoding: 'utf8', windowsHide: true,
});
const read = file => readFileSync(join(repo, file));
const manifest = JSON.parse(read(MANIFEST));
const bundle = JSON.parse(read(BUNDLE));

function copyInput(file) {
  const bytes = read(file);
  const dest = join(root, file);
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, bytes);
  return bytes;
}

buildDeclarations(copyInput);
copyInput(MANIFEST);
copyInput(BUNDLE);

test('declarations match the reviewed sources, consumers and actual test resources', () => {
  assert.deepEqual(loadAndCheck(repo), []);
  assert.deepEqual(loadAndCheck(root), []);
  const rows = manifest.dependencies;
  assert.ok(rows.some(r => r.kind === 'runtime' && r.consumer.includes('/aes-issue-worker/') && r.skills.includes('matt-tdd')));
  assert.ok(rows.some(r => r.kind === 'test' && r.files.some(f => f.endsWith('/assets/shadcn-small.png'))));
  assert.ok(rows.some(r => r.kind === 'catalog' && r.source === 'ui-ux-pro-max-skill'));
  assert.ok(rows.every(r => manifest.sources[r.source].commit.length === 40 && r.skills.length > 0));
  assert.ok(!rows.some(r => r.consumer.includes('/parking-mode/') || r.consumer === 'tests/skills/test-upstream-sync.mjs'));
});

test('regeneration is deterministic, and undeclared consumers cannot silently become approved', () => {
  const result = run(script, '--root', root, '--write');
  assert.equal(result.status, 0, result.stderr);
  for (const file of [MANIFEST, BUNDLE]) assert.deepEqual(readFileSync(join(root, file)), read(file));
  const sample = join(root, 'tests/undeclared.mjs');
  const dep = manifest.dependencies.find(d => d.consumer.endsWith('api.test.mjs'));
  writeFileSync(sample, JSON.stringify([dep.files[0], 'skill:' + 'matt-tdd']));
  try {
    const scan = JSON.parse(run(script, '--root', root, '--scan').stdout);
    assert.equal(scan.undeclared.length, 2);
    assert.equal(run(script, '--root', root).status, 1);
    assert.equal(run(script, '--root', root, '--write').status, 1);
    assert.deepEqual(readFileSync(join(root, MANIFEST)), read(MANIFEST));
  } finally {
    rmSync(sample);
  }
});

function withInput(file, replacement, check) {
  const path = join(root, file);
  const original = readFileSync(path);
  try {
    if (replacement === null) rmSync(path);
    else writeFileSync(path, replacement);
    check();
  } finally {
    writeFileSync(path, original);
  }
}

for (const [label, file, modify, error] of [
  ['version drift', 'config/upstream-skills.lock.json', data => { data.sources.shadcn.commit = 'a'.repeat(40); }, /shadcn: expected lock/],
  ['wrong release tag', MANIFEST, data => { data.sources.shadcn.tag = 'v0'; }, /shadcn: expected lock/],
  ['missing declaration', MANIFEST, data => { data.dependencies.shift(); }, /inventory/],
  ['wrong runtime pin', BUNDLE, data => { data.commit = '0'.repeat(40); }, /runtime resources/],
  ['missing catalog member', 'config/catalog.json', data => {
    const suite = data.suites.find(s => s.id === 'mattpocock-skills');
    suite.skills = suite.skills.filter(n => n !== 'matt-tdd');
  }, /matt-tdd/],
]) {
  test('rejects ' + label, () => {
    const data = JSON.parse(read(file));
    modify(data);
    withInput(file, JSON.stringify(data), () => {
      const result = run(script, '--root', root);
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, error);
    });
  });
}

for (const [suffix, bytes] of [['/tdd/SKILL.md', null], ['/assets/shadcn-small.png', null], ['/tdd/mocking.md', 'edited']]) {
  test('rejects missing or changed dependency ' + suffix, () => {
    const file = manifest.dependencies.flatMap(d => d.files ?? []).find(f => f.endsWith(suffix));
    assert.ok(file);
    withInput(file, bytes, () => {
      const result = run(script, '--root', root);
      assert.equal(result.status, 1, result.stderr);
      assert.ok(result.stderr.replaceAll('\\', '/').includes(suffix), result.stderr);
    });
  });
}

test('a copied story resolves every declared stage without a repository or a global installation', () => {
  const skill = resolveSkillDir(join(repo, 'skills/workflow', subject));
  assert.equal(installSkill({ targetRoot: host, skill }).action, 'installed');
  const row = manifest.dependencies.find(r => r.consumer === 'tests/skills/test-third-party-deps.mjs');
  assert.deepEqual(row.skills, Object.keys(bundle.skills));
  assert.equal(existsSync(join(host, 'config')), false);
  const entryBySkill = new Map(
    row.files.filter(f => f.endsWith('/SKILL.md')).map(f => [resolveSkillDir(dirname(join(root, f)), { root }).name, f])
  );
  for (const name of row.skills) {
    const file = entryBySkill.get(name);
    assert.ok(file, 'missing source SKILL.md for ' + name);
    const dir = join(host, name);
    cpSync(dirname(join(root, file)), dir, { recursive: true });
    const result = run(resolver, name, host);
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.commit, manifest.sources[row.source].commit);
    assert.equal(report.source, row.source);
    assert.equal(report.entry, join(dir, 'SKILL.md'));
    assert.deepEqual(readFileSync(report.entry), read(file));
  }

  const other = join(temp, 'wrong');
  cpSync(join(host, 'matt-tdd'), join(other, 'matt-tdd'), { recursive: true });
  writeFileSync(join(other, 'matt-tdd/mocking.md'), 'incompatible helper');
  const mismatch = run(resolver, 'matt-tdd', other);
  assert.equal(mismatch.status, 1);
  assert.match(mismatch.stderr, /SHA-256 mismatch: mocking.md/);
  assert.equal(JSON.parse(run(resolver, 'matt-tdd', other, host).stdout).entry, join(host, 'matt-tdd/SKILL.md'));
  assert.equal(run(resolver, 'unknown', host).status, 1);
  rmSync(join(host, 'matt-tdd/SKILL.md'));
  assert.equal(run(resolver, 'matt-tdd', host).status, 1);
  assert.equal(run(resolver, 'wayfinder', host).status, 0);
});
