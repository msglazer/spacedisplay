// A few quick checks of the parts that are hard to check by eye. Run with: npm test
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, test } from 'node:test';
import { OrbitStore, parseCsv, TWO_HOURS } from '../celestrak.js';
import { Led, OVERHEAD } from '../led.js';
import { groundCircle, lookAngles, passCircle, pathAround, positionAt, readOrbit, Tracker } from '../orbits.js';
import { isNight, lookFor, rulesFor } from '../rules.js';
import { StatusServer } from '../server.js';
import { checkSettings, EXAMPLE, Settings } from '../settings.js';

const LANDSAT8 = `OBJECT_NAME,OBJECT_ID,EPOCH,MEAN_MOTION,ECCENTRICITY,INCLINATION,RA_OF_ASC_NODE,ARG_OF_PERICENTER,MEAN_ANOMALY,EPHEMERIS_TYPE,CLASSIFICATION_TYPE,NORAD_CAT_ID,ELEMENT_SET_NO,REV_AT_EPOCH,BSTAR,MEAN_MOTION_DOT,MEAN_MOTION_DDOT
LANDSAT 8,2013-008A,2026-12-23T11:37:51.841920,14.57112876,.0001187,98.2103,65.1504,95.1448,264.9886,0,U,39084,999,72546,.37949E-4,.126E-5,0`;
const orbit = parseCsv(LANDSAT8)[0];
const answer = (number) => LANDSAT8.replace(',39084,', `,${number},`);

let folder, now, asked, reply;
const store = () => new OrbitStore(path.join(folder, 'orbits.json'), {
  pause: 0,
  clock: () => now,
  request: async (url) => {
    const [, kind, value] = url.match(/&(CATNR|NAME)=(.*)$/);
    asked.push(kind === 'NAME' ? value : Number(value));
    return reply(kind === 'NAME' ? 39084 : Number(value));
  },
});
const hours = (h) => { now += h * 60 * 60 * 1000; };
const settled = async (s) => { while (s.updating) await new Promise((resolve) => setImmediate(resolve)); };

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tracker-'));
  now = new Date(2026, 11, 23, 22, 0).getTime();
  asked = [];
  reply = (number) => new Response(answer(number));
});

test('look angles match Skyfield, a separate orbit calculator', () => {
  const near = (a, b, within) => assert.ok(Math.abs(a - b) < within, `${a} should be ${b}`);
  const florida = lookAngles(orbit, EXAMPLE.my_location, Date.parse('2026-12-24T16:20:00Z'));
  near(florida.elevation, 42.954, 0.01);
  near(florida.azimuth, 284.787, 0.01);
  near(florida.range, 982.22, 0.2);
  const svalbard = lookAngles(orbit, EXAMPLE.stations[2], Date.parse('2026-12-24T09:00:00Z'));
  near(svalbard.elevation, -54.858, 0.01);
});

// Comm passes above 30 degrees at my location.
const PASSES = { ...EXAMPLE, comm_deg: 30, groups: [], stations: [EXAMPLE.my_location], satellites: [{ name: 'LANDSAT 8', catalog_number: 39084 }] };

test('the next comm pass matches Skyfield, and the status turns on and off with it', () => {
  const tracker = new Tracker();
  const at = (time) => tracker.status(PASSES, () => orbit, Date.parse(time));
  const { next_comm_pass: next } = at('2026-12-24T03:00:00Z');
  assert.ok(Math.abs(Date.parse(next.starts_at) - Date.parse('2026-12-24T16:18:12Z')) <= 2000, next.starts_at);
  assert.ok(Math.abs(Date.parse(next.ends_at) - Date.parse('2026-12-24T16:21:45Z')) <= 2000, next.ends_at);
  assert.equal(at('2026-12-24T16:18:08Z').in_comm_pass, false);
  assert.equal(at('2026-12-24T16:18:16Z').in_comm_pass, true);
  assert.equal(at('2026-12-24T16:21:49Z').in_comm_pass, false);
});

test('it is overhead from the moment it crosses the overhead circle', () => {
  const tracker = new Tracker();
  const at = (time) => tracker.status(PASSES, () => orbit, time);
  const start = Date.parse(at(Date.parse('2026-12-24T03:00:00Z')).next_overhead.starts_at);
  assert.equal(at(start - 2000).overhead, false);
  assert.equal(at(start + 2000).overhead, true);
  const { longitude, latitude } = at(start).satellites[0];
  const nearest = Math.min(...groundCircle(PASSES.my_location, 750, 3600).map(([lon, lat]) => Math.hypot((lon - longitude) * Math.cos(lat * Math.PI / 180), lat - latitude)));
  assert.ok(nearest < 0.1, `${nearest} degrees away`);
});

