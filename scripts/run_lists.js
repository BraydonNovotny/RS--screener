// Builds https://braydonnovotny.github.io/RS--screener/lists/ with NO TradingView Desktop and NO PC:
//  - screen membership: the 8 saved TV screens (scripts/screens.json) -> TV public scanner (index membership + EMAs) + Yahoo OHLCV (ADR%, volumes)
//  - RS: "RS Rating History (Fred match)" score from Yahoo daily closes (0.4*P63+0.2*P126+0.2*P189+0.2*P252 vs SPX),
//        mapped to 1-99 with a percentile ladder computed from the whole US common-stock universe (see LADDER_Q)
//  - bands/ADR: daily BB(20,2) + prior-14-bar ADR from Yahoo
// Self-gating: only publishes once per trading session, only after the close has settled. Safe to run any time.
const fs = require('fs');
const path = require('path');
const render = require('./lists_template');
const SCREENS = require('./screens.json');

const REPO = path.join(__dirname, '..');
const OUT_DIR = path.join(REPO, 'lists');
const NEAR_ADR = 0.5;
const SETTLE_PT = 13.5; // decimal PT hour after which today's daily bar is treated as final
// ladder percentile positions (fit to 24 days of real TradingView RS values; see rsx/fit*.js). Level order: 99,90,70,50,30,10,1
const LADDER_Q = [98.55, 87.13, 62.63, 43.5, 24.3, 6.2, 1.35];
const GROUPS = { huge: ['Huge companys'], big: ['BIG movers'], ll: ['LIQUID LEADERS (normal)', 'LIQUID LEADERS 2', 'LIQUID LEADERS 3', 'LIQUID LEADERS 4', 'LIQUID LEADERS 5', 'Liquid Leaders 6'] };
const log = (m) => console.log(`[${new Date().toISOString()}] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

function ptNow() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour12: false, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: (+p.hour % 24) + +p.minute / 60, weekday: p.weekday };
}

async function getJson(url, opt = {}, tries = 4) {
  let err;
  for (let a = 0; a < tries; a++) {
    try {
      const r = await fetch(url, opt);
      if (r.status === 404) return null;
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } catch (e) { err = e; await sleep(1500 * (a + 1) ** 2); }
  }
  throw err;
}

const scanBody = (extra, columns) => JSON.stringify({ options: { lang: 'en' }, markets: ['america'], columns, sort: { sortBy: 'market_cap_basic', sortOrder: 'desc' }, range: [0, 8000], ...extra });
const scanHdr = { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0' };
async function scan(extra, columns) {
  const j = await getJson('https://scanner.tradingview.com/america/scan', { method: 'POST', headers: scanHdr, body: scanBody(extra, columns) });
  return j.data.map((x) => { const o = { sym: x.s, t: x.s.split(':').pop() }; columns.forEach((c, i) => { o[c] = x.d[i]; }); return o; });
}

async function yahoo(t, range) {
  const y = t.replace('.', '-');
  const j = await getJson(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(y)}?interval=1d&range=${range}`, { headers: { 'user-agent': 'Mozilla/5.0' } });
  const q = j && j.chart && j.chart.result && j.chart.result[0];
  if (!q || !q.timestamp) return null;
  const x = q.indicators.quote[0]; const bars = [];
  const m = q.meta || {}; const last = q.timestamp.length - 1;
  q.timestamp.forEach((ts, i) => { if (i === last && x.close[i] == null && m.regularMarketPrice != null && new Date(ts * 1000).toISOString().slice(0, 10) === new Date(m.regularMarketTime * 1000).toISOString().slice(0, 10)) { x.close[i] = m.regularMarketPrice; x.high[i] = m.regularMarketDayHigh != null ? m.regularMarketDayHigh : m.regularMarketPrice; x.low[i] = m.regularMarketDayLow != null ? m.regularMarketDayLow : m.regularMarketPrice; x.volume[i] = x.volume[i] || m.regularMarketVolume || 0; } // Yahoo leaves today's bar empty after hours - use the final quote
    if (x.close[i] != null && x.high[i] != null && x.low[i] != null) bars.push({ d: new Date(ts * 1000).toISOString().slice(0, 10), h: x.high[i], l: x.low[i], c: x.close[i], v: x.volume[i] || 0 }); });
  return bars;
}
// The real 7-level ladder (99/90/70/50/30/10/1) that the TradingView RS indicator reads: 7 distinct values in Fred6725/rs-log RSRATING.csv
async function fredLadder() {
  try {
    const r = await fetch('https://raw.githubusercontent.com/Fred6725/rs-log/main/output/RSRATING.csv?t=' + Date.now());
    if (!r.ok) return null;
    const v = []; for (const line of (await r.text()).split('\n')) { const x = parseFloat(line.split(',')[4]); if (x > 0 && !v.includes(x)) v.push(x); }
    const l = v.slice(-7); // newest 7 distinct
    return l.length === 7 && l.every((x, i) => i === 0 || x < l[i - 1]) ? l : null;
  } catch (e) { return null; }
}
async function pool(items, n, fn) {
  let i = 0, done = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const it = items[i++]; try { await fn(it); } catch (e) { /* counted as missing */ } if (++done % 1000 === 0) log(`  ${done}/${items.length}`); } }));
}

