'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { find } = require('../src/main/hid/drivers/table');
const { detectDriver } = require('../src/main/hid/drivers');

test('G-Wolves Fenrir Pro 33e4:3617 (#546): getBatPer feature 0, 00 00 02 02 00 83, reply A1 .. .. 02 .. 83 chg level', () => {
  const dev = { vendorId: 0x33e4, productId: 0x3617, channels: [
    { path: 'a', usagePage: 0xffff, usage: 1 }, { path: 'b', usagePage: 0xffa0, usage: 1 }] };
  const e = find(dev);
  assert.equal(e.name, 'G-Wolves Fenrir Pro');
  assert.equal(detectDriver(dev).id, 'tabled');
  const s = e.steps[0];
  assert.equal(s.request.length, 65);
  assert.deepEqual(s.request.slice(0, 7), [0x00, 0x00, 0x00, 0x02, 0x02, 0x00, 0x83]);
  assert.equal(s.wait, 100);
  // node-hid on Windows: report id byte first
  assert.deepEqual(s.parse([0x00, 0xa1, 0x00, 0x02, 0x02, 0x00, 0x83, 0x00, 67, ...new Array(56).fill(0)]), { capacity: 67, charging: false });
  assert.deepEqual(s.parse([0xa1, 0x00, 0x02, 0x02, 0x00, 0x83, 0x01, 40]), { capacity: 40, charging: true });
  assert.equal(s.parse([0x00, 0x00, 0x00, 0x02, 0x02, 0x00, 0x83, 0, 0]), null, 'our own request echoed back');
  assert.equal(s.parse([0x00, 0xa1, 0x00, 0x02, 0x02, 0x00, 0x83, 0x00, 0]), null, 'level 0');
  for (const [pid, wired] of [[0x3608, true], [0x6817, false], [0x6808, true], [0x5617, false], [0x5608, true], [0x3817, false], [0x3808, true]]) {
    const x = find({ ...dev, productId: pid });
    assert.ok(x && /G-Wolves/.test(x.name), pid.toString(16));
    assert.equal(!!x.wired, wired, pid.toString(16));
    assert.deepEqual(x.steps[0].request.slice(0, 7), s.request.slice(0, 7));
  }
  assert.equal(find({ ...dev, productId: 0x3917 }).name, 'G-Wolves VUK', 'old protocol untouched');
});

test('Logitech PRO X Wireless 046d:0aba (#550): its own G HUB curve, 3766 mV is about 53 %', () => {
  const e = find({ vendorId: 0x046d, productId: 0x0aba, channels: [{ path: 'a', usagePage: 0xff43, usage: 0x0202 }] });
  assert.equal(e.name, 'Logitech PRO X Wireless');
  const frame = (mv) => [0x11, 0xff, 0x06, 0x0d, mv >> 8, mv & 0xff, 0x01, ...new Array(13).fill(0)];
  const at = (mv) => e.steps[0].parse(frame(mv));
  assert.equal(Math.round(at(3766).capacity), 53);
  assert.ok(at(4102).capacity >= 99);
  assert.ok(at(3700).capacity > 20 && at(3700).capacity < 35);
  assert.equal(find({ vendorId: 0x046d, productId: 0x0aaa, channels: [{ path: 'a', usagePage: 0xff43, usage: 0x0202 }] }).name, 'Logitech G PRO');
});

test('AJAZZ AJ179 V2 cable 248a:5c2e/5d2e/5e2e (#548): same 0x10 request on MI_02, paired with the receiver card', () => {
  const rx = find({ vendorId: 0x249a, productId: 0x5c2f, channels: [{ path: 'r', interface: 2 }] });
  for (const pid of [0x5c2e, 0x5d2e, 0x5e2e]) {
    const e = find({ vendorId: 0x248a, productId: pid, channels: [{ path: 'a', interface: 2 }] });
    assert.equal(e.name, 'AJAZZ AJ179 V2 (cable)');
    assert.equal(e.wired, true);
    assert.deepEqual(e.steps[0].request, rx.steps[0].request);
    const reply = new Array(32).fill(0); reply[0] = 0x10; reply[12] = 1; reply[13] = 58;
    assert.deepEqual(e.steps[0].parse(reply), { capacity: 58, charging: true });
  }
});

// ---- 2026-12-19 round 9 ----

