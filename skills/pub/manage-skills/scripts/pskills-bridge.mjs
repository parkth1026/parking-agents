#!/usr/bin/env node
/**
 * Zero-dependency standalone bridge for `manage-skills`.
 * Safe to copy into any host skill directory (e.g. `~/.agents/skills/manage-skills/scripts/pskills-bridge.mjs`).
 *
 * Locates and invokes `pskills` in deterministic priority order:
 *   1. `process.env.PSKILLS_CLI_PATH` (explicit override)
 *   2. `../../../../scripts/pskills.mjs` relative to this script (direct repo tree execution)
 *   3. `<userHome>/.parking-agents/cli-locator.json` -> `cliPath` (installed copy resolution)
 *   4. `pskills` executable on `PATH` (`npm link` / global install)
 */

import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const bridgeDir = dirname(fileURLToPath(import.meta.url));

export function resolveUserHome(env = process.env, platform = process.platform) {
  const explicit = env?.PARKING_AGENTS_HOME?.trim();
  if (explicit) return explicit;
  const primary =
    platform === "win32"
      ? env?.USERPROFILE?.trim() || env?.HOME?.trim()
      : env?.HOME?.trim() || env?.USERPROFILE?.trim();
  return primary || homedir();
}

function isRegularFile(filePath) {
  if (!filePath || !existsSync(filePath)) return false;
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function isExecutableFile(filePath, platform = process.platform) {
  if (!isRegularFile(filePath)) return false;
  if (platform === "win32") return true;
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function findPskillsOnPath(env = process.env, platform = process.platform) {
  const rawPath =
    platform === "win32"
      ? (env?.PATH ?? env?.Path ?? "")
      : (env?.PATH ?? "");
  if (!rawPath) return null;
  const sep = platform === "win32" ? ";" : ":";
  const binNames =
    platform === "win32"
      ? ["pskills.exe", "pskills.cmd", "pskills.bat", "pskills"]
      : ["pskills"];
  for (const rawDir of String(rawPath).split(sep)) {
    const dir = rawDir.trim();
    if (!dir) continue;
    for (const bin of binNames) {
      const candidate = join(dir, bin);
      if (isExecutableFile(candidate, platform)) {
        return candidate;
      }
    }
  }
  return null;
}

export function resolvePskillsCli({ env = process.env, platform = process.platform, scriptDir = bridgeDir } = {}) {
  const checked = [];
  const locatorFile = join(resolveUserHome(env, platform), ".parking-agents", "cli-locator.json");
  const fail = code => ({ ok: false, code, locatorFile, checked });
  const entry = (target, source) => ({
    ok: true, target, source, kind: source === "PATH" || !/\.[cm]?js$/i.test(target) ? "path-bin" : "node-script",
  });
  if (env.PSKILLS_CLI_PATH !== undefined && env.PSKILLS_CLI_PATH !== "") {
    const path = resolve(env.PSKILLS_CLI_PATH.trim());
    checked.push({ tier: "PSKILLS_CLI_PATH", path });
    return isRegularFile(path) ? entry(path, "PSKILLS_CLI_PATH") : fail("cli_path_invalid");
  }
  const repo = resolve(scriptDir, "../../../../scripts/pskills.mjs");
  checked.push({ tier: "repo-tree", path: repo });
  if (isRegularFile(repo)) return entry(repo, "repo-tree");
  checked.push({ tier: "cli-locator", path: locatorFile });
  try {
    const locator = JSON.parse(readFileSync(locatorFile, "utf8"));
    const path = Object.hasOwn(locator, "cliPath") ? locator.cliPath : (typeof locator?.repoRoot === "string" && locator.repoRoot.trim()
      ? join(locator.repoRoot, "scripts", "pskills.mjs") : null);
    if (typeof path !== "string" || !isAbsolute(path)) return fail("locator_invalid");
    if (!isRegularFile(path)) return fail("locator_missing");
    return { ...entry(path, "cli-locator"), locatorFile };
  } catch (err) {
    if (err.code !== "ENOENT") return fail("locator_invalid");
  }
  checked.push({ tier: "PATH", path: "pskills" });
  const bin = findPskillsOnPath(env, platform);
  return bin ? entry(resolve(bin), "PATH") : fail("PSKILLS_CLI_NOT_FOUND");
}

const errors = {
  PSKILLS_CLI_NOT_FOUND: "未找到本机 pskills 命令行入口",
  cli_path_invalid: "PSKILLS_CLI_PATH 指向的入口无效",
  locator_invalid: "cli-locator.json 损坏或无法读取",
  locator_missing: "登记的 pskills 入口已失效",
  UNSAFE_SHELL_ARGS: "Windows 包装器不接受命令解释器元字符",
  protocol_invalid: "无法读取有效的 pskills 协议",
  protocol_incompatible: "pskills 协议版本不兼容",
  tool_mismatch: "入口未声明为 pskills",
  capability_missing: "当前入口不支持所需操作",
  confirmation_required: "缺少本次预览返回的确认值",
  preview_changed: "程序、能力、参数或预览结果已变化",
  invalid_response: "命令未返回有效的 JSON 结果",
  write_interrupted: "未收到完整写入结果，部分副本可能已经改变",
  invalid_arguments: "命令参数无效",
};

function fail(code, json, details = {}, fields = {}) {
  const error = errors[code];
  const hint = code === "write_interrupted" ? "先用 status --json 核对目标和回执，再重新预览。不要直接重试写入。"
    : ["preview_changed", "confirmation_required"].includes(code)
    ? "重新运行 --dry-run --json，确认后使用 --confirm 和本次的 confirmation"
    : "检查入口及命令参数，必要时用 install-skills.cmd 或 install-skills.command 重新登记兼容版本";
  if (json) console.log(JSON.stringify({ schemaVersion: 1, ok: false, code, error, hint, details, ...fields }));
  else console.error(error + "。" + hint);
  return code === "UNSAFE_SHELL_ARGS" ? 2 : 1;
}

const WIN_CMD_META_RE = /[&|<>^%\r\n\0]/;

function unwrapCmdWrapperToMjs(cmdPath) {
  if (!isRegularFile(cmdPath)) return null;
  let text;
  try {
    text = readFileSync(cmdPath, "utf8");
  } catch {
    return null;
  }
  const wrapperDir = dirname(resolve(cmdPath));
  const pattern = /"([^"\r\n]+?\.mjs)"|([^\s"\r\n]+?\.mjs)/gi;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    const rawToken = match[1] ?? match[2];
    if (!rawToken) continue;
    const expanded = rawToken
      .replace(/%~dp0/gi, `${wrapperDir}\\`)
      .replace(/%dp0%/gi, wrapperDir);
    const candidate = resolve(wrapperDir, expanded);
    if (isRegularFile(candidate)) {
      return candidate;
    }
  }
  return null;
}

