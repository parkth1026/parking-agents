/**
 * Exhaustive exploration of abstract install/uninstall ops.
 */
import {
  NAMES,
  emptyState,
  apply,
  violatesSafety,
} from "./policy.mjs";

function allOps() {
  const subsets = [ [], ["A"], ["B"], ["A", "B"], ["A", "B", "C"], ["C"]];
  const ops = [];
  for (const selected of subsets) {
    ops.push({ type: "install_set", selected });
    ops.push({ type: "install_surgical", selected });
  }
  ops.push({ type: "uninstall", selected: [] });
  return ops;
}

function enumerateSeeds() {
  // Bound: assign kinds to A,B,C,F; host_meta fixed as host_meta or absent
  const skillNames = ["A", "B", "C", "F"];
  const skillKinds = ["absent", "managed", "modified", "repo_link", "foreign_link", "real_dir"];
  const seeds = [];
  const assign = (i, state) => {
    if (i === skillNames.length) {
      for (const hm of ["absent", "host_meta"]) {
        seeds.push({ ...state, "_bm_x.json": hm });
      }
      return;
    }
    for (const k of skillKinds) {
      state[skillNames[i]] = k;
      assign(i + 1, state);
    }
  };
  assign(0, emptyState());
  return seeds;
}

export function explore({ brokenUninstall = false, maxDepth = 3 } = {}) {
  const ops = allOps();
  const seeds = enumerateSeeds();
  let checked = 0;
  for (const seed of seeds) {
    const queue = [{ state: seed, depth: 0, path: [] }];
    const seen = new Set();
    while (queue.length) {
      const { state, depth, path } = queue.shift();
      const key = NAMES.map((n) => state[n]).join("|") + `@${depth}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (depth >= maxDepth) continue;
      for (const op of ops) {
        const after = apply(state, op, { brokenUninstall });
        checked += 1;
        const verdict = violatesSafety(state, after, op);
        if (!verdict.ok) {
          return {
            ok: false,
            checked,
            counterexample: [...path, { op, before: state, after }],
            why: verdict.why,
          };
        }
        queue.push({
          state: after,
          depth: depth + 1,
          path: [...path, { op, before: state, after }],
        });
      }
    }
  }
  return { ok: true, checked, seeds: seeds.length };
}

export function formatCounterexample(cx) {
  if (!cx?.length) return "(none)";
  return cx
    .map((step, i) => {
      const sel = step.op.selected?.length ? ` selected=[${step.op.selected}]` : "";
      const changes = NAMES.filter((n) => step.before[n] !== step.after[n])
        .map((n) => `${n}:${step.before[n]}→${step.after[n]}`)
        .join(", ");
      return `${i + 1}. ${step.op.type}${sel} :: ${changes || "(no change)"}`;
    })
    .join("\n");
}
