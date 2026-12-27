// Game controllers whose battery SDL (libsdl-org/SDL, src/joystick/hidapi) and Linux read over HID.
// None of these switches a controller's mode: either the battery is already in the reports it sends,
// or a read-only info request asks for it.
//
//   Flydigi Vader 4/5 Pro, Apex 4/5/6 (issues #25, #125)  SDL_hidapi_flydigi.c, padctl vader5.toml
//   8BitDo Ultimate 2 Wireless / BT, Ultimate 3             SDL_hidapi_8bitdo.c (powerstate block, by 8BitDo)
//   8BitDo Ultimate 2 on its dongle (X-input)               8bitdo-ultimate2-linux (battery request)
//   Steam Controller (2015 receiver)                        Linux hid-steam.c steam_do_battery_event
//   Steam Controller (2026)                                 SDL_hidapi_steam_triton.c, hid-steam.c ibex
//   NVIDIA SHIELD controller                                SDL_hidapi_shield.c
//   Amazon Luna over Bluetooth                              SDL_hidapi_luna.c
//   SInput pads (Hand Held Legend ProGCC and others)        SDL_hidapi_sinput.c
//   GameSir Cyclone 2                                       GameSir Connect 1.17.7 (GameSir's own app)
//   GameSir G7 Pro 8K                                       agnostos-t/gamesir-battery-tray, checked against GameSir Connect
const session = require('../session');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const has = (d, page, usage) => d.channels.find((c) => c.usagePage === page && (usage === undefined || c.usage === usage));

// Reads frames for up to ms, asking with request (if any) every repoke ms, until parse accepts one.
async function listen(channel, parse, { ms = 2000, request = null, repoke = 700 } = {}) {
  const dev = await session.acquire(channel.path);
  const queued = (await session.readQueued(channel.path, dev)).map(parse).filter(Boolean);
  if (queued.length && !request) return queued[queued.length - 1];
  const deadline = Date.now() + ms;
  let next = 0;
  while (Date.now() < deadline) {
    if (request && Date.now() >= next) {
      for (const r of [].concat(typeof request === 'function' ? request() : [request])) await session.write(channel.path, dev, r);
      next = Date.now() + repoke;
    }
    const reading = parse(await session.read(channel.path, dev, 100));
    if (reading) return reading;
  }
  return null;
}

// ---- Flydigi: GET_INFO (5a a5 01 02 03) on 0xFFA0/0x0001. Never ACQUIRE or SET_STATUS: those take
// the pad from Flydigi's Space Station. Reply r[11]: high nibble 0 battery, 1 charging, 2 full;
// low nibble the level, x10 on the Apex 6, x20 on the others.
const FLYDIGI = 0x37d7;
const FLYDIGI_PIDS = new Set([0x2401, 0x2501, 0x2502]);
function flydigiRequest(productId) {
  const id = productId === 0x2501 ? 0x03 : 0x00; // the Apex 4/5 numbers its reports
  return [[id, 0x5a, 0xa5, 0x01, 0x02, 0x03], [id, 0x5a, 0xa5, 0x01, 0x02, 0x00]]; // padctl's form, then SDL's
}
function parseFlydigi(f, productId) {
  const r = f[1] === 0x5a && f[2] === 0xa5 ? f.slice(1) : f;
  if (r.length < 12 || r[0] !== 0x5a || r[1] !== 0xa5 || r[2] !== 0x01) return null;
  const status = r[11] >> 4;
  if (status > 2) return null;
  if (status === 2) return { capacity: 100, charging: false };
  const level = (r[11] & 0x0f) * (productId === 0x2502 ? 10 : 20);
  return level >= 1 && level <= 100 ? { capacity: level, charging: status === 1 } : null;
}

