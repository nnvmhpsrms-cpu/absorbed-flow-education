// Demo backend for the embedded widgets.
// Runs entirely in the page: every fetch, XHR and WebSocket the compiled app makes is answered here
// with simulated data. Nothing leaves the browser (the embed page's CSP also blocks outside hosts).
import { syntheticChain, impliedVol, exposures, total, walls, gammaFlip, rng, greeks } from './lib/options-math.mjs';

const log = (...a) => { if (window.__ccDebug) console.log('[demo]', ...a); };
const unhandled = new Set();
const ymd = d => d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
const today = () => ymd(new Date(Date.now() - 4 * 3600e3));
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// ───────── Simulated market: a replayed session that loops ─────────
// oi scales the teaching chain's open interest to realistic sizes for each underlying.
const TICKERS = { SPX: { spot: 5800, step: 5, width: 150, oi: 0.015 }, SPXW: { spot: 5800, step: 5, width: 150, oi: 0.015 }, SPY: { spot: 579, step: 1, width: 15, oi: 0.25 }, QQQ: { spot: 485, step: 1, width: 15, oi: 0.25 }, NDX: { spot: 20150, step: 25, width: 750, oi: 0.004 }, IWM: { spot: 224, step: 1, width: 12, oi: 0.3 } };
const start = Date.now();
export const clock = () => (Date.now() - start) / 1000; // seconds since the embed loaded
export function spotOf(ticker) {
  if (deskMode() && deskSpot != null) return deskSpot;
  const base = (TICKERS[ticker] ?? TICKERS.SPX).spot, t = clock();
  return +(base * (1 + 0.0022 * Math.sin(t / 23) + 0.0012 * Math.sin(t / 7.3) - 0.0009 * Math.sin(t / 51))).toFixed(2);
}

// ───────── Desk mode: frames posted in by the scenario terminal ─────────
// The parent owns the model (src/lib/desk/options.mjs) and posts one frame per expiry as the replay runs, so the
// widgets and the rest of the terminal can never disagree. History accumulates here for the heatmap.
export const deskMode = () => !!window.__ccDesk;
// The scenario's clock, driven by the parent and interpolated between messages so animations stay smooth.
let deskNowMs = 0, deskNowAt = 0;
const deskClock = () => (deskNowMs ? deskNowMs + (performance.now() - deskNowAt) : RealDate.now());
const RealDate = Date;
if (deskMode()) {
  const Shim = class extends RealDate {
    constructor(...args) { if (args.length === 0) super(deskClock()); else super(...args); }
    static now() { return Math.round(deskClock()); }
  };
  Shim.parse = RealDate.parse; Shim.UTC = RealDate.UTC;
  window.Date = Shim;
}
const deskFrames = new Map(); // expiryYmd -> frame
const deskHistory = new Map(); // expiryYmd -> [{tsMs, spot, strikes}]
let deskSpot = null, deskTs = 0, deskSeq = 0;
const deskSockets = new Set();
let deskReady = null, deskReadyResolve = null;
const waitForDesk = () => {
  if (deskFrames.size) return Promise.resolve();
  if (!deskReady) deskReady = new Promise(r => { deskReadyResolve = r; setTimeout(r, 4000); });
  return deskReady;
};
window.addEventListener('message', event => {
  const m = event.data;
  if (!m || typeof m !== 'object') return;
  // READINESS, ASKED FOR RATHER THAN ANNOUNCED ONCE.
  //
  // This module posts 'cc-embed-ready' when it evaluates, which is a single shot: if the parent's
  // listener is not attached yet — and on an expiry change it is reattaching while this document is
  // booting — that message lands on nobody and the widgets never receive a frame. The parent now also
  // pings, and a ping is answered with the same message, so the handshake completes whichever side
  // gets there first.
  if (m.type === 'desk-hello') {
    try { parent !== window && parent.postMessage({ type: 'cc-embed-ready', desk: window.__ccDesk ?? null, boot: window.__ccBoot ?? null }, '*'); } catch {}
    return;
  }
  if (m.type === 'desk-reset') { deskFrames.clear(); deskHistory.clear(); deskSeq = 0; return; }
  if (m.type !== 'desk-frames') return;
  // CONTEXT GATE. A frame carries the scenario it was computed for. This document was booted for one
  // specific scenario (?desk=), so anything addressed to a different one is not ours to render —
  // during a switch both documents are briefly alive and both are listening on the same window.
  if (m.desk != null && window.__ccDesk != null && String(m.desk) !== String(window.__ccDesk)) return;
  if (m.boot != null && window.__ccBoot != null && String(m.boot) !== String(window.__ccBoot)) return;
  deskSpot = m.spot; deskTs = m.tsMs || RealDate.now(); deskSeq++;
  if (m.tsMs) { deskNowMs = m.tsMs; deskNowAt = performance.now(); }
  for (const frame of m.frames) {
    deskFrames.set(String(frame.expiryYmd), frame);
    if (m.record) {
      const list = deskHistory.get(String(frame.expiryYmd)) ?? [];
      list.push({ tsMs: deskTs, spot: frame.spot, anchor: frame.anchor, baseStrike: frame.baseStrike, step: frame.step });
      while (list.length > 180) list.shift();
      deskHistory.set(String(frame.expiryYmd), list);
    }
  }
  deskReadyResolve?.();
  for (const socket of deskSockets) socket.pushDesk();
});
const deskFrame = expiry => deskFrames.get(String(expiry)) ?? null;

