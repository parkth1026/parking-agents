import assert from 'node:assert/strict';
import {test} from 'node:test';
import {classify,verifyPublication} from './scripts/result.mjs';

test('budget, reuse, busy and unknown cannot become published',()=>{
  for(const [status,expected] of [['published','PUBLISHED'],['already_published','ALREADY_PUBLISHED'],['deferred_budget','DEFERRED_BUDGET'],['busy','BUSY'],['completed','INCOMPLETE']])assert.equal(classify({status}),expected);
  assert.equal(classify(null),'INCOMPLETE');
});
const output={date:'2026-10-13',receipts:[1,2]};
const edition={date:output.date,title:'测试 & 日报',created_at:'2026-10-13T02:00:00Z',receipt_ids:[1,2],document:{reviewAudit:{findings:0},knowledge:{version:'v',pages:[{}]}}};
const receipts=[1,2].map(id=>({id,status:'completed',prompt_version:'p'}));
const page={state:'ready',report:{date:output.date,title:edition.title,knowledge:{version:'v'}}};
const check=(c={})=>verifyPublication(c.output??output,c.edition??edition,c.receipts??receipts,c.page??page,c.html??'测试 &amp; 日报','2026-10-13T01:00:00Z','p');
test('matching new publication, completed receipts and reader content passes',()=>assert.deepEqual(check(),[]));
test('old row cannot prove this run published',()=>assert.ok(check({edition:{...edition,created_at:'2026-10-12T00:00:00Z'}}).includes('edition_missing_or_old')));
test('previous prompt receipts fail',()=>assert.ok(check({receipts:[receipts[0],{...receipts[1],prompt_version:'old'}]}).includes('receipts_not_completed_for_current_prompt')));
test('receipt association must match the edition',()=>assert.ok(check({edition:{...edition,receipt_ids:[3,4]}}).includes('edition_receipts_mismatch')));
test('stale reader API and missing HTML are detected',()=>{
  assert.ok(check({page:{...page,report:{...page.report,date:'2026-10-12'}}}).includes('reader_api_mismatch'));
  assert.ok(check({html:'previous edition'}).includes('reader_html_missing_title'));
});
test('review and background evidence are required',()=>assert.ok(check({edition:{...edition,document:{}}}).includes('review_or_knowledge_missing')));
