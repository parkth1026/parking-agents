#!/usr/bin/env node
/**
 * baiduwangpan 离线回归测试（黑盒驱动 scripts/setup.mjs + 技能结构合规与零明文校验）。
 * 退出码：0=全过 / 1=有失败。
 */

import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SKILL_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SKILL_DIR, "../../..");
const SETUP = join(SKILL_DIR, "scripts", "setup.mjs");
const ROOT = mkdtempSync(join(tmpdir(), "bdp-skill-test-"));

let pass = 0;
let fail = 0;

function check(label, cond, detail = "") {
  if (cond) {
    pass += 1;
    console.log(`  ok  ${label}`);
  } else {
    fail += 1;
    console.error(`FAIL  ${label}${detail ? ` —— ${detail}` : ""}`);
  }
}

function walkFiles(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walkFiles(p));
    else out.push(p);
  }
  return out;
}

function makeFakeBdpBin(binDir, handlerJsPath) {
  mkdirSync(binDir, { recursive: true });
  if (process.platform === "win32") {
    const cmdFile = join(binDir, "bdp.cmd");
    writeFileSync(cmdFile, `@echo off\r\n"${process.execPath}" "${handlerJsPath}" %*\r\n`, "utf8");
    return cmdFile;
  }
  const shFile = join(binDir, "bdp");
  writeFileSync(shFile, `#!/usr/bin/env sh\nexec "${process.execPath}" "${handlerJsPath}" "$@"\n`, "utf8");
  chmodSync(shFile, 0o755);
  return shFile;
}

function runSetupCli(args, envOverrides = {}) {
  const env = { ...process.env, ...envOverrides };
  if (Object.hasOwn(envOverrides, "PATH")) {
    env.Path = envOverrides.PATH;
  }
  return spawnSync(process.execPath, [SETUP, ...args], {
    cwd: SKILL_DIR,
    env,
    encoding: "utf8",
    windowsHide: true,
    timeout: 15000,
  });
}

