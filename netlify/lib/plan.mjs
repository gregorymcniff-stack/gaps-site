// FAA Command Center operations plan ("ATCSCC ADVZY ... OPERATIONS PLAN").
// The plan is a numbered advisory, reissued after each planning webinar (about
// every two hours). It is plain text with fixed section headings, so every
// section is read by its heading and an unknown layout is an error, never an
// empty plan. The FAA's own wording is kept beside every value read from it.

const HOUR = 3600e3, DAY = 864e5;
export const PLAN_URL = 'https://www.fly.faa.gov/adv/adv_spt';
export const PREV_PLAN_URL = 'https://www.fly.faa.gov/adv/adv_spt_prev';

const SECTIONS = [
  ['staffing', /^STAFFING TRIGGER/], ['terminalConstraints', /^TERMINAL CONSTRAINTS/], ['terminalActive', /^TERMINAL ACTIVE/], ['terminalPlanned', /^TERMINAL PLANNED/],
  ['enRouteConstraints', /^EN ROUTE CONSTRAINTS/], ['enRouteActive', /^EN ROUTE ACTIVE/], ['enRoutePlanned', /^EN ROUTE PLANNED/],
  ['routes', /^CDRS\/SWAP/], ['runways', /^RUNWAY\/EQUIPMENT/], ['afpActive', /^AIRSPACE FLOW PROGRAM\(S\) ACTIVE/], ['afpPlanned', /^AIRSPACE FLOW PROGRAM\(S\) PLANNED/],
  ['launches', /^PLANNED LAUNCH/], ['flightChecks', /^FLIGHT CHECK/], ['vip', /^VIP MOVEMENT/],
];
const REQUIRED = ['staffing', 'terminalConstraints', 'terminalActive', 'terminalPlanned', 'enRouteActive', 'enRoutePlanned'];

const decode = s => s.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&');

// The plan gives clock times only ("AFTER 1500"). Each one is placed on the day
// that puts it between `back` hours before the plan was issued and a day later.
export function clockToMs(clock, issuedMs, back) {
  const [, day, hhmm] = /^(?:(\d\d)\/)?(\d{4})$/.exec(clock) || []; if (!hhmm) return null;
  const h = +hhmm.slice(0, 2), m = +hhmm.slice(2); if (h > 24 || m > 59) return null;
  let t = Math.floor(issuedMs / DAY) * DAY + h * HOUR + m * 60e3;
  if (day) { for (let k = 0; k < 7; k++) if (new Date(t + k * DAY - m * 60e3 - h * HOUR).getUTCDate() === +day) return t + k * DAY; return null; } // "29/0200" names the day
  while (t < issuedMs - back * HOUR) t += DAY;
  while (t >= issuedMs + (24 - back) * HOUR) t -= DAY;
  return t;
}
// An end time up to an hour before issue has just passed; earlier than that it means tomorrow.
const iso = ms => (ms == null ? null : new Date(ms).toISOString());
const CODES = /^([A-Z][A-Z0-9]{2}(?:\/[A-Z][A-Z0-9]{2})*)\s+(.*)$/;

// "UNTIL 0300 -ZHU LFK AREA", "AFTER 1500 -SFO GROUND STOP POSSIBLE", "2145Z-0100Z -BNA ATCT", "0000  0400 -PHL TRACON"
export function parseTimed(line, issuedMs) {
  const T = '((?:\\d\\d/)?\\d{4})Z?';
  let m, from = null, until = null, text;
  if ((m = new RegExp(`^UNTIL\\s+${T}\\s*-?\\s*(.+)$`).exec(line))) { until = clockToMs(m[1], issuedMs, 1); text = m[2]; }
  else if ((m = new RegExp(`^AFTER\\s+${T}\\s*-?\\s*(.+)$`).exec(line))) { from = clockToMs(m[1], issuedMs, 4); text = m[2]; }
  else if ((m = new RegExp(`^${T}\\s*-?\\s*${T}\\s*-?\\s*(.+)$`).exec(line))) { until = clockToMs(m[2], issuedMs, 1); from = clockToMs(m[1], issuedMs, 4); if (from != null && until != null && from > until) from -= DAY; text = m[3]; }
  else return { raw: line, from: null, until: null, text: line, airports: [], likelihood: null };
  text = text.trim();
  const c = CODES.exec(text), like = /\b(POSSIBLE|PROBABLE|EXPECTED)/.exec(text);
  return { raw: line, from: iso(from), until: iso(until), text, airports: c ? [...new Set(c[1].split('/'))] : [], likelihood: like ? like[1].toLowerCase() : null };
}

function parseLaunches(lines) {
  const out = [], win = s => {
    const m = /^(\d\d)\/(\d\d)\/(\d\d)\s+(\d\d)(\d\d)Z?\s*-\s*(?:(\d\d)\/)?(\d\d)(\d\d)Z/.exec(s); if (!m) return null;
    const day = Date.UTC(2000 + +m[3], +m[1] - 1, +m[2]), start = day + +m[4] * HOUR + +m[5] * 60e3;
    let end = day + +m[7] * HOUR + +m[8] * 60e3;
    if (m[6]) end += ((+m[6] - +m[2] + 31) % 31) * DAY; else if (end <= start) end += DAY;
    return { start: iso(start), end: iso(end) };
  };
  for (const l of lines) {
    const p = /^(PRIMARY|BACKUP):\s*(.*)$/.exec(l);
    if (!p) out.push({ name: l, primary: null, backup: null });
    else if (out.length) out[out.length - 1][p[1].toLowerCase()] = win(p[2]);
  }
  return out.filter(x => x.primary || x.backup);
}

