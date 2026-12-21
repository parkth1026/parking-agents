import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {createRequire} from 'node:module';
import {digest,iso,windowOf,observeGemini,tally} from './scripts/core.mjs';
import {render} from './scripts/report.mjs';
import {accountRef,enrich,localSettings} from './scripts/local.mjs';
const require=createRequire(import.meta.url);
let total=0,failed=0;
function check(label,ok){total++;if(!ok){failed++;console.log('FAIL '+label)}}
const monitor=process.argv.indexOf('--monitor');
const root=fs.mkdtempSync(join(tmpdir(),'token-monitor-test-'));
const path=(...v)=>join(root,...v);
const write=(f,s)=>{fs.mkdirSync(join(f,'..'),{recursive:true});fs.writeFileSync(f,typeof s==='string'?s:JSON.stringify(s))};
const lines=(f,rows)=>write(f,rows.map(x=>JSON.stringify(x)).join('\n')+'\n');
const email='demo@example.invalid',org='org-01',user='user-01',workspace='00000000-0000-4000-8000-000000000001';
const when=Date.parse('2026-12-20T10:00:00Z'),start=when-3600000,reset=start+604800000;
const tm=monitor<0?path('monitor'):resolve(process.argv[monitor+1]);
const sandboxEnv={SystemRoot:process.env.SystemRoot,TZ:process.env.TZ,HOME:root,USERPROFILE:root,
 APPDATA:path('appdata'),T3CODE_HOME:path('t3'),ORCA_USER_DATA_PATH:path('other-orca')};
