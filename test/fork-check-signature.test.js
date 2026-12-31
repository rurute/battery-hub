// fork: scripts/fork-check-signature.js, the version bound to an update's signature.
const { execFileSync } = require('child_process');
const os = require('os');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { signedVersion } = require('../scripts/fork-check-signature');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'fork-check-signature.js');
const sig = (comment) => Buffer.from(`untrusted comment: signature from tauri secret key\nRUS2\ntrusted comment: ${comment}\nJ/iJ\n`).toString('base64');
test('reads the version bound to the signature', () => assert.equal(signedVersion(sig('timestamp:1\tfile:a.exe\tversion:3.0.0-fork.1')), '3.0.0-fork.1'));
test('a signature without a version has none', () => assert.equal(signedVersion(sig('timestamp:1\tfile:a.exe')), null));
test('a version in the file name does not count', () => assert.equal(signedVersion(sig('timestamp:1\tfile:version:9.exe')), null));
test('the command fails on another version', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fork-sig-'));
  const file = path.join(dir, 'a.exe.sig');
  fs.writeFileSync(file, sig('timestamp:1\tfile:a.exe\tversion:3.0.0-fork.1'));
  const run = (version) => execFileSync(process.execPath, [SCRIPT, file, version], { stdio: 'pipe' });
  try {
    run('3.0.0-fork.1');
    assert.throws(() => run('3.0.0-fork.2'), /3\.0\.0-fork\.1/);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});
