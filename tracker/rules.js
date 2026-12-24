// Which settings apply to a satellite: its own if it has them, then its group's, then the default.
// And when it is night, for dimming. Used by both main.js and the windows.

export const SYMBOLS = ['dot', 'square', 'diamond', 'triangle', 'star', 'cross'];
export const MODELS = ['cubesat', 'panels', 'station']; // models/*.glb
// Kept away from the overhead (amber) and comm pass (teal) colors.
const COLORS = ['#7cc4ff', '#ff8fb0', '#b6e36a', '#c9a3ff', '#f2efe2', '#f07fe0', '#8fa0ff', '#e0b08c'];

const groupOf = (sat, settings) => settings.groups.find((g) => g.name === sat.group);

export function rulesFor(sat, settings) {
  const group = groupOf(sat, settings);
  const pick = (key, fallback) => sat[key] ?? group?.[key] ?? fallback;
  const names = pick('stations', null);
  return {
    overhead_km: pick('overhead_km', settings.overhead_km),
    comm_deg: pick('comm_deg', settings.comm_deg),
    comm_passes: pick('comm_passes', null), // null: only if it isn't geostationary
    led: pick('led', true), // whether it lights the display board's LED when it is overhead
    stations: names ? settings.stations.filter((st) => names.includes(st.name)) : settings.stations,
  };
}

/**
 * Whether someone picked this satellite's color. The settings page also saves automatic colors, when
 * removing a satellite would change them, and a group's color goes before those.
 */
export const pickedColor = (sat) => sat.color !== undefined && !COLORS.includes(sat.color);

/** Color, and either a model or a symbol. Without a color it gets the next one from the list above. */
export function lookFor(sat, settings) {
  const group = groupOf(sat, settings);
  // Taken together, so a satellite's own symbol wins over its group's model.
  const shape = [sat, group].find((s) => s?.model || s?.symbol);
  return {
    color: (pickedColor(sat) ? sat.color : group?.color ?? sat.color) ?? COLORS[settings.satellites.indexOf(sat) % COLORS.length],
    model: shape?.model ?? null,
    symbol: shape?.symbol ?? 'dot',
  };
}

/** Whether `time` is in the dimming hours, on this computer's clock. */
export function isNight({ dim_from: from, dim_until: until }, time) {
  const now = new Date(time).toTimeString().slice(0, 5);
  return from <= until ? now >= from && now < until : now >= from || now < until;
}
