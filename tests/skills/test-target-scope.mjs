import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, it } from "node:test";
import {
  SKILL_LOCATIONS,
  findSkillLocation,
  formatLegacyTargetLabel,
  isCustomPathTarget,
  normalizeLocationKey,
  resolveLocationInfo,
  resolveTargetScope,
} from "../../scripts/agent-registry.mjs";

function withTempHome(fn) {
  const dir = mkdtempSync(join(tmpdir(), "target-scope-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("isCustomPathTarget", () => {
  const cases = [
    { input: "./custom", expected: true },
    { input: "../custom", expected: true },
    { input: ".", expected: true },
    { input: "sub/dir", expected: true },
    { input: "sub\\dir", expected: true },
    { input: "/tmp/custom-skills", expected: true },
    { input: "C:\\Users\\demo\\skills", expected: true },
    { input: "C:/Users/demo/skills", expected: true },
    { input: "\\\\server\\share\\skills", expected: true },
    { input: "agents", expected: false },
    { input: "gemini", expected: false },
    { input: "both", expected: false },
    { input: "all", expected: false },
    { input: "bogus", expected: false },
    { input: "", expected: false },
  ];

  for (const { input, expected } of cases) {
    it(`classifies ${JSON.stringify(input)} as ${expected}`, () => {
      assert.equal(isCustomPathTarget(input), expected);
    });
  }
});

describe("resolveTargetScope", () => {
  it("resolves legacy aliases consistently including findSkillLocation('gemini')", () => {
    assert.equal(findSkillLocation("gemini")?.id, "antigravity");
    assert.equal(findSkillLocation("agents")?.id, "shared");

    withTempHome((home) => {
      const agentsScope = resolveTargetScope({ target: "agents", home, env: {} });
      assert.equal(agentsScope.scope, "global");
      assert.equal(agentsScope.targets.length, 1);
      assert.deepEqual(agentsScope.targets[0].locationIds, ["shared"]);
      assert.equal(agentsScope.targets[0].shared, true);

      const geminiScope = resolveTargetScope({ target: "gemini", home, env: {} });
      const agyScope = resolveTargetScope({ target: "antigravity", home, env: {} });
      assert.deepEqual(geminiScope.targets, agyScope.targets);
      assert.deepEqual(geminiScope.targets[0].locationIds, ["antigravity"]);

      const claudeAliasAgents = resolveTargetScope({ agents: ["claude-code"], home, env: {} });
      assert.equal(claudeAliasAgents.targets.length, 1);
      assert.deepEqual(claudeAliasAgents.targets[0].locationIds, ["claude"]);
    });
  });

  it("resolves every registered location ID in SKILL_LOCATIONS", () => {
    withTempHome((home) => {
      for (const loc of SKILL_LOCATIONS) {
        const res = resolveTargetScope({ target: loc.id, home, env: {} });
        assert.equal(res.scope, "global");
        assert.equal(res.projectDir, null);
        assert.equal(res.agents, null);
        assert.equal(res.targets.length, 1);
        assert.deepEqual(res.targets[0].locationIds, [loc.id]);
        assert.equal(res.targets[0].path, resolveLocationInfo(loc.id, home, { env: {} }).path);
      }
    });
  });

  it("deduplicates target 'both' normally and when CLAUDE_CONFIG_DIR points to ~/.agents", () => {
    withTempHome((home) => {
      const normal = resolveTargetScope({ target: "both", home, env: {} });
      assert.deepEqual(
        normal.targets.map((t) => t.locationIds),
        [["shared"], ["claude"]],
      );

      const env = { CLAUDE_CONFIG_DIR: join(home, ".agents") };
      const merged = resolveTargetScope({ target: "both", home, env });
      assert.equal(merged.targets.length, 1);
      assert.deepEqual(merged.targets[0].locationIds, ["shared", "claude"]);
      assert.equal(merged.targets[0].viaEnv, "CLAUDE_CONFIG_DIR");
      assert.equal(merged.targets[0].shared, true);
    });
  });

  it("deduplicates physically identical directories when ~/.claude/skills is junctioned to ~/.agents/skills", () => {
    withTempHome((home) => {
      const sharedSkills = join(home, ".agents", "skills");
      const claudeRoot = join(home, ".claude");
      const claudeSkills = join(claudeRoot, "skills");
      mkdirSync(sharedSkills, { recursive: true });
      mkdirSync(claudeRoot, { recursive: true });
      symlinkSync(sharedSkills, claudeSkills, process.platform === "win32" ? "junction" : "dir");

      const both = resolveTargetScope({ target: "both", home, env: {} });
      assert.equal(both.targets.length, 1);
      assert.deepEqual(both.targets[0].locationIds, ["shared", "claude"]);
      assert.equal(both.targets[0].shared, true);
      assert.equal(both.targets[0].path, sharedSkills);

      // Reverse insertion order (claude before shared) must still promote shared as the canonical representative
      const reversed = resolveTargetScope({ agents: ["claude", "codex"], home, env: {} });
      assert.equal(reversed.targets.length, 1);
      assert.deepEqual(reversed.targets[0].locationIds, ["shared", "claude"]);
      assert.equal(reversed.targets[0].shared, true);
      assert.equal(reversed.targets[0].path, sharedSkills);
    });
  });

  it("distinguishes target 'all' in install mode (4 fixed dirs) vs uninstall mode (base + existing registered dirs)", () => {
    withTempHome((home) => {
      const installAll = resolveTargetScope({ target: "all", mode: "install", home, env: {} });
      assert.deepEqual(
        installAll.targets.map((t) => t.locationIds[0]),
        ["shared", "claude", "workbuddy", "antigravity"],
      );

      const uninstallEmpty = resolveTargetScope({ target: "all", mode: "uninstall", home, env: {} });
      assert.deepEqual(
        uninstallEmpty.targets.map((t) => t.locationIds[0]),
        ["shared", "claude"],
      );

      mkdirSync(join(home, ".trae", "skills"), { recursive: true });
      mkdirSync(join(home, ".codebuddy", "skills"), { recursive: true });

      const uninstallWithExtra = resolveTargetScope({ target: "all", mode: "uninstall", home, env: {} });
      assert.deepEqual(
        uninstallWithExtra.targets.map((t) => t.locationIds[0]),
        ["shared", "claude", "codebuddy", "trae"],
      );

      const defaultUninstallAll = resolveTargetScope({
        defaultStrategy: "uninstall-all",
        home,
        env: {},
      });
      assert.deepEqual(defaultUninstallAll.targets, uninstallWithExtra.targets);
    });
  });

  it("resolves custom paths across relative, POSIX absolute, and Windows absolute forms", () => {
    withTempHome((home) => {
      const cwd = join(home, "workspace");
      const rel = resolveTargetScope({ target: "./my-skills", home, cwd, env: {} });
      assert.equal(rel.scope, "global");
      assert.equal(rel.targets.length, 1);
      assert.deepEqual(rel.targets[0].locationIds, []);
      assert.equal(rel.targets[0].shared, false);
      assert.equal(rel.targets[0].path, resolve(cwd, "./my-skills"));
      assert.equal(rel.targets[0].display, "~/workspace/my-skills");

      const posixAbs = resolveTargetScope({
        target: "/tmp/custom-skills",
        home: "/home/alice",
        cwd: "/home/alice/repo",
        platform: "linux",
        env: {},
      });
      assert.equal(posixAbs.targets[0].path, "/tmp/custom-skills");
      assert.equal(posixAbs.targets[0].key, "/tmp/custom-skills");
      assert.equal(posixAbs.targets[0].display, "/tmp/custom-skills");

      const winAbs = resolveTargetScope({
        target: "C:\\Custom\\Skills",
        home: "C:\\Users\\Alice",
        cwd: "C:\\Work",
        platform: "win32",
        env: {},
      });
      assert.equal(winAbs.targets[0].path, "C:\\Custom\\Skills");
      assert.equal(winAbs.targets[0].key, "c:/custom/skills");
      assert.equal(winAbs.targets[0].display, "C:/Custom/Skills");
    });
  });

  it("resolves --project scope into <project>/.agents/skills", () => {
    withTempHome((home) => {
      const cwd = home;
      const insideHome = resolveTargetScope({ projectDir: "my-app", home, cwd, env: {} });
      const expectedProject = resolve(cwd, "my-app");
      const expectedSkills = join(expectedProject, ".agents", "skills");
      assert.equal(insideHome.scope, "project");
      assert.equal(insideHome.projectDir, expectedProject);
      assert.equal(insideHome.agents, null);
      assert.equal(insideHome.targets.length, 1);
      assert.deepEqual(insideHome.targets[0], {
        key: normalizeLocationKey(expectedSkills),
        locationIds: ["project"],
        path: expectedSkills,
        display: "~/my-app/.agents/skills",
        viaEnv: null,
        shared: false,
      });
    });
  });

  it("supports defaultStrategy 'legacy-install' with and without existing workbuddy", () => {
    withTempHome((home) => {
      const withoutWb = resolveTargetScope({
        defaultStrategy: "legacy-install",
        home,
        env: {},
      });
      assert.deepEqual(
        withoutWb.targets.map((t) => t.locationIds[0]),
        ["shared", "claude"],
      );

      mkdirSync(join(home, ".workbuddy", "skills"), { recursive: true });
      const withWb = resolveTargetScope({
        defaultStrategy: "legacy-install",
        home,
        env: {},
      });
      assert.deepEqual(
        withWb.targets.map((t) => t.locationIds[0]),
        ["shared", "claude", "workbuddy"],
      );
    });
  });

  it("rejects mutually exclusive scope arguments, unknown targets, and unknown agents with 400 bad_request", () => {
    const errorCases = [
      { name: "agents + target", opts: { agents: ["codex"], target: "claude" } },
      { name: "agents + projectDir", opts: { agents: ["codex"], projectDir: "./app" } },
      { name: "target + projectDir", opts: { target: "claude", projectDir: "./app" } },
      { name: "agents + target + projectDir", opts: { agents: ["codex"], target: "claude", projectDir: "./app" } },
      { name: "unknown target", opts: { target: "nonexistent-host" } },
      { name: "unknown agent", opts: { agents: ["nonexistent-agent"] } },
    ];

    withTempHome((home) => {
      for (const { name, opts } of errorCases) {
        assert.throws(
          () => resolveTargetScope({ ...opts, home, env: {} }),
          (err) => err?.status === 400 && err?.code === "bad_request",
          `expected 400 bad_request for ${name}`,
        );
      }
    });
  });

  it("formats legacy target headings consistently via formatLegacyTargetLabel", () => {
    withTempHome((home) => {
      const installAll = resolveTargetScope({ target: "all", mode: "install", home, env: {} });
      assert.deepEqual(
        installAll.targets.map((loc) => formatLegacyTargetLabel(loc)),
        ["agents", "claude", "workbuddy", "gemini"],
      );

      const agy = resolveTargetScope({ target: "antigravity", home, env: {} }).targets[0];
      assert.equal(formatLegacyTargetLabel(agy, "antigravity"), "antigravity");
      assert.equal(formatLegacyTargetLabel(agy), "gemini");

      const custom = resolveTargetScope({ target: "./custom", home, cwd: home, env: {} }).targets[0];
      assert.equal(formatLegacyTargetLabel(custom, "./custom"), custom.path);
    });
  });
});