// ---- Flydigi Controller Charging Dock 2 Pro (37d7:6001, issue #373), as Flydigi Space Station 4.2.3.1 reads it
// (Flydigi.ChargerSdk ChargerProtocol, ChargerRepository.OnRawDataReceived; read 2026-12-10): the dock sends
// 5A A5 EF frames by itself on 0xFFA0/0x0001; byte 7 = 1 while a controller sits on it, byte 8 = that
// controller's level in bars, 1-5, and 6 while it charges (Space Station then shows only a charging icon).
// Nothing is sent to it. Not confirmed on hardware.
const FLYDIGI_DOCK = 0x6001;
function parseFlydigiDock(f) {
  const r = f[0] !== 0x5a && f[1] === 0x5a ? f.slice(1) : f; // a report id 0 kept in front
  if (r.length < 9 || r[0] !== 0x5a || r[1] !== 0xa5 || r[2] !== 0xef) return null;
  if (r[7] !== 1) return { offline: true }; // no controller on the dock
  if (r[8] >= 1 && r[8] <= 5) return { capacity: r[8] * 20, charging: false };
  return r[8] === 6 ? { charging: true } : null;
}
const dockLevels = new Map(); // device id -> the last level in bars, shown while the controller charges

// ---- 8BitDo in D-input mode: f[14] bit 7 charging, bits 0-6 percent (100 = full), on firmware that sends
// 34-byte reports, as SDL's 8BitDo driver reads it (SDL_hidapi_8bitdo.c, contributed by 8BitDo): the
// Ultimate 2 Wireless 6012 and BT 6011, and the Ultimate 3 202f. The Pro 2/3 and SN30/SF30 Pro need a mode
// switch first, so they're left out. The Ultimate 2C isn't read (issue #309): 8BitDo's SDL code gives its
// ids (301b, 301c, 301d) no battery, and 8BitDo's own Ultimate Software V2 (1.38, read 2026-12-01) never
// reads a 2C's battery either (310a is the 2C in X-input mode; the app only reads its version).
const EIGHTBITDO = 0x2dc8;
const EIGHTBITDO_PIDS = new Set([0x6012, 0x6011, 0x202f]);
// 2dc8:310b is 8BitDo's shared X-input id. On 0xFF7A/0x0001, 81 04 00 01 asks what is behind it: the reply
// 02 04 .. .. .. 01 names it in bytes 22-23 (little-endian): 6013 an Ultimate 2 on its 2.4G dongle, 6012
// one on its cable, 6009 a Pro 3, 600F an Ultimate BT2... Only for 6013 does 8BitDo's software (Ultimate
// Software V2, HIDManage.readGamePadNewVersion) go on to send 81 04 21 01 00 00 06; the reply 02 04 .. ..
// 21 01 carries the battery at byte 18 (bit 7 charging, bits 0-6 percent), as 8bitdo-ultimate2-linux and
// wireless-battery read it (8BitDo's app reads only the version and colour from it).
const EIGHTBITDO_CONFIG = new Set([0x310b]);
const DEVICE_TYPE_REQUEST = [0x81, 0x04, 0x00, 0x01];
const ULTIMATE2_ON_DONGLE = 0x6013;
const ULTIMATE2_REQUEST = [0x81, 0x04, 0x21, 0x01, 0x00, 0x00, 0x06];
function parseDeviceType(f) {
  if (f.length < 24 || f[0] !== 0x02 || f[1] !== 0x04 || f[4] === 0x21 || f[5] !== 0x01) return null;
  return { type: f[22] | (f[23] << 8) };
}
function parseUltimate2(f) {
  if (f.length < 19 || f[0] !== 0x02 || f[1] !== 0x04 || f[4] !== 0x21 || f[5] !== 0x01) return null;
  const level = f[18] & 0x7f;
  if (level < 1 || level > 100) return null;
  return { capacity: level, charging: level < 100 && !!(f[18] & 0x80) };
}
function parse8BitDo(f) {
  if (f.length < 15 || ![0x01, 0x03, 0x04].includes(f[0])) return null;
  const level = f[14] & 0x7f;
  if (level < 1 || level > 100) return null;
  return { capacity: level, charging: level < 100 && !!(f[14] & 0x80) };
}

// ---- Steam Controller (2015) on its receiver: status message 01 00 04 .. with the percent at f[14];
// 01 00 03 .. 01 means the controller went away.
function parseSteam2015(f) {
  if (f.length < 15 || f[0] !== 0x01 || f[1] !== 0x00) return null;
  if (f[2] === 0x03 && f[4] === 0x01) return { offline: true };
  if (f[2] !== 0x04 || f[14] < 1 || f[14] > 100) return null;
  return { capacity: f[14] };
}

