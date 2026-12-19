/**
 * @param {Set<string>} selected
 * @param {string[]} rows
 */
export function selectionVisibility(selected, rows) {
  const scope = new Set(rows);
  /** @type {string[]} */
  const visible = [];
  /** @type {string[]} */
  const hidden = [];
  for (const name of selected) (scope.has(name) ? visible : hidden).push(name);
  return { visible, hidden };
}

/**
 * @param {string[]} skills
 * @param {Pick<import("./model").WorkspaceModel, "targets" | "statusByName">} model
 */
export function presetProgress(skills, model) {
  const names = [...new Set(skills)];
  if (!names.length) return "空预设";
  const count = model.targets.length;
  if (!count) return "未选择目标";
  const copies = names.map(name => model.statusByName[name]?.ok ?? 0);
  const complete = copies.filter(n => n === count).length;
  const installed = copies.reduce((sum, n) => sum + n, 0);
  const state = !installed ? "未部署" : complete === names.length ? "已装齐" : "部分部署";
  return `${state} · 技能装齐 ${complete}/${names.length} · 部署目标完成 ${installed}/${names.length * count}`;
}
