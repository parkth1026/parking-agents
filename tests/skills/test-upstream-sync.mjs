import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { makePlan, applyPlan, checkSource, rebuildSource, statusSource, safePath, recover, hash, gitEnv } from '../../scripts/upstream/sync.mjs';
import { discoverSkills, installSkills } from '../../scripts/skill-links.mjs';

function fixture(t, layout = 'aliased') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-sync-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const workspace = path.join(root, 'workspace');
  const sourceRoot = path.join(root, 'source');
  fs.mkdirSync(workspace); fs.mkdirSync(sourceRoot);
  const gitIn = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { env: gitEnv, encoding: 'utf8', windowsHide: true }).trim();
  const git = (...args) => gitIn(sourceRoot, ...args);
  git('init', '-q'); git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'core.autocrlf', 'false'); git('remote', 'add', 'origin', 'https://example.invalid/skills.git');
  const put = (p, text) => { const absolute = path.join(sourceRoot, p); fs.mkdirSync(path.dirname(absolute), { recursive: true }); fs.writeFileSync(absolute, text); };
  const commit = () => { git('add', '.'); git('commit', '-qm', 'fixture change'); return git('rev-parse', 'HEAD'); };
  const skill = (name, text = '') => `---\nname: ${name}\ndescription: Fixture ${name}\n---\n${text}\n`;
  if (layout === 'aliased') {
    put('skills/entry/SKILL.md', skill('entry', 'Read [target](../tdd/SKILL.md). Apply **tdd**. Run /tdd. Keep the verb teach.'));
    put('skills/tdd/SKILL.md', skill('tdd', 'Read [support](../../docs/guide.md).'));
    put('docs/guide.md', 'The source guide.');
  } else if (layout === 'plugin') {
    put('.claude/skills/core/SKILL.md', skill('core', 'Run `python scripts/search.py`. Read [rules](references/rules.md).'));
    put('.claude/skills/core/references/rules.md', 'Rules.');
    put('.claude/skills/core/data/table.csv', 'a,b\n');
    put('.claude/skills/extra/SKILL.md', skill('extra'));
    put('README.md', 'Marketing readme.');
    put('screenshots/shot.png', 'binary');
  } else if (layout === 'root') {
    put('SKILL.md', skill('solo', 'Read [guide](references/guide.md).'));
    put('references/guide.md', 'See [community](../COMMUNITY.md).');
    put('COMMUNITY.md', 'Community index.');
    put('examples/demo/SKILL.md', skill('demo'));
    put('README.md', 'Marketing readme.');
  } else {
    put('skills/engineering/example/SKILL.md', skill('example'));
    put('skills/deprecated/old/SKILL.md', skill('old'));
  }
  put('LICENSE', 'MIT fixture license\n');
  const ref = commit();
  const config = { schemaVersion: 1, sources: { fixture: {
    url: 'https://example.invalid/skills.git', subdir: '.', ref,
    archive: 'third-party/upstream/fixture', target: `skills/${layout}`,
    ...{
      aliased: { installNames: { tdd: 'alt-tdd' } },
      matt: { skillDepth: 2, include: ['engineering/example'] },
      plugin: { skillsRoot: '.claude/skills', paths: ['.claude/skills', 'LICENSE'], include: ['core'] },
      root: { skillsRoot: '.', paths: ['SKILL.md', 'references', 'COMMUNITY.md', 'LICENSE'] }
    }[layout]
  } } };
  return { workspace, sourceRoot, config, put, commit, skill, git, gitIn,
    plan: (ref) => makePlan({ workspace, sourceRoot, config, sourceId: 'fixture', ref }),
    apply: (plan) => applyPlan({ workspace, config, plan }) };
}

