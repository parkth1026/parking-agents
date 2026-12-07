import { readFileSync, statSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// 在创建安装目录或移动旧版本前调用；这里只读文件并执行无副作用的版本/帮助查询。
const args = process.argv.slice(2);
try {
  if (args.length && (args.length !== 2 || args[0] !== '--root')) {
    throw new Error('用法：node scripts/check-install.mjs [--root 技能目录]');
  }
  const root = args.length ? resolve(args[1]) : resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const exe = resolve(root, 'bin/ssh-link.exe');
  try {
    const entry = statSync(exe);
    if (!entry.isFile() || entry.size === 0) throw new Error('empty');
  } catch {
    throw new Error(`缺少有效的 ${exe}。请取得包含 EXE 的完整技能包；源码维护者先用 .NET 10 SDK 运行 scripts/Build.ps1。安装尚未通过检查。`);
  }
  const project = readFileSync(resolve(root, 'src/SshLink/SshLink.csproj'), 'utf8');
  const version = project.match(/<Version>([^<]+)<\/Version>/)?.[1];
  if (!version) throw new Error('无法读取源码版本，技能包不完整。');
  function query(flag) {
    const result = spawnSync(exe, [flag], { encoding: 'utf8', timeout: 30000, windowsHide: true });
    if (result.error || result.status !== 0) {
      throw new Error(`EXE 无法运行 ${flag}：${result.error?.message ?? result.stderr ?? result.status}。请核对架构、文件完整性和系统应用控制策略。`);
    }
    return result.stdout.trim();
  }
  if (query('--version') !== `ssh-link ${version}`) throw new Error(`EXE 与源码版本不符，预期 ssh-link ${version}；请重新构建完整包。`);
  const help = query('--help');
  if (!help.includes('SchemaVersion=2') || !help.includes('ssh-link wizard')) throw new Error('EXE 帮助输出缺少当前的向导或结构化接口。');
  console.log(`安装检查通过：ssh-link ${version}；${exe}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
