// Shows the status main.js sends once a second.
const $ = (id) => document.getElementById(id);

const clock = (time, seconds = false) => new Date(time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: seconds ? '2-digit' : undefined });
const dayAndTime = (time) => {
  const day = new Date(time).toDateString() === new Date().toDateString() ? '' : `${new Date(time).toLocaleDateString([], { month: 'short', day: 'numeric' })}, `;
  return day + clock(time);
};
const utc = (time) => `${new Date(time).toISOString().slice(11, 19)} UTC`;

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
  card.querySelector('.next').textContent = text;
}

function row(s, now, notFound) {
  const tr = document.createElement('tr');
  tr.append(element('td', s.name));
  if (s.no_data) {
    const why = notFound ? `No data: CelesTrak doesn't have number ${s.catalog_number}` : 'No data yet';
    const td = element('td', why, 'warn');
    td.colSpan = 4;
    tr.append(td);
    return tr;
  }
  const what = document.createElement('td');
  if (s.overhead) what.append(element('span', 'Overhead', 'isOverhead'));
  if (s.overhead && s.in_comm_pass) what.append(' · ');
  if (s.in_comm_pass) what.append(element('span', `In comm pass: ${s.stations.join(', ')}`, 'isComm'));
  if (!what.childNodes.length) what.append(element('span', s.elevation_deg > 0 ? 'Above the horizon' : 'Below the horizon', 'quiet'));
  const days = Math.floor((now - Date.parse(s.orbit_time)) / 86400000);
  tr.append(
    what,
    element('td', `${s.elevation_deg.toFixed(1)}°`, 'number'),
    element('td', `${s.altitude_km.toLocaleString()} km`, 'number'),
    element('td', dayAndTime(s.orbit_time) + (s.orbit_is_old ? ` (${days} days old, may be inaccurate)` : ''), s.orbit_is_old ? 'warn' : ''),
  );
  return tr;
}

tracker.onStatus((s) => {
  const now = Date.parse(s.time);
  $('problems').replaceChildren(...s.problems.map((p) => element('p', p)));
  $('local').textContent = clock(now, true);
  $('utc').textContent = utc(now);
  $('testing').hidden = !s.test;

  showPass('overhead', now, s.satellites.filter((x) => x.overhead), (x) => x.overhead_ends_at, s.next_overhead, s.test_kind === 'overhead', 'Nothing overhead');
  showPass('comm', now, s.satellites.filter((x) => x.in_comm_pass), (x) => x.comm_pass_ends_at, s.next_comm_pass, s.test_kind === 'comm_pass', 'No comm pass');

  $('elevationHead').textContent = `Elevation from ${s.place}`;
  $('satellites').replaceChildren(...s.satellites.map((x) => row(x, now, s.not_found.includes(x.catalog_number))));

  $('downloaded').textContent = s.updating ? 'Downloading…'
    : s.orbits_downloaded_at ? `Last downloaded ${dayAndTime(s.orbits_downloaded_at)}` : 'Nothing downloaded yet';
  $('update').disabled = s.updating || s.update_unlocks_at > 0;
  $('unlocks').textContent = !s.updating && s.update_unlocks_at > 0 ? `Available again at ${clock(s.update_unlocks_at)}` : '';

  const list = $('addresses');
  const lines = s.addresses.map((a) => `${a.url} (${a.adapter})`);
  if (list.dataset.shown !== lines.join()) { // left alone otherwise, so the text can be selected
    list.dataset.shown = lines.join();
    list.replaceChildren(...lines.map((line) => element('li', line)));
  }
});

$('update').addEventListener('click', () => tracker.updateNow());
$('testOverhead').addEventListener('click', () => tracker.test('overhead'));
$('testComm').addEventListener('click', () => tracker.test('comm_pass'));
$('settings').addEventListener('click', () => tracker.openSettings());
