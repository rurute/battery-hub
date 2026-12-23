'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { find } = require('../src/main/hid/drivers/table');
const { detectDriver } = require('../src/main/hid/drivers');

test('G-Wolves HTX Mini 33e4:2717 (#578): old protocol like the VUK, 00 02 8F 01 / cable 2708 00 02 8F 00', () => {
  // the reporter's channels
  const dev = { vendorId: 0x33e4, productId: 0x2717, channels: [
    { path: 'a', usagePage: 0xffff, usage: 0 }, { path: 'b', usagePage: 0x01, usage: 2 }, { path: 'c', usagePage: 0x01, usage: 6 },
    { path: 'd', usagePage: 0x0c, usage: 1 }, { path: 'e', usagePage: 0x01, usage: 0x80 }, { path: 'f', usagePage: 0xffa0, usage: 1 },
    { path: 'g', usagePage: 0xffff, usage: 1 }] };
  const e = find(dev);
  assert.equal(e.name, 'G-Wolves HTX Mini');
  assert.equal(e.family, 'G-Wolves HTX Mini');
  assert.equal(detectDriver(dev).id, 'tabled');
  const s = e.steps[0];
  assert.equal(s.request.length, 65);
  assert.deepEqual(s.request.slice(0, 5), [0x00, 0x00, 0x02, 0x8f, 0x01]);
  assert.deepEqual(s.parse([0x00, 0xa1, 0x02, 0x8f, 0x00, 0x00, 90, ...new Array(58).fill(0)]), { capacity: 90, charging: false });
  const cable = find({ ...dev, productId: 0x2708 });
  assert.equal(cable.name, 'G-Wolves HTX Mini (cable)');
  assert.equal(cable.wired, true);
  assert.equal(cable.steps[0].request[4], 0x00);
  assert.equal(find({ ...dev, productId: 0x3917 }).name, 'G-Wolves VUK', 'VUK untouched');
  assert.equal(find({ ...dev, productId: 0x3908 }).name, 'G-Wolves VUK (cable)');
});

test('Cosmic Byte Aether 248a:5b4a (#579): input report 9 on FF05, byte 1 the level (Orbit AetherDriver 1.6.0)', () => {
  const cb = require('../src/main/hid/drivers/cosmic-byte');
  const cable = require('../src/main/hid/cable');
  // the reporter's channels
  const dev = { vendorId: 0x248a, productId: 0x5b4a, channels: [
    { path: 'a', usagePage: 0x01, usage: 2 }, { path: 'b', usagePage: 0xff05, usage: 1 }, { path: 'c', usagePage: 0x0c, usage: 1 },
    { path: 'd', usagePage: 0x01, usage: 0x80 }, { path: 'e', usagePage: 0x01, usage: null }, { path: 'f', usagePage: 0x01, usage: 6 }] };
  assert.equal(detectDriver(dev).id, 'cosmic-byte');
  assert.equal(detectDriver({ ...dev, productId: 0x5b49 }).id, 'cosmic-byte');
  assert.notEqual((detectDriver({ ...dev, productId: 0x5c2e }) || {}).id, 'cosmic-byte');
  // the reporter's frame at 56 %
  const frame = [0x09, 0x38, 0x10, 0x08, 0x00, 0x1f, 0x1f, 0x01, ...new Array(24).fill(0)];
  assert.deepEqual(cb.parsePush(frame), { capacity: 56, charging: false });
  assert.deepEqual(cb.parsePush([0x09, 0x64, 0x10], 0x5b49), { charging: true }, 'the cable always says 100');
  assert.equal(cb.parsePush([0x09, 0x86, 0x01]), null, 'a command echo');
  assert.equal(cb.parsePush([0x09, 0x00, 0x10]), null);
  assert.equal(cb.parsePush([0x05, 0x38]), null);
  assert.equal(cable.familyOf(dev, 'cosmic-byte').cable, false);
  assert.equal(cable.familyOf({ ...dev, productId: 0x5b49 }, 'cosmic-byte').cable, true);
});

test('MCHOSE S9 PRO 291d:385d (#583): the V9 PRO entry by name (M HUB BLK 55 65 01); other 385d names left out', () => {
  // the reporter's channels
  const dev = { vendorId: 0x291d, productId: 0x385d, product: 'MCHOSE S9 PRO', channels: [
    { path: 'a', usagePage: 0xff82, usage: 1 }, { path: 'b', usagePage: 0x0c, usage: 1 }, { path: 'c', usagePage: 0xff22, usage: 1 },
    { path: 'd', usagePage: 0x0b, usage: 1 }, { path: 'e', usagePage: 0xff90, usage: 1 }] };
  const e = find(dev);
  assert.equal(e.name, 'MCHOSE V9 PRO');
  assert.deepEqual(e.steps[0].request.slice(0, 3), [0x55, 0x65, 0x01]);
  assert.deepEqual(e.steps[0].parse([0x55, 0x65, 0x28, 0x02]), { capacity: 40, charging: false });
  assert.equal(find({ ...dev, product: 'GEAR SX1 Ultra' }), null, '#577 shares the id');
  assert.equal(find({ ...dev, product: 'Secret Gear SX2 Ultra' }), null);
});
