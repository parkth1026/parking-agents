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

/** @param {import("./types").InstallationResponse} response */
export function summarizeInstallation(response) {
  const { targets, summary, dryRun } = response;
  const profile = "builtinSkills" in response ? response : null;
  const presets = (dryRun ? profile?.presetsToImport : profile?.presetsImported) ?? [];
  const builtins = profile?.skippedBuiltins ?? [];
  const blockers = profile?.doctor?.skills.filter(skill => skill.blocked && skill.frontmatter.errors.length) ?? [];
  const counts = { created: 0, repaired: 0, removed: 0, kept: 0 };
  const directories = new Set();
  let failed = !response.ok || Boolean(profile?.blocked);
  let skipped = 0;
  for (const row of targets) {
    counts.created += row.created.length;
    counts.repaired += row.repaired.length;
    counts.removed += row.removed.length;
    counts.kept += row.kept.length;
    if (row.created.length || row.repaired.length || row.removed.length) directories.add(row.key);
    skipped += row.skipped.length;
    if (!row.ok || row.error || row.skipped.some(item => item.kind === "source")) failed = true;
  }
  const completed = summary?.completed ?? 0;
  const changed = completed > 0 || presets.length > 0;
  /** @type {"failed" | "partial" | "skipped" | "completed" | "unchanged"} */
  const status = failed ? "failed"
    : skipped || builtins.length ? (changed ? "partial" : "skipped")
    : changed ? "completed" : "unchanged";
  return {
    ...counts, completed, heldBack: summary?.heldBack ?? 0, directories: directories.size,
    failed, status, skipped, builtins, presets, blockers, targets, dryRun,
    sourceCount: profile?.externalSources?.length ?? 0,
    historyWarning: response.historyWarning ?? null,
    canSubmit: Boolean(response.preview && dryRun && !failed && (profile || completed > 0)),
  };
}
