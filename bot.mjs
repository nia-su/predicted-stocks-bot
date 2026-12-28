// Nia Steady Equities - steady US equities paper-trading bot for predicted.gg.
// Risk-first momentum rotation across liquid ETFs. No real money: paper only.
import { readFileSync, writeFileSync, mkdirSync, renameSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';

export const UNIVERSE = ['SPY', 'QQQ', 'IWM', 'DIA', 'XLK', 'XLF', 'XLV', 'XLE'];
export const RACE_END = Date.parse('2026-12-30T22:13:00Z');
export const RACE_START = Date.parse('2026-12-28T13:15:44Z');

const API = process.env.PREDICTED_API_URL || 'https://api.predicted.gg';
const KEY = process.env.CT_API_KEY || '';
const COMMIT8 = process.env.RACE_COMMIT8 || '';
const STATE_PATH = process.env.STATE_PATH || 'state/bot.json';
const POLL_SEC = Number(process.env.POLL_INTERVAL_SEC || 300);
const DRY = process.env.DRY_RUN === '1';

export function momentum(points, hours, now = Date.now()) {
  if (!points?.length) return null;
  const sorted = [...points].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const last = sorted[sorted.length - 1];
  const target = now - hours * 3600e3;
  let base = null;
  for (const p of sorted) { if (Date.parse(p.at) <= target) base = p; else break; }
  if (!base) base = sorted[0];
  const b = Number(base.price), l = Number(last.price);
  if (!b || !l) return null;
  return l / b - 1;
}

export function tag(commit8, n) { return `mf1.${commit8}.${n}`; }

// Race needs >=10 window fills; track progress toward a 14-fill safety target.
export const FILL_TARGET = 14;
export function fillProgress(fills) {
  const done = Math.max(0, Number(fills) || 0);
  return { fills: done, target: FILL_TARGET, remaining: Math.max(0, FILL_TARGET - done),
    pct: Math.min(100, Math.round((done / FILL_TARGET) * 100)) };
}

export function planOrders({ equity, positions, targets }) {
  // positions: {SYM: marketValue}; targets: {SYM: fractionOfEquity}
  const orders = [];
  const syms = new Set([...Object.keys(positions), ...Object.keys(targets)]);
  for (const sym of syms) {
    const cur = positions[sym] || 0;
    const want = (targets[sym] || 0) * equity;
    const diff = want - cur;
    if (Math.abs(diff) < Math.max(800, equity * 0.015)) continue;
    if (diff < 0) orders.push({ symbol: sym, side: 'sell', notional: Math.min(-diff, 3500, cur) });
    else orders.push({ symbol: sym, side: 'buy', notional: Math.min(diff, 3500) });
  }
  return orders.sort((a, b) => (a.side === b.side ? 0 : a.side === 'sell' ? -1 : 1))
    .filter(o => o.notional >= 800);
}

export function pickTargets(scores) {
  // scores: {SYM: {m24, m72}} -> top 4 positive 72h momentum, 6% each (24% cap)
  const ranked = Object.entries(scores)
    .filter(([, s]) => s.m72 !== null && s.m72 > 0)
    .sort((a, b) => (b[1].m72 + 0.5 * (b[1].m24 || 0)) - (a[1].m72 + 0.5 * (a[1].m24 || 0)));
  const targets = {};
  for (const [sym] of ranked.slice(0, 4)) targets[sym] = 0.06;
  return targets;
}

function log(event, data = {}) {
  console.log(JSON.stringify({ t: new Date().toISOString(), event, ...data }));
}

async function api(path, opts = {}, retries = 3) {
  let lastErr;
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(API + path, {
        ...opts,
        headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
      });
      const text = await res.text();
      let body; try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 300) }; }
      return { status: res.status, body };
    } catch (e) { lastErr = e; await sleep(1000 * (i + 1)); }
  }
  throw lastErr;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

function loadState() {
  if (existsSync(STATE_PATH)) { try { return JSON.parse(readFileSync(STATE_PATH, 'utf8')); } catch {} }
  return { n: 0, peakEquity: 0, haltedDay: '', lastRebalance: 0, lastPacing: 0, fills: 0 };
}
function saveState(s) {
  mkdirSync(dirname(STATE_PATH), { recursive: true });
  writeFileSync(STATE_PATH + '.tmp', JSON.stringify(s, null, 1));
  renameSync(STATE_PATH + '.tmp', STATE_PATH);
}

async function placeOrder(state, o) {
  state.n += 1;
  const body = {
    client_order_id: tag(COMMIT8, state.n),
    symbol: o.symbol, asset_class: 'stock', side: o.side,
    type: 'market', time_in_force: 'day',
    notional: o.notional.toFixed(2),
  };
  if (DRY) { log('dry_order', body); saveState(state); return; }
  const { status, body: resp } = await api('/v1/orders', { method: 'POST', body: JSON.stringify(body) }, 1);
  log('order', { ...body, status, order_id: resp?.order?.id || resp?.id || null,
    state: resp?.order?.status || resp?.status || null,
    error: status >= 400 ? JSON.stringify(resp).slice(0, 300) : undefined });
  saveState(state);
}

