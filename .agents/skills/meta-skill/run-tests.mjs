import assert from 'node:assert/strict';
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, join, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = realpathSync(dirname(fileURLToPath(import.meta.url)));
const read = file => readFileSync(join(root, file), 'utf8');
const references = readdirSync(join(root, 'references')).filter(s => s.endsWith('.md') && s !== 'design.md');
const seen = new Set();
const sources = new Set();

function follow(file) {
  if (seen.has(file)) return;
  seen.add(file);
  const links = read(file).matchAll(/\[[^\]\n]+\]\(([^)\s]+)\)/g);
  let sourceCount = 0;
  for (const [,url] of links) {
    if (/^https:/.test(url)) {
      sources.add(new URL(url).href);
      sourceCount++;
      continue;
    }
    const location = resolve(root, dirname(file), url.split('#')[0]);
    const path = relative(root, realpathSync(location));
    assert(!isAbsolute(path) && !path.startsWith('..'), 'Reference outside package: ' + url);
    follow(path);
  }
  if (file !== 'SKILL.md') assert(sourceCount > 0, 'Missing method source in ' + file);
}
follow('SKILL.md');
for (const file of references) assert(seen.has(join('references',file)), 'Unreachable: ' + file);
assert(references.length && sources.size);

const metadata = JSON.parse(read('output-evals.json'));
const design = read('references/design.md');
const criteria = new Set(Array.from(design.matchAll(/^\|\s*(AC-\d+)\s*\|/gm), m => m[1]));
assert.equal(metadata.skill,'meta-skill');
assert(new Set(metadata.evals.map(e => e.prompt)).size >= 2);
for (const item of metadata.evals) {
  assert(item.prompt.trim() && item.assertions.length);
  const used = new Set();
  for (const a of item.assertions) {
    assert(criteria.has(a.ac), 'Unmapped criterion: ' + a.ac);
    assert(a.name.trim() && !used.has(a.name), 'Empty or duplicate assertion');
    used.add(a.name);
  }
}
console.log(JSON.stringify({ok:true,scope:'offline package integrity',references:references.length,
  sourceLinks:sources.size,scenarioCount:metadata.evals.length,
  assertionCount:metadata.evals.reduce((n,e)=>n+e.assertions.length,0)}));
