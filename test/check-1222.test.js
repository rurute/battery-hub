// Check of 2026-12-22 (round 12).
const test = require('node:test');
const assert = require('node:assert');
const { detectDriver } = require('../src/main/hid/drivers');
const session = require('../src/main/hid/session');
const { IDS } = require('../src/main/hid/unconfirmed');

const hex = (s) => s.match(/../g).map((x) => parseInt(x, 16));

test('Rapoo VT9 PRO 4K 24ae:1205 is heard for longer than 4 s, and waits while the mouse lies still (#466)', async () => {
  const device = { vendorId: 0x24ae, productId: 0x1205, channels: [{ usagePage: 0xff00, usage: 0x0e, path: 'c' }, { usagePage: 0xff00, usage: 0x02, path: 's' }] };
  const rapoo = detectDriver(device);
  const saved = { ...session };
  const realNow = Date.now;
  let now = 1_000_000;
  let frameAt = now + 7000;
  Date.now = () => now;
  Object.assign(session, {
    acquire: async (path) => ({ path }),
    readQueued: async () => [],
    write: async () => { throw new Error('nothing is written to this receiver'); },
    read: async (path, dev, ms) => { now += ms; return now >= frameAt ? hex('bbb05100190163') : []; },
  });
  try {
    assert.deepEqual(await rapoo.readBattery(device), { capacity: 99 }); // the frame came after 7 s
    frameAt = Infinity;
    await assert.rejects(rapoo.readBattery(device), /waiting for the mouse to send its level/);
  } finally {
    Date.now = realNow;
    Object.assign(session, saved);
  }
});

test('MCHOSE G87 V2 1K receiver 3837:201b: 13 4A 01 and the 0A push on ff02:0002, as M HUB reads it (#591)', () => {
  const compx = require('../src/main/hid/drivers/compx');
  const channels = [[1, 2], [1, 6], [0xff02, 1], [0xff00, 1], [0xff02, 2], [1, 0x80], [0xff01, 1], [0x0c, 1], [1, 0x0e]]
    .map(([usagePage, usage], i) => ({ usagePage, usage, path: `p${i}` }));
  assert.equal(detectDriver({ vendorId: 0x3837, productId: 0x201b, product: 'MCHOSE 2.4G Wireless', channels }).id, 'compx');
  // the owner's scan, then the answer to the question
  assert.equal(compx.parseFrame(hex('130a010004020100000000000000000000000025')), null); // awake, no level
  assert.deepEqual(compx.parseFrame(hex('130a010004055e00000000000000000000000085')), { capacity: 94, charging: false });
  assert.deepEqual(compx.parseFrame(hex('130a010004055f00000000000000000000000086')), { capacity: 95, charging: false });
  const query = compx.frame(0x4a, 0x01);
  assert.equal(query[19], 0x5e);
  const answer = [0x13, 0x4a, 0x01, 0x00, 0x02, 0x5f, 0x10, ...new Array(12).fill(0)];
  answer.push(answer.reduce((a, b) => a + b, 0) & 0xff);
  assert.deepEqual(compx.parseFrame(answer), { capacity: 95, charging: true });
  assert.ok(IDS.has('3837:201b'));
});

test('the 1ea7:0067 receiver is read as an HS6209 one, by its FFB5 collection (#588)', () => {
  const device = (list) => ({ vendorId: 0x1ea7, productId: 0x0067, product: '2.4G Wireless', channels: list.map(([usagePage, usage], i) => ({ usagePage, usage, path: `p${i}` })) });
  assert.equal(detectDriver(device([[1, 6], [1, 2], [0xffb5, 1], [0x0c, 1], [1, 0x80]])).id, 'hs6209');
  // the same id on an unrelated nRF52 product, without that collection
  assert.notEqual((detectDriver(device([[1, 2], [0xff00, 0x50]])) || {}).id, 'hs6209');
  assert.ok(IDS.has('1ea7:0067'));
});