try {
  console.log("§1 结构与跨平台规范（AC-1 / AC-6）");
  const allFiles = walkFiles(SKILL_DIR);
  const badScripts = allFiles.filter((f) => /\.(ps1|sh|cmd|bat|py)$/i.test(f));
  check("技能目录无 .ps1/.sh/.cmd/.py 环境绑定脚本", badScripts.length === 0, badScripts.join(", "));
  check("技能目录无冗余 README.md", !existsSync(join(SKILL_DIR, "README.md")));
  check("包含 agents/openai.yaml 与 references/design.md", existsSync(join(SKILL_DIR, "agents", "openai.yaml")) && existsSync(join(SKILL_DIR, "references", "design.md")));

  const skillMd = readFileSync(join(SKILL_DIR, "SKILL.md"), "utf8");
  const mdLinks = [...skillMd.matchAll(/\]\(([^)#]+)\)/g)].map((m) => m[1]);
  check(
    "SKILL.md 引用的本地相对链接全部存在",
    mdLinks.length >= 4 && mdLinks.every((rel) => existsSync(join(SKILL_DIR, ...rel.split("/")))),
    mdLinks.join(", "),
  );

  const quickVal = join(REPO_ROOT, "skills", "workflow", "parking-skill-creator", "scripts", "quick-validate.mjs");
  if (existsSync(quickVal)) {
    const qv = spawnSync(process.execPath, [quickVal, SKILL_DIR], { encoding: "utf8", windowsHide: true });
    check("quick-validate.mjs 退出码 0 且无未知键/缺失测试警告", qv.status === 0 && !qv.stdout.includes("警告:"), qv.stdout + qv.stderr);
  }

  console.log("\n§2 只读诊断零副作用（AC-2）");
  const emptyBin = join(ROOT, "empty-bin");
  mkdirSync(emptyBin, { recursive: true });
  const missRes = runSetupCli(["--check", "--json"], {
    PATH: emptyBin,
    BDP_ENGINE_PATH: "",
  });
  check("缺失 bdp 时 --check --json 退出码 0", missRes.status === 0, missRes.stderr);
  const missJson = JSON.parse(missRes.stdout || "{}");
  check("缺失 bdp 时准确报告 bdpInstalled=false 且 checkOnly=true", missJson.checkOnly === true && missJson.bdpInstalled === false && missJson.engine?.ok === false);

  console.log("\n§3 脱敏占位符拦截闸门、doctor 兜底与零明文凭据（AC-3 / AC-5）");
  const mockBin = join(ROOT, "mock-bin");
  const mockScript = join(ROOT, "mock-bdp.mjs");
  writeFileSync(
    mockScript,
    `const args = process.argv.slice(2);
if (args[0] === "config") {
  console.log(JSON.stringify({ pcsPath: "<local-path>", bduss: "1234567890...abcd", redacted: true }));
} else if (args[0] === "doctor") {
  console.log(JSON.stringify({ engine: { ok: true, detail: "BaiduPCS-Go v4.0.2 ready" } }));
} else if (args[0] === "whoami") {
  console.log(JSON.stringify({ loggedIn: true, uid: "42" }));
} else {
  process.exit(1);
}
`,
    "utf8",
  );
  makeFakeBdpBin(mockBin, mockScript);
  const sysPath = process.env.PATH ?? process.env.Path ?? "";
  const docRes = runSetupCli(["--check", "--json"], {
    PATH: `${mockBin}${delimiter}${emptyBin}${process.platform === "win32" ? `${delimiter}${dirname(process.env.ComSpec || "C:\\Windows\\System32\\cmd.exe")}` : delimiter + "/bin" + delimiter + "/usr/bin"}`,
    BDP_ENGINE_PATH: "",
  });
  check("脱敏 config + doctor 兜底退出码 0", docRes.status === 0, docRes.stderr);
  const docJson = JSON.parse(docRes.stdout || "{}");
  check(
    "跳过 <local-path> 脱敏占位符并由 doctor 确认引擎可用",
    docJson.bdpInstalled === true &&
      docJson.engine?.ok === true &&
      docJson.engine?.byDoctor === true &&
      docJson.engine?.skippedPlaceholders?.length === 1 &&
      docJson.login?.loggedIn === true,
    docRes.stdout,
  );
  check("输出不包含任何 bduss/stoken 字段", !/bduss|stoken/i.test(docRes.stdout));

  console.log("\n§4 BDP_ENGINE_PATH 权威覆盖校验（AC-4）");
  const fakeEngine = join(ROOT, process.platform === "win32" ? "BaiduPCS-Go.exe" : "BaiduPCS-Go");
  writeFileSync(fakeEngine, "binary", "utf8");
  if (process.platform !== "win32") chmodSync(fakeEngine, 0o755);

  const overrideOk = runSetupCli(["--check", "--json"], {
    PATH: sysPath,
    BDP_ENGINE_PATH: fakeEngine,
  });
  const overrideOkJson = JSON.parse(overrideOk.stdout || "{}");
  check("BDP_ENGINE_PATH 指向有效可执行文件时通过核验", overrideOk.status === 0 && overrideOkJson.engine?.ok === true && overrideOkJson.engine?.source === "BDP_ENGINE_PATH");

  const overrideMiss = runSetupCli(["--check", "--json"], {
    PATH: `${mockBin}${delimiter}${sysPath}`,
    BDP_ENGINE_PATH: join(ROOT, "nonexistent-BaiduPCS-Go.exe"),
  });
  const overrideMissJson = JSON.parse(overrideMiss.stdout || "{}");
  check(
    "BDP_ENGINE_PATH 指向缺失路径时不误用 doctor 兜底且报告原因",
    overrideMiss.status === 0 && overrideMissJson.engine?.ok === false && /不存在/.test(overrideMissJson.engine?.reason ?? ""),
    overrideMiss.stdout,
  );

  const unknownArg = runSetupCli(["--unknown-flag"]);
  check("未知参数返回退出码 2", unknownArg.status === 2);
} finally {
  rmSync(ROOT, { recursive: true, force: true });
}

console.log(`\n==== ${pass} ok / ${fail} FAIL ====`);
process.exit(fail > 0 ? 1 : 0);
