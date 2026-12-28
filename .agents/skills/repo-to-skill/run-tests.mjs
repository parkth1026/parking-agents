import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const cli = fileURLToPath(new URL('scripts/analyze.mjs', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'repo-to-skill-'));
const src = join(dir, 'input');
const put = (path, content) => {
  mkdirSync(dirname(path), {recursive:true});
  writeFileSync(path, content);
};
const read = path => readFileSync(path, 'utf8');
const run = (to, input, root = src) => {
  const args = [cli, '--root', root, '--out', join(dir, to)];
  if (input) {
    const path = join(dir, 'plan.json');
    put(path, JSON.stringify(input));
    args.push('--plan', path);
  }
  return JSON.parse(execFileSync(process.execPath, args, {encoding:'utf8',stdio:'pipe'}));
};
const scan = key => JSON.parse(read(join(dir, key, 'index.json')));
const plan = {
  terms: [
    {name:'Retry', zh:'重试', kind:'term', domain:'可靠性', aliases:['重试']},
    {name:'Lease', zh:'租约', kind:'term', domain:'可靠性'},
    {name:'Backoff', zh:'退避', kind:'term', domain:'可靠性'},
    {name:'No match', zh:'缺失', kind:'term', domain:'其他'},
    {name:'ID', zh:'标识', kind:'context', domain:'上下文',caseSensitive:true},
    {name:'C++', zh:'语言', kind:'proper', domain:'语言'}
  ],
  rules:[{prefix:'dump/',layer:'data'}],
  methods:[{term:'Lease',file:'playbooks/hold.md',line:3,quote:'Check the lease',problem:'租约丢失',when:'写入前',action:'核对租约',verify:'租约有效且仅写入一次',avoid:'过期时禁止写入'}],
  draft:{name:'guard-writes',description:'写入前检查租约。',goal:'控制写入',positive:'持有效租约可写入一次',negative:'过期后停止'}
};
let pass = 0;
const check = (name, runTest) => {runTest();pass++;console.log('ok',name)};
function reject(name, input, pattern) {
  check(name, () => {
    assert.throws(() => run(name,input), e => e.status === 1 && pattern.test(e.stderr));
    assert(!existsSync(join(dir, name)));
  });
}
try {
  const original = '# Retry\r\n重试，retrying [指南](./lease.md) id ID C++\r\n';
  put(join(src,'README.md'), original);
  put(join(src,'playbooks/hold.md'), '# Lease\r\nRetry\r\nCheck the lease first.');
  put(join(src,'tests/one.test.mjs'), 'retry');
  put(join(src,'dump/log.txt'), 'Backoff '.repeat(50));
  put(join(src,'fixtures/raw.md'), 'Retry');
  put(join(src,'main.js'), 'const x = "retry"');
  put(join(src,'image.bin'), Buffer.from([1,0,2]));
  put(join(src,'.env'), 'NEVER_EXPORT');
  put(join(dir,'outside','private.md'), 'NEVER_EXPORT');
  symlinkSync(join(dir,'outside'),join(src,'link'),process.platform==='win32'?'junction':'dir');
  check('inventory', () => {
    const info = run('discovery');
    assert.equal(info.scanned, 6);
    assert.equal(info.skipped, 3);
    assert(scan('discovery').candidates.some(t => t.name === 'Retry'));
    assert(!read(join(dir,'discovery','index.json')).includes('NEVER_EXPORT'));
    assert(!info.outputs.includes('draft.md'));
  });
  check('scoped output', () => {
    const summary = run('result', plan);
    assert.deepEqual([summary.matched,summary.absent,summary.methods],[5,1,1]);
    assert.equal(read(join(src,'README.md')), original);
  });
  const data = scan('result');
  const [retry,lease,backoff,missing,id,cpp] = data.terms;
  check('counts', () => {
    assert.deepEqual([retry.documents,retry.bodyHits,retry.hits,retry.scope],[2,3,6,'shared']);
    assert.deepEqual([lease.documents,lease.hits,lease.scope],[1,2,'single']);
    assert.deepEqual([backoff.documents,backoff.hits,backoff.scope],[0,50,'outside']);
    assert.deepEqual([missing.scope,id.hits,cpp.hits],['absent',1,1]);
    assert.deepEqual(retry.evidence.map(e=>e.layer).sort(),['data','guide','implementation','playbook','test']);
  });
  check('evidence', () => {
    for(const t of data.terms) for (const e of t.evidence) {
      const line = read(join(src,e.file)).split(/\r?\n/)[e.line-1];
      assert(line.includes(e.excerpt) && e.excerpt.includes(e.spelling));
    }
    assert(read(join(dir,'result','report.md')).includes('| 可靠性 | 3 | 2 | 2 | 1 | 1 |'));
    assert.equal(read(join(dir,'result','evidence.csv')).trim().split('\n').length,10);
  });
  check('draft', () => {
    const md = read(join(dir,'result','draft.md'));
    for (const v of ['playbooks/hold.md:3','核对租约','租约有效且仅写入一次','过期时禁止写入',plan.draft.positive,plan.draft.negative]) assert(md.includes(v));
    assert(!existsSync(join(dir,'result','SKILL.md')));
  });
  check('analysis only', () => {
    const summary = run('terms',{terms:plan.terms});
    assert(!summary.outputs.includes('draft.md'));
  });
  check('restricted spellings', () => {
    put(join(src,'types.md'), 'Can any client use `any`?\nSee [types](./any) for details.');
    run('restricted',{terms: [{name:'any', zh:'任意类型', kind:'term', domain:'类型', spellings:['`any`']}]});
    const [term] = scan('restricted').terms;
    assert.equal(term.hits,1);
    assert.equal(term.evidence[0].spelling,'`any`');
  });
  const change = diff => ({...plan,methods:[{...plan.methods[0],...diff}]});
  reject('moved',change({line:1}),/Unverified/);
  reject('false-quote',change({quote:'Check the loan'}),/Unverified/);
  reject('wrong-term',change({term:'Retry'}),/Unverified/);
  reject('data-source',change({term:'Backoff',file:'dump/log.txt',line:1,quote:'Backoff'}),/Unverified/);
  reject('missing-check',change({verify:''}),/verify/);
  reject('no-hits',{terms:[plan.terms[3]]},/No term matched/);
  reject('ambiguous',{terms:[...plan.terms, {...plan.terms[0],name:'Try again'}]},/Ambiguous/);
  reject('unsafe-name',{...plan,draft:{...plan.draft,name:'../test'}},/Draft needs/);
  reject('input/nested',plan,/outside/);
  check('existing output', () => {
    const before = read(join(dir,'result','index.json'));
    assert.throws(()=>run('result'), e=>e.status === 1 && /EEXIST/.test(e.stderr));
    assert.equal(read(join(dir,'result','index.json')),before);
  });
  check('reservation vocabulary', () => {
    const root = join(dir, 'reservations');
    const fixture = JSON.parse(read(new URL('fixtures/reservations.json', import.meta.url)));
    for (const [name,text] of Object.entries(fixture)) {
      assert(/^[\w.-]+(?:\/[\w.-]+)*$/.test(name) && !name.split('/').includes('..'));
      put(join(root,name),text);
    }
    const terms = [['Idempotency key','幂等键'],['Retry','重试'],['Backoff','退避'],['Atlas','预约工具']]
      .map(([name,zh]) => ({name,zh,kind:name === 'Atlas' ? 'proper' : 'term',domain:'预约',aliases:[zh]}));
    run('booking', {terms}, root);
    const actual = scan('booking').terms.map(t => {
      const logs = t.evidence.filter(e => e.layer === 'data');
      return [t.documents,t.bodyHits,logs.length,logs.reduce((n,e)=>n+e.hits,0)];
    });
    assert.deepEqual(actual, [[3,4,1,1],[2,3,2,19],[0,0,2,18],[1,2,1,3]]);
  });
  console.log(pass + ' passed');
} finally {
  rmSync(dir, {recursive:true,force:true});
}
