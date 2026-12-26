// GAPS operations view. Reads the same snapshot as the main page (/api/live).
// Plan text is shown in the FAA's own words; a feed that is down says so.
'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const HOUR = 3600e3, SPAN = 18;
const two = n => String(n).padStart(2, '0');
// "0300Z" today, "27/0300Z" on another day
const zulu = t => { const d = new Date(t); if (t == null || isNaN(d)) return '--'; const s = two(d.getUTCHours()) + two(d.getUTCMinutes()) + 'Z'; return d.toISOString().slice(0, 10) === new Date().toISOString().slice(0, 10) ? s : two(d.getUTCDate()) + '/' + s; };
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const mins = m => !Number.isFinite(m) ? null : m >= 60 ? Math.floor(m / 60) + 'h' + two(m % 60) : m + ' min';

let SNAP = null, ERR = null, ALL = false, LIST = [];
const MAX_AGE = { plan: 30, faaEvents: 30, faa: 25, usWx: 90, usHubWx: 90, faaAdvisories: 30 };
const feed = k => (SNAP && SNAP.feeds && SNAP.feeds[k]) || null;
const live = k => { const f = feed(k); return f && f.data && Date.now() - Date.parse(f.fetchedAt) <= MAX_AGE[k] * 60e3 ? f.data : null; };

const CENTERS = { ZAB: 'Albuquerque', ZAN: 'Anchorage', ZAU: 'Chicago', ZBW: 'Boston', ZDC: 'Washington', ZDV: 'Denver', ZFW: 'Fort Worth', ZHU: 'Houston', ZID: 'Indianapolis', ZJX: 'Jacksonville', ZKC: 'Kansas City', ZLA: 'Los Angeles', ZLC: 'Salt Lake', ZMA: 'Miami', ZME: 'Memphis', ZMP: 'Minneapolis', ZNY: 'New York', ZOA: 'Oakland', ZOB: 'Cleveland', ZSE: 'Seattle', ZSU: 'San Juan', ZTL: 'Atlanta' };
// Approach controls the plan names, with the larger airports each one serves.
const TRACONS = { N90: ['New York', ['JFK', 'LGA', 'EWR', 'TEB', 'HPN']], PCT: ['Potomac', ['DCA', 'IAD', 'BWI']], SCT: ['Southern California', ['LAX', 'SAN']], NCT: ['Northern California', ['SFO']], D10: ['Dallas-Fort Worth', ['DFW', 'DAL']], I90: ['Houston', ['IAH', 'HOU']], C90: ['Chicago', ['ORD', 'MDW']], A80: ['Atlanta', ['ATL']], A90: ['Boston', ['BOS']], L30: ['Las Vegas', ['LAS']], P50: ['Phoenix', ['PHX']], S46: ['Seattle', ['SEA']], S56: ['Salt Lake City', ['SLC']], M98: ['Minneapolis', ['MSP']], D21: ['Detroit', ['DTW']], D01: ['Denver', ['DEN']] };
const facility = code => CENTERS[code] ? CENTERS[code] + ' Center' : TRACONS[code] ? TRACONS[code][0] + ' approach' : null;
const covers = (code, ap) => code === ap || !!(TRACONS[code] && TRACONS[code][1].includes(ap));

