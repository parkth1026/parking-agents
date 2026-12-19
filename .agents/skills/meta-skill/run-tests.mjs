import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = realpathSync(dirname(fileURLToPath(import.meta.url)));
const toPosix = p => p.replace(/\\/g, '/');
const read = file => readFileSync(join(root, file), 'utf8');
const stripCode = md => md.replace(/```[\s\S]*?```/g, '').replace(/`[^`\r\n]+`/g, '');

const allReferenceMds = readdirSync(join(root, 'references')).filter(s => s.endsWith('.md'));
const runtimeReferences = allReferenceMds.filter(s => s !== 'design.md');
const seen = new Set();
const sources = new Set();
const sourcesByFile = new Map();

function extractLinks(file) {
  const stripped = stripCode(read(file));
  return Array.from(stripped.matchAll(/!?\[[^\]\n]*\]\(([^)\r\n]+)\)/g), m => m[1].trim().split(/\s+/)[0]);
}

function checkAllLinksInFile(file) {
  const fileSources = new Set();
  const localTargets = [];
  for (const rawUrl of extractLinks(file)) {
    if (!rawUrl || rawUrl.startsWith('#')) continue;
    assert(!/^http:/i.test(rawUrl), `Insecure http link in ${file}: ${rawUrl}`);
    if (/^https:/i.test(rawUrl)) {
      const href = new URL(rawUrl).href;
      sources.add(href);
      fileSources.add(href);
      continue;
    }
    const targetFile = decodeURIComponent(rawUrl.split('#')[0].split('?')[0]);
    if (!targetFile) continue;
    const location = resolve(root, dirname(file), targetFile);
    assert(existsSync(location) && statSync(location).isFile(), `Broken link in ${file}: ${rawUrl}`);
    const rel = toPosix(relative(root, realpathSync(location)));
    assert(!isAbsolute(rel) && !rel.startsWith('..'), `Reference outside package in ${file}: ${rawUrl}`);
    localTargets.push(rel);
  }
  sourcesByFile.set(toPosix(file), fileSources);
  return localTargets;
}

function follow(file) {
  const norm = toPosix(file);
  if (seen.has(norm)) return;
  seen.add(norm);
  const localTargets = checkAllLinksInFile(norm);
  if (norm !== 'SKILL.md' && norm !== 'references/design.md') {
    assert((sourcesByFile.get(norm)?.size ?? 0) >= 2, `Expected >=2 distinct HTTPS links in ${norm}`);
  }
  for (const next of localTargets) follow(next);
}

follow('SKILL.md');
checkAllLinksInFile('references/design.md');

for (const file of runtimeReferences) {
  const rel = `references/${file}`;
  assert(seen.has(rel), `Unreachable from SKILL.md: ${rel}`);
}

const requiredHandbooks = [
  'references/methods.md',
  'references/agent-evaluation.md',
  'references/learning.md',
  'references/service-waiting.md',
];
for (const handbook of requiredHandbooks) {
  assert(seen.has(handbook), `Missing or unreachable required handbook: ${handbook}`);
}

const nonSoftwareHandbooks = ['references/learning.md', 'references/service-waiting.md'];

const ac5Fields = ['责任人', '必要输入', '第一步', '后续分支', '交付物', '核对办法', '停止条件'];
const ac7Tags = ['[计划]', '[模拟]', '[实测]'];

const skillBody = read('SKILL.md');
assert(
  skillBody.includes('改写或润色给定文字') && skillBody.includes('不输出方法论分层'),
  'SKILL.md missing plain text-rewriting literal exit guard',
);
for (const field of ac5Fields) {
  assert(skillBody.includes(field), `SKILL.md missing AC-5 operational field: ${field}`);
}
for (const tag of ac7Tags) {
  assert(skillBody.includes(tag), `SKILL.md missing AC-7 status tag: ${tag}`);
}

for (const handbook of nonSoftwareHandbooks) {
  const text = read(handbook);
  for (const field of ac5Fields) {
    assert(text.includes(`**${field}**`), `${handbook} missing explicit AC-5 field: ${field}`);
  }
  for (const tag of ac7Tags) {
    assert(text.includes(tag), `${handbook} missing AC-7 status tag: ${tag}`);
  }
  for (const marker of ['同源去重', '竞争解释', '区分观察', '反例', '情况 A', '情况 B', '旧结论失效原因']) {
    assert(text.includes(marker), `${handbook} missing required #292 structure: ${marker}`);
  }
  assert((sourcesByFile.get(handbook)?.size ?? 0) >= 5, `${handbook} expected >=5 distinct HTTPS links`);
}

