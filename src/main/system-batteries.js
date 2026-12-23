// Batteries read through Windows rather than HID: paired Bluetooth devices and Xbox controllers.
// One watcher stays running while any such device is tracked. It is a small program built from
// batteries/SystemBatteries.cs (about 17 MB running); without it, the same work runs as a PowerShell
// script, which holds about 125 MB.
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const PROGRAM = path.join(__dirname, 'system-batteries.exe');
// Bluetooth LE devices whose level Windows doesn't show, read from their Battery Service
// (batteries/BleBatteries.cs). Slower and it wakes the radio, so it runs less often.
const BLE_PROGRAM = path.join(__dirname, 'ble-batteries.exe');
const BLE_EVERY_MS = 5 * 60 * 1000;
const BLE_TIMEOUT_MS = 60000;
const BLE_SCAN_WAIT_MS = 8000;
// A device not read for two rounds (switched off, flat, unpaired) is shown as not connected, with its
// last level, as the Bluetooth entries Windows keeps are.
const BLE_STALE_MS = 2 * BLE_EVERY_MS + BLE_TIMEOUT_MS;
const bleNow = (d) => (d && Date.now() - d.seenAt > BLE_STALE_MS ? { ...d, connected: false } : d);
const SCRIPT = path.join(__dirname, 'system-batteries.ps1');
const ARGS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT];

// The command for one scan, or for a watcher scanning every few seconds while the app runs.
function command(every) {
  if (fs.existsSync(PROGRAM)) return [PROGRAM, every ? ['--every', String(every), '--parent', String(process.pid)] : []];
  return ['powershell.exe', every ? [...ARGS, '-Every', String(every), '-ParentId', String(process.pid)] : ARGS];
}
const SCAN_TIMEOUT_MS = 20000;
const WATCH_EVERY_S = 10; // cheap once running: it asks the device manager directly
// A scan older than this says nothing about now: its levels aren't passed on, and the watcher that
// should have made a newer one is replaced. Well above a slow scan, and above the PowerShell one's.
const SCAN_STALE_MS = 90 * 1000;

let watcher = null;
let latest = new Map(); // id -> { id, name, kind, capacity, connected }
let ble = new Map();    // the same, from the Bluetooth LE reader
let bleTimer = null;
let bleOnly = null;     // the MACs the saved cards read directly; the timer reads only those
let bleRun = null;      // the reader that's running, so a scan and the timer never start two

// only: a list of MACs to read, or null for every paired LE device without a Windows level (Add device).
function readBle(only = null) {
  if (bleRun) return bleRun;
  bleRun = new Promise((resolve) => {
    if (process.platform !== 'win32' || !fs.existsSync(BLE_PROGRAM)) { resolve([]); return; }
    const args = only ? ['--only', only.join(',')] : [];
    execFile(BLE_PROGRAM, args, { windowsHide: true, timeout: BLE_TIMEOUT_MS, encoding: 'utf8' }, (err, stdout) => {
      // Each line is the list so far, so a run stopped at the timeout still gives what it read (issue #329).
      const list = lastList(stdout);
      // A device that didn't answer this time (asleep) keeps its last level until it does.
      if (list) for (const d of list) ble.set(d.id, { ...d, seenAt: Date.now() });
      resolve(list || []);
    });
  }).finally(() => { bleRun = null; });
  return bleRun;
}
let seenAt = 0;
let watchingSince = 0; // when the running watcher was started

function lastList(stdout) {
  const lines = String(stdout || '').trim().split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const list = lines[i].trim() ? parseScan(lines[i]) : null;
    if (list) return list;
  }
  return null;
}

function parseScan(line) {
  try {
    const list = JSON.parse(line);
    return (Array.isArray(list) ? list : [list]).filter((d) => d && d.id && d.capacity >= 0 && d.capacity <= 100);
  } catch (_) {
    return null;
  }
}