// ---- Steam Controller (2026): input report 0x43, f[1] 1 discharging / 2 charging / 4 done, f[2] percent.
function parseSteam2026(f) {
  if (f.length < 3 || f[0] !== 0x43 || f[2] < 1 || f[2] > 100) return null;
  if (![1, 2, 4].includes(f[1])) return null;
  return { capacity: f[2], charging: f[1] === 2 };
}

// The puck (1304, 1305) has one FF00:0001 collection for each of its four controllers, on interfaces 2-5; a slot
// without a controller is silent, so all are listened to at once.
async function readPuck(slots) {
  const readings = await Promise.all(slots.map((c) => listen(c, parseSteam2026, { ms: 3000 }).catch(() => null)));
  return readings.find(Boolean) || null;
}

// ---- NVIDIA SHIELD: output report 4, command 7 (battery); the answer is report 3, level 0-5 at f[5].
let shieldSeq = 0;
const shieldRequest = (command = 0x07) => [[0x04, command, (shieldSeq = (shieldSeq + 1) & 0xff)]]; // a list of requests, as listen() writes them
function parseShield(f, productId) {
  if (f.length < 6 || f[0] !== 0x03 || f[1] !== 0x07) return null;
  if (productId === 0x7214 && f.length > 14 && f[14] >= 1 && f[14] <= 100) return { capacity: f[14] };
  if (f[5] > 5) return null;
  return { capacity: f[5] * 20 }; // SDL maps level 0 to 0 %
}

// Command 3A (charger): f[3] is 1 while the charger is connected (Linux hid-nvidia-shield.c, SDL).
function parseShieldCharger(f) {
  return f.length < 6 || f[0] !== 0x03 || f[1] !== 0x3a ? null : { charging: f[3] !== 0 };
}
async function readShield(channel, productId) {
  const battery = await listen(channel, (f) => parseShield(f, productId), { ms: 1500, request: () => shieldRequest() });
  if (!battery) return null;
  return { ...battery, ...await listen(channel, parseShieldCharger, { ms: 700, request: () => shieldRequest(0x3a) }) };
}

// ---- Amazon Luna over Bluetooth: report 4, f[1] 0-255.
function parseLuna(f) {
  if (f.length < 2 || f[0] !== 0x04 || f[1] === 0) return null;
  return { capacity: Math.round((f[1] / 255) * 100) };
}

// ---- SInput: report 1, f[1] plug state (2 charging, 3 charged, 4 on battery), f[2] percent.
// Status 3 is "charged", which SDL shows as 100 whatever byte 2 says.
function parseSInput(f) {
  if (f.length < 3 || f[0] !== 0x01 || ![2, 3, 4].includes(f[1])) return null;
  if (f[1] === 3) return { capacity: 100, charging: false };
  if (f[2] < 1 || f[2] > 100) return null;
  return { capacity: f[2], charging: f[1] === 2 };
}
const SINPUT = new Set(['2e8a:10c6', '2e8a:10df', '2e8a:10dd', '2e8a:10e0', '2e8a:10e5', '38d2:1014']);

