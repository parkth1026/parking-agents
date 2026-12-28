import { spawn } from 'node:child_process';

const DEFAULT_OUTPUT_LIMIT = 8 * 1024 * 1024;
const POST_DOWNLOAD_PHASE_RE =
  /^\[(?:Merger|Fixup\w*|ExtractAudio|VideoRemuxer|VideoConvertor|MoveFiles|Metadata|EmbedSubtitle|ModifyChapters)\]/m;

export function redactSecrets(text, extraSecrets = []) {
  let out = String(text ?? '');
  for (const secret of extraSecrets) {
    if (secret && typeof secret === 'string') {
      out = out.split(secret).join('[REDACTED]');
    }
  }
  out = out.replace(
    /((?:https?|socks[45]a?):\/\/)[^/\s:@]+:[^/\s@"'`<>]+(@)/gi,
    '$1[REDACTED]$2',
  );
  out = out.replace(
    /([?&](?:token|auth|key|sig|signature|cookie|cookies|session|pass|password|secret|access_token)=)[^&\s"'`<>]+/gi,
    '$1[REDACTED]',
  );
  return out;
}

export async function killProcessTree(child) {
  if (!child || !child.pid) return;
  if (process.platform === 'win32') {
    await new Promise(resolveKill => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolveKill();
      };
      const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        shell: false,
        windowsHide: true,
        stdio: 'ignore',
      });
      const guard = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch {}
        done();
      }, 5000);
      killer.on('error', () => {
        clearTimeout(guard);
        try { child.kill('SIGKILL'); } catch {}
        done();
      });
      killer.on('close', () => {
        clearTimeout(guard);
        done();
      });
    });
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    try { child.kill('SIGKILL'); } catch {}
  }
}

export async function runProcess(
  executable,
  args,
  {
    timeoutMs = 1800 * 1000,
    idleTimeoutMs = 0,
    idleOnlyDuringDownload = false,
    forwardProgress = false,
    outputLimit = DEFAULT_OUTPUT_LIMIT,
    redactValues = [],
    cwd,
  } = {},
) {
  return new Promise((fulfill, reject) => {
    const child = spawn(executable, args, {
      shell: false,
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      ...(cwd ? { cwd } : {}),
    });

    let stdout = '';
    let stderr = '';
    let overflow = false;
    let timedOutReason = null;
    let inPostDownloadPhase = false;
    let killing = false;
    let totalTimer = null;
    let idleTimer = null;

    const clearTimers = () => {
      if (totalTimer) { clearTimeout(totalTimer); totalTimer = null; }
      if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
    };

    const triggerKill = reason => {
      if (killing) return;
      killing = true;
      if (reason === 'overflow') overflow = true;
      else timedOutReason = reason;
      clearTimers();
      killProcessTree(child).catch(() => {});
    };

    const resetIdleTimer = () => {
      if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
      if (!idleTimeoutMs || idleTimeoutMs <= 0 || inPostDownloadPhase || killing) return;
      idleTimer = setTimeout(() => triggerKill('idle_timeout'), idleTimeoutMs);
    };

    if (timeoutMs && timeoutMs > 0) {
      totalTimer = setTimeout(() => triggerKill('timeout'), timeoutMs);
    }
    resetIdleTimer();

    const inspectChunk = chunk => {
      if (idleOnlyDuringDownload && !inPostDownloadPhase && POST_DOWNLOAD_PHASE_RE.test(chunk)) {
        inPostDownloadPhase = true;
        if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
      } else {
        resetIdleTimer();
      }
    };

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');

    child.stdout.on('data', data => {
      inspectChunk(data);
      const safe = redactSecrets(data, redactValues);
      if (forwardProgress) {
        process.stderr.write(safe);
        stdout = (stdout + safe).slice(-outputLimit);
      } else {
        stdout += data;
        if (stdout.length > outputLimit) triggerKill('overflow');
      }
    });

    child.stderr.on('data', data => {
      inspectChunk(data);
      const safe = redactSecrets(data, redactValues);
      if (forwardProgress) process.stderr.write(safe);
      stderr = (stderr + safe).slice(-outputLimit);
    });

    child.on('error', error => {
      clearTimers();
      const err = new Error(`无法启动工具 ${executable}: ${error.code ?? error.message}`);
      err.code = error.code;
      err.errorType = 'TOOL_MISSING';
      err.exitCode = 1;
      reject(err);
    });

    child.on('close', (code, signal) => {
      clearTimers();
      const finish = () => {
        if (timedOutReason) {
          const label = timedOutReason === 'idle_timeout' ? '下载阶段空闲超时' : '执行总时长超时';
          const err = new Error(`${executable} ${label}，已终止子进程树`);
          err.errorType = 'TIMEOUT';
          err.exitCode = 1;
          err.stdout = stdout;
          err.stderr = stderr;
          err.reason = timedOutReason;
          reject(err);
          return;
        }
        if (overflow) {
          const err = new Error(`${executable} 输出超过上限`);
          err.errorType = 'DOWNLOAD_FAILED';
          err.exitCode = 1;
          err.stdout = stdout;
          err.stderr = stderr;
          reject(err);
          return;
        }
        if (code !== 0) {
          const err = new Error(
            `${executable} 退出码 ${code ?? signal ?? 'unknown'}: ${redactSecrets(stderr.trim() || stdout.trim(), redactValues)}`,
          );
          err.exitCode = 1;
          err.processExitCode = code;
          err.stdout = stdout;
          err.stderr = stderr;
          reject(err);
          return;
        }
        fulfill({ stdout, stderr, code: 0 });
      };
      if (killing) {
        killProcessTree(child).finally(finish);
      } else {
        finish();
      }
    });
  });
}