test('original paths stay valid, aliases install separately, and second apply is a no-op', t => {
  const f = fixture(t);
  const p = f.plan(); assert.deepEqual(p.blockers, []); f.apply(p);
  const target = path.join(f.workspace, 'skills/aliased');
  const entry = fs.readFileSync(path.join(target, 'entry/SKILL.md'), 'utf8');
  assert.match(entry, /\.\.\/tdd\/SKILL\.md/);
  assert.match(entry, /\*\*alt-tdd\*\*/); assert.match(entry, /\/alt-tdd/); assert.match(entry, /verb teach/);
  assert.match(entry, /\*\*alt-tdd\*\* \(\[source\]\(\.\.\/tdd\/SKILL\.md\)\)/);
  assert.match(fs.readFileSync(path.join(target, 'tdd/SKILL.md'), 'utf8'), /name: alt-tdd/);
  assert.match(fs.readFileSync(path.join(target, 'tdd/SKILL.md'), 'utf8'), /third-party\/upstream\/fixture\/docs\/guide.md/);
  assert.deepEqual(discoverSkills(path.join(f.workspace, 'skills')).map(s => s.name).sort(), ['alt-tdd', 'entry']);
  const installed = path.join(f.workspace, 'isolated-install');
  const result = installSkills({ sources: [path.join(f.workspace, 'skills')], target: installed });
  assert.deepEqual(result.failures, []);
  const copy = path.join(installed, 'alt-tdd');
  assert.notEqual(fs.realpathSync(copy), fs.realpathSync(path.join(target, 'tdd')));
  assert.deepEqual(fs.readFileSync(path.join(copy, 'SKILL.md')), fs.readFileSync(path.join(target, 'tdd/SKILL.md')));
  assert.equal(JSON.parse(fs.readFileSync(path.join(copy, '.skill-receipt.json'), 'utf8')).name, 'alt-tdd');
  assert.deepEqual(f.plan().changes, []); assert.equal(f.apply(f.plan()).changed, 0);
  assert.equal(checkSource({ ...f, sourceId: 'fixture' }).indexChecked, false);
  assert.deepEqual(checkSource({ ...f, sourceId: 'fixture' }).failures, []);
});

test('an actual Git upgrade adds, changes, renames and removes managed files', t => {
  const f = fixture(t); f.apply(f.plan());
  f.put('skills/entry/SKILL.md', f.skill('entry', 'Changed behavior.'));
  f.put('skills/new/SKILL.md', f.skill('new'));
  f.git('mv', 'docs/guide.md', 'docs/renamed.md');
  fs.unlinkSync(path.join(f.sourceRoot, 'LICENSE'));
  const p = f.plan(f.commit());
  assert.ok(p.changes.some(c => c.path.endsWith('docs/guide.md') && c.action === 'delete'));
  assert.ok(p.changes.some(c => c.path.endsWith('docs/renamed.md') && c.action === 'add'));
  f.apply(p);
  assert.ok(!fs.existsSync(path.join(f.workspace, 'third-party/upstream/fixture/docs/guide.md')));
  assert.match(fs.readFileSync(path.join(f.workspace, 'skills/aliased/entry/SKILL.md'), 'utf8'), /Changed behavior/);
  assert.equal(f.plan(p.commit).changes.length, 0);
  assert.equal(f.plan().commit, p.commit, 'future plans must not downgrade to the initial seed ref');
});

test('local modifications, unmanaged files and stale or edited plans cannot be overwritten', t => {
  const f = fixture(t); const initial = f.plan();
  const file = path.join(f.workspace, 'skills/aliased/entry/SKILL.md');
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, 'my own version');
  assert.ok(f.plan().blockers.some(b => b.reason.includes('unmanaged')));
  assert.throws(() => f.apply(initial), /Stale/);
  fs.unlinkSync(file); f.apply(f.plan());
  const clean = f.plan(); fs.writeFileSync(file, 'local change');
  assert.ok(f.plan().blockers.some(b => b.reason.includes('locally changed')));
  assert.throws(() => f.apply(clean), /Stale/);
  const edited = structuredClone(clean); edited.changes.push({ path: 'README.md', action: 'delete' });
  assert.throws(() => f.apply(edited), /Stale/); assert.equal(fs.readFileSync(file, 'utf8'), 'local change');
});

