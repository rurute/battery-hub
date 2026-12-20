// Issues checked on 2026-12-17.
const test = require('node:test');
const assert = require('node:assert');
const { pad } = require('../src/main/hid/drivers/exchange');
const { detectDriver } = require('../src/main/hid/drivers');

test('AULA A700 (C-Media 38a6:0001): AULA Hub\'s 55 65 01, 55 65 <level> <status>, 1A off, 4 full (#519)', () => {
  const table = require('../src/main/hid/drivers/table');
  const ch = [{ usagePage: 0xff90, usage: 0x01, path: 'a' }, { usagePage: 0xff21, usage: 0x01, path: 'b' }];
  const entry = table.find({ vendorId: 0x38a6, productId: 0x0001, product: 'AULA-A700', channels: ch });
  assert.ok(entry && entry.name === 'AULA A700');
  assert.ok(!table.find({ vendorId: 0x38a6, productId: 0x0001, product: 'Other Headset', channels: ch }));
  const [step] = entry.steps;
  assert.deepStrictEqual(step.request.slice(0, 4), [0x55, 0x65, 0x01, 0x00]);
  assert.strictEqual(step.request.length, 64);
  assert.deepStrictEqual(step.parse(pad([0x55, 0x65, 0x50, 0x02], 64)), { capacity: 80, charging: false }); // the owner's frame
  assert.deepStrictEqual(step.parse(pad([0x55, 0x65, 0x40, 0x03], 64)), { capacity: 64, charging: true });
  assert.deepStrictEqual(step.parse(pad([0x55, 0x65, 0x64, 0x04], 64)), { capacity: 100, charging: true });
  assert.ok(step.parse(pad([0x55, 0x65, 0x00, 0x1a], 64)).offline);
  assert.strictEqual(step.parse(pad([0x55, 0x65, 0x00, 0x20], 64)), null);
  assert.ok(require('../src/main/hid/unconfirmed').IDS.has('38a6:0001'));
});

// RAWM Hub Web 2.0 (library.min.js): frames after FF FF FF FF, in packets of 80|n bytes, C0|channel first
// for the mouse.
function reports(channel, frame) {
  const stream = [0xff, 0xff, 0xff, 0xff, ...frame];
  const out = [];
  for (let i = 0; i < stream.length; i += 40) {
    const chunk = stream.slice(i, i + 40);
    const body = [0x80 | chunk.length, ...chunk];
    out.push(pad(channel === 0xff ? body : [0xc0 | channel, ...body], 64));
  }
  return out;
}
const jsonFrame = (text) => {
  const payload = [...Buffer.from(text, 'ascii'), 0];
  const length = payload.length + 2;
  return [0x02 | ((length >> 4) & 0xf0), length & 0xff, ...payload];
};

test('RAWM receiver 1915:232a: the hub\'s QUERY frame and packets (#522)', () => {
  const rawm = require('../src/main/hid/drivers/rawm');
  const frame = rawm.queryFrame(0x6760a1b2);
  assert.deepStrictEqual(frame, [0x01, 0x0d, 0x03, 0x00, 0x00, 0xb2, 0xa1, 0x60, 0x67, 0, 0, 0, 0]);
  const toReceiver = rawm.packet(0xff, frame);
  assert.strictEqual(toReceiver.length, 65);
  assert.deepStrictEqual(toReceiver.slice(0, 4), [0x00, 0x8d, 0x01, 0x0d]);
  assert.deepStrictEqual(rawm.packet(0, frame).slice(0, 5), [0x00, 0xc0, 0x8d, 0x01, 0x0d]);
  const ch = [{ usagePage: 0xff00, usage: 0x01, path: 'r' }, { usagePage: 0x01, usage: 0x02, path: 'm' }];
  assert.strictEqual(detectDriver({ vendorId: 0x1915, productId: 0x232a, product: 'RAWM Receiver', channels: ch }).id, 'rawm');
  assert.ok(require('../src/main/hid/unconfirmed').IDS.has('1915:232a'));
});

