// Fork only: checks that an update's signature is bound to its version. The app refuses one that
// isn't (requireSignedVersion), and `tauri signer sign` leaves it out without --app-version.
//
//   node scripts/fork-check-signature.js <installer.exe.sig> 3.0.0-fork.1
const fs = require('fs');

// The version in the signature's trusted comment (tab-separated fields), or null.
function signedVersion(sig) {
  const lines = Buffer.from(String(sig).trim(), 'base64').toString('utf8').split('\n');
  const comment = lines.find((line) => line.startsWith('trusted comment: ')) || '';
  const field = comment.slice('trusted comment: '.length).split('\t').find((f) => f.startsWith('version:'));
  return field ? field.slice('version:'.length).trim() : null;
}

if (require.main === module) {
  const [file, version] = process.argv.slice(2);
  try {
    if (!file || !version) throw new Error('Usage: fork-check-signature.js <file.sig> <version>');
    const signed = signedVersion(fs.readFileSync(file, 'utf8'));
    if (signed !== version) throw new Error(`${file} is signed for ${signed || 'no version'}, expected ${version}`);
    console.log(`signed for ${signed}`);
  } catch (e) {
    console.error(`fork-check-signature: ${e.message}`);
    process.exit(1);
  }
}

module.exports = { signedVersion };
