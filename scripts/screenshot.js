// Regenerate docs/screenshot.png for the README, or the Microsoft Store screenshots.
//
//   npx electron scripts/screenshot.js
//   npx electron scripts/screenshot.js --store   Store set (1366x768) into dist/store/screenshots
//
// Loads the real renderer with no preload, so src/renderer/mock.js installs its demo
// devices (covering healthy / low / charging / offline states). Capture is done with
// webContents.capturePage(), which reads the window's own compositor output — it never
// touches the desktop, so nothing outside the app can end up in the image.
const { app, BrowserWindow, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');

const STORE = process.argv.includes('--store');
const ROOT = path.join(__dirname, '..');
const WIDTH = STORE ? 1366 : 1000;
const HEIGHT = STORE ? 768 : 880;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// The Store set: each shot is a name, a theme, and what to do in the page before the picture.
// The Store updates its copy itself, so no shot shows the "Update ready" banner (mock.js shows one).
const HIDE_BANNER = "document.getElementById('update-banner').hidden = true;";
// A few receivers waiting in Add device, so that page isn't one lonely row.
const LIVE = JSON.stringify([
  { id: 'n1', product: 'Logitech MX Master 4', manufacturer: 'Logitech', channelCount: 3, suggestedDriver: null },
  { id: 'n2', product: 'Razer Basilisk V3 Pro', manufacturer: 'Razer', channelCount: 4, suggestedDriver: null },
  { id: 'n3', product: 'SteelSeries Arctis Nova 7', manufacturer: 'SteelSeries', channelCount: 2, suggestedDriver: null },
  { id: 'n4', product: 'Xbox Wireless Controller', manufacturer: 'Microsoft', channelCount: 1, suggestedDriver: null },
]);
const SHOTS = [
  { name: '1-devices', theme: 'dark', js: '' },
  // the week view, where the mock history has a full drain and a charge
  { name: '2-history', theme: 'dark', js: "openDetail('mouse'); setTimeout(() => document.querySelector('#detail-range [data-value=week]').click(), 400);", settle: 2200 },
  { name: '3-devices-light', theme: 'light', js: '' },
  { name: '4-add-device', theme: 'dark', js: `window.batteryHub.listLiveDevices = async () => (${LIVE}); switchView('discover');`, settle: 1500 },
  // mock.js has no language setting, so the box would be blank
  { name: '5-settings', theme: 'dark', js: "switchView('settings'); setTimeout(() => { document.querySelector('[data-setting=language]').value = 'system'; }, 300);", settle: 1200 },
];

app.disableHardwareAcceleration(); // match the app's own runtime config
// One window per shot: keep running when a shot's window closes.
app.on('window-all-closed', () => {});

async function capture(theme, js, settle, out) {
  nativeTheme.themeSource = theme;
  const win = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    show: true, // hidden windows don't run the cards' entry animation, so they would never appear
    skipTaskbar: true,
    frame: false,
    backgroundColor: theme === 'light' ? '#f3f3f3' : '#1f2226',
    webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  win.setOpacity(0);
  await win.loadFile(path.join(ROOT, 'src', 'renderer', 'index.html'));
  // let entry animations settle and the gauges finish their sweep
  await wait(2500);
  if (STORE) await win.webContents.executeJavaScript(HIDE_BANNER + js);
  await wait(settle || 300);
  const image = await win.webContents.capturePage();
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, image.toPNG());
  console.log(`wrote ${out} (${fs.statSync(out).size} bytes)`);
  win.destroy();
}

app.whenReady().then(async () => {
  if (!STORE) {
    await capture('system', '', 300, path.join(ROOT, 'docs', 'screenshot.png'));
  } else {
    const dir = path.join(ROOT, 'dist', 'store', 'screenshots');
    fs.rmSync(dir, { recursive: true, force: true });
    for (const s of SHOTS) await capture(s.theme, s.js, s.settle, path.join(dir, `${s.name}.png`));
  }
  app.quit();
});
