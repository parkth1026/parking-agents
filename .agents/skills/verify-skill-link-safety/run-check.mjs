#!/usr/bin/env node
/**
 * Formal check for skill-link mutation safety.
 *   node .agents/skills/verify-skill-link-safety/run-check.mjs
 *   node .agents/skills/verify-skill-link-safety/run-check.mjs --expect-fail
 *   node .agents/skills/verify-skill-link-safety/run-check.mjs --concurrency-bridge
 */
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync, existsSync, rmSync, readdirSync, lstatSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { explore, formatCounterexample } from "./model/check.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../../..");
const args = new Set(process.argv.slice(2));
const expectFail = args.has("--expect-fail");
const bridge = args.has("--concurrency-bridge");

function runModel() {
  const brokenUninstall = expectFail;
  const result = explore({ brokenUninstall, maxDepth: 3 });
  if (expectFail) {
    if (result.ok) {
      console.error("FAIL: expected broken uninstall to violate safety, but model stayed green");
      process.exit(1);
    }
    console.log("PASS (caught injected broken uninstall)");
    console.log(result.why);
    console.log(formatCounterexample(result.counterexample));
    return;
  }
  if (!result.ok) {
    console.error("FAIL:", result.why);
    console.error(formatCounterexample(result.counterexample));
    process.exit(1);
  }
  console.log(`PASS model checked=${result.checked} seeds=${result.seeds}`);
}

async function runBridge() {
  const { installSkills, uninstallSkills } = await import(
    pathToFileURL(join(root, "scripts", "skill-links.mjs")).href
  );
  const sandbox = mkdtempSync(join(tmpdir(), "link-safety-bridge-"));
  const sourceRoot = join(sandbox, "skills", "life");
  const target = join(sandbox, "agents-skills");
  mkdirSync(join(sourceRoot, "alpha"), { recursive: true });
  mkdirSync(join(sourceRoot, "beta"), { recursive: true });
  writeFileSync(join(sourceRoot, "alpha", "SKILL.md"), "---\nname: alpha\n---\n");
  writeFileSync(join(sourceRoot, "beta", "SKILL.md"), "---\nname: beta\n---\n");
  mkdirSync(target, { recursive: true });
  const foreign = join(target, "external-example");
  mkdirSync(foreign, { recursive: true });
  writeFileSync(join(foreign, "SKILL.md"), "---\nname: external-example\n---\nforeign\n");
  const foreignLink = join(target, "other-repo-skill");
  const other = join(sandbox, "other-repo", "other-repo-skill");
  mkdirSync(other, { recursive: true });
  writeFileSync(join(other, "SKILL.md"), "---\nname: other-repo-skill\n---\n");
  symlinkSync(other, foreignLink, "junction");

  const sources = [join(sandbox, "skills")];
  installSkills({ sources, target, skillNames: ["alpha"] });
  uninstallSkills({ sources, target });

  if (!existsSync(join(foreign, "SKILL.md"))) {
    console.error("FAIL bridge: foreign real dir deleted by uninstall");
    rmSync(sandbox, { recursive: true, force: true });
    process.exit(1);
  }
  if (!existsSync(foreignLink)) {
    console.error("FAIL bridge: foreign link deleted by uninstall");
    rmSync(sandbox, { recursive: true, force: true });
    process.exit(1);
  }
  // whole-set install of only beta should not remove foreign
  installSkills({ sources, target, excludeCategories: [] });
  if (!existsSync(join(foreign, "SKILL.md")) || !existsSync(foreignLink)) {
    console.error("FAIL bridge: foreign entry removed by whole-set install");
    rmSync(sandbox, { recursive: true, force: true });
    process.exit(1);
  }
  console.log("PASS concurrency-bridge");
  console.log(
    "remaining:",
    readdirSync(target)
      .filter((n) => {
        try {
          return lstatSync(join(target, n));
        } catch {
          return false;
        }
      })
      .join(", "),
  );
  rmSync(sandbox, { recursive: true, force: true });
}

runModel();
if (bridge) {
  await runBridge();
}