test('RAWM: the mouse\'s JSON spread over reports, and its battery notify', () => {
  const rawm = require('../src/main/hid/drivers/rawm');
  const reader = rawm.createReader();
  const json = '{"r":"1.9.3","dn":"SA-MH01","battery":81,"chr":0,"crc":1,"pad":"' + 'x'.repeat(150) + '"}';
  const parts = reports(0, jsonFrame(json));
  assert.ok(parts.length > 3);
  let frames = [];
  for (const r of parts) frames = frames.concat(reader.feed(r));
  assert.strictEqual(frames.length, 1);
  assert.strictEqual(frames[0].channel, 0);
  assert.deepStrictEqual(rawm.readingOf(frames[0]), { capacity: 81, charging: false });
  const [notify] = reports(0, [0x0b, 0x05, 0x17, 0x2a, 0x01]).flatMap((r) => reader.feed(r));
  assert.deepStrictEqual(rawm.readingOf(notify), { capacity: 42, charging: true });
  // the receiver's own answer has no battery
  const [answer] = reports(0xff, jsonFrame('{"r":"1.9.1","dn":"RAWM Receiver","esb_ch":0}')).flatMap((r) => reader.feed(r));
  assert.strictEqual(answer.channel, 0xff);
  assert.strictEqual(rawm.readingOf(answer), null);
  assert.deepStrictEqual(reader.feed(pad([0x40 | 0x20], 64)), []); // buffer-size notice
});

test('RAWM: asks the receiver, then the mouse; silence from the mouse is off', async () => {
  const session = require('../src/main/hid/session');
  const saved = { acquire: session.acquire, readQueued: session.readQueued, write: session.write, read: session.read };
  const run = async (mouseAnswers) => {
    const writes = [];
    const queue = [];
    session.acquire = async () => ({});
    session.readQueued = async () => [];
    session.write = async (path, dev, bytes) => {
      writes.push(bytes.slice(0, 3));
      if (bytes[1] === 0x8d) queue.push(...reports(0xff, jsonFrame('{"dn":"RAWM Receiver","esb_ch":0}')));
      else if (mouseAnswers) queue.push(...reports(0, jsonFrame('{"dn":"SA-SH01","battery":81,"chr":1}')));
    };
    session.read = async () => (queue.length ? queue.shift() : []);
    delete require.cache[require.resolve('../src/main/hid/drivers/rawm')];
    const rawm = require('../src/main/hid/drivers/rawm');
    const d = { vendorId: 0x1915, productId: 0x232a, channels: [{ usagePage: 0xff00, usage: 0x01, path: 'r' }] };
    try { return { result: await rawm.readBattery(d), writes }; } catch (e) { return { error: e.message, writes }; }
  };
  try {
    const ok = await run(true);
    assert.deepStrictEqual(ok.result, { capacity: 81, charging: true });
    assert.deepStrictEqual(ok.writes, [[0x00, 0x8d, 0x01], [0x00, 0xc0, 0x8d]]);
    const off = await run(false);
    assert.strictEqual(off.error, 'mouse is off');
  } finally {
    Object.assign(session, saved);
    delete require.cache[require.resolve('../src/main/hid/drivers/rawm')];
  }
});

test('HyperX Cloud Stinger Core Wireless dongles use the Cloud Core request (#526)', () => {
  const table = require('../src/main/hid/drivers/table');
  const ch = [{ usagePage: 0xff00, usage: 0x01, path: 'h' }];
  const core = table.find({ vendorId: 0x0951, productId: 0x173f, channels: ch });
  for (const [vendorId, productId] of [[0x0951, 0x170b], [0x03f0, 0x0a93], [0x03f0, 0x0a8e]]) {
    const entry = table.find({ vendorId, productId, channels: ch });
    assert.ok(entry && /Stinger Core/.test(entry.name), productId.toString(16));
    assert.deepStrictEqual(entry.steps[0].request, core.steps[0].request);
    assert.ok(require('../src/main/hid/unconfirmed').IDS.has(`${vendorId.toString(16).padStart(4, '0')}:${productId.toString(16).padStart(4, '0')}`));
  }
});

