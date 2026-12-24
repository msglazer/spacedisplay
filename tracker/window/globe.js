// The 3D globe. The Earth stays still, with my location in the middle, and everything else moves
// around it. The Earth pictures are in this folder. With a Cesium account, sharper ones go on top (ion.js).
//
// - Orbits are drawn as one trip around, in a frame that doesn't turn with the Earth, and turned
//   into place for each picture.
// - The amber circle is the overhead distance around my location: the selected satellite's, or else
//   the default. The teal ones show where on the ground a satellite is when a comm pass starts or ends:
//   a faint one for the selected satellite (or the one with the widest reach). During a pass there is
//   a bright one for each satellite.
// - A dot with a line up to the satellite shows the spot below it, which is what has to be inside the
//   circle. The satellite itself is so high that it can look as if it's outside.
// - A satellite higher than the view, such as a geostationary one, would be behind it. So it is drawn on
//   that spot on the ground instead, without its orbit.

import { averageAltitude, earthAngle, groundCircle, groundRadius, isGeostationary, pathAround, passCircle, positionAt, readOrbit } from '../orbits.js';
import { lookFor, MODELS, rulesFor } from '../rules.js';
import { IonPictures } from './ion.js';

const C = Cesium;
const OVERHEAD = '#ffc35c', COMM = '#5fd6c4', PLACE = '#ffffff';
const DRIFT = 4, DRIFT_TIME = 20 * 60 * 1000; // degrees around my location, and how long one round takes
const EARTH_TURN = 7.292e-5; // radians per second
const FILL = 0.8; // how much of the view's height or width the Earth takes up
const CLOSEST = 400e3, CLOSEST_SHARP = 50e3; // meters: closer than this, the pictures get blurry
const meters = (p) => new C.Cartesian3(p.x * 1000, p.y * 1000, p.z * 1000);
const lonLat = (p) => { const c = C.Cartographic.fromCartesian(p); return [c.longitude, c.latitude]; };
const ms = (julian) => C.JulianDate.toDate(julian).getTime();
const color = (css, alpha = 1) => C.Color.fromCssColorString(css).withAlpha(alpha);

/** Draws a marker, so there are no picture files to look after. Twice its size, for sharp screens. */
function marker(symbol, css) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const g = canvas.getContext('2d');
  g.translate(32, 32);
  g.lineJoin = 'round';
  const shape = (corners, radius) => {
    g.beginPath();
    corners.forEach(([angle, r = 1]) => g.lineTo(Math.sin(angle * Math.PI / 180) * radius * r, -Math.cos(angle * Math.PI / 180) * radius * r));
    g.closePath();
  };
  const paths = {
    dot: () => { g.beginPath(); g.arc(0, 0, 15, 0, 7); },
    square: () => shape([[45], [135], [225], [315]], 20),
    diamond: () => shape([[0], [90], [180], [270]], 23),
    triangle: () => shape([[0], [120], [240]], 24),
    star: () => shape([...Array(10).keys()].map((i) => [i * 36, i % 2 ? 0.42 : 1]), 26),
    cross: () => shape([[12, 1], [33, 0.42], [57, 0.42], [78, 1], [102, 1], [123, 0.42], [147, 0.42], [168, 1], [192, 1], [213, 0.42], [237, 0.42], [258, 1], [282, 1], [303, 0.42], [327, 0.42], [348, 1]], 24),
    place: () => { g.beginPath(); g.arc(0, 0, 9, 0, 7); },
    station: () => shape([[0], [120], [240]], 17),
  };
  paths[symbol]();
  g.lineWidth = 7;
  g.strokeStyle = '#0b1120';
  g.stroke();
  g.fillStyle = css;
  g.fill();
  if (symbol === 'place') {
    g.beginPath();
    g.arc(0, 0, 20, 0, 7);
    g.lineWidth = 5;
    g.strokeStyle = css;
    g.stroke();
  }
  return canvas;
}

