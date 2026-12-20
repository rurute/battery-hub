// HID++ 1.0 battery registers (issue #529: a Unifying receiver whose device wasn't read). A HID++ 1.0
// device never answers the HID++ 2.0 root call on the long collection, so its slot is then asked for
// register 0x0D, else 0x07, with a short report on ff00:0001 (Solaar's hidpp10.py).
const test = require('node:test');
const assert = require('node:assert');
const { pad } = require('../src/main/hid/drivers/exchange');

const CHANNELS = [{ path: 's', usagePage: 0xff00, usage: 0x01 }, { path: 'l', usagePage: 0xff00, usage: 0x02 }];
const unifying = { id: 'u', product: 'USB Receiver', vendorId: 0x046d, productId: 0xc52b, channels: CHANNELS };

// slots: { [slot]: { 0x0d?: [p0, p1, p2], 0x07?: [p0, p1, p2] } }; any other slot is empty.
function receiver(calls, slots) {
  return async (channel, request, accept) => {
    calls.push({ path: channel.path, request: [...request] });
    if (channel.path === 'l') throw new Error('timeout waiting for battery response'); // no HID++ 2.0 answer
    const [, device, sub, register] = request;
    const regs = slots[device];
    if (!regs) return accept(pad([0x10, device, 0x8f, sub, register, 0x08], 7)); // unknown device
    if (!regs[register]) return accept(pad([0x10, device, 0x8f, sub, register, 0x02], 7)); // no such register
    return accept([0x10, device, sub, register, ...regs[register]]);
  };
}

async function withExchange(fake, fn) {
  const exchange = require('../src/main/hid/drivers/exchange');
  const original = exchange.exchange;
  delete require.cache[require.resolve('../src/main/hid/drivers/hidpp')];
  exchange.exchange = fake;
  try {
    await fn(require('../src/main/hid/drivers/hidpp'));
  } finally {
    exchange.exchange = original;
    delete require.cache[require.resolve('../src/main/hid/drivers/hidpp')];
  }
}

test('HID++ 1.0 register 0x0D: percent and the status nibble (Solaar BATTERY_CHARGE)', () => {
  const { parseCharge } = require('../src/main/hid/drivers/hidpp');
  assert.deepStrictEqual(parseCharge([50, 0, 0x30]), { capacity: 50, charging: false });
  assert.deepStrictEqual(parseCharge([70, 0, 0x50]), { capacity: 70, charging: true });
  assert.deepStrictEqual(parseCharge([95, 0, 0x90]), { capacity: 100, charging: true });
});

test('HID++ 1.0 register 0x07: level steps and the charging flags (Solaar BATTERY_STATUS)', () => {
  const { parseLevel } = require('../src/main/hid/drivers/hidpp');
  assert.deepStrictEqual(parseLevel([5, 0x00, 0]), { capacity: 50, charging: false });
  assert.deepStrictEqual(parseLevel([7, 0x00, 0]), { capacity: 90, charging: false });
  assert.deepStrictEqual(parseLevel([3, 0x21, 0]), { capacity: 20, charging: true });
  assert.deepStrictEqual(parseLevel([7, 0x22, 0]), { capacity: 100, charging: true });
  assert.deepStrictEqual(parseLevel([0, 0x00, 0]), { capacity: 0, charging: false });
});

test('a HID++ 1.0 device on a Unifying receiver is read through register 0x0D on the short collection (#529)', async () => {
  const calls = [];
  await withExchange(receiver(calls, { 2: { 0x0d: [50, 0, 0x30] } }), async (hidpp) => {
    assert.deepStrictEqual(await hidpp.readBattery(unifying), { capacity: 50, charging: false });
    const last = calls[calls.length - 1];
    assert.strictEqual(last.path, 's');
    assert.deepStrictEqual(last.request, [0x10, 2, 0x81, 0x0d, 0, 0, 0]);
    // the route is kept: the next read asks the register straight away
    calls.length = 0;
    assert.deepStrictEqual(await hidpp.readBattery(unifying), { capacity: 50, charging: false });
    assert.strictEqual(calls.length, 1);
  });
});

test('a device without register 0x0D is read through 0x07; an empty receiver is off', async () => {
  await withExchange(receiver([], { 1: { 0x07: [5, 0x00, 0] } }), async (hidpp) => {
    assert.deepStrictEqual(await hidpp.readBattery(unifying), { capacity: 50, charging: false });
  });
  await withExchange(receiver([], {}), async (hidpp) => {
    await assert.rejects(hidpp.readBattery(unifying), /device is off/);
  });
});

test('an error answer to another register read is not taken for this one', () => {
  const { registerReply } = require('../src/main/hid/drivers/hidpp');
  assert.strictEqual(registerReply([0x10, 2, 0x8f, 0x81, 0x07, 0x02, 0], 2, 0x0d), null);
  assert.strictEqual(registerReply([0x10, 3, 0x81, 0x0d, 50, 0, 0x30], 2, 0x0d), null);
  assert.throws(() => registerReply([0x10, 2, 0x8f, 0x81, 0x0d, 0x09, 0], 2, 0x0d), /device is off/);
  assert.deepStrictEqual(registerReply([0x10, 2, 0x81, 0x0d, 50, 0, 0x30], 2, 0x0d), [50, 0, 0x30]);
});
