// Satellite Tracker, a Windows desktop app. This file starts it and ties the parts together:
//
//   settings.js   the settings file        orbits.js   overhead, comm pass, next pass
//   celestrak.js  orbit downloads          server.js   status for other devices
//   rules.js      which settings apply     led.js      the display board's LEDs
//   window/       what you see: globe, panel, settings page
//
// The window works out positions itself, with the same orbits.js, so that it can move smoothly and
// look ahead. What other devices get always comes from here.
//
// Everything is worked out here, once a second, whether or not the window is open. Closing the
// window leaves the app running as an icon by the clock; Quit is in that icon's menu.
//
// When it starts with Windows, it gets the option --autostart. That only works for the installed app,
// not with npm start.
//
// Settings and orbit data are in %APPDATA%\Satellite Tracker, not in the repo.

import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, powerSaveBlocker, protocol, screen, shell, Tray } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { OrbitStore } from './celestrak.js';
import { COMM, Led, OVERHEAD } from './led.js';
import { averageAltitude, isGeostationary, Tracker } from './orbits.js';
import { lookFor, MODELS } from './rules.js';
import { StatusServer } from './server.js';
import { Settings } from './settings.js';

const TEST_LENGTH = 30 * 1000;
const AUTOSTART = '--autostart';
const overheadLed = new Led(OVERHEAD), commLed = new Led(COMM);
const file = (name) => path.join(import.meta.dirname, name);
const TYPES = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.glb': 'model/gltf-binary', '.xml': 'text/xml',
};

let settings, orbits, tracker, server, window, settingsWindow, tray, ownModels;
let status = null;                  // what other devices get
let test = { kind: null, until: 0 }; // kind: 'overhead' or 'comm_pass'
let timer;
let quitting = false;
let saidStillRunning = false;
let startsWithWindows = null;       // what Windows was last told
let wallMode = null;
let awake = null;                   // keeps the screen on
let shownConfig = null;             // the settings and orbits the window has
let ionResult = null;               // what came of the Cesium account, for the settings page

// The window's files come from app://tracker/, because a page opened straight from a file can't load
// everything CesiumJS needs. /my-models/ is the user's own models folder.
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

async function serveFile(request) {
  const name = decodeURIComponent(new URL(request.url).pathname);
  const own = name.startsWith('/my-models/');
  const folder = own ? ownModels : import.meta.dirname;
  const full = path.join(folder, own ? name.slice('/my-models/'.length) : name);
  if (!full.startsWith(folder + path.sep)) return new Response(null, { status: 403 });
  try {
    return new Response(await fs.promises.readFile(full), { headers: { 'Content-Type': TYPES[path.extname(full).toLowerCase()] ?? 'application/octet-stream' } });
  } catch {
    return new Response(null, { status: 404 });
  }
}

/** Says what is wrong with a model file, or null if it can be used. */
function checkModel(full) {
  const name = path.basename(full);
  try {
    const f = fs.openSync(full);
    const start = Buffer.alloc(12); // "glTF", version, file length
    fs.readSync(f, start);
    const { size } = fs.fstatSync(f);
    fs.closeSync(f);
    if (start.toString('latin1', 0, 4) !== 'glTF' || start.readUInt32LE(4) !== 2) return `Model ${name} isn't a GLB (glTF 2) file.`;
    return start.readUInt32LE(8) === size ? null : `Model ${name} is incomplete. Try copying it again.`;
  } catch {
    return `Model ${name} isn't in the models folder (${path.dirname(full)}).`;
  }
}

/** Returns the user's own models that can't be used, as file name -> what is wrong. */
function checkModels(s) {
  const names = new Set(s.satellites.map((sat) => lookFor(sat, s).model).filter((m) => m && !MODELS.includes(m)));
  return Object.fromEntries([...names].map((name) => [name, checkModel(path.join(ownModels, name))]).filter(([, wrong]) => wrong));
}

const listModels = () => fs.readdirSync(ownModels).filter((name) => /\.glb$/i.test(name));

