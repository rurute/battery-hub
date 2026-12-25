// Rolling per-device battery history.
//
// Kept dependency-free (no Electron / node-hid) so it can be unit-tested directly.

const HISTORY_MAX_POINTS = 600;
const HISTORY_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const HISTORY_MIN_GAP_MS = 20 * 60 * 1000;          // keep a heartbeat point every 20 min

// A receiver that has lost its sleeping device can answer the battery question with zeros (HyperX Cloud
// III Wireless, issue #601). No battery goes from more than a third full to empty between two readings,
// and an empty device doesn't answer, so such a 0 % is not a level. A third is the coarsest step there is
// (33 to 0), so a device that counts in steps keeps its real zero, and so does one on its charger.
const FALSE_ZERO_ABOVE = 35;

const isFalseZero = (last, capacity, charging) => capacity === 0 && !charging && !!last && last.c > FALSE_ZERO_ABOVE;

// The history without the false zeros older versions saved. The device was asleep or off meanwhile, so
// the next point says so (off), as pushHistory does.
function withoutFalseZeros(history) {
  const out = [];
  let dropped = false;
  for (const p of Array.isArray(history) ? history : []) {
    if (isFalseZero(out[out.length - 1], p.c, p.ch)) { dropped = true; continue; }
    out.push(dropped ? { ...p, off: 1 } : p);
    dropped = false;
  }
  return out;
}

// Append a capacity sample to a device's rolling history, de-duplicating flat stretches
// (only record when the level changed or ~20 min elapsed) and pruning old/oversized data. A level that
// flips between 50 and 51 on every read would fill the week's points within hours, so a one point
// change waits for the heartbeat; two points or a change of charging doesn't. away: the device was off or gone since the last point, so the time
// between them is not time it was used (estimate.js).
function pushHistory(existing, capacity, charging, now, away = false) {
  const hist = withoutFalseZeros(existing);
  const last = hist[hist.length - 1];
  const ch = charging ? 1 : 0;
  const changed = last && (Math.abs(last.c - capacity) > 1 || (last.c !== capacity && last.ch !== ch));
  if (!last || changed || (now - last.t) >= HISTORY_MIN_GAP_MS) {
    hist.push({ t: now, c: capacity, ch, ...(away && last ? { off: 1 } : {}) });
  }
  const cutoff = now - HISTORY_MAX_AGE_MS;
  let pruned = hist.filter((p) => p.t >= cutoff);
  if (pruned.length > HISTORY_MAX_POINTS) pruned = pruned.slice(pruned.length - HISTORY_MAX_POINTS);
  return pruned;
}

module.exports = { pushHistory, isFalseZero, withoutFalseZeros, HISTORY_MAX_POINTS, HISTORY_MAX_AGE_MS, HISTORY_MIN_GAP_MS };
