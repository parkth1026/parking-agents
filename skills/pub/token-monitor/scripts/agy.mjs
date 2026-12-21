import fs from 'node:fs';
import {basename,dirname,join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {check,list,query} from './core.mjs';

function fields(bytes){
 const data=new Map();let i=0;
 function read(){
  let v=0;
  for(let shift=0;shift<=63&&i<bytes.length;shift+=7){
   const b=bytes[i++];v+=(b&127)*2**shift;
   if(b<128)return v
  }
  throw Error('BAD_PROTO')
 }
 while(i<bytes.length){
  const k=read(),wire=k%8,tag=Math.floor(k/8);
  if(!tag)throw Error('BAD_PROTO');
  if(!wire)data.set(tag,read());
  else{
   const n=wire===2?read():wire===1?8:wire===5?4:-1;
   check(n>=0&&i+n<=bytes.length,'BAD_PROTO');
   data.set(tag,Buffer.from(bytes.subarray(i,i+n)));i+=n
  }
 }
 return data
}
function authLog(f){
 let start=Infinity,stop=0,rpc=false;
 const actors=new Set();
 const year=new Date(fs.statSync(f).mtimeMs).getFullYear();
 for(const line of fs.readFileSync(f,'utf8').split(/\r?\n/)){
  const m=line.match(/^[IWEF](\d\d)(\d\d) (\d\d):(\d\d):(\d\d)\.(\d+)\s+\d+ ([\w.-]+\.go):\d+\] (.*)$/);
  if(!m)continue;
  const t=new Date(year,+m[1]-1,+m[2],+m[3],+m[4],+m[5],+m[6].slice(0,3)).getTime();
  stop=Math.max(stop,t);
  if(m[7]==='http_helpers.go'&&m[8].includes('streamGenerateContent'))rpc=true;
  if(m[7]==='server_oauth.go'&&/\bauthenticated\b/i.test(m[8])){
   const emails=m[8].toLowerCase().match(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/g);
   if(emails){for(const e of emails)actors.add(e);start=Math.min(start,t)}
  }
 }
 return {start,stop,rpc,actor:actors.size===1?[...actors][0]:null}
}
export function liveAgy(ctx){
 const before=Date.now(),dir=join(ctx.home,'.gemini','antigravity-cli','log');
 const r=JSON.parse(execFileSync('agy',['usage','--json'],{timeout:45000,env:{...process.env,AGY_CLI_DISABLE_AUTO_UPDATE:'true'},windowsHide:true,stdio:['ignore','pipe','pipe']}));
 const at=Date.now();
 const actors=list(dir).filter(p=>p.endsWith('.log')&&fs.statSync(p).mtimeMs>=before).map(authLog).filter(x=>x.start>=before&&x.start<=at&&!x.rpc);
 check(r.status==='SUCCESS'&&r.num_turns===0&&actors.length===1&&actors[0].actor&&(!ctx.email||ctx.email===actors[0].actor),'AGY_AUTH_MISMATCH');
 ctx.email=actors[0].actor;ctx.asOf=at;
 const matches=r.command.data.groups.flatMap(g=>g.buckets).filter(x=>x.id===ctx.pool);
 check(matches.length===1&&Number.isFinite(matches[0].remaining_fraction),'NO_BUCKET');
 ctx.label=ctx.kind==='weekly'?'Gemini weekly':'Gemini 5-hour';
 return [at,100*(1-matches[0].remaining_fraction),Date.parse(matches[0].reset_time)]
}
export function agyRows(ctx){
 const roots=['antigravity-cli','antigravity'].map(n=>join(ctx.home,'.gemini',n));
 const options=ctx.isolated?{homeDir:ctx.home,env:{},useEnvRoot:false}:{homeDir:ctx.home};
 roots.push(...ctx.tm('providers/antigravity/acpPaths').discoverAntigravityAcpPaths(options).map(p=>dirname(p)));
 const items=[],names=new Map();
 for(const dir of new Set(roots)){
  const logs=list(join(dir,'log')).filter(f=>f.endsWith('.log')&&fs.statSync(f).mtimeMs>=ctx.win.start).map(authLog);
  for(const f of list(join(dir,'conversations')).filter(f=>f.endsWith('.db'))){
   const session=basename(f,'.db');
   try{
    const current=[];
    query(f,'SELECT idx,step_type,metadata FROM steps WHERE step_type IN (15,23)',[],r=>{
     const d=fields(r.metadata);
     if(!d.has(9))return;
     const time=n=>{const stamp=fields(d.get(n));return stamp.get(1)*1000+(stamp.get(2)||0)/1e6};
     const start=time(1),t=d.has(8)?time(8):d.has(7)?time(7):start;
     if(t<ctx.win.start||t>ctx.win.at)return;
     const u=fields(d.get(9)),num=n=>u.get(n)??0;
     const active=logs.filter(l=>l.rpc&&l.start<=start&&start<l.stop+1);
     const who=active.length===1?active[0].actor:null;
     const owner=!who?null:who===ctx.email?'target':'other';
     const x={owner,t,session,idx:r.idx,mid:num(1),id:u.get(11)?.toString('hex'),checkpoint:r.step_type===23,input:num(2),read:num(5),short:num(4),long:0,output:Math.max(num(3),num(9)+num(10)),think:num(9)};
     if(x.input+x.read+x.short+x.output)current.push(x)
    });
    if(!current.length)continue;
    const indexed=new Map(current.map(x=>[x.idx,x]));
    for(const root of list(join(dir,'brain',session))){
     for(const folder of fs.statSync(root).isDirectory()?list(root):[]){
      const file=join(folder,'transcript_full.jsonl');
      if(!fs.existsSync(file))continue;
      for(const line of fs.readFileSync(file,'utf8').split('\n')){
       if(!line.includes('"model"'))continue;
       const v=JSON.parse(line),x=indexed.get(v.step_index);
       if(!x||x.owner!=='target'||!v.model)continue;
       if(x.model&&x.model!==v.model){ctx.issues.conflict++;x.model='unknown';continue}
       if(x.input!==(v.input_tokens??0)||x.read!==(v.cache_read_tokens??0)||x.output!==(v.output_tokens??0))ctx.issues.conflict++;
       x.model=v.model;
       if(!names.has(x.mid))names.set(x.mid,new Set());
       names.get(x.mid).add(v.model)
      }
     }
    }
    items.push(...current)
   }catch{ctx.issues.unreadable++}
  }
 }
 for(const x of items)if(x.mid&&!x.model&&names.get(x.mid)?.size===1)x.model=[...names.get(x.mid)][0];
 return items.filter(x=>!/^claude-|^gpt-/.test(x.model))
}

export function agyHistory(ctx,series,duration){
 const folder=join(ctx.home,'.gemini','antigravity-cli','log');
 const logs=list(folder).filter(f=>f.endsWith('.log')&&fs.statSync(f).mtimeMs>=ctx.asOf-duration-2000).map(authLog).filter(x=>!x.rpc);
 const candidates=[];
 for(const [key,value] of Object.entries(series)){
  const parts=key.split('|');
  if(parts.length!==4||parts[0]!=='local'||parts[1]!=='antigravity'||parts[3]!==ctx.pool||value.windowMinutes!==ctx.minutes)continue;
  const pts=value.points.flatMap(([sec,used,reset])=>{
   const at=sec*1000;
   if(at>ctx.asOf||at<ctx.asOf-duration)return [];
   const m=logs.filter(l=>Math.abs(l.stop-at)<1000&&l.start<=at+1000);
   return m.length===1&&m[0].actor===ctx.email?[[at,used,reset*1000]]:[]
  });
  if(pts.length)candidates.push(pts)
 }
 return candidates
}