test('CHERRY XTRFY 1K receiver 046a:0330 is read with the Compx mouse frame (#594)', () => {
  const { parseFrame } = require('../src/main/hid/drivers/kysona');
  const { familyOf } = require('../src/main/hid/cable');
  const channels = [[0xff05], [0xff03], [0x0c, 1], [1, 0x80], [0xff02, 2], [0xff04, 2], [1, 2], [1, 6]]
    .map(([usagePage, usage], i) => ({ usagePage, usage, path: `p${i}` }));
  assert.equal(detectDriver({ vendorId: 0x046a, productId: 0x0330, product: 'Cherry XTRFY 1K Mouse Receiver', channels }).id, 'kysona');
  assert.equal(detectDriver({ vendorId: 0x046a, productId: 0x0332, product: 'CHERRY XTRFY M64', channels }).id, 'kysona');
  assert.deepEqual(parseFrame(hex('0804000000025f000ff4000000000000e5')), { capacity: 95, charging: false, voltageMv: 4084 });
  assert.equal(familyOf({ vendorId: 0x046a, productId: 0x0332 }, 'kysona').cable, true);
  // CHERRY's other products keep their own drivers
  assert.notEqual((detectDriver({ vendorId: 0x046a, productId: 0xa087, channels }) || {}).id, 'kysona');
  assert.ok(IDS.has('046a:0330') && IDS.has('046a:0332'));
});

test('Fantech WG9RD b6a4:40a1 is asked as YXT\'s own web driver asks it: feature 6, 81, level and charging bit (#593)', async () => {
  const { familyOf } = require('../src/main/hid/cable');
  const channels = [[1, 2], [1, 6], [0x0c, 1], [1, 0x80], [0xff00, 1], [0xff01, 1]].map(([usagePage, usage], i) => ({ usagePage, usage, path: `p${i}` }));
  const device = { vendorId: 0xb6a4, productId: 0x40a1, product: 'Fantech KANATA WIRELESS WG9RD 2.4GHz', channels };
  const driver = detectDriver(device);
  assert.equal(driver.id, 'tabled');
  assert.equal(familyOf({ vendorId: 0xb6a4, productId: 0x40a0 }, 'tabled').cable, true);
  assert.equal(familyOf({ vendorId: 0xb6a4, productId: 0x40a0 }, 'tabled').key, familyOf(device, 'tabled').key);
  const saved = { ...session };
  const sent = [];
  let state = [1, 68, 2];
  let echoes = 1;
  Object.assign(session, {
    acquire: async (path) => ({ path }),
    sendFeatureReport: async (path, dev, data) => { sent.push({ path, data: [...data] }); },
    getFeatureReport: async (path, dev, id, length) => {
      if (length !== 41) throw new Error('could not get feature report'); // Windows takes only the exact size
      const f = [...sent[sent.length - 1].data];
      if (echoes-- > 0) return f; // our request, before the answer is there
      f.splice(9, 3, ...state);
      return f;
    },
  });
  try {
    assert.deepEqual(await driver.readBattery(device), { charging: false, capacity: 68 });
    assert.equal(sent[0].path, 'p5');
    assert.equal(sent[0].data.length, 41);
    assert.deepEqual(sent[0].data.filter((b, i) => i !== 4).slice(0, 8), [6, 0, 0, 0x81, 0, 0, 0, 3]);
    assert.notEqual(sent[0].data[4], sent[1].data[4]);
    state = [1, 0x80 | 45, 2];
    assert.deepEqual(await driver.readBattery(device), { charging: true, capacity: 45 });
    state = [0, 0, 2];
    await assert.rejects(driver.readBattery(device), /mouse is off/);
  } finally {
    Object.assign(session, saved);
  }
  assert.notEqual((detectDriver({ ...device, productId: 0x4101 }) || {}).id, 'tabled'); // a keyboard id, not read
  assert.ok(IDS.has('b6a4:40a1'));
});