test('a geostationary satellite has no comm passes, unless it is set to', () => {
  const geostationary = { ...orbit, MEAN_MOTION: 1.0027, INCLINATION: 0, ECCENTRICITY: 0 };
  const time = Date.parse('2026-12-24T12:00:00Z');
  const at = (more, place = PASSES.my_location, data = geostationary) => new Tracker().status(
    { ...PASSES, my_location: place, stations: [place], satellites: [{ ...PASSES.satellites[0], ...more }] }, () => data, time);
  const near = { name: 'Near', latitude: 10, longitude: at().satellites[0].longitude }; // 1112 km from the spot below it
  const { in_comm_pass, next_comm_pass, satellites: [{ stations }] } = at({}, near);
  assert.deepEqual({ in_comm_pass, next_comm_pass, stations }, { in_comm_pass: false, next_comm_pass: null, stations: ['Near'] });
  assert.equal(at({ comm_passes: true }, near).in_comm_pass, true);
  assert.ok(at({}, near, { ...geostationary, INCLINATION: 55 }).next_comm_pass, 'a tilted orbit at that height rises and sets');
  assert.deepEqual([at({}, near).overhead, at({ overhead_km: 1500 }, near).overhead], [false, true]);
});

test('an orbit is drawn as a closed line, and is exact where the satellite is', () => {
  const satrec = readOrbit(orbit), time = Date.parse('2026-12-24T12:00:00Z');
  const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  const { path, period } = pathAround(satrec, time, 240);
  assert.ok(apart(path[0], path[240]) < 0.001);
  assert.ok(apart(path[180], pathAround(satrec, time + period / 4, 240).path[120]) < 0.1); // a quarter trip later
});

test('the comm pass circle runs through where the satellite is when a pass starts', () => {
  const p = positionAt(readOrbit(orbit), Date.parse('2026-12-24T16:18:12Z'));
  const circle = passCircle(EXAMPLE.my_location, 30, Math.hypot(p.x, p.y, p.z), 3600);
  const { longitude, latitude } = new Tracker().status(PASSES, () => orbit, Date.parse('2026-12-24T16:18:12Z')).satellites[0];
  const nearest = Math.min(...circle.map(([lon, lat]) => Math.hypot((lon - longitude) * Math.cos(lat * Math.PI / 180), lat - latitude)));
  assert.ok(nearest < 0.1, `${nearest} degrees away`);
});

test('downloads once a day, and a new satellite right away', async () => {
  const s = store();
  await s.updateDue([1], '03:00');
  hours(4); // 2 AM
  await s.updateDue([1, 2], '03:00');
  assert.deepEqual(asked, [1, 2]);
  hours(2.5); // 4:30 AM
  await s.updateDue([1, 2], '03:00');
  await s.updateDue([1, 2], '03:00');
  assert.deepEqual(asked, [1, 2, 1, 2]);
});

test('Update now is locked for 2 hours, also after a restart', async () => {
  await store().updateDue([1], '03:00');
  hours(1.9);
  assert.equal(store().updateNow([1]), false);
  assert.equal(store().unlocksAt(), now - 1.9 * 60 * 60 * 1000 + TWO_HOURS);
  hours(0.2);
  const s = store();
  assert.equal(s.updateNow([1]), true);
  await settled(s);
  assert.deepEqual(asked, [1, 1]);
});

test('an error stops every download until Update now, and keeps the saved orbits', async () => {
  await store().updateDue([1, 2], '03:00');
  hours(24);
  reply = () => new Response('busy', { status: 503 });
  await store().updateDue([1, 2], '03:00');
  hours(24);
  const s = store();
  await s.updateDue([1, 2], '03:00');
  assert.deepEqual(asked, [1, 2, 1]);
  assert.ok(s.state.stopped);
  assert.ok(s.orbit(1));
  reply = (number) => new Response(answer(number));
  s.updateNow([1, 2]);
  await settled(s);
  assert.equal(s.state.stopped, null);
  assert.deepEqual(asked, [1, 2, 1, 1, 2]);
});

