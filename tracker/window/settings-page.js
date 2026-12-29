// The settings page. It edits a copy of the settings, `draft`, which main.js checks and saves.
//
// In the draft, satellites hold their group itself instead of its name, and satellites and groups hold
// their ground stations, so that renaming one doesn't break anything. A setting that is undefined comes
// from the group, or else from the default.
//
// Whatever depends on the draft has a sync() function, which is called after every change.
import { angleAt, groundRadius } from '../orbits.js';
import { lookFor, MODELS, pickedColor, SYMBOLS } from '../rules.js';

const START = { overhead_km: 750, comm_deg: 10 }; // what Reset gives for the defaults
const SIGNS = { dot: '●', square: '■', diamond: '◆', triangle: '▲', star: '★', cross: '✖' };
const LOOKS = {
  dot: 'Dot', square: 'Square', diamond: 'Diamond', triangle: 'Triangle', star: 'Star', cross: 'Cross',
  cubesat: 'Cubesat', panels: 'Box with solar panels', station: 'Space station',
};
const $ = (id) => document.getElementById(id);
const app = window.tracker;

let draft;          // see above
let plain;          // the same, the way it is saved
let saved;          // what is in the file now, as text
let basedOn;        // main.js's copy of the file, to notice changes made elsewhere
let models = [];    // the user's own model files
let altitudes = {}; // catalog number -> average height in km
let geostationary = new Set(); // catalog numbers

function toDraft(s) {
  const stations = s.stations.map((st) => ({ ...st }));
  const chosen = (names) => names && new Set(stations.filter((st) => names.includes(st.name)));
  const groups = s.groups.map((g) => ({ ...g, stations: chosen(g.stations) }));
  const satellites = s.satellites.map((sat) => ({ ...sat, stations: chosen(sat.stations), group: groups.find((g) => g.name === sat.group) }));
  return { ...s, my_location: { ...s.my_location }, stations, groups, satellites };
}

function toSettings(d) {
  const place = ({ name, latitude, longitude, altitude_m }) => ({ name, latitude, longitude, altitude_m });
  const shared = ({ color, symbol, model, overhead_km, comm_passes, comm_deg, led, stations }) => ({
    color, symbol, model, overhead_km, comm_passes, comm_deg, led, stations: stations && d.stations.filter((st) => stations.has(st)).map((st) => st.name),
  });
  const settings = {
    overhead_km: d.overhead_km,
    comm_deg: d.comm_deg,
    daily_update: d.daily_update,
    port: d.port,
    start_with_windows: d.start_with_windows,
    full_screen: d.full_screen,
    wall_mode: d.wall_mode,
    dim_from: d.dim_from,
    dim_until: d.dim_until,
    night_brightness: d.night_brightness,
    led_signal: d.led_signal,
    comm_led_signal: d.comm_led_signal,
    board_address: d.board_address,
    cesium_token: d.cesium_token,
    my_location: place(d.my_location),
    stations: d.stations.map(place),
    groups: d.groups.map((g) => ({ name: g.name, ...shared(g) })),
    satellites: d.satellites.map((sat) => ({
      name: sat.name, catalog_number: sat.catalog_number, group: sat.group?.name, hidden: sat.hidden || undefined, ...shared(sat),
    })),
  };
  return JSON.parse(JSON.stringify(settings)); // leaves out what is undefined
}

// ---- Building blocks ----

