# Satellite Tracker

A Windows app that shows which of your satellites are overhead or in a comm pass, when the next one
is, and shares that with other devices on your home network. The 3D globe, settings page and installer
come in later versions.

## Run it

In PowerShell. This has not been run on Windows yet, so correct it here if something differs.

1. Install Node.js once, then open a new PowerShell window:

   ```
   winget install --id OpenJS.NodeJS.LTS --exact
   ```

2. In the repo folder. The first start downloads Electron, so it takes longer:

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
| `groups` | Satellites that share settings. Can have `overhead_deg`, `comm_deg` and `stations` |
| `satellites` | `name` (anything you like) and `catalog_number`. Can have a `group`, `overhead_deg`, `comm_deg` and `stations` |

A satellite uses its own value if it has one, then its group's, then the default. Without a `stations`
list it can use every ground station. Look up catalog numbers on
[CelesTrak](https://celestrak.org/satcat/search.php).

The file is `%APPDATA%\Satellite Tracker\settings.json`, with the downloaded orbits beside it. Neither
goes to GitHub. To start over, quit the app and delete `settings.json` and `settings.last-good.json`.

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
