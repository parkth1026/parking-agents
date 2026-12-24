#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { declaredName } from './skill-links.mjs';

export const MANIFEST = 'config/third-party-dependencies.json';
const story = 'skills/workflow/story-workflow';
const routing = story + '/references/matt-routing.md';
export const BUNDLE = story + '/references/third-party-dependencies.json';
const matt = 'mattpocock-skills';
const verifier = '.agents/skills/verify-skill-installer/run-tests.mjs';
const catalogFile = 'config/catalog.json';
const apiTest = 'apps/skill-manager/test/api.test.mjs';
const pretty = data => JSON.stringify(data, null, 2) + '\n';

const excluded = [
  ['tests/skills/test-upstream-sync.mjs', '临时仓库生成 fixture 与 aliased 样本，不读取发布副本。'],
  ['.agents/skills/upstream-skills/run-tests.mjs', '临时生成 demo-upstream。'],
  ['.agents/skills/parking-mode/references/design.md', '运行时明确不调用 Matt。自检动态选任一第三方名称作反例。'],
  ['skills/workflow/aes-prototype/references/diagram.md', '记录移植出处，不在运行时加载 diagram-design。'],
  ['skills/workflow/aes-qa/references/business-acceptance.md', '使用 playwright-cli 命令，不读取同名技能。'],
  ['skills/pub/github-trending-weekly/scripts/assert-browser.mjs', '解析已安装的浏览器命令。'],
  ['skills/workflow/workflow-interview-web/scripts/run-browser-tests.mjs', '解析 @playwright/cli 包。'],
  ['skills/workflow/parking-skill-creator/SKILL.md', '可跳过的写作样例，不要求安装样例技能。'],
  ['skills/product/lixiang-product-grill/SKILL.md', '推荐其他场景使用 grilling 类技能，当前流程不调用。'],
  ['skills/workflow/local-mr-squash/SKILL.md', '调用方可选的额外审查，不指定上游实现。'],
  ['.agents/skills/verify-skill-installer/features/preview.md', '预览样例由同目录上级的 run-tests.mjs 执行并声明。'],
  ['skills/pub/rdm-cli/SKILL.md', '可选移交目标，rdm-cli 本体不强依赖安装 ssh-easy-link。'],
  ['skills/pub/rdm-cli/references/design.md', '记录与 ssh-easy-link 的文档级松耦合路由边界。'],
  ['skills/pub/rdm-cli/references/windows-ssh-link-integration.md', '按需移交 ssh-easy-link 执行配对的协同说明。'],
].map(([path, reason]) => ({ path, reason }));

function requireFact(ok, message) {
  if (!ok) throw new Error(message);
}

function reader(root) {
  return file => {
    requireFact(!file.includes('\\') && !file.includes(':') && !file.startsWith('/') &&
      !file.split('/').some(s => !s || s === '..' || s === '.'), 'Invalid dependency path: ' + file);
    const path = join(root, file);
    requireFact(lstatSync(path).isFile(), 'Not a regular file: ' + file);
    return readFileSync(path);
  };
}

function published(read, config, lock) {
  const byName = new Map();
  const sources = {};
  for (const [id, source] of Object.entries(config.sources)) {
    const entry = lock.sources[id];
    requireFact(entry?.source === source.url && /^[a-f0-9]{40}$/.test(entry.commit), 'Missing or invalid source lock: ' + id);
    sources[id] = { commit: entry.commit, tag: entry.tag ?? null };
    const prefix = source.target + '/';
    const paths = Object.keys(entry.files).filter(p => p.startsWith(prefix)).sort();
    const skills = paths.filter(p => p.endsWith('/SKILL.md'));
    requireFact(skills.length, 'Missing published skills: ' + id);
    for (const file of skills) {
      const dir = posix.dirname(file);
      const alias = dir + '/.install-name';
      const installName = paths.includes(alias) ? read(alias).toString().trim() : posix.basename(dir);
      requireFact(declaredName(read(file).toString()) === installName, 'Installation name mismatch: ' + file);
      requireFact(!byName.has(installName), 'Duplicate installation name: ' + installName);
      const files = {};
      for (const path of paths.filter(p => p.startsWith(dir + '/'))) {
        const relative = path.slice(dir.length + 1);
        const hash = createHash('sha256').update(read(path)).digest('hex');
        requireFact(hash === entry.files[path], 'Hash mismatch: ' + path);
        files[relative] = hash;
      }
      byName.set(installName, { source: id, dir, files });
    }
  }
  for (const id of Object.keys(lock.sources)) requireFact(sources[id], 'Source configuration missing: ' + id);
  return { byName, sources };
}

