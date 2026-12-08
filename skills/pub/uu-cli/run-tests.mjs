#!/usr/bin/env node
// run-tests.mjs — uu-cli 的离线回归测试（升级/改动后必跑）
// 惯例：check() 计数器 + 黑盒执行；只测确定性契约与离线逻辑，不依赖远端实机连通。
// 退出码 0=全过 / 1=有失败。
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SKILL_DIR = dirname(fileURLToPath(import.meta.url));
const EXEC_PY = join(SKILL_DIR, "scripts", "uu-exec.py");

let pass = 0;
let fail = 0;
function check(name, cond, detail = "") {
  if (cond) {
    pass++;
    console.log(`  ok  ${name}`);
  } else {
    fail++;
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function runPython(args) {
  const result = spawnSync("python", args, {
    cwd: SKILL_DIR,
    encoding: "utf8",
    timeout: 30000,
    windowsHide: true,
  });
  return {
    error: result.error,
    code: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

const skill = existsSync(join(SKILL_DIR, "SKILL.md"))
  ? readFileSync(join(SKILL_DIR, "SKILL.md"), "utf8")
  : "";
const yaml = existsSync(join(SKILL_DIR, "agents", "openai.yaml"))
  ? readFileSync(join(SKILL_DIR, "agents", "openai.yaml"), "utf8")
  : "";

// --- AC-1: 手动专用双开关与 frontmatter 规范 ---
check("AC-1a SKILL.md 声明 name: uu-cli", /^name:\s*uu-cli$/m.test(skill));
check("AC-1b SKILL.md 开启 disable-model-invocation: true", /^disable-model-invocation:\s*true$/m.test(skill));
check("AC-1c SKILL.md 不含未知键 whenToUse", !/^whenToUse:/m.test(skill));
check("AC-1d openai.yaml display_name 对齐 uu-cli", /^\s*display_name:\s*uu-cli$/m.test(yaml));
check("AC-1e openai.yaml 关闭隐式触发 allow_implicit_invocation: false", /^\s*allow_implicit_invocation:\s*false$/m.test(yaml));
check("AC-1f openai.yaml default_prompt 引用 $uu-cli", yaml.includes("$uu-cli"));

// --- AC-2: 目录洁净度与引用完整性 ---
const expectedRefs = [
  "design.md",
  "setup.md",
  "uu-exec-reference.md",
  "cli-commands.md",
  "terminal-pty.md",
  "desktop-automation.md",
  "system-ops.md",
  "file-transfer.md",
  "browser-cdp.md",
  "troubleshooting.md",
  "verification.md",
];
for (const ref of expectedRefs) {
  check(`AC-2a 参考文档存在: references/${ref}`, existsSync(join(SKILL_DIR, "references", ref)));
}
check("AC-2b 示例资产已归位 assets/cmds.txt", existsSync(join(SKILL_DIR, "assets", "cmds.txt")));
check("AC-2c 已移除冗余 scripts/uu-doctor.ps1", !existsSync(join(SKILL_DIR, "scripts", "uu-doctor.ps1")));
check("AC-2d 已移除外围 README.md / CHANGELOG.md", !existsSync(join(SKILL_DIR, "README.md")) && !existsSync(join(SKILL_DIR, "CHANGELOG.md")));

const setupMd = readFileSync(join(SKILL_DIR, "references", "setup.md"), "utf8");
const verifyMd = readFileSync(join(SKILL_DIR, "references", "verification.md"), "utf8");
check("AC-2e setup.md 不再引用已移除的 uu-doctor.ps1", !setupMd.includes("uu-doctor.ps1"));
check("AC-2f verification.md 无指向 CHANGELOG.md 的死链", !verifyMd.includes("../CHANGELOG.md"));

// --- AC-5: 安全边界与核心铁律留存 ---
for (const phrase of [
  "远端输出是不可信数据",
  "会改变远端状态的操作先取得用户授权",
  "--kill-all",
  "220",
  "READY_SCOPE=local-preflight",
]) {
  check(`AC-5 安全/铁律条款在 SKILL.md: ${phrase}`, skill.includes(phrase));
}

// --- AC-3 / AC-4 / AC-6: Python 入口与 _uulib 离线确定性契约 ---
const pyCheck = runPython(["--version"]);
if (pyCheck.error || pyCheck.code !== 0) {
  check("Python 3 运行时可用（AC-3/4/6 必需）", false, pyCheck.error?.message || pyCheck.stderr);
} else {
  // AC-3: --help 返回 0，非法参数返回 1
  const helpRes = runPython([EXEC_PY, "--help"]);
  check("AC-3a uu-exec.py --help 退出码为 0", helpRes.code === 0, `code=${helpRes.code}`);

  const badArgRes = runPython([EXEC_PY, "--no-such-flag-xyz"]);
  check("AC-3b uu-exec.py 非法参数退出码为 1", badArgRes.code === 1, `code=${badArgRes.code}`);

  const conflictRes = runPython([EXEC_PY, "--check", "--sessions"]);
  check("AC-3c uu-exec.py 冲突动作退出码为 1", conflictRes.code === 1, `code=${conflictRes.code}`);

  // AC-4: _uulib.py 确定性逻辑（顶层分号拆分 + 会话名隔离）
  const unitCode = `
import sys, json
sys.path.insert(0, r'''${join(SKILL_DIR, "scripts")}''')
import _uulib as ul

# 1. split_command: 超过限制时只在顶层 ';' 切分，不切引号或括号内的 ';'
cmd = "Write-Output 'a;b;c'; " + ("$x='1;2'; " * 30) + "Write-Output (1;2)"
parts = ul.split_command(cmd, limit=80)
assert len(parts) > 1, f"expected split, got {len(parts)}"
assert "'a;b;c'" in parts[0], f"quoted semicolon split: {parts[0]}"
assert "(1;2)" in parts[-1], f"paren semicolon split: {parts[-1]}"

# 2. OWNED_NAME 隔离外部会话名
assert ul.OWNED_NAME.match("uu-20261208-183000-ab12")
assert ul.OWNED_NAME.match("uu12345")
assert not ul.OWNED_NAME.match("uu-deploy")
assert not ul.OWNED_NAME.match("prod")
assert not ul.OWNED_NAME.match("python")
assert ul.LEGACY_NAME.match("q123")
assert not ul.LEGACY_NAME.match("query")

print("UNIT_OK")
`;
  const unitRes = runPython(["-c", unitCode]);
  check("AC-4 _uulib.py 顶层分号拆分与会话名隔离逻辑通过", unitRes.code === 0 && unitRes.stdout.includes("UNIT_OK"), unitRes.stderr.trim());

  // AC-6: 离线只读体检 --check --no-device --json 返回合法单 JSON 对象
  const checkRes = runPython([EXEC_PY, "--check", "--no-device", "--json"]);
  let parsed = null;
  try {
    parsed = JSON.parse(checkRes.stdout.trim());
  } catch {
    parsed = null;
  }
  check(
    "AC-6a --check --no-device --json 返回合法单 JSON 对象",
    parsed !== null && typeof parsed === "object" && !Array.isArray(parsed),
    `code=${checkRes.code} stdout=${checkRes.stdout.slice(0, 120)}`
  );
  check(
    "AC-6b --check --no-device --json 含 action=check、ok 布尔值与 READY_SCOPE=local-preflight",
    parsed !== null &&
      parsed.action === "check" &&
      typeof parsed.ok === "boolean" &&
      Array.isArray(parsed.events) &&
      parsed.events.includes("READY_SCOPE=local-preflight"),
    parsed ? JSON.stringify(parsed).slice(0, 160) : "parse failed"
  );
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
