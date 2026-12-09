import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { convert } from './adapters.mjs';
import { runtimeInputs } from './runtime.mjs';
import { discoverSkills } from '../skill-links.mjs';

const statePath = 'config/upstream-skills.lock.json';
const runtime = '.upstream-sync';
export const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const json = value => JSON.stringify(value, null, 2) + '\n';
const readJSON = p => JSON.parse(fs.readFileSync(p, 'utf8'));
// Strip repo-binding Git variables (such as GIT_DIR set by hooks) so `git -C <root>` always targets `root`.
export const gitEnv = {
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => ![
    'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_COMMON_DIR', 'GIT_DIR', 'GIT_GRAFT_FILE',
    'GIT_IMPLICIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_NO_REPLACE_OBJECTS',
    'GIT_OBJECT_DIRECTORY', 'GIT_PREFIX', 'GIT_REPLACE_REF_BASE', 'GIT_SHALLOW_FILE', 'GIT_WORK_TREE'
  ].includes(k))),
  GIT_TERMINAL_PROMPT: '0'
};
const git = (root, args, options = {}) => execFileSync('git', ['-C', root, ...args], { env: gitEnv, windowsHide: true, maxBuffer: 128 * 1024 * 1024, ...options });
const toolHash = () => hash(Buffer.concat([...['sync.mjs', 'adapters.mjs', '../skill-links.mjs'].map(p => new URL(p, import.meta.url)), ...runtimeInputs].map(p => fs.readFileSync(p))));
const fold = p => p.normalize('NFC').toLowerCase();