function quoteWinCmdToken(token) {
  const s = String(token ?? "");
  if (!s) return '""';
  const escaped = s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1");
  return /[\s"]/u.test(s) ? `"${escaped}"` : escaped;
}

function launch(resolved, env, platform) {
  const wrapper = platform === "win32" && /\.(cmd|bat)$/i.test(resolved.target);
  const script = wrapper ? unwrapCmdWrapperToMjs(resolved.target) : resolved.kind === "node-script" ? resolved.target : null;
  const command = script ? process.execPath : wrapper ? env.ComSpec || "cmd.exe" : resolved.target;
  const cmd = wrapper && !script;
  const run = (args, capture = true) => {
    const params = cmd
      ? ["/d", "/s", "/c", '"' + [resolved.target, ...args].map(quoteWinCmdToken).join(" ") + '"']
      : script ? [script, ...args] : args;
    return spawnSync(command, params, {
      env, shell: false, windowsHide: true, windowsVerbatimArguments: cmd,
      stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit", encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024, timeout: args[0] === "protocol" ? 10000 : undefined,
    });
  };
  const identity = () => [...new Set([resolved.target, script].filter(Boolean))].map(path =>
    [realpathSync(path), createHash("sha256").update(readFileSync(path)).digest("hex")]);
  return { run, identity };
}

function parse(res) {
  try {
    const body = JSON.parse(res.stdout);
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch {}
  return null;
}

function receiptState({ name, path }) {
  if (typeof path !== "string" || !isAbsolute(path)) return undefined;
  try {
    const dir = lstatSync(path, { throwIfNoEntry: false });
    if (!dir) return null;
    if (!dir.isDirectory()) return undefined;
    const file = join(path, ".skill-receipt.json");
    if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) return undefined;
    const bytes = readFileSync(file);
    if (JSON.parse(bytes).name !== name) return undefined;
    return createHash("sha256").update(bytes).digest("hex");
  } catch {
    return undefined;
  }
}

function interruptedWrite(res, planned, before) {
  const observed = [];
  const unverified = [];
  for (const [index, item] of planned.entries()) {
    const after = receiptState(item);
    if (before[index] !== undefined && after !== undefined && after !== before[index]) {
      observed.push({ ...item, state: after === null ? "directory_removed" : "receipt_changed" });
    } else {
      unverified.push(item);
    }
  }
  const reason = res.error?.code ?? res.stderr?.match(/\b(?:ENOSPC|EACCES|EPERM|EBUSY|ENOENT|EIO|ENOMEM)\b/)?.[0] ?? "invalid_response";
  return fail("write_interrupted", true, { exitCode: res.status, signal: res.signal, reason, observed, unverified });
}

function operation(args) {
  const [verb, sub] = args;
  if (verb === "profile") return sub;
  if (verb === "uninstall") return "remove";
  if (verb === "preset" || verb === "source") return verb + "." + (sub === "rm" ? (verb === "preset" ? "delete" : "remove") : sub);
  return verb;
}

const previewOperations = new Set(["install", "adopt", "remove", "add", "update", "source.remove", "preset.apply", "import"]);
const reads = new Set(["list", "doctor", "status", "source.list", "preset.list", "version", "--version", "-v", "help", "--help", "-h", "protocol"]);

export function main(argv = process.argv.slice(2), { env = process.env, platform = process.platform, scriptDir = bridgeDir } = {}) {
  const json = argv.includes("--json");
  const cli = resolvePskillsCli({ env, platform, scriptDir });
  if (!cli.ok) return fail(cli.code, json, { source: cli.checked.at(-1).tier }, cli.code === "PSKILLS_CLI_NOT_FOUND" ? cli : {});
  if (argv[0] === "--resolve-cli") {
    console.log(json ? JSON.stringify({ schemaVersion: 1, ...cli }) : cli.target);
    return 0;
  }
  if (platform === "win32" && /\.(cmd|bat)$/i.test(cli.target) && [cli.target, ...argv].some(v => WIN_CMD_META_RE.test(v))) {
    return fail("UNSAFE_SHELL_ARGS", json);
  }
  const { run, identity } = launch(cli, env, platform);
  const args = [...argv];
  const op = operation(args);
  const dry = args.includes("--dry-run");
  const guarded = previewOperations.has(op);
  const at = args.indexOf("--confirm");
  const confirm = at === -1 ? null : args.splice(at, 2)[1];
  if (args.includes("--force") || args.includes("--expected-preview") || args.includes("--confirm") || (at !== -1 && (dry || !guarded || !confirm)) || (dry && !guarded)) {
    return fail("invalid_arguments", json);
  }
  const forward = (params, planned) => {
    const before = json && planned ? planned.map(receiptState) : null;
    const res = run(params, json);
    if (json) {
      const data = parse(res);
      if (!data && before) return interruptedWrite(res, planned, before);
      if (!data) return fail("invalid_response", json);
      console.log(JSON.stringify(data));
    }
    return res.status ?? 1;
  };
  if (reads.has(op)) return forward(args);

  let entry;
  try {
    entry = identity();
  } catch {
    return fail("cli_path_invalid", json);
  }
  const probe = run(["protocol", "--json"]);
  const meta = parse(probe);
  if (probe.status !== 0 || !meta || typeof meta.version !== "string" || !meta.version.trim() ||
      !Array.isArray(meta.capabilities) || !meta.capabilities.every(c => typeof c === "string")) {
    return fail("protocol_invalid", json);
  }
  if (meta.tool !== "pskills") return fail("tool_mismatch", json);
  if (meta.protocolVersion !== 1) return fail("protocol_incompatible", json, { required: 1 });
  const need = [op];
  if (guarded) need.push("preview");
  if (args.includes("--project")) need.push("project");
  if (args.includes("--fill-missing")) need.push("preset.fillMissing");
  const missing = need.filter(c => !meta.capabilities.includes(c));
  if (missing.length) return fail("capability_missing", json, { missing });
  if (!guarded || args.includes("--help") || args.includes("-h")) return forward(args);
  if (!dry && !confirm) return fail("confirmation_required", json);

  const scope = args.filter(a => a !== "--json" && a !== "--dry-run");
  const preview = run([...scope, "--dry-run", "--json"]);
  const report = parse(preview);
  if (!report) return fail("invalid_response", json);
  if (preview.status !== 0 || report.ok === false) {
    console.log(JSON.stringify(report));
    return preview.status || 1;
  }
  if (report.dryRun !== true || report.blocked === true) return fail("invalid_response", json);
  try {
    if (JSON.stringify(entry) !== JSON.stringify(identity())) return fail("preview_changed", json);
  } catch {
    return fail("preview_changed", json);
  }
  const confirmation = createHash("sha256").update(JSON.stringify([
    cli.source, entry, meta.tool, meta.version, meta.protocolVersion, meta.implementationDigest, [...meta.capabilities].sort(),
    scope, report.preview ?? report,
  ])).digest("hex");
  if (dry) {
    console.log(JSON.stringify({ ...report, confirmation }));
    return 0;
  }
  if (confirm !== confirmation) return fail("preview_changed", json);
  if (report.preview && ["install", "add", "update", "preset.apply", "import"].includes(op)) {
    args.push("--expected-preview", report.preview);
  }
  const planned = report.details?.planned;
  return forward(args, Array.isArray(planned) ? planned.map(({ name, path, action }) => ({ name, path, action })) : []);
}

let isMain = false;
if (process.argv[1]) {
  try {
    isMain =
      pathToFileURL(realpathSync(process.argv[1])).href ===
      pathToFileURL(realpathSync(fileURLToPath(import.meta.url))).href;
  } catch {
    isMain = false;
  }
}

if (isMain) {
  process.exitCode = main();
}
