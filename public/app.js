// GAPS dashboard. Reads one snapshot from the GAPS server (/api/live), stored
// readings (/api/history) and the published test results. The browser never
// calls the data feeds itself and never fills gaps with made-up values.
'use strict';

const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const pct = p => Number.isFinite(p) ? Math.round(p * 100) + '%' : '--';
const utc = t => { const d = new Date(t); return isNaN(d) ? '--' : String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0') + ' UTC'; };
const fmtMin = m => !Number.isFinite(m) ? '?' : m >= 60 ? Math.floor(m / 60) + 'h' + String(m % 60).padStart(2, '0') : m + 'm';

let SNAP = null, SNAP_ERR = null, HIST = [], TRACK = null, LAND = null, HUBS = [], LIVE = null;
let OPEN_AP = null, LAST_FOCUS = null; // airport detail panel
const PHONE = window.matchMedia('(max-width:640px)');
let GL = null, GL_READY = false;      // zoomable map (MapLibre)

// ---------------------------------------------------------------- freshness
const MAX_AGE = { taf: 120, hubTraffic: 30, faaAdvisories: 30, usHubWx: 90, faa: 25, opensky: 25, adsblol: 25, adsbfi: 25, metar: 90, sigmet: 60, openmeteo: 90, kp: 240, emergencies: 30 };
const feed = k => (SNAP && SNAP.feeds && SNAP.feeds[k]) || null;
const ageMin = k => { const f = feed(k); return f && f.data && f.fetchedAt ? (Date.now() - Date.parse(f.fetchedAt)) / 60000 : Infinity; };
const fresh = k => ageMin(k) <= (MAX_AGE[k] || 30);
const trafficKey = () => fresh('opensky') ? 'opensky' : fresh('adsblol') ? 'adsblol' : fresh('adsbfi') ? 'adsbfi' : null;
const asOf = k => { const f = feed(k); if (!f || !f.data) return 'no data'; return (fresh(k) ? 'as of ' : 'out of date · last ') + utc(f.fetchedAt); };

// ---------------------------------------------------------------- header and status line
function renderHeader() {
  const idx = fresh('usHubWx') && fresh('faaAdvisories');
  const core = ['faa', 'metar'].filter(fresh).length + (trafficKey() ? 1 : 0);
  const pill = $('livePill');
  pill.className = 'livepill' + (idx && core === 3 ? '' : idx || core ? ' partial' : ' down');
  $('liveText').textContent = !SNAP ? (SNAP_ERR ? 'DATA SERVER UNREACHABLE' : 'CONNECTING') : idx && core === 3 ? 'LIVE DATA' : idx || core ? 'PARTIAL DATA' : 'NO LIVE DATA';
  // one plain sentence instead of a row of feed names; the full table is at the bottom of the page
  const down = SOURCES.filter(x => !sourceState(x).ok);
  $('feeds').innerHTML = !SNAP ? `<span class="feed off"><i></i>${SNAP_ERR ? 'Cannot reach the GAPS data server. Retrying every 2 minutes.' : 'Connecting to the GAPS data server…'}</span>` :
    `<span class="feed ${down.length ? 'stale' : 'ok'}"><i></i>${down.length ? `${SOURCES.length - down.length} of ${SOURCES.length} data feeds current. Not current: ${down.map(x => esc(x.name)).join(', ')}` : `All ${SOURCES.length} data feeds current`}</span>
     <span>Checked every 10 minutes</span><a href="#sources">Sources and times</a>
     <span class="updated">Last update ${utc(SNAP.generatedAt)} (${localTime(SNAP.generatedAt)} your time)${SNAP_ERR ? ' · cannot reach the data server' : ''}</span>`;
}
const localTime = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZoneName: 'short' });
function tick() {
  const d = new Date();
  $('clock').textContent = String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0') + ':' + String(d.getUTCSeconds()).padStart(2, '0');
  $('localClock').textContent = 'Your time ' + localTime(d);
}

// ---------------------------------------------------------------- outlook
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
// ---- 1-10 helpers (5 = average)
const WORDS10 = [[2, 'Very low', 'low'], [4, 'Below average', 'low'], [5, 'Average', 'none'], [7, 'Above average', 'elevated'], [10, 'Well above average', 'high']];
const word10 = s => { const w = WORDS10.find(x => s <= x[0]); return [w[1], w[2]]; };
const COL10 = s => s <= 2 ? '#15803d' : s <= 4 ? '#65a30d' : s === 5 ? '#64748b' : s <= 7 ? '#c2410c' : '#b91c1c';
const strip10 = s => Array.from({ length: 10 }, (_, i) => `<span class="${i < s ? 'on' : ''}${i === 4 ? ' avg' : ''}" style="--c:${COL10(s)}"></span>`).join('');
function meaningOf(s) { const M = TRACK && TRACK.score1to10 && TRACK.score1to10.meaning; return M ? M.find(x => x.score === s) || null : null; }
const pctWords = r => r == null ? 'n/a' : `${Math.round(r * 100)}% of the time`;
function outlookNow() { const O = SNAP && SNAP.scores && SNAP.scores.outlook; return O && fresh('usHubWx') && fresh('faaAdvisories') ? O : null; }

function renderOutlook() {
  const O = outlookNow(), S = O && SNAP.scores.scale;
  if (!S) {
    $('sfi').textContent = '--'; $('level').className = 'pill none'; $('level').textContent = SNAP || SNAP_ERR ? 'Unavailable' : 'Loading';
    $('lede').textContent = SNAP ? 'The score is unavailable right now: it needs live FAA advisories and the US hub forecast. The other panels still show live data.' : (SNAP_ERR ? 'Cannot reach the GAPS data server. Retrying every 2 minutes.' : 'Loading live data…');
    ['scaleMain', 'inputs10', 'calc', 'trend'].forEach(id => { if ($(id)) $(id).innerHTML = ''; });
    return;
  }
  const sc = S.score, W = S.weights, I = S.inputs, L = word10(sc);
  $('sfi').textContent = sc;
  $('level').className = 'pill ' + L[1]; $('level').textContent = L[0];
  $('scaleMain').innerHTML = strip10(sc);
  const m = meaningOf(sc), mAvg = meaningOf(5);
  const F = O.features, rp = F.recentPrograms || [];
  $('lede').textContent = (m ? `In two years of testing, a score of ${sc} was followed by a rough stretch ${pctWords(m.roughRate)}${sc === 5 || !mAvg ? '' : `, against ${pctWords(mAvg.roughRate)} for an average score of 5`}.` : `${L[0]}.`) +
    (F.persist ? ` ${F.persist} new FAA program${F.persist > 1 ? 's' : ''} in the last ~3 hours (${[...new Set(rp.map(x => x.airport))].slice(0, 4).join(', ')}).` : '');
  const d = new Date(), hh = String(d.getUTCHours()).padStart(2, '0');
  const rows = [['Time of day and season', I.tod.score, W.tod], ['Recent FAA programs', I.persist.score, W.persist], ['Weather at US hubs', I.weather.score, W.usHubStressNext3]];
  const n2 = x => String(Math.round(x * 100) / 100);
  const src = [['Clock and calendar, rated with 2 years of FAA records', []], ['FAA advisories', ['faaAdvisories']], ['Open-Meteo forecast', ['usHubWx']]];
  const why = [`${hh}:00 UTC on a ${d.getUTCDay() % 6 === 0 ? 'weekend' : 'weekday'} in ${MONTHS[d.getUTCMonth()]}, ${I.tod.score >= 6 ? 'usually a busy time' : I.tod.score <= 4 ? 'usually a quiet time' : 'an ordinary time'} for FAA programs`,
    `${F.persist} new ground stop${F.persist === 1 ? '' : 's'} or delay program${F.persist === 1 ? '' : 's'} in the last 3 hours (a typical hour has ${I.medians.persist})`,
    `forecast storms, fog, low cloud and gusts at 15 hubs: ${F.usHubStressNext3.toFixed(1)} points (typical ${I.medians.weather})${Number.isFinite(F.capeNext6) ? `, plus storm energy (how ready the air is to build thunderstorms) over the next 6 h: ${F.capeNext6.toFixed(1)} (typical ${Number.isFinite(I.medians.capeNext6) ? I.medians.capeNext6.toFixed(1) : '–'})` : ''}`];
  const parts = rows.map(([n, s1, w], i) => ({ n, s1, w, c: s1 * w, why: why[i], src: src[i] }));
  $('inputs10').innerHTML = parts.map((x, i) => `<div class="i3">
    <div class="i3h"><span class="i3n">${i + 1}. ${esc(x.n)}</span><span class="i3s" style="color:${COL10(x.s1)}">${x.s1}<small>/10</small></span><span class="i3w">× ${Math.round(x.w * 100)}% weight</span><span class="i3c">= ${n2(x.c)}</span></div>
    <div class="s10" aria-hidden="true">${strip10(x.s1)}</div>
    <div class="i3m">${esc(word10(x.s1)[0])}. Based on ${esc(x.why)}.</div>
    ${x.src[1].length ? liveTag(x.src[1], x.src[0]) : `<span class="src">${esc(x.src[0])}</span>`}</div>`).join('');
  const tot = parts.reduce((a, x) => a + x.c, 0);
  $('calc').innerHTML = `<span>Add them up: ${parts.map(x => n2(x.c)).join(' + ')} = ${n2(tot)}</span><span>rounds to <b style="color:${COL10(sc)}">${sc}/10</b></span>`;
  const hist = HIST.filter(r => Number.isFinite(r.score10));
  const ago = hist.slice().reverse().find(r => Date.now() - Date.parse(r.t) >= 50 * 60000);
  $('trend').textContent = ago ? (sc > ago.score10 ? '↑ up from ' : sc < ago.score10 ? '↓ down from ' : '→ same as ') + ago.score10 + ' an hour ago' : '';
}