/** Lets the user choose GLB files, and copies them to the models folder. */
async function addModels() {
  const { filePaths } = await dialog.showOpenDialog(settingsWindow, {
    title: 'Add 3D models', filters: [{ name: '3D model (GLB)', extensions: ['glb'] }], properties: ['openFile', 'multiSelections'],
  });
  const problems = [];
  for (const from of filePaths) {
    const to = path.join(ownModels, path.basename(from));
    const wrong = checkModel(from);
    if (wrong) problems.push(wrong);
    else if (fs.existsSync(to)) problems.push(`There is already a model called ${path.basename(to)}. Rename the new one, or delete the old one from the models folder.`);
    else {
      try { fs.copyFileSync(from, to); } catch (error) { problems.push(`${path.basename(from)} can't be copied: ${error.message}`); }
    }
  }
  return { models: listModels(), problem: problems.join(' ') };
}

function tick() {
  settings.reload();
  const all = settings.current;
  // Hidden satellites are left out of everything. Colors are filled in first, as they go by position.
  const s = { ...all, satellites: all.satellites.map((sat) => ({ ...sat, color: lookFor(sat, all).color })).filter((sat) => !sat.hidden) };
  server.use(s.port);

  const numbers = s.satellites.map((sat) => sat.catalog_number);
  orbits.updateDue(numbers, s.daily_update);

  const now = Date.now();
  if (now >= test.until) test = { kind: null, until: 0 };

  const downloads = numbers.map((n) => orbits.entry(n).fetched_at).filter(Boolean);
  const lastDownload = downloads.length ? Math.max(...downloads) : null;
  const badModels = checkModels(s);
  const problems = [
    settings.problem,
    orbits.state.stopped && `Orbit updates stopped: CelesTrak gave an unexpected answer (${orbits.state.stopped.why}). Using the saved orbits until you press Update now in the settings.`,
    orbits.state.offline_at && 'CelesTrak can\'t be reached. Using the saved orbits, and trying again within 2 hours.',
    orbits.saveProblem,
    ...Object.values(badModels),
    server.problem,
    ...new Set([overheadLed.problem, commLed.problem]), // the same if the board doesn't answer
  ].filter(Boolean);

  // What is wrong with the settings can quote the file, which holds my location and the Cesium token. So
  // other devices only hear that something is.
  const forOthers = problems.map((p) => (p === settings.problem ? 'Something is wrong with the settings file. The app\'s window says what.' : p));
  status = {
    ...tracker.status(s, (n) => orbits.orbit(n), now, test.kind),
    orbits_downloaded_at: lastDownload && new Date(lastDownload).toISOString(),
    problems: forOthers,
  };
  overheadLed.update(s.led_signal ? s.board_address : null, status.led);
  commLed.update(s.comm_led_signal ? s.board_address : null, status.comm_led);
  const ledResults = [overheadLed.result, commLed.result].filter(Boolean);
  useWindowSettings(s);
  if (window) { // also when it's hidden, because it tries the Cesium token
    const config = { settings: s, orbits: Object.fromEntries(numbers.map((n) => [n, orbits.orbit(n)])), badModels: Object.keys(badModels) };
    if (JSON.stringify(config) !== shownConfig) {
      shownConfig = JSON.stringify(config);
      window.webContents.send('config', config);
    }
  }
  const live = {
    ...status,
    problems,
    updating: orbits.updating,
    update_unlocks_at: orbits.unlocksAt(),
    not_found: numbers.filter((n) => orbits.entry(n).result === 'not_found'),
    test_kind: test.kind,
    led_result: { ok: ledResults.every((r) => r.ok), text: [...new Set(ledResults.map((r) => r.text))].join(' ') },
    ion_result: ionResult,
    addresses: server.problem ? [] : server.addresses(),
  };
  for (const w of [window, settingsWindow]) if (w?.isVisible()) w.webContents.send('status', live);
  const what = [status.overhead && 'overhead', status.in_comm_pass && 'in a comm pass'].filter(Boolean).join(' and ');
  tray?.setToolTip(`Satellite Tracker: ${what ? `satellite ${what}` : 'nothing overhead'}`);
}

