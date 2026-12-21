import fs from 'node:fs';
import {parseArgs} from 'node:util';
import {check,json,priceKey,digest} from './core.mjs';
import {plans} from './local.mjs';
const providers = {claude:'Claude',codex:'Codex',antigravity:'Antigravity'};
const common = {
  'gpt-6.3-astra':'GPT-6.3 Astra',
  'claude-opus-5-5':'Claude Opus 5.5',
  'gemini-4-carbon':'Gemini Carbon',
  'gemini-4-neon':'Gemini Neon',
  'claude-sonnet-5-5':'Claude Sonnet 5.5',
  'gemini-4-hydrogen':'Gemini Hydrogen',
  'gemini-helium':'Gemini Helium'
};
const valid = n => Number.isFinite(n) && n >= 0;
const fmt = n => n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const usd = n => valid(n) ? '$'+fmt(n) : '—';
const ratio = (value,fee) => valid(value) && fee > 0 ? fmt(value/fee)+'×' : '—';
const times = (x,n) => valid(x) ? x*n : null;
const weeksPerMonth = 4.35;
const weeksPerYear = Number((weeksPerMonth*12).toFixed(2));
const sum = xs => xs.every(valid) ? xs.reduce((a,b)=>a+b,0) : null;
function table(title,header,rows){
  const row = cells => '| '+cells.join(' | ')+' |';
  return ['## '+title,'',row(header),row(header.map((_,i)=>i?'---:':'---')),...rows.map(row)].join('\n');
}
function subscription(rows,prices){
  const seen = new Set(), notes = [], shares = [], counts = new Map();
  const priceId=digest(prices.rates);
  const data = rows.map(({plan,provider,result:r,monthlyUSD})=>{
    if(!r || r.error){
      const source=r?.provider??provider??plans[plan]?.[0];
      const name=Object.hasOwn(providers,source)?providers[source]:'未知账号';
      const reason=['NO_CURRENT_WINDOW','ACCOUNT_NOT_FOUND','AMBIGUOUS_ACCOUNT','TOKEN_MONITOR_REQUIRED','SNAPSHOT_EXPIRED','BAD_LOCAL_PLAN','BAD_LOCAL_FEE'].includes(r?.error)?r.error:'核算失败';
      notes.push(name+'（'+reason+'）');
      return [name+'（缺失）',null,null];
    }
    check(Object.hasOwn(providers,r.provider),'BAD_ACCOUNT');
    const id = r.accountRef;
    check(typeof id==='string' && /^[a-f0-9]{64}$/.test(id),'MISSING_ACCOUNT_REF');
    check(!seen.has(id),'DUPLICATE_ACCOUNT');
    seen.add(id);
    const slot=(counts.get(r.provider)??0)+1;
    counts.set(r.provider,slot);
    check(r.pool===(r.provider==='antigravity'?'gemini-weekly':'weekly'),'WEEKLY_ONLY');
    const local=r.subscription;
    plan??=local?.plan;
    const preset = plan==null ? [r.provider,providers[r.provider]] : plans[plan];
    check(preset?.[0]===r.provider,'PLAN_MISMATCH');
    const name = preset[1]+(slot===1?'':' #'+slot);
    const saved = plan===local?.plan ? local?.monthlyUSD : undefined;
    const listed = plan==='claude-pro' ? prices.monthlyListUSD?.[plan] : null;
    const fee = monthlyUSD!==undefined ? monthlyUSD : saved!==undefined ? saved : listed??null;
    check(fee===null || valid(fee),'BAD_FEE');
    const clean = !Object.values(r.issues??{}).some(Boolean) && r.priceDate===prices.date && r.priceId===priceId;
    const ok = clean && Array.isArray(r.blockedBy) && !r.blockedBy.length &&
      r.quota?.used>0 && r.quota.used<=100 && valid(r.estimatedCycleUSD);
    const week = ok ? r.estimatedCycleUSD : null;
    if(r.provider==='antigravity'){
      const models = r.models??[];
      const total = sum(models.map(x=>x.usd));
      const carbon = sum(models.filter(x=>priceKey(x.model)==='gemini-4-carbon').map(x=>x.usd));
      const neon = sum(models.filter(x=>priceKey(x.model)==='gemini-4-neon').map(x=>x.usd));
      const complete = clean && total>0 && valid(r.total?.usd) &&
        Math.abs(total-r.total.usd)<=1e-8*models.length;
      const share = n=>complete ? fmt(100*n/total)+'%' : '—';
      shares.push(name+' 本机 Gemini 池 API 等价费用占比为 Neon '+share(neon)+'、Carbon '+share(carbon)+'。费用占比不能直接推断扣额占比。');
      const o=ok && r.observation;
      if(o){
        const counts=[o.samples,o.mixed,o.empty,o.other];
        for(const x of [o.neon,o.carbon]){
          check(valid(x?.usd)&&Number.isFinite(x.netPoints),'BAD_OBSERVATION');
          counts.push(x.intervals,x.records,x.flat,x.reversals);
        }
        check(counts.every(n=>Number.isSafeInteger(n)&&n>=0),'BAD_OBSERVATION');
        shares.push(table(name+' 周额度观察',['区间内本机模型','区间数','记录数','API 等价费用','已用净变化（百分点）','持平区间','已用回落区间'],
          [['Neon',o.neon],['Carbon',o.carbon]].map(([label,x])=>[label,x.intervals,x.records,usd(x.usd),x.intervals?x.netPoints:'—',x.flat,x.reversals])));
        shares.push((o.source==='Orca'?'Orca':'Token Monitor')+' 同一采样序列共 '+o.samples+' 个读数，'+
          (o.integers?'均为整数':'包含小数')+'。另有混合模型 '+o.mixed+' 段、无本机记录 '+o.empty+' 段、其他模型 '+o.other+' 段。'+
          '保留持平和回落。延迟扣额、其他设备或采样精度均会影响净变化，不能据此认定固定倍率。');
      }else shares.push('缺少可比较的同周期采样或核算受阻，暂不比较 Neon 与 Carbon 的扣额。');
    }
    if(r.historyError)shares.push(name+' 本机历史不可用，本次结果仍有效。');
    if(r.history?.length){
      const date=s=>new Date(s).toISOString().slice(0,10);
      shares.push(table(name+' 历史周池（各周期最后采样，UTC）',['重置日','采样日','已用','每百分点美元','周估值','同价表'],
        r.history.map(h=>[date(h.reset),date(h.at),valid(h.used)?fmt(h.used)+'%':'—',usd(h.perPoint),usd(h.weekly),h.priceId===priceId?'是':'否'])));
    }
    const source=fee==null?'月费未核实':monthlyUSD!==undefined?'指定月费':saved!==undefined?'本机配置':'[公开月价](https://claude.com/pricing)';
    notes.push(name+'（'+source+(ok?'':r.priceId!==priceId?'，价表不一致':'，周估值受阻')+'）');
    return [name,fee,week];
  });
  const incomplete = data.some(([,fee,week])=>fee==null || week==null);
  data.push(['**合计**',sum(data.map(x=>x[1])),sum(data.map(x=>x[2]))]);
  return [
    table('AI 订阅额度性价比汇总',['账号与套餐','月订阅费','周额度 API 等价估值',`月额度 API 等价估值（${weeksPerMonth} 周）`,'月度用量倍数'],
      data.map(([name,fee,w])=>[name,usd(fee),usd(w),usd(times(w,weeksPerMonth)),ratio(times(w,weeksPerMonth),fee)])),
    '月费依据为 '+notes.join('、')+'。每周用满，假设模型组合与扣额规则不变。合计倍数按总月估值除以总月费计算。'+
      (incomplete?'缺失月费或周估值时，相关合计及倍数留空。请核对每个账号的阻断原因和价表日期。':''),
    table(`年度投入与等价价值（12 个月，折合 ${weeksPerYear} 周）`,['账号与套餐','年订阅费','年度 API 等价估值','用量倍数'],
      data.map(([name,fee,w])=>[name,usd(times(fee,12)),usd(times(w,weeksPerYear)),ratio(times(w,weeksPerMonth),fee)])),
    ...shares
  ].join('\n\n');
}
function comparison(prices,rows){
  const ids = new Set(Object.keys(common));
  for(const {result} of rows) for(const {model} of result?.models??[]){
    const id=priceKey(model);
    if(/^(?:gpt-\d[\d.]*-(?:astra|sol|terra|luna)|claude-(?:opus|sonnet|haiku|fable)-[\d.-]+)$/.test(id))ids.add(id);
  }
  const base = prices.rates['claude-opus-5-5']?.base?.[0];
  const lines = [];
  const rate = n => valid(n) ? '$'+n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:8}) : '—';
  for(const id of ids){
    const card = prices.rates[id];
    const platform = id.startsWith('gpt-')?'Codex':id.startsWith('claude-')?'Claude':'Antigravity';
    for(const tier of card?.above!=null?['long','base']:['base']){
      const values = card?.[tier]??Array(5).fill(null);
      check(values.length===5 && values.every(n=>n==null || valid(n)),'BAD_RATES');
      const suffix = card?.above==null?'':(tier==='long'?' ＞':' ≤')+Number(card.above).toLocaleString('en-US');
      const relative = base>0 && valid(values[0]) ? (values[0]/base).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:5})+'×' : '—';
      lines.push([platform,(common[id]??id)+suffix,...values.map(rate),relative]);
    }
  }
  return [
    table('常用模型 API 价格对比表',['平台','模型与单次输入量','未缓存输入','缓存读取','短时写入','长时写入','输出','相对输入价'],lines),
    '标准价按每百万 Token（美元）计，基准为 Opus 5.5 未缓存输入。跨档按整次请求含缓存输入判断。列出常用模型和 Helium 参考价，不代表本周都用过。',
    'OpenAI 短写和长写分别为 30 分钟和 12 小时，Claude 为 5 分钟和 1 小时。— 表示无单独报价或待核价，不按零元处理。',
    '价表日期 '+prices.date+'。[OpenAI](https://developers.openai.com/api/docs/pricing) · [Anthropic](https://platform.claude.com/docs/en/about-claude/pricing) · [Google](https://aistudio.google.com/docs/pricing)',
    '套餐扣额与 API 标价分开核算。[Google 套餐说明](https://antigravity.google/docs/plans/)未明确列出固定模型倍率。估值不附加未经证实的权重。'
  ].join('\n\n');
}
export function render(rows,prices,asOf=Date.now()){
  check(Array.isArray(rows),'EXPECTED_ARRAY');
  check(/^\d{4}-\d{2}-\d{2}$/.test(prices.date) && Date.parse(prices.date)<=asOf && asOf<Date.parse(prices.validUntil),'VERIFY_PRICES');
  const sections = rows.length ? [subscription(rows,prices)] : [];
  sections.push(comparison(prices,rows));
  return sections.join('\n\n');
}
if(import.meta.main){
  try{
    const {values:a}=parseArgs({options:{prices:{type:'string'},'prices-only':{type:'boolean'}}});
    const rows=a['prices-only']?[]:JSON.parse(fs.readFileSync(0,'utf8').replace(/^\uFEFF/,''));
    console.log(render(Array.isArray(rows)?rows:[rows],json(a.prices??process.env.TOKEN_MONITOR_PRICES??new URL('../references/prices.json',import.meta.url))));
  }catch(e){
    console.error(/^[A-Z_]{3,32}$/.test(e.message)?e.message:'REPORT_INPUT_ERROR');
    process.exitCode=1;
  }
}