function h(tag, props = {}, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

function withSync(element, sync) {
  element.dataset.sync = '';
  element.sync = sync;
  return element;
}

/** Call after changing the draft. `everything` also updates the input that is being typed in. */
function changed(everything = false) {
  plain = toSettings(draft);
  for (const e of document.querySelectorAll('[data-sync]')) e.sync(everything);
  const dirty = isDirty();
  $('save').disabled = $('discard').disabled = !dirty;
  say(dirty ? 'You have unsaved changes.' : '');
}
const isDirty = () => JSON.stringify(plain) !== saved;

function say(text, wrong = false) {
  $('message').textContent = text;
  $('message').className = wrong ? 'warn' : 'quiet';
}

/**
 * One setting. `sync(show)` updates it, and calls show() with the value to put in the input.
 * `note` returns the text beside it. `reset` makes it follow the group or default again, and
 * `isOwn` says whether there is anything to reset.
 */
function field(label, input, { value, sync, note, reset, isOwn }) {
  input.setAttribute('form', 'settings');
  const small = h('small');
  const button = reset && h('button', { type: 'button', textContent: 'Reset', onclick: () => { reset(); changed(true); } });
  if (button) button.setAttribute('aria-label', `Reset ${label.toLowerCase()}`);
  return withSync(h('div', { className: 'field' }, h('label', {}, h('span', { textContent: label }), input), ...(button ? [button] : []), small), (everything) => {
    sync?.();
    if (everything || document.activeElement !== input || input.type === 'color') input.value = value() ?? '';
    small.textContent = note?.() ?? '';
    if (button) button.hidden = !isOwn();
  });
}

function nameField(item, all) {
  const input = h('input', { type: 'text', required: true, pattern: '.*\\S.*', oninput: () => { item.name = input.value; changed(); } });
  return field('Name', input, {
    value: () => item.name,
    sync: () => input.setCustomValidity(all().some((x) => x !== item && x.name === item.name && item.name) ? 'This name is already used' : ''),
  });
}

function numberField(label, item, key, { min, max, step = 'any', required = true, placeholder, ...rest }) {
  const input = h('input', { type: 'number', min, max, step, required, oninput: () => { item[key] = input.value === '' ? undefined : input.valueAsNumber; changed(); } });
  return field(label, input, { value: () => item[key], sync: () => { input.placeholder = placeholder?.() ?? ''; }, ...rest });
}

/** Takes spaces around pasted text out of the input too, or it would be refused. */
function trimmed(input) {
  const text = input.value.trim();
  if (text !== input.value) input.value = text;
  return text;
}

function timeField(label, key, note) {
  const input = h('input', { type: 'time', required: true, oninput: () => { draft[key] = input.value; changed(); } });
  return field(label, input, { value: () => draft[key], note });
}

function yesNoField(label, key, note = '') {
  const input = h('input', { type: 'checkbox', onchange: () => { draft[key] = input.checked; changed(); } });
  return withSync(h('div', { className: 'field' }, h('label', {}, h('span', { textContent: label }), input), h('small', { textContent: note })), () => { input.checked = draft[key]; });
}

function placeFields(place) {
  const fields = [
    numberField('Latitude', place, 'latitude', { min: -90, max: 90, note: () => 'Degrees. South is negative.' }),
    numberField('Longitude', place, 'longitude', { min: -180, max: 180, note: () => 'Degrees. West is negative.' }),
    numberField('Altitude', place, 'altitude_m', { min: -500, max: 9000, required: false, placeholder: () => 0, note: () => 'Meters. Optional.' }),
  ];
  for (const f of fields.slice(0, 2)) {
    f.addEventListener('paste', (event) => {
      const both = event.clipboardData.getData('text').match(/^\s*\(?(-?\d+(?:\.\d+)?)°?\s*[,\s]\s*(-?\d+(?:\.\d+)?)°?\)?\s*$/);
      if (!both) return;
      event.preventDefault();
      [place.latitude, place.longitude] = [Number(both[1]), Number(both[2])];
      changed(true);
    });
  }
  return fields;
}

const groupNote = (item) => (item.group ? `From group ${item.group.name || 'without a name'}` : 'Default');

/** A number that comes from the group or the default if it's empty. `item` can also be the draft itself, for the default. */
function ruleField(label, item, key, limits, note) {
  const isDefault = item === draft;
  const inherited = () => item.group?.[key] ?? draft[key];
  return numberField(label, item, key, {
    ...limits,
    required: isDefault,
    placeholder: isDefault ? undefined : inherited,
    note: () => (item[key] !== undefined ? '' : item.group?.[key] !== undefined ? `${groupNote(item)}. ` : 'Default. ') + note(item[key] ?? inherited()),
    reset: () => { item[key] = isDefault ? START[key] : undefined; },
    isOwn: () => item[key] !== (isDefault ? START[key] : undefined),
  });
}

const overheadField = (item) => ruleField('Overhead distance', item, 'overhead_km', { min: 10, max: 8000 }, (km) =>
  (km > 0 && angleAt(km, 500) > 0 ? `Kilometers. At the edge, a satellite 500 km high is ${Math.round(angleAt(km, 500))}° above the horizon` : 'Kilometers'));

const angleField = (item) => ruleField('Comm pass angle', item, 'comm_deg', { min: 0, max: 90 }, (angle) => {
  if (!(angle >= 0 && angle <= 90)) return '';
  const altitude = altitudes[item.catalog_number];
  const km = (Math.round(groundRadius(angle, altitude ?? 500) / 10) * 10).toLocaleString();
  return `Within about ${km} km on the ground${altitude ? '' : ', if it is 500 km high'}`;
});

const hasPasses = (sat) => sat.comm_passes ?? sat.group?.comm_passes ?? !geostationary.has(sat.catalog_number);

function commField(item) {
  const select = h('select', { onchange: () => { item.comm_passes = { yes: true, no: false }[select.value]; changed(); } });
  const isGroup = draft.groups.includes(item);
  return field('Comm passes', select, {
    value: () => ({ true: 'yes', false: 'no' })[item.comm_passes] ?? '',
    sync: () => {
      const inherited = item.group?.comm_passes;
      const automatic = isGroup ? 'Automatic' : `${inherited === undefined ? 'Automatic' : 'Same as group'} (${hasPasses({ ...item, comm_passes: undefined }) ? 'yes' : 'no'})`;
      fill(select, [['', automatic], ['yes', 'Yes'], ['no', 'No']]);
    },
    note: () => (item.comm_passes === undefined && item.group?.comm_passes === undefined && (isGroup || geostationary.has(item.catalog_number))
      ? `${isGroup ? 'None for geostationary satellites' : 'None, because it is geostationary'}: always in view of the same places` : ''),
  });
}

function ledField(item) {
  const select = h('select', { onchange: () => { item.led = { yes: true, no: false }[select.value]; changed(); } });
  return field('Lights the LEDs', select, {
    value: () => ({ true: 'yes', false: 'no' })[item.led] ?? '',
    sync: () => fill(select, [['', item.group?.led === undefined ? 'Default (yes)' : `Same as group (${item.group.led ? 'yes' : 'no'})`], ['yes', 'Yes'], ['no', 'No']]),
    note: () => (draft.led_signal || draft.comm_led_signal ? '' : 'Once an LED is turned on below'),
  });
}

/** Fills a drop-down list with [value, text] pairs, or [heading, pairs]. */
function fill(select, options) {
  const text = JSON.stringify(options);
  if (select.dataset.shown === text) return;
  select.dataset.shown = text;
  const option = ([value, label]) => h('option', { value, textContent: label });
  select.replaceChildren(...options.map((o) => (Array.isArray(o[1]) ? h('optgroup', { label: o[0] }, ...o[1].map(option)) : option(o))));
}

const lookName = ({ model, symbol }) => LOOKS[model ?? symbol] ?? model;

function lookFields(item) {
  const own = () => (item.model ? `model:${item.model}` : item.symbol ? `symbol:${item.symbol}` : '');
  const inherited = () => lookName(item.group?.model || item.group?.symbol ? item.group : { symbol: 'dot' });
  const select = h('select', {
    onchange: () => {
      const [kind, name] = [select.value.slice(0, select.value.indexOf(':')), select.value.slice(select.value.indexOf(':') + 1)];
      item.symbol = kind === 'symbol' ? name : undefined;
      item.model = kind === 'model' ? name : undefined;
      changed();
    },
  });
  const color = h('input', { type: 'color', oninput: () => { item.color = color.value; changed(); } });
  const shownColor = () => {
    const at = draft.satellites.indexOf(item);
    return at < 0 ? item.color ?? '#808080' : lookFor(plain.satellites[at], plain).color;
  };
  const isGroup = draft.groups.includes(item);
  const picked = () => (isGroup ? item.color !== undefined : pickedColor(item));
  return [
    field('Look', select, {
      value: own,
      sync: () => {
        const files = [...new Set([...models, item.model].filter((m) => m && !MODELS.includes(m)))];
        fill(select, [
          ['', item.group ? `Same as group (${inherited()})` : `Default (${inherited()})`],
          ['Symbols', SYMBOLS.map((s) => [`symbol:${s}`, `${SIGNS[s]} ${LOOKS[s]}`])],
          ['3D models', MODELS.map((m) => [`model:${m}`, LOOKS[m]])],
          ...(files.length ? [['Your 3D models', files.map((m) => [`model:${m}`, models.includes(m) ? m : `${m} (missing)`])]] : []),
        ]);
      },
    }),
    field('Color', color, {
      value: shownColor,
      note: () => (picked() ? '' : item.group?.color ? groupNote(item) : isGroup ? 'Each satellite has its own color' : 'Automatic'),
      reset: () => { item.color = undefined; },
      isOwn: picked,
    }),
  ];
}

/** Checkboxes for picking from a list that can change. */
function checkList(label, { all, isOn, toggle, note, reset, isOwn }) {
  const boxes = h('div', { className: 'boxes' });
  const small = h('small');
  const button = h('button', { type: 'button', textContent: 'Reset', onclick: () => { reset(); changed(); } });
  button.setAttribute('aria-label', `Reset ${label.toLowerCase()}`);
  let shown = [];
  return withSync(h('fieldset', {}, h('legend', { textContent: label }), boxes, button, small), () => {
    const items = all();
    if (items.length !== shown.length || items.some((x, i) => x !== shown[i])) {
      shown = [...items];
      boxes.replaceChildren(...items.map((x) => h('label', {}, h('input', { type: 'checkbox', onchange: () => { toggle(x); changed(); } }), h('span'))));
    }
    items.forEach((x, i) => {
      boxes.children[i].firstChild.checked = isOn(x);
      boxes.children[i].lastChild.textContent = x.name || 'Without a name';
    });
    small.textContent = note();
    button.hidden = !isOwn();
  });
}

function stationsField(item) {
  const inUse = () => item.stations ?? item.group?.stations ?? new Set(draft.stations);
  return checkList('Ground stations', {
    all: () => draft.stations,
    isOn: (st) => inUse().has(st),
    toggle: (st) => {
      const now = new Set(inUse());
      if (!now.delete(st)) now.add(st);
      item.stations = now;
    },
    note: () => {
      if (!draft.stations.length) return 'There are none yet. Add them below.';
      if (item.stations) return item.stations.size ? '' : 'None, so there are no comm passes';
      return item.group?.stations ? groupNote(item) : 'Default: all of them';
    },
    reset: () => { item.stations = undefined; },
    isOwn: () => item.stations !== undefined,
  });
}

/** A line in a list, which opens to show its settings. `summary` returns the texts on the line. */
function row(item, list, { mark, summary, first, remove }, ...fields) {
  const cells = h('span', { className: 'cells' });
  const sign = h('span', { className: 'mark' });
  const line = withSync(h('summary', {}, ...(first ? [first] : []), sign, cells), () => {
    const look = mark?.();
    sign.textContent = look ? SIGNS[look.symbol] : '';
    if (look) sign.style.color = look.color;
    cells.replaceChildren(...summary().map((text, i) => h(i ? 'span' : 'b', { textContent: text })));
  });
  const details = h('details', { className: 'row' }, line, h('div', { className: 'fields' }, ...fields, h('p', {}, h('button', {
    type: 'button',
    className: 'remove',
    textContent: 'Remove',
    onclick: () => {
      remove?.();
      list.splice(list.indexOf(item), 1);
      details.remove();
      changed();
    },
  }))));
  return details;
}

// ---- The lists ----

const degrees = (n) => (Number.isFinite(n) ? `${n}°` : '?');
const count = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;

function satelliteRow(sat) {
  const shown = withSync(h('input', { type: 'checkbox', title: 'Shown on the globe and in the status', onchange: () => { sat.hidden = !shown.checked; changed(); } }), () => {
    shown.checked = !sat.hidden;
    shown.setAttribute('aria-label', `Show ${sat.name}`);
  });
  const rule = (key) => sat[key] ?? sat.group?.[key] ?? draft[key];
  const group = h('select', { onchange: () => { sat.group = draft.groups[group.value]; changed(); } });
  return row(sat, draft.satellites, {
    first: shown,
    mark: () => {
      const at = draft.satellites.indexOf(sat);
      return lookFor(plain.satellites[at], plain);
    },
    summary: () => [sat.name, String(sat.catalog_number), sat.group?.name ?? '', `Overhead ${rule('overhead_km') ?? '?'} km`, hasPasses(sat) ? `Comm ${degrees(rule('comm_deg'))}` : 'No comm passes'],
    // Automatic colors go by position, so keep the ones that would change.
    remove: () => draft.satellites.forEach((other, i) => {
      if (i > draft.satellites.indexOf(sat) && !other.color && !other.group?.color) other.color = lookFor(plain.satellites[i], plain).color;
    }),
  },
  nameField(sat, () => []),
  field('Group', group, {
    value: () => (sat.group ? draft.groups.indexOf(sat.group) : ''),
    sync: () => fill(group, [['', 'None'], ...draft.groups.map((g, i) => [String(i), g.name || 'Without a name'])]),
  }),
  ...lookFields(sat),
  overheadField(sat),
  commField(sat),
  angleField(sat),
  ledField(sat),
  stationsField(sat));
}

function groupRow(g) {
  const members = () => draft.satellites.filter((sat) => sat.group === g);
  return row(g, draft.groups, {
    mark: () => ({ symbol: g.symbol ?? 'dot', color: g.color ?? '#808080' }),
    summary: () => [g.name || 'New group', count(members().length, 'satellite')],
    remove: () => members().forEach((sat) => { sat.group = undefined; }),
  },
  nameField(g, () => draft.groups),
  ...lookFields(g),
  overheadField(g),
  commField(g),
  angleField(g),
  ledField(g),
  stationsField(g),
  checkList('Satellites', {
    all: () => draft.satellites,
    isOn: (sat) => sat.group === g,
    toggle: (sat) => { sat.group = sat.group === g ? undefined : g; },
    note: () => (draft.satellites.some((sat) => sat.group && sat.group !== g) ? 'Picking one that is in another group moves it here' : ''),
    isOwn: () => false,
  }));
}

function stationRow(st) {
  const uses = (sat) => (sat.stations ?? sat.group?.stations)?.has(st) ?? true;
  return row(st, draft.stations, {
    summary: () => [st.name || 'New ground station', `${degrees(st.latitude)}, ${degrees(st.longitude)}`, `Used by ${count(draft.satellites.filter(uses).length, 'satellite')}`],
    remove: () => [...draft.groups, ...draft.satellites].forEach((x) => x.stations?.delete(st)),
  }, nameField(st, () => draft.stations), ...placeFields(st));
}

function addTo(list, container, item, makeRow) {
  list.push(item);
  const added = makeRow(item);
  container.append(added);
  return added;
}

$('addGroup').addEventListener('click', () => {
  const added = addTo(draft.groups, $('groupList'), { name: '' }, groupRow);
  added.open = true;
  changed();
  added.querySelector('.fields input').focus();
});
$('addStation').addEventListener('click', () => {
  const added = addTo(draft.stations, $('stationList'), { name: '' }, stationRow);
  added.open = true;
  changed();
  added.querySelector('.fields input').focus();
});

// ---- Search ----

$('search').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('search').querySelector('button');
  button.disabled = true;
  $('results').replaceChildren(h('p', { className: 'quiet', textContent: 'Searching…' }));
  const { found, total, problem } = await app.search($('query').value).catch((error) => ({ problem: `The search didn't work: ${error.message}` }));
  button.disabled = false;
  if (problem || !total) {
    $('results').replaceChildren(h('p', { className: problem ? 'warn' : 'quiet', textContent: problem ?? 'CelesTrak has no satellite like that.' }));
    return;
  }
  const isAdded = (f) => draft.satellites.some((sat) => sat.catalog_number === f.catalog_number);
  const group = withSync(h('select', { ariaLabel: 'Group for added satellites' }), () => {
    const at = group.value;
    fill(group, [['', 'No group'], ...draft.groups.map((g, i) => [String(i), `Add to ${g.name || 'group without a name'}`])]);
    group.value = draft.groups[at] ? at : '';
    group.hidden = !draft.groups.length || found.every(isAdded);
  });
  const add = (f) => {
    if (isAdded(f)) return;
    altitudes[f.catalog_number] = f.altitude;
    if (f.geostationary) geostationary.add(f.catalog_number);
    addTo(draft.satellites, $('satelliteList'), { name: f.name, catalog_number: f.catalog_number, group: draft.groups[group.value] }, satelliteRow);
  };
  const all = withSync(h('button', { type: 'button', onclick: () => { found.forEach(add); changed(); } }), () => {
    const left = found.filter((f) => !isAdded(f)).length;
    all.textContent = `Add all ${left}`;
    all.hidden = left < 2;
  });
  $('results').replaceChildren(
    h('p', { className: 'found' }, h('span', { textContent: total > found.length ? `The first ${found.length} of ${total}. Type more of the name to find the others.` : `Found ${count(total, 'satellite')}` }), group, all),
    h('ul', {}, ...found.map((f) => {
      const button = withSync(h('button', { type: 'button', onclick: () => { add(f); changed(); } }), () => {
        button.disabled = isAdded(f);
        button.textContent = button.disabled ? 'Added' : 'Add';
        button.setAttribute('aria-label', `${button.textContent} ${f.name}`);
      });
      return h('li', {}, button, h('b', { textContent: f.name }), h('span', { textContent: f.catalog_number }),
        h('span', { textContent: `${Math.round(f.altitude / 10) * 10} km high${f.launched ? `, launched ${f.launched}` : ''}` }));
    })));
  changed();
});

