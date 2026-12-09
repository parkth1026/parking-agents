#!/usr/bin/env node
/** Real-history rehearsal. Only temporary outputs and the requested report are written. */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makePlan, applyPlan, checkSource } from './upstream/sync.mjs';
import { installSkills, SETS } from './skill-links.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const opts = {};
for (let i = 2; i < process.argv.length; i += 2) {
  const key = process.argv[i];
  if (!['--pstack-root', '--mattpocock-skills-root', '--out'].includes(key) || !process.argv[i + 1]) throw new Error('Expected --pstack-root <repo> --mattpocock-skills-root <repo> --out <report.json>');
  opts[key.slice(2)] = process.argv[i + 1];
}
if (!opts['pstack-root'] || !opts['mattpocock-skills-root'] || !opts.out) throw new Error('Both reference roots and --out are required');
const config = JSON.parse(fs.readFileSync(path.join(repo, 'config/upstream-skills.json'), 'utf8'));
const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'upstream-rehearsal-'));
const report = { issue: 212, sources: [], defaultInstall: 'NOT_RUN', skillBehavior: 'NOT_RUN', hostAgentsAndBenny: 'NOT_RUN' };
try {
  for (const id of ['pstack', 'mattpocock-skills']) {
    const source = config.sources[id];
    const sourceRoot = opts[`${id}-root`];
    const git = args => execFileSync('git', ['-C', sourceRoot, ...args], { encoding: 'utf8', windowsHide: true }).trim();
    const changedPath = source.subdir === '.' ? 'skills' : source.subdir;
    const latestChange = git(['log', '-1', '--format=%H', source.ref, '--', changedPath]);
    const from = git(['rev-parse', `${latestChange}^`]);
    const first = makePlan({ workspace, config, sourceId: id, sourceRoot, ref: from });
    assert.deepEqual(first.blockers, [], `${id} historical baseline blockers`);
    applyPlan({ workspace, config, plan: first });
    const upgraded = makePlan({ workspace, config, sourceId: id, sourceRoot, ref: source.ref });
    assert.deepEqual(upgraded.blockers, [], `${id} upgrade blockers`);
    assert.ok(upgraded.changes.length > 0, `${id} rehearsal must exercise a real difference`);
    applyPlan({ workspace, config, plan: upgraded });
    const again = makePlan({ workspace, config, sourceId: id, sourceRoot });
    assert.deepEqual(again.changes, []); assert.deepEqual(again.blockers, []);
    assert.equal(applyPlan({ workspace, config, plan: again }).changed, 0);
    assert.deepEqual(checkSource({ workspace, config, sourceId: id, sourceRoot }).failures, []);
    for (const edge of upgraded.report.references) assert.ok(fs.existsSync(path.join(workspace, edge.to)), `${edge.from} -> ${edge.to}`);
    report.sources.push({ id, from, to: upgraded.commit, changedFiles: upgraded.changes.length, publishedSkills: upgraded.report.selected.length, archivedFiles: upgraded.report.originalFileCount, materializedLinks: upgraded.report.materializedLinks, staticReferences: upgraded.report.references.length, upgrade: 'PASS', idempotence: 'PASS', rebuild: 'PASS' });
  }
  const target = path.join(workspace, 'default-install');
  const result = installSkills({ sources: [path.join(workspace, 'skills')], target, excludeCategories: SETS.default });
  assert.deepEqual(result.failures, []);
  const names = ['tdd', 'teach', 'unslop', 'pstack-tdd', 'pstack-teach', 'pstack-unslop'];
  // pub/unslop is deliberately outside this two-source rehearsal; Matt retains
  // the first two names and pstack owns the three explicitly isolated aliases.
  for (const name of names.filter(n => n !== 'unslop')) {
    const file = path.join(target, name, 'SKILL.md');
    assert.match(fs.readFileSync(file, 'utf8'), new RegExp(`^name: ${name}$`, 'm'));
  }
  assert.equal(result.created.length, 87);
  report.defaultInstall = { status: 'PASS', installedSkills: result.created.length, realPersonalDirectoriesTouched: false };
  fs.mkdirSync(path.dirname(path.resolve(opts.out)), { recursive: true });
  fs.writeFileSync(opts.out, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
} finally {
  const base = path.resolve(os.tmpdir());
  if (path.dirname(workspace) !== base || !path.basename(workspace).startsWith('upstream-rehearsal-')) throw new Error('Refusing cleanup outside rehearsal directory');
  fs.rmSync(workspace, { recursive: true, force: true });
}