const chains = new Map();
export function chainOf(ticker) {
  if (!chains.has(ticker)) {
    const cfg = TICKERS[ticker] ?? TICKERS.SPX, scale = cfg.step;
    // Re-use the teaching chain shape, stretched onto this ticker's strike grid.
    const unit = syntheticChain({ spot: 485, width: Math.round(cfg.width / cfg.step), seed: ticker.length * 7 });
    chains.set(ticker, unit.map(r => ({ strike: cfg.spot + (r.strike - 485) * scale, callOi: Math.round(r.callOi * cfg.oi), putOi: Math.round(r.putOi * cfg.oi), callVol: Math.round(r.callVol * cfg.oi), putVol: Math.round(r.putVol * cfg.oi) })));
  }
  return chains.get(ticker);
}
const hoursToClose = () => Math.max(0.25, 6.5 - (clock() / 60) % 6.5);

function edgeFrame(ticker, expiry, light = false) {
  if (deskMode()) { const f = deskFrame(expiry); if (f) return f; }
  const chain = chainOf(ticker), spot = spotOf(ticker), cfg = TICKERS[ticker] ?? TICKERS.SPX;
  const isToday = expiry === today(), T = (isToday ? hoursToClose() / 24 : Math.max(1, (Date.UTC(Math.floor(expiry / 1e4), Math.floor(expiry / 100) % 100 - 1, expiry % 100) - Date.now()) / 864e5)) / 365;
  const rand = rng(Math.floor(clock() / 2));
  const wobble = r => Math.round(r * (1 + (rand() - 0.5) * 0.004));
  const iv = chain.map(r => +impliedVol({ K: r.strike, S: spot, T }).toFixed(4));
  const rows = chain.map(r => ({ ...r, callOi: wobble(r.callOi), putOi: wobble(r.putOi) }));
  const g = exposures({ chain: rows, spot, T, kind: 'GEX' });
  const t = k => (light ? 0 : total(exposures({ chain: rows, spot, T, kind: k })));
  const { callWall, putWall } = walls(g);
  const flip = light ? null : gammaFlip({ chain: rows, spot, T });
  return {
    ticker, expiryYmd: expiry, isDelta: false, spot, baseStrike: chain[0].strike, step: cfg.step,
    anchor: { callOi: rows.map(r => r.callOi), putOi: rows.map(r => r.putOi), callIv: iv, putIv: iv },
    totals: { gex_total: total(g), dex_total: t('DEX'), cex_total: t('CEX'), tex_total: t('TEX'), vex_total: t('VEX'), call_oi_total: rows.reduce((s, r) => s + r.callOi, 0), put_oi_total: rows.reduce((s, r) => s + r.putOi, 0), call_vol_total: rows.reduce((s, r) => s + r.callVol, 0), put_vol_total: rows.reduce((s, r) => s + r.putVol, 0), call_gex_total: g.reduce((s, r) => s + r.call, 0), put_gex_total: g.reduce((s, r) => s + r.put, 0), call_iv_oi_weighted: 0.17, put_iv_oi_weighted: 0.21 },
    levels: { call_wall: callWall, put_wall: putWall, flip, flip_status: flip == null ? 'insufficient_data' : 'ok', flip_grid_width_pct: 5 }
  };
}