export class Globe {
  /**
   * `onPick` gets a catalog number, or null for a click beside everything. `onIon` gets what came of the
   * Cesium account: { ok, text, credits }, or null without one.
   */
  constructor(container, timelineContainer, credits, onPick, onIon) {
    this.satellites = new Map(); // catalog number -> what is drawn for it
    this.circles = new Map();
    this.selected = null;
    this.live = true;

    this.widget = new C.CesiumWidget(container, {
      baseLayer: C.ImageryLayer.fromProviderAsync(C.SingleTileImageryProvider.fromUrl('earth-day.jpg')),
      creditContainer: credits, // shows only Cesium's logo, and only with an account: the credits are on the settings page
      requestRenderMode: true, // draws only when something moves
      maximumRenderTimeChange: 0.1,
      scene3DOnly: true,
      useBrowserRecommendedResolution: false,
    });
    const { scene, camera, clock } = this.widget;
    this.scene = scene;
    this.camera = camera;
    this.clock = clock;

    const layers = scene.imageryLayers;
    const atNight = { dayAlpha: 0, brightness: 3 }; // the night side is drawn at a third of its brightness
    const night = C.ImageryLayer.fromProviderAsync(C.SingleTileImageryProvider.fromUrl('earth-night.jpg'), atNight);
    layers.add(night);
    this.ion = new IonPictures(layers, [
      { asset: 3954, name: 'Sentinel-2', above: layers.get(0), look: {} },
      { asset: 3812, name: 'Earth at Night', above: night, look: atNight },
    ], () => {
      credits.hidden = !this.ion.shown;
      scene.screenSpaceCameraController.minimumZoomDistance = this.ion.shown ? CLOSEST_SHARP : CLOSEST;
      scene.requestRender();
      onIon(this.ion.result);
    });
    scene.globe.enableLighting = true;
    scene.globe.showGroundAtmosphere = false; // it turns the night side black
    // Day and night at every zoom, rather than only from far away.
    scene.globe.lightingFadeOutDistance = scene.globe.nightFadeOutDistance = 0;
    scene.globe.lightingFadeInDistance = scene.globe.nightFadeInDistance = 1;
    scene.globe.tileCacheSize = 300; // so that wall mode's drift doesn't ask Cesium for the same pieces again
    scene.screenSpaceCameraController.minimumZoomDistance = CLOSEST;
    scene.screenSpaceCameraController.maximumZoomDistance = 400e6;

    this.rings = scene.primitives.add(new C.PolylineCollection());
    this.links = scene.primitives.add(new C.PolylineCollection());
    this.dots = scene.primitives.add(new C.PointPrimitiveCollection());
    scene.preRender.addEventListener((s, time) => this.move(ms(time)));

    this.timeline = new C.Timeline(timelineContainer, clock);
    this.timeline.makeLabel = (time) => C.JulianDate.toDate(time).toLocaleTimeString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
    this.timeline.addEventListener('settime', (event) => this.goTo(ms(event.timeJulian)));
    this.marks = {
      overhead: this.timeline.addHighlightRange(OVERHEAD, 9, 0),
      comm: this.timeline.addHighlightRange(COMM, 9, 9),
    };
    this.backToNow();

    new C.ScreenSpaceEventHandler(scene.canvas).setInputAction((click) => {
      onPick(scene.pick(click.position)?.id?.catalogNumber ?? null);
    }, C.ScreenSpaceEventType.LEFT_CLICK);

    // Keep the Earth the right size as the window changes, until someone moves the view.
    this.centered = true;
    for (const type of ['pointerdown', 'wheel']) scene.canvas.addEventListener(type, () => { this.centered = false; });
    new ResizeObserver(() => {
      this.timeline.resize();
      scene.globe.maximumScreenSpaceError = 1.33 / devicePixelRatio; // as much detail as the screen can show
      if (this.centered) this.center(0);
      scene.requestRender();
    }).observe(container);
  }

  get time() { return ms(this.clock.currentTime); }

  backToNow() {
    this.live = true;
    this.clock.clockStep = C.ClockStep.SYSTEM_CLOCK;
    this.clock.shouldAnimate = true;
    this.showDay();
  }

  /** Looks at another time, from where it carries on at the speed set with play(). */
  goTo(time) {
    if (this.live) this.clock.multiplier = 1;
    this.live = false;
    this.clock.clockStep = C.ClockStep.SYSTEM_CLOCK_MULTIPLIER;
    this.clock.currentTime = C.JulianDate.fromDate(new Date(time));
    this.scene.requestRender();
  }

  play(speed) {
    if (this.live) this.goTo(Date.now());
    this.clock.multiplier = speed;
  }

  /** The timeline runs from now to 24 hours ahead. */
  showDay() {
    const now = Date.now();
    this.dayShown = now;
    this.timeline.zoomTo(C.JulianDate.fromDate(new Date(now)), C.JulianDate.fromDate(new Date(now + 24 * 3600e3)));
  }