// ---------------------------------------------------------------- airports to watch
const LEVEL = { active: 4, expected: 3, probable: 2, possible: 1 };
const CAT = { VFR: 0, MVFR: 1, IFR: 2, LIFR: 3 };
const isTerminal = x => x.airports.length && /GROUND|DELAY PROGRAM/.test(x.text);
function hoursOf(W, iata) { // worst condition per hour from now, prevailing or temporary
  const t = W && W.airports[iata] && W.airports[iata].taf; if (!t) return null;
  const start = Math.floor(Date.now() / HOUR) * HOUR, skip = Math.round((start - Date.parse(W.from)) / HOUR);
  return Array.from({ length: SPAN }, (_, i) => { const h = t.hours[i + skip]; if (!h || !h[0]) return null; const [cat, wx, gust, alt, altWx] = h;
    return { cat: alt && CAT[alt] > CAT[cat] ? alt : cat, temp: !!(alt && CAT[alt] > CAT[cat]), ts: /TS/.test(wx + ' ' + altWx), wx: [wx, altWx].filter(Boolean).join(' / '), gust }; });
}
function buildWatch() {
  const P = live('plan'), F = live('faa'), E = live('faaEvents'), W = live('usWx'), O = live('usHubWx') && live('faaAdvisories') && SNAP.scores && SNAP.scores.airports, now = Date.now();
  const rows = {}, row = a => (rows[a] ||= { a, bars: [], why: [], faa: false, rank: 0 });
  const end = now + SPAN * HOUR;
  if (F) {
    for (const p of F.groundStops) { const e = E && E.stops[p.airport], r = row(p.airport); r.faa = true; r.rank += 100; r.bars.push({ level: 'active', to: e && e.end ? Date.parse(e.end) : now + HOUR, label: 'Ground stop' });
      r.why.push(['FAA', `<b>Ground stop</b>${p.reason ? ', ' + esc(p.reason) : ''}${e && e.end ? `, until ${zulu(e.end)}` : p.endTime ? `, until ${esc(p.endTime)}` : ''}${e && e.extend ? `. Chance of extension: ${e.extend}` : ''}`]); }
    for (const p of F.groundDelays) { const e = E && E.delays[p.airport], r = row(p.airport); r.faa = true; r.rank += 80 + Math.min(20, (p.avgMin || 0) / 10); r.bars.push({ level: 'active', to: e && e.end ? Date.parse(e.end) : now + HOUR, label: 'Ground delay program' });
      r.why.push(['FAA', `<b>Ground delay program</b>${mins(p.avgMin) ? ', average ' + mins(p.avgMin) : ''}${mins(p.maxMin) ? ', max ' + mins(p.maxMin) : ''}${p.reason ? ', ' + esc(p.reason) : ''}${e && e.end ? `, until ${zulu(e.end)}` : ''}`]); }
    for (const p of F.arrDepDelays) { const r = row(p.airport), l = p.legs[0] || {}; r.faa = true; r.rank += 40; r.why.push(['FAA', `<b>${esc(l.type || 'Airport')} delays</b>${mins(l.minMin) ? ` ${mins(l.minMin)} to ${mins(l.maxMin)}` : ''}${l.trend ? ', ' + esc(l.trend.toLowerCase()) : ''}${p.reason ? ', ' + esc(p.reason) : ''}`]); }
    for (const c of F.closures.filter(c => c.full)) { const r = row(c.airport); r.faa = true; r.rank += 100; r.why.push(['FAA', '<b>Airport closed</b>']); }
  }
  if (P) {
    for (const x of P.terminalPlanned.filter(isTerminal)) { const from = x.from ? Date.parse(x.from) : now, to = x.until ? Date.parse(x.until) : end; if (to <= now) continue;
      for (const a of x.airports) { const r = row(a), l = x.likelihood || 'possible'; r.faa = true; r.rank += 10 * LEVEL[l] + (from < now + 6 * HOUR ? 6 : 0); r.bars.push({ level: l, from, to, label: x.raw });
        r.why.push(['Plan', `<b>${esc(x.text.replace(/^\S+\s+/, '').replace(/\s*(POSSIBLE|PROBABLE|EXPECTED).*$/, '').toLowerCase().replace(/^./, c => c.toUpperCase()).replace(/afp/, 'AFP'))} ${esc(l)}</b> ${x.until && !x.from ? 'until ' + zulu(x.until) : 'after ' + zulu(x.from)}`]); } }
    for (const c of P.terminalConstraints) for (const a of c.places) if (/^[A-Z]{3}$/.test(a) && !CENTERS[a] && !TRACONS[a]) { const r = row(a); r.faa = true; r.rank += 4; }
  }
  if (W) for (const a of W.core30) { const h = hoursOf(W, a); if (h && h.some(x => x && (CAT[x.cat] >= 2 || x.ts || x.gust >= 35))) row(a); }
  if (O) for (const [a, o] of Object.entries(O)) if (o.score10 >= 8) row(a);
  for (const r of Object.values(rows)) {
    const A = W && W.airports[r.a], h = hoursOf(W, r.a), o = O && O[r.a]; r.hours = h; r.now = A && A.now; r.taf = A && A.taf; r.out = o || null;
    if (P) {
      const cs = P.terminalConstraints.filter(c => c.places.some(p => covers(p, r.a))); if (cs.length) { r.faa = true; r.why.push(['Plan', 'Constraint: ' + esc(cs.map(c => c.cause.toLowerCase()).join(', '))]); }
      for (const s of P.staffing) if (!(s.until && Date.parse(s.until) <= now) && covers(s.text.split(' ')[0], r.a)) { r.rank += 12; r.why.push(['Plan', `<b>Staffing trigger</b> ${esc(s.text)}${s.from && Date.parse(s.from) > now ? ' from ' + zulu(s.from) : ''}${s.until ? ' until ' + zulu(s.until) : ''}`]); }
      for (const c of P.runways) if (c.places.includes(r.a)) { r.rank += 3; r.why.push(['Plan', esc(c.cause)]); }
    }
    if (h) { const bad = h.findIndex(x => x && (CAT[x.cat] >= 2 || x.ts || x.gust >= 35)); if (bad >= 0) { const s = h.filter(x => x), worst = s.reduce((m, x) => CAT[x.cat] > CAT[m] ? x.cat : m, 'VFR'), g = Math.max(...s.map(x => x.gust || 0));
      r.wxRisk = true; r.rank += 5 + CAT[worst] * 2 + (s.some(x => x.ts) ? 5 : 0);
      r.why.push(['TAF', `${[worst !== 'VFR' ? worst : '', s.some(x => x.ts) ? 'thunderstorms' : '', g >= 25 ? `gusts ${g} kt` : ''].filter(Boolean).join(', ')} from ${bad === 0 ? 'now' : zulu(Math.floor(now / HOUR) * HOUR + bad * HOUR)}`]); } }
    const cfg = E && E.configs.find(c => c.airport === r.a); if (cfg) r.why.push(['FAA', `Landing ${esc(cfg.arr)}, departing ${esc(cfg.dep || '?')}${cfg.rate != null ? `, arrival rate ${cfg.rate}/h` : ''} (set ${zulu(cfg.at)})`]);
    if (E && E.deicing.some(d => d.airport === r.a)) r.why.push(['FAA', 'Deicing in progress']);
    if (o && o.score10 >= 8) r.rank += 6;
    r.gap = !!P && !!F && !r.faa;
  }
  return Object.values(rows).sort((x, y) => y.rank - x.rank || x.a.localeCompare(y.a));
}
function strip(r) {
  const now = Date.now(), start = Math.floor(now / HOUR) * HOUR, end = start + SPAN * HOUR, X = t => Math.max(0, Math.min(100, (t - start) / (end - start) * 100));
  const lanes = []; // overlapping bars go on separate lines
  for (const b of r.bars.slice().sort((a, c) => LEVEL[c.level] - LEVEL[a.level])) { const a = X(b.from || now), z = X(b.to); if (z <= a) continue; const lane = lanes.find(l => l.every(q => z <= q.a || a >= q.z)); const item = { a, z, b }; lane ? lane.push(item) : lanes.push([item]); }
  const bars = (lanes.length ? lanes : [[]]).map(l => `<div class="lane">${l.map(q => `<i class="pb ${q.b.level}" style="left:${q.a}%;width:${q.z - q.a}%" title="${esc(q.b.label)}"></i>`).join('')}</div>`).join('');
  const wx = r.hours ? r.hours.map((h, i) => h ? `<i class="wx-${h.cat}" title="${zulu(start + i * HOUR)} ${h.cat}${h.temp ? ' at times' : ''}${h.wx ? ' ' + esc(h.wx) : ''}${h.gust ? ' G' + h.gust : ''}">${h.ts ? 'T' : h.cat === 'VFR' ? '' : h.cat[0]}</i>` : '<i class="wx-none"></i>').join('') : '';
  return `<div class="strip" role="img" aria-label="${esc(r.a)}: ${esc(r.bars.map(b => b.label).join('; ') || 'no FAA program listed')}. Forecast: ${r.hours ? esc(['LIFR', 'IFR', 'MVFR', 'VFR'].filter(c => r.hours.some(h => h && h.cat === c)).join(', ')) : 'none available'}.">${bars}${wx ? `<div class="wxrow">${wx}</div>` : '<div class="sub">No TAF</div>'}</div>`;
}
function axis() {
  const start = Math.floor(Date.now() / HOUR) * HOUR;
  return `<div class="axis" aria-hidden="true">${Array.from({ length: SPAN }, (_, i) => `<span>${i % 3 === 0 ? two(new Date(start + i * HOUR).getUTCHours()) + 'Z' : ''}</span>`).join('')}</div>`;
}
function renderWatch() {
  const el = $('watch'), more = $('watchMore');
  if (!SNAP) { el.innerHTML = `<p class="empty">${ERR ? 'Cannot reach the GAPS data server. Retrying every 2 minutes.' : 'Loading live data…'}</p>`; return; }
  LIST = buildWatch();
  const N = window.matchMedia('(max-width:640px)').matches ? 5 : 10, shown = ALL ? LIST : LIST.slice(0, N); more.hidden = LIST.length <= N; more.textContent = ALL ? `Show the first ${N}` : `Show all ${LIST.length} airports`;
  const lost = [['plan', 'the FAA operations plan'], ['faa', 'FAA NAS Status'], ['usWx', 'airport forecasts']].filter(([k]) => !live(k)).map(x => x[1]);
  el.innerHTML = (lost.length ? `<p class="opwarn">Incomplete: no current data from ${lost.join(' or ')}.</p>` : '') + (LIST.length ? `<div class="wl"><div class="wr wh"><span>Airport</span><div>${axis()}</div><span>Why it is listed</span><span class="num">Chance of a new program, 3 h</span></div>${shown.map(r => `<div class="wr"><div class="wa"><b>${esc(r.a)}</b>${r.now ? `<small title="${esc(r.now.raw)}">${esc(r.now.cat || '?')} now${r.now.kt != null ? `<span class="cm">, </span><br>${r.now.dir != null && r.now.dir !== 'VRB' ? String(r.now.dir).padStart(3, '0') : 'VRB'}/${two(r.now.kt)}${r.now.gust ? 'G' + r.now.gust : ''} kt` : ''}</small>` : ''}</div>
    <div>${strip(r)}</div>
    <div class="why">${r.gap ? '<span class="pill gap">Not in FAA plan</span>' : ''}<ul>${r.why.map(([s, t]) => `<li><em>${s}</em><span>${t}</span></li>`).join('')}</ul></div>
    <div class="num">${r.out ? `<b>${r.out.p < 0.01 ? '<1' : Math.round(r.out.p * 100)}%</b><small>score ${r.out.score10} of 10</small>` : '<small>Not modeled</small>'}</div></div>`).join('')}</div>` : lost.length ? '' : '<p class="empty">Nothing stands out: no FAA programs in effect or planned, and no poor weather in the Core 30 forecasts.</p>');
}

