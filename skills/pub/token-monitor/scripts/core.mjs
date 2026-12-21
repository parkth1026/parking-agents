import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
export const json=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''));
export const list=p=>fs.existsSync(p)?fs.readdirSync(p).map(f=>join(p,f)):[];
export const check=(ok,code)=>{if(!ok)throw new Error(code)};
export const iso=n=>new Date(n).toISOString();
export function query(file,sql,args,fn){
 const db=new DatabaseSync(file,{readOnly:true});
 try {for(const r of db.prepare(sql).iterate(...args))fn(r)}finally{db.close()}
}
export const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export function monitorHistory(ctx){
 const {tm,tmHome,accountKey,provider,minutes,kind}=ctx;
 const path=join(tmHome,'limits-history.sqlite');
 if(!fs.existsSync(path)||!accountKey)return [];
 const {historyAccountKey}=tm('../electron/limits/historyIdentity');
 const {limitWindowKey}=tm('limits/usageItems');
 const k=historyAccountKey({provider,accountKey,accountEmail:ctx.email});
 const a=digest(['account-v2',k]);
 const window={kind,windowMinutes:minutes};
 if(provider==='codex')window.limitId='codex';
 if(provider==='antigravity')window.label=ctx.label;
 if(provider==='antigravity'&&!window.label)return [];
 const s=digest(['account-v2',k,limitWindowKey(window),'pp']);
 const pts=[];
 query(path,'SELECT r.at,r.until,r.value,r.reset FROM runs r JOIN streams s ON r.stream=s.id WHERE s.account=? AND s.id=? AND r.unit=? AND r.reset IS NOT NULL ORDER BY r.at',[a,s,'pp'],r=>{
  for(const t of new Set([r.at,r.until]))if(t)pts.push([t,r.value,r.reset])
 });
 return pts
}
export function archive(ctx){
 const file=join(ctx.tmHome,'session-usage-archive.sqlite');
 if(!fs.existsSync(file))return null;
 const ids=new Set();
 query(file,"SELECT coalesce(json_extract(entry_json,'$.periods.allTime.nativeSessionId'), json_extract(entry_json,'$.sessionId')) AS id FROM sessions WHERE json_extract(entry_json,'$.client')=?",[ctx.provider],r=>ids.add(r.id));
 return ids
}
export function windowOf(points,duration,asOf,source){
 const valid=points.filter(([t])=>Number.isFinite(t)&&t<=asOf).sort((a,b)=>a[0]-b[0]);
 if(!valid.length)return;
 const [at,used,reset]=valid.at(-1);
 if(!(reset>asOf))return;
 check(Number.isFinite(used)&&used>=0&&used<=100&&Number.isSafeInteger(reset),'BAD_QUOTA');
 const start=reset-duration;
 check(start<=at,'BAD_WINDOW');
 const samples=valid.filter(([t,,r])=>t>=start&&r===reset);
 return {source,start,at,used,reset,points:samples.length,firstSample:iso(samples[0][0]),firstUsed:samples[0][1],baseline:samples.some(([t,u])=>t===start&&u===0)?'observed':'inferred',
  zeroUsedSeen:samples.some(([,u])=>u===0),reversals:samples.filter(([,u],i)=>i&&u<samples[i-1][1]).length}
}
export function auditReadings(win,streams,issues){
 const byTime=new Map(),fullTimes=new Set();
 for(const points of streams){
  for(const [t,u,reset] of points){
   if(!Number.isFinite(t)||t<win.start||t>win.at||reset<=win.start)continue;
   if(!Number.isSafeInteger(reset)||Math.abs(reset-win.reset)>1000||
      !Number.isFinite(u)||u<0||u>100||(byTime.has(t)&&byTime.get(t)!==u)){
    issues.conflict++;
    byTime.set(t,null);
   }else{
    byTime.set(t,u);
    if(reset===win.reset&&u===0)fullTimes.add(t)
   }
  }
 }
 if(byTime.get(win.at)===null)win.used=null;
 if(byTime.get(Date.parse(win.firstSample))===null)win.firstUsed=null;
 if(issues.conflict){
  win.reversals=null;
  win.zeroUsedSeen=win.zeroUsedSeen&&[...fullTimes].some(t=>byTime.get(t)===0);
  if(byTime.get(win.start)===null)win.baseline='conflict'
 }
}
export function priceKey(model){
 return model.replace(/^(gemini-4-\w+|gemini-helium)-(low|medium|high|xhigh)$/,'$1')
}
export function observeGemini({source,points},events){
 const unique=new Map();
 for(const [t,u] of points){
  if(!Number.isFinite(u)||u<0||u>100||(unique.has(t)&&unique.get(t)!==u))return null;
  unique.set(t,u)
 }
 const samples=[...unique].sort((a,b)=>a[0]-b[0]);
 if(samples.length<2)return null;
 const stats=()=>({intervals:0,records:0,usd:0,netPoints:0,flat:0,reversals:0});
 const result={source,first:iso(samples[0][0]),last:iso(samples.at(-1)[0]),samples:samples.length,
  integers:samples.every(([,u])=>Number.isInteger(u)),mixed:0,empty:0,other:0,neon:stats(),carbon:stats()};
 events.sort((a,b)=>a.t-b.t);
 let j=0;
 while(j<events.length && events[j].t<=samples[0][0])j++;
 for(let i=1;i<samples.length;i++){
  const [end,used]=samples[i],delta=used-samples[i-1][1];
  const begin=j,models=new Set();
  let cost=0;
  while(j<events.length && events[j].t<=end){
   const e=events[j++];models.add(e.key);cost+=e.usd
  }
  if(!models.size){result.empty++;continue}
  if(models.size>1){result.mixed++;continue}
  const key=models.values().next().value;
  const row=key==='gemini-4-neon'?result.neon:key==='gemini-4-carbon'?result.carbon:null;
  if(!row){result.other++;continue}
  row.intervals++;row.records+=j-begin;row.usd+=cost;row.netPoints+=delta;
  if(delta===0)row.flat++;
  if(delta<0)row.reversals++;
 }
 for(const row of [result.neon,result.carbon]){
  row.usd=Number(row.usd.toFixed(8));row.netPoints=Number(row.netPoints.toFixed(8))
 }
 return result
}
export function tally(ctx,items,prices){
 const events=[];
 const {win,issues}=ctx,seen=new Map(),sessions=new Set(),models=new Map();
 let duplicate=0,archived=0,checkpoints=0;
 for(const x of items){
  if(!Number.isFinite(x.t)){issues.badTime++;continue}
  if(x.t<win.start||x.t>win.at)continue;
  if(!x.owner){issues.unknown++;continue}
  if(x.owner!=='target')continue;
  if(!x.id||!x.session){issues.invalid++;continue}
  const sig=JSON.stringify([x.model,x.input,x.read,x.short,x.long,x.output,x.think,!!x.unknownWrite]);
  const prior=seen.get(x.id);
  if(prior){
   if(sig!==prior.sig||(prior.requestId&&x.requestId&&prior.requestId!==x.requestId))issues.conflict++;
   else duplicate++;
   prior.requestId ||= x.requestId;
   continue
  }
  seen.set(x.id,{sig,requestId:x.requestId});
  const model=typeof x.model==='string'&&x.model.length<=48&&/^(?:gpt-\d+(?:\.\d+)?(?:-(?:astra|sol|terra|luna|mini|nano|codex))?|o[134](?:-mini)?|claude-(?:opus|sonnet|haiku|fable)-\d+(?:[.-]\d+)*|gemini-(?:4-(?:carbon|neon|hydrogen|helium)|helium)(?:-(?:low|medium|high|xhigh))?)$/.test(x.model)?x.model:'unknown';
  const vals=[x.input,x.read,x.short,x.long,x.output,x.think??0];
  if(!vals.every(v=>Number.isSafeInteger(v)&&v>=0)||vals[5]>x.output){issues.invalid++;continue}
  sessions.add(x.session);
  if(ctx.arch?.has(x.session))archived++;
  if(x.checkpoint)checkpoints++;
  if(!models.has(model))models.set(model,{model,records:0,input:0,cacheRead:0,writeShort:0,writeLong:0,output:0,thinking:0,usd:0});
  const row=models.get(model);
  row.records++;
  ['input','cacheRead','writeShort','writeLong','output','thinking'].forEach((k,i)=>row[k]+=vals[i]);
  const key=priceKey(model);
  const card=model==='unknown'?null:prices.rates[key];
  const rates=card&&(card.above!=null&&x.input+x.read+x.short+x.long>card.above?card.long:card.base);
  if(!rates||x.unknownWrite||!vals.slice(0,5).every((n,i)=>!n||Number.isFinite(rates[i])&&rates[i]>=0)){
   row.usd=null;issues.unpriced++;continue
  }
  const usd=vals.slice(0,5).reduce((sum,n,i)=>sum+(n?n*rates[i]:0),0)/1e6;
  if(row.usd!==null)row.usd+=usd;
  if(ctx.observation)events.push({t:x.t,key,usd});
 }
 const rows=[...models.values()].sort((a,b)=>b.records-a.records);
 const total={};
 for(const k of ['records','input','cacheRead','writeShort','writeLong','output','thinking','usd'])total[k]=rows.some(r=>r[k]===null)?null:rows.reduce((sum,r)=>sum+r[k],0);
 const money=n=>n==null?null:Number(n.toFixed(8));
 const reasons=Object.keys(issues).filter(k=>issues[k]);
 if(!total.records)reasons.push('NO_RECORDS');
 if(ctx.strictStart&&!win.zeroUsedSeen)reasons.push('MISSING_FULL_SAMPLE');
 if(win.used===0)reasons.push('NO_DEPLETION');
 if(win.at<ctx.asOf-ctx.maxAge)reasons.push('STALE_SAMPLE');
 if(!ctx.bound)reasons.push('UNBOUND_ACCOUNT');
 const priceDate=typeof prices.date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(prices.date)?prices.date:null;
 if(!priceDate||!(Date.parse(priceDate)<=ctx.asOf && ctx.asOf<Date.parse(prices.validUntil)))reasons.push('VERIFY_PRICES');
 const full=reasons.length?null:total.usd*100/win.used;
 const remaining=full==null?null:full-total.usd;
 for(const row of [...rows,total])row.usd=money(row.usd);
 return {provider:ctx.provider,account:'[REDACTED]',pool:ctx.pool,quota:{...win,start:iso(win.start),at:iso(win.at),reset:iso(win.reset),remainingPercent:win.used==null?null:money(100-win.used)},
  matchingResetEvents:ctx.aligned??null,quotaBinding:ctx.binding,attribution:ctx.evidence,priceDate,tokenMonitor:{archiveMatchRecords:ctx.arch?archived:null,historyPoints:ctx.historyCount},
  ...(ctx.observation?{observation:reasons.length?null:observeGemini(ctx.observation,events)}:{}),
  ...(ctx.provider==='codex'?{contextUpdates:ctx.contextUpdates??0}:{}),
  sessions:sessions.size,duplicates:duplicate,checkpoints,issues,models:rows,total,blockedBy:reasons,estimatedCycleUSD:money(full),estimatedRemainingUSD:money(remaining)}
}