/** Refuse traversal and Windows special names in a POSIX-style relative path. */
export function assertSafeRelative(relative, label = 'relative path') {
  if (typeof relative !== 'string' || !relative || relative.includes('\\') || relative.includes(':') || relative.includes('\0') || relative.startsWith('/') || relative.split('/').some(p => !p || p === '.' || p === '..' || /[. ]$/.test(p) || /[<>"|?*\x00-\x1f]/.test(p) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p))) throw new Error(`Unsafe ${label}: ${relative}`);
}

/** Refuse traversal, Windows special paths, junctions, and symlinks at any depth. */
export function safePath(root, relative) {
  assertSafeRelative(relative);
  const base = path.resolve(root);
  if (fs.existsSync(base) && fs.lstatSync(base).isSymbolicLink()) throw new Error(`Linked workspace: ${base}`);
  const destination = path.resolve(base, ...relative.split('/'));
  if (!destination.startsWith(base + path.sep)) throw new Error(`Path escapes workspace: ${relative}`);
  let current = base;
  for (const part of relative.split('/')) {
    current = path.join(current, part);
    if (fs.existsSync(current) || (() => { try { fs.lstatSync(current); return true; } catch { return false; } })()) {
      if (fs.lstatSync(current).isSymbolicLink()) throw new Error(`Linked path is not managed: ${current}`);
    }
  }
  return destination;
}

function currentFile(root, relative) {
  const absolute = safePath(root, relative);
  if (!fs.existsSync(absolute)) return null;
  if (!fs.statSync(absolute).isFile()) throw new Error(`Not a regular file: ${relative}`);
  return fs.readFileSync(absolute);
}
function atomicWrite(root, relative, bytes) {
  const destination = safePath(root, relative);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const temp = `${destination}.sync-${crypto.randomUUID()}`;
  try {
    fs.writeFileSync(temp, bytes, { flag: 'wx' });
    fs.renameSync(temp, destination);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}
const fileHash = (root, relative) => { const b = currentFile(root, relative); return b === null ? null : hash(b); };
const loadState = root => {
  const content = currentFile(root, statePath);
  return content ? JSON.parse(content) : { schemaVersion: 1, sources: {} };
};
const inOutput = (p, source) => [source.archive, source.target].some(root => root && p.startsWith(root + '/'));
// Every source writes only below these roots (validateSource), so a moved target's old paths stay bounded.
const inGlobalRoots = p => p.startsWith('skills/') || p.startsWith('third-party/upstream/');

export function readSnapshot(sourceRoot, source, ref) {
  const origin = git(sourceRoot, ['remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
  if (origin !== source.url) throw new Error(`Source origin differs from configured URL: ${origin}`);
  if (typeof ref !== 'string' || !ref || ref.startsWith('-') || /[\x00-\x20]/.test(ref)) throw new Error('Invalid Git ref');
  const commit = git(sourceRoot, ['rev-parse', '--verify', `${ref}^{commit}`], { encoding: 'utf8' }).trim();
  const subdir = source.subdir === '.' ? '' : source.subdir + '/';
  const args = ['--literal-pathspecs', 'ls-tree', '-rz', '--full-tree', commit];
  const scopes = source.paths?.map(p => subdir + p) ?? (subdir ? [source.subdir] : []);
  if (scopes.length) args.push('--', ...scopes);
  const entries = git(sourceRoot, args).toString('utf8').split('\0').filter(Boolean).map(line => {
    const tab = line.indexOf('\t');
    const [mode, type, oid] = line.slice(0, tab).split(' ');
    const p = line.slice(tab + 1);
    if (type !== 'blob' || !['100644', '100755', '120000'].includes(mode)) throw new Error(`Unsupported upstream entry: ${p} (${mode})`);
    if (!p.startsWith(subdir)) throw new Error(`Upstream path outside subtree: ${p}`);
    return { path: p.slice(subdir.length), oid, mode };
  });
  if (!entries.length) throw new Error('Empty upstream snapshot');
  // In a blobless cache (--filter=blob:none), cat-file --batch fetches missing blobs one HTTP round-trip per file.
  // Prefetching once via `git archive` pulls all scoped blobs in a single packfile and caches them locally.
  const input = entries.map(e => e.oid + '\n').join('');
  const check = execFileSync('git', ['--no-lazy-fetch', '-C', sourceRoot, 'cat-file', '--batch-check'], { env: gitEnv, input, encoding: 'utf8', windowsHide: true, maxBuffer: 128 * 1024 * 1024 });
  if (check.includes(' missing')) {
    const prefetch = ['--literal-pathspecs', 'archive', '--format=tar', commit];
    if (scopes.length) prefetch.push('--', ...scopes);
    git(sourceRoot, prefetch, { stdio: 'ignore' });
  }
  const batch = git(sourceRoot, ['cat-file', '--batch'], { input });
  const files = new Map();
  let offset = 0;
  for (const entry of entries) {
    const end = batch.indexOf(10, offset);
    const [oid, type, size] = batch.subarray(offset, end).toString().split(' ');
    if (oid !== entry.oid || type !== 'blob' || !/^\d+$/.test(size)) throw new Error('Invalid Git batch response');
    offset = end + 1;
    files.set(entry.path, batch.subarray(offset, offset + Number(size)));
    offset += Number(size) + 1;
  }
  const materializedLinks = [];
  const links = new Map(entries.filter(e => e.mode === '120000').map(e => [e.path, files.get(e.path).toString('utf8')]));
  const resolveLink = (p, seen = new Set()) => {
    if (!links.has(p)) {
      if (!files.has(p)) throw new Error(`Broken upstream link: ${p}`);
      return files.get(p);
    }
    if (seen.has(p)) throw new Error(`Cyclic upstream link: ${p}`);
    seen.add(p);
    const target = links.get(p);
    if (target.startsWith('/') || target.includes('\\') || target.includes(':')) throw new Error(`Unsafe upstream link: ${p}`);
    const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(p), target));
    if (resolved === '..' || resolved.startsWith('../')) throw new Error(`Upstream link escapes subtree: ${p}`);
    return resolveLink(resolved, seen);
  };
  for (const [p, target] of links) {
    const bytes = resolveLink(p);
    files.set(p, bytes);
    materializedLinks.push({ path: p, target });
  }
  const bare = git(sourceRoot, ['rev-parse', '--is-bare-repository'], { encoding: 'utf8' }).trim() === 'true';
  const tag = git(sourceRoot, ['tag', '--points-at', commit, '--sort=-v:refname'], { encoding: 'utf8' }).split('\n')[0].trim() || null;
  const committedAt = git(sourceRoot, ['show', '-s', '--format=%cI', commit], { encoding: 'utf8' }).trim();
  return { commit, tag, committedAt, files, materializedLinks, dirty: !bare && git(sourceRoot, ['status', '--porcelain'], { encoding: 'utf8' }).trim() !== '' };
}

/** Keep the locked tag while the commit is unchanged: later tag moves in a clone must not alter managed output. */
const pinTag = (snapshot, previous) => {
  if (previous?.commit === snapshot.commit && Object.hasOwn(previous, 'tag')) snapshot.tag = previous.tag;
  return snapshot;
};

/** Converter output plus the generated version record, shared by plan and apply. */
function convertSnapshot(sourceId, source, snapshot) {
  // Excludes drop upstream junk from archive and publication alike.
  const files = new Map(snapshot.files);
  for (const p of source.exclude ?? []) {
    if (snapshot.materializedLinks.some(link => link.path === p)) throw new Error(`Exclude entry is an upstream link: ${p}`);
    if (!files.delete(p)) throw new Error(`Exclude drift: ${p} is not in the upstream snapshot; remove it from exclude`);
  }
  const converted = convert(source, files);
  const scope = [source.subdir, ...(source.paths ?? [])].join(' + ');
  const record = [
    `# ${sourceId} 上游版本`, '',
    `- 版本：${snapshot.tag ?? `commit ${snapshot.commit}`}`,
    `- commit：${snapshot.commit}`,
    `- commit 日期：${snapshot.committedAt}`,
    `- 仓库：${source.url.replace(/\.git$/, '')}`,
    `- 同步范围：${scope}`,
    ...(source.exclude ? [`- 排除：${source.exclude.join('、')}`] : []), '',
    '由 `scripts/sync-upstream-skills.mjs` 生成；有 tag 记 tag，否则记 commit。不要手改；规则与操作见 `docs/agents/skill-upstream-sync.md`。', ''
  ].join('\n');
  const recordPath = `${source.target}/UPSTREAM.md`;
  if (converted.outputs.has(recordPath)) throw new Error(`Generated version record collides with an output: ${recordPath}`);
  converted.outputs.set(recordPath, Buffer.from(record));
  return converted;
}

/** Optional policy lists must be non-empty when present, with every entry a safe relative path. */
function optionalPathList(source, key, hint) {
  const list = source[key];
  if (list === undefined) return [];
  if (!Array.isArray(list) || !list.length) throw new Error(`${key} must be a non-empty list${hint}`);
  for (const p of list) assertSafeRelative(p, `${key} entry`);
  if (new Set(list).size !== list.length) throw new Error(`${key} has duplicate entries`);
  return list;
}

function validateSource(source, workspace) {
  if (source.skillsRoot === '.') {
    for (const key of ['include', 'skillDepth', 'installNames']) if (source[key] !== undefined) throw new Error(`A root skill source cannot set ${key}`);
  } else if (source.skillsRoot !== undefined) assertSafeRelative(source.skillsRoot, 'skillsRoot');
  const depth = source.skillDepth ?? 1;
  if (!Number.isInteger(depth) || depth < 1) throw new Error('skillDepth must be a positive integer');
  const paths = optionalPathList(source, 'paths', '');
  for (const p of optionalPathList(source, 'exclude', ' of upstream file paths relative to subdir')) {
    if (paths.length && !paths.some(scope => p === scope || p.startsWith(scope + '/'))) throw new Error(`exclude entry ${p} is outside paths`);
  }
  for (const id of optionalPathList(source, 'include', '; omit it to publish every skill')) {
    if (id.split('/').length !== depth) throw new Error(`include entry ${id} must have ${depth} path segment(s)`);
  }
  if (typeof source.target !== 'string') throw new Error('Missing source target');
  safePath(workspace, source.target);
  if (source.archive !== false) {
    if (typeof source.archive !== 'string') throw new Error('Source archive must be a path or false');
    safePath(workspace, source.archive);
    if (!source.archive.startsWith('third-party/upstream/')) throw new Error('Archive root must be third-party/upstream/');
  }
  if (!source.target.startsWith('skills/')) throw new Error('Target root must be skills/');
  if (!/^https:\/\/[^\s]+\.git$/.test(source.url)) throw new Error('Expected an HTTPS Git source URL');
  if (source.subdir !== '.') assertSafeRelative(source.subdir, 'source subtree');
  if (source.tagPattern !== undefined && (typeof source.tagPattern !== 'string' || !/^[A-Za-z0-9._@/*-]+$/.test(source.tagPattern))) throw new Error('Invalid tagPattern');
  for (const [key, value] of Object.entries(source.installNames ?? {})) if (![key, value].every(n => /^[a-z0-9][a-z0-9-]*$/.test(n))) throw new Error('Unsafe install identity');
}
function sourceFor(config, id, workspace) {
  if (config.schemaVersion !== 1 || !Object.hasOwn(config.sources, id)) throw new Error(`Unknown source: ${id}`);
  const source = config.sources[id];
  validateSource(source, workspace);
  return source;
}
function outputRecord(outputs) {
  return Object.fromEntries([...outputs].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([p, bytes]) => [p, hash(bytes)]));
}

export function makePlan({ workspace, config, sourceId, sourceRoot, ref }) {
  const source = sourceFor(config, sourceId, workspace);
  const state = loadState(workspace);
  const previous = state.sources[sourceId];
  const snapshot = pinTag(readSnapshot(sourceRoot, source, ref ?? previous?.commit ?? source.ref), previous);
  const converted = convertSnapshot(sourceId, source, snapshot);
  const outputs = outputRecord(converted.outputs);
  const previousFiles = previous?.files ?? {};
  const paths = [...new Set([...Object.keys(previousFiles), ...Object.keys(outputs)])].sort();
  const blockers = [];
  for (const name of converted.report.externalCommands) {
    if (!Object.hasOwn(source.reviewedSlashTokens ?? {}, name)) blockers.push({ path: source.target, reason: `unreviewed slash reference: /${name}; classify it in the source policy before applying` });
  }
  const changes = [];
  const before = {};
  const casePaths = new Map();
  for (const p of paths) {
    // Paths this source managed before stay deletable after its archive/target moves.
    if (!inOutput(p, source) && !(Object.hasOwn(previousFiles, p) && inGlobalRoots(p))) throw new Error(`Output is not in this source's declared roots: ${p}`);
    const caseKey = fold(p);
    if (casePaths.has(caseKey) && casePaths.get(caseKey) !== p) throw new Error(`Case-insensitive output collision: ${p}`);
    casePaths.set(caseKey, p);
    for (const [otherId, other] of Object.entries(state.sources)) {
      if (otherId !== sourceId && Object.keys(other.files).some(q => fold(q) === caseKey)) throw new Error(`Output owned by ${otherId}: ${p}`);
    }
    const bytes = currentFile(workspace, p);
    const oldHash = bytes === null ? null : hash(bytes);
    before[p] = oldHash;
    const desiredHash = outputs[p] ?? null;
    if (previousFiles[p] && oldHash !== previousFiles[p]) blockers.push({ path: p, reason: 'managed file was locally changed or removed' });
    if (!previousFiles[p] && bytes !== null && oldHash !== desiredHash) {
      // First import can adopt a byte-identical or line-ending-only upstream copy.
      // A different text, including an earlier local customization, blocks the import.
      const original = snapshot.files.get(converted.origins.get(p));
      const normalize = b => b.toString('utf8').replace(/\r\n/g, '\n');
      const lineEndingOnly = original && !bytes.includes(0) && !original.includes(0) && normalize(bytes) === normalize(original);
      if (!lineEndingOnly) blockers.push({ path: p, reason: 'unmanaged destination differs; capture its local changes before adopting' });
    }
    if (oldHash !== desiredHash) changes.push({ path: p, action: desiredHash === null ? 'delete' : oldHash === null ? 'add' : 'update' });
  }
  const selectedNames = new Set();
  for (const item of converted.report.selected) {
    if (selectedNames.has(fold(item.name))) blockers.push({ path: item.directory, reason: `duplicate install identity ${item.name}` });
    selectedNames.add(fold(item.name));
  }
  for (const existing of discoverSkills(path.join(workspace, 'skills'))) {
    const relative = path.relative(workspace, existing.dir).split(path.sep).join('/');
    const removedByThisPlan = Object.hasOwn(previousFiles, `${relative}/SKILL.md`) && !Object.hasOwn(outputs, `${relative}/SKILL.md`);
    if (!relative.startsWith(source.target + '/') && !removedByThisPlan && selectedNames.has(fold(existing.name))) blockers.push({ path: relative, reason: `install name clash: ${existing.name}` });
  }
  for (const edge of converted.report.references) if (!converted.outputs.has(edge.to)) blockers.push({ path: edge.from, reason: `unresolved static reference: ${edge.to}` });
  const plan = {
    schemaVersion: 1, sourceId, sourceRoot: path.resolve(sourceRoot), commit: snapshot.commit,
    configHash: hash(json(config)), toolHash: toolHash(), stateHash: fileHash(workspace, statePath),
    before, outputs, changes, blockers,
    report: { ...converted.report, materializedLinks: snapshot.materializedLinks, sourceDirty: snapshot.dirty, originalFileCount: snapshot.files.size },
  };
  return plan;
}

function acquire(workspace, callback) {
  const lock = safePath(workspace, `${runtime}/apply.lock`);
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  let fd;
  try { fd = fs.openSync(lock, 'wx'); }
  catch (error) { if (error.code === 'EEXIST') throw new Error('Another apply/recovery is active, or a crashed process left a lock; inspect its PID before removing it'); throw error; }
  try {
    fs.writeFileSync(fd, json({ pid: process.pid, started: new Date().toISOString() }));
    return callback();
  } finally { fs.closeSync(fd); fs.unlinkSync(lock); }
}

function restore(workspace, config, journal) {
  if (journal.schemaVersion !== 1 || !Array.isArray(journal.entries)) throw new Error('Invalid recovery journal');
  const source = sourceFor(config, journal.sourceId, workspace);
  // Validate the entire journal before touching any entry.
  for (const entry of journal.entries) {
    if (entry.path !== statePath && !inGlobalRoots(entry.path)) throw new Error(`Recovery path is outside declared roots: ${entry.path}`);
    safePath(workspace, entry.path);
  }
  for (const entry of [...journal.entries].reverse()) {
    const current = fileHash(workspace, entry.path);
    const originalHash = entry.before === null ? null : hash(Buffer.from(entry.before, 'base64'));
    if (current !== originalHash && current !== entry.afterHash) throw new Error(`Recovery would overwrite a later modification: ${entry.path}`);
    if (entry.before === null) {
      const p = safePath(workspace, entry.path);
      if (fs.existsSync(p)) fs.unlinkSync(p);
    } else atomicWrite(workspace, entry.path, Buffer.from(entry.before, 'base64'));
  }
}

export function recover({ workspace, config }) {
  return acquire(workspace, () => {
    const p = safePath(workspace, `${runtime}/transaction.json`);
    if (!fs.existsSync(p)) return { recovered: false };
    restore(workspace, config, readJSON(p));
    fs.unlinkSync(p);
    return { recovered: true };
  });
}

export function applyPlan({ workspace, config, plan }) {
  return acquire(workspace, () => {
    const journalPath = safePath(workspace, `${runtime}/transaction.json`);
    if (fs.existsSync(journalPath)) throw new Error('Interrupted transaction exists; run recover first');
    if (plan.schemaVersion !== 1 || plan.configHash !== hash(json(config)) || plan.toolHash !== toolHash()) throw new Error('Stale plan: configuration or converter changed');
    const source = sourceFor(config, plan.sourceId, workspace);
    // Never trust an edited plan's paths, desired hashes, blockers or operation list.
    const rebuilt = makePlan({ workspace, config, sourceId: plan.sourceId, sourceRoot: plan.sourceRoot, ref: plan.commit });
    if (json(rebuilt) !== json(plan)) throw new Error('Stale or modified plan: source, destination, report or state changed; run plan again');
    if (plan.blockers.length) throw new Error(`Blocked plan: ${plan.blockers.length} conflict(s)`);
    const snapshot = pinTag(readSnapshot(plan.sourceRoot, source, plan.commit), loadState(workspace).sources[plan.sourceId]);
    const converted = convertSnapshot(plan.sourceId, source, snapshot);
    const state = loadState(workspace);
    const nextSource = { commit: plan.commit, tag: snapshot.tag, source: source.url, subdir: source.subdir, materializedLinks: snapshot.materializedLinks, adapterVersion: converted.report.adapterVersion, generatorHash: toolHash(), configHash: hash(json(source)), files: plan.outputs };
    const nextState = { ...state, sources: { ...state.sources, [plan.sourceId]: nextSource } };
    const lockBytes = Buffer.from(json(nextState));
    const mutations = plan.changes.map(change => ({ path: change.path, data: converted.outputs.get(change.path) ?? null }));
    if (fileHash(workspace, statePath) !== hash(lockBytes)) mutations.push({ path: statePath, data: lockBytes });
    if (!mutations.length) return { changed: 0, commit: plan.commit };
    const entries = mutations.map(m => {
      const bytes = currentFile(workspace, m.path);
      const expected = m.path === statePath ? plan.stateHash : plan.before[m.path];
      if ((bytes === null ? null : hash(bytes)) !== expected) throw new Error(`Destination changed during preflight: ${m.path}`);
      return { path: m.path, before: bytes?.toString('base64') ?? null, afterHash: m.data === null ? null : hash(m.data) };
    });
    const journal = { schemaVersion: 1, sourceId: plan.sourceId, entries };
    atomicWrite(workspace, `${runtime}/transaction.json`, Buffer.from(json(journal)));
    try {
      for (const [index, m] of mutations.entries()) {
        const expected = entries[index].before === null ? null : hash(Buffer.from(entries[index].before, 'base64'));
        if (fileHash(workspace, m.path) !== expected) throw new Error(`Destination changed while applying: ${m.path}`);
        if (m.data === null) fs.unlinkSync(safePath(workspace, m.path));
        else atomicWrite(workspace, m.path, m.data);
      }
      for (const [p, expected] of Object.entries(plan.outputs)) if (fileHash(workspace, p) !== expected) throw new Error(`Write verification failed: ${p}`);
      fs.unlinkSync(journalPath);
      return { changed: plan.changes.length, commit: plan.commit };
    } catch (error) {
      try { restore(workspace, config, journal); fs.unlinkSync(journalPath); }
      catch (rollback) { throw new Error(`${error.message}; rollback incomplete: ${rollback.message}; run recover`); }
      throw error;
    }
  });
}

/** Tracked paths under roots, or null outside a Git work tree (isolated fixtures, exported copies). */
function gitIndex(workspace, roots) {
  // An empty prefix means the workspace is the work tree root; asking Git avoids comparing path spellings.
  try {
    if (git(workspace, ['rev-parse', '--show-prefix'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() !== '') return null;
  } catch { return null; }
  return new Set(git(workspace, ['ls-files', '-z', '--', ...roots], { encoding: 'utf8' }).split('\0').filter(Boolean));
}

/** The fetch command's mirror for a source; rebuild reads it by default. */
export const cachePath = (workspace, sourceId) => safePath(workspace, `.upstream-sync/cache/${sourceId}.git`);

function lockedEntry(workspace, sourceId) {
  const locked = loadState(workspace).sources[sourceId];
  if (!locked) throw new Error(`No applied baseline for ${sourceId}`);
  return locked;
}

/** Replays the locked commit. Applies when only the lock changes; output changes wait for applyChanges after review. */
export function rebuildSource({ workspace, config, sourceId, sourceRoot, applyChanges = false }) {
  const locked = lockedEntry(workspace, sourceId);
  const plan = makePlan({ workspace, config, sourceId, sourceRoot, ref: locked.commit });
  if (plan.blockers.length || (plan.changes.length && !applyChanges)) return { sourceId, applied: false, plan };
  applyPlan({ workspace, config, plan });
  return { sourceId, applied: true, plan };
}

export function checkSource({ workspace, config, sourceId, sourceRoot }) {
  const source = sourceFor(config, sourceId, workspace);
  const locked = lockedEntry(workspace, sourceId);
  const failures = [];
  if (locked.generatorHash !== toolHash()) failures.push('Converter changed; run `rebuild --source all`');
  if (locked.configHash !== hash(json(source))) failures.push('Source policy changed; regenerate and apply');
  for (const [p, expected] of Object.entries(locked.files)) {
    if (!inOutput(p, source)) {
      if (!inGlobalRoots(p) || locked.configHash === hash(json(source))) throw new Error(`Invalid managed path: ${p}`);
      continue; // Target moved; already reported as a policy change.
    }
    if (fileHash(workspace, p) !== expected) failures.push(`Modified/missing: ${p}`);
  }
  const indexed = gitIndex(workspace, [source.archive, source.target].filter(Boolean));
  if (indexed) for (const p of Object.keys(locked.files)) {
    if (inOutput(p, source) && !indexed.has(p)) failures.push(`Managed file not in the git index (ignored by .gitignore? use git add -f): ${p}`);
  }
  if (sourceRoot) {
    const rebuilt = makePlan({ workspace, config, sourceId, sourceRoot, ref: locked.commit });
    if (json(rebuilt.outputs) !== json(locked.files)) failures.push('Locked commit does not reproduce the managed output');
    failures.push(...rebuilt.blockers.map(b => `${b.path}: ${b.reason}`));
  }
  return { sourceId, commit: locked.commit, files: Object.keys(locked.files).length, rebuilt: Boolean(sourceRoot), indexChecked: indexed !== null, failures };
}

const escapeGlob = s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '[^/]*');
const semverParts = tag => {
  const m = tag.match(/(?:^|[@/])v?(\d+)\.(\d+)\.(\d+)$/);
  return m ? m.slice(1).map(Number) : null;
};
function selectLatestTag(tags, source, lockedTag) {
  const prefix = lockedTag?.match(/^(.+[@/])v?\d+\.\d+\.\d+$/)?.[1] ?? '';
  const pattern = source.tagPattern
    ? new RegExp(`^${escapeGlob(source.tagPattern)}$`)
    : new RegExp(`^${escapeGlob(prefix)}v?\\d+\\.\\d+\\.\\d+$`);
  const candidates = [];
  for (const [name, sha] of tags) {
    const parts = pattern.test(name) ? semverParts(name) : null;
    if (parts) candidates.push({ name, sha, parts });
  }
  candidates.sort((a, b) => (b.parts[0] - a.parts[0]) || (b.parts[1] - a.parts[1]) || (b.parts[2] - a.parts[2]));
  return candidates[0] ? [candidates[0].name, candidates[0].sha] : [null, null];
}

/** Compare locked commit/tag against a remote Git URL (or local repo path in tests) without cloning blobs. */
export function statusSource({ workspace, config, sourceId, remoteUrl }) {
  const source = sourceFor(config, sourceId, workspace);
  const locked = loadState(workspace).sources[sourceId] ?? null;
  const target = remoteUrl ?? source.url;
  const raw = execFileSync('git', ['ls-remote', target], { env: gitEnv, encoding: 'utf8', windowsHide: true });
  let remoteHead = null;
  const tags = new Map();
  for (const line of raw.split('\n').filter(Boolean)) {
    const [sha, ref] = line.split('\t');
    if (ref === 'HEAD') remoteHead = sha;
    else if (ref?.startsWith('refs/tags/')) {
      const peeled = ref.endsWith('^{}');
      const name = ref.slice('refs/tags/'.length, peeled ? -3 : undefined);
      if (peeled || !tags.has(name)) tags.set(name, sha);
    }
  }
  const [latestTag, latestTagCommit] = selectLatestTag(tags, source, locked?.tag ?? null);
  const upstreamCommit = locked?.tag ? (latestTagCommit ?? remoteHead) : remoteHead;
  return {
    sourceId,
    lockedCommit: locked?.commit ?? null,
    lockedTag: locked?.tag ?? null,
    remoteHead,
    latestTag,
    latestTagCommit,
    upToDate: Boolean(locked && upstreamCommit && locked.commit === upstreamCommit)
  };
}

export const defaultWorkspace = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