test('first import accepts only exact or line-ending-only upstream originals', t => {
  const f = fixture(t); const original = fs.readFileSync(path.join(f.sourceRoot, 'skills/tdd/SKILL.md'), 'utf8');
  const dest = path.join(f.workspace, 'skills/aliased/tdd/SKILL.md');
  fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, original.replaceAll('\n', '\r\n'));
  assert.deepEqual(f.plan().blockers, []); f.apply(f.plan());
  assert.match(fs.readFileSync(dest, 'utf8'), /name: alt-tdd/);
});

test('Matt imports explicit selections and reports candidates without publishing them', t => {
  const f = fixture(t, 'matt'); const p = f.plan(); f.apply(p);
  assert.equal(p.report.selected.length, 1);
  assert.ok(fs.existsSync(path.join(f.workspace, 'third-party/upstream/fixture/skills/deprecated/old/SKILL.md')));
  assert.ok(!fs.existsSync(path.join(f.workspace, 'skills/matt/deprecated/old/SKILL.md')));
  assert.ok(fs.existsSync(path.join(f.workspace, 'skills/matt/engineering/example/SKILL.md')), 'upstream grouping is kept');
});

test('the synced version is recorded as the tag when one points at the commit, otherwise as the commit', t => {
  const f = fixture(t);
  const lock = () => JSON.parse(fs.readFileSync(path.join(f.workspace, 'config/upstream-skills.lock.json'), 'utf8')).sources.fixture;
  const record = () => fs.readFileSync(path.join(f.workspace, 'skills/aliased/UPSTREAM.md'), 'utf8');
  f.apply(f.plan());
  assert.equal(lock().tag, null);
  assert.match(record(), new RegExp(`版本：commit ${lock().commit}`));
  f.git('tag', 'late-local-tag');
  assert.deepEqual(f.plan().changes, [], 'a tag added later to the locked commit does not change managed output');
  f.put('skills/entry/SKILL.md', f.skill('entry', 'Release text.'));
  const release = f.commit(); f.git('tag', 'v1.2.0');
  f.apply(f.plan(release));
  assert.equal(lock().tag, 'v1.2.0');
  assert.match(record(), /版本：v1\.2\.0/);
  assert.deepEqual(f.plan().changes, []);
});

test('archive false blocks links to upstream files that are neither published nor archived', t => {
  const f = fixture(t, 'plugin');
  f.config.sources.fixture.archive = false;
  f.put('.claude/skills/core/SKILL.md', f.skill('core', 'See [extra](../extra/SKILL.md).'));
  const p = f.plan(f.commit());
  assert.ok(p.blockers.some(b => b.reason.includes('unresolved static reference: .claude/skills/extra/SKILL.md')));
});

test('archive false publishes skills without keeping an upstream snapshot', t => {
  const f = fixture(t, 'plugin');
  f.config.sources.fixture.archive = false;
  const p = f.plan(); assert.deepEqual(p.blockers, []); f.apply(p);
  assert.ok(!fs.existsSync(path.join(f.workspace, 'third-party/upstream/fixture')));
  assert.ok(fs.existsSync(path.join(f.workspace, 'skills/plugin/core/SKILL.md')));
  assert.ok(Object.keys(JSON.parse(fs.readFileSync(path.join(f.workspace, 'config/upstream-skills.lock.json'), 'utf8')).sources.fixture.files).every(p => p.startsWith('skills/plugin/')));
});

test('plugin layout archives only the scoped paths and publishes the selected skill with its license', t => {
  const f = fixture(t, 'plugin'); const p = f.plan();
  assert.deepEqual(p.blockers, []); f.apply(p);
  assert.deepEqual(p.report.selected.map(s => s.name), ['core']);
  assert.deepEqual(p.report.unselected, ['extra']);
  const archive = path.join(f.workspace, 'third-party/upstream/fixture');
  assert.ok(fs.existsSync(path.join(archive, '.claude/skills/extra/SKILL.md')));
  assert.ok(fs.existsSync(path.join(archive, 'LICENSE')));
  assert.ok(!fs.existsSync(path.join(archive, 'README.md')));
  assert.ok(!fs.existsSync(path.join(archive, 'screenshots')));
  const target = path.join(f.workspace, 'skills/plugin');
  for (const file of ['core/SKILL.md', 'core/references/rules.md', 'core/data/table.csv', 'core/LICENSE']) assert.ok(fs.existsSync(path.join(target, file)), file);
  assert.ok(!fs.existsSync(path.join(target, 'extra')));
  assert.match(fs.readFileSync(path.join(target, 'core/SKILL.md'), 'utf8'), /^name: core$/m);
  assert.deepEqual(f.plan().changes, []);
  assert.deepEqual(discoverSkills(path.join(f.workspace, 'skills')).map(s => s.name), ['core']);
});

