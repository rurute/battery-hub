const { levelTone } = require('../renderer/icons');

// Which face the tray shows: the state of the battery that most needs attention. The red-eyed face
// (sleep) and the orange-eyed one (low) come at the same levels as the cards' red and orange.

function moodFor(devices) {
  const live = devices.filter((d) => !d.offline && typeof d.capacity === 'number');
  const draining = live.filter((d) => !d.charging);
  const lowest = draining.length ? Math.min(...draining.map((d) => d.capacity)) : null;
  if (lowest != null && levelTone(lowest) === 'low') return 'sleep';
  if (lowest != null && levelTone(lowest) === 'mid') return 'low';
  return live.some((d) => d.charging) ? 'charge' : 'full';
}

module.exports = { moodFor };
