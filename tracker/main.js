// Satellite Tracker, a Windows desktop app. This file starts it and ties the parts together:
//
//   settings.js   the settings file        orbits.js   overhead, comm pass, next pass
//   celestrak.js  orbit downloads          server.js   status for other devices
//   window/       what you see
//
// Everything is worked out here, once a second, whether or not the window is open. Closing the
// window leaves the app running as an icon by the clock; Quit is in that icon's menu.
//
// Settings and orbit data are in %APPDATA%\Satellite Tracker, not in the repo.

import { app, BrowserWindow, ipcMain, Menu, nativeImage, shell, Tray } from 'electron';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { OrbitStore } from './celestrak.js';
import { Tracker } from './orbits.js';
import { StatusServer } from './server.js';
import { Settings } from './settings.js';

const TEST_LENGTH = 30 * 1000;
const file = (name) => path.join(import.meta.dirname, name);

let settings, orbits, tracker, server, window, tray;
let status = null;                  // what other devices get
let test = { kind: null, until: 0 }; // kind: 'overhead' or 'comm_pass'
let quitting = false;
let saidStillRunning = false;

function tick() {
  settings.reload();
  const s = settings.current;
  server.use(s.port);

  const numbers = s.satellites.map((sat) => sat.catalog_number);
  orbits.updateDue(numbers, s.daily_update);

  const now = Date.now();
  if (now >= test.until) test = { kind: null, until: 0 };

  const downloads = numbers.map((n) => orbits.entry(n).fetched_at).filter(Boolean);
  const lastDownload = downloads.length ? Math.max(...downloads) : null;
  const problems = [
    settings.problem,
    orbits.state.stopped && `Orbit updates stopped: CelesTrak gave an unexpected answer (${orbits.state.stopped.why}). Using the saved orbits until you press Update now.`,
    orbits.state.offline_at && 'CelesTrak can\'t be reached. Using the saved orbits, and trying again within 2 hours.',
    orbits.saveProblem,
    server.problem,
  ].filter(Boolean);

  status = {
    ...tracker.status(s, (n) => orbits.orbit(n), now, test.kind),
    orbits_downloaded_at: lastDownload && new Date(lastDownload).toISOString(),
    problems,
  };
  if (window?.isVisible()) {
    window.webContents.send('status', {
      ...status,
      place: s.my_location.name,
      updating: orbits.updating,
      update_unlocks_at: orbits.unlocksAt(),
      not_found: numbers.filter((n) => orbits.entry(n).result === 'not_found'),
      test_kind: test.kind,
      addresses: server.problem ? [] : server.addresses(),
    });
  }
  const what = [status.overhead && 'overhead', status.in_comm_pass && 'in a comm pass'].filter(Boolean).join(' and ');
  tray?.setToolTip(`Satellite Tracker: ${what ? `satellite ${what}` : 'nothing overhead'}`);
}

function showWindow() {
  if (window) {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    return;
  }
  window = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 640,
    minHeight: 480,
    backgroundColor: '#0b1120',
    icon: file('icon.png'),
    webPreferences: { preload: file('window/preload.cjs'), spellcheck: false },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.on('did-finish-load', tick);
  window.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    window.hide();
    if (process.platform === 'win32' && !saidStillRunning) {
      saidStillRunning = true;
      tray.displayBalloon({ iconType: 'info', title: 'Satellite Tracker is still running', content: 'Click its icon by the clock to open it again, or right-click it to quit.' });
    }
  });
  window.loadFile(file('window/index.html'));
}

function openSettings() {
  if (process.platform === 'win32') spawn('notepad.exe', [settings.file], { detached: true, stdio: 'ignore' }).unref();
  else shell.openPath(settings.file);
}

if (!app.requestSingleInstanceLock()) {
  app.quit(); // already running: that copy shows its window instead
} else {
  app.on('second-instance', showWindow);
  app.on('before-quit', () => { quitting = true; });
  app.on('window-all-closed', () => {}); // keep running
  app.whenReady().then(() => {
    const folder = app.getPath('userData');
    settings = new Settings(folder);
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
    ipcMain.on('open-settings', openSettings);

    Menu.setApplicationMenu(null);
    tray = new Tray(nativeImage.createFromPath(file('icon.png')).resize({ width: 32, height: 32 }));
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open', click: showWindow },
      { label: 'Edit settings file', click: openSettings },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() },
    ]));
    tray.on('click', showWindow);

    tick();
    showWindow();
    setInterval(tick, 1000);
  });
}
