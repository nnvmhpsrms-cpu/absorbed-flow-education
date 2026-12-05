// Teaching model for the Tools section: Black-Scholes greeks over a synthetic option chain.
// It illustrates the mechanics behind exposure tools; it is not a production calculation.

const SQRT2PI = Math.sqrt(2 * Math.PI);
export const pdf = x => Math.exp(-x * x / 2) / SQRT2PI;
export function cdf(x) {
  // Abramowitz–Stegun 7.1.26
  const z = Math.abs(x) / Math.SQRT2, t = 1 / (1 + 0.3275911 * z);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return x >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/** Black-Scholes price and greeks. T in years, iv as a decimal, r the risk-free rate. Theta and charm are per calendar day. */
export function greeks({ S, K, T, iv, r = 0.04, right }) {
  const t = Math.max(T, 1e-6), sd = iv * Math.sqrt(t);
  const d1 = (Math.log(S / K) + (r + iv * iv / 2) * t) / sd, d2 = d1 - sd;
  const nd1 = pdf(d1), disc = Math.exp(-r * t);
  const call = right === 'C';
  const price = call ? S * cdf(d1) - K * disc * cdf(d2) : K * disc * cdf(-d2) - S * cdf(-d1);
  const delta = call ? cdf(d1) : cdf(d1) - 1;
  const gamma = nd1 / (S * sd);
  const vega = S * nd1 * Math.sqrt(t) / 100; // per 1 vol point
  const vanna = -nd1 * d2 / iv / 100; // Δ change per 1 vol point
  const thetaYear = -S * nd1 * iv / (2 * Math.sqrt(t)) + (call ? -r * K * disc * cdf(d2) : r * K * disc * cdf(-d2));
  const charmYear = -nd1 * (2 * r * t - d2 * sd) / (2 * t * sd);
  return { price, delta, gamma, vega, vanna, theta: thetaYear / 365, charm: charmYear / 365 };
}

// Deterministic pseudo-random numbers so every visitor sees the same example.
export function rng(seed = 7) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

/** Smile: ATM vol plus linear skew and curvature in log-moneyness, with a term-structure slope. */
export function impliedVol({ K, S, T, atm = 0.18, skew = -0.9, curvature = 1.8, termSlope = 0.02 }) {
  const k = Math.log(K / S), term = atm + termSlope * Math.log(1 + T * 12);
  return Math.max(0.03, term + skew * k * (0.6 + 0.4 / Math.sqrt(1 + T * 12)) + curvature * k * k);
}

/** A QQQ-like chain: open interest clustered at round strikes, calls above spot, puts below. */
export function syntheticChain({ spot = 485, width = 15, seed = 11 } = {}) {
  const rand = rng(seed), rows = [];
  for (let K = Math.round(spot - width); K <= Math.round(spot + width); K++) {
    const round = K % 5 === 0 ? 2.2 : K % 1 === 0 ? 1 : 0.6;
    const callOi = Math.round((9000 + 26000 * Math.exp(-((K - (spot + 5)) ** 2) / 30)) * round * (0.75 + rand() * 0.5));
    const putOi = Math.round((9000 + 30000 * Math.exp(-((K - (spot - 7)) ** 2) / 26)) * round * (0.75 + rand() * 0.5));
    rows.push({ strike: K, callOi, putOi, callVol: Math.round(callOi * (0.3 + rand() * 0.9)), putVol: Math.round(putOi * (0.3 + rand() * 0.9)) });
  }
  return rows;
}

export const EXPOSURES = {
  GEX: { name: 'Gamma', greek: 'gamma', unit: '$ per 1% move' },
  DEX: { name: 'Delta', greek: 'delta', unit: '$ delta' },
  VEX: { name: 'Vanna', greek: 'vanna', unit: '$ delta per vol pt' },
  CEX: { name: 'Charm', greek: 'charm', unit: '$ delta per day' },
  TEX: { name: 'Theta', greek: 'theta', unit: '$ per day' }
};

/**
 * Dealer exposure per strike under the standard assumption used by most exposure tools:
 * dealers are long the calls and short the puts that customers trade. Positive = dealer long that greek.
 */
export function exposures({ chain, spot, T, kind = 'GEX', vol = {} }) {
  // Dollar scaling per contract (100 multiplier): gamma per 1% move, delta-type greeks in underlying $, theta already in $.
  const scale = kind === 'GEX' ? spot * spot * 0.01 * 100 : kind === 'TEX' ? 100 : spot * 100;
  const greek = EXPOSURES[kind].greek;
  return chain.map(row => {
    const iv = impliedVol({ K: row.strike, S: spot, T, ...vol });
    const c = greeks({ S: spot, K: row.strike, T, iv, right: 'C' })[greek];
    const p = greeks({ S: spot, K: row.strike, T, iv, right: 'P' })[greek];
    const call = c * scale * row.callOi, put = -p * scale * row.putOi;
    return { strike: row.strike, call, put, net: call + put };
  });
}

export const total = rows => rows.reduce((sum, r) => sum + r.net, 0);

/** Price level where total net GEX crosses zero, found by re-pricing the chain across hypothetical spots. */
export function gammaFlip({ chain, spot, T, vol }) {
  const lo = chain[0].strike, hi = chain.at(-1).strike, step = 0.25;
  let prev = null, best = null;
  for (let s = lo; s <= hi; s += step) {
    const g = total(exposures({ chain, spot: s, T, kind: 'GEX', vol }));
    if (prev && Math.sign(prev.g) !== Math.sign(g)) {
      const x = prev.s + (0 - prev.g) * (s - prev.s) / (g - prev.g);
      if (!best || Math.abs(x - spot) < Math.abs(best - spot)) best = x;
    }
    prev = { s, g };
  }
  return best;
}

/** Call wall: most positive net exposure. Put wall: most negative net exposure. */
export function walls(rows) {
  const call = rows.reduce((a, b) => (b.net > a.net ? b : a)), put = rows.reduce((a, b) => (b.net < a.net ? b : a));
  return { callWall: call.strike, putWall: put.strike };
}

/** Breeden–Litzenberger: risk-neutral density is the second strike-derivative of the call price. */
export function riskNeutralDensity({ spot, T, vol, r = 0.04, from, to, step = 0.5 }) {
  const call = K => greeks({ S: spot, K, T, iv: impliedVol({ K, S: spot, T, ...vol }), r, right: 'C' }).price;
  const out = [];
  for (let K = from; K <= to; K += step) out.push({ strike: K, density: Math.max(0, Math.exp(r * T) * (call(K + step) - 2 * call(K) + call(K - step)) / (step * step)) });
  return out;
}

export const fmtMoney = v => {
  const a = Math.abs(v), sign = v < 0 ? '−' : '+';
  return a >= 1e9 ? `${sign}$${(a / 1e9).toFixed(2)}B` : a >= 1e6 ? `${sign}$${(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `${sign}$${(a / 1e3).toFixed(0)}K` : `${sign}$${a.toFixed(0)}`;
};
