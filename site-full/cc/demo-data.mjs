// Simulated data for the GraphQL- and REST-backed widgets.
// Queries are answered by the fields they select (the app uses custom operation names), so one resolver
// serves every widget variant. Values are deterministic per minute and grow through the session, so polling
// widgets update like a live feed.
import { rng } from './lib/options-math.mjs';
const { route, json, spotOf, chainOf, snapshotFrame, expiries } = window.__ccDemo;

// ───────── helpers ─────────
const hash = s => [...String(s)].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);
const rand = (...k) => rng(hash(k.join('|')))();
const minuteKey = ms => { const t = new Date(ms).toISOString(); return `${t.slice(0, 10)} ${t.slice(11, 16)}:00`; };
// Replay clock: a regular session (09:30–16:00 ET = 13:30–20:00 UTC) for today's date, starting at 11:30 ET and
// running at 30× speed (one market minute every two seconds), looping at the close.
const LOADED = Date.now(), SPEED = 30, START_OFFSET_MIN = 120, SESSION_MIN = 390;
const sessionOpenMs = (() => { const d = new Date(); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 13, 30); })();
const simMs = () => sessionOpenMs + ((START_OFFSET_MIN * 60000 + (Date.now() - LOADED) * SPEED) % (SESSION_MIN * 60000));
const nowMin = () => Math.floor(simMs() / 60000);
const minuteProgress = () => (simMs() % 60000) / 60000;
const sessionElapsed = () => nowMin() - Math.floor(sessionOpenMs / 60000) + 1;
const day = (i, from = Date.now()) => new Date(from - i * 864e5).toISOString().slice(0, 10);
const month = i => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - i); return d.toISOString().slice(0, 10); };
// Deterministic random walk ending at `last`, oldest first.
function walk(key, n, last, vol, { lo = -Infinity, hi = Infinity, drift = 0 } = {}) {
  const r = rng(hash(key)), out = new Array(n); let v = last;
  for (let i = n - 1; i >= 0; i--) { out[i] = +Math.min(hi, Math.max(lo, v)).toFixed(4); v -= drift + (r() - 0.5) * 2 * vol; }
  return out;
}
const daily = (key, n, last, vol, opts) => walk(key, n, last, vol, opts).map((value, i) => ({ date: day(n - 1 - i), value }));
const monthly = (key, n, last, vol, opts) => walk(key, n, last, vol, opts).map((value, i) => ({ date: month(n - 1 - i), value }));

// ───────── options flow (per ticker) ─────────
// Everything here is generated, but it is generated from a model of how option premium actually
// arrives rather than from noise. That distinction is the whole point: a signed-flow line built out of
// uniform noise climbs at a constant slope all day, never jumps, and never disagrees with itself, so a
// reader cannot practise any of the readings the tool pages ask for. Four properties of the real tape
// are modelled, and each one is visible in the widgets.
//
//  1. SIZE. Each underlying has its own session premium, its own average cost per contract and its own
//     print size. SPX trades a few hundred thousand contracts at a few thousand dollars each; SOFI
//     trades a great many forty-five-dollar contracts. The table below spans about two hundred to one,
//     because a top-flow leaderboard whose rows all print the same number is the plainest possible
//     tell that the data is invented.
//  2. THE INTRADAY CURVE. Premium does not arrive evenly. The opening rotation carries a large share of
//     the session, the middle of the day is dead, and the last twenty minutes are heavy again. So the
//     cumulative line is steep, then flat, then steep.
//  3. BLOCKS. Most of a minute is small prints and occasionally one trade is enormous. Blocks are what
//     put steps in a cumulative premium line, and a line with no steps does not look like a tape.
//  4. A NARRATIVE. Each ticker gets a session shape that persists for tens of minutes, so flow can
//     lead price, agree with it, or diverge from it — the thing every flow tool page asks the reader
//     to look for, and the thing an independent coin flip each minute can never show.
//
// Only signed prints are reported, because that is what these widgets claim to show: a trade at the ask
// counts as a customer buy, at the bid as a customer sell, and one in the middle of the spread cannot
// be signed and is left out. SIGNED_SHARE is how much of a real tape survives that rule, and it is why
// the premium here is smaller than a venue's headline volume rather than equal to it.
// ───────── a real recorded session ─────────
// QQQ is not modelled. public/cc/flow-qqq.json is one real session -- 2026-11-09, 1,343,101 OPRA prints
// pulled as Databento `tcbbo`, every print carrying the consolidated quote that was standing when it
// traded -- aggregated to the minute, to the strike, and to its largest individual prints. The sign is
// the quote rule: at or above the ask is a customer buy, at or below the bid a customer sell, and a
// print inside the spread cannot be signed at all, so its premium is carried separately rather than
// quietly dropped or quietly counted.
//
// This is here because no model survives contact with a real tape. Measured against this session, the
// table below had the cost per contract almost right ($350 modelled, $342.05 real) and the print size
// close ($6 modelled, 6.71 real), but the contract volume low by a factor of three and a half and the
// same-day share nearly double what it should be. Those are now corrected. The one thing the model
// could not produce at all is what the real net premium line does: it changes direction 168 times in a
// session, crosses zero repeatedly, and ends with the afternoon's put protection sold back out. A model
// that draws a smooth climb is not a slightly worse version of that. It is a different claim.
//
// If the fetch fails the page falls back to the model rather than breaking, and says so in the console.
let SESSION = null;
try {
  const res = await fetch('/cc/flow-qqq.json');
  if (res.ok) SESSION = await res.json();
} catch { /* modelled fallback below */ }
if (!SESSION) console.warn('[demo] recorded session unavailable; every ticker is modelled');
const SESSION_TICKER = SESSION?.meta?.ticker ?? null;
const isReal = t => t === SESSION_TICKER;

