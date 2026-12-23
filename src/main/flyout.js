const { BrowserWindow, screen } = require('electron');
const path = require('path');
const store = require('./store');

// The small glass panel above the tray. Built on the first click and hidden rather than closed, so
// the next clicks open it at once; a minute after it was last open it is freed (its page holds
// about 90 MB), and the click after that builds it again. The glass belongs to the window, so Windows' own show and hide
// animation carries it while the page inside rises. Both alternatives failed when measured:
// setOpacity leaves an acrylic window blank here, and moving the window blocks for 14-26 ms a
// step, which caps the motion near 27 fps. That animation needs a thick frame, hence resizable.
const WIDTH = 300;
const ROW = 45;
const CHROME = 62;
const EXIT_MS = 90;
const EDGE = 12;
const FREE_AFTER_MS = 60 * 1000;

let win = null;
let hiddenAt = 0;
let hideTimer = null;
let items = [];
let freeTimer = null;

function create() {
  win = new BrowserWindow({
    width: WIDTH,
    height: CHROME + ROW,
    show: false,
    frame: false,
    resizable: true,
    movable: false,
    minimizable: false,
    maximizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    backgroundColor: '#00000000',
    backgroundMaterial: 'acrylic',
    webPreferences: {
      backgroundThrottling: false, // keep painting while hidden so it opens on current data
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'flyout.html'));
  // A panel whose page crashed would open blank: free it, and the next click builds a new one.
  const own = win;
  win.webContents.on('render-process-gone', () => setImmediate(() => { if (win === own) destroy(); }));
  win.on('will-resize', (e) => e.preventDefault());
  win.on('blur', () => {
    // Only a panel on screen closes on blur: a new one can gain and lose focus while its page loads,
    // and that must not cancel the open the click asked for.
    if (!win || win.isDestroyed() || !win.isVisible()) return;
    hiddenAt = Date.now();
    hide();
  });
  win.on('closed', () => { win = null; });
}

// The panel sits next to the taskbar, wherever it is (issue #567: with the taskbar at the top it opened
// at the bottom of the screen). The taskbar's edge is where the work area stops short of the display.
function taskbarEdge(bounds, workArea) {
  if (workArea.y > bounds.y) return 'top';
  if (workArea.x > bounds.x) return 'left';
  if (workArea.x + workArea.width < bounds.x + bounds.width) return 'right';
  return 'bottom';
}

function placement(trayBounds, height, display) {
  const { workArea } = display;
  const bounds = display.bounds || workArea;
  const clamp = (v, lo, hi) => Math.round(Math.max(lo, Math.min(v, hi)));
  const edge = taskbarEdge(bounds, workArea);
  const alongX = clamp(trayBounds.x + trayBounds.width / 2 - WIDTH / 2, workArea.x + EDGE, workArea.x + workArea.width - WIDTH - EDGE);
  const alongY = clamp(trayBounds.y + trayBounds.height / 2 - height / 2, workArea.y + EDGE, workArea.y + workArea.height - height - EDGE);
  if (edge === 'top') return { x: alongX, y: workArea.y + EDGE, width: WIDTH, height };
  if (edge === 'left') return { x: workArea.x + EDGE, y: alongY, width: WIDTH, height };
  if (edge === 'right') return { x: workArea.x + workArea.width - WIDTH - EDGE, y: alongY, width: WIDTH, height };
  return { x: alongX, y: workArea.y + workArea.height - height - EDGE, width: WIDTH, height };
}

function place(trayBounds) {
  const height = CHROME + ROW * Math.max(1, items.length);
  win.setBounds(placement(trayBounds, height, screen.getDisplayNearestPoint({ x: trayBounds.x, y: trayBounds.y })));
}

// devices come in the cards' order (tray.list()), most urgent first or the user's own.
function update(devices) {
  items = [...devices];
  if (win && !win.isDestroyed()) win.webContents.send('flyout-data', items);
}

function open() {
  clearTimeout(hideTimer);
  clearTimeout(freeTimer);
  win.webContents.send('flyout-open', !store.getSetting('reduceMotion'));
  win.show();
  win.focus();
}

let openAsked = 0;

function toggle(trayBounds, devices) {
  // Clicking the tray icon while open blurs the panel first; don't reopen it on that same click.
  if (Date.now() - hiddenAt < 250) return;
  if (!win || win.isDestroyed()) create();
  update(devices);
  place(trayBounds);
  // A panel still loading opens when it's ready, unless it was closed meanwhile (a tray double-click
  // opens the app right after the first click asked for the panel).
  const asked = ++openAsked;
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', () => { win.webContents.send('flyout-data', items); if (asked === openAsked) open(); });
  else open();
}

function scheduleFree() {
  clearTimeout(freeTimer);
  freeTimer = setTimeout(() => { if (win && !win.isDestroyed() && !win.isVisible()) destroy(); }, FREE_AFTER_MS);
}

function hide() {
  openAsked++;
  if (!win || win.isDestroyed() || !win.isVisible()) return;
  scheduleFree();
  if (store.getSetting('reduceMotion')) {
    win.hide();
    return;
  }
  win.webContents.send('flyout-close');
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => { if (win && !win.isDestroyed()) win.hide(); }, EXIT_MS);
}

function destroy() {
  clearTimeout(freeTimer);
  if (win && !win.isDestroyed()) win.destroy();
  win = null;
}

const current = () => items;

module.exports = { toggle, update, hide, destroy, current, placement };
