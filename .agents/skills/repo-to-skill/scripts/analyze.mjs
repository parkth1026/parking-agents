import { readFileSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute, dirname, basename, join, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { candidates, inventory, isBody, layers } from './corpus.mjs';
import { render } from './report.mjs';

function requireValue(ok, message) {
  if (!ok) throw new Error(message);
}

function fields(item, keys) {
  for (const key of keys) requireValue(typeof item?.[key] === 'string' && item[key].trim() && !/[\r\n]/.test(item[key]), 'Missing or invalid field: ' + key);
}

function compile(plan) {
  requireValue(Array.isArray(plan.terms) && plan.terms.length, 'Provide a non-empty terms array');
  for (const rule of plan.rules ?? []) {
    fields(rule, ['prefix','layer']);
    requireValue(layers.includes(rule.layer), 'Unknown layer: ' + rule.layer);
  }
  const owners = new Map();
  const names = new Set();
  const terms = plan.terms.map(term => {
    fields(term, ['name', 'zh', 'domain', 'kind']);
    requireValue(!names.has(term.name), 'Duplicate term: ' + term.name);
    names.add(term.name);
    requireValue(['term', 'context', 'proper'].includes(term.kind), 'Invalid kind: ' + term.kind);
    requireValue(Array.isArray(term.aliases ?? []) && [undefined,true,false].includes(term.caseSensitive), 'Invalid options: ' + term.name);
    requireValue(term.spellings === undefined || (Array.isArray(term.spellings) && term.spellings.length && term.aliases === undefined), 'Provide spellings or aliases: ' + term.name);
    const forms = term.spellings?.slice() ?? [term.name, ...(term.aliases ?? [])];
    for (const value of forms) {
      fields({value}, ['value']);
      const key = value.trim().toLowerCase();
      const variant = term.caseSensitive && owners.get(key) === term;
      requireValue(value === value.trim() && (!owners.has(key) || variant), 'Ambiguous or untrimmed spelling: ' + value);
      owners.set(key, term);
    }
    const alternatives = forms.sort((a,b) => b.length - a.length).map(s => s.replace(/[.*+?^\x24{}()|[\]\\]/g, '\\$&'));
    const re = new RegExp('(?<![A-Za-z0-9])(?:' + alternatives.join('|') + ')(?![A-Za-z0-9])', term.caseSensitive ? 'gu' : 'giu');
    return {...term, re, evidence: []};
  });
  const methods = plan.methods ?? [];
  requireValue(Array.isArray(methods), 'methods must be an array');
  for (const m of methods) {
    fields(m, ['term','problem','when','action','verify','avoid','file','quote']);
    requireValue(terms.some(t => t.name === m.term) && Number.isInteger(m.line) && m.line > 0, 'Invalid method source: ' + m.term);
  }
  if (plan.draft !== undefined) {
    fields(plan.draft, ['name','description','goal','positive','negative']);
    requireValue(methods.length && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(plan.draft.name) && plan.draft.name.length <= 64 && !/[<>]/.test(plan.draft.description) && plan.draft.description.length <= 1024, 'Draft needs a valid name, description and supported methods');
  }
  return {terms, methods};
}

function analyze(root, plan) {
  const {terms, methods} = compile(plan);
  const verified = new Set();
  const source = inventory(root, plan.rules ?? [], ({file, layer}, lines) => {
    const visible = isBody(layer) ? lines.map(line => line.replace(/^(?:disable-model-invocation|icon|color):.*$|(?<=\]\()[^)\n]+(?=\))|https?:\/\/[^\s)]+/g, v => ' '.repeat(v.length))) : lines;
    const text = visible.join('\n');
    const starts = [0];
    for (const line of lines) starts.push(starts.at(-1) + line.length + 1);
    for (const t of terms) {
      let record;
      for (const match of text.matchAll(t.re)) {
        if (!record) {
          let lo = 0, hi = lines.length;
          while (lo + 1 < hi) {
            const mid = (lo + hi) >> 1;
            if (starts[mid] <= match.index) lo = mid; else hi = mid;
          }
          const pos = match.index - starts[lo];
          const excerpt = lines[lo].slice(Math.max(0, pos - 48), pos + match[0].length + 60);
          record = {file, layer, line: lo + 1, spelling: match[0], excerpt, hits: 0};
          t.evidence.push(record);
        }
        record.hits++;
      }
    }
    for (const m of methods.filter(m => m.file === file)) {
      const re = terms.find(t => t.name === m.term).re;
      const line = visible[m.line - 1];
      if (!line?.includes(m.quote) || !lines[m.line - 1].includes(m.quote) || layer === 'data') continue;
      for (const match of line.matchAll(re)) {
        const start = line.lastIndexOf(m.quote, match.index);
        if (start >= 0 && start + m.quote.length >= match.index + match[0].length) verified.add(m);
      }
    }
  });
  for (const m of methods) requireValue(verified.has(m), 'Unverified method: ' + m.term + ' ' + m.file + ':' + m.line);
  const sum = records => records.reduce((n, r) => n + r.hits, 0);
  for (const t of terms) {
    delete t.re;
    const docs = t.evidence.filter(r => isBody(r.layer));
    t.documents = docs.length;
    t.bodyHits = sum(docs);
    t.hits = sum(t.evidence);
    t.scope = docs.length > 1 ? 'shared' : docs.length ? 'single' : t.hits ? 'outside' : 'absent';
  }
  requireValue(terms.some(t => t.hits), 'No term matched. Check the corpus and spellings.');
  return {...source, terms, methods, draft: plan.draft};
}

function main() {
  const {values: {root, out, plan}} = parseArgs({options: {root:{type:'string'}, out:{type:'string'}, plan:{type:'string'}}});
  requireValue(root && out, 'Usage: node scripts/analyze.mjs --root <directory> --out <new-directory> [--plan <json>]');
  const source = realpathSync(root);
  const target = join(realpathSync(dirname(resolve(out))), basename(resolve(out)));
  const rel = relative(source, target);
  requireValue(isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep), 'Choose output outside the source directory');
  let data;
  if (plan) data = analyze(source, JSON.parse(readFileSync(plan, 'utf8').replace(/^\uFEFF/, '')));
  else {
    const hints = candidates();
    data = {...inventory(source, [], hints.visit), candidates: hints.list()};
  }
  const outputs = render(data);
  mkdirSync(target);
  for (const [name, content] of Object.entries(outputs)) writeFileSync(join(target, name), content, {flag:'wx'});
  console.log(JSON.stringify({out:target, scanned:data.files.length, skipped:data.skipped.length, candidates:data.candidates?.length, matched:data.terms?.filter(t => t.hits).length, absent:data.terms?.filter(t => !t.hits).length, methods:data.methods?.length, outputs:Object.keys(outputs)}));
}

try { main(); }
catch (error) { console.error(error.message); process.exitCode = 1; }
