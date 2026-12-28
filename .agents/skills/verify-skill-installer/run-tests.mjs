import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  accessSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { AGENTS, SKILL_LOCATIONS, resolveAllUniqueLocations } from "../../../scripts/agent-registry.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const evidenceRoot = join(root, "artifacts", "verify-skill-installer");
mkdirSync(evidenceRoot, { recursive: true });
const proofFile = join(mkdtempSync(join(evidenceRoot, "run-")), "proof.json");
const home = mkdtempSync(join(tmpdir(), "verify-skill-installer-"));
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
const target = join(home, ".agents", "skills");
const subject = "wayfinder";
const source = join(root, "skills", "third-party", "mattpocock-skills", "engineering", subject);
const installed = join(target, subject);
const proof = { result: "NOT_RUN", commands: [], observations: {} };

function run(args, expectSuccess = true) {
  const { status, stdout, stderr, error } = spawnSync(process.execPath, args, {
    cwd: root, env, encoding: "utf8",
  });
  proof.commands.push({ args, status, stdout, stderr });
  if (error) throw error;
  assert.notEqual(status, null, "CLI terminated without exit status");
  assert.equal(status === 0, expectSuccess, stdout + stderr);
  return stdout.trim();
}

function checkInstalled() {
  const resolved = realpathSync(installed);
  assert.notEqual(resolved, realpathSync(source));
  const receipt = JSON.parse(readFileSync(join(installed, ".skill-receipt.json"), "utf8"));
  assert.equal(receipt.name, subject);
  assert.equal(receipt.source, "parking-agents:" + relative(root, source).replaceAll("\\", "/"));
  assert.deepEqual(readFileSync(join(installed, "SKILL.md")), readFileSync(join(source, "SKILL.md")));
  return resolved;
}