test('Turtle Beach Pure Air 10f5:5012 / cable 5010 (#552): the Burst II Air read, target 1 / 0, own card family', async () => {
  const Module = require('node:module');
  const ch = [{ path: 'cfg', usagePage: 0xff00, usage: 0x01 }, { path: 'x', usagePage: 0xff02, usage: 0x01 }, { path: 'm', usagePage: 1, usage: 2 }];
  const air = (productId) => ({ vendorId: 0x10f5, productId, channels: ch });
  assert.equal(detectDriver(air(0x5012)).id, 'turtle-beach');
  assert.equal(detectDriver(air(0x5010)).id, 'turtle-beach');
  const load = Module._load;
  const sent = [];
  let last = null;
  const fake = {
    acquire: async (p) => p,
    sendFeatureReport: async (_p, _d, b) => { sent.push(b); last = b; },
    getFeatureReport: async () => {
      const cmd = last[2]; const payload = last.slice(6, 6 + last[3]);
      let body = [];
      if (cmd === 0x82 && payload[0] === 0x40) body = [...payload.slice(0, 9), 0x00, 57];
      else if (cmd === 0x82 && payload[0] === 0x81) body = [0x81, 0, 0, 0, 0, 0, 15, 0, 0, 0, 0];
      return [0x03, cmd, 0x00, body.length, 0x00, ...body, ...new Array(64).fill(0)].slice(0, 64);
    },
  };
  Module._load = function (request, parent, isMain) {
    if (request === '../session' && /turtle-beach\.js$/.test(parent.filename)) return fake;
    return load.call(this, request, parent, isMain);
  };
  const file = require.resolve('../src/main/hid/drivers/turtle-beach');
  delete require.cache[file];
  try {
    const tb = require(file);
    assert.deepEqual(await tb.readBattery(air(0x5012)), { capacity: 15, charging: false });
    assert.deepEqual(sent.map((p) => p[2]), [0x80, 0x82, 0x82, 0x81]);
    assert.ok(sent.every((p) => p[5] === 1));
    sent.length = 0;
    assert.deepEqual(await tb.readBattery(air(0x5010)), { capacity: 15, charging: false });
    assert.deepEqual(sent.map((p) => p[2]), [0x82, 0x82]);
    assert.ok(sent.every((p) => p[5] === 0));
  } finally { Module._load = load; delete require.cache[file]; }
  const { familyOf } = require('../src/main/hid/cable');
  if (familyOf) {
    assert.deepEqual(familyOf(air(0x5012), 'turtle-beach'), { key: 'family:Turtle Beach Pure Air', cable: false });
    assert.deepEqual(familyOf(air(0x5010), 'turtle-beach'), { key: 'family:Turtle Beach Pure Air', cable: true });
    assert.deepEqual(familyOf(air(0x5002), 'turtle-beach'), { key: 'family:Turtle Beach Burst II Air', cable: true });
  }
  const ids = require('../src/main/hid/unconfirmed').IDS;
  assert.ok(ids.has('10f5:5012') && ids.has('10f5:5010'));
});

test('GameSir: a FFF0 channel that refuses the heartbeat is skipped, FFF0:0040 asked first (review 12-19)', async () => {
  const c = require('../src/main/hid/drivers/controllers');
  const session = require('../src/main/hid/session');
  const live = new Array(64).fill(0); live[0] = 0x12; live[1] = live[2] = live[3] = live[4] = 0x80; live[35] = 1; live[36] = 44;
  const saved = { ...session };
  const order = [];
  try {
    Object.assign(session, { acquire: async (p) => ({ p }), readQueued: async () => [],
      write: async (p) => { order.push(p); if (p === 'bad') throw new Error('Cannot write to hid device'); },
      read: async () => live });
    const g7 = { vendorId: 0x3537, productId: 0x10c6, product: 'GameSir-G7 Pro 8K',
      channels: [{ usagePage: 0xfff0, usage: 0x01, path: 'bad' }, { usagePage: 0xfff0, usage: 0x40, path: 'good' }] };
    assert.deepStrictEqual(await c.readBattery(g7), { capacity: 44, charging: true });
    assert.strictEqual(order[0], 'good');
    const refusesFirst = { ...g7, channels: [{ usagePage: 0xfff0, usage: 0x01, path: 'bad' }, { usagePage: 0xfff0, usage: 0x02, path: 'good' }] };
    order.length = 0;
    assert.deepStrictEqual(await c.readBattery(refusesFirst), { capacity: 44, charging: true });
    assert.deepStrictEqual(order.slice(0, 2), ['bad', 'good']);
  } finally { Object.assign(session, saved); }
});

// ---- 2026-12-20 check ----

