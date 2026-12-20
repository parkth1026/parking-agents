import assert from "node:assert/strict";
import { test } from "node:test";
import { selectionVisibility, presetProgress, summarizeInstallation } from "../src/catalog.mjs";

test("#289 selections follow visible unique skill IDs across search and collapse", () => {
  const selected = new Set(["A", "B"]);
  for (const [rows, hidden] of [
    [["A", "B", "B"], []],
    [["B", "C"], ["A"]],
    [["C", "D"], ["A", "B"]],
  ]) {
    const view = selectionVisibility(selected, rows);
    assert.deepEqual(view.hidden, hidden);
    assert.deepEqual(view.visible, [...selected].filter(id => !hidden.includes(id)));
  }
  const kept = selectionVisibility(selected, ["B", "C"]).visible;
  assert.deepEqual(selectionVisibility(new Set(kept), ["A", "B"]).visible, ["B"]);
});

test("#289 preset progress counts distinct skills and physical targets independently", () => {
  const check = (targets, a, b, expected) => {
    const model = { targets: Array.from({length: targets}), statusByName: { A: { ok: a }, B: { ok: b } } };
    assert.equal(presetProgress(["A", "B", "A"], model), expected);
    assert.equal(presetProgress([], model), "空预设");
  };
  check(0, 0, 0, "未选择目标");
  check(2, 0, 0, "未部署 · 技能装齐 0/2 · 部署目标完成 0/4");
  check(2, 1, 1, "部分部署 · 技能装齐 0/2 · 部署目标完成 2/4");
  check(2, 2, 1, "部分部署 · 技能装齐 1/2 · 部署目标完成 3/4");
  check(2, 2, 2, "已装齐 · 技能装齐 2/2 · 部署目标完成 4/4");
  check(1, 1, 1, "已装齐 · 技能装齐 2/2 · 部署目标完成 2/2");
});

test("#267 counts changes per directory and skips each protected copy once", () => {
  const row = { key: "shared", ok: true, created: [], repaired: [], kept: ["gh"], removed: [], skipped: [] };
  const result = { ok: true, dryRun: true, preview: "token", targets: [row], summary: { completed: 0, heldBack: 0 } };
  const kept = summarizeInstallation(result);
  assert.equal(kept.kept, 1);
  assert.equal(kept.status, "unchanged");
  assert.equal(kept.canSubmit, false);
  const protectedRow = { ...row, heldBack: ["a"], skippedConflict: ["b"],
    skipped: [{ name: "a", kind: "held" }, { name: "b", kind: "conflict" }] };
  const skipped = summarizeInstallation({ ...result, targets: [protectedRow], summary: { completed: 0, heldBack: 1 } });
  assert.equal(skipped.status, "skipped");
  assert.equal(skipped.skipped, 2);
  assert.equal(skipped.heldBack, 1);
  assert.equal(skipped.canSubmit, false);
  const mixed = summarizeInstallation({ ...result, summary: { completed: 3, heldBack: 1 },
    targets: [protectedRow, { ...row, key: "own", created: ["a"], repaired: ["b"], removed: ["c"] }] });
  assert.equal(mixed.status, "partial");
  assert.equal(mixed.canSubmit, true);
  assert.deepEqual([mixed.created, mixed.repaired, mixed.removed, mixed.directories], [1, 1, 1, 1]);
  assert.equal(summarizeInstallation({ ...result, builtinSkills: [], presetsToImport: [{ title: "team" }] }).canSubmit, true);
  const registration = summarizeInstallation({ ...result, builtinSkills: [], externalSources: [{ id: "demo" }] });
  assert.equal(registration.canSubmit, true);
  assert.equal(registration.sourceCount, 1);
  assert.equal(registration.completed, 0);
  for (const failure of [{ ok: false }, { targets: [{ ...row, ok: false }] },
    { targets: [{ ...row, skipped: [{ name: "a", kind: "source" }] }] }]) {
    const preview = summarizeInstallation({ ...result, ...failure, builtinSkills: [] });
    assert.equal(preview.status, "failed");
    assert.equal(preview.canSubmit, false);
  }
});

test("#267 reports only imported presets after confirmation and keeps builtin skips separate", () => {
  const result = {
    ok: true, dryRun: false, summary: { completed: 0, heldBack: 0 }, targets: [],
    builtinSkills: [], skippedBuiltins: [{ name: "retired", reason: "unavailable" }],
    presetsToImport: [{ title: "old" }], presetsImported: [{ title: "new" }],
  };
  const summary = summarizeInstallation(result);
  assert.equal(summary.status, "partial");
  assert.deepEqual(summary.presets, result.presetsImported);
  assert.deepEqual(summary.builtins, result.skippedBuiltins);
  assert.equal(summary.skipped, 0);
  assert.equal(summary.canSubmit, false);
  assert.equal(summarizeInstallation({ ...result, skippedBuiltins: [] }).status, "completed");
  assert.equal(summarizeInstallation({ ...result, ok: false }).status, "failed");
});
