import fs from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {check,digest,json} from './core.mjs';

export const plans={
  'claude-pro':['claude','Claude Pro'],
  'codex-pro-200':['codex','Codex Pro 200'],
  'agy-ultra-20x':['antigravity','Antigravity Ultra 20x']
};

export function accountRef({provider,user,account,accountKey}){
  return digest(['local-v1',provider,user??null,account??accountKey]);
}

export function localSettings(home){
  const dir=join(home,'.config','token-monitor-skill');
  const file=join(dir,'settings.json');
  const config=fs.existsSync(file)?json(file):{};
  check(config && typeof config==='object' && !Array.isArray(config),'BAD_CONFIG');
  return {dir,config};
}

export function enrich(result,ctx,local,record){
  const ref=accountRef(ctx);
  result.accountRef=ref;
  const settings=local.config.accounts?.[ref];
  if(settings){
    const {plan,monthlyUSD}=settings;
    check(plan==null || plans[plan]?.[0]===ctx.provider,'BAD_LOCAL_PLAN');
    check(monthlyUSD==null || Number.isFinite(monthlyUSD)&&monthlyUSD>=0,'BAD_LOCAL_FEE');
    result.subscription={plan,monthlyUSD};
  }
  if(record && settings?.history===true && ctx.kind==='weekly' && !result.blockedBy.length && result.quota.zeroUsedSeen){
    try{result.history=history(local.dir,result)}
    catch{result.historyError='HISTORY_UNAVAILABLE'}
  }
  return result;
}

function history(dir,r){
  const db=new DatabaseSync(join(dir,'cycles.sqlite'));
  try{
    db.exec('PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS cycles (ref TEXT, pool TEXT, reset TEXT, at TEXT, summary TEXT, PRIMARY KEY(ref,pool,reset))');
    const {reset,at,used,reversals,zeroUsedSeen}=r.quota;
    const summary={used,reversals,zeroUsedSeen,priceDate:r.priceDate,priceId:r.priceId,
      models:r.models,usd:r.total.usd,weekly:r.estimatedCycleUSD,perPoint:r.total.usd/used,
      observation:r.observation,quotaBinding:r.quotaBinding};
    db.prepare('INSERT INTO cycles VALUES(?,?,?,?,?) ON CONFLICT(ref,pool,reset) DO UPDATE SET at=excluded.at,summary=excluded.summary WHERE excluded.at>cycles.at')
      .run(r.accountRef,r.pool,reset,at,JSON.stringify(summary));
    return db.prepare('SELECT reset,at,summary FROM cycles WHERE ref=? AND pool=? AND reset<=? ORDER BY reset DESC LIMIT 8')
      .all(r.accountRef,r.pool,r.quota.start).map(({reset,at,summary})=>({reset,at,...JSON.parse(summary)}));
  }finally{db.close()}
}
