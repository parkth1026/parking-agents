import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'windows-ssh-link-test-'));
const source = join(scratch, 'skills', 'pub', 'windows-ssh-link');
const target = join(scratch, 'old', 'windows-ssh-link');
const cli = join(root, 'bin', 'ssh-link.exe');
const fixtureExe = join(source, 'bin', 'ssh-link.exe');
const fresh = join(scratch, 'fresh', 'windows-ssh-link');
const oldFile = join(target, 'keep.txt');
const check = (path) => run(process.execPath, [join(source, 'scripts', 'check-install.mjs'), '--root', path]);
const install = (path, ...args) => run('pwsh', [
  '-NoProfile', '-File', join(source, 'scripts', 'Install.ps1'), '-Destination', path, ...args,
]);
function run(command, args, input) {
  const result = spawnSync(command, args, { encoding: 'utf8', input, timeout: 90000, windowsHide: true });
  if (result.error) throw result.error;
  return { code: result.status, output: (result.stdout ?? '') + (result.stderr ?? '') };
}

try {
  for (const file of ['SKILL.md', 'scripts/check-install.mjs', 'scripts/Install.ps1', 'src/SshLink/SshLink.csproj']) {
    const parts = file.split('/');
    mkdirSync(join(source, ...parts.slice(0, -1)), { recursive: true });
    copyFileSync(join(root, ...parts), join(source, ...parts));
  }
  mkdirSync(join(source, 'bin'));
  mkdirSync(target, { recursive: true });
  writeFileSync(oldFile, 'keep the existing copy');

  assert.notEqual(install(fresh).code, 0);
  assert.equal(existsSync(fresh), false, '缺失 EXE 时不创建安装目录');
  assert.notEqual(install(target, '-Update').code, 0);
  assert.equal(readFileSync(oldFile, 'utf8'), 'keep the existing copy', '更新前失败须保留旧版本');
  const sharedInstallerUrl = new URL('../../../scripts/skill-links.mjs', import.meta.url);
  if (existsSync(fileURLToPath(sharedInstallerUrl))) {
    const { installSkills } = await import(sharedInstallerUrl);
    const repoTarget = join(scratch, 'repo-target');
    const fixtureSources = [join(scratch, 'skills')];
    assert.equal(installSkills({ sources: fixtureSources, target: repoTarget, skillNames: ['windows-ssh-link'] }).failures.length, 1);
    assert.equal(existsSync(repoTarget), false, '仓库安装器在写入目标前拒绝不完整的技能');
  }
  writeFileSync(fixtureExe, '');
  assert.notEqual(check(source).code, 0, '空 EXE 被拒绝');
  writeFileSync(fixtureExe, 'not an executable');
  assert.notEqual(check(source).code, 0, '不可运行的 EXE 被拒绝');

  copyFileSync(cli, fixtureExe);
  const project = join(source, 'src', 'SshLink', 'SshLink.csproj');
  const originalProject = readFileSync(project, 'utf8');
  writeFileSync(project, originalProject.replace(/<Version>[^<]+<\/Version>/, '<Version>0.0.0</Version>'));
  const mismatch = check(source);
  assert.notEqual(mismatch.code, 0);
  assert.match(mismatch.output, /版本不符/);
  writeFileSync(project, originalProject);

  let result = install(fresh);
  assert.equal(result.code, 0, result.output);
  assert.equal(check(fresh).code, 0, '安装后的 EXE 能运行');
  result = install(target, '-Update');
  assert.equal(result.code, 0, result.output);
  assert.equal(check(target).code, 0, '更新后的 EXE 能运行');

  // 极简引导入口：校验非法 IP、进入第 2 步后用 / 返回、再进 m 进阶菜单覆盖双端入口与退出（用 127.0.0.2 未监听端口避免触发外部网络或 TUN 代理）
  result = run(cli, [], '999.1.1.1\n127.0.0.2:65431\nadmin\n\n/\nm\n99\n1\n4\n/\n2\n3\n1\n\n4\n');
  assert.equal(result.code, 0, result.output);
  for (const label of ['Windows SSH 连接向导', '【第 1/3 步】目标电脑 IP', '输入无效', '【第 2/3 步】',
    '无效选择', '测试已配置的连接', '目标电脑导出的连接文件', '已返回', '检查范围', 'SSH 端口', '已退出向导']) {
    assert.ok(result.output.includes(label), `缺少预期提示 ${label}:\n${result.output}`);
  }
  result = run(cli, ['wizard'], 'q\n');
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /已退出向导/);
  assert.doesNotMatch(result.output, /这一步未完成/);
  result = run(cli, [], 'm\n2\n3\n2\n999.1.1.1\n/\n4\n');
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /输入无效/);
  assert.match(result.output, /已返回/);

  // 独立剪贴板子进程协议校验：零窗口阻塞、Unicode 中文完整往返、本地防同步标志
  const clipPayload = 'powershell -nop -ep Bypass -c "Write-Host \'【目标端服务已就绪】\' -f Green"';
  result = run(cli, ['__internal-set-clipboard', '--dry-run'], clipPayload);
  assert.equal(result.code, 0, result.output);
  assert.equal(result.output, `OK:${clipPayload.length}:sync`);
  result = run(cli, ['__internal-set-clipboard', '--local-only', '--dry-run'], 'ssh worker003');
  assert.equal(result.code, 0, result.output);
  assert.equal(result.output, 'OK:13:local');
  console.log('安装与向导回归通过：缺失/空/损坏/版本不符、首次安装/更新、两端菜单、测试入口、输入校验与取消、隔离剪贴板子进程。');
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
