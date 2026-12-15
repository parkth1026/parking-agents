import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

test("#287 Web API and CLI agree on empty, current, missing and recovered sources", async t => {
  const home = mkdtempSync(join(tmpdir(), "update-api-"));
  const env = { PARKING_AGENTS_HOME: home, HOME: home, USERPROFILE: home };
  const old = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [k, v] of Object.entries(old)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    rmSync(home, { recursive: true, force: true });
  });
  const { startServer } = await import("../server/server.mjs");
  const { addExternalSource } = await import("../../../scripts/skill-external-sources.mjs");
  const srv = await startServer({ port: 0, open: false, trackRuntime: false });
  const cli = fileURLToPath(new URL("../../../scripts/pskills.mjs", import.meta.url));
  async function check(status, counts) {
    const res = await fetch(new URL("/api/sources/update", srv.url), {
      method: "POST", headers: { "Content-Type": "application/json", "X-Session-Token": srv.token },
      body: JSON.stringify({ dryRun: true }),
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    const child = spawnSync(process.execPath, [cli, "update", "--json", "--dry-run"], { encoding: "utf8" });
    assert.equal(child.status, status === "partial_failure" ? 1 : 0, child.stderr);
    const output = JSON.parse(child.stdout);
    assert.equal(data.summary.status, status);
    assert.deepEqual(data.summary.counts, counts);
    assert.deepEqual(data.summary, output.summary);
    assert.deepEqual(data.sources, output.sources);
    assert.equal(data.preview, output.preview);
  }
  try {
    await check("empty", {});
    const source = join(home, "sample");
    mkdirSync(source);
    writeFileSync(join(source, "SKILL.md"), "---\nname: sample\ndescription: demo\n---\nv1");
    addExternalSource({ source, home, agents: ["codex"] });
    const registry = join(home, ".parking-agents", "sources.json");
    const previous = readFileSync(registry, "utf8");
    await check("complete", { up_to_date: 1 });
    renameSync(source, source + "-old");
    await check("partial_failure", { source_missing: 1 });
    renameSync(source + "-old", source);
    await check("complete", { up_to_date: 1 });
    assert.equal(readFileSync(registry, "utf8"), previous);
  } finally {
    await new Promise(resolve => srv.server.close(resolve));
  }
});
