import path from 'node:path';
import { runtimeFiles, runtimeBootstrap } from './runtime.mjs';
import { declaredName } from '../skill-links.mjs';

export const adapterVersion = 5;
const posix = path.posix;
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const markdown = (p) => /\.(md|mdc)$/i.test(p);

/** Original directories stay put. Only installation identities change. */
export function convert(source, files) {
  const outputs = new Map();
  const origins = new Map();
  const add = (target, data, origin) => {
    if (outputs.has(target)) throw new Error(`Duplicate output: ${target}`);
    outputs.set(target, data);
    if (origin) origins.set(target, origin);
  };
  for (const patch of source.textPatches ?? []) {
    if (!files.has(patch.path) || !patch.from || typeof patch.to !== 'string' || !Number.isInteger(patch.count) || patch.count < 1) throw new Error(`Invalid or missing patch target: ${patch.path}`);
    const actual = files.get(patch.path).toString('utf8').split(patch.from).length - 1;
    if (actual !== patch.count) throw new Error(`Patch drift: ${patch.path}; expected ${patch.count} occurrence(s), found ${actual}`);
  }
  if (source.archive) for (const [p, bytes] of files) add(`${source.archive}/${p}`, bytes, p);
  // skillsRoot "." means the repository root is itself one skill; it publishes under its declared name.
  const rootName = source.skillsRoot === '.' && files.has('SKILL.md') ? declaredName(files.get('SKILL.md').toString('utf8')) : null;
  // The declared name becomes a directory and an install name, so it must be one safe segment.
  if (rootName !== null && !/^[a-z0-9][a-z0-9-]*$/.test(rootName ?? '')) throw new Error(`Root SKILL.md declares an unusable skill name: ${rootName}`);
  const prefix = source.skillsRoot === '.' ? '' : `${source.skillsRoot ?? 'skills'}/`;
  const depth = source.skillDepth ?? 1;
  const skillPattern = new RegExp(`^${escape(prefix)}(?:[^/]+/){${depth}}SKILL\\.md$`);
  const available = source.skillsRoot === '.' ? (rootName ? [rootName] : [])
    : [...files.keys()].filter(p => skillPattern.test(p)).map(p => p.slice(prefix.length, -'/SKILL.md'.length));
  if (!available.length) throw new Error(`No skills found under ${prefix || 'the source root'}; check skillsRoot, skillDepth and paths`);
  const selected = source.include ?? available; // Without include, every skill is published.
  // A removed directory can represent a legitimate upstream deletion. Report it;
  // the transaction only deletes previous managed, unmodified files.
  const removedSelections = selected.filter(p => !available.includes(p));
  const selectedSet = new Set(selected.filter(p => available.includes(p)));
  // Upstream layout below skillsRoot is kept as-is (target/<group>/<skill>); Codex ignores agents/openai.yml, so normalize it on publish.
  const normalizeTarget = (p) => p.replace(/(^|\/)agents\/openai\.yml$/, '$1agents/openai.yaml');
  const published = new Map();
  for (const p of files.keys()) {
    if (rootName) { published.set(p, `${source.target}/${rootName}/${normalizeTarget(p)}`); continue; }
    if (!p.startsWith(prefix)) continue;
    const relative = p.slice(prefix.length);
    if (selectedSet.has(relative.split('/').slice(0, depth).join('/'))) published.set(p, `${source.target}/${normalizeTarget(relative)}`);
  }
  const skillFiles = new Set(rootName ? ['SKILL.md'] : [...selectedSet].map(id => `${prefix}${id}/SKILL.md`));
  for (const p of published.keys()) {
    // Discovery stops at the first SKILL.md, so a nested one would ship as dead weight or a surprise skill.
    if (posix.basename(p).toLowerCase() === 'skill.md' && !skillFiles.has(p)) throw new Error(`Nested skill ${p} inside a published skill; narrow paths or exclude it`);
  }
  const idByFolder = new Map(available.map(id => [posix.basename(id), id]));
  const aliases = source.installNames ?? {};
  const rewrite = (text, originalPath) => {
    for (const [original, alias] of Object.entries(aliases)) {
      // Skill references only: keep English verbs, historical source links and paths intact.
      const physical = posix.relative(posix.dirname(originalPath), `${prefix}${idByFolder.get(original) ?? original}/SKILL.md`);
      text = text.replace(new RegExp(`\\*\\*${escape(original)}\\*\\*`, 'g'), `**${alias}** ([source](${physical}))`);
      text = text.replace(new RegExp(`(?<![\\w/:.-])/${escape(original)}(?=[\\s\x60\\](),.!?]|$)`, 'g'), `/${alias}`);
      text = text.replace(new RegExp(`\x60${escape(original)}\x60(?= skill|[, ]+cite)`, 'g'), `\x60${alias}\x60`);
    }
    return text;
  };
  const rewritePaths = (text, originalPath, targetPath) => text.replace(
    /(?:\.\.\/|\.\/)[A-Za-z0-9_.@/+%-]+(?:#[A-Za-z0-9_-]+)?/g,
    (token) => {
      const [file, anchor] = token.split('#');
      const original = posix.normalize(posix.join(posix.dirname(originalPath), file));
      if (!files.has(original)) return token; // Shell placeholders are not static paths.
      const destination = published.get(original) ?? (source.archive && `${source.archive}/${original}`);
      if (!destination) { references.push({ from: targetPath, to: original }); return token; } // Unpublished and unarchived: blocks the plan.
      let relative = posix.relative(posix.dirname(targetPath), destination);
      if (!relative.startsWith('.')) relative = `./${relative}`;
      return relative + (anchor ? `#${anchor}` : '');
    }
  );
  const names = [];
  const references = [];
  const commands = new Set();
  const dynamicReferences = [];
  for (const [original, target] of published) {
    let bytes = files.get(original);
    if (markdown(original)) {
      let text = bytes.toString('utf8').replace(/\r\n/g, '\n');
      for (const patch of source.textPatches ?? []) if (patch.path === original) text = text.split(patch.from).join(patch.to);
      text = rewritePaths(rewrite(text, original), original, target);
      if (skillFiles.has(original)) {
        const folder = rootName ?? posix.basename(posix.dirname(original));
        const declared = declaredName(text);
        if (declared !== folder) throw new Error(`Unknown skill identity: ${original} declares ${declared}`);
        const alias = aliases[folder] ?? folder;
        text = text.replace(/^name:.*$/m, `name: ${alias}`);
        names.push({ source: original, directory: posix.dirname(target), name: alias });
        if (alias !== folder) add(`${posix.dirname(target)}/.install-name`, Buffer.from(`${alias}\n`));
      }
      bytes = Buffer.from(text);
      for (const match of text.matchAll(/(?<![\w/:.-])\/([a-z][a-z0-9-]*)(?=[\s`),.!?\]]|$)/g)) commands.add(match[1]);
      if (/(?:\.\.\/|\.\/)[^\s`]*[<{]/.test(text)) dynamicReferences.push(target);
      for (const match of text.matchAll(/(?:\.\.\/|\.\/)[A-Za-z0-9_.@/+%-]+/g)) {
        const resolved = posix.normalize(posix.join(posix.dirname(target), match[0]));
        if ([...published.values()].includes(resolved) || (source.archive && resolved.startsWith(`${source.archive}/`))) references.push({ from: target, to: resolved });
      }
    }
    add(target, bytes, original);
  }
  const rootLicense = ['LICENSE', 'LICENSE.md', 'LICENSE.txt'].find(p => files.has(p));
  if (rootLicense) {
    for (const dir of selectedSet) {
      const hasOwn = ['LICENSE', 'LICENSE.md', 'LICENSE.txt'].some(name => outputs.has(`${source.target}/${dir}/${name}`));
      if (!hasOwn) add(`${source.target}/${dir}/${rootLicense}`, files.get(rootLicense), rootLicense);
    }
  }
  if (source.runtime === 'codex') {
    for (const [p, bytes] of runtimeFiles(source, files, names)) add(p, bytes);
    for (const item of names) {
      const file = `${item.directory}/SKILL.md`;
      outputs.set(file, Buffer.from(runtimeBootstrap(outputs.get(file).toString('utf8'))));
      references.push({ from: file, to: `${source.target}/runtime/HOST.md` });
    }
  }
  return {
    outputs, origins,
    report: {
      adapterVersion, selected: names, removedSelections,
      unselected: available.filter(p => !selectedSet.has(p)),
      references,
      externalCommands: [...commands].filter(name => !names.some(item => item.name === name)).sort(),
      dynamicReferences,
      limitations: source.limitations ?? []
    }
  };
}
