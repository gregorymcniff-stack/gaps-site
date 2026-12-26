import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parsePlan, parseTimed, clockToMs, planChanges } from '../netlify/lib/plan.mjs';
import { parseAirportEvents } from '../netlify/lib/feeds.mjs';

const read = f => fs.readFileSync(new URL('./fixtures/' + f, import.meta.url), 'latin1');
const winter = parsePlan(read('faa-plan.html')), summer = parsePlan(read('faa-plan-summer.html'));

test('plan: number, issue time and next webinar', () => {
  assert.equal(winter.number, '025');
  assert.equal(winter.issued, '2026-12-26T01:13:00.000Z');
  assert.equal(winter.nextWebinar, '2026-12-26T12:15:00.000Z');
});
test('plan: every section is read, and NONE means empty', () => {
  assert.deepEqual(winter.staffing.map(x => x.text), ['ZHU LFK AREA', 'ZHU AUS AREA', 'ZJX EAST AREA', 'ZJX NORTH AREA']);
  assert.equal(winter.staffing[0].until, '2026-12-26T03:00:00.000Z');
  assert.deepEqual(winter.terminalActive, []);
  assert.deepEqual(winter.terminalPlanned[1].airports, ['ASE', 'EGE']);
  assert.equal(winter.terminalPlanned[6].likelihood, 'probable');
  assert.equal(winter.terminalPlanned[6].from, '2026-12-26T16:00:00.000Z');
  assert.deepEqual(winter.terminalConstraints[2], { places: ['SEA'], cause: 'LOW CEILINGS', raw: 'SEA - LOW CEILINGS' });
  assert.equal(winter.enRouteActive.length, 19);
  assert.equal(winter.enRouteActive[9].until, '2026-12-27T00:00:00.000Z');
  assert.deepEqual(winter.afpPlanned.map(x => x.likelihood), ['possible', 'expected', 'possible', 'expected']);
  assert.equal(winter.runways[0].places[0], 'HOU');
  assert.deepEqual(summer.staffing, []);
  assert.equal(summer.terminalPlanned.length, 9);
});
test('plan: the Command Center notes keep their paragraphs', () => {
  assert.equal(winter.notes.length, 2);
  assert.match(winter.notes[0], /^ZJX STAFFING TRIGGERS ADDED/);
  assert.match(winter.notes[1], /TO OPEN THE OPERATION\.$/);
});
test('plan: launch windows, including ones that end the next day', () => {
  assert.equal(winter.launches.length, 3);
  assert.deepEqual(winter.launches[0].primary, { start: '2026-12-26T19:18:00.000Z', end: '2026-12-27T00:01:00.000Z' });
  assert.equal(winter.launches[2].backup, null); // TBD
  assert.deepEqual(summer.launches[3].primary, { start: '2026-07-21T21:15:00.000Z', end: '2026-07-22T13:34:00.000Z' });
});
test('plan: times are placed on the right day', () => {
  const at = Date.parse('2026-12-26T22:30:00Z');
  assert.equal(new Date(clockToMs('0300', at, 3)).toISOString(), '2026-12-27T03:00:00.000Z');
  assert.equal(new Date(clockToMs('2000', at, 3)).toISOString(), '2026-12-26T20:00:00.000Z'); // just ended
  assert.equal(new Date(clockToMs('28/0200', at, 3)).toISOString(), '2026-12-28T02:00:00.000Z');
  assert.equal(clockToMs('9999', at, 3), null);
  const r = parseTimed('2145Z-0100Z -BNA ATCT', Date.parse('2026-09-18T17:51:00Z'));
  assert.deepEqual([r.from, r.until, r.text], ['2026-09-18T21:45:00.000Z', '2026-09-19T01:00:00.000Z', 'BNA ATCT']);
});
test('plan: a changed layout is an error, not an empty plan', () => {
  assert.throws(() => parsePlan('<html>maintenance</html>'));
  assert.throws(() => parsePlan(read('faa-plan.html').replace('STAFFING TRIGGER(S):', 'STAFF:')), /staffing/);
});
test('plan: changes are grouped, by airport for terminal programs', () => {
  const T = (text, until, likelihood) => ({ raw: text, text, until, likelihood, airports: text.split(' ')[0].split('/') });
  const base = { terminalActive: [], terminalPlanned: [], afpActive: [], afpPlanned: [], staffing: [] };
  const c = planChanges(
    { ...base, issued: '2026-12-26T01:00:00Z', staffing: [T('ZJX')], terminalActive: [T('EWR GROUND STOP')], terminalPlanned: [T('JFK GROUND STOP', null, 'probable')] },
    { ...base, number: '1', issued: '2026-12-25T21:00:00Z', staffing: [T('ORD ATCT', '2026-12-25T20:00:00Z'), T('ZNY', '2026-12-26T05:00:00Z')], terminalPlanned: [T('JFK/LGA GROUND STOP', null, 'possible'), T('EWR GROUND STOP', null, 'possible')] });
  assert.deepEqual(c.items.map(x => [x.group, x.change, x.list.join()]), [
    ['Staffing triggers', 'added', 'ZJX'], ['Staffing triggers', 'dropped', 'ZNY'], // ORD ran out by itself
    ['Programs in effect', 'added', 'EWR GROUND STOP'],
    ['Programs planned', 'raised', 'JFK to probable'], ['Programs planned', 'dropped', 'LGA']]); // EWR started, so not dropped
  assert.equal(planChanges(winter, null), null);
});
test('airport events: runways, arrival rate, extension chance; expired deicing is dropped', () => {
  const d = parseAirportEvents([
    { airportId: 'LAS', airportConfig: { arrivalRunwayConfig: '19R/26L', departureRunwayConfig: '19L/26R', arrivalRate: 48, sourceTimeStamp: '2026-12-25T19:55:23Z' } },
    { airportId: 'SFO', groundStop: { endTime: '2026-12-26T04:00:00Z', probabilityOfExtension: 'MEDIUM' } },
    { airportId: 'BUF', deicing: { eventTime: '2026-12-25T10:52:00Z', expTime: '2026-12-26T07:59:59Z' } },
    { airportId: 'CAK', deicing: { eventTime: '2026-12-24T10:52:00Z', expTime: '2026-12-25T07:59:59Z' } },
  ], Date.parse('2026-12-26T06:00:00Z'));
  assert.equal(d.configs[0].rate, 48);
  assert.equal(d.stops.SFO.extend, 'medium');
  assert.deepEqual(d.deicing.map(x => x.airport), ['BUF']);
  assert.throws(() => parseAirportEvents({ error: 'x' }));
});