const UNDERLYINGS = ['SPY', 'QQQ', 'SPX', 'IWM', 'NVDA', 'TSLA', 'AAPL', 'AMD', 'META', 'AMZN', 'MSFT', 'PLTR', 'SMCI', 'GOOGL', 'NFLX', 'COIN', 'MSTR', 'AVGO', 'TLT', 'XLF', 'GLD', 'SLV', 'HOOD', 'SOFI', 'MU', 'BA', 'DIS', 'UBER', 'JPM', 'XLE'];
// Measured, not assumed: of QQQ's $3.08B of premium that session, $1.637B could be signed by the quote
// rule. 82% of PRINTS were signable but only 53% of PREMIUM, because the big prints are the ones that
// get worked inside the spread -- which is exactly the caveat the Signed Flow tool page carries.
const SIGNED_SHARE = 0.531;
// Modelled contract volumes were low by 3.47x against the one name that could be checked. Every row
// below is scaled by it. This is extrapolation from a single measured ticker and is wrong in detail for
// any individual name; it is here so that the one real row does not tower over thirty modelled ones and
// make the leaderboard look broken, which would be a worse lie than the scaling is.
const VOLUME_CALIBRATION = 3.47;
// contracts: a session's option volume. prem: average premium per contract in dollars, which is where
// most of the spread between these names comes from — a $45 SOFI contract and a $2,400 SPX contract are
// the same one line of tape. lot: median contracts per print. put: the put share of gross premium, which
// is structural and does not follow the tape (index books are put-heavy on green days too). zero: the
// same-day share of premium. cx: the multi-leg share, high wherever same-day spreads are the business.
// lean: a standing directional tilt, before the day's own narrative is applied. move: the range the
// underlying covers in a typical session, in percent, which is what the price path is scaled to — an
// index ETF and a high-beta single name cannot share one number here without one of them looking wrong.
const FLOW_TABLE = {
  //        contracts    prem   lot   put  zero    cx   lean  move
  SPX:     [ 1_450_000,  2400,    9, 0.58, 0.45, 0.44, -0.05, 0.95],
  SPY:     [ 5_200_000,   300,    6, 0.56, 0.42, 0.42,  0.05, 0.95],
  QQQ:     [ 9_014_495,   342,  6.7, 0.53, 0.23, 0.40,  0.10, 1.25], // measured 2026-11-09
  IWM:     [   900_000,   150,    8, 0.58, 0.30, 0.38, -0.08, 1.45],
  NVDA:    [ 3_300_000,   290,    5, 0.40, 0.22, 0.26,  0.22, 3.60],
  TSLA:    [ 2_300_000,   600,    4, 0.42, 0.25, 0.24,  0.14, 4.40],
  AAPL:    [ 1_100_000,   230,    6, 0.45, 0.18, 0.27, -0.06, 1.50],
  AMD:     [   750_000,   240,    5, 0.41, 0.18, 0.25,  0.12, 3.40],
  META:    [   500_000,   880,    4, 0.44, 0.16, 0.26,  0.08, 2.20],
  AMZN:    [   700_000,   300,    5, 0.43, 0.17, 0.26,  0.05, 2.00],
  MSFT:    [   450_000,   520,    5, 0.46, 0.14, 0.28, -0.03, 1.40],
  PLTR:    [   900_000,   185,    4, 0.36, 0.20, 0.22,  0.26, 4.80],
  SMCI:    [   550_000,   120,    4, 0.39, 0.24, 0.21,  0.18, 6.50],
  GOOGL:   [   500_000,   260,    5, 0.44, 0.15, 0.26,  0.04, 1.80],
  NFLX:    [   170_000,  1900,    3, 0.45, 0.14, 0.25,  0.02, 2.40],
  COIN:    [   500_000,   840,    4, 0.38, 0.22, 0.23,  0.20, 5.20],
  MSTR:    [   650_000,  1100,    4, 0.40, 0.26, 0.22,  0.16, 6.80],
  AVGO:    [   300_000,   700,    4, 0.42, 0.13, 0.26,  0.09, 2.60],
  TLT:     [   600_000,    95,   10, 0.52, 0.12, 0.36, -0.10, 0.80],
  XLF:     [   250_000,    70,   12, 0.55, 0.10, 0.37,  0.02, 0.90],
  GLD:     [   300_000,   220,    8, 0.46, 0.09, 0.33,  0.07, 1.00],
  SLV:     [   350_000,    55,   12, 0.44, 0.08, 0.34,  0.11, 1.90],
  HOOD:    [   400_000,   185,    4, 0.37, 0.18, 0.22,  0.19, 4.60],
  SOFI:    [   300_000,    45,    8, 0.38, 0.14, 0.24,  0.06, 3.80],
  MU:      [   400_000,   330,    5, 0.40, 0.16, 0.25,  0.13, 3.20],
  BA:      [   250_000,   400,    5, 0.47, 0.14, 0.27, -0.07, 2.30],
  DIS:     [   200_000,   130,    6, 0.45, 0.12, 0.28, -0.02, 1.70],
  UBER:    [   220_000,   190,    5, 0.43, 0.12, 0.26,  0.05, 2.10],
  JPM:     [   200_000,   350,    6, 0.48, 0.11, 0.29,  0.01, 1.30],
  XLE:     [   150_000,   110,   10, 0.50, 0.09, 0.33, -0.04, 1.30]
};
const FLOW = Object.fromEntries(Object.entries(FLOW_TABLE).map(([t, [raw, prem, lot, put, zero, cx, lean, move]]) => {
  const contracts = t === 'QQQ' ? raw : Math.round(raw * VOLUME_CALIBRATION);
  return [t, { contracts, prem, lot, put, zero, cx, lean, move, premium: contracts * prem * SIGNED_SHARE }];
}));
const flowOf = t => FLOW[t] ?? FLOW.DIS; // an unlisted ticker reads as a quiet mid-cap, not as a zero
// This session's average cost per contract. It drifts off the table value day to day, because a session
// whose premium went into the wings is cheaper per contract than one traded at the money, and because a
// column that comes out at exactly the same round number every single day is not a measurement.
const costOf = t => flowOf(t).prem * (0.85 + rand(t, day(0), 'cost') * 0.3);

// Share of the session's premium arriving in each minute. A real session is U-shaped and lopsided: the
// opening rotation is frantic, 12:00–13:30 ET is dead, the last twenty minutes are heavy as the day's
// hedges are set and same-day positions are closed, and the half-hour marks carry small bumps of their
// own. Minute one ends up about four and a half times an average minute and the midday trough about
// half of one, which is the ratio the real curve shows.
// Where a session is recorded, its own curve is used for every ticker, because the real one is not
// smooth: it has the opening rotation and the closing ramp the analytic version had, but also a 15:00
// bump, a 12:30 hole at an eighth of an average minute, and minute-to-minute steps no formula produces.
const SESSION_SHAPE = SESSION ? SESSION.minutes.map(m => Math.max(0.02, (m[0] + m[1] + m[2] + m[3] + m[4]) / 1e6))
  : Array.from({ length: SESSION_MIN }, (_, i) => {
  const x = i / (SESSION_MIN - 1), toClose = SESSION_MIN - 1 - i;
  const open = 3.4 * Math.exp(-i / 7) + 1.5 * Math.exp(-i / 34);
  const close = 2.6 * Math.exp(-toClose / 9) + 1.1 * Math.exp(-toClose / 40);
  const lunch = -0.42 * Math.exp(-((x - 0.52) ** 2) / 0.012);
    const marks = 0.1 * Math.exp(-(((i % 30) / 3) ** 2));
    return Math.max(0.12, 1 + open + close + lunch + marks);
  });
const SHAPE_SUM = SESSION_SHAPE.reduce((a, b) => a + b, 0);
// Cumulative share of the session completed by the end of minute i, which is what anything that counts
// up through the day (volume, open interest turnover) has to be built on.
const SHAPE_CUM = SESSION_SHAPE.reduce((out, w) => (out.push((out.at(-1) ?? 0) + w / SHAPE_SUM), out), []);
const openMin = Math.floor(sessionOpenMs / 60000);
const sessionIndex = m => Math.max(0, Math.min(SESSION_MIN - 1, m - openMin));
const sessionFraction = () => SHAPE_CUM[sessionIndex(nowMin())];

// The day's narrative, one path per ticker: a few legs with different slopes rather than a single sine,
// so a session can trend, stall, reverse and then trend again. Both the direction of flow and the price
// series are read off this, which is what lets a reader check flow against price and sometimes find
// them disagreeing — the case the reading notes care about most.
const PATHS = new Map();
function sessionPath(t) {
  if (!PATHS.has(t)) {
    const r = rng(hash(`${t}|${day(0)}|path`)), out = new Float64Array(SESSION_MIN);
    const legs = 2 + Math.floor(r() * 3), slope = Array.from({ length: legs }, () => (r() - 0.45) * 2.1);
    let v = (r() - 0.5) * 0.3;
    for (let i = 0; i < SESSION_MIN; i++) {
      v += slope[Math.min(legs - 1, Math.floor(i / SESSION_MIN * legs))] * legs * 0.55 / SESSION_MIN + (r() - 0.5) * 0.045;
      out[i] = v = Math.max(-1.1, Math.min(1.1, v));
    }
    PATHS.set(t, out);
  }
  return PATHS.get(t);
}
/** The ticker's return from the open, in percent, at a given session minute. Flow and price share it. */
const pathReturnPct = (t, i) => sessionPath(t)[i] * flowOf(t).move * 0.75;

// How busy this session is for this ticker, as a multiple of a typical one. Real option volume moves by
// a factor of two or three from one day to the next, and until this existed every ticker traded exactly
// its table figure every session — which is why the unusual-flow scanner had to be handed a list of
// three names to call unusual. Part of it is the day's own draw and part of it is the size of the move,
// because a name that is going somewhere trades more than a name that is not. With this in place the
// scanner finds its outliers in the data instead of being told where they are.
const ACTIVITY = new Map();
function activityOf(t) {
  if (!ACTIVITY.has(t)) {
    const p = sessionPath(t);
    let lo = p[0], hi = p[0];
    for (const v of p) { if (v < lo) lo = v; if (v > hi) hi = v; }
    ACTIVITY.set(t, (0.68 + rand(t, day(0), 'busy') * 0.72) * (0.82 + (hi - lo) * 0.42));
  }
  return ACTIVITY.get(t);
}