// ---------------------------------------------------------------- summary
function facts() {
  const P = live('plan'), F = live('faa'), W = live('usWx'), O = live('usHubWx') && live('faaAdvisories') && SNAP.scores && SNAP.scores.outlook, now = Date.now();
  const cur = x => !(x.until && Date.parse(x.until) <= now);
  const c30 = W ? W.core30.map(a => W.airports[a] && W.airports[a].now).filter(m => m && now - Date.parse(m.at) < 2 * HOUR) : null;
  return { P, F, W, O, c30,
    stops: F && F.groundStops, gdps: F && F.groundDelays, afps: F && F.airspaceFlows,
    planned: P && [...new Set(P.terminalPlanned.filter(isTerminal).filter(cur).flatMap(x => x.airports))], likely: P && [...new Set(P.terminalPlanned.filter(isTerminal).filter(cur).filter(x => x.likelihood && x.likelihood !== 'possible').flatMap(x => x.airports))],
    staff: P && P.staffing.filter(cur), afpPlan: P && P.afpPlanned.filter(cur), gaps: LIST.filter(r => r.gap).map(r => r.a) };
}
const names = (l, n = 6) => l.slice(0, n).join(', ') + (l.length > n ? ` and ${l.length - n} more` : '');
function sentences(x) {
  const s = [];
  if (x.F) { const g = [...x.stops.map(p => `${p.airport} ground stop`), ...x.gdps.map(p => `${p.airport} delay program${mins(p.avgMin) ? ' averaging ' + mins(p.avgMin) : ''}`)]; s.push(g.length ? `In effect: ${names(g)}.` : 'No ground stops or ground delay programs are in effect.'); }
  if (x.P) {
    s.push(x.planned.length ? `The FAA plan lists possible programs at ${plural(x.planned.length, 'airport')}${x.likely.length ? `, rated probable or expected at ${names(x.likely)}` : ''}.` : 'The FAA plan lists no further terminal programs.');
    if (x.staff.length) s.push(`${plural(x.staff.length, 'staffing trigger')}: ${names(x.staff.map(t => t.text))}.`);
  }
  if (x.gaps.length) s.push(`Worth a look but not in the plan: ${names(x.gaps)}.`);
  return s;
}
function renderSummary() {
  if (!SNAP) { $('sumLine').textContent = ERR ? 'Cannot reach the GAPS data server. Retrying every 2 minutes.' : 'Loading live data…'; return; }
  const x = facts(), n = l => (l ? l.length : null);
  $('sumLine').textContent = sentences(x).join(' ') || 'Live FAA data is unavailable right now. See the source table below.';
  const tile = (label, v, small, line) => `<div class="kpi${v == null ? ' nodata' : ''}"><span class="kl">${label}</span><span class="kval">${v == null ? '--' : v}${v != null && small ? `<small>${small}</small>` : ''}</span><span class="kd">${v == null ? 'No live data right now' : line}</span></div>`;
  const low = x.c30 && x.c30.filter(m => m.cat && m.cat !== 'VFR');
  $('kpis').innerHTML = [
    tile('Programs in effect', x.F ? n(x.stops) + n(x.gdps) : null, '', x.F ? `${plural(n(x.stops), 'ground stop')}, ${plural(n(x.gdps), 'delay program')}` : ''),
    tile('Airports in the plan', n(x.planned), '', x.P ? (x.likely.length ? `${x.likely.length} rated probable or expected` : 'None above "possible"') : ''),
    tile('Staffing triggers', n(x.staff), '', x.P ? (x.staff.length ? [...new Set(x.staff.map(t => t.text.split(' ')[0]))].map(esc).join(', ') : x.P.staffing.length ? `${x.P.staffing.length} in this plan, all ended` : 'None listed') : ''),
    tile('Airspace flow programs', n(x.afps), ' active', x.P ? `${x.afpPlan.length} more planned` : 'Plan unavailable'),
    tile('Core 30 below VFR', x.c30 && x.c30.length ? low.length : null, x.c30 ? ` of ${x.c30.length}` : '', low && low.length ? names(low.map(m => m.raw.replace(/^(METAR|SPECI)\s+/, '').slice(1, 4)), 5) : 'All reporting VFR'),
    tile('GAPS 3-hour outlook', x.O ? Math.round(x.O.p3big * 100) + '%' : null, '', x.O ? `chance of 3 or more new programs. Usual for this hour: ${Math.round(x.O.typical * 100)}%` : ''),
  ].join('');
}

