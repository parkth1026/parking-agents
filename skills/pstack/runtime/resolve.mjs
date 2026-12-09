#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const runtime = path.dirname(fs.realpathSync(fileURLToPath(import.meta.url)));
const root = path.dirname(runtime);
const names = JSON.parse(fs.readFileSync(path.join(runtime, 'names.json'), 'utf8'));
const [kind, name, ...rest] = process.argv.slice(2);
try {
  if (rest.length || !/^[a-z0-9][a-z0-9-]*$/.test(name ?? '')) throw new Error('Expected --skill <install-name>, --playbook <name>, or --agent <role>');
  let destination;
  if (kind === '--skill' && Object.hasOwn(names, name)) destination = path.join(root, names[name], 'SKILL.md');
  else if (kind === '--agent' && ['poteto-agent', 'comment-sicko'].includes(name)) destination = path.join(runtime, 'agents', name + '.md');
  else if (kind === '--playbook') destination = path.join(root, 'poteto-mode/playbooks', name + '.md');
  else throw new Error(`Unknown runtime identity: ${kind} ${name}`);
  const resolved = fs.realpathSync(destination);
  if (!resolved.startsWith(root + path.sep)) throw new Error('Resolved reference escapes the canonical pstack root');
  console.log(resolved);
} catch (error) { console.error(error.message); process.exitCode = 1; }
