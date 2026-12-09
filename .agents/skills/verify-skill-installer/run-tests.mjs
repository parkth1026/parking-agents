import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const evidenceRoot = join(root, "artifacts", "verify-skill-installer");
mkdirSync(evidenceRoot, { recursive: true });
const proofFile = join(mkdtempSync(join(evidenceRoot, "run-")), "proof.json");
const home = mkdtempSync(join(tmpdir(), "verify-skill-installer-"));
const env = { ...process.env, HOME: home, USERPROFILE: home };
const target = join(home, ".agents", "skills");
const pstack = join(root, "skills", "third-party", "pstack");
const source = join(pstack, "why");
const installed = join(target, "why");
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
  assert.equal(resolved, realpathSync(source));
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
  const initial = readdirSync(target);
  const install = ["scripts/install-skills.mjs", "--target", "agents", "--skills"];
  proof.result = "FAIL";
  const preview = run([...install, "why", "--dry-run"]);
  // A request echo can name why even when the actual plan is empty or wrong.
  const created = preview.match(/^created \(1\):\r?\n[ \t]+([^\r\n]+)/m);
  assert.ok(created, "expected one created skill in the preview");
  const [plannedName, ...details] = created[1].trim().replaceAll("\\", "/").split(/[\s[\]]+/);
  assert.equal(plannedName, "why");
  assert.ok(details.includes(relative(root, source).replaceAll("\\", "/")), "incorrect preview source");
  proof.observations.plannedCreation = created[1].trim();
  proof.observations.afterPreview = readdirSync(target);
  assert.deepEqual(proof.observations.afterPreview, initial);

  run([...install, "why"]);
  proof.observations.firstInstall = checkInstalled();
  run([...install, "why"]);
  proof.observations.repeatInstall = checkInstalled();
  const unknown = "missing-skill-for-installer-verification";
  run([...install, unknown], false);
  const rejected = proof.commands.at(-1);
  assert.ok((rejected.stdout + rejected.stderr).includes(unknown));
  proof.observations.afterRejection = checkInstalled();

  // Remove the named install so it cannot hide a missing default install.
  run(["scripts/uninstall-skills.mjs", "--target", "agents"]);
  proof.observations.beforeDefault = readdirSync(target);
  assert.deepEqual(proof.observations.beforeDefault, initial);
  assert.equal(readFileSync(external, "utf8"), original);
  run(["scripts/install-skills.mjs", "--target", "agents", "--set", "default"]);
  const expected = readdirSync(pstack, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && existsSync(join(pstack, entry.name, "SKILL.md")));
  proof.observations.defaultSkills = {};
  for (const { name } of expected) {
    // Aliased skills (pstack-tdd, ...) install under the name in their .install-name file.
    const alias = join(pstack, name, ".install-name");
    const entry = join(target, existsSync(alias) ? readFileSync(alias, "utf8").trim() : name);
    assert.equal(realpathSync(entry), realpathSync(join(pstack, name)));
    assert.deepEqual(readFileSync(join(entry, "SKILL.md")), readFileSync(join(pstack, name, "SKILL.md")));
    proof.observations.defaultSkills[name] = realpathSync(entry);
  }
  const thirdPartyChecks = [
    ["wayfinder", ["mattpocock-skills", "engineering", "wayfinder"]],
    ["ui-ux-pro-max", ["ui-ux-pro-max-skill", "ui-ux-pro-max"]],
    ["huashu-nuwa", ["nuwa-skill", "huashu-nuwa"]],
    ["diagram-design", ["diagram-design", "diagram-design"]],
    ["unslop", ["unslop", "unslop"]],
    ["guizang-ppt-skill", ["guizang-ppt-skill", "guizang-ppt-skill"]],
    ["playwright-cli", ["playwright-cli", "playwright-cli"]],
    ["shadcn", ["shadcn", "shadcn"]],
    ["modern-web-guidance", ["modern-web-guidance", "modern-web-guidance"]],
    ["humanizer-zh", ["humanizer-zh", "humanizer-zh"]],
    ["gh", ["gh", "gh"]],
    ["drawio", ["drawio-mcp", "drawio"]],
    ["react-doctor", ["react-doctor", "react-doctor"]],
  ];
  for (const [installName, segments] of thirdPartyChecks) {
    assert.equal(
      realpathSync(join(target, installName)),
      realpathSync(join(root, "skills", "third-party", ...segments)),
      `wrong link target for ${installName}`
    );
  }
  assert.ok(existsSync(join(target, "shadcn", "agents", "openai.yaml")), "shadcn openai.yaml normalization missing");

  run(["scripts/uninstall-skills.mjs", "--target", "agents"]);
  proof.observations.afterUninstall = readdirSync(target);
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