// ---- GameSir Cyclone 2 (#495) and G7 Pro 8K (#512), as GameSir Connect 1.17.7 reads them (read again
// 2026-12-15): it opens the 0xFFF0 collection, writes the heartbeat 0F F2 00 (report 0x0F) at once and
// every second after, and reads input report 0x12: byte 35 the charge state (charging only when 1),
// byte 36 the percent. Without the heartbeat the channel is silent (vdemonchy/cyclone2-linux,
// danielcadev/openpad-hub, broroeror/gamesir-linux-tools). Cyclone 2: 101d / 1053 cable, 102a / 100b
// receiver (100b names itself "Xbox 360 Controller for Windows"). 0575 is the receiver with no pad behind
// it (pad off, asleep or charging on its dock, or in its macro mode): all-zero 0x12 frames, no answers.
// A wired pad has two 0xFFF0 channels, one empty, so each is tried. Not confirmed on hardware.
const GAMESIR = 0x3537;
const GAMESIR_C2 = new Set([0x0575, 0x101d, 0x102a, 0x1053, 0x100b]);
const GAMESIR_HEARTBEAT = [0x0f, 0xf2, 0x00];
function parseGameSirC2(f) {
  if (f.length < 37 || f[0] !== 0x12 || f[36] < 1 || f[36] > 100) return null;
  return { capacity: f[36], charging: f[35] === 1 };
}
// An empty receiver's frame: sticks (bytes 1-4, about 128 at rest on a live pad) and level all zero.
const isEmptyGameSir = (f) => f.length >= 37 && f[0] === 0x12 && !f[1] && !f[2] && !f[3] && !f[4] && !f[36];
// Every 0xFFF0 channel, with the heartbeat, FFF0:0040 first (the one 2.1.1 used for the G7); only empty
// frames everywhere means no pad behind it. A channel Windows refuses the heartbeat on is skipped.
async function readGameSir(d, parse, heartbeats = [GAMESIR_HEARTBEAT]) {
  let empty = false;
  let refused = null;
  const channels = d.channels.filter((ch) => ch.usagePage === 0xfff0)
    .sort((a, b) => Number(b.usage === 0x40) - Number(a.usage === 0x40));
  for (const c of channels) {
    for (const request of heartbeats) {
      let reading = null;
      try {
        reading = await listen(c, (f) => { if (f && isEmptyGameSir(f)) empty = true; return f ? parse(f) : null; },
          { ms: 2000, request, repoke: 700 });
      } catch (err) { refused = err; break; }
      if (reading) return reading;
    }
  }
  if (empty) return { offline: true };
  if (refused && channels.length === 1) throw refused;
  return null;
}
// 0575 is also what an idle G7 Pro 8K receiver shows (ferloom, myfinder): take it only when it names a Cyclone.
const isCyclone2 = (d) => GAMESIR_C2.has(d.productId) && (d.productId !== 0x0575 || /cyclone/i.test(d.product || ''));

// ---- GameSir G7 Pro 8K (#512): read like the Cyclone 2 above; bit 0 of byte 35 charging. The ids are
// GameSir Connect 1.17.7's "G7 Pro 8K" model (cable / receiver pairs per edition); 10b8 from SDL usb_ids.h.
// Also agnostos-t/gamesir-battery-tray, broroeror/gamesir-linux-tools. Its Xbox side (XInput) always says
// FULL, which is why the old "Xbox controller" card showed 100. Not confirmed on hardware.
const GAMESIR_G7 = new Set([0x10b7, 0x10b9, 0x10cd, 0x10ce, 0x10c5, 0x10c6, 0x10fd, 0x10fe, 0x10c7, 0x10c8,
  0x10c9, 0x10ca, 0x10cb, 0x10cc, 0x1032, 0x1033, 0x1034, 0x1035, 0x1036, 0x1037, 0x0913, 0x0914, 0x0929,
  0x092a, 0x0927, 0x0928, 0x10fb, 0x10fc, 0x10b8, 0x6701]);
// 6701 is the (non-8K) G7 Pro's 2.4G dongle in PC mode (issue #560): the same FFF0:0040, report 0F out and
// 0x12 back (s0ng1v/Octans prototable.h). GameSir Connect asks the non-8K G7 Pro editions with 0F 0B
// (HaloBattery, from Connect 1.11.9's proxyG7ProCE; ferloom gamesir.rs), so that goes first, then the 8K's
// 0F F2. Windows' own reading for it is a fixed 10 %. Not confirmed on hardware.
const GAMESIR_HEARTBEATS = new Map([[0x6701, [[0x0f, 0x0b, 0x00], [0x0f, 0xf2, 0x00]]]]);
function parseGameSirG7(f) {
  if (f.length < 37 || f[0] !== 0x12 || f[36] < 1 || f[36] > 100) return null;
  return { capacity: f[36], charging: (f[35] & 1) === 1 };
}

const key = (d) => `${d.vendorId.toString(16).padStart(4, '0')}:${d.productId.toString(16).padStart(4, '0')}`;

// 310b: ask what is behind it, and the battery only when it is an Ultimate 2 on its dongle.
async function readUltimate2(channel) {
  const behind = await listen(channel, parseDeviceType, { ms: 1500, request: DEVICE_TYPE_REQUEST, repoke: 500 });
  if (!behind || behind.type !== ULTIMATE2_ON_DONGLE) return null;
  return listen(channel, parseUltimate2, { ms: 1500, request: ULTIMATE2_REQUEST, repoke: 500 });
}

