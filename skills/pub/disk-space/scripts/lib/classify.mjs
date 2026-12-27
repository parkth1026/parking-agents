// classify.mjs — 把路径贴上分级：直接命中优先，否则从最近的命中规则的祖先继承
import { ancestorsOf, basename, expandEnv, isUnder, normCase, parentOf, readdirSafe } from "./paths.mjs";
import { TIERS } from "./rules.mjs";

const all = (v) => (Array.isArray(v) ? v : [v]);

function testValue(expected, actual) {
  return expected instanceof RegExp ? expected.test(actual) : normCase(String(expected)) === normCase(actual);
}

/** 每次分类新建一份：缓存父目录条目与祖先的直接命中结果 */
export function newContext() {
  return { siblings: new Map(), direct: new Map() };
}

/** 单个匹配对象能否命中 path；sibling 要列父目录，放在最后查 */
function matchOne(m, path, ctx) {
  const name = basename(path);
  if (m.name !== undefined && !all(m.name).some((v) => testValue(v, name))) return false;
  const parent = parentOf(path);
  if (m.parent !== undefined && (!parent || !all(m.parent).some((v) => testValue(v, basename(parent))))) return false;
  if (m.ancestor !== undefined) {
    const names = ancestorsOf(path).map(basename);
    if (!names.some((n) => all(m.ancestor).some((v) => testValue(v, n)))) return false;
  }
  if (m.under !== undefined) {
    const ok = all(m.under).some((u) => {
      const e = expandEnv(u);
      return e !== null && isUnder(path, e);
    });
    if (!ok) return false;
  }
  if (m.sibling !== undefined) {
    if (!parent) return false;
    let entries = ctx.siblings.get(parent);
    if (!entries) {
      try {
        entries = readdirSafe(parent);
      } catch {
        entries = [];
      }
      ctx.siblings.set(parent, entries);
    }
    if (!entries.some((e) => all(m.sibling).some((v) => testValue(v, e)))) return false;
  }
  return true;
}

function ruleMatches(rule, path, ctx) {
  if (!rule.match) return false;
  return all(rule.match).some((m) => matchOne(m, path, ctx));
}

/** 直接命中 path 的规则；多条命中时取更保守的分级（keep > tool > ask > safe），同级先声明者先 */
function directRule(path, rules, ctx) {
  let best = null;
  for (const rule of rules) {
    if (!ruleMatches(rule, path, ctx)) continue;
    if (!best || TIERS[rule.tier].order < TIERS[best.tier].order) best = rule;
  }
  return best;
}

/** 返回 { rule, tier, inherited } 或 null（没有任何线索） */
export function classifyPath(path, rules, ctx) {
  const direct = directRule(path, rules, ctx);
  if (direct) return { rule: direct, tier: direct.tier, inherited: false };
  for (const anc of ancestorsOf(path)) {
    let hit = ctx.direct.has(anc) ? ctx.direct.get(anc) : undefined;
    if (hit === undefined) {
      hit = directRule(anc, rules, ctx) ?? null;
      ctx.direct.set(anc, hit);
    }
    if (hit) return { rule: hit, tier: hit.tier, inherited: true };
  }
  return null;
}

export function classifyRows(rows, rules, ctx) {
  return rows.map((row) => ({ ...row, ...(classifyPath(row.path, rules, ctx) ?? { rule: null, tier: null, inherited: false }) }));
}

/** 同一规则的全部直接命中实例合计；嵌在已计实例里的（父实例已含它）不重复计 */
export function groupInstances(tagged) {
  const groups = new Map();
  const direct = tagged.filter((r) => r.rule && !r.inherited).sort((a, b) => a.path.length - b.path.length);
  for (const r of direct) {
    let g = groups.get(r.rule.id);
    if (!g) {
      g = { rule: r.rule, tier: r.tier, items: [], bytes: 0 };
      groups.set(r.rule.id, g);
    }
    if (g.items.some((it) => isUnder(r.path, it.path))) continue;
    g.items.push({ path: r.path, bytes: r.bytes });
    g.bytes += r.bytes;
  }
  return [...groups.values()].sort((a, b) => b.bytes - a.bytes);
}

/**
 * 各分级合计。行先按路径从短到长排，位于已计行之下的不再计，避免父目录与子目录重复。
 */
export function totalsByTier(rows) {
  const kept = [];
  for (const row of [...rows].sort((a, b) => a.path.length - b.path.length)) {
    if (kept.some((k) => isUnder(row.path, k.path))) continue;
    kept.push(row);
  }
  const totals = { safe: 0, tool: 0, ask: 0, keep: 0 };
  for (const row of kept) {
    if (row.tier && row.tier !== "keep") totals[row.tier] += row.bytes;
  }
  return { totals, rows: kept };
}