// ---------------------------------------------------------------- data sources: name, provider, age
const SOURCES = [
  { name: 'FAA status', by: 'FAA NAS Status', what: 'Ground stops, delay programs and closures in effect', key: 'faa' },
  { name: 'FAA advisories', by: 'FAA Command Center (ATCSCC)', what: 'New programs; feeds the score', key: 'faaAdvisories' },
  { name: 'Hub forecast', by: 'Open-Meteo', what: 'Weather at 15 US hubs, next 3 hours; feeds the score', key: 'usHubWx' },
  { name: 'Airport weather', by: 'NOAA Aviation Weather Center', what: 'Reports (METAR) from 26 airports', key: 'metar' },
  { name: 'Airport forecasts', by: 'NOAA Aviation Weather Center', what: 'Official 12-hour outlook (TAF)', key: 'taf' },
  { name: 'Hazard warnings', by: 'NOAA Aviation Weather Center', what: 'Storm, turbulence, icing and ash areas (SIGMETs)', key: 'sigmet' },
  { name: 'Aircraft', by: { adsblol: 'adsb.lol volunteer receivers', opensky: 'OpenSky Network', adsbfi: 'adsb.fi (backup, US only)' }, what: 'Aircraft tracked and map shading', key: 'traffic' },
  { name: 'Space weather', by: 'NOAA Space Weather Prediction Center', what: 'Geomagnetic activity (Kp index)', key: 'kp' },
];
function sourceState(x) {
  const k = x.key === 'traffic' ? (trafficKey() || 'adsblol') : x.key, f = feed(k), has = !!(f && f.data);
  const backup = x.key === 'faaAdvisories' && has && f.source === 'nas-status-backup';
  return { k, f, has, backup, ok: has && fresh(k) && !backup };
}
function renderSources() {
  const el = $('srcRows'); if (!el) return;
  const ago = t => { const m = Math.max(0, Math.round((Date.now() - Date.parse(t)) / 60000)); return m < 1 ? 'just now' : m < 120 ? m + ' min ago' : m < 2880 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' days ago'; };
  el.innerHTML = SOURCES.map(x => {
    const s = sourceState(x), by = typeof x.by === 'string' ? x.by : x.by[s.k];
    const [c, t] = !SNAP && !SNAP_ERR ? ['none', 'Loading'] : s.ok ? ['low', 'Current'] : s.backup ? ['moderate', 'Backup in use'] : s.has ? ['moderate', 'Out of date'] : ['none', 'No data'];
    return `<tr><td><b>${esc(x.name)}</b><small>${esc(x.what)}</small></td><td>${esc(by)}</td><td class="mono">${s.has && s.f.sourceTime ? utc(s.f.sourceTime) : '<span class="sub">not given</span>'}</td><td class="mono">${s.has ? ago(s.f.fetchedAt) : '--'}</td><td><span class="pill ${c}">${t}</span></td></tr>`;
  }).join('') + '<tr><td><b>Delays outside the US</b><small>Europe, Asia and other regions</small></td><td>None connected</td><td>--</td><td>--</td><td><span class="pill none">Not covered</span></td></tr>';
}

// ---------------------------------------------------------------- key metrics
const median = v => { const s = v.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
const lowVis = r => r.fltCat === 'IFR' || r.fltCat === 'LIFR';
const programsOf = f => f.groundStops.length + f.groundDelays.length;
// Aircraft counts from different networks are not comparable, so only readings
// from the network in use now are used.
const METRICS = {
  score: { name: 'US disruption score', unit: '/10', get: r => r.score10, max: 10, min: 1, ref: 5, note: '1 to 10, where 5 is an average hour.' },
  programs: { name: 'FAA programs', unit: ' in effect', get: r => r.gs == null ? null : r.gs + r.gdp, note: 'US ground stops and ground delay programs in effect.' },
  lowvis: { name: 'Low-visibility airports', unit: ' airports', get: r => r.ifr, note: 'Of 26 monitored airports worldwide, those with low cloud or poor visibility (IFR or LIFR).' },
  hazards: { name: 'Hazard warnings', unit: ' active', get: r => r.sig, note: 'Storm, turbulence, icing, ash and mountain-wave warnings (SIGMETs) in force worldwide.' },
  aircraft: { name: 'Aircraft tracked', unit: '', get: r => r.src === trafficKey() ? r.aircraft : null, note: 'Aircraft seen by volunteer receivers. Coverage is thin over oceans, Africa and parts of Asia, so this is not a full world count.' },
};
// "Usual" = the middle reading of the last 7 days; aircraft follow the clock,
// so they are compared with readings within an hour of this time of day.
function usual(key) {
  const get = METRICS[key].get; let rows = HIST;
  if (key === 'aircraft') { const now = new Date(), h = now.getUTCHours() + now.getUTCMinutes() / 60; rows = HIST.filter(r => { const d = new Date(r.t), x = Math.abs(d.getUTCHours() + d.getUTCMinutes() / 60 - h); return Math.min(x, 24 - x) <= 1 && Date.now() - d > 12 * 3600e3; }); }
  const v = rows.map(get).filter(Number.isFinite);
  return v.length >= (key === 'aircraft' ? 24 : 72) ? { mid: median(v), hi: Math.max(...v) } : null; // about 2 days (aircraft) or half a day of readings
}
function renderSummary() {
  const el = $('kpis'); if (!el) return;
  const sc = outlookNow() && SNAP.scores.scale, f = fresh('faa') && feed('faa').data, reps = currentReports();
  const low = reps.filter(lowVis), ts = reps.filter(r => /TS/.test(r.wx || ''));
  const sig = fresh('sigmet') && feed('sigmet').data, tk = trafficKey(), kp = fresh('kp') ? feed('kp').data.kp : null;
  const ap = fresh('metar') ? reps.length : 0, nCl = f ? f.closures.filter(c => c.full).length : 0;
  const u = k => { const x = usual(k); return x ? `Usual this week: ${x.mid.toLocaleString()} · high ${x.hi.toLocaleString()}` : 'Weekly average still building'; };
  const ua = usual('aircraft'), n = tk && feed(tk).data.airborne, dA = ua && n ? Math.round((n / ua.mid - 1) * 100) : null;
  const haz = { TS: 'storms', TURB: 'turbulence', ICE: 'icing', VA: 'ash', MTW: 'mountain wave' };
  const tile = (key, label, scope, val, small, state, line) => `<${key ? `button type="button" data-metric="${key}"` : 'div'} class="kpi${val == null ? ' nodata' : ''}"><span class="kl">${label}<em>${scope}</em></span><span class="kval">${val == null ? '--' : val}${val != null && small ? `<small>${small}</small>` : ''}</span>${state && val != null ? `<span class="pill ${state[0]}">${state[1]}</span>` : ''}<span class="kd">${val == null ? (SNAP || SNAP_ERR ? 'No live data right now' : 'Loading…') : line}</span></${key ? 'button' : 'div'}>`;
  el.innerHTML = [
    tile('score', 'Disruption score', 'US · next 3 h', sc ? sc.score : null, '/10', sc && [word10(sc.score)[1], word10(sc.score)[0]], '5 is an average hour'),
    tile('programs', 'FAA programs', 'US · now', f ? programsOf(f) : null, ' in effect', null, f ? `${f.groundStops.length} ground stop${f.groundStops.length === 1 ? '' : 's'}, ${f.groundDelays.length} delay program${f.groundDelays.length === 1 ? '' : 's'}${nCl ? `, ${nCl} airport closed` : ''}<br>${u('programs')}` : ''),
    tile('lowvis', 'Low-visibility airports', 'World · now', ap ? low.length : null, ' of ' + ap, null, `${ts.length ? `Thunderstorms at ${ts.map(r => esc(r.iata)).slice(0, 4).join(', ')}` : 'No thunderstorms reported'}<br>${u('lowvis')}`),
    tile('hazards', 'Hazard warnings', 'World · now', sig ? sig.items.length : null, ' active', null, sig ? `${Object.entries(sig.counts).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k, c]) => c + ' ' + (haz[k] || k)).join(', ')}<br>${u('hazards')}` : ''),
    tile('aircraft', 'Aircraft tracked', tk === 'adsbfi' ? 'US only · backup' : 'World · now', tk ? n.toLocaleString() : null, '', null, dA == null ? 'Usual level still building' : Math.abs(dA) < 5 ? 'About usual for this time of day' : `${Math.abs(dA)}% ${dA > 0 ? 'above' : 'below'} usual for this time of day`),
    tile(null, 'Space weather', 'World · now', kp == null ? null : 'Kp ' + Math.round(kp), '', kp == null ? null : kp >= 5 ? ['high', 'Storm'] : kp >= 4 ? ['moderate', 'Active'] : ['low', 'Quiet'], kp >= 5 ? 'Radio on polar and ocean routes may degrade' : 'Matters for polar and ocean radio at 5 or more'),
  ].join('');
  const say = [];
  if (f) { const g = programsOf(f), where = [...new Set([...f.groundStops, ...f.groundDelays].map(p => p.airport))]; say.push(g ? `The FAA has ${g} ground stop${g === 1 ? '' : 's'} or delay program${g === 1 ? '' : 's'} in effect (${where.slice(0, 5).map(esc).join(', ')}${where.length > 5 ? ' and others' : ''}).` : 'The FAA has no ground stops or delay programs in effect.'); }
  if (f) { const inP = new Set([...f.groundStops, ...f.groundDelays].map(p => p.airport)), minor = [...new Set(f.arrDepDelays.map(p => p.airport))].filter(a => !inP.has(a)); if (minor.length) say.push(`${minor.length} other US airport${minor.length === 1 ? ' has' : 's have'} delays (${minor.slice(0, 5).join(', ')}${minor.length > 5 ? ' and others' : ''}).`); }
  if (sc) say.push(`The risk of new US disruption in the next 3 hours is ${word10(sc.score)[0].toLowerCase()}.`);
  if (ap) say.push(`${low.length} of ${ap} monitored airports worldwide have low cloud or poor visibility.`);
  $('sumLine').textContent = say.join(' ') || (SNAP ? 'Live data is unavailable right now.' : SNAP_ERR ? 'Cannot reach the GAPS data server. Retrying every 2 minutes.' : 'Loading live data…');
}

// ---------------------------------------------------------------- trend chart (one metric at a time)
let TREND = 'score', TREND_H = 24, TREND_PTS = null;
function renderTrend() {
  const box = $('trendBox'); if (!box) return;
  const M = METRICS[TREND], t1 = Date.now(), t0 = t1 - TREND_H * 3600e3;
  document.querySelectorAll('[data-trend]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.trend === TREND)));
  document.querySelectorAll('[data-hours]').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.hours === TREND_H)));
  $('trendNote').textContent = M.note;
  const pts = HIST.map(r => ({ t: Date.parse(r.t), v: M.get(r) })).filter(p => p.t >= t0 && Number.isFinite(p.v));
  TREND_PTS = null;
  if (pts.length < 3) { box.innerHTML = `<p class="empty">${HIST.length ? 'Not enough saved readings to draw this yet. A reading is saved every 10 minutes.' : 'No saved readings to show right now.'}</p>`; return; }
  const W = Math.max(280, box.clientWidth), H = 210, L = 46, R = 14, T = 12, B = 26;
  const vals = pts.map(p => p.v), lo = M.min || 0, peak = Math.max(...vals);
  const step = M.max ? null : [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000, 2000, 2500, 5000, 10000].find(s => peak / s <= 4) || Math.ceil(peak / 4);
  const hi = M.max || Math.max(step * 2, Math.ceil(peak / step) * step);
  const ticks = M.max ? [1, 5, 10] : Array.from({ length: Math.round(hi / step) + 1 }, (_, i) => i * step);
  const X = t => L + (t - t0) / (t1 - t0) * (W - L - R), Y = v => T + (hi - v) / (hi - lo) * (H - T - B);
  let d = '', prev = null; // a gap in the readings stays a gap in the line
  pts.forEach(p => { d += (prev && p.t - prev < 35 * 60e3 ? 'L' : 'M') + X(p.t).toFixed(1) + ' ' + Y(p.v).toFixed(1); prev = p.t; });
  const grid = ticks.map(v => `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" class="g"/><text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end">${v.toLocaleString()}${M.ref && M.ref === v ? ' avg' : ''}</text>`).join('');
  const gap = TREND_H === 24 ? (W < 520 ? 6 : 3) : 24, xt = [], hour = 3600e3;
  for (let t = Math.ceil(t0 / (gap * hour)) * gap * hour; t < t1; t += gap * hour) if (X(t) > L + 14 && X(t) < W - R - 14) xt.push(`<text x="${X(t)}" y="${H - 6}" text-anchor="middle">${TREND_H === 24 ? utc(t).slice(0, 5) : new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}</text>`);
  const ref = M.ref ? `<line x1="${L}" x2="${W - R}" y1="${Y(M.ref)}" y2="${Y(M.ref)}" class="ref"/>` : '';
  const last = pts[pts.length - 1];
  box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(M.name)}, last ${TREND_H === 24 ? '24 hours' : '7 days'}: lowest ${Math.min(...vals).toLocaleString()}, highest ${peak.toLocaleString()}, latest ${last.v.toLocaleString()}">${grid}${xt.join('')}${ref}<path d="${d}" class="ln"/><circle cx="${X(last.t)}" cy="${Y(last.v)}" r="4" class="pt"/><g class="hov" hidden><line y1="${T}" y2="${H - B}" class="cross"/><circle r="4" class="pt"/></g></svg><div class="tip"></div>`;
  TREND_PTS = pts.map(p => ({ ...p, x: X(p.t), y: Y(p.v) }));
}
function trendHover(ev) {
  const box = $('trendBox'), g = box.querySelector('.hov'), tip = box.querySelector('.tip'); if (!TREND_PTS || !g) return;
  const x = ev.clientX - box.getBoundingClientRect().left, p = TREND_PTS.reduce((a, b) => Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a);
  g.removeAttribute('hidden'); g.querySelector('line').setAttribute('x1', p.x); g.querySelector('line').setAttribute('x2', p.x);
  g.querySelector('circle').setAttribute('cx', p.x); g.querySelector('circle').setAttribute('cy', p.y);
  tip.innerHTML = `<b>${p.v.toLocaleString()}${METRICS[TREND].unit}</b><br>${new Date(p.t).toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${localTime(p.t)}<br>${utc(p.t)}`;
  tip.style.display = 'block'; tip.style.left = clamp(p.x + 12, 0, box.clientWidth - tip.offsetWidth) + 'px'; tip.style.top = '8px';
}
function trendLeave() { const g = $('trendBox').querySelector('.hov'), t = $('trendBox').querySelector('.tip'); if (g) g.setAttribute('hidden', ''); if (t) t.style.display = 'none'; }
document.addEventListener('click', e => {
  const b = e.target.closest('[data-trend],[data-hours],[data-metric]'); if (!b) return;
  if (b.dataset.hours) TREND_H = +b.dataset.hours; else TREND = b.dataset.trend || b.dataset.metric;
  renderTrend();
  if (b.dataset.metric) openFold($('trendCard'));
  if (b.dataset.metric) $('trendCard').scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
});

