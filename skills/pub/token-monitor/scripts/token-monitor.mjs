import {createRequire} from 'node:module';
import fs from 'node:fs';
import {join,resolve} from 'node:path';
import {homedir} from 'node:os';
import {parseArgs} from 'node:util';
import {check,json,archive,monitorHistory,windowOf,auditReadings,tally,digest} from './core.mjs';
import {localSettings,enrich} from './local.mjs';
import {select,nativeRows} from './clients.mjs';
import {agyRows,liveAgy,agyHistory} from './agy.mjs';
const require=createRequire(import.meta.url);
const failure={};
function run(){
 const {values:a}=parseArgs({options:{...Object.fromEntries(['provider','monitor','home','window','prices','as-of','tm-home','orca','snapshot'].map(k=>[k,{type:'string'}])),'require-full':{type:'boolean'},'no-history':{type:'boolean'},live:{type:'boolean'},stdin:{type:'boolean'}}});
 const provider=a.provider==='agy'?'antigravity':a.provider;
 check(['antigravity','codex','claude'].includes(provider),'BAD_PROVIDER');
 const agy=provider==='antigravity',weekly=(a.window??'weekly')==='weekly';
 check(weekly||a.window==='5h','BAD_WINDOW');
 failure.provider=provider;
 failure.pool=agy?(weekly?'gemini-weekly':'gemini-5h'):(weekly?'weekly':'session');
 const input=a.stdin?JSON.parse(fs.readFileSync(0,'utf8').replace(/^\uFEFF/,'')):{};
 const home=resolve(a.home||homedir()),env=a.home?{}:process.env;
 const local=localSettings(home);
 a.monitor ||= env.TOKEN_MONITOR_ROOT;
 const app=env.APPDATA||join(home,process.platform==='darwin'?'Library/Application Support':'.config');
 check(a.monitor&&fs.existsSync(join(a.monitor,'src/shared/limits/usageItems.js')),'TOKEN_MONITOR_REQUIRED');
 const tm=name=>{
  const path=resolve(a.monitor,'src/shared',name+'.js');
  check(fs.existsSync(path),'TOKEN_MONITOR_INCOMPATIBLE');
  return require(path)
 };
 const required=agy?['hashKey','providers/antigravity/acpPaths']:provider==='claude'?['hashKey','providers/claude/paths']:['providers/codex/auth','providers/codex/localUsageStore'];
 for(const name of required)tm(name);
 const ctx={strictStart:a['require-full'],home,isolated:!!a.home,provider,tm,minutes:weekly?10080:300,kind:weekly?'weekly':'session',pool:failure.pool,
  tmHome:a['tm-home']||join(app,'Token Monitor'),orca:a.orca||env.ORCA_USER_DATA_PATH||join(app,'orca'),
  codexHome:env.CODEX_HOME||join(home,'.codex'),claudeHome:env.CLAUDE_CONFIG_DIR||join(home,'.claude'),
  asOf:a['as-of']?Date.parse(a['as-of']):Date.now(),maxAge:3600000,
  email:input.email?.trim().toLowerCase(),scope:input.scope,
  issues:{unknown:0,conflict:0,invalid:0,unreadable:0,badTime:0,unpriced:0,otherPool:0}};
 check(Number.isFinite(ctx.asOf)&&ctx.asOf<=Date.now()+1000,'BAD_DATE');
 check(!a.live||(agy&&!a.home&&!a['as-of']&&!a.snapshot&&!input.snapshot),'BAD_LIVE');
 if(!agy){select(ctx);ctx.aliases=ctx.profiles.filter(p=>p.accountKey===ctx.accountKey&&p.user===ctx.user)}
 const live=a.live?liveAgy(ctx):null;
 if(agy){
  check(ctx.email,'EMAIL_REQUIRED');
  ctx.accountKey=tm('hashKey').hashKey('antigravity',ctx.email);
  ctx.label=weekly?'Gemini weekly':'Gemini 5-hour'
 }
 const duration=ctx.minutes*60000;
 ctx.arch=archive(ctx);
 const hist=monitorHistory(ctx);

 const candidates=[];
 const orcaFile=join(ctx.orca,'orca-usage-readings.json');
 const series=fs.existsSync(orcaFile)?json(orcaFile).series:{};
 const matched=agy?agyHistory(ctx,series,duration):[];
 function add(pts,label,bound=true){
  const win=windowOf(pts,duration,ctx.asOf,label);
  if(win)candidates.push({win,bound,pts})
 }
 const snap=a.snapshot?json(a.snapshot):input.snapshot;
 if(snap){
  const matches=(snap.providers||[snap]).filter(p=>{
   if(p.provider!==provider||p.accountEmail?.trim().toLowerCase()!==ctx.email)return false;
   if(agy)return true;
   const scope=provider==='claude'?p.organizationId:p.providerAccountId;
   if(scope&&scope!==ctx.account||p.accountKey&&p.accountKey!==ctx.accountKey)return false;
   return Boolean(scope||p.accountKey)
  });
  check(matches.length===1,'SNAPSHOT_ACCOUNT_MISMATCH');
  const p=matches[0];
  check(!p.status||['ok','success','available'].includes(p.status),'BAD_STATUS');
  const windows=p.windows.filter(w=>w.kind===ctx.kind&&w.windowMinutes===ctx.minutes&&!w.additional&&!w.metric&&
   (agy?w.limitId===ctx.pool||(!w.limitId&&w.label===ctx.label):!w.limitId||w.limitId===(provider==='codex'?'codex':weekly?'seven_day':'five_hour')));
  check(windows.length===1,'SNAPSHOT_POOL_MISMATCH');
  const w=windows[0];
  add([[Date.parse(p.updatedAt??p.fetchedAt??p.observedAt),w.usedPercent,Date.parse(w.resetsAt)]],'Imported snapshot');
  check(candidates.length===1,'SNAPSHOT_EXPIRED')
 }else if(live){
  add([live],'agy usage')
 }else{
  add(hist,'Token Monitor history');
  if(agy){
   for(const points of matched)add(points,'Orca agy log')
  }else{
   for(const alias of ctx.aliases){
    if(alias.profile==='active')continue;
    const row=series['local|'+provider+'|'+alias.profile+'|'+ctx.pool];
    if(row?.windowMinutes!==ctx.minutes)continue;
    const points=row.points.map(([t,v,r])=>[t*1000,v,r*1000]);
    const profile=alias.profile!=='default';
    const identityFile=provider==='codex'?join(alias.dir,'auth.json'):fs.existsSync(join(alias.dir,'.claude.json'))?join(alias.dir,'.claude.json'):join(home,'.claude.json');
    const at=points.filter(p=>p[0]<=ctx.asOf).at(-1)?.[0];
    const stable=fs.statSync(identityFile).mtimeMs<=at;
    add(points,profile?'Orca profile':'Orca default',stable)
   }
  }
 }
 candidates.sort((a,b)=>Number(b.bound)-Number(a.bound)||b.win.at-a.win.at);
 check(candidates.length,'NO_CURRENT_WINDOW');
 ctx.win=candidates[0].win;
 ctx.bound=candidates[0].bound;
 const corroborating=[...hist,...matched.flat()].filter(([t,,reset])=>t>=ctx.win.start&&t<ctx.win.at&&reset===ctx.win.reset);
 if(ctx.win.source!=='Token Monitor history'&&corroborating.length){
  ctx.win.zeroUsedSeen ||= corroborating.some(([,u])=>u===0);
  if(corroborating.some(([t,u])=>t===ctx.win.start&&u===0))ctx.win.baseline='observed';
 }
 ctx.historyCount=hist.filter(([t,,reset])=>t>=ctx.win.start&&t<=ctx.win.at&&reset===ctx.win.reset).length;
 ctx.binding=ctx.win.source==='Orca agy log'?'unique authenticated log within 1s':ctx.win.source==='Orca default'?'default-profile inference':ctx.win.source==='Orca profile'?'profile mapping':ctx.win.source==='Imported snapshot'?'provided identity':'account match';
 const evidenceStreams=new Set([hist,...matched,candidates[0].pts,...candidates.filter(c=>c.bound).map(c=>c.pts)]);
 if(candidates.some(c=>c.bound&&Math.abs(c.win.reset-ctx.win.reset)>1000))ctx.issues.conflict++;
 auditReadings(ctx.win,evidenceStreams,ctx.issues);
 ctx.evidence=agy?'authenticated log interval':'codex'===provider?'creator user and workspace':'session owner and organization';
 const prices=json(a.prices||env.TOKEN_MONITOR_PRICES||new URL('../references/prices.json',import.meta.url));
 if(agy && weekly){
  const streams=[['Token Monitor',hist],...matched.map(p=>['Orca',p])];
  const samples=streams.map(([source,pts])=>({source,points:pts.filter(([t,,r])=>
   r===ctx.win.reset && t>=ctx.win.start && t<=ctx.win.at)}));
  ctx.observation=samples.sort((a,b)=>b.points.length-a.points.length)[0];
 }
 const result=tally(ctx,agy?agyRows(ctx):nativeRows(ctx),prices);
 result.priceId=digest(prices.rates);
 enrich(result,ctx,local,!a['no-history']&&!a['as-of']&&!snap);
 console.log(JSON.stringify(result,null,2))
}
try{run()}catch(e){
 const code=/^[A-Z][A-Z0-9_]{2,50}$/.test(e.message)?e.message:'READ_OR_SCHEMA_ERROR';
 console.log(JSON.stringify({...failure,error:code,estimatedCycleUSD:null}));process.exitCode=1
}
