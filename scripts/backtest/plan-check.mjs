// How often does the FAA's morning operations plan come true?
// For each day, takes the last plan issued before 1400 UTC and checks every
// airport it lists as possible / probable / expected against the new ground
// stops and ground delay programs issued there from the plan's issue time until
// 0800 UTC the next day. Also counts the programs at the 15 GAPS hubs that the
// plan did not list. Source: the public ATCSCC advisory database.
//
// Usage: node scripts/backtest/plan-check.mjs 2026-09-25 2026-12-24 /tmp/plan-cache
// Behind a proxy, set NODE_USE_ENV_PROXY=1.
import fs from 'node:fs';
import path from 'node:path';
import { parsePlan } from '../../netlify/lib/plan.mjs';
import { parseAdvisoryList, NEW_PROGRAM, NOT_NEW, isUSFacility } from '../../netlify/lib/feeds.mjs';

const [first, last, cache] = process.argv.slice(2);
if (!cache) { console.error('usage: plan-check.mjs FIRST_DAY LAST_DAY CACHE_FOLDER'); process.exit(1); }
fs.mkdirSync(cache, { recursive: true });
const DAY = 864e5, BASE = 'https://www.fly.faa.gov/adv/';
const HUBS = ['JFK', 'LGA', 'EWR', 'BOS', 'ORD', 'ATL', 'DFW', 'DEN', 'LAX', 'SFO', 'SEA', 'MIA', 'PHL', 'CLT', 'IAH'];
async function page(name, url) {
  const f = path.join(cache, name); if (fs.existsSync(f)) return fs.readFileSync(f, 'latin1');
  for (let k = 0; ; k++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'GAPS-dashboard/2.0 (+https://dashboardrunway.live)' }, signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const t = Buffer.from(await r.arrayBuffer()).toString('latin1'); fs.writeFileSync(f, t, 'latin1'); await new Promise(s => setTimeout(s, 300)); return t;
    } catch (e) { if (k === 2) throw e; await new Promise(s => setTimeout(s, 2000)); }
  }
}
const sentMs = s => { const m = /(\d\d)\/(\d\d)\/(\d\d)\s+(\d\d):(\d\d)/.exec(s); return m ? Date.UTC(2000 + +m[3], +m[1] - 1, +m[2], +m[4], +m[5]) : NaN; };
const days = []; for (let d = Date.parse(first); d <= Date.parse(last) + DAY; d += DAY) days.push(new Date(d).toISOString().slice(0, 10));
const rows = {}, plans = {}, skipped = [];
async function load(day) {
  const html = await page(`list-${day}.html`, `${BASE}adv_list?whichAdvisories=ATCSCC&advisoryCategory=NotAll&date=${day}&gStop=true&_gStop=on&gDelay=true&_gDelay=on&_airflow=on&_ctop=on&_route=on&other=true&_other=on`);
  rows[day] = parseAdvisoryList(html);
  if (day > last) return; // the extra day only supplies programs before 0800 UTC
  const c = rows[day].filter(r => /^OPERATIONS PLAN/i.test(r.title) && sentMs(r.sent) < Date.parse(day) + 14 * 3600e3 && sentMs(r.sent) >= Date.parse(day) + 9 * 3600e3).sort((a, b) => sentMs(b.sent) - sentMs(a.sent))[0];
  if (!c) { skipped.push(day + ' no morning plan'); return; }
  const [y, m, d] = day.split('-');
  try { plans[day] = parsePlan(await page(`plan-${day}.html`, `${BASE}adv_otherdis?adv_date=${m}${d}${y}&advn=${+c.n}`)); } catch (e) { skipped.push(day + ' ' + e.message); }
}
const queue = [...days]; await Promise.all([1, 2, 3].map(async () => { while (queue.length) await load(queue.shift()); }));

const by = {}, hub = { programsAirportDays: 0, listed: 0, notListed: 0, quietNotListed: 0 };
const like = l => (by[l] ||= { listed: 0, followed: 0 });
for (const day of Object.keys(plans).sort()) {
  const p = plans[day], from = Date.parse(p.issued), to = Date.parse(day) + 32 * 3600e3, next = new Date(Date.parse(day) + DAY).toISOString().slice(0, 10);
  const hit = new Set([...rows[day], ...(rows[next] || [])].filter(r => { const T = r.title.toUpperCase(), t = sentMs(r.sent); return NEW_PROGRAM.test(T) && !NOT_NEW.test(T) && isUSFacility(r.facility) && t >= from && t < to; }).map(r => r.facility.split('/')[0].trim()));
  const best = {}; const R = { possible: 1, probable: 2, expected: 3 };
  for (const x of p.terminalPlanned) if (x.likelihood && /GROUND|DELAY PROGRAM/.test(x.text)) for (const a of x.airports) if (!best[a] || R[x.likelihood] > R[best[a]]) best[a] = x.likelihood;
  for (const [a, l] of Object.entries(best)) { const b = like(l); b.listed++; if (hit.has(a)) b.followed++; }
  const active = new Set(p.terminalActive.flatMap(x => x.airports)); // already running: not a forecast either way
  for (const a of HUBS) { if (active.has(a) && !best[a]) continue; if (hit.has(a)) { hub.programsAirportDays++; best[a] ? hub.listed++ : hub.notListed++; } else if (!best[a]) hub.quietNotListed++; }
}
const out = { source: 'FAA ATCSCC advisory database', first, last, days: Object.keys(plans).length, skipped: skipped.sort(),
  method: 'Last plan issued 0900-1400 UTC each day; a listing counts as followed when a new ground stop or ground delay program was issued at that airport from the plan until 0800 UTC the next day.',
  byLikelihood: by, hubs: { count: HUBS.length, ...hub } };
fs.writeFileSync(new URL('../../public/data/plan-check.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
console.log(JSON.stringify(out, null, 1));
