// Shared by the dashboard, the Method page and the Sources page: small helpers,
// the live snapshot and its age, the score worked out step by step, and the
// data sources table. Load it before the page's own script.
'use strict';

const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const pct = p => Number.isFinite(p) ? Math.round(p * 100) + '%' : '--';
const utc = t => { const d = new Date(t); return isNaN(d) ? '--' : String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0') + ' UTC'; };
// Times are shown in the visitor's own time zone. UTC is kept beside them where
// aviation readers need it.
const at = t => { const d = new Date(t); return isNaN(d) ? '--' : d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }); };
const both = t => isNaN(new Date(t)) ? '--' : isUTC(t) ? utc(t) : `${at(t)} (${utc(t)})`;
const isUTC = t => new Date(t).getTimezoneOffset() === 0 && / (UTC|GMT)$/.test(at(t));

let SNAP = null, SNAP_ERR = null; // the latest snapshot from /api/live

// ---------------------------------------------------------------- freshness
const MAX_AGE = { taf: 120, hubTraffic: 30, faaAdvisories: 30, usHubWx: 90, faa: 25, opensky: 25, adsblol: 25, adsbfi: 25, metar: 90, sigmet: 60, openmeteo: 90, kp: 240, emergencies: 30 };
const feed = k => (SNAP && SNAP.feeds && SNAP.feeds[k]) || null;
const ageMin = k => { const f = feed(k); return f && f.data && f.fetchedAt ? (Date.now() - Date.parse(f.fetchedAt)) / 60000 : Infinity; };
const fresh = k => ageMin(k) <= (MAX_AGE[k] || 30);
const trafficKey = () => fresh('opensky') ? 'opensky' : fresh('adsblol') ? 'adsblol' : fresh('adsbfi') ? 'adsbfi' : null;
const asOf = k => { const f = feed(k); if (!f || !f.data) return 'no data'; return (fresh(k) ? 'as of ' : 'out of date · last ') + at(f.fetchedAt); };


async function getJSON(url, ms) {
  const opts = { cache: 'no-store' }; if (window.AbortSignal && AbortSignal.timeout) opts.signal = AbortSignal.timeout(ms);
  const r = await fetch(url, opts); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json();
}

// ---------------------------------------------------------------- the 1-10 scale (5 = average)
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WORDS10 = [[2, 'Very low', 'low'], [4, 'Below average', 'low'], [5, 'Average', 'none'], [7, 'Above average', 'elevated'], [10, 'Well above average', 'high']];
const word10 = s => { const w = WORDS10.find(x => s <= x[0]); return [w[1], w[2]]; };
const COL10 = s => s <= 2 ? '#15803d' : s <= 4 ? '#65a30d' : s === 5 ? '#64748b' : s <= 7 ? '#c2410c' : '#b91c1c';
const strip10 = s => Array.from({ length: 10 }, (_, i) => `<span class="${i < s ? 'on' : ''}${i === 4 ? ' avg' : ''}" style="--c:${COL10(s)}"></span>`).join('');
function outlookNow() { const O = SNAP && SNAP.scores && SNAP.scores.outlook; return O && fresh('usHubWx') && fresh('faaAdvisories') ? O : null; }


function liveTag(keys, provider) {
  const ages = keys.map(k => { const kk = k === 'traffic' ? trafficKey() : k; const f = kk && feed(kk); return f && f.data && f.fetchedAt ? { k, age: (Date.now() - Date.parse(f.fetchedAt)) / 60000, live: fresh(kk) } : { k, age: null, live: false }; });
  const allLive = ages.every(a => a.live), worst = Math.max(...ages.map(a => a.age ?? Infinity));
  const state = allLive ? `<i class="ld on"></i>live · ${worst < 1 ? 'just now' : Math.round(worst) + ' min ago'}` : ages.some(a => a.age != null) ? '<i class="ld old"></i>out of date' : '<i class="ld off"></i>no data';
  return `<span class="src">${esc(provider)} · ${state}</span>`;
}