// ---------------------------------------------------------------- airport board
const REGIONS = { all: () => true, us: a => a.region === 'US', eu: a => a.region === 'EU', apac: a => ['ME', 'AS', 'OC'].includes(a.region), sa: a => a.region === 'SA' };
const CAT_WORD = { VFR: 'Good', MVFR: 'Fair', IFR: 'Low', LIFR: 'Very low' };
const CAT_ORDER = { VFR: 0, MVFR: 1, IFR: 2, LIFR: 3 };
const BOARD_ROWS = 10; // shown before "Show all"
// Names for US airports outside the 26 that GAPS monitors in full, used when
// the FAA lists one of them with a program or a delay.
const OTHER_US = { LAS: 'Las Vegas', MEM: 'Memphis', DAL: 'Dallas Love Field', FLL: 'Fort Lauderdale', MCO: 'Orlando', TPA: 'Tampa', PBI: 'West Palm Beach', RSW: 'Fort Myers', JAX: 'Jacksonville', DCA: 'Washington Reagan', IAD: 'Washington Dulles', BWI: 'Baltimore', RDU: 'Raleigh-Durham', BNA: 'Nashville', MSY: 'New Orleans', HOU: 'Houston Hobby', AUS: 'Austin', SAT: 'San Antonio', PHX: 'Phoenix', SAN: 'San Diego', SNA: 'Orange County', ONT: 'Ontario, California', BUR: 'Burbank', LGB: 'Long Beach', OAK: 'Oakland', SJC: 'San Jose', SMF: 'Sacramento', PDX: 'Portland, Oregon', SLC: 'Salt Lake City', ASE: 'Aspen', EGE: 'Eagle/Vail', MSP: 'Minneapolis-St Paul', DTW: 'Detroit', MDW: 'Chicago Midway', MKE: 'Milwaukee', STL: 'St Louis', MCI: 'Kansas City', IND: 'Indianapolis', CMH: 'Columbus', CVG: 'Cincinnati', CLE: 'Cleveland', PIT: 'Pittsburgh', BUF: 'Buffalo', SDF: 'Louisville', BDL: 'Hartford', PVD: 'Providence', TEB: 'Teterboro', HPN: 'White Plains', HNL: 'Honolulu', ANC: 'Anchorage', SJU: 'San Juan' };
const delayedElsewhere = () => {
  const f = fresh('faa') && feed('faa').data, have = new Set(((SNAP && SNAP.airports) || []).map(a => a.iata));
  return f ? f.affectedAirports.filter(c => c && !have.has(c)).map(c => ({ iata: c, name: OTHER_US[c] || 'US airport', region: 'US', faaOnly: true })) : [];
};
let REGION = 'all', BOARD_ALL = false;
function wxWords(wx) {
  const w = String(wx || ''), out = [];
  for (const [re, t] of [[/TS/, 'thunderstorm'], [/FZ(RA|DZ)/, 'freezing rain'], [/SN|SG/, 'snow'], [/(^|[^Z])RA/, 'rain'], [/(^|[^Z])DZ/, 'drizzle'], [/FG/, 'fog'], [/BR/, 'mist'], [/HZ|FU|DU|SA/, 'haze or dust']]) if (re.test(w)) out.push(t);
  return out.join(', ');
}
// Outside the US there is no free live delay feed, so an airport there is only
// ever rated on its weather, never called "normal".
function boardStatus(a, s) {
  if (s.lines.length) return s.status === 'high' ? ['high', 'Disrupted'] : ['moderate', 'Delays'];
  if (s.status === 'watch') return ['moderate', 'Weather risk'];
  if (s.status === 'unknown') return ['none', 'No data'];
  return ['low', a.region === 'US' ? 'Normal' : 'Weather OK'];
}
function worstAhead(iata) {
  const f = feed('taf'), t = fresh('taf') && f.data.airports[iata]; if (!t) return null;
  let w = null;
  for (const h of t.hours) {
    if (Date.parse(h.t) + 3600e3 <= Date.now()) continue;
    for (const [cat, wx, maybe] of [[h.cat, h.wx, false], h.alt ? [h.alt.cat, h.alt.wx, true] : [null]]) if (cat) {
      const rank = CAT_ORDER[cat] + (/TS/.test(wx || '') ? 4 : 0); if (!w || rank > w.rank) w = { rank, cat, wx, maybe, t: h.t };
    }
  }
  return w;
}
function renderBoard() {
  initSearch();
  if (OPEN_AP) openAirport(OPEN_AP, false);
  const el = $('board'); if (!el) return;
  document.querySelectorAll('[data-region]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.region === REGION)));
  const list = [...((SNAP && SNAP.airports) || []), ...delayedElsewhere()].filter(REGIONS[REGION]).map(a => { const s = hubStatus(a), o = airportOutlook(a.iata); return { a, s, o, st: boardStatus(a, s) }; });
  if (!list.length) { el.innerHTML = `<tr><td colspan="5" class="empty">${SNAP_ERR ? 'No live data right now.' : 'Loading live data…'}</td></tr>`; return; }
  const rank = { high: 3, moderate: 2, low: 1, none: 0 };
  // airports with an FAA delay come before those with only a weather risk
  list.sort((x, y) => rank[y.st[0]] - rank[x.st[0]] || (y.s.lines.length > 0) - (x.s.lines.length > 0) || ((y.o && y.o.score10) || 0) - ((x.o && x.o.score10) || 0) || x.a.iata.localeCompare(y.a.iata));
  // every delayed airport shows without "Show all"; on phones the list is shorter
  const delayed = list.filter(x => x.s.lines.length).length, first = Math.max(PHONE.matches ? 6 : BOARD_ROWS, delayed);
  const more = $('boardMore'), total = list.length;
  more.hidden = total <= first; more.textContent = BOARD_ALL ? `Show only the first ${first}` : `Show all ${total} airports`;
  el.innerHTML = (BOARD_ALL ? list : list.slice(0, first)).map(({ a, s, o, st }) => {
    const m = s.metar, w = worstAhead(a.iata), wx = m && wxWords(m.wx);
    const ahead = !w ? '<span class="sub">No forecast</span>' : w.rank === 0 ? 'Good throughout' : `${w.maybe ? 'Possible ' : ''}${/TS/.test(w.wx || '') ? (w.maybe ? 'thunderstorms' : 'Thunderstorms') : w.maybe ? CAT_WORD[w.cat].toLowerCase() : CAT_WORD[w.cat]}<small>from ${Date.parse(w.t) <= Date.now() ? 'now' : utc(w.t)}</small>`;
    if (a.faaOnly) return `<tr><td><span class="apname"><b>${esc(a.iata)}</b><small>${esc(a.name)}</small></span></td>
      <td><span class="pill ${st[0]}">${st[1]}</span><small>${s.lines.map(esc).join('<br>')}</small></td>
      <td class="c-wx"><span class="sub">Not monitored</span></td><td class="c-fc"><span class="sub">Not monitored</span></td><td class="num"><span class="sub">--</span></td></tr>`;
    return `<tr><td><button type="button" class="aplink" data-ap="${esc(a.iata)}" aria-label="${esc(a.iata)}, ${esc(a.name)}: open details"><b>${esc(a.iata)}</b><small>${esc(a.name)}</small></button></td>
      <td><span class="pill ${st[0]}">${st[1]}</span>${s.lines.length ? `<small>${s.lines.map(esc).join('<br>')}</small>` : ''}</td>
      <td class="c-wx">${m ? `${esc(CAT_WORD[m.fltCat] || 'Not rated')}<small>${[wx, m.windKt != null ? `wind ${m.windKt}${m.gustKt ? ', gusts ' + m.gustKt : ''} kt` : ''].filter(Boolean).map(esc).join(' · ')}</small>` : '<span class="sub">No report</span>'}</td>
      <td class="c-fc">${ahead}</td>
      <td class="num">${o && Number.isFinite(o.score10) ? `<b style="color:${COL10(o.score10)}">${o.score10}</b><span class="sub">/10</span>${apoDriver(o) ? `<small>${esc(apoDriver(o))}</small>` : ''}` : `<span class="sub">${a.region === 'US' ? '--' : 'US only'}</span>`}</td></tr>`;
  }).join('');
}
document.addEventListener('click', e => { const b = e.target.closest('[data-region]'); if (b) { REGION = b.dataset.region; renderBoard(); } if (e.target.id === 'boardMore') { BOARD_ALL = !BOARD_ALL; renderBoard(); } });

// ---------------------------------------------------------------- plain answer at the top, for someone new to flying terms
const spellMin = m => m < 60 ? `${m} minutes` : `${Math.floor(m / 60)} hour${m < 120 ? '' : 's'}${m % 60 ? ` ${m % 60} min` : ''}`;
const placeName = c => { const a = ((SNAP && SNAP.airports) || []).find(x => x.iata === c); return (a && a.name) || OTHER_US[c] || ''; };
const placeCode = c => { const n = placeName(c); return n ? n.endsWith(c) ? n : `${n} (${c})` : `${c} airport`; };
// One line per held-up US airport, worst first. Same FAA data as the panels below.
function heldUp(f) {
  const seen = new Set(), out = [], add = (airport, big, text) => { if (airport && !seen.has(airport)) { seen.add(airport); out.push({ airport, big, text }); } };
  f.closures.filter(c => c.full).forEach(p => add(p.airport, true, 'the airport is closed'));
  f.groundStops.forEach(p => add(p.airport, true, 'flights going there are being held on the ground'));
  f.groundDelays.slice().sort((a, b) => (b.avgMin || 0) - (a.avgMin || 0)).forEach(p => add(p.airport, true, 'flights going there are leaving late' + (Number.isFinite(p.avgMin) ? `, by ${spellMin(p.avgMin)} on average` : '')));
  f.arrDepDelays.forEach(p => { const l = (p.legs || [])[0] || {}, k = { Departure: 'departures', Arrival: 'arrivals' }[l.type] || 'flights'; add(p.airport, false, k + ' are running late' + (Number.isFinite(l.maxMin) ? `, by up to ${spellMin(l.maxMin)}` : '')); });
  return out;
}
// Compared with an average hour, because that is what the score measures.
const chanceWords = s => s <= 4 ? 'less likely than usual' : s === 5 ? 'about as likely as usual' : s <= 7 ? 'somewhat more likely than usual' : 'much more likely than usual';
function renderPlain() {
  const el = $('plainBox'); if (!el) return;
  const f = fresh('faa') && feed('faa').data, sc = outlookNow() && SNAP.scores.scale;
  $('plainTime').textContent = SNAP ? `Updated ${localTime(SNAP.generatedAt)}. ` : '';
  if (!f && !SNAP && !SNAP_ERR) return;
  const next = `<p class="plain-next"><b>Next 3 hours:</b> ${sc ? `new trouble is ${chanceWords(sc.score)}.` : 'no forecast available right now.'}</p>`;
  if (!f) { el.innerHTML = `<div class="plain-ans none"><b>We can't tell right now</b><span>The live FAA airport data is not coming through.</span></div>${SNAP ? next : ''}`; return; }
  const list = heldUp(f), big = list.filter(x => x.big).length, flows = f.airspaceFlows.length;
  // 3 is the same line the score uses for a rough stretch
  const [tone, word, line] = big >= 3 ? ['high', 'No', `${big} airports have serious holdups.`] :
    list.length ? ['moderate', 'Mostly', `${list.length} US airport${list.length === 1 ? ' has' : 's have'} delays. The FAA reports none at the others.`] :
    flows ? ['moderate', 'Mostly', 'No airport is held up, but flights through some busy airspace are being slowed.'] :
    ['low', 'Yes', 'The FAA reports no airport delays.'];
  el.innerHTML = `<div class="plain-ans ${tone}"><b>${word}</b><span>${line}</span></div>` +
    (list.length ? `<ul class="plain-list">${list.slice(0, 5).map(x => `<li><b>${esc(placeCode(x.airport))}:</b> ${esc(x.text)}.</li>`).join('')}${list.length > 5 ? `<li>And ${list.length - 5} more, listed below.</li>` : ''}</ul>` : '') + next;
}
// Same plain wording at the top of one airport's panel.
function plainAirport(a, s) {
  const f = fresh('faa') && feed('faa').data, h = f && a.region === 'US' ? heldUp(f).find(x => x.airport === a.iata) : null, o = airportOutlook(a.iata), m = s.metar;
  const now = a.region !== 'US' ? 'GAPS has no live delay data for airports outside the US, only weather.' : !f ? 'The live delay data is not coming through right now.' : h ? `Held up: ${h.text}.` : 'The FAA reports no delays here right now.';
  const sky = m && { VFR: 'clear enough for normal flying', MVFR: 'a bit cloudy or hazy', IFR: 'low cloud or poor visibility, which can slow flights', LIFR: 'very low cloud or fog, which often slows flights' }[m.fltCat];
  const storm = m && /TS/.test(m.wx || '') ? 'thunderstorms, which often slow flights' : sky;
  return `<div class="dr-sec dr-plain"><h3>In plain words</h3><p><b>${esc(now)}</b></p>${o && Number.isFinite(o.score10) ? `<p>New trouble in the next 3 hours is ${chanceWords(o.score10)} for this airport.</p>` : ''}${storm ? `<p>Weather now: ${storm}.</p>` : ''}</div>`;
}

// ---------------------------------------------------------------- live accuracy (hourly check against FAA records)
function renderAccuracy(failed) {
  const el = $('accBox'); if (!el) return;
  if (failed || !LIVE || !LIVE.hours) { el.innerHTML = '<p class="empty">The live track record is not available right now. It updates once an hour.</p>'; return; }
  const R = LIVE, p = x => Math.round(x * 100) + '%';
  const groups = [['Score 1–4', 1, 4], ['Score 5', 5, 5], ['Score 6–7', 6, 7], ['Score 8–10', 8, 10]].map(([n, a, b]) => {
    const xs = R.byScore.filter(x => x.score >= a && x.score <= b), h = xs.reduce((s, x) => s + x.hours, 0), r = xs.reduce((s, x) => s + x.rough, 0); return { n, h, r, rate: h ? r / h : null };
  });
  el.innerHTML = `<div class="acc"><div><span class="kval">${p(R.auc)}</span><span class="kd">of the time it ranks a rough hour above a calm one. 50% is a coin flip; time of day alone gets ${p(R.aucTimeOfDayOnly)}.</span></div>
    <div><span class="kval">${R.hours.toLocaleString()}</span><span class="kd">hours checked against FAA records since ${new Date(R.first).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}. Two-year test: ${p(R.backtestAuc)}.</span></div></div>
    <h3 class="mini">How often a rough stretch really followed</h3>
    ${groups.map(g => `<div class="ab" title="${g.r} of ${g.h} hours"><span>${g.n}</span><span class="abb"><i style="width:${g.rate == null ? 0 : g.rate * 100}%"></i></span><b>${g.rate == null ? '--' : p(g.rate)}</b><small>${g.r} of ${g.h} h</small></div>`).join('')}
    <p class="sub" style="margin:10px 0 0">Rough stretch: 3 or more new FAA ground stops or delay programs within 3 hours. <a href="track.html">Full track record →</a></p>`;
}

// ---------------------------------------------------------------- FAA
const proposedNow = () => { const f = feed('faaAdvisories'); return f && fresh('faaAdvisories') && f.data && Array.isArray(f.data.proposed) ? f.data.proposed : []; };
const PROP_NOTE = 'In testing, 592 of 595 proposals went ahead, usually within 15 minutes.';
function renderFaa() {
  const pe = $('faaProp');
  if (pe) { const P = proposedNow(); pe.hidden = !P.length;
    pe.innerHTML = P.length ? `<h3>Heads-up · proposed, likely to start soon</h3><ul>${P.map(p => `<li><b>${esc(p.airport)}</b><span><span class="what">Ground delay program proposed at ${utc(p.sent)}</span></span></li>`).join('')}</ul><p class="why">${PROP_NOTE}</p>` : ''; }
  const f = feed('faa'), d = f && f.data;
  const now = $('faaNow'), rec = $('faaRecent'), oth = $('faaOther');
  if (!d) { $('faaSummary').textContent = 'No live FAA status data.'; now.innerHTML = ''; oth.innerHTML = ''; }
  else {
    // programs = ground stops and ground delay programs, the same count as the summary
    const items = [], other = [];
    d.groundStops.forEach(p => items.push(['high', p.airport, 'Ground stop', [p.reason, p.endTime && 'until ' + p.endTime].filter(Boolean).join(' · ')]));
    d.closures.filter(c => c.full).forEach(p => items.push(['high', p.airport, 'Airport closed', p.reopen ? 'reopens ' + p.reopen : '']));
    d.groundDelays.slice().sort((a, b) => (b.avgMin || 0) - (a.avgMin || 0)).forEach(p => items.push([(p.avgMin || 0) >= 60 ? 'high' : '', p.airport, 'Ground delay program · avg ' + fmtMin(p.avgMin) + (p.maxMin ? ', max ' + fmtMin(p.maxMin) : ''), p.reason]));
    d.airspaceFlows.forEach(p => other.push(['', p.element || 'AFP', 'Airspace flow program' + (p.avgMin ? ' · avg ' + fmtMin(p.avgMin) : ''), p.reason]));
    d.arrDepDelays.forEach(p => { const l = (p.legs || [])[0] || {}; other.push(['', p.airport, delayText(p), l.trend ? l.trend.toLowerCase() : p.reason]); });
    const n = programsOf(d), li = ([c, ap, what, why]) => `<li class="${c}"><b>${esc(ap)}</b><span><span class="what">${esc(what)}</span>${why ? `<br><span class="why">${esc(why)}</span>` : ''}</span></li>`;
    const none = '<li class="empty" style="display:block">None right now.</li>';
    $('faaSummary').textContent = (n ? `${n} ground stop${n === 1 ? '' : 's'} or delay program${n === 1 ? '' : 's'} in effect` : 'No ground stops or delay programs in effect') + (other.length ? ` · ${other.length} other delay${other.length === 1 ? '' : 's'}` : '') + ' · ' + asOf('faa');
    now.innerHTML = items.map(li).join('') || none; oth.innerHTML = other.map(li).join('') || none;
  }
  const O = SNAP && SNAP.scores && SNAP.scores.outlook;
  const rp = O && fresh('faaAdvisories') ? (O.features.recentPrograms || []) : null;
  rec.innerHTML = rp == null ? '<li class="empty" style="display:block">No live advisory data.</li>' : rp.length ?
    rp.slice(0, 6).map(p => `<li><b>${esc(p.airport)}</b><span class="what">${p.type === 'GS' ? 'Ground stop' : 'Ground delay program'} <span class="why">· ${utc(p.sent)}</span></span></li>`).join('') + (rp.length > 6 ? `<li class="empty" style="display:block">and ${rp.length - 6} more</li>` : '') :
    '<li class="empty" style="display:block">None.</li>';
  const backup = feed('faaAdvisories') && feed('faaAdvisories').source === 'nas-status-backup';
  $('faaSrc').textContent = 'Sources: FAA NAS Status (' + asOf('faa') + ') · ' + (backup ? 'BACKUP IN USE: the ATCSCC advisory database could not be read, so recent programs are taken from changes in FAA NAS Status (may miss very short ground stops)' : 'ATCSCC advisory database (' + asOf('faaAdvisories') + ')');
}

// ---------------------------------------------------------------- map
// Weather reports are hourly; one older than 2 hours is treated as missing.
const currentReports = () => fresh('metar') ? feed('metar').data.reports.filter(r => Date.now() - Date.parse(r.obsTime) <= 120 * 60000) : [];
const delayText = p => { const l = (p.legs || [])[0] || {}; return (l.type ? l.type + ' delays ' : 'Delays ') + fmtMin(l.minMin) + '–' + fmtMin(l.maxMin); };
function hubStatus(a) {
  const f = fresh('faa') && feed('faa').data, mt = fresh('metar') && feed('metar').data;
  const out = { status: (a.region === 'US' && f) || (mt && currentReports().some(x => x.iata === a.iata)) ? 'normal' : 'unknown', label: a.iata, lines: [] };
  if (f && a.region === 'US') {
    const gs = f.groundStops.find(p => p.airport === a.iata), cl = f.closures.find(p => p.airport === a.iata && p.full);
    const gd = f.groundDelays.find(p => p.airport === a.iata), ad = f.arrDepDelays.find(p => p.airport === a.iata);
    if (gs) { out.status = 'high'; out.label += ' ground stop'; out.lines.push('FAA ground stop' + (gs.reason ? ': ' + gs.reason : '')); }
    else if (cl) { out.status = 'high'; out.label += ' closed'; out.lines.push('Airport closed'); }
    else if (gd) { out.status = (gd.avgMin || 0) >= 60 ? 'high' : 'watch'; out.label += ' delays ' + fmtMin(gd.avgMin); out.lines.push('Ground delay program, avg ' + fmtMin(gd.avgMin) + (gd.reason ? ' (' + gd.reason + ')' : '')); }
    else if (ad) { out.status = 'watch'; out.label += ' delays'; out.lines.push(delayText(ad)); }
  }
  const r = mt && currentReports().find(x => x.iata === a.iata);
  if (r) {
    out.metar = r;
    if (out.status === 'normal') {
      if (r.fltCat === 'LIFR') { out.status = 'watch'; out.label += ' LIFR'; }
      else if (/TS/.test(r.wx || '')) { out.status = 'watch'; out.label += ' storms'; }
      else if (r.fltCat === 'IFR') { out.status = 'watch'; out.label += ' IFR'; }
    }
  }
  return out;
}
const LATN = 80, LATS = -58, SPAN = LATN - LATS;
let MAPGEOM = null;
function drawMap() {
  const c = $('map'), rect = c.getBoundingClientRect(); if (!rect.width) return;
  const dpr = window.devicePixelRatio || 1; c.width = rect.width * dpr; c.height = rect.height * dpr;
  const ctx = c.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const W = rect.width, H = rect.height, MW = Math.min(W, H * 360 / SPAN), MH = MW * SPAN / 360, OX = (W - MW) / 2, OY = (H - MH) / 2;
  const x = lon => OX + (lon + 180) / 360 * MW, y = lat => OY + (LATN - lat) / SPAN * MH;
  MAPGEOM = { x, y };
  ctx.fillStyle = '#f4f8fc'; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#e3ebf3'; ctx.lineWidth = 1;
  for (let lon = -150; lon < 180; lon += 30) { ctx.beginPath(); ctx.moveTo(x(lon), y(LATN)); ctx.lineTo(x(lon), y(LATS)); ctx.stroke(); }
  for (let lat = -30; lat <= 60; lat += 30) { ctx.beginPath(); ctx.moveTo(x(-180), y(lat)); ctx.lineTo(x(180), y(lat)); ctx.stroke(); }
  ctx.save(); ctx.beginPath(); ctx.rect(x(-180), y(LATN), MW, MH); ctx.clip();
  ctx.fillStyle = '#dfe8f1'; ctx.strokeStyle = '#c3d2e1';
  (LAND || []).forEach(poly => { ctx.beginPath(); poly.forEach((p, i) => i ? ctx.lineTo(x(p[0]), y(p[1])) : ctx.moveTo(x(p[0]), y(p[1]))); ctx.closePath(); ctx.fill(); ctx.stroke(); });
  const tk = trafficKey(), dens = tk && feed(tk).data.density;
  if (dens && dens.length) {
    const cell = feed(tk).data.densityCellDeg || 3, cw = MW * cell / 360, ch = MH * cell / SPAN, lmax = Math.log(1 + Math.max(...dens.map(d => d[2])));
    dens.forEach(([i, j, n]) => { ctx.fillStyle = `rgba(29,78,216,${(0.10 + 0.5 * Math.log(1 + n) / lmax).toFixed(3)})`; ctx.fillRect(x(i * cell - 180), y(j * cell - 90 + cell), cw + 0.5, ch + 0.5); });
  }
  const hz = { TS: '234,88,12', TURB: '124,58,237', ICE: '2,132,199', VA: '71,85,105' };
  if (fresh('sigmet')) feed('sigmet').data.items.forEach(s => { const col = hz[s.hazard] || '100,116,139'; ctx.beginPath(); ctx.fillStyle = `rgba(${col},.2)`; ctx.arc(x(s.lon), y(s.lat), 8, 0, 7); ctx.fill(); ctx.beginPath(); ctx.fillStyle = `rgba(${col},.9)`; ctx.arc(x(s.lon), y(s.lat), 2.4, 0, 7); ctx.fill(); });
  if (fresh('emergencies')) feed('emergencies').data.items.forEach(a => { const X = x(a.lon), Y = y(a.lat); ctx.beginPath(); ctx.fillStyle = '#b91c1c'; ctx.moveTo(X, Y - 7); ctx.lineTo(X + 6, Y + 5); ctx.lineTo(X - 6, Y + 5); ctx.closePath(); ctx.fill(); });
  ctx.restore();
  // airports: disrupted ones last (on top); labels avoid overlap
  const col = { high: '#b91c1c', watch: '#b45309', normal: '#15803d', unknown: '#94a3b8' }, rank = { unknown: 0, normal: 1, watch: 2, high: 3 };
  HUBS = ((SNAP && SNAP.airports) || []).map(a => ({ ...a, ...hubStatus(a), X: x(a.lon), Y: y(a.lat) })).sort((a, b) => rank[a.status] - rank[b.status]);
  HUBS.forEach(h => {
    const r = h.status === 'high' ? 6.5 : h.status === 'watch' ? 5.5 : 4;
    if (h.status === 'high') { ctx.beginPath(); ctx.strokeStyle = 'rgba(185,28,28,.35)'; ctx.lineWidth = 2; ctx.arc(h.X, h.Y, r + 6, 0, 7); ctx.stroke(); }
    ctx.beginPath(); ctx.fillStyle = '#fff'; ctx.arc(h.X, h.Y, r + 2, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.fillStyle = col[h.status]; ctx.arc(h.X, h.Y, r, 0, 7); ctx.fill();
  });
  const boxes = [], small = W < 600;
  HUBS.slice().reverse().forEach(h => {
    if (h.status !== 'high' && h.status !== 'watch' && (small || !['JFK', 'ORD', 'LAX', 'ATL', 'LHR', 'FRA', 'DXB', 'SIN', 'HKG', 'NRT', 'SYD', 'GRU'].includes(h.iata))) return;
    const strong = h.status === 'high' || h.status === 'watch';
    ctx.font = (strong ? '600 ' : '500 ') + (small ? '10px ' : '11px ') + "'IBM Plex Sans',sans-serif";
    const t = small ? h.iata : h.label, w = ctx.measureText(t).width;
    for (const [lx, ly] of [[h.X + 8, h.Y - 6], [h.X + 8, h.Y + 14], [h.X - 8 - w, h.Y - 6], [h.X - 8 - w, h.Y + 14]]) {
      const b = { x: lx - 2, y: ly - 11, w: w + 4, h: 14 };
      if (b.x < 0 || b.x + b.w > W || boxes.some(o => b.x < o.x + o.w && b.x + b.w > o.x && b.y < o.y + o.h && b.y + b.h > o.y)) continue;
      boxes.push(b); ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fillRect(b.x, b.y, b.w, b.h);
      ctx.fillStyle = h.status === 'high' ? '#991b1b' : h.status === 'watch' ? '#92400e' : '#0b2a4a'; ctx.fillText(t, lx, ly); break;
    }
  });
  if (!SNAP) { ctx.font = "600 13px 'IBM Plex Sans',sans-serif"; ctx.fillStyle = '#5b6b7c'; ctx.fillText(SNAP_ERR ? 'Live data unavailable' : 'Loading live data…', 16, 24); }
  mapFoot();
}
function mapFoot() {
  const tk = trafficKey(), parts = [];
  if (tk) parts.push('Blue shading: aircraft density, ' + (tk === 'adsblol' ? 'from the 8 most common airliner types (adsb.lol)' : tk === 'adsbfi' ? 'continental US only (adsb.fi backup; adsb.lol is down)' : 'all aircraft seen by OpenSky') + ', ' + asOf(tk));
  if (fresh('sigmet')) parts.push('Hazard areas (SIGMETs) ' + asOf('sigmet'));
  $('mapFoot').textContent = (parts.join(' · ') || (SNAP || SNAP_ERR ? 'Live map data unavailable.' : 'Loading live map data…')) + ' · Select an airport for full details.';
}
function showTip(ev) {
  if (!MAPGEOM) return;
  const c = $('map'), r = c.getBoundingClientRect(), mx = (ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left, my = (ev.touches ? ev.touches[0].clientY : ev.clientY) - r.top;
  let best = null, bd = 14;
  HUBS.forEach(h => { const d = Math.hypot(h.X - mx, h.Y - my); if (d < bd) { bd = d; best = h; } });
  const tip = $('tip');
  if (!best) { tip.style.display = 'none'; return; }
  const m = best.metar;
  tip.innerHTML = `<b>${esc(best.iata)}</b> · ${esc(best.icao)}<br>${best.lines.length ? best.lines.map(esc).join('<br>') : best.status === 'unknown' ? 'No live data' : best.region === 'US' ? 'No FAA programs' : 'No free live delay data here'}${m ? `<br>Weather: ${esc(m.fltCat || '?')}${m.wx ? ' · ' + esc(m.wx) : ''}${m.windKt != null ? ' · wind ' + m.windKt + (m.gustKt ? 'G' + m.gustKt : '') + ' kt' : ''}<div class="raw">${esc(m.raw)}</div>` : ''}`;
  tip.style.display = 'block';
  const tw = tip.offsetWidth, th = tip.offsetHeight;
  tip.style.left = clamp(mx + 14, 4, r.width - tw - 4) + 'px';
  tip.style.top = clamp(my - th - 10, 4, r.height - th - 4) + 'px';
}

// ---------------------------------------------------------------- loading
async function getJSON(url, ms) {
  const opts = { cache: 'no-store' }; if (window.AbortSignal && AbortSignal.timeout) opts.signal = AbortSignal.timeout(ms);
  const r = await fetch(url, opts); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json();
}
function renderAll() { renderHeader(); renderSnapshot(); renderPlain(); renderSummary(); renderOutlook(); renderBoard(); renderFaa(); if (GL_READY) updateGL(); else { drawMap(); mapFoot(); } renderSources(); renderTrend(); }
async function refreshLive() {
  const first = !SNAP;
  try { const s = await getJSON('/api/live', 20000); if (!s || !s.feeds) throw new Error('unexpected response'); SNAP = s; SNAP_ERR = null; }
  catch (e) { SNAP_ERR = (e && e.message) || 'error'; }
  renderAll();
  if (first && SNAP) { const c = location.hash.slice(1).toUpperCase(); if (/^[A-Z]{3}$/.test(c)) openAirport(c); }
}
async function refreshHistory() {
  try { const h = await getJSON('/api/history?range=7d', 15000); HIST = Array.isArray(h.rows) ? h.rows : []; } catch (e) { /* the trend chart says it has no readings */ }
  renderSummary(); renderOutlook(); renderTrend();
}
function prepLand(rings) { // unwrap shapes that cross the 180° line and draw them on both sides
  const out = [];
  rings.forEach(r => { const u = []; let off = 0; r.forEach((p, i) => { if (i) { const d = p[0] + off - u[i - 1][0]; if (d > 180) off -= 360; else if (d < -180) off += 360; } u.push([p[0] + off, p[1]]); });
    out.push(u); const xs = u.map(p => p[0]); if (Math.max(...xs) > 180) out.push(u.map(p => [p[0] - 360, p[1]])); if (Math.min(...xs) < -180) out.push(u.map(p => [p[0] + 360, p[1]])); });
  return out;
}

// ---------------------------------------------------------------- phone layout
// On a phone the board follows the summary, and the longer sections fold to
// their headings. Wider screens show everything.
function openFold(sec, open = true) {
  const b = sec && sec.querySelector('.foldbtn'); if (!b) return;
  sec.classList.toggle('folded', !open); b.setAttribute('aria-expanded', String(open));
  if (!open) return;
  if (sec.id === 'trendCard') renderTrend();
  if (sec.classList.contains('mapcard')) { if (GL) GL.resize(); if (!GL_READY) drawMap(); }
}
function layoutForScreen() {
  const phone = PHONE.matches, board = $('boardCard');
  if (phone) $('sumCard').after(board); else $('outlookCard').after(board);
  document.querySelectorAll('[data-fold]').forEach(sec => {
    const h = sec.querySelector('h2,h3'), b = h.querySelector('.foldbtn');
    if (phone && !b) {
      const n = document.createElement('button'); n.type = 'button'; n.className = 'foldbtn'; n.textContent = h.textContent; h.replaceChildren(n);
      openFold(sec, false);
    } else if (!phone && b) { openFold(sec); h.textContent = b.textContent; }
  });
}
document.addEventListener('click', e => {
  const b = e.target.closest('.foldbtn'); if (b) { const sec = b.closest('[data-fold]'); openFold(sec, sec.classList.contains('folded')); }
  if (e.target.closest('a[href="#sources"]')) openFold($('sources'));
});
PHONE.addEventListener('change', () => { layoutForScreen(); renderBoard(); });
layoutForScreen();
if (location.hash === '#sources') openFold($('sources'));

tick(); setInterval(tick, 1000);
renderAll();
refreshLive(); setInterval(refreshLive, 120000);
refreshHistory(); setInterval(refreshHistory, 600000);
getJSON('data/backtest-results.json', 15000).then(j => { TRACK = j; renderOutlook(); renderSnapshot(); }).catch(() => {});
getJSON('/api/track-record', 15000).then(j => { LIVE = j; renderAccuracy(); }).catch(() => renderAccuracy(true));
getJSON('data/land-110m.json', 15000).then(d => { LAND = prepLand(d); drawMap(); }).catch(() => {});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshLive(); });
setInterval(() => { renderHeader(); renderSources(); }, 60000);
let rz; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { drawMap(); renderTrend(); }, 120); });
$('trendBox').addEventListener('pointermove', trendHover);
$('trendBox').addEventListener('pointerdown', trendHover);
$('trendBox').addEventListener('pointerleave', trendLeave);
$('map').addEventListener('mousemove', showTip);
$('map').addEventListener('mouseleave', () => { $('tip').style.display = 'none'; });
$('map').addEventListener('touchstart', showTip, { passive: true });

