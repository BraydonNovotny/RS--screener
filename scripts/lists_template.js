// HTML renderer for /lists/ (extracted from the old TradingView-desktop scraper, unchanged layout)
module.exports = function render(lists, updated, NEAR_ADR) {
  const colorVar = { huge: 'var(--huge)', big: 'var(--big)', ll: 'var(--ll)' };
  const card = (title, sub, arr, color, showPct, mark, above) => `
<section class="card" style="--c:${color}">
  <h2>${title} <span class="n">${arr.length}</span></h2><p class="sub">${sub}</p>
  <ul>${arr.map((r) => `<li${mark ? ` style="--o:${colorVar[r.cat]}"` : ''}><a href="https://www.tradingview.com/chart/?symbol=${encodeURIComponent(r.sym)}" target="_blank" rel="noopener"><b>${r.t}</b> <i>--&gt;</i> ${r.rs} RS${showPct ? ` <em>${above ? (Number.isFinite(r.uadr) ? (r.uadr >= 0 ? "+" : "") + r.uadr.toFixed(2) + " ADR" : "") : Number.isFinite(r.dadr) ? r.dadr.toFixed(2) + " ADR" : r.pct.toFixed(2) + "%"}</em>` : ''}</a></li>`).join('') || '<li class="none">none right now</li>'}</ul>
</section>`;
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Daily Screener Lists</title>
<style>
:root{--bg:#0b0e14;--panel:#131722;--border:#232838;--text:#e6e9ef;--sub:#8b93a7;--huge:#f5c518;--big:#4f8cff;--ll:#ff5c5c;--top:#2ecc71}
@media (prefers-color-scheme: light){:root{--bg:#f5f6f8;--panel:#fff;--border:#e2e5eb;--text:#1a1d24;--sub:#666e7d;--huge:#c99a00;--big:#2b6be0;--ll:#d93a3a;--top:#1b9e55}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;padding:24px 16px 48px}
header{margin-bottom:20px}h1{margin:0 0 4px;font-size:22px}header p{margin:0;color:var(--sub);font-size:13px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:14px;margin-bottom:14px}
.card{background:var(--panel);border:1px solid var(--border);border-top:3px solid var(--c);border-radius:8px;padding:14px 14px 10px;min-width:0}
.card h2{margin:0;font-size:15px;color:var(--c)}.n{color:var(--sub);font-weight:400;font-size:13px;margin-left:4px}
.sub{margin:2px 0 10px;color:var(--sub);font-size:12px}ul{list-style:none;margin:0;padding:0}
li{border-left:3px solid var(--o,var(--c));padding:3px 0 3px 8px;margin:2px 0;font-variant-numeric:tabular-nums;font-size:14px}
li a{color:var(--c);text-decoration:none;display:block}li a:hover{text-decoration:underline}li i{color:var(--sub);font-style:normal}li em{color:var(--sub);font-style:normal;font-size:12px;margin-left:4px}.none{color:var(--sub);border-left-color:transparent}
.legend{display:flex;gap:14px;flex-wrap:wrap;font-size:12px;color:var(--sub);margin-top:10px}.legend span:before{content:"";display:inline-block;width:10px;height:10px;border-radius:2px;background:var(--k);margin-right:5px}
</style></head><body>
<header><h1>Daily Screener Lists</h1><p>Updated ${updated} · auto-updates every weekday after the close · RS = RS Rating (computed from daily closes) · bands = daily 20,2 Bollinger · close = today's close</p>
<div class="legend"><span style="--k:var(--huge)">Huge companies</span><span style="--k:var(--big)">Big movers</span><span style="--k:var(--ll)">Liquid leaders</span><span style="--k:var(--top)">Top RS</span></div></header>
<div class="grid">
${card('Huge companies', 'Huge companys screen', lists.huge, 'var(--huge)')}
${card('Big movers', 'BIG movers screen, minus names already in Huge', lists.big, 'var(--big)')}
${card('Liquid leaders', 'Liquid Leaders screens 1–6, minus names already above', lists.ll, 'var(--ll)')}
</div><div class="grid">
${card('Top RS names', 'RS 70+, all lists', lists.top, 'var(--top)', false, true)}
${card('Lower band names', 'close below daily lower band, sorted by RS', lists.band, 'var(--top)', true, true)}
${card('Upper band names', `close above, or within ${NEAR_ADR} ADR below, the daily upper band, sorted by RS`, lists.above, 'var(--top)', true, true, true)}
${card('Near lower band', `close within ${NEAR_ADR} ADR above daily lower band, sorted by RS`, lists.near, 'var(--top)', true, true)}
</div></body></html>`;

  return html;
};