// ---------- RS rating (port of the Pine indicator) ----------
function wScore(cl) { const n = cl.length, c = cl[n - 1]; const g = (k) => (n - 1 - k >= 0 ? cl[n - 1 - k] : cl[0]); return 0.4 * c / g(63) + 0.2 * c / g(126) + 0.2 * c / g(189) + 0.2 * c / g(252); }
function fAttr(score, tall, small, rUp, rDn, weight) {
  let sum = score + (score - small) * weight; if (sum > tall - 1) sum = tall - 1;
  const k1 = small / rDn, k2 = (tall - 1) / rUp, k3 = (k1 - k2) / (tall - 1 - small);
  let r = sum / (k1 - k3 * (score - small)); if (r > rUp) r = rUp; if (r < rDn) r = rDn; return r;
}
function rating(s, L) {
  const [L99, L90, L70, L50, L30, L10, L1] = L;
  if (s >= L99) return 99; if (s <= L1) return 1;
  if (s >= L90) return fAttr(s, L99, L90, 98, 90, 0.33);
  if (s >= L70) return fAttr(s, L90, L70, 89, 70, 2.1);
  if (s >= L50) return fAttr(s, L70, L50, 69, 50, 0);
  if (s >= L30) return fAttr(s, L50, L30, 49, 30, 0);
  if (s >= L10) return fAttr(s, L30, L10, 29, 10, 0);
  return fAttr(s, L10, L1, 9, 2, 0);
}
const quantiles = (sorted, qs) => qs.map((p) => { const k = p / 100 * (sorted.length - 1), lo = Math.floor(k); return sorted[lo] + (sorted[Math.min(lo + 1, sorted.length - 1)] - sorted[lo]) * (k - lo); });

