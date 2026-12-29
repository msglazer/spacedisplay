# Satellite Tracker

A Windows app that shows your satellites on a 3D globe, which of them are overhead or in a comm pass,
and when the next one is. It shares that with other devices on your home network.

## Install it

1. On GitHub, open **Actions**, then **Tracker installer**, then the newest run with a green check. The
   installer is at the bottom, under **Artifacts**. GitHub keeps it for 7 days. After that, **Run
   workflow** makes a new one, which takes a few minutes.
2. Quit the app if it's running from the code (right-click its icon by the clock), then run the
   installer. Windows warns that the publisher is unknown, because the app isn't signed: choose **More
   info**, then **Run anyway**.
3. If Windows Firewall asks, allow it on **private networks**. Other devices need that to read the
   status.

The app now starts when you sign in to Windows, full screen, on the monitor it was on last. Both can
be turned off in the settings. After a restart, Windows waits for you to sign in first.

To get a newer version, do the same again. The installer removes the old version first, and puts the new one
in the same place. Your settings and orbits stay, also if you uninstall the app.

## Run it from the code

For trying changes. It uses the same settings as the installed app, so quit that one first. In
PowerShell, and after getting a new version do step 2 again.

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

Closing the window leaves the app running as an icon by the clock (it may be behind the `^` arrow).
Right-click the icon to quit.

## The globe

My location is in the middle, with the side of the Earth that is in daylight lit up. Drag to turn it and
scroll to zoom. **Center** goes back.

- **Orbits** are drawn as one trip around the Earth. Click a satellite, on the globe or in the list, to
  highlight it and see its details. Click it again in the list to let go.
- **Circles** show where a satellite has to be above for a pass. The amber one around my location is for
  overhead. The teal ones around the ground stations are for a comm pass: the higher the satellite, the
  wider the circle. Faint ones are for the selected satellite, or the one with the widest circle if none
  is selected. During a pass the circle is bright, with a line to the satellite. The dot below the
  satellite is what has to be inside: the satellite itself is so high that it can look as if it's outside.
- **High satellites**, such as geostationary ones, are higher than the view. They are drawn on the spot
  right below them, without their orbit. Zoom out to see where they really are.
- **Looking ahead**: click the bar at the bottom, or the "Next" line of a pass. Amber and teal marks on
  the bar are the next passes. 30× and 120× speed up time. **Now** goes back, and so does leaving it
  alone for 10 minutes. This only changes the window: other devices always get the present status.

## Sharper pictures of the Earth

