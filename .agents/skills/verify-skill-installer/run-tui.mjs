import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { AGENTS, SKILL_LOCATIONS } from "../../../scripts/agent-registry.mjs";
import { LINK_UNSUPPORTED_SKILLS } from "../../../scripts/skill-install-mode.mjs";
import { loadCatalog } from "../../../scripts/skill-routing.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const scriptsDir = join(root, "scripts");
const vendorPath = join(scriptsDir, "vendor", "clack-prompts.mjs");
const installScript = join(scriptsDir, "install-skills.mjs");

async function doctor() {
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), detail });
  const nodeMajor = Number(process.versions.node.split(".")[0]);
  add("node>=20", nodeMajor >= 20, `v${process.versions.node}`);
  add("install-script", existsSync(installScript), installScript);
  let clack = null;
  try {
    clack = await import(pathToFileURL(vendorPath).href);
  } catch (error) {
    add("vendor-import", false, error.message);
  }
  if (clack) add("vendor-import", true, vendorPath);
  const missing = new Set();
  for (const name of ["install-skills.mjs", "uninstall-skills.mjs"]) {
    const src = readFileSync(join(scriptsDir, name), "utf8");
    for (const match of src.matchAll(/\bclack\.([A-Za-z_$][\w$]*)/g)) {
      if (clack && !(match[1] in clack)) missing.add(`${name}:clack.${match[1]}`);
    }
  }
  add("vendor-exports", clack && missing.size === 0, missing.size ? [...missing].join(", ") : "all clack.* used by installers exported");
  const ok = checks.every((check) => check.ok);
  console.log(JSON.stringify({ ok, checks }, null, 2));
  return ok;
}

if (process.argv.includes("--doctor")) {
  process.exit((await doctor()) ? 0 : 1);
}

const evidenceRoot = join(root, "artifacts", "verify-skill-installer");
mkdirSync(evidenceRoot, { recursive: true });
const runDir = mkdtempSync(join(evidenceRoot, "run-"));
const proofFile = join(runDir, "tui-proof.json");
const home = mkdtempSync(join(tmpdir(), "verify-skill-installer-tui-"));
const proof = {
  result: "NOT_RUN",
  feature: "tui-install",
  commands: [],
  observations: {},
};

const env = {
  ...process.env,
  HOME: home,
  USERPROFILE: home,
  PARKING_AGENTS_HOME: home,
  PARKING_AGENTS_BACKUP_DIR: join(home, ".parking-agents", "backups"),
  XDG_CONFIG_HOME: "",
};
for (const loc of SKILL_LOCATIONS) {
  for (const k of [...(loc.root?.envVars ?? []), ...(loc.root?.envFileVars ?? [])]) env[k] = "";
}
for (const agent of AGENTS) {
  for (const k of [...(agent.configRoot?.envVars ?? []), ...(agent.configRoot?.envFileVars ?? [])]) env[k] = "";
}

const fakeTty = join(home, "fake-tty.mjs");
writeFileSync(
  fakeTty,
  [
    "for (const s of [process.stdin, process.stdout]) {",
    '  try { Object.defineProperty(s, "isTTY", { value: true, configurable: true }); } catch {}',
    "}",
    'for (const [k, v] of [["columns", 100], ["rows", 30]]) {',
    '  try { Object.defineProperty(process.stdout, k, { value: v, configurable: true }); } catch {}',
    "}",
    "process.stdin.setRawMode = () => {};",
    "",
  ].join("\n"),
);

let child = null;

const cleanAnsi = (text) => text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

