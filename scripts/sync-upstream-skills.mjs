#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makePlan, applyPlan, checkSource, rebuildSource, statusSource, recover, defaultWorkspace, cachePath, gitEnv } from './upstream/sync.mjs';

const [command, ...args] = process.argv.slice(2);
const help = `Usage:
  node scripts/sync-upstream-skills.mjs plan --source <id> --source-root <git-repo> [--ref <commit>] --out <plan.json>
  node scripts/sync-upstream-skills.mjs apply --plan <plan.json>
  node scripts/sync-upstream-skills.mjs check --source <id>|all [--source-root <git-repo>]
  node scripts/sync-upstream-skills.mjs rebuild --source <id>|all [--source-root <git-repo>] [--apply]
  node scripts/sync-upstream-skills.mjs fetch --source <id>|all
  node scripts/sync-upstream-skills.mjs status --source <id>|all
  node scripts/sync-upstream-skills.mjs recover

--workspace <dir> and --config <file> support isolated fixtures.
fetch creates/fetches a blobless bare Git cache (heads + tags only); it never pulls or resets your reference clones.
plan reads committed Git objects and reports dirty source worktrees without importing their edits.
check without --source-root checks local integrity; with a source it also rebuilds the locked commit.
rebuild replays each locked commit after a converter or policy change (default source: the fetch cache).
  Lock-only refreshes apply at once; output changes are listed and applied only on a rerun with --apply.
status queries upstream refs via git ls-remote without cloning and reports whether each locked commit is up to date.`;
try {
  if (!command || ['--help', '-h', 'help'].includes(command)) { console.log(help); process.exit(0); }
  const options = {};
  const allowed = new Set(['source', 'source-root', 'ref', 'out', 'plan', 'workspace', 'config']);
  const flags = new Set(command === 'rebuild' ? ['apply'] : []);
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i]?.replace(/^--/, '');
    if (args[i]?.startsWith('--') && flags.has(key) && !Object.hasOwn(options, key)) { options[key] = true; i -= 1; continue; }
    if (!args[i]?.startsWith('--') || !allowed.has(key) || !args[i + 1] || args[i + 1].startsWith('--') || Object.hasOwn(options, key)) throw new Error(`Invalid argument: ${args[i]}`);
    options[key] = args[i + 1];
  }
  const workspace = path.resolve(options.workspace ?? defaultWorkspace);
  const config = JSON.parse(fs.readFileSync(path.resolve(options.config ?? path.join(workspace, 'config/upstream-skills.json')), 'utf8'));
  const ids = options.source === 'all' ? Object.keys(config.sources) : [options.source];
  if (options.source === 'all' && options['source-root']) throw new Error('Use one --source with --source-root');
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
    if (!options.source) throw new Error('check requires --source');
    result = ids.map(sourceId => checkSource({ workspace, config, sourceId, sourceRoot: options['source-root'] }));
    if (result.some(r => r.failures.length)) process.exitCode = 1;
  } else if (command === 'rebuild') {
    if (!options.source) throw new Error('rebuild requires --source');
    // Plan and apply one source at a time: every plan is bound to the lock, so batching plans goes stale.
    // A failing source is reported without hiding the sources already applied before it.
    result = ids.map(sourceId => {
      try {
        const sourceRoot = options['source-root'] ?? cachePath(workspace, sourceId);
        if (!fs.existsSync(sourceRoot)) throw new Error(`No source for ${sourceId}: run fetch --source ${sourceId} or pass --source-root`);
        const { applied, plan } = rebuildSource({ workspace, config, sourceId, sourceRoot, applyChanges: options.apply === true });
        if (!applied) process.exitCode = 1;
        return { source: sourceId, applied, commit: plan.commit, changes: plan.changes, blockers: plan.blockers };
      } catch (error) {
        process.exitCode = 1;
        return { source: sourceId, applied: false, error: error.message };
      }
    });
  } else if (command === 'recover') result = recover({ workspace, config });
  else if (command === 'status') {
    if (!options.source) throw new Error('status requires --source');
    result = ids.map(sourceId => statusSource({ workspace, config, sourceId }));
  } else if (command === 'fetch') {
    if (!options.source) throw new Error('fetch requires --source');
    const fetchOne = (sourceId) => {
      const source = config.sources[sourceId];
      if (!source || !/^[a-z0-9-]+$/.test(sourceId)) throw new Error(`Unknown source: ${sourceId}`);
      if (!/^https:\/\/[^\s]+\.git$/.test(source.url)) throw new Error('Expected HTTPS source');
      const cache = cachePath(workspace, sourceId);
      if (!fs.existsSync(cache)) {
        fs.mkdirSync(path.dirname(cache), { recursive: true });
        // Blobless bare clone with heads+tags refspecs avoids downloading monorepo blobs and thousands of PR refs.
        execFileSync('git', ['clone', '--bare', '--filter=blob:none', source.url, cache], { env: gitEnv, stdio: 'pipe', windowsHide: true });
        execFileSync('git', ['-C', cache, 'config', 'remote.origin.fetch', '+refs/heads/*:refs/heads/*'], { env: gitEnv, stdio: 'pipe', windowsHide: true });
        execFileSync('git', ['-C', cache, 'config', '--add', 'remote.origin.fetch', '+refs/tags/*:refs/tags/*'], { env: gitEnv, stdio: 'pipe', windowsHide: true });
      } else {
        const url = execFileSync('git', ['-C', cache, 'remote', 'get-url', 'origin'], { env: gitEnv, encoding: 'utf8', windowsHide: true }).trim();
        if (url !== source.url) throw new Error('Cache origin differs from configured URL');
        execFileSync('git', ['-C', cache, 'fetch', '--prune', '--filter=blob:none', 'origin'], { env: gitEnv, stdio: 'pipe', windowsHide: true });
      }
      return { source: sourceId, sourceRoot: cache, ref: source.ref };
    };
    result = options.source === 'all' ? ids.map(fetchOne) : fetchOne(options.source);
  } else throw new Error(`Unknown command: ${command}`);
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(`FAIL: ${error.message}`);
  process.exitCode = 1;
}
