// BY Tech mice (vendor 0x372E; PIAO 372e:1014 in issue #201, EWEADN S9 372e:1026 in issue #140), as
// OpenMouse-Project's "bytech" driver reads them (IPI Float 88, PIAO). Feature report 3, 64 bytes, on
// 0xFF00/0x0001; byte 1 is the sum of the payload after it:
//   03 22 50 00 02 4F 81 ...      basic info
//   03 .. .. .. 02 .. <level>     bits 0-6 the level, bit 7 charging (0xE4 = charging at 100, i.e. full)
// MCHOSE's own G7 MAX driver (www.mchose.com.cn/g7max, protocol "ms_pix_v2", read 2026-12-14, issue #511)
// asks the same, for the G7 Max on its receiver 41e4:1001 (and 1003, cable 1204, as MCHOSE's M HUB lists
// them): it reads after 20 ms, then up to 3 more times 300 ms apart, and takes bit 7 of the level as charging.
const session = require('../session');

const VENDOR = 0x372e;
const MCHOSE_PIX = 0x41e4;
const MCHOSE_PIDS = new Set([0x1001, 0x1003, 0x1204]);
const REQUEST = [0x03, 0x22, 0x50, 0x00, 0x02, 0x4f, 0x81].concat(new Array(57).fill(0));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const channelOf = (d) => d.channels.find((c) => c.usagePage === 0xff00 && c.usage === 0x01);

function matches(d) {
  if (d.vendorId === MCHOSE_PIX) return MCHOSE_PIDS.has(d.productId) && !!channelOf(d);
  return d.vendorId === VENDOR && !!channelOf(d) && d.channels.some((c) => c.usagePage === 0xff06);
}

function parseReply(f) {
  if (f.length < 7 || f[0] !== 0x03 || f[4] !== 0x02) return null;
  if (f[2] === 0x50 && f[5] === 0x4f) return null; // our own request read back
  const level = f[6] & 0x7f;
  if (level < 1 || level > 100) return null;
  return { capacity: level, charging: (f[6] & 0x80) !== 0 && level < 100 };
}

async function readBattery(d) {
  const channel = channelOf(d);
  if (!channel) throw new Error('no command channel');
  const dev = await session.acquire(channel.path);
  await session.sendFeatureReport(channel.path, dev, REQUEST);
  for (const wait of [20, 40, 40, 40, 40, 300, 300, 300]) {
    await sleep(wait);
    const reading = parseReply(await session.getFeatureReport(channel.path, dev, 3, 64));
    if (reading) return reading;
  }
  throw new Error('mouse is not answering');
}

module.exports = { id: 'bytech', matches, readBattery, parseReply, REQUEST };