test('a collection Windows gave no serial joins the one group of that device that has one (#536)', () => {
  const { shareSerialless } = require('../src/main/hid/catalog');
  const g = (id, serialNumber, channels) => [id, { id, vendorId: 0x1532, productId: 0x009c, serialNumber, channels }];
  const groups = new Map([
    g('1532:156:ABC', 'ABC', [{ path: 'i1', usagePage: 0x01, usage: 0x06, interface: 1 }, { path: 'i2', usagePage: 0x0c, usage: 0x01, interface: 2 }]),
    g('1532:156:', '', [{ path: 'i0', usagePage: 0x01, usage: 0x02, interface: 0 }]),
  ]);
  shareSerialless(groups);
  assert.deepStrictEqual(groups.get('1532:156:ABC').channels.map((c) => c.path), ['i1', 'i2', 'i0']);
  assert.deepStrictEqual(groups.get('1532:156:').channels.map((c) => c.path), ['i0']); // kept for cards made from it
  // two dongles of one model, each with a serial: a serialless collection can't tell which, so neither gets it
  const two = new Map([g('a', 'A', []), g('b', 'B', []), g('c', '', [{ path: 'x', usagePage: 1, usage: 2, interface: 0 }])]);
  shareSerialless(two);
  assert.strictEqual(two.get('a').channels.length + two.get('b').channels.length, 0);
});

test('Misiom Aries Pro 39a5:3d21: O HUB\'s 55 70 on FF90, level at byte 2 (#532)', () => {
  const table = require('../src/main/hid/drivers/table');
  const ch = [{ usagePage: 0xff90, usage: 0x01, path: 'a' }, { usagePage: 0xff82, usage: 0x01, path: 'b' }];
  const entry = table.find({ vendorId: 0x39a5, productId: 0x3d21, channels: ch });
  assert.ok(entry && entry.name === 'Misiom Aries Pro');
  const [step] = entry.steps;
  assert.deepStrictEqual(step.request.slice(0, 3), [0x55, 0x70, 0x00]);
  assert.strictEqual(step.request.length, 64);
  assert.deepStrictEqual(step.parse(pad([0x55, 0x70, 0x50], 64)), { capacity: 80 });
  assert.strictEqual(step.parse(pad([0x55, 0x70, 0x65], 64)), null);
  assert.strictEqual(step.parse(pad([0x55, 0x65, 0x50], 64)), null);
  assert.ok(require('../src/main/hid/unconfirmed').IDS.has('39a5:3d21'));
});

test('SMX Bonobo V2 RGB 248a:8373 / fb01: 05 24 FA 48, level 100 x (raw - 750) / 235 (#530)', () => {
  const table = require('../src/main/hid/drivers/table');
  const ch = [{ usagePage: 0x01, usage: null, path: 'a' }, { usagePage: 0x01, usage: 0x02, path: 'm' }];
  const rx = table.find({ vendorId: 0x248a, productId: 0x8373, channels: ch });
  const cable = table.find({ vendorId: 0x248a, productId: 0xfb01, channels: ch });
  assert.ok(rx && rx.name === 'SMX Bonobo V2 RGB' && cable && cable.wired);
  assert.deepStrictEqual(rx.steps[0].request.slice(0, 4), [0x05, 0x24, 0xfa, 0x48]);
  assert.strictEqual(rx.steps[0].request.length, 33);
  const frame = (raw) => pad([0x05, 0x00, 0xfa, 0x48, raw & 0xff, raw >> 8], 33);
  assert.deepStrictEqual(rx.steps[0].parse(frame(985)), { capacity: 100 });
  assert.deepStrictEqual(rx.steps[0].parse(frame(868)), { capacity: 50 });
  assert.deepStrictEqual(rx.steps[0].parse(frame(700)), { capacity: 0 });
  assert.strictEqual(rx.steps[0].parse(frame(0)), null);
  assert.strictEqual(rx.steps[0].parse(pad([0x05, 0x00, 0xfa, 0x49, 1, 2], 33)), null);
  assert.deepStrictEqual(cable.steps[0].parse(frame(868)), { capacity: 50, charging: true });
});
