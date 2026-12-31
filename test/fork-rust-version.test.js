// fork: scripts/fork-rust-version.js, the fork's version, updater address and key for a Rust build.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { versionFromTag, devVersion, appVersion, setCargoVersion, setLockVersion, forkConfig, FORK_PUBKEY } = require('../scripts/fork-rust-version');

const TOML = '[package]\nname = "battery-hub"\nversion = "3.0.0"\nedition.workspace = true\n\n[dependencies]\ntauri = { version = "2" }\n';
const LOCK = '[[package]]\nname = "battery-hub"\nversion = "3.0.0"\ndependencies = [\n "hub-core",\n]\n\n[[package]]\nname = "hub-core"\nversion = "0.1.0"\n';
const KEY = Buffer.from('untrusted comment: minisign public key: 1B0CEA9009C0B6B6\nRWS2tsAJkOoMG+mO5CUril0z/RpgRNTN2lEvgxViE4Lq4p505EZCEbRd\n').toString('base64');

test('turns a fork tag into its version', () => assert.equal(versionFromTag('v3.0.0-fork.1', '3.0.0'), '3.0.0-fork.1'));
test('rejects other tags and other base versions', () => {
  for (const tag of ['v3.0.0', 'v3.0.0-fork.0', 'v3.0.0-fork.01', 'v3.0.0-beta.1', '3.0.0-fork.1', 'v3.0.1-fork.1']) assert.throws(() => versionFromTag(tag, '3.0.0'), Error, tag);
});
test('a manual build gets fork.0.<run>', () => {
  assert.equal(devVersion('3.0.0', '12'), '3.0.0-fork.0.12');
  for (const run of ['', '0', 'x']) assert.throws(() => devVersion('3.0.0', run));
});
test('reads the version of the app', () => assert.equal(appVersion(TOML), '3.0.0'));
test('sets the version of the app only', () => {
  assert.equal(setCargoVersion(TOML, '3.0.0-fork.1'), TOML.replace('"3.0.0"', '"3.0.0-fork.1"'));
  assert.equal(setLockVersion(LOCK, '3.0.0-fork.1'), LOCK.replace('"3.0.0"', '"3.0.0-fork.1"'));
});
test('fails when there is no version to set', () => {
  assert.throws(() => setCargoVersion('[package]\n', '3.0.0-fork.1'));
  assert.throws(() => setLockVersion(LOCK.replace('"battery-hub"', '"other"'), '3.0.0-fork.1'));
});
test('points the updater at the fork and bundles the taskbar files', () => {
  const config = { identifier: 'x', bundle: { icon: ['i'] }, plugins: { updater: { pubkey: 'upstream' } } };
  const out = forkConfig(config, KEY);
  assert.deepEqual(out.plugins.updater, { pubkey: KEY, endpoints: ['https://github.com/rurute/battery-hub/releases/latest/download/latest.json'] });
  assert.deepEqual(out.bundle.resources, { '../../src/main/taskbar-battery.exe': 'src/main/taskbar-battery.exe', '../../assets/taskbar/': 'assets/taskbar/' });
  assert.deepEqual(out.bundle.icon, ['i']);
  assert.equal(config.plugins.updater.pubkey, 'upstream');
});
test('fails without a public key', () => { for (const k of ['', 'abc']) assert.throws(() => forkConfig({}, k)); });
test('the committed public key is a real one, and not upstream\'s', () => {
  forkConfig({}, FORK_PUBKEY);
  for (const f of ['tauri.conf.json', 'tauri.final.conf.json']) assert.notEqual(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'rust', 'app', f), 'utf8')).plugins.updater.pubkey, FORK_PUBKEY);
});
test('works on the repository\'s own files', () => {
  const read = (...p) => fs.readFileSync(path.join(__dirname, '..', 'rust', ...p), 'utf8');
  // the base version, read here without the code under test
  const base = read('app', 'Cargo.toml').split('\n').find((l) => l.startsWith('version = ')).split('"')[1];
  const v = `${base}-fork.1`;
  assert.equal(appVersion(read('app', 'Cargo.toml')), base);
  assert.ok(setCargoVersion(read('app', 'Cargo.toml'), v).includes(`name = "battery-hub"`) && setCargoVersion(read('app', 'Cargo.toml'), v).includes(`\nversion = "${v}"\n`));
  assert.ok(setLockVersion(read('Cargo.lock'), v).includes(`name = "battery-hub"\nversion = "${v}"`));
});
