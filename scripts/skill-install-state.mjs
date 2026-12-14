function primary(st) {
  if (st.kind === "foreign") return "foreign";
  if (st.sourceMismatch) return "source-mismatch";
  if (st.busy.length || st.error) return "unavailable";
  if (st.retired) return st.localChanged ? "local-changed" : "retired";
  if (st.publication.error) return "unavailable";
  if (st.kind === "absent") return st.previousInstall ? "install-missing" : "absent";
  if (st.localChanged) {
    if (!st.sourceChanged) return "local-changed";
    return st.aligned ? "receipt-pending" : "both-changed";
  }
  if (st.sourceChanged) return "source-changed";
  return st.versionChanged ? "version-changed" : "synced";
}

export function deriveView(st) {
  const state = primary(st);
  const baseActions = {
    absent: ["install"], "install-missing": ["restore"], synced: ["uninstall"], "source-changed": ["update", "uninstall"],
    "receipt-pending": ["refresh"], "version-changed": ["refresh", "uninstall"], retired: ["uninstall"],
  }[state] ?? [];
  const allowedActions = st.preservedUserFiles?.length ? baseActions.filter(a => a !== "uninstall") : [...baseActions];
  if (["local-changed", "both-changed"].includes(state) && !st.modified.length && !st.unknown.length &&
      st.missingFiles.every(path => st.publication.files?.some(f => f.path === path)))
    allowedActions.push("repair");
  return { state, allowedActions };
}
