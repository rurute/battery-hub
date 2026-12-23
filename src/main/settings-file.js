// Looks at the settings file before electron-store opens it. electron-store throws on a file it can't
// parse, and then the app never starts. Here a damaged file is set aside under another name (never
// overwritten or deleted) and the last good copy takes its place; without a copy the app starts with
// the defaults. A file that is there but can't be read (another program holds it) is not a damaged
// one: it is tried again for a moment, and after that nothing is touched.
// Pure Node, so it is tested on files in a temp folder.
const fs = require('fs');

const READ_TRIES = 10;
const READ_WAIT_MS = 150;
const backupOf = (file) => file.replace(/\.json$/, '') + '.backup.json';
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Settings Battery Hub can use: an object, and its devices and settings (when there) objects too.
function parseSettings(text) {
  let data;
  try { data = JSON.parse(text); } catch (_) { return null; }
  if (!isObject(data)) return null;
  if ('settings' in data && !isObject(data.settings)) return null;
  if ('devices' in data && !(isObject(data.devices) && Object.values(data.devices).every(isObject))) return null;
  return data;
}

// The file's text, or null when there is no such file. Throws when it can't be read.
function readText(file, wait = pause) {
  for (let left = READ_TRIES; ; left--) {
    try { return fs.readFileSync(file, 'utf8'); } catch (e) {
      if (e.code === 'ENOENT') return null;
      if (left <= 1) throw e;
      wait(READ_WAIT_MS);
    }
  }
}

// Written beside the target and renamed over it, so the target is never half written.
function writeWhole(file, text) {
  const temp = `${file}.tmp-${process.pid}`;
  const fd = fs.openSync(temp, 'w');
  try { fs.writeFileSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  try { fs.renameSync(temp, file); } catch (e) { try { fs.unlinkSync(temp); } catch (_) {} throw e; }
}

// Keeps a copy of the settings file, only while the file itself is good.
function backup(file) {
  const text = readText(file, () => {});
  if (text === null || !parseSettings(text)) return false;
  writeWhole(backupOf(file), text);
  return true;
}

// Call before opening the store. Returns { status }: 'new' (no file yet), 'ok', 'restored' (the last good
// copy is in place, from { copyFrom }) or 'reset' (no usable copy: the defaults), the last two with
// { kept }, the damaged file's new path. Throws when the file is there but can't be read or set aside.
function prepare(file, { now = new Date(), wait = pause } = {}) {
  const text = readText(file, wait);
  if (text === null) return { status: 'new' };
  if (parseSettings(text)) {
    try { writeWhole(backupOf(file), text); } catch (_) { /* no room or no rights: the file itself is fine */ }
    return { status: 'ok' };
  }
  const base = `${file.replace(/\.json$/, '')}.damaged-${now.toISOString().slice(0, 19).replace(/[:T]/g, '-')}`;
  let kept = `${base}.json`;
  for (let n = 2; fs.existsSync(kept); n++) kept = `${base}-${n}.json`;
  fs.renameSync(file, kept);
  let copy = null;
  try { copy = readText(backupOf(file), wait); } catch (_) {}
  if (copy === null || !parseSettings(copy)) return { status: 'reset', kept };
  const copyFrom = fs.statSync(backupOf(file)).mtime;
  writeWhole(file, copy);
  return { status: 'restored', kept, copyFrom };
}

module.exports = { prepare, backup, backupOf, parseSettings };
