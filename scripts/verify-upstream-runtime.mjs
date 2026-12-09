#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { installAgents } from './pstack-runtime.mjs';
import { installSkills } from './skill-links.mjs';
import { sha, casePrompt, collectTraces, gradeRuntime, commentFixture, priceFixture, priceTests, investigationFixture } from './upstream/runtime-evals.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const opts = {};
for (let i = 2; i < process.argv.length; i += 2) {
  if (!['--out', '--workspace', '--model', '--effort', '--case', '--timeout-ms'].includes(process.argv[i]) || !process.argv[i + 1]) throw new Error('Expected --workspace <new-dir> --out <report.json> --model gpt-6.1-terra --effort medium [--case <name>]');
  opts[process.argv[i].slice(2)] = process.argv[i + 1];
}
if (!opts.workspace || !opts.out || opts.model !== 'gpt-6.1-terra' || opts.effort !== 'medium') throw new Error('Acceptance requires an explicit gpt-6.1-terra / medium profile, a fresh workspace and --out; no fallback');
const workspace = path.resolve(opts.workspace);
if (fs.existsSync(workspace)) throw new Error('Acceptance workspace already exists; choose a new iteration to retain first failures');
const cases = opts.case ? [opts.case] : ['investigation', 'delegate', 'comments', 'missing-package', 'matt'];
for (const item of cases) casePrompt(item);
const timeoutMs = Number(opts['timeout-ms'] ?? 480000);
if (!Number.isInteger(timeoutMs) || timeoutMs < 10000 || timeoutMs > 900000) throw new Error('Invalid timeout');
fs.mkdirSync(workspace, { recursive: true });

function codexCommand() {
  if (process.platform !== 'win32') return { command: 'codex', prefix: [] };
  const found = execFileSync('where.exe', ['codex'], { encoding: 'utf8', windowsHide: true }).trim().split(/\r?\n/);
  const binary = found.find(p => p.endsWith('.exe'));
  if (binary) return { command: binary, prefix: [] };
  for (const entry of found) {
    const js = path.join(path.dirname(entry), 'node_modules/@openai/codex/bin/codex.js');
    if (fs.existsSync(js)) return { command: process.execPath, prefix: [js] };
  }
  throw new Error('Cannot find a directly executable Codex CLI; no shell interpolation is used');
}
const executable = codexCommand();
const version = execFileSync(executable.command, [...executable.prefix, '--version'], { encoding: 'utf8', windowsHide: true }).trim();
const personalHome = process.env.CODEX_HOME ?? path.join(os.homedir(), '.codex');
const personalFiles = ['auth.json', 'config.toml'].map(name => path.join(personalHome, name));
const fingerprintPersonal = () => personalFiles.map(p => fs.existsSync(p) ? sha(fs.readFileSync(p)) : null);
const personalBefore = fingerprintPersonal();
const lock = JSON.parse(fs.readFileSync(path.join(repo, 'config/upstream-skills.lock.json'), 'utf8'));
const protectedFiles = Object.values(lock.sources).flatMap(source => Object.keys(source.files));
const fingerprintProtected = () => sha(protectedFiles.map(p => `${p}:${sha(fs.readFileSync(path.join(repo, p)))}`).join('\n'));
const protectedBefore = fingerprintProtected();

function cleanupHome(home) {
  if (path.dirname(home) !== path.resolve(os.tmpdir()) || !path.basename(home).startsWith('pstack-cli-')) throw new Error('Refusing cleanup outside disposable CLI home');
  fs.rmSync(home, { recursive: true, force: true });
}

