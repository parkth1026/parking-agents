import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const skillRoot = dirname(fileURLToPath(import.meta.url));
const modelDir = join(skillRoot, "model");
const jar = join(modelDir, "tla2tools-v1.7.1.jar");
const spec = "InstallCrashRecovery.tla";
const config = "MC.cfg";

function run(command, args, options) {
  const result = spawnSync(command, args, { encoding: "utf8", ...options });
  process.stdout.write(result.stdout ?? "");
  process.stderr.write(result.stderr ?? "");
  if (result.error) {
    console.error(`ERROR running ${command}: ${result.error.message}`);
    return 127;
  }
  return result.status ?? 1;
}

if (!existsSync(jar)) {
  console.error(`missing pinned TLC jar: ${jar}`);
  process.exit(2);
}

console.log("== TLC model check ==");
const metaDir = mkdtempSync(join(tmpdir(), "tlc-install-crash-"));
let tlcStatus;
try {
  tlcStatus = run(
    "java",
    ["-cp", jar, "tlc2.TLC", "-metadir", metaDir, "-config", config, spec],
    { cwd: modelDir },
  );
} finally {
  rmSync(metaDir, { recursive: true, force: true });
}

console.log("== real-code crash conformance ==");
const codeStatus = run(process.execPath, [join(skillRoot, "check-code.mjs")], { cwd: skillRoot });

if (tlcStatus !== 0 || codeStatus !== 0) {
  console.error(`FORMAL CHECK FAIL: tlc=${tlcStatus} code=${codeStatus}`);
  process.exit(1);
}
console.log("FORMAL CHECK PASS");
