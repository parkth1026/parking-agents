/**
 * Abstract mutation policy mirroring scripts/skill-links.mjs install/uninstall.
 * Entry kinds: absent | managed | modified | repo_link | foreign_link | real_dir | host_meta
 *
 * Names: A, B, C (skills that can be selected). Foreign name F never in selection.
 */

export const KINDS = ["absent", "managed", "modified", "repo_link", "foreign_link", "real_dir", "host_meta"];
export const NAMES = ["A", "B", "C", "F", "_bm_x.json"];

export function emptyState() {
  const s = {};
  for (const n of NAMES) s[n] = "absent";
  return s;
}

function clone(state) {
  return { ...state };
}

export function installSet(state, selected) {
  const next = installSurgical(state, selected);
  for (const name of ["A", "B", "C"]) {
    if (!selected.includes(name) && next[name] === "managed") next[name] = "absent";
  }
  return next;
}

export function installSurgical(state, selected) {
  const next = clone(state);
  for (const name of selected) {
    if (next[name] === "absent") next[name] = "managed";
  }
  return next;
}

export function uninstall(state) {
  return installSet(state, []);
}

/** Broken uninstall that also deletes real_dir and foreign_link — used only in fault injection. */
export function uninstallBroken(state) {
  const next = clone(state);
  for (const name of NAMES) {
    if (next[name] === "managed" || next[name] === "real_dir" || next[name] === "foreign_link") {
      next[name] = "absent";
    }
  }
  return next;
}

export function violatesSafety(before, after, op) {
  for (const name of NAMES) {
    if (before[name] === after[name]) continue;
    if (name === "F" || name === "_bm_x.json" || !["absent", "managed"].includes(before[name]))
      return { ok: false, why: name + " protected entry changed", op };
    if (before[name] === "absent" && (op.type === "uninstall" || !op.selected.includes(name)))
      return { ok: false, why: name + " unexpected install", op };
    if (before[name] === "managed" && (op.type === "install_surgical" || op.selected.includes(name)))
      return { ok: false, why: name + " unexpected removal", op };
  }
  return { ok: true };
}

export function apply(state, op, { brokenUninstall = false } = {}) {
  if (op.type === "install_set") return installSet(state, op.selected);
  if (op.type === "install_surgical") return installSurgical(state, op.selected);
  if (op.type === "uninstall") return brokenUninstall ? uninstallBroken(state) : uninstall(state);
  throw new Error(`unknown op ${op.type}`);
}
