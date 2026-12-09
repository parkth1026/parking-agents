#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makePlan, applyPlan, checkSource, recover, defaultWorkspace, safePath } from './upstream/sync.mjs';

const [command, ...args] = process.argv.slice(2);
const help = `Usage:
  node scripts/sync-upstream-skills.mjs plan --source pstack|matt --source-root <git-repo> [--ref <commit>] --out <plan.json>
  node scripts/sync-upstream-skills.mjs apply --plan <plan.json>
  node scripts/sync-upstream-skills.mjs check --source pstack|matt|all [--source-root <git-repo>]
  node scripts/sync-upstream-skills.mjs fetch --source pstack|matt
  node scripts/sync-upstream-skills.mjs recover

--workspace <dir> and --config <file> support isolated fixtures.
fetch creates/fetches a separate Git cache; it never pulls or resets your reference clones.
plan reads committed Git objects and reports dirty source worktrees without importing their edits.
check without --source-root checks local integrity; with a source it also rebuilds the locked commit.`;
try {
  if (!command || ['--help', '-h', 'help'].includes(command)) { console.log(help); process.exit(0); }
  const options = {};
  const allowed = new Set(['source', 'source-root', 'ref', 'out', 'plan', 'workspace', 'config']);
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i]?.replace(/^--/, '');
    if (!args[i]?.startsWith('--') || !allowed.has(key) || !args[i + 1] || args[i + 1].startsWith('--') || Object.hasOwn(options, key)) throw new Error(`Invalid argument: ${args[i]}`);
    options[key] = args[i + 1];
  }
  const workspace = path.resolve(options.workspace ?? defaultWorkspace);
  const config = JSON.parse(fs.readFileSync(path.resolve(options.config ?? path.join(workspace, 'config/upstream-skills.json')), 'utf8'));
  let result;
  if (command === 'plan') {
    if (!options['source-root'] || !options.out) throw new Error('plan requires --source-root and --out');
    const plan = makePlan({ workspace, config, sourceId: options.source, sourceRoot: options['source-root'], ref: options.ref });
    const output = path.resolve(options.out);
    if (output.startsWith(path.join(workspace, 'skills') + path.sep) || output.startsWith(path.join(workspace, 'third-party') + path.sep) || output.startsWith(path.join(workspace, 'config') + path.sep)) throw new Error('Write plans outside managed source/configuration directories');
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, JSON.stringify(plan, null, 2) + '\n');
    result = { plan: output, source: plan.sourceId, commit: plan.commit, changes: plan.changes.length, blockers: plan.blockers, report: plan.report };
    if (plan.blockers.length) process.exitCode = 1;
  } else if (command === 'apply') {
    if (!options.plan) throw new Error('apply requires --plan');
    result = applyPlan({ workspace, config, plan: JSON.parse(fs.readFileSync(options.plan, 'utf8')) });
  } else if (command === 'check') {
    const ids = options.source === 'all' ? Object.keys(config.sources) : [options.source];
    if (ids.length > 1 && options['source-root']) throw new Error('Use one --source with --source-root');
    result = ids.map(sourceId => checkSource({ workspace, config, sourceId, sourceRoot: options['source-root'] }));
    if (result.some(r => r.failures.length)) process.exitCode = 1;
  } else if (command === 'recover') result = recover({ workspace, config });
  else if (command === 'fetch') {
    const source = config.sources[options.source];
    if (!source || !/^[a-z0-9-]+$/.test(options.source)) throw new Error('Unknown source');
    if (!/^https:\/\/[^\s]+\.git$/.test(source.url)) throw new Error('Expected HTTPS source');
    const cache = safePath(workspace, `.upstream-sync/cache/${options.source}.git`);
    if (!fs.existsSync(cache)) {
      fs.mkdirSync(path.dirname(cache), { recursive: true });
      execFileSync('git', ['clone', '--mirror', source.url, cache], { stdio: 'pipe', windowsHide: true });
    } else {
      const url = execFileSync('git', ['-C', cache, 'remote', 'get-url', 'origin'], { encoding: 'utf8', windowsHide: true }).trim();
      if (url !== source.url) throw new Error('Cache origin differs from configured URL');
      execFileSync('git', ['-C', cache, 'fetch', '--prune', 'origin'], { stdio: 'pipe', windowsHide: true });
    }
    result = { source: options.source, sourceRoot: cache, ref: source.ref };
  } else throw new Error(`Unknown command: ${command}`);
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(`FAIL: ${error.message}`);
  process.exitCode = 1;
}
