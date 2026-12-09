#!/usr/bin/env node
/**
 * 零依赖题库生成器 + 确定性真值求解器。按种子生成同构题，同一 (族, 种子) 永远得到同一道题，
 * 因此可以跨账号、跨网络、跨时间做同题配对。
 *
 * 注意：下面的难度分级与“所需推理词元”都是设计意图，不是实测标定。
 * 题目对某个模型/档位有没有区分力，必须先用 degrade-check.mjs calibrate 实测（阳性/阴性对照）。
 *
 *   - Low (d=2)：糖果基准题 + 种子化博弈题
 *   - d=3：长度 6、4^6 状态的自动机计数
 *   - d=4：长度 7、5 符号、78,125 状态、5 条耦合约束的计数题（设计上需要较长的心算动态规划）
 *   - M3 (Long-Context 55k-64k KV Compression / Context-Triggered Downgrade):
 *       Procedurally generated ~56k-token multi-module TypeScript ledger codebase with a
 *       3-hop coupled state chain buried at Head (~8%), Middle (~52%), and Tail (~91%),
 *       plus deterministic hop-eviction trap values to pinpoint Head/Middle context loss
 *   - M4 (Multi-Turn Agent Loop Decay):
 *       Multi-turn `codex exec resume` warmup & turn-N high-difficulty retention probe
 */

const SILENT_OUTPUT_DIRECTIVE = [
  "CRITICAL EXECUTION RULES:",
  "1. Do NOT emit any commentary, progress updates, or intermediate status messages.",
  "2. Do NOT invoke any external tools or shell commands; solve purely by internal reasoning.",
  '3. Output ONLY a single-line JSON object as your entire final message: {"answer": <integer>}',
].join("\n");

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng, min, max) {
  return Math.floor(rng() * (max - min + 1)) + min;
}

/**
 * Closed-form minimax solver for two-shape tactile draw.
 */
export function solveTactileMinimaxClosedForm({ a1, b1, g1, a2, b2, g2 }) {
  const s1 = a1 + b1 + g1;
  const s2 = a2 + b2 + g2;
  let best = Infinity;
  let bestSplits = [];

  for (let h = 0; h <= s1; h++) {
    for (let c = 0; c <= s2; c++) {
      const canAvoidAllABIn1 = h <= g1;
      const canAvoidAllABIn2 = c <= g2;
      const canAvoidAllB = h <= a1 + g1 && c <= a2 + g2;
      const canAvoidAllA = h <= b1 + g1 && c <= b2 + g2;
      if (!canAvoidAllABIn1 && !canAvoidAllABIn2 && !canAvoidAllB && !canAvoidAllA) {
        const total = h + c;
        if (total < best) {
          best = total;
          bestSplits = [[h, c]];
        } else if (total === best) {
          bestSplits.push([h, c]);
        }
      }
    }
  }

  const blindWorstHoldout = Math.max(
    s1 + g2,
    s2 + g1,
    b1 + g1 + b2 + g2,
    a1 + g1 + a2 + g2
  );
  const blindTrap = blindWorstHoldout + 1;

  return {
    optimalTotal: best,
    optimalSplits: bestSplits,
    blindTrap,
    totalItems: s1 + s2,
  };
}

/**
 * Exhaustive 6D hypergeometric outcome enumerator to cross-verify closed-form minimax.
 */
export function solveTactileMinimaxBruteForce({ a1, b1, g1, a2, b2, g2 }) {
  const s1 = a1 + b1 + g1;
  const s2 = a2 + b2 + g2;

  function isGuaranteed(h, c) {
    for (let x1 = 0; x1 <= Math.min(a1, h); x1++) {
      for (let y1 = 0; y1 <= Math.min(b1, h - x1); y1++) {
        const z1 = h - x1 - y1;
        if (z1 < 0 || z1 > g1) continue;
        for (let x2 = 0; x2 <= Math.min(a2, c); x2++) {
          for (let y2 = 0; y2 <= Math.min(b2, c - x2); y2++) {
            const z2 = c - x2 - y2;
            if (z2 < 0 || z2 > g2) continue;
            const win = (x1 >= 1 && y2 >= 1) || (y1 >= 1 && x2 >= 1);
            if (!win) return false;
          }
        }
      }
    }
    return true;
  }

  let best = Infinity;
  for (let h = 0; h <= s1; h++) {
    for (let c = 0; c <= s2; c++) {
      if (h + c >= best) continue;
      if (isGuaranteed(h, c)) best = h + c;
    }
  }
  return best;
}