/** Does what the settings about Windows and the wall say. */
function useWindowSettings(s) {
  if (app.isPackaged && process.platform === 'win32' && startsWithWindows !== s.start_with_windows) {
    startsWithWindows = s.start_with_windows;
    // Only when it differs, or it would undo a choice made in Windows' own list of startup apps.
    if (app.getLoginItemSettings({ args: [AUTOSTART] }).openAtLogin !== startsWithWindows) {
      app.setLoginItemSettings({ openAtLogin: startsWithWindows, args: [AUTOSTART] });
    }
  }
  if (wallMode === false && s.wall_mode && window) { // just turned on
    window.show();
    window.setFullScreen(true);
    settingsWindow?.moveTop();
  }
  wallMode = s.wall_mode;
  const stayAwake = wallMode && Boolean(window?.isVisible());
  if (stayAwake && awake === null) awake = powerSaveBlocker.start('prevent-display-sleep');
  if (!stayAwake && awake !== null) {
    powerSaveBlocker.stop(awake);
    awake = null;
  }
}

/** Links open in the browser, not in the app. */
function openLink({ url }) {
  if (url.startsWith('https://')) shell.openExternal(url);
  return { action: 'deny' };
}

// Where the main window was, so that it comes back on the same monitor.
const placeFile = () => path.join(app.getPath('userData'), 'window.json');

function lastPlace() {
  try {
    const place = JSON.parse(fs.readFileSync(placeFile(), 'utf8'));
    const x = place.bounds.x + place.bounds.width / 2, y = place.bounds.y + place.bounds.height / 2;
    // That monitor may be gone.
    if (screen.getAllDisplays().some(({ bounds: b }) => x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height)) return place;
  } catch { /* first run */ }
  return { bounds: { width: 1200, height: 800 } };
}

function savePlace() {
  try {
    fs.writeFileSync(placeFile(), JSON.stringify({ bounds: window.getNormalBounds(), maximized: window.isMaximized(), full_screen: window.isFullScreen() }));
  } catch { /* it opens in the usual place next time */ }
}

function showWindow() {
  if (window) {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    return;
  }
  const place = lastPlace();
  window = new BrowserWindow({
    ...place.bounds,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#0b1120',
    icon: file('icon.png'),
    webPreferences: { preload: file('window/preload.cjs'), spellcheck: false },
  });
  window.webContents.setWindowOpenHandler(openLink);
  window.webContents.on('will-navigate', (event, url) => { if (url !== window.webContents.getURL()) event.preventDefault(); }); // only reloads
  window.webContents.on('did-finish-load', () => { shownConfig = null; tick(); });
  window.webContents.on('render-process-gone', () => { if (!quitting) setTimeout(() => window?.isDestroyed() || window?.reload(), 5000); });
  window.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') window.setFullScreen(!window.isFullScreen());
    if (input.key === 'Escape') window.setFullScreen(false);
  });
  for (const change of ['moved', 'resized', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) window.on(change, savePlace);
  window.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    window.hide();
    if (process.platform === 'win32' && !saidStillRunning) {
      saidStillRunning = true;
      tray.displayBalloon({ iconType: 'info', title: 'Satellite Tracker is still running', content: 'Click its icon by the clock to open it again, or right-click it to quit.' });
    }
  });
  if (place.maximized) window.maximize();
  const { wall_mode: wall, full_screen: fullScreen } = settings.current;
  if (place.full_screen || wall || (fullScreen && process.argv.includes(AUTOSTART))) window.setFullScreen(true);
  window.loadURL('app://tracker/window/index.html');
}

function showSettings() {
  if (settingsWindow) {
    if (settingsWindow.isMinimized()) settingsWindow.restore();
    settingsWindow.focus();
    return;
  }
  settingsWindow = new BrowserWindow({
    width: 1040,
    height: 860,
    minWidth: 860,
    minHeight: 480,
    title: 'Satellite Tracker settings',
    backgroundColor: '#0b1120',
    icon: file('icon.png'),
    webPreferences: { preload: file('window/preload.cjs'), spellcheck: false },
  });
  settingsWindow.webContents.setWindowOpenHandler(openLink);
  settingsWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  settingsWindow.webContents.on('will-prevent-unload', (event) => { // there are unsaved changes
    const choice = dialog.showMessageBoxSync(settingsWindow, {
      type: 'question', message: 'Discard your changes to the settings?', buttons: ['Keep editing', 'Discard'], cancelId: 0, noLink: true,
    });
    if (choice === 1) event.preventDefault();
    else quitting = false;
  });
  settingsWindow.on('closed', () => {
    settingsWindow = null;
    if (quitting) app.quit();
  });
  settingsWindow.loadURL('app://tracker/window/settings.html');
}