try {
  const args = ["--import", pathToFileURL(fakeTty).href, installScript];
  proof.commands.push({ args, note: "spawned with fake TTY preload; recommended set; agents multiselect default" });
  child = spawn(process.execPath, args, { cwd: root, env, stdio: ["pipe", "pipe", "pipe"] });
  const exitPromise = new Promise((resolve) => child.on("close", (code, signal) => resolve({ code, signal })));
  let out = "";
  let err = "";
  child.stdout.on("data", (chunk) => {
    out += chunk;
  });
  child.stderr.on("data", (chunk) => {
    err += chunk;
  });

  const waitFor = (pattern, timeoutMs = 15000, label = String(pattern)) =>
    new Promise((resolve, reject) => {
      const started = Date.now();
      const tick = () => {
        if (pattern.test(cleanAnsi(out))) return resolve();
        if (Date.now() - started > timeoutMs) {
          reject(new Error(`timeout waiting for ${label}; last output: ${cleanAnsi(out).slice(-500)}; stderr: ${err.slice(-300)}`));
          return;
        }
        setTimeout(tick, 30);
      };
      tick();
    });

  const waitRenderChange = async (previousLength, timeoutMs = 2000) => {
    const started = Date.now();
    while (out.length === previousLength) {
      if (Date.now() - started > timeoutMs) throw new Error("TUI did not re-render after keypress");
      await delay(20);
    }
  };

  await waitFor(/安装范围/, 15000, "scope select");
  let previousLength = out.length;
  child.stdin.write("\x1b[B"); // move from 正式全集 to 精选推荐组合
  await waitRenderChange(previousLength);
  child.stdin.write("\r");
  await waitFor(/目标 Agent/, 15000, "agents multiselect");
  child.stdin.write("\r"); // accept default detected targets
  await waitFor(/安装模式/, 15000, "install mode select");
  child.stdin.write("\r"); // accept default: link
  await waitFor(/写入计划/, 15000, "write plan after multiselect");
  await waitFor(/确认执行/, 15000, "confirm prompt");
  child.stdin.write("\r"); // confirm install
  await waitFor(/安装完成|是否打开图形化/, 120000, "install completion");
  if (/是否打开图形化/.test(cleanAnsi(out))) {
    child.stdin.write("\r"); // default No
    await waitFor(/安装完成/, 15000, "final outro");
  }
  const { code, signal } = await exitPromise;
  proof.commands.push({ exitCode: code, signal, stderr: err });
  if (signal) throw new Error(`installer terminated by signal ${signal}`);
  if (code !== 0) throw new Error(`installer exited ${code}: ${cleanAnsi(out).slice(-400)} ${err.slice(-300)}`);
  if (err.trim()) throw new Error(`installer wrote stderr: ${err.slice(-300)}`);

  const catalog = loadCatalog();
  const expected = catalog.recommended.skills;
  const targets = [join(home, ".agents", "skills"), join(home, ".claude", "skills")];
  proof.observations.expectedSkillCount = expected.length;
  proof.observations.targets = {};
  for (const target of targets) {
    if (!existsSync(target)) throw new Error(`expected install target missing: ${target}`);
    const entries = readdirSync(target);
    proof.observations.targets[target] = entries.length;
    for (const name of expected) {
      const dir = join(target, name);
      if (!existsSync(join(dir, "SKILL.md"))) throw new Error(`installed skill missing SKILL.md: ${dir}`);
      if (LINK_UNSUPPORTED_SKILLS.has(name)) {
        if (!existsSync(join(dir, ".skill-receipt.json"))) throw new Error(`link-unsupported skill must install as managed copy: ${dir}`);
      } else if (!realpathSync(dir).startsWith(realpathSync(join(root, "skills")))) {
        throw new Error(`default mode must link to the repository: ${dir}`);
      }
    }
  }
  proof.observations.outro = cleanAnsi(out).trim().split(/\r?\n/).at(-1);
  proof.result = "PASS";
} catch (error) {
  proof.error = error.message;
  proof.result = "FAIL";
  process.exitCode = 1;
} finally {
  if (child && child.exitCode === null && child.signalCode === null) child.kill();
  try {
    rmSync(home, { recursive: true, force: true });
  } catch (error) {
    proof.cleanupError = error.message;
    proof.result = "FAIL";
    process.exitCode = 1;
  }
  writeFileSync(proofFile, JSON.stringify(proof, null, 2) + "\n");
  if (!existsSync(proofFile)) {
    console.error("evidence missing after cleanup:", proofFile);
    process.exitCode = 1;
    console.log("FAIL", proofFile);
    process.exit();
  }
  const saved = JSON.parse(readFileSync(proofFile, "utf8"));
  console.log(saved.result, proofFile);
  if (saved.error) console.error(saved.error);
  if (saved.cleanupError) console.error(saved.cleanupError);
}
