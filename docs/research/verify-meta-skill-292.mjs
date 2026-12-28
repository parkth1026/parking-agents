import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const revision = "b5025b2c4c66798a2f01db781d88f595a8b543f0";
const root = new URL("../../", import.meta.url);
const file = "2026-12-19-meta-skill-292.json";
const record = JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8"));
const inputs = new Map();
for (const [path, hash] of Object.entries(record.hashes_sha256_utf8_lf)) {
  const text = execFileSync("git", ["show", `${revision}:${path}`], {
    cwd: root, encoding: "utf8",
  }).replaceAll("\r\n", "\n");
  assert.equal(createHash("sha256").update(text).digest("hex"), hash, path);
  inputs.set(path, text);
}
const { evals } = JSON.parse(inputs.get(".agents/skills/meta-skill/output-evals.json"));
assert.equal(inputs.size, 6);
assert.equal(evals.length, 4);
assert.equal(record.results.length, 2 * evals.length);
assert.deepEqual(record.results[0].runtime, { source: "admitted", model: "gpt-6.3-astra", effort: "medium" });
for (const key of ["task", "dispatch", "id"]) {
  assert.ok(record.results.every(r => r[key]), key);
  assert.equal(new Set(record.results.map(r => r[key])).size, record.results.length, key);
}

const rows = [];
for (const [index, item] of evals.entries()) {
  const pair = {};
  const criteria = item.assertions.map(a => a.ac);
  for (const [group, arm] of [["A", "without_skill"], ["B", "with_skill"]]) {
    const id = group + (index + 1);
    const sample = record.results.find(r => r.id === id);
    assert.equal(sample?.arm, arm, id);
    assert.equal(sample.scenario, item.name, id);
    assert.equal(sample.state, "succeeded", id);
    assert.deepEqual(sample.runtime, record.results[0].runtime, id);
    assert.equal([...sample.answer.trim()].length, sample.characters, id);
    assert.ok(sample.characters > 0, id);
    assert.equal(new Set(sample.covered).size, sample.covered.length, id);
    for (const ac of sample.covered) assert.ok(criteria.includes(ac), `${id} ${ac}`);
    if (group === "A") assert.deepEqual(sample.reads, [], id);
    else assert.ok(sample.reads.includes(".agents/skills/meta-skill/SKILL.md"), id);
    for (const path of sample.reads) assert.ok(inputs.has(path), path);
    pair[group] = sample.covered;
  }
  for (const ac of criteria) {
    rows.push({ key: `${item.name}/${ac}`, A: pair.A.includes(ac), B: pair.B.includes(ac) });
  }
}

const original = execFileSync("git", ["show", `${revision}:docs/research/${file}`], { cwd: root, encoding: "utf8" });
assert.deepEqual(record, JSON.parse(original), "The archived answers or grading records changed");
const noTags = rows.filter(r => !r.key.endsWith("/AC-7"));
const noTagsOrNumbers = noTags.filter(r => !["eval-training/AC-5", "eval-coldchain/AC-4"].includes(r.key));
for (const [scope, selected] of Object.entries({ original: rows, noTags, noTagsOrNumbers })) {
  console.log(JSON.stringify({
    scope, total: selected.length,
    A: selected.filter(r => r.A).length, B: selected.filter(r => r.B).length,
    differences: selected.filter(r => r.A !== r.B),
  }));
}