function openSettingsFile() {
  if (process.platform === 'win32') spawn('notepad.exe', [settings.file], { detached: true, stdio: 'ignore' }).unref();
  else shell.openPath(settings.file);
}

if (!app.requestSingleInstanceLock()) {
  app.quit(); // already running: that copy shows its window instead
} else {
  app.on('second-instance', showWindow);
  app.on('before-quit', (event) => {
    quitting = true;
    if (settingsWindow) { // it may have unsaved changes, so let it ask first
      event.preventDefault();
      settingsWindow.close();
    } else {
      clearInterval(timer); // or it would use the window and icon after they are gone
      window?.destroy(); // without waiting for the globe
    }
  });
  app.on('window-all-closed', () => {}); // keep running
  app.whenReady().then(() => {
    const folder = app.getPath('userData');
    settings = new Settings(folder);
    ownModels = path.join(folder, 'models');
    fs.mkdirSync(ownModels, { recursive: true });
    protocol.handle('app', serveFile);
    orbits = new OrbitStore(path.join(folder, 'orbits.json'));
    tracker = new Tracker();
    server = new StatusServer(() => status);

    ipcMain.on('update-now', () => {
      orbits.updateNow(settings.current.satellites.map((sat) => sat.catalog_number));
      tick();
    });
    ipcMain.on('test', (event, kind) => {
      if (kind !== 'overhead' && kind !== 'comm_pass') return;
      test = { kind, until: Date.now() + TEST_LENGTH };
      tick();
    });
    ipcMain.on('full-screen', () => window.setFullScreen(!window.isFullScreen()));
    ipcMain.on('open-settings', showSettings);
    ipcMain.on('ion-result', (event, result) => { ionResult = result; });
    ipcMain.on('open-settings-file', openSettingsFile);
    ipcMain.on('open-models', () => shell.openPath(ownModels));
    ipcMain.handle('load-settings', () => {
      settings.reload();
      const numbers = settings.current.satellites.map((sat) => sat.catalog_number);
      return {
        settings: settings.current,
        based_on: settings.lastText,
        problem: settings.problem,
        version: app.getVersion(),
        installed: app.isPackaged,
        models: listModels(),
        altitudes: Object.fromEntries(numbers.filter((n) => orbits.orbit(n)).map((n) => [n, averageAltitude(orbits.orbit(n))])),
        geostationary: numbers.filter((n) => orbits.orbit(n) && isGeostationary(orbits.orbit(n))),
      };
    });
    ipcMain.handle('save-settings', (event, changed, basedOn) => {
      const problem = settings.save(changed, basedOn);
      tick();
      return { problem, based_on: settings.lastText };
    });
    ipcMain.handle('search', async (event, text) => {
      const { orbits: found, problem } = await orbits.search(text);
      if (problem) return { problem };
      found.sort((a, b) => a.OBJECT_NAME.localeCompare(b.OBJECT_NAME, 'en', { numeric: true }));
      return {
        total: found.length,
        found: found.slice(0, 100).map((o) => ({
          name: o.OBJECT_NAME, catalog_number: Number(o.NORAD_CAT_ID), altitude: averageAltitude(o), geostationary: isGeostationary(o), launched: o.OBJECT_ID?.slice(0, 4) ?? '',
        })),
      };
    });
    ipcMain.handle('add-models', addModels);

    Menu.setApplicationMenu(null);
    tray = new Tray(nativeImage.createFromPath(file('icon.png')).resize({ width: 32, height: 32 }));
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open', click: showWindow },
      { label: 'Settings', click: showSettings },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() },
    ]));
    tray.on('click', showWindow);

    tick();
    showWindow();
    timer = setInterval(tick, 1000);
  });
}