// ---- 3D models, saving and loading ----

const modelList = withSync($('modelList'), () => {
  const users = (name) => draft.satellites.filter((sat, i) => lookFor(plain.satellites[i], plain).model === name).length;
  modelList.replaceChildren(...models.map((name) => h('li', {}, h('b', { textContent: name }), ` used by ${count(users(name), 'satellite')}`)));
});
$('addModels').addEventListener('click', async () => {
  const result = await app.addModels();
  models = result.models;
  $('modelProblem').textContent = result.problem;
  changed();
});
$('openModels').addEventListener('click', () => app.openModels());
$('openFile').addEventListener('click', () => app.openSettingsFile());

function show(loaded) {
  ({ models, altitudes } = loaded);
  geostationary = new Set(loaded.geostationary);
  basedOn = loaded.based_on;
  draft = toDraft(loaded.settings);
  plain = toSettings(draft);
  saved = JSON.stringify(plain);
  $('problem').hidden = !loaded.problem;
  $('problem').textContent = `${loaded.problem} Saving here replaces the file.`;

  $('locationFields').replaceChildren(nameField(draft.my_location, () => []), ...placeFields(draft.my_location));
  $('passFields').replaceChildren(overheadField(draft), angleField(draft));
  $('updateFields').replaceChildren(timeField('Daily update', 'daily_update'));
  $('sharingFields').replaceChildren(numberField('Port', draft, 'port', { min: 1024, max: 65535, step: 1, note: () => 'Change it only if another program uses this one.' }));
  $('wallFields').replaceChildren(
    yesNoField('Wall mode', 'wall_mode'),
    timeField('Dim from', 'dim_from', () => 'Only in wall mode, while the mouse is still'),
    timeField('Dim until', 'dim_until'),
    numberField('Night brightness', draft, 'night_brightness', { min: 5, max: 100, note: () => 'Percent. 100 is not dimmed.' }),
    yesNoField('Start with Windows', 'start_with_windows', loaded.installed ? 'Once you have signed in' : 'Only for the installed app, not with npm start'),
    yesNoField('Then full screen', 'full_screen', 'F11 also turns full screen on and off, and Esc turns it off'));
  const address = h('input', { type: 'text', required: true, pattern: '[\\w.\\-]+(:\\d{1,5})?', title: 'An address such as 192.168.1.21 or spacedisplay.local', spellcheck: false, oninput: () => { draft.board_address = trimmed(address); changed(); } });
  $('boardFields').replaceChildren(
    yesNoField('Overhead LED', 'led_signal', 'Lights while a satellite is overhead'),
    yesNoField('Comm pass LED', 'comm_led_signal', 'Lights while a satellite is in a comm pass'),
    field('Board address', address, { value: () => draft.board_address, note: () => 'The same one as on the control page' }));
  const token = h('input', { type: 'password', pattern: '[\\w.\\-]+', title: 'A token has letters, digits, dots, dashes and underscores', autocomplete: 'off', spellcheck: false, oninput: () => { draft.cesium_token = trimmed(token); changed(); } });
  $('earthFields').replaceChildren(field('Cesium token', token, { value: () => draft.cesium_token, note: () => 'Leave it empty to use only the built-in picture' }));
  $('version').textContent = `Version ${loaded.version}.`;
  $('satelliteList').replaceChildren(...draft.satellites.map(satelliteRow));
  $('groupList').replaceChildren(...draft.groups.map(groupRow));
  $('stationList').replaceChildren(...draft.stations.map(stationRow));
  changed(true);
}

