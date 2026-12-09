import path from 'node:path';
import { runtimeFiles, runtimeBootstrap } from './runtime.mjs';

export const adapterVersion = 4;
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
  for (const [p, bytes] of files) add(`${source.archive}/${p}`, bytes, p);
  const skillFiles = [...files.keys()].filter(p => source.adapter === 'pstack'
    ? /^skills\/[^/]+\/SKILL\.md$/.test(p)
    : /^skills\/(engineering|productivity)\/[^/]+\/SKILL\.md$/.test(p));
  const available = skillFiles.map(p => p.slice(7, -9));
  const selected = source.adapter === 'pstack' ? available : source.include;
  if (!Array.isArray(selected)) throw new Error('Matt include policy must be explicit');
  // A removed directory can represent a legitimate upstream deletion. Report it;
  // the transaction only deletes previous managed, unmodified files.
  const removedSelections = selected.filter(p => !available.includes(p));
  const selectedSet = new Set(selected.filter(p => available.includes(p)));
  const published = new Map();
  for (const p of files.keys()) {
    if (!p.startsWith('skills/')) continue;
    const parts = p.slice(7).split('/');
    const dir = source.adapter === 'pstack' ? parts[0] : parts.slice(0, 2).join('/');
    if (selectedSet.has(dir)) published.set(p, `${source.target}/${p.slice(7)}`);
  }
  const aliases = source.installNames ?? {};
  const rewrite = (text, originalPath) => {
    for (const [original, alias] of Object.entries(aliases)) {
      // Skill references only: keep English verbs, historical source links and paths intact.
      const physical = posix.relative(posix.dirname(originalPath), `skills/${original}/SKILL.md`);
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
      const destination = published.get(original) ?? `${source.archive}/${original}`;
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
      if (original.endsWith('/SKILL.md')) {
        const folder = posix.basename(posix.dirname(original));
        const declared = text.match(/^name:\s*(.+)$/m)?.[1].trim().replace(/^["']|["']$/g, '');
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
        if ([...published.values()].includes(resolved) || resolved.startsWith(`${source.archive}/`)) references.push({ from: target, to: resolved });
      }
    }
    add(target, bytes, original);
  }
  for (const dir of selectedSet) {
    if (files.has('LICENSE') && !outputs.has(`${source.target}/${dir}/LICENSE`)) add(`${source.target}/${dir}/LICENSE`, files.get('LICENSE'), 'LICENSE');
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
      limitations: source.adapter === 'pstack' ? [
        'Content and static references migrated; host behavior is NOT_RUN until exercised on that host.',
        'Cursor agents and Benny Automations are archived in full, not registered or activated by this script.',
        'Cursor-only tools, role models, dynamic paths and cross-vendor panels require host-specific validation.'
      ] : ['Only explicit include selections are published; other upstream content remains in the source archive.']
    }
  };
}