// ---------------------------------------------------------------- plan panels
const none = t => `<p class="empty">${t}</p>`;
const when = x => { const now = Date.now(); return x.from && x.until ? `${zulu(x.from)} to ${zulu(x.until)}` : x.until ? 'until ' + zulu(x.until) : x.from ? (Date.parse(x.from) <= now ? 'since ' : 'after ') + zulu(x.from) : ''; };
const lines = l => `<ul class="ol">${l.map(x => `<li><span class="mono">${when(x)}</span><span>${esc(x.text.replace(/_/g, ' '))}</span></li>`).join('')}</ul>`;
function renderPlan() {
  const P = live('plan'), now = Date.now(), cur = x => !(x.until && Date.parse(x.until) <= now);
  const ids = ['notes', 'changes', 'staffing', 'enroute', 'runways', 'launches'];
  if (!P) { ids.forEach(i => { $(i).innerHTML = none(SNAP || ERR ? 'The FAA operations plan could not be read. <a href="https://www.fly.faa.gov/adv/adv_spt">Open it at the FAA</a>.' : 'Loading…'); }); return; }
  $('notes').innerHTML = `<p class="sub">FAA advisory ${esc(P.number || '')}, issued ${zulu(P.issued)}. Next planning webinar ${zulu(P.nextWebinar)}.</p>${P.notes.map(p => `<blockquote>${esc(p)}</blockquote>`).join('') || none('No notes in this plan.')}`;
  const C = P.changes;
  $('changes').innerHTML = !C ? none('The earlier plan could not be read.') : `<p class="sub">Compared with advisory ${esc(C.number || '')}, issued ${zulu(C.since)}.</p>` + (C.items.length ? `<ul class="ol chg">${C.items.map(c => `<li class="${c.change === 'dropped' || c.change === 'lowered' ? 'drop' : 'add'}"><span>${c.change[0].toUpperCase() + c.change.slice(1)}</span><span>${esc(c.list.join(', '))}<small>${esc(c.group)}</small></span></li>`).join('')}</ul>` : none('No change to staffing triggers, terminal programs or airspace flow programs.'));
  const st = P.staffing.filter(cur);
  $('staffing').innerHTML = st.length ? `<ul class="ol">${st.map(x => { const f = facility(x.text.split(' ')[0]); return `<li><span class="mono">${when(x)}</span><span>${esc(x.text)}${f ? `<small>${esc(f)}</small>` : ''}</span></li>`; }).join('')}</ul><p class="def">A staffing trigger is the FAA's alert that a facility may run short of controllers. It does not always lead to delays.</p>` : none(P.staffing.length ? `None still in force. ${plural(P.staffing.length, 'trigger')} in this plan ${P.staffing.length === 1 ? 'has' : 'have'} ended: ${esc(P.staffing.map(x => x.text).join(', '))}.` : 'None listed in the current plan.');
  const act = P.enRouteActive.filter(cur), pl = P.enRoutePlanned.filter(cur), A = [...P.afpActive, ...P.afpPlanned].filter(cur);
  $('enroute').innerHTML = `<h3>Constraints</h3>${P.enRouteConstraints.length ? `<ul class="ol">${P.enRouteConstraints.map(c => `<li><span class="mono">${esc(c.places.join(' ') || 'NAS')}</span><span>${esc(c.cause)}</span></li>`).join('')}</ul>` : none('None listed.')}<h3>Airspace flow programs</h3>${A.length ? lines(A) : none('None listed.')}<h3>Planned routes</h3>${pl.length ? lines(pl.slice(0, 6)) + (pl.length > 6 ? `<details><summary>${pl.length - 6} more planned</summary>${lines(pl.slice(6))}</details>` : '') : none('None listed.')}${act.length ? `<details><summary>${plural(act.length, 'route')} or restrictions active now</summary>${lines(act)}</details>` : ''}`;
  $('runways').innerHTML = (P.runways.length ? `<ul class="ol">${P.runways.map(c => `<li><span class="mono">${esc(c.places.join(' '))}</span><span>${esc(c.cause)}</span></li>`).join('')}</ul>` : none('None listed.')) + configs();
  const L = P.launches.map(l => ({ ...l, next: [['Primary', l.primary], ['Backup', l.backup]].filter(w => w[1] && Date.parse(w[1].end) > now) })).filter(l => l.next.length);
  $('launches').innerHTML = L.length ? `<ul class="ol lch">${L.map(l => `<li><span>${esc(l.name)}<small>${l.next.map(([k, w]) => { const on = Date.parse(w.start) <= now; return `${k} ${day(w.start)} ${hm(w.start)} to ${hm(w.end)}${on ? ' <b>open now</b>' : ''}`; }).join('<br>')}</small></span></li>`).join('')}</ul>` : none('No windows ahead in the current plan.');
}
const day = t => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }), hm = t => { const d = new Date(t); return two(d.getUTCHours()) + two(d.getUTCMinutes()) + 'Z'; };
function configs() {
  const E = live('faaEvents'); if (!E) return '';
  return `<h3>Runways in use</h3>${E.configs.length ? `<div class="tablewrap"><table class="tbl rwy"><thead><tr><th>Airport</th><th>Landing</th><th>Departing</th><th class="num">Arrivals/h</th><th class="num">Set</th></tr></thead><tbody>${E.configs.map(c => `<tr><td class="mono">${esc(c.airport)}</td><td>${esc(c.arr)}</td><td>${esc(c.dep || '')}</td><td class="num">${c.rate ?? '--'}</td><td class="num">${zulu(c.at)}</td></tr>`).join('')}</tbody></table></div>` : none('None published.')}<p class="def">The FAA publishes these only for airports with an event on NAS Status.${E.deicing.length ? ` Deicing reported at ${E.deicing.map(d => esc(d.airport)).join(', ')}.` : ''}</p>`;
}