// Which controller this is, and how to read it: { channel, read(channel) } or null.
function plan(d) {
  const pad = has(d, 0x01, 0x05) || has(d, 0x01, 0x04);
  if (d.vendorId === FLYDIGI && FLYDIGI_PIDS.has(d.productId)) {
    const channel = has(d, 0xffa0, 0x01);
    let turn = 0;
    const requests = flydigiRequest(d.productId);
    return channel && { channel, read: (c) => listen(c, (f) => parseFlydigi(f, d.productId), { ms: 1500, request: () => [requests[turn++ % 2]], repoke: 500 }) };
  }
  if (d.vendorId === FLYDIGI && d.productId === FLYDIGI_DOCK) {
    const channel = has(d, 0xffa0, 0x01);
    return channel && { channel, read: async (c) => {
      const reading = await listen(c, parseFlydigiDock, { ms: 3000 });
      if (!reading || reading.offline) return reading;
      if (typeof reading.capacity === 'number') { dockLevels.set(d.id, reading.capacity); return reading; }
      if (!dockLevels.has(d.id)) throw new Error('waiting for the controller level (it is charging on the dock)');
      return { capacity: dockLevels.get(d.id), charging: true };
    } };
  }
  if (d.vendorId === EIGHTBITDO && (EIGHTBITDO_PIDS.has(d.productId) || EIGHTBITDO_CONFIG.has(d.productId))) {
    const config = EIGHTBITDO_CONFIG.has(d.productId) && has(d, 0xff7a, 0x01);
    const usePad = EIGHTBITDO_PIDS.has(d.productId) && pad;
    if (!usePad && !config) return null;
    return {
      channel: usePad || config,
      read: async () => (usePad && await listen(usePad, parse8BitDo, { ms: 1500 }))
        || (config && await readUltimate2(config)),
    };
  }
  if (d.vendorId === 0x28de && d.productId === 0x1142) {
    const channel = has(d, 0xff00);
    return channel && { channel, read: (c) => listen(c, parseSteam2015, { ms: 3000 }) };
  }
  if (d.vendorId === 0x28de && (d.productId === 0x1304 || d.productId === 0x1305)) {
    const slots = d.channels.filter((c) => c.usagePage === 0xff00 && c.usage === 0x01).sort((a, b) => a.interface - b.interface);
    if (slots.length) return { channel: slots[0], read: () => readPuck(slots) };
  }
  if (d.vendorId === 0x28de && d.productId >= 0x1302 && d.productId <= 0x1305) {
    const channel = d.channels.find((c) => c.usagePage >= 0xff00) || pad;
    return channel && { channel, read: (c) => listen(c, parseSteam2026, { ms: 3000 }) };
  }
  if (d.vendorId === 0x0955 && (d.productId === 0x7210 || d.productId === 0x7214)) {
    const channel = pad || d.channels[0];
    return channel && { channel, read: (c) => readShield(c, d.productId) };
  }
  if (d.vendorId === 0x0171 && d.productId === 0x0419) return pad && { channel: pad, read: (c) => listen(c, parseLuna, { ms: 2000 }) };
  if (d.vendorId === GAMESIR && isCyclone2(d)) {
    const channel = has(d, 0xfff0);
    return channel && { channel, read: () => readGameSir(d, parseGameSirC2) };
  }
  if (d.vendorId === GAMESIR && GAMESIR_G7.has(d.productId)) {
    const channel = has(d, 0xfff0);
    return channel && { channel, read: () => readGameSir(d, parseGameSirG7, GAMESIR_HEARTBEATS.get(d.productId)) };
  }
  if (SINPUT.has(key(d))) return pad && { channel: pad, read: (c) => listen(c, parseSInput, { ms: 1500 }) };
  return null;
}

function matches(d) {
  return !!plan(d);
}

async function readBattery(d) {
  const p = plan(d);
  if (!p) throw new Error('no controller channel');
  const reading = await p.read(p.channel);
  if (!reading) throw new Error('controller is not answering');
  if (reading.offline) throw new Error('controller is off');
  return reading;
}

module.exports = { id: 'controllers', matches, readBattery, parseFlydigi, parseFlydigiDock, parse8BitDo, parseUltimate2, parseDeviceType, parseSteam2015, parseSteam2026, parseShield, parseShieldCharger, parseLuna, parseSInput, parseGameSirC2, parseGameSirG7, flydigiRequest, shieldRequest, sleep };
