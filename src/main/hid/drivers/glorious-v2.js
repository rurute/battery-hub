// Glorious Model O 2 Wireless (093a:822d, issue #502), Model D 2 Wireless (824d) and Model O 2 Mini Wireless
// (826d) on their receivers, and the three on their cables (822a / 824a / 826a), as Glorious CORE 2.1.24 reads
// them (MouseV2DeviceHandler, read 2026-12-14): it only listens on the FF00:FF00 collection and never asks.
// The mouse sends input report 6, FB, <level>, <charging, non-zero> on its own; lccpianoman/glor measured one
// about every 65 s on a real 822d. Nothing is written. The session keeps the collection open between reads,
// so the newest report that came in since the last read is the reading. Not confirmed on hardware yet.
const session = require('../session');

const VENDOR = 0x093a;
const PRODUCTS = new Set([0x822d, 0x824d, 0x826d, 0x822a, 0x824a, 0x826a]);
const LISTEN_MS = 1500;
const channelOf = (d) => d.channels.find((c) => c.usagePage === 0xff00 && c.usage === 0xff00);

function matches(d) {
  return d.vendorId === VENDOR && PRODUCTS.has(d.productId) && !!channelOf(d);
}

function parsePush(f) {
  if (!f || f.length < 4 || f[0] !== 0x06 || f[1] !== 0xfb || f[2] > 100) return null;
  return { capacity: f[2], charging: f[3] !== 0 };
}

async function readBattery(d) {
  const channel = channelOf(d);
  if (!channel) throw new Error('no battery channel');
  const dev = await session.acquire(channel.path);
  const queued = (await session.readQueued(channel.path, dev)).map(parsePush).filter(Boolean);
  if (queued.length) return queued[queued.length - 1];
  const deadline = Date.now() + LISTEN_MS;
  while (Date.now() < deadline) {
    const reading = parsePush(await session.read(channel.path, dev, 100));
    if (reading) return reading;
  }
  // About once a minute: until the mouse sends one, the card waits instead of failing.
  throw new Error('waiting for the mouse to send its level');
}

module.exports = { id: 'glorious-v2', matches, readBattery, parsePush };