  /** Wall mode: the view circles slowly around my location, so that nothing stays in one spot. `size` is 0 to 1. */
  drift(size) {
    if (!this.settings || !this.centered) return;
    const { latitude, longitude } = this.settings.my_location;
    const turn = Date.now() / DRIFT_TIME * 2 * Math.PI;
    const lat = Math.max(-89, Math.min(89, latitude + size * DRIFT * Math.cos(turn)));
    const lon = longitude + size * DRIFT * Math.sin(turn) / Math.max(0.1, Math.cos(latitude * Math.PI / 180));
    this.camera.setView({ destination: C.Cartesian3.fromDegrees(lon, lat, this.homeHeight()) });
  }

  center(seconds = 0.8) {
    if (!this.settings) return;
    const { latitude, longitude } = this.settings.my_location;
    this.camera.flyTo({ destination: C.Cartesian3.fromDegrees(longitude, latitude, this.homeHeight()), duration: seconds });
    this.centered = true;
  }

  /** How high the view has to be for the Earth to fill the window. */
  homeHeight() {
    const { fov, aspectRatio } = this.camera.frustum; // fov is for the longer side
    const wide = Math.tan(fov / 2);
    const smaller = Math.atan(aspectRatio > 1 ? wide / aspectRatio : wide * aspectRatio);
    const R = 6378137;
    return R / Math.sin(Math.atan(Math.tan(smaller) * FILL)) - R;
  }

  /** `orbits` is catalog number -> orbit data. Satellites with a bad model get their symbol instead. */
  setConfig(settings, orbits, badModels) {
    const moved = JSON.stringify(settings.my_location) !== JSON.stringify(this.settings?.my_location);
    this.settings = settings;
    this.ion.use(settings.cesium_token);
    this.widget.entities.removeAll();
    this.rings.removeAll();
    for (const drawn of this.circles.values()) drawn.forEach((primitive) => this.scene.primitives.remove(primitive));
    this.circles.clear();
    this.satellites.clear();

    const text = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const label = (words, css, offset) => ({
      text: words,
      font: `600 ${Math.round(text * 0.9)}px "Segoe UI", system-ui, sans-serif`,
      fillColor: color(css),
      outlineColor: color('#0b1120'),
      outlineWidth: 4,
      style: C.LabelStyle.FILL_AND_OUTLINE,
      pixelOffset: new C.Cartesian2(0, -offset * text),
    });
    const place = (p, symbol, css) => this.widget.entities.add({
      position: C.Cartesian3.fromDegrees(p.longitude, p.latitude, p.altitude_m ?? 0),
      billboard: { image: marker(symbol, css), width: text * 1.6, height: text * 1.6 },
      label: label(p.name, css, 1.3),
    });
    for (const st of settings.stations) place(st, 'station', COMM);
    place(settings.my_location, 'place', PLACE);

    for (const sat of settings.satellites) {
      const orbit = orbits[sat.catalog_number];
      if (!orbit) continue;
      const satrec = readOrbit(orbit);
      const look = lookFor(sat, settings);
      if (badModels.includes(look.model)) look.model = null;
      const drawn = { satrec, look, rules: rulesFor(sat, settings), altitude: averageAltitude(orbit), geostationary: isGeostationary(orbit), at: null, high: false, position: new C.Cartesian3(), shownAt: new C.Cartesian3(), turn: new C.Quaternion(), ringTime: null };
      const seen = () => drawn.at !== null;
      const entity = this.widget.entities.add({
        position: new C.CallbackPositionProperty((time, result) => (seen() ? C.Cartesian3.clone(drawn.shownAt, result) : undefined), false),
        orientation: new C.CallbackProperty((time, result) => C.Quaternion.clone(drawn.turn, result), false),
        label: label(sat.name, look.color, look.model ? 2 : 1.2),
      });
      if (look.model) {
        const own = !MODELS.includes(look.model);
        entity.model = {
          uri: own ? `/my-models/${encodeURIComponent(look.model)}` : `/models/${look.model}.glb`,
          minimumPixelSize: text * 3.6, // far larger than life, or it couldn't be seen
        };
      } else {
        entity.billboard = { image: marker(look.symbol, look.color), width: text * 1.7, height: text * 1.7 };
      }
      entity.catalogNumber = sat.catalog_number;
      drawn.ring = this.rings.add({ id: entity, width: 1.5, material: C.Material.fromType('Color') });
      this.satellites.set(sat.catalog_number, drawn);
    }
    this.move(this.time);
    this.select(this.selected);
    if (moved) this.center(0);
    this.scene.requestRender();
  }

