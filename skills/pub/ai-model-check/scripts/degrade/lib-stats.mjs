/**
 * 零依赖统计工具：精确 t 分位数、配对对数比置信区间、McNemar 精确检验、
 * Newcombe 配对差值区间、Wilson 区间、非劣效判决。
 *
 * 判决只用于“同题配对”的数据；每一对必须是同一道题（同 id、同种子）在两侧各跑一次。
 */

function logGamma(x) {
  const c = [
    76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155,
    0.1208650973866179e-2, -0.5395239384953e-5,
  ];
  let y = x;
  const tmp0 = x + 5.5;
  const tmp = tmp0 - (x + 0.5) * Math.log(tmp0);
  let ser = 1.000000000190015;
  for (const ci of c) ser += ci / ++y;
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}

function betaContinuedFraction(a, b, x) {
  const MAXIT = 300;
  const EPS = 3e-14;
  const FPMIN = 1e-300;
  let qab = a + b;
  let qap = a + 1;
  let qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

/** 正则化不完全 Beta 函数 I_x(a, b)。 */
export function regularizedBeta(x, a, b) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x)
  );
  if (x < (a + 1) / (a + b + 2)) return (bt * betaContinuedFraction(a, b, x)) / a;
  return 1 - (bt * betaContinuedFraction(b, a, 1 - x)) / b;
}

/** 学生 t 分布 CDF。 */
export function tCdf(t, df) {
  const x = df / (df + t * t);
  const tail = 0.5 * regularizedBeta(x, df / 2, 0.5);
  return t >= 0 ? 1 - tail : tail;
}

/** 学生 t 分布分位数（二分法求逆，精度 1e-10）。 */
export function tQuantile(p, df) {
  if (!(df > 0)) throw new Error("df must be positive");
  if (p <= 0 || p >= 1) throw new Error("p must be in (0,1)");
  let lo = -1e4;
  let hi = 1e4;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (tCdf(mid, df) < p) lo = mid;
    else hi = mid;
    if (hi - lo < 1e-10) break;
  }
  return (lo + hi) / 2;
}

const Z975 = 1.959963984540054;

/** Wilson 得分区间（95%）。 */
export function wilsonInterval(successes, n, z = Z975) {
  if (n === 0) return [0, 1];
  const p = successes / n;
  const denom = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return [Math.max(0, center - half), Math.min(1, center + half)];
}

function logChoose(n, k) {
  if (k < 0 || k > n) return -Infinity;
  return logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1);
}

/** 二项分布 P(X <= k)，X ~ Bin(n, p)。 */
export function binomialCdf(k, n, p) {
  if (k < 0) return 0;
  if (k >= n) return 1;
  let s = 0;
  for (let i = 0; i <= k; i++) {
    s += Math.exp(logChoose(n, i) + i * Math.log(p) + (n - i) * Math.log(1 - p));
  }
  return Math.min(1, s);
}

/**
 * McNemar 精确检验（双侧）。b = A 对 B 错，c = A 错 B 对。
 * 只有不一致对携带信息；不一致对为 0 时 p = 1。
 */
export function mcnemarExact(b, c) {
  const n = b + c;
  if (n === 0) return 1;
  const k = Math.min(b, c);
  return Math.min(1, 2 * binomialCdf(k, n, 0.5));
}

/**
 * Newcombe (1998) 方法 10：配对比例差 pA - pB 的 95% 区间。
 * a = 两侧都对，b = A 对 B 错，c = A 错 B 对，d = 两侧都错。
 */
export function newcombePairedDiff(a, b, c, d) {
  const n = a + b + c + d;
  if (n === 0) return { diff: 0, ci: [-1, 1] };
  const p1 = (a + b) / n;
  const p2 = (a + c) / n;
  const diff = p1 - p2;
  const [l1, u1] = wilsonInterval(a + b, n);
  const [l2, u2] = wilsonInterval(a + c, n);
  const denom = Math.sqrt((a + b) * (c + d) * (a + c) * (b + d));
  // 方法 10 的相关系数修正：ad > bc 时分子取 max(ad - bc - n/2, 0)（Newcombe 1998, p.2639；NCSS 同）。
  let num = a * d - b * c;
  if (num > 0) num = Math.max(num - n / 2, 0);
  const phi = denom === 0 ? 0 : num / denom;
  const dl = Math.sqrt(
    Math.max(0, (p1 - l1) ** 2 - 2 * phi * (p1 - l1) * (u2 - p2) + (u2 - p2) ** 2)
  );
  const du = Math.sqrt(
    Math.max(0, (u1 - p1) ** 2 - 2 * phi * (u1 - p1) * (p2 - l2) + (p2 - l2) ** 2)
  );
  return { diff, ci: [Math.max(-1, diff - dl), Math.min(1, diff + du)] };
}

/**
 * 配对对数比的 t 置信区间（推理词元等正值连续量）。
 * 返回 A/B 比值的点估计和区间；n < 2 时区间不可估。
 */
export function pairedLogRatioCI(valuesA, valuesB, level = 0.95, floor = 20) {
  const n = Math.min(valuesA.length, valuesB.length);
  const logs = [];
  for (let i = 0; i < n; i++) {
    logs.push(Math.log(Math.max(floor, valuesA[i]) / Math.max(floor, valuesB[i])));
  }
  if (n === 0) return { n, point: null, ci: null };
  const mean = logs.reduce((s, x) => s + x, 0) / n;
  if (n < 2) return { n, point: Math.exp(mean), ci: null };
  const sd = Math.sqrt(logs.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1));
  const t = tQuantile(1 - (1 - level) / 2, n - 1);
  const half = (t * sd) / Math.sqrt(n);
  return {
    n,
    point: Math.exp(mean),
    ci: [Math.exp(mean - half), Math.exp(mean + half)],
    tCritical: t,
    positive: logs.filter((x) => x > 0).length,
    negative: logs.filter((x) => x < 0).length,
  };
}

