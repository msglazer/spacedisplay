// Works out where each satellite is, whether it is overhead or in a comm pass, and what comes next.
//
// - Overhead: the point on the ground right below it is within its overhead distance of my location.
// - In a comm pass: above its comm angle, seen from at least one of its ground stations. A geostationary
//   satellite never rises or sets, so by default it has no comm passes.
// Angles are straight-line elevation above a flat horizon: no hills, buildings or bending of light.

// The full path, so that the window can load this file too.
import * as sgp4 from './node_modules/satellite.js/dist/index.js';
import { rulesFor } from './rules.js';

const DEG = Math.PI / 180;
const DAY = 24 * 60 * 60 * 1000;
const STEP = 10 * 1000;            // passes shorter than this could be missed
const REDO_AFTER = 10 * 60 * 1000; // so the search keeps reaching 24 hours ahead
const OLD_AFTER = 7 * DAY;
const EARTH_RADIUS = 6371; // km

export const readOrbit = (orbit) => sgp4.json2satrec(orbit);

/** SGP4 with the Earth-fixed position (km) at a time, or null if the orbit can't be worked out. */
export function positionAt(satrec, time) {
  const date = new Date(time);
  const result = sgp4.propagate(satrec, date);
  return result && sgp4.eciToEcf(result.position, sgp4.gstime(date));
}

export const siteFrom = (place) => ({
  latitude: place.latitude * DEG,
  longitude: place.longitude * DEG,
  height: (place.altitude_m ?? 0) / 1000,
});