const expectedCriteria = ['AC-1', 'AC-2', 'AC-3', 'AC-4', 'AC-5', 'AC-6', 'AC-7'];
const design = read('references/design.md');
const criteria = new Set(Array.from(design.matchAll(/^\|\s*(AC-\d+)\s*\|/gm), m => m[1]));
assert.deepEqual([...criteria].sort(), expectedCriteria, 'design.md must define AC-1 through AC-7');

const metadata = JSON.parse(read('output-evals.json'));
assert.equal(metadata.skill, 'meta-skill');
assert.equal(metadata.comparison_protocol?.material_policy, 'fixed-self-contained');
assert.equal(metadata.comparison_protocol?.network_allowed, false);
for (const field of ['正确决策', '遗漏', '误触发', '未完成', '验证依据']) {
  assert(
    metadata.comparison_protocol?.record_fields?.includes(field),
    `output-evals.json missing comparison_protocol record field: ${field}`,
  );
}

const requiredScenarios = new Map([
  ['eval-library', 'non-software-1'],
  ['eval-training', 'non-software-2'],
  ['eval-coldchain', 'unseen-domain'],
  ['eval-rewrite-counterexample', 'rewrite-counterexample'],
]);
assert.equal(metadata.evals.length, requiredScenarios.size, 'Expected 4 frozen evaluation scenarios');
assert.deepEqual(new Set(metadata.evals.map(e => e.name)), new Set(requiredScenarios.keys()));
assert.equal(new Set(metadata.evals.map(e => e.prompt.trim())).size, requiredScenarios.size);

const coveredCriteria = new Set();
for (const item of metadata.evals) {
  assert(requiredScenarios.has(item.name), `Unexpected or missing scenario name: ${item.name}`);
  assert.equal(item.category, requiredScenarios.get(item.name), `Category mismatch for ${item.name}`);
  assert(item.prompt.trim().length > 50 && item.assertions.length >= 2, `Incomplete scenario: ${item.name}`);
  if (item.category === 'rewrite-counterexample') {
    assert(
      item.prompt.includes('压缩改写') && item.assertions.some(a => a.name.includes('零误触发')),
      'Counterexample scenario must test plain text rewriting without methodology false trigger',
    );
  } else {
    assert(
      item.prompt.includes('不联网') && item.prompt.includes('不写代码'),
      `Scenario ${item.name} must lock fixed offline non-code material`,
    );
  }
  const usedNames = new Set();
  const expected = item.category === 'rewrite-counterexample' ? ['AC-1', 'AC-6'] : expectedCriteria;
  assert.deepEqual(item.assertions.map(a => a.ac).sort(), expected, `Incomplete or duplicate criteria in ${item.name}`);
  for (const a of item.assertions) {
    assert.equal(a.type, 'manual');
    assert(criteria.has(a.ac), `Unmapped criterion in ${item.name}: ${a.ac}`);
    assert(a.name.trim() && !usedNames.has(a.name), `Empty or duplicate assertion in ${item.name}`);
    usedNames.add(a.name);
    coveredCriteria.add(a.ac);
  }
}
assert.deepEqual(
  [...coveredCriteria].sort(),
  expectedCriteria,
  'output-evals.json assertions must cover all AC-1 through AC-7',
);

console.log(
  JSON.stringify({
    ok: true,
    scope: 'offline package integrity',
    references: runtimeReferences.length,
    nonSoftwareHandbooks: nonSoftwareHandbooks.length,
    sourceLinks: sources.size,
    scenarioCount: metadata.evals.length,
    categories: metadata.evals.map(e => e.category),
    coveredCriteria: [...coveredCriteria].sort(),
    assertionCount: metadata.evals.reduce((n, e) => n + e.assertions.length, 0),
  }),
);