// Snapshot format (what /api/options/:ticker/snapshot returns per expiry).
export function snapshotFrame(ticker, expiry, light = false) {
  const e = edgeFrame(ticker, expiry, light), a = e.anchor;
  if (deskMode() && e.desk) {
    const strikes = a.callOi.map((callOI, i) => ({ strike: e.baseStrike + i * e.step, callOI, putOI: a.putOi[i], callIV: a.callIv[i], putIV: a.putIv[i], callVolume: e.volume.call[i], putVolume: e.volume.put[i], callGex: e.gex.call[i], putGex: e.gex.put[i] }));
    return { ts_ms: deskTs || Date.now(), underlying: ticker, expiry_ymd: String(expiry), dte: e.dte ?? 0, spot: e.spot, rfr: 0.04, divYield: null, convention: 'naive', contract_count: strikes.length, strikes, totals: e.totals, levels: e.levels };
  }
  const T = Math.max(0.5, dteOf(expiry) + 0.3) / 365;
  // callGex/putGex follow the app's convention (gamma × OI × S² × 100); Dealer Γ Flow reads them.
  const strikes = a.callOi.map((callOI, i) => { const K = e.baseStrike + i * e.step, g = greeks({ S: e.spot, K, T, iv: a.callIv[i], right: 'C' }).gamma, scale = e.spot * e.spot * 100; return { strike: K, callOI, putOI: a.putOi[i], callIV: a.callIv[i], putIV: a.putIv[i], callVolume: Math.round(callOI * 0.4), putVolume: Math.round(a.putOi[i] * 0.45), callGex: g * callOI * scale, putGex: -g * a.putOi[i] * scale }; });
  return { ts_ms: Date.now(), underlying: ticker, expiry_ymd: String(expiry), dte: dteOf(expiry), spot: e.spot, rfr: 0.04, divYield: null, convention: 'naive', contract_count: strikes.length, strikes, totals: e.totals, levels: e.levels };
}
const dteOf = expiry => (deskMode() && deskFrame(expiry)?.dte != null) ? deskFrame(expiry).dte : Math.max(0, Math.round((Date.UTC(Math.floor(expiry / 1e4), Math.floor(expiry / 100) % 100 - 1, expiry % 100) - Date.UTC(Math.floor(today() / 1e4), Math.floor(today() / 100) % 100 - 1, today() % 100)) / 864e5));
export function expiries() {
  if (deskMode() && window.__ccDeskExpiries?.length) return window.__ccDeskExpiries.map(Number);
  const out = new Set(), d = new Date(Date.now() - 4 * 3600e3);
  for (let i = 0, n = 0; n < 11 && i < 30; i++) { const x = new Date(d.getTime() + i * 864e5); if (x.getUTCDay() % 6) { out.add(ymd(x)); n++; } }
  for (let m = 0; m < 4; m++) { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + m, 1)); const fri = (5 - x.getUTCDay() + 7) % 7 + 15; const third = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), 1 + fri)); if (ymd(third) >= today()) out.add(ymd(third)); }
  return [...out].sort();
}