  select(number) {
    this.selected = this.satellites.has(number) ? number : null;
    for (const [n, drawn] of this.satellites) {
      const dim = this.selected !== null && n !== this.selected;
      drawn.ring.width = n === this.selected ? 3.5 : 1.5;
      drawn.ring.material.uniforms.color = color(drawn.look.color, dim ? 0.25 : 0.85);
    }
    if (this.status) this.setStatus(this.status);
    this.scene.requestRender();
  }

  /** Puts everything where it belongs at a time. Runs before each picture is drawn. */
  move(time) {
    const viewHeight = C.Cartesian3.magnitude(this.camera.positionWC);
    this.rings.modelMatrix = C.Matrix4.fromRotationTranslation(C.Matrix3.fromRotationZ(-earthAngle(time)));
    for (const drawn of this.satellites.values()) {
      const p = positionAt(drawn.satrec, time), soon = positionAt(drawn.satrec, time + 1000);
      if (!p || !soon || !Number.isFinite(p.x)) { drawn.at = null; drawn.ring.show = false; continue; }
      drawn.at = time;
      drawn.distance = Math.hypot(p.x, p.y, p.z);
      drawn.position = meters(p);
      drawn.high = drawn.distance * 1000 > viewHeight;
      drawn.shownAt = drawn.high ? C.Cartesian3.fromRadians(...lonLat(drawn.position), 6000) : drawn.position;
      // Models face the way they travel, with their top away from the Earth.
      const up = C.Cartesian3.normalize(drawn.position, new C.Cartesian3());
      const travel = C.Cartesian3.subtract(meters(soon), drawn.position, new C.Cartesian3());
      travel.x -= EARTH_TURN * drawn.position.y; // the Earth turns along, and a geostationary one only does that
      travel.y += EARTH_TURN * drawn.position.x;
      const left = C.Cartesian3.normalize(C.Cartesian3.cross(up, travel, new C.Cartesian3()), new C.Cartesian3());
      const ahead = C.Cartesian3.cross(left, up, new C.Cartesian3());
      C.Quaternion.fromRotationMatrix(new C.Matrix3(ahead.x, left.x, up.x, ahead.y, left.y, up.y, ahead.z, left.z, up.z), drawn.turn);
      if (drawn.ringTime === null || Math.abs(time - drawn.ringTime) > drawn.period / 4) {
        const { path, period } = pathAround(drawn.satrec, time);
        drawn.ring.positions = path.map(meters);
        Object.assign(drawn, { ringTime: time, period });
      }
      drawn.ring.show = !drawn.high && drawn.ring.positions.length > 2;
    }
    for (const { line, dot, from, to } of this.lines ?? []) {
      line.show = !to.high;
      if (dot) dot.show = !to.high;
      const below = dot && C.Cartesian3.fromRadians(...lonLat(to.position), 6000);
      line.positions = [from ?? below, to.position];
      if (dot) {
        dot.position = below;
        // In front of the satellite's model, but not through the Earth: only as far as the horizon.
        dot.disableDepthTestDistance = Math.sqrt(Math.max(0, C.Cartesian3.magnitudeSquared(this.camera.positionWC) - 6371e3 ** 2));
      }
    }
  }