// One minute of signed flow: premium bought and sold at the ask and the bid, for calls and for puts.
// For the recorded ticker these are not generated at all -- they are that minute of that session, so
// everything built on top (the series, the leaderboard row, the per-strike board) is real too.
function minuteFlow(t, m) {
  const f = flowOf(t), i = sessionIndex(m), r = rng(hash(`${t}|${m}`));
  if (isReal(t)) {
    const [cb, cs, pb, ps, unsignable, zeroDte, contracts, prints] = SESSION.minutes[i];
    const premium = cb + cs + pb + ps + unsignable;
    return {
      callBuy: cb, callSell: cs, putBuy: pb, putSell: ps, contracts, tradeCount: prints,
      // The multi-leg share is the one figure here still modelled: the OPRA trade records pulled do not
      // flag a print as a spread leg, so counting them would mean guessing. Said plainly rather than
      // dressed up as measured.
      complex: premium * f.cx, zero: premium > 0 ? zeroDte / premium : f.zero,
      unsignable, block: 0, real: true
    };
  }
  const lean = Math.max(-1, Math.min(1, f.lean + sessionPath(t)[i] * 0.55));
  // This minute's share of the session, jittered hard: premium is lumpy minute to minute even inside a
  // quiet hour, and the spread below is roughly what a real per-minute series shows.
  const share = SESSION_SHAPE[i] / SHAPE_SUM * (0.55 + r() * 0.9);
  const base = f.premium * activityOf(t) * share;
  // Gross premium splits by the structural put share; the aggressor split is what the narrative moves.
  // The two sides are deliberately not mirror images: the put ask-share has a standing bid under it, so
  // protection keeps being bought into strength. That is the single most misread pattern on this tool,
  // and the data has to be able to produce it rather than only to describe it.
  const clamp = x => Math.max(0.2, Math.min(0.8, x));
  const callAsk = clamp(0.5 + lean * 0.19 + (r() - 0.5) * 0.09);
  const putAsk = clamp(0.53 - lean * 0.11 + (r() - 0.5) * 0.09);
  const callGross = base * (1 - f.put), putGross = base * f.put;
  let callBuy = callGross * callAsk, callSell = callGross * (1 - callAsk);
  let putBuy = putGross * putAsk, putSell = putGross * (1 - putAsk);
  // A block lands in maybe one minute in thirty, and far more often in the two rotations than at lunch,
  // which is why the odds follow the shape rather than being flat across the day. It goes into ONE of
  // the four buckets, because a block is one print on one side: split four ways the way an ordinary
  // minute is, it would vanish into the mix instead of putting a step in the cumulative line, and a
  // premium line with no steps in it is the single clearest sign that nothing real is being drawn.
  const busy = SESSION_SHAPE[i] * SESSION_MIN / SHAPE_SUM;
  const block = r() < 0.012 + 0.05 * Math.min(1, Math.max(0, busy - 1.4)) ? f.premium * activityOf(t) * (0.004 + r() * 0.016) : 0;
  if (block) {
    // Customer blocks are initiated more often than they are supplied, so the ask side gets two in three.
    const side = r();
    if (side < 0.34) callBuy += block; else if (side < 0.5) callSell += block;
    else if (side < 0.84) putBuy += block; else putSell += block;
  }
  // Contracts and prints follow from the premium and this ticker's own cost per contract, so the three
  // columns a reader is invited to cross-check against each other actually agree. The cost per contract
  // is this session's, not the table's, so it is the same figure the per-strike board is scaled to.
  const cost = costOf(t);
  const baseContracts = Math.round(base / cost), blockContracts = Math.round(block / cost);
  const tradeCount = Math.max(1, Math.round(baseContracts / (f.lot * (0.7 + r() * 0.7)))) + (block ? 1 : 0);
  return {
    callBuy, callSell, putBuy, putSell, contracts: baseContracts + blockContracts, tradeCount,
    complex: (base + block) * f.cx * (0.8 + r() * 0.4), zero: f.zero * (0.85 + r() * 0.3), block
  };
}
const windowMinutes = w => Math.max(1, Math.min(sessionElapsed(), w || 60));
function flowSeries(t, w) {
  const now = nowMin(), out = [];
  for (let m = now - windowMinutes(w) + 1; m <= now; m++) {
    const f = minuteFlow(t, m), part = m === now ? minuteProgress() : 1; // the current minute fills in live
    out.push({ minute: minuteKey(m * 60000), callBuy: f.callBuy * part, callSell: f.callSell * part, putBuy: f.putBuy * part, putSell: f.putSell * part, contracts: Math.round(f.contracts * part), tradeCount: Math.round(f.tradeCount * part) });
  }
  return out;
}

// Where the session's premium landed, strike by strike.
// Three features make a real profile recognisable and all three were missing before. It peaks AT the
// money rather than beside it. Round strikes are far busier than their neighbours. And premium and
// contracts disagree in a specific direction — the wings are cheap, so a far strike can carry a great
// many contracts and very little money — which is why the contract count here is premium divided by
// that strike's own Black-Scholes price rather than by one flat divisor for the whole board.
function flowByStrike(t, w) {
  if (isReal(t)) {
    // Real strikes, real premium, real contract counts -- 428 of them that session, against the 31 the
    // teaching chain carries. Only the split across the window is approximated: the recording holds
    // session totals per strike, not a per-strike series, so each strike is scaled by the share of the
    // session's premium that has arrived. Within a strike that assumes flow arrived evenly, which it
    // did not; across strikes, which is what the board compares, it is the measured shape.
    const done = SHAPE_CUM[sessionIndex(nowMin())];
    const from = SHAPE_CUM[Math.max(0, sessionIndex(nowMin() - windowMinutes(w)))];
    const share = Math.max(0, done - from);
    return SESSION.strikes.map(([strike, cb, cs, pb, ps, , cc, pc, cp, pp]) => ({
      strike, callBuy: cb * share, callSell: cs * share, putBuy: pb * share, putSell: ps * share,
      callContracts: Math.round(cc * share), putContracts: Math.round(pc * share),
      contracts: Math.round((cc + pc) * share),
      callTradeCount: Math.round(cp * share), putTradeCount: Math.round(pp * share),
      tradeCount: Math.round((cp + pp) * share)
    })).filter(x => x.contracts > 0);
  }
  const proxy = ['SPX', 'SPY', 'QQQ', 'IWM', 'NDX'].includes(t) ? t : 'SPY';
  const chain = chainOf(proxy), spot = spotOf(proxy), f = flowOf(t);
  const step = chain.length > 1 ? chain[1].strike - chain[0].strike : 1;
  const total = flowSeries(t, w).reduce((a, m) => ({ cb: a.cb + m.callBuy, cs: a.cs + m.callSell, pb: a.pb + m.putBuy, ps: a.ps + m.putSell }), { cb: 0, cs: 0, pb: 0, ps: 0 });
  // What a contract costs at a strike, blended across the expiries the flow actually spans, weighted by
  // this ticker's own DTE mix from the table. Pricing the whole board off one short tenor is what breaks
  // here: at two days a strike three per cent away is worth four dollars, so dividing a strike's premium
  // by it reports a quarter of a million contracts at a strike nobody is really trading. The premium out
  // there is in the monthlies, and blending is how the board gets to say so.
  // What a contract costs at a strike, relative to one at the money. This states the SHAPE of cost
  // across strikes directly, and it is deliberate that it is not a Black-Scholes price.
  //
  // Pricing each strike was tried first and is the wrong instrument for the job. At any one tenor the
  // far strikes price at almost nothing, so dividing a strike's premium by its price claimed three
  // quarters of a million contracts at a strike nobody is in. Blending tenors cannot rescue it either:
  // contracts are premium OVER price, so the blend is a reciprocal average, and a term worth two cents
  // runs away with a reciprocal average no matter how little weight it carries. What the board needs is
  // not a theoretical value per strike. It is the two facts a reader can check — that cost rises into
  // the money, where intrinsic value does the work, and falls away from it, so an out-of-the-money
  // strike carries many contracts and little money — and both are right here, bounded at both ends.
  const shape = (K, right) => {
    const k = Math.log(K / spot), itm = right === 'C' ? -k : k; // positive when the strike is in the money
    return Math.min(8, Math.max(0.2, Math.exp(itm / 0.013)));
  };
  // Two or three strikes a session carry a block that owes nothing to the shape. These are what the
  // unusual-flow scanners exist to find, so they move with the day instead of being one fixed strike.
  const hotKey = Math.floor(nowMin() / 45);
  const hot = new Map(Array.from({ length: 3 }, (_, i) => {
    const row = chain[Math.floor(rand(t, 'hot', i, hotKey) * chain.length)];
    return [row.strike, { right: rand(t, 'hotside', i, hotKey) > 0.42 ? 'C' : 'P', mult: 2.2 + rand(t, 'hotsz', i, hotKey) * 3 }];
  }));
  const weights = chain.map(r => {
    const k = Math.log(r.strike / spot);
    // Round strikes carry the flow, and the rounder the strike the more of it.
    const round = r.strike % (step * 10) === 0 ? 2.1 : r.strike % (step * 5) === 0 ? 1.5 : 1;
    const bump = hot.get(r.strike);
    // The floor keeps the far strikes on the board without letting them run it. At 0.04 they carried so
    // little premium and such cheap contracts that their contract counts dominated the whole board.
    const c = (0.006 + Math.exp(-((k - 0.0015) ** 2) / (2 * 0.009 ** 2))) * round * (0.7 + rand(t, r.strike, 'wc') * 0.6);
    const p = (0.006 + Math.exp(-((k + 0.002) ** 2) / (2 * 0.011 ** 2))) * round * (0.7 + rand(t, r.strike, 'wp') * 0.6);
    return { k: r.strike, c: c * (bump?.right === 'C' ? bump.mult : 1), p: p * (bump?.right === 'P' ? bump.mult : 1) };
  });
  const sc = weights.reduce((s, x) => s + x.c, 0), sp = weights.reduce((s, x) => s + x.p, 0);
  const rows = weights.map(x => {
    const callBuy = total.cb * x.c / sc, callSell = total.cs * x.c / sc * (0.75 + rand(t, x.k, 'cs') * 0.5);
    const putBuy = total.pb * x.p / sp, putSell = total.ps * x.p / sp * (0.75 + rand(t, x.k, 'ps') * 0.5);
    return { strike: x.k, callBuy, callSell, putBuy, putSell, callShape: shape(x.k, 'C'), putShape: shape(x.k, 'P') };
  });
  // The shape says how cost VARIES across the board; this anchors its level, so that the board's own
  // average cost per contract is the one the session series above is using. Both halves are needed: the
  // shape alone would leave the level arbitrary, and the level alone is the single flat divisor that
  // made every strike on every ticker report the same cost per contract.
  const boardPremium = rows.reduce((s, r) => s + r.callBuy + r.callSell + r.putBuy + r.putSell, 0);
  const shaped = rows.reduce((s, r) => s + (r.callBuy + r.callSell) / r.callShape + (r.putBuy + r.putSell) / r.putShape, 0);
  const atm = shaped > 0 ? costOf(t) * shaped / boardPremium : costOf(t);
  return rows.map(r => {
    const callContracts = Math.round((r.callBuy + r.callSell) / (r.callShape * atm));
    const putContracts = Math.round((r.putBuy + r.putSell) / (r.putShape * atm));
    const lot = f.lot * (r.strike % (step * 5) === 0 ? 1.3 : 0.9);
    const callTradeCount = Math.max(callContracts > 0 ? 1 : 0, Math.round(callContracts / lot));
    const putTradeCount = Math.max(putContracts > 0 ? 1 : 0, Math.round(putContracts / lot));
    return { strike: r.strike, callBuy: r.callBuy, callSell: r.callSell, putBuy: r.putBuy, putSell: r.putSell,
      callContracts, putContracts, contracts: callContracts + putContracts,
      callTradeCount, putTradeCount, tradeCount: callTradeCount + putTradeCount };
  }).filter(x => x.contracts > 0);
}