test('an unknown number is asked for once, and the others carry on', async () => {
  reply = (number) => (number === 1 ? new Response('No GP data found', { status: 404 }) : new Response(answer(number)));
  const s = store();
  await s.updateDue([1, 2], '03:00');
  hours(48);
  assert.deepEqual(s.due([1, 2], '03:00'), [2]);
  assert.equal(s.orbit(1), null);
});

test('a satellite that was known before keeps its orbit, and is asked for daily for a week', async () => {
  const s = store();
  await s.updateDue([1], '03:00');
  reply = () => new Response('No GP data found', { status: 404 });
  for (let day = 0; day < 10; day++) { hours(24); await s.updateDue([1], '03:00'); await s.updateDue([1], '03:00'); }
  assert.ok(s.orbit(1));
  assert.equal(asked.length, 7);
});

test('sharing starts once another program lets go of the port', async (t) => {
  const other = http.createServer().listen(0);
  await once(other, 'listening');
  const { port } = other.address();
  const server = new StatusServer(() => ({}));
  server.use(port);
  await once(server.server, 'error');
  assert.match(server.problem, /used by another program/);
  await new Promise((resolve) => other.close(resolve));
  t.mock.method(Date, 'now', () => server.retryAt);
  server.use(port);
  await once(server.server, 'listening');
  assert.equal(server.problem, null);
  server.server.close();
});

test('what a search finds is not downloaded again within 2 hours', async () => {
  assert.equal((await store().search('landsat')).orbits[0].OBJECT_NAME, 'LANDSAT 8');
  assert.equal((await store().search('Landsat 8')).orbits.length, 1);
  assert.equal((await store().search('landsat 9')).orbits.length, 0);
  await store().updateDue([39084], '03:00');
  assert.ok(store().orbit(39084));
  assert.equal((await store().search('39084')).orbits.length, 1);
  assert.deepEqual(asked, ['LANDSAT']);
  hours(2.1);
  await store().search('landsat');
  assert.deepEqual(asked, ['LANDSAT', 'LANDSAT']);
  assert.match((await store().search('starlink')).problem, /thousands/);
});

test('without internet it waits 2 hours, but Update now still works', async () => {
  reply = () => { throw new Error('offline'); };
  const s = store();
  await s.updateDue([1, 2], '03:00');
  await s.updateDue([1, 2], '03:00');
  assert.deepEqual(asked, [1]);
  reply = (number) => new Response(answer(number));
  assert.equal(s.updateNow([1, 2]), true);
  await settled(s);
  assert.ok(s.orbit(1) && s.orbit(2));
});

test('a satellite uses its own distance, then its group\'s, then the default', () => {
  const settings = checkSettings({
    ...EXAMPLE,
    groups: [{ name: 'G', overhead_km: 500, stations: ['Wallops'], model: 'panels', color: '#ffffff' }],
    satellites: [],
  });
  assert.equal(rulesFor({}, settings).overhead_km, 750);
  assert.equal(rulesFor({ group: 'G' }, settings).overhead_km, 500);
  assert.equal(rulesFor({ group: 'G', overhead_km: 100 }, settings).overhead_km, 100);
  assert.deepEqual(rulesFor({ group: 'G' }, settings).stations.map((st) => st.name), ['Wallops']);
  assert.deepEqual(lookFor({ group: 'G' }, settings), { color: '#ffffff', model: 'panels', symbol: 'dot' });
  assert.deepEqual(lookFor({ group: 'G', symbol: 'star' }, settings), { color: '#ffffff', model: null, symbol: 'star' });
  assert.equal(lookFor({ group: 'G', color: '#123456' }, settings).color, '#123456');
  assert.equal(lookFor({ group: 'G', color: '#ff8fb0' }, settings).color, '#ffffff', 'an automatic color that was saved');
});

test('the settings page saves good settings, and nothing else', () => {
  const s = new Settings(folder);
  const opened = s.lastText;
  assert.match(s.save({ ...EXAMPLE, comm_deg: 95 }, opened), /comm_deg should be a number from 0 to 90/);
  assert.equal(s.save({ ...EXAMPLE, comm_deg: 12 }, opened), null);
  assert.equal(new Settings(folder).current.comm_deg, 12);
  assert.match(s.save({ ...EXAMPLE, comm_deg: 13 }, opened), /changed by something else/);
  assert.equal(new Settings(folder).current.comm_deg, 12);
});