test('excluded upstream files are neither archived nor published, and a stale exclude fails loudly', t => {
  const f = fixture(t, 'plugin');
  f.put('.claude/skills/core/scripts/.coverage', 'coverage junk');
  f.put('.claude/skills/core/fonts/a.ttf', 'font');
  const ref = f.commit();
  f.config.sources.fixture.exclude = ['.claude/skills/core/scripts/.coverage'];
  const p = f.plan(ref); assert.deepEqual(p.blockers, []); f.apply(p);
  for (const root of ['third-party/upstream/fixture/.claude/skills', 'skills/plugin']) {
    assert.ok(!fs.existsSync(path.join(f.workspace, root, 'core/scripts/.coverage')), root);
    assert.ok(fs.existsSync(path.join(f.workspace, root, 'core/fonts/a.ttf')), root);
  }
  assert.match(fs.readFileSync(path.join(f.workspace, 'skills/plugin/UPSTREAM.md'), 'utf8'), /排除：\.claude\/skills\/core\/scripts\/\.coverage/);
  assert.equal(checkSource({ workspace: f.workspace, config: f.config, sourceId: 'fixture', sourceRoot: f.sourceRoot }).failures.length, 0);
  f.git('rm', '-q', '.claude/skills/core/scripts/.coverage');
  assert.throws(() => f.plan(f.commit()), /Exclude drift: \.claude\/skills\/core\/scripts\/\.coverage/);
  f.config.sources.fixture.exclude = ['../outside'];
  assert.throws(() => f.plan(), /Unsafe exclude entry/);
  f.config.sources.fixture.exclude = ['README.md'];
  assert.throws(() => f.plan(), /exclude entry README.md is outside paths/);
  f.config.sources.fixture.exclude = ['LICENSE', 'LICENSE'];
  assert.throws(() => f.plan(), /exclude has duplicate entries/);
});

test('a repository whose root is the skill publishes it under its declared name without the examples', t => {
  const f = fixture(t, 'root'); const p = f.plan();
  assert.deepEqual(p.blockers, []); f.apply(p);
  assert.deepEqual(p.report.selected.map(s => s.name), ['solo']);
  const skill = path.join(f.workspace, 'skills/root/solo');
  for (const file of ['SKILL.md', 'references/guide.md', 'COMMUNITY.md', 'LICENSE']) assert.ok(fs.existsSync(path.join(skill, file)), file);
  assert.match(fs.readFileSync(path.join(skill, 'references/guide.md'), 'utf8'), /\]\(\.\.\/COMMUNITY\.md\)/);
  assert.ok(fs.existsSync(path.join(f.workspace, 'skills/root/UPSTREAM.md')));
  assert.ok(!fs.existsSync(path.join(f.workspace, 'third-party/upstream/fixture/examples')));
  assert.deepEqual(discoverSkills(path.join(f.workspace, 'skills')).map(s => s.name), ['solo']);
  assert.deepEqual(f.plan().changes, []);
  f.config.sources.fixture.paths.push('examples');
  assert.throws(() => f.plan(), /Nested skill examples\/demo\/SKILL\.md/);
  f.config.sources.fixture.paths.pop();
  f.config.sources.fixture.include = ['solo'];
  assert.throws(() => f.plan(), /root skill source cannot set include/);
  delete f.config.sources.fixture.include;
  f.put('references/skill.md', 'case-insensitive nested skill');
  assert.throws(() => f.plan(f.commit()), /Nested skill references\/skill\.md/);
  f.git('rm', '-q', 'references/skill.md');
  f.put('SKILL.md', f.skill('Bad_Name'));
  assert.throws(() => f.plan(f.commit()), /unusable skill name: Bad_Name/);
});