// Toggling the DTE filter has to change the ordering and not merely the scale. Same-day premium is an
// index and mega-cap business and leans to calls; a month out is where single-name positioning and the
// put hedges sit. share is the bucket's cut of the session, and the two tilts bend the mix inside it.
const DTE_BUCKETS = {
  '0dte': f => [f.zero, 1.2, 0.85],
  weekly: f => [(1 - f.zero) * 0.46, 1.05, 0.98],
  monthly: f => [(1 - f.zero) * 0.3, 0.85, 1.18],
  leaps: f => [(1 - f.zero) * 0.1, 0.8, 1.25]
};
function marketRows(w, dteBucket) {
  return UNDERLYINGS.map(t => {
    const f = flowOf(t);
    let cb = 0, cs = 0, pb = 0, ps = 0, contracts = 0, tradeCount = 0, complex = 0, zero = 0, n = 0;
    // One pass over the minutes, reading minuteFlow directly rather than once through flowSeries for the
    // premium and again for the multi-leg and same-day shares: thirty tickers times a session is enough
    // calls that doing it twice is felt in the widget's first paint.
    for (let m = nowMin() - windowMinutes(w) + 1; m <= nowMin(); m++) {
      const x = minuteFlow(t, m), part = m === nowMin() ? minuteProgress() : 1;
      cb += x.callBuy * part; cs += x.callSell * part; pb += x.putBuy * part; ps += x.putSell * part;
      contracts += x.contracts * part; tradeCount += x.tradeCount * part; complex += x.complex * part; zero += x.zero; n++;
    }
    const [share, callTilt, putTilt] = (DTE_BUCKETS[dteBucket] ?? (() => [1, 1, 1]))(f);
    const callNet = (cb - cs) * share * callTilt, putNet = (pb - ps) * share * putTilt;
    const buyAgg = (cb * callTilt + pb * putTilt) * share, sellAgg = (cs * callTilt + ps * putTilt) * share;
    return { underlying: t, netPremium: callNet - putNet, callNet, putNet, absPremium: buyAgg + sellAgg,
      buyAgg, sellAgg, complexPremium: complex * share, complexCount: Math.round(tradeCount * share * f.cx * 0.5),
      contracts: Math.round(contracts * share), tradeCount: Math.round(tradeCount * share), zeroShare: zero / (n || 1) };
  });
}
const sortRows = (rows, sort) => rows.sort((a, b) => Math.abs(b[sort] ?? b.absPremium) - Math.abs(a[sort] ?? a.absPremium));

// ───────── volatility ─────────
function volTerm(ticker) {
  const base = { SPX: 0.15, SPY: 0.15, QQQ: 0.19, IWM: 0.22 }[ticker] ?? 0.32;
  return { ticker, asOf: day(0), tenors: [['1W', 1.12, 0.78], ['1M', 1, 0.86], ['3M', 1.05, 0.92], ['6M', 1.08, 0.95]].map(([tenor, k, rv]) => {
    const iv = +(base * k * (1 + 0.04 * Math.sin(nowMin() / 30))).toFixed(4);
    return { tenor, iv, rv: +(base * rv).toFixed(4), ivStats: { current: iv, lo: +(base * 0.7).toFixed(4), hi: +(base * 2.1).toFixed(4), ivRank: +((iv - base * 0.7) / (base * 1.4) * 100).toFixed(1), ivPercentile: +(35 + rand(ticker, tenor) * 40).toFixed(1), samples: 252 } };
  }) };
}
function volSeries(ticker, tenor, cadence) {
  const n = cadence === 'weekly' ? 260 : 90, base = volTerm(ticker).tenors.find(t => t.tenor === tenor)?.iv ?? 0.18;
  const iv = walk(`${ticker}${tenor}iv`, n, base, 0.008, { lo: 0.08 }), rv = iv.map((v, i) => +(v * (0.82 + 0.1 * Math.sin(i / 9))).toFixed(4));
  return { ticker, tenor, cadence, method: 'ab5', dates: iv.map((_, i) => day((n - 1 - i) * (cadence === 'weekly' ? 7 : 1))), iv, rv };
}