// ---------------------------------------------------------------- airports list and detail panel
const CAT_TEXT = { VFR: 'VFR · good visibility and high cloud', MVFR: 'MVFR · cloud 1,000–3,000 ft or visibility 3–5 mi', IFR: 'IFR · cloud below 1,000 ft or visibility under 3 mi', LIFR: 'LIFR · cloud below 500 ft or visibility under 1 mi' };
const WMO = c => c >= 95 ? 'Thunderstorm' : c >= 85 ? 'Snow showers' : c >= 80 ? 'Rain showers' : c >= 71 ? 'Snow' : c >= 61 ? 'Rain' : c >= 51 ? 'Drizzle' : c >= 45 ? 'Fog' : c >= 1 ? 'Cloudy' : 'Clear';
function hubPointsAt(h, j) { // same scoring as the server's US hub weather
  const at = k => (h[k] && h[k][j] != null ? Number(h[k][j]) : null);
  const wc = at('weather_code') || 0, vis = at('visibility'), low = at('cloud_cover_low'), gust = at('wind_gusts_10m') || 0;
  let x = 0;
  if (wc >= 95) x += 3; else if (wc >= 61 && wc <= 82) x += 0.7; else if (wc >= 71 && wc <= 77) x += 1.5;
  if (vis != null && vis < 1600) x += 2; else if (vis != null && vis < 4800) x += 1;
  if (low != null && low >= 95) x += 0.6;
  if (gust >= 40) x += 1.5; else if (gust >= 30) x += 0.7;
  return x;
}
function initSearch() {
  const f = $('apSearch'); if (!f || f.dataset.ready) return;
  f.dataset.ready = '1';
  const list = () => (SNAP && SNAP.airports) || [];
  const fill = () => { const dl = $('apNames'); if (dl && !dl.children.length && list().length) dl.innerHTML = list().map(a => `<option value="${esc(a.iata)} · ${esc(a.name || '')}"></option>`).join(''); };
  const find = q => {
    q = q.trim().toLowerCase(); if (!q) return null;
    const code = q.slice(0, 3).toUpperCase(), L = list();
    return L.find(a => a.iata === code && (q.length === 3 || q[3] === ' ')) || L.find(a => (a.name || '').toLowerCase().includes(q)) || L.find(a => (a.iata + ' ' + (a.name || '')).toLowerCase().includes(q)) || null;
  };
  const go = q => {
    const a = find(q), m = $('apMsg');
    // other US airports: no weather or outlook, but the FAA lists every delayed one
    const t = q.trim().toLowerCase(), c = !a && t && Object.keys(OTHER_US).find(k => k.toLowerCase() === t || (t.length > 3 && OTHER_US[k].toLowerCase().includes(t)));
    if (c) { const d = fresh('faa') && feed('faa').data, h = d && heldUp(d).find(x => x.airport === c); m.textContent = `${placeCode(c)}: ${!d ? 'the live delay data is not coming through right now' : h ? h.text : 'the FAA reports no delays right now'}.`; return; }
    if (!a) { m.textContent = q.trim() ? `GAPS doesn't cover "${q.trim()}" yet. Try the nearest big city, like Chicago or London.` : ''; return; }
    m.textContent = ''; openAirport(a.iata);
  };
  f.addEventListener('submit', e => { e.preventDefault(); go($('apQ').value); });
  f.addEventListener('click', e => { const b = e.target.closest('[data-ap]'); if (b) { $('apQ').value = b.dataset.ap; go(b.dataset.ap); } });
  $('apQ').addEventListener('focus', fill);
  fill();
}
function tafSection(iata) {
  const f = feed('taf'), t = f && f.data ? f.data.airports[iata] : null;
  if (!t) return '<div class="dr-sec"><h3>Next 12 hours · official forecast (TAF)</h3><p>No forecast available for this airport right now.</p></div>';
  const hrs = t.hours.filter(h => Date.parse(h.t) + 3600000 > Date.now()).slice(0, 12);
  const cells = hrs.map(h => `<div class="cat-${h.cat || 'none'}" title="${utc(h.t)}: ${h.cat || 'no forecast'}${h.wx ? ' · ' + esc(h.wx) : ''}${h.windKt != null ? ' · wind ' + h.windKt + (h.gustKt ? 'G' + h.gustKt : '') + ' kt' : ''}"></div>`).join('');
  const alts = hrs.map(h => h.alt ? `<div class="alt cat-${h.alt.cat}" title="${esc(h.alt.kind)}: ${h.alt.cat}${h.alt.wx ? ' · ' + esc(h.alt.wx) : ''}"></div>` : '<div class="alt alt-none"></div>').join('');
  const labels = hrs.map((h, i) => `<span>${i % 3 === 0 ? utc(h.t).slice(0, 2) + 'Z' : ''}</span>`).join('');
  // plain-language list of changes
  const ch = []; let prev = null;
  hrs.forEach(h => {
    const desc = `${h.cat || 'no forecast'}${h.wx ? ', ' + h.wx : ''}${h.gustKt ? ', gusts ' + h.gustKt + ' kt' : ''}`;
    if (!prev || desc !== prev) ch.push(`<li><b class="mono">${utc(h.t)}</b> ${esc(desc)}</li>`); prev = desc;
    if (h.alt) { const a = `<li><b class="mono">${utc(h.t)}</b> ${h.alt.kind.startsWith('PROB') ? h.alt.kind.slice(4) + '% chance of' : 'at times'} ${esc(h.alt.cat)}${h.alt.wx ? ', ' + esc(h.alt.wx) : ''}</li>`; if (!ch.includes(a)) ch.push(a); }
  });
  return `<div class="dr-sec"><h3>Next 12 hours · official forecast (TAF)</h3>
    <div class="tl">${cells}</div><div class="tl">${alts}</div><div class="tl-lbl">${labels}</div>
    <div class="tl-legend"><span><i class="cat-VFR"></i>VFR</span><span><i class="cat-MVFR"></i>MVFR</span><span><i class="cat-IFR"></i>IFR</span><span><i class="cat-LIFR"></i>LIFR</span><span>thin bar: temporary or possible spell</span></div>
    <ul class="changes">${ch.slice(0, 8).join('')}</ul>
    <div class="raw">${esc(t.raw)}</div><p class="sub">Issued ${utc(t.issued)} · NOAA Aviation Weather Center${fresh('taf') ? '' : ' · out of date'}</p></div>`;
}
function openAirport(iata, focus = true) {
  const a = ((SNAP && SNAP.airports) || []).find(x => x.iata === iata);
  if (!a) return;
  const s = hubStatus(a), m = s.metar, el = $('drawer');
  OPEN_AP = iata;
  const pill = boardStatus(a, s);
  let html = `<div class="dr-h"><h2 id="drTitle">${esc(a.iata)}</h2><span class="ic">${esc(a.icao)}</span><span class="nm">${esc(a.name || '')}</span><span class="pill ${pill[0]}">${pill[1]}</span></div>`;
  html += plainAirport(a, s);
  const prop = proposedNow().find(p => p.airport === iata);
  if (prop) html += `<div class="dr-sec dr-prop"><h3>Heads-up</h3><p><b>The FAA has proposed a ground delay program for ${esc(iata)}</b> (announced ${utc(prop.sent)}). ${PROP_NOTE}</p></div>`;
  html += `<div class="dr-sec"><h3>FAA status now</h3><p>${s.lines.length ? s.lines.map(esc).join('<br>') : a.region === 'US' ? (fresh('faa') ? 'No ground stops, delay programs or closures.' : 'No live FAA data.') : 'Outside the US: no FAA programs. Live delay data for this region is not available.'}</p></div>`;
  html += airportOutlookSection(iata);
  html += `<div class="dr-sec"><h3>Weather now (METAR)</h3>${m ? `<dl class="kv"><dt>Conditions</dt><dd>${esc(CAT_TEXT[m.fltCat] || m.fltCat || '?')}</dd>${m.wx ? `<dt>Weather</dt><dd>${esc(m.wx)}</dd>` : ''}<dt>Wind</dt><dd>${m.windKt != null ? m.windKt + ' kt' + (m.gustKt ? ', gusts ' + m.gustKt + ' kt' : '') : '?'}</dd><dt>Visibility</dt><dd>${m.visSm != null ? m.visSm + '+ mi'.slice(m.visSm >= 10 ? 0 : 1) : '?'}</dd><dt>Observed</dt><dd>${utc(m.obsTime)}</dd></dl><div class="raw">${esc(m.raw)}</div>` : '<p>No live weather report.</p>'}</div>`;
  html += tafSection(iata);
  const hw = fresh('usHubWx') && feed('usHubWx').data;
  if (hw && hw.hourly[iata]) {
    const h = hw.hourly[iata], start = Math.floor(Date.now() / 3600000) * 3600000;
    const rows = hw.times.map((t, j) => [t, j]).filter(([t]) => Date.parse(t + ':00Z') >= start).slice(0, 4)
      .map(([t, j]) => `<tr><td class="mono">${utc(t + ':00Z')}</td><td>${WMO(h.weather_code[j] || 0)}</td><td>${Math.round(h.wind_gusts_10m[j] || 0)} mph</td><td>${h.visibility[j] != null ? (h.visibility[j] / 1609).toFixed(1) + ' mi' : '?'}</td><td class="mono">${hubPointsAt(h, j).toFixed(1)}</td></tr>`).join('');
    html += `<div class="dr-sec"><h3>Score input · hub weather forecast (Open-Meteo)</h3><table class="hubhrs"><tr><th>Hour</th><th>Weather</th><th>Gusts</th><th>Visibility</th><th>Points</th></tr>${rows}</table><p class="sub">Points feed the weather input of the GAPS score.</p></div>`;
  }
  const adv = feed('faaAdvisories') && feed('faaAdvisories').data;
  if (a.region === 'US') {
    const day = adv ? adv.programs.filter(p => p.airport === iata && Date.now() - Date.parse(p.sent) <= 864e5) : null;
    html += `<div class="dr-sec"><h3>FAA programs issued, last 24 hours</h3>${day == null ? '<p>No live advisory data.</p>' : day.length ? `<ul class="dr-list">${day.map(p => `<li><span>${p.type === 'GS' ? 'Ground stop' : 'Ground delay program'}</span><span class="mono">${utc(p.sent)}</span></li>`).join('')}</ul>` : '<p>None in the last 24 hours.</p>'}</div>`;
  }
  const ht = fresh('hubTraffic') && feed('hubTraffic').data.hubs[iata];
  if (ht) html += `<div class="dr-sec"><h3>Aircraft nearby</h3><p>${ht.airborne} airborne and ${ht.total - ht.airborne} on the ground within ${feed('hubTraffic').data.radiusNm} nm (adsb.lol volunteer receivers) · ${asOf('hubTraffic')}</p></div>`;
  html += `<div class="dr-sec"><h3>More</h3><div class="dr-links"><a href="https://aviationweather.gov/data/metar/?id=${esc(a.icao)}&taf=1" target="_blank" rel="noopener">METAR and TAF at AviationWeather.gov</a>${a.region === 'US' ? '<a href="https://nasstatus.faa.gov/" target="_blank" rel="noopener">FAA NAS Status</a>' : ''}<a href="https://www.flightaware.com/live/airport/${esc(a.icao)}" target="_blank" rel="noopener">Flights on FlightAware</a></div><p class="sub">Link to this page: dashboardrunway.live/#${esc(a.iata)}</p></div>`;
  $('drBody').innerHTML = html;
  if (el.hidden) { LAST_FOCUS = document.activeElement; el.hidden = false; document.body.style.overflow = 'hidden'; }
  if (focus) { el.querySelector('.drawer-x').focus(); if (location.hash !== '#' + iata) history.replaceState(null, '', '#' + iata); }
}
function closeAirport() {
  const el = $('drawer'); if (el.hidden) return;
  el.hidden = true; document.body.style.overflow = ''; OPEN_AP = null;
  history.replaceState(null, '', location.pathname + location.search);
  if (LAST_FOCUS && LAST_FOCUS.focus) LAST_FOCUS.focus();
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-ap]'); if (b) { openAirport(b.dataset.ap); return; }
  if (e.target.closest('[data-close]')) closeAirport();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeAirport(); });
