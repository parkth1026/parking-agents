import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {classify,verifyPublication} from './result.mjs';

let repo='G:/GIT/AI_Embodied_Workflow/Embodied-AI-HOT',base='http://127.0.0.1:3002',refresh=false;
for(let i=2;i<process.argv.length;i++) {
  const arg=process.argv[i];
  if(arg==='--refresh')refresh=true;
  else if(arg==='--repo' || arg==='--base') {
    const value=process.argv[++i];if(!value || value.startsWith('--'))throw new Error(`Missing ${arg}`);
    if(arg==='--repo')repo=value;else base=value.replace(/\/$/,'');
  } else throw new Error(`Unknown argument: ${arg}`);
}
repo=path.resolve(repo);
const runId=new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8);
const result={runId,startedAt:new Date().toISOString(),status:'INCOMPLETE',refresh,repo,independentFactVerification:'NOT_RUN'};
const record=path.join(repo,'.local/runtime/skill-runs',runId+'.json');
let db;
const getJson=async p=>{const r=await fetch(base+p,{signal:AbortSignal.timeout(20000)});if(!r.ok)throw new Error(`HTTP ${r.status} ${p}`);return r.json();};
try {
  await fs.access(path.join(repo,'modules/learning/scripts/run.ts'));
  process.loadEnvFile(path.join(repo,'.env'));process.chdir(repo);
  result.before=await getJson('/learning/status');
  db=await import(pathToFileURL(path.join(repo,'packages/backend/src/db.ts')).href);
  const {LEARNING_PROMPT_VERSION}=await import(pathToFileURL(path.join(repo,'modules/learning/compose.ts')).href);
  result.promptVersion=LEARNING_PROMPT_VERSION;
  const rows=[];
  const exitCode=await new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,['--env-file='+path.join(repo,'.env'),path.join(repo,'modules/learning/scripts/run.ts'),...(refresh?['--refresh']:[])],{cwd:repo,stdio:['ignore','pipe','pipe'],windowsHide:true});
    let pending='';
    child.stdout.on('data',data=>{pending+=data.toString();const lines=pending.split('\n');pending=lines.pop();for(const line of lines){try{const row=JSON.parse(line);if(row.jobId){rows.push(row);console.log(JSON.stringify({status:row.status,jobId:row.jobId}));}}catch{}}});
    // Backend stderr can contain private material; do not copy it into artifacts.
    child.stderr.resume();child.on('error',reject);child.on('exit',resolve);
  });
  result.jobId=rows.find(r=>r.status==='queued')?.jobId??null;result.commandExitCode=exitCode;
  result.output=rows.findLast(r=>r.status==='completed')?.output??null;
  result.status=exitCode===0?classify(result.output):'FAILED';
  if(result.jobId) {
    const [job]=await db.sql`SELECT state,output FROM pgboss.job WHERE id=${result.jobId} AND name='learning.refresh'`;
    result.queueState=job?.state??'missing';
    if(job?.state!=='completed' && exitCode===0)result.status='VERIFICATION_FAILED';
    if(job?.state==='active' || job?.state==='created' || job?.state==='retry')result.status='INCOMPLETE';
  }
  if(result.status==='PUBLISHED') {
    const [edition]=await db.sql`SELECT date,title,created_at,receipt_ids,document FROM learning_editions WHERE date=${result.output.date}`;
    const receipts=await db.sql`SELECT id,status,request->>'promptVersion' AS prompt_version FROM receipts WHERE id=ANY(${result.output.receipts}::bigint[])`;
    const page=await getJson('/api/site/learning/latest');
    const response=await fetch(base+'/daily',{signal:AbortSignal.timeout(20000)});
    const failures=verifyPublication(result.output,edition,receipts,page,await response.text(),result.startedAt,LEARNING_PROMPT_VERSION);
    if(!response.ok)failures.push('reader_html_http_failure');
    result.verification={failures,receipts,knowledge:edition?.document?.knowledge,reviewAudit:edition?.document?.reviewAudit};
    if(failures.length)result.status='VERIFICATION_FAILED';
  }
  if(result.status==='ALREADY_PUBLISHED') {
    const page=await getJson('/api/site/learning/latest');
    if(page.state!=='ready'||page.report?.date!==result.output.date)result.status='VERIFICATION_FAILED';
  }
  result.after=await getJson('/learning/status');result.url=base+'/daily';
} catch(error) {
  result.status='FAILED';
  result.error=String(error?.message??error).replace(/postgres(?:ql)?:\/\/[^\s]+/g,'postgres://[REDACTED]').replace(/(api[_-]?key|password|token|secret)\s*[:=]\s*[^\s,]+/gi,'$1=[REDACTED]').slice(0,500);
} finally {
  if(db)await db.closeDb();
  result.finishedAt=new Date().toISOString();
  await fs.mkdir(path.dirname(record),{recursive:true});await fs.writeFile(record,JSON.stringify(result,null,2));
  console.log(JSON.stringify({status:result.status,jobId:result.jobId??null,date:result.output?.date??null,nextAttemptAt:result.output?.nextAttemptAt??null,url:result.url??null,record}));
  if(['FAILED','VERIFICATION_FAILED','INCOMPLETE'].includes(result.status))process.exitCode=1;
}