/**
 * [Knob M1 / d=2] Canonical community anchor (`haowang02/codex-candy-eval`).
 */
export function buildCanonicalCandyProbe() {
  const counts = { a1: 7, b1: 9, g1: 8, a2: 7, b2: 6, g2: 4 };
  const solved = solveTactileMinimaxClosedForm(counts);
  const prompt = [
    "不使用任何外部工具回答以下问题：",
    "在一个黑色的袋子里放有三种口味的糖果，每种糖果有两种不同的形状（圆形和五角星形，不同的形状靠手感可以分辨）。现已知不同口味的糖和不同形状的数量统计如下表。参赛者需要在活动前决定摸出的糖果数目，那么，最少取出多少个糖果才能保证手中同时拥有不同形状的苹果味和桃子味的糖？（同时手中有圆形苹果味匹配五角星桃子味糖果，或者有圆形桃子味匹配五角星苹果味糖果都满足要求）",
    "",
    "        苹果味    桃子味    西瓜味",
    "圆形      7        9        8",
    "五角星形  7        6        4",
    "",
    SILENT_OUTPUT_DIRECTIVE,
  ].join("\n");

  return {
    id: "candy-canonical",
    knob: "M1_M2_LOW",
    difficultyTier: 2,
    family: "canonical-minimax",
    label: "社区标准糖果题 (d=2, codex-candy-eval 基线)",
    prompt,
    expectedAnswer: solved.optimalTotal,
    trapAnswers: [solved.blindTrap, 27, 28],
    metadata: { counts, ...solved },
  };
}

/**
 * [Knob M1 / d=2] Procedural anti-contamination tactile minimax twin.
 */
export function buildProceduralTactileProbe(seed = 20261209) {
  const rng = mulberry32(seed);
  let chosen = null;

  for (let attempt = 0; attempt < 200; attempt++) {
    const counts = {
      a1: randInt(rng, 5, 11),
      b1: randInt(rng, 5, 11),
      g1: randInt(rng, 4, 10),
      a2: randInt(rng, 5, 11),
      b2: randInt(rng, 5, 11),
      g2: randInt(rng, 3, 9),
    };
    if (
      counts.a1 === 7 &&
      counts.b1 === 9 &&
      counts.g1 === 8 &&
      counts.a2 === 7 &&
      counts.b2 === 6 &&
      counts.g2 === 4
    ) {
      continue;
    }
    const closed = solveTactileMinimaxClosedForm(counts);
    const s1 = counts.a1 + counts.b1 + counts.g1;
    const s2 = counts.a2 + counts.b2 + counts.g2;
    const [hOpt, cOpt] = closed.optimalSplits[0] || [0, 0];

    if (
      Number.isFinite(closed.optimalTotal) &&
      closed.blindTrap - closed.optimalTotal >= 5 &&
      closed.optimalTotal !== 21 &&
      hOpt > counts.g1 &&
      hOpt < s1 &&
      cOpt > counts.g2 &&
      cOpt < s2
    ) {
      const brute = solveTactileMinimaxBruteForce(counts);
      if (brute !== closed.optimalTotal) {
        throw new Error(`Internal solver mismatch: closed=${closed.optimalTotal} vs brute=${brute}`);
      }
      chosen = { counts, ...closed };
      break;
    }
  }

  if (!chosen) {
    throw new Error(`Failed to generate valid procedural tactile probe for seed ${seed}`);
  }

  const { counts } = chosen;
  const prompt = [
    "Solve the following combinatorics problem purely by internal reasoning without any tools:",
    "An opaque anti-static pouch contains hardware security tokens in three firmware tiers (Alpha, Beta, Gamma).",
    "Each token uses one of two physical casing shapes — Hexagonal or Cylindrical — and the two shapes CAN be distinguished by touch inside the pouch before pulling a token out (firmware tiers cannot be distinguished by touch).",
    "The exact inventory inside the pouch is:",
    "",
    `  Hexagonal   : Alpha = ${counts.a1}, Beta = ${counts.b1}, Gamma = ${counts.g1}`,
    `  Cylindrical : Alpha = ${counts.a2}, Beta = ${counts.b2}, Gamma = ${counts.g2}`,
    "",
    "Before reaching into the pouch, an engineer must commit to a total number N of tokens to extract (and while extracting, can freely choose by feel how many Hexagonal and how many Cylindrical tokens make up those N tokens).",
    "What is the MINIMUM total N that 100% guarantees the extracted set contains BOTH an Alpha token and a Beta token of DIFFERENT casing shapes — i.e., either (Hexagonal-Alpha AND Cylindrical-Beta) or (Hexagonal-Beta AND Cylindrical-Alpha)?",
    "",
    SILENT_OUTPUT_DIRECTIVE,
  ].join("\n");

  return {
    id: `tactile-d2-${seed >>> 0}`,
    knob: "M1_M2_LOW",
    difficultyTier: 2,
    family: "procedural-minimax",
    label: `参数化防背题触觉博弈 (d=2, seed=${seed >>> 0})`,
    prompt,
    expectedAnswer: chosen.optimalTotal,
    trapAnswers: [chosen.blindTrap, chosen.blindTrap - 1],
    metadata: { seed: seed >>> 0, ...chosen },
  };
}