$('map').addEventListener('click', ev => {
  if (!MAPGEOM) return;
  const r = $('map').getBoundingClientRect(), mx = ev.clientX - r.left, my = ev.clientY - r.top;
  let best = null, bd = 16; HUBS.forEach(h => { const d = Math.hypot(h.X - mx, h.Y - my); if (d < bd) { bd = d; best = h; } });
  if (best) openAirport(best.iata);
});
window.addEventListener('hashchange', () => { const c = location.hash.slice(1).toUpperCase(); if (/^[A-Z]{3}$/.test(c)) openAirport(c); else closeAirport(); });

// ---------------------------------------------------------------- per-airport outlooks
let APT = null; // airport backtest results (per-airport test scores)
const APO_DRIVER = { wxNext3: 'weather here', own3: 'recent programs here', own24: 'programs here today', others3: 'programs elsewhere', tod: 'time of day' };
function airportOutlook(iata) { const A = SNAP && SNAP.scores && SNAP.scores.airports; return A && fresh('usHubWx') && fresh('faaAdvisories') ? A[iata] || null : null; }
function apoDriver(o) {
  const c = Object.entries(o.contributions || {}).filter(([k]) => k !== 'tod').sort((a, b) => b[1] - a[1])[0];
  return c && c[1] > 0.25 ? APO_DRIVER[c[0]] : null;
}
function airportOutlookSection(iata) {
  const o = airportOutlook(iata); if (!o) return '';
  const C = o.contributions || {}, bt = APT && APT.byAirport && APT.byAirport[iata];
  const rows = ['own3', 'own24', 'others3', 'wxNext3', 'tod'].filter(k => k in C).map(k => {
    const c = C[k], w = clamp(Math.abs(c) / 2.5 * 50, 0, 50);
    return `<div class="drv"><span>${APO_DRIVER[k][0].toUpperCase() + APO_DRIVER[k].slice(1)}</span><span class="bar"><span style="${c >= 0 ? `left:50%;width:${w}%;background:#b91c1c` : `left:${50 - w}%;width:${w}%;background:#15803d`}"></span></span><span class="val">${Math.abs(c) < 0.05 ? '0.0' : (c > 0 ? '+' : '−') + Math.abs(c).toFixed(1)}</span></div>`;
  }).join('');
  const F = o.features;
  const tested = bt ? (bt.eventsTest < 15 ? `Too few programs here in testing (${bt.eventsTest}) to judge this airport on its own; the pooled score across all 15 hubs is ${APT.pooled.model.aucTest.toFixed(2)}.` : `Tested score at ${iata}: ${bt.aucModel.toFixed(2)} (usual-rate-only: ${bt.aucTod.toFixed(2)}; 0.5 = coin flip).`) : '';
  return `<div class="dr-sec"><h3>Outlook · next 3 hours</h3>
    <p style="font-size:15px;color:var(--ink)"><b class="mono" style="font-size:26px;color:${COL10(o.score10)}">${o.score10}/10</b> · <b>${esc(word10(o.score10)[0])}</b> for ${esc(iata)} (5 = average for this airport).</p>
    <div class="s10" style="margin:6px 0 8px" aria-hidden="true">${strip10(o.score10)}</div>
    <p class="sub">Estimated chance of a new ground stop or delay program here in the next 3 hours: about ${o.p < 0.1 ? (o.p * 100).toFixed(1) : Math.round(o.p * 100)}%. The score compares that with all past hours at ${esc(iata)}, so busy times of day and stormy days score higher.</p>
    <div class="drivers" style="margin-top:8px">${rows}</div>
    <p class="sub">Inputs now: ${F.own3} program(s) here in the last ~3 h, ${F.own24} in the last 24 h, ${F.others3} elsewhere in the US in the last ~3 h, weather ${F.wxNext3.toFixed(1)} pts over the next 3 h. ${tested} A program already in effect makes a new one less likely, not more.</p></div>`;
}
getJSON('data/airport-backtest.json', 15000).then(j => { APT = j; if (OPEN_AP) openAirport(OPEN_AP, false); }).catch(() => {});