// ───────── macro ─────────
const MATS = [['1M', 'DGS1MO', 4.32], ['3M', 'DGS3MO', 4.28], ['6M', 'DGS6MO', 4.21], ['1Y', 'DGS1', 4.05], ['2Y', 'DGS2', 3.85], ['3Y', 'DGS3', 3.78], ['5Y', 'DGS5', 3.92], ['7Y', 'DGS7', 4.05], ['10Y', 'DGS10', 4.21], ['20Y', 'DGS20', 4.48], ['30Y', 'DGS30', 4.55]];
const REAL = [['5Y', 'DFII5', 1.42], ['7Y', 'DFII7', 1.6], ['10Y', 'DFII10', 1.82], ['20Y', 'DFII20', 2.06], ['30Y', 'DFII30', 2.15]];
const curve = (mats, shift = 0) => mats.map(([maturity, seriesId, y], i) => ({ maturity, seriesId, yield: +(y + shift * (1 - i / mats.length)).toFixed(3) }));
const snapshots = mats => [['1W ago', 7, 0.06], ['1M ago', 30, 0.14], ['3M ago', 91, 0.35], ['1Y ago', 365, 0.9]].map(([label, d, s]) => ({ label, date: day(d), curve: curve(mats, s) }));
const macroFields = {
  yieldCurve: () => ({ curve: curve(MATS), spread: 0.36, inverted: false, floors: { iorb: 4.4, sofr: 4.31, effr: 4.33 } }),
  realYieldCurve: () => ({ curve: curve(REAL), spread: 0.73, inverted: false, floors: { iorb: 4.4, sofr: 4.31, effr: 4.33 } }),
  yieldCurveHistory: () => daily('t10y2y', 252, 0.36, 0.03),
  yieldCurveSnapshots: () => snapshots(MATS),
  realYieldSnapshots: () => snapshots(REAL),
  vixTermStructure: () => ({ points: [['VIX9D', 9, 15.1], ['VIX', 30, 16.4], ['VIX3M', 93, 18.2], ['VIX6M', 184, 19.3], ['VIX1Y', 365, 20.1]].map(([tenor, days, v]) => ({ tenor, days, value: +(v * (1 + 0.03 * Math.sin(nowMin() / 20))).toFixed(2), date: day(0) })), shape: 'contango', spread3m30d: 1.8, vvix: 88.4, vvixAsOfDate: day(0) }),
  cpiInflation: () => { const pts = walk('cpi', 60, 2.9, 0.12, { lo: 1 }).map((v, i) => ({ date: month(59 - i), headlineCpi: +v.toFixed(2), coreCpi: +(v + 0.25).toFixed(2), medianCpi: +(v + 0.4).toFixed(2), trimmedCpi: +(v + 0.2).toFixed(2), stickyCpi: +(v + 0.6).toFixed(2), coreStickyCpi: +(v + 0.5).toFixed(2), stickyExShelterCpi: +(v - 0.1).toFixed(2), headlinePce: +(v - 0.4).toFixed(2), corePce: +(v - 0.2).toFixed(2), trimmedPce: +(v - 0.3).toFixed(2) })); return { points: pts, latest: { asOfDate: pts.at(-1).date, ...Object.fromEntries(Object.entries(pts.at(-1)).filter(([k]) => k !== 'date')), fedTarget: 2 } }; },
  creditSpreads: v => ({ hy: daily('hy', v.limit ?? 252, 3.42, 0.05, { lo: 2.5 }), ig: daily('ig', v.limit ?? 252, 0.94, 0.015, { lo: 0.6 }), ted: daily('ted', v.limit ?? 252, 0.22, 0.01, { lo: 0.05 }) }),
  laborMarket: () => ({ asOfDate: month(0), series: [['nonfarmPayrolls', 'PAYEMS', 'Nonfarm Payrolls', 'K', 159200, 120], ['unemploymentRate', 'UNRATE', 'U-3 Unemployment', '%', 4.2, 0.05], ['u6Rate', 'U6RATE', 'U-6 Underemployment', '%', 7.8, 0.06], ['joltsOpenings', 'JTSJOL', 'JOLTS Openings', 'K', 7450, 90], ['joltsQuitsRate', 'JTSQUR', 'JOLTS Quits Rate', '%', 2.0, 0.03], ['initialClaims', 'ICSA', 'Initial Claims', 'persons', 228000, 6000], ['continuingClaims', 'CCSA', 'Continuing Claims', 'persons', 1870000, 15000], ['avgHourlyEarnings', 'CES0500000003', 'Avg Hourly Earnings', 'USD', 35.9, 0.08]].map(([key, seriesId, name, unit, last, vol]) => { const obs = monthly(key, 60, last, vol); return { key, seriesId, name, unit, observations: obs, latest: obs.at(-1), change: +(obs.at(-1).value - obs.at(-2).value).toFixed(3) }; }) }),
  fedFundsPath: () => ({ currentEffective: 4.33, currentTargetUpper: 4.5, currentTargetLower: 4.25, currentSofr: 4.31, currentIorb: 4.4, currentRrp: 4.25, series: [['effectiveRate', 'EFFR', 'Effective Fed Funds', 4.33], ['targetUpper', 'DFEDTARU', 'Target Upper', 4.5], ['targetLower', 'DFEDTARL', 'Target Lower', 4.25], ['effr', 'EFFR', 'EFFR', 4.33], ['sofr', 'SOFR', 'SOFR', 4.31], ['iorb', 'IORB', 'IORB', 4.4], ['rrp', 'RRPONTSYAWARD', 'ON RRP Award', 4.25]].map(([key, seriesId, name, last]) => ({ key, seriesId, name, observations: monthly(key + 'ff', 36, last, 0.02).map((o, i) => ({ ...o, value: +(last + Math.max(0, 16 - i) * 0.0 + (i < 18 ? 1 : 0)).toFixed(2) })) })) }),
  regime: () => ({ t10y2y: 0.36, vix: 16.4, hySpread: 3.42, unemployment: 4.2, nfci: -0.52, stlfsi: -0.61, sahm: 0.23, gdpNow: 2.4, recessionProb: 18, condition: 'risk_on' }),
  famaFrench: v => { const n = v.limit ?? 252, names3 = ['Mkt-RF', 'SMB', 'HML'], names5 = ['Mkt-RF', 'SMB', 'HML', 'RMW', 'CMA'], row = (names, i, key) => ({ date: day(n - 1 - i), factors: names.map(name => ({ name, value: +((rand(key, name, i) - 0.48) * 1.4).toFixed(3) })) }); return { threeFactors: Array.from({ length: n }, (_, i) => row(names3, i, 'ff3')), fiveFactors: Array.from({ length: n }, (_, i) => row(names5, i, 'ff5')), momentum: Array.from({ length: n }, (_, i) => row(['Mom'], i, 'mom')) }; },
  oecd: () => ({ leadingIndicators: [['USA', 'United States', 100.4, 'up'], ['DEU', 'Germany', 99.1, 'up'], ['JPN', 'Japan', 99.8, 'flat'], ['GBR', 'United Kingdom', 99.6, 'up'], ['CHN', 'China', 99.2, 'down'], ['FRA', 'France', 99.4, 'flat']].map(([country, name, latest, trend]) => { const observations = monthly('oecd' + country, 36, latest, 0.15); return { country, name, latest, latestDate: observations.at(-1).date, trend, observations }; }), timestamp: new Date().toISOString() }),
  imf: () => ({ globalSnapshot: [['USA', 'United States', 2.1, 2.9], ['CHN', 'China', 4.5, 0.4], ['DEU', 'Germany', 0.4, 2.4], ['JPN', 'Japan', 0.8, 2.5], ['IND', 'India', 6.4, 4.1], ['GBR', 'United Kingdom', 1.1, 3.1], ['FRA', 'France', 0.9, 1.9], ['BRA', 'Brazil', 2.2, 4.3]].map(([country, name, gdpGrowth, inflation]) => ({ country, name, gdpGrowth, inflation })), timestamp: new Date().toISOString() }),
  yieldSpreads: v => { const n = v.limit ?? 504, a = daily('s2s10', n, 0.36, 0.025), b = daily('s10s30', n, 0.34, 0.015), c = daily('s3m10', n, -0.07, 0.03); return { t10y2y: a, t30y10y: b, t10y3m: c, latestT10y2y: a.at(-1).value, latestT30y10y: b.at(-1).value, latestT10y3m: c.at(-1).value }; },
  sectorHeatmap: () => ({ rows: [['XLK', 'Technology'], ['XLF', 'Financials'], ['XLV', 'Health Care'], ['XLY', 'Cons. Discretionary'], ['XLP', 'Cons. Staples'], ['XLE', 'Energy'], ['XLI', 'Industrials'], ['XLU', 'Utilities'], ['XLB', 'Materials'], ['XLRE', 'Real Estate'], ['XLC', 'Communication']].map(([symbol, name], i) => { const r = k => +((rand(symbol, k, nowMin() >> 4) - 0.45) * { d: 2.4, w: 5, m: 9, q: 14, y: 26, a: 34 }[k]).toFixed(2); return { symbol, name, last: +(60 + i * 17 + rand(symbol) * 40).toFixed(2), ret1d: r('d'), ret1w: r('w'), ret1m: r('m'), ret3m: r('q'), retYtd: r('y'), ret1y: r('a') }; }), timestamp: new Date().toISOString() }),
  energy: v => ({ wti: daily('wti', v.priceLimit ?? 90, 78.4, 1.1, { lo: 40 }), brent: daily('brent', v.priceLimit ?? 90, 82.1, 1.1, { lo: 40 }), naturalGas: daily('ng', v.priceLimit ?? 90, 2.94, 0.08, { lo: 1 }), gasoline: daily('rbob', v.priceLimit ?? 90, 3.21, 0.03, { lo: 2 }), diesel: daily('ulsd', v.priceLimit ?? 90, 3.72, 0.03, { lo: 2 }), heatingOil: daily('ho', v.priceLimit ?? 90, 2.41, 0.03, { lo: 1 }), stocksCrude: daily('sc', v.stocksLimit ?? 52, 438000, 2600).map((o, i) => ({ ...o, date: day(7 * (51 - i)) })), stocksCushing: daily('cu', v.stocksLimit ?? 52, 24100, 700).map((o, i) => ({ ...o, date: day(7 * (51 - i)) })), stocksGasoline: daily('sg', v.stocksLimit ?? 52, 226000, 1800).map((o, i) => ({ ...o, date: day(7 * (51 - i)) })), stocksDistillate: daily('sd', v.stocksLimit ?? 52, 118000, 1500).map((o, i) => ({ ...o, date: day(7 * (51 - i)) })), timestamp: new Date().toISOString() }),
  congress: () => ({ bills: [['H.R. 4521', 'HR', 'Financial Innovation and Technology Act', 'Referred to the Committee on Financial Services'], ['S. 2281', 'S', 'Energy Permitting Reform Act', 'Placed on Senate Legislative Calendar'], ['H.R. 7024', 'HR', 'Tax Relief for American Families and Workers Act', 'Passed House'], ['S. 1582', 'S', 'Stablecoin Transparency Act', 'Committee hearings held'], ['H.R. 3935', 'HR', 'Securing Growth and Robust Leadership in American Aviation Act', 'Became Public Law']].map(([number, type, title, latestAction], i) => ({ number, type, title, congress: 119, introducedDate: day(40 + i * 9), latestAction, latestActionDate: day(2 + i * 3) })), summaries: [{ billNumber: 'H.R. 4521', title: 'Financial Innovation and Technology Act', text: 'Establishes a framework for digital asset market structure and assigns oversight between regulators.', actionDate: day(3) }], timestamp: new Date().toISOString() }),
  creditSpreadsByTier: () => ({ asOfDate: day(0), tiers: [['IG', 'BAMLC0A0CM', 94, 150], ['BBB', 'BAMLC0A4CBBB', 118, 200], ['HY', 'BAMLH0A0HYM2', 342, 500], ['BB', 'BAMLH0A1HYBB', 221, 350], ['B', 'BAMLH0A2HYB', 356, 550], ['CCC', 'BAMLH0A3HYC', 912, 1300]].map(([name, seriesId, latest, alarmBps]) => { const history = daily('tier' + name, 126, latest / 100, latest / 4000).map(o => ({ ...o, value: +(o.value * 100).toFixed(1) })); return { name, seriesId, latest, deltaBps: +(latest - history.at(-22).value).toFixed(1), alarmBps, history }; }) }),
  yieldInversionEvents: () => [['1978–80', '1978-08-18', '1980-01-01', 16, 'severe', false], ['1988–90', '1988-12-13', '1990-07-01', 19, 'moderate', false], ['1998–2001', '1998-05-26', '2001-03-01', 33, 'moderate', false], ['2005–07', '2005-12-27', '2007-12-01', 23, 'severe', false], ['2019–20', '2019-08-27', '2020-02-01', 6, 'severe', false], ['2022–', '2022-07-05', null, null, 'watch', true]].map(([cycle, invertedDate, recessionDate, leadMonths, severity, active]) => ({ cycle, invertedDate, recessionDate, leadMonths, severity, active })),
  oilPriceLevels: () => ({ spot: 78.4, sma50: 76.9, sma100: 75.2, sma200: 77.8, deathCross: false, swingHigh: 87.7, swingLow: 65.3, referenceLevels: [{ label: 'Supply shock threshold', price: 110, kind: 'resist', note: 'Framework alert' }, { label: 'OPEC+ comfort band top', price: 90, kind: 'resist', note: 'Budget breakevens' }, { label: 'Swing high', price: 87.7, kind: 'resist', note: '' }, { label: 'SPR refill target', price: 72, kind: 'support', note: 'DOE buyback level' }, { label: 'Demand collapse threshold', price: 70, kind: 'bear', note: 'Framework watch' }, { label: 'Swing low', price: 65.3, kind: 'support', note: '' }] }),
  eiaPetroleumInventory: () => ({ asOfDate: day(2), crudeDeltaMbbl: -2.4, priorCrudeDeltaMbbl: 1.1, gasolineDeltaMbbl: -0.9, distillateDeltaMbbl: 0.6, direction: 'draw' }),
  macroCorrelationMatrix: () => { const rows = ['SPX', 'NDX', 'RUT', 'TLT', 'GLD', 'WTI', 'DXY', 'BTC'], cols = ['10Y', 'Real 10Y', 'DXY', 'HY OAS', 'WTI', 'VIX', 'Breakevens']; const values = rows.flatMap(r => cols.map(c => +((rand(r, c) - 0.5) * 1.8).toFixed(2))); return { window: 30, asOfDate: day(0), rows, cols, values, pairs: [['SPX', 'TLT', -0.34], ['SPX', 'VIX', -0.82], ['GLD', 'DXY', -0.58], ['WTI', 'Breakevens', 0.61], ['NDX', 'Real 10Y', -0.47], ['BTC', 'NDX', 0.52]].map(([a, b, correlation]) => ({ a, b, correlation })) }; },
  rateCyclePhase: () => ({ phase: 'CUTTING', effr: 4.33, pricedCuts12M: 3.1, cutsSincePeak: 4, real10Y: 1.82, cpiYoy: 2.9 }),
  sectorMomentumWeights: () => ['XLK', 'XLF', 'XLV', 'XLY', 'XLP', 'XLE', 'XLI', 'XLU', 'XLB', 'XLRE', 'XLC'].map((ticker, i) => { const trailingReturnPct = +((rand(ticker, 'mom') - 0.4) * 9).toFixed(2); return { ticker, name: ticker, weight: +(Math.max(0.2, trailingReturnPct + 5) / 60).toFixed(3), trailingReturnPct }; }),
  regimeRadar: () => { const dims = ['Growth', 'Inflation', 'Liquidity', 'Credit', 'Volatility', 'Sentiment']; const mk = k => dims.map(dimension => ({ dimension, score: +(35 + rand(dimension, k) * 45).toFixed(1), inputs: '{}' })); return { asOfDate: day(0), current: mk('now'), prior: mk('prior') }; },
  dxyLatest: () => ({ asOfDate: day(0), value: 103.8, deltaWoW: -0.42, deltaMoM: 1.15 }),
  usLeadingIndicators: () => ({ asOfDate: month(0), indicators: [['Conference Board LEI', 'USSLIND', 100.9, 101.2, 'down'], ['ISM New Orders', 'NAPMNOI', 49.8, 48.9, 'up'], ['Building Permits', 'PERMIT', 1428, 1452, 'down'], ['Initial Claims (4wk)', 'IC4WSA', 228, 231, 'up'], ['UMich Expectations', 'UMCSENT', 71.2, 69.8, 'up'], ['10Y−FFR Spread', 'T10YFF', -0.12, -0.31, 'up']].map(([name, seriesId, latest, prior, trend]) => ({ name, seriesId, latest, prior, deltaPct: +((latest - prior) / Math.abs(prior) * 100).toFixed(2), trend, latestDate: month(0) })) })
};
const NAMES = Array.from({ length: 8 }, (_, i) => `Member ${String.fromCharCode(65 + i)}`); // fictional demo names
const analyticsFields = {
  filingGaps: () => Array.from({ length: 24 }, (_, i) => { const gap = Math.round(5 + rand('gap', i) * 50); return { source: i % 3 ? 'congress' : 'insider', name: NAMES[i % NAMES.length], ticker: UNDERLYINGS[(i * 7) % 18], transactionDate: day(gap + 10 + i), filingDate: day(10 + i), gapDays: gap, suspicious: gap > 45, isBuy: rand('buy', i) > 0.4, amount: Math.round(15000 + rand('amt', i) * 485000) }; }),
  winRates: () => NAMES.map((name, i) => ({ name, tradeCount: Math.round(12 + rand('tc', i) * 80), winRate30: +(0.4 + rand('w30', i) * 0.35).toFixed(3), winRate60: +(0.42 + rand('w60', i) * 0.33).toFixed(3), winRate90: +(0.45 + rand('w90', i) * 0.3).toFixed(3) })),
  alpha: () => Array.from({ length: 20 }, (_, i) => { const actual = +((rand('ar', i) - 0.35) * 0.4).toFixed(4), expected = +((rand('er', i) - 0.4) * 0.12).toFixed(4); return { name: NAMES[i % NAMES.length], ticker: UNDERLYINGS[(i * 5) % 18], date: day(30 + i * 4), entryPrice: +(50 + rand('ep', i) * 300).toFixed(2), exitPrice: +(50 + rand('xp', i) * 330).toFixed(2), actualReturn: actual, expectedReturn: expected, alpha: +(actual - expected).toFixed(4), holdingDays: Math.round(10 + rand('hd', i) * 120) }; }),
  performanceVsSpy: v => { const n = v.lookbackDays ?? 365, b = walk('basket', n, 1.21, 0.009, { lo: 0.6 }), s = walk('spy', n, 1.14, 0.007, { lo: 0.6 }); return { series: b.map((basket, i) => ({ date: day(n - 1 - i), basket: +(basket / b[0]).toFixed(4), spy: +(s[i] / s[0]).toFixed(4) })), tradeCount: 412, tickerCount: 138, startDate: day(n - 1) }; },
  conflictScores: () => NAMES.map((member, i) => ({ member, tradeCount: Math.round(10 + rand('ct', i) * 90), uniqueTickers: Math.round(5 + rand('ut', i) * 40), conflictScore: +(rand('cs', i) * 100).toFixed(1), flaggedTickers: [{ ticker: UNDERLYINGS[(i * 3) % 18], committee: ['Armed Services', 'Financial Services', 'Energy and Commerce', 'Intelligence'][i % 4] }], riskLevel: ['low', 'medium', 'high'][i % 3] })),
  betas: () => UNDERLYINGS.slice(3, 21).map((ticker, i) => ({ ticker, beta: +(0.6 + rand('beta', ticker) * 1.6).toFixed(2), alpha: +((rand('al', ticker) - 0.45) * 0.3).toFixed(3), r2: +(0.3 + rand('r2', ticker) * 0.6).toFixed(2), dataPoints: 252 }))
};
function financials(ticker) {
  const years = [2019, 2020, 2021, 2022, 2023, 2024], q = 0.6 + rand('q', ticker) * 0.6;
  const series = (k, base) => years.map((year, i) => ({ year, value: +(base * q * (0.9 + 0.04 * i + (rand(k, ticker, year) - 0.5) * 0.08)).toFixed(4) }));
  const roic = series('roic', 0.22).map(r => ({ year: r.year, roic: r.value })), gm = series('gm', 0.72), om = series('om', 0.34), fcf = series('fcf', 0.26);
  return { roic, grossMargin: gm, operatingMargin: om, fcfMargin: fcf, gatekeepers: { roicPasses: roic.slice(-3).every(r => r.roic >= 0.1), fcfPasses: fcf.at(-1).value >= 0.15, fcfMarginLatest: fcf.at(-1).value, grossMarginPasses: gm.every(r => r.value >= 0.8), grossMarginStability: +(1 - (Math.max(...gm.map(r => r.value)) - Math.min(...gm.map(r => r.value)))).toFixed(3) } };
}