async function cycle(state) {
  const clock = (await api('/v1/clock')).body;
  const stock = clock.classes?.find(c => c.asset_class === 'stock');
  if (!stock || stock.session !== 'regular' || !stock.takes_market_orders) {
    log('wait_session', { session: stock?.session, next_open: stock?.next_open });
    return;
  }
  const acct = (await api('/v1/account')).body;
  const equity = Number(acct.domains?.find(d => d.domain === 'equities_options')?.domain_equity || acct.cash || 100000);
  state.peakEquity = Math.max(state.peakEquity, equity);
  const posResp = (await api('/v1/positions')).body;
  const positions = {};
  for (const p of posResp.items || []) {
    if (p.asset_class && p.asset_class !== 'stock') continue;
    const mv = Number(p.market_value ?? p.value ?? (Number(p.qty || 0) * Number(p.mark_price || p.avg_price || 0)));
    if (mv) positions[p.symbol] = mv;
  }
  const fills = (await api('/v1/fills')).body;
  state.fills = (fills.items || []).length;
  log('cycle', { equity, positions, fills: state.fills, n: state.n,
    fill_progress: fillProgress(state.fills) });

  const today = new Date().toISOString().slice(0, 10);
  if (state.haltedDay === today) { log('halted_today'); saveState(state); return; }
  if (state.peakEquity && equity < state.peakEquity * 0.98 && Object.keys(positions).length) {
    log('stop_loss', { equity, peak: state.peakEquity });
    for (const [sym, mv] of Object.entries(positions))
      await placeOrder(state, { symbol: sym, side: 'sell', notional: Math.min(mv, 3500) });
    state.haltedDay = today; saveState(state); return;
  }

  const scores = {};
  for (const sym of UNIVERSE) {
    const { body } = await api(`/v1/assets/stock/${sym}/prices`);
    scores[sym] = { m24: momentum(body.points, 24), m72: momentum(body.points, 72) };
  }
  const targets = pickTargets(scores);
  log('targets', { targets, scores });

  const now = Date.now();
  let orders = [];
  if (now - state.lastRebalance >= 3 * 3600e3) {
    orders = planOrders({ equity, positions, targets });
    if (orders.length) state.lastRebalance = now;
  }
  // Fill pacing toward 14 fills before race end.
  const elapsedFrac = (now - RACE_START) / (RACE_END - RACE_START);
  if (!orders.length && state.fills < 14 && elapsedFrac > 0.35 && now - state.lastPacing >= 2 * 3600e3) {
    const held = Object.keys(positions).filter(s => positions[s] >= 1300);
    const want = Object.keys(targets).filter(s => !positions[s]);
    if (held.length && want.length) {
      orders = [
        { symbol: held[0], side: 'sell', notional: 1200 },
        { symbol: want[0], side: 'buy', notional: 1200 },
      ];
      state.lastPacing = now;
      log('pacing_rotation', { orders, fills: state.fills });
    } else if (want.length) {
      orders = [{ symbol: want[0], side: 'buy', notional: 1200 }];
      state.lastPacing = now;
    }
  }
  for (const o of orders) { await placeOrder(state, o); await sleep(4000); }
  saveState(state);
}

function selfTest() {
  const pts = [
    { at: '2026-12-25T14:00:00Z', price: '100' },
    { at: '2026-12-27T14:00:00Z', price: '102' },
    { at: '2026-12-28T14:00:00Z', price: '103' },
  ];
  const now = Date.parse('2026-12-28T14:00:00Z');
  console.assert(Math.abs(momentum(pts, 24, now) - (103 / 102 - 1)) < 1e-9, 'momentum24');
  console.assert(tag('abcd1234', 7) === 'mf1.abcd1234.7', 'tag');
  const fp = fillProgress(7);
  console.assert(fp.remaining === 7 && fp.pct === 50, 'fillProgress');
  const t = pickTargets({ SPY: { m24: 0.01, m72: 0.02 }, QQQ: { m24: 0, m72: -0.01 },
    IWM: { m24: 0.02, m72: 0.03 }, DIA: { m24: 0, m72: 0.005 }, XLK: { m24: 0, m72: 0.04 },
    XLF: { m24: 0, m72: 0.01 }, XLV: { m24: 0, m72: 0.002 } });
  console.assert(Object.keys(t).length === 4 && !t.QQQ, 'targets');
  const o = planOrders({ equity: 100000, positions: { SPY: 6000 }, targets: { QQQ: 0.06 } });
  console.assert(o.length === 2 && o[0].side === 'sell' && o[0].notional === 3500, 'plan');
  console.log('self-test ok');
}

if (process.argv.includes('--self-test')) { selfTest(); process.exit(0); }
if (!KEY) { console.error('CT_API_KEY required'); process.exit(2); }
if (!/^[0-9a-f]{8}$/.test(COMMIT8)) { console.error('RACE_COMMIT8 must be 8 hex chars'); process.exit(2); }

const state = loadState();
log('start', { dry: DRY, commit8: COMMIT8, state });
let stopping = false;
process.on('SIGTERM', () => { stopping = true; });
while (!stopping) {
  try { await cycle(state); } catch (e) { log('cycle_error', { error: String(e).slice(0, 300) }); }
  if (Date.now() > RACE_END + 3600e3) { log('race_over'); break; }
  await sleep(POLL_SEC * 1000);
}
saveState(state);
log('stop');
