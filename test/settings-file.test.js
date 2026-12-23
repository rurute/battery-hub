'use strict';
// settings-file.js on files in a temp folder: a damaged settings file is kept, never overwritten.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { prepare, backup, backupOf } = require('../src/main/settings-file');

const GOOD = JSON.stringify({ devices: { a: { id: 'a', customName: 'Mouse' } }, settings: { language: 'he' }, uiV2: true });
function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-settings-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'battery-hub.json');
}
const read = (f) => fs.readFileSync(f, 'utf8');

test('no settings file yet: nothing is made', (t) => {
  const file = folder(t);
  assert.deepEqual(prepare(file), { status: 'new' });
  assert.deepEqual(fs.readdirSync(path.dirname(file)), []);
});

test('a good file stays as it is and gets a copy', (t) => {
  const file = folder(t);
  fs.writeFileSync(file, GOOD);
  assert.deepEqual(prepare(file), { status: 'ok' });
  assert.equal(read(file), GOOD);
  assert.equal(read(backupOf(file)), GOOD);
});

test('a damaged file is kept and the last good copy takes its place', (t) => {
  for (const bad of ['', '{"devices":{"a"', '\0\0\0\0', 'null', '[]', '{"settings":null}', '{"devices":{"a":5}}']) {
    const file = folder(t);
    fs.writeFileSync(file, GOOD);
    prepare(file);
    fs.writeFileSync(file, bad);
    const r = prepare(file);
    assert.equal(r.status, 'restored', JSON.stringify(bad));
    assert.equal(read(r.kept), bad, 'the damaged file is still there');
    assert.equal(read(file), GOOD);
    assert.equal(read(backupOf(file)), GOOD, 'the damaged one never became the copy');
  }
});

test('with no usable copy the app starts fresh, and the damaged files are kept side by side', (t) => {
  const file = folder(t);
  const now = new Date('2026-12-21T10:00:00Z');
  fs.writeFileSync(file, 'one');
  const first = prepare(file, { now });
  assert.equal(first.status, 'reset');
  assert.equal(fs.existsSync(file), false);
  fs.writeFileSync(file, 'two');
  fs.writeFileSync(backupOf(file), '{');
  const second = prepare(file, { now });
  assert.equal(second.status, 'reset');
  assert.notEqual(second.kept, first.kept);
  assert.equal(read(first.kept), 'one');
  assert.equal(read(second.kept), 'two');
});

test('a file that is there but cannot be read is left alone', (t) => {
  const file = folder(t);
  fs.mkdirSync(file); // reading a folder fails with something other than "not there"
  let waits = 0;
  assert.throws(() => prepare(file, { wait: () => { waits += 1; } }));
  assert.ok(waits > 3, 'tried again first');
  assert.ok(fs.statSync(file).isDirectory());
});

test('the copy made while the app runs is refused for a damaged file', (t) => {
  const file = folder(t);
  fs.writeFileSync(file, GOOD);
  assert.equal(backup(file), true);
  fs.writeFileSync(file, '{');
  assert.equal(backup(file), false);
  assert.equal(read(backupOf(file)), GOOD);
});

test('electron-store itself opens what prepare leaves behind', (t) => {
  const Conf = require('conf');
  const file = folder(t);
  fs.writeFileSync(file, '{"devices":');
  const open = () => new Conf({ cwd: path.dirname(file), configName: 'battery-hub', defaults: { devices: {}, settings: {} } });
  assert.throws(open, SyntaxError, 'the bug');
  prepare(file);
  assert.deepEqual(open().get('devices'), {});
});