// ───────── GraphQL dispatch by selected field ─────────
const has = (q, f) => new RegExp(`\\b${f}\\b`).test(q);
export function resolveGraphql(q, v = {}) {
  const data = {};
  if (/\boptionsFlow\s*\(/.test(q)) data.optionsFlow = { scope: v.expiry ? 'expiry' : 'all', series: flowSeries(v.underlying, v.windowMinutes), byStrike: flowByStrike(v.underlying, v.windowMinutes) };
  // Volume accumulates through the session along the same intraday curve as the flow, so the bars grow
  // and the shape of the day shows in them. This used to be scaled by `Date.now() % 3.6e6`, which reset
  // at the top of every hour: the widget showed option volume falling back to 60% of itself once an
  // hour, which is the one thing a volume bar cannot do.
  //
  // The board is also scaled to this ticker's own session volume rather than left on the teaching
  // chain's arbitrary numbers, so that a reader who checks it against Signed Flow finds the same size
  // of day in both. BAND_SHARE is the part of the volume that lands inside the ±3% of spot on screen.
  if (/\boptionsOhlcVolume\s*\(/.test(q)) {
    const BAND_SHARE = 0.72, proxy = ['SPX', 'SPY', 'QQQ', 'IWM'].includes(v.underlying) ? v.underlying : 'SPY';
    const rows = chainOf(proxy).flatMap(r => [['C', r.callVol], ['P', r.putVol]].map(([right, shape]) =>
      ({ strike: r.strike, right, w: shape * (0.75 + rand(v.underlying, r.strike, right) * 0.5) })));
    const target = flowOf(v.underlying).contracts * SIGNED_SHARE * sessionFraction() * BAND_SHARE;
    const sw = rows.reduce((s, r) => s + r.w, 0);
    data.optionsOhlcVolume = rows.map(r => {
      const volume = Math.round(target * r.w / sw);
      // Prints, not contracts: a busy strike is traded in bigger clips than a quiet one.
      const lot = flowOf(v.underlying).lot * (0.7 + rand(v.underlying, r.strike, r.right, 'lot') * 1.2);
      return { strike: r.strike, right: r.right, volume, count: Math.max(volume > 0 ? 1 : 0, Math.round(volume / lot)) };
    });
  }
  // The outlier strikes come from flowByStrike now. This used to multiply one hard-coded strike —
  // twenty points above spot, always a call — by six, which put the same fake block in the same place
  // on every ticker, every session.
  if (/\btickerFlowProfile\s*\(/.test(q)) data.tickerFlowProfile = flowByStrike(v.underlying, SESSION_MIN).flatMap(r => [['C', r.callBuy, r.callSell, r.callContracts, r.callTradeCount], ['P', r.putBuy, r.putSell, r.putContracts, r.putTradeCount]].map(([right, b, s, c, n]) => ({ strike: r.strike, right, absPremium: b + s, netPremium: b - s, hitCount: n, contracts: c, tradeCount: n }))).filter(r => r.contracts > 0).sort((a, b) => b.absPremium - a.absPremium).slice(0, v.limit ?? 50);
  if (/\bexposureFrames\s*\(/.test(q)) {
    const interval = v.intervalSeconds ?? 60, n = Math.min(v.limit ?? 120, Math.floor((v.windowMinutes ?? 120) * 60 / interval));
    // Desk mode: the heatmap shows the scenario's own recorded history, not a synthetic drift.
    const deskPast = window.__ccDemo.deskMode?.() ? window.__ccDemo.deskHistory.get(String(v.expiry)) : null;
    if (deskPast?.length) {
      const dte = Math.max(0, Math.round((Date.UTC(Math.floor(v.expiry / 1e4), Math.floor(v.expiry / 100) % 100 - 1, v.expiry % 100) - (Date.now() - 144e5)) / 864e5));
      data.exposureFrames = { underlying: v.underlying, expiry: v.expiry, windowMinutes: v.windowMinutes, intervalSeconds: interval, frames: deskPast.slice(-n).map(h => ({
        tsMs: h.tsMs, underlying: v.underlying, expiryYmd: String(v.expiry), dte, spot: h.spot, rfr: 0.04, divYield: null, contractCount: h.anchor.callOi.length,
        strikes: h.anchor.callOi.map((callOI, k) => ({ strike: h.baseStrike + k * h.step, callOI, putOI: h.anchor.putOi[k], callIV: h.anchor.callIv[k], putIV: h.anchor.putIv[k] }))
      })) };
      return data;
    }
    const base = snapshotFrame(v.underlying, Number(v.expiry), true);
    data.exposureFrames = { underlying: v.underlying, expiry: v.expiry, windowMinutes: v.windowMinutes, intervalSeconds: interval, frames: Array.from({ length: n }, (_, i) => { const f = base; const ts = simMs() - (n - 1 - i) * interval * 1000, drift = 1 + 0.003 * Math.sin((ts / 60000) / 25); return { tsMs: ts, underlying: v.underlying, expiryYmd: String(v.expiry), dte: f.dte, spot: +(f.spot * drift).toFixed(2), rfr: 0.04, divYield: null, contractCount: f.strikes.length, strikes: f.strikes.map(s => ({ strike: s.strike, callOI: s.callOI, putOI: s.putOI, callIV: s.callIV, putIV: s.putIV })) }; }) };
  }
  if (/\bmarketFlow\s*\(/.test(q)) data.marketFlow = { windowMinutes: v.windowMinutes, rows: sortRows(marketRows(v.windowMinutes, v.dteBucket), v.sort).slice(0, v.limit ?? 25) };
  if (/\bmarketFlowSeries\s*\(/.test(q)) {
    const tickers = v.marketWide ? UNDERLYINGS : UNDERLYINGS.slice(0, v.limit ?? 12);
    data.marketFlowSeries = { windowMinutes: v.windowMinutes, rows: tickers.flatMap(t => flowSeries(t, v.windowMinutes).map(m => ({ underlying: v.marketWide ? 'MARKET' : t, minute: m.minute, callNet: m.callBuy - m.callSell, putNet: m.putBuy - m.putSell, netPremium: (m.callBuy - m.callSell) - (m.putBuy - m.putSell), absPremium: m.callBuy + m.callSell + m.putBuy + m.putSell, contracts: m.contracts, tradeCount: m.tradeCount }))) };
    if (v.marketWide) { const agg = new Map(); for (const r of data.marketFlowSeries.rows) { const a = agg.get(r.minute) ?? { underlying: 'MARKET', minute: r.minute, callNet: 0, putNet: 0, netPremium: 0, absPremium: 0, contracts: 0, tradeCount: 0 }; for (const k of ['callNet', 'putNet', 'netPremium', 'absPremium', 'contracts', 'tradeCount']) a[k] += r[k]; agg.set(r.minute, a); } data.marketFlowSeries.rows = [...agg.values()]; }
  }
  if (/\bmarketFlowBaseline\s*\(/.test(q)) {
    // The baseline is what this slice of the day is normally worth for that name, and `current` is what
    // was actually measured above. Nothing is forced: the names that come out unusual are the ones whose
    // activity for the session ran hot, and the z-score is arithmetic on the two columns beside it.
    // This used to override `current` for a hard-coded SMCI, PLTR and COIN, which meant the scanner
    // named the same three every session and its z-score was a constant wearing a statistic's clothes.
    const elapsed = Math.max(1, Math.min(sessionElapsed(), v.currentMinutes || sessionElapsed()));
    const windowShare = SHAPE_CUM[sessionIndex(nowMin())] - SHAPE_CUM[Math.max(0, sessionIndex(nowMin() - elapsed))];
    data.marketFlowBaseline = { lookbackDays: v.lookbackDays, currentMinutes: v.currentMinutes, rows: marketRows(v.currentMinutes).map(r => {
      // Scaled by the share of the session that has arrived, or every name reads as quiet before lunch.
      const mean = flowOf(r.underlying).premium * windowShare * (0.92 + rand('base', r.underlying) * 0.16);
      return { underlying: r.underlying, baselineMean: mean, baselineStd: mean * 0.26, current: r.absPremium, sampleCount: v.lookbackDays ?? 60, currentAbsPremium: r.absPremium, currentBuyAgg: r.buyAgg, currentSellAgg: r.sellAgg, currentComplexPremium: r.complexPremium };
    }).slice(0, v.limit ?? 25) };
  }
  if (/\bvolTerm\s*\(/.test(q)) data.volTerm = volTerm(v.ticker);
  if (/\bvolSeries\s*\(/.test(q)) data.volSeries = volSeries(v.ticker, v.tenor, v.cadence);
  if (/\bfinancials\s*\(/.test(q)) data.financials = financials(v.ticker);
  if (/\bmacro\s*\{/.test(q)) {
    data.macro = {};
    for (const [k, fn] of Object.entries(macroFields)) if (has(q, k)) data.macro[k] = fn(v);
    // Aliased real-yield query: `yieldCurve: realYieldCurve`, `yieldCurveSnapshots: realYieldSnapshots`.
    if (has(q, 'realYieldCurve')) data.macro.yieldCurve = macroFields.realYieldCurve();
    if (has(q, 'realYieldSnapshots')) data.macro.yieldCurveSnapshots = macroFields.realYieldSnapshots();
  }
  if (/\banalytics\s*\{/.test(q)) { data.analytics = {}; for (const [k, fn] of Object.entries(analyticsFields)) if (has(q, k)) data.analytics[k] = fn(v); }
  return Object.keys(data).length ? data : null;
}
window.__ccDemo.resolveGraphql = resolveGraphql;
// The flow model, exposed so the numbers behind these widgets can be audited from the console rather
// than taken on trust: __ccDemo.flowModel.flowOf('QQQ') for a ticker's assumptions, .minuteFlow('QQQ', m)
// for one minute, .shape for the intraday curve. Reading only; nothing in the app uses this handle.
window.__ccDemo.flowModel = { flowOf, costOf, minuteFlow, flowSeries, flowByStrike, marketRows, sessionPath, pathReturnPct, shape: SESSION_SHAPE, shapeSum: SHAPE_SUM, sessionIndex, signedShare: SIGNED_SHARE };

// ───────── REST ─────────
route('GET', /^\/api\/market\/index\/candles/, ({ url }) => {
  const sym = url.searchParams.get('symbol') || url.searchParams.get('ticker') || 'SPX', base = spotOf(sym === 'SPX' ? 'SPX' : 'SPY'), now = nowMin(), n = 5 * SESSION_MIN;
  // Today's session is the same narrative the flow is read off, so the two can be compared; the four
  // sessions before it are an ordinary walk into it. Volume follows the intraday curve, which is what
  // makes the opening and closing bars tall and the lunchtime bars short.
  if (isReal(sym) && SESSION.bars) {
    // The underlying for the same session on the same clock, so flow can be read against price and be
    // found agreeing or not. That day QQQ opened 662.63 and closed 678.79, up 2.44%.
    const openMinOfDay = Math.floor(sessionOpenMs / 60000);
    return json({ symbol: sym, candles: SESSION.bars.map(([o, h, l, c, v], i) => {
      const time = (openMinOfDay + i) * 60;
      return { time, ts: time * 1000, open: o, high: h, low: l, close: c, volume: v };
    }), session_date: SESSION.meta.date });
  }
  const prior = walk('candle' + sym, n - SESSION_MIN, base, base * 0.0006);
  const anchor = prior.at(-1) ?? base;
  const today = Array.from({ length: SESSION_MIN }, (_, i) => +(anchor * (1 + pathReturnPct(sym, i) / 100)).toFixed(2));
  const closes = [...prior, ...today];
  return json({ symbol: sym, candles: closes.map((c, i) => { const o = i ? closes[i - 1] : c, w = base * 0.0004 * (0.5 + rand('w', sym, i)); const time = (now - (n - 1 - i)) * 60; const intraday = i >= n - SESSION_MIN ? SESSION_SHAPE[i - (n - SESSION_MIN)] * SESSION_MIN / SHAPE_SUM : 1; return { time, ts: time * 1000, open: o, high: Math.max(o, c) + w, low: Math.min(o, c) - w, close: c, volume: Math.round((1200 + rand('v', i) * 2600) * intraday) }; }), session_date: new Date(simMs()).toISOString().slice(0, 10) });
});
route('GET', /^\/api\/flow\/scraper-status/, () => json({ congress: { status: 'active', lastUpdated: new Date(Date.now() - 3.6e6).toISOString(), secondsAgo: 3600 }, edgar: { status: 'active', lastUpdated: new Date(Date.now() - 1.2e6).toISOString(), secondsAgo: 1200 } }));
// Congressional and SEC Form 4 trades, with fictional member and insider names.
route('GET', /^\/api\/flow\/all/, () => json({
  congress: { trades: Array.from({ length: 48 }, (_, i) => { const low = [1001, 15001, 50001, 100001, 250001][i % 5]; return { member_name: `${NAMES[i % NAMES.length]} (${['D', 'R'][i % 2]})`, ticker: UNDERLYINGS[(i * 7) % 20], asset_name: `${UNDERLYINGS[(i * 7) % 20]} common stock`, transaction_type: rand('ct', i) > 0.4 ? 'Purchase' : 'Sale (Full)', amount_low: low, amount_high: low * 3 - 1, transaction_date: day(14 + i * 2), notification_date: day(3 + i * 2), owner: ['self', 'spouse', 'joint', 'dependent'][i % 4], filing_url: null }; }) },
  insider: { trades: Array.from({ length: 48 }, (_, i) => { const shares = Math.round(500 + rand('sh', i) * 40000), price = +(40 + rand('px', i) * 400).toFixed(2); return { ticker: UNDERLYINGS[(i * 5 + 3) % 20], insider_name: `Insider ${String.fromCharCode(65 + (i % 12))}`, insider_title: ['CEO', 'CFO', 'Director', '10% Owner', 'COO', 'General Counsel'][i % 6], transaction_type: rand('it', i) > 0.55 ? 'P - Purchase' : 'S - Sale', shares: String(shares), price_per_share: String(price), total_value: String(Math.round(shares * price)), transaction_date: day(6 + i), filing_date: day(4 + i), filing_url: null }; }) }
}));