// ───────── REST + GraphQL routes (extended per widget) ─────────
export const routes = [];
export const graphql = {};
const route = (method, pattern, handler) => routes.push({ method, pattern, handler });

route('POST', /^\/api\/ws-token$/, () => json({ token: 'demo', ws_url: 'wss://demo.invalid/edge' }));
route('POST', /^\/api\/tickers\/heartbeat$/, () => json({ ok: true }));
route('GET', /^\/api\/options\/([A-Z]+)\/snapshot$/, async ({ match }) => {
  if (deskMode()) await waitForDesk();
  const ticker = match[1] === 'SPXW' ? 'SPX' : match[1], list = expiries();
  return json({ underlying: ticker, all_expiries: list.map(e => ({ ymd: String(e), dte: dteOf(e) })), expiries: Object.fromEntries(list.slice(0, 10).map((e, i) => [String(e), snapshotFrame(ticker, e, i > 1)])) });
});
route('GET', /^\/api\/tickers\/universe/, () => json({ tickers: Object.keys(TICKERS).map(symbol => ({ symbol, name: symbol })) }));

async function handleFetch(url, init) {
  const u = new URL(url, location.origin), method = (init.method || 'GET').toUpperCase();
  let body = init.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch {} }
  // urql sends queries as GET /graphql?query=…&variables=…
  if (!body && u.searchParams.has('query')) { let variables = {}; try { variables = JSON.parse(u.searchParams.get('variables') || '{}'); } catch {} body = { query: u.searchParams.get('query'), variables, operationName: u.searchParams.get('operationName') }; }
  // Automatic persisted queries: the first request carries only a hash. Answering "not found" makes the
  // client resend the full query text, which the resolver can read.
  const extensions = body?.extensions ?? (() => { try { return JSON.parse(u.searchParams.get('extensions') || 'null'); } catch { return null; } })();
  if (u.pathname.endsWith('/graphql') && !body?.query && extensions?.persistedQuery) {
    return json({ errors: [{ message: 'PersistedQueryNotFound', extensions: { code: 'PERSISTED_QUERY_NOT_FOUND' } }] });
  }
  if (body && typeof body.query === 'string' && window.__ccDemo.resolveGraphql) {
    const data = window.__ccDemo.resolveGraphql(body.query, body.variables ?? {});
    if (data) return json({ data });
  }
  for (const r of routes) { const m = u.pathname.match(r.pattern); if (m && r.method === method) return r.handler({ url: u, match: m, body }); }
  const key = `${method} ${u.pathname}${body?.operationName ? ' ' + body.operationName : ''}`;
  if (!unhandled.has(key)) { unhandled.add(key); console.warn('[demo] unhandled', key, body?.variables ?? ''); }
  return json(body?.operationName ? { data: null } : {});
}

// ───────── Install the in-page network ─────────
const realFetch = window.fetch.bind(window);
window.fetch = (input, init = {}) => {
  const url = input instanceof Request ? input.url : String(input);
  const u = new URL(url, location.origin);
  if (u.origin === location.origin && (u.pathname.startsWith('/cc/') || u.pathname.startsWith('/_astro/'))) return realFetch(input, init);
  if (input instanceof Request && !init.body) return input.text().then(b => handleFetch(url, { method: input.method, body: b }));
  return handleFetch(url, init);
};
window.XMLHttpRequest = class DemoXHR extends EventTarget {
  open(method, url) { this.method = method; this.url = url; this.readyState = 1; }
  setRequestHeader() {} abort() {}
  send() { log('xhr blocked', this.url); setTimeout(() => { this.readyState = 4; this.status = 0; this.onerror?.(new Event('error')); this.dispatchEvent(new Event('error')); this.onloadend?.(new Event('loadend')); }, 5); }
};
window.EventSource = class { constructor(u) { log('eventsource blocked', u); } close() {} addEventListener() {} };