test('check reports managed files missing from the git index, such as ones swallowed by .gitignore', t => {
  const f = fixture(t, 'plugin');
  f.gitIn(f.workspace, 'init', '-q');
  fs.writeFileSync(path.join(f.workspace, '.gitignore'), 'rules.md\n');
  f.apply(f.plan());
  const altCaseWorkspace = process.platform === 'win32'
    ? f.workspace[0].toLowerCase() + f.workspace.slice(1)
    : f.workspace;
  const check = (ws = f.workspace) => checkSource({ workspace: ws, config: f.config, sourceId: 'fixture' });
  f.gitIn(f.workspace, 'add', '.');
  const report = check(altCaseWorkspace);
  assert.equal(report.indexChecked, true);
  assert.ok(report.failures.length > 0 && report.failures.every(x => /not in the git index/.test(x) && /rules\.md/.test(x)), report.failures.join('\n'));
  f.gitIn(f.workspace, 'add', '-f', '.');
  assert.deepEqual(check().failures, []);
});

test('layout policy mistakes fail loudly instead of publishing nothing', t => {
  const f = fixture(t, 'plugin');
  f.config.sources.fixture.include = ['core/extra'];
  assert.throws(() => f.plan(), /must have 1 path segment/);
  f.config.sources.fixture.include = ['core'];
  f.config.sources.fixture.skillsRoot = 'skills';
  assert.throws(() => f.plan(), /No skills found under skills\//);
});

test('moving a source target relocates managed files and removes the old copies', t => {
  const f = fixture(t); f.apply(f.plan());
  f.config.sources.fixture.target = 'skills/third-party/aliased';
  const p = f.plan(); assert.deepEqual(p.blockers, []); f.apply(p);
  assert.ok(fs.existsSync(path.join(f.workspace, 'skills/third-party/aliased/entry/SKILL.md')));
  assert.ok(!fs.existsSync(path.join(f.workspace, 'skills/aliased/entry/SKILL.md')));
  assert.deepEqual(f.plan().changes, []);
});

test('a lock entry outside the output roots cannot be planned for deletion', t => {
  const f = fixture(t); f.apply(f.plan());
  fs.writeFileSync(path.join(f.workspace, 'AGENTS.md'), 'keep me');
  const lockPath = path.join(f.workspace, 'config/upstream-skills.lock.json');
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  lock.sources.fixture.files['AGENTS.md'] = hash(Buffer.from('keep me'));
  fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n');
  assert.throws(() => f.plan(), /not in this source's declared roots: AGENTS\.md/);
  assert.equal(fs.readFileSync(path.join(f.workspace, 'AGENTS.md'), 'utf8'), 'keep me');
});

test('rebuild refreshes a stale lock in place but leaves real output changes for review', t => {
  const f = fixture(t);
  f.apply(f.plan());
  const lockFile = path.join(f.workspace, 'config/upstream-skills.lock.json');
  const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
  lock.sources.fixture.generatorHash = 'stale';
  fs.writeFileSync(lockFile, JSON.stringify(lock, null, 2) + '\n');
  const args = { workspace: f.workspace, config: f.config, sourceId: 'fixture', sourceRoot: f.sourceRoot };
  assert.match(checkSource(args).failures.join('\n'), /Converter changed; run `rebuild --source all`/);
  assert.equal(rebuildSource(args).applied, true);
  assert.deepEqual(checkSource(args).failures, []);
  f.config.sources.fixture.textPatches = [{ path: 'skills/entry/SKILL.md', from: 'Keep the verb teach.', to: 'Reviewed.', count: 1 }];
  const pending = rebuildSource(args);
  assert.equal(pending.applied, false);
  assert.deepEqual(pending.plan.changes.map(c => c.path), ['skills/aliased/entry/SKILL.md']);
  assert.doesNotMatch(fs.readFileSync(path.join(f.workspace, 'skills/aliased/entry/SKILL.md'), 'utf8'), /Reviewed/);
  assert.equal(rebuildSource({ ...args, applyChanges: true }).applied, true);
  assert.match(fs.readFileSync(path.join(f.workspace, 'skills/aliased/entry/SKILL.md'), 'utf8'), /Reviewed/);
});

test('new installation name collisions block before publication', t => {
  const f = fixture(t);
  const p = path.join(f.workspace, 'skills/pub/entry'); fs.mkdirSync(p, { recursive: true });
  fs.writeFileSync(path.join(p, 'SKILL.md'), f.skill('entry'));
  const plan = f.plan(); assert.ok(plan.blockers.some(b => b.reason.includes('clash')));
  assert.throws(() => f.apply(plan), /Blocked/);
  assert.ok(!fs.existsSync(path.join(f.workspace, 'third-party/upstream/fixture')));
});

test('path traversal, Windows special names and junctions cannot escape output roots', t => {
  const f = fixture(t);
  for (const p of ['../outside', '/absolute', 'skills/../outside', 'skills/CON', 'skills/foo:bar', 'skills/trailing.', 'skills/back\\slash']) assert.throws(() => safePath(f.workspace, p), /Unsafe/);
  const outside = path.join(path.dirname(f.workspace), 'outside'); fs.mkdirSync(outside);
  fs.symlinkSync(outside, path.join(f.workspace, 'skills'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => f.plan(), /Linked/);
  assert.deepEqual(fs.readdirSync(outside), []);
});

test('failed apply restores every earlier file and state', t => {
  const f = fixture(t); f.apply(f.plan());
  const baseline = fs.readFileSync(path.join(f.workspace, 'config/upstream-skills.lock.json'));
  f.put('skills/entry/SKILL.md', f.skill('entry', 'update'));
  const p = f.plan(f.commit());
  const rename = fs.renameSync; let once = false;
  fs.renameSync = (from, to) => {
    if (!once && to.endsWith('upstream-skills.lock.json')) { once = true; throw new Error('injected write failure'); }
    return rename(from, to);
  };
  try { assert.throws(() => f.apply(p), /injected write failure/); }
  finally { fs.renameSync = rename; }
  assert.equal(once, true);
  assert.deepEqual(fs.readFileSync(path.join(f.workspace, 'config/upstream-skills.lock.json')), baseline);
  assert.equal(checkSource({ ...f, sourceId: 'fixture' }).indexChecked, false);
  assert.deepEqual(checkSource({ ...f, sourceId: 'fixture' }).failures, []);
  assert.ok(!fs.existsSync(path.join(f.workspace, '.upstream-sync/transaction.json')));
});

test('concurrent apply is rejected; a durable interrupted transaction can be recovered', t => {
  const f = fixture(t); const plan = f.plan();
  fs.mkdirSync(path.join(f.workspace, '.upstream-sync'), { recursive: true });
  const lock = path.join(f.workspace, '.upstream-sync/apply.lock'); fs.writeFileSync(lock, '{"pid":123}');
  assert.throws(() => f.apply(plan), /Another apply/); fs.unlinkSync(lock);
  const output = 'skills/aliased/interrupted.txt'; const absolute = path.join(f.workspace, output);
  fs.mkdirSync(path.dirname(absolute), { recursive: true }); fs.writeFileSync(absolute, 'partial write');
  fs.writeFileSync(path.join(f.workspace, '.upstream-sync/transaction.json'), JSON.stringify({ schemaVersion: 1, sourceId: 'fixture', entries: [{ path: output, before: null, afterHash: hash('partial write') }] }));
  assert.throws(() => f.apply(plan), /Interrupted/);
  assert.equal(recover(f).recovered, true); assert.ok(!fs.existsSync(absolute));
  f.apply(f.plan());
});

test('bare Git caches rebuild the same outputs and uncommitted edits are reported but excluded', t => {
  const f = fixture(t); const before = f.plan();
  f.put('skills/entry/SKILL.md', 'uncommitted corruption');
  const dirty = f.plan(); assert.equal(dirty.report.sourceDirty, true); assert.deepEqual(dirty.outputs, before.outputs);
  const cache = path.join(path.dirname(f.sourceRoot), 'cache.git');
  execFileSync('git', ['clone', '--bare', f.sourceRoot, cache], { env: gitEnv, stdio: 'pipe', windowsHide: true });
  execFileSync('git', ['-C', cache, 'remote', 'set-url', 'origin', f.config.sources.fixture.url], { env: gitEnv, windowsHide: true });
  const bare = makePlan({ ...f, sourceId: 'fixture', sourceRoot: cache });
  assert.deepEqual(bare.outputs, before.outputs); assert.equal(bare.report.sourceDirty, false);
});

test('CLI plan/apply/check use the same public contract with isolated directories', t => {
  const f = fixture(t); const config = path.join(f.workspace, 'sources.json');
  fs.writeFileSync(config, JSON.stringify(f.config));
  const cli = path.resolve('scripts/sync-upstream-skills.mjs');
  const run = (...args) => spawnSync(process.execPath, [cli, ...args, '--workspace', f.workspace, '--config', config], {
    env: { ...process.env, GIT_DIR: path.join(f.workspace, 'bogus-hook-git-dir') },
    encoding: 'utf8',
    windowsHide: true
  });
  const plan = path.join(f.workspace, 'plan.json');
  for (const args of [
    ['plan', '--source', 'fixture', '--source-root', f.sourceRoot, '--out', plan],
    ['apply', '--plan', plan],
    ['check', '--source', 'all'],
    ['rebuild', '--source', 'fixture', '--source-root', f.sourceRoot]
  ]) { const r = run(...args); assert.equal(r.status, 0, r.stderr); }
  assert.notEqual(run('check', '--source', 'all', '--source-root', f.sourceRoot).status, 0);
  f.config.sources.fixture.textPatches = [{ path: 'skills/entry/SKILL.md', from: 'Keep the verb teach.', to: 'Patched.', count: 1 }];
  fs.writeFileSync(config, JSON.stringify(f.config));
  assert.equal(run('rebuild', '--source', 'fixture', '--source-root', f.sourceRoot).status, 1);
  assert.equal(run('rebuild', '--source', 'fixture', '--source-root', f.sourceRoot, '--apply').status, 0);
});

test('unknown slash references stop an upgrade until explicitly classified', t => {
  const f = fixture(t); f.apply(f.plan());
  f.put('skills/entry/SKILL.md', f.skill('entry', 'Use /new-host-command.'));
  const p = f.plan(f.commit());
  assert.ok(p.blockers.some(b => b.reason.includes('/new-host-command')));
  assert.throws(() => f.apply(p), /Blocked/);
  f.config.sources.fixture.reviewedSlashTokens = { 'new-host-command': 'Explicit fixture dependency' };
  f.apply(f.plan(p.commit));
});

test('tracked in-tree symlinks materialize safely; escape and cycles are refused', t => {
  const f = fixture(t);
  const trackedLink = (p, target) => {
    const oid = execFileSync('git', ['-C', f.sourceRoot, 'hash-object', '-w', '--stdin'], { env: gitEnv, input: target, encoding: 'utf8', windowsHide: true }).trim();
    f.git('update-index', '--add', '--cacheinfo', `120000,${oid},${p}`);
  };
  trackedLink('AGENTS.md', 'docs/guide.md'); f.git('commit', '-qm', 'internal link');
  const p = f.plan('HEAD'); assert.deepEqual(p.report.materializedLinks, [{ path: 'AGENTS.md', target: 'docs/guide.md' }]);
  f.apply(p);
  assert.equal(fs.readFileSync(path.join(f.workspace, 'third-party/upstream/fixture/AGENTS.md'), 'utf8'), 'The source guide.');
  trackedLink('escape', '../outside'); f.git('commit', '-qm', 'escaping link');
  assert.throws(() => f.plan('HEAD'), /escapes/);
  f.git('update-index', '--force-remove', 'escape');
  trackedLink('cycle-a', 'cycle-b'); trackedLink('cycle-b', 'cycle-a'); f.git('commit', '-qm', 'cycle');
  assert.throws(() => f.plan('HEAD'), /Cyclic/);
});

test('explicit semantic patches are replayed, and upstream drift cannot silently skip them', t => {
  const f = fixture(t);
  f.config.sources.fixture.textPatches = [{ path: 'skills/entry/SKILL.md', from: 'Keep the verb teach.', to: 'Keep this reviewed sentence.', count: 1 }];
  f.apply(f.plan());
  assert.match(fs.readFileSync(path.join(f.workspace, 'skills/aliased/entry/SKILL.md'), 'utf8'), /reviewed sentence/);
  assert.match(fs.readFileSync(path.join(f.workspace, 'third-party/upstream/fixture/skills/entry/SKILL.md'), 'utf8'), /verb teach/);
  f.put('skills/entry/SKILL.md', f.skill('entry', 'Upstream replaced the sentence.'));
  assert.throws(() => f.plan(f.commit()), /Patch drift/);
});

test('installation collisions are case-insensitive and name both owners', t => {
  const f = fixture(t);
  for (const [category, name] of [['one', 'Same'], ['two', 'same']]) {
    const dir = path.join(f.workspace, 'skills', category, name); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'SKILL.md'), f.skill(name));
  }
  const target = path.join(f.workspace, 'install');
  const result = installSkills({ sources: [path.join(f.workspace, 'skills')], target });
  assert.ok(result.failures.length); assert.match(result.failures[0], /one/); assert.match(result.failures[0], /two/);
  assert.ok(!fs.existsSync(target));
});

test('root LICENSE.md propagates to published skills, and statusSource detects annotated tag updates', t => {
  const f = fixture(t, 'plugin');
  f.git('mv', 'LICENSE', 'LICENSE.md');
  f.put('.claude/skills/core/agents/openai.yml', 'interface:\n  display_name: Core\n');
  f.config.sources.fixture.paths = ['.claude/skills', 'LICENSE.md'];
  const c1 = f.commit();
  f.git('tag', '-a', 'v1.0.0', '-m', 'release 1.0.0');
  const p = f.plan(c1);
  assert.deepEqual(p.blockers, []);
  f.apply(p);
  assert.ok(fs.existsSync(path.join(f.workspace, 'skills/plugin/core/LICENSE.md')));
  assert.ok(fs.existsSync(path.join(f.workspace, 'third-party/upstream/fixture/.claude/skills/core/agents/openai.yml')));
  assert.ok(fs.existsSync(path.join(f.workspace, 'skills/plugin/core/agents/openai.yaml')));
  assert.ok(!fs.existsSync(path.join(f.workspace, 'skills/plugin/core/agents/openai.yml')));
  const s1 = statusSource({ workspace: f.workspace, config: f.config, sourceId: 'fixture', remoteUrl: f.sourceRoot });
  assert.equal(s1.lockedTag, 'v1.0.0');
  assert.equal(s1.latestTag, 'v1.0.0');
  assert.equal(s1.upToDate, true);
  f.put('.claude/skills/core/SKILL.md', f.skill('core', 'v1.1.0 update.'));
  const c2 = f.commit();
  f.git('tag', '-a', 'v1.1.0', '-m', 'release 1.1.0');
  const s2 = statusSource({ workspace: f.workspace, config: f.config, sourceId: 'fixture', remoteUrl: f.sourceRoot });
  assert.equal(s2.latestTag, 'v1.1.0');
  assert.equal(s2.latestTagCommit, c2);
  assert.equal(s2.upToDate, false);

  // Unrelated monorepo package tags and filtered-out legacy epoch tags must not hijack statusSource.
  f.git('tag', 'zzz-other-pkg@9.9.9', c1);
  f.git('tag', 'v0.180.0', c1);
  f.config.sources.fixture.tagPattern = 'v1.*';
  const s3 = statusSource({ workspace: f.workspace, config: f.config, sourceId: 'fixture', remoteUrl: f.sourceRoot });
  assert.equal(s3.latestTag, 'v1.1.0');
});
