import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const { module: { selectionVisibility, presetProgress } } = await runnerImport(
  fileURLToPath(new URL("../src/model.ts", import.meta.url)),
  { configFile: false },
);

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
