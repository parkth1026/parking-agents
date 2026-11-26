import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.dirname(fileURLToPath(import.meta.url));
const shell=path.join(process.env.ProgramFiles || 'C:\\Program Files','PowerShell','7','pwsh.exe');
if(!fs.existsSync(shell)) throw new Error('Trusted PowerShell 7 is required for the Windows-only tests.');
for(const name of ['verify-recovery.ps1','verify-diagnosis.ps1']) {
  const r=spawnSync(shell,['-NoProfile','-File',path.join(root,'scripts',name)],{encoding:'utf8',windowsHide:true,timeout:60000});
  if(r.stdout) process.stdout.write(r.stdout);
  if(r.stderr) process.stderr.write(r.stderr);
  if(r.error || r.status!==0) throw new Error(`${name}: ${r.error?.message || `exit ${r.status}`}`);
}
console.log('PASS: recovery/diagnostic regressions; no ChatGPT startup command executed.');