export function buildDeclarations(read) {
  const text = file => read(file).toString('utf8');
  let isPublicBundle = false;
  try {
    isPublicBundle = JSON.parse(text('config/public-release.json'))?.publicBundle === true;
  } catch {
    isPublicBundle = false;
  }
  const config = JSON.parse(text('config/upstream-skills.json'));
  const lock = JSON.parse(text('config/upstream-skills.lock.json'));
  const { byName, sources } = published(read, config, lock);
  const dependencies = [];
  function add(kind, consumer, source, skills, extra = []) {
    requireFact(skills.length && skills.length === new Set(skills).size, 'Empty or duplicate dependency: ' + consumer);
    const files = [];
    for (const name of skills) {
      const match = byName.get(name);
      requireFact(match?.source === source, consumer + ' requires ' + source + '/' + name);
      if (kind === 'test') files.push(match.dir + '/SKILL.md');
    }
    for (const file of extra) {
      requireFact(lock.sources[source].files[file] && skills.some(name => file.startsWith(byName.get(name).dir + '/')),
        'Missing locked test resource: ' + file);
      files.push(file);
    }
    dependencies.push({ kind, consumer, source, skills, ...(files.length && { files }) });
  }

  const routes = text(routing).split(/\r?\n/).filter(line => line.startsWith('| ')).slice(2);
  const names = routes.flatMap(line => {
    const matches = [...line.split('|')[2].matchAll(/\x60([\w-]+)\x60/g)];
    requireFact(matches.length, 'Missing skill in ' + line);
    return matches.map(m => m[1]);
  });
  add('runtime', routing, matt, names);
  const bundle = { schemaVersion: 1, source: matt, ...sources[matt], skills: {} };
  for (const name of names) bundle.skills[name] = { installName: name, files: byName.get(name).files };
  const storyTest = 'tests/skills/test-third-party-deps.mjs';
  requireFact(text(storyTest).includes('resolve-dependency.mjs'), 'Missing dependency test in ' + storyTest);
  const entryTest = 'tests/skills/test-installed-entries.mjs';
  const wayfinder = byName.get('wayfinder');
  requireFact(wayfinder && text(entryTest).includes(wayfinder.dir.slice('skills/'.length)), 'Missing wayfinder test: ' + entryTest);
  for (const [consumer, skills] of [[storyTest, names], [entryTest, ['wayfinder']]]) {
    const resources = skills.flatMap(name => {
      const { dir, files } = byName.get(name);
      return Object.keys(files).filter(file => file !== 'SKILL.md').map(file => dir + '/' + file);
    });
    add('test', consumer, matt, skills, resources);
  }

  const worker = 'skills/workflow/aes-issue-worker/SKILL.md';
  const board = 'skills/workflow/aes-worktree-board/SKILL.md';
  for (const [file, skills] of [[worker, ['matt-tdd', 'diagnosing-bugs', 'codebase-design']], [board, ['code-review']]]) {
    const content = text(file);
    for (const name of skills) requireFact(content.includes('\x60' + name + '\x60'), 'Stale dependency: ' + file + ' ' + name);
    add('runtime', file, matt, skills);
  }

  add('runtime', 'skills/weknora/weknora-cli/SKILL.md', 'weknora', ['weknora-shared', 'weknora-rag-search']);

  const catalog = JSON.parse(text(catalogFile));
  const members = [...catalog.suites, ...catalog.categories].flatMap(group => group.skills);
  for (const suite of catalog.suites.filter(s => s.upstream)) {
    requireFact(config.sources[suite.id]?.target === suite.upstream &&
      suite.skills.every(name => byName.get(name)?.source === suite.id), 'Catalog source mismatch: ' + suite.id);
  }
  for (const source of Object.keys(sources)) {
    const names = [...byName.keys()].filter(name => byName.get(name).source === source);
    for (const name of names) requireFact(members.filter(s => s === name).length === 1, 'Catalog membership mismatch: ' + name);
    add('catalog', catalogFile, source, names);
  }

  if (!isPublicBundle) {
    const verify = text(verifier);
    const checks = verify.match(/const thirdPartyChecks\s*=\s*\[([\s\S]*?)\n\s*\];/)?.[1];
    requireFact(checks, 'Missing thirdPartyChecks in ' + verifier);
    const samples = JSON.parse('[' + checks.replace(/,\s*$/, '') + ']');
    requireFact(samples.length > 0 && new Set(samples.map(([name]) => name)).size === samples.length,
      'Missing or duplicate installer test sample: ' + verifier);
    for (const [name, segments] of samples) {
      const source = segments[0];
      const dir = byName.get(name)?.dir;
      requireFact(dir === 'skills/third-party/' + segments.join('/'), 'Installer test path mismatch: ' + name);
      add('test', verifier, source, [name], name === 'shadcn' ? [dir + '/agents/openai.yaml'] : name === 'ssh-easy-link' ? [dir + '/dist/ssh-easy-link.exe', dir + '/dist/ssh-easy-link-linux-x64', dir + '/dist/ssh-easy-link-darwin-arm64'] : []);
    }
  }
  const shadcn = byName.get('shadcn')?.dir;
  requireFact(shadcn && text(apiTest).includes('skill-icon?name=shadcn'), 'Missing icon test: ' + apiTest);
  add('test', apiTest, 'shadcn', ['shadcn'], [shadcn + '/agents/openai.yaml', shadcn + '/assets/shadcn-small.png']);

  const replayReview = 'tests/skills/replay-skill-review.mjs';
  const gh = byName.get('gh')?.dir;
  requireFact(gh && text(replayReview).includes(gh + '/SKILL.md'), 'Missing gh test: ' + replayReview);
  add('test', replayReview, 'gh', ['gh']);

  const groups = ['engineering', 'productivity'].map(group => config.sources[matt].target + '/' + group + '/');
  const checkRepo = JSON.parse(text('package.json')).scripts['check:repo'];
  requireFact(groups.every(group => checkRepo.includes(group.slice(0, -1))), 'check:repo no longer scans both Matt groups');
  add('test', 'package.json', matt, [...byName].filter(([, s]) => groups.some(group => s.dir.startsWith(group))).map(([name]) => name));

  const rehearsal = 'scripts/verify-upstream-sync.mjs';
  const history = text(rehearsal);
  requireFact([matt, 'matt-tdd', 'matt-teach'].every(s => history.includes("'" + s + "'")), 'Recheck external source in ' + rehearsal);
  const external = [{
    consumer: rehearsal, source: matt, ref: config.sources[matt].ref,
    files: ['skills/engineering/tdd/SKILL.md', 'skills/productivity/teach/SKILL.md'],
    reason: '读取指定外部仓库的真实历史，在临时目录重建，不要求仓内副本。'
  }];
  const activeExcluded = isPublicBundle
    ? excluded.filter(entry => !entry.path.startsWith('.agents/skills/'))
    : excluded;
  for (const entry of activeExcluded) read(entry.path);
  return { manifest: { schemaVersion: 1, sources, dependencies, external, excluded: activeExcluded }, bundle };
}