export function parsePlan(html) {
  const pre = /<PRE>([\s\S]*?)<\/PRE>/i.exec(html); if (!pre) throw new Error('no operations plan text on the page');
  const head = decode(html).replace(/\s+/g, ' '), num = /ATCSCC ADVZY (\d+) DCC (\d\d\/\d\d\/\d{4})/.exec(head);
  const lines = decode(pre[1]).split(/\r?\n/).map(l => l.replace(/[\t\u0096\u2013]+/g, ' ').replace(/\s+/g, ' ').trim());
  const foot = lines.map(l => /^(\d\d)\/(\d\d)\/(\d\d) (\d\d):(\d\d)\b/.exec(l)).find(Boolean); if (!foot) throw new Error('operations plan has no issue time');
  const issuedMs = Date.UTC(2000 + +foot[1], +foot[2] - 1, +foot[3], +foot[4], +foot[5]);
  const S = {}, notes = []; let cur = 'notes', web = null;
  for (const l of lines) {
    const w = /^NEXT PLANNING WEBINAR:\s*(\d{4})/.exec(l); if (w) { web = w[1]; cur = null; continue; }
    if (/^NEXT PLANNING/.test(l)) { cur = null; continue; }
    const sec = SECTIONS.find(([, re]) => re.test(l)); if (sec) { cur = sec[0]; S[cur] = []; continue; }
    if (cur === 'notes') { if (!/^EVENT TIME/.test(l)) notes.push(/^[_*\-=\s]*$/.test(l) ? '' : l); } else if (cur && l && !/^NONE\.?$/.test(l) && !/^[_*-]+$/.test(l)) S[cur].push(l);
  }
  const lost = REQUIRED.filter(k => !S[k]); if (lost.length) throw new Error('operations plan layout changed: missing ' + lost.join(', '));
  const timed = k => (S[k] || []).map(l => parseTimed(l, issuedMs));
  // A constraint line lists places and one cause: "BOS/N90/PHL - WIND"
  const constraints = k => (S[k] || []).map(l => { const m = /^([A-Z0-9/ ]+?)\s*-\s*(.+)$/.exec(l); return m ? { places: m[1].split('/').map(x => x.trim()).filter(Boolean), cause: m[2], raw: l } : { places: [], cause: l, raw: l }; });
  return {
    number: num ? num[1] : null, issued: iso(issuedMs), nextWebinar: web ? iso(clockToMs(web, issuedMs, 0)) : null,
    notes: notes.join('\n').split(/\n{2,}/).map(p => p.replace(/\n/g, ' ').trim()).filter(Boolean),
    staffing: timed('staffing'), terminalConstraints: constraints('terminalConstraints'), terminalActive: timed('terminalActive'), terminalPlanned: timed('terminalPlanned'),
    enRouteConstraints: constraints('enRouteConstraints'), enRouteActive: timed('enRouteActive'), enRoutePlanned: timed('enRoutePlanned'), routes: timed('routes'),
    afpActive: timed('afpActive'), afpPlanned: timed('afpPlanned'), runways: constraints('runways'), launches: parseLaunches(S.launches || []),
  };
}

// What the newest plan added or dropped since the one before it, grouped.
// Terminal programs are compared airport by airport, because the FAA often
// regroups them ("JFK/LGA" becoming "JFK"). An item whose time simply ran out
// is not reported as dropped, nor is a planned program that has now started.
const RANK = { possible: 1, probable: 2, expected: 3 };
export function planChanges(now, prev) {
  if (!prev || prev.issued >= now.issued) return null;
  const t = Date.parse(now.issued), over = x => x.until && Date.parse(x.until) <= t, items = [];
  const add = (group, change, list) => { if (list.length) items.push({ group, change, list }); };
  const planned = p => { const m = new Map(); for (const x of p.terminalPlanned) if (!over(x)) for (const a of x.airports) if (!m.has(a) || (RANK[x.likelihood] || 0) > (RANK[m.get(a)] || 0)) m.set(a, x.likelihood); return m; };
  const texts = (p, k) => [...new Set(p[k].filter(x => !over(x)).map(x => x.text))], diff = (a, b) => a.filter(x => !b.includes(x));
  const both = (group, k) => { const A = texts(now, k), B = texts(prev, k); add(group, 'added', diff(A, B)); add(group, 'dropped', diff(B, A)); };
  both('Staffing triggers', 'staffing');
  both('Programs in effect', 'terminalActive');
  const A = planned(now), B = planned(prev), active = new Set(now.terminalActive.flatMap(x => x.airports)), g = 'Programs planned';
  add(g, 'added', [...A].filter(([a]) => !B.has(a)).map(([a, l]) => a + (l ? ' ' + l : '')));
  add(g, 'raised', [...A].filter(([a, l]) => B.has(a) && (RANK[l] || 0) > (RANK[B.get(a)] || 0)).map(([a, l]) => `${a} to ${l}`));
  add(g, 'lowered', [...A].filter(([a, l]) => B.has(a) && RANK[l] < (RANK[B.get(a)] || 0)).map(([a, l]) => `${a} to ${l}`));
  add(g, 'dropped', [...B.keys()].filter(a => !A.has(a) && !active.has(a)));
  both('Airspace flow programs', 'afpActive');
  both('Airspace flow programs planned', 'afpPlanned');
  return { since: prev.issued, number: prev.number, items };
}
