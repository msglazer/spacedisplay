// Downloads orbit data from CelesTrak and keeps it on disk.
//
// CelesTrak's rules (https://celestrak.org/usage-policy.php): download each thing at most once per
// 2-hour update, use the CSV format, and stop on any error until a person has looked at it.
//
// - Automatic: once a day after `daily_update`, plus any satellite that has never been fetched.
// - Manual (Update now): locked for 2 hours after any download.
// - The time of each request is saved before it is sent, so a restart can't get around the limit.
// - No internet: nothing is tried for 2 hours. The button still works, as nothing was downloaded.
// - Unknown number: that satellite is not asked for again until someone presses Update now. If it was
//   known before, its saved orbit stays in use, and it is asked for once a day for a week.
// - Any other answer: all downloads stop until someone presses Update now.
// - Searching (settings page): what is found is kept for 2 hours, and is used when searching for it
//   again or adding one of the satellites.

import fs from 'node:fs';

export const TWO_HOURS = 2 * 60 * 60 * 1000;
const WEEK = 7 * 24 * 60 * 60 * 1000;
const URL_START = 'https://celestrak.org/NORAD/elements/gp.php?FORMAT=csv&';

/** Parses CelesTrak's CSV into one object per line, keyed by the column names. */
export function parseCsv(text) {
  const rows = text.trim().split(/\r?\n/).map((line) =>
    [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map((m) => m[1]?.replaceAll('""', '"') ?? m[2]));
  const columns = rows.shift();
  return rows.map((row) => Object.fromEntries(columns.map((name, i) => [name, row[i]])));
}

/** The most recent time the clock read `hhmm`, in the computer's time zone. */
export function lastTimeOfDay(hhmm, now) {
  const [hours, minutes] = hhmm.split(':').map(Number);
  const t = new Date(now);
  t.setHours(hours, minutes, 0, 0);
  if (t.getTime() > now) t.setDate(t.getDate() - 1);
  return t.getTime();
}

const isOrbit = (row) => Boolean(row.NORAD_CAT_ID && row.EPOCH && row.MEAN_MOTION);

// A time in the future means the clock was wrong when it was saved, so don't wait for it.
const age = (time, now) => (time === null || time > now ? Infinity : now - time);

export class OrbitStore {
  /** `request`, `pause` and `clock` are replaced in the tests. */
  constructor(file, { request = fetch, pause = 1000, clock = Date.now } = {}) {
    Object.assign(this, { file, request, pause, clock });
    this.updating = false;
    this.saveProblem = null;
    // satellites: catalog number -> { requested_at, result, fetched_at, orbit }
    // result: asking | ok | offline | not_found | error
    // stopped: { at, why } after an error. offline_at: when a request last got no answer.
    // searches: { query, asked_at, orbits }, with orbits null until the answer is in.
    this.state = { stopped: null, offline_at: null, satellites: {}, searches: [] };
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (saved.satellites) Object.assign(this.state, saved);
    } catch { /* first run, or a damaged file: start empty */ }
  }

  save() {
    this.state.searches = this.state.searches.filter((s) => age(s.asked_at, this.clock()) < TWO_HOURS);
    try {
      fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.state, null, 1));
      fs.renameSync(this.file + '.tmp', this.file);
      this.saveProblem = null;
    } catch (error) {
      this.saveProblem = `Orbit data can't be saved: ${error.message}`;
    }
  }

  entry(number) { return this.state.satellites[number] ?? { requested_at: null, result: null, fetched_at: null, orbit: null }; }

  /** Orbit data to use for a satellite, or null. */
  orbit(number) { return this.entry(number).orbit; }

  /** When Update now can be used (0 = now). */
  unlocksAt() {
    const now = this.clock();
    const times = Object.values(this.state.satellites)
      .filter((e) => e.result !== 'offline' && age(e.requested_at, now) < TWO_HOURS)
      .map((e) => e.requested_at + TWO_HOURS);
    return Math.max(0, ...times);
  }

  /** Catalog numbers that should be downloaded automatically now. */
  due(numbers, dailyUpdate) {
    if (this.state.stopped || this.saveProblem) return [];
    const now = this.clock();
    if (age(this.state.offline_at, now) < TWO_HOURS) return [];
    const scheduled = lastTimeOfDay(dailyUpdate, now);
    return numbers.filter((number) => {
      const e = this.entry(number);
      if (age(e.requested_at, now) < TWO_HOURS) return false;
      if (e.result === 'not_found') return e.orbit !== null && age(e.fetched_at, now) < WEEK && age(e.requested_at, now) > now - scheduled;
      return e.result !== 'ok' || age(e.fetched_at, now) > now - scheduled;
    });
  }

  updateDue(numbers, dailyUpdate) {
    this.useSearches(numbers);
    return this.download(this.due(numbers, dailyUpdate));
  }

  /** Takes orbits from recent searches, if they are newer than the saved ones. */
  useSearches(numbers) {
    let changed = false;
    for (const { asked_at, orbits } of this.state.searches) {
      if (!orbits || age(asked_at, this.clock()) >= TWO_HOURS) continue;
      for (const number of numbers) {
        if (this.entry(number).fetched_at >= asked_at) continue;
        const orbit = orbits.find((o) => Number(o.NORAD_CAT_ID) === number);
        if (!orbit) continue;
        this.state.satellites[number] = { requested_at: asked_at, result: 'ok', fetched_at: asked_at, orbit };
        changed = true;
      }
    }
    if (changed) this.save();
  }

  /** Update now. Returns false if it is locked. */
  updateNow(numbers) {
    if (this.updating || this.unlocksAt() > 0) return false;
    this.state.stopped = null;
    this.download(numbers);
    return true;
  }

  async download(numbers) {
    if (this.updating || !numbers.length) return;
    this.updating = true;
    try {
      for (const [i, number] of numbers.entries()) {
        if (i) await new Promise((resolve) => setTimeout(resolve, this.pause));
        const e = { ...this.entry(number), requested_at: this.clock(), result: 'asking' };
        this.state.satellites[number] = e;
        this.save();
        if (this.saveProblem) { e.result = 'error'; return; }
        const carryOn = await this.downloadOne(number, e);
        this.save();
        if (!carryOn) return;
      }
    } finally {
      this.updating = false;
    }
  }

  /** Returns false if the rest of the downloads should not be tried. */
  async downloadOne(number, e) {
    const { orbits, failed } = await this.ask(`CATNR=${number}`);
    if (failed) {
      e.result = failed;
      return false;
    }
    if (!orbits.length) {
      e.result = 'not_found';
      return true;
    }
    if (Number(orbits[0].NORAD_CAT_ID) !== number) {
      e.result = this.stop('the answer was for another satellite');
      return false;
    }
    Object.assign(e, { result: 'ok', fetched_at: this.clock(), orbit: orbits[0] });
    return true;
  }

  /**
   * Looks for satellites by catalog number or part of a name. Returns { orbits } or { problem }.
   * Only for when a person asks, never automatically.
   */
  async search(text) {
    const query = text.trim().toUpperCase();
    const number = /^\d{1,9}$/.test(query) ? Number(query) : null;
    if (number === null && query.length < 3) return { problem: 'Type at least 3 letters of the name, or a catalog number.' };
    // Thousands of satellites, which CelesTrak asks people not to download without a need.
    if ('STARLINK-'.includes(query.replace(/\d{1,2}$/, ''))) return { problem: 'That finds thousands of satellites. Add the rest of the name, such as STARLINK-1234.' };

    // Anything found by a longer search was already in the shorter one.
    const recent = this.state.searches.filter((s) => age(s.asked_at, this.clock()) < TWO_HOURS);
    const same = recent.find((s) => s.orbits && number === null && query.includes(s.query));
    if (same) return { orbits: same.orbits.filter((o) => o.OBJECT_NAME.toUpperCase().includes(query)) };
    if (number !== null) {
      this.useSearches([number]);
      const e = this.entry(number);
      if (e.result === 'ok' && age(e.requested_at, this.clock()) < TWO_HOURS) return { orbits: [e.orbit] };
      if (e.result === 'not_found' && age(e.requested_at, this.clock()) < TWO_HOURS) return { orbits: [] };
    }

    if (this.updating) return { problem: 'Orbits are being downloaded. Try again in a moment.' };
    if (this.state.stopped) return { problem: 'Downloads are stopped, because CelesTrak gave an unexpected answer. Press Update now under Orbit data first.' };
    if (recent.some((s) => s.query === query)) return { problem: 'The last search for this was interrupted. CelesTrak asks to wait 2 hours before trying it again.' };
    const problems = {
      offline: 'CelesTrak can\'t be reached. Check the internet connection.',
      error: 'CelesTrak gave an unexpected answer, so downloads are stopped. The main window says more.',
    };

    if (number !== null) {
      await this.download([number]);
      const { result, orbit } = this.entry(number);
      return result === 'ok' ? { orbits: [orbit] } : result === 'not_found' ? { orbits: [] } : { problem: problems[result] ?? this.saveProblem };
    }
    this.updating = true;
    try {
      const search = { query, asked_at: this.clock(), orbits: null };
      this.state.searches.push(search);
      this.save();
      if (this.saveProblem) return { problem: this.saveProblem };
      const { orbits, failed } = await this.ask(`NAME=${encodeURIComponent(query)}`);
      if (failed === 'offline') this.state.searches = this.state.searches.filter((s) => s !== search);
      else search.orbits = orbits ?? null;
      this.save();
      return failed ? { problem: problems[failed] } : { orbits };
    } finally {
      this.updating = false;
    }
  }

  /** Sends one request. Returns { orbits }, empty if there are none, or { failed: 'offline' or 'error' }. */
  async ask(what) {
    let status, body;
    try {
      const response = await this.request(URL_START + what, { signal: AbortSignal.timeout(30000), redirect: 'manual' });
      status = response.status;
      body = await response.text();
    } catch {
      // If part of an answer arrived, it counts as a download.
      if (status) return { failed: this.stop('the answer was cut off') };
      this.state.offline_at = this.clock();
      return { failed: 'offline' };
    }
    this.state.offline_at = null;
    if (body.startsWith('No GP data found')) return { orbits: [] };
    if (status !== 200) return { failed: this.stop(`error ${status}`) };
    const orbits = parseCsv(body);
    if (!orbits.length || !orbits.every(isOrbit)) return { failed: this.stop('the answer was not orbit data') };
    return { orbits };
  }

  stop(why) {
    this.state.stopped = { at: this.clock(), why };
    return 'error';
  }
}