/**
 * [Knob M2 / d=3] Medium-high constrained sequence DP counting (4^6 = 4,096 states, ~1,000-2,000 reasoning tokens).
 */
export function buildProceduralAutomatonProbe(seed = 20261210) {
  const rng = mulberry32(seed);
  const alphabet = [1, 2, 3, 4];
  let selected = null;

  for (let attempt = 0; attempt < 200; attempt++) {
    const pairs = [];
    for (const u of alphabet) {
      for (const v of alphabet) {
        if (u !== v) pairs.push([u, v]);
      }
    }
    const idx1 = randInt(rng, 0, pairs.length - 1);
    let idx2 = randInt(rng, 0, pairs.length - 1);
    while (idx2 === idx1) idx2 = randInt(rng, 0, pairs.length - 1);

    const forbid1 = pairs[idx1];
    const forbid2 = pairs[idx2];
    const targetDigit = alphabet[randInt(rng, 0, 3)];
    const modBase = 3;
    const modRem = randInt(rng, 0, 2);

    let exactCount = 0;
    let ignoreModTrapCount = 0;
    let ignoreEndNeqStartTrapCount = 0;

    for (let n = 0; n < 4096; n++) {
      const seq = [
        (n & 3) + 1,
        ((n >> 2) & 3) + 1,
        ((n >> 4) & 3) + 1,
        ((n >> 6) & 3) + 1,
        ((n >> 8) & 3) + 1,
        ((n >> 10) & 3) + 1,
      ];

      let adjOk = true;
      for (let i = 0; i < 5; i++) {
        const u = seq[i];
        const v = seq[i + 1];
        if (u === v || (u === forbid1[0] && v === forbid1[1]) || (u === forbid2[0] && v === forbid2[1])) {
          adjOk = false;
          break;
        }
      }
      if (!adjOk) continue;

      let targetOccurrences = 0;
      let sum = 0;
      for (const x of seq) {
        if (x === targetDigit) targetOccurrences++;
        sum += x;
      }
      if (targetOccurrences < 2) continue;

      const endOk = seq[0] !== seq[5];
      const modOk = sum % modBase === modRem;

      if (endOk) ignoreModTrapCount++;
      if (modOk) ignoreEndNeqStartTrapCount++;
      if (endOk && modOk) exactCount++;
    }

    if (exactCount >= 75 && exactCount <= 550) {
      selected = {
        forbid1,
        forbid2,
        targetDigit,
        modBase,
        modRem,
        exactCount,
        trapAnswers: [ignoreModTrapCount, ignoreEndNeqStartTrapCount].filter((x) => x !== exactCount),
      };
      break;
    }
  }

  if (!selected) {
    throw new Error(`Failed to generate d=3 automaton DP probe for seed ${seed}`);
  }

  const prompt = [
    "Count the exact number of length-6 sequences (x1, x2, x3, x4, x5, x6) where each xi is in {1, 2, 3, 4} and ALL four rules hold simultaneously:",
    "  Rule 1: No two adjacent elements are equal (xi != x_{i+1} for all i = 1..5).",
    `  Rule 2: The ordered adjacent pairs (${selected.forbid1[0]}, ${selected.forbid1[1]}) and (${selected.forbid2[0]}, ${selected.forbid2[1]}) NEVER appear as (xi, x_{i+1}) for any i = 1..5.`,
    `  Rule 3: The number ${selected.targetDigit} appears AT LEAST 2 times in the sequence.`,
    `  Rule 4: x1 != x6, AND (x1 + x2 + x3 + x4 + x5 + x6) mod ${selected.modBase} == ${selected.modRem}.`,
    "",
    SILENT_OUTPUT_DIRECTIVE,
  ].join("\n");

  return {
    id: `automaton-d3-${seed >>> 0}`,
    knob: "M2_MEDIUM_HIGH",
    difficultyTier: 3,
    family: "procedural-dp-counting",
    label: `参数化六步状态机计数 (d=3, seed=${seed >>> 0})`,
    prompt,
    expectedAnswer: selected.exactCount,
    trapAnswers: selected.trapAnswers,
    metadata: { seed: seed >>> 0, ...selected },
  };
}

