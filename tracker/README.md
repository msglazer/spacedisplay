# Satellite Tracker

A Windows app that shows your satellites on a 3D globe, which of them are overhead or in a comm pass,
and when the next one is. It shares that with other devices on your home network. The settings page and
installer come in later versions.

## Run it

In PowerShell. After getting a new version, do step 2 again.

1. Install Node.js once, then open a new PowerShell window:

   ```
   winget install --id OpenJS.NodeJS.LTS --exact
   ```

2. In the repo folder. The first time downloads Electron and CesiumJS, so it takes longer:

   ```
   cd tracker
   npm.cmd install
   npm.cmd start
   ```

   (`npm.cmd` rather than `npm`, because PowerShell may block scripts.)

3. If Windows Firewall asks, allow it on **private networks**. Other devices need that to read the
   status.

Closing the window leaves the app running as an icon by the clock (it may be behind the `^` arrow).
Right-click the icon to quit.

## The globe

My location is in the middle, with the side of the Earth that is in daylight lit up. Drag to turn it and
scroll to zoom. **Center** goes back.

- **Orbits** are drawn as one trip around the Earth. Click a satellite, on the globe or in the list, to
  highlight it and see its details. Click it again in the list to let go.
- **Circles** show where a satellite has to be above for a pass: amber for overhead, teal for comm. The
  higher the satellite, the wider the circle. Faint ones are for the selected satellite, or the one with
  the widest circle if none is selected. During a pass the circle is bright, with a line to the
  satellite. The dot below the satellite is what has to be inside: the satellite itself is so high that
  it can look as if it's outside.
- **Looking ahead**: click the bar at the bottom, or the "Next" line of a pass. Amber and teal marks on
  the bar are the next passes. 30× and 120× speed up time. **Now** goes back, and so does leaving it
  alone for 10 minutes. This only changes the window: other devices always get the present status.

## Settings

**Edit settings file** opens it in Notepad. Changes apply when you save. It starts with public places
and satellites as examples. If something is wrong, the app says what and keeps using the previous
settings.

| Setting | Meaning |
|---|---|
| `overhead_deg` | A satellite is overhead above this angle, seen from `my_location` |
| `comm_deg` | A satellite is in a comm pass above this angle, seen from one of its ground stations |
| `daily_update` | When to download orbits each day, 24-hour time |
| `port` | Where other devices read the status |
| `my_location`, `stations` | `latitude` and `longitude` in degrees (south and west are negative), `altitude_m` optional |
| `groups` | Satellites that share settings. Can have `overhead_deg`, `comm_deg`, `stations` and the look settings below |
| `satellites` | `name` (anything you like) and `catalog_number`. Can have a `group`, and anything a group can have |

A satellite uses its own value if it has one, then its group's, then the default. Without a `stations`
list it can use every ground station. Look up catalog numbers on
[CelesTrak](https://celestrak.org/satcat/search.php).

The file is `%APPDATA%\Satellite Tracker\settings.json`, with the downloaded orbits beside it. Neither
goes to GitHub. To start over, quit the app and delete `settings.json` and `settings.last-good.json`.

### How a satellite looks

| Setting | Values |
|---|---|
| `color` | Such as `"#7cc4ff"`. Without one, each satellite gets a different color |
| `symbol` | `dot` (used if nothing is set), `square`, `diamond`, `triangle`, `star`, `cross` |
| `model` | `cubesat`, `panels`, `station`, or your own file, such as `"hubble.glb"` |

For example: `{ "name": "ISS", "catalog_number": 25544, "model": "station" }`

Your own models are GLB files (glTF 2). **Open models folder** shows where to put them. Any number of
satellites can use the same one. They are drawn much larger than life, facing +Z with +Y away from the
Earth.

## Orbit data

From [CelesTrak](https://celestrak.org), once a day. **Update now** is locked for 2 hours after any
download, because that is their rule. After an unexpected answer the app stops asking until you press it.
A new satellite is downloaded as soon as you save it.

## Status for other devices

`GET http://<PC address>:8787/api/status`. The app shows the full address. Times are UTC.

| Field | Meaning |
|---|---|
| `overhead`, `in_comm_pass` | `true` if any satellite is, or during a test |
| `test` | `true` while a test button's 30 seconds run |
| `next_overhead`, `next_comm_pass` | `satellite`, `starts_at`, `ends_at`, and `station` for a comm pass. `null` if nothing is coming within 24 hours |
| `satellites` | One entry each: `overhead`, `in_comm_pass`, `stations` that can see it now, `elevation_deg` from my location, position, and `orbit_time` (how fresh its data is) |
| `problems` | Anything the app is warning about |

A test changes only the first three fields, not the satellite entries.

## Code

`main.js` ties it together; its header lists the other files. `npm.cmd test` runs a few quick checks.
Look angles were compared with [Skyfield](https://rhodesmill.org/skyfield/) for five orbits and four places
over 24 hours (2026-12-24): the largest difference was 0.003°.

The globe is [CesiumJS](https://cesium.com/platform/cesiumjs/), without a Cesium account and without
loading anything from the internet. `window/earth-day.jpg` and `earth-night.jpg` were made from the NASA
pictures that come with [three-globe](https://github.com/vasturiano/three-globe). `models/make-models.js`
makes the built-in models.