test('a wrong Cesium token is refused without repeating it, because that message is on the screen', () => {
  assert.equal(checkSettings({ ...EXAMPLE, cesium_token: 'eyJh.eyJq-_.x' }).cesium_token, 'eyJh.eyJq-_.x');
  assert.throws(() => checkSettings({ ...EXAMPLE, cesium_token: 'secret token' }), (error) => /cesium_token/.test(error.message) && !/secret/.test(error.message));
});

test('a settings file from an older version still works', () => {
  const { wall_mode, dim_from, dim_until, overhead_km, ...older } = EXAMPLE;
  fs.writeFileSync(path.join(folder, 'settings.json'), JSON.stringify({ ...older, overhead_deg: 30, satellites: [{ name: 'A', catalog_number: 1, overhead_deg: 45 }] }));
  const s = new Settings(folder);
  assert.equal(s.problem, null);
  assert.deepEqual([s.current.wall_mode, s.current.dim_from], [false, '22:00']);
  assert.deepEqual([s.current.overhead_km, s.current.satellites[0].overhead_km], [750, 450]); // was an angle
});

test('the LED message goes out on a change and every 10 seconds, and a silent board is reported', async () => {
  const sent = [];
  let board = async () => Response.json({ ok: true });
  const led = new Led(OVERHEAD, (url) => { sent.push(url); return board(); });
  const at = async (seconds, on, address = 'board') => { led.update(address, on, seconds * 1000); while (led.sending) await new Promise((resolve) => setImmediate(resolve)); };
  for (let s = 0; s < 25; s++) await at(s, s >= 5);
  assert.deepEqual(sent.map((url) => url.replace('http://board/api/overhead?value=', '')), ['0', '1', '1']); // at 0, 5 and 15 s
  board = async () => { throw new Error('offline'); };
  await at(25, true);
  assert.equal(led.problem, null); // one lost message doesn't matter
  await at(35, true);
  assert.match(led.problem, /doesn't answer/);
  board = async () => Response.json({ ok: false, error: 'teensy not responding' }, { status: 503 });
  await at(45, true);
  assert.match(led.problem, /teensy not responding/);
  await at(46, true, null); // turned off in the settings: one last message
  await at(47, true, null);
  assert.equal(sent.length, 7);
  assert.equal(led.problem, null);
});

test('a satellite only lights the LEDs if it is allowed to', () => {
  const start = Date.parse(new Tracker().status(PASSES, () => orbit, Date.parse('2026-12-24T03:00:00Z')).next_overhead.starts_at) + 2000;
  const at = (more, group) => new Tracker().status({ ...PASSES, groups: [{ name: 'G', led: false }], satellites: [{ ...PASSES.satellites[0], group, ...more }] }, () => orbit, start);
  assert.equal(at({}).led, true);
  assert.equal(at({}, 'G').led, false);
  assert.equal(at({}, 'G').overhead, true);
  assert.equal(at({ led: true }, 'G').led, true);
  // It is also in a comm pass then.
  assert.deepEqual([at({}).in_comm_pass, at({}).comm_led, at({}, 'G').comm_led], [true, true, false]);
});

test('dimming hours can run past midnight', () => {
  const at = (hours, minutes, dim_from, dim_until) => isNight({ dim_from, dim_until }, new Date(2026, 11, 24, hours, minutes));
  assert.deepEqual([at(21, 59, '22:00', '07:00'), at(22, 0, '22:00', '07:00'), at(6, 59, '22:00', '07:00'), at(7, 0, '22:00', '07:00')], [false, true, true, false]);
  assert.deepEqual([at(0, 30, '01:00', '05:00'), at(3, 0, '01:00', '05:00'), at(3, 0, '07:00', '07:00')], [false, true, false]);
});

test('a broken settings file is reported and the last good one is used', () => {
  const edit = (text) => fs.writeFileSync(path.join(folder, 'settings.json'), text);
  const s = new Settings(folder);
  edit(JSON.stringify({ ...EXAMPLE, overhead_km: 410 }));
  assert.equal(s.reload(), true);
  edit(JSON.stringify({ ...EXAMPLE, overhead_km: -1 }));
  s.reload();
  assert.match(s.problem, /overhead_km should be a number from 10 to 8000/);
  assert.equal(s.current.overhead_km, 410);
  edit('{ "overhead_km": ');
  assert.equal(new Settings(folder).current.overhead_km, 410);
  assert.match(new Settings(folder).problem, /valid JSON/);
});
