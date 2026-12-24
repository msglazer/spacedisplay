// Fills in the panel and ties it to the globe. main.js sends the status once a second. While the
// globe is looking ahead, the status for that time is worked out here instead, with the same code.
import { groundRadius, Tracker } from '../orbits.js';
import { isNight, lookFor, rulesFor } from '../rules.js';
import { Globe } from './globe.js';

const $ = (id) => document.getElementById(id);
const BACK_AFTER = 10 * 60 * 1000; // looking ahead ends when nobody has touched anything for this long
const HIDE_AFTER = 10 * 1000;      // in wall mode, the controls go away this long after the mouse stops
const app = window.tracker;
const ahead = new Tracker();
let config = null, latest = null, globe = null, selected = null, touched = Date.now();

const clock = (time, seconds = false) => new Date(time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: seconds ? '2-digit' : undefined });
const dayAndTime = (time) => {
  const day = new Date(time).toDateString() === new Date().toDateString() ? '' : `${new Date(time).toLocaleDateString([], { month: 'short', day: 'numeric' })}, `;
  return day + clock(time);
};

/** 45 s, 4:05, 42 min, 3 h 10 min */
function length(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  if (s < 600) return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const min = Math.round(s / 60);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
}

function element(tag, text, className) {
  const e = document.createElement(tag);
  e.textContent = text;
  if (className) e.className = className;
  return e;
}

function showPass(id, now, active, endOf, next, testing, nothing) {
  const card = $(id);
  card.classList.toggle('on', active.length > 0 || testing);
  const names = active.map((s) => {
    const end = endOf(s);
    return end ? `${s.name}, ${length(Date.parse(end) - now)} left` : s.name;
  });
  if (testing) names.push('Test');
  card.querySelector('.now').textContent = names.join(' · ') || nothing;
  let text = 'Nothing coming in the next 24 hours';
  if (next) {
    const start = Date.parse(next.starts_at);
    text = `Next: ${next.satellite}${next.station ? ` with ${next.station}` : ''} in ${length(start - now)}, at ${clock(start)}`;
    if (next.ends_at) text += `, for ${length(Date.parse(next.ends_at) - start)}`;
  }
  const button = card.querySelector('.next');
  button.textContent = text;
  button.disabled = !next || !globe;
  button.dataset.starts = next?.starts_at ?? '';
}

const km = (n) => `${n.toLocaleString()} km`;

/** Updates a satellite's entry in the list. The button itself stays, or a click could miss it. */
function fillSatellite(li, s, now, notFound) {
  const sat = config.settings.satellites.find((x) => x.catalog_number === s.catalog_number);
  const [button, more] = li.children;
  button.setAttribute('aria-pressed', String(s.catalog_number === selected));
  const swatch = element('span', '', 'swatch');
  const state = element('span', '', 'state');
  if (sat) swatch.style.background = lookFor(sat, config.settings).color;
  if (s.no_data) {
    state.textContent = notFound ? `No data: CelesTrak doesn't have number ${s.catalog_number}` : 'No data yet';
    state.classList.add('warn');
  } else {
    if (s.overhead) state.append(element('span', 'Overhead', 'isOverhead'));
    if (s.overhead && s.in_comm_pass) state.append(' · ');
    if (s.in_comm_pass) state.append(element('span', `Comm pass: ${s.stations.join(', ')}`, 'isComm'));
    if (!state.childNodes.length) {
      state.textContent = s.geostationary && s.stations.length ? `Always in view of ${s.stations.join(', ')}` : s.elevation_deg > 0 ? 'Above the horizon' : 'Below the horizon';
    }
  }
  button.replaceChildren(swatch, element('b', s.name), element('span', s.no_data ? '' : `${s.elevation_deg.toFixed(1)}°`), state);

  const days = Math.floor((now - Date.parse(s.orbit_time)) / 86400000);
  const lines = s.orbit_is_old ? [element('p', `Orbit data is ${days} days old, so this may be inaccurate`, 'warn')] : [];
  if (s.catalog_number === selected && sat && !s.no_data) {
    const { my_location: home } = config.settings;
    const rules = rulesFor(sat, config.settings);
    const reach = km(Math.round(groundRadius(rules.comm_deg, s.altitude_km) / 10) * 10);
    lines.push(...[
      `${Math.abs(s.elevation_deg).toFixed(1)}° ${s.elevation_deg < 0 ? 'below' : 'above'} the horizon at ${home.name}`,
      `${s.altitude_km.toLocaleString()} km high, orbit data from ${dayAndTime(s.orbit_time)}`,
      `Overhead within ${km(rules.overhead_km)} of ${home.name}`,
      !(rules.comm_passes ?? !s.geostationary) ? `No comm passes${rules.comm_passes === null ? ', because it is geostationary' : ''}`
        : rules.stations.length ? `Comm pass above ${rules.comm_deg}°: within ${reach} of a ground station` : 'No ground stations',
    ].map((line) => element('p', line)));
  }
  more.replaceChildren(...lines);
}

function showSatellites(s, now) {
  const list = $('satellites');
  const numbers = s.satellites.map((x) => x.catalog_number).join();
  if (list.dataset.shown !== numbers) {
    list.dataset.shown = numbers;
    list.replaceChildren(...s.satellites.map((x) => {
      const li = document.createElement('li');
      li.append(element('button', '', 'satellite'), element('div', '', 'more'));
      li.firstChild.dataset.number = x.catalog_number;
      return li;
    }));
  }
  s.satellites.forEach((x, i) => fillSatellite(list.children[i], x, now, latest.not_found.includes(x.catalog_number)));
}