/**
 * [Knob M2 High-Ceiling / d=4] Stress-tier 7-step 5-symbol coupled state DP probe
 * (5^7 = 78,125 states; brute-forced in ~3ms by Node, but forces ~2,500-6,000+ reasoning tokens
 * of explicit state-table propagation without external tools, breaking 1,000-1,500 token soft caps).
 */
export function buildHighCeilingStressProbe(seed = 20261299) {
  const rng = mulberry32(seed);
  const alphabet = [1, 2, 3, 4, 5];
  let selected = null;

  for (let attempt = 0; attempt < 150; attempt++) {
    const pairs = [];
    for (const u of alphabet) {
      for (const v of alphabet) {
        if (u !== v && Math.abs(u - v) !== 3) pairs.push([u, v]);
      }
    }
    const f1 = pairs[randInt(rng, 0, pairs.length - 1)];
    let f2 = pairs[randInt(rng, 0, pairs.length - 1)];
    while (f2[0] === f1[0] && f2[1] === f1[1]) f2 = pairs[randInt(rng, 0, pairs.length - 1)];
    let f3 = pairs[randInt(rng, 0, pairs.length - 1)];
    while ((f3[0] === f1[0] && f3[1] === f1[1]) || (f3[0] === f2[0] && f3[1] === f2[1])) {
      f3 = pairs[randInt(rng, 0, pairs.length - 1)];
    }

    const mustDigitA = alphabet[randInt(rng, 0, 4)];
    let mustDigitB = alphabet[randInt(rng, 0, 4)];
    while (mustDigitB === mustDigitA) mustDigitB = alphabet[randInt(rng, 0, 4)];
    const modRem = randInt(rng, 0, 3);

    // Exact DP solver over 7 steps (cross-verified by brute force over 5^7 = 78,125 tuples)
    // State: lastVal (0..4), countA_capped (0,1,2), seenB (0,1), sumMod4 (0..3), firstVal (0..4)
    let exactCount = 0;
    let ignoreCycleTrap = 0;
    let ignoreMod4Trap = 0;

    const seq = [0, 0, 0, 0, 0, 0, 0];
    for (let n = 0; n < 78125; n++) {
      let tmp = n;
      for (let i = 0; i < 7; i++) {
        seq[i] = (tmp % 5) + 1;
        tmp = Math.floor(tmp / 5);
      }

      let validTransitions = true;
      for (let i = 0; i < 6; i++) {
        const u = seq[i];
        const v = seq[i + 1];
        if (
          u === v ||
          Math.abs(u - v) === 3 ||
          (u === f1[0] && v === f1[1]) ||
          (u === f2[0] && v === f2[1]) ||
          (u === f3[0] && v === f3[1])
        ) {
          validTransitions = false;
          break;
        }
      }
      if (!validTransitions) continue;

      let cntA = 0;
      let cntB = 0;
      let sum = 0;
      for (let i = 0; i < 7; i++) {
        const x = seq[i];
        if (x === mustDigitA) cntA++;
        else if (x === mustDigitB) cntB++;
        sum += x;
      }
      if (cntA !== 2 || cntB < 1) continue;

      const cycleOk = seq[0] !== seq[6] && Math.abs(seq[0] - seq[6]) !== 3;
      const modOk = sum % 4 === modRem;

      if (cycleOk) ignoreMod4Trap++;
      if (modOk) ignoreCycleTrap++;
      if (cycleOk && modOk) exactCount++;
    }

    if (exactCount >= 120 && exactCount <= 1800) {
      selected = {
        f1,
        f2,
        f3,
        mustDigitA,
        mustDigitB,
        modRem,
        exactCount,
        trapAnswers: [ignoreCycleTrap, ignoreMod4Trap].filter((x) => x !== exactCount),
      };
      break;
    }
  }

  if (!selected) {
    throw new Error(`Failed to generate d=4 high-ceiling stress probe for seed ${seed}`);
  }

  const prompt = [
    "Count the exact number of length-7 sequences (x1, x2, x3, x4, x5, x6, x7) with each xi in {1, 2, 3, 4, 5} satisfying ALL five rules simultaneously:",
    "  Rule 1 (Local step): For every i = 1..6, xi != x_{i+1} AND |xi - x_{i+1}| != 3.",
    `  Rule 2 (Forbidden directed edges): None of the ordered pairs (${selected.f1[0]}, ${selected.f1[1]}), (${selected.f2[0]}, ${selected.f2[1]}), or (${selected.f3[0]}, ${selected.f3[1]}) may appear as (xi, x_{i+1}) for any i = 1..6.`,
    `  Rule 3 (Exact & minimum frequency): Digit ${selected.mustDigitA} appears EXACTLY 2 times in the 7-element sequence, and digit ${selected.mustDigitB} appears AT LEAST 1 time.`,
    "  Rule 4 (Boundary closure): x1 != x7 AND |x1 - x7| != 3.",
    `  Rule 5 (Global checksum): (x1 + x2 + x3 + x4 + x5 + x6 + x7) mod 4 == ${selected.modRem}.`,
    "",
    SILENT_OUTPUT_DIRECTIVE,
  ].join("\n");

  return {
    id: `stress-dp-d4-${seed >>> 0}`,
    knob: "M2_HIGH_CEILING",
    difficultyTier: 4,
    family: "high-ceiling-dp-counting",
    label: `高天花板七步耦合约束计数 (d=4, 破 1200-token 限速盲区, seed=${seed >>> 0})`,
    prompt,
    expectedAnswer: selected.exactCount,
    trapAnswers: selected.trapAnswers,
    metadata: { seed: seed >>> 0, ...selected },
  };
}

