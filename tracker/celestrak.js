// Downloads orbit data from CelesTrak and keeps it on disk.
//
// CelesTrak's rules (https://celestrak.org/usage-policy.php): download each thing at most once per
// 2-hour update, use the CSV format, and stop on any error until a person has looked at it.
//
// - Automatic: once a day after `daily_update`, plus any satellite that has never been fetched.
// - Manual (Update now): locked for 2 hours after any download.
// - The time of each request is saved before it is sent, so a restart can't get around the limit.
// - No internet: nothing is tried for 2 hours. The button still works, as nothing was downloaded.
// - Unknown number: that satellite is not asked for again until someone presses Update now.
// - Any other answer: all downloads stop until someone presses Update now.

import fs from 'node:fs';

export const TWO_HOURS = 2 * 60 * 60 * 1000;
const URL_START = 'https://celestrak.org/NORAD/elements/gp.php?FORMAT=csv&CATNR=';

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
    this.state = { stopped: null, offline_at: null, satellites: {} };
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (saved.satellites) Object.assign(this.state, saved);
    } catch { /* first run, or a damaged file: start empty */ }
  }

  save() {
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
  orbit(number) {
    const e = this.entry(number);
    return e.result === 'not_found' ? null : e.orbit;
  }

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
      if (e.result === 'not_found' || age(e.requested_at, now) < TWO_HOURS) return false;
      return e.result !== 'ok' || age(e.fetched_at, now) > now - scheduled;
    });
  }

  updateDue(numbers, dailyUpdate) { return this.download(this.due(numbers, dailyUpdate)); }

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
    let status, body;
    try {
      const response = await this.request(URL_START + number, { signal: AbortSignal.timeout(30000), redirect: 'manual' });
      status = response.status;
      body = await response.text();
    } catch {
      // No answer at all. If part of one arrived, it counts as a download.
      e.result = status ? 'error' : 'offline';
      if (status) this.stop('the answer was cut off');
      else this.state.offline_at = this.clock();
      return false;
    }
    this.state.offline_at = null;
    if (body.startsWith('No GP data found')) {
      e.result = 'not_found';
      return true;
    }
    const orbit = status === 200 && parseCsv(body)[0];
    if (!orbit || Number(orbit.NORAD_CAT_ID) !== number || !orbit.EPOCH || !orbit.MEAN_MOTION) {
      e.result = 'error';
      this.stop(status === 200 ? 'the answer was not orbit data' : `error ${status}`);
      return false;
    }
    Object.assign(e, { result: 'ok', fetched_at: this.clock(), orbit });
    return true;
  }

  stop(why) { this.state.stopped = { at: this.clock(), why }; }
}
