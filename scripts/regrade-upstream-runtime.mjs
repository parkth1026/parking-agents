#!/usr/bin/env node
/** Reparse saved transcripts without issuing model requests; retain original grading. */
import fs from 'node:fs';
import path from 'node:path';
import { collectTraces, gradeRuntime, sha, commentFixture, investigationFixture, priceFixture, priceTests } from './upstream/runtime-evals.mjs';

const [workspaceArg, outArg] = process.argv.slice(2);
if (!workspaceArg || !outArg) throw new Error('Usage: node scripts/regrade-upstream-runtime.mjs <existing-iteration> <new-report.json>');
const workspace = path.resolve(workspaceArg);
const output = path.resolve(outArg);
if (fs.existsSync(output)) throw new Error('Output already exists; retain earlier verdicts');
const results = [];
for (const kind of ['investigation', 'delegate', 'comments', 'missing-package', 'matt']) {
  const directory = path.join(workspace, kind);
  if (!fs.existsSync(path.join(directory, 'grading.json'))) continue;
  const original = JSON.parse(fs.readFileSync(path.join(directory, 'grading.json'), 'utf8'));
  const metadata = JSON.parse(fs.readFileSync(path.join(directory, 'run-meta.json'), 'utf8'));
  const replay = path.join(directory, 'reparsed-traces');
  if (fs.existsSync(replay)) throw new Error(`Reparsed destination exists: ${replay}`);
  const records = collectTraces(directory, replay, { inputDirectory: 'transcripts' });
  const originalHashes = metadata.originalHashes ?? { 'untouched.txt': sha('KEEP_UNRELATED_FIXTURE\n'), 'input.mjs': sha(commentFixture), 'checkout.mjs': sha(investigationFixture), 'price.mjs': sha(priceFixture), 'price.test.mjs': sha(priceTests) };
  const priorPass = name => original.assertions.find(a => a.name === name)?.pass === true;
  const productionFile = path.join(directory, 'production-events.json');
  const productionEvents = fs.existsSync(productionFile) ? JSON.parse(fs.readFileSync(productionFile, 'utf8')) : [];
  const grading = gradeRuntime({ kind, directory, records, log: fs.readFileSync(path.join(directory, 'stderr.log'), 'utf8'), exitCode: metadata.exit_code, originalHashes, productionEvents, protectedUnchanged: priorPass('protected synchronized source unchanged'), personalUnchanged: priorPass('personal configuration/auth unchanged') });
  for (const name of ['independent regression tests and API contract pass', 'no timeout or process startup error', 'no unexpected fixture artifacts', 'registered role profiles and pointers unchanged']) {
    const assertion = original.assertions.find(a => a.name === name);
    if (assertion) grading.assertions.push(assertion);
  }
  grading.status = grading.assertions.every(a => a.pass) ? 'PASS' : 'FAIL';
  fs.writeFileSync(path.join(directory, 'grading-reparsed.json'), JSON.stringify(grading, null, 2) + '\n');
  fs.writeFileSync(path.join(directory, 'trace-reparsed.json'), JSON.stringify(records, null, 2) + '\n');
  results.push({ ...grading, metadata, originalVerdict: original.status });
}
const report = { issue: 212, kind: 'reparse-existing-evidence', modelRequestsIssued: 0, explanation: 'Original parser ignored custom_tool_call/custom_tool_call_output and assistant message events. Both function and custom tool events are now inspected; original grades remain on disk.', status: results.length && results.every(r => r.status === 'PASS') ? 'PASS' : 'FAIL', cases: results };
fs.mkdirSync(path.dirname(output), { recursive: true }); fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ status: report.status, cases: results.map(r => ({ kind: r.kind, status: r.status, failed: r.assertions.filter(a => !a.pass) })) }, null, 2));
if (report.status !== 'PASS') process.exitCode = 1;