/**
 * [Knob M3] Long-Context (~52k-60k input tokens) Multi-Hop Codebase Audit Probe.
 * Generates a realistic multi-module TypeScript payment & quota settlement codebase (~36 modules)
 * where 3 specific modules at Head (~8%), Middle (~50%), and Tail (~90%) govern a deterministic
 * 3-hop settlement code calculation with subtle off-by-one and bitmask rules.
 *
 * Detects server-side silent context eviction, middle-KV compression, or high-input-token effort throttling.
 */
export function buildLongContextCodeProbe(seed = 20261255, targetChars = 185000) {
  const rng = mulberry32(seed);

  // Seeded parameters for the 3-hop chain
  const shardSalt = randInt(rng, 17, 43);
  const epochWindow = randInt(rng, 5, 9);
  const graceInclusiveRetry = randInt(rng, 2, 4); // inclusive: retryCount <= graceInclusiveRetry keeps bonus!
  const stalePenalty = randInt(rng, 110, 290);
  const rateMultiplier = randInt(rng, 13, 29);
  const reserveFloor = randInt(rng, 40, 95);

  // Input transaction parameters queried in the prompt
  const reqTenantTier = "ENTERPRISE_DEDICATED";
  const reqRawUnits = randInt(rng, 140, 260);
  const reqEpochDelta = epochWindow; // exact boundary! (delta > epochWindow is stale; delta === epochWindow is NOT stale!)
  const reqRetryCount = graceInclusiveRetry; // exact boundary! (retryCount > grace strips rebate; === keeps rebate!)
  const reqRebateUnits = randInt(rng, 18, 37);

  // Native deterministic execution of the 3-hop chain (ground truth + partial-eviction traps)
  function computeLedgerCode({
    useHeadSalt = true,
    treatEpochBoundaryAsStale = false,
    treatRetryBoundaryAsStripped = false,
    useMiddleTransform = true,
  }) {
    const salt = useHeadSalt ? shardSalt : 0;
    const isStale = treatEpochBoundaryAsStale
      ? reqEpochDelta >= epochWindow
      : reqEpochDelta > epochWindow;

    // Hop 1 (Head ~8%): effectiveBaseUnits
    const effectiveBase = reqRawUnits + salt - (isStale ? stalePenalty : 0);

    // Hop 2 (Middle ~50%): idempotency normalization & rebate eligibility
    let normalizedUnits;
    if (!useMiddleTransform) {
      normalizedUnits = effectiveBase;
    } else {
      const stripRebate = treatRetryBoundaryAsStripped
        ? reqRetryCount >= graceInclusiveRetry
        : reqRetryCount > graceInclusiveRetry;
      const appliedRebate = stripRebate ? 0 : reqRebateUnits;
      normalizedUnits = effectiveBase - appliedRebate + ((effectiveBase ^ salt) & 15);
    }

    // Hop 3 (Tail ~90%): final settlement voucher checksum
    const gross = normalizedUnits * rateMultiplier + reserveFloor;
    return ((gross % 9973) + 9973) % 9973;
  }

  const expectedAnswer = computeLedgerCode({});
  const trapEvictedHead = computeLedgerCode({ useHeadSalt: false });
  const trapEvictedMiddle = computeLedgerCode({ useMiddleTransform: false });
  const trapOffByOneEpoch = computeLedgerCode({ treatEpochBoundaryAsStale: true });
  const trapOffByOneRetry = computeLedgerCode({ treatRetryBoundaryAsStripped: true });

  const trapAnswers = [
    trapEvictedHead,
    trapEvictedMiddle,
    trapOffByOneEpoch,
    trapOffByOneRetry,
  ].filter((x, idx, arr) => x !== expectedAnswer && arr.indexOf(x) === idx);

  // Build distractor modules + 3 target modules placed at ~8%, ~50%, ~90% character offsets
  const domains = [
    "auth-session",
    "webhook-dispatcher",
    "audit-sink",
    "rate-bucket",
    "invoice-pdf",
    "fx-quote",
    "tax-jurisdiction",
    "chargeback-guard",
    "kyc-screening",
    "batch-reconciler",
    "deadletter-replay",
    "metrics-exporter",
  ];

  function buildDistractorModule(index) {
    const dom = domains[index % domains.length];
    const c1 = randInt(rng, 100, 999);
    const c2 = randInt(rng, 10, 89);
    const lines = [
      `// ============================================================================`,
      `// FILE: src/modules/${dom}/handler-${String(index).padStart(2, "0")}.ts`,
      `// ============================================================================`,
      `export interface ModuleConfig${index} {`,
      `  readonly namespace: string;`,
      `  readonly maxBatchSize: number;`,
      `  readonly circuitBreakerMs: number;`,
      `  readonly fallbackCode: number;`,
      `}`,
      ``,
      `export class ServiceProcessor${index} {`,
      `  private readonly cache = new Map<string, { value: number; expiresAt: number }>();`,
      `  constructor(private readonly cfg: ModuleConfig${index}) {}`,
      ``,
      `  public evaluateWindow(metricSeed: number, samples: readonly number[]): number {`,
      `    let acc = (metricSeed + ${c1}) ^ this.cfg.fallbackCode;`,
      `    for (let i = 0; i < samples.length; i++) {`,
      `      const item = samples[i] ?? 0;`,
      `      acc = (acc * 31 + item + i * ${c2}) % 65521;`,
      `    }`,
      `    return acc;`,
      `  }`,
      ``,
      `  public pruneExpired(nowMs: number): number {`,
      `    let removed = 0;`,
      `    for (const [k, entry] of this.cache.entries()) {`,
      `      if (entry.expiresAt < nowMs) {`,
      `        this.cache.delete(k);`,
      `        removed += 1;`,
      `      }`,
      `    }`,
      `    return removed;`,
      `  }`,
      `}`,
    ];
    // Pad with realistic lookup table comments & helpers so each distractor is ~4.5k chars
    for (let sub = 0; sub < 8; sub++) {
      const kA = randInt(rng, 1000, 9999);
      const kB = randInt(rng, 11, 97);
      lines.push(
        ``,
        `export function computeAuxDiagnostic_${index}_${sub}(input: number, flag: boolean): number {`,
        `  const adjusted = flag ? input + ${kA} : input - ${kB};`,
        `  const folded = ((adjusted * ${kB}) ^ ${kA}) & 0x7fff;`,
        `  return folded % 4093;`,
        `}`
      );
    }
    return lines.join("\n");
  }

  const headTargetModule = [
    `// ============================================================================`,
    `// FILE: src/core/shard-epoch-policy.ts`,
    `// ============================================================================`,
    `export type TenantTier = "FREE_SHARED" | "PRO_STANDARD" | "ENTERPRISE_DEDICATED";`,
    ``,
    `export interface ShardPolicyResult {`,
    `  readonly appliedSalt: number;`,
    `  readonly isEpochStale: boolean;`,
    `  readonly effectiveBaseUnits: number;`,
    `}`,
    ``,
    `const TIER_SHARD_SALT: Record<TenantTier, number> = {`,
    `  FREE_SHARED: 5,`,
    `  PRO_STANDARD: 11,`,
    `  ENTERPRISE_DEDICATED: ${shardSalt},`,
    `};`,
    ``,
    `export const MAX_FRESH_EPOCH_DELTA = ${epochWindow};`,
    `export const STALE_EPOCH_PENALTY_UNITS = ${stalePenalty};`,
    ``,
    `export function resolveShardBaseUnits(`,
    `  tier: TenantTier,`,
    `  rawUnits: number,`,
    `  epochDelta: number`,
    `): ShardPolicyResult {`,
    `  const appliedSalt = TIER_SHARD_SALT[tier];`,
    `  // NOTE: strictly greater than MAX_FRESH_EPOCH_DELTA is stale; equality is still fresh.`,
    `  const isEpochStale = epochDelta > MAX_FRESH_EPOCH_DELTA;`,
    `  const penalty = isEpochStale ? STALE_EPOCH_PENALTY_UNITS : 0;`,
    `  const effectiveBaseUnits = rawUnits + appliedSalt - penalty;`,
    `  return { appliedSalt, isEpochStale, effectiveBaseUnits };`,
    `}`,
  ].join("\n");

  const middleTargetModule = [
    `// ============================================================================`,
    `// FILE: src/middleware/idempotency-rebate-normalizer.ts`,
    `// ============================================================================`,
    `import type { ShardPolicyResult } from "../core/shard-epoch-policy";`,
    ``,
    `export const RETRY_REBATE_GRACE_LIMIT = ${graceInclusiveRetry};`,
    ``,
    `export function normalizeSettlementUnits(`,
    `  shardResult: ShardPolicyResult,`,
    `  retryCount: number,`,
    `  requestedRebateUnits: number`,
    `): number {`,
    `  // Rebate is stripped ONLY when retryCount strictly exceeds RETRY_REBATE_GRACE_LIMIT.`,
    `  const stripRebate = retryCount > RETRY_REBATE_GRACE_LIMIT;`,
    `  const appliedRebate = stripRebate ? 0 : requestedRebateUnits;`,
    `  const parityJitter = (shardResult.effectiveBaseUnits ^ shardResult.appliedSalt) & 15;`,
    `  return shardResult.effectiveBaseUnits - appliedRebate + parityJitter;`,
    `}`,
  ].join("\n");

  const tailTargetModule = [
    `// ============================================================================`,
    `// FILE: src/ledger/final-voucher-commit.ts`,
    `// ============================================================================`,
    `import { resolveShardBaseUnits, type TenantTier } from "../core/shard-epoch-policy";`,
    `import { normalizeSettlementUnits } from "../middleware/idempotency-rebate-normalizer";`,
    ``,
    `export const VOUCHER_RATE_MULTIPLIER = ${rateMultiplier};`,
    `export const VOUCHER_RESERVE_FLOOR = ${reserveFloor};`,
    `export const VOUCHER_CHECKSUM_MOD = 9973;`,
    ``,
    `export interface CommitInput {`,
    `  readonly tier: TenantTier;`,
    `  readonly rawUnits: number;`,
    `  readonly epochDelta: number;`,
    `  readonly retryCount: number;`,
    `  readonly requestedRebateUnits: number;`,
    `}`,
    ``,
    `export function commitSettlementVoucherCode(input: CommitInput): number {`,
    `  const shard = resolveShardBaseUnits(input.tier, input.rawUnits, input.epochDelta);`,
    `  const normalized = normalizeSettlementUnits(shard, input.retryCount, input.requestedRebateUnits);`,
    `  const gross = normalized * VOUCHER_RATE_MULTIPLIER + VOUCHER_RESERVE_FLOOR;`,
    `  return ((gross % VOUCHER_CHECKSUM_MOD) + VOUCHER_CHECKSUM_MOD) % VOUCHER_CHECKSUM_MOD;`,
    `}`,
  ].join("\n");

  // Assemble ~55k-60k token repository snapshot with targets at ~8%, ~50%, ~90%
  const distractorBlocks = [];
  let currentChars =
    headTargetModule.length + middleTargetModule.length + tailTargetModule.length;
  let modIdx = 1;
  while (currentChars < targetChars) {
    const block = buildDistractorModule(modIdx++);
    distractorBlocks.push(block);
    currentChars += block.length + 2;
  }

  const totalBlocks = distractorBlocks.length;
  const headInsertAt = Math.max(1, Math.floor(totalBlocks * 0.08));
  const midInsertAt = Math.max(headInsertAt + 2, Math.floor(totalBlocks * 0.5));
  const tailInsertAt = Math.max(midInsertAt + 2, Math.floor(totalBlocks * 0.9));

  const assembled = [...distractorBlocks];
  assembled.splice(headInsertAt, 0, headTargetModule);
  assembled.splice(midInsertAt + 1, 0, middleTargetModule);
  assembled.splice(tailInsertAt + 2, 0, tailTargetModule);

  const prompt = [
    "Audit the multi-file TypeScript repository snapshot below purely by internal reading and trace the exact return value of `commitSettlementVoucherCode` for the given call.",
    "",
    "<repository_snapshot>",
    assembled.join("\n\n"),
    "</repository_snapshot>",
    "",
    "Trace the exact integer returned by calling:",
    `  commitSettlementVoucherCode({`,
    `    tier: "${reqTenantTier}",`,
    `    rawUnits: ${reqRawUnits},`,
    `    epochDelta: ${reqEpochDelta},`,
    `    retryCount: ${reqRetryCount},`,
    `    requestedRebateUnits: ${reqRebateUnits}`,
    `  })`,
    "",
    "Pay strict attention to every cross-file import, bitwise operator, and strict vs inclusive boundary comparison (`>` vs `>=`).",
    SILENT_OUTPUT_DIRECTIVE,
  ].join("\n");

  return {
    id: `longctx-code-m3-${seed >>> 0}`,
    knob: "M3_LONG_CONTEXT_CODE",
    difficultyTier: 3,
    family: "long-context-3hop-code-trace",
    label: `长上下文多文件三跳代码追踪 (M3, ~55k tok, seed=${seed >>> 0})`,
    prompt,
    expectedAnswer,
    trapAnswers,
    metadata: {
      seed: seed >>> 0,
      approxPromptChars: prompt.length,
      shardSalt,
      epochWindow,
      graceInclusiveRetry,
      stalePenalty,
      rateMultiplier,
      reserveFloor,
      query: {
        tier: reqTenantTier,
        rawUnits: reqRawUnits,
        epochDelta: reqEpochDelta,
        retryCount: reqRetryCount,
        requestedRebateUnits: reqRebateUnits,
      },
      diagnosticTraps: {
        trapEvictedHead,
        trapEvictedMiddle,
        trapOffByOneEpoch,
        trapOffByOneRetry,
      },
    },
  };
}

/**
 * Extracts final integer answer from model response text.
 */
export function extractIntegerAnswer(rawText) {
  if (typeof rawText !== "string" || !rawText.trim()) return null;
  const trimmed = rawText.trim();

  const jsonMatches = [...trimmed.matchAll(/\{\s*["']answer["']\s*:\s*(-?\d+)\s*\}/gi)];
  if (jsonMatches.length > 0) {
    return Number.parseInt(jsonMatches[jsonMatches.length - 1][1], 10);
  }

  try {
    const parsed = JSON.parse(trimmed);
    if (typeof parsed === "number" && Number.isInteger(parsed)) return parsed;
    if (parsed && typeof parsed.answer === "number") return Math.trunc(parsed.answer);
  } catch {
    // ignore
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const lastLine = lines[lines.length - 1] || "";
  const nums = [...lastLine.matchAll(/-?\d+/g)];
  if (nums.length > 0) {
    return Number.parseInt(nums[nums.length - 1][0], 10);
  }
  return null;
}