(async () => {
  const now = ptNow();
  const isWeekday = !['Sat', 'Sun'].includes(now.weekday);
  const prev = (() => { try { return JSON.parse(fs.readFileSync(path.join(OUT_DIR, 'data.json'), 'utf8')); } catch (e) { return {}; } })();
  const force = process.argv.includes('--force');

  // ---- which session should be published? latest completed trading session per Yahoo's SPX series ----
  const spxBars = await yahoo('^GSPC', '2y');
  if (!spxBars || spxBars.length < 260) throw new Error('could not load SPX history');
  let spx = spxBars;
  if (spx[spx.length - 1].d === now.date && isWeekday && now.hour < SETTLE_PT) spx = spx.slice(0, -1); // today's bar not final yet
  const D = spx[spx.length - 1].d;
  if (prev.session === D && !force) { log(`session ${D} already published - nothing to do`); fs.mkdirSync(OUT_DIR, { recursive: true }); if (!isWeekday || now.hour >= SETTLE_PT) fs.writeFileSync(path.join(OUT_DIR, 'state.json'), JSON.stringify({ settledCheck: now.date, session: D })); return; }
  log(`building lists for session ${D}`);

  // ---- candidate screen members (TV scanner: index membership + EMAs) ----
  const cand = {}; // ticker -> row
  const perScreen = {};
  for (const [cat, names] of Object.entries(GROUPS)) for (const n of names) {
    const spec = SCREENS[n];
    const rows = await scan({ filter: [{ left: 'close', operation: 'egreater', right: spec.price * 0.9 }], symbols: { query: { types: [] }, tickers: [], symbolset: spec.index } }, ['name', 'close', 'EMA50', 'EMA200']);
    perScreen[n] = rows; for (const r of rows) cand[r.t] = cand[r.t] || r;
    log(`${n}: ${rows.length} index-members above price floor`);
  }
  // ---- universe for the RS ladder: all US primary-listed common stocks ----
  const uni = await scan({ filter: [{ left: 'close', operation: 'egreater', right: 1 }, { left: 'is_primary', operation: 'equal', right: true }, { left: 'type', operation: 'equal', right: 'stock' }, { left: 'typespecs', operation: 'has', right: ['common'] }], symbols: { query: { types: [] }, tickers: [] } }, ['name', 'close']);
  log(`ladder universe: ${uni.length}`);
  const all = new Map(); for (const r of uni) all.set(r.t, r); for (const t of Object.keys(cand)) if (!all.has(t)) all.set(t, cand[t]);

  // ---- Yahoo OHLCV for everyone ----
  const bars = {};
  await pool([...all.keys()], 10, async (t) => { const b = await yahoo(t, '2y'); if (b && b.length) bars[t] = b; });
  log(`yahoo bars: ${Object.keys(bars).length}/${all.size}`);
  const upTo = (b) => { let n = b.length; while (n > 0 && b[n - 1].d > D) n--; return b.slice(0, n); };

  // ---- scores + ladder ----
  // TradingView's RS Hist indicator compares each stock (through session D) with the S&P as of the PREVIOUS session (its SP:SPX series is one bar behind
  // outside the live session; verified on all five plots of KLAC and CSCO). Mirror that so the numbers match the chart.
  const wI = wScore(spx.slice(0, -1).map((b) => b.c)); // TV RS Hist blue plot divides by the S&P one session BEHIND the stock bar; checked 2026-12-17: 83/83 names matched TV raw score+rating with this lag (and KLAC/CSCO/RBLX on 12-16)
  const score = {}; const series = {};
  for (const [t, b0] of Object.entries(bars)) { const b = upTo(b0); if (b.length < 30 || b[b.length - 1].d !== D) continue; series[t] = b; score[t] = wScore(b.map((x) => x.c)) / wI * 100; }
  let ladder; const sc = Object.values(score).sort((a, b) => a - b);
  let lsrc = 'fred'; ladder = await fredLadder();
  if (!ladder) { lsrc = 'estimated'; log('WARNING real ladder unavailable - falling back'); }
  if (ladder) { /* real RS ladder from Fred6725/rs-log (same source the TradingView RS indicator reads) */ }
  else if (sc.length >= 3500) ladder = quantiles(sc, LADDER_Q);
  else if (prev.ladder && prev.ladder.length === 7) { ladder = prev.ladder; log(`WARNING only ${sc.length} scored tickers - reusing previous ladder`); }
  else throw new Error(`only ${sc.length} scored tickers and no previous ladder`);
  log(`ladder source ${lsrc}; scored ${sc.length}; ladder ${ladder.map((x) => x.toFixed(1)).join('/')}`);

  // ---- apply the 8 screens ----
  const passes = (spec, r, y) => {
    const c = y[y.length - 1].c; if (!(c >= spec.price)) return false; // session close from Yahoo (scanner close can include pre-market)
    if (spec.adrPct != null && !(mean(y.slice(-14).map((b) => b.h - b.l)) / y[y.length - 1].c * 100 >= spec.adrPct)) return false;
    if (spec.vol10D != null && !(mean(y.slice(-10).map((b) => b.v)) > spec.vol10D)) return false;
    if (spec.vol30D != null && !(mean(y.slice(-30).map((b) => b.v)) > spec.vol30D)) return false;
    if (spec.vol60D != null && !(mean(y.slice(-60).map((b) => b.v)) > spec.vol60D)) return false;
    if (spec.dollarVol30 != null && !(mean(y.slice(-30).map((b) => b.c * b.v)) > spec.dollarVol30)) return false;
    if (spec.ema50 && !(r.EMA50 <= c)) return false; if (spec.ema200 && !(r.EMA200 <= c)) return false;
    return true;
  };
  const cats = {};
  for (const [cat, names] of Object.entries(GROUPS)) { const seen = new Set(); cats[cat] = [];
    for (const n of names) for (const r of perScreen[n]) { const y = series[r.t]; if (!y || seen.has(r.t)) continue; if (passes(SCREENS[n], r, y)) { seen.add(r.t); cats[cat].push(r); } } }
  { const taken = new Set(cats.huge.map((r) => r.t)); for (const k of ['big', 'll']) { cats[k] = cats[k].filter((r) => !taken.has(r.t)); cats[k].forEach((r) => taken.add(r.t)); } }
  if (cats.huge.length < 20) throw new Error('Huge list suspiciously small (' + cats.huge.length + '), aborting');

  // ---- per-name row data ----
  const rowFor = (cat) => (r) => {
    const y = series[r.t]; const n = y.length; const last = y[n - 1];
    const cl = last.c, lo = last.l, hi = last.h;
    const c20 = y.slice(-20).map((b) => b.c); const m = mean(c20); const sd = Math.sqrt(c20.reduce((a, x) => a + (x - m) ** 2, 0) / 20); const lw = m - 2 * sd, up = m + 2 * sd;
    const rg = []; for (let i = n - 2; i >= 0 && rg.length < 14; i--) rg.push(y[i].h - y[i].l); const adr = rg.length === 14 ? mean(rg) : NaN;
    const rs = Math.round(rating(score[r.t], ladder));
    return { sym: r.sym, t: r.t, cat, rs, lo, cl, lw, hi, up, adr, uadr: (cl - up) / adr, pct: (cl - lw) / lw * 100, dadr: (cl - lw) / adr, ok: [cl, lw, rs].every(Number.isFinite) };
  };
  const rows = [...cats.huge.map(rowFor('huge')), ...cats.big.map(rowFor('big')), ...cats.ll.map(rowFor('ll'))];
  const bad = rows.filter((r) => !r.ok);
  if (bad.length) throw new Error('incomplete data: ' + bad.map((b) => b.t).join(','));
  const seenT = new Set(); const good = []; for (const r of rows) if (!seenT.has(r.t)) { seenT.add(r.t); good.push(r); }
  const byRs = (a) => [...a].sort((x, y) => y.rs - x.rs);
  const lists = {
    huge: byRs(rows.filter((r) => r.cat === 'huge')), big: byRs(rows.filter((r) => r.cat === 'big')), ll: byRs(rows.filter((r) => r.cat === 'll')),
    top: byRs(good.filter((r) => r.rs >= 70)), band: byRs(good.filter((r) => r.cl < r.lw)),
    above: byRs(good.filter((r) => Number.isFinite(r.uadr) && r.uadr >= -NEAR_ADR)),
    near: byRs(good.filter((r) => r.cl >= r.lw && Number.isFinite(r.dadr) && r.dadr <= NEAR_ADR)),
  };
  const updated = new Date().toLocaleString('en-US', { timeZone: 'America/Los_Angeles', dateStyle: 'medium', timeStyle: 'short' }) + ' PT';

  // keep the main RS screener universe in sync (HUGE / BIG / LL tiers)
  try {
    const tiers = { HUGE: cats.huge.map((r) => r.t), BIG: cats.big.map((r) => r.t), LL: cats.ll.map((r) => r.t) };
    const universe = [...new Set([...tiers.HUGE, ...tiers.BIG, ...tiers.LL])];
    if (universe.length >= 40) fs.writeFileSync(path.join(REPO, 'rs_universe.json'), JSON.stringify({ last_updated: new Date().toISOString(), tiers, universe }, null, 2) + '\n');
  } catch (e) { log('universe sync failed: ' + e.message); }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'index.html'), render(lists, updated, NEAR_ADR));
  fs.writeFileSync(path.join(OUT_DIR, 'data.json'), JSON.stringify({ updated, session: D, ladder, source: 'github-actions: yahoo + tv scanner', lists }, null, 1));
  if (!isWeekday || now.hour >= SETTLE_PT) fs.writeFileSync(path.join(OUT_DIR, 'state.json'), JSON.stringify({ settledCheck: now.date, session: D })); else fs.writeFileSync(path.join(OUT_DIR, 'state.json'), JSON.stringify({ session: D }));
  log(`built ${D}: huge ${lists.huge.length} big ${lists.big.length} ll ${lists.ll.length} top ${lists.top.length} band ${lists.band.length} near ${lists.near.length}`);
})().catch((e) => { console.error('FAILED: ' + e.stack); process.exit(1); });