The built-in pictures are 10 km per pixel. That is enough for the whole Earth on a 1440p screen, but blurry
when you zoom in or on a 4K screen. With a free [Cesium ion](https://cesium.com/platform/cesium-ion/)
account the app gets sharper ones from Cesium as needed: Sentinel-2 for the day side and NASA's Earth at
Night for the night side. You can then also zoom in further.

1. [Make an account](https://ion.cesium.com/signup). The free plan is for personal projects.
2. In its [Asset Depot](https://ion.cesium.com/assetdepot), add **Sentinel-2** and **Earth at Night** to your
   assets.
3. Copy a token from [Access Tokens](https://ion.cesium.com/tokens). The default one works. For your own, only
   `assets:read` is needed.
4. Paste it in the settings, under **Earth picture**, and press **Save**. The line below it says whether it
   worked.

The token is stored as plain text in the settings file on this PC, and in its copy `settings.last-good.json`.
It is only sent to Cesium. Take it out before you share either file. If it gets out, regenerate it on the
Access Tokens page.

Without a token, without internet, or if Cesium refuses, the built-in pictures show. The app then tries again
every 5 minutes, or after an hour if only part of a picture failed. While Cesium's pictures are used, its
[terms](https://cesium.com/legal/terms-of-service/) want its logo on the globe. Their credits are in the settings,
under **File and credits**.

The free plan had 15 GB of data a month in December 2026. The normal view takes about 180 pieces of picture on
a 1440p screen and 360 on a 4K one, so probably under 20 MB each time the app starts. Wall mode keeps them in memory
rather than asking again. Zooming in takes more. Cesium's website shows how much was used.

## On the wall

**Wall mode** is in the settings, under **Wall and startup**. It fills the screen and keeps it from
turning off. Ten seconds after the mouse stops, the controls go away and the view starts to circle slowly
around my location, so that nothing burns in. Move the mouse to get the controls back. During the dimming
hours the picture is darker until you move the mouse.

F11 or the **Full screen** button turns full screen on and off, and Esc turns it off.

## The LEDs on the board

The app can light two LEDs on the SpaceDisplay: one while a satellite is overhead, one while a satellite is in
a comm pass. Turn them on in the settings, under **Display board**, and check the board's address. The line
below says what the board answered. **Test overhead** and **Test comm pass** light theirs for 30 seconds.

If a satellite shouldn't light them, such as a geostationary one that is always overhead, set **Lights the
LEDs** to No for that satellite or its group. The LEDs go off within 30 seconds when the app stops. If the
board doesn't answer, the app warns, keeps trying and carries on with the rest.

Both need Teensy software 0.6.0. The overhead LED needs ESP32 software 0.6.0, the comm pass LED 0.7.0. Their
pins are in `hardware/pin-map.md`.

## Settings

The **Settings** button opens them in their own window, so you can watch the globe change. Nothing
changes until you press **Save**, and a bad value is pointed out instead of saved.

- **Passes**: a satellite is overhead when the spot right below it is within the overhead distance of my
  location, however high it is. It is in a comm pass when it is above the comm pass angle, seen from one
  of its ground stations.
- **Geostationary satellites** never rise or set, so they have no comm passes and the list shows which
  stations can always see them. Set **Comm passes** to Yes for a satellite or group to count them anyway,
  or to No to leave out others. Satellites at the same height with a tilted orbit do rise and set, so they
  have comm passes like any other. They are overhead only if the overhead distance reaches them.
- **Satellites**: search [CelesTrak](https://celestrak.org) by part of a name or by catalog number, then
  press Add. Click a satellite to change it. Untick it to leave it out of everything without removing it.
- **Groups**: satellites that share a look, passes or ground stations.
- **Look**: a symbol, a built-in 3D model or your own GLB (glTF 2) file. Add a file once and use it for any
  number of satellites. Models are drawn much larger than life, facing +Z with +Y away from the Earth.
- **Orbit data, tests and sharing**: when orbits were downloaded, **Update now**, the test buttons and the
  address other devices use. The buttons work right away, without Save.

A satellite uses its own value if it has one, then its group's, then the default. **Reset** goes back to
the group's or default value.

The settings are in `%APPDATA%\Satellite Tracker\settings.json`, with the downloaded orbits and your
models beside it. None of it goes to GitHub. You can edit the file by hand while the app runs: if
something in it is wrong, the app says what and keeps using the previous settings. To start over, quit
the app and delete `settings.json` and `settings.last-good.json`.

## Orbit data

From [CelesTrak](https://celestrak.org), once a day. **Update now** is locked for 2 hours after any
download, because that is their rule. After an unexpected answer the app stops asking until you press it.
If CelesTrak no longer has a satellite, its last orbit stays in use, with a warning once it is
a week old. A new satellite is downloaded as soon as you save it, unless your search just found it: search results are
kept for 2 hours and used instead.

## Status for other devices

`GET http://<PC address>:8787/api/status`. The settings page shows the full address. Times are UTC.

| Field | Meaning |
|---|---|
| `overhead`, `in_comm_pass` | `true` if any satellite is, or during a test |
| `led` | `true` while the overhead LED should be lit: a satellite that may light it is overhead, or an overhead test runs |
| `comm_led` | The same for the comm pass LED |
| `test` | `true` while a test button's 30 seconds run |
| `next_overhead`, `next_comm_pass` | `satellite`, `starts_at`, `ends_at`, and `station` for a comm pass. `null` if nothing is coming within 24 hours |
| `satellites` | One entry each: `overhead`, `in_comm_pass`, `geostationary`, `stations` that can see it now, `elevation_deg` from my location, position, and `orbit_time` (how fresh its data is) |
| `problems` | Anything the app is warning about. For a mistake in the settings file, only the app's window says what it is |

A test changes only the first five fields, not the satellite entries.

## Code

`main.js` ties it together; its header lists the other files. `npm.cmd test` runs a few quick checks.
GitHub builds the installer after every change here, and tries it on a Windows machine:
`.github/workflows/installer.yml`. For a new version, change `version` in `package.json`.
Look angles were compared with [Skyfield](https://rhodesmill.org/skyfield/) for five orbits and four places
over 24 hours (2026-12-24): the largest difference was 0.003°.

The globe is [CesiumJS](https://cesium.com/platform/cesiumjs/). It loads nothing from the internet, except
pictures of the Earth if there is a Cesium token in the settings (`window/ion.js`). `window/earth-day.jpg` and `earth-night.jpg` were made from the NASA
pictures that come with [three-globe](https://github.com/vasturiano/three-globe). `models/make-models.js`
makes the built-in models.
