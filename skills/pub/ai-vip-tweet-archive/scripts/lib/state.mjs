// state.mjs — state.json（库根）：每人 archived_ids 集合去重 + _runs 期终记录；格式锁死于 api-mock.md §二
// 幂等：内容不变不写（mtime 稳）；_runs 同日 upsert 不重复 append
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { canonicalJSON, writeIfChanged } from "./util.mjs";

export function loadState(libRoot) {
  const f = join(libRoot, "state.json");
  if (!existsSync(f)) return { __empty: true };
  return JSON.parse(readFileSync(f, "utf8"));
}

export function personSection(state, handle) {
  const s = state[handle];
  return s ? { archived_ids: new Set(s.archived_ids || []), last_seen_id: s.last_seen_id || null, updated_at: s.updated_at || null } : null;
}

export function runDates(state) {
  return new Set((state._runs || []).map((r) => r.date));
}

// 返回是否写入
export function saveState(libRoot, state, handlesOrder) {
  const out = {};
  for (const h of handlesOrder) {
    const s = state[h];
    if (!s) continue;
    out[h] = {
      archived_ids: [...new Set(s.archived_ids || [])],
      last_seen_id: s.last_seen_id || null,
      updated_at: s.updated_at,
    };
  }
  out._runs = state._runs || [];
  return writeIfChanged(join(libRoot, "state.json"), canonicalJSON(out));
}

// 期终摘要 upsert（同日覆盖）
export function upsertRun(state, run) {
  if (!state._runs) state._runs = [];
  const i = state._runs.findIndex((r) => r.date === run.date);
  if (i >= 0) state._runs[i] = run;
  else state._runs.push(run);
}

export function addArchived(state, handle, ids, updatedAt) {
  if (!state[handle]) state[handle] = { archived_ids: [], last_seen_id: null, updated_at: null };
  const s = state[handle];
  for (const id of ids) if (!s.archived_ids.includes(id)) s.archived_ids.push(id);
  s.last_seen_id = maxId(s.archived_ids);
  s.updated_at = updatedAt;
  return s;
}
function maxId(ids) {
  let m = null;
  for (const id of ids) { if (m === null || BigInt(id) > BigInt(m)) m = id; }
  return m;
}