try {
  const observedHome = run(["-p", "require('node:os').homedir()"]);
  assert.equal(realpathSync(observedHome), realpathSync(home), "isolated home required");
  assert.match(run(["scripts/install-skills.mjs", "--help"]), /--skills/);
  readFileSync(join(source, "SKILL.md"));
  const external = join(target, "external-example", "SKILL.md");
  mkdirSync(join(target, "external-example"), { recursive: true });
  const original = "---\nname: external-example\n---\nIndependent skill\n";
  writeFileSync(external, original);
  const initial = readdirSync(target).filter(name => name !== ".skill-install");
  const install = ["scripts/install-skills.mjs", "--target", "agents", "--mode", "copy", "--skills"];
  proof.result = "FAIL";
  const preview = run([...install, subject, "--dry-run"]);
  // A request echo can name the subject even when the actual plan is empty or wrong.
  const created = preview.match(/^created \(1\):\r?\n[ \t]+([^\r\n]+)/m);
  assert.ok(created, "expected one created skill in the preview");
  const [plannedName, ...details] = created[1].trim().replaceAll("\\", "/").split(/[\s[\]]+/);
  assert.equal(plannedName, subject);
  assert.ok(details.includes(relative(root, source).replaceAll("\\", "/")), "incorrect preview source");
  proof.observations.plannedCreation = created[1].trim();
  proof.observations.afterPreview = readdirSync(target).filter(name => name !== ".skill-install");
  assert.deepEqual(proof.observations.afterPreview, initial);

  run([...install, subject]);
  proof.observations.firstInstall = checkInstalled();
  assert.match(run([...install, subject]), /复制字节 0/);
  proof.observations.repeatInstall = checkInstalled();
  const unknown = "missing-skill-for-installer-verification";
  run([...install, unknown], false);
  const rejected = proof.commands.at(-1);
  assert.ok((rejected.stdout + rejected.stderr).includes(unknown));
  proof.observations.afterRejection = checkInstalled();

  // The default mode links straight to the working tree; removing the link must leave the source alone.
  run(["scripts/install-skills.mjs", "--target", "agents", "--skills", subject]);
  assert.equal(realpathSync(installed), realpathSync(source));
  run(["scripts/uninstall-skills.mjs", "--target", "agents"]);
  assert.equal(existsSync(installed), false);
  assert.ok(existsSync(join(source, "SKILL.md")));
  run([...install, subject]);

  // Remove the named install so it cannot hide a missing default install.
  run(["scripts/uninstall-skills.mjs", "--target", "agents"]);
  proof.observations.beforeDefault = readdirSync(target).filter(name => name !== ".skill-install");
  assert.deepEqual(proof.observations.beforeDefault, initial);
  assert.equal(readFileSync(external, "utf8"), original);
  run(["scripts/install-skills.mjs", "--target", "agents", "--mode", "copy", "--set", "default"]);
  const thirdPartyChecks = [
    ["wayfinder", ["mattpocock-skills", "engineering", "wayfinder"]],
    ["ui-ux-pro-max", ["ui-ux-pro-max-skill", "ui-ux-pro-max"]],
    ["huashu-nuwa", ["nuwa-skill", "huashu-nuwa"]],
    ["diagram-design", ["diagram-design", "diagram-design"]],
    ["guizang-ppt-skill", ["guizang-ppt-skill", "guizang-ppt-skill"]],
    ["playwright-cli", ["playwright-cli", "playwright-cli"]],
    ["shadcn", ["shadcn", "shadcn"]],
    ["modern-web-guidance", ["modern-web-guidance", "modern-web-guidance"]],
    ["humanizer-zh", ["humanizer-zh", "humanizer-zh"]],
    ["gh", ["gh", "gh"]],
    ["drawio", ["drawio-mcp", "drawio"]],
    ["react-doctor", ["react-doctor", "react-doctor"]],
    ["anti-ai-writing-kit-zh", ["anti-ai-writing-kit-zh", "anti-ai-writing-kit-zh"]],
    ["ssh-easy-link", ["ssh-easy-link", "ssh-easy-link"]],
    ["weknora-shared", ["weknora", "weknora-shared"]],
  ];
  for (const [installName, segments] of thirdPartyChecks) {
    const dir = join(target, installName);
    const repo = join(root, "skills", "third-party", ...segments);
    assert.notEqual(realpathSync(dir), realpathSync(repo));
    assert.deepEqual(readFileSync(join(dir, "SKILL.md")), readFileSync(join(repo, "SKILL.md")));
    const receipt = JSON.parse(readFileSync(join(dir, ".skill-receipt.json"), "utf8"));
    assert.equal(receipt.source, "parking-agents:skills/third-party/" + segments.join("/"));
  }
  assert.ok(existsSync(join(target, "shadcn", "agents", "openai.yaml")), "shadcn openai.yaml normalization missing");
  for (const file of ["dist/ssh-easy-link.exe", "dist/ssh-easy-link-linux-x64", "dist/ssh-easy-link-darwin-arm64"]) {
    const repoFile = join(root, "skills", "third-party", "ssh-easy-link", "ssh-easy-link", file);
    const installedFile = join(target, "ssh-easy-link", file);
    assert.equal(createHash("sha256").update(readFileSync(installedFile)).digest("hex"), createHash("sha256").update(readFileSync(repoFile)).digest("hex"), file + " binary mismatch");
    if (process.platform !== "win32" && !file.endsWith(".exe")) {
      accessSync(installedFile, constants.X_OK);
    }
  }

  run(["scripts/uninstall-skills.mjs", "--target", "agents"]);
  proof.observations.afterUninstall = readdirSync(target).filter(name => name !== ".skill-install");
  assert.deepEqual(proof.observations.afterUninstall, initial);
  assert.equal(readFileSync(external, "utf8"), original);
  proof.result = "PASS";
} catch (error) {
  proof.error = error.message;
  process.exitCode = 1;
} finally {
  try {
    rmSync(home, { recursive: true, force: true });
  } catch (error) {
    proof.cleanupError = error.message;
    proof.result = "FAIL";
    process.exitCode = 1;
  }
  writeFileSync(proofFile, JSON.stringify(proof, null, 2) + "\n");
  const saved = JSON.parse(readFileSync(proofFile, "utf8"));
  console.log(saved.result, proofFile);
  if (saved.error) console.error(saved.error);
  if (saved.cleanupError) console.error(saved.cleanupError);
}