/** Distance over the ground in km, between two places in radians. */
function groundDistance(a, b) {
  const h = Math.sin((b.latitude - a.latitude) / 2) ** 2
    + Math.cos(a.latitude) * Math.cos(b.latitude) * Math.sin((b.longitude - a.longitude) / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The overhead circle: [longitude, latitude] pairs in degrees, `km` away from a place. */
export function groundCircle(place, km, points = 120) {
  const { latitude, longitude } = siteFrom(place);
  const far = km / EARTH_RADIUS;
  return Array.from({ length: points }, (_, i) => {
    const direction = i / points * 2 * Math.PI;
    const lat = Math.asin(Math.sin(latitude) * Math.cos(far) + Math.cos(latitude) * Math.sin(far) * Math.cos(direction));
    const lon = longitude + Math.atan2(Math.sin(direction) * Math.sin(far) * Math.cos(latitude), Math.cos(far) - Math.sin(latitude) * Math.sin(lat));
    return [((lon / DEG + 540) % 360) - 180, lat / DEG];
  });
}

const elevation = (site, position) => sgp4.ecfToLookAngles(site, position).elevation / DEG;

/** How far the Earth has turned, in radians. Turns pathAround() into Earth-fixed positions. */
export const earthAngle = (time) => sgp4.gstime(new Date(time));

/**
 * One trip around the orbit, half before `time` and half after, in km. Does not turn with the Earth.
 *
 * A satellite doesn't come back to exactly where it was: the Earth isn't a perfect ball, so the orbit
 * itself turns a little on every trip. That would leave a gap of up to 60 km where the line ends. So the
 * first and last quarter are bent to meet halfway. In between, where the satellite is until the line is
 * worked out again, it is exact.
 */
export function pathAround(satrec, time, points = 240) {
  const period = 2 * Math.PI / satrec.no * 60000;
  const path = [];
  for (let i = 0; i <= points; i++) {
    const result = sgp4.propagate(satrec, new Date(time + (i / points - 0.5) * period));
    if (result) path.push(result.position);
  }
  if (path.length <= points) return { path, period }; // part of it can't be worked out
  const [start, end] = [path[0], path[points]];
  const bent = path.map((p, i) => {
    const trip = i / points - 0.5;
    const part = Math.sign(trip) * Math.max(0, Math.abs(trip) * 4 - 1) ** 2 / 2; // of the gap: -0.5 to 0.5
    return { x: p.x - part * (end.x - start.x), y: p.y - part * (end.y - start.y), z: p.z - part * (end.z - start.z) };
  });
  return { path: bent, period };
}

/**
 * The comm pass circle: where on the ground a satellite is when it appears at `angle` degrees from a
 * place. `distance` is the satellite's distance from the Earth's center in km. Returns
 * [longitude, latitude] pairs in degrees, or null if it is too low to ever appear that high.
 */
export function passCircle(place, angle, distance, points = 120) {
  const site = siteFrom(place);
  const { x, y, z } = sgp4.geodeticToEcf(site);
  const sinLat = Math.sin(site.latitude), cosLat = Math.cos(site.latitude);
  const sinLon = Math.sin(site.longitude), cosLon = Math.cos(site.longitude);
  const circle = [];
  for (let i = 0; i < points; i++) {
    const azimuth = i / points * 2 * Math.PI;
    const east = Math.sin(azimuth) * Math.cos(angle * DEG);
    const north = Math.cos(azimuth) * Math.cos(angle * DEG);
    const up = Math.sin(angle * DEG);
    // The line of sight, followed out to the satellite's distance.
    const dx = -sinLon * east - sinLat * cosLon * north + cosLat * cosLon * up;
    const dy = cosLon * east - sinLat * sinLon * north + cosLat * sinLon * up;
    const dz = cosLat * north + sinLat * up;
    const along = x * dx + y * dy + z * dz;
    const room = along * along - (x * x + y * y + z * z) + distance * distance;
    if (room < 0 || distance * distance < x * x + y * y + z * z) return null;
    const k = Math.sqrt(room) - along;
    const ground = sgp4.eciToGeodetic({ x: x + k * dx, y: y + k * dy, z: z + k * dz }, 0);
    circle.push([ground.longitude / DEG, ground.latitude / DEG]);
  }
  return circle;
}

/** Average height in km, from how many times a day it goes around. */
export const averageAltitude = (orbit) => Math.cbrt(398600.4418 * (DAY / 1000 / 2 / Math.PI / orbit.MEAN_MOTION) ** 2) - EARTH_RADIUS;

/**
 * Whether it stays over the same part of the Earth. At the same height, a tilted or stretched orbit does
 * rise and set. Old geostationary satellites drift to a tilt of up to 15 degrees, and still count.
 */
export const isGeostationary = (orbit) =>
  Math.abs(averageAltitude(orbit) - 35790) < 2500 && Number(orbit.INCLINATION) < 20 && Number(orbit.ECCENTRICITY) < 0.05;

/** About how far away on the ground, in km, a satellite is when it appears at `angle` degrees. */
export const groundRadius = (angle, altitude) =>
  EARTH_RADIUS * (Math.acos(EARTH_RADIUS * Math.cos(angle * DEG) / (EARTH_RADIUS + altitude)) - angle * DEG);

/** The opposite: the angle at which it appears from `km` away on the ground. */
export const angleAt = (km, altitude) =>
  Math.atan2(Math.cos(km / EARTH_RADIUS) - EARTH_RADIUS / (EARTH_RADIUS + altitude), Math.sin(km / EARTH_RADIUS)) / DEG;

/** Look angles in degrees and km, for checking against other trackers. */
export function lookAngles(orbit, place, time) {
  const position = positionAt(readOrbit(orbit), time);
  if (!position) return null;
  const { azimuth, elevation: el, rangeSat } = sgp4.ecfToLookAngles(siteFrom(place), position);
  return { azimuth: azimuth / DEG, elevation: el / DEG, range: rangeSat };
}

/**
 * Finds when isUp() is true: the end of the present pass (if any) and the next one to start.
 * Times are to the nearest second. An end is null if it is more than 24 hours away.
 */
export function findPasses(isUp, now) {
  const limit = now + DAY;
  const change = (from, to, before) => { // the second at which isUp stops being `before`
    while (to - from > 1000) {
      const middle = (from + to) / 2;
      if (isUp(middle) === before) from = middle; else to = middle;
    }
    return Math.round(to / 1000) * 1000;
  };
  const nextChange = (from, before) => {
    for (let t = from; t < limit; t += STEP) if (isUp(t + STEP) !== before) return { at: change(t, t + STEP, before), after: t + STEP };
    return null;
  };

  let from = now, ends_at = null;
  if (isUp(now)) {
    const end = nextChange(now, true);
    if (!end) return { ends_at: null, next: null };
    ends_at = end.at;
    from = end.after;
  }
  const start = nextChange(from, false);
  const end = start && nextChange(start.after, true);
  return { ends_at, next: start && { starts_at: start.at, ends_at: end?.at ?? null } };
}

export class Tracker {
  constructor() { this.cache = new Map(); }

  /** One satellite's status. `orbit` is CelesTrak's data for it, or null. */
  satellite(sat, orbit, settings, now) {
    const out = {
      name: sat.name,
      catalog_number: sat.catalog_number,
      overhead: false,
      in_comm_pass: false,
      geostationary: false,
      stations: [],
      elevation_deg: null,
      latitude: null,
      longitude: null,
      altitude_km: null,
      orbit_time: null,
      orbit_is_old: false,
      no_data: true,
    };
    if (!orbit) return { out, passes: null };

    const rules = rulesFor(sat, settings);
    const key = JSON.stringify([orbit, rules, settings.my_location]);
    let c = this.cache.get(sat.catalog_number);
    if (c?.key !== key) {
      c = {
        key,
        satrec: readOrbit(orbit),
        geostationary: isGeostationary(orbit),
        home: siteFrom(settings.my_location),
        stations: rules.stations.map((st) => ({ name: st.name, site: siteFrom(st) })),
        passes: null,
      };
      this.cache.set(sat.catalog_number, c);
    }

    const position = positionAt(c.satrec, now);
    if (!position || !Number.isFinite(position.x)) return { out, passes: null };
    const ground = sgp4.eciToGeodetic(position, 0); // already Earth-fixed, so no rotation
    const el = elevation(c.home, position);
    const epoch = Date.parse(orbit.EPOCH + 'Z');
    out.no_data = false;
    out.geostationary = c.geostationary;
    out.overhead = groundDistance(c.home, ground) <= rules.overhead_km;
    out.stations = c.stations.filter((st) => elevation(st.site, position) >= rules.comm_deg).map((st) => st.name);
    const hasPasses = rules.comm_passes ?? !c.geostationary;
    out.in_comm_pass = hasPasses && out.stations.length > 0;
    out.elevation_deg = Math.round(el * 10) / 10;
    out.latitude = Math.round(ground.latitude / DEG * 100) / 100;
    out.longitude = Math.round(ground.longitude / DEG * 100) / 100;
    out.altitude_km = Math.round(ground.height);
    out.orbit_time = new Date(epoch).toISOString();
    out.orbit_is_old = Math.abs(now - epoch) > OLD_AFTER;

    const p = c.passes;
    const passed = (time) => time !== null && time !== undefined && now >= time;
    if (!p || now < p.found_at || now - p.found_at > REDO_AFTER
      || passed(p.overhead.ends_at) || passed(p.overhead.next?.starts_at)
      || passed(p.comm.ends_at) || passed(p.comm.next?.starts_at)) {
      const isOverhead = (time) => {
        const where = positionAt(c.satrec, time);
        return !!where && groundDistance(c.home, sgp4.eciToGeodetic(where, 0)) <= rules.overhead_km;
      };
      const isInView = (time) => {
        const where = positionAt(c.satrec, time);
        return !!where && c.stations.some((st) => elevation(st.site, where) >= rules.comm_deg);
      };
      c.passes = {
        found_at: now,
        overhead: findPasses(isOverhead, now),
        comm: hasPasses ? findPasses(isInView, now) : { ends_at: null, next: null },
      };
      const start = c.passes.comm.next?.starts_at;
      if (start) {
        const where = positionAt(c.satrec, start);
        const best = c.stations.map((st) => ({ name: st.name, el: elevation(st.site, where) })).sort((a, b) => b.el - a.el)[0];
        c.passes.comm.next.station = best.name;
      }
    }
    return { out, passes: c.passes };
  }

  /** Everything about the satellites, for the window and the network. `test` is 'overhead', 'comm_pass' or null. */
  status(settings, orbitFor, now, test = null) {
    const iso = (time) => (time === null || time === undefined ? null : new Date(time).toISOString());
    const next = { overhead: null, comm: null };
    const satellites = settings.satellites.map((sat) => {
      const { out, passes } = this.satellite(sat, orbitFor(sat.catalog_number), settings, now);
      out.overhead_ends_at = out.overhead ? iso(passes.overhead.ends_at) : null;
      out.comm_pass_ends_at = out.in_comm_pass ? iso(passes.comm.ends_at) : null;
      for (const kind of ['overhead', 'comm']) {
        const pass = passes?.[kind].next;
        if (pass && (!next[kind] || pass.starts_at < next[kind].starts_at)) next[kind] = { satellite: sat.name, ...pass };
      }
      return out;
    });
    const lights = (s, i) => rulesFor(settings.satellites[i], settings).led;
    const nextOut = (pass) => pass && { ...pass, starts_at: iso(pass.starts_at), ends_at: iso(pass.ends_at) };
    return {
      time: iso(now),
      test: test !== null,
      overhead: test === 'overhead' || satellites.some((s) => s.overhead),
      led: test === 'overhead' || satellites.some((s, i) => s.overhead && lights(s, i)),
      comm_led: test === 'comm_pass' || satellites.some((s, i) => s.in_comm_pass && lights(s, i)),
      in_comm_pass: test === 'comm_pass' || satellites.some((s) => s.in_comm_pass),
      next_overhead: nextOut(next.overhead),
      next_comm_pass: nextOut(next.comm),
      satellites,
    };
  }
}
