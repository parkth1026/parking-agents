import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const sandbox = mkdtempSync(join(tmpdir(), "skill-review-"));
const cases = [
  { suite: "external-sources", test: "Codex #1 regression" },
  {
    module: "skill-external-sources", suite: "external-sources", test: "Codex #7 & Claude P3-2",
    remove: /    if \(Buffer\.compare\(localNameBytes, cdRawNameBytes\) !== 0\) \{\n      throw new Error\([^\n]+filename mismatch[^\n]+\n    \}\n/,
    assertion: "assert.throws(() => extractZipArchive(lfhMismatchBuf, lfhOut)",
  },
  {
    module: "skill-profile", suite: "presets-and-profile", test: "Codex R2 #2, #3, #4",
    remove: /      existingTouchedPresetDigests,\n/,
    assertion: "profile: raceProfile,\n          agents:",
  },
];

try {
  for (const item of ["package.json", "scripts", "config", "skills/pub/mindmap", dirname("skills/third-party/gh/gh/SKILL.md")]) {
    cpSync(join(repo, item), join(sandbox, item), { recursive: true });
  }
  mkdirSync(join(sandbox, "tests/skills"), { recursive: true });
  for (const c of cases) {
    const suite = "tests/skills/test-" + c.suite + ".mjs";
    cpSync(join(repo, suite), join(sandbox, suite));
    let line, file, fixed;
    if (c.remove) {
      const testSource = readFileSync(join(sandbox, suite), "utf8").replaceAll("\r\n", "\n");
      const pos = testSource.indexOf(c.assertion);
      assert.ok(pos > 0);
      line = testSource.slice(0, testSource.lastIndexOf("assert.throws(", pos)).split("\n").length;
      file = join(sandbox, "scripts", c.module + ".mjs");
      fixed = readFileSync(file, "utf8").replaceAll("\r\n", "\n");
      assert.match(fixed, c.remove);
      console.log(c.test, "removed from", c.module, JSON.stringify(fixed.match(c.remove)[0]));
    }
    for (const phase of c.remove ? ["before", "after"] : ["current"]) {
      if (c.remove) writeFileSync(file, phase === "before" ? fixed.replace(c.remove, "") : fixed);
      const run = spawnSync(process.execPath, ["--test", "--test-reporter=spec", "--test-name-pattern=" + c.test, suite], {
        cwd: sandbox, encoding: "utf8", windowsHide: true,
        env: { ...process.env, HOME: sandbox, USERPROFILE: sandbox, PARKING_AGENTS_HOME: sandbox, NO_COLOR: "1" },
      });
      const log = run.stdout + run.stderr;
      console.log(phase, log.replaceAll(sandbox, "<sandbox>").replaceAll(sandbox.replaceAll("\\", "/"), "<sandbox>").trim());
      const marker = phase === "before" ? "✖ " : "✔ ";
      const hits = log.split("\n").filter(row => row.trimStart().startsWith(marker + c.test));
      assert.ok(hits.length, "未命中指定测试 " + c.test);
      assert.match(log, /tests 1\b/);
      if (phase === "before") {
        assert.equal(run.status, 1);
        assert.match(log, /AssertionError.*Missing expected exception/);
        assert.ok(log.includes("test-" + c.suite + ".mjs:" + line + ":"), "wrong failure site, expected line " + line);
      } else {
        assert.equal(run.status, 0);
        assert.match(log, /pass 1\b/);
      }
    }
  }
} finally {
  rmSync(sandbox, { recursive: true, force: true });
}