test('tray panel opens next to the taskbar on every edge (#567)', () => {
  const Module = require('node:module');
  const load = Module._load;
  Module._load = function (request, ...rest) {
    if (request === 'electron') return { BrowserWindow: class {}, screen: {} };
    if (request === './store') return { getSetting: () => true };
    return load.call(this, request, ...rest);
  };
  const file = require.resolve('../src/main/flyout');
  delete require.cache[file];
  const { placement } = require(file);
  Module._load = load;
  delete require.cache[file];
  const bounds = { x: 0, y: 0, width: 1920, height: 1080 };
  const tray = (x, y) => ({ x, y, width: 24, height: 24 });
  // bottom (the usual): above the taskbar
  assert.deepEqual(placement(tray(1800, 1050), 200, { bounds, workArea: { x: 0, y: 0, width: 1920, height: 1032 } }), { x: 1608, y: 820, width: 300, height: 200 });
  // top: below the taskbar
  assert.deepEqual(placement(tray(1800, 10), 200, { bounds, workArea: { x: 0, y: 48, width: 1920, height: 1032 } }), { x: 1608, y: 60, width: 300, height: 200 });
  // left and right: beside it, level with the icon
  const left = placement(tray(10, 900), 200, { bounds, workArea: { x: 60, y: 0, width: 1860, height: 1080 } });
  assert.equal(left.x, 72); assert.equal(left.y, 812);
  const right = placement(tray(1890, 900), 200, { bounds, workArea: { x: 0, y: 0, width: 1860, height: 1080 } });
  assert.equal(right.x, 1548); assert.equal(right.y, 812);
});

test('MCHOSE V9 PRO firmware 0024 answers state 0 on battery (#43): 55 65 28 00 = 40 %', () => {
  const dev = { vendorId: 0x291d, productId: 0x385d, product: 'MCHOSE V9 PRO', channels: [{ path: 'a', usagePage: 0xff90, usage: 1 }] };
  const e = find(dev);
  assert.equal(e.name, 'MCHOSE V9 PRO');
  const parse = e.steps[0].parse;
  assert.deepEqual(parse([0x55, 0x65, 0x28, 0x00, ...new Array(60).fill(0)]), { capacity: 40, charging: false });
  assert.deepEqual(parse([0x55, 0x65, 0x32, 0x03]), { capacity: 50, charging: true });
  assert.equal(parse([0x55, 0x65, 0x00, 0x00]), null);
  // other headsets on the shared parser keep the strict states
  const x9 = find({ vendorId: 0x3837, productId: 0x6045, channels: [{ path: 'b', usagePage: 0xff90, usage: 1 }] });
  assert.equal(x9.steps[0].parse([0x55, 0x65, 0x28, 0x00]), null);
});

test('Bolt receiver c548 (#569): one card per paired device, Bolt pairing 0x50+slot and name 0x60+slot with 01', async () => {
  const ls = require('../src/main/hid/drivers/lightspeed');
  ls._reset();
  const bolt = { id: '1133:50504:', vendorId: 0x046d, productId: 0xc548, product: 'USB Receiver',
    channels: [{ path: 's', usagePage: 0xff00, usage: 0x01 }, { path: 'l', usagePage: 0xff00, usage: 0x02 }] };
  assert.ok(ls.isTarget(bolt));
  const asked = [];
  const regs = {
    0x51: [0x51, 0x01, 0x6b, 0xb3, 0x11, 0x22, 0x33, 0x44], // keyboard, wpid b36b
    0x52: [0x52, 0x02, 0x82, 0xb0, 0x55, 0x66, 0x77, 0x88], // mouse, wpid b082
    0x61: [0x61, 0x01, 0x0a, ...Buffer.from('MX Keys S\0\0')], 0x62: [0x62, 0x01, 0x0e, ...Buffer.from('MX Master 3S\0\0\0')],
  };
  const ask = () => async (sub, p1 = 0) => {
    asked.push([sub, p1]);
    if (regs[sub]) return regs[sub];
    throw new Error('register error 2');
  };
  const out = await ls.expandReceivers([bolt], { ask });
  const kids = out.filter((d) => d.receiver);
  assert.deepEqual(kids.map((k) => [k.id, k.product, k.receiver.slot, k.deviceType]), [
    ['1133:50504::b36b', 'MX Keys S', 1, 'keyboard'], ['1133:50504::b082', 'MX Master 3S', 2, 'mouse']]);
  assert.ok(asked.some(([s, p]) => s === 0x61 && p === 0x01));
  assert.ok(!asked.some(([s]) => s >= 0x20 && s < 0x30), 'no Unifying sub-addresses on Bolt');
  assert.deepEqual(ls.request(0x61, 0x01), [0x10, 0xff, 0x83, 0xb5, 0x61, 0x01, 0x00]);
  ls._reset();
});

