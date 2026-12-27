// 2.4G mice on HS6209-chip receivers, all with the vendor collection 0xFFB5/0x0001 and 8-byte report B5:
// 1EA7:0064 / 0066 / 0169 (issues #48, #447, #457, #395, #399), 32C2:0018 / 0064 / 0066 (#64, #47),
// Trust GXT 929 HELOX 145F:0326 (#302), UGREEN 2B89:0043 (#238). 32C2:0012 (Havit MS65WB, #543) names itself
// "HS6209 2.4G Wireless Receiver" like #64's 0018 and has the same six collections as #457's 1EA7:0066 (its
// FFBC/0088 is a one-byte media-key input, nothing is sent there); Havit has no software for it.
//
// Command 01 asks for the mouse's status: B5 01 00 00 00 00 00 00 -> B5 01 01 <percent> ..
// Two projects read it on real hardware: minghao680/mouse-battery-tray (Inphic M1 on 1ea7:0064, which
// answers only when the request goes out with HidD_SetOutputReport) and ksanjeev284/acer-popgo-companion
// (Acer PopGo on 32c2:0066, where a plain write works). Neither has a charging flag, and PopGo notes the
// firmware percent can stay unchanged for a long time. Bytes after the percent are left from an
// earlier packet.
//
// The receiver's own heartbeat B5 67 .. and register 0x94 (asked with B5 05) end in a link flag: 0
// when the mouse is off. It isn't a level (Raigor III status-page dumps, ferloom issue #904, keep it
// at 0x40 from nearly empty to full), so it only tells "off" apart from "not answering".
const { execFile } = require('child_process');
const path = require('path');
const session = require('../session');

const PRODUCTS = new Map([
  [0x1ea7, new Set([0x0064, 0x0066, 0x0067, 0x0169])], // 0067 (#588): the same five collections as 32C2:0066, no reading seen from one yet
  [0x32c2, new Set([0x0012, 0x0018, 0x0064, 0x0066])],
  [0x145f, new Set([0x0326])],
  [0x2b89, new Set([0x0043])],
]);
const STATUS = [0xb5, 0x01, 0, 0, 0, 0, 0, 0];
const REGISTERS = [0xb5, 0x05, 0, 0, 0, 0, 0, 0];
const PLAIN_MS = 1500;
const CONTROL_MS = 2000;
const LINK_MS = 800;
const REPOKE_MS = 500;
const READ_SLICE_MS = 100;
const SCRIPT = path.join(__dirname, '..', 'output-report.ps1');
const SCRIPT_TIMEOUT_MS = 6000;

const channelOf = (d) => (d.channels || []).find((c) => c.usagePage === 0xffb5 && (c.usage === undefined || c.usage === 0x01));

function matches(d) {
  const products = PRODUCTS.get(d.vendorId);
  return !!products && products.has(d.productId) && !!channelOf(d);
}

// { capacity } for a status answer, { link } for the heartbeat or register 0x94, null for anything else.
function parseFrame(f) {
  if (!f || f.length < 4 || f[0] !== 0xb5) return null;
  if (f[1] === 0x01) {
    const level = f[3] & 0x7f;
    return level >= 1 && level <= 100 ? { capacity: level } : null; // no charging flag in this protocol
  }
  if (f.length >= 8 && f[1] === 0x67) return { link: f[7] };
  if (f.length >= 7 && f[1] === 0x05 && f[2] === 0x94) return { link: f[6] };
  return null;
}

function sendControl(channelPath) {
  const hex = STATUS.map((b) => b.toString(16).padStart(2, '0')).join('');
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, channelPath, hex],
      { windowsHide: true, timeout: SCRIPT_TIMEOUT_MS }, (err) => (err ? reject(new Error('could not send to device')) : resolve()));
  });
}

async function readBattery(d) {
  const channel = channelOf(d);
  if (!channel) throw new Error('no command channel');
  const dev = await session.acquire(channel.path);
  await session.readQueued(channel.path, dev); // a late answer to an old request is stale

  let link = null;
  let writeError = null;
  const listen = async (until, request) => {
    let nextPoke = 0;
    while (until()) {
      if (request && Date.now() >= nextPoke) {
        try { await dev.write(request); } catch (e) { writeError = e; }
        nextPoke = Date.now() + REPOKE_MS;
      }
      const parsed = parseFrame(await session.read(channel.path, dev, READ_SLICE_MS));
      if (parsed && parsed.capacity) return parsed;
      if (parsed) link = parsed.link;
    }
    return null;
  };

  const plainUntil = Date.now() + PLAIN_MS;
  const plain = await listen(() => Date.now() < plainUntil, STATUS);
  if (plain) return plain;

  // Some of these receivers ignore a plain write (the Inphic M1's 1ea7:0064): the same request as a
  // control transfer, read back on this handle while it goes out.
  let sentAt = null;
  const giveUpAt = Date.now() + SCRIPT_TIMEOUT_MS + CONTROL_MS;
  const sent = sendControl(channel.path).catch(() => {}).then(() => { sentAt = Date.now(); });
  const control = await listen(() => Date.now() < giveUpAt && (sentAt === null || Date.now() < sentAt + CONTROL_MS), null);
  await sent;
  if (control) return control;

  if (link === null) {
    const linkUntil = Date.now() + LINK_MS;
    await listen(() => Date.now() < linkUntil && link === null, REGISTERS);
  }
  if (link === 0) throw new Error('mouse is off');
  if (link === null && writeError) throw writeError;
  throw new Error('mouse is not answering');
}

module.exports = { id: 'hs6209', matches, readBattery, parseFrame, PRODUCTS };
