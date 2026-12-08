// exit 0 if the /lists/ page is due for a rebuild (a settled trading session not yet published), else exit 1. No network.
const fs = require('fs'); const path = require('path');
const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour12: false, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
const today = `${p.year}-${p.month}-${p.day}`; const hour = (+p.hour % 24) + +p.minute / 60;
const rd = (f) => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'lists', f), 'utf8')); } catch (e) { return {}; } };
let d = new Date(today + 'T12:00:00Z');
const wk = (x) => ![0, 6].includes(x.getUTCDay());
if (!(wk(d) && hour >= 13.5)) { do { d = new Date(d.getTime() - 86400000); } while (!wk(d)); } // most recent weekday session that should be final
const expected = d.toISOString().slice(0, 10);
const data = rd('data.json'), st = rd('state.json');
const due = !(data.session >= expected) && st.settledCheck !== today;
console.log(`expected ${expected}, published ${data.session}, settledCheck ${st.settledCheck} -> ${due ? 'DUE' : 'not due'}`);
process.exit(due ? 0 : 1);