const readOnly=['--permission','--allow-fs-read='+import.meta.dirname,'--allow-fs-read='+root,'--allow-fs-read='+tm];
const mod=n=>require(join(tm,'src/shared',n+'.js'));
function stub(name,src){write(join(tm,'src/shared',name+'.js'),src)}
function snapshot(p,used=25){
 return {provider:p==='agy'?'antigravity':p,accountEmail:email,updatedAt:iso(when),organizationId:org,providerAccountId:workspace,windows:[{kind:'weekly',label:p==='agy'?'Gemini weekly':'',windowMinutes:10080,usedPercent:used,resetsAt:iso(reset)}]}
}
function run(p,s=snapshot(p),args=[],fail=false){
 const cmd=[...readOnly,join(import.meta.dirname,'scripts/token-monitor.mjs'),'--provider',p,'--home',root,'--tm-home',path('tm'),'--monitor',tm,'--stdin','--as-of',iso(when),...args];
 let output;
 try{output=execFileSync(process.execPath,cmd,{env:sandboxEnv,encoding:'utf8',stdio:['pipe','pipe','pipe'],input:JSON.stringify({email,snapshot:s})})}
 catch(e){output=String(e.stdout);check('expected blocked '+p,fail)}
 check('redaction '+p,![email,root,workspace,'PRIVATE_TEXT','SECRET_VALUE'].some(s=>output.includes(s)));
 return JSON.parse(output)
}
function varint(n){const a=[];while(n>127){a.push(128+n%128);n=Math.floor(n/128)}return Buffer.from([...a,n])}
const field=(n,v)=>Buffer.concat(typeof v==='number'?[varint(n*8),varint(v)]:[varint(n*8+2),varint(v.length),v]);
function fakeAgy(){
 const dir=path('.gemini','antigravity-cli');
 const time=n=>{const d=new Date(n);return 'I'+[d.getMonth()+1,d.getDate(),d.getHours(),d.getMinutes(),d.getSeconds()].map((v,i)=>['','',' ',':',':'][i]+String(v).padStart(2,'0')).join('')+'.000000 1 '};
 const log=join(dir,'log','cli-a.log');
 write(log,time(start)+'server_oauth.go:403] authenticated as '+email+'\n'+time(when)+'http_helpers.go:850] streamGenerateContent');
 fs.utimesSync(log,when/1000,when/1000);
 fs.mkdirSync(join(dir,'conversations'),{recursive:true});
 const db=new DatabaseSync(join(dir,'conversations','local.db'));
 db.exec('create table steps(idx integer,step_type integer,metadata blob)');
 const u=Buffer.concat([field(1,1437),field(2,100),field(3,50),field(5,200),field(9,30),field(10,20)]);
 for(const [i,end] of [when-1000,when+1000,when].entries()){
  const meta=Buffer.concat([field(1,field(1,start/1000)),field(8,field(1,end/1000)),field(9,Buffer.concat([u,field(11,Buffer.from([i]))]))]);
  db.prepare('insert into steps values(?,?,?)').run(i,i===2?23:15,meta)
 }
 db.close();
 lines(join(dir,'brain/local/a/b/transcript_full.jsonl'),[{step_index:0,model:'gemini-4-carbon-medium',input_tokens:100,cache_read_tokens:200,output_tokens:50}])
}
try{
 if(monitor<0){
  stub('limits/usageItems','exports.limitWindowKey=w=>w.kind');
  stub('../electron/limits/historyIdentity','exports.historyAccountKey=p=>p.accountKey');
  stub('hashKey','exports.hashKey=(...x)=>x.join(":")');
  stub('providers/antigravity/acpPaths','exports.discoverAntigravityAcpPaths=o=>o.useEnvRoot===false?[]:[process.env.ORCA_USER_DATA_PATH+"/agy-sessions/probe/conversations"]');
  stub('providers/claude/paths','exports.claudeSessionRoots=o=>({projects:o.env.CLAUDE_CONFIG_DIR+"/projects"})');
  stub('providers/codex/auth','exports.codexAuthIdentity=a=>({email:a.email,providerAccountId:a.tokens.account_id,accountKey:a.email});exports.decodeJwtPayload=t=>JSON.parse(Buffer.from(t.split(".")[1],"base64url"))');
  stub('providers/codex/localUsageStore','exports.usageCounters=v=>({total:v.totalTokens,input:v.inputTokens-v.cachedInputTokens,cacheRead:v.cachedInputTokens,cacheWrite:0})')
 }
 const claims={email,'https://api.openai.com/auth':{chatgpt_user_id:user,chatgpt_account_id:workspace}};
 write(path('.codex/auth.json'),{email,tokens:{account_id:workspace,id_token:'fake.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.fixture'}});
 const cod=(sid,who,at,input=100,used=200)=>[
  {type:'session_meta',payload:{id:sid,creator_account_id:workspace,creator_user_id:who,timestamp:iso(start-100),model_provider:'openai'}},
  {type:'turn_context',payload:{model:'gpt-6.3-astra'}},
  {type:'event_msg',timestamp:iso(at),payload:{type:'token_count',info:{total_token_usage:{total_tokens:used},last_token_usage:{input_tokens:input,cached_input_tokens:50,output_tokens:100,reasoning_output_tokens:80,total_tokens:input+100}}}}
 ];
 const file=path('.codex/sessions/a.jsonl');
 lines(file,cod('a',user,start).concat(cod('a',user,start)[2]));
 lines(path('.codex/sessions/b.jsonl'),cod('b','OTHER',when));
 lines(path('.codex/sessions/c.jsonl'),cod('c',user,start-1));
 lines(path('.codex/sessions/d.jsonl'),cod('d',user,when+1));
 let r=run('codex');
 check('AC-1 same workspace different user and time bounds',r.total.records===1);
 check('AC-2 input includes cache, thinking included',r.total.input===50&&r.total.cacheRead===50&&r.total.output===100);
 check('AC-3 extrapolate',r.estimatedCycleUSD===0.01768&&r.estimatedRemainingUSD===0.01326);
 lines(file,cod('a',user,when,272001,272101));
 check('AC-2 long all tokens',run('codex').total.usd===4.357256);
 lines(file,cod('a',user,when,272000,272100));
 check('AC-2 exact input threshold including cache',run('codex').total.usd===2.17962);
 const same=cod('a',user,when),different=structuredClone(same[2]);
 different.payload.info.last_token_usage.cached_input_tokens=0;
 lines(file,[...same,different]);
 check('AC-2 repeated checkpoint changed usage',run('codex').blockedBy.includes('conflict'));
 const before=cod('a',user,when-1000);
 const info=before[2].payload.info;
 info.total_token_usage={...info.last_token_usage,cache_write_input_tokens:0};
 const marker={type:'compacted',timestamp:iso(when-10)};
 const resized=structuredClone(before[2]);
 resized.timestamp=iso(when);
 resized.payload.info.last_token_usage={input_tokens:0,cached_input_tokens:0,cache_write_input_tokens:0,output_tokens:0,reasoning_output_tokens:0,total_tokens:64};
 lines(file,[...before,marker,before[1],resized]);
 const after=run('codex');
 check('AC-2 compaction context size is not spend',after.contextUpdates===1&&!after.blockedBy.length&&after.total.records===1&&after.total.usd===0.00442);
 lines(file,[...before,resized]);
 check('AC-2 missing compaction marker still conflicts',run('codex').blockedBy.includes('conflict'));
 const changed=structuredClone(resized);
 changed.payload.info.total_token_usage.cached_input_tokens--;
 lines(file,[...before,marker,changed]);
 check('AC-2 changed cumulative components still conflict',run('codex').blockedBy.includes('conflict'));
 lines(file,[...before,marker,different]);
 check('AC-2 nonzero usage after compaction still conflicts',run('codex').blockedBy.includes('conflict'));
 const privateModel=cod('a',user,when);
 privateModel[1].payload.model='gpt-6-private-canary';
 lines(file,privateModel);
 const hidden=run('codex');
 check('AC-4 unrecognized model is not echoed',hidden.blockedBy.includes('unpriced')&&!JSON.stringify(hidden).includes('private-canary'));
 lines(file,same);
 check('AC-3 decimal percentage',run('codex',snapshot('codex',0.25)).estimatedCycleUSD===1.768);
 check('AC-3 fully depleted',run('codex',snapshot('codex',100)).estimatedRemainingUSD===0);
 check('AC-3 zero usage',run('codex',snapshot('codex',0)).estimatedCycleUSD===null);
 check('AC-1 wrong email',run('codex',{...snapshot('codex'),accountEmail:'other@example.invalid'},[],true).error==='SNAPSHOT_ACCOUNT_MISMATCH');
 check('AC-1 missing 100% sample',run('codex',snapshot('codex'),['--require-full']).blockedBy.includes('MISSING_FULL_SAMPLE'));
 const stale=snapshot('codex');stale.updatedAt=iso(when-3600001);stale.windows[0].resetsAt=iso(reset-3600001);
 check('AC-3 stale',run('codex',stale).blockedBy.includes('STALE_SAMPLE'));
 const old=snapshot('codex');old.windows[0].resetsAt=iso(when);
 check('AC-1 boundary',run('codex',old,[],true).error==='SNAPSHOT_EXPIRED');
 check('AC-1 wrong pool',run('codex',snapshot('codex'),['--window','5h'],true).error==='SNAPSHOT_POOL_MISMATCH');
 const short=snapshot('codex');Object.assign(short.windows[0],{kind:'session',windowMinutes:300,resetsAt:iso(start+18000000)});
 check('AC-1 five hours',run('codex',short,['--window','5h']).quota.start===iso(start));
 write(path('.claude.json'),{oauthAccount:{emailAddress:email,accountUuid:user,organizationUuid:org}});
 const owner={type:'session-owner',accountUuid:user,organizationUuid:org,sessionId:'session'};
 const event={type:'assistant',sessionId:'session',requestId:'r',timestamp:iso(when),message:{model:'claude-opus-5-5',id:'m',content:'PRIVATE_TEXT SECRET_VALUE',usage:{input_tokens:100,output_tokens:50,cache_read_input_tokens:200,cache_creation_input_tokens:30,cache_creation:{ephemeral_5m_input_tokens:10,ephemeral_1h_input_tokens:20}}}};
 const cf=path('.claude/projects/session.jsonl');
 lines(cf,[owner,event,event,{...owner,organizationUuid:'other'},{...event,requestId:'other'}]);
 r=run('claude');
 check('AC-2 duplicate request and org switch',r.total.records===1&&r.duplicates===1);
 check('AC-2 write TTL',r.total.usd===0.00165&&r.total.writeLong===20);
 const copy={...event,requestId:undefined};
 for(const pair of [[event,copy],[copy,event]]){
  lines(cf,[owner,...pair]);
  const d=run('claude');
  check('AC-2 missing request on either copy',d.total.records===1&&d.duplicates===1&&d.total.usd===0.00165&&!d.blockedBy.length);
 }
 lines(cf,[owner,event,{...event,requestId:'another'}]);
 check('AC-2 conflicting request id for one message',run('claude').blockedBy.includes('conflict'));
 const childFile=path('.claude/projects/session/subagents/child.jsonl');
 const childEvent={...event,requestId:'child-request',sessionId:'child'};
 lines(cf,[owner,event]);
 lines(childFile,[childEvent]);
 check('AC-2 child reuses parent message with competing request',run('claude').blockedBy.includes('conflict'));
 lines(childFile,[{...childEvent,message:{...event.message,id:'child-message'}}]);
 const inherited=run('claude');
 check('AC-1 unique parent child attribution',inherited.total.records===2&&inherited.total.usd===0.0033&&!inherited.blockedBy.length);
 lines(cf,[owner,event,{...owner,organizationUuid:'other'}]);
 check('AC-1 ambiguous parent child attribution',run('claude').blockedBy.includes('unknown'));
 lines(childFile,[]);
 const paid={...event,requestId:'paid',message:{...event.message,id:'paid',usage:{...event.message.usage,fallback_credit:true}}};
 lines(cf,[owner,event,paid]);
 const extra=run('claude');
 check('AC-1 paid usage excluded from pool',extra.total.records===1&&extra.total.usd===0.00165&&extra.blockedBy.includes('otherPool')&&extra.estimatedCycleUSD===null);
 const clash=snapshot('claude');clash.organizationId='other';
 check('AC-1 organization isolation',run('claude',clash,[],true).error==='SNAPSHOT_ACCOUNT_MISMATCH');
 lines(cf,[owner,event,{...event,message:{...event.message,usage:{...event.message.usage,output_tokens:100}}}]);
 check('AC-2 conflicting duplicate',run('claude').blockedBy.includes('conflict'));
 lines(cf,[event]);check('AC-3 unknown owner',run('claude').blockedBy.includes('unknown'));
 lines(cf,[owner,{...event,message:{...event.message,model:'claude-opus-99'}}]);
 check('AC-3 missing price',run('claude').blockedBy.includes('unpriced'));
 lines(cf,[owner,event]);fs.mkdirSync(path('tm'));
 const db=new DatabaseSync(path('tm/limits-history.sqlite'));
 db.exec('create table streams(id text,account text);create table runs(stream text,at integer,until integer,value real,reset integer,unit text)');
 const accountKey=mod('hashKey').hashKey('claude-account','account:'+user+':organization:'+org);
 const k=mod('../electron/limits/historyIdentity').historyAccountKey({provider:'claude',accountKey,accountEmail:email});
 const key=mod('limits/usageItems').limitWindowKey({kind:'weekly',windowMinutes:10080});
 const id=digest(['account-v2',k,key,'pp']);
 db.prepare('insert into streams values(?,?)').run(id,digest(['account-v2',k]));
 for(const [t,u] of [[start,0],[when,25]])db.prepare('insert into runs values(?,?,?,?,?,?)').run(id,t,t,u,reset,'pp');
 db.close();r=run('claude',null);
 check('AC-5 TM bound stream',r.quota.source==='Token Monitor history'&&r.quota.baseline==='observed'&&r.estimatedCycleUSD===0.0066);
 const historyDb=new DatabaseSync(path('tm/limits-history.sqlite'));
 function streamTest(samples,snap=null){
  historyDb.exec('DELETE FROM runs');
  const insert=historyDb.prepare('INSERT INTO runs VALUES(?,?,?,?,?,?)');
  for(const [t,u,end=reset] of samples)insert.run(id,t,t,u,end,'pp');
  return run('claude',snap,['--require-full'])
 }
 for(const [label,points,snap] of [
  ['same time',[[start,0],[when,25],[when,50]]],
  ['reverse order',[[start,0],[when,50],[when,25]]],
  ['ambiguous baseline',[[start,25],[start,0],[when,25]]],
  ['imported usage',[[start,0],[when,25]],snapshot('claude',55)],
  ['imported reset',[[start,0],[when,25,reset-30000]],snapshot('claude',55)]
 ]){
  const x=streamTest(points,snap);
  check('AC-1 conflicting '+label,x.blockedBy.includes('conflict')&&x.estimatedCycleUSD===null&&x.total.usd===0.00165);
  if(label==='ambiguous baseline')check('AC-1 disputed baseline cannot prove full',x.quota.firstUsed===null&&!x.quota.zeroUsedSeen);
  else check('AC-1 disputed reading does not erase prior full sample',x.quota.used===null&&x.quota.remainingPercent===null&&x.quota.reversals===null&&x.quota.zeroUsedSeen)
 }
 check('AC-1 repeated matching samples',streamTest([[start,0],[when,25],[when,25]]).estimatedCycleUSD===0.0066);
 check('AC-1 unrelated cycle ignored',streamTest([[start-1000,80,start],[start,0],[when,25]]).estimatedCycleUSD===0.0066);
 const earlier=streamTest([[start,0],[when-1,15],[when,25]],{...snapshot('claude',15),updatedAt:iso(when-1)});
 check('AC-1 later data cannot invalidate earlier snapshot',earlier.quota.used===15&&earlier.quota.zeroUsedSeen&&!earlier.issues.conflict);
 historyDb.close();
 write(path('other-orca/agy-sessions/probe/conversations/probe.db'),'synthetic invalid database');
 fakeAgy();r=run('agy');
 check('AC-4/5 isolated home ignores host ACP directories',r.issues.unreadable===0&&r.issues.unknown===0&&!r.blockedBy.length);
 check('AC-1/2 agy completion time and checkpoint',r.checkpoints===1&&r.total.records===2&&r.total.thinking===60&&r.total.usd===0.00288);
 const tr=path('.gemini/antigravity-cli/brain/local/a/b/transcript_full.jsonl');
 const modelLine=JSON.parse(fs.readFileSync(tr,'utf8'));
 lines(tr,[modelLine,{...modelLine,model:'gemini-4-neon'},{...modelLine,step_index:2}]);
 check('AC-2 competing labels on one step',run('agy').blockedBy.includes('conflict'));
 lines(tr,[modelLine]);
 check('AC-1 no cross-cycle baseline',!windowOf([[start-1,45,start]],604800000,when,'x'));
 const prices=JSON.parse(fs.readFileSync(new URL('./references/prices.json',import.meta.url)));
 let seed=87,verified=0;
 const rand=n=>{seed=(seed*16807)%2147483647;return seed%n};
 const models=Object.keys(prices.rates);
 const win=windowOf([[start,0,reset],[when,25,reset]],604800000,when,'test');
 for(let i=0;i<2000;i++){
  const model=models[i%models.length],card=prices.rates[model];
  const v=card.base.map(n=>n==null?0:rand(150000));
  const [input,read,short,long,output]=v;
  const rates=card.above&&input+read+short+long>card.above?card.long:card.base;
  const nanoUSD=v.reduce((s,n,k)=>s+BigInt(n)*BigInt(Math.round(rates[k]*1000)),0n);
  const close=(n,m)=>n!==null&&Math.abs(n-Number(nanoUSD)*m/1e9)<5.001e-9;
  const x={t:when,id:'1',session:'s',model,owner:'target',input,read,short,long,output,think:rand(output+1)};
  const data=[x,x,{...x,t:when+1,id:'2'},{...x,t:start-1,id:'3'},{...x,owner:'other',id:'4'}];
  const sums=tally({win,bound:true,strictStart:true,asOf:when,maxAge:3600000,issues:{invalid:0,unpriced:0,conflict:0}},data,prices);
  if(sums.total.records===1&&sums.duplicates===1&&close(sums.total.usd,1)&&close(sums.estimatedCycleUSD,4)&&close(sums.estimatedRemainingUSD,3))verified++
 }
 check('AC-2/3 integer cost and cycle projection',verified===2000);
 console.log('Integer cost cases '+verified+'/2000');
 const badFile=path('invalid-date.json');
 write(badFile,{...prices,date:'private-canary'});
 const badDate=run('codex',snapshot('codex'),['--prices',badFile]);
 check('AC-4 invalid date stays private',badDate.blockedBy.includes('VERIFY_PRICES')&&!JSON.stringify(badDate).includes('private-canary'));
 const row=(provider,plan,week,fee)=>({plan,result:{provider,pool:provider==='antigravity'?'gemini-weekly':'weekly',
  subscription:{plan,monthlyUSD:fee},accountRef:digest([provider,org,user]),priceId:digest(prices.rates),
  account:email,priceDate:prices.date,quota:{used:50},estimatedCycleUSD:week,blockedBy:[]}});
 const a=row('claude','claude-pro',10.1234,20),b=row('codex','codex-pro-200',30.0012,200),c=row('antigravity','agy-ultra-20x',59.8754,200);
 c.result.models=[{model:'gemini-4-carbon-medium',usd:12},{model:'gemini-4-carbon-high',usd:8},{model:'gemini-4-neon',usd:5}];
 c.result.total={usd:25};
 const report=items=>render(items,prices,when);
 const output=report([a,b,c]);
 check('AC-6 totals use unrounded weekly amounts',output.includes('$420.00 | $100.00 | $435.00 | 1.04×')&&output.includes('$44.04 | 2.20×'));
 check('AC-6 annual 52.2 weeks',output.includes('$5,040.00 | $5,220.00 | 1.04×'));
 check('AC-6 monthly and annual labels',output.includes('4.35 周')&&output.includes('52.2 周'));
 check('AC-6 monthly example',report([{...c,result:{...c.result,estimatedCycleUSD:2190}}]).includes('$9,526.50 | 47.63×'));
 check('AC-6 local Ultra price',output.includes('Antigravity Ultra 20x | $200.00')&&output.includes('Antigravity Ultra 20x（本机配置）'));
 check('AC-6 no private fields',!output.includes(email));
 check('AC-6 no fee',report([{...b,monthlyUSD:null}]).includes('— | $30.00 | $130.51 | —'));
 check('AC-6 zero fee',report([{...b,monthlyUSD:0}]).includes('$0.00 | $30.00 | $130.51 | —'));
 check('AC-6 blocked sum',report([a,{...b,result:{...b.result,blockedBy:['unknown']}}]).includes('**合计** | $220.00 | — | — | —'));
 const rejects=(label,fn,code)=>{let actual;try{fn()}catch(e){actual=e.message}check(label,actual===code)};
 rejects('AC-6 duplicate',()=>report([a,a]),'DUPLICATE_ACCOUNT');
 rejects('AC-6 slot cannot bypass duplicate guard',()=>report([a,{...a,slot:2}]),'DUPLICATE_ACCOUNT');
 rejects('AC-6 no guessing',()=>report([{result:{...b.result,accountRef:null}}]),'MISSING_ACCOUNT_REF');
 check('AC-6 no local price without matching account',report([{...c,result:{...c.result,subscription:undefined}}]).includes('Ultra 20x | — | $59.88'));
 check('AC-6 fee override',report([{...a,monthlyUSD:10}]).includes('Claude Pro | $10.00 | $10.12'));
 const mixed=report([a,{result:{error:'NO_CURRENT_WINDOW',provider:'codex'}},{result:{error:email}}]);
 check('AC-6 partial failure',mixed.includes('Claude Pro | $20.00')&&mixed.includes('Codex（缺失）')&&mixed.includes('NO_CURRENT_WINDOW')&&mixed.includes('**合计** | — | — | — | —')&&!mixed.includes(email));
 check('AC-7 same date changed rates',report([{result:{...c.result,priceId:digest([])}}]).includes('价表不一致'));
 rejects('AC-6 wrong plan',()=>report([{...a,plan:b.plan}]),'PLAN_MISMATCH');
 rejects('AC-6 wrong window',()=>report([{...a,result:{...a.result,pool:'session'}}]),'WEEKLY_ONLY');
 rejects('AC-7 expired rates',()=>render([],prices,Date.parse(prices.validUntil)),'VERIFY_PRICES');
 check('AC-7 fixed model table',report([]).includes('GPT-6.3 Astra ＞272,000 | $16.00')&&output.includes('Gemini Helium | $1.50 | $0.075 | — | — | $7.50 | 0.375×'));
 check('AC-7 carbon weight excluded',output.includes('Gemini Carbon | $4.00 | $0.20 | — | — | $20.00 | 1.00×')&&output.includes('80.00%')&&output.includes('$59.88 | $260.46'));
 check('AC-7 unpriced suppression',!report([{...c,result:{...c.result,issues:{unpriced:1}}}]).includes('80.00%'));
 check('AC-7 incomplete attribution suppresses share',!report([{...c,result:{...c.result,issues:{unknown:1},blockedBy:['unknown']}}]).includes('80.00%'));
 check('AC-7 integration with agy',report([{plan:c.plan,result:r}]).includes('100.00%'));
 const stream={source:'Orca',points:[0,1,1,0,3,4,5,6].map((u,i)=>[i,u])};
 const sample=(t,model='neon')=>({t,key:'gemini-4-'+model,usd:0.1});
 const obs=observeGemini(stream,[sample(0,'carbon'),sample(1),sample(2),sample(3),sample(3.5),sample(4,'carbon'),sample(6,'hydrogen'),sample(7,'carbon'),sample(8)]);
 check('AC-8 open left closed right, no cherry picking',obs.neon.records===3&&obs.neon.reversals===1&&obs.neon.flat===1&&obs.neon.netPoints===0&&obs.neon.usd===0.3);
 check('AC-8 mixed empty and other intervals',obs.mixed===1&&obs.empty===1&&obs.other===1&&obs.carbon.records===1);
 check('AC-8 ambiguous samples',observeGemini({points:[[0,1],[0,2],[1,3]]},[])===null);
 check('AC-8 no comparison from one sample',observeGemini({points:[[0,1]]},[])===null);
 const withObs=report([{...c,result:{...c.result,observation:obs}}]);
 const malformed=structuredClone(obs);
 malformed.neon.records='private-canary';
 rejects('AC-4 reject unexpected observation text',()=>report([{...c,result:{...c.result,observation:malformed}}]),'BAD_OBSERVATION');
 const load=name=>JSON.parse(fs.readFileSync(new URL(name,import.meta.url)));
 const cases={partial:mixed,weekly:output,prices:report([]),neon:withObs};
 for(const test of load('output-evals.json').evals){
  check('output '+test.name,test.assertions.every(s=>cases[test.name].includes(s)));
 }
 const skill=fs.readFileSync(new URL('SKILL.md',import.meta.url),'utf8');
 const names=skill.match(/^description: (.+)$/m)[1].split(' / ');
 const queries=load('trigger-evals.json').queries;
 const matches=queries.filter(q=>{
  const words=q.text.split(/[\s$/]+/);
  return names.some(n=>words.includes(n))===q.should_trigger
 }).length;
 check('static trigger names',matches===queries.length);
 console.log('Static name cases '+matches+'/'+queries.length+', model probes 0');
 check('AC-6 fallback price',report([{plan:a.plan,result:{...a.result,subscription:undefined}}]).includes('公开月价'));
 write(path('report-test-prices.json'),{...prices,validUntil:'2099-01-01'});
 const child=execFileSync(process.execPath,[...readOnly,join(import.meta.dirname,'scripts/report.mjs')],{
  input:JSON.stringify([a,{result:{error:'ACCOUNT_NOT_FOUND',provider:'codex'}}]),encoding:'utf8',stdio:['pipe','pipe','pipe'],
  env:{...sandboxEnv,TOKEN_MONITOR_PRICES:path('report-test-prices.json')}
 });
 check('CLI partial report',child.includes('Claude Pro | $20.00')&&child.includes('ACCOUNT_NOT_FOUND')&&!child.includes(email));
 check('AC-8 observable net and cost shares only',withObs.includes('Neon 20.00%')&&withObs.includes('Neon | 3 | 3 | $0.30 | 0 | 1 | 1')&&!withObs.includes('固定额外扣额 3×'));
 const ctx={provider:'antigravity',accountKey:mod('hashKey').hashKey('antigravity',email),kind:'weekly'};
 const ref=accountRef(ctx),dir=path('.config/token-monitor-skill');
 const opts={plan:'agy-ultra-20x',monthlyUSD:111,history:true};
 write(join(dir,'settings.json'),{accounts:{[ref]:opts}});
 const replay=run('agy');
 check('AC-9 settings matched, replay read-only',replay.subscription.monthlyUSD===111&&!fs.existsSync(join(dir,'cycles.sqlite')));
 const local=localSettings(root);
 const observe=(n,at,used,blockedBy=[])=>enrich({...r,quota:{...r.quota,at:iso(when+n*604800000+at),start:iso(start+n*604800000),reset:iso(reset+n*604800000),used,zeroUsedSeen:true},blockedBy},ctx,local,true);
 check('AC-9 no blocked history',!observe(0,0,2,['unknown']).history&&!fs.existsSync(join(dir,'cycles.sqlite')));
 observe(0,0,10);observe(0,500,20);observe(0,500,20);observe(0,100,11);
 const next=observe(1,0,4);
 check('AC-9 one latest snapshot per reset',next.history.length===1&&next.history[0].used===20&&next.history[0].models[0].records===2);
 check('AC-9 separation',!enrich({...r},{...ctx,accountKey:'OTHER'},local,true).subscription);
 check('AC-9 no raw evidence in history',![email,root,'PRIVATE_TEXT','SECRET_VALUE'].some(v=>fs.readFileSync(join(dir,'cycles.sqlite')).includes(v)));
 check('AC-9 historical rendering',report([{result:next}]).includes('20.00%')&&!report([{result:next}]).includes(ref));
 console.log('Checks '+total+', failed '+failed);process.exitCode=failed?1:0
}finally{
 if(dirnameSafe(root))fs.rmSync(root,{recursive:true,force:true})
}
function dirnameSafe(p){return resolve(p,'..')===resolve(tmpdir())&&/^token-monitor-test-[A-Za-z0-9]+$/.test(p.split(/[\\/]/).at(-1))}
