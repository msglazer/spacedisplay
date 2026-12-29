// Loads, checks and saves the settings file. The settings page changes it, and it can also be edited
// by hand: it is re-read whenever it changes.
//
// If the file can't be used, the last copy that worked is used instead, and `problem` says why.
// The broken file is left alone so it can be fixed.

import fs from 'node:fs';
import path from 'node:path';
import { groundRadius } from './orbits.js';
import { MODELS, SYMBOLS } from './rules.js';

// Settings that were added later. A file without them gets these.
const ADDED = {
  start_with_windows: true,
  full_screen: true, // when it starts with Windows
  wall_mode: false,
  dim_from: '22:00', // only in wall mode
  dim_until: '07:00',
  night_brightness: 40, // percent
  led_signal: false, // light the display board's overhead LED
  comm_led_signal: false, // and its comm pass LED
  board_address: '192.168.1.21',
  cesium_token: '', // for sharper pictures of the Earth. Empty: only the built-in ones
};

// Public places and satellites, so the app shows something before it has been set up.
export const EXAMPLE = {
  overhead_km: 750,
  comm_deg: 10,
  daily_update: '03:00',
  port: 8787,
  ...ADDED,
  my_location: { name: 'Kennedy Space Center', latitude: 28.5729, longitude: -80.649, altitude_m: 3 },
  stations: [
    { name: 'Wallops', latitude: 37.9249, longitude: -75.4765, altitude_m: 10 },
    { name: 'Fairbanks', latitude: 64.9764, longitude: -147.5208, altitude_m: 385 },
    { name: 'Svalbard', latitude: 78.2298, longitude: 15.3978, altitude_m: 458 },
  ],
  groups: [{ name: 'Landsat', model: 'panels', stations: ['Fairbanks', 'Svalbard'] }],
  satellites: [
    { name: 'ISS', catalog_number: 25544, model: 'station' },
    { name: 'LANDSAT 8', catalog_number: 39084, group: 'Landsat' },
    { name: 'LANDSAT 9', catalog_number: 49260, group: 'Landsat', overhead_km: 450 },
  ],
};

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Throws an Error with a readable message if anything is wrong. Returns the settings. */
export function checkSettings(s) {
  const fail = (message) => { throw new Error(message); };
  const object = (v, where, allowed) => {
    if (!isObject(v)) fail(`${where} should be in { } brackets`);
    // Catches typing mistakes that would otherwise be ignored without a word.
    for (const key of Object.keys(v)) if (!allowed.includes(key)) fail(`${where} has an unknown setting "${key}"`);
  };
  const list = (v, where) => { if (!Array.isArray(v)) fail(`${where} should be a list in [ ] brackets`); };
  const number = (v, where, min, max) => {
    if (typeof v !== 'number' || !(v >= min && v <= max)) fail(`${where} should be a number from ${min} to ${max}`);
  };
  const time = (v, where) => { if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) fail(`${where} should be a 24-hour time such as "03:00"`); };
  const yesNo = (v, where) => { if (typeof v !== 'boolean') fail(`${where} should be true or false`); };
  const text = (v, where) => { if (typeof v !== 'string' || !v.trim()) fail(`${where} is missing`); };
  const place = (v, where) => {
    object(v, where, ['name', 'latitude', 'longitude', 'altitude_m']);
    text(v.name, `${where}: name`);
    number(v.latitude, `${where}: latitude`, -90, 90);
    number(v.longitude, `${where}: longitude`, -180, 180);
    if (v.altitude_m !== undefined) number(v.altitude_m, `${where}: altitude_m`, -500, 9000);
  };
  const noRepeats = (values, what) => {
    const seen = new Set();
    for (const v of values) { if (seen.has(v)) fail(`${what} "${v}" is listed twice`); seen.add(v); }
  };
  const passes = (v, where) => {
    if (v.overhead_km !== undefined) number(v.overhead_km, `${where}: overhead_km`, 10, 8000);
    if (v.comm_passes !== undefined) yesNo(v.comm_passes, `${where}: comm_passes`);
    if (v.comm_deg !== undefined) number(v.comm_deg, `${where}: comm_deg`, 0, 90);
    if (v.led !== undefined) yesNo(v.led, `${where}: led`);
  };
  const look = (v, where) => {
    if (v.color !== undefined && !/^#[0-9a-f]{6}$/i.test(v.color)) fail(`${where}: color should look like "#7cc4ff"`);
    if (v.symbol !== undefined && !SYMBOLS.includes(v.symbol)) fail(`${where}: symbol should be one of ${SYMBOLS.join(', ')}`);
    if (v.model !== undefined && !MODELS.includes(v.model) && !/^[^\\/:*?"<>|]+\.glb$/i.test(v.model)) {
      fail(`${where}: model should be ${MODELS.join(', ')}, or the name of a .glb file in the models folder`);
    }
  };
  const stationNames = (v, where) => {
    if (v.stations === undefined) return;
    list(v.stations, `${where}: stations`);
    for (const name of v.stations) {
      if (!s.stations.some((st) => st.name === name)) fail(`${where} uses ground station "${name}", which isn't in the stations list`);
    }
  };

  object(s, 'The settings file', Object.keys(EXAMPLE));
  number(s.overhead_km, 'overhead_km', 10, 8000);
  number(s.comm_deg, 'comm_deg', 0, 90);
  for (const key of ['daily_update', 'dim_from', 'dim_until']) time(s[key], key);
  for (const key of ['start_with_windows', 'full_screen', 'wall_mode', 'led_signal', 'comm_led_signal']) yesNo(s[key], key);
  number(s.night_brightness, 'night_brightness', 5, 100);
  number(s.port, 'port', 1024, 65535);
  if (!Number.isInteger(s.port)) fail('port should be a whole number');
  text(s.board_address, 'board_address');
  if (!/^[\w.-]+(:\d{1,5})?$/.test(s.board_address)) fail('board_address should be an address such as "192.168.1.21" or "spacedisplay.local"');
  // The message is shown on the screen, so it must not repeat the token.
  if (typeof s.cesium_token !== 'string' || !/^[\w.-]*$/.test(s.cesium_token)) fail('cesium_token should be an access token from ion.cesium.com, or "" for none');
  place(s.my_location, 'my_location');

  list(s.stations, 'stations');
  s.stations.forEach((st, i) => place(st, `Ground station ${st?.name || i + 1}`));
  noRepeats(s.stations.map((st) => st.name), 'Ground station');

  list(s.groups, 'groups');
  s.groups.forEach((g, i) => {
    const where = `Group ${g?.name || i + 1}`;
    object(g, where, ['name', 'color', 'symbol', 'model', 'overhead_km', 'comm_passes', 'comm_deg', 'stations', 'led']);
    text(g.name, `${where}: name`);
    passes(g, where);
    look(g, where);
    stationNames(g, where);
  });
  noRepeats(s.groups.map((g) => g.name), 'Group');

  list(s.satellites, 'satellites');
  s.satellites.forEach((sat, i) => {
    const where = `Satellite ${sat?.name || i + 1}`;
    object(sat, where, ['name', 'catalog_number', 'group', 'hidden', 'color', 'symbol', 'model', 'overhead_km', 'comm_passes', 'comm_deg', 'stations', 'led']);
    text(sat.name, `${where}: name`);
    number(sat.catalog_number, `${where}: catalog_number`, 1, 999999999);
    if (!Number.isInteger(sat.catalog_number)) fail(`${where}: catalog_number should be a whole number`);
    if (sat.group !== undefined && !s.groups.some((g) => g.name === sat.group)) fail(`${where} is in group "${sat.group}", which isn't in the groups list`);
    if (sat.hidden !== undefined) yesNo(sat.hidden, `${where}: hidden`);
    passes(sat, where);
    look(sat, where);
    stationNames(sat, where);
  });
  noRepeats(s.satellites.map((sat) => sat.catalog_number), 'Catalog number');
  return s;
}

/** Before version 0.5, overhead was an angle. This gives about the same circle for a satellite 500 km high. */
function useDistance(item) {
  if (!(item?.overhead_deg >= 0 && item.overhead_deg <= 90)) return;
  item.overhead_km ??= Math.max(50, Math.round(groundRadius(item.overhead_deg, 500) / 50) * 50);
  delete item.overhead_deg;
}

function parse(text) {
  // Notepad can put an invisible mark at the start of a file, which JSON doesn't allow.
  const s = { ...ADDED, ...JSON.parse(text.replace(/^\uFEFF/, '')) };
  for (const item of [s, ...[s.groups, s.satellites].filter(Array.isArray).flat()]) useDistance(item);
  return checkSettings(s);
}

export class Settings {
  constructor(folder) {
    this.file = path.join(folder, 'settings.json');
    this.goodCopy = path.join(folder, 'settings.last-good.json');
    this.current = null;
    this.problem = null;
    this.lastText = undefined;
    if (!fs.existsSync(this.file) && !fs.existsSync(this.goodCopy)) {
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(EXAMPLE, null, 2) + '\n');
    }
    this.reload();
  }

  /**
   * Saves changes made on the settings page. Returns what is wrong, or null if they were saved.
   * `basedOn` is what `lastText` was when the page was opened.
   */
  save(changed, basedOn) {
    let text;
    try { text = JSON.stringify(checkSettings(changed), null, 2) + '\n'; } catch (error) { return `${error.message}.`; }
    this.reload();
    if (this.lastText !== basedOn) return 'The settings file was changed by something else since you opened this page. Press Discard changes to load it.';
    try {
      fs.writeFileSync(this.file + '.tmp', text);
      fs.renameSync(this.file + '.tmp', this.file);
    } catch (error) {
      return `The settings can't be saved: ${error.message}`;
    }
    this.reload();
    return null;
  }

  /** Re-reads the file. Returns true if the settings in use changed. */
  reload() {
    let text = null;
    try { text = fs.readFileSync(this.file, 'utf8'); } catch { /* reported below */ }
    if (text === this.lastText) return false;
    this.lastText = text;
    try {
      if (text === null) throw new Error('the file is missing or can\'t be opened');
      this.current = parse(text);
      this.problem = null;
      try { fs.writeFileSync(this.goodCopy, text); } catch { /* only a spare copy */ }
      return true;
    } catch (error) {
      const why = error instanceof SyntaxError ? `it isn't valid JSON (${error.message})` : error.message;
      if (this.current) {
        this.problem = `Settings not updated: ${why}. Still using the previous settings.`;
        return false;
      }
      try {
        this.current = parse(fs.readFileSync(this.goodCopy, 'utf8'));
        this.problem = `Settings file can't be used: ${why}. Using the last copy that worked.`;
      } catch {
        this.current = structuredClone(EXAMPLE);
        this.problem = `Settings file can't be used: ${why}. Using the example settings.`;
      }
      return true;
    }
  }
}