/** Shows a status: the present one from main.js, or one for the time the globe is looking at. */
function show(s, live) {
  const now = Date.parse(s.time);
  $('local').textContent = clock(now, true);
  $('utc').textContent = `${s.time.slice(11, 19)} UTC`;
  $('testing').hidden = !(live && s.test);
  $('ahead').hidden = live;
  if (!live) $('ahead').textContent = `Looking ahead to ${dayAndTime(now)}`;
  showPass('overhead', now, s.satellites.filter((x) => x.overhead), (x) => x.overhead_ends_at, s.next_overhead, live && latest.test_kind === 'overhead', 'Nothing overhead');
  showPass('comm', now, s.satellites.filter((x) => x.in_comm_pass), (x) => x.comm_pass_ends_at, s.next_comm_pass, live && latest.test_kind === 'comm_pass', 'No comm pass');

  showSatellites(s, now);
  globe?.setStatus(s);
}

function showAhead() {
  if (config && latest) show(ahead.status(config.settings, (n) => config.orbits[n], globe.time), false);
}

function refresh() {
  $('now').setAttribute('aria-pressed', String(!globe || globe.live));
  for (const b of document.querySelectorAll('[data-speed]')) b.setAttribute('aria-pressed', String(!!globe && !globe.live && globe.clock.multiplier === Number(b.dataset.speed)));
  if (!latest || !config) return;
  if (!globe || globe.live) show(latest, true);
  else showAhead();
}

function select(number) {
  selected = number === selected ? null : number;
  globe?.select(selected);
  refresh();
}

try {
  globe = new Globe($('globe'), $('timeline'), $('credits'), select, app.ionResult);
  // A graphics driver that restarts takes the globe with it, so start again.
  const startAgain = () => setTimeout(() => location.reload(), 10000);
  globe.widget.canvas.addEventListener('webglcontextlost', startAgain);
  globe.scene.renderError.addEventListener(startAgain);
} catch (error) {
  $('globe').replaceChildren(element('p', `The globe can't be shown on this computer (${error.message}). The list still works.`, 'warn'));
  $('controls').hidden = $('timeline').hidden = true;
}

/** Wall mode: hides the controls, dims at night and moves everything a little. Called once a second. */
function useWallMode() {
  const { wall_mode: on, night_brightness: brightness } = config.settings;
  const unused = Date.now() - touched;
  const idle = on && unused > HIDE_AFTER;
  if (!idle && document.body.classList.contains('idle') && globe?.centered) globe.center();
  document.body.classList.toggle('wall', on);
  document.body.classList.toggle('idle', idle);
  $('dim').style.opacity = idle && isNight(config.settings, Date.now()) ? 1 - brightness / 100 : 0;
  const turn = Date.now() / (30 * 60 * 1000) * 2 * Math.PI;
  for (const still of [document.querySelector('aside'), $('credits')]) {
    still.style.transform = idle ? `translate(${(4 * Math.sin(turn)).toFixed(1)}px, ${(4 + 4 * Math.cos(turn)).toFixed(1)}px)` : '';
  }
  if (!idle || !globe) return;
  if (unused > BACK_AFTER) {
    if (selected !== null) select(null);
    if (!globe.centered) globe.center();
  }
  globe.drift(Math.min(1, (unused - HIDE_AFTER) / 60000)); // starts slowly
}

app.onConfig((c) => {
  config = c;
  globe?.setConfig(c.settings, c.orbits, c.badModels);
  refresh();
});

app.onStatus((s) => {
  latest = s;
  $('problems').replaceChildren(...s.problems.map((p) => element('p', p)));
  if (globe && !globe.live && (Date.now() - touched > BACK_AFTER || globe.time < Date.now() - 60000 || globe.time > Date.now() + 25 * 3600e3)) globe.backToNow();
  if (!globe || globe.live) refresh();
  if (config) useWallMode();
});
setInterval(() => { if (globe && !globe.live) refresh(); }, 500);

for (const type of ['pointerdown', 'pointermove', 'keydown', 'wheel']) {
  document.addEventListener(type, (event) => {
    if (type === 'pointermove' && !event.movementX && !event.movementY) return;
    touched = Date.now();
    if (document.body.classList.contains('idle')) useWallMode();
  }, { passive: true });
}
$('satellites').addEventListener('click', (event) => {
  const number = event.target.closest('[data-number]')?.dataset.number;
  if (number) select(Number(number));
});
$('center').addEventListener('click', () => globe.center());
$('now').addEventListener('click', () => { globe.backToNow(); refresh(); });
$('speeds').addEventListener('click', (event) => {
  const { speed } = event.target.dataset;
  if (speed) { globe.play(Number(speed)); refresh(); }
});
for (const button of document.querySelectorAll('.next')) {
  button.addEventListener('click', () => { globe.goTo(Date.parse(button.dataset.starts) + 1000); globe.play(1); refresh(); });
}
$('fullScreen').addEventListener('click', () => app.fullScreen());
$('settings').addEventListener('click', () => app.openSettings());