const skip = new Set(['.git', '.upstream-sync', '.aes-workflow', 'third-party', 'node_modules', 'dist',
  'artifacts', 'evals', 'coverage', 'legacy-evaluation', 'docs', '.cache', 'build']);
function* consumerFiles(root, dir = '') {
  for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
    const file = dir ? dir + '/' + e.name : e.name;
    if (e.isDirectory()) {
      if (!skip.has(e.name) && !e.name.startsWith('fixtures')) yield* consumerFiles(root, file);
    } else if (e.isFile() && /\.(md|[cm]?[jt]sx?|json|yaml|sh|toml)$/.test(file) &&
        !/^(history|.*-evals|package-lock|upstream-skills(?:\.lock)?|third-party-dependencies)\.json$/.test(e.name)) {
      yield file;
    }
  }
}

// Free-text matches need review. Explicit skill markers and source paths
// in consumers must be declared or classified before a release.
export function scanReferences(root, manifest) {
  const names = new Set(manifest.dependencies.flatMap(d => d.skills));
  const candidates = [];
  const undeclared = [];
  let examined = 0;
  for (const file of consumerFiles(root)) {
    examined++;
    const content = readFileSync(join(root, file), 'utf8').replaceAll('.aes-workflow/grilling', '');
    const hits = new Set();
    for (const [, name] of content.matchAll(/(?:skill:|[$\x60"']|调用\s*|读取\s*|\/)([a-z][a-z0-9-]*)(?=\x60|\/SKILL\.md|[^a-z0-9.-]|$)/g)) {
      if (names.has(name)) hits.add(name);
    }
    for (const source of Object.keys(manifest.sources)) {
      if (content.includes('skills/third-party/' + source) || content.includes('third-party/upstream/' + source)) hits.add(source);
    }
    if (hits.size) candidates.push({ file, matches: [...hits].sort() });
    if (!/^(skills|\.agents\/skills|scripts|tests|apps)\//.test(file)) continue;
    const rows = manifest.dependencies.filter(row => row.consumer === file);
    for (const [, skill] of content.matchAll(/\bskill:([a-z][\w-]*)/g)) {
      if (names.has(skill) && !rows.some(d => d.skills.includes(skill))) undeclared.push(file + ' -> ' + skill);
    }
    for (const [path, id] of content.matchAll(/(?:skills\/third-party|third-party\/upstream)\/([\w.-]+)\/[\w./-]+/g)) {
      if (!Object.hasOwn(manifest.sources, id)) continue;
      if (manifest.excluded.some(e => e.path === file)) continue;
      if (!rows.some(row => row.files?.includes(path))) undeclared.push(file + ' -> ' + path);
    }
  }
  return { examined, candidates, undeclared };
}

export function loadAndCheck(root) {
  const read = reader(root);
  const { manifest, bundle } = buildDeclarations(read);
  const saved = JSON.parse(read(MANIFEST));
  const failures = scanReferences(root, manifest).undeclared.map(ref => 'Undeclared dependency: ' + ref);
  for (const [id, version] of Object.entries(manifest.sources)) {
    if (!isDeepStrictEqual(saved.sources?.[id], version)) failures.push(id + ': expected lock ' + version.commit + ' ' + (version.tag ?? ''));
  }
  if (!isDeepStrictEqual(saved, manifest)) failures.push(MANIFEST + ' differs from the dependency inventory');
  if (!isDeepStrictEqual(JSON.parse(read(BUNDLE)), bundle)) failures.push(BUNDLE + ' differs from the locked runtime resources');
  return failures;
}

function main(args) {
  const index = args.indexOf('--root');
  const root = index < 0 ? fileURLToPath(new URL('../', import.meta.url)) : resolve(args.splice(index, 2)[1]);
  const read = reader(root);
  if (args.length === 1 && args[0] === '--scan') {
    const { manifest } = buildDeclarations(read);
    console.log(pretty({ ...scanReferences(root, manifest), manifest }));
    return;
  }
  if (args.length === 1 && args[0] === '--write') {
    const { manifest, bundle } = buildDeclarations(read);
    const { undeclared } = scanReferences(root, manifest);
    requireFact(!undeclared.length, 'Review undeclared dependencies: ' + undeclared.join(', '));
    writeFileSync(join(root, MANIFEST), pretty(manifest));
    writeFileSync(join(root, BUNDLE), pretty(bundle));
  } else if (args.length) throw new Error('Usage: check-third-party-deps.mjs [--root <dir>] [--scan | --write]');
  const failures = loadAndCheck(root);
  if (failures.length) throw new Error(failures.join('\n') + '\nReview the changes before regenerating with --write.');
  const { sources, dependencies } = JSON.parse(read(MANIFEST));
  console.log('Third-party dependencies OK: ' + Object.keys(sources).length + ' sources, ' + dependencies.length + ' declarations.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error('Third-party dependency check failed: ' + error.message);
    process.exitCode = 1;
  }
}
