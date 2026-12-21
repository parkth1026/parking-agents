import fs from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import {join,basename,dirname} from 'node:path';
import {check,json,list} from './core.mjs';

export function profiles(ctx){
 const codex=ctx.provider==='codex';
 const sub=codex?'codex-accounts':'claude-profiles';
 const primary=codex?ctx.codexHome:ctx.claudeHome;
 const standard=join(ctx.home,codex?'.codex':'.claude');
 const dirs=[primary,standard,...list(join(ctx.orca,sub)).filter(p=>fs.statSync(p).isDirectory()).map(p=>join(p,'home'))];
 return dirs.flatMap((dir,i)=>{
  const profile=i>=2?basename(dirname(dir)):dir===standard?'default':'active';
  if(i===1&&dir===primary)return [];
  try{
   if(codex){
    const auth=json(join(dir,'auth.json'));
    const {codexAuthIdentity,decodeJwtPayload}=ctx.tm('providers/codex/auth');
    const {email,providerAccountId:account,accountKey}=codexAuthIdentity(auth);
    const claims=decodeJwtPayload(auth.tokens?.id_token)?.['https://api.openai.com/auth'];
    const user=claims?.chatgpt_user_id||claims?.user_id;
    if(!email||!account||!user||claims.chatgpt_account_id!==account)return [];
    return [{email,account,user,accountKey,profile,dir}]
   }
   const f=join(dir,'.claude.json');
   const a=json(fs.existsSync(f)||dir!==standard?f:join(ctx.home,'.claude.json')).oauthAccount;
   if(!a?.emailAddress||!a.accountUuid||!a.organizationUuid)return [];
   const user=a.accountUuid,account=a.organizationUuid;
   const accountKey=ctx.tm('hashKey').hashKey('claude-account','account:'+user+':organization:'+account);
   return [{email:a.emailAddress.toLowerCase(),user,account,accountKey,profile,dir}]
  }catch{return []}
 })
}
export function select(ctx){
 const all=profiles(ctx);
 const matches=all.filter(p=>(ctx.email?p.email===ctx.email:p.dir===(ctx.provider==='codex'?ctx.codexHome:ctx.claudeHome))&&(!ctx.scope||ctx.scope===p.account));
 check(matches.length>0,'ACCOUNT_NOT_FOUND');
 check(new Set(matches.map(p=>JSON.stringify([p.accountKey,p.user]))).size===1,'AMBIGUOUS_ACCOUNT');
 ctx.profiles=all;
 ctx.aliases=matches;
 Object.assign(ctx,matches[0])
}
function* files(dir,start,seen){
 if(!fs.existsSync(dir))return;
 const real=fs.realpathSync(dir);
 if(seen.has(real))return;
 seen.add(real);
 for(const f of list(real)){
  const stat=fs.statSync(f);
  if(stat.isDirectory())yield*files(f,start,seen);
  else if(stat.mtimeMs>=start&&/\.jsonl(?:\.zst)?$/.test(f))yield f
 }
}
function lines(ctx,f){
 const data=f.endsWith('.zst')?ctx.tm('providers/codex/transcript').readCompressedCodexTranscript(f):fs.readFileSync(f);
 check(data,'MISSING_TRANSCRIPT');
 return data.toString().split('\n')
}
function owner(ctx,account,user){
 if(!account||!user)return null;
 return ctx.account===account&&ctx.user===user?'target':'other'
}
function codex(ctx,file,out){
 const counters=ctx.tm('providers/codex/localUsageStore').usageCounters;
 let session,who,model,first,previous,copyBefore=0,provider,compactedAt;
 for(const line of lines(ctx,file)){
  if(!/^\s*\{.{0,180}"type"\s*:\s*"(session_meta|turn_context|event_msg|compacted)"/.test(line))continue;
  if(!/"(token_count|session_meta|turn_context|compacted)"/.test(line))continue;
  const x=JSON.parse(line),p=x.payload;
  if(x.type==='compacted'){compactedAt=Date.parse(x.timestamp);continue}
  if(x.type==='session_meta'){
   session=p.id||p.session_id;
   previous=undefined;model=undefined;copyBefore=0;compactedAt=undefined;
   provider=p.model_provider;
   who=owner(ctx,p.creator_account_id,p.creator_user_id);
   if(who==='other')return;
   first=Date.parse(p.timestamp||x.timestamp);
   if(p.forked_from_id)copyBefore=first;
   continue
  }
  if(x.type==='turn_context'){model=p.model;continue}
  if(x.type!=='event_msg'||p.type!=='token_count'||!p.info)continue;
  const t=Date.parse(x.timestamp);
  const {last_token_usage:u,total_token_usage:c}=p.info;
  const total=c?.total_tokens,prev=previous,marker=compactedAt;
  compactedAt=undefined;
  previous={total,u,c,t,includes:p.info.last_usage_includes_reasoning!==false};
  if(t<ctx.win.start||t>ctx.win.at||t<copyBefore||provider&&provider!=='openai')continue;
  if(!who){ctx.issues.unknown++;continue}
  if(total!=null&&total===prev?.total){
   const components=['input_tokens','cached_input_tokens','cache_write_input_tokens','output_tokens','reasoning_output_tokens'];
   if(prev.t<=marker&&marker<=t&&Number.isSafeInteger(total)&&isDeepStrictEqual(c,prev.c)&&
      Number.isSafeInteger(u?.total_tokens)&&u.total_tokens>0&&components.every(k=>u[k]===0&&Number.isSafeInteger(c[k]))){
    previous=prev;
    ctx.contextUpdates=(ctx.contextUpdates??0)+1;
    continue
   }
   const keys=['input_tokens','cached_input_tokens','cache_write_input_tokens','cache_write_retention','output_tokens','reasoning_output_tokens','total_tokens'];
   if(u&&prev.u&&(prev.includes!==previous.includes||keys.some(k=>(u[k]??0)!==(prev.u[k]??0))))ctx.issues.conflict++;
   if(!u)previous=prev;
   continue
  }
  if(!u||!Number.isSafeInteger(total)||!session||!Number.isFinite(first)){ctx.issues.invalid++;continue}
  const limit=[p.rate_limits?.primary,p.rate_limits?.secondary].find(v=>v?.window_minutes===ctx.minutes);
  if(limit?.resets_at){
   if(Math.abs(limit.resets_at*1000-ctx.win.reset)>1000){ctx.issues.otherPool++;continue}
   ctx.aligned=(ctx.aligned||0)+1
  }
  if(p.rate_limits?.limit_id&&p.rate_limits.limit_id!=='codex'){ctx.issues.otherPool++;continue}
  const think=u.reasoning_output_tokens??0;
  const output=u.output_tokens+(p.info.last_usage_includes_reasoning===false?think:0);
  const v=counters({inputTokens:u.input_tokens,cachedInputTokens:u.cached_input_tokens??0,cacheWriteInputTokens:u.cache_write_input_tokens??0,outputTokens:output,reasoningOutputTokens:think,totalTokens:u.total_tokens});
  if(!v){ctx.issues.invalid++;continue}
  if(!v.total)continue;
  const ttl=u.cache_write_retention;
  out.push({t,id:session+':'+total,session,owner:who,model:typeof model==='string'?model:'unknown',input:v.input,read:v.cacheRead,short:ttl==='12h'?0:v.cacheWrite,long:ttl==='12h'?v.cacheWrite:0,unknownWrite:v.cacheWrite>0&&!['12h','30m'].includes(ttl),output,think})
 }
}
function claude(ctx,file,out,parents){
 const child=file.split(/[\\/]/).includes('subagents');
 const inherited=child?parents.get(basename(dirname(dirname(file)))):null;
 let who=inherited?.size===1?[...inherited][0]:null;
 for(const line of lines(ctx,file)){
  if(!line.includes('"session-owner"')&&!line.includes('"assistant"'))continue;
  const x=JSON.parse(line);
  if(x.type==='session-owner'){
   who=owner(ctx,x.organizationUuid,x.accountUuid);
   if(!child&&x.sessionId){
    if(!parents.has(x.sessionId))parents.set(x.sessionId,new Set());
    parents.get(x.sessionId).add(who)
   }
   continue
  }
  if(x.type!=='assistant'||!x.message?.usage||x.message.model==='<synthetic>')continue;
  const t=Date.parse(x.timestamp);
  if(t<ctx.win.start||t>ctx.win.at)continue;
  const {model,id,usage:u}=x.message;
  const short=u.cache_creation?.ephemeral_5m_input_tokens??0,long=u.cache_creation?.ephemeral_1h_input_tokens??0;
  if(who==='target'&&u.fallback_credit===true){ctx.issues.otherPool++;continue}
  out.push({t,session:x.sessionId,id,requestId:x.requestId,owner:who,model,input:u.input_tokens,read:u.cache_read_input_tokens??0,short,long,unknownWrite:(u.cache_creation_input_tokens??short+long)!==short+long,output:u.output_tokens,think:u.output_tokens_details?.reasoning_tokens??0})
 }
}
export function nativeRows(ctx){
 const cod=ctx.provider==='codex',out=[],parents=new Map(),seen=new Set();
 const dirs=ctx.profiles.flatMap(({dir})=>cod?['sessions','archived_sessions'].map(x=>join(dir,x)):Object.values(ctx.tm('providers/claude/paths').claudeSessionRoots({env:{CLAUDE_CONFIG_DIR:dir},useEnvRoots:true})));
 const paths=dirs.flatMap(dir=>[...files(dir,ctx.win.start,seen)]);
 paths.sort((a,b)=>Number(a.includes('subagents'))-Number(b.includes('subagents')));
 for(const file of paths){
  try{if(cod)codex(ctx,file,out);else claude(ctx,file,out,parents)}
  catch{ctx.issues.unreadable++}
 }
 return out
}