test('AK820 Pro with Jackrabbit firmware (#307): RAW81 HC_CONN first, the stock request as fallback', () => {
  const dev = { vendorId: 0x0c45, productId: 0xfdfd, channels: [{ path: 'a', usagePage: 0xff60, usage: 0x61, interface: 3 }] };
  const e = find(dev);
  assert.equal(e.name, 'AJAZZ AK820 Pro (2.4G dongle)');
  assert.equal(e.fallbackSteps[0].request[1], 32, 'stock 20 01 request kept as fallback');
  const window = new Set([0x5a, 0x5b, 0x5c, 0x61]);
  const crc = (bytes) => { let c = 0xffff; for (const b of bytes) { c ^= b << 8; for (let i = 0; i < 8; i++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff; } return c; };
  assert.equal(crc([...Buffer.from('123456789')]), 0x29b1); // Python binascii.crc_hqx(b'123456789', 0xFFFF)
  for (let n = 0; n < 50; n++) {
    const r = e.steps[0].request();
    assert.equal(r.length, 33); assert.equal(r[0], 0x00);
    const p = r.slice(1);
    assert.equal(p[0], 0xc6);
    assert.ok(!p.some((b) => window.has(b)), 'no window byte');
    assert.ok(!window.has((0x81 + p.reduce((a, b) => a + b, 0)) & 0xff));
    assert.equal((p[4] << 8) | p[5], crc([...p.slice(0, 4), ...p.slice(6)]));
    const body = p.slice(7).map((b) => b ^ p[6]);
    assert.deepEqual(body.slice(0, 3), [0x13, 0x02, 0x00]);
    assert.ok(body.slice(2).every((b) => b === 0));
  }
  const reply = new Array(32).fill(0);
  reply[0] = 0x07; reply[1] = 0x13; reply[2] = 0x02; reply[5] = 83;
  reply[24] = 514 & 0xff; reply[25] = 514 >> 8; reply[26] = 3888 & 0xff; reply[27] = 3888 >> 8; reply[30] = 1;
  assert.deepEqual(e.steps[0].parse(reply), { capacity: 51, charging: false, voltageMv: 3888 }); // the owner's 51.4 %
  reply[30] = 2; assert.equal(e.steps[0].parse(reply).charging, true);
  reply[6] = 0x08; assert.equal(e.steps[0].parse(reply), null, 'no battery');
  assert.equal(e.steps[0].parse([0x20, 0x01, 0x00, 0x00]), null);
});

test('ROG Raikiri II 0b05:1c92 (#565): B0 12 04 on FF03, level at 5, B0 FF AA is off', () => {
  const dev = { vendorId: 0x0b05, productId: 0x1c92, product: 'ROG RAIKIRI II XBOX WIRELESS', channels: [
    { path: 'a', usagePage: 0x0001, usage: 5 }, { path: 'b', usagePage: 0xff13, usage: 1 }, { path: 'c', usagePage: 0xff03, usage: 1 }, { path: 'd', usagePage: 0xffc3, usage: 1 }] };
  const e = find(dev);
  assert.equal(e.name, 'ASUS ROG Raikiri II');
  assert.equal(detectDriver(dev).id, 'tabled');
  const s = e.steps[0];
  assert.deepEqual(s.request.slice(0, 4), [0xb0, 0x12, 0x04, 0x00]); assert.equal(s.request.length, 64);
  assert.deepEqual(s.parse([0xb0, 0x12, 0x04, 0x00, 0x00, 0x60, 0x02, 0x14, 0x45, 0x10, 0x00, 0]), { capacity: 96, charging: false }); // the owner's scan
  assert.equal(s.parse([0xb0, 0x12, 0x00, 0x00, 0x00, 0x00, 0x14, 0x00, 0x03, 0, 0, 0]), null);
  assert.ok(s.parse([0xb0, 0xff, 0xaa, 0x00]).offline);
  assert.ok(require('../src/main/hid/unconfirmed').IDS.has('0b05:1c92'));
});

test('GameSir G7 Pro dongle 3537:6701 (#560): 0F 0B first, then 0F F2, report 0x12 byte 36', async () => {
  const c = require('../src/main/hid/drivers/controllers');
  const session = require('../src/main/hid/session');
  const f = new Array(64).fill(0); f[0] = 0x12; f[1] = f[2] = f[3] = f[4] = 0x80; f[35] = 0; f[36] = 88;
  const saved = { ...session };
  const writes = [];
  const g7 = { vendorId: 0x3537, productId: 0x6701, product: 'GameSir-G7 Pro', channels: [
    { usagePage: 0x0001, usage: 5, path: 'p' }, { usagePage: 0xfff0, usage: 0x40, path: 'v' }] };
  assert.ok(c.matches(g7));
  try {
    Object.assign(session, { acquire: async () => ({}), readQueued: async () => [], write: async (_p, _d, b) => { writes.push(b); },
      read: async () => (writes.some((w) => w[1] === 0xf2) ? f : []) });
    assert.deepEqual(await c.readBattery(g7), { capacity: 88, charging: false });
    assert.deepEqual(writes[0], [0x0f, 0x0b, 0x00]);
    assert.ok(writes.some((w) => w[1] === 0xf2), 'falls back to the 8K heartbeat');
  } finally { Object.assign(session, saved); }
  assert.ok(require('../src/main/hid/unconfirmed').IDS.has('3537:6701'));
});

test('Finalmouse UltralightX dongle 361d:0100 (#571): ask all on report 4, battery from 26 or 05 on report 5', () => {
  const dev = { vendorId: 0x361d, productId: 0x0100, channels: [
    { path: 'a', usagePage: 0x0001, usage: 2 }, { path: 'b', usagePage: 0xff00, usage: 1 }] };
  const e = find(dev);
  assert.equal(e.name, 'Finalmouse UltralightX');
  assert.equal(detectDriver(dev).id, 'tabled');
  const s = e.steps[0];
  assert.deepEqual(s.request, [0x04, 0x02, 0xe0, 0x00]);
  assert.deepEqual(e.fallbackSteps[0].request, [0x04, 0x02, 0x85, 0x00]);
  const pad = (a) => [...a, ...new Array(64 - a.length).fill(0)];
  assert.equal(s.parse(pad([0x05, 0x03, 0x0d, 0x01, 0xea]), 0x0100, {}), null, "the owner's scan: signal strength, not battery");
  const reading = {};
  assert.equal(s.parse(pad([0x05, 0x03, 0x25, 0x01, 0x01]), 0x0100, reading), null);
  assert.deepEqual(s.parse(pad([0x05, 0x05, 0x26, 0x03, 60, 0x10, 0x0f]), 0x0100, reading), { capacity: 60, charging: true });
  assert.deepEqual(s.parse(pad([0x05, 0x04, 0x05, 0x02, 0x28, 0x0f]), 0x0100, {}), { capacity: 50, charging: null, voltageMv: 3880 });
  assert.deepEqual(s.parse(pad([0x05, 0x05, 0x26, 0x03, 0xff, 0x8c, 0x10]), 0x0100, {}), { capacity: 83, charging: null, voltageMv: 4236 });
  assert.equal(s.parse(pad([0x05, 0x04, 0x05, 0x02, 0xff, 0xff]), 0x0100, {}), null, 'no reading');
  assert.ok(s.parse(pad([0x05, 0x03, 0x24, 0x01, 0x00]), 0x0100, {}).offline);
  assert.ok(require('../src/main/hid/unconfirmed').IDS.has('361d:0100'));
});

test('Fractal Design Scape dongle 36bc:0001 (#566): 02 F1 21 battery at data[14], link at data[18], charging at data[22]', () => {
  const dev = { vendorId: 0x36bc, productId: 0x0001, channels: [
    { path: 'a', usagePage: 0x000c, usage: 1 }, { path: 'b', usagePage: 0xff13, usage: 1 }, { path: 'c', usagePage: 0x000b, usage: 5 }, { path: 'd', usagePage: 0xff00, usage: 1 }] };
  const e = find(dev);
  assert.equal(e.name, 'Fractal Design Scape');
  assert.equal(e.kind, 'headset');
  assert.equal(detectDriver(dev).id, 'tabled');
  assert.equal(e.steps.length, 1, 'the dongle\'s own 11 21 link byte flaps, so it is not asked');
  const [s] = e.steps;
  assert.deepEqual(s.request, [0x02, 0xf1, 0x21]);
  const f = new Array(64).fill(0); f[0] = 0x02; f[1] = 0xf1; f[2] = 0x21;
  assert.ok(s.parse(f).offline, 'not linked');
  f[15] = 100; f[19] = 1;
  assert.deepEqual(s.parse(f), { capacity: 100, charging: false });
  f[23] = 1; assert.deepEqual(s.parse(f), { capacity: 100, charging: true });
  f[15] = 0xff; assert.equal(s.parse(f), null);
  f[3] = 1; assert.equal(s.parse(f), null, 'status not OK');
  assert.ok(require('../src/main/hid/unconfirmed').IDS.has('36bc:0001'));
});
