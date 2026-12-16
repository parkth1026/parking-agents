import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

export const layers = ['skill', 'principle', 'playbook', 'role', 'guide', 'implementation', 'test', 'data'];
export const isBody = layer => layers.slice(0, 5).includes(layer);

function classify(file, rules) {
  for (const rule of rules) if (file.startsWith(rule.prefix)) return rule.layer;
  if (/(^|\/)(?:fixtures?|__fixtures__|snapshots?|__snapshots__|(?:lean-)?corpus|testdata|coverage|generated|reports?)\/|\.(?:log|snap)$/i.test(file)) return 'data';
  if (/(^|\/)(?:tests?|__tests__|specs?)\/|\.(?:test|spec|compile)[.-]/i.test(file)) return 'test';
  if (/(^|\/)principle-[^/]+\/SKILL\.md$|(^|\/)principles\/.*\.md$/i.test(file)) return 'principle';
  if (/(^|\/)playbooks?\/.*\.md$/i.test(file)) return 'playbook';
  if (/(^|\/)(?:(?:agents|roles)\/[^/]+\.md|automations\/.*\/SKILL\.md)$/i.test(file)) return 'role';
  if (/(^|\/)SKILL\.md$/i.test(file)) return 'skill';
  if (/\.(?:mdx?|rst|adoc|txt)$/i.test(file)) return 'guide';
  return 'implementation';
}

const ignore = new Set(['.git', '.hg', '.svn', 'node_modules', '.venv', '__pycache__', '.cache', '.ssh', '.aws']);
const sensitive = /^(?:\.env(?:\..*)?|\.npmrc|\.pypirc|\.netrc|id_(?:rsa|ed25519)|credentials?(?:\..*)?|secrets?(?:\..*)?)$|\.(?:pem|key|pfx|p12)$/i;

export function inventory(root, rules, visit) {
  const files = [], skipped = [];
  const decoder = new TextDecoder('utf-8', { fatal: true });
  function walk(dir) {
    for (const name of readdirSync(join(root, dir)).sort()) {
      const file = dir + name, path = join(root, file);
      const skip = reason => skipped.push({file, reason});
      if (ignore.has(name) || sensitive.test(name)) { skip('excluded'); continue; }
      const stat = lstatSync(path);
      if (stat.isSymbolicLink()) { skip('link'); continue; }
      if (stat.isDirectory()) { walk(file + '/'); continue; }
      if (!stat.isFile()) { skip('special'); continue; }
      if (stat.size > 4 * 1024 * 1024) { skip('over-4MiB'); continue; }
      const bytes = readFileSync(path);
      if (bytes.includes(0)) { skip('binary'); continue; }
      let text;
      try { text = decoder.decode(bytes); }
      catch { skip('non-utf8'); continue; }
      const record = {file, layer: classify(file, rules), sha256: createHash('sha256').update(bytes).digest('hex')};
      files.push(record);
      visit(record, text.split(/\r\n?|\n/));
    }
  }
  walk('');
  return {files, skipped};
}

export function candidates() {
  const byText = new Map();
  function visit({file, layer}, lines) {
    if (!isBody(layer)) return;
    const seen = new Set();
    for (const [i, line] of lines.entries()) {
      const heading = line.match(/^#{1,6}\s+(.{2,100})$/)?.[1];
      const phrases = line.matchAll(/\x60([^\x60]{2,70})\x60|\*\*([^*]{2,70})\*\*|\b([A-Z][A-Z0-9]{1,8})\b/g);
      for (const value of [heading, ...Array.from(phrases, m => m[1] || m[2] || m[3])]) {
        if (!value?.trim()) continue;
        const name = value.trim();
        if (seen.has(name)) continue;
        seen.add(name);
        if (!byText.has(name)) byText.set(name, {name, documents: 0, file, line: i + 1});
        byText.get(name).documents++;
      }
    }
  }
  return {visit, list: () => [...byText.values()].sort((a, b) => b.documents - a.documents)};
}