// ---------------------------------------------------------------- zoomable map (MapLibre + OpenFreeMap)
// Falls back to the canvas map above if MapLibre, WebGL or the base map is unavailable.
const VIEWS = { world: [[-170, -50], [178, 72]], us: [[-125, 23], [-66, 50]], europe: [[-12, 35], [32, 60]], asia: [[90, -12], [150, 46]] };
const STATUS_COLOR = { high: '#b91c1c', watch: '#b45309', normal: '#15803d', unknown: '#94a3b8' };
const HAZ_COLOR = { TS: '#ea580c', TURB: '#7c3aed', ICE: '#0284c7', VA: '#475569' };
const fc = features => ({ type: 'FeatureCollection', features });
function glData() {
  const tk = trafficKey(), d = tk && feed(tk).data, cell = (d && d.densityCellDeg) || 3;
  const dens = d && d.density ? d.density.map(([i, j, n]) => { const x0 = i * cell - 180, y0 = j * cell - 90;
    return { type: 'Feature', properties: { n }, geometry: { type: 'Polygon', coordinates: [[[x0, y0], [x0 + cell, y0], [x0 + cell, y0 + cell], [x0, y0 + cell], [x0, y0]]] } }; }) : [];
  const sig = fresh('sigmet') ? feed('sigmet').data.items.map(s => ({ type: 'Feature', properties: { hazard: s.hazard, color: HAZ_COLOR[s.hazard] || '#64748b', fir: s.fir || '', top: s.top || '', base: s.base || '', validTo: s.validTo },
    geometry: s.poly ? { type: 'Polygon', coordinates: [s.poly] } : { type: 'Point', coordinates: [s.lon, s.lat] } })) : [];
  const aps = ((SNAP && SNAP.airports) || []).map(a => { const s = hubStatus(a), o = airportOutlook(a.iata);
    return { type: 'Feature', properties: { iata: a.iata, status: s.status, color: STATUS_COLOR[s.status], label: s.status === 'high' || s.status === 'watch' ? s.label : a.iata, rank: { high: 3, watch: 2, normal: 1, unknown: 0 }[s.status], outlook: o ? pct(o.p) : '' },
      geometry: { type: 'Point', coordinates: [a.lon, a.lat] } }; });
  const em = fresh('emergencies') ? feed('emergencies').data.items.map(a => ({ type: 'Feature', properties: { label: a.callsign + ' ' + a.code }, geometry: { type: 'Point', coordinates: [a.lon, a.lat] } })) : [];
  return { density: fc(dens), sigmets: fc(sig), airports: fc(aps), emergencies: fc(em), maxN: d && d.density && d.density.length ? Math.max(...d.density.map(x => x[2])) : 1 };
}
function updateGL() {
  if (!GL_READY) return;
  mapFoot();
  const D = glData();
  ['density', 'sigmets', 'airports', 'emergencies'].forEach(k => GL.getSource(k).setData(D[k]));
  // shading by aircraft count; fades as you zoom in, where 3-degree squares look coarse
  const byCount = max => ['interpolate', ['linear'], ['ln', ['+', 1, ['get', 'n']]], 0, 0.03, Math.log(1 + D.maxN), max];
  GL.setPaintProperty('density', 'fill-opacity', ['interpolate', ['linear'], ['zoom'], 1.5, byCount(0.5), 4.5, byCount(0.18)]);
}
function glAirportPopup(iata) {
  const a = ((SNAP && SNAP.airports) || []).find(x => x.iata === iata); if (!a) return '';
  const s = hubStatus(a), m = s.metar, o = airportOutlook(iata);
  return `<b>${esc(a.iata)}</b> · ${esc(a.name || a.icao)}<br>${s.lines.length ? s.lines.map(esc).join('<br>') : s.status === 'unknown' ? 'No live data' : a.region === 'US' ? 'No FAA programs' : 'No free live delay data here'}${o && Number.isFinite(o.score10) ? `<br>Next 3 h: <b>${o.score10}/10</b> · ${esc(word10(o.score10)[0].toLowerCase())} for this airport` : ''}${m ? `<br>Weather: ${esc(m.fltCat || '?')}${m.wx ? ' · ' + esc(m.wx) : ''}<div class="raw">${esc(m.raw)}</div>` : ''}<br><i>Click for full details</i>`;
}
function initGL() {
  const box = $('mapgl');
  const fail = () => { if (GL) { try { GL.remove(); } catch (e) {} } GL = null; GL_READY = false; box.hidden = true; $('map').hidden = false; document.querySelector('.mapviews').hidden = true; drawMap(); };
  const webgl = (() => { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch (e) { return false; } })();
  if (!window.maplibregl || !webgl) return fail();
  box.hidden = false; $('map').hidden = true; document.querySelector('.mapviews').hidden = false;
  const timer = setTimeout(() => { if (!GL_READY) fail(); }, 12000);
  try {
    GL = new maplibregl.Map({ container: box, style: 'https://tiles.openfreemap.org/styles/positron', bounds: VIEWS.world, renderWorldCopies: true, attributionControl: { compact: true }, cooperativeGestures: window.matchMedia('(pointer: coarse)').matches });
  } catch (e) { clearTimeout(timer); return fail(); }
  GL.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
  GL.on('error', e => { if (!GL_READY) { clearTimeout(timer); fail(); } });
  GL.on('load', () => {
    clearTimeout(timer);
    const firstSymbol = (GL.getStyle().layers.find(l => l.type === 'symbol') || {}).id;
    const D = glData();
    ['density', 'sigmets', 'airports', 'emergencies'].forEach(k => GL.addSource(k, { type: 'geojson', data: D[k] }));
    GL.addLayer({ id: 'density', type: 'fill', source: 'density', paint: { 'fill-color': '#1d4ed8', 'fill-opacity': 0.25, 'fill-outline-color': 'rgba(0,0,0,0)', 'fill-antialias': false } }, firstSymbol);
    GL.addLayer({ id: 'sigmet-fill', type: 'fill', source: 'sigmets', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.15 } }, firstSymbol);
    GL.addLayer({ id: 'sigmet-line', type: 'line', source: 'sigmets', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'line-color': ['get', 'color'], 'line-width': 1.2, 'line-opacity': 0.8 } }, firstSymbol);
    GL.addLayer({ id: 'sigmet-pt', type: 'circle', source: 'sigmets', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-color': ['get', 'color'], 'circle-radius': 4, 'circle-opacity': 0.8 } });
    GL.addLayer({ id: 'emergencies', type: 'circle', source: 'emergencies', paint: { 'circle-color': '#b91c1c', 'circle-radius': 6, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
    GL.addLayer({ id: 'airports', type: 'circle', source: 'airports', layout: { 'circle-sort-key': ['get', 'rank'] }, paint: {
      'circle-color': ['get', 'color'], 'circle-radius': ['match', ['get', 'status'], 'high', 8, 'watch', 7, 5], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
    GL.addLayer({ id: 'airport-labels', type: 'symbol', source: 'airports', layout: {
      'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 11, 'text-offset': [0.9, 0], 'text-anchor': 'left', 'text-optional': true, 'symbol-sort-key': ['-', 3, ['get', 'rank']] },
      paint: { 'text-color': ['match', ['get', 'status'], 'high', '#991b1b', 'watch', '#92400e', '#0b2a4a'], 'text-halo-color': '#fff', 'text-halo-width': 1.5 } });
    GL_READY = true; updateGL();
    const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 10 });
    GL.on('mouseenter', 'airports', e => { GL.getCanvas().style.cursor = 'pointer'; popup.setLngLat(e.features[0].geometry.coordinates).setHTML(glAirportPopup(e.features[0].properties.iata)).addTo(GL); });
    GL.on('mouseleave', 'airports', () => { GL.getCanvas().style.cursor = ''; popup.remove(); });
    GL.on('click', 'airports', e => { popup.remove(); openAirport(e.features[0].properties.iata); });
    GL.on('click', 'sigmet-fill', e => { const p = e.features[0].properties, names = { TS: 'Thunderstorm', TURB: 'Turbulence', ICE: 'Icing', VA: 'Volcanic ash', MTW: 'Mountain wave' };
      new maplibregl.Popup({ offset: 6 }).setLngLat(e.lngLat).setHTML(`<b>${esc(names[p.hazard] || p.hazard)} SIGMET</b><br>${esc(p.fir)}${p.base || p.top ? `<br>${p.base ? 'from ' + Number(p.base).toLocaleString() + ' ft ' : ''}${p.top ? 'to ' + Number(p.top).toLocaleString() + ' ft' : ''}` : ''}<br>Valid until ${utc(p.validTo)}`).addTo(GL); });
  });
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-view]'); if (!b || !GL) return;
  GL.fitBounds(VIEWS[b.dataset.view], { padding: 20, duration: 800 });
  document.querySelectorAll('[data-view]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
});
(function loadGL() {
  const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'vendor/maplibre/maplibre-gl.css'; document.head.appendChild(css);
  const js = document.createElement('script'); js.src = 'vendor/maplibre/maplibre-gl.js'; js.onload = initGL; js.onerror = () => { document.querySelector('.mapviews').hidden = true; };
  document.head.appendChild(js);
})();

// ---------------------------------------------------------------- test results: what predicts a rough 3 hours
function liveTag(keys, provider) {
  const ages = keys.map(k => { const kk = k === 'traffic' ? trafficKey() : k; const f = kk && feed(kk); return f && f.data && f.fetchedAt ? { k, age: (Date.now() - Date.parse(f.fetchedAt)) / 60000, live: fresh(kk) } : { k, age: null, live: false }; });
  const allLive = ages.every(a => a.live), worst = Math.max(...ages.map(a => a.age ?? Infinity));
  const state = allLive ? `<i class="ld on"></i>live · ${worst < 1 ? 'just now' : Math.round(worst) + ' min ago'}` : ages.some(a => a.age != null) ? '<i class="ld old"></i>out of date' : '<i class="ld off"></i>no data';
  return `<span class="src">${esc(provider)} · ${state}</span>`;
}
function renderSnapshot() {
  const el = $('predRows'); if (!el || !TRACK || !TRACK.predictors) return;
  const P = TRACK.predictors, auc = k => P[k] && P[k].y3big && P[k].y3big.aucTest;
  const rows = [
    ['The GAPS score (all 3 combined)', TRACK.score1to10 && TRACK.score1to10.aucTest, 'score'],
    ['Time of day', auc('tod'), 'used'],
    ['Time of day and month (season)', auc('season'), 'used'],
    ['Recent FAA programs', auc('persist'), 'used'],
    ['Weather forecast at 15 US hubs', auc('usHubStressNext3'), 'used'],
    ['Storm energy at 15 US hubs', auc('capeNext6'), 'used'],
    ['Upper-air winds (jet stream) *', auc('jet'), 'no'],
    ['Count of hubs with thunderstorms', auc('usStorms'), 'no'],
    ['Weather at 8 world points *', auc('weather'), 'no'],
    ['Real airport weather reports', auc('metar'), 'dup'],
    ['FAA programs so far today', auc('today'), 'dup'],
    ['FAA "proposed" delay programs *', auc('proposed3'), 'dup'],
    ['FAA airport delay advisories *', auc('delayAdv3'), 'dup'],
  ].filter(r => Number.isFinite(r[1]));
  const W = v => clamp((v - 0.4) / 0.6 * 100, 0, 100);
  el.innerHTML = rows.map(([n, v, k]) => `<div class="pr ${k}"><span class="pn">${esc(n)}</span><span class="pb"><i style="width:${W(v)}%"></i><em style="left:${W(0.5)}%"></em></span><span class="pv">${Math.round(v * 100)}%</span><span class="pt">${k === 'score' ? 'the score' : k === 'used' ? 'used' : k === 'dup' ? 'not used: no extra warning' : 'not used: coin flip'}</span></div>`).join('') +
    `<div class="pr axis"><span></span><span class="pb"><em style="left:${W(0.5)}%"></em><small style="left:${W(0.5)}%">coin flip</small></span><span></span><span></span></div>`;
}