// ---- What works right away, without Save ----

const clock = (time) => new Date(time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
$('update').addEventListener('click', () => app.updateNow());
$('testOverhead').addEventListener('click', () => app.test('overhead'));
$('testComm').addEventListener('click', () => app.test('comm_pass'));
app.onStatus((s) => {
  const downloaded = s.orbits_downloaded_at && new Date(s.orbits_downloaded_at);
  $('downloaded').textContent = s.updating ? 'Downloading…'
    : downloaded ? `Last downloaded ${downloaded.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${clock(downloaded)}` : 'Nothing downloaded yet';
  $('update').disabled = s.updating || s.update_unlocks_at > 0;
  $('unlocks').textContent = !s.updating && s.update_unlocks_at > 0 ? `Available again at ${clock(s.update_unlocks_at)}` : '';
  $('testing').textContent = s.test_kind ? 'Test running' : '';
  $('ledResult').textContent = s.led_result?.text ?? '';
  $('ledResult').className = s.led_result && !s.led_result.ok ? 'warn' : 'quiet';
  $('ionResult').textContent = s.ion_result?.text ?? '';
  $('ionResult').className = s.ion_result && !s.ion_result.ok ? 'warn' : 'quiet';
  const credits = s.ion_result?.credits ?? [];
  if ($('ionCredits').dataset.shown !== JSON.stringify(credits)) { // left alone otherwise, so the links can be clicked
    $('ionCredits').dataset.shown = JSON.stringify(credits);
    $('ionCredits').hidden = !credits.length;
    $('ionCredits').querySelector('ul').replaceChildren(...credits.map((parts) =>
      h('li', {}, ...parts.map(({ text, url }) => (url ? h('a', { href: url, target: '_blank', textContent: text }) : text)))));
  }
  const lines = s.addresses.map((a) => `${a.url} (${a.adapter})`);
  if ($('addresses').dataset.shown !== lines.join()) { // left alone otherwise, so the text can be selected
    $('addresses').dataset.shown = lines.join();
    $('addresses').replaceChildren(...lines.map((line) => h('li', { textContent: line })));
  }
});

// A field with a mistake can only be shown if the line it's in is open.
document.addEventListener('invalid', (event) => { const line = event.target.closest('details'); if (line) line.open = true; }, true);

$('settings').addEventListener('submit', async (event) => {
  event.preventDefault();
  const sent = plain; // it can be edited again before the answer comes
  const { problem, based_on } = await app.saveSettings(sent, basedOn);
  if (problem) return say(problem, true);
  basedOn = based_on;
  saved = JSON.stringify(sent);
  $('problem').hidden = true;
  changed();
  if (!isDirty()) say('Saved.');
});
$('discard').addEventListener('click', async () => show(await app.loadSettings()));

// main.js asks before closing the window.
window.addEventListener('beforeunload', (event) => { if (isDirty()) event.preventDefault(); });
// The file or the models folder may have been changed in another window.
window.addEventListener('focus', async () => {
  if (!draft) return;
  const loaded = await app.loadSettings();
  if (!isDirty() && loaded.based_on !== basedOn) show(loaded);
  else if (loaded.models.join() !== models.join()) { models = loaded.models; changed(); }
});

show(await app.loadSettings());