export function percentile(sortedNums, q) {
  if (!sortedNums.length) return null;
  const idx = Math.min(sortedNums.length - 1, Math.max(0, Math.ceil(sortedNums.length * q) - 1));
  return sortedNums[idx];
}

export function median(nums) {
  return percentile([...nums].sort((x, y) => x - y), 0.5);
}

/**
 * 配对对比判决（A = 待测侧，B = 参照侧）。
 *
 * 能力判决只看准确率：
 * - DEGRADED：McNemar 精确检验 p < alpha，且 A 更差。
 * - NON_INFERIOR：准确率差值（A − B）的 95% 区间下界 >= −accMargin。
 * - INCONCLUSIVE：其他情况，通常是样本量不够。
 *
 * 推理词元单独作为机制线索（mechanism），不参与能力判决：
 * - TOKENS_LOWER：对数比 95% 区间上界 < 1
 * - TOKENS_HIGHER：区间下界 > 1
 * - TOKENS_SIMILAR：区间落在 [1 − tokenMargin, 1 / (1 − tokenMargin)] 内
 * - TOKENS_UNCLEAR：其他情况；有效配对少于 2 对时为 null
 * 缺失的推理词元（null / undefined）不插补，只从机制分析中剔除。
 */
export function judgePaired(pairs, { accMargin = 0.15, tokenMargin = 0.25, alpha = 0.05 } = {}) {
  const usable = pairs.filter(
    (p) => typeof p.a?.correct === "boolean" && typeof p.b?.correct === "boolean"
  );
  let a = 0;
  let b = 0;
  let c = 0;
  let d = 0;
  for (const p of usable) {
    if (p.a.correct && p.b.correct) a++;
    else if (p.a.correct && !p.b.correct) b++;
    else if (!p.a.correct && p.b.correct) c++;
    else d++;
  }
  const n = usable.length;
  const accuracy = {
    n,
    table: { bothCorrect: a, onlyA: b, onlyB: c, bothWrong: d },
    accA: n ? (a + b) / n : null,
    accB: n ? (a + c) / n : null,
    mcnemarP: mcnemarExact(b, c),
    ...newcombePairedDiff(a, b, c, d),
  };
  const tokenPairs = usable.filter(
    (p) => typeof p.a.reasoningTokens === "number" && typeof p.b.reasoningTokens === "number"
  );
  const tokens = pairedLogRatioCI(
    tokenPairs.map((p) => p.a.reasoningTokens),
    tokenPairs.map((p) => p.b.reasoningTokens)
  );
  tokens.excludedMissing = usable.length - tokenPairs.length;
  let mechanism = null;
  if (tokens.ci) {
    if (tokens.ci[1] < 1) mechanism = "TOKENS_LOWER";
    else if (tokens.ci[0] > 1) mechanism = "TOKENS_HIGHER";
    else if (tokens.ci[0] >= 1 - tokenMargin && tokens.ci[1] <= 1 / (1 - tokenMargin)) mechanism = "TOKENS_SIMILAR";
    else mechanism = "TOKENS_UNCLEAR";
  }

  let verdict = "INCONCLUSIVE";
  const reasons = [];
  const pct = (x) => `${(x * 100).toFixed(0)}%`;
  if (n === 0) {
    reasons.push("没有可配对的有效样本。");
  } else if (accuracy.mcnemarP < alpha && c > b) {
    verdict = "DEGRADED";
    reasons.push(`待测侧准确率 ${pct(accuracy.accA)} 低于参照侧 ${pct(accuracy.accB)}，McNemar 精确检验 p=${accuracy.mcnemarP.toFixed(3)}。`);
  } else if (accuracy.ci[0] >= -accMargin) {
    verdict = "NON_INFERIOR";
    reasons.push(`准确率差值 95% 区间 [${accuracy.ci[0].toFixed(2)}, ${accuracy.ci[1].toFixed(2)}] 的下界不低于 -${accMargin}：在该边界内未见能力下降。`);
  } else {
    reasons.push(`准确率差值区间 [${accuracy.ci[0].toFixed(2)}, ${accuracy.ci[1].toFixed(2)}]，McNemar p=${accuracy.mcnemarP.toFixed(3)}：既不能判定下降，也不能判定非劣效，n=${n} 不足以下结论。`);
  }
  if (mechanism === "TOKENS_LOWER") {
    reasons.push(`机制线索：推理词元比 ${tokens.point.toFixed(2)}（95% 区间上界 ${tokens.ci[1].toFixed(2)} < 1），待测侧思考量更少；这不等于能力下降。`);
  }
  if (tokens.excludedMissing > 0) reasons.push(`有 ${tokens.excludedMissing} 对缺少推理词元遥测，已从机制分析中剔除（未按 0 计算）。`);
  if (n > 0 && n < 20) reasons.push(`配对样本 n=${n} < 20：只能检出很大的差异，“未检出”不代表“没有”。`);
  return { verdict, mechanism, reasons, accuracy, tokens, margins: { accMargin, tokenMargin, alpha } };
}
