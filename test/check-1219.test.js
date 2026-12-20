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