// ---------------------------------------------------------------- how often forecasts come true
function renderPlanCheck(d) {
  const rows = [['Possible', 'possible', 'under 30%', 0, 30], ['Probable', 'probable', '30 to 60%', 30, 60], ['Expected', 'expected', 'most likely', 60, 100]];
  const ps = d.byLikelihood.possible, pr = Math.round(ps.followed / ps.listed * 100);
  $('planCheck').innerHTML = `<p class="take">"Possible" in the morning plan has turned into a program ${pr}% of the time${pr > 30 ? ', more often than the word suggests' : ''}.</p><div class="vc">${rows.map(([n, k, says, a, z]) => { const b = d.byLikelihood[k] || { listed: 0, followed: 0 }, p = b.listed ? Math.round(b.followed / b.listed * 100) : null;
    return `<div class="vr"><span>${n}<small>${k === 'expected' ? 'FAA meaning: most likely' : 'FAA meaning: ' + says}</small></span><span class="vb">${k === 'expected' ? '' : `<em style="left:${a}%;width:${z - a}%"></em>`}<i style="width:${p || 0}%"></i></span><span class="num"><b>${p == null ? '--' : p + '%'}</b><small>${b.followed} of ${b.listed}${b.listed < 30 ? '<br>small sample' : ''}</small></span></div>`; }).join('')}</div>
    <p class="sub">Blue: how often a new ground stop or delay program followed at that airport by 0800Z the next day. Grey: the range the FAA's <a href="https://nasstatus.faa.gov/">NAS Status user guide</a> gives the word. ${d.days} morning plans, ${day(d.first)} to ${day(d.last)}, 2026.</p>
    <p class="sub">At the ${d.hubs.count} hubs GAPS models, the morning plan had already listed ${d.hubs.listed} of ${d.hubs.programsAirportDays} airport-days that went on to have a program (${Math.round(d.hubs.listed / d.hubs.programsAirportDays * 100)}%). Later plans in the day are not counted here.</p>`;
}
function renderGapsCheck(t) {
  const rows = t.calibration || [];
  const hi = rows.filter(r => r.from >= 0.25), over = hi.length && hi.every(r => r.observed < r.predicted), under = hi.length && hi.every(r => r.observed > r.predicted);
  $('gapsCheck').innerHTML = `<p class="take">GAPS separates busy hours from quiet ones better than the clock alone${over ? ', but its higher chances have run too high' : under ? ', but its higher chances have run too low' : ''}.</p><div class="vc">${rows.map(r => `<div class="vr"><span>Said ${Math.round(r.from * 100)} to ${Math.round(r.to * 100)}%</span><span class="vb"><i style="width:${r.observed * 100}%"></i><u style="left:${r.predicted * 100}%"></u></span><span class="num"><b>${Math.round(r.observed * 100)}%</b><small>${r.hours} hours${r.hours < 30 ? '<br>small sample' : ''}</small></span></div>`).join('')}</div>
    <p class="sub">Blue: how often 3 or more new US programs followed within 3 hours. Black line: what GAPS had said on average. The closer they are, the better.</p>
    <p class="sub">${t.hours.toLocaleString()} live hours. AUC ${t.auc.toFixed(2)}, against ${t.aucTimeOfDayOnly.toFixed(2)} for time of day alone. Brier score ${t.brier.toFixed(3)}, against ${t.brierTimeOfDayOnly.toFixed(3)} (lower is better). <a href="track.html">Full track record</a></p>`;
}