function remember(list) {
  latest = new Map(list.map((d) => [d.id, d]));
  seenAt = Date.now();
}

function runScript() {
  return new Promise((resolve) => {
    const [file, args] = command(0);
    execFile(file, args, { windowsHide: true, timeout: SCAN_TIMEOUT_MS, encoding: 'utf8' }, (err, stdout, stderr) => {
      const list = err ? null : parseScan(stdout.trim().split(/\r?\n/).pop());
      resolve({ list, error: list ? null : String(stderr || (err && err.message) || 'no output').slice(0, 200) });
    });
  });
}

// One fresh look, for the Add device list.
async function scan() {
  if (process.platform !== 'win32') return [];
  // The Bluetooth LE read can take a while per sleeping device, so the list doesn't wait for it long:
  // what it hasn't read yet shows up on the next look.
  const wait = new Promise((resolve) => setTimeout(resolve, BLE_SCAN_WAIT_MS));
  const [{ list }] = await Promise.all([runScript(), Promise.race([readBle(), wait])]);
  if (list) remember(list);
  return (list || []).concat(Array.from(ble.values()));
}

// For the support check: can PowerShell run the script at all?
async function selfTest() {
  if (process.platform !== 'win32') return { ok: true, count: 0 };
  const { list, error } = await runScript();
  return list ? { ok: true, count: list.length } : { ok: false, error };
}

// opts.ble: the MACs of the Bluetooth LE devices saved cards read directly (or true for all), so the
// slower LE reader runs too, for those only.
function startWatching(opts = {}) {
  if (process.platform !== 'win32') return;
  const wanted = Array.isArray(opts.ble) ? opts.ble : null;
  if (opts.ble && (!Array.isArray(opts.ble) || opts.ble.length)) {
    const changed = String(bleOnly) !== String(wanted);
    bleOnly = wanted;
    if (!bleTimer || changed) {
      if (bleTimer) clearInterval(bleTimer);
      readBle(bleOnly);
      bleTimer = setInterval(() => readBle(bleOnly), BLE_EVERY_MS);
    }
  } else if (bleTimer) {
    clearInterval(bleTimer);
    bleTimer = null;
  }
  if (watcher && Date.now() - Math.max(seenAt, watchingSince) > SCAN_STALE_MS) {
    console.error('the Windows battery watcher stopped answering, starting it again');
    watcher.kill();
    watcher = null;
  }
  if (watcher) return;
  const [file, args] = command(WATCH_EVERY_S);
  const mine = spawn(file, args, { windowsHide: true });
  watcher = mine;
  watchingSince = Date.now();
  let buffer = '';
  watcher.stdout.setEncoding('utf8');
  watcher.stdout.on('data', (chunk) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop();
    for (const line of lines) {
      const list = parseScan(line);
      if (list) remember(list);
    }
  });
  // A replaced watcher can end after the new one started: only the current one is cleared.
  watcher.on('error', () => { if (watcher === mine) watcher = null; });
  watcher.on('exit', () => { if (watcher === mine) watcher = null; });
}

function stopWatching() {
  if (watcher) watcher.kill();
  watcher = null;
  if (bleTimer) clearInterval(bleTimer);
  bleTimer = null;
}

// Windows' own list, only while it is recent. The Bluetooth LE readings have their own age limit (bleNow).
const recent = () => seenAt > 0 && Date.now() - seenAt <= SCAN_STALE_MS;
const get = (id) => (recent() ? latest.get(id) : null) || bleNow(ble.get(id)) || null;
const list = () => (recent() ? Array.from(latest.values()) : []).concat(Array.from(ble.values(), bleNow));
const hasScanned = recent;
const isSystemId = (id) => /^(bt|ble|xinput|audio):/.test(id);

module.exports = {
  lastList, scan, selfTest, startWatching, stopWatching, get, list, hasScanned, isSystemId, parseScan, _ble: ble, BLE_STALE_MS, SCAN_STALE_MS, _remember: remember };
