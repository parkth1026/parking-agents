#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const manifest = new URL('../references/third-party-dependencies.json', import.meta.url);

export function resolveDependency(name, roots) {
  const { schemaVersion, source, commit, skills } = JSON.parse(readFileSync(manifest, 'utf8'));
  if (schemaVersion !== 1 || !source || !/^[a-f0-9]{40}$/.test(commit)) throw new Error('Invalid dependency manifest');
  if (!Object.hasOwn(skills, name)) throw new Error('Undeclared skill: ' + name);
  const { installName, files } = skills[name];
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(installName) || !files?.['SKILL.md']) throw new Error('Invalid skill entry: ' + name);
  if (!roots.length || !roots.every(isAbsolute)) throw new Error('Pass absolute host skills directories');
  const errors = [];
  for (const root of roots) {
    const candidate = join(root, installName);
    try {
      const dir = realpathSync(candidate);
      for (const [file, expected] of Object.entries(files)) {
        const target = join(dir, file);
        const rel = relative(dir, realpathSync(target));
        if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep) || !lstatSync(target).isFile()) {
          throw new Error('Invalid resource: ' + file);
        }
        if (createHash('sha256').update(readFileSync(target)).digest('hex') !== expected) {
          throw new Error('SHA-256 mismatch: ' + file);
        }
      }
      return { name, source, commit, entry: join(dir, 'SKILL.md') };
    } catch (error) {
      errors.push(candidate + ' (' + error.message + ')');
    }
  }
  throw new Error(source + '@' + commit + '/' + name + ' unavailable: ' + errors.join(', '));
}

const isMain = import.meta.main ?? (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href);
if (isMain) {
  try {
    console.log(JSON.stringify(resolveDependency(process.argv[2], process.argv.slice(3))));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