  /** Shows who is in a pass. `status` is for the time on the clock. */
  setStatus(status) {
    this.status = status;
    if (!this.settings) return;
    const home = this.settings.my_location;
    const wanted = new Map(); // what circles there should be
    const lines = [];
    const around = (km, active) => wanted.set([home.name, OVERHEAD, km, active].join('|'), () => groundCircle(home, km));
    const circle = (st, drawn, active) => {
      // Rounded, so that it isn't redrawn all the time as the height changes a little.
      const distance = Math.round(drawn.distance / 5) * 5, angle = drawn.rules.comm_deg;
      const key = [st.name, COMM, `${angle}/${distance}`, active].join('|');
      if (!wanted.has(key)) wanted.set(key, () => passCircle(st, angle, distance));
    };
    const faint = (st, users) => {
      const chosen = users.find((d) => d === this.satellites.get(this.selected));
      const reach = (d) => groundRadius(d.rules.comm_deg, d.altitude);
      const d = chosen ?? (this.selected === null ? users.toSorted((a, b) => reach(b) - reach(a))[0] : null);
      if (d) circle(st, d, false);
    };
    const all = [...this.satellites.values()].filter((d) => d.at !== null);
    around((this.satellites.get(this.selected)?.rules ?? this.settings).overhead_km, false);
    const comes = all.filter((d) => !d.geostationary && d.rules.comm_passes !== false);
    for (const st of this.settings.stations) faint(st, comes.filter((d) => d.rules.stations.includes(st)));

    for (const s of status.satellites) {
      const drawn = this.satellites.get(s.catalog_number);
      if (!drawn || drawn.at === null) continue;
      const link = (place, css) => {
        lines.push({ from: C.Cartesian3.fromDegrees(place.longitude, place.latitude, place.altitude_m ?? 0), to: drawn, css });
      };
      if (s.overhead) {
        around(drawn.rules.overhead_km, true);
        link(home, OVERHEAD);
      }
      if (s.in_comm_pass) {
        for (const st of this.settings.stations.filter((x) => s.stations.includes(x.name))) {
          if (!drawn.geostationary) circle(st, drawn, true); // it would cover half the Earth
          link(st, COMM);
        }
      }
      if (s.overhead || s.in_comm_pass || s.catalog_number === this.selected) lines.push({ from: null, to: drawn, css: drawn.look.color });
    }

    for (const [key, old] of this.circles) {
      if (wanted.has(key)) continue;
      old.forEach((primitive) => this.scene.primitives.remove(primitive));
      this.circles.delete(key);
    }
    for (const [key, points] of wanted) if (!this.circles.has(key)) this.circles.set(key, this.drawCircle(points(), key));

    this.links.removeAll();
    this.dots.removeAll();
    this.lines = lines.map(({ from, to, css }) => ({
      from, to,
      line: this.links.add({ width: from ? 2 : 1, positions: [], material: C.Material.fromType('Color', { color: color(css) }) }),
      dot: from ? null : this.dots.add({ pixelSize: 7, color: color(css), outlineColor: color('#0b1120'), outlineWidth: 2 }),
    }));

    // Marks the next passes on the bar, at least 6 minutes wide so that they can be seen.
    const next = [status.next_overhead, status.next_comm_pass];
    const at = (time) => C.JulianDate.fromDate(new Date(time));
    [this.marks.overhead, this.marks.comm].forEach((range, i) => {
      const start = Date.parse(next[i]?.starts_at), end = Date.parse(next[i]?.ends_at) || Infinity;
      if (next[i]) range.setRange(at(start), at(Math.max(start + 6 * 60000, Math.min(end, start + 24 * 3600e3))));
      else range.setRange(undefined, undefined);
    });
    const marked = next.map((pass) => pass?.starts_at).join();
    if (marked !== this.marked || (this.live && Date.now() - this.dayShown > 60000)) this.showDay(); // also draws the marks
    this.marked = marked;
    this.scene.requestRender();
  }

  drawCircle(points, key) {
    if (!points) return [];
    const [css, size, active] = key.split('|').slice(-3); // a name can have a | in it
    const on = active === 'true';
    const ground = C.Cartesian3.fromDegreesArrayHeights(points.flatMap(([lon, lat]) => [lon, lat, 6000]));
    const outline = new C.PolylineCollection();
    outline.add({ positions: ground, loop: true, width: on ? 3 : 1.25, material: C.Material.fromType('Color', { color: color(css, on ? 1 : 0.55) }) });
    if (css === OVERHEAD && size > 3000) return [this.scene.primitives.add(outline)]; // filled in, it would cover too much
    const inside = new C.Primitive({
      asynchronous: false,
      geometryInstances: new C.GeometryInstance({
        geometry: C.PolygonGeometry.fromPositions({ positions: ground, height: 5000, granularity: Math.PI / 90, vertexFormat: C.PerInstanceColorAppearance.FLAT_VERTEX_FORMAT }),
        attributes: { color: C.ColorGeometryInstanceAttribute.fromColor(color(css, on ? 0.22 : 0.06)) },
      }),
      appearance: new C.PerInstanceColorAppearance({ flat: true, translucent: true }),
      allowPicking: false,
    });
    return [this.scene.primitives.add(inside), this.scene.primitives.add(outline)];
  }
}