// ---------------------------------------------------------------- sources, header, briefing
const SOURCES = [['plan', 'Operations plan', 'FAA Command Center advisory'], ['faa', 'Programs in effect', 'FAA NAS Status'], ['faaEvents', 'Runways, extension chance, deicing', 'FAA NAS Status'], ['usWx', 'Airport reports and forecasts', 'NOAA Aviation Weather Center'], ['faaAdvisories', 'New programs, for the outlook', 'FAA advisory database'], ['usHubWx', 'Hub weather, for the outlook', 'Open-Meteo']];
function renderHeader() {
  const bad = SOURCES.filter(([k]) => !live(k)), pill = $('livePill'), P = live('plan');
  pill.className = 'livepill' + (!SNAP || bad.length === SOURCES.length ? ' down' : bad.length ? ' partial' : ''); $('liveText').textContent = !SNAP ? (ERR ? 'DATA SERVER UNREACHABLE' : 'CONNECTING') : bad.length === SOURCES.length ? 'NO LIVE DATA' : bad.length ? 'PARTIAL DATA' : 'LIVE DATA';
  if (SNAP || ERR) $('feeds').innerHTML = !SNAP ? '<span class="feed off"><i></i>Cannot reach the GAPS data server. Retrying every 2 minutes.</span>' : `<span class="feed ${bad.length ? 'stale' : 'ok'}"><i></i>${bad.length ? 'Not current: ' + bad.map(b => esc(b[1])).join(', ') : `All ${SOURCES.length} feeds current`}</span>${P ? `<span>Plan: advisory ${esc(P.number || '')}, ${zulu(P.issued)}</span>${Date.now() > Date.parse(P.nextWebinar) + 1.5 * HOUR ? '<span>A newer plan is due</span>' : ''}` : ''}<span class="updated">Last update ${zulu(SNAP.generatedAt)}</span>`;
  const ago = t => { const m = Math.max(0, Math.round((Date.now() - Date.parse(t)) / 60e3)); return m < 120 ? m + ' min ago' : Math.round(m / 60) + ' h ago'; };
  $('srcRows').innerHTML = SOURCES.map(([k, n, by]) => { const f = feed(k), ok = !!live(k); return `<tr><td><b>${n}</b><small>${by}</small></td><td class="mono">${f && f.sourceTime ? zulu(f.sourceTime) : 'not given'}</td><td class="mono">${f && f.data ? ago(f.fetchedAt) : '--'}</td><td><span class="pill ${ok ? 'low' : f && f.data ? 'moderate' : 'none'}">${ok ? 'Current' : f && f.data ? 'Out of date' : 'No data'}</span></td></tr>`; }).join('');
}
function tick() { const d = new Date(); $('clock').textContent = d.toISOString().slice(11, 19); $('eastern').textContent = d.toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) + ' Eastern'; }
function briefing() {
  const x = facts(), P = x.P, strip = h => { const d = document.createElement('div'); d.innerHTML = h; return d.textContent; }, now = new Date();
  const out = [`GAPS OPERATIONS BRIEFING ${now.toISOString().slice(0, 10)} ${hm(now)}`, '', ...sentences(x)];
  if (P) out.push('', `FAA OPERATIONS PLAN (advisory ${P.number}, issued ${zulu(P.issued)}, next webinar ${zulu(P.nextWebinar)})`, ...P.notes);
  out.push('', 'AIRPORTS TO WATCH', ...LIST.slice(0, 10).map(r => `${r.a}: ${r.gap ? '[not in FAA plan] ' : ''}${r.why.map(w => strip(w[1])).join('; ')}`));
  if (x.O) out.push('', `GAPS outlook: ${Math.round(x.O.p3big * 100)}% chance of 3 or more new US programs in the next 3 hours (usual for this hour ${Math.round(x.O.typical * 100)}%).`);
  out.push('', 'Source: dashboardrunway.live/ops.html. Independent; not for operational use. Official: nasstatus.faa.gov');
  return out.join('\n');
}
$('copyBtn').addEventListener('click', async e => {
  const b = e.currentTarget; let ok = false;
  try { await navigator.clipboard.writeText(briefing()); ok = true; } catch (x) { /* clipboard blocked */ }
  b.textContent = ok ? 'Copied' : 'Copy blocked by browser'; $('copyMsg').textContent = b.textContent; setTimeout(() => { b.textContent = 'Copy briefing'; }, 2500);
});
$('printBtn').addEventListener('click', () => window.print());
$('watchMore').addEventListener('click', () => { ALL = !ALL; renderWatch(); });

async function getJSON(url) { const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(25000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }
function render() { renderHeader(); renderWatch(); renderSummary(); renderPlan(); }
async function refresh() {
  try { const s = await getJSON('/api/live'); if (!s || !s.feeds) throw new Error('unexpected response'); SNAP = s; ERR = null; } catch (e) { ERR = e; }
  render();
}
tick(); setInterval(tick, 1000); render(); refresh(); setInterval(refresh, 120000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
getJSON('data/plan-check.json').then(renderPlanCheck).catch(() => { $('planCheck').innerHTML = none('Results unavailable right now.'); });
getJSON('/api/track-record').then(renderGapsCheck).catch(() => { $('gapsCheck').innerHTML = none('Results unavailable right now.'); });