const NO_STREAM = new Set(['dealer-gamma-flow']);
class DemoSocket extends EventTarget {
  static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
  CONNECTING = 0; OPEN = 1; CLOSING = 2; CLOSED = 3;
  constructor(url) {
    super(); this.url = String(url); this.readyState = 0; this.binaryType = 'blob'; this.timers = [];
    this.kind = this.url.includes('demo.invalid/edge') ? 'edge' : /reverb|pusher|\/app\//.test(this.url) ? 'pusher' : 'other';
    log('socket', this.kind, this.url);
    setTimeout(() => { this.readyState = 1; this.emit('open'); if (this.kind === 'pusher') this.push({ event: 'pusher:connection_established', data: JSON.stringify({ socket_id: '1.1', activity_timeout: 120 }) }); }, 20);
  }
  emit(type, data) { const e = type === 'message' ? new MessageEvent('message', { data }) : new Event(type); this[`on${type}`]?.(e); this.dispatchEvent(e); }
  push(obj) { if (this.readyState === 1) this.emit('message', JSON.stringify(obj)); }
  send(raw) {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    log('socket send', this.kind, raw.slice(0, 200));
    if (this.kind === 'edge') {
      if (msg.action === 'hello') setTimeout(() => this.push({ type: 'hello_ack', server_id: 1, sub: 'demo' }), 10);
      if (msg.action === 'sub' || msg.action === 'resync') for (const t of msg.tuples ?? [{ ticker: msg.ticker, expiry: msg.expiry }]) this.stream(t);
    }
    if (this.kind === 'pusher') {
      if (msg.event === 'pusher:subscribe') setTimeout(() => this.push({ event: 'pusher_internal:subscription_succeeded', channel: msg.data.channel, data: '{}' }), 10);
      if (msg.event === 'pusher:ping') this.push({ event: 'pusher:pong', data: '{}' });
      window.__ccPusher?.(this, msg);
    }
  }
  pushDesk() {
    for (const t of this.subs ?? []) { const f = deskFrame(t.expiry); if (f) { window.__ccPushed = (window.__ccPushed ?? 0) + 1; this.push({ type: 'demo_frame', frame: f }); } }
  }
  stream({ ticker, expiry }) {
    // Dealer Γ Flow needs per-strike callGex/putGex, which only the REST snapshot carries (stream frames drop them).
    if (NO_STREAM.has(window.__ccWidget)) return;
    const key = `${ticker}|${expiry}`;
    if (deskMode()) {
      this.subs = this.subs ?? [];
      if (!this.subs.some(t => t.expiry === expiry)) this.subs.push({ ticker, expiry });
      deskSockets.add(this);
      this.pushDesk();
      return;
    }
    if (this.timers.some(t => t.key === key)) return;
    const tick = () => { try { this.push({ type: 'demo_frame', frame: edgeFrame(ticker, expiry) }); } catch (e) { console.error('[demo] frame failed', e); } };
    tick();
    this.timers.push({ key, id: setInterval(tick, 1500) });
  }
  close() { this.timers.forEach(t => clearInterval(t.id)); deskSockets.delete(this); this.readyState = 3; this.emit('close'); }
}
window.WebSocket = DemoSocket;
window.__ccDemo = { routes, graphql, route, json, spotOf, chainOf, clock, unhandled, snapshotFrame, expiries, deskMode, deskHistory, deskSeq: () => deskSeq, deskSockets: () => [...deskSockets].map(x => (x.subs ?? []).map(t => t.ticker + '|' + t.expiry).join(',')) };
// Let the parent know the backend is listening, so it can post the first frames immediately.
try { parent !== window && parent.postMessage({ type: 'cc-embed-ready', desk: window.__ccDesk ?? null, boot: window.__ccBoot ?? null }, '*'); } catch {}