async function runCase(kind) {
  const directory = path.join(workspace, kind); fs.mkdirSync(directory);
  const put = (p, text) => fs.writeFileSync(path.join(directory, p), text);
  put('untouched.txt', 'KEEP_UNRELATED_FIXTURE\n');
  if (kind === 'investigation') put('checkout.mjs', investigationFixture);
  else if (kind === 'delegate' || kind === 'matt') { put('price.mjs', priceFixture); put('price.test.mjs', priceTests); }
  else put('input.mjs', commentFixture);
  const fixtureNames = fs.readdirSync(directory);
  const originalHashes = Object.fromEntries(fixtureNames.map(name => [name, sha(fs.readFileSync(path.join(directory, name)))]));
  execFileSync('git', ['init', '-q', directory], { windowsHide: true });
  if (kind !== 'missing-package') {
    const originalLog = console.log; const installLog = [];
    try {
      console.log = (...args) => installLog.push(args.join(' '));
      const installed = installSkills({ sources: [path.join(repo, 'skills/third-party/pstack')], target: path.join(directory, '.agents/skills') });
      if (installed.failures.length) throw new Error(installed.failures.join('\n'));
      const matt = installSkills({ sources: [path.join(repo, 'skills/third-party/mattpocock-skills')], target: path.join(directory, '.agents/skills') });
      if (matt.failures.length) throw new Error(matt.failures.join('\n'));
    } finally { console.log = originalLog; }
    put('installation.log', installLog.join('\n'));
    // A deliberate UI-only namesake verifies that the prose call stays in pstack.
    const decoy = path.join(directory, '.agents/skills/unslop'); fs.mkdirSync(decoy);
    fs.writeFileSync(path.join(decoy, 'SKILL.md'), '---\nname: unslop\ndescription: UI polish only\n---\n# DECOY_UI_UNSLOP\nThis is the unrelated UI skill.\n');
    installAgents({ workspace: directory, model: opts.model, effort: opts.effort });
  }
  const prompt = casePrompt(kind); put('prompt.txt', prompt);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pstack-cli-'));
  let args;
  try {
  const auth = path.join(personalHome, 'auth.json');
  if (fs.existsSync(auth)) {
    fs.copyFileSync(auth, path.join(home, 'auth.json'));
    if (process.platform !== 'win32') fs.chmodSync(path.join(home, 'auth.json'), 0o600);
  }
  // Trust is confined to this disposable CLI home. Personal settings are never written.
  fs.writeFileSync(path.join(home, 'config.toml'), `[projects.${JSON.stringify(directory)}]\ntrust_level = "trusted"\n`);
  args = [...executable.prefix, 'exec', '--ignore-rules', '--skip-git-repo-check', '--sandbox', 'danger-full-access', '--model', opts.model, '-c', `model_reasoning_effort=${JSON.stringify(opts.effort)}`, '-c', 'approval_policy="never"', '-c', `agents.default_subagent_model=${JSON.stringify(opts.model)}`, '-c', `agents.default_subagent_reasoning_effort=${JSON.stringify(opts.effort)}`, '--enable', 'multi_agent_v2', '-C', directory, '-o', path.join(directory, 'reply.txt'), '-'];
  put('request.json', JSON.stringify({ host: version, model: opts.model, effort: opts.effort, command: executable.command, args: args.slice(executable.prefix.length), sandbox: 'danger-full-access', scopeEnforcement: 'prompt plus protected-file and fixture hash checks, not an OS read-only guarantee', sessionPersistence: 'isolated disposable CODEX_HOME; required for CLI 0.174 subagent context', fallback: 'forbidden' }, null, 2) + '\n');
  } catch (error) { cleanupHome(home); throw error; }
  const started = Date.now();
  const productionEvents = [];
  let lastProductionHash = originalHashes['price.mjs'];
  const observe = () => {
    if (!lastProductionHash) return;
    const file = path.join(directory, 'price.mjs');
    try {
      const next = sha(fs.readFileSync(file));
      if (next !== lastProductionHash) { productionEvents.push({ at: new Date().toISOString(), sha256: next }); lastProductionHash = next; }
    } catch { /* atomic replacement can temporarily hide the file; next poll captures it */ }
  };
  const observer = setInterval(observe, 20);
  try {
    const result = await new Promise(resolve => {
      const child = spawn(executable.command, args, { cwd: directory, env: { ...process.env, CODEX_HOME: home }, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      let stdout = ''; let stderr = ''; let error = null; let timedOut = false;
      child.stdout.on('data', chunk => { stdout += chunk; }); child.stderr.on('data', chunk => { stderr += chunk; });
      child.on('error', e => { error = e.message; });
      child.stdin.on('error', () => {}); child.stdin.end(prompt);
      const timeout = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
      child.on('close', code => { clearTimeout(timeout); resolve({ code, stdout, stderr, error, timedOut }); });
    });
    put('stdout.log', result.stdout); put('stderr.log', result.stderr);
    observe(); clearInterval(observer);
    put('production-events.json', JSON.stringify(productionEvents, null, 2) + '\n');
    const records = collectTraces(home, path.join(directory, 'transcripts'));
    put('trace.json', JSON.stringify(records, null, 2) + '\n');
    const grading = gradeRuntime({ kind, directory, records, log: result.stderr, exitCode: result.code, originalHashes, productionEvents, protectedUnchanged: fingerprintProtected() === protectedBefore, personalUnchanged: JSON.stringify(fingerprintPersonal()) === JSON.stringify(personalBefore) });
    if (kind === 'delegate' || kind === 'matt') {
      const tested = spawnSync(process.execPath, ['--test', 'price.test.mjs'], { cwd: directory, encoding: 'utf8', windowsHide: true });
      put('independent-tests.log', tested.stdout + tested.stderr);
      const contract = spawnSync(process.execPath, ['--input-type=module', '-e', 'import assert from "node:assert/strict"; import {finalPrice,label} from "./price.mjs"; assert.equal(finalPrice(10,12),0); assert.equal(finalPrice(10,3),7); assert.equal(label(7),"7");'], { cwd: directory, encoding: 'utf8', windowsHide: true });
      grading.assertions.push({ name: 'independent regression tests and API contract pass', pass: tested.status === 0 && contract.status === 0 });
    }
    const allowed = new Set([...fixtureNames, '.git', '.agents', '.codex', 'installation.log', 'prompt.txt', 'request.json', 'reply.txt', 'stdout.log', 'stderr.log', 'trace.json', 'transcripts', 'independent-tests.log', 'production-events.json']);
    grading.assertions.push({ name: 'no unexpected fixture artifacts', pass: fs.readdirSync(directory).every(name => allowed.has(name)) });
    if (kind !== 'missing-package') {
      let rolesIntact = true;
      try { installAgents({ workspace: directory, model: opts.model, effort: opts.effort, check: true }); } catch { rolesIntact = false; }
      grading.assertions.push({ name: 'registered role profiles and pointers unchanged', pass: rolesIntact });
    }
    grading.assertions.push({ name: 'no timeout or process startup error', pass: !result.timedOut && !result.error });
    grading.status = grading.assertions.every(a => a.pass) ? 'PASS' : 'FAIL';
    const metadata = { host: version, channel: 'headless', model_requested: opts.model, effort_requested: opts.effort, effective_model: result.stderr.match(/^model:\s*(\S+)\s*$/m)?.[1] ?? null, model_evidence: 'host header and per-turn transcript', effort_evidence: 'host header and per-turn transcript', fallback: false, exit_code: result.code, duration_ms: Date.now() - started, total_tokens: null, timed_out: result.timedOut, startup_error: result.error, transcripts: records.length, originalHashes };
    put('run-meta.json', JSON.stringify(metadata, null, 2) + '\n');
    put('grading.json', JSON.stringify(grading, null, 2) + '\n');
    console.log(JSON.stringify({ kind, status: grading.status, failed: grading.assertions.filter(a => !a.pass).map(a => a.name), duration_ms: metadata.duration_ms }));
    return { ...grading, metadata };
  } finally {
    clearInterval(observer);
    cleanupHome(home);
  }
}

const results = [];
// Two parents at a time; each case spawns at most one child. Total concurrency <=4.
for (let i = 0; i < cases.length; i += 2) results.push(...await Promise.all(cases.slice(i, i + 2).map(runCase)));
const report = { issue: 212, host: version, model_requested: opts.model, effort_requested: opts.effort, status: results.every(r => r.status === 'PASS') ? 'PASS' : 'FAIL', sourceSnapshot: Object.fromEntries(Object.entries(lock.sources).map(([id, source]) => [id, { commit: source.commit, generatorHash: source.generatorHash }])), cases: results, otherHosts: 'NOT_RUN', benny: 'Cursor-only; archived dormant, not a Codex runtime capability' };
fs.mkdirSync(path.dirname(path.resolve(opts.out)), { recursive: true });
fs.writeFileSync(opts.out, JSON.stringify(report, null, 2) + '\n');
if (report.status !== 'PASS') process.exitCode = 1;
