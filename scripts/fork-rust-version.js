// Fork only: gives a Rust build its fork version (X.Y.Z-fork.N, or X.Y.Z-fork.0.<run> for a manual
// build), points its updater at the fork's Releases with the fork's key, and bundles the taskbar
// battery levels. Run by the fork's workflows inside CI only; the rewritten files are never
// committed, so merging upstream never conflicts. See docs/fork.md on the fork's main.
//
//   node scripts/fork-rust-version.js --tag v3.0.0-fork.1
//   node scripts/fork-rust-version.js --dev 12
const fs = require('fs');
const path = require('path');

const RUST = path.join(__dirname, '..', 'rust');
const CARGO_TOML = path.join(RUST, 'app', 'Cargo.toml');
const CARGO_LOCK = path.join(RUST, 'Cargo.lock');
const CONFIG = path.join(RUST, 'app', 'tauri.final.conf.json');

const FORK_ENDPOINT = 'https://github.com/rurute/battery-hub/releases/latest/download/latest.json';
// The public half of the fork's updater key. The private half is the GitHub secret
// FORK_UPDATER_PRIVATE_KEY; an app built with this key takes only updates signed with it.
const FORK_PUBKEY = 'dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDk3Rjk4QjU4MTJENjBFNTEKUldSUkR0WVNXSXY1bC9ZSS9jb3pLd0txc2lBdDBvNm9Xc2pEa3FDTlVhZUs5NGhxRWVWSlFkaTIK';
// The exe only takes icons from <its folder>/../../assets/taskbar, so both keep the repository's layout.
const FORK_RESOURCES = {
  '../../src/main/taskbar-battery.exe': 'src/main/taskbar-battery.exe',
  '../../assets/taskbar/': 'assets/taskbar/',
};

const TOML_VERSION = /^(\[package\]\n(?:(?!\[).*\n)*?version = ")([^"]+)(")/gm;
const LOCK_VERSION = /^(\[\[package\]\]\nname = "battery-hub"\nversion = ")([^"]+)(")/gm;

function versionFromTag(tag, base) {
  const match = /^v(\d+\.\d+\.\d+)-fork\.([1-9]\d*)$/.exec(String(tag));
  if (!match) throw new Error(`"${tag}" is not a fork release tag (expected v${base}-fork.N, N from 1)`);
  if (match[1] !== base) throw new Error(`Tag ${tag} is for ${match[1]}, but rust/app/Cargo.toml is ${base}`);
  return `${match[1]}-fork.${match[2]}`;
}

function devVersion(base, run) {
  if (!/^[1-9]\d*$/.test(String(run))) throw new Error(`"${run}" is not a run number`);
  return `${base}-fork.0.${run}`;
}

function only(text, pattern, what) {
  const found = [...text.matchAll(pattern)];
  if (found.length !== 1) throw new Error(`${what}: expected one battery-hub version, found ${found.length}`);
  return found[0][2];
}

function replaceVersion(text, pattern, version, what) {
  only(text, pattern, what);
  return text.replace(pattern, (_, before, old, after) => before + version + after);
}

const appVersion = (cargoToml) => only(cargoToml, TOML_VERSION, 'Cargo.toml');
const setCargoVersion = (cargoToml, version) => replaceVersion(cargoToml, TOML_VERSION, version, 'Cargo.toml');
const setLockVersion = (cargoLock, version) => replaceVersion(cargoLock, LOCK_VERSION, version, 'Cargo.lock');

// A minisign public key as Tauri writes it: base64 of a comment line and a base64 key of 42 bytes
// ("Ed", the key id, the key).
function isPublicKey(pubkey) {
  const line = Buffer.from(String(pubkey), 'base64').toString('utf8').split('\n')[1] || '';
  const key = Buffer.from(line, 'base64');
  return key.length === 42 && key.toString('latin1', 0, 2) === 'Ed';
}

function forkConfig(config, pubkey) {
  if (!isPublicKey(pubkey)) throw new Error('The fork has no updater public key (FORK_PUBKEY in scripts/fork-rust-version.js)');
  const { bundle = {}, plugins = {} } = config;
  return {
    ...config,
    bundle: { ...bundle, resources: { ...bundle.resources, ...FORK_RESOURCES } },
    plugins: { ...plugins, updater: { ...plugins.updater, pubkey, endpoints: [FORK_ENDPOINT] } },
  };
}

function main([flag, value]) {
  const read = (file) => fs.readFileSync(file, 'utf8');
  const base = appVersion(read(CARGO_TOML));
  let version;
  if (flag === '--tag') version = versionFromTag(value, base);
  else if (flag === '--dev') version = devVersion(base, value);
  else throw new Error('Usage: fork-rust-version.js --tag vX.Y.Z-fork.N | --dev <run_number>');

  // All three are made before any is written.
  const toml = setCargoVersion(read(CARGO_TOML), version);
  const lock = setLockVersion(read(CARGO_LOCK), version);
  const config = forkConfig(JSON.parse(read(CONFIG)), FORK_PUBKEY);
  fs.writeFileSync(CARGO_TOML, toml);
  fs.writeFileSync(CARGO_LOCK, lock);
  fs.writeFileSync(CONFIG, `${JSON.stringify(config, null, 2)}\n`);

  const { updater } = JSON.parse(read(CONFIG)).plugins;
  const versions = [appVersion(read(CARGO_TOML)), only(read(CARGO_LOCK), LOCK_VERSION, 'Cargo.lock')];
  if (versions.some((v) => v !== version) || updater.pubkey !== FORK_PUBKEY || updater.endpoints.join() !== FORK_ENDPOINT) {
    throw new Error('the files did not take the fork version, updater address and key');
  }
  console.log(version);
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`fork-rust-version: ${e.message}`);
    process.exit(1);
  }
}

module.exports = { versionFromTag, devVersion, appVersion, setCargoVersion, setLockVersion, forkConfig, FORK_PUBKEY, FORK_ENDPOINT };