// ---------------------------------------------------------------- the score worked out (Method page)
function renderScoreMath() {
  const el = $('inputs10'); if (!el) return;
  const O = outlookNow(), S = O && SNAP.scores.scale;
  if (!S) {
    el.innerHTML = `<span class="sub">${SNAP ? 'The score is unavailable right now: it needs live FAA advisories and the US hub forecast.' : SNAP_ERR ? 'Cannot reach the GAPS data server. Retrying every 2 minutes.' : 'Loading live data…'}</span>`; $('calc').innerHTML = '';
    return;
  }
  const sc = S.score, W = S.weights, I = S.inputs, F = O.features;
  const d = new Date(), hh = String(d.getUTCHours()).padStart(2, '0');
  const rows = [['Time of day and season', I.tod.score, W.tod], ['Recent FAA programs', I.persist.score, W.persist], ['Weather at US hubs', I.weather.score, W.usHubStressNext3]];
  const n2 = x => String(Math.round(x * 100) / 100);
  const src = [['Clock and calendar, rated with 2 years of FAA records', []], ['FAA advisories', ['faaAdvisories']], ['Open-Meteo forecast', ['usHubWx']]];
  const why = [`${hh}:00 UTC on a ${d.getUTCDay() % 6 === 0 ? 'weekend' : 'weekday'} in ${MONTHS[d.getUTCMonth()]}, ${I.tod.score >= 6 ? 'usually a busy time' : I.tod.score <= 4 ? 'usually a quiet time' : 'an ordinary time'} for FAA programs`,
    `${F.persist} new ground stop${F.persist === 1 ? '' : 's'} or delay program${F.persist === 1 ? '' : 's'} in the last 3 hours (a typical hour has ${I.medians.persist})`,
    `forecast storms, fog, low cloud and gusts at 15 hubs: ${F.usHubStressNext3.toFixed(1)} points (typical ${I.medians.weather})${Number.isFinite(F.capeNext6) ? `, plus storm energy (how ready the air is to build thunderstorms) over the next 6 h: ${F.capeNext6.toFixed(1)} (typical ${Number.isFinite(I.medians.capeNext6) ? I.medians.capeNext6.toFixed(1) : '–'})` : ''}`];
  const parts = rows.map(([n, s1, w], i) => ({ n, s1, w, c: s1 * w, why: why[i], src: src[i] }));
  el.innerHTML = parts.map((x, i) => `<div class="i3">
    <div class="i3h"><span class="i3n">${i + 1}. ${esc(x.n)}</span><span class="i3s" style="color:${COL10(x.s1)}">${x.s1}<small>/10</small></span><span class="i3w">× ${Math.round(x.w * 100)}% weight</span><span class="i3c">= ${n2(x.c)}</span></div>
    <div class="s10" aria-hidden="true">${strip10(x.s1)}</div>
    <div class="i3m">${esc(word10(x.s1)[0])}. Based on ${esc(x.why)}.</div>
    ${x.src[1].length ? liveTag(x.src[1], x.src[0]) : `<span class="src">${esc(x.src[0])}</span>`}</div>`).join('');
  const tot = parts.reduce((a, x) => a + x.c, 0);
  $('calc').innerHTML = `<span>Add them up: ${parts.map(x => n2(x.c)).join(' + ')} = ${n2(tot)}</span><span>rounds to <b style="color:${COL10(sc)}">${sc}/10</b></span>`;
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
    return `<tr><td><b>${esc(x.name)}</b><small>${esc(x.what)}</small></td><td>${esc(by)}</td><td class="mono">${s.has && s.f.sourceTime ? at(s.f.sourceTime) : '<span class="sub">not given</span>'}</td><td class="mono">${s.has ? ago(s.f.fetchedAt) : '--'}</td><td><span class="pill ${c}">${t}</span></td></tr>`;
  }).join('') + '<tr><td><b>Delays outside the US</b><small>Europe, Asia and other regions</small></td><td>None connected</td><td>--</td><td>--</td><td><span class="pill none">Not covered</span></td></tr>';
}
