// Start with Windows for the installed (not Store) copy: a value under the Run key, which Electron
// writes with setLoginItemSettings. Task Manager and Windows Settings switch such a value off without
// removing it, and Electron switches it back on with every write. So a start only reads it and lets the
// app's own switch follow what Windows will really do; it writes only when there is no value yet.

const HIDDEN = '--hidden';

function argsFor({ baseArgs = [], startMinimized }) {
  return [...baseArgs, ...(startMinimized ? [HIDDEN] : [])];
}

// 'on' | 'outdated' (on, but written for the other Start minimized) | 'off' (switched off in Windows) |
// 'missing'. Electron only finds a value whose command line is
// exactly the one asked for, so both forms are looked up: the one with --hidden and the one without.
function state(app, options) {
  const forms = [options.startMinimized, !options.startMinimized];
  for (const startMinimized of forms) {
    const found = (app.getLoginItemSettings({ args: argsFor({ ...options, startMinimized }) }).launchItems || []);
    if (found.length) return found.some((item) => item.enabled) ? (startMinimized === options.startMinimized ? 'on' : 'outdated') : 'off';
  }
  return 'missing';
}

function write(app, openAtLogin, options) {
  app.setLoginItemSettings({ openAtLogin, args: argsFor(options) });
}

// At a start. Returns what the app's own switch should say.
function sync(app, wanted, options) {
  const now = state(app, options);
  if (now === 'missing') {
    if (wanted) write(app, true, options);
    return wanted;
  }
  if (now === 'outdated') write(app, true, options);
  return now !== 'off';
}

module.exports = { state, write, sync };
